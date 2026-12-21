import {InstancedBufferAttribute,DynamicDrawUsage,Frustum,InstancedMesh,Matrix4} from './vendor/three.module.js'

// The final camera and the moving floor reflection borrow these drawables
// independently. Selection, captures, shadows and exports use originals.
const prepared=new WeakMap()
const frustum=new Frustum(),projection=new Matrix4(),inverse=new Matrix4(),local=new Matrix4()
const ignorePick=()=>{}

function eligible(o,layer=0){
 const m=o.material,g=o.geometry
 return o.isMesh&&!o.isInstancedMesh&&!o.isSkinnedMesh&&!o.morphTargetInfluences&&
   !o.children.length&&m?.type==='MeshStandardMaterial'&&m.vertexColors&&
   !m.transparent&&!m.map&&!m.alphaTest&&g?.attributes.kind&&g.index&&
   o.layers.isEnabled(layer)&&o.renderOrder===0
}

export function releaseBanquet(d){
 prepared.get(d)?.release()
}
export function prepareBanquet(d){
 if(!d.tables||d.tables.length<2||prepared.has(d))return
 const families=new Map()
 for(const table of d.tables)table.traverse(o=>{
   if(!eligible(o))return
   const key=(o.material.userData.family??o.material.id)+'/'+o.geometry.id
   if(!families.has(key))families.set(key,[])
   families.get(key).push(o)
 })
 const groups=[]
 for(const sources of families.values()){
   if(sources.length<2)continue
   const first=sources[0]
   const batch=new InstancedMesh(first.geometry,first.material,sources.length)
   batch.name='Banquet · camera pass'
   batch.visible=false
   batch.matrixAutoUpdate=false
   batch.frustumCulled=false // Each source is tested before joining.
   batch.raycast=ignorePick
   batch.receiveShadow=first.receiveShadow
   batch.castShadow=first.castShadow
   batch.instanceMatrix.setUsage(DynamicDrawUsage)
   if(first.material.userData.reveal){
     batch.instanceColor=new InstancedBufferAttribute(new Float32Array(sources.length*3),3).setUsage(DynamicDrawUsage)
   }
   groups.push({sources,batch,master:first.geometry,visible:[],counts:new Map(),mask:batch.layers.mask})
   d.form.add(batch)
 }
 if(!groups.length)return
 prepared.set(d,groups)
 // Instance buffers belong to this room. Materials and geometries are
 // borrowed and stay with the originals.
 d.root.addEventListener('removed',groups.release=function release(){
   d.root.removeEventListener('removed',release)
   for(const {batch} of groups){batch.removeFromParent();batch.dispose()}
   prepared.delete(d)
 })
}

function inForm(mesh,form){
 for(let p=mesh;p!==form;p=p.parent)if(!p?.visible)return false
 return true
}

function populate(group,form,active,layer){
 const {batch,sources,counts,visible}=group
 const material=batch.material
 // The same venue can appear at multiple stops. Its batch may already be
 // live for this draw, in which case its restoration list must stay intact.
 if(batch.visible||!material.visible)return
 // Use one persistent buffer per prototype. When tables straddle a LOD
 // threshold, instance the most common version and keep all others intact.
 let best=null,total=1
 counts.clear()
 visible.length=0
 for(const o of sources){
   if(!inForm(o,form)||!eligible(o,layer)||(o.material.userData.family??o.material.id)!==(material.userData.family??material.id)||
      o.receiveShadow!==batch.receiveShadow||o.castShadow!==batch.castShadow||
      (o.frustumCulled&&!frustum.intersectsObject(o)))continue
   const g=o.geometry,n=(counts.get(g)??0)+1
   counts.set(g,n)
   if(n>total){total=n;best=g}
   visible.push(o)
 }
 counts.clear()
 if(!best)return

 let count=0,changed=false,dynamic=false
 const values=batch.instanceMatrix.array
 for(const o of visible){
   if(o.geometry!==best)continue
   local.multiplyMatrices(inverse,o.matrixWorld)
   if(!(local.determinant()>0))continue
   // The upload is skipped for an unchanged room, including camera orbits.
   const at=count*16
   for(let j=0;j<16;j++){
     const v=Math.fround(local.elements[j])
     if(values[at+j]!==v){values[at+j]=v;changed=true}
   }
   if(batch.instanceColor){
     const v=o.material.userData.reveal
     const channel=batch.instanceColor.array,p=count*3
     if(channel[p]!==Math.fround(v.x)||channel[p+1]!==Math.fround(v.y)||channel[p+2]!==v.z){
       batch.instanceColor.setXYZ(count,v.x,v.y,v.z)
       dynamic=true
     }
   }
   visible[count++]=o
 }
 if(dynamic)batch.instanceColor.needsUpdate=true
 if(changed)batch.instanceMatrix.needsUpdate=true
 if(changed||count!==batch.count||batch.geometry!==best)batch.boundingSphere=null
 if(count<2)return
 batch.geometry=best
 batch.count=count
 group.mask=batch.layers.mask
 active.push(group)
 batch.layers.set(layer)
 for(let i=0;i<count;i++)visible[i].visible=false
 batch.visible=true
}

export function withBanquet(rooms,cam,draw,matricesReady=false,layer=0){
 if(!rooms||(layer!==0&&layer!==2)||!cam.layers.isEnabled(layer))return draw()
 const active=[]
 let ready=false
 try{
   for(const d of rooms){
     const groups=prepared.get(d)
     if(!groups||!d.root.visible||!d.form.visible)continue
     if(!ready){
       if(!matricesReady)cam.updateWorldMatrix(true,false)
       projection.multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse)
       frustum.setFromProjectionMatrix(projection,cam.coordinateSystem,cam.reversedDepth)
       ready=true
     }
     if(!matricesReady){
       d.form.updateWorldMatrix(true,false)
       for(const table of d.tables)if(table.visible)table.updateWorldMatrix(false,true)
     }
     inverse.copy(d.form.matrixWorld).invert()
     for(const group of groups)populate(group,d.form,active,layer)
   }
   return draw()
 }finally{
   for(const {batch,visible,master,mask} of active){
     batch.visible=false
     batch.layers.mask=mask
     for(let i=0;i<batch.count;i++)visible[i].visible=true
     if(batch.geometry!==master){batch.geometry=master;batch.boundingSphere=null}
   }
 }
}
