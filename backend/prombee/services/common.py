"""One shared, readable common-prompt TXT in the selected application data folder."""
import copy
import hashlib
import json
from pathlib import Path
import uuid
from .library import encode_workspace, decode_workspace, ConflictError, text_of
from .validation import valid
from ..adapters.storage import atomic_write
from ..adapters.filelock import exclusive_file_lock


class CommonPrompts:
    def __init__(self, data):
        self.path = Path(data) / '提示峰常用词集.txt'
        self.lock = self.path.with_suffix('.lock')

    def _read(self):
        if not self.path.exists():
            return {'revision': 0, 'state': {'documents': [], 'current': None,
                    'common': {'id': 'common', 'name': '常用', 'nodes': []}, 'migratedSets': []}}
        package = decode_workspace(self.path.read_text(encoding='utf-8'), {})
        candidate = {**package['state'], 'dark': False, 'font': '', 'size': 14}
        if 'common' not in candidate or not valid(candidate):
            raise ValueError('常用词集格式无效，原文件未修改')
        return package

    def migrate(self, legacy_sets):
        with exclusive_file_lock(self.lock):
            package = self._read()
            state = package['state']
            changed = not self.path.exists()
            seen = set(state.get('migratedSets', []))
            fingerprints = set(state.get('migratedContent', []))
            for identifier, common in legacy_sets:
                if identifier in seen: continue
                seen.add(identifier)
                changed = True
                if not common: continue
                state['common']['defaultsVersion'] = max(state['common'].get('defaultsVersion',0), common.get('defaultsVersion',0))
                attachments = state['common'].setdefault('attachments', [])
                known = {a['id'] for a in attachments}
                attachments.extend(copy.deepcopy(a) for a in common.get('attachments', []) if a['id'] not in known)
                if not any(text_of(n.get('html','')).strip() for n in common.get('nodes', [])): continue
                nodes = copy.deepcopy(common['nodes'])
                for node in nodes:
                    if node['kind'] == 'item':
                        node.setdefault('listType', common.get('defaultListType', 'unordered'))
                signature = hashlib.sha256(json.dumps([{k:v for k,v in n.items() if k != 'id'} for n in nodes],sort_keys=True,ensure_ascii=False).encode()).hexdigest()
                if signature in fingerprints: continue
                fingerprints.add(signature)
                state['common']['nodes'].extend({**copy.deepcopy(n), 'id':str(uuid.uuid4())} for n in nodes)
            if changed:
                state['migratedSets'] = sorted(seen)
                state['migratedContent'] = sorted(fingerprints)
                atomic_write(self.path, encode_workspace(state, package['revision'] + 1))

    def load(self):
        with exclusive_file_lock(self.lock):
            package = self._read()
            return copy.deepcopy(package['state']['common']), package['revision']

    def save(self, common, revision):
        with exclusive_file_lock(self.lock):
            package = self._read()
            common = copy.deepcopy(common)
            if 'attachments' in common:
                common['attachments'] = [a for a in common['attachments'] if not a.get('temporary')]
            if common == package['state']['common']: return package['revision']
            if revision != package['revision']:
                raise ConflictError('常用提示词已被另一窗口修改，请重新打开后重试')
            package['state']['common'] = common
            updated = package['revision'] + 1
            atomic_write(self.path, encode_workspace(package['state'], updated))
            return updated
