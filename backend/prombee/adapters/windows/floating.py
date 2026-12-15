"""Transparent WebView2 companion, native pointer tracking and instant window switching."""
import ctypes as C
from ctypes import wintypes as W
import json
import threading
from ..hit_regions import bounded_regions
from ..branding import app_name, ui_language
from ...services.floating import FloatingPreferences, ORB_WIDTH, ORB_HEIGHT


class WindowsFloating:
    def __init__(self,webview,window,url,data,close):
        self.window,self.close=window,close
        self.preferences=FloatingPreferences(data)
        self.background=False;self.hidden_by_user=False;self.focus_seen=False;self.was_foreground=False;self.focus_suspended=True
        self.foreground_lost_at=None
        self.completed_switches=0;self.mode='editor';self.ready=False;self.orb_rect=self.preferences.position
        self.lock=threading.RLock();self.stop=threading.Event();self.allow_close=False
        owner=self
        class Api:
            def mascot(self,msg):owner.command(msg)
        self.orb=webview.create_window(app_name(),url+'mascot.html?host=windows&lang='+ui_language(),js_api=Api(),
            width=ORB_WIDTH,height=ORB_HEIGHT,min_size=(100,100),hidden=True,
            frameless=True,easy_drag=False,transparent=True,on_top=True,shadow=False,text_select=False,focus=False)
        self.orb.events.before_show+=self.prepare_orb
        self.orb.events.loaded+=self.loaded
        self.orb.events.closing+=self.on_closing
        if hasattr(window.events,'maximized'):window.events.maximized+=lambda:self.window_state(True)
        if hasattr(window.events,'restored'):window.events.restored+=lambda:self.window_state(False)
        self.thread=threading.Thread(target=self.track,daemon=True);self.thread.start()

    def prepare_orb(self):
        # pywebview 6.2.1 unconditionally Show()/Activate()s transparent windows
        # on navigation, including hidden ones. Detach that handler for this orb;
        # the host alone decides when it is visible. Initialization still uses
        # pywebview's normal hidden Show/Hide cycle to prepare transparency.
        browser=self.orb.native.browser
        browser.webview.NavigationStarting-=browser.on_navigation_start

    def on_closing(self):
        if self.allow_close:return True
        self.hide();return False

    def rect(self,window):return (window.x,window.y,window.width,window.height)
    def place(self,rect):self.orb.move(int(rect[0]),int(rect[1]));self.orb.resize(int(rect[2]),int(rect[3]))
    def emit(self,command,data=None):
        self.orb.run_js('window.prombeeMascot?.receive('+json.dumps(command)+','+json.dumps(data or {})+')')
    def loaded(self):
        self.emit('settings',{'enabled':self.preferences.enabled,'direction':self.preferences.direction});self.emit('pause')
        if self.mode=='editor':self.orb.hide()

    def track(self):
        while not self.stop.wait(.033):
            try:
                self.check_foreground()
                if self.mode!='orb':continue
                p=W.POINT();C.windll.user32.GetCursorPos(C.byref(p));r=self.rect(self.orb)
                scale=float(self.orb.native._scale)
                self.emit('cursor',dict(x=p.x/scale-r[0],y=p.y/scale-r[1]))
            except Exception:pass

    def preferences_changed(self):
        self.preferences.reload()
        if self.preferences.orb_enabled:
            self.hidden_by_user = False
        if not self.preferences.orb_enabled and self.mode=='orb':
            if self.background:self.dismiss_background()
            else:self.open()

    def check_foreground(self):
        if self.allow_close or self.focus_suspended or not self.ready:return
        user=C.windll.user32
        user.GetForegroundWindow.restype=W.HWND
        user.IsIconic.argtypes=[W.HWND]
        foreground=user.GetForegroundWindow()
        main=int(self.window.native.Handle.ToInt64())
        if foreground==main:
            self.foreground_lost_at=None
            self.focus_seen=True
            if self.mode=='orb' and self.background:self.dismiss_background()
        elif (user.IsIconic(main) and self.preferences.orb_enabled
              and not self.hidden_by_user and self.mode=='editor'):
            # Taskbar / system minimization is distinct from changing focus.
            self.collapse(automatic=True)
        self.was_foreground=foreground==main

    def dismiss_background(self):
        with self.lock:
            self.orb_rect=self.rect(self.orb);self.preferences.save_position(self.orb_rect);self.mode='editor';self.background=False
            self.orb.hide();self.emit('pause')

    def command(self,msg):
        action=msg.get('action')
        if action=='ready':
            self.ready=True
            self.emit('settings',{'enabled':self.preferences.enabled,'direction':self.preferences.direction})
            if self.mode=='editor':self.emit('pause')
        elif action=='editorReady':
            if self.mode=='editor':self.orb.hide();self.emit('pause')
            self.focus_suspended=False;self.was_foreground=False;self.foreground_lost_at=None
            self.activate_editor()
        elif action=='collapse':self.collapse()
        elif action=='windowDrag':
            # WebView owns capture on the UI thread; releasing it on the bridge
            # worker leaves the child control holding the mouse and prevents moves.
            from System import Action
            def begin_drag():
                user=C.windll.user32
                if not user.GetAsyncKeyState(1) & 0x8000: return
                user.SendMessageW.argtypes=[W.HWND,W.UINT,W.WPARAM,W.LPARAM]
                user.SendMessageW.restype=C.c_ssize_t
                point=W.POINT()
                user.GetCursorPos(C.byref(point))
                user.ReleaseCapture()
                position=((point.y & 0xffff)<<16)|(point.x & 0xffff)
                user.SendMessageW(int(self.window.native.Handle.ToInt64()),0xA1,2,position)
            self.window.native.BeginInvoke(Action(begin_drag))
        elif action=='menu':self.input_region(True)
        elif action=='menuClose':self.input_region(False)
        elif action=='hitRegion':
            self.hit_rectangles=bounded_regions(msg.get('rectangles'))
            self.input_region(False)
        elif action=='scene':pass
        elif action=='sceneEnd':
            self.input_region(False)
        elif action=='open':self.open()
        elif action=='settings':
            self.preferences.save(msg.get('enabled',True),msg.get('direction'))
            if self.mode=='orb':self.input_region(False)
        elif action=='hide':self.hide()
        elif action=='minimize':self.collapse()
        elif action=='windowState':self.window_state()
        elif action=='maximize':self.toggle_maximize()
        elif action=='close':self.close()
        elif action=='drag' and self.mode=='orb':
            r=self.rect(self.orb);self.orb.move(int(r[0]+msg.get('dx',0)),int(r[1]+msg.get('dy',0)));self.orb_rect=self.rect(self.orb)

    def input_region(self,full=False):
        user,gdi=C.windll.user32,C.windll.gdi32
        user.SetWindowRgn.argtypes=[W.HWND,W.HRGN,W.BOOL]
        hwnd=int(self.orb.native.Handle.ToInt64())
        if full:user.SetWindowRgn(hwnd,None,True);return
        if not hasattr(self,'hit_rectangles'):return
        gdi.CreateRectRgn.argtypes=[C.c_int]*4;gdi.CreateRectRgn.restype=W.HRGN
        gdi.CombineRgn.argtypes=[W.HRGN,W.HRGN,W.HRGN,C.c_int]
        gdi.DeleteObject.argtypes=[W.HGDIOBJ]
        scale=float(self.orb.native._scale)
        region=gdi.CreateRectRgn(0,0,0,0)
        for x,y,w,h in getattr(self,'hit_rectangles',[]):
            part=gdi.CreateRectRgn(round(x*scale),round(y*scale),round((x+w)*scale),round((y+h)*scale))
            gdi.CombineRgn(region,region,part,2);gdi.DeleteObject(part)
        # Ownership of a successful region is transferred to Windows.
        if not user.SetWindowRgn(hwnd,region,True):
            gdi.DeleteObject.argtypes=[W.HGDIOBJ];gdi.DeleteObject(region)

    def window_state(self,maximized=None):
        if maximized is not None:self.maximized=maximized
        self.window.run_js("window.dispatchEvent(new CustomEvent('prombee-window-state',{detail:"+json.dumps({'maximized':getattr(self,'maximized',False)})+"}))")

    def activate_editor(self):
        if not getattr(self.window,'native',None):return
        user,kernel=C.windll.user32,C.windll.kernel32
        user.GetForegroundWindow.restype=W.HWND
        user.GetWindowThreadProcessId.argtypes=[W.HWND,C.POINTER(W.DWORD)];user.GetWindowThreadProcessId.restype=W.DWORD
        for name in ('IsIconic','SetForegroundWindow','BringWindowToTop'):getattr(user,name).argtypes=[W.HWND]
        user.ShowWindow.argtypes=[W.HWND,C.c_int];user.AttachThreadInput.argtypes=[W.DWORD,W.DWORD,W.BOOL]
        kernel.GetCurrentThreadId.restype=W.DWORD
        hwnd=int(self.window.native.Handle.ToInt64());foreground=user.GetForegroundWindow()
        thread=user.GetWindowThreadProcessId(foreground,None) if foreground else 0
        current=kernel.GetCurrentThreadId();attached=False
        try:
            if thread and thread!=current:attached=bool(user.AttachThreadInput(current,thread,True))
            user.ShowWindow(hwnd,9 if user.IsIconic(hwnd) else 5)
            user.BringWindowToTop(hwnd);user.SetForegroundWindow(hwnd)
        finally:
            if attached:user.AttachThreadInput(current,thread,False)

    def toggle_maximize(self):
        target=not getattr(self,'maximized',False)
        if target:self.window.maximize()
        else:self.window.restore()
        self.window_state(target)

    def collapse(self,background=False,automatic=False):
        if not self.preferences.orb_enabled:
            self.window.minimize();return
        with self.lock:
            if self.mode!='editor' or not self.ready or (automatic and self.hidden_by_user):return
            if not self.orb_rect:
                x,y,w,h=self.rect(self.window)
                self.orb_rect=(x+w-ORB_WIDTH+70,y+h-ORB_HEIGHT+50,ORB_WIDTH,ORB_HEIGHT)
            self.background=background;self.hidden_by_user=False
            self.mode='orb';self.completed_switches+=1
            self.place(self.orb_rect)
            if background:
                user=C.windll.user32;user.ShowWindow.argtypes=[W.HWND,C.c_int]
                user.ShowWindow(int(self.orb.native.Handle.ToInt64()),4) # SW_SHOWNOACTIVATE
            else:self.orb.show()
            self.input_region(False);self.emit('show')
            if not background:self.window.hide()

    def open(self):
        with self.lock:
            if self.mode!='orb':
                if self.mode=='editor':self.window.show();self.activate_editor()
                return
            self.orb_rect=self.rect(self.orb);self.preferences.save_position(self.orb_rect);self.mode='editor';self.background=False;self.completed_switches+=1
            self.window.show();self.orb.hide();self.emit('pause')
            self.activate_editor()

    def hide(self):
        with self.lock:
            # Latch before any native calls. Showing then minimizing the editor can
            # briefly make it foreground; that must never re-enable a hidden orb.
            self.hidden_by_user=True
            self.preferences.set_orb_enabled(False)
            if self.mode=='orb':
                self.orb_rect=self.rect(self.orb);self.preferences.save_position(self.orb_rect)
            self.background=False;self.mode='editor'
            self.orb.hide();self.emit('pause')
            user=C.windll.user32
            user.ShowWindow.argtypes=[W.HWND,C.c_int]
            user.ShowWindow(int(self.window.native.Handle.ToInt64()),7) # SW_SHOWMINNOACTIVE
