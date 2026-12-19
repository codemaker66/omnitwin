// Keep the event's camera setting for the compact room-to-room indicator.
function readCameraMotion(host,busy){
 try{
   const choice=JSON.parse(host.localStorage.getItem('vv:trades-hall:06:event'))?.reduced
   if(choice===true)busy.setAttribute('data-still','')
   if(choice===false)busy.setAttribute('data-full-motion','')
 }catch{/* Local drafts can be disabled. */}
}

// First-paint adaptation of Studio's shared ActivityStatus. The glass moves
// on the compositor while the main thread builds the room.
const bands=[
  // Latitude, population, initial bearing, seconds, direction of travel.
  [-.865, 7,  18, 5.7,'normal'],
  [-.475,13, -14, 6.6,'reverse'],
  [    0,16,  11, 7.8,'normal'],
  [ .475,13, -18, 7.2,'reverse'],
  [ .865, 7,   4, 6.1,'normal']
]
const radians=Math.PI/180
const sizes=[.067,.043,.053,.031,.074,.048,.037,.059,.038,.042,.065]
const colours=['pearl','jade','amber','jade','pearl','emerald','jade','pearl','amber','jade','pearl','amber','jade']
// A small number of larger bubbles take turns in the foreground.
const accents=new Map([[1,['amber',.077]],[6,['jade',.071]],
 [9,['emerald',.165]],[18,['emerald',.102]],[24,['pearl',.117]],
 [32,['jade',.204]],[37,['amber',.159]],[41,['emerald',.092]],
 [47,['emerald',.088]],[54,['amber',.069]]])

function orbit(height,bearing){
 const frames=[]
 // Start with a quick sweep, then linger as each orbit banks away.
 // Keep the rotation list identical between frames for arc interpolation.
 for(let step=0;step<=12;step++){
   const phase=step*Math.PI/6
   const angle=bearing+step*30+15*Math.sin(phase)
   const turn=angle*radians
   const y=height*.425+.014*Math.sin(2*turn+height*5)+.027*Math.sin(phase)*Math.cos(turn+height)
   const radius=Math.sqrt(.425**2-y*y)
   const incline=Math.asin(y/1.92)/radians-19+12*Math.sin(phase+height)
   const bank=-20+15*Math.sin(phase-height)-5*height
   const depth=y*Math.sin(incline*radians)+radius*Math.cos(turn)*Math.cos(incline*radians)
   // Unwind the tilt to face the viewer. A little roll moves the internal
   // reflection across the lower hemisphere as the glass comes forward.
   const roll=11*Math.sin(turn)
   frames.push({
     transform:`translate(-50%,-50%) rotateZ(${bank}deg) rotateX(${incline}deg) rotateY(${angle}deg) translate3d(0,${y}em,${radius}em) rotateY(${-angle}deg) rotateX(${-incline}deg) rotateZ(${-bank+roll}deg)`,
     opacity:Math.min(1,.89+depth*.94)
   })
 }
 return frames
}

function dress(source){
 const globe=document.createElement('span')
 globe.className='vv-activity-indicator activity-glass'
 globe.setAttribute('aria-hidden','true')
 const particles=[...source.querySelectorAll('.vv-activity-particle')]
 const paths=[]
 let i=0
 for(const [height,count,offset,seconds,direction] of bands){
   for(let j=0;j<count;j++,i++){
     if(!particles[i])break
     const bead=document.createElement('span')
     bead.className='vv-activity-particle'
     const [colour,size]=accents.get(i)??[colours[i%colours.length],sizes[i%sizes.length]]
     bead.dataset.glass=colour
     bead.style.width=size+'em'
     const bearing=offset+360*j/count
     if(accents.has(i)){
       // A softbox reflection moves over the ten large beads in sequence.
       bead.dataset.accent=''
       bead.style.setProperty('--period',seconds+'s')
       const phase=bearing/360*(direction==='reverse'?-1:1)
       bead.style.setProperty('--phase',-(1+phase)*seconds+'s')
       bead.style.setProperty('--travel',direction)
     }
     const path=orbit(height+.012*Math.sin(i*7.8),bearing)
     Object.assign(bead.style,path[0])
     globe.append(bead)
     paths.push({bead,path,duration:seconds*1000,direction})
   }
 }
 return {globe,paths}
}

export function arrivalActivity(busy){
 const status=busy.querySelector('.vv-activity-status')
 const source=status.querySelector('svg.vv-activity-indicator')
 const motion=matchMedia('(prefers-reduced-motion: reduce)')
 const contrast=matchMedia('(forced-colors: active)')
 const artwork=busy.querySelector('.opening-light')
 const title=status.querySelector('.opening-venue')
 const {globe,paths}=dress(source)
 const animations=[]
 const host=busy.ownerDocument.defaultView
 readCameraMotion(host,busy)
 // Clean up legacy preview links. Playback no longer depends on the URL.
 const location=new URL(host.location.href)
 const opening=location.searchParams.get('opening')
 if(opening==='once'||opening==='animate'){
   location.searchParams.delete('opening')
   try{host.history.replaceState(host.history.state,'',location.href)}catch{}
 }
 function still(){
   if(contrast.matches||typeof globe.animate!=='function')return true
   // This private opening always plays. Compact room changes still
   // follow the camera and device motion settings.
   if(busy.hasAttribute('data-opening'))return false
   return busy.hasAttribute('data-still')||(motion.matches&&!busy.hasAttribute('data-full-motion'))
 }
 function rest(){
   busy.removeAttribute('data-orbiting')
   for(const item of animations){
     // Intentional cancellation rejects the current Web Animation promise.
     item.finished.catch(error=>{if(error.name!=='AbortError')console.warn(error)})
     item.cancel()
   }
   animations.length=0
 }
 // The real title is always available. Switch to the gilded lettering
 // only once decoded, without holding up the scene or moving the status.
 if(title&&!contrast.matches&&host.Image?.prototype.decode){
   const mark=new host.Image()
   mark.src='./assets/arrival-title.webp'
   mark.decode().then(()=>{
     if(busy.hidden||!busy.hasAttribute('data-opening'))return
     title.style.setProperty('--wordmark','url("'+mark.src+'")')
     title.setAttribute('data-foil','')
   },()=>{/* Retain the typeset title if artwork is unavailable. */})
 }
 let dissolve=null
 function finish(){
   if(dissolve){
     host.cancelAnimationFrame(dissolve.frame)
     dissolve=null
     busy.style.removeProperty('opacity')
     busy.style.removeProperty('transform')
     busy.inert=false
     busy.removeAttribute('data-revealing')
   }
   rest()
   globe.remove()
   busy.removeAttribute('data-opening')
   artwork?.remove()
 }
 function sync(){
   if(dissolve){finish();return}
   if(busy.hidden||document.hidden||still()){rest();return}
   if(animations.length)return
   for(const {bead,path,duration,direction} of paths){
     animations.push(bead.animate(path,{duration,direction,iterations:Infinity,easing:'linear'}))
   }
   if(busy.contains(artwork)){
     busy.setAttribute('data-orbiting','')
     animations.push(artwork.animate([{scale:'1.045'},{scale:'1'}],
       {duration:14500,direction:'alternate',iterations:Infinity,easing:'ease-in-out'}))
   }
 }
 function conceal(){
   if(dissolve)return
   if(!busy.contains(artwork)||still()||document.hidden||!busy.querySelector('.back-to-plan')){
     finish()
     return
   }
   // Fade the moving artwork and title together. The hidden status is inert
   // and its controls disappear immediately. No duplicate live announcement.
   busy.inert=true
   busy.setAttribute('data-revealing','')
   // Stage the room underneath before advancing. Texture upload can cost
   // hundreds of milliseconds on the first visible frame. Only spend up to
   // one 30 Hz frame of the dissolve per paint, even on a cold GPU.
   const fade=dissolve={frame:0}
   let elapsed=0,prior
   function reveal(now){
     if(dissolve!==fade)return
     if(prior!==undefined)elapsed+=Math.min(now-prior,1000/30)
     prior=now
     if(elapsed>=720){finish();return}
     const t=elapsed/720
     const ease=t*t*(3-2*t)
     busy.style.opacity=String(1-ease)
     busy.style.transform='scale('+(1+.085*ease)+')'
     fade.frame=host.requestAnimationFrame(reveal)
   }
   fade.frame=host.requestAnimationFrame(reveal)
 }
 function display(){
   if(busy.hidden){conceal();return}
   if(dissolve)finish()
   if(globe.parentNode!==status)status.prepend(globe)
   sync()
 }
 const observer=new MutationObserver(changes=>{
   if(changes.some(change=>change.attributeName==='hidden'))display()
   else sync()
 })
 observer.observe(busy,{attributes:true,attributeFilter:['hidden','data-still','data-full-motion']})
 motion.addEventListener('change',sync)
 contrast.addEventListener('change',sync)
 document.addEventListener('visibilitychange',sync)
 display()
 return {
   stop(){
     observer.disconnect()
     motion.removeEventListener('change',sync)
     contrast.removeEventListener('change',sync)
     document.removeEventListener('visibilitychange',sync)
     finish()
   }
 }
}
