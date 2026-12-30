"""Authenticated loopback transport for embedded mobile CPython runtimes.

Android ships no compiled FastAPI dependencies: this thin transport calls the
same ApplicationServices as the desktop FastAPI API. No external server needed.
"""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from http.cookies import SimpleCookie
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit, parse_qsl
import json
import mimetypes
import secrets
import tempfile

from ... import __version__
from ...services.application import ApplicationServices
from ...services.feedback import MAX_FEEDBACK_REQUEST_BYTES
from ...services.library import ConflictError

MAX_BODY = 20 * 1024 * 1024
MAX_UPLOAD = 64 * 1024 * 1024
READ = {'state', 'library', 'display', 'feedback', 'other', 'skills', 'dev', 'speech'}
WRITE = {'state', 'library', 'display', 'feedback', 'other', 'picker', 'attachments', 'reset', 'recovery', 'update', 'native', 'speech'}


class MobileHost:
    def __init__(self, root, data, native=None):
        self.native = native
        self.root = Path(root).resolve()
        self.data = Path(data).resolve()
        self.token = secrets.token_urlsafe(32)
        self.services = ApplicationServices(self.root, self.data, dev=True, picker=self.pick)
        if self.native: self.services.publish_file = self.publish
        owner = self
        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args): pass
            def do_GET(self): owner.handle(self)
            def do_POST(self): owner.handle(self)
            def do_PUT(self): owner.handle(self)
        self.http = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.http.daemon_threads = True
        self.thread = Thread(target=self.http.serve_forever, daemon=True, name='prombee-android-api')
        self.thread.start()

    def url(self):
        return f'http://127.0.0.1:{self.http.server_port}/?mobile=1&token={self.token}'

    def pick(self, kind, initial=''):
        if kind == 'folder':
            folder = self.data / '词集'
            folder.mkdir(exist_ok=True)
            return str(folder)
        if self.native is None: return None
        try:
            return str(self.native.pick(kind, initial)) or None
        except Exception as error:
            raise OSError('无法选择文件：' + str(error).split('\n', 1)[0]) from error

    def copy(self, text, identifiers):
        paths = self.services.attachments.paths(json.loads(identifiers))
        if self.native: self.native.copy(text, json.dumps(paths))
        return True

    def publish(self, path):
        try:
            self.native.publishExport(str(path))
        except Exception as error:
            raise OSError('无法写入所选文件：' + str(error).split('\n', 1)[0]) from error

    def native_action(self, payload):
        if not self.native: raise ValueError('本机接口不可用')
        if payload.get('action') == 'copy':
            self.copy(payload.get('text', ''), json.dumps(payload.get('files', [])))
            return {'ok': True}
        if payload.get('action') == 'shareAttachments':
            identifiers = payload.get('files')
            if not isinstance(identifiers, list) or not identifiers or not all(isinstance(i, str) for i in identifiers):
                raise ValueError('请选择要分享的附件')
            paths = self.services.attachments.paths(identifiers)
            error = str(self.native.shareAttachments(json.dumps(paths)))
            if error: raise ValueError(error)
            return {'ok': True}
        raise ValueError('未知本机操作')

    def close(self):
        self.http.shutdown(); self.http.server_close(); self.services.close()

    def handle(self, request):
        parsed = urlsplit(request.path)
        query = dict(parse_qsl(parsed.query))
        origin = f'http://127.0.0.1:{self.http.server_port}'
        cookies = SimpleCookie()
        try: cookies.load(request.headers.get('Cookie', ''))
        except Exception: pass
        cookie = cookies.get('prombee_session')
        authenticated = cookie is not None and secrets.compare_digest(cookie.value, self.token)
        bootstrap = request.command == 'GET' and parsed.path == '/' and secrets.compare_digest(query.get('token', ''), self.token)
        if request.headers.get('Host') != origin.removeprefix('http://') or request.headers.get('Origin', origin) != origin:
            return self.reply(request, 403, {'error': 'Origin rejected'})
        if not authenticated and not bootstrap:
            return self.reply(request, 403, {'error': 'Session required'})
        try:
            if parsed.path.startswith('/api/'):
                resource = parsed.path.removeprefix('/api/')
                if request.command == 'GET':
                    if resource.startswith('speech/model/'):
                        path = self.services.speech_models.archive(resource.removeprefix('speech/model/'))
                        if not path.is_file(): return self.reply(request, 404, {'error': '语音模型尚未下载'})
                        return self.file(request, path, 'application/gzip')
                    if resource.startswith('attachments/'):
                        entry = self.services.attachments.get(resource.split('/')[1])
                        return self.file(request, Path(entry['path']), entry['type'])
                    if resource == 'dev': value = {'enabled': False}
                    elif resource == 'update': value = self.services.updater.snapshot()
                    elif resource == 'shortcuts': value = {'bindings': {}}
                    elif resource == 'floating': value = {'enabled': False}
                    elif resource in READ: value = self.services.read(resource, query)
                    else: return self.reply(request, 404, {'error': 'Not found'})
                else:
                    size = int(request.headers.get('Content-Length', '-1'))
                    if resource == 'attachments/upload':
                        if not 0 <= size <= MAX_UPLOAD: raise ValueError('移动端附件不可超过 64 MB')
                        with tempfile.TemporaryFile() as stream:
                            left = size
                            while left:
                                chunk = request.rfile.read(min(1024 * 1024, left))
                                if not chunk: raise ValueError('附件传输未完成')
                                stream.write(chunk); left -= len(chunk)
                            stream.seek(0)
                            scope = self.services.attachments.validate_scope(query.get('scope', '').split(',') if query.get('scope') else [])
                            value = self.services.attachments.add(query.get('name', '附件'), stream, size, temporary=query.get('temporary') == '1', scope=scope)
                    else:
                        if resource not in WRITE: return self.reply(request, 404, {'error': 'Not found'})
                        if resource == 'feedback':
                            if request.command != 'POST': return self.reply(request, 404, {'error': 'Not found'})
                            if request.headers.get_content_type() != 'application/json':
                                return self.reply(request, 415, {'error': 'JSON required'})
                            if size > MAX_FEEDBACK_REQUEST_BYTES:
                                return self.reply(request, 413, {'error': 'Feedback request too large'})
                        if not 0 < size <= MAX_BODY: raise ValueError('请求大小无效')
                        payload = json.loads(request.rfile.read(size))
                        value = self.native_action(payload) if resource == 'native' else self.services.write(resource, payload)
                return self.reply(request, 200, value)
            if request.command != 'GET': return self.reply(request, 405, {'error': 'Method not allowed'})
            root = self.root / 'frontend/dist'
            path = (root / (parsed.path.lstrip('/') or 'index.html')).resolve()
            if not path.is_relative_to(root) or not path.is_file(): return self.reply(request, 404, {'error': 'Not found'})
            return self.file(request, path, mimetypes.guess_type(path)[0] or 'application/octet-stream', bootstrap)
        except ConflictError as error: self.reply(request, 409, {'error': str(error)})
        except (ValueError, KeyError, TypeError, OSError) as error: self.reply(request, 400, {'error': str(error)})

    def headers(self, request, status, kind, length, bootstrap=False, extra=None):
        request.send_response(status)
        for key, value in {'Content-Type': kind, 'Content-Length': str(length), 'Cache-Control': 'no-store',
                           'X-Content-Type-Options': 'nosniff', **(extra or {})}.items(): request.send_header(key, value)
        if bootstrap: request.send_header('Set-Cookie', f'prombee_session={self.token}; HttpOnly; SameSite=Strict; Path=/')
        request.end_headers()

    def reply(self, request, status, value):
        body = json.dumps(value, ensure_ascii=False).encode()
        self.headers(request, status, 'application/json;charset=utf-8', len(body))
        request.wfile.write(body)

    def file(self, request, path, kind, bootstrap=False):
        # Bounded streaming also works for large videos and document previews.
        size = path.stat().st_size; start, end = 0, size - 1
        range_header = request.headers.get('Range')
        if range_header:
            import re
            match = re.fullmatch(r'bytes=(\d+)-(\d*)', range_header)
            if not match: return self.reply(request, 416, {'error': 'Invalid range'})
            start, end = int(match[1]), min(size - 1, int(match[2]) if match[2] else size - 1)
            if not 0 <= start <= end < size: return self.reply(request, 416, {'error': 'Invalid range'})
        extra = {'Accept-Ranges': 'bytes', 'Content-Security-Policy': "default-src 'none'; sandbox"} if '/api/attachments/' in request.path else {'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; object-src 'none'; frame-ancestors 'none'"}
        if range_header: extra['Content-Range'] = f'bytes {start}-{end}/{size}'
        self.headers(request, 206 if range_header else 200, kind, max(0,end-start+1), bootstrap, extra)
        with path.open('rb') as stream:
            stream.seek(start); left = end-start+1
            while left > 0:
                chunk = stream.read(min(65536, left))
                if not chunk: break
                request.wfile.write(chunk); left -= len(chunk)
