'use strict'
const $=id=>document.getElementById(id)
const closeups=[
 ['perlage','Crystal','Crystal by candlelight','23:50',.523,.486,'Look through the stemware at the second place setting. Follow the reflection around each rim.'],
 ['linen4','Linen & china','Linen, gilt and china','23:50',.385,.58,'Look at the woven motif beside the plate and the way the napkin folds around the ring.'],
 ['petal','Garden roses','Garden roses','09:30',.435,.556,'The window light passes through the petal edges and catches the small white flowers.'],
 ['rake4','Oak & brass','Oak in morning light','09:30',.51,.64,'Follow the grain through the reflections beneath the chairs and along the hem.']
]
const inside=[
 ['dinner','Candlelight','Dinner by candlelight','23:50',.46,.45,'Look through the wine glasses at the folds of the linen and the light around each candle.'],
 ['aisle-gold','Aisle','An evening in the hall','23:50',.52,.58,'Follow the light from the pendants across the floor and into the shadows beneath the chairs.'],
 ['dome','Dome','Beneath the dome','23:50',.44,.30,'The central chandelier, the painted shields and the coffers above the Grand Hall.'],
 ['morning','Morning','The morning table','09:30',.5,.5,'Morning light falls through the tall windows. Look at the colour of the shaded side of each rose.'],
 ['entrance','At the door','From the doorway','09:30',.44,.55,'Compare the window light on polished wood with the softer bounce from the walls.']
]
const rooms=[
 ['hall-section','Grand Hall','grand-hall'],['parquet','Saloon','saloon'],['reception','Reception Room'],
 ['robert-adam','Robert Adam Room'],['lady','Lady Convener’s Room'],['deacon','Deacon Convener’s Room'],
 ['north','North Gallery'],['south','South Gallery'],['stairs','Staircase'],['foyer','Entrance foyer']
]
const moments={film:0,detail:1.41,reply:3.05,walk:8.9,night:1.87,hall:8.51}
const cast=[
 ['film','Watch film','The handover','10:00',.5,.5,'The host welcomes her colleague. He responds, turns and walks the aisle. A silent scene in three shots.'],
 ['detail','Host','A welcome at the door','18:00',.51,.33,'Window light picks out the host’s eyes, the sweep of her hair and the edge of her silk scarf.'],
 ['reply','Coordinator','The reply','10:08',.44,.4,'The coordinator responds with a nod and an open hand.'],
 ['walk','Walkthrough','Down the aisle','11:00',.5,.5,'Look at the weight of each step and the shadows where the shoes meet the oak.'],
 ['night','Evening','The evening handover','23:50',.59,.45,'The welcome under the chandeliers, with the tables dressed for dinner.'],
 ['hall','Long view','The scale of the hall','23:50',.54,.53,'Two figures give a sense of the space between the tables beneath the dome.']
].map(([id,label,title,time,x,y,note])=>({id,label,title,time,x,y,note,room:'grand-hall',group:3,movie:id==='film'}))
const list=cast.concat([...closeups,...inside].map(([id,label,title,time,x,y,note],i)=>({
 id,label,title,time,old:id,x,y,note,room:'grand-hall',group:i<closeups.length?0:1
})).concat(rooms.map(([id,label,room=id])=>({
 id,label,title:label,old:id,room,x:.5,y:.5,time:'09:30',group:2,
 note:'Morning light · 21 June 2026 · Glasgow. Select a detail in the image to look closer.'
}))))
const views=$('views'),stage=$('stage'),range=$('track'),compare=$('compare'),zoom=$('zoom')
for(const [i,name] of [[3,'Staff rehearsal'],[0,'Material details'],[1,'Grand Hall'],[2,'Room cutaways']]){
 const group=document.createElement('optgroup')
 group.label=name
 for(const shot of list.filter(s=>s.group===i))group.append(new Option(shot.label,shot.id))
 views.append(group)
}
let swapped=false
const movie=$('take'),resolution=$('quality'),swap=$('switchCast')
function videoLabel(){
 const high=resolution.value==='uhd'
 const file=high?'rehearsal-4K.mp4':'rehearsal.mp4'
 $('place').textContent='Grand Hall  ·  '+current.time+'  ·  '+(high?'4K':'1080p')+'  /  24 fps'
 $('save').href=file
 $('save').download='Trades Hall - The handover '+(high?'4K':'HD')+'.mp4'
 return file
}
resolution.onchange=()=>{
 if(!current.movie)return
 $('note').textContent=current.note
 const seconds=movie.currentTime,resume=!movie.paused
 movie.pause()
 movie.onloadedmetadata=()=>{
    movie.onloadedmetadata=null
    if(!current.movie)return
    movie.currentTime=Math.min(movie.duration,seconds)
    if(resume)movie.play().catch(()=>{})
 }
 movie.src=videoLabel()
}
movie.addEventListener('error',()=>{
 if(current?.movie)$('note').textContent='The player could not open this resolution. Try the other option or save the film to play it locally.'
})
let current,revision=0,detail=false,showing=false
let drag=null,ignoreClick=false
function split(){
 stage.style.setProperty('--pct',range.value+'%')
 range.setAttribute('aria-valuetext',range.value+'% Study 13, '+(100-range.value)+'% Study 14')
}
range.oninput=split
function magnify(value,x=current.x,y=current.y){
 detail=value
 stage.classList.toggle('detail',detail)
 stage.style.setProperty('--x',x*100+'%')
 stage.style.setProperty('--y',y*100+'%')
 stage.style.setProperty('--factor',Math.min(5,Math.max(1.55,3840/stage.clientWidth)))
 zoom.setAttribute('aria-pressed',String(detail))
 $('zm').textContent=detail?'Fit':'Detail'
}
// Translate the origin in both images so the chosen detail stays under
// the pointer. The divider retains its full area for touch and keyboard.
stage.addEventListener('pointerdown',e=>{
 ignoreClick=false
 if(!detail||showing||!e.isPrimary||e.button!==0||e.target!==$('now'))return
 const r=stage.getBoundingClientRect()
 const delta=parseFloat(stage.style.getPropertyValue('--factor'))-1
 drag={id:e.pointerId,px:e.clientX,py:e.clientY,dx:r.width*delta,dy:r.height*delta,
       x:parseFloat(stage.style.getPropertyValue('--x'))/100,y:parseFloat(stage.style.getPropertyValue('--y'))/100}
 e.target.setPointerCapture(e.pointerId)
})
stage.addEventListener('pointermove',e=>{
 if(!drag||drag.id!==e.pointerId||showing||!detail)return
 const x=drag.px-e.clientX,y=drag.py-e.clientY
 if(!ignoreClick&&x*x+y*y<16)return
 ignoreClick=true
 const bound=v=>Math.max(0,Math.min(1,v))
 stage.style.setProperty('--x',bound(drag.x+x/drag.dx)*100+'%')
 stage.style.setProperty('--y',bound(drag.y+y/drag.dy)*100+'%')
})
stage.addEventListener('lostpointercapture',()=>{drag=null})
stage.addEventListener('click',e=>{
 if(ignoreClick){ignoreClick=false;return}
 if(e.target===$('now')&&!zoom.disabled){
  const r=stage.getBoundingClientRect()
  magnify(!detail,(e.clientX-r.x)/r.width,(e.clientY-r.y)/r.height)
 }
})
zoom.onclick=()=>magnify(!detail)
function compareMode(value){
 showing=value
 window.dinnerLights?.split(value)
 compare.setAttribute('aria-pressed',String(value))
 $('split').hidden=!value
 $('note').textContent=value?'Drag the divider or use the arrow keys. Select Detail to see both finishes up close.':current.note
}
function wait(busy){
 $('busy').hidden=!busy
 swap.disabled=compare.disabled=zoom.disabled=busy
 $('save').hidden=busy
}
function read(src){
 const img=new Image()
 img.src=src+'.png'
 return img.decode().then(()=>img)
}
async function show(i,reverse=false){
 const s=list[(i+list.length)%list.length]
 window.dinnerLights?.view(false)
 const token=++revision
 const keepSplit=!!s.old&&showing
 current=s
 views.value=s.id
 const alternate=s.id==='night'||s.id==='walk'
 swapped=alternate&&reverse
 swap.hidden=!alternate
 swap.setAttribute('aria-pressed',String(swapped))
 resolution.hidden=!s.movie
 compare.hidden=!s.old
 compareMode(false)
 magnify(false)
 $('place').textContent=(s.group===2?'Cutaway':'Grand Hall')+'  ·  '+s.time+(s.movie?'  ·  1080p  /  24 fps':'  ·  4K')
 $('title').textContent=s.title
 $('studio').href='../index.html?room='+s.room+(s.group===2?'':s.group===3?'&view=rehearsal&moment='+moments[s.id]+(swapped?'&roles=reversed':''):'&view=inside')
 $('studio').hidden=location.origin!=='http://127.0.0.1:48932'
 $('oops').hidden=true
 if(location.protocol!=='file:')history.replaceState(null,'','#'+s.id)
 const film=$('take')
 film.pause()
 film.hidden=!s.movie
 zoom.hidden=$('now').hidden=!!s.movie
 $('fileType').textContent=s.movie?'Save film':'Save 4K'
 $('fileMini').textContent=s.movie?'MP4':'4K'
 if(s.movie){
   if(film.ended)film.currentTime=0
   videoLabel()
   wait(false)
   return
 }
 wait(true)
 try{
  const img=await read(s.id+(swapped?'-swap':''))
  if(token!==revision)return
  img.id='now';img.draggable=false
  if(alternate)$('note').textContent=s.id==='walk'?((swapped?'The host in green':'The coordinator in navy')+' walks the aisle. Swap roles to check the same step from this camera.'):((swapped?'The coordinator':'The host')+' gives the welcome. Swap roles to see the gesture from the other side.')
  img.alt=s.title+(swapped?' · Roles reversed':'')+(s.group===3?' · Study 15':' · Study 14')
  $('now').replaceWith(img)
  $('save').href=img.src
  $('save').download='Trades Hall - '+s.title+(swapped?' - Roles reversed':'')+'.png'
  $('then').removeAttribute('src')
  wait(false)
  if(keepSplit)await toggle()
  if(token===revision)window.dinnerLights?.view(s.id==='dinner')
 }catch{
  if(token===revision){
   $('busy').hidden=true
   $('oops').hidden=false
  }
 }
}
async function toggle(){
 if(showing){compareMode(false);return}
 const token=revision
 if(!$('then').hasAttribute('src')){
  wait(true)
  try{
   const img=await read('before-'+current.old)
   if(token!==revision)return
   img.id='then'
   img.alt=current.title+' · Study 13'
   $('then').replaceWith(img)
  }catch{
   if(token===revision)$('note').textContent='The earlier render could not open. The new 4K image is still available.'
   return
  }finally{if(token===revision)wait(false)}
 }
 split()
 compareMode(true)
 range.focus({preventScroll:true})
}
swap.onclick=()=>show(views.selectedIndex,!swapped)
compare.onclick=toggle
views.onchange=()=>show(views.selectedIndex)
$('forward').onclick=()=>show(views.selectedIndex+1)
$('back').onclick=()=>show(views.selectedIndex-1)
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'){if(detail)magnify(false);else if(showing){compareMode(false);compare.focus()}return}
 if(e.target===resolution||e.target===$('take')||e.target===views||e.target===range||e.altKey||e.metaKey||e.ctrlKey)return
 if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();show(views.selectedIndex+(e.key==='ArrowRight'?1:-1))}
})
show(Math.max(0,list.findIndex(s=>s.id===location.hash.slice(1))))
