"""Stage the shared editor and Python services into a Briefcase iOS Xcode app."""
import argparse
import json
import plistlib
import tempfile
import zipfile
from pathlib import Path
import shutil
import subprocess
import sys
ROOT=Path(__file__).resolve().parents[2]


def stage(destination):
    version=json.loads((ROOT/'frontend/package.json').read_text(encoding='utf-8'))['version']
    destination.mkdir(parents=True,exist_ok=True)
    def copy(source,target):
        if target.exists():shutil.rmtree(target)
        shutil.copytree(source,target,ignore=shutil.ignore_patterns('__pycache__','*.pyc'))
    copy(ROOT/'backend/prombee',destination/'src/prombee')
    package=destination/'src/prombee_mobile';package.mkdir(parents=True,exist_ok=True)
    (package/'__init__.py').write_text('',encoding='utf-8')
    (package/'__main__.py').write_text('from prombee.adapters.ios.app import main\nmain().main_loop()\n',encoding='utf-8')
    copy(ROOT/'frontend/dist',package/'frontend/dist')
    copy(ROOT/'backend/prombee/resources',package/'backend/prombee/resources')
    (destination/'pyproject.toml').write_text((ROOT/'build_tools/ios/pyproject.toml.in').read_text(encoding='utf-8').replace('@VERSION@',version),encoding='utf-8')
    shutil.copy2(ROOT/'LICENSE',destination/'LICENSE')
    shutil.copy2(ROOT/'NOTICE',destination/'NOTICE')
    return destination


def export_ipa(project, export_options, destination, version, *, run=subprocess.run):
    """Use Xcode's distribution workflow; Briefcase only prepares the project."""
    settings=plistlib.loads(export_options.read_bytes())
    if not isinstance(settings,dict) or not settings.get('method'):
        raise ValueError('ExportOptions.plist 缺少分发 method')
    destination.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='prombee-ios-export-',dir=project.parent) as work:
        work=Path(work);archive=work/'Prombee.xcarchive';output=work/'export'
        command=['xcodebuild','archive','-project',str(project),'-scheme','Prombee',
                 '-configuration','Release','-sdk','iphoneos','-destination','generic/platform=iOS','-archivePath',str(archive)]
        if settings.get('teamID'):command.append('DEVELOPMENT_TEAM='+str(settings['teamID']))
        run(command,check=True)
        run(['xcodebuild','-exportArchive','-archivePath',str(archive),'-exportOptionsPlist',str(export_options.resolve()),'-exportPath',str(output)],check=True)
        packages=list(output.glob('*.ipa'))
        if len(packages)!=1:raise ValueError('Xcode 未导出唯一的签名 IPA')
        with zipfile.ZipFile(packages[0]) as package:
            names=package.namelist()
            infos=[name for name in names if name.startswith('Payload/') and name.endswith('.app/Info.plist') and name.count('/')==2]
            if len(infos)!=1:raise ValueError('IPA 缺少唯一的应用信息')
            metadata=plistlib.loads(package.read(infos[0]))
            if metadata.get('CFBundleShortVersionString')!=version or metadata.get('CFBundleIdentifier')!='io.prombee.prombee-mobile':
                raise ValueError('IPA 的版本或应用标识不匹配')
            if infos[0].removesuffix('Info.plist')+'_CodeSignature/CodeResources' not in names:
                raise ValueError('IPA 缺少签名资源')
        shutil.copy2(packages[0],destination)
    return destination


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--stage-only',action='store_true',help='Prepare source without invoking Xcode')
    parser.add_argument('--device',help='Simulator name or provisioned device UDID')
    parser.add_argument('--identity',help='Existing Apple development signing identity')
    parser.add_argument('--package',action='store_true',help='Archive/export with Xcode and existing Apple signing')
    parser.add_argument('--export-options',type=Path,help='Existing Xcode ExportOptions.plist for the chosen distribution channel')
    args=parser.parse_args()
    if args.package and (not args.export_options or not args.export_options.is_file()):parser.error("--package 需要 --export-options，指向已有 Xcode 分发配置")
    if args.package and args.stage_only:parser.error("--package 与 --stage-only 不能同时使用")
    if not args.stage_only and sys.platform!='darwin':parser.error('iOS 编译和签名需要 Mac、Xcode 及对应签名配置；可用 --stage-only 检查源代码打包')
    subprocess.run(['npm','--prefix',str(ROOT/'frontend'),'run','build'],check=True)
    output=stage(ROOT/'.cache/prombee/ios-project')
    if args.stage_only:print(output);return
    command=[sys.executable,'-m','briefcase']

    if not (output/'build').exists():subprocess.run(command+['create','iOS','--no-input'],cwd=output,check=True)
    subprocess.run(command+['update','iOS','--no-input'],cwd=output,check=True)
    if args.package:
        projects=list((output/'build').rglob('Prombee.xcodeproj'))
        if len(projects)!=1:raise SystemExit('没有找到唯一的 Prombee Xcode 项目')
        version=json.loads((ROOT/'frontend/package.json').read_text(encoding='utf-8'))['version']
        artifact=ROOT/'dist'/f'Prombee-{version}-iOS-arm64-Install.ipa'
        print(export_ipa(projects[0],args.export_options,artifact,version))
    else:
        options=(['--device',args.device] if args.device else [])+(['--identity',args.identity] if args.identity else [])
        subprocess.run(command+['build','iOS',*options],cwd=output,check=True)
    print(output/'build')
if __name__=='__main__':main()
