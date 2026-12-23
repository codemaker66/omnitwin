import * as T from './vendor/three.module.js'

const {clamp,smoothstep,lerp}=T.MathUtils
const sill={x:-.025,y:-2.08,z:-6.064}
const ease=t=>t*t*t*(10+t*(6*t-15))
const easeInRange=(x,a,b)=>ease(clamp((x-a)/(b-a),0,1))

// Piecewise cubic Hermite. Harmonic slopes give a moving camera at marks
// without overshooting the narrow vestibule. Only the two ends stop.
function channel(marks,k){
  const times=marks.map(m=>m[0]),v=marks.map(m=>m[k])
  const slope=times.slice(1).map((t,i)=>(v[i+1]-v[i])/(t-times[i]))
  const tangent=times.map((_,i)=>{
    const a=slope[i-1],b=slope[i]
    return a*b>0?2*a*b/(a+b):0
  })
  return time=>{
    let i=0
    while(i<times.length-2&&time>times[i+1])i++
    const span=times[i+1]-times[i],t=clamp((time-times[i])/span,0,1),s=1-t
    return lerp(v[i],v[i+1],t*t*(3-2*t))+span*s*t*(s*tangent[i]-t*tangent[i+1])
  }
}

// X/Z are measured in the venue frame. Positive distance approaches the
// entrance from Glassford Street. Negative distance continues into the hall.
export function arrivalShot(camera){
  const eye=camera.position.clone(),delta=eye.clone().sub(sill)
  const radius=delta.length(),bearing=Math.atan2(delta.x,-delta.z)
  const elevation=Math.asin(clamp(delta.y/radius,-1,1))
  const rotation=camera.quaternion.clone(),view=camera.view?.enabled?{...camera.view}:null
  const axis=new T.Vector3(),aim=new T.Vector3()
  const startFov=camera.fov,near=camera.near
  const marks=[]
  let duration=0
  // A signed asinh dolly gives a nearly exponential descent at city scale,
  // changing to metre-scale travel with continuous velocity through the door.
  function mark(dt,r,az,el,target,lens,bank=0){
    duration+=dt
    marks.push([duration,Math.asinh(r/6),az,el,target,lens,bank])
  }
  mark(0,radius,bearing,elevation,3.65,37)
  // Draw from the user's exact camera, then let the outer districts rise
  // into the opening dolly. Local doorstep trips keep their direct path.
  const assemble=radius>116
  let run=radius
  if(assemble){
    run=Math.max(89,Math.min(296,radius*.72))
    mark(3.36,run,bearing*.595,.957,3.65,37.5,-.008*Math.sign(bearing))
    mark(2.19,101,.012,.408,5.25,38,-.004)
    // Let the lantern break the skyline, then lower the eye to Glassford
    // Street. The long axis of the entrance takes over as our vanishing point.
    mark(1.03,68,.004,.209,5.05,38.5,-.002)
    mark(1.08,48,.005,.168,5.24,39.5)
    mark(1.04,30,.023,.214,3.53,40)
    run=30
  }
  if(!assemble&&Math.abs(bearing)>.83&&elevation<.84){
    run=Math.max(radius,67)
    mark(1.35,run,bearing*.97,Math.max(elevation,.81),4.6,36)
  }
  if(!assemble&&Math.abs(bearing)>.83){
    const span=Math.max(1.34,Math.abs(bearing)*.83)
    run=Math.max(57,run*.71)
    mark(span,run,.18,.665,4.1,38,-.008*Math.sign(bearing))
  }
  if(run>31)mark(clamp(.78+1.22*Math.log(run/30),1,4.3),26,.067,.595,3.2,40,-.007)
  if(run>18)mark(assemble?1.43:run>31?.89:.99,14.2,-.043,assemble?.184:.241,.92,43,.004)
  if(run>11)mark(assemble?1.37:run>18?.98:1.14,7.6,-.041,.021,-1.59,48,.002)
  if(run>5.3)mark(.78,4.28,-.03,-.009,-1.94,51)
  mark(.81,1.91,0,.006,-2.005,54)
  mark(.78,-.4,0,0,-2.01,55)
  mark(.63,-2.16,0,0,-1.98,53)
  mark(1.78,-5.53,0,.003,-1.89,48)
  const [range,pan,tilt,target,fov,roll]=[1,2,3,4,5,6].map(k=>channel(marks,k))
  const blendTime=Math.min(1.45,marks[1][0])
  return {duration,assemble,at(time,cam,w,h){
    const t=clamp(time,0,duration),r=6*Math.sinh(range(t)),a=pan(t),p=tilt(t)
    const align=easeInRange(t,0,blendTime),inside=easeInRange(-r,-1.5,2.5)
    const rise=.076*easeInRange(-r,-1.62,.12)
    cam.position.set(sill.x+Math.sin(a)*Math.cos(p)*r,sill.y+Math.sin(p)*r+rise,sill.z-Math.cos(a)*Math.cos(p)*r)
    // Aim past the fanlight to the stair axis before the eye crosses the sill.
    const follow=1-smoothstep(r,3.4,13.8)
    aim.set(sill.x,target(t),lerp(-5.9,7.8,follow))
    cam.lookAt(aim)
    cam.rotateZ(roll(t))
    if(align<1)cam.quaternion.slerp(rotation,1-align)
    cam.clearViewOffset()
    cam.aspect=w/h
    const narrow=1-smoothstep(cam.aspect,.55,1.53)
    const vfov=fov(t)+narrow*(15+5*smoothstep(r,5,25))
    cam.fov=lerp(startFov,vfov,align)
    cam.near=lerp(near,.035,Math.max(align,1-smoothstep(r,4,11)))
    cam.far=Math.max(150,r+1200)
    if(view&&align<1)cam.setViewOffset(w,h,(1-align)*w*view.offsetX/view.width,(1-align)*h*view.offsetY/view.height,w,h)
    cam.updateProjectionMatrix();cam.updateMatrixWorld(true)
    axis.set(cam.position.x,0,cam.position.z-1.3).normalize()
    return {r,inside,axis,open:easeInRange(-r,-4.55,-.82),zoom:clamp(69/Math.max(1,r),.105,7.8)}
  }}
}
