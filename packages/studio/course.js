import {gpuClock} from './gpuClock.js'

// Opt-in diagnostic. Replays the same poses at a fixed motion target and
// yields immediately on user input. It never writes a layout or an event.
export function course(gl,canvas,notify){
 const context=gl.getContext(),clock=gpuClock(context,16)
 const info=gl.info,frames=[],warm=54,period=96,total=warm+2*period
 let index=-1,base=0,was=0,start=0,enabled=true,interrupted=false,reset=true,stamp=0,first=0
 const controller=new AbortController()
 for(const event of ['pointerdown','keydown','wheel','resize','pagehide'])window.addEventListener(event,()=>{interrupted=true},{capture:true,passive:true,signal:controller.signal})
 const receive=(n,ms)=>{if(frames[n])frames[n].gpu=ms}
 function end(){
   enabled=false
   controller.abort()
   if(index>=0)info.autoReset=reset
   clock?.reset()
 }
 const summary=a=>{
   const values=a.filter(Number.isFinite).sort((x,y)=>x-y)
   if(!values.length)return null
   const q=p=>+values[Math.max(0,Math.ceil(p*values.length)-1)].toFixed(3)
   return [q(.5),q(.95),q(1),values.length]
 }
 function finish(mode,n=0){
   clock?.poll(receive)
   if(clock?.pending&&n<90){requestAnimationFrame(()=>finish(mode,n+1));return}
   for(let j=0;j<2;j++){
      const sample=frames.slice(j*period,(j+1)*period)
      const stats=key=>summary(sample.map(v=>v[key]))
      const result={mode,pass:j+1,width:canvas.width,height:canvas.height,first:+first.toFixed(1),
         frame:stats('frame'),cpu:stats('cpu'),gpu:stats('gpu'),calls:stats('calls'),tri:stats('tri'),
         programs:info.programs?.length,textures:info.memory.textures,geometries:info.memory.geometries,
         discarded:clock?.discarded,driver:!!clock}
      console.info('Course '+JSON.stringify(result))
      if(j===1)notify('Motion test complete · '+(result.gpu?result.gpu[0]+' ms GPU':'GPU timer unavailable')+' · '+result.calls[0]+' median draws')
   }
   clock?.reset()
 }
 function before(state,now,mode){
   if(!enabled)return false
   if(interrupted||document.hidden){end();return false}
   if(index<0){
     base=state.yaw;reset=info.autoReset;info.autoReset=false
     first=performance.now()
   }
   index++
   if(index>=total){
      enabled=false;controller.abort();info.autoReset=reset
      state.yaw=base;requestAnimationFrame(()=>finish(mode))
      return false
   }
   clock?.poll(receive)
   const step=(index-warm)/period
   state.yaw=base+Math.sin(step*2*Math.PI)*(mode==='city'?.51:.75)
   const k=index-warm
   if(k>=0)frames[k]={frame:now-was}
   was=now;start=performance.now()
   return true
 }
 function submit(){
    info.reset()
    if(index>=warm)clock?.begin(index-warm)
    stamp=performance.now()
 }
 function done(){
    if(!index){console.info('Course first command '+(performance.now()-first).toFixed(1)+' ms')}
    const item=frames[index-warm]
    if(!item)return
    clock?.end()
    Object.assign(item,{cpu:performance.now()-start,submit:performance.now()-stamp,calls:info.render.calls,tri:info.render.triangles})
 }
 return {before,submit,done,get active(){return enabled}}
}
