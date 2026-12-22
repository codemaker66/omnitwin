import {hallLanding,landingReturns} from './craft/entry.js'
import {doorTimber} from './craft/doorTimber.js'
import {doorBrass} from './craft/doorBrass.js'

// Closed door backs on the reverse of the Hall shell. Align to the three
// openings in heritage.js. Reuse the joinery profiles and brass hardware.
// The exposed backs are inferred from the existing Hall-facing leaves.
export function reverseDoors(T,b,includePair=true){
  landingReturns(T,b)
  for(const [x,w,main] of [[-8.87,1.08,false],[.005,1.45,true],[8.82,1.10,false]]){
    if(main&&!includePair)continue
    const face=main?5.578:x<0?6.075:6.435
    const pos=(u,y,t)=>[u,y,face+t]
    const seam=main?x:x+.015
    const columns=main?[[x-.63,x-.113],[x+.114,x+.629]]:
      [[x-w/2+.085,seam-.116],[seam+.116,x+w/2-.085]]
    const opening={x,w,top:main?2.34:2.31,columns,seam,main}
    doorTimber(T,b,pos,opening)
    doorBrass(T,b,pos,opening)
  }
}

export async function attachFront(T,Cabinet,d){
  // Separate batches let the Staircase own the original carved surround
  // when its physical landing is present at the same height.
  const backs=new Cabinet(d),front=new Cabinet(d)
  reverseDoors(T,backs,false)
  // Keep the closeable pair separate from both fixed surrounds. Folded
  // leaves in the deep reveal are common to the two landing views.
  const pair=new Cabinet(d)
  pair.wall(0,1)
  for(const reverse of [false,true]){
    const pos=reverse?(u,y,t)=>[u,y,5.578+t]:(u,y,t)=>[10.5675-u,y,5.295-t]
    const x=reverse?.005:10.5625
    const columns=reverse?[[x-.63,x-.113],[x+.114,x+.629]]:[[9.932,10.45],[10.676,11.191]]
    const opening={x,w:1.45,top:2.34,columns,seam:x,main:true}
    doorTimber(T,pair,pos,opening)
    doorBrass(T,pair,pos,opening)
  }
  hallLanding(T,front,true)
  await backs.finish(d.form)
  const closed=d.form.children.length
  await pair.finish(d.form)
  d.closedEntrance=d.form.children.slice(closed)
  const first=d.form.children.length
  await front.finish(d.form)
  d.landingFace=d.form.children.slice(first)
  for(const mesh of d.landingFace)mesh.name='F.16 · Grand Hall entrance'
}

export function shareLanding(hall,stairs){
  if(!hall.landingFace)return
  const joined=hall.root.visible&&stairs.root.visible&&stairs.root.position.y===hall.root.position.y
  for(const mesh of hall.landingFace)mesh.visible=!joined
  for(const mesh of hall.closedEntrance??[])mesh.visible=!joined
}

// Only the dedicated entrance link starts on the outside in Room mode.
// Retire the shot as the lens departs. Reversing the wheel must never
// summon a facade over the tables, even at exactly the bookmarked pose.
export function entranceShot(T,state,w,h){
  const {zoom,yaw,pitch,dx,dy}=state
  let furthest=0
  return ()=>{
    const travel=Math.hypot(Math.log(state.zoom/zoom),state.yaw-yaw,state.pitch-pitch,
      (state.dx-dx)/w,(state.dy-dy)/h)
    furthest=Math.max(furthest,travel)
    return 1-T.MathUtils.smoothstep(furthest,0,.12)
  }
}

// Floor and building views can inspect the landing from any distance.
export function frontExposure(T,cam,hall,mode){
  if(mode==='room')return hall.entranceShot?.()??0
  if(cam.position.z<=6.443)return 0
  const foot=new T.Vector3(0,hall.root.position.y,6.443).project(cam)
  const head=new T.Vector3(0,hall.root.position.y+6.055,6.443).project(cam)
  const smooth=T.MathUtils.smoothstep
  // A zoom on a tabletop can fill the frame with a doorway behind it.
  // Bring up the outer face only for the low view across the landing.
  const landing=1-smooth(cam.matrixWorld.elements[9],Math.sin(.315),Math.sin(.365))
  return landing*smooth((head.y-foot.y)/Math.min(1,cam.aspect),1.03,1.32)*
    (1-smooth(Math.abs((foot.y+head.y)/2),.57,1.18))
}
