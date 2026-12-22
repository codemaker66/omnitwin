import {skyKey} from './weather.js'
import {sunAt} from './sun.js'

// Keep the live dimmers independent from saved stages. Moving a slider must
// never rewrite a stage edited in another window, or a stage being previewed.
const stagesKey='vv:trades-hall:10:cues'
const workingKey=stagesKey+':working'
const level=n=>Number.isFinite(n)&&n>=0&&n<=1
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const cleanName=name=>{
 const s=typeof name==='string'?name.trim():''
 return s.length<=80&&!/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(s)?s:''
}
function newKey(){
 const bytes=crypto.getRandomValues(new Uint8Array(16))
 return 'stage-'+Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('')
}

// Strict channel counts prevent a damaged or incompatible snapshot from
// partially applying to a different set of rooms. The viewer owns the arrays.
function channels(values){
 return Object.fromEntries(Object.entries(values).map(([id,row])=>[id,row.length]))
}
function copyLevels(shape,source,positive=false){
 const ids=Object.keys(shape)
 if(!record(source)||Object.keys(source).length!==ids.length)throw Error('Rooms changed')
 return Object.freeze(Object.fromEntries(ids.map(id=>{
   const values=source[id]
   if(!Object.hasOwn(source,id)||!(Array.isArray(values)||ArrayBuffer.isView(values))||
      values.length!==shape[id])throw Error('Channels changed')
   const row=Array.from(values)
   if(!row.every(n=>level(n)&&(!positive||n>0)))throw Error('Invalid setting')
   return [id,Object.freeze(row)]
 })))
}
function apply(target,settings){
 for(const id of Object.keys(target)){
   settings[id].forEach((n,i)=>{target[id][i]=n})
 }
}
function equal(live,settings){
 return Object.keys(settings).every(id=>live[id].length===settings[id].length&&
   settings[id].every((n,i)=>n===live[id][i]))
}

// A damaged entry stays intact for recovery. Check the last observed string
// before writing, then confirm the browser stored the proposed value.
function channel(storage,key,notice){
 const label=key===stagesKey?'lighting stages':'working light levels'
 let raw=null,blocked=false,temporary=!storage
 return {
   get temporary(){return temporary},
   read(parse){
     if(temporary)return
     try{raw=storage.getItem(key)}catch{temporary=true;return}
     if(raw===null)return
     try{
       const data=JSON.parse(raw)
       if(data?.version!==1)throw Error('Unrecognised format')
       parse(data)
     }catch{
       blocked=true
       notice('Could not open the saved '+label+'. The original data has been kept.')
     }
   },
   write(data){
     if(temporary){
       notice('Storage is unavailable. These '+label+' last until this page closes.')
       return true
     }
     if(blocked){
       notice('Cannot replace unreadable '+label+'. The original data has been kept.')
       return false
     }
     const changed=()=>{
       notice('The '+label+' changed in another window. Reload before saving again.')
       return false
     }
     try{
       const next=JSON.stringify({version:1,...data})
       if(storage.getItem(key)!==raw)return changed()
       if(next!==raw){
         storage.setItem(key,next)
         if(storage.getItem(key)!==next)return changed()
         raw=next
       }
       return true
     }catch{
       notice('This browser could not save the '+label+'. Check available storage.')
       return false
     }
   }
 }
}

export function cueBook({storage,lights,openings,notice=()=>{}}){
 const stages=channel(storage,stagesKey,notice),working=channel(storage,workingKey,notice)
 const lampCount=channels(lights),coverCount=channels(openings)
 let rows=[]
 // A dark fixture recalls its most recent positive dimmer on the next click.
 const last=(id,i)=>previous?.[id]?.[i]??1
 const positives=()=>copyLevels(lampCount,Object.fromEntries(Object.entries(lights).map(([id,row])=>
   [id,Array.from(row,(n,i)=>n>0?n:last(id,i))])),true)
 let previous
 previous=positives()
 working.read(data=>{
   const live=copyLevels(lampCount,data.lights)
   const restore=copyLevels(lampCount,data.last,true)
   apply(lights,live)
   previous=restore
 })

 function snapshot(key,name,at,id,values,shades,restore){
   if(!/^stage-[0-9a-f]{32}$/.test(key)||!name||typeof id!=='string'||
      !Object.hasOwn(lights,id)||!Object.hasOwn(openings,id))throw Error('Invalid stage')
   const {date,minutes,fold,utcMs}=sunAt(at.date,at.minutes,at.fold)
   const stage=Object.freeze({key,name,date,minutes,fold,id,sky:skyKey(at.sky),
     lights:copyLevels(lampCount,values),openings:copyLevels(coverCount,shades)})
   return {stage,utcMs,last:copyLevels(lampCount,restore,true)}
 }
 stages.read(data=>{
   const keys=new Set()
   if(!Array.isArray(data.stages))throw Error('Invalid list')
   rows=data.stages.map(s=>{
     if(typeof s.key!=='string'||keys.has(s.key)||s.name!==cleanName(s.name)||
        (s.fold!==0&&s.fold!==1))throw Error('Invalid saved stage')
     keys.add(s.key)
     const row=snapshot(s.key,s.name,s,s.id,s.lights,s.openings,s.last)
     if(row.stage.fold!==s.fold)throw Error('Clock rules changed')
     return row
   })
 })
 function commit(next){
   if(!stages.write({stages:next.map(({stage,last})=>({...stage,last}))}))return false
   rows=next
   return true
 }
 const locate=key=>rows.findIndex(r=>r.stage.key===key)
 const find=key=>rows[locate(key)]?.stage??null
 function store(index,name,at,id){
   const label=cleanName(name)
   if(!label){notice('Enter a stage name of up to 80 characters.');return null}
   let row
   try{
     const key=rows[index]?.stage.key??newKey()
     row=snapshot(key,label,at,id,lights,openings,positives())
   }catch(e){
     notice(e instanceof RangeError?e.message:'Check the room and lighting settings before saving.')
     return null
   }
   const next=rows.slice()
   next[index]=row
   if(!commit(next))return null
   previous=row.last
   return row.stage
 }
 return {
   get temporary(){return stages.temporary},
   list:()=>rows.slice().sort((a,b)=>a.utcMs-b.utcMs).map(r=>r.stage),
   find,last,
   save:(name,at,id)=>store(rows.length,name,at,id),
   update(key,name,at,id){
     const i=locate(key)
     if(i<0){notice('That stage is no longer available.');return null}
     return store(i,name,at,id)
   },
   remove(key){
     const i=locate(key)
     if(i<0)return false
     return commit(rows.filter((_,j)=>j!==i))
   },
   load(key){
     const row=rows[locate(key)]
     if(!row)return null
     apply(lights,row.stage.lights)
     apply(openings,row.stage.openings)
     previous=row.last
     return row.stage
   },
   remember(){
     let live
     try{
       live=copyLevels(lampCount,lights)
       previous=positives()
     }catch{
       notice('Check the dimmer values before saving.')
       return false
     }
     return working.write({lights:live,last:previous})
   },
   matches(key,at){
     const s=find(key)
     return !!s&&s.date===at?.date&&s.sky===skyKey(at.sky)&&s.minutes===at.minutes&&s.fold===(at.fold??0)&&
       equal(lights,s.lights)&&equal(openings,s.openings)
   }
 }
}
