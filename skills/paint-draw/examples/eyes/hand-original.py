"""Draws plan strokes in one Paint window with the mouse. Only while that window is in front; Esc stops it."""
import sys,json,time,ctypes as C,subprocess,numpy as np,cv2
from ctypes import wintypes as W
u=C.windll.user32; u.SetProcessDpiAwarenessContext(C.c_void_p(-4)); C.windll.winmm.timeBeginPeriod(1)
u.GetForegroundWindow.restype=W.HWND; u.GetAncestor.restype=W.HWND; u.WindowFromPoint.restype=W.HWND; u.WindowFromPoint.argtypes=[W.POINT]; u.GetAncestor.argtypes=[W.HWND,W.UINT]
HWND=int(sys.argv[2]); OX,OY=int(sys.argv[3]),int(sys.argv[4]); SW,SH=u.GetSystemMetrics(0),u.GetSystemMetrics(1)
class MI(C.Structure): _fields_=[('dx',W.LONG),('dy',W.LONG),('data',W.DWORD),('flags',W.DWORD),('time',W.DWORD),('extra',C.c_size_t)]
class KI(C.Structure): _fields_=[('vk',W.WORD),('scan',W.WORD),('flags',W.DWORD),('time',W.DWORD),('extra',C.c_size_t)]
class U(C.Union): _fields_=[('mi',MI),('ki',KI)]
class IN(C.Structure): _fields_=[('type',W.DWORD),('u',U)]
def send(i): u.SendInput(1,C.byref(i),C.sizeof(IN))
def mouse(x,y,f=0): send(IN(0,U(mi=MI(int(round((x+.5)*65536/SW)),int(round((y+.5)*65536/SH)),0,0x8001|f,0,0))))
def key(vk=0,ch=0,up=0): send(IN(1,U(ki=KI(vk,ch,(4 if ch else 0)|(2 if up else 0),0,0))))
def front(): return u.GetForegroundWindow()==HWND
class Stop(Exception): pass
def check():
    if u.GetAsyncKeyState(0x1B)&0x8001: raise Stop('Esc pressed')
    if not front():
        t=time.time()
        while not front():
            if time.time()-t>300 or u.GetAsyncKeyState(0x1B)&0x8001: raise Stop('Paint is no longer in front')
            time.sleep(.2)
        time.sleep(.5)
PACE=.0010
def click(x,y): check(); mouse(x,y); time.sleep(.04); mouse(x,y,2); time.sleep(.03); mouse(x,y,4); time.sleep(.05)
def stroke(p):
    check(); p=[(OX+min(1283,max(0,x)),OY+y) for x,y in p]
    if len(p)==1: p.append((p[0][0]+1,p[0][1]))
    mouse(*p[0]); time.sleep(PACE); mouse(*p[0],2); time.sleep(PACE)
    for q in p[1:]: mouse(*q); time.sleep(PACE)
    mouse(*p[-1],4); time.sleep(PACE)
g32=C.windll.gdi32; u.GetDC.restype=W.HDC; g32.GetPixel.argtypes=[W.HDC,C.c_int,C.c_int]; DC=u.GetDC(None)
def box():
    'is the colour box open: its blue OK button'
    v=g32.GetPixel(DC,620,909); r,g,b=v&255,v>>8&255,v>>16&255; return b>200 and g>140 and r<130
def until(f,s=20):
    t=time.time()
    while not f():
        check()
        if time.time()-t>s: return False
        time.sleep(.03)
    return True
def blue(x,y0,y1):
    for y in range(y0,y1):
        v=g32.GetPixel(DC,x,y); r,g,b=v&255,v>>8&255,v>>16&255
        if b>170 and g>110 and r<120: return True
    return False
brushed=lambda: blue(520,98,108)                 # the blue edge round the Brushes button
def ready():
    'colour box closed, brush in hand'
    if box(): click(1155,909); until(lambda:not box())
    for _ in range(3):
        if brushed(): return
        click(503,122); mouse(503,1045); until(brushed,4)
    if not brushed(): raise Stop('could not pick up the brush')
def colour(h):
    click(1308,136)
    if not until(box): raise Stop('the colour box did not open')
    time.sleep(.22); check(); click(1100,253); time.sleep(.05)
    key(0x11);key(0x41);key(0x41,up=1);key(0x11,up=1); time.sleep(.03)
    for c in '#'+h: key(ch=ord(c)); key(ch=ord(c),up=1); time.sleep(.004)
    time.sleep(.06); key(9);key(9,up=1); time.sleep(.08); click(764,909)
    if not until(lambda:not box()): raise Stop('the colour box did not close')
    time.sleep(.18)
PS='''Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$w=[Windows.Automation.AutomationElement]::FromHandle([IntPtr]%d)
$c=New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Slider)
$w.FindAll('Descendants',$c)|?{$_.Current.Name -eq 'Size'}|%%{$p=$_.GetCurrentPattern([Windows.Automation.RangeValuePattern]::Pattern);$p.SetValue(%s);$p.Current.Value}'''
def size(n): r=subprocess.run(['powershell','-NoProfile','-c',PS%(HWND,n)],capture_output=True,text=True,creationflags=0x08000000); print('size',n,r.stdout.strip(),r.stderr.strip()[:200],flush=True); time.sleep(.2)
def thin(p): return cv2.approxPolyDP(np.array(p,np.float32)[:,None],.45,False)[:,0].tolist()
def run(plan,first=0,last=None):
    u.GetAsyncKeyState(0x1B); check(); ready(); t0=time.time(); w=c=None; n=0
    for i,g in enumerate(plan[first:last],first):
        try:
            if g['size']!=w: w=g['size']; size(w)
            if g['color']!=c: c=g['color']; colour(c)
            ready()
            for s in g['strokes']: stroke(thin(s)); n+=1
        except Stop as e: mouse(*[v for v in (OX,OY)],4); print('STOPPED at group',i,e); return
        print(i,g['layer'],len(g['strokes']),'%.0fs'%(time.time()-t0),flush=True)
    print('DONE',n,'strokes in %.0fs'%(time.time()-t0))
if __name__=='__main__': run(json.load(open(sys.argv[1])),int(sys.argv[5]) if len(sys.argv)>5 else 0,int(sys.argv[6]) if len(sys.argv)>6 else None)
