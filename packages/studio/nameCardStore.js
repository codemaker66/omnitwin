// Device-only cards. A physical chair edit can also change capacity and
// seated ordinals in a matching guest list. Never copy card text into it.
import {roundOptions,reflowChairs} from './chairLayout.js'
import {resizeList} from './chairList.js'
export const HALL_PLAN = '46182ec0-35de-4218-a8dd-000000000100'
const ns = 'vv:hall-review:06:2:'
const plans = new Set(Array.from({length:6}, (_,i) => HALL_PLAN.slice(0,-1) + i))
export const cardStorageKey = plan => ns + 'cards/' + plan
const changed = 'The plan, list or cards changed. Reopen the table.'
const unavailable = 'Check that this browser allows device storage.'
const unreadable = 'Saved cards could not be read. Nothing was replaced.'
const limit = 'Use one line of up to 80 characters per card.'
const day = 86400000
const id = value => typeof value === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value)
const integer = (n, min, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(n) && n >= min && n <= max
const fits = (value,max) => typeof value === 'string' && value.length <= max
const line = (value,max) => fits(value,max) && !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(value)
const validName = value => line(value,80)
export const tableNameLimit = 60
const validTableName = name => line(name,tableNameLimit) && name === name.trim()
const invalidTable = 'Use a single line of up to '+tableNameLimit+' characters for each table name.'
const keys = (obj, allowed) => obj && Object.keys(obj).every(k => allowed.includes(k))
export const emptyNeeds = () => ({wheelchair:false,diet:'',halal:false,allergy:false,allergens:''})
export const hasNeeds = n => Boolean(n.wheelchair || n.diet || n.halal || n.allergy)
const fields = Object.keys(emptyNeeds())
const validNeeds = n => n && typeof n==='object' && !Array.isArray(n) &&
  keys(n,fields) && fields.every(k=>Object.hasOwn(n,k)) &&
  typeof n.wheelchair==='boolean' && typeof n.halal==='boolean' && typeof n.allergy==='boolean' &&
  ['','vegetarian','vegan'].includes(n.diet) && line(n.allergens,120) && (n.allergy || !n.allergens)
const invalidNeeds = 'Check the seat details. Use one line of up to 120 characters for food allergies.'
const iso = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value.slice(0,10)
const parse = raw => { try { return JSON.parse(raw) } catch { return null } }
function blank(tables) {
  if (!Array.isArray(tables) || tables.length > 80) return []
  return Array.from(tables, t => integer(t?.seats,0,24) ? Array(t.seats).fill('') : [])
}
function failure(tables,error) {
  return {groups:blank(tables), suggestions:blank(tables), token:'', error}
}

// Mirrors packages/types/src/asset-catalogue.ts and isDiningTableItem in
// the pinned private preview. Reject incomplete and stale room snapshots.
const dining = new Set([
  'a1ef4d89-7786-5878-bee1-87b3fac28200', // round-table-6ft
  'c0d0b2df-23de-5265-81f3-2c06af79697d', // trestle-6ft
  '7b423ca2-9714-5cb2-919c-e938a5c39933', // trestle-4ft
  'b55671ff-925d-573f-bf11-359e15736557', // trestle-4ft-black
  '166ead7c-6eba-5462-8380-519e9ba8e4bd', // trestle-4ft-white
  '0275b4b9-1dc9-5af1-bd28-387d314abdf2', // trestle-6ft-black
  'b5ff8bd6-2cf9-574e-8102-256b7442313f', // trestle-6ft-white
  'dd53b7d4-7683-5e30-939f-d7190201e19f', // trestle-6ft-wooden
  '4a84c25a-a205-59d3-a821-869c99b51430', // round-table-6ft-black
  'aec69e97-d577-5931-ba13-8258dbdd9050', // round-table-6ft-white
  'e7336170-233c-518e-9af2-8fa3807c0e8a', // round-cafe-table-white
  'a14d8f4d-24fd-51df-b89b-68dcab56bf0e', // square-cafe-table-white
])
const chairs = new Set([
  '4dfcae64-b6e3-54f8-817f-af041edab935', // banquet-chair
  '7f1fb7a2-5210-57b1-9108-11255c059520', // burgess-turini-18-3
  'ff127eed-4a88-5274-becb-3c5e65e1810b', // checked-banquet-chair
  'ea8b110e-b4a6-5185-8ee3-932d77508721', // chiavari-chair
  '45bd06d4-44b4-5e8e-8df7-5ddd513feb9e', // gallery-chair-red-gold
  '34780845-a465-5abb-ab8f-953ff90bc9c1', // pink-chair
  '67974103-36a8-59df-8102-13fdee55d97e', // highchair-white
  'f642b94e-8f3a-5fbd-bb15-8e071113f5de', // highchair-green
  'f4bf707a-c565-5f52-9afb-2340b1ffbaa9', // highchair-blue
  '1ca08680-3741-5119-9db9-b7aa1c554e2e', // highchair-wooden
])

// 2D guest seats follow changeoverSets' clockwise ordering. 3D chairs
// follow their original placement order, including after a rotation.
// Cards always belong to a (table UUID, chair UUID) pair.
function resolveSeats(room,tables) {
  if (!integer(room?.rev,1) || !Array.isArray(room.objects) ||
      !Array.isArray(tables) || !integer(tables.length,1,80)) return null
  const seen = new Set(), byGroup = new Map(), rows = []
  for (const piece of room.objects) {
    if (!id(piece?.id) || seen.has(piece.id) || !id(piece.assetDefinitionId) ||
        ![piece.positionX,piece.positionZ,piece.rotationY].every(Number.isFinite)) return null
    seen.add(piece.id)
    if (!dining.has(piece.assetDefinitionId)) continue
    const row = {piece, seats:[]}
    rows.push(row)
    if (!piece.groupId) continue
    if (!byGroup.has(piece.groupId)) byGroup.set(piece.groupId,[])
    byGroup.get(piece.groupId).push(row)
  }
  for (const seat of room.objects) {
    if (!chairs.has(seat.assetDefinitionId)) continue
    let nearest, distance = Infinity
    for (const row of byGroup.get(seat.groupId) ?? []) {
      const d = Math.hypot(row.piece.positionX - seat.positionX,row.piece.positionZ - seat.positionZ)
      if (d < distance) { distance = d; nearest = row }
    }
    nearest?.seats.push(seat)
  }
  if (rows.length !== tables.length) return null
  const layout = []
  for (const [i,{piece,seats}] of rows.entries()) {
    const table = tables[i]
    if (table?.id !== piece.id || table.number !== i+1 || table.seats !== seats.length ||
        seats.length > 24) return null
    const seatIds = table.seatIds === undefined ? seats.map(s => s.id) : table.seatIds
    if (!Array.isArray(seatIds) || seatIds.length !== seats.length ||
        !seats.every(s => seatIds.includes(s.id))) return null
    const origin = (seats.length % 2 ? 1 : 2) * Math.PI / Math.max(1,seats.length)
    const clock = s => (Math.atan2(s.positionX-piece.positionX,piece.positionZ-s.positionZ) +
      origin + 2*Math.PI - 1e-8) % (2*Math.PI)
    const order = seats.sort((a,b) => clock(a)-clock(b)).map(s => seatIds.indexOf(s.id))
    // A background tab may still show different chair positions after a
    // rotation. Never attach a draft to a seat based on stale screen order.
    if (table.start!==undefined && order.length) {
      const first = seats[0]
      const angle = Math.atan2(first.positionX-piece.positionX,piece.positionZ-first.positionZ)
      if (!Number.isFinite(table.start) || Math.cos(angle-table.start)<1-1e-8 ||
          order.some((j,k)=>j!==(table.order?.[k]??k))) return null
    }
    layout.push({id:piece.id,seatIds,order})
  }
  return layout
}

// Same retention boundary as guest-list/model.ts. Dated events expire at
// 00:00 UTC on day 30. Undated cards expire 90 days after their own edit.
function expiry(date,stamp) {
  if (!iso(stamp)) return NaN
  if (date === null) return Date.parse(stamp) + 90*day
  if (typeof date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(date)) return NaN
  const midnight = date+'T00:00:00Z'
  return iso(midnight) ? Date.parse(midnight) + 30*day : NaN
}

// Accept only the local kit's v1 shape. One ambiguous seat makes the
// import unavailable. It never prevents the planner writing custom cards.
function readList(plan,record,layout,now) {
  const v = record?.value
  if (!keys(record,['value','storedAt']) || !iso(record.storedAt) || !v ||
      !keys(v,['version','planId','title','eventDate','sortBy','guests','tables','paperVersion',
               'changedSincePrint','printedAt','updatedAt','revision']) ||
      v.version !== 1 || v.planId !== plan || !fits(v.title,120) ||
      !['last-word','first-word'].includes(v.sortBy) || !integer(v.paperVersion,0) ||
      typeof v.changedSincePrint !== 'boolean' || !(v.printedAt === null || iso(v.printedAt)) ||
      !(v.revision === undefined || integer(v.revision,0)) || !(now < expiry(v.eventDate,v.updatedAt)) ||
      !Array.isArray(v.guests) || v.guests.length > 600 ||
      !Array.isArray(v.tables) || v.tables.length !== layout.length) return null
  const byTable = new Map(), seen = new Set()
  const names = layout.map(t => t.seatIds.map(() => ''))
  for (const t of v.tables) {
    if (!id(t?.id) || byTable.has(t.id) || !integer(t.number,1,layout.length) ||
        !keys(t,['id','number','name','seats']) || !fits(t.name,60) ||
        seen.has(t.number) || t.seats !== names[t.number-1].length || t.seats === 0) return null
    byTable.set(t.id,t.number-1)
    seen.add(t.number)
  }
  for (const g of v.guests) {
    if (!id(g?.id) || seen.has(g.id) || !keys(g,['id','name','party','tableId','seat']) ||
        !fits(g.party,60) || !validName(g.name) || !g.name.trim()) return null
    seen.add(g.id)
    if (g.tableId === null && g.seat === null) continue
    const i = byTable.get(g.tableId)
    if (i === undefined) return null
    if (g.seat === null) continue
    if (!integer(g.seat,1,names[i].length)) return null
    const seat = layout[i].order[g.seat-1]
    if (names[i][seat]) return null
    names[i][seat] = g.name.trim()
  }
  return {names,date:v.eventDate}
}

// A per-context change fingerprint, not an authentication credential.
// Never return the serialized record or keep it in an in-memory cache.
const seed = Math.random() * 0x100000000 >>> 0
function fingerprint(value) {
  const input = JSON.stringify(value)
  let a = seed ^ 0x811c9dc5, b = seed ^ 0x9e3779b9
  for (let i=0; i<input.length; i++) {
    const c = input.charCodeAt(i)
    a = Math.imul(a ^ c, 16777619)
    b = Math.imul(b ^ c, 0x5bd1e995)
    b ^= b >>> 13
  }
  return (a>>>0).toString(36)+'-'+(b>>>0).toString(36)
}

function snapshot(plan,tables) {
  if (!plans.has(plan)) return failure(tables,changed)
  const storage = globalThis.localStorage, key = cardStorageKey(plan), now = Date.now()
  const rawRoom = storage.getItem(ns+'room/'+plan)
  const room = parse(rawRoom)
  const layout = resolveSeats(room,tables)
  if (!layout) return failure(tables,'The room layout changed. Reload the plan before editing cards.')
  const rawList = storage.getItem(ns+'list/'+plan)
  const list = readList(plan,parse(rawList),layout,now)
  let raw = storage.getItem(key), date = null, revision = 0
  const cards = new Map(), labels = new Map()
  if (raw !== null) {
    const row = parse(raw)
    if (![1,2].includes(row?.version) || row.planId !== plan || !integer(row.revision,1) ||
        !Number.isFinite(expiry(row.eventDate,row.updatedAt)) ||
        !Array.isArray(row.entries) || row.entries.length > 80*24) return failure(tables,unreadable)
    if (now >= expiry(row.eventDate,row.updatedAt)) {
      if (storage.getItem(key) !== raw) return failure(tables,changed)
      storage.removeItem(key)
      raw = null
    } else {
      date = row.eventDate
      revision = row.revision
      // Optional for both existing versions. Like the seat records, custom
      // labels follow the placed table, never an ordinal or a guest list row.
      if (Object.hasOwn(row,'tableNames')) {
        if (!Array.isArray(row.tableNames) || row.tableNames.length > 80) return failure(tables,unreadable)
        for (const pair of row.tableNames) {
          if (!id(pair?.tableId) || labels.has(pair.tableId) || !validTableName(pair.name) ||
              !pair.name || !keys(pair,['tableId','name'])) return failure(tables,unreadable)
          labels.set(pair.tableId,pair.name)
        }
      }
      let withDetails = false
      for (const e of row.entries) {
        if (!id(e?.tableId) || !id(e.seatId) || cards.has(e.seatId) ||
            !validName(e.name) || !keys(e,['tableId','seatId','name','needs'])) return failure(tables,unreadable)
        if (Object.hasOwn(e,'needs')) {
          if (row.version!==2 || !validNeeds(e.needs) || !hasNeeds(e.needs)) return failure(tables,unreadable)
          withDetails = true
        } else if (!e.name.trim()) return failure(tables,unreadable)
        cards.set(e.seatId,e)
      }
      if (row.version===2 && !withDetails) return failure(tables,unreadable)
    }
  }
  const places = layout.map(t => t.seatIds.map(seat => {
    const card = cards.get(seat)
    return card?.tableId === t.id ? card : null
  }))
  const groups = places.map(row=>row.map(card=>card?.name ?? ''))
  const needs = places.map(row=>row.map(card=>card?.needs ?? emptyNeeds()))
  const token = fingerprint([plan,room.rev,room.objects,room.groups,layout,raw,rawList,!!list])
  const tableNames = layout.map(t=>labels.get(t.id) ?? '')
  return {groups, needs, tableNames, suggestions:list?.names ?? blank(tables), token, error:null, layout,
          date:list?.date ?? date, revision,room,rawRoom,rawList,list,rawCards:raw}
}
// Only the editor gets the planner notes. Room labels and card previews use names alone.
export function readCardDraft(plan,tables) {
  try {
    const {groups,needs,tableNames,suggestions,token,error,layout,room} = snapshot(plan,tables)
    if(!error)return {groups,needs,tableNames,suggestions,token,error,
      chairIds:layout.map(t=>t.seatIds.slice()),rounds:plan===HALL_PLAN?roundOptions(room,layout):[]}
    return {groups,needs:groups.map(row=>row.map(emptyNeeds)),suggestions,token,error}
  } catch {
    const result=failure(tables,unavailable)
    return {...result,needs:result.groups.map(row=>row.map(emptyNeeds))}
  }
}
export function readNames(plan,tables) {
  try {
    const {groups,tableNames,suggestions,token,error} = snapshot(plan,tables)
    return {groups,tableNames,suggestions,token,error}
  } catch { return failure(tables,unavailable) }
}

// Validate the same proposed ID sequence at preview and inside the write lock.
// Only the private Grand Hall has the surveyed placement rules used here.
function chairProposal(plan,state,edit){
  if(plan!==HALL_PLAN || (edit.canResize&&!edit.canResize()))
    throw Error('Finish the current room or guest-list edit before changing chairs.')
  const next=reflowChairs(state.room,state.layout,edit.ids)
  const layout=resolveSeats(next.room,next.tables)
  if(!layout)throw Error(changed)
  const rawList=resizeList(state.rawList,state.list,state.layout,layout,Date.now())
  return {...next,layout,rawList}
}
export function tryChairs(plan,tables,token,edit){
  try{
    const state=snapshot(plan,tables)
    if(state.error||token!==state.token)return {error:state.error||changed}
    const {tables:next,placed}=chairProposal(plan,state,edit)
    return {tables:next,placed}
  }catch(e){return {error:e.name==='Error'?e.message:unavailable}}
}

// localStorage has no cross-key transaction. Check all baselines, then write
// synchronously under both editor locks. Restore only our own writes on error.
function commitChairs(plan,state,next,raw){
  const storage=globalThis.localStorage, written=[]
  const changes=[
    [ns+'room/'+plan,state.rawRoom,JSON.stringify(next.room)],
    [ns+'list/'+plan,state.rawList,next.rawList],
    [cardStorageKey(plan),state.rawCards,raw]
  ]
  if(changes.some(([key,prior])=>storage.getItem(key)!==prior))throw Error(changed)
  try{
    for(const change of changes){
      const [key,prior,value]=change
      if(prior===value)continue
      if(storage.getItem(key)!==prior)throw Error(changed)
      storage.setItem(key,value)
      written.push(change)
    }
    if(changes.some(([key,,value])=>storage.getItem(key)!==value))throw Error(changed)
    const result=readNames(plan,next.tables)
    if(result.error)throw Error(result.error)
    return result
  }catch(e){
    for(const [key,prior,value] of written.reverse()){
      if(storage.getItem(key)!==value)continue
      if(prior===null)storage.removeItem(key)
      else storage.setItem(key,prior)
    }
    throw e
  }
}

export async function saveNames(plan,tables,groups,token,needs,tableNames,edit) {
  if (!plans.has(plan) || !token) return failure(tables,changed)
  function write() {
    const state = snapshot(plan,tables)
    if (state.error) return state
    if (token !== state.token || !Array.isArray(groups) ||
        groups.length !== state.layout.length) return failure(tables,changed)
    // Old callers may only write a names-only plan. Never discard notes silently.
    if (needs===undefined ? state.needs.some(row=>row.some(hasNeeds)) :
        !Array.isArray(needs) || needs.length!==groups.length) return failure(tables,changed)
    const names = tableNames===undefined ? state.tableNames : tableNames
    if (!Array.isArray(names) || names.length!==state.layout.length) return failure(tables,invalidTable)
    const next=edit?chairProposal(plan,state,edit):null
    const entries = [], labels = []
    let version = 1
    for (const [i,t] of (next??state).layout.entries()) {
      const old=state.layout[i].seatIds
      if(next&&old.some((id,j)=>!t.seatIds.includes(id)&&
          (state.groups[i][j]||hasNeeds(state.needs[i][j]))&&!edit.confirmed?.includes(id)))
        return failure(tables,'Confirm removal of the occupied chair first.')
      if (!validTableName(names[i])) return failure(tables,invalidTable)
      if (names[i]) labels.push({tableId:t.id,name:names[i]})
      const row = groups[i]
      if (!Array.isArray(row) || row.length !== t.seatIds.length) return failure(tables,changed)
      const notes = needs===undefined ? state.needs[i] : needs[i]
      if (!Array.isArray(notes) || notes.length !== row.length) return failure(tables,invalidNeeds)
      for (const [j,seatId] of t.seatIds.entries()) {
        const name = typeof row[j] === 'string' ? row[j].trim() : null
        if (!validName(name)) return failure(tables,limit)
        const n = notes[j]
        if (!validNeeds(n)) return failure(tables,invalidNeeds)
        if (hasNeeds(n)) {
          version = 2
          const {wheelchair,diet,halal,allergy,allergens}=n
          entries.push({tableId:t.id,seatId,name,needs:{wheelchair,diet,halal,allergy,allergens:allergens.trim()}})
        } else if (name) entries.push({tableId:t.id,seatId,name})
      }
    }
    const raw = JSON.stringify({version, planId:plan, revision:state.revision+1,
      eventDate:state.date, updatedAt:new Date().toISOString(), entries,
      ...(labels.length ? {tableNames:labels} : {})})
    const storage = globalThis.localStorage, key = cardStorageKey(plan)
    if (readNames(plan,tables).token !== token) return failure(tables,changed)
    if(next)return commitChairs(plan,state,next,raw)
    storage.setItem(key,raw)
    if (storage.getItem(key) !== raw) return failure(tables,changed)
    return readNames(plan,tables)
  }
  try {
    // The 2D bundle and the 3D module share one same-origin lock. Older
    // browsers retain the immediate compare-before-write and readback.
    const locks = globalThis.navigator?.locks
    if(!locks?.request)return write()
    const commit=()=>locks.request(cardStorageKey(plan),write)
    return edit?await locks.request('venviewer-guest-lists',{signal:AbortSignal.timeout(2000)},commit):await commit()
  } catch(e) { return failure(tables,e.name==='Error'?e.message:unavailable) }
}
