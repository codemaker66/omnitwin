import {Box3,Vector3} from './vendor/three.module.js'
import {nearer} from './dressings.js'
import {hallFloor} from './floorSelection.js'
import {footprint} from './placement.js'

const bounds=new Box3(),point=new Vector3()

// The room has large, densely carved walls. Only run the existing triangle
// picker on meshes the finite segment can actually reach. The original
// chair meshes retain their identities even when a draw pass batches them.
function contact(mesh,cast,limit,any=false){
  if(!mesh.isMesh||mesh.isInstancedMesh||!mesh.material.visible||
     !mesh.layers.test(cast.layers))return limit
  const g=mesh.geometry
  if(!g.boundingBox)g.computeBoundingBox()
  bounds.copy(g.boundingBox).applyMatrix4(mesh.matrixWorld)
  const ray=cast.ray
  if(!bounds.containsPoint(ray.origin)&&(!ray.intersectBox(bounds,point)||
      point.distanceToSquared(ray.origin)>limit*limit))return limit
  return nearer(mesh,cast,limit,any)
}

// Stop at the first solid fixture. Shadows and guides have separate layers.
// Allow the floor surface to coincide with the requested placement point.
function blocked(root,cast,limit){
  if(!root.visible||root.userData.furnishing||root.isInstancedMesh)return false
  if(contact(root,cast,limit,true)<limit)return true
  for(const child of root.children)if(blocked(child,cast,limit))return true
  return false
}

// The cast and scene must use the same frame's world matrices. Distances are
// measured from the eye. Placement requires exposed boards, including when
// looking down between the legs of a table or through an open chair back.
export function walkPick(grand,cast,reach=5){
  if(!grand?.ready||grand.t<1||!grand.root.visible||!grand.form.visible)return null
  const {origin,direction}=cast.ray
  let distance=Math.min(reach,cast.far)+1e-8
  if(!(distance>cast.near))return null
  const floor=grand.floor??0
  let found=false,index=-1,slot=null
  if(direction.y<0){
    const t=(floor-origin.y)/direction.y
    if(t>=cast.near&&t<distance&&hallFloor(cast.ray.at(t,point))){
      found=true
      distance=t
    }
  }
  let i=0
  function consider(mesh){
    const t=contact(mesh,cast,distance)
    if(t>=distance)return
    distance=t
    index=i
    const chair=mesh.userData.dealSeat
    slot=Number.isInteger(chair)?chair:null
  }
  for(const group of grand.tables){
    if(group.visible)group.traverseVisible(consider)
    i++
  }
  if(!found&&index<0)return null
  if(blocked(grand.form,cast,distance-.001))return null
  const {x,y,z}=cast.ray.at(distance,point)
  if(index<0)return {kind:'floor',x,y:floor,z,distance}
  const owner=grand.layout[index]
  const item=slot===null?owner:owner?.seats[slot]
  if(!item)return null
  let seat=null
  if(item.category==='chair'&&!item.stacked){
    const b=footprint(owner)[slot===null?0:slot+1]
    seat={x:b.x,y:b.y,z:b.z,angle:Math.atan2(b.s,b.c),id:item.id,slug:item.slug,scale:item.scale}
  }
  return {kind:'item',x,y,z,distance,index,slot,item,id:item.id,seat}
}
