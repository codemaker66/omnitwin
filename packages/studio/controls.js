import {createPad} from './pad.js'
import {responses} from './response.js'
const $=id=>document.getElementById(id)
const hints={
 exact:'Stops as soon as you let go. Zoom and turn controls move straight to their target.',
 balanced:'Tracks your hand. A quick flick carries the view a little further.',
 cinema:'A longer glide after a flick, with gentler turns and zooms. Touch the model to stop.'
}
export function controls(view,allowed,reduced,notice){
 const key='vv:studio:movement:1'
 const guide=$('guide'),profiles=[...guide.querySelectorAll('[name=response]')]
 const taps=$('rumble'),pad=$('controller'),impact=$('impact'),magnet=$('magnet')
 const saved=(()=>{try{return JSON.parse(localStorage.getItem(key))||{}}catch{return {}}})()
 let mode=typeof saved.response==='string'&&Object.hasOwn(responses,saved.response)?saved.response:'balanced'
 let device={connected:false,rumble:false,touch:false},shake
 impact.checked=saved.impact===true
 magnet.checked=saved.snap!==false
 taps.checked=saved.rumble===true
 const canPad=typeof navigator.getGamepads==='function'
 $('controllerRow').hidden=!canPad
 const motor=createPad({
    allowed:()=>allowed()&&!!view()?.padReady(),reduced,
    onMotion:(dx,dy,factor)=>view()?.padMotion(dx,dy,factor),
    onHome:()=>{view()?.fit();motor.pulse('finish')},
    onAvailability:next=>{device=next;updateDevices()}
 })
 function updateDevices(){
   $('controllerHelp').textContent=device.connected?
   'Right stick to look, triggers to zoom, A or Cross to fit.':
   'Press a button on a connected controller to wake it.'
   const rumble=pad.checked&&device.rumble
   $('rumbleRow').hidden=!device.touch&&!rumble
   $('rumbleHelp').textContent='Short pulses on '+(rumble&&device.touch?'touchscreens and controllers.':rumble?'the controller.':'supported touchscreens.')
 }
 function sync(){
    const still=reduced()
    document.body.classList.toggle('lessMotion',still)
    profiles.forEach(r=>{r.checked=r.value===(still?'exact':mode);r.disabled=still})
    $('responseHint').textContent=still?'Reduced motion is on. The model follows your hand and stops on release.':hints[mode]
    for(const el of [impact,taps])el.disabled=still
    motor.haptics(taps.checked&&!still)
    if(still)stopEffects()
    updateDevices()
 }
 function persist(){
   try{localStorage.setItem(key,JSON.stringify({response:mode,snap:magnet.checked,impact:impact.checked,rumble:taps.checked}))}
   catch{notice('Movement settings last until you leave this page.')}
 }
 guide.addEventListener('change',e=>{
   const target=e.target
   if(target.name==='response'&&target.checked)mode=target.value
   if(target===pad)motor.enable(pad.checked)
   sync();persist()
 })
 const tabs=[...guide.querySelectorAll('.controlTabs button')]
 tabs.forEach(tab=>tab.onclick=()=>{
    for(const b of tabs){
       b.setAttribute('aria-pressed',String(b===tab))
       $(b.getAttribute('aria-controls')).hidden=b!==tab
    }
    guide.scrollTop=0
 })
 $('useFeel').onclick=()=>guide.close()
 $('help').onclick=()=>{
    view()?.interrupt();motor.stop();sync()
    guide.showModal();guide.scrollTop=0
 }
 const canvas=$('stage')
 function stopEffects(){shake?.cancel();shake=null}
 function landed(){
    if(reduced()||!allowed())return
    motor.pulse('finish')
    if(!impact.checked||!canvas.animate)return
    stopEffects()
    // A 176 ms vertical impulse with a much smaller lateral return. This
    // composited transform never enters the measured camera or a capture.
    const kicks=[[0,0],[.17,1.24],[-.16,-.76],[.09,.38],[-.04,-.15],[0,0]]
    shake=canvas.animate(kicks.map(([x,y])=>({transform:'translate('+x+'px,'+y+'px)'})),{duration:176,easing:'ease-out'})
 }
 sync()
 return {response:()=>mode,snap:()=>magnet.checked,pulse:kind=>motor.pulse(kind),stopEffects,landed,sync}
}
