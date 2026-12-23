// Room sections for the district model. The opposed cuts are exhibition
// sightlines, never a representation of external doors or windows.
// [studio id, outer x, min z, max z, floor, head] in survey metres.
import * as T from './vendor/three.module.js'
import {file} from './atelier.js'
import {readBytePlane} from './vendor/plane-image.js'

export const sights=[
 ['robert-adam',15.475,-3.145,3.255,-3.620,-.826],
 ['robert-adam',15.475,8.642,16.240,-3.026,-.862],
 ['saloon',15.475,8.642,16.240,-.043,5.465],
 ['south',11.725,-3.145,5.165,8.175,10.25],
 ['grand-hall',-15.605,-3.145,5.230,0,6.698],
 ['reception',-15.605,6.285,18.410,-3.020,.209],
 ['north',-11.705,-3.145,5.165,8.175,10.25]
]

// Test the actual outer reveals before the ray reaches the interior.
// A roof, parapet or oblique return in front of the opening wins.
export function roomAt(ray,limit,zoom){
 if(zoom<.62||Math.abs(ray.direction.x)<.14)return
 const {origin:o,direction:d}=ray
 for(const [id,x,a,b,lo,hi] of sights){
   if(d.x*x>=0)continue
   const t=(x-o.x)/d.x
   if(t<0||t>limit+.002)continue
   const z=o.z+t*d.z,y=o.y+t*d.y
   if(z>a&&z<b&&y>lo&&y<hi)return id
 }
}

// Match the section light bake exactly. The static data comes from
// buildSection and the banquet builder, with the outward wall excluded.
// Byte lanes store mm coordinates, signed normals, sqrt-linear colour,
// packed atlas UVs, surface class, finite-radius visibility and 24-bit indices.
const sizes=[
 ['robert-adam',82422,130698],['saloon',102237,156126],['south',45388,77835],
 ['grand-hall',270926,611994],['reception',66033,206490],['north',29929,52572],
 ['grand-hall-table',10206,30735],['saloon-table',4852,10005]
]
const grid=320
const bytes=sizes.reduce((n,[,v,i])=>n+v*18+i*3,0)
export function unpackSections(src){
 if(src.length!==bytes+7*grid*grid)throw Error('Unexpected room section size')
 const geometries=new Map()
 let j=0
 for(const [id,n,count] of sizes){
   const g=new T.BufferGeometry()
   const p=new Float32Array(n*3),axis=new Int8Array(n*3),tint=new Uint8Array(n*3)
   const uv=new Uint16Array(n*2),index=new (n>=65535?Uint32Array:Uint16Array)(count)
   for(let i=0;i<n;i++){
     for(let c=0;c<3;c++){
       const v=j+i+c*n*2
       p[3*i+c]=((src[v]|src[v+n]<<8)<<16>>16)*.001
       axis[3*i+c]=src[j+i+(6+c)*n]
       tint[3*i+c]=src[j+i+(9+c)*n]
     }
     uv[i*2]=src[j+i+12*n]|src[j+i+13*n]<<8
     uv[i*2+1]=src[j+i+14*n]|src[j+i+15*n]<<8
   }
   g.setAttribute('position',new T.BufferAttribute(p,3))
   g.setAttribute('axis',new T.BufferAttribute(axis,3,true))
   g.setAttribute('tint',new T.BufferAttribute(tint,3,true))
   g.setAttribute('uv',new T.BufferAttribute(uv,2,true))
   g.setAttribute('stock',new T.BufferAttribute(src.slice(j+16*n,j+17*n),1))
   g.setAttribute('bounce',new T.BufferAttribute(src.slice(j+17*n,j+18*n),1,true))
   j+=18*n
   for(let i=0;i<count;i++){
     const k=src[j+i]|src[j+i+count]<<8|src[j+i+2*count]<<16
     if(k>=n)throw Error('Invalid room section index')
     index[i]=k
   }
   j+=3*count
   g.setIndex(new T.BufferAttribute(index,1))
   g.computeBoundingSphere()
   geometries.set(id,g)
 }
 function atlas(data,w,h){
   const light=new T.DataTexture(data,w,h,T.RedFormat)
   light.magFilter=T.LinearFilter;light.minFilter=T.LinearMipmapLinearFilter
   light.generateMipmaps=true;light.needsUpdate=true
   return light
 }
 const bareStart=j+6*grid*grid
 return {geometry:geometries,light:atlas(src.slice(j,bareStart),grid*3,grid*2),
   bare:atlas(src.slice(bareStart),grid,grid)}
}

export async function loadSections(){
 const [stock,map]=await Promise.all([
   fetch(file('section.png')).then(async r=>{
     if(!r.ok)throw Error('Missing room sections')
     const plane=await readBytePlane(new Uint8Array(await r.arrayBuffer()),bytes+7*grid*grid)
     return unpackSections(plane.subarray(0,bytes+7*grid*grid))
   }),
   new T.TextureLoader().loadAsync(file('section.webp'))
 ])
 map.flipY=false;map.colorSpace=T.SRGBColorSpace;map.anisotropy=4
 return {...stock,map}
}
const vertexShader=`
 uniform vec3 bounds;
 attribute vec3 axis,tint;
 attribute float stock,bounce;
 varying vec3 pos,N,paint;
 varying vec2 chart;
 varying float occlusion,finish;
 void main(){
   vec4 v=vec4(position,1.);
   N=axis;
   #ifdef USE_INSTANCING
     v=instanceMatrix*v;
     N=mat3(instanceMatrix)*axis;
   #endif
   // Bring the room-side lining forward at the rear service return.
   if(bounds.y>5.4 && bounds.y<5.5 && v.z>18.57)v.z-=.033;
   pos=v.xyz;
   paint=tint*tint;
   chart=uv;finish=stock;occlusion=bounce;
   gl_Position=projectionMatrix*modelViewMatrix*v;
 }
`
const fragmentShader=`
 uniform sampler2D imageMap,floorLight;
 uniform vec4 footprint;
 uniform vec2 page;
 uniform float night,power,attention;
 uniform vec3 bounds;
 uniform vec3 tableSite[8];
 varying vec3 pos,N,paint;
 varying vec2 chart;
 varying float occlusion,finish;
 float line(float w,float b,float x){return 1.-smoothstep(w,w+b,abs(x));}
 float pool(vec2 v){return 1./(1.+dot(v,v));}
 void main(){
   // The exhibition models include the backs of the street windows.
   // Some extend through the independently surveyed exterior panes.
   // Trim the overlapping lining 21 mm behind each glazing plane.
   // Keep the actual room, its atlas and its sightline fixed.
   #ifndef USE_INSTANCING
   if(pos.z< -5.80){
     float x=abs(pos.x+.025);
     if(bounds.x< -3.4){
       // Robert Adam has three bays on different building lines.
       float pane=x<7.?-6.039:(x<11.?-6.389:-6.269);
       if(pos.z<pane+.021)discard;
     }else if(bounds.x>7.){
       if(pos.z< -6.421)discard;
     }else if(bounds.y>6.6 && bounds.y<6.8){
       float pane=x>3. && x<7.?-6.083:-5.837;
       if(pos.z<pane+.021)discard;
     }
   }
   #endif
   vec3 n=N/max(length(N),.01);
   vec3 eye=normalize(cameraPosition-pos);
   if(dot(n,eye)<0.)n=-n;
   float tag=mod(floor(finish+.5),32.);
   float high=bounds.y,low=bounds.x,span=high-low;
   float y=pos.y-low,h=clamp(y/span,0.,1.);
   float side=bounds.z;
   vec4 art=texture2D(imageMap,chart);
   vec3 c=paint;
   if(finish>31.5){
     if(art.a<.42)discard;
     c*=art.rgb;
   }
   bool wood=tag==1.||tag==2.||tag==20.;
   bool floorboard=tag==11.||tag==12.;
   bool glass=tag==6.,light=tag==7.,crystal=tag==15.;
   bool brass=tag==3.||tag==21.||tag==16.;
   float ambient=mix(.33,1.02,occlusion);
   vec3 key=normalize(vec3(side,.86,-.45));
   float warm=.27+.67*power;
   vec3 bounceLight=vec3(1.02,.766,.545)*warm;
   vec3 sky=mix(vec3(.72,.81,.99),vec3(.105,.18,.31),night);
   vec3 irradiance=(.25+.46*max(0.,dot(key,n)))*sky;
   irradiance+=(.30+.22*h+.15*n.y)*bounceLight;
   float poolLight=0.;
   if(low< -3.4){
     float dz=pos.z-.13;
     poolLight=pool(vec2(.95*mod(pos.x-2.08,4.48)-2.1,dz*.91));
     if(pos.z>7.)poolLight=.72*pool(vec2((pos.x-10.8)*.55,mod(pos.z-8.,3.9)-1.95));
   }else if(high<.4){
     poolLight=.74*pool(vec2((pos.x+4.)*.78,mod(pos.z-6.8,3.83)-1.86));
   }else if(high<6.){
     poolLight=pool(vec2((pos.x-10.88)*.6,(mod(pos.z-7.24,5.26)-2.63)*.72));
   }else if(high<7.){
     poolLight=pool(pos.xz*.42)+.76*pool((abs(pos.xz)-vec2(6.65,2.68))*.54);
     poolLight+=.82*line(.05,.59,y-4.36);
   }else poolLight=.63*pool(vec2((abs(pos.x)-8.5)*.9,mod(pos.z+5.,3.1)-1.55));
   irradiance+=bounceLight*poolLight*(.32+.67*h);
   float baseShadow=.72+.28*smoothstep(0.,.34,y);
   float headShadow=.74+.26*smoothstep(0.,.35,high-pos.y);
   irradiance*=mix(baseShadow*headShadow,1.,abs(n.y));
   // Surface visibility for the empty architecture. Table shadows
   // come from the current plan, so a moved round leaves no dark mark.
   vec2 loc=clamp((pos.xz-footprint.xy)/footprint.zw,.002,.998);
   float contact=texture2D(floorLight,page.x<0.?loc:(loc+page)/vec2(3.,2.)).r;
   float above=low< -3.4 && pos.z>5.5?y-.594:y;
   float base=1.-smoothstep(.025,.45,above);
   irradiance*=mix(vec3(1.),vec3(.28,.23,.19)+vec3(.77,.81,.86)*contact,base);
   if(high<6. && high>4.){
     float returned=min(18.6-pos.z,pos.z-6.45);
     float corners=clamp(min(returned,pos.x-7.12),0.,1.);
     irradiance*=.74+.26*smoothstep(0.,.48,corners);
   }
   if(floorboard && high>1. && y<.04){
     for(int i=0;i<8;i++){
       vec3 site=tableSite[i];
       vec2 delta=pos.xz-site.xy;
       float rad=site.z;
       if(rad>0.){
         float shade=1.-smoothstep(rad*.64,rad*1.28,length(delta));
         float penumbra=1.-smoothstep(rad*.55,rad*1.92,length(delta-vec2(.11,.045)));
         irradiance*=1.-.48*shade-.24*penumbra;
       }
     }
     if(tag==12.){
       vec2 st=mat2(.707,-.707,.707,.707)*pos.xz/.104;
       vec2 tile=floor(st);
       bool turn=mod(tile.x+tile.y,6.)<3.;
       vec2 pt=turn?st:st.yx;
       vec2 strip=vec2(floor((pt.x+floor(pt.y)-(turn?0.:3.))/6.),floor(pt.y));
       float random=fract(51.294*fract(dot(strip,vec2(.06711,.005837))));
       c*=.78+.34*random;
       c*=mix(vec3(.98,.91,.91),vec3(1.05,1.03,1.01),float(turn));
     }
     float edge=tag==12.?min(min(pos.z-6.4,18.65-pos.z),pos.x-7.04):min(10.58-pos.x,5.3-abs(pos.z));
     irradiance*=.55+.45*smoothstep(0.,.76,edge);
     if(tag==11.)irradiance+=vec3(.23,.166,.14)*(.25+poolLight);
   }
   if(wood||floorboard){
     vec2 st=abs(n.y)>.6?pos.xz:vec2(pos.y,pos.z+pos.x);
     vec2 pixel=fwidth(st);
     float wave=st.y*77.+1.8*sin(5.*st.x+sin(st.x*1.9)+st.y*7.);
     c*=1.+.038*sin(wave)*(1.-smoothstep(.014,.064,pixel.y));
     if(floorboard&&tag==11.&&low> -1.){
       float bed=abs(fract(st.y/.119+.5)-.5)*.119;
       c*=1.-.28*line(.001,pixel.y+.001,bed)*(1.-smoothstep(.015,.082,pixel.y));
     }
   }
   // Soft bounce at table height and grazing brass, keeping white linen
   // visibly distinct from the lit glass behind it.
   vec3 result=c*irradiance*ambient;
   if(tag==5. && y<1.4)result*=vec3(.83,.88,.98)*(.78+.27*smoothstep(0.,.8,y));
   if(floorboard){
     vec2 tile=abs(pos.xz-vec2(10.87,12.5));
     float shine=high>6.?pool(vec2(pos.x*.57,pos.z*1.2))+.76*pool((abs(pos.xz)-vec2(6.66,2.66))*vec2(.48,1.27)):
       pool(vec2(tile.x*.83,(tile.y-2.57)*1.22));
     result+=vec3(.24,.139,.062)*shine*power*.53*contact;
   }
   if(glass)result=c*mix(vec3(1.42,1.53,1.89),vec3(.30,.41,.69),night)+.13*bounceLight;
   if(light)result=c*(.24+power*2.25)*vec3(1.18,.93,.58);
   vec3 reflected=reflect(-eye,n);
   float lobe=pow(max(.0,dot(reflected,key)),brass||crystal?19.:6.);
   if(brass||crystal){
     result+=(.09+.56*pow(1.-max(.0,dot(n,eye)),3.)+lobe*1.75)*bounceLight*(brass?c:vec3(.97));
     if(crystal)result+=vec3(1.,.86,.7)*(.29+.7*abs(n.z))*power;
   }else if(floorboard||wood){
     result+=vec3(.11,.085,.067)*lobe*ambient;
   }
   // The street sees these interiors through a deep section. Dip the
   // upper return into shade and allow warm spill along the reveal floor.
   float depth=max(0.,(high>8.?11.714:15.54)-abs(pos.x));
   float atEdge=(1.-smoothstep(0.,1.85,depth))*smoothstep(0.,.23,h);
   float shade=atEdge*(.084+.31*smoothstep(.22,.96,h));
   result*=1.-shade;
   result+=vec3(.057,.025,.008)*power*ambient*(1.-night*.2)*atEdge*(1.-h);
   gl_FragColor=vec4(result*(1.+attention*.105),1.);
   #include <tonemapping_fragment>
   #include <colorspace_fragment>
 }
`

// A thin, stepped reveal follows each sightline to the registered room.
// Use a single batch for the seven sleeves. The rail follows actual depth,
// including the unusually long Grand Hall service passage.
function liners(block,night){
 const parts=[]
 function box(x,y,z,w,h,l,c){parts.push([x,y,z,w,h,l,c])}
 const ends=[14.73,14.28,14.55,10.642,-10.573,-12.097,-10.634]
 for(const [i,[,x,a,b,lo,hi]] of sights.entries()){
   const d=ends[i],span=Math.abs(x-d),s=Math.sign(x),mid=(d+x)/2
   const depth=span+.036,top=lo+(i===5?.109:.018),head=hi-.032
   const h=head-top,m=(top+head)/2,z=(a+b)*.5
   const walnut=0x885034,linen=0xc0a683,smoke=0x653922,gilt=0xdbad6f
   // The two steps in Adam and the inset in Reception stop the boards
   // short of the stock. Return the oak into each notch at the sill.
   if(i===0)box(14.14,lo-.018,2.484,1.23,.051,1.56,0x9c5a31)
   if(i===1)box(13.546,lo-.021,9.666,1.51,.055,2.052,0x99572e)
   if(i===5)box(-11.66,top-.027,9.411,.945,.053,6.185,0x80452a)
   const raised=i===0||i===1||i===5
   box(mid,head+.032,z,depth,.068,b-a,0xbba280)
   box(mid,top-.026,z,depth,.056,b-a,raised?0x9d633d:0x986546)
   for(const sign of [-1,1]){
     const outside=z+(b-a)*sign/2
     box(mid,m,outside-sign*.021,depth,h,.053,smoke)
     box(mid,m,outside-sign*.047,depth-.05,h-.128,.014,linen)
     for(const y of [top+.053,head-.053]){
       box(mid,y,outside-sign*.063,depth,.104,.037,walnut)
       box(mid,y,outside-sign*.079,depth,.018,.017,gilt)
     }
     box(mid,top+.0035,outside-sign*.132,depth,.008,.027,gilt)
   }
   for(const c of [d+s*.052,x-s*.092])box(c,top+.0045,z,.025,.007,b-a-.232,gilt)
 }
 const geo=new T.BoxGeometry(),mat=new T.ShaderMaterial({uniforms:{night},
   vertexShader:`
    varying vec3 p,t,n;
    void main(){
      p=(instanceMatrix*vec4(position,1.)).xyz;
      t=instanceColor;n=normal;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
    }
   `,
   fragmentShader:`
    uniform float night;
    varying vec3 p,t,n;
    void main(){
      float edge=1.-smoothstep(0.,1.7,15.53-abs(p.x));
      float floorLight=clamp(n.y,0.,1.);
      float reveal=smoothstep(.025,.7,15.53-abs(p.x));
      vec3 lit=mix(vec3(.36,.28,.225),vec3(.14,.085,.052),night);
      lit+=mix(.3,.06,night)*edge+vec3(.18,.14,.095)*floorLight;
      float band=abs(fract(p.z/.155+.5)-.5)*.155;
      float px=fwidth(p.z);
      float split=(1.-smoothstep(.0003,.001+px,band))*min(1.,.003/max(.0001,px));
      float grain=sin(p.z*107.+3.*sin(p.x*2.+p.z*7.))*(1.-smoothstep(.011,.048,px));
      // A highlight on the outside arris and a soft contact dip under
      // the head separate the lining from a flat self-lit opening.
      float shell=abs(p.x)>11.8 || p.y<7. ? (p.x>0.?15.475:15.605) : (p.x>0.?11.725:11.705);
      float rim=exp(-abs(abs(p.x)-shell)*17.);
      lit*=.54+.31*edge+.23*reveal+.20*rim;
      lit*=.75+.29*abs(n.y)+.12*max(0.,n.z);
      float y=abs(p.x)<11.8&&p.y>7.?8.175:p.x<0.?(p.y>-.4?0.:-3.02):
          (p.y>-.4?-.043:(p.z<5.?-3.62:-3.026));
      float toe=smoothstep(0.,.54,abs(p.y-y));
      lit*=.62+.38*max(abs(n.y),toe);
      lit+=vec3(.14,.075,.026)*abs(n.z)*smoothstep(.5,.95,reveal);
      gl_FragColor=vec4(t*lit*(1.+floorLight*(grain*.057-split*.31)),1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
   `})
 const trim=new T.InstancedMesh(geo,mat,parts.length)
 const m=new T.Matrix4(),color=new T.Color()
 parts.forEach(([x,y,z,w,h,l,c],i)=>{
   trim.setMatrixAt(i,m.makeScale(w,h,l).setPosition(x,y,z))
   trim.setColorAt(i,color.setHex(c))
 })
 trim.name='Trades Hall · inlaid reveals'
 trim.raycast=()=>{}
 block.add(trim)
}

// The casing sits forward of the measured sight edge. Its small gold line
// belongs to the display model. None of it changes the room footprints.
function casing(block){
 const pieces=[],shape=new T.BoxGeometry()
 const box=(x,y,z,w,h,l,c)=>pieces.push([x,y,z,w,h,l,c])
 for(const [,x,a,b,lo,hi] of sights){
   const s=Math.sign(x),z=(a+b)/2,y=(lo+hi)/2,L=b-a,H=hi-lo
   for(const [step,depth,width,off,tone] of [
      [.020,.046,.195,.003,0x604535],[.038,.062,.163,.025,0xcdb28e],
      [.085,.054,.109,.020,0x6e5136],[.114,.030,.044,.019,0xc19755],
      [.070,.15,.030,.145,0xe0c3a0]
   ]){
     const u=x+s*step,t=off+width/2
     for(const end of [-1,1]){
       box(u,y,z+end*(L/2+t),depth,H+2*off,width,tone)
       box(u,y+end*(H/2+t),z,depth,width,L+4*off+2*width,tone)
     }
   }
   box(x+s*.097,hi+.24,z,.25,.106,L+.53,0xdab997)
   box(x+s*.146,hi+.307,z,.31,.048,L+.626,0xe3c9a7)
   box(x+s*.151,lo-.091,z,.325,.117,L+.415,0xc8a785)
   box(x+s*.181,lo-.016,z,.395,.049,L+.47,0xe0c9ac)
 }
 for(const [x,z0,z1,h] of [[15.475,-5.933,6.45,7.205],[-15.605,-5.933,8.25,7.205],
     [15.475,6.47,19.228,11.09]]){
   box(x+Math.sign(x)*.041,h-.108,(z0+z1)/2,.152,.176,z1-z0,0xb6997e)
   box(x+Math.sign(x)*.064,h-.027,(z0+z1)/2,.24,.067,z1-z0,0xdabf9f)
 }
 // Close the narrow seam where the front and party-wall models meet.
 for(const x of [15.365,-15.495]){
   for(let i=0;i<28;i++){
     const h=.382,wy=-3.754+(i+.5)*h
     box(x,wy,-6.055,.238,h-.004,.329,i%2?0xc0a17f:0xbfa589)
   }
   box(x,7.002,-6.041,.239,.121,.35,0xc3a889)
 }
 const mat=new T.MeshStandardMaterial({roughness:.73})
 const trim=new T.InstancedMesh(shape,mat,pieces.length)
 const m=new T.Matrix4(),color=new T.Color()
 pieces.forEach(([x,y,z,w,h,l,c],i)=>{
   trim.setMatrixAt(i,m.makeScale(w,h,l).setPosition(x,y,z))
   trim.setColorAt(i,color.setHex(c))
 })
 trim.name='Trades Hall · section mouldings'
 trim.receiveShadow=trim.castShadow=true
 block.add(trim)
}

// Only close the back of the view. Never lay a flat picture over the opening.
// The backs lie inside the shell, clear of the moving entrance doors.
function returns(id,group){
 const pieces=[]
 function box(x,y,z,w,h,l,c){pieces.push([x,y,z,w,h,l,c])}
 const plaster=0xe2cfb2,timber=0x805535
 if(id==='robert-adam'){
   box(8.4,-.78,.45,12.9,.084,12.55,plaster)
   box(11.2,-.245,11.3,6.6,.08,10.3,plaster)
   box(10.91,-1.95,16.37,7.42,2.75,.13,plaster)
   box(8.08,-1.92,11.42,.12,2.67,8.73,plaster)
   box(3.24,-2.54,.126,.12,2.26,1.98,timber)
   for(const pos of [-.218,.477]){
     box(3.315,-2.586,pos,.045,2.054,.677,0x704129)
     for(const y of [-3.045,-2.132])box(3.344,y,pos,.043,.78,.49,0x955c38)
     box(3.38,-2.674,pos+(pos>0?-.255:.255),.07,.069,.063,0xb88f59)
   }
   box(11.3,-2.38,6.09,7.03,3.0,.08,plaster)
   box(11.38,-3.066,12.4,6.9,.05,7.74,timber)
 }else if(id==='reception'){
   box(-7.36,.268,15.25,9.87,.104,6.64,plaster)
   box(-8.1,-.15,9.19,8.4,.70,6.47,plaster)
   box(-7.29,-1.395,6.044,9.86,3.3,.13,plaster)
   box(-7.05,-1.395,18.618,10.07,3.33,.104,plaster)
   box(-7.33,-2.982,12.334,10.3,.112,12.31,timber)
   box(-2.35,-1.36,12.35,.1,3.2,12.7,plaster)
 }else if(id==='saloon'){
   box(7.019,3.68,17.35,.142,3.26,2.271,plaster)
   box(7.052,3.68,7.53,.128,3.26,2.21,plaster)
   box(10.923,5.522,12.5,7.555,.103,12.4,plaster)
   box(6.38,2.71,12.47,.082,5.63,12.3,0x9ca8b9)
 }else if(id==='south'||id==='north'){
   const sign=id==='south'?1:-1
   box(sign*8.59,10.387,0,4.32,.099,11.89,plaster)
   box(sign*6.52,8.93,0,.084,2.94,11.9,plaster)
 }
 if(!pieces.length)return
 const geo=new T.BoxGeometry()
 const material=new T.MeshBasicMaterial({color:0xead9c9})
 const fill=new T.InstancedMesh(geo,material,pieces.length)
 const m=new T.Matrix4(),colour=new T.Color()
 pieces.forEach(([x,y,z,w,h,l,c],i)=>{
   fill.setMatrixAt(i,m.makeScale(w,h,l).setPosition(x,y,z))
   fill.setColorAt(i,colour.setHex(c).multiplyScalar(.51))
 })
 fill.raycast=()=>{}
 fill.name=id+' · internal returns'
 group.add(fill)
}

const footprints=[[2,-6.5,13,23],[6,6,9,13],[6,-6,5,12],
 [-11,-5.4,22,10.8],[-12.4,6,10.4,13],[-11,-6,5,12]]
const ranges={'robert-adam':[-3.62,-.82,1],saloon:[-.043,5.472,1],south:[7.505,10.34,1],
  'grand-hall':[0,6.70,-1],reception:[-2.914,.212,-1],north:[7.505,10.31,-1]}
export function mountSections(block,{geometry,map,light,bare}){
 const rooms=new Map(),night={value:0}
 casing(block)
 liners(block,night)
 for(const [id,extent] of Object.entries(ranges)){
   const page=rooms.size
   const group=new T.Group(),material=new T.ShaderMaterial({
     uniforms:{imageMap:{value:map},floorLight:{value:light},
       footprint:{value:new T.Vector4(...footprints[page])},page:{value:new T.Vector2(page%3,Math.floor(page/3))},
       night,tableSite:{value:Array.from({length:8},()=>new T.Vector3(100,100,0))},power:{value:1},attention:{value:0},bounds:{value:new T.Vector3(...extent)}},
     vertexShader,fragmentShader,side:T.DoubleSide
   })
   group.name=id+' · city section'
   const room=new T.Mesh(geometry.get(id),material)
   room.raycast=()=>{}
   room.name=id+' · room model'
   group.add(room)
   returns(id,group)
   let tables
   if(geometry.has(id+'-table')){
     tables=new T.InstancedMesh(geometry.get(id+'-table'),material,id==='saloon'?3:8)
     tables.raycast=()=>{}
     group.add(tables)
   }
   block.add(group)
   rooms.set(id,{group,tables,uniforms:material.uniforms})
 }
 return {
   roomAt,
   highlight(key){
     let changed=false
     for(const [id,{uniforms}] of rooms){
       const value=id===key?1:0
       if(value!==uniforms.attention.value){uniforms.attention.value=value;changed=true}
     }
     return changed
   },
   arrange(furniture,layout,levels){
     const mat=new T.Matrix4()
     for(const [id,{tables,uniforms}] of rooms){
       if(id==='reception'){
         // The chair banks, aisle and floristry are the last batch.
         // Change the contact bake with it, so no chair ghosts remain.
         const g=geometry.get(id)
         g.setDrawRange(0,furniture?g.index.count:g.index.count-82491)
         uniforms.floorLight.value=furniture?light:bare
         uniforms.page.value.x=furniture?1:-1
       }
       const values=levels?.[id]
       uniforms.power.value=values?.length?values.reduce((v,n)=>v+n,0)/values.length:1
       if(!tables)continue
       const placements=id==='saloon'?[8.78,12.53,16.28].map(z=>({x:10.86,z,angle:0})):layout
       tables.visible=!!furniture
       placements.forEach(({x,z,angle},i)=>tables.setMatrixAt(i,mat.makeRotationY(angle).setPosition(x,ranges[id][0]+.004,z)))
       placements.forEach(({x,z},i)=>uniforms.tableSite.value[i].set(x,z,furniture?(id==='saloon'?.48:1.06):0))
       tables.instanceMatrix.needsUpdate=true
       tables.computeBoundingSphere()
     }
   },
   update(eye,dusk){
     night.value=dusk
     for(const [id,{group}] of rooms){
       group.visible=eye.x*ranges[id][2]>(id==='north'||id==='south'?11.69:15.46)
     }
   }
 }
}
