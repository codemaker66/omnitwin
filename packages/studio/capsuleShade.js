import * as T from './vendor/three.module.js'
import {fixtures} from './fixtures.js'
import {panes} from './apertures.js'
import {ease} from './atelier.js'

// Approximate the skinned silhouette with tapered capsules in survey metres.
// Project each onto the oak plane from the actual lights, widening the blur
// according to blocker height. One instanced draw per person, no shadow map
// invalidation while walking. Layer 4 keeps the overlays out of depth and AO.
const pendants=fixtures['grand-hall'].slice(0,5)
const capsules=[
 ['Foot_L','LowerLeg_L',.056,.071],['Foot_R','LowerLeg_R',.056,.071],
 ['LowerLeg_L','UpperLeg_L',.071,.092],['LowerLeg_R','UpperLeg_R',.071,.092],
 ['Hips','Neck',.166,.147],['Head','Head',.111,.111],
 ['UpperArm_L','LowerArm_L',.072,.048],['UpperArm_R','LowerArm_R',.072,.048],
 ['LowerArm_L','Hand_L',.051,.042],['LowerArm_R','Hand_R',.051,.042]
]
const vertexShader=`
// The rig root includes a shoe-height calibration, so it cannot
// serve as the height of the receiver.
uniform float oakHeight;
attribute vec4 segment,profile;
attribute vec3 lobe;
varying vec4 outline;
varying vec3 penumbra,strip;
varying vec2 floorXZ;
void main(){
 vec2 ab=segment.zw-segment.xy;
 float len=length(ab);
 vec2 axis=len>.00001?ab/len:vec2(1.,0.);
 float extent=max(profile.x+lobe.x,profile.y+lobe.y);
 vec2 local=position.xy*vec2(.5*len+extent,extent)+vec2(.5*len,0.);
 floorXZ=segment.xy+axis*local.x+vec2(-axis.y,axis.x)*local.y;
 strip=vec3(local,len);
 outline=profile;
 penumbra=lobe;
 gl_Position=projectionMatrix*viewMatrix*vec4(floorXZ.x,oakHeight+.003,floorXZ.y,1.);
}`
const fragmentShader=`
uniform vec4 panePosition[5],paneFace[5];
uniform vec3 towardSun;
uniform float openings[5],horizon[5];
varying vec4 outline;
varying vec3 penumbra,strip;
varying vec2 floorXZ;
// Admit solar shadows only on the portion of the boards receiving direct
// sunlight through the surveyed, tapered drapes, including skyline cut-off.
float windowAt(vec2 p){
 float d=(panePosition[0].z-p.y)/towardSun.z;
 vec2 xy=vec2(p.x,0.)+d*towardSun.xy;
 float pen=.01+.013*d;
 float lit=0.;
 for(int i=0;i<5;i++){
   vec2 uv=xy-panePosition[i].xy;
   vec2 pane=paneFace[i].zw;
   bool arch=pane.x>1.;
   float drop=clamp(((arch?2.18:1.15)-uv.y)/(arch?3.73:1.935),0.,1.);
   float width=openings[i]*(arch?1.:.414)*drop*(.6+.4*drop)-.019*(1.-openings[i]);
   float dist=max(abs(uv.x)-width,abs(uv.y)-pane.y);
   if(arch)dist=max(dist,length(vec2(uv.x,max(0.,uv.y-pane.y+pane.x)))-pane.x);
   lit+=horizon[i]*(1.-smoothstep(-pen,pen,dist))*smoothstep(.005,.15,openings[i]);
 }
 return min(1.,lit);
}
void main(){
 if(abs(floorXZ.x)>10.56||abs(floorXZ.y)>5.29)discard;
 float t=clamp(strip.x/max(.0001,strip.z),0.,1.);
 float r=mix(outline.x,outline.y,t);
 float dist=length(strip.xy-vec2(t*strip.z,0.));
 float blur=max(mix(penumbra.x,penumbra.y,t),.6*fwidth(dist));
 float weight=mix(outline.z,outline.w,t)*(1.-smoothstep(r-blur,r+blur,dist));
 if(penumbra.z>.5)weight*=windowAt(floorXZ);
 gl_FragColor=vec4(1.-exp(-weight*vec3(1.03,1.,.95)),0.);
}`

export function capsuleShade(root,sole,d){
 const geometry=new T.InstancedBufferGeometry()
 const base=new T.PlaneGeometry(2,2)
 geometry.index=base.index
 geometry.setAttribute('position',base.attributes.position)
 const slots=4+(pendants.length+2)*capsules.length
 const attribute=(name,n)=>{
   const field=new T.InstancedBufferAttribute(new Float32Array(slots*n),n).setUsage(T.DynamicDrawUsage)
   geometry.setAttribute(name,field)
   return field
 }
 const segment=attribute('segment',4),profile=attribute('profile',4),lobe=attribute('lobe',3)
 const towardSun=new T.Vector3(),empty={value:new Float32Array(5)}
 const shade=new T.Mesh(geometry,new T.ShaderMaterial({
   uniforms:{...panes('grand-hall'),oakHeight:{value:d.floor},towardSun:{value:towardSun},
     openings:d.openings??empty,horizon:d.horizon??empty},
   // Mapping the plane from XY into XZ points its local front down.
   // Only its reverse is visible from a camera above the floor.
   side:T.BackSide,transparent:true,depthWrite:false,toneMapped:false,
   blending:T.CustomBlending,blendSrc:T.ZeroFactor,blendDst:T.OneMinusSrcColorFactor,
   blendSrcAlpha:T.ZeroFactor,blendDstAlpha:T.OneFactor,
   polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,
   vertexShader,fragmentShader
 }))
 shade.name='Foot contact and articulated shadows'
 shade.layers.set(4);shade.frustumCulled=false;shade.renderOrder=1
 root.add(shade)
 const rig=sole.skeleton.bones
 const nodes=rig.map(bone=>({bone,p:new T.Vector3()}))
 const point=name=>nodes.find(j=>j.bone.name===name).p
 const limbs=capsules.map(([a,b,r,s])=>[point(a),point(b),r,s])
 // Track heel and toe separately through a step, using the same skinned
 // vertices sampled for grounding. All sole vertices bind to one foot.
 const bases=Array.from({length:4},()=>({v:new T.Vector3(),size:0}))
 const {position,skinIndex}=sole.geometry.attributes
 const heel=Array.from({length:position.count},(_,i)=>{
   const id=rig[skinIndex.getX(i)].name==='Foot_L'?0:2
   const b=bases[id+(position.getZ(i)>.035?1:0)]
   b.size++;return b
 })
 const local=new T.Vector3()
 let count
 function add(x,z,u,v,r,s,a,b,p,q,sun=0){
   segment.setXYZW(count,x,z,u,v)
   profile.setXYZW(count,r,s,a,b)
   lobe.setXYZ(count++,p,q,sun)
 }
 function project(x,y,z,bulb,gain,solar=false){
   for(const [a,b,r,s] of limbs){
     const ad=a.y/(solar?y:y-a.y),bd=b.y/(solar?y:y-b.y)
     const ax=a.x+ad*(solar?-x:a.x-x),az=a.z+ad*(solar?-z:a.z-z)
     const bx=b.x+bd*(solar?-x:b.x-x),bz=b.z+bd*(solar?-z:b.z-z)
     const p=.044+ad*bulb,q=.044+bd*bulb
     const ra=r*(solar?1:1+ad),rb=s*(solar?1:1+bd)
     // Larger projected sources hide a smaller fraction of the incident flux.
     const alpha=gain*ra/(ra+.7*p),beta=gain*rb/(rb+.7*q)
     add(ax,az,bx,bz,ra,rb,alpha,beta,p,q,+solar)
   }
 }
 function update(lift,dusk,weather,levels){
   count=0
   for(const {bone,p} of nodes){
     p.setFromMatrixPosition(bone.matrixWorld)
     p.y+=lift-d.floor
   }
   for(const b of bases){
     b.v.multiplyScalar(1/b.size).applyMatrix4(root.matrixWorld)
     b.v.y+=lift-d.floor
   }
   for(const i of [0,2]){
     const a=bases[i].v,b=bases[i+1].v
     const pa=Math.max(0,a.y-.008),pb=Math.max(0,b.y-.008)
     add(a.x,a.z,b.x,b.z,.049,.055,.80*Math.exp(-14*pa),.80*Math.exp(-14*pb),.043+pa*.64,.043+pb*.64)
     add(a.x,a.z,b.x,b.z,.083,.091,.30*Math.exp(-5*pa),.30*Math.exp(-5*pb),.13+pa,.13+pb)
   }
   const open=d.openings?.value,access=d.horizon?.value
   let window=0
   if(open)for(const v of open)window+=v*.2
   // The broad sky lobe persists during overcast spells. Silhouette drifts
   // away from the long window wall while the shoe contact stays locked.
   const sky=window*(weather?.bright??1-dusk)
   project(root.position.x,6,-2.36*sky,2.83,.12+.13*sky)
   for(const [i,lamp] of pendants.entries()){
     if(levels[i]<=0)continue
     const [x,y,z]=lamp.p
     const distance=Math.hypot(root.position.x-x,y,z)
     const gain=.24*levels[i]*(lamp.lumens/5000)*(y/distance)**3*(.7+.3*dusk)
     if(gain>.006)project(x,y,z,lamp.r[0]*.94,gain)
   }
   if(weather?.direction&&open&&access&&sky>.001){
     towardSun.fromArray(weather.direction)
     const {x,y,z}=towardSun
     if(y>.115&&z<-.05&&access.some((v,i)=>v*open[i]>.001)){
       const gain=.68*y*weather.beam[0]*ease((y-.115)/.17)*ease((-z-.05)/.24)
       if(gain>.003)project(x,y,z,.019,gain,true)
     }
   }
   geometry.instanceCount=count
   segment.needsUpdate=profile.needsUpdate=lobe.needsUpdate=true
 }
 return {
   // Called once per pose. Collect heel and toe centroids after the leg solve.
   soleHeight(){
     let low=Infinity
     for(const b of bases)b.v.set(0,0,0)
     for(let i=0;i<heel.length;i++){
       sole.getVertexPosition(i,local)
       heel[i].v.add(local)
       low=Math.min(low,local.y)
     }
     return low
   },update
 }
}
