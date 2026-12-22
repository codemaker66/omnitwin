// The GLBs supply a resting pose and a gait. This controller layers a small,
// timed performance over those clips. It has no history-dependent springs, so
// scrubbing the clock and baking the current frame yield the same performance.
import {Vector3,Quaternion,Matrix4,Euler} from './vendor/three.module.js'

const sat=x=>Math.max(0,Math.min(1,x))
const clamp=(x,m)=>Math.min(m,Math.max(-m,x))
const {sin,cos,PI}=Math
const vec=()=>new Vector3()
const rot=()=>new Quaternion()
const at=(body,n)=>{
 const joint=body.getObjectByName(n)
 if(!joint?.isBone)throw Error('Missing performance joint '+n)
 return joint
}

// +Z is the thumb / elbow-flexion direction in this pair of rigs. The bind
// arms are oblique. Reconstruct a separate flexion axis from each bone's
// actual child vector so sleeve seams stay on the same side of the joint.
function arm(body,side){
 const suffix=side>0?'_L':'_R'
 const upper=at(body,'UpperArm'+suffix),fore=at(body,'LowerArm'+suffix),hand=at(body,'Hand'+suffix)
 const a=fore.position.length(),b=hand.position.length(),reach=a+b
 const M=new Matrix4(),third=vec(),axis=vec()
 function bind(link){
   const along=link.position.clone().normalize()
   axis.crossVectors(along,third.set(0,0,1)).normalize()
   return rot().setFromRotationMatrix(M.makeBasis(axis,along,third.crossVectors(axis,along))).invert()
 }
 const upperBind=bind(fore),lowerBind=bind(hand)
 const direct=vec(),bend=vec(),u=vec(),v=vec(),hinge=vec()
 const upperQ=rot(),foreQ=rot(),twist=rot(),palmAxis=hand.position.clone().normalize()
 const hingeLocal=vec().crossVectors(palmAxis,vec().set(0,0,1)).normalize()
 function frame(out,along,fromBind){
   return out.setFromRotationMatrix(M.makeBasis(hinge,along,third.crossVectors(hinge,along))).multiply(fromBind)
 }
 function place(chest,amount,present,beat,sweep){
   if(amount<=0)return
   // Local offsets from the shoulder, expressed as a fraction of reach.
   // A quiet conversational beat is low and close to the jacket. A welcome
   // opens the elbow to the side with an upturned, slightly relaxed hand.
   direct.set(side*(.026+.219*present+.044*sweep),-.522+.187*present+.039*beat,
              .468+.23*present+.033*sweep)
   const distance=Math.min(.949,direct.length())*reach
   direct.normalize()
   bend.set(side*(.136+.05*present),-1,-.39)
   bend.addScaledVector(direct,-bend.dot(direct)).normalize()
   const projected=(a*a-b*b+distance*distance)/(2*distance)
   const radius=Math.sqrt(Math.max(0,a*a-projected*projected))
   u.copy(direct).multiplyScalar(projected).addScaledVector(bend,radius)
   v.copy(direct).multiplyScalar(distance).sub(u).normalize()
   u.normalize()
   hinge.crossVectors(u,v).normalize()

   frame(upperQ,u,upperBind)
   frame(foreQ,v,lowerBind)
   // The forearm supplies most of the supination. The hand contributes
   // its last few degrees along with a small, delayed wrist extension.
   foreQ.multiply(twist.setFromAxisAngle(palmAxis,-side*(.55+.46*present+.062*beat)))
   foreQ.premultiply(twist.copy(upperQ).invert())
   upperQ.premultiply(twist.copy(chest).invert())
   upper.quaternion.slerp(upperQ,amount)
   fore.quaternion.slerp(foreQ,sat(amount*(1.16-.16*amount)))
   hand.quaternion.multiply(twist.setFromAxisAngle(palmAxis,-side*(.105+.061*present)*amount))
   hand.quaternion.multiply(twist.setFromAxisAngle(hingeLocal,-(.18+.064*sweep)*amount*amount))
 }
 return {upper,fore,hand,place}
}

// The breath and attention rhythms have deliberately unrelated frequencies.
// Ease only these idle offsets across a repeat. Gesture envelopes, clip time
// and the measured walking phase still come from the current route sample.
function rest(out,t){
 out[0]=sin(t*1.47+.33*sin(.73*t))
 out[1]=sin(t*2.42+.47*sin(t*3.14))
 out[2]=sin(1.27*t)
 out[3]=sin(t*2.91)
 out[4]=sin(t*1.24)
 out[5]=sin(1.78*t)
 out[6]=sin(t*1.96)
 out[7]=sin(.947*t)
}

export function acting(body,name){
 const idle=new Float64Array(8),seam=new Float64Array(8)
 const shorter=name==='woman'
 const spine=at(body,'Spine'),chest=at(body,'Chest'),neck=at(body,'Neck'),head=at(body,'Head')
 const left=arm(body,1),right=arm(body,-1)
 const bones=[spine,chest,neck,head,left.upper,left.fore,left.hand,right.upper,right.fore,right.hand]
 const original=bones.map(b=>b.quaternion.clone())
 const euler=new Euler(),tilt=rot(),torso=rot(),local=rot()
 let applied=false
 function reset(){
   if(!applied)return
   for(let i=0;i<bones.length;i++)bones[i].quaternion.copy(original[i])
   applied=false
 }
 function layer(joint,pitch,yaw,roll){
   joint.quaternion.multiply(tilt.setFromEuler(euler.set(pitch,yaw,roll,'YXZ')))
 }
 function update(clock,info){
   for(let i=0;i<bones.length;i++)original[i].copy(bones[i].quaternion)
   applied=true
   const t=clock+(shorter?.47:2.12)
   const step=(info.phase||0)*PI*2
   const walk=sat(info.weight||0),stride=Math.min(1.25,(info.speed||0)/1.16)
   const turning=Math.tanh((info.turn||0)*.51)
   const calm=(1-walk)*(1-.32*Math.abs(turning))
   const talk=sat(info.talk||0)*calm,listen=sat(info.listen||0)*calm
   const welcome=sat(info.welcome||0)*calm
   const look=clamp((info.gaze||0)+.205*turning,1.06)
   rest(idle,t)
   if(info.duration && clock>info.duration-1.25){
     const u=sat(1+(clock-info.duration)/1.25)
     const w=u*u*(3-2*u)
     rest(seam,t-info.duration)
     for(let i=0;i<idle.length;i++)idle[i]+=(seam[i]-idle[i])*w
   }
   const breath=idle[0]
   const beat=.66*sin(5.8*t+.59*sin(t*2.27))+.34*sin(8.23*t-.7)
   const sweep=idle[1]
   // Bias toward stillness. A single nod has a relatively quick accent
   // and an easement back into listening. No phase state to reset on seek.
   const accent=(clock-((info.greeter??shorter)?3.33:1.82))*2.47
   const nod=listen*(.017+.118*((1+cos(accent))*.5)**12-.023*((1+cos(accent-.97))*.5)**12)
   const conversational=Math.min(1,listen+talk+welcome)
   const counter=walk*sin(step)
   const sway=.009*idle[2]*calm+.011*counter
   const lift=.009*breath+.003*idle[3]
   const turnTo=look*.213+.048*turning
   const lean=.02*listen+.015*talk+.012*stride
   layer(spine,lean-lift*.72,.41*turnTo-.012*counter,-sway)
   layer(chest,lift*.63+.006*talk*beat,.59*turnTo-.023*counter,sway*.42-.014*welcome)
   layer(neck,-lean*.47+nod*.42+lift*.41,.422*look+.019*idle[4],.005*sweep+.019*listen)
   layer(head,nod*.58+.022*talk*beat+.013*idle[5]
      +(shorter?-.046:.046)*conversational,.365*look+.025*idle[6],
      -.013*idle[7]+.009*counter-.014*talk)
   // Relax the default symmetric arm tracks. The trailing forearm flexes
   // through the stride; the off-hand stays low during an invitation.
   layer(left.upper,.014*calm,.012*counter,(shorter?.064:.036)-.011*counter+.011*breath)
   layer(right.upper,-.017*calm,.012*counter,(shorter?-.057:-.042)-.011*counter+.009*breath)
   layer(left.fore,-.12-.03*walk+.042*counter,0,0)
   layer(right.fore,-.083-.03*walk-.042*counter,0,0)
   const speech=talk*(.59+.104*beat)
   const gesture=welcome+(1-welcome)*speech
   if(gesture>.00001){
     // Convert from character space back to the upper arm's parent space.
     // The parent may itself be translated or rotated anywhere in the room.
     body.getWorldQuaternion(local).invert()
     chest.getWorldQuaternion(torso).premultiply(local)
     const active=(info.greeter??shorter)?right:left
     active.place(torso,gesture,welcome,beat,sweep)
   }
 }
 // Reset prior to sampling the mixer, including on paused/static frames.
 // A constant animation track may omit writes when the clip time is held.
 update.reset=reset
 return update
}
