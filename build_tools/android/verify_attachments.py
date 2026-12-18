"""Verify actual Android clipboard and share URI grants from a separate app."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time
import xml.etree.ElementTree as ET
from zipfile import ZipFile

PROMBEE = "io.prombee.android"
PROBE = "io.prombee.attachmentprobe"
IMAGE = "prombee-fixture.png"
DOCUMENT = "prombee-fixture.txt"
IMPORTED_DOCUMENT = "prombee-fixture(1).txt"
PROMPT = "Attachment verification prompt"


def run(*args, timeout=30):
    return subprocess.run(
        args, check=True, timeout=timeout, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    ).stdout


def adb(*args, timeout=30):
    return run("adb", *args, timeout=timeout)


def wait_for(read, description, timeout=45):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        result = read()
        if result is not None:
            return result
        time.sleep(0.4)
    raise AssertionError(f"Timed out waiting for {description}")


def build_probe(folder):
    sdk = Path(os.environ.get("ANDROID_HOME") or os.environ["ANDROID_SDK_ROOT"])
    tools = max((path for path in (sdk / "build-tools").iterdir() if (path / "aapt2").is_file()),
                key=lambda path: tuple(map(int, path.name.split("-")[0].split("."))))
    android = sdk / "platforms/android-36/android.jar"
    fixture = Path(__file__).with_name("attachment_probe")
    classes, dex = folder / "classes", folder / "dex"
    classes.mkdir()
    dex.mkdir()
    run("javac", "--release", "8", "-classpath", android, "-d", classes, fixture / "ProbeActivity.java")
    run(tools / "d8", "--min-api", "26", "--lib", android, "--output", dex,
        *classes.rglob("*.class"))
    unsigned, aligned = folder / "unsigned.apk", folder / "probe.apk"
    run(tools / "aapt2", "link", "--manifest", fixture / "AndroidManifest.xml",
        "--min-sdk-version", "29", "--target-sdk-version", "35", "-I", android, "-o", unsigned)
    with ZipFile(unsigned, "a") as apk:
        apk.write(dex / "classes.dex", "classes.dex")
    run(tools / "zipalign", "-f", "4", unsigned, aligned)
    key = folder / "probe.jks"
    # This local key only signs the disposable receiver APK.
    run("keytool", "-genkeypair", "-keystore", key, "-storepass", "android", "-keypass", "android",
        "-alias", "probe", "-keyalg", "RSA", "-dname", "CN=Prombee Attachment Probe")
    run(tools / "apksigner", "sign", "--ks", key, "--ks-pass", "pass:android", aligned)
    return aligned


def ui():
    try:
        adb("shell", "uiautomator", "dump", "--compressed", "/sdcard/prombee-test.xml", timeout=12)
        return ET.fromstring(adb("exec-out", "cat", "/sdcard/prombee-test.xml"))
    except (subprocess.SubprocessError, ET.ParseError):
        return None


def find_node(labels, package=None):
    root = ui()
    if root is None:
        return None
    return next(
        (node for node in root.iter("node")
         if (package is None or node.get("package") == package)
         and labels.intersection((node.get("text"), node.get("content-desc")))),
        None,
    )


def point(node):
    left, top, right, bottom = map(int, re.findall(r"-?\d+", node.get("bounds")))
    return str((left + right) // 2), str((top + bottom) // 2)


def tap(node):
    adb("shell", "input", "tap", *point(node))


def control(label, package=PROMBEE):
    return wait_for(lambda: find_node({label}, package), label)


def import_attachment(name, imported_name=None):
    tap(control("添加附件"))
    root_labels = {"Show roots", "Open navigation drawer", "打开导航抽屉"}
    node = wait_for(lambda: find_node({name, *root_labels}), "Android file picker")
    if name not in (node.get("text"), node.get("content-desc")):
        tap(node)
        tap(wait_for(lambda: find_node({"Downloads", "下载内容", "下载"}), "Downloads folder"))
        node = wait_for(lambda: find_node({name}), name)
    tap(node)
    control(imported_name or name)


def probe_log(kind):
    lines = adb("logcat", "-d", "-v", "raw", "-s", "PrombeeAttachmentProbe:V").decode().splitlines()
    return [json.loads(line[len(kind) + 1:]) for line in lines if line.startswith(f"{kind} ")]


def launch_probe(kind):
    baseline = len(probe_log(kind))
    adb("shell", "am", "start", "-W", "-f", "0x10008000", "-n", f"{PROBE}/.ProbeActivity", "--es", "probe", kind)
    return wait_for(
        lambda: next(iter(probe_log(kind)[baseline:]), None),
        f"{kind} from the separate receiver app",
    )


def start_editor():
    adb("shell", "am", "start", "-W", "-n", f"{PROMBEE}/.MainActivity")
    control("添加附件")


def verify(apk):
    with tempfile.TemporaryDirectory(prefix="prombee-probe-") as temp:
        receiver = build_probe(Path(temp))
        adb("install", "-r", str(apk), timeout=120)
        adb("install", "-r", str(receiver), timeout=120)
        expected = launch_probe("seed")

        start_editor()
        import_attachment(IMAGE)
        tap(control("附件操作"))
        tap(control("复制文件"))
        time.sleep(1)
        file_clip = launch_probe("clipboard")
        image = {"name": IMAGE, **expected[IMAGE]}
        assert file_clip == {"types": ["image/png"], "items": [image]}, file_clip
        print("PASS Android file clipboard: image/png and bytes readable by another app", flush=True)

        start_editor()
        x, y = point(control(IMAGE))
        adb("shell", "input", "swipe", x, y, x, y, "850")
        time.sleep(1)
        name_clip = launch_probe("clipboard")
        assert name_clip == {"types": ["text/plain"], "items": [{"text": IMAGE}]}, name_clip
        print("PASS Android touch hold: complete filename copied as plain text", flush=True)

        start_editor()
        # Prompt references omit extensions, so names with the same stem
        # are made distinct even when their file types differ.
        import_attachment(DOCUMENT, IMPORTED_DOCUMENT)
        tap(control("写下一条要求…"))
        adb("shell", "input", "text", PROMPT.replace(" ", "%s"))
        tap(control("复制提示词"))
        time.sleep(1)
        prompt = launch_probe("clipboard")
        assert prompt["types"] == ["text/plain"] and len(prompt["items"]) == 1, prompt
        assert PROMPT in prompt["items"][0]["text"], prompt
        print("PASS Android prompt clipboard: text remains separate from shared files", flush=True)

        start_editor()
        before = len(probe_log("share"))
        tap(control("分享附件"))
        tap(wait_for(lambda: find_node({"Prombee Attachment Probe"}), "probe on the Android Sharesheet"))
        share = wait_for(lambda: next(iter(probe_log("share")[before:]), None), "shared attachments from the receiver")
        assert share["action"] == "android.intent.action.SEND_MULTIPLE", share
        assert share["files"] == [image, {"name": IMPORTED_DOCUMENT, **expected[DOCUMENT]}], share
        print("PASS Android Sharesheet: two original attachments, matching MIME types and bytes", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("apk", type=Path)
    args = parser.parse_args()
    try:
        verify(args.apk)
    except subprocess.CalledProcessError as error:
        print(error.stderr.decode(errors="replace"), flush=True)
        raise
    finally:
        dist = args.apk.parent
        (dist / "android-logcat.txt").write_bytes(adb("logcat", "-d"))
        (dist / "android-screen.png").write_bytes(adb("exec-out", "screencap", "-p"))
        dump = ui()
        if dump is not None:
            ET.ElementTree(dump).write(dist / "android-screen.xml", encoding="utf-8")


if __name__ == "__main__":
    main()
