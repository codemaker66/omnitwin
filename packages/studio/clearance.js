import {footprint,obstruction,exitConflict,shelfConflict} from './placement.js'

// 2D "Move it clear" searches whole-metre offsets from the current position.
// Prefer the door's inward direction on a tie, then smaller dz and dx.
function steps(inX, inZ) {
  const moves = []
  for (let dx=-4; dx<=4; dx++) for (let dz=-4; dz<=4; dz++) {
    const d2 = dx*dx + dz*dz
    if (d2 && d2<=16) moves.push({dx,dz,d2,dot:dx*inX + dz*inZ})
  }
  return moves.sort((a,b)=>a.d2-b.d2 || b.dot-a.dot || a.dz-b.dz || a.dx-b.dx)
}
const pastShelf = {end:steps(-1,0),fireplace:steps(1,0),music:steps(1,1)}

// Try a short slide just beyond the protected area before searching farther.
// Translate the entire group so no seat or place assignment is left behind.
function slides(door,parts){
 const {minX,maxX,minZ,maxZ,inX,inZ}=door
 const lowX=Math.min(...parts.map(b=>b.x-b.dx)),highX=Math.max(...parts.map(b=>b.x+b.dx))
 const lowZ=Math.min(...parts.map(b=>b.z-b.dz)),highZ=Math.max(...parts.map(b=>b.z+b.dz))
 const options=[{dx:minX-highX-.05,dz:0},{dx:maxX-lowX+.05,dz:0},
   {dx:0,dz:minZ-highZ-.05},{dx:0,dz:maxZ-lowZ+.05}]
 const distance=p=>Math.hypot(p.dx,p.dz)
 return options.concat(steps(inX,inZ)).sort((a,b)=>distance(a)-distance(b))
}

export function reviewDoor(tables,i) {
  const item = tables?.[i]
  if (!item || !Number.isInteger(i)) return null
  const moving = footprint(item)
  const door = exitConflict(moving)
  const conflict = door || shelfConflict(moving)
  if (!conflict) return null
  const moves=door?slides(door,moving):pastShelf[conflict.id]
  for (const {dx,dz} of moves) {
    const x = item.x+dx, z = item.z+dz
    if (obstruction(tables,i,{...item,x,z})) continue
    return {name:conflict.name,next:{x,z}}
  }
  return {name:conflict.name,next:null}
}
