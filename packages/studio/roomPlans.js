import {catalogue} from './plan-link.js'
import {exitConflict,footprint,mainDoor,shelfConflict} from './placement.js'
import {hallCases} from './hallCases.js'

// Draft arrangements in measured Grand Hall coordinates. The ranges describe
// this generator's geometry only. Venue capacity and access require review.
export const styles = {
  wedding: {label:'Wedding', min:4, max:180, initial:92,
    description:'A white top table facing guest rounds.'},
  banquet: {label:'Round tables', min:1, max:180, initial:80,
    description:'Round tables with cream linen and gilt chairs.'},
  theatre: {label:'Theatre', min:1, max:224, initial:128,
    description:'Rows face the stage, with clear space in front of the main doors.'},
  supper: {label:'Long tables', min:1, max:144, initial:84,
    description:'Shared tables with seating on both sides.'}
}

const round='round-table-6ft-white', trestle='trestle-6ft-white'
const chair='chiavari-chair', theatreSeat='burgess-turini-18-3'
const pi=Math.PI
const linen={clothed:true,clothStyle:'white'}
const pitch=catalogue[trestle].width
const chairGap=.05+catalogue[chair].depth/2
const radius=catalogue[round].width/2+chairGap
const offset=catalogue[trestle].depth/2+chairGap

// Position a run symmetrically. Divide covers as evenly as possible,
// keeping the extra places at the first tables in the run.
const series=(n,spacing,centre=0)=>Array.from({length:n},(_,i)=>centre+(i-(n-1)/2)*spacing)
const share=(n,groups,i)=>Math.floor(n/groups)+(i<n%groups?1:0)

function place(plan,slug,x,z,angle=0,groupId=null) {
  const item={slug,x,z,angle,groupId,clothed:false,clothStyle:null,tableSetting:null,centerpiece:null}
  plan.push(item)
  return item
}

function table(plan,slug,x,z,angle=0) {
  const group=plan.length+1
  Object.assign(place(plan,slug,x,z,angle,group),linen)
  return group
}

function rounds(plan,points,guests,portrait=false) {
  for(const [i,[x,z]] of points.entries()){
    const n=share(guests,points.length,i)
    const id=table(plan,round,x,z)
    for(let j=0;j<n;j++){
      // Match the room editor's clockwise numbering from the window side.
      const phase=portrait&&n%4!==0?pi/2-pi+2*pi*Math.round(n/4)/n:0
      const a=pi+phase-2*pi*j/n
      place(plan,chair,x+Math.sin(a)*radius,z+Math.cos(a)*radius,a,id)
    }
  }
}

// Keep an entire round (including its pulled-up chairs) either side of
// the approach. Only the window row can use the recess on the centreline.
function roundBank(points,n,z){
  const xs=[[],[-2.96],[-2.96,2.96],[-6.10,-2.96,2.96],
    [-6.10,-2.96,2.96,6.10],[-6.26,-3.13,0,3.13,6.26]][n]
  for(const x of xs)points.push([x,x===0?-2.28:z])
}

// At the highest counts, seat the extra rounds at the open ends of
// the middle row. No additional chair is squeezed into a shorter arc.
function centreBank(points,n){
  if(n<=4)return roundBank(points,n,0)
  for(const x of [-8.88,-5.91,-2.94,2.94,5.91,8.88].slice(0,n))points.push([x,0])
}

function wedding(plan,count) {
  const top=count<13?2:count<24?3:count<49?6:count<78?9:12
  const guests=count-top, n=Math.min(14,Math.ceil(guests/10))
  const head=n===8?6.9:n===1?-2.78:n<=3?4.55:8.58
  const segments=Math.ceil(top/3)
  for(const z of series(segments,pitch)){
    const id=table(plan,trestle,head,z,pi/2)
    for(const at of series(top/segments,pitch/3,z))place(plan,chair,head+offset,at,pi/2,id)
  }
  const points=[]
  const middle=[0,1,2,1,2,2,2,3,2,3,4,3,4,4,5][n]
  if(middle===5)centreBank(points,middle)
  else{
    points.push([-6.24,0])
    if(middle>=2)points.push([-3.04,0])
    if(middle>=3)points.push([2.96,0])
    if(middle===4)points.push([6.1,0])
  }
  roundBank(points,Math.ceil((n-middle)/2),-3.32)
  roundBank(points,Math.floor((n-middle)/2),3.32)
  rounds(plan,points,guests,n===8)
}

function banquet(plan,count) {
  const n=Math.min(15,Math.ceil(count/10))
  const points=[]
  if(n===1)points.push([-2.96,0])
  else if(n===2)roundBank(points,2,0)
  else if(n<=9){
    const doors=n<=6?2:4
    const windows=n-doors
    for(const x of series(windows,Math.min(4.35,14.88/Math.max(1,windows-1))))points.push([x,-2.14])
    roundBank(points,doors,2.14)
  }else{
    const windows=n===11||n>=13?5:4
    centreBank(points,n-windows-4)
    roundBank(points,windows,-3.27)
    roundBank(points,4,3.27)
  }
  rounds(plan,points,count)
}

function supper(plan,count) {
  const sections=Math.ceil(count/6)
  const rows=Math.ceil(sections/8)
  let i=0
  // Keep the window-side run intact. Split the run by the doors and
  // offset the centre run just enough for the chairs to stay clear.
  const lines=rows===1?[-.85]:rows===2?[-1.79,1.79]:[-2.87,-.38,2.87]
  for(const [r,z] of lines.entries()){
    const length=share(sections,rows,r)
    const positions=series(length,pitch)
    if(z>0){
      const left=Math.ceil(length/2)
      for(let j=0;j<length;j++)positions[j]=j<left
        ?mainDoor.minX-.08-(left-j-.5)*pitch
        :mainDoor.maxX+.08+(j-left+.5)*pitch
    }
    for(const x of positions){
      const id=table(plan,trestle,x,z), seats=share(count,sections,i++)
      for(const side of [-1,1]){
        const n=share(seats,2,side>0?1:0)
        if(n)for(const at of series(n,pitch/n,x))place(plan,chair,at,z+side*offset,side<0?pi:0,id)
      }
    }
  }
}

function theatre(plan,count) {
  const {width,depth,height}=catalogue.platform
  // Four decks side by side, running lengthways from the portrait wall.
  // The skirting projects 59 mm at floor level (craft/hall.js, dado).
  const endCase=hallCases.find(part=>part.id==='end')
  const stageX=endCase.maxX-.059-width/2
  const deckZ=series(4,depth,endCase.minZ-2*depth)
  for(const z of deckZ)place(plan,'platform',stageX,z)
  // Keep the lectern on the right-hand deck with room behind the speaker.
  place(plan,'lectern',stageX-width/2+.46,deckZ.at(-1),-pi/2).y=height
  const angle=-pi/2
  if(count<=6){
    for(const z of series(count,.53))place(plan,theatreSeat,5.74,z,angle)
    return
  }
  // Grow towards the fireplace before widening the banks. Use the shelf
  // nosing as the back line, with 20 mm between it and the chair backs.
  const centre=(mainDoor.minX+mainDoor.maxX)/2
  const shelf=hallCases.find(part=>part.id==='fireplace')
  const back=shelf.maxX+.02+catalogue[theatreSeat].depth/2
  const frontRows=6, rearRows=Math.floor((centre-back)/.9)
  const target=Math.max(Math.ceil(Math.sqrt(count)),Math.ceil(count/8))
  const rows=count<=16?2:Math.min(target,frontRows+1+rearRows)
  // Anchor a row opposite the main doors so only the door-side bank
  // is interrupted. Keep a uniform pitch all the way to the back.
  const front=Math.max(5,Math.min(frontRows,Math.floor((rows-1)/2)))
  const gap=Math.min(1.12,6.6/front,(centre-back)/Math.max(1,rows-1-front))
  const lines=Array.from({length:rows},(_,r)=>({
    x:centre+(front-r)*gap,seats:[],closed:new Set()
  }))
  // Fill outwards from the aisle. Stop that half-row at the first
  // obstruction so no lone chair can appear beyond the fire exit.
  let left=count
  for(let rank=0;rank<8&&left;rank++){
    const offset=.85+rank*.51
    for(const line of lines){
      for(const side of [-1,1]){
        if(!left)break
        if(line.closed.has(side))continue
        const z=side*offset
        const parts=footprint({...catalogue[theatreSeat],x:line.x,z,angle})
        if(exitConflict(parts)||shelfConflict(parts)){
          line.closed.add(side)
          continue
        }
        line.seats.push(z)
        left--
      }
    }
  }
  if(left)throw new RangeError('Insufficient space for theatre seating')
  for(const {x,seats} of lines)for(const z of seats)place(plan,theatreSeat,x,z,angle)
}

const build={wedding,banquet,theatre,supper}
export function generateRoom(style,count,setting=null) {
  if(typeof style!=='string'||!Object.hasOwn(styles,style))throw new RangeError('Unknown layout')
  const {min,max}=styles[style]
  if(!Number.isSafeInteger(count)||count<min||count>max)throw new RangeError('Guest count outside layout range')
  const plan=[]
  build[style](plan,count)
  if(setting)for(const item of plan)if(catalogue[item.slug].dining)item.tableSetting=setting
  return plan
}
