import * as T from './vendor/three.module.js'
import {file} from './atelier.js'

// Fit long directional shadows in one half-metre height field. This avoids
// a second kilometre-wide shadow pass that would starve the door of detail.
// The venue is excluded because the local renderer already shades its mesh.
const sunlit=`
 if(roofData.x>.5){
   float rBlock=length(airPoint.xz);
   float distanceBlend=smoothstep(100.,153.,rBlock);
   float region=mix(1.,roofData.y,distanceBlend);
   float shadeCity=0.;
   vec3 startCity=airPoint+planeN*.71;
   if(airSolar.y>.005){
     float reach=1.32;
     for(int n=0;n<13;n++){
        vec3 q=startCity+airSolar*reach;
        vec3 heights=textureLod(cityHeight,q.xz/1024.+.5,0.).rgb;
        float ceiling=heights.r*102.-24.;
        float stepSize=.65+.037*reach;
        float shadow=smoothstep(-stepSize,stepSize,ceiling-q.y-.55);
        float enabled=mix(1.,roofData.y,smoothstep(122.,153.,length(q.xz)));
        shadeCity=max(shadeCity,shadow*enabled*(1.-smoothstep(51.,100.,reach)));
        reach=reach*1.338+.62;
     }
   }
   float litFace=max(0.,dot(planeN,airSolar));
   float cloudSun=airTime.x*(1.-airWeather.x*.84);
   float receiver=shadeCity*cloudSun*region*(.41+.59*smoothstep(.0,.33,litFace));
   // Hold the city a little cooler than the ecru sandstone of the Hall.
   float nearness=1.-smoothstep(44.,182.,rBlock);
   outgoingLight*=vec3(.92,.96,1.02)+vec3(.042,.012,-.037)*nearness;
   outgoingLight*=1.-vec3(.594,.52,.405)*receiver;
   // Approximate integrated sky visibility along the normal and two
   // tangent shoulders. Height data is in metres, so the same light reaches
   // upper windows while their basements pick up warm stone bounce.
   vec2 outward=planeN.xz;
   vec2 flank=vec2(-outward.y,outward.x);
   vec2 nearTap=airPoint.xz+outward*3.6;
   vec2 farTap=airPoint.xz+outward*16.;
   float openNear=textureLod(cityHeight,nearTap/1024.+.5,.55).r*102.-24.;
   float riseL=textureLod(cityHeight,(nearTap+flank*3.1)/1024.+.5,.75).r*102.-24.;
   float riseR=textureLod(cityHeight,(nearTap-flank*3.1)/1024.+.5,.75).r*102.-24.;
   float riseAcross=textureLod(cityHeight,farTap/1024.+.5,1.5).r*102.-24.;
   vec4 dh=vec4(openNear,riseL,riseR,riseAcross)-airPoint.y-1.46;
   vec4 slope=max(vec4(0.),dh)/vec4(3.6,4.8,4.8,16.);
   vec4 horizon=slope*inversesqrt(vec4(1.)+slope*slope);
   float canyon=dot(horizon,vec4(.24,.216,.216,.328))*(1.-abs(planeN.y));
   float shadowed=1.-litFace*(1.-shadeCity)*cloudSun;
   float basin=canyon*shadowed*region*(1.-airTime.z*.82);
   // Blend from the local directional volume to the broad horizon over
   // the last fourteen metres of the baked field.
   float remote=smoothstep(49.,63.,max(abs(airPoint.x),abs(airPoint.z)));
   outgoingLight*=1.-vec3(.45,.413,.394)*basin*mix(.18,1.,remote);
   outgoingLight+=vec3(.0103,.0052,.0022)*basin*cloudSun*remote;
   outgoingLight*=1.+vec3(.23,.168,.095)*cloudSun*litFace*(1.-shadeCity);
   if(streetSurface>.5){
      vec3 cellGrade=texture(cityHeight,airPoint.xz/1024.+.5).rgb;
      float cavity=mix(.15,.30,distanceBlend)*cellGrade.g;
      cavity+=.13*smoothstep(.1,.52,cellGrade.b);
      // The close volume supplies local contact. Ease out the distant
      // planar imprint, which otherwise leaves a ring when a block lowers.
      outgoingLight*=1.-cavity*region*mix(.24,1.,remote);
   }
 }
`
export async function roofShading(){
 const field=await new T.TextureLoader().loadAsync(file('district/district-height.png'))
 field.flipY=false
 const mask={value:new T.Vector2(1,1)}
 return {
    field,dispose(){field.dispose()},
    layers(settings){mask.value.set(+settings.town,+settings.skyline)},
    mount(mat,ground=false){
       const prior=mat.onBeforeCompile,key=mat.customProgramCacheKey()
       mat.customProgramCacheKey=()=>key+'-roof-shadow'
       mat.onBeforeCompile=function(s,renderer){
          prior.call(this,s,renderer)
          Object.assign(s.uniforms,{roofData:mask,cityHeight:{value:field},streetSurface:{value:ground?1:0}})
          const hook='float edge=cityRim(airPoint);'
          if(!s.fragmentShader.includes(hook))throw Error('Missing district atmosphere')
          s.fragmentShader='uniform sampler2D cityHeight;uniform vec2 roofData;uniform float streetSurface;\n'+s.fragmentShader.replace(hook,sunlit+'\n'+hook)
       }
    }
 }
}
