import sys,json,tempfile,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from prombee.services.shortcuts import Shortcuts,IDS

class ShortcutsTests(unittest.TestCase):
    def test_v4_migration_keeps_custom_keys_and_saves_separate_enter_bindings(self):
        with tempfile.TemporaryDirectory() as folder:
            store = Shortcuts(folder)
            old = dict.fromkeys(IDS - {'enterEntry', 'lineBreak', 'favorite'}, '')
            old.update(exclude='Ctrl+Shift+E', copy='Ctrl+F9', insert='Ctrl+K')
            store.path.write_text(json.dumps(old))
            store.schema.write_text('4')
            value = store.load()['bindings']
            self.assertNotIn('exclude', value)
            self.assertEqual((value['enterEntry'], value['lineBreak'], value['favorite']), ('Enter', 'Shift+Enter', ''))
            self.assertEqual((value['copy'], value['insert']), ('Ctrl+F9', 'Ctrl+K'))
            value.update(enterEntry='Shift+Enter', lineBreak='Enter')
            store.save({'bindings': value})
            self.assertEqual(Shortcuts(folder).load()['bindings'], value)

    def test_settings_survive_restart_without_changing_prompt_documents(self):
        with tempfile.TemporaryDirectory() as folder:
            p=Path(folder)/'test.txt';p.write_text('用户提示词',encoding='utf-8')
            store=Shortcuts(folder);self.assertEqual(store.load(),{'bindings':{}})
            mapping={name:'' for name in IDS};mapping.update(insert='Ctrl+N',previous='ArrowUp',next='ArrowDown')
            store.save({'bindings':mapping})
            self.assertEqual(Shortcuts(folder).load()['bindings'],mapping)
            self.assertEqual(p.read_text(encoding='utf-8'),'用户提示词')
            store.path.write_text('broken',encoding='utf-8')
            self.assertEqual(store.load(),{'bindings':{}})
    def test_conflicts_and_os_reserved_bindings_are_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            store=Shortcuts(folder);mapping={name:'' for name in IDS}
            for key in ['Ctrl+Alt+Delete','Ctrl+Alt+Backspace','Alt+F4','A']:
                with self.assertRaises(ValueError):store.save({'bindings':{**mapping,'insert':key}})
            with self.assertRaises(ValueError):store.save({'bindings':{**mapping,'insert':'Ctrl+N','save':'Ctrl+N'}})
            with self.assertRaises(ValueError):store.save({'bindings':{'insert':'Ctrl+N'}})
            self.assertFalse(store.path.exists())
    def test_legacy_alternate_redo_is_removed_without_resetting_custom_keys(self):
        with tempfile.TemporaryDirectory() as folder:
            store=Shortcuts(folder)
            value={name:'' for name in IDS}
            value.update(insert='Ctrl+K',redo='Ctrl+Shift+Z',redoAlt='Ctrl+Y')
            store.path.write_text(json.dumps(value),encoding='utf-8')
            loaded=store.load()['bindings']
            self.assertNotIn('redoAlt',loaded)
            self.assertEqual(loaded['insert'],'Ctrl+K')
            self.assertEqual(loaded['redo'],'Ctrl+Shift+Z')
            value['redo']=''
            store.path.write_text(json.dumps(value),encoding='utf-8')
            self.assertEqual(store.load()['bindings']['redo'],'Ctrl+Y')

    def test_new_drag_binding_migrates_without_resetting_custom_settings(self):
        with tempfile.TemporaryDirectory() as folder:
            store=Shortcuts(folder);mapping={name:'' for name in IDS if name!='drag'}
            mapping['insert']='Ctrl+K';store.path.write_text(json.dumps(mapping),encoding='utf-8')
            loaded=store.load()['bindings'];self.assertEqual(loaded['insert'],'Ctrl+K');self.assertEqual(loaded['drag'],'Ctrl+Shift+G')
            mapping['delete']='Ctrl+Shift+G';store.path.write_text(json.dumps(mapping),encoding='utf-8')
            self.assertEqual(store.load()['bindings']['drag'],'')

    def test_cut_entry_migration_preserves_existing_bindings_and_avoids_conflicts(self):
        with tempfile.TemporaryDirectory() as folder:
            store=Shortcuts(folder);value={name:'' for name in IDS if name!='cutEntry'}
            value['insert']='Ctrl+K';store.path.write_text(json.dumps(value),encoding='utf-8')
            loaded=store.load()['bindings'];self.assertEqual(loaded['cutEntry'],'Ctrl+X');self.assertEqual(loaded['insert'],'Ctrl+K')
            value['bold']='Ctrl+X';store.path.write_text(json.dumps(value),encoding='utf-8')
            loaded=store.load()['bindings'];self.assertEqual(loaded['cutEntry'],'');self.assertEqual(loaded['bold'],'Ctrl+X')

    def test_delete_round_default_migrates_once_without_overriding_a_later_explicit_clear(self):
        with tempfile.TemporaryDirectory() as folder:
            store=Shortcuts(folder);value={name:'' for name in IDS};value['insert']='Ctrl+K'
            store.path.write_text(json.dumps(value),encoding='utf-8')
            migrated=store.load()['bindings'];self.assertEqual(migrated['deleteRound'],'Ctrl+Shift+D');self.assertEqual(migrated['insert'],'Ctrl+K')
            migrated['deleteRound']='';store.save({'bindings':migrated});self.assertEqual(Shortcuts(folder).load()['bindings']['deleteRound'],'')
        with tempfile.TemporaryDirectory() as folder:
            store=Shortcuts(folder);value={name:'' for name in IDS};value['bold']='Ctrl+Shift+D';store.path.write_text(json.dumps(value),encoding='utf-8')
            self.assertEqual(store.load()['bindings']['deleteRound'],'')

    def test_new_defaults_migrate_once_without_changing_custom_or_conflicting_keys(self):
        with tempfile.TemporaryDirectory() as folder:
            store=Shortcuts(folder);value={name:'' for name in IDS}
            value.update(insert='Ctrl+N',fold='Ctrl+Shift+L')
            store.path.write_text(json.dumps(value),encoding='utf-8');store.schema.write_text('1')
            loaded=store.load()['bindings']
            self.assertEqual(loaded['insert'],'Ctrl+Q');self.assertEqual(loaded['fold'],'Ctrl+E')
            loaded.update(insert='Ctrl+N',fold='Ctrl+Shift+L');store.save({'bindings':loaded})
            self.assertEqual(store.load()['bindings'],loaded)
        with tempfile.TemporaryDirectory() as folder:
            store=Shortcuts(folder);value={name:'' for name in IDS}
            value.update(insert='Ctrl+K',fold='Ctrl+Shift+L',bold='Ctrl+E')
            store.path.write_text(json.dumps(value),encoding='utf-8')
            loaded=store.load()['bindings']
            self.assertEqual(loaded['insert'],'Ctrl+K');self.assertEqual(loaded['fold'],'Ctrl+Shift+L');self.assertEqual(loaded['bold'],'Ctrl+E')

    def test_two_key_defaults_migrate_once_and_custom_conflicts_are_preserved(self):
        with tempfile.TemporaryDirectory() as folder:
            store=Shortcuts(folder);value={name:'' for name in IDS if name!='level'}
            value.update(insert='Ctrl+Q',newRound='Ctrl+Shift+N',editor='Ctrl+Alt+E',copy='Ctrl+Shift+C')
            store.path.write_text(json.dumps(value));store.schema.write_text('2')
            loaded=store.load()['bindings']
            self.assertEqual({k:loaded[k] for k in ('insert','newRound','editor','copy','level')},
                             dict(insert='Ctrl+Q',newRound='Ctrl+N',editor='Ctrl+D',copy='Ctrl+P',level='Ctrl+G'))
            loaded.update(newRound='Ctrl+Shift+N',level='');store.save({'bindings':loaded})
            self.assertEqual(Shortcuts(folder).load()['bindings'],loaded)
        with tempfile.TemporaryDirectory() as folder:
            store=Shortcuts(folder);value={name:'' for name in IDS if name!='level'}
            value.update(bold='Ctrl+N',italic='Ctrl+L',newRound='Ctrl+Shift+N',editor='Alt+E')
            store.path.write_text(json.dumps(value));store.schema.write_text('2')
            loaded=store.load()['bindings']
            self.assertEqual(loaded['newRound'],'Ctrl+Shift+N');self.assertEqual(loaded['editor'],'Alt+E')
            self.assertEqual(loaded['level'],'Ctrl+G');self.assertEqual(loaded['italic'],'Ctrl+L')

    def test_level_default_moves_to_an_unused_two_key_binding_once(self):
        for occupied, expected in ((False,'Ctrl+G'),(True,'Alt+G')):
            with self.subTest(occupied=occupied), tempfile.TemporaryDirectory() as folder:
                store=Shortcuts(folder);value={name:'' for name in IDS}
                value['level']='Ctrl+L'
                if occupied:value['bold']='Ctrl+G'
                store.path.write_text(json.dumps(value));store.schema.write_text('3')
                loaded=store.load()['bindings'];self.assertEqual(loaded['level'],expected)
                self.assertEqual(len([v for v in loaded.values() if v]),len(set(v for v in loaded.values() if v)))
                loaded['level']='';store.save({'bindings':loaded})
                self.assertEqual(Shortcuts(folder).load()['bindings']['level'],'')
        with tempfile.TemporaryDirectory() as folder:
            store=Shortcuts(folder);value={name:'' for name in IDS};value['level']='Alt+K'
            store.path.write_text(json.dumps(value));store.schema.write_text('3')
            self.assertEqual(store.load()['bindings']['level'],'Alt+K')
