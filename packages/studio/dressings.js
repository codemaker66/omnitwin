import {billow,blend,pleats} from './clothFlight.js'
export {setOpening,stepCloth,drawCurtains} from './clothFlight.js'
// World-space centres of the actual covering planes. Order follows the
// principal view of each wall. The pull remains clickable when the cloth
// is gathered, including a completely raised shade.
import {Box3,Matrix4,Ray,Vector3} from './vendor/three.module.js'
import {dress as reception} from './craft/reception.js'
import {dress as grand} from './craft/windows.js'
import {dress as suite} from './craft/conveners.js'
import {dress as gallery} from './craft/galleries.js'
const makers={reception,'grand-hall':grand,lady:suite,deacon:suite,north:gallery,south:gallery}
const bay=(x,z,a,b,halfW,initial=1,axis='z')=>({x,y:(a+b)/2,z,halfW,halfH:(b-a)/2,axis,initial})
const locations={
 reception:[-4.045,-6.265,-8.485,-10.705].map(x=>bay(x,18.355,-2.90,-.02,1.1,0)),
 'grand-hall':[-9.035,-4.915,-.025,4.865,8.985].map((x,i)=>bay(x,[-5.664,-5.967,-5.367,-5.963,-5.714][i],.915,i%2?3.25:4.94,i%2?.615:1.35)),
 lady:[bay(-4,18.54,1.24,5.08,.93)],
 deacon:[bay(-11.136,18.54,1.24,5.08,.93),bay(-13.426,18.54,1.24,5.08,.93),bay(-13.253,12.69,1.24,5.08,.93)],
 north:[bay(-11.202,3.3765,8.29,9.65,.8355,1,'x'),bay(-11.187,-3.5365,8.29,9.65,.8515,1,'x'),bay(-9.05,-6.311,7.85,9.01,1.34)],
 south:[bay(11.167,-3.461,8.45,9.64,.855,1,'x'),bay(11.157,3.501,8.26,9.64,.851,1,'x'),bay(9.035,-6.196,7.82,9,1.325,.75)]
}
export const windowsFor=id=>Object.hasOwn(locations,id)?locations[id]:[]
export const treatment=id=>id==='north'||id==='south'?'blind':'curtain'
export const getOpening=(d,i)=>d.cloth?.[i]?.goal??windowsFor(d.id)[i]?.initial
const sat=x=>Math.max(0,Math.min(1,x))
function profile(g,p,desc,blind){
 if(blind)return null
 const pos=g.attributes.position,n=pos.count
 const lower=new Float32Array(n),loose=new Float32Array(n)
 const top=desc.y+desc.halfH
 for(let j=0;j<n;j++){
   const u=sat((top-(pos.getY(j)+p[3*j+1])*.5)/(2*desc.halfH))
   const travel=Math.abs(pos.getX(j)-p[3*j])
   lower[j]=u*u*(3-2*u)
   // Keep wall hooks and track rings fixed. The free edge moves most.
   loose[j]=lower[j]*lower[j]*sat(travel/.19)
 }
 return {lower,loose}
}
// Cabinet batches combine thousands of tiny mouldings per wall. Bound
// consecutive runs of faces once, then test only runs crossed by the ray.
// Both endpoint shapes bound every horizontal blend. Allow the extra
// travel of the cloth in depth, even at the peak of its return swing.
const span=48*3,boxes=new WeakMap()
const local=new Ray(),inverse=new Matrix4()
const a=new Vector3(),b=new Vector3(),c=new Vector3(),contact=new Vector3()
function indexRuns(g,end){
 const p=g.attributes.position.array,ix=g.index.array,runs=[]
 for(let j=0;j<ix.length;j+=span){
   const box=new Box3(),last=Math.min(ix.length,j+span)
   for(let k=j;k<last;k++){
     const n=3*ix[k]
     box.expandByPoint(a.fromArray(p,n))
     if(end)box.expandByPoint(a.fromArray(end,n))
   }
   if(end)box.expandByScalar(billow)
   runs.push(box)
 }
 boxes.set(g,runs)
 return runs
}
export function nearer(m,cast,limit,any=false){
 if(!m.visible||!m.layers.test(cast.layers))return limit
 const g=m.geometry
 if(!g.index)return cast.intersectObject(m,false).reduce((z,h)=>Math.min(z,h.distance),limit)
 local.copy(cast.ray).applyMatrix4(inverse.copy(m.matrixWorld).invert())
 if(g.boundingSphere&&!local.intersectsSphere(g.boundingSphere))return limit
 const runs=boxes.get(g)||indexRuns(g)
 const ix=g.index.array,p=g.attributes.position.array
 for(let j=0;j<runs.length;j++){
   if(!local.intersectsBox(runs[j]))continue
   const last=Math.min(ix.length,(j+1)*span)
   for(let k=j*span;k<last;k+=3){
     a.fromArray(p,3*ix[k]);b.fromArray(p,3*ix[k+1]);c.fromArray(p,3*ix[k+2])
     if(!local.intersectTriangle(a,b,c,false,contact))continue
     const t=contact.applyMatrix4(m.matrixWorld).distanceTo(cast.ray.origin)
     if(t>=cast.near&&t<=cast.far&&t<limit){
       if(any)return t
       limit=t
     }
   }
 }
 return limit
}
// Endpoint generation and rest profiles are independent of a user's live
// curtain setting. Send only changed channels and one shared hem profile.
export function prepareWindow(T,Cabinet,d,i){
 const first=new Cabinet(d),last=new Cabinet(d),fn=makers[d.id]
 fn(T,first,d,i,0);fn(T,last,d,i,1)
 const endpoint=Array.from(last.packs.values()),results=first.geometry()
 if(!results.length||results.length!==endpoint.length)throw Error('Window pack mismatch '+d.id)
 const desc=windowsFor(d.id)[i],blind=treatment(d.id)==='blind'
 for(const [j,result] of results.entries()){
   const {g}=result,b=endpoint[j]
   if(g.index.count!==b.index.length||g.index.array.some((n,q)=>n!==b.index[q]))throw Error('Curtain topology '+d.id)
   const shape=profile(g,b.xyz,desc,blind),channels=[]
   for(const [key,end] of [['position',b.xyz],['normal',b.norm],['color',b.rgb],['uv',b.uv]]){
     const attribute=g.attributes[key]
     if(!attribute&&!end.length)continue
     const tail=new Float32Array(end)
     if(!attribute||tail.length!==attribute.array.length||!tail.every(Number.isFinite))throw Error('Curtain attribute '+key)
     if(tail.some((n,q)=>n!==attribute.array[q]))channels.push([key,tail])
   }
   result.cover={i,shape,channels}
 }
 return results
}
export async function hang(T,Cabinet,d,prepared=null){
 d.openings??={value:new Float32Array(5).fill(1)}
 d.cloth=[]
 if(!makers[d.id])return
 d.form.traverse(m=>{if(m.isMesh&&m.geometry.index)indexRuns(m.geometry)})
 for(const [i,desc] of windowsFor(d.id).entries()){
   const results=prepared?prepared.filter(m=>m.cover.i===i):prepareWindow(T,Cabinet,d,i)
   if(!results.length)throw Error('Missing covering '+d.id+' '+i)
   const start=d.form.children.length
   await Cabinet.attach(d,d.form,results)
   const meshes=d.form.children.slice(start),streams=[],blind=treatment(d.id)==='blind'
   for(const [j,mesh] of meshes.entries()){
     mesh.userData.cover=i
     const g=mesh.geometry,{shape,channels}=results[j].cover
     for(const [key,tail] of channels){
       const attribute=g.attributes[key]
       streams.push({attribute,start:attribute.array.slice(),end:tail,shape,position:key==='position'})
       attribute.setUsage(T.DynamicDrawUsage)
       if(key==='position'){
         pleats(shape,g,tail,desc)
         indexRuns(g,tail)
         g.computeBoundingBox()
         const endAttr=new T.BufferAttribute(tail,3)
         g.boundingBox.union(new T.Box3().setFromBufferAttribute(endAttr))
         if(shape)g.boundingBox.expandByScalar(billow)
         g.boundingBox.getBoundingSphere(g.boundingSphere)
       }
     }
   }
   const set={meshes,streams,blind,head:0,hem:0,sway:0,value:0,goal:desc.initial,duration:0}
   d.cloth.push(set);blend(set,desc.initial);d.openings.value[i]=desc.initial
 }
}
export function hitCloth(d,raycaster){
 if(!d?.cloth?.length||!d.form.visible||!d.root.visible||d.t<.99)return -1
 const {origin:o,direction:v}=raycaster.ray
 let closest=Infinity,hit=-1
 for(const [i,w] of windowsFor(d.id).entries()){
   const m=d.cloth[i].meshes
   if(!m.some(k=>k.visible&&k.layers.test(raycaster.layers)))continue
   const axis=w.axis,across=axis==='x'?'z':'x'
   if(Math.abs(v[axis])<.001)continue
   const depth=(w[axis]-o[axis])/v[axis]
   const x=o[across]+v[across]*depth-w[across],y=o.y+depth*v.y-w.y
   if(depth<0||Math.abs(x)>w.halfW+.92||Math.abs(y)>w.halfH+.95)continue
   let t=depth>=raycaster.near&&depth<=raycaster.far&&Math.abs(x)<=w.halfW&&Math.abs(y)<=w.halfH?depth:Infinity
   for(const item of m)t=nearer(item,raycaster,t)
   if(t<closest){closest=t;hit=i}
 }
 if(hit<0)return -1
 // The virtual pull remains on the window when the fabric is gathered.
 // Allow for glazing beads, but never reach through a pier or a furnishing.
 const limit=closest-.05
 let clear=true
 d.form.traverseVisible(m=>{
   if(clear&&m.isMesh&&m.userData.cover===undefined&&nearer(m,raycaster,limit,true)<limit)clear=false
 })
 return clear?hit:-1
}
