"""Build-time helpers shared by the native packagers. Requires Python 3.11+."""
import os
from pathlib import Path
import re
import subprocess
import tomllib

ROOT = Path(__file__).resolve().parents[2]
workspace = tomllib.loads((ROOT / "Cargo.toml").read_text(encoding="utf-8"))["workspace"]
VERSION = workspace["package"]["version"]
BUILD = workspace.get("metadata", {}).get("prombee", {}).get("build", 1)
if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", VERSION) or type(BUILD) is not int or not 1 <= BUILD <= 99:
    raise ValueError("Expected workspace version major.minor.patch and build revision 1..99")


def desktop():
    target = ROOT / os.environ.get("CARGO_TARGET_DIR", "target")
    subprocess.run(["cargo", "build", "--release", "-p", "prombee", "--bin", "prombee", "--target-dir", target],
                   cwd=ROOT, check=True)
    return target / "release/prombee"


def linux_binary():
    binary = desktop()
    with binary.open("rb") as stream:
        header = stream.read(20)
    if header[:6] != b"\x7fELF\x02\x01" or header[18:20] != b"\x3e\x00":
        raise ValueError("The Linux release packages require an x86-64 ELF executable")
    return binary
