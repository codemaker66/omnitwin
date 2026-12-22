import {footprint,walkClear,walkBlocker} from './placement.js'
import {fixtures} from './fixtures.js'

// A standing visitor occupies a disc on the floor. The vertical interval
// changes during a jump. Use the layout's world-space footprints, including
// each real chair attached to a table, independently of its parent scale.
// The closest theatre rows leave 367 mm. Model turning sideways past
// seats with a smaller camera clearance. The solid footprints, fixed
// fixtures, planning checks and clearances to other furniture stay intact.
const radius=.19,seatRadius=.11
export function groundBlocker(layout,x,z,from=null){
  return walkBlocker(layout,x,z,radius,from,seatRadius)
}
// Resolve a glancing step along the tangent at the nearest chair edge.
// Work in seat coordinates so a rotated row slides just like a straight
// one. A square hit has no tangent motion and stays blocked.
export function slidePastChair(b,from,x,z){
  if(!b.chair||b.round)return null
  const u=from.x-b.x,v=from.z-b.z
  const beyond=(d,r)=>d-Math.max(-r,Math.min(r,d))
  const localX=beyond(u*b.c-v*b.s,b.rx),localZ=beyond(u*b.s+v*b.c,b.rz)
  const nx=localX*b.c+localZ*b.s,nz=localZ*b.c-localX*b.s
  const norm=nx*nx+nz*nz
  if(norm<1e-10)return null
  const inward=((x-from.x)*nx+(z-from.z)*nz)/norm
  if(inward>=0)return null
  return {x:x-inward*nx,z:z-inward*nz}
}
const pendants=fixtures['grand-hall'].filter(p=>p.kind==='pendant')
const furniture=new WeakMap()
function surfaces(item){
  const parts=footprint(item)
  let shapes=furniture.get(parts)
  if(shapes)return shapes
  shapes=[]
  for(const b of parts){
    if(!b.chair){shapes.push(b);continue}
    // A cushion and the narrower upright at its rear have different tops.
    // Approximate the seat pan at half of the catalogued chair height.
    const top=b.y+(b.top-b.y)*.5
    const rz=b.rz*.12,back=b.rz-rz
    shapes.push({...b,top},{...b,x:b.x+b.s*back,z:b.z+b.c*back,rz,y:top})
  }
  furniture.set(parts,shapes)
  return shapes
}
function distance(b,x,z){
  const dx=x-b.x,dz=z-b.z
  if(b.round)return Math.hypot(dx,dz)-b.rx
  const a=Math.abs(dx*b.c-dz*b.s)-b.rx,c=Math.abs(dx*b.s+dz*b.c)-b.rz
  return a>0&&c>0?Math.hypot(a,c):Math.max(a,c)
}
// With no destination, query support underneath and headroom overhead.
// With a destination, reject motion that drives further into a solid.
// The fixed shelves, music cabinet and sash retain their existing limits.
export function walkSpace(layout,x,z,feet,from=null,head=0){
  if(from&&!walkClear([],x,z,radius,from))return null
  let floor=0,ceiling=Infinity
  for(const item of layout)for(const b of surfaces(item)){
    const reach=b.chair?seatRadius:radius
    if(b.top<.075||Math.abs(b.x-x)>b.dx+reach||Math.abs(b.z-z)>b.dz+reach)continue
    const gap=distance(b,x,z)
    if(gap>=reach)continue
    if(b.top<=feet)floor=Math.max(floor,b.top)
    else if(from&&b.y<head&&gap<distance(b,from.x,from.z)-1e-7)return null
    else if(b.y>feet)ceiling=Math.min(ceiling,b.y)
  }
  for(const {p,r} of pendants){
    if((x-p[0])**2+(z-p[2])**2<(Math.max(r[0],r[2])+radius)**2)ceiling=Math.min(ceiling,p[1]-r[1])
  }
  if(from&&head>ceiling)return null
  return {floor,ceiling}
}

export function chairPose(layout,index,slot=null){
  const owner=layout[index],chair=slot==null?owner:owner?.seats?.[slot]
  if(chair?.category!=='chair'||chair.stacked)return null
  const b=footprint(owner)[slot==null?0:slot+1]
  if(!b)return null
  return {id:chair.id,x:b.x,z:b.z,y:b.y+(b.top-b.y)*.5+.73,yaw:Math.atan2(b.s,b.c)}
}
