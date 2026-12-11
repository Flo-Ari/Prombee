"""Destructive cleanup is exercised only in disposable, isolated directories."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'backend'))
from prombee.adapters.uninstall import cleanup


class CleanupTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name).resolve()
        self.app, self.user, self.temporary = [self.root / name for name in ('app', 'user', 'temporary')]
        for folder in (self.app, self.user, self.temporary): folder.mkdir()

    def tearDown(self): self.temp.cleanup()

    def clean(self):
        return cleanup(self.app, user=self.user, temporary=self.temporary)

    def test_complete_cleanup_and_external_documents_are_preserved(self):
        data = self.app / 'data'; data.mkdir()
        external = self.root / 'exported.txt'; external.write_text('Prombee TXT 1\n用户另存文档', encoding='utf-8')
        prompt = data / '临时词集1.txt'; prompt.write_text('Prombee TXT 1\n中文测试多字节内容', encoding='utf-8')
        nested = data / 'collections'; nested.mkdir()
        nested_prompt = nested / '词集.txt'; nested_prompt.write_text('Prombee TXT 1\n嵌套词集', encoding='utf-8')
        (data / 'library.json').write_text(json.dumps({'sets':[{'path':str(prompt)}, {'path':str(nested_prompt)}, {'path':str(external)}]}))
        for name in ('attachments', 'updates', 'recovery', 'webview'):
            folder = data / name; folder.mkdir(); (folder/'cached').write_text('owned')
        (data/'other.json').write_text('{}')
        (data/'.other.json.interrupted.tmp').write_text('interrupted save')
        private = self.user / 'data'; private.mkdir(); (private/'floating.json').write_text('{}')
        (self.app/'data-location.json').write_text(json.dumps({'path':str(data)}))
        attachment = self.temporary / 'prombee-attachments-test'; attachment.mkdir(); (attachment/'data').write_text('temporary')
        locks = self.temporary / 'prombee-file-locks'; locks.mkdir()
        lock = locks / hashlib.sha256(str(prompt.resolve()).casefold().encode()).hexdigest(); lock.touch()
        orphan = locks / hashlib.sha256(b'deleted-collection').hexdigest(); orphan.touch()
        unrelated = locks / 'not-a-prombee-lock'; unrelated.write_text('unrelated')
        shared = self.temporary / '_MEI_shared'; shared.mkdir(); (shared/'runtime').touch()
        self.assertEqual(self.clean(), [])
        self.assertFalse(prompt.exists()); self.assertFalse(nested_prompt.exists()); self.assertFalse(data.exists())
        self.assertFalse((data/'library.json').exists()); self.assertFalse((data/'webview').exists())
        self.assertFalse(self.user.exists()); self.assertFalse(attachment.exists()); self.assertFalse(lock.exists())
        self.assertFalse(orphan.exists()); self.assertTrue(unrelated.exists())
        self.assertTrue(external.exists()); self.assertTrue((shared/'runtime').exists())
        self.assertEqual(self.clean(), [], 'cleanup is idempotent')

    def test_real_application_preferences_leave_no_lock_or_cache_files(self):
        from prombee.services.application import ApplicationServices
        data=self.app/'data'
        services=ApplicationServices(ROOT,data,dev=True)
        try:
            services.floating.save_position((40,60,520,420))
            services.other.theme('dark')
            services.display.save({'width':900})
            services.shortcuts.load()
        finally: services.close()
        self.assertTrue((data/'floating.lock').exists())
        self.assertTrue((data/'other.lock').exists())
        self.assertEqual(self.clean(),[])
        self.assertFalse(data.exists(),list(data.rglob('*')) if data.exists() else [])

    def test_selected_folder_keeps_unrelated_files_and_removes_managed_prompts(self):
        selected = self.root / 'project'; selected.mkdir()
        kept = selected/'notes.txt'; kept.write_text('unrelated')
        managed = selected/'common.txt'; managed.write_bytes(b'\xef\xbb\xbfPrombee TXT 1\r\nmanaged')
        (selected/'library.json').write_text('{"sets":[]}')
        (self.user/'data-location.json').write_text(json.dumps({'path':str(selected)}))
        self.assertEqual(self.clean(), [])
        self.assertTrue(kept.exists()); self.assertTrue(selected.is_dir())
        self.assertFalse(managed.exists()); self.assertFalse((selected/'library.json').exists())
        self.assertFalse(self.user.exists())

    def test_symlink_cannot_redirect_data_cleanup(self):
        target=self.root/'outside';target.mkdir();(target/'other.json').write_text('unrelated')
        try: (self.app/'data').symlink_to(target, target_is_directory=True)
        except OSError: self.skipTest('symlinks unavailable')
        (self.user/'data-location.json').write_text(json.dumps({'path':str(target/'..'/'outside-link')}))
        (self.root/'outside-link').symlink_to(target, target_is_directory=True)
        self.assertEqual(self.clean(), [])
        self.assertTrue((target/'other.json').exists())
        self.assertFalse((self.app/'data').is_symlink())

    def test_launcher_cleanup_does_not_import_or_open_the_desktop(self):
        for name in ('__main__.py', '__init__.py', 'adapters/uninstall.py'):
            target=self.app/'backend/prombee'/name;target.parent.mkdir(parents=True,exist_ok=True)
            shutil.copy2(ROOT/'backend/prombee'/name,target)
        data=self.app/'data';data.mkdir();(data/'library.json').write_text('{"sets":[]}')
        env={**os.environ,'HOME':str(self.root/'home'),'USERPROFILE':str(self.root/'home'),
             'LOCALAPPDATA':str(self.root/'local'),'APPDATA':str(self.root/'roaming'),
             'XDG_DATA_HOME':str(self.root/'local'),'XDG_CACHE_HOME':str(self.root/'cache'),
             'XDG_CONFIG_HOME':str(self.root/'config'),'TMPDIR':str(self.temporary),
             'TEMP':str(self.temporary),'TMP':str(self.temporary),'PYTHONDONTWRITEBYTECODE':'1'}
        result=subprocess.run([sys.executable,str(self.app/'backend/prombee/__main__.py'),'--uninstall-data'],
                              env=env,text=True,capture_output=True,timeout=30)
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertFalse(data.exists())

    def test_failed_deletion_is_reported(self):
        data=self.app/'data';data.mkdir();(data/'library.json').write_text('{}')
        (data/'webview').mkdir()
        with patch('prombee.adapters.uninstall.shutil.rmtree', side_effect=PermissionError('locked')):
            errors=self.clean()
        self.assertTrue(any('locked' in e for e in errors))
        self.assertTrue((data/'webview').exists())


@unittest.skipIf(sys.platform == 'win32', 'POSIX uninstall helper')
class LinuxUninstallTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.folder=Path(self.temp.name)/'软件 Test'
        self.script=self.folder/'bin/prombee-uninstall';self.script.parent.mkdir(parents=True)
        shutil.copy2(ROOT/'build_tools/packaging/linux/uninstall.sh', self.script)
        self.application=self.folder/'share/prombee'
        helper=self.application/'backend/prombee/adapters/uninstall.py';helper.parent.mkdir(parents=True)
        shutil.copy2(ROOT/'backend/prombee/adapters/uninstall.py',helper)
        self.data=self.folder/'user-data/prombee/data';self.data.mkdir(parents=True)
        (self.data/'library.json').write_text('{"sets":[]}')
        (self.data/'prompts.txt').write_text('Prombee TXT 1\n临时词集',encoding='utf-8')
        self.commands=self.folder/'commands';self.commands.mkdir()
        temporary=self.folder/'tmp';temporary.mkdir()
        self.env={**os.environ, 'PATH':str(self.commands)+os.pathsep+os.environ['PATH'],
                  'HOME':str(self.folder/'home'), 'XDG_DATA_HOME':str(self.folder/'user-data'),
                  'XDG_CONFIG_HOME':str(self.folder/'config'), 'XDG_CACHE_HOME':str(self.folder/'cache'),
                  'TMPDIR':str(temporary), 'SUDO_USER':''}
        self.log=self.folder/'command.log'
        self.env['UNINSTALL_TEST_LOG']=str(self.log)
        for name, body in [('id','echo 1000'),('dnf','exit 0'),('apt-get','exit 0'),
                           ('pkexec','printf "%s\\n" "$@" > "$UNINSTALL_TEST_LOG"; exit "${UNINSTALL_TEST_EXIT:-0}"')]:
            file=self.commands/name;file.write_text('#!/bin/sh\n'+body+'\n');file.chmod(0o755)

    def tearDown(self): self.temp.cleanup()

    def run_helper(self, mode, answer='yes', **env):
        return subprocess.run(['/bin/sh', str(self.script), mode],input=answer+'\n',text=True,capture_output=True,env={**self.env,**env})

    def test_cancel_never_touches_package_or_data(self):
        result=self.run_helper('--deb','n')
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertFalse(self.log.exists());self.assertTrue((self.data/'prompts.txt').exists())

    def test_removes_package_and_local_data_without_elevating_cleanup(self):
        for mode,manager,action in [('--rpm','dnf','remove'),('--deb','apt-get','purge')]:
            with self.subTest(mode=mode):
                self.data.mkdir(parents=True,exist_ok=True)
                (self.data/'prompts.txt').write_text('Prombee TXT 1\n测试',encoding='utf-8')
                result=self.run_helper(mode)
                self.assertEqual(result.returncode,0,result.stderr)
                self.assertEqual(self.log.read_text().splitlines(),[str(self.commands/manager),'-y',action,'prombee'])
                self.assertFalse(self.data.exists())
                self.assertFalse(list((self.folder/'tmp').glob('prombee-uninstall.*')))

    def test_failed_package_removal_keeps_data(self):
        result=self.run_helper('--rpm',UNINSTALL_TEST_EXIT='1')
        self.assertNotEqual(result.returncode,0)
        self.assertTrue((self.data/'prompts.txt').exists())
        self.assertFalse(list((self.folder/'tmp').glob('prombee-uninstall.*')))


if __name__ == '__main__': unittest.main()
