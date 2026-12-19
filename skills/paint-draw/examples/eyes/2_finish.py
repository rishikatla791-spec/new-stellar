"""The pencil drawing as strokes: soft shading from the reference, then crisp lines drawn over it."""
import sys,json,numpy as np,cv2
from scipy.interpolate import CubicSpline
from scipy.ndimage import map_coordinates
D=sys.argv[1]; ref=cv2.cvtColor(cv2.imread(D+'/ref.png'),cv2.COLOR_BGR2GRAY).astype(np.float32); H,W=ref.shape
paper=cv2.GaussianBlur(cv2.morphologyEx(cv2.resize(ref,(W//4,H//4)),cv2.MORPH_CLOSE,np.ones((61,61))),(0,0),30); paper=cv2.resize(paper,(W,H))
tone=np.clip(ref/paper*1.02,0,1); tone=1-np.clip((1-tone)-.035,0,1)*1.22; tone=np.clip(tone,.05,1)
tone=cv2.bilateralFilter(tone.astype(np.float32),9,.10,4); cv2.imwrite(D+'/tone.png',tone*255)
rng=np.random.default_rng(5); out=[]; cv=np.full((H,W),255,np.uint8)
def draw(im,p,w,c): cv2.polylines(im,[np.round(np.array(p)*16).astype(np.int32)],False,int(c),w,cv2.LINE_AA,4)
def lay(name,w,st,n=10,light=True):
    """st: (points, grey 0..1). Greys are gathered into n pencils, the palest first."""
    if not st: return
    g=np.array([s[1] for s in st]); q=np.unique(np.quantile(g,np.linspace(0,1,n*2+1)[1::2])); d={}
    for p,v in st: d.setdefault(int(round(float(q[np.argmin(abs(q-v))])*255)),[]).append(p)
    for c in sorted(d,reverse=light):
        for p in d[c]: draw(cv,p,w,c)
        out.append(dict(layer=name,size=w,color='%02x%02x%02x'%(c,c,min(255,c+2)),strokes=[[[round(float(x),1),round(float(y),1)] for x,y in p] for p in d[c]]))
def field(im,s1,s2):
    b=cv2.GaussianBlur(im,(0,0),s1); gx,gy=cv2.Sobel(b,cv2.CV_32F,1,0),cv2.Sobel(b,cv2.CV_32F,0,1); g=lambda a:cv2.GaussianBlur(a,(0,0),s2)
    a,b,c=g(gx*gx),g(gx*gy),g(gy*gy); th=.5*np.arctan2(2*b,a-c)+np.pi/2; coh=np.hypot(a-c,2*b)/(a+c+1e-6); return np.cos(th),np.sin(th),coh
at=lambda a,x,y:a[min(H-1,max(0,int(y))),min(W-1,max(0,int(x)))]
def follow(x,y,F,step,n,ok,both=True):
    def go(sg):
        p=[]; px,py=x,y; dx,dy=sg*at(F[0],x,y),sg*at(F[1],x,y)
        for _ in range(n):
            a,b=at(F[0],px,py),at(F[1],px,py)
            if a*dx+b*dy<0:a,b=-a,-b
            if a*dx+b*dy<.6: break
            dx,dy=.5*dx+.5*a,.5*dy+.5*b; m=np.hypot(dx,dy); dx/=m;dy/=m; px+=dx*step;py+=dy*step
            if not(1<=px<W-1 and 1<=py<H-1) or not ok(px,py): break
            p.append((px,py))
        return p
    return (go(-1)[::-1] if both else [])+[(x,y)]+go(1)
poly=lambda *ps:[np.array(p,np.int32) for p in ps]
hair=np.zeros((H,W),np.uint8)
cv2.fillPoly(hair,poly([(88,24),(290,24),(262,70),(215,170),(196,260),(192,400),(214,535),(196,535),(165,430),(130,300),(112,235),(98,150)],
 [(400,24),(548,24),(500,100),(420,170),(350,215),(300,300),(205,345),(240,318),(320,250),(200,245),(200,232),(330,185),(390,120)],
 [(930,24),(1030,24),(1048,140),(1042,330),(1012,460),(972,550),(1000,470),(1018,340),(1005,200),(970,90)],
 [(1040,24),(1226,24),(1218,160),(1200,290),(1185,340),(1192,400),(1140,545),(1122,555),(1130,420),(1150,310),(1120,150),(1060,60)]),255)
EYE=[(412,351,47,383,384),(891,350,45,890,320)]
box=np.zeros((H,W),np.uint8); cv2.ellipse(box,(392,352),(168,72),0,0,360,255,-1); cv2.ellipse(box,(898,348),(160,68),0,0,360,255,-1)
brow=np.zeros((H,W),np.uint8); cv2.fillPoly(brow,poly([(205,290),(215,255),(260,228),(330,222),(400,228),(480,248),(566,262),(566,312),(500,302),(420,282),(340,246),(250,246)],[(718,302),(716,262),(800,236),(900,208),(1000,198),(1004,220),(920,240),(830,272),(760,300)],[(1050,212),(1072,222),(1100,278),(1086,262)]),255)
cub=lambda p:CubicSpline(np.array(p,float)[:,0],np.array(p,float)[:,1],bc_type='natural')
def bez(a,b,c,n=8): t=np.linspace(0,1,n)[:,None]; a,b,c=map(np.array,(a,b,c)); return (1-t)**2*a+2*t*(1-t)*b+t*t*c
UL=cub([(238,338),(262,352),(290,343),(330,322),(375,308),(420,308),(460,322),(495,348),(528,386)]); LL=cub([(285,350),(310,374),(350,391),(400,399),(450,396),(490,390),(528,388)])
UR=cub([(768,384),(790,358),(820,332),(860,312),(900,307),(945,316),(985,334),(1018,345)]); LR=cub([(768,386),(800,391),(850,396),(900,395),(945,384),(980,364),(1005,346)])

cv=cv2.imread(D+'/psim2.png',0); now=cv.copy().astype(np.float32)/255; S_=cv2.GaussianBlur(now,(0,0),5); R=cv2.GaussianBlur(tone,(0,0),4)
# light hatching over the skin, one slant, so the tones melt together
keep=(hair==0)&(box==0)&(brow==0); keep[:34]=0; keep=cv2.erode(keep.astype(np.uint8),np.ones((9,9)))>0; st=[]
for _ in range(5200):
    x,y=rng.uniform(4,W-4),rng.uniform(34,H-6)
    if not at(keep,x,y): continue
    v=float(at(R,x,y))
    if not .50<v<.955: continue
    a=-1.02+rng.normal(0,.05); l=rng.uniform(9,20); p=[(x-l*np.cos(a)*k,y-l*np.sin(a)*k) for k in (-.5,0,.5)]
    if any(not at(keep,*q) or abs(at(R,*q)-v)>.07 for q in p): continue
    st.append((p,float(np.clip(v+rng.choice([-.05,-.035,-.02]),.3,.98))))
lay('hatching',1,st[:850],7)
# the fingers and nails: the broken outlines joined up
def spl(p,n=40):
    p=np.array(p,float); t=np.r_[0,np.cumsum(np.hypot(*np.diff(p,axis=0).T))]; q=np.linspace(0,t[-1],n); return np.stack([CubicSpline(t,p[:,j])(q) for j in (0,1)],1)
F=[[(108,590),(140,556),(172,540),(200,536),(240,541),(290,560),(322,574),(340,588),(336,606)],[(240,528),(262,512),(290,505),(318,511),(345,517),(368,505),(395,498),(440,510),(492,532)],
 [(492,532),(540,518),(585,513),(630,520),(690,536),(735,556),(752,572),(742,580)],[(492,532),(525,550),(552,578),(566,598)],
 [(336,606),(325,622),(332,616),(370,622),(410,646),(450,672),(486,679),(520,672),(536,666),(560,674),(590,679),(618,670),(631,655),(612,622),(590,600),(566,594)],[(470,604),(482,604),(508,630),(528,658),(520,666)]]
lay('finger outlines',2,[(spl(p),.24) for p in F],1)
# the eyes
for (cx,cy,r,_,_),up,lo in zip(EYE,(UL,UR),(LL,LR)):
    L=cx<640; sg=-1 if L else 1; I=[]
    for i in range(120):
        t=rng.uniform(0,2*np.pi); a=rng.uniform(.42,.6); b_=a+rng.uniform(.15,.32); q=np.array([(cx+r*k*np.cos(t),cy+r*k*np.sin(t)) for k in (a,(a+b_)/2,b_)]); low=np.sin(t)
        if (q[:,1]<up(q[:,0])+12).any() or (q[:,1]>lo(q[:,0])-3).any() or (abs(q[:,0]-cx-4)<9).any() and (q[:,1]<cy-12).any(): continue
        I.append((q,float(np.clip(.60+.24*low+rng.normal(0,.07),.4,.95))))
    lay('iris light',1,I,5)
    x=np.linspace(cx-r*.86,cx+r*.86,30); sh=[]
    for k in range(5,15,2): q=np.stack([x,up(x)+k],1); q=q[np.hypot(q[:,0]-cx,q[:,1]-cy)<r*.97]; sh.append((q,.10+.012*k))
    lay('lid shadow',2,[z for z in sh if len(z[0])>3],2)
    sx=cx+(6 if L else 3); lay('catchlight',6,[(np.array([(sx-5,cy-18),(sx+3,cy-16)]),1.)],1); lay('catchlight',3,[(np.array([(cx-13,cy+17),(cx-11,cy+18)]),1.)],1)
    a,b_=(242,505) if L else (790,1014); U=[]; n=44
    for i in range(n):
        x=float(np.clip(a+(b_-a)*(i+rng.uniform(-.3,.3))/(n-1),a,b_)); t=(x-a)/(b_-a); o=1-t if L else t; y=float(up(x))-1; lean=np.interp(o,[0,.3,.6,1],[-.30,.12,.55,1.02])+.16*np.sin(i*1.9); l=np.interp(o,[0,.25,.7,1],[15,32,46,44])*rng.uniform(.78,1.08)
        U.append((bez((x,y),(x+sg*l*(.45*np.sin(lean)+.20),y-l*.10),(x+sg*l*np.sin(lean*.85),y-l*np.cos(lean*.85)*.95),12),.06))
    lay('long lashes',2,[(p[:7],v) for p,v in U],1); lay('long lashes',1,U,1)
cv2.imwrite(D+'/touch.png',cv); json.dump(out,open(D+'/touch.json','w')); print('groups',len(out),'strokes',sum(len(g['strokes']) for g in out))
