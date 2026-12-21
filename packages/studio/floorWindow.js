import {Matrix4} from './vendor/three.module.js'

const pv=new Matrix4()
// Project a conservative receiver volume, including the bottom of the
// mouldings. Framebuffer Y runs in the opposite direction in the mirror.
// Mip construction samples neighbouring texels beyond the lookup taps.
// Carry two blocks at the coarsest sampled level plus normal/grain offsets.
// WebGLRenderTarget.scissor is in physical pixels, independent of DPR.
export function floorWindow(target,camera,room){
 if(!room)return false
 const {width:w,height:h}=target
 const {x,z,w:dx,l:dz,floor}=room
 const e=pv.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).elements
 let left=w,right=0,bottom=h,top=0
 for(let i=0;i<8;i++){
   const u=x+(i&1?1:-1)*(dx*.5+.46),v=floor+(i&2?.14:-.48),s=z+(i&4?1:-1)*(dz*.5+.46)
   const q=e[3]*u+e[7]*v+e[11]*s+e[15]
   if(!(q>camera.near))return false
   const px=.5*w*(1+(e[0]*u+e[4]*v+e[8]*s+e[12])/q)
   const py=.5*h*(1-(e[1]*u+e[5]*v+e[9]*s+e[13])/q)
   left=Math.min(left,px);right=Math.max(right,px)
   bottom=Math.min(bottom,py);top=Math.max(top,py)
 }
 const lod=Math.min(5.1,Math.max(.15,Math.log2(h*(.00085+.59**2*.017))))
 const pad=2**(1+Math.ceil(lod+1.75))+4
 left=Math.max(0,Math.floor(left-.012*w-pad))
 right=Math.min(w,Math.ceil(right+.012*w+pad))
 bottom=Math.max(0,Math.floor(bottom-.012*h-pad))
 top=Math.min(h,Math.ceil(top+.012*h+pad))
 if(!(right>left&&top>bottom)||(right-left)*(top-bottom)>=w*h*.93)return false
 target.scissor.set(left,bottom,right-left,top-bottom)
 return true
}
