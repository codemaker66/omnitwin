// Transfer the two local GLB performances between the supplied skeletons.
// They share bone names, handedness and parent-local axes, but rest arm
// abduction and hip heights differ. Transfer each bone's rotation relative
// to its own neutral frame, and scale excursions about the resting pelvis.
// Footwork then fits stance, cadence, and ankle roll to the receiving shoe.
import {AnimationClip,Quaternion,Vector3} from './vendor/three.module.js'

export function retarget(source,target){
 const idle=asset=>AnimationClip.findByName(asset.animations,'Idle')
 const neutral=(asset,key)=>{
    const track=idle(asset).tracks.find(t=>t.name===key)
    return track?new Quaternion().fromArray(track.values):
       asset.scene.getObjectByName(key.split('.')[0]).quaternion.clone()
 }
 const hips=asset=>asset.scene.getObjectByName('Hips').position.clone()
 const origin=hips(source),base=hips(target)
 const scale=base.y/origin.y
 if(!Number.isFinite(scale)||scale<=0)throw Error('Invalid hip calibration')
 const p=new Vector3(),q=new Quaternion()
 return ['Idle','Walk'].map(kind=>{
    const clip=AnimationClip.findByName(source.animations,kind).clone()
    for(const track of clip.tracks){
       const data=track.values
       if(track.name==='Hips.position'){
          for(let i=0;i<data.length;i+=3){
             p.fromArray(data,i).sub(origin).multiplyScalar(scale).add(base).toArray(data,i)
          }
       }else if(track.name.endsWith('.quaternion')){
          const delta=neutral(target,track.name).multiply(neutral(source,track.name).invert())
          for(let i=0;i<data.length;i+=4)q.fromArray(data,i).premultiply(delta).normalize().toArray(data,i)
       }else throw Error('Unexpected staff animation channel '+track.name)
    }
    return clip
 })
}

// A longer stride needs space beneath the skirt. Cut away only the
// concealed tops of the tights and flare the hem, staying pinned at the
// waist. Hold onto both bind geometries so a swap can be exactly reversed.
export function walkingCut(body){
 let jacket,tights
 body.traverse(o=>{
   if(o.isSkinnedMesh&&o.material.name==='Suit_Navy')jacket=o
   if(o.isSkinnedMesh&&o.material.name==='Tights')tights=o
 })
 if(!jacket||!tights)throw Error('Missing skirt pattern')
 const rest=jacket.geometry,stock=tights.geometry
 const smooth=t=>{t=Math.min(1,Math.max(0,t));return t*t*(3-2*t)}
 let flare,short
 return active=>{
    if(active&&!flare){
       flare=rest.clone()
       const a=flare.attributes.position
       for(let i=0;i<a.count;i++){
          const y=a.getY(i),z=a.getZ(i)
          if(y<.75&&z>0)a.setZ(i,z+.019*smooth((.742-y)/.14)*smooth((z-.01)/.077))
       }
       flare.computeVertexNormals()
       flare.computeBoundingSphere()
       short=stock.clone()
       const indices=stock.index.array,h=stock.attributes.position,out=[]
       for(let i=0;i<indices.length;i+=3){
          const a=indices[i],b=indices[i+1],c=indices[i+2]
          if(Math.max(h.getY(a),h.getY(b),h.getY(c))<=.695)out.push(a,b,c)
       }
       short.setIndex(out)
    }
    jacket.geometry=active?flare:rest
    tights.geometry=active?short:stock
 }
}
