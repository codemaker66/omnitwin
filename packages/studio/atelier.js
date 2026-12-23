import {joineryMap} from './joinery.js'
import {adamPlate} from './craft/plate.js'
import * as T from './vendor/three.module.js'
// Avoid evaluating the entire renderer and shader graph in geometry workers.
let finishes
export const V=(...p)=>new T.Vector3(...p)
export const clamp=n=>Math.max(0,Math.min(n,1))
export const ease=n=>clamp(n)**2*(3-2*clamp(n))
export const mix=(a,b,t)=>a+(b-a)*t
export const file=key=>globalThis.roomSource?.(key)??'./assets/'+key
export const json=async key=>{const res=await fetch(file(key+'.json'));if(!res.ok)throw Error('Missing '+key);return res.json()}
export const extent=path=>[0,1].map(i=>[Math.min(...path.map(p=>p[i])),Math.max(...path.map(p=>p[i]))])
export const classes=['plaster','wood','oak','brass','stone','fabric','glass','light','ceramic','darkmetal','damask','boards','parquet','carpet','tiles','crystal','silver','alabaster','petal','blade','doorWood','doorBrass']
const cached=new Map(),inks=new Map()
function base(key,make){if(!cached.has(key))cached.set(key,make());return cached.get(key)}
const unit=new T.BoxGeometry(1,1,1),plane=new T.PlaneGeometry()
const temp=V(),normal=V(),quat=new T.Quaternion(),scale=V(),axis=V(0,1,0),mat=new T.Matrix4(),nmat=new T.Matrix3(),org=V()
const translate=(p,w,h,l,ry=0)=>mat.compose(org.fromArray(p),quat.setFromAxisAngle(axis,ry),scale.set(w,h,l))
export class Cabinet{
 constructor(d){this.d=d;this.packs=new Map();this.wall(0,0);this.total=0}
 wall(x=0,z=0){this.out=[x,z]}
 box(p,size,c,m,ry=0){this.add(unit,c,m,translate(p,...size,ry))}
 ball(p,r,c,m,s=10){
 const g=base('s'+s,()=>new T.SphereGeometry(1,s,Math.max(4,Math.floor(s*.6))))
 this.add(g,c,m,translate(p,...r))
 }
 rod(a,b,r,c,m,s=8,r2=r){
 const l=temp.fromArray(b).sub(org.fromArray(a)).length()
 if(l<1e-6||r+r2<=0)return
 const ratio=r>0?+(r2/r).toFixed(5):0
 const g=base('r'+s+'-'+ratio,()=>new T.CylinderGeometry(ratio,1,1,s))
 quat.setFromUnitVectors(axis,temp.divideScalar(l).multiplyScalar(r?1:-1))
 this.add(g,c,m,mat.compose(org.fromArray(a).lerp(temp.fromArray(b),.5),quat,scale.set(r||r2,l,r||r2)))
 }
 path(p,r,c,m,s){for(let i=1;i<p.length;i++)this.rod(p[i-1],p[i],r,c,m,s)}
 geo(g,c,m){this.add(g,c,m,null)}
 image(p,w,h,name,ry=0,c=0xffffff,rx=0){
 mat.compose(org.fromArray(p),quat.setFromEuler(new T.Euler(rx,ry,0,'YXZ')),scale.set(w,h,1))
 this.add(plane,c,'plaster',mat,name)
 }
 add(g,c,m='plaster',tr=null,name=''){
 const tag=classes.indexOf(m)
 if(m==='doorWood'||m==='doorBrass')name=joineryMap
 if(m==='damask')name='windows-damask.png'
 const key=this.out.join('/')+'|'+name+'|'+(m==='light'||m==='glass'?'lit':'opaque')
 if(!this.packs.has(key))this.packs.set(key,{out:this.out,name,cast:m!=='glass'&&m!=='light',xyz:[],rgb:[],norm:[],uv:[],type:[],index:[]})
 const dest=this.packs.get(key),{xyz,rgb,norm,uv,type,index}=dest
 if(!g.attributes.normal)g.computeVertexNormals()
 const a=g.attributes.position,n=g.attributes.normal,v=g.attributes.uv,col=g.attributes.color,start=type.length
 if(!inks.has(c))inks.set(c,new T.Color(c))
 const color=inks.get(c)
 if(tr)nmat.getNormalMatrix(tr)
 for(let i=0;i<a.count;i++){
 temp.fromBufferAttribute(a,i);normal.fromBufferAttribute(n,i)
 if(tr){temp.applyMatrix4(tr);normal.applyNormalMatrix(nmat)}
 xyz.push(temp.x,temp.y,temp.z);norm.push(normal.x,normal.y,normal.z)
 if(col)rgb.push(color.r*col.getX(i),color.g*col.getY(i),color.b*col.getZ(i))
 else rgb.push(color.r,color.g,color.b)
 if(v&&name)uv.push(v.getX(i),v.getY(i))
 type.push(tag<0?0:tag)
 }
 if(g.index){for(const ix of g.index.array)index.push(ix+start)}else{for(let i=0;i<a.count;i++)index.push(start+i)}
 this.total+=(g.index?.count??a.count)/3
 }
 // Geometry production may run in a worker. Material creation remains on
 // the render thread where the live light, window and stage uniforms live.
 geometry(){
 const results=[]
 for(const [id,b] of this.packs){
 const g=new T.BufferGeometry()
 for(const [key,arr,size] of [['position',b.xyz,3],['normal',b.norm,3],['color',b.rgb,3],['kind',b.type,1],['uv',b.uv,2]])if(arr.length)g.setAttribute(key,new T.Float32BufferAttribute(arr,size))
 g.setIndex(b.index)
 if(!b.xyz.every(Number.isFinite)||!b.norm.every(Number.isFinite))throw Error('Nonfinite geometry '+this.d.id+' '+id)
 g.computeBoundingSphere()
 const {out,name,cast}=b
 this.packs.delete(id)
 results.push({name,cast,out,g})
 }
 return results
 }
 static async attach(d,parent,results){
 const {skin,loadMap}=await (finishes??=import('./finish.js'))
 const maps=await Promise.all(results.map(r=>r.name?loadMap(r.name):null))
 for(const [i,{g,cast,out}] of results.entries()){
 // The pack key already separates glass and emitters from solid work.
 // Use that immutable classification before per-pass shadow overrides.
 const o=new T.Mesh(g,skin(d,maps[i],out,parent===d.pendants,cast))
 o.layers.enable(2);o.castShadow=cast;o.receiveShadow=true;o.userData.wall=out
 parent.add(o)
 }
 }
 async finish(parent){
 await Cabinet.attach(this.d,parent,this.geometry())
 return this.total
 }
}
export function section(d,p){
 const path=p||d.path
 return new T.Shape(path.map(([x,z])=>new T.Vector2(x,-z)))
}
export function floor(T,b,d){
 if(d.id==='stairs')return
 const shape=section(d,d.id==='robert-adam'?adamPlate(d.path):d.path),y=d.floor
 const m=new T.ExtrudeGeometry(shape,{depth:.24,bevelEnabled:false}).rotateX(-Math.PI/2).translate(0,y-.003,0)
 m.translate(0,-.24,0)
 b.geo(m,0xb89468,'stone')
 b.geo(new T.ExtrudeGeometry(shape,{depth:.046,bevelEnabled:false}).rotateX(-Math.PI/2).translate(0,y-.286,0),0x895529,'brass')
 if(d.id==='robert-adam')return
 const [kind,c]=({saloon:['parquet',0xba8650],lady:['carpet',0x83a9aa],deacon:['carpet',0x256887],north:['carpet',0x868982],south:['carpet',0x767672],foyer:['tiles',0xd2a457],reception:['boards',0x854630],'grand-hall':['boards',0xb4763e]})[d.id]||['boards',0x98603b]
 b.geo(new T.ShapeGeometry(shape).rotateX(-Math.PI/2).translate(0,y,0),c,kind)
}
export function measured(d){
 const [[a,b],[f,g]]=extent(d.landing?[...d.path,...d.landing]:d.path)
 Object.assign(d,{x:(a+b)/2,z:(f+g)/2,w:b-a,l:g-f,h:d.ceiling-d.floor,root:new T.Group(),form:new T.Group(),ink:new T.Group(),stage:{value:1},glow:{value:0}})
 d.root.add(d.ink,d.form);d.tables=[]
 return d
}
