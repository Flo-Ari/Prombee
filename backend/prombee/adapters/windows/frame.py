"""Native resize borders and shell snapping around the custom editor header.

Keep WS_THICKFRAME/WS_MAXIMIZEBOX and a native non-client border. Header drags
use WM_NCLBUTTONDOWN, so Windows owns the move/resize loop and Snap Assist.
"""
import ctypes as C
from ctypes import wintypes as W


def resize_hit(x, y, width, height, border):
    if not (0 <= x < width and 0 <= y < height): return 0
    left, right = x < border, x >= width - border
    top, bottom = y < border, y >= height - border
    if top: return 13 if left else 14 if right else 12
    if bottom: return 16 if left else 17 if right else 15
    return 10 if left else 11 if right else 0


class NativeFrame:
    def __init__(self, window):
        self.window = window
        self.callback = None

    def install(self):
        # Subclass installation must happen on the window's owning UI thread.
        from System import Action
        if self.window.native.InvokeRequired:
            self.window.native.Invoke(Action(self._install))
        else:
            self._install()

    def _install(self):
        if self.callback is not None: return
        # Keep signatures private: pywebview passes None for ignored integer
        # SetWindowPos arguments, which strict signatures on windll would break.
        user = C.WinDLL('user32', use_last_error=True)
        controls = C.WinDLL('comctl32', use_last_error=True)
        hwnd = int(self.window.native.Handle.ToInt64())
        proc_type = C.WINFUNCTYPE(C.c_ssize_t, W.HWND, W.UINT, W.WPARAM, W.LPARAM, C.c_size_t, C.c_size_t)
        controls.SetWindowSubclass.argtypes = [W.HWND, proc_type, C.c_size_t, C.c_size_t]
        controls.SetWindowSubclass.restype = W.BOOL
        controls.RemoveWindowSubclass.argtypes = [W.HWND, proc_type, C.c_size_t]
        controls.DefSubclassProc.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPARAM]
        controls.DefSubclassProc.restype = C.c_ssize_t
        user.GetWindowRect.argtypes = [W.HWND, C.POINTER(W.RECT)]
        user.IsZoomed.argtypes = [W.HWND]
        user.GetDpiForWindow.argtypes = [W.HWND]
        user.GetWindowLongW.argtypes = [W.HWND, C.c_int]
        user.SetWindowLongW.argtypes = [W.HWND, C.c_int, C.c_long]
        user.SetWindowPos.argtypes = [W.HWND, W.HWND, C.c_int, C.c_int, C.c_int, C.c_int, W.UINT]
        user.MonitorFromWindow.argtypes = [W.HWND, W.DWORD]
        user.MonitorFromWindow.restype = W.HANDLE
        class MonitorInfo(C.Structure):
            _fields_ = [('size', W.DWORD), ('monitor', W.RECT), ('work', W.RECT), ('flags', W.DWORD)]
        user.GetMonitorInfoW.argtypes = [W.HANDLE, C.POINTER(MonitorInfo)]

        @proc_type
        def procedure(handle, message, wp, lp, identifier, reference):
            if message == 0x82:  # WM_NCDESTROY
                controls.RemoveWindowSubclass(handle, self.callback, 1)
            elif message == 0x83 and wp:  # first RECT of NCCALCSIZE_PARAMS
                rect = C.cast(lp, C.POINTER(W.RECT)).contents
                if user.IsZoomed(handle):
                    info = MonitorInfo(size=C.sizeof(MonitorInfo))
                    if user.GetMonitorInfoW(user.MonitorFromWindow(handle, 2), C.byref(info)):
                        rect.left, rect.top, rect.right, rect.bottom = info.work.left, info.work.top, info.work.right, info.work.bottom
                else:
                    border = max(4, round(6 * (user.GetDpiForWindow(handle) or 96) / 96))
                    rect.left += border; rect.top += border
                    rect.right -= border; rect.bottom -= border
                return 0
            elif message == 0x84 and not user.IsZoomed(handle):
                rect = W.RECT()
                if user.GetWindowRect(handle, C.byref(rect)):
                    x, y = C.c_short(lp & 0xffff).value, C.c_short((lp >> 16) & 0xffff).value
                    hit = resize_hit(x - rect.left, y - rect.top, rect.right - rect.left, rect.bottom - rect.top,
                                     max(4, round(6 * (user.GetDpiForWindow(handle) or 96) / 96)))
                    if hit: return hit
            return controls.DefSubclassProc(handle, message, wp, lp)

        self.callback = procedure  # retain the ctypes callback for the HWND lifetime
        if not controls.SetWindowSubclass(hwnd, procedure, 1, 0):
            self.callback = None
            raise OSError('无法初始化 Windows 窗口边框')
        style = user.GetWindowLongW(hwnd, -16)
        user.SetWindowLongW(hwnd, -16, style | 0x00040000 | 0x00010000 | 0x00020000 | 0x00080000 | 0x00C00000)
        user.SetWindowPos(hwnd, None, 0, 0, 0, 0, 0x0027)  # FRAMECHANGED, no move/size/z-order
