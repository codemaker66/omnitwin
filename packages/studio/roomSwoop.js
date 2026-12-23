import * as T from './vendor/three.module.js'
import {fixtures} from './fixtures.js'
import {walkClear,footprint} from './placement.js'

const {smoothstep,clamp,lerp}=T.MathUtils
const V=(x,y,z)=>new T.Vector3(x,y,z)
const pendants=fixtures['grand-hall'].filter(p=>p.kind==='pendant')
const eyeHeight=1.55
export const diveStart=3.18
export const diveSpan=1.04 // log magnification consumed by the crane move

// Move laterally around a chandelier only if a straight lift is blocked.
// Both the clearance test and the rendered path use the same bend.
function bend(y){
  return smoothstep(y,eyeHeight,3.37)*(1-smoothstep(y,5.18,7.6))
}

// A vertical clearance test for the higher part of the arc. A normal table
// can pass beneath the lens. Pendants and tall furniture need a clear berth.
function clearArc(from,eye,power,tall,bx=0,bz=0){
  const height=from.y-eye.y
  if(height<=0)return false
  for(let y=eye.y;y<=Math.min(from.y,6.76);y+=.075){
    const k=((y-eye.y)/height)**(1/power)
    const offset=(bx||bz)?bend(y):0
    const x=lerp(eye.x,from.x,k)+bx*offset,z=lerp(eye.z,from.z,k)+bz*offset
    if(Math.abs(x)>10.8||Math.abs(z)>5.7)continue
    for(const {p,r} of pendants){
      if(y<p[1]-r[1]-.28)continue
      const radius=y>p[1]+r[1]+.36?.25:r[0]+.34
      if((p[0]-x)**2+(p[2]-z)**2<radius*radius)return false
    }
    for(const part of tall){
      if(y>=part.y-.22&&y<part.top+.22&&Math.abs(x-part.x)<part.dx+.23&&Math.abs(z-part.z)<part.dz+.23)return false
    }
  }
  return true
}

// Resolve one shot per descent. Keep its focus and landing fixed through
// every wheel pause, pointer change and reversal, including on a busy aisle.
export function planSwoop(cam,point,yaw,layout){
  const focus=V(clamp(point.x,-7.75,7.75),.92,clamp(point.z,-3.47,3.47))
  const from=cam.position.clone()
  const tall=layout.flatMap(footprint).filter(b=>b.top>eyeHeight-.22)
  let best=null,score=Infinity
  function tryMark(x,z){
    if(x< -9.73||x>9.78||Math.abs(z)>4.57)return
    const dx=x-focus.x,dz=z-focus.z,range=Math.hypot(dx,dz)
    if(range<2.45)return
    const forward=(Math.sin(yaw)*dx+Math.cos(yaw)*dz)/range
    const merit=2.6*(1-forward)+.43*Math.abs(range-4.15)+
      .58*Math.abs(dz)/range+.18*(Math.abs(z)/4.5+Math.abs(x)/9.7)
    if(merit>=score||!walkClear(layout,x,z,.28))return
    const eye=V(x,eyeHeight,z)
    for(const power of [1.18,1,.81,1.52]){
      if(!clearArc(from,eye,power,tall))continue
      const cost=merit+.35*Math.abs(power-1.18)+(walkClear(layout,x,z,.5)?0:.25)
      if(cost<score){best={eye,focus,power,from,stand:eye.clone()};score=cost}
      break
    }
  }
  for(const distance of [4.15,3.6,4.8,3.05,5.45,2.65,6.25]){
    for(let i=0;i<48;i++){
      const angle=yaw+(i%2?1:-1)*Math.ceil(i/2)*Math.PI/24
      tryMark(focus.x+distance*Math.sin(angle),focus.z+distance*Math.cos(angle))
    }
  }
  // The door approaches are reserved by the planner. Check imported
  // furniture there too rather than assuming these marks are vacant.
  if(!best)for(const [x,z] of [[.005,4.46],[8.82,4.46],[-8.87,4.46],[-.025,-4.46],[-9.65,-3.235]])tryMark(x,z)
  return best
}

// The original eye and focus define the composition, even if the visitor
// walks right through that focus. Only the track through space changes.
// Resolve this on the first outward tick, never while a shot is in flight.
export function liftFrom(route,layout){
  const {stand,eye,from,power}=route
  if(stand.distanceToSquared(eye)<1e-12)return null
  const tall=layout.flatMap(footprint).filter(b=>b.top>eyeHeight-.22)
  const powers=[...new Set([power,1.18,1,.81,1.52,.67,1.85])]
  for(const p of powers){
    if(clearArc(from,stand,p,tall))return {power:p,bx:0,bz:0}
  }
  const inward=Math.atan2(-stand.z,-stand.x)
  for(const r of [.86,1.53,2.18])for(let j=0;j<12;j++){
    const a=inward+j*Math.PI/6,bx=r*Math.cos(a),bz=r*Math.sin(a)
    for(const p of powers){
      if(clearArc(from,stand,p,tall,bx,bz))return {power:p,bx,bz}
    }
  }
  // A fully enclosing imported object should never trap the operator.
  return null
}

// After a substantial turn, spend more of the first outward movement
// facing back into the room before crossing the wall. Both transforms
// still have the same endpoints and run backwards on a wheel reversal.
function trackProgress(t,route){
  return t+(route.turn??0)*t*(1-t)
}

// Each wall comes back independently as the lens crosses its inner face.
// Blending by signed distance keeps the same cut if the wheel reverses.
export function hallSection(position,zoom,route,u,[nx,nz],base,pitch=Math.PI/2){
  const distance=nx?10.56:5.295
  const inward=p=>distance-nx*p.x-nz*p.z
  // A grazing angle can still put a long wall across the selected table.
  // Open that side while approaching the detail, before the descent begins.
  const outside=-inward(route?.from??position)
  // A shallow lens also sees through the adjacent return at oblique
  // bearings. Fade that wall at the start of the dolly, using the
  // planner's pitch throughout the swoop so reversals retrace the cut.
  const shallow=(1-smoothstep(pitch,.4,.63))*smoothstep(zoom,1,1.30)
  const approach=Math.max(shallow,smoothstep(zoom,1.4,diveStart))
  const cut=base*(1-approach*smoothstep(outside,0,1.5))
  if(!route)return cut
  const clearance=inward(position)
  const past=smoothstep(clearance,.24,Math.max(.3,.82*inward(route.stand)))
  return lerp(cut,1,past*smoothstep(trackProgress(u,route),.28,.72))
}

// Start from the real off-axis planner projection on each render. The
// camera travels in metres, while the field of view opens up to compensate
// for the long planning lens. The subject moves towards the frame centre.
export function applySwoop(cam,route,progress,w,h,pan=0,tilt=0){
  if(progress<=0)return 0
  const {eye,focus,power}=route
  const u=smoothstep(trackProgress(progress,route),0,1)
  const screen=focus.clone().project(cam)
  const startDepth=-focus.clone().applyMatrix4(cam.matrixWorldInverse).z
  const startPixels=h*.5/Math.tan(cam.fov*Math.PI/360)
  const endFov=clamp(55*Math.sqrt(1.778*h/w),48,75)
  const endPixels=h*.5/Math.tan(endFov*Math.PI/360)
  const target=focus.clone()
  target.y=lerp(focus.y,1.69,smoothstep(u,.26,1))
  const endDepth=Math.hypot(eye.x-focus.x,eye.z-focus.z,eyeHeight-1.69)
  const ratio=clamp(endDepth/Math.max(.1,startDepth),.025,.65)
  const k=Math.max(0,(ratio**u-ratio)/(1-ratio))
  const y=lerp(eye.y,cam.position.y,k**power)
  cam.position.lerp(eye,1-k)
  cam.position.y=y
  const original=cam.quaternion.clone()
  cam.lookAt(target)
  cam.quaternion.slerp(original,1-smoothstep(u,0,.54))
  cam.updateMatrixWorld(true)
  const view=target.applyMatrix4(cam.matrixWorldInverse)
  const depth=Math.max(.2,-view.z)
  const scale=Math.exp(lerp(Math.log(startPixels/Math.max(.2,startDepth)),
    Math.log(endPixels/endDepth),smoothstep(u,.12,.96)))
  const px=depth*scale
  const retain=1-smoothstep(u,0,.75)
  const dx=px*view.x/depth-w*.5*screen.x*retain
  const dy=-px*view.y/depth+h*.5*screen.y*retain
  cam.near=lerp(cam.near,.038,smoothstep(u,0,.34))
  cam.fov=2*Math.atan(h/(2*px))*180/Math.PI
  cam.setViewOffset(w,h,dx,dy,w,h)
  const look=lerp(smoothstep(u,.37,1),smoothstep(progress,.55,1),route.turn??0)
  if(look&&(pan||tilt)){
    const e=new T.Euler().setFromQuaternion(cam.quaternion,'YXZ')
    e.y+=pan*look
    e.x=clamp(e.x+tilt*look,-Math.PI/2,Math.PI/2)
    cam.quaternion.setFromEuler(e)
    cam.updateMatrixWorld(true)
  }
  // Keep the lens on the original trajectory above, so moving past the
  // original subject never flips the heading or divides by zero depth.
  const {stand,lift}=route
  if(lift||!stand.equals(eye)){
    const y=lerp(stand.y,route.from.y,k**(lift?.power??power))
    const b=lift?bend(y):0
    cam.position.set(lerp(stand.x,route.from.x,k)+(lift?.bx??0)*b,y,
      lerp(stand.z,route.from.z,k)+(lift?.bz??0)*b)
    cam.updateMatrixWorld(true)
  }
  return smoothstep(u,.26,.91)
}
