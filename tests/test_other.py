import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'backend'))
from prombee.services.other import OtherSettings, DeviceTargets, clean_environment

class Targets:
    def __init__(self):self.activations=[]
    def catalog(self):return {'windows':[{'kind':'window','id':'win:1','pid':42,'identity':'browser','name':'Existing page'}], 'applications':[{'kind':'application','id':'app:known','name':'Known application','identity':'known'}]}
    def activate(self,target):self.activations.append(target)

class OtherTests(unittest.TestCase):
    def setUp(self):self.temp=tempfile.TemporaryDirectory();self.path=Path(self.temp.name);self.targets=Targets();self.store=OtherSettings(self.path,self.targets)
    def tearDown(self):self.temp.cleanup()
    def test_disabled_does_not_activate_and_setting_survives_restart_without_changing_prompts(self):
        prompt=self.path/'prompt.txt';prompt.write_text('提示词',encoding='utf-8')
        self.assertEqual(self.store.jump(),{'jumped':False})
        self.store.save({'enabled':True,'target':{'kind':'window','id':'win:1','name':'forged'}})
        self.assertEqual(self.store.load()['target']['name'],'Existing page')
        self.assertEqual(OtherSettings(self.path,self.targets).jump(),{'jumped':True})
        self.assertEqual(self.targets.activations[0]['id'],'win:1');self.assertEqual(prompt.read_text(encoding='utf-8'),'提示词')
        self.store.save({'enabled':False,'target':self.store.load()['target']});self.store.jump();self.assertEqual(len(self.targets.activations),1)
    def test_only_registered_apps_or_http_pages_can_be_saved(self):
        for target in [{'kind':'application','id':'/tmp/command'},{'kind':'url','url':'file:///tmp/command'},{'kind':'url','url':'javascript:alert(1)'}]:
            with self.assertRaises(ValueError):self.store.save({'enabled':True,'target':target})
        self.store.save({'enabled':True,'target':{'kind':'url','url':'https://example.com/a'}})
        self.assertEqual(self.store.load()['target']['url'],'https://example.com/a')
    def test_missing_target_and_activation_failure_do_not_discard_preferences(self):
        self.assertTrue(self.store.load()['enabled'])
        self.store.save({'enabled':True,'target':None})
        self.assertEqual(self.store.jump(),{'jumped':False})
        self.store.save({'enabled':True,'target':{'kind':'application','id':'app:known'}})
        original=self.store.path.read_bytes()
        with patch.object(self.targets,'activate',side_effect=OSError('closed')):
            with self.assertRaisesRegex(ValueError,'跳转失败'):self.store.jump()
        self.assertEqual(self.store.path.read_bytes(),original)
    def test_x11_parser_uses_metadata_and_skips_own_process(self):
        targets=DeviceTargets()
        raw='_NET_WM_NAME(UTF8_STRING) = "Browser — Page"\nWM_NAME(STRING) = "Fallback"\nWM_CLASS(STRING) = "browser", "Browser"\n_NET_WM_PID(CARDINAL) = 12345\n_NET_WM_WINDOW_TYPE(ATOM) = _NET_WM_WINDOW_TYPE_NORMAL\n'
        with patch.object(targets,'run_xprop',return_value=raw),patch('os.getpid',return_value=1):
            window=targets.linux_window('0x123')
        self.assertEqual(window['name'],'Browser — Page');self.assertEqual(window['pid'],12345)
        with patch.object(targets,'run_xprop',return_value=raw),patch('os.getpid',return_value=12345):self.assertIsNone(targets.linux_window('0x123'))

    @unittest.skipUnless(sys.platform=='win32','Native Windows window catalog')
    def test_windows_native_catalog_uses_real_handles(self):
        targets=DeviceTargets()
        for window in targets.windows_native():
            self.assertTrue(window['id'].startswith('win:'))
            self.assertTrue(window['name'])
        for app in targets.applications():self.assertTrue(app['id'].startswith('app:'))

    def test_external_app_environment_does_not_inherit_frozen_libraries(self):
        with patch.dict(os.environ,{'LD_LIBRARY_PATH':'/bundle','LD_LIBRARY_PATH_ORIG':'/system/lib','WEBKIT_EXEC_PATH':'/bundle/webkit'}):
            cleaned=clean_environment()
            self.assertEqual(cleaned['LD_LIBRARY_PATH'],'/system/lib')
            self.assertNotIn('WEBKIT_EXEC_PATH',cleaned)
            self.assertEqual(os.environ['LD_LIBRARY_PATH'],'/bundle')

    def test_markdown_switch_persists_independently_of_unavailable_jump_destination(self):
        self.store.save({'enabled':True,'target':{'kind':'window','id':'win:1'}})
        with patch.object(self.targets,'catalog',side_effect=RuntimeError('closed')):
            saved=self.store.markdown(False)
        self.assertTrue(saved['enabled']);self.assertEqual(saved['target']['id'],'win:1')
        self.assertFalse(OtherSettings(self.path,self.targets).load()['recognizeMarkdown'])
        with self.assertRaises(ValueError):self.store.markdown('false')

    def test_pair_input_preference_preserves_jump_and_markdown_settings(self):
        self.store.markdown(False)
        self.store.editing('pairDelimiters',False)
        prefs=OtherSettings(self.path,self.targets).load()
        self.assertFalse(prefs['pairDelimiters']);self.assertFalse(prefs['recognizeMarkdown'])
        self.store.save({'enabled':False,'target':None})
        self.assertFalse(self.store.load()['pairDelimiters'])

    def test_auto_sort_and_target_agent_are_device_preferences_and_survive_other_changes(self):
        self.assertFalse(self.store.load()['autoSort'])
        self.assertTrue(self.store.load()['collapseEmptyHeadings'])
        self.store.editing('collapseEmptyHeadings',False)
        self.store.editing('autoSort',False);self.store.agent('hermes')
        self.store.save({'enabled':False,'target':None})
        restored=OtherSettings(self.path,self.targets).load()
        self.assertFalse(restored['collapseEmptyHeadings'])
        self.assertFalse(restored['autoSort']);self.assertEqual(restored['targetAgent'],'hermes')
        with self.assertRaises(ValueError):self.store.agent('arbitrary')


class AtRoleTests(unittest.TestCase):
    def test_roles_are_shared_preferences_and_mutations_preserve_other_settings(self):
        from prombee.services.other import OtherSettings

        with tempfile.TemporaryDirectory() as folder:
            settings = OtherSettings(folder)
            self.assertEqual(settings.load()['roles'], [])
            settings.theme('dark')
            settings.edit_role('add', ' 编审 ')
            settings.edit_role('add', 'Designer')
            with self.assertRaisesRegex(ValueError, '已存在'):
                settings.edit_role('add', 'designer')
            settings.edit_role('rename', 'Designer', '设计师')
            self.assertEqual(OtherSettings(folder).load()['roles'], ['编审', '设计师'])
            settings.edit_role('delete', '编审')
            self.assertEqual(settings.load()['roles'], ['设计师'])
            self.assertEqual(settings.load()['theme'], 'dark')
