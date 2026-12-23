import {laneRelief,deliverySill} from './deliveryCourt.js'
import {cityAssembly} from './cityAssembly.js'
import {roofShading} from './roofShading.js'
import * as T from './vendor/three.module.js'
import {json,file} from './atelier.js'
import {districtBlocks} from './cityBlocks.js'
import {terrainSampler,skylineMesh} from './skyline.js'
import {streetLamps} from './lamplight.js'
import {welcomeDoor} from './portal.js'
import {partition} from './partition.js'
import {avenue,streetsTexture} from './avenue.js'

const bounds=([a,b,c,d])=>new T.Box3(new T.Vector3(a,-32,b),new T.Vector3(c,91,d)).expandByScalar(.0001)
function distanceTo([x0,z0,x1,z1]){
  return Math.hypot(Math.max(x0,0,-x1),Math.max(z0,0,-z1))
}

// Merge only static, opaque triangles in the district's local coordinates.
// Compare every attribute, including flat normals, corner wear and cutaway
// data. Numerically identical +0 and -0 face normal components may share.
// Compact into the disposable cell's own arrays, then copy once into a page.
function packCell(mesh){
 const g=mesh.geometry,attrs=g.attributes
 const count=attrs.position.count,xyz=attrs.position.array
 if(g.index||!count||count%3)throw Error('Expected district triangle soup')
 g.computeBoundingBox()
 const box=g.boundingBox
 const trim=attrs.blockDetail?.array
 if(trim)box.min.y-=1.1 // the cutaway can lower a cornice below the pavement
 const words=Object.values(attrs).map(a=>{
   const v=a.array
   if(a.count!==count||!(v instanceof Float32Array||v instanceof Uint8Array))throw Error('District attribute format')
   return {array:v instanceof Float32Array&&a!==attrs.normal?new Uint32Array(v.buffer,v.byteOffset,v.length):v,size:a.itemSize}
 })
 const n=2**Math.ceil(Math.log2(2*count)),slots=new Uint32Array(n),mask=n-1
 const ids=count<65535?new Uint16Array(count):new Uint32Array(count)
 const runs=[]
 let vertices=0,start=0,skip=false
 for(let i=0;i<count;i++){
    // Runs are triangle-aligned. Roof furniture and trims have type -2.
    if(trim&&i%3===0&&skip!==(trim[i*4+2]<-1.5)){
       if(!skip)runs.push(start,i)
       skip=!skip;start=i
    }
    let h=Math.imul((xyz[i*3]*1000)|0,73856093)^Math.imul((xyz[i*3+1]*1000)|0,19349663)^Math.imul((xyz[i*3+2]*1000)|0,83492791)
    h=(h^(h>>>16))&mask
    probe:while(slots[h]){
       const reuse=slots[h]-1
       for(let j=0;j<words.length;j++){
          const {array,size}=words[j]
          for(let k=0;k<size;k++)if(array[reuse*size+k]!==array[i*size+k]){
             h=(h+1)&mask;continue probe
          }
       }
       break
    }
    if(!slots[h]){
       if(vertices!==i)for(let j=0;j<words.length;j++){
          const {array,size}=words[j]
          for(let k=0;k<size;k++)array[vertices*size+k]=array[i*size+k]
       }
       slots[h]=++vertices
    }
    ids[i]=slots[h]-1
 }
 if(!skip)runs.push(start,count)
 g.dispose()
 return {attrs,ids,vertices,box,runs,base:0,mask:0}
}

// Each page has one set of vertex buffers and one dynamic index buffer.
// Camera motion only changes the submitted index prefix when a cell enters,
// leaves or changes detail. No mesh rebuilds on an orbit of resident cells.
export function districtPage(group,material,name,receiveShadow=false){
 const cells=new Set()
 let mesh=null,dirty=false,credit
 function add(source){
    credit??=source.userData.credit
    const cell=packCell(source)
    cells.add(cell);dirty=true
    return cell
 }
 function remove(cell){if(cells.delete(cell))dirty=true}
 function release(){
    if(mesh){group.remove(mesh);mesh.geometry.dispose();mesh=null}
 }
 function assemble(){
    dirty=false
    if(!cells.size){release();return}
    let verts=0,total=0
    const box=new T.Box3()
    for(const c of cells){
       box.union(c.box)
       const shift=verts-c.base
       // Translate once when page membership changes. Most visibility
       // changes can then use a single typed-array copy per active cell.
       if(verts+c.vertices>=65535&&c.ids instanceof Uint16Array)c.ids=new Uint32Array(c.ids)
       if(shift)for(let j=0;j<c.ids.length;j++)c.ids[j]+=shift
       c.base=verts;verts+=c.vertices;total+=c.ids.length
    }
    const g=new T.BufferGeometry()
    const first=cells.values().next().value
    for(const key of Object.keys(first.attrs)){
       const a=first.attrs[key],size=a.itemSize
       const data=new a.array.constructor(verts*size)
       for(const c of cells){
          const attr=c.attrs[key],end=c.vertices*size,start=c.base*size
          data.set(attr.array.subarray(0,end),start)
          // Residents keep views into the page, not second CPU copies.
          attr.array=data.subarray(start,start+end)
          attr.count=c.vertices
       }
       g.setAttribute(key,new T.BufferAttribute(data,size,a.normalized))
    }
    g.boundingBox=box;g.boundingSphere=box.getBoundingSphere(new T.Sphere())
    const idx=verts<65535?new Uint16Array(total):new Uint32Array(total)
    let offset=0
    for(const c of cells){idx.set(c.ids,offset);offset+=c.ids.length}
    g.setIndex(new T.BufferAttribute(idx,1).setUsage(T.DynamicDrawUsage))
    release()
    mesh=new T.Mesh(g,material)
    mesh.name=name;mesh.receiveShadow=receiveShadow
    if(credit)mesh.userData.credit=credit
    group.add(mesh)
 }
 function commit(frustum){
    let changed=dirty
    if(dirty)assemble()
    if(!mesh)return
    for(const c of cells){
       const mode=frustum&&frustum.intersectsBox(c.box)?(c.full===false?1:2):0
       if(c.mask!==mode){c.mask=mode;changed=true}
    }
    if(!changed)return
    const g=mesh.geometry,index=g.index,dest=index.array
    let offset=0
    for(const c of cells){
       if(c.mask===0)continue
       const {ids,runs}=c
       if(c.mask===2||runs[0]===0&&runs[1]===ids.length){
          dest.set(ids,offset);offset+=ids.length
       }else for(let r=0;r<runs.length;r+=2){
          for(let j=runs[r];j<runs[r+1];j++)dest[offset++]=ids[j]
       }
    }
    mesh.visible=offset>0
    g.setDrawRange(0,offset)
    index.clearUpdateRanges()
    if(offset){index.addUpdateRange(0,offset);index.needsUpdate=true}
 }
 function dispose(){release();cells.clear();dirty=false}
 return {add,remove,commit,dispose}
}

export async function world(air,{redraw,software,onIssue,profile}){
 const [city,rawRelief,field,shade]=await Promise.all([json('district/near'),json('district/terrain'),streetsTexture(),roofShading()])
 const cityDir={value:new T.Vector2(0,-1)},level={value:1}
 const relief=laneRelief(rawRelief),height=terrainSampler(relief)
 const root=new T.Group(),core=new T.Group(),far=new T.Group()
 const welcome=welcomeDoor(air.entrance)
 const blocks=districtBlocks(city,air,cityDir,level,{height,tileSize:software?64:48})
 const terrain=avenue(relief,air,field,welcome,null,blocks.shopLights)
 const lamps=await streetLamps(height,height,{footprints:blocks.footprints,cityDir,level})
 const sill=deliverySill(air)
 root.add(terrain,core,far,welcome,lamps,sill)
 const assembly=cityAssembly(root,field,shade.field,air.clock)
 const settings={town:true,skyline:true,streets:true,lanterns:true,reception:true,cutaway:true}
 // Preserve each cell's independent cutaway and visibility, but draw the
 // common material once. Only cells able to enter the fine LOD get trims.
 const stone=blocks.material
 const near=districtPage(core,stone,'Merchant City · sandstone and lead',true)
 const pieces=blocks.tiles.map(t=>{
   const radius=distanceTo(t.bounds)
   const cell=near.add(blocks.build(t,radius<97))
   cell.full=radius<39
   return {radius,cell,box:bounds(t.bounds)}
 })
 const distant=new T.MeshStandardMaterial({roughness:.91,vertexColors:true,side:T.DoubleSide})
 air.coat(distant,'city')
 distant.defines={...distant.defines,GLASGOW_SKYLINE:1}
 distant.customProgramCacheKey=()=> 'skyline-air-19'
 shade.mount(terrain.material,true);shade.mount(distant);shade.mount(stone)
 assembly.mount(terrain.material,'street')
 assembly.mount(distant,'far')
 assembly.mount(stone,'near')
 // Keep replacements local to the affected quadrant when the stream changes.
 const pages=Array.from({length:4},(_,i)=>districtPage(far,distant,'Glasgow · skyline '+i))
 const cells=relief.tiles.map(t=>({...t,box:bounds(t.bounds),radius:distanceTo(t.bounds),
   page:pages[+(t.x>=0)+2*(t.z>=0)],inView:false})).filter(t=>t.radius<500)
 const frustum=new T.Frustum(),pv=new T.Matrix4(),wanted=[]
 let active=false,disposed=false,streetNight=-1,warned=false,refresh=true,scheduled=false
 const stream=partition({
   read:async(t,signal)=>{
     if(!/^district\/sky-\d-\d\.json$/.test(t.file))throw Error('Invalid landscape address')
     const response=await fetch(file(t.file),{signal})
     if(!response.ok)throw Error('Missing '+t.id)
     return response.json()
   },
   attach(data,t){return {page:t.page,cell:t.page.add(skylineMesh(data,distant))}},
   release({page,cell}){page.remove(cell)},
   problem(key,error){
     console.warn('Skyline',key,error)
     if(!warned){warned=true;onIssue('Part of the skyline couldn’t open. Switch the skyline off and on to retry.')}
   },
   // Several responses in the same frame need just one render request.
   redraw(){if(active&&!scheduled){scheduled=true;redraw()}},
   limit:software?3:6,retain:software?6:12
 })
 function pause(){
    stream.seek([])
    for(const p of pages)p.commit(null)
    scheduled=false
 }
 function show(on){
    if(disposed)return
    active=on;refresh=true
    if(!active)pause()
    else{warned=false;stream.retry()}
 }
 function layers(changes){
    if(disposed)return
    Object.assign(settings,changes)
    shade.layers(settings)
    if(air.townLight)air.townLight.value=Number(settings.town)
    core.visible=settings.town
    far.visible=settings.skyline&&settings.town
    lamps.visible=settings.lanterns&&settings.town
    welcome.visible=settings.reception
    const fields=terrain.userData.settings
    fields.blocksOn.value=+core.visible;fields.streetsOn.value=+settings.streets
    if(!far.visible)pause()
    warned=false;stream.retry();refresh=true
    redraw()
 }
 function update(cam,zoom,night,focus,approach=null){
    if(!active)return
    scheduled=false
    // Once the eye is *inside* Virginia Place, return the flanking
    // tenements to their real height. There is no foreground to cut away.
    const eye=cam.position,ease=T.MathUtils.smoothstep
    const lane=ease(eye.z,19.2,23)*(1-ease(eye.z,26.3,31.5))*
      (1-ease(Math.abs(eye.x+3.2),1.9,4.4))*(1-ease(eye.y,1,8))
    // The wide dolly threads the surveyed gap. Leave both flanks intact.
    level.value=approach==='street'?0:(approach||settings.cutaway?ease(zoom,.28,.88)*(1-lane):0)
    if(streetNight!==night){
      streetNight=night;welcome.userData.tune(night);lamps.userData.tune(night)
    }
    welcome.visible=settings.reception&&zoom>.38
    // Street pools should survive the pull back to District, including dusk.
    lamps.visible=settings.lanterns&&settings.town
    if(!core.visible)return
    pv.multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse)
    // Capture samples jitter by a fraction of a pixel. Conservatively widen
    // the CPU selection by just over one 4K pixel on each side.
    if(focus)for(let i=0;i<16;i+=4){pv.elements[i]*=.9992;pv.elements[i+1]*=.9988}
    frustum.setFromProjectionMatrix(pv)
    if(far.visible){
      let changed=refresh
      for(const t of cells){
         const visible=frustum.intersectsBox(t.box)
         if(t.inView!==visible){changed=true;t.inView=visible}
      }
      if(changed){
         refresh=false;wanted.length=0
         for(const t of cells)if(t.inView){
            // First fill holes closest to the hall, then the central sightline.
            t.rank=t.radius+.28*Math.abs(t.x*cityDir.value.y-t.z*cityDir.value.x)
            wanted.push(t)
         }
         wanted.sort((a,b)=>a.rank-b.rank)
         stream.seek(wanted)
         if(profile)stream.ready().then(ok=>{
           if(ok&&active)console.info('Glasgow skyline '+JSON.stringify(stream.stats()))
         })
      }
      for(const p of pages)p.commit(frustum)
    }
    // Hysteresis now changes just the triangle selection, never the solids.
    for(const {radius,cell,box} of pieces){
       const detailed=cell.full
       cell.full=radius<39||zoom>(detailed?.31:.45)&&
          (detailed||frustum.intersectsBox(box))&&radius<(detailed?119:97)
    }
    near.commit(frustum)
 }
 async function ready(){
    const ok=await stream.ready()
    // A still can await the last response without another animation frame.
    if(ok&&active&&far.visible)for(const p of pages)p.commit(frustum)
    return ok
 }
 function dispose(){
    if(disposed)return
    disposed=true;active=false
    stream.dispose()
    near.dispose()
    for(const p of pages)p.dispose()
    stone.dispose();distant.dispose()
    welcome.userData.dispose();lamps.userData.dispose()
    sill.geometry.dispose();sill.material.dispose()
    terrain.geometry.dispose();terrain.material.dispose()
    assembly.dispose();field.dispose();shade.dispose?.()
    root.clear()
 }
 function overture(t){
    assembly.set(t)
    const play=t>=.90&&t<6.32
    lamps.visible=settings.lanterns&&settings.town&&(!play||t>5.96)
    sill.visible=!play||t>3.6
    if(play&&t<5.4)welcome.visible=false
 }
 root.userData={cityDir,level,layers,update,show,ready,dispose,overture,stats:stream.stats}
 return root
}
