import {footprint,intersects} from './placement.js'
import {matching,layers,stackIssue} from './stacks.js'

// A measured rectangle in the room, independent of the orbit angle. Use
// exactly the same corners for the drawing and for the footprint test.
const halfX=10.5675,halfZ=5.295
export function hallFloor(point){
  return !!point&&Math.abs(point.x)<=halfX&&Math.abs(point.z)<=halfZ
}
export function floorBox(a,b){
  const x=Math.max(-halfX,Math.min(halfX,b.x)),z=Math.max(-halfZ,Math.min(halfZ,b.z))
  const dx=Math.max(.002,Math.abs(x-a.x)/2),dz=Math.max(.002,Math.abs(z-a.z)/2)
  return {x:(x+a.x)/2,z:(z+a.z)/2,dx,dz,rx:dx,rz:dz,c:1,s:0,round:false,y:-Infinity,top:Infinity}
}
export function inBox(layout,box,base,groups){
  const hits=new Set(base)
  for(const [i,p] of layout.entries()){
    if(footprint(p).some(part=>intersects(box,part)))hits.add(i)
  }
  return groups.expand([...hits])
}
export function togglePiece(chosen,i,groups){
  const unit=groups.expand([i])
  if(!chosen.includes(i))return groups.expand([...chosen,i])
  return chosen.filter(j=>!unit.includes(j))
}

export function describeSet(layout,chosen,groups){
  if(chosen.length<2)return null
  let seats=0,tables=0,chairs=0,stored=0
  for(const i of chosen){
    const item=layout[i]
    if(item.category==='table')tables++
    if(item.category==='chair'){
      if(item.stacked)stored+=layers(item)
      else chairs++
    }
    seats+=item.seats.length
  }
  const n=chosen.length,grouped=groups.grouped(chosen)
  const title=n+(n===tables?' tables':n===chairs?' chairs':' items')
  const total=seats+chairs
  const detail=(total&&chairs!==n?total+(total===1?' seat · ':' seats · '):'')+(grouped?'Grouped':'Selected together')
  const anchor=layout[chosen[0]]
  const pieces=chosen.reduce((sum,i)=>sum+layers(layout[i]),0)
  const stack=chosen.every(i=>matching(layout[i],anchor))&&!stackIssue(anchor,pieces)
  return {title,detail:stored?stored+' stored · '+detail:detail,grouped,...(stack?{stack:pieces}:{})}
}

// One outline per movable unit. Drawing the floor projections of all
// eight attached chairs over the tablecloth obscures the place settings.
export function selectionOutline(item){
  const parts=footprint(item),body=parts[0]
  if(parts.length===1)return body
  let left=-body.rx,right=body.rx,near=-body.rz,far=body.rz,radius=body.rx
  for(const part of parts.slice(1)){
    for(const u of [-part.rx,part.rx])for(const v of [-part.rz,part.rz]){
      const x=part.x+u*part.c+v*part.s-body.x
      const z=part.z-u*part.s+v*part.c-body.z
      radius=Math.max(radius,Math.hypot(x,z))
      const a=x*body.c-z*body.s,b=x*body.s+z*body.c
      left=Math.min(left,a);right=Math.max(right,a)
      near=Math.min(near,b);far=Math.max(far,b)
    }
  }
  if(body.round)return {...body,rx:radius,rz:radius}
  const a=(left+right)/2,b=(near+far)/2
  return {...body,x:body.x+a*body.c+b*body.s,z:body.z-a*body.s+b*body.c,
    rx:(right-left)/2,rz:(far-near)/2}
}

// An SVG above the canvas keeps the brass edge sharp at every zoom and
// out of reflections, exported stills, shadow maps and furniture picking.
export function floorInk(){
  const surface=document.getElementById('floorPick')
  const boundary=document.getElementById('pickBoundary')
  const marks=document.getElementById('pickMarks')
  const count=document.getElementById('pickCount')
  let key='',lastLayout,lastMembers,lastBox
  function hide(){
    if(!surface.hidden)surface.hidden=true
    lastLayout=lastMembers=lastBox=null
  }
  function paint(layout,members,box,blocked,project,cam,w,h){
    if(!box&&members.length<2){hide();return}
    const pose=[...cam.projectionMatrix.elements,...cam.matrixWorld.elements,w,h,+blocked].join(',')
    if(pose===key&&lastLayout===layout&&lastMembers===members&&lastBox===box)return
    key=pose;lastLayout=layout;lastMembers=members;lastBox=box
    surface.hidden=false
    surface.classList.toggle('blocked',blocked)
    let path=''
    function contour(b,extra=0){
      const n=b.round?36:4
      let d=''
      for(let j=0;j<n;j++){
        const t=j*2*Math.PI/n
        const u=(b.rx+extra)*(b.round?Math.cos(t):j===0||j===3?-1:1)
        const v=(b.rz+extra)*(b.round?Math.sin(t):j<2?-1:1)
        const [x,y]=project({x:b.x+u*b.c+v*b.s,z:b.z-u*b.s+v*b.c})
        if(!Number.isFinite(x+y))return ''
        d+=(j?'L':'M')+x.toFixed(1)+' '+y.toFixed(1)
      }
      return d+'Z'
    }
    for(const i of members)path+=contour(selectionOutline(layout[i]),.045)
    marks.setAttribute('d',path)
    boundary.setAttribute('d',box?contour(box):'')
    count.hidden=!box
    if(box){
      const [x,y]=project(box)
      count.style.left=Math.min(w-70,Math.max(70,x))+'px'
      count.style.top=Math.min(h-24,Math.max(28,y))+'px'
      const label=members.length+' selected'
      if(count.textContent!==label)count.textContent=label
    }
  }
  return {paint,hide}
}
