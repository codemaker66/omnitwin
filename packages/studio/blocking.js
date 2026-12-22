// A short handover in the central aisle. Local metres, right-handed Y up.
// All values are functions of time, even in the approach to the loop seam.
const PI=Math.PI
const bounded=u=>Math.max(0,Math.min(1,u))
const smooth=u=>(u=bounded(u),u*u*(3-2*u))
const windowed=(t,a,b,c,d)=>smooth((t-a)/(b-a))*(1-smooth((t-c)/(d-c)))
const angle=(a,b)=>Math.atan2(Math.sin(a-b),Math.cos(a-b))

// Minkowski clearance against complete table groups, including turned chairs.
// Keep the conversation near the central doors when the aisle permits it.
export function clearAisle(d){
 let lanes=[[-7.65,7.65]]
 for(const table of d.tables){
   if(!table.visible)continue
   const {x,z}=table.position
   if(Math.abs(z)>=2.06)continue
   const r=Math.sqrt(2.06**2-z*z)
   lanes=lanes.flatMap(([a,b])=>[[a,Math.min(b,x-r)],[Math.max(a,x+r),b]]).filter(([a,b])=>b>a)
 }
 const score=([a,b])=>Math.min(9,b-a)-.05*Math.abs((a+b)*.5)
 const best=lanes.filter(([a,b])=>b-a>=2.15).sort((a,b)=>score(b)-score(a))[0]
 if(!best)return null
 const [a,b]=best
 const start=Math.max(a,Math.min(-1.55,b-Math.min(b-a,7.7)))
 return makeRoute(start,Math.min(start+8.45,b))
}

export function makeRoute(x0,x1){
 const near=x0+1.45,dist=x1-near
 const speed=Math.min(1.17,Math.sqrt(dist*1.25))
 const ramp=Math.min(.68,dist/speed),trip=dist/speed+ramp
 const pivot=1.88,leave=4.4,start=leave+pivot-.08
 const far=start+trip,returnTurn=far+1.08,back=returnTurn+pivot-.08
 const end=back+trip,duration=end+1.85
 const mark={welcome:1.84,reply:3.16,turn:leave+pivot*.49,walk:start+trip*.48,return:back+trip*.58,settle:end+.56}
 // Integral of a C1 velocity profile. The walk cycle is indexed by
 // distance rather than wall clock, including the two stopping ramps.
 const easeIn=u=>ramp*u*u*u*(1-.5*u)
 const metres=t=>t<=0?0:t<ramp?easeIn(t/ramp):t<trip-ramp?t-ramp*.5:t<trip?dist/speed-easeIn((trip-t)/ramp):dist/speed
 const spin=t=>t<0||t>1?0:6*t*(1-t)*PI/pivot
 function sample(name,clock){
   const cycle=Math.floor(clock/duration)
   const t=clock-cycle*duration
   const offer=windowed(t,.72,1.48,2.16,3.12)
   const answer=windowed(t,2.53,3.05,3.63,4.21)
   const witness=windowed(t,.64,1.04,2.41,2.86)
   const place=windowed(t,1.12,1.79,2.02,2.66)
   if(name==='woman')return {
     x:x0,z:0,yaw:PI*.5,weight:0,distance:0,torsion:0,speed:0,turn:0,
     welcome:offer,talk:witness,listen:answer,gaze:-.39*place-.055*answer
   }
   const a=(t-leave)/pivot,b=(t-returnTurn)/pivot
   const out=metres(t-start),home=metres(t-back)
   const v=s=>speed*smooth(s/ramp)*smooth((trip-s)/ramp)
   const m=v(t-start)+v(t-back),spinRate=spin(a)-spin(b)
   const yaw=PI*(smooth(a)-smooth(b)-.5)
   const aim=PI*(smooth(a+.18)-smooth(b+.18)-.5)
   return {
     x:near+(out-home)*speed,z:0,yaw,
     speed:m,weight:m/speed,turn:spinRate,
     distance:2*cycle*dist+(out+home)*speed,
     torsion:PI*(2*cycle+smooth(a)+smooth(b)),
     welcome:0,talk:answer,listen:witness,
     gaze:.29*windowed(t,1.53,2.08,2.45,2.97)+angle(aim,yaw)*.76
   }
 }
 function label(clock){
    const s=clock-Math.floor(clock/duration)*duration
    return s<2.65?'Welcome':s<leave?'Reply':s<start?'Turning':s<far?'Walkthrough':s<returnTurn?'At the far end':s<back?'Turning':s<end?'Returning':'Arrival'
 }
 return {duration,mark,sample,label,x0,x1,timing:{leave,start,far,returnTurn,back,end}}
}
