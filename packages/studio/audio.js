import {windowsFor} from './dressings.js'

// Acoustic sketch only. Geometric delays use the room in metres. Neither
// absorption nor impulse responses were measured on site. All sources are
// synthesised locally, with no microphone, fetch, samples or autoplay.
const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(x,b))
const seed=n=>()=>((n=Math.imul(n,1664525)+1013904223>>>0)/2147483648-1)
const tau=2*Math.PI
const finish=id=>id==='stairs'||id==='foyer'?'stone':id==='north'||id==='south'?'carpet':'wood'

function impulse(ctx,d){
 const material=finish(d.id),{w,l,h}=d
 const absorption=material==='stone'?.125:material==='wood'?.194:.28
 const area=2*(w*l+w*h+l*h)
 const rt=clamp(.161*w*l*h/(absorption*area),.42,2.1)
 const rate=ctx.sampleRate,rand=seed(Math.round(w*l*145))
 const b=ctx.createBuffer(2,Math.ceil((rt+.045)*rate),rate)
 // Approximate image-source delays followed by a high-frequency-damped
 // diffuse tail. Each channel has its own scattering, but shared dimensions.
 for(let k=0;k<2;k++){
   const a=b.getChannelData(k)
   const onset=.013+Math.min(w,l,h)*.003
   let bass=0,e=0
   for(let i=Math.floor(onset*rate);i<a.length;i++){
     const t=i/rate-onset,n=rand()
     bass+=.24*(n-bass)
     a[i]=(bass+n*.41*Math.exp(-7*t/rt))*Math.exp(-6.908*t/rt)*Math.min(1,t*90)
   }
   for(const [j,dist] of [h,l,w,w+h,l+h,w+l].entries()){
     const i=Math.round(rate*(dist*.002915+.0015*(1+rand())))
     if(i<a.length)a[i]+=(j%2?-1:1)*4/(1+j*.42)
   }
   for(const v of a)e+=v*v
   const scale=.83/Math.sqrt(e||1)
   for(let i=0;i<a.length;i++)a[i]*=scale
 }
 return b
}

function texture(ctx,wet){
 const sr=ctx.sampleRate,rand=seed(wet?98261:82115)
 const b=ctx.createBuffer(1,Math.ceil(sr*(wet?7.83:13.57)),sr)
 const data=b.getChannelData(0)
 let a=0,c=0,grain=0,hit=0,phase=0,note=0
 for(let i=0;i<data.length;i++){
   const n=rand(),t=i/sr
   a+=.09*(n-a);c+=.018*(a-c)
   if(wet){
     // Separate diffuse rain at the glass and irregular, resonant drops.
     if(rand()>1-59/sr){hit=.46+.31*rand();note=tau*(1250+790*rand())/sr;phase=0}
     phase+=note;hit*=.998
     grain=.14*n+.8*a+hit*.42*Math.sin(phase)
   }else grain=c*2+.2*a
   data[i]=grain*(.76+.16*Math.sin(1.36*t)+.07*Math.sin(4*t))
 }
 // Crossfade a short overlap with complementary energy, then loop the
 // interior. A full fade to silence would be audible on every repeat.
 const samples=Math.round(sr*.32),last=data.length-samples
 for(let i=0;i<samples;i++){
   const phase=i*Math.PI/(2*samples)
   data[i]=data[i]*Math.sin(phase)+data[last+i]*Math.cos(phase)
 }
 return b
}

function step(ctx,surface,index){
 const sr=ctx.sampleRate,rand=seed(772+index),b=ctx.createBuffer(1,Math.ceil(.34*sr),sr)
 const [base,ring,bite]=surface==='carpet'?[92,34,.11]:surface==='stone'?[211,19,.94]:[121,24,.51]
 const a=b.getChannelData(0),pitch=tau*base*(1+rand()*.12)
 let noise=0
 for(let i=0;i<a.length;i++){
   const t=i/sr,x=rand(),toe=Math.max(0,t-.084-index*.003)
   noise+=.15*(x-noise)
   a[i]=Math.min(1,t*420)*Math.exp(-ring*t)*(.52*Math.sin(t*pitch)+bite*(noise+x*.4*Math.exp(-57*t)))+
     Math.min(1,toe*350)*Math.exp(-29*toe)*(.22*Math.sin(toe*pitch*1.93)+noise*.43)
 }
 return b
}

// Source and listener may be separated by the re-entrant corners of an
// irregular survey footprint. Ignore the last section in the window reveal.
function obstructed(d,x,z,tx,tz){
 const path=d.path
 if(!path?.length)return false
 const dx=tx-x,dz=tz-z,len=Math.hypot(dx,dz)
 const end=1-.56/Math.max(.56,len)
 for(let i=0,j=path.length-1;i<path.length;j=i++){
   const [a,b]=path[j],sx=path[i][0]-a,sz=path[i][1]-b
   const det=dx*sz-dz*sx
   if(Math.abs(det)<1e-7)continue
   const t=((a-x)*sz-(b-z)*sx)/det,u=((a-x)*dz-(b-z)*dx)/det
   if(t>.001&&t<end&&u>=0&&u<1)return true
 }
 return false
}

// First-order Ambisonics, ACN / SN3D. Six independent early arrivals
// from wall, floor and ceiling directions feed a W,Y,Z,X field. Decode to a
// rotated pair of virtual cardioids. Direct sources retain HRTF localisation.
function earlyField(ctx,input,master,gain,target){
 const bus=Array.from({length:4},()=>gain(1))
 const reflections=[]
 for(let j=0;j<6;j++){
   const lag=ctx.createDelay(.36)
   input.connect(lag)
   const soften=ctx.createBiquadFilter()
   soften.type='lowpass';soften.frequency.value=[2800,2450,2500,2250,1300,3100][j]
   lag.connect(soften)
   const level=gain(0)
   soften.connect(level);level.connect(bus[0])
   level.connect(gain(j%2?-1:1,bus[1+(j>>1)]))
   reflections.push({lag,level})
 }
 const ears=ctx.createChannelMerger(2)
 const matrix=[-1,1].map((side,k)=>{
    const mic=gain(.5)
    mic.connect(ears,0,k)
    bus[0].connect(mic)
    return bus.slice(1).map(b=>{const g=gain(0,mic);b.connect(g);return g.gain})
 })
 ears.connect(master)
 const angle=50*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle)
 let active=null
 return (d,m,x,y,z,covered)=>{
   // Reset propagation times on a room change, keep them stable while
   // moving so a camera cut cannot pitch-bend the ambience.
   const span=[d.w,d.h,d.l],offset=[x-d.x,y-d.floor-d.h*.5,z-d.z]
   for(let j=0;j<6;j++){
     const axis=j>>1,k=j%2?1:-1
     const {lag,level}=reflections[j],size=span[axis]
     if(active!==d)lag.delayTime.value=clamp((size+.83+j*.213)/343,.004,.34)
     const dist=clamp(size*.5-k*offset[axis],.3,size)
     const scale=axis===1?.064:.103
     target(level.gain,scale*(1-.4*covered)/(1+.135*dist),.07)
   }
   active=d
   for(const [i,row] of matrix.entries()){
     const side=i?1:-1
     const axis=k=>-m[8+k]*c+side*m[k]*s
     target(row[0],-axis(0),.026)
     target(row[1],axis(1),.026)
     target(row[2],-axis(2),.026)
   }
 }
}

function engine(ctx,cam){
 const time=()=>ctx.currentTime
 const gain=(n,to)=>{const g=ctx.createGain();g.gain.value=n;if(to)g.connect(to);return g}
 const target=(p,n,lag=.055)=>p.setTargetAtTime(n,time(),lag)
 const master=gain(0)
 const limiter=ctx.createDynamicsCompressor()
 limiter.threshold.value=-12;limiter.knee.value=6;limiter.ratio.value=12
 limiter.attack.value=.004;limiter.release.value=.22
 master.connect(limiter);limiter.connect(ctx.destination)
 const dry=gain(.8,master),send=gain(1)
 const spatial=()=>{
   const pan=ctx.createPanner()
   pan.panningModel='HRTF';pan.distanceModel='inverse'
   pan.refDistance=3;pan.maxDistance=20;pan.rolloffFactor=.52
   pan.connect(dry);pan.connect(send)
   return pan
 }
 const source=(buffer,to,loop=false)=>{
   const s=ctx.createBufferSource()
   s.buffer=buffer;s.loop=loop;if(loop)s.loopEnd=buffer.duration-.32;s.connect(to);s.start()
   return s
 }
 const place=(pan,x,y,z)=>{
   target(pan.positionX,x);target(pan.positionY,y);target(pan.positionZ,z)
 }
 const outside=spatial(),instrument=spatial()
 const through=ctx.createBiquadFilter()
 through.type='lowpass';through.Q.value=-3
 const direct=gain(1,outside)
 through.connect(direct)
 const early=earlyField(ctx,through,master,gain,target)
 const rain=gain(0,through),street=gain(0,through),piano=gain(0,instrument)
 source(texture(ctx,true),rain,true)
 source(texture(ctx,false),street,true)
 const musicLow=ctx.createBiquadFilter()
 musicLow.type='lowpass';musicLow.frequency.value=3100;musicLow.connect(piano)
 const steps=new Map(),tails=new Map()
 const walk=[spatial(),spatial()]
 const feet=walk.map(p=>gain(.3,p))
 let room=null,wet=null,previous=null,travel=0,foot=0,volume=.55,music=false,dark=0
 let next=0,bar=0,car=0,mute=true
 const cleanup=new Set()
 const listener=ctx.listener
 function zone(d){
   room=d;previous=null;travel=0
   if(wet){
     const {node,out}=wet
     target(out.gain,0,.055)
     const done=setTimeout(()=>{
       send.disconnect(node);node.disconnect();out.disconnect()
       cleanup.delete(done)
     },350)
     cleanup.add(done)
     wet=null
   }
   if(!d)return
   if(!tails.has(d.id))tails.set(d.id,impulse(ctx,d))
   const node=ctx.createConvolver(),out=gain(0,master)
   node.normalize=false;node.buffer=tails.get(d.id);node.connect(out);send.connect(node)
   wet={node,out}
   place(instrument,d.x-d.w*.39,d.floor+1.05,d.z+d.l*.12)
 }
 const rnd=seed(144)
 // A sparse, original felt-piano phrase. The headroom is shared with footsteps.
 function note(midi,start,weight){
   const hz=440*Math.pow(2,(midi-69)/12)
   const envelope=gain(0,musicLow)
   const amp=.145*weight*(1+.067*rnd())
   envelope.gain.setValueAtTime(0,start)
   envelope.gain.linearRampToValueAtTime(amp,start+.014)
   envelope.gain.setTargetAtTime(amp*.34,start+.014,.095)
   envelope.gain.setTargetAtTime(.00002,start+.24,.65)
   for(const [ratio,power] of [[1,.7],[1.0016,.29],[2.002,.31],[3.004,.12],[4.01,.038]]){
     const osc=ctx.createOscillator()
     const partial=gain(power,envelope)
     if(ratio>1.1)partial.gain.setTargetAtTime(0,start+.03,.47/ratio)
     osc.frequency.value=hz*ratio
     osc.connect(partial);osc.start(start);osc.stop(start+4.1)
   }
 }
 function schedule(){
   if(mute||!room||ctx.state!=='running')return
   const now=time()
   if(music&&next<now+.15){
     const line=[[38,57,64,66],[35,54,62,69],[31,50,59,66],[33,52,59,64],[35,57,62,66],[38,54,61,64],[31,50,57,62],[33,52,57,61]][bar++%8]
     const start=Math.max(now+.03,next),beat=.82+.125*dark
     note(line[0],start,.68);note(line[1],start+.043,.42)
     note(line[2],start+beat*.98,.53)
     if(bar%4)note(line[3],start+beat*(bar%2?2:2.48),.51)
     next=start+beat*4
   }
   if(!car)car=now+3
   if(now>=car){
     // A distant vehicle beyond the window. Shift its pitch with the
     // radial velocity instead of relying on the deprecated listener API.
     const osc=ctx.createOscillator(),g=gain(0,through)
     for(let i=0;i<=24;i++){
       const t=i*.25,dx=10*(t-3),r=Math.hypot(dx,12)
       const velocity=dx/r*10
       osc.frequency.linearRampToValueAtTime(131*343/(343+velocity),now+t)
       g.gain.linearRampToValueAtTime(.016*(1-.55*dark)*(12/r)**2*Math.sin(Math.PI*i/24),now+t)
     }
     osc.connect(g);osc.start();osc.stop(now+6);car=now+26+11*rnd()
   }
 }
 const timer=setInterval(schedule,120)
 function levels(){
   target(master.gain,mute||!room?0:volume*.82,.038)
   target(piano.gain,music?.86:0,.11)
 }
 function update(d,inside,weather,dt){
   if(room!==d){zone(d);levels()}
   if(!d)return
   const p=cam.position,m=cam.matrixWorld.elements
   const x=inside?p.x:d.x,y=inside?p.y:d.floor+1.53,z=inside?p.z:d.z
   place(listener,x,y,z)
   for(const [j,l] of ['X','Y','Z'].entries()){
     target(listener['forward'+l],-m[8+j],.032)
     target(listener['up'+l],m[4+j],.032)
   }
   const bays=windowsFor(d.id)
   let transmission=0,wx=0,wz=0,span=0,hidden=0,total=0
   for(const [i,bay] of bays.entries()){
     const open=d.openings?.value?.[i]??bay.initial
     const raw=(.19+.81*open)/Math.max(1,Math.hypot(bay.x-x,bay.z-z))
     const blocked=obstructed(d,x,z,bay.x,bay.z)
     const weight=raw*(blocked?.28:1)
     total+=raw
     if(blocked)hidden+=raw
     span+=weight;wx+=weight*bay.x;wz+=weight*bay.z
     transmission+=open
   }
   const open=span?transmission/bays.length:.16
   place(outside,span?wx/span:d.x,d.floor+1.85,span?wz/span:d.z-d.l*.45)
   const [,fall,snow]=weather?.climate??[0,0,0]
   dark=weather?.night??0
   const covered=total?hidden/total:.55
   target(through.frequency,(580+2250*open)*(1-.61*covered))
   target(direct.gain,1-.64*covered)
   early(d,m,x,y,z,covered)
   target(rain.gain,fall*(.245+.34*open))
   target(street.gain,(.165+.21*open)*(1-.41*dark)*(1-snow*.52))
   target(wet.out.gain,.31+.105*open+(finish(d.id)==='stone'?.1:0))
   if(previous&&inside&&!mute&&dt>0&&dt<.15){
     const dist=Math.hypot(x-previous.x,z-previous.z)
     // A station cut or camera rotation must never create a step.
     if(dist>2.7*dt)travel=0
     else travel+=dist
     if(travel>.64){
       travel-=.64
       const side=foot%2,offset=side?.116:-.116,kind=finish(d.id)
       const key=kind+(foot%4)
       if(!steps.has(key))steps.set(key,step(ctx,kind,foot%4))
       place(walk[side],x+m[0]*offset-m[8]*.23,d.floor+.035,z+m[2]*offset-m[10]*.23)
       source(steps.get(key),feet[side])
       foot++
     }
   }
   previous=inside?{x,z}:null
 }
 return {
   update,
   mix(v,tunes){volume=v;music=tunes;levels()},
   mute(silent){mute=silent;previous=null;travel=0;levels()},
   dispose(){clearInterval(timer);for(const t of cleanup)clearTimeout(t)}
 }
}

export function soundstage(rooms,cam){
 let ctx=null,live=null,on=false,v=.55,music=false,scene=null,generation=0,timer
 const muted=()=>globalThis.document?.hidden??false
 function close(c=ctx,g=live){
   if(!c)return
   if(c===ctx){ctx=null;live=null}
   g?.dispose()
   c.close().catch(()=>{})
 }
 function render(dt=0){
   if(!live||!on||!scene)return
   const {d,inside,weather}=scene
   live.update(d,inside,weather,dt)
 }
 async function enable(value){
   const token=++generation
   clearTimeout(timer)
   if(!value){
     on=false
     if(ctx){
       live?.mute(true)
       timer=setTimeout(()=>close(),210)
     }
     return false
   }
   try{
     const Audio=globalThis.AudioContext??globalThis.webkitAudioContext
     if(!Audio)return false
     const c=ctx??=new Audio({latencyHint:'interactive'})
     await c.resume()
     if(token!==generation)return on
     live??=engine(c,cam)
     live.mix(v,music);on=true;render()
     live.mute(muted())
     if(muted())await c.suspend()
     return on
   }catch{
     if(generation===token){on=false;close()}
     return on
   }
 }
 globalThis.document?.addEventListener('visibilitychange',()=>{
   if(!ctx||!live||!on)return
   live.mute(muted())
   if(muted())ctx.suspend().catch(()=>{})
   else ctx.resume().catch(()=>{})
 })
 globalThis.addEventListener?.('pagehide',()=>{on=false;generation++;close()})
 return {
   enable,
   get enabled(){return on},
   mix(volume,song){
     if(Number.isFinite(volume))v=clamp(volume)
     music=!!song;live?.mix(v,music)
   },
   update(id,inside,weather,dt){
     const d=id&&Object.hasOwn(rooms,id)?rooms[id]:null
     scene={d,inside,weather}
     if(!live||!on||muted())return
     try{render(dt)}catch{on=false;close()}
   }
 }
}
