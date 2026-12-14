"""Select the next public version and synchronize package metadata."""
import json
import os
import re
import subprocess
from pathlib import Path


def git(*args):
    return subprocess.check_output(["git", *args], text=True).strip()


def version_tuple(value):
    return tuple(map(int, value.split(".")))


def main():
    version_file = Path("backend/prombee/__init__.py")
    package_file = Path("frontend/package.json")
    lock_file = Path("frontend/package-lock.json")
    current = json.loads(package_file.read_text())["version"]
    head = git("rev-parse", "HEAD")
    repository = os.environ["GITHUB_REPOSITORY"]
    releases = json.loads(subprocess.check_output(
        ["gh", "api", f"repos/{repository}/releases?per_page=100"], text=True,
    ))
    version_tags = [
        entry for entry in releases if re.fullmatch(r"v\d+\.\d+\.\d+", entry["tag_name"])
    ]
    if any(not entry["draft"] and entry["tag_name"] == "v" + current
           and git("rev-list", "-1", entry["tag_name"]) == head for entry in version_tags):
        return
    reserved = [
        version_tuple(entry["tag_name"][1:]) for entry in version_tags
        if not (entry["draft"] and entry["target_commitish"] == head)
    ]
    if reserved and version_tuple(current) <= max(reserved):
        major, minor, patch = max(reserved)
        current = f"{major}.{minor}.{patch + 1}"
        version_file.write_text(f'__version__ = "{current}"\n__build__ = 1\n')
        package = json.loads(package_file.read_text())
        package["version"] = current
        package_file.write_text(json.dumps(package, indent=2, ensure_ascii=False) + "\n")
        lock = json.loads(lock_file.read_text())
        lock["version"] = lock["packages"][""]["version"] = current
        lock_file.write_text(json.dumps(lock, indent=2, ensure_ascii=False) + "\n")
    print(current)


if __name__ == "__main__":
    main()
