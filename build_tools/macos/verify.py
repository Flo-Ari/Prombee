"""Mount a tested DMG and exercise its installed app with disposable user data."""
import json
import os
from pathlib import Path
import platform
import plistlib
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from rust.native import BUILD, ROOT, VERSION


def main():
    source=Path(sys.argv[1]).resolve()
    version=VERSION
    arch=platform.machine()
    assert source.name==f'Prombee-{version}-macOS-{arch}-Installer.dmg'
    with tempfile.TemporaryDirectory(prefix='prombee-macos-acceptance-') as folder:
        folder=Path(folder).resolve();mount=folder/'volume';mount.mkdir()
        subprocess.run(['hdiutil','attach','-readonly','-nobrowse','-mountpoint',str(mount),str(source)],check=True)
        try:
            bundle=mount/'Prombee.app'
            info=plistlib.loads((bundle/'Contents/Info.plist').read_bytes())
            assert info['PrombeeBuild']==BUILD and info['CFBundleShortVersionString']==version and info['CFBundleIdentifier']=='io.prombee.desktop'
            assert (mount/'Applications').is_symlink() and (mount/'Uninstall-Prombee.command').is_file()
            app=folder/'Applications/Prombee.app';app.parent.mkdir()
            subprocess.run(['ditto',str(bundle),str(app)],check=True)
        finally:subprocess.run(['hdiutil','detach',str(mount)],check=True)
        binary=app/'Contents/MacOS/Prombee'
        actual=subprocess.check_output(['lipo','-archs',str(binary)],text=True).strip()
        assert actual==arch,actual
        subprocess.run(['codesign','--verify','--deep','--strict',str(app)],check=True)
        home=folder/'home'
        home.mkdir()
        env={**os.environ,'HOME':str(home),'TMPDIR':str(folder)}
        data=home/'Library/Application Support/Prombee/data'
        # Send a normal quit request to this process only, without relying on
        # Accessibility permission or a specific localized window title.
        quit_script=folder/'quit.swift'
        quit_script.write_text("""
import AppKit
let pid = pid_t(CommandLine.arguments[1])!
for _ in 0..<120 {
    if let app = NSRunningApplication(processIdentifier: pid), app.isFinishedLaunching,
       let windows = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String: Any]],
       windows.contains(where: { ($0[kCGWindowOwnerPID as String] as? Int32) == pid }) {
        if app.terminate() { exit(0) }
    }
    Thread.sleep(forTimeInterval: 0.5)
}
exit(1)
""")
        with subprocess.Popen([binary], env=env) as process:
            try:
                subprocess.run(['swift',quit_script,str(process.pid)],check=True,timeout=120)
                assert process.wait(timeout=60)==0
            finally:
                if process.poll() is None:
                    process.kill()
        assert (data/'library.json').stat().st_size > 0
        subprocess.run([str(binary),'--uninstall-data'],env=env,check=True,timeout=60)
        assert not data.exists(),list(data.rglob('*')) if data.exists() else []
        (ROOT/'dist'/f'macos-{arch}-smoke.json').write_text(json.dumps({'arch':arch,'version':version,'ok':True}))
    print('macOS native startup, close-save and uninstall-data passed')


if __name__=='__main__':main()
