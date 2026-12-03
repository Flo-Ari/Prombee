"""Shared common data migration, cross-set persistence and concurrent editing."""
import copy
from pathlib import Path
import sys
import tempfile
import unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from prombee.services.common import CommonPrompts
from prombee.services.application import ApplicationServices
from prombee.services.library import ConflictError, decode_workspace
ROOT=Path(__file__).resolve().parents[1]

def collection(text='原有内容'):
    return {'id':'common','name':'常用','defaultsVersion':2,'nodes':[{'id':'n','kind':'item','html':text,'level':1}]}

class CommonTests(unittest.TestCase):
    def test_migration_is_lossless_once_and_keeps_defaults_deletions(self):
        with tempfile.TemporaryDirectory() as folder:
            store=CommonPrompts(folder); legacy=collection(); legacy['attachments']=[{'id':'asset','name':'文档.pdf'}]
            original=copy.deepcopy(legacy)
            store.migrate([('a',legacy),('b',legacy)])
            shared,rev=store.load()
            self.assertEqual(len(shared['nodes']),1)
            self.assertEqual(shared['attachments'],legacy['attachments'])
            self.assertEqual(legacy,original)
            shared['nodes']=[];store.save(shared,rev)
            store.migrate([('a',legacy)])
            reopened,_=CommonPrompts(folder).load()
            self.assertEqual(reopened['nodes'],[])
            self.assertEqual(reopened['defaultsVersion'],2)
            self.assertTrue((Path(folder)/'提示峰常用词集.txt').exists())

    def test_stale_common_revision_cannot_overwrite_other_window(self):
        with tempfile.TemporaryDirectory() as folder:
            store=CommonPrompts(folder);store.migrate([]);_,revision=store.load()
            first=collection('first');store.save(first,revision)
            with self.assertRaises(ConflictError):store.save(collection('second'),revision)
            self.assertEqual(store.load()[0],first)

    def test_application_common_shared_between_sets_and_restart(self):
        with tempfile.TemporaryDirectory() as folder:
            app=ApplicationServices(ROOT,Path(folder),dev=True)
            try:
                package=app.read('state',{});package['state']['common']=collection()
                app.write('state',{'state':package['state'],'setId':package['set']['id'],'baseRevision':package['revision'],'baseFingerprint':package['fingerprint'],'commonRevision':package['commonRevision']})
                source=decode_workspace(Path(package['set']['path']).read_text(),{})
                self.assertNotIn('common',source['state'])
                app.write('library',{'action':'createTemporarySet'})
                self.assertEqual(app.read('state',{})['state']['common'],collection())
            finally: app.close()
            app=ApplicationServices(ROOT,Path(folder),dev=True)
            try:self.assertEqual(app.read('state',{})['state']['common'],collection())
            finally:app.close()

    def test_temporary_common_attachment_survives_switch_but_not_exit(self):
        import io
        with tempfile.TemporaryDirectory() as folder:
            app=ApplicationServices(ROOT,Path(folder),dev=True)
            try:
                entry=app.attachments.add('临时.txt',io.BytesIO(b'abc'),3,temporary=True)
                package=app.read('state',{});package['state']['common']=collection()
                package['state']['common']['attachments']=[entry]
                app.write('state',{'state':package['state'],'setId':package['set']['id'],'baseRevision':package['revision'],'commonRevision':package['commonRevision']})
                app.write('library',{'action':'createTemporarySet'})
                self.assertEqual(app.read('state',{})['state']['common']['attachments'],[entry])
            finally:app.close()
            app=ApplicationServices(ROOT,Path(folder),dev=True)
            try:self.assertEqual(app.read('state',{})['state']['common']['attachments'],[])
            finally:app.close()
