import {sections,surveyInput} from './roomGeometry.js'
import {loadMap} from './finish.js'

const create=typeof Worker==='function'&&typeof window!=='undefined'
 ?()=>new Worker(new URL('./roomBuildWorker.js',import.meta.url),{type:'module',name:'Trades Hall geometry'})
 :null

// One worker limits peak scratch memory. A demand load always outranks
// speculative work, even when prefetch() was called earlier in the same turn.
// The worker never owns a WebGL resource or the user's event state.
export function roomLoader({start=create,idle=6000,timeout=45000,previewLimit=2}={}){
 const jobs=new Map()
 const profile=typeof location!=='undefined'&&new URLSearchParams(location.search).has('profile')
 let worker=null,dead=!start,active=null,next=0,watch,retire,queued=false
 function close(){
   clearTimeout(watch);clearTimeout(retire)
   worker?.terminate()
   worker=null;active=null
 }
 function fail(){
    // A blocked worker or transfer error must not strand an acquire(). No
    // partial sections are published before the completion barrier.
    dead=true;close()
    for(const j of jobs.values())j.resolve(null)
    jobs.clear()
    if(profile)console.warn('Geometry worker unavailable. Continuing locally.')
 }
 function schedule(){
   if(queued||dead)return
   queued=true;queueMicrotask(pump)
 }
 function warm(part){
    // Prime only requested room maps, overlapping image IO with the worker.
    // Cabinet.attach remains responsible for propagation on a failed load.
    for(const {name} of part.meshes)if(name)loadMap(name).catch(()=>{})
 }
 function receive(msg){
    const j=active
    if(!j||msg.ticket!==j.ticket)return
    if(!msg.complete){
       const part=msg.value
       if(!part||part.kind!==j.keys[j.parts.size]||!Array.isArray(part.meshes))return fail()
       j.parts.set(part.kind,part)
       if(j.claimed)warm(part)
       return
    }
    if(j.keys.length!==j.parts.size)return fail()
    clearTimeout(watch)
    if(profile)console.info('Room geometry | '+j.room.id+' | worker '+msg.milliseconds.toFixed(1)+' ms | '+msg.bytes+' bytes transferred')
    j.complete=true;active=null
    if(j.claimed)jobs.delete(j.room.id)
    j.resolve(j.parts);schedule()
 }
 function pump(){
    queued=false
    if(dead||active)return
    const candidates=[...jobs.values()].filter(j=>!j.complete)
    const job=candidates.find(j=>j.claimed)??candidates[0]
    clearTimeout(retire)
    if(!job){
       // Relinquish the worker's temporary arrays, module cache and all
       // abandoned prefetch results when the current group is finished.
       retire=setTimeout(()=>{close();jobs.clear()},idle)
       return
    }
    active=job
    try{
      if(!worker){
         const source=worker=start()
         source.onmessage=e=>{if(worker===source)receive(e.data)}
         source.onerror=e=>{if(worker===source){e.preventDefault();fail()}}
         source.onmessageerror=()=>{if(worker===source)fail()}
      }
      watch=setTimeout(fail,timeout)
      worker.postMessage({ticket:job.ticket,room:job.room})
    }catch{fail()}
 }
 function request(d,claim){
    if(dead)return null
    let j=jobs.get(d.id)
    if(!j){
       if(!claim&&[...jobs.values()].filter(t=>!t.claimed).length>=previewLimit)return null
       let resolve
       const ready=new Promise(done=>{resolve=done})
       j={ticket:++next,ready,resolve,room:surveyInput(d),claimed:false,complete:false,keys:sections(d.id),parts:new Map()}
       jobs.set(d.id,j)
    }
    if(claim&&!j.claimed){
       j.claimed=true
       for(const part of j.parts.values())warm(part)
       if(j.complete)jobs.delete(d.id)
    }
    schedule()
    return j.ready
 }
 return {
    prefetch(d){if(!d.ready&&!d.pending)request(d,false)},
    acquire:d=>request(d,true),
    drop(d){
       const j=jobs.get(d.id)
       if(!j||j.claimed)return
       jobs.delete(d.id);j.resolve(null)
       if(active===j)close()
       schedule()
    }
 }
}
