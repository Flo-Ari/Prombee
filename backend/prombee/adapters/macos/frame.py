"""App-local Cocoa events: native header dragging and save-aware Cmd-Q/Cmd-W."""


class CocoaFrame:
    def __init__(self, window, request_close=None):
        self.window = window
        self.request_close = request_close or window.destroy
        self.press = None
        self.monitor = None

    def install(self):
        from PyObjCTools import AppHelper
        AppHelper.callAfter(self._install)

    def _install(self):
        from AppKit import NSEvent, NSEventMaskKeyDown, NSEventMaskLeftMouseDown
        self.monitor = NSEvent.addLocalMonitorForEventsMatchingMask_handler_(
            NSEventMaskKeyDown | NSEventMaskLeftMouseDown, self.handle)

    def handle(self, event):
        from AppKit import NSEventTypeLeftMouseDown, NSEventTypeKeyDown, NSEventModifierFlagCommand
        if event.type() == NSEventTypeLeftMouseDown and event.window() == self.window.native:
            self.press = event
        if event.type() == NSEventTypeKeyDown and event.modifierFlags() & NSEventModifierFlagCommand:
            if str(event.charactersIgnoringModifiers()).lower() in ('q', 'w'):
                self.request_close()
                return None
        return event

    def drag(self):
        from AppKit import NSEvent
        from PyObjCTools import AppHelper
        def begin():
            if self.press is not None and NSEvent.pressedMouseButtons() & 1:
                self.window.native.performWindowDragWithEvent_(self.press)
        AppHelper.callAfter(begin)

    def close(self):
        if self.monitor is not None:
            from AppKit import NSEvent
            NSEvent.removeMonitor_(self.monitor)
            self.monitor = None


class SaveBeforeClose:
    """Return to Cocoa immediately while the editor flushes its draft."""
    def __init__(self, window, finished, closed, timeout=8):
        import threading
        self.window, self.finished, self.closed = window, finished, closed
        self.timeout = timeout
        self.lock = threading.Lock()
        self.requested = False
        self.timer = None

    def __call__(self):
        import threading
        if self.closed.is_set(): return True
        with self.lock:
            if not self.requested:
                self.requested = True
                self.timer = threading.Timer(self.timeout, self.finished)
                self.timer.daemon = True
                self.timer.start()
                threading.Thread(target=self.request_save, daemon=True, name='prombee-close-save').start()
        return False

    def request_save(self):
        try:
            self.window.evaluate_js("window.dispatchEvent(new Event('prombee-close'))")
        except Exception:
            self.finished()

    def cancel(self):
        if self.timer is not None: self.timer.cancel()
