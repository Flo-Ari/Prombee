"""Desktop launcher; platform hosts are assembled inside their adapters."""
from importlib import import_module
from pathlib import Path
import os
import sys

if not getattr(sys, 'frozen', False):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


def main():
    if sys.argv[1:] == ['--uninstall-data']:
        from prombee.adapters.uninstall import main as uninstall
        application = Path(sys.executable).resolve().parent if getattr(sys, 'frozen', False) else Path(__file__).resolve().parents[2]
        sys.argv = [sys.argv[0]]
        return uninstall(application)
    platform = 'windows' if os.name == 'nt' else 'macos' if sys.platform == 'darwin' else 'linux'
    return import_module(f'prombee.adapters.{platform}.host').main()


if __name__ == '__main__':
    raise SystemExit(main())
