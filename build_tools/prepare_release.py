"""Select the next public version and synchronize package metadata."""
import json
import tomllib
import os
import re
import subprocess
from pathlib import Path


def git(*args):
    return subprocess.check_output(["git", *args], text=True).strip()


def version_tuple(value):
    return tuple(map(int, value.split(".")))


def main():
    version_file = Path("Cargo.toml")
    manifest = version_file.read_text()
    current = tomllib.loads(manifest)["workspace"]["package"]["version"]
    if not re.fullmatch(r"2\.\d+\.\d+", current):
        raise ValueError("Only 2.x releases are allowed")
    head = git("rev-parse", "HEAD")
    repository = os.environ["GITHUB_REPOSITORY"]
    releases = json.loads(subprocess.check_output(
        ["gh", "api", f"repos/{repository}/releases?per_page=100"], text=True,
    ))
    version_tags = [
        entry for entry in releases if re.fullmatch(r"v2\.\d+\.\d+", entry["tag_name"])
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
        updated, count = re.subn(r'(?m)^version = "2\.\d+\.\d+"


if __name__ == "__main__":
    main()
, f'version = "{current}"', manifest)
        if count != 1:
            raise ValueError("Expected one workspace version")
        version_file.write_text(updated)
        subprocess.run(["cargo", "metadata", "--format-version", "1"], check=True, stdout=subprocess.DEVNULL)
    print(current)


if __name__ == "__main__":
    main()
