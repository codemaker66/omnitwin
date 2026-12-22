import {hallKey,decode} from './plan-link.js'

// The desk's groupId assigns a chair to its dining table. Editor groups
// instead link only the top-level pieces returned by decode. No guest,
// service, seat or position data belongs in this separate room record.
const key=hallKey+'/piece-groups'
const validId=id=>typeof id==='string'&&id.length>0&&id.length<=120
function validRows(rows,seen=new Set()){
  if(!Array.isArray(rows))return false
  for(const row of rows){
    if(!Array.isArray(row)||row.length<2)return false
    for(const id of row){
      if(!validId(id)||seen.has(id))return false
      seen.add(id)
    }
  }
  return true
}

function readRecord(raw){
  if(raw===null)return {current:[],prior:[]}
  const record=JSON.parse(raw),seen=new Set()
  if(record?.version!==1||!validRows(record.current,seen)||!validRows(record.prior,seen))return null
  return record
}

// A change of 2D selection updates selected and when, not the plan itself.
function stamp(room){
  return JSON.stringify([room.rev,room.objects,room.groups])
}
const sorted=indices=>[...new Set(indices)].sort((a,b)=>a-b)

export function pieceGroups(){
  let ids=[],index=new Map(),linked=false,identity,rows=[],membership=new Map()
  let baseline,roomStamp,prior=[],writable=false

  function install(groups){
    rows=groups
    membership=new Map()
    for(const row of rows){
      const members=row.map(id=>index.get(id))
      for(const i of members)membership.set(i,members)
    }
  }

  function load(layout,live){
    const previous=identity
    ids=Array.isArray(layout)?layout.map(p=>p?.id):[]
    linked=!!live
    index=new Map(ids.map((id,i)=>[id,i]))
    identity=JSON.stringify([linked,ids.slice().sort()])
    writable=false
    prior=[]
    if(!ids.every(validId)||ids.length!==index.size){
      install([])
      return false
    }
    if(!linked){
      // A temporary example stays editable without even reading storage.
      install(previous===identity?rows:[])
      writable=true
      return true
    }
    install([])
    try{
      const room=JSON.parse(localStorage.getItem(hallKey))
      const parents=decode(room)
      if(!parents||parents.length!==ids.length||parents.some(p=>!index.has(p.id)))return false
      roomStamp=stamp(room)
      baseline=localStorage.getItem(key)
      const record=readRecord(baseline)
      if(!record)return false
      // Keep one other layout for Restore previous layout. A 2D edit may
      // remove a piece, so retain only surviving groups of at least two.
      const batches=[record.current,record.prior]
      prior=batches.find(batch=>batch.length&&batch.every(row=>row.every(id=>!index.has(id))))??[]
      install(batches.flat().map(row=>row.filter(id=>index.has(id))).filter(row=>row.length>1))
      writable=true
      return true
    }catch{return false}
  }

  function save(next){
    if(!writable)return false
    if(linked){
      try{
        const raw=localStorage.getItem(hallKey)
        if(stamp(JSON.parse(raw))!==roomStamp||localStorage.getItem(key)!==baseline)return false
        const value=JSON.stringify({version:1,current:next,prior})
        if(localStorage.getItem(hallKey)!==raw||localStorage.getItem(key)!==baseline)return false
        localStorage.setItem(key,value)
        if(localStorage.getItem(key)!==value)return false
        baseline=value
      }catch{return false}
    }
    install(next)
    return true
  }

  const valid=i=>Number.isInteger(i)&&i>=0&&i<ids.length
  function expand(indices){
    const result=new Set()
    for(const i of indices){
      if(!valid(i)||result.has(i))continue
      for(const member of membership.get(i)??[i])result.add(member)
    }
    return sorted(result)
  }

  function grouped(indices){
    const row=membership.get(indices[0])
    return !!row&&new Set(indices).size===row.length&&indices.every(i=>membership.get(i)===row)
  }

  function change(indices,join){
    if(!Array.isArray(indices)||!indices.every(valid)||typeof join!=='boolean')return false
    const selected=expand(indices)
    if(selected.length<2||join&&grouped(selected))return false
    const picked=new Set(selected.map(i=>ids[i]))
    const next=rows.filter(row=>!picked.has(row[0]))
    if(join)next.push([...picked])
    else if(next.length===rows.length)return false
    return save(next)
  }

  function snapshot(){
    return {identity,groups:rows.map(row=>row.slice())}
  }

  function restore(state){
    if(!state||state.identity!==identity||!validRows(state.groups)||
       state.groups.some(row=>row.some(id=>!index.has(id))))return false
    return save(state.groups.map(row=>row.slice()))
  }

  return {load,expand,grouped,change,snapshot,restore}
}
