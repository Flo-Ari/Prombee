from hashlib import sha256
from io import BytesIO
from pathlib import Path
import sys
import tarfile
from tempfile import TemporaryDirectory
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
