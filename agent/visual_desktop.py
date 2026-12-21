import ctypes
from ctypes import wintypes

user32 = ctypes.WinDLL("user32", use_last_error=True)
user32.OpenInputDesktop.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
user32.OpenInputDesktop.restype = wintypes.HANDLE
user32.GetUserObjectInformationW.argtypes = (wintypes.HANDLE, ctypes.c_int, wintypes.LPVOID, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD))
user32.CloseDesktop.argtypes = (wintypes.HANDLE,)
desktop = user32.OpenInputDesktop(0, False, 1)
if desktop:
    try:
        name = ctypes.create_unicode_buffer(64)
        needed = wintypes.DWORD()
        if user32.GetUserObjectInformationW(desktop, 2, name, ctypes.sizeof(name), ctypes.byref(needed)):
            print(name.value)
    finally:
        user32.CloseDesktop(desktop)
