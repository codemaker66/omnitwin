// The Grand Hall's five windows share a plane. A sight line projects to a
// segment on that plane. Intersect the segment with each aperture first,
// then integrate just those chords, clipped by the existing opaque depth.
// All distances here are metres in the surveyed room, before tone mapping.
import * as T from './vendor/three.module.js'
import {panes} from './apertures.js'
import {cloudShadowGLSL} from './cloudShadow.js'

const field=cloudShadowGLSL+`
uniform float windTime;
uniform vec4 panePosition[5],paneFace[5],climate;
uniform vec3 sourceDir,beam;
uniform float openings[5],horizon[5];

vec2 toGlass(vec3 p){
 return p.xy+(panePosition[0].z-p.z)*(sourceDir.xy/sourceDir.z);
}
// A fractional opening follows the same tapered tiebacks as apertures.js.
// Average the sash transmission over the length of each integration cell.
// Unresolvable grille detail tends to its mean rather than striping the air.
float admit(vec2 p,vec2 halfPane,float lift,vec2 span,float pen){
 bool tall=halfPane.x>1.;
 float range=tall?3.73:1.935;
 float fall=clamp(((tall?2.18:1.15)-p.y)/range,0.,1.);
 float width=lift*(tall?1.:.414);
 float clear=width*fall*(.6+.4*fall)-.019*(1.-lift);
 float slope=width*(.6+.8*fall)/range;
 float blur=pen+.62*abs(span.x+sign(p.x)*span.y*slope);
 float open=1.-smoothstep(-blur,blur,abs(p.x)-clear);
 vec2 freq=vec2(2.04,1.84);
 vec2 u=abs(fract((p+halfPane)*freq)-.5);
 vec2 footprint=(abs(span)*.5+pen)*freq;
 vec2 bar=mix(1.-smoothstep(vec2(.009),vec2(.05)+footprint,u),
              vec2(.081),smoothstep(vec2(.047),vec2(.32),footprint));
 float mullion=1.-smoothstep(.011,.052+pen+.45*abs(span.x),abs(p.x));
 return open*(1.-.84*bar.x)*(1.-.84*bar.y)*(1.-.65*mullion/(1.+6.*abs(span.x)));
}
float phaseTerm(float mu){
 // Mild forward scattering, normalised at right angles.
 return .47+.53*inversesqrt(max(.2,1.-.80*mu))/(1.-.8*mu);
}
`
const throwLight=`
uniform highp sampler2D viewDepth;
uniform vec2 planes;
varying vec2 uvDepth;
varying vec3 sight;
`+field+`
void main(){
 float z=dot(textureLod(viewDepth,uvDepth,0.).rgb,vec3(65536.,256.,1.)*(255./16777215.));
 float path=length(sight);
 vec3 dir=sight/path;
 float end=min(25.,path*planes.x*planes.y/(planes.y-z*(planes.y-planes.x)));
 vec2 origin=toGlass(cameraPosition);
 vec2 delta=dir.xy-dir.z*sourceDir.xy/sourceDir.z;
 vec2 rcp=1./(delta+mix(vec2(-.00001),vec2(.00001),step(vec2(0.),delta)));
 float energy=0.;
 for(int i=0;i<5;++i){
   if(horizon[i]*openings[i]<.001)continue;
   vec2 offset=origin-panePosition[i].xy;
   vec2 pane=paneFace[i].zw;
   vec2 bounds=vec2((pane.x>1.?1.:.414)*openings[i]+.055,pane.y);
   vec2 a=(-bounds-offset)*rcp,b=(bounds-offset)*rcp;
   vec2 nearSide=min(a,b),farSide=max(a,b);
   float nearT=max(.03,max(nearSide.x,nearSide.y));
   float farT=min(end,min(farSide.x,farSide.y));
   if(farT<=nearT)continue;
   float stepT=(farT-nearT)*.2;
   vec2 span=delta*stepT;
   float integral=0.;
   for(int s=0;s<5;++s){
     float t=nearT+(float(s)+.5)*stepT;
     float distanceIn=max(0.,(panePosition[i].z-cameraPosition.z-dir.z*t)/sourceDir.z);
     float gate=admit(offset+delta*t,pane,openings[i],span,.009+.013*distanceIn);
     integral+=gate/(1.+.078*distanceIn+.025*t);
   }
   // The whole chord is no wider than a window. A single midpoint
   // samples its cloud transmittance without marching a second volume.
   vec3 midRay=cameraPosition+dir*((nearT+farT)*.5);
   energy+=stepT*integral*horizon[i]*cloudVisibility(midRay,sourceDir,climate,windTime);
 }
 float scatter=(.031+.009*climate.w)*phaseTerm(dot(dir,sourceDir));
 vec3 fog=beam*(energy*scatter*smoothstep(.035,.29,-sourceDir.z));
 gl_FragColor=vec4(fog,0.);
}`

const fleckVertex=field+`
uniform float pointScale;
varying vec3 sparkle;
void main(){
 // Slow convection in room coordinates. No random screen-space shimmer.
 vec3 p=position;
 float t=windTime*.22+p.x*41.;
 p+=vec3(.037*sin(t),.063*sin(t*.84+p.z*13.),.042*cos(t*.73));
 vec2 panePoint=toGlass(p);
 float depth=(panePosition[0].z-p.z)/sourceDir.z;
 float source=0.;
 for(int i=0;i<5;++i){
   vec2 xy=panePoint-panePosition[i].xy;
   vec2 pane=paneFace[i].zw;
   if(abs(xy.x)<pane.x&&abs(xy.y)<pane.y&&openings[i]>.001)
     source+=horizon[i]*admit(xy,pane,openings[i],vec2(0.),.009+.013*depth);
 }
 vec3 eye=p-cameraPosition;
 float dist=max(length(eye),.01);
 float kind=fract(p.x*1.3+p.z*11.);
 float dia=pointScale*(.67+.6*kind)/dist;
 gl_PointSize=clamp(dia,1.55,5.);
 float fade=smoothstep(.2,1.,dist)*(1.-smoothstep(4.,11.,dist));
 float radiance=.90*source*fade*phaseTerm(dot(eye/dist,sourceDir));
 sparkle=beam*cloudVisibility(p,sourceDir,climate,windTime)*(radiance*smoothstep(.035,.29,-sourceDir.z)*min(1.,dia*.57));
 gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`

export function sunShafts(scene,ambient,lightweight=false){
 const uniforms={...panes('grand-hall'),sourceDir:ambient.sourceDir,beam:ambient.beam,
   viewDepth:ambient.viewDepth,climate:ambient.climate??{value:new T.Vector4(0,0,0,0)},
   windTime:ambient.windTime??{value:0},planes:{value:new T.Vector2()},
   openings:{value:null},horizon:{value:null},pointScale:{value:1},unproject:{value:new T.Matrix4()}}
 const additive={uniforms,transparent:true,depthWrite:false,toneMapped:false,
   blending:T.CustomBlending,blendEquation:T.AddEquation,blendSrc:T.OneFactor,blendDst:T.OneFactor}
 const triangle=new T.BufferGeometry()
 triangle.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3))
 const air=new T.Mesh(triangle,new T.ShaderMaterial({...additive,depthTest:false,
   vertexShader:`
     uniform mat4 unproject;
     varying vec2 uvDepth;
     varying vec3 sight;
     void main(){
       uvDepth=position.xy*.5+.5;
       sight=(unproject*vec4(position.xy,0.,1.)).xyz;
       gl_Position=vec4(position,1.);
     }`,fragmentShader:throwLight}))
 const flecks=new T.BufferGeometry()
 const points=[]
 for(let i=1;i<=(lightweight?800:2400);i++){
   points.push((i*.754877666%1-.5)*21,.16+(i*.56984029%1)*4.47,-5.19+(i*.43857902%1)*8)
 }
 flecks.setAttribute('position',new T.Float32BufferAttribute(points,3))
 const motes=new T.Points(flecks,new T.ShaderMaterial({...additive,vertexShader:fleckVertex,
   fragmentShader:`
     varying vec3 sparkle;
     void main(){
       vec2 q=gl_PointCoord-.5;
       gl_FragColor=vec4(sparkle*exp(-18.*dot(q,q)),0.);
     }`}))
 for(const o of [air,motes]){
   // Layer four is only enabled on the final camera. Never contaminate
   // reflection, depth, projected shading or contact buffers.
   o.layers.set(4);o.visible=false;o.frustumCulled=false;o.renderOrder=500
   scene.add(o)
 }
 const rotation=new T.Matrix4()
 function update(cam,room){
   air.visible=motes.visible=false
   if(room?.id!=='grand-hall'||!room.horizon||!room.openings)return false
   const dir=ambient.sourceDir.value
   if(dir.z>=-.035||dir.y<.001||ambient.sunLevel.value<.03||ambient.beam.value.x<.008||uniforms.climate.value.x>.93)return false
   const openings=room.openings.value,horizon=room.horizon.value
   if(!openings.some((v,i)=>v*horizon[i]>.001))return false
   uniforms.openings.value=openings
   uniforms.horizon.value=horizon
   uniforms.planes.value.set(cam.near,cam.far)
   uniforms.pointScale.value=ambient.targetSize.value.y*cam.projectionMatrix.elements[5]*.00255
   rotation.copy(cam.matrixWorld).setPosition(0,0,0)
   uniforms.unproject.value.multiplyMatrices(rotation,cam.projectionMatrixInverse)
   air.visible=motes.visible=true
   return true
 }
 return {update}
}
