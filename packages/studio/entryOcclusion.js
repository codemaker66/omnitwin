import * as T from './vendor/three.module.js'

// Sparse contact irradiance sampled in the fitted foyer and stair at full scale.
// A 6³ brick has a single-voxel apron on each face for continuous trilinear
// reconstruction. Brick 0 is white. All dimensions and offsets are in metres.
export const entryOcclusionGLSL=`
uniform highp sampler3D entryPages;
uniform highp sampler3D entryField;
uniform float entryStrength;
float entryOcclusion(vec3 world,vec3 normal){
 if(entryStrength<=0.)return 1.;
 // Sample slightly into free space rather than the back of an abutting panel.
 vec3 q=(world+normal*.008+vec3(3.3,4.,6.2))*80.;
 // Snap addresses only (not the reconstruction coordinate) at exact cell
 // boundaries. A scanned flat rail at x=-1.658 aligns with a brick face.
 vec3 cell=floor((q+.001)/6.);
 if(any(lessThan(cell,vec3(0.)))||any(greaterThanEqual(cell,vec3(88.,84.,240.))))return 1.;
 vec3 page=floor(texelFetch(entryPages,ivec3(cell),0).rgb*255.+.5);
 vec3 st=(page*8.+(q-cell*6.)+1.)/vec3(352.,352.,320.);
 float visibility=texture(entryField,st).r;
 return mix(1.,visibility,entryStrength);
}`
let pending
function volume(array,size,format,filter){
 const v=new T.Data3DTexture(array,...size)
 v.format=format;v.magFilter=v.minFilter=filter
 v.internalFormat=format===T.RGBFormat?'RGB8':'R8'
 v.generateMipmaps=false;v.unpackAlignment=1
 v.needsUpdate=true
 return v
}
const indexSize=[88,84,240],fieldSize=[352,352,320]
const split=88*84*240*3,total=split+352*352*320
async function load(){
 const response=await fetch(new URL('./assets/entry-contact.glb',import.meta.url))
 if(!response.ok||!response.body)throw Error('Entrance lighting file unavailable')
 const blob=await response.blob()
 const header=new DataView(await blob.slice(0,20).arrayBuffer())
 const start=header.getUint32(12,true)+28
 if(header.getUint32(0,true)!==0x46546c67||header.getUint32(4,true)!==2||header.getUint32(8,true)!==blob.size||
    start>=blob.size||start>4096)throw Error('Invalid light field')
 const {buffers}=JSON.parse(await blob.slice(20,start-8).text())
 const length=buffers[0].byteLength
 if(!(length>0&&length<=blob.size-start&&length>blob.size-start-4))throw Error('Invalid light field size')
 const reader=blob.slice(start,start+length).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
 const data=new Uint8Array(total)
 let cursor=0
 try{
  while(true){
   const {value,done}=await reader.read()
   if(done)break
   if(cursor+value.length>total)throw Error('Invalid entrance lighting size')
   data.set(value,cursor)
   cursor+=value.length
  }
 }finally{await reader.cancel()}
 if(cursor!==total)throw Error('Incomplete entrance lighting data')
 return {
  entryPages:{value:volume(data.subarray(0,split),indexSize,T.RGBFormat,T.NearestFilter)},
  entryField:{value:volume(data.subarray(split),fieldSize,T.RedFormat,T.LinearFilter)},
  entryStrength:{value:.82}
 }
}
function neutral(){
 return {
  entryPages:{value:volume(new Uint8Array(3),[1,1,1],T.RGBFormat,T.NearestFilter)},
  entryField:{value:volume(new Uint8Array([255]),[1,1,1],T.RedFormat,T.LinearFilter)},
  entryStrength:{value:0}
 }
}
// Share one immutable upload across the foyer and stair material variants.
export async function loadEntryOcclusion(maxSize=Infinity){
 if(maxSize<352||typeof DecompressionStream==='undefined')return neutral()
 try{return await (pending??=load())}
 catch(error){
  pending=null
  console.warn('Using analytic entrance shading.',error)
  return neutral()
 }
}