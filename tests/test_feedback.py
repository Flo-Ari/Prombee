from pathlib import Path
from shutil import copytree
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import Mock, patch
from urllib.error import HTTPError
from urllib.request import HTTPCookieProcessor, Request, build_opener
import json

from fastapi.testclient import TestClient

from prombee.adapters.mobile.host import MobileHost
from prombee.api.app import create_app
from prombee.services.feedback import FEEDBACK_PATH, Feedback, worker_request


ROOT = Path(__file__).resolve().parents[1]
ORIGIN = 'https://flo-ari-prombee-feedback.prombee-fixture.workers.dev'
ID = 'a' * 32
BODY = '  原文 😃\n第二行  \n'
TARGET = {'repository': 'Flo-Ari/Prombee', 'issue': 27}
SEND = {'action': 'send', 'id': ID, 'body': BODY}


def receipt(status, submission=ID):
    return {'status': status, 'submissionId': submission}


class TestFeedback(TestCase):
    def test_load_only_accepts_the_dedicated_worker(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            path = root / 'backend/prombee/resources/feedback.json'
            path.parent.mkdir(parents=True)
            for origin in [ORIGIN, '', ORIGIN + '/extra', ORIGIN + ':443',
                           'https://flo-ari-bookee-feedback.prombee-fixture.workers.dev']:
                path.write_text(json.dumps({'origin': origin}), encoding='utf-8')
                feedback = Feedback.load(root, draft_path=root / 'draft.json')
                self.assertEqual(feedback.target(), {**TARGET, 'available': origin == ORIGIN})

    def test_worker_request_is_anonymous_and_redirects_are_blocked(self):
        with patch('prombee.services.feedback.build_opener') as opener:
            response = opener.return_value.open.return_value
            response.code = 201
            response.read.return_value = json.dumps(receipt('sent')).encode()
            self.assertEqual(worker_request(ORIGIN + FEEDBACK_PATH, submission_id=ID, body=BODY),
                             (201, receipt('sent')))
            request, = opener.return_value.open.call_args.args
            self.assertEqual(request.full_url, ORIGIN + FEEDBACK_PATH)
            self.assertEqual(request.method, 'POST')
            self.assertEqual(json.loads(request.data), {'body': BODY})
            self.assertEqual(request.get_header('Idempotency-key'), ID)
            self.assertIsNone(request.get_header('Authorization'))
            self.assertIsNone(request.get_header('Cookie'))
            self.assertIsNone(opener.call_args.args[0].redirect_request())

    def test_retries_after_restart_retain_body_and_id_and_check_the_receipt(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / 'draft.json'
            request = Mock(side_effect=[OSError(), (201, receipt('sent', 'b' * 32)), (200, receipt('sent'))])
            feedback = Feedback(ORIGIN, draft_path=path, request=request)
            self.assertEqual(feedback.action(SEND), {'status': 'retry'})
            restarted = Feedback(ORIGIN, draft_path=path, request=request)
            self.assertEqual(restarted.target()['draft'], {'body': BODY, 'id': ID})
            self.assertEqual(restarted.action({**SEND, 'body': 'modified'}), {'status': 'conflict'})
            self.assertEqual(restarted.action({**SEND, 'id': 'b' * 32}), {'status': 'retry'})
            self.assertEqual(restarted.action(SEND), {'status': 'sent'})
            self.assertFalse(path.exists())
            self.assertEqual(request.call_count, 3)
            for call in request.call_args_list:
                self.assertEqual(call.args, (ORIGIN + FEEDBACK_PATH,))
                self.assertEqual(call.kwargs, {'submission_id': ID, 'body': BODY})

    def test_legacy_pending_draft_requires_an_explicit_local_edit_before_reuse(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / 'draft.json'
            request = Mock()
            path.write_text(json.dumps({'body': BODY, 'id': ID}), encoding='utf-8')
            feedback = Feedback(ORIGIN, draft_path=path, request=request)
            self.assertTrue(feedback.target()['legacyPending'])
            self.assertEqual(feedback.action(SEND), {'status': 'legacy-pending'})
            self.assertEqual(feedback.action({'action': 'edit-legacy'}), {'status': 'editable'})
            self.assertEqual(feedback.target()['draft'], {'body': BODY, 'id': None})
            self.assertNotIn('legacyPending', feedback.target())
            request.assert_not_called()

    def test_known_failure_retains_draft_and_only_definitive_rejection_allows_edits(self):
        responses = [(503, {'status': 'unavailable'}), (429, {'status': 'rate-limited'}), (422, receipt('rejected'))]
        with TemporaryDirectory() as directory:
            path = Path(directory) / 'draft.json'
            request = Mock(side_effect=responses)
            feedback = Feedback(ORIGIN, draft_path=path, request=request)
            for status in ('unavailable', 'rate-limited', 'rejected'):
                self.assertEqual(feedback.action(SEND), {'status': status})
                self.assertEqual(feedback.target()['draft'], {'body': BODY, 'id': None if status == 'rejected' else ID})
            for body in (' ', '中' * 5462, '\x00', chr(0xd800)):
                self.assertEqual(feedback.action({**SEND, 'body': body}), {'status': 'invalid'})
            self.assertEqual(request.call_count, 3)

    def test_failed_draft_write_never_sends(self):
        with TemporaryDirectory() as directory, patch('prombee.services.feedback.atomic_write', side_effect=OSError):
            request = Mock()
            feedback = Feedback(ORIGIN, draft_path=Path(directory) / 'draft.json', request=request)
            self.assertEqual(feedback.action(SEND), {'status': 'draft-unavailable'})
            request.assert_not_called()

    def test_desktop_local_transport(self):
        with TemporaryDirectory() as directory:
            app = create_app(ROOT, directory)
            request = Mock(return_value=(201, receipt('sent')))
            app.state.services.feedback.request = request
            key = {'X-Prombee-Feedback-Key': app.state.feedback_key}
            with TestClient(app) as client:
                self.assertEqual(client.get('/api/feedback').json(), {**TARGET, 'available': False})
                self.assertEqual(client.post('/api/feedback', json=SEND).status_code, 403)
                self.assertEqual(client.post('/api/feedback', json=SEND, headers={**key, 'Origin': 'https://outside.test'}).status_code, 403)
                self.assertEqual(client.put('/api/feedback', json=SEND, headers=key).status_code, 404)
                self.assertEqual(client.post('/api/feedback', json={'action': 'authorize'}, headers=key).status_code, 400)
                self.assertEqual(client.post('/api/feedback', json={**SEND, 'issue': 27}, headers=key).status_code, 400)
                self.assertEqual(client.post('/api/feedback', json={**SEND, 'body': 'x' * 100_000}, headers=key).status_code, 413)
                self.assertEqual(client.get('/api/feedback', headers=key).json(), {**TARGET, 'available': True})
                self.assertEqual(client.post('/api/feedback', json=SEND, headers=key).json(), {'status': 'sent'})
            request.assert_called_once()

    def test_android_loopback_transport_without_native_credentials(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            copytree(ROOT / 'backend/prombee/resources', root / 'backend/prombee/resources')
            ui = root / 'frontend/dist/index.html'
            ui.parent.mkdir(parents=True)
            ui.write_text('test client', encoding='utf-8')
            host = MobileHost(root, root / 'data')
            request = Mock(return_value=(201, receipt('sent')))
            host.services.feedback = Feedback(ORIGIN, draft_path=root / 'draft.json', request=request)
            try:
                origin = host.url().split('/?')[0]
                client = build_opener(HTTPCookieProcessor())
                with self.assertRaises(HTTPError) as error:
                    client.open(origin + '/api/feedback')
                with error.exception as response:
                    self.assertEqual(response.code, 403)
                with client.open(host.url()) as response:
                    self.assertEqual(response.read(), b'test client')
                with client.open(origin + '/api/feedback') as response:
                    self.assertEqual(json.load(response), {**TARGET, 'available': True})
                headers = {'Content-Type': 'application/json'}
                with self.assertRaises(HTTPError) as error:
                    client.open(Request(origin + '/api/feedback', data=b'x' * 100_001, headers=headers))
                with error.exception as response:
                    self.assertEqual(response.code, 413)
                with client.open(Request(origin + '/api/feedback', data=json.dumps(SEND).encode(), headers=headers)) as response:
                    self.assertEqual(json.load(response), {'status': 'sent'})
            finally:
                host.close()
            request.assert_called_once()
