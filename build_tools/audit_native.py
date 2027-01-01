"""Reject legacy application sources or missing native targets before publishing."""
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]


def audit():
    output = subprocess.check_output(
        ["git", "ls-files", "-z", "--", "backend", "frontend", "crates", "cloud/feedback/src"],
        cwd=ROOT, text=True)
    legacy = [p for p in output.split("\0") if Path(p).suffix.lower() in
              {".py", ".pyc", ".css", ".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".html"}]
    errors = []
    if legacy:
        errors.append(f"{len(legacy)} legacy sources, including {', '.join(legacy[:4])}")
    metadata = json.loads(subprocess.check_output(
        ["cargo", "metadata", "--format-version", "1", "--no-deps", "--locked"], cwd=ROOT))
    packages = {p["name"]: p for p in metadata["packages"]}
    app = packages["prombee"]
    targets = {kind for target in app["targets"] for kind in target["kind"]}
    for kind in ("bin", "cdylib"):
        if kind not in targets:
            errors.append(f"Missing {kind} application target")
    dependencies = {d["name"] for d in app["dependencies"]}
    for name in ("prombee-storage", "prombee-services", "prombee-ui", "prombee-lifecycle"):
        if name not in dependencies or name not in packages:
            errors.append(f"Missing native application dependency {name}")
    if errors:
        raise SystemExit("\n".join(errors))


if __name__ == "__main__":
    audit()
