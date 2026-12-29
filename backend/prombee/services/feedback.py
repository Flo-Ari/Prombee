"""Client for the dedicated Prombee feedback Worker."""
from dataclasses import dataclass
from http.client import HTTPException
import json
from pathlib import Path
import re
from threading import Lock
from time import monotonic
from typing import Protocol
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from ..adapters.filelock import exclusive_file_lock
from ..adapters.storage import atomic_write


REPOSITORY = 'Flo-Ari/Prombee'
ISSUE_NUMBER = 27
APP_PATH = '/v1/apps/prombee'
MAX_COMMENT_BYTES = 16384
SECRET = re.compile(r'[0-9a-f]{64}')
SUBMISSION_ID = re.compile(r'[0-9a-f]{32}')
PRODUCTION_ORIGIN = re.compile(r'https://flo-ari-prombee-feedback\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.workers\.dev')


class SessionStore(Protocol):
    def load(self) -> str | None: ...
    def save(self, secret: str) -> None: ...
    def clear(self) -> None: ...


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def https_origin(value):
    if not isinstance(value, str) or not re.fullmatch(r'https://[a-zA-Z0-9.-]+(?::[0-9]+)?', value):
        return None
    try:
        parsed = urlsplit(value)
        if parsed.port == 0:
            return None
        return value
    except ValueError:
        return None


def worker_request(url, *, secret=None, submission_id=None, body=None):
    headers = {'Accept': 'application/json', 'User-Agent': 'Prombee-Feedback/1.0'}
    data = None
    if secret is not None:
        headers['Authorization'] = f'Bearer {secret}'
    if submission_id is not None:
        headers['Idempotency-Key'] = submission_id
    if body is not None:
        headers['Content-Type'] = 'application/json'
        data = json.dumps({'body': body}, ensure_ascii=False).encode('utf-8')
    request = Request(url, method='POST', data=data, headers=headers)
    try:
        response = build_opener(NoRedirects()).open(request, timeout=35)
    except HTTPError as error:
        response = error
    with response:
        try:
            reply = json.loads(response.read(8192))
        except ValueError:
            reply = None
        return response.code, reply if isinstance(reply, dict) else {}


def authorization_url(value, origin):
    if not isinstance(value, str) or len(value) > 4096 or any(character.isspace() for character in value):
        return False
    try:
        url = urlsplit(value)
    except ValueError:
        return False
    if (url.scheme, url.netloc, url.path, url.fragment) != ('https', 'github.com', '/login/oauth/authorize', ''):
        return False
    query = parse_qs(url.query, keep_blank_values=True)
    challenge = query.get('code_challenge', [])
    return (query.get('redirect_uri') == [origin + '/v1/auth/github']
            and query.get('code_challenge_method') == ['S256']
            and len(challenge) == 1 and re.fullmatch(r'[A-Za-z0-9_-]{43}', challenge[0]) is not None)


@dataclass
class PendingAuthorization:
    secret: str
    expires: float


class Feedback:
    def __init__(self, origin=None, *, store: SessionStore | None = None, draft_path=None, request=worker_request):
        self.origin = https_origin(origin)
        self.store = store
        self.request = request
        self.draft_path = draft_path
        self.pending: PendingAuthorization | None = None
        self.lock = Lock()

    @classmethod
    def load(cls, root: Path, *, draft_path=None, store_factory=None):
        try:
            config = json.loads((root / 'backend/prombee/resources/feedback.json').read_text(encoding='utf-8'))
        except (OSError, ValueError):
            return cls(draft_path=draft_path)
        origin = https_origin(config.get('origin')) if isinstance(config, dict) else None
        if not origin or not PRODUCTION_ORIGIN.fullmatch(origin):
            return cls(draft_path=draft_path)
        if store_factory is None:
            from ..adapters.feedback_storage import desktop_session_store
            store_factory = desktop_session_store
        return cls(origin, store=store_factory(origin), draft_path=draft_path)

    def target(self, *, app_session=True):
        available = bool(app_session and self.origin and self.store and self.draft_path)
        target = {'repository': REPOSITORY, 'issue': ISSUE_NUMBER, 'available': available,
                  'authorized': available and self._stored_secret() is not None}
        if app_session and self.draft_path:
            try:
                draft = self._read_draft()
                if draft:
                    target['draft'] = draft
            except OSError:
                target.update(available=False, authorized=False)
        return target

    def _read_draft(self):
        try:
            draft = json.loads(self.draft_path.read_text(encoding='utf-8'))
        except FileNotFoundError:
            return None
        except ValueError as error:
            raise OSError('Feedback draft could not be read') from error
        if not isinstance(draft, dict) or not isinstance(draft.get('body'), str):
            raise OSError('Invalid feedback draft')
        submission = draft.get('id')
        if submission is not None and (not isinstance(submission, str) or not SUBMISSION_ID.fullmatch(submission)):
            raise OSError('Invalid feedback submission ID')
        return {'body': draft['body'], 'id': submission}

    def _write_draft(self, body, submission):
        atomic_write(self.draft_path, json.dumps({'body': body, 'id': submission}))

    def _stored_secret(self):
        try:
            secret = self.store.load()
        except OSError:
            return None
        return secret if isinstance(secret, str) and SECRET.fullmatch(secret) else None

    def _call(self, path, **kwargs):
        try:
            return self.request(self.origin + APP_PATH + path, **kwargs)
        except (OSError, HTTPException):
            return 0, {}

    def action(self, payload, open_browser):
        if self.origin is None or self.store is None or self.draft_path is None:
            return {'status': 'unavailable'}
        with self.lock:
            if self.pending and self.pending.expires <= monotonic():
                self.pending = None
            action = payload.get('action')
            if set(payload) == {'action'}:
                if action == 'authorize':
                    return self.authorize(open_browser)
                if action == 'poll':
                    return self.poll()
                if action == 'cancel':
                    self.pending = None
                    return {'status': 'unauthorized'}
            if action == 'send' and set(payload) == {'action', 'id', 'body'}:
                return self.send(payload['id'], payload['body'])
            raise ValueError('Invalid feedback request')

    def authorize(self, open_browser):
        if self.pending is not None:
            return {'status': 'pending'}
        if self._stored_secret() is not None:
            return {'status': 'authorized'}
        code, result = self._call('/auth/start')
        secret, url = result.get('secret'), result.get('authorizationUrl')
        if (code != 201 or result.get('expiresIn') != 600 or not isinstance(secret, str)
                or not SECRET.fullmatch(secret) or not authorization_url(url, self.origin)):
            return {'status': 'auth-failed'}
        try:
            open_browser(url)
        except (OSError, ValueError, ImportError):
            return {'status': 'auth-failed'}
        self.pending = PendingAuthorization(secret, monotonic() + 600)
        return {'status': 'pending'}

    def poll(self):
        if self.pending is None:
            return {'status': 'auth-failed'}
        code, result = self._call('/auth/session', secret=self.pending.secret)
        if code in (0, 202, 429, 503):
            return {'status': 'pending'}
        secret = self.pending.secret
        self.pending = None
        expires = result.get('expiresIn')
        if code != 200 or type(expires) is not int or not 0 < expires <= 3600:
            return {'status': 'auth-failed'}
        try:
            self.store.save(secret)
        except OSError:
            return {'status': 'storage-unavailable'}
        return {'status': 'authorized'}

    def send(self, submission, body):
        if self.pending is not None:
            return {'status': 'unauthorized'}
        if not isinstance(submission, str) or not SUBMISSION_ID.fullmatch(submission):
            raise ValueError('Invalid feedback submission ID')
        if not isinstance(body, str) or not body.strip():
            return {'status': 'invalid'}
        try:
            if len(body.encode('utf-8')) > MAX_COMMENT_BYTES:
                return {'status': 'invalid'}
        except UnicodeEncodeError:
            return {'status': 'invalid'}
        secret = self._stored_secret()
        if secret is None:
            return {'status': 'unauthorized'}
        try:
            with exclusive_file_lock(self.draft_path.with_suffix('.lock')):
                draft = self._read_draft()
                if draft and draft['id']:
                    # A previous attempt may already have reached the Worker.
                    if draft['body'] != body:
                        return {'status': 'conflict'}
                    submission = draft['id']
                self._write_draft(body, submission)
                return self._submit(secret, submission, body)
        except OSError:
            return {'status': 'draft-unavailable'}

    def _submit(self, secret, submission, body):
        code, result = self._call('/feedback', secret=secret, submission_id=submission, body=body)
        status = result.get('status')
        matching_receipt = result.get('submissionId') == submission
        if code == 401 or (code == 409 and status == 'wrong_account' and matching_receipt):
            try:
                self.store.clear()
            except OSError:
                return {'status': 'storage-unavailable'}
            return {'status': 'unauthorized' if code == 401 else 'wrong-account'}
        if matching_receipt:
            if code in (200, 201) and status == 'sent':
                try:
                    self.draft_path.unlink(missing_ok=True)
                except OSError:
                    # The saved ID remains safe to replay if local cleanup fails.
                    pass
                return {'status': 'sent'}
            if code == 422 and status == 'rejected':
                self._write_draft(body, None)
                return {'status': 'rejected'}
        if code == 409 and not result:
            return {'status': 'conflict'}
        return {'status': 'retry'}
