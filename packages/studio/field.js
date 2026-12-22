import * as T from './vendor/three.module.js'
import {adamPlate} from './craft/plate.js'

// Survey-space visibility bake, in metres. Ambient energy through a horizontal
// opening of height H integrates H² / (π(r²+H²)²) over its plan. The divergence
// theorem reduces that integral to one signed arc per straight wall. Opposite
// edges cancel behind piers. Winding handles concave bays without a fan mesh.
// A coarser lattice suffices for this smooth field. The fine lattice stores
// the signed distance to the closest segment around the contact region.
const fields=new WeakMap()
// The light transport scale is deliberately local. The unoccluded room
// volume is already present in the diffuse irradiance probes.
const height=.395,rate=5,stride=3,step=1/(rate*stride),band=.8
const blendStart=.63
function broadField(data,broad,w,h,sx,sz,sign,edge){
 const [x,z,a,b,l]=edge
 for(let j=0;j<=h;j++){
   const dz=sz+j/rate-z
   for(let i=0;i<=w;i++){
     const dx=sx+i/rate-x,n=dz*a-dx*b,u=dx*a+dz*b
     const rr=n*n+height*height,r=Math.sqrt(rr),k=j*(w+1)+i
     data[k]+=sign*n/r*Math.atan2(r*l,rr+u*(u-l))
     const v=u<0?u:u>l?u-l:0
     broad[k]=Math.min(broad[k],n*n+v*v)
   }
 }
}
function interior(dist,parity,width,rows,sx,sz,edge){
   const [x,z,a,b,l]=edge
   // Rasterise exact distances in a narrow band, retaining the coarser
   // lattice far from contact. The blend avoids a seam at the band limit.
   const x0=Math.max(0,Math.floor((x+Math.min(0,a*l)-band-sx)/step))
   const x1=Math.min(width,Math.ceil((x+Math.max(0,a*l)+band-sx)/step))
   const z0=Math.max(0,Math.floor((z+Math.min(0,b*l)-band-sz)/step))
   const z1=Math.min(rows,Math.ceil((z+Math.max(0,b*l)+band-sz)/step))
   for(let j=z0;j<z1;j++){
     const dz=sz+(j+.5)*step-z
     if((dz<0)!==(dz<b*l)){
       const start=Math.ceil((x+dz*a/b-sx)/step-.5)
       if(start>=0&&start<width)parity[j*width+start]^=1
     }
     for(let i=x0;i<x1;i++){
       const dx=sx+(i+.5)*step-x
       const t=Math.max(0,Math.min(l,dx*a+dz*b)),px=dx-t*a,pz=dz-t*b
       const k=j*width+i,len=px*px+pz*pz
       if(dist[k]>len)dist[k]=len
     }
   }
}
function encode(w,rows,width,ambient,broad,dist,parity){
 for(let i=0;i<broad.length;i++)broad[i]=Math.sqrt(broad[i])
 const bytes=new Uint16Array(width*rows*2)
 for(let j=0,n=0;j<rows;j++){
   let inside=0
   const v=(j+.5)/stride,row=Math.floor(v),f=v-row
   for(let i=0;i<width;i++,n++){
     inside^=parity[n]
     const u=(i+.5)/stride,col=Math.floor(u),g=u-col
     const k=row*(w+1)+col
     const a=ambient[k]*(1-g)+ambient[k+1]*g
     const b=ambient[k+w+1]*(1-g)+ambient[k+w+2]*g
     let value=Math.sqrt(dist[n])
     if(value>blendStart){
       const near=broad[k]*(1-g)+broad[k+1]*g
       const far=broad[k+w+1]*(1-g)+broad[k+w+2]*g
       const blend=Math.min(1,(value-blendStart)/(band-blendStart))
       value=(blend<1?value*(1-blend):0)+(near+(far-near)*f)*blend
     }
     bytes[n*2]=T.DataUtils.toHalfFloat((inside?1:-1)*value)
     bytes[n*2+1]=T.DataUtils.toHalfFloat((a+(b-a)*f)/(2*Math.PI))
   }
 }
 return bytes
}
function bake(d){
 const path=d.id==='robert-adam'?adamPlate(d.path):d.path
 const edges=[]
 let area=0
 for(let i=0;i<path.length;i++){
   const [x,z]=path[i],[a,b]=path[(i+1)%path.length]
   const l=Math.hypot(a-x,b-z)
   if(l<1e-7)continue
   area+=x*b-z*a
   edges.push([x,z,(a-x)/l,(b-z)/l,l])
 }
 const sign=Math.sign(area)
 const w=Math.ceil((d.w+.54)*rate),h=Math.ceil((d.l+.54)*rate)
 const width=w*stride,rows=h*stride
 const sx=d.x-width*step*.5,sz=d.z-rows*step*.5
 const ambient=new Float32Array((w+1)*(h+1))
 const broad=new Float32Array(ambient.length).fill(Infinity)
 const dist=new Float32Array(width*rows).fill(Infinity)
 const parity=new Uint8Array(width*rows)
 for(const edge of edges){
   broadField(ambient,broad,w,h,sx,sz,sign,edge)
   interior(dist,parity,width,rows,sx,sz,edge)
 }
 const bytes=encode(w,rows,width,ambient,broad,dist,parity)
 const map=new T.DataTexture(bytes,width,rows,T.RGFormat,T.HalfFloatType)
 map.name=d.id+' enclosure'
 map.magFilter=map.minFilter=T.LinearFilter
 map.generateMipmaps=false;map.needsUpdate=true
 return {wallAtlas:{value:map},wallUV:{value:new T.Vector4(sx,sz,1/(width*step),1/(rows*step))}}
}
export function fieldUniforms(d){
 if(!fields.has(d))fields.set(d,bake(d))
 return fields.get(d)
}

export const fieldGLSL=`
uniform highp sampler2D wallAtlas;
uniform vec4 wallUV;

vec2 enclosureSample(vec2 world){
 return textureLod(wallAtlas,(world-wallUV.xy)*wallUV.zw,0.).rg;
}
float enclosureStrength(vec2 field,float height){
 // Blend broad sky loss with the near-wall contact core. The grazing
 // roll-off retains bounced light in the very tightest inside corners.
 float broad=clamp(1.-field.y,0.,.79);
 float core=exp(-8.6*max(field.x,0.));
 return 1.-(.355*broad+.082*core)*exp(-3.7*max(height,0.));
}
float wallDistance(vec2 world){return enclosureSample(world).x;}
float enclosureAO(vec2 world,float height){return enclosureStrength(enclosureSample(world),height);}
`

