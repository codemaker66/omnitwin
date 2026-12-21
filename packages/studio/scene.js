import {cityPan} from './cityPan.js'
import {shareLanding,frontExposure,entranceShot} from './hallFront.js'
import {glideBearing,glideDuration,glideCue} from './roomGlide.js'
import {roomDeal} from './dealDirector.js'
import {planSwoop,applySwoop,hallSection,liftFrom,diveStart,diveSpan} from './roomSwoop.js'
import {hallWalkInput} from './hallWalkInput.js'
import {walkTools} from './walkTools.js'
import {prepareWalkEdit} from './walkEdit.js'
import {stackTarget,joinedDecks,pitch,layers,offset} from './stacks.js'
import {previewStack} from './stackEdit.js'
import {arrival} from './arrival.js'
import {roomAtlas,mapLimit,mapExtent,fitStorey,releaseAnchor} from './roomAtlas.js'
import {floorLeader,smoothSections,eventLeader} from './wallReveal.js'
import {idleCadence} from './idleCadence.js'
import {candleClock,candleTime} from './candle.js'
import {prepareBanquet} from './banquetBatch.js'
import {hitSetting,plainPress} from './seatHit.js'
import {updateNameCards} from './tableCards.js'
import {frameMeter} from './pulse.js'
import {rehearsal} from './guests.js'
import {soundstage} from './audio.js'
import {aerial} from './aerial.js'
import {withDetail} from './detail.js'
import {hitLamp,lampAnchor} from './lightpick.js'
import {fixtures} from './fixtures.js'
import {practicalUniforms,refreshPractical} from './transport.js'
import {horizon} from './horizons.js'
import {hitCloth,setOpening,drawCurtains,stepCloth,getOpening,treatment} from './dressings.js'
import {backdrop} from './weather.js'
import {walkCamera} from './visit.js'
import {reviewDoor} from './clearance.js'
import * as T from './vendor/three.module.js'
import {V,ease,clamp,mix,json} from './atelier.js'
import {studio,climate,windTime} from './finish.js'
import {collection,prepareLayout,prepareWalkLayout,buildUp,makeContext,shadow,resetTables,initialTables} from './collection.js?depth=07'
import {outside,cityView} from './street.js'
import {buildStair} from './stairs.js?clean=06'
import {saveHall,entranceMoves,previewHall} from './plan-link.js'
import {steering,flick,pair,zoomAbout,track,cameraDragSign} from './response.js'
import {itinerary} from './itinerary.js'
import {guestTrails} from './guestTrails.js'
import {candidate,obstruction,placement,placementInk,containsPoint,gripHeight,exitConflict,footprint,firstBlockedExit,onDeck} from './placement.js'
import {pieceGroups} from './pieceGroups.js'
import {groupPlacement,groupBounds,groupTransform,groupAlign} from './groupPlacement.js'
import {floorInk,hallFloor,floorBox,inBox,togglePiece,describeSet} from './floorSelection.js'
import {roomFlick,roomNavigation,roomSensitivity,scrollInput,lensStep,dollyAngle} from './roomCamera.js'
const subpixels=[[-.375,.125],[.125,.375],[.375,-.125],[-.125,-.375]]
// Symmetric, stratified 8x pattern. Keep the centroid on the actual ray.
const stillPattern=[[1,-3],[-1,3],[5,1],[-3,-5],[-5,5],[-7,-1],[3,7],[7,-7]].map(([x,y])=>[x/16,y/16])
const PI=Math.PI,cap=(x,a,b)=>Math.max(a,Math.min(x,b))
function overviewMode(mode,constrained=false){
 const quality=new URLSearchParams(location.search).get('quality')
 return quality!=='full'&&(mode==='building'||mode==='event'||mode==='floor'||mode==='room'&&(quality==='light'||constrained))
}
const hall='grand-hall', preferences={
 [hall]:[-.49,.46],saloon:[1.97,.53],stairs:[-.45,.585],foyer:[1.19,.59],reception:[2.95,.62],
 'robert-adam':[-.19,.66],north:[1.48,.64],south:[-1.432,.59],lady:[2.77,.49],deacon:[2.4,.565]
}
function includes(p,loop){
 let test=false
 for(let j=loop.length-1,i=0;i<loop.length;j=i++){
  const [x,z]=loop[i],[u,w]=loop[j]
  if((z>p.z)!==(w>p.z)&&p.x<(u-x)*(p.z-z)/(w-z)+x)test=!test
 }
 return test
}
const corners=(list,low,high)=>list.flatMap(([x,z])=>[V(x,low,z),V(x,high,z)])
export async function makeScene(canvas,ui){
 const scene=new T.Scene(),cam=new T.PerspectiveCamera(20,1,1,600)
 const gfx=await studio(canvas,scene,cam,ui.onRenderer),ray=new T.Raycaster()
 const air=aerial(scene,climate,windTime)
 let levelsLive=null, openingsLive=null
 const [rooms,sheets]=await Promise.all([collection(scene),json('tracery')])
 let inside=false,macro=false,dusk=0,weather=null
 let previewing=false,settleSky
 function tune(sample,scrubbing=false){
    clearTimeout(settleSky);previewing=scrubbing
    if(scrubbing)settleSky=setTimeout(()=>{previewing=false;redraw()},120)
    weather=sample;dusk=sample.night;air.tune(sample)
    for(const d of all){
      d.horizon??={value:new Float32Array(5).fill(1)}
      for(let i=0;i<5;i++){
        const edge=horizon(d.id,i,sample.source.azimuth)
        d.horizon.value[i]=edge===null?1:ease((sample.source.altitude-edge+2.5)/5)
      }
    }
    gfx.sky?.(sample)
    force=true;redraw()
 }
 // Coalesce live slider input into a single GPU update per visible room.
 const fading=new Map()
 function lightLevels(id,values,instant=false){
   const d=rooms[id]
   if(!d?.ready||!d.root.visible)return
   const levels=practicalUniforms(id,d).lampLevel.value
   fading.set(id,{from:levels.slice(0,values.length),goal:values.slice(),elapsed:0,duration:instant||ui.reduced()?0:.34})
   redraw()
 }
 function stepLights(dt,snap=false){
   for(const [id,fade] of fading){
     const d=rooms[id]
     if(!d.root.visible){fading.delete(id);continue}
     const a=practicalUniforms(id,d).lampLevel.value
     fade.elapsed+=Math.min(.07,dt)
     const done=snap||ui.reduced()||fade.elapsed>=fade.duration
     const k=done?1:ease(fade.elapsed/fade.duration)
     for(let i=0;i<fade.goal.length;i++)a[i]=mix(fade.from[i],fade.goal[i],k)
     refreshPractical(id)
     if(done)fading.delete(id)
   }
   return fading.size>0
 }
 function applyCurtains(id,list,instant=false,gesture){
   const d=rooms[id]
   if(!d?.cloth)return
   // Intentional pulls are local to the cloth. Automatic stage changes
   // still respect the camera / device motion setting, and restoration
   // and still capture must never replay a previous gesture.
   const snap=instant||!d.root.visible||(!gesture&&ui.reduced())
   // Leave the exit clear during a visit. Restore the user's current
   // curtain setting once the sash has returned to its sill.
   const cover=d.balcony?.goal||d.balcony?.value
   drawCurtains(d,cover?list.map((v,i)=>i===2?1:v):list,snap,gesture??ui.clothMotion?.()??'natural')
   force=true;redraw()
 }
 const levels=sheets.map(makeContext),all=Object.values(rooms),grand=rooms[hall],shell=new T.Group()
 // The open well on the first-floor board contains the measured stair. Hide this
 // contextual copy whenever the actual stair module occupies the same level.
 const lens=walkCamera(cam,grand,ui.reduced,ui.manual,()=>response(),()=>furniture,redraw)
 const deal=roomDeal(grand,redraw)
 // The film borrows the interior lens, never first-person input. Keep
 // that distinction after Skip and throughout the final held frame.
 function toggleBalcony(){
   const bay=grand.balcony
   if(!bay||mode!=='room'||focus!==hall||ui.presenting?.()||deal.running||operator?.active)return
   if(!inside)ui.balconyView()
   const {away,moving}=lens.balconyStatus()
   if(away||moving){ui.notice('Step back into the Hall before closing the balcony.');return}
   bay.goal=1-bay.goal
   if(bay.goal)setOpening(grand,2,1,ui.reduced()?'instant':'natural')
   force=true;redraw()
 }
 function balconyStep(){
   if(!inside||ui.presenting?.()||deal.running||operator?.active)return
   if(!lens.stepThrough())ui.notice('The route is blocked. Move closer or clear the space in front of the balcony.')
   redraw()
 }
 function updateBay(dt){
   const bay=grand.balcony
   if(!bay)return false
   const walk=inside&&focus===hall&&!ui.presenting?.()
   const {away,moving,station}=lens.balconyStatus()
   const instant=ui.reduced()
   const moved=bay.tick(dt,instant,walk)
   if(moved&&!bay.value&&!bay.goal)setOpening(grand,2,openingsLive?.[hall]?.[2]??1,instant?'instant':'natural')
   ui.balconyControls(walk&&!deal.running&&(station||away||!!bay.goal||bay.value>0),bay.goal,bay.value===1,away,moving)
   return moved
 }
 let sample=null
 document.addEventListener('visibilitychange',()=>{if(deal.running||ui.presenting?.()){prev=0;redraw()}})
 const audio=soundstage(rooms,cam),staff=rehearsal(grand)
 const gold=guestTrails(scene,rooms)
 let breeze=true;const airTick=idleCadence(render)
 const flicker=candleClock(T)
 const well=buildStair(T)
 levels[1].add(well)
 const marker=new T.Group(),pins=document.getElementById('pins')
 scene.add(...levels,shell,marker)
 for(const [radius,thickness,c] of [[1.465,.028,0xffedc7],[1.505,.013,0x713e18]]){
 const mesh=new T.Mesh(new T.RingGeometry(radius,radius+thickness,104).rotateX(-PI/2),new T.MeshBasicMaterial({color:c}))
 mesh.layers.set(4);marker.add(mesh)
 }
 marker.visible=shell.visible=false
 let seeSections=true,sections,shellParts,urban,cityReady,sequence,flight,renderingCity=false
 // A signed approach keeps the two kerb-height views on opposite sides of
 // the building. Zero returns to the normal orbit about the whole hall.
 const centreShot={
   south:[PI/2+.018,-.036,1.343],north:[PI*1.5-.027,-.036,1.343],
   district:[PI-.56,.91,.167],hall:[PI-.235,.373,1.02],
   corner:[2.239,.139,1.02],
   facade:[PI-.207,.159,1.223],portico:[PI-.057,-.09,1.746],
   arrival:[PI-.049,-.028,4.09,1],deliveries:[-.23,.108,3.93,-1]
 }
 function shot(id,now=false){
    if(mode!=='city'||!Object.hasOwn(centreShot,id))return
    sections?.highlight(null)
    cancelHand();drive.reset();stopOrbit();settle=null
    const [yaw,pitch,zoom,approach=0]=centreShot[id]
    const angle=state.yaw+Math.atan2(Math.sin(yaw-state.yaw),Math.cos(yaw-state.yaw))
    const target={yaw:angle,pitch,dx:0,dy:0,zoom,approach}
    userAngle=id!=='hall'
    if(now||ui.reduced()||response()==='exact'){
       Object.assign(to,target);drive.direct()
    }else{
       const span=Math.abs(Math.log(zoom/state.zoom))
       const turn=Math.abs(angle-state.yaw)
       const crossing=T.MathUtils.smoothstep(turn,.55,2.65)
       const duration=(Math.min(1.47,.46+.19*span+.09*turn)+1.05*crossing)*(response()==='cinema'?1.28:1)
       flight={start:{...state},target,duration,time:0,crossing}
    }
    ui.shot?.(id);redraw()
 }
 function fly(dt){
    const {start,target,duration,crossing}=flight
    const t=ui.reduced()?1:clamp((flight.time+=dt)/duration)
    const f=t*t*t*(10+t*(6*t-15))
    // Constant magnification ratio through the central part of a long
    // descent. Finite zero-velocity and zero-acceleration endpoints.
    for(const axis of ['pitch','yaw','dx','dy','approach'])to[axis]=mix(start[axis],target[axis],f)
    to.zoom=Math.exp(mix(Math.log(start.zoom),Math.log(target.zoom),f))
    // Keep the roof in view while rounding from one street to the other.
    // The sweep and its velocity both vanish at the two camera marks.
    if(crossing){
       const lift=crossing*Math.sin(PI*f)**2
       to.pitch=mix(to.pitch,Math.max(.79,to.pitch),lift)
       to.zoom=Math.exp(mix(Math.log(to.zoom),Math.log(Math.min(.88,to.zoom)),lift))
    }
    if(t===1){Object.assign(to,target);flight=null}
    drive.direct()
    return t!==1
 }
 function cityCamera(){
    const {yaw,dx,dy}=state
    const angle=Math.acos(-Math.cos(yaw))
    const facing=1-T.MathUtils.smoothstep(angle,.32,1.24)
    const rear=state.approach<0
    const aligned=rear?1-T.MathUtils.smoothstep(PI-angle,.26,1.12):facing
    const retreat=Math.abs(state.approach)*(1-aligned)
    const zoom=mix(state.zoom,Math.min(state.zoom,1.11),retreat)
    const pitch=Math.max(mix(.59,-.09,T.MathUtils.smoothstep(zoom,.105,1.53)),mix(state.pitch,Math.max(.32,state.pitch),retreat))
    const {left,right,top,bottom}=ui.insets()
    const vx=Math.max(150,w-panel-left-right),vy=Math.max(60,h-top-bottom-(ui.clean()?0:48))
    const approach=Math.abs(state.approach)*aligned*T.MathUtils.smoothstep(zoom,1,3.4)
    const normal=new T.Vector3(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch))
    const close=T.MathUtils.smoothstep(zoom,1.35,4.4)
    const center=V(.03,mix(4.43,2.32,close),mix(5.8,mix(1.3,-6.18,close),facing))
    // Rear sill in deliveryCourt.js spans X -1.935 to -.235. Virginia
    // Place is narrow, with the opposite wall at approximately Z 27.
    center.lerp(rear?V(-1.47,-1.19,19.045):V(-.025,-1.79,-7.048),approach)
    // Extending the lens as we travel round a side preserves the chosen
    // field width without ever crossing the house envelope.
    const clearance=Math.min(19/Math.max(.0001,Math.abs(normal.x)),
       (normal.z>0?24-center.z:center.z+10)/Math.max(.0001,Math.abs(normal.z)),
       (21-center.y)/Math.max(.0001,normal.y))
    const eye=Math.max(clearance,mix(69,rear?25:56,approach)/zoom)
    const margin=ui.clean()?mix(.888,.967,approach):1
    const px=eye*zoom*margin*Math.min(vx/mix(56,45,approach),vy/mix(35,29,approach))
    const origin=new T.Vector2((right-left-panel)/2-dx,(bottom-top+(ui.clean()?0:45))/2-dy)
    frame={eye,center,px,origin}
    cam.position.copy(center).addScaledVector(normal,eye)
    cam.position.y=Math.max(-2.32,cam.position.y)
    cam.lookAt(center);cam.updateMatrixWorld(true)
    cam.near=Math.max(.16,eye*.034);cam.far=eye+1120
    cam.fov=2*Math.atan(h/(2*px))*180/PI
    cam.setViewOffset(w,h,origin.x,origin.y,w,h)
    urban.userData.cityDir.value.set(Math.sin(yaw),Math.cos(yaw))
    sections?.update(cam.position,dusk)
    urban.userData.update?.(cam,zoom,dusk,w===3840&&h===2160)
    ui.metres?.(px/eye)
    if(zoom<.40&&!ui.clean()&&!panel){
       const spot=V(0,14,2).project(cam)
       ui.locate?.(w*(spot.x+1)*.5,h*(1-spot.y)*.5,w,h)
    }else ui.locate?.()
 }
 function pathOverlay(){
    const stops=mode==='building'&&state.zoom<=1.18&&!panel&&!travel&&!ui.clean()&&ui.pathPoints?.()
    if(!stops?.length){sequence?.hide();return}
    sequence??=itinerary(document.getElementById('itinerary'),id=>ui.followStop(id))
    const points=stops.map(s=>{
       const d=rooms[s.id],p=V(d.x,d.floor+d.root.position.y+.35,d.z).project(cam)
       return {...s,x:w*(p.x+1)*.5,y:h*(1-p.y)*.5}
    })
    const small=compact()||w<735
    sequence.draw(points,w,h,{top:small?142:88,bottom:small?114:29,left:small?53:192,right:small?11:91},ui.reduced())
 }
 async function city(){
 if(!shell.children.length){
    const stage=new T.Group()
    shellParts=await json('parts');sections=await outside(shellParts,stage,air)
    arrivalView.mount(stage,shellParts,air)
    for(const mesh of stage.children.slice())shell.add(mesh)
    arrivalView.lights()
 }
 urban=await cityView(null,air,{redraw,software:gfx.software,onIssue:ui.notice,profile})
 urban.visible=false;scene.add(urban)
 }
 const pads=levels.map((g,i)=>{
 const base=g.userData.base,group=new T.Group()
 shadow(group,0,base-1.4,5,54,45,.33)
 shadow(group,0,base-1.45,5.1,72,60,.21)
 scene.add(group)
 group.visible=false
 return group
 })
 const state={yaw:0,pitch:.6,zoom:1,dx:0,dy:0,approach:0}
 const to={...state}
 const motionDrive=steering(state,to)
 let dolly=null,turn=null,swoop=null
 const navigation=roomNavigation()
 let roomScale=null,edgeTimer=0,edgeZone=0
 // Every direct manipulation takes over at the last displayed frame.
 const drive={
   step:motionDrive.step,
   reset(){stopNavigation();dolly=turn=null;motionDrive.reset()},
   hold(){dolly=turn=null;motionDrive.hold()},
   direct(){dolly=turn=null;motionDrive.direct()}
 }
 let tools,selected=-1,history=[],mode='',furniture=true,enabled=[],present=[],bounds=[],generation=0,listing=[],focus='',layered=false
 let w=1,h=1,raf=0,prev=0,paused=false,force=true,hand=null,anim=false
 const diagnostic=new URLSearchParams(location.search).get('benchmark')==='1'?
    (await import('./course.js')).course(gfx.gl,canvas,ui.notice):null
 const profile=!diagnostic&&new URLSearchParams(location.search).has('profile')
 const meter=!diagnostic&&gfx.budget?frameMeter(gfx,canvas,profile):null
 if(profile){
   const context=gfx.gl.getContext(),debug=context.getExtension('WEBGL_debug_renderer_info')
   console.info('Device | '+(debug?context.getParameter(debug.UNMASKED_RENDERER_WEBGL):'unknown'))
 }
 const touches=new Map(),cursor=new T.Vector2()
 let panel=0,frame=null,travel=null,orbiting=false,orbitVelocity=0,settle=null
 function stopOrbit(){
    if(flight){drive.hold();flight=null;ui.shot?.('')}
    if(orbiting){orbiting=false;orbitVelocity=0;ui.orbit?.(false)}}
 function orbit(){
   if(mode!=='building')return
   if(orbiting){stopOrbit();redraw();return}
    cancelHand();drive.hold()
    orbiting=true;orbitVelocity=0;prev=0;if(travel)travel.manual=true;ui.orbit?.(true);redraw()
 }
 function opticalCentre(){
   const i=ui.insets(),shift=compact()&&mode==='building'?46:0
   return [(w+panel+i.left+shift-i.right)/2,(h+i.top-i.bottom)/2]
 }
 const fitMode=()=>mode==='building'||mode==='floor'
 const compact=()=>w<=690&&h>371
 let userAngle=false
 // Cache the actual control bounds, including font and zoom changes. Avoid
 // reading layout during orbit, especially as the clock changes width.
 const controls=['caption','clock','actions'].map(id=>document.getElementById(id)).filter(Boolean)
 let keepClear=[]
 function measureControls(){
   const stage=canvas.getBoundingClientRect()
   keepClear=controls.map(el=>el.getBoundingClientRect()).filter(r=>r.width&&r.height)
     .map(r=>[r.left-stage.left,r.right-stage.left,r.bottom-stage.top])
 }
 function headerClearance(x){
   let edge=47
   for(const [l,r,b] of keepClear){
     const gap=Math.max(l-x,x-r)
     const t=cap((184-gap)/80,0,1)
     edge=Math.max(edge,47+(b+34-47)*t*t*(3-2*t))
   }
   return edge
 }
 function size(){
 const box=canvas.getBoundingClientRect()
 if(w!==Math.round(box.width)||h!==Math.round(box.height)){
   if(dolly||turn)drive.hold()
   roomScale=null
   stopNavigation()
 }
 const wasSmall=compact();w=Math.round(box.width);h=Math.round(box.height)
 if(!w||!h)return
 gfx.resize(w,h,false,ui.presenting?.())
 if(wasSmall!==compact()&&bounds.length&&mode!=='city'&&!swoop){
   // A breakpoint can change the default room pose. Keep an angle the
   // viewer chose, especially the opposite side of a one-sided mirror.
   const wholeStorey=mode==='room'&&!inside&&to.zoom<=mapLimit+.002
   if(!userAngle)home(true)
   else for(const pose of [state,to])Object.assign(pose,{dx:0,dy:0,zoom:1})
   if(wholeStorey)state.zoom=to.zoom=mapLimit
 }
 panel=ui.panelWidth()
 redraw()
 }
 let quiet=0,polish=0
 function redraw(){
   airTick.cancel()
   if(quiet)clearTimeout(quiet)
   if(polish)cancelAnimationFrame(polish)
   quiet=polish=0
   if(!raf)raf=requestAnimationFrame(render)
 }
 // Keep pointer input responsive. Refine settled desktop views offscreen,
 // with a cancellation point between samples. Only present the full result.
 function refine(mirrors){
   if(!gfx.refine||w<740||!h||document.hidden)return
   const street=mode==='city'
   if(street&&(gfx.compactGPU||state.zoom<.8||arrivalView.active))return
   const base=cam.projectionMatrix.clone()
   const pattern=inside||mode==='room'||street?stillPattern:subpixels
   cam.userData.samples=pattern.length
   const floor=mode==='room'?rooms[focus]:null
   // Keep the same chair instances in the main view and its reflections
   // when the last subpixel sample replaces the first stationary frame.
   const batches=floor===grand&&present.length===1?present:null
   let i=0
   function integrate(){
     polish=0
     if(document.hidden||gfx.gl.getContext().isContextLost()||street&&(mode!=='city'||arrivalView.active||renderingCity))return
     const [x,y]=pattern[i]
     cam.projectionMatrix.elements[8]+=2*x/canvas.width
     cam.projectionMatrix.elements[9]+=2*y/canvas.height
     cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert()
     try{
       gfx.draw(false,street,false,floor,mirrors?floor.floor:undefined,macro,++i,batches)
     }finally{
       cam.projectionMatrix.copy(base)
       cam.projectionMatrixInverse.copy(base).invert()
     }
     if(i<pattern.length)polish=requestAnimationFrame(integrate)
     else if(profile)console.info('Still integrated | '+canvas.width+'x'+canvas.height+' | '+i+' samples')
   }
   // Keep the GPU available to composite the moving glass and the first
   // room frame. A new redraw still cancels this deferred refinement.
   function settled(){
     quiet=0
     if(document.hidden)return
     if(ui.openingVisible?.())quiet=setTimeout(settled,100)
     else polish=requestAnimationFrame(integrate)
   }
   quiet=setTimeout(settled,220)
 }
 function home(now=false,room=focus){
 if(mode==='city')return shot('hall',now)
 if(swoop&&!now&&!travel&&room===focus){
   if(atEye())prepareLift()
   cancelHand()
   dolly=swoop.drive
   dolly.goal=dolly.entry;dolly.moving=true;dolly.home=true
   redraw();return
 }
 if(swoop)eyeInput.stop()
 swoop=null
 cancelHand();drive.reset()
 userAngle=false
 stopOrbit();settle=null
 if(now)roomScale=null
 const place=mode==='room'?preferences[room]:
  mode==='building'?[-.61,.345]:mode==='floor'?[-.14,.97]:[-.678,.67]
 const [yaw,pitch]=layered?[-.652,.302]:mode==='room'&&compact()&&room===hall?[-1.17,.715]:mode==='event'&&compact()?[-.105,.78]:place
 Object.assign(to,{yaw:state.yaw+Math.atan2(Math.sin(yaw-state.yaw),Math.cos(yaw-state.yaw)),pitch,dx:0,dy:0,zoom:1,approach:0})
 if(now||ui.reduced())Object.assign(state,to)
 redraw()
 }
 // The review angle places another floor inscription behind the heading.
 const sketchShot=new URLSearchParams(location.search).get('overview')==='sketch'
 function camera(){
 if(inside){lens.cameraAt(w,h,staff.aim());return}
 if(!travel?.glide||travel.cue.progress>.62)document.body.classList.toggle('closer',state.zoom>1.13&&mode!=='city'||sketchShot&&mode==='room'&&focus===hall)
 if(mode==='city'){sequence?.hide();cityCamera();return}
 const {yaw,zoom,dx,dy}=state,portrait=compact()
 const target=travel?.glide||focus,boxPoints=travel?.targetBounds||bounds
 const center=new T.Box3().setFromPoints(boxPoints).getCenter(V())
 let eye=mode==='room'?Math.max(18,Math.max(rooms[target].w,rooms[target].l)*2.84):mode==='building'||layered?148:99
 const extent=mode==='room'&&!travel&&!ui.clean()?mapExtent(zoom):0
 // Lift the lens over near walls as the rest of the floor comes into view.
 const rise=focus===hall?1.17:1.78
 const pitch=extent?Math.atan(Math.tan(state.pitch)*(1+rise*extent)):state.pitch
 if(extent)eye=mix(eye,Math.max(eye,focus===hall?69:101),extent)
 const targetEye=eye,focusPoint=center.clone()
 const tJourney=travel?clamp(travel.time/travel.duration):1
 const travelT=travel?.glide?travel.cue.progress:tJourney===1?1:tJourney*tJourney*tJourney*(10-15*tJourney+6*tJourney*tJourney)
 if(travel){
 center.lerpVectors(travel.center,focusPoint,travelT)
 eye=mix(travel.eye,targetEye,travelT)
 }
 const dir=V(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch))
 cam.position.copy(center).addScaledVector(dir,eye)
 cam.lookAt(center);cam.updateMatrixWorld(true);cam.clearViewOffset()
 cam.near=Math.max(1,eye*.29);cam.far=400;cam.aspect=w/h
 const rect=new T.Box2()
 for(const p of boxPoints){
 const a=p.clone().add(center).sub(focusPoint).applyMatrix4(cam.matrixWorldInverse)
 a.z+=eye-targetEye
 rect.expandByPoint(new T.Vector2(-a.x/a.z,-a.y/a.z))
 }
 const inset=ui.insets()
 const left=panel+inset.left+(portrait&&mode==='building'?46:0),right=inset.right
 const vx=Math.max(150,w-left-right),vy=Math.max(60,h-inset.top-inset.bottom)
 const box=rect.getSize(new T.Vector2()),mid=rect.getCenter(new T.Vector2())
 const guard=!portrait&&mode==='floor'&&w-panel>930?260:mode==='room'&&['north','south'].includes(target)?w*.10:portrait&&mode==='room'&&target===hall?12:0
 let scale=Math.min((vx-guard)/box.x,vy/box.y)
 // Re-fitting the projected box at every bearing makes a long hall zoom
 // while turning. Hold the working lens until Fit or a change of room.
 if(mode==='room'&&!travel&&!ui.clean()){
   if(!userAngle&&state.yaw===to.yaw&&state.pitch===to.pitch)roomScale=null
   if(roomScale!==null)scale=roomScale*h
 }
 // A long lens for the separated house. Use one fixed scale through a turn
 // so that the floors do not breathe in and out with their projected width.
 if(mode==='building'&&(orbiting||settle!==null)){
   if(settle===null)settle=scale
   scale=Math.min(scale,settle)
   settle=scale
 }
 let px=scale*zoom
 if(extent){
   const level=rooms[focus].level
   px=fitStorey(sheets[level][0],levels[level].userData.base,cam,rect,vx,vy,mid,scale,extent,zoom)
 }
 const origin=new T.Vector2(mid.x*px+(right-left)/2-dx,-mid.y*px+(inset.bottom-inset.top)/2-dy)
 if(travel){
 // Interpolate magnification, independent of changing lens distance.
 px=eye*Math.exp(mix(Math.log(travel.px/travel.eye),Math.log(px/targetEye),travelT));origin.lerpVectors(travel.origin,origin,travelT)
 if(travel.glide)px*=1-.087*travel.cue.crane
 if(travelT>=1)endTravel()
 }
 frame={eye,center,px,origin,pitch,roomUnit:scale/h,
   limitX:(vx+box.x*px)*.41,limitY:(vy+box.y*px)*.41}
 cam.fov=2*Math.atan(h/(2*px))*180/PI
 cam.setViewOffset(w,h,origin.x,origin.y,w,h)
 pathOverlay()




 if(!listing.length)return
 const sides=[[],[]],ty=compact()?145:Math.min(122,h*.25),by=h-(compact()?81:25)
 const fx=(w+panel)/2,project=(x,y,z)=>{const p=V(x,y,z).project(cam);return [w*(p.x+1)/2,h*(1-p.y)/2]}
 const mobile=compact()||w-panel<700
 listing.forEach(({d,el,lead,dot,index})=>{
 const floor=mode==='building'
 const y=floor?levels[index].position.y+levels[index].userData.base:d.floor+d.root.position.y
 const foot=floor?sheets[index][0]:d.path
 const pts=foot.map(([x,z])=>project(x,y+(floor?0:Math.min(1.3,d.h*.44)),z))
 const center=floor?project(0,y,4):project(d.x,y+.35,d.z)
 const side=floor?0:center[0]>fx?1:0
 pts.sort((a,b)=>(side?-1:1)*(a[0]-b[0]))
 let point=floor?floorLeader(pts):pts[0]
 if(mode==='event'&&listing.length===2&&!mobile){
 point=eventLeader(d.path.map(([x,z])=>project(x,y+d.h-.17,z)))
 }
 const result={d,el,lead,dot,index,center,side,point:floor?point:[mix(point[0],center[0],.075),mix(point[1],center[1],.075)]}
 sides[side].push(result)
 })
 const hide=!!travel||zoom>1.18||ui.clean()||!!panel&&mode==='event'
 for(const [k,items] of sides.entries()){
 items.sort((a,b)=>a.point[1]-b.point[1])
 let last=(mode==='event'?0:ty-63)
 const sep=cap((by-ty)/Math.max(items.length,1),25,63)
 const tandem=mode==='event'&&listing.length===2
 const column=k?Math.max(fx+100,Math.min(w-right-178,Math.max(...items.map(i=>i.point[0]))+54)):
 Math.min(fx-100,Math.max(panel+left+184,Math.min(...items.map(i=>i.point[0]))-54))
 for(const [j,item] of items.entries()){
 const {d,el,lead,dot,index,point:[u,v]}=item
 const building=mode==='building'
 const small=mobile&&!building
 const paired=tandem&&!mobile
 const drift=paired?Math.tanh((item.center[0]-fx)/Math.max(120,w*.14)):0
 let x=small?cap(item.center[0],60,w-60):mobile?10:paired?cap(u+194*drift,left+98,w-right-98):column
 const ceiling=paired?headerClearance(x):tandem?47:ty
 const y=small?cap(item.center[1]-(tandem?38:0),ty,by):cap(tandem?v-53:v,Math.max(ceiling,last+sep),by-(items.length-1-j)*sep)
 // Move a lifted leader out to the side when the header occupies the gap.
 if(paired)x=cap(x+drift*cap((y-v+53)*1.6,0,84),left+98,w-right-98)
 last=y
 const fluid=building||paired
 el.style.transform='translate('+(fluid?x:Math.round(x))+'px,'+(fluid?y:Math.round(y))+'px) translate('+(small||paired?'-50%':mobile||k?'0%':'-100%')+',-50%)'
 el.hidden=hide||(!building&&d.t<.65)
 el.classList.toggle('compact',small)
 const visible=!el.hidden&&!mobile
 lead.style.display=dot.style.display=visible?'':'none'
 if(visible){
 const elbow=paired?x+cap((u-x)*.5,-94,94):x+(k?-1:1)*19
 lead.setAttribute('d','M'+x+' '+y+'H'+elbow+'L'+u+' '+v)
 dot.setAttribute('cx',u);dot.setAttribute('cy',v)
 }
 }
 }
 }
 function timing(val){
 if(anim===val)return
 anim=val;ui.assembling(val,paused)
 if(!val&&replaying){
   replaying=false
   if(ui.presenting?.())ui.revealEnded?.()
   else if(!ui.reduced()&&!hand&&!inside)ui.landed?.()
 }
 }
 let operator=null,previousCine,priorMacro
 function playback(driver){
   if(driver&&!operator){previousCine=cam.userData.cine;priorMacro=macro}
   if(!driver&&operator){cam.userData.cine=previousCine;macro=priorMacro}
   operator=driver
   redraw()
 }
 function roomBounds(d,offset=0){
   return corners(d.landing?[...d.path,...d.landing]:d.path,d.floor+offset-.37,(d.id==='stairs'?6.055:d.ceiling)+offset+.09)
 }
 function beginGlide(dest){
   endTravel()
   const from=rooms[focus]
   travel={...frame,yaw:state.yaw,time:0,from,glide:dest.id,targetBounds:roomBounds(dest),
     oldBounds:bounds,oldFurniture:furniture,oldStage:from.t,
     duration:glideDuration(from,dest,state.zoom),cue:glideCue(0)}
   home(false,dest.id)
   to.yaw=glideBearing(travel.yaw,to.yaw)
   // The displayed view already includes the pan, zoom and map pitch.
   // Resolve all three in the projection, once, from this exact frame.
   Object.assign(state,{zoom:1,dx:0,dy:0,approach:0})
   prev=0
   return travel
 }
 function endTravel(){
   travel?.exchange?.release()
   travel=null
 }
 const reflective=id=>[hall,'saloon','foyer','reception','robert-adam'].includes(id)
 // Render the old room and the clicked drawing with the same lens and
 // projection as their counterparts. Separate lighting passes keep every
 // room's shadows, glass, contact map and floor reflections in its own UVs.
 function drawDeparture(move){
   const {from,exchange,oldBounds,oldFurniture}=move
   const dest=rooms[focus],u=move.time/move.duration
   try{
     from.root.visible=true;dest.root.visible=false
     if(from.level!==dest.level){
       levels[dest.level].visible=false;levels[from.level].visible=true
     }
     exchange.layer(true,u)
     buildUp(from,move.oldStage,state.yaw,oldFurniture,false,dusk>.29,false,false,
       from===grand?frontExposure(T,cam,grand,mode):0)
     gfx.fit(oldBounds)
     gfx.look(from.id===hall,false,dusk,false)
     const prior=[from]
     withDetail(prior,cam,canvas.height,true,()=>
       gfx.draw(true,false,true,from,reflective(from.id)?from.floor:undefined,
         false,0,prior,null,false,false,false,'source'))
   }finally{
     from.root.visible=false;dest.root.visible=true
     if(from.level!==dest.level){
       levels[from.level].visible=false;levels[dest.level].visible=true
     }
     exchange.layer(false,u)
     gfx.fit(bounds)
     gfx.look(focus===hall,false,dusk,false)
   }
 }
 // Keep the full grid through a camera gesture and its easing tail.
 // Selection boxes and furniture drags still use the normal motion budget.
 function manualCamera(turning,looking,walking,rolling,following){
   return !!((hand&&!hand.item&&!hand.floor)||turning||looking||walking||rolling||
     (following&&!flight&&!orbiting&&(!travel||travel.manual)))
 }
 function render(now){
 raf=0
 if(renderingCity||!bounds.length||!w||!h||document.hidden&&!sample)return
 if(arrivalView.active){if(arrivalView.frame(now,w,h))redraw();return}
 // Assembly and travel follow elapsed time even under compositor throttling.
 // Limit continuous keyboard motion separately to avoid jumping through furniture.
 const elapsed=prev?Math.max(0,(now-prev)*.001):0
 const dt=prev?Math.min(elapsed,.084):.016
 if(mode==='city'&&levelsLive)air.glazing?.(levelsLive,openingsLive)
 const path=inside&&operator?operator.before(now):null
 if(path)macro=path.i!==0
 const changing=stepLights(dt)
 prev=now
 if(travel){
   // Never let a shader compile or a background tab skip the reveal.
   if(travel.glide){
     // Pull towards the measured destination at once, even on a cold visit.
     // Ease towards the sketch while its real textures are still arriving.
     const u=travel.time/travel.duration
     const pace=travel.exchange?1:1-T.MathUtils.smoothstep(u,.05,.31)
     travel.time+=Math.min(.05,elapsed)*pace
     if(ui.reduced())travel.time=travel.duration
     travel.cue=glideCue(travel.time/travel.duration,travel.reveal)
   }else travel.time=ui.reduced()?travel.duration:travel.time+elapsed
 }
 if(orbiting){
   orbitVelocity+= (.122-orbitVelocity)*(1-Math.exp(-dt*4))
   to.yaw+=Math.min(elapsed,.55)*orbitVelocity
 }
 const changingBay=updateBay(dt)
 const navigating=stepNavigation(dt)
 const rolling=dolly?.moving,turning=turn!==null
 const looking=swoop&&stepLook(dt)
 const walkingNow=inside?lens.tick(dt):atEye()&&stepWalk(dt)
 if(rolling)advanceDolly(dt)
 if(turning)advanceTurn(dt)
 const gliding=travel?.glide&&!travel.manual
 if(gliding){
   const {yaw,pitch,cue}=travel
   state.yaw=mix(yaw,to.yaw,cue.progress)
   state.pitch=mix(pitch,to.pitch,cue.progress)+Math.min(.069,1.55-Math.max(pitch,to.pitch))*cue.crane
 }
 const following=navigating||gliding||rolling||(turning?state.yaw!==to.yaw||state.pitch!==to.pitch:
   flight?fly(elapsed||dt):drive.step(Math.min(dt,.036),
   response(),ui.reduced()||!travel&&response()==='exact'&&!orbiting,travel?.manual?null:travel))
 const testing=diagnostic?.before(state,now,mode==='room'?focus:mode)??false
 let moves=changingBay||!!looking||!!path||testing||changing||orbiting||!!travel||walkingNow||following,motion=false,cut=false,sh=force||changingBay;force=false
 let changingCloth=false
 if(hand?.cityPan?.frame(now,response()==='exact'))moves=true
 if(mode!=='city'){
 for(const d of present){
 if(d.t!==d.goal){
 if(!paused){
 const wait=Math.min(d.wait,elapsed)
 d.wait-=wait
 const u=(elapsed-wait)/d.duration
 d.t=d.t<d.goal?Math.min(d.goal,d.t+u):Math.max(d.goal,d.t-u)
 sh=true
 }
 if(d.t!==d.goal)motion=true
 }
 if(d.cloth?.some(c=>c.active||c.value!==c.goal)){
   if(stepCloth(d,elapsed,false))moves=changingCloth=true
   ui.clothFrame?.(d)
   sh=true
 }
 }
 }
 timing(motion)
 const flowing=breeze&&!ui.reduced()&&(weather?.climate?.[0]??0)>.1
 if(flowing)windTime.value+=Math.min(.14,Math.max(.001,elapsed||dt))
 const moving=previewing||moves||motion&&!paused||!!hand||deal.running
 camera()
 if(rolling)holdPoint(dolly)
 if(turning){
   if(turn.anchor)holdPoint(turn)
   if(!hand&&state.yaw===to.yaw&&state.pitch===to.pitch)turn=null
 }
 if(rolling)stageSwoop(dolly)
 const light=applyView()
 const enclosed=inside||!!swoop?.enclosed
 if(mode!=='city')for(const d of present){
   const front=d===grand&&!inside?frontExposure(T,cam,d,mode)*(1-T.MathUtils.smoothstep(swoop?.u??0,0,.32)):0
   if(buildUp(d,d.t,state.yaw,furniture,enclosed,dusk>.29,replaying&&(ui.presenting?.()||!ui.reduced()),smoothSections(mode),front,
      d===grand&&mode==='room'&&!inside&&!travel&&!ui.clean()&&!staff.enabled&&state.zoom>1?sectionAtLens:null))cut=true
 }
 if(atlas.update(mode==='room'&&!swoop&&!inside&&!ui.clean()&&(!travel||travel.glide)?focus:null,state.yaw))redraw()
 const flow=mode!=='city'&&!inside&&!swoop&&!travel&&!deal.running&&!hand?.item&&ui.flow?.()
 const streaming=gold(flow,mode,focus,layered,furniture,ui.reduced(),w,h,now)
 if(mode==='event')for(const {el,d} of listing){
   const occupancy=flow?.counts?.[d.id]
   const label=occupancy==null?'':occupancy+(flow.total?'':'%')
   if(el.dataset.guests!==label){
     el.dataset.guests=label
     el.setAttribute('aria-label',el.title+(label?', '+label+(flow.total?' guests':' of guests'):''))
   }
 }
 if(path)operator.pose(cam,path)
 audio.update(mode==='room'?focus:null,enclosed,weather,dt)
 const acting=staff.enabled&&staff.update(elapsed,ui.reduced(),inside?cam.position:undefined,mode==='room'&&focus===hall,dusk,weather)
 if(inside&&acting&&!path)lens.cameraAt(w,h,staff.aim())
 if(deal.running){
   deal.apply(cam,w,h,elapsed)
   sh=true
 }
 const flickering=flicker(mode==='room'&&focus===hall&&dusk>.29&&furniture&&
    !document.hidden&&grand.form?.visible&&ui.candle?.(),grand.tables,cam,h,elapsed)
 const singleRoom=mode==='room'&&present.length===1
 const mirrors=singleRoom&&reflective(focus)
 gfx.look(mode==='room'&&focus===hall,enclosed,dusk,mode==='city',light)
 ui.mark?.()
 // The flower heads are only 9–12 cm across. Reserve the curled,
 // individually shaded petals for a camera within arm's reach of a table.
 for(const d of present)if(d.flowers&&d.form.visible){
   for(const table of d.tables){
     const flower=table.getObjectByName('Garden roses')
     if(!flower)continue
     const dx=table.position.x-cam.position.x
     const dy=table.position.y+d.root.position.y+1.03-cam.position.y
     const dz=table.position.z-cam.position.z
     const cut=flower.geometry===d.flowers.large?3.25:2.9
     const next=enclosed&&dx*dx+dy*dy+dz*dz<cut*cut?d.flowers.large:d.flowers.small
     if(next!==flower.geometry){flower.geometry=next;sh=true}
   }
 }
 if(testing)diagnostic.submit()
 drawSelection()
 const direct=!deal.running&&!path&&!testing&&manualCamera(turning,looking,walkingNow,rolling,following)
 // Use the same HDR colour/depth pair as a settled shot. In particular
 // keep the actual seat meshes throughout the sweep and the build.
 const film=ui.presenting?.()||deal.retained
 gfx.setNativeMotion?.(film||direct)
 const phase=meter?.begin(moving,elapsed,(mode==='room'?focus:mode)+(macro?':macro':''),macro)
 const scaleLens=macro&&moving&&!!(meter?.strained||gfx.software||gfx.compactGPU)
 // Camera motion alone doesn't change the Hall's light or its reflectors.
 // Keep previews for actual scene changes, including a dimmer mid-fade.
 const cameraOnly=direct&&singleRoom&&focus===hall&&(!swoop||atEye())&&
   !travel&&!motion&&!previewing&&!changing&&!changingCloth&&!changingBay&&!hand?.item&&!hand?.floor
 try{
   const blend=travel?.exchange?travel.cue.blend:null
   if(blend!==null&&blend<1){drawDeparture(travel);sh=true}
   withDetail(present,cam,canvas.height,!film&&moving&&!cameraOnly&&mode!=='city',restore=>
     gfx.draw(sh||restore,mode==='city',moving,singleRoom?rooms[focus]:null,
       mirrors?rooms[focus].floor:undefined,macro,0,present,phase,cut,scaleLens,false,blend,cameraOnly))
 }finally{meter?.end()}
 tools?.frame()
 if(sample){
   const report=sample;sample=null
   const tables=grand.tables.map(t=>({
     x:t.position.x,z:t.position.z,angle:t.rotation.y,y:t.position.y,
     slug:grand.layout[t.userData.no].slug,id:t.userData.no,covers:t.userData.covers??0,wicks:t.userData.wicks?.length??0,visible:t.visible,scale:t.scale.toArray(),
     seats:t.children.filter(c=>Number.isInteger(c.userData.dealSeat)&&c.visible).map(c=>c.matrix.toArray()),
     roses:t.getObjectByName('Garden roses')?.visible,glass:t.getObjectByName('Crystal')?.visible,
     candles:t.getObjectByName('Votives')?.visible
   }))
   report({tables,layout:tableLayout(),seconds:deal.time,playing:deal.running,
      camera:cam.position.toArray(),look:cam.getWorldDirection(V()).toArray(),fov:cam.fov,draws:gfx.gl.info.render.calls,
      width:canvas.width,height:canvas.height,
      picture:canvas.toDataURL('image/jpeg',.965)})
 }
 if(path)operator.after(now,path)
 if(testing)diagnostic.done()
 if(moves||motion&&!paused||deal.playing)redraw()
 else if(acting||flowing||flickering||streaming){
   // Use the existing idle clock. Never mark a still camera as travelling.
   if(!raf)airTick.queue(now,acting?60:30)
 }
 else{
   prev=0
   if(!moving&&!raf)refine(mirrors)
 }
 }
 let paths
 function label(d,index){
 const floor=mode==='building'
 const ns='http://www.w3.org/2000/svg'
 if(!listing.length){
 paths=document.createElementNS(ns,'svg')
 paths.setAttribute('aria-hidden','true')
 pins.appendChild(paths)
 }
 const lead=document.createElementNS(ns,'path'),dot=document.createElementNS(ns,'circle')
 dot.setAttribute('r',3.4)
 paths.append(lead,dot)
 const el=document.createElement('button')
 el.type='button';el.className='pin'+(floor?' floor-tag':'')
 const n=document.createElement('span');n.textContent=mode==='event'?String(index+1).padStart(2,'0'):floor?['G','1','2'][index]:''
 if(n.textContent)el.append(n)
 const name=document.createElement('b');name.textContent=d.name;el.append(name)
 el.title='Open '+d.name;el.setAttribute('aria-label',el.title)
 el.onclick=()=>floor?ui.floor(index):ui.enter(d.id)
 el.onpointerenter=()=>{d.glow.value=1;redraw()}
 el.onpointerleave=()=>{d.glow.value=0;redraw()}
 listing.push({d,el,index,lead,dot});pins.append(el)
 }
 function layout(sceneMode,target,list,level){
 switch(sceneMode){
 case 'room':return [rooms[target]]
 case 'city':return []
 case 'event':return list.map(id=>rooms[id])
 case 'floor':return all.filter(d=>d.level===level||d.id==='stairs'&&level===1)
 default:return all
 }
 }
 let queuedCards=null
 function tableLayout(){
   return grand.ready&&grand.layout?grand.layout.map(item=>({...item})):[]
 }
 function setNameCards(cards){
   if(!grand.ready||!grand.tables){queuedCards=cards;return}
   queuedCards=null
   updateNameCards(grand,cards)
   force=true;redraw()
 }
 function tablesReady(){
   if(!grand.ready||!grand.tables)return
   groups.load(grand.layout,grand.linked)
   if(queuedCards)setNameCards(queuedCards)
   ui.tablesReady?.()
 }
 // Resolve arrange only when the first room is ready. Direct links choose
 // their interior camera immediately afterwards, and require a free viewer.
 async function revealRoom(job){
   const paint=()=>new Promise(resolve=>requestAnimationFrame(resolve))
   await paint() // redraw() has queued the first render ahead of this callback.
   if(job!==generation)return
   const gl=gfx.gl.getContext()
   const fence=gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE,0)
   if(!fence)return
   try{
     gl.flush()
     do{
       await paint()
     }while(job===generation&&!gl.isContextLost()&&gl.clientWaitSync(fence,0,0)===gl.TIMEOUT_EXPIRED)
   }finally{gl.deleteSync(fence)}
 }
 async function arrange(config,keep=false){
 tools?.exit()
 if(swoop||inside)eyeInput.stop()
 if(swoop){
   if(!keep||config.active!==hall||config.mode!=='room'||furniture!==config.linen)swoop=null
 }
 const glide=!!frame&&!swoop&&!inside&&mode==='room'&&config.mode==='room'&&config.active!==focus&&
   !ui.clean()&&!ui.reduced()&&atlas.hold(config.active)
 if(!glide)atlas.hold(null)
 deal.exit()
 arrivalView.cancel()
 const job=++generation
 let move=null,firstRoom=false
 levelsLive=config.lights
 openingsLive=config.openings
 const {mode:next,active,level,stops}=config
 const ids=stops.map(s=>s.id),set=layout(next,active,ids,level)
 const needed=set.filter(d=>!d.ready)
 const overview=overviewMode(next,gfx.compactGPU||gfx.software||navigator.hardwareConcurrency<=4)
 let finishChanged=false
 for(const d of set)if(gfx.finishRoom?.(d,overview))finishChanged=true
 const foyerHandoff=mode==='city'&&next==='room'&&active==='foyer'&&rooms.foyer.ready
 if(glide||finishChanged||foyerHandoff||needed.length||next==='city'&&!urban)ui.busy(true,glide)
 try{
 if(next!==mode||active!==focus)roomScale=null
 cancelHand();lens.stop();drive.reset();ink.cancel();ui.stopEffects?.();replaying=false
 if(glide)move=beginGlide(rooms[active])
 hover.hidden=true
 // Keep the current user's request first. A queued speculative build
 // has no effect on the scene until acquired by a still-current request.
 const ahead=gfx.software||gfx.compactGPU?1:2
 const initial=needed.slice(0,ahead+1)
 for(const d of all)if(!initial.includes(d))d.dropPrefetch?.()
 // Shader work is advisory. The renderer's regular cache remains the
 // fallback on implementations without parallel linking.
 const warm=(root)=>{
   try{return Promise.resolve(gfx.prepare?.(root)).catch(error=>console.warn('Shader warm-up',error))}
   catch(error){console.warn('Shader warm-up',error)}
 }
 const shaders=[]
 // The Grand Hall and its adjoining rooms use different shader variants.
 // Submit both families to the parallel compiler during the initial load.
 // A sample has no geometry, texture data, layout or lighting probes.
 if(!mode&&next==='room'&&!overview&&rooms[active].level===1&&!ui.reduced()&&
     !ui.clean()&&!new URLSearchParams(location.search).has('view')){
   gfx.primeRoom?.(active===hall?rooms.saloon:grand)
 }
 if(set.some(d=>d.id==='grand-hall'))shaders.push(gfx.loadFloor?.())
 // The arrival renderer temporarily dresses the entrance with its own
 // materials. A resident mesh still needs its planning program on return.
 for(const d of set)if(d.ready&&(gfx.budget||foyerHandoff))shaders.push(warm(d.root))
 if(gfx.budget&&(needed.length||next==='city'&&!urban))shaders.push(warm())
 if(next==='city'){
   if(gfx.budget)shaders.push(warm(air.sky))
   await(cityReady??=city().catch(e=>{cityReady=null;throw e}))
   // Hidden district shaders can monopolise the GPU process for seconds.
   // An automatic visit uses a different lens and shader set.
   if(gfx.budget&&job===generation&&!ui.filmOpening?.())shaders.push(warm(shell),warm(urban))
 }
 for(const [index,d] of needed.entries()){
   if(job!==generation)return
   if(needed.length>1)ui.preparing?.('Opening '+d.name+' · '+(index+1)+' of '+needed.length)
   const work=d.acquire()
   for(let i=1;i<=ahead;i++)needed[index+i]?.prefetch?.()
   await work
   if(gfx.budget)prepareBanquet(d)
   if(job!==generation)return
   if(gfx.budget)shaders.push(warm(d.root))
 }
 if(shaders.length){
   if(needed.length)ui.preparing?.('Preparing lighting and finishes…')
   await Promise.all(shaders)
 }
 if(job!==generation)return
 prev=0
 stopOrbit();settle=null
 const previousFocus=focus
 const old=mode,fromLevel=enabled[0]?.level;mode=next;focus=active;furniture=config.linen
 if(mode!=='room'||focus!==hall||inside)grand.entranceShot=null
 const ext=mode==='city',building=mode==='building'
 const multi=mode==='event'&&new Set(set.map(d=>d.level)).size>1
 const wasLayered=layered
 layered=multi
 const spread=building||multi
 well.visible=!ext&&(mode==='event'||building)&&set.some(d=>d.level===1)&&!set.some(d=>d.id==='stairs')
 const floorOffset=i=>spread?[-14.3,0,6.25][i]:0
 const drill=old==='building'&&['room','floor'].includes(mode)
 const pullback=building&&['room','floor'].includes(old)
 const levelMove=old==='floor'&&mode==='room'||old==='room'&&mode==='floor'
 const travelBetween=frame&&!ext&&old&&old!=='city'&&!ui.reduced()&&
 (drill||pullback||levelMove||old==='room'&&mode==='room'&&previousFocus!==focus||old==='event'&&mode==='room'||old==='room'&&mode==='event'||old==='event'&&mode==='event'&&keep)&&
 !wasLayered&&!layered&&(glide||state.zoom<1.2&&Math.abs(state.dx)<10&&Math.abs(state.dy)<10)
 if(move&&travel===move&&travelBetween){
   move.reveal=Math.max(.075,move.time/move.duration)
   move.oldStage=move.from.t
   move.exchange=atlas.exchange(focus,state.yaw,move.time/move.duration)
 }else{
   endTravel()
   travel=travelBetween&&!glide?{...frame,center:frame.center.clone(),time:0,duration:.78}:null
 }
 if(travel&&!travel.glide){
   // Express the start of a move in the coordinate frame of the chosen
   // floor. Otherwise the initial camera aims at the inter-floor gap.
   if(drill)travel.center.y-=[-14.3,0,6.25][set[0].level]
   if(pullback&&fromLevel!==undefined)travel.center.y+=floorOffset(fromLevel)
   travel.yaw=state.yaw;travel.pitch=frame.pitch??state.pitch
 }
 shell.visible=ext
 sections?.highlight(null)
 if(ext)sections?.arrange(furniture,grand.layout??previewHall()??initialTables(),levelsLive)
 if(urban){urban.visible=ext;urban.userData.show?.(ext&&!document.hidden)}
 if(!building)sequence?.hide()
 air.show(mode)
 paused=false
 if(!keep||!furniture||mode!=='room'||focus!==hall)clearSelection()
 pins.replaceChildren();listing=[]
 const previous=present
 present=[...set]
 if(keep&&mode==='event'&&!ui.reduced()&&old==='event')for(const d of previous)if(!set.includes(d)&&d.t>0)present.push(d)
 enabled=set;bounds=[]
 for(const d of all){
 d.glow.value=0
 d.root.visible=present.includes(d);d.pad.visible=mode==='room'
 const was=previous.includes(d)
 d.goal=Number(set.includes(d))
 d.root.position.y=floorOffset(d.level)
 d.wait=0
 d.duration=d.goal?1.28:.56
 if(!d.root.visible){d.t=0;continue}
 if(!d.ready)continue
 if(config.lights?.[d.id])lightLevels(d.id,config.lights[d.id],true)
 if(config.openings?.[d.id])applyCurtains(d.id,config.openings[d.id],!was)
 if(ui.reduced()||glide||drill||levelMove||building||mode==='floor'||(!old&&mode==='room'))d.t=d.goal
 else if(!was)d.t=0
 if(d.goal){
 const v=d.root.position.y
 bounds.push(...roomBounds(d,v))
 // The organiser may have edited the itinerary during preparation.
 if(mode==='event')label(d,stops.findIndex(stop=>stop.id===d.id))
 else if(mode==='floor')label(d,set.indexOf(d))
 }
 }
 shareLanding(grand,rooms.stairs)
 if(ext)bounds=corners([[-16,-8.5],[16,20]],-3.86,24.1)
 levels.forEach((g,i)=>{
 const {slab,stripe,wire,walls,base}=g.userData
 const on=building||mode==='floor'&&i===level||mode==='event'&&set.some(d=>d.level===i)||mode==='room'&&i===rooms[active].level
 const offset=floorOffset(i)
 g.visible=on;pads[i].visible=on&&!spread&&mode!=="room"
 g.position.y=pads[i].position.y=offset
 if(!on)return
 const gallery=g.userData.gallery
 gallery.visible=spread
 if(spread)gallery.userData.seat(set)
 for(const part of [wire,slab,walls])part.visible=!spread
 const single=mode==='room'
 stripe.visible=!spread&&!single
 for(const mesh of [walls,slab]){
 mesh.material.transparent=spread||single
 mesh.material.depthWrite=!spread&&!single
 mesh.material.opacity=single?(mesh===slab?.054:.085):spread?(mesh===slab?.24:.51):.96
 }
 wire.material.opacity=single?.17:spread?.28:.52
 if(fitMode()||multi)bounds.push(...corners(sheets[i][0],base+offset-.6,base+offset))
 })
 if(building)for(const [i,name] of ['Ground floor','First floor','Second floor'].entries())label({name,glow:{value:0}},i)
 if(!bounds.length)throw Error('No selected spaces')
 gfx.fit(bounds)
 if(!travel?.glide&&(!keep||mode!==old||layered!==wasLayered))home(!travel)
 if(!old&&mode==='room'){
   const view=new URLSearchParams(location.search).get('overview')
   const watch=focus===hall&&view==='sketch'&&new URLSearchParams(location.search).get('preview')==='room-hover'
   if(watch&&(w<=690||h<=350))state.zoom=to.zoom=mapLimit
   else if(view==='entrance'&&focus===hall){
     Object.assign(state,{yaw:-.255,pitch:.243})
     camera()
     state.zoom=cap(Math.min(w/8.65,h/8.65)*frame.eye/frame.px,1,6.8)
     camera()
     const mark=V(-.025,2.85,6.405).project(cam)
     state.dx=-mark.x*w/2;state.dy=mark.y*h/2+h*.04
     Object.assign(to,state)
     grand.entranceShot=entranceShot(T,state,w,h)
   }
   else if(view==='1'||(view==='saloon'||view==='sketch')&&compact())state.zoom=to.zoom=mapLimit
   else if(view==='sketch'&&focus===hall&&w>690&&h>350){
     // Frame the measured Saloon between the controls, including the
     // cornice and near floor edge. Do this once, never while hovering.
     const room=rooms.saloon
     Object.assign(state,{yaw:.67,pitch:.92,dx:0,dy:0,zoom:1})
     const y=levels[room.level].userData.base-.071
     const ends=corners(room.path,y,y+room.ceiling-room.floor)
     if(watch){
       const lady=rooms.lady
       ends.push(...corners(lady.path,y,y+lady.ceiling-lady.floor))
     }
     const box=new T.Box2()
     function measure(){
       camera()
       box.makeEmpty()
       for(const p of ends){
         const q=p.clone().project(cam)
         box.expandByPoint(new T.Vector2(q.x*w/2,-q.y*h/2))
       }
     }
     measure()
     const size=box.getSize(new T.Vector2())
     const fit=()=>Math.min((w-240)/size.x,(h-231)/size.y)
     state.zoom=cap(fit(),mapLimit,4.5)
     // Below .93 the storey fit changes pitch and focal distance. Solve
     // against its projected bounds instead of assuming a linear zoom.
     if(state.zoom<.93){
       let lo=mapLimit,hi=.93
       for(let i=0;i<8;i++){
         state.zoom=(lo+hi)/2
         measure()
         box.getSize(size)
         if(fit()<1)hi=state.zoom
         else lo=state.zoom
       }
       state.zoom=lo
     }
     measure()
     box.getSize(size)
     const centre=box.getCenter(new T.Vector2())
     state.dx=(watch?-24:Math.min(.089*w,(w-size.x)/2-100))-centre.x
     state.dy=14-centre.y
     Object.assign(to,state)
   }
   else if(view==='saloon'&&focus===hall&&w>690&&h>350){
     // A three-quarter cutaway places the actual adjoining Saloon to the
     // right of the Hall. Compose once. The pen never steers the camera.
     Object.assign(state,{yaw:-1.086,pitch:.395})
     camera()
     state.zoom=cap(Math.min(w/26.85,h/14.2)*frame.eye/frame.px,1,3)
     camera()
     const mark=V(2.87,2.27,6.52).project(cam)
     state.dx=-mark.x*w/2
     state.dy=mark.y*h/2
     Object.assign(to,state)
   }
   if(watch)import('./roomHoverDemo.js').then(({playHover})=>{
     if(job!==generation)return
     playHover(canvas,()=>{
       if(job!==generation||inside||travel||mode!=='room'||focus!==hall)return
       const bounds=canvas.getBoundingClientRect()
       // Project the two floor inscriptions with the live camera.
       const plane=levels[rooms.saloon.level].userData.base-.067
       const points=[[10.86,12.5],[-4.32,16.32]].map(([x,z])=>{
         const p=V(x,plane,z).project(cam)
         return [bounds.left+(1+p.x)*w/2,bounds.top+(1-p.y)*h/2]
       })
       return points
     })
   }).catch(e=>console.warn('Room hover preview unavailable',e))
 }
 force=true
 redraw()
 if(set.includes(grand))tablesReady()
 ui.ready(mode==='room'&&focus===hall&&!grand.linked)
 firstRoom=!old&&mode==='room'&&bounds.length>0
 }finally{
   if(job===generation){
     if(move&&move===travel&&!move.exchange)endTravel()
     if(glide)atlas.hold(null)
     for(const d of needed)d.dropPrefetch?.()
     try{
       if(firstRoom)await revealRoom(job)
     }finally{
       if(job===generation)ui.busy(false)
     }
   }
 }
 }
 const groups=pieceGroups(),floorMarks=floorInk()
 let chosen=[],selectMode=false
 function editing(){
   return !replacing&&mode==='room'&&focus===hall&&furniture&&grand.ready&&grand.t>=1&&
     !travel&&!inside&&!swoop&&!deal.running&&!ui.clean()&&!staff.enabled&&!operator?.active
 }
 function chooseMode(active){
   selectMode=active
   ui.selectMode?.(active)
   canvas.style.cursor=active?'crosshair':'grab'
 }
 function select(i,members){
   if(i>=0&&!grand.layout?.[i])i=-1
   if(hand?.item&&i!==hand.i)cancelHand()
   chosen=i<0?[]:groups.expand(members??[i])
   selected=chosen.includes(i)?i:chosen[0]??-1
   marker.visible=chosen.length===1
   if(marker.visible){
     const item=grand.layout[selected]
     marker.position.set(item.x,.014+item.y,item.z)
     const radial=item.seats.reduce((r,p)=>Math.max(r,Math.hypot(p.x,p.z)+.25*p.scale),Math.max(item.width,item.depth)*item.scale*.54)
     marker.scale.setScalar(Math.max(.3,radial)/1.46)
   }
   const many=describeSet(grand.layout,chosen,groups)
   ui.selection(selected,history.length,grand.layout?.[selected],grand.linked,
     marker.visible?reviewDoor(grand.layout,selected):null,many)
   redraw()
 }
 function clearSelection(){
   chooseMode(false)
   select(-1)
 }
 function reloadGroups(){
   groups.load(grand.layout,grand.linked)
   if(selected>=0)select(selected,chosen)
 }
 function groupsChanged(){
   if(!grand.linked||!grand.ready)return
   cancelHand()
   history=[]
   groups.load(grand.layout,true)
   if(selected>=0)select(selected)
 }
 function remember(entry){
   history.push({...entry,selected,chosen})
   if(history.length>48)history.shift()
 }
 function editGroup(join){
   if(chosen.length<2||groups.grouped(chosen)===join)return
   // A new rigid group must refer to the positions the editor is showing.
   if(grand.linked&&entranceMoves){
     if(!saveHall(grand.layout)){ui.notice('The plan changed. Reopen the room before grouping chairs.');return}
     groups.load(grand.layout,true)
   }
   const prior=groups.snapshot()
   if(!groups.change(chosen,join)){
     ui.notice('Couldn’t save this group. Check the current room and browser storage.')
     return
   }
   remember({groups:prior})
   select(selected)
   feedback('select',null)
 }
 function undoEdit(){
   const step=history.at(-1)
   if(!step)return
   if(step.walk){void changeWalk(null,step);return}
   if(step.groups){
     if(!groups.restore(step.groups)){ui.notice('Group changed. Reopen the current room to check it.');return}
     history.pop()
   }else if(!commit(step.layout,true))return
   select(step.selected,step.chosen)
 }
 function sameKind(){
   if(selected<0)return
   const p=grand.layout[selected]
   const indices=grand.layout.flatMap((item,i)=>item.category===p.category&&!item.stacked?[i]:[])
   select(selected,indices)
 }
 function drawSelection(){
   const active=editing()
   ui.canSelect?.(active)
   if(!active){
     if(selectMode&&!travel)chooseMode(false)
     floorMarks.hide()
     return
   }
   const g=hand
   const box=g?.box
   const members=box?g.preview:chosen
   const layout=g?.proposal??grand.layout
   floorMarks.paint(layout,members,box,!!g?.issue,project,cam,w,h)
 }
 let replacing=false
 function walkRoom(){
   return grand.ready&&canSeat()&&!swoop&&!staff.enabled&&!operator?.active&&!deal.running
 }
 async function changeWalk(action,step=null){
   if(replacing||!walkRoom()||ui.busyNow?.()||lens.seated||!inside&&!((step||action?.stack)&&editing()))return
   const job=generation,before=grand.layout,linked=grand.linked,within=inside
   const focusId=action?.stack?before[action.stack.anchor]?.id:null
   let kit
   replacing=true
   try{
     const edit=step?step.walk(before,linked):prepareWalkEdit(before,linked,action)
     kit=await prepareWalkLayout(grand,edit.layout)
     if(job!==generation||before!==grand.layout||linked!==grand.linked||within!==inside||
        !walkRoom()||ui.busyNow?.()||lens.seated||step&&history.at(-1)!==step)return
     if(!edit.commit()){
       ui.notice('Furniture unchanged. Check the current plan and browser storage.')
       return
     }
     const prepared=kit
     kit=null
     updateNameCards(grand,[])
     prepared.install(linked,gfx.budget)
     if(step)history.pop()
     else remember({walk:edit.undo})
     clearSelection()
     force=true
     tablesReady()
     if(!within){
       if(focusId)select(grand.layout.findIndex(p=>p.id===focusId))
       else if(step?.selected>=0)select(step.selected,step.chosen)
     }
     feedback('place',null)
   }catch(error){
     feedback('block',null)
     ui.notice(error.message||'Unable to update this piece.')
   }finally{
     kit?.discard()
     replacing=false
     redraw()
   }
 }
 function canResizeSeats(){
   return !replacing&&grand.linked&&grand.ready&&canSeat()&&!ui.busyNow?.()&&
     !deal.running&&!staff.enabled&&!operator?.active
 }
 // Prepare before writing storage. Keep the current camera, light and
 // selection in both the floor planner and an eye-level visit.
 async function prepareSeats(layout){
   if(!canResizeSeats())throw Error('Room is busy')
   const current=generation
   replacing=true
   let kit
   try{kit=await prepareLayout(grand,layout)}
   finally{replacing=false}
   if(current!==generation||!canResizeSeats()){
     kit.discard()
     throw Error('Room changed')
   }
   function refresh(){
     force=true
     reloadGroups()
     redraw()
   }
   return {
     discard:kit.discard,
     apply(preview){
       updateNameCards(grand,[])
       const restore=kit.install(true,gfx.budget,preview)
       if(!preview)history=[]
       refresh()
       if(restore)return ()=>{
         updateNameCards(grand,[])
         restore()
         refresh()
       }
     }
   }
 }
 async function stagePlan({layout,commit},temporary=false){
   if(replacing||!grand.ready||ui.busyNow?.()||staff.enabled||inside||mode!=='room'||focus!==hall)return false
   const current=generation
   interrupt();deal.exit();swoop=null
   replacing=true
   ui.busy(true)
   ui.preparing?.('Setting out the Grand Hall…')
   try{
     await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
     const kit=await prepareLayout(grand,layout)
     let ok=false
     try{ok=current===generation&&commit()}finally{if(!ok)kit.discard()}
     if(!ok){ui.notice('The plan changed. Check the current room and try again.');return false}
     history=[];clearSelection()
     updateNameCards(grand,[])
     kit.install(!temporary,gfx.budget)
     grand.t=1;grand.wait=0;grand.goal=1
     furniture=true;force=true;prev=0;replaying=false
     ui.ready(temporary)
     tablesReady()
     redraw()
     return true
   }finally{replacing=false;ui.busy(false)}
 }
 function commit(next,undo=false){
 if(replacing||next.length!==grand.layout.length)return false
 // Preview, undo and reset must respect the same exits as direct edits.
 // Only inspect moved groups so an old draft can be repaired one at a time.
 let changed=false,repair=false
 for(const [i,p] of next.entries()){
   const q=grand.layout[i]
   if(p.angle===q.angle&&p.x===q.x&&p.z===q.z)continue
   const door=exitConflict(footprint(p))
   if(door){ui.notice('Keep the '+door.name+' clear.');return false}
   changed=true
   if(exitConflict(footprint(q)))repair=true
 }
 if(!changed)return false
 const ok=!grand.linked||saveHall(next)
 if(!ok){
 history=[]
 ui.notice('Move cancelled. Reopen the current 2D plan to check for changes.')
 }else{
 // A repaired obstruction must never come back through Undo.
 if(repair)history=[]
 else if(undo)history.pop()
 else remember({layout:grand.layout})
 grand.layout=next
 if(repair){
   const pending=firstBlockedExit(next)
   if(pending>=0){selected=pending;chosen=[pending]}
 }
 }
 resetTables(grand,grand.layout);force=true
 tablesReady()
 select(selected,chosen)
 return ok
 }
 function mutate(which,a=0,b=0){
   if(hand||ui.busyNow?.())return
   if(which==='done'){clearSelection();return}
   if(!editing())return
   if(which==='select'){chooseMode(!selectMode);return}
   if(which==='all'){
     const all=grand.layout.map((_,i)=>i)
     if(all.length)select(all[0],all)
     return
   }
   if(which==='undo'){undoEdit();return}
   if(which==='reset'){commit(grand.savedLayout);return}
   if(selected<0)return
   if(which==='match'){sameKind();return}
   if(which==='group'||which==='ungroup'){editGroup(which==='group');return}
   const item=grand.layout[selected]
   if(which==='stage'){
     const decks=joinedDecks(grand.layout,selected)
     const all=grand.layout.flatMap((p,i)=>decks.some(j=>onDeck(p,grand.layout[j]))?[i]:[])
     select(selected,[...decks,...all])
     return
   }
   if(which==='stack'||which==='split'||which==='ten'){
     if(which==='ten'&&(chosen.length!==1||item.category!=='chair'||layers(item)>=10))return
     const others=chosen.filter(i=>i!==selected)
     const stack=which==='split'?{anchor:selected,take:'beside'}:
       {anchor:selected,others,extra:others.length?0:which==='ten'?10-layers(item):1}
     void changeWalk({stack})
     return
   }
   if(chosen.length>1){
     if(which==='clear')return
     const move=which==='align'?groupAlign(grand.layout,chosen):
       groupTransform(grand.layout,chosen,a,b,which==='rotate'?PI/12:0)
     if(move.issue){
       feedback('block',project(item));ui.notice(move.issue+'. Selection unchanged.')
     }else if(move.next===grand.layout){
       ui.notice('These items are already in line.')
     }else if(commit(move.next))feedback('place',project(move.next[selected]))
     return
   }
   if(which==='clear'){
     const fix=reviewDoor(grand.layout,selected)?.next
     if(fix)commit(grand.layout.with(selected,{...item,...fix}))
     return
   }
   const p={...item,x:item.x+a,z:item.z+b,angle:item.angle+(which==='rotate'?PI/12:0)}
   const issue=obstruction(grand.layout,selected,p)
   if(!issue){
     if(commit(grand.layout.with(selected,p)))feedback('place',project(p))
   }else{feedback('block',project(item));ui.notice(issue+'.')}
 }
 const limitZoom=z=>cap(z,mode==='city'?.104:minZoom(),mode==='city'?7.8:6.8)
 function minZoom(){return mode==='room'&&!ui.clean()?mapLimit:.56}
 // Work in survey space. Reproject the table or floor point on every frame
 // so the cursor stays put during a change of pitch, lens or room fit.
 const focusRay=new T.Raycaster()
 function surveyPoint(x,y,planeHeight){
   focusRay.setFromCamera({x:2*x/w-1,y:1-2*y/h},cam)
   const plane=y=>focusRay.ray.intersectPlane(new T.Plane(V(0,1,0),-y),V())
   if(planeHeight!==undefined)return plane(planeHeight)
   if(mode!=='room')return plane(frame.center.y)
   const room=rooms[focus],floor=room.floor
   if(furniture&&grand===room){
     const top=plane(floor+.76)
     const item=top&&grand.layout?.find(p=>containsPoint(p,top.x,top.z,.09))
     if(item)return plane(floor+item.y+item.height*item.scale)
   }
   return plane(floor)
 }
 function aimDolly(factor,x,y){
   if(swoop){
     if(factor<1&&atEye())prepareLift()
     // Panning to look around may have stopped the spring. The descent
     // still owns the original screen anchor until we return above it.
     if(dolly!==swoop.drive){
       dolly=swoop.drive;dolly.speed=0;dolly.goal=dolly.value
     }
   }else if(!dolly||dolly.centre||Math.abs(dolly.x-x)>.5||Math.abs(dolly.y-y)>.5){
     const previous=dolly?.centre?null:dolly
     drive.hold()
     const anchor=surveyPoint(x,y)
     // Over empty paper on the wide plan, return to the room instead
     // of pushing the building off screen to follow an empty margin.
     const paper=mode==='room'&&state.zoom<.93&&anchor&&!includes(anchor,rooms[focus].path)
     dolly={x,y,anchor:paper?null:anchor,dx:state.dx,dy:state.dy,from:state.zoom,
       pitch:previous?.pitch??state.pitch,base:previous?.base??state.zoom,
       goal:previous?.goal??state.zoom,speed:previous?.speed??0}
   }
   const d=dolly
   d.home=false
   d.value??=state.zoom
   if(mode==='room'&&focus===hall&&!ui.clean()&&!staff.enabled)d.entry??=Math.max(diveStart,state.zoom)
   // A reversal brakes the current movement immediately, even if several
   // wheel ticks were queued during a slow draw.
   if((factor-1)*(d.goal-d.value)<0){d.goal=d.value;d.speed=0}
   d.goal=d.entry?cap(d.goal*factor,minZoom(),d.entry*Math.exp(diveSpan)):limitZoom(d.goal*factor)
   d.moving=d.goal!==d.value
 }
 function advanceDolly(dt){
   const d=dolly
   const current=d.value??state.zoom
   const crane=d.entry?T.MathUtils.smoothstep(current/d.entry,.78,1.1):0
   const lead=mix(.108,.048,swoop?.route.turn??0)
   ;[d.value,d.speed]=lensStep(current,d.goal,d.speed,dt,response(),track,mix(.24,lead,crane))
   state.zoom=to.zoom=d.entry?Math.min(d.value,d.entry):d.value
   if(mode==='room')state.pitch=to.pitch=dollyAngle(d.pitch,state.zoom,d.base)
   d.moving=d.value!==d.goal
 }
 function stageSwoop(d){
   if(!d.entry)return
   if(d.value<=d.entry+1e-7){
     swoop=null
     if(d.home&&!d.moving)home()
     return
   }
   if(!swoop){
     const anchor=d.anchor??surveyPoint(w/2,h/2)??V(0,0,0)
     const route=planSwoop(cam,anchor,state.yaw,furniture?grand.layout:[])
     if(!route){
       d.value=d.goal=d.entry;d.moving=false;d.speed=0
       ui.notice('No clear spot to stand here. Move furniture or zoom out.')
       return
     }
     if(selected>=0||selectMode)clearSelection()
     swoop={route,drive:d,pan:0,tilt:0,aimX:0,aimY:0}
   }
   const u=clamp(Math.log(d.value/d.entry)/diveSpan)
   const landing=u>=1-1e-8&&!d.moving
   const arrived=landing&&swoop.u!==1
   swoop.u=landing?1:u
   if(arrived)eyeInput.arrive()
 }
 function atEye(){
   return swoop?.u===1&&!dolly?.moving
 }
 function stepWalk(dt){
   const {route,pan}=swoop
   const {eye,focus,stand}=route
   const yaw=Math.atan2(eye.x-focus.x,eye.z-focus.z)+pan
   return lens.walkFrom(stand,yaw,dt)
 }
 function prepareLift(){
   // Start an ascent at the current head height, including mid-jump.
   swoop.releaseRise=lens.offset()+(swoop.releaseRise||0)
   eyeInput.stop()
   // Freeze the last displayed pose, dropping any held WASD input and
   // unspent mouse smoothing. Never replay whole turns during the ascent.
   const s=swoop
   s.aimX=s.pan=Math.atan2(Math.sin(s.pan),Math.cos(s.pan))
   s.aimY=s.tilt
   s.route.turn=clamp(Math.hypot(s.pan,s.tilt)/1.62)
   s.route.lift=liftFrom(s.route,furniture?grand.layout:[])
 }
 function sectionAtLens(normal,base){
   return hallSection(cam.position,state.zoom,swoop?.route,swoop?.u??0,normal,base,frame.pitch)
 }
 function applyView(){
   if(!swoop)return Number(inside)
   const s=swoop
   const light=applySwoop(cam,s.route,s.u,w,h,s.pan,s.tilt)
   const rise=lens.offset()+(s.releaseRise||0)
   if(rise){
     cam.position.y+=rise*light
     cam.updateMatrixWorld(true)
   }
   const {x,y,z}=cam.position
   s.enclosed=light>=.5&&Math.abs(x)<10.25&&Math.abs(z)<5.01&&y<6.44
   return light
 }
 function lookAround(x,y){
   if(atEye()){
     const {eye,focus}=swoop.route
     const base=Math.atan2(1.69-eye.y,Math.hypot(eye.x-focus.x,eye.z-focus.z))
     swoop.pan=swoop.aimX=swoop.pan-x*lens.lookGain
     swoop.tilt=swoop.aimY=cap(swoop.tilt+y*lens.lookGain,-PI/2-base,PI/2-base)
   }else{
     const k=2*Math.tan(cam.fov*Math.PI/360)/Math.max(h,320)
     swoop.aimX-=x*k
     swoop.aimY=cap(swoop.aimY+y*k,-1.36,1.36)
   }
   redraw()
 }
 function stepLook(dt){
   const s=swoop
   if(s.releaseRise){
     s.releaseRise*=Math.exp(-dt/.11)
     if(Math.abs(s.releaseRise)<.0001)s.releaseRise=0
   }
   const f=response()==='exact'?1:1-Math.exp(-Math.min(dt,.038)*(atEye()?41:23))
   for(const [value,target] of [['pan','aimX'],['tilt','aimY']]){
     s[value]=Math.abs(s[target]-s[value])<.00002?s[target]:mix(s[value],s[target],f)
   }
   return !!s.releaseRise||s.pan!==s.aimX||s.tilt!==s.aimY
 }
 function holdPoint(d){
   const shift={dx:state.dx,dy:state.dy,zoom:state.zoom}
   if(d.anchor){
     const p=d.anchor.clone().project(cam)
     const t=d.centre?(state.zoom-d.from)/(d.goal-d.from):0
     const x=d.centre?mix(d.x,d.centre[0],t):d.x
     const y=d.centre?mix(d.y,d.centre[1],t):d.y
     shift.dx+=x-w*(1+p.x)/2
     shift.dy+=y-h*(1-p.y)/2
   }else{shift.dx=d.dx;shift.dy=d.dy}
   if(mode==='room'&&!ui.clean())releaseAnchor(shift,d.from)
   frame.origin.x+=state.dx-shift.dx
   frame.origin.y+=state.dy-shift.dy
   state.dx=to.dx=shift.dx
   state.dy=to.dy=shift.dy
   cam.setViewOffset(w,h,frame.origin.x,frame.origin.y,w,h)
 }
 function zoom(factor,x,y,widen=true){
 if(mode==='city'&&sections?.highlight(null))redraw()
 if(hand)return
 if(travel?.exchange&&!travel.manual){drive.hold();travel.manual=true}
 stopOrbit()
 atlas.hover(null)
 if(inside){lens.zoom(factor);redraw();return}
 if(!bounds.length)return
 hover.hidden=true
 if(widen&&mode!=='city'&&Math.max(state.zoom,to.zoom)<=minZoom()+.002&&factor<.985){ui.wider(mode);return}
 if(x==null||y==null)[x,y]=opticalCentre()
 if(mode!=='city'&&!travel&&frame){aimDolly(factor,x,y);redraw();return}
 if(mode==='city')ui.shot?.('')
 const z=limitZoom(to.zoom*factor)
 {const from=to.zoom;zoomAbout(to,z/to.zoom,opticalCentre(),{x,y});if(mode==='room')releaseAnchor(to,from)}
 redraw()
 }
 function setRay(e){
 const box=canvas.getBoundingClientRect()
 cursor.set(((e.clientX-box.left)/w)*2-1,1-((e.clientY-box.top)/h)*2)
 ray.setFromCamera(cursor,cam)
 }
 function onPlane(y){
 return ray.ray.intersectPlane(new T.Plane(V(0,1,0),-y),V())
 }
 function canSeat(){
   return !ui.presenting?.()&&mode==='room'&&focus===hall&&!travel&&furniture&&grand.t>=1&&(inside||!ui.clean())
 }
 function hit(touch=false,using=false){
 if(swoop&&!using)return -1
 if(mode==='room'&&!travel&&ui.lamp&&rooms[focus]?.t>.97){
   const index=hitLamp(rooms[focus],ray,cam,w,h,touch)
   if(index>=0)return {id:focus,index,lamp:true}
 }
 if(mode==='room'&&focus===hall&&!travel&&!deal.running&&!operator?.active&&
   (inside||!ui.clean())&&grand.balcony?.hit(ray))return {id:hall,balcony:true}
 if(mode==='room'&&!travel&&ui.cloth){
   const index=hitCloth(rooms[focus],ray)
   if(index>=0)return {index,id:focus}
 }
 if(ui.tableMenu&&canSeat()){
   const setting=hitSetting(grand,ray)
   if(setting)return setting
 }
 if(mode==='city'&&!ui.clean()){
   const surface=ray.intersectObjects(shell.children,true)[0]
   const room=seeSections?sections?.roomAt(ray.ray,surface?.distance??Infinity,state.zoom):null
   return room??(surface?'hallExterior':-1)
 }
 if(using||inside||mode==='city')return -1
 if(mode!=='room'){
 const hits=[]
 for(const d of enabled){
 const p=onPlane(d.floor+d.root.position.y)
 if(p&&includes(p,d.path))hits.push([p.distanceTo(cam.position),d.id])
 }
 return hits.sort((a,b)=>a[0]-b[0])[0]?.[1]??-1
 }
 if(!travel&&!ui.clean()&&!ui.busyNow?.()){
   const nearby=atlas.pick(ray.ray)
   if(nearby)return nearby
 }
 if(travel||focus!==hall||!furniture||grand.t<1||ui.clean())return -1
 const p=onPlane(.727)
 return p?grand.layout.findIndex(d=>containsPoint(d,p.x,p.z,.035)):-1
 }
 const arrivalView=arrival({buildUp,cam,rooms,shell,gfx,ui,redraw,
   updateSections:night=>sections?.update(cam.position,night),
   levels(id){return levelsLive?.[id]},
   reset(){prev=0;force=true;redraw()}
 })
 function enterHall(automatic=false,opening=null){
   if(mode!=='city'||!urban||ui.clean()||arrivalView.active||ui.busyNow?.())return
   // The opening already covers the city. Establish the return camera
   // without issuing thousands of invisible district draws on this frame.
   if(opening&&!frame){size();if(w&&h)cityCamera()}
   if(!frame)return
   cancelHand();drive.reset()
   flight=null;Object.assign(to,state);stopOrbit()
   hover.hidden=true;canvas.style.cursor='grab'
   arrivalView.begin(urban,bounds,dusk,automatic,opening)
   return arrivalView.active
 }
 // A brief dwell starts only the worker's bounded speculative job.
 // It cannot alter the room, furnishings, schedule or camera.
 let dwell
 const atlas=roomAtlas({scene,cam,rooms,levels,redraw,dissolve:true,reduced:ui.reduceSketch??ui.reduced,includes,anticipate(d){
   clearTimeout(dwell)
   if(d&&!d.ready&&!travel&&!gfx.software)dwell=setTimeout(()=>{
     if(mode==='room'&&!inside&&!travel&&!document.hidden&&!ui.busyNow?.())d.prefetch?.()
   },135)
 }})
 const hover=document.getElementById('hint')
 canvas.setAttribute('aria-label',canvas.getAttribute('aria-label')+' Walk with W, A, S and D. Double-tap W to sprint, hold Shift to sneak and press Space to jump. Click open space for mouse look. Escape releases the pointer. Scroll back to rise from eye level. Zoom out to see nearby rooms. Choose an engraved name to open its planner, or use Rooms.')
 function inspect(){
 if(hand||swoop)return
 stopOrbit();drive.reset()
 if(selected<0||!grand.ready||mode!=='room'||focus!==hall||state.zoom>2.8){home();return}
 if(travel||inside)return
 drive.hold()
 const item=grand.layout[selected],area=chosen.length>1?groupBounds(grand.layout,chosen):null
 const anchor=V(area?.x??item.x,grand.floor+gripHeight(item),area?.z??item.z)
 const cp=anchor.clone().project(cam),[cx,cy]=opticalCentre()
 const limit=compact()?3.94:4.65
 const goal=area?cap(16/Math.hypot(area.width,area.depth),1,limit):limit
 dolly={anchor,centre:[cx,cy-14],x:w*(1+cp.x)/2,y:h*(1-cp.y)/2,
   from:state.zoom,base:state.zoom,pitch:state.pitch,goal,speed:0,moving:true}
 hover.hidden=true;redraw()
 }
 const ink=placementInk(),scroll=scrollInput()
 let suppress=false,replaying=false
 const response=()=>ui.reduced()?'exact':(ui.response?.()??'balanced')
 function pointer(e){
    const box=canvas.getBoundingClientRect()
    return {x:e.clientX-box.left,y:e.clientY-box.top}
 }
 function project(item){
    const p=V(item.x,.025,item.z).project(cam)
    return [w*(1+p.x)*.5,h*(1-p.y)*.5]
 }
 function feedback(kind,pt){
    if(pt)ink.stamp(pt,kind,ui.reduced())
    ui.pulse?.(kind)
 }
 function rollback(g){
    if(g?.floor){marker.visible=chosen.length===1;return}
    if(!g?.item)return
    if(g.drag)resetTables(grand,grand.layout)
    force=true
    select(g.i,chosen)
    ink.hide()
 }
 function cancelHand(){
    const active=hand
    if(!active)return false
    hand=null;suppress=true
    const ids=[...touches.keys()]
    touches.clear()
    for(const id of ids)if(canvas.hasPointerCapture?.(id))canvas.releasePointerCapture(id)
    rollback(active)
    canvas.style.cursor='grab';hover.hidden=true
    redraw()
    return true
 }
 // Only the working room accepts strategy controls. The visit camera and
 // the final wheel descent keep their own first-person input.
 function plannerCamera(){
    return mode==='room'&&!inside&&!swoop&&!travel&&!deal.running&&!staff.enabled&&
      !operator?.active&&!ui.clean()&&!ui.busyNow?.()&&bounds.length>0
 }
 function stopEdge(){
    clearTimeout(edgeTimer);edgeTimer=edgeZone=0
    navigation.edge(0,0)
 }
 function stopNavigation(){
    stopEdge()
    navigation.clear()
 }
 function hoverEdge(e){
    if(!plannerCamera()||document.activeElement!==canvas||e.buttons||e.altKey||e.pointerType!=='mouse'||
       !ui.edgePan?.()||ui.reduced()){
      if(edgeZone)stopEdge()
      return
    }
    // Only dwell on the exposed model, never on the adjacent toolbars.
    const x=e.offsetX<12?-1:e.offsetX>w-12?1:0
    const y=e.offsetY<12?-1:e.offsetY>h-12?1:0
    const zone=x+3*y
    if(zone===edgeZone)return
    stopEdge()
    if(!zone)return
    edgeZone=zone
    edgeTimer=setTimeout(()=>{
      if(!hand&&document.activeElement===canvas&&plannerCamera()){
        drive.hold()
        navigation.edge(x*.82,y*.82);redraw()
      }
    },180)
 }
 function panRoom(x,y){
    const dx=cap(to.dx+x,-frame.limitX,frame.limitX)-to.dx
    const dy=cap(to.dy+y,-frame.limitY,frame.limitY)-to.dy
    to.dx+=dx;to.dy+=dy
    state.dx=to.dx;state.dy=to.dy
    if(turn){turn.x+=dx;turn.y+=dy}
    if(dolly?.moving){
      dolly.x+=dx;dolly.y+=dy
      if(dolly.centre){dolly.centre[0]+=dx;dolly.centre[1]+=dy}
      else{dolly.dx+=dx;dolly.dy+=dy}
    }
 }
 function stepNavigation(dt){
    const move=navigation.step(dt,w,h,response()==='exact')
    if(!move)return false
    if(!plannerCamera()||!frame||hand||document.hidden||
       (document.activeElement!==canvas&&document.activeElement!==document.body)){
      stopNavigation();return false
    }
    if(move.yaw&&!dolly?.moving){
      beginTurn(true)
      to.yaw+=move.yaw
      userAngle=true
    }
    if(move.x||move.y)panRoom(move.x,move.y)
    return true
 }
 function roomKey(e){
    if((e.target!==canvas&&e.target!==document.body)||e.defaultPrevented||e.ctrlKey||e.metaKey||!plannerCamera())return false
    const step=e.key==='['?-1:e.key===']'?1:0
    if(!e.altKey&&(step||e.key==='Backspace')){
      e.preventDefault()
      if(e.repeat)return true
      stopNavigation()
      const [yaw,pitch]=compact()&&focus===hall?[-1.17,.715]:preferences[focus]
      const reset=Math.atan2(Math.sin(yaw-to.yaw),Math.cos(yaw-to.yaw))
      if(!step&&Math.abs(reset)<.0001&&Math.abs(pitch-to.pitch)<.0001){home();return true}
      if(!turn)drive.hold()
      beginTurn(false)
      turn.direct=false
      userAngle=true
      to.yaw+=step?step*PI/4:reset
      if(!step)to.pitch=pitch
    }else{
      if(!navigation.press(e,selected>=0))return false
      e.preventDefault()
      if(e.repeat)return true
      stopEdge()
      drive.hold()
    }
    hover.hidden=true;atlas.hover(null)
    redraw()
    return true
 }
 function interrupt(){
    stopNavigation()
    atlas.hover(null);hover.hidden=true
    cancelHand()
    ink.cancel();eyeInput.stop();ui.stopEffects?.()
    stopOrbit()
    if(!travel)drive.hold()
 }
 function grasp(){
    if(inside)lens.grab()
    stopOrbit()
    drive.hold()
    // Take control of orientation at the displayed angle. Keep only
    // the journey's remaining centre/lens blend so its first frame matches.
    if(travel)travel.manual=true
 }
 // Follow sampled drags with a short damper, then ease out the flick.
 // In a tight composition, rotate around the detail under the lens.
 function advanceTurn(dt){
   const mode=response(),held=!!hand
   if(turn.direct||mode==='exact'){state.yaw=to.yaw;state.pitch=to.pitch;return}
   const speed=held?(mode==='cinema'?44:58):(mode==='cinema'?17:24)
   for(const axis of ['yaw','pitch']){
     ;[state[axis],turn[axis]]=track(state[axis],to[axis],turn[axis],speed,Math.min(dt,.034),.00001)
   }
 }
 function beginTurn(direct){
    if(turn||travel||mode!=='room')return
    const [x,y]=opticalCentre()
    let anchor=null
    if(frame){
      // At overview scale the centre ray hits the floor several metres
      // beyond the room centre. Orbit at room height, blending into the
      // inspected piece as the user zooms in.
      const detail=state.zoom>1.1?surveyPoint(x,y):null
      const weight=T.MathUtils.smoothstep(state.zoom,1.1,1.85)
      const height=detail?T.MathUtils.lerp(frame.center.y,detail.y,weight):frame.center.y
      anchor=surveyPoint(x,y,height)
      roomScale??=frame.roomUnit
    }
    turn={yaw:0,pitch:0,x,y,from:state.zoom,anchor,direct}
 }
 function orbitBy(x,y){
    if(hand&&!hand.touch)beginTurn(response()!=='cinema')
    else if(hand&&!turn&&!travel&&mode==='room'){
      const [cx,cy]=opticalCentre()
      turn={yaw:0,pitch:0,x:cx,y:cy,from:state.zoom,
        anchor:state.zoom>1.15?surveyPoint(cx,cy):null}
    }
    if(mode==='city')ui.shot?.('')
    const sensitivity=mode==='room'?roomSensitivity(w,h,to.zoom):
      cap(Math.PI/Math.min(1460,Math.max(w*.59,h)),.00225,.0063)/Math.sqrt(Math.max(to.zoom,1))
    userAngle=true
    to.yaw-=x*sensitivity
    to.pitch=cap(to.pitch+y*sensitivity*.74,mode==='city'?-.09:.163,1.544)
 }
 function padMotion(dx,dy,factor){
    if(ui.presenting?.()||hand||!bounds.length)return
    if(swoop){lookAround(dx,dy);if(factor!==1)aimDolly(factor,w/2,h/2);return}
    grasp()
    if(dx||dy){if(inside)lens.drag(dx,dy);else orbitBy(dx,dy)}
    if(factor!==1){
      if(mode!=='city'&&!inside){
        const from=to.zoom
        zoomAbout(to,limitZoom(from*factor)/from,opticalCentre(),{x:w/2,y:h/2})
        if(mode==='room')releaseAnchor(to,from)
      }else zoom(factor,w/2,h/2,false)
    }
    drive.direct();redraw()
 }
 function paintBox(g,e){
   setRay(e)
   const end=onPlane(.025)
   if(!end)return
   g.box=floorBox(g.origin,end)
   g.preview=inBox(grand.layout,g.box,g.base,groups)
   marker.visible=false
 }
 function beginBox(g,e,i,origin,add){
   g.floor=true
   g.origin=origin
   g.base=add?chosen:[]
   g.tap=i
   g.preview=g.base
   canvas.style.cursor='crosshair'
 }
 function finishBox(g){
   const result=g.drag?g.preview:g.tap>=0?togglePiece(chosen,g.tap,groups):g.base
   select(result[0]??-1,result)
   if(result.length)feedback('select',null)
   suppress=true
 }
 function poseItem(g,e,pos){
    g.last={clientX:e.clientX,clientY:e.clientY,timeStamp:e.timeStamp,altKey:e.altKey}
    setRay(e)
    const item=candidate(grand.layout,g.i,g.point,onPlane(g.height))
    const free=e.altKey||ui.snap?.()===false
    const onto=item&&!free&&chosen.length===1?stackTarget(grand.layout,item,g.i):-1
    let result
    g.stack=null
    if(onto!==-1){
      const base=grand.layout[onto],count=layers(base)
      const {hint,issue}=previewStack(grand.layout,onto,[g.i])
      const {up,forward}=pitch(base)
      const p={...item,...offset(base,0,-forward*count*base.scale),
        y:base.y+up*count*base.scale,angle:base.angle}
      g.stack={anchor:onto,others:[g.i]}
      result={p,changed:!issue,issue,hint,lines:[base]}
    }else result=g.place(item,e.timeStamp,free)
    if(pos.x<0||pos.y<0||pos.x>w||pos.y>h)result.issue='Outside view'
    if(result.issue&&!g.issue)ui.pulse?.('block')
    g.issue=result.issue
    g.next=!g.issue&&result.changed?result.p:null
    g.proposal=result.next
    const placed=g.next||g.item
    for(const i of chosen){
      const p=g.next?(result.next?.[i]??placed):grand.layout[i]
      grand.tables[i].position.set(p.x,grand.floor+.004+p.y,p.z)
      grand.tables[i].rotation.y=p.angle
    }
    force=true
    if(chosen.length===1){
      marker.position.set(placed.x,.014+placed.y,placed.z)
      ui.selection(g.i,history.length,placed,grand.linked,reviewDoor(grand.layout.with(g.i,placed),g.i))
    }
    ink.show(g.item,result,project,pos,w,h,g.touch)
    canvas.style.cursor=g.issue?'not-allowed':'grabbing'
 }
 function grip(pos,e,pan,i,continuing=false){
    // Primary mouse orbit follows the City arrow keys.
    const steer=mode==='city'&&!continuing&&e.pointerType==='mouse'&&!pan
    const g={...pos,px:pos.x,py:pos.y,i,pan,drag:false,continuing,
      cameraX:mode==='room'?1:steer?-1:(continuing?1:cameraDragSign(e)),cameraY:steer?-1:1,
      touch:e.pointerType==='touch',trail:mode==='room'?roomFlick():flick()}
    g.trail.add(pos.x,pos.y,e.timeStamp)
    return g
 }
 // Captured mouse coordinates stay at the click point. Use the centre
 // of the actual view for interaction and release for any editable menu.
 function useAtCentre(){
    ray.setFromCamera(cursor.set(0,0),cam)
    const target=hit(false,true)
    if(!target||typeof target!=='object')return
    if(target.balcony)toggleBalcony()
    else if(target.seat!==undefined){
      eyeInput.stop()
      const rect=canvas.getBoundingClientRect()
      ui.tableMenu?.({...target,x:rect.left+rect.width/2,y:rect.top+rect.height/2})
    }else if(target.lamp){
      eyeInput.stop()
      ui.lamp(target.id,target.index)
    }else ui.cloth(target.id,target.index)
    redraw()
 }
 canvas.onpointerdown=e=>{
    if(ui.presenting?.())return
    if(eyeInput.locked()){
      if(tools.use(e))return
      if(e.button===2&&!ui.busyNow?.())useAtCentre()
      return
    }
    if(mode==='city'&&sections?.highlight(null))redraw()
    if(!bounds.length||e.button>2||ui.busyNow?.())return
    stopNavigation()
    if(mode==='room'&&!inside&&!swoop&&e.pointerType==='mouse'){
      if(e.button===1)e.preventDefault()
      canvas.focus({preventScroll:true})
    }
    grasp()
    hover.hidden=true;suppress=false
    ink.cancel();ui.stopEffects?.()
    canvas.setPointerCapture(e.pointerId)
    const pos=pointer(e)
    touches.set(e.pointerId,pos)
    if(touches.size>1){
      rollback(hand)
      hand={pinch:pair(touches),drag:true}
      suppress=true;redraw();return
    }
    if(mode==='city'&&e.pointerType==='mouse'&&e.button===2){
      hand={pan:true,drag:false,i:-1,cityPan:cityPan(e,state,to,()=>ui.shot?.(''))}
      canvas.style.cursor='move'
      return
    }
    setRay(e)
    // Mouse selection belongs to open floor only. Keep orbit over the
    // background and secondary orbit anywhere, plus Shift/middle pan.
    const edit=e.button===0&&editing()
    const add=edit&&(e.ctrlKey||e.metaKey)
    const turnOnly=mode==='room'&&e.button===2&&!e.shiftKey
    const target=tools.active||turnOnly||e.button!==0||e.shiftKey&&!edit?-1:hit(e.pointerType!=='mouse')
    const setting=target?.seat!==undefined?target:null
    const i=setting?(inside?-1:setting.index):target
    const piece=Number.isInteger(i)&&i>=0
    const toggle=edit&&piece&&(e.shiftKey||add)
    const pan=(e.shiftKey&&!toggle)||e.button!==0&&!turnOnly
    atlas.hover(mode==='room'&&typeof i==='string'?i:null)
    hand=grip(pos,e,pan,i)
    hand.turnOnly=turnOnly
    if(edit&&!pan){
      const origin=onPlane(.025)
      const vacant=i===-1&&hallFloor(origin)
      if(toggle||selectMode&&piece&&!chosen.includes(i)||
        vacant&&(selectMode||add||e.pointerType!=='touch')){
        // A tap on an elevated chair can project just beyond the room.
        const start=hallFloor(origin)?origin:grand.layout[i]
        beginBox(hand,e,piece?i:-1,start,selectMode||toggle||add)
        return
      }
    }
    const preserve=piece&&chosen.includes(i)
    if(piece&&!pan){
       select(i,preserve?chosen:undefined)
       hand.item=grand.layout[i];hand.height=gripHeight(hand.item)
       hand.point=onPlane(hand.height)
       hand.place=chosen.length>1?groupPlacement(grand.layout,chosen,i):placement(grand.layout,i)
       hand.remove=selectMode&&preserve
       feedback('select',[pos.x,pos.y])
    }
    if(!selectMode&&setting&&(!setting.plain||grand.layout[setting.index]?.category==='table')&&
       plainPress(e)&&(inside||chosen.length===1||preserve&&groups.grouped(chosen))){
       hand.setting=setting
       hand.original=grand.layout[setting.index]
    }
    canvas.style.cursor='grabbing'
 }
 // Keep the marker's ordinary click and keyboard activation. Capture its
 // secondary drag on the stationary canvas before the marker moves away.
 const pin=document.getElementById('venueSpot')
 pin.onpointerdown=e=>{
    if(mode==='city'&&e.pointerType==='mouse'&&e.button===2){
      e.preventDefault()
      canvas.onpointerdown(e)
    }
 }
 pin.oncontextmenu=e=>e.preventDefault()
 function updateGesture(e,release=false){
    if(!hand||!touches.has(e.pointerId))return
    if(hand.cityPan){
       if(release)hand.cityPan.finish(e)
       else if(hand.cityPan.move(e)){hand.drag=true;suppress=true;redraw()}
       return
    }
    const pos=pointer(e)
    touches.set(e.pointerId,pos)
    if(hand.pinch){
       const a=hand.pinch,b=pair(touches)
       if(swoop)aimDolly(b.span/a.span,b.x,b.y)
       else if(inside){lens.zoom(b.span/a.span,true);if(b.x!==a.x||b.y!==a.y)lens.drag(b.x-a.x,b.y-a.y)}
       else{
          if(mode==='city')ui.shot?.('')
          const z=limitZoom(to.zoom*b.span/a.span)
          {const from=to.zoom;zoomAbout(to,z/to.zoom,opticalCentre(),a,b);if(mode==='room')releaseAnchor(to,from)}
          drive.direct()
       }
       hand.pinch=b;redraw();return
    }
    const dx=pos.x-hand.x,dy=pos.y-hand.y
    if(!hand.drag&&Math.hypot(pos.x-hand.px,pos.y-hand.py)<(hand.touch?8:3))return
    if(!hand.drag)atlas.hover(null)
    hand.drag=true;suppress=true
    hand.x=pos.x;hand.y=pos.y
    if(!release||dx||dy)hand.trail.add(pos.x,pos.y,e.timeStamp)
    if(hand.floor)paintBox(hand,e)
    else if(hand.item)poseItem(hand,e,pos)
    else if(dx||dy){
       const x=hand.cameraX*dx,y=hand.cameraY*dy
       if(swoop){lookAround(x,atEye()&&!hand.touch?-y:y);return}
       if(inside){if(hand.touch)lens.drag(x,y);else lens.aim(dx,dy)}
       else if(hand.pan){
         if(mode==='city')ui.shot?.('')
         if(mode==='room'&&frame&&!hand.touch)panRoom(x,y)
         else{to.dx+=x;to.dy+=y}
       }
       else orbitBy(x,y)
       if(!turn)drive.direct()
    }
    redraw()
 }
 function up(e,cancel=false){
    if(!hand||!touches.has(e.pointerId))return
    if(cancel){atlas.hover(null);cancelHand();return}
    updateGesture(e,true)
    touches.delete(e.pointerId)
    if(touches.size){
       hand=touches.size>1?{pinch:pair(touches),drag:true}:grip(touches.values().next().value,e,false,-1,true)
       return
    }
    const g=hand;hand=null
    canvas.style.cursor=selectMode?'crosshair':'grab'
    ink.hide()
    if(!g.drag&&!g.continuing&&!suppress&&e.pointerType!=='touch'&&tools.use(e)){
      suppress=true
      return
    }
    if(g.floor){finishBox(g);return}
    if(g.remove&&!g.drag){
      const rest=togglePiece(chosen,g.i,groups)
      select(rest[0]??-1,rest)
      return
    }
    if(g.setting&&!g.drag&&!g.continuing&&!suppress&&plainPress(e)&&canSeat()&&
       !ui.busyNow?.()&&grand.layout[g.setting.index]===g.original){
       ui.hideLamp?.()
       if(inside){suppress=true;feedback('select',null)}
       ui.tableMenu?.({...g.setting,x:e.clientX,y:e.clientY})
       redraw()
       return
    }
    if(g.item){
       if(g.next&&selected===g.i&&grand.layout[g.i]===g.item){
          if(g.stack){
            rollback(g)
            void changeWalk({stack:g.stack})
          }else if(commit(g.proposal??grand.layout.with(g.i,g.next)))feedback('place',project(g.next))
       }else{
          rollback(g)
          if(g.issue){
             feedback('block',project(g.item))
             ui.notice(g.issue+(chosen.length>1?' · Selection unchanged.':' · Item returned to its starting position.'))
          }
       }
    }else if(g.drag&&!g.pan&&!swoop){
       if(!g.touch&&(inside||turn?.direct)){redraw();return}
       const [x,y]=g.trail.release(e.timeStamp,response())
       if(x||y){
         if(inside)lens.coast(x,y)
         else orbitBy(g.cameraX*x,g.cameraY*y)
       }
    }else if(!g.drag&&!g.pan&&!g.continuing&&!g.turnOnly){
       if(typeof g.i==='object'&&g.i&&focus===g.i.id&&mode==='room'){
          suppress=true
          if(g.i.balcony)toggleBalcony()
          else if(g.i.lamp){select(-1);ui.lamp(g.i.id,g.i.index)}
          else ui.cloth(g.i.id,g.i.index)
          feedback('select',ui.clean()?null:[g.x,g.y])
          hover.hidden=true;canvas.style.cursor='pointer';return
       }
       ui.hideLamp?.()
       if(ui.clean())return
       if(mode==='city'&&g.i==='hallExterior')enterHall()
       else if(typeof g.i==='string'){ui.pulse?.('select');mode==='room'?ui.neighbour(g.i):ui.enter(g.i)}

       else select(-1)
    }
    redraw()
 }
 canvas.onpointerup=e=>up(e)
 canvas.onlostpointercapture=canvas.onpointercancel=e=>up(e,true)
 canvas.oncontextmenu=e=>e.preventDefault()
 canvas.addEventListener('click',e=>{if(suppress){e.stopImmediatePropagation();e.preventDefault()}},true)
 const eyeInput=hallWalkInput(canvas,lens,
   ()=>(inside||atEye())&&!ui.presenting?.()&&!deal.running&&!operator?.active&&!ui.busyNow?.(),
   (x,y)=>{
     if(inside){lens.aim(x,-y);redraw()}
     else lookAround(x,y)
   },redraw,atEye)
 tools=walkTools({canvas,camera:cam,hall:grand,lens,input:eyeInput,
   available:()=>inside&&walkRoom(),busy:()=>replacing||ui.busyNow?.(),dragging:()=>!!hand,
   canUndo:()=>!!history.at(-1)?.walk,change:changeWalk,
   undo:()=>changeWalk(null,history.at(-1)),redraw,notice:ui.notice})
 canvas.addEventListener('wheel',e=>{
    e.preventDefault()
    if(ui.presenting?.())return
    if(hand&&atEye()&&!hand.pinch&&e.deltaY>0)cancelHand()
    if(hand||ui.busyNow?.()||!e.deltaY||tools.scroll(e))return
    stopEdge()
    const limit=!inside&&!travel&&mode!=='city'&&!dolly?.moving&&Math.max(state.zoom,to.zoom)<=minZoom()+.0001
    const action=scroll(e,h,limit)
    if(action==='wider'){ui.wider(mode);return}
    if(action)zoom(action,e.offsetX,e.offsetY,false)
 },{passive:false})
 canvas.ondblclick=e=>{
    if(ui.presenting?.()||suppress||hand||selectMode||ui.busyNow?.()||swoop||eyeInput.locked())return
    setRay(e);const target=hit()
    if(typeof target==='object'&&target?.seat===undefined)return
    if(selected<0)zoom(1.49,e.offsetX,e.offsetY)
    else inspect()
 }
 canvas.onpointerleave=()=>{stopEdge();hover.hidden=true;atlas.hover(null);if(sections?.highlight(null))redraw()}
 function fine(e){
    if(e.key!=='Alt'||!hand?.item||!hand.last||e.repeat)return
    e.preventDefault()
    const p={...hand.last,timeStamp:e.timeStamp,altKey:e.type==='keydown'}
    poseItem(hand,p,pointer(p));redraw()
 }
 window.addEventListener('keydown',fine)
 window.addEventListener('keyup',fine)
 window.addEventListener('keyup',navigation.release)
 canvas.addEventListener('blur',stopNavigation)
 window.addEventListener('focusin',e=>{if(e.target!==canvas)stopNavigation()})
 window.addEventListener('blur',interrupt)
 document.addEventListener('visibilitychange',()=>{
    if(document.hidden){interrupt();gfx.releaseIdle?.()}
    else redraw()
    if(urban&&mode==='city'){
      urban.userData.show?.(!document.hidden)
      if(!document.hidden)redraw()
    }
 })
 window.addEventListener('pagehide',interrupt)
 canvas.onpointermove=e=>{
 if(ui.presenting?.()||!bounds.length||eyeInput.locked())return
 if(!hand&&tools.point(e)){hover.hidden=true;return}
 if(!touches.has(e.pointerId)||!hand){
 if(!hand&&(e.pointerType==='mouse'||e.pointerType==='pen'&&!e.buttons)){
 hoverEdge(e)
 if(e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.buttons&&e.pointerType==='mouse'&&plannerCamera()&&
    (document.activeElement===canvas||document.activeElement===document.body)){
   if(e.movementX||e.movementY){
     if(!turn)drive.hold()
     beginTurn(true)
     orbitBy(e.movementX||0,e.movementY||0)
     hover.hidden=true;atlas.hover(null);redraw()
   }
   return
 }
 setRay(e);const target=hit(),i=target?.seat!==undefined?target.index:target
 const blank=i===-1&&editing()&&hallFloor(onPlane(.025))
 canvas.style.cursor=blank&&(selectMode||!e.shiftKey)?'crosshair':i===-1?'grab':'pointer'
 if(mode==='city'&&sections?.highlight(i))redraw()
 const sketch=atlas.hover(mode==='room'&&typeof i==='string'?i:null)
 hover.hidden=sketch||i===-1||i===selected||anim||ui.clean()&&!i?.balcony
 if(!hover.hidden){
 hover.textContent =i?.balcony?(grand.balcony.goal?'Close balcony':'Open balcony'):i==='hallExterior'?'Enter Trades Hall':i?.lamp?ui.lampHint(i.id,i.index):typeof i==='object'?(getOpening(rooms[i.id],i.index)>.49?'Close ':'Open ')+treatment(i.id)+(treatment(i.id)==='curtain'?'s':'')+' · '+(i.index+1):typeof i==='string'?rooms[i].name:(grand.layout?.[i]?.category==='table'?'Table ':grand.layout?.[i]?.category==='chair'?'Chair ':'Item ')+String(i+1).padStart(2,'0')
 hover.style.transform='translate('+Math.round(cap(e.offsetX,i?.lamp?126:63,w-(i?.lamp?126:63)))+'px,'+Math.round(Math.max(47,e.offsetY-24))+'px) translate(-50%,-100%)'
 }
 }
 return
 }
 updateGesture(e)
 }
 function keys(e){
 if(ui.presenting?.())return
 if(e.key==='Escape'&&cancelHand()){e.preventDefault();return}
 if((atEye()||inside)&&eyeInput.press(e)){
   if(inside&&macro)macro=false
   return
 }
 if(hand||ui.busyNow?.())return
 if(inside){
   if(e.target===canvas&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&
      /^(Arrow(Up|Down|Left|Right)|[0+=-])$/.test(e.key)&&lens.press(e))redraw()
   return
 }
 const n=e.shiftKey?.25:.05
 if(swoop){
   if(e.key==='Escape'||e.key==='0'){e.preventDefault();home();return}
   if(e.target!==canvas)return
   if(e.key==='+'||e.key==='=')zoom(1.19)
   else if(e.key==='-')zoom(.84)
   else if(e.key==='ArrowLeft'||e.key==='ArrowRight')lookAround(e.key==='ArrowLeft'?-40:40,0)
   else if(e.key==='ArrowUp'||e.key==='ArrowDown')lookAround(0,e.key==='ArrowUp'?40:-40)
   else return
   e.preventDefault();return
 }
 if(e.key==='Escape')stopNavigation()
 if(e.key==='Escape'&&(selected>=0||selectMode)){clearSelection();e.preventDefault();return}
 if(mode==='room'&&roomKey(e))return
 const key=e.key.toLowerCase()
 if((e.ctrlKey||e.metaKey)&&!e.altKey&&editing()){
   const action=key==='z'&&!e.shiftKey&&history.length?'undo':
     key==='g'&&chosen.length>1?(e.shiftKey?'ungroup':'group'):
     key==='a'&&e.target===canvas?'all':''
   if(action){e.preventDefault();if(!e.repeat)mutate(action)}
   return
 }
 if(e.target!==canvas)return
 const delta={ArrowRight:[n,0],ArrowLeft:[-n,0],ArrowUp:[0,-n],ArrowDown:[0,n]}[e.key]
 if(delta){
 if(selected>=0)mutate('nudge',...delta)
 else{dolly=turn=null;stopOrbit();if(travel)travel.manual=true;userAngle=true;if(mode==='city')ui.shot?.('');to.yaw+=delta[0]*3;to.pitch=cap(to.pitch-delta[1]*2,mode==='city'?-.09:.163,1.544)}
 }else if(e.key==='+'||e.key==='=')zoom(1.19)
 else if(e.key==='-')zoom(.84)
 else if(e.key==='0')home()
 else if(key==='r'&&selected>=0)mutate('rotate')
 else if(key==='m'&&!e.altKey&&editing()){if(!e.repeat)mutate('select')}
 else if(e.key>='1'&&e.key<='9'&&focus===hall&&mode==='room'&&grand.ready&&furniture&&!ui.clean())select(+e.key-1)
 else return
 e.preventDefault();redraw()
 }
 window.addEventListener('pageshow',ev=>{
 if(!ev.persisted)return
 if(mode==='city'){
   sections?.arrange(furniture,previewHall()??initialTables(),levelsLive)
   force=true;redraw()
 }
 if(!grand.ready)return
 cancelHand()
 // Reconcile all geometry and camera caches on a bfcache return from
 // 2D. A group can have been resized, deleted or changed in place.
 if(grand.linked&&JSON.stringify(previewHall())!==JSON.stringify(grand.layout))location.reload()
 })
 const guardLabels=new ResizeObserver(()=>{measureControls();if(mode==='event')redraw()})
 for(const el of controls)guardLabels.observe(el)
 guardLabels.observe(canvas)
 new ResizeObserver(size).observe(canvas);size()
 document.addEventListener('visibilitychange',()=>{
   if(!document.hidden&&mode==='room'&&focus===hall&&dusk>.29&&furniture)redraw()
 })
 canvas.addEventListener('webglcontextlost',()=>ui.notice('Graphics interrupted. Reload to restore the model.',true))
 function visit(which){
 tools.exit()
 if(ui.presenting?.())gfx.releaseMotion?.()
 if(swoop||inside)eyeInput.stop()
 swoop=null
 if(which!=='banquet')deal.exit()
 cancelHand();lens.stop();drive.reset();ink.cancel();ui.stopEffects?.();replaying=false
   if(!which&&grand.balcony){
     grand.balcony.goal=0
     grand.balcony.tick(0,true,false)
     setOpening(grand,2,openingsLive?.[hall]?.[2]??1,'instant')
   }
   inside=!!which;macro=which==='supper';force=true;hand=null;touches.clear();paused=false;endTravel()
   Object.assign(state,to);hover.hidden=true
   if(inside){
     grand.t=1;grand.wait=0
     lens.shot(which)
   }else lens.stop(true)
   size()
   redraw()
 }
 // Use the identical framing calculation as the 4K raster export. Restore
 // the viewport immediately, even on a failed camera snapshot.
 function tracePose(){
 interrupt()
   if(mode!=='room'||!w||!h||travel||!rooms[focus]?.ready)throw Error('Wait for the room to settle and try again.')
   const fw=w,fh=h,x=state.dx,y=state.dy
   try{
     const scale=Math.min(3840/w,2160/h)
     w=3840;h=2160;state.dx*=scale;state.dy*=scale;camera();applyView()
     const {aperture,focus:distance,ev}=cam.userData.cine||{}
     const cameraState={world:cam.matrixWorld.toArray(),projection:cam.projectionMatrix.toArray(),ev}
     if(inside)Object.assign(cameraState,{aperture,focus:distance})
     return {camera:cameraState,rehearsal:focus===hall?staff.time:undefined,swapRoles:focus===hall&&staff.swapped?true:undefined,layout:focus===hall?grand.layout.map(({x,z,angle})=>({x,z,angle})):undefined}
   }finally{
     w=fw;h=fh;state.dx=x;state.dy=y;camera();applyView();redraw()
   }
 }
 // Render stratified subpixel positions. Each pass has an actual UHD
 // colour/depth buffer and its own perspective-correct planar reflection.
 async function still4K(){
   interrupt()
   const shot=document.createElement('canvas')
   try{
     await renderExport(shot)
     return await new Promise((resolve,reject)=>shot.toBlob(v=>v?resolve(v):reject(Error('PNG encoding failed')),'image/png'))
   }finally{
     // Do not retain a full-size 2D backing store until the next GC.
     shot.width=shot.height=0
   }
 }
 async function renderExport(shot){
   stepLights(0,true)
   for(const d of present)stepCloth(d,0,true)
   const frameW=w,frameH=h,pose={...state}
   shot.width=3840;shot.height=2160
   const c=shot.getContext('2d',{alpha:false})
   if(!c)throw Error('Output unavailable')
   const flameTime=candleTime.value
   try{
    const scale=Math.min(3840/w,2160/h)
    w=3840;h=2160
    state.dx*=scale;state.dy*=scale
    renderingCity=mode==='city'
    gfx.resize(w,h,true)
    if(canvas.width!==3840||canvas.height!==2160)throw Error('Size unsupported')
    camera()
    const light=applyView()
    if(mode==='city'&&urban.userData.ready){
       const id=generation
       if(!(await urban.userData.ready())||document.hidden||id!==generation)throw Error('Incomplete skyline')
    }
    const projection=cam.projectionMatrix.clone()
    const floor=mode==='room'?rooms[focus]:null
    gfx.look(mode==='room'&&focus===hall,inside||!!swoop?.enclosed,dusk,mode==='city',light)
    const mirror=floor&&[hall,'saloon','foyer','reception','robert-adam'].includes(focus)
    const paper=c.createRadialGradient(w*.43,h*.29,0,w*.43,h*.29,w*.88)
    if(weather){
     const stops=backdrop(weather,fitMode())
     paper.addColorStop(0,stops[0]);paper.addColorStop(fitMode()?.35:.65,stops[1]);paper.addColorStop(1,stops[2])
    }else if(fitMode()){
     paper.addColorStop(0,'#51615a');paper.addColorStop(.35,'#253f39');paper.addColorStop(1,'#091f1a')
    }else{
     paper.addColorStop(0,'#fff7e8');paper.addColorStop(.65,'#efdfc8');paper.addColorStop(1,'#c9b399')
    }
    c.fillStyle=paper;c.fillRect(0,0,w,h)
    let sample=0
    // A repeatable, neutral pose across every sample of a UHD capture.
    candleTime.value=-1
    const pattern=gfx.refine?stillPattern:subpixels
    cam.userData.samples=pattern.length
    for(const [x,y] of pattern){
     cam.projectionMatrix.copy(projection)
     cam.projectionMatrix.elements[8]+=x*2/w
     cam.projectionMatrix.elements[9]+=y*2/h
     cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert()
     gfx.draw(sample===0,mode==='city',false,floor,mirror?floor.floor:undefined,macro,gfx.refine?sample+1:0)
     if(gfx.gl.getContext().isContextLost())throw Error('GPU reset')
     sample++
     if(gfx.refine&&sample<pattern.length)continue
     c.globalAlpha=gfx.refine?1:1/sample
     c.drawImage(canvas,0,0)
    }
   }finally{
    renderingCity=false
    candleTime.value=flameTime
    w=frameW;h=frameH;Object.assign(state,pose)
    gfx.resize(w,h,false,ui.presenting?.());force=true;redraw()
   }
 }
 return {playback,orbit,tune,stagePlan,applyCurtains,toggleBalcony,balconyStep,
 previewRoom(id){
   atlas.hover(mode==='room'&&!swoop&&!inside&&!travel&&!hand&&!ui.clean()&&!ui.busyNow?.()?id:null)
 },
 playDeal(options){
   if(!inside||mode!=='room'||focus!==hall||!furniture||!grand.ready)return false
   force=true;prev=0
   return deal.begin(options)
 },
 deal,
 dealFrame(t){
   if(sample)throw Error('Pending frame')
   return new Promise(resolve=>{sample=resolve;deal.seek(t);redraw()})
 },
 primeRooms(ids){
   if(gfx.compactGPU||gfx.software||!gfx.primeRoom)return
   const selected=ids.map(id=>rooms[id]).filter(Boolean)
   // The geometry worker bounds unclaimed previews to two. Keep the full
   // Hall first here, since its tiled materials arrive independently.
   const next=selected.filter(d=>!d.ready&&!d.pending).sort((a,b)=>Number(b===grand)-Number(a===grand)).slice(0,2)
   for(const d of all)if(!next.includes(d))d.dropPrefetch?.()
   for(const d of next)d.prefetch?.()
   if(overviewMode('event'))return
   return Promise.all(selected.map(d=>gfx.primeRoom(d)))
 },lightLevels,tableLayout,setNameCards,prepareSeats,canResizeSeats,
 setMeter(value){meter?.set(value);redraw()},
 shot,layers(changes){
   seeSections=!changes.town||changes.cutaway
   sections?.highlight(null)
   urban?.userData.layers?.(changes);force=true;redraw()
 },refreshPath:redraw,
 cancelHand,interrupt,walkKey:tools.key,walkExit:tools.exit,releaseMouse:eyeInput.escape,padMotion,padReady:()=>!hand&&!travel&&!anim&&!!bounds.length,
 fit(){if(!inside)home();else{lens.stop();lens.reset();redraw()}},
 audio,
 breeze(on){breeze=on;redraw()},
 async cast(on){const ok=await staff.enable(on,ui.reduced());force=true;redraw();return ok},
 castControl(action,value){staff.command(action,value);force=true;redraw()},
 watchCast:staff.watch,castStatus:staff.status,
 optics(settings){cam.userData.cine=settings;redraw()},
 anchor(index){return mode==='room'&&fixtures[focus]?.[index]?lampAnchor(rooms[focus],index,cam,w,h):null},
 showOverhead(id,show){const d=rooms[id];if(!d)return;d.showPendants=show;force=true;redraw()},
 enterHall,software:gfx.software,arrange,inspect,home,size,zoom,keys,select,mutate,visit,still4K,groupsChanged,tracePose,
 light(value){dusk=value;force=true;redraw()},
 turn(){if(swoop){swoop.aimX+=PI;redraw();return}cancelHand();dolly=turn=null;if(mode==='city')ui.shot?.('');stopOrbit();if(travel)travel.manual=true;userAngle=true;to.yaw+=PI;redraw()},
 pause(){prev=0;paused=!paused;ui.assembling(anim,paused);redraw()},
 replay(){
 if(mode==='city')return
 if(swoop){home();return}
 cancelHand();ink.cancel();ui.stopEffects?.()
 replaying=true
 if(ui.presenting?.())timing(true)
 stopOrbit()
 clearSelection();prev=0;paused=false;force=true
 for(const [i,d] of enabled.entries()){
 d.wait=.21*i;d.t=0;d.duration=2.82
 }
 redraw()
 },
 still(){deal.exit();interrupt();replaying=false;for(const d of present){d.t=d.goal;d.wait=0;stepCloth(d,0,true)}paused=false;force=true;redraw()},
 pick(i){if(grand.ready&&focus===hall&&mode==='room'&&furniture)select(i)},
 refresh(){panel=ui.panelWidth();redraw()}
 }
}
