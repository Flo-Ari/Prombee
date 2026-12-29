"""Remove only Prombee-owned data, without importing a desktop or web runtime.

Also executable on its own: Linux stages this helper before package removal.
Exported documents outside the data directory and shared system runtimes are not
installation files. Never recursively delete a user-selected parent directory.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile

DATA_FILES = (
    'library.json', 'library-v1-backup.json', 'workspace.json', '.workspace.lock',
    '.rename-pending.json', 'other.json', 'shortcuts.json', 'shortcuts-version.json',
    'floating.json', 'display.json', 'shortcuts.lock', 'display.lock',
    'feedback-draft.json', 'feedback-draft.lock',
    'floating.lock', 'other.lock', 'floating.tmp', 'other.tmp', 'display.tmp',
    '提示峰常用词集.lock', 'speech-session.cookie', 'startup.log',
)
DATA_DIRECTORIES = ('attachments', 'updates', 'recovery', 'webview', 'speech-models')


def user_folder():
    if sys.platform == 'win32':
        return Path(os.environ.get('LOCALAPPDATA') or Path.home() / 'AppData/Local') / 'Prombee'
    if sys.platform == 'darwin':
        return Path.home() / 'Library/Application Support/Prombee'
    return Path(os.environ.get('XDG_DATA_HOME') or Path.home() / '.local/share') / 'prombee'


def _record(path):
    try:
        if path.is_symlink(): return {}
        value = json.loads(path.read_text(encoding='utf-8'))
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError): return {}


def _prompt(path):
    try:
        if path.is_symlink() or path.suffix.lower() != '.txt': return False
        with path.open('rb') as source:
            return source.read(32).removeprefix(b'\xef\xbb\xbf').startswith((b'Prombee TXT 1\n', b'Prombee TXT 1\r\n'))
    except (OSError, UnicodeError): return False


def cleanup(application, *, user=None, temporary=None, auxiliary=()):
    """Return failures; callers must not report complete removal when any remain.

    Explicit directories keep verification fully isolated from real user data.
    Symlinks/junctions to other folders are never traversed.
    """
    application = Path(application).absolute()
    user = Path(user) if user is not None else user_folder()
    temporary = Path(temporary) if temporary is not None else Path(tempfile.gettempdir())
    failures = []

    def remove(path):
        try:
            if path.is_symlink() or (hasattr(path, 'is_junction') and path.is_junction()):
                path.unlink() if path.is_symlink() else path.rmdir()
            elif path.is_dir(): shutil.rmtree(path)
            else: path.unlink(missing_ok=True)
        except OSError as error: failures.append(f'{path}: {error}')

    def prune(path):
        try:
            if path.is_dir() and not path.is_symlink() and not any(path.iterdir()): path.rmdir()
        except OSError as error: failures.append(f'{path}: {error}')

    pointers = (application / 'data-location.json', user / 'data-location.json')
    folders = {application / 'data', application / 'Prombee-data', user, user / 'data'}
    for pointer in pointers:
        location = _record(pointer).get('path')
        if isinstance(location, str) and Path(location).is_absolute(): folders.add(Path(location))
    for folder in sorted(folders, key=lambda path: len(path.parts), reverse=True):
        # A corrupt location record must never turn into a home/drive wipe.
        if folder in (Path.home(), application) or folder == Path(folder.anchor): continue
        if folder.is_symlink() or (hasattr(folder, 'is_junction') and folder.is_junction()) or folder.resolve() != folder.absolute():
            # Only remove the link when it occupies an application-owned location.
            if folder in (application / 'data', application / 'Prombee-data', user / 'data'): remove(folder)
            continue
        if not folder.is_dir(): continue
        registry = _record(folder / 'library.json')
        for entry in registry.get('sets', []) if isinstance(registry.get('sets'), list) else []:
            path = entry.get('path') if isinstance(entry, dict) else None
            if not isinstance(path, str): continue
            path = Path(path)
            # Only generated/managed prompts in the data directory are removed.
            if path.is_absolute() and path.resolve().is_relative_to(folder.resolve()) and _prompt(path):
                remove(path)
                parent = path.parent
                while parent != folder and parent.is_relative_to(folder):
                    prune(parent)
                    parent = parent.parent
            lock = hashlib.sha256(str(path.resolve()).casefold().encode()).hexdigest()
            remove(temporary / 'prombee-file-locks' / lock)
        try:
            for path in folder.glob('*.txt'):
                if _prompt(path): remove(path)
        except OSError as error: failures.append(f'{folder}: {error}')
        for name in DATA_FILES + ('提示峰常用词集.txt',):
            for path in folder.glob('.' + name + '.*.tmp'): remove(path)
        for name in DATA_FILES + DATA_DIRECTORIES: remove(folder / name)
        prune(folder)
    for pointer in pointers: remove(pointer)
    for folder in (application / 'data', application / 'Prombee-data', user / 'data', user): prune(folder)
    # These namespaces are private to Prombee; never remove shared _MEI or
    # WebView2/GTK caches belonging to another program.
    for path in temporary.glob('prombee-attachments-*'):
        try:
            if os.name != 'nt' and path.stat(follow_symlinks=False).st_uid != os.getuid(): continue
            remove(path)
        except FileNotFoundError: pass
    lock_folder = temporary / 'prombee-file-locks'
    if lock_folder.is_dir() and not lock_folder.is_symlink() and not (hasattr(lock_folder, 'is_junction') and lock_folder.is_junction()):
        # Deleted/renamed collections no longer appear in library.json. Their
        # hashed lock files still belong to Prombee, not to another application.
        for path in lock_folder.iterdir():
            if len(path.name) != 64 or any(c not in '0123456789abcdef' for c in path.name): continue
            try:
                if os.name == 'nt' or path.stat(follow_symlinks=False).st_uid == os.getuid(): remove(path)
            except FileNotFoundError: pass
    prune(lock_folder)
    for path in auxiliary: remove(Path(path))
    # Distribution package managers do not own bytecode from earlier launches.
    for name in ('backend', 'frontend'):
        tree = application / name
        if tree.is_dir() and not tree.is_symlink():
            for path in tree.rglob('__pycache__'): remove(path)
            for path in sorted(tree.rglob('*'), key=lambda p: len(p.parts), reverse=True):
                if path.is_dir(): prune(path)
            prune(tree)
    prune(application)
    return failures


def auxiliary_folders():
    home = Path.home()
    if sys.platform == 'win32':
        roaming = Path(os.environ.get('APPDATA') or home / 'AppData/Roaming')
        return [roaming / 'Prombee']
    if sys.platform == 'darwin':
        return [home / 'Library' / directory / name for directory, name in (
            ('Caches', 'io.prombee.desktop'), ('WebKit', 'io.prombee.desktop'),
            ('Saved Application State', 'io.prombee.desktop.savedState'),
            ('Preferences', 'io.prombee.desktop.plist'), ('Logs', 'Prombee'))]
    cache = Path(os.environ.get('XDG_CACHE_HOME') or home / '.cache')
    config = Path(os.environ.get('XDG_CONFIG_HOME') or home / '.config')
    return [cache / 'prombee', cache / 'app.prombee.Prombee',
            config / 'prombee', config / 'app.prombee.Prombee']


def main(application=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--application', type=Path, default=application)
    args = parser.parse_args()
    if args.application is None: parser.error('--application is required')
    failures = cleanup(args.application, auxiliary=auxiliary_folders())
    if failures:
        print('\n'.join(failures), file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
