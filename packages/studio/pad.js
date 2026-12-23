// Standard gamepads report state, not axis events. Sample only while a pad
// is connected, the document is in front and controller navigation is on.
const limit=(value,lo,hi)=>Number.isFinite(value)?Math.min(hi,Math.max(lo,value)):0
const profile={
 // phone ms, pad ms, low motor, high motor
 select:[8,28,.035,.12],
 place:[14,52,.16,.25],
 block:[18,64,.23,.07],
 finish:[10,44,.09,.16]
}
function inspect(){
  let pad=null,actuator=null,touch=false
  try{touch=navigator.maxTouchPoints>0&&typeof navigator.vibrate==='function'}catch{}
  try{
    // Ignore unlabelled joysticks, flight controls and partial mappings.
    for(const p of navigator.getGamepads?.()??[]){
      if(p?.connected&&p.mapping==='standard'&&p.axes?.length>=4&&p.buttons?.length>=8){
        pad=p
        break
      }
    }
    const motor=pad?.vibrationActuator
    if(typeof motor?.playEffect==='function'&&
        (!motor.effects?.length||motor.effects.includes('dual-rumble'))) actuator=motor
    else if(typeof pad?.hapticActuators?.[0]?.pulse==='function')actuator=pad.hapticActuators[0]
  }catch{} // Permissions Policy or no access to the device.
  return {pad,actuator,touch}
}

function demand(pad){
  const x=limit(pad.axes[2],-1,1),y=limit(pad.axes[3],-1,1),r=Math.hypot(x,y)
  // A radial dead zone preserves diagonal direction and caps corner speed.
  const a=limit((r-.16)/.84,0,1)
  const speed=a*(.22+.78*a)*372/(r||1)
  const trigger=i=>limit((pad.buttons[i]?.value-.08)/.92,0,1)
  const z=trigger(7)-trigger(6)
  const home=!!pad.buttons[0]?.pressed
  // Virtual drag in CSS pixels. The stick steers the eye, not the model.
  return {dx:-x*speed,dy:-y*speed,zoom:z*1.15,home,neutral:a===0&&!home&&!trigger(6)&&!trigger(7)}
}

// Integral of a first-order response to a constant demand. Integrating the
// speed, rather than scaling its endpoint by dt, keeps throw independent of
// refresh rate. Returning to neutral or reversing brakes immediately.
function step(velocity,key,goal,dt,reduced){
  const initial=velocity[key]*goal>0?velocity[key]:0
  const tau=.039
  const next=reduced?goal:initial+(goal-initial)*(-Math.expm1(-dt/tau))
  velocity[key]=next
  return goal*dt-(reduced?0:tau*(next-initial))
}

// Optional capabilities: a rejected pulse must never abort a placement or
// schedule a late second pulse after the document has lost focus.
function send(call){
  try{
    const result=call()
    if(result?.then)Promise.resolve(result).catch(()=>{})
    return result!==false
  }catch{return false}
}

export function createPad({allowed,reduced,onMotion,onHome,onAvailability}){
  let enabled=false,feedback=false,awake=true,raf=0,stamp=null,armed=false
  let pad=null,actuator=null,touch=false,reported=''
  let lastSource='',lastInput=-Infinity,lastPulse=-Infinity,motor=null,buzzing=false
  const velocity={dx:0,dy:0,zoom:0}
  const pointers=new Set()
  const front=()=>awake&&!document.hidden&&document.hasFocus()
  const menu=()=>document.activeElement?.matches('input, select, textarea, [contenteditable="true"]')
  function brake(){
    velocity.dx=velocity.dy=velocity.zoom=0
    stamp=null
    armed=false
  }
  function quiet(){
    if(buzzing)send(()=>navigator.vibrate(0))
    buzzing=false
    if(motor){
      const device=motor
      motor=null
      send(()=>device.reset?device.reset():device.pulse?.(0,0))
    }
  }
  function stop(){
    brake()
    lastSource=''
    quiet()
  }
  function read(){
    const next=inspect()
    if(pad?.index!==next.pad?.index||pad?.id!==next.pad?.id){
      brake()
      if(lastSource==='pad')stop()
    }
    ;({pad,actuator,touch}=next)
    const key=[!!pad,!!actuator,touch].join('/')
    if(key!==reported){
      reported=key
      onAvailability({connected:!!pad,rumble:!!actuator,touch})
    }
  }
  function queue(){
    if(enabled&&front()&&pad&&!raf)raf=requestAnimationFrame(poll)
  }
  function poll(now){
    raf=0
    if(!enabled||!front()){stop();return}
    read()
    if(!pad)return
    queue()
    if(pointers.size||menu()||!allowed()){
      brake()
      if(lastSource==='pad')stop()
      return
    }
    const input=demand(pad)
    const dt=limit((now-(stamp??now))*.001,0,.05)
    stamp=now
    if(!armed){
      armed=input.neutral
      return
    }
    if(input.home){
      brake()
      lastInput=performance.now()
      lastSource='pad'
      onHome()
      return
    }
    const still=reduced()
    const x=step(velocity,'dx',input.dx,dt,still)
    const y=step(velocity,'dy',input.dy,dt,still)
    const z=step(velocity,'zoom',input.zoom,dt,still)
    if(x||y||z){
      lastInput=performance.now()
      lastSource='pad'
      onMotion(x,y,Math.exp(z))
    }
  }
  function pulse(type){
    if(!feedback||!front()||reduced()||!Object.hasOwn(profile,type))return false
    const now=performance.now()
    if(now-lastPulse<80||now-lastInput>1800)return false
    const [ms,duration,strongMagnitude,weakMagnitude]=profile[type]
    if(lastSource==='touch'&&touch){
      buzzing=send(()=>navigator.vibrate(ms))
      if(!buzzing)return false
    }else if(lastSource==='pad'&&enabled&&actuator&&allowed()&&!menu()){
      const device=actuator
      const ok=send(()=>device.playEffect?
        device.playEffect('dual-rumble',{startDelay:0,duration,strongMagnitude,weakMagnitude}):
        device.pulse(Math.max(strongMagnitude,weakMagnitude),duration))
      if(!ok)return false
      motor=device
    }else return false
    lastPulse=now
    return true
  }
  function refresh(){
    if(raf)cancelAnimationFrame(raf)
    raf=0
    brake()
    read()
    queue()
  }
  function suspend(){
    awake=false
    pointers.clear()
    if(raf)cancelAnimationFrame(raf)
    raf=0
    stop()
  }
  function resume(){
    awake=true
    refresh()
  }
  const listen=(name,fn)=>window.addEventListener(name,fn,{capture:true,passive:true})
  listen('gamepadconnected',refresh)
  listen('gamepaddisconnected',refresh)
  listen('focus',e=>{if(e.target===window)resume()})
  listen('blur',e=>{if(e.target===window)suspend()})
  listen('pagehide',suspend)
  listen('pageshow',resume)
  document.addEventListener('visibilitychange',()=>document.hidden?suspend():resume())
  listen('keydown',stop)
  listen('wheel',stop)
  listen('pointerdown',e=>{
    stop()
    pointers.add(e.pointerId)
    if(e.pointerType==='touch'){
      lastSource='touch'
      lastInput=performance.now()
    }
  })
  listen('pointerup',e=>{
    if(pointers.delete(e.pointerId)&&e.pointerType==='touch'&&lastSource==='touch')lastInput=performance.now()
  })
  listen('pointercancel',e=>{pointers.delete(e.pointerId);stop()})
  read()
  return {
    enable(on){
      enabled=!!on
      stop()
      refresh()
    },
    haptics(on){feedback=!!on;if(!feedback)quiet()},
    pulse,stop
  }
}
