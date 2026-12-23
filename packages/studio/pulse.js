import {gpuClock} from './gpuClock.js'

const target=1000/60
export function governor(budget,apply,intercept=()=>false){
 // A single compile hitch must not lower quality. A sequence of very
 // slow frames needs quicker relief than the usual trend window, though.
 let frames=0,miss=0,fast=0,cooldown=0,origin='',severe=0
 let stable=0,probeDelay=0
 function clear(){frames=miss=fast=severe=0}
 function reset(){clear();cooldown=stable=probeDelay=0;origin=''}
 function feed(ms,source,room){
   if(!Number.isFinite(ms)||ms<=0)return
   const gpu=source==='gpu'
   if(!gpu&&ms>250){clear();return}
   if(origin!==source){clear();origin=source;cooldown=stable=probeDelay=0}
   // A timerless 60 Hz display cannot report faster than 16.67 ms. After
   // sustained recovery, try one step instead of locking in a low tier.
   // A failed probe cannot be repeated during the next 10 s of motion.
   stable=!gpu&&ms<=18.5?stable+1:0
   if(probeDelay)probeDelay--
   const hold=gpu?14:60
   const cooling=cooldown>0
   if(cooling)cooldown--
   // Only consecutive misses can bypass the cooldown. Allow the new
   // render target to settle first, including delayed compositor frames.
   severe=ms>(gpu?target*1.5:29)&&cooldown<=hold-(gpu?4:8)?severe+1:0
   const urgent=severe>=(gpu?5:10)
   if(!urgent){
     if(cooling)return
     miss+=Number(ms>(gpu?target*.94:21.5))
     fast+=Number(ms<(gpu?target*.49:14.9))
     if(++frames<(gpu?12:48))return
   }
   const down=urgent||miss>=Math.ceil(frames*.33)
   const probe=stable>=192&&!probeDelay
   const up=!down&&miss===0&&(fast>=frames*.875||probe)
   clear()
   if(!down&&!up)return
   // A protected lens can shed its extra passes before losing pixels.
   if(intercept(down)){cooldown=hold;return}
   const {tiers,tier,width,height}=budget()
   const area=width*height,rounding=width+height
   let step=tier
   if(down){
     // The requested cap can exceed the viewport. Skip tiers that would
     // redraw at exactly the same size, including integer rounding noise.
     while(step>0&&tiers[step-1]+rounding>=area)step--
     if(step===0)return
     step--
   }else if(area+rounding<room)step++
   if(step!==tier&&tiers[step]){
     if(up&&probe){probeDelay=600;stable=0}
     apply(tiers[step])
     cooldown=hold
   }
 }
 return {feed,reset}
}

function record(a,x){if(Number.isFinite(x)&&x>=0){a.push(x);if(a.length>96)a.shift()}}
function sorted(a){return a.slice().sort((x,y)=>x-y)}
function timing(a,p=.5){return a.length?sorted(a)[Math.ceil(a.length*p)-1].toFixed(2):'—'}

export function frameMeter(gfx,canvas,open){
 const gl=gfx.gl,context=gl.getContext(),info=gl.info
 let protectedLens=false,strained=false,burst=0,continuous=false
 const adapt=governor(gfx.budget,gfx.setBudget,down=>{
   if(!protectedLens||strained){
     // A colour-only frame at the same resolution costs less than
     // changing every fine edge in the view. Drop depth shading first.
     if(!down||protectedLens||!gfx.motionOcclusion?.(false))return false
     epoch++;sequence=0;waiting=0;burst=16
     clearReadings()
     return true
   }
   if(down){
     // Ignore pending queries for the more expensive graph. Keep the
     // fallback stable during this shot to avoid alternating lens blur.
     strained=true;epoch++;sequence=0;waiting=0;burst=16
     clearReadings()
   }
   return true
 })
 const box=document.getElementById('monitor'),toggle=document.getElementById('showMeter')
 const clock=gpuClock(context,16)
 let sequence=0,deadline=0,enabled=false,stale=true,mode='',quiet=0,auto=true
 let pixels=0,sampleWidth=0,sampleHeight=0
 let start=0,split=false,measuring=false,epoch=0,base=0,waiting=0
 let frame=[],gpu=[],cpu=[],calls=[],tri=[],phases=new Map()
 const output=key=>box.querySelector('[data-read="'+key+'"]')
 const put=(key,value)=>{const node=output(key);if(node.textContent!==value)node.textContent=value}
 function show(){
   if(!enabled)return
   const {width,height}=protectedLens&&!strained?canvas:gfx.budget()
   const gpu50=timing(gpu)
   put('size',width+' × '+height)
   put('status',gpu.length?'GPU median · '+gpu50+' ms':clock?'Move the camera to sample':'GPU timer unavailable')
   put('tail',gpu.length?timing(gpu,.95)+' ms  p95':'p95 —')
   put('submit',timing(cpu)+' ms')
   put('interval',timing(frame,.95)+' ms')
   put('calls',calls.length?String(Math.round(+timing(calls))):'—')
   put('tri',tri.length?(+timing(tri)/1e6).toFixed(2)+' M':'—')
   put('memory',info.memory.textures+' textures · '+(info.programs?.length??0)+' programs')
   let peak=null
   for(const [name,samples] of phases){
     if(samples.length&&(!peak||+timing(samples)>peak.value))peak={name,value:+timing(samples)}
   }
   put('cost',peak?peak.name+' · '+peak.value.toFixed(2)+' ms':'')
   const trace=output('trace'),values=gpu.length?gpu:frame
   trace.setAttribute('d',values.map((v,i)=>'M'+(96-values.length+i)*2+' 30V'+(30-Math.min(30,v*18/target)).toFixed(1)).join(' '))
   trace.style.stroke=values.length&&+timing(values,.95)>target?'#ffc795':'#b8dcc4'
   deadline=performance.now()+260
 }
 function stop(){
   if(quiet)cancelAnimationFrame(quiet)
   stale=true
   quiet=0
   clock?.reset()
   adapt.reset()
   strained=false;burst=16;continuous=false
   epoch++;sequence=0;waiting=0
   clearReadings()
 }
 function clearReadings(){
   frame=[];gpu=[];cpu=[];calls=[];tri=[];phases=new Map()
   deadline=0
 }
 function set(on){
   enabled=!!on
   box.hidden=!enabled
   toggle.checked=enabled
   stop()
   if(enabled)show()
 }
 function receive(tag,ms){
   if(tag.epoch!==epoch||tag.limit!==gfx.budget().pixels)return
   if(tag.part){
     if(!enabled||!tag.draws)return
     if(!phases.has(tag.part))phases.set(tag.part,[])
     record(phases.get(tag.part),ms)
     return
   }
   waiting=0
   adapt.feed(ms,'gpu',canvas.width*canvas.height)
   if(tag.epoch!==epoch||tag.limit!==gfx.budget().pixels)return
   if(ms>target*.94&&(protectedLens&&!strained||gfx.budget().tier>0)&&burst===0)burst=6
   if(enabled)record(gpu,ms)
 }
 // Drain delayed HUD readings at rest without scheduling a scene redraw.
 function drain(n=0){
   quiet=0
   if(!enabled)return
   clock?.poll(receive)
   if(gfx.budget().pixels!==pixels)clearReadings()
   if(clock?.pending&&n<32)quiet=requestAnimationFrame(()=>drain(n+1))
   else show()
 }
 let descriptor=null
 function phase(label){
   if(!split)return
   if(descriptor){
     descriptor.draws=info.render.calls-base
     clock.end()
     descriptor=null
   }
   if(!label)return
   base=info.render.calls
   const tag={epoch,limit:pixels,part:label,draws:0}
   if(clock.begin(tag))descriptor=tag
 }
 function begin(dynamic,elapsed,key,protect=false){
   measuring=false
   if(protect!==protectedLens||key!==mode||elapsed>1||sampleWidth!==canvas.width||sampleHeight!==canvas.height){
     const changed=mode!==key||sampleWidth!==canvas.width||sampleHeight!==canvas.height
     stop();protectedLens=protect;mode=key;sampleWidth=canvas.width;sampleHeight=canvas.height
     if(changed&&gfx.motionOcclusion){
       gfx.motionOcclusion(true)
       const {tiers}=gfx.budget()
       gfx.setBudget(tiers[tiers.length-1])
     }
   }
   if(!dynamic){
     continuous=false
     if(enabled&&stale&&!quiet){stale=false;quiet=requestAnimationFrame(()=>drain())}
     return
   }
   stale=true
   if(quiet){cancelAnimationFrame(quiet);quiet=0}
   clock?.poll(receive)
   const interval=continuous&&elapsed>0&&elapsed<.25
   continuous=true
   if((!clock||++waiting>48)&&interval)adapt.feed(elapsed*1000,'interval',canvas.width*canvas.height)
   const limit=gfx.budget().pixels
   if(pixels!==limit){pixels=limit;burst=16;clearReadings()}
   sequence++
   split=!!clock&&enabled&&sequence%6===0
   // Sample every frame during startup, after a resize, and briefly on a
   // missed GPU budget. Healthy steady-state operation samples one in four.
   measuring=enabled||!!clock&&(burst>0||sequence%4===1)
   if(burst)burst--
   if(!measuring)return
   if(enabled){
     auto=info.autoReset;info.autoReset=false;info.reset()
     if(interval)record(frame,elapsed*1000)
     start=performance.now()
   }
   if(clock&&!split)clock.begin({epoch,limit:pixels})
   return split?phase:null
 }
 function end(){
   if(!measuring)return
   measuring=false
   if(split)phase(null)
   else clock?.end()
   if(!enabled)return
   info.autoReset=auto
   record(cpu,performance.now()-start)
   record(calls,info.render.calls)
   record(tri,info.render.triangles)
   if(performance.now()>=deadline)show()
 }
 canvas.addEventListener('webglcontextlost',stop)
 window.addEventListener('pagehide',stop)
 set(open)
 return {set,begin,end,get strained(){return strained}}
}
