import * as T from './vendor/three.module.js'
import {file} from './atelier.js'

// Survey sweeps 86 and 82, reoriented in venue metres. The local boxes
// keep nearby reflections attached to their wall when the eye translates.
let pending
export async function lightFields(){
 if(!pending)pending=Promise.all([0,1].map(async i=>{
    const map=await new T.TextureLoader().loadAsync(file('arrival-probe-'+i+'.jpg'))
    map.colorSpace=T.SRGBColorSpace
    map.wrapS=T.RepeatWrapping
    return map
 })).then(([foyer,stairs])=>({reflectFoyer:{value:foyer},reflectStair:{value:stairs},gotField:{value:true}}))
 try{return await pending}
 catch(e){
  pending=null
  console.warn('Room reflections unavailable',e)
  return {reflectFoyer:{value:null},reflectStair:{value:null},gotField:{value:false}}
 }
}

export const reflectionGLSL=`
uniform sampler2D reflectFoyer,reflectStair;
uniform bool gotField;
const mat3 foyerAxis=mat3(.997586,.018077,.067044,-.018292,.999829,.002583,.066986,.003803,-.997747);
const mat3 stairAxis=mat3(.985958,.012050,.166556,-.017847,.999284,.033355,.166035,.035859,-.985468);
vec3 boxHit(vec3 p,vec3 r,vec3 lo,vec3 hi){
 vec3 q=clamp(p,lo+.02,hi-.02);
 vec3 hit=(mix(lo,hi,step(vec3(0.),r))-q)/(r+vec3(.000001));
 return q+r*min(hit.x,min(hit.y,hit.z));
}
vec2 lookupUV(vec3 d){
 d=normalize(d);
 return vec2(atan(d.x,d.z)/6.28318531,.5+asin(clamp(d.y,-1.,1.))/3.14159265);
}
vec3 surveyLight(vec3 p,vec3 r,float rough,float stairWeight){
 if(!gotField)return vec3(.15,.12,.09);
 float blur=clamp(6.85+2.*log2(max(.10,rough)),.60,6.15);
 vec3 reflected=vec3(0.);
 if(stairWeight<1.){
   vec3 q=boxHit(p,r,vec3(-1.66,-3.65,-5.95),vec3(1.66,-.41,5.55));
   // Sweep centre lies just inside the return doorway. Re-centre the
   // reflection on rays that would have come from behind that capture.
   vec3 c=vec3(2.113518,-2.311959,.101736);
   c.x-=2.76*smoothstep(-.95,1.65,q.x);
   vec2 uv=lookupUV(foyerAxis*(q-c));
   reflected=textureLod(reflectFoyer,uv,blur).rgb;
 }
 if(stairWeight>0.){
   vec3 q=boxHit(p,r,vec3(-2.92,-3.40,5.26),vec3(2.9,3.2,11.73));
   vec2 uv=lookupUV(stairAxis*(q-vec3(-.014646,-1.479565,6.983986)));
   reflected=mix(reflected,textureLod(reflectStair,uv,blur).rgb,stairWeight);
 }
 // Camera captures roll off around the practical sources. Restore some
 // radiance in their shoulder while retaining the photographed midtones.
 float lum=dot(reflected,vec3(.2126,.7152,.0722));
 return reflected*(1.46+2.45*smoothstep(.54,.96,lum));
}
`

