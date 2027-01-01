"""Release staging is exercised without any GitHub requests or real installers."""
import hashlib
import importlib.util
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]

class ReleaseArtifactsTests(unittest.TestCase):
    def test_only_installation_packages_are_uploaded_and_hashed(self):
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary);(root/'dist/windows').mkdir(parents=True)
            (root/'Cargo.toml').write_text('[workspace.package]\nversion = "2.0.0"\n')
            names=['Prombee-2.0.0-Linux-Debian-all.deb','Prombee-2.0.0-Linux-RedHat-noarch.rpm','Prombee-2.0.0-Windows-x64-Setup.exe']
            names.extend(['Prombee-2.0.0-Android.apk','Prombee-2.0.0-macOS-arm64-Installer.dmg','Prombee-2.0.0-macOS-x86_64-Installer.dmg'])
            for name in names:
                destination=root/('dist/windows' if name.endswith('.exe') else 'dist')/name
                destination.write_bytes(b'tested installer payload'+b'0'*1000000)
            # An internal EXE or an old standalone build must never become a public download.
            for name in ['dist/Prombee','dist/windows/Prombee.exe']:
                (root/name).write_bytes(b'not a downloadable artifact')
            spec=importlib.util.spec_from_file_location('prombee_release_test',ROOT/'build_tools/publish_release.py')
            module=importlib.util.module_from_spec(spec)
            with patch.object(sys,'path',[str(ROOT/'build_tools'),*sys.path]):spec.loader.exec_module(module)
            notes=root/'notes.txt';notes.write_text('Local staging test')
            args=['publish_release.py','--commit','a'*40,'--notes-file',str(notes)]
            with (patch.object(module,'ROOT',root), patch.object(sys,'argv',args),
                  patch.object(module.subprocess,'run') as execute,
                  patch.object(module,'audit'), patch.object(module,'check_baseline'),
                  patch.object(module,'verify_public') as verify,
                  patch.object(module,'prune_releases') as prune):
                with self.assertRaises(SystemExit), patch.object(sys,'stderr'):
                    module.main()
                execute.assert_not_called()
                args.extend(['--android-artifact',str(root/'dist'/names[3])])
                for name in names[4:]:
                    args.extend(['--macos-artifact',str(root/'dist'/name)])
                verify.side_effect=RuntimeError('public digest differs')
                with self.assertRaisesRegex(RuntimeError,'public digest'):
                    module.main()
                prune.assert_not_called()
                verify.side_effect=None
                module.main()
                prune.assert_called_once()
            folder=root/'dist/release-2.0.0'
            manifest=folder/'Prombee-2.0.0-SHA256.txt'
            self.assertEqual({p.name for p in folder.iterdir()},set(names+[manifest.name]))
            for line in manifest.read_text().splitlines():
                digest,name=line.split('  ');self.assertIn(name,names)
                self.assertEqual(digest,hashlib.sha256((folder/name).read_bytes()).hexdigest())
            upload=next(call.args[0] for call in execute.call_args_list if call.args[0][1:3]==['release','upload'])
            self.assertEqual({Path(arg).name for arg in upload if arg.startswith(str(folder))},set(names+[manifest.name]))
