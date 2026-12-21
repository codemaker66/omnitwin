// The four columns share one measured profile and one draw call. The
// source elevation stays addressable by the original shell-light stream.
import * as T from './vendor/three.module.js'
import {readBytePlane} from './vendor/plane-image.js'
import {file} from './atelier.js'

function check(ok){
 if(!ok)throw Error('Invalid Ionic column data')
}
export function decodeOrder(data){
 const view=new DataView(data)
 check(data.byteLength>=8&&view.getUint32(0,true)===0x43495656&&view.getUint32(4,true)===0x00030001)
 let at=8
 function level(relief=false){
   check(at+8<=data.byteLength)
   const n=view.getUint32(at,true),count=view.getUint32(at+4,true)
   at+=8
   check(n>0&&n<65536&&count>0&&count%3===0&&at+18*n+count*2<=data.byteLength)
   const position=new Float32Array(3*n),normal=new Int8Array(3*n)
   const uv=new Float32Array(2*n)
   const finish=new Uint8Array(n),light=new Uint8Array(2*n)
   for(let i=0;i<n;i++,at+=18){
     let len=0
     for(let j=0;j<3;j++){
       const x=view.getFloat32(at+4*j,true),v=view.getInt8(at+12+j)
       check(Math.abs(x)<(relief?7.2:j===1?2.70:.52))
       position[3*i+j]=x
       normal[3*i+j]=v
       len+=v*v
     }
     uv[2*i+1]=position[3*i+1]+(relief?0:3.6885)
     check(len>15800&&len<16500)
     light[2*i]=view.getUint8(at+15)
     light[2*i+1]=view.getUint8(at+16)
     finish[i]=view.getUint8(at+17)
     check(finish[i]===1||finish[i]===11||finish[i]===12)
   }
   const indices=new Uint16Array(count)
   for(let i=0;i<count;i++,at+=2){
     indices[i]=view.getUint16(at,true)
     check(indices[i]<n)
   }
   const g=new T.BufferGeometry()
   g.setAttribute('position',new T.BufferAttribute(position,3))
   g.setAttribute('normal',new T.BufferAttribute(normal,3,true))
   g.setAttribute('shellLight',new T.BufferAttribute(light,2,true))
   g.setAttribute('finishCode',new T.BufferAttribute(finish,1))
   g.setAttribute('uv',new T.BufferAttribute(uv,2))
   g.setIndex(new T.BufferAttribute(indices,1))
   g.computeBoundingSphere()
   return g
 }
 const levels=[level(),level(),level(true)]
 check(at===data.byteLength)
 return levels
}

export async function loadOrder(){
 const res=await fetch(file('ionic.png'))
 if(!res.ok)throw Error('Ionic columns unavailable')
 const length=1419686
 const raw=await readBytePlane(new Uint8Array(await res.arrayBuffer()),length)
 return decodeOrder(raw.buffer.slice(0,length))
}

function removeOriginal(g,primitives){
 // Select by part identity. Never clip the adjoining lintels or the
 // pediment. The new window tracery uses the same addresses as before.
 const mask=new Uint8Array(g.attributes.position.count)
 let start=0,parts=0
 for(const part of primitives){
   if(part.style==='pane'||part.label.startsWith('details_door_lanterns')||part.label==='details_door_lantern_emitters')continue
   if(/^(ent_roundel_(front|return)|link_griffin_panel)_[NS]$/.test(part.label)||
      /^(col_(plinth|base|shaft)|cap_(volutes|abacus|neck))_(S2|S1|N1|N2)$/.test(part.label)){
     mask.fill(1,start,start+part.vertices)
     parts++
   }
   start+=part.vertices
 }
 check(parts===32&&mask.length===128278)
 const src=g.index.array,kept=new Uint32Array(src.length)
 let cursor=0
 for(let i=0;i<src.length;i+=3){
   const a=src[i],b=src[i+1],c=src[i+2]
   check(mask[a]===mask[b]&&mask[b]===mask[c])
   if(!mask[a]){kept[cursor++]=a;kept[cursor++]=b;kept[cursor++]=c}
 }
 check(src.length-cursor===(44719+5082)*3)
 g.setIndex(new T.BufferAttribute(kept.subarray(0,cursor),1))
}

export function installOrder(facade,[near,far,reliefs],air,front,primitives){
 removeOriginal(facade.geometry,primitives)
 const material=new T.MeshStandardMaterial({color:0xb9ab95,roughness:.78})
 material.defines={...material.defines,VENVIEWER_IONIC:1}
 air.coat(material,'body')
 front(material,'body')
 const lod=new T.LOD()
 lod.name='Glassford Street · Ionic columns'
 lod.position.set(0,3.6885,-6.836)
 for(const [i,g] of [near,far].entries()){
   const m=new T.InstancedMesh(g,material,4)
   for(const [j,x] of [3.038,2.123,-2.173,-3.088].entries()){
     m.setMatrixAt(j,new T.Matrix4().makeTranslation(x,0,0))
   }
   m.computeBoundingSphere()
   m.castShadow=m.receiveShadow=true
   m.visible=i===0
   lod.addLevel(m,i?73:0,i ? .12 : 0)
 }
 // Raycaster normally traverses the children a second time, including
 // the hidden level. Only the visible profile should respond to picking.
 lod.raycast=function(ray,hits){
   this.levels[this.getCurrentLevel()].object.raycast(ray,hits)
   return false
 }
 const panels=new T.Mesh(reliefs,material)
 panels.name='Glassford Street · griffins and rosettes'
 panels.castShadow=panels.receiveShadow=true
 facade.add(lod,panels)
}
