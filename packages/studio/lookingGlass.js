// Each pane is registered at the quad used by its original survey texture.
// Other faces in the same material atlas must keep their original shading.
import * as T from './vendor/three.module.js'
import {practicalUniforms} from './transport.js'

const pair=()=>({value:[new T.Vector4(),new T.Vector4()]})
export const lookingUniforms={
 lookingActive:{value:0},lookingTexture:{value:null},
 lookingPane:pair(),lookingFacing:pair()
}

export const lookingGLSL=`
uniform float lookingActive;
uniform sampler2D lookingTexture;
uniform vec4 lookingPane[2],lookingFacing[2];
vec3 lookingColour(vec3 base,vec3 worldPos,vec3 worldNormal,float kind,float zone){
 if(lookingActive<.5||!((zone==7.&&kind==8.)||(zone==4.&&kind==9.)))return base;
 vec3 px=dFdx(worldPos),py=dFdy(worldPos);
 for(int i=0;i<2;i++){
   vec4 plane=lookingPane[i],face=lookingFacing[i];
   if(face.w<=0.)continue;
   vec3 n=vec3(face.x,0.,face.y);
   vec3 r=vec3(-face.y,0.,face.x);
   vec3 p=worldPos-plane.xyz;
   if(abs(dot(p,n))>.00016||dot(n,worldNormal)<.99)continue;
   vec2 span=vec2(plane.w,face.z);
   vec2 uv=.5+vec2(dot(p,r),p.y)/span;
   if(any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.))))continue;
   // Filter at the projected pixel footprint. Keep the whole bilinear
   // footprint on this pane's half of the texture at every mip level.
   float size=float(textureSize(lookingTexture,0).y);
   vec2 dx=vec2(dot(px,r),px.y)/span;
   vec2 dy=vec2(dot(py,r),py.y)/span;
   float lod=clamp(.5*log2(max(1.,size*size*max(dot(dx,dx),dot(dy,dy)))),.18,log2(size)-4.);
   float border=.52*exp2(ceil(lod))/size;
   uv=clamp(uv,vec2(border),vec2(1.-border));
   uv.x=.5*(uv.x+float(i));
   vec4 seen=textureLod(lookingTexture,uv,lod);
   // Cleared texels represent missing model coverage. Keep the surveyed
   // reflection there, including partial coverage across the cut edge.
   vec3 silver=seen.rgb*vec3(.859,.897,.889);
   return base*(1.-face.w*seen.a)+face.w*silver;
 }
 return base;
}
`

const up=new T.Vector3(0,1,0)
function paneFrame(def){
 const {centre,normal,w,h,wall}=def
 const n=new T.Vector3(normal[0],0,normal[1]).normalize()
 const right=n.clone().cross(up)
 const mid=new T.Vector3().fromArray(centre)
 const camera=new T.PerspectiveCamera()
 camera.layers.set(2)
 camera.layers.enable(3) // restore walls hidden from the cutaway observer
 camera.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(right,up,n.clone().negate()))
 return {w,h,wall,mid,n,right,camera,eye:null,key:null,
  box:new T.Box3().setFromCenterAndSize(mid,new T.Vector3(Math.abs(right.x)*w,h,Math.abs(right.z)*w))}
}

// An off-axis frustum starts just beyond the actual silvered rectangle.
// Parallel surfaces behind the mirror and the viewer-side wall cut cannot
// fill the image. Camera jitter moves the receiver, never the capture.
function aim(p,observer,distance){
 const {mid,n,right,camera,w,h}=p
 camera.position.copy(observer).addScaledVector(n,-2*distance)
 const x=mid.dot(right)-observer.dot(right),y=mid.y-observer.y
 const near=camera.near=distance+.002,scale=near/distance
 camera.far=distance+48
 camera.projectionMatrix.makePerspective((x-w/2)*scale,(x+w/2)*scale,
   (y+h/2)*scale,(y-h/2)*scale,near,camera.far)
 camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
 camera.updateMatrixWorld(true)
}

function lighting(d,a){
 const levels=practicalUniforms(d.id).lampLevel.value
 return [levels,d.openings.value,a.sourceDir.value.toArray(),a.beam.value.toArray(),
   a.skyRadiance.value.toArray(),a.climate.value.toArray(),a.evening.value,
   d.pendants?.visible,Math.floor(a.windTime.value*3)].join('|')
}

export function lookingPass(gl,scene,compact,software,ambient){
 const u=lookingUniforms
 const observer=new T.Vector3(),m=new T.Matrix4(),frustum=new T.Frustum(),clear=new T.Color()
 const size=Math.min(compact?256:768,Math.floor(gl.capabilities.maxTextureSize/2))
 let target,owner,panes,frame=0
 gl.domElement?.addEventListener?.('webglcontextrestored',()=>{owner=null})
 function capture(i,p){
   const previous=gl.getRenderTarget(),alpha=gl.getClearAlpha(),auto=gl.autoClear
   const pending=gl.shadowMap.needsUpdate
   gl.getClearColor(clear)
   const face=gl.getActiveCubeFace(),mip=gl.getActiveMipmapLevel()
   try{
     target.viewport.set(i*size,0,size,size)
     target.scissor.copy(target.viewport)
     gl.setRenderTarget(target)
     gl.setClearColor(0,0)
     gl.autoClear=true
     gl.shadowMap.needsUpdate=false
     gl.render(scene,p.camera)
   }finally{
     gl.setRenderTarget(previous,face,mip)
     gl.shadowMap.needsUpdate=pending
     gl.autoClear=auto
     gl.setClearColor(clear,alpha)
   }
 }
 return (d,cam,moving,sample)=>{
   u.lookingActive.value=0
   u.lookingTexture.value=null
   if(!d?.lookingPanes?.length||software||size<128||d.stage.value<.999||!cam.isPerspectiveCamera)return
   if(owner!==d){
     panes=d.lookingPanes.map(paneFrame)
     owner=d
     frame=0
   }
   cam.getWorldPosition(observer)
   frustum.setFromProjectionMatrix(m.multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse))
   const key=lighting(d,ambient)
   let active=false
   for(let i=0;i<panes.length;i++){
     const p=panes[i],{mid,n,w,h,wall}=p
     const face=u.lookingFacing.value[i]
     face.w=0
     const distance=observer.dot(n)-mid.dot(n)
     if(distance<.03||!frustum.intersectsBox(p.box))continue
     if((wall[0]||wall[1])&&!d.form.children.some(o=>o.userData.wall?.[0]===wall[0]&&
       o.userData.wall[1]===wall[1]&&o.layers.isEnabled(0)))continue
     const range=Math.max(.1,observer.distanceTo(mid))
     const cosine=distance/range
     if(cosine<.042)continue
     let drift=p.eye?observer.distanceTo(p.eye)/range:Infinity
     // During movement update at most one reflection every four frames.
     // Return to the survey image if the last view is no longer nearby.
     const due=!moving||frame%(compact?12:8)===4*i
     if(due&&(drift>(moving?.009:1.e-8)||key!==p.key)){
       target??=new T.WebGLRenderTarget(2*size,size,{
         type:gl.extensions.has('EXT_color_buffer_float')?T.HalfFloatType:T.UnsignedByteType,
         generateMipmaps:true,minFilter:T.LinearMipmapLinearFilter,magFilter:T.LinearFilter})
       target.scissorTest=true
       aim(p,observer,distance)
       p.key=null
       capture(i,p)
       p.eye??=new T.Vector3()
       p.eye.copy(observer)
       p.key=key
       drift=0
     }
     const weight=(1-T.MathUtils.smoothstep(drift,.015,.083))*T.MathUtils.smoothstep(cosine,.042,.13)
     if(weight<=0||!p.eye)continue
     u.lookingPane.value[i].set(mid.x,mid.y,mid.z,w)
     face.set(n.x,n.z,h,weight)
     active=true
   }
   if(moving)frame++
   if(active){u.lookingTexture.value=target.texture;u.lookingActive.value=1}
 }
}

