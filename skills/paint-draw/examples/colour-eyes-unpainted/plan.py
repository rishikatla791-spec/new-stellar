"""The picture as brush strokes: wide ones first, then finer ones wherever it is still wrong."""
import sys,json,pickle,numpy as np,cv2
D=sys.argv[1]; base=cv2.imread(D+'/base.png'); H,W=base.shape[:2]
lab=lambda a: cv2.cvtColor(a.astype(np.float32)/255,cv2.COLOR_BGR2LAB)
rng=np.random.default_rng(3); cv2.setRNGSeed(3)
cv=np.full_like(base,255); out=[]
#        brush, grid, error allowed, colours, longest stroke (steps)
LAYERS=[(44,30,0,14,9),(20,14,2.2,18,9),(10,7,2.4,24,9),(5,4,3.6,28,8),(3,2.4,5.0,28,7),(2,1.8,6.5,28,7)]
def draw(im,p,w,c): cv2.polylines(im,[np.round(np.array(p)*16).astype(np.int32)],False,c,w,cv2.LINE_AA,4)
def sort_lay(name,w,strokes):
    """one colour at a time, the most used first"""
    g={}
    for p,c in strokes: g.setdefault(c,[]).append(p)
    for c,ps in sorted(g.items(),key=lambda kv:-len(kv[1])):
        for p in ps: draw(cv,p,w,c)
        out.append(dict(layer=name,size=w,color='%02x%02x%02x'%(c[2],c[1],c[0]),strokes=[[[round(float(x),1),round(float(y),1)] for x,y in p] for p in ps]))
for w,step,thr,n,most in LAYERS:
    ref=cv2.GaussianBlur(base,(0,0),max(.01,w*.22)) if w>3 else base
    L=lab(ref); err=np.linalg.norm(L-lab(cv),axis=2); area=cv2.blur(err,(max(1,int(step)),)*2)
    lum=cv2.GaussianBlur(L[...,0],(0,0),max(1,w*.4)); gx,gy=cv2.Sobel(lum,cv2.CV_32F,1,0),cv2.Sobel(lum,cv2.CV_32F,0,1)
    px=L[area>max(thr,.01)]; px=px[rng.choice(len(px),min(len(px),40000),replace=False)]
    _,_,cen=cv2.kmeans(px.astype(np.float32),n,None,(3,40,.2),2,cv2.KMEANS_PP_CENTERS)
    pal=(cv2.cvtColor(cen[None].astype(np.float32),cv2.COLOR_LAB2BGR)[0].clip(0,1)*255).round().astype(int)
    st=[]
    for y0 in np.arange(step/2,H,step):
        for x0 in np.arange(step/2,W,step):
            x,y=x0+rng.uniform(-.3,.3)*step,y0+rng.uniform(-.3,.3)*step; xi,yi=min(W-1,max(0,int(x))),min(H-1,max(0,int(y)))
            if area[yi,xi]<=thr and thr: continue
            c0=L[yi,xi]; k=int(np.argmin(((cen-c0)**2).sum(1))); ck=cen[k]; p=[(x,y)]; dx=dy=0.
            for i in range(most):
                a,b=-gy[yi,xi],gx[yi,xi]; m=np.hypot(a,b)
                if m<.25:
                    if not(dx or dy): t=rng.uniform(-.5,.5); dx,dy=np.cos(t),np.sin(t)
                    a,b=dx,dy
                else: a,b=a/m,b/m
                if a*dx+b*dy<0: a,b=-a,-b
                a,b=.6*a+.4*dx,.6*b+.4*dy; m=np.hypot(a,b) or 1; dx,dy=a/m,b/m
                x,y=x+dx*max(2,w*.8),y+dy*max(2,w*.8)
                if not(0<=x<W and 0<=y<H): break
                xi,yi=int(x),int(y)
                if i>0 and np.linalg.norm(L[yi,xi]-ck)>max(3.5,np.linalg.norm(L[yi,xi]-lab(cv[yi:yi+1,xi:xi+1])[0,0])): break
                p.append((x,y))
            if len(p)<2: p.append((min(W-1,p[0][0]+.8),p[0][1]))
            st.append((p,tuple(int(v) for v in pal[k])))
    rng.shuffle(st); sort_lay('paint %d'%w,w,st); e=np.linalg.norm(lab(base)-lab(cv),axis=2); print(w,len(st),'error %.2f'%e.mean(),flush=True)
    cv2.imwrite(D+'/sim%d.png'%w,cv)
# hairs: the whole hair thin, its root again thicker, so it tapers
hs=pickle.load(open(D+'/hairs.pkl','rb')); thick,thin=[],[]
for p,a,b,c in hs:
    c=tuple(int(round(v*255)) for v in c[::-1]); thin.append((p,c))
    if a>1.4: thick.append((p[:max(2,int(len(p)*(.62 if a>2 else .5)))],c))
sort_lay('hair roots',2,thick); big=[(p[:max(2,int(len(p)*.36))],tuple(int(round(v*255)) for v in c[::-1])) for p,a,b,c in hs if a>2]
sort_lay('lash roots',3,big); sort_lay('hair tips',1,thin)
cv2.imwrite(D+'/sim.png',cv); json.dump(out,open(D+'/plan.json','w'))
n=sum(len(g['strokes']) for g in out); pts=sum(len(p) for g in out for p in g['strokes']); print('groups',len(out),'strokes',n,'points',pts)
