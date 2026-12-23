import {openFrames} from './flightDecoder.js'

// The worker owns the canvas and every VideoFrame until the shot ends.
// Its animation clock can advance while the main thread stages the venue.
const stream=new AbortController()
const meter={backend:'preparing',frames:0,holds:0,maxGap:0,over25ms:0,elapsed:0}
const frameTime=()=>meter.frames*1000/60
let queue,brush,token,active=false,initialised=false
let windowStart,slow=0,leader,leadTime=1280
let start=null,position=0,lastTick=0,starved=false
let previousRefresh,refresh=1000/60

function send(type,origin=null){
  self.postMessage({type,origin,frames:meter.frames,meter:{...meter,elapsed:Math.round(meter.elapsed)}})
}
function stop(type){
  if(stream.signal.aborted)return
  active=false
  if(token!==undefined)self.cancelAnimationFrame(token)
  stream.abort()
  queue?.close()
  if(type)send(type)
}
function pause(){
  if(!active)return
  active=false
  self.cancelAnimationFrame(token)
  if(start!==null)position=Math.min(frameTime(),Math.max(0,performance.now()-start))
  start=null
  if(!meter.frames&&leader!==undefined){
    leadTime=Math.max(0,leader-performance.now())
    leader=undefined
  }
  slow=0;windowStart=undefined
  previousRefresh=undefined
  send('sync')
}
function schedule(){
  if(!active)return
  try{token=self.requestAnimationFrame(tick)}catch{stop('fallback')}
}
function tick(now){
  if(!active)return
  if(queue.error)return stop('fallback')
  // Measure display cadence throughout the lead, including ticks on which
  // no new picture is due. Ignore suspended/blocked intervals and never
  // borrow more than half a 60 fps frame from the soundtrack.
  if(previousRefresh!==undefined){
    const interval=now-previousRefresh
    if(interval>=2&&interval<22)refresh+=(Math.min(1000/60,interval)-refresh)*.1
  }
  previousRefresh=now
  // Let the opening credit settle over the actual first frame. Give the
  // compositor a surface before starting either playback clock.
  if(!meter.frames){
    leader??=now+leadTime
    if(now<leader)return schedule()
    meter.firstFrame=Math.round(performance.timeOrigin+now)
  }
  if(start===null){
    start=now-position
    lastTick=now
    if(!starved)send('sync',performance.timeOrigin+start)
  }
  const offset=now-start-frameTime()
  // Present at the nearest refresh. An early tick by even one millisecond
  // used to hold the preceding picture for a full extra refresh.
  if(offset<-.5*refresh)return schedule()
  if(meter.frames===queue.length)return stop('done')
  const frame=queue.take()
  if(!frame){
    if(!starved){starved=true;meter.holds++;send('sync')}
    if(now-lastTick>1600)return stop('fallback')
    return schedule()
  }
  try{brush.drawImage(frame,0,0)}catch{return stop('fallback')}finally{frame.close()}
  if(meter.frames>0){
    const gap=now-lastTick
    meter.maxGap=Math.max(meter.maxGap,Math.round(gap))
    if(gap>25){
      meter.over25ms++
      if(!meter.late)meter.late=[]
      if(meter.late.length<48)meter.late.push([meter.frames,Math.round(gap),queue.buffered])
    }
    meter.elapsed+=gap
  }
  lastTick=now
  // A late picture moves the score's origin rather than dropping footage.
  // performance.timeOrigin makes the timestamp portable to the window.
  if(offset>45||starved){
    starved=false
    start=now-frameTime()
    send('sync',performance.timeOrigin+start)
  }
  // A single graphics initialisation hitch says little about steady
  // playback. Require consecutive slow windows before changing decoders.
  if(meter.frames%60===0){
    if(meter.frames>0)slow=now-windowStart>60*23?slow+1:0
    windowStart=now
  }
  meter.frames++
  if(slow>=2)return stop('fallback')
  if(meter.frames%60===0)send('progress')
  schedule()
}
async function init({canvas,path,automatic}){
  if(initialised)return
  // During automatic entry the renderer is still preparing the district.
  // Keep that first upload burst under the stationary UHD title only.
  if(automatic&&path==='./stills/flight-uhd')leadTime=2310
  initialised=true
  try{
    if(typeof self.requestAnimationFrame!=='function'||
       path!=='./stills/flight-uhd'&&path!=='./stills/flight-hd')return stop('fallback')
    queue=await openFrames(path+'.mp4',path+'.json',stream.signal)
    if(stream.signal.aborted){queue.close();return}
    const still=queue.peek()
    canvas.width=still.displayWidth
    canvas.height=still.displayHeight
    brush=canvas.getContext('2d',{alpha:false})
    canvas.addEventListener('contextlost',()=>stop('fallback'),{signal:stream.signal})
    brush.drawImage(still,0,0)
    meter.backend=canvas.width>2200?'worker-4k':'worker-hd'
    send('primed')
  }catch{stop('fallback')}
}
self.onmessage=({data})=>{
  if(stream.signal.aborted)return
  switch(data.type){
    case 'init':init(data);break
    case 'play':
      if(queue&&!active){active=true;schedule()}
      break
    case 'pause':pause();break
    case 'close':stop();break
  }
}
