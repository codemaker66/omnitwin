import {liftFinish} from './craft/liftFinish.js'
import {timberShader,loadTimber} from './timber.js'
import {doorShader,loadDoor} from './door.js'
import {loadEntryOcclusion,entryOcclusionGLSL} from './entryOcclusion.js'
import {lightFields,reflectionGLSL} from './lightFields.js'
let uniforms={}
export async function prepareEntrance(limit){
 const parts=await Promise.all([loadTimber(),loadDoor(),loadEntryOcclusion(limit),lightFields()])
 uniforms=Object.assign({},...parts)
}
import {foyerFinish} from './craft/foyerFinish.js'
import * as T from './vendor/three.module.js'

// The approach sees only this axis through the vestibule. Use one program
// for the survey, the textured inlays and the stair, instead of compiling
// every planner material and reflection variant while the camera is moving.
const vertexShader=`
attribute float kind;
uniform float fallbackKind;
varying vec3 P,N,C;
varying vec2 plate;
varying float finish;
void main(){
 vec4 world=modelMatrix*vec4(position,1.);
 P=world.xyz;
 N=normalize(mat3(modelMatrix)*normal);
 C=color.rgb;
 plate=uv;
 finish=fallbackKind<0.?kind:fallbackKind;
 gl_Position=projectionMatrix*viewMatrix*world;
}`
const fragmentShader=`
varying vec3 P,N,C;
varying vec2 plate;
varying float finish;
uniform sampler2D printMap,viewDepth;
uniform mat4 inverseProjection;
uniform vec2 targetSize;
uniform float onAO;
uniform bool printed;
uniform float dusk,lamp[10],landing[5];
const vec3 cream=vec3(1.115,1.035,.871);
const vec3 sky=vec3(.76,.88,1.19);
${foyerFinish}
${liftFinish}
float sq(float a){return a*a;}
float response(vec3 offset,vec3 n,vec3 v,float tightness,out float spec){
 float d2=max(dot(offset,offset),.0001);
 vec3 l=offset*inversesqrt(d2);
 float theta=max(0.,dot(l,n));
 spec=pow(max(0.,dot(n,normalize(l+v))),tightness)*theta/(.44+d2);
 return (.20+.80*theta)/(.88+d2);
}
// Metric, screen-space contact term. The planner owns the exact-size
// depth target and sets onAO to zero on reduced resolution passes.
float contact(vec3 world,vec3 normal){
 if(onAO<.5)return 1.;
 vec3 eye=(viewMatrix*vec4(world,1.)).xyz;
 vec3 facing=mat3(viewMatrix)*normal;
 float radius=clamp(.14*targetSize.y/(-eye.z*inverseProjection[1][1]),2.,62.);
 float a=6.283185*fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
 vec2 dir=vec2(cos(a),sin(a));
 float shadow=0.;
 for(int j=0;j<14;j++){
   float t=(float(j)+.66)/14.;
   dir=mat2(-.737369,.67549,-.67549,-.737369)*dir;
   vec2 pixel=floor(gl_FragCoord.xy+dir*(1.+t*t*radius));
   if(any(lessThan(pixel,vec2(0.)))||any(greaterThanEqual(pixel,targetSize)))continue;
   float z=dot(texelFetch(viewDepth,ivec2(pixel),0).rgb,vec3(65536.,256.,1.)*(255./16777215.));
   vec4 point=inverseProjection*vec4((pixel+.5)*2./targetSize-1.,z*2.-1.,1.);
   vec3 delta=point.xyz/point.w-eye;
   float len=max(length(delta),.0001);
   shadow+=max(0.,(dot(facing,delta)-.0018)/len-.058)*(1.-smoothstep(.05,.32,len));
 }
 return clamp(1.-3.27*shadow/14.,.24,1.);
}

${doorShader}
${timberShader}
${entryOcclusionGLSL}
${reflectionGLSL}

// Correlated Smith masking and GGX distribution for a finite-radius
// practical. Broaden the lobe by the solid angle of the opal globe.
float lobe(vec3 toLight,vec3 n,vec3 v,float rough,float radius){
 float d2=max(dot(toLight,toLight),.001);
 vec3 l=toLight*inversesqrt(d2);
 float nl=max(dot(n,l),0.),nv=max(dot(n,v),.05);
 float nh=max(dot(normalize(l+v),n),0.);
 float a2=clamp(sq(sq(rough))+sq(radius)/d2,.001,1.);
 float d=1.+(a2-1.)*nh*nh;
 float visibility=.5/max(.001,nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2));
 return nl*visibility*a2/(3.141593*d*d*(.29+d2));
}
void main(){
 vec3 ink=C;
 if(printed)ink*=texture2D(printMap,plate).rgb;
 vec3 n=normalize(N)*(gl_FrontFacing?1.:-1.);
 vec3 v=normalize(cameraPosition-P);
 float k=floor(finish+.5),x=abs(P.x),z=P.z,h=P.y+3.65;
 // Intersect the Robert Adam sightline with a room-sized proxy.
 // Sample only the photograph beyond the clearance of the two open doors.
 if(k==21.&&gotField){
   vec3 q=boxHit(P,-v,vec3(3.49,-3.658,-3.58),vec3(10.,-.27,4.38));
   vec3 travel=q-vec3(2.113518,-2.311959,.101736);
   vec2 sight=lookupUV(foyerAxis*travel);
   vec3 view=textureLod(reflectFoyer,sight,.3).rgb;
   float bounce=dot(vec3(lamp[0],lamp[1],lamp[2]),vec3(.056));
   ink=view*(.27+.31*(1.-dusk)+bounce);
 }
 bool wood=k==1.||k==2.,gold=k==3.||k==9.;
 bool rubber=k==1.&&z>5.4&&P.y< -1.7&&C.b>C.r&&C.g>C.r;
 bool foyer=z> -6.02&&z<5.44&&P.y<0.;
 bool floorStone=k==4.&&h<.068&&n.y>.74&&z<5.445&&z> -5.34;
 bool glass=k==6.;
 float polish=gold?1.:wood?.37:floorStone?.64:glass?.85:k==4.?.18:.045;
 float rough=gold?.20:wood?.34:floorStone?.279:glass?.126:.62;
 float visibility=entryOcclusion(P,n);
 vec3 refN=n;
 float relief=0.;
 if(floorStone){
   vec4 stone=laidStone(ink,P.xz);
   ink=stone.rgb;
   relief=stone.w;
 }
 vec2 inkSlope=vec2(dFdx(relief),dFdy(relief));
 vec3 px=dFdx(P),py=dFdy(P);
 if(floorStone){
  n=normalize(n-.38*(inkSlope.x*normalize(px)/max(length(px),.0001)+inkSlope.y*normalize(py)/max(length(py),.0001)));
  ink*=vec3(.972,.984,1.008);
 }
 applyJoinery(P,k,printed,ink,n,polish,rough);
 dressDoor(P,n,ink,rough);
 if(rubber){ink=vec3(.009,.022,.046);polish=.17;rough=.54;}
 float stairs=smoothstep(4.85,7.45,z);
 // Pale runner and satin dark nosings in the stair skylight.
 if(k==4.&&!floorStone&&z>4.9&&P.y<-.2){
   float terrazzo=jLoaded?texture2D(jDark,P.xy*1.73+P.zy*.864).g:.5;
   // Dressed stone, touched by the blue skylight above Stair 5.
   float quartz=fract(52.982*fract(dot(floor(vec2(P.x,P.y+P.z)*625.),vec2(.06711056,.00583715))));
   ink*=1.+.125*(quartz-.5)*(1.-smoothstep(.0011,.0033,length(px+py)));
   
   ink*=mix(vec3(.53,.895,1.43),vec3(.944,1.046,1.217),smoothstep(.09,.42,ink.r))*(.942+terrazzo*.137);
 }
 if(foyer&&!wood&&!gold&&!glass&&h>2.35&&k!=7.)
    ink*=vec3(.685,.791,.96);
 // The heel of the panelling and bronze edging of the seat.
 float foot=1.-smoothstep(.025,.205,h);
 vec3 r=reflect(-v,n);
 float nv=clamp(dot(n,v),.001,1.);
 float fresnel=pow(1.-nv,5.);
 float night=1.-.89*dusk;
 float indoor=1.-smoothstep(4.74,6.34,z);
 float hall=dot(vec3(lamp[0],lamp[1],lamp[2]),vec3(.17))+.245*(lamp[3]+lamp[4]);
 float stair=(landing[0]+landing[1]+landing[2]+landing[3]+landing[4])*.20;
 float power=mix(stair,hall,indoor);
 vec3 direct=vec3(0.),spec=vec3(0.);
 vec3 warm=vec3(1.031,1.,.955);
 vec3 lampTint=vec3(1.14,.984,.793);
 // Opal pendants. Diffuse falloff uses the finite radius of the shade.
 for(int i=0;i<3;i++){
    vec3 off=vec3(.015,-.975,-2.699+2.7035*float(i))-P;
    float d2=max(dot(off,off),.01);
    float lambert=clamp(dot(off,n)*inversesqrt(d2),0.,1.);
    float pool=1.-smoothstep(4.91,7.1,z);
    direct+=warm*lamp[i]*(.117+.883*lambert)*pool*2.21/(.5+d2);
    spec+=warm*lamp[i]*lobe(off,n,v,rough,.14)*pool*4.55;
 }
 float cove=P.x<0.?lamp[3]:lamp[4];
 float strip=1./(.2+sq(x-1.54)+sq(P.y+.887)+sq(max(abs(z)-5.32,0.)));
 float mask=smoothstep(1.86,2.6,h);
 direct+=vec3(.972,1.,1.073)*cove*(.12+.13*max(0.,n.y)+.25*mask)*strip;
 if(h>2.69&&x>1.45)direct+=vec3(.86,.974,1.12)*cove*exp(-sq((h-2.864)/.268))*2.14;
 float edge=exp(-10.*abs(P.y+.936))*smoothstep(1.06,1.65,x)*indoor;
 direct+=warm*cove*edge*.42;
 if(P.x>1.4){
   direct+=lampTint*(lamp[5]*exp(-sq((z+2.337)*1.15))+lamp[6]*exp(-sq((z+.85)*2.6))+
      lamp[7]*exp(-sq((z-1.109)*2.6))+.24*(lamp[8]+lamp[9])*exp(-sq(z*1.34)))*
      .47*exp(-sq(P.y+1.9)*3.);
 }
 for(int i=0;i<2;i++){
    float side=float(i)*2.-1.;
    vec3 a=vec3(side*1.2,1.71,9.86)-P;
    vec3 b=vec3(side*2.85,2.834,7.19)-P;
    direct+=warm*(landing[i]*max(0.,dot(normalize(a),n))*3.5/(.9+dot(a,a))
          +landing[i+2]*max(0.,dot(normalize(b),n))*2.8/(.92+dot(b,b)));
    spec+=warm*(landing[i]*lobe(a,n,v,rough,.19)+landing[i+2]*lobe(b,n,v,rough,.14))*8.;
 }
 vec3 high=vec3(-.025,3.34,6.767)-P;
 direct+=warm*landing[4]*max(0.,dot(normalize(high),n))*4.1/(.8+dot(high,high));
 // Three daylight portals. Cool light at the stair and rearward return
 // complements the warm ceiling lamps. No camera-space lights.
 vec3 front=vec3(0.,-1.72,-6.43)-P;
 vec3 through=vec3(2.55,-2.08,.048)-P;
 float sideBeam=(1.-smoothstep(.78,3.18,abs(z)))*.52;
 vec3 skyTint=vec3(.736,.903,1.17);
 float frontLux=(.16+.84*max(0.,dot(normalize(front),n)))*4.7/(.72+dot(front,front));
 float windowLux=sideBeam*max(0.,dot(normalize(through),n));
 float crownLux=smoothstep(4.92,8.04,z)*(.31+.52*max(0.,n.y)+.17*max(0.,-n.z));
 vec3 daylight=skyTint*night*(frontLux+windowLux+crownLux);
 vec3 indirect=power*mix(vec3(.146,.12,.104),vec3(.19,.155,.122),indoor);
 indirect+=night*vec3(.087,.103,.144)*(.96+.28*n.y);
 indirect+=hall*indoor*vec3(.056,.032,.015)*(1.-n.y);
 float joint=1.-.12*foot*indoor*smoothstep(.96,1.52,x);
 if(k==16.||k==8.)rough=.245;
 vec3 specMap=surveyLight(P,r,rough,stairs);
 specMap*=.036+.56*power+.48*night;
 float sheen=.04+.388*fresnel;
 // Reflect the frosted linear coves in the French polish. Integrate
 // the long source along z, limiting its extent to the actual cornice.
 if((wood||gold||glass)&&foyer){
    float tx=(1.534-sign(r.x)*P.x)/max(abs(r.x),.012);
    vec2 hit=P.yz+r.yz*tx;
    float spread=.078+rough*rough*(tx+.45);
    float line=exp2(-sq((hit.x+.866)/spread))*(1.-smoothstep(4.98,5.74,abs(hit.y)));
    spec+=vec3(1.02,1.,.961)*(r.x<0.?lamp[3]:lamp[4])*line*7.4/(.41+spread);
 }
 if(wood&&z>11.35&&x<.77&&P.y<.72){
    ink*=vec3(.46,.54,.69);
    sheen*=.45;
 }
 if(wood&&foyer&&h<1.11&&P.x< -1.)sheen*=1.54;
 vec3 f0=vec3(sheen)*polish;
 if(gold){
   vec3 brass=k==3.?vec3(1.,.68,.296):vec3(.046,.031,.019);
   f0=mix(brass,vec3(.96),fresnel)*polish;
   ink*=.27;
 }
 if(glass){
    ink*=vec3(.39,.47,.51);
    f0=vec3(.24+.66*fresnel);
 }
 vec3 gloss=(specMap+spec*.767)*f0;
 if(gold&&k==3.){
    gloss*=mix(vec3(.9,.883,.85),vec3(1.79,1.622,1.46),smoothstep(-1.18,.18,z)*smoothstep(4.56,7.,z));
    // Catch narrow highlights high on the sweep of a rounded rail.
    gloss+=vec3(.89,.664,.29)*pow(max(r.y,0.),22.)*(.32*power+.47*night);
 }
 if(wood&&foyer){
   float riseBand=exp2(-sq((r.y-.227)/(.085+rough*.22)));
   float aperture=(.12+smoothstep(.49,.91,abs(r.x)))*riseBand;
   gloss+=vec3(1.,.985,.954)*aperture*indoor*(.037+.115*smoothstep(1.2,1.96,h))*
             mix(.59,1.32,smoothstep(.906,1.56,x))*cove;
 }
 if(k==4.&&!floorStone&&z>4.83&&z<10.61){
   float across=abs(P.x-.025);
   float edgeShadow=.563+.437*smoothstep(.0,.256,1.373-across);
   // At grazing angles the skylight used to blow out the entire
   // landing. Model the sheltered rise, the tread below the brass and
   // the oblique sky entering between the opposing balusters.
   vec2 slab=vec2(P.x,P.z+P.y*.63);
   float flow=sin(6.6*slab.x+4.3*slab.y+1.16*sin(4.51*slab.y));
   float stratum=sin(36.*slab.x+21.*slab.y+4.*flow+sin(27.*slab.y));
   float touch=.984+.018*flow+.011*stratum;
   float highStone=.71+.16*smoothstep(5.65,8.2,z);
   if(n.y<.35)highStone=.96;
   ink*=vec3(1.032,.964,.901)*edgeShadow*highStone*touch;
   ink*=.9+.10*smoothstep(.004,.21,1.124-across);
   if(P.y< -2.91&&n.y>.88){
     float gap=min(abs(z-5.42),abs(z-7.66));
     ink*=.69+.31*smoothstep(.02,.47,gap);
   }
 }
 if(glass&&P.x>1.41&&abs(z-2.555)<.55){
    float etching=jLoaded?texture2D(jOak,P.zy*2.11).g:.5;
    ink+=vec3(.104,.106,.086)*(.79+.46*etching);
    gloss*=.59;
 }
 float ao=max(.08,visibility*joint*contact(P,refN));
 vec3 diffuse=ink*((direct+daylight)*mix(.17,1.,ao)+indirect*ao*ao);
 vec3 radiance=liftRadiance(P,n,v,k,C,diffuse+gloss*ao,hall,night,ao,specMap);
 if(wood||floorStone||glass){
   radiance+=entryGlaze(P,n,v,k,hall,night)*ao*(glass?.52:floorStone?.82:.29);
 }
 if(k==7.)radiance+=lampTint*power*3.;
 if(z>4.9&&z<5.6&&P.x>.87&&P.x<1.4&&h>2.79&&h<3.11&&k==9.)
    radiance=ink*.36+specMap*.015;
 // Keep shadows dense while leaving a shoulder for reflected sky.
 radiance*=vec3(.998,.978,.993)*mix(.722,1.016,smoothstep(.006,.21,dot(radiance,vec3(.21,.715,.075))));
 
 if(k==21.&&gotField)radiance=ink;
 if(z< -5.79&&x<1.1&&h<2.55){
   float trim=(1.-smoothstep(-6.19,-5.79,z))*(1.-smoothstep(.92,1.04,x));
   radiance=mix(radiance,radiance*vec3(.665,.57,.454)+ink*.046*hall,trim);
 }

 // Smoked bowl and etched wheat stars. Coordinates follow the hanging
 // assembly, so the cut pattern never follows the eye or slips in motion.
 if(k==7.&&abs(P.x-.015)<.149&&abs(P.z)<2.86&&P.y<-.70&&P.y> -1.17){
   float jarId=clamp(floor((P.z+2.699)/2.7035+.5),0.,2.);
   float jarZ=jarId<.5?-2.699:jarId<1.5?.005:2.708;
   vec3 jar=P-vec3(.015,-.975,jarZ);
   float jarPower=jarId<.5?lamp[0]:jarId<1.5?lamp[1]:lamp[2];
   float rim=pow(1.-clamp(dot(n,v),0.,1.),3.);
   vec2 tile=vec2(fract(.95492966*atan(jar.z,jar.x)+.5)-.5,jar.y*8.);
   float a=atan(tile.y,tile.x);
   float radius=length(tile), spoke=abs(fract(a*.95492966+.5)-.5);
   float w=max(.006,fwidth(radius));
   float leaf=(1.-smoothstep(.048,.048+w,spoke*radius*1.7+.023*sin(76.*radius-16.*spoke)))
             *(1.-smoothstep(.27,.36,radius))*smoothstep(.028,.055,radius);
   vec3 reflected=reflect(-v,n);
   float glint=exp2(-420.*pow(abs(reflected.y-.43),2.));
   float star=pow(max(dot(reflected,normalize(vec3(.5,.2,-1.))),0.),100.);
   float filament=length(jar-v*dot(v,jar));
   float glow=exp2(-900.*filament*filament)+.18*exp2(-165.*filament*filament);
   vec3 opal=vec3(1.,.855,.655)*jarPower;
   vec3 baseGlass=vec3(.175,.143,.105)+vec3(.17,.2,.245)*(.32+rim+glint);
   radiance=baseGlass+opal*(.36+.72*rim+1.55*glint+1.69*star+1.51*leaf+9.*glow);
 }

 gl_FragColor=vec4(max(radiance,vec3(0.)),1.);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
}`

export function arrivalLight(cast,dusk,levels,depth){
  const changes=[],paints=new Map()
  const power=(id,n)=>{
    const values=levels(id)
    return {value:Float32Array.from({length:n},(_,i)=>values?.[i]??1)}
  }
  const lamp=power('foyer',10),landing=power('stairs',5)
  const restore=()=>{
    for(const [mesh,original] of changes)mesh.material=original
    for(const m of paints.values())m.dispose()
  }
  try{
    for(const d of cast)d.root.traverseVisible(mesh=>{
      if(!mesh.isMesh||!mesh.material.isMeshStandardMaterial||!mesh.geometry.attributes.color)return
      const m=mesh.material
      if(!paints.has(m)){
        const fallback=mesh.geometry.attributes.kind?-1:
          m.name==='Limestone'?4:m.name==='Polished brass'?3:m.name==='Opal glass'?7:m.name==='Dark bronze and walnut'?1:0
        const mat=new T.ShaderMaterial({
          vertexShader,fragmentShader,side:T.DoubleSide,vertexColors:true,
          uniforms:{...depth,...uniforms,printMap:{value:m.map},printed:{value:!!m.map},lamp,landing,
            dusk:{value:dusk},fallbackKind:{value:fallback}}
        })
        mat.defaultAttributeValues.kind=[0]
        paints.set(m,mat)
      }
      changes.push([mesh,m])
      mesh.material=paints.get(m)
    })
  }catch(error){restore();throw error}
  return restore
}
