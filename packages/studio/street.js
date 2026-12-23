import {fitFront} from './frontFittings.js'
import {loadCrest,restoreCrest} from './crest.js'
import {restoreFans} from './groundFans.js'
import {restoreFoundation} from './foundation.js'
import {restorePediment} from './pediment.js'
import {roofCraft} from './roofCraft.js'
import {partyStone} from './partyStone.js'
import {loadSections,mountSections} from './section.js'
import {loadOrder,installOrder} from './ionic.js'
import {courtFinish,serviceTrim} from './deliveryCourt.js'
import {finishId} from './weatherSurface.js'
import * as T from './vendor/three.module.js'
import {file,json} from './atelier.js'
import {readBytePlane,readPlaneImage} from './vendor/plane-image.js'
const paint=(color,more)=>new T.MeshStandardMaterial({color,roughness:.75,side:T.DoubleSide,...more})
function mesh(group,g,m,x=0,y=0,z=0){const o=new T.Mesh(g,m);o.position.set(x,y,z);group.add(o);return o}
function buf(x,n,normalized=false){return new T.BufferAttribute(x,n,normalized)}
function geo(pos,uv,color,index){
 const g=new T.BufferGeometry()
 g.setAttribute('position',buf(pos,3));if(uv)g.setAttribute('uv',buf(uv,2))
 g.setAttribute('color',buf(color||new Uint8Array(pos.length).fill(255),3,true));if(index)g.setIndex(buf(index,1));return g
}

export async function parts(c,k,filter){
 const ch=c[k],res=await fetch(file(ch.file))
 if(!res.ok)throw Error(k+' unavailable')
 const bytes=await readPlaneImage(new Uint8Array(await res.arrayBuffer()),ch)
 const dv=new DataView(bytes.buffer),buckets=new Map()
 for(const p of ch.primitives){
 const kind=filter(p)
 if(!kind)continue
 const key=kind+'/'+(p.tex||'')
 if(!buckets.has(key))buckets.set(key,{kind,tex:p.tex,items:[],n:0,i:0})
 const batch=buckets.get(key);batch.items.push(p);batch.n+=p.vertices;batch.i+=p.indices
 }
 return [...buckets.values()].map(({kind,tex,items,n,i})=>{
 const pos=new Float32Array(n*3),color=new Uint8Array(n*3),uv=new Float32Array(n*2),index=new Uint32Array(i)
 const finishes=kind==='body'||kind==='side'?new Uint8Array(n):null
 let start=0,j=0
 for(const p of items){
 finishes?.fill(finishId(p.slot),start,start+p.vertices)
 let at=p.offset
 for(let v=start;v<start+p.vertices;v++,at+=16){
 pos[v*3]=-p.origin[0]-dv.getInt16(at,true)*.001-.025
 pos[v*3+1]=p.origin[2]+dv.getInt16(at+4,true)*.001-3.790
 pos[v*3+2]=p.origin[1]+dv.getInt16(at+2,true)*.001-6.245
 color.set(bytes.subarray(at+9,at+12),3*v)
 uv[2*v]=T.DataUtils.fromHalfFloat(dv.getUint16(at+12,true));uv[2*v+1]=T.DataUtils.fromHalfFloat(dv.getUint16(at+14,true))
 }
 for(let a=0;a<p.indices;a++,at+=p.indexBytes) index[j++]=start+(p.indexBytes===2?dv.getUint16(at,true):dv.getUint32(at,true))
 start+=p.vertices
 }
 const g=geo(pos,uv,color,index)
 if(finishes)g.setAttribute('finishCode',buf(finishes,1))
 return {kind,tex,g}
 })
}

// A gap between the attic wall and the underside of the crown exposed
// the navy section cut through the link balustrades. Close the return at
// the measured ends of the wall and gutter. The lead finish is inferred.
function gutterReturn(group,air){
 const g=new T.BoxGeometry(12.72,1.46,.092)
 g.translate(-.025,9.802,-5.28)
 const count=g.attributes.position.count
 g.setAttribute('finishCode',buf(new Uint8Array(count).fill(3),1))
 g.setAttribute('shellLight',buf(new Uint8Array(count*2).fill(156),2,true))
 const apron=mesh(group,g,paint(0x69747c))
 apron.name='Glassford Street · parapet return'
 air?.coat(apron.material,'body')
 apron.castShadow=apron.receiveShadow=true
}

// Addresses in the diffuse visibility bake follow decoded vertices,
// independent of network completion order. Leave pane colours intact.
async function visibility(){
 const r=await fetch(file('exterior-light.png'))
 if(!r.ok)throw Error('Missing exterior visibility')
 // The plane carries exactly two bytes for each opaque shell vertex.
 const size=458451*2
 const bytes=await readBytePlane(new Uint8Array(await r.arrayBuffer()),size)
 return bytes.subarray(0,size)
}

// Keep the same vertex and index addresses for the exterior light bake
// and arrival door cut. Retire the parked panel and only the backing
// triangles that enter the raised Adam and stepped Reception interiors.
const intrusions={
  navy:new Set([1166, 1176, 1177, 1178, 1213, 1215, 1216, 1246, 1276, 1353, 1354, 1355, 1356, 1357, 1358, 1359, 2572, 2576, 2578, 2594, 2598, 2602, 2606, 2610, 2611, 2615, 2616, 2621, 2630, 2631, 2710, 2714, 2720, 2721, 2723, 2724, 2725, 2726, 2747, 1576, 1577, 1578, 1579, 1580, 1581, 1582, 1583, 1584, 1585, 1586, 1587]),
  section_cut:new Set([860, 866, 871, 874, 880, 929, 930, 932, 934, 935, 936, 937, 938, 940, 943, 944, 945, 947, 948, 949, 951, 952, 956, 957, 958, 960, 961, 962, 963])
}
function openSections(g,primitives){
 const idx=g.index.array
 let j=0
 for(const p of primitives){
   if(p.tex||p.style==='pane'||p.rule.includes('saloon-state')&&!p.rule.includes('parked'))continue
   if(p.label==='section_south_wall'||p.label==='h_hall_window_lining')idx.fill(idx[j],j,j+p.indices)
   if(p.label==='section_navy_mass'){
     for(const t of intrusions[p.slot]??[]){
       const i=j+3*t
       if(3*t>=p.indices)throw Error('Section backing changed')
       idx[i+2]=idx[i+1]=idx[i]
     }
   }
   j+=p.indices
 }
 if(j!==idx.length)throw Error('Unexpected cutaway geometry')
}

export async function outside(c,g,air){
 const chunks=['block','front','mast','crown']
 const [groups,front,light,order,sections,crest]=await Promise.all([
   Promise.all(chunks.map(k=>parts(c,k,p=>{
     if(p.rule.includes('saloon-state')&&!p.rule.includes('parked'))return air&&p.rule.includes('south-only')?'side':null
     if(k==='front'&&(p.label==='details_door_lanterns'||p.label==='details_door_lantern_emitters'))return null
     return p.style==='pane'?'pane':'body'
   }))),
   air?import('./frontage.js').then(f=>f.frontMaterials()):null,
   air?visibility():null,
   air?loadOrder():null,
   air?loadSections():null,
   air?loadCrest():null,
   air?.loadSky?.()
 ])
 let offset=0,facade,block,sideWall
 for(const [i,list] of groups.entries())for(const {kind,g:geometry} of list){
   if(kind==='side'){sideWall=geometry;continue}
   if(kind==='body'&&light){
     const next=offset+2*geometry.attributes.position.count
     if(next>light.length)throw Error('Incomplete exterior visibility')
     geometry.setAttribute('shellLight',buf(light.subarray(offset,next),2,true))
     offset=next
   }
   if(front&&chunks[i]==='front'){front.repair(geometry);restoreFans(geometry)}
   if(air&&chunks[i]==='front'&&kind==='body')restorePediment(geometry)
   if(crest&&chunks[i]==='mast'&&kind==='body')restoreCrest(geometry,crest)
   geometry.computeVertexNormals()
   const m=mesh(g,geometry,paint(0xffffff,{vertexColors:true}))
   m.userData.course=chunks[i]
   if(chunks[i]==='front'&&kind==='pane')m.name='Glassford Street · glazing'
   if(chunks[i]==='front'&&kind==='body'){facade=m;m.material.side=T.FrontSide}
   air?.coat(m.material,kind)
   if(air&&chunks[i]==='block'){
     courtFinish(m.material,kind)
     if(kind==='body')block=m
   }
   if(air&&(chunks[i]==='block'||chunks[i]==='crown'))partyStone(m.material,kind)
   if(chunks[i]==='front')front?.(m.material,kind)
   m.castShadow=m.receiveShadow=true
 }
 if(light&&offset!==light.length)throw Error('Unexpected exterior visibility version')
 gutterReturn(g,air)
 air?.measure?.(g)
 if(air){
   installOrder(facade,order,air,front,c.front.primitives)
   restoreFoundation(facade.geometry)
   fitFront(facade,c.front.primitives)
   g.add(serviceTrim())
   openSections(block.geometry,c.block.primitives)
   sideWall.computeVertexNormals()
   const {position}=sideWall.attributes
   const lightStrip=new Uint8Array(position.count*2)
   for(let i=0;i<position.count;i++){
     lightStrip[i*2]=Math.round(148+4.3*position.getY(i))
     lightStrip[i*2+1]=195
   }
   sideWall.setAttribute('shellLight',buf(lightStrip,2,true))
   const side=mesh(block,sideWall,block.material)
   side.name='Trades Hall · Saloon section'
   side.receiveShadow=side.castShadow=true
   roofCraft(block)
   return mountSections(block,sections)
 }
}


// Code and district data are only fetched when City is first opened.
export async function cityView(source,air,options){
 const {world}=await import('./world.js')
 return world(air,options)
}
