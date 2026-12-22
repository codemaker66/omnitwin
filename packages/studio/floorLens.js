import * as T from './vendor/three.module.js'

// Use the floor itself as the image plane. The render camera is the eye
// reflected in y=plane. Local right/up are +X/+Z. Turning the observer,
// changing focal length or jittering the film cannot move the sample grid.
// For a source at height H the reflected position is
// (eye.xz * H + source.xz * height) / (height + H). Align the raster
// phase to a typical lamp height. Offset by whole blocks to stay within
// the 35 cm border. Wrapping by 16 texels preserves mip phases 0..4.
// The lookup takes out exactly this offset at every height.
export function floorPhase(offset,eye,room,plane,w,h){
 const H=room.id==='grand-hall'?4.37:Math.min(3.2,.72*room.h)
 const p=H/(H+Math.max(0,eye.y-plane))
 function phase(dist,pixel){
   const period=(pixel>.028?8:16)*pixel
   return dist*p-Math.round(dist*p/period)*period
 }
 return offset.set(phase(eye.x-room.x,(room.w+.7)/w),phase(eye.z-room.z,(room.l+.7)/h))
}

export function aimFloor(camera,eye,room,plane,offset){
 const height=eye.y-plane
 if(!(height>.025))return false
 const left=room.x-eye.x+(offset?.x??0),top=room.z-eye.z+(offset?.y??0)
 const hw=room.w*.5+.35,hl=room.l*.5+.35
 const near=camera.near=height+.006,far=camera.far=height+Math.max(room.h+3,18)
 const s=near/height
 camera.position.set(eye.x,plane-height,eye.z)
 camera.rotation.set(Math.PI/2,0,0,'XYZ')
 camera.up.set(0,0,1)
 camera.updateMatrixWorld(true)
 camera.projectionMatrix.makePerspective((left-hw)*s,(left+hw)*s,(top+hl)*s,(top-hl)*s,near,far)
 camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
 return true
}

function coverage(context,format){
 // A driver may expose MSAA for RGBA8 but not RGBA16F. Colour and depth
 // must support the *same* sample count. Query once outside the frame loop.
 if(!context?.getInternalformatParameter)return 0
 const counts=f=>context.getInternalformatParameter(context.RENDERBUFFER,f,context.SAMPLES)??[]
 const depth=counts(context.DEPTH_COMPONENT24)
 return Math.max(0,...Array.from(counts(format)).filter(n=>n<=4&&depth.includes(n)))
}

export function floorLens(renderer,scene,ambient,compact,software){
 const camera=new T.PerspectiveCamera(),eye=new T.Vector3(),clear=new T.Color()
 camera.layers.set(2)
 // Walls cut away for the main view are still in the physical room.
 camera.layers.enable(3)
 const gl=renderer.getContext(),hdr=renderer.extensions.has('EXT_color_buffer_float')
 const samples=software||compact?0:coverage(gl,hdr?gl.RGBA16F:gl.RGBA8)
 const target=new T.WebGLRenderTarget(1,1,{
   type:hdr?T.HalfFloatType:T.UnsignedByteType,samples,resolveDepthBuffer:false,
   minFilter:T.LinearMipmapLinearFilter,magFilter:T.LinearFilter,generateMipmaps:true
 })
 const limit=Math.min(software?512:compact?1024:2048,renderer.capabilities.maxTextureSize)
 return (view,room,plane,render)=>{
   if(!room||!Number.isFinite(plane))return
   view.getWorldPosition(eye)
   const w=room.w+.7,h=room.l+.7
   const density=Math.min(software?26:compact?52:80,limit/Math.max(w,h))
   const dimension=metres=>Math.min(limit,Math.max(64,Math.ceil(metres*density/16)*16))
   const cols=dimension(w),rows=dimension(h)
   const offset=floorPhase(ambient.floorOffset.value,eye,room,plane,cols,rows)
   if(!aimFloor(camera,eye,room,plane,offset))return
   target.setSize(cols,rows)
   const old=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),mip=renderer.getActiveMipmapLevel()
   const bg=scene.background,alpha=renderer.getClearAlpha(),cut=ambient.cutPlane.value
   renderer.getClearColor(clear)
   try{
     ambient.cutPlane.value=plane+.006
     scene.background=null
     renderer.setClearColor(0,0)
     renderer.setRenderTarget(target)
     render(camera,target.height)
   }finally{
     ambient.cutPlane.value=cut
     scene.background=bg
     renderer.setClearColor(clear,alpha)
     renderer.setRenderTarget(old,face,mip)
   }
   ambient.varnish.value=target.texture
   ambient.hasMirror.value=1
 }
}

export const floorGLSL=`
// The boards keep the full photographed colour. Reconstruct the slope of
// the finish separately at a fixed physical scale. Pixel quad differences
// of the high-frequency pores otherwise steer the entire reflected image.
uniform vec2 floorOffset;
vec2 finishSlope(vec2 p,float pixel){
 vec2 size=vec2(21.135,10.59),limit=vec2(.435,.471);
 vec2 st=p/size;
 vec2 uv=.5+sign(st)*(limit-abs(abs(st)-limit));
 vec2 direction=1.-2.*step(limit,abs(st));
 float span=length(vec2(.009,pixel*.55));
 vec2 stepUV=direction*span/size;
 float lod=log2(max(1.,span*float(textureSize(oakDetail,0).x)/size.x));
 float a=textureLod(oakDetail,uv+vec2(stepUV.x,0.),lod).r-textureLod(oakDetail,uv-vec2(stepUV.x,0.),lod).r;
 float b=textureLod(oakDetail,uv+vec2(0.,stepUV.y),lod).r-textureLod(oakDetail,uv-vec2(0.,stepUV.y),lod).r;
 return clamp(vec2(a,b)*(.00105/span),vec2(-.03),vec2(.03));
}

// Approximate a glossy cone at a characteristic indoor source height.
// At grazing incidence the footprint stretches along the incident ray.
// All offsets are metres in XZ, including the much narrower timber lobe.
vec4 floorReturn(vec3 p,vec3 n,vec2 axis,float rough,vec2 dx,vec2 dy){
 vec2 extent=room.zw*2.+.7;
 vec2 density=vec2(textureSize(varnish,0))/extent;
 vec3 sight=cameraPosition-p;
 float distanceToEye=max(.04,length(sight));
 float cosView=clamp(sight.y/distanceToEye,0.,1.);
 float reach=min(8.,distanceToEye*3.2/(3.2+max(0.,sight.y)));
 vec2 lengthwise=sight.xz/max(.04,length(sight.xz));
 vec2 crosswise=vec2(-axis.y,axis.x);
 float cone=reach*(.0038+.067*rough*rough);
 float area=max(length(dx*density),length(dy*density));
 float width=cone*max(density.x,density.y);
 float lod=log2(max(1.32,sqrt(width*width+area*area*.55)));
 vec2 tilt=n.xz*reach*.31;
 vec2 uv=.5+(p.xz-room.xy-floorOffset+tilt)/extent;
 vec2 major=lengthwise*(cone*(1.-cosView)*1.8)/extent;
 vec2 grain=crosswise*(cone*.51)/extent;
 vec4 image=textureLod(varnish,uv,lod)*.26;
 image+=.19*(textureLod(varnish,uv+major,lod+.32)+textureLod(varnish,uv-major,lod+.32));
 image+=.12*(textureLod(varnish,uv+grain,lod+.27)+textureLod(varnish,uv-grain,lod+.27));
 return image+.12*textureLod(varnish,uv,lod+1.65);
}
`

// Roll off exceptional pin lights in linear colour before filtering.
// Only the reflected pass uses the shoulder. Preserve hue and direct light.
export const mirrorShoulder=`
 if(cutPlane>-1000.){
   float peak=max(outgoingLight.r,max(outgoingLight.g,outgoingLight.b));
   float tail=max(peak-8.,0.);
   if(tail>0.)outgoingLight*=(8.+tail/(1.+tail*.029))/peak;
 }
`
