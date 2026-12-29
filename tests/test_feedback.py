"""Exercise the real local feedback transports against a mock shared Worker."""
from contextlib import closing
import http.cookiejar
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, build_opener, HTTPCookieProcessor

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
from prombee.adapters.android.host import AndroidHost
from prombee.api.app import create_app
from prombee.services.feedback import Feedback, worker_request


ROOT = Path(__file__).resolve().parents[1]
ORIGIN = 'https://feedback.example.test'
PRODUCTION_ORIGIN = 'https://flo-ari-prombee-feedback.prombee-fixture.workers.dev'
URL = ORIGIN + '/v1/apps/prombee'
SECRET = '12ab' * 16
ID = 'ba21' * 8
BODY = '  你好 🐝\n\n**原文**\n末尾空格  \n'
TARGET = {'repository': 'Flo-Ari/Prombee', 'issue': 27}


def authorize_url(**overrides):
    query = {'redirect_uri': ORIGIN + '/v1/auth/github', 'code_challenge_method': 'S256',
             'code_challenge': 'A' * 43, 'client_id': 'mock-app', 'state': 'mock-state'}
    return 'https://github.com/login/oauth/authorize?' + urlencode({**query, **overrides})


class Store:
    def __init__(self, secret=None):
        self.secret = secret

    def load(self):
        return self.secret

    def save(self, secret):
        self.secret = secret

    def clear(self):
        self.secret = None


class Worker:
    def __init__(self):
        self.request = Mock(side_effect=self.reply)
        self.polls = 0
        self.receipts = {}

    def reply(self, url, **kwargs):
        if url == URL + '/auth/start':
            assert kwargs == {}
            return 201, {'secret': SECRET, 'expiresIn': 600, 'authorizationUrl': authorize_url()}
        if url == URL + '/auth/session':
            assert kwargs == {'secret': SECRET}
            self.polls += 1
            return (202, {}) if self.polls == 1 else (200, {'expiresIn': 3600})
        assert url == URL + '/feedback'
        if kwargs['secret'] != SECRET:
            return 401, {}
        assert set(kwargs) == {'secret', 'submission_id', 'body'}
        receipt = kwargs['submission_id']
        if receipt in self.receipts:
            if self.receipts[receipt] != kwargs['body']:
                return 409, {}
            return 200, {'submissionId': receipt, 'status': 'sent'}
        self.receipts[receipt] = kwargs['body']
        raise TimeoutError('simulated loss of the first 201 response')


class FeedbackTests(unittest.TestCase):
    def test_public_config_only_accepts_the_dedicated_workers_dev_origin(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            config = root / 'backend/prombee/resources/feedback.json'
            config.parent.mkdir(parents=True)
            draft_path = root / 'feedback-draft.json'
            provider = Mock(return_value=Store())
            expected = {**TARGET, 'available': False, 'authorized': False}
            self.assertEqual(Feedback.load(root, draft_path=draft_path, store_factory=provider).target(), expected)
            for origin in [ORIGIN, PRODUCTION_ORIGIN.removeprefix('https://'),
                           PRODUCTION_ORIGIN + '/v1', PRODUCTION_ORIGIN + '?x=1', PRODUCTION_ORIGIN + '#x',
                           PRODUCTION_ORIGIN + ':443', 'https://flo-ari-feedback.prombee-fixture.workers.dev',
                           'https://flo-ari-bookee-feedback.prombee-fixture.workers.dev']:
                with self.subTest(origin=origin):
                    config.write_text(json.dumps({'origin': origin}), encoding='utf-8')
                    self.assertEqual(Feedback.load(root, draft_path=draft_path, store_factory=provider).target(), expected)
            provider.assert_not_called()
            config.write_text(json.dumps({'origin': PRODUCTION_ORIGIN, 'issue': 28, 'repository': 'other/repo'}), encoding='utf-8')
            self.assertEqual(Feedback.load(root, draft_path=draft_path, store_factory=provider).target(), {**expected, 'available': True})
            provider.assert_called_once_with(PRODUCTION_ORIGIN)

    def test_bundled_config_contains_only_the_public_prombee_origin(self):
        config = json.loads((ROOT / 'backend/prombee/resources/feedback.json').read_text(encoding='utf-8'))
        self.assertEqual(set(config), {'origin'})
        self.assertEqual(config['origin'], 'https://flo-ari-prombee-feedback.ari3473335390.workers.dev')
        provider = Mock(return_value=Store())
        with tempfile.TemporaryDirectory() as directory:
            client = Feedback.load(ROOT, draft_path=Path(directory) / 'feedback-draft.json', store_factory=provider)
            self.assertEqual(client.target(), {**TARGET, 'available': True, 'authorized': False})
        provider.assert_called_once_with(config['origin'])

    def exercise_transport(self, get, post, worker, store, opened):
        self.assertEqual(get(), {**TARGET, 'available': True, 'authorized': False})
        send = {'action': 'send', 'body': BODY, 'id': ID}
        self.assertEqual(post(send), {'status': 'unauthorized'})
        worker.request.assert_not_called()
        self.assertEqual(post({'action': 'authorize'}), {'status': 'pending'})
        opened.assert_called_once_with({'kind': 'url', 'url': authorize_url()})
        self.assertIsNone(store.secret)
        self.assertEqual(post(send), {'status': 'unauthorized'})
        self.assertEqual(post({'action': 'poll'}), {'status': 'pending'})
        self.assertIsNone(store.secret)
        self.assertEqual(post({'action': 'poll'}), {'status': 'authorized'})
        self.assertEqual(store.secret, SECRET)
        self.assertEqual(get(), {**TARGET, 'available': True, 'authorized': True})
        self.assertEqual(post({'action': 'authorize'}), {'status': 'authorized'})
        self.assertEqual(worker.request.call_count, 3)
        self.assertEqual(post({**send, 'body': ' \n\t'}), {'status': 'invalid'})
        self.assertEqual(post({**send, 'body': '🐝' * 4097}), {'status': 'invalid'})
        self.assertEqual(post(send), {'status': 'retry'})
        self.assertEqual(get()['draft'], {'body': BODY, 'id': ID})
        self.assertEqual(post({**send, 'body': 'other'}), {'status': 'conflict'})
        self.assertEqual(post(send), {'status': 'sent'})
        self.assertEqual(worker.receipts, {ID: BODY})
        self.assertNotIn('draft', get())
        store.secret = 'ee' * 32
        self.assertEqual(post(send), {'status': 'unauthorized'})
        self.assertIsNone(store.secret)

    def test_desktop_local_feedback(self):
        worker, store = Worker(), Store()
        with tempfile.TemporaryDirectory() as directory:
            app = create_app(ROOT, directory, dev=True)
            app.state.services.feedback = Feedback(ORIGIN, store=store, draft_path=Path(directory) / 'draft.json', request=worker.request)
            opened = app.state.services.other.targets.activate = Mock()
            key = {'X-Prombee-Feedback-Key': app.state.feedback_key}
            with TestClient(app) as client:
                self.assertEqual(client.get('/api/feedback').json(), {**TARGET, 'available': False, 'authorized': False})
                self.assertEqual(client.post('/api/feedback', json={'action': 'authorize'}).status_code, 403)
                self.assertEqual(client.post('/api/feedback', json={'action': 'authorize'},
                                             headers={**key, 'Origin': 'https://foreign.example'}).status_code, 403)
                self.assertEqual(client.put('/api/feedback', json={'action': 'authorize'}, headers=key).status_code, 404)
                self.assertEqual(client.post('/api/feedback', json={'action': 'send', 'id': ID, 'body': BODY, 'issue': 27},
                                             headers=key).status_code, 400)
                self.exercise_transport(lambda: client.get('/api/feedback', headers=key).json(),
                                        lambda body: client.post('/api/feedback', json=body, headers=key).json(),
                                        worker, store, opened)

    def test_android_local_feedback(self):
        worker, store = Worker(), Store()
        with tempfile.TemporaryDirectory() as directory, closing(AndroidHost(ROOT, directory)) as host:
            client = build_opener(HTTPCookieProcessor(http.cookiejar.CookieJar()))
            origin = host.url().split('/?')[0]
            url = origin + '/api/feedback'
            with self.assertRaises(HTTPError) as denied:
                client.open(Request(url, data=b'{"action":"authorize"}'))
            with denied.exception as response:
                self.assertEqual(response.code, 403)
            client.open(host.url()).close()

            def call(body=None):
                data = json.dumps(body).encode('utf-8') if body is not None else None
                with client.open(Request(url, data=data, headers={'Content-Type': 'application/json'})) as response:
                    return json.load(response)

            self.assertEqual(call(), {**TARGET, 'available': False, 'authorized': False})
            self.assertEqual(call({'action': 'authorize'}), {'status': 'unavailable'})
            host.services.feedback = Feedback(ORIGIN, store=store, draft_path=Path(directory) / 'draft.json', request=worker.request)
            opened = host.services.other.targets.activate = Mock()
            self.exercise_transport(call, call, worker, store, opened)

    def test_auth_start_requires_a_valid_secret_and_github_callback(self):
        good = {'secret': SECRET, 'expiresIn': 600, 'authorizationUrl': authorize_url()}
        for overrides in [{'secret': 'A' * 64}, {'secret': '80' * 31}, {'expiresIn': 601},
                          {'authorizationUrl': authorize_url().replace('github.com', 'other.example.test')},
                          {'authorizationUrl': authorize_url(redirect_uri=ORIGIN + '/other')},
                          {'authorizationUrl': authorize_url(code_challenge_method='plain')},
                          {'authorizationUrl': authorize_url(code_challenge='')}]:
            with self.subTest(overrides=overrides):
                opened = Mock()
                with tempfile.TemporaryDirectory() as directory:
                    feedback = Feedback(ORIGIN, store=Store(), draft_path=Path(directory) / 'draft.json',
                                        request=Mock(return_value=(201, {**good, **overrides})))
                    self.assertEqual(feedback.action({'action': 'authorize'}, opened), {'status': 'auth-failed'})
                opened.assert_not_called()

    def test_session_is_saved_only_with_a_valid_confirmed_expiry(self):
        for reply in [(200, {'expiresIn': 3601}), (200, {'expiresIn': True}), (401, {})]:
            with self.subTest(reply=reply):
                worker, store = Worker(), Store()
                request = Mock(side_effect=[worker.reply(URL + '/auth/start'), reply])
                with tempfile.TemporaryDirectory() as directory:
                    feedback = Feedback(ORIGIN, store=store, draft_path=Path(directory) / 'draft.json', request=request)
                    self.assertEqual(feedback.action({'action': 'authorize'}, Mock()), {'status': 'pending'})
                    self.assertEqual(feedback.action({'action': 'poll'}, Mock()), {'status': 'auth-failed'})
                self.assertIsNone(store.secret)

    def test_feedback_receipt_controls_outcome_without_leaking_service_data(self):
        for code, reply, outcome in [(200, {'submissionId': 'other', 'status': 'sent'}, 'retry'),
                                     (201, {'submissionId': ID}, 'retry'), (202, {}, 'retry'),
                                     (429, {}, 'retry'), (503, {}, 'retry'), (404, {}, 'retry'),
                                     (422, {'submissionId': ID, 'status': 'rejected'}, 'rejected'),
                                     (409, {'status': 'wrong_account', 'submissionId': ID}, 'wrong-account'),
                                     (409, {'status': 'wrong_account', 'submissionId': 'other'}, 'retry')]:
            with self.subTest(code=code, reply=reply):
                store = Store(SECRET)
                request = Mock(return_value=(code, reply))
                with tempfile.TemporaryDirectory() as directory:
                    feedback = Feedback(ORIGIN, store=store, draft_path=Path(directory) / 'draft.json', request=request)
                    self.assertEqual(feedback.action({'action': 'send', 'id': ID, 'body': BODY}, Mock()), {'status': outcome})
                    self.assertEqual(feedback.target()['draft'], {'body': BODY, 'id': None if outcome == 'rejected' else ID})
                request.assert_called_once_with(URL + '/feedback', secret=SECRET, submission_id=ID, body=BODY)
                self.assertEqual(store.secret, None if outcome == 'wrong-account' else SECRET)

    def test_restart_reuses_the_saved_original_and_id(self):
        worker, store = Worker(), Store(SECRET)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'draft.json'
            feedback = Feedback(ORIGIN, store=store, draft_path=path, request=worker.request)
            send = {'action': 'send', 'id': ID, 'body': BODY}
            self.assertEqual(feedback.action(send, Mock()), {'status': 'retry'})
            self.assertEqual(json.loads(path.read_text(encoding='utf-8')), {'id': ID, 'body': BODY})
            restarted = Feedback(ORIGIN, store=store, draft_path=path, request=worker.request)
            self.assertEqual(restarted.target()['draft'], {'id': ID, 'body': BODY})
            self.assertEqual(restarted.action({**send, 'id': 'ff' * 16}, Mock()), {'status': 'sent'})
            self.assertEqual(worker.receipts, {ID: BODY})
            self.assertFalse(path.exists())

    def test_local_draft_write_failure_prevents_the_network_request(self):
        request = Mock()
        with tempfile.TemporaryDirectory() as directory, patch('prombee.services.feedback.atomic_write', side_effect=OSError):
            feedback = Feedback(ORIGIN, store=Store(SECRET), draft_path=Path(directory) / 'draft.json', request=request)
            self.assertEqual(feedback.action({'action': 'send', 'id': ID, 'body': BODY}, Mock()), {'status': 'draft-unavailable'})
            request.assert_not_called()

    def test_worker_http_requests_have_exact_paths_headers_and_payloads(self):
        with patch('prombee.services.feedback.build_opener') as opener:
            for path, kwargs, code in [('/auth/start', {}, 201), ('/auth/session', {'secret': SECRET}, 202),
                                       ('/feedback', {'secret': SECRET, 'submission_id': ID, 'body': BODY}, 201)]:
                with self.subTest(path=path):
                    response = io.BytesIO(b'{}')
                    response.code = code
                    opener.return_value.open.return_value = response
                    self.assertEqual(worker_request(URL + path, **kwargs), (code, {}))
                    request = opener.return_value.open.call_args.args[0]
                    self.assertEqual(request.get_method(), 'POST')
                    self.assertEqual(request.full_url, URL + path)
                    self.assertEqual(request.get_header('Authorization'), f'Bearer {SECRET}' if kwargs else None)
                    if path == '/feedback':
                        self.assertEqual(request.get_header('Idempotency-key'), ID)
                        self.assertEqual(request.get_header('Content-type'), 'application/json')
                        self.assertEqual(json.loads(request.data), {'body': BODY})
                    else:
                        self.assertIsNone(request.data)
                        self.assertIsNone(request.get_header('Idempotency-key'))
