import {projectorGLSL} from './uplights.js'
import {glass} from './sashGlass.js'
import * as T from './vendor/three.module.js'
import {file} from './atelier.js'
import {readBytePlane} from './vendor/plane-image.js'

// Glassford Street, from outside. Preserve the nine frosted sheets and
// their 6 mm depth. The source tessellates the film around twelve opaque
// shields and two rings, leaving pinholes and an empty end pane. Print the
// current artwork on unbroken film, keeping the visibility stream indexed.
function craftGlass(g){
 const {position,finishCode}=g.attributes
 const slots=[]
 for(let i=0;i<position.count;i++){
   const id=finishCode.getX(i)
   if(id===15||id===16)slots.push(i)
 }
 if(slots.length!==2884)return
 const ix=g.index.array,keep=[]
 for(let i=0;i<ix.length;i+=3){
   const id=finishCode.getX(ix[i])
   if(id!==15&&id!==16)keep.push(ix[i],ix[i+1],ix[i+2])
 }
 if(ix.length-keep.length!==7260)return
 function face(a,b,c,d){
   const ids=[a,b,c,d].map(p=>{
     const i=slots.pop()
     position.setXYZ(i,...p)
     finishCode.setX(i,15)
     return i
   })
   keep.push(ids[0],ids[1],ids[2],ids[0],ids[2],ids[3])
 }
 function pane(l,r,b,t,z){
   const a=[l,b,z],c=[r,t,z],d=[r,b,z],e=[l,t,z]
   const back=([x,y])=>[x,y,z+.006]
   const [A,C,D,E]=[a,c,d,e].map(back)
   face(a,e,c,d);face(D,C,E,A)
   face(e,a,A,E);face(d,c,C,D)
   face(c,e,E,C);face(a,d,D,A)
 }
 // Return the film a few millimetres under each stile. Left exposed,
 // the quantised boundaries leaked light between the panes and rails.
 for(const [l,r] of [[3.797,4.364],[4.437,5.444],[5.515,6.035]])pane(l,r,-3.098,-1.661,-6.045)
 for(const [l,r] of [[7.652,8.414],[8.578,9.436],[9.604,10.365]])pane(l,r,-3.079,-1.715,-6.395)
 for(const [l,r] of [[12.329,12.741],[12.854,13.866],[13.947,14.527]])pane(l,r,-3.098,-1.644,-6.275)
 // White painted louvres, including the two sidelights. The middle
 // door has a solid kick panel. Build inside the existing mesh budget.
 function vent(l,r,z){
   function strip(y1,d1,y2,d2,tone){
     const first=keep.length
     face([l,y1,z-d1],[l,y2,z-d2],[r,y2,z-d2],[r,y1,z-d1])
     for(let i=first;i<first+6;i++){
       const v=keep[i]
       finishCode.setX(v,9)
       g.attributes.uv.setXY(v,-10,tone)
     }
   }
   strip(-3.527,.002,-3.213,.002,.27)
   for(let k=0;k<7;k++){
     const y=-3.521+k*.044
     strip(y,.017,y+.006,.019,.54)
     strip(y+.006,.019,y+.030,.011,.98)
     strip(y+.030,.011,y+.035,.004,1.15)
   }
 }
 for(const [l,r] of [[3.862,4.302],[4.455,5.384],[5.55,5.98]])vent(l,r,-6.087)
 for(const [l,r] of [[7.802,8.284],[9.734,10.216]])vent(l,r,-6.44)
 for(const [l,r] of [[12.362,12.737],[12.878,13.818],[13.988,14.488]])vent(l,r,-6.302)
 g.setIndex(keep)
}

// At the entrance the 54 mm source grid leaves open squares between the
// glass and six glazing bars. Recut this fanlight in its two existing
// batches, keeping the surveyed spring line, opening and glazing depth.
function fanlight(g){
 const {position:p,finishCode}=g.attributes,ix=g.index.array
 const pane=!finishCode,used=new Int8Array(p.count),keep=[]
 const fan=i=>Math.abs(p.getX(i)+.025)<.92&&p.getY(i)<-.30&&p.getY(i)>-1.245&&
   p.getZ(i)<-6.65&&p.getZ(i)>-6.8&&(pane||finishCode.getX(i)===9)
 for(let i=0;i<ix.length;i+=3){
   const a=ix[i],b=ix[i+1],c=ix[i+2]
   if(fan(a)&&fan(b)&&fan(c)){
     for(const j of [a,b,c])if(!used[j])used[j]=1
   }else{
     used[a]=used[b]=used[c]=-1
     keep.push(a,b,c)
   }
 }
 const pool=[]
 for(let i=0;i<used.length;i++)if(used[i]>0)pool.push(i)
 if(pool.length!==(pane?214:940))return // leave a replacement survey intact
 function point(x,y,z){
   const i=pool.pop()
   p.setXYZ(i,x-.025,y-1.034,z)
   return i
 }
 function arc(r,z,hub=false){
   const a=[],cut=hub?Math.PI/2:.825
   if(!hub)a.push(point(-Math.sin(cut)*r,0,z))
   for(let i=-20;i<=20;i++){
     const t=cut*i/20
     a.push(point(r*Math.sin(t),r*Math.cos(t)-(hub?0:.546),z))
   }
   if(!hub)a.push(point(Math.sin(cut)*r,0,z))
   return a
 }
 function strip(a,b){
   for(let i=1;i<a.length;i++)keep.push(a[i-1],a[i],b[i-1],b[i-1],a[i],b[i])
 }
 if(pane){
   const centre=point(0,0,-6.731),edge=arc(1.121,-6.731)
   for(let i=1;i<edge.length;i++)keep.push(centre,edge[i-1],edge[i])
 }else{
   for(const hub of [true,false]){
     const r=hub?.166:1.086
     strip(arc(r+(hub?.028:.137),-6.785,hub),arc(r+.006,-6.785,hub))
     strip(arc(r+.006,-6.785,hub),arc(r,-6.778,hub))
     strip(arc(r,-6.778,hub),arc(r,-6.727,hub))
     if(hub)strip(arc(r+.028,-6.727,true),arc(r+.028,-6.785,true))
   }
   for(const angle of [-73,-41,-11,11,41,73]){
     const s=Math.sin(angle*Math.PI/180),c=Math.cos(angle*Math.PI/180)
     const end=Math.sqrt(1.1**2-(.546*s)**2)-.546*c
     const side=(t,z)=>[.176,end].map(r=>point(r*s+t*c,r*c-t*s,z))
     strip(side(-.013,-6.778),side(-.009,-6.782))
     strip(side(-.009,-6.782),side(.009,-6.782))
     strip(side(.009,-6.782),side(.013,-6.778))
     strip(side(-.013,-6.727),side(-.013,-6.778))
     strip(side(.013,-6.778),side(.013,-6.727))
   }
 }
 g.setIndex(keep)
}

// The stepped outer moulding was quantised on a 32 mm grid. Sweep
// the profile from the jamb feet around the measured segmented head.
// The keystone, plaque and plinth sit on separate, retained triangles.
function archMoulding(g){
 const {position:p,finishCode,uv}=g.attributes,ix=g.index.array
 const used=new Int8Array(p.count),keep=[]
 const mould=i=>finishCode.getX(i)===12&&Math.abs(p.getX(i)+.025)<1.251&&
   p.getY(i)>-3.33&&p.getY(i)<-.025&&p.getZ(i)>-7.16&&p.getZ(i)<-6.98
 for(let i=0;i<ix.length;i+=3){
   const a=ix[i],b=ix[i+1],c=ix[i+2]
   if(mould(a)&&mould(b)&&mould(c)){
     for(const j of [a,b,c])if(!used[j])used[j]=1
   }else{
     used[a]=used[b]=used[c]=-1
     keep.push(a,b,c)
   }
 }
 const pool=[]
 for(let i=0;i<used.length;i++)if(used[i]>0)pool.push(i)
 if(pool.length!==3012)return
 // Half-width, projection and local sky visibility along the stone.
 const profile=[
   [1.248,6.989,.43],[1.248,7.117,.68],[1.241,7.145,.81],[1.235,7.149,.88],
   [1.219,7.149,.82],[1.212,7.142,.65],[1.207,7.098,.47],[1.192,7.085,.48],
   [1.161,7.085,.61],[1.144,7.096,.73],[1.138,7.115,.85],[1.122,7.117,.84],
   [1.112,7.105,.73],[1.106,7.085,.58],[1.033,7.085,.77],[1.024,7.078,.65],
   [1.019,7.053,.56],[.872,7.053,.72],[.864,7.045,.58],[.864,6.989,.42]
 ]
 function path([w,z,sky]){
   const r=w+.372-.026*Math.max(0,(1.024-w)/.16),theta=Math.asin(w/r)
   const ids=[]
   function sample(x,y){
     const i=pool.pop()
     p.setXYZ(i,x-.025,y,-z)
     uv.setXY(i,-2,sky)
     ids.push(i)
   }
   sample(-w,-3.326)
   for(let j=-32;j<=32;j++){
     const a=theta*j/32
     sample(r*Math.sin(a),r*Math.cos(a)-1.65)
   }
   sample(w,-3.326)
   return ids
 }
 for(let i=1;i<profile.length;i++){
   const a=path(profile[i-1]),b=path(profile[i])
   for(let j=1;j<a.length;j++)keep.push(a[j-1],a[j],b[j-1],b[j-1],a[j],b[j])
 }
 g.setIndex(keep)
}

// The two ground-floor piers have overlapping, partly reversed triangles
// at the springing of the arch and just above the plinth. Recut the nine
// straight courses, retaining the surveyed arch, jambs and side returns.
// Reuse only indices orphaned by this cut so the shell-light stream keeps
// its original offsets, even on the next batch. All dimensions in metres.
export function repairEntrance(g){
 const {position,finishCode,shellLight,uv}=g.attributes
 craftGlass(g)
 const ix=g.index.array
 const available=new Int8Array(position.count)
 const panel=v=>{
   if(finishCode.getX(v)!==13)return false
   const x=Math.abs(position.getX(v)+.025),y=position.getY(v),z=position.getZ(v)
   return y>-3.167&&((y<-.303&&x<3.511&&Math.abs(z+7.191)<.0005)||
      (y< -2.517&&x>6.317&&x<11.665&&Math.abs(z+6.597)<.0005))
 }
 const keep=[]
 for(let i=0;i<ix.length;i+=3){
   const a=ix[i],b=ix[i+1],c=ix[i+2]
   if(panel(a)&&panel(b)&&panel(c)){
     // Opposing faces share coordinates but have very different sky
     // visibility. Interpolate only from the street-facing side.
     const nz=(position.getX(b)-position.getX(a))*(position.getY(c)-position.getY(a))-
       (position.getX(c)-position.getX(a))*(position.getY(b)-position.getY(a))
     for(const v of [a,b,c])if(available[v]>=0)available[v]=Math.max(available[v],nz<0?2:1)
   }else{
     available[a]=available[b]=available[c]=-1
     keep.push(a,b,c)
   }
 }
 const pool=[]
 for(let i=0;i<available.length;i++)if(available[i]>0)pool.push(i)
 // Bail out intact for a future, differently cut mesh.
 if(pool.length!==1132)return
 const samples=pool.filter(i=>available[i]===2).map(i=>[position.getX(i),position.getY(i),shellLight.getX(i),shellLight.getY(i)])
 if(!samples.length)return
 let next=0
 function corner(x,y,z){
   const index=pool[next++]
   let nearest,dist=Infinity
   for(const sample of samples){
     const d=(x-sample[0])**2+(y-sample[1])**2
     if(d<dist){nearest=sample;dist=d}
   }
   position.setXYZ(index,x,y,z)
   // Leave the immutable shellLight byte plane untouched. The stones
   // are textured in world space, so their UVs can carry this remap.
   finishCode.setX(index,20)
   uv.setXY(index,nearest[2],nearest[3])
   return index
 }
 function block(l,r,b,t,z){
   const ring=(d,z)=>[corner(l+d,b+d,z),corner(l+d,t-d,z),corner(r-d,t-d,z),corner(r-d,b+d,z)]
   // Duplicate the lip for a clean chiselled edge under the moving sun.
   const face=ring(.004,z),lip=ring(.004,z),root=ring(0,z+.021)
   keep.push(face[0],face[1],face[2],face[0],face[2],face[3])
   for(let k=0;k<4;k++){
     const n=(k+1)%4
     keep.push(lip[k],root[k],root[n],lip[k],root[n],lip[n])
   }
 }
 function course(side,row,joints,z){
   // The course centres match the scan. Leave a finer open joint in
   // the middle, retaining the original margins at the arch and plinth.
   const halfGap=.012
   const bottom=-.601-.324*row+(row===8?.024:halfGap)
   const top=row?-.277-.324*row-halfGap:-.355
   for(let i=1;i<joints.length;i++){
     const a=side*(joints[i-1]+(i>1?halfGap:0))-.025
     const b=side*(joints[i]-(i<joints.length-1?halfGap:0))-.025
     block(Math.min(a,b),Math.max(a,b),bottom,top,z)
   }
 }
 for(const side of [-1,1])for(let row=0;row<9;row++){
   course(side,row,row%2?[1.404,1.755,2.457,3.159,3.510]:[1.404,2.079,2.781,3.510],-7.191)
   // Two missing bed joints also occur below the flanking windows.
   if(row>=7){
     course(side,row,row%2?[6.318,6.669,7.371,7.614]:[6.318,7.047,7.614],-6.597)
     course(side,row,row%2?[10.476,10.665,11.313,11.664]:[10.476,10.989,11.664],-6.597)
   }
 }
 g.setIndex(keep)
}

// Calibrated pinhole of the M8 front material pass. The cropped texels
// store reflectance and indoor emission only. Weather and sun remain live.
const project=`
// Metre coordinates decrease to street right. The first two atlas rows
// read left to right from the pavement, with seven crafts per window.
// Sample with the footprint on the glass, never across a row boundary.
vec4 craftTransfer(sampler2D sheet,vec2 p,vec2 dpdx,vec2 dpdy){
 vec2 centre,span,cell;
 vec2 tile=vec2(1./8.,1./3.);
 if(p.x>7.&&p.x<11.){
   if(abs(p.x-9.009)<.45){
     centre=vec2(9.009,-2.292);
     span=vec2(.65,.433);
     tile.x*=1.5;
     cell=vec2(0.,2.);
   }else{
     centre=p.x>9.?vec2(9.921,-2.383):vec2(8.005,-2.394);
     span=vec2(.288,.288);
     cell=vec2(7.,0.);
   }
 }else{
   bool farBay=p.x>11.;
   float axis=farBay?13.34:4.91;
   bool left=p.x>axis;
   float column;
   if(abs(p.x-axis)<.5){
     int i=p.y> -2.15?0:p.y> -2.54?1:2;
     vec3 levels=farBay?vec3(-1.943,-2.342,-2.707):vec3(-1.968,-2.362,-2.736);
     centre=vec2(axis,levels[i]);
     column=2.+float(i);
   }else{
     bool upper=p.y> -2.35;
     // The Hammermen and Tailors occupy the previously bare end light.
     centre.x=farBay?(left?14.2425:12.474):(left?5.762:4.088);
     centre.y=farBay?(upper?-2.124:-2.523):
       left?(upper?-2.157:-2.592):(upper?-2.165:-2.568);
     column=(left?0.:5.)+(upper?0.:1.);
   }
   span=vec2(.304);
   cell=vec2(column,farBay?0.:1.);
 }
 vec2 q=(centre-p)/span;
 if(max(abs(q.x),abs(q.y))>.49)return vec4(0.);
 vec2 scale=-tile/span;
 vec4 ink=textureGrad(sheet,(cell+.5+q)*tile,dpdx*scale,dpdy*scale);
 ink.rgb=pow(ink.rgb,vec3(2.2));
 return ink;
}
uniform sampler2D stoneLight;
uniform sampler2D oppositeWall;
vec2 facadeUV(vec3 p){
 return (vec2(768.,343.2)+vec2(-p.x-.025,6.992-p.y)*(2956./(68.745+p.z)))/vec2(1536.,896.);
}
// Distances to the surveyed glazing bars on either side of the entrance.
// Both the opaque screen and the clear transom sit behind the same frame.
// Use the revealed glass width on each side of the unequal mullions.
float craftBorder(float x){
  vec2 edges=x<7.?(x<4.4?vec2(3.809,4.349):x<5.49?vec2(4.457,5.429):vec2(5.537,6.023)):
     x<11.?(x<8.5?vec2(7.663,8.399):x<9.52?vec2(8.591,9.423):vec2(9.615,10.351)):
     x<12.8?vec2(12.341,12.719):x<13.91?vec2(12.881,13.853):vec2(13.961,14.501);
  return min(x-edges.x,edges.y-x);
}
float frameLight(vec2 p){
 float x=abs(p.x+.025);
 bool middle=x>7.&&x<11.;
 bool outer=x>=11.;
 float dx=abs(x-(middle?9.034:outer?13.453:4.946));
 float bar=middle?.556:outer&&p.x>0.?.613:.551;
 float pane=min((middle?1.346:1.106)-dx,abs(dx-bar)-(middle?.08:.044));
 if(p.x>3.5)pane=craftBorder(p.x);
 float head=middle?-.944:-.815;
 float depth=max(0.,min(pane,min(p.y+3.089,head-p.y)));
 float skylight=1.-.45*exp(-depth*24.)-.23*exp(-max(.0,head-p.y)*4.7);
 return mix(1.,skylight,smoothstep(3.4,3.7,x)*smoothstep(.0,.045,head-p.y+.042));
}
vec3 screenRed(vec2 p){
 // The dark kick strip and privacy film share a pane. Light falls
 // off at the meeting stiles and under the recessed upper rail.
 float x=abs(p.x+.025);
 float axis=x<7.?4.946:(x<11.?9.034:13.453);
 float head=1.-smoothstep(-1.84,-.84,p.y);
 float side=smoothstep(.02,.99,abs(x-axis));
 float light=.64+.28*head+.16*side+.084*sin(5.4*(x-axis));
 vec3 film=mix(vec3(.124,.009,.016),vec3(.242,.020,.025),light*head);
 // Distinguish the lining from the reflective glass in front of
 // it. The privacy layer meets a shadow in the glazing channel.
 float rebate=1.-smoothstep(.78,1.18,abs(x-axis));
 float edgeShade=.78+.22*rebate;
 return mix(vec3(.021,.030,.034),film*light*edgeShade,smoothstep(-2.798,-2.777,p.y));
}
// Project the opposite elevation from the actual glass surface. The same
// reflection continues over each printed shield, red panel and clear light.
vec3 streetReturn(vec3 hit,vec3 ray,vec3 sky){
 // Reflect the actual view ray. The ground cuts the building image off
 // at the foot of the opposite elevation, including at raking angles.
 float distanceAcross=(hit.z+24.88)/max(.18,-ray.z);
 vec2 ripple=.015*vec2(sin(6.*hit.y+4.*hit.x),cos(4.8*hit.x-3.9*hit.y));
 vec2 sight=hit.xy+ray.xy*distanceAcross+ripple;
 vec2 uvCity=(sight+vec2(40.,6.))/vec2(80.,40.);
 float boundary=smoothstep(.19,.46,-ray.z)*(1.-smoothstep(31.,39.,abs(sight.x)));
 boundary*=1.-smoothstep(12.3,16.4,sight.y);
 // A rough pane reflects a cone, even in a close shot. Filter its
 // actual footprint against a 3.3 mrad minimum spread. In particular,
 // the crossbars opposite no longer read as scratches in the film.
 vec2 viewUV=clamp(uvCity,.001,.999);
 vec2 gX=dFdx(uvCity),gY=dFdy(uvCity);
 vec2 blurCone=min(33.,distanceAcross)*.0033/vec2(80.,40.);
 gX*=inversesqrt(max(1.e-12,dot(gX,gX)))*length(vec2(length(gX),blurCone.x));
 gY*=inversesqrt(max(1.e-12,dot(gY,gY)))*length(vec2(length(gY),blurCone.y));
 vec3 opposite=textureGrad(oppositeWall,viewUV,gX,gY).rgb;
 // Undo the atmospheric veil baked into the opposite-wall projection.
 // Keep warm masonry and the deep, cool returns independently legible.
 // The source is a low-contrast daylight plate. Relight it in linear
 // space. Above the canyon the cornices catch considerably more light
 // than the glass below. This gradient stays on the reflected buildings.
 float exposure=smoothstep(-1.5,9.6,sight.y-.112*sight.x);
 vec3 facade=max(vec3(.0),opposite-vec3(.093,.096,.104));
 vec3 bank=mix(vec3(.54,.68,.92),vec3(1.68,1.48,1.27),exposure);
 facade=facade*bank+vec3(.012,.023,.042);
 // Retain the stone reveals, even on the dark ground-floor return.
 // Part of the low elevation sees sky along the mouth of the side street.
 float opening=smoothstep(16.,35.,abs(sight.x));
 float lightWell=1.-smoothstep(1.7,5.9,abs(sight.x));
 float streetEnd=max(opening,lightWell);
 facade+=(.24+.76*streetEnd)*vec3(.063,.084,.126)*(1.-exposure);
 vec3 horizon=mix(vec3(.066,.094,.145),sky,smoothstep(-.02,.54,ray.y));
 vec3 scene=mix(horizon,facade,boundary);
 float groundRun=(hit.y+3.79)/max(.025,-ray.y)*max(.04,-ray.z);
 float road=smoothstep(2.56,3.02,groundRun)*(1.-smoothstep(13.,14.,groundRun));
 vec3 ground=mix(vec3(.172,.161,.164),vec3(.044,.056,.079),road);
 ground*=.59+.41*smoothstep(1.,4.,groundRun);
 // The street is also seen in the lower third of the elevation. Resolve
 // the open ends of the street as daylight, retaining the centre shade.
 ground+=streetEnd*vec3(.082,.094,.123);
 return mix(ground,scene,smoothstep(-4.9,-3.42,sight.y));
}
`

const surface=`
 vec2 faceCoord=facadeUV(airPoint);
 vec3 sampleStone=texture(stoneLight,faceCoord).rgb;
 float fit=smoothstep(.43,.89,-outsideN.z)*(1.-smoothstep(-5.87,-5.43,airPoint.z));
 // Keep profiles and recut arches clear of legacy material projection artifacts.
 float moulded=carved*float(shopUV.x< -1.4);
 float renewed=float(classId==13.&&shopUV.x< -4.9);
 float stoneFace=fit*mineral*(1.-renewed);
 sampleStone=mix(sampleStone,vec3(.371,.302,.24),moulded);
 // Keep the colours of the stone coherent around the returns, even
 // where the original projection could not see.
 float faceY=airPoint.y;
 float faceX=airPoint.x+.025;
 sampleStone=clamp(sampleStone,vec3(.087,.073,.056),vec3(.68,.65,.59));
 // Suppress the old studded projection at the fillets. The mineral
 // variation and bedding below survive onto every return.
 vec3 blonde=mix(vec3(.480,.389,.283),vec3(.366,.303,.248),dressed);
 dry=mix(dry,blonde,.87*mineral);
 dry=mix(dry,sampleStone*vec3(1.025,1.045,1.03),stoneFace*.35);
 vec3 facadeDx=dFdx(airPoint),facadeDy=dFdy(airPoint);
 float stoneWidth=clamp(max(length(facadeDx),length(facadeDy)),.001,1.);
 // In the street photo the ashlar is much less regular than the dressed
 // base. Offset the upper joints row by row. The podium has real cut
 // beds, so only vary the stones on those courses, never draw new lines.
 float readable=1.-smoothstep(.055,.22,stoneWidth);
 float jointSpan=(faceY-.83)/.382;
 float course=floor(jointSpan);
 float quarry=airHash(vec2(course,7.));
 float pitch=.765+.308*quarry;
 vec2 masonryUV=vec2(faceX/pitch+.5*mod(course,2.)+quarry*.22,jointSpan);
 vec2 bedDist=(fract(masonryUV+.5)-.5)*vec2(pitch,.382);
 vec2 bedEdge=abs(bedDist);
 float field=fit*float(classId==1.)*smoothstep(.79,.85,faceY)*readable;
 // Integrate 9 mm mortar joints over the actual footprint along each
 // axis. A glancing view can still resolve horizontal courses long
 // after the perpend joints become subpixel.
 vec2 bedPixel=max(vec2(.001),fwidth(airPoint.xy));
 vec2 mortar=clamp((.0045+.5*bedPixel-bedEdge)/bedPixel,vec2(0.),min(vec2(1.),.009/bedPixel));
 float seam=max(mortar.x,mortar.y);
 float bedRise=(-.277-faceY)/.324;
 vec2 rustCell=vec2(floor(abs(faceX)/.702+.5*mod(floor(bedRise),2.))*sign(faceX),floor(bedRise));
 float coursed=fit*dressed*readable*smoothstep(-3.17,-3.10,faceY)*(1.-smoothstep(-.37,-.26,faceY));
 vec2 blockID=mix(floor(masonryUV),rustCell,dressed);
 float tone=mix(airHash(blockID+vec2(31.,13.))-.5,-5.5-shopUV.x,renewed);
 float iron=mix(airHash(blockID+vec2(5.,-37.))-.5,airHash(vec2(tone,31.))-.5,renewed);
 // Principal round heads are cut radially in the same coursed ashlar.
 // Work in survey space and filter joints and outer ring in metres.
 float axisX=faceX-9.008*clamp(floor(faceX/9.008+.5),-1.,1.);
 vec2 fromSpring=vec2(axisX,faceY-3.804);
 float radius=length(fromSpring);
 float smoothBand=clamp(stoneWidth*.55,.002,.069);
 float headStone=field*smoothstep(-smoothBand,smoothBand,fromSpring.y)*
    smoothstep(1.36,1.44,radius)*(1.-smoothstep(1.828-smoothBand,1.828+smoothBand,radius));
 float arcU=(atan(fromSpring.x,abs(fromSpring.y)+.0001)*.31830989+.5)*17.;
 float radialJoint=min(abs(fract(arcU+.5)-.5)*.297,min(abs(radius-1.828),abs(radius-1.476)));
 float headSeam=(1.-smoothstep(.0001,.0065+smoothBand,radialJoint))*min(1.,.010/stoneWidth);
 float wedge=airHash(vec2(floor(arcU),floor(faceX/9.008+.5)+.26))-.5;
 tone=mix(tone,wedge,headStone);
 iron=mix(iron,airHash(vec2(.31,floor(arcU)))-.5,headStone);
 seam=mix(seam,headSeam,headStone);
 // The two eased edges either side of a joint have opposite slopes.
 // Shade those from the live sky and sun. At distance the slopes cancel,
 // leaving only the integrated coverage above, without a dark outline.
 vec2 chamfer=smoothstep(vec2(.002),vec2(.006)+.17*bedPixel,bedEdge)
   *(1.-smoothstep(vec2(.006),vec2(.014)+.5*bedPixel,bedEdge))
   *(.013/(.013+bedPixel))*sign(bedDist);
 outsideN=normalize(outsideN-vec3(chamfer,.0)*.53*field*(1.-headStone));
 vec3 bedColour=vec3(.223,.216,.208)*tone+vec3(.106,.020,-.083)*iron;
 dry*=1.+(field+mix(coursed,readable,renewed))*bedColour-field*seam*.46;
 dry*=1.-headStone*(.053-.16*wedge);
 // Sedimentary laminae and scattered warm inclusions.
 // Fit everything in survey metres. The mip chain takes care of the
 // grain, and at distance only the broad mineral patterns remain.
 vec2 strat=vec2(faceX+.71*airPoint.z,faceY+.027*(chips.r-.5)+.08*(bloom.g-.5));
 vec4 lamina=texture(streetGrain,strat*vec2(.93,3.75));
 float sand=dot(lamina-.5,vec4(.11,.12,.15,.12));
 float chalk=smoothstep(.59,.84,.32*bloom.g+.28*bloom.b+.21*chips.r+.19*lamina.r);
 float bloomTone=.21*(bloom.r-.5)+.14*(bloom.g-.5)+.19*(chips.g-.5)+.18*(chips.a-.5);
 float pits=smoothstep(.62,.94,.48*chips.b+.52*chips.a);
 float layer=(sand+bloomTone-.14*pits-.08*pores)*(.56+.19*fit);
 dry*=1.+mineral*(layer+chalk*vec3(.13,.18,.25));
 // Finer parallel beds in the rusticated plinth. Offset them with the
 // existing quarry index so the grain stops at the cuts. The profile
 // can still be read in sunlight when the opposite bank is in shadow.
 float rift=dressed*readable*(1.-frost);
 float split=sin(192.*strat.y+7.3*tone+4.1*lamina.r)*lamina.g;
 split*=1.-smoothstep(.006,.018,stoneWidth);
 dry*=1.+rift*(.088*split+.41*sand+.084*(chips.b-.5));
 dry=mix(dry,dry*vec3(1.02,1.093,1.17),shaft);
 // Split-face and rubbed finishes differ in roughness, not dirt.
 // Keep the undulations larger than an individual grain of sand.
 dry*=1.-mineral*(.23*crest+.052*carved+.018*dressed);
 roughDry=clamp(roughDry+mineral*(.08*pits+.12*sand-.09*carved-.042*field),.21,.94);
 cutRelief=mineral*(.0024*(chips.r-.5)+.0029*sand-.0013*pits+.0012*chalk)
   -.0017*field*seam+rift*.0011*split;
 #ifdef VENVIEWER_IONIC
 // The old projected elevation contains the silhouette of the coarse mesh.
 // Shade the turned surfaces in metres. Drum colour changes only at the
 // six real joints, with a thin dark bed that filters out at street scale.
 vec3 bedsA=shopUV.y-vec3(2.01,2.61,3.26);
 vec3 bedsB=shopUV.y-vec3(3.92,4.55,5.18);
 vec3 beds=min(abs(bedsA),abs(bedsB));
 float joint=min(beds.x,min(beds.y,beds.z));
 float drumIndex=dot(step(0.,bedsA)+step(0.,bedsB),vec3(1.));
 float cutWidth=clamp(fwidth(faceY),.0005,.08);
 // Once a bed is less than one pixel high, keep the longitudinal
 // tangent and let the filtered colour carry the fine line.
 float filterBed=shaft*smoothstep(.0025,.012,cutWidth)*(1.-smoothstep(.005,.012,joint));
 outsideN.y=mix(outsideN.y,.025*smoothstep(2.6,5.5,shopUV.y),filterBed);
 outsideN=normalize(outsideN);
 float bedLine=(1.-smoothstep(.001,.0045+.5*cutWidth,joint))*min(1.,.008/cutWidth);
 float columnID=sign(faceX)*floor(abs(faceX)+.5);
 float tint=airHash(vec2(columnID,drumIndex))-.5;
 vec3 stoneTint=vec3(.424,.366,.297)+vec3(.065,.056,.044)*tint;
 dry=stoneTint*(1.+.74*layer+.14*(mottle-.5)+.07*chalk-.195*bedLine);
 dry*=1.-.073*carved;
 #ifndef USE_INSTANCING
 // The griffins flank the order on the shaded wall, set back from
 // the columns. Keep these small carvings close to the wall tone.
 dry*=vec3(.80,.764,.733);
 #endif
 roughDry=clamp(.76+.16*(grit-.5)+.08*pits,.62,.94);
 cutRelief=.0011*(chips.r-.5)+.0007*sand-.0008*pits+.0006*chalk;
 #endif
 // Scan calibrated in metres. Use a different quarry cut per block.
 // Keep the derivatives continuous across a bed change. The colour
 // and tangent slopes share one sample and the original relief scale.
 vec2 rockCoord=vec2(-faceX+.59*airPoint.z,faceY+.17*airPoint.z);
 vec2 dU=dFdx(rockCoord),dV=dFdy(rockCoord);
 float rubble=clamp(field+coursed+renewed,0.,1.)*(1.-headStone);
 vec2 cut=vec2(airHash(blockID+.26),airHash(blockID-.77));
 vec2 rockUV=rockCoord*vec2(.381,.359)+rubble*cut;
 vec3 quarryMap=textureGrad(grainCast,rockUV,dU*vec2(.381,.359),dV*vec2(.381,.359)).rgb;
 // The dry block swatch retains the mineral warmth of the survey.
 // A thin pale band reveals the stone behind the cut at arrises.
 float freestone=quarryMap.b-.50;
 float gritStrength=mix(.74,1.02,dressed)*mineral;
 vec2 slopes=(quarryMap.rg-.5)*vec2(-1.,1.);
 vec3 tangentN=vec3(slopes.x,slopes.y,-.59*slopes.x+.17*slopes.y);
 tangentN-=outsideN*dot(outsideN,tangentN);
 float normalWeight=gritStrength*(.67-.42*shaft)*(1.-.93*frost);
 outsideN=normalize(outsideN+tangentN*normalWeight);
 float lime=clamp(1.+freestone*1.02,.68,1.34);
 vec3 rockHue=vec3(.98,1.015,1.065)+vec3(-.026,.066,.16)*freestone;
 dry*=mix(vec3(1.),rockHue*lime,gritStrength);
 roughDry+=clamp(-.17*freestone,-.068,.061)*mineral;
 // Exposure in the undercuts, constrained to the stone rather than
 // projected over paint, door glass or hardware.
 float drip=abs(sin(1.83*faceX+1.21*bloom.g+.24*lamina.g));
 float roll=exp2(-2.4*abs(faceY-.82))+exp2(-2.4*abs(faceY-6.46));
 dry*=1.-.085*mineral*roll*drip;
 // Keep the projection off the horizontal stone treads.
 float sill=float(classId==1.&&faceY< -3.64&&abs(faceX)<.89)*up;
 dry=mix(dry,vec3(.351,.322,.285)*(.89+.23*grit+.14*(bloom.r-.5)-.11*pores),sill);
 roughDry=mix(roughDry,.49+.16*grit,sill);
 if(classId==15.||classId==16.)dry=vec3(.045,.071,.074);
 if(classId==17.)dry=vec3(.248,.011,.031);
 if(classId==18.)dry=vec3(.051,.124,.242);
 if(classId==19.)dry=vec3(.73,.735,.711);
 if(classId>=15.&&classId<=19.)roughDry=.22;
`

const stone=`
 // Linear receiver transfer baked with the post-restoration profiles.
 // Red is lost diffuse daylight. Green is projection depth in metres.
 // Blue is visibility of the broad, warm return from up the street.
 // The original sun and clouds remain dynamic, including on the podium.
 vec2 faceField=(airPoint.xy+vec2(16.,4.))/vec2(32.,18.);
 vec3 atlas=texture(faceHorizon,faceField).rgb;
 float mismatch=abs(5.+atlas.g*3.+airPoint.z);
 float onFront=smoothstep(.29,.88,-outsideN.z);
 float resolved=onFront*(1.-smoothstep(.023,.115+stoneWidth*.65,mismatch));
 float localShade=clamp(1.-openAir.x,0.,1.);
 float soffit=smoothstep(.17,.82,-planeN.y);
 float crevice=mix(.61*localShade+.14*soffit,atlas.r,resolved);
 float canopy=mix(.45+.55*openAir.y,atlas.b,resolved);
 float isOrder=0.;
 #ifdef VENVIEWER_IONIC
   isOrder=1.;
   #ifdef USE_INSTANCING
   // Principal columns have separate backs and turned shafts. The plane
   // behind them contains their cast shadows, never their illumination.
   crevice=.79*localShade+.22*soffit;
   canopy=.32+.68*openAir.y;
   #else
   crevice=max(crevice,.83*localShade);
   #endif
 #endif
 float streetDay=airTime.x;
 float dayWindow=(1.-.29*airWeather.x)*pow(max(.0,streetDay),.68);
 float dayKey=streetDay*(1.-.74*airWeather.x);
 float facadeSun=smoothstep(.06,.72,-airSolar.z)*dayKey;
 float frontFacing=smoothstep(-.53,.82,-planeN.z);
 float stonework=mineral+.35*ivory;
 float rebate=pow(max(.036,1.-.91*crevice),1.75);
 float wash=smoothstep(-4.,9.8,faceY);
 float openStreet=smoothstep(-.66,.72,faceX*.055+faceY*.127-.37);
 vec3 reflectedKey=mix(vec3(1.24,1.09,.887),vec3(1.85,.94,.427),airTime.y);
 vec3 skyLight=mix(vec3(.647,.814,1.14),vec3(.762,.906,1.128),airWeather.x);
 // Centre of the bright portion of the opposite bank. As the sun travels
 // up the street, the reflected key rolls around the order. Use the same
 // field for reveals and the paint on the lower shopfronts.
 vec3 bankDir=normalize(vec3(clamp(-.54+.33*airSolar.x-.039*faceX,-.96,.28),
                              clamp(.59-.031*faceY,.21,.75),-.58));
 float rake=clamp(dot(planeN,bankDir),0.,1.);
 float wallWrap=clamp(.17+.86*rake+.18*planeN.y,.03,1.);
 float skyArc=.41+.41*frontFacing+.42*outsideN.y;
 // A broad bright street end and a narrower band of warm, twice-reflected
 // light. The stone recesses, shafts and façade receive the same sources.
 // The opposite roof shelters the lower courses. Use a wide penumbra
 // on the sun-facing return, distinct from direct shadows on this wall.
 float sunlitBank=smoothstep(-1.7,3.2,faceY+faceX*.188+airSolar.x*1.93-.91);
 float heightTerm=.096+.08*wash+.45*sunlitBank+.113*openStreet;
 vec3 bank=dayKey*reflectedKey*wallWrap*(.09+1.35*pow(canopy,1.66))*heightTerm*(1.-.80*facadeSun);
 vec3 diffuseSky=skyLight*dayWindow*skyArc*(.217+.21*wash+.10*openStreet);
 vec3 groundBounce=vec3(.13,.115,.096)*dayWindow*(.68-.49*planeN.y);
 vec3 extra=(bank+diffuseSky+groundBounce)*rebate;
 // Reveal visibility belongs to the sky term. In particular, the old
 // multiplied occlusion washed out patches of real sun in the recesses.
 vec3 beam=reflectedLight.directDiffuse+reflectedLight.directSpecular;
 // Hard light can reach the outer arris, but not the inward returns
 // behind it. Preserve variation across the cut surface in frontal sun.
 vec3 wallLight=beam*(1.-.29*crevice*(.8+.2*soffit))+(outgoingLight-beam)*mix(.52,.90,canopy)*mix(.29,1.,rebate);
 // The opposite bank and the visible strip of sky illuminate the
 // projecting detail differently. Preserve the cool penumbra beneath
 // the moulding while the upper arrises hold a small sunlit reflection.
 vec3 environment=extra*mix(vec3(.765,.86,1.035),vec3(1.064,1.008,.924),rake);
 wallLight+=diffuseColor.rgb*environment;
 wallLight*=mix(vec3(.826,.882,.979),vec3(1.037,1.022,.976),
      clamp(.42*rake+.34*canopy+.36*sunlitBank,0.,1.));
 // Grazing return from the loose, unpolished grains on the sandstone.
 // The rear scattering lobe is broad. Relief picks it up without
 // producing sparkles or a lacquer-like edge in motion.
 float facing=clamp(dot(-toAir,planeN),0.,1.);
 float backScatter=pow(max(.0,dot(-toAir,bankDir)),3.)*rake;
 float grazingStone=(1.-facing)*(1.-facing);
 wallLight+=(bank*(.11*backScatter+.048*grazingStone)+diffuseSky*.12*grazingStone)*rebate*(1.-rain);
 // Even when the projection is in shade, the outside of a column sees
 // more sky than the inside. Contain the return under the capital.
 float underLip=1.-smoothstep(4.42,6.15,faceY);
 float rollEdge=smoothstep(.0,.99,abs(planeN.x));
 float roundOrder=shaft+float(isOrder>.5&&abs(faceX)<3.75&&shaft<.5);
 wallLight*=1.-roundOrder*(.24*(1.-rake)+.12*rollEdge+.19*(1.-underLip));
 wallLight*=1.-roundOrder*.34*smoothstep(.33,.79,1.-openAir.x);
 wallLight+=roundOrder*diffuseColor.rgb*dayWindow*.50*pow(rake,3.)*underLip;
 
 // Fine self-occlusion in fillets and under the lips. Recessed carved
 // relief needs a darker bed and tiny facets catching the high light.
 float plaque=float(isOrder>.5&&abs(faceX)>3.76);
 float exposedCarve=float(carved>.5&&shopUV.x< -1.55&&shopUV.x> -1.95);
 float fineEdge=clamp(.7*up+.38*rake,0.,1.);
 wallLight*=1.-exposedCarve*(1.-openAir.x)*.67;
 float projection=smoothstep(.010,.059,-airPoint.z-6.312);
 wallLight*=1.-plaque*(.48-.27*projection+.16*localShade);
 wallLight+=vec3(.129,.112,.084)*fineEdge*dayWindow*(exposedCarve+.79*plaque*projection)*rebate;
 // The dressings stand proud of the mortar. Upper arrises see the
 // blue sky strip while the corresponding lower edge is in shadow.
 float stoneLip=dressed*readable*smoothstep(.035,.36,abs(outsideN.y))*(1.-frost);
 wallLight+=stoneLip*dayWindow*up*vec3(.194,.211,.24);
 wallLight*=1.-.17*stoneLip*soffit;
 // Soft contact under each projecting band. Confine it to the underside
 // so the open tops and column shafts retain daylight. The warm stone
 // return continues under a sill after the cool sky has been cut off.
 vec3 inset=vec3(.82,6.44,9.17)-faceY;
 vec3 caps=smoothstep(vec3(-smoothBand),vec3(.032+smoothBand),inset)
    *exp(-max(inset,vec3(.0))*vec3(9.8,6.1,7.9));
 float shadowLip=max(caps.x,max(caps.y,caps.z))*(1.-up)*(1.-roundOrder);
 wallLight*=1.-vec3(.16,.19,.234)*shadowLip*(.51+.49*canopy);
 wallLight+=diffuseColor.rgb*vec3(.104,.067,.036)*dayWindow*soffit*(.29+.71*canopy);
 float plinthShade=1.-smoothstep(-3.79,-3.33,faceY);
 wallLight*=1.-vec3(.32,.29,.26)*plinthShade;
 // Under the arch the horizontal lip is in deep shade. The street
 // still lights the outer edge and the treads receive warm lateral
 // bounce from the stone jambs. Preserve wet and dry material response.
 if(abs(faceX)<1.42&&faceY<.01&&airPoint.z< -5.96){
   float springLip=exp(-5.4*abs(abs(faceX)-1.16));
   float thresholdSky=smoothstep(6.01,7.18,-airPoint.z);
   vec3 floorBeam=vec3(.39,.351,.306)*sill*(.31+.69*thresholdSky);
   vec3 archBeam=vec3(.26,.223,.19)*(.30+.70*springLip)*frontFacing;
   wallLight+=dayWindow*diffuseColor.rgb*(floorBeam+archBeam)*(.62+.38*rebate);
 }
 // Keep the metal-capped stone treads legible from the entrance.
 outgoingLight=mix(outgoingLight,wallLight,mineral);
 if(shopUV.x< -7.95&&(classId==7.||classId==5.))
   outgoingLight+=diffuseColor.rgb*(extra+dayWindow*.17)*(classId==7.?1.24:.57);
 // The fanlight leading was disappearing into dark glass at working
 // distances. Opaque putty and narrow ivory fillets pick up open sky.
 if(ivory>.5){
   float revealLift=1.-smoothstep(.4,1.,crevice);
   float fineBar=float(faceY>.86&&faceY<5.45);
   float lace=smoothstep(3.74,3.84,faceY)*fineBar;
   vec3 enamel=vec3(.82,.85,.828);
   float shaftLight=.38+.56*max(0.,dot(planeN,vec3(-.33,.39,-.86)));
   vec3 daylightPaint=mix(vec3(.521,.648,.85),vec3(1.09,1.11,1.07),wash);
   outgoingLight=outgoingLight*(.34+.36*revealLift)+enamel*daylightPaint*dayWindow*
       (.42+.58*revealLift)*shaftLight*(.60+.37*fineBar+.11*lace);
   outgoingLight+=vec3(.146,.108,.079)*airTime.z*(.53+shaftLight*.69);
 }
 // Fixtures and their receivers descend with the front of the
 // building. The photometric lobe and beam mask share lens origins.
 vec3 tungsten=vec3(1.,.574,.272);
 float drive=clamp(airTime.z+.135*airTime.y,0.,1.);
 vec3 evening=tungsten*drive*rebate;
 vec3 receiver=airPoint;
 receiver.y=fixtureY;
 // Keep the ambient return. The unlit wall bracket (GCC 24094)
 // contributes no local wash to the masonry or shopfront.
 if(mineral>0.&&drive>.001){
   float aperture=(.24+.76*rebate)*(.5+.5*canopy);
   vec3 downwash=vec3(.041,.055,.088)*drive*aperture;
   outgoingLight+=diffuseColor.rgb*mineral*downwash;
 }
 if(classId>=24.&&classId<=26.){
   // Satin black die-cast metal. A thin catchlight on the tilted bezel
   // survives minification. Only the recessed optical aperture emits.
   float edge=pow(1.-clamp(dot(planeN,-toAir),0.,1.),3.);
   float enamelLight=.33+.67*clamp(dot(planeN,normalize(vec3(-.38,.81,-.51))),0.,1.);
   float bezel=float(classId==25.);
   vec3 casing=(.0025+.019*dayWindow)*vec3(.78,.88,1.)*(.51+enamelLight+.56*edge+bezel*1.36);
   outgoingLight=.16*outgoingLight+casing+bezel*tungsten*drive*(.134+.64*smoothstep(.0,.53,planeN.y));
   if(classId==26.)outgoingLight+=vec3(1.,.708,.384)*drive*(2.6+2.76*max(0.,dot(planeN,-toAir)))+.09*dayWindow;
 }else if(drive>.0001&&receiver.y>.84&&receiver.y<6.56&&receiver.z< -5.46&&stonework>.0){
   float spill=streetLamps(receiver,normalize(mix(outsideN,planeN,.315)));
   // The return from pale stone is tinted by its actual albedo.
   // A broad shoulder on near-lens glints preserves the cut profile.
   vec3 reflectance=diffuseColor.rgb*(mineral+.47*ivory);
   outgoingLight+=reflectance*tungsten*drive*(2.05*spill/(1.+.305*spill))
                  *(.73+.27*rebate)*(1.-.17*rain);
 }
 // A warm, soft rim from the windows catches the inner faces of the order.
 outgoingLight+=roundOrder*tungsten*litRooms*airTime.z*.078*(.28+abs(planeN.x))*
   exp(-.87*abs(faceY-2.7));
 // White painted timber in the entrance. The old shell-light field
 // is from before the shutter beads. Reconstruct panel-edge occlusion
 // on their measured planes and retain sky along the rolled edges.
 if(ivory>.5&&abs(faceX)<.89&&faceY< -1.24&&airPoint.z< -6.098){
   float rail=min(min(abs(faceY+2.565)-.05,abs(faceY+3.141)-.047),
                  min(-1.342-faceY,faceY+3.562));
   float fieldEdge=min(rail,.249-abs(airPoint.z+6.438));
   float seat=smoothstep(-smoothBand,.006+smoothBand,fieldEdge);
   float recess=1.-.49*exp(-42.*abs(fieldEdge))*readable-.15*seat;
   float along=smoothstep(6.10,6.84,-airPoint.z);
   float beadLight=clamp(.63-.44*planeN.z+.32*planeN.y,.11,1.17);
   float foot=.61+.39*smoothstep(-3.66,-3.35,faceY);
   vec3 reflectedPaint=mix(vec3(1.,.788,.547),vec3(.779,.856,1.),along);
   outgoingLight=(.53*outgoingLight+diffuseColor.rgb*reflectedPaint*dayWindow*
     (.13+.68*along)*beadLight+.07*evening)*foot*recess;
 }
 // The prior visibility bake contains holes from the old gridded
 // fanlight. The new bead faces take continuous light across the arch.
 if(ivory>.5 && abs(faceX)<.93 && faceY> -1.04 && faceY<-.32 && airPoint.z< -6.65){
   float archShade=1.-.49*smoothstep(.95,1.12,length(vec2(faceX,faceY+1.58)));
   vec3 trim=vec3(.27,.28,.30)*dayWindow*(.35+.65*frontFacing)+.17*evening;
   outgoingLight=diffuseColor.rgb*trim*archShade;
 }
 float sillEdge=max(.0,min(.817-abs(faceX),-6.071-airPoint.z));
 outgoingLight*=1.-sill*(.54*exp(-10.*sillEdge)+.13*(1.-smoothstep(-7.19,-6.94,airPoint.z)));
 // The painted rebates sit well behind the stone. Keep their base
 // and the sides of the stiles in shade. The sill faces pick up sky.
 if(ivory>.5 && faceY<.04 && abs(faceX)>3.5){
   float baseLight=smoothstep(-3.76,-3.06,faceY);
   float jamb=1.-smoothstep(.0,.21,abs(abs(faceX)-9.)-1.29);
   float head=mix(-.75,-.04,jamb);
   float contact=exp(-max(.0,head-faceY)*8.7);
   outgoingLight*=vec3(.83,.858,.88)*(.72+.28*baseLight)*(1.-.39*contact);
   outgoingLight*=.69+.31*max(frontFacing,up);
   outgoingLight+=vec3(.052,.064,.085)*dayKey*up*rebate;
   outgoingLight+=vec3(.144,.159,.182)*dayWindow*(.51+.49*baseLight)*frontFacing*(1.-.57*contact);
   // Profile the painted kick panels and rails where the blinds meet the base.
   float bayAxis=abs(faceX)<7.?4.946:abs(faceX)<11.?9.034:13.453;
   float jambX=abs(abs(faceX)-bayAxis);
   float centreLight=smoothstep(7.,8.,bayAxis)*(1.-smoothstep(10.,12.,bayAxis));
   float panelX=centreLight>.5?abs(jambX-.081)-.41:abs(jambX-.026)-.421;
   float sectionX=(jambX>.56?abs(jambX-(centreLight>.5?.958:.824))-(centreLight>.5?.247:.163):panelX);
   // The chamfer along the inner arris of each painted glazing bar
   // catches street light. Roll off into the recessed lower rail.
   float centreBar=centreLight>.5?.556:abs(faceX)>11.&&faceX>0.?.613:.551;
   float toBar=abs(jambX-centreBar)-(centreLight>.5?.08:.044);
   float arris=min(toBar,min((centreLight>.5?1.346:1.106)-jambX,
                    min(faceY+3.089,(centreLight>.5?-.944:-.815)-faceY)));
   float lineWidth=.006+.41*stoneWidth;
   float paintLip=(1.-smoothstep(.001,lineWidth,abs(arris+.015)))*min(1.,.016/stoneWidth);
   float paintEdge=(1.-smoothstep(.0,lineWidth,abs(arris)))*min(1.,.024/stoneWidth);
   float fullLight=.81+.19*smoothstep(-3.09,-.66,faceY);
   outgoingLight*=vec3(.969,.958,.934)*(fullLight-.46*paintEdge);
   outgoingLight+=vec3(.149,.138,.126)*dayWindow*paintLip;
   // The photographed vents line up with the rails below each pane.
   if(faceX>3.5){
     if(centreLight>.5&&jambX<.56)sectionX=abs(jambX-.05)-.38;
     else sectionX=centreLight>.5?abs(jambX-.966)-.24:
          bayAxis>11.?min(abs(airPoint.x-13.348)-.47,min(abs(airPoint.x-12.5495)-.1875,abs(airPoint.x-14.238)-.25)):
          min(abs(airPoint.x-4.9195)-.4655,min(abs(airPoint.x-4.082)-.22,abs(airPoint.x-5.765)-.215));
   }
   float ridge=max(sectionX,faceX>3.5?abs(faceY+3.37)-.157:abs(faceY+3.339)-.129);
   float lip=1.-smoothstep(.005,.016+smoothBand,abs(ridge));
   float shade=1.-smoothstep(-smoothBand,smoothBand,ridge);
   float trim=lip*smoothstep(.007,.024,abs(planeN.z));
   outgoingLight*=1.-(.31*trim+.114*shade)*readable;
   outgoingLight+=vec3(.113,.111,.109)*dayWindow*readable*(1.-smoothstep(.0,.023+smoothBand,abs(.022-ridge)));
   if(shopUV.x< -9.9&&faceX>3.5&&faceY< -3.2){
     float blade=mix(.79,shopUV.y,1.-smoothstep(.01,.039,stoneWidth));
     float lips=1.-.31*exp(-max(-ridge,0.)*104.);
     vec3 paint=vec3(.335,.389,.442)*dayWindow+vec3(.026,.024,.023)*airTime.z;
     outgoingLight=paint*blade*lips;
   }
 }
 if(classId>=15.&&classId<=19.&&planeN.z<-.53){
   float shadeLight=.119+.88*airTime.x;
   vec3 glassRay=reflect(toAir,planeN);
   float coatAngle=pow(1.-clamp(abs(dot(toAir,planeN)),0.,1.),5.);
   vec3 coatLight=streetReturn(airPoint,glassRay,airColour(glassRay))*(1.-.89*airTime.z);
   // Silica reflects neutral light over the coloured screens. At
   // grazing angles the privacy layer becomes much less visible.
   coatLight=mix(coatLight,vec3(.086,.114,.156)*dayWindow,.11);
   if(classId<=17.){
     float lower=1.-smoothstep(-3.09,-2.71,airPoint.y);
     // The screened bays are backed. Light skims their exterior but does
     // not turn the entire shopfront into a lantern at night.
     vec3 backing=classId==17.?screenRed(airPoint.xy):vec3(.082,.138,.124)*(.84+.11*smoothstep(-3.1,-1.42,airPoint.y)+.07*sin(airPoint.x*4.));
     if(classId!=17.){
       vec4 printInk=craftTransfer(shopDecor,airPoint.xy,facadeDx.xy,facadeDy.xy);
       backing=mix(backing,vec3(.011)+.45*printInk.rgb,printInk.a);
     }
     float groundShade=smoothstep(-3.115,-2.85,airPoint.y)*(1.-smoothstep(-1.14,-.78,airPoint.y));
     float screenHeight=smoothstep(-3.1,-1.42,airPoint.y);
     float sheen=.231+.175*screenHeight+.59*coatAngle;
     // The lining is recessed. Give both the red and the dark privacy
     // screens a soft return from the sill and a narrow top shadow.
     float glazingLip=exp(-15.*abs(airPoint.y+3.056));
     float shading=1.-.37*exp(-4.3*abs(airPoint.y+.889));
     backing=backing*shading*(1.-.70*coatAngle)+vec3(.048,.038,.029)*glazingLip;
     outgoingLight=.034*outgoingLight+backing*(.73+.36*skyGain)*shadeLight*(.73+.27*groundShade-.14*lower)
       +coatLight*sheen+vec3(.017,.024,.031)*screenHeight*dayWindow;
     outgoingLight*=frameLight(airPoint.xy);
   }else{
     vec2 enamel=vec2(-airPoint.x-.025,-airPoint.y-.058)/.384+.5;
     float title=texture(shopDecor,(clamp(enamel,.01,.99)+vec2(7.,1.))/vec2(8.,3.)).r;
     outgoingLight+=coatLight*(.26+.54*coatAngle);
     outgoingLight+=shadeLight*(classId==18.?vec3(.022,.058,.112)+vec3(.65,.69,.63)*title:vec3(.39));
   }
 }
`

// The clear transoms above the coloured privacy sheets have a second
// surface. Trace through to the room-side lining and preserve the daylight
// returned by its high reveal. Extinguish the warm term with the room lamps.
const transom=`
 if(airPoint.z< -5.7&&planeN.z< -.65&&airPoint.y<.2&&airPoint.y> -1.78&&abs(airPoint.x)>3.51){
   vec2 lining=airPoint.xy+.48*toAir.xy/max(.22,toAir.z);
   float x=abs(lining.x+.025);
   float axis=x<7.?4.946:x<11.?9.034:13.453;
   float arch=1.-step(.1,abs(axis-9.034));
   float edge=min(mix(1.106,1.41,arch)-abs(x-axis),mix(-.82,-.04,arch)-lining.y);
   float openLight=smoothstep(-.045,.17,edge);
   float wash=exp(-2.54*abs(lining.y+1.07));
   float wing=clamp(.74+.21*sin(axis*1.9)+.07*cos(x),.43,1.);
   float drape=.79+.11*cos(5.3*lining.x)+.065*cos(12.8*lining.x);
   vec3 liningLight=vec3(.021,.029,.044)*airTime.x;
   liningLight+=vec3(1.,.609,.311)*litRooms*(.021+.153*airTime.z)*drape*wash*wing;
   outgoingLight+=liningLight*(.28+.72*openLight)*frameLight(airPoint.xy)
     *smoothstep(-1.78,-1.47,airPoint.y)*(1.-smoothstep(.02,.2,airPoint.y));
 }
`

async function stoneLightMap(){
 const res=await fetch(file('sandstone.png'))
 if(!res.ok)throw Error('Missing sandstone material')
 const bytes=await readBytePlane(new Uint8Array(await res.arrayBuffer()),1536*896*4)
 const t=new T.DataTexture(bytes,1536,896)
 t.generateMipmaps=true;t.minFilter=T.LinearMipmapLinearFilter;t.magFilter=T.LinearFilter
 t.anisotropy=4;t.needsUpdate=true
 return t
}

// Three Venetian bays. Both glazing and glazing bars occupied different
// parts of the same 54 mm cells. Recut the two together, keeping the deep
// stone lintels, shell-light addresses and the surrounding masonry untouched.
function repairVenetian(g){
 const {position:p,color,uv,finishCode:f}=g.attributes,ix=g.index.array
 const pane=!f,used=new Int8Array(p.count),keep=[]
 // The three centres are measured in metres from the frontage axis.
 const bays=[-9.008,0,9.008],pools=bays.map(()=>[])
 const bay=i=>Math.round((.025+p.getX(i))/9.008)+1
 function selected(i){
   const offset=bays[bay(i)]
   if(offset===undefined)return false
   const x=Math.abs(p.getX(i)+.025-offset),y=p.getY(i),z=p.getZ(i)
   if(x>1.48||y<.95||y>5.28||z> -5.74||z< -6.26)return false
   if(pane)return y>1.04&&z> -5.93
   if(i<50151)return false
   if(f.getX(i)===9)return y>1.04&&z> -5.93
   return f.getX(i)===1&&z< -5.90&&(offset?x>.57&&x<.94&&y<3.24:x>.60&&x<.90&&y<3.27)
 }
 for(let i=0;i<ix.length;i+=3){
   const a=ix[i],b=ix[i+1],c=ix[i+2]
   if(selected(a)&&selected(b)&&selected(c)){
     if(!used[a])used[a]=1
     if(!used[b])used[b]=1
     if(!used[c])used[c]=1
   }else{
     used[a]=used[b]=used[c]=-1
     keep.push(a,b,c)
   }
 }
 for(let i=0;i<used.length;i++)if(used[i]>0)pools[bay(i)].push(i)
 const sizes=pane?[3649,3716,3645]:[4481,4600,4481]
 if(pools.some((pool,i)=>pool.length!==sizes[i]))throw Error('Unexpected Venetian window geometry')
 pools.forEach((pool,i)=>makeBay(bays[i],pool))
 g.setIndex(keep)
 function makeBay(offset,pool){
   const {sin,cos,PI}=Math,spring=3.804
   function point(x,y,z,sky){
     const i=pool.pop()
     p.setXYZ(i,x-.025+offset,y,z)
     if(!pane){
       const stone=sky!==undefined
       f.setX(i,stone?12:9)
       color.setXYZ(i,stone?.52:.71,stone?.43:.69,stone?.35:.63)
       uv.setXY(i,stone?-1.5:-4,sky??.72)
     }
     return i
   }
   function strip(a,b,loop=false){
     for(let i=0;i<a.length-(loop?0:1);i++){
       const j=(i+1)%a.length
       keep.push(a[i],a[j],b[i],b[i],a[j],b[j])
     }
   }
   function arc(x,y,r,start,end,n,z){
     return Array.from({length:n+1},(_,i)=>{
       const t=start+(end-start)*i/n
       return point(x+r*sin(t),y+r*cos(t),z)
     })
   }
   if(pane){
     const z=-5.837
     const hub=point(0,spring,z),edge=arc(0,spring,1.47,-PI/2,PI/2,72,z)
     for(let i=1;i<edge.length;i++)keep.push(hub,edge[i-1],edge[i])
     const row=y=>[-1.46,1.46].map(x=>point(x,y,z))
     strip(row(spring),row(.952))
   }else{
     // Fillets at the base and neck separate the smooth shafts from the
     // turned capitals. Each ring's seam shares its vertices and normals.
     const profile=[
       [.956,.145,.43],[1.01,.145,.61],[1.022,.14,.68],
       [1.03,.126,.56],[1.042,.139,.72],[1.057,.14,.78],
       [1.069,.133,.80],[1.082,.115,.66],[1.103,.112,.73],
       [1.75,.111,.78],[2.55,.107,.76],[3.09,.102,.64],
       [3.102,.11,.67],[3.111,.117,.66],[3.124,.114,.57],
       [3.131,.106,.49],[3.162,.112,.58],[3.176,.13,.64],
       [3.193,.141,.64],[3.211,.141,.58],[3.222,.132,.53],
       [3.233,.15,.47],[3.273,.15,.38]
     ]
     for(const side of [-1,1]){
       let lower
       for(const [y,r,sky] of profile){
         const ring=Array.from({length:28},(_,i)=>{
           const a=2*PI*i/28
           return point(side*.752+r*cos(a),y,-6.101-r*sin(a),sky)
         })
         if(lower)strip(lower,ring,true)
         lower=ring
       }
     }
     // Nine scallops terminate on a pierced band around the springing.
     const fan=(r,z,n=54)=>arc(0,spring,r,-PI/2,PI/2,n,z)
     const band=(x,y,r,w,z,n,span=PI)=>{
       const ring=(d,depth)=>arc(x,y,d,-span/2,span/2,n,depth)
       const outer=ring(r+w,z),inner=ring(r-w,z)
       strip(ring(r+w,z+.018),outer)
       strip(outer,inner)
       strip(inner,ring(r-w,z+.018))
     }
     function bar(x,y,X,Y,w,z){
       const length=Math.hypot(X-x,Y-y),a=(Y-y)*w/length,b=(x-X)*w/length
       const side=(s,h)=>[point(x+a*s,y+b*s,h),point(X+a*s,Y+b*s,h)]
       const left=side(-1,z),right=side(1,z)
       strip(side(-1,z+.018),left)
       strip(left,right)
       strip(right,side(1,z+.018))
     }
     const half=PI/18,r=1.16,w=r*Math.tan(half)
     for(let j=-4;j<=4;j++){
       const a=2*j*half
       const outer=arc(0,spring,1.47,a-half,a+half,14,-5.893)
       const inner=arc(r*sin(a),spring+r*cos(a),w,a-PI/2,a+PI/2,14,-5.893)
       strip(outer,inner)
       strip(inner,arc(r*sin(a),spring+r*cos(a),w,a-PI/2,a+PI/2,14,-5.854))
       if(j<4){
         const s=sin(a+half),c=cos(a+half)
         bar(.775*s,spring+.775*c,1.195*s,spring+1.195*c,.008,-5.897)
       }
     }
     for(let j=-9;j<=9;j++){
       const t=j*PI/19
       band(.741*sin(t),spring+.741*cos(t),.053,.006,-5.903,14,2*PI)
     }
     for(const r of [.682,.8])strip(fan(r+.007,-5.906),fan(r-.007,-5.906))
     band(0,spring,.176,.009,-5.907,24)
     for(const s of [-1,1]){
       bar(.088*s,spring+.152,.342*s,spring+.594,.008,-5.909)
       bar(.174*s,spring,.574*s,spring,.01,-5.902)
       for(const x of [.178,.562,.942,1.265,1.425]){
         bar(x*s,.957,x*s,x<.9?spring:3.264,x<.19?.01:x>1.4?.04:.028,-5.898)
       }
     }
     for(const y of [1.536,2.076,2.616,3.156]){
       bar(-1.29,y,1.29,y,y===2.076?.025:.01,-5.907)
     }
     bar(-1.44,1.012,1.44,1.012,.054,-5.908)
   }
 }
}

export async function frontMaterials(){
 const loader=new T.TextureLoader()
 const [depth,quarry,horizon,opposite,lookup,decor,lining]=await Promise.all([
   loader.loadAsync(file('district/sill-depth.png')),
   loader.loadAsync(file('district/quarry.webp')),
   loader.loadAsync(file('district/front-horizon.png')),loader.loadAsync(file('windows-view.webp')),stoneLightMap(),
   loader.loadAsync(file('craft-glass.webp')),
   loader.loadAsync(file('district/hall-lining.webp'))
 ])
 decor.flipY=false;decor.anisotropy=4
 lining.colorSpace=T.SRGBColorSpace
 depth.flipY=false
 depth.magFilter=depth.minFilter=T.NearestFilter
 depth.generateMipmaps=false
 quarry.wrapS=quarry.wrapT=T.RepeatWrapping
 quarry.anisotropy=4
 horizon.flipY=false;horizon.anisotropy=4
 opposite.colorSpace=T.SRGBColorSpace
 opposite.anisotropy=4
 function coat(m,kind){
    const base=m.onBeforeCompile
    m.customProgramCacheKey=()=> 'front-crafts-60-'+kind
    m.onBeforeCompile=function(s,gl){
      base.call(this,s,gl)
      const window=kind==='pane'
      s.uniforms.oppositeWall={value:opposite}
      if(window)s.uniforms.hallLining={value:lining}
      if(!window){
        s.uniforms.faceHorizon={value:horizon}
        s.uniforms.grainCast={value:quarry}
        s.uniforms.lampDepth={value:depth}
        s.vertexShader=s.vertexShader.replace('#include <project_vertex>',
          'if((finishCode==12.&&uv.x< -1.4)||(finishCode==9.&&uv.x< -3.9)||(finishCode==13.&&uv.x< -4.9))openAir=vec2(uv.y,.64);\n#include <project_vertex>')
        s.uniforms.shopDecor={value:decor}
        s.vertexShader='varying float fixtureY;varying vec2 shopUV;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n shopUV=uv;fixtureY=position.y;\n#if defined(VENVIEWER_IONIC) && defined(USE_INSTANCING)\nfixtureY+=3.6885;\n#endif\n')
      }
      s.uniforms.stoneLight={value:lookup}
      const shared=window?'uniform sampler2D hallLining; uniform float hallDrape[5],hallBulb[5];\n':projectorGLSL+'uniform sampler2D faceHorizon,shopDecor,grainCast; varying vec2 shopUV;varying float fixtureY;\n'
      s.fragmentShader=project+shared+s.fragmentShader
        .replace('// FRONT_STONE',surface)
        .replace('#include <opaque_fragment>',(window?glass+transom:stone)+'\n#include <opaque_fragment>')
    }
 }
 coat.repair=g=>{if(g.attributes.finishCode){repairEntrance(g);archMoulding(g)}fanlight(g);repairVenetian(g)}
 return coat
}

