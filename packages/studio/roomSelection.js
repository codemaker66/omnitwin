import {data} from './venueInfo.js'
import {capacity,roomGuide,formats,eventRooms,extras,floors,dateLabel,guideURL} from './roomFacts.js'
import {readEvent,cleanPlan,ordered,storePlan,review,key,setupWindow,mergeEdit} from './deskPlan.js'
import {venueMap} from './venueMap.js'
import {editEvent,editRoom} from './planForms.js'
import {showBrief} from './eventBrief.js'

const samples={
 wedding:[['reception','13:00','Ceremony','theatre'],['saloon','14:00','Drinks','reception'],['robert-adam','14:30','Photographs'],['north','15:00','Quiet room'],['south','15:00','Lounge'],['grand-hall','16:00','Wedding dinner','dinner']],
 supper:[['saloon','18:00','Drinks','reception'],['grand-hall','19:00','Dinner','dinner']],
 meeting:[['grand-hall','09:30','Opening talk','theatre'],['north','11:00','Workshop A','classroom'],['south','11:00','Workshop B','classroom'],['grand-hall','13:30','Closing session','theatre']]
}
const paths={
 plus:'M5 12H19M12 5V19',check:'M4 12L9 17 20 6',arrow:'M4 12H20M13 5L20 12 13 19',
 remove:'M6 6L18 18M18 6L6 18',play:'M6 4L20 12 6 20Z',
 calendar:'M3 6H21V21H3ZM3 10H21M8 3V8M16 3V8M8 14H10M14 14H16M8 17H10',
 users:'M8 12a4 4 0 1 0 0-8 4 4 0 1 0 0 8ZM1 20a7 6 0 0 1 14 0M16 5a3 3 0 0 1 0 6M16 14Q22 14 22 20',
 rings:'M8 18a6 6 0 1 1 0-12 6 6 0 1 1 0 12ZM16 18a6 6 0 1 1 0-12 6 6 0 1 1 0 12ZM13 5L16 2 19 5',
 glass:'M3 3H21L12 13ZM8 21H16M12 13V21M7 7H17M18 1L14 8',
 talk:'M2 4H22V17H2ZM12 17V22M7 22L12 17 17 22M6 13L10 9 13 11 18 7',
 building:'M2 21H22M4 18H20M5 9V16M10 9V16M14 9V16M19 9V16M2 7L12 2 22 7Z',
 edit:'M4 20L5 15 17 3 21 7 9 19ZM14 6L18 10M13 20H21',info:'M22 12A10 10 0 1 1 2 12 10 10 0 1 1 22 12ZM12 11V17M12 7V7.4',
 undo:'M9 5L3 11 9 17M3 11H15C23 11 23 20 16 20',
 brief:'M5 3H15L20 8V21H5ZM14 3V9H20M9 13H16M9 17H14',
 cube:'M12 2L22 7V17L12 22 2 17V7ZM2 7L12 12 22 7M12 12V22',
 plan:'M3 3H21V21H3ZM10 3V13M3 11H10M10 18V21M16 12H21',
 alarm:'M12 3L1.5 21H22.5ZM12 10V14M12 17V17.2',
 back:'M20 12H4M11 5L4 12 11 19',down:'M6 9L12 15 18 9'
}
const icon=k=>'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" stroke-linecap="round"><path d="'+paths[k]+'"/></svg>'
const el=(tag,cls,text='')=>Object.assign(document.createElement(tag),{className:cls,textContent:text})
function btn(label,cls,markup,fn){
 const b=el('button',cls)
 b.type='button'
 b.setAttribute('aria-label',label)
 b.title=label
 if(markup)b.innerHTML=markup
 b.onclick=fn
 return b
}
const button=(label,cls,fn)=>{const b=btn(label,cls,'',fn);b.textContent=label;return b}
const pressed=(b,value)=>b.setAttribute('aria-pressed',String(!!value))
const picture=(id,size=480)=>'./assets/booking/'+id+'-'+size+'.webp'
const labelCount=(n,word)=>n+' '+word+(n===1?'':'s')
const floor=(id)=>floors[data[id].level]
const capLabel=(id,layout)=>'Up to '+capacity(id,layout)+' · '+layout
const times=t=>t.time?t.time+(t.finish?'–'+t.finish:''):'Time to confirm'
function selection(plan){return [...new Set(plan.entries.map(e=>e.id))]}
const photoPos={'grand-hall':38,saloon:44,'robert-adam':39,north:52,south:70,reception:55}
function image(id){
 const img=Object.assign(el('img','vv-photo'),{alt:'',src:picture(id),decoding:'async'})
 img.srcset=[480,960,1440].map(w=>picture(id,w)+' '+w+'w').join(', ')
 img.sizes='(max-width:620px) 46vw,(max-width:900px) 31vw,(min-width:2200px) 540px,20vw'
 img.style.objectPosition='50% '+photoPos[id]+'%'
 return img
}
export function roomSelection({initial='rooms',source}={}){
 const d=el('dialog','vv-choose')
 d.setAttribute('aria-label','Plan an event at Trades Hall Glasgow')
 const app=readEvent()
 const overview=new Image()
 overview.alt='Three floors of Trades Hall shown separately'
 function prepareOverview(){
   if(!overview.src)overview.src='./assets/venue/building.webp'
   overview.decode().catch(()=>{})
 }
 if(initial==='building')prepareOverview()
 else if(!navigator.connection?.saveData){
   if(window.requestIdleCallback)requestIdleCallback(prepareOverview,{timeout:700})
   else setTimeout(prepareOverview,200)
 }
 let base=app,plan=base.plan,tab=initial,mode='overview',level=1,format='dinner',quality='auto'
 let stale=false,photo='',focusRoom='',noteTimer,deckStamp='',rosterStamp=''
 const undo=[],redo=[]
 const undoKey=key+':undo'
 // Keep the most recent undo in the current tab only, scoped to the
 // exact draft it follows. Reloading cannot restore a different event.
 try{
   const last=JSON.parse(sessionStorage.getItem(undoKey))
   if(last&&base.raw&&last.after===base.raw)undo.push(cleanPlan(last.before))
 }catch{}
 function rememberUndo(){
   try{
    if(!undo.length||!base.available)sessionStorage.removeItem(undoKey)
    else sessionStorage.setItem(undoKey,JSON.stringify({after:base.raw,before:undo.at(-1)}))
   }catch{}
 }
 const by=s=>d.querySelector(s)
 const all=s=>[...d.querySelectorAll(s)]
 const nextTitle=()=>plan.title||'Your event'
 d.innerHTML=`
  <div class="desk-head">
    <div class="desk-identity"><span>VENVIEWER</span><strong>Trades Hall <span>Glasgow</span></strong></div>
    <div class="desk-tabs" role="group" aria-label="Planning views">
      <button data-page="rooms">Rooms</button>
      <button data-page="building">Building</button>
      <button data-page="order">Running order</button>
    </div>
    <div class="desk-tools">
      <button data-undo title="Undo last edit" aria-label="Undo last edit">${icon('undo')}</button>
      <button data-redo title="Redo last edit" aria-label="Redo last edit">${icon('undo')}</button>
      <button data-watch aria-label="${source?'Back to '+source:'Watch arrival'}">${source?icon('back'):icon('play')}<span>${source?'Back to '+source:'Watch arrival'}</span></button>
    </div>
  </div>
  <div class="desk-bed">
    <div class="desk-main">
      <div class="desk-paper">
        <div class="desk-heading">
          <div><div class="desk-kicker">Trades Hall Glasgow</div><h1 tabindex="-1" autofocus></h1></div>
          <button class="event-fields" data-details>${icon('calendar')}<span></span>${icon('edit')}</button>
        </div>
        <section class="desk-rooms">
          <div class="desk-ribbon">
           <button class="pick-all" data-all>${icon('building')}<span>Whole venue<small>Six event rooms</small></span></button>
           <button data-set="wedding">${icon('rings')}<span>Wedding day<small>Six rooms</small></span></button>
           <button data-set="supper">${icon('glass')}<span>Drinks &amp; dinner<small>Two rooms</small></span></button>
           <button data-set="meeting">${icon('talk')}<span>Conference<small>With breakouts</small></span></button>
          </div>
          <div class="desk-guide">
           <span>Choose one or more rooms</span>
           <label>Layout guide <select aria-label="Compare capacities by layout">${formats.map(f=>'<option value="'+f+'">'+f[0].toUpperCase()+f.slice(1)+'</option>').join('')}</select></label>
          </div>
          <div class="pick-grid"></div>
          <details class="pick-more"><summary>Foyer, staircase and Convener’s rooms</summary><div class="pick-extras"></div></details>
          <div class="desk-source">Example settings · <a target="_blank" rel="noopener" href="${guideURL}">Trades Hall room guide ↗</a> · 16 Dec 2026</div>
        </section>
        <section class="desk-spatial" hidden></section>
        <section class="desk-schedule" hidden></section>
      </div>
    </div>
    <aside class="desk-side">
     <div class="desk-cover"><div class="desk-photo"></div>
       <div class="desk-covertext"><span class="desk-kicker"></span><button data-title></button></div>
     </div>
     <div class="desk-roster">
       <div class="desk-line"><b aria-live="polite"></b><button data-clear>Clear rooms</button></div>
       <div class="pick-list"></div>
       <div class="desk-next"></div>
     </div>
     <div class="desk-foot">
       <div class="desk-checks"></div>
       <div class="desk-cta"></div>
       <div class="desk-changes"></div>
       <span class="desk-saved"></span>
     </div>
    </aside>
  </div>
  <div class="desk-flash" role="status" aria-live="polite" hidden></div>
  <div class="desk-mobile"><button data-details>${icon('edit')}<span>Event details</span></button><button data-mobile></button></div>
 `
 function feedback(text,problem=false){
  clearTimeout(noteTimer)
  const bar=by('.desk-flash')
  bar.hidden=false
  bar.classList.toggle('desk-issue',problem)
  bar.replaceChildren(document.createTextNode(text))
  if(stale)bar.append(button('Reload','',()=>location.reload()))
  else if(!problem&&undo.length)bar.append(button('Undo','',()=>step(undo,redo)))
  else if(problem)bar.append(button('Close','',()=>bar.hidden=true))
  if(!problem)noteTimer=setTimeout(()=>bar.hidden=true,2200)
 }
 function apply(next){
   if(stale){feedback('The saved draft changed in another tab. Reload before editing.',true);return false}
   try{base=storePlan(base,next);plan=base.plan;return true}
   catch(error){feedback(error.message,true);return false}
 }
 function change(next,text){
  const prior=plan
  if(!apply(next))return false
  undo.push(prior)
  if(undo.length>40)undo.shift()
  redo.length=0
  rememberUndo()
  paint()
  if(text)feedback(text)
  return true
 }
 function step(from,to){
   if(!from.length)return
   const prior=plan
   if(apply(from.at(-1))){
     to.push(prior);from.pop();rememberUndo();by('.desk-flash').hidden=true
     if(tab==='order'&&!plan.entries.length)page('rooms')
     else paint()
   }
 }
 function makeEntry(id,use,time,layout){
   return {id,use:use||data[id].use,time:time||'',layout:layout||'',setup:'',finish:'',guests:'',note:'',fold:0}
 }
 function byFormat(id){return makeEntry(id,eventRooms.includes(id)?({theatre:'Talk',dinner:'Dinner',classroom:'Workshop',reception:'Reception'})[format]:null,'',eventRooms.includes(id)?format:'')}
 function toggle(id){
   const exists=plan.entries.some(e=>e.id===id)
   if(exists&&plan.entries.filter(e=>e.id===id).length>1&&!window.confirm('Remove all activities in '+data[id].name+'? You can undo this.'))return
   const entries=exists?plan.entries.filter(e=>e.id!==id):[...plan.entries,byFormat(id)]
   focusRoom=id
   change({...plan,entries},data[id].name+(exists?' removed':' added'))
 }
 function preset(kind){
   const entries=[...plan.entries]
   const ids=selection(plan)
   const whole=kind==='all'
   if(whole&&eventRooms.every(id=>ids.includes(id))){
     feedback('All six event rooms are already in your plan.')
     return
   }
   if(!whole&&entries.length&&samples[kind].some(([id])=>ids.includes(id))){
     if(!window.confirm('Apply the suggested running order? This replaces existing activities in the suggested rooms, including their notes. Other rooms and event details stay as they are. You can undo this.'))return
     const others=entries.filter(e=>!samples[kind].some(([id])=>id===e.id))
     const suggestions=samples[kind].map(([id,time,use,layout])=>makeEntry(id,use,time,layout))
     change({...plan,entries:[...others,...suggestions]},'Suggested times added · edit any activity')
     return
   }
   const stages=whole?eventRooms.map(id=>[id]):samples[kind]
   for(const [id,time,use,layout] of stages)if(!ids.includes(id))entries.push(makeEntry(id,use,time,layout))
   if(entries.length===plan.entries.length){feedback('These rooms are already in your plan. Existing times kept.');return}
   change({...plan,entries},whole?'Six event rooms selected':ids.length?'Added missing rooms · kept your times':'Suggested times added · edit any activity')
 }
 // A stale editor keeps its fields until the user cancels or approves
 // applying only their changes to the newer saved plan.
 function saveForm(item,label){
   const original=plan
   let compared
   return (result,reapply)=>{
    try{
     const latest=readEvent()
     if(base.available&&!latest.available)return 'Could not read the saved draft. Keep your details here and try again.'
     const record=base.available?latest:base
     if(base.raw!==record.raw&&(!reapply||record.raw!==compared)){
       if(record.plan.draftId!==original.draftId)return 'A different event is now open. Copy your changes before closing. You cannot apply them to the other event.'
       compared=record.raw
       const labels={title:'Event',date:'Date',guests:'Total guests',questions:'Questions',notes:'Team notes',exclusive:'Exclusive hire'}
       const compare=(label,v)=>label+String(v===''?'blank':v)
       const diff=item?[]:Object.keys(result).filter(k=>result[k]!==original[k]&&record.plan[k]!==original[k]&&result[k]!==record.plan[k]).map(k=>labels[k]+' — '+compare('saved ',record.plan[k])+compare(', yours ',result[k])+'.')
       return 'Another tab changed this draft. '+diff.join(' ')+' Reapply your edits to the latest version?'
     }
     const next=mergeEdit(original,record.plan,item,result)
     const saved=storePlan(record,next)
     undo.push(record.plan)
     if(undo.length>40)undo.shift()
     redo.length=0
     base=saved;plan=base.plan;stale=false
     if(result?.id)focusRoom=result.id
     rememberUndo()
     paint()
     feedback(result==='remove'?'Activity removed':label)
     return null
    }catch(error){return error.message}
   }
 }
 async function details(focus){
   await editEvent({plan,focus:typeof focus==='string'?focus:null,commit:saveForm(null,'Event details updated')})
 }
 async function activity(entry,adding=false,focus){
   const idx=ordered(plan).indexOf(entry)
   const result=await editRoom({plan,data,entry:{...entry},adding,focus,commit:saveForm(adding?'new':entry,adding?'Activity added':'Activity updated')})
   if(!result)return
   const row=all(tab==='order'?'.order-edit':'.desk-time')[Math.max(0,idx)]
   if(tab==='order') (row||by('h1')).focus({preventScroll:true})
   else if(!d.contains(document.activeElement)||document.activeElement===d)(row||by('h1')).focus({preventScroll:true})
 }
 function openRoom(id){
   const existing=ordered(plan).find(x=>x.id===id)
   activity(existing||byFormat(id),!existing)
 }
 function remove(entry){
  const idx=ordered(plan).indexOf(entry)
  if(change({...plan,entries:plan.entries.filter(x=>x!==entry)},entry.use+' removed')){
    const items=all('.desk-row [data-remove]')
    ;(items[idx]||items.at(-1)||by('[data-undo]')).focus({preventScroll:true})
  }
 }
 function addAnother(id){
   const lastUse=ordered(plan).filter(s=>s.id===id).at(-1)
   activity(makeEntry(id,'New activity',lastUse.finish),true)
 }
 function brief(mode,returnTo){
   const flags=review(plan)
   showBrief({...plan,mode,data,returnTo,
     entries:ordered(plan).map(e=>({...e,setupWindow:setupWindow(plan,e)})),
     warnings:flags.map(w=>w.text),
     enquiryChecks:[...new Set(flags.map(w=>w.question).filter(Boolean))],
     editQuestions:async()=>{
       try{await details('questions')}
       finally{brief('enquiry',by('.desk-changes button')||by('h1'));d.classList.remove('desk-sharing')}
     }
   })
 }
 function page(which){
   by('.desk-bed').scrollTop=0
   tab=which
   by('.desk-paper').scrollTop=0
   by('.desk-flash').hidden=true
   if(!source){
    const url=new URL(location.href)
    url.searchParams.set('view',tab)
    history.replaceState(null,'',url)
   }
   paint()
   by('h1').focus({preventScroll:true})
 }
 function modelUrl(id,whole=false){
   const params=new URLSearchParams({model:'1',quality})
   if(id)params.set('room',id)
   else params.set('view',plan.entries.length&&!whole?'event':'building')
   return './index.html?'+params
 }
 function openModel(id,whole=false){
   if(!base.available||stale){feedback('The draft is only available here. Copy the brief before leaving this page.',true);return}
   location.assign(modelUrl(id,whole))
 }
 function makeTile(id,tile){
   const item=el('div','desk-tile'+(tile?'':' support'))
   const name=data[id].name
   const b=btn('Select '+name,'pick-room','',()=>toggle(id))
   b.dataset.pick=id
   if(tile)b.append(image(id))
   const title=el('span','pick-room-name')
   const check=el('span','pick-check')
   check.innerHTML=icon('plus')+icon('check')
   title.append(el('b','',name),el('small','',floor(id)))
   b.append(title,check)
   const info=btn('View '+name+' details','desk-info',icon('info'),()=>openRoom(id))
   if(tile){
     info.prepend(el('span',''))
     info.append(el('b','','Details & access'))
     info.title=roomGuide(id)
   }
   if(tile){
     const feature={reception:'Projector · PA',south:'Hearing loop',north:'Dimmers',saloon:'Hearing loop · PA','grand-hall':'Hearing loop · PA','robert-adam':'Bar on request · PA'}
     title.querySelector('small').append(el('span','tile-feature',feature[id]))
   }
   item.append(b,info)
   return item
 }
 for(const id of eventRooms)by('.pick-grid').append(makeTile(id,true))
 for(const id of extras)by('.pick-extras').append(makeTile(id,false))
 const buttons=all('[data-pick]')
 function paintRooms(ids){
   const whole=eventRooms.every(id=>ids.includes(id))
   pressed(by('.pick-all'),whole)
   by('.pick-all small').textContent=whole?'All six selected':'Six event rooms'
   const stamp=ids.join('|')+':'+format
   if(stamp===rosterStamp)return
   rosterStamp=stamp
   for(const tile of buttons){
    const id=tile.dataset.pick
    const guide=tile.nextElementSibling
    pressed(tile,ids.includes(id))
    tile.setAttribute('aria-label',data[id].name+', '+floor(id)+(eventRooms.includes(id)?', '+capLabel(id,format):''))
    if(eventRooms.includes(id)){
      guide.querySelector('span').textContent=capLabel(id,format)
      tile.setAttribute('aria-description',roomGuide(id))
      guide.setAttribute('aria-label',data[id].name+', '+capLabel(id,format)+'. Details and access')
    }
   }
 }
 const centres={reception:[30,70],'robert-adam':[66,26],foyer:[44,18],stairs:[48,47],'grand-hall':[45,34],saloon:[80,64],deacon:[16,82],lady:[39,80],north:[21,32],south:[67,26]}
 function paintSpatial(ids){
  const stamp=[mode,level,focusRoom,...ids].join('|')
  if(stamp===deckStamp)return
  deckStamp=stamp
  const area=by('.desk-spatial')
  area.replaceChildren()
  const deck=el('div','deck-nav')
  const go=(m,i=level)=>{
    level=i;mode=m;paintSpatial(ids)
    const deck=all('.deck-nav button')
    ;(mode==='map'?deck.at(-1):deck[mode==='overview'?0:level+1]).focus({preventScroll:true})
  }
  const whole=button('All floors','',()=>go('overview'))
  pressed(whole,mode==='overview')
  deck.append(whole)
  floors.forEach((name,i)=>{
   const floor=button(name.replace(' floor',''),'',()=>go(mode==='map'?'map':'cut',i))
   pressed(floor,mode!=='overview'&&level===i);deck.append(floor)
  })
  const map=btn('Floor plan','deck-map',icon('plan')+' Plan',()=>go(mode==='map'?'cut':'map'))
  pressed(map,mode==='map')
  deck.append(map)
  const surface=el('div','deck-view '+mode)
  const wrap=el('div','deck-plate')
  const rooms=el('div','deck-legend')
  surface.append(wrap,rooms)
  area.append(deck,surface)
  function item(id){
    const b=button(data[id].name,'',()=>openRoom(id))
    b.dataset.chosen=ids.includes(id)?'yes':'no'
    b.insertAdjacentHTML('afterbegin',icon(ids.includes(id)?'check':'plus'))
    b.setAttribute('aria-label',data[id].name+(ids.includes(id)?', selected. Edit':' details'))
    return b
  }
  if(mode==='overview'){
   prepareOverview()
   wrap.append(overview)
   const polys=['7,76 12,71 26,69 37,65 37,55 49,53 62,61 67,65 92.5,79 37,98','5,40 7,28 21,25 32,30 38,28 38,22 61,18 85,28 86,38 95,42 36,58','4,10 34,6 61,2 70,1 87,6 96,12 36,24']
   polys.forEach((poly,i)=>{
     const hit=btn(floors[i],'floor-hit','',()=>go('cut',i))
     hit.style.clipPath='polygon('+poly.split(' ').map(v=>v.split(',').join('% ')+'%').join(',')+')'
     hit.tabIndex=-1;hit.setAttribute('aria-hidden','true')
     wrap.append(hit)
   })
   for(const i of [2,1,0]){
    const group=el('div','deck-group')
    const name=button(floors[i],'floor-jump',()=>go('cut',i))
    name.insertAdjacentHTML('beforeend',icon('arrow'))
    group.append(name)
    for(const id of [...eventRooms,...extras])if(data[id].level===i)group.append(item(id))
    rooms.append(group)
   }
  }else{
    if(mode==='map')wrap.append(venueMap({level,active:focusRoom,selected:ids,onRoom:openRoom}))
    else wrap.append(Object.assign(el('img',''),{src:'./assets/venue/'+level+'.webp',alt:'Cutaway of the '+floors[level].toLowerCase()}))
    rooms.append(el('h2','',floors[level]))
    for(const id of [...eventRooms,...extras]){
     if(data[id].level!==level)continue
     rooms.append(item(id))
     if(mode!=='map'){
      const [x,y]=centres[id]
      const dot=btn(data[id].name,'deck-pin',icon(ids.includes(id)?'check':'plus'),()=>openRoom(id))
      dot.style.left=x+'%';dot.style.top=y+'%'
      dot.dataset.chosen=ids.includes(id)?'yes':'no'
      wrap.append(dot)
     }
    }
  }
  const foot=el('div','deck-caption',mode==='map'?'Select a room to see its details.':'Example setting · Select a floor or room')
  foot.append(button('Whole building in 3D','desk-inline',()=>openModel(null,true)))
  area.append(foot)
 }
 function paintSchedule(){
   const area=by('.desk-schedule'),events=ordered(plan)
   const summary=el('div','order-summary')
   summary.append(el('strong','',dateLabel(plan.date)),el('span','',(plan.guests?plan.guests+' guests · ':'')+'Glasgow time'))
   area.replaceChildren(summary)
   if(!events.length){
    area.append(el('p','order-empty','Start with the rooms you’d like to use. You can add a second activity to a room at any time.'),button('Choose rooms','order-primary',()=>page('rooms')))
    return
   }
   const warnings=review(plan)
   for(const e of events){
    const row=el('div','order-row')
    const edit=btn('Edit '+e.use+' at '+(e.time||'time to confirm')+' in '+data[e.id].name,'order-edit','',()=>activity(e))
    const clock=el('div','order-clock',e.time||'TBC'),desc=el('div','order-desc')
    if(e.finish)clock.append(el('small','','until '+e.finish+(e.finish<e.time?' +1 day':'')))
    const summary=[data[e.id].name,floor(e.id),e.layout,e.guests?e.guests+' people':'Guests to confirm'].filter(Boolean)
    desc.append(el('strong','',e.use),el('span','',summary.join(' · ')))
    if(e.setup||e.note||e.covers)desc.append(el('small','',[setupWindow(plan,e),e.covers?e.covers+' covers':'',e.note].filter(Boolean).join(' · ')))
    for(const item of warnings)if(item.entry===e)desc.append(el('small','order-alert',item.text.split(' — ').slice(1).join(' — ')))
    edit.append(clock,desc)
    edit.insertAdjacentHTML('beforeend',icon('edit'))
    const add=btn('Add another activity in '+data[e.id].name,'order-another',icon('plus')+'<span>Activity</span>',()=>addAnother(e.id))
    row.append(edit,add)
    area.append(row)
   }
   const foot=el('div','order-bottom')
   foot.append(button('Change rooms','desk-inline',()=>page('rooms')),button('Edit event details','desk-inline',details))
   if(plan.exclusive)foot.append(el('span','','Exclusive hire requested in draft'))
   area.append(foot)
 }
 function rosterRow(e,issue){
  const name=data[e.id].name
  const row=el('div','desk-row')
  const edit=btn('Edit '+name+' · '+e.use+' · '+times(e),'desk-time','',()=>activity(e))
  const text=el('span','desk-stop')
  text.append(el('b','',name),el('small','',e.use))
  edit.append(el('time','',e.time||'TBC'),text)
  edit.insertAdjacentHTML('beforeend',icon(issue?'alarm':'edit'))
  if(issue)edit.classList.add('flag')
  const removeButton=btn('Remove '+e.use+' from '+name,'pick-remove',icon('remove'),()=>remove(e))
  removeButton.dataset.remove=''
  row.append(edit,removeButton)
  return row
 }
 function drawSummary(ids){
  const n=ids.length,entries=ordered(plan),warnings=review(plan)
  const count=labelCount(n,ids.some(id=>extras.includes(id))?'space':'room')
  const hero=eventRooms.includes(focusRoom)&&ids.includes(focusRoom)?focusRoom:ids.find(id=>eventRooms.includes(id))||'grand-hall'
  if(hero!==photo){
    photo=hero
    const img=image(hero);img.sizes='(max-width:850px) 480px,36vw'
    by('.desk-photo').replaceChildren(img)
  }
  const line=by('.desk-covertext .desk-kicker')
  line.textContent=plan.date||plan.guests?[dateLabel(plan.date),plan.guests&&plan.guests+' guests'].filter(Boolean).join(' · '):'Trades Hall Glasgow'
  by('[data-title]').textContent=nextTitle()
  by('[data-title]').title='Edit event details'
  by('.desk-line b').textContent=n?count+' selected':'Where to begin?'
  by('[data-clear]').hidden=!n
  by('.desk-new').hidden=!(plan.title||n||plan.date||plan.notes||plan.questions||plan.guests||plan.exclusive)
  const list=by('.pick-list')
  list.replaceChildren()
  const next=by('.desk-next')
  next.replaceChildren()
  if(!n){
   list.append(el('p','desk-welcome','Pick a room or try a suggested running order. You can change every detail later.'))
   next.append(button('Explore the building','desk-link',()=>page(tab==='building'?'rooms':'building')))
   if(tab==='building'){next.firstElementChild.textContent='Browse room photos';list.firstElementChild.textContent='Choose a floor to look inside, or select a room to see its details.'}
   if(tab==='order')next.firstElementChild.textContent='Explore the building'
  }else if(tab!=='order'){
   for(const e of entries)list.append(rosterRow(e,warnings.some(w=>w.entry===e)))
  }else{
   for(const id of ids){
    const b=button(data[id].name,'desk-add-stage',()=>addAnother(id))
    b.insertAdjacentHTML('beforeend',icon('plus'))
    b.title='Add another activity here'
    b.setAttribute('aria-label','Add activity in '+data[id].name)
    list.append(b)
   }
   by('.desk-line b').textContent='Add another activity'
  }
  const checks=by('.desk-checks')
  checks.replaceChildren()
  if(warnings.length){
    const link=button(warnings[0].text,'',()=>activity(warnings[0].entry,false,warnings[0].field))
    link.insertAdjacentHTML('afterbegin',icon('alarm'))
    checks.append(link)
  }else if(n&&tab!=='order'){
    checks.append(button('Edit running order','desk-sub',()=>page('order')))
  }
  const cta=by('.desk-cta')
  cta.replaceChildren()
  if(tab==='order'&&n){
    cta.append(button('Review team brief','pick-action',e=>brief('team',e.currentTarget)))
  }else if(n){
    const go=tab==='building'?()=>page('order'):()=>page('building')
    const b=button(tab==='building'?'Review running order':'Plan '+(n===1?'this room':count),'pick-action',go)
    b.insertAdjacentHTML('beforeend',icon('arrow'));cta.append(b)
  }else{
    cta.append(button('Add date & guests','pick-action',details))
    if(plan.guests||plan.date)cta.firstElementChild.textContent='Edit event details'
  }
  const changes=by('.desk-changes')
  changes.replaceChildren()
  if(n)changes.append(button('Venue enquiry','desk-sub',e=>brief('enquiry',e.currentTarget)))
  if(n===1&&data[ids[0]].slug){
    changes.append(Object.assign(el('a','pick-flat','2D plan ↗'),{href:'./plan/index.html?sample=seating#/?space='+data[ids[0]].slug,target:'_blank',rel:'noopener',title:'Open the separate 2D seating planner in a new tab'}))
  }
  if(n)changes.append(button('Open in 3D','desk-sub',()=>openModel(n===1?ids[0]:null)))
  by('.desk-saved').textContent=(!base.available?'This visit only':stale?'Draft changed in another tab':!base.raw?'Local draft':'Saved on this device')+' · No booking made'
  by('[data-mobile]').textContent=n?(tab==='order'?'Team brief':count+' · Review'):tab==='building'?'See rooms':'See building'
 }
 function paint(){
   const ids=selection(plan)
   const head=by('h1')
   head.textContent=tab==='rooms'?'Choose your rooms':tab==='building'?'Explore the building':'Running order'
   by('.desk-rooms').hidden=tab!=='rooms'
   by('.desk-spatial').hidden=tab!=='building'
   by('.desk-schedule').hidden=tab!=='order'
   d.dataset.tab=tab
   for(const b of all('[data-page]'))pressed(b,b.dataset.page===tab)
   by('[data-undo]').disabled=!undo.length
   by('[data-redo]').disabled=!redo.length
   by('.event-fields span').textContent=plan.guests||plan.date?[dateLabel(plan.date),plan.guests&&plan.guests+' guests'].filter(Boolean).join(' · '):'Date & guests'
   if(tab==='rooms'){
     paintRooms(ids)
     if(!navigator.connection?.saveData){
       const warm=()=>{if(d.open&&tab==='rooms'&&mode==='overview')paintSpatial(selection(plan))}
       if(window.requestIdleCallback)requestIdleCallback(warm,{timeout:580})
       else setTimeout(warm,180)
     }
   }
   if(tab==='building')paintSpatial(ids)
   if(tab==='order')paintSchedule()
   drawSummary(ids)
 }
 function preview(){
   const clip=by('.desk-bed')
   if(!plan.entries.length)page(tab==='building'?'rooms':'building')
   else if(tab==='order'&&plan.entries.length)brief('team',by('[data-mobile]'))
   else clip.scrollTo({top:clip.scrollHeight,behavior:'instant'})
 }
 function updated(event){
   if(event.key===key||event.key===null){
    if(base.raw===readEvent().raw)return
    stale=true
    by('.desk-saved').textContent='Draft changed in another tab · No booking made'
    feedback('A newer draft is open in another tab. Reload before editing.',true)
   }
 }
 by('[data-clear]').onclick=()=>window.confirm('Remove every room and activity? Event details stay in your draft. You can undo this.')&&change({...plan,entries:[]},'Room selection cleared')
 by('[data-undo]').onclick=()=>step(undo,redo)
 by('[data-redo]').onclick=()=>step(redo,undo)
 for(const b of all('[data-page]'))b.onclick=()=>{page(b.dataset.page);by('.desk-bed').scrollTop=0}
 for(const b of all('[data-set]'))b.onclick=()=>preset(b.dataset.set)
 for(const b of all('[data-details],[data-title]'))b.onclick=details
 by('[data-all]').onclick=()=>preset('all')
 by('[data-mobile]').onclick=preview
 const select=by('.desk-guide select')
 select.value=format
 select.onchange=()=>{format=select.value;paintRooms(selection(plan))}
 by('.desk-side').insertAdjacentHTML('beforeend','<div class="desk-quality"><label>3D detail <select aria-label="3D detail"><option value="auto">Automatic</option><option value="light">Light</option><option value="full">Full</option></select></label></div>')
 const reset=button('New event','desk-new',()=>{
   if(plan.title||plan.entries.length||plan.date||plan.notes||plan.questions||plan.guests||plan.exclusive){
     if(!window.confirm('Start a new event on this device? This replaces the current draft. Copy or print a brief first if you need to keep it.'))return
     if(change(cleanPlan({draftId:crypto.randomUUID()}), 'New event started'))page('rooms')
   }
 })
 by('.desk-quality').append(reset)
 const detail=by('.desk-quality select')
 detail.onchange=()=>{quality=detail.value}
 d.onkeydown=e=>{
   e.stopPropagation()
   if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){
    e.preventDefault()
    if(e.shiftKey)step(redo,undo)
    else step(undo,redo)
   }
 }
 d.onkeyup=e=>e.stopPropagation()
 window.addEventListener('storage',updated)
 document.body.append(d)
 paint()
 d.showModal()
 return new Promise(resolve=>{
  function close(){
   clearTimeout(noteTimer)
   window.removeEventListener('storage',updated)
   d.close();d.remove();resolve()
  }
  function back(){
    if(source)close()
    else if(base.available)location.assign('./index.html?view=arrival')
    else feedback('Storage is unavailable. Copy the brief before leaving.',true)
  }
  by('[data-watch]').onclick=back
  d.oncancel=e=>{
    e.preventDefault()
    if(source)close()
    else if(tab!=='rooms')page('rooms')
  }
 })
}

