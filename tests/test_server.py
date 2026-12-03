import concurrent.futures
import json
from pathlib import Path
import sys
import tempfile
import unittest
from urllib.error import HTTPError
from urllib.request import Request,urlopen

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'backend'))
from prombee.server import start_server,valid


class WorkspaceTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.server=start_server(ROOT,self.temp.name)
        self.url=f'http://127.0.0.1:{self.server.server_port}'

    def tearDown(self):
        self.server.shutdown();self.server.server_close();self.temp.cleanup()

    def read(self):
        with urlopen(self.url+'/api/state') as r:return json.load(r)

    def put(self,payload,origin=None,url=None):
        request=Request((url or self.url)+'/api/state',data=json.dumps(payload).encode(),method='PUT',headers={'Content-Type':'application/json',**({'Origin':origin} if origin else {})})
        try:
            with urlopen(request) as r:return r.status,json.load(r)
        except HTTPError as e:
            code=e.code;e.close();return code,{}

    def test_migration_round_trip_and_revisions(self):
        before=self.read();self.assertGreater(len(before['state']['documents']),0)
        state=before['state'];state['size']=96
        state['documents'][0]['nodes'][0]['html']='汉字与 emoji 🐝'
        self.assertEqual(self.put(dict(state=state,baseRevision=0))[0],200)
        self.assertEqual(self.read()['state'],state)
        self.assertEqual(self.put(dict(state=state,baseRevision=0))[0],409)

    def test_two_servers_share_one_store_without_lost_updates(self):
        other=start_server(ROOT,self.temp.name)
        try:
            data=dict(state=self.read()['state'],baseRevision=0)
            with concurrent.futures.ThreadPoolExecutor() as pool:
                a=pool.submit(self.put,data)
                b=pool.submit(self.put,data,url=f'http://127.0.0.1:{other.server_port}')
                self.assertEqual(sorted([a.result()[0],b.result()[0]]),[200,409])
        finally:other.shutdown();other.server_close()

    def test_reject_cross_origin_and_malformed_state(self):
        state=self.read()['state']
        self.assertEqual(self.put(dict(state=state,baseRevision=0),origin='https://unrelated.example')[0],403)
        state['size']=999
        self.assertFalse(valid(state))
        self.assertEqual(self.put(dict(state=state,baseRevision=0))[0],400)

    def test_empty_round_is_persisted_and_exclusion_is_typed(self):
        state=self.read()['state']
        original=state['documents'][0]['nodes']
        original[0]['excluded']='yes'
        self.assertFalse(valid(state))
        original[0]['excluded']=True
        self.assertTrue(valid(state))
        state['documents'][0]['nodes']=[]
        self.assertEqual(self.put(dict(state=state,baseRevision=0))[0],200)
        self.assertEqual(self.read()['state']['documents'][0]['nodes'],[])

    def test_template_round_trip_and_validation(self):
        state=self.read()['state']
        state['template']={'id':'template','name':'模板','nodes':[{'id':'t1','kind':'heading','level':2,'html':'新层级'}]}
        self.assertEqual(self.put(dict(state=state,baseRevision=0))[0],200)
        self.assertEqual(self.read()['state']['template'],state['template'])
        state['template']['nodes'][0]['level']=7
        self.assertFalse(valid(state))
        state['template']='invalid'
        self.assertFalse(valid(state))

    def test_common_prompts_round_trip_and_validation(self):
        package=self.read();state=package['state']
        state['common']={'id':'common','name':'常用提示词','nodes':[{'id':'c1','kind':'heading','level':1,'html':'常用'}]}
        self.assertEqual(self.put(dict(state=state,baseRevision=0,commonRevision=package['commonRevision']))[0],200)
        self.assertEqual(self.read()['state']['common'],state['common'])
        state['common']['nodes'][0]['html']=None
        self.assertFalse(valid(state))
        state['common']=[]
        self.assertFalse(valid(state))

    def test_last_round_can_be_deleted_and_empty_set_reopened(self):
        state=self.read()['state']
        state['documents']=[];state['current']=None
        self.assertTrue(valid(state))
        self.assertEqual(self.put(dict(state=state,baseRevision=0))[0],200)
        self.assertEqual(self.read()['state'],state)

    def test_private_files_not_served(self):
        for path in ['/seed.json','/data/workspace.json','/../backend/prombee/__main__.py','/%2e%2e/seed.json']:
            with self.assertRaises(HTTPError) as failure:urlopen(self.url+path)
            self.assertEqual(failure.exception.code,404)
            failure.exception.close()

    def test_script_mime_types_ignore_windows_registry(self):
        import mimetypes
        from unittest.mock import patch
        with patch.object(mimetypes, 'guess_type', return_value=('text/plain',None)):
            for path in ['/assets/' + f.name for f in (ROOT/'frontend/dist/assets').glob('*.js')]:
                with urlopen(self.url+path) as response:
                    self.assertEqual(response.headers.get_content_type(),'text/javascript')


    def test_native_picker_returns_path_or_cancel_and_rejects_invalid_kind(self):
        calls=[]
        self.server.pick_path=lambda kind,initial:(calls.append((kind,initial)) or ('/chosen' if kind=='folder' else None))
        for kind,expected in [('folder','/chosen'),('file',None)]:
            request=Request(self.url+'/api/picker',data=json.dumps({'kind':kind,'initial':'/initial'}).encode(),method='POST',headers={'Content-Type':'application/json'})
            with urlopen(request) as response:self.assertEqual(json.load(response),{'path':expected})
        self.assertEqual(calls,[('folder','/initial'),('file','/initial')])
        request=Request(self.url+'/api/picker',data=b'{"kind":"invalid"}',method='POST',headers={'Content-Type':'application/json'})
        with self.assertRaises(HTTPError) as error:urlopen(request)
        self.assertEqual(error.exception.code,400);error.exception.close()

    def test_attachment_upload_and_range_are_same_origin_and_registered_only(self):
        request=Request(self.url+'/api/attachments/upload?name=fixture.txt',data=b'abcdef',headers={'Content-Type':'application/octet-stream'},method='POST')
        with urlopen(request) as r:asset=json.load(r)
        with urlopen(Request(self.url+'/api/attachments/'+asset['id'],headers={'Range':'bytes=1-3'})) as r:
            self.assertEqual(r.status,206);self.assertEqual(r.read(),b'bcd');self.assertEqual(r.headers['Content-Range'],'bytes 1-3/6')
        with self.assertRaises(HTTPError):urlopen(self.url+'/api/attachments/not-registered')
        request=Request(self.url+'/api/attachments/upload?name=x',data=b'x',headers={'Origin':'https://foreign.example'},method='POST')
        with self.assertRaises(HTTPError):urlopen(request)

    def test_reset_clears_device_settings_and_registry_but_preserves_prompt_and_assets(self):
        before=self.read();prompt=Path(before['set']['path']);raw=prompt.read_bytes()
        request=Request(self.url+'/api/display',data=b'{"width":1440}',headers={'Content-Type':'application/json'},method='POST')
        with urlopen(request) as r:self.assertEqual(json.load(r)['width'],1440)
        request=Request(self.url+'/api/reset',data=b'{"confirm":true}',headers={'Content-Type':'application/json'},method='POST')
        with urlopen(request) as r:self.assertTrue(json.load(r)['ok'])
        self.assertEqual(prompt.read_bytes(),raw)
        with urlopen(self.url+'/api/library') as r:self.assertEqual(json.load(r)['sets'],[])
        with urlopen(self.url+'/api/display') as r:self.assertEqual(json.load(r)['width'],1120)

    def test_temporary_text_survives_set_reload_but_not_restart_and_can_save_as(self):
        body=('temporary private body\n'*21).encode()
        req=Request(self.url+'/api/attachments/upload?name=粘贴内容.txt&temporary=1'.replace('粘贴内容','pasted'),data=body,method='POST')
        with urlopen(req) as response:asset=json.load(response)
        self.assertTrue(asset['temporary']);package=self.read();state=package['state'];state['documents'][0]['attachments']=[asset]
        self.assertEqual(self.put({'state':state,'baseRevision':package['revision'],'setId':package['set']['id']})[0],200)
        current=self.read();self.assertEqual(current['state']['documents'][0]['attachments'],[asset])
        saved=Path(package['set']['path']).read_text()
        self.assertNotIn('temporary private body',saved);self.assertNotIn(asset['path'],saved)
        destination=Path(self.temp.name)/'saved-as.txt';choices=[]
        def picker(kind,name):choices.append((kind,name));return str(destination)
        self.server.pick_path=picker
        req=Request(self.url+'/api/attachments',data=json.dumps({'action':'saveAs','id':asset['id']}).encode(),method='POST')
        with urlopen(req) as response:self.assertEqual(Path(json.load(response)['path']).resolve(),destination.resolve())
        self.assertEqual(choices,[('saveAttachment',asset['name'])]);self.assertEqual(destination.read_bytes(),body)
        other=start_server(ROOT,self.temp.name)
        try:
            with urlopen(f'http://127.0.0.1:{other.server_port}/api/state') as response:reopened=json.load(response)
            self.assertEqual(reopened['state']['documents'][0]['attachments'],[])
        finally:other.shutdown();other.server_close()

if __name__=='__main__':unittest.main()
