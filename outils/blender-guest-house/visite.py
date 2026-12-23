import sys; sys.path.insert(0,'.'); from commun import *
L,H,S=int(sys.argv[1]),int(sys.argv[2]),int(sys.argv[3]); random.seed(2); vider()
mur=enduit('mur','#f3f0ea',.85,.03); coupe=uni('coupe','#2b3140',.6); parq=lames('parq','sol',.16,('#8c6240','#bf9064'),.38); carr=carreaux('carr','#e6e4df','#dedbd4','#b9b5ac',.6,.6,.18,0); carb=carreaux('carb','#8fa0a6','#a3b2b6','#d9dcdc',.3,.3,.2,.5)
drap=uni('drap','#f4f1ea',.95); bleu=uni('bleu','#33408b',.95); gris=uni('gris','#8b8f98',.95); chene=lames('chene','sol',.5,('#7a5233','#a4764c'),.4); blanc=uni('blanc','#f5f4f1',.35); noir=uni('noir','#1b1d22',.35,.4); inox=uni('inox','#c8ccd0',.25,1); cer=uni('cer','#ffffff',.08); marb=Mat('marb'); no=marb.n('TexNoise',Vector=marb.pos,Scale=2.2,Detail=12,Distortion=2.5).outputs[0]; marb.set(Base_Color=marb.rampe(no,(.44,(.8,.79,.77)),(.5,(.25,.25,.27)),(.56,(.82,.81,.79))),Roughness=.15); marb=marb.m
eau=vitre('eau'); feu=feuillage(); terre=uni('t','#35261b',1); pot=uni('pot','#c9b7a0',.7); ecran=uni('ecr','#07080a',.08); rng=np.random.default_rng(1)
def tissu(nom,c1,c2=None):
    m=Mat(nom); w=m.n('TexNoise',Vector=m.pos,Scale=400,Detail=2).outputs[0]; m.set(Base_Color=m.rampe(w,(.3,srgb(c1)),(.7,srgb(c2 or c1))),Roughness=1,Sheen_Weight=.4); return m.relief(w,.5,.002).m
def mou(x0,x1,y0,y1,z0,z1,mat,r=.05,pli=.0):
    o=boite(x0,x1,y0,y1,z0,z1,mat,0); b=o.modifiers.new('b','BEVEL'); b.width=min(r,(z1-z0)*.45); b.segments=4
    if pli:
        s=o.modifiers.new('s','SUBSURF'); s.subdivision_type='SIMPLE'; s.levels=s.render_levels=5; t=bpy.data.textures.new('t','CLOUDS'); t.noise_scale=.35; d=o.modifiers.new('d','DISPLACE'); d.texture=t; d.strength=pli; d.texture_coords='GLOBAL'
    for p in o.data.polygons: p.use_smooth=True
    return o
def tapis(x0,x1,y0,y1,c1,c2): boite(x0,x1,y0,y1,.0,.018,tissu('tp'+c1,c1,c2),.006)
def plante(x,y,h=1.2):
    cyl((x,y,0),(x,y,.34),.13,pot,.17,24); cyl((x,y,.3),(x,y,.33),.15,terre,n=24)
    feuilles([(x+.1*math.cos(i),y+.1*math.sin(i),.45+h*.1*i) for i in range(7)],.26,170,.06,feu,rng)
def lit(x,y,l=1.7,c='#33408b'):   # tête de lit contre y (mur du haut), centré en x
    mou(x-l/2-.08,x+l/2+.08,y-.1,y,.0,1.1,tissu('tete','#a89a86','#b8ab98'),.04); boite(x-l/2-.04,x+l/2+.04,y-2.12,y-.1,.08,.3,chene,.02); mou(x-l/2,x+l/2,y-2.08,y-.1,.3,.52,drap,.07)
    mou(x-l/2-.05,x+l/2+.05,y-2.1,y-.72,.47,.6,drap,.06,.05); mou(x-l/2-.06,x+l/2+.06,y-2.12,y-1.45,.56,.65,tissu('pl'+c,c),.05,.05)
    for s in(-1,1): mou(x+s*l*.25-.33,x+s*l*.25+.33,y-.55,y-.13,.5,.68,drap,.08,.03); mou(x+s*l*.2-.22,x+s*l*.2+.22,y-.78,y-.5,.54,.72,tissu('co'+c,c),.08,.02)
    for s in(-1,1):
        cx=x+s*(l/2+.32); boite(cx-.23,cx+.23,y-.45,y-.03,.12,.5,chene,.012); cyl((cx,y-.24,.5),(cx,y-.24,.72),.02,noir); cyl((cx,y-.24,.7),(cx,y-.24,.92),.13,lumiere('abj','#ffe4c0',4),.1,24)
def armoire(x0,x1,y0,y1,n=3):
    boite(x0,x1,y0,y1,0,1.24,blanc,.008)
    for i in range(1,n): p=x0+(x1-x0)*i/n; boite(p-.004,p+.004,y0-.003,y1+.003,.02,1.245,noir,0)
VIS=sys.argv[5]=='visite'; HM=2.7 if VIS else 1.25; EP=.14
def m(x0,x1,y0,y1): boite(x0,x1,y0,y1,0,HM,mur,.006); boite(x0-.002,x1+.002,y0-.002,y1+.002,HM,HM+.012,coupe,0)
def mx(y,x0,x1,trous=(),e=EP):
    x=x0
    for a,b in trous: m(x,a,y-e/2,y+e/2); x=b
    if x1-x>.02: m(x,x1,y-e/2,y+e/2)
def my(x,y0,y1,trous=(),e=EP):
    y=y0
    for a,b in trous: m(x-e/2,x+e/2,y,a); y=b
    if y1-y>.02: m(x-e/2,x+e/2,y,y1)
def fenx(y,a,b): m2=.95; boite(a,b,y-.11,y+.11,0,.12,mur,0); [boite(q,q+.05,y-.05,y+.05,.12,HM,noir,.004) for q in(a,(a+b)/2-.025,b-.05)]; boite(a,b,y-.05,y+.05,HM-.03,HM+.012,noir,0); boite(a,b,y-.008,y+.008,.12,HM-.03,eau,0)
def porte(x,y,ang,l=.88): 
    o=boite(0,l,-.02,.02,.01,HM-.02,chene,.004); o.location=(x,y,0); o.rotation_euler=(0,0,math.radians(ang)); k=boite(l-.12,l-.04,-.06,.06,.98,1.0,inox,.003); k.parent=o
# Appartement 13,2 x 9 : 3 chambres, séjour-cuisine, 2 salles d'eau
N=int(sys.argv[6]); X,Y=(13.2 if N>2 else 8.4),9.; E=.24; GR=N>2
boite(-.12,X+.12,-.12,Y+.12,-.3,-.02,mur,.02); boite(0,X,0,Y,-.02,0,parq,0)
mx(Y,-.12,X+.12,((1.,3.2),(5.2,7.4))+(((9.6,12.),) if GR else ()),E); fenx(Y,1.,3.2); fenx(Y,5.2,7.4); fenx(Y,9.6,12.) if GR else 0
mx(0,-.12,X+.12,((1.2,5.6),(6.6,7.6))+(((9.2,10.7),) if GR else ()),E); fenx(0,1.2,5.6); fenx(0,9.2,10.7) if GR else 0
my(0,0,Y,(),E); my(X,0,Y,(),E)
mx(5.1,.12 if N>1 else 4.25,X-.12,(((3.0,3.9),) if N>1 else ())+((4.6,5.5),)+(((9.0,9.9),) if GR else ())); my(4.25,5.1,Y); my(8.4,5.1,Y) if GR else 0          # 2 chambres au nord + 1 ; couloir
mx(3.9,8.4,X-.12,((8.6,9.5),)) if GR else 0; my(8.4,0,3.9,()) if GR else 0; my(6.2,2.35,3.9); mx(3.9,6.2,8.4,((6.75,7.6),)); mx(2.35,6.2,8.4)
porte(3.0,5.19,176) if N>1 else 0; porte(5.5,5.17,75); (porte(9.0,5.17,100),porte(8.6,3.83,-100)) if GR else 0; porte(6.75,3.83,-95)
porte(6.6,.0,78,.98)
# chambres nord
if N>1: lit(2.1,Y-.14,1.7,'#33408b'); tapis(.7,3.5,5.95,7.6,'#d8d2c6','#c4bdb0'); armoire(.16,.72,5.3,7.0,2); plante(.5,8.3,1.5)
else:
    tapis(.6,3.7,5.6,8.3,'#d8d2c6','#c4bdb0'); boite(1.2,3.1,6.4,7.4,.72,.76,chene,.015); [boite(x-.03,x+.03,y-.03,y+.03,0,.72,noir,.004) for x in(1.3,3.0) for y in(6.5,7.3)]; [glb('m/SheenChair.glb',x,y,0,a,1,.85) for x in(1.7,2.6) for y,a in((6.2,180),(7.6,0))]; plante(3.9,8.5,1.4)
lit(6.3,Y-.14,1.7,'#9c5a33'); tapis(4.9,7.7,5.95,7.6,'#cfd4de','#b9c0cd'); armoire(7.72,8.3,5.3,7.0,2)
if GR: lit(11.,Y-.14,1.7,'#4f6b57'); tapis(9.6,12.4,5.95,7.6,'#ddd5c5','#cbbfa9'); armoire(12.5,13.05,5.3,7.4,2); boite(8.52,9.0,6.6,8.0,.7,.74,chene,.01); boite(8.55,8.62,6.65,7.95,0,.7,noir,0); glb('m/SheenChair.glb',9.25,7.3,0,90,1,.85)
# salon
tapis(1.1,4.4,1.05,3.5,'#c9c4ba','#aeb2bd'); 
def canape(x0,x1,y0,y1,c):
    t=tissu('cn'+c,c); mou(x0,x1,y0,y1,.1,.32,t,.04); mou(x0,x1,y0,y0+.24,.1,.82,t,.08); mou(x0,x0+.2,y0,y1,.1,.6,t,.07); mou(x1-.2,x1,y0,y1,.1,.6,t,.07); n=3; w=(x1-x0-.4)/n
    for i in range(n): a=x0+.2+i*w; mou(a+.01,a+w-.01,y0+.22,y1+.02,.3,.47,t,.06,.015); mou(a+.03,a+w-.03,y0+.2,y0+.42,.45,.86,t,.08,.02)
    mou(x0+.25,x0+.68,y0+.36,y0+.52,.48,.84,bleu,.07,.02); mou(x1-.7,x1-.27,y0+.36,y0+.52,.48,.84,tissu('or','#d29a2e'),.07,.02)
canape(1.1,3.6,.55,1.5,'#787e8b'); boite(1.65,3.05,2.0,2.7,.36,.4,marb,.01); [cyl((x,y,0),(x,y,.36),.018,noir) for x in(1.75,2.95) for y in(2.1,2.6)]; glb('m/GlassVaseFlowers.glb',2.05,2.35,.4,20,1,.32)
boite(.35,2.75,4.62,5.02,.08,.48,chene,.012); boite(.75,2.35,4.93,4.97,.6,1.24 if HM<2 else 1.5,ecran,.006); mou(.3,1.05,2.1,2.85,.12,.44,tissu('fa','#b7a68c'),.1); mou(.28,.5,2.05,2.9,.12,.85,tissu('fa2','#b7a68c'),.09); plante(.55,.6,1.5); plante(4.62,.55,1.3)
# cuisine
boite(5.62,6.1,.16,.3,0,.0,blanc,0); boite(7.72,8.32,.2,2.25,0,.88,blanc,.006); boite(7.7,8.33,.18,2.27,.88,.92,marb,.006); boite(7.84,8.2,.45,.95,.915,.925,inox,.004); boite(7.8,8.24,1.3,1.9,.92,.927,ecran,.004); [cyl((x,y,.927),(x,y,.929),.08,uni('pl','#33363c',.3),n=28) for x in(7.92,8.12) for y in(1.45,1.75)]; cyl((8.24,.7,.92),(8.24,.7,1.16),.012,inox); cyl((8.24,.7,1.16),(8.05,.7,1.14),.012,inox)
boite(6.28,6.9,1.62,2.27,0,1.24 if HM<2 else 1.95,inox,.02); 
if N>1:
    pass
    boite(5.0,5.95,1.9,3.5,.72,.76,chene,.015); [boite(x-.03,x+.03,y-.03,y+.03,0,.72,noir,.004) for x in(5.1,5.85) for y in(2.0,3.4)]
    for x,r in((4.72,90),(6.02+.0,-90)): 
        for y in(2.3,3.1):
            if x<6: glb('m/SheenChair.glb',x,y,0,r,1,.85)
# salle d'eau couloir
boite(6.27,8.33,2.42,3.83,.0,.004,carb,0); boite(6.3,7.0,2.45,3.35,.004,.06,cer,.015); boite(7.0,7.012,2.45,3.35,.06,HM,eau,0); boite(7.2,8.3,2.45,2.9,.35,.82,chene,.01); boite(7.2,8.3,2.45,2.92,.82,.86,marb,.006); cyl((7.75,2.68,.86),(7.75,2.68,.95),.13,cer,.2,32); mou(7.9,8.3,3.32,3.7,.0,.42,cer,.09); mou(8.16,8.32,3.3,3.72,.0,.8,cer,.04)
# salle de bain sud-est + buanderie/bureau
if GR: boite(11.1,13.08,.12,3.83,.0,.004,carr,0); my(11.1,.12,3.83,((2.7,3.55),)); porte(11.1,2.7,170)
if GR: mou(11.35,13.0,.2,1.0,.0,.56,cer,.1); mou(11.47,12.88,.3,.9,.3,.575,uni('eaub','#a8d3de',.03),.12); boite(12.5,13.05,1.5,2.9,.35,.84,chene,.01); boite(12.48,13.06,1.48,2.92,.84,.88,marb,.006); [cyl((12.77,y,.88),(12.77,y,.97),.12,cer,.19,32) for y in(1.85,2.55)]; mou(11.3,11.7,1.5,1.92,.0,.42,cer,.09); tapis(11.75,12.35,1.7,2.7,'#e9e4d8','#dcd4c3')
if N==3: boite(8.55,10.0,.2,.85,.72,.76,chene,.012); [boite(x-.02,x+.02,.25,.8,0,.72,noir,0) for x in(8.65,9.9)]; boite(8.95,9.6,.3,.34,.86,1.22,ecran,.006); boite(9.1,9.45,.24,.4,.76,.775,noir,.004); glb('m/SheenChair.glb',9.25,1.15,0,180,1,.85); boite(10.6,11.0,.2,2.4,0,1.24,chene,.008)
for i in range(30 if N==3 else 0): h=random.uniform(.16,.24); y=.3+i*.066; boite(10.62,10.78,y,y+random.uniform(.02,.05),1.24,1.24+h,uni('li%d'%i,random.choice(('#33408b','#b5523a','#e2d8c5','#4d6b58','#2a2d33','#d29a2e')),.7),0)
for x in bpy.data.materials:
    if 'fabric' in x.name.lower() or 'mango' in x.name.lower() or 'velvet' in x.name.lower():
        b=next(q for q in x.node_tree.nodes if q.type=='BSDF_PRINCIPLED'); [x.node_tree.links.remove(l) for n_ in('Base Color','Sheen Tint') for l in list(b.inputs[n_].links)]; b.inputs['Base Color'].default_value=(*srgb('#4a5578'),1); b.inputs['Sheen Tint'].default_value=(1,1,1,1); print('MAT',x.name)
if N==4:
    av=set(bpy.data.objects); lit(0,0,1.35,'#b9862a'); armoire(-1.2,-.1,-3.55,-3.05,2) if 0 else 0; piv=lien(bpy.data.objects.new('piv',None))
    for q in set(bpy.data.objects)-av-{piv}: q.parent=piv
    piv.location=(9.95,.14,0); piv.rotation_euler=(0,0,math.pi); armoire(10.55,11.02,2.2,3.6,2); tapis(8.7,10.4,1.9,3.0,'#ddd5c5','#cbbfa9')

# ── Visite filmée : plafond, éclairage, extérieur au crépuscule, trajet de caméra ──
pl=enduit('plaf','#f6f4ef',.9,.02); boite(-.12,X+.12,-.12,Y+.12,HM+.0,HM+.12,pl,0)
spot=lumiere('spot','#fff0dc',16); led=lumiere('led','#ffe0b8',7)
for x,y in[(1.2,1.2),(3.2,1.2),(1.2,3.2),(3.2,3.2),(5.2,1.2),(5.2,3.4),(7.3,1.2),(1.1,6.2),(3.2,6.2),(5.2,4.5),(7.2,4.5),(6.3,6.3)]: cyl((x,y,HM-.012),(x,y,HM+.004),.045,spot,n=24); cyl((x,y,HM-.008),(x,y,HM+.003),.06,noir,n=24); point(x,y,HM-.12,11,'#ffecd2',.05)
boite(.2,4.1,4.99,5.03,HM-.1,HM-.07,led,0); boite(.75,2.35,4.985,5.0,.55,.57,led,0)
voil=uni('voil','#efe9dd',.95); [rideau(a,b,.32,.02,HM-.04,voil) for a,b in((1.0,1.75),(5.05,5.75))]; [rideau(a,b,Y-.32,.02,HM-.04,voil) for a,b in((.75,1.25),(2.95,3.45))]
# suspension, tableaux, lampadaire
cyl((5.47,2.7,HM),(5.47,2.7,1.95),.006,noir); cyl((5.47,2.7,1.72),(5.47,2.7,1.98),.26,lumiere('susp','#ffe2bd',4),.12,40); point(5.47,2.7,1.62,20,'#ffe2bd',.12)
def tableau(x0,x1,y,z0,z1,cs,s=1):
    boite(x0,x1,y-.02,y+.02,z0,z1,noir,.004); m=Mat('art'+str(x0)); n=m.n('TexNoise',Vector=m.pos,Scale=1.6,Detail=3,Distortion=3).outputs[0]; r=m.rampe(n,(.35,srgb(cs[0])),(.45,srgb(cs[1])),(.52,srgb(cs[2])),(.62,srgb(cs[3]))); m.set(Base_Color=r,Roughness=.7); boite(x0+.04,x1-.04,y-.024*s,y+.0,z0+.04,z1-.04,m.m,0) if s>0 else boite(x0+.04,x1-.04,y,y+.024,z0+.04,z1-.04,m.m,0)
tableau(0,1.5,0,1.25,2.15,('#1f2a5c','#efe6d4','#c98a2b','#33408b')); 
for o in list(bpy.data.objects)[-2:]: o.rotation_euler=(0,0,math.pi/2); o.location=(.145,1.75,0)
tableau(4.2+0,4.2,0,1,1.01,('#000000',)*4) if 0 else 0
cyl((.6,1.5,0),(.6,1.5,1.55),.012,noir); cyl((.6,1.5,1.5),(.6,1.5,1.8),.2,lumiere('lamp','#ffe0b8',4),.15,36); point(.6,1.5,1.4,12,'#ffe0b8',.1)
herbe=uni('h','#38502c',1); boite(-200,200,-200,200,-.5,-.35,herbe,0); fp=feuillage('fpal','#27471f','#5c8434'); tp=enduit('tpal','#7a6650',.95,.45)
for i,(x,y,h) in enumerate(((-1,-8,5.5),(4.5,-10,6.5),(8,-7,4.8),(-6,-12,7),(12,-13,8),(1.2,15,5),(4,17,6.5),(-3,18,7),(8,16,5.5))): palmier(x,y,h,tp,fp,i+3,-.4)
ciel(-.6,200,2.6,0); nuages()
from mathutils import Matrix
P=[((5.6,.95,1.5),(2.2,3.4,1.0)),((4.75,1.9,1.5),(1.7,3.7,.95)),((4.2,3.0,1.48),(1.5,2.4,.8)),((3.95,3.75,1.48),(2.9,5.6,1.1)),((3.48,4.55,1.5),(2.7,7.2,.95)),((3.42,5.35,1.5),(2.0,8.0,.8)),((3.35,5.75,1.5),(1.7,8.3,.75))]
def cr(l,t):
    n=len(l)-1; t=min(max(t,0),1)*n; i=min(int(t),n-1); u=t-i; a,b,c,d=[Vector(l[min(max(k,0),n)]) for k in(i-1,i,i+1,i+2)]; return .5*((2*b)+(c-a)*u+(2*a-5*b+4*c-d)*u*u+(3*b-a-3*c+d)*u**3)
NF=int(sys.argv[7]); cm=camera((0,0,1),(1,1,1),17,False); sc=bpy.context.scene; sc.render.resolution_x=L; sc.render.resolution_y=H; sc.cycles.samples=S; sc.view_settings.exposure=.45; sc.view_settings.look='AgX - Medium High Contrast'
sc.cycles.max_bounces=6; sc.render.image_settings.file_format='PNG'; ims=[int(v) for v in sys.argv[8].split(',')] if len(sys.argv)>8 else range(NF)
import os
for f in ims:
    o=sys.argv[4]%f
    if os.path.exists(o): continue
    t=f/(NF-1); t=t*t*(3-2*t)*.55+t*.45; p=cr([a for a,_ in P],t); c=cr([b for _,b in P],t); cm.location=p; cm.rotation_euler=(c-p).to_track_quat('-Z','Y').to_euler(); sc.render.filepath=o; bpy.ops.render.render(write_still=True)
