// A two-bone leg rig for the Y-up, +Z-facing Business pair. Everything
// through the ankle is solved in the actor's unscaled local frame. World
// marks are computed from the route itself, never from the previous frame.
import {Vector3,Quaternion,AnimationClip} from './vendor/three.module.js'

const V=()=>new Vector3(),Q=()=>new Quaternion()
const yAxis=new Vector3(0,1,0),xAxis=new Vector3(1,0,0)
const {min,max,cos,sin,atan2,sqrt,abs,PI}=Math
const TAU=2*PI
const clamp=x=>max(0,min(1,x))
const smooth=x=>{x=clamp(x);return x*x*(3-2*x)}
const lerp=(a,b,u)=>a+(b-a)*u
const unwrap=a=>atan2(sin(a),cos(a))
const softMin=(a,b,width)=>min(a,b)-width*.25*clamp(1-abs(a-b)/width)**2
const support=.286 // 57.2% stance, including double support

// Read lengths, ankle height and heel / toe pivots from the actual
// bind pose. The two skeletons use different shoes and limb lengths.
function leg(body,sole,sign){
 const suffix=sign>0?'_L':'_R'
 const bone=name=>body.getObjectByName(name+suffix)
 const thigh=bone('UpperLeg'),shin=bone('LowerLeg'),foot=bone('Foot')
 const length=shin.position.length(),lower=foot.position.length()
 const p=V(),box={heel:Infinity,toe:-Infinity,depth:0}
 const {position,skinIndex}=sole.geometry.attributes
 const id=sole.skeleton.bones.indexOf(foot)
 for(let i=0;i<position.count;i++)if(skinIndex.getX(i)===id){
   p.fromBufferAttribute(position,i).applyMatrix4(sole.bindMatrix).applyMatrix4(sole.skeleton.boneInverses[id])
   box.heel=min(box.heel,p.z);box.toe=max(box.toe,p.z);box.depth=max(box.depth,-p.y)
 }
 if(!box.depth||box.toe<=box.heel)throw Error('Missing shoe bind geometry for '+suffix)
 const rest=V().setFromMatrixPosition(sole.skeleton.boneInverses[id].clone().invert())
 return {sign,thigh,shin,foot,rest,...box,length,lower,offset:V(),ankle:V(),orientation:Q(),reach:length+lower}
}

// Estimate a natural stride as four forward excursions. Sample each
// rig's local FK tracks so the shorter legs retain a shorter stride.
function stride(clip,pair){
 const rotations=bone=>clip.tracks.find(t=>t.name===bone.name+'.quaternion').createInterpolant()
 const pelvis=rotations(pair[0].thigh.parent)
 const a=Q(),b=Q(),c=Q(),p=V()
 let sum=0
 for(const j of pair){
   const thigh=rotations(j.thigh),shin=rotations(j.shin)
   let far=0
   for(let i=0;i<96;i++){
     const t=i*clip.duration/96
     a.fromArray(pelvis.evaluate(t))
     b.fromArray(thigh.evaluate(t))
     c.fromArray(shin.evaluate(t))
     p.copy(j.foot.position).applyQuaternion(c).add(j.shin.position).applyQuaternion(b)
       .add(j.thigh.position).applyQuaternion(a)
     far=max(far,p.z)
   }
   sum+=far
 }
 return 2*sum
}

export function footwork(body,animations){
 const hips=body.getObjectByName('Hips')
 let sole
 body.traverse(o=>{if(o.isSkinnedMesh&&o.material.name.startsWith('Sole'))sole=o})
 const pair=[leg(body,sole,-1),leg(body,sole,1)]
 const walk=AnimationClip.findByName(animations,'Walk')
 const duration=walk.duration
 const hipTrack=walk.tracks.find(t=>t.name==='Hips.position')
 const elevation=hipTrack.createInterpolant()
 const summit=elevation.evaluate(0)[1]
 // Match the clip's peak forward reach at opposite heel strikes. In
 // these tracks right support is centred on 0, left on half a cycle.
 const scale=pair[0].reach/.866
 const pace=.69, strideRate=max(0,1/stride(walk,pair)-pace/1.17), pivotRate=.39
 const cycles=(t,p)=>pace*t+strideRate*p.distance+pivotRate*(p.torsion??0)
 const rate=p=>pace+strideRate*p.speed+pivotRate*abs(p.turn??0)
 function gait(t,sample){
   const now=sample(t),elapsed=cycles(t,now),phase=elapsed-Math.floor(elapsed)
   const weight=clamp(max(now.weight,.27*smooth(abs(now.turn??0)/2.35)))
   return {sample,t,now,elapsed,phase,weight,time:phase*duration}
 }

 // Invert the gait clock for a foot's mid-stance instant. Positive base
 // cadence bounds the bracket even while paused. Use a bounded
 // Newton solve, with bisection if the derivative takes us out of range.
 function mark(g,phase){
   const delta=phase-g.elapsed
   if(abs(delta)<1e-10)return g.now
   let a=g.t+min(0,delta/pace),b=g.t+max(0,delta/pace)
   let u=g.t+delta/rate(g.now)
   for(let i=0;i<30;i++){
     const p=g.sample(u),res=cycles(u,p)-phase
     if(abs(res)<1e-8)return p
     if(res<0)a=u;else b=u
     const next=u-res/rate(p)
     u=(i<6&&next>a&&next<b)?next:(a+b)*.5
   }
   return g.sample(u)
 }

 // The flat shoe locks to a single mark. During rollover the pivot moves
 // from its heel to its toe. While airborne, the ankle follows a C1 curve
 // between the two marks and arcs slightly away from the passing leg.
 const pitchQ=Q()
 function target(g,j){
   const offset=j.sign>0?.5:0
   const anchor=Math.floor(g.elapsed-offset)+offset,u=g.elapsed-anchor
   const a=mark(g,anchor),b=mark(g,anchor+1)
   const s=clamp((u-support)/(1-2*support))
   const w=smooth(s),step=sin(PI*s)**2
   const lead=clamp((b.distance-a.distance)/(1.20*scale))
   const pivot=abs(unwrap(b.yaw-a.yaw))
   const active=clamp(lead+pivot*.28)
   const push=clamp(max(a.speed/1.17,lead)),catchUp=clamp(max(b.speed/1.17,lead))
   const pitch=s===0?.53*push*smooth((u-.10)/(support-.10)):
       s===1?-.24*catchUp*smooth((1-u-.115)/(support-.115)):
       lerp(push*(.53+.115*smooth(s/.2)),catchUp*(-.28+.04*smooth((s-.78)/.22)),smooth((s-.2)/.58))
   const yaw=a.yaw+unwrap(b.yaw-a.yaw)*w
   const dx=lerp(a.x,b.x,w)-g.now.x,dz=lerp(a.z,b.z,w)-g.now.z
   const heading=unwrap(yaw-g.now.yaw)
   const activity=p=>p.weight-.13*smooth(abs(p.turn??0))
   const width=j.rest.x*(1-.23*lerp(activity(a),activity(b),w))+j.sign*.019*step*active
   const fore=j.rest.z-.035*lerp(a.weight,b.weight,w)
   const toeOut=j.sign*.048
   // Place a virtual rocker on the extremal sole vertex. A smooth max
   // rounds off the height transition only while the foot is in the air.
   const pivotZ=pitch<0?j.heel:j.toe
   const roll=pivotZ*(1-cos(pitch))+j.depth*sin(pitch)
   // A final shuffle or pivot can swing the heel a long way while the
   // hips barely move. Estimate the change of footprint including lever
   // arm about the toe. Keep the original envelope exactly zero in stance.
   const adjustment=Math.hypot(b.x-a.x,b.z-a.z)+.22*pivot+.075*abs(a.weight-b.weight)
   const minimum=.012*smooth(adjustment/.042)
   const up=sin(pitch),rise=step*max(minimum,active*scale*(.051-.022*lead*smooth(1-abs(2*s-1))))
   const blend=(j.toe-j.heel)*up
   const y=.005+j.depth*cos(pitch)+.5*((j.toe+j.heel)*up+Math.hypot(blend,rise*.58))+rise
   const c=cos(g.now.yaw),sn=sin(g.now.yaw),h=heading+toeOut
   j.ankle.set(c*dx-sn*dz+cos(heading)*width+sin(heading)*fore+sin(h)*roll,
     y,sn*dx+c*dz-sin(heading)*width+cos(heading)*fore+cos(h)*roll)
   j.orientation.setFromAxisAngle(yAxis,h).multiply(pitchQ.setFromAxisAngle(xAxis,pitch))
   j.facing=.55*h
   j.offset.copy(j.thigh.position).applyQuaternion(hips.quaternion)
 }

 const hip=V(),axis=V(),pole=V(),knee=V(),along=V(),desired=V()
 const thighQ=Q(),shinQ=Q(),swing=Q()
 function align(q,segment,facing){
   q.setFromAxisAngle(yAxis,facing)
   along.copy(segment).normalize().applyQuaternion(q)
   return q.premultiply(swing.setFromUnitVectors(along,desired.normalize()))
 }
 function solveLeg(j){
   hip.addVectors(hips.position,j.offset)
   axis.subVectors(j.ankle,hip)
   const reach=axis.length()
   axis.multiplyScalar(1/reach)
   // Forward pole, turned slightly outward. Project it onto the knee
   // circle to keep the bend continuous even near full extension.
   pole.set(sin(j.facing)+.055*j.sign,0,cos(j.facing))
   pole.addScaledVector(axis,-pole.dot(axis)).normalize()
   const distance=(j.length*j.length-j.lower*j.lower+reach*reach)/(2*reach)
   const radius=sqrt(max(0,j.length*j.length-distance*distance))
   knee.copy(hip).addScaledVector(axis,distance).addScaledVector(pole,radius)
   desired.subVectors(knee,hip)
   align(thighQ,j.shin.position,j.facing*.74)
   desired.subVectors(j.ankle,knee)
   align(shinQ,j.foot.position,j.facing)
   j.thigh.quaternion.copy(hips.quaternion).invert().multiply(thighQ)
   j.shin.quaternion.copy(thighQ).invert().multiply(shinQ)
   j.foot.quaternion.copy(shinQ).invert().multiply(j.orientation)
 }

 function solve(g){
   body.position.set(0,0,0)
   const sway=max(g.weight,.88*smooth(abs(g.now.turn??0)/1.8))
   const h=hip.copy(hips.position)
   h.x+=(-.021*scale*sway*cos(g.phase*TAU)-.28*hips.quaternion.z)
   h.z+=.004*g.weight
   // Lower the pelvis to keep both targets reachable, with a soft knee
   // limit at terminal extension. Never scale a limb or snap a foot.
   // Smooth the sampled hip bounce and put its trough just before the
   // support exchange. Preserve the idle component and upper body offsets.
   const riding=summit-.009-.0187*(1-cos(2*TAU*(g.phase+.03)))
   let height=h.y+.002+(riding-elevation.evaluate(g.time)[1])*g.weight
   for(const j of pair){
     target(g,j)
     const dx=h.x+j.offset.x-j.ankle.x,dz=h.z+j.offset.z-j.ankle.z
     const cap=j.ankle.y-j.offset.y+sqrt(max(0,(j.reach-.00125)**2-dx*dx-dz*dz))
     height=softMin(height,cap,.016)
   }
   body.position.subVectors(h.setY(height),hips.position)
   for(const j of pair){
     j.ankle.sub(body.position)
     solveLeg(j)
   }
 }
 return {gait,solve}
}
