"""Download the two supported Vosk models and serve browser-ready archives."""
import hashlib
import json
from pathlib import Path
import tarfile
import tempfile
from threading import RLock, Thread
from urllib.request import urlopen
from urllib.error import URLError
from zipfile import ZipFile

from ..adapters.storage import atomic_write

MODELS = {'zh': 'vosk-model-small-cn-0.22', 'en': 'vosk-model-small-en-us-0.15'}
SOURCE = 'https://alphacephei.com/vosk/models/'
MIRROR = 'https://huggingface.co/rhasspy/vosk-models/resolve/main/'
CHECKSUMS = {
    'zh': '3af8b0e7e0f835ae9d414ce5df580237a3cfb08d586c9fbbb0f7ff29ad5b14ba',
    'en': '30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498',
}
MAX_DOWNLOAD = 128 * 1024 * 1024
MAX_EXPANDED = 512 * 1024 * 1024


class SpeechModels:
    def __init__(self, data):
        self.directory = Path(data) / 'speech-models'
        self.preferences = self.directory / 'language.json'
        self.lock = RLock()
        self.jobs = {}

    def archive(self, model):
        if model not in MODELS: raise ValueError('未知语音模型')
        return self.directory / (MODELS[model] + '.tar.gz')

    def status(self):
        with self.lock:
            try: language = json.loads(self.preferences.read_text(encoding='utf-8'))
            except (OSError, ValueError): language = 'auto'
            return {
                'language': language if language in ('auto', *MODELS) else 'auto',
                'models': {
                    model: self.jobs.get(model, {'state': 'ready' if self.archive(model).is_file() else 'missing'})
                    for model in MODELS
                },
            }

    def select(self, value):
        if value not in ('auto', *MODELS): raise ValueError('未知语音语言')
        with self.lock:
            self.directory.mkdir(exist_ok=True)
            atomic_write(self.preferences, json.dumps(value))
            return self.status()

    def download(self, model):
        archive = self.archive(model)
        with self.lock:
            if not archive.is_file() and self.jobs.get(model, {}).get('state') not in ('downloading', 'preparing'):
                self.jobs[model] = {'state': 'downloading', 'bytes': 0, 'total': 0}
                Thread(target=self._download, args=(model, archive), daemon=True).start()
            return self.status()

    def _download(self, model, archive):
        try:
            self.directory.mkdir(exist_ok=True)
            with tempfile.TemporaryDirectory(prefix='.download-', dir=self.directory) as folder:
                source, output = Path(folder) / 'source.zip', Path(folder) / 'model.tar.gz'
                name = MODELS[model] + '.zip'
                try:
                    self._fetch(model, MIRROR + model + '/' + name + '?download=true', source)
                except (URLError, TimeoutError, ValueError):
                    self._fetch(model, SOURCE + name, source)
                with self.lock: self.jobs[model] = {'state': 'preparing'}
                self._pack(source, output, MODELS[model])
                output.replace(archive)
            with self.lock: self.jobs[model] = {'state': 'ready'}
        except Exception as error:
            with self.lock: self.jobs[model] = {'state': 'error', 'error': str(error)}

    def _fetch(self, model, url, path):
        with self.lock: self.jobs[model] = {'state': 'downloading', 'bytes': 0, 'total': 0}
        checksum = hashlib.sha256()
        with urlopen(url, timeout=25) as response, path.open('wb') as target:
            total = int(response.headers.get('Content-Length') or 0)
            size = 0
            while chunk := response.read(256 * 1024):
                size += len(chunk)
                if size > MAX_DOWNLOAD: raise ValueError('语音模型文件过大')
                target.write(chunk)
                checksum.update(chunk)
                with self.lock: self.jobs[model] = {'state': 'downloading', 'bytes': size, 'total': total}
        if checksum.hexdigest() != CHECKSUMS[model]: raise ValueError('语音模型校验失败')

    @staticmethod
    def _pack(source, output, name):
        with ZipFile(source) as model, tarfile.open(output, 'w:gz', compresslevel=1) as archive:
            files = [info for info in model.infolist() if not info.is_dir()]
            paths = {file.filename for file in files}
            if not {name + '/am/final.mdl', name + '/conf/model.conf'} <= paths:
                raise ValueError('语音模型内容不完整')
            if sum(file.file_size for file in files) > MAX_EXPANDED:
                raise ValueError('语音模型文件过大')
            directories = set()
            for file in files:
                parts = file.filename.split('/')
                if parts[0] != name or len(parts) < 2 or any(part in ('', '.', '..') or '\\' in part for part in parts):
                    raise ValueError('语音模型路径无效')
                parts[0] = 'model'
                for depth in range(1, len(parts)):
                    parent = '/'.join(parts[:depth])
                    if parent not in directories:
                        entry = tarfile.TarInfo(parent)
                        entry.type = tarfile.DIRTYPE
                        entry.mode = 0o755
                        archive.addfile(entry)
                        directories.add(parent)
                entry = tarfile.TarInfo('/'.join(parts))
                entry.size = file.file_size
                with model.open(file) as stream:
                    archive.addfile(entry, stream)
