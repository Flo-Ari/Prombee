"""Run a fresh desktop or Android loopback host against a local Worker fixture."""
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from prombee.adapters.http_host import EmbeddedServer
from prombee.adapters.mobile.host import MobileHost
from prombee.services.feedback import FEEDBACK_PATH, worker_request


worker_port, mode = sys.argv[1:]
root = Path(__file__).resolve().parents[3]


def route_to_fixture(url, **kwargs):
    if not url.endswith(FEEDBACK_PATH):
        raise ValueError('Unexpected feedback request')
    return worker_request(f'http://127.0.0.1:{worker_port}' + FEEDBACK_PATH, **kwargs)


with TemporaryDirectory(prefix='prombee-feedback-client-') as data:
    if mode == 'desktop':
        host = EmbeddedServer(root, data).start()
        url = f'http://127.0.0.1:{host.server_port}/?desktop=gtk&lang=zh-CN&feedbackKey={host.feedback_key}'
    else:
        host = MobileHost(root, data)
        url = host.url() + '&lang=zh-CN'
    host.services.feedback.request = route_to_fixture
    host.services.updater.change(canInstall=False)
    print(url, flush=True)
    try:
        sys.stdin.read()
    finally:
        getattr(host, 'server_close' if mode == 'desktop' else 'close')()
