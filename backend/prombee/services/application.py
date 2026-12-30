"""Application use cases, independent of HTTP and the GUI toolkit."""
from pathlib import Path
from typing import Callable, Protocol

from .common import CommonPrompts
from .attachments import Attachments
from .display import DisplayPreferences
from .feedback import Feedback
from .floating import FloatingPreferences
from .library import Library
from .other import OtherSettings
from .shortcuts import Shortcuts
from .skills import SkillCatalog
from .speech import Speech
from .speech_models import SpeechModels
from .updater import Updater
from .validation import valid


class PathPicker(Protocol):
    def __call__(self, kind: str, initial: str) -> str | None: ...


class ApplicationServices:
    def __init__(self, root: Path, data_dir: Path, *, dev: bool = False,
                 picker: PathPicker | None = None, feedback_store=None):
        self.root, self.data_dir, self.dev = Path(root), Path(data_dir), dev
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.library = Library(self.root, self.data_dir, valid)
        self.common = CommonPrompts(self.data_dir)
        legacy = []
        for entry in self.library.snapshot()['sets']:
            try: legacy.append((entry['id'], self.library.read_entry(entry)['state'].get('common')))
            except (OSError, ValueError): continue
        self.common.migrate(legacy)
        self.attachments = Attachments(self.data_dir)
        self.display = DisplayPreferences(self.data_dir)
        self.feedback = Feedback.load(self.root, draft_path=self.data_dir / 'feedback-draft.json', store_factory=feedback_store)
        self.floating = FloatingPreferences(self.data_dir)
        self.other = OtherSettings(self.data_dir)
        self.shortcuts = Shortcuts(self.data_dir)
        self.skills = SkillCatalog()
        self.speech = Speech(self.data_dir)
        self.speech_models = SpeechModels(self.data_dir)
        self.updater = Updater(self.root, self.data_dir, dev=dev)
        if picker is None:
            from ..adapters.picker import choose_path
            picker = choose_path
        self.pick_path = picker
        self.publish_file = None
        self.floating_changed: Callable[[], object] | None = None
        self.closed = False

    def close(self):
        if self.closed:
            return
        self.closed = True
        self.updater.close()
        self.speech.stop()
        self.attachments.close()

    def read(self, resource: str, query: dict[str, str]):
        if resource == 'state':
            package = self.library.load(query.get('setId'))
            self.common.migrate([(package['set']['id'], package['state'].get('common'))])
            package['state']['common'], package['commonRevision'] = self.common.load()
            return self.attachments.restore_session(package)
        if resource == 'library': return self.library.snapshot()
        if resource == 'display': return self.display.load()
        if resource == 'feedback': return self.feedback.target()
        if resource == 'floating': return self.floating.reload()
        if resource == 'other':
            return self.other.load() if query.get('preferences') == '1' else self.other.snapshot()
        if resource == 'shortcuts': return self.shortcuts.load()
        if resource == 'speech': return {**self.speech.status(), **self.speech_models.status()}
        if resource == 'update': return self.updater.snapshot()
        if resource == 'skills':
            prefs = self.other.load()
            registry = self.library.snapshot()
            entry = next((s for s in registry['sets'] if s['id'] == query.get('setId', registry.get('active'))), None)
            folder = prefs['agentSkillFolders'].get(prefs['targetAgent'], '')
            return self.skills.list(prefs['targetAgent'], folder, Path(entry['path']).parent if entry else None)
        if resource == 'dev':
            source = self.root / 'frontend'
            if not source.exists(): source = self.root / 'frontend/dist'
            stamp = max((f.stat().st_mtime_ns for f in source.rglob('*')
                         if f.is_file() and 'node_modules' not in f.parts), default=0) if self.dev else 0
            return {'enabled': self.dev, 'stamp': str(stamp)}
        raise KeyError(resource)

    def write(self, resource: str, payload: dict):
        if not isinstance(payload, dict): raise ValueError('Invalid request')
        if resource == 'recovery': return self.library.recovery(payload)
        if resource == 'state':
            # Validate all content before splitting the shared collection from the set.
            if not valid(payload.get('state')): raise ValueError('词集内容格式无效，未修改文件')
            common = payload['state'].get('common')
            shared_revision = [payload.get('commonRevision')]
            def save_common():
                if common is not None:
                    shared_revision[0] = self.common.save(common, payload.get('commonRevision'))
            local_state = {key:value for key,value in payload['state'].items() if key != 'common'}
            result = self.library.save({**payload, 'state': local_state}, before_save=save_common)
            result['commonRevision'] = shared_revision[0]
            self.attachments.remember_session(payload['state'], payload.get('setId') or self.library.snapshot().get('active'))
            return result
        if resource == 'library':
            result = self.library.action(payload, publish=self.publish_file)
            if payload.get('action') == 'recoverSet':
                self.attachments.remember_session(payload['state'], result['active'])
            return result
        if resource == 'display': return self.display.save(payload)
        if resource == 'feedback':
            return self.feedback.action(payload, lambda url: self.other.targets.activate({'kind': 'url', 'url': url}))
        if resource == 'shortcuts': return self.shortcuts.save(payload)
        if resource == 'update': return self.updater.action(payload.get('action'))
        if resource == 'picker':
            kind, initial = payload.get('kind'), payload.get('initial', '')
            if kind not in ('folder', 'file', 'attachment', 'save', 'saveAttachment'):
                raise ValueError('文件选择类型无效')
            if not isinstance(initial, str): raise ValueError('文件位置无效')
            return {'path': self.pick_path(kind, initial)}
        if resource == 'floating':
            result = self.floating.set_orb_enabled(payload.get('enabled'))
            if self.floating_changed: self.floating_changed()
            return result
        if resource == 'speech':
            action = payload.get('action')
            if action == 'downloadModel': return self.speech_models.download(payload.get('model'), payload.get('url'))
            if action == 'selectLanguage': return self.speech_models.select(payload.get('language'))
            if action == 'selectModel': return self.speech_models.select_model(payload.get('model'))
            if action not in ('start', 'stop'): raise ValueError('Invalid speech action')
            return self.speech.start() if action == 'start' else self.speech.stop()
        if resource == 'other': return self.other_action(payload)
        if resource == 'attachments': return self.attachment_action(payload)
        if resource == 'reset':
            if payload.get('confirm') is not True: raise ValueError('请先确认清除')
            with self.library.transaction():
                self.library.write_registry({'version': 2, 'active': None, 'sets': [],
                                             'groups': [{'id': 'ungrouped', 'name': '未分组', 'pinned': False}]})
                for name in ['other.json', 'shortcuts.json', 'shortcuts-version.json', 'floating.json', 'display.json']:
                    (self.data_dir / name).unlink(missing_ok=True)
            if self.floating_changed: self.floating_changed()
            return {'ok': True}
        raise KeyError(resource)

    def other_action(self, payload: dict):
        action = payload.get('action')
        if action == 'jump': return self.other.jump()
        if action == 'markdown': return self.other.markdown(payload.get('recognizeMarkdown'))
        if action == 'pairs': return self.other.editing('pairDelimiters', payload.get('pairDelimiters'))
        if action in ('autoSort', 'collapseEmptyHeadings'): return self.other.editing(action, payload.get(action))
        if action == 'language': return self.other.language(payload.get('language'))
        if action == 'theme': return self.other.theme(payload.get('theme'))
        if action == 'agent': return self.other.agent(payload.get('targetAgent'))
        if action == 'skillFolder': return self.other.skill_folder(payload.get('targetAgent'), payload.get('folder'))
        if action == 'role':
            return self.other.edit_role(payload.get('operation'), payload.get('name'), payload.get('replacement'))
        if action == 'save': return self.other.save(payload)
        raise ValueError('其他设置操作无效')

    def attachment_action(self, payload: dict):
        attachments = self.attachments
        scope = attachments.validate_scope(payload.get('scope', []))
        action = payload.get('action')
        if action == 'references':
            return {'attachments': attachments.references(payload.get('text', ''), scope=scope)}
        if action == 'saveAs':
            entry = attachments.get(payload.get('id'))
            destination = self.pick_path('saveAttachment', entry['name'])
            if not destination: return {'path': None}
            result = attachments.save_as(entry['id'], destination)
            if self.publish_file:
                try:
                    self.publish_file(Path(result))
                except OSError:
                    Path(result).unlink(missing_ok=True)
                    raise
            return {'path': result}
        if action in ('lookup', 'attach'):
            ids = payload.get('ids', [])
            if not isinstance(ids, list) or len(ids) > 100 or any(not isinstance(i, str) for i in ids):
                raise ValueError('附件标识无效')
            return {'attachments': attachments.import_paths(attachments.paths(ids), scope)
                    if action == 'attach' else [attachments.get(i) for i in ids]}
        if action == 'paths':
            paths = payload.get('paths', [])
            if not isinstance(paths, list) or len(paths) > 100 or any(not isinstance(p, str) for p in paths):
                raise ValueError('附件列表无效')
            return {'attachments': attachments.import_paths(paths, scope)}
        if action == 'pick':
            path = self.pick_path('attachment', '')
            return {'attachment': attachments.import_file(path, scope) if path else None}
        raise ValueError('附件操作无效')
