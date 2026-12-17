# Build on Windows with: python -m PyInstaller build_tools/windows/app.spec --noconfirm
from pathlib import Path
from runpy import run_path
from PyInstaller.utils.hooks import collect_all
from PyInstaller.utils.win32.versioninfo import (
    FixedFileInfo, StringFileInfo, StringStruct, StringTable,
    VarFileInfo, VarStruct, VSVersionInfo,
)

root = Path(SPECPATH).parents[1]
release = run_path(str(root / 'backend/prombee/__init__.py'))
version = release['__version__']
version_parts = (*map(int, version.split('.')), release['__build__'])
code_page = 1200
names = {0x0409: 'Prombee', 0x0804: '提示蜂'}
strings = []
for language, name in names.items():
    strings.append(StringTable(f'{language:04x}{code_page:04x}', [
        StringStruct('CompanyName', 'Flo-Ari'),
        StringStruct('FileDescription', name),
        StringStruct('FileVersion', version),
        StringStruct('InternalName', 'Prombee'),
        StringStruct('OriginalFilename', 'Prombee.exe'),
        StringStruct('ProductName', name),
        StringStruct('ProductVersion', version),
    ]))
translations = [value for language in names for value in (language, code_page)]
version_info = VSVersionInfo(
    ffi=FixedFileInfo(filevers=version_parts, prodvers=version_parts),
    kids=[StringFileInfo(strings), VarFileInfo([VarStruct('Translation', translations)])],
)

datas, binaries, hiddenimports = collect_all('webview')
# Never ship a release that assumes WebView2 is preinstalled.
installer = root / '.cache/prombee/windows-runtime/MicrosoftEdgeWebView2RuntimeInstallerX64.exe'
if not installer.is_file() or not installer.with_suffix('.sha256').is_file():
    raise SystemExit('Missing verified offline WebView2 installer; use the Windows packaging workflow')
datas += [(str(installer), 'runtime'), (str(installer.with_suffix('.sha256')), 'runtime')]

a = Analysis([str(root / 'backend/prombee/__main__.py')], pathex=[str(root / 'backend')],
    binaries=binaries,
    datas=datas + [(str(root / 'frontend/dist'), 'frontend/dist'), (str(root / 'backend/prombee/resources/seed.json'), 'backend/prombee/resources'), (str(root / 'LICENSE'), '.'), (str(root / 'NOTICE'), '.')],
    hiddenimports=hiddenimports + ['prombee.adapters.windows.host'],
    excludes=['tkinter', 'matplotlib', 'numpy', 'gi', 'PyQt5', 'PyQt6', 'PySide6', 'cefpython3'],
    noarchive=False)
pyz = PYZ(a.pure)
exe = EXE(pyz, a.scripts, a.binaries, a.datas, [], name='Prombee',
          debug=False, bootloader_ignore_signals=False, strip=False, upx=False,
          console=False, version=version_info,
          icon=str(root / 'build_tools' / 'packaging' / 'windows' / 'prombee.ico') if (root / 'build_tools' / 'packaging' / 'windows' / 'prombee.ico').exists() else None)
