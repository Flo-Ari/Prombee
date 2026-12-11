"""Cocoa desktop host with native dialogs, clipboard and companion window."""
import argparse
import json
import os
from pathlib import Path
import sys
import threading
from ..branding import app_name, ui_language
from .data_location import resolve_mac_data
from ...server import start_server
from .targets import MacTargets
from .clipboard import clipboard_text


def main():
    if sys.platform != 'darwin': raise SystemExit('macOS host requires macOS')
    import webview
    from AppKit import NSEvent, NSScreen, NSOpenPanel
    parser=argparse.ArgumentParser();parser.add_argument('--data-dir');args=parser.parse_args()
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
        def clipboard(self,text,files=None):
            paths=server.attachments.clipboard_paths(text,files or [])
            clipboard_text(text,paths)
        def close_finished(self,value=None):
            if closing.is_set():return
            closing.set();stop.set()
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
            elif action=='maximize': window.toggle_fullscreen()
            elif action=='close': window.destroy()
            elif action=='windowState': window.evaluate_js("window.dispatchEvent(new CustomEvent('prombee-window-state',{detail:{maximized:false}}))")
            elif action=='drag':
                orb.move(int(orb.x+msg.get('dx',0)),int(orb.y+msg.get('dy',0)))
                server.services.floating.save_position((orb.x,orb.y,orb.width,orb.height))
            elif action=='settings':
                server.services.floating.save(msg.get('enabled',True),msg.get('direction'));emit('settings',msg)
    api=Api()
    webview.settings['DRAG_REGION_SELECTOR']='.drag-space'
    window=webview.create_window(app_name(),f'http://127.0.0.1:{server.server_port}/?desktop=macos&lang={ui_language()}',
        js_api=api,width=1080,height=800,min_size=(360,400),frameless=True,easy_drag=False,text_select=True)
    orb=webview.create_window(app_name(),f'http://127.0.0.1:{server.server_port}/mascot.html?host=macos',js_api=api,
        width=360,height=300,hidden=True,frameless=True,transparent=True,on_top=True,easy_drag=False,shadow=False)
    def choose(kind,initial=''):
        save=kind in ('save','saveAttachment')
        result=window.create_file_dialog(webview.FileDialog.FOLDER if kind=='folder' else webview.FileDialog.SAVE if save else webview.FileDialog.OPEN,
            directory=str(Path(initial).parent) if initial else '',save_filename=Path(initial).name if save else '',allow_multiple=False)
        if isinstance(result,(list,tuple)):return result[0] if result else None
        return result
    server.pick_path=choose
    def before_close():
        if closing.is_set():return True
        threading.Timer(5,api.close_finished).start()
        window.evaluate_js("window.dispatchEvent(new Event('prombee-close'))")
        return False
    if server.services.floating.position:
        x,y,width,height=server.services.floating.position;orb.move(x,y);orb.resize(width,height)
    server.floating_changed=lambda: (server.services.floating.reload(),orb.hide() if not server.services.floating.orb_enabled else None)
    window.events.closing+=before_close
    orb.events.closing+=lambda: closing.is_set()
    def track():
        while not stop.wait(.04):
            try:
                point=NSEvent.mouseLocation();height=NSScreen.mainScreen().frame().size.height
                emit('cursor',{'x':point.x-orb.x,'y':height-point.y-orb.y})
            except Exception: pass
    try: webview.start(track,gui='cocoa',private_mode=False,storage_path=str(data/'webview'))
    finally: stop.set();server.server_close()
