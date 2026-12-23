import {exitConflict,footprint,mainDoor,obstruction} from './placement.js'
import {hallCases} from './hallCases.js'

const near=(a,b)=>Math.abs(a-b)<1e-6
const seat='burgess-turini-18-3'
const offset=rank=>.85+.51*rank
const rear=hallCases.find(part=>part.id==='fireplace').maxX

// Recognise the complete paired seating pattern, independent of the
// stage pieces still in the room and the order the desk saved them in.
function formerRows(layout){
  const chairs=layout.filter(p=>p.category==='chair')
  const count=chairs.length
  if(count<17||count>224||layout.some(p=>p.groupId!=null||p.scale!==1||p.seats.length||p.stacked?.length||p.chairStyle))return
  chairs.sort((a,b)=>b.x-a.x||Math.abs(a.z)-Math.abs(b.z)||a.z-b.z)
  const rows=Math.ceil(Math.sqrt(count)),pitch=Math.min(1.12,13.44/(rows-1))
  const lines=Array.from({length:rows},(_,i)=>({x:5.74-i*pitch,length:0,closed:new Set()}))
  let left=count
  for(let rank=0;rank<8&&left;rank++){
    for(const line of lines){
      if(rank>=6&&Math.abs(line.x)<1.34)continue
      const pair=Math.min(2,left)
      line.length+=pair
      left-=pair
    }
  }
  if(left)return
  let index=0
  for(const {x,length} of lines)for(let i=0;i<length;i++){
    const z=(i%2?1:-1)*offset(Math.floor(i/2))
    const p=chairs[index++]
    if(p.slug!==seat||!near(p.x,x)||!near(p.z,z)||!near(p.angle,-Math.PI/2)||!near(p.y,0))return
  }
  return {lines,pitch}
}

// Return a complete, validated move or leave the entire draft as it was.
// Widen paired banks outwards first. Only extend behind the last row when
// all existing lines are full. Keep both the centre aisle and exits clear.
export function clearFormerTheatre(layout){
  const grid=formerRows(layout)
  if(!grid)return
  const moving=[]
  for(const [i,p] of layout.entries())if(p.category==='chair'&&exitConflict(footprint(p))===mainDoor)moving.push(i)
  if(!moving.length)return
  const next=layout.slice()
  let cursor=0
  function fill(lines){
    for(let rank=0;rank<8;rank++)for(const line of lines){
      for(const side of [-1,1]){
        if(cursor===moving.length)return
        const slot=2*rank+Number(side>0)
        if(slot<line.length||line.closed.has(side))continue
        const i=moving[cursor],p={...layout[i],x:line.x,z:side*offset(rank)}
        if(obstruction(next,i,p)){
          line.closed.add(side)
          continue
        }
        next[i]=p
        cursor++
      }
    }
  }
  const {lines,pitch}=grid
  fill(lines)
  const lastCentre=rear+.02+layout[moving[0]].depth/2
  for(let x=lines.at(-1).x-pitch;cursor<moving.length&&x>=lastCentre;x-=pitch){
    fill([{x,length:0,closed:new Set()}])
  }
  if(cursor!==moving.length||next.some((p,i)=>obstruction(next,i,p)))return
  return {next,moving}
}
