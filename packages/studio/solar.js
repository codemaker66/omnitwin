// Orthographic light-space clipmaps for the direct window term. The main
// directional map handles the roofless model. A separate caster list lets
// light actually enter the apertures even with the interior ceiling visible.
import * as T from './vendor/three.module.js'
import {panes} from './apertures.js'
const V=()=>new T.Vector3()
export const solarUniforms={
 shadowTaps:{value:new Int32Array([7,12,6])},
 solarTier:{value:0},solarAtlas:{value:null},
 solarU:{value:V()},solarV:{value:V()},solarW:{value:V()},
 solarFar:{value:new T.Vector4()},solarNear:{value:new T.Vector4()},
 solarOrigin:{value:V()},solarSpan:{value:1}
}

export function solarPass(gl,scene,small){
 const u=solarUniforms
 const size=small||gl.capabilities.maxTextureSize<4096?1024:2048
 const dual=!small&&gl.capabilities.maxTextureSize>=4096
 const atlas=new T.WebGLRenderTarget(size*(dual?2:1),size,{
   minFilter:T.NearestFilter,magFilter:T.NearestFilter,generateMipmaps:false,
   depthBuffer:true,stencilBuffer:false
 })
 atlas.scissorTest=true
 u.solarAtlas.value=atlas.texture
 const sun=new T.OrthographicCamera(-1,1,1,-1,.25,64)
 sun.layers.set(7)
 // Store higher values nearer the light. Empty texels are black, so a
 // sample from beyond the caster silhouette is never a false blocker.
 const depth=new T.ShaderMaterial({side:T.DoubleSide,
   vertexShader:`
   attribute float kind;
   varying float materialId;
   varying float worldY;
   void main(){
     vec4 p=vec4(position,1.);
     #ifdef USE_INSTANCING
       p=instanceMatrix*p;
     #endif
     materialId=kind;
     vec4 wp=modelMatrix*p;
     worldY=wp.y;
     gl_Position=projectionMatrix*viewMatrix*wp;
   }`,uniforms:{floorHeight:{value:0}},
   fragmentShader:`
   uniform float floorHeight;
   varying float worldY;
   varying float materialId;
   void main(){
     float k=floor(materialId+.5);
     if(worldY<floorHeight+.003||k==6.||k==7.||k==15.||k==17.)discard;
     float v=floor((1.-gl_FragCoord.z)*16777215.+.5);
     gl_FragColor=vec4(floor(v/65536.),floor(mod(v,65536.)/256.),mod(v,256.),255.)/255.;
   }`})
 const centre=V(),look=V(),colour=new T.Color()
 const xAxis=u.solarU.value,yAxis=u.solarV.value,zAxis=u.solarW.value
 let last=null,signature='',nearX=Infinity,nearY=Infinity,wasPreview=false
 const castList=new WeakMap()
 function register(d){
   if(castList.get(d)===d.tables)return
   castList.set(d,d.tables)
   last=null
   function join(o){
     if(o.isMesh&&o.geometry.attributes.kind&&o.castShadow)o.layers.enable(7)
   }
   for(const group of d.tables??[])group.traverse(join)
   d.ceremony?.traverse(join)
   // Include built-in piers, furniture and raised stage pieces. The
   // facade and reveals are modelled by the separate aperture integrator.
   for(const o of d.form?.children??[]){
     const wall=o.userData.wall
     if(wall&&wall[0]===0&&wall[1]===0)join(o)
   }
 }
 function tile(row,x,y,width,slot){
   // Terms are in metres. Both grids share exactly the same light basis.
   row.set(x,y,width,size)
   Object.assign(sun,{left:x-width/2,right:x+width/2,bottom:y-width/2,top:y+width/2})
   sun.updateProjectionMatrix()
   atlas.viewport.set(slot*size,0,size,size)
   atlas.scissor.copy(atlas.viewport)
   gl.setRenderTarget(atlas)
   gl.render(scene,sun)
 }
 function reaches(d,n){
   const p=panes(d.id)
   for(let i=0;i<p.paneCount.value;i++){
     const f=p.paneFace.value
     if(f[i*4]*n.x+f[i*4+1]*n.z>.035&&p.panePosition.value[4*i+3]>=1&&
       (d.horizon?.value[i]??1)>.005&&(d.openings?.value[i]??1)>.005)return true
   }
   return false
 }
 return function update(d,cam,dir,inside,moving){
   u.solarTier.value=0
   if(!d||dir.y<=.0005||!reaches(d,dir)||d.t<.88)return
   register(d)
   let state=d.ceremony?.visible?'C':''
   for(const o of d.tables??[])state+=o.visible?[o.position.x,o.position.y,o.position.z,o.rotation.y,o.scale.x].join('/')+';':'-'
   const refresh=d!==last||dir.distanceToSquared(zAxis)>1e-13||signature!==state||wasPreview&&!moving
   if(refresh){
     zAxis.copy(dir).normalize()
     xAxis.set(zAxis.z,0,-zAxis.x)
     if(xAxis.lengthSq()<1e-8)xAxis.set(1,0,0)
     xAxis.normalize()
     yAxis.crossVectors(zAxis,xAxis).normalize()
     centre.set(d.x,d.floor+d.h*.5,d.z)
     u.solarOrigin.value.copy(centre)
     sun.up.copy(yAxis)
     const span=Math.hypot(d.w,d.h,d.l)+2.5
     u.solarSpan.value=span
     sun.position.copy(centre).addScaledVector(zAxis,span*.5+.25)
     sun.near=.25;sun.far=span+.25
     sun.lookAt(centre)
     depth.uniforms.floorHeight.value=d.floor
     nearX=nearY=Infinity
   }
   // A local inset tracks the guest, one snapped cell at a time. It is
   // unnecessary at dollhouse distances. Blend into the venue-scale tile
   // over the outer 19% instead of switching at a hard split plane.
   let local=inside&&dual,px=0,py=0
   if(local){
     cam.getWorldDirection(look).multiplyScalar(1.88).add(cam.position).sub(centre)
     px=Math.round(look.dot(xAxis)*2)*.5
     py=Math.round(look.dot(yAxis)*2)*.5
   }
   const crop=local&&(nearX!==px||nearY!==py)
   if(refresh||crop){
     const old=gl.getRenderTarget(),override=scene.overrideMaterial
     const a=gl.getClearAlpha(),pending=gl.shadowMap.needsUpdate
     gl.getClearColor(colour)
     try{
       gl.shadowMap.needsUpdate=false
       gl.setClearColor(0,0)
       scene.overrideMaterial=depth
       if(refresh){
         const extent=v=>Math.abs(v.x)*d.w+Math.abs(v.z)*d.l+Math.abs(v.y)*d.h
         tile(u.solarFar.value,0,0,Math.max(extent(xAxis),extent(yAxis))+.95,0)
       }
       if(crop)tile(u.solarNear.value,px,py,6,1)
     }catch(error){
       last=null;nearX=nearY=Infinity
       throw error
     }finally{
       gl.shadowMap.needsUpdate=pending
       scene.overrideMaterial=override
       gl.setRenderTarget(old);gl.setClearColor(colour,a)
     }
     if(crop){nearX=px;nearY=py}
     last=d;signature=state
     if(refresh)wasPreview=moving
   }
   u.solarTier.value=local?2:1
 }
}
export const solarGLSL=`
uniform highp sampler2D solarAtlas;
uniform ivec3 shadowTaps;
uniform float solarTier,solarSpan;
uniform vec3 solarOrigin,solarU,solarV,solarW;
uniform vec4 solarNear,solarFar;
float casterDelta(vec2 xy,float z,vec2 slope,vec2 offset,float pitch,int tile){
 ivec2 pixel=ivec2(floor(xy+offset));
 float depth=dot(texelFetch(solarAtlas,pixel+ivec2(tile,0),0).rgb,vec3(65536.,256.,1.)*(255./16777215.));
 // Correct the comparison on the tangent plane of the receiver.
 return (depth-z)*solarSpan-dot(slope,vec2(pixel)+.5-xy)*pitch;
}
float solarSample(vec3 proj,vec4 region,int tile,vec2 slope,float jitter){
 float px=region.z/region.w;
 vec2 uv=.5+(proj.xy-region.xy)/region.z;
 vec2 xy=uv*region.w;
 if(any(lessThan(uv,vec2(.018)))||any(greaterThan(uv,vec2(.982))))return 1.;
 // Half-angle of the Sun is about .00465 radians. Add a small source
 // spread to approximate the film of light transmitted through old glass.
 float bias=.0008+px*(.19+.23*length(slope));
 float search=clamp(.024/px,1.25,12.);
 vec2 v=vec2(cos(jitter),sin(jitter));
 mat2 spin=mat2(-.7373689,.6754903,-.6754903,-.7373689);
 float d=casterDelta(xy,proj.z,slope,vec2(0.),px,tile);
 float count=step(bias,d),sum=max(0.,d)*count;
 for(int i=0;i<shadowTaps.x;i++){
    d=casterDelta(xy,proj.z,slope,v*search*sqrt((float(i)+.22)/7.),px,tile);
    float weight=step(bias,d);
    count+=weight;sum+=max(0.,d)*weight;
    v=spin*v;
 }
 if(count<.5)return 1.;
 float gap=sum/count;
 float radius=min(14.,.77+gap*.0065/px);
 float shade=0.;
 for(int i=0;i<shadowTaps.y;i++){
    vec2 tap=v*(radius*sqrt((float(i)+.27)/12.));
    d=casterDelta(xy,proj.z,slope,tap,px,tile);
    shade+=smoothstep(bias,bias+.0015+length(tap)*px*.04,d);
    v=spin*v;
 }
 return 1.-shade*(1./12.);
}
// A short ray through the current depth image fills the sub-texel gap at
// fine receivers. Reject missing or distant samples. Never use a previous
// frame or assume an off-screen ray is blocked.
float screenContact(vec3 point,vec3 dir){
 if(onAO<.5||solarTier<.5)return 1.;
 vec3 p=(viewMatrix*vec4(point,1.)).xyz;
 vec3 ray=mat3(viewMatrix)*dir;
 vec2 px=.5*targetSize/vec2(inverseProjection[0][0],inverseProjection[1][1]);
 float footprint=-p.z/max(px.y,1.);
 if(footprint>.021)return 1.;
 float start=.006+footprint*1.31;
 float obstruction=0.;
 for(int i=0;i<shadowTaps.z;i++){
    float t=float(i)+.21+fract(aoPhase*.618);
    vec3 q=p+ray*(start+.005*t*t);
    if(q.z>=-.04)break;
    vec2 st=gl_FragCoord.xy+(q.xy/(-q.z)-p.xy/(-p.z))*px;
    if(any(lessThan(st,vec2(.5)))||any(greaterThanEqual(st,targetSize-.5)))break;
    float z=aoDepth(ivec2(st))*2.-1.;
    float eye=1./(inverseProjection[2].w*z+inverseProjection[3].w);
    float gap=-q.z-eye;
    float lower=.003+footprint*.92;
    float upper=lower+.013+t*.006;
    obstruction=max(obstruction,(1.-t*.127)*smoothstep(lower,lower+.004,gap)*(1.-smoothstep(upper,upper+.008,gap)));
 }
 return 1.-.57*obstruction;
}
float solarVisibility(vec3 p,vec3 n){
 if(solarTier<.5)return 1.;
 vec3 r=p-solarOrigin;
 vec3 proj=vec3(dot(r,solarU),dot(r,solarV),.5+dot(r,solarW)/solarSpan);
 float cosine=dot(n,solarW);
 vec2 slope=-vec2(dot(n,solarU),dot(n,solarV))/max(.24,cosine);
 float angle=6.2831853*fract(dot(floor(gl_FragCoord.xy),vec2(.7548777,.5698403))+aoPhase*.381966);
 float blend=0.;
 if(solarTier>1.5){
   vec2 uv=abs(proj.xy-solarNear.xy)/solarNear.z;
   blend=1.-smoothstep(.285,.475,max(uv.x,uv.y));
 }
 float v=0.;
 if(blend<1.)v+=(1.-blend)*solarSample(proj,solarFar,0,slope,angle);
 if(blend>0.)v+=blend*solarSample(proj,solarNear,int(solarNear.w),slope,angle);
 return clamp(v,0.,1.);
}
`
