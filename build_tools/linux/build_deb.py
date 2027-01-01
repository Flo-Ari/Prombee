#!/usr/bin/env python3
"""Build the amd64 package on Debian/Ubuntu with dpkg-dev."""
import argparse
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from rust.native import BUILD, ROOT, VERSION, linux_binary

PACKAGING = ROOT / "build_tools/packaging"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "dist")
    args = parser.parse_args()
    binary = linux_binary()
    args.output.mkdir(parents=True, exist_ok=True)
    # Older updaters match this public filename exactly. dpkg uses Architecture.
    destination = args.output / f"Prombee-{VERSION}-Linux-Debian-all.deb"
    with tempfile.TemporaryDirectory() as temp:
        work = Path(temp)
        package = work / "package"

        def add(source, name, mode=0o644):
            target = package / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, target)
            target.chmod(mode)

        add(ROOT / "LICENSE", "usr/share/doc/prombee/copyright")
        add(ROOT / "NOTICE", "usr/share/doc/prombee/NOTICE")
        add(binary, "usr/bin/prombee", 0o755)
        add(PACKAGING / "linux/uninstall.sh", "usr/bin/prombee-uninstall", 0o755)
        for desktop in ("prombee.desktop", "prombee-uninstall.desktop"):
            add(PACKAGING / "linux" / desktop, "usr/share/applications/" + desktop)
        add(PACKAGING / "linux/prombee.svg", "usr/share/icons/hicolor/scalable/apps/prombee.svg")
        size = sum((p.stat().st_size + 1023) // 1024 for p in package.rglob("*") if p.is_file())
        # Determine libc and other linked ABI requirements from the actual ELF.
        (work / "debian").mkdir()
        (work / "debian/control").write_text("Source: prombee\n\nPackage: prombee\nArchitecture: amd64\n")
        deps = subprocess.check_output(["dpkg-shlibdeps", "-O", package / "usr/bin/prombee"], cwd=work, text=True)
        shlibs = next(line.split("=", 1)[1] for line in deps.splitlines() if line.startswith("shlibs:Depends="))
        control = (PACKAGING / "debian/control.in").read_text()
        (package / "DEBIAN").mkdir()
        (package / "DEBIAN/control").write_text(control.replace("@VERSION@", f"{VERSION}-{BUILD}")
                                               .replace("@SIZE@", str(size)).replace("@SHLIBS@", shlibs))
        subprocess.run(["dpkg-deb", "--root-owner-group", "--build", package, destination], check=True)
    print(destination)


if __name__ == "__main__":
    main()
