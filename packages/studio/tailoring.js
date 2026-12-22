// Pattern pieces in millimetres for the two credited GLB figures. Garment
// vertices inherit barycentric bone weights from the existing jacket and
// shirt surface so the folds survive the same animation and pose export.
import * as T from './vendor/three.module.js'

const {sin,cos,PI,abs,max,min,hypot}=Math, tau=PI*2
const mix=(a,b,t)=>a+(b-a)*t
const clamp=(x,a=0,b=1)=>max(a,min(x,b))
function front(suit,shirt){
 const bins=Array.from({length:80},()=>[])
 for(const g of [suit.geometry,shirt.geometry]){
   const {position:p,skinIndex:j,skinWeight:w}=g.attributes
   const pts=Array.from({length:p.count},(_,i)=>({
     x:p.getX(i)*1000,y:p.getY(i)*1000,z:p.getZ(i)*1000,
     weights:Array.from({length:4},(_,k)=>[j.getComponent(i,k),w.getComponent(i,k)]).filter(v=>v[1]>0)
   }))
   const i=g.index.array
   for(let k=0;k<i.length;k+=3){
     const a=pts[i[k]],b=pts[i[k+1]],c=pts[i[k+2]]
     const lo=min(a.x,b.x,c.x),hi=max(a.x,b.x,c.x)
     const y0=min(a.y,b.y,c.y),y1=max(a.y,b.y,c.y)
     if(y1<900||lo>180||hi< -180||max(a.z,b.z,c.z)<-40)continue
     const det=(a.x-c.x)*(b.y-c.y)-(a.y-c.y)*(b.x-c.x)
     if(abs(det)<.001)continue
     const tri={a,b,c,lo,hi,u:(b.y-c.y)/det,v:(c.x-b.x)/det,r:(c.y-a.y)/det,s:(a.x-c.x)/det}
     for(let h=Math.floor(y0/20);h<=Math.floor(y1/20);h++)bins[h].push(tri)
   }
 }
 const bones=new Float64Array(17)
 return (x,y)=>{
   let best=-60,tri,wa,wb
   for(const t of bins[Math.floor(y/20)]||[]){
     if(x<t.lo||x>t.hi)continue
     const xx=x-t.c.x,yy=y-t.c.y
     const a=t.u*xx+t.v*yy,b=t.r*xx+t.s*yy
     if(a<-.00001||b<-.00001||a+b>1.00001)continue
     const z=t.a.z*a+t.b.z*b+t.c.z*(1-a-b)
     if(z>best){best=z;tri=t;wa=a;wb=b}
   }
   if(!tri)return {z:best,skin:[[2,1]]}
   bones.fill(0)
   for(const [i,w] of tri.a.weights)bones[i]+=w*wa
   for(const [i,w] of tri.b.weights)bones[i]+=w*wb
   for(const [i,w] of tri.c.weights)bones[i]+=w*(1-wa-wb)
   const skin=[]
   for(let i=0;i<bones.length;i++)if(bones[i]>.00001)skin.push([i,bones[i]])
   return {z:best,skin}
 }
}

function pattern(source,surface){
 const parts=new Map()
 function piece(name,tint,roughness,metalness=0,reference){
   const mat=new T.MeshStandardMaterial({color:tint,roughness,metalness,side:T.DoubleSide,vertexColors:true})
   mat.name=name
   if(reference){
     mat.map=reference.map
     mat.normalMap=reference.normalMap
     mat.normalScale.setScalar(.37)
   }
   const xyz=[],rgb=[],uv=[],bones=[],weights=[],index=[]
   parts.set(name,{mat,xyz,rgb,uv,bones,weights,index})
   return (cols,rows,fn)=>{
     const start=xyz.length/3
     for(let i=0;i<=rows;i++)for(let j=0;j<=cols;j++){
       const [x,y,elevation,gain=1,absolute=false,skinOverride]=fn(j/cols,i/rows,j,i)
       const {z,skin}=surface(x,y)
       xyz.push(x*.001,y*.001,(absolute?elevation:z+elevation)*.001)
       if(Array.isArray(gain))rgb.push(...gain)
       else rgb.push(gain,gain,gain)
       uv.push(x*.019,y*.019)
       const w=skinOverride||skin
       w.sort((a,b)=>b[1]-a[1])
       const sum=w.slice(0,4).reduce((s,v)=>s+v[1],0)
       for(let k=0;k<4;k++){
         bones.push(w[k]?.[0]??0)
         weights.push((w[k]?.[1]??0)/sum)
       }
       if(i&&j){
         const q=start+i*(cols+1)+j
         index.push(q-cols-2,q-1,q,q-cols-2,q,q-cols-1)
       }
     }
     return {xyz,start,cols,rows}
   }
 }
 function make(tie){
   const meshes=new Map()
   for(const [name,p] of parts){
     const g=new T.BufferGeometry()
     g.setAttribute('position',new T.Float32BufferAttribute(p.xyz,3))
     g.setAttribute('color',new T.Float32BufferAttribute(p.rgb,3))
     g.setAttribute('uv',new T.Float32BufferAttribute(p.uv,2))
     g.setAttribute('skinIndex',new T.Uint16BufferAttribute(p.bones,4))
     g.setAttribute('skinWeight',new T.Float32BufferAttribute(p.weights,4))
     g.setIndex(p.index)
     g.computeVertexNormals()
     const o=name==='Tie_Burgundy'&&tie?tie:new T.SkinnedMesh(g,p.mat)
     if(o===tie){o.geometry=g;o.material=p.mat}
     else {
       o.name=name
       o.bind(source.skeleton,source.bindMatrix)
       source.parent.add(o)
     }
     o.castShadow=o.receiveShadow=true
     o.frustumCulled=false
     o.layers.enable(2)
     meshes.set(name,g)
   }
   return meshes
 }
 return {piece,make}
}

// Short pinned strips. Each strip has a free hem, distance constraints,
// viscous damping, a spring to the fold and unilateral chest contact.
// Integrate a fixed history from the drive at the requested time. Seeking
// or baking a still never depends on which movie frame was drawn last.
function drape(patch,weight,fall,lag){
 const {cols,rows,xyz,start}=patch
 const n=rows+1
 const rest=new Float64Array(n*3),pos=new Float64Array(n*3),last=new Float64Array(n*3)
 const lengths=new Float64Array(n)
 const normal=new Float64Array(n)
 const mid=3*(start+Math.floor(cols/2))
 for(let i=0;i<n;i++){
   const k=i*3,j=mid+k*(cols+1)
   rest.set(xyz.slice(j,j+3),k)
   if(i){
     lengths[i]=hypot(rest[k]-rest[k-3],rest[k+1]-rest[k-2],rest[k+2]-rest[k-1])
     normal[i]=clamp((rest[k+2]-rest[k-1])/(rest[k+1]-rest[k-2]),-.6,.6)
   }
 }
 return (geom,time,{speed=0,phase=0,talk=0,turn=0,duration}={})=>{
   // Match the ambient forcing across an exported loop boundary.
   const t0=duration?tau*time/duration:time
   const cycle=f=>duration?t0*Math.round(f*duration/tau):time*f
   const dt=1/80,step=clamp(speed/1.17),pivot=clamp(turn*.56,-1,1)
   pos.set(rest);last.set(rest)
   for(let frame=-14;frame<=0;frame++){
     const t=frame*dt,beat=tau*(phase+frame*dt*.97)+lag
     const fx=.23*sin(cycle(2.93)+2.93*t+lag)+(2.1*sin(beat)+.49*sin(3*beat))*step-2.5*pivot
     const fz=.17+.29*cos(cycle(3)+t*3)+.46*talk+(1.34+1.47*sin(2*beat))*step+.62*abs(pivot)
     for(let i=1;i<n;i++){
       const k=3*i,s=i/rows
       for(let j=k;j<k+3;j++){
         const a=j-k,acc=a===0?fx:a===1?-fall:fz
         const p=pos[j]
         pos[j]=p+.787*(p-last[j])+dt*dt*((rest[j]-p)*(225+475*(1-s))+weight*s*acc)
         last[j]=p
       }
     }
     for(let rep=0;rep<3;rep++)for(let i=1;i<n;i++){
       const k=3*i,dx=pos[k]-pos[k-3],dy=pos[k+1]-pos[k-2],dz=pos[k+2]-pos[k-1]
       const ratio=(1-lengths[i]/max(1e-8,hypot(dx,dy,dz)))*(i===1?1:.5)
       if(i!==1){pos[k-3]+=dx*ratio;pos[k-2]+=dy*ratio;pos[k-1]+=dz*ratio}
       pos[k]-=dx*ratio;pos[k+1]-=dy*ratio;pos[k+2]-=dz*ratio
       pos[k+2]=max(pos[k+2],rest[k+2]+normal[i]*(pos[k+1]-rest[k+1])-.0006)
     }
   }
   const field=geom.attributes.position
   for(let i=0;i<n;i++){
     const k=3*i,s=i/rows
     const pin=lag===0?clamp((.83-s)/.26):1
     const twist=.0009*(sin(tau*phase-s*3+lag)*step+.38*pivot+.13*sin(cycle(3)))*s
     for(let j=0;j<=cols;j++){
       const id=start+(cols+1)*i+j,u=3*id
       field.setXYZ(id,xyz[u]+pin*(pos[k]-rest[k]),xyz[u+1]+pin*(pos[k+1]-rest[k+1]),
         xyz[u+2]+pin*(pos[k+2]-rest[k+2]+twist*(2*j/cols-1)))
     }
   }
   field.needsUpdate=true
 }
}
// A continuous cut hides the rectangular shirt insert in the flat source.
// The lapel, collar stand, welt and button faces have independent rolled edges.
function jacket(male,piece,suit,shirt,tint,brass,enamel){
 const wool=piece('Worsted_Deep',tint,.67,0,suit.material)
 const cotton=piece('Dressed_Cotton',0xfff8e9,.72,0,shirt.material)
 const H=male?1499:1419,k=male?1:.88
 for(const side of [-1,1]){
   const x=v=>side*v*k
   const gap=t=>max(0,71-74*clamp(t/279)**1.33)
   const outside=t=>t<70?76+.96*t:143+8*sin((t-70)*.008)
   const outer=t=>100-99*clamp((t-68)/225)**1.22
   // Left and right front panels, tapering into the original sleeve.
   wool(23,43,(u,v)=>{
      const t=4+v*416,a=gap(t),hem=clamp((413-t)/47)
      const end=outside(t),left=side<0?-5*clamp((t-289)/31):1
      const x0=x(mix(a+left,end,u))
      const fly=1+1.3*(1-u)+.49*sin(v*16+3*u)
      return [x0,H-k*t,hem*fly+(side<0?.69:.32),(.72+.27*u)*(.81+.19*hem)]
   })
   // A notched edge between collar and lapel.
   const tucks=[0,2,5,10,17,25,35,43,48,49,54,59,61,62,68,79,99,117,139,169,199,229,257,271,283,291]
   wool(14,tucks.length-1,(u,v,j,i)=>{
      const t=tucks[i]
      const inside=max(-1.24,gap(t)-4.7)
      const notch=t===49?83:t===54?70:t===59?101:t===61?108:null
      const edge=notch??(t<49?75+t*.29:t<138?110-.16*(t-62):max(inside+1,outer(t)))
      const b=clamp((310-t)/125)
      const roll=3.4*b*sin(PI*u**.72)
      const welt=.6*sin(PI*u*6)*(1-u)
      const raised=4+b*(2+roll+welt)+(side<0?.44:.22)+(male?5.8*clamp((t-70)/52)*clamp((296-t)/64)*(1-u*u):0)
      const seam=j===14||j===0?.67:j===13?.83:1
      return [x(mix(inside,edge,u)),H-k*t,raised,seam*(.9+.19*b+.23*sin(PI*u))]
   })
   // Rolled collar edge under the scarf or Windsor knot.
   if(male)cotton(15,15,(u,v)=>{
      const p=mix(16,63,u),q=mix(38,39,u)
      const t=4+v*(74-21*u)
      return [x(mix(p,q,v)),H-t*k,5+.8*cos(PI*u)+7*sin(PI*u)*(1-v),.87+.13*sin(PI*u)]
   })
 }
 // Neck stand, rounded at the fold.
 if(male){
   // A stand wrapped around the actual neckline below the collar.
   cotton(52,10,(u,v)=>{
     const a=tau*(u-.5),r=1-v
     const radius=65+51*r
     return [radius*sin(a),1497+33*v-3*cos(a),-29+(75-3*r)*cos(a),
       .92+.08*v,true,[[2,1-.49*v],[3,.49*v]]]
   })
 }
 if(male)cotton(38,7,(u,v)=>{
   const a=tau*(u-.5)
   return [(67+1.7*sin(v*PI))*sin(a),1529-41*v-8*cos(a),
     (74+3*sin(v*PI))*cos(a)-24,.99-.2*v,true,[[2,.42],[3,.58]]]
 })
 // Pocket welt and folded silk square.
 wool(13,4,(u,v)=>[k*(92+50*u),H-k*(157-4*u+9*v),4.25+sin(PI*v),.68+.52*sin(PI*v)])
 cotton(14,3,(u,v)=>[k*(97+38*u),H-k*(151-5*u+6*v+3*abs(2*u-1)),3.8, .79+.18*cos(u*PI*3)])
 // Small gilt rosette with dark enamel, in the palette of the hall.
 const medallion=(fn,x,y,r,z,shape=0)=>{
   fn(32,6,(u,v)=>{
     const a=tau*u,R=r*(.003+.997*v)*(1+shape*cos(8*a))
     return [x+R*cos(a),y+R*sin(a),z+r*.14*(1-v*v),.89+.11*sin(v*PI)]
   })
 }
 const px=75*k,py=H-89*k
 medallion(brass,px,py,9*k,12,.094)
 medallion(enamel,px,py,6.3*k,13.2)
 medallion(brass,px,py,3.6*k,14.5,.48)
 for(let i=0;i<2;i++){
   const y=H-k*(331+58*i)
   medallion(enamel,0,y,9*k,4.1)
   medallion(brass,0,y,6.5*k,5.1)
   medallion(enamel,0,y,4.8*k,6)
 }
}
function windsor(piece){
 const tie=piece('Tie_Burgundy',0x7f2539,.44)
 // Dimple under a soft rounded Windsor. The blade tucks behind
 // the lower fastening and clears the previously protruding shirt.
 const blade=tie(16,32,(u,v,j)=>{
   const s=u*2-1
   const width=12+19*v**.67-17*clamp((v-.61)/.21)
   const pleat=-3.25*(1-v)**4*cos(s*PI*1.6)
   const light=j===0||j===16?.65:.91+.14*cos(PI*s)
   const taper=clamp((v-.56)/.40)
   const y=1476-v*(287-22*s*s)
   return [s*width,y,6.3+1.8*cos(s*PI*.5)+pleat-6.2*taper-15*clamp((1251-y)/19),
     light*(1+.027*sin(16*PI*v+2.7*s))]
 })
 tie(22,10,(u,v)=>{
   const s=u*2-1
   return [(21-7*v+sin(v*PI))*s,1499-v*38-2*s*s,12+6.6*cos(s*PI*.5)+2.4*sin(PI*v),
     .87+.21*sin(PI*v)-.13*s*s]
 })
 return [drape(blade,.51,.29,0)]
}
function foulard(piece){
 const silk=piece('Silk_Madder',0xb55b41,.43)
 const cream=piece('Silk_Champagne',0xfad79c,.42)

 // Bias cut. Gather the bias strip asymmetrically into the front knot.
 silk(52,12,(u,v)=>{
   const a=tau*(u-.5),f=cos(a),ridge=1.7*sin(v*PI*5+sin(a))
   const x=sin(a)*(59+19*v+ridge)
   const centre=1424-11*f-4*sin(a)
   const y=centre+(1-2*v)*(16+3*f)-7*cos(a+.32)
   const z=(71+18*v+ridge)*f-19
   return [x,y,z,.91+.138*sin(v*PI*5+sin(a)),true,[[2,.65],[3,.35]]]
 })
 const pieces=[]
 for(const side of [-1,1]){
   const near=side<0
   const end=near?-54:12
   const length=near?93:142
   const flap=silk(16,18,(u,v,j,i)=>{
     const s=2*u-1
     const x=mix(-17,end,v)+(9+v*8)*s+2.2*sin(tau*v)
     const y=1401-v*(length+side*17*s)
     const z=(near?16:10)+3.4*sin(s*4+.8*v)*(1-.49*v)+1.6*cos(v*7)
     const band=(i===15||j===1||j===15)
     const tone=band?[1.78,3.15,2.41]:.92+.13*cos(4*s+v)
     return [x,y,z,tone]
   })
   pieces.push(drape(flap,near?.58:.68,.82,side*.8))
 }
 silk(20,12,(u,v)=>{
    const s=2*u-1,t=2*v-1
    return [-18+20*s-4*t,1399-19*t-3*s,
      25+7*cos(s*PI*.5)+3*cos(t*PI*.5)+1.2*sin(s*PI*2+t),
      .94+.12*cos(s*PI*2+t)-.15*s*s]
 })
 cream(12,4,(u,v)=>[-38+40*u,1394+6*u-2*v,26+7*sin(u*PI)+3.5+sin(u*4*PI),.92])
 return pieces
}

export function tailoring(body,name){
 const male=name==='man'
 let suit,shirt,original
 const tint=male?0x334251:0x1e4843
 body.traverse(o=>{
   if(!o.isSkinnedMesh)return
   const m=o.material
   if(m.name.startsWith('Suit_')){suit=o;m.color.setHex(tint);m.roughness=.71}
   if(m.name==='Shirt_White'){shirt=o;m.color.setHex(0xfff8e9);m.roughness=.75}
   if(m.name==='Tie_Burgundy')original=o
   if(m.name==='Leather_Black'){m.color.setHex(0x332921);m.roughness=.295}
 })
 if(!suit||!shirt)return ()=>{}
 const {piece,make}=pattern(suit,front(suit,shirt))
 const brass=piece('Pin_Brass',0xe6ba75,.243,.89)
 const enamel=piece('Pin_Enamel',0x122321,.31,.29)
 jacket(male,piece,suit,shirt,tint,brass,enamel)
 const cloth=male?windsor(piece):foulard(piece)
 const all=make(original),g=all.get(male?'Tie_Burgundy':'Silk_Madder')
 g.attributes.position.setUsage(T.DynamicDrawUsage)
 g.attributes.normal.setUsage(T.DynamicDrawUsage)
 return (time,info)=>{
   for(const move of cloth)move(g,time,info)
   g.computeVertexNormals()
 }
}

