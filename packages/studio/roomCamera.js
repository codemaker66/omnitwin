const clamp=(v,min,max)=>Math.max(min,Math.min(max,v))
const ease=v=>{v=clamp(v,0,1);return v*v*(3-2*v)}

// Consistent angular throw across CSS viewport sizes. Tight views should
// permit the same fine corrections as the broad establishing view.
export function roomSensitivity(w,h,zoom){
  const panorama=Math.max(w,h*.84)
  return clamp(Math.PI/panorama,.0011,.0053)/Math.sqrt(Math.max(1,zoom))
}

// Room navigation is measured in CSS pixels and seconds. Input comes from
// key state, independent of OS repeat rate. Screen axes already include yaw.
const directions={
  w:[0,-1],s:[0,1],a:[-1,0],d:[1,0],
  arrowup:[0,-1],arrowdown:[0,1],arrowleft:[-1,0],arrowright:[1,0],
  q:[0,0,-1],e:[0,0,1]
}
export function roomNavigation(){
  const held=new Set()
  let fast=false,edgeX=0,edgeY=0,vx=0,vy=0,spin=0
  function clear(){
    held.clear()
    fast=false
    vx=vy=spin=edgeX=edgeY=0
  }
  function press(e,selected){
    const key=e.key.toLowerCase()
    if(key==='shift'){fast=true;return false}
    if(e.ctrlKey||e.metaKey||!Object.hasOwn(directions,key))return false
    if(e.altKey&&!/^[wasd]$/.test(key)||selected&&key.startsWith('arrow'))return false
    if(e.repeat&&!held.has(key))return false
    held.add(key)
    fast=e.shiftKey
    return true
  }
  function release(e){
    if(e.key==='Shift')fast=false
    held.delete(e.key.toLowerCase())
  }
  function edge(x,y){edgeX=x;edgeY=y}
  function step(dt,w,h,instant){
    if(!held.size&&!edgeX&&!edgeY&&!vx&&!vy&&!spin)return null
    let x=edgeX,y=edgeY,r=0
    for(const key of held){
      const [dx,dy,turn=0]=directions[key]
      x+=dx;y+=dy;r+=turn
    }
    const length=Math.max(1,Math.hypot(x,y))
    const seconds=clamp(dt,0,.04)
    const speed=Math.min(w,h)*.83*(fast?1.8:1)
    // Fast attack, short brake. A reversal never has to fight old inertia.
    function follow(v,goal){
      if(instant)return goal
      if(v*goal<0)v=0
      const next=goal+(v-goal)*Math.exp(-seconds*(goal?32:59))
      return Math.abs(next-goal)<.003?goal:next
    }
    vx=follow(vx,x/length);vy=follow(vy,y/length)
    spin=follow(spin,r)
    return {x:-vx*speed*seconds,y:-vy*speed*seconds,yaw:spin*seconds*(fast?2.45:1.55)}
  }
  return {press,release,edge,clear,step}
}

// Treat a wheel burst as one gesture. Momentum from a trackpad cannot
// promote a room to Building. Start another deliberate stroke at rest.
export function scrollInput(){
  let last=-Infinity,edge=false,spent=false,pressure=0
  return (e,height,atLimit)=>{
    const unit=e.deltaMode===2?height:e.deltaMode===1?18:1
    const pixels=e.deltaY*unit
    if(!Number.isFinite(pixels)||pixels===0)return 0
    if(e.timeStamp-last>285||e.timeStamp<last){
      edge=atLimit&&pixels>0
      pressure=0
      spent=false
    }
    last=e.timeStamp
    if(pixels<0){edge=false;spent=false}
    if(spent)return 0
    if(atLimit&&pixels>0){
      if(!edge||e.ctrlKey)return 0
      pressure+=pixels
      if(pressure<42)return 0
      spent=true
      return 'wider'
    }
    // Keep high-resolution deltas, softening large ratchet ticks. Pinch
    // gestures delivered as ctrl+wheel have much smaller pixel deltas.
    return Math.exp(clamp(-pixels*(e.ctrlKey?.0075:.00117),-.175,.175))
  }
}

// Track log magnification. A turn of the wheel covers the same proportion
// of the view at every distance. Limit the spring's lead on fast spins and
// its frame time after a missed frame, independently of animation clocks.
export function lensStep(current,goal,speed,seconds,mode,track,lead=.24){
  if(mode==='exact'||current===goal)return [goal,0]
  const x=Math.log(current),end=Math.log(goal)
  const target=clamp(end,x-lead,x+lead)
  const [next,v]=track(x,target,speed,mode==='cinema'?12.5:16,clamp(seconds,0,.029),.000015)
  return next===end?[goal,0]:[Math.exp(next),v]
}

const tilt=z=>ease(Math.log(z)/Math.log(3.6))
export function dollyAngle(pitch,zoom,from){
  // A small descent into the place settings, leaving steep plan views and
  // low architectural viewpoints in the operator's hands.
  const reach=.092*ease((pitch-.315)/.17)*ease((1.38-pitch)/.48)
  return pitch+reach*(tilt(from)-tilt(zoom))
}

// A one-pixel drag shifts the point at the centre of the lens by one pixel.
// The horizontal derivative would diverge near the vertical dome shot.
export function walkSensitivity(fov,height,elevation){
  const scale=2*Math.tan(fov*Math.PI/360)/Math.max(300,height)
  return [scale/Math.max(.75,Math.cos(elevation)),scale]
}

// Estimate the release velocity from a short window. Ignore the first
// movement after a pause, and never glide against a last-second correction.
export function roomFlick(){
  const points=[]
  function add(x,y,t){
    if(![x,y,t].every(Number.isFinite))return
    const prior=points.at(-1)
    if(prior){
      if(t<prior.t||t-prior.t>90)points.length=0
      else if(t===prior.t)points.pop()
    }
    points.push({x,y,t})
    while(points.length>2&&t-points[0].t>80)points.shift()
  }
  function release(t,mode){
    const none=[0,0]
    if(mode==='exact'||points.length<2)return none
    const a=points[0],b=points.at(-1),span=b.t-a.t
    if(span<8||t-b.t>48||t<b.t)return none
    const dx=b.x-a.x,dy=b.y-a.y
    const length=Math.hypot(dx,dy),speed=length*1000/span
    if(length<6||speed<150)return none
    // A curved flourish should not continue in an earlier direction.
    let near=b
    for(let i=points.length-2;i>=0;i--){
      near=points[i]
      if(Math.hypot(b.x-near.x,b.y-near.y)>=2)break
    }
    const u=b.x-near.x,v=b.y-near.y
    if(u*dx+v*dy<.72*length*Math.hypot(u,v))return none
    const release=ease(1-(t-b.t)/48)*ease((speed-150)/380)
    const distance=Math.min(length*.72,Math.min(speed,1160)*(mode==='cinema'?.084:.039))*release
    return [dx*distance/length,dy*distance/length]
  }
  return {add,release}
}
