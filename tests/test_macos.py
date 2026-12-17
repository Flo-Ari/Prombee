"""macOS adapter regressions using isolated data and native API doubles."""
import json
from pathlib import Path, PurePosixPath
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from prombee.adapters.macos.targets import MacTargets
ROOT=Path(__file__).resolve().parents[1]


class MacPackagingTests(unittest.TestCase):
    def test_mac_web_targets_use_safe_open_argument_lists(self):
        with patch('subprocess.run') as execute:
            execute.return_value.returncode=0;MacTargets().activate({'kind':'url','url':'https://example.com/a?q=1'})
            self.assertEqual(execute.call_args.args[0],['/usr/bin/open','https://example.com/a?q=1'])
            with self.assertRaises(ValueError):MacTargets().activate({'kind':'url','url':'file:///etc/passwd'})

    def test_mac_data_location_is_chosen_once_and_reused_without_mutating_app_bundle(self):
        from prombee.adapters.macos.data_location import resolve_mac_data
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);selected=root/'chosen';settings=root/'settings'
            choose=Mock(return_value=selected)
            self.assertEqual(resolve_mac_data(choose=choose,settings=settings),selected.resolve())
            choose.assert_called_once()
            again=Mock(side_effect=AssertionError('should not ask again'))
            self.assertEqual(resolve_mac_data(choose=again,settings=settings),selected.resolve())
            self.assertTrue((settings/'data-location.json').is_file())
    def test_mac_data_choice_can_be_cancelled_without_creating_data(self):
        from prombee.adapters.macos.data_location import resolve_mac_data
        with tempfile.TemporaryDirectory() as folder:
            settings=Path(folder)/'settings'
            self.assertIsNone(resolve_mac_data(choose=lambda:None,settings=settings))
            self.assertFalse(settings.exists())

    def test_mac_clipboard_keeps_text_on_each_file_representation(self):
        from types import SimpleNamespace
        from prombee.adapters.macos.clipboard import clipboard_text
        class Item:
            @classmethod
            def alloc(cls):return cls()
            def init(self):self.values={};return self
            def setString_forType_(self,value,kind):self.values[kind]=value
        class Board:
            def clearContents(self):self.items=[]
            def writeObjects_(self,items):self.items=items;return True
        board=Board()
        native=SimpleNamespace(NSPasteboard=SimpleNamespace(generalPasteboard=lambda:board),NSPasteboardItem=Item,
                               NSPasteboardTypeString='text',NSPasteboardTypeFileURL='file')
        foundation=SimpleNamespace(NSURL=SimpleNamespace(fileURLWithPath_=lambda path:SimpleNamespace(absoluteString=lambda:PurePosixPath(path).as_uri())))
        with patch.dict(sys.modules,{'AppKit':native,'Foundation':foundation}):
            clipboard_text('提示词原文',['/tmp/a.png','/tmp/含空格 文档.pdf'])
            self.assertEqual(board.items[0].values['text'],'提示词原文')
            self.assertNotIn('text',board.items[1].values)
            self.assertTrue(all(item.values['file'].startswith('file:///tmp/') for item in board.items))
            clipboard_text('', ['/tmp/a.png'])
            self.assertEqual(board.items[0].values, {'file':'file:///tmp/a.png'})
            clipboard_text('只有文字',[]);self.assertEqual(board.items[0].values,{'text':'只有文字'})


    def test_local_events_drag_with_pressed_event_and_keep_quit_on_close_save_path(self):
        from types import SimpleNamespace
        from prombee.adapters.macos.frame import CocoaFrame
        native_event=Mock();native_event.pressedMouseButtons.return_value=1
        native=SimpleNamespace(NSEvent=native_event,NSEventMaskKeyDown=1,NSEventMaskLeftMouseDown=2,
            NSEventTypeLeftMouseDown=10,NSEventTypeKeyDown=11,NSEventModifierFlagCommand=16)
        queued=[]
        helper=SimpleNamespace(callAfter=lambda fn:queued.append(fn))
        window=Mock();frame=CocoaFrame(window)
        with patch.dict(sys.modules,{'AppKit':native,'PyObjCTools':SimpleNamespace(AppHelper=helper)}):
            frame.install();native_event.addLocalMonitorForEventsMatchingMask_handler_.assert_not_called()
            queued.pop(0)();native_event.addLocalMonitorForEventsMatchingMask_handler_.assert_called_once_with(3,frame.handle)
            down=Mock();down.type.return_value=10;down.window.return_value=window.native
            self.assertIs(frame.handle(down),down)
            frame.drag();window.native.performWindowDragWithEvent_.assert_not_called()
            queued.pop(0)();window.native.performWindowDragWithEvent_.assert_called_once_with(down)
            native_event.pressedMouseButtons.return_value=0
            frame.drag();queued.pop(0)();self.assertEqual(window.native.performWindowDragWithEvent_.call_count,1)
            key=Mock();key.type.return_value=11;key.modifierFlags.return_value=16
            key.charactersIgnoringModifiers.return_value='s'
            self.assertIs(frame.handle(key),key);window.destroy.assert_not_called()
            for letter in ('q','w'):
                key.charactersIgnoringModifiers.return_value=letter
                self.assertIsNone(frame.handle(key))
            self.assertEqual(window.destroy.call_count,2)
            frame.close();native_event.removeMonitor_.assert_called_once()

    def test_clipboard_file_reader_ignores_non_file_urls(self):
        from types import SimpleNamespace
        from prombee.adapters.macos.clipboard import clipboard_files
        items=[SimpleNamespace(stringForType_=lambda kind,value=v:value) for v in ('file:///tmp/a.txt','https://example.com',None)]
        native=SimpleNamespace(NSPasteboard=SimpleNamespace(generalPasteboard=lambda:SimpleNamespace(pasteboardItems=lambda:items)),NSPasteboardTypeFileURL='file')
        foundation=SimpleNamespace(NSURL=SimpleNamespace(URLWithString_=lambda v:SimpleNamespace(isFileURL=lambda:v.startswith('file:'),path=lambda:'/tmp/a.txt')))
        with patch.dict(sys.modules,{'AppKit':native,'Foundation':foundation}):
            self.assertEqual(clipboard_files(),['/tmp/a.txt'])
    def test_close_save_returns_immediately_and_only_requests_one_flush(self):
        import threading
        from prombee.adapters.macos.frame import SaveBeforeClose
        window=Mock();entered=threading.Event();release=threading.Event();closed=threading.Event()
        def evaluate(script):
            self.assertNotEqual(threading.current_thread(),threading.main_thread())
            entered.set();release.wait(2)
        window.evaluate_js.side_effect=evaluate
        finish=Mock();guard=SaveBeforeClose(window,finish,closed,timeout=30)
        try:
            self.assertFalse(guard());self.assertTrue(entered.wait(1))
            self.assertFalse(guard());self.assertEqual(window.evaluate_js.call_count,1)
            closed.set();self.assertTrue(guard());finish.assert_not_called()
        finally:release.set();guard.cancel()

    def test_close_save_failure_and_timeout_still_finish(self):
        import threading
        from prombee.adapters.macos.frame import SaveBeforeClose
        for error in (True,False):
            with self.subTest(error=error):
                window=Mock();finished=threading.Event()
                if error:window.evaluate_js.side_effect=RuntimeError('web view unavailable')
                guard=SaveBeforeClose(window,finished.set,threading.Event(),timeout=.05)
                try:self.assertFalse(guard());self.assertTrue(finished.wait(1))
                finally:guard.cancel()
    def test_close_notification_is_one_way_and_has_no_destroyed_webview_reply(self):
        from types import SimpleNamespace
        from prombee.adapters.macos.frame import install_close_handler
        class Object:
            @classmethod
            def alloc(cls):return cls()
            def init(self):return self
        controller=Mock();view=Mock()
        view.configuration.return_value.userContentController.return_value=controller
        cocoa=SimpleNamespace(BrowserView=SimpleNamespace(instances={'editor':SimpleNamespace(webview=view)}))
        finished=Mock()
        with patch.dict(sys.modules,{'AppKit':SimpleNamespace(NSObject=Object),'webview':SimpleNamespace(),'webview.platforms':SimpleNamespace(),'webview.platforms.cocoa':cocoa}):
            actual,handler=install_close_handler(SimpleNamespace(uid='editor'),finished)
            self.assertIs(actual,controller)
            controller.addScriptMessageHandler_name_.assert_called_once_with(handler,'close')
            self.assertIsNone(handler.userContentController_didReceiveScriptMessage_(None,None))
            finished.assert_called_once_with()
