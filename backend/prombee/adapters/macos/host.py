"""Cocoa desktop host with native dialogs, clipboard and companion window."""
import argparse
import json
import os
from pathlib import Path
import sys
import threading
import time
from ..branding import app_name, ui_language
from .data_location import resolve_mac_data
from ...server import start_server
from .targets import MacTargets
from .clipboard import clipboard_text, clipboard_files


def main():
    if sys.platform != 'darwin': raise SystemExit('macOS host requires macOS')
    import webview
    from AppKit import NSEvent, NSScreen, NSOpenPanel
    parser=argparse.ArgumentParser();parser.add_argument('--data-dir')
    parser.add_argument('--smoke-test',action='store_true',help=argparse.SUPPRESS)
    parser.add_argument('--smoke-result',type=Path,help=argparse.SUPPRESS)
    args=parser.parse_args()
    report={'ok':False}
    from ...paths import resource_root
    root=resource_root()
    def choose_data():
        panel=NSOpenPanel.openPanel();panel.setCanChooseDirectories_(True);panel.setCanChooseFiles_(False)
        panel.setCanCreateDirectories_(True);panel.setAllowsMultipleSelection_(False);panel.setMessage_('选择提示蜂数据保存位置')
        return str(panel.URL().path()) if panel.runModal()==1 else None
    data=resolve_mac_data(args.data_dir or os.environ.get('PROMBEE_DATA_DIR'),choose_data)
    if data is None: return
    server=start_server(root,data,native_bridge=True)
    server.other.targets=MacTargets()
    closing=threading.Event();stop=threading.Event();orb=None
    def emit(command,value=None):
        if orb: orb.evaluate_js('window.prombeeMascot?.receive('+json.dumps(command)+','+json.dumps(value or {})+')')
    class Api:
        def clipboard_files(self):return clipboard_files()

        def clipboard(self,text,files=None):
            paths=server.attachments.paths(files or [])
            clipboard_text(text,paths)
        def _close_finished(self,value=None):
            if closing.is_set():return
            closing.set();stop.set();before_close.cancel()
            if orb: orb.destroy()
            window.destroy()
        def mascot(self,msg):
            action=msg.get('action')
            if action=='ready': emit('settings',{'enabled':server.services.floating.enabled,'direction':server.services.floating.direction});emit('pause')
            elif action=='collapse':
                window.minimize()
                if server.services.floating.orb_enabled: orb.show();emit('show')
            elif action=='open': orb.hide();emit('pause');window.restore();window.show()
            elif action=='hide': orb.hide();emit('pause')
            elif action=='windowDrag': frame.drag()
            elif action=='maximize': window.toggle_fullscreen()
            elif action=='close': before_close()
            elif action=='windowState': window.evaluate_js("window.dispatchEvent(new CustomEvent('prombee-window-state',{detail:{maximized:false}}))")
            elif action=='drag':
                orb.move(int(orb.x+msg.get('dx',0)),int(orb.y+msg.get('dy',0)))
                server.services.floating.save_position((orb.x,orb.y,orb.width,orb.height))
            elif action=='settings':
                server.services.floating.save(msg.get('enabled',True),msg.get('direction'));emit('settings',msg)
    api=Api()
    webview.settings['DRAG_REGION_SELECTOR']='.native-drag-disabled'
    window=webview.create_window(app_name(),f'http://127.0.0.1:{server.server_port}/?desktop=macos&lang={ui_language()}&feedbackKey={server.feedback_key}',
        js_api=api,width=1080,height=800,min_size=(640,450),frameless=True,easy_drag=False,text_select=True)
    from .frame import CocoaFrame, SaveBeforeClose
    frame=CocoaFrame(window,lambda:api.mascot({'action':'close'}),api._close_finished)
    window.events.before_show+=frame.install
    orb=webview.create_window(app_name(),f'http://127.0.0.1:{server.server_port}/mascot.html?host=macos',js_api=api,
        width=360,height=300,hidden=True,frameless=True,transparent=True,on_top=True,easy_drag=False,shadow=False)
    def choose(kind,initial=''):
        save=kind in ('save','saveAttachment')
        result=window.create_file_dialog(webview.FileDialog.FOLDER if kind=='folder' else webview.FileDialog.SAVE if save else webview.FileDialog.OPEN,
            directory=str(Path(initial).parent) if initial else '',save_filename=Path(initial).name if save else '',allow_multiple=False)
        if isinstance(result,(list,tuple)):return result[0] if result else None
        return result
    server.pick_path=choose
    before_close=SaveBeforeClose(window,api._close_finished,closing)
    if server.services.floating.position:
        x,y,width,height=server.services.floating.position;orb.move(x,y);orb.resize(width,height)
    server.floating_changed=lambda: (server.services.floating.reload(),orb.hide() if not server.services.floating.orb_enabled else None)
    window.events.maximized+=lambda:window.evaluate_js("window.dispatchEvent(new CustomEvent('prombee-window-state',{detail:{maximized:true}}))")
    window.events.restored+=lambda:window.evaluate_js("window.dispatchEvent(new CustomEvent('prombee-window-state',{detail:{maximized:false}}))")
    window.events.closing+=before_close
    orb.events.closing+=lambda: closing.is_set()
    def write_report():
        if args.smoke_result:
            args.smoke_result.parent.mkdir(parents=True,exist_ok=True)
            args.smoke_result.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    def track():
        if args.smoke_test:
            try:
                from .smoke import exercise
                exercise(window,orb,api,data,report,write_report)
            except Exception as error:
                report.update(ok=False,error=str(error));write_report();api._close_finished()
            return
        while not stop.wait(.04):
            try:
                point=NSEvent.mouseLocation();height=NSScreen.mainScreen().frame().size.height
                emit('cursor',{'x':point.x-orb.x,'y':height-point.y-orb.y})
            except Exception: pass
    trace=None
    if args.smoke_test and args.smoke_result:
        import faulthandler
        args.smoke_result.parent.mkdir(parents=True,exist_ok=True)
        trace=args.smoke_result.with_suffix('.trace.txt').open('w')
        faulthandler.dump_traceback_later(75,file=trace)
    try: webview.start(track,gui='cocoa',private_mode=False,storage_path=str(data/'webview'))
    finally:
        stop.set();frame.close();server.server_close()
        if trace:
            faulthandler.dump_traceback(file=trace,all_threads=True)
            faulthandler.cancel_dump_traceback_later();trace.close()
        if args.smoke_test and report['ok']:
            try:
                from .smoke import verify_saved
                verify_saved(data);report['closeSave']=True
            except Exception as error:report.update(ok=False,error=str(error))
        if args.smoke_result:
            args.smoke_result.parent.mkdir(parents=True,exist_ok=True)
            args.smoke_result.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    return 0 if not args.smoke_test or report['ok'] else 1
