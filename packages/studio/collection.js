import {attachBalcony} from './balcony.js'
import {attachFront} from './hallFront.js'
import {prepareSections,updateSections} from './wallReveal.js'
import {landing} from './response.js'
import {hang} from './dressings.js'
import {stoneFinish,bindCue} from './finish.js'
import {furnishPlan} from './craft/layoutKit.js'
import {mountFloor} from './craft/mount.js'
import * as T from './vendor/three.module.js'
import {measured, Cabinet, json, section, V, ease, clamp} from './atelier.js'
import {build as banquet} from './craft/banquet.js'
import {prepareBanquet,releaseBanquet} from './banquetBatch.js'
import {restSeats} from './dealSeats.js'
import {buildStair} from './stairs.js?clean=06'
import {readHall,initialTables} from './plan-link.js'
import {roomLoader} from './roomLoader.js'
import {sections,buildSection,unpackSection} from './roomGeometry.js'
import {data} from './venueInfo.js'
export {data}

function inkPath(target,path,y,c,opacity){
 const pts=path.map(([x,z])=>V(x,y,z))
 const o=new T.LineLoop(new T.BufferGeometry().setFromPoints(pts),new T.LineBasicMaterial({color:c,transparent:true,opacity,depthWrite:false}))
 target.add(o)
 return o
}
function goldInk(d){
 const perimeter=new T.CurvePath()
 const p=d.path.map(([x,z])=>V(x,d.floor+.045,z))
 for(let i=0;i<p.length;i++)perimeter.add(new T.LineCurve3(p[i],p[(i+1)%p.length]))
 const orbit=perimeter.getSpacedPoints(1440)
 const dots=new T.BufferGeometry().setAttribute('position',new T.BufferAttribute(new Float32Array(3*180),3))
 const stroke=new T.BufferGeometry().setAttribute('position',new T.BufferAttribute(new Float32Array(3*68),3))
 const pen=new T.Line(stroke,new T.LineBasicMaterial({color:0xffdd92,transparent:true,depthWrite:false,blending:T.AdditiveBlending}))
 const sparks=new T.Points(dots,new T.ShaderMaterial({transparent:true,depthWrite:false,blending:T.AdditiveBlending,
 vertexShader:`void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_PointSize=2.+9.*fract(12.344*position.y+position.x);}`,
 fragmentShader:`void main(){vec2 uv=gl_PointCoord-.5;float a=1.-smoothstep(.0,.52,length(uv));float k=exp(-58.*min(abs(uv.x),abs(uv.y)));gl_FragColor=vec4(1.,.78,.38,a*a*(1.+k));}`}))
 pen.frustumCulled=sparks.frustumCulled=false
 pen.layers.set(4);sparks.layers.set(4);d.root.add(pen,sparks)
 d.stroke=t=>{
 pen.visible=sparks.visible=t>.004&&t<.94
 if(!pen.visible)return
 function pos(arr,i,j,trail){
 const u=clamp(t/.94-j*.111),idx=Math.floor((u*2.25%1)*1440)
 const w=orbit[idx],r=trail*j*.58,f=Math.sin(u*23)*.08
 const mix=ease((u-.86)/.14),angle=i*2.39996
 arr.setXYZ(i,w.x+(d.x-w.x)*mix+Math.cos(angle)*r,w.y+(.93*ease((u-.16)/.67)-.64*mix)*d.h+f+Math.sin(1.5*i)*r,w.z+(d.z-w.z)*mix+Math.sin(angle)*r)
 }
 for(let i=0;i<180;i++)pos(dots.attributes.position,i,(i/180)**2,1)
 for(let i=0;i<68;i++)pos(stroke.attributes.position,i,i/68,0)
 dots.attributes.position.needsUpdate=stroke.attributes.position.needsUpdate=true
 }
}
let vignette
export function shadow(target,x,y,z,w,l,opacity){
 if(!vignette){
 const a=new Uint8Array(128*128*4)
 for(let j=0;j<128;j++)for(let i=0;i<128;i++){
 const r=Math.hypot(i-63.5,j-63.5)/64
 a.set([255,255,255,Math.round(255*ease((1-r)/.92))],(j*128+i)*4)
 }
 vignette=new T.DataTexture(a,128,128);vignette.magFilter=vignette.minFilter=T.LinearFilter;vignette.needsUpdate=true
 }
 const plane=new T.Mesh(new T.PlaneGeometry(w,l).rotateX(-Math.PI/2),new T.MeshBasicMaterial({color:0x280e07,map:vignette,transparent:true,opacity,depthWrite:false}))
 plane.layers.set(4);plane.position.set(x,y,z);target.add(plane)
 return plane
}
export {initialTables}
export function resetTables(d,arr){
 d.tables.forEach((t,i)=>{
 const item=arr[i]
 t.position.set(item.x,d.floor+.004+(item.y??0),item.z);t.rotation.y=item.angle
 t.userData.initialAngle=item.angle
 t.userData.baseY=d.floor+.004+(item.y??0)
 restSeats(t)
 })
}
// Prepare the replacement off-scene so a failure or a concurrent 2D
// change cannot leave a half-dressed Hall. Until commit the old kit owns
// both cameras, its shadows and its pick targets.
function retire(tables,flowers,keep=[]){
 const geometries=new Set(Object.values(flowers??{})),materials=new Set()
 for(const root of tables){
   root.removeFromParent()
   root.traverse(p=>{
     if(p.geometry)geometries.add(p.geometry)
     if(p.material)materials.add(p.material)
   })
 }
 // A loose chair may use the same geometry as a seat at a dressed table.
 for(const root of keep)root.traverse(p=>{
   geometries.delete(p.geometry)
   materials.delete(p.material)
 })
 for(const g of geometries)g.dispose()
 for(const m of materials)m.dispose()
}
const closeDetails=()=>typeof window!=='undefined'&&innerWidth>720&&(navigator.deviceMemory??8)>4
export async function prepareLayout(d,arr){
 const close=closeDetails()
 const prior=d.flowers
 let tables,flowers
 try{
   d.flowers=null
   tables=await furnishPlan(d,arr,close,shadow)
   flowers=d.flowers
 }finally{d.flowers=prior}
 for(const root of tables)bindCue(root)
 return {
   discard:()=>retire(tables,flowers),
   install(linked,batch,preview=false){
     releaseBanquet(d)
     const previous=preview?{layout:d.layout,tables:d.tables,flowers:d.flowers,linked:d.linked}:null
     if(preview)for(const root of d.tables)root.removeFromParent()
     else{retire(d.tables,d.flowers);d.savedLayout=arr}
     d.layout=arr;d.linked=linked
     d.tables=tables;d.flowers=flowers
     for(const root of tables)d.form.add(root)
     resetTables(d,arr)
     if(batch)prepareBanquet(d)
     if(!preview)return
     // A peek borrows the room. Put back the original instances, poses and
     // baseline on return, without rebuilding or committing the draft.
     return ()=>{
       if(d.tables!==tables)return
       releaseBanquet(d)
       retire(tables,flowers)
       Object.assign(d,previous)
       for(const root of d.tables)d.form.add(root)
       if(batch)prepareBanquet(d)
     }
   }
 }
}
// Decoded records are plain data. Require an exact one-piece edit, including
// the nested seat poses and service of every table we intend to keep.
function walkChange(before,after){
 const adding=after.length>before.length
 const [long,short]=adding?[after,before]:[before,after]
 if(long.length!==short.length+1)return null
 let index=0
 while(index<short.length&&long[index].id===short[index].id)index++
 const item=long[index]
 if(!item.id||item.isStudioDefault||item.seats.length||item.centerpiece||
    (item.tableSetting&&item.tableSetting!=='service-0'))return null
 for(let i=0;i<short.length;i++){
   const next=long[i<index?i:i+1]
   if(short[i]!==next&&JSON.stringify(short[i])!==JSON.stringify(next))return null
 }
 return {adding,index,item}
}
async function walkPiece(d,item){
 // Only re-use flat meshes with identical local configuration, including
 // scale and shadow height. Each instance still needs its own deal uniforms.
 const {id,x,z,angle,groupId}=item
 const key=JSON.stringify(item)
 const at=d.layout.findIndex((p,i)=>p.slug===item.slug&&d.tables[i].userData.furnishing&&
   JSON.stringify({...p,id,x,z,angle,groupId})===key&&
   d.tables[i].children.every(o=>o.isMesh&&o.visible&&!o.children.length&&
     !o.userData.placeCards&&(o.material?.userData?.coating||o.material?.isMeshBasicMaterial)))
 const source=d.tables[at]
 const root=source?source.clone():(await furnishPlan(d,[item],closeDetails(),shadow))[0]
 bindCue(root)
 if(source){
   root.visible=true
   root.scale.setScalar(1)
   root.children.forEach((o,i)=>{
     const family=source.children[i].material.userData.family
     if(family!=null)o.material.userData.family=family
   })
 }
 return root
}
// Stack, split and undo can change several rows. Preserve all unchanged
// roots so raising one stack in a full room never rebuilds the audience.
async function prepareStacks(d,arr){
 const previous=d.tables,prior=new Map(d.layout.map((p,i)=>[p.id,i]))
 const kept=new Set(),added=[],tables=[]
 for(const [i,p] of arr.entries()){
   const index=prior.get(p.id),old=d.layout[index]
   if(old&&JSON.stringify(p)===JSON.stringify(old)){
     kept.add(index)
     tables[i]=previous[index]
   }else{
     if(p.category!=='chair'&&p.category!=='stage'||p.seats.length||p.isStudioDefault)return null
     added.push(i)
   }
 }
 const removed=previous.filter((_,i)=>!kept.has(i))
 if(removed.some(root=>root.userData.wicks?.length||root.userData.covers))return null
 const built=await furnishPlan(d,added.map(i=>arr[i]),closeDetails(),shadow)
 built.forEach((root,k)=>{bindCue(root);tables[added[k]]=root})
 return {
   discard(){retire(built,null,previous)},
   install(linked,batch){
     releaseBanquet(d)
     for(const root of built)d.form.add(root)
     retire(removed,null,tables)
     d.layout=d.savedLayout=arr
     d.linked=linked
     d.tables=tables
     tables.forEach((root,i)=>{root.userData.no=i})
     resetTables(d,arr)
     if(batch)prepareBanquet(d)
   }
 }
}
export async function prepareWalkLayout(d,arr){
 const ready=d.layout&&d.tables?.length===d.layout.length
 const change=ready&&walkChange(d.layout,arr)
 if(!change&&ready&&(arr.some(p=>p.stacked)||d.layout.some(p=>p.stacked))){
   const partial=await prepareStacks(d,arr)
   if(partial)return partial
 }
 if(!change)return prepareLayout(d,arr)
 const {adding,index,item}=change
 const previous=d.tables,tables=previous.slice()
 const added=adding?await walkPiece(d,item):null
 if(added)tables.splice(index,0,added)
 else tables.splice(index,1)
 return {
   discard(){if(added)retire([added],null,previous)},
   install(linked,batch){
     releaseBanquet(d)
     if(added)d.form.add(added)
     else retire([previous[index]],null,tables)
     d.layout=d.savedLayout=arr
     d.linked=linked
     d.tables=tables
     tables.forEach((root,i)=>{root.userData.no=i})
     resetTables(d,arr)
     if(batch)prepareBanquet(d)
   }
 }
}
async function furnish(d){
 if(d.id==='grand-hall'){
   const current=readHall()
   const kit=await prepareLayout(d,current??[])
   kit.install(!!current,false)
   return
 }
 const kit=new Cabinet(d),prot=new T.Group()
 banquet(T,kit,d,false,false)
 await kit.finish(prot)
 for(const mesh of prot.children)mesh.layers.enable(6)
 shadow(prot,0,.005,0,1.7,1.7,.31)
 shadow(prot,.26,.009,.15,1.7*1.15,1.7*.91,.14)
 const arr=[8.78,12.53,16.28].map(z=>({z,x:10.86,angle:0}))
 d.layout=arr;d.linked=true
 d.tables=arr.map((item,i)=>{
 const o=prot.clone()
 o.userData.no=i;o.userData.furnishing=true
 d.form.add(o);return o
 })
 resetTables(d,arr)
}

// A feathered contact print follows each footprint, including recesses and
// bows. Baked once from the outline, independent of the viewport or its DPI.
function mount(d){
 if(!globalThis.document||d.id==='stairs')return
 const edge=2.4,width=d.w+2*edge,length=d.l+2*edge,scale=Math.min(50,996/Math.max(width,length))
 const sheet=document.createElement('canvas')
 sheet.width=Math.round(width*scale);sheet.height=Math.round(length*scale)
 const ctx=sheet.getContext('2d')
 if(!ctx)return
 ctx.beginPath()
 for(const [x,z] of d.path)ctx.lineTo((x-d.x+width/2)*scale,(z-d.z+length/2)*scale)
 ctx.closePath()
 ctx.fillStyle='#201510'
 for(const [blur,off,alpha] of [[.78,.23,.22],[.23,.08,.27],[.086,.018,.38]]){
 ctx.filter='blur('+Math.max(1,blur*scale)+'px)'
 ctx.globalAlpha=alpha
 ctx.save();ctx.translate(off*scale,off*scale)
 ctx.fill();ctx.restore()
 }
 const print=new T.CanvasTexture(sheet)
 print.colorSpace=T.SRGBColorSpace
 const hand=new T.Mesh(new T.PlaneGeometry(width,length).rotateX(-Math.PI/2),new T.MeshBasicMaterial({transparent:true,map:print,depthWrite:false,toneMapped:false}))
 hand.position.set(d.x,d.floor-.323,d.z)
 hand.layers.set(4);d.pad.add(hand)
}

async function construct(d,loader){
 const pending=loader.acquire(d)
 mount(d)
 d.openings={value:new Float32Array(5).fill(1)}
 if(d.id==='stairs'){
 d.stair=buildStair(T);stoneFinish(d.stair,d);d.stair.traverse(m=>{if(m.isMesh)m.receiveShadow=m.castShadow=true})
 d.form.add(d.stair)
 }
 const packets=await pending
 const part=kind=>packets?unpackSection(d,packets.get(kind)):buildSection(d,kind)
 await Cabinet.attach(d,d.form,part('shell'))
 if(d.id==='grand-hall'){
   await attachFront(T,Cabinet,d)
   await attachBalcony(T,Cabinet,d)
 }
 await hang(T,Cabinet,d,packets?.has('cloth')?part('cloth'):null)
 for(const kind of sections(d.id).slice(1)){
   if(kind==='cloth')continue
   const group=new T.Group()
   if(kind==='ceiling'){d.top=group;group.visible=false}
   if(kind==='lights'){d.pendants=group;group.name='Hanging lights'}
   if(kind==='ceremony')d.ceremony=group
   await Cabinet.attach(d,group,part(kind))
   if(kind!=='ceremony')group.traverse(o=>o.castShadow=false)
   d.form.add(group)
 }
 if(['grand-hall','saloon'].includes(d.id))await furnish(d)
 prepareSections(d.form)
 d.ready=true
}
// An unfinished room stays hidden. On failure, remove just this attempt's
// geometry and bindings, keeping the survey, existing ink and shared maps.
async function acquire(d,loader){
 const form=d.form.children.length,pad=d.pad.children.length
 const fields=['balcony','landingFace','closedEntrance','openings','cloth','stair','lookingPanes','top','pendants','ceremony','tables','layout','linked','flowers']
 const prior=new Map(fields.filter(k=>Object.hasOwn(d,k)).map(k=>[k,d[k]]))
 try{
   await construct(d,loader)
 }catch(error){
   d.balcony?.street.removeFromParent()
   for(const child of d.form.children.slice(form))child.removeFromParent()
   for(const child of d.pad.children.slice(pad)){
      child.removeFromParent()
      child.material.map.dispose()
      child.material.dispose()
      child.geometry.dispose()
   }
   for(const key of fields){
      if(prior.has(key))d[key]=prior.get(key)
      else delete d[key]
   }
   d.pending=null
   throw error
 }
}
export async function collection(scene){
 const [main,minor]=await Promise.all(['survey','rooms'].map(json))
 const rooms={},loader=roomLoader()
 for(const info of [...main,...minor]){
 if(!data[info.id])continue
 if(info.id==='stairs')info.landing=minor.find(s=>s.id==='landing').path
 const d=rooms[info.id]=measured(Object.assign(info,data[info.id]))
 d.form.visible=false;d.root.visible=false
 d.pad=new T.Group()
 const wide=d.w+.48,deep=d.l+.48
 // Feathered ambient bed, always underneath the lowest section.
 shadow(d.pad,d.x+.32,d.floor-.47,d.z+.16,wide*1.62,deep*1.68,.54)
 shadow(d.pad,d.x+.2,d.floor-.49,d.z,wide*2.26,deep*2.18,.26)
 d.root.add(d.pad)
 d.t=0;d.goal=0;d.pending=null
 d.prefetch=()=>loader.prefetch(d)
 d.dropPrefetch=()=>loader.drop(d)
 d.acquire=()=>d.pending??=acquire(d,loader)
 d.floorMark=inkPath(d.ink,d.path,d.floor+.016,0x886747,.62)
 if(d.landing)inkPath(d.ink,d.landing,-.051,0x886747,.64)
 goldInk(d)
 scene.add(d.root)
 }
 return rooms
}
export function buildUp(d,t,yaw,furniture,inside=false,evening=false,replay=false,smooth=false,front=0,section=null){
 const active=t>.0001
 if(d.pad.children[2])d.pad.children[2].material.opacity=.65*ease(t/.23);d.pad.children[0].material.opacity=.37*ease(t/.2);d.pad.children[1].material.opacity=.19*ease(t/.2);d.form.visible=active;d.ink.visible=t<.4;d.stroke(t);d.stage.value=t
 if(d.top)d.top.visible=inside
 if(d.pendants)d.pendants.visible=inside||d.showPendants!==false
 if(d.ceremony)d.ceremony.visible=furniture&&t>.001
 if(!active)return false
 const changed=updateSections(d.form,yaw,inside,smooth,d.landingFace?front:null,section)
 if(d.stair){
 const u=ease(t/.77)
 d.stair.scale.y=.002+.998*u;d.stair.position.y=d.floor*(1-d.stair.scale.y)
 }
 for(const [i,o] of d.tables.entries()){
 // End every wave by t=1, even with hundreds of theatre chairs.
 const u=(t-.49-i*Math.min(.019,.179/Math.max(1,d.tables.length-1)))/.32
 o.visible=furniture&&u>0
 if(!o.visible)continue
 // Chosen votives remain on the table in daylight. The clock controls the glow.
 const bowl=o.getObjectByName("Crystal");if(bowl)bowl.visible=inside
 const lines=o.getObjectByName('Stemware');if(lines)lines.visible=!inside
 const pose=landing(u,replay)
 o.scale.set(pose.x,pose.y,pose.x)
 o.position.y=o.userData.baseY+pose.lift
 o.rotation.y=o.userData.initialAngle+pose.turn
 }
 return changed
}
export function makeContext(sheet,level){
 const root=new T.Group(),base=[-3.661,-.072,7.404][level],edges=[],volume=[]
 root.visible=false
 const plate=section(null,sheet[0])
 // Through opening in the first-floor board. Leave the stair treads and the
 // landing itself at their surveyed levels, visible through the aperture.
 if(level===1)plate.holes.push(new T.Path([[-2.995,8.153],[2.945,8.153],[2.945,11.713],[-2.995,11.713]].map(([x,z])=>new T.Vector2(x,-z))))
 const face=new T.MeshStandardMaterial({color:0xe7ddcd,roughness:.96,side:T.DoubleSide})
 const slab=new T.Mesh(new T.ExtrudeGeometry(plate,{bevelEnabled:false,depth:.22}).rotateX(-Math.PI/2),face)
 slab.position.y=base-.53;slab.receiveShadow=true;root.add(slab)
 const stripe=new T.Mesh(new T.ExtrudeGeometry(plate,{bevelEnabled:false,depth:.043}).rotateX(-Math.PI/2),new T.MeshStandardMaterial({color:0x966435,roughness:.58}))
 stripe.position.y=base-.58;root.add(stripe)
 for(const [i,path] of sheet.entries()){
 const y=i?base-.116:base-.3
 for(let j=0;j<path.length;j++){
 const [x,z]=path[j],[u,v]=path[(j+1)%path.length]
 edges.push(x,y+.008,z,u,y+.008,v)
 }
 if(i){
 const g=new T.ExtrudeGeometry(section(null,path),{depth:.19,bevelEnabled:false}).rotateX(-Math.PI/2).translate(0,y-.19,0)
 const a=g.attributes.position.array
 for(const n of a)volume.push(n)
 g.dispose()
 }
 }
 const wire=new T.LineSegments(new T.BufferGeometry().setAttribute('position',new T.Float32BufferAttribute(edges,3)),new T.LineBasicMaterial({color:0x926839,transparent:true,opacity:.51,depthWrite:false}))
 const solid=new T.BufferGeometry().setAttribute('position',new T.Float32BufferAttribute(volume,3))
 solid.computeVertexNormals()
 const walls=new T.Mesh(solid,new T.MeshStandardMaterial({color:0xe3d4bd,roughness:.93}))
 walls.receiveShadow=true;walls.castShadow=true
 wire.layers.set(4);root.add(wire,walls)
 root.userData={base,face,slab,stripe,wire,walls}
 mountFloor(T,root,level,sheet)
 return root
}
