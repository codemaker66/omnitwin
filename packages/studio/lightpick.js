// Select the actual metalwork of a chandelier and give small lights a
// forgiving target. Visible gaps between arms belong to the scene below.
// The dimensions and positions come from the same inventory as the renderer.
import {Box3,Raycaster,Vector3} from './vendor/three.module.js'
import {fixtures} from './fixtures.js'
import {nearer} from './dressings.js'

const box=new Box3(),point=new Vector3(),centre=new Vector3(),radius=new Vector3()
const pointer=new Vector3(),projected=new Vector3(),probe=new Raycaster()
function onStage(d){
 return d?.t>=.99&&d.root.visible&&d.form.visible
}
function mounted(d,f,layers){
 if(f.kind==='pendant'&&d.pendants&&!d.pendants.visible)return false
 if(!f.wall)return true
 const [x,z]=f.wall
 if(!x&&!z)return true
 // Follow actual cutaway layer masks, even during orbit and reverse views.
 return d.form.children.some(m=>{
   const wall=m.userData.wall
   return wall&&Math.abs(wall[0]-x)<.001&&Math.abs(wall[1]-z)<.001&&m.visible&&m.layers.test(layers)
 })
}
function blocked(d,cast,limit){
 let hit=false
 d.form.traverseVisible(m=>{
   if(!hit&&m.isMesh&&nearer(m,cast,limit,true)<limit)hit=true
 })
 return hit
}
function position(d,f){
 // The exploded levels translate whole rooms. Their survey frame is unchanged.
 radius.fromArray(f.r)
 if(radius.lengthSq()===0)return false // panel-only circuit
 // For a hanging light we already tested the arms and each lamp. Keep
 // only a small central target around its stem, so a table or curtain
 // framed by the branches can still be selected through them.
 if(f.kind==='pendant'&&d.pendants)radius.multiplyScalar(.18)
 centre.fromArray(f.p).applyMatrix4(d.form.matrixWorld)
 box.min.copy(centre).sub(radius)
 box.max.copy(centre).add(radius)
 return true
}
// The main Grand Hall fitting has a second tier over a metre above the
// lower bulbs. Pick chains, scrolls and stems by their actual silhouette,
// avoiding one giant invisible box across the room.
function hanging(d,cast,list){
 let distance=Infinity
 d.pendants.traverseVisible(m=>{
   if(m.isMesh)distance=nearer(m,cast,distance)
 })
 if(!Number.isFinite(distance)||blocked(d,cast,distance-.01))return -1
 d.form.worldToLocal(cast.ray.at(distance,point))
 let which=-1,best=Infinity
 for(let i=0;i<list.length;i++){
   const f=list[i]
   if(f.kind!=='pendant')continue
   const sq=(f.p[0]-point.x)**2+(f.p[2]-point.z)**2
   if(sq<best){best=sq;which=i}
 }
 return which
}
export function hitLamp(d,cast,camera,width,height,touch=false){
 if(!onStage(d))return -1
 const list=fixtures[d.id]
 if(!list?.length)return -1
 const ray=cast.ray
 if(d.pendants?.visible){
   const index=hanging(d,cast,list)
   if(index>=0)return index
 }
 // Compare misses in CSS pixels so the additional target does not grow on zoom.
 ray.at(1,pointer).project(camera)
 let direct=Infinity,miss=(touch?18:10)**2,hit=-1
 for(let i=0;i<list.length;i++){
   const f=list[i]
   if(!position(d,f))continue
   projected.copy(centre).project(camera)
   if(projected.z< -1||projected.z>1)continue
   if(ray.intersectBox(box,point)){
     const distance=point.distanceTo(ray.origin)
     if(distance<cast.near||distance>cast.far||distance>=direct||!mounted(d,f,cast.layers))continue
     // Leave room for the lip of a shade, metal cap or brass grille.
     if(blocked(d,cast,distance-.03))continue
     direct=distance
     hit=i
   }else if(direct===Infinity){
     const error=((pointer.x-projected.x)*width*.5)**2+((pointer.y-projected.y)*height*.5)**2
     if(error>=miss||!mounted(d,f,cast.layers))continue
     // Give small sconces a useful touch area. Check both the visible centre
     // and the actual tap so the target cannot extend through a foreground object.
     probe.near=cast.near;probe.far=cast.far;probe.layers.mask=cast.layers.mask
     probe.ray.origin.copy(ray.origin)
     probe.ray.direction.subVectors(centre,ray.origin).normalize()
     if(!probe.ray.intersectBox(box,point))continue
     const distance=point.distanceTo(ray.origin)
     if(distance<cast.near||distance>cast.far||blocked(d,probe,distance-.03)||blocked(d,cast,distance-.22))continue
     miss=error
     hit=i
   }
 }
 return hit
}
// Return a visible centre in canvas pixels. A hidden or obstructed fixture
// still has a keyboard control in the room's lighting panel.
export function lampAnchor(d,index,camera,width,height){
 const f=fixtures[d?.id]?.[index]
 if(!f||!onStage(d)||!position(d,f))return null
 projected.copy(centre).project(camera)
 if(Math.abs(projected.x)>1||Math.abs(projected.y)>1||Math.abs(projected.z)>1)return null
 const xy=[(1+projected.x)*width*.5,(1-projected.y)*height*.5]
 const cast=new Raycaster()
 cast.setFromCamera(projected,camera)
 return hitLamp(d,cast,camera,width,height)===index?xy:null
}
