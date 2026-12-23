// The local T-697 details3 arms3 sculpt, prior to the 54 mm voxel export.
// Photographic reconstruction with inferred backs and fine carving. The
// 242,864 source faces are reduced by topology-preserving quadric collapse,
// with normal splits at 50 degrees and two 128-ray visibility integrals
// against the resulting stone group and pedestal. No photographic pixels.
import {BufferAttribute} from './vendor/three.module.js'
import {file} from './atelier.js'
import {readBytePlane} from './vendor/plane-image.js'

const count=12062,faces=22500
const bytes=8+8*count+6*faces
function check(ok){
 if(!ok)throw Error('Invalid Trades Hall crest geometry')
}

export async function loadCrest(){
 const res=await fetch(file('crest.png'))
 if(!res.ok)throw Error('Trades Hall crest unavailable')
 const data=await readBytePlane(new Uint8Array(await res.arrayBuffer()),bytes)
 const head=new DataView(data.buffer,data.byteOffset,8)
 check(head.getUint32(0)===0x56564331&&head.getUint16(4,true)===count&&head.getUint16(6,true)===faces)

 // Coordinates in signed 1/16384 m increments about the survey datum.
 // Read separate byte lanes so the transport remains endian independent.
 const xyz=new Float32Array(3*count),light=new Float32Array(2*count)
 const metre=i=>((data[i]|(data[i+count]<<8))<<16>>16)/16384
 for(let v=0;v<count;v++){
   const i=8+v
   const u=metre(i),depth=metre(i+2*count),height=metre(i+4*count)
   check(Math.abs(u)<1.68&&depth>.05&&depth<.61&&height>-.94&&height<.74)
   xyz[3*v]=-u-.025
   xyz[3*v+1]=height+12.21
   xyz[3*v+2]=depth-6.245
   light[2*v]=data[i+6*count]/255
   light[2*v+1]=data[i+7*count]/255
 }
 const start=8+8*count,index=new Uint16Array(3*faces)
 let v=0
 for(let k=0;k<index.length;k++){
   v=(v+data[start+k]+(data[start+k+index.length]<<8))&65535
   check(v<count)
   index[k]=v
 }
 return {xyz,light,index}
}

export function restoreCrest(g,crest){
 // Keep the 43 spare addresses unused. The pole, collar, stays, bearings
 // and every subsequent offset into the building light bake stay intact.
 const {position,finishCode,uv}=g.attributes
 const original=g.index.array
 check(position.count===13609&&original.length===29514&&
   finishCode.getX(0)===10&&finishCode.getX(12104)===10&&finishCode.getX(12105)===8)
 position.array.set(crest.xyz)
 uv.array.set(crest.light)
 const indices=new Uint32Array(crest.index.length+original.length-24294)
 indices.set(crest.index)
 indices.set(original.subarray(24294),crest.index.length)
 g.setIndex(new BufferAttribute(indices,1))
}

