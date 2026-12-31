from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from pathlib import Path
import sys
import tarfile
from tempfile import TemporaryDirectory
from threading import Thread
from time import monotonic, sleep
import unittest
from unittest.mock import patch
from urllib.error import URLError
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
from prombee.services.speech_models import MODELS, SpeechModels


class SpeechModelTests(unittest.TestCase):
    def test_download_retries_and_only_publishes_a_verified_archive(self):
        with TemporaryDirectory() as data:
            handler = SpeechModels(data)
            target = handler.archive('en')
            with patch('prombee.services.speech_models.urlopen', side_effect=URLError('offline')):
                handler._download('en', target)
            self.assertEqual(handler.status()['models']['en']['state'], 'error')
            self.assertFalse(target.exists())
            buffer = BytesIO()
            with ZipFile(buffer, 'w') as archive:
                for name in ('am/final.mdl', 'conf/model.conf'):
                    archive.writestr(MODELS['en'] + '/' + name, b'model fixture')
            data = buffer.getvalue()
            response = BytesIO(data)
            response.headers = {'Content-Length': str(len(data))}
            with patch.dict('prombee.services.speech_models.CHECKSUMS', en=sha256(data).hexdigest()):
                with patch('prombee.services.speech_models.urlopen', side_effect=[URLError('mirror'), response]) as fetch:
                    handler._download('en', target)
                    self.assertEqual(fetch.call_count, 2)
            self.assertEqual(handler.status()['models']['en']['state'], 'ready')
            with tarfile.open(target) as archive:
                self.assertTrue(archive.getmember('model/am').isdir())
                self.assertEqual(archive.extractfile('model/am/final.mdl').read(), b'model fixture')
            self.assertEqual(handler.select('en')['language'], 'en')
            self.assertEqual(SpeechModels(handler.directory.parent).status()['language'], 'en')

    def test_unknown_model_is_rejected(self):
        with TemporaryDirectory() as data:
            with self.assertRaises(ValueError):
                SpeechModels(data).archive('../another-file')

    def test_custom_url_validation_and_restart(self):
        with TemporaryDirectory() as data:
            handler = SpeechModels(data)
            for invalid in ('file:///tmp/model.zip', 'https://', 'http://user:secret@host/model.zip',
                            'http://host:65536/model.zip', 'https://model host/file.zip'):
                with self.subTest(invalid=invalid), self.assertRaisesRegex(ValueError, 'HTTP'):
                    handler.download('custom', invalid)
            self.assertEqual(handler.status()['customUrl'], '')
            self.assertEqual(handler.select_model('ja')['model'], 'ja')
            self.assertEqual(SpeechModels(data).status()['model'], 'ja')

    def test_custom_download_error_retry_and_persisted_archive(self):
        buffer = BytesIO()
        with ZipFile(buffer, 'w') as archive:
            for name in ('am/final.mdl', 'conf/model.conf', 'graph/HCLG.fst'):
                archive.writestr('custom-vosk/' + name, b'fixture')
        model_zip = buffer.getvalue()
        responses = iter((b'not a ZIP', model_zip))

        class DownloadHost(BaseHTTPRequestHandler):
            def do_GET(self):
                body = next(responses)
                self.send_response(200)
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args):
                pass

        def wait_for_state(handler, expected):
            deadline = monotonic() + 5
            state = handler.status()['models']['custom']
            while state['state'] in ('downloading', 'preparing') and monotonic() < deadline:
                sleep(.01)
                state = handler.status()['models']['custom']
            self.assertEqual(state['state'], expected, state)
            return state

        with ThreadingHTTPServer(('127.0.0.1', 0), DownloadHost) as server, TemporaryDirectory() as data:
            listener = Thread(target=server.serve_forever, daemon=True)
            listener.start()
            try:
                url = f'http://127.0.0.1:{server.server_port}/model.zip'
                handler = SpeechModels(data)
                handler.download('custom', url)
                failure = wait_for_state(handler, 'error')
                self.assertFalse(handler.archive(failure['archiveId']).exists())
                handler.download('custom', url)
                ready = wait_for_state(handler, 'ready')
                restarted = SpeechModels(data)
                settings = restarted.status()
                self.assertEqual((settings['model'], settings['customUrl']), ('custom', url))
                self.assertEqual(settings['models']['custom'], {**ready, 'name': 'model'})
                for key, name in MODELS.items():
                    self.assertEqual(settings['models'][key]['name'], name)
                with tarfile.open(restarted.archive(ready['archiveId'])) as archive:
                    self.assertEqual(archive.extractfile('model/graph/HCLG.fst').read(), b'fixture')
            finally:
                server.shutdown()
