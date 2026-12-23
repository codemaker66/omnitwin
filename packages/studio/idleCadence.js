// The visual-only clock runs on RAF timestamps, just like the lens and cloth.
// Wake a little early, then wait for the nearest eligible presentation frame.
// The absolute deadline absorbs timer jitter and fractional refresh periods.
export function idleCadence(render){
 let timer=null,frame=null,deadline=0,period=0
 function cancel(){
   if(timer!==null)clearTimeout(timer)
   if(frame!==null)cancelAnimationFrame(frame)
   frame=timer=null
   period=deadline=0
 }
 function tick(now){
   frame=null
   if(now+.55<deadline){frame=requestAnimationFrame(tick);return}
   render(now)
 }
 function queue(now,hz){
   if(timer!==null||frame!==null)cancel()
   const step=1000/hz
   // After a suspended tab or missed frame do not catch up by issuing
   // a burst of stale frames. The scene advances by real elapsed time.
   if(period!==step||Math.abs(now-deadline)>=step)deadline=now
   period=step;deadline+=step
   timer=setTimeout(()=>{
     timer=null
     frame=requestAnimationFrame(tick)
   },Math.max(0,deadline-performance.now()-12))
 }
 return {queue,cancel}
}
