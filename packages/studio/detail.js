import {BufferGeometry,BufferAttribute} from './vendor/three.module.js'

// Screen-error levels for the heaviest static furniture batches only. These
// distances are in venue metres, including the pendant assemblies. Cutaway
// walls, emissive channels, animated cloth and inspection rays keep the
// original topology. A proxy shares every source attribute with its master.
const widths=[0,.008,.016,.032]
const prototypes=new WeakMap(),roomGroups=new WeakMap(),dirty=new WeakSet()
const keep=k=>k===6||k===7||k===15||k===17

function* cluster(base,width){
 const p=base.attributes.position.array,k=base.attributes.kind.array
 const count=k.length,ix=base.index.array
 const span=2**Math.ceil(Math.log2(count*1.5)),mask=span-1
 const bins=new Int32Array(span),keys=new Float64Array(span),ids=new Uint32Array(count)
 const scale=1/width
 // Merge vertices only within a single 3D cell and material. Retain the
 // original source vertex nearest the cell centre, including its normals.
 // Linear probing resolves hash collisions. The selected mesh batches fall
 // within ±65 m on each axis, even for the finest 8 mm grid.
 const dist=new Float32Array(span)
 for(let i=0,j=0;i<count;i++,j+=3){
   if(keep(k[i]))continue
   if((i&2047)===2047)yield
   const u=p[j]*scale,v=p[j+1]*scale,w=p[j+2]*scale
   const x=Math.round(u),y=Math.round(v),z=Math.round(w)
   const material=k[i]
   const key=((x*16384+y)*16384+z)*256+material
   let at=(Math.imul(x,73856093)^Math.imul(y,19349663)^Math.imul(z,83492791)^Math.imul(material,271397041))&mask
   while(bins[at]&&keys[at]!==key)at=(at+1)&mask
   const d=(u-x)*(u-x)+(v-y)*(v-y)+(w-z)*(w-z)
   if(!bins[at]||dist[at]>d){keys[at]=key;bins[at]=i+1;dist[at]=d}
   ids[i]=at
 }
 // The furthest corners of a cell could be sqrt(3) widths apart.
 // Leave isolated outliers intact so no local move exceeds one width.
 for(let i=0,j=0;i<count;i++,j+=3){
   if((i&8191)===8191)yield
   const target=keep(k[i])?i:bins[ids[i]]-1
   const a=target*3,dx=p[j]-p[a],dy=p[j+1]-p[a+1],dz=p[j+2]-p[a+2]
   ids[i]=dx*dx+dy*dy+dz*dz<=width*width?target:i
 }
 const reduced=new ix.constructor(ix.length)
 let size=0
 for(let i=0;i<ix.length;i+=3){
   if((i&32767)===0)yield
   const a=ids[ix[i]],b=ids[ix[i+1]],c=ids[ix[i+2]]
   if(a===b||b===c||a===c)continue
   reduced[size++]=a;reduced[size++]=b;reduced[size++]=c
 }
 if(size===0||size>ix.length*.9)return base
 const g=new BufferGeometry()
 for(const key in base.attributes)g.setAttribute(key,base.attributes[key])
 g.boundingSphere=base.boundingSphere
 g.setIndex(new BufferAttribute(reduced.slice(0,size),1))
 return g
}

function groups(d){
 let batches=roomGroups.get(d.tables)
 if(!batches){
    batches=[]
    for(const root of [...d.tables,d.ceremony,d.pendants]){
      if(!root)continue
      for(const mesh of root.children){
        const g=mesh.geometry
        if(mesh.name==='Garden roses'||!g?.attributes.kind||g.attributes.uv||!g.index||g.index.count<48000||!g.boundingSphere)continue
        let family=prototypes.get(g)
        if(!family){family=[g];prototypes.set(g,family)}
        batches.push({root,mesh,family,level:0})
      }
    }
    roomGroups.set(d.tables,batches)
 }
 return batches
}
// Idle-only work. Build just the requested levels once per prototype, with
// cancellation points inside large batches. A missed deadline always renders
// the original model. The active render path only selects available indices.
const queue=[]
function schedule(){
 if(typeof requestIdleCallback==='function')requestIdleCallback(processOne,{timeout:500})
 else setTimeout(processOne,20)
}
function processOne(idle){
 const stop=performance.now()+Math.min(2.5,Math.max(.45,idle?.timeRemaining()??1.5))
 const {family,level,task}=queue[0]
 do{
   const step=task.next()
   if(step.done){
     family[level]=step.value
     queue.shift();break
   }
 }while(performance.now()<stop)
 if(queue.length)schedule()
}
function request(family,level){
 if(family[level]===undefined){
   family[level]=null
   queue.push({family,level,task:cluster(family[0],widths[level])})
   if(queue.length===1)schedule()
 }
 // A finer ready proxy is safe while a coarser level is still queued.
 while(!family[level])level--
 return family[level]
}

export function withDetail(rooms,camera,height,active,draw){
 const swaps=[]
 // Project against the near edge of each batch, including its current
 // position, assembly scale, floor offset and lens. Separate transition
 // thresholds avoid rapid switching near a tier boundary.
 const focal=camera.projectionMatrix.elements[5]*height*.5,m=camera.matrixWorldInverse.elements
 try{
   for(const d of rooms)if(d.form.visible){
     for(const b of groups(d)){
       const {root,mesh,family}=b
       if(!root.visible||!mesh.visible)continue
       const {radius,center:c}=family[0].boundingSphere
       const s=root.scale.x,r=root.rotation.y,cos=Math.cos(r)*s,sin=Math.sin(r)*s
       const x=root.position.x+c.x*cos+c.z*sin,y=d.root.position.y+root.position.y+s*c.y,z=root.position.z+c.z*cos-c.x*sin
       const near=-(m[2]*x+m[6]*y+m[10]*z+m[14])-radius*s
       const ppm=near>camera.near?focal*s/near:Infinity
       while(b.level>0&&ppm*widths[b.level]>.78)b.level--
       while(b.level<3&&ppm*widths[b.level+1]<.72)b.level++
       if(!b.level)continue
       const proxy=request(family,b.level)
       if(!active||proxy===family[0])continue
       swaps.push(b)
       mesh.geometry=proxy
     }
   }
   if(swaps.length)dirty.add(camera)
   return draw(!active&&dirty.delete(camera))
 }finally{
    // Picking, contact refresh, still integration and 4K use the masters.
    for(const b of swaps)b.mesh.geometry=b.family[0]
 }
}

// Reflections have their own viewpoint, pixel density and hysteresis. Only
// borrow a coarser proxy once its projected cell is below 0.65 reflection
// pixels. Leave the master and the active main view LOD exactly as found.
export function withReflectionDetail(rooms,camera,height,draw){
 if(!rooms)return draw()
 const swaps=[],m=camera.matrixWorldInverse.elements
 const focal=camera.projectionMatrix.elements[5]*height*.5
 try{
   for(const d of rooms)if(d.form.visible){
     for(const b of groups(d)){
       const {root,mesh,family}=b
       if(!root.visible||!mesh.visible)continue
       const {radius,center:c}=family[0].boundingSphere
       const w=mesh.matrixWorld.elements
       const x=w[0]*c.x+w[4]*c.y+w[8]*c.z+w[12]
       const y=w[1]*c.x+w[5]*c.y+w[9]*c.z+w[13]
       const z=w[2]*c.x+w[6]*c.y+w[10]*c.z+w[14]
       const scale=mesh.matrixWorld.getMaxScaleOnAxis()
       const near=-(m[2]*x+m[6]*y+m[10]*z+m[14])-radius*scale
       const ppm=near>camera.near?focal*scale/near:Infinity
       let level=b.mirrorLevel??0
       while(level>0&&ppm*widths[level]>.65)level--
       while(level<3&&ppm*widths[level+1]<.56)level++
       b.mirrorLevel=level
       if(!level)continue
       const proxy=request(family,level)
       if(proxy.index.count>=mesh.geometry.index.count)continue
       swaps.push([mesh,mesh.geometry])
       mesh.geometry=proxy
     }
   }
   return draw()
 }finally{for(const [mesh,prior] of swaps)mesh.geometry=prior}
}
