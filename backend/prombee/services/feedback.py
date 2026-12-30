"""Client for the dedicated Prombee feedback Worker."""
from http.client import HTTPException
import json
from pathlib import Path
import re
from threading import Lock
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from ..adapters.filelock import exclusive_file_lock
from ..adapters.storage import atomic_write


REPOSITORY = 'Flo-Ari/Prombee'
ISSUE_NUMBER = 27
FEEDBACK_PATH = '/v2/apps/prombee/feedback'
MAX_FEEDBACK_REQUEST_BYTES = 100_000
MAX_COMMENT_BYTES = 16384
SUBMISSION_ID = re.compile(r'[0-9a-f]{32}')
PRODUCTION_ORIGIN = re.compile(r'https://flo-ari-prombee-feedback\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.workers\.dev')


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


def worker_request(url, *, submission_id, body):
    headers = {'Accept': 'application/json', 'User-Agent': 'Prombee-Feedback/2.0',
               'Idempotency-Key': submission_id, 'Content-Type': 'application/json'}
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


class Feedback:
    def __init__(self, origin=None, *, draft_path=None, request=worker_request):
        self.origin = https_origin(origin)
        self.request = request
        self.draft_path = draft_path
        self.lock = Lock()

    @classmethod
    def load(cls, root: Path, *, draft_path=None):
        try:
            config = json.loads((root / 'backend/prombee/resources/feedback.json').read_text(encoding='utf-8'))
        except (OSError, ValueError):
            return cls(draft_path=draft_path)
        origin = https_origin(config.get('origin')) if isinstance(config, dict) else None
        if not origin or not PRODUCTION_ORIGIN.fullmatch(origin):
            return cls(draft_path=draft_path)
        return cls(origin, draft_path=draft_path)

    def target(self, *, app_session=True):
        target = {'repository': REPOSITORY, 'issue': ISSUE_NUMBER,
                  'available': bool(app_session and self.origin and self.draft_path)}
        if app_session and self.draft_path:
            try:
                draft = self._read_draft()
                if draft:
                    target['draft'] = {'body': draft['body'], 'id': draft['id']}
                    if draft['id'] and draft['protocol'] != 2:
                        target['legacyPending'] = True
            except OSError:
                target['available'] = False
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
        return {'body': draft['body'], 'id': submission, 'protocol': draft.get('protocol', 1)}

    def _write_draft(self, body, submission):
        atomic_write(self.draft_path, json.dumps({'body': body, 'id': submission, 'protocol': 2}))

    def action(self, payload):
        if not isinstance(payload, dict):
            raise ValueError('Invalid feedback request')
        if self.draft_path is None:
            return {'status': 'unavailable'}
        with self.lock:
            if payload == {'action': 'edit-legacy'}:
                try:
                    with exclusive_file_lock(self.draft_path.with_suffix('.lock')):
                        draft = self._read_draft()
                        if draft and draft['id'] and draft['protocol'] != 2:
                            self._write_draft(draft['body'], None)
                            return {'status': 'editable'}
                except OSError:
                    return {'status': 'draft-unavailable'}
                return {'status': 'conflict'}
            if set(payload) == {'action', 'id', 'body'} and payload['action'] == 'send':
                if self.origin is None:
                    return {'status': 'unavailable'}
                return self.send(payload['id'], payload['body'])
            raise ValueError('Invalid feedback request')

    def send(self, submission, body):
        if not isinstance(submission, str) or not SUBMISSION_ID.fullmatch(submission):
            raise ValueError('Invalid feedback submission ID')
        if not isinstance(body, str) or not body.strip() or '\0' in body:
            return {'status': 'invalid'}
        try:
            if len(body.encode('utf-8')) > MAX_COMMENT_BYTES:
                return {'status': 'invalid'}
        except UnicodeEncodeError:
            return {'status': 'invalid'}
        try:
            with exclusive_file_lock(self.draft_path.with_suffix('.lock')):
                draft = self._read_draft()
                if draft and draft['id']:
                    if draft['protocol'] != 2:
                        return {'status': 'legacy-pending'}
                    # A previous attempt may already have reached the Worker.
                    if draft['body'] != body:
                        return {'status': 'conflict'}
                    submission = draft['id']
                self._write_draft(body, submission)
                return self._submit(submission, body)
        except OSError:
            return {'status': 'draft-unavailable'}

    def _submit(self, submission, body):
        try:
            code, result = self.request(self.origin + FEEDBACK_PATH, submission_id=submission, body=body)
        except (OSError, HTTPException):
            return {'status': 'retry'}
        status = result.get('status')
        if result.get('submissionId') == submission:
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
            if code == 409 and status == 'conflict':
                return {'status': 'conflict'}
        if code == 429 and status == 'rate-limited':
            return {'status': 'rate-limited'}
        if code == 503 and status == 'unavailable':
            return {'status': 'unavailable'}
        return {'status': 'retry'}
