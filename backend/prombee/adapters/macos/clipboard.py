"""Keep prompt text alongside file URLs instead of replacing the string item."""


def clipboard_text(text, paths):
    from AppKit import NSPasteboard, NSPasteboardItem, NSPasteboardTypeString, NSPasteboardTypeFileURL
    from Foundation import NSURL
    items=[]
    for index, path in enumerate(paths or [None]):
        item=NSPasteboardItem.alloc().init()
        if index == 0 and (text or path is None): item.setString_forType_(text,NSPasteboardTypeString)
        if path is not None:item.setString_forType_(NSURL.fileURLWithPath_(str(path)).absoluteString(),NSPasteboardTypeFileURL)
        items.append(item)
    board=NSPasteboard.generalPasteboard();board.clearContents()
    if not board.writeObjects_(items):raise ValueError('无法写入系统剪贴板')


def clipboard_files():
    from AppKit import NSPasteboard, NSPasteboardTypeFileURL
    from Foundation import NSURL
    paths=[]
    for item in NSPasteboard.generalPasteboard().pasteboardItems() or []:
        value=item.stringForType_(NSPasteboardTypeFileURL)
        if value:
            url=NSURL.URLWithString_(value)
            if url and url.isFileURL():paths.append(str(url.path()))
    return paths
