import {Raycaster,Vector2,Vector3} from './vendor/three.module.js'
import {footprint} from './placement.js'
import {walkPick} from './walkPick.js'
import {walkInventory,walkPlacement} from './walkEdit.js'
import {walkShelf} from './walkInventory.js'
import {isDeck,stackable,layers,pitch} from './stacks.js'

const names=new Map(walkInventory.map(p=>[p.slug,p.label]))
const increment=Math.PI/4
const write=(el,s)=>{if(el.textContent!==s)el.textContent=s}

// Project the actual oriented footprint onto its support in this frame.
// Drawing the guide outside WebGL keeps it out of reflections and exports.
// Clip in eye space. On a close, low approach one end of a platform
// often passes the lens before the edge under the reticle does.
function projectPath(camera,world,closed=true){
 const near=-Math.max(camera.near,.01),points=[]
 let previous=closed?world.at(-1).clone().applyMatrix4(camera.matrixWorldInverse):null
 for(const v of world){
   const p=v.applyMatrix4(camera.matrixWorldInverse)
   if(previous&&(p.z<=near)!==(previous.z<=near)){
     points.push(previous.clone().lerp(p,(near-previous.z)/(p.z-previous.z)))
   }
   if(p.z<=near)points.push(p)
   previous=p
 }
 if(points.length<(closed?3:2))return ''
 let d=''
 for(const p of points){
   p.applyMatrix4(camera.projectionMatrix)
   if(!Number.isFinite(p.x+p.y))return ''
   d+=(d?'L':'M')+((p.x+1)*500).toFixed(2)+' '+((1-p.y)*500).toFixed(2)
 }
 return d+(closed?'Z':'')
}
const point=(body,y,u,w)=>new Vector3(body.x+u*body.c+w*body.s,y,body.z-u*body.s+w*body.c)
function outline(body,y,camera,front){
 const a=body.rx,b=body.rz
 const at=(u,w)=>point(body,y,u,w)
 const ring=body.round?Array.from({length:40},(_,i)=>at(a*Math.cos(i*Math.PI/20),b*Math.sin(i*Math.PI/20))):
   [at(-a,-b),at(a,-b),at(a,b),at(-a,b)]
 let d=projectPath(camera,ring)
 if(front&&!body.round){
   const r=Math.min(a*.55,b*.6,.15)
   d+=projectPath(camera,[at(-r,-b+1.7*r),at(0,-b+.65*r),at(r,-b+1.7*r)])
 }
 return d
}
function deckSides(body,top,bottom,camera){
 let d=outline(body,bottom,camera,false)
 for(const u of [-body.rx,body.rx])for(const w of [-body.rz,body.rz]){
   d+=projectPath(camera,[point(body,top,u,w),point(body,bottom,u,w)],false)
 }
 return d
}

export function walkTools({canvas,camera,hall,lens,input,available,busy,dragging=()=>false,canUndo,change,undo,redraw,notice}){
 const root=document.getElementById('walkTools')
 const get=s=>root.querySelector('.wi-'+s)
 const path=get('outline').firstElementChild,tray=get('tray'),prompt=get('prompt')
 const joint=get('joint'),sides=get('sides')
 const sit=get('sit'),hint=prompt.querySelector('span'),back=get('undo')
 const guide=tray.querySelector('.wi-guide span'),turnButton=get('rotate')
 const cursor=new Vector2(),cast=new Raycaster(),facing=new Vector3()
 let turns=0,joining=false,pivot=null,edgeAim=null
 let item=null,angle=0,lastScroll=-Infinity,pending=0
 const allowed=()=>available()&&!document.body.classList.contains('unframed')
 const ready=()=>allowed()&&!busy()&&!shelf.open
 function closeTools(){
   if(item)canvas.style.cursor='grab'
   item=null
   pivot=edgeAim=null
   tray.hidden=true
   prompt.hidden=true
   for(const part of [path,joint,sides])part?.setAttribute('d','')
   document.body.classList.remove('wi-edit')
   if(shelf.open)shelf.close()
 }
 function done(){
   closeTools()
   input.release()
   canvas.focus({preventScroll:true})
   redraw()
 }
 function choose(piece,lock){
   if(!allowed())return
   if(!item){
     camera.getWorldDirection(facing)
     angle=increment*Math.round(Math.atan2(-facing.x,-facing.z)/increment)
   }
   if(item!==piece){turns=0;pivot=edgeAim=null}
   item=piece
   write(tray.querySelector('strong'),piece.label)
   if(guide)write(guide,isDeck(piece)?'Right-click · Edge to join · Centre to stack':
     stackable(piece)?'Right-click to place or stack · T to fill to 10':
     'Right-click to place · Left-click to remove · F to sit')
   write(tray.querySelector('small'),hall.linked?'':'Session only')
   tray.hidden=false
   document.body.classList.add('wi-edit')
   if(lock)input.lock()
   frame()
 }
 const shelf=walkShelf({root,canvas,release:input.stop,select:choose})
 function aim(e){
   if(input.locked())cursor.set(0,0)
   else if(e){
     const box=canvas.getBoundingClientRect()
     cursor.set((e.clientX-box.left)/box.width*2-1,1-(e.clientY-box.top)/box.height*2)
   }
 }
 function target(){
   aim()
   cast.setFromCamera(cursor,camera)
   return walkPick(hall,cast)
 }
 // A quarter turn changes the distance from the deck centre to its edge.
 // While the mouse stays at the same floor spot, pivot about the seam
 // itself. Release on movement, a new surface, or a changed room.
 function placementAim(hit){
   if(pivot&&(pivot.layout!==hall.layout||hit?.kind!=='floor'||
      Math.hypot(hit.x-pivot.x,hit.z-pivot.z)>.16))pivot=null
   return pivot?.edge??hit
 }
 function frame(){
   if(!allowed()){
     if(item||shelf.open)closeTools()
     if(!root.hidden)root.hidden=true
     return
   }
   if(root.hidden)root.hidden=false
   if(shelf.open)return
   const seated=lens.seated,hit=seated?null:target()
   const sitLabel=seated?'F · Stand':hit?.seat?'F · Sit':''
   let d='',style='',label='',edge='',skirt=''
   if(item){
     back.disabled=!canUndo()||busy()||seated
     if(seated)label='Stand to edit'
     else if(busy())label='Updating furniture…'
     else{
       const point=placementAim(hit)
       const {item:preview,issue,hint:action,stackOn,joined,seam}=walkPlacement(hall.layout,item.slug,point,angle,camera.position,turns)
       joining=joined!=null
       edgeAim=null
       if(seam&&point.kind==='floor'){
         const deck=hall.layout[joined],[a,b]=seam
         edgeAim={layout:hall.layout,x:point.x,z:point.z,
           edge:{kind:'item',index:joined,id:deck.id,x:(a.x+b.x)/2,z:(a.z+b.z)/2,y:deck.y+deck.height*deck.scale}}
       }
       const title=joining?'Turn across the edge':'Rotate 45°'
       if(turnButton.title!==title)turnButton.title=title
       if(preview){
         const deck=isDeck(preview)
         const shape={...footprint(preview)[0]}
         let height=hall.floor+preview.y+.016
         if(deck){
           height+=preview.height*preview.scale
           skirt=deckSides(shape,height,height-item.height*preview.scale,camera)
           if(seam)edge=projectPath(camera,seam.map(p=>new Vector3(p.x,height,p.z)),false)
         }
         else if(stackOn!=null){
           // Trace the incoming cushion, not the empty air above the back.
           const {up,forward}=pitch(preview),rise=layers(preview)-1
           const centre=rise*forward*preview.scale*.5
           shape.x-=shape.s*centre
           shape.z-=shape.c*centre
           shape.rz-=centre
           height+=(rise*up+item.height*.5)*preview.scale
         }
         d=outline(shape,height,camera,!deck)
         if(issue)style='blocked'
         else if(stackOn!=null)style='stack'
         label=issue||action||''
         if(hit?.item?.stacked)label=label.replace(/\.$/,'')+(label?' · ':'')+'Left-click removes one'
       }else if(hit?.item){
         const part=footprint(hall.layout[hit.index])[hit.slot==null?0:hit.slot+1]
         d=outline(part,hall.floor+part.y+.018,camera,false)
         style='target'
         label=hit.item.stacked?'Left-click removes one · '+layers(hit.item)+' stacked':
           stackable(item)&&stackable(hit.item)&&item.category===hit.item.category?issue:
           'Left-click to remove · '+(names.get(hit.item.slug)??'Furniture')
       }else label=issue
     }
   }
   if(path.getAttribute('d')!==d)path.setAttribute('d',d)
   if(joint&&joint.getAttribute('d')!==edge)joint.setAttribute('d',edge)
   if(sides&&sides.getAttribute('d')!==skirt)sides.setAttribute('d',skirt)
   if(path.getAttribute('class')!==style)path.setAttribute('class',style)
   write(sit,sitLabel)
   sit.hidden=!sitLabel
   write(hint,label)
   prompt.hidden=!label&&!sitLabel
 }
 function point(e){
   if(!allowed())return false
   aim(e)
   if(!pending)pending=requestAnimationFrame(()=>{pending=0;frame()})
   if(item)canvas.style.cursor='crosshair'
   return !!item
 }
 function sitOrStand(hit){
   if(!ready())return
   if(lens.seated)lens.stand()
   else if(!hit?.seat||!lens.sit(hit.index,hit.slot)){
     notice('Aim at a nearby chair to sit.')
     return
   }
   canvas.focus({preventScroll:true})
   redraw()
 }
 function use(e){
   if(!allowed()||e.button!==0&&e.button!==2)return false
   if(!ready())return !!item
   aim(e)
   if(!item){
     if(e.button!==2)return false
     const hit=target()
     if(!hit?.seat)return false
     sitOrStand(hit)
     return true
   }
   if(lens.seated){notice('Press F to stand before editing.');return true}
   const hit=target()
   if(e.button===2)change({slug:item.slug,point:placementAim(hit),angle,turns,eye:camera.position.clone()})
   else if(hit?.item)change({index:hit.index,slot:hit.slot,id:hit.id})
   else notice('Aim at a piece of furniture to remove it.')
   frame()
   return true
 }
 function rotate(){
   if(item&&ready()){
     if(joining&&isDeck(item)){
       pivot??=edgeAim
       turns=(turns-1)%4
     }
     else angle=(angle-increment)%(Math.PI*2)
     canvas.focus({preventScroll:true})
     frame()
   }
 }
 function revert(){
   if(ready()&&canUndo()&&!lens.seated){
     canvas.focus({preventScroll:true})
     undo()
     frame()
   }
 }
 function key(e){
   if(shelf.open)return true
   if(e.defaultPrevented||e.altKey||dragging()||!ready()||e.target.closest?.('input,select,textarea,[contenteditable],dialog,[role="slider"]'))return false
   const k=e.key.toLowerCase(),shortcut=e.ctrlKey||e.metaKey
   let action
   if(shortcut&&k==='z'&&!e.shiftKey&&canUndo())action=revert
   else if(shortcut)return false
   else if(k==='e')action=shelf.show
   else if(k==='f')action=()=>sitOrStand(target())
   else if(/^[1-9]$/.test(k))action=()=>shelf.equip(Number(k)-1)
   else if(item&&k==='t'&&item.category==='chair'&&stackable(item))action=()=>{
     if(lens.seated){notice('Press F to stand before editing.');return}
     change({slug:item.slug,point:target(),angle,fill:true,eye:camera.position.clone()})
     frame()
   }
   else if(item&&k==='r')action=rotate
   else if(item&&k==='escape'&&!input.locked())action=done
   else return false
   e.preventDefault()
   if(!e.repeat)action()
   return true
 }
 function scroll(e){
   if(!item||!ready())return false
   if(e.timeStamp-lastScroll>=100){
     lastScroll=e.timeStamp
     shelf.cycle(Math.sign(e.deltaY))
   }
   return true
 }
 get('open').onclick=()=>{if(ready())shelf.show()}
 get('done').onclick=done
 get('rotate').onclick=rotate
 sit.onclick=()=>sitOrStand(target())
 back.onclick=revert
 document.addEventListener('pointerlockchange',()=>{
   cursor.set(0,0)
   if(allowed())frame()
 })
 return {key,use,point,scroll,frame,exit:closeTools,get active(){return !!item}}
}
