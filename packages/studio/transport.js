import * as T from './vendor/three.module.js'
import {fixtures} from './fixtures.js'

// Architectural lighting in stationary survey coordinates, in metres. Only
// the weights change during a fade. The immutable geometry of the envelope
// is used even when its wall has been cut away for the camera.
const LIMIT=20, AZ=512, PI=Math.PI, HDR=1.25, cache=new Map()
const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x))
const lum=(r,g,b)=>.2126*r+.7152*g+.0722*b

// Planckian-locus xy fit, XYZ to linear sRGB, Y-normalized. The display is
// partially adapted to tungsten, rather than fully balanced to D65.
function luminousRGB(cct){
 const t=1000/clamp(cct,2000,10000)
 const x=t>.25?((-.2661239*t-.2343589)*t+.8776956)*t+.17991:
   ((-3.0258469*t+2.1070379)*t+.2226347)*t+.24039
 const y=t>.45?((-1.1063814*x-1.3481102)*x+2.18555832)*x-.20219683:
   t>.25?((-.9549476*x-1.37418593)*x+2.09137015)*x-.16748867:
   ((3.081758*x-5.8733867)*x+3.75112997)*x-.37001483
 const X=x/y,Z=(1-x-y)/y
 return [3.2404542*X-1.5371385-.4985314*Z,-.969266*X+1.8760108+.041556*Z,
   .0556434*X-.2040259+1.0572252*Z].map(v=>.38+.62*Math.max(0,v))
}

// A source's low-frequency equivalent. Photometric inputs are estimates.
// Profiles are analytical, not manufacturer measurements. The 105 lux
// reference sets the camera exposure, not a reported illuminance.
function equivalent(f,hall){
 const {p,n,r,kind}=f
 const [x,y,z]=p, [rx,ry,rz]=r
 const panel=kind==='cove'&&rx+ry+rz<.001
 const pendant=kind==='pendant'||(kind==='wall'&&!f.wall)
 const line=kind==='cove'&&!panel&&Math.max(rx,rz)>.24
 const spot=!panel&&!line&&!pendant&&Math.abs(n[1])>.8
 const type=panel?4:line?2:spot?3:pendant?1:0
 const extent=panel?Math.sqrt(f.lumens/390):line?(rx>=rz?rx:-rz):0
 const radius=panel?Math.max(.8,extent):pendant?clamp(Math.max(rx,rz),.2,1.16):line?.31:.325
 const exposure=hall&&pendant?.63:1
 const cd=f.lumens/(4*PI)
 const col=luminousRGB(f.kelvin).map(c=>c*exposure*cd/105)
 return {x,y,z,type,r2:radius*radius,extent,n,r,col}
}

// Radial visibility profile of the extruded room footprint. The L1 angular
// parameter covers four quadrants continuously without atan on the GPU.
function footprint(path){
 let sum=0
 const edges=[]
 for(let i=0;i<path.length;i++){
   const a=path[i], b=path[(i+1)%path.length]
   const dx=b[0]-a[0],dz=b[1]-a[1],len=Math.hypot(dx,dz)
   if(len<1e-6)continue
   sum+=a[0]*b[1]-a[1]*b[0]
   edges.push({x:a[0],z:a[1],dx,dz,nx:-dz/len,nz:dx/len})
 }
 if(sum<0)for(const e of edges){e.nx*=-1;e.nz*=-1}
 return edges
}
function within(edges,x,z){
 let yes=false
 for(const e of edges){
   if((e.z>z)!==(e.z+e.dz>z)&&x<e.x+(z-e.z)*e.dx/e.dz)yes=!yes
 }
 return yes
}
function intersect(edges,x,z,dx,dz,hit){
 hit.distance=64
 for(const e of edges){
   const cross=dx*e.dz-dz*e.dx
   if(Math.abs(cross)<1e-8)continue
   const u=((e.x-x)*dz-(e.z-z)*dx)/cross
   if(u<0||u>1)continue
   const t=((e.x-x)*e.dz-(e.z-z)*e.dx)/cross
   if(t>1e-5&&t<hit.distance){hit.distance=t;hit.nx=e.nx;hit.nz=e.nz}
 }
}
function profile(edges,l,map,i){
 const hit={}
 const depths=l.depths=new Float32Array(AZ)
 // Fixtures recessed behind the room boundary cast from the visible side.
 let x=l.x,z=l.z
 for(let step=.025;step<.51;step+=.05){
   if(within(edges,x,z))break
   x=l.x+step*l.n[0];z=l.z+step*l.n[2]
 }
 const valid=within(edges,x,z)&&l.type!==2&&l.type!==4
 for(let j=0;j<AZ;j++){
   const q=4*(j+.5)/AZ
   let dx=q>2?3-q:q-1, dz=q>2?Math.max(2-q,q-4):Math.min(q,2-q)
   const len=Math.sqrt(dx*dx+dz*dz)
   dx/=len;dz/=len
   // Parameter runs from -X through +Z to +X then -Z and back to -X.
   if(valid)intersect(edges,x,z,dx,dz,hit)
   const metres=depths[j]=valid?Math.min(31.99,hit.distance+Math.hypot(x-l.x,z-l.z)):31.99
   const packed=Math.round(metres*2048)
   map.set([packed>>8,packed&255,0,255],4*(i*AZ+j))
 }
}
function depth(l,x,z){
 const u=x/Math.max(1e-7,Math.abs(x)+Math.abs(z))
 return l.depths[Math.floor((z<0?3-u:1+u)*(AZ/4))&(AZ-1)]
}

// Same profile used for the diffuse pass as for architectural patch samples.
function irradiance(l,x,y,z,nx,ny,nz){
 let dx=l.x-x,dy=l.y-y,dz=l.z-z
 if(l.type===2){
   if(l.extent>0)dx-=clamp(dx,-l.extent,l.extent)
   else dz-=clamp(dz,l.extent,-l.extent)
 }
 const incidence=nx*dx+ny*dy+nz*dz
 if(incidence<=0)return 0
 const reach=depth(l,-dx,-dz)+.15
 if(dx*dx+dz*dz>reach*reach)return 0
 const q=dx*dx+dy*dy+dz*dz
 const inv=1/Math.sqrt(q+.0001),v=dy*inv
 const aim=-(dx*l.n[0]+dy*l.n[1]+dz*l.n[2])*inv
 const profile=l.type===0?.24+.47*Math.max(aim,0)+1.24*v*v:
   l.type===1?.79+.48*Math.max(v,0):l.type===2?.52+.48*Math.max(aim,0):
   l.type===3?.08+5.2*Math.max(aim,0)**2:2.6
 const den=q+l.r2+(l.type===2?Math.abs(l.extent)*1.38*Math.sqrt(q+l.r2):0)
 return profile*incidence*inv/den
}

// First-order diffuse transport. Integrate the clamped cosine over a
// spherical Fibonacci quadrature at each interior probe. Columns of the
// transfer matrix are individual lighting circuits. L0 uses RGB. The three
// directional terms use luminance. Propagate the result once more through
// the same surfaces for a second reflection. No camera-space dependencies.
const RAYS=48
const quadrature=Array.from({length:RAYS},(_,i)=>{
 const vy=2*(i+.5)/RAYS-1,az=2.399963229728653*(i+.32),h=Math.sqrt(1-vy*vy)
 return [h*Math.sin(az),vy,h*Math.cos(az)]
})
function bake(id,d,lights,profiles){
 // The landing is a separate plan polygon. Its two arms are open to the
 // stairwell, so trace their shared outer boundary for the upper lamps.
 const path=d.path,landing=d.landing
 const envelope=id==='stairs'&&landing?.length===8&&path.length===8?
   [path[0],path[1],[path[1][0],landing[1][1]],...landing.slice(1,6),
    path[3],path[4],path[5],path[6],landing[0],[path[0][0],landing[0][1]]]:path
 const edges=footprint(envelope)
 lights.forEach((l,i)=>profile(edges,l,profiles,i))
 const width=d.w,length=d.l,height=d.h+(id==='grand-hall'?1.18:0)
 const nx=clamp(Math.ceil(width/1.44),4,13),ny=clamp(Math.ceil(height/1.46),3,5)
 const nz=clamp(Math.ceil(length/1.44),4,13),size=nx*ny*nz
 const sx=width/nx,sy=height/ny,sz=length/nz
 const low=[d.x-width/2+sx*.5,d.floor+sy*.5,d.z-length/2+sz*.5]
 const high=[sx*(nx-1),sy*(ny-1),sz*(nz-1)]
 const probes=[],outside=[],links=[]
 const columns=lights.map(()=>new Float32Array(size*6))
 const rug=['north','south','lady','deacon'].includes(id)
 const panelled=['grand-hall','foyer','saloon','deacon','lady'].includes(id)
 const floor=rug?[.137,.153,.173]:id==='stairs'?[.43,.36,.28]:[.31,.146,.073]
 const wall=panelled?[.46,.285,.182]:[.62,.506,.41],ceiling=[.76,.708,.622]
 const dado=panelled?[.22,.086,.039]:wall
 for(let k=0;k<nz;k++)for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
   const x=low[0]+i*sx,y=low[1]+j*sy,z=low[2]+k*sz
   const ix=i+nx*(j+ny*k)
   if(within(edges,x,z))probes.push([x,y,z,ix])
   else outside.push([x,y,z,ix])
 }
 // Extend nearest valid samples to the rim. Trilinear filtering across the
 // last half cell then retains the correct energy at visible surfaces.
 const redirect=new Int32Array(size)
 for(let i=0;i<size;i++)redirect[i]=i
 for(const [x,y,z,ix] of outside){
   let best=Infinity
   for(const p of probes){
     const dist=(p[0]-x)**2+(p[1]-y)**2+(p[2]-z)**2
     if(dist<best){best=dist;redirect[ix]=p[3]}
   }
 }
 const hit={}
 for(const [x,y,z,ix] of probes){
   const pack=[]
   for(const [u,v,w] of quadrature){
     intersect(edges,x,z,u,w,hit)
     const vertical=((v>0?d.floor+height:d.floor)-y)/v
     const flat=vertical<=hit.distance
     const dist=flat?vertical:hit.distance
     const a=flat?0:hit.nx,b=flat?(v>0?-1:1):0,c=flat?0:hit.nz
     const px=x+dist*u,py=y+dist*v,pz=z+dist*w
     const reflect=flat?(v>0?ceiling:floor):(py<d.floor+1.46?dado:wall)
     const cell=clamp(Math.round((px-low[0])/sx),0,nx-1)+
       nx*(clamp(Math.round((py-low[1])/sy),0,ny-1)+ny*clamp(Math.round((pz-low[2])/sz),0,nz-1))
     pack.push([6*redirect[cell],a,b,c,reflect])
     for(let j=0;j<lights.length;j++){
       const lamp=lights[j],acc=columns[j],rgb=lamp.col
       const intensity=irradiance(lamp,px,py,pz,a,b,c)
       if(intensity>0){
         // Bound singular contributions of very close, finite luminous patches.
         const m=Math.min(intensity,2.8/Math.max(.01,rgb[0]))/RAYS
         const r=m*reflect[0]*rgb[0],g=m*reflect[1]*rgb[1],bb=m*reflect[2]*rgb[2]
         const o=6*ix,directional=lum(r,g,bb)*1.65
         acc[o]+=r;acc[o+1]+=g;acc[o+2]+=bb
         acc[o+3]+=directional*u;acc[o+4]+=directional*v;acc[o+5]+=directional*w
       }
     }
   }
   links.push(pack)
 }
 for(const target of columns){
   const first=target.slice()
   for(let i=0;i<probes.length;i++){
     const o=6*probes[i][3],pack=links[i]
     let r=0,g=0,b=0
     for(let j=0;j<RAYS;j++){
       const [k,a,h,c,rho]=pack[j]
       const m=lum(first[k],first[k+1],first[k+2])
       const hemi=clamp(1+(a*first[k+3]+h*first[k+4]+c*first[k+5])/(m+.0001),0,2)
       r+=rho[0]*hemi*first[k];g+=rho[1]*hemi*first[k+1];b+=rho[2]*hemi*first[k+2]
     }
     target[o]+=r/RAYS;target[o+1]+=g/RAYS;target[o+2]+=b/RAYS
   }
   for(const p of outside)target.copyWithin(6*p[3],6*redirect[p[3]],6*redirect[p[3]]+6)
 }
 return {columns,size,nx,ny,nz,low,high,combined:new Float32Array(size*6)}
}

function filter(map){
 map.minFilter=map.magFilter=T.LinearFilter
 map.generateMipmaps=false
 map.needsUpdate=true
 return map
}
function fresh(id){
 const lights=(fixtures[id]||[]).map(f=>equivalent(f,id==='grand-hall'))
 if(lights.length>LIMIT)throw Error('Too many lighting circuits in '+id)
 const vector=()=>({value:new Float32Array(4*LIMIT)})
 const tex=filter(new T.DataTexture(new Uint8Array(AZ*LIMIT*4).fill(255),AZ,LIMIT))
 tex.wrapS=T.RepeatWrapping
 const u={
   pendantAtlas:{value:null},pendantCount:{value:0},pendantPlan:{value:new T.Vector4()},pendantParams:{value:new T.Vector2()},
   lampCount:{value:lights.length},lampPosition:vector(),lampAxis:vector(),lampColour:vector(),lampBounds:vector(),
   lampLevel:{value:new Float32Array(LIMIT).fill(1)},
   lampHouse:{value:lights.length?1:0},lampHall:{value:id==='grand-hall'?1:0},
   lampAdam:{value:id==='robert-adam'?1:0},lampMask:{value:tex},
   lampVolume:{value:filter(new T.Data3DTexture(new Uint8Array(8),2,1,1))},
   lampLow:{value:new Float32Array(3)},lampScale:{value:new Float32Array(3)}
 }
 lights.forEach((l,i)=>{
   u.lampPosition.value.set([l.x,l.y,l.z,l.r2],4*i)
   u.lampAxis.value.set([...l.n,l.extent],4*i)
   u.lampColour.value.set([...l.col,l.type],4*i)
   u.lampBounds.value.set([...l.r,0],4*i)
 })
 const slot={u,lights,prior:new Float32Array(LIMIT).fill(-1)}
 cache.set(id,slot)
 return slot
}

export function practicalUniforms(id,d){
 const s=cache.get(id)||fresh(id),u=s.u
 if(!s.grid&&d?.path&&s.lights.length){
   const grid=s.grid=bake(id,d,s.lights,u.lampMask.value.image.data)
   const {size,nx,ny,nz}=grid
   u.lampMask.value.needsUpdate=true
   u.lampVolume.value.dispose()
   u.lampVolume.value=filter(new T.Data3DTexture(new Uint8Array(8*size),2*nx,ny,nz))
   u.lampLow.value.set(grid.low)
   u.lampScale.value.set(grid.high.map(v=>1/v))
   s.prior.fill(-1)
   refreshPractical(id)
 }
 return u
}

// No relighting pass or reallocation during interaction. One small atlas
// holds the irradiance probes for this room at the current dimmer settings.
export function refreshPractical(id){
 const {u,grid,prior,lights}=cache.get(id)||fresh(id)
 const levels=u.lampLevel.value
 let dirty=false,energy=0,possible=0
 for(let i=0;i<lights.length;i++){
   const a=levels[i]=Number.isFinite(levels[i])?clamp(levels[i]):0
   const weight=Math.sqrt(fixtures[id][i].lumens)
   energy+=weight*a;possible+=weight
   if(prior[i]!==a)dirty=true
   prior[i]=a
 }
 u.lampHouse.value=energy/(possible||1)
 if(!dirty||!grid)return
 const {columns,combined,nx,size}=grid,data=u.lampVolume.value.image.data
 combined.fill(0)
 for(let j=0;j<columns.length;j++){
   const c=columns[j],a=levels[j]
   if(a<=0)continue
   for(let i=0;i<combined.length;i++)combined[i]+=a*c[i]
 }
 for(let i=0;i<size;i++){
   const o=6*i,t=4*(i+nx*Math.floor(i/nx)),k=t+4*nx
   const m=lum(combined[o],combined[o+1],combined[o+2])
   const norm=80/(m+.0001)
   for(let c=0;c<3;c++){
     data[t+c]=Math.round(255*Math.sqrt(clamp(combined[o+c]/HDR)))
     data[k+c]=Math.round(clamp(128+combined[o+c+3]*norm,0,255))
   }
   data[t+3]=data[k+3]=255
 }
 u.lampVolume.value.needsUpdate=true
}

// Single variable-length loop, avoiding separate programs for different
// fixture sets or dimmer combinations. All coordinates are unshifted metres.
export const bounceGLSL=`vec3 bouncedLight(vec3 p,vec3 n){
 vec3 cells=vec3(textureSize(lampVolume,0))*vec3(.5,1.,1.);
 vec3 f=clamp((p+n*.13-lampLow)*lampScale,0.,1.);
 vec3 uvw=((cells-1.)*f+.5)/cells;
 uvw.x*=.5;
 vec3 base=textureLod(lampVolume,uvw,0.).rgb;
 vec3 axis=textureLod(lampVolume,uvw+vec3(.5,0.,0.),0.).rgb;
 return ${HDR}*base*base*clamp(1.+dot(n,(axis*255.-128.)/80.),.12,2.24);
}
`
export const practicalGLSL=`
uniform int lampCount;
uniform vec4 lampPosition[20],lampAxis[20],lampColour[20],lampBounds[20];
uniform float lampLevel[20],lampHouse,lampHall,lampAdam;
uniform highp sampler2D lampMask;
uniform highp sampler3D lampVolume;
uniform vec3 lampLow,lampScale;

#ifndef SURVEY_STONE
uniform highp sampler2D pendantAtlas;
uniform int pendantCount;
uniform vec4 pendantPlan;  // plan centre xz, floor height, inverse tile width
uniform vec2 pendantParams; // pixels / metre, cloth height above floor
float chandelierVisibility[5];
bool readPendants=false;
float pendantVisibility(int i){
 return readPendants&&i<pendantCount?chandelierVisibility[min(i,4)]:1.;
}
void preparePendants(vec3 p){
 float y=p.y-pendantPlan.z;
 float top=pendantParams.y;
 if(pendantCount==0||y<-.02||y>=top+.17||lampHouse<=0.)return;
 readPendants=true;
 for(int i=0;i<pendantCount;i++){
   chandelierVisibility[i]=1.;
   if(lampLevel[i]<=0.)continue;
   vec4 src=lampPosition[i];
   float height=src.y-p.y;
   vec2 projected=p.xz+(p.xz-src.xz)*(y/height);
   vec2 loc=.5+(projected-pendantPlan.xy)*pendantPlan.w*vec2(1.,2.);
   vec2 border=min(loc,1.-loc);
   float margin=min(border.x,border.y*.5);
   if(margin<.008)continue;
   vec2 uv=(loc+vec2(i%2,i/2))/vec2(2.,3.);
   // Width projected onto the atlas plane at each interval's mean height.
   // Matching the variance of a projected disc (r²/4 along either axis)
   // against box mipmaps plus bilinear reconstruction (texel²/4)
   // gives a filter width close to the projected radius.
   vec4 b=vec4(.052,.421,top-.062,top+.155);
   vec4 spread=max(b-y,.0)*((src.y-pendantPlan.z)/height)*1.02*sqrt(src.w)/
                 max(vec4(.2),src.y-pendantPlan.z-b);
   float edgeLod=floor(log2(max(1.,margin*pendantParams.x/pendantPlan.w)));
   vec4 lod=clamp(log2(max(vec4(1.),spread*pendantParams.x)),0.,min(5.,edgeLod));
   vec4 opacity=vec4(0.);
   if(y<.135){
     float leg=textureLod(pendantAtlas,uv,max(.88,lod.r)).r;
     opacity.r=leg*(1.-smoothstep(.012,.135,y));
   }
   if(y<.5){
     float chair=textureLod(pendantAtlas,uv,lod.g).g;
     opacity.g=chair*(1.-smoothstep(.29,.433,y));
   }
   if(y<top){
     float linen=textureLod(pendantAtlas,uv,lod.b).b;
     opacity.b=linen*(1.-smoothstep(top-.17,top-.027,y));
   }
   float trim=textureLod(pendantAtlas,uv,lod.a).a;
   opacity.a=trim*(1.-smoothstep(top+.004,top+.09,y));
   // Neighbouring drape bands are correlated, but a separate chair leg
   // in front of a partially hidden seat still contributes to absorption.
   float primary=max(max(opacity.r,opacity.g),max(opacity.b,opacity.a));
   vec4 t=1.-opacity;
   float cover=mix(primary,1.-t.r*t.g*t.b*t.a,.65);
   float fade=smoothstep(.008,.032,margin);
   // The atlas records coverage, not the identity of the nearest surface.
   // At a hanging cloth it can see the receiver itself in successive bands.
   // Trust it on the floor and again on the tabletop, where the raised
   // settings are separate. Hand off to local horizon shading in between.
   float base=1./(1.+115.*max(0.,y)*max(0.,y));
   float places=smoothstep(top-.045,top+.003,y);
   float confidence=.036+.964*max(base,places);
   chandelierVisibility[i]=1.-cover*fade*.92*confidence;
 }
}
#endif
float houseLevel(){return lampHouse;}

float emitterLevel(vec3 p,vec2 wall){
 float nearest=1.e8,power=1.;
 for(int i=0;i<lampCount;i++){
   if(lampColour[i].a>3.5)continue;
   // Mouldings meet exactly at corners. Use the wall owning the mesh
   // to keep coincident vertices on independent dimmer channels.
   if(lampColour[i].a==2.&&dot(wall,lampAxis[i].xz)>-.5&&dot(wall,wall)>.5)continue;
   vec3 v=abs(p-lampPosition[i].xyz);
   vec3 miss=max(v-lampBounds[i].xyz,vec3(0.));
   float err=dot(miss,miss)+.000002*dot(v,v);
   if(err<nearest){nearest=err;power=lampLevel[i];}
 }
 // The exit signs are not dimmable luminaires.
 if(lampAdam>.5&&nearest>.05)return 1.;
 return power;
}
float emitterLevel(vec3 p){return emitterLevel(p,vec2(0.));}
${bounceGLSL}
vec3 practicalLight(vec3 p,vec3 n,vec3 eye,float roughness,out vec3 highlights){
 highlights=vec3(0.);
 if(lampHouse<=0.)return vec3(0.);
 vec3 irradiance=bouncedLight(p,n);
 float a=max(.045,roughness*roughness),nv=clamp(dot(n,eye),.025,1.);
 for(int i=0;i<lampCount;i++){
   float power=lampLevel[i];
   if(power<=0.)continue;
   vec4 source=lampPosition[i],axis=lampAxis[i],colour=lampColour[i];
   vec3 ray=source.xyz-p;
   float kind=colour.w;
   bool strip=kind==2.;
   if(strip){
     if(axis.w>0.)ray.x-=clamp(ray.x,-axis.w,axis.w);
     else ray.z-=clamp(ray.z,axis.w,-axis.w);
   }
   float d2=dot(ray,ray);
   float invD=inversesqrt(d2+.0001);
   vec3 l=ray*invD;
   float nl=dot(l,n);
   if(kind!=4.&&nl<=0.)continue;
   float v=l.y,aim=max(0.,-dot(l,axis.xyz));
   float gain=.79+.48*max(0.,v);
   if(kind==0.){
     // Warm up/down opal sconce. The narrow lobe is scattered by its rim.
     float rim=1.-smoothstep(.02,.095,abs(abs(v)-.89));
     gain=.24+.47*aim+1.24*v*v+.26*rim;
   }else if(strip)gain=.52+.48*aim;
   else if(kind==3.)gain=.08+5.2*aim*aim;
   else if(kind==4.){gain=2.6;nl=.31+.69*max(0.,nl);}
   float den=d2+source.w;
   if(strip)den+=abs(axis.w)*1.38*sqrt(den);
   else if(kind!=4.){
     vec2 d=-ray.xz;
     float u=d.x/max(.0001,abs(d.x)+abs(d.y));
     vec2 uv=vec2((d.y<0.?3.-u:1.+u)*.25,(float(i)+.5)*.05);
     float reach=dot(textureLod(lampMask,uv,0.).rg,vec2(256.,1.))*(255./2048.);
     gain*=1.-smoothstep(reach+.015,reach+.285,length(d));
   }
#ifndef SURVEY_STONE
   if(kind==1.)gain*=pendantVisibility(i);
#endif
   vec3 lit=colour.rgb*(power*gain*nl/den);
   irradiance+=lit;
   // Finite angular emitter size broadens the dielectric GGX highlight.
   // Hall pendants are already reflected by their native point lights.
   if(kind!=4.&&!(kind==1.&&lampHall>.5)&&roughness<.8){
     vec3 h=eye+l;
     float nh=clamp(dot(n,h)*inversesqrt(dot(h,h)+.00001),0.,1.);
     float width=min(1.,a*a+.32*source.w/den);
     float term=nh*nh*(width-1.)+1.;
     float visibility=1./max(.08,2.*(nl+nv));
     highlights+=lit*min(.74,.04*visibility*width/(term*term));
   }
 }
 return irradiance;
}
vec3 practicalLight(vec3 p,vec3 n){
 vec3 unused;
 return practicalLight(p,n,n,1.,unused);
}
`

// Cache the four height intervals of the *actual* banquet geometry in each
// fixture's light space. A channel stores fractional coverage after mip
// filtering, so a chair leg can retain its narrow contact penumbra even
// close to the wider, softer shadow of the table. No per-chair fragment loop.
const banquetVertex=`
 uniform vec3 fromLamp;
 uniform vec4 platter;
 varying float overFloor;
 void main(){
   vec4 local=vec4(position,1.);
   #ifdef USE_INSTANCING
    local=instanceMatrix*local;
   #endif
   vec3 world=(modelMatrix*local).xyz;
   overFloor=world.y-platter.z;
   // Perspective onto y=floor. Keep homogeneous w so height interpolates
   // correctly along the rays of lights offset from the table.
   float w=max(.01,fromLamp.y-world.y);
   vec2 plane=(world.xz-platter.xy)*w+(world.xz-fromLamp.xz)*overFloor;
   gl_Position=vec4(plane*platter.w*vec2(1.,2.),0.,w);
 }`
const banquetFragment=`
 varying float overFloor;
 uniform float clothHeight;
 void main(){
   // Lowest layer covers the feet, next the seat and stretcher, then
   // the cloth and rails. Keep settings on their own layer above the linen.
   vec3 band=step(vec3(.136,.51,clothHeight+.009),vec3(overFloor));
   float raised=smoothstep(clothHeight+.014,clothHeight+.092,overFloor);
   gl_FragColor=vec4(1.-band.x,band.x-band.y,band.y-band.z,band.z*raised);
 }`

// Keep the native point-light speculars and the finite chandelier lobes
// in register. The five native point sources are in Hall fixture order.
// Three expands the indexed references inside its light-unroll pragma.
export function pendantLighting(source){
 const token='getPointLightInfo( pointLight, geometryPosition, directLight );'
 const chunk=T.ShaderChunk.lights_fragment_begin.replace(token,token+`
   #if UNROLLED_LOOP_INDEX < 5
    if(lampHall>.5)directLight.color*=pendantVisibility(UNROLLED_LOOP_INDEX);
   #endif`)
 return source.replace('#include <lights_fragment_begin>','preparePendants(physical);\n'+chunk)
}

export function pendantPass(gl,scene,compact=false){
 const limit=gl.capabilities.maxTextureSize
 const cell=Math.min(compact?768:1792,Math.floor(limit/128)*64)
 const camera=new T.OrthographicCamera(-42,42,42,-42,.01,64)
 camera.up.set(0,0,1);camera.position.set(0,24,0);camera.lookAt(0,0,0)
 camera.layers.set(6)
 const fromLamp={value:new T.Vector3()},platter={value:new T.Vector4()},clothHeight={value:.764}
 const mask=new T.ShaderMaterial({side:T.DoubleSide,depthWrite:false,depthTest:false,
   transparent:true,forceSinglePass:true,blending:T.CustomBlending,blendEquation:T.MaxEquation,
   blendSrc:T.OneFactor,blendDst:T.OneFactor,toneMapped:false,
   uniforms:{fromLamp,platter,clothHeight},vertexShader:banquetVertex,fragmentShader:banquetFragment})
 let prior=new Float64Array(0)
 const savedColour=new T.Color()
 let atlas,owner,active,drawn
 function invalidate(){owner=null}
 gl.domElement?.addEventListener?.('webglcontextrestored',invalidate)
 return d=>{
   const hall=d?.id==='grand-hall',count=hall?5:d?.id==='saloon'?2:0
   if(active&&active!==d){practicalUniforms(active.id).pendantCount.value=0;active=null}
   if(!count)return
   const u=practicalUniforms(d.id,d)
   active=d
   const tables=d.tables
   if(!tables?.length||!d.form.visible||!d.root.visible||d.stage.value<.995||cell<256){
     u.pendantCount.value=0;return
   }
   let dirty=owner!==d||drawn!==tables||prior.length!==tables.length*6,shown=false
   if(prior.length!==tables.length*6)prior=new Float64Array(tables.length*6)
   for(let i=0;i<tables.length;i++){
     const t=tables[i],p=t.position,k=i*6
     if(t.visible)shown=true
     if(prior[k]!==p.x||prior[k+1]!==p.y||prior[k+2]!==p.z||prior[k+3]!==t.rotation.y||
        prior[k+4]!==t.scale.x||prior[k+5]!==+t.visible){
       dirty=true
       prior[k]=p.x;prior[k+1]=p.y;prior[k+2]=p.z
       prior[k+3]=t.rotation.y;prior[k+4]=t.scale.x;prior[k+5]=+t.visible
     }
   }
   if(!shown){u.pendantCount.value=0;owner=null;return}
   if(dirty){
     owner=null;u.pendantCount.value=0
     atlas??=new T.WebGLRenderTarget(2*cell,3*cell/2,{depthBuffer:false,
       minFilter:T.LinearMipmapLinearFilter,magFilter:T.LinearFilter,generateMipmaps:true})
     const previousTarget=gl.getRenderTarget(),previousMaterial=scene.overrideMaterial
     const previousAuto=gl.autoClear,previousAlpha=gl.getClearAlpha()
     const previousShadows=gl.shadowMap.needsUpdate
     gl.getClearColor(savedColour)
     const span=Math.max(d.w,d.l*2)+3.2
     const top=(hall?.76:1.05)+.004
     platter.value.set(d.x,d.z,d.floor,2/span)
     clothHeight.value=top
     u.pendantPlan.value.set(d.x,d.z,d.floor,1/span)
     u.pendantParams.value.set(cell/span,top)
     try{
       scene.overrideMaterial=mask
       gl.shadowMap.needsUpdate=false
       gl.autoClear=false
       gl.setClearColor(0,0)
       atlas.viewport.set(0,0,atlas.width,atlas.height)
       gl.setRenderTarget(atlas)
       gl.clear(true,false,false)
       for(let i=0;i<count;i++){
         atlas.texture.generateMipmaps=i===count-1
         fromLamp.value.fromArray(fixtures[d.id][i].p)
         atlas.viewport.set((i%2)*cell,Math.floor(i/2)*cell/2,cell,cell/2)
         gl.setRenderTarget(atlas)
         gl.render(scene,camera)
       }
       u.pendantAtlas.value=atlas.texture
       owner=d;drawn=tables
     }finally{
       atlas.texture.generateMipmaps=true
       gl.setRenderTarget(previousTarget)
       gl.setClearColor(savedColour,previousAlpha)
       gl.autoClear=previousAuto
       gl.shadowMap.needsUpdate=previousShadows
       scene.overrideMaterial=previousMaterial
     }
   }
   u.pendantCount.value=count
 }
}
