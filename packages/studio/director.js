// Follow staff uses time on the rehearsal clock, including for anticipatory
// pans and the tail of a dolly. No camera history is needed on a reverse
// seek, a jump to a cue, a still export or a change of playback speed.
const {atan,hypot,PI,max,min}=Math
const clamp=(n,a,b)=>max(a,min(b,n))
const ease=(a,b,t)=>{
 const u=clamp((t-a)/(b-a),0,1)
 return u*u*u*(10+u*(6*u-15))
}
const degrees=(r,d)=>360/PI*atan(r/d)

export function direct({route,clock:t,swapped},w,h,scale=1,reduced=false){
 const home=route.x0+1.45
 const {leave,start,back,end}=route.timing
 const wide=h/w
 const breathingRoom=max(1,.52*wide)
 const pace=reduced?0:1
 // Hold both over-shoulders on the same side of the aisle. Pull the
 // second speaker slightly off centre just before the eye-line shifts.
 if(t<leave){
   const first=t<2.65
   const push=pace*ease(first?0:2.65,first?2.65:leave,t)
   const x=home+(first?2.47:-3.33)+(first?-.079:.046)*push
   const y=first?1.47:1.496
   const z=(first?-2.45:-2.83)+.063*push
   const tx=home-(first?.91:.29)+(first?0:.083*pace*ease(leave-.49,leave,t))
   const ty=(first?(swapped?1.412:1.36):(swapped?1.348:1.414))-.35*ease(.93,2.12,wide)
   const fov=clamp((first?20.8:21.8)*scale*max(1,1.52*wide),14,78)
   return {shot:first?'welcome':'reply',x,y,z,tx,ty,fov}
 }
 const position=clock=>route.sample('man',clock).x
 const subject=position(t)
 // A keyed lead and a delayed carrier make the pan precede the foot
 // plant but let the camera settle afterwards. Both are in world metres.
 const aim=reduced?subject:.8*position(t+.29)+.2*position(t-.22)
 const rail=reduced?subject:.64*position(t-.25)+.36*subject
 const cut=min(.76,(end-back)*.36)
 // Hold the wide two-shot through the whole turn. Cut only after the
 // first step, once the outgoing direction reads clearly.
 if(t<start+cut){
   const pull=pace*ease(leave,start+.3,t)
   const x=home+.10+.18*pull,z=-3.65-.21*pull
   const tx=home-.725+(reduced?.21:.22*pull)+.52*(aim-home)*pace
   const ty=.795-.045*pull
   return {shot:'turn',x,y:1.39,z,tx,ty,
     fov:clamp(degrees(1.52*max(1,1.03*wide),hypot(x-tx,z))*scale,16,89)}
 }
 // A single, level pass covers both the approach and the far pivot.
 // Reverse on the return step. Open the final frame towards the host.
 const returning=t>=back+cut
 const span=route.x1-home
 const distance=returning?rail-home:route.x1-rail
 const arrive=returning?(reduced?1:ease(max(back-.38,end-2.4),end+.46,t)):0
 const dolly=pace*distance
 const x=returning?route.x0-1.94+.20*dolly:route.x1+2.04-.36*dolly
 const y=1.205+.078*arrive
 const z=-.97+.275*pace*distance/max(3.4,span)-.13*arrive
 const ty=.76+.11*arrive
 const radius=(1.54+.015*arrive)*breathingRoom
 let tx=aim-.72*arrive
 let range=hypot(tx-x,z)
 if(reduced){
   // Locked tripod per cut. Bisect the two sight lines in plan so a
   // portrait screen keeps the far end of each pass in frame.
   const near=returning?route.x0-x:x-route.x1
   const far=route.x1-route.x0+near
   const theta=(atan(-z/near)+atan(-z/far))*.5
   tx=x+(returning?-z:z)/Math.tan(theta)
   range=hypot(near+(returning?.72:0),z)
 }
 return {shot:returning?'return':'walk',x,y,z,tx,ty,
   fov:clamp(degrees(radius,range)*scale,13,80)}
}
