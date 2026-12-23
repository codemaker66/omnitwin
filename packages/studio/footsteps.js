// Movement is local to a walk camera. Keep it separate from planner shortcuts,
// optical zoom and the fixed heights of the photographed viewpoints.
const codes={KeyW:'w',KeyA:'a',KeyS:'s',KeyD:'d',Space:'jump',ShiftLeft:'sneak',ControlLeft:'sprint'}
export function walkKey(e){
  if(Object.hasOwn(codes,e.code))return codes[e.code]
  const k=e.key?.toLowerCase()
  if(!e.code){
    if(k===' '||k==='space')return 'jump'
    if(k==='shift')return 'sneak'
    if(k==='control')return 'sprint'
  }
  if(k?.startsWith('arrow'))return k
  return !e.code&&/^[wasd]$/.test(k)?k:null
}

// Default desktop gain in radians per relative mouse count.
export const lookGain=.15*Math.PI/180
const walk=4.317,sprint=5.612,sneak=1.295
export function footsteps(){
  let forward=false,control=false,running=false,crouch=false,held=false,launch=false
  let released=-Infinity,drop=0,rise=0,vertical=0,boost=0
  function stop(floor=0){
    forward=control=running=crouch=held=launch=false
    released=-Infinity
    drop=vertical=boost=0
    rise=floor
  }
  function press(k,time){
    if(k==='w'){
      forward=true
      running=!crouch&&(control||time-released<=350)
      released=-Infinity
    }else if(k==='sprint'){
      control=true
      if(forward&&!crouch)running=true
    }else if(k==='sneak'){
      crouch=true
      running=false
    }else if(k==='jump'){
      held=true
      if(!vertical)launch=true
    }else if(k==='s'){
      running=false
      released=-Infinity
    }
  }
  function release(k,time){
    if(k==='w'&&forward){
      forward=running=false
      released=time
    }else if(k==='sprint')control=false
    else if(k==='sneak'){
      crouch=false
      running=control&&forward
    }else if(k==='jump')held=false
  }
  function advance(dt,clearance,snap,floor=0){
    const target=crouch?.35:0
    drop=snap?target:target+(drop-target)*Math.exp(-dt/.045)
    if(Math.abs(drop-target)<.0001)drop=target
    // One press survives even if keyup precedes the first frame. Holding
    // space repeats only on landing. Distances are in survey metres.
    if(rise===floor&&!vertical&&(held||launch)){
      launch=false
      vertical=8.67
      boost=running?3.2:0
    }
    if(rise>floor||vertical){
      const y=rise+dt*(vertical-15*dt)
      vertical-=30*dt
      if(y<=floor){rise=floor;vertical=boost=0}
      else if(y>=clearance){rise=Math.max(floor,clearance);vertical=Math.min(0,vertical)}
      else rise=y
      boost*=Math.exp(-dt*3.2)
    }
  }
  return {press,release,stop,advance,
    active:()=>launch||held||vertical!==0||drop!==(crouch?.35:0),
    level:()=>rise,
    offset:()=>rise-drop,
    speed:fw=>crouch?sneak:running&&fw>0?sprint+boost:walk}
}

