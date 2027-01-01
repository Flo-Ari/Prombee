"""Verify the pinned baseline and all public downloads before pruning releases."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import urllib.request

REPO = 'Flo-Ari/Prombee'
BASE = 'f76777f1b639635e9b8f2b47f4bc2ef8892fbcf6'


def check_baseline():
    sha = subprocess.check_output(['gh', 'api', f'repos/{REPO}/git/ref/tags/v1.0.7',
                                   '--jq', '.object.sha'], text=True).strip()
    release = json.loads(subprocess.check_output(['gh', 'api', f'repos/{REPO}/releases/tags/v1.0.7']))
    expected = Path(__file__).with_name('v1.0.7.sha256').read_text().splitlines()
    actual = [a['digest'].removeprefix('sha256:') + '  ' + a['name'] for a in release['assets']]
    if (sha != BASE or release['draft'] or release['prerelease']
            or len(expected) != 7 or sorted(actual) != sorted(expected)):
        raise RuntimeError('Protected v1.0.7 release, assets or tag changed')
    print('Verified v1.0.7 tag and seven asset digests')


def verify_public(version, folder):
    manifest = folder / f'Prombee-{version}-SHA256.txt'
    names = [line.split('  ', 1)[1] for line in manifest.read_text().splitlines()]
    if len(set(names)) != 6 or len(names) != 6:
        raise ValueError('Expected exactly six installers')
    for name in [manifest.name, *names]:
        if Path(name).name != name or not name.startswith(f'Prombee-{version}-'):
            raise ValueError('Invalid asset name')
        url = f'https://github.com/{REPO}/releases/download/v{version}/{name}'
        with urllib.request.urlopen(url, timeout=120) as response, (folder / name).open('rb') as local:
            digest = hashlib.file_digest(response, 'sha256').hexdigest()
            if digest != hashlib.file_digest(local, 'sha256').hexdigest():
                raise RuntimeError(f'Public download differs from tested file: {name}')
        print(digest, url)


if __name__ == '__main__':
    check_baseline()
    if len(sys.argv) == 3:
        verify_public(sys.argv[1], Path(sys.argv[2]))
