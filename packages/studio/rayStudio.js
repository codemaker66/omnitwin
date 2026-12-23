import {defaultPlace,tabletop} from './tableCameras.js'
// The private desktop companion is opt-in and accepts only local scene data.
const api='/api/ray'
const headers={'X-Venviewer':'render'}
const names={proof:'preview',full:'4K',fine:'fine 4K'}
const $=id=>document.getElementById(id)
const wait=()=>new Promise(resolve=>setTimeout(resolve,660))

export function rayStudio({snapshot,notice}){
 const dialog=$('rt'),launch=$('rayTrace')
 if(location.origin!=='http://127.0.0.1:48932')return {enable(){},open:false}
 const image=$('rtImage'),progress=dialog.querySelector('progress'),start=$('rtStart'),zoom=$('rtZoom')
 const activity=$('busy').firstElementChild.cloneNode(true)
 for(const node of activity.querySelectorAll('[id]'))node.removeAttribute('id')
 $('rtActivity').append(activity)
 const label=activity.querySelector('.vv-activity-status__label')
 let selected,active=null,enabled=false,available=false,photo=null,point=null
 function enable(on){enabled=on;launch.hidden=!(on&&available)}
 fetch(api,{cache:'no-store'}).then(r=>r.ok?r.json():null).then(v=>{
   available=v?.ready===true;enable(enabled)
 }).catch(()=>enable(false))

 function page(section){
   for(const id of ['rtProgress','rtPhoto','rtError','rtOptions'])$(id).hidden=id!==section
   const viewing=section==='rtPhoto'
   dialog.classList.toggle('viewing',viewing)
   $('rtTitle').textContent=viewing?'Rendered photograph':section==='rtProgress'?'Tracing light':section==='rtError'?'Render interrupted':'Ray trace'
   $('rtClose').hidden=section==='rtProgress'
 }
 function setZoom(on){
   zoom.setAttribute('aria-pressed',String(on))
   zoom.textContent=on?'Fit image':'Actual size'
   dialog.classList.toggle('zoomed',on)
   const f=image.parentElement
   if(on){
     f.scrollLeft=(point?.x??.5)*image.clientWidth-f.clientWidth/2
     f.scrollTop=(point?.y??.5)*image.clientHeight-f.clientHeight/2
   }
   point=null
 }
 function release(){
   setZoom(false)
   image.removeAttribute('src')
   $('rtSave').removeAttribute('href')
   if(photo)URL.revokeObjectURL(photo)
   photo=null
 }
 const tier=()=>dialog.querySelector('input[name="rtTier"]:checked').value
 const lens=$('rtLens'),seat=$('rtTable')
 const shotLabel=()=>lens.value?lens.selectedOptions[0].textContent+' · '+seat.selectedOptions[0].textContent:selected.shotName
 function title(){
   const {roomName,job:{at}}=selected
   const time=[Math.floor(at.minutes/60),at.minutes%60].map(n=>String(n).padStart(2,'0')).join(':')
   $('rtLocation').textContent=roomName+' · '+shotLabel()+' · '+time+(selected.job.rehearsal===undefined?'':' · '+selected.job.rehearsal.toFixed(1)+' s')
 }
 dialog.onchange=e=>{
    if(e.target===lens){
       if(lens.value&&seat.disabled)seat.value=String(defaultPlace(lens.value))
       seat.disabled=!lens.value
    }
    title()
    start.textContent='Render '+names[tier()]
 }
 function options(){
   release()
   page('rtOptions')
   if(dialog.open)dialog.querySelector('input:checked').focus()
 }
 launch.onclick=()=>{
   try{selected=snapshot()}catch(e){notice(e.message);return}
   const {job}=selected
   const canFrame=job.room==='grand-hall'&&job.linen&&job.layout?.length===8
   $('rtFraming').hidden=!canFrame
   $('rtExplain').hidden=canFrame
   seat.replaceChildren()
   if(canFrame) job.layout.forEach((_,i)=>seat.add(new Option('Table '+String(i+1).padStart(2,'0'),String(i))))
   lens.value=''
   seat.disabled=true
   seat.selectedIndex=-1
   options()
   title()
   dialog.showModal()
 }
 function fail(reason){
   page('rtError')
   $('rtError').querySelector('p').textContent=reason
   $('rtRetry').focus()
 }
 async function request(path,init={}){
   const response=await fetch(path,{...init,cache:'no-store',signal:AbortSignal.timeout(18000)})
   if(!response.ok){
     const data=await response.json().catch(()=>null)
     throw Error(data?.error||'The local renderer is unavailable. Check that it is running.')
   }
   return response
 }
 async function cancel(){
   const run=active
   if(!run||run.stop)return
   run.stop=true
   $('rtCancel').disabled=true
   label.textContent='Stopping the render…'
   try{
     const ref=await run.submitted
     if(ref)await request(ref,{method:'DELETE',headers})
     if(run===active){active=null;options()}
   }catch{
     if(run===active){active=null;fail('Could not confirm cancellation. Check the local renderer before restarting.')}
   }
 }
 dialog.oncancel=e=>{if(active){e.preventDefault();cancel()}}
 dialog.onclose=()=>{release();selected=null}
 $('rtCancel').onclick=cancel
 $('rtClose').onclick=()=>dialog.close()
 $('rtRetry').onclick=$('rtAgain').onclick=options
 zoom.onclick=()=>setZoom(!dialog.classList.contains('zoomed'))
 image.onclick=e=>{
   const box=image.getBoundingClientRect()
   point={x:(e.clientX-box.x)/box.width,y:(e.clientY-box.y)/box.height}
   zoom.click()
 }
 window.addEventListener('pagehide',()=>{
    if(active?.path)fetch(active.path,{method:'DELETE',keepalive:true,headers}).catch(()=>{})
 })
 start.onclick=async()=>{
   if(active||!selected)return
   const run={stop:false}
   active=run
   const job={...tabletop(selected.job,lens.value,Number(seat.value)),quality:tier()}
   const current=()=>active===run&&!run.stop
   {progress.removeAttribute('value');progress.removeAttribute('aria-valuetext')}
   page('rtProgress')
   $('rtCancel').disabled=false
   $('rtCancel').focus()
   label.textContent='Preparing '+selected.roomName+'…'
   try{
     run.submitted=request(api,{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(job)})
        .then(r=>r.json()).then(({id})=>api+'/'+encodeURIComponent(id))
     run.path=await run.submitted
     while(current()){
       const result=await (await request(run.path)).json()
       if(!current())return
       if(result.state==='failed'||result.state==='cancelled')throw Error(result.message)
       if(result.state==='done'){
         const response=await request(run.path+'/image')
         const blob=await response.blob()
         if(!current())return
         photo=URL.createObjectURL(blob)
         image.alt=selected.roomName+' · '+shotLabel()
         image.src=photo
         await image.decode()
         if(!current())return
         const save=$('rtSave')
         save.download=['Venviewer',job.room,lens.value?lens.value+'-table-'+(Number(seat.value)+1):job.shot,job.at.date,[Math.floor(job.at.minutes/60),job.at.minutes%60].map(n=>String(n).padStart(2,'0')).join(''),job.quality].join('-')+'.png'
         save.href=photo
         $('rtResult').textContent=[image.naturalWidth+' × '+image.naturalHeight,result.device,
            result.seconds?Math.round(result.seconds)+' s in Blender':''].filter(Boolean).join(' · ')
         page('rtPhoto')
         active=null;save.focus()
         return
       }
       const sampled=result.message==='Tracing light'&&result.total>0
       const tile=result.tiles>1?' · Tile '+result.tile+' of '+result.tiles:''
       const info=sampled?tile+' · '+result.sample+' / '+result.total+' samples':''
       if(sampled){
         progress.max=result.tiles||1
         progress.value=(result.tile||1)-1+result.sample/result.total
         progress.setAttribute('aria-valuetext',result.message+info)
       }
       else {progress.removeAttribute('value');progress.removeAttribute('aria-valuetext')}
       const msg=result.message+info
       if(label.textContent!==msg)label.textContent=msg
       await wait()
     }
   }catch(e){
     if(!current())return
     if(run.path)fetch(run.path,{method:'DELETE',headers}).catch(()=>{})
     active=null
     fail(e instanceof TypeError?'Connection lost. Check the local renderer and try again.':e.message)
   }
 }
 return {enable,get open(){return dialog.open}}
}
