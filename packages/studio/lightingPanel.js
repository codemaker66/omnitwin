import {fixtures} from './fixtures.js'
import {cueBook} from './cues.js'
import {hhmm} from './dayPanel.js'
import {sunAt} from './sun.js'

const $=id=>document.getElementById(id)
const element=(tag,css,text)=>{
 const node=document.createElement(tag)
 if(css)node.className=css
 if(text!==undefined)node.textContent=text
 return node
}
const press=(b,on)=>b.setAttribute('aria-pressed',String(on))
const label=(b,name)=>{b.title=name;b.setAttribute('aria-label',name)}
const pct=value=>Math.round(value*100)+'%'
const dayStamp=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'})
const dateText=at=>dayStamp.format(new Date(at.date+'T12:00:00Z'))
const groups={pendant:'Pendants',wall:'Lamps',cove:'Architectural'}

export function lightingPanel({state,data,view,daylight,icon,notice}){
 const lights=state.lights=Object.fromEntries(Object.keys(data).map(id=>[id,fixtures[id].map(f=>
    f.initial??(f.kind==='pendant'?.82:f.kind==='wall'?.76:f.r[0]===0?.43:.61)
 )]))
 const hidden=new Set()
 let storage=null
 try{storage=localStorage}catch{}
 const book=cueBook({storage,lights,openings:state.openings,notice})
 const dock=$('lightDock'),halo=$('lightHalo'),panel=$('dayPanel')
 let page='day',marked=-1,solo=null,sliders=[],activeKey=null,confirmDelete=null
 let currentRoom=null,filter='all',lastMode=null
 const all=id=>lights[id].map((_,i)=>i)
 const on=(id,i)=>lights[id][i]>0
 const mean=(id,indices)=>indices.reduce((s,i)=>s+lights[id][i],0)/indices.length
 function hint(id,i){
   return fixtures[id][i].name+' · '+(on(id,i)?pct(lights[id][i]):'Off')
 }
 function mark(){
   const pos=marked<0?null:view()?.anchor(marked)
   halo.hidden=!pos
   if(pos)halo.style.transform='translate('+pos[0].toFixed(1)+'px,'+pos[1].toFixed(1)+'px) translate(-50%,-50%)'
 }
 function highlight(i){
   marked=i;mark()
   for(const s of sliders)s.node.classList.toggle('chosen',s.index===i&&i>=0)
 }
 function hide(){dock.hidden=true;solo=null;highlight(-1)}
 $('hideDock').onclick=hide
 function syncLights(){
   const id=state.active
   if(currentRoom===id&&daylight.active&&page==='lamps'){
     $('onCount').textContent=lights[id].filter(Boolean).length+' of '+lights[id].length+' on'
     for(const row of sliders)row.sync()
   }
   solo?.sync()
 }
 function setLevels(id,indices,value,instant=false,write=true){
   if(id!==state.active||state.mode!=='room')return
   for(const i of indices)lights[id][i]=value??book.last(id,i)
   view()?.lightLevels(id,lights[id],instant)
   if(write)book.remember()
   syncLights()
   updateStageButton()
 }
 function toggle(id,indices){
   const wasOn=indices.some(i=>on(id,i))
   setLevels(id,indices,wasOn?0:null)
 }
 function slider(id,name,indices,index){
   const node=element('div','dimmer')
   const power=element('button','power'),copy=element('label','levelName',name)
   power.append(icon('power'))
   const range=element('input','level')
   range.type='range';range.min=0;range.max=100;range.step=1
   range.id=(index===-2?'direct':index<0?'master':'level'+index)+'Dimmer'
   range.setAttribute('aria-label',name+' brightness')
   copy.htmlFor=range.id
   const readout=element('span','readout')
   const markIndex=index===-2?indices[0]:index
   power.onclick=()=>{highlight(markIndex);toggle(id,indices)}
   range.oninput=()=>{highlight(markIndex);setLevels(id,indices,+range.value/100,true,false)}
   range.onchange=()=>book.remember()
   if(index>=0){
     node.onpointerenter=()=>highlight(index)
     node.onpointerleave=()=>highlight(-1)
     node.onfocusin=()=>highlight(index)
     node.onfocusout=()=>highlight(-1)
   }
   node.append(power,copy,readout,range)
   function sync(){
     const value=mean(id,indices),amount=pct(value),on=value>0
     press(power,on)
     label(power,(on?'Turn off ':'Turn on ')+name)
     readout.textContent=on?amount:'Off'
     range.value=Math.round(value*100);range.style.setProperty('--fill',amount)
     range.setAttribute('aria-valuetext',on?amount:'Off')
   }
   sync()
   return {node,sync,index}
 }
 function buildLights(){
   const id=currentRoom=state.active
   $('votiveField').hidden=id!=='grand-hall'
   const list=fixtures[id],kinds=Object.keys(groups).filter(k=>list.some(f=>f.kind===k))
   $('roomLights').textContent=data[id].name
   const pills=$('groups')
   pills.replaceChildren();pills.hidden=kinds.length<2
   const shown=all(id).filter(i=>filter==='all'||list[i].kind===filter)
   for(const kind of ['all',...kinds]){
     const pill=element('button','',kind==='all'?'All':groups[kind])
     press(pill,filter===kind)
     pill.onclick=()=>{filter=kind;highlight(-1);buildLights();pills.children[['all',...kinds].indexOf(kind)].focus({preventScroll:true})}
     pills.append(pill)
   }
   const head=slider(id,filter==='all'?'Whole room':groups[filter],shown,-1)
   sliders=[head]
   $('roomSlider').replaceChildren(head.node)
   const channels=$('channels');channels.replaceChildren()
   for(const i of shown){
     const row=slider(id,list[i].name,[i],i)
     sliders.push(row);channels.append(row.node)
   }
   const sight=$('pendantSight')
   sight.hidden=!['grand-hall','saloon','lady','deacon','robert-adam'].includes(id)||document.body.classList.contains('walking')
   const visible=!hidden.has(id)
   press(sight,visible);sight.replaceChildren(icon('eye'),visible?'Hide chandeliers in this view':'Show chandeliers in this view')
   sight.title='Only affects visibility in the cutaway. Illumination stays the same.'
   sight.onclick=()=>{
     if(visible)hidden.add(id);else hidden.delete(id)
     view().showOverhead(id,!visible)
     highlight(-1);buildLights()
   }
   syncLights()
 }
 function tap(id,index){
   if(id!==state.active||state.mode!=='room')return
   toggle(id,[index])
   if(daylight.active){
     filter='all';tab('lamps')
     const row=sliders.find(x=>x.index===index)
     row?.node.scrollIntoView({block:'nearest'})
   }else{
     solo=slider(id,fixtures[id][index].name,[index],-2)
     $('solo').replaceChildren(solo.node)
     dock.hidden=false
   }
   highlight(index)
 }
 function tab(name){
   if(state.mode!=='room'&&name==='lamps')name='day'
   page=name;hide()
   $('lampsTab').hidden=state.mode!=='room'
   for(const key of ['day','lamps','cues','look']){
     $(key+'Page').hidden=key!==name
     press($(key+'Tab'),key===name)
   }
   if(name==='lamps')buildLights()
   if(name==='cues')showStages()
   if(name==='look')$('lookPage').dispatchEvent(new Event('openstudio'))
   panel.scrollTop=0
   view()?.refresh()
 }
 for(const key of ['day','lamps','cues','look'])$(key+'Tab').onclick=()=>tab(key)
 function open(name){if(!daylight.active)daylight.show(true);tab(name)}
 $('stageList').onclick=()=>open('cues')
 $('moreLights').onclick=()=>open('lamps')
 $('cueTime').onclick=()=>tab('day')

 const title=$('cueName')
 const zone=s=>sunAt(s.date,s.minutes,s.fold).zone
 function updateStageButton(){
   const stage=book.find(activeKey),dirty=stage&&!book.matches(activeKey,daylight.at)
   $('stageList').classList.toggle('hasStage',!!stage)
   $('stageList').title=stage?stage.name+(dirty?' · unsaved changes':''):'Save lights and curtains by event stage'
   $('stageList').setAttribute('aria-label',stage?'Stages · '+$('stageList').title:'Stages')
   $('stageLabel').textContent=stage&&innerWidth>=950?stage.name+(dirty?' •':''):'Stages'
   $('updateCue').hidden=!stage
   $('updateCue').disabled=!stage||!dirty&&title.value.trim()===stage.name
   $('newCue').textContent=stage?'Save as new':'Save stage'
   $('newCue').disabled=!!stage&&title.value.trim()===stage.name
   $('cueTime').textContent=hhmm(daylight.at.minutes)+' '+daylight.at.zone
   $('cueIntro').textContent=dirty?'Changes to “'+stage.name+'” are in preview. Update this stage or save a new one.':dateText(daylight.at)+' · Saves the weather, lights and curtains across all ten spaces.'
 }
 function save(update){
   const name=title.value.trim()
   if(!name){title.focus();notice('Give this stage a name.');return}
   if(!update&&book.find(activeKey)?.name===name){if(!$('updateCue').disabled)save(true);return}
   const args=[name,daylight.at,state.active]
   const stage=update?book.update(activeKey,...args):book.save(...args)
   if(!stage)return
   title.value=stage.name;activeKey=stage.key;confirmDelete=null
   showStages()
   notice((book.temporary?'Kept for this visit · ':update?'Updated · ':'Saved · ')+stage.name)
 }
 $('saveCue').onsubmit=e=>{e.preventDefault();save(false)}
 $('updateCue').onclick=()=>save(true)
 title.oninput=updateStageButton
 title.onfocus=()=>{if(title.value===book.find(activeKey)?.name)title.select()}
 function recall(key){
   const next=book.find(key)
   if(!next||!daylight.recall(next))return false
   const stage=book.load(key)
   if(!stage)return false
   hide();activeKey=key;title.value=stage.name;confirmDelete=null
   const model=view()
   for(const [id,values] of Object.entries(lights)){
      model?.lightLevels(id,values)
      model?.applyCurtains(id,state.openings[id])
   }
   daylight.refresh();daylight.remember();book.remember()
   showStages()
   return true
 }
 function showStages(){
   const list=$('cueList'),items=book.list()
   updateStageButton()
   $('cueCount').textContent=String(items.length)
   $('storageNote').textContent=book.temporary?'Storage unavailable. Changes last for this visit.':'Saved in this browser. Choose a stage to recall the whole building in your current view.'
   list.replaceChildren()
   for(const stage of items){
     const row=element('div','stageItem')
     const use=element('button','cue')
     const text=element('span')
     text.append(element('b','',stage.name),element('small','',dateText(stage)+' · '+data[stage.id].name))
     use.append(element('time','',hhmm(stage.minutes)),text)
     label(use,'Recall '+stage.name+' · '+hhmm(stage.minutes)+' '+zone(stage))
     press(use,stage.key===activeKey&&book.matches(activeKey,daylight.at))
     use.onclick=()=>{
       if(recall(stage.key)){
         const restored=list.querySelector('[aria-pressed=true]')
         restored?.focus({preventScroll:true})
       }
     }
     const del=element('button','remove')
     label(del,'Remove '+stage.name);del.append(icon('bin'))
     del.onclick=()=>{confirmDelete=stage.key;showStages();list.querySelector('.keep')?.focus()}
     if(confirmDelete===stage.key){
       const cancel=element('button','keep','Cancel'),remove=element('button','danger','Remove')
       remove.onclick=()=>{
         if(!book.remove(stage.key))return
         if(activeKey===stage.key){activeKey=null;title.value=''}
         confirmDelete=null;showStages();title.focus()
       }
       cancel.onclick=()=>{confirmDelete=null;showStages()}
       row.append(element('b','verify','Remove “'+stage.name+'”?'),cancel,remove)
     }else row.append(use,del)
     list.append(row)
   }
 }
 function follow(item){
   const matches=book.list().filter(s=>s.id===item.id&&s.date===daylight.at.date&&hhmm(s.minutes)===item.time&&(!daylight.validate(item.time,item.fold)?.ambiguous||s.fold===item.fold))
   return matches.length===1&&recall(matches[0].key)
 }
 daylight.watch(()=>{
   updateStageButton()
   if(currentRoom!==state.active||lastMode!==state.mode){
     lastMode=state.mode;currentRoom=state.active;filter='all';hide()
     if(daylight.active)tab(page)
   }
 },on=>{
   hide();confirmDelete=null
   if(on){filter='all';tab('day')}
 })
 updateStageButton()
 return {tap,hint,hide,mark,follow}
}
