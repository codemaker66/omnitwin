import {footprint,obstruction,placement,portable,supported,lostDeckLoad} from './placement.js'

// Bounds in floor metres, including turned chairs attached to a table.
// A selection never changes which chairs belong to which table.
export function groupBounds(layout,indices){
  let left=Infinity,right=-Infinity,back=Infinity,front=-Infinity
  for(const i of indices)for(const b of footprint(layout[i])){
    left=Math.min(left,b.x-b.dx)
    right=Math.max(right,b.x+b.dx)
    back=Math.min(back,b.z-b.dz)
    front=Math.max(front,b.z+b.dz)
  }
  if(left===Infinity)return {x:0,z:0,width:0,depth:0}
  return {x:(left+right)/2,z:(back+front)/2,width:right-left,depth:front-back}
}

function blocked(layout,next,indices,against){
  // Check the final poses together. The column of chairs in front may be
  // moving into space just vacated by another member of this selection.
  for(const i of indices){
    const issue=obstruction(next,i,next[i],against)
    if(issue)return issue
  }
  // Also consider an unselected piece resting on a moving surface. Ignore
  // unrelated old defects, so they can be repaired one at a time.
  for(const [i,p] of next.entries()){
    const raised=p.slug==='lectern'&&p.y>0
    if(!raised&&!portable.has(p.slug))continue
    const base=raised?'stage':'table'
    if(next.some(q=>supported(p,q,base)))continue
    if(p!==layout[i]||layout.some(q=>supported(layout[i],q,base)))
      return raised?'Keep the lectern on a platform':'Move the equipment with its table'
  }
  return lostDeckLoad(layout,next,indices)
}

// The mean of the selected centres is invariant under rotation. Rotating
// a non-symmetric set repeatedly about its changing bounds would make it drift.
function pivotOf(layout,indices){
  let x=0,z=0,n=0
  for(const i of indices){x+=layout[i].x;z+=layout[i].z;n++}
  return n?{x:x/n,z:z/n}:null
}

// One proposal array for a drag, nudge or turn. Reuse untouched records so
// the caller can preview and discard a move without altering saved poses.
function transform(layout,indices,dx,dz,turn,against){
  const pivot=turn?pivotOf(layout,indices):null
  const c=Math.cos(turn),s=Math.sin(turn)
  const next=layout.slice()
  for(const i of indices){
    const p=layout[i]
    let x=p.x+dx,z=p.z+dz
    if(pivot){
      const u=p.x-pivot.x,v=p.z-pivot.z
      x=pivot.x+dx+u*c+v*s
      z=pivot.z+dz-u*s+v*c
    }
    next[i]={...p,x,z,angle:(p.angle??0)+turn}
  }
  return {next,issue:blocked(layout,next,indices,against)}
}
export function groupTransform(layout,indices,dx=0,dz=0,turn=0){
  return transform(layout,indices,dx,dz,turn)
}

// Keep the run, yaw and order. Straighten only the smaller spread of the
// item centres, never the bounds of the attached guest seats.
export function groupAlign(layout,indices){
  const span=key=>{
    const values=indices.map(i=>layout[i][key])
    return Math.max(...values)-Math.min(...values)
  }
  const dx=span('x'),dz=span('z')
  if(Math.min(dx,dz)<1e-9)return {next:layout,issue:''}
  const key=dx<dz?'x':'z'
  const mean=indices.reduce((sum,i)=>sum+layout[i][key],0)/indices.length
  const next=layout.slice()
  for(const i of indices)next[i]={...layout[i],[key]:mean}
  return {next,issue:blocked(layout,next,indices)}
}

export function groupPlacement(layout,indices,anchor){
  const exclude=new Set(indices)
  const start=layout[anchor]
  let fixed=null
  return placement(layout,anchor,{exclude,assess(p){
    if(!start||!exclude.has(anchor)||!p)return {next:layout,issue:'Outside room'}
    const result=transform(layout,exclude,p.x-start.x,p.z-start.z,0,fixed)
    // Once all pairs pass, a common translation cannot create a collision
    // within this selection. Still check every fixed obstacle on every move.
    if(!result.issue&&!fixed)fixed=layout.map((_,i)=>i).filter(i=>!exclude.has(i))
    return result
  }})
}
