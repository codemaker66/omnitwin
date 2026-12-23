import {candleGLSL,candleUniforms} from './candle.js'
import {probeGLSL,probeUniforms} from './capture.js'
import {panes} from './apertures.js'
export const crystalSky={glassDay:{value:0},glassDusk:{value:0}}
import {bulbs} from './craft/lights.js'
import {standardWicks} from './craft/votives.js'
import {practicalUniforms} from './transport.js'

// Reuse Three's opaque transmission capture. Resolve the refracted ray
// against this frame, then reflect the HDR room at the two curved walls.
// The turner supplies its own unscaled profile coordinates per vertex.
// This keeps both stems optically round at every angle and every table
// shape, including asymmetric head tables with only one row of guests.
const profileGLSL=`
attribute vec2 optics;
attribute vec3 turn;
varying vec2 shell,profile,stemOffset;
vec2 glassProfile(){
 stemOffset=(mat3(modelMatrix)*vec3(turn.x,0.,turn.z)).xz/max(.0001,length(modelMatrix[0].xyz));
 return vec2(length(turn.xz),turn.y);
}
`
const glassGLSL=`
uniform mat4 projectionMatrix;
uniform sampler2D transmissionSamplerMap;
uniform vec2 transmissionSamplerSize;
varying vec3 vWorldPosition;
varying vec3 vNormal;
varying vec2 shell,profile,stemOffset;
uniform vec4 glassLamp[5],glassSpans[5];
uniform float glassPower[5];
uniform vec3 flames[144];
uniform mat4 modelMatrix;
uniform float glassDay,glassDusk,glassFloor,glassTop;
uniform vec3 cutGlass;
uniform vec3 glassWicks[6];
uniform int glassCandles;
uniform float glassOpen[5];
uniform vec4 panePosition[5],paneFace[5];

// Preserve highlights narrower than a cubemap texel. The Hall has five
// recessed windows on the same wall. Project the reflected ray back to
// their apertures, clipping it against the paired, tied-back curtains.
vec3 clearstory(vec3 p,vec3 R,float variance){
 if(glassDay<.001||R.z>-.065)return vec3(0.);
 float lit=0.;
 for(int i=0;i<5;i++){
   vec3 cen=panePosition[i].xyz;
   float t=(cen.z-p.z)/R.z;
   if(t<=0.||glassOpen[i]<.005)continue;
   vec2 uv=p.xy+t*R.xy-cen.xy;
   bool high=paneFace[i].z>1.;
   float drop=clamp(((high?5.1:3.25)-cen.y-uv.y)/(high?3.73:1.935),0.,1.);
   float aperture=glassOpen[i]*(high?1.:.414)*drop*(.6+.4*drop);
   vec2 dist=abs(uv)-vec2(aperture,paneFace[i].w);
   float width=clamp(.77*t*sqrt(variance),.025,.72);
   float visible=1.-smoothstep(-width,width,max(dist.x,dist.y));
   // Keep the paired sash bars as fine streaks at portrait distance.
   // Their subpixel coverage tends to its mean as the glass recedes.
   vec2 bars=abs(vec2(abs(uv.x)-.185,uv.y+cen.y-2.15));
   vec2 pen=vec2(.012,.021)+width*.44;
   vec2 coverage=(1.-smoothstep(vec2(0.),pen,bars))*vec2(.012,.021)/pen;
   lit+=visible*(1.-.85*max(coverage.x,coverage.y))*min(1.,aperture/width);
 }
 return vec3(3.8,4.41,5.05)*min(1.,lit)*glassDay;
}

// Each crystal mesh uses its own table transform, so even an asymmetric
// arrangement reflects the same ribbed votives as the table below.
vec3 votiveGlimmer(vec3 p,vec3 R,vec3 rearRay,float rearGain,float variance){
 if(glassCandles==0||glassDusk<.29)return vec3(0.);
 float glow=0.;
 for(int j=0;j<6;j++){
   if(j>=glassCandles)break;
   vec3 centre=(modelMatrix*vec4(glassWicks[j],1.)).xyz;
   vec3 delta=centre-p;
   float dist2=max(.001,dot(delta,delta));
   float spread=.00174/dist2;
   float footprint=spread+variance;
   vec3 dir=delta*inversesqrt(dist2);
   float gap=max(0.,2.-2.*dot(R,dir));
   float rearGap=max(0.,2.-2.*dot(rearRay,dir));
   vec4 wick=wickMotion(wickPhase(modelMatrix[3].xz),float(j));
   glow+=(1.+.72*wick.w)*(exp(-gap/footprint)+rearGain*exp(-rearGap/footprint))*spread/footprint;
   // Mirror the flame centre rather than the full excursion of the tip.
   delta+=mat3(modelMatrix)*(vec3(0.,.045,0.)+wick.xyz*vec3(.13,.36,.13));
   float flame=.000073/dist2;
   float error=max(0.,2.-2.*dot(R,normalize(delta)));
   glow+=9.*(1.+wick.w)*exp(-error/(flame+variance))*flame/(flame+variance);
 }
 return vec3(4.9,1.9,.58)*glow*smoothstep(.29,.58,glassDusk);
}

// Finite emitters from the same geometry as the pendants. Angular
// filtering widens an unresolved flame but preserves its integrated flux.
vec3 highlightsAt(vec3 p,vec3 R,float variance){
 float glow=0.;
 for(int i=0;i<5;i++){
   if(glassPower[i]<.00001)continue;
   vec3 L=glassLamp[i].xyz-p;
   float l2=dot(L,L);
   float cone=1.-dot(R,normalize(L));
   if(cone>glassSpans[i].z/l2+variance*6.)continue;
   float sum=0.;
   for(int k=int(glassSpans[i].x);k<int(glassSpans[i].y);k++){
     vec3 D=flames[k]-p;
     float d2=dot(D,D);
     float area=.00103/d2;
     float width=area+variance;
     vec3 delta=R-D*inversesqrt(d2);
     float r=dot(delta,delta)/width;
     sum+=area/width*exp(-r);
   }
   glow+=sum*glassPower[i];
 }
 return vec3(135.,98.,66.)*glow;
}

vec3 seeThrough(vec2 xy,vec2 offset,float lod){
 vec2 margin=min(xy,1.-xy)*transmissionSamplerSize;
 offset*=smoothstep(1.,14.,min(margin.x,margin.y));
 vec3 sampleRGB=textureLod(transmissionSamplerMap,xy+offset,lod).rgb;
 // Weak dispersion on the heavier rolled edge and solid stem.
 sampleRGB.r=textureLod(transmissionSamplerMap,xy+.982*offset,lod).r;
 sampleRGB.b=textureLod(transmissionSamplerMap,xy+1.021*offset,lod).b;
 return sampleRGB;
}

// The central room capture looks below the table, whereas a downward
// reflection from the glass usually meets the linen a few centimetres
// away. Resolve that local return from actual opaque colour, including
// bare wood, dark cloth, dishes and their contact shadows. Beyond the
// immediate setting, taper to the room capture rather than a screen edge.
vec3 tableReturn(vec3 p,vec3 ray,vec3 room,float rough){
 if(ray.y>=-.04)return room;
 float y=(modelMatrix*vec4(0.,glassTop,0.,1.)).y;
 float path=max(0.,p.y-y)/-ray.y;
 if(path>.39)return room;
 vec4 hit=projectionMatrix*viewMatrix*vec4(p+path*ray,1.);
 if(hit.w<.01)return room;
 vec2 uv=.5+.5*hit.xy/hit.w;
 vec2 margin=min(uv,1.-uv)*transmissionSamplerSize;
 float valid=smoothstep(0.,14.,min(margin.x,margin.y))*
             smoothstep(.04,.21,-ray.y)*(1.-smoothstep(.18,.39,path));
 return mix(room,textureLod(transmissionSamplerMap,uv,.82+rough*3.).rgb,valid);
}
void main(){
 vec3 p=vWorldPosition;
 if(p.y-glassFloor>cutGlass.x)discard;
 vec3 V=normalize(cameraPosition-p);
 vec3 N=normalize(vNormal*mat3(viewMatrix));
 vec3 R=reflect(-V,N);
 vec3 dX=dFdx(R),dY=dFdy(R);
 float cone=clamp((dot(dX,dX)+dot(dY,dY))*.106,.000045,.068);
 float rough=clamp(.026+.61*sqrt(cone),.035,.21);
 float facing=clamp(dot(N,V),.0,1.);
 float hollow=shell.y;
 // Effective thickness of two walls at the bowl and one solid
 // transmission through the stem. Retain the centre of the ray at
 // unresolved edges where a single sample would cause a sharp smear.
 vec3 T=refract(-V,N,1./1.52);
 vec3 through=T*(shell.x*length(modelMatrix[0].xyz)*(1.+hollow)/max(.63,-dot(T,N)));
 vec3 incident=mat3(viewMatrix)*(p-cameraPosition);
 vec4 a=projectionMatrix*vec4(incident,1.);
 vec4 b=projectionMatrix*vec4(incident+mat3(viewMatrix)*through,1.);
 vec2 xy=.5+.5*a.xy/a.w;
 vec2 shift=.5*b.xy/max(.001,b.w)+.5-xy;
 shift*=min(1.,.026/max(.00001,length(shift)));
 vec3 back=seeThrough(xy,shift,.08+rough*3.);
 // Fresnel for parallel interfaces including the first internal return.
 // A hollow bowl has a further reflected image in its opposite wall.
 float cosT=max(.0,-dot(T,N));
 vec2 incidentCos=vec2(facing,1.52*facing),exitCos=vec2(1.52*cosT,cosT);
 vec2 amplitude=(incidentCos-exitCos)/(incidentCos+exitCos);
 float F=.5*dot(amplitude,amplitude);
 // Resolve the narrow silhouette even on the mobile no-probe path.
 float reflectance=2.*F/(1.+F)*(1.-.32*smoothstep(.001,.065,cone));
 float rear=.75*hollow*reflectance;
 vec2 horizontal=V.xz/max(.0001,length(V.xz));
 vec2 radial=2.*horizontal*dot(horizontal,N.xz)-N.xz;
 vec3 opposed=vec3(radial.x,-N.y,radial.y);
 vec3 R2=reflect(-V,opposed);
 vec3 front=back,returning=back;
 if(probeReady>.5){
   front=roomRadiance(p,R,rough);
   returning=roomRadiance(p,R2,rough+.039);
 }
 front=tableReturn(p,R,front,rough);
 // The opaque colour pass contains neither the second wall of the glass
 // nor the shade beneath its foot. Model these returns locally, including
 // when the room probe is unavailable. The lathed profile carries the
 // transition from solid crystal to the hollow cup over both glass sizes.
 float foot=1.-smoothstep(.0035,.0085,profile.y);
 float lip=smoothstep(.2025,.204,profile.y);
 float edge=1.-smoothstep(.071,.37,facing);
 float heel=smoothstep(.095,.104,profile.y)*(1.-smoothstep(.119,.135,profile.y));
 float stem=1.-max(foot,hollow);
 // A solid cylinder returns two thin vertical images of the linen.
 // Filter the edge of each image when the stem is only a few pixels.
 float tangent=abs(dot(N.xz,horizontal));
 float width=clamp(fwidth(tangent),.075,.38);
 float streak=(1.-smoothstep(0.,width,abs(tangent-.82)))*.075/width;
 float stemPass=.32+.48*facing*facing*facing*facing+.93*streak;
 float pass=mix(stemPass,1.,hollow);
 // The foot and heel are polished solid glass. Preserve transmission
 // through them and put the heavier tint only on the turned edge.
 pass*=1.-.31*edge;
 pass*=1.-.26*heel;
 float roll=smoothstep(.031,.035,profile.x);
 pass=mix(pass,mix(.91,.66,roll),foot);
 pass=mix(pass,.66,lip);
 vec3 outRGB=mix(mix(back*pass,returning,rear),front,reflectance);
 // The stem itself is absent from Three's opaque refraction buffer.
 // Intersect the transmitted sightline with its joint inside the bowl.
 // The thickened annulus returns a darker image around a clear core.
 vec2 toJoint=stemOffset-(profile.y-.103)*V.xz/max(V.y,.09);
 // The meniscus refracts the joint into a foreshortened crescent.
 vec2 tangentJoint=vec2(-horizontal.y,horizontal.x);
 float radius=length(vec2(dot(toJoint,tangentJoint)*.86,dot(toJoint,horizontal)*1.36));
 float blur=clamp(.55*fwidth(radius),.00045,.008);
 float annulus=smoothstep(.004-blur,.005+blur,radius)*(1.-smoothstep(.012-blur,.013+blur,radius));
 float joint=hollow*smoothstep(.09,.26,V.y)*smoothstep(.108,.113,profile.y);
 outRGB*=1.-joint*mix(.13,.42,annulus)*(.90+.10*dot(N.xz,horizontal))*(1.-smoothstep(.013,.014+blur,radius));
 vec3 glints=2.3*highlightsAt(p,R,cone)+clearstory(p,R,cone);
 // A second and slightly softer image of the windows travels across
 // the far wall of the cup, attenuated by both near-wall crossings.
 if(hollow>.001)outRGB+=clearstory(p,R2,cone+.00024)*rear*(1.-reflectance);
 glints+=votiveGlimmer(p,R,R2,.56*hollow,cone);
 outRGB+=glints*reflectance*(2.12+1.25*stem+.94*lip-.65*foot);
 gl_FragColor=vec4(max(outRGB,vec3(0.)),1.);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
}`

export function crystalMaterial(T,d,wicks=standardWicks,top=.76){
 const mat=new T.MeshPhysicalMaterial({
   ior:1.52,roughness:.034,transmission:1,thickness:.0022
 })
 const u=practicalUniforms(d.id,d)
 // Store contiguous ranges of measured bulb centres per dimmer.
 const groups=Array.from({length:5},()=>[])
 const lights=u.lampPosition.value
 for(const p of bulbs){
   let index=0,best=Infinity
   for(let j=0;j<5;j++){
     const dist=Math.hypot(...p.map((v,k)=>v-lights[4*j+k]))
     if(dist<best){best=dist;index=j}
   }
   groups[index].push(p)
 }
 const spans=new Float32Array(20),points=new Float32Array(144*3)
 let count=0
 groups.forEach((list,j)=>{
   const start=count
   let radius=.1
   for(const p of list){
     points.set(p,count++*3)
     radius=Math.max(radius,Math.hypot(...p.map((v,k)=>v-lights[4*j+k])))
   }
   spans.set([start,count,(radius+.22)**2,0],j*4)
 })
 const centres=new Float32Array(6*3)
 for(const [i,[x,z]] of wicks.entries())centres.set([x,top+.053,z],i*3)
 mat.customProgramCacheKey=()=>'hall-stemware-layout'
 mat.onBeforeCompile=function(s){
   s.uniforms.glassFloor={value:d.floor}
   s.uniforms.glassTop={value:top}
   s.uniforms.cutGlass={value:this.userData.reveal??new T.Vector3(100,0,0)}
   Object.assign(s.uniforms,candleUniforms,probeUniforms,crystalSky,panes('grand-hall'),{
     glassCandles:{value:wicks.length},glassWicks:{value:centres},
     glassOpen:d.openings??{value:new Float32Array(5).fill(1)},flames:{value:points},glassSpans:{value:spans},
     glassLamp:{value:lights.subarray(0,20)},glassPower:{value:u.lampLevel.value.subarray(0,5)}})
   s.vertexShader=profileGLSL+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nshell=optics; profile=glassProfile();')
   s.fragmentShader=candleGLSL+probeGLSL+'\n'+glassGLSL
 }
 return mat
}
