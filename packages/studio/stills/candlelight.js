'use strict'

// Only the two in-focus cups need full-resolution relighting. Cycles rendered
// each pair with the original lens, the wick still in place, and the flame
// hidden from primary rays. The master PNG is always the unmodified still.
window.dinnerLights=(()=>{
 const overlay=document.getElementById('candlelight')
 const control=document.getElementById('flicker')
 const reduced=matchMedia('(prefers-reduced-motion: reduce)')
 const key='vv:trades-hall:candle-motion'
 let choice=new URLSearchParams(location.search).get('candle')
 if(!['auto','gentle','off'].includes(choice))try{choice=localStorage.getItem(key)}catch{}
 const enabled=()=>choice==='gentle'||choice!=='off'&&!reduced.matches
 const glass=overlay.dataset.cup==='crystal'
 // Bounds of each path-traced patch and the burning end of its wick in 4K.
 const cups=[
  ['near',1130,1250,640,528,1449,glass?1461:1452,57,glass?9:10.4,-4.4],
  ['far',2167,1112,544,464,2438,glass?1300:1292,46,glass?7.2:8.5,.5]
 ]
 function at(el,x,y,w,h){
   Object.assign(el.style,{position:'absolute',left:x/38.4+'%',top:y/21.6+'%',width:w/38.4+'%',height:h/21.6+'%'})
   return el
 }
 // Continuous, bounded motion. A slower curl travels up from a pinned wick.
 // Each candle has its own air current. Relative light follows the burn rate.
 function burn(t,i){
   const a=Math.sin((2.37+.21*i)*t+2.47*i),b=Math.sin((5.21-.29*i)*t+1.73*i)
   const c=Math.sin((10.51+.51*i)*t-.87*i),d=Math.sin((16.33-.82*i)*t+3.8*i)
   const light=.026*a+.051*b+.031*c+.012*d
   return {light,lean:.071*a+.030*c+.013*b,curl:.028*b-.015*d}
 }
 function emitter(x,y,length,width,tilt){
   const el=at(document.createElement('canvas'),x-40,y-80,80,96)
   el.width=80;el.height=96
   const ctx=el.getContext('2d')
   const pixels=ctx.createImageData(80,96),rgba=pixels.data
   const clamp=x=>Math.max(0,Math.min(1,x))
   // Integrate the projected luminous cross section of each slice. The
   // centre is hotter than the edge and the cooler base stays on the wick.
   function paint({light,lean,curl}){
     const h=length*(1+.71*light)
     let off=0
     for(let j=0;j<96;j++){
       const z=79.5-j,u=clamp(z/h),core=1-u
       const shift=tilt*u*u+h*(lean*u*u+curl*Math.sin(Math.PI*u)*u)
       const r=width*(1+.21*light)*Math.pow(core,1.08)*Math.sqrt(6.9*u)
       const radius=Math.max(.15,r)
       const cool=glass?clamp(1-u*6):0
       const vertical=clamp(.5+Math.min(z,h-z)*.46)
       const green=255-(glass?56:49)*u*u+light*27
       for(let i=0;i<80;i++){
         const d=Math.abs(i-39.5-shift)
         const edge=clamp(.5+(r-d)*.38)
         const opacity=vertical*edge*edge*(3-2*edge)
         const tint=clamp(d/radius)*clamp(d/radius)
         const glow=(.235+light*.45)*Math.exp(-d*d/224-(z-.46*h)**2/980)
         const alpha=opacity+(1-opacity)*glow
         const hot=opacity/Math.max(.0001,alpha)
         rgba[off++]=255-30*cool*hot
         rgba[off++]=159+hot*(green-159-19*tint-14*cool)
         rgba[off++]=72+hot*(green-76-28*tint+13*cool)
         rgba[off++]=255*alpha
       }
     }
     ctx.putImageData(pixels,0,0)
   }
   return {el,paint}
 }
 async function makeCup([name,x,y,w,h,...position],i){
   const patch=at(document.createElement('div'),x,y,w,h)
   patch.className='candle-pool'
   const [low,high]=await Promise.all(['low','high'].map(async level=>{
     const img=new Image()
     img.alt=''
     img.src=name+'-'+level+'.png'
     await img.decode()
     if(img.naturalWidth!==w||img.naturalHeight!==h)throw Error('Candle crop size')
     return img
   }))
   patch.append(low,high)
   const flame=emitter(...position)
   return {nodes:[patch,flame.el],tick(t){
     const sample=burn(t,i)
     // The two light transports were sampled at 68% and 132% power.
     high.style.opacity=String(.54+sample.light/.64)
     flame.paint(sample)
   }}
 }
 function softCup([x,y],i){
   // Distant candles sit behind the depth-of-field blur. Keep the points
   // soft, with no sharp silhouette or extra flame behind the bouquet.
   const spot=at(document.createElement('div'),x-60,y-48,120,132)
   spot.className='candle-blur'
   return {nodes:[spot],tick(t){
     const s=burn(t,i+2)
     spot.style.opacity=String(.17+s.light*1.2)
     spot.style.transform='translateX('+s.lean*2+'%)'
   }}
 }
 let dinner=false,compare=false,nearby=true,ready=false,loading=false,failed=false
 let frame=0,time=0,last=null,lights=[]
 async function load(){
   loading=true;failed=false
   try{
     const fronts=await Promise.all(cups.map(makeCup))
     lights=fronts.concat([[179,863],[588,848],[3742,868]].map(softCup))
     overlay.replaceChildren(...lights.flatMap(l=>l.nodes))
     ready=true
   }catch{
     failed=true
     if(dinner&&!compare)document.getElementById('note').textContent='Flicker could not start. Select Flicker to try again or save the original 4K image.'
   }finally{loading=false}
   sync()
 }
 function draw(now){
   if(last!==null)time+=Math.min(80,now-last)/1000
   last=now
   for(const light of lights)light.tick(time)
   overlay.hidden=false
   frame=requestAnimationFrame(draw)
 }
 function sync(){
   const on=enabled()&&!failed,available=dinner&&!compare
   control.hidden=!available
   control.setAttribute('aria-pressed',String(on))
   if(dinner){
     const studio=document.getElementById('studio'),url=new URL(studio.href)
     url.searchParams.set('preview','dinner')
     url.searchParams.set('candle',on?'gentle':'off')
     studio.href=url.href
   }
   control.title=on?'Pause candle flicker':'Play candle flicker'
   if(!available||!on)overlay.hidden=true
   if(!available||!on||document.hidden||!nearby){
     cancelAnimationFrame(frame)
     frame=0;last=null
     return
   }
   if(!ready){if(!loading)load();return}
   if(!frame)frame=requestAnimationFrame(draw)
 }
 control.onclick=()=>{
   if(failed){failed=false;choice='gentle';document.getElementById('note').textContent='Look at the light on the glass and linen around each candle.'}
   else choice=enabled()?'off':'gentle'
   try{localStorage.setItem(key,choice)}catch{}
   sync()
 }
 reduced.addEventListener('change',sync)
 document.addEventListener('visibilitychange',sync)
 if('IntersectionObserver' in window)new IntersectionObserver(([entry])=>{
   nearby=entry.isIntersecting
   sync()
 }).observe(document.getElementById('stage'))
 return {
   view(isDinner){dinner=isDinner;if(!dinner)failed=false;sync()},
   split(value){compare=value;sync()}
 }
})()
