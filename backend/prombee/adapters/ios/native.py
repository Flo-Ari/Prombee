"""UIKit operations are marshalled to the main loop; HTTP workers never touch UI."""
import asyncio
import json
from pathlib import Path
import shutil
import threading
from urllib.parse import urlsplit
from uuid import uuid4
from rubicon.objc import ObjCClass, ObjCInstance, objc_method, ns_from_py

NSObject=ObjCClass('NSObject')
NSURL=ObjCClass('NSURL')


class PrombeeDocumentDelegate(NSObject):
    @objc_method
    def documentPicker_didPickDocumentsAtURLs_(self, controller:ObjCInstance, urls:ObjCInstance) -> None:
        self.owner.complete(urls.firstObject)
    @objc_method
    def documentPickerWasCancelled_(self, controller:ObjCInstance) -> None:
        self.owner.complete(None)


class IOSNative:
    def __init__(self,app,data):
        self.app,self.data=app,Path(data)
        self.loop=app.loop
        self.pending=None
        self.exports=[]
        self.delegate=PrombeeDocumentDelegate.alloc().init();self.delegate.owner=self
        self.picker=None

    def ui(self,function):
        async def invoke(): return function()
        return asyncio.run_coroutine_threadsafe(invoke(),self.loop).result(timeout=30)

    def applications(self):
        # iOS has no API to enumerate installed applications. Only explicit web destinations are offered.
        return '[]'

    def launchPackage(self,identifier): return 'iOS 请使用网页地址作为跳转目标'

    def openUrl(self,url):
        parsed=urlsplit(url)
        if parsed.scheme not in ('http','https') or not parsed.hostname:return '网页地址无效'
        self.ui(lambda:ObjCClass('UIApplication').sharedApplication.openURL_options_completionHandler_(NSURL.URLWithString_(url),ns_from_py({}),None))
        return ''

    def complete(self,url):
        pending=self.pending
        if not pending:return
        try:
            if url:
                access=url.startAccessingSecurityScopedResource()
                try:
                    source=Path(str(url.path))
                    if pending['export']: pending['path']=str(source)
                    else:
                        target=self.data/'imports'/uuid4().hex/source.name
                        target.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(source,target)
                        pending['path']=str(target)
                finally:
                    if access:url.stopAccessingSecurityScopedResource()
        except Exception as error:pending['error']=str(error)
        finally:pending['event'].set();self.picker=None

    def document(self,export=None):
        if self.pending:raise ValueError('文件选择器已打开')
        pending={'event':threading.Event(),'path':'','error':'','export':export is not None}
        self.pending=pending
        def present():
            controller=ObjCClass('UIDocumentPickerViewController')
            self.picker=(controller.alloc().initForExportingURLs_asCopy_(ns_from_py([NSURL.fileURLWithPath_(str(export))]),True) if export else
                         controller.alloc().initWithDocumentTypes_inMode_(ns_from_py(['public.item']),0))
            self.picker.delegate=self.delegate
            window=self.app.main_window._impl.native
            view=window.rootViewController
            while view.presentedViewController:view=view.presentedViewController
            view.presentViewController_animated_completion_(self.picker,True,None)
        try:
            self.ui(present)
            if not pending['event'].wait(300):raise ValueError('文件选择超时，请重试')
            if pending['error']:raise ValueError(pending['error'])
            return pending['path']
        finally:self.pending=None

    def pick(self,kind,initial):
        if kind in ('save','saveAttachment'):
            target=self.data/'exports'/uuid4().hex/Path(initial or '提示词.txt').name
            target.parent.mkdir(parents=True,exist_ok=True)
            self.exports.append(target)
            return str(target)
        return self.document()

    def flushExports(self):
        while self.exports:
            path=self.exports.pop(0)
            if path.is_file(): self.document(path)

    def copy(self,text,paths):
        files=json.loads(paths)
        def write():
            ObjCClass('NSBundle').bundleWithPath_('/System/Library/Frameworks/UniformTypeIdentifiers.framework').load()
            items=[{'public.utf8-plain-text':text}]
            for path in files:
                file=Path(path)
                data=ObjCClass('NSData').dataWithContentsOfFile_(str(file))
                kind=ObjCClass('UTType').typeWithFilenameExtension_(file.suffix.lstrip('.'))
                items.append({'public.utf8-plain-text':text,str(kind.identifier) if kind else 'public.data':data})
            ObjCClass('UIPasteboard').generalPasteboard.setItems_(ns_from_py(items))
        self.ui(write)
