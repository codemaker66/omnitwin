// Exterior finishes for City only. The masonry, slate and metal slots
// survive batching as a byte per vertex. Positions are in survey metres.
import * as T from './vendor/three.module.js'

export function finishId(slot){
 if(slot==='stone_shaft')return 11
 if(slot==='stone_carved')return 12
 if(slot==='stone_rusticated')return 13
 if(slot==='stone_stack')return 14
 // The frosted ground floor is an opaque backing under exterior glass.
 // Keep these in the body batch to preserve the visibility bake offsets.
 if(slot==='glass_shop_film')return 15
 if(slot==='shop_screen_ink')return 16
 if(slot==='paint_unit2_panel')return 17
 if(slot==='paint_plaque')return 18
 if(slot==='paint_plaque_edge')return 19
 if(slot==='pole_paint')return 8
 if(slot==='joinery_white')return 9
 if(slot==='stone_sculpture_r3')return 10
 if(/^stone_|^clay$|^party_wall$|^h3_coping$/.test(slot))return 1
 if(slot==='slate')return 2
 if(slot==='lead'||slot==='lead_sheet')return 3
 if(slot==='copper_green')return 4
 if(slot==='brass_aged'||slot==='metal_dark'||slot==='stay_wire'||slot==='conductor_pale')return 5
 if(slot==='door_timber')return 6
 if(/paint|^joinery/.test(slot))return 7
 return 0 // leave section cuts, survey lining and signs alone
}

// Tileable multi-scale material noise. A deterministic byte field is
// band-limited by the GPU mip chain, unlike per-fragment hash noise.
function grain(){
 const size=128, data=new Uint8Array(size*size*4)
 let seed=1234567
 const rnd=()=>((seed=Math.imul(seed,1664525)+1013904223|0)>>>0)/4294967296
 for(let c=0;c<4;c++){
  const cells=[4,12,32,128][c]
  const lattice=Float32Array.from({length:cells*cells},rnd)
  const at=(i,j)=>lattice[(j%cells)*cells+i%cells]
  for(let j=0;j<size;j++)for(let i=0;i<size;i++){
   const u=i*cells/size,v=j*cells/size,x=Math.floor(u),y=Math.floor(v)
   const a=u-x,b=v-y,fx=a*a*(3-2*a),fy=b*b*(3-2*b)
   const p=at(x,y)*(1-fx)+at(x+1,y)*fx,q=at(x,y+1)*(1-fx)+at(x+1,y+1)*fx
   data[4*(j*size+i)+c]=Math.round(255*(p*(1-fy)+q*fy))
  }
 }
 const texture=new T.DataTexture(data,size,size)
 texture.wrapS=texture.wrapT=T.RepeatWrapping
 texture.magFilter=T.LinearFilter
 texture.minFilter=T.LinearMipmapLinearFilter
 texture.generateMipmaps=true
 texture.needsUpdate=true
 return texture
}

// Rasterise the fixed venue once on loading City. R8 stores the highest
// point above the support plane at each cell. No readback or scene redraw.
// This is an exposure mask, not a reconstruction of neighbouring buildings.
const size=384, spacing=8, centreZ=7
export function roofHeights(group){
 const out=new Uint8Array(size*size)
 for(const child of group.children){
  const {index,attributes}=child.geometry
  const a=attributes.position.array,idx=index.array
  for(let k=0;k<idx.length;k+=3){
   const i=idx[k]*3,j=idx[k+1]*3,l=idx[k+2]*3
   const x0=a[i]*spacing+size/2-.5,y0=(a[i+2]-centreZ)*spacing+size/2-.5
   const ax=(a[j]-a[i])*spacing,ay=(a[j+2]-a[i+2])*spacing
   const bx=(a[l]-a[i])*spacing,by=(a[l+2]-a[i+2])*spacing
   const area=ax*by-bx*ay
   if(Math.abs(area)<.00001)continue
   const first=Math.max(0,Math.ceil(x0+Math.min(0,ax,bx)))
   const last=Math.min(size-1,Math.floor(x0+Math.max(0,ax,bx)))
   if(last<first)continue
   const start=Math.max(0,Math.ceil(y0+Math.min(0,ay,by)))
   const end=Math.min(size-1,Math.floor(y0+Math.max(0,ay,by)))
   for(let y=start;y<=end;y++)for(let x=first;x<=last;x++){
    const u=((x-x0)*by-(y-y0)*bx)/area
    const v=((y-y0)*ax-(x-x0)*ay)/area
    if(u<-.00001||v<-.00001||u+v>1.00001)continue
    const q=y*size+x
    const height=a[i+1]+(a[j+1]-a[i+1])*u+(a[l+1]-a[i+1])*v
    out[q]=Math.max(out[q],Math.min(255,Math.round((height+4)*8)))
   }
  }
 }
 const texture=new T.DataTexture(out,size,size,T.RedFormat)
 texture.minFilter=texture.magFilter=T.LinearFilter
 texture.needsUpdate=true
 return texture
}

const common=`
uniform sampler2D streetGrain;
uniform sampler2D streetRoof;
float heightAt(vec2 p){
 return textureLod(streetRoof,(p-vec2(0.,7.))/48.+.5,0.).r*31.875-4.;
}
// Screen-space surface gradient in world units. Orthogonal to the normal
// even on mirrored edges and simple front/back faces without tangent UVs.
vec3 mineralNormal(vec3 n,float h){
 vec3 tx=dFdx(airPoint),ty=dFdy(airPoint);
 vec3 a=cross(ty,n),b=cross(n,tx);
 float d=dot(tx,a);
 vec3 grad=(a*dFdx(h)+b*dFdy(h))*(sign(d)/max(abs(d),1.e-9));
 return normalize(n-grad*min(1.,.23/max(length(grad),.00001)));
}
`
// Metric, triplanar material response. The cover attribute packs local
// cosine visibility and directional sky visibility, sampled on the shell.
const masonry=`
varying float facadeSlot;
varying vec2 openAir;
vec4 rock(vec3 p,vec3 w){
 return texture(streetGrain,p.yz)*w.x+texture(streetGrain,p.zx)*w.y+texture(streetGrain,p.xy)*w.z;
}
`
const building=`
 vec3 outsideN=normalize(normal*mat3(viewMatrix));
 vec3 tri=outsideN*outsideN;
 tri*=tri;
 tri/=max(.0001,tri.x+tri.y+tri.z);
 vec4 chips=rock(airPoint*1.21,tri);
 vec4 bloom=rock(airPoint*.134+vec3(.13,.05,.09)*chips.r,tri);
 float classId=floor(facadeSlot+.5);
 float shaft=float(classId==11.);
 float carved=float(classId==12.);
 float dressed=float(classId==13.||classId==20.);
 float stackStone=float(classId==14.);
 float crest=float(classId==10.);
 float mineral=float(classId==1.)+crest+shaft+carved+dressed+stackStone;
 float slate=float(classId==2.);
 float lead=float(classId==3.);
 float copper=float(classId==4.);
 float metal=float(classId==5.);
 float timber=float(classId==6.);
 float paint=float(classId==7.||classId==8.||classId==9.||(classId>=15.&&classId<=19.));
 float ivory=float(classId==8.||classId==9.);
 float activeSkin=step(.5,classId);
 float above=heightAt(airPoint.xz+outsideN.xz*.088)-airPoint.y;
 float cover=1.-smoothstep(.13,.51,above);
 float up=clamp(outsideN.y,0.,1.);
 float vertical=1.-abs(outsideN.y);
 float rise=airPoint.y+3.79;
 float mottle=dot(bloom,vec4(.35,.33,.22,.10));
 float grit=dot(chips,vec4(.19,.3,.32,.19));
 vec2 along=vec2(airPoint.x*.72+airPoint.z*.74,airPoint.y*.12);
 vec4 vein=texture(streetGrain,along+vec2(.036*mottle,0.));
 float streak=vertical*smoothstep(.38,.85,.36*vein.g+.34*vein.b+.30*mottle);
 float damp=clamp(.58*(1.-cover)+.58*(1.-smoothstep(.1,1.6,rise))+.40*streak,0.,1.);
 float patina=mineral*damp*smoothstep(.60,.85,.67*mottle+.33*grit);
 float pores=smoothstep(.68,.97,.25*chips.b+.75*chips.a);
 float dryR=.74*mineral+.55*slate+.43*lead+.56*copper+.29*metal+.39*timber+.44*paint;
 vec3 dry=diffuseColor.rgb;
 // Median M8 linear albedos. The front elevation overrides these with
 // measured variation for the individual courses and weathered carvings.
 dry=mix(dry,vec3(.444,.368,.279),mineral*.68);
 dry=mix(dry,vec3(.395,.325,.248),dressed);
 dry=mix(dry,vec3(.43,.38,.32),shaft);
 dry=mix(dry,vec3(.23,.197,.139),crest);
 dry=mix(dry,vec3(.74,.727,.678)*(.91+.16*grit),ivory);
 dry=mix(dry,vec3(.115,.061,.026)*(.82+.36*vein.b),timber);
 dry*=1.+(.27*(mottle-.5)+.26*(grit-.5)-.16*pores)*(mineral+slate);
 dry*=1.-(.079*streak+.034*damp)*mineral;
 dry*=1.-stackStone*.38*smoothstep(9.,13.,airPoint.y);
 dry=mix(dry,dry*vec3(.82,.844,.696),patina*.36);
 // The actual slate laps are modelled, including the diminishing courses.
 // Break the sheen across them without drawing a second conflicting grid.
 vec2 roofUV=vec2(dot(airPoint.xz,vec2(.87,.49)),dot(airPoint.xz,vec2(-.49,.87)));
 vec4 fleck=texture(streetGrain,roofUV*vec2(.43,.74)+.017*bloom.r);
 float shale=(fleck.g-.5)*.42+(fleck.r-.5)*.31+(grit-.5)*.26;
 // Small differences in cleavage and replacement age read across the
 // long roof planes. Preserve the true tile boundaries and eaves.
 vec3 slateBed=mix(vec3(.049,.067,.086),vec3(.115,.122,.13),smoothstep(.29,.74,bloom.r));
 dry=mix(dry,slateBed*(1.+shale-.19*pores-.24*(1.-up)),slate);
 vec3 pewter=mix(vec3(.095,.119,.158),vec3(.213,.237,.272),.38*bloom.b+.62*vein.g);
 dry=mix(dry,pewter*(1.+.32*(grit-.5)-.13*streak),lead);
 // 20 standing copper ribs over a 24-bay lead drum. Use the true centre
 // and fade the fine runnels as their screen footprint grows.
 vec2 radial=airPoint.xz+vec2(.05,.45);
 float az=atan(radial.x,-radial.y+.00001)*.159154943;
 float phi=az*20.;
 float azPx=min(.5,abs(dFdx(phi))+abs(dFdy(phi)));
 float rib=abs(fract(phi+.5)-.5);
 float seamGreen=(1.-smoothstep(.006,.058+azPx*.47,rib))*(1.-smoothstep(.15,.44,azPx));
 vec4 runnel=texture(streetGrain,vec2(az*4.,airPoint.y*.065));
 float flow=dot(runnel-.5,vec4(.16,.39,.38,.07));
 float bayTone=airHash(vec2(floor(phi),11.))-.5;
 float oxide=clamp(.44+(bloom.r-.5)*.68+.74*flow+.29*(grit-.5)
   +.25*bayTone-.54*seamGreen,0.,1.);
 vec3 verdigris=mix(vec3(.039,.115,.105),vec3(.296,.582,.467),oxide);
 float salt=smoothstep(.55,.83,.35*bloom.g+.31*runnel.g+.34*chips.r);
 verdigris=mix(verdigris,vec3(.491,.710,.556),salt*.63);
 verdigris*=1.-.28*exp(-4.2*abs(airPoint.y-15.27))-.14*seamGreen;
 dry=mix(dry,verdigris,copper);
 float drum=lead*smoothstep(10.6,11.4,airPoint.y)*vertical;
 float zinc=abs(fract(az*24.+.5)-.5);
 float flute=(1.-smoothstep(.018,.085+azPx*.5,zinc))*(1.-smoothstep(.15,.45,azPx));
 dry*=1.+drum*(.41*flow-.27*flute+.24*(mottle-.5));
 float roughDry=clamp(dryR+.17*(chips.b-.5)+.16*(bloom.g-.5)+.06*streak+.10*shale,.235,.91);
 float rain=airWeather.y*cover*(up+.52*vertical)*activeSkin;
 float bed=up+.28*(mottle-.52)+.20*(grit-.5);
 float snow=smoothstep(.18,.65,airWeather.z)*cover*smoothstep(.27,.78,bed)*activeSkin;
 float frost=snow*(.96-.13*(1.-up));
 vec3 powder=vec3(.81,.866,.92)*(.92+.09*grit);
 float cutRelief=0.;
 // FRONT_STONE
 diffuseColor.rgb=mix(dry*(1.-rain*(.22+.14*mineral)),powder,frost);
 roughnessFactor=mix(roughnessFactor,mix(mix(roughDry,.16,rain),.83,frost),activeSkin);
 metalnessFactor=(lead*.16+copper*.12+metal*.79)*(1.-frost)*(1.-.26*rain);
 float relief=(grit-.5)*(.004*mineral+.0025*slate+.0012*(copper+lead+timber))
    +slate*.0019*(fleck.g-.5)+copper*(.005*seamGreen+.0022*flow)+drum*.0029*flute
    +.0035*snow*(chips.g-.5)+cutRelief*(1.-frost);
 normal=normalize(mat3(viewMatrix)*mineralNormal(outsideN,relief));
`

const bounce=`
 // The sun keeps its moving shadow map. The baked fields attenuate
 // diffuse skylight and reflected highlights, never the direct beam.
 vec2 visibleAir=mix(vec2(1.),openAir,activeSkin);
 float localBounce=mix(.38,1.,visibleAir.x)*mix(.49,1.,visibleAir.y);
 float wallLift=1.-.30*smoothstep(-.2,.85,-outsideN.y);
 float skyGain=localBounce*wallLift;
 // Flat, shared stone courses have widely separated corner samples.
 // Let the high resolution façade depth field carry fine reveal shading.
 skyGain=mix(skyGain,.36+.64*skyGain,(mineral-crest)*vertical);
 reflectedLight.indirectDiffuse*=skyGain*mix(vec3(.65,.764,.973),vec3(.92,.993,1.135),up);
 reflectedLight.indirectSpecular*=mix(.22,.83,skyGain);
 reflectedLight.directDiffuse*=mix(.82,1.64,airTime.x+.19*airTime.y);
`


const ground=`
 vec3 outsideN=normal*mat3(viewMatrix);
 vec2 positionXZ=airPoint.xz;
 vec4 stone=texture(streetGrain,positionXZ*.253);
 vec4 fine=texture(streetGrain,positionXZ*.84);
 vec4 low=texture(streetGrain,vec2(positionXZ.x-positionXZ.y,positionXZ.x+positionXZ.y)*.034);
 float bed=dot(stone,vec4(.42,.28,.18,.12));
 float relief=.53*bed+.3*low.r+.17*low.g;
 float skyOpen=1.-smoothstep(-3.74,-3.2,heightAt(positionXZ));
 float rain=airWeather.y*skyOpen;
 float puddle=smoothstep(.38,.81,rain)*(1.-smoothstep(.415,.498,relief));
 float snow=smoothstep(.15,.75,airWeather.z)*skyOpen*smoothstep(.17,.47,1.-relief);
 float ripple=texture(streetGrain,positionXZ*.90+vec2(.054,-.034)*breeze).g;
 float height=mix((bed-.5)*.009+(fine.a-.5)*.0015,(ripple-.5)*.0016,puddle);
 normal=normalize(mat3(viewMatrix)*mineralNormal(outsideN,height));
 roughnessFactor=mix(mix(.79-.51*rain,.103,puddle),.86,snow);
 diffuseColor.rgb*=.94+.12*bed+.045*(fine.g-.5);
 diffuseColor.rgb*=1.-.35*rain-.18*puddle;
 diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.82,.87,.93)*(.92+.11*bed),.90*snow);
`

const water=`
 // The silhouette in shallow water comes from the real hall roofline.
 // This height-field approximation cannot reproduce the facade's windows.
 if(puddle>.003){
   vec3 ray=reflect(toAir,planeN);
   vec3 light=airColour(ray);
   float shade=0.;
   float t=.31;
   for(int i=0;i<10;i++){
     vec3 tap=airPoint+ray*t;
     shade=max(shade,smoothstep(-.06,.16+t*.09,heightAt(tap.xz)-tap.y));
     t=t*1.52+.085;
   }
   light*=mix(vec3(1.),vec3(.21,.23,.24),shade);
   // Warm light from the vestibule behind the fanlight. The
   // perturbed normal breaks the reflection into thin, moving streaks.
   if(ray.z>.035 && airPoint.z < -7.4){
     float depthToPortal=(-7.36-airPoint.z)/ray.z;
     vec2 atPortal=airPoint.xy+ray.xy*depthToPortal;
     float portal=(1.-smoothstep(.57,.84,abs(atPortal.x+.025)))*exp(-1.1*abs(atPortal.y+2.57));
     light+=vec3(1.,.516,.192)*(.025+airTime.z+.20*airTime.y)*(portal*litRooms);
   }
   float fresnel=.021+.94*pow(1.-clamp(dot(planeN,-toAir),0.,1.),5.);
   outgoingLight=mix(outgoingLight,light,puddle*min(.85,.12+fresnel));
 }
`
const roofs=`
 float up=clamp(planeN.y,0.,1.);
 float snow=airWeather.z*smoothstep(.43,.80,up);
 outgoingLight*=1.-.28*airWeather.y*up;
 outgoingLight=mix(outgoingLight,airColour(planeN)*.95,snow);
`

export function surfaceWeather(){
 // Lazy allocation. Interior-only sessions never build either map.
 let maps
 return {
   measure(group){maps={streetGrain:{value:grain()},streetRoof:{value:roofHeights(group)}}},
   grade(shader,kind){
     if((kind!=='body'&&kind!=='ground')||!maps)return
     Object.assign(shader.uniforms,maps)
     const isWall=kind==='body'
     if(isWall)shader.vertexShader='attribute float finishCode; attribute vec2 shellLight; varying float facadeSlot; varying vec2 openAir;\n'+
       shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n facadeSlot=finishCode;openAir=(finishCode==20.||finishCode==10.)?uv:shellLight;')
     shader.fragmentShader=shader.fragmentShader
       .replace('void main() {',(isWall?common+masonry:common)+'\nvoid main() {')
       .replace('#include <normal_fragment_maps>','#include <normal_fragment_maps>\n'+(isWall?building:ground))
     if(isWall)shader.fragmentShader=shader.fragmentShader.replace(
       '#include <aomap_fragment>','#include <aomap_fragment>\n'+bounce)
   },
   roofs,
   get water(){return maps?water:''}
 }
}
