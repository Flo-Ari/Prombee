"""Exercise the mobile transport against isolated data, including restart and auth."""
import http.cookiejar
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from urllib.request import build_opener, HTTPCookieProcessor, Request, urlopen
from urllib.error import HTTPError
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from prombee.adapters.android.host import AndroidHost
ROOT=Path(__file__).resolve().parents[1]

class AndroidHostTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.host=AndroidHost(ROOT,self.temp.name)
        self.client=build_opener(HTTPCookieProcessor(http.cookiejar.CookieJar()))
        self.client.open(self.host.url()).close()
        self.origin=self.host.url().split('/?')[0]
    def tearDown(self):
        self.host.close();self.temp.cleanup()
    def call(self,path,body=None):
        req=Request(self.origin+path,data=json.dumps(body).encode() if body is not None else None,headers={'Content-Type':'application/json'})
        with self.client.open(req) as result: return json.load(result)
    def test_api_requires_native_session_and_rejects_cross_origin(self):
        with self.assertRaises(HTTPError) as error:urlopen(self.origin+'/api/state')
        self.assertEqual(error.exception.code,403)
        with self.assertRaises(HTTPError) as error:self.client.open(Request(self.origin+'/api/state',headers={'Origin':'https://foreign.example'}))
        self.assertEqual(error.exception.code,403)
        with self.assertRaises(HTTPError):self.call('/api/../../data/library.json')
        with self.assertRaises(HTTPError):self.call('/api/floating',{'enabled':True})
        with self.assertRaises(HTTPError):self.call('/api/shortcuts',{'bindings':{}})
    def test_round_and_copy_receipts_survive_mobile_restart(self):
        package=self.call('/api/state')
        self.assertTrue(package['set']['temporary'])
        self.assertEqual(package['set']['name'],'临时词集1')
        state=package['state'];state['documents'][0]['nodes'][1]['html']='离线编辑'
        state['documents'][0]['copied']=True
        self.call('/api/state',{'state':state,'baseRevision':package['revision'],'baseFingerprint':package['fingerprint'],'setId':package['set']['id']})
        self.host.close();self.host=AndroidHost(ROOT,self.temp.name)
        self.origin=self.host.url().split('/?')[0];self.client.open(self.host.url()).close()
        saved=self.call('/api/state')
        self.assertEqual(saved['state']['documents'][0]['nodes'][1]['html'],'离线编辑')
        self.assertTrue(saved['state']['documents'][0]['copied'])
        self.assertEqual(saved['set']['id'],package['set']['id'])
    def test_streaming_upload_and_video_range(self):
        data=b'123456789'
        with self.client.open(Request(self.origin+'/api/attachments/upload?name=movie.mp4',data=data,method='POST')) as result:entry=json.load(result)
        with self.client.open(Request(self.origin+'/api/attachments/'+entry['id'],headers={'Range':'bytes=2-5'})) as result:
            self.assertEqual(result.status,206);self.assertEqual(result.read(),b'3456')
        self.assertEqual(self.call('/api/update')['canInstall'],False)
        self.assertFalse(self.call('/api/dev')['enabled'])

    def test_lost_save_response_is_replayed_but_external_edit_still_conflicts(self):
        package = self.call('/api/state')
        state = package['state']
        state['documents'][0]['nodes'][1]['html'] = '<strong>edit<br><em>nested</em></strong>'
        payload = {'state': state, 'baseRevision': package['revision'],
                   'baseFingerprint': package['fingerprint'], 'setId': package['set']['id'],
                   'commonRevision': package['commonRevision'], 'writeId': 'write-from-editor'}
        saved = self.call('/api/state', payload)
        self.assertEqual(self.call('/api/state', payload), saved)
        self.assertEqual(self.call('/api/state')['state']['documents'][0]['nodes'][1]['html'],
                         '<strong>edit<br><em>nested</em></strong>')
        path = Path(package['set']['path'])
        original = path.read_text()
        self.assertIn('| **edit**\n| ***nested***', original)
        modified = original.replace('| **edit**', '| external')
        path.write_text(modified)
        with self.assertRaises(HTTPError) as error:
            self.call('/api/state', payload)
        self.assertEqual(error.exception.code, 409)
        self.assertEqual(path.read_text(), modified)

    def test_failed_native_recovery_export_leaves_active_set_and_can_retry(self):
        package = self.call('/api/state')
        source = package['set']['id']
        state = package['state']
        state['documents'][0]['nodes'][1]['html'] = 'Unsaved draft'
        def publish(_):
            raise PermissionError('Android document permission revoked')
        self.host.services.publish_file = publish
        rejected = Path(self.temp.name) / 'rejected.txt'
        with self.assertRaises(HTTPError) as error:
            self.call('/api/library', {'action': 'recoverSet', 'id': source,
                                        'path': str(rejected), 'state': state})
        self.assertEqual(error.exception.code, 400)
        self.assertFalse(rejected.exists())
        self.assertEqual(self.call('/api/library')['active'], source)
        # The failed native export must never run on a later ordinary save.
        result = self.call('/api/state', {'state': state, 'baseRevision': package['revision'],
                                         'baseFingerprint': package['fingerprint'], 'setId': source,
                                         'commonRevision': package['commonRevision']})
        self.assertEqual(result['revision'], package['revision'] + 1)
        exported = []
        self.host.services.publish_file = lambda path: exported.append(path.read_text())
        recovered = self.call('/api/library', {'action': 'recoverSet', 'id': source,
                            'path': str(Path(self.temp.name) / 'recovered.txt'), 'state': state})
        self.assertNotEqual(recovered['active'], source)
        self.assertIn('| Unsaved draft', exported[0])

    def test_copy_and_share_resolve_only_registered_attachments(self):
        from unittest.mock import Mock
        self.host.native = Mock()
        self.host.native.shareAttachments.return_value = ''
        asset = self.host.services.attachments.add('截图.png', io.BytesIO(b'image'), 5)
        self.assertTrue(self.host.copy('提示词原文', json.dumps([])))
        self.host.native.copy.assert_called_once_with('提示词原文', '[]')
        self.host.native.copy.reset_mock()
        self.assertTrue(self.host.copy('', json.dumps([asset['id']])))
        self.host.native.copy.assert_called_once_with('', json.dumps([asset['path']]))
        payload = {'action': 'shareAttachments', 'files': [asset['id'], asset['id']]}
        self.assertEqual(self.call('/api/native', payload), {'ok': True})
        self.host.native.shareAttachments.assert_called_once_with(json.dumps([asset['path']]))
        with self.assertRaises(HTTPError) as error:
            self.call('/api/native', dict(payload, files=[asset['path']]))
        self.assertEqual(error.exception.code, 400)
        self.host.native.shareAttachments.assert_called_once()


class NativeTargets:
    def __init__(self):
        self.entries = [
            {'kind':'application','id':'android:com.tencent.mm','name':'微信','identity':'com.tencent.mm'},
            {'kind':'application','id':'android:example.codex','name':'CODEX','identity':'example.codex'},
        ]
        self.launched = []
        self.error = ''
    def applications(self): return json.dumps(self.entries)
    def launchPackage(self, package): self.launched.append(package); return self.error
    def openUrl(self, url): self.launched.append(url); return self.error
    def flushExports(self): pass


class AndroidJumpTests(unittest.TestCase):
    tearDown = AndroidHostTests.tearDown
    call = AndroidHostTests.call

    def setUp(self):
        AndroidHostTests.setUp(self)
        from prombee.adapters.android.targets import AndroidTargets
        self.native = NativeTargets()
        self.host.services.other.targets = AndroidTargets(self.native)

    def test_launcher_query_is_visible_without_reading_all_packages(self):
        import xml.etree.ElementTree as ET
        manifest=ET.parse(ROOT/'build_tools/android/app/src/main/AndroidManifest.xml').getroot()
        name='{http://schemas.android.com/apk/res/android}name'
        queries=manifest.findall('./queries/intent')
        self.assertTrue(any(q.find('action').get(name)=='android.intent.action.MAIN'
                            and q.find('category') is not None
                            and q.find('category').get(name)=='android.intent.category.LAUNCHER' for q in queries))
        self.assertNotIn('android.permission.QUERY_ALL_PACKAGES',[p.get(name) for p in manifest.findall('uses-permission')])

    def test_native_catalog_persist_selection_and_jump_after_restart(self):
        catalog=self.call('/api/other')
        self.assertEqual([a['name'] for a in catalog['applications']],['微信','CODEX'])
        self.assertEqual(catalog['windows'],[])
        selected=catalog['applications'][0]
        self.call('/api/other',{'action':'save','enabled':True,'target':selected})
        self.assertEqual(self.call('/api/other',{'action':'jump'}),{'jumped':True})
        self.assertEqual(self.native.launched,['com.tencent.mm'])
        self.host.close();self.host=AndroidHost(ROOT,self.temp.name,self.native)
        self.origin=self.host.url().split('/?')[0];self.client.open(self.host.url()).close()
        self.assertEqual(self.call('/api/other?preferences=1')['target'],selected)
        self.call('/api/other',{'action':'jump'})
        self.assertEqual(self.native.launched,['com.tencent.mm','com.tencent.mm'])
        self.call('/api/other',{'action':'save','enabled':False,'target':selected})
        self.assertEqual(self.call('/api/other',{'action':'jump'}),{'jumped':False})

    def test_missing_app_and_launch_failure_are_not_reported_as_success(self):
        self.call('/api/other',{'action':'save','enabled':True,'target':self.native.entries[0]})
        self.native.error='系统不允许打开目标应用'
        with self.assertRaises(HTTPError) as error:self.call('/api/other',{'action':'jump'})
        self.assertEqual(error.exception.code,400)
        self.native.entries=[]
        with self.assertRaises(HTTPError):self.call('/api/other',{'action':'jump'})

    def test_web_target_uses_native_browser_and_rejects_unsafe_scheme(self):
        url='https://example.com/codex'
        self.call('/api/other',{'action':'save','enabled':True,'target':{'kind':'url','url':url}})
        self.assertEqual(self.call('/api/other',{'action':'jump'}),{'jumped':True})
        self.assertEqual(self.native.launched,[url])
        with self.assertRaises(HTTPError):self.call('/api/other',{'action':'save','enabled':True,'target':{'kind':'url','url':'intent://anything'}})
