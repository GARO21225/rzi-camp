import bpy, math, random, numpy as np
from mathutils import Vector
def vider():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s=bpy.context.scene; s.render.engine='CYCLES'; c=s.cycles; c.device='CPU'; c.use_denoising=True; c.denoiser='OPENIMAGEDENOISE'
    c.use_adaptive_sampling=True; c.adaptive_threshold=.03; c.max_bounces=7; c.diffuse_bounces=4; c.glossy_bounces=4; c.transmission_bounces=6; c.transparent_max_bounces=12; c.sample_clamp_indirect=6; c.caustics_reflective=c.caustics_refractive=False
    s.render.use_persistent_data=True; s.view_settings.view_transform='AgX'; return s
def lien(o,col=None): (col or bpy.context.scene.collection).objects.link(o); return o
class Mat:
    """Petit assistant de nœuds : m = Mat('nom'); m.n(type, **valeurs)"""
    def __init__(s,nom):
        s.m=bpy.data.materials.new(nom); s.m.use_nodes=True; s.t=s.m.node_tree; s.b=next(x for x in s.t.nodes if x.type=='BSDF_PRINCIPLED'); s.co=s.t.nodes.new('ShaderNodeTexCoord')
        s.pos=s.t.nodes.new('ShaderNodeNewGeometry').outputs['Position']
    def n(s,t,**k):
        x=s.t.nodes.new('ShaderNode'+t)
        for a,v in k.items():
            if a[0]=='_': setattr(x,a[1:],v)
            else:
                e=x.inputs[a.replace('_',' ')] if a.replace('_',' ') in x.inputs else x.inputs[a]
                if hasattr(v,'node'): s.t.links.new(v,e)
                else: e.default_value=v
        return x
    def l(s,a,b): s.t.links.new(a,b)
    def set(s,**k):
        for a,v in k.items():
            e=s.b.inputs[a.replace('_',' ')]
            if hasattr(v,'node'): s.l(v,e)
            else: e.default_value=v
        return s
    def rampe(s,f,*pts):
        r=s.n('ValToRGB',Fac=f); e=r.color_ramp.elements
        while len(e)<len(pts): e.new(.5)
        for x,(p,c) in zip(e,pts): x.position=p; x.color=(*c,1) if len(c)==3 else c
        return r.outputs['Color']
    def relief(s,h,force=.2,dist=.01):
        s.l(s.n('Bump',Height=h,Strength=force,Distance=dist).outputs['Normal'],s.b.inputs['Normal']); return s
def srgb(h):
    h=h.lstrip('#'); f=lambda v:(v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4); return tuple(f(int(h[i:i+2],16)/255) for i in (0,2,4))
def enduit(nom,c,rug=.85,sale=.18):
    m=Mat(nom); c=srgb(c); big=m.n('TexNoise',Vector=m.pos,Scale=.35,Detail=6).outputs[0]; fin=m.n('TexNoise',Vector=m.pos,Scale=90,Detail=3).outputs[0]
    m.set(Base_Color=m.rampe(big,(.3,tuple(x*(1-sale) for x in c)),(.7,c)),Roughness=rug); return m.relief(fin,.25,.004).m
def uni(nom,c,rug=.5,metal=0,**k):
    m=Mat(nom); m.set(Base_Color=(*srgb(c),1),Roughness=rug,Metallic=metal,**k); return m.m
def lames(nom,axe='h',larg=.14,tons=('#7a4a2a','#a06a40'),rug=.45):
    """Bois en lames : axe h = lames horizontales sur une façade, v = verticales, sol = parquet"""
    m=Mat(nom); s=m.n('SeparateXYZ',Vector=m.pos)
    X,Y,Z=s.outputs; add=m.n('Math',_operation='ADD'); m.l(X,add.inputs[0]); m.l(Y,add.inputs[1]); XY=add.outputs[0]
    v=m.n('CombineXYZ')
    a,b={'h':(XY,Z),'v':(Z,XY),'sol':(X,Y)}[axe]; m.l(a,v.inputs[0]); m.l(b,v.inputs[1])
    br=m.n('TexBrick',Vector=v.outputs[0],Color1=(0,0,0,1),Color2=(1,1,1,1),Mortar=(.5,.5,.5,1),Scale=1,Brick_Width=2.2,Row_Height=larg,Mortar_Size=.004 if axe!='sol' else .0015,_offset=.37)
    mp=m.n('Mapping',Vector=v.outputs[0],Scale=(1.2,22,1)); fil=m.n('TexNoise',Vector=mp.outputs[0],Scale=2.5,Detail=8,Roughness=.65).outputs[0]
    mix=m.n('Mix',_data_type='FLOAT'); mix.inputs[0].default_value=.55; m.l(br.outputs['Color'],mix.inputs[2]); m.l(fil,mix.inputs[3])
    col=m.rampe(mix.outputs[0],(.25,srgb(tons[0])),(.75,srgb(tons[1])))
    j=m.n('Mix',_data_type='RGBA'); m.l(br.outputs['Fac'],j.inputs[0]); m.l(col,j.inputs[6]); j.inputs[7].default_value=(.02,.012,.008,1)
    m.set(Base_Color=j.outputs[2],Roughness=rug); inv=m.n('Math',_operation='SUBTRACT'); inv.inputs[0].default_value=1; m.l(br.outputs['Fac'],inv.inputs[1])
    return m.relief(inv.outputs[0],.5,.006).m
def carreaux(nom,c1,c2,joint,l,h,rug=.5,decal=.5,axe='sol',jt=.006):
    m=Mat(nom); s=m.n('SeparateXYZ',Vector=m.pos); X,Y,Z=s.outputs; v=m.n('CombineXYZ')
    if axe=='mur': ad=m.n('Math',_operation='ADD'); m.l(X,ad.inputs[0]); m.l(Y,ad.inputs[1]); m.l(ad.outputs[0],v.inputs[0]); m.l(Z,v.inputs[1])
    else: m.l(X,v.inputs[0]); m.l(Y,v.inputs[1])
    br=m.n('TexBrick',Vector=v.outputs[0],Color1=(*srgb(c1),1),Color2=(*srgb(c2),1),Mortar=(*srgb(joint),1),Scale=1,Brick_Width=l,Row_Height=h,Mortar_Size=jt,_offset=decal)
    no=m.n('TexNoise',Vector=m.pos,Scale=3,Detail=8).outputs[0]; mx=m.n('Mix',_data_type='RGBA',_blend_type='MULTIPLY'); mx.inputs[0].default_value=.45; m.l(br.outputs['Color'],mx.inputs[6]); m.l(m.rampe(no,(.3,(.55,.55,.55)),(.7,(1,1,1))),mx.inputs[7])
    m.set(Base_Color=mx.outputs[2],Roughness=rug); inv=m.n('Math',_operation='SUBTRACT'); inv.inputs[0].default_value=1; m.l(br.outputs['Fac'],inv.inputs[1]); return m.relief(inv.outputs[0],.6,.006).m
def vitre(nom='vitre',teinte='#dfeaf2'):
    m=Mat(nom); t=m.n('BsdfTransparent',Color=(*srgb(teinte),1)); g=m.n('BsdfGlossy',Roughness=.015,Color=(1,1,1,1)); f=m.n('Fresnel',IOR=1.75); x=m.n('MixShader',Fac=f.outputs[0]); m.l(t.outputs[0],x.inputs[1]); m.l(g.outputs[0],x.inputs[2])
    m.l(x.outputs[0],next(n for n in m.t.nodes if n.type=='OUTPUT_MATERIAL').inputs[0]); return m.m
def lumiere(nom,c,force): m=Mat(nom); m.set(Base_Color=(0,0,0,1),Emission_Color=(*srgb(c),1),Emission_Strength=force); return m.m
_cube=None
def boite(x0,x1,y0,y1,z0,z1,mat,bis=.012,col=None):
    x0,x1=sorted((x0,x1)); y0,y1=sorted((y0,y1)); z0,z1=sorted((z0,z1))
    v=[(x,y,z) for x in(x0,x1) for y in(y0,y1) for z in(z0,z1)]; f=[(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)]
    me=bpy.data.meshes.new('b'); me.from_pydata(v,[],f); me.materials.append(mat); o=lien(bpy.data.objects.new('b',me),col)
    if bis and min(x1-x0,y1-y0,z1-z0)>bis*2.5: b=o.modifiers.new('b','BEVEL'); b.width=bis; b.segments=2; b.harden_normals=False
    return o
def cyl(p,q,r,mat,r2=None,n=10):
    p,q=Vector(p),Vector(q); d=q-p; me=bpy.data.meshes.new('c'); r2=r if r2 is None else r2; k=d.to_track_quat('Z','Y')
    v=[p+k@Vector((math.cos(a)*r,math.sin(a)*r,0)) for a in [i*2*math.pi/n for i in range(n)]]+[q+k@Vector((math.cos(a)*r2,math.sin(a)*r2,0)) for a in [i*2*math.pi/n for i in range(n)]]
    me.from_pydata(v,[],[(i,(i+1)%n,n+(i+1)%n,n+i) for i in range(n)]+[tuple(range(n))[::-1],tuple(range(n,2*n))]); me.materials.append(mat); me.shade_smooth(); return lien(bpy.data.objects.new('c',me))
def rideau(x0,x1,y,z0,z1,mat,amp=.045,axe='x'):
    n=max(12,int(abs(x1-x0)*60)); xs=np.linspace(x0,x1,n); v=[]; ph=random.random()*6
    for z in(z0,z1): v+=[((x,y+amp*math.sin(ph+(x-x0)*42)*(1 if z==z0 else .75),z) if axe=='x' else (y+amp*math.sin(ph+(x-x0)*42),x,z)) for x in xs]
    me=bpy.data.meshes.new('r'); me.from_pydata(v,[],[(i,i+1,n+i+1,n+i) for i in range(n-1)]); me.materials.append(mat); me.shade_smooth(); return lien(bpy.data.objects.new('r',me))
def feuillage(nom='feuille',c1='#24421c',c2='#5f8a35'):
    m=Mat(nom); r=m.n('ObjectInfo').outputs['Random']; no=m.n('TexNoise',Vector=m.pos,Scale=2.2).outputs[0]; m.set(Base_Color=m.rampe(no,(.3,srgb(c1)),(.7,srgb(c2))),Roughness=.5)
    tr=m.n('BsdfTranslucent',Color=(*srgb(c2),1)); x=m.n('MixShader',Fac=.35); m.l(m.b.outputs[0],x.inputs[1]); m.l(tr.outputs[0],x.inputs[2]); m.l(x.outputs[0],next(n for n in m.t.nodes if n.type=='OUTPUT_MATERIAL').inputs[0]); return m.m
def feuilles(centres,rayon,par,taille,mat,rng):
    c=np.repeat(np.array(centres),par,0); N=len(c); d=rng.normal(size=(N,3)); d/=np.linalg.norm(d,axis=1)[:,None]; p=c+d*(rayon*rng.random(N)**.45)[:,None]
    u=rng.normal(size=(N,3)); u/=np.linalg.norm(u,axis=1)[:,None]; w=np.cross(u,d); w/=np.linalg.norm(w,axis=1)[:,None]+1e-6; t=taille*(.6+.8*rng.random(N))[:,None]
    v=np.stack([p-u*t,p+w*t*.42,p+u*t,p-w*t*.42],1).reshape(-1,3); me=bpy.data.meshes.new('f'); me.vertices.add(4*N); me.vertices.foreach_set('co',v.ravel()); me.loops.add(4*N); me.loops.foreach_set('vertex_index',np.arange(4*N)); me.polygons.add(N); me.polygons.foreach_set('loop_start',np.arange(N)*4); me.update(calc_edges=True); me.materials.append(mat); return lien(bpy.data.objects.new('f',me))
def arbre(x,y,h,tronc,feu,seed=1,z=0):
    rnd=random.Random(seed); rng=np.random.default_rng(seed); bouts=[]
    def pousse(p,d,l,r,k):
        q=p+d*l; cyl(p,q,r,tronc,r*.72)
        if k==0: bouts.append(q); return
        for _ in range(3 if k>1 else 4):
            e=Vector((rnd.uniform(-1,1),rnd.uniform(-1,1),rnd.uniform(-.1,.7))); pousse(q,(d+e*.95).normalized(),l*rnd.uniform(.6,.8),r*.6,k-1)
        if k<3: bouts.append(q)
    pousse(Vector((x,y,z)),Vector((rnd.uniform(-.05,.05),rnd.uniform(-.05,.05),1)).normalized(),h*.34,h*.02,3)
    feuilles([tuple(b) for b in bouts],h*.115,420,.07,feu,rng)
def camera(p,cible,focale,niveau=True,dec=0):
    c=bpy.data.cameras.new('c'); c.lens=focale; o=lien(bpy.data.objects.new('c',c)); o.location=p; d=Vector(cible)-Vector(p)
    if niveau: c.shift_y=dec; d.z=0
    o.rotation_euler=d.to_track_quat('-Z','Y').to_euler(); bpy.context.scene.camera=o; return o
def ciel(elev,rot,force=1,soleil=1.0,taille=1.5):
    s=bpy.context.scene; w=bpy.data.worlds.new('w'); s.world=w; w.use_nodes=True; t=w.node_tree; k=t.nodes.new('ShaderNodeTexSky')
    k.sun_elevation=math.radians(elev); k.sun_rotation=math.radians(rot); k.sun_intensity=soleil; k.sun_size=math.radians(taille); k.air_density=1.2
    b=next(n for n in t.nodes if n.type=='BACKGROUND'); t.links.new(k.outputs[0],b.inputs[0]); b.inputs[1].default_value=force
def glb(f,x,y,z,rot=0,ech=1,h=None):
    av=set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=f); n=[o for o in bpy.data.objects if o not in av]; e=lien(bpy.data.objects.new('g',None))
    for o in n:
        if o.type in('LIGHT','CAMERA'): bpy.data.objects.remove(o)
    n=[o for o in bpy.data.objects if o not in av and o is not e]; bpy.context.view_layer.update()
    pts=[o.matrix_world@Vector(c) for o in n if o.type=='MESH' for c in o.bound_box]; mi=Vector([min(p[i] for p in pts) for i in range(3)]); ma=Vector([max(p[i] for p in pts) for i in range(3)])
    if h: ech=h/(ma.z-mi.z)
    for o in n:
        if o.parent is None: o.parent=e; o.location-=Vector(((mi.x+ma.x)/2,(mi.y+ma.y)/2,mi.z))
    e.location=(x,y,z); e.rotation_euler=(0,0,math.radians(rot)); e.scale=(ech,)*3; return ma-mi
def rendre(f,l,h,ech,expo=0):
    s=bpy.context.scene; s.render.resolution_x=l; s.render.resolution_y=h; s.cycles.samples=ech; s.view_settings.exposure=expo
    try: s.view_settings.look='AgX - Medium High Contrast'
    except Exception as e: print(e)
    s.render.filepath=f; s.render.image_settings.file_format='PNG'; s.render.image_settings.color_mode='RGBA'; bpy.ops.render.render(write_still=True)
def palmier(x,y,h,tronc,feu,seed=1,z=0,n=22,L=2.6):
    rnd=random.Random(seed); rng=np.random.default_rng(seed); p=Vector((x,y,z)); inc=Vector((rnd.uniform(-.06,.06),rnd.uniform(-.06,.06),0)); k=14
    for i in range(k): q=p+Vector((0,0,h/k))+inc*(h/k)*(i/k)*2.2; cyl(p,q,.17-.06*i/k,tronc,.145-.06*i/k,12); p=q
    V=[]; 
    for i in range(n):
        az=i*2.399+rnd.random()*.3; el=1.25-1.75*(i/n); d=Vector((math.cos(az),math.sin(az),0)); pt=p.copy(); a=el; pas=L/26; lat=Vector((-d.y,d.x,0))
        for s in range(26):
            t=s/25; dirv=d*math.cos(a)+Vector((0,0,1))*math.sin(a); nv=pt+dirv*pas; a-=.075+.03*t; up=dirv.cross(lat).normalized()
            V+= [pt-lat*.018,pt+lat*.018,nv+lat*.014,nv-lat*.014]
            lg=.62*math.sin(math.pi*(.12+.84*t))**.8
            for sg in(-1,1):
                for u in(0,.5):
                    b=pt.lerp(nv,u); w=(lat*sg*.8+dirv*.62-up*(.0)+Vector((0,0,-.28-.25*rnd.random()))).normalized(); e=b+w*lg*(.9+.2*rnd.random()); m=b.lerp(e,.45); c=dirv*.024; V+=[b-c*.4,m-c,e,m+c]
            pt=nv
    N=len(V)//4; me=bpy.data.meshes.new('pal'); me.from_pydata([tuple(v) for v in V],[],[(4*i,4*i+1,4*i+2,4*i+3) for i in range(N)]); me.materials.append(feu); return lien(bpy.data.objects.new('pal',me))
def nuages(bas='#ffb27a',haut='#d7a3c4',f=.75):
    t=bpy.context.scene.world.node_tree; N=t.nodes; b=next(n for n in N if n.type=='BACKGROUND'); src=b.inputs[0].links[0].from_socket; co=N.new('ShaderNodeTexCoord'); s=N.new('ShaderNodeSeparateXYZ'); t.links.new(co.outputs['Generated'],s.inputs[0])
    z=N.new('ShaderNodeMath'); z.operation='ADD'; z.inputs[1].default_value=.12; t.links.new(s.outputs[2],z.inputs[0]); d=[]
    for i in(0,1): q=N.new('ShaderNodeMath'); q.operation='DIVIDE'; t.links.new(s.outputs[i],q.inputs[0]); t.links.new(z.outputs[0],q.inputs[1]); d.append(q)
    c=N.new('ShaderNodeCombineXYZ'); t.links.new(d[0].outputs[0],c.inputs[0]); t.links.new(d[1].outputs[0],c.inputs[1]); mp=N.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value=(.55,1.25,1); mp.inputs['Rotation'].default_value=(0,0,.5); t.links.new(c.outputs[0],mp.inputs[0])
    n=N.new('ShaderNodeTexNoise'); n.inputs['Scale'].default_value=1.5; n.inputs['Detail'].default_value=11; n.inputs['Roughness'].default_value=.6; n.inputs['Distortion'].default_value=.5; t.links.new(mp.outputs[0],n.inputs['Vector'])
    r=N.new('ShaderNodeValToRGB'); r.color_ramp.elements[0].position=.46; r.color_ramp.elements[1].position=.66; t.links.new(n.outputs[0],r.inputs[0]); r.color_ramp.elements[1].color=(f,f,f,1)
    g=N.new('ShaderNodeValToRGB'); g.color_ramp.elements[0].color=(*srgb(bas),1); g.color_ramp.elements[1].color=(*srgb(haut),1); g.color_ramp.elements[1].position=.5; t.links.new(s.outputs[2],g.inputs[0])
    lum=N.new('ShaderNodeMix'); lum.data_type='RGBA'; lum.blend_type='MULTIPLY'; lum.inputs[0].default_value=1; t.links.new(g.outputs[0],lum.inputs[6]); lum.inputs[7].default_value=(*(globals().get('NUAGE',.075),)*3,1)
    x=N.new('ShaderNodeMix'); x.data_type='RGBA'; t.links.new(r.outputs[0],x.inputs[0]); t.links.new(src,x.inputs[6]); t.links.new(lum.outputs[2],x.inputs[7]); t.links.new(x.outputs[2],b.inputs[0])
def enseigne(txt,x,y,z,t,mat):
    c=bpy.data.curves.new('e','FONT'); c.body=txt; c.size=t; c.extrude=.03; c.align_x='CENTER'; c.space_character=1.12; c.materials.append(mat); o=lien(bpy.data.objects.new('e',c)); o.location=(x,y,z); o.rotation_euler=(math.pi/2,0,0); return o
def point(x,y,z,w,c='#ffcf95',r=.08):
    l=bpy.data.lights.new('p','POINT'); l.energy=w; l.color=srgb(c); l.shadow_soft_size=r; o=lien(bpy.data.objects.new('p',l)); o.location=(x,y,z)
