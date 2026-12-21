// Fixed survey stations. Reproject the source rays directly, with the vertical
// axis locked. A photographic observation never claims to contain moved tables.
import * as T from './vendor/three.module.js'
import {views} from './stations.js'
import {cameraDragSign} from './response.js'
views.foyer.reverse()
views.stairs.reverse()
const rad=Math.PI/180,cap=(x,a,b)=>Math.max(a,Math.min(b,x))
const $=id=>document.getElementById(id)
const requests=new Map()
globalThis.venviewerCapture=(id,url)=>{
 const job=requests.get(id)
 if(job&&typeof url==='string'&&/^data:image\/(webp|jpeg|png);base64,/.test(url))job(url)
}
function resolveSource(id,signal){
 return new Promise((resolve,reject)=>{
   if(!/^[a-z0-9-]+$/.test(id))return reject(Error('Bad station'))
   const tag=document.createElement('script')
   const abort=()=>finish(null)
   const timer=setTimeout(abort,45000)
   function finish(url){
     clearTimeout(timer);tag.remove()
     signal.removeEventListener('abort',abort)
     requests.delete(id)
     if(url)resolve(url);else reject(Error('Missing survey image'))
   }
   signal.addEventListener('abort',abort,{once:true})
   requests.set(id,finish)
   tag.onerror=abort;tag.onload=()=>{if(requests.get(id)===finish)abort()}
   tag.src='./survey/'+id+'.js'
   document.head.append(tag)
 })
}
function optics(){
 const gl=new T.WebGLRenderer({canvas:$('lens'),alpha:false,antialias:false,powerPreference:'high-performance'})
 const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,0,2)
 const verts=new T.BufferGeometry()
 verts.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3))
 const image={value:null},angles={value:new T.Vector4()},size={value:new T.Vector2()},axes={value:new T.Matrix3()}
 const material=new T.ShaderMaterial({uniforms:{image,angles,size,axes},depthTest:false,depthWrite:false,toneMapped:false,
 vertexShader:`varying vec2 plane;
 void main(){plane=position.xy;gl_Position=vec4(plane,0.,1.);}`,
 fragmentShader:`
 uniform highp sampler2D image;
 uniform vec4 angles;
 uniform vec2 size;
 uniform mat3 axes;
 varying vec2 plane;
 void main(){
   vec2 p=plane*size;
   // Rise/fall lens for two-point perspective at room height.
   float shift=clamp(angles.x,-.36,.36);
   p.y+=tan(shift);
   float s=sin(angles.x-shift),c=cos(angles.x-shift);
   vec3 r=axes*normalize(vec3(p.x,c*p.y+s,c-s*p.y));
   vec2 uv=vec2(atan(r.x,r.z)*.15915494309,.5-asin(clamp(r.y,-1.,1.))*.31830988618);
   vec2 dx=dFdx(uv),dy=dFdy(uv);
   dx.x-=floor(dx.x+.5);dy.x-=floor(dy.x+.5);
   vec3 base=textureGrad(image,uv,dx,dy).rgb;
   vec3 lower=textureLod(image,uv,1.4).rgb;
   vec3 high=clamp(base-lower,vec3(-.06),vec3(.06));
   vec3 colour=base+high*angles.w;
   gl_FragColor=vec4(colour,1.);
 }`})
 const surface=new T.Mesh(verts,material)
 surface.frustumCulled=false;scene.add(surface)
 let current
 async function prepare(shot,signal,full=false){
   const src=await resolveSource(shot.source??shot.id,signal)
   if(signal.aborted)return
   const natural=new Image()
   natural.src=src
   await natural.decode()
   if(signal.aborted)return
   if(natural.width!==2*natural.height)throw Error('Invalid survey frame')
   const limit=Math.min(natural.width,gl.capabilities.maxTextureSize,!full&&innerWidth<760?4096:8192)
   const scaled=natural.width>limit?await createImageBitmap(natural,{resizeWidth:limit,resizeHeight:limit/2,resizeQuality:'high'}):natural
   if(signal.aborted){scaled.close?.();return}
   release()
   current=new T.Texture(scaled)
   current.flipY=false
   current.wrapS=T.RepeatWrapping
   current.anisotropy=Math.min(4,gl.capabilities.getMaxAnisotropy())
   current.needsUpdate=true;image.value=current
 }
 function release(){
   if(current){current.dispose();current.image.close?.();current=null}
   image.value=null
 }
 function draw(w,h,lens,shot,position,still){
   if(!current)return
   const r=still?1:Math.min(2,Math.max(1,devicePixelRatio),Math.sqrt((w<=720?2500000:8294400)/(w*h)))
   const W=Math.round(w*r),H=Math.round(h*r)
   if(gl.domElement.width!==W||gl.domElement.height!==H)gl.setSize(W,H,false)
   const t=Math.tan(lens*.5*rad)
   size.value.set(t*w/h,t)
   angles.value.set(position.pitch*rad,shot.u+position.yaw*shot.sign/360,shot.sign,.22)
   const up=new T.Vector3(...(shot.normal??[0,1,0])).normalize()
   const lon=angles.value.y*Math.PI*2
   const forward=new T.Vector3(Math.sin(lon),0,Math.cos(lon)).projectOnPlane(up).normalize()
   // Longitude increases to the left in the world-aligned E57 frames.
   // Reverse the horizontal ray as well as yaw to keep the view unmirrored.
   const right=new T.Vector3().crossVectors(up,forward).normalize().multiplyScalar(shot.sign)
   axes.value.set(right.x,up.x,forward.x,right.y,up.y,forward.y,right.z,up.z,forward.z)
   gl.render(scene,camera)
 }
 return {prepare,draw,release,canRefine:()=>current?.image.width<Math.min(8192,gl.capabilities.maxTextureSize),small:()=>gl.setSize(1,1,false)}
}
export function surveyTour({data,busy,notice,reduced,exit,model}){
 const screen=$('lens'),selector=$('stationRoom'),groups=$('stationViews')
 const order=['foyer','stairs','reception','robert-adam','grand-hall','saloon','lady','deacon','north','south']
 for(const id of order){
   const option=document.createElement('option');option.value=id;option.textContent=data[id].name
   selector.add(option)
 }
 let lens,shot,work,active=false,ready=false,room,controller,raf=0,prev=0
 let current={yaw:0,pitch:0,zoom:1},goal={...current}
 const fingers=new Map()
 function specs(w,h,p){
   const aspect=w/h,margin=1+(shot.inclination||0)
   const span=shot.right-shot.left
   const lower=shot.down+margin,upper=shot.up-margin
   const pitch=cap(p.pitch,lower+1,upper-1)
   // Limit horizontal field using the widest (upper or lower) corner
   // on the tilted rectilinear camera. This also constrains ultra-wide
   // displays to rays which have actually been surveyed.
   let slope=Math.tan(.5*rad*Math.min(95,shot.vfov*Math.min(1.35,Math.sqrt(1.78/aspect)),(upper-lower)*.96))
   if(span<359.95){
     const far=Math.tan(rad*Math.min(85,span*.5-margin))
     const high=Math.min(52,Math.abs(shot.pitch)+8)*rad
     slope=Math.min(slope,far*Math.cos(high)/(aspect+far*Math.sin(high)))
   }
   const half=Math.atan(slope/cap(p.zoom,1,3.5))/rad
   const a=Math.tan(half*rad)
   const marginAt=q=>1+(shot.inclination||0)/Math.max(.12,Math.cos((q+half)*rad))*1.04
   let bound=89
   if(span<359.95){
     const far=Math.tan(rad*Math.min(85,span*.5-margin))
     bound=Math.min(Math.acos(cap(a*aspect/(far*Math.hypot(1,a)),-1,1))/rad-half,Math.max(upper,-lower)-half)
     let lo=0,hi=bound
     if(shot.inclination){
       for(let k=0;k<16;k++){
         const q=(lo+hi)*.5
         const edge=Math.atan2(a*aspect,Math.cos(q*rad)-Math.sin(q*rad)*a)/rad+marginAt(q)
         if(edge<span*.5)lo=q;else hi=q
       }
       bound=lo
     }
   }
   const usePitch=cap(pitch,Math.max(-bound,lower+half),Math.min(bound,upper-half))
   const edge=Math.atan2(a*aspect,Math.cos(usePitch*rad)-Math.abs(Math.sin(usePitch*rad))*a)/rad+marginAt(Math.abs(usePitch))
   return {pitch:usePitch,yaw:span>=359.95?p.yaw:cap(p.yaw,shot.left+edge,shot.right-edge),zoom:cap(p.zoom,1,3.5),fov:half*2}
 }
 function paint(w,h,still=false){
   if(!w||!h||!shot||!ready)return
   const v=specs(w,h,current)
   lens.draw(w,h,v.fov,shot,v,still)
 }
 function draw(now){
   raf=0
   if(!active||!ready)return
   const w=screen.clientWidth,h=screen.clientHeight
   if(!w||!h)return
   const next=specs(w,h,goal)
   const a=reduced()?1:1-Math.exp(-Math.min(.1,prev?(now-prev)/1000:.016)*(fingers.size?34:19))
   let more=false
   for(const k of ['pitch','yaw','zoom']){
     const d=(goal[k]=next[k])-current[k]
     current[k]+=d*a
     if(Math.abs(d)>(k==='zoom'?.0002:.004))more=true
     else current[k]=goal[k]
   }
   paint(w,h)
   prev=more?now:0
   if(more)request()
 }
 function request(){if(active&&!raf)raf=requestAnimationFrame(draw)}
 new ResizeObserver(request).observe(screen)
 function zoom(factor){goal.zoom=cap(goal.zoom*factor,1,3.5);request()}
 function reset(){
   current={yaw:shot.yaw??0,pitch:shot.pitch,zoom:1};goal={...current}
   paint(screen.clientWidth,screen.clientHeight)
 }
 function close(){
   if(!active)return
   active=false;ready=false;work=null;prev=0
   controller?.abort();cancelAnimationFrame(raf);raf=0;fingers.clear()
   busy(false);lens?.release();lens?.small()
   document.body.classList.remove('surveying','unframed')
   $('tour').hidden=true
   exit()
 }
 function menu(){
   selector.value=room
   $('observation').textContent=shot.type==='photo'?'Survey photograph':'Scan reconstruction'
   $('toModel').textContent=room==='grand-hall'?'Dinner layout':'Room model'
   groups.replaceChildren()
   for(const plate of views[room]){
     const b=document.createElement('button')
     b.setAttribute('aria-pressed',String(shot===plate))
     b.textContent=plate.label;b.onclick=()=>open(room,plate)
     groups.append(b)
   }
   document.title=data[room].name+' · Venviewer'
 }
 async function open(id,plate=views[id]?.[0]){
   if(!plate){notice('No capture is available for this space.');return}
   if(!active){
     $('tour').hidden=false;document.body.classList.add('surveying')
     active=true
   }
   document.body.classList.remove('unframed')
   controller?.abort()
   const c=controller=new AbortController()
   work=plate;busy(true);fingers.clear()
   try{
     lens??=optics()
     await lens.prepare(plate,c.signal)
     if(!active||c.signal.aborted)return
     room=id;shot=plate;ready=true;work=null;prev=0
     menu();reset()
     screen.focus({preventScroll:true})
   }catch(e){
     if(c.signal.aborted)return
     if(!ready)close();else menu()
     notice('This view couldn’t load. Try another viewpoint or reopen the review.')
   }finally{if(!c.signal.aborted){work=null;busy(false)}}
 }
 function move(step){open(order[(order.indexOf(room)+step+order.length)%order.length])}
 function hide(){document.body.classList.toggle('unframed');screen.focus({preventScroll:true})}
 function keys(e){
   if(e.key==='Escape'){close();return}
   if(!ready||work||e.target===selector||e.ctrlKey||e.metaKey)return
   const k=e.key.toLowerCase()
   if(k==='h')hide()
   else if(k==='0')reset()
   else if(k==='+'||k==='=')zoom(1.14)
   else if(k==='-')zoom(.88)
   else if(k==='pageup'||k==='pagedown')move(k==='pageup'?-1:1)
   else if(['arrowleft','arrowright','arrowup','arrowdown'].includes(k)){
     goal.yaw+=((k==='arrowright')-(k==='arrowleft'))*5.3/goal.zoom
     goal.pitch+=((k==='arrowup')-(k==='arrowdown'))*4.8/goal.zoom;request()
   }else return
   e.preventDefault()
 }
 let dragged=false
 screen.oncontextmenu=e=>e.preventDefault()
 screen.onpointerdown=e=>{
   if(!ready||work)return
   screen.setPointerCapture(e.pointerId)
   fingers.set(e.pointerId,{x:e.clientX,y:e.clientY,dragSign:cameraDragSign(e)});dragged=fingers.size>1
 }
 function gap(){const [a,b]=fingers.values();return Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))}
 screen.onpointermove=e=>{
   const p=fingers.get(e.pointerId)
   if(!p||!ready)return
   const a=fingers.size>=2?gap():1
   const dx=e.clientX-p.x,dy=e.clientY-p.y;p.x=e.clientX;p.y=e.clientY
   if(fingers.size>=2){zoom(gap()/a);return}
   if(Math.abs(dx)+Math.abs(dy)>1)dragged=true
   const {clientWidth:w,clientHeight:h}=screen
   const f=specs(w,h,goal).fov
   const deg=2*Math.tan(f*.5*rad)/h/rad
   goal.yaw-=p.dragSign*dx*deg/Math.max(.47,Math.cos(current.pitch*rad));goal.pitch+=dy*deg;request()
 }
 screen.onpointerup=screen.onpointercancel=screen.onlostpointercapture=e=>fingers.delete(e.pointerId)
 screen.onclick=()=>{if(!dragged&&document.body.classList.contains('unframed'))hide()}
 screen.addEventListener('wheel',e=>{e.preventDefault();if(ready)zoom(Math.exp(cap(-e.deltaY*.0014*(e.deltaMode?20:1),-.31,.31)))},{passive:false})
 screen.ondblclick=()=>{if(ready)reset()}
 const btn=(name,cb)=>$(name).onclick=cb
 btn('prevRoom',()=>move(-1));btn('nextRoom',()=>move(1));btn('hideTour',hide)
 btn('resetTour',()=>{if(ready)reset()})
 btn('exitTour',close)
 btn('toModel',()=>{if(ready&&!work){const id=room;close();model(id)}})
 selector.onchange=()=>open(selector.value)
 async function capture(){
   if(!ready||!active||work)throw Error('Missing station')
   if(lens.canRefine())await lens.prepare(shot,controller.signal,true)
   if(!active||work)throw Error('Station changed')
   paint(3840,2160,true)
   try{
     if(screen.width!==3840||screen.height!==2160)throw Error('No UHD target')
     return await new Promise((res,rej)=>screen.toBlob(blob=>blob?res(blob):rej(Error('PNG unavailable')),'image/png'))
   }finally{request()}
 }
 return {open,close,keys,capture,get active(){return active},get name(){return shot?.id}}
}
