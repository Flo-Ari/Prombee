"""App-local Cocoa events: native header dragging and save-aware Cmd-Q/Cmd-W."""


class CocoaFrame:
    def __init__(self, window):
        self.window = window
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
                self.window.destroy()  # Runs the shared asynchronous close-save handler.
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
