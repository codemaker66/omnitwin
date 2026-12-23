import {hallKey,theatreRoom,decode,snapshotFrom,readHall,applyMoves} from './plan-link.js'
import {reviewDoor} from './clearance.js'
import {generateRoom,styles} from './roomPlans.js'
import {firstBlockedExit,exitConflict,footprint} from './placement.js'

export class BlockedLayout extends Error {}
function checkedLayout(snapshot){
 const layout=decode(snapshot)
 if(!layout)throw Error('This room could not be prepared.')
 const index=firstBlockedExit(layout)
 if(index>=0){
   const door=exitConflict(footprint(layout[index]))
   throw new BlockedLayout('This layout blocks the '+door.name+'. The current draft is unchanged.')
 }
 return layout
}

// A replacement is staged off-screen before touching the 2D draft.
// Only the last replacement can be undone. Selection and pose changes
// are fine, but a different set of pieces invalidates that undo.
const undoKey=hallKey+'/previous-layout'
let recent
function readUndo(){
 try{return recent??JSON.parse(sessionStorage.getItem(undoKey))}catch{return null}
}
function record(value){
 recent=value
 try{
   if(value)sessionStorage.setItem(undoKey,JSON.stringify(value))
   else sessionStorage.removeItem(undoKey)
 }catch{ /* Keep the in-memory undo when session storage is full. */ }
}
const identities=doc=>JSON.stringify(doc.objects.map(p=>p.id).sort())
function previous(doc){
 const saved=readUndo()
 return saved?.next===identities(doc)&&decode(saved.before)?saved.before:null
}
export function restoreLabel(){
 try{
   const saved=previous(JSON.parse(localStorage.getItem(hallKey)))
   if(saved)return firstBlockedExit(decode(saved))<0?'Restore previous layout':'Restore and clear exits'
 }catch{ /* No matching draft to restore. */ }
 return ''
}

// Clear only the obstructing groups. A failed restore must leave both the
// current draft and the previous one intact, including IDs and seat data.
function restored(doc){
 const prior=previous(doc)
 if(!prior)return null
 const target=theatreRoom(structuredClone(prior)),layout=decode(target)
 if(firstBlockedExit(layout)<0)return target
 for(const [i,item] of layout.entries()){
   if(!exitConflict(footprint(item)))continue
   const move=reviewDoor(layout,i)?.next
   if(!move)throw new BlockedLayout('Couldn’t find a clear position for every item. The current draft is unchanged.')
   layout[i]={...item,...move}
 }
 if(!applyMoves(target,layout))throw new BlockedLayout('Couldn’t clear the exits without changing the seating. The current draft is unchanged.')
 return target
}
export function example(query){
 const style=query.get('example')
 if(!Object.hasOwn(styles,style))return null
 const s=styles[style],n=Number(query.get('guests'))
 return {style,count:Number.isSafeInteger(n)&&n>=s.min&&n<=s.max?n:s.initial}
}
// The link is a temporary, editable example. If requested, save the
// exact poses on screen, including changes made after watching the deal.
function visiblePieces(layout){
  const specs=[]
  for(const [i,item] of layout.entries()){
    const groupId=item.seats.length?i:null
    specs.push({...item,groupId})
    const c=Math.cos(item.angle),s=Math.sin(item.angle)
    for(const p of item.seats){
      specs.push({...p,groupId,x:item.x+c*p.x+s*p.z,z:item.z-s*p.x+c*p.z,
        y:item.y+p.y,angle:item.angle+p.angle})
    }
  }
  return specs
}
export function replacement(style,count,preview=false,shown=null,setting=null){
 if(preview)return {layout:checkedLayout(snapshotFrom(generateRoom(style,count,setting))),commit:()=>true}
 const raw=localStorage.getItem(hallKey),doc=JSON.parse(raw)
 if(!decode(doc))throw Error('The saved 2D plan could not be read.')
 const target=shown?snapshotFrom(visiblePieces(shown),doc.rev+1):style?snapshotFrom(generateRoom(style,count,setting),doc.rev+1):restored(doc)
 if(!target)throw Error('The previous layout is no longer available.')
 target.rev=doc.rev+1;target.when=new Date().toISOString()
 const layout=checkedLayout(target)
 return {layout,commit(){
   if(localStorage.getItem(hallKey)!==raw)return false
   const next=JSON.stringify(target)
   localStorage.setItem(hallKey,next)
   if(localStorage.getItem(hallKey)!==next)return false
   record(style||shown?{before:doc,next:identities(target)}:null)
   readHall()
   return true
 }}
}
