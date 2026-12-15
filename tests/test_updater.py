import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'backend'))
from prombee.services.updater import distribution_package_mode, Updater, choose_asset, version_key, API, LINUX_RESTART, WINDOWS_RESTART

class Response(io.BytesIO):
    status=200
    def __init__(self,raw):
        super().__init__(raw);self.headers={'Content-Length':str(len(raw))}

class UpdateTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.path=Path(self.temp.name)
        self.updater=Updater(ROOT,self.path,dev=True)
    def tearDown(self):self.temp.cleanup()
    def release(self,version='0.9.5'):
        return {'tag_name':'v'+version,'draft':False,'prerelease':False,'assets':[
            {'name':n,'state':'uploaded'} for n in [f'prombee-{version}-1.fc44.noarch.rpm',f'Prombee-{version}-SHA256.txt']]}
    def test_platform_selection_and_stable_channel_require_complete_release(self):
        self.assertEqual(version_key('v0.9.10'),(0,9,10));self.assertIsNone(version_key('v0.9.5-beta'))
        self.assertIsNone(choose_asset(['../../arbitrary.exe'],'0.9.5','windows'))
        self.updater.mode='rpm'
        from prombee import __version__
        major,minor,patch_version=version_key(__version__)
        next_version=f'{major}.{minor}.{patch_version+1}'
        releases=[self.release(next_version),self.release(f'{major}.{minor}.{patch_version+2}')]
        releases[1]['assets'].pop() # Incomplete upload is not offered.
        releases.append({**self.release(f'{major}.{minor}.{patch_version+3}'), 'prerelease': True})
        self.updater.fetch=lambda url,limit:json.dumps(releases).encode()
        self.updater.check()
        self.assertEqual(self.updater.snapshot()['latest'],next_version)
        self.assertEqual(self.updater.snapshot()['status'],'available')
    def prepare(self,raw=b'verified package'):
        self.updater.candidate={'version':'0.9.5','name':'prombee-0.9.5-1.fc44.noarch.rpm','manifest':'Prombee-0.9.5-SHA256.txt'}
        digest=hashlib.sha256(raw).hexdigest()
        self.updater.fetch=lambda url:(digest+'  '+self.updater.candidate['name']+'\n').encode()
        return raw
    def test_download_checks_digest_before_ready_and_refuses_later_tampering(self):
        raw=self.prepare()
        with patch('urllib.request.urlopen',return_value=Response(raw)):self.updater.download()
        self.assertEqual(self.updater.snapshot()['status'],'ready');self.updater.verify()
        self.updater.package.write_bytes(b'changed')
        with patch('subprocess.run') as execute:
            with self.assertRaises(ValueError):self.updater.install()
            execute.assert_not_called()
    def test_bad_download_never_becomes_installable(self):
        self.prepare()
        with patch('urllib.request.urlopen',return_value=Response(b'wrong bytes')):
            with self.assertRaises(ValueError):self.updater.download()
        self.assertIsNone(self.updater.package)
        self.assertFalse(list(self.updater.cache.glob('*.part')))
    def test_system_authorization_is_native_and_cancellation_is_reported(self):
        raw=self.prepare()
        with patch('urllib.request.urlopen',return_value=Response(raw)):self.updater.download()
        self.updater.mode='rpm'
        with patch('shutil.which',side_effect=lambda name:'/usr/bin/'+name),patch('subprocess.run',return_value=subprocess.CompletedProcess([],126,b'',b'')) as execute:
            with self.assertRaisesRegex(ValueError,'取消'):self.updater.install()
        args=execute.call_args.args[0]
        self.assertEqual(args[:3],['/usr/bin/pkexec','--disable-internal-agent','/usr/bin/dnf'])
        self.assertEqual(args[-1],str(self.updater.package))
    def test_development_preview_never_installs(self):
        with self.assertRaises(ValueError):self.updater.action('download')
        self.assertFalse(self.updater.snapshot()['canInstall'])
    @unittest.skipIf(sys.platform=='win32','POSIX restart helper')
    def test_linux_restart_preserves_spaces_and_data_directory(self):
        folder=self.path/'folder with spaces';folder.mkdir()
        target=folder/'Prombee app';data=folder/'user data';marker=folder/'started'
        target.write_text('#!/bin/sh\nprintf "%s" "$2" > "'+str(marker)+'"\n');target.chmod(0o755)
        helper=folder/'restart.sh';helper.write_text(LINUX_RESTART)
        subprocess.run(['/bin/sh',str(helper),'99999999',str(target),'',str(data)],check=True,timeout=10)
        deadline=time.monotonic()+2
        while not marker.exists() and time.monotonic()<deadline: time.sleep(.01)
        self.assertEqual(marker.read_text(),str(data))

    def test_windows_install_stages_verified_setup_without_replacing_executable(self):
        raw=self.prepare()
        with patch('urllib.request.urlopen',return_value=Response(raw)):self.updater.download()
        self.updater.mode='windows'
        with patch('subprocess.Popen') as launch:
            self.updater.install()
        args=launch.call_args.args[0]
        self.assertEqual(args[-2:], [str(self.updater.package), str(self.path)])
        script=Path(args[6]).read_text(encoding='utf-8-sig')
        self.assertIn('Start-Process -FilePath $stage',script)
        self.assertIn('/DIR="',script)
        self.assertNotIn('Copy-Item',script)
        self.assertEqual(self.updater.snapshot()['status'],'restart')

    @unittest.skipUnless(sys.platform=='win32','Windows PowerShell parser')
    def test_windows_restart_script_parses(self):
        helper=self.path/'restart.ps1';helper.write_text(WINDOWS_RESTART,encoding='utf-8-sig')
        parser=self.path/'parse.ps1'
        parser.write_text("param([string]$path)\n$tokens=$null; $errors=$null; [void][System.Management.Automation.Language.Parser]::ParseFile($path,[ref]$tokens,[ref]$errors); if($errors.Count){$errors | Out-String | Write-Output; exit 1}")
        subprocess.run(['powershell.exe','-NoProfile','-File',str(parser),str(helper)],check=True)

    @unittest.skipIf(sys.platform=='win32','Linux desktop-entry restart')
    def test_packaged_restart_uses_desktop_identity_and_preserves_data_directory(self):
        updater=self.updater;updater.mode='rpm'
        with patch('subprocess.Popen') as launch:
            updater.restart()
        arguments=launch.call_args.args[0]
        self.assertEqual(arguments[3],'/usr/bin/prombee')
        self.assertEqual(arguments[5],str(self.path))
        helper=Path(arguments[1]).read_text()
        self.assertIn('PROMBEE_DATA_DIR="$data_dir" /usr/bin/gio launch /usr/share/applications/prombee.desktop',helper)

    def test_windows_detects_same_version_setup_revision_and_preserves_cache_until_installed(self):
        from prombee.services import updater as module
        version=module.__version__;name=f'Prombee-{version}-Windows-x64-Setup.exe'
        manifest=f'Prombee-{version}-SHA256.txt';raw=b'Windows setup revision 2'
        release={'tag_name':'v'+version,'body':'<!-- prombee-build: 2 -->','prerelease':False,
                 'assets':[{'name':n,'state':'uploaded'} for n in (name,manifest)]}
        def connect(updater):
            updater.fetch=lambda url,limit=0:json.dumps([release]).encode() if url==API else (hashlib.sha256(raw).hexdigest()+'  '+name).encode()
        with patch.object(module,'__build__',1):
            updater=Updater(ROOT,self.path,package_mode='windows');connect(updater)
            with patch('urllib.request.urlopen',return_value=Response(raw)):updater.refresh()
            self.assertEqual(updater.snapshot()['currentBuild'],1)
            self.assertEqual(updater.snapshot()['latestBuild'],2)
            self.assertEqual(updater.snapshot()['status'],'ready')
            self.assertTrue(updater.url(name).endswith('?build=2'))
            restored=Updater(ROOT,self.path,package_mode='windows');restored.verify()
            self.assertEqual(restored.candidate['build'],2)
        with patch.object(module,'__build__',2):
            current=Updater(ROOT,self.path,package_mode='windows');connect(current);current.refresh()
            self.assertEqual(current.snapshot()['status'],'current')
            self.assertFalse(current.snapshot()['updateAvailable']);self.assertFalse(updater.record.exists())

    def test_same_version_new_revision_invalidates_old_cache_and_downloads_fresh_bytes(self):
        from prombee.services import updater as module
        version=module.__version__;name=f'Prombee-{version}-Windows-x64-Setup.exe';manifest=f'Prombee-{version}-SHA256.txt'
        updater=Updater(ROOT,self.path,package_mode='windows')
        raw=[b'revision 3'];build=[module.__build__+1]
        def fetch(url,limit=0):
            if url==API:return json.dumps([{'tag_name':'v'+version,'body':f'<!-- prombee-build: {build[0]} -->','assets':[{'name':n,'state':'uploaded'} for n in (name,manifest)]}]).encode()
            return (hashlib.sha256(raw[0]).hexdigest()+'  '+name).encode()
        updater.fetch=fetch
        with patch('urllib.request.urlopen',side_effect=lambda *args,**kwargs:Response(raw[0])):updater.refresh()
        first=updater.digest;raw[0]=b'revision 4';build[0]+=1
        with patch('urllib.request.urlopen',side_effect=lambda *args,**kwargs:Response(raw[0])):updater.refresh()
        self.assertNotEqual(updater.digest,first);self.assertEqual(updater.package.read_bytes(),raw[0])
        self.assertEqual(updater.candidate['build'],build[0]);updater.verify()


class PlatformArtifactTests(unittest.TestCase):
    def test_only_installers_are_selected_even_when_legacy_portables_exist(self):
        version='0.9.19'
        names=['Prombee-0.9.19.exe', 'prombee-0.9.19-1.fc44.noarch.rpm',
               'Prombee-0.9.19-Windows-x64-Setup.exe',
               'Prombee-0.9.19-Windows-x64-Portable.exe',
               'Prombee-0.9.19-Linux-RedHat-noarch.rpm',
               'Prombee-0.9.19-Linux-Debian-all.deb',
               'Prombee-0.9.19-Linux-x86_64-Portable']
        expected={'windows':names[2], 'rpm':names[4], 'deb':names[5]}
        for mode,name in expected.items():
            with self.subTest(mode=mode):self.assertEqual(choose_asset(names,version,mode),name)
        self.assertIsNone(choose_asset([names[0], names[3]],version,'windows'))
        self.assertIsNone(choose_asset(names,version,'linux'))
        self.assertIsNone(choose_asset(names,'0.9.20','rpm'))

    def test_redhat_family_and_derivatives_use_rpm_without_a_fedora_default(self):
        for distro in ['fedora','rhel','centos','rocky','almalinux','ol','amzn']:
            with self.subTest(distro=distro):
                self.assertEqual(distribution_package_mode('ID="'+distro+'"'), 'rpm')
        self.assertEqual(distribution_package_mode('ID=custom\nID_LIKE="rhel fedora"'),'rpm')
        self.assertEqual(distribution_package_mode('ID=custom\nID_LIKE=debian'),'deb')
        self.assertEqual(distribution_package_mode('ID=ubuntu'),'deb')
        self.assertEqual(distribution_package_mode('ID=unknown'),'source')
        self.assertEqual(distribution_package_mode(''),'source')


class WindowsUpdateTimeoutTests(unittest.TestCase):
    def test_transient_windows_timeout_retries_without_changing_network_validation(self):
        from urllib.error import URLError

        with tempfile.TemporaryDirectory() as folder:
            updater = Updater(folder, folder, package_mode='windows')
            error = OSError('connection timed out')
            error.winerror = 10060
            with patch.object(updater.stopped, 'wait', return_value=False), \
                    patch('urllib.request.urlopen', side_effect=[URLError(error), Response(b'[]')]) as request:
                self.assertEqual(updater.fetch(API), b'[]')
                self.assertEqual(request.call_count, 2)
            with patch.object(updater.stopped, 'wait', return_value=False), \
                    patch('urllib.request.urlopen', side_effect=URLError(error)) as request:
                with self.assertRaisesRegex(TimeoutError, '读取发布信息超时'):
                    updater.fetch(API)
                self.assertEqual(request.call_count, 3)
