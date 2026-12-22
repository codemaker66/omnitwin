import {data} from './venueInfo.js'
import {cleanFlow} from './guestFlowPlan.js'
import {sunAt} from './sun.js'
import {capacity,maxCapacity,formats,eventRooms} from './roomFacts.js'
export const key='vv:trades-hall:06:event'
const hhmm=/^([01]\d|2[0-3]):[0-5]\d$/
const asText=(s,n)=>typeof s==='string'?s.trim().slice(0,n):''
const number=s=>/^[1-9]\d{0,5}$/.test(String(s))?String(s):''
const minutes=t=>Number(t.slice(0,2))*60+Number(t.slice(3))
function validDate(s){
 if(typeof s!=='string'||!/^20\d\d-\d\d-\d\d$/.test(s))return ''
 try{return new Date(s+'T12:00Z').toISOString().slice(0,10)===s?s:''}catch{return ''}
}
export function cleanPlan(raw={}){
 const entries=[]
 for(const s of (Array.isArray(raw?.entries)?raw.entries:[]).slice(0,80)){
   if(typeof s?.id!=='string'||!Object.hasOwn(data,s.id)||(s.time!==''&&!hhmm.test(asText(s.time,8))))continue
   entries.push({id:s.id,use:asText(s.use,30)||data[s.id].use,time:s.time.trim(),fold:s.fold===1?1:0,
    setup:hhmm.test(asText(s.setup,8))?s.setup.trim():'',finish:hhmm.test(asText(s.finish,8))?s.finish.trim():'',
    layout:formats.includes(s.layout)?s.layout:'',guests:number(s.guests),note:asText(s.note,300),covers:number(s.covers),coversReview:!!(number(s.covers)&&s.coversReview===true)})
 }
 const flow=cleanFlow(raw?.flow,entries)
 return {...(flow?{flow}:{}),draftId:/^[0-9a-f-]{36}$/.test(raw?.draftId)?raw.draftId:'legacy',entries,date:validDate(raw?.date),guests:number(raw?.guests),title:asText(raw?.title,80),notes:asText(raw?.notes,500),questions:asText(raw?.questions,500),exclusive:raw?.exclusive===true}
}
// Sorting, private handover and public previews consult the same
// Glasgow instants. Only date, wall time and fold enter this bounded cache.
const instants=new Map()
function clock(date,t,fold=0){
 if(!t)return Infinity
 if(!date)return minutes(t)
 const stamp=date+'/'+t+'/'+fold
 if(!instants.has(stamp)){
   if(instants.size>=256)instants.clear()
   instants.set(stamp,sunAt(date,minutes(t),fold).utcMs/60000)
 }
 return instants.get(stamp)
}
export function ordered(plan){
 const timed=plan.entries.map(item=>({item,t:clock(plan.date,item.time,item.fold)}))
 return timed.sort((a,b)=>a.t-b.t).map(({item})=>item)
}
export function uniqueStops(plan){
 const map=new Map()
 for(const {id,use,time,fold} of ordered(plan))if(!map.has(id))map.set(id,time?{id,use,time,fold}:{id,use,time:'13:00',fold:0,pending:true})
 return [...map.values()]
}
// The model needs one physical room per ID. The organiser keeps every use of that room.
function reconcile(plan,stops){
 const first=new Set()
 const change=s=>s.pending?{...s,time:''}:s
 plan.entries=plan.entries.filter(entry=>stops.some(s=>s.id===entry.id))
 for(const entry of ordered(plan)){
   if(first.has(entry.id))continue
   first.add(entry.id)
   Object.assign(entry,change(stops.find(s=>s.id===entry.id)))
 }
 for(const stop of stops)if(!first.has(stop.id))plan.entries.push({...change(stop)})
 return cleanPlan(plan)
}
export function readEvent(){
 let raw=null,doc={},available=true
 try{raw=localStorage.getItem(key);doc=JSON.parse(raw)||{}}catch{available=false}
 const plan=cleanPlan(doc.plan??{entries:doc.stops})
 try{ordered(plan)}catch{plan.date=''}
 return {raw,doc,plan,available}
}
export function storePlan(base,next,model=null){
 const plan=cleanPlan(next)
 if(next.entries.length!==plan.entries.length)throw Error('Check the activity details. A plan can have up to 80 activities.')
 try{ordered(plan)}catch{throw Error('Check the date and start times. A start falls in the missing hour when Glasgow clocks change.')}
 const nextDoc={plan,stops:uniqueStops(plan),linen:model?model.linen:base.doc.linen!==false,
   reduced:model?model.reduced:typeof base.doc.reduced==='boolean'?base.doc.reduced:null}
 const raw=JSON.stringify(nextDoc)
 let available=base.available
 if(available){
   let stale=false
   try{
     stale=localStorage.getItem(key)!==base.raw
     if(!stale)localStorage.setItem(key,raw)
   }catch{available=false}
   if(stale)throw Error('Another tab changed this plan. Reload to see the latest draft before editing.')
 }
 return {raw,plan,doc:nextDoc,available}
}
export function saveModel(base,model){
 const plan=reconcile(cleanPlan(base.plan),model.stops)
 if(model.date)plan.date=model.date
 return storePlan(base,plan,model)
}
// A new tab may edit the same draft. Merge by changed field, never by a
// last-writer-wins replacement of the entire event.
export function mergeEdit(before,latest,item,result){
 if(before.draftId!==latest.draftId)throw Error('A different event is now open on this device. Copy your changes before closing. These edits cannot be applied to the other event.')
 const copy=structuredClone(latest)
 const changed=(o,p)=>Object.keys(p).filter(k=>o[k]!==p[k])
 const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
 if(!item){
   for(const k of changed(before,result))copy[k]=result[k]
   if(copy.guests!==latest.guests)for(const e of copy.entries)if(!e.guests&&e.covers)e.coversReview=true
 }else if(item==='new'){
   copy.entries.push(result)
 }else{
   // An exact match is safe across unrelated edits/reorders. Do not
   // guess which activity moved or overwrite an independently edited one.
   const i=copy.entries.findIndex(x=>eq(x,item))
   if(i<0)throw Error('That activity changed too. Keep these details or copy your notes, then reopen the latest plan.')
   if(result==='remove')copy.entries.splice(i,1)
   else copy.entries[i]=result
 }
 return copy
}
function endOf(plan,e){
 if(!e.finish||!e.time)return null
 if(e.finish>=e.time)return clock(plan.date,e.finish,e.fold)
 if(!plan.date)return 1440+minutes(e.finish)
 const tomorrow=new Date(Date.parse(plan.date+'T12:00Z')+86400000).toISOString().slice(0,10)
 return clock(tomorrow,e.finish,e.fold)
}
export function setupWindow(plan,e){
 if(!e.setup||!e.time)return ''
 try{
   const span=clock(plan.date,e.time,e.fold)-clock(plan.date,e.setup,e.fold)
   if(span>=0)return 'Set-up '+e.setup+'–'+e.time+' · '+span+' min'
 }catch{}
 return 'Set-up '+e.setup+' · Check time'
}
export function review(plan){
 const sorted=ordered(plan),warnings=[],total=Number(plan.guests),ranges=[]
 const warn=(entry,msg,field,question)=>{
  const location=data[entry.id].name+(entry.time?' · '+entry.time:'')
  warnings.push({entry,text:location+' — '+msg,field,question:question?location+' — '+question:''})
 }
 for(const [i,e] of sorted.entries()){
  const {id,layout,time,finish,setup,fold}=e
  const count=Number(e.guests)||total
  const limit=capacity(id,layout),max=limit||maxCapacity(id)
  if(max&&count>max){
   const prefix=e.guests?'':'If everyone attends, '
   const reason=limit?'exceeds the '+layout+' guide of '+limit:'is above every published layout guide'
   warn(e,prefix+count+' '+reason+'. Check attendance or change rooms.','guests',
     'Could you suggest a suitable room or layout '+(e.guests?'for ':'if all ')+count+(e.guests?' guests?':' guests attend?'))
  }
  if(total&&Number(e.guests)>total)warn(e,'More people than the event total. Check the count.','guests','Attendance exceeds our total. We need to confirm the guest count.')
  if(e.coversReview)warn(e,'Guest count changed. Confirm '+e.covers+' catering covers.','covers')
  const next=sorted.slice(i+1).find(x=>x.id===id)
  if(!time)continue
  let start=clock(plan.date,time,fold),end
  try{end=endOf(plan,e)}
  catch{warn(e,'Check the finish time at the clock change.','finish');continue}
  // Even without a finish two activities starting together overlap.
  if(Number(e.guests))ranges.push({entry:e,start,end:end??start+1})
  if(setup&&setup>time)warn(e,'Set-up starts later than the activity.','setup','Could we agree an earlier set-up time?')
  if(!next?.time)continue
  const following=clock(plan.date,next.time,next.fold)
  let ready=following
  try{if(next.setup)ready=clock(plan.date,next.setup,next.fold)}
  catch{warn(next,'Check the set-up time at the clock change.','setup');continue}
  if(following===start||end!==null&&end>following)
   warn(next,next.use+' overlaps '+e.use+'. Check the handover.','time','Could we agree a changeover between these activities?')
  else if(end===null)warn(e,'Add a finish time before '+next.use+' to check the changeover.','finish')
  else if(end>ready)
   warn(next,next.use+' set-up starts '+(end-ready)+' min before '+e.use+' ends at '+finish+'.','setup','Can we agree a later set-up for '+next.use+'?')
  if(end===following||next.setup&&ready===following&&layout!==next.layout)
   warn(next,'No set-up time before '+next.use+'. Check the reset after '+e.use+'.','setup','How much time should we allow for a room reset?')
 }
 // Overlapping known intervals across rooms may represent moving guests.
 // Check with the organiser, never infer distinct people or count setup.
 if(total){
   let peak=total,active
   for(const {start} of ranges){
     const group=ranges.filter(r=>r.start<=start&&r.end>start).map(r=>r.entry)
     if(group.length<2||new Set(group.map(e=>e.id)).size<group.length)continue
     const n=group.reduce((sum,e)=>sum+Number(e.guests),0)
     if(n>peak){peak=n;active=group}
   }
   if(active)warn(active.at(-1),peak+' guests across '+active.map(e=>e.use).join(' and ')+', '+total+' in total. Check for shared guests.','guests','We need to check simultaneous counts of '+peak+' against '+total+' guests overall.')
 }
 return warnings
}
