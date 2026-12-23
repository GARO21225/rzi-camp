import sys; sys.path.insert(0,'.'); from commun import *
L,H,S=int(sys.argv[1]),int(sys.argv[2]),int(sys.argv[3]); random.seed(4); vider()
W,D,NB,HR,HE=24.,13.,int(sys.argv[7])-1,3.6,3.15
anth=enduit('anth','#3f444e',.8,.12); blanc=enduit('blanc','#f1efea',.8,.08); orange=enduit('orange','#d9581c',.7,.08); bois=lames('bois','h',.15,('#54301a','#8d5530')); noir=uni('noir','#17191d',.35,.6); louv=uni('louv','#2c3037',.45,.3)
alu=uni('alu','#1c1f25',.35,.5); vit=vitre(); vitb=vitre('vb','#a9cbe0'); mint=uni('mint','#e6ddcf',.9); plaf=uni('plaf','#f2efe8',.9); sol=lames('parq','sol',.18,('#8a5f3c','#b98858')); voil=Mat('voile'); tr=voil.n('BsdfTranslucent',Color=(.9,.87,.8,1)); mx=voil.n('MixShader',Fac=.45); voil.set(Base_Color=(.85,.82,.76,1),Roughness=.9); voil.l(voil.b.outputs[0],mx.inputs[1]); voil.l(tr.outputs[0],mx.inputs[2]); voil.l(mx.outputs[0],next(n for n in voil.t.nodes if n.type=='OUTPUT_MATERIAL').inputs[0]); voil=voil.m
lum=[lumiere('l%d'%i,c,f) for i,(c,f) in enumerate((('#ffb765',15),('#ffc67e',12),('#ffab55',17)))]; led=lumiere('led','#ffd8a0',9); tissu=uni('tis','#3f5d86',.9); drap=uni('drap','#efece6',.9)
def piece(x0,x1,z,h,allume,balcon=True):
    y0,y1=.32,4.2; boite(x0-.1,x0,y0,y1,z,z+h,mint,0); boite(x1,x1+.1,y0,y1,z,z+h,mint,0); boite(x0,x1,y1,y1+.1,z,z+h,mint,0); boite(x0,x1,y0,y1,z+h-.03,z+h,plaf,0); boite(x0,x1,y0,y1,z-.02,z+.02,sol,0)
    cx=(x0+x1)/2; g=random.random()
    if g<.5: boite(cx-.9,cx+.9,2.1,4.1,z,z+.45,uni('lb','#5b3d28'),.02); boite(cx-.88,cx+.88,2.1,4.05,z+.45,z+.62,drap,.05); boite(cx-.95,cx+.95,4.1,4.18,z,z+1.25,uni('tl','#6d4c33'),.02); boite(cx-.9,cx+.9,2.08,3,z+.6,z+.68,tissu,.03)
    else: boite(cx-1,cx+1,3.1,4,z,z+.42,tissu,.08); boite(cx-1,cx+1,3.8,4.1,z,z+.85,tissu,.08); boite(cx-.5,cx+.5,1.9,2.4,z+.3,z+.36,uni('tb','#4a321f',.4),.01)
    boite(x0+.4,x0+1.2,4.16,4.19,z+1.4,z+2.0,uni('cad',random.choice(('#8c6a3c','#33408b','#b5523a','#4d6b58')),.6),0)
    if allume: boite(cx-.22,cx+.22,2-.22,2+.22,z+h-.16,z+h-.05,random.choice(lum),0); cyl((x1-.45,3.7,z),(x1-.45,3.7,z+1.3),.015,noir); cyl((x1-.45,3.7,z+1.3),(x1-.45,3.7,z+1.6),.17,random.choice(lum),.11,16)
def baie(x0,x1,z0,z1,vant,y=.12,ri=True):
    e=.06
    for a,b,c,d in((x0,x1,z0,z0+e),(x0,x1,z1-e,z1),(x0,x0+e,z0,z1),(x1-e,x1,z0,z1)): boite(a,b,y,y+.1,c,d,alu,.006)
    for i in range(1,vant): x=x0+(x1-x0)*i/vant; boite(x-.035,x+.035,y,y+.1,z0,z1,alu,.006)
    if z1-z0>1.8: boite(x0,x1,y+.01,y+.08,z1-.55,z1-.5,alu,.004)
    boite(x0+.03,x1-.03,y+.04,y+.052,z0+.03,z1-.03,vit,0)
    if ri: l=x1-x0; p=random.choice((.16,.22,.3)); rideau(x0+.02,x0+l*p,y+.3,z0,z1,voil); rideau(x1-l*p*random.choice((.6,1,1.4)),x1-.02,y+.3,z0,z1,voil)
def gc(x0,x1,y0,z):
    for k in range(7): zz=z+.12+k*.135; r=.011 if k<6 else .024; cyl((x0,y0,zz),(x1,y0,zz),r,noir); cyl((x0,y0,zz),(x0,0,zz),r,noir); cyl((x1,y0,zz),(x1,0,zz),r,noir)
    n=max(2,round((x1-x0)/1.1))
    for i in range(n+1): x=x0+(x1-x0)*i/n; boite(x-.018,x+.018,y0-.012,y0+.012,z,z+.93,noir,0)
mods=[0,8.2,16.2]; modl=[7.6,7.4,7.4]; ox=-W/2
eteints={(2,0),(4,3),(1,5),(3,1)}
def mur(x0,x1,z0,z1,trous,mat,y0=0,y1=.3):
    xs=x0
    for a,b,c,d in sorted(trous): boite(xs,a,y0,y1,z0,z1,mat,0); boite(a,b,y0,y1,z0,c,mat,0) if c>z0 else 0; boite(a,b,y0,y1,d,z1,mat,0); xs=b
    boite(xs,x1,y0,y1,z0,z1,mat,0)
# étages
for e in range(NB):
    z=HR+e*HE; tr=[]
    for k,m in enumerate(mods):
        a=ox+m+.55; tr+=[(a+.35,a+3.15,z+.12,z+2.62),(a+5.0,a+6.4,z+.95,z+2.45)]
    mur(ox,ox+W,z,z+HE,tr,anth)
    for k,m in enumerate(mods):
        a=ox+m+.55; bz=z+.12; baie(a+.35,a+3.15,bz,z+2.62,3); baie(a+5.0,a+6.4,z+.95,z+2.45,2)
        for (x0,x1,c,d) in((a+.35,a+3.15,bz,z+2.62),(a+5.0,a+6.4,z+.95,z+2.45)):   # encadrement blanc saillant
            for q in((x0-.13,x0,c-.0,d+.13),(x1,x1+.13,c,d+.13),(x0,x1,d,d+.13))+(((x0-.13,x1+.13,c-.1,c),) if c>z+.5 else ()): boite(q[0],q[1],-.07,.12,q[2],q[3],blanc,.008)
        piece(a-.1,a+3.6,z+.12,2.75,(e,2*k) not in eteints); piece(a+4.1,a+6.9,z+.12,2.75,(e,2*k+1) not in eteints)
        boite(a-.25,a+4.55,-1.45,0,z-.1,z+.1,blanc,.015); boite(a-.25,a+4.55,-1.47,-1.33,z-.16,z+.24,blanc,.012); gc(a-.18,a+4.48,-1.4,z+.2)
        boite(a+.4,a+3.9,-.02,0,z-.0,z+.0,blanc,0)
        for q in range(26): zz=z+.18+q*.1; o=boite(a+3.45,a+4.5,-.1,-.02,zz,zz+.065,louv,0)   # persiennes
        boite(a+1.7,a+1.82,-.7-.06,-.7+.06,z+HE-.13,z+HE-.1,led,0)
    boite(ox-.06,ox+W+.06,-.12,.0,z-.14,z+.12,blanc,.012)
    boite(ox+.31,ox+W-.61,.31,D-.31,z-.12,z+.1,plaf,0)
zt=HR+NB*HE
ob=ox+mods[1]-.3; boite(ob-.55,ob+.55,-.42,.05,HR-.3,zt+1.5,orange,.015)
# pignon droit + arrière
for e in range(NB+1):
    z=0 if e==0 else HR+(e-1)*HE; h=HR if e==0 else HE; xs=W/2; tr=[(2.2,3.0),(5.6,6.4),(9.6,10.4)]
    ys=.3
    for a,b in tr: boite(xs-.3,xs,ys,a,z,z+h,blanc if e%1==0 else anth,0); boite(xs-.3,xs,a,b,z,z+1.0,blanc,0); boite(xs-.3,xs,a,b,z+2.4,z+h,blanc,0); boite(xs-.14,xs-.12,a,b,z+1,z+2.4,vitb,0); boite(xs-.6,xs-.55,a,b,z+1,z+2.4,voil,0); [boite(xs-.16,xs-.08,c,d,z+q,z+r,alu,0) for c,d,q,r in((a,b,1,1.05),(a,b,2.35,2.4),(a,a+.05,1,2.4),(b-.05,b,1,2.4),(a+.37,a+.42,1,2.4))]; ys=b
    boite(xs-.3,xs,ys,D-.3,z,z+h,blanc,0)
    if e: boite(xs,xs+.07,-.12,D,z-.14,z+.12,anth,.01)
    boite(-W/2,-W/2+.3,.3,D-.3,z,z+h,blanc,0)
boite(-W/2,W/2,D-.3,D,0,zt,blanc,0)
boite(W/2-3.2,W/2+.02,-.05,.0,HR,zt,anth,0) if 0 else 0
# toiture
boite(ox-.1,ox+W+.1,-.15,.15,zt,zt+1.1,blanc,.0); boite(W/2-.15,W/2+.1,.15,D,zt,zt+1.1,blanc,.0); boite(ox-.1,ox+.15,.15,D,zt,zt+1.1,blanc,.0); boite(ox,ox+W,0,D,zt-.05,zt+.1,plaf,0)
boite(ox+1,ox+6,3,9,zt+.1,zt+3.2,anth,.02); boite(ox+.7,ox+6.3,2.7,9.3,zt+3.2,zt+3.4,blanc,.02)
# rez-de-chaussée : vitrine bois et verre, entrée, claustra bois
boite(ox,ox+W,.0,.02,0,0,bois,0); tr=[(ox+.6,ox+7,.75,3.0),(ox+8.6,ox+13.4,.0,2.9),(ox+15.4,ox+22.8,.35,2.9)]; mur(ox,ox+W,0,HR,tr,bois)
baie(*tr[0],5,ri=False); baie(*tr[1],4,ri=False); baie(*tr[2],6)
piece(ox+.3,ox+7.3,.05,3.2,True); piece(ox+8.3,ox+13.7,.05,3.2,True); piece(ox+15.1,ox+23.2,.05,3.2,True)
for i in range(38): x=ox+15.45+i*.195; boite(x,x+.05,-.16,-.04,.35,2.9,bois,0) if i%3 else 0
boite(ox+7.9,ox+14.1,-2.4,0,3.0,3.2,noir,.02)
for i in range(4): boite(ox+8.7+i*1.55,ox+8.9+i*1.55,-1.4,-1.2,2.985,3.0,led,0)
for x in(ox+8.05,ox+13.95): boite(x-.05,x+.05,-2.3,-2.2,.0,3.0,noir,.006)
boite(ox-.05,ox+W+.05,-.14,0,HR-.28,HR+.12,blanc,.015)
# abords
pave=carreaux('pave','#a29d94','#8d8982','#55524d',.6,.3,.6); rue=Mat('rue'); g=rue.n('TexNoise',Vector=rue.pos,Scale=140,Detail=4).outputs[0]; f=rue.n('TexNoise',Vector=rue.pos,Scale=.5,Detail=5).outputs[0]; rue.set(Base_Color=rue.rampe(g,(.35,(.018,.018,.02)),(.7,(.075,.075,.08))),Roughness=rue.rampe(f,(.42,(.12,)*3),(.62,(.6,)*3))); rue=rue.relief(g,.35,.006).m
boite(-60,60,-4.6,40,-.25,-.02,pave,0); boite(-2500,2500,-2500,2500,-.6,-.32,uni('loin','#4a5040',1),0); bord=enduit('bord','#b9b5ac'); 
for i in range(60): boite(-60+i*2,-60+i*2+1.985,-4.78,-4.6,-.25,0,bord,.02)
boite(-90,90,-60,-4.78,-.3,-.15,rue,0); marq=uni('marq','#d9d6cc',.7)
for i in range(-8,9): boite(i*6-1.5,i*6+1.5,-9.9,-9.78,-.15,-.147,marq,0)
muret=enduit('muret','#d8d3c8'); boite(W/2+1.2,W/2+1.5,-2.4,D+4,0,1.0,muret,.02); terre=uni('terre','#3a2a1e',1)
feu=feuillage(); haie=feuillage('haie','#1f3d1b','#4a7030'); ecorce=enduit('ecorce','#5a4a3c',.95,.4); rng=np.random.default_rng(3)
for a,b in((ox+.4,ox+7.4),(ox+15,ox+23.6)):
    boite(a,b,-1.15,-.45,0,.42,muret,.02); boite(a+.06,b-.06,-1.1,-.5,.4,.43,terre,0); feuilles([(x,-.8,.62) for x in np.arange(a+.25,b-.1,.22)],.27,420,.04,haie,rng)
for i,(x,y,h) in enumerate(((-15.5,-3.4,7.6),(15.6,-3.3,6.6),(17.5,6,8.5),(-17.5,5,9),(-24,-3.4,7),(26,-3.2,7.4),(23,16,10),(-10,24,12),(8,26,11))): arbre(x,y,h,ecorce,feu,i+3)
for x in(-6.5,8.4): cyl((x,-4.1,0),(x,-4.1,4.6),.05,noir); cyl((x,-4.1,4.6),(x,-4.9,4.75),.035,noir); boite(x-.12,x+.12,-5.3,-4.8,4.72,4.76,noir,.01); boite(x-.09,x+.09,-5.25,-4.85,4.71,4.72,lumiere('lamp','#ffe0b0',60),0)
# voisins sobres, pour l'horizon
fpal=feuillage('fpal','#27471f','#5c8434'); tpal=enduit('tpal','#7a6650',.95,.45)
for i in range(16): arbre(-150+i*6.8+(i%3),42+(i%4)*6,8+(i*7)%5,ecorce,feu,40+i%5)
for i,(x,y,h) in enumerate(((-20.5,-2.9,8.6),(-15.2,-3.2,6.4),(-27,1,10),(-34,-3,7.6),(-24,9,11.5),(-42,6,10),(16.4,-2.6,6.2),(20,3.5,8.8),(24.5,-2.4,7.4),(29,8,11),(22,15,10.4),(36,2,9))): palmier(x,y,h,tpal,fpal,i+2)
# clôture de jardin végétalisée à la place des immeubles voisins
for a,b in((-60,-13.6),(15.2,60)): boite(a,b,2.4,2.7,0,1.5,muret,.02); feuilles([(x,2.2,1.25+.35*math.sin(x*3)) for x in np.arange(a,b,.42)],.55,230,.07,haie,rng)
# vie : voitures, balcons, enseigne, éclairages
glb('m/Car.glb',-10.5,-6.1,-.15,90,1,1.42)
for x in bpy.data.materials:
    if 'paint' in x.name.lower() or 'car' in x.name.lower():
        b=next((q for q in x.node_tree.nodes if q.type=='BSDF_PRINCIPLED'),None)
        if b and b.inputs['Base Color'].default_value[0]>.2 and b.inputs['Base Color'].default_value[1]<.15: b.inputs['Base Color'].default_value=(*srgb('#1d2a4d'),1)
        print('VOIT',x.name)

nb=feuillage('nb','#2f5226','#77a045'); pot=uni('pot','#d8d2c6',.6); rot=uni('rotin','#8a6a48',.7); cous=uni('cous','#efe7d8',.95)
for e in range(NB):
    for q,m in enumerate(mods):
        a=ox+m+.55; z=HR+e*HE+.1; u=(e*3+q)%4
        if u!=3: x=a+.05+(u==1)*4.1; cyl((x,-1.05,z),(x,-1.05,z+.42),.15,pot,.2,20); feuilles([(x,-1.05,z+.62),(x+.05,-1,z+.85)],.27,260,.075,nb,rng)
        if u in(0,2): x=a+2.2; boite(x-.3,x+.3,-.95,-.4,z+.3,z+.42,cous,.04); boite(x-.33,x+.33,-.42,-.34,z+.1,z+.85,rot,.02); [boite(x+s*.31-.025,x+s*.31+.025,-.95,-.36,z,z+.58,rot,.01) for s in(-1,1)]; cyl((x+.85,-.75,z),(x+.85,-.75,z+.48),.03,noir); cyl((x+.85,-.75,z+.48),(x+.85,-.75,z+.51),.26,rot,n=28)
        point(a+1.76,-.72,HR+(e+1)*HE-.3,9)
enseigne('GUEST HOUSE',ox+11,-2.44,3.21,.34,lumiere('ens','#ffdca8',7)); 
for x in(ox+9.2,ox+11,ox+12.8): point(x,-1.3,2.85,28)
for x in np.arange(ox+1.2,ox+7,1.8): point(x,-1.6,.12,5)
for x in np.arange(ox+15.8,ox+23.5,1.8): point(x,-1.6,.12,5)
for x in(-6.5,8.4): point(x,-5.05,4.55,120)
MODE=sys.argv[5]
if MODE=='soir': ciel(-2.2,298,1.0,.0); globals().__setitem__('N',0); nuages()
else: ciel(38,140,.32,.35,1.0)
k=max(.84,.5+.5*(NB+1)/6); P0=(17.5*k,-29*k,3.2); dist=math.hypot(17.5,29)*k
c=camera(P0,(-.3,0,0),27,True,((zt+1)*.5-3.0)/dist*27/36*1.12)
import json; from bpy_extras.object_utils import world_to_camera_view as wc
bpy.context.scene.render.resolution_x=L; bpy.context.scene.render.resolution_y=H; bpy.context.view_layer.update()
pj=lambda *p:[round(v,4) for v in (lambda q:(q.x,1-q.y))(wc(bpy.context.scene,c,Vector(p)))]
niv=[]
for e in range(NB+1):
    a=0 if e==0 else HR+(e-1)*HE; b=HR if e==0 else a+HE; y=-.1 if e==0 else -.12; niv.append([pj(-W/2,y,a),pj(W/2,y,a),pj(W/2,D,a),pj(W/2,D,b),pj(W/2,y,b),pj(-W/2,y,b)])
json.dump(niv,open(sys.argv[4].replace('.png','.json'),'w'))
rendre(sys.argv[4],L,H,S,float(sys.argv[6]))
