"""Windows desktop host: shared editor, native WebView2, explicitly located data."""
import argparse
import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import sys
import threading
import time

LOG_FOLDER = None
from prombee.paths import resource_root
ROOT = resource_root()
from prombee.server import start_server
from prombee.adapters.branding import app_name, ui_language
from prombee.adapters.windows.clipboard import clipboard_text, clipboard_files


BRIDGE = """
window.webkit = {messageHandlers: {
  clipboard: {postMessage: text => window.pywebview.api.clipboard(text)},
  theme: {postMessage: dark => window.pywebview.api.theme(dark)},
  close: {postMessage: value => window.pywebview.api.close_finished(value)},
  mascot: {postMessage: value => window.pywebview.api.mascot(JSON.parse(value))}
}};
"""


def main():
    parser = argparse.ArgumentParser(description=app_name())
    parser.add_argument('--data-dir', type=Path)
    parser.add_argument('--smoke-test', action='store_true', help=argparse.SUPPRESS)
    parser.add_argument('--smoke-result', type=Path, help=argparse.SUPPRESS)
    parser.add_argument('--smoke-install-runtime', action='store_true', help=argparse.SUPPRESS)
    args = parser.parse_args()
    if os.name != 'nt':
        parser.error('This entry point requires Windows; use backend/prombee/__main__.py on Linux.')
    # Inno's uninstaller asks the user to close every editor/orb before cleanup.
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.CreateMutexW.argtypes = [ctypes.c_void_p, wintypes.BOOL, wintypes.LPCWSTR]
    kernel.CreateMutexW.restype = wintypes.HANDLE
    instance_mutex = kernel.CreateMutexW(None, False, 'Prombee.Desktop')
    if not instance_mutex: raise ctypes.WinError(ctypes.get_last_error())
    from prombee.adapters.data_location import resolve_data_folder
    from prombee.adapters.windows.picker import choose_windows_folder
    application = Path(sys.executable).resolve().parent if getattr(sys, 'frozen', False) else ROOT
    explicit = args.data_dir or os.environ.get('PROMBEE_DATA_DIR')
    data = resolve_data_folder(application, explicit, choose_windows_folder,
                               remember_explicit=bool(args.data_dir and not args.smoke_test))
    if data is None: return 0
    global LOG_FOLDER
    LOG_FOLDER = data
    startup_log('Starting Prombee')
    from prombee.adapters.windows.runtime import ensure_runtime, runtime_version
    # Exercise the packaged installer and native preparation window in CI even
    # when the runner image already contains WebView2.
    first_probe = [args.smoke_test and args.smoke_install_runtime]
    def probe():
        if first_probe[0]:
            first_probe[0] = False
            return None
        return runtime_version()
    prepared = ensure_runtime(ROOT, startup_log, probe=probe)
    import webview
    webview.settings['ALLOW_FILE_URLS'] = False
    webview.settings['DRAG_REGION_SELECTOR'] = '.native-drag-disabled'
    webview.settings['DRAG_REGION_DIRECT_TARGET_ONLY'] = False
    server = start_server(ROOT, data, native_bridge=True)
    result = {'ok': False, 'runtimePrepared': prepared, 'dataDir': str(data.resolve())}
    closing = threading.Event()
    allow_close = threading.Event()

    class Api:
        def clipboard_files(self):return clipboard_files()

        def clipboard(self, text, files=None):
            clipboard_text(text,server.attachments.paths(files or []))

        def theme(self, dark):
            # Editor theme is shared; Windows owns the native title bar appearance.
            pass

        def mascot(self, msg):
            floating.command(msg)

        def close_finished(self, value):
            if allow_close.is_set(): return
            allow_close.set()
            floating.stop.set()
            floating.allow_close=True
            try: floating.orb.destroy()
            finally: window.destroy()

    window = webview.create_window(app_name(), f'http://127.0.0.1:{server.server_port}/?desktop=windows&lang={ui_language()}&feedbackKey={server.feedback_key}',
                                   js_api=Api(), width=1080, height=800, min_size=(640, 450), text_select=True,
                                   frameless=True, easy_drag=False)

    from prombee.adapters.windows.frame import NativeFrame
    frame = NativeFrame(window)
    window.events.before_show += frame.install

    from prombee.adapters.windows.floating import WindowsFloating
    floating = WindowsFloating(webview,window,f'http://127.0.0.1:{server.server_port}/',data,lambda:window.destroy())
    server.floating_changed=floating.preferences_changed

    def pick_path(kind, initial=''):
        options = {'directory': initial} if initial and Path(initial).is_dir() else {}
        if kind in ('file','save'): options['file_types'] = ('TXT (*.txt)',)
        if kind=='saveAttachment': options['save_filename']=Path(initial).name
        selected = window.create_file_dialog(webview.FileDialog.FOLDER if kind == 'folder' else webview.FileDialog.SAVE if kind in ('save','saveAttachment') else webview.FileDialog.OPEN, **options)
        return selected[0] if selected else None
    server.pick_path = pick_path

    def on_loaded():
        window.run_js(BRIDGE+";if(window.prombeeReady)window.pywebview.api.mascot({action:'editorReady'});")

    def on_closing():
        if allow_close.is_set():
            return True
        if not closing.is_set():
            floating.focus_suspended=True
            closing.set()
            fallback = threading.Timer(8, lambda: Api().close_finished('timeout'))
            fallback.daemon=True
            fallback.start()
            threading.Thread(target=lambda: window.run_js("window.dispatchEvent(new Event('prombee-close'))"), daemon=True).start()
        return False

    def smoke():
        try:
            deadline = time.monotonic() + 45
            while time.monotonic() < deadline:
                state = json.loads(window.run_js("JSON.stringify({ready:!!window.prombeeReady,title:document.title,rows:document.querySelectorAll('.row').length,bridge:!!window.webkit?.messageHandlers?.close})"))
                if state and state['ready'] and state['bridge']:
                    break
                time.sleep(0.25)
            if not (state['ready'] and state['bridge'] and state['rows'] > 0):
                result['diagnostics'] = json.loads(window.run_js("JSON.stringify({status:document.getElementById('status')?.textContent,errors:window.prombeeErrors,userAgent:navigator.userAgent,resources:performance.getEntriesByType('resource').map(e=>({name:e.name,type:e.initiatorType,size:e.transferSize}))})"))
                raise AssertionError(state)
            assert state['title'] == app_name(), state
            # Exercise a real held mouse gesture over the header, not a synthetic JS move.
            region=json.loads(window.run_js("JSON.stringify(document.querySelector('.drag-space').getBoundingClientRect().toJSON())"))
            user=ctypes.WinDLL('user32', use_last_error=True)
            hwnd=int(window.native.Handle.ToInt64())
            user.GetWindowRect.argtypes=[wintypes.HWND,ctypes.POINTER(wintypes.RECT)]
            before=wintypes.RECT();user.GetWindowRect(hwnd,ctypes.byref(before))
            scale=float(window.native._scale)
            origin=wintypes.POINT(0,0)
            user.ClientToScreen.argtypes=[wintypes.HWND,ctypes.POINTER(wintypes.POINT)]
            user.ClientToScreen(hwnd,ctypes.byref(origin))
            px=origin.x+round((region['x']+region['width']/2)*scale)
            py=origin.y+round((region['y']+region['height']/2)*scale)
            result['dragRegion']=region
            result['dragOrigin']=[px,py]
            user.SetCursorPos(px,py);time.sleep(.1)
            user.mouse_event(2,0,0,0,0);time.sleep(.15)
            for step in range(1,9):user.SetCursorPos(px+step*6,py+step*3);time.sleep(.06)
            user.mouse_event(4,0,0,0,0);time.sleep(.3)
            after=wintypes.RECT();user.GetWindowRect(hwnd,ctypes.byref(after))
            assert (after.left,after.top)!=(before.left,before.top),'Header mouse drag did not move the window'
            result['headerDrag']=True
            # Native border hit tests catch missing WS_THICKFRAME / custom-frame regressions.
            user.SendMessageW.argtypes=[wintypes.HWND,wintypes.UINT,wintypes.WPARAM,wintypes.LPARAM]
            user.SendMessageW.restype=ctypes.c_ssize_t
            for x,y,expected in [(after.left,after.top,13),(after.right-1,after.bottom-1,17),
                                 (after.left,(after.top+after.bottom)//2,10)]:
                packed=((y & 0xffff)<<16)|(x & 0xffff)
                assert user.SendMessageW(hwnd,0x84,0,packed)==expected,'Native resize border missing'
            result['resizeBorders']=True
            assert not floating.orb.native.Visible and floating.mode=='editor','Startup displayed the orb alongside the editor'
            result['startupEditorOnly']=True
            destinations=server.other.snapshot()
            assert isinstance(destinations['windows'],list) and isinstance(destinations['applications'],list)
            result['destinations']={key:len(destinations[key]) for key in ('windows','applications')}
            deadline=time.monotonic()+10
            while not floating.ready and time.monotonic()<deadline:time.sleep(.05)
            assert floating.ready,'Floating window did not load'
            floating.collapse()
            deadline=time.monotonic()+5
            while floating.mode!='orb' and time.monotonic()<deadline:time.sleep(.05)
            assert floating.mode=='orb','Collapse did not finish'
            floating.open()
            deadline=time.monotonic()+5
            while floating.mode!='editor' and time.monotonic()<deadline:time.sleep(.05)
            assert floating.mode=='editor','Expand did not finish'
            assert floating.completed_switches==2,'Native window switching did not complete both directions'
            foreground=ctypes.windll.user32.GetForegroundWindow()
            if foreground:
                expected=int(window.native.Handle.ToInt64());deadline=time.monotonic()+2
                while ctypes.windll.user32.GetForegroundWindow()!=expected and time.monotonic()<deadline:floating.activate_editor();time.sleep(.05)
                assert ctypes.windll.user32.GetForegroundWindow()==expected,'Editor did not regain foreground'
                result['foregroundRestore']=True
            result['floatingRoundTrip']=True
            marker = 'Prombee Windows 测试 🐝'
            import tempfile
            with tempfile.TemporaryDirectory(prefix='prombee-smoke-') as fixtures:
                attachment=Path(fixtures)/'clipboard-附件.txt';attachment.write_text('fixture',encoding='utf-8')
                clipboard_text(marker,[str(attachment.resolve())])
                assert clipboard_text() == marker, 'Unicode clipboard round trip failed'
                assert clipboard_files()==[str(attachment.resolve())], 'File clipboard round trip failed'
            result['attachmentClipboard']=True
            window.run_js("document.getElementById('newDoc').click(); const e=document.querySelector('.content'); e.textContent='Windows close-save 测试'; e.dispatchEvent(new Event('input',{bubbles:true}));")
            result.update(ok=True, ui=state, clipboard=True)
            window.destroy()  # Exercises close -> async save -> native close callback.
        except Exception as error:
            result.update(ok=False, error=str(error))
            allow_close.set()
            floating.stop.set()
            floating.allow_close=True
            floating.orb.destroy()
            window.destroy()

    window.events.loaded += on_loaded
    window.events.closing += on_closing
    try:
        webview.start(smoke if args.smoke_test else None, gui='edgechromium',
                      private_mode=False, storage_path=str(data / 'webview'))
        if args.smoke_test and result['ok']:
            registry = json.loads((data / 'library.json').read_text(encoding='utf-8'))
            saved = Path(next(entry['path'] for entry in registry['sets'] if entry['id'] == registry['active'])).read_text(encoding='utf-8')
            assert 'Windows close-save 测试' in saved, 'Close did not flush changes'
            result['closeSave'] = True
    except Exception as error:
        result.update(ok=False, error=str(error))
        startup_log('WebView2 startup error: '+str(error))
        if not args.smoke_test:
            ctypes.windll.user32.MessageBoxW(None,
                f'无法启动 {app_name()}。\n\n' + str(error) + '\n\n启动日志：'+str(data/'startup.log'),
                app_name(), 0x10)
    finally:
        server.speech.stop();server.shutdown()
        server.server_close()
        if args.smoke_result:
            args.smoke_result.parent.mkdir(parents=True, exist_ok=True)
            args.smoke_result.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    return 0 if not args.smoke_test or result['ok'] else 1


def startup_log(message):
    if LOG_FOLDER is None: return
    folder=LOG_FOLDER
    folder.mkdir(parents=True,exist_ok=True)
    with (folder/'startup.log').open('a',encoding='utf-8') as log:
        log.write(time.strftime('%Y-%m-%d %H:%M:%S ') + str(message) + '\n')


def launch():
    try:
        return main()
    except Exception:
        import traceback
        details=traceback.format_exc()
        try:startup_log(details)
        except OSError:pass
        if os.name=='nt':
            ctypes.windll.user32.MessageBoxW(None,
                '无法启动提示蜂。\n\n'+details.splitlines()[-1]+
                ('\n\n启动日志：'+str(LOG_FOLDER/'startup.log') if LOG_FOLDER else ''), app_name(), 0x10)
        return 1


if __name__ == '__main__':
    raise SystemExit(launch())
