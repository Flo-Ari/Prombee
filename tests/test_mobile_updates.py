"""Mobile caching, consent, cache replacement and tamper checks without network/UI."""
import hashlib
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from prombee.adapters.android.updater import AndroidUpdater
from prombee.services.updater import choose_asset, version_key, __version__, API


class Response(io.BytesIO):
    status=200
    def __init__(self,data):super().__init__(data);self.headers={'Content-Length':str(len(data))}


class MobileUpdateTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.path=Path(self.temp.name)
        self.native=Mock();self.native.installUpdate.return_value=''
        self.next='.'.join(map(str,(*version_key(__version__)[:2],version_key(__version__)[2]+1)))
        self.updater=AndroidUpdater(self.path,self.path,self.native)
    def tearDown(self):self.updater.close();self.temp.cleanup()
    def cache(self,version=None,*,legacy=False):
        version=version or self.next
        name=f'Prombee-{version}-Android'+('-arm64-x86_64-Release' if legacy else '')+'.apk';raw=b'fake APK for test '+version.encode()
        manifest=f'Prombee-{version}-SHA256.txt'
        releases=[{'tag_name':'v'+version,'prerelease':False,'assets':[{'name':n,'state':'uploaded'} for n in (name,manifest)]}]
        self.updater.fetch=lambda url,limit=0:json.dumps(releases).encode() if url==API else (hashlib.sha256(raw).hexdigest()+'  '+name).encode()
        with patch('urllib.request.urlopen',return_value=Response(raw)):self.updater.refresh()
        return self.updater.package
    def test_cache_never_launches_installer_and_explicit_install_keeps_retryable_cache(self):
        package=self.cache();self.native.installUpdate.assert_not_called()
        self.assertEqual(self.updater.snapshot()['status'],'ready')
        with patch.object(self.updater,'run',side_effect=lambda f:f()):self.updater.action('install')
        self.native.installUpdate.assert_called_once_with(str(package.resolve()))
        self.assertEqual(self.updater.snapshot()['status'],'installer')
        self.assertTrue(package.is_file())
        with patch.object(self.updater,'run',side_effect=lambda f:f()):self.updater.action('install')
        self.assertEqual(self.native.installUpdate.call_count,2)
    def test_permission_handoff_preserves_retry_and_tampered_package_never_launches(self):
        package=self.cache();self.native.installUpdate.return_value='permission-required';self.updater.install()
        self.assertEqual(self.updater.snapshot()['status'],'installer')
        self.native.installUpdate.reset_mock();package.write_bytes(b'tampered')
        with self.assertRaisesRegex(ValueError,'校验失败'):self.updater.install()
        self.native.installUpdate.assert_not_called()
    def test_newer_apk_prunes_old_cache_and_restores_after_restart(self):
        old=self.cache();new='.'.join(map(str,(*version_key(self.next)[:2],version_key(self.next)[2]+1)))
        package=self.cache(new);self.assertFalse(old.exists());self.assertTrue(package.exists())
        restored=AndroidUpdater(self.path,self.path,self.native)
        try:self.assertEqual(restored.candidate['version'],new);restored.verify()
        finally:restored.close()
    def test_android_short_name_is_preferred_and_legacy_cache_is_migrated(self):
        old=self.cache(legacy=True)
        package=self.cache()
        self.assertFalse(old.exists());self.assertEqual(package.name,f'Prombee-{self.next}-Android.apk')
        self.assertEqual(choose_asset([old.name,package.name],self.next,'android'),package.name)
        self.assertEqual(choose_asset([old.name],self.next,'android'),old.name)
        self.native.installUpdate.assert_not_called()

    def test_platform_assets_are_explicit_and_never_cross_selected(self):
        names=[f'Prombee-{self.next}-Android.apk',f'Prombee-{self.next}-macOS-arm64-Installer.dmg',f'Prombee-{self.next}-macOS-x86_64-Installer.dmg']
        for mode,suffix in [('android','apk'),('macos-arm64','arm64-Installer.dmg'),('macos-x86_64','x86_64-Installer.dmg')]:self.assertTrue(choose_asset(names,self.next,mode).endswith(suffix))
        self.assertIsNone(choose_asset(names,self.next,'linux'))
