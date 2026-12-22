// All times in seconds except pointer timestamps (DOMHighResTimeStamp).
const cap=(x,a,b)=>Math.min(b,Math.max(a,x))
const smooth=x=>{const t=cap(x,0,1);return t*t*t*(10+t*(6*t-15))}
export const responses=Object.freeze({
 exact:{speed:40,coast:0},
 balanced:{speed:24,coast:.068},
 cinema:{speed:16,coast:.135}
})
// Capture on pointerdown. A move usually reports button -1. Right-drag
// steers the camera horizontally, while ordinary dragging grabs the scene.
export const cameraDragSign=e=>e.pointerType==='mouse'&&e.button===2?-1:1
// Closed-form critical damping. Bound residual velocity at a reversal and
// at the end stop. An old wheel impulse can never carry a new one past home.
export function track(position,target,v,frequency,dt,epsilon){
 const x=position-target
 if(Math.abs(x)<=epsilon)return [target,0]
 const speed=x*v>=0?0:Math.sign(v)*Math.min(Math.abs(v),Math.abs(x)*frequency)
 const a=speed+frequency*x,b=Math.exp(-frequency*Math.max(0,dt))
 const offset=(x+a*dt)*b
 return Math.abs(offset)<=epsilon?[target,0]:[target+offset,(speed-frequency*a*dt)*b]
}
export function steering(state,to){
 const axes=Object.keys(state),vel={}
 function reset(){for(const k of axes)vel[k]=0}
 function hold(){reset();Object.assign(to,state)}
 function direct(){reset();Object.assign(state,to)}
 function step(dt,mode,instant,travel){
    let moving=false
    if(instant){direct();return false}
    const speed=responses[mode].speed
    for(const k of axes){
       if(travel&&(k==='yaw'||k==='pitch')){
         const f=smooth(travel.time/.78)
         state[k]=f===1?to[k]:travel[k]+(to[k]-travel[k])*f
         vel[k]=0
       }else{
         const pixel=k==='dx'||k==='dy'
         ;[state[k],vel[k]]=track(state[k],to[k],vel[k],speed,dt,pixel?.035:.00005)
       }
       moving||=state[k]!==to[k]
    }
    return moving
 }
 reset()
 return {reset,hold,direct,step}
}
export function flick(){
 const recent=[]
 function add(x,y,t){
    if(![x,y,t].every(Number.isFinite))return
    const last=recent.at(-1)
    if(last&&t-last.t<1)recent.pop()
    recent.push({x,y,t})
    while(recent.length>2&&t-recent[0].t>85)recent.shift()
 }
 function release(t,mode){
   const a=recent[0],b=recent.at(-1)
   if(!a||!b||t-b.t>56||b.t-a.t<8||b.t-a.t>125)return [0,0]
   const d=Math.hypot(b.x-a.x,b.y-a.y),velocity=1000*d/(b.t-a.t)
   if(d<4||velocity<135)return [0,0]
   const travel=Math.min(velocity,1470)*responses[mode].coast*smooth((velocity-135)/400)*smooth(1-(t-b.t)/56)
   return [(b.x-a.x)*travel/d,(b.y-a.y)*travel/d]
 }
 return {add,release}
}
// Synchronous pointer coordinates. Invariant: a point under the old
// centroid is under the new one after a two-finger pan and zoom.
export function zoomAbout(pose,ratio,centre,oldPoint,point=oldPoint){
 pose.dx=point.x-centre[0]+ratio*(pose.dx+centre[0]-oldPoint.x)
 pose.dy=point.y-centre[1]+ratio*(pose.dy+centre[1]-oldPoint.y)
 pose.zoom*=ratio
}
export function pair(fingers){
 const [a,b]=fingers.values()
 return {x:(a.x+b.x)*.5,y:(a.y+b.y)*.5,span:Math.max(10,Math.hypot(b.x-a.x,b.y-a.y))}
}
// One continuous wheel gesture may back out through at most one level.
// Stop consuming residual trackpad deltas even if the new room loads quickly.
export function wheelGate(){
 let last=-Infinity,latched=false
 return (t,delta,atEdge)=>{
    if(t-last>225||delta<0)latched=false
    last=t
    if(latched)return 'ignore'
    if(atEdge&&delta>0){latched=true;return 'wider'}
    return 'zoom'
 }
}
// Assemble at final scale, catch weight for 38 ms on the 2.82 s replay,
// then take up the compression. This only retimes the prop, never the event.
export function landing(t,accent=true){
 if(t>=1)return {x:1,y:1,lift:0,turn:0}
 if(t<=0)return {x:.001,y:.001,lift:1.42,turn:1.36}
 if(!accent){
    const u=t*t*(3-2*t),s=u+.055*Math.sin(Math.PI*u)
    return {x:s,y:s,lift:1.42*(1-u),turn:1.36*(1-u)}
 }
 const u=t/.73
 if(u<1){
    const pull=Math.sin(Math.PI*cap(u/.38,0,1))**2
    const scale=.001+.999*smooth(u/.98)
    const stretch=.043*Math.sin(Math.PI*u)**2
    return {x:scale*(1-stretch*.46),y:scale*(1+stretch),
      lift:1.42*(1-smooth((u-.12)/.88))+.064*pull,
      turn:1.36*(1-smooth((u-.085)/.98))+.053*pull}
 }
 const v=cap((t-.772)/.228,0,1)
 const s=.024*(smooth(v/.24)-smooth((v-.24)/.43))-.006*(smooth((v-.52)/.24)-smooth((v-.76)/.24))
 const residual=1.36*(1-smooth(.915/.98))
 return {x:1+s*.48,y:1-s,lift:0,turn:residual*(1-smooth(v/.53))-.016*Math.sin(Math.PI*v)**2}
}
