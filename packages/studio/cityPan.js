// A secondary drag steers the City camera. Keep one fixed point of
// reference, including when the gesture starts over the moving Hall pin.
// No ray picks, per-event layout reads, orbit momentum or click threshold.
export function cityPan(press,state,to,onMove){
 const x0=press.clientX,y0=press.clientY,startX=state.dx,startY=state.dy
 let x=startX,y=startY,started=false,lastTime
 function move(e){
   const nextX=startX-(e.clientX-x0),nextY=startY-(e.clientY-y0)
   if(nextX===x&&nextY===y)return false
   if(!started){started=true;onMove()}
   x=nextX;y=nextY
   return true
 }
 function apply(px,py){
   // Keep the solver at the displayed pose so a cancellation, re-grab
   // or wheel gesture cannot pick up unconsumed drag distance.
   state.dx=to.dx=px
   state.dy=to.dy=py
 }
 function frame(now,exact){
   const dt=lastTime===undefined?16:Math.max(0,now-lastTime)
   lastTime=now
   const dx=x-state.dx,dy=y-state.dy,distance=Math.hypot(dx,dy)
   // Soften uneven event batches at most two CSS pixels behind the
   // pointer. Single pixel adjustments and reversals stay precise.
   const tail=exact||distance<=1?0:Math.min(2,distance*Math.exp(-dt/12))
   if(tail<.08){apply(x,y);return false}
   const remaining=tail/distance
   apply(x-dx*remaining,y-dy*remaining)
   return true
 }
 function finish(e){
   if(!started)return
   move(e)
   apply(x,y)
 }
 return {move,frame,finish}
}
