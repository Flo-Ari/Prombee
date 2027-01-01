#!/usr/bin/env python3
"""Build the native x86_64 Prombee RPM using the host RPM toolchain."""
import argparse
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from rust.native import BUILD, ROOT, VERSION, linux_binary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "dist")
    args = parser.parse_args()
    binary = linux_binary()
    args.output.mkdir(parents=True, exist_ok=True)
    destination = args.output / f"Prombee-{VERSION}-Linux-RedHat-noarch.rpm"
    with tempfile.TemporaryDirectory() as temp:
        top = Path(temp)
        sources = top / "SOURCES"
        sources.mkdir()
        with tarfile.open(sources / f"prombee-{VERSION}.tar.gz", "w:gz") as archive:
            archive.add(binary, f"prombee-{VERSION}/prombee")
            for name in ("LICENSE", "NOTICE", "build_tools/packaging/linux"):
                archive.add(ROOT / name, f"prombee-{VERSION}/{name}")
        spec = top / "prombee.spec"
        template = (ROOT / "build_tools/packaging/rpm/prombee.spec.in").read_text()
        spec.write_text(template.replace("@VERSION@", VERSION).replace("@REVISION@", str(BUILD)))
        subprocess.run(["rpmbuild", "-bb", "--define", f"_topdir {top}",
                        "--define", "_build_id_links none", str(spec)], check=True)
        shutil.copy2(top / f"RPMS/x86_64/prombee-{VERSION}-{BUILD}.x86_64.rpm", destination)
    print(destination)


if __name__ == "__main__":
    main()
