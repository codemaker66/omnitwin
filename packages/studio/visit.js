import {footsteps,walkKey,lookGain} from './footsteps.js'
import {direct} from './director.js'
import {closingFrame} from './dealPlan.js'
import {walkClear} from './placement.js'
import {walkSpace,chairPose,groundBlocker,slidePastChair} from './walkSpace.js'
import {walkSensitivity,lensStep} from './roomCamera.js'
import {track} from './response.js'
import * as T from './vendor/three.module.js'
const clamp=(a,b,c)=>Math.max(b,Math.min(c,a))
const pi=Math.PI
// Window joinery reaches -5.167 m, curtain ties -5.144 m. Keep 20 cm
// there and preserve the original camera mark for the guided balcony shot.
const centre=-.025,rail=-6.623,threshold=-4.94,clearOfJamb=-6.425
const balconyMark=-4.64,doorSide=4.79,fireplaceEnd=-9.73,stageEnd=9.83
const smooth=T.MathUtils.smoothstep
// Once the visitor has cleared both stone jambs there is room to move
// sideways along the rail. Walking and guided travel share this boundary.
export function balconyBounds(x,z){
   const offset=Math.abs(x-centre)
   return z>=rail&&(z>=threshold||offset<=.215||z<=clearOfJamb&&offset<=1.50)
}
const inRoom=(x,z)=>x>=fireplaceEnd&&x<=stageEnd&&z>=threshold&&z<=doorSide

// Find a seated composition among the actual tables. Prefer the inner end
// of an aisle, looking across the service toward the long axis of the room.
export function supperFrame(layout){
 const candidates=layout.filter(t=>t.dining)
   .sort((a,b)=>Math.hypot(a.x+2.3,a.z-2.22)-Math.hypot(b.x+2.3,b.z-2.22))
 let best=null,score=-Infinity
 for(const [index,t] of candidates.slice(0,12).entries()){
   const height=t.y+t.height*t.scale
   if(height>1.65)continue
   for(let j=0;j<24;j++){
     const theta=.66+Math.PI*j/12
     const u=Math.cos(theta),v=Math.sin(theta)
     const width=t.width*t.scale,depth=t.depth*t.scale
     const rim=t.shape==='round'?width*.5:
       .5*Math.min(width/Math.abs(Math.cos(theta+t.angle)),depth/Math.abs(Math.sin(theta+t.angle)))
     const reach=rim+(t.seats?.length ? .91 : .71)
     const x=t.x+u*reach,z=t.z+v*reach
     if(!inRoom(x,z)||!walkClear(layout,x,z,.17))continue
     const merit=.8*u+.61*v-.13*index+.34*Number(walkClear(layout,x,z,.38))
     if(merit<=score)continue
     score=merit
     best=[x,Math.max(1.17,height+.52),z,t.x-u*.17,height+.115,t.z-v*.17,43]
   }
 }
 return best??closingFrame(layout)
}
// Survey camera positions. A constant horizon and a gentle toe up keep
// the barrel of the room visible without applying a panorama projection.
export function walkCamera(camera,d,reduced=()=>false,manual=()=>{},response=()=>'balanced',furnished=()=>true,wake=()=>{}){
 let follow=false,detached=false,frameScale=1,mmRemainder=0,lastMM=0
 let optical=null
 let station='aisle',crossing=null
 let seat=null,transfer=null,scrollWalk=false
 const point=new T.Vector3(),feet=footsteps()
 const underSash=z=>Math.abs(z+5.79)<.34
 const opposite={w:'s',s:'w',a:'d',d:'a',arrowleft:'arrowright',arrowright:'arrowleft',arrowup:'arrowdown',arrowdown:'arrowup'}
 const keys=new Map()
 const velocity=[0,0,0,0],travel=[0,0,0,0]
 let angle=0,elevation=0,degrees=50
 let height=840,glide=null,zoomGoal=null,zoomSpeed=0,aspectScale=1
 const lensWidth=fov=>Math.tan(fov*pi/360)
 const lensAngle=width=>Math.atan(width)*360/pi
 const immediate=()=>reduced()||response()==='exact'
 const layout=()=>furnished()?d.layout??[]:[]
 function safe(x,z,seated=false){
   const a=clamp(x,fireplaceEnd,stageEnd),b=clamp(z,balconyMark,doorSide)
   if(!seated&&!walkClear(layout(),a,b))return false
   point.x=a;point.z=b;return true
 }
 function tryStep(x,z,hallOnly,slide=false){
   const canCross=!hallOnly&&d.balcony?.value===1&&d.balcony.goal===1
   const a=clamp(x,fireplaceEnd,stageEnd),b=clamp(z,canCross?rail:threshold,doorSide)
   if(!balconyBounds(a,b))return false
   // The open sash clears a standing visitor, not the top of a jump.
   if(underSash(b)&&point.y+feet.offset()>2.012)return false
   const room=layout()
   if(feet.level()>0){
     if(!walkSpace(room,a,b,feet.level(),point,point.y+feet.offset()+.14))return false
   }else{
     const hit=groundBlocker(room,a,b,point)
     if(hit){
       // Recheck the deflected step against the whole room once.
       const next=slide&&slidePastChair(hit,point,a,b)
       return !!next&&tryStep(next.x,next.z,hallOnly)
     }
   }
   point.x=a;point.z=b;return true
 }
 function shot(id){
   stop(true)
   if(detached)manual(false)
   station=id;follow=id==='handover';frameScale=1;detached=false;mmRemainder=0
   const [x,y,z,tx,ty,tz,lens]=id==='banquet'?closingFrame(layout()):id==='supper'?supperFrame(layout()):({
     window:[-8.615,1.412,-4.113,-9.035,.941,-5.611,45],
     balcony:[centre,1.473,-2.605,centre,1.20,-5.86,66],
     handover:[.54,1.49,-3.73,-.83,1.25,0,30],
     aisle:[9.0388,1.447,.0584,-7.9,3.23,0,55],
     doors:[.005,1.25,2.55,.005,1.38,5.28,57],
     entry:[-.1477,1.461,4.805,-2.65,2.58,-5.295,65],
     dome:[-.0891,1.4915,.03,-.002,8.6,0,63],
     fireplace:[-8.4092,1.443,.0372,6.4,2.84,-.63,52],
     corner:[8.79069,1.45406,4.79,-5.37,2.55,-1.42,55]
   })[id]
   // The banquet and detail tracks were composed for specific positions.
   // Other survey marks may be occupied after an edit. Search locally first.
   if(id==='balcony'){
     // Select the longest unobstructed sightline from the window inward.
     safe(x,balconyMark,true)
     for(let i=0;i<=40;i++){
       const q=balconyMark+(z-balconyMark)*i/40
       if(!safe(x,q))break
     }
   }else if(!safe(x,z,id==='supper'||id==='banquet')){
     safe(x,z,true)
     for(let i=1;i<=196;i++){
       const r=.19*Math.sqrt(i)
       if(safe(x+r*Math.cos(2.39996*i),z+r*Math.sin(2.39996*i)))break
     }
   }
   point.y=y;degrees=lens
   const dx=tx-point.x,dz=tz-point.z
   angle=id==='dome'?pi/2:Math.atan2(-dx,-dz)
   elevation=id==='dome'?pi/2-.001:Math.atan2(ty-y,Math.hypot(dx,dz))
 }
 function takeOver(){
   // The director already composed for this aspect. Keep its exact
   // vertical angle when the operator grabs the view, even at 13°.
   if(follow){detached=true;follow=false;optical=null;manual(true)}
 }
 function grab(){glide=null;crossing=null}
 function rotate(x,y){
   angle+=x
   elevation=clamp(elevation+y,-pi/2,pi/2)
 }
 function aim(dx,dy){
   if(!dx&&!dy)return
   grab()
   takeOver()
   velocity[2]=velocity[3]=0
   rotate(-dx*lookGain,-dy*lookGain)
 }
 function drag(dx,dy){
   if(dx===0&&dy===0)return
   grab()
   takeOver()
   velocity[2]=velocity[3]=0
   const [sx,sy]=walkSensitivity(camera.fov,height,elevation)
   rotate(dx*sx,dy*sy)
 }
 function coast(dx,dy){
   if(immediate()||follow)return
   const [sx,sy]=walkSensitivity(camera.fov,height,elevation)
   // A short, bounded glide with zero velocity and acceleration at rest.
   const x=dx*sx,y=dy*sy
   const scale=Math.min(1,.13/Math.hypot(x,y))
   glide={x:x*scale,y:y*scale,t:0,duration:response()==='cinema'?.25:.125}
 }
 function zoom(factor,direct=false){
   if(!Number.isFinite(factor)||factor<=0)return
   if(camera.userData.cine?.mm){
     zoomGoal=null;zoomSpeed=0
     // Keep panel values in whole millimetres but ease the actual lens.
     const lens=camera.userData.cine
     const start=optical?.lens===lens&&lens.mm===lastMM?optical.value:lens.mm
     const queued=lens.mm+(lens.mm===lastMM?mmRemainder:0)
     const reverse=(queued-start)*(factor-1)<0
     const precise=clamp((reverse?start:queued)*factor,14,90)
     lens.mm=lastMM=Math.round(precise);mmRemainder=precise-lastMM
     optical=direct||immediate()?null:{lens,value:start,goal:lens.mm,speed:reverse?0:optical?.speed??0}
   }else if(follow){
     const goal=optical&&!optical.lens?optical.goal:frameScale
     const reverse=(goal-frameScale)*(factor-1)>0
     const next=clamp((reverse?frameScale:goal)/factor,.65,2)
     optical={value:frameScale,goal:next,speed:reverse?0:optical?.speed??0}
     if(direct||immediate()){frameScale=next;optical=null}
   }else{
     optical=null
     // Work in the visible field, including the aspect correction. A scroll
     // in the opposite direction must leave either stop on the first tick.
     const scale=detached?1:aspectScale
     const lo=detached?12:Math.max(28,21*scale)
     const hi=detached?93:Math.min(93,81*scale)
     const visible=clamp(degrees*scale,lo,hi)
     const from=lensWidth(visible)
     degrees=visible/scale
     if(zoomGoal!==null&&(zoomGoal-from)*(factor-1)>0){zoomGoal=null;zoomSpeed=0}
     zoomGoal=clamp((zoomGoal??from)/factor,lensWidth(lo),lensWidth(hi))
     if(direct||immediate()){degrees=lensAngle(zoomGoal)/scale;zoomGoal=null;zoomSpeed=0}
   }
 }
 function cameraAt(w,h,cast){
   height=h
   if(follow&&cast){
     const shot=direct(cast,w,h,frameScale,reduced())
     point.set(shot.x,shot.y,shot.z)
     const dx=shot.tx-point.x,dz=-point.z
     angle=Math.atan2(-dx,-dz)
     elevation=Math.atan2(shot.ty-point.y,Math.hypot(dx,dz))
     degrees=shot.fov
   }
   camera.clearViewOffset()
   // The colonnade across Hutcheson Street is 83 m from the hall.
   camera.aspect=w/h;camera.near=.038;camera.far=110
   aspectScale=clamp(Math.sqrt(1.778*h/w),.76,1.35)
   camera.fov=follow||detached?degrees:clamp(degrees*aspectScale,28,93)
   const mm=optical?.lens?optical.value:camera.userData.cine?.mm
   if(mm)camera.fov=2*Math.atan(Math.min(24,36/camera.aspect)/(2*mm))*180/pi
   camera.position.copy(point)
   camera.position.y+=feet.offset()
   camera.rotation.set(elevation,angle,0,'YXZ')
   camera.updateMatrixWorld(true);camera.updateProjectionMatrix()
 }
 function space(){
   return walkSpace(layout(),point.x,point.z,feet.level())
 }
 function stop(leave=false){
   // Opening a panel or releasing pointer lock must not drop the visitor
   // through a platform. Scroll-out already carries the rise in its route.
   feet.stop(leave||scrollWalk||!feet.level()?0:space().floor)
   if(leave){seat=transfer=null;scrollWalk=false}
   keys.clear()
   velocity.fill(0)
   glide=crossing=optical=null;zoomGoal=null;zoomSpeed=0
 }
 // Interpolate the shortest yaw, adding the change incrementally so mouse
 // look remains responsive throughout sitting down and standing back up.
 function moveTo(to,targetYaw,targetPitch){
   const d=targetYaw-angle
   transfer={from:point.clone(),to,turn:Math.atan2(Math.sin(d),Math.cos(d)),
     tilt:targetPitch-elevation,progress:0,time:0,duration:.32+Math.min(.34,point.distanceTo(to)*.092)}
   if(immediate())moveSeat(1)
   wake()
 }
 function moveSeat(dt){
   const m=transfer
   m.time+=dt
   const t=immediate()?1:smooth(m.time,0,m.duration),delta=t-m.progress
   point.lerpVectors(m.from,m.to,t)
   rotate(delta*m.turn,delta*m.tilt)
   m.progress=t
   if(t===1)transfer=null
 }
 function sit(index,slot=null){
   if(seat||transfer||crossing||point.z<threshold)return false
   const chair=chairPose(layout(),index,slot)
   // Chairs may legally sit closer to a wall than the walking camera.
   // Stand up on the room side, keeping the seated eye above its cushion.
   if(!chair||Math.abs(chair.x)>=10.5675||Math.abs(chair.z)>=5.295)return false
   const from=point.clone()
   const eye=point.clone()
   eye.y+=feet.offset()
   stop(true)
   takeOver()
   seat={chair,index,slot,from}
   point.copy(eye)
   moveTo(new T.Vector3(chair.x,chair.y,chair.z),chair.yaw,slot==null?-.04:-.22)
   return true
 }
 function stand(){
   if(!seat)return false
   const {chair,from}=seat,room=layout()
   const clear=(x,z)=>inRoom(x,z)&&!groundBlocker(room,x,z)
   let to=null
   // Look beside the actual cushion first. In tightly packed theatre rows
   // return to the previous clear spot instead of putting a head in a chair.
   for(const r of [.51,.66]){
     for(const n of [0,2,-2,4,1,-1,3,-3]){
       const a=chair.yaw+n*pi/4,x=chair.x-r*Math.sin(a),z=chair.z-r*Math.cos(a)
       if(clear(x,z)){to=new T.Vector3(x,from.y,z);break}
     }
     if(to)break
   }
   if(!to&&clear(from.x,from.z))to=from
   for(let i=1;!to&&i<=400;i++){
     const r=.24*Math.sqrt(i)
     const x=chair.x+r*Math.cos(2.39996*i),z=chair.z+r*Math.sin(2.39996*i)
     if(clear(x,z))to=new T.Vector3(x,from.y,z)
   }
   if(!to)return false
   stop(true)
   moveTo(to,angle,elevation)
   return true
 }
 // Integrate the exponential response exactly over each interval.
 // Evaluating the area under the velocity curve makes even very brief
 // taps travel the same distance on fast and slow displays.
 function step(i,target,dt,immediate){
   const v=velocity[i]
   const tau=target===0?.041:v*target<0?.022:.032
   const next=immediate?target:target+(v-target)*Math.exp(-dt/tau)
   travel[i]=dt*target+(immediate?0:(v-next)*tau)
   velocity[i]=Math.abs(next)<.0002?0:next
 }
 const dir=(plus,minus)=>Number(keys.has(plus))-Number(keys.has(minus))
 // A guided camera move and manual walking use the same doorway, deck
 // limits, and furnished collision test. A drag or movement key takes over.
 function stepThrough(){
   if(!d.balcony||d.balcony.value!==1||!d.balcony.goal||crossing||seat||transfer)return false
   const back=point.z<threshold
   const path=[point.clone()]
   const via=(x,z)=>path.push(new T.Vector3(x,point.y,z))
   if(back){
     if(point.z<=clearOfJamb)via(centre,point.z)
     via(centre,balconyMark)
     let end=balconyMark
     for(let i=1;i<=40;i++){
       const z=balconyMark+2.035*i/40
       if(groundBlocker(layout(),centre,z))break
       end=z
     }
     via(centre,end) // Remain on the Hall side of the closing leaves.
   }else{
     via(centre,balconyMark)
     via(centre,-6.546)
   }
   let distance=0
   const stops=[0]
   for(let i=1;i<path.length;i++){
     const a=path[i-1],b=path[i]
     const length=Math.hypot(b.x-a.x,b.z-a.z)
     const steps=Math.max(1,Math.ceil(length/.035))
     for(let j=1;j<=steps;j++){
       const x=a.x+(b.x-a.x)*j/steps,z=a.z+(b.z-a.z)*j/steps
       if(!balconyBounds(x,z)||groundBlocker(layout(),x,z))return false
     }
     stops.push(distance+=length)
   }
   stop()
   takeOver()
   crossing={path,stops,distance,elapsed:0,duration:(back?1.47:2.02)+distance*.54,
     pan:.821+.36*(1-smooth(camera.aspect,.46,1.46)),
     angle,elevation,degrees,back,turn:Math.atan2(-Math.sin(angle),Math.cos(angle))}
   return true
 }
 function cross(dt){
   const a=crossing
   a.elapsed+=dt
   const raw=reduced()?1:Math.min(1,a.elapsed/a.duration)
   const t=smooth(raw,a.back?.055:0,a.back?1:.868),u=a.distance*t
   let i=1
   while(i<a.stops.length-1&&a.stops[i]<u)i++
   const f=clamp((u-a.stops[i-1])/Math.max(1e-8,a.stops[i]-a.stops[i-1]),0,1)
   point.lerpVectors(a.path[i-1],a.path[i],f)
   // Look along the balustrade at the same eye height in both directions.
   const turn=a.back?smooth(raw,0,.38):smooth(raw,0,.52)
   angle=a.angle+a.turn*turn-(a.back?0:a.pan*smooth(raw,.605,1))
   elevation=T.MathUtils.lerp(a.elevation,a.back?-.084:.05,
     a.back?smooth(raw,0,.52):smooth(raw,.38,.985))
   degrees=T.MathUtils.lerp(a.degrees,66,t)
   if(raw===1)crossing=null
 }
 function tick(seconds){
   let left=clamp(seconds,0,.084)
   if(seat){
     const room=layout(),{chair}=seat
     let pose=chairPose(room,seat.index,seat.slot)
     if(pose?.id!==chair.id){
       // Deleting another piece can move the occupied chair to a new index.
       seat.index=room.findIndex(item=>item.id===chair.id||item.seats?.some(s=>s.id===chair.id))
       const found=room[seat.index]
       seat.slot=found?.id===chair.id?null:found?.seats?.findIndex(s=>s.id===chair.id)
       pose=chairPose(room,seat.index,seat.slot)
     }
     if(!pose||pose.x!==chair.x||pose.z!==chair.z||pose.y!==chair.y||pose.yaw!==chair.yaw)stand()
   }
   if(transfer){moveSeat(left);return true}
   if(crossing){cross(left);return true}
   const snap=immediate()
   let moving=false
   if(glide&&snap)grab()
   if(glide){
     const g=glide,from=g.t
     g.t=Math.min(1,from+left/g.duration)
     const delta=(1-from)**3-(1-g.t)**3
     rotate(g.x*delta,g.y*delta)
     if(g.t===1)grab()
     moving=true
   }
   if(optical?.lens&&(optical.lens!==camera.userData.cine||optical.goal!==optical.lens.mm))optical=null
   if(optical){
     const o=optical
     ;[o.value,o.speed]=lensStep(o.value,o.goal,o.speed,left,snap?'exact':response(),track)
     if(!o.lens)frameScale=o.value
     if(o.value===o.goal)optical=null
     moving=true
   }
   if(zoomGoal!==null){
     const scale=detached?1:aspectScale
     const [width,v]=lensStep(lensWidth(degrees*scale),zoomGoal,zoomSpeed,left,snap?'exact':response(),track)
     degrees=lensAngle(width)/scale
     zoomSpeed=v
     if(width===zoomGoal)zoomGoal=null
     moving=true
   }
   if(!keys.size&&!velocity.some(Boolean)&&!feet.active()&&(!feet.level()||space().floor===feet.level()))return moving
   if(left>0)takeOver()
   integrate(left,snap,false)
   return true
 }
 // The scroll-in view owns the lens and yaw. Share the same buffered
 // keys, acceleration, collision checks and wall sliding as Step inside.
 function walkFrom(eye,yaw,seconds){
   scrollWalk=true
   if(!keys.size&&!velocity.some(Boolean)&&!feet.active()&&(!feet.level()||space().floor===feet.level()))return false
   point.copy(eye)
   angle=yaw
   integrate(clamp(seconds,0,.084),immediate(),true)
   eye.copy(point)
   return true
 }
 function integrate(left,snap,hallOnly){
   while(left>0){
     let dt=Math.min(left,1/120)
     for(const key of keys.values())if(!key.held)dt=Math.min(dt,key.buffer)
     const fw=dir('w','s'),rt=dir('d','a')
     if(feet.active()||feet.level()){
       const {floor,ceiling}=space()
       const clearance=Math.min(ceiling-.14,underSash(point.z)?2.01:Infinity)
       feet.advance(dt,Math.max(0,clearance-point.y),snap,floor)
     }
     const speed=feet.speed(fw)/Math.max(1,Math.hypot(fw,rt))
     const pan=clamp(camera.fov/52,.23,1.16)
     step(0,speed*fw,dt,snap)
     step(1,speed*rt,dt,snap)
     step(2,1.27*pan*dir('arrowleft','arrowright'),dt,snap)
     step(3,.96*pan*dir('arrowup','arrowdown'),dt,snap)
     const theta=angle+travel[2]*.5
     const dx=Math.cos(theta)*travel[1]-Math.sin(theta)*travel[0]
     const dz=-Math.cos(theta)*travel[0]-Math.sin(theta)*travel[1]
     // Resolve a glancing step as one vector before trying the axes
     // separately for walls, other furniture and tight corners.
     if((dx||dz)&&!tryStep(point.x+dx,point.z+dz,hallOnly,true)&&dx&&dz){
       tryStep(point.x+dx,point.z,hallOnly)
       tryStep(point.x,point.z+dz,hallOnly)
     }
     angle+=travel[2]
     if(travel[3])rotate(0,travel[3])
     for(const [k,key] of keys){
       key.buffer=Math.max(0,key.buffer-dt)
       if(!key.held&&key.buffer===0)keys.delete(k)
     }
     left-=dt
   }
 }
 function reset(){shot(station)}
 // Remember the preset for Reset, but only offer to open the sash while
 // the visitor is still looking at the bay. Use the current walk pose
 // because the view matrix is updated later in the frame.
 function bayInView(){
   const dx=point.x-centre,dz=point.z+5.86
   if(Math.hypot(dx,dz)>4.5)return false
   const ahead=dx*Math.sin(angle)+dz*Math.cos(angle)
   if(ahead<=0)return false
   const side=dx*Math.cos(angle)-dz*Math.sin(angle)
   const half=camera.fov*pi/360
   return Math.abs(side)<=.446+ahead*camera.aspect*Math.tan(half)&&
     Math.abs(elevation-Math.atan2(1.2-point.y,ahead))<=half+Math.atan2(.70,ahead)
 }
 function press(e){
   const k=walkKey(e)??e.key.toLowerCase()
   const movement=Object.hasOwn(opposite,k)
   if(seat&&(k==='jump'||k==='sneak'||/^[wasd]$/.test(k))){
     if(!e.repeat)stand()
     if(seat||k==='jump'||k==='sneak'){e.preventDefault();return true}
   }
   if(movement||k==='jump'||k==='sneak'||k==='sprint'){
     // OS repeat must not revive input cancelled by a cut or blur.
     if(!e.repeat){
       if(k!=='sprint')grab()
       feet.press(k,e.timeStamp??performance.now())
       if(movement){
         const other=opposite[k]
         if(!keys.get(other)?.held)keys.delete(other)
         keys.set(k,{held:true,buffer:.052})
       }
     }
   }else if(k==='0')reset()
   else if(k==='+'||k==='=')zoom(1.085)
   else if(k==='-')zoom(.92)
   else return false
   e.preventDefault()
   return true
 }
 window.addEventListener('keyup',e=>{
   const k=walkKey(e),key=keys.get(k)
   feet.release(k,e.timeStamp??performance.now())
   if(feet.active())wake()
   if(!key)return
   if(key.buffer>0)key.held=false
   else keys.delete(k)
 })
 window.addEventListener('blur',()=>stop())
 return {shot,grab,aim,drag,coast,offset:feet.offset,lookGain,zoom,cameraAt,press,tick,stop,reset,stepThrough,walkFrom,
   sit,stand,get seated(){return !!seat},
   balconyStatus:()=>({away:!seat&&!transfer&&point.z<threshold,moving:!!crossing,station:station==='balcony'&&bayInView()})}
}
