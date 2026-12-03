"""Exercise the mobile transport against isolated data, including restart and auth."""
import http.cookiejar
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
