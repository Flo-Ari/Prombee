"""Download Vosk models and serve browser-ready archives."""
import hashlib
import json
from pathlib import Path
import re
import tarfile
import tempfile
from threading import RLock, Thread
from urllib.parse import unquote, urlsplit
from urllib.request import HTTPRedirectHandler, build_opener, urlopen
from urllib.error import URLError
from zipfile import BadZipFile, ZipFile

from ..adapters.storage import atomic_write

MODELS = {
    'zh': 'vosk-model-small-cn-0.22',
    'en': 'vosk-model-small-en-us-0.15',
    'en-in': 'vosk-model-small-en-in-0.4',
    'ja': 'vosk-model-small-ja-0.22',
}
SOURCE = 'https://alphacephei.com/vosk/models/'
MIRROR = 'https://huggingface.co/rhasspy/vosk-models/resolve/main/'
CHECKSUMS = {
    'zh': '3af8b0e7e0f835ae9d414ce5df580237a3cfb08d586c9fbbb0f7ff29ad5b14ba',
    'en': '30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498',
    'en-in': '20663dcac4d5cb783a579c54d98339344a688e4ec6e1b4a4b059fd1235454cc7',
    'ja': 'efa092d280153a77615e9e0c7d7283e93e600de3d19d3bec686c57ef19d52eac',
}
MAX_DOWNLOAD = 128 * 1024 * 1024
MAX_EXPANDED = 512 * 1024 * 1024
LANGUAGES = ('auto', 'zh', 'en')
MODEL_OPTIONS = ('auto', *MODELS, 'custom')


def model_url(url):
    value = url.strip() if isinstance(url, str) else ''
    try:
        parts = urlsplit(value)
        if (re.search(r'[\s\\\x00-\x1f\x7f]', value) or len(value) > 4096
                or parts.scheme not in ('http', 'https') or not parts.hostname
                or parts.username is not None or parts.password is not None
                or parts.port == 0 or parts.fragment):
            raise ValueError
    except ValueError:
        raise ValueError('请输入有效的 HTTP 或 HTTPS 下载地址') from None
    return value


class ModelRedirectHandler(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return super().redirect_request(req, fp, code, msg, headers, model_url(newurl))


class SpeechModels:
    def __init__(self, data):
        self.directory = Path(data) / 'speech-models'
        self.preferences = self.directory / 'language.json'
        self.model_preferences = self.directory / 'model.json'
        self.lock = RLock()
        self.jobs = {}

    def archive(self, model):
        if isinstance(model, str) and re.fullmatch(r'custom-[0-9a-f]{64}', model):
            return self.directory / (model + '.tar.gz')
        if model in MODELS:
            return self.directory / (MODELS[model] + '.tar.gz')
        raise ValueError('未知语音模型')

    def _model_settings(self):
        try:
            settings = json.loads(self.model_preferences.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            settings = {}
        if not isinstance(settings, dict):
            settings = {}
        model = settings.get('model')
        url = settings.get('customUrl')
        return model if model in MODEL_OPTIONS else 'auto', url if isinstance(url, str) else ''

    def _save_model_settings(self, model, url):
        self.directory.mkdir(parents=True, exist_ok=True)
        atomic_write(self.model_preferences, json.dumps({'model': model, 'customUrl': url}))

    @staticmethod
    def _custom_id(url):
        return 'custom-' + hashlib.sha256(url.encode()).hexdigest()

    @staticmethod
    def _custom_name(url):
        name = unquote(Path(urlsplit(url).path).name).strip()
        return re.sub(r'\.zip$', '', name, flags=re.IGNORECASE)

    def _model_state(self, model):
        return self.jobs.get(model, {'state': 'ready' if self.archive(model).is_file() else 'missing'})

    def status(self):
        with self.lock:
            try: language = json.loads(self.preferences.read_text(encoding='utf-8'))
            except (OSError, ValueError): language = 'auto'
            model, url = self._model_settings()
            models = {name: {**self._model_state(name), 'name': MODELS[name]} for name in MODELS}
            models['custom'] = {'state': 'missing'}
            if url:
                custom = self._custom_id(url)
                custom_name = self._custom_name(url)
                models['custom'] = {**self._model_state(custom), 'archiveId': custom,
                                    **({'name': custom_name} if custom_name else {})}
            return {
                'language': language if language in LANGUAGES else 'auto',
                'model': model,
                'customUrl': url,
                'models': models,
            }

    def select(self, value):
        if value not in LANGUAGES: raise ValueError('未知语音语言')
        with self.lock:
            self.directory.mkdir(exist_ok=True)
            atomic_write(self.preferences, json.dumps(value))
            return self.status()

    def select_model(self, model):
        if model not in MODEL_OPTIONS:
            raise ValueError('未知语音模型')
        with self.lock:
            _, url = self._model_settings()
            self._save_model_settings(model, url)
            return self.status()

    def download(self, model, url=None):
        with self.lock:
            if model == 'custom':
                url = model_url(url)
                self._save_model_settings('custom', url)
                model = self._custom_id(url)
            elif model in MODELS:
                url = None
            else:
                raise ValueError('未知语音模型')
            archive = self.archive(model)
            if self._model_state(model)['state'] in ('missing', 'error'):
                self.jobs[model] = {'state': 'downloading', 'bytes': 0, 'total': 0}
                Thread(target=self._download, args=(model, archive, url), daemon=True).start()
            return self.status()

    def _download(self, model, archive, url=None):
        try:
            self.directory.mkdir(exist_ok=True)
            with tempfile.TemporaryDirectory(prefix='.download-', dir=self.directory) as folder:
                source, output = Path(folder) / 'source.zip', Path(folder) / 'model.tar.gz'
                name = MODELS.get(model)
                if url:
                    self._fetch(model, url, source, custom=True)
                elif model in ('zh', 'en'):
                    try:
                        self._fetch(model, MIRROR + model + '/' + name + '.zip?download=true', source)
                    except (URLError, TimeoutError, ValueError):
                        self._fetch(model, SOURCE + name + '.zip', source)
                else:
                    self._fetch(model, SOURCE + name + '.zip', source)
                with self.lock: self.jobs[model] = {'state': 'preparing'}
                try:
                    self._pack(source, output, name)
                except BadZipFile:
                    raise ValueError('语音模型必须是有效的 ZIP 文件') from None
                output.replace(archive)
            with self.lock: self.jobs[model] = {'state': 'ready'}
        except Exception as error:
            with self.lock: self.jobs[model] = {'state': 'error', 'error': str(error)}

    def _fetch(self, model, url, path, custom=False):
        with self.lock: self.jobs[model] = {'state': 'downloading', 'bytes': 0, 'total': 0}
        checksum = hashlib.sha256()
        open_url = build_opener(ModelRedirectHandler()).open if custom else urlopen
        with open_url(url, timeout=25) as response, path.open('wb') as target:
            total = int(response.headers.get('Content-Length') or 0)
            if total > MAX_DOWNLOAD:
                raise ValueError('语音模型文件过大')
            size = 0
            while chunk := response.read(256 * 1024):
                size += len(chunk)
                if size > MAX_DOWNLOAD: raise ValueError('语音模型文件过大')
                target.write(chunk)
                if not custom:
                    checksum.update(chunk)
                with self.lock: self.jobs[model] = {'state': 'downloading', 'bytes': size, 'total': total}
        if not custom and checksum.hexdigest() != CHECKSUMS[model]:
            raise ValueError('语音模型校验失败')

    @staticmethod
    def _pack(source, output, name):
        with ZipFile(source) as model, tarfile.open(output, 'w:gz', compresslevel=1) as archive:
            files = [info for info in model.infolist() if not info.is_dir()]
            prefix = name + '/' if name else ''
            if name is None:
                roots = {file.filename.split('/')[0] for file in files}
                if len(roots) == 1:
                    prefix = roots.pop() + '/'
            paths = {file.filename for file in files}
            if not {prefix + 'am/final.mdl', prefix + 'conf/model.conf'} <= paths:
                raise ValueError('语音模型内容不完整')
            if name is None and not ({prefix + 'graph/HCLG.fst'} <= paths or {
                prefix + 'graph/HCLr.fst', prefix + 'graph/Gr.fst',
            } <= paths):
                raise ValueError('语音模型内容不完整')
            if len(paths) != len(files):
                raise ValueError('语音模型路径无效')
            if sum(file.file_size for file in files) > MAX_EXPANDED:
                raise ValueError('语音模型文件过大')
            directories = set()
            for file in files:
                parts = file.filename.split('/')
                if not file.filename.startswith(prefix) or any(part in ('', '.', '..') or '\\' in part for part in parts):
                    raise ValueError('语音模型路径无效')
                parts = ['model', *file.filename.removeprefix(prefix).split('/')]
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
