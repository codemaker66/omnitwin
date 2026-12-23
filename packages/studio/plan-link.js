// Read and write only Studio's Grand Hall room record. Other rooms, guest
// lists and place card records are managed by their respective editors.
import {clearFormerTheatre} from './theatreAisle.js'
import {settingTokens,settingFor} from './tableService.js'
import {obstruction,portable,supported,lostDeckLoad} from './placement.js'
import {matching,stackShape,stackIssue} from './stacks.js'

// Dimensions in metres, as listed by Studio 18.33's 2D editor.
// Several secondary pieces have approximate dimensions in that catalogue.
const definitions = [
  ['round-table-6ft','a1ef4d89-7786-5878-bee1-87b3fac28200','table',1.83,1.83,0.76,'round'],
  ['trestle-6ft','c0d0b2df-23de-5265-81f3-2c06af79697d','table',1.83,0.76,0.74,'rectangular'],
  ['trestle-4ft','7b423ca2-9714-5cb2-919c-e938a5c39933','table',1.22,0.76,0.74,'rectangular'],
  ['poseur-table','19d030aa-bc18-5665-8561-1e26e0679fe3','table',0.6,0.6,1.05,'round'],
  ['poseur-table-black','a06f4c87-0ad6-5573-85a4-025276c2de03','table',0.6,0.6,1.05,'round'],
  ['poseur-table-white','55534f43-9515-5489-8963-f314712ae4db','table',0.6,0.6,1.05,'round'],
  ['banquet-chair','4dfcae64-b6e3-54f8-817f-af041edab935','chair',0.45,0.45,0.9,null],
  ['burgess-turini-18-3','7f1fb7a2-5210-57b1-9108-11255c059520','chair',0.42,0.58,0.88,null],
  ['platform','dec6b24b-d72c-5e5e-a883-cc9deed2f322','stage',2.44,1.22,0.4,null],
  ['platform-narrow','d5273408-6b5c-5f4c-b12c-3f61fe3c7a51','stage',2.44,1.02,0.4,null],
  ['dancefloor-panel','b05eaa9b-c25e-52ef-9d59-c2913c23f9b8','stage',0.91,0.91,0.05,null],
  ['projector-screen','26e25cd4-ae3e-537d-9ac0-66021f925cdd','av',2.5,0.6,1.8,null],
  ['projector','6907e1d9-33d6-5910-b55f-78a77727d6b0','av',0.55,0.35,0.1,null],
  ['laptop','a75a0467-c6ec-5d57-aa2d-55a1f89990ce','av',0.36,0.25,0.25,null],
  ['microphone','b74b2ea9-ddee-5a0c-98f5-964d29223bb6','av',0.1,0.1,0.25,null],
  ['mic-stand','06ecec63-7d51-559c-be69-0058c4dad11f','av',0.5,0.5,1.6,null],
  ['lectern','dfcdcdec-a772-5703-bdaa-af4d44d1e0f9','lectern',0.6,0.5,1.15,null],
  ['black-table-cloth','edc002d8-77a5-508a-bd5d-a5dc9ec74b5e','decor',0.5,0.5,0.01,null],
  ['white-table-cloth','22a9184e-694e-5458-af23-4b95ed37ceeb','decor',0.5,0.5,0.01,null],
  ['dinner-place-setting','1797ad4e-89c2-5895-a3e8-9af85ec110c0','decor',0.35,0.35,0.08,null],
  ['bar-counter','e10816ab-5ae2-5925-914d-7ad60d33530f','other',1.6,0.61,1.208,null],
  ['trestle-4ft-black','b55671ff-925d-573f-bf11-359e15736557','table',1.22,0.76,0.74,'rectangular'],
  ['trestle-4ft-white','166ead7c-6eba-5462-8380-519e9ba8e4bd','table',1.22,0.76,0.74,'rectangular'],
  ['trestle-6ft-black','0275b4b9-1dc9-5af1-bd28-387d314abdf2','table',1.83,0.76,0.74,'rectangular'],
  ['trestle-6ft-white','b5ff8bd6-2cf9-574e-8102-256b7442313f','table',1.83,0.76,0.74,'rectangular'],
  ['trestle-6ft-wooden','dd53b7d4-7683-5e30-939f-d7190201e19f','table',1.83,0.76,0.74,'rectangular'],
  ['round-table-6ft-black','4a84c25a-a205-59d3-a821-869c99b51430','table',1.83,1.83,0.76,'round'],
  ['round-table-6ft-white','aec69e97-d577-5931-ba13-8258dbdd9050','table',1.83,1.83,0.76,'round'],
  ['cake-cutting-table','6f56f59e-b35d-5ed3-af15-c99790cf4cd0','table',1.1,1.1,0.76,'round'],
  ['ceremony-table','1c552d4e-35b5-5eca-be3c-7b56e294c47b','table',1.6,1,0.74,'rectangular'],
  ['checked-banquet-chair','ff127eed-4a88-5274-becb-3c5e65e1810b','chair',0.48,0.62,0.9,null],
  ['room-divider','55aed51f-aee8-5fd0-b8d0-bb11053ae2a5','other',4.2,0.75,1.8,null],
  ['round-cafe-table-white','e7336170-233c-518e-9af2-8fa3807c0e8a','table',0.9,0.9,0.74,'round'],
  ['square-cafe-table-white','a14d8f4d-24fd-51df-b89b-68dcab56bf0e','table',1.05,1.05,0.74,'rectangular'],
  ['servery-unit','94facedd-4305-5094-af1e-d5f772f51702','other',2.05,0.6,0.9,null],
  ['chiavari-chair','ea8b110e-b4a6-5185-8ee3-932d77508721','chair',0.43,0.41,0.92,null],
  ['gallery-chair-red-gold','45bd06d4-44b4-5e8e-8df7-5ddd513feb9e','chair',0.45,0.45,0.9,null],
  ['pink-chair','34780845-a465-5abb-ab8f-953ff90bc9c1','chair',0.42,0.58,0.88,null],
  ['highchair-white','67974103-36a8-59df-8102-13fdee55d97e','chair',0.5,0.55,0.95,null],
  ['highchair-green','f642b94e-8f3a-5fbd-bb15-8e071113f5de','chair',0.5,0.55,0.95,null],
  ['highchair-blue','f4bf707a-c565-5f52-9afb-2340b1ffbaa9','chair',0.5,0.55,0.95,null],
  ['highchair-wooden','1ca08680-3741-5119-9db9-b7aa1c554e2e','chair',0.51,0.51,0.75,null],
  ['staging-deck-6x4','11d806d6-ac85-5519-b25f-78e86b9141ce','stage',1.83,1.22,0.4,null],
  ['staging-deck-6x3','5276f0e8-533c-5aa3-acf2-a9631d3d8cef','stage',1.83,0.91,0.4,null],
  ['hisense-television','83681742-320e-5429-af35-e11fb190f9a1','av',1.5,0.55,1.8,null],
  ['handheld-microphone','c37b53d1-ab5c-5ae4-8ed5-50c069ef593f','av',0.05,0.05,0.23,null],
  ['lapel-microphone','48850450-aec6-5c31-b9fd-68414bc726e8','av',0.05,0.05,0.1,null],
]
export const catalogue = Object.freeze(Object.fromEntries(definitions.map(
  ([slug,id,category,width,depth,height,shape])=>{
    const dining = category==='table' && !slug.startsWith('poseur-') &&
      slug!=='cake-cutting-table' && slug!=='ceremony-table'
    return [slug,Object.freeze({slug,id,category,width,depth,height,shape,dining})]
  }
)))

export const hallKey = 'vv:hall-review:06:2:room/46182ec0-35de-4218-a8dd-000000000100'
const assets = new Map(Object.values(catalogue).map(item=>[item.id,item]))
const placedId = /^(?:[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}|local-[a-z\d-]{1,64})$/i
const validRev = n => Number.isSafeInteger(n) && n>=1 && n<Number.MAX_SAFE_INTEGER
const text = (value,max) => value==null || (typeof value==='string' && value.length<=max)
const close = (a,b) => Math.abs(a-b)<1e-6
const step = Math.PI / 4
const radius = 1.83/2 + .05 + .45/2

// Specs use world-space metres and radians. Their group numbers are only
// links within one generation. Never reuse a table or chair ID on replace.
export function snapshotFrom(specs, rev=1){
  const links = new Map()
  const objects = specs.map((spec,sortOrder)=>{
    if(!Object.hasOwn(catalogue,spec.slug))throw Error('Unknown Studio furniture')
    const id = crypto.randomUUID()
    let groupId=null
    if(spec.groupId!=null){
      let group = links.get(spec.groupId)
      if(!group){
        group = {groupId:crypto.randomUUID(),ids:[]}
        links.set(spec.groupId,group)
      }
      groupId=group.groupId
      group.ids.push(id)
    }
    return {
      id, assetDefinitionId:catalogue[spec.slug].id,
      positionX:spec.x,positionY:spec.y??0,positionZ:spec.z,
      rotationX:0,rotationY:spec.angle??0,rotationZ:0,
      scale:spec.scale??1, sortOrder, groupId,
      clothed:spec.clothed??false, clothStyle:spec.clothStyle??null,
      tableSetting:spec.tableSetting??null, chairStyle:spec.chairStyle??null,
      centerpiece:spec.centerpiece??null, notes:''
    }
  })
  const snapshot = {objects,groups:[...links.values()],rev,when:new Date().toISOString(),
    selected:objects[0]?.id??null}
  if(!decode(snapshot))throw Error('Invalid Studio layout')
  return snapshot
}

// A new room starts with plain cream linen and no optional dressing.
// Share the initial positions with the undressed room preview.
export function initialTables(){
  return [-2.22,2.22].flatMap(z=>[-6.9,-2.96,2.96,6.9].map(x=>({x,z,angle:0})))
}
export function seedHall(){
  const pieces=[]
  let groupId=0
  for(const {x,z} of initialTables()){
    groupId++
    pieces.push({slug:'round-table-6ft',groupId,x,z,clothed:true,clothStyle:'white'})
    for(let i=0;i<8;i++){
      const angle=Math.PI-i*step
      pieces.push({slug:'chiavari-chair',groupId,x:x+Math.sin(angle)*radius,
        z:z+Math.cos(angle)*radius,angle})
    }
  }
  const snapshot = snapshotFrom(pieces)
  snapshot.selected=snapshot.objects[27].id
  return snapshot
}

// In Studio 18.33's first-run template the dinner service was implicit.
// Recognise only its exact kit and original group membership, after any
// number of rigid moves/turns. Never infer service from the count alone.
function oldStudioKit({objects,groups},layout){
  if(objects.length!==72 || layout.length!==8 || !Array.isArray(groups) || groups.length!==8)
    return false
  if(objects.some(p=>p.clothed || p.clothStyle || p.tableSetting || p.chairStyle ||
    p.centerpiece || p.scale!==1 || p.positionY!==0))return false
  return layout.every((t,i)=>{
    const g=groups[i]
    if(t.slug!=='round-table-6ft' || !g || g.groupId!==t.groupId ||
      !Array.isArray(g.ids) || g.ids.length!==9 || g.ids[0]!==t.id || t.seats.length!==8)
      return false
    return t.seats.every((s,j)=>{
      const a=Math.PI-j*step
      return s.id===g.ids[j+1] && s.slug==='banquet-chair' &&
        close(s.x,Math.sin(a)*radius) && close(s.z,Math.cos(a)*radius) &&
        close(Math.sin(s.angle),Math.sin(a)) && close(Math.cos(s.angle),Math.cos(a))
    })
  })
}

function readPiece(p){
  const asset=assets.get(p?.assetDefinitionId)
  if(!asset || typeof p.id!=='string' || !placedId.test(p.id) ||
     !text(p.groupId,120) || !text(p.chairStyle,40) || !text(p.centerpiece,80) ||
     (p.clothed!=null && typeof p.clothed!=='boolean') ||
     (p.clothStyle!=null && p.clothStyle!=='white' && p.clothStyle!=='black') ||
     (p.tableSetting!=null && !settingTokens.includes(p.tableSetting)))return null
  const {positionX:x,positionY:y,positionZ:z,rotationY:angle,scale}=p
  if(![x,y,z,angle,scale].every(Number.isFinite) ||
     p.rotationX!==0 || p.rotationZ!==0 || scale<=0 || scale>100 ||
     Math.abs(x)>10.568 || Math.abs(z)>5.296 || Math.abs(y)>10)return null
  return {...asset,id:p.id,assetDefinitionId:p.assetDefinitionId,x,y,z,angle,scale,
    groupId:p.groupId??null,seats:[],isStudioDefault:false,
    clothed:p.clothed??false,clothStyle:p.clothStyle??null,tableSetting:p.tableSetting??null,
    chairStyle:p.chairStyle??null,centerpiece:p.centerpiece??null}
}

// The 2D editor updates objects on every edit but leaves its original groups
// array in place. Match its guest planner: within a shared group assign each
// chair to the nearest dining table, breaking ties by original object order.
export function decode(snapshot){
  if(!validRev(snapshot?.rev) || typeof snapshot.when!=='string' ||
     !Number.isFinite(Date.parse(snapshot.when)) || !Array.isArray(snapshot.objects))return null
  const entries=[],ids=new Set(),groups=new Map()
  for(const raw of snapshot.objects){
    let p=readPiece(raw)
    if(!p || ids.has(p.id))return null
    ids.add(p.id)
    if(raw.stacked!==undefined){
      const rows=raw.stacked
      if(!Array.isArray(rows)||!rows.length||stackIssue(p,rows.length+1))return null
      for(const row of rows){
        const member=readPiece(row)
        if(!member||row.stacked!==undefined||row.groupId!=null||ids.has(member.id)||!matching(p,member))return null
        ids.add(member.id)
      }
      p={...stackShape(p,rows.length),stacked:rows}
    }
    entries.push(p)
    if(!p.dining || !p.groupId)continue
    if(!groups.has(p.groupId))groups.set(p.groupId,[])
    groups.get(p.groupId).push(p)
  }
  if(ids.size>1000&&entries.some(p=>p.stacked))return null
  const layout=[]
  for(const p of entries){
    const candidates = p.category==='chair' && groups.get(p.groupId)
    if(!candidates){layout.push(p);continue}
    if(p.stacked)return null
    let table,nearest=Infinity
    for(const t of candidates){
      const d=Math.hypot(p.x-t.x,p.z-t.z)
      if(d<nearest){table=t;nearest=d}
    }
    // Parent scale is not inherited: both the 2D table and its chairs have
    // their own absolute size. Offsets remain in real local metres.
    const c=Math.cos(table.angle),s=Math.sin(table.angle),dx=p.x-table.x,dz=p.z-table.z
    table.seats.push({...p,x:dx*c-dz*s,y:p.y-table.y,z:dx*s+dz*c,angle:p.angle-table.angle})
  }
  if(oldStudioKit(snapshot,layout))for(const p of layout)p.isStudioDefault=true
  return layout
}

// Make the same correction for the room, its miniature, the desk and
// Restore. Keep raw storage as the concurrency baseline until a real save.
export function theatreRoom(snapshot){
  if(!Array.isArray(snapshot?.objects)||snapshot.objects.length<17||snapshot.objects.length>1000||
    snapshot.groups?.length)return snapshot
  const layout=decode(snapshot)
  const fix=layout&&clearFormerTheatre(layout)
  if(!fix||layout.length!==snapshot.objects.length)return snapshot
  // The 3D editor also keeps independent rigid groups across replacements.
  try{
    const raw=localStorage.getItem(hallKey+'/piece-groups')
    if(raw!==null){
      const record=JSON.parse(raw)
      const moved=new Set(fix.moving.map(i=>layout[i].id))
      if(record?.version!==1||[record.current,record.prior].some(rows=>
        !Array.isArray(rows)||rows.some(row=>!Array.isArray(row)||row.some(id=>moved.has(id)))))return snapshot
    }
  }catch{return snapshot}
  const objects=snapshot.objects.slice()
  for(const i of fix.moving)objects[i]={...objects[i],positionX:fix.next[i].x,positionZ:fix.next[i].z}
  return {...snapshot,objects}
}

let baseline=null
export let entranceMoves=0
function rememberRoom(raw,moves=0){
  baseline=raw
  entranceMoves=moves
}

// Only seed a missing key. Malformed input or denied storage stays untouched.
// A miniature can inspect an existing layout without seeding or taking over
// the editor's optimistic concurrency baseline.
export function previewHall(){
  try{
    const raw=localStorage.getItem(hallKey)
    return raw===null?null:decode(theatreRoom(JSON.parse(raw)))
  }catch{return null}
}

export function readHall(){
  rememberRoom(null)
  try{
    let raw=localStorage.getItem(hallKey)
    if(raw===null){
      raw=JSON.stringify(seedHall())
      if(localStorage.getItem(hallKey)!==null)return null
      localStorage.setItem(hallKey,raw)
    }
    const saved=JSON.parse(raw),room=theatreRoom(saved)
    const result=decode(room)
    if(result)rememberRoom(raw,room===saved?0:room.objects.filter((p,i)=>p!==saved.objects[i]).length)
    return result
  }catch{return null}
}

// Accept only the same room we loaded. Changing selection in 2D updates
// its timestamp and selected ID. All other changes need a fresh read.
function currentRoom(raw){
  if(baseline===null || raw===null)return null
  const snapshot=JSON.parse(raw)
  if(raw!==baseline){
    const previous=JSON.parse(baseline)
    previous.selected=snapshot.selected
    previous.when=snapshot.when
    if(JSON.stringify(previous)!==JSON.stringify(snapshot))return null
  }
  if(!entranceMoves)return snapshot
  const room=theatreRoom(snapshot)
  return room===snapshot?null:room
}

// Structural edits must share the same optimistic baseline as rigid moves.
// The caller changes a private copy, then prepares meshes before committing.
export function prepareHallPieces(edit){
  const raw=localStorage.getItem(hallKey)
  const room=currentRoom(raw)
  const current=decode(room)
  if(!current||!validRev(room.rev+1))return null
  const verify=edit(room,current)
  room.rev++
  room.when=new Date().toISOString()
  const layout=decode(room)
  if(!layout)return null
  const saved=JSON.stringify(room)
  return {layout,commit(){
    try{
      if(!verify()||localStorage.getItem(hallKey)!==raw)return false
      localStorage.setItem(hallKey,saved)
      if(localStorage.getItem(hallKey)!==saved)return false
      rememberRoom(saved)
      return true
    }catch{return false}
  }}
}

// Change the service without replacing furniture, seat IDs, notes or guests.
// Prepare the new models before committing a still-current room revision.
export function prepareService(id,options,all){
  const raw=localStorage.getItem(hallKey)
  const snapshot=currentRoom(raw)
  const layout=decode(snapshot)
  const target=layout?.find(p=>p.id===id&&p.category==='table')
  if(!target||!validRev(snapshot.rev+1))return null
  const originals=new Map(snapshot.objects.map(p=>[p.id,p]))
  const setting=settingFor(target.dining?options:{flowers:options.flowers})
  for(const t of layout){
    if(t.category!=='table')continue
    const piece=originals.get(t.id)
    // Changing any attribute ends recognition of the old implicit kit.
    // Preserve its linen and seating on every table in that case.
    if(t.isStudioDefault){
      Object.assign(piece,{clothed:true,clothStyle:'white'})
      for(const chair of t.seats)originals.get(chair.id).chairStyle='chiavari'
    }
    if(t.id===id||(all&&t.dining&&target.dining))piece.tableSetting=setting
  }
  snapshot.rev++
  snapshot.when=new Date().toISOString()
  const next=decode(snapshot)
  if(!next)return null
  return {layout:next,commit(){
    if(localStorage.getItem(hallKey)!==raw)return false
    const saved=JSON.stringify(snapshot)
    localStorage.setItem(hallKey,saved)
    rememberRoom(saved)
    return true
  }}
}

// Rigid movement can change only x, z and yaw. Derive all IDs, group membership,
// sizes and service from storage. Move by identity rather than array stride.
// This preserves unrelated objects even if a set contains multiple tables.
function movePieces(snapshot,current,next){
  const pieces=new Map(snapshot.objects.map(p=>[p.id,p]))
  const targets=new Map(next.map(p=>[p.id,p]))
  const moved=[]
  for(const [index,old] of current.entries()){
    const target=targets.get(old.id)
    if(!target || ![target.x,target.z,target.angle].every(Number.isFinite))return null
    if(target.x===old.x && target.z===old.z && target.angle===old.angle)continue
    const turn=target.angle-old.angle
    const c=Math.cos(turn),s=Math.sin(turn)
    for(const seat of old.seats){
      const p=pieces.get(seat.id)
      const dx=p.positionX-old.x,dz=p.positionZ-old.z
      p.positionX=target.x+dx*c+dz*s
      p.positionZ=target.z-dx*s+dz*c
      p.rotationY+=turn
    }
    const p=pieces.get(old.id)
    p.positionX=target.x
    p.positionZ=target.z
    p.rotationY=target.angle
    moved.push(index)
  }
  return moved
}

// Work on a private copy, shared by ordinary edits and a restored layout.
// Discard the copy on failure, including if a shared group changed seats.
export function applyMoves(snapshot,next){
  const current=decode(snapshot)
  if(!current || !Array.isArray(next) || current.length!==next.length)return null
  const moved=movePieces(snapshot,current,next)
  if(!moved?.length)return moved
  const after=decode(snapshot)
  if(!after || after.length!==current.length)return null
  for(const [i,p] of after.entries()){
    const old=current[i]
    if(p.id!==old.id || p.seats.length!==old.seats.length ||
       p.seats.some((s,j)=>s.id!==old.seats[j].id))return null
  }
  if(moved.some(i=>obstruction(after,i,after[i]))||lostDeckLoad(current,after,moved))return null
  // The table can move out from under an otherwise stationary laptop.
  if(after.some((item,i)=>{
    const raised=item.slug==='lectern'&&item.y>0,kind=raised?'stage':'table'
    return (raised||portable.has(item.slug))&&current.some(t=>supported(current[i],t,kind))&&
      !after.some(t=>supported(item,t,kind))
  }))return null
  return moved
}

export function saveHall(next){
  try{
    const before=localStorage.getItem(hallKey)
    const snapshot=currentRoom(before)
    const moved=applyMoves(snapshot,next)
    if(!moved)return false
    if(!moved.length&&!entranceMoves)return true
    snapshot.rev++
    if(!validRev(snapshot.rev))return false
    snapshot.when=new Date().toISOString()
    const raw=JSON.stringify(snapshot)
    if(localStorage.getItem(hallKey)!==before)return false
    localStorage.setItem(hallKey,raw)
    rememberRoom(raw)
    return true
  }catch{return false}
}
