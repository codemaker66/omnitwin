import {hallPose,applyPose} from './hallTour.js'
import {sunAt} from './sun.js'
import {illumination} from './weather.js'

// Present the live canvas at the shooting aspect ratio. Its ResizeObserver
// sizes the GPU target too, so portrait phones do not draw cropped pixels.
const css=`
main.hallFilm{background:#091a16!important}
main.hallFilm::before,main.hallFilm::after{display:none}
main.hallFilm #stage{width:min(100vw,177.77778dvh);height:min(56.25vw,100dvh);margin:auto}
#hallReview{
 position:fixed;z-index:10;left:50%;bottom:max(16px,env(safe-area-inset-bottom));
 transform:translateX(-50%);display:flex;align-items:center;gap:8px;
 padding:6px;border:1px solid #dec1996e;border-radius:9px;color:#fff5dd;
 box-shadow:0 4px 24px #12090445;background:linear-gradient(118deg,#183d32f7,#0b211efa)
}
#hallReview .film-title{display:grid;padding:0 18px 0 12px}
#hallReview button{min-height:44px;font-size:13px;padding:0 13px}
#hallReview button:first-of-type{background:var(--paper);color:var(--ink)}
#hallReview button:first-of-type:hover{background:#f7dfbe}
#hallReview button:last-child:hover{color:white;background:#fff2cf29}
#hallReview button:focus-visible{outline:2px solid #f8c880;outline-offset:2px}
#hallReview [role=status]{display:flex;align-items:center;gap:12px;white-space:nowrap;padding:0 12px;font:22px/1 var(--serif)}
#hallReview [role=status] small{color:#e6c397;font:12px Inter,Arial,sans-serif;font-variant-numeric:tabular-nums}
@media(max-width:520px){
 #hallReview:not(.playing){display:grid;grid-template-columns:auto auto}
 #hallReview .film-title{grid-column:1/-1;text-align:center;border:0;padding:6px 0}
 #hallReview button{padding:0 9px}
}
@media(max-height:450px){
 #hallReview{bottom:6px}
 #hallReview .film-title{display:none}
}
@media(max-width:370px){
 #hallReview [role=status]{padding:0 5px;font-size:19px}
 #hallReview [role=status] small{display:none}
}
`

export function offerTour({view,canvas,icon,create,onExit}){
 const host=canvas.parentElement
 const style=create('style',{textContent:css})
 const title=create('div',{className:'film-title'},
   create('small',{textContent:'TRADES HALL GLASGOW'}),create('strong',{textContent:'Grand Hall'}))
 const play=create('button',{onclick:start},icon('play'),'Play 11 s tour')
 const exit=create('button',{onclick:finish},'Explore hall',icon('arrow'))
 const cue=create('div',{role:'status',hidden:true})
 const bar=create('section',{id:'hallReview'},title,play,cue,exit)
 bar.setAttribute('aria-label','Grand Hall live 3D tour')
 const events=new AbortController()
 const options={signal:events.signal}
 const shots=['Aisle','Oak floor','Table setting','Dinner']
 let origin=null,shot=-1
 function light(time){
   // Preview the sun in scene space without touching the event clock,
   // stop order, saved lighting stages or the planner's weather controls.
   view.tune(illumination(sunAt('2026-06-21',time)))
 }
 function finish(){
   if(events.signal.aborted)return
   events.abort()
   view.playback(null)
   bar.remove()
   style.remove()
   host.classList.remove('hallFilm')
   host.inert=false
   onExit()
 }
 function start(){
   play.hidden=title.hidden=true
   bar.classList.add('playing')
   cue.hidden=false
   exit.focus({preventScroll:true})
   view.playback({
     before(now){
       origin??=now
       const pose=hallPose((now-origin)/1000)
       if(pose.i!==shot){
         shot=pose.i
         light(pose.time)
         cue.replaceChildren(create('small',{textContent:'0'+(shot+1)+' / 04'}),shots[shot])
       }
       return pose
     },
     pose:applyPose,
     after(now){if(now-origin>=11000)finish()}
   })
 }
 window.addEventListener('keydown',event=>{
   if(event.key==='Escape'){event.preventDefault();finish()}
 },options)
 canvas.addEventListener('webglcontextlost',finish,options)
 document.addEventListener('visibilitychange',()=>{
   if(document.hidden&&play.hidden)finish()
 },options)
 document.head.append(style)
 host.inert=true
 host.classList.add('hallFilm')
 document.body.append(bar)
 light(hallPose(0).time)
 view.size()
 play.focus({preventScroll:true})
}
