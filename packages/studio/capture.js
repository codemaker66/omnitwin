// One scene-linear environment per occupied room. The six perspective views
// follow the survey frame rather than the presentation camera or its cut.
import * as T from './vendor/three.module.js'
import {practicalUniforms} from './transport.js'

const near=.06,far=48
const eye={value:new T.Vector3()}
export const probeUniforms={
 probeReady:{value:0},probeCube:{value:null},probeSize:{value:1},probeEye:eye,
 probeMin:{value:new T.Vector3()},probeMax:{value:new T.Vector3()}
}
// Reserve the depth sampler for the tracing pass. The material programs
// already have several lighting, shadow and microtexture samplers.
export const probeDepthUniforms={
 traceDepth:{value:null},traceClip:{value:new T.Vector2(near,far)},traceOrigin:eye
}

export const probeGLSL=`
uniform highp samplerCube probeCube;
uniform float probeReady,probeSize;
uniform vec3 probeEye,probeMin,probeMax;
vec3 roomRadiance(vec3 worldPosition,vec3 worldDir,float roughness){
 float d2=dot(worldDir,worldDir);
 if(probeReady<.5||!(d2>1.e-10&&d2<1.e10))return vec3(0.);
 vec3 ray=worldDir*inversesqrt(d2);
 // Clamp receivers on recessed window reveals just inside the proxy.
 // Parallel slab directions get a large *positive* exit distance.
 vec3 start=clamp(worldPosition,probeMin+.002,probeMax-.002);
 vec3 planes=mix(start-probeMin,probeMax-start,step(vec3(0.),ray));
 vec3 exits=planes/max(abs(ray),vec3(.000001));
 float distanceToWall=min(min(exits.x,exits.y),exits.z);
 vec3 fromEye=(start-probeEye)+ray*distanceToWall;
 float q2=dot(fromEye,fromEye);
 if(!(q2>1.e-8&&q2<1.e8))return vec3(0.);
 float invDist=inversesqrt(q2);
 vec3 direction=fromEye*invDist;
 // GGX slope width is proportional to squared perceptual roughness.
 // Carry that cone to the wall then back into capture angular space.
 // Hardware trilinear mips approximate the central lobe and wider tail.
 float r=clamp(roughness,.0,1.);
 float angularScale=clamp(distanceToWall*invDist,.28,2.6);
 float cone=probeSize*r*r*mix(angularScale,1.,r*r);
 float mip=log2(max(1.,cone*1.24));
 vec3 core=textureLod(probeCube,direction,mip).rgb;
 vec3 tail=textureLod(probeCube,direction,mip+1.65).rgb;
 return clamp(mix(core,tail,.205),vec3(0.),vec3(64.));
}
`

// The Robert Adam Room's bounding centre falls by the internal doors.
// The Reception Room has two square columns. Avoid the ceremonial arch,
// chandelier chains and the middle Saloon table when choosing an origin.
function locate(d){
 const p=eye.value
 p.set(d.x,d.floor+Math.min(1.76,d.h*.56),d.z)
 switch(d.id){
   case 'robert-adam':p.set(8.85,d.floor+1.68,-.33);break
   case 'reception':p.set(-7.91,d.floor+1.72,12.55);break
   case 'stairs':p.set(.05,1.45,9.42);break
   case 'saloon':p.z-=1.18;break
 }
 const margin=.095
 probeUniforms.probeMin.value.set(d.x-.5*d.w-margin,d.floor-.025,d.z-.5*d.l-margin)
 probeUniforms.probeMax.value.set(d.x+.5*d.w+margin,d.ceiling+.075,d.z+.5*d.l+margin)
}

export function probePass(gl,scene,compact,software,ambient){
 const u=probeUniforms,depth=probeDepthUniforms.traceDepth
 const size=compact?128:256
 const hdr=gl.extensions.has('EXT_color_buffer_float')
 let owner=null,target,rig
 // The signature includes every furniture root, even the last chair in
 // a theatre layout. Reuse its storage without a fixed furniture limit.
 const previous=[]
 function unbind(){
   u.probeReady.value=0
   u.probeCube.value=null
   depth.value=null
 }
 unbind()
 gl.domElement?.addEventListener?.('webglcontextrestored',()=>{owner=null;unbind()})
 // No hash collisions, string formatting or per-frame array allocation.
 // A dirty scene during a drag uses the normal IBL until the next still.
 // Ignore jitter, time spent moving the camera and individual wisps of cloud.
 function invalid(d,lights){
   let n=0,dirty=owner!==d
   function compare(v){
     if(previous[n]!==v){previous[n]=v;dirty=true}
     n++
   }
   function vector(v){compare(v.x);compare(v.y);compare(v.z)}
   compare(ambient.indoors.value)
   compare(ambient.evening.value)
   compare(ambient.sunLevel.value)
   compare(ambient.amber.value)
   compare(ambient.moon.value)
   vector(ambient.sourceDir.value)
   vector(ambient.solarDir.value)
   vector(ambient.beam.value)
   vector(ambient.climate.value);compare(ambient.climate.value.w)
   for(const level of lights.lampLevel.value)compare(level)
   compare(d.openings.value.length)
   for(const opening of d.openings.value)compare(opening)
   compare(+!!d.ceremony?.visible)
   for(const t of d.tables){
     // A replacement can occupy the same pose as the previous piece.
     compare(t.id);compare(+t.visible)
     vector(t.position);compare(t.rotation.y);compare(t.scale.x)
   }
   // A shorter layout may otherwise match the whole surviving prefix.
   if(previous.length!==n){previous.length=n;dirty=true}
   return dirty
 }
 function capture(d,lights){
   if(!target){
     target=new T.WebGLCubeRenderTarget(size,{
       type:hdr?T.HalfFloatType:T.UnsignedByteType,
       minFilter:T.LinearMipmapLinearFilter,magFilter:T.LinearFilter,
       generateMipmaps:true,depthBuffer:true,
       depthTexture:new T.CubeDepthTexture(size,T.UnsignedIntType)
     })
     rig=new T.CubeCamera(near,far,target)
     rig.coordinateSystem=T.WebGLCoordinateSystem
     rig.updateCoordinateSystem()
     // Layer 2 contains scene geometry and luminaires, layer 3 the cut walls.
     rig.layers.set(2);rig.layers.enable(3)
   }
   locate(d)
   rig.position.copy(eye.value)
   rig.updateMatrixWorld(true)
   const prior=gl.getRenderTarget(),face=gl.getActiveCubeFace?.()??0,mip=gl.getActiveMipmapLevel?.()??0
   const background=scene.background,override=scene.overrideMaterial
   const color=gl.getClearColor(new T.Color()),alpha=gl.getClearAlpha()
   const clear=gl.autoClear,shadow=gl.shadowMap.needsUpdate
   const indoor=ambient.indoors.value,phase=ambient.aoPhase.value
   const top=d.top?.visible,pendants=d.pendants?.visible,glow=d.glow.value
   const actors=d.form.getObjectByName('Scale rehearsal'),visible=actors?.visible
   const stairLayers=[]
   try{
     // Only the Hall has a surveyed canopy. For unmodelled soffits use
     // an indirect plaster return, never the exterior studio backdrop.
     const sky=ambient.sunLevel.value
     const lit=lights.lampHouse.value
     const plaster=new T.Color().setRGB(.012+sky*.25+lit*.27,.009+sky*.24+lit*.168,.007+sky*.229+lit*.088)
     gl.autoClear=true;gl.shadowMap.needsUpdate=false
     scene.background=null;scene.overrideMaterial=null
     gl.setClearColor(plaster,1)
     d.glow.value=0;ambient.aoPhase.value=0
     if(d.top){d.top.visible=true;ambient.indoors.value=1}
     if(d.pendants)d.pendants.visible=true
     // Dynamic figures are visible in planar reflections only. Do not
     // leave a frozen copy in the stationary room environment.
     if(actors)actors.visible=false
     if(d.stair)d.stair.traverse(o=>{
       if(o.isMesh){stairLayers.push([o,o.layers.mask]);o.layers.enable(2)}
     })
     for(let i=0;i<6;i++){
       target.texture.generateMipmaps=i===5
       gl.setRenderTarget(target,i)
       gl.render(scene,rig.children[i])
     }
   }finally{
     target.texture.generateMipmaps=true
     for(const [mesh,mask] of stairLayers)mesh.layers.mask=mask
     if(actors)actors.visible=visible
     if(d.top)d.top.visible=top
     if(d.pendants)d.pendants.visible=pendants
     d.glow.value=glow;ambient.indoors.value=indoor;ambient.aoPhase.value=phase
     gl.autoClear=clear;gl.shadowMap.needsUpdate=shadow
     scene.overrideMaterial=override;scene.background=background
     gl.setClearColor(color,alpha);gl.setRenderTarget(prior,face,mip)
   }
 }
 return function acquire(d,moving){
   unbind()
   if(software||!d?.root.visible||!d.form.visible||d.stage.value<.998)return
   const lights=practicalUniforms(d.id,d)
   if(invalid(d,lights)){
     owner=null
     if(moving)return
     capture(d,lights)
     owner=d
   }
   u.probeSize.value=size
   u.probeCube.value=target.texture
   depth.value=target.depthTexture
   u.probeReady.value=1
 }
}
