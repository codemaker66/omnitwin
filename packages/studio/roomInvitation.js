// Same room IDs and sample layouts as plan/review.js and plan-link.js.
// A visit creates a sample in storage, even before anyone moves a table.
const hall='grand-hall'
const roomKey='vv:hall-review:06:2:room/46182ec0-35de-4218-a8dd-000000000'
const plans=[
  [hall,100,[-2.22,2.22].flatMap(z=>[-6.9,-2.3,2.3,6.9].map(x=>[x,z]))],
  ['robert-adam',101,[[-2.7,0],[2.7,0],[-2.4,5.9]]],
  ['reception',102,[[-2.2,-2.8],[2.2,-2.8],[0,2.7]]],
  ['saloon',103,[[-3.75,0],[0,0],[3.75,0]]],
  ['north',104,[[-1.85,0],[1.85,0]]],
  ['south',105,[[0,0]]]
]
const round='a1ef4d89-7786-5878-bee1-87b3fac28200'
const chair='4dfcae64-b6e3-54f8-817f-af041edab935'
const near=(a,b)=>Math.abs(a-b)<1e-5
const sameAngle=(a,b)=>near(Math.sin(a-b),0)&&Math.cos(a-b)>0

// Undo and Reset also increment the revision. Compare the actual kit, not
// generated IDs or UI state, so a return to the sample clears the invitation.
function sample(objects,centres){
  return objects.length===centres.length*9&&objects.every((item,i)=>{
    const [x,z]=centres[Math.floor(i/9)]
    const seat=i%9
    const a=(seat-1)*Math.PI/4-Math.PI/2
    const radius=seat?1.19:0
    return item.assetDefinitionId===(seat?chair:round)&&
      near(item.positionX,x+radius*Math.cos(a))&&near(item.positionZ,z+radius*Math.sin(a))&&
      sameAngle(item.rotationY,seat?Math.PI/2-a:0)&&item.scale===1&&
      !item.clothed&&!item.tableSetting&&!item.centerpiece&&!item.chairStyle
  })
}

export function furnishedRooms(layout,read=key=>globalThis.localStorage?.getItem(key)){
  return plans.filter(([id,key,centres])=>{
    // A standalone 3D edit remains meaningful when saving to 2D is unavailable.
    if(id===hall&&Array.isArray(layout)&&layout.length===centres.length&&
      layout.every(t=>t&&[t.x,t.z,t.angle].every(Number.isFinite))&&
      layout.some((t,i)=>!near(t.x,centres[i][0])||!near(t.z,centres[i][1])||!sameAngle(t.angle,0)))return true
    try{
      const plan=JSON.parse(read(roomKey+key)||'null')
      return Number.isSafeInteger(plan?.rev)&&plan.rev>1&&Array.isArray(plan.objects)&&
        plan.objects.length>0&&plan.objects.every(item=>item&&typeof item.id==='string'&&
          typeof item.assetDefinitionId==='string'&&[item.positionX,item.positionZ,item.rotationY].every(Number.isFinite))&&
        !sample(plan.objects,centres)
    }catch{return false}
  }).map(([id])=>id)
}

function proposal(ids,{state,data,daylight}){
  let time=state.stops.at(-1)?.time||'17:00'
  return ids.map(id=>{
    const existing=state.stops.find(s=>s.id===id)
    if(!existing){
      time=String(Math.min(23,Number(time.slice(0,2))+1)).padStart(2,'0')+time.slice(2)
      if(daylight&&!daylight.validate(time))time='02'+time.slice(2)
    }
    const stop=existing||{id,time,use:data[id].use}
    return {stop,name:data[id].name,added:!existing,label:daylight?.localLabel(stop)??stop.time}
  })
}

// false cancels, true visits, and a function commits the invitation only
// once the requested model has opened. A failed load leaves no event edits.
export function roomInvitation(options){
  const {state,data,hallLayout,read,daylight,persist,stops,refresh,notice,reduced,ask=showInvitation}=options
  const answered=new Set()
  let pending=false
  return async target=>{
    if(pending||!Object.hasOwn(data,target)||target===state.active)return false
    const others=furnishedRooms(hallLayout?.(),read).filter(id=>id!==target&&Object.hasOwn(data,id))
    if(!others.length)return true
    const ids=[...others,target]
    const signature=()=>JSON.stringify([daylight?.at?.date,[...ids].sort(),state.stops.map(s=>s.id).sort()])
    if(answered.has(signature()))return true
    pending=true
    try{
      const rooms=proposal(ids,options)
      const origin=state.active
      const schedule=()=>JSON.stringify([state.stops,daylight?.at?.date])
      const before=schedule()
      const choice=await ask(rooms,reduced?.())
      if(choice!=='include'&&choice!=='visit')return false
      if(origin!==state.active||before!==schedule()){
        notice?.('Your event changed. Select the room again to review it.')
        return false
      }
      if(choice==='visit'){
        answered.add(signature())
        return true
      }
      const additions=rooms.filter(r=>r.added).map(r=>r.stop)
      let used=false
      return ()=>{
        if(used)return
        used=true
        if(before!==schedule()){
          notice?.('Your schedule changed. Use Edit event to add rooms.')
          return
        }
        if(additions.length){
          state.stops.push(...additions)
          if(daylight)daylight.orderStops()
          else state.stops.sort((a,b)=>a.time.localeCompare(b.time))
          persist()
          daylight?.refresh()
          stops?.()
          refresh?.()
        }
        answered.add(signature())
      }
    }finally{pending=false}
  }
}

function showInvitation(rooms,reduced){
  const dialog=document.createElement('dialog')
  dialog.className='room-invite'
  dialog.toggleAttribute('data-still',!!reduced)
  dialog.setAttribute('aria-labelledby','invite-title')
  dialog.setAttribute('aria-describedby','invite-rooms invite-note')
  dialog.innerHTML=`
    <form method="dialog">
      <div class="invite-heading">
        <div class="invite-kicker">Event rooms</div>
        <button class="invite-close" value="back" type="button" aria-label="Stay in this room">
          <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
            <path d="M4 4l12 12M4 16L16 4"/>
          </svg>
        </button>
        <h2 id="invite-title"></h2>
      </div>
      <ol id="invite-rooms"></ol>
      <p id="invite-note"></p>
      <div class="invite-actions">
        <button value="include" class="dark" autofocus></button>
        <button value="visit">Just explore</button>
      </div>
    </form>`
  const get=selector=>dialog.querySelector(selector)
  const count=rooms.length
  get('h2').textContent=count===2
    ?'Will your event use the '+rooms[0].name+' and the '+rooms[1].name+'?'
    :'Will your event use all '+count+' rooms?'
  const chronological=rooms.slice().sort((a,b)=>a.stop.time.localeCompare(b.stop.time)||(a.stop.fold||0)-(b.stop.fold||0))
  for(const {stop,name,added,label} of chronological){
    const item=document.createElement('li')
    const room=document.createElement('strong')
    const status=document.createElement('span')
    const time=document.createElement('time')
    room.textContent=name
    status.textContent=added?'New':'Planned'
    time.dateTime=stop.time
    time.textContent=label
    item.toggleAttribute('data-new',added)
    item.append(room,status,time)
    get('ol').append(item)
  }
  get('p').textContent=rooms.some(room=>room.added)
    ?'You can adjust the new times in Edit event. Your current schedule stays in place.'
    :'These rooms are already on your schedule. Your times and layouts will stay as they are.'
  get('[value="include"]').textContent=count===2?'Use both rooms':'Use all '+count+' rooms'
  get('.invite-close').onclick=()=>dialog.close('back')
  for(const event of ['keydown','keyup'])dialog.addEventListener(event,e=>e.stopPropagation())
  return new Promise(resolve=>{
    dialog.addEventListener('close',()=>{
      dialog.remove()
      resolve(dialog.returnValue)
    },{once:true})
    document.body.append(dialog)
    dialog.showModal()
  })
}
