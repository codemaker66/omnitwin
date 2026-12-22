import {data} from './venueInfo.js'
import {cleanFlow,compileFlow,suggestFlow,flowTime,flowAt,clockText} from './guestFlowPlan.js'
import {sunAt} from './sun.js'

const $=id=>document.getElementById(id)
const name=id=>data[id].name
const make=(tag,cls,text)=>Object.assign(document.createElement(tag),{className:cls||'',textContent:text||''})
const opt=(value,title)=>new Option(title,value)
const roomOptions=ids=>ids.map(id=>[id,name(id)])
const choices=(el,items,selected)=>{
  el.replaceChildren(...items.map(([value,label])=>opt(value,label)))
  el.value=selected
}
const plusMinute=time=>Number(time.slice(0,2))*60+Number(time.slice(3))
const nextDay=date=>new Date(Date.parse(date+'T12:00Z')+86400000).toISOString().slice(0,10)
function quantity(model,n){return model.total?String(n):n+'%'}
function period(model,row){
  if(row.kind==='all')return 'All event'
  return flowTime(model,row.begin)+'–'+flowTime(model,row.finish)
}
function result(model,row){
  const movers=quantity(model,row.moving),staying=quantity(model,row.stay)
  return movers+' move'+(row.moving===1&&model.total?'s':'')+' · '+staying+' stay'+(row.stay===1&&model.total?'s':'')
}

export function guestFlowDesk({read,save,view,state,choose,event,notice}){
  const toggle=$('guestFlow'),dock=$('flowDock'),dialog=$('flowEditor'),form=$('gfForm')
  const scrub=$('gfTime'),play=$('gfPlay'),pair=$('gfPair'),detail=$('gfDetail')
  const rows=$('gfRows'),source=$('gfSource'),size=$('gfSize'),error=$('gfError')
  let enabled=true,model=null,frame=null,at=null,selected=0,animation=0,previous=0,spotlight=false
  let draft=null,base=null,reset=false,signature='',lastMode='',lastActive=''
  const refresh=()=>view()?.refreshPath()
  const isMulti=()=>state.stops.length>=2
  function pause(){
    if(animation)cancelAnimationFrame(animation)
    animation=0
    previous=0
    play.setAttribute('aria-label','Play guest flow')
    play.title='Play guest flow'
    play.classList.remove('is-playing')
  }
  function marker(){
    const track=$('gfTicks')
    track.replaceChildren()
    if(!model)return
    scrub.min=model.start
    scrub.max=model.end
    $('gfBegin').textContent=model.untimed?'Start':flowTime(model,model.start)
    $('gfFinish').textContent=model.untimed?'End':flowTime(model,model.end)
    const times=new Set()
    for(const row of model.rows){
      const t=row.begin
      if(times.has(t))continue
      const mark=make('i')
      mark.style.left=100*(t-model.start)/(model.end-model.start)+'%'
      track.append(mark)
      times.add(t)
    }
  }
  function paint(){
    if(!model||!enabled||!model.rows.length){frame=null;refresh();return}
    const all=at===null
    const status=flowAt(model,all?model.start:at)
    const live=status.rows.filter(r=>r.active&&r.moving)
    const byTime=status.rows.slice().sort((a,b)=>a.begin-b.begin)
    const upcoming=byTime.find(o=>o.begin>at&&o.moving)
    const r=all?status.rows[selected]||byTime[0]:live[0]||upcoming||byTime.at(-1)
    const summary=name(r.from)+' → '+name(r.to)
    const rest=all?status.rows.length-1:live.length-1
    const multiple=status.rows.length>1
    const counter=multiple?'  ·  '+(r.index+1)+' / '+status.rows.length+'  ›':''
    const routeLabel=summary+(all?counter:rest>0?'  +'+rest:'')
    if(pair.textContent!==routeLabel)pair.textContent=routeLabel
    pair.title=multiple?'Show next connection':'Edit connection'
    pair.setAttribute('aria-label',routeLabel+' · '+pair.title)
    const time=all?'All times':model.untimed?Math.round(100*(at-model.start)/(model.end-model.start))+'%':flowTime(model,at)
    if(all)detail.textContent=(read().plan.flow?'':'Suggested · ')+period(model,r)+' · '+result(model,r)
    else if(!live.length&&upcoming)detail.textContent='Next at '+flowTime(model,r.begin)+' · '+result(model,r)
    else detail.textContent=quantity(model,status.counts[r.from])+' in '+name(r.from)+' · '+quantity(model,status.counts[r.to])+' in '+name(r.to)
    detail.title=detail.textContent
    if(model.issues.length&&all)detail.textContent='Check connections · '+model.issues[0]
    $('gfAll').textContent=time
    $('gfAll').setAttribute('aria-pressed',String(all))
    scrub.value=all?model.start:at
    scrub.setAttribute('aria-valuetext',time+' · '+detail.textContent)
    scrub.parentElement.style.setProperty('--progress',100*((all?model.start:at)-model.start)/(model.end-model.start)+'%')
    frame={size:model.size,total:model.total,counts:all?null:status.counts,
      rows:status.rows.map(row=>{
        const active=all?(!spotlight||selected===row.index):row.active
        return {...row,active,weight:active?1:.18}
      })}
    refresh()
  }
  function sync(){
    const plan=read().plan
    const next=JSON.stringify([plan.entries,plan.guests,plan.date,plan.flow])
    const changed=signature!==next
    if(changed||lastMode!==state.mode||lastActive!==state.active){
      pause()
      if(changed){at=null;selected=0;spotlight=false;signature=next}
      lastMode=state.mode
      lastActive=state.active
    }
    if(changed){
      model=null
      if(isMulti()){
        try{model=compileFlow(plan)}
        catch(e){notice(e.message)}
      }
      marker()
    }
    toggle.hidden=!state.stops.length||state.mode==='city'
    toggle.lastElementChild.textContent=isMulti()?'Guest flow':'Connect rooms'
    toggle.title=toggle.lastElementChild.textContent
    const visible=enabled&&isMulti()&&state.mode==='event'
    dock.hidden=!visible
    toggle.setAttribute('aria-pressed',String(visible))
    document.body.classList.toggle('flow-open',visible)
    if(!model&&visible){
      pair.textContent='Check guest flow'
      detail.textContent='Review the movement times'
    }
    play.disabled=scrub.disabled=!model
    paint()
  }
  function tick(now){
    if(document.hidden||dialog.open||dock.hidden||document.querySelector('dialog[open]')||!$('busy').hidden){pause();return}
    const seconds=previous?Math.min(.12,(now-previous)/1000):0
    previous=now
    // Short moves need screen time even in a full-day itinerary. Cross
    // empty stretches faster. Stop precisely at the next departure.
    const active=model.rows.filter(r=>at>=r.begin&&at<r.finish)
    const nearest=Math.min(model.end,...model.rows.flatMap(r=>[r.begin,r.finish]).filter(t=>t>at))
    const speed=active.length?Math.min(...active.map(r=>(r.finish-r.begin)/9)):(model.end-model.start)/8
    at=Math.min(nearest,at+seconds*speed)
    paint()
    if(at>=model.end)pause()
    else animation=requestAnimationFrame(tick)
  }
  play.onclick=()=>{
    if(animation){pause();return}
    if(at===null||at>=model.end)at=model.start
    play.classList.add('is-playing')
    play.setAttribute('aria-label','Pause guest flow')
    play.title='Pause guest flow'
    animation=requestAnimationFrame(tick)
  }
  scrub.oninput=()=>{pause();at=Number(scrub.value);paint()}
  $('gfAll').onclick=()=>{pause();at=null;spotlight=false;paint()}
  function hide(){
    pause();enabled=false;at=null;spotlight=false;sync();view()?.refresh()
  }
  $('gfClose').onclick=hide
  toggle.onclick=()=>{
    if(!isMulti()){choose();return}
    if(!dock.hidden){hide();return}
    enabled=true
    if(state.mode!=='event')event()
    else{sync();view()?.refresh()}
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()})
  // Edit a working copy. Cancel, validation errors and stale saves leave
  // the stored booking and the running preview untouched.
  function issue(message=''){
    error.hidden=!message
    error.textContent=message
  }
  function edit(){
    pause()
    if(!isMulti())return
    view()?.interrupt()
    base=read()
    reset=!base.plan.flow
    draft=structuredClone(base.plan.flow||suggestFlow(base.plan))
    choices(source,roomOptions(state.stops.map(s=>s.id)),draft.start)
    size.value=base.plan.guests||draft.total||base.plan.entries.find(e=>e.id===draft.start)?.guests||''
    size.readOnly=!!base.plan.guests
    size.title=size.readOnly?'Set in Event details':'Leave blank to plan in percentages'
    dialog.showModal()
    drawRows()
  }
  function review(){
    issue()
    for(const p of rows.querySelectorAll('.gf-outcome'))p.textContent=''
    try{
      const check=cleanFlow(draft,base.plan.entries)
      if(!check||check.links.length!==draft.links.length)throw Error('Choose two different rooms and complete each time and group.')
      const proposed=compileFlow(base.plan,check)
      proposed.rows.forEach((row,i)=>{
        rows.children[i].querySelector('.gf-outcome').textContent=period(proposed,row)+' · '+result(proposed,row)+' in '+name(row.from)
      })
      issue(proposed.issues[0])
      return !proposed.issues.length
    }catch(e){issue(e.message);return false}
  }
  const modified=()=>{reset=false}
  function drawRows(){
    rows.replaceChildren()
    const ids=state.stops.map(s=>s.id)
    draft.links.forEach((row,i)=>{
      const block=make('fieldset','gf-link')
      const tag=make('legend','', 'Connection '+String(i+1).padStart(2,'0'))
      const remove=make('button','gf-remove','Remove')
      remove.type='button'
      remove.disabled=draft.links.length===1
      remove.setAttribute('aria-label','Remove connection '+(i+1))
      remove.onclick=()=>{modified();draft.links.splice(i,1);drawRows()}
      block.append(tag,remove)
      function field(title,key,items,opts={}){
        const box=make('label',key,title)
        const el=make(Array.isArray(items)?'select':'input')
        if(Array.isArray(items))choices(el,items,String(row[key]))
        else {el.type=items;el.value=row[key]||'';Object.assign(el,opts)}
        el.required=true
        el.onchange=()=>{
          modified()
          row[key]=el.type==='number'||key==='fold'||key==='endFold'?Number(el.value):el.value
          if(key==='kind'||key==='unit'){
            if(!row.time)row.time=base.plan.entries.find(e=>e.id===row.to)?.time||'18:00'
            if(!row.end)row.end=clockText(plusMinute(row.time)+60)
            if(!row.duration)row.duration=10
            if(key==='unit')row.amount=row.unit==='percent'?50:row.unit==='people'?1:0
          }
          if(['kind','unit','time','end','from','to'].includes(key)){
            drawRows()
            rows.children[i].querySelector('.'+key+' :is(input,select)')?.focus({preventScroll:true})
          }else review()
        }
        box.append(el);block.append(box)
      }
      field('From','from',roomOptions(ids))
      field('To','to',roomOptions(ids))
      field('Movement','kind',[['timed','At a time'],['window','Steady flow'],['all','All event']])
      if(row.kind!=='all'){
        field('Start','time','time')
        if(row.kind==='window')field('Until','end','time')
        else field('Minutes','duration','number',{min:1,max:720,step:1})
        if(base.plan.date)for(const key of row.kind==='window'?['time','end']:['time']){
          const day=key==='end'&&row.end<row.time?nextDay(base.plan.date):base.plan.date
          try{
            if(sunAt(day,plusMinute(row[key]),0).ambiguous)field(key==='time'?'Start clock':'End clock',key==='time'?'fold':'endFold',[['0','First · BST'],['1','Second · GMT']])
          }catch{}
        }
      }
      field('Who moves','unit',[['everyone','All remaining'],['people','Guest count'],['percent','Percentage']])
      if(row.unit!=='everyone')field(row.unit==='people'?'Guests':'Share (%)','amount','number',{min:1,max:row.unit==='percent'?100:999999,step:1})
      block.append(make('p','gf-outcome'))
      rows.append(block)
    })
    $('gfAdd').disabled=draft.links.length>=80
    review()
  }
  size.oninput=()=>{modified();draft.total=Number(size.value)||0;review()}
  source.onchange=()=>{modified();draft.start=source.value;review()}
  $('gfAdd').onclick=()=>{
    modified()
    const last=draft.links.at(-1)
    const from=last?.to??draft.start
    const to=state.stops.find(s=>s.id!==from&&!draft.links.some(o=>o.from===s.id||o.to===s.id))?.id??state.stops.find(s=>s.id!==from).id
    draft.links.push({from,to,kind:'timed',time:clockText(plusMinute(last?.end||last?.time||'17:00')+60),
      end:'',fold:0,endFold:0,duration:10,unit:'everyone',amount:0})
    drawRows()
    rows.lastElementChild.querySelector('select').focus()
  }
  $('gfReset').onclick=()=>{
    reset=true
    draft=suggestFlow(base.plan)
    source.value=draft.start
    size.value=base.plan.guests||base.plan.entries.find(e=>e.id===draft.start)?.guests||''
    drawRows()
  }
  $('gfCancel').onclick=()=>dialog.close()
  dialog.addEventListener('close',()=>{draft=base=null;issue()})
  form.onsubmit=e=>{
    e.preventDefault()
    if(!review()||!form.reportValidity())return
    try{
      save(base,reset?null:draft)
      dialog.close()
      at=null;selected=0;spotlight=false
      sync()
      notice(read().available?'Guest flow saved in this draft.':'Guest flow updated for this visit.')
    }catch(e){issue(e.message)}
  }
  $('gfEdit').onclick=edit
  pair.onclick=()=>{
    if(!model||model.rows.length<2){edit();return}
    pause()
    const current=at===null?selected:model.rows.find(r=>at>=r.begin&&at<r.finish)?.index??-1
    selected=(current+1)%model.rows.length
    at=null;spotlight=true;paint()
  }
  return {sync,pause,
    inset:()=>dock.hidden?0:dock.offsetHeight+22,
    frame:()=>enabled&&model&&!document.hidden?frame:null}
}
