"""Build the standalone Android APK using the installed Android toolchain."""
import argparse
import os
from pathlib import Path
import sys
from zipfile import ZipFile
import shutil
import subprocess

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from rust.native import BUILD, ROOT, VERSION

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--release', action='store_true', help='Build with the configured release signing key')
    args = parser.parse_args()
    gradle = os.environ.get('PROMBEE_GRADLE') or shutil.which('gradle')
    if not gradle: parser.error('需要 Gradle 8.14.3；安装后加入 PATH 或设置 PROMBEE_GRADLE。详见 docs/android.md')
    if not (os.environ.get('ANDROID_HOME') or os.environ.get('ANDROID_SDK_ROOT')):
        parser.error('请设置 ANDROID_HOME，指向已安装的 Android SDK。')
    if args.release:
        required = ('KEYSTORE', 'STORE_PASSWORD', 'KEY_ALIAS', 'KEY_PASSWORD')
        if any(not os.environ.get('PROMBEE_ANDROID_' + key) for key in required):
            parser.error('正式构建需要设置四个 PROMBEE_ANDROID 签名变量；不会使用调试密钥代替。')
    mode = 'release' if args.release else 'debug'
    subprocess.run([gradle, '--no-daemon', '-p', str(ROOT / 'build_tools/android'), f'-PprombeeVersion={VERSION}',
                    f'-PprombeeBuild={BUILD}', ':app:assemble' + mode.capitalize()], check=True)
    source = ROOT / f'.cache/prombee/android-build/app/outputs/apk/{mode}/app-{mode}.apk'
    with ZipFile(source) as apk:
        for abi, machine in (("arm64-v8a", 183), ("x86_64", 62)):
            library = apk.read(f"lib/{abi}/libprombee.so")
            if (library[:6] != b"\x7fELF\x02\x01" or int.from_bytes(library[18:20], "little") != machine
                    or b"ANativeActivity_onCreate\0" not in library):
                raise ValueError(f"Invalid NativeActivity library for {abi}")
    target = ROOT / 'dist' / f'Prombee-{VERSION}-Android{"" if args.release else "-Debug"}.apk'
    target.parent.mkdir(exist_ok=True)
    shutil.copy2(source, target)
    print(target)

if __name__ == '__main__': main()
