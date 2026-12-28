"""Post to the configured Prombee Issue using the commenter's GitHub authorization."""
from dataclasses import dataclass, field
from hashlib import sha256
from http.client import HTTPException
import json
from pathlib import Path
import re
import secrets
from threading import Lock
from time import monotonic
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener


REPOSITORY = 'Flo-Ari/Prombee'
DEVICE_PAGE = 'https://github.com/login/device'
MAX_COMMENT = 65536


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def github_request(url, *, payload=None, token=None, expected=200):
    headers = {'Accept': 'application/json', 'User-Agent': 'Prombee'}
    body = None
    if payload is not None:
        body = (json.dumps(payload) if token else urlencode(payload)).encode('utf-8')
        headers['Content-Type'] = 'application/json' if token else 'application/x-www-form-urlencoded'
    if token:
        headers.update({'Authorization': f'Bearer {token}', 'Accept': 'application/vnd.github+json',
                        'X-GitHub-Api-Version': '2026-03-10'})
    # A redirect must never forward the user's token or draft to another destination.
    try:
        with build_opener(NoRedirects()).open(Request(url, data=body, headers=headers), timeout=12) as response:
            if response.status != expected:
                raise OSError('Unexpected GitHub status')
            return json.load(response) if expected == 200 else None
    except HTTPError as error:
        error.close()
        raise


@dataclass
class Authorization:
    expires: float
    device_code: str
    interval: int
    next_poll: float
    token: str = ''
    receipts: dict[str, tuple[bytes, str]] = field(default_factory=dict)


class Feedback:
    def __init__(self, issue=None, client_id=None, *, request=github_request):
        self.issue = issue if type(issue) is int and 0 < issue <= 2147483647 else None
        self.client_id = client_id if isinstance(client_id, str) and re.fullmatch(r'[a-zA-Z0-9]{20,64}', client_id) else None
        self.request = request
        self.sessions: dict[str, Authorization] = {}
        self.lock = Lock()

    @classmethod
    def load(cls, root: Path):
        try:
            public_config = json.loads((root / 'backend/prombee/resources/feedback.json').read_text(encoding='utf-8'))
        except (OSError, ValueError):
            return cls()
        return cls(public_config.get('issue'), public_config.get('clientId')) if isinstance(public_config, dict) else cls()

    def target(self):
        return {'repository': REPOSITORY, 'issue': self.issue, 'available': bool(self.issue and self.client_id)}

    def action(self, payload, open_device_page):
        if not self.target()['available']:
            return {'status': 'unavailable'}
        with self.lock:
            now = monotonic()
            expired = [key for key, session in self.sessions.items() if session.expires <= now]
            for key in expired:
                del self.sessions[key]
            action = payload.get('action')
            if action == 'authorize' and set(payload) == {'action'}:
                return self.authorize()
            key = payload.get('session')
            session = self.sessions.get(key) if isinstance(key, str) else None
            if session is None:
                return {'status': 'unauthorized'}
            if action == 'open' and set(payload) == {'action', 'session'} and session.device_code:
                open_device_page(DEVICE_PAGE)
                return {'status': 'opened'}
            if action == 'cancel' and set(payload) == {'action', 'session'} and session.device_code:
                del self.sessions[key]
                return {'status': 'unauthorized'}
            if action == 'poll' and set(payload) == {'action', 'session'}:
                return self.poll(session)
            if action == 'send' and set(payload) == {'action', 'session', 'issue', 'id', 'body'}:
                return self.send(session, payload)
            raise ValueError('Invalid feedback request')

    def authorize(self):
        if len(self.sessions) >= 16:
            return {'status': 'auth-failed'}
        try:
            response = self.request(DEVICE_PAGE + '/code', payload={'client_id': self.client_id, 'scope': 'public_repo'})
            device_code, code = response['device_code'], response['user_code']
            expires, interval = int(response['expires_in']), max(1, int(response['interval']))
            if not isinstance(device_code, str) or not isinstance(code, str) or not device_code or not code or expires <= 0:
                return {'status': 'auth-failed'}
        except (OSError, HTTPException, ValueError, KeyError, TypeError):
            return {'status': 'auth-failed'}
        now = monotonic()
        key = secrets.token_urlsafe(32)
        self.sessions[key] = Authorization(now + expires, device_code, interval, now + interval)
        return {'status': 'pending', 'session': key, 'code': code, 'interval': interval}

    def poll(self, session):
        if session.token:
            return {'status': 'authorized'}
        if not session.device_code:
            return {'status': 'unauthorized'}
        if monotonic() < session.next_poll:
            return {'status': 'pending', 'interval': session.interval}
        try:
            response = self.request('https://github.com/login/oauth/access_token', payload={
                'client_id': self.client_id, 'device_code': session.device_code,
                'grant_type': 'urn:ietf:params:oauth:grant-type:device_code',
            })
            token = response.get('access_token')
            if isinstance(token, str) and token.startswith('gho_') and response.get('scope') == 'public_repo':
                session.expires = monotonic() + min(int(response.get('expires_in', 28800)), 28800)
                session.token = token
                session.device_code = ''
                return {'status': 'authorized'}
            error = response.get('error')
            if error == 'slow_down':
                session.interval += 5
        except (OSError, HTTPException, ValueError, AttributeError, TypeError):
            error = 'authorization_pending'
        if error in ('authorization_pending', 'slow_down'):
            session.next_poll = monotonic() + session.interval
            return {'status': 'pending', 'interval': session.interval}
        session.expires = 0
        return {'status': 'auth-failed'}

    def send(self, session, payload):
        if not session.token:
            return {'status': 'unauthorized'}
        issue, body, submission = payload['issue'], payload['body'], payload['id']
        if type(issue) is not int or issue != self.issue:
            return {'status': 'unavailable'}
        if not isinstance(body, str) or not body.strip() or len(body) > MAX_COMMENT:
            return {'status': 'invalid'}
        if not isinstance(submission, str) or not re.fullmatch(r'[a-f0-9-]{36}', submission):
            raise ValueError('Invalid feedback submission ID')
        try:
            digest = sha256(body.encode('utf-8')).digest()
        except UnicodeEncodeError:
            return {'status': 'invalid'}
        if submission in session.receipts:
            previous_digest, status = session.receipts[submission]
            return {'status': status if digest == previous_digest else 'invalid'}
        url = f'https://api.github.com/repos/{REPOSITORY}/issues/{self.issue}'
        try:
            target = self.request(url, token=session.token)
            if target['number'] != self.issue or 'pull_request' in target or target['locked'] or target['state'] != 'open':
                return {'status': 'unavailable'}
        except HTTPError as error:
            if error.code == 401:
                session.expires = 0
                return {'status': 'unauthorized'}
            return {'status': 'unavailable' if error.code in (404, 410) else 'failed'}
        except (OSError, HTTPException, ValueError, KeyError, TypeError):
            return {'status': 'failed'}
        try:
            self.request(url + '/comments', token=session.token, payload={'body': body}, expected=201)
        except HTTPError as error:
            if error.code == 401:
                session.expires = 0
                return {'status': 'unauthorized'}
            if 400 <= error.code < 500 and error.code != 408:
                return {'status': 'failed'}
            status = 'uncertain'
        except (OSError, HTTPException):
            status = 'uncertain'
        else:
            status = 'sent'
        # An unconfirmed write may have reached GitHub. Never replay that submission.
        session.receipts[submission] = digest, status
        return {'status': status}
