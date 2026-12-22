import {Sphere,Vector3} from './vendor/three.module.js'
import {nearer} from './dressings.js'
import {footprint} from './placement.js'

// The circular sheet represents equally spaced places, but the first
// seat can be anywhere on the rim. Object order is the guest record's
// order and does not have to run clockwise.
export function cardTable(item){
 if(!item?.id||!item.dining||item.width!==1.83||item.shape!=='round'||item.scale!==1)return false
 const seats=item.seats
 if(!Array.isArray(seats)||!seats.length||seats.length>12||!seats[0])return false
 const step=2*Math.PI/seats.length,origin=Math.atan2(seats[0].x,-seats[0].z)
 let taken=0
 for(const seat of seats){
   if(!seat?.id)return false
   const r=Math.hypot(seat.x,seat.z)
   if(!(r>.944&&r<1.56))return false
   const delta=Math.atan2(seat.x,-seat.z)-origin
   const slot=Math.round(delta/step)
   const bit=1<<((slot+seats.length)%seats.length)
   // Allow millimetre rounding when a 2D placement is reloaded.
   if((taken&bit)||Math.abs(delta-slot*step)*r>.003)return false
   taken|=bit
 }
 return true
}
export function cardLayout(layout){
 return Array.isArray(layout)&&layout.length>0&&layout.length<=80&&layout.every(cardTable)
}

const radii=new WeakMap()
function reach(item){
 if(!item)return 1.56
 let radius=radii.get(item)
 if(radius===undefined){
   // Include the actual seat spread, tall screens, and flowers above a
   // table. The source transforms already include individual scale.
   radius=0
   for(const b of footprint(item)){
     const edge=Math.hypot(b.x-item.x,b.z-item.z)+Math.hypot(b.rx,b.rz)
     const height=b.top-(item.y??0)+(item.category==='table'?.84:0)
     radius=Math.max(radius,Math.hypot(edge,height))
   }
   radii.set(item,radius+.06)
 }
 return radius
}

// The renderer briefly borrows these meshes for an instanced camera pass.
// Pick the originals in the same world frame as the lamps and curtains.
const point=new Vector3(),bounds=new Sphere()
export function hitSetting(d,cast){
 if(!d?.ready||d.t<1||!d.root.visible||!d.form.visible||!d.tables)return null
 let distance=Infinity,index=-1,hit
 for(const [i,table] of d.tables.entries()){
   if(!table.visible)continue
   bounds.center.setFromMatrixPosition(table.matrixWorld)
   bounds.radius=reach(d.layout?.[i])
   if(!cast.ray.intersectsSphere(bounds))continue
   table.traverseVisible(m=>{
     if(!m.isMesh||m.isInstancedMesh||!m.material.visible)return
     const t=nearer(m,cast,distance)
     if(t<distance){distance=t;index=i;hit=m}
   })
 }
 if(index<0)return null
 // Respect the active cutaway. Do not select a chair through a solid wall
 // or hanging light. Other tables were already tested for the nearest hit.
 const limit=distance-.001
 let blocked=false
 for(const root of d.form.children){
   if(root.userData.furnishing||root.isInstancedMesh)continue
   root.traverseVisible(m=>{
     if(!blocked&&m.isMesh&&m.material.visible&&nearer(m,cast,limit,true)<limit)blocked=true
   })
   if(blocked)return null
 }
 if(!cardLayout(d.layout))return {index,seat:null,plain:true}
 // Each mesh of a chair carries the source seat index. This also keeps
 // the draped edge and the openings between two chairs as table hits.
 const seats=d.layout[index].seats
 if(!hit.userData.placeCards){
   const slot=hit.userData.dealSeat
   return {index,seat:Number.isInteger(slot)&&seats[slot]?slot:null}
 }
 // Folded cards share one mesh. Compare the ray contact with actual
 // local directions, independent of chair radius and table rotation.
 const p=d.tables[index].worldToLocal(cast.ray.at(distance,point))
 let seat=null,best=-Infinity
 for(const [slot,s] of seats.entries()){
   const alignment=(s.x*p.x+s.z*p.z)/Math.hypot(s.x,s.z)
   if(alignment>best){best=alignment;seat=slot}
 }
 return {index,seat}
}

export const plainPress=e=>e.button===0&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey
