"""The Desktops connector's hands: this PC's screen, mouse and keyboard.

desktop/connectors.js runs this once per action, and only while the user has the
Desktops connector switched on in the Vormir window.

  desk.py screenshot OUT.png [MAX_WIDTH]   prints {"width", "height", "scale"}
  desk.py click X Y [left|right] [1|2]     X, Y in screen pixels
  desk.py type                             the text comes on stdin
  desk.py key COMBO                        e.g. ctrl+s, alt+tab, win+h, enter
"""
from __future__ import annotations

import ctypes
import json
import sys
import time
from ctypes import wintypes

user32 = ctypes.WinDLL("user32", use_last_error=True)
user32.SetProcessDPIAware()          # coordinates and captures in physical pixels

INPUT_MOUSE, INPUT_KEYBOARD = 0, 1
KEYEVENTF_KEYUP, KEYEVENTF_UNICODE = 0x2, 0x4
MOUSE_FLAGS = {"left": (0x2, 0x4), "right": (0x8, 0x10)}
VK = {
    "ctrl": 0x11, "control": 0x11, "shift": 0x10, "alt": 0x12, "win": 0x5B, "cmd": 0x5B,
    "enter": 0x0D, "return": 0x0D, "tab": 0x09, "esc": 0x1B, "escape": 0x1B, "space": 0x20,
    "backspace": 0x08, "delete": 0x2E, "del": 0x2E, "insert": 0x2D, "home": 0x24, "end": 0x23,
    "pageup": 0x21, "pagedown": 0x22, "up": 0x26, "down": 0x28, "left": 0x25, "right": 0x27,
    **{f"f{i}": 0x6F + i for i in range(1, 13)},
}


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [("dx", wintypes.LONG), ("dy", wintypes.LONG), ("mouseData", wintypes.DWORD),
                ("dwFlags", wintypes.DWORD), ("time", wintypes.DWORD), ("dwExtraInfo", ctypes.c_size_t)]


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [("wVk", wintypes.WORD), ("wScan", wintypes.WORD), ("dwFlags", wintypes.DWORD),
                ("time", wintypes.DWORD), ("dwExtraInfo", ctypes.c_size_t)]


class HARDWAREINPUT(ctypes.Structure):
    _fields_ = [("uMsg", wintypes.DWORD), ("wParamL", wintypes.WORD), ("wParamH", wintypes.WORD)]


class _UNION(ctypes.Union):
    _fields_ = [("mi", MOUSEINPUT), ("ki", KEYBDINPUT), ("hi", HARDWAREINPUT)]


class INPUT(ctypes.Structure):
    _fields_ = [("type", wintypes.DWORD), ("u", _UNION)]


def _send(events: list[INPUT]) -> None:
    arr = (INPUT * len(events))(*events)
    sent = user32.SendInput(len(events), arr, ctypes.sizeof(INPUT))
    if sent != len(events):
        raise OSError(f"Windows refused the input (error {ctypes.get_last_error()})")


def _key(vk: int = 0, scan: int = 0, flags: int = 0) -> INPUT:
    return INPUT(type=INPUT_KEYBOARD, u=_UNION(ki=KEYBDINPUT(vk, scan, flags, 0, 0)))


def _mouse(flags: int) -> INPUT:
    return INPUT(type=INPUT_MOUSE, u=_UNION(mi=MOUSEINPUT(0, 0, 0, flags, 0, 0)))


def screenshot(out: str, max_width: int = 1600) -> dict:
    from PIL import ImageGrab

    img = ImageGrab.grab()
    scale = min(1.0, max_width / img.width)
    if scale < 1.0:
        img = img.resize((round(img.width * scale), round(img.height * scale)))
    img.save(out, "PNG")
    return {"width": img.width, "height": img.height, "scale": scale}


def click(x: int, y: int, button: str = "left", count: int = 1) -> dict:
    if button not in MOUSE_FLAGS:
        raise ValueError("button must be left or right")
    if not user32.SetCursorPos(int(x), int(y)):
        raise OSError("could not move the pointer")
    down, up = MOUSE_FLAGS[button]
    for _ in range(max(1, min(int(count), 3))):
        _send([_mouse(down), _mouse(up)])
        time.sleep(0.05)
    return {"clicked": [int(x), int(y)], "button": button}


def type_text(text: str) -> dict:
    events: list[INPUT] = []
    data = text.replace("\r\n", "\n").encode("utf-16-le")
    for i in range(0, len(data), 2):
        code = int.from_bytes(data[i:i + 2], "little")
        if code == 0x0A:                      # a new line is the Enter key, not a character
            events += [_key(vk=VK["enter"]), _key(vk=VK["enter"], flags=KEYEVENTF_KEYUP)]
            continue
        events += [_key(scan=code, flags=KEYEVENTF_UNICODE),
                   _key(scan=code, flags=KEYEVENTF_UNICODE | KEYEVENTF_KEYUP)]
    for start in range(0, len(events), 200):
        _send(events[start:start + 200])
    return {"typed": len(text)}


def key(combo: str) -> dict:
    codes = []
    for part in combo.lower().replace(" ", "").split("+"):
        if part in VK:
            codes.append(VK[part])
        elif len(part) == 1 and part.isalnum():
            codes.append(ord(part.upper()))
        else:
            raise ValueError(f"unknown key: {part}")
    _send([_key(vk=c) for c in codes] + [_key(vk=c, flags=KEYEVENTF_KEYUP) for c in reversed(codes)])
    return {"pressed": combo}


def main(argv: list[str]) -> None:
    if not argv:
        raise SystemExit(__doc__)
    cmd, args = argv[0], argv[1:]
    if cmd == "screenshot":
        result = screenshot(args[0], int(args[1]) if len(args) > 1 else 1600)
    elif cmd == "click":
        result = click(int(args[0]), int(args[1]), *(args[2:3] or ["left"]),
                       *([int(args[3])] if len(args) > 3 else []))
    elif cmd == "type":
        result = type_text(sys.stdin.read())
    elif cmd == "key":
        result = key(args[0])
    else:
        raise SystemExit(f"unknown command: {cmd}")
    print(json.dumps(result))


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except Exception as exc:          # the caller shows this to Helios as the tool's error
        print(json.dumps({"error": str(exc)}))
        sys.exit(1)
