"""The picture to paint: a pair of eyes, worked out with numpy at 2x, 1280x760."""
import numpy as np, cv2
from scipy.interpolate import PchipInterpolator, CubicSpline
from scipy.ndimage import gaussian_filter as G
W,H,K=1280,760,2
rng=np.random.default_rng(7)
Y,X=np.mgrid[0:H*K,0:W*K].astype(np.float32)/K
def C(h): return np.array([int(h[i:i+2],16) for i in (0,2,4)],np.float32)/255
def ss(a,b,x): t=np.clip((x-a)/(b-a),0,1); return t*t*(3-2*t)
def mix(im,col,a): return im*(1-a[...,None])+col*a[...,None]
def blob(x,y,rx,ry,ang=0):
    c,s=np.cos(ang),np.sin(ang); dx,dy=X-x,Y-y
    return np.exp(-(((dx*c+dy*s)/rx)**2+((-dx*s+dy*c)/ry)**2))
def noise(s,seed): 
    n=G(np.random.default_rng(seed).standard_normal(X.shape).astype(np.float32),s*K); return n/n.std()
MID=W/2
def mirror(p,side): return np.array([[MID+side*x,y] for x,y in p],np.float32)
# one eye, x measured outward from the middle of the face
UP=[(116,428),(146,404),(192,371),(250,350),(312,345),(372,354),(426,374),(466,390)]
LO=[(116,428),(158,439),(205,453),(260,463),(320,463),(380,446),(430,416),(466,390)]
CR=[(126,398),(165,358),(215,325),(275,309),(335,309),(395,322),(450,344),(492,364)]
IX,IY,IR=291,399,71
def curve(p):
    p=np.array(p,float); return CubicSpline(p[:,0],p[:,1],bc_type='natural')
up,lo,cr=curve(UP),curve(LO),curve(CR)
def line(im,pts,w0,w1,col,alpha=1.):
    """a tapered hair"""
    pts=np.asarray(pts,float); n=len(pts)
    for i in range(n-1):
        w=w0+(w1-w0)*i/(n-1)
        cv2.line(im,tuple(int(round(v*K*16)) for v in pts[i]),tuple(int(round(v*K*16)) for v in pts[i+1]),col.tolist(),max(1,int(round(w*K))),cv2.LINE_AA,4)
def bez(a,b,c,n=14):
    t=np.linspace(0,1,n)[:,None]; a,b,c=map(np.array,(a,b,c)); return (1-t)**2*a+2*t*(1-t)*b+t*t*c
hairs=[]      # (points, w0, w1, colour): drawn last, as single strokes
def build():
    im=np.ones((H*K,W*K,3),np.float32)*C('d9a184')
    # ---- skin: big forms, lit from the upper left
    im=mix(im,C('efc3a4'),.75*blob(MID-30,170,210,200))
    im=mix(im,C('e8b796'),.55*ss(0,1,blob(MID,640,170,330)))
    im=mix(im,C('a7664f'),.60*ss(430,680,np.abs(X-MID)))
    im=mix(im,C('8a4c3d'),.35*ss(560,720,np.abs(X-MID)))
    im=mix(im,C('b9785f'),.35*ss(140,0,Y))
    for s in (-1,1):
        d=s*(X-MID); lit=1. if s<0 else .72
        im=mix(im,C('8d5142'),.62*blob(MID+s*96,352,40,92,s*.12))         # the hollow beside the nose
        im=mix(im,C('a5634e'),.45*blob(MID+s*84,560,34,170,-s*.10))
        im=mix(im,C('c98568'),.50*blob(MID+s*300,540,210,46,s*-.05))      # under the eye
        im=mix(im,C('f4cdb0'),.62*lit*blob(MID+s*330,640,170,80,s*-.18))  # cheek
        im=mix(im,C('e58f7c'),.30*blob(MID+s*390,700,190,80,s*-.25))
        im=mix(im,C('f7d5b8'),.66*lit*blob(MID+s*390,262,135,20,s*.20))   # under the brow
    im=mix(im,C('f9dcc2'),.42*blob(MID-9,520,34,250))                     # the bridge of the nose
    im=mix(im,C('fbe6d2'),.28*blob(MID-9,470,13,170))
    for s in (-1,1):
        d=(s*(X-MID)).astype(np.float32); inx=(d>100)&(d<520)
        dc=np.clip(d,60,540)
        u,l,c=[f(np.clip(dc,a,b)).astype(np.float32) for f,a,b in ((up,118,462),(lo,118,462),(cr,128,492))]
        lid=ss(112,170,d)*(1-ss(450,505,d))
        # ---- eyeshadow: plum in the crease, smoked outward, copper and gold on the lid
        above=u-Y
        smoke=np.exp(-((Y-c-2)/30)**2)*ss(120,260,d)*(1-ss(480,580,d))
        im=mix(im,C('6d3440'),.70*smoke)
        im=mix(im,C('4b1f30'),.80*blob(MID+s*452,362,74,36,s*-.62))
        im=mix(im,C('7a3b42'),.45*blob(MID+s*505,330,90,42,s*-.62))
        on=ss(-2,5,Y-c)*ss(-1,3,above)*lid
        h=np.clip(above/np.maximum(u-c,8),0,1)                              # 0 at the lashes, 1 at the crease
        im=mix(im,C('a85c4a'),.92*on)
        im=mix(im,C('e6a878'),on*np.exp(-((h-.50)/.26)**2)*np.exp(-((d-262)/95)**2)*.95)
        im=mix(im,C('ffe3b8'),on*np.exp(-((h-.52)/.13)**2)*np.exp(-((d-(255-s*14))/46)**2)*.85)
        im=mix(im,C('5a2433'),on*ss(330,450,d)*.80)
        im=mix(im,C('f3cfa6'),.55*blob(MID+s*134,408,24,20))                # the inner corner
        g=np.clip(noise(.9,5+s)-1.5,0,1.4)*on*(1-ss(330,430,d)); im=mix(im,C('fff0cf'),np.clip(g*.9,0,.9))
        crease=np.exp(-((Y-c)/2.6)**2)*ss(135,200,d)*(1-ss(440,500,d))
        im=mix(im,C('3c1622'),.80*crease)
        im=mix(im,C('e9b394'),.45*np.exp(-((Y-c+11)/6)**2)*ss(150,230,d)*(1-ss(330,430,d)))
        # below the eye
        under=Y-l
        im=mix(im,C('8a4a45'),.55*np.exp(-np.clip(under,0,None)/13)*(under>0)*ss(170,330,d)*(1-ss(455,500,d)))
        im=mix(im,C('eec0a4'),.40*np.exp(-((under-19)/7)**2)*ss(170,250,d)*(1-ss(380,450,d)))
        im=mix(im,C('a3614f'),.40*np.exp(-((under-33-.00*d)/5)**2)*ss(135,200,d)*(1-ss(300,420,d)))
        # ---- the eyeball
        ins=ss(-.8,.8,Y-u)*ss(-.8,.8,l-Y)*((d>117)&(d<463))
        ball=np.ones_like(im)*C('e2d6d3'); e=((d-290)/176)**2+((Y-402)/74)**2
        ball=mix(ball,C('8f747a'),np.clip(ss(.20,1.1,e),0,1)*.90)
        ball=mix(ball,C('f6efeb'),.70*blob(MID+s*290-88,414,26,20)+.40*blob(MID+s*290+90,416,24,16))
        ball=mix(ball,C('d99a94'),.75*blob(MID+s*146,424,26,16)); 
        ball=mix(ball,C('c98c8a'),.35*blob(MID+s*440,404,26,14))
        v=np.exp(-(noise(3.2,31+s)/.05)**2)*ss(.35,1.,e); ball=mix(ball,C('c66f6c'),.22*v)
        ball=mix(ball,C('c9706a'),.95*ss(1.15,.85,((d-131)/17)**2+((Y-423)/10)**2))
        ball=mix(ball,C('f6c8bd'),.9*blob(MID+s*131-3,420,5,3))
        # ---- the iris
        cx=MID+s*IX; dx,dy=X-cx,Y-IY; r=np.sqrt(dx*dx+dy*dy)/IR; th=np.arctan2(dy,dx)
        def fib(n,seed,warp=.0):
            q=np.random.default_rng(seed); t=np.zeros_like(r)
            for k in range(n): f=q.integers(18,95); t+=np.cos(f*th+q.uniform(0,6.28)+warp*np.sin(q.integers(3,9)*r*3+k))*q.uniform(.4,1)
            return t/np.sqrt(n)*1.3
        f1,f2=fib(14,11+s,.5),fib(12,44+s,.9)
        iris=np.ones_like(im)*C('2f7f78')
        iris=mix(iris,C('6fc4ae'),np.clip(.45+.42*f1,0,1)*ss(.30,.55,r)*(1-ss(.72,.98,r)))
        iris=mix(iris,C('0d3c47'),np.clip(.30-.42*f2,0,1)*ss(.45,.95,r))
        ring=.47+.045*f1; iris=mix(iris,C('d79a3c'),.92*np.clip(1-ss(ring-.10,ring+.12,r),0,1))
        iris=mix(iris,C('7c4316'),np.clip(.35+.5*f2,0,1)*(1-ss(.36,.52,r))*.75)
        iris=mix(iris,C('c8f2dc'),np.clip(f1*.8-.75,0,1)*ss(.42,.6,r)*(1-ss(.8,.94,r))*.9)
        iris=mix(iris,C('b8f0d8'),.50*np.exp(-((r-.66)/.2)**2)*np.exp(-((th-1.35)/.75)**2))   # light pooling at the bottom
        iris=mix(iris,C('06222c'),.93*ss(.80,1.0,r)); iris=mix(iris,C('070508'),1-ss(.325,.365,r+.006*f1))
        ball=ball*(1-(1-ss(.975,1.02,r))[...,None])+iris*(1-ss(.975,1.02,r))[...,None]
        # the lid's shadow, then the lights
        sh=np.exp(-np.clip(Y-u,0,None)/20); ball=ball*(1-.82*sh[...,None])
        ball=mix(ball,C('9fc9dc'),.30*blob(cx+20,IY+26,20,12,-.5))
        win=ss(1.1,.92,(np.abs(dx+21-.18*dy)/13)**4+(np.abs(dy+24)/16)**4); bars=1-.75*np.exp(-((dx+21-.18*dy)/1.3)**2)-.6*np.exp(-((dy+25)/1.3)**2)
        ball=mix(ball,C('ffffff'),np.clip(win*bars,0,1)*.97)
        ball=mix(ball,C('ffffff'),.95*ss(1.2,.8,((dx-23)/5.5)**2+((dy-21)/4.5)**2))
        im=im*(1-ins[...,None])+ball*ins[...,None]
        # waterline, its wet light, and the liner
        wl=np.exp(-((Y-l+1)/3.2)**2)*ss(140,165,d)*(1-ss(440,460,d)); im=mix(im,C('e3a197'),.85*wl)
        im=mix(im,C('fff2ea'),np.clip(np.exp(-((Y-l+4.4)/1.1)**2)*ss(170,200,d)*(1-ss(400,440,d))*np.clip(.45+.5*noise(5,77+s),0,1),0,1)*.9)
        thick=2.5+9*ss(150,420,d); ln=ss(-1.2,1.2,Y-(u-thick))*ss(-1.2,1.2,u+2.2-Y)*((d>122)&(d<463)); im=mix(im,C('120a10'),.97*ln)
        wing=np.array([(395,350),(462,391),(490,372),(518,348),(540,324),(508,343),(470,360),(430,356)],float); wing[:,0]=MID+s*wing[:,0]
        m=np.zeros(X.shape,np.uint8); cv2.fillPoly(m,[np.round(wing*K*16).astype(np.int32)],255,cv2.LINE_AA,4); im=mix(im,C('120a10'),.95*m.astype(np.float32)/255)
        im=mix(im,C('2a1218'),.75*np.exp(-((Y-l-3)/2.4)**2)*ss(300,420,d)*(1-ss(460,470,d)))
    im=im+(noise(1.1,3)*.007+noise(5,4)*.006)[...,None]
    im=np.clip(im,0,1).astype(np.float32).copy()
    q=np.random.default_rng(21)
    for s in (-1,1):
        def M(p): return [(MID+s*x,y) for x,y in p]
        # ---- brows: rows of hairs that turn from upright to lying flat
        bl=curve([(92,262),(180,226),(290,196),(400,186),(480,210),(548,250)]); 
        bh=curve([(92,38),(180,42),(290,38),(400,29),(480,17),(548,4)])
        im2=im.copy(); d=s*(X-MID); dcc=np.clip(d,92,548); b,hh=bl(dcc).astype(np.float32),bh(dcc).astype(np.float32)
        im=mix(im,C('5a352b'),.70*np.exp(-((Y-b)/(hh*.46))**4)*ss(84,170,d)*(1-ss(535,552,d))).astype(np.float32).copy()
        for i in range(900):
            x=94+450*q.random()**.92; t=(x-92)/456; v=np.clip(q.normal(0,.21),-.46,.46); y=float(bl(x)+bh(x)*v)
            a=np.interp(t,[0,.12,.35,.65,1],[-1.30,-.85,-.48,.02,.55])+(v*(-.9) if t>.12 else 0)*-.7+q.normal(0,.10)
            L=q.uniform(15,29)*np.interp(t,[0,.2,.7,1],[.8,1.05,1,.6]); bend=q.uniform(.1,.4)
            p0=(x,y); p1=(x+L*.5*np.cos(a),y+L*.5*np.sin(a)); p2=(x+L*np.cos(a+bend),y+L*np.sin(a+bend))
            hairs.append((M(bez(p0,p1,p2,7)),1.5,1.,C(q.choice(['1d100f','2b1815','3b211b','512f26','7d5240'],p=[.18,.28,.28,.18,.08]))))
        # ---- lower lashes, then the upper ones, in clumps that meet at the tips
        for i in range(64):
            x=175+275*(i+q.uniform(-.3,.3))/64; y=float(lo(min(x,460)))+3; t=(x-175)/275; L=q.uniform(8,19)*(.6+.6*t); lean=-.30+1.25*t+.22*np.sin(i*2.1)+q.normal(0,.06)
            hairs.append((M(bez((x,y),(x+L*.35*lean,y+L*.65),(x+L*lean*1.0,y+L*.96),7)),1.2,1.,C('2a171a')))
        for i in range(150):
            x=134+328*(i+q.uniform(-.35,.35))/150; x=float(np.clip(x,134,463)); t=(x-134)/328; y=float(up(x))-1
            lean=np.interp(t,[0,.3,.55,.8,1],[-.50,-.10,.30,.78,1.10]); g=i//5; k=(i%5-2)/2; lean+=-.15*k+.10*np.sin(g*2.4)
            L=np.interp(t,[0,.25,.6,.88,1],[15,40,58,74,70])*(.82+.16*np.sin(g*1.9+.6))*(1-.13*abs(k))*q.uniform(.9,1.04)
            ex,ey=x+L*np.sin(lean*.78),y-L*np.cos(lean*.78)*.92
            hairs.append((M(bez((x,y),(x+L*.60*np.sin(lean*.78)+L*.20*np.sign(lean+.1),y-L*.10),(ex,ey),11)),2.6,1.,C(q.choice(['0a0609','150b10']))))
    full=im.copy()
    for p,a,b,c in hairs: line(full,p,a,b,c)
    f=lambda a: cv2.resize(np.clip(a,0,1),(W,H),interpolation=cv2.INTER_AREA)
    return f(im),f(full)
if __name__=='__main__':
    import sys,pickle
    base,full=build(); D=sys.argv[1]
    cv2.imwrite(D+'/base.png',(base[...,::-1]*255).round().astype(np.uint8)); cv2.imwrite(D+'/full.png',(full[...,::-1]*255).round().astype(np.uint8))
    pickle.dump([(np.array(p,float).tolist(),a,b,c.tolist()) for p,a,b,c in hairs],open(D+'/hairs.pkl','wb')); print(len(hairs))
