import {mountGrazers} from './uplights.js'
import * as T from './vendor/three.module.js'

// Glassford Street. The survey batch contains four plain, incomplete pipes.
// The September 2025 Ross elevation shows two ivory runs and two slender
// dark conductors. Retire only the former placeholder faces, keeping every
// original vertex and shellLight address in place for the entry animation.
function removePipes(g,primitives){
 let first=0
 for(const part of primitives){
   if(part.style==='pane'||part.label.startsWith('details_door_lantern'))continue
   if(part.label==='front_downpipes'){
     const end=first+part.vertices,src=g.index.array
     const keep=src.filter(i=>i<first||i>=end)
     if(src.length-keep.length!==part.indices)throw Error('Unexpected front pipe indices')
     g.setIndex(new T.BufferAttribute(keep,1))
     return
   }
   first+=part.vertices
 }
 throw Error('Missing front pipe group')
}

// Linear finish swatches. Share the front's daylight, weather and reveal
// shader and one shadow draw for all the fixings. Dull iron at the foot,
// warm off-white enamel above it, polished brass just at balcony height.
const paint=[7,201,180,144],ear=[7,163,140,111],oxide=[7,57,41,29]
const dark=[7,26,22,19],brass=[5,248,178,79],bronze=[5,136,80,31]

export function fitFront(facade,primitives){
 removePipes(facade.geometry,primitives)
 const xyz=[],normals=[],colours=[],finish=[],sky=[],indices=[]
 const n=new T.Vector3(),v=new T.Vector3(),axis=-.025
 const unit=new T.BoxGeometry()
 const tube=new T.CylinderGeometry(1,1,1,16,1,true)
 const bolt=new T.CylinderGeometry(.015,.015,.016,6).rotateX(-Math.PI/2)
 const boss=new T.LatheGeometry([
   [.048,-.036],[.058,-.031],[.068,-.018],[.069,.013],[.074,.017],
   [.074,.023],[.071,.026],[.056,.026],[.049,.023]
 ].map(([r,y])=>new T.Vector2(r,y)),14)
 const plate=new T.BoxGeometry(.077,.077,.019).rotateZ(Math.PI/4)
 function append(g,x,y,z,c,w=1,h=1,d=1){
   const offset=finish.length,{position,normal}=g.attributes
   for(let i=0;i<position.count;i++){
     v.fromBufferAttribute(position,i)
     xyz.push(x+v.x*w,y+v.y*h,z+v.z*d)
     n.fromBufferAttribute(normal,i).normalize()
     normals.push(n.x,n.y,n.z)
     finish.push(c[0])
     colours.push(c[1],c[2],c[3])
     const open=.63-.17*n.z+.15*n.y
     sky.push(Math.round(255*open),Math.round(255*(.65+.29*n.y)))
   }
   for(const i of g.index.array)indices.push(i+offset)
 }
 function box(x,y,z,w,h,d,c){append(unit,x,y,z,c,w,h,d)}
 function upright(x,z,base,top,r,c){
   append(tube,x,(base+top)*.5,z,c,r,top-base,r)
 }
 // Boss centres follow the photo relative to the plinth, string, return
 // and coping. Offset the lower pipes inwards 74 mm from the approximate
 // 6.25 m survey axis to clear the true projecting step in the string.
 for(const sign of [-1,1]){
   const x=axis+sign*6.176,z=-6.523
   upright(x,z,-3.797,-3.56,.055,oxide)
   upright(x,z,-3.57,7.065,.05,paint)
   upright(x,-6.42,7.145,9.073,.05,paint)
   append(boss,x,-3.56,z,ear)
   for(const top of [7.43,8.03])append(boss,x,top,-6.42,paint)
   for(const y of [-1.79,-.115,1.65,3.38,5.12,6.58]){
     append(boss,x,y,z,paint)
     const depth=y>6.36?-6.347:y<0?-6.312:-6.309
     box(x,y,z+.047,.185,.041,.024,ear)
     for(const edge of [-.093,.093]){
       // A diamond lug and a small hexagonal fastener on each side.
       const front=z+.032
       box(x+edge,y,(front+depth)*.5,.03,.033,depth-front,dark)
       append(plate,x+edge,y,front,ear)
       append(bolt,x+edge,y,front-.014,oxide)
     }
   }
   // Slim pinned lines in the inner returns, just behind the order.
   const cord=axis+sign*3.612
   upright(cord,-6.348,.826,6.44,.008,dark)
   for(let i=0;i<6;i++)box(cord,1.196+i*.951,-6.335,.055,.014,.056,oxide)
 }

 // The open rail is only a third of a metre above the slab. Its three
 // stanchions sit between the inner shafts, which close the ends.
 const rail=new T.CylinderGeometry(.026,.026,3.72,16).rotateZ(Math.PI/2)
 append(rail,axis,1.376,-6.836,brass)
 for(const x of [axis-1.5,axis,axis+1.5]){
   upright(x,-6.836,1.036,1.073,.045,bronze)
   upright(x,-6.836,1.067,1.376,.019,brass)
   upright(x,-6.836,1.335,1.363,.029,bronze)
 }

 // Both link windows have narrow fretwork below the sill. Keep the
 // backing solid with a raised lattice, avoiding cutout or alpha fringes.
 for(const sign of [-1,1]){
   const x=axis+4.892*sign
   box(x,.746,-6.465,1.17,.151,.019,oxide)
   for(const y of [.68,.812])box(x,y,-6.482,1.17,.019,.026,ear)
   for(const edge of [-.576,.576])box(x+edge,.746,-6.482,.018,.12,.026,ear)
   for(const slope of [-1,1]){
     const bar=new T.BoxGeometry(.013,.166,.009).rotateZ(slope*Math.PI/4)
     for(let i=-10;i<=10;i++)append(bar,x+i*.05,.746,-6.482-.003*slope,ear)
     bar.dispose()
   }
 }
 // The outer shutters are folded into the reveals. Follow the three
 // measured panel openings per leaf. Sweep a small ogee around each,
 // with a real mitre at every corner and a distinct normal on each lip.
 // X is distance from the door axis. The proud edge stays clear of the
 // moving glass doors. Batch the entire profile with the metalwork.
 function bead(sign,bottom,top){
   // Both panels are splayed. The near edges coincide, but the two
   // far stiles differ by 35 mm. Keep the bead proud of each face by
   // only 12 mm to avoid a broken silhouette on the way through.
   const slope=sign<0?.107:.037
   const outline=(inset,depth)=>{
     const corner=(y,z)=>[axis+sign*(.769-slope*(z+6.69)-depth),y,z]
     return [
       corner(bottom+inset,-6.687+inset),corner(top-inset,-6.687+inset),
       corner(top-inset,-6.189-inset),corner(bottom+inset,-6.189-inset)
     ]
   }
   let outer=outline(-.009,-.011)
   const tangent=new T.Vector3()
   for(const [inset,x] of [[-.008,.009],[-.005,.012],[.0,.012],[.004,.008],
                           [.008,.006],[.012,.007],[.018,.002],[.020,-.023]]){
     const inner=outline(inset,x)
     for(let j=0;j<4;j++){
       const k=(j+1)%4,b=finish.length
       v.set(...outer[j])
       n.set(...outer[k]).sub(v).cross(tangent.set(...inner[k]).sub(v)).normalize()
       n.multiplyScalar(-sign)
       for(const pt of [outer[j],outer[k],inner[k],inner[j]]){
         xyz.push(...pt);normals.push(n.x,n.y,n.z)
         finish.push(8);colours.push(214,201,182);sky.push(142,137)
       }
       if(sign<0)indices.push(b,b+1,b+2,b,b+2,b+3)
       else indices.push(b,b+2,b+1,b,b+3,b+2)
     }
     outer=inner
   }
 }
 for(const sign of [-1,1]){
   bead(sign,-2.514,-1.343)
   bead(sign,-3.093,-2.617)
   bead(sign,-3.561,-3.190)
 }
 mountGrazers(append)
 for(const shape of [bolt,boss,plate,rail,unit,tube])shape.dispose()
 const g=new T.BufferGeometry()
 g.setAttribute('position',new T.Float32BufferAttribute(xyz,3))
 g.setAttribute('normal',new T.Float32BufferAttribute(normals,3))
 g.setAttribute('color',new T.Uint8BufferAttribute(colours,3,true))
 g.setAttribute('finishCode',new T.Uint8BufferAttribute(finish,1))
 g.setAttribute('shellLight',new T.Uint8BufferAttribute(sky,2,true))
 // Mark only the detached fittings for reflected street light. The door
 // hardware in the original facade shares finish 5 with the rail.
 const uv=new Float32Array(2*finish.length)
 for(let i=0;i<finish.length;i++)uv[2*i]=-8
 g.setAttribute('uv',new T.BufferAttribute(uv,2))
 g.setIndex(indices)
 const mesh=new T.Mesh(g,facade.material)
 mesh.name='Glassford Street · rainwater pipes and balcony rail'
 mesh.receiveShadow=mesh.castShadow=true
 facade.add(mesh)
}
