"""Check Apple staging and shared iOS APIs on Linux without pretending to run UIKit."""
import importlib.util
import json
from pathlib import Path, PurePosixPath
import sys
import tempfile
import tomllib
import unittest
from unittest.mock import Mock, patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from prombee.adapters.ios.host import IOSHost
from prombee.adapters.macos.targets import MacTargets
ROOT=Path(__file__).resolve().parents[1]


class ApplePackagingTests(unittest.TestCase):
    def test_ios_stage_includes_built_editor_backend_and_no_user_data(self):
        spec=importlib.util.spec_from_file_location('ios_build',ROOT/'build_tools/ios/build.py');module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        with tempfile.TemporaryDirectory() as folder:
            stage=module.stage(Path(folder))
            config=tomllib.loads((stage/'pyproject.toml').read_text(encoding='utf-8'))
            self.assertIn('toga-iOS==0.6.0',config['tool']['briefcase']['app']['prombee_mobile']['iOS']['requires'])
            self.assertTrue((stage/'src/prombee_mobile/frontend/dist/index.html').is_file())
            self.assertTrue((stage/'src/prombee/services/library.py').is_file())
            compile((stage/'src/prombee_mobile/__main__.py').read_text(encoding='utf-8'),'ios entry','exec')
            self.assertFalse((stage/'data').exists())
            self.assertFalse(any(stage.rglob('*.lock')))
    def test_ios_host_reuses_shared_workspace_and_native_copy_without_desktop_features(self):
        from urllib.request import build_opener,HTTPCookieProcessor,Request
        import http.cookiejar
        with tempfile.TemporaryDirectory() as data:
            native=Mock();native.applications.return_value='[]'
            host=IOSHost(ROOT,data,native)
            try:
                client=build_opener(HTTPCookieProcessor(http.cookiejar.CookieJar()));client.open(host.url()).close()
                origin=host.url().split('/?')[0]
                with client.open(origin+'/api/state') as response:state=json.load(response)
                self.assertTrue(state['set']['temporary']);self.assertIn('platform=ios',host.url())
                request=Request(origin+'/api/native',data=json.dumps({'action':'copy','text':'提示词','files':[]}).encode(),headers={'Content-Type':'application/json'})
                with client.open(request) as response:self.assertTrue(json.load(response)['ok'])
                native.copy.assert_called_once_with('提示词','[]')
            finally:host.close()
    def test_mac_web_targets_use_safe_open_argument_lists(self):
        with patch('subprocess.run') as execute:
            execute.return_value.returncode=0;MacTargets().activate({'kind':'url','url':'https://example.com/a?q=1'})
            self.assertEqual(execute.call_args.args[0],['/usr/bin/open','https://example.com/a?q=1'])
            with self.assertRaises(ValueError):MacTargets().activate({'kind':'url','url':'file:///etc/passwd'})

    def test_mac_data_location_is_chosen_once_and_reused_without_mutating_app_bundle(self):
        from prombee.adapters.macos.data_location import resolve_mac_data
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);selected=root/'chosen';settings=root/'settings'
            choose=Mock(return_value=selected)
            self.assertEqual(resolve_mac_data(choose=choose,settings=settings),selected.resolve())
            choose.assert_called_once()
            again=Mock(side_effect=AssertionError('should not ask again'))
            self.assertEqual(resolve_mac_data(choose=again,settings=settings),selected.resolve())
            self.assertTrue((settings/'data-location.json').is_file())
    def test_mac_data_choice_can_be_cancelled_without_creating_data(self):
        from prombee.adapters.macos.data_location import resolve_mac_data
        with tempfile.TemporaryDirectory() as folder:
            settings=Path(folder)/'settings'
            self.assertIsNone(resolve_mac_data(choose=lambda:None,settings=settings))
            self.assertFalse(settings.exists())

    def test_mac_clipboard_keeps_text_on_each_file_representation(self):
        from types import SimpleNamespace
        from prombee.adapters.macos.clipboard import clipboard_text
        class Item:
            @classmethod
            def alloc(cls):return cls()
            def init(self):self.values={};return self
            def setString_forType_(self,value,kind):self.values[kind]=value
        class Board:
            def clearContents(self):self.items=[]
            def writeObjects_(self,items):self.items=items;return True
        board=Board()
        native=SimpleNamespace(NSPasteboard=SimpleNamespace(generalPasteboard=lambda:board),NSPasteboardItem=Item,
                               NSPasteboardTypeString='text',NSPasteboardTypeFileURL='file')
        foundation=SimpleNamespace(NSURL=SimpleNamespace(fileURLWithPath_=lambda path:SimpleNamespace(absoluteString=lambda:PurePosixPath(path).as_uri())))
        with patch.dict(sys.modules,{'AppKit':native,'Foundation':foundation}):
            clipboard_text('提示词原文',['/tmp/a.png','/tmp/含空格 文档.pdf'])
            self.assertEqual([item.values['text'] for item in board.items],['提示词原文','提示词原文'])
            self.assertTrue(all(item.values['file'].startswith('file:///tmp/') for item in board.items))
            clipboard_text('只有文字',[]);self.assertEqual(board.items[0].values,{'text':'只有文字'})

    def test_ios_native_calls_use_the_apps_event_loop_and_propagate_ui_errors(self):
        import asyncio
        import threading
        from types import SimpleNamespace
        class Object:
            @classmethod
            def alloc(cls):return cls()
            def init(self):return self
        objc=SimpleNamespace(ObjCClass=lambda name:Object,ObjCInstance=object,objc_method=lambda f:f,ns_from_py=lambda x:x)
        spec=importlib.util.spec_from_file_location('ios_native_test',ROOT/'backend/prombee/adapters/ios/native.py')
        module=importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules,{'rubicon':SimpleNamespace(),'rubicon.objc':objc}):spec.loader.exec_module(module)
        loop=asyncio.new_event_loop();ready=threading.Event()
        def run():asyncio.set_event_loop(loop);ready.set();loop.run_forever()
        thread=threading.Thread(target=run);thread.start();ready.wait()
        try:
            with patch('asyncio.get_event_loop',side_effect=AssertionError('default loop must not be used')):
                native=module.IOSNative(SimpleNamespace(loop=loop),'/tmp')
            self.assertIs(native.loop,loop)
            self.assertEqual(native.ui(threading.get_ident),thread.ident)
            def fail():raise ValueError('native failure')
            with self.assertRaisesRegex(ValueError,'native failure'):native.ui(fail)
        finally:loop.call_soon_threadsafe(loop.stop);thread.join(timeout=2);loop.close()

    def test_ios_export_uses_xcode_and_never_reuses_a_stale_ipa(self):
        import plistlib
        import zipfile
        spec=importlib.util.spec_from_file_location('ios_export_build',ROOT/'build_tools/ios/build.py');module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);project=root/'Prombee.xcodeproj';project.mkdir()
            config=root/'ExportOptions.plist';config.write_bytes(plistlib.dumps({'method':'release-testing','teamID':'EXAMPLE123'}))
            destination=root/'dist/new.ipa';calls=[]
            version=json.loads((ROOT/'frontend/package.json').read_text(encoding='utf-8'))['version']
            generated_version=[version]
            def run(command,**kwargs):
                calls.append(command)
                if '-exportArchive' not in command:return
                out=Path(command[command.index('-exportPath')+1]);out.mkdir()
                with zipfile.ZipFile(out/'Prombee.ipa','w') as package:
                    package.writestr('Payload/Prombee.app/Info.plist',plistlib.dumps({'CFBundleShortVersionString':generated_version[0],'CFBundleIdentifier':'io.prombee.prombee-mobile'}))
                    package.writestr('Payload/Prombee.app/_CodeSignature/CodeResources',b'fake signature resources for isolated test')
            module.export_ipa(project,config,destination,version,run=run)
            self.assertTrue(destination.is_file());self.assertIn('archive',calls[0]);self.assertIn('-exportArchive',calls[1])
            self.assertFalse(any('briefcase' in item for command in calls for item in command))
            previous=destination.read_bytes();generated_version[0]='0.0.0'
            with self.assertRaisesRegex(ValueError,'不匹配'):module.export_ipa(project,config,destination,version,run=run)
            self.assertEqual(destination.read_bytes(),previous)
            self.assertFalse(list(root.glob('prombee-ios-export-*')))
