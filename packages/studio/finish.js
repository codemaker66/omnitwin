import {liftFinish} from './craft/liftFinish.js'
import {modelFinish} from './modelFinish.js'
import {musicGLSL,musicSurface,musicLight} from './musicFinish.js'
import {columnGLSL,columnSurface,columnLight} from './windowColumnFinish.js'
import {exitGLSL,exitSurface,exitLight} from './fireExitFinish.js'
import {mahoganyGLSL} from './mahogany.js'
import {foyerFinish} from './craft/foyerFinish.js'
import {foyerRiseGLSL} from './craft/entry.js'
import {sectionShader} from './wallReveal.js'
import {joineryMap,joinerySurface,joineryLight} from './joinery.js'
import {candleGLSL,candleUniforms} from './candle.js'
import {floorLens,floorGLSL,mirrorShoulder} from './floorLens.js'
import {withReflectionDetail} from './detail.js'
import {withBanquet} from './banquetBatch.js'
import {crystalSky} from './crystal.js'
import {probeUniforms,probePass,probeGLSL} from './capture.js'
import {lustreGLSL,lustrePhysical} from './lustre.js'
import {lookingUniforms,lookingPass,lookingGLSL} from './lookingGlass.js'
import {depthSurface} from './specular.js'
import {solarGLSL,solarPass,solarUniforms} from './solar.js'
import {obscuranceGLSL} from './obscurance.js'
import {fieldUniforms,fieldGLSL} from './field.js'
import {cloudShadowGLSL} from './cloudShadow.js'
import {sunShafts} from './shafts.js'
export const climate={value:new T.Vector4()},windTime={value:0}
import {practicalUniforms,practicalGLSL,pendantPass,pendantLighting} from './transport.js'
import {visibleSky} from './horizons.js'
import {apertures,panes} from './apertures.js'
import {nightGlass} from './nightGlass.js'
import {sashFragment} from './sashFinish.js'
import {sashLens,sashUniforms,unbindSash} from './sashLens.js'
import {lens} from './film.js'
import {hallOak} from './oakFinish.js'
import {mill,fabricLayers,fabricLibrary,tableFabric,seatFinish} from './surfaces.js'
import {woodGLSL} from './floorWood.js'
import * as T from './vendor/three.module.js'
import {file} from './atelier.js'
const cache=new Map()
// Share the same cue with the reflected camera and the display pass.
// Choosing or leaving a shot never compiles a new material variant.
const dealLook={value:0}
const cue={value:1}
const noCut=new T.Vector3(100,0,0)
export function setDealCue(value){cue.value=value}
// The three values travel with a root, even when it shares coordinates
// with a deck, another piece or a chair. Singletons use a draw uniform.
// Batched materials borrow the instance colour stream in banquetBatch.
export function bindCue(root){
 const w=root.userData.wicks??[]
 // The third component is a material tag as well as a wick count.
 // Loose and stacked chairs keep their own reveal timing, but share
 // the -1 surface tag of seats attached to a table, in both cameras.
 const record=root.userData.reveal=new T.Vector3(100,0,root.userData.isChair?-1:w.length)
 const chairSignal=root.userData.chairSignal=new T.Vector3(100,0,-1)
 const pair=new T.Vector4(...(w[0]??[0,0]),...(w[1]??w[0]??[0,0]))
 const copies=new Map()
 root.traverse(part=>{
   const source=part.material
   if(part.name==='Crystal'&&source){
     const glass=source.clone()
     glass.onBeforeCompile=source.onBeforeCompile
     glass.customProgramCacheKey=source.customProgramCacheKey
     glass.userData.reveal=record
     part.material=glass
     return
   }
   if(!source?.userData.coating)return
   let copy=copies.get(source)
   if(!copy){
      copy=source.clone()
      copy.onBeforeCompile=source.onBeforeCompile
      copy.customProgramCacheKey=source.customProgramCacheKey
      copy.userData.family=source.id
      copy.userData.reveal=Number.isInteger(part.userData.dealSeat)?chairSignal:record
      copy.userData.wickPair=pair
      copies.set(source,copy)
   }
   part.material=copy
 })
}
export function setDealLook(strength){
 dealLook.value=Number.isFinite(strength)?Math.max(0,Math.min(1,strength)):0
}
const compactGPU=typeof window!=='undefined'&&(innerWidth<=720||navigator.deviceMemory<=4||matchMedia('(pointer: coarse)').matches&&innerWidth<1280)
// Share one scan across every sash, including the lifting centre lights.
const sashLining={value:null}
export function loadMap(name){
 // The street-facing city glass still uses its own original reflection map.
 // Only the interior sash and the balcony use the surveyed elevation atlas.
 const resource=name==='windows-view.webp'?'garth-street.webp':name
 if(!cache.has(name))cache.set(name,new T.TextureLoader().loadAsync(file(resource)).then(t=>{
  t.name=name;t.colorSpace=name===joineryMap?T.NoColorSpace:T.SRGBColorSpace;t.anisotropy=compactGPU?4:16
  const maxSide=name==='windows-view.webp'?1920:1024
  if(compactGPU&&Math.max(t.image.width,t.image.height)>maxSide){
    const sheet=document.createElement('canvas')
    const ratio=maxSide/Math.max(t.image.width,t.image.height)
    sheet.width=Math.max(1,Math.round(t.image.width*ratio))
    sheet.height=Math.max(1,Math.round(t.image.height*ratio))
    const ctx=sheet.getContext('2d')
    if(ctx){
      ctx.imageSmoothingQuality='high'
      ctx.drawImage(t.image,0,0,sheet.width,sheet.height)
      t.image=sheet
    }
  }
  if(name==='windows-damask.png'||name===joineryMap)t.wrapS=t.wrapT=T.RepeatWrapping
  if(name==='windows-view.webp'){
    return loadMap('district/hall-lining.webp').then(scan=>{
      sashLining.value=scan
      return t
    },error=>{
      console.warn('Window reflection scan unavailable',error)
      return t
    })
  }
  return t
 }).catch(error=>{cache.delete(name);throw error}))
 return cache.get(name)
}
const ambient={...probeUniforms,...lookingUniforms,...solarUniforms,aoSlices:{value:3},aoPhase:{value:0},climate,windTime,solarDir:{value:new T.Vector3()},amber:{value:0},moon:{value:0},sunLevel:{value:1},sourceDir:{value:new T.Vector3()},beam:{value:new T.Vector3()},skyRadiance:{value:new T.Vector3(.72,.84,1.)},evening:{value:0},indoors:{value:0},oakPhoto:{value:null},oakDetail:{value:null},hasOak:{value:0},footprint:{value:null},hasContact:{value:0},cutPlane:{value:-1500},varnish:{value:null},floorOffset:{value:new T.Vector2()},hasMirror:{value:0},viewDepth:{value:null},targetSize:{value:new T.Vector2()},inverseProjection:{value:new T.Matrix4()},onAO:{value:1},grain:{value:null}}
ambient.dealLook=dealLook
ambient.dealCue=cue
// The open view uses the same live uniform objects as the glazed bays.
export const streetLighting=Object.fromEntries([
 'solarDir','sourceDir','sunLevel','amber','moon','climate','windTime','evening','dealLook'
].map(key=>[key,ambient[key]]))
const code=`
${foyerRiseGLSL}
uniform float cutPlane,hasMirror,evening,indoors,hasOak,dealLook,dealCue;
${compactGPU?'':'#define RAKING_VIEW'}
${fabricLibrary}
uniform sampler2D oakPhoto,oakDetail;
uniform sampler2D footprint;
uniform float hasContact;
uniform sampler2D varnish;

uniform highp sampler2D viewDepth;
uniform mat4 inverseProjection;
uniform vec2 targetSize;
uniform vec4 room;
uniform vec2 lampWall;
uniform vec4 climate;
uniform float windTime;
uniform vec3 solarDir;
uniform float floorY,phase,glow,onAO,heightLimit;
#ifdef HALL_SURFACE
 const float zone=1.;
#else
 uniform float zone;
#endif
varying vec3 q;
varying vec3 physical;
varying float kindId;varying vec3 surfaceN;
float hash21(vec2 p){vec3 a=fract(p.xyx*vec3(.1031,.103,.0973));a+=dot(a,a.yzx+33.33);return fract((a.x+a.y)*a.z);}
float grainLong(vec2 p){
 vec3 n=fibreSample(p*vec2(.025,.45)).rgb;
 vec2 w=p+vec2(0.,.0025*(n.r-.5)+sin(p.x*2.4+p.y)*.006);
 return .86+.18*n.g+.14*fibreSample(w*vec2(.071,2.85)).r+.08*(fibreSample(p*vec2(.024,.12)).b-.5);
}
float joint(vec2 q,vec2 cell){
 vec2 w=clamp(fwidth(q),.00025,.64);
 vec2 f=abs(fract(q+.5)-.5);
 vec2 m=mix(vec2(.015),vec2(.0013)/cell,.67);
 vec2 k=(vec2(1.)-smoothstep(vec2(.0),m+.72*w,f))*clamp(m/w*2.1,.12,1.);
 return 1.-.54*max(k.x,k.y);
}
${woodGLSL}
#ifdef HALL_SURFACE
// An invalid return from the varnish must never subtract the timber
// underneath. Recover a missing warm channel from this board's pigment
// and its own diffuse lighting. Leave cool skylight and the separately
// evaluated specular colour alone.
vec3 oakRadiance(vec3 pigment,vec3 diffuse,vec3 sheen){
  sheen=mix(sheen,vec3(0.),isnan(sheen));
  sheen=max(vec3(0.),mix(sheen,vec3(0.),isinf(sheen)));
  float g=max(0.,diffuse.g);
  float red=isnan(diffuse.r)||isinf(diffuse.r)?0.:max(0.,diffuse.r);
  float cool=smoothstep(.66,1.06,diffuse.b/max(.00001,g));
  float wood=clamp(pigment.r/max(.00001,pigment.g),1.,1.95);
  // Only a deficit in the matte return is filled. Shadow intensity
  // follows the original irradiance and black remains black.
  float minimum=g*wood*.87*(1.-cool);
  diffuse.r=max(red,minimum);
  return diffuse+sheen;
}
#endif
${probeGLSL}
${lookingGLSL}
${lustreGLSL}
${obscuranceGLSL}
${solarGLSL}
${fieldGLSL}
${cloudShadowGLSL}
${floorGLSL}
${apertures}
${practicalGLSL}
${nightGlass}
${foyerFinish}
${liftFinish}
${mahoganyGLSL}
${exitGLSL}
${columnGLSL}
${musicGLSL}
`
const assembly=`
 if(physical.y<cutPlane||(zone==1.&&indoors<.5&&q.y>6.74))discard;
 #ifdef STREET_PANE
 const float k=6.;
 #elif defined(DOOR_INLAY)
 float k=kindId<20.5?20.:21.;
 #elif defined(LUMINOUS_PACK)
 float k=kindId<6.5?6.:7.;
 #else
 float k=floor(kindId+.5);
 #endif
 vec2 uvw=(q.xz-room.xy)/room.zw;
 float h=max(0.,q.y-floorY);
 #if !defined(USE_MAP) && !defined(STREET_PANE)
 // Isolate the surveyed plaster plane between the dado and cove.
 // Neutralise the pink cast without changing the colour of the light,
 // the portraits, the frieze or the projecting plaster mouldings.
 if(k==0.&&zone==1.&&h>1.949&&h<4.197&&dot(lampWall,lampWall)>.5){
   float wall=dot(abs(lampWall),room.zw);
   if(abs(dot(lampWall,q.xz)-wall)<.004)diffuseColor.rgb*=vec3(.86,1.114,1.116);
 }
 #endif
 float age=1.;
 if(phase<.998){
 vec2 side=clamp(uvw,-1.,1.)*.5+.5;
 float row=floor((zone<2.5?q.z:q.x)*7.19424);
 float variation=hash21(vec2(row,8.21));
 float floorAge=.014+.124*side.x+.042*side.y+variation*.056;
 float panel=hash21(floor((q.xz+.36)*1.23));
 float wallAge=.214+min(.546,.512*h/heightLimit)+.063*side.x+.048*side.y+.021*panel;
 if(k==10.)wallAge+=.037;
 age=phase-((k>=11.&&k<20.)||q.y<=floorY+.001?floorAge:wallAge);
 if(age<0.)discard;
 }
`
const surface=assembly+`
 ${tableFabric}
 vec2 timber=vec2(q.x+q.z,q.y);
 float woodHeight=0.;
 #ifdef HALL_SURFACE
 bool hallPanel=hallTimber(k);
 #else
 const bool hallPanel=false;
 #endif
 float hallGloss=.3;
 float wear=0.;

 vec2 boardAxis=zone>2.5?vec2(0.,1.):vec2(1.,0.);
 vec2 boardDx=dFdx(q.xz),boardDy=dFdy(q.xz);
 #ifdef HALL_SURFACE
 if(k==11.&&hasOak>.5){
   diffuseColor.rgb=scanOak(q.xz,boardDx,boardDy,normalize(cameraPosition-physical),woodHeight,wear);
 }else
 #endif
 if(k==11.||k==12.){
   diffuseColor.rgb*=cutOak(q.xz,boardDx,boardDy,k==12.,zone>2.5,boardAxis,woodHeight,wear);
 }
 if((k==5.&&!tableLinen)||k==10.)diffuseColor.rgb*=.915+.16*fibreSample(vec2(q.x+q.z,q.y+q.z)*1.46).g;
 if(k==13.){
 vec2 pile=q.xz*vec2(.083,.053);
 diffuseColor.rgb*=(.81+.22*fibreSample(pile).b+.105*fibreSample(pile*6.).r);
 diffuseColor.rgb*=vec3(.936,.922,.97);
 }
 if(k==14.)diffuseColor.rgb*=joint(q.xz/.058,vec2(.058))*(.89+.2*hash21(floor(q.xz/.058)));
 // Only the horizontal stone at the balcony opening is exterior paving.
 // Use both floor axes so mineral variation never reads as timber grain.
 ${columnSurface('woodHeight')}
 bool balconyPaving=zone==1.&&k==4.&&abs(q.x+.025)<1.74&&q.z< -5.294&&q.z> -6.81&&h<.01&&surfaceN.y>.8;
 if(balconyPaving){
   vec2 slab=q.xz+vec2(.025,5.295);
   float pores=fibreSample(slab*1.83).b;
   float cloud=fibreSample(slab*.29).b;
   diffuseColor.rgb*=vec3(1.04,1.035,.995)*(.82+.17*cloud+.19*pores);
 }else if(k==4.&&columnBay<0)diffuseColor.rgb*=.935+.13*fibreSample(timber*.18).b;
 vec2 wallSample=enclosureSample(physical.xz);
 float perimeter=wallSample.x;
 if((k>=11.&&k<20.)&&zone>0.)diffuseColor.rgb*=.84+.16*smoothstep(-.04,.50,perimeter);
 float sunStripe=1.;
 // Soft coloured bounce along the window bays and subdued wall wash.
 
 
 if(columnBay<0&&(zone==1.||zone==2.)){
 float bay=zone==1.?abs(physical.x+.025):abs(physical.z-12.462);
 float nearest=min(bay,abs(bay-(zone==1.?9.01:2.575)));
 if(zone==1.)nearest=min(nearest,abs(bay-4.89)*1.63);
 float distanceIn=zone==1.?physical.z+5.295:physical.x-7.126;
 float bounce=exp(-.28*max(0.,distanceIn)-.36*nearest*nearest);
 diffuseColor.rgb*=1.+vec3(.38,.45,.66)*bounce*sunLevel*averageOpening();
 }
 if(k==0.&&h>1.)diffuseColor.rgb*=.862+.136*smoothstep(.18,1.45,abs(h-1.4))+.036*fibreSample(timber*.055).b;
 ${musicSurface}
 if(zone==1.&&lampWall.y<-.5&&k==5.&&q.y<.76&&q.z< -5.19)
   diffuseColor.rgb*=screenWeave(q.xy);
 if(!equipment&&(k==1.||k==2.)){
 if(hallPanel){
   diffuseColor.rgb*=cabinetFinish(k,h,woodHeight,hallGloss);
 }else{
   float figure=fibreSample(timber*vec2(.014,.0014)).r;
   float grainValue=grainLong(k==1.?timber.yx:timber);
   diffuseColor.rgb*=vec3(.91,.927,1.04)*(.76+.4*figure)*grainValue;
   woodHeight=grainValue*.00088;
 }
 }
 ${exitSurface('hallGloss','woodHeight')}
 // Contact under the service is built from the placed covers in banquet.js.
 // A cleared or differently set cloth has no fixed eight-place imprint.
 if(k==5.||k==10.){
  if(!tableLinen)woodHeight=fibreSample(timber*.644).g*.00032;
  if(k==5.)diffuseColor.rgb*=vec3(.97,1.02,1.125);
 }
 if(k==6.){
   vec3 outside=mix(vec3(1.),vec3(1.23,.55,.24),amber);
   outside*=mix(vec3(1.),vec3(.012,.028,.071)+moon*vec3(.024,.042,.094),evening);
   diffuseColor.rgb*=outside;
   if(zone==3.)diffuseColor.rgb*=.055;
 }
 if(zone==3.&&k==5.&&q.z>18.1)diffuseColor.rgb*=mix(vec3(1.),vec3(.56,.55,.53),evening);
 // The surveyed relief separates leaf tips, chased flutes and recessed
 // bronze. Preserve that shading and tint only the five hanging fittings.
 if(k==3.)diffuseColor.rgb*=hallGilt>.5?vec3(.88,.552,.105):vec3(1.08,1.13,1.19);
 if(k==9.&&hallGilt>.5)diffuseColor.rgb*=vec3(.93,.762,.38);
 if(k==15.)diffuseColor.rgb=vec3(.46,.51,.57);
 if(k==16.&&zone!=9.)diffuseColor.rgb=vec3(.805,.79,.735);
 ${fabricLayers}
 if(zone==9.&&q.z> -6.02){
   vec4 entrance=entryFinish(diffuseColor.rgb,q,normalize(surfaceN),k);
   diffuseColor.rgb=entrance.rgb;
   woodHeight+=entrance.w;
   if(k==4.&&h<.065)microSlope*=.096;
 }
`
// The exterior key sees a roofless model. Inside, feed the same physical
// material lobe from the aperture ray instead. The measured sky and
// window diffuse are already added below, so keep just the specular lobe.
// Three sorts the shadow-casting key ahead of the studio fill.
function indoorSun(src){
 const key='getDirectionalLightInfo( directionalLight, directLight );'
 const start=src.indexOf(key),end=src.indexOf('RE_Direct(',start)
 if(start<0||end<0)throw Error('Missing directional light hook')
 const finish=src.indexOf(';',end)+1
 return src.slice(0,start)+key+`
   #if UNROLLED_LOOP_INDEX == 0
     vec3 priorDiffuse=reflectedLight.directDiffuse;
     directLight.direction=mat3(viewMatrix)*sourceDir;
     directLight.color=windowKey;
   #endif
   `+src.slice(end,finish)+`
   #if UNROLLED_LOOP_INDEX == 0
     reflectedLight.directDiffuse=priorDiffuse;
   #endif
 `+src.slice(finish)
}

export function skin(d,map,wall=[0,0],isPendant=false,cast,compileOnly=false){
 const mat=new T.MeshStandardMaterial({map,vertexColors:true,side:T.DoubleSide,roughness:.63,alphaTest:map?.46:0})
 // NoBlending and CustomBlending use the same Three shader variant. Warm
 // it once, including materials that are hidden until the first turn.
 mat.blending=T.NoBlending
 const zone=({'grand-hall':1,saloon:2,reception:3,'robert-adam':4,north:5,south:6,lady:7,deacon:8,foyer:9,stairs:10})[d.id]||0
 const joinery=map?.name===joineryMap
 // The driver's optimiser otherwise expands two skies, the whole oak
 // survey, area lights and dinner service even in a single pane of glass.
 // Retain a mixed path for callers outside Cabinet. MeshStandardMaterial
 // already keys mapped / instanced variants in its own program cache.
 const street=map?.name==='windows-view.webp'
 const profile=(zone===1?'#define HALL_SURFACE\n':'')+
   (joinery?'#define DOOR_INLAY\n':street?'#define STREET_PANE\n':'')+
   (cast===false?'#define LUMINOUS_PACK\n':cast===true?'#define SOLID_PACK\n':'')
 mat.userData.overview=!compileOnly&&!!d.overview
 mat.customProgramCacheKey=function(){return street?'glassford-3':this.userData.overview?'atlas-62':'atelier-62'+profile}
 mat.userData.coating=profile+(map?'mapped':'plain')
 mat.onBeforeCompile=function(s){
 s.uniforms.wickPair={value:this.userData.wickPair??new T.Vector4()}
 s.uniforms.itemReveal={value:this.userData.reveal??noCut}
 // A linking sample is never drawn. Baking its contact field or lamp
 // volume would perform the expensive part of room loading prematurely.
 if(!compileOnly)Object.assign(s.uniforms,candleUniforms,ambient,fieldUniforms(d),practicalUniforms(d.id,d),panes(d.id),{hallGilt:{value:isPendant&&zone===1?1:0},lampWall:{value:new T.Vector2(...wall)},skyView:{value:visibleSky(d.id)},openings:d.openings??{value:new Float32Array(5).fill(1)},horizon:d.horizon??{value:new Float32Array(5).fill(1)},phase:d.stage,glow:d.glow,zone:{value:zone},floorY:{value:d.floor},heightLimit:{value:d.h},room:{value:new T.Vector4(d.x,d.z,d.w*.5,d.l*.5)}})
 s.vertexShader=candleGLSL+'uniform float zone;varying float candlePhase;attribute float kind;varying float kindId;varying vec3 surfaceN;varying vec3 q;varying vec3 physical;\n'+s.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
 kindId=kind;surfaceN=normal;q=position;
 vec4 tableOrigin=modelMatrix[3];
 #ifdef USE_INSTANCING
 tableOrigin=modelMatrix*instanceMatrix[3];
 #endif
 candlePhase=wickPhase(tableOrigin.xz);
 #ifdef USE_INSTANCING_COLOR
 vvCut=instanceColor;
 #else
 vvCut=itemReveal;
 #endif
 // Only the flame of an amber votive. All fixed fittings retain their pose.
 if(candleTime>=0.&&zone==1.&&kind==7.&&q.y>.845&&q.y<.88&&abs(length(q.xz)-.385)<.012){
   vec4 wick=wickMotion(candlePhase,wickIndex(q));
   float tip=clamp((q.y-.848)/.028,0.,1.);
   transformed+=wick.xyz*vec3(tip*tip,tip,tip*tip);
 }
 vec4 localPoint=vec4(transformed,1.);
 #ifdef USE_INSTANCING
 localPoint=instanceMatrix*localPoint;
 #endif
 physical=(modelMatrix*localPoint).xyz;`)
 // Keep the finish's own vertex colours. The batch stream is metadata.
 s.vertexShader='uniform vec3 itemReveal;varying vec3 vvCut;\n'+s.vertexShader.replace('#include <color_vertex>',T.ShaderChunk.color_vertex.replace(/#ifdef USE_INSTANCING_COLOR[\s\S]*?#endif/,''))
 if(street){
   Object.assign(s.uniforms,sashUniforms)
   s.uniforms.sashLining=sashLining
   s.uniforms.liningReady={value:sashLining.value?1:0}
   s.fragmentShader=sashFragment(assembly)
   sectionShader(this,s)
   return
 }
 if(this.userData.overview){
   modelFinish(this,s,code,joinery,assembly)
   s.fragmentShader='varying vec3 vvCut;\n'+s.fragmentShader.replace('#include <color_fragment>','#include <color_fragment>\nif(physical.y-floorY>vvCut.x)discard;')
   return
 }
 s.fragmentShader=profile+candleGLSL+'uniform vec4 wickPair;uniform float hallGilt;varying float candlePhase;varying vec3 vvCut;\n'+code+indoorSun(pendantLighting(s.fragmentShader))
 .replace('preparePendants(physical);',`
 vec3 windowLight=vec3(0.);
 #ifdef LUMINOUS_PACK
 float contact=1.;
 #else
 float contact=k==6.||k==7.?1.:nearby(-vViewPosition,nonPerturbedNormal);
 if(balconyPaving){
   // The interior aperture model cuts off behind the glazing. Continue
   // the diffuse sky over the full flag instead of drawing a false riser.
   float outside=smoothstep(5.295,6.42,-q.z);
   float jamb=1.-smoothstep(.25,.46,abs(q.x+.025));
   float cover=mix(.45+.18*jamb,.82,outside);
   windowLight=skyRadiance*vec3(1.12,1.,.83)*cover;
 }else if(columnBay<0&&zone>=1.&&k!=6.&&k!=7.){
   vec3 atWindow=hasContact>.5?physical:vec3(physical.x,q.y,physical.z);
   windowLight=lightStudy(hallPanel?sillLightPoint(atWindow):atWindow,inverseTransformDirection(normal,viewMatrix),contact);
 }
 #endif

 preparePendants(physical);`)
 .replace('#include <map_fragment>',joinery?'':'#include <map_fragment>')
 .replace('#include <color_fragment>','#include <color_fragment>\nif(physical.y-floorY>vvCut.x)discard;\n'+surface+(joinery?joinerySurface:''))
 .replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
 vec3 dpX=dFdx(-vViewPosition), dpY=dFdy(-vViewPosition);
 vec3 edgeA=cross(dpY,normal),edgeB=cross(normal,dpX);
 float determinantArea=dot(dpX,edgeA);
 vec3 slope=sign(determinantArea)*((dFdx(woodHeight)+dot(microDx,microSlope))*edgeA+(dFdy(woodHeight)+dot(microDy,microSlope))*edgeB);
 #ifdef HALL_SURFACE
 if(k==11.&&hasOak>.5){
   vec2 slopeXZ=finishSlope(q.xz,max(length(boardDx),length(boardDy)));
   normal=normalize(normal-mat3(viewMatrix)*vec3(slopeXZ.x,0.,slopeXZ.y));
 }else
 #endif
 {
   vec3 perturb=slope/max(abs(determinantArea),.000000003);
   if(k==11.||k==12.)perturb*=.63*inversesqrt(1.+dot(perturb,perturb)*360.);
   normal=normalize(normal-perturb);
 }`)
 .replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
 roughnessFactor=k==18.?.68:k==19.?.476:clamp(surfaceGloss(k,wear)+finishGloss,.032,1.);
 ${joinery?'roughnessFactor+=glossChange;':''}
 if(tableLinen)roughnessFactor=.48+finishGloss;
 if(hallPanel)roughnessFactor=hallGloss;
 if(columnBay>=0)roughnessFactor=.47;
 if(equipment)roughnessFactor=k==16.?.195:k==9.?.398:k==8.?.29:.344;
 if(exitFitting)roughnessFactor=.196;
 if(zone==9.){
    if(k==4.&&h<.065)roughnessFactor=.335;
    if(k==1.||k==2.)roughnessFactor=.365;
 }
 if(k==12.)roughnessFactor=clamp(.343+.47*wear,.25,.59);`)
 .replace('#include <lights_physical_fragment>',lustrePhysical)
 .replace('#include <opaque_fragment>',`outgoingLight*=dinnerContact;
 #ifdef HALL_SURFACE
 if(zone==1.&&k==11.&&abs(physical.y-floorY)<.061&&surfaceN.y>.8){
    outgoingLight=(oakRadiance(diffuseColor.rgb,totalDiffuse,totalSpecular)+totalEmissiveRadiance)*dinnerContact;
 }
 if(zone==1.&&k==17.&&q.y>.745&&q.y<.852){
    float flute=abs(dot(normal,normalize(vViewPosition)));
    outgoingLight*=mix(.53,.93,smoothstep(.015,.55,flute));
 }
 if(zone==1.&&k==3.&&!exitFitting&&(vvCut.z<0.||dot(q.xz,q.xz)>.92)&&q.y<1.){
    // Warm gilding on the sheltered face of the turned rail.
    outgoingLight*=vec3(1.19,1.095,.95);
    if(vvCut.z<0.)outgoingLight*=1.+.16*dealLook*smoothstep(.12,.86,q.y);
 }
 if(zone==1.&&k==6.){
   outgoingLight=outgoingLight*mix(vec3(1.),vec3(.74,.69,.47),evening)+vec3(.014,.016,.024)*evening;
 }
 if(zone==1.&&k==3.&&q.y<1.04&&(vvCut.z<0.||dot(q.xz,q.xz)>.89&&dot(q.xz,q.xz)<2.16)){
    // The curved gilded rails pick up a broad reflected window and
    // the frieze on the opposite wall, even outside the screen.
    vec3 ray=inverseTransformDirection(reflect(-normalize(vViewPosition),normal),viewMatrix);
    float facing=smoothstep(.12,.9,-ray.z);
    float rail=1.-smoothstep(.09,.53,abs(ray.y-.34));
    float catchLight=rail*(.42+.58*abs(ray.x));
    float base=mix(.31,1.,smoothstep(-.018,.34,q.y));
    outgoingLight+=vec3(1.,.68,.32)*base*contact*(
       catchLight*roomPower*(.122+.136*dealLook+.75*sunLevel)+
       vec3(1.03,1.09,1.25)*facing*sunLevel*averageOpening()*(.43+1.38*rail));
 }
 if(zone==1.&&k==5.&&vvCut.z>=0.){
   // Direct and bounced light already include the windows and warm floor.
   // A soft, diffuse return keeps the dye consistent on both sides of a
   // fold. Follow the actual fabric across the rim and the whole seat.
   float daylight=sunLevel*averageOpening();
   vec3 luma=vec3(.2126,.7152,.0722);
   vec3 dye=diffuseColor.rgb*vec3(1.,1.047,.68);
   float flux=dot(outgoingLight,luma)/max(.008,dot(dye,luma));
   float cream=smoothstep(.16,.50,min(diffuseColor.r,diffuseColor.g));
   outgoingLight=mix(outgoingLight,dye*flux,cream*(.49+.26*daylight));
   float fold=.25+.75*abs(dot(normalize(normal),normalize(vViewPosition)));
   float hem=smoothstep(-.03,.21,q.y);
   outgoingLight*=mix(.24,1.,hem);
   outgoingLight+=dye*fold*hem*(.145*daylight*cream+.088*dealLook*min(1.,flux));
   if(tableLinen){
     vec3 n=inverseTransformDirection(normal,viewMatrix);
     vec3 view=inverseTransformDirection(normalize(vViewPosition),viewMatrix);
     outgoingLight+=cottonSheen(n,view,physical,dye,daylight,roomPower)*hem*contact;
   }
 }
 #endif
 if(zone==9.&&q.z> -6.02){
    vec3 nEntry=inverseTransformDirection(normal,viewMatrix);
    if(k==6.&&abs(q.x)>1.3)outgoingLight*=vec3(.417,.476,.532);
    outgoingLight=liftRadiance(q,nEntry,normalize(cameraPosition-physical),k,diffuseColor.rgb,outgoingLight,roomPower,sunLevel,contact,vec3(0.));
    outgoingLight+=entryGlaze(q,nEntry,normalize(cameraPosition-physical),k,roomPower,sunLevel)*contact;
 }
 outgoingLight=lookingColour(outgoingLight,physical,inverseTransformDirection(normal,viewMatrix),k,zone);
 if(vvCut.x<90.){
   float edge =1.-smoothstep(.0,.046,abs(vvCut.x-(physical.y-floorY)));
   float glancing=clamp(1.-abs(dot(normalize(vViewPosition),normal)),0.,1.);
   // The same metal, fabric and flowers pass through an amber rim
   // light, resolving into their natural colour from near to far.
   float filament=pow(max(0.,1.-dealCue),1.22)*glancing*glancing;
   float contour=glancing*glancing*glancing;
   float tracing=1.-smoothstep(.13,.91,dealCue);
   outgoingLight=mix(outgoingLight,vec3(1.,.66,.29)*(.22+contour*2.85)+outgoingLight*.48,tracing*.86);
   outgoingLight+=vec3(1.,.58,.225)*(edge*(1.07+4.25*glancing)+vvCut.y*(.227+1.87*glancing*glancing)+filament*1.91);
 }
 if(zone==1.&&dealLook>0.&&k==11.&&abs(physical.y-floorY)<.061){
   // Soft window light over the measured oak, weighted by the actual
   // curtain openings. Let it recede as the tables light up.
   float along=physical.z-panePosition[0].z;
   float strip=physical.x-.34*along;
   float spread=.32+along*.045;
   float sun=0.;
   for(int j=0;j<paneCount;j++){
     float centre=panePosition[j].x;
     float width=paneFace[j].z;
     float r=abs(strip-centre);
     float light=1.-smoothstep(width-spread,width+spread,r);
     float lattice=1.-.16*exp(-19.*r*r);
     sun+=openings[j]*light*lattice;
   }
   float window=smoothstep(.53,2.01,along)*(1.-smoothstep(5.47,8.4,along));
   float key=(1.-dealCue)*(.52*roomPower+window*sun*1.36);
   // A cooler image of the window reaches across the warm cove spill.
   float lateral=exp(-.44*abs(physical.z+2.45));
   vec3 street=skyRadiance*.044+evening*vec3(.006,.012,.023);
   outgoingLight+=street*dealLook*lateral*sun*contact*(1.-.46*dealCue);
   outgoingLight+=dealLook*key*(vec3(.86,.65,.44)*diffuseColor.rgb+vec3(.019,.013,.007))*contact;
 }
 ${mirrorShoulder}
 #include <opaque_fragment>`)
 .replace('#include <metalnessmap_fragment>',`#include <metalnessmap_fragment>
 metalnessFactor=k==21.?.878:k==15.?.53:k==16.?.958:k==3.?.72:k==9.?.52:.012;
 if(vvCut.z<0.&&k==9.)metalnessFactor=.07; // enamel over steel
 if(exitFitting)metalnessFactor=.88;
 if(hallGilt>.5&&(k==3.||k==9.)){
   metalnessFactor=k==3.?.855:.77;
   roughnessFactor=k==3.?.25:.36;
 }`)
 .replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
 float roomPower=houseLevel();
 if(k==10.&&zone==1.){
 // Back-scattered afternoon light along the optical edge of the damask.
 float curtainDistance=min(abs(q.x+.025),min(abs(abs(q.x+.025)-4.89),abs(abs(q.x+.025)-9.01)));
 totalEmissiveRadiance+=diffuseColor.rgb*vec3(.29,.175,.085)*exp(-curtainDistance*.55)*(.02+.62*sunLevel*averageOpening()+.48*roomPower);
 }
 if(k==7.){
   float level=zone==1.&&h<2.?1.:emitterLevel(q,lampWall);
   float bulb=zone==1.?(h>3.?27.:61.):(zone==4.?7.5:4.1);
   if(zone==1.&&abs(h-4.25)<.07&&perimeter<.41)bulb=7.5;
   vec3 incandescent=mix(vec3(1.,.55,.255),vec3(1.,.93,.805),sqrt(level));
   if(hallGilt>.5){
     // A warm opal edge surrounds the brighter core. Change only the
     // envelope's radiance, leaving fixture lumens and dimmer levels intact.
     float face=abs(dot(normal,normalize(vViewPosition)));
     bulb=mix(3.15,9.5,face);
     incandescent=mix(vec3(1.,.275,.033),vec3(1.,.598,.182),face*sqrt(level));
   }
   if(zone==1.&&q.y>.845&&q.y<.88&&abs(length(q.xz)-.385)<.012){
     // Roll the pinpoint into the glowing envelope below. This also
     // catches the still flame when gentle motion has been switched off.
     incandescent*=mix(vec3(1.),vec3(1.09,.98,.78),dealLook);
     if(candleTime>=0.){
       float powerChange=wickMotion(candlePhase,wickIndex(q)).w;
       incandescent*=1.+powerChange*vec3(.87,1.05,1.26);
     }
   }
   totalEmissiveRadiance+=diffuseColor.rgb*incandescent*(bulb*level);
   diffuseColor.rgb*=mix(vec3(.72,.79,.93),vec3(1.),level);
 }
 if(k==17.){
   float cup=1.;
   if(candleTime>=0.&&zone==1.&&q.y>.765&&q.y<.845&&abs(length(q.xz)-.385)<.05){
     cup+=.72*wickMotion(candlePhase,wickIndex(q)).w;
   }
   float votive=zone==1.&&q.y>.765&&q.y<.845&&abs(length(q.xz)-.385)<.05?dealLook:0.;
   totalEmissiveRadiance+=mix(vec3(2.21,1.42,1.24),vec3(3.13,2.13,1.46),votive)*smoothstep(.693,.86,q.y)*cup;
 }
 if(k==15.&&probeReady<.5){
  vec3 shine=inverseTransformDirection(reflect(-normalize(vViewPosition),normal),viewMatrix);
  float glint=pow(clamp(-shine.z+.17*shine.x,0.,1.),17.);
  float sparkle=min(1.,.044+.37*sunLevel+.88*emitterLevel(q));
  totalEmissiveRadiance+=sparkle*glint*mix(vec3(1.25,1.38,1.57),vec3(.82,.5,.195),evening);
  float fres=1.-abs(dot(normal,normalize(vViewPosition)));
  totalEmissiveRadiance+=vec3(.295,.288,.277)*sparkle*(.49+1.51*pow(max(fres,0.),2.));
 }
 #ifndef SOLID_PACK
 if(k==6.)totalEmissiveRadiance+=diffuseColor.rgb*vec3(1.04,1.24,1.62)*(.45+1.42*smoothstep(.75,4.75,h));
 if(k==6.&&zone==3.)totalEmissiveRadiance=courtyard(q,normalize(cameraPosition-physical),evening,amber,moon);
 if(k==6.&&zone!=3.){
   float below=smoothstep(.8,1.1,h)*(1.-smoothstep(1.16,2.1,h));
   float spots=pow(max(.0,cos(3.1*(q.x+q.z)+.46)),24.);
   totalEmissiveRadiance+=evening*vec3(.69,.30,.079)*below*spots*.43;
 }
 if(k==6.&&zone!=3.)totalEmissiveRadiance=skyThroughGlass(totalEmissiveRadiance,q,isOrthographic?normalize(vec3(viewMatrix[0].z,viewMatrix[1].z,viewMatrix[2].z)):normalize(cameraPosition-physical));
 #endif
 if(k==5.&&zone==3.&&q.z>18.1){
   float width=abs(mod(-4.045-q.x+1.11,2.22)-1.11);
   float trans=(1.-smoothstep(.74,.89,width))*smoothstep(.78,1.13,h)*(1.-smoothstep(2.46,2.74,h));
   totalEmissiveRadiance+=diffuseColor.rgb*trans*(skyRadiance*.63+vec3(.85,.37,.13)*amber);
 }
 // The Hall cove is shielded by its landing wall.
 // The frieze ends at the arch. Neither the damask (10) nor its piping
 // (5) emits light. Both still receive indirect cove light and daylight.
 if(zone==1.&&physical.z<5.45&&perimeter<.35&&k!=5.&&k!=10.)totalEmissiveRadiance+=diffuseColor.rgb*vec3(2.32,1.57,1.38)*exp(-7.5*abs(h-4.38))*smoothstep(3.93,4.44,h)*emitterLevel(q);
 if(phase<.998){
 float spark=hash21(floor(vec2(q.x+q.z,q.y)*38.));
 float hot=1.-smoothstep(.0,.0022,age);
 float halo=exp(-118.*age);
 totalEmissiveRadiance+=vec3(1.,.655,.22)*(2.24*hot+halo*(.28+4.2*pow(spark,23.)));
 }
 `)
 .replace('#include <aomap_fragment>',`#include <aomap_fragment>
 reflectedLight.indirectDiffuse*=aoBounce(contact,diffuseColor.rgb);
 reflectedLight.indirectSpecular*=aoSpecular(contact,roughnessFactor,dot(normal,normalize(vViewPosition)));
 reflectedLight.directDiffuse*=.78+.22*contact;
 if(zone!=1.&&k!=6.&&k!=7.){
 // Separate soft interior bounce from directional shadows. Linear falloff
 // at a real distance from the room perimeter softens the open wall cut.
 vec3 wallNormal=inverseTransformDirection(normal,viewMatrix);
 float wall=max(0.,perimeter);
 float upNormal=clamp(wallNormal.y,0.,1.);
 float under=exp(-max(0.,heightLimit-h)*2.6);
 float skirting=exp(-h*5.2);

 float warm=exp(-abs(heightLimit*.79-h)*1.75)*exp(-wall*.95);
 float fall=1.-.27*skirting*(1.-upNormal)-.25*under;
 float radius2=dot(uvw,uvw);
 if(zone>=2.){
    vec3 localLight=windowLight*smoothstep(.13,.69,phase);
    if(k==6.)localLight*=0.;
    reflectedLight.directDiffuse*=.33;
    reflectedLight.directSpecular*=.83;
    reflectedLight.indirectDiffuse*=.78;
    reflectedLight.indirectDiffuse+=diffuseColor.rgb*localLight*(.41+.59*contact);
 }
 float diffuseWash=(.82+.24*exp(-radius2*1.65))*fall;
 reflectedLight.directDiffuse*=mix(.69,1.,smoothstep(.0,.67,wall))*diffuseWash;
 reflectedLight.indirectDiffuse*=diffuseWash;
 float bounce=exp(-max(0.,wall)*1.32)*(.095+.57*warm);

 reflectedLight.indirectDiffuse+=diffuseColor.rgb*vec3(1.,.795,.526)*contact*(bounce*fall+.035)*(.05+.45*sunLevel+.38*roomPower);
 if(zone==2.){
   float along=q.z-12.46;
   float windowDistance=abs(q.x-7.126);
   float offset=min(abs(along),abs(abs(along)-2.58));
   float sky=exp(-.33*windowDistance-.49*offset*offset);
   reflectedLight.indirectDiffuse+=vec3(.42,.6,.89)*sky*sunLevel*diffuseColor.rgb*contact;
 }
 }
 if((zone==5.||zone==6.)&&k==13.){
 // Keep the local occlusion beneath chair feet and use a broad sky source
 // for the carpet, instead of receiving the exposed dollhouse wall cut.
 reflectedLight.directDiffuse*=.085;
 reflectedLight.directSpecular*=.075;
 reflectedLight.indirectDiffuse+=diffuseColor.rgb*(.018+.07*roomPower+.115*sunLevel*averageOpening())*(.52+.48*contact);
 }
 #ifdef HALL_SURFACE
 if(zone==1.){
 // Window bounce and the warm cove wash respond to world position even
 // as furniture is rotated, moved or filmed from a different direction.
 float distZ=max(physical.z+5.295,0.);
 float nearBay=abs(physical.x);
 nearBay=min(nearBay,min(abs(nearBay-9.01),abs(nearBay-4.89)*1.68));
 float r=distZ+.75;
 float sky=exp(-.18*r-.42*nearBay*nearBay/(1.+.22*r));
 vec3 wn=inverseTransformDirection(normal,viewMatrix);
 float facesSky=clamp(dot(wn,normalize(vec3(-.12,1.8-physical.y,-r))),0.,1.);
 float day=sunLevel*(.09+.91*averageOpening());
 float roll=1.-.24*smoothstep(2.,10.,distZ)*day*indoors;
 reflectedLight.indirectDiffuse*=roll;
 reflectedLight.directDiffuse*=roll;
 if(physical.x< -10.04&&abs(physical.z)<1.05&&physical.y<1.08)
   reflectedLight.indirectDiffuse+=vec3(.015,.012,.011);
 vec3 light=sky*vec3(.46,.61,.87)*(.165+facesSky*1.04)*day;
 float wallIn=min(10.56-abs(physical.x),5.295-abs(physical.z));
 float cove=exp(-max(0.,wallIn)*1.25-abs(physical.y-4.72)*1.64)*(1.-smoothstep(5.32,5.54,physical.z));
 light+=vec3(1.,.76,.65)*cove*(.67-.14*evening)*emitterLevel(vec3(physical.x,4.25,physical.z));
 float warmth=exp(-abs(physical.y-6.52)*1.34);
 if(physical.y>4.1&&k!=6.&&hallGilt<.5){
   float neutral=evening*indoors*smoothstep(4.1,5.42,physical.y);
   vec3 bounce=mix(vec3(1.),vec3(1.03,1.08,1.89),neutral);
   reflectedLight.indirectDiffuse*=bounce;
   reflectedLight.directDiffuse*=bounce;
   light*=bounce;
 }
 light+=vec3(.54,.52,.62)*warmth*indoors*(1.-.24*evening)*(.37*sunLevel+.65*roomPower);
 // Warm falloff beneath the floating cornices. Cooler light on floor china.
 float corner=smoothstep(-.05,.38,wallIn)*smoothstep(.0,.19,physical.y);
 float lower=mix(.51,1.,smoothstep(.04,.96,physical.y));
 if(k!=11.&&k!=7.&&k!=6.)light*=mix(.68,1.,corner)*lower;
 reflectedLight.indirectDiffuse+=diffuseColor.rgb*light*contact;
 sunStripe=smoothstep(.15,.8,phase);
 if(vvCut.z>.5&&length(q.xz)<1.08&&q.y>.45&&q.y<1.32&&evening>.01&&k!=11.){
 float sector=mod(atan(q.x+.00001,q.z)-.39+.523599,1.047198)-.523599;
 vec3 delta=vec3(sin(sector)*length(q.xz),q.y-.847,cos(sector)*length(q.xz)-.385);
 if(vvCut.z<2.5){
   vec2 a=q.xz-wickPair.xy,b=q.xz-wickPair.zw;
   delta=vec3(dot(a,a)<dot(b,b)?a:b,q.y-.827);
 }
 // A little more spill on the cloth and petals, a softer pool at each
 // cup. Evaluate in table space so the bounce travels with the service.
 float bounce=mix(.0085,.0174,dealLook)*smoothstep(.45,.75,q.y)*(1.-smoothstep(1.17,1.32,q.y))/(mix(.0041,.012,dealLook)+dot(delta,delta));
 // Diffuse candlelight through the outer petals without bleaching
 // their shading. Only tables with actual votives enter this branch.
 if(k==18.||k==19.)bounce*=k==18.?.58:.32;
 // Fade the modulation before the bisector between adjacent votives.
 if(candleTime>=0.&&dot(delta,delta)<.09){
   float energy=wickMotion(candlePhase,wickIndex(q)).w;
   bounce*=1.+.86*energy*(1.-smoothstep(.013,.09,dot(delta,delta)));
 }
 reflectedLight.directDiffuse+=diffuseColor.rgb*evening*bounce*vec3(3.24,1.95,.86)*contact;
 }
 if(k==0.&&q.y>.85&&q.y<1.28&&length(q.xz)<.35){
 // Soft transmitted light across the thin petals.
 if(vvCut.z>.5)reflectedLight.indirectDiffuse+=diffuseColor.rgb*vec3(.34,.26,.128)*dealLook;
 reflectedLight.indirectDiffuse+=diffuseColor.rgb*vec3(.27,.236,.205)*(.58+.42*contact)*(.55*sunLevel+.58*roomPower+.03);
 }
 }
 #endif
 if(k==18.||k==19.){
    // Thin botanical tissue. Use only the illumination incident here.
    // The back lobe broadens towards the edge and is tinted by pigment.
    vec3 facing=inverseTransformDirection(normal,viewMatrix);
    float edge=1.-abs(dot(normal,normalize(vViewPosition)));
    float back=clamp(-dot(facing,solarDir),.0,1.);
    vec3 pigment=k==18.?vec3(1.,.69,.56):vec3(.63,.92,.32);
    vec3 tissue=diffuseColor.rgb*pigment*(.066+.14*edge+.16*back);
    reflectedLight.indirectDiffuse+=tissue*windowLight*contact;
    reflectedLight.directSpecular*=k==18.?.36:.7;
    reflectedLight.indirectSpecular*=k==18.?.33:.77;
 }
 if(zone==1.&&k!=6.)reflectedLight.directDiffuse+=diffuseColor.rgb*windowLight*sunStripe*(.37+.63*contact);
 float admit=averageOpening();
 float shut=(1.-admit)*sunLevel;
 reflectedLight.directDiffuse*=1.-shut*.79;
 reflectedLight.indirectDiffuse*=1.-shut*.40;
 reflectedLight.indirectSpecular*=1.-shut*.60;
 // Lamp terms are in the unseparated survey frame. Closed blinds only
 // attenuate the sky. Contact and varnish are applied after both sources.
 float adaptation=mix(1.,.22+.42*roomPower,evening);
 reflectedLight.indirectDiffuse*=adaptation;
 reflectedLight.indirectSpecular*=adaptation;
 reflectedLight.directDiffuse*=mix(1.,.26+.74*roomPower,evening);
 reflectedLight.directSpecular*=mix(1.,.33+.67*roomPower,evening);
 #ifndef LUMINOUS_PACK
 if(k!=6.&&k!=7.){
   vec3 highlights=vec3(0.);
   vec3 diffuseLamp=practicalLight(hasContact>.5?physical:vec3(physical.x,q.y,physical.z),inverseTransformDirection(normal,viewMatrix),normalize(cameraPosition-physical),roughnessFactor,highlights);
   float meter=zone==1.?.9:zone==2.?.8:zone==3.?.62:zone==5.||zone==6.?.50:zone==10.?.85:.65;
   float amount=meter*(1.-.42*sunLevel)*smoothstep(.3,.85,phase)*(.27+.73*contact);
   reflectedLight.indirectDiffuse+=diffuseColor.rgb*diffuseLamp*amount*(1.-.78*metalnessFactor);
   reflectedLight.directSpecular+=highlights*amount*mix(vec3(1.),diffuseColor.rgb*7.,metalnessFactor);
 }
 #endif
 reflectedLight.indirectDiffuse+=diffuseColor.rgb*(.13*glow);
 if(zone==1.&&indoors>0.&&k<11.&&k!=6.&&k!=7.){
  float distWall=min(10.56-abs(physical.x),5.295-abs(physical.z));
  float toCeiling=6.7-physical.y;
  float shade=1.-.38*exp(-max(distWall,0.)*2.7-max(toCeiling,0.)*2.2);
  shade*=1.-.27*exp(-max(distWall,0.)*3.6-max(physical.y,0.)*3.1);
  shade=mix(1.,shade,indoors);
  reflectedLight.indirectDiffuse*=shade;
  reflectedLight.directDiffuse*=shade;
 }
 // The shallow ramp, entrance mat and threshold receive contact. Fade
 // it out below the first possible caster to avoid self-shadowing.
 bool onPavement=abs(physical.y-floorY)<.018;
 float foyerWeight=1.;
 if(hasContact>.5&&zone==9.){
   float clearance=physical.y-floorY-foyerRise(physical.z);
   foyerWeight=1.-smoothstep(.015,.019,abs(clearance));
   onPavement=foyerWeight>0.;
 }
 if(hasContact>.5&&((k>=11.&&k<20.)||zone==4.||zone==9.)&&onPavement){
 vec2 planUV=.5+.5*(physical.xz-room.xy)/(room.zw+.35);
 // The lowest surface above each floor point is stored as three
 // height bands. Use a narrow contact core and a broad, lighter skirt.
 float density=float(textureSize(footprint,0).x)/max(1.,room.z+room.w+.7);
 float footprintPixel=max(length(dFdx(planUV)),length(dFdy(planUV)))*float(textureSize(footprint,0).x);
 float nearLod=log2(max(1.,max(.027*density,footprintPixel)));
 float inner=textureLod(footprint,planUV,nearLod).r;
 float body=textureLod(footprint,planUV,log2(.135*density)).g;
 float skirt=textureLod(footprint,planUV,log2(.59*density)).b;
 float occ=.92*inner+.55*body+.36*skirt;
 if(zone>2.){
   float cover=textureLod(footprint,planUV,log2(1.27*density)).b;
   occ+=.32*cover;
 }
 if(zone==1.)occ*=1.42;
 float transmittance=clamp(1.-occ,zone==1.?.066:.17,1.);
 #ifdef HALL_SURFACE
 if(zone==1.){
    // Gather the low part of each chair leg towards the window.
    // Parallax increases with height. A larger mip progressively
    // softens the penumbra away from the foot.
    vec2 toward=vec2(-.28,-1.)/(2.*room.zw+.7);
    float shade=textureLod(footprint,planUV+.03*toward,log2(.23*density)).g;
    if(sunLevel>.01){
       float trail=.38*textureLod(footprint,planUV+.028*toward,nearLod+.12).r;
       trail+=.31*textureLod(footprint,planUV+.056*toward,nearLod+.81).r;
       trail+=.20*textureLod(footprint,planUV+.091*toward,nearLod+1.33).r;
       trail+=.11*textureLod(footprint,planUV+.141*toward,nearLod+1.89).r;
       transmittance*=exp(-2.49*trail*sunLevel*averageOpening());
    }
    transmittance*=1.-.67*shade;
 }
 #endif
 transmittance=mix(1.,transmittance,foyerWeight);
 reflectedLight.indirectDiffuse*=transmittance;
 reflectedLight.directDiffuse*=mix(transmittance,1.,.06);
 reflectedLight.indirectSpecular*=transmittance;
 contact*=transmittance;
 }
 if(k==11.||k==12.||k==14.||(zone==9.&&h<.06)||(zone==4.&&h<.01)){
 float ao=enclosureStrength(wallSample,h);
 if(zone==1.&&k==11.){
   float wall=min(10.56-abs(physical.x),5.295-abs(physical.z));
   ao*=mix(.13,1.,smoothstep(-.04,1.58,wall));
   // Darken the unlit side of each bay without tinting direct sun.
   float edge=smoothstep(.09,1.75,wall);
   reflectedLight.indirectDiffuse*=mix(vec3(.59,.47,.42),vec3(1.),edge);
   reflectedLight.indirectSpecular*=.48+.52*edge;
 }
 reflectedLight.indirectDiffuse*=ao;
 reflectedLight.directDiffuse*=ao;
 bool varnished=hasMirror>.5&&abs(physical.y-floorY)<.061&&inverseTransformDirection(nonPerturbedNormal,viewMatrix).y>.8;
 if(varnished){
    vec3 coatN=inverseTransformDirection(normal,viewMatrix);
    float noV=clamp(dot(normal,normalize(vViewPosition)),.0,1.);
    // Keep the grain and contact from the survey. Tighten the same
    // anisotropic cone around the live, depth-tested image in the floor.
    float polish=zone==1.&&k==11.?dealLook:0.;
    float rough=clamp(roughnessFactor,.28,.53)*(1.-.22*polish);
    vec4 beamReturn=floorReturn(physical,coatN,boardAxis,rough,boardDx,boardDy);
    vec3 reflected=beamReturn.rgb;
    if(zone==1.&&k==11.){
       // The room probe has the same radiance bounds. Reject a broken
       // channel before the brightness shoulder can affect the others.
       reflected=clamp(mix(reflected,vec3(0.),isnan(reflected)),vec3(0.),vec3(64.));
    }
    if(probeReady>.5&&beamReturn.a<.998){
       vec3 ray=inverseTransformDirection(reflect(-normalize(vViewPosition),normal),viewMatrix);
       reflected+=roomRadiance(physical,ray,rough)*(1.-beamReturn.a);
    }
    vec3 F=lustreFresnel(vec3(.044),noV,rough);
    float sheen=(k==14.?.57:1.)*clamp(1.-.68*wear,.49,1.19);
    float peak=max(reflected.r,max(reflected.g,reflected.b));
    if(zone==1.){
       // Filter bright reflected practicals before they hit the varnish.
       reflected*=vec3(.99,1.,1.14)/(1.+mix(.68,.265,polish)*peak);
       reflectedLight.indirectDiffuse*=mix(vec3(1.),vec3(.91,.946,1.23),evening);
       vec3 oakTone=mix(vec3(1.),vec3(.905,.823,.745),polish);
       reflectedLight.indirectDiffuse*=oakTone;
       reflectedLight.directDiffuse*=oakTone;
    }else reflected*=1./(1.+.071*peak);
    float coat=clamp(.56*sheen+.19*noV+.18*polish,.16,.85+.08*polish);
    reflected*=1.+polish*(.26+.19*(1.-noV));
    reflectedLight.indirectSpecular=mix(reflectedLight.indirectSpecular,
       reflected*(F*1.12+.021)*vec3(1.,.951,.884)*contact*(zone==1.?1.21:1.),coat);
    reflectedLight.indirectDiffuse*=1.-coat*F.g*.37;
    #ifdef HALL_SURFACE
    if(zone==1.&&indoors>0.){
       // Integrate the reflection of each narrow frieze strip analytically.
       // Its 42 mm width vanishes in the rough planar map at grazing angles.
       // Intersect the mirror ray with the actual strip height. Blur its
       // footprint as a function of lobe width and distance to the wall.
       vec3 eye=cameraPosition-physical;
       // Carry the blue aperture down the oak at grazing angles. A
       // mirror ray hits the window wall only when looking into that bank.
       if(polish>.0&&eye.z>.04){
         float travel=(physical.z+5.295)/eye.z;
         float wallX=physical.x-travel*eye.x;
         float paneY=travel*eye.y;
         float pane=smoothstep(.12,1.4,paneY)*(1.-smoothstep(3.52,5.72,paneY));
         float bays=0.;
         for(int j=0;j<paneCount;j++){
           float cx=panePosition[j].x;
           float width=paneFace[j].z;
           float soft=.45+rough*.32*length(eye);
           bays+=openings[j]*(1.-smoothstep(width*.24,width+soft,abs(wallX-cx)));
         }
         vec3 sky=skyRadiance*.12+evening*vec3(.035,.073,.159);
         reflectedLight.indirectSpecular+=sky*polish*indoors*pane*bays*contact*(1.-.63*noV);
       }
       vec2 hit=physical.xz-eye.xz*(4.29/max(.07,eye.y));
       vec2 a=abs(hit);
       float sigma=clamp((.12+.93*rough*rough)*length(hit-physical.xz),.2,4.85);
       vec2 sep=(a-vec2(10.44,5.17))/sigma;
       vec2 ribbon=exp(-1.14*sep*sep);
       float edge=(1.-smoothstep(4.1,5.48,a.y))*smoothstep(1.22,2.68,a.y);
       float bay=1.-smoothstep(1.88,3.5,abs(a.x-4.91));
       float side=hit.y<0.?bay*lampLevel[5]:lampLevel[6]*(1.-smoothstep(9.8,10.8,a.x));
       float end=hit.x<0.?lampLevel[7]:lampLevel[8];
       float line=(ribbon.x*edge*end+ribbon.y*side);
       float vis=contact*smoothstep(.08,.41,beamReturn.a)*smoothstep(.014,.15,noV);
       reflectedLight.indirectSpecular+=vec3(1.,.66,.41)*indoors*line*vis*F.g*1.07/max(1.,sigma*.42);
    }
    #endif
 }
 }
 // Replace the studio contribution on glossy surfaces in a room. Direct
 // lights, diffuse bounce and their shadowing remain independent of this.
 if(probeReady>.5&&roughnessFactor<.54&&(k==1.||k==2.||k==3.||k==6.||k==8.||k==9.||k==15.||k==16.||k==20.||k==21.)){
    vec3 eye=normalize(vViewPosition);
    float nv=clamp(dot(normal,eye),.0,1.);
    vec3 dir=inverseTransformDirection(reflect(-eye,normal),viewMatrix);
    vec3 roomLight=roomRadiance(physical,dir,roughnessFactor);
    vec3 f0=mix(vec3(lustreDielectric(k)),diffuseColor.rgb,metalnessFactor);
    vec3 returnLight=roomLight*lustreFresnel(f0,nv,roughnessFactor);
    float mixWeight=(k==15.?.9:k==6.?.97:.82)*(1.-smoothstep(.39,.54,roughnessFactor));
    float limit=max(returnLight.r,max(returnLight.g,returnLight.b));
    returnLight*=aoSpecular(contact,roughnessFactor,nv)/(1.+.061*limit);
    reflectedLight.indirectSpecular=mix(reflectedLight.indirectSpecular,returnLight,mixWeight);
    if(k==6.)totalEmissiveRadiance*=1.-.54*lustreFresnel(f0,nv,roughnessFactor).g;
 }
 if(hallPanel){
   vec3 V=normalize(vViewPosition);
   vec3 N=inverseTransformDirection(normal,viewMatrix);
   vec3 eye=inverseTransformDirection(V,viewMatrix);
   // The room probe already includes bright windows. Keep their broad
   // contribution below the sharper reflections resolved by the varnish.
   float fieldView=(1.-smoothstep(.05,.26,abs(N.y)))*(1.-reliefZone(q));
   vec3 retention=mix(vec3(.52,.46,.40),vec3(.96),fieldView);
   reflectedLight.indirectSpecular*=mix(vec3(1.),retention,probeReady);
   reflectedLight.indirectSpecular+=varnishLight(q,N,eye,hallGloss,roomPower,contact);
   // Each mitred bevel is a flat facet. Normal derivatives cannot see
   // the opposing face just a few millimetres away. Limit the grazing
   // highlight once one pixel spans more than a full bevel. Measure on
   // the unperturbed plane so the veneer never drives this attenuation.
   vec3 face=abs(surfaceN);
   float bevel=1.-smoothstep(.96,.999,max(face.x,max(face.y,face.z)));
   float footprint=max(length(dpX),length(dpY));
   float grazing=1.-smoothstep(.055,.27,abs(dot(nonPerturbedNormal,V)));
   float unresolved=bevel*grazing*smoothstep(.008,.038,footprint);
   reflectedLight.indirectSpecular*=1.-.82*unresolved;
   reflectedLight.directSpecular*=1.-.82*unresolved;
 }
 ${seatFinish}
 ${exitLight('roomPower')}
 ${columnLight('roomPower')}
 ${musicLight('roomPower')}
 ${joinery?joineryLight:''}
 `)
 sectionShader(this,s)
 }
 return mat
}

// The measured stair is separately indexed. Light the same vertices and
// surface normals as the source, with shared depth, stone grain and skylight.
export function stoneFinish(group,d){
 for(const m of group.children){
   const mat=m.material,stone=mat.name==='Limestone'
   const opal=mat.name==='Opal glass'
   if(stone)mat.roughness=.52
   mat.customProgramCacheKey=()=>opal?'landing-opal':stone?'stair-stone-8':'stair-rails-8'
   mat.onBeforeCompile=s=>{
     Object.assign(s.uniforms,ambient,practicalUniforms("stairs",d),panes("stairs"),{skyView:{value:visibleSky("stairs")},openings:{value:new Float32Array(5).fill(1)},horizon:{value:new Float32Array(5).fill(1)},zone:{value:10},floorY:{value:-3.595}})
     s.vertexShader='varying vec3 q;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nq=position;')
     s.fragmentShader=(stone?'#define SURVEY_STONE\n':'')+code+indoorSun(s.fragmentShader.replace('#include <lights_fragment_begin>',T.ShaderChunk.lights_fragment_begin))
     .replace('#include <emissivemap_fragment>',opal?'#include <emissivemap_fragment>\n totalEmissiveRadiance=vec3(3.8,2.78,1.67)*emitterLevel(q);':'#include <emissivemap_fragment>')
     .replace('#include <color_fragment>',`#include <color_fragment>
     #ifdef SURVEY_STONE
       vec2 vein=q.xz+vec2(q.y*.411,q.y*.72);
       vec4 mineral=fibreSample(vein*vec2(.038,.061));
       vec4 fine=fibreSample(vein*.61);
       float variation=.78+.145*mineral.g+.24*fine.r;
       diffuseColor.rgb*=vec3(.94,.973,1.045)*variation;
       diffuseColor.rgb*=.89+.17*fibreSample(vein*.011+mineral.rb*.0014).g;
     #endif`)
     .replace('#include <lights_physical_fragment>',`#include <lights_physical_fragment>
       vec3 n=inverseTransformDirection(normal,viewMatrix);
       float ao=nearby(-vViewPosition,nonPerturbedNormal);
       vec3 light=lightStudy(q,n,ao);`)
     .replace('#include <aomap_fragment>',`#include <aomap_fragment>

       float soft=1.-.4*exp(-abs(q.z-11.65)*4.)-.27*exp(-abs(abs(q.x)-2.92)*5.);
       reflectedLight.indirectDiffuse+=diffuseColor.rgb*(.76*light+practicalLight(q,n));
       reflectedLight.indirectDiffuse*=aoBounce(ao,diffuseColor.rgb)*soft*.84;
       reflectedLight.directDiffuse*=ao*soft*.62;
       reflectedLight.indirectSpecular*=aoSpecular(ao,roughnessFactor,dot(normal,normalize(vViewPosition)));`)
   }
 }
}
// A single stationary softbox rig. The cached half floats are a lossless
// capture of the original PMREM target. The sun, sky and practicals remain
// live. If the rig below changes, regenerate the capture and its digest.
async function houseLight(gl){
 if(location.protocol!=='file:'&&window.DecompressionStream&&crypto.subtle){
  try{
    const r=await fetch(file('studio-light.json'))
    if(!r.ok||Number(r.headers.get('Content-Length'))>250000)throw Error('Missing light field')
    const raw=await r.json()
    if(typeof raw!=='string'||raw.length>250000)throw Error('Invalid light field')
    const source=Uint8Array.from(atob(raw),ch=>ch.charCodeAt(0))
    const reader=new Blob([source]).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
    const bytes=new Uint8Array(768*1024*8)
    let n=0
    try{
      while(true){
        const {value,done}=await reader.read()
        if(done)break
        bytes.set(value,n)
        n+=value.length
      }
    }finally{await reader.cancel().catch(()=>{})}
    const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
    if(n!==bytes.length||Array.from(hash,v=>v.toString(16).padStart(2,'0')).join('')!==
      '62b72ebd65fe2e4e6ba7c7464d07712ae981eca7ca09146247629823c6c4c9f6')throw Error('Damaged light field')
    const texture=new T.DataTexture(new Uint16Array(bytes.buffer),768,1024,T.RGBAFormat,T.HalfFloatType)
    texture.mapping=T.CubeUVReflectionMapping
    texture.colorSpace=T.LinearSRGBColorSpace
    texture.minFilter=texture.magFilter=T.LinearFilter
    texture.needsUpdate=true
    return texture
  }catch{console.warn('Rebuilding the studio light field')}
 }
 const dome=new T.Scene()
 dome.background=new T.Color(.26,.23,.215)
 for(const [x,y,z,w,h,intensity] of [[0,5,-7,4,6,4.5],[-6,2,2,1.8,6,3.2],[5,4,5,6,3,2.5],[0,8,0,9,9,1.65],[0,-6,0,20,20,.04]]){
 const p=new T.Mesh(new T.PlaneGeometry(w,h),new T.MeshBasicMaterial({color:new T.Color(1,.904,.784).multiplyScalar(intensity),side:T.DoubleSide}))
 p.position.set(x,y,z);p.lookAt(0,0,0);dome.add(p)
 }
 const pf=new T.PMREMGenerator(gl)
 const env=pf.fromScene(dome,0,.1,60,{size:256})
 pf.dispose()
 for(const panel of dome.children){panel.geometry.dispose();panel.material.dispose()}
 return env.texture
}
// Each sample shares a Three.js program with the corresponding live mesh.
// No survey geometry or image data is attached. Dispose a sample once the
// actual material holds a reference, or expire it after a change of plans.
export function roomPrograms(compile){
 const pending=new Map(),resident=new Set()
 const key=(material,instance)=>material.userData.coating+(instance?'/batch':'')
 function release(id,slot){
   if(pending.get(id)!==slot)return
   pending.delete(id)
   clearTimeout(slot.timer)
   const mesh=slot.mesh
   mesh.material.map?.dispose()
   mesh.material.dispose()
   mesh.geometry.dispose()
   mesh.dispose?.()
 }
 function retain(root){
   root.traverse(mesh=>{
     const material=mesh.material
     if(!mesh.isMesh||!material?.userData?.coating)return
     const id=key(material,mesh.isInstancedMesh)
     resident.add(id)
     const slot=pending.get(id)
     if(slot)slot.linked.then(()=>release(id,slot))
   })
 }
 function prime(room){
   const jobs=[]
   const sample=(cast,name='',instance=false)=>{
     const map=name?new T.Texture():null
     if(map)map.name=name
     const material=skin(room,map,undefined,false,cast,true)
     const id=key(material,instance)
     if(resident.has(id))return
     const existing=pending.get(id)
     if(existing){jobs.push(existing.linked);return}
     const g=new T.BufferGeometry()
     // Three derives its program key from the attribute layout, even
     // without drawing. In particular a missing normal means flat shading.
     for(const [name,size] of [['position',3],['normal',3],['color',3],['kind',1]]){
       g.setAttribute(name,new T.Float32BufferAttribute([],size))
     }
     if(map)g.setAttribute('uv',new T.Float32BufferAttribute([],2))
     const mesh=instance?new T.InstancedMesh(g,material,1):new T.Mesh(g,material)
     if(instance&&room.id==='grand-hall')mesh.instanceColor=new T.InstancedBufferAttribute(new Float32Array(3),3)
     const slot={mesh}
     pending.set(id,slot)
     // Defer submission until the click handler has returned. Contain
     // advisory failures so the real scene can still link on demand.
     slot.linked=Promise.resolve().then(()=>{
       if(pending.get(id)===slot)return compile(mesh)
     }).then(()=>{
       if(pending.get(id)===slot)slot.timer=setTimeout(()=>release(id,slot),90000)
     }).catch(error=>{
       release(id,slot)
       console.warn('Room shader preparation',error)
     })
     jobs.push(slot.linked)
   }
   sample(true)
   sample(true,'print')
   sample(false)
   if(['saloon','robert-adam','lady','deacon'].includes(room.id))sample(false,'print')
   if(room.id==='grand-hall'){
     sample(false,'windows-view.webp')
     sample(true,joineryMap)
     sample(false,'',true)
   }
   if(room.id==='grand-hall'||room.id==='saloon')sample(true,'',true)
   return Promise.all(jobs).then(()=>{})
 }
 function clear(){
   for(const [id,slot] of pending)release(id,slot)
   resident.clear()
 }
 return {prime,retain,clear}
}

export async function studio(canvas,scene,cam,onRenderer){
 // The canvas receives a single screen triangle. Geometry depth and
 // multisampling belong to the offscreen cameras, including the 4K still.
 const gl=new T.WebGLRenderer({canvas,alpha:true,depth:false,antialias:false,powerPreference:'high-performance',preserveDrawingBuffer:false})
 // ANGLE can fall back to a CPU on a machine with a discrete GPU.
 // Keep exports full-size and avoid redundant oversampling on that path.
 const context=gl.getContext(),debug=context.getExtension('WEBGL_debug_renderer_info')
 const software=!!debug&&/basic render driver|swiftshader|llvmpipe|softpipe|software rasterizer|warp rasterizer/i.test(context.getParameter(debug.UNMASKED_RENDERER_WEBGL))
 onRenderer?.(software)
 const film=lens(gl,software,compactGPU,dealLook,cue)
 let shadeMotion=!software&&!compactGPU
 function motionOcclusion(on){
   // Inside, let the governor reduce pixels instead of switching off the
   // contact shadows around the guest as soon as the camera moves.
   if((inside||film.nativeMotion)&&!on)return false
   const prior=shadeMotion
   shadeMotion=on&&!software&&!compactGPU
   return prior!==shadeMotion
 }
 const airLight=sunShafts(scene,ambient,software||compactGPU)
 const capture=probePass(gl,scene,compactGPU,software,ambient)
 const mirrors=lookingPass(gl,scene,compactGPU,software,ambient)
 const glazing=sashLens(gl,scene,compactGPU,software,ambient)
 const pendantShadow=pendantPass(gl,scene,software||compactGPU)
 const sunlight=solarPass(gl,scene,software||compactGPU)
 // The city and entrance do not sample the hall floor. Start decoding
 // the four detail tiles alongside room geometry on the first Hall visit.
 // The program retains these uniform objects even if linking wins the race.
 let floorReady
 function loadFloor(){
   if(!floorReady){
     floorReady=hallOak(T,file,gl.capabilities.maxTextureSize,!compactGPU).then(oak=>{
       ambient.oakPhoto.value=oak.photo
       ambient.oakDetail.value=oak.detail
       ambient.hasOak.value=1
     })
     // A superseded scene can exit before reaching Promise.all. Observe
     // early failure here, but return the original rejection to the caller.
     floorReady.catch(()=>{floorReady=undefined})
   }
   return floorReady
 }
 gl.transmissionResolutionScale=.72
 gl.shadowMap.enabled=true
 gl.shadowMap.type=T.PCFShadowMap
 gl.shadowMap.autoUpdate=false
 gl.shadowMap.needsUpdate=true
 gl.toneMapping=T.NeutralToneMapping
 gl.toneMappingExposure=1.08
 const sun=new T.DirectionalLight(0xffe6c3,2.54)
 sun.castShadow=true
 const size=!software&&gl.capabilities.maxTextureSize>=4096&&!compactGPU?4096:2048
 sun.shadow.mapSize.set(size,size)
 sun.shadow.radius=2.1;sun.shadow.intensity=.86
 sun.position.set(-22,28,-22)
 scene.add(sun,sun.target)
 const blue=new T.HemisphereLight(0xf3f6ff,0xe6b894,.97)
 scene.add(blue)
 const fill=new T.DirectionalLight(0xfff1dc,.62)
 fill.position.set(3,5,5);scene.add(fill)
 for(const l of [sun,fill,blue])l.layers.enable(2)
 const lamps=[[0,4.64,0],[-6.65,4.21,-2.68],[-6.65,4.21,2.68],[6.65,4.21,-2.68],[6.65,4.21,2.68]].map(p=>{
 const l=new T.PointLight(0xffd8a5,0,13,2);l.position.set(...p);l.layers.enable(2);scene.add(l);return l
 })
 let inside=false,dusk=0,air=null,extent
 function sky(s){
    air=s
    climate.value.fromArray(s.climate??[0,0,0,0])
    ambient.solarDir.value.fromArray(s.solarDir??s.direction)
    ambient.sourceDir.value.fromArray(s.direction)
    ambient.sunLevel.value=s.bright
    crystalSky.glassDay.value=s.bright
    ambient.amber.value=s.amber
    ambient.moon.value=s.moon
    ambient.beam.value.fromArray(s.beam)
    ambient.skyRadiance.value.set(.80,.94,1.23).multiplyScalar(s.bright)
      .lerp(new T.Vector3(.86,.41,.145),s.amber*.62)
      .addScaledVector(new T.Vector3(.044,.089,.22),s.moon)
    sunDir.set(s.direction[0],Math.max(.065,s.direction[1]),s.direction[2]).normalize()
    if(extent)fit(extent)
 }
 function look(hall,walk,mood,city=false,amount=Number(walk)){
 inside=walk;dusk=mood
 crystalSky.glassDusk.value=dusk
 ambient.evening.value=dusk;ambient.indoors.value=amount
 const lit=.59+.41*amount
 lamps.forEach((l,i)=>{
 l.color.set(0xffeddb).lerp(new T.Color(0xffce96),dusk)
 l.intensity=hall?lit*(i===0?12.4:7.8)*(1+dusk*.18)*practicalUniforms('grand-hall').lampLevel.value[i]:0
 })
 const day=air?.bright??1,gold=air?.amber??0,luna=air?.moon??0
 sun.color.set(0xffedd5).lerp(new T.Color(0xff9a4a),gold).lerp(new T.Color(0x9bc1ff),dusk)
 sun.intensity=(hall?1.23-.47*amount:1.68)*(day+.27*gold+.11*luna)*(1-.87*climate.value.x)
 blue.color.set(0xf2f6ff).lerp(new T.Color(0xb9cfff),dusk)
 blue.intensity=(hall?.705-.25*amount:.94)*(.20+.80*day)
 fill.color.set(0xfff1dc).lerp(new T.Color(0xffbc81),Math.max(gold,dusk))
 fill.intensity=(.5-.38*amount)*(.77+.23*day)
 scene.environmentIntensity=(.354-.141*amount)*(.23+.77*day)

 if(city&&air){
   // Use the directional beam supplied by Glasgow's solar model. At
   // civil twilight sky fill can remain while the beam has already set.
   const cloud=climate.value.x
   const [r,g,b]=air.beam
   sun.color.setRGB(r,g,b)
   // Allow the eye to settle for a sun-facing elevation. The cosine
   // of incidence matters more than altitude on the vertical ashlar.
   const keyOnStone=Math.max(0,-air.solarDir[2])*r
   const adaptation=1/(1+.45*keyOnStone*keyOnStone)
   sun.intensity=2.18*adaptation
   // A cool open hemisphere and a warm pavement return. Lift indirect
   // exposure on overcast days. Air occlusion is applied per surface.
   blue.color.setRGB(.78+.125*cloud,.89+.065*cloud,1)
   blue.groundColor.setRGB(.779,.65,.492)
   blue.intensity=.135+.185*luna+day*(1.12+.68*cloud)*adaptation
   // The second directional slot represents light returned by lit
   // opposite walls. No fixed artificial key shining through the night.
   fill.position.set(-air.solarDir[0],.58,-air.solarDir[2])
   fill.color.setRGB(1.,.794-.145*gold,.561-.175*gold)
   fill.intensity=.62*r
   scene.environmentIntensity=.054+.32*day*adaptation+.083*luna
 }else{
   fill.position.set(3,5,5)
   blue.groundColor.set(0xe6b894)
 }
 }
 scene.environment=await houseLight(gl)
 scene.environmentIntensity=.38
 const mrt=film.floating&&!software&&!compactGPU
 const depthOptions={minFilter:T.NearestFilter,magFilter:T.NearestFilter}
 const depth=new T.WebGLRenderTarget(1,1,{...depthOptions,count:mrt?2:1})
 const cast=depthSurface(mrt)
 // A scaled walk needs packed depth, without the still reflection data.
 // Keep native targets intact across starts, stops and camera refinement.
 const walkDepth=new T.WebGLRenderTarget(1,1,depthOptions)
 const walkCast=mrt?depthSurface(false):cast
 let holdingWalk=false,trimTimer=0
 function cancelTrim(){
   if(trimTimer)clearTimeout(trimTimer)
   trimTimer=0
 }
 function releaseWalkDepth(){
   cancelTrim()
   holdingWalk=false
   if(ambient.viewDepth.value===walkDepth.texture)ambient.viewDepth.value=null
   walkDepth.setSize(1,1)
 }
 function releaseMotion(){
   releaseWalkDepth()
   film.releaseMotion()
 }
 function releaseIdle(){
   releaseWalkDepth()
   ambient.viewDepth.value=null
   depth.dispose()
   film.releaseIdle()
 }
 // No timers during a reduced walk. Allow adjacent gestures to reuse the
 // buffers, then retire multisample storage and any finished still history.
 function retainForGesture(scaled,sample){
   if(scaled||sample===1)cancelTrim()
   if(scaled)holdingWalk=true
   else if((holdingWalk||sample)&&!trimTimer)trimTimer=setTimeout(releaseMotion,4000)
 }
 ambient.viewDepth.value=depth.texture;ambient.grain.value=mill(T,compactGPU)
 const current=new T.Vector3(),sunDir=new T.Vector3(-.56,.86,-1).normalize()
 function fit(points){
 extent=points
 const box=new T.Box3().setFromPoints(points)
 box.getCenter(current);sun.position.copy(current).addScaledVector(sunDir,85)
 sun.target.position.copy(current)
 const c=sun.shadow.camera
 c.position.copy(sun.position);c.lookAt(current);c.updateMatrixWorld()
 const ls=new T.Box3().setFromPoints(points.map(v=>v.clone().applyMatrix4(c.matrixWorldInverse)))
 const range=Math.max(ls.max.x-ls.min.x,ls.max.y-ls.min.y)+1.75
 Object.assign(c,{left:(ls.max.x+ls.min.x-range)/2,right:(ls.max.x+ls.min.x+range)/2,
 top:(ls.max.y+ls.min.y+range)/2,bottom:(ls.max.y+ls.min.y-range)/2,
 near:Math.max(.5,-ls.max.z-4),far:-ls.min.z+4})
 const texel=range/size
 // Keep the directional grid anchored as the orbital camera moves.
 const x=.5*(c.left+c.right),y=.5*(c.top+c.bottom)
 const dx=Math.round(x/texel)*texel-x,dy=Math.round(y/texel)*texel-y
 c.left+=dx;c.right+=dx;c.top+=dy;c.bottom+=dy
 sun.shadow.radius=range>38?1.75:2.45
 sun.shadow.normalBias=Math.min(.018,texel*.53);sun.shadow.bias=-.23*texel/(c.far-c.near)
 c.updateProjectionMatrix()
 gl.shadowMap.needsUpdate=true
 }
 const varnish=floorLens(gl,scene,ambient,compactGPU,software)
 // A plan view taken from underneath catches the underside of each piece, at its
 // real distance from the floor. Filter three falloffs at distinct physical radii.
 const footprintSize=software||compactGPU?1024:2048
 const mark=new T.WebGLRenderTarget(footprintSize,footprintSize,{minFilter:T.LinearMipmapLinearFilter,generateMipmaps:true})
 const contactCam=new T.OrthographicCamera(-1,1,1,-1,1.012,5)
 contactCam.up.set(0,0,1)
 const heightMat=new T.ShaderMaterial({side:T.DoubleSide,uniforms:{onRamp:{value:false}},vertexShader:`
 varying float height,planZ;
 
 #include <skinning_pars_vertex>
 void main(){
 #include <skinbase_vertex>
 #include <begin_vertex>
 #include <skinning_vertex>
 vec4 vert=vec4(transformed,1.);
 #ifdef USE_INSTANCING
 vert=instanceMatrix*vert;
 #endif
 planZ=(modelMatrix*vert).z;
 vec4 eye=modelViewMatrix*vert;height=-eye.z-1.;gl_Position=projectionMatrix*eye;
 #ifdef USE_SKINNING
 gl_Position=vec4(2.,2.,2.,1.);
 #endif
 }
 `,fragmentShader:`
 varying float height,planZ;
 uniform bool onRamp;
 ${foyerRiseGLSL}
 void main(){
   float gap=height;
   if(onRamp){
     gap-=foyerRise(planZ);
     // The top of the mat is at 16.5 mm above the nominal floor.
     if(gap<.020)discard;
   }
   gl_FragColor=vec4(exp(-gap*vec3(11.5,2.95,1.22)),1.);}
 `})
 const scratch=new T.WebGLRenderTarget(1,1)
 const ghostCam=new T.OrthographicCamera(-1,1,1,-1,.5,1)
 ghostCam.layers.enable(3);ghostCam.position.set(0,-1000,0)
 function updateShadows(d,directional){
 const previous=gl.getRenderTarget(),face=gl.getActiveCubeFace(),mip=gl.getActiveMipmapLevel(),override=scene.overrideMaterial
 try{
 if(directional){
 gl.shadowMap.needsUpdate=true
 // Cut walls still intercept sunlight, but the footprint of a hidden
 // fireplace or cupboard must no longer darken the exposed floor.
 gl.setRenderTarget(scratch);gl.render(scene,ghostCam)
 }
 if(d){
 const hw=.35+d.w*.5,hl=.35+d.l*.5
 Object.assign(contactCam,{left:-hw,right:hw,top:hl,bottom:-hl})
 contactCam.position.set(d.x,d.floor-1,d.z)
 contactCam.lookAt(d.x,d.floor,d.z);contactCam.updateProjectionMatrix()
 heightMat.uniforms.onRamp.value=d.id==='foyer'
 scene.overrideMaterial=heightMat
 gl.setRenderTarget(mark);gl.render(scene,contactCam)
 }
 }finally{
   scene.overrideMaterial=override
   gl.setRenderTarget(previous,face,mip)
 }
 }
 // One transform snapshot for the entire render graph. Auxiliary cameras
 // are separate roots. Their layer masks and the light probes can change
 // visibility within a frame without changing object transforms.
 function draw(changed,city,moving,d,plane,focusLens=false,sample=0,rooms=null,phase=null,cut=false,scaleLens=false,entrance=false,dissolve=null,cameraOnly=false){
 // The lighter profile still needs contact shadows beneath each table.
 // Skip just the reflection and light passes that it cannot sample.
 const detail=d?.overview?null:d
 const automatic=scene.matrixWorldAutoUpdate
 if(automatic)scene.updateMatrixWorld()
 scene.matrixWorldAutoUpdate=false
 try{
 unbindSash()
 phase?.('Shadows')
 ambient.onAO.value=0
 ambient.hasMirror.value=0
 ambient.varnish.value=null
 ambient.hasContact.value=0;ambient.footprint.value=null
 const directional=!!(changed||gl.shadowMap.needsUpdate)
 // The sun camera sees layers 0 AND 3. A cutaway changes the contact
 // print and portal caches, but keeps exactly the same sun casters.
 if(directional||cut&&d)updateShadows(d,directional)
 ambient.aoPhase.value=sample
 pendantShadow(detail)
 const preview=moving&&!cameraOnly
 sunlight(detail,cam,ambient.sourceDir.value,inside,preview)
 if(d){ambient.hasContact.value=1;ambient.footprint.value=mark.texture}
 lookingUniforms.lookingActive.value=0
 lookingUniforms.lookingTexture.value=null
 phase?.('Reflections')
 // A walk can start before a changed room has had a still frame.
 // Acquire its cached light as soon as the room itself is steady.
 capture(detail,preview)
 mirrors(detail,cam,preview,sample)
 const proxies=preview&&!focusLens?rooms:null
 const reflected=detail?.id==='grand-hall'?rooms:proxies
 const drawReflection=(mirror,height)=>withReflectionDetail(proxies,mirror,height,()=>
   withBanquet(reflected,mirror,()=>gl.render(scene,mirror),true,2))
 varnish(cam,detail,detail?plane:undefined,drawReflection)
 glazing(detail,cam,sample,drawReflection)
 const dynamic=moving&&(!focusLens||scaleLens)
 if(dynamic)ambient.targetSize.value.set(film.motion.width,film.motion.height)
 else gl.getDrawingBufferSize(ambient.targetSize.value)
 const shafts=airLight.update(cam,inside?d:null,dynamic)
 return withBanquet(rooms,cam,()=>{
 // Horizon samples use integer pixel coordinates. Depth must track
 // the current colour grid, including when the walk budget changes.
 const scaled=dynamic&&(film.motion.width!==depth.width||film.motion.height!==depth.height)
 retainForGesture(scaled,sample)
 const occlude=inside||!dynamic||film.nativeMotion||(shadeMotion&&!scaled)
 const field=scaled?walkDepth:depth
 if(!city&&!entrance&&(occlude||focusLens||shafts)){
 phase?.('Depth')
 if(scaled)field.setSize(film.motion.width,film.motion.height)
 ambient.viewDepth.value=field.texture
 ambient.inverseProjection.value.copy(cam.projectionMatrixInverse)
 const previous=scene.overrideMaterial,background=scene.background
 const prior=gl.getRenderTarget(),clear=gl.getClearColor(new T.Color()),alpha=gl.getClearAlpha()
 try{
   scene.background=null;scene.overrideMaterial=scaled?walkCast:cast
   gl.setRenderTarget(field)
   gl.setClearColor(0xffffff,1);gl.render(scene,cam)
 }finally{
   gl.setClearColor(clear,alpha);gl.setRenderTarget(prior)
   scene.overrideMaterial=previous;scene.background=background
 }
 ambient.onAO.value=Number(occlude)
 }
 phase?.(city?'City & film':'Colour & film')
 // Transparent decals must not enter the depth field as solid rectangles.
 const cameraMask=cam.layers.mask
 cam.layers.enable(4)
 try{
   // The full-size Hall colour and normal attachments remain aligned on
   // manual moves. A reduced frame or a room exchange has no such guide.
   const hall=d?.id==='grand-hall'
   const trace=detail&&mrt&&!city&&!entrance&&!scaled&&detail.stage.value>=.998&&
     (!dynamic||hall&&film.nativeMotion&&occlude&&dissolve===null)
   return film.render(scene,cam,ambient.indoors.value,dusk,inside&&(!dynamic||focusLens)?field.texture:null,sample,dynamic,focusLens,
      trace?depth:null,hall,city,dissolve)
 }finally{cam.layers.mask=cameraMask}
 },true)
 }finally{unbindSash();scene.matrixWorldAutoUpdate=automatic}
 }
 let viewWidth=0,viewHeight=0,density=1
 function resize(w,h,one=false,presenting=false){
 const budget=software?2073600:compactGPU?2550000:8294400
 // Two samples per CSS axis put a 1080p presentation on the UHD grid.
 // Keep the mobile and software ceilings, and never exceed the 4K budget.
 const densityFloor=presenting&&!compactGPU?2:1.5
 const ratio=one?1:Math.min(software?1:Math.max(devicePixelRatio,densityFloor),2.5,Math.sqrt(budget/(w*h)),gl.capabilities.maxTextureSize/Math.max(w,h))
 if(one)releaseMotion()
 if(w===viewWidth&&h===viewHeight&&ratio===density)return
 // setPixelRatio also resizes the old canvas. On leaving a UHD shot at
 // DPR 2 that intermediate buffer alone would be 7680 × 4320.
 if(ratio===density)gl.setSize(w,h,false)
 else gl.setDrawingBufferSize(w,h,ratio)
 viewWidth=w;viewHeight=h;density=ratio
 releaseWalkDepth()
 const sz=gl.getDrawingBufferSize(ambient.targetSize.value);film.resize(sz.x,sz.y);depth.setSize(sz.x,sz.y)
 }
 // Compile each requested root at most once per context. All lit passes
 // write linear colour offscreen, including the instanced variant. Let
 // WebGLRenderer deduplicate programs by lights, defines and material.
 let warmed=new WeakMap()
 const programs=roomPrograms(mesh=>prepare(mesh,true))
 // Material objects stay with their meshes through wall fades, instancing
 // and body/cloth swaps. Invalidate Three's binding only on mode changes.
 function finishRoom(room,overview){
   if(room.overview===overview)return false
   room.overview=room.root.userData.overview=overview
   let changed=false
   room.root.traverse(mesh=>{
     const m=mesh.material
     if(!m?.userData?.coating||m.userData.overview===overview)return
     m.userData.overview=overview
     m.needsUpdate=true
     changed=true
   })
   if(changed)warmed.delete(room.root)
   return changed
 }
 function primeRoom(room){
   if(software||compactGPU||!gl.compileAsync||context.isContextLost()||
      !gl.extensions.has('KHR_parallel_shader_compile'))return Promise.resolve()
   return programs.prime(room)
 }
 canvas.addEventListener('webglcontextrestored',()=>{warmed=new WeakMap();programs.clear()})
 // Image requests are already complete here. Use idle frames during the
 // first room's shader link to upload one photograph at a time. The renderer
 // reuses these same textures and owns any left when linking finishes.
 function prepareOpeningMaps(root,job){
   if(software||compactGPU||!gl.initTexture||gl.info?.render?.frame!==0||root.userData.overview||
      !gl.extensions.has('KHR_parallel_shader_compile'))return
   const maps=new Set()
   root.traverse(({material})=>{
     const map=material?.map
     if(!map?.image?.naturalWidth||!material.userData?.coating)return
     maps.add(map)
     if(map.name==='windows-view.webp'&&sashLining.value)maps.add(sashLining.value)
   })
   if(!maps.size)return
   const remaining=maps.values()
   let frame=requestAnimationFrame(upload)
   function stop(){cancelAnimationFrame(frame)}
   job.then(stop,stop)
   function upload(){
     if(warmed.get(root)!==job||context.isContextLost()||gl.info.render.frame!==0)return
     const map=remaining.next().value
     if(!map)return
     try{gl.initTexture(map)}
     catch(error){console.warn('Opening texture preparation',error);return}
     frame=requestAnimationFrame(upload)
   }
 }
 function prepare(root,sample=false){
   if(!gl.compileAsync)return
   if(!root)return film.warm()
   if(warmed.has(root))return warmed.get(root)
   const target=gl.getRenderTarget(),face=gl.getActiveCubeFace(),mip=gl.getActiveMipmapLevel()
   const cache=warmed
   try{
     gl.setRenderTarget(scratch)
     const job=gl.compileAsync(root,cam,scene).then(()=>{
       if(!sample&&cache===warmed&&!root.userData.overview)programs.retain(root)
     },error=>{cache.delete(root);throw error})
     cache.set(root,job)
     if(!sample)prepareOpeningMaps(root,job)
     return job
   }finally{gl.setRenderTarget(target,face,mip)}
 }
 // Match the film's neutral last exposure. Its foyer already carries
 // surveyed contact shading. A second screen-space depth pass darkens
 // flat timber and creates an exposure step at the moment of handover.
 function drawEntrance(changed){
   return draw(changed,false,false,null,undefined,false,0,null,null,false,false,true)
 }
 const {viewDepth,inverseProjection,onAO,targetSize}=ambient
 return {contactDepth:{viewDepth,inverseProjection,onAO,targetSize},prepare,primeRoom,finishRoom,loadFloor,sky,fit,draw,drawEntrance,resize,releaseMotion,releaseIdle,gl,sun,look,software,compactGPU,motionOcclusion,setNativeMotion:film.setNativeMotion,budget:film.budget,setBudget:film.setBudget,refine:film.floating&&!software}
}
