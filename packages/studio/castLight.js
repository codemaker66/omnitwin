// The figures keep the direct Three.js lights. Add the same indirect
// irradiance volume used by the panelling, and a diffuse sky integral
// over the five actual window positions. Compute sky weights on skinned
// vertices, then evaluate the directional response in the fragment.
import {panes} from './apertures.js'
import {bounceGLSL,practicalUniforms} from './transport.js'

const vertex=`
uniform vec4 panePosition[5],paneFace[5];
uniform float castOpen[5];
varying vec3 castWorld,castSky;
varying float castWeight;
`
const sky=`
castWorld=(modelMatrix*vec4(transformed,1.)).xyz;
castSky=vec3(0.);
castWeight=0.;
for(int i=0;i<5;i++){
 vec3 d=panePosition[i].xyz-castWorld;
 float inv=inversesqrt(max(1.,dot(d,d)));
 float w=paneFace[i].z*paneFace[i].w*inv*inv*max(0.,-d.z*inv)*castOpen[i];
 castSky+=w*d*inv;
 castWeight+=w;
}
`
const fragment=`
uniform highp sampler3D lampVolume;
uniform vec3 lampLow,lampScale;
uniform float castDay,lampHouse;
varying vec3 castWorld,castSky;
varying float castWeight;
${bounceGLSL}
`
const wrap=`
vec3 castN=inverseTransformDirection(normal,viewMatrix);
vec3 castV=normalize(cameraPosition-castWorld);
vec3 castL=castSky/max(length(castSky),.0001);
float windowLux=min(1.,castWeight*6.0)*castDay;
float pupil=1.-smoothstep(.26,.42,roughnessFactor);
float key=max(0.,dot(castN,castL)*.73+.27);
float shoulder=pow(1.-clamp(dot(castV,castN),0.,1.),3.);
vec3 skyWrap=vec3(.77,.88,1.)*windowLux*(.12+.47*key);
vec3 hallBounce=lampHouse>.001?bouncedLight(castWorld,castN):vec3(0.);
vec3 reflectedFill=hallBounce*.63+skyWrap+vec3(.093,.065,.052)*windowLux;
reflectedLight.indirectDiffuse+=diffuseColor.rgb*reflectedFill*(1.-metalnessFactor);
// Cloth grazing sheen and the reflection of the bright opening in the
// wet part of the face map. The eyelid covers this highlight on blinks.
float glint=pow(max(0.,dot(castN,normalize(castV+castL))),74.)*pupil;
reflectedLight.indirectSpecular+=(vec3(.82,.91,1.)*windowLux+hallBounce)*(.045*shoulder*key+.24*glint);
`
export function castLight(d){
 const {lampVolume,lampLow,lampScale,lampHouse}=practicalUniforms('grand-hall',d)
 const {panePosition,paneFace}=panes('grand-hall')
 const castDay={value:1}
 const castOpen=d.openings??{value:new Float32Array(5).fill(1)}
 const uniforms={lampVolume,lampLow,lampScale,lampHouse,panePosition,paneFace,castDay,castOpen}
 function apply(m){
   if(!m.isMeshStandardMaterial)return
   m.onBeforeCompile=shader=>{
      Object.assign(shader.uniforms,uniforms)
      shader.vertexShader=vertex+shader.vertexShader.replace('#include <project_vertex>',sky+'\n#include <project_vertex>')
      shader.fragmentShader=fragment+shader.fragmentShader.replace('#include <aomap_fragment>',wrap+'\n#include <aomap_fragment>')
   }
   m.customProgramCacheKey=()=>'vv.staff.daylight.1'
 }
 return {apply,tune(a){castDay.value=a.weather?.bright??1-a.dusk}}
}
