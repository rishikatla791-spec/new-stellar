"""Drives one Microsoft Paint window with the real mouse: draws a stroke plan, one colour at a time.

  py -3.12 paint.py windows                              list the open Paint windows and their handles
  py -3.12 paint.py layout --hwnd H                      where this window's controls and canvas are
  py -3.12 paint.py check PLAN --hwnd H                  does the plan fit, how long will it take, layer by layer (no mouse)
  py -3.12 paint.py marks --hwnd H                       draw calibration marks (widths 1-16, greys, colours)
  py -3.12 paint.py draw PLAN --hwnd H [--at X,Y] [--from I] [--to J] [--pace .001] [--hand-back]
  py -3.12 paint.py grab PLAN OUT.png --hwnd H [--at X,Y]   save the canvas where PLAN was drawn, pixel for pixel (no mouse)

PLAN is .json or .json.gz: {"width", "height", "groups": [{"layer": name, "size": brush px, "color": "rrggbb",
"strokes": [[[x, y], ...], ...]}, ...]} in picture pixels, or just the list of groups. --at is where the picture's top
left corner goes on the canvas. Left out, the picture is centred by its width and height, so a second plan of the same
picture lands in the same place; a bare list has no size, so it needs --at.
The first time a colour is used with a brush of 4 px or more, the canvas is read back to see that the colour arrived.
It draws only while that window is in front, waits up to 5 minutes if it is not, and stops on Esc. Vormir adds
--hand-back: it also stops when the user moves or clicks the real mouse, and lets go and ends when its stdin closes, so
it can't outlive Vormir. Without it, a moved mouse only spoils a stroke.
"""
import argparse, ctypes as C, gzip, json, os, subprocess, sys, threading, time
from ctypes import wintypes as W

import cv2
import numpy as np

user32, gdi32 = C.windll.user32, C.windll.gdi32
user32.SetProcessDpiAwarenessContext(C.c_void_p(-4))      # real pixels, whatever the display scaling
C.windll.winmm.timeBeginPeriod(1)                         # lets sleep() wait about 1 ms instead of 15
user32.GetForegroundWindow.restype = W.HWND
user32.GetDC.restype = W.HDC
user32.GetDpiForWindow.argtypes = [W.HWND]
user32.GetWindowRect.argtypes = [W.HWND, C.POINTER(W.RECT)]
gdi32.GetPixel.argtypes = [W.HDC, C.c_int, C.c_int]
SCREEN = user32.GetSystemMetrics(0), user32.GetSystemMetrics(1)
DC = user32.GetDC(None)
MOVED = 40                                                # px of real mouse movement within a second: the user wants it
TASKBAR = 48                                              # at 100 % scaling: it can slide over the canvas
# Seconds, fitted to the log of a real 3,748-stroke run on a 1920x1080 laptop (it predicted 214 s of 214 s).
COST = dict(colour=1.14, size=.61, stroke=.0116, point=.00145)


class Stop(RuntimeError):
    pass


# ---------------------------------------------------------------- mouse and keys
class MI(C.Structure):
    _fields_ = [("dx", W.LONG), ("dy", W.LONG), ("data", W.DWORD), ("flags", W.DWORD), ("time", W.DWORD), ("extra", C.c_size_t)]
class KI(C.Structure):
    _fields_ = [("vk", W.WORD), ("scan", W.WORD), ("flags", W.DWORD), ("time", W.DWORD), ("extra", C.c_size_t)]
class _U(C.Union):
    _fields_ = [("mi", MI), ("ki", KI)]
class INPUT(C.Structure):
    _fields_ = [("type", W.DWORD), ("u", _U)]

MOVE, DOWN, UP = 0, 2, 4
SENDING = threading.RLock()

def _send(i):
    with SENDING:
        user32.SendInput(1, C.byref(i), C.sizeof(INPUT))

def mouse(x, y, button=MOVE):
    """0x8001 = absolute move on the primary screen, whose width and height are 65536 units."""
    _send(INPUT(0, _U(mi=MI(int(round((x + .5) * 65536 / SCREEN[0])), int(round((y + .5) * 65536 / SCREEN[1])), 0, 0x8001 | button, 0, 0))))

def key(vk=0, char=0, up=0):
    """A virtual key, or a character typed as itself whatever the keyboard layout."""
    _send(INPUT(1, _U(ki=KI(vk, char, (4 if char else 0) | (2 if up else 0), 0, 0))))

def pointer():
    p = W.POINT(); user32.GetCursorPos(C.byref(p)); return p.x, p.y

def pixel(x, y):
    v = gdi32.GetPixel(DC, int(x), int(y))
    return v & 255, v >> 8 & 255, v >> 16 & 255


# ---------------------------------------------------------------- giving the mouse back (--hand-back)
class MSLL(C.Structure):
    _fields_ = [("pt", W.POINT), ("data", W.DWORD), ("flags", W.DWORD), ("time", W.DWORD), ("extra", C.c_size_t)]
HOOK = C.WINFUNCTYPE(C.c_ssize_t, C.c_int, W.WPARAM, C.POINTER(MSLL))

class Takeover:
    """Notices the user's own mouse. Comparing places can't: the script puts the pointer back every millisecond. Windows
    marks what SendInput sends as injected, so whatever comes without that mark is a real hand on a real mouse."""
    def __init__(self):
        self.taken, self.on, self.went, self.since = threading.Event(), threading.Event(), 0, 0
        threading.Thread(target=self.watch, daemon=True).start()
        if not self.on.wait(5) or not self.hook:
            raise Stop("could not watch for the user's mouse")

    def watch(self):
        user32.SetWindowsHookExW.restype = W.HHOOK
        user32.CallNextHookEx.argtypes = [W.HHOOK, C.c_int, W.WPARAM, C.POINTER(MSLL)]
        self.seen = HOOK(self.see); self.hook = user32.SetWindowsHookExW(14, self.seen, None, 0); self.on.set()
        msg = W.MSG()
        while user32.GetMessageW(C.byref(msg), None, 0, 0) > 0:
            pass

    def see(self, code, what, at):
        if code == 0 and not at.contents.flags & 1:
            e = at.contents
            self.real(what, (e.pt.x, e.pt.y), pointer(), time.time())
        return user32.CallNextHookEx(None, code, what, at)

    def real(self, what, to, now, t):
        if t - self.since > 1:                              # a nudge of the table adds up to nothing
            self.went, self.since = 0, t
        self.went += abs(to[0] - now[0]) + abs(to[1] - now[1])
        if what != 0x200 or self.went > MOVED:              # 0x200 is a move: anything else is a click or the wheel
            self.taken.set()

def lifeline():
    """Ends this process, hands off the mouse and Ctrl, when stdin closes: Vormir stopped it, quit or crashed."""
    def wait():
        sys.stdin.buffer.read()
        with SENDING:                                       # nothing can press the button again after this
            mouse(*pointer(), UP); key(0x11, up=1); os._exit(1)
    threading.Thread(target=wait, daemon=True).start()


# ---------------------------------------------------------------- finding things
def powershell(code):
    r = subprocess.run(["powershell", "-NoProfile", "-Command", "[Console]::OutputEncoding=[Text.Encoding]::UTF8;" + code],
                       stdin=subprocess.DEVNULL, capture_output=True, text=True, encoding="utf-8", creationflags=0x08000000)
    if r.stderr.strip():
        raise Stop("PowerShell: " + r.stderr.strip()[:300])
    return r.stdout.strip()

def windows():
    return powershell("Get-Process mspaint -ErrorAction SilentlyContinue | Sort-Object StartTime | % { \"$($_.MainWindowHandle)  started $($_.StartTime.ToString('HH:mm:ss'))  $($_.MainWindowTitle)\" }")

UIA = """Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$w=[Windows.Automation.AutomationElement]::FromHandle([IntPtr]%d)
"""

def layout(hwnd):
    """Reads the controls' places. The colour box is not read: opening it through UI Automation froze
    Paint's answers for over a minute. It is always centred in the window, so its places are worked out."""
    raw = powershell(UIA % hwnd + """$w.FindAll('Descendants',[Windows.Automation.Condition]::TrueCondition) | % { $c=$_.Current
      $n = if($c.AutomationId -eq 'image'){'canvas'} elseif($c.AutomationId -eq 'BrushesSplitButton'){'brush'} elseif($c.Name -match '^Edit colou?rs$'){'colours'} elseif($c.AutomationId -eq 'CanvasSizeTextBlock'){'text:'+$c.Name} elseif($c.AutomationId -eq 'ZoomSliderControl'){'zoom:'+$_.GetCurrentPattern([Windows.Automation.RangeValuePattern]::Pattern).Current.Value}
      if($n){ $r=$c.BoundingRectangle; "$n|$([int]$r.X)|$([int]$r.Y)|$([int]$r.Width)|$([int]$r.Height)" } }""")
    found = {}
    for line in raw.splitlines():
        n, *r = line.split("|")
        found[n.split(":")[0]] = (n.split(":", 1)[1] if ":" in n else None, *map(int, r))
    missing = {"canvas", "brush", "colours"} - set(found)
    if missing:
        raise Stop(f"could not find {sorted(missing)}: is the window maximised and the ribbon open?")
    box = lambda n: found[n][1:]
    rect = W.RECT(); user32.GetWindowRect(hwnd, C.byref(rect))
    s = user32.GetDpiForWindow(hwnd) / 96
    left, right = max(0, rect.left), min(SCREEN[0], rect.right)
    cx, cy = (left + right) / 2, (max(0, rect.top) + round(23.2 * s) + min(SCREEN[1], rect.bottom)) / 2
    # Measured at 125 %: OK (764,909), Cancel (1155,909), hex field (1100,253), box centred on (960,554).
    place = lambda dx, dy: (round(cx + dx / 1.25 * s), round(cy + dy / 1.25 * s))
    bx, by, bw, bh = box("brush"); ex, ey, ew, eh = box("colours"); x, y, w, h = box("canvas")
    return dict(scale=s, zoom=float(found["zoom"][0]) if "zoom" in found else None, size=found.get("text", ("?",))[0],
                canvas=(x, y, w, h), bottom=min(y + h, SCREEN[1] - round(TASKBAR * s)),
                brush=(bx + bw // 2 - 1, by + round(16 * s)), brush_edge=(bx + round(33 * s), by - round(3 * s), by + round(5 * s)),
                colours=(ex + ew // 2, ey + eh // 2), ok=place(-196, 355), ok_probe=place(-340, 355), cancel=place(195, 355), hex=place(140, -301),
                park=(bx + bw // 2, SCREEN[1] - round(28 * s)))


def grab(hwnd, x, y, w, h):
    """This part of the screen as the window itself shows it, even where another window or the taskbar lies over it."""
    rect = W.RECT(); user32.GetWindowRect(hwnd, C.byref(rect)); fw, fh = rect.right - rect.left, rect.bottom - rect.top
    for f in (gdi32.CreateCompatibleDC, gdi32.CreateCompatibleBitmap, gdi32.SelectObject): f.restype = C.c_void_p
    mem = C.c_void_p(gdi32.CreateCompatibleDC(W.HDC(DC))); bmp = C.c_void_p(gdi32.CreateCompatibleBitmap(W.HDC(DC), fw, fh)); old = C.c_void_p(gdi32.SelectObject(mem, bmp))
    try:
        if not bmp.value or not user32.PrintWindow(W.HWND(hwnd), mem, 2):      # 2: also what the graphics card draws, as Paint's canvas
            raise Stop("Windows could not picture the Paint window")
        head = (C.c_uint32 * 10)(40, fw, C.c_uint32(-fh).value, 1 | 32 << 16); im = np.zeros((fh, fw, 4), np.uint8)
        gdi32.GetDIBits(mem, bmp, 0, fh, im.ctypes.data_as(C.c_void_p), head, 0)
    finally:
        gdi32.SelectObject(mem, old); gdi32.DeleteObject(bmp); gdi32.DeleteDC(mem)
    x, y = x - rect.left, y - rect.top
    if x < 0 or y < 0 or x + w > fw or y + h > fh: raise Stop("the drawing isn't inside the Paint window now: is it minimised, or was it resized?")
    return im[y:y + h, x:x + w, :3].copy()


# ---------------------------------------------------------------- the hand
class Hand:
    def __init__(self, hwnd, at=None, pace=.001, verify=True, takeover=None):
        self.hwnd, self.pace, self.verify, self.takeover, self.L = hwnd, pace, verify, takeover, layout(hwnd)
        x, y, w, h = self.L["canvas"]
        if self.L["zoom"] not in (None, 100.0):
            raise Stop(f"zoom is {self.L['zoom']} %: set it to 100 % so that a picture pixel is a screen pixel")
        self.at = at
        self.view = w, self.L["bottom"] - y
        self.origin = (x + at[0], y + at[1]) if at else None

    def fit(self, plan, picture=None):
        """Refuses a plan that would draw outside the visible canvas: those clicks would land on Paint or the taskbar."""
        if not any(g["strokes"] for g in plan): raise Stop("this plan has no strokes")
        pts = np.array([q for g in plan for s in g["strokes"] for q in s], float)
        (x0, y0), (x1, y1) = pts.min(0), pts.max(0); vw, vh = self.view
        if not self.origin:
            if not picture:
                raise Stop("this plan doesn't say how big its picture is: give --at X,Y")
            self.at = (vw - picture[0]) // 2, (vh - picture[1]) // 2
            self.origin = self.L["canvas"][0] + self.at[0], self.L["canvas"][1] + self.at[1]
        ax, ay = self.at
        if ax + x0 < 0 or ay + y0 < 0 or ax + x1 > vw or ay + y1 > vh:
            raise Stop(f"the plan covers x {x0:.0f}..{x1:.0f}, y {y0:.0f}..{y1:.0f}; at {self.at} it leaves the {vw}x{vh} pixels in view. "
                       f"Picture width + X may be at most {vw}, height + Y at most {vh}")

    def front(self):
        return user32.GetForegroundWindow() == self.hwnd

    def taken(self):
        if self.takeover and self.takeover.taken.is_set():
            raise Stop("the user moved the mouse")

    def check(self):
        if user32.GetAsyncKeyState(0x1B) & 0x8001:
            raise Stop("Esc pressed")
        self.taken()
        if self.front():
            return
        t = time.time()
        while not self.front():
            if time.time() - t > 300 or user32.GetAsyncKeyState(0x1B) & 0x8001:
                raise Stop("Paint is not in front")
            self.taken(); time.sleep(.2)
        time.sleep(.5)

    def until(self, test, seconds=20):
        t = time.time()
        while not test():
            self.check()
            if time.time() - t > seconds:
                return False
            time.sleep(.03)
        return True

    def click(self, at):
        self.check(); mouse(*at); time.sleep(.04); mouse(*at, DOWN); time.sleep(.03); mouse(*at, UP); time.sleep(.05)

    def box_open(self):
        """The colour box's OK button is bright blue: the only certain sign that the box has really opened."""
        r, g, b = pixel(*self.L["ok_probe"])
        return b > 200 and g > 140 and r < 130

    def brush_held(self):
        x, y0, y1 = self.L["brush_edge"]
        return any(b > 170 and g > 110 and r < 120 for r, g, b in (pixel(x, y) for y in range(y0, y1)))

    def ready(self):
        """Colour box closed and the brush in hand. Without this a stray key once picked up the eraser."""
        if self.box_open():
            self.click(self.L["cancel"]); self.until(lambda: not self.box_open())
        for _ in range(3):
            if self.brush_held():
                return
            self.click(self.L["brush"]); mouse(*self.L["park"]); self.until(self.brush_held, 4)
        if not self.brush_held():
            raise Stop("could not pick up the brush")

    def colour(self, hexa):
        self.click(self.L["colours"])
        if not self.until(self.box_open):                  # Paint may still be finishing strokes: wait for it
            raise Stop("the colour box did not open")
        time.sleep(.22); self.check(); self.click(self.L["hex"])
        key(0x11); key(0x41); key(0x41, up=1); key(0x11, up=1); time.sleep(.03)          # Ctrl+A
        for c in "#" + hexa:
            key(char=ord(c)); key(char=ord(c), up=1); time.sleep(.004)
        time.sleep(.06); key(9); key(9, up=1); time.sleep(.08)                           # Tab: takes the value
        self.click(self.L["ok"])
        if not self.until(lambda: not self.box_open()):
            raise Stop("the colour box did not close")
        time.sleep(.18)

    def size(self, px):
        got = powershell(UIA % self.hwnd + """$c=New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Slider)
          $w.FindAll('Descendants',$c)|?{$_.Current.Name -eq 'Size'}|%%{$p=$_.GetCurrentPattern([Windows.Automation.RangeValuePattern]::Pattern);$p.SetValue(%d);$p.Current.Value}""" % px)
        print("size", px, "->", got, flush=True); time.sleep(.2)

    def stroke(self, pts):
        self.check(); ox, oy = self.origin; p = [(ox + x, oy + y) for x, y in pts]
        if len(p) == 1:
            p.append((p[0][0] + 1, p[0][1]))
        mouse(*p[0]); time.sleep(self.pace); mouse(*p[0], DOWN); time.sleep(self.pace)
        for q in p[1:]:
            self.taken(); mouse(*q); time.sleep(self.pace)
        mouse(*p[-1], UP); time.sleep(self.pace)

    def arrived(self, pts, width, hexa):
        """Reads the canvas where a stroke began, until its colour shows up. Catches a hex that wasn't taken, before
        a whole group is drawn in the wrong colour. Opaque paint at 4 px or more has an exact middle."""
        want = [int(hexa[i:i + 2], 16) for i in (0, 2, 4)]; x, y = self.origin[0] + pts[0][0], self.origin[1] + pts[0][1]; seen = []
        def look():
            seen[:] = [pixel(round(x) + i, round(y) + j) for i in (-1, 0, 1) for j in (-1, 0, 1)]
            return any(max(abs(a - b) for a, b in zip(s, want)) <= 4 for s in seen)
        if not self.until(look, 5):
            raise Stop(f"asked for #{hexa}, but the canvas shows #{'%02x%02x%02x' % seen[4]}. Look at the screen; --no-verify skips this")

    def draw(self, plan, first=0, last=None):
        user32.GetAsyncKeyState(0x1B)
        t0, w, c, n = time.time(), None, None, 0
        i = first
        try:
            self.check(); self.ready()
            for i, g in enumerate(plan[first:last], first):
                if g["size"] != w:
                    w = g["size"]; self.size(w)
                fresh = g["color"] != c
                if fresh:
                    c = g["color"]; self.colour(c)
                self.ready()
                for s in g["strokes"]:
                    p = thin(s); self.stroke(p); n += 1
                    if fresh and self.verify and w >= 4 and np.hypot(p[-1][0] - p[0][0], p[-1][1] - p[0][1]) > 4 * w:
                        fresh = False; mouse(*self.L["park"]); self.arrived(p, w, c)
                print(i, g["layer"], len(g["strokes"]), "%.0fs" % (time.time() - t0), flush=True)
        except Stop as e:
            print(f"STOPPED in group {i}: {e}. Carry on with --from {i}")
            return False
        finally:
            mouse(*pointer(), UP); key(0x11, up=1)         # however it ended, nothing stays pressed
        print("DONE", n, "strokes in %.0fs" % (time.time() - t0))
        return True


def thin(p):
    """Drops points that bend the line by less than half a pixel: fewer mouse moves, same line."""
    return cv2.approxPolyDP(np.array(p, np.float32)[:, None], .45, False)[:, 0].tolist()

def load(path):
    """(groups, (width, height) or None)"""
    with (gzip.open if path.endswith(".gz") else open)(path, "rt") as f:
        d = json.load(f)
    return (d, None) if isinstance(d, list) else (d["groups"], (d["width"], d["height"]))

def costs(plan):
    """Seconds per layer; layers that differ only by a number ("shade 3") are counted together."""
    w, out = None, {}
    for g in plan:
        name = g["layer"].rstrip("0123456789 ") or g["layer"]
        t = COST["colour"] + (g["size"] != w) * COST["size"] + len(g["strokes"]) * COST["stroke"] + sum(len(thin(s)) for s in g["strokes"]) * COST["point"]
        n0, t0 = out.get(name, (0, 0)); out[name] = n0 + len(g["strokes"]), t0 + t; w = g["size"]
    return out

def seconds(plan):
    return sum(t for _, t in costs(plan).values())

def marks():
    tick = lambda y: [[[40 + i * 55, y], [72 + i * 55, y + 12], [82 + i * 55, y]] for i in range(8)]
    rows = [(1, "404040"), (2, "808082"), (4, "b0b0b2"), (8, "d0d0d2"), (16, "909092"), (6, "c0392b"), (6, "2f7f78"), (6, "e6a878")]
    return [dict(layer="marks", size=s, color=c, strokes=tick(40 + i * 45)) for i, (s, c) in enumerate(rows)]


if __name__ == "__main__":
    a = argparse.ArgumentParser(); a.add_argument("do", choices=("windows", "layout", "check", "marks", "draw", "grab")); a.add_argument("plan", nargs="?"); a.add_argument("out", nargs="?")
    a.add_argument("--hwnd", type=int); a.add_argument("--at"); a.add_argument("--from", dest="first", type=int, default=0); a.add_argument("--to", type=int); a.add_argument("--pace", type=float, default=.001); a.add_argument("--no-verify", action="store_true"); a.add_argument("--hand-back", action="store_true")
    o = a.parse_args()
    if o.hand_back:
        lifeline()
    try:
        if o.do == "windows":
            print(windows() or "no Paint window is open"); sys.exit()
        if not o.hwnd:
            sys.exit("give --hwnd (see: paint.py windows)")
        if o.do == "layout":
            print(json.dumps(layout(o.hwnd), indent=1)); sys.exit()
        plan, picture = (marks(), (520, 420)) if o.do == "marks" else load(o.plan)
        hand = Hand(o.hwnd, tuple(map(int, o.at.split(","))) if o.at else None, o.pace, not o.no_verify, Takeover() if o.hand_back else None); hand.fit(plan, picture)
        if o.do == "grab":
            if not picture: raise Stop("this plan doesn't say how big its picture is, so it can't be grabbed")
            im = grab(o.hwnd, *hand.origin, *picture); cv2.imwrite(o.out, im); print(f"{o.out}: {im.shape[1]}x{im.shape[0]}"); sys.exit()
        print(f"{len(plan)} groups, {sum(len(g['strokes']) for g in plan)} strokes, about {seconds(plan[o.first:o.to]):.0f} s, picture corner at {hand.at} on the canvas", flush=True)
        if o.do == "check":
            for name, (n, t) in sorted(costs(plan[o.first:o.to]).items(), key=lambda c: -c[1][1]):
                print(f"  {t:5.0f} s  {n:6d} strokes  {name}")
        else:
            sys.exit(0 if hand.draw(plan, o.first, o.to) else 1)
    except Stop as e:
        sys.exit(f"STOPPED: {e}")
