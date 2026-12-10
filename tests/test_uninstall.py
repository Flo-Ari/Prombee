"""Exercise uninstall helpers in disposable folders; never uninstall the real app."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


@unittest.skipIf(sys.platform == 'win32', 'POSIX uninstall helper')
class LinuxUninstallTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.folder = Path(self.temp.name) / '软件 Test'
        self.folder.mkdir()
        self.script = self.folder / 'Uninstall.sh'
        shutil.copy2(ROOT / 'build_tools/packaging/linux/uninstall.sh', self.script)
        self.data = self.folder / 'Prombee-data'
        self.data.mkdir()
        (self.data / 'prompts.txt').write_text('保留提示词', encoding='utf-8')

    def tearDown(self):
        self.temp.cleanup()

    def program(self, name):
        path = self.folder / name
        path.write_text('#!/bin/sh\nexit 0\n')
        path.chmod(0o755)
        return path

    def test_cancel_does_not_call_package_manager_or_remove_files(self):
        program = self.program('Prombee')
        commands = self.folder / 'commands'; commands.mkdir()
        log = self.folder / 'called'
        manager = commands / 'apt-get'
        manager.write_text('#!/bin/sh\ntouch "'+str(log)+'"\n');manager.chmod(0o755)
        result = subprocess.run(['/bin/sh',str(self.script),'--deb'],input='n\n',text=True,capture_output=True,
                                env={**os.environ,'PATH':str(commands)+os.pathsep+os.environ['PATH']})
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertFalse(log.exists());self.assertTrue(program.exists())
        self.assertTrue((self.data/'prompts.txt').exists())

    def test_rpm_and_deb_only_request_native_authorized_package_removal(self):
        commands = self.folder / 'commands'
        commands.mkdir()
        log = self.folder / 'command.log'
        for name, body in [('id', 'echo 1000'), ('dnf', 'exit 0'), ('apt-get', 'exit 0'),
                           ('pkexec', 'printf "%s\\n" "$@" > "$UNINSTALL_TEST_LOG"')]:
            path = commands / name
            path.write_text('#!/bin/sh\n' + body + '\n')
            path.chmod(0o755)
        env = {**os.environ, 'PATH': str(commands) + os.pathsep + os.environ['PATH'], 'UNINSTALL_TEST_LOG': str(log)}
        for mode, manager in [('--rpm', 'dnf'), ('--deb', 'apt-get')]:
            result = subprocess.run(['/bin/sh', str(self.script), mode], input='yes\n', env=env, text=True, capture_output=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(log.read_text().splitlines(), [str(commands / manager), '-y', 'remove', 'prombee'])
            self.assertTrue(self.data.is_dir())


if __name__ == '__main__':
    unittest.main()
