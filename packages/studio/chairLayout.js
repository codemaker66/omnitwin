// All chair edits are relative to the opening snapshot, including multi-table
// drafts. A preview has no side effects. Surviving chairs keep their identity.
import {decode} from './plan-link.js'
import {obstruction} from './placement.js'

export const maxRoundSeats=12
const tau=2*Math.PI
const byClock=(n,angle)=>(Math.atan2(Math.sin(angle),Math.cos(angle))+(n%2?1:2)*Math.PI/n+tau-1e-8)%tau
const same=(a,b)=>a.length===b.length&&a.every((v,j)=>v===b[j])
const uuid=value=>typeof value==='string'&&/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value)
export function seatOrder(angles){
  const order=angles.map((_,i)=>i).sort((a,b)=>byClock(angles.length,angles[a])-byClock(angles.length,angles[b]))
  return {order,start:angles[order[0]]}
}
function editable(t){
  return t?.dining && t.groupId && t.width===1.83 && t.shape==='round' && t.scale===1 &&
    t.seats.length>0 && t.seats.length<=maxRoundSeats &&
    t.seats.every(p=>p.scale===1&&Math.hypot(p.x,p.z)>.944&&Math.hypot(p.x,p.z)<1.56)
}
export function roundOptions(room,rows){
  const layout=decode(room)
  return rows.map(row=>!!editable(layout?.find(t=>t.id===row.id)))
}
function newChair(template,id,sortOrder){
  const {assetDefinitionId,positionY,scale,groupId,chairStyle}=template
  return {id,assetDefinitionId,positionY,rotationX:0,rotationZ:0,scale,sortOrder,groupId,
    clothed:false,clothStyle:null,tableSetting:null,chairStyle:chairStyle??null,centerpiece:null,notes:''}
}
function reject(){throw Error('The seating changed. Reopen the table before adjusting the chairs.')}
export function reflowChairs(snapshot,rows,ids){
  if(!Array.isArray(ids)||ids.length!==rows.length||!rows.every((_,i)=>Array.isArray(ids[i])))reject()
  const room=structuredClone(snapshot), layout=decode(room)
  if(!layout||!Number.isSafeInteger(room.rev+1))reject()
  const pieces=new Map(room.objects.map(p=>[p.id,p]))
  const changed=new Set(),removed=new Set()
  let seq=room.objects.reduce((next,p)=>Math.max(next,(p.sortOrder??0)+1),0)
  // The original eight-table study stored its dressing implicitly.
  for(const t of layout)if(t.isStudioDefault){
    Object.assign(pieces.get(t.id),{clothed:true,clothStyle:'white'})
    for(const p of t.seats)pieces.get(p.id).chairStyle='chiavari'
  }
  for(const [i,row] of rows.entries()){
    const next=ids[i]
    if(same(row.seatIds,next))continue
    const t=layout.find(p=>p.id===row.id)
    if(!editable(t)||next.length<1||next.length>maxRoundSeats||
       new Set(next).size!==next.length||!next.every(uuid))reject()
    changed.add(t.id)
    const original=row.seatIds
    const retained=original.filter(id=>next.includes(id))
    const added=next.filter(id=>!original.includes(id))
    if(!same(next,retained.concat(added)))reject()
    const group=room.groups?.find(g=>g.groupId===t.groupId)
    if(!group||!Array.isArray(group.ids)||!group.ids.includes(t.id))reject()
    for(const id of original)if(!next.includes(id)){
      removed.add(id)
      if(room.selected===id)room.selected=t.id
    }
    for(const id of added){
      if(pieces.has(id)||!Number.isSafeInteger(seq))reject()
      const chair=newChair(pieces.get(original[0]),id,seq++)
      room.objects.push(chair)
      pieces.set(id,chair)
    }
    group.ids=group.ids.filter(id=>!removed.has(id)).concat(added)
    // Anchor the distribution to the table's yaw. Keep the displayed
    // clockwise sequence and append new places at the end of that sequence.
    const around=row.order.map(j=>original[j]).filter(id=>next.includes(id)).concat(added)
    const n=around.length
    const headings=around.map((_,k)=>k*tau/n-t.angle).map(a=>Math.atan2(Math.sin(a),Math.cos(a)))
    const {order}=seatOrder(headings)
    const r=t.seats.reduce((sum,p)=>sum+Math.hypot(p.x,p.z),0)/t.seats.length
    for(const [k,id] of around.entries()){
      const a=headings[order[k]]
      const p=pieces.get(id)
      p.positionX=t.x+r*Math.sin(a)
      p.positionZ=t.z-r*Math.cos(a)
      p.rotationY=Math.PI-a
    }
  }
  if(!changed.size)reject()
  room.objects=room.objects.filter(p=>!removed.has(p.id))
  room.rev++
  room.when=new Date().toISOString()
  const placed=decode(room)
  if(!placed||placed.length!==layout.length)throw Error('Move this table further inside the room first.')
  const tables=rows.map((row,i)=>{
    const index=placed.findIndex(t=>t.id===row.id)
    const t=placed[index],seatIds=ids[i]
    if(!t||t.seats.length!==seatIds.length||!t.seats.every(p=>seatIds.includes(p.id)))reject()
    if(changed.has(t.id)){
      const problem=obstruction(placed,index,t)
      if(problem)throw Error(problem+'. Move the table before changing chairs.')
      // Neighbouring chair corners converge at the inside of the ring.
      // Check every chair, even when the stored array isn't clockwise.
      if(t.seats.length>2&&t.seats.some(p=>{
        const inner=Math.hypot(p.x,p.z)-p.depth/2
        return p.width>2*inner*Math.tan(Math.PI/t.seats.length)+.0001
      }))throw Error('There is no room for another chair at this table.')
    }
    const angles=seatIds.map(id=>{
      const p=pieces.get(id)
      return Math.atan2(p.positionX-t.x,t.z-p.positionZ)
    })
    return {id:t.id,seats:seatIds.length,seatIds,number:i+1,...seatOrder(angles)}
  })
  return {room,tables,placed}
}
