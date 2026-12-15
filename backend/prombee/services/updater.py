"""Background update caching; installation and restart require explicit user actions."""
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import sys
import threading
import urllib.error
import urllib.request
from .. import __version__, __build__
from ..adapters.storage import atomic_write

REPOSITORY = 'Flo-Ari/Prombee'
API = 'https://api.github.com/repos/' + REPOSITORY + '/releases?per_page=30'
VERSION = re.compile(r'^v?(\d+)\.(\d+)\.(\d+)$')
MAX_DOWNLOAD = 400 * 1024 * 1024


def version_key(value):
    match = VERSION.fullmatch(value or '')
    return tuple(map(int, match.groups())) if match else None


def release_build(release):
    """Old releases are build 1; replacement releases declare their revision."""
    match = re.search(r'<!--\s*prombee-build:\s*([1-9]\d{0,3})\s*-->', release.get('body') or '')
    return int(match.group(1)) if match else 1


def choose_asset(names, version, mode):
    escaped = re.escape(version)
    # Prefer explicit platform/package names; legacy names allow inspecting old releases.
    canonical = {'rpm': f'Prombee-{version}-Linux-RedHat-noarch.rpm',
                 'deb': f'Prombee-{version}-Linux-Debian-all.deb',
                 'windows': f'Prombee-{version}-Windows-x64-Setup.exe',
                 'android': f'Prombee-{version}-Android.apk',
                 'macos-arm64': f'Prombee-{version}-macOS-arm64-Installer.dmg',
                 'macos-x86_64': f'Prombee-{version}-macOS-x86_64-Installer.dmg'}
    preferred = canonical.get(mode)
    if preferred in names: return preferred
    legacy = {'rpm': rf'prombee-{escaped}-\d+(?:\.fc\d+)?\.noarch\.rpm',
              'deb': rf'prombee_{escaped}_all\.deb',
              'android': rf'Prombee-{escaped}-Android-arm64-x86_64-Release\.apk'}
    return next((name for name in names if mode in legacy and re.fullmatch(legacy[mode], name)), None)


def distribution_package_mode(os_release):
    values = {}
    for line in os_release.splitlines():
        key, separator, value = line.partition('=')
        if separator and key in ('ID', 'ID_LIKE'):
            values[key] = value.strip().strip('\"\'').lower()
    identities = {values.get('ID', ''), *values.get('ID_LIKE', '').split()}
    if identities & {'fedora', 'rhel', 'centos', 'rocky', 'almalinux', 'ol', 'amzn'}: return 'rpm'
    if identities & {'debian', 'ubuntu'}: return 'deb'
    return 'source'


class Updater:
    def __init__(self, root, data_dir, dev=False, *, package_mode=None):
        self.root, self.data_dir = Path(root), Path(data_dir)
        self.lock = threading.RLock()
        self.mode = 'source'
        if not dev:
            if getattr(sys, 'frozen', False):
                self.mode = ('macos-arm64' if platform.machine().lower() == 'arm64' else 'macos-x86_64') if sys.platform == 'darwin' else 'windows' if sys.platform == 'win32' else 'source'
            elif self.root == Path('/usr/share/prombee'):
                os_release = Path('/etc/os-release').read_text() if Path('/etc/os-release').exists() else ''
                self.mode = distribution_package_mode(os_release)
        if self.mode in ('linux','windows') and platform.machine().lower() not in ('x86_64','amd64'): self.mode='source'
        if package_mode is not None: self.mode = package_mode
        self.state = {'current':__version__, 'currentBuild':__build__, 'latestBuild':None, 'status':'idle', 'latest':None, 'progress':0, 'message':'', 'mode':self.mode,
                      'canInstall':self.mode != 'source', 'channel':'stable',
                      'updateAvailable':False, 'cached':False, 'lastError':''}
        self.candidate = None
        self.package = None
        self.digest = None
        self.cache = self.data_dir / 'updates'
        self.record = self.cache / 'cached-update.json'
        self.startup_started = False
        self.worker_active = False
        self.stopped = threading.Event()
        self.restore_cache()

    def restore_cache(self):
        try:
            value = json.loads(self.record.read_text(encoding='utf-8'))
            candidate = value['candidate']
            version, name = candidate['version'], candidate['name']
            if (version_key(version) is None or (version_key(version), candidate.get('build', 1)) <= (version_key(__version__), __build__)
                    or value['mode'] != self.mode or choose_asset([name], version, self.mode) != name
                    or candidate['manifest'] != f'Prombee-{version}-SHA256.txt'
                    or not re.fullmatch(r'[a-f0-9]{64}', value['digest'])): return
            package = self.cache / name
            if not package.is_file() or not 0 < package.stat().st_size <= MAX_DOWNLOAD: return
            self.candidate, self.package, self.digest = candidate, package, value['digest']
            # Large files are verified by the worker, never on the UI startup thread.
            self.change(latest=version, latestBuild=candidate.get('build', 1), status='available', updateAvailable=True,
                        message='发现已缓存的新版本，等待校验')
        except (OSError, ValueError, KeyError, TypeError):
            pass

    def prune_packages(self, keep=None):
        if not self.cache.exists(): return
        patterns = (r'Prombee-\d+\.\d+\.\d+(?:-macOS-(?:arm64|x86_64)-Installer\.dmg|-Android(?:-arm64-x86_64-Release)?\.apk|-Windows-x64-(?:Portable|Setup)\.exe|-Linux-RedHat-noarch\.rpm|-Linux-Debian-all\.deb|-Linux-x86_64-Portable|-Setup-x64\.exe|\.exe)?',
                    r'prombee-\d+\.\d+\.\d+-\d+(?:\.fc\d+)?\.noarch\.rpm',
                    r'prombee_\d+\.\d+\.\d+_all\.deb')
        for file in self.cache.iterdir():
            name = file.name.removesuffix('.part')
            if file.name != keep and file.is_file() and any(re.fullmatch(p, name) for p in patterns):
                file.unlink()

    def clear_cache(self):
        self.prune_packages()
        self.record.unlink(missing_ok=True)
        self.package = self.digest = None
        self.change(cached=False)

    def start_once(self):
        with self.lock:
            if (self.startup_started or self.worker_active or not self.state['canInstall'] or self.stopped.is_set()
                    or self.state['status'] in ('checking','downloading','installing','restart','installed')):
                return self.snapshot()
            self.startup_started = True
            self.change(status='checking', message='正在检查更新', lastError='')
            self.run(self.refresh)
            return self.snapshot()

    def close(self):
        self.stopped.set()

    def refresh(self):
        if self.package:
            try:
                self.verify()
                self.change(cached=True)
            except (OSError, ValueError):
                self.clear_cache()
        else:
            self.clear_cache()
        try:
            self.check()
        except Exception as error:
            self.startup_started = False
            if not self.state['cached']: raise
            self.change(status='ready', progress=100, lastError=str(error),
                        message='暂时无法检查更新，已缓存的版本可安装')
            return
        if self.candidate and self.state['canInstall']:
            if self.state['cached']:
                self.change(status='ready', progress=100, message='新版本已缓存，等待确认更新')
            else:
                self.change(status='downloading', progress=0, message='正在后台缓存新版本')
                self.download()

    def snapshot(self):
        with self.lock: return dict(self.state)

    def change(self, **values):
        with self.lock: self.state.update(values)

    def network_request(self, operation, phase):
        attempts = 3 if self.mode == 'windows' else 1
        for attempt in range(attempts):
            try:
                return operation()
            except (TimeoutError, urllib.error.URLError) as error:
                reason = error.reason if isinstance(error, urllib.error.URLError) else error
                timed_out = isinstance(reason, TimeoutError) or getattr(reason, 'winerror', None) == 10060
                if not timed_out:
                    raise
                if attempt + 1 == attempts:
                    raise TimeoutError(f'{phase}超时，无法连接 GitHub。请检查网络或代理后重试。') from error
                self.change(message=f'{phase}超时，正在重试（{attempt + 1}/{attempts - 1}）')
                if self.stopped.wait(attempt + 1):
                    raise InterruptedError('更新已停止') from error

    def fetch(self, url, limit=65536):
        request = urllib.request.Request(url, headers={'User-Agent':'Prombee/'+__version__, 'Accept':'application/vnd.github+json' if url == API else 'application/octet-stream'})
        def read():
            with urllib.request.urlopen(request, timeout=15 if self.mode == 'windows' else 30) as response:
                if response.status != 200: raise ValueError('更新服务器返回异常状态')
                return response.read(limit + 1)
        data = self.network_request(read, '读取发布信息' if url == API else '获取校验文件')
        if len(data) > limit: raise ValueError('更新信息过大')
        return data

    def run(self, function):
        with self.lock:
            if self.worker_active: return
            self.worker_active = True
        def worker():
            try: function()
            except Exception as error:
                self.startup_started = False
                if not self.stopped.is_set():
                    self.change(status='error', message=str(error) or '更新失败，请重试', lastError=str(error))
            finally:
                with self.lock: self.worker_active = False
        threading.Thread(target=worker, daemon=True).start()

    def action(self, action):
        with self.lock:
            if action == 'startup': return self.start_once()
            if self.worker_active or self.state['status'] in ('checking','downloading','installing','restart'): return self.snapshot()
            if action == 'check':
                self.change(status='checking', message='正在检查更新', progress=0)
                self.run(self.refresh)
            elif action == 'download':
                if not self.candidate or not self.state['canInstall']: raise ValueError('没有可安装的更新')
                self.change(status='downloading', message='正在下载更新', progress=0)
                self.run(self.download)
            elif action == 'install':
                if self.state['status'] not in ('ready', 'installer'): raise ValueError('请先下载并校验更新')
                self.change(status='installing', message='正在安装更新')
                self.run(self.install)
            elif action == 'restart':
                if self.state['status'] != 'installed': raise ValueError('更新尚未安装')
                self.restart()
            else: raise ValueError('未知更新操作')
            return self.snapshot()

    def check(self):
        releases = json.loads(self.fetch(API, 2*1024*1024))
        if not isinstance(releases, list): raise ValueError('更新信息无效')
        candidates=[]
        for release in releases:
            key=version_key(release.get('tag_name'))
            if release.get('draft') or key is None: continue
            if release.get('prerelease'): continue
            version='.'.join(map(str,key))
            assets={a['name']:a for a in release.get('assets',[]) if a.get('state')=='uploaded'}
            name=choose_asset(assets,version,self.mode)
            manifest=f'Prombee-{version}-SHA256.txt'
            if (name or self.mode=='source') and manifest in assets:
                candidates.append((key,release_build(release),version,name,manifest))
        if not candidates:
            self.clear_cache(); self.candidate=None
            self.change(status='current', latest=None, latestBuild=None, updateAvailable=False, lastError='', message='暂无已发布的兼容更新');return
        key,build,version,name,manifest=max(candidates)
        self.change(latest=version, latestBuild=build)
        if (key,build) <= (version_key(__version__),__build__):
            self.clear_cache(); self.candidate=None
            self.change(status='current', updateAvailable=False, lastError='', message='已是最新版本');return
        candidate={'version':version,'build':build,'name':name,'manifest':manifest}
        if self.candidate != candidate: self.clear_cache()
        self.candidate=candidate
        self.change(status='available', updateAvailable=True, lastError='', message='发现新版本' if self.mode!='source' else '发现新版本，请在桌面版中更新')

    def url(self, name):
        from urllib.parse import quote
        suffix = '?build='+str(self.candidate.get('build',1)) if self.candidate.get('build',1)>1 else ''
        return f'https://github.com/{REPOSITORY}/releases/download/v{self.candidate["version"]}/{quote(name)}'+suffix

    def download(self):
        candidate=dict(self.candidate)
        self.change(updateAvailable=True, latest=candidate['version'], cached=False)
        self.prune_packages(keep=candidate['name'])
        manifest=self.fetch(self.url(candidate['manifest'])).decode('utf-8')
        checksums={m.group(2):m.group(1).lower() for line in manifest.splitlines()
                   if (m:=re.fullmatch(r'([a-fA-F0-9]{64})\s+\*?([^/\\]+)',line))}
        expected=checksums.get(candidate['name'])
        if not expected: raise ValueError('安装包缺少校验信息')
        self.cache.mkdir(parents=True,exist_ok=True)
        target=self.cache/candidate['name']; partial=target.with_suffix(target.suffix+'.part')
        request=urllib.request.Request(self.url(candidate['name']),headers={'User-Agent':'Prombee/'+__version__})
        def transfer():
            digest=hashlib.sha256();received=0
            self.change(progress=0)
            with urllib.request.urlopen(request,timeout=60) as response, partial.open('wb') as output:
                if response.status != 200: raise ValueError('下载失败')
                total=int(response.headers.get('Content-Length',0))
                if total > MAX_DOWNLOAD: raise ValueError('安装包过大')
                while chunk:=response.read(256*1024):
                    if self.stopped.is_set(): raise InterruptedError('下载已停止')
                    received+=len(chunk)
                    if received > MAX_DOWNLOAD: raise ValueError('安装包过大')
                    output.write(chunk);digest.update(chunk)
                    self.change(progress=min(99,round(received/total*100)) if total else 0)
            return digest.hexdigest()
        try:
            if self.network_request(transfer, '下载安装包') != expected:
                raise ValueError('安装包校验失败，未执行更新')
            if self.stopped.is_set(): raise InterruptedError('下载已停止')
            partial.replace(target)
        finally: partial.unlink(missing_ok=True)
        self.package=target;self.digest=expected
        atomic_write(self.record, json.dumps({'mode':self.mode, 'candidate':candidate, 'digest':expected}))
        self.change(status='ready', message='新版本已缓存，等待确认更新', progress=100, cached=True, lastError='')

    def verify(self):
        if not self.package or not self.package.is_file(): raise ValueError('安装包不存在，请重新下载')
        digest=hashlib.sha256()
        with self.package.open('rb') as file:
            while chunk:=file.read(256*1024):digest.update(chunk)
        if digest.hexdigest()!=self.digest: raise ValueError('安装包校验失败，请重新下载')

    def install(self):
        self.verify()
        if self.mode.startswith('macos-'):
            # The DMG includes the app, install destination and uninstall action.
            subprocess.run(['/usr/bin/open',str(self.package)],check=True,timeout=15)
            self.change(status='installer',message='已打开安装包，请退出提示蜂后将新版拖入 Applications 覆盖安装；词集保留',cached=True)
        elif self.mode in ('rpm','deb'):
            pkexec=shutil.which('pkexec')
            manager=shutil.which('dnf' if self.mode=='rpm' else 'apt-get')
            if not pkexec or not manager: raise ValueError('系统缺少图形安装授权组件')
            arguments=[pkexec,'--disable-internal-agent',manager,'-y','install']
            if self.mode=='rpm':arguments.append('--setopt=skip_if_unavailable=True')
            self.change(message='请在系统授权窗口中确认安装')
            result=subprocess.run([*arguments,str(self.package)],capture_output=True,timeout=900)
            if result.returncode in (126,127): raise ValueError('安装授权已取消或未通过，可重试')
            if result.returncode:
                detail=(result.stderr or result.stdout).decode(errors='replace')[-700:]
                raise ValueError('安装失败：'+detail)
            self.change(status='installed',message='安装完成，正在重启',updateAvailable=False)
        elif self.mode == 'windows': self.restart(installer=True)
        else: raise ValueError('请在已安装的桌面版中更新')

    def restart(self, installer=False):
        if installer:
            self.verify()
            if self.mode != 'windows': raise ValueError('此平台不使用 Windows 安装包')
        self.cache.mkdir(parents=True,exist_ok=True)
        target=Path(sys.executable).resolve() if self.mode=='windows' else Path('/usr/bin/prombee')
        stage=str(self.package) if installer else ''
        log=(self.cache/'restart.log').open('ab')
        env=os.environ.copy()
        env.pop('WEBKIT_EXEC_PATH',None)
        if 'LD_LIBRARY_PATH_ORIG' in env:env['LD_LIBRARY_PATH']=env['LD_LIBRARY_PATH_ORIG']
        else:env.pop('LD_LIBRARY_PATH',None)
        env['PYINSTALLER_RESET_ENVIRONMENT']='1'
        try:
            if self.mode=='windows':
                helper=self.cache/'restart.ps1'
                helper.write_text(WINDOWS_RESTART,encoding='utf-8-sig')
                subprocess.Popen(['powershell.exe','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',str(helper),str(os.getpid()),str(target),stage,str(self.data_dir)],
                                 env=env,creationflags=0x08000000,stdout=log,stderr=log)
            else:
                helper=self.cache/'restart.sh';helper.write_text(LINUX_RESTART,encoding='utf-8')
                subprocess.Popen(['/bin/sh',str(helper),str(os.getpid()),str(target),stage,str(self.data_dir)],env=env,start_new_session=True,stdout=log,stderr=log)
        finally:log.close()
        self.change(status='restart',message='正在保存并重启',updateAvailable=False)


LINUX_RESTART = '''#!/bin/sh
set -eu
old_pid=$1
target=$2
stage=$3
data_dir=$4
attempt=0
while kill -0 "$old_pid" 2>/dev/null; do
  attempt=$((attempt + 1))
  [ "$attempt" -lt 180 ] || exit 1
  sleep 1
done
# Launch the registered desktop entry so GNOME associates the new window with
# Prombee, rather than exposing the interpreter as a separate python3 app.
if [ "$target" = /usr/bin/prombee ] && [ -x /usr/bin/gio ] && [ -f /usr/share/applications/prombee.desktop ]; then
  PROMBEE_DATA_DIR="$data_dir" /usr/bin/gio launch /usr/share/applications/prombee.desktop &
else
  "$target" --data-dir "$data_dir" &
fi
'''

WINDOWS_RESTART = r'''param([int]$oldPid, [string]$target, [string]$stage, [string]$dataDir)
$ErrorActionPreference = 'Stop'
$deadline = (Get-Date).AddSeconds(180)
while (Get-Process -Id $oldPid -ErrorAction SilentlyContinue) {
  if ((Get-Date) -gt $deadline) { exit 1 }
  Start-Sleep -Milliseconds 250
}
if ($stage) {
  # Inno Setup preserves its installed directory and owns the uninstall entry.
  # Installation is requested only after the user confirms in the update page.
  $directory = Split-Path -Parent $target
  $setup = Start-Process -FilePath $stage -ArgumentList @('/SILENT', '/SUPPRESSMSGBOXES', '/NORESTART', ('/DIR="' + $directory + '"')) -Wait -PassThru
  if ($setup.ExitCode -ne 0) {
    Start-Process -FilePath $target -ArgumentList @('--data-dir', ('"' + $dataDir + '"'))
    throw "Installer exited with code $($setup.ExitCode)"
  }
}
Start-Process -FilePath $target -ArgumentList @('--data-dir', ('"' + $dataDir + '"'))
'''
