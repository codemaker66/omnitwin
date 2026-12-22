import {catalogue,snapshotFrom} from './plan-link.js'
import {obstruction,containsPoint,deckLoad} from './placement.js'
import {isDeck,layers,stackable,matching,stackShape,stackIssue,stackLabel,offset} from './stacks.js'

export const pieceCount=layout=>layout.reduce((n,p)=>n+layers(p)+p.seats.length,0)
const single=p=>({...p,...catalogue[p.slug],id:p.id,nest:0,stacked:undefined})

// A preview is a single envelope. It never creates IDs, touches storage,
// or relies on the cursor still being over the item at commit time.
export function previewStack(layout,anchor,others=[],extra=0,eye=null){
  const base=layout[anchor],members=[anchor,...others]
  const invalid=issue=>({item:base,issue,stackOn:anchor})
  if(!stackable(base)||!Number.isInteger(extra)||extra<0||
     !members.every(i=>Number.isInteger(i)&&matching(base,layout[i]))||
     new Set(members).size!==members.length)return invalid('Choose matching loose chairs or matching platforms.')
  const n=members.reduce((sum,i)=>sum+layers(layout[i]),extra)
  const issue=stackIssue(base,n)
  if(n<2||issue)return invalid(issue||'Choose another matching piece.')
  if(extra&&pieceCount(layout)+extra>1000)return invalid('This plan has reached 1,000 pieces.')
  for(const i of members){
    const problem=deckLoad(layout,layout[i])
    if(problem)return invalid(problem)
  }
  const item={...stackShape(base,n-1),stacked:Array(n-1)}
  if(eye&&containsPoint(item,eye.x,eye.z,.19))return invalid('Step back to make room.')
  const rest=others.length?layout.map((_,i)=>i).filter(i=>!members.includes(i)):null
  const blocked=obstruction(layout,anchor,item,rest)
  return {item,issue:blocked,stackOn:anchor,hint:'Stack · '+stackLabel(item)}
}

function unlink(room,ids){
  if(Array.isArray(room.groups))room.groups=room.groups.flatMap(g=>{
    if(!Array.isArray(g?.ids)||!g.ids.some(id=>ids.has(id)))return [g]
    const remain=g.ids.filter(id=>!ids.has(id))
    return remain.length?[{...g,ids:remain}]:[]
  })
}

function merge(room,layout,{anchor,others=[],extra=0,eye}){
  const {issue}=previewStack(layout,anchor,others,extra,eye)
  if(issue)throw Error(issue)
  const rows=new Map(room.objects.map(p=>[p.id,p]))
  const base=rows.get(layout[anchor].id)
  const removed=new Set()
  const levels=base.stacked?.slice()??[]
  for(const i of others){
    const {stacked=[],...record}=rows.get(layout[i].id)
    removed.add(record.id)
    levels.push({...record,groupId:null},...stacked)
  }
  if(extra){
    // Create fresh inventory rows. A bespoke name or note belongs only
    // to its original piece. The new ones inherit the style and transform.
    const spec={...layout[anchor],groupId:null}
    levels.push(...snapshotFrom(Array(extra).fill(spec)).objects)
  }
  base.stacked=levels
  room.objects=room.objects.filter(p=>!removed.has(p.id))
  unlink(room,removed)
  if(removed.has(room.selected))room.selected=base.id
}

// Search nearest free floor around the stack, in its own axes. Decks first
// try all four flush edges. A failed split always leaves the stack intact.
function beside(layout,index){
  const base=layout[index],p=single(base)
  const w=p.width*p.scale,d=p.depth*p.scale
  const gap=isDeck(p)?0:.035
  for(let ring=1;ring<=6;ring++){
    const poses=[]
    for(let i=1-ring;i<ring;i++){
      for(const s of [1,-1]){
        poses.push([s*ring,i],[i,s*ring])
      }
    }
    for(const x of [-ring,ring])for(const z of [-ring,ring])poses.push([x,z])
    for(const [a,b] of poses){
      const u=a*(w+gap),v=b*(d+gap)-(b<0?(base.nest??0)*p.scale:0)
      const candidate={...p,...offset(p,u,v)}
      if(!obstruction(layout,-1,candidate))return candidate
    }
  }
  throw Error('Make some space beside the stack first.')
}

function take(room,layout,index,place){
  const base=layout[index]
  if(!base?.stacked)throw Error('Select a stack first.')
  const problem=deckLoad(layout,base)
  if(problem)throw Error(problem)
  const row=room.objects.find(p=>p.id===base.id)
  const point=place?beside(layout,index):null
  const top=row.stacked.pop()
  if(!row.stacked.length)delete row.stacked
  if(place)room.objects.push({...top,positionX:point.x,positionY:base.y,positionZ:point.z,
    rotationY:base.angle,groupId:null,sortOrder:room.objects.reduce((n,p)=>Math.max(n,(p.sortOrder??0)+1),0)})
}

// Called on a private snapshot only. Undo restores all original rows,
// including the IDs of selected chairs regrouped under the bottom piece.
export function applyStack(room,layout,action){
  if(action.take)take(room,layout,action.anchor,action.take==='beside')
  else merge(room,layout,action)
}
