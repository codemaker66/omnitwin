// Atmospheric depth for the survey maquette. These colours are linear HDR.
// The presentation board has its own studio backdrop. Only the exterior
// approximates an outdoor sky. Neither is used for interior irradiance.
import {file} from './atelier.js'
import {readBytePlane} from './vendor/plane-image.js'
import {surfaceWeather} from './weatherSurface.js'
import * as T from './vendor/three.module.js'
import {cloudShadowGLSL} from './cloudShadow.js'

const airGLSL=cloudShadowGLSL+`
uniform vec4 airTime; // direct sun, golden hour, night, moonlight
uniform vec3 airDir,airSolar;
uniform vec4 airWeather;
uniform float breeze;
float airHash(vec2 q){
 vec3 p=fract(q.xyx*vec3(.1031,.11369,.13787));
 p+=dot(p,p.yzx+19.19);
 return fract((p.x+p.y)*p.z);
}
float cloudNoise(vec2 p){
 vec2 i=floor(p), f=fract(p);
 f=f*f*(3.-2.*f);
 return mix(mix(airHash(i),airHash(i+vec2(1,0)),f.x),
            mix(airHash(i+vec2(0,1)),airHash(i+vec2(1,1)),f.x),f.y);
}
vec3 airColour(vec3 d){
 float cloud=airWeather.x, fog=airWeather.w;
 float rim=pow(max(dot(d,airDir),0.),5.);
 float gold=airTime.y*(1.-.72*cloud);
 vec3 tint=mix(vec3(.54,.725,.955),vec3(.48,.565,.656),cloud);
 tint=mix(tint,vec3(.82,.406,.169),gold*.85);
 tint=mix(tint,vec3(.029,.052,.098)+vec3(.035,.058,.086)*airTime.w,airTime.z);
 tint+=rim*(1.-cloud)*mix(vec3(.26,.182,.12),vec3(.89,.376,.073),gold)*(1.-airTime.z);
 return tint*(1.-.19*fog);
}
vec3 skyRay(vec3 d){
 vec3 colour=airColour(d);
 float h=max(0.,d.y), night=airTime.z;
 if(h<=0.)return colour*(1.-.29*min(1.,-d.y*1.6));
 float mu=max(0.,dot(d,airDir)), clouds=airWeather.x;
 vec3 zenith=mix(vec3(.043,.191,.50),vec3(.047,.101,.204),airTime.y);
 zenith=mix(zenith,vec3(.01,.019,.048),night);
 vec3 sky=mix(colour,zenith,(1.-exp(-h*6.5))*(1.-.81*clouds));
 float day=1.-night;
 sky+=mix(vec3(.97,.792,.458),vec3(.088,.148,.248),night)*
   (day+airTime.w)*(.66*pow(mu,64.)+4.7*pow(mu,1700.));
 // Project the same advecting cloud column used by the sunlit geometry.
 vec2 p=deckRay(d,breeze);
 float broad=deckNoise(p);
 float mass=deckColumn(p,breeze);
 float veil=smoothstep(.73-.82*clouds,1.13-.82*clouds,mass)*smoothstep(0.,.14,clouds);
 vec3 lit=colour*(.87+.53*broad+.25*mu-.53*clouds);
 // Shallow cloud strips catch the last colour long after the ground
 // has entered shade. The streaks are continuous on the whole sky dome.
 vec2 cirrus=d.xz/(.052+h)*vec2(1.06,.57);
 float layers=cloudNoise(cirrus)+.43*cloudNoise(3.1*cirrus)+.185*cloudNoise(8.3*cirrus);
 float streak=smoothstep(.46,1.32,layers)*smoothstep(.001,.024,h)*exp(-3.86*h);
 vec3 eveningSky=vec3(.92,.428,.16);
 float duskBand=4.*night*(1.-night);
 sky+=eveningSky*pow(1.-clamp(h*2.,.0,1.),4.)*(1.-clouds)*duskBand*.38;
 sky=mix(sky,sky*vec3(1.18,1.07,.986)+vec3(.108,.059,.032)*duskBand,
         streak*(.38+airTime.y*.61)*(1.-clouds));
 float strands=smoothstep(.73,1.34,layers+.21*cloudNoise(cirrus*vec2(4.,19.)));
 vec3 silver=mix(vec3(1.12,1.045,.945),vec3(1.43,.663,.271),airTime.y);
 sky=mix(sky,silver,.54*strands*smoothstep(.001,.064,h)*exp(-h*2.28)*(1.-clouds)*day);
 return mix(sky,lit,veil*smoothstep(0.,.09,h));
}
`

const vertexShader=`
varying vec2 board;
varying vec3 rayDir;
void main(){
 board=position.xy*.5+.5;
 vec2 u=(position.xy+vec2(projectionMatrix[2].x,projectionMatrix[2].y))/
    vec2(projectionMatrix[0].x,projectionMatrix[1].y);
 rayDir=vec3(u,-1.)*mat3(viewMatrix);
 gl_Position=vec4(position.xy,1.,1.);
}`
const fragmentShader=airGLSL+`
varying vec2 board;
varying vec3 rayDir;
uniform float citySky,titleTime;
void main(){
 vec3 colour;
 if(citySky>.5){
   colour=skyRay(normalize(rayDir));
   if(titleTime>0.)colour=mix(vec3(.012,.028,.06),colour,smoothstep(4.62,6.27,titleTime));
 }
 else{
   // An oval pool of light behind the floor plates. Fixed in screen
   // space so the background never orbits the reader.
   vec2 p=(board-vec2(.437,.71))*vec2(1.1,.94);
   float glow=exp(-5.2*dot(p,p));
   float amber=airTime.y*(1.-.72*airWeather.x);
   vec3 sage=mix(vec3(.014,.032,.029),vec3(.043,.027,.019),amber);
   vec3 lamp=mix(vec3(.081,.116,.096),vec3(.155,.084,.035),amber);
   vec3 velvet=mix(sage,lamp,glow)+vec3(.009,.018,.014)*board.y;
   colour=mix(velvet,mix(vec3(.01,.017,.026),vec3(.03,.054,.081),glow),airTime.z);
   colour=mix(colour,colour.bgr,airWeather.x*.24);
 }
 float dither=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
 gl_FragColor=vec4(max(vec3(0.),colour+sqrt(colour)*.005*dither),1.);
}`

// 96 horizon directions per 0.5 x 0.5 x 1.5 m sample. The red channel is
// projected sky loss, GB its lateral moments, alpha the near field (4 m).
// Keep survey coordinates independent of the orbit camera and render size.
export async function skyVolume(bytes){
 const plane=await readBytePlane(bytes,256*256*24*4)
 const texture=new T.Data3DTexture(plane,256,256,24)
 texture.minFilter=texture.magFilter=T.LinearFilter
 texture.needsUpdate=true
 return texture
}

const canyonLight=`
 vec3 urbanN=normalize(normal*mat3(viewMatrix));
 vec3 cell=airPoint+urbanN*.46;
 float insideField=(1.-smoothstep(49.,63.,max(abs(cell.x),abs(cell.z))))*townLight;
 if(insideField>0.){
   vec4 probe=texture(urbanSky,vec3(cell.xz/128.+.5,(cell.y+6.25)/36.));
   vec2 slope=(probe.gb-.5)*(2./3.);
   float back=1.57*dot(urbanN.xz,slope);
   float upward=smoothstep(.07,.93,urbanN.y);
   float occlusion=clamp(mix(sqrt(probe.r),probe.r,upward)+back,0.,1.);
   float contact=clamp(probe.a+back*.63,0.,1.);
   // A lowered neighbour reveals surfaces buried in the closed model.
   // Treat those as sheltered, but don't seal them in black.
   occlusion=occlusion*(1.-.28*occlusion);
   contact=contact*(1.-.38*contact);
   float strength=insideField*(1.-.52*airTime.z)*(titleTime<=0.?1.:smoothstep(4.3,6.25,titleTime));
   float skyOcclusion=clamp(.71*occlusion+.26*contact,.0,.87)*strength;
   float sunlight=airTime.x*(1.-.90*airWeather.x);
   vec3 skySide=mix(vec3(.932,.989,1.068),vec3(.99,1.009,1.034),airWeather.x);
   // On the facing side of a shadowed street the upper, sunlit sandstone
   // returns warm light. Only the indirect term absorbs this tint.
   float litBank=clamp(.52-1.87*dot(slope,airSolar.xz),.03,.97);
   // The occluded part of the sky is replaced by a low-frequency
   // sandstone bounce. Restrict the warmest return to sheltered stone
   // facing a sunlit bank. Keep upward roof planes under the sky key.
   float facingBank=.5-.5*dot(urbanN.xz,airSolar.xz);
   float bankLight=litBank*(.49+.71*facingBank)*(1.-.71*upward);
   vec3 returnLight=vec3(.55,.308,.129)*bankLight*sunlight;
   reflectedLight.indirectDiffuse*=mix(vec3(1.),skySide,strength)
      *(1.-skyOcclusion)+returnLight*occlusion*strength;
   reflectedLight.indirectSpecular*=1.-.82*skyOcclusion;
 }
`

const streetGLSL=airGLSL+`
varying vec3 airPoint;
float cityRim(vec3 p){
 return smoothstep(348.,497.,length(p.xz-vec2(0.,5.)));
}
float extinction(vec3 p,vec3 d){
 // Integrate exp(-height/H) from the target to the camera. Removing
 // the common long lens distance keeps near detail clear in the viewer.
 float x=length(cameraPosition-p);
 float dy=(cameraPosition.y-p.y)/22.;
 float column=abs(dy)<.001?1.:(1.-exp(-dy))/dy;
 float mass=exp(-max(0.,p.y+3.79)/22.)*column;
 float density=.00117+.021*airWeather.w+.00192*airWeather.x;
 float path=max(0.,x-88.)*.56+max(0.,length(p.xz-vec2(0.,5.))-14.)*.75;
 return 1.-exp(-path*density*mass);
}
`
const surface=`
 vec3 toAir=normalize(airPoint-cameraPosition);
 vec3 planeN=normal*mat3(viewMatrix);
`
const district=`
 #ifdef GLASGOW_SKYLINE
 // Resolve only the rhythm of the distant tenements. Fade their windows
 // out before they become subpixel under the long district lens.
 vec2 run=vec2(-planeN.z,planeN.x);
 vec2 bays=vec2(dot(airPoint.xz,run)*.343,(airPoint.y+3.62)*.285);
 vec2 spread=max(fwidth(bays),vec2(.001));
 vec2 panes=1.-smoothstep(vec2(.2,.256)-spread*.47,vec2(.2,.256)+spread*.47,abs(fract(bays)-.5));
 float glassFar=panes.x*panes.y*(1.-smoothstep(.25,.71,max(spread.x,spread.y)))*(1.-smoothstep(.11,.6,abs(planeN.y)));
 float cloudReflection=smoothstep(-.6,.94,reflect(toAir,planeN).y);
 float skyward=1.-smoothstep(.06,.4,1.-planeN.y);
 float roofTrack=abs(fract(dot(airPoint.xz,vec2(.037,.159)))-.5);
 float standingSeam=1.-smoothstep(.014,.076,roofTrack);
 float trackWidth=fwidth(airPoint.x)*.037+fwidth(airPoint.z)*.159;
 // Resolve recessed sills, dark returns and varied window interiors
 // on the distant survey mesh. Fade the entire surround to its area mean.
 vec2 slit=abs(fract(bays)-.5);
 vec2 ledge=1.-smoothstep(vec2(.262,.302)-spread*.55,vec2(.262,.302)+spread*.55,slit);
 float frameFar=ledge.x*ledge.y*(1.-smoothstep(.20,.55,max(spread.x,spread.y)))
     *(1.-smoothstep(.11,.6,abs(planeN.y)));
 float sill=(1.-smoothstep(.018,.032+spread.y,abs(fract(bays.y)-.218)))*
      min(1.,.041/max(.035,spread.y))*frameFar;
 float paneId=airHash(floor(bays)+floor(airPoint.xz*.014));
 float floorLine=abs(fract(bays.y)-.5);
 float floorShadow=1.-smoothstep(.43,.485,floorLine);
 outgoingLight*=mix(vec3(.88,.856,.79),vec3(.514,.59,.685),skyward);
 outgoingLight*=1.-.27*frameFar-((.62-.26*paneId)*glassFar)+.26*sill
    -.124*(1.-floorShadow)*frameFar;
 outgoingLight+=vec3(.024,.013,.005)*glassFar*airTime.x*step(.79,paneId);
 outgoingLight*=1.-skyward*.154*standingSeam*(1.-smoothstep(.05,.22,trackWidth));
 outgoingLight+=vec3(.029,.044,.072)*airTime.x*glassFar*(.21+cloudReflection);
 outgoingLight+=vec3(.034,.052,.081)*skyward*airTime.x*pow(1.-max(0.,-toAir.y),4.);

 outgoingLight+=vec3(.55,.245,.065)*glassFar*(airTime.z+.122*airTime.y)*step(.79,airHash(floor(bays)+floor(airPoint.xz*.023)));
 #endif
 float edge=cityRim(airPoint);
 float foggy=clamp(extinction(airPoint,toAir)+.029*smoothstep(79.,325.,length(airPoint.xz)),0.,.96);
 // Separate distant rooflines from the sky without veiling the foreground.
 float farBand=smoothstep(100.,383.,length(airPoint.xz));
 float lowSky=1.-smoothstep(.0,.492,abs(toAir.y));
 foggy+=farBand*(1.-foggy)*(.41*lowSky+.07)*(1.-.52*airTime.z);
 vec3 limestone=mix(vec3(.983,1.,1.039),vec3(1.053,.987,.904),airTime.y);
 limestone=mix(limestone,vec3(.536,.68,1.01),airTime.z);
 // Restrained skylight on the surrounding blocks keeps the hall prominent.
 float outskirts=smoothstep(26.,89.,length(airPoint.xz-vec2(0.,4.)));
 outgoingLight*=limestone*mix(vec3(.961,.963,.982),vec3(.786,.842,.917),outskirts);
 // Practical lights are already inside. The shadow and cool-sky
 // filters apply to the masonry, then the window light joins the fog.
 #ifdef VENVIEWER_LIT_BAYS
 outgoingLight+=districtEmission;
 #endif
 foggy+=.015*outskirts*(1.-foggy)*(1.-.58*airTime.z);
 vec3 haze=airColour(toAir);
 haze=mix(haze,haze*vec3(.745,.943,1.215),.64*(1.-lowSky));
 // Desaturate long sight lines into a cool horizon. Keep the upper
 // sandstone in colour while the lanes below pick up denser scattered sky.
 haze*=mix(vec3(1.),vec3(.727,.824,.902),outskirts*lowSky*(1.-.8*airTime.z));
 outgoingLight=mix(outgoingLight,haze,foggy);
 if(edge>0.)outgoingLight=mix(outgoingLight,skyRay(toAir),edge);
`
const lanternRoom=`
 // Skylight on standing seams and the copper lantern. All coordinates
 // stay on the measured shell as the viewer travels around it.
 // Opening the town exposes party walls that would otherwise sit
 // inside a closed parcel. Lift the sheltered return with broad sky
 // fill. Gate by surface orientation, so it stays out of direct sun.
 float xPier=airPoint.x>0.?15.475:-15.605;
 if(classId==1. && abs(airPoint.x-xPier)<.048 && abs(outsideN.x)>.95){
    float covered=1.-smoothstep(.04,.54,dot(outsideN,airSolar));
    float heightFill=smoothstep(-4.,9.,airPoint.y);
    outgoingLight+=dry*vec3(.17,.183,.213)*covered*(.59+.41*heightFill)*(.67+.33*skyGain)
      *(airTime.x+.13*airTime.z);
 }
 float grazing=pow(1.-clamp(abs(dot(planeN,toAir)),0.,1.),3.);
 vec3 raySky=reflect(toAir,planeN);
 float skyWeight=smoothstep(-.18,.48,raySky.y);
 vec3 coolSky=mix(vec3(.077,.109,.157),airColour(raySky),skyWeight);
 float day=airTime.x*(1.-.36*airWeather.x);
 float warm=airTime.y;
 vec3 softSun=mix(vec3(1.,.882,.665),vec3(1.,.546,.216),warm);
 float shine=pow(max(.0,dot(raySky,airDir)),14.)*day;
 float cheek=max(.0,dot(planeN,normalize(vec3(-.73,.42,-.70))));
 float rim=.14+.65*grazing;
 float metalOpen=skyGain*(1.-frost);
 float roofLift=smoothstep(6.2,12.,airPoint.y);
 float skySide=max(0.,dot(outsideN,normalize(vec3(.53,.65,-.38))));
 outgoingLight+=day*skyGain*vec3(.147,.160,.214)*skySide*(lead+.25*slate+.44*stackStone);
 outgoingLight+=airTime.z*vec3(.064,.036,.017)*roofLift*skyGain*(mineral+.58*lead)*(.51+.49*cheek);
 vec3 daylight=vec3(.84,.985,1.14)*day;
 outgoingLight+=metalOpen*(coolSky*day*(.044+.15*grazing)+.23*softSun*shine)*(lead+slate*.49);
 outgoingLight+=metalOpen*(.019+.14*cheek)*lead*daylight;
 // Skylight reflected in the slate follows the roof planes. A broad
 // glancing response keeps the individual laps visible at district scale.
 outgoingLight+=slate*metalOpen*daylight*(.012+.055*grazing)*smoothstep(.03,.54,raySky.y);
 outgoingLight+=metalOpen*copper*(vec3(.076,.145,.123)*day*(.02+.61*up+1.61*cheek)
    +coolSky*day*(.073+.27*grazing)+.24*softSun*shine);
 outgoingLight+=(copper*vec3(.044,.166,.143)+lead*vec3(.025,.037,.061))*
    (.22+.79*cheek+rim)*metalOpen*airTime.z;
 outgoingLight+=vec3(.018,.038,.073)*roofLift*(.27+rim)*airTime.z*skyGain;
 outgoingLight+=crest*(.085+.82*cheek)*vec3(.258,.196,.091)*skyGain*(day+.66*airTime.z);
 outgoingLight+=float(classId==8.)*vec3(.082,.101,.129)*(.18+.82*day);
`
const shell=`
 outgoingLight=mix(outgoingLight,airColour(toAir),.16*extinction(airPoint,toAir));
 if(titleTime>0.){
   float traceHeight=airPoint.y+3.79;
   float lantern=1.-smoothstep(2.33,4.74,titleTime);
   float raking=clamp(1.-abs(dot(planeN,toAir)),0.,1.);
   float gilt=exp(-.43*max(0.,traceHeight))+.031+.24*raking;
   vec3 liftLight=vec3(1.61,.796,.214)*gilt+vec3(.025,.031,.04);
   outgoingLight=mix(outgoingLight,liftLight+outgoingLight*.34,lantern);
 }
`
const pane=`
 vec3 reflectDir=reflect(toAir,planeN);
 float fresnel=.052+.682*pow(1.-min(1.,abs(dot(planeN,toAir))),4.);
 float roofGlass=smoothstep(6.5,8.,airPoint.y)*smoothstep(.26,.56,abs(planeN.y));
 vec3 glass=mix(vec3(.038,.067,.088),vec3(.009,.015,.025),airTime.z);
 vec3 inner=vec3(1.13,.555,.174)*litRooms*(.016+.67*airTime.z+.093*airTime.y);
 vec3 clouds=skyRay(reflectDir);
 outgoingLight=glass+inner+clouds*(.04+.71*fresnel)+outgoingLight*.09;
 float sunSpot=pow(max(.0,dot(airDir,reflectDir)),64.)*airTime.x;
 vec3 roofPane=glass*.47+inner*.33+clouds*(.13+.68*fresnel)*vec3(.69,.90,1.12);
 roofPane+=vec3(.97,.78,.53)*sunSpot*.83;
 outgoingLight=mix(outgoingLight,roofPane,roofGlass);
 // SKYLIGHT
`

const lines=`
 float vanishing=cityRim(airPoint);
 diffuseColor.a*=.52*(1.-vanishing)*(1.-airWeather.w*.56);
 outgoingLight=mix(outgoingLight,vec3(.3,.46,.59),airTime.z);
`

export function aerial(scene,climate,windTime){
 const surfaces=surfaceWeather()
 const urbanSky={value:null},townLight={value:1}
 const uniforms={
   titleTime:{value:0},airTime:{value:new T.Vector4(1,0,0,0)},
   airDir:{value:new T.Vector3(-.72,.63,.29)},
   airSolar:{value:new T.Vector3(0,1,0)},
   airWeather:climate??{value:new T.Vector4()},
   breeze:windTime??{value:0},
   citySky:{value:0},litRooms:{value:.66},
   hallDrape:{value:new Float32Array(5).fill(1)},
   hallBulb:{value:new Float32Array(5).fill(.66)}
 }
 const g=new T.BufferGeometry()
 g.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3))
 const sky=new T.Mesh(g,new T.ShaderMaterial({vertexShader,fragmentShader,uniforms,depthWrite:false,toneMapped:false}))
 // Layer 4 runs only in the colour pass, never in the shadow or AO prepass.
 sky.layers.set(4)
 sky.visible=false;sky.frustumCulled=false;sky.renderOrder=998
 scene.add(sky)
 return {
   sky,clock:uniforms.titleTime,measure:surfaces.measure,
   entrance:{airTime:uniforms.airTime,litRooms:uniforms.litRooms,entryOpen:{value:0}},
   townLight,
   async loadSky(){
     if(urbanSky.value)return
     const response=await fetch(file('district/city-sky.png'))
     if(!response.ok)throw Error('City lighting could not load')
     urbanSky.value=await skyVolume(new Uint8Array(await response.arrayBuffer()))
   },
   tune(s){
     uniforms.airTime.value.set(s.bright,s.amber,s.night,s.moon)
     uniforms.airDir.value.fromArray(s.direction)
     uniforms.airSolar.value.fromArray(s.solarDir??s.direction)
   },
   show(mode){
     sky.visible=mode==='city'||mode==='building'
     uniforms.citySky.value=Number(mode==='city')
   },
   glazing(lights,openings){
     // Keep pane optics in lockstep with stage changes without allocating
     // a material or copying the interior scene into the street.
     const drapes=openings?.['grand-hall'],bulbs=lights?.['grand-hall']
     for(let i=0;i<5;i++){
       uniforms.hallDrape.value[i]=drapes?.[i]??1
       uniforms.hallBulb.value[i]=bulbs?.[i]??.66
     }
     if(!lights)return
     let sum=0,n=0
     for(const row of Object.values(lights)){
       for(const level of row){sum+=level;n++}
     }
     if(n)uniforms.litRooms.value=sum/n
   },
   coat(mat,kind){
     const prior=mat.onBeforeCompile
     const chunk=kind==='outline'?lines:surface+((kind==='city'||kind==='ground')?(kind==='ground'?surfaces.water:surfaces.roofs)+district:
       (kind==='pane'?pane:kind==='body'?lanternRoom:'')+shell)
     mat.customProgramCacheKey=()=>kind+'-air-39'
     mat.onBeforeCompile=function(s,gl){
       prior.call(this,s,gl)
       Object.assign(s.uniforms,uniforms)
       s.vertexShader='varying vec3 airPoint;\n'+s.vertexShader.replace(
         '#include <project_vertex>',
         '#include <project_vertex>\n #if defined(VENVIEWER_IONIC) && defined(USE_INSTANCING)\n airPoint=(modelMatrix*instanceMatrix*vec4(transformed,1.)).xyz;\n #else\n airPoint=(modelMatrix*vec4(transformed,1.)).xyz;\n #endif\n')
       // Limit the projected field to the shadow-casting sun. Never shade
       // the sky fill, glazing reflections or evening practical lights.
       if(kind!=='outline'){
         const begin=T.ShaderChunk.lights_fragment_begin.replace(
           'getDirectionalLightInfo( directionalLight, directLight );',
           `getDirectionalLightInfo( directionalLight, directLight );
            #if UNROLLED_LOOP_INDEX == 0
             directLight.color*=cloudVisibility(airPoint,airSolar,airWeather,breeze)
               *(1.+.32*airTime.x*(1.-airWeather.x));
            #else
             directLight.color*=.47+.41*airWeather.x+.30*airTime.z;
            #endif`)
         s.fragmentShader=s.fragmentShader.replace('#include <lights_fragment_begin>',begin)
       }
       s.fragmentShader=streetGLSL+'uniform float litRooms,titleTime;\n'+s.fragmentShader.replace(
         '#include <opaque_fragment>',chunk+'\n #include <opaque_fragment>')
       surfaces.grade(s,kind)
       if(kind==='body'||kind==='ground'||kind==='city'){
         Object.assign(s.uniforms,{urbanSky,townLight})
         const hook='vec3 totalDiffuse ='
         if(!s.fragmentShader.includes(hook))throw Error('Missing urban lighting stage')
         s.fragmentShader='uniform highp sampler3D urbanSky; uniform float townLight;\n'+
           s.fragmentShader.replace(hook,canyonLight+hook)
       }
     }
   }
 }
}
