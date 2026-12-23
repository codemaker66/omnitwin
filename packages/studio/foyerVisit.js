import {rise} from './craft/entry.js'

// Centre of the doorway and last camera mark in the 60 Hz negative.
// Match a centred cover crop at every aspect, including while resizing.
const origin={yaw:0,pitch:1.1*Math.PI/180,z:-.914}
const marks={
 benches:{yaw:.79,pitch:-.35,z:-.34}, // Across the seat rail to the carved ends.
 ceiling:{yaw:0,pitch:.68,z:-1.64},   // The middle pendant and its plaster rose.
 stairs:{yaw:0,pitch:.125,z:3.78}     // Still on the level, looking up the flight.
}
const near=-2.98,far=4.65
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v))
const modified=e=>e.ctrlKey||e.metaKey||e.altKey
const bindings=['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','KeyW','KeyS','KeyA','KeyD','PageUp','PageDown']
export function foyerVisit(dialog,redraw,reduced){
 const area=dialog.querySelector('[data-foyer]')
 const forward=dialog.querySelector('[data-forward]'),reverse=dialog.querySelector('[data-reverse]')
 const views=dialog.querySelectorAll('[data-vista]')
 const state={...origin},goal={...origin},keys=new Set()
 let pointer,last=0,slide,selected
 function select(name){
  if(selected===name)return
  selected=name
  for(const b of views)b.setAttribute('aria-pressed',String(b.dataset.vista===name))
 }
 function stops(){
  forward.setAttribute('aria-disabled',String(goal.z>=far))
  reverse.setAttribute('aria-disabled',String(goal.z<=near))
 }
 // Take the lens back from its displayed pose. Never jump to an abandoned
 // end mark when the visitor starts a drag, changes view or takes a step.
 function interrupt(){
  if(slide){
   slide=null
   Object.assign(goal,state)
   stops()
  }
  select(null)
 }
 function compose(name){
  const to=name?marks[name]:origin
  const travel=Math.abs(to.z-state.z)
  const turn=Math.hypot(to.yaw-state.yaw,to.pitch-state.pitch)
  if(selected===name&&(slide||(!travel&&!turn)))return
  keys.clear()
  select(name)
  slide={from:{...state},elapsed:0,duration:clamp(.38+Math.max(.25*travel,.56*turn),.42,1.8)}
  Object.assign(goal,to)
  stops()
  redraw()
 }
 function step(d){
  interrupt()
  const z=clamp(goal.z+d,near,far)
  if(z===goal.z)return
  const end=goal.z===near||goal.z===far
  goal.z=z
  if(end||z===near||z===far)stops()
  redraw()
 }
 function turn(dx,dy){
  interrupt()
  const yaw=clamp(goal.yaw+dx,-1.36,1.36)
  const pitch=clamp(goal.pitch+dy,-.84,.92)
  if(yaw===goal.yaw&&pitch===goal.pitch)return
  goal.yaw=yaw;goal.pitch=pitch
  redraw()
 }
 function release(){
  if(!pointer)return
  if(area.hasPointerCapture(pointer.id))area.releasePointerCapture(pointer.id)
  pointer=null
 }
 area.onpointerdown=e=>{
  if(!e.isPrimary){release();return}
  if(pointer||modified(e)||e.button===1)return
  area.focus({preventScroll:true})
  area.setPointerCapture(e.pointerId)
  pointer={id:e.pointerId,x:e.clientX,y:e.clientY}
 }
 area.onpointerup=area.onpointercancel=area.onlostpointercapture=e=>{
  if(e.pointerId===pointer?.id)release()
 }
 area.onpointermove=e=>{
  if(e.pointerId!==pointer?.id)return
  if(modified(e)){release();return}
  const k=1.35/Math.max(360,Math.min(innerWidth,innerHeight))
  turn((e.clientX-pointer.x)*k,(pointer.y-e.clientY)*k)
  pointer.x=e.clientX;pointer.y=e.clientY
 }
 area.oncontextmenu=e=>{if(!modified(e))e.preventDefault()}
 area.onwheel=e=>{
  if(modified(e)||!e.deltaY)return
  e.preventDefault()
  step(clamp(-e.deltaY*(e.deltaMode===0?.0035:.095),-1.05,1.05))
 }
 const home=()=>compose(null)
 area.onkeydown=e=>{
  if(modified(e)||e.isComposing)return
  if(e.key==='Home')home()
  else if(bindings.includes(e.code)){
   interrupt()
   keys.add(e.code)
   redraw()
  }else return
  e.preventDefault()
 }
 area.onkeyup=e=>keys.delete(e.code)
 area.onblur=()=>{keys.clear();release()}
 window.addEventListener('blur',area.onblur)
 dialog.addEventListener('close',()=>window.removeEventListener('blur',area.onblur),{once:true})
 forward.onclick=()=>step(1.25)
 reverse.onclick=()=>step(-1.25)
 dialog.querySelector('[data-centre]').onclick=home
 for(const b of views)b.onclick=()=>compose(b.dataset.vista)
 select(null)
 stops()
 return function update(cam,w,h,now){
  const dt=last?clamp((now-last)*.001,.001,.04):1/60
  const down=(a,b)=>Number(keys.has(a)||keys.has(b))
  if(keys.size){
   const dz=down('ArrowUp','KeyW')-down('ArrowDown','KeyS')
   const dx=down('ArrowRight','KeyD')-down('ArrowLeft','KeyA')
   const dy=Number(keys.has('PageUp'))-Number(keys.has('PageDown'))
   if(dz)step(dz*1.65*dt)
   if(dx||dy)turn(dx*1.17*dt,dy*.89*dt)
  }
  let moving=false
  if(reduced()){
   slide=null
   Object.assign(state,goal)
  }else if(slide){
   // One minimum-jerk interval for the whole composition. Zero velocity
   // and acceleration at both ends, with the eye riding the surveyed ramp.
   slide.elapsed+=dt
   const t=Math.min(1,slide.elapsed/slide.duration)
   const s=t*t*t*(10+t*(6*t-15))
   for(const key of Object.keys(state))state[key]=slide.from[key]+(goal[key]-slide.from[key])*s
   if(t===1){slide=null;Object.assign(state,goal)}
   else moving=true
  }else for(const key of Object.keys(state)){
   const d=goal[key]-state[key]
   if(Math.abs(d)<.00006)state[key]=goal[key]
   else{
    state[key]+=d*(1-Math.exp(-dt*(key==='z'?9:pointer?32:16)))
    moving=true
   }
  }
  last=moving||keys.size?now:0
  const {yaw,pitch,z}=state
  const y=-1.96+rise(z)-rise(origin.z)
  cam.position.set(-.025,y,z)
  cam.lookAt(-.025-Math.sin(yaw),y+Math.tan(pitch),z+Math.cos(yaw))
  cam.clearViewOffset();cam.aspect=w/h
  cam.fov=Math.atan(Math.tan(25*Math.PI/180)*Math.min(1,16/9/cam.aspect))*360/Math.PI
  cam.near=.034;cam.far=1525.51
  cam.updateProjectionMatrix();cam.updateMatrixWorld(true)
  return moving
 }
}
