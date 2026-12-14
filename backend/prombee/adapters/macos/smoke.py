"""Native packaged-app acceptance check, enabled only by --smoke-test."""
import json
from pathlib import Path
import tempfile
import time

MARKER = 'macOS close-save 测试 🐝'


def exercise(window, orb, api, data, report, checkpoint=lambda:None):
    from AppKit import NSPasteboard, NSPasteboardTypeString
    from .clipboard import clipboard_text, clipboard_files
    def stage(name):
        report['stage'] = name; checkpoint()
    stage('editor-startup')
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        state = window.evaluate_js("({ready:!!window.prombeeReady,rows:document.querySelectorAll('.content').length,bridge:!!window.pywebview?.api?.mascot})")
        if state and state.get('ready') and state.get('rows') and state.get('bridge'): break
        time.sleep(.25)
    else: raise RuntimeError('Packaged macOS editor did not become ready')
    report['ui'] = state
    stage('clipboard')
    with tempfile.TemporaryDirectory(prefix='prombee-smoke-') as fixtures:
        file = Path(fixtures) / '附件 测试.txt'; file.write_text('fixture', encoding='utf-8')
        clipboard_text(MARKER, [file])
        board = NSPasteboard.generalPasteboard()
        assert str(board.stringForType_(NSPasteboardTypeString)) == MARKER
        assert clipboard_files() == [str(file)]
    report['clipboard'] = True
    def wait_for(predicate, description):
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            if predicate(): return
            time.sleep(.1)
        raise AssertionError(description)
    stage('floating-collapse')
    api.mascot({'action':'collapse'})
    wait_for(lambda: window.native.isMiniaturized() and orb.native.isVisible(), 'Minimizing did not show the floating bee')
    stage('floating-open')
    api.mascot({'action':'open'})
    wait_for(lambda: not window.native.isMiniaturized() and window.native.isVisible() and not orb.native.isVisible(), 'Floating bee did not restore the editor')
    report['floatingRoundTrip'] = True
    stage('editing')
    window.evaluate_js("document.getElementById('newDoc').click();const e=document.querySelector('.content');e.textContent=" + json.dumps(MARKER) + ";e.dispatchEvent(new Event('input',{bubbles:true}));")
    report['ok'] = True
    stage('close-save')
    api.mascot({'action':'close'})


def verify_saved(data):
    registry = json.loads((data / 'library.json').read_text(encoding='utf-8'))
    path = Path(next(entry['path'] for entry in registry['sets'] if entry['id'] == registry['active']))
    if MARKER not in path.read_text(encoding='utf-8'):
        raise AssertionError('Closing the macOS editor did not save the edited prompt')
