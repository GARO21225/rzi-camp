# Finition photo : halo des lumières, contraste doux, vignettage, grain fin
import sys,numpy as np; from PIL import Image,ImageFilter
def finir(i,halo=.5,vig=.16,grain=1.6):
    a=np.asarray(i.convert('RGB')).astype(float)/255; W=i.width; l=a**2.2; m=np.clip((l.max(2,keepdims=True)-.86)/.14,0,1)*l; h=0; M=Image.fromarray((np.clip(m,0,1)*255).astype('u1'))
    for r,p in((.004,.5),(.013,.32),(.04,.18)): h=h+p*(np.asarray(M.filter(ImageFilter.GaussianBlur(W*r))).astype(float)/255)
    l=1-(1-np.clip(l,0,1))*(1-np.clip(h*halo*np.array([1.12,1,.82]),0,1)); y,x=np.mgrid[-1:1:a.shape[0]*1j,-1:1:a.shape[1]*1j]; l*=(1-vig*np.clip(x*x+y*y-.35,0,None))[...,None]
    o=l**(1/2.2)*255+np.random.default_rng(1).normal(0,grain,a.shape[:2])[...,None]; return Image.fromarray(np.clip(o,0,255).astype('u1'))
if __name__=='__main__': finir(Image.open(sys.argv[1])).save(sys.argv[2],quality=int(sys.argv[3]) if len(sys.argv)>3 else 86,method=6)
