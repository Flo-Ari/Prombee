"""Keep prompt text alongside file URLs instead of replacing the string item."""


def clipboard_text(text, paths):
    from AppKit import NSPasteboard, NSPasteboardItem, NSPasteboardTypeString, NSPasteboardTypeFileURL
    from Foundation import NSURL
    items=[]
    for path in paths or [None]:
        item=NSPasteboardItem.alloc().init()
        item.setString_forType_(text,NSPasteboardTypeString)
        if path is not None:item.setString_forType_(NSURL.fileURLWithPath_(str(path)).absoluteString(),NSPasteboardTypeFileURL)
        items.append(item)
    board=NSPasteboard.generalPasteboard();board.clearContents()
    if not board.writeObjects_(items):raise ValueError('无法写入系统剪贴板')
