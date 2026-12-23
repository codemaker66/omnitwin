// The rehearsal stays off in a normal plan. Both controls address the
// same cast. Seeking edits neither the event clock nor the saved cues.
const $=id=>document.getElementById(id)
export function rehearsalDesk(view,ui,where,notice){
 const button=$('rehearse'),check=$('staff'),rail=$('sights'),play=$('castPlay')
 const time=$('playTime'),pace=$('playRate'),line=$('playLine')
 const swap=$('swapRoles')
 const stages=rail.querySelector('.beats'),buttons=[...stages.querySelectorAll('button')]
 let label='',active=false,busy=false,stamp=-1
 function set(node,str){if(node.textContent!==str)node.textContent=str}
 function report(state){
   const {enabled,clock,duration,cue,available,playing}=state
   if(enabled!==active){
     active=enabled
     rail.classList.toggle('acting',active)
     $('playhead').hidden=$('handover').hidden=!active
     button.setAttribute('aria-pressed',String(active))
     set(button,active?'End rehearsal':'Rehearse')
     check.checked=active
     stamp=-1
   }
   if(!enabled)return
   if(line.hidden===available){
     line.hidden=stages.hidden=!available
     $('noLane').hidden=available
   }
   if(!available)return
   const pressed=String(state.swapped)
   if(swap.getAttribute('aria-pressed')!==pressed)swap.setAttribute('aria-pressed',pressed)
   if(label!==cue){label=cue;set($('cueLabel'),cue)}
   set(play,playing?'Pause':'Play')
   if(playing&&stamp===Math.floor(clock*24))return
   stamp=Math.floor(clock*24)
   if(+time.max!==duration)time.max=String(duration)
   time.value=String(clock)
   time.style.setProperty('--played',100*clock/duration+'%')
   time.setAttribute('aria-valuetext',cue+', '+clock.toFixed(1)+' seconds')
   set($('playReadout'),clock.toFixed(1)+' / '+duration.toFixed(1)+' s')
 }
 const control=(key,v)=>view.castControl(key,v)
 swap.onclick=()=>{
   control('swap')
   set($('castChange'),view.castStatus().swapped?'The host in green will walk the aisle.':'The coordinator in navy will walk the aisle.')
 }
 play.onclick=()=>control('play',!view.castStatus().playing)
 time.oninput=()=>control('seek',Number(time.value))
 pace.onchange=()=>control('rate',Number(pace.value))
 for(const beat of buttons)beat.onclick=()=>{
    control('mark',beat.dataset.beat)
    where('handover')
    beat.focus({preventScroll:true})
 }
 async function change(enabled,follow){
    if(busy)return
    const status=$('busy').querySelector('.vv-activity-status__label'),text=status.textContent
    busy=true;button.disabled=check.disabled=true
    if(enabled){status.textContent='Preparing the rehearsal…';ui.busy(true);rail.inert=true}
    try{
       const shown=await view.cast(enabled)
       if(shown&&follow)where('handover')
       if(!shown&&($('handover').getAttribute('aria-pressed')==='true'||$('handover').classList.contains('detached')))where('aisle')
       if(enabled&&!shown)notice('Could not load the staff. Try again.')
       check.checked=shown
    }catch(e){
       check.checked=false
       console.error(e)
       notice('Could not load the staff. Try again.')
    }finally{
       if(enabled){status.textContent=text;ui.busy(false);rail.inert=false}
       button.disabled=check.disabled=busy=false
    }
 }
 view.watchCast(report)
 button.onclick=()=>change(!active,true)
 check.onchange=()=>change(check.checked,false)
 return {open:()=>change(true,true)}
}
