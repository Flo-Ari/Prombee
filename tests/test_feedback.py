"""Feedback contracts over both local transports with GitHub fully replaced."""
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
from urllib.parse import parse_qs
from urllib.request import Request, build_opener, HTTPCookieProcessor
from uuid import uuid4

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
from prombee.adapters.android.host import AndroidHost
from prombee.api.app import create_app
from prombee.services.feedback import Feedback, github_request


ROOT = Path(__file__).resolve().parents[1]
ISSUE = 'https://api.github.com/repos/Flo-Ari/Prombee/issues/27'
CLIENT_ID = 'Ov23FeedbackTests0001'
TOKEN = 'gho_mock_not_a_credential'
BODY = '  你好 🐝\n\n**原文**\n末尾空格  \n'


class GitHub:
    def __init__(self):
        self.posts = []
        self.polls = 0
        self.failure = None
        self.issue = {'number': 27, 'state': 'open', 'locked': False}

    def request(self, url, *, payload=None, token=None, expected=200):
        if url == 'https://github.com/login/device/code':
            assert payload == {'client_id': CLIENT_ID, 'scope': 'public_repo'} and token is None
            return {'device_code': 'mock-device-secret', 'user_code': 'ABCD-WXYZ', 'expires_in': 120, 'interval': 5}
        if url == 'https://github.com/login/oauth/access_token':
            assert payload == {'client_id': CLIENT_ID, 'device_code': 'mock-device-secret',
                               'grant_type': 'urn:ietf:params:oauth:grant-type:device_code'} and token is None
            self.polls += 1
            if self.polls == 1:
                return {'error': 'slow_down'}
            return {'access_token': TOKEN, 'scope': 'public_repo'}
        assert token == TOKEN
        if url == ISSUE and payload is None:
            return self.issue
        assert url == ISSUE + '/comments' and expected == 201
        if self.failure == 'rejected':
            with HTTPError(url, 422, 'Rejected', {}, io.BytesIO()) as response:
                raise response
        self.posts.append(payload)
        if self.failure == 'unconfirmed':
            raise TimeoutError('mock response lost')


class FeedbackTests(unittest.TestCase):
    def test_authorization_config_cannot_change_target(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            config = root / 'backend/prombee/resources/feedback.json'
            config.parent.mkdir(parents=True)
            config.write_text(json.dumps({'clientId': CLIENT_ID, 'issue': 28, 'repository': 'other/repo'}), encoding='utf-8')
            self.assertEqual(Feedback.load(root).target(), {'repository': 'Flo-Ari/Prombee', 'issue': 27, 'available': True})

    def test_default_exposes_fixed_target_but_blocks_writes_without_authorization(self):
        with tempfile.TemporaryDirectory() as directory, patch('prombee.services.feedback.build_opener') as network:
            app = create_app(ROOT, directory, dev=True)
            fixed_target = {'repository': 'Flo-Ari/Prombee', 'issue': 27, 'available': False}
            self.assertEqual(Feedback.load(Path(directory)).target(), fixed_target)
            with TestClient(app) as client:
                self.assertEqual(client.get('/api/feedback').json(), fixed_target)
                self.assertEqual(client.post('/api/feedback', json={'action': 'authorize'}).json(), {'status': 'unavailable'})
                self.assertEqual(client.post('/api/feedback', json={
                    'action': 'send', 'issue': 27, 'body': BODY, 'id': str(uuid4()), 'session': 'untrusted',
                }).json(), {'status': 'unavailable'})
                network.assert_not_called()

    def exercise_transport(self, get, post, github, clock, opened):
        self.assertEqual(get(), {'repository': 'Flo-Ari/Prombee', 'issue': 27, 'available': True})
        send = {'action': 'send', 'issue': 27, 'body': BODY, 'id': str(uuid4())}
        self.assertEqual(post(send), {'status': 'unauthorized'})
        pending = post({'action': 'authorize'})
        self.assertEqual(pending, {'status': 'pending', 'session': pending['session'], 'code': 'ABCD-WXYZ', 'interval': 5})
        session = {'session': pending['session']}
        send.update(session)
        self.assertEqual(post(send), {'status': 'unauthorized'})
        self.assertEqual(post({'action': 'open', **session}), {'status': 'opened'})
        opened.assert_called_once_with({'kind': 'url', 'url': 'https://github.com/login/device'})
        poll = {'action': 'poll', **session}
        self.assertEqual(post(poll), {'status': 'pending', 'interval': 5})
        self.assertEqual(github.polls, 0)
        clock.return_value += 5
        self.assertEqual(post(poll), {'status': 'pending', 'interval': 10})
        clock.return_value += 10
        self.assertEqual(post(poll), {'status': 'authorized'})
        self.assertEqual(github.posts, [])

        self.assertEqual(post({**send, 'issue': 28}), {'status': 'unavailable'})
        self.assertEqual(post({**send, 'body': ' \n\t'}), {'status': 'invalid'})
        github.issue['state'] = 'closed'
        self.assertEqual(post(send), {'status': 'unavailable'})
        github.issue['state'] = 'open'
        github.issue['locked'] = True
        self.assertEqual(post(send), {'status': 'unavailable'})
        github.issue['locked'] = False
        github.issue['pull_request'] = {}
        self.assertEqual(post(send), {'status': 'unavailable'})
        del github.issue['pull_request']
        self.assertEqual(github.posts, [])

        github.failure = 'rejected'
        self.assertEqual(post(send), {'status': 'failed'})
        github.failure = None
        self.assertEqual(post(send), {'status': 'sent'})
        self.assertEqual(post(send), {'status': 'sent'})
        self.assertEqual(post({**send, 'body': 'different'}), {'status': 'invalid'})
        self.assertEqual(github.posts, [{'body': BODY}])

        github.failure = 'unconfirmed'
        send.update(id=str(uuid4()))
        self.assertEqual(post(send), {'status': 'uncertain'})
        self.assertEqual(post(send), {'status': 'uncertain'})
        self.assertEqual(github.posts, [{'body': BODY}, {'body': BODY}])

    def test_desktop_feedback(self):
        github = GitHub()
        with tempfile.TemporaryDirectory() as directory, patch('prombee.services.feedback.monotonic', return_value=0) as clock:
            app = create_app(ROOT, directory, dev=True)
            app.state.services.feedback = Feedback(CLIENT_ID, request=github.request)
            opened = app.state.services.other.targets.activate = Mock()
            with TestClient(app) as client:
                self.assertEqual(client.post('/api/feedback', json={'action': 'authorize'},
                                             headers={'Origin': 'https://foreign.example'}).status_code, 403)
                self.assertEqual(client.put('/api/feedback', json={'action': 'authorize'}).status_code, 404)
                self.exercise_transport(lambda: client.get('/api/feedback').json(),
                                        lambda body: client.post('/api/feedback', json=body).json(), github, clock, opened)

    def test_android_feedback(self):
        github = GitHub()
        with tempfile.TemporaryDirectory() as directory, patch('prombee.services.feedback.monotonic', return_value=0) as clock:
            with closing(AndroidHost(ROOT, directory)) as host:
                opened = host.services.other.targets.activate = Mock()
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

                self.assertEqual(call(), {'repository': 'Flo-Ari/Prombee', 'issue': 27, 'available': False})
                self.assertEqual(call({'action': 'authorize'}), {'status': 'unavailable'})
                host.services.feedback = Feedback(CLIENT_ID, request=github.request)
                self.exercise_transport(call, call, github, clock, opened)

    def test_github_http_encoding_keeps_original_comment_and_expects_created(self):
        with patch('prombee.services.feedback.build_opener') as opener:
            response = io.BytesIO(b'{}')
            response.status = 200
            opener.return_value.open.return_value = response
            github_request('https://github.com/login/device/code', payload={'client_id': CLIENT_ID, 'scope': 'public_repo'})
            request = opener.return_value.open.call_args.args[0]
            self.assertEqual(parse_qs(request.data.decode()), {'client_id': [CLIENT_ID], 'scope': ['public_repo']})
            self.assertIsNone(request.get_header('Authorization'))

            response = io.BytesIO(b'')
            response.status = 201
            opener.return_value.open.return_value = response
            github_request(ISSUE + '/comments', payload={'body': BODY}, token=TOKEN, expected=201)
            request = opener.return_value.open.call_args.args[0]
            self.assertEqual(json.loads(request.data), {'body': BODY})
            self.assertEqual(request.full_url, ISSUE + '/comments')
            self.assertEqual(request.get_method(), 'POST')
            self.assertEqual(request.get_header('Authorization'), f'Bearer {TOKEN}')
