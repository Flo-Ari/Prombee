"""Build a macOS app and DMG on a Mac with the target CPU architecture."""
import argparse
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
ROOT=Path(__file__).resolve().parents[2]


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--sign',help='Developer ID Application identity');parser.add_argument('--notary-profile',help='Existing notarytool keychain profile');args=parser.parse_args()
    if sys.platform!='darwin':parser.error('macOS 构建必须在装有 Xcode Command Line Tools 的 Mac 上执行')
    arch='arm64' if platform.machine()=='arm64' else 'x86_64'
    version=json.loads((ROOT/'frontend/package.json').read_text(encoding='utf-8'))['version']
    subprocess.run(['npm','--prefix',str(ROOT/'frontend'),'run','build'],check=True)
    subprocess.run([sys.executable,'-m','PyInstaller',str(ROOT/'build_tools/macos/app.spec'),'--noconfirm','--workpath',str(ROOT/'.cache/prombee/macos-pyinstaller'),'--distpath',str(ROOT/'dist/macos')],cwd=ROOT,check=True)
    app=ROOT/'dist/macos/Prombee.app'
    if args.sign:subprocess.run(['codesign','--force','--deep','--options','runtime','--sign',args.sign,str(app)],check=True)
    stage=ROOT/'.cache/prombee/macos-dmg';stage.mkdir(parents=True,exist_ok=True)
    copied=stage/'Prombee.app'
    if copied.exists():shutil.rmtree(copied)
    shutil.copytree(app,copied,symlinks=True)
    link=stage/'Applications'
    if not link.exists():link.symlink_to('/Applications')
    shutil.copy2(ROOT/'build_tools/packaging/macos/Uninstall-Prombee.command',stage)
    (stage/'Uninstall-Prombee.command').chmod(0o755)
    output=ROOT/'dist'/f'Prombee-{version}-macOS-{arch}-Installer.dmg'
    subprocess.run(['hdiutil','create','-volname','Prombee','-srcfolder',str(stage),'-ov','-format','UDZO',str(output)],check=True)
    if args.notary_profile:
        if not args.sign:parser.error('公证需要 --sign')
        subprocess.run(['xcrun','notarytool','submit',str(output),'--keychain-profile',args.notary_profile,'--wait'],check=True)
        subprocess.run(['xcrun','stapler','staple',str(output)],check=True)
    print(output)
if __name__=='__main__':main()
