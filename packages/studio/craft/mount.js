// Mounts for the exploded model only. The section outlines and stair cut
// come from makeContext. The decorative joinery is part of the display.
const brass=0xd9ac60, light=0xffde9b, dark=0x162b29
const edgeProfile=[
 // Offset, height below the drawing, upper colour, metal, lower colour.
 // The deep green rebate separates the paper from the two brass fillets.
 [0,0,0x223e37],[.087,.018,light,1],[.127,.018,brass,1],
 [.165,-.014,0x40584c],[.177,-.047,0x264539],[.177,-.09,0x1e352b],
 [.155,-.113,0x0f221d],[.155,-.146,light,1],[.18,-.167,brass,1,0xad7741],
 [.18,-.222,0x213b33],[.148,-.243,0x23473e,0,0x10211e],
 [.148,-.45,0x0f1d1a],[.123,-.473,0xc28f4f,1],[.123,-.505,0x162826],
 [.086,-.54,0x0c1615],[.045,-.56,dark],[0,-.56]
]

function runs(loop,fn){
 for(let i=0;i<loop.length;i++)fn(loop[i],loop[(i+1)%loop.length],i)
}

// A mitred section follows the returns of the portico. A scaled duplicate
// of the outline would turn the shallowest of those returns inside out.
function corners(loop){
 const normal=[]
 runs(loop,([x,z],[u,v])=>{
 const d=Math.hypot(u-x,v-z)
 normal.push([(z-v)/d,(u-x)/d])
 })
 return loop.map(([x,z],i)=>{
 const [a,b]=normal[(i+loop.length-1)%loop.length],[c,d]=normal[i]
 const w=1+a*c+b*d
 return (r,h)=>[x+r*(a+c)/w,h,z+r*(b+d)/w]
 })
}

function ribbon(T){
 const p=[],rgb=[],index=[],c=new T.Color()
 function face(a,b,d,e,upper,lower=upper){
 const n=p.length/3
 p.push(...a,...b,...d,...e)
 for(const col of [upper,lower,upper,lower]){
 c.setHex(col)
 rgb.push(c.r,c.g,c.b)
 }
 index.push(n,n+1,n+2,n+2,n+1,n+3)
 }
 function lid(path,height,tint){
 const n=p.length/3
 c.setHex(tint)
 const loop=path.map(([x,z])=>{
 p.push(x,height,z);rgb.push(c.r,c.g,c.b)
 return new T.Vector2(x,-z)
 })
 for(const [a,b,d] of T.ShapeUtils.triangulateShape(loop,[]))index.push(n+a,n+b,n+d)
 }
 function geometry(){
 const g=new T.BufferGeometry()
 g.setAttribute('position',new T.Float32BufferAttribute(p,3))
 g.setAttribute('color',new T.Float32BufferAttribute(rgb,3))
 g.setIndex(index);g.computeVertexNormals()
 return g
 }
 return {face,lid,geometry}
}

// Interpretive draughting on the mount only. The troughs, piers and returns
// come from the level tracings. Tint the measured landing and a few connecting
// passages, with the 4- and 8-riser sections registered in section-r2. These
// washes have no edges in the building model and are not assertions of access.
function circulation(level,wash,flight){
 const bay=(x,z,u,v,t)=>wash([[x,z],[u,z],[u,v],[x,v]],t)
 if(level===0){
  // G.22 to G.18, along the long wall west of the Reception Room.
  bay(-14.81,1.05,-12.315,18.56,1)
  flight(-14.71,-12.335,4.993,6.012,4)
  flight(-14.765,-13.615,-1.341,-3.391,8)
 }else if(level===1){
  // Stair 5 landing and F.16. The well itself is cut out of the mount.
  wash([[2.945,6.443],[-2.955,6.443],[-2.955,6.363],[-5.905,6.363],[-5.905,7.863],[-2.995,7.863],[-2.995,8.153],[2.945,8.153]],1)
  wash([[2.945,6.755],[6.456,6.755],[6.456,10.79],[3.847,10.79],[3.847,8.153],[2.945,8.153]],1)
  flight(-15.03,-14.03,-2.373,-4.393,8)
 }else{
  // Cross-hatch the central projected span between the paired returns.
  // This is a section convention, not a proposed room or an extra floor.
  bay(-4.72,-5.303,4.726,5.292,2)
 }
}

// A single print in the coordinates of the model. The baked coverage is
// mipmapped and anisotropic, including the metre scale and fine line work.
function drawing(T,plate,sheet,level,base){
 const p=plate.attributes.position
 plate.computeBoundingBox()
 const {min,max}=plate.boundingBox
 const width=864,s=(width-2)/(max.x-min.x),height=Math.ceil((max.z-min.z)*s)+2
 const ox=min.x-1/s,oz=min.z-1/s
 for(let i=0;i<p.count;i++)plate.attributes.uv.setXY(i,(p.getX(i)-ox)*s/width,(p.getZ(i)-oz)*s/height)
 const area=width*height,ink=new Uint8Array(area),print=new Uint8Array(area*4)
 const section=new Uint8Array(area)
 // Scanline fill works for the stepped walls as well as convex shapes.
 function wash(loop,tone){
  const limits=loop.map(([,z])=>(z-oz)*s-.5)
  const end=Math.min(height,Math.ceil(Math.max(...limits)))
  for(let j=Math.max(0,Math.ceil(Math.min(...limits)));j<end;j++){
   const cross=[]
   runs(loop,([x,z],[u,v],i)=>{
    const a=limits[i],b=limits[(i+1)%loop.length]
    if((a>j)!==(b>j))cross.push(Math.round((x+(u-x)*(j-a)/(b-a)-ox)*s))
   })
   cross.sort((a,b)=>a-b)
   for(let k=0;k+1<cross.length;k+=2)section.fill(tone,j*width+Math.max(0,cross[k]),j*width+Math.min(width,cross[k+1]))
  }
 }
 // Apply the darkest print at junctions rather than accumulating a dark
 // puddle where short runs share an endpoint.
 function stroke(loop,feather,dx,dz,power,amount){
  runs(loop,([x,z],[u,v])=>{
   const ax=(x+dx-ox)*s-.5,ay=(z+dz-oz)*s-.5
   const ab=(u-x)*s,ac=(v-z)*s,r=feather*s
   const k=1/Math.max(.001,ab*ab+ac*ac)
   const i0=Math.max(0,Math.floor(ax+Math.min(0,ab)-r)),i1=Math.min(width-1,Math.ceil(ax+Math.max(0,ab)+r))
   const j0=Math.max(0,Math.floor(ay+Math.min(0,ac)-r)),j1=Math.min(height-1,Math.ceil(ay+Math.max(0,ac)+r))
   for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
    const a=i-ax,b=j-ay,t=Math.min(1,Math.max(0,(a*ab+b*ac)*k))
    const ex=a-t*ab,ez=b-t*ac,d2=ex*ex+ez*ez
    if(d2>r*r)continue
    const h=j*width+i,d=Math.sqrt(d2)/s,f=1-d/feather
    ink[h]=Math.max(ink[h],amount*(power===1?f:f*f))
   }
  })
 }
 function flight(x,u,z,v,n){
  for(let i=0;i<=n;i++){
   const a=z+(v-z)*i/n
   stroke([[x,a],[u,a]],.051,0,0,1,158)
  }
  stroke([[x,z],[u,z],[u,v],[x,v]],.06,0,0,1,180)
 }
 const texture=new T.DataTexture(print,width,height)
 texture.colorSpace=T.SRGBColorSpace
 texture.magFilter=T.LinearFilter;texture.minFilter=T.LinearMipmapLinearFilter
 texture.generateMipmaps=true;texture.anisotropy=8
 let stock
 function expose(rooms){
  if(!stock){
   circulation(level,wash,flight)
   const binding=corners(sheet[0])
   for(const [distance,value] of [[.195,151],[.33,94]]){
    const outline=binding.map(point=>{const [x,,z]=point(-distance,0);return [x,z]})
    stroke(outline,.069,0,0,1,value)
   }
   stroke(sheet[0],.135,0,0,1,191)
   for(const wall of sheet.slice(1)){
    stroke(wall,.82,.089,.12,2,105)
    stroke(wall,.24,.014,.021,2,175)
    stroke(wall,.063,0,0,1,214)
   }
   // Ticks every metre and a major division at five, referenced to
   // the same origin as the room coordinates, not arbitrary subdivisions.
   for(const x of [min.x,max.x]){
    const side=x===min.x ? 1 : -1
    for(let z=-6;z<=18;z++)stroke([[x+side*.2,z],[x+side*(z%5 ? .38 : .545),z]],.035,0,0,1,177)
   }
   for(let x=-15;x<=15;x++)stroke([[x,max.z-.2],[x,max.z-(x%5 ? .38 : .545)]],.035,0,0,1,177)
   stock=ink.slice()
  }else ink.set(stock)
  for(const d of rooms){
   const reach=d.floor-base
   stroke(d.path,1.95,.24+.16*reach,.38+.23*reach,2,146)
   stroke(d.path,.665,.066,.111,2,205)
   stroke(d.path,.165,0,0,2,236)
  }
  // Fine ivory stock, a desaturated celadon wash over the circulation,
  // graphite survey grid and faint diagonal sectioning. Several widths
  // are averaged by mip filtering as the model recedes.
  // The horizontal and vertical rules repeat for every row/column. The
  // hatch is constant on each diagonal. Prepare those masks once rather
  // than evaluating millions of distances on every change of floor set.
  const xGrid=new Uint8Array(width),xMark=new Uint8Array(width)
  for(let i=0;i<width;i++){
   const x=ox+(i+.5)/s,ax=Math.abs(x-5*Math.round(x/5))
   xGrid[i]=Math.abs(x-Math.round(x))<.022?17:0
   xMark[i]=ax<.033?2:ax<.155?1:0
  }
  const diag=new Uint8Array(width+height),spanInk=new Uint8Array(width+height)
  for(let i=0;i<diag.length;i++){
   const d=ox+oz+(i+1)/s
   diag[i]=Math.abs(2*d-Math.round(2*d))<.077?1:0
   spanInk[i]=Math.abs(3*d-Math.round(3*d))<.077?39:0
  }
  let seed=1729
  for(let j=0;j<height;j++){
   const z=oz+(j+.5)/s,bz=Math.abs(z-5*Math.round(z/5))
   const yGrid=Math.abs(z-Math.round(z))<.022?17:0
   const yMark=bz<.033?2:bz<.155?1:0
   const fibre=1.8*Math.sin(z*8.2)+.9*Math.sin(z*53.7)
   for(let i=0;i<width;i++){
    const h=j*width+i,q=h*4,pass=section[h]===1,span=section[h]===2
    seed=(Math.imul(seed,1664525)+1013904223)>>>0
    const grid=xMark[i]+yMark>=3?78:Math.max(xGrid[i],yGrid)
    const hatch=span?spanInk[i+j]:(pass?19:10)*diag[i+j]
    const value=((seed>>>28)-7)*.49+fibre-Math.max(grid,hatch)
    const t=1-ink[h]/255
    print[q]=40+((span?184:pass?196:227)+value-40)*t
    print[q+1]=39+((span?186:pass?208:217)+value-39)*t
    print[q+2]=32+((span?179:pass?194:198)+value-32)*t
    print[q+3]=255
   }
  }
  texture.needsUpdate=true
 }
 return {texture,expose}
}

// The bottom board alone sits on the ivory field. A broad silhouette and
// a shorter contact edge overlap, both fixed to the model rather than the
// screen. Keep this transparent print out of the depth and reflection passes.
function bedding(T,top,gallery){
 const {min,max}=top.boundingBox
 const hw=(max.x-min.x)*.5,hl=(max.z-min.z)*.5,w=hw+6,l=hl+6
 const size=320,a=new Uint8Array(size*size*4)
 function distance(x,z,r){
  const dx=Math.max(0,Math.abs(x)-hw+r),dz=Math.max(0,Math.abs(z)-hl+r)
  return Math.max(0,Math.sqrt(dx*dx+dz*dz)-r)
 }
 for(let j=0;j<size;j++)for(let i=0;i<size;i++){
  const x=((i+.5)*2/size-1)*w,z=((j+.5)*2/size-1)*l
  const d=distance(x-.14,z-.22,1.05),far=distance(x-.7,z-1,2.4)
  const k=(j*size+i)*4
  a[k]=a[k+1]=a[k+2]=255
  a[k+3]=Math.round(255*(.36*Math.exp(-d*2.9)+.23*Math.exp(-.216*far*far)))
 }
 const tex=new T.DataTexture(a,size,size)
 tex.magFilter=tex.minFilter=T.LinearFilter;tex.needsUpdate=true
 const m=new T.Mesh(new T.PlaneGeometry(w*2,l*2).rotateX(-Math.PI/2),new T.MeshBasicMaterial({
  map:tex,transparent:true,color:0x38271e,toneMapped:false,depthWrite:false
 }))
 m.name='Contact on ivory'
 m.position.set((min.x+max.x)*.5,-.652,(min.z+max.z)*.5)
 m.layers.set(4);gallery.add(m)
}

export function mountFloor(T,root,level,sheet){
 const {base,slab}=root.userData
 const gallery=new T.Group()
 gallery.name='Exhibition mount '+level;gallery.visible=false
 gallery.position.y=base-.31
 root.userData.gallery=gallery;root.add(gallery)
 function mount(name,g,settings){
 const m=new T.Mesh(g,new T.MeshStandardMaterial(settings))
 m.name=name;m.receiveShadow=true;gallery.add(m)
 return m
 }
 const outline=slab.geometry.parameters.shapes
 const top=new T.ShapeGeometry(outline).rotateX(-Math.PI/2)
 const paper=drawing(T,top,sheet,level,base)
 const board=mount('Laid paper',top,{color:0xffffff,roughness:.91})
 const back=mount('Backing',top,{color:dark,roughness:.8,side:T.BackSide})
 back.position.y=edgeProfile.at(-1)[1]
 const metal=ribbon(T),binding=ribbon(T)
 const loops=[sheet[0],...outline.holes.map(h=>h.getPoints().map(v=>[v.x,-v.y]))]
 for(const loop of loops){
 runs(corners(loop),(a,b)=>{
 for(let i=0;i<edgeProfile.length-1;i++){
 const [r,y,tint,gold,low]=edgeProfile[i],[v,h]=edgeProfile[i+1]
 const band=gold?metal:binding
 band.face(a(r,y),a(v,h),b(r,y),b(v,h),tint,low)
 }
 })
 }
 mount('Chased brass fillets',metal.geometry(),{vertexColors:true,metalness:.52,roughness:.3,emissive:0x774519,emissiveIntensity:.36})
 mount('Bottle green binding',binding.geometry(),{vertexColors:true,roughness:.57})
 if(level===0)bedding(T,top,gallery)

 // Open bases meet the stock face without a second coplanar cap. The
 // repeated rectangular tracing at the end of each sheet intersects a
 // return on the ground floor, so give it its own height on the model.
 const walls=ribbon(T)
 for(let i=1;i<sheet.length;i++){
 const path=sheet[i],h=i===sheet.length-1 ? .31 : .272
 walls.lid(path,h,0x6c695d)
 // These interior outlines have the opposite winding to the plate.
 runs(path,([u,v],[x,z])=>{
 const edge=h-.044
 walls.face([x,h,z],[x,edge,z],[u,h,v],[u,edge,v],0x948769,0xcba46f)
 walls.face([x,edge,z],[x,0,z],[u,edge,v],[u,0,v],0xe8d8b6,0x856345)
 })
 }
 const carved=mount('Cut sections',walls.geometry(),{vertexColors:true,roughness:.76})
 carved.castShadow=true

 // These supports are exhibition material under the measured floor,
 // especially visible below the raised Convener rooms. They are not
 // inferred pieces of the building. Keep the stair well open.
 let key,risers
 function seat(rooms){
 const mounted=rooms.filter(d=>d.level===level)
 const occupied=mounted.filter(d=>d.id!=='stairs')
 const id=mounted.map(d=>d.id).sort().join('/')
 if(key===id)return
 key=id
 paper.expose(mounted)
 if(!board.material.map){
 board.material.map=paper.texture
 board.material.needsUpdate=true
 }
 if(risers){gallery.remove(risers);risers.geometry.dispose();risers.material.dispose();risers=null}
 if(!occupied.length)return
 const supports=ribbon(T)
 for(const d of occupied){
 const h=d.floor-.286-gallery.position.y
 if(h<=.001)continue
 const path=d.path.map(([x,z])=>[d.x+(x-d.x)*.994,d.z+(z-d.z)*.994])
 const crown=Math.min(.095,h*.27),foot=Math.min(.127,h*.26)
 runs(path,([x,z],[u,v])=>{
 const beam=(a,b,c,l)=>supports.face([x,a,z],[x,b,z],[u,a,v],[u,b,v],c,l)
 beam(h,h-crown,0x573723,0xaf804e)
 beam(h-crown,foot,0xcbba98,0x9b8262)
 beam(foot,0,0x67503a,0x423227)
 })
 }
 risers=mount('Room supports',supports.geometry(),{vertexColors:true,side:T.DoubleSide,roughness:.68})
 risers.castShadow=true
 }
 gallery.userData.seat=seat
 // Also support a caller displaying the unoccupied plan on its own.
 board.onBeforeRender=()=>{if(key===undefined)seat([])}
 return gallery
}
