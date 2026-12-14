"""Mount a tested DMG and exercise its installed app with disposable user data."""
import json
import os
from pathlib import Path
import platform
import plistlib
import shutil
import subprocess
import sys
import tempfile

ROOT=Path(__file__).resolve().parents[2]


def main():
    source=Path(sys.argv[1]).resolve()
    version=json.loads((ROOT/'frontend/package.json').read_text(encoding='utf-8'))['version']
    arch=platform.machine()
    assert source.name==f'Prombee-{version}-macOS-{arch}-Installer.dmg'
    with tempfile.TemporaryDirectory(prefix='prombee-macos-acceptance-') as folder:
        folder=Path(folder).resolve();mount=folder/'volume';mount.mkdir()
        subprocess.run(['hdiutil','attach','-readonly','-nobrowse','-mountpoint',str(mount),str(source)],check=True)
        try:
            bundle=mount/'Prombee.app'
            info=plistlib.loads((bundle/'Contents/Info.plist').read_bytes())
            assert info['CFBundleShortVersionString']==version and info['CFBundleIdentifier']=='io.prombee.desktop'
            assert (mount/'Applications').is_symlink() and (mount/'Uninstall-Prombee.command').is_file()
            app=folder/'Applications/Prombee.app';app.parent.mkdir()
            subprocess.run(['ditto',str(bundle),str(app)],check=True)
        finally:subprocess.run(['hdiutil','detach',str(mount)],check=True)
        binary=app/'Contents/MacOS/Prombee'
        actual=subprocess.check_output(['lipo','-archs',str(binary)],text=True).strip()
        assert actual==arch,actual
        subprocess.run(['codesign','--verify','--deep','--strict',str(app)],check=True)
        data=folder/'data';report=ROOT/'dist'/f'macos-{arch}-smoke.json'
        home=folder/'home';home.mkdir()
        env={**os.environ,'HOME':str(home),'TMPDIR':str(folder),'PYTHONDONTWRITEBYTECODE':'1'}
        subprocess.run([str(binary),'--smoke-test','--data-dir',str(data),'--smoke-result',str(report)],env=env,check=True,timeout=180)
        result=json.loads(report.read_text(encoding='utf-8'))
        assert result['ok'] and result['closeSave'] and result['clipboard'] and result['floatingRoundTrip'],result
        # The data selection was explicit for testing; point cleanup at it through
        # the same location record used by real installations.
        settings=home/'Library/Application Support/Prombee';settings.mkdir(parents=True,exist_ok=True)
        (settings/'data-location.json').write_text(json.dumps({'path':str(data)}),encoding='utf-8')
        subprocess.run([str(binary),'--uninstall-data'],env=env,check=True,timeout=60)
        assert not data.exists(),list(data.rglob('*')) if data.exists() else []
        print(json.dumps(result,ensure_ascii=False))
    print('macOS native startup, clipboard, close-save and uninstall-data passed')


if __name__=='__main__':main()
