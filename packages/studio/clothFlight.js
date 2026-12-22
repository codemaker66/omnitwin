// Seconds and venue metres. The leading rail, trailing hem and folds share
// the same two measured end shapes in picking, shadows and the colour pass.
const sat=x=>Math.max(0,Math.min(1,x))
export const billow=.038

// One precomputed pair of standing waves. Evaluate two coefficients per
// frame, rather than a sine per vertex. Piping shares its cloth's phase.
export function pleats(shape,g,end,desc){
 if(!shape||shape.twist)return
 const p=g.attributes.position.array,n=shape.lower.length
 const twist=new Float32Array(n),curl=new Float32Array(n)
 for(let j=0;j<n;j++){
   const x=p[3*j],u=shape.lower[j],dx=Math.abs(x-end[3*j])
   const phase=(x-desc.x)*4.15+u*3.8
   const weight=u*sat(dx/.22)*(.46+.54*u)
   twist[j]=weight*Math.sin(phase)
   curl[j]=weight*Math.cos(phase)
 }
 shape.twist=twist;shape.curl=curl
}

export function blend(set,head,hem=head,sway=0,roll=0,returning=0){
 if(head===set.head&&hem===set.hem&&sway===set.sway&&roll===set.roll&&returning===set.returning)return
 const lean=hem-head
 for(const {attribute,start,end,shape,position} of set.streams){
   const a=attribute.array
   if(!shape||(!lean&&!(position&&(sway||roll||returning)))){
     if(head===0||head===1)a.set(head?end:start)
     else for(let k=0;k<a.length;k++)a[k]=start[k]+head*(end[k]-start[k])
   }else{
     const {lower,loose,twist,curl}=shape,sz=attribute.itemSize
     for(let j=0,k=0;j<lower.length;j++,k+=sz){
       const x=head+lean*lower[j]
       a[k]=start[k]+x*(end[k]-start[k])
       a[k+1]=start[k+1]+x*(end[k+1]-start[k+1])
       if(sz===3){
         const z=position?sway*loose[j]+(twist?roll*twist[j]+returning*curl[j]:0):0
         a[k+2]=start[k+2]+x*(end[k+2]-start[k+2])+z
       }
     }
   }
   attribute.needsUpdate=true
 }
 set.head=head;set.hem=hem;set.sway=sway;set.roll=roll;set.returning=returning
 set.value=(head+hem)*.5
}

// The integral of smoothstep gives a continuous acceleration, a measured
// middle traverse and a longer deceleration as the folds gather.
function glide(t,rise,fall){
 if(t<=0)return 0
 if(t>=1)return 1
 const scale=1-.5*(rise+fall)
 if(t<rise){const x=t/rise;return rise*x*x*x*(1-.5*x)/scale}
 if(t>1-fall){const x=(1-t)/fall;return 1-fall*x*x*x*(1-.5*x)/scale}
 return (t-.5*rise)/scale
}
function stop(set){
 blend(set,set.goal)
 set.active=false;set.vHead=set.vHem=0;set.delay=0
}
function brakeTime(x,v){
 if(Math.abs(v)<1e-6)return .096
 return Math.max(0,2*(v>0?1-x:-x)/v)
}

export function setOpening(d,i,value,style='natural',delay=0){
 const s=d.cloth?.[i]
 if(!s||!Number.isFinite(value))return false
 const goal=sat(value)
 if(style==='instant'){
    s.goal=goal;stop(s);d.openings.value[i]=goal
    return false
 }
 if(goal===s.goal)return false
 // Braking distance is bounded by the available rail. A change of mind
 // while a group is starting cancels any unstarted bay without a twitch.
 const h=s.head??s.value,b=s.hem??s.value
 const vh=s.vHead||0,vb=s.vHem||0
 const speed=Math.max(Math.abs(vh),Math.abs(vb))
 s.goal=goal
 if(h===goal&&b===goal&&!speed&&!s.sway&&!s.roll&&!s.returning){
    stop(s);d.openings.value[i]=goal
    return false
 }
 s.delay=s.active||speed?0:delay
 s.active=true;s.elapsed=0;s.gentle=style==='gentle'
 s.brake=Math.min(.096*sat(speed/.34),brakeTime(h,vh),brakeTime(b,vb))
 s.h0=h;s.b0=b;s.vh0=vh;s.vb0=vb
 s.fromHead=sat(h+.5*vh*s.brake);s.fromHem=sat(b+.5*vb*s.brake)
 s.fromSway=s.sway||0;s.fromRoll=s.roll||0;s.fromReturn=s.returning||0
 s.from=(s.fromHead+s.fromHem)*.5
 const distance=Math.max(Math.abs(goal-s.fromHead),Math.abs(goal-s.fromHem))
 const span=distance**.68
 s.duration=s.gentle?.21+.47*span:s.blind?.31+.87*span:.36+(goal>s.from?1.16:1.27)*span
 return true
}

export function drawCurtains(d,list,instant=false,style='natural'){
 if(!d.cloth)return
 let changed=0
 const reverse=list[0]===0&&list.length>1&&list.every(n=>n===0)
 for(let j=0;j<list.length;j++){
   const i=reverse?list.length-1-j:j
   const stagger=style==='gentle'?0:treatmentGap(d.cloth[i])
   if(setOpening(d,i,list[i],instant?'instant':style,changed*stagger))changed++
 }
}
const treatmentGap=s=>s?.blind?.058:.088

function travel(s,t){
 const glideBlind=s.blind||s.gentle
 const rail=glideBlind?glide(t,.19,.23):glide(t/.804,.16,.345)
 const trail=glideBlind?rail:glide((t-.078)/.853,.24,.39)
 const head=s.fromHead+(s.goal-s.fromHead)*rail
 const hem=s.fromHem+(s.goal-s.fromHem)*trail
 const keep=1-glide(t/.45,.25,.4)
 let sway=s.fromSway*keep,roll=s.fromRoll*keep,returning=s.fromReturn*keep
 if(!glideBlind){
   // The heavy bottom edge bows out, then crosses the plane of rest.
   // Two travelling modes roll through the lower folds after the rail
   // eases off. Neither the rail nor the wall attachment can drift.
   const a=Math.PI*t,amp=Math.sin(a)**2*(s.goal-s.from)
   const z=.023*amp*Math.sin(a*3.35-.25)
   const ripple=.012*amp
   sway+=z;roll+=ripple*Math.cos(a*4.6);returning+=ripple*Math.sin(a*4.6)
   // The previous wave may be carried over during a second reversal.
   const limit=Math.max(1,(Math.abs(sway)+Math.hypot(roll,returning))/(billow-.0001))
   sway/=limit;roll/=limit;returning/=limit
 }
 blend(s,head,hem,sway,roll,returning)
}

export function stepCloth(d,dt,instant){
 let more=false
 // A first shader compile or a suspended tab must not eat the whole draw.
 const tick=Number.isFinite(dt)?Math.max(0,Math.min(1/15,dt)):0
 for(const [i,s] of (d.cloth||[]).entries()){
   if(!s.active&&s.value===s.goal)continue
   const prev=s.elapsed
   s.elapsed+=tick
   const time=s.elapsed-s.delay
   if(instant||!s.duration||time>=s.brake+s.duration)stop(s)
   else{
     more=true
     if(time<=0)continue
     const h=s.head,b=s.hem
     if(time<s.brake){
       const k=time*(1-.5*time/s.brake)
       blend(s,sat(s.h0+s.vh0*k),sat(s.b0+s.vb0*k),s.fromSway,s.fromRoll,s.fromReturn)
     }else travel(s,(time-s.brake)/s.duration)
     const step=s.elapsed-Math.max(prev,s.delay)
     if(step>0){s.vHead=(s.head-h)/step;s.vHem=(s.hem-b)/step}
   }
   d.openings.value[i]=s.value
 }
 return more
}
