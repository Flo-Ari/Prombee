"""Build a native Prombee bundle and DMG on the target Mac."""
import argparse
from pathlib import Path
import platform
import plistlib
import shutil
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from rust.native import BUILD, ROOT, VERSION, desktop


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sign", help="Developer ID Application identity")
    parser.add_argument("--notary-profile", help="Existing notarytool keychain profile")
    args = parser.parse_args()
    if sys.platform != "darwin":
        parser.error("Run on macOS with Xcode Command Line Tools")
    if args.notary_profile and not args.sign:
        parser.error("Notarization requires --sign")
    arch = platform.machine()
    binary = desktop()
    app = ROOT / "dist/macos/Prombee.app"
    if app.exists():
        shutil.rmtree(app)
    contents = app / "Contents"
    resources = contents / "Resources"
    resources.mkdir(parents=True)
    (contents / "MacOS").mkdir()
    shutil.copy2(binary, contents / "MacOS/Prombee")
    for name in ("LICENSE", "NOTICE"):
        shutil.copy2(ROOT / name, resources)
    uninstall = resources / "Uninstall-Prombee.command"
    shutil.copy2(ROOT / "build_tools/packaging/macos" / uninstall.name, uninstall)
    uninstall.chmod(0o755)
    info = {
        "CFBundleName": "Prombee",
        "CFBundleDisplayName": "Prombee",
        "CFBundleExecutable": "Prombee",
        "CFBundlePackageType": "APPL",
        "CFBundleIdentifier": "io.prombee.desktop",
        "CFBundleShortVersionString": VERSION,
        "CFBundleVersion": VERSION,
        "PrombeeBuild": BUILD,
        "CFBundleInfoDictionaryVersion": "6.0",
        "LSMinimumSystemVersion": "12.0",
        "NSHighResolutionCapable": True,
        "NSMicrophoneUsageDescription": "语音输入提示词",
    }
    (contents / "Info.plist").write_bytes(plistlib.dumps(info))
    sign = ["codesign", "--force", "--sign", args.sign or "-"]
    if args.sign:
        sign += ["--options", "runtime", "--timestamp"]
    subprocess.run([*sign, app], check=True)
    output = ROOT / f"dist/Prombee-{VERSION}-macOS-{arch}-Installer.dmg"
    with tempfile.TemporaryDirectory() as folder:
        stage = Path(folder)
        subprocess.run(["ditto", app, stage / "Prombee.app"], check=True)
        (stage / "Applications").symlink_to("/Applications")
        shutil.copy2(uninstall, stage)
        subprocess.run(["hdiutil", "create", "-volname", "Prombee", "-srcfolder", stage,
                        "-ov", "-format", "UDZO", output], check=True)
    if args.notary_profile:
        subprocess.run(["xcrun", "notarytool", "submit", output, "--keychain-profile",
                        args.notary_profile, "--wait"], check=True)
        subprocess.run(["xcrun", "stapler", "staple", output], check=True)
    print(output)


if __name__ == "__main__":
    main()
