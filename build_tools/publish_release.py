#!/usr/bin/env python3
"""Publish a complete preview release; never expose a partial update manifest."""
import argparse
import hashlib
import json
import re
import tempfile
from pathlib import Path
import shutil
import subprocess
from release_retention import prune_releases

ROOT=Path(__file__).resolve().parents[1]

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--commit',required=True)
    parser.add_argument('--notes-file',type=Path,required=True)
    parser.add_argument("--macos-artifact",type=Path,action="append",default=[])
    parser.add_argument("--android-artifact",type=Path)
    args=parser.parse_args()
    version=json.loads((ROOT/'frontend/package.json').read_text())['version']
    if not version.startswith('0.'):parser.error('This publisher is for pre-1.0 preview releases')
    folder=ROOT/'dist'/('release-'+version)
    folder.mkdir(exist_ok=True)
    inputs={f'Prombee-{version}-Linux-Debian-all.deb':ROOT/f'dist/Prombee-{version}-Linux-Debian-all.deb'}
    rpms=list((ROOT/'dist').glob(f'Prombee-{version}-Linux-RedHat-noarch.rpm'))
    if len(rpms)!=1:parser.error('Exactly one tested RPM is required')
    inputs[rpms[0].name]=rpms[0]
    installer=ROOT/'dist/windows'/f'Prombee-{version}-Windows-x64-Setup.exe'
    inputs[installer.name]=installer
    for artifact in args.macos_artifact:
        if artifact.name not in (f'Prombee-{version}-macOS-arm64-Installer.dmg',f'Prombee-{version}-macOS-x86_64-Installer.dmg'):parser.error('macOS installer name/version mismatch')
        inputs[artifact.name]=artifact
    if args.android_artifact:
        if args.android_artifact.name != f'Prombee-{version}-Android.apk':parser.error('Android installer name/version mismatch')
        inputs[args.android_artifact.name]=args.android_artifact
    # Only tested installation packages are published.
    for name,source in inputs.items():
        if not source.is_file() or source.stat().st_size<1000000:parser.error('Missing tested artifact: '+str(source))
    for name,source in inputs.items():
        shutil.copy2(source,folder/name)
        if hashlib.sha256(source.read_bytes()).digest()!=hashlib.sha256((folder/name).read_bytes()).digest():
            parser.error('Artifact changed during staging: '+str(source))
    manifest=folder/f'Prombee-{version}-SHA256.txt'
    manifest.write_text(''.join(hashlib.sha256((folder/name).read_bytes()).hexdigest()+'  '+name+'\n' for name in inputs))
    tag='v'+version
    source=ROOT/'backend/prombee/__init__.py'
    revision=re.search(r'__build__ = (\d+)',source.read_text(encoding='utf-8')) if source.exists() else None
    build=int(revision.group(1)) if revision else 1
    body=re.sub(r'<!--\s*prombee-build:.*?-->','',args.notes_file.read_text(encoding='utf-8'))
    with tempfile.TemporaryDirectory(prefix='prombee-release-notes-') as temporary:
        notes=Path(temporary)/'notes.md'
        notes.write_text(body.rstrip()+f'\n\n<!-- prombee-build: {build} -->\n',encoding='utf-8')
        subprocess.run(['gh','release','create',tag,'--repo','Flo-Ari/Prombee','--target',args.commit,'--draft','--prerelease','--title','Prombee '+version,'--notes-file',str(notes)],check=True)
    subprocess.run(['gh','release','upload',tag,'--repo','Flo-Ari/Prombee',*[str(folder/name) for name in inputs],str(manifest)],check=True)
    subprocess.run(['gh','release','edit',tag,'--repo','Flo-Ari/Prombee','--draft=false','--prerelease'],check=True)
    prune_releases(apply=True, backup=folder/'previous-releases.json')

if __name__=='__main__':main()
