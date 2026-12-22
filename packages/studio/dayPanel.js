import {sunAt,todayLondon} from './sun.js'
import {illumination,backdrop,skyKey} from './weather.js'
import {treatment,windowsFor} from './dressings.js'
const $=id=>document.getElementById(id)
const pad=n=>String(n).padStart(2,'0')
export const hhmm=m=>pad(Math.floor(m/60))+':'+pad(m%60)
const parse=t=>/^([01]\d|2[0-3]):[0-5]\d$/.test(t)?Number(t.slice(0,2))*60+Number(t.slice(-2)):NaN
const stamp=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',timeZone:'UTC'})
const saved='vv:trades-hall:10:lighting'
const set=(btn,on)=>btn.setAttribute('aria-pressed',String(on))
export function dayPanel({state,plannedDate,data,view,icon,closeRooms,notice,persist,relist}){
 let at,light,held=false,active=false,currentRoom,sliderFrame=0
 const side=()=>innerWidth>=800||innerWidth>=560&&innerHeight<=540
 const panel=$('dayPanel'),range=$('minute'),date=$('eventDate'),clock=$('eventClock')
 let changed,visibility
 let prior
 try{prior=JSON.parse(localStorage.getItem(saved)??localStorage.getItem('vv:trades-hall:09:lighting'))}catch{}
 let sky=skyKey(prior?.sky)
 const choose=$('skyChoice')
 choose.value=sky
 choose.onchange=()=>{sky=skyKey(choose.value);light=illumination(at,sky);sync();remember()}
 // A pull is an explicit preview. This preference is independent of
 // automatic camera moves and is never baked into the venue's event data.
 const selector=$('clothMotion'),motionKey='vv:trades-hall:window-motion'
 const valid=v=>['natural','gentle','instant'].includes(v)
 const clothMotion=()=>valid(selector?.value)?selector.value:'natural'
 if(selector){
   let value=null
   try{value=localStorage.getItem(motionKey)}catch{}
   selector.value=valid(value)?value:'natural'
   selector.onchange=()=>{
     try{localStorage.setItem(motionKey,clothMotion())}
     catch{notice('Window motion applies for this visit.')}
     if(clothMotion()==='instant'&&state.mode==='room')view()?.applyCurtains(state.active,openings[state.active],true)
     updateWindows()
   }
 }
 const openings=state.openings={}
 for(const id of Object.keys(data)){
   openings[id]=windowsFor(id).map((w,i)=>{
     const n=prior?.openings?.[id]?.[i]
     return Number.isFinite(n)&&n>=0&&n<=1?n:w.initial
   })
 }
 const stop=()=>state.mode==='room'?state.stops.find(s=>s.id===state.active):undefined
 function remember(){
   const {minutes,date,fold}=at
   try{localStorage.setItem(saved,JSON.stringify({date,minutes,fold,openings,sky}))}
   catch{notice('Lighting changes last until you leave this page.')}
 }
 function orderStops(){
   const utc=new Map(state.stops.map(item=>[item,sunAt(at.date,parse(item.time),item.fold||0).utcMs]))
   state.stops.sort((a,b)=>utc.get(a)-utc.get(b))
 }
 function localLabel(item){
    if(item.pending)return 'Time open'
    const time=sunAt(at.date,parse(item.time),item.fold||0)
    return item.time+(time.ambiguous?' '+time.zone:'')
 }
 function schedule(){
   const item=stop()
   $('scheduleTime').hidden=state.mode!=='room'
   $('recall').hidden=!item||!!item.pending
   if(!item){
     $('applyTime').disabled=false
     $('applyTime').textContent='Add to event · '+hhmm(at.minutes)+' '+at.zone
     return
   }
   const equal=!item.pending&&hhmm(at.minutes)===item.time&&(!at.ambiguous||(item.fold||0)===at.fold)
   $('recall').textContent='Event · '+localLabel(item)
   $('recall').title='Preview this room at its scheduled time'
   $('recall').disabled=equal
   $('applyTime').disabled=equal
   $('applyTime').textContent=equal?'Scheduled':'Set event time'
 }
 function colours(){
   const house=state.mode==='building'||state.mode==='floor'
   const [a,b,c]=backdrop(light,house)
   document.body.classList.toggle('afterDark',light.night>.46)
   $('stage').parentElement.style.background='radial-gradient(ellipse at 43% 29%, '+a+', '+b+' '+(house?'35':'65')+'%, '+c+' 105%)'
   document.body.style.setProperty('--dusk',String(light.night))
 }
 function sync(scrubbing=false){
   date.value=at.date;clock.value=hhmm(at.minutes);range.value=at.minutes
   $('fold').hidden=!at.ambiguous
   Array.from($('fold').children).forEach((b,i)=>set(b,i===at.fold))
   $('clockZone').textContent='Glasgow · '+at.zone
   const name=at.geometric< -6?'Night':at.geometric< -4?'Twilight':at.geometric<=6?'Golden hour':'Daylight'
   $('lightName').textContent=name
   const label=clock.value+' '+at.zone+' · '+stamp.format(new Date(at.date+'T12:00:00Z'))
   const glyph=at.geometric< -4?'moon':'day'
   const dress=state.mode==='room'&&openings[state.active].length
   const title='Lighting'+(dress?' and '+treatment(state.active)+'s':'')+' · '+label
   for(const b of [$('light'),$('clock')]){
     b.setAttribute('aria-label',title)
     b.title=title
     b.replaceChildren(icon(glyph),document.createTextNode(clock.value))
   }
   const short=document.createElement('span')
   short.textContent=stamp.format(new Date(at.date+'T12:00:00Z'))
   $('clock').append(short)
   const caption=document.createElement('span')
   caption.className='quickLight'
   caption.textContent='Lighting'
   $('clock').append(caption)
   range.setAttribute('aria-valuetext',label+' · '+name)
   $('sunrise').textContent=hhmm(at.sunrise)
   $('sunset').textContent=hhmm(at.sunset)
   const colour=(time,c)=>c+' '+(Math.max(0,Math.min(1439,time))/14.39)+'%'
   range.style.setProperty('--sky','linear-gradient(to right,#122a40,'+
      [colour(at.dawn-29,'#1e3853'),colour(at.dawn,'#805773'),colour(at.sunrise,'#e1935c'),colour(at.morningEnd,'#ffdb87'),colour(at.noon,'#a7cee1'),colour(at.eveningStart,'#ffcf6d'),colour(at.sunset,'#e68150'),colour(at.dusk,'#895774'),colour(at.dusk+29,'#22395c')].join(',')+',#152d40)')
   const presets={noon:at.noon,honey:Math.round((at.eveningStart+at.sunset)/2),night:Math.min(1439,at.dusk+42)}
   for(const [id,m] of Object.entries(presets)){
     const b=$(id)
     b.title=hhmm(m)+' Glasgow time'
     b.onclick=()=>{setTime(at.date,m);remember()}
     set(b,at.minutes===m)
   }
   colours();schedule()
   view()?.tune(light,scrubbing);changed?.()
 }
 function setTime(day,minute,fold=0,fromSlider=false){
   let next
   try{next=sunAt(day,minute,fold)}
   catch(e){
     if(e.code==='GAP'&&fromSlider){
       next=sunAt(day,minute>=at.minutes?120:59)
     }else{
       $('clockWarning').textContent=e.message
       $('clockWarning').hidden=false
       date.value=at.date;clock.value=hhmm(at.minutes)
       return false
     }
   }
   if(next.date!==at.date)for(const item of state.stops){
     try{sunAt(next.date,parse(item.time),item.fold||0)}
     catch(e){
       date.value=at.date;clock.value=hhmm(at.minutes)
       $('clockWarning').textContent=data[item.id].name+' is set to '+item.time+'. '+e.message
       $('clockWarning').hidden=false
       return false
     }
   }
   $('clockWarning').hidden=true
   const changed=next.date!==at.date
   at=next;light=illumination(at,sky)
   if(changed){orderStops();relist()}
   sync(fromSlider);return true
 }
 function aperture(b,value){
   const percent=Math.round(value*100)
   if(b.windowPercent===percent)return
   b.windowPercent=percent
   b.style?.setProperty?.('--gap',(41-percent*.34).toFixed(2)+'%')
   b.style?.setProperty?.('--drop',(95-percent*.9).toFixed(1)+'%')
 }
 function clothFrame(d){
   if(!active||state.mode!=='room'||d.id!==currentRoom)return
   const controls=$('bays').children
   for(let j=0;j<d.cloth.length;j++)if(controls[j])aperture(controls[j],d.cloth[j].value)
 }
 function updateWindows(keepPose=false){
   const id=state.active,room=state.mode==='room',list=openings[id]
   const type=treatment(id)
   $('drapes').hidden=!room||!list.length
   if(!room||!list.length)return
   $('treatment').textContent=type==='blind'?'Blinds':'Curtains'
   const cnt=list.filter(n=>n>.49).length
   $('foldCount').textContent=cnt+' of '+list.length+' open'
   const bays=$('bays')
   bays.classList?.toggle('rollers',type==='blind')
   if(currentRoom!==id){
     currentRoom=id;bays.replaceChildren()
     for(const [i,v] of list.entries()){
       const button=document.createElement('button')
       button.onclick=()=>toggle(id,i)
       button.textContent=String(i+1).padStart(2,'0')
       bays.append(button)
     }
   }
   Array.from(bays.children).forEach((b,i)=>{
     set(b,list[i]>.49)
     if(!keepPose||b.windowPercent===undefined)aperture(b,list[i])
     b.title=(list[i]>.49?'Close ':'Open ')+(type==='blind'?'blind ':'curtains ')+(i+1)
     b.setAttribute('aria-label',b.title)
   })
   $('openAll').disabled=list.every(n=>n===1)
   $('closeAll').disabled=list.every(n=>n===0)
 }
 function change(id,i,value){
   $('clockWarning').hidden=true
   if(!id||id!==state.active||state.mode!=='room')return
   if(i<0)openings[id].fill(value);else openings[id][i]=value
   view()?.applyCurtains(id,openings[id],false,clothMotion());remember();updateWindows(clothMotion()!=='instant');changed?.()
   $('dayNotice').textContent=(i<0?'All windows':'Window '+(i+1))+(value?' open':' closed')
 }
 function toggle(id,i){change(id,i,openings[id][i]>.49?0:1)}
 function show(on){
   if(on)closeRooms()
   active=on;panel.hidden=!on
   document.body.classList.toggle('sky-open',on)
   for(const b of [$('clock'),$('light')])b.setAttribute('aria-expanded',String(on))
   if(on){sync();updateWindows();panel.scrollTop=0;$('shutPanel').focus?.({preventScroll:true})}
   visibility?.(on);view()?.refresh()
 }
 $('clock').onclick=$('light').onclick=()=>show(!active)
 function dismiss(){show(false);$(document.body.classList.contains('clean')?'light':'clock').focus({preventScroll:true})}
 $('shutPanel').onclick=dismiss
 $('openAll').onclick=()=>change(state.active,-1,1)
 $('closeAll').onclick=()=>change(state.active,-1,0)
 date.onchange=()=>{if(setTime(date.value,at.minutes,at.fold))remember()}
 clock.onchange=()=>{if(setTime(at.date,parse(clock.value),at.fold))remember()}
 range.oninput=()=>{
    if(sliderFrame)return
    sliderFrame=requestAnimationFrame(()=>{sliderFrame=0;setTime(at.date,+range.value,at.fold,true)})
 }
 range.onchange=()=>{cancelAnimationFrame(sliderFrame);sliderFrame=0;setTime(at.date,+range.value,at.fold,true);remember()}
 Array.from($('fold').children).forEach((b,i)=>b.onclick=()=>{setTime(at.date,at.minutes,i);remember()})
 $('recall').onclick=()=>follow(stop())
 $('applyTime').onclick=()=>{
    const id=state.active
    if(state.mode!=='room'||!Object.hasOwn(data,id))return
    let item=stop()
    if(!item){
      item={id,use:data[id].use}
      state.stops.push(item)
    }
    $('clockWarning').hidden=true
    delete item.pending;item.time=hhmm(at.minutes);item.fold=at.fold
    orderStops()
    notice(data[item.id].name+' scheduled for '+item.time+' '+at.zone)
    persist(at.date);remember();relist();schedule()
 }
 function follow(item){
   if(item&&!item.pending&&setTime(at.date,parse(item.time),item.fold||0))remember()
 }
 try{at=sunAt(prior.date,prior.minutes,prior.fold)}catch{at=sunAt(todayLondon(),780)}
 if(plannedDate&&plannedDate!==at.date){
   try{at=sunAt(plannedDate,at.minutes,at.fold)}catch{at=sunAt(plannedDate,780)}
 }
 light=illumination(at,sky)
 // Older saved events did not validate the missing local hour at the March transition.
 try{orderStops()}catch{
    at=sunAt(at.date.slice(0,4)+'-01-01',780);light=illumination(at,sky);orderStops()
    $('clockWarning').textContent='One of the saved times falls in the spring clock change. Choose the event date again.'
    $('clockWarning').hidden=false
 }
 return {toggle,show,dismiss,follow,remember,orderStops,localLabel,clothMotion,clothFrame,
  watch(fn,visible){changed=fn;visibility=visible},
  recall(record){
    const previous=sky;sky=skyKey(record.sky)
    if(!setTime(record.date,record.minutes,record.fold)){sky=previous;notice($('clockWarning').textContent);return false}
    choose.value=sky
    return true
  },
  get active(){return active},get at(){return {...at,sky}},
  validate(time,fold=0){try{return sunAt(at.date,parse(time),fold)}catch(e){notice(e.message);return null}},
  refresh(){sync();updateWindows()},
  width:()=>active&&side()?panel.offsetWidth:0,
  inset:()=>active&&!side()?Math.max(0,panel.offsetHeight-$('stage').parentElement.getBoundingClientRect().bottom+innerHeight):0
 }
}
