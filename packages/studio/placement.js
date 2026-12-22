import {cabinet,cover} from './musicCase.js'
import {hallCases} from './hallCases.js'
import {deckJoins,isDeck,layers} from './stacks.js'

// The layout is authoritative. A preview never changes a group or its IDs.
// Use a short release grace for hand tremor at an aligned row, in metres.
const rails=['x','z']
const tolerance=.0001
const printed=new WeakMap()

// Fixed heating cases are part of the room, even with furniture hidden.
// Use the full overhanging top for the occupied area, in the same frame as
// the chairs. Cases are never appended to the editable or saved layout.
const cases=hallCases.map(({id,minX,maxX,minZ,maxZ,top})=>{
 const dx=(maxX-minX)/2,dz=(maxZ-minZ)/2
 return {id,x:minX+dx,z:minZ+dz,y:0,top,c:1,s:0,dx,dz,rx:dx,rz:dz,round:false,
   name:id==='end'?'end-wall shelf':'fireplace shelf'}
})

// Reserve the cabinet and the outward-swinging cover separately. Allow
// low objects to pass below the open leaf, just as in the 3D model.
for(const part of [cabinet,cover]){
 cases.push({...body(part,part.x,part.z,part.angle,part.y??0),
   id:'music',name:'music system'})
}

// The three Hall doors, the fire exit and the operable centre balcony bay.
// Same planning margins as the linked door review, in survey metres. Apply
// them to the whole kit, regardless of which direction a piece is facing.
const W=10.5675,D=5.295
function opening(name,x,z,width,inX,inZ,depth=1.5,margin=.3){
 const half=width/2+margin
 const dx=inX?depth/2:half,dz=inZ?depth/2:half
 x+=inX*depth/2;z+=inZ*depth/2
 return {name,inX,inZ,minX:x-dx,maxX:x+dx,minZ:z-dz,maxZ:z+dz}
}
// The Hall keeps the entire approach clear, up to the centre aisle.
// The reported three columns extend from X -1.27 to +1.23 and start
// at Z .64. Round outwards around the surveyed 1.45 m double doors.
// This is the venue's planning preference, not a capacity calculation.
export const mainDoor=opening('main door',.005,D,1.45,0,-1,D-.60,.625)
const exits=[
 opening('end door',8.82,D,1.10,0,-1),
 mainDoor,
 opening('fireplace door',-8.87,D,1.08,0,-1),
 opening('fire exit',-W,-3.235,1.06,1,0),
 opening('balcony entrance',-.025,-D,.89,0,1)
]
export function exitConflict(parts){
 // Reserve clear floor area, including the projected extent of raised pieces.
 return exits.find(r=>parts.some(b=>b.x+b.dx>r.minX+tolerance&&b.x-b.dx<r.maxX-tolerance&&
   b.z+b.dz>r.minZ+tolerance&&b.z-b.dz<r.maxZ-tolerance))
}
export function firstBlockedExit(layout){
 return layout.findIndex(item=>exitConflict(footprint(item)))
}

// The coordinates of a chair in a table group are in metres, relative to
// the table frame. Scaling the tabletop does not scale the guest's chair.
function body(item,x,z,angle,y){
 const scale=item.scale??1
 const rx=scale*(item.width??1.83)*.5,rz=scale*(item.depth??1.83)*.5
 const c=Math.cos(angle),s=Math.sin(angle)
 if(item.nest){x-=s*item.nest*scale/2;z-=c*item.nest*scale/2}
 const round=item.shape==='round'||item.width==null
 const dx=round?rx:Math.abs(c)*rx+Math.abs(s)*rz
 const dz=round?rz:Math.abs(s)*rx+Math.abs(c)*rz
 return {x,z,c,s,rx,rz,dx,dz,round,y,top:y+scale*(item.height??.76),chair:item.category==='chair'&&layers(item)===1}
}
export function footprint(item){
 const {x,z,angle=0,y=0,seats}=item
 const last=printed.get(item)
 if(last&&last.x===x&&last.z===z&&last.angle===angle&&last.y===y&&last.seats===seats&&last.scale===item.scale)return last.parts
 const centre=body(item,x,z,angle,y),parts=[centre]
 const {s,c}=centre
 if(seats)for(const p of seats){
   parts.push(body(p,x+p.x*c+p.z*s,z-p.x*s+p.z*c,angle+p.angle,y+(p.y??0)))
 }
 printed.set(item,{x,z,angle,y,seats,scale:item.scale,parts})
 return parts
}
export function gripHeight(item){
 const size=(item.height??.76)*(item.scale??1)
 return (item.y??0)+Math.max(.015,Math.min(size*.956,item.category==='chair'?size*.53:.88))
}
// Signed distance to either a circular or a rotated rectangular footprint.
function distance(b,x,z){
 const u=x-b.x,v=z-b.z
 if(b.round)return Math.hypot(u,v)-b.rx
 const a=Math.abs(b.c*u-b.s*v)-b.rx,k=Math.abs(b.s*u+b.c*v)-b.rz
 if(a<=0||k<=0)return Math.max(a,k)
 return Math.hypot(a,k)
}
export function containsPoint(item,x,z,margin=0){
 for(const part of footprint(item))if(distance(part,x,z)<=margin)return true
 return false
}
function blocksWalk(b,x,z,margin,from){
 if(b.top<.075||b.y>=1.99||Math.abs(b.x-x)>b.dx+margin||Math.abs(b.z-z)>b.dz+margin)return false
 const at=distance(b,x,z)
 return at<margin&&(!from||at<distance(b,from.x,from.z)-1e-7)
}
export function walkBlocker(layout,x,z,margin,from,chairMargin=margin){
 for(const b of cases)if(blocksWalk(b,x,z,margin,from))return b
 for(const item of layout){
   for(const b of footprint(item)){
     // Walk over a parquet tile, and under suspended fittings. Allow a
     // fixed camera already in a chair to move out, never further into it.
     if(blocksWalk(b,x,z,b.chair?chairMargin:margin,from))return b
   }
 }
 return null
}
export function walkClear(layout,x,z,margin=.19,from=null){
 return !walkBlocker(layout,x,z,margin,from)
}
function separated(a,b){
 const u=b.x-a.x,v=b.z-a.z
 const c=Math.abs(a.c*b.c+a.s*b.s),s=Math.abs(a.s*b.c-a.c*b.s)
 return Math.abs(u*a.c-v*a.s)>=a.rx+b.rx*c+b.rz*s-tolerance||
   Math.abs(u*a.s+v*a.c)>=a.rz+b.rz*c+b.rx*s-tolerance
}
export function intersects(a,b){
 if(a.y>=b.top-tolerance||b.y>=a.top-tolerance||
   Math.abs(a.x-b.x)>=a.dx+b.dx-tolerance||Math.abs(a.z-b.z)>=a.dz+b.dz-tolerance)return false
 if(b.round)return distance(a,b.x,b.z)<b.rx-tolerance
 if(a.round)return distance(b,a.x,a.z)<a.rx-tolerance
 return !separated(a,b)&&!separated(b,a)
}
export function shelfConflict(parts){
 return cases.find(shelf=>parts.some(part=>intersects(part,shelf)))
}
export function candidate(layout,index,origin,point){
 if(!point||!origin)return null
 const item=layout[index]
 return {...item,x:item.x+(point.x-origin.x),z:item.z+(point.z-origin.z)}
}
export const portable=new Set(['projector','laptop','microphone','handheld-microphone','lapel-microphone'])
// The desk's support solver tests the centre of a piece. Also check the
// corners against the true round or turned rectangular top.
export function supported(item,table,category='table'){
  if(table?.category!==category||Math.abs(item.y-table.y-table.height*table.scale)>.001)return false
  const c=Math.cos(table.angle),s=Math.sin(table.angle)
  const u=(item.x-table.x)*c-(item.z-table.z)*s,v=(item.x-table.x)*s+(item.z-table.z)*c
  const a=Math.cos(item.angle-table.angle),b=Math.sin(item.angle-table.angle)
  const w=table.width*table.scale/2+.0001,d=table.depth*table.scale/2+.0001
  for(const i of [-1,1])for(const j of [-1,1]){
    const dx=item.width*item.scale*i/2,dz=item.depth*item.scale*j/2
    const x=u+dx*a+dz*b,z=v-dx*b+dz*a
    if(table.shape==='round'?Math.hypot(x,z)>w:Math.abs(x)>w||Math.abs(z)>d)return false
  }
  return true
}

// The linked desk can put other loose furniture on a stage too. A load
// may straddle two decks. Keep every contact it had when they move and
// never lift a surface through a piece that is already resting on it.
export function onDeck(item,deck){
 if(!isDeck(deck)||!item||item===deck)return false
 const pad=footprint(deck)[0]
 return footprint(item).some(b=>Math.abs(b.y-pad.top)<.001&&intersects({...b,y:b.y-.01},pad))
}
export function deckLoad(layout,deck){
 if(!isDeck(deck))return ''
 const load=layout.find(p=>onDeck(p,deck))
 return !load?'':load.slug==='lectern'?'Remove the lectern from the platform first.':'Remove the furniture from the platform first.'
}
export function lostDeckLoad(layout,next,indices){
 for(const i of indices){
   const deck=layout[i]
   if(!isDeck(deck))continue
   if(layout.some((p,j)=>onDeck(p,deck)&&!onDeck(next[j],next[i])))return 'Move the furniture with its platform'
 }
 return ''
}

// The five suspended fixture envelopes in Studio's Grand Hall survey.
// Keep this check available to the standalone plan decoder as well as 3D.
const hanging=[
  [-.014,-.006,.96,3.983],[-6.649,-2.755,.716,3.563],[-6.673,2.634,.716,3.617],
  [6.655,-2.695,.716,3.668],[6.659,2.627,.755,3.646]
]
export function overheadConflict(p){
 const b=footprint(p)[0]
 if(b.top>6.69)return 'Too high for the Grand Hall ceiling'
 if(b.top>3.55&&hanging.some(([x,z,r,h])=>b.top+.004>=h&&distance(b,x,z)<r))return 'Too close to the chandelier'
 return ''
}
export function obstruction(layout,i,p,against=null){
 if(!p||![p.x,p.z,p.angle??0].every(Number.isFinite))return 'Outside room'
 const moving=footprint(p)
 for(const b of moving){
   if(!(Math.abs(b.x)+b.dx<=W+tolerance&&Math.abs(b.z)+b.dz<=D+tolerance))return 'Outside room'
 }
 const door=exitConflict(moving)
 if(door)return 'Blocks the '+door.name
 const shelf=shelfConflict(moving)
 if(shelf)return 'Overlaps the '+shelf.name
 if(layers(p)>1||p.slug==='lectern'&&p.y>0){
   const limit=overheadConflict(p)
   if(limit)return limit
 }
 if(p.slug==='lectern'&&p.y>0&&!layout.some(t=>supported(p,t,'stage')))return 'Keep the lectern on a platform'
 if(layout[i]!==p&&isDeck(layout[i])){
   const prior=layout[i]
   for(const item of layout)if(onDeck(item,prior)&&(!onDeck(item,p)||
     item.slug==='lectern'&&!supported(item,p,'stage')))return item.slug==='lectern'?
       'Move the lectern with its platform':'Move the furniture with its platform'
 }
 if(portable.has(p.slug)&&!layout.some(t=>supported(p,t)))return 'Place this piece fully on a tabletop'
 if(p.category==='table'&&layout.some(item=>portable.has(item.slug)&&supported(item,layout[i])&&
     !supported(item,p)&&!layout.some((q,j)=>j!==i&&supported(item,q))))return 'Move the equipment to another table first'
 const hits=q=>footprint(q).some(b=>moving.some(a=>intersects(a,b)))
 const other=against?against.find(j=>hits(layout[j])):layout.findIndex((q,j)=>j!==i&&hits(q))
 return other==null||other<0?'':'Too close to '+String(other+1).padStart(2,'0')
}
// A selection snaps once, by its grabbed member. Check the entire proposed
// move before accepting an alignment, including the free-position fallback.
export function placement(layout,i,{exclude,assess=p=>({issue:obstruction(layout,i,p)})}={}){
 const lock={},start=layout[i],skip=exclude??new Set([i])
 const targets=rails.map(k=>layout.map((q,j)=>({v:q[k],j})).filter(t=>t.j!==i&&!exclude?.has(t.j)))
 return (p,time,free=false)=>{
    const lines=[],raw=p
    if(p&&!free){
      if(isDeck(p)){
        for(const join of deckJoins(layout,p,{exclude:skip,rigid:!!exclude})){
          const result=assess(join.item)
          if(result.issue)continue
          const q=join.item
          for(const k of rails)delete lock[k]
          return {p:q,...result,lines:[layout[join.index]],hint:'Join edge',
            changed:Math.hypot(start.x-q.x,start.z-q.z)>.0001||Math.abs(start.angle-q.angle)>.0001}
        }
      }
      for(const [n,k] of rails.entries()){
        let best=null,d=.052
        for(const t of targets[n]){
           const gap=Math.abs(p[k]-t.v)
           if(gap<d){best=t;d=gap}
        }
        if(best)lock[k]={...best,at:time}
        const held=lock[k]
        if(!held)continue
        const gap=Math.abs(p[k]-held.v)
        if(gap>.108||gap>.078&&time-held.at>92){delete lock[k];continue}
        p={...p,[k]:held.v}
        lines.push(layout[held.j])
      }
    }else for(const k of rails)delete lock[k]
    let result=assess(p)
    // Never turn a valid free position into an invalid drop by snapping.
    if(lines.length&&(result.issue||Math.hypot(start.x-p.x,start.z-p.z)<.0001)){
      const fallback=assess(raw)
      if(!fallback.issue){p=raw;result=fallback;lines.length=0;for(const k of rails)delete lock[k]}
    }
    return {p,...result,lines,changed:!result.issue&&Math.hypot(start.x-p.x,start.z-p.z)>.0001}
 }
}
// The copper marks live above the WebGL canvas. Even at full resolution
// they cannot appear in a ray-traced still, change a pick or move a chair.
export function placementInk(){
 const get=id=>document.getElementById(id)
 const layer=get('placement'),ink=get('tape'),chip=get('distance'),trail=get('readout'),rim=get('imprint')
 const zone=document.createElementNS('http://www.w3.org/2000/svg','polygon')
 zone.setAttribute('fill','#a53620')
 zone.setAttribute('fill-opacity','.32')
 zone.setAttribute('stroke','currentColor')
 zone.setAttribute('stroke-width','1.5')
 ink.before(zone)
 function point(q){return q.map(x=>x.toFixed(1)).join(' ')}
 function ring(item,project){
    let path=''
    for(const b of footprint(item)){
       const count=b.round?48:4
       for(let i=0;i<count;i++){
         const a=i*Math.PI/24
         const u=b.rx*(b.round?Math.cos(a):i===0||i===3?-1:1)
         const v=b.rz*(b.round?Math.sin(a):i<2?-1:1)
         path+=(i?'L':'M')+point(project({x:b.x+u*b.c+v*b.s,z:b.z-u*b.s+v*b.c}))
       }
       path+='Z'
    }
    return path
 }
 function show(start,result,project,screen,w,h,touch){
    const {p,issue,lines}=result
    const q=p||start,at=project(q)
    const invalid=!!issue
    layer.hidden=false
    layer.classList.toggle('blocked',invalid)
    const clipped=!Number.isFinite(at[0]+at[1])||Math.abs(at[0])>w*2||Math.abs(at[1])>h*2
    const door=invalid&&!clipped&&exitConflict(footprint(q))
    zone.setAttribute('points',door?[
      [door.minX,door.minZ],[door.maxX,door.minZ],[door.maxX,door.maxZ],[door.minX,door.maxZ]
    ].map(([x,z])=>point(project({x,z}))).join(' '):'')
    let path=ring(start,project)
    if(!clipped){
      if(invalid)path+=ring(q,project)
      else for(const ref of lines)path+='M'+point(project(ref))+'L'+point(at)
      path+='M'+point(project(start))+'L'+point(at)
    }
    ink.setAttribute('d',path)
    const dist=Math.hypot(q.x-start.x,q.z-start.z)
    const x=Math.min(Math.max(screen.x,92),w-92)
    const y=Math.max(28,Math.min(h-37,screen.y-(touch?80:46)))
    trail.style.transform='translate('+x+'px,'+y+'px)'
    const note=issue||result.hint||(lines.length?'Aligned  ·  ':'')+(dist<1?Math.round(dist*100)+' cm':dist.toFixed(2)+' m')
    if(chip.textContent!==note)chip.textContent=note
 }
 function hide(){layer.hidden=true}
 let imprint
 function stamp([x,y],kind,reduced){
   imprint?.cancel()
   if(reduced||!Number.isFinite(x+y)||!rim.animate)return
   rim.style.left=x+'px';rim.style.top=y+'px'
   rim.dataset.kind=kind
   const reject=kind==='block',size=kind==='select'?.71:1
   // A brief keyframe hold transfers the feeling of contact to the reticle.
   // A refused drop corrects sideways. Neither response shakes the model.
   const f=(dx,sx,sy,opacity,offset)=>({transform:'translate(-50%,-50%) translateX('+dx+'px) scale('+sx*size+','+sy*size+')',opacity,offset})
   imprint=rim.animate(reject?
     [f(0,.86,.86,.95,0),f(3,1,.88,1,.15),f(-2,1,.94,.88,.29),f(1,1,1,.76,.42),f(0,1.04,1.04,0,1)]:
     [f(0,.89,1.06,.43,0),f(0,1.08,.91,1,.11),f(0,1.08,.91,1,.2),f(0,.98,1.03,.84,.39),f(0,1.35,1.35,0,1)],
     {duration:reject?285:320,easing:'linear'})
 }
 return {show,hide,stamp,cancel:()=>{hide();imprint?.cancel()}}
}
