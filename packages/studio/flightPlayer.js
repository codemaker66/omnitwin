// The projector clocks its own frames even while WebGL is busy. Keep
// audio, user activation, visibility and the accessible controls here.
export function playFlight(host,automatic,complete){
 const abort=new AbortController(),{signal}=abort
 const layer=document.createElement('div')
 layer.className='flight-screen'
 const canvas=document.createElement('canvas')
 canvas.setAttribute('aria-hidden','true')
 layer.append(canvas);host.prepend(layer)
 // Leave the centre of the negative clear. The copper lantern, drum
 // and paired columns form a small line engraving in the dark sky.
 const dedication=document.createElement('div')
 dedication.className='flight-title'
 dedication.setAttribute('aria-hidden','true')
 dedication.innerHTML=`<svg viewBox="0 0 150 55" aria-hidden="true">
   <path d="M2 51h32m82 0h32M45 54h60M50 50h50M54 47h42M54 46l21-8 21 8H54m6-3v-8h30v8M57 33h36m-34-2h32M62 30q0-10 10-14m16 14q0-10-10-14M68 30q0-10 6-14m8 14q0-10-6-14m-1 14V16m-5-1h10m-8-2q0-5 3-6 3 1 3 6m-3-7V1M64 36v5m4-5v4m14-4v4m4-4v5M42 51V40h10v10m46 0V40h10v11m-69-12h16m40 0h16M46 43v4m3-4v4m52-4v4m3-4v4"/>
   </svg><strong>Trades Hall</strong><span>Glasgow</span>`
 layer.append(dedication)
 const pause=host.querySelector('[data-hold]'),sound=host.querySelector('[data-sound]')
 const wide=Math.max(innerWidth,innerHeight)*devicePixelRatio>2000&&navigator.hardwareConcurrency>=6&&!navigator.connection?.saveData
 const path='./stills/flight-'+(wide?'uhd':'hd')
 const button=(node,label,id)=>{
  node.setAttribute('aria-label',label)
  node.title=label
  node.querySelector('path').setAttribute('d',id)
 }
 let context,gain,score,source,worker,video,timeout
 let stopped=false,paused=false,primed=false,playing=false,native=false
 let start=null,muted=automatic
 const meter={backend:'preparing',frames:0,holds:0,maxGap:0,over25ms:0,elapsed:0}
 // Schedule one compositor animation while the lens is warming. Avoid
 // touching the dialog's class list while video textures are in flight.
 const bar=host.querySelector('.arrival-band')
 let fade
 function wake(event){
   if(stopped){fade?.cancel();bar.style.pointerEvents='';return}
   if(!playing||!bar.animate)return
   if(!fade){
     // Starting at full opacity then crossing into translucency mid-shot
     // can stall Chrome while it reconfigures the full-size video surface.
     fade=bar.animate([
       {opacity:.999,offset:0},
       {opacity:.998,offset:.86,easing:'ease'},
       {opacity:0}
     ],{duration:3100,fill:'forwards'})
     fade.onfinish=()=>{
       if(!stopped&&fade.playState==='finished')bar.style.pointerEvents='none'
     }
   }
   if(event?.type==='pointermove'&&fade.playState==='running'&&fade.currentTime<120)return
   bar.style.pointerEvents=''
   fade.currentTime=0
   const keyboard=event?.type==='focusin'||event?.type==='keydown'
   if(paused||bar.querySelector('button:hover')||keyboard&&bar.contains(document.activeElement))fade.pause()
   else fade.play()
 }
 const report=()=>{host.dataset.flight=JSON.stringify({...meter,elapsed:Math.round(meter.elapsed)})}
 const listen=(node,key,fn)=>node.addEventListener(key,fn,{signal})
 function silence(){
  if(source){source.stop();source.disconnect();source=null}
 }
 function music(){
  silence()
  if(!score||!context||context.state!=='running'||paused||document.hidden||stopped||native||start===null)return
  const at=Math.max(0,(performance.now()-start)*.001)
  if(at>=score.duration)return
  source=context.createBufferSource()
  source.buffer=score;source.connect(gain);source.start(0,at)
 }
 function volume(){
  if(video)video.muted=muted
  if(gain)gain.gain.setTargetAtTime(muted?0:1,context.currentTime,.014)
  button(sound,muted?'Turn sound on':'Mute sound',muted?'M3 8h4l5-4v16l-5-4H3zM16 9l6 6M22 9l-6 6':'M3 8h4l5-4v16l-5-4H3zM16 8q4 4 0 8M19 5q7 7 0 14')
 }
 async function audio(){
  if(!window.AudioContext)return
  try{
   context=new AudioContext({latencyHint:'interactive'})
   gain=context.createGain()
   gain.connect(context.destination)
   if(!muted)context.resume().catch(()=>{})
   volume()
   const res=await fetch('./stills/flight-score.mp4',{signal})
   if(!res.ok)throw Error('Sound unavailable')
   score=await context.decodeAudioData(await res.arrayBuffer())
   if(stopped||native)return
   if(context.state!=='running')muted=true
   volume();music()
  }catch{if(!stopped&&!native)sound.hidden=true}
 }
 function dispose(fade=false){
  if(stopped)return
  stopped=true;wake()
  dedication.remove()
  clearTimeout(timeout)
  abort.abort();worker?.postMessage({type:'close'});silence()
  context?.close().catch(()=>{})
  pause.hidden=sound.hidden=true
  if(video){
    video.pause()
    const quality=video.getVideoPlaybackQuality?.()
    if(quality){meter.dropped=quality.droppedVideoFrames;meter.total=quality.totalVideoFrames}
  }
  meter.elapsed=Math.round(meter.elapsed)
  report()
  const release=()=>{
   if(video){video.removeAttribute('src');video.load()}
   worker?.terminate()
   layer.remove()
  }
  if(fade){
    layer.classList.add('dissolve')
    setTimeout(release,810)
  }else release()
 }
 function finish(){
  if(!stopped)complete()
 }
 function ready(){
  if(stopped||!primed||playing)return
  clearTimeout(timeout)
  host.classList.add('showing-flight')
  pause.hidden=false
  host.querySelector('.arrival-preparing')?.setAttribute('hidden','')
  playing=true;wake()
  dedication.classList.add('on')
  if(document.hidden||paused)dedication.style.animationPlayState='paused'
  resume()
 }
 function arm(){
  clearTimeout(timeout)
  if(paused||document.hidden||stopped)return
  if(!primed)timeout=setTimeout(native?finish:fallback,8500)
  else if(!native)timeout=setTimeout(fallback,6500)
  else if(video.readyState<3)timeout=setTimeout(finish,10000)
 }
 function resume(){
  if(paused||document.hidden||stopped)return
  arm()
  if(!playing)return
  dedication.style.animationPlayState='running'
  if(video){
   video.play().catch(()=>{
    if(stopped||paused||document.hidden)return
    muted=true;volume()
    video.play().catch(finish)
   })
  }else worker?.postMessage({type:'play'})
 }
 function freeze(){
  clearTimeout(timeout)
  if(!playing||stopped)return
  dedication.style.animationPlayState='paused'
  if(video){video.pause();return}
  worker?.postMessage({type:'pause'})
  silence()
  start=null
 }
 function hold(){
  paused=!paused;wake()
  if(paused)freeze()
  else resume()
  button(pause,paused?'Play':'Pause',paused?'M6 4l13 8-13 8z':'M8 5v14M16 5v14')
 }
 listen(host,'pointermove',wake)
 listen(bar,'pointerleave',wake)
 // A touch tap can synthesise a fresh click after the pointerdown
 // target has changed. Consume only that reveal gesture. Keyboard
 // activation and a subsequent deliberate press remain immediate.
 let revealing=false
 listen(host,'pointerdown',e=>{
   revealing=bar.style.pointerEvents==='none'
   wake(e)
 })
 host.addEventListener('click',e=>{
   if(revealing&&e.detail>0){e.preventDefault();e.stopImmediatePropagation()}
   revealing=false
 },{capture:true,signal})
 listen(host,'focusin',wake)
 listen(host,'keydown',wake)
 listen(pause,'click',hold)
 listen(sound,'click',async()=>{
  muted=!muted
  if(!video&&!muted&&context){
   try{await context.resume();if(!source)music()}catch{muted=true}
  }
  volume()
 })
 listen(document,'visibilitychange',()=>document.hidden?freeze():resume())
 listen(host,'keydown',e=>{
   if(e.code==='KeyP'&&!e.repeat&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&playing){e.preventDefault();hold()}
 })
 function fallback(){
  if(stopped||native)return
  native=true;primed=playing=false;silence()
  const delivered=meter.frames
  if(delivered>0)dedication.remove()
  worker?.terminate()
  worker=null
  pause.hidden=true
  arm()
  video=document.createElement('video')
  video.playsInline=true;video.preload='auto';video.disablePictureInPicture=true
  meter.backend='video';report()
  sound.hidden=false;volume()
  listen(video,'loadedmetadata',()=>{if(delivered)video.currentTime=delivered/60})
  listen(video,'canplay',()=>{
   if(primed||video.seeking)return
   clearTimeout(timeout)
   canvas.replaceWith(video)
   layer.classList.add('lit')
   primed=true;ready()
  })
  listen(video,'ended',finish)
  listen(video,'error',finish)
  listen(video,'waiting',arm)
  listen(video,'playing',()=>clearTimeout(timeout))
  video.src='./stills/flight-hd.mp4'
 }
 function init(){
  volume()
  if(!window.VideoDecoder||!window.AudioContext||navigator.hardwareConcurrency<4||
     !window.Worker||!canvas.transferControlToOffscreen)return fallback()
  try{
    worker=new Worker(new URL('./flightProjection.js',import.meta.url),{type:'module'})
    worker.onerror=e=>{e.preventDefault();fallback()}
    worker.onmessage=({data})=>{
      if(stopped||native)return
      Object.assign(meter,data.meter)
      if(meter.firstFrame)meter.firstFrame=Math.round(meter.firstFrame-performance.timeOrigin)
      switch(data.type){
        case 'primed':
          layer.classList.add('lit')
          primed=true;report();ready();break
        case 'sync':
          start=data.origin===null?null:data.origin-performance.timeOrigin
          music();break
        case 'progress':arm();report();break
        case 'done':finish();break
        case 'fallback':fallback();break
      }
    }
    const surface=canvas.transferControlToOffscreen()
    worker.postMessage({type:'init',canvas:surface,path,automatic},[surface])
    audio()
  }catch{fallback()}
 }
 arm()
 init()
 return {dispose}
}

