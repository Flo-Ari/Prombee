"""Keep the newest three published Prombee versions and protected releases with their Git tags."""
import argparse
import json
import re
import subprocess

REPOSITORY = 'Flo-Ari/Prombee'
PROTECTED_TAGS = frozenset({'v1.0.7'})


def retention_plan(releases, tags, keep=3, protected=PROTECTED_TAGS):
    if keep < 1:
        raise ValueError('At least one release must be retained')
    protected = PROTECTED_TAGS.union(protected)
    published = {r['tagName'] for r in releases if not r.get('isDraft') and not r.get('isPrerelease')}
    drafts = {r['tagName'] for r in releases if r.get('isDraft') or r.get('isPrerelease')}
    versions = {}
    for tag in published | set(tags):
        match = re.fullmatch(r'v(\d+)\.(\d+)\.(\d+)', tag)
        if match and tag not in drafts:
            versions[tag] = tuple(map(int, match.groups()))
    # Never prune on an incomplete inventory or before the first stable 2.x release.
    stable = (published & versions.keys()) - protected
    rolling = {tag for tag in stable if versions[tag] >= (2, 0, 0)}
    retained = sorted(rolling, key=versions.get, reverse=True)[:keep]
    pinned = sorted(versions.keys() & protected, key=versions.get, reverse=True)
    obsolete = sorted(stable - set(retained), key=versions.get) if rolling else []
    return {'keep': retained + pinned, 'delete': obsolete}


def apply_plan(plan, releases, tags, run=subprocess.run, protected=PROTECTED_TAGS):
    protected = PROTECTED_TAGS.union(protected)
    blocked = [tag for tag in plan['delete'] if tag in protected]
    if blocked:
        raise ValueError(f'Protected release cannot be deleted: {", ".join(blocked)}')
    published = {r['tagName'] for r in releases if not r.get('isDraft') and not r.get('isPrerelease')}
    if not set(plan['delete']) <= published:
        raise ValueError('Refusing to delete a draft, prerelease or unpublished tag')
    for tag in plan['delete']:
        if tag in published:
            run(['gh', 'release', 'delete', tag, '--repo', REPOSITORY, '--yes'], check=True)
        if tag in tags:
            run(['gh', 'api', '--method', 'DELETE', f'repos/{REPOSITORY}/git/refs/tags/{tag}'], check=True)


def prune_releases(apply=False, backup=None):
    releases = json.loads(subprocess.check_output([
        'gh', 'release', 'list', '--repo', REPOSITORY, '--limit', '1000',
        '--json', 'tagName,isDraft,isPrerelease,publishedAt,name'], text=True))
    refs = subprocess.check_output([
        'gh', 'api', '--paginate', f'repos/{REPOSITORY}/git/refs/tags', '--jq', '.[].ref'], text=True)
    tags = {ref.removeprefix('refs/tags/') for ref in refs.splitlines()}
    plan = retention_plan(releases, tags)
    if backup:
        backup.parent.mkdir(parents=True, exist_ok=True)
        backup.write_text(json.dumps({'releases': releases, 'tags': sorted(tags), 'plan': plan}, ensure_ascii=False, indent=2))
    print(json.dumps(plan, ensure_ascii=False))
    if apply:
        apply_plan(plan, releases, tags)
    return plan


if __name__ == '__main__':
    from pathlib import Path
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true', help='Delete older releases and tags; default is preview only')
    parser.add_argument('--backup', type=Path)
    args = parser.parse_args()
    prune_releases(apply=args.apply, backup=args.backup)
