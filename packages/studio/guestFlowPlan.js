import {sunAt,londonNow} from './sun.js'

const time=/^(?:[01]\d|2[0-3]):[0-5]\d$/
const integer=(x,min,max)=>Number.isInteger(x)&&x>=min&&x<=max
const number=x=>Number(x)||0
const minutes=t=>Number(t.slice(0,2))*60+Number(t.slice(3))
const pad=x=>String(x).padStart(2,'0')
const dayAfter=date=>new Date(Date.parse(date+'T12:00Z')+86400000).toISOString().slice(0,10)
const stamp=(date,t,fold=0)=>date?sunAt(date,minutes(t),fold).utcMs/60000:minutes(t)
const roomIds=plan=>[...new Set(plan.entries.map(e=>e.id))]
export function clockText(n){
  n=((Math.floor(n)%1440)+1440)%1440
  return pad(Math.floor(n/60))+':'+pad(n%60)
}
export function flowTime(model,n){
  if(!model.date)return clockText(n)+(n>=1440?' +1':'')
  const d=londonNow(Math.floor(n)*60000)
  const at=sunAt(d.date,d.minutes,d.fold)
  return clockText(d.minutes)+(at.ambiguous?' '+at.zone:'')+(d.date!==model.date?' +1':'')
}

// Only store edited connections. Unedited suggestions continue to follow
// the activities, including subsequent visits to the same physical room.
export function cleanFlow(value,entries){
  const ids=new Set(entries.map(s=>s.id))
  if(ids.size<2||!Array.isArray(value?.links))return null
  const links=[]
  for(const row of value.links.slice(0,80)){
    if(!row||!ids.has(row.from)||!ids.has(row.to)||row.from===row.to)continue
    if(!['timed','window','all'].includes(row.kind)||!['everyone','people','percent'].includes(row.unit))continue
    if(row.kind!=='all'&&(typeof row.time!=='string'||!time.test(row.time)))continue
    if(row.kind==='window'&&(typeof row.end!=='string'||!time.test(row.end)))continue
    if(row.unit!=='everyone'&&!integer(row.amount,1,row.unit==='percent'?100:999999))continue
    if(row.kind==='timed'&&!integer(row.duration,1,720))continue
    links.push({from:row.from,to:row.to,kind:row.kind,unit:row.unit,amount:row.unit==='everyone'?0:row.amount,
      time:row.kind==='all'?'':row.time,end:row.kind==='window'?row.end:'',duration:row.kind==='timed'?row.duration:10,
      fold:row.fold===1?1:0,endFold:row.endFold===1?1:0})
  }
  if(!links.length)return null
  return {start:ids.has(value.start)?value.start:links[0].from,total:integer(value.total,1,999999)?value.total:0,links}
}

export function suggestFlow(plan){
  const ids=roomIds(plan),groups=[]
  const timed=plan.entries.filter(e=>e.time).map(e=>({...e,at:stamp(plan.date,e.time,e.fold)})).sort((a,b)=>a.at-b.at)
  for(const e of timed){
    if(groups.at(-1)?.[0].at!==e.at)groups.push([])
    if(!groups.at(-1).some(o=>o.id===e.id))groups.at(-1).push(e)
  }
  const start=timed[0]?.id??ids[0],links=[]
  const add=(from,to,gap)=>{
    if(from.id===to.id||links.length>=80)return
    const split=number(to.guests)&&number(to.guests)<number(plan.guests)
    links.push({from:from.id,to:to.id,kind:to.time?'timed':'all',time:to.time||'',fold:to.fold||0,
      duration:Math.min(10,gap||10),end:'',endFold:0,unit:split?'people':'everyone',amount:split?number(to.guests):0})
  }
  const pending=ids.filter(id=>id!==start&&!timed.some(e=>e.id===id))
  // For an unscheduled extra room keep some of the party available for
  // the scheduled programme. The user can replace this equal-share draft.
  if(timed.length>1&&pending.length){
    for(const id of pending){
      add({id:start},{id})
      const row=links.at(-1)
      row.unit='percent';row.amount=Math.floor(100/(pending.length+1))
    }
  }
  let prior=[{id:start}]
  for(let i=0;i<groups.length;i++){
    const next=groups[i],gap=groups[i+1]?.[0].at-next[0].at
    // A simultaneous pair of workshops splits a party. A single next
    // activity reunites the two parties instead of connecting workshops.
    for(let j=0;j<Math.max(prior.length,next.length);j++){
      const count=links.length
      add(prior[j%prior.length],next[j%next.length],gap)
      // If several rooms open together, keep a share in the first
      // room too. Later activities can then collect both groups.
      if(i===0&&links.length>count&&links.at(-1).unit==='everyone'){
        const row=links.at(-1)
        row.unit='percent'
        row.amount=Math.floor(100/(next.length+pending.length))
      }
    }
    prior=next
  }
  if(timed.length<2)for(const id of pending)add({id:start},{id})
  return {start,total:0,links}
}

function fraction(row,t){
  const x=Math.min(1,Math.max(0,(t-row.begin)/(row.finish-row.begin)))
  return row.kind==='timed'?x*x*(3-2*x):x
}
const arrived=(row,t)=>Math.floor(row.moving*fraction(row,t)+1e-8)
export function flowAt(model,t){
  const counts={...model.initial}
  const rows=model.rows.map(row=>{
    const n=arrived(row,t)
    counts[row.from]-=n
    counts[row.to]+=n
    return {...row,arrived:n,active:t>=row.begin&&t<row.finish}
  })
  return {counts,rows}
}

// Reservations are made at departure. Only guests who have actually
// arrived may depart on a later transfer. Integer rounding never creates
// guests. Without an attendance figure all quantities are party shares.
export function compileFlow(plan,flow=plan.flow||suggestFlow(plan)){
  const ids=roomIds(plan),date=plan.date
  const total=number(plan.guests)||flow.total||number(plan.entries.find(e=>e.id===flow.start)?.guests)
  const size=total||100,initial=Object.fromEntries(ids.map(id=>[id,id===flow.start?size:0]))
  const marks=[],issues=[]
  const until=(a,b,fold)=>b<a?(date?stamp(dayAfter(date),b,fold):1440+minutes(b)):stamp(date,b,fold)
  for(const e of plan.entries)if(e.time){
    marks.push(stamp(date,e.time,e.fold))
    if(e.finish)try{marks.push(until(e.time,e.finish,e.fold))}catch{issues.push('Check the activity finish at the clock change.')}
  }
  const rows=flow.links.map((r,index)=>{
    const row={...r,index,moving:0}
    if(r.kind!=='all'){
      row.begin=stamp(date,r.time,r.fold)
      row.finish=r.kind==='window'?until(r.time,r.end,r.endFold):row.begin+r.duration
      if(!(row.finish>row.begin))throw Error('Choose a different end time for connection '+(index+1)+'.')
      marks.push(row.begin,row.finish)
    }
    return row
  })
  const start=marks.length?Math.min(...marks):0
  const end=marks.length?Math.max(start+1,...marks):1
  const untimed=!marks.length||marks.every(t=>t===start)
  for(const r of rows)if(r.kind==='all'){r.begin=start;r.finish=end}
  const model={start,end,date,total,size,initial,rows,ids,issues,untimed,flow}
  const booked=[]
  for(const t of [...new Set(rows.map(r=>r.begin))].sort((a,b)=>a-b)){
    const available={...initial}
    for(const r of booked){available[r.from]-=r.moving;available[r.to]+=arrived(r,t)}
    const wave=rows.filter(r=>r.begin===t)
    for(const source of new Set(wave.map(r=>r.from))){
      const group=wave.filter(r=>r.from===source)
      const pool=available[source]
      let left=pool,open=group.filter(r=>r.unit==='everyone').length
      let share=0
      for(const row of group.filter(r=>r.unit!=='everyone')){
        // Allocate differences of cumulative shares. Two equal halves of
        // 101 become 51 and 50, without rounding up both halves.
        let requested=row.amount
        if(row.unit==='percent'){
          requested=Math.round(pool*(share+row.amount)/100)-Math.round(pool*share/100)
          share+=row.amount
          if(share>100)issues.push('The percentage shares leaving this room exceed 100%.')
        }
        if(!total&&row.unit==='people')issues.push('Enter the group size before moving a guest count.')
        if(requested>left)issues.push('Connection '+(row.index+1)+' exceeds the group available at departure.')
        row.moving=Math.min(requested,left)
        left-=row.moving
      }
      for(const row of group)if(row.unit==='everyone'){
        row.moving=Math.ceil(left/open--)
        left-=row.moving
      }
      for(const row of group){
        row.stay=left
        row.pool=pool
        if(!row.moving)issues.push('Nobody is available for connection '+(row.index+1)+'. Check the order, times or group sizes.')
      }
    }
    booked.push(...wave)
  }
  return model
}
