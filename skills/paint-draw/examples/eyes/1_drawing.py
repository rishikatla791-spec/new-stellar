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
# 1. shading: from pale to dark, each tone filled with long zigzags at a pencil's slant, then its edge
def fill(mask,w,ang,gap):
    M=cv2.getRotationMatrix2D((W/2,H/2),ang,1); r=int(np.hypot(W,H))+8; M[:,2]+=(r/2-W/2,r/2-H/2); m=cv2.warpAffine(mask,M,(r,r),flags=cv2.INTER_NEAREST); I=cv2.invertAffineTransform(M); live=[]; done=[]
    for k,y in enumerate(np.arange(1,r-1,gap)):
        row=np.concatenate([[0],(m[int(y)]>0).astype(np.int8),[0]]); d=np.diff(row); runs=list(zip(np.where(d==1)[0],np.where(d==-1)[0]-1)); new=[]
        for q,(x0,x1) in live:
            c=[i for i,(u,v) in enumerate(runs) if u<=x1 and v>=x0]
            j=next((i for i in c if (lambda t: len(t) and (m[np.linspace(q[-1][1],y,len(t)).astype(int),t]>0).mean()>.9)(np.linspace(q[-1][0],(runs[i][0] if q[-1][2] else runs[i][1]),12).astype(int))),None)
            if j is None: done.append(q); continue
            u,v=runs.pop(j); q+=[(u,y,0),(v,y,1)] if q[-1][2]==0 else [(v,y,1),(u,y,0)]; new.append((q,(u,v)))
        live=new+[([(u,y,0),(v,y,1)],(u,v)) for u,v in runs]
    done+=[q for q,_ in live]; out_=[]
    for q in done:
        t=np.array([(x,y) for x,y,_ in q],float); out_.append(t@I[:,:2].T+I[:,2])
    return out_
tone[612:,760:]=1; R=cv2.GaussianBlur(tone,(0,0),2.2); T=[.972,.945,.915,.88,.84,.80,.75,.69,.62,.54,.45,.35,.25]
for k,t in enumerate(T):
    w=[9,9,8,7,6,6,5,5,4,4,3,3,3][k]; m=(R<t).astype(np.uint8)*255; m=cv2.morphologyEx(m,cv2.MORPH_OPEN,np.ones((3,3),np.uint8)); n_,lb,stt,_=cv2.connectedComponentsWithStats(m)
    for i in range(1,n_):
        if stt[i,4]<(260 if k<3 else 110 if k<7 else 60): m[lb==i]=0
    core=cv2.erode(m,cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(w,w))); st=[(q,0.) for q in fill(core,w,-58+(k%2)*9,w*.86)]
    for q in cv2.findContours(core,cv2.RETR_LIST,cv2.CHAIN_APPROX_NONE)[0]:
        q=q[:,0].astype(float); st.append((np.vstack([q[::2],q[:1]]),0.))
    v=(t+(T[k+1] if k+1<len(T) else .16))/2; lay('shade %d'%k,w,[(q,v) for q,_ in st if len(q)>1],1); print('shade',k,w,len(st),flush=True)
# 2. outlines: follow the dark ridges of the fingers, the ears and the ledge
b=cv2.GaussianBlur(tone,(0,0),2.4); xx,yy,xy=[cv2.Sobel(b,cv2.CV_32F,*k,ksize=5) for k in ((2,0),(0,2),(1,1))]
tmp=np.sqrt(((xx-yy)/2)**2+xy**2); lam=(xx+yy)/2+tmp; th=.5*np.arctan2(2*xy,xx-yy); R=(-np.sin(th),np.cos(th)); nx,ny=np.cos(th),np.sin(th)
yy0,xx0=np.mgrid[0:H,0:W].astype(np.float32); s1,s2=[cv2.remap(lam,xx0+k*nx.astype(np.float32),yy0+k*ny.astype(np.float32),cv2.INTER_LINEAR) for k in (1.5,-1.5)]
top=(lam>=s1)&(lam>=s2)&(lam>lam.max()*.07)&(hair==0)&(box==0)&(brow==0); used=np.zeros((H,W),np.uint8); L1,L2=[],[]
ys,xs=np.where(top)
for i in np.argsort(-lam[ys,xs]):
    x,y=float(xs[i]),float(ys[i])
    if used[int(y),int(x)]: continue
    p=follow(x,y,R,3,90,lambda a,c:at(lam,a,c)>lam.max()*.045 and not at(used,a,c) and not at(hair,a,c) and not at(box,a,c))
    if len(p)<9 or max(t[1] for t in p)<60: continue
    q=np.array(p); k=np.ones(5)/5; e=np.pad(q,((2,2),(0,0)),'edge'); q=np.stack([np.convolve(e[:,j],k,'valid') for j in (0,1)],1)
    cv2.polylines(used,[np.round(q).astype(np.int32)],False,255,9); v=float(np.mean([at(tone,*t) for t in q])); L1.append((q[::2] if len(q)>9 else q,max(.12,v*.62))); L2.append((q[::2]+rng.normal(0,.35,(len(q[::2]),2)) if len(q)>9 else q,max(.10,v*.5)))
lay('outlines',2,L1,6); lay('outlines',1,L2,5)
# 3. hair and brows: long strands along the grain
F=field(tone,1.2,5); st,st2=[],[]
for _ in range(760):
    i=rng.integers(len(HY:=np.where(hair)[0])) if _==0 else rng.integers(len(HY)); HX=np.where(hair)[1] if _==0 else HX; x,y=float(HX[i]),float(HY[i]); v=at(tone,x,y)
    if v>.93 and rng.random()<.8: continue
    p=follow(x,y,F,5,int(rng.integers(8,26)),lambda a,c:at(hair,a,c)>0)
    if len(p)<6: continue
    (st if rng.random()<.8 else st2).append((p[::2],float(np.clip(v*rng.uniform(.45,.95)-.04,.08,.8))))
lay('hair',1,st,9); lay('hair',2,[(p,min(.9,v+.08)) for p,v in st2[:110]],5)
shine=[(p,.93) for p,v in st2[110:180]]; lay('hair light',1,shine,1)
cub=lambda p:CubicSpline(np.array(p,float)[:,0],np.array(p,float)[:,1],bc_type='natural')
def bez(a,b,c,n=8): t=np.linspace(0,1,n)[:,None]; a,b,c=map(np.array,(a,b,c)); return (1-t)**2*a+2*t*(1-t)*b+t*t*c
BY,BX=np.where(brow); st=[]
for _ in range(1150):
    i=rng.integers(len(BY)); x,y=float(BX[i]),float(BY[i]); v=at(tone,x,y)
    if v>.80: continue
    L=x<640; a={True:np.interp(x,[205,250,330,450,560],[2.2,2.75,3.05,3.45,4.05]),False:np.interp(x,[718,800,900,1000,1050,1100],[-.95,-.50,-.28,-.12,.75,1.1])}[L]+rng.normal(0,.10); l=rng.uniform(13,25); k=(-1 if L else 1)*rng.uniform(.05,.3)
    st.append((bez((x-l*.4*np.cos(a),y-l*.4*np.sin(a)),(x+l*.1*np.cos(a),y+l*.1*np.sin(a)),(x+l*.6*np.cos(a+k),y+l*.6*np.sin(a+k)),5),float(np.clip(v*rng.uniform(.35,.85),.06,.6))))
st.sort(key=lambda s:(s[0][0][0]//14,s[0][0][1])); ch=[]
for i in range(0,len(st)-5,5):
    g=st[i:i+5]
    if max(np.hypot(*(g[j+1][0][0]-g[j][0][0])) for j in range(4))>22: ch+=[(s[0],s[1]) for s in g[::2]]; continue
    ch.append((np.vstack([h for s in g for h in (s[0],s[0][::-1])]),float(np.mean([s[1] for s in g]))))
lay('brows',1,ch,6); lay('brows',2,[s for s in st[::9]],3)
# 4. the eyes, line by line
UL=cub([(238,338),(262,352),(290,343),(330,322),(375,308),(420,308),(460,322),(495,348),(528,386)]); LL=cub([(285,350),(310,374),(350,391),(400,399),(450,396),(490,390),(528,388)])
UR=cub([(768,384),(790,358),(820,332),(860,312),(900,307),(945,316),(985,334),(1018,345)]); LR=cub([(768,386),(800,391),(850,396),(900,395),(945,384),(980,364),(1005,346)])
def along(f,a,b,n=26): x=np.linspace(a,b,n); return np.stack([x,f(x)],1)
for (cx,cy,r,_,_),up,lo in zip(EYE,(UL,UR),(LL,LR)):
    I=[]; 
    for i in range(230):                                                  # fibres of the iris, darkest at the rim
        t=rng.uniform(0,2*np.pi); a,b_=(rng.uniform(.40,.5),rng.uniform(.62,.86)) if i%2 else (rng.uniform(.62,.74),1.0); q=np.array([(cx+r*k*np.cos(t+w_),cy+r*k*np.sin(t+w_)) for k,w_ in zip(np.linspace(a,b_,4),np.linspace(0,rng.uniform(-.05,.05),4))])
        if (q[:,1]<up(q[:,0])+2).any() or (q[:,1]>lo(q[:,0])-1).any(): continue
        I.append((q,float(np.clip((.26 if i%2==0 else .40)+rng.normal(0,.09)+.16*np.sin(t)*(i%2),.1,.72))))
    I.sort(key=lambda s:np.arctan2(s[0][0][1]-cy,s[0][0][0]-cx)); ev=[[q for q in I if (np.hypot(*(q[0][0]-(cx,cy)))<r*.55)==z] for z in (True,False)]
    I=[(np.vstack([h for s in z[i:i+4] for h in (s[0],s[0][::-1])]) if max([abs(z[i+j+1][0][0]-z[i+j][0][0]).max() for j in range(len(z[i:i+4])-1)]+[0])<9 else z[i][0],z[i][1]) for z in ev for i in range(0,len(z),4)]
    lay('iris',1,I,7)
    ring=[np.array([(cx+(r+d)*np.cos(t),cy+(r+d)*np.sin(t)) for t in np.linspace(0,2*np.pi,90)]) for d in (0,-1.4)]
    arcs=[]
    for q in ring:
        k=(q[:,1]>up(q[:,0])+1)&(q[:,1]<lo(q[:,0])); 
        for run in np.split(np.arange(90),np.where(np.diff(k.astype(int)))[0]+1):
            if k[run[0]] and len(run)>3: arcs.append((q[run],.12))
    lay('iris rim',2,arcs,1)
    lay('pupil',4,[(np.array([(cx+3+q*np.cos(t),cy-2+q*np.sin(t)) for t in np.linspace(0,6.6,26)]),.04) for q in (2,5,8,11,14)],1)
    sx=cx+(6 if cx<640 else 3); lay('the light',4,[(np.array([(sx-5,cy-21+k),(sx+5,cy-21+k)]),1.) for k in (0,3,6)],1)
    lay('the light',2,[(np.array([(cx-15,cy+20),(cx-9,cy+24),(cx-2,cy+26)]),.86)],1)
    a,b_=(242,527) if cx<640 else (769,1015); lay('lids',3,[(along(up,a,b_)+(0,k),.07) for k in (0,2)],1); lay('lids',2,[(along(up,a+12,b_-10)+(0,-3),.10),(along(up,a+16,b_-18)+(0,4),.16)],2)
    a,b_=(290,526) if cx<640 else (770,1002); lay('lids',1,[(along(lo,a,b_)+(0,k),.35) for k in (0,1)],1); lay('lids',2,[(along(lo,a+18,b_-18)+(0,7),.93)],1)
    U,Lw=[],[]; a,b_=(244,505) if cx<640 else (790,1014); n=74
    for i in range(n):
        x=a+(b_-a)*(i+rng.uniform(-.3,.3))/(n-1); x=float(np.clip(x,a,b_)); t=(x-a)/(b_-a); o=1-t if cx<640 else t; sg=-1 if cx<640 else 1; y=float(up(x)); g=i//3; k=(i%3-1)*.10
        lean=np.interp(o,[0,.3,.6,1],[-.35,.05,.45,1.0])+k+.10*np.sin(g*2.2); l=np.interp(o,[0,.3,.7,1],[13,25,34,36])*(.8+.2*np.sin(g*1.7))*rng.uniform(.88,1.05)
        U.append((bez((x,y),(x+sg*l*(.5*np.sin(lean)+.16),y-l*.16),(x+sg*l*np.sin(lean*.8),y-l*np.cos(lean*.8)),8),.07))
    a,b_=(300,496) if cx<640 else (812,992); n=46
    for i in range(n):
        x=a+(b_-a)*i/(n-1)+rng.uniform(-1.5,1.5); t=(x-a)/(b_-a); o=1-t if cx<640 else t; sg=-1 if cx<640 else 1; x=float(np.clip(x,a,b_)); y=float(lo(x))+5; l=rng.uniform(7,15)*(.75+.5*o); lean=-.15+.85*o+.2*np.sin(i*2.1)
        Lw.append((bez((x,y),(x+sg*l*.3*np.sin(lean),y+l*.6),(x+sg*l*np.sin(lean),y+l*np.cos(lean)),5),.2))
    [lay('lashes',w_,[(np.vstack([h for p,_ in U[i:i+12] for h in (p[:e],p[:e][::-1])]),.07) for i in range(0,len(U),12)],1) for w_,e in ((2,5),(1,8))]; lay('lower lashes',1,Lw,1)
lay('ledge',3,[(np.array([(0,21),(640,22),(1279,23)]),.2)],1); lay('ledge',2,[(np.array([(0,602),(100,601)]),.2),(np.array([(738,596),(1279,597)]),.2)],1)
cv2.imwrite(D+'/psim2.png',cv); json.dump(out,open(D+'/pplan2.json','w')); n=sum(len(g['strokes']) for g in out); print('groups',len(out),'strokes',n,'points',sum(len(p) for g in out for p in g['strokes']))
