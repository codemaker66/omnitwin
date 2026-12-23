// Optional event furniture for the approach. The threshold itself belongs
// to the façade mesh (front_entrance_furniture, stone_ashlar). Nothing here
// changes that mesh, the survey or the venue's door/clearance records.
import * as T from './vendor/three.module.js'
import {lightDressing} from './entranceLight.js'

export const doorway=Object.freeze({x:-.025,y:-3.79,z:-7.257})
const {sin,cos,PI}=Math,turn=2*PI
const v=(...p)=>new T.Vector3(...p)
const colour=hex=>new T.Color(hex)
const gold=0xc09451,edging=0xe5bf78,patina=0x57422b

// Three batches for the woven runner, brass sign and contact shadow.
class Batch {
  constructor(){this.xyz=[];this.rgb=[];this.indices=[];this.normal=[]}
  vertex(p,c,shade=1,n){
    const i=this.xyz.length/3
    this.xyz.push(p.x,p.y,p.z)
    this.rgb.push(c.r*shade,c.g*shade,c.b*shade)
    this.normal.push(n?.x||0,n?.y||0,n?.z||0)
    return i
  }
  tri(a,b,c){this.indices.push(a,b,c)}
  quad(a,b,c,d){this.tri(a,b,c);this.tri(c,d,a)}
  // The source normal is important on the radial profiles and rolled rims.
  primitive(geometry,hex,matrix){
    const {position,normal}=geometry.attributes
    const offset=this.xyz.length/3
    const c=colour(hex),p=v(),n=v(),nm=new T.Matrix3().getNormalMatrix(matrix)
    for(let i=0;i<position.count;i++)this.vertex(p.fromBufferAttribute(position,i).applyMatrix4(matrix),
      c,1,n.fromBufferAttribute(normal,i).applyNormalMatrix(nm))
    if(geometry.index)for(const i of geometry.index.array)this.indices.push(i+offset)
    else for(let i=0;i<position.count;i++)this.indices.push(i+offset)
  }
  box(x,y,z,w,h,d,hex){
    this.primitive(cube,hex,new T.Matrix4().makeScale(w,h,d).setPosition(x,y,z))
  }
  rod(a,b,r,hex,n=6){
    const dir=v().subVectors(b,a),length=dir.length()
    const q=new T.Quaternion().setFromUnitVectors(up,dir.normalize())
    if(!tubes.has(n))tubes.set(n,new T.CylinderGeometry(1,1,1,n,1,false))
    this.primitive(tubes.get(n),hex,new T.Matrix4().compose(a.clone().lerp(b,.5),q,v(r,length,r)))
  }
  lathe(x,y,z,profile,hex,n=24){
    const g=new T.LatheGeometry(profile.map(([r,h])=>new T.Vector2(r,h)),n)
    this.primitive(g,hex,new T.Matrix4().makeTranslation(x,y,z))
  }
  geometry(){
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(this.xyz,3))
    g.setAttribute('color',new T.Float32BufferAttribute(this.rgb,3))
    g.setIndex(this.indices)
    g.computeVertexNormals()
    const ns=g.attributes.normal
    for(let i=0;i<this.normal.length;i+=3){
      const x=this.normal[i],y=this.normal[i+1],z=this.normal[i+2]
      if(x||y||z)ns.setXYZ(i/3,x,y,z)
    }
    g.computeBoundingBox()
    g.computeBoundingSphere()
    return g
  }
}
const cube=new T.BoxGeometry(1,1,1),tubes=new Map(),up=v(0,1,0)

// Feather the contact shadow under the foot of the welcome board.
function contact(batch,x,z,r,depth){
  const n=18,c=colour(0x261a12),y=.003
  const centre=batch.vertex(v(x,y,z),c)
  batch.fade=[1]
  let first
  for(const [k,power] of [[.33,.87],[.63,.38],[1,0]]){
    const row=batch.xyz.length/3
    for(let i=0;i<n;i++){
      const a=i*turn/n,j=(i+1)%n
      batch.vertex(v(x+r*k*sin(a),y,z+depth*k*cos(a)),c)
      batch.fade.push(power)
      if(first===undefined)batch.tri(centre,row+i,row+j)
      else batch.quad(first+i,row+i,row+j,first+j)
    }
    first=row
  }
}

function carpet({cloth,brass}){
  // A flat woven run with individually modelled double selvedges,
  // over the pavement only. Stop just short of the actual stone step.
  cloth.box(0,.009,1.187,1.49,.016,2.35,0x691a2a)
  cloth.box(0,.017,1.186,1.398,.004,2.308,0x892638)
  for(const side of [-1,1]){
    cloth.box(side*.705,.019,1.186,.017,.005,2.32,0xd5a465)
    cloth.box(side*.654,.021,1.185,.008,.005,2.24,0xc58c48)
    cloth.box(0,.021,1.185+side*1.12,1.313,.005,.009,0xc58c48)
    const z=1.185+side*1.158
    brass.rod(v(-.72,.022,z),v(.72,.022,z),.009,gold,10)
    for(const sx of [-1,1]){
      const p=v(.602*sx,.022,1.185+side*1.066),c=colour(0xdba560)
      const row=cloth.xyz.length/3
      for(let i=0;i<4;i++)cloth.vertex(p.clone().add(v(.025*sin(i*PI/2),0,.042*cos(i*PI/2))),c)
      cloth.quad(row,row+1,row+2,row+3)
    }
  }
}

// Brass strokes are geometry, not a remote typeface or screen-space label.
// Seen from the front, increasing local X is to the reader's right.
const lettering=[
 [[0,1],[.2,0],[.5,.52],[.8,0],[1,1]],
 [[1,1],[0,1],[0,0],[1,0],null,[0,.51],[.81,.51]],
 [[0,1],[0,0],[1,0]],
 [[1,.86],[.79,1],[.35,1],[.06,.79],[0,.5],[.06,.21],[.35,0],[.79,0],[1,.14]],
 [[.5,1],[.18,.91],[0,.63],[0,.37],[.18,.09],[.5,0],[.82,.09],[1,.37],[1,.63],[.82,.91],[.5,1]],
 [[0,0],[0,1],[.5,.43],[1,1],[1,0]]
]
function welcomeBoard({cloth,brass,shade},x,z){
  // A freestanding arched panel on an oval cast base.
  contact(shade,x,z,.358,.309)
  brass.lathe(x,0,z,[[.234,0],[.235,.035],[.221,.057],[.16,.069],[.065,.083],
    [.051,.131],[.021,.157],[.021,.563],[.056,.584],[.056,.626]],gold)
  brass.lathe(x,.17,z,[[.021,0],[.03,.011],[.03,.026],[.021,.038]],patina)
  const arch=(batch,r,y,depth,offset,tint)=>{
    const path=new T.Shape()
    path.moveTo(-r,y);path.lineTo(r,y);path.lineTo(r,1.128)
    path.absarc(0,1.128,r,0,PI,false);path.closePath()
    const g=new T.ExtrudeGeometry(path,{depth,bevelEnabled:false,steps:1,curveSegments:14})
    batch.primitive(g,tint,new T.Matrix4().makeTranslation(x,0,z+offset))
  }
  arch(brass,.315,.535,.04,-.02,edging)
  arch(cloth,.302,.55,.011,.02,0x123e33)
  arch(brass,.279,.579,.005,.031,gold)
  arch(cloth,.275,.583,.005,.036,0x123c32)
  const line=(x0,y0,x1,y1,r=.003)=>brass.rod(v(x+x0,y0,z+.046),v(x+x1,y1,z+.046),r,edging,4)
  const stroke=(points,x0,y0,w,h,r)=>{
    let last
    for(const a of points){
      if(last&&a)line(x0+last[0]*w,y0+last[1]*h,x0+a[0]*w,y0+a[1]*h,r)
      last=a
    }
  }
  for(const [i,k] of [0,1,2,3,4,5,1].entries())stroke(lettering[k],-.224+i*.066,.854,.048,.092,.0033)
  // A small interlocking TH cipher, high in the arch.
  line(-.097,1.239,.097,1.239,.007)
  line(0,1.239,0,1.101,.008)
  line(-.063,1.202,-.063,1.028,.007)
  line(.063,1.202,.063,1.028,.007)
  line(-.065,1.102,.065,1.102,.006)
  line(-.091,.737,.091,.737,.0029)
  stroke([[0,.5],[.5,1],[1,.5],[.5,0],[0,.5]],-.018,.717,.036,.04,.003)
}

export function welcomeDoor(entrance){
  const group=new T.Group()
  group.name='Glassford Street · event welcome'
  group.position.set(doorway.x,doorway.y,doorway.z)
  group.rotation.y=PI
  const batches={cloth:new Batch(),brass:new Batch(),shade:new Batch()}
  carpet(batches)
  welcomeBoard(batches,-2.369,1.52)
  const make=(name,mat,shadow=true,layer=0)=>{
    const batch=batches[name],g=batch.geometry()
    if(batch.fade){
      const rgba=[]
      for(let i=0;i<batch.fade.length;i++)rgba.push(batch.rgb[i*3],batch.rgb[i*3+1],batch.rgb[i*3+2],batch.fade[i])
      g.setAttribute('color',new T.Float32BufferAttribute(rgba,4))
    }
    const m=new T.Mesh(g,mat)
    m.layers.set(layer)
    m.name='Event welcome · '+name
    m.castShadow=m.receiveShadow=shadow
    group.add(m)
    return mat
  }
  const finish=(roughness,metalness)=>new T.MeshStandardMaterial({roughness,metalness,vertexColors:true})
  const cloth=make('cloth',finish(.87,.018))
  const brass=make('brass',finish(.295,.74))
  if(entrance){
    lightDressing(cloth,entrance,false)
    lightDressing(brass,entrance,true)
  }
  make('shade',new T.MeshBasicMaterial({vertexColors:true,transparent:true,opacity:.71,depthWrite:false}),false,4)
  group.userData.tune=night=>{
    const dusk=Number.isFinite(night)?Math.max(0,Math.min(1,night)):0
    brass.emissive.setRGB(.044*dusk,.023*dusk,.007*dusk)
  }
  group.userData.kind='temporary-event-dressing'
  group.userData.dispose=()=>{
    for(const child of group.children){child.geometry.dispose();child.material.dispose()}
    group.clear()
  }
  group.userData.tune(0)
  return group
}
