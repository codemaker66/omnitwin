// First-person edits use the same physical catalogue and metre-based placement
// tests as the plan. The three loose decor assets are table service choices.
import {catalogue,decode,prepareHallPieces,snapshotFrom} from './plan-link.js'
import {obstruction,footprint,exitConflict,portable,supported,containsPoint,deckLoad} from './placement.js'
import {HALL_PLAN,readCardDraft,hasNeeds} from './nameCardStore.js'
import {isDeck,deckJoins,rim,matching,stackable,layers} from './stacks.js'
import {pieceCount,previewStack,applyStack} from './stackEdit.js'

const labels={
 'burgess-turini-18-3':'Theatre chair',
 'chiavari-chair':'Chiavari chair',
 'banquet-chair':'Banquet chair',
 'checked-banquet-chair':'Checked chair',
 'gallery-chair-red-gold':'Gallery chair',
 'pink-chair':'Pink chair',
 'highchair-white':'White highchair',
 'highchair-green':'Green highchair',
 'highchair-blue':'Blue highchair',
 'highchair-wooden':'Wooden highchair',
 'round-table-6ft-white':'Cream round · 6 ft',
 'round-table-6ft':'Round · 6 ft',
 'round-table-6ft-black':'Black round · 6 ft',
 'round-cafe-table-white':'Round café',
 'square-cafe-table-white':'Square café',
 'trestle-6ft':'Trestle · 6 ft',
 'trestle-6ft-white':'Cream trestle · 6 ft',
 'trestle-6ft-black':'Black trestle · 6 ft',
 'trestle-6ft-wooden':'Wood trestle · 6 ft',
 'trestle-4ft':'Trestle · 4 ft',
 'trestle-4ft-white':'Cream trestle · 4 ft',
 'trestle-4ft-black':'Black trestle · 4 ft',
 'ceremony-table':'Ceremony table',
 'cake-cutting-table':'Cake table',
 'poseur-table':'Poseur table',
 'poseur-table-black':'Black poseur',
 'poseur-table-white':'White poseur',
 platform:'Platform · 8 × 4 ft',
 'platform-narrow':'Narrow platform',
 'staging-deck-6x4':'Stage · 6 × 4 ft',
 'staging-deck-6x3':'Stage · 6 × 3 ft',
 'dancefloor-panel':'Dance floor panel',
 lectern:'Lectern',
 'mic-stand':'Mic stand',
 'projector-screen':'Projector screen',
 'hisense-television':'Hisense TV',
 projector:'Projector',
 laptop:'Laptop',
 microphone:'Microphone',
 'handheld-microphone':'Handheld mic',
 'lapel-microphone':'Lapel mic',
 'bar-counter':'Bar counter',
 'servery-unit':'Servery',
 'room-divider':'Room divider'
}
export const walkInventory=Object.freeze(Object.entries(labels).map(([slug,label])=>
 Object.freeze({...catalogue[slug],label,portable:portable.has(slug)})))

const changed='The layout has changed. Reopen the room before editing.'
const tabletop='Aim at a tabletop for this item.'
const floor='Aim at clear floor space.'
const stale=()=>{throw Error(changed)}

// The pick is a surface hit, including the small renderer offset above
// the floor. Store the true support height so linked plan edits still work.
export function walkPlacement(layout,slug,point,angle=0,eye=null,turns=0,fill=false){
 const invalid=issue=>({item:null,issue})
 if(!Object.hasOwn(labels,slug))return invalid('Choose an item from the inventory.')
 const needsTable=portable.has(slug)
 if(!point||!['item','floor'].includes(point.kind)||![point.x,point.z,angle].every(Number.isFinite))
   return invalid(needsTable?tabletop:floor)
 if(point.kind==='item'&&(!Number.isInteger(point.index)||!Number.isFinite(point.y)))return invalid(floor)
 const base=point.kind==='item'?layout[point.index]:null
 if(base&&(point.slot!=null||point.id!=null&&base.id!==point.id))return invalid(needsTable?tabletop:floor)
 if(needsTable&&base?.category!=='table')return invalid(tabletop)
 const raised=slug==='lectern'&&isDeck(base)
 const asset=catalogue[slug]
 const item={...asset,x:point.x,z:point.z,y:needsTable||raised?base.y+base.height*base.scale:0,angle,scale:1,seats:[]}
 if(!Number.isFinite(point.y??0))return invalid(floor)
 if(fill&&(!base||item.category!=='chair'))return invalid('Aim at a matching chair to stack to 10.')
 let edge=null
 if(point.kind==='item'&&!raised&&!needsTable){
   if(!base||!stackable(base)||!stackable(item)||base.category!==item.category||
      !containsPoint(base,point.x,point.z,.035)||point.y<base.y-.01||
      point.y>base.y+base.height*base.scale+.04)return invalid(floor)
   const side=isDeck(base)&&rim(base,point)
   if(side)edge={index:point.index,side}
   else if(!matching(base,item))return invalid('Choose the same '+(isDeck(base)?'platform size.':'chair style.'))
   else if(isDeck(base)&&Math.abs(point.y-base.height*base.scale)>.04)return invalid('Aim at the top of the platform.')
   else{
     const extra=fill?Math.max(1,10-layers(base)):1
     return {...previewStack(layout,point.index,[],extra,eye),extra}
   }
 }
 if(!edge&&(!Number.isFinite(item.y)||Math.abs((point.y??0)-item.y)>.04))
   return invalid(needsTable?tabletop:raised?'Aim at the top of the platform.':floor)
 if(pieceCount(layout)>=1000)return {item,issue:'This plan has reached 1,000 pieces.'}
 if(asset.dining&&layout.filter(p=>p.dining).length>=80)return {item,issue:'This plan has reached 80 dining tables.'}
 function check(p){
   if(eye&&p.height>=.075&&containsPoint(p,eye.x,eye.z,.19))return 'Step back to make room.'
   if(raised&&!supported(p,base,'stage'))return 'Keep the lectern fully on the platform.'
   return obstruction(layout,-1,p)
 }
 if(isDeck(item)){
   let blocked
   for(const join of deckJoins(layout,item,{edge,walk:true,turns})){
     const issue=check(join.item)
     if(!issue)return {item:join.item,issue,hint:'Join edge',joined:join.index,seam:join.seam}
     blocked??={item:join.item,issue,joined:join.index}
   }
   if(edge)return blocked??invalid(floor)
   if(blocked&&check(item))return blocked
 }
 return {item,issue:check(item)}
}

function pick(layout,{index,slot,id}){
 if(!Number.isInteger(index)||!layout[index])stale()
 const owner=layout[index]
 if(slot!=null&&(!Number.isInteger(slot)||!owner.seats[slot]))stale()
 const item=slot==null?owner:owner.seats[slot]
 if(id!=null&&item.id!==id)stale()
 if(item.category==='table'&&layout.some(p=>portable.has(p.slug)&&supported(p,item)))
   throw Error('Remove the equipment from the table first.')
 const problem=deckLoad(layout,item)
 if(problem)throw Error(problem)
 return {owner,item}
}

function sameLayout(a,b){
 return a.length===b.length&&a.every((p,i)=>{
   const q=b[i]
   return q.id===p.id&&q.slug===p.slug&&q.scale===p.scale&&q.groupId===p.groupId&&
     JSON.stringify(q.stacked)===JSON.stringify(p.stacked)&&
     ['clothed','clothStyle','tableSetting','chairStyle','centerpiece'].every(k=>q[k]===p[k])&&
     ['x','y','z','angle'].every(k=>Math.abs(q[k]-p[k])<1e-6)&&sameLayout(p.seats,q.seats)
 })
}

const diningRows=layout=>layout.filter(p=>p.dining).map(({id,seats},i)=>({
 id,number:i+1,seats:seats.length,seatIds:seats.map(p=>p.id)
}))
const valid=()=>true
// The guest editor also allows a table assignment without a seat number.
// Such guests produce no card suggestion but still need the assigned table.
function hasTableGuests(rows){
 let list
 try{list=JSON.parse(localStorage.getItem('vv:hall-review:06:2:list/'+HALL_PLAN))?.value}
 catch{return false}
 if(list?.planId!==HALL_PLAN||!Array.isArray(list.guests)||!Array.isArray(list.tables)||
    list.tables.length!==rows.length||!list.tables.every(t=>t&&rows[t.number-1]?.seats===t.seats))return false
 const expiry=list.eventDate==null?Date.parse(list.updatedAt)+90*86400000:
   Date.parse(list.eventDate+'T00:00:00Z')+30*86400000
 return Date.now()<expiry&&list.guests.some(g=>g?.tableId&&list.tables.some(t=>t.id===g.tableId))
}

// Guard dining edits with the same fingerprint as the card editor. No names
// or guest needs enter the scene, undo history, or the room record.
function protectCards(current,next){
 const before=diningRows(current),after=diningRows(next)
 if(!before.length||JSON.stringify(before)===JSON.stringify(after))return valid
 const {groups,needs,suggestions,tableNames,token,error}=readCardDraft(HALL_PLAN,before)
 if(error)throw Error(error)
 if(suggestions.some(row=>row.some(Boolean))||hasTableGuests(before))
   throw Error('Update the guest list before changing this seating plan.')
 for(const [i,t] of before.entries()){
   const remaining=after.find(q=>q.id===t.id)
   if(!remaining&&tableNames[i])throw Error('Clear the table name in Name cards first.')
   if(remaining&&remaining.seats===t.seats)continue
   if(groups[i].some(Boolean)||needs[i].some(hasNeeds))
     throw Error('Use Name cards to change a table with assigned places.')
 }
 return ()=>readCardDraft(HALL_PLAN,before).token===token
}

function change(room,current,action){
 // Adding even one object ends detection of Studio's original implicit kit.
 const pieces=new Map(room.objects.map(p=>[p.id,p]))
 for(const t of current)if(t.isStudioDefault){
   Object.assign(pieces.get(t.id),{clothed:true,clothStyle:'white'})
   for(const s of t.seats)pieces.get(s.id).chairStyle='chiavari'
 }
 if(action.stack)return applyStack(room,current,action.stack)
 if(action.slug){
   const {item,issue,stackOn,extra}=walkPlacement(current,action.slug,action.point,action.angle,action.eye,action.turns,action.fill)
   if(issue)throw Error(issue)
   if(stackOn!=null)return applyStack(room,current,{anchor:stackOn,extra,eye:action.eye})
   const row=snapshotFrom([item]).objects[0]
   row.sortOrder=room.objects.reduce((n,p)=>Math.max(n,(p.sortOrder??0)+1),0)
   room.objects.push(row)
   return
 }
 const {item,owner}=pick(current,action)
 if(item.stacked)return applyStack(room,current,{anchor:action.index,take:'remove'})
 const detached=new Set([item.id,...item.seats.map(p=>p.id)])
 // Detached chairs keep their exact world pose. They must not silently join
 // another table if a 2D selection group had more than one table in it.
 for(const s of item.seats)pieces.get(s.id).groupId=null
 room.objects=room.objects.filter(p=>p.id!==item.id)
 if(Array.isArray(room.groups))room.groups=room.groups.flatMap(g=>{
   if(!Array.isArray(g?.ids)||!g.ids.some(id=>detached.has(id)))return [g]
   const ids=g.ids.filter(id=>!detached.has(id))
   return ids.length?[{...g,ids}]:[]
 })
 if(room.selected===item.id)room.selected=item===owner?null:owner.id
}

// Disposable previews have no storage baseline. Recreate a private world-
// space snapshot so that all edits use the exact same decoder and geometry.
function privateRoom(layout){
 const objects=[]
 function add(p,x,z,y,angle){
   const {id,scale,groupId,clothed,clothStyle,tableSetting,chairStyle,centerpiece}=p
   objects.push({id,assetDefinitionId:catalogue[p.slug].id,scale,groupId,
     positionX:x,positionZ:z,positionY:y,rotationX:0,rotationY:angle,rotationZ:0,
     sortOrder:objects.length,clothed,clothStyle,tableSetting,chairStyle,centerpiece,
     ...(p.stacked?{stacked:structuredClone(p.stacked)}:{})})
 }
 for(const p of layout){
   add(p,p.x,p.z,p.y,p.angle)
   const s=Math.sin(p.angle),c=Math.cos(p.angle)
   for(const q of p.seats)add(q,p.x+q.x*c+q.z*s,p.z-q.x*s+q.z*c,p.y+q.y,p.angle+q.angle)
 }
 return {objects,rev:1,when:new Date().toISOString()}
}

function checkRestored(current,next){
 const existing=new Set(current.flatMap(t=>[t.id,...t.seats.map(s=>s.id)]))
 for(const p of next){
   const ids=[p.id,...p.seats.map(s=>s.id)]
   if(ids.every(id=>existing.has(id)))continue
   const door=exitConflict(footprint(p).filter((_,i)=>!existing.has(ids[i])))
   if(door)throw Error('Cannot restore furniture in front of the '+door.name+'.')
 }
}

function stage(layout,linked,apply){
 let prior
 function edit(room,current){
   if(!sameLayout(layout,current))stale()
   prior=structuredClone({objects:room.objects,groups:room.groups,selected:room.selected})
   apply(room,current)
   const next=decode(room)
   if(!next)stale()
   checkRestored(current,next)
   return linked?protectCards(current,next):valid
 }
 let result
 if(linked)result=prepareHallPieces(edit)
 else{
   const room=privateRoom(layout)
   edit(room,layout)
   result={layout:decode(room),commit:valid}
 }
 if(!result)stale()
 return {...result,undo:restore(prior,structuredClone(result.layout),linked)}
}

// Undo restores only the furniture fields, preserving the newest room
// revision and rejecting unrelated intervening changes.
function restore(prior,expected,linked){
 return (now,live)=>{
   if(live!==linked||!sameLayout(now,expected))stale()
   return stage(now,live,room=>Object.assign(room,structuredClone(prior)))
 }
}

export function prepareWalkEdit(layout,linked,action){
 return stage(layout,linked,(room,current)=>change(room,current,action))
}
