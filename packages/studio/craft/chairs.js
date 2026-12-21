// Shared prototypes in metres, centred on the footprint. A guest faces -Z.
// Keep every part in the room's opaque cabinet for the instanced oak pass.
const {sin,cos,PI} = Math

// The Grand Hall and Saloon photographs show a gilt bamboo frame with
// five short spindles, three lower crossbars and an unpatterned cream pad.
// Keep the historic supper prototype radius here. The live layout removes
// it once, before the shared mesh is instanced at the placed chair centres.
export function chiavari({cane,lathe,rows,ring}){
  const gold=0xd5a963,light=0xe1b97b,apron=0xc69452,cream=0xfff3d9
  const centre=1.126
  const back=(s,t)=>[s*(.16+.007*t),.427+.483*t,centre+.126+.056*t]
  const leg=(s,rear,h)=>{
    const t=h/(rear?.427:.422)
    return [s*(rear?.19-.03*t:.202-.023*t),h,
      centre+(rear?.191-.065*t:-.191+.047*t)]
  }
  // Alternating scooped neck, fine projecting bead and rounded return.
  // The collar size is set in millimetres, independent of the cane length.
  function turned(p,q,r,n,knots,colour,bow=0){
    const L=Math.hypot(q[0]-p[0],q[1]-p[1],q[2]-p[2])
    const w=Math.min(.007,r*.61)/L
    const section=[[0,.98,.51],[.024,1,.78]]
    for(const t of knots){
      section.push([t-w,.93,.76],[t-w*.36,1.15,.98],[t,1.18,1.09],
        [t+w*.38,1.15],[t+w,.94,.73])
    }
    section.push([.974,1,.8],[1,.98,.56])
    cane(p,q,r,section,n,colour,'brass',bow)
  }
  const rungs=[.315,.495,.687,.953]
  for(const s of [-1,1]){
    for(const rear of [false,true]){
      const p=leg(s,rear,0)
      // The root sits 4 mm above the parquet.
      lathe(p,[[0,-.004],[.0098,-.004],[.0112,-.003],[.0115,-.001],[.0113,.001]],
        8,0x392b24,'darkmetal')
      cane(p,leg(s,rear,rear?.427:.422),.0142,[
        [0,.83,.5],[.018,.84,.8],[.254,.88],[.27,.87,.81],
        [.277,1.09],[.285,1.13,1.1],[.292,1.09],[.30,.89,.76],
        [.576,.97],[.584,1.15],[.593,1.18],[.601,1.15],[.611,.94,.72],
        [.889,1.04,.84],[.92,1.12,.62],[1,1.08,.55],[1,0]],9,gold)
    }
    for(const h of [.121,.252])turned(leg(s,false,h),leg(s,true,h),.008,7,[.5],apron)
    turned(back(s,0),back(s,1),.014,10,[.158,...rungs],gold)
    lathe(back(s,1),[[.013,-.007],[.016,-.005],[.0167,-.002],[.0164,.002],
      [.0145,.0058],[.011,.0084],[.006,.0097],[0,.01]],14,light)
    // Folded tab continues behind the cushion into a stitched loop.
    cane(back(s,.024),back(s,.065),.0147,
      [[0,.96,.58],[.08,1.05],[.19,1.04],[.87,1.04],[1,.96,.72]],10,cream,'fabric')
    rows(cream,'fabric',[[[s*.16,.439,centre+.141],[s*.16,.458,centre+.141]],
      [[s*.144,.439,centre+.136],[s*.144,.458,centre+.136]],
      [[s*.121,.438,centre+.087],[s*.121,.452,centre+.087]]],false)
  }
  for(const rear of [false,true])turned(leg(-1,rear,.184),leg(1,rear,.184),.0084,7,[.5],apron)
  for(const t of rungs){
    const crest=t>.9
    turned(back(-1,t),back(1,t),crest?.0119:.0095,9,[1/3,2/3],crest?light:gold,.011)
  }
  for(let i=-2;i<=2;i++){
    const u=i/3
    const at=t=>{
      const [x,y,z]=back(u,t)
      return [x,y,z+.011*(1-u*u)]
    }
    turned(at(rungs[2]),at(rungs[3]),.0067,7,[.5],0xd8ad6a)
  }

  // A broad leading edge and a tighter heel. Compress the pad at both
  // rear posts, carry the piping around that compression, then let the
  // dome relax towards the front edge. Shading only, no printed textile.
  function edge(f,h,gain,soft=false){
    return ring(40,a=>{
      const x=Math.sign(sin(a))*Math.abs(sin(a))**.48
      const z=Math.sign(cos(a))*Math.abs(cos(a))**.49
      const u=(.19-.01*z)*x, v=.179*z-.011
      const d=(Math.abs(u)-.16)**2+(v-.126)**2
      const tuck=soft?Math.exp(-d/.0013)*f**5:0
      const ripple=soft?.0007*(sin(13*a+.8)+.5*cos(8*a))*f**12:0
      return [u*(f-.048*tuck),h-.0045*tuck+ripple,
        centre+v*f-.013*tuck,gain*(1-.21*tuck)]
    })
  }
  // A shadow line between the turned seat rail and the removable pad.
  rows(apron,'brass',[[[0,.39,centre,.46]],edge(.97,.39,.5),edge(.997,.392,.8),
    edge(1.008,.396,1),edge(1.01,.4,1.02),edge(1.01,.42,.92),
    edge(1.006,.425,1.03),edge(.996,.428,.87),edge(.968,.429,.54),
    [[0,.429,centre,.46]]])
  const pad=[[.935,.428,.44],[.97,.43,.56],[.991,.435,.77],[1,.44,.94],
    [1,.444,.78],[1.008,.445,.97],[1.011,.4465,1],[1.008,.448,.97],
    [1,.449,.77],[1.007,.454,.95],[1.005,.46,1],[.994,.466,1],
    [.972,.472,1],[.933,.477,1],[.86,.481,1],[.72,.4835,1],[.53,.485,1],[.29,.485,.995]]
  rows(cream,'fabric',[...pad.map(([r,y,g])=>edge(r,y,g,true)),[[0,.484,centre,.99]]])
}

const upholstery = {
  'banquet-chair':0x972323,
  'burgess-turini-18-3':0xc26954,
  'pink-chair':0xd78e92,
  'checked-banquet-chair':0xb43d32,
  'gallery-chair-red-gold':0xa82427
}
const joinery = {
  'highchair-white':0xf0ede8,
  'highchair-green':0x4c714e,
  'highchair-blue':0x476787,
  'highchair-wooden':0xc58c54
}

// The checked version carries a fine bias weave. Clip the two directions
// against the finished face, including the dip in the upholstered crest.
function checks(T,b,outline,at,face){
  const xyz=[],indices=[]
  for(const side of [-1,1]){
    for(let j=-10;j<=10;j++){
      const k=.042*j, hits=[]
      let [x,y]=outline.at(-1)
      for(const [u,v] of outline){
        const a=y-side*x-k,c=v-side*u-k
        if((a>0)!==(c>0))hits.push(x+(u-x)*a/(a-c))
        x=u;y=v
      }
      hits.sort((a,c)=>a-c)
      for(let n=1;n<hits.length;n+=2){
        const x0=hits[n-1]+.002,x1=hits[n]-.002
        if(x1<=x0)continue
        // Segment each course to follow the seat dome and curved back.
        // A single chord would float nearly a centimetre above the velvet.
        const steps=Math.ceil((x1-x0)/.033)
        for(let m=0;m<=steps;m++){
          const u=x0+(x1-x0)*m/steps,i=xyz.length/3
          for(const v of [-.0033,.0033])xyz.push(...at(u,side*u+k+v,face*1.029))
          if(m){
            if(face>0)indices.push(i-2,i,i-1,i-1,i,i+1)
            else indices.push(i-2,i-1,i,i-1,i+1,i)
          }
        }
      }
    }
  }
  const mesh=new T.BufferGeometry()
  mesh.setAttribute('position',new T.Float32BufferAttribute(xyz,3))
  mesh.setIndex(indices)
  b.geo(mesh,0x8e2c27,'fabric')
}

// Sweep a rounded bolster profile through the cushion outline. A small
// ridge just above the equator catches light on the continuous piping.
function cushion(T,b,outline,at,tone,checked,bothFaces=false){
  const xyz=[],tri=[],rgb=[],N=outline.length
  const points=r=>outline.map(([x,y])=>[x*r,y*r])
  for(const [r,z,gain] of [
    [.32,-1,.65],[.6,-1,.65],[.87,-1,.61],[.94,-.87,.8],[.985,-.51,.93],[.998,-.16,.85],
    [1,-.08,.69],[1.009,-.02,1],[1.01,.055,1],[.997,.12,.76],
    [.994,.38,.94],[.975,.72,1],[.943,.93,1],[.887,1,1],[.84,1,1],[.59,1,1],[.31,1,1]
  ]){
    const start=xyz.length/3
    for(const [i,[x,y]] of points(r).entries()){
      xyz.push(...at(x,y,z))
      rgb.push(gain,gain,gain)
      if(!start)continue
      const a=start+i,c=start+(i+1)%N
      tri.push(a-N,c-N,a,c-N,c,a)
    }
  }
  // The centre sees the full contour through the handhold at the top.
  for(const z of [-1,1]){
    const mid=xyz.length/3,start=z<0?0:mid-1-N
    xyz.push(...at(0,0,z))
    const light=z>0?1.035:.68
    rgb.push(light,light,light)
    for(let i=0;i<N;i++){
      const j=(i+1)%N
      tri.push(mid,start+(z>0?i:j),start+(z>0?j:i))
    }
  }
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(xyz,3))
  g.setAttribute('color',new T.Float32BufferAttribute(rgb,3))
  g.setIndex(tri)
  b.geo(g,tone,'fabric')
  if(checked){
    checks(T,b,points(.855),at,1)
    if(bothFaces)checks(T,b,points(.855),at,-1)
  }
}

// The Turini and pink velvet use the same raked shell and the catalogue
// seat height of 445 mm. The seat and back profiles on the other stackers
// are inferred from the Reception Room photographs and scaled to the plan.
function stackable(T,b,{slug,width,depth,height}){
  const tone=upholstery[slug],checked=slug==='checked-banquet-chair'
  const gilded=slug==='gallery-chair-red-gold'
  const colour=gilded?0xd7ad62:0x652b2a,metal=gilded?'brass':'darkmetal'
  const h=height===.88?.445:.46
  const w=width/2-.024,d=depth/2-.014,top=height-.0105
  const front=-d+.029,rear=d-Math.min(.105,d*.335),rail=h-.069
  const rake=y=>rear+(d-rear-.005)*(y-rail)/(top-rail)
  // Follow each tube's tangent, carrying the normal across the bend.
  const tube=(points,steps)=>{
    const path=new T.CatmullRomCurve3(points.map(p=>new T.Vector3(...p)))
    b.geo(new T.TubeGeometry(path,steps,.0105,10),colour,metal)
  }
  const spring=top-.151
  const arch=[]
  for(const s of [-1,1]){
    const x=s*w
    for(const z of [-d,d]){
      const foot=x+s*.01
      b.rod([foot,-.004,z],[foot,.001,z],.0106,0x281d1b,'darkmetal',10,.0122)
      b.rod([foot,.001,z],[foot,.014,z],.0122,0x3b3030,'darkmetal',10,.0119)
      b.rod([foot,.014,z],[foot,.017,z],.0119,colour,metal,10,.0105)
    }
    // One continuous return under the cushion, with an inward splay.
    tube([[x+s*.01,.011,-d],[x+s*.003,.28,front-.01],
      [x,rail-.043,front],[x,rail-.014,front+.008],
      [x,rail,front+.035],[x,rail,rear]],20)
    const leg=[[x+s*.01,.011,d],[x+s*.004,rail*.54,d-(d-rear)*.54],
      [x,rail-.035,rear+.009],[x,rail,rear],[x,rail+.036,rake(rail+.036)],
      [x,spring,rake(spring)]]
    if(s<0){
      arch.push(...leg)
      for(let i=1;i<24;i++){
        const a=PI*i/24,y=spring+.151*sin(a)
        arch.push([-w*cos(a),y,rake(y)+.004*sin(a)])
      }
    }else arch.push(...leg.reverse())
    // A dark bumper on each return protects the next seat in a stack.
    b.rod([x,rail-.016,front+.071],[x,rail,front+.071],.013,0x281d1a,'darkmetal',10)
    for(const brace of [rail+.151,rail+.29]){
      const z=rake(brace)
      b.rod([x,brace,z],[x*.84,brace,z-.024],.007,colour,metal)
      b.rod([x+s*.007,brace,z],[x+s*.011,brace,z],.0048,0xad9684,'darkmetal')
      b.rod([x*.82,brace,z-.013],[x*.82,brace,z+.007],.0042,0x907664,'darkmetal',8)
    }
  }
  tube(arch,60)
  for(const z of [front+.037,rear-.037]){
    b.rod([-w,rail-.006,z],[w,rail-.006,z],.009,colour,metal)
  }

  // A soft seat taper, a slightly domed top and a dark welt underneath.
  const seat=[],back=[]
  const halfDepth=(rear-front)/2-.004,seatZ=(front+rear)/2-.008
  for(let j=0;j<4;j++){
    const sx=j===0||j===3?1:-1,sy=j<2?1:-1
    for(let i=0;i<=5;i++){
      const a=(j+i/5)*PI/2
      const y=sy*(halfDepth-.042)+.042*sin(a)
      const halfWidth=w+.007+.007*y/halfDepth
      seat.push([sx*(halfWidth-.044)+.044*cos(a),y])
    }
    // Extra stations along the flat edge avoid visible facets in the dome.
    for(let i=1;i<5;i++){
      const t=1-i*.4
      if(j%2===0)seat.push([sx*t*(w+.007+.007*sy-.044),sy*halfDepth])
      else seat.push([sx*(w+.007+.007*sy*t*(halfDepth-.042)/halfDepth),sy*t*(halfDepth-.042)])
    }
  }
  // A recessed carrier bridges the gap between the rounded underside of
  // the cushion and its two steel crossbars. The edges stop inside the welt.
  const carrier=new T.Shape(seat.filter((_,i)=>i%10<6).map(([x,y])=>new T.Vector2(x*.872,y*.886)))
  const backing=new T.ExtrudeGeometry(carrier,{depth:.011,steps:1,bevelEnabled:false})
  backing.rotateX(-PI/2).translate(0,rail+.001,seatZ)
  b.geo(backing,0x3a2520,'wood')
  const half=w-.009,base=rail+.115,H=top-.022-base
  for(let i=0;i<=24;i++){
    const a=i*PI/24
    const x=half*cos(a),dip=Math.max(0,1-(x/.068)**2)
    back.push([x,H*.5-.136*(1-sin(a))-.024*dip*dip])
  }
  for(const side of [-1,1]){
    for(let i=0;i<=5;i++){
      const a=PI+(side<0?i:i+5)*PI/10
      back.push([side*(half-.029)+.029*cos(a),-H*.5+.029+.029*sin(a)])
    }
    if(side===-1)for(let j=1;j<8;j++)
      back.push([(j/4-1)*(half-.029),-H*.5])
  }
  cushion(T,b,seat,(x,y,s)=>[
    x,h-.03+.03*s-Math.max(0,s)*(.067*x*x+.076*y*y),seatZ-y
  ],tone,checked)
  cushion(T,b,back,(x,y,s)=>{
    const v=base+H*.5+y
    return [-x,v,rake(v)-.012-.021*s-.26*x*x+.06*y*y]
  },tone,checked,true)
}

// Rails and seat boards on the smaller timber chairs have eased edges
// and a little splay at the floor. Orient each along its true centreline.
function highchair(T,b,{slug,width,depth,height}){
  const colour=joinery[slug],seat=height*.566
  const X=width*.315,Z=depth*.29
  function board(p,q,w,d){
    const origin=new T.Vector3(...p),axis=new T.Vector3(...q).sub(origin)
    const len=axis.length(),normal=axis.clone().normalize()
    const beam=new T.Shape(),r=Math.min(.004,w*.2,d*.2)
    const u=w/2-r,v=d/2-r
    beam.moveTo(u+r,v)
    for(let i=0;i<4;i++){
      beam.absarc(i===0||i===3?u:-u,i<2?v:-v,r,i*PI/2,(i+1)*PI/2,false)
    }
    const g=new T.ExtrudeGeometry(beam,{steps:1,depth:len,bevelEnabled:true,bevelThickness:.001,bevelSize:.00065,bevelSegments:1,curveSegments:2})
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0,0,1),normal))
    g.translate(...p)
    b.geo(g,colour,'wood')
  }
  const leg=(i,k,y)=>{
    const spread=1-y/seat
    return [i*(X+(width*.5-.019-X)*spread),y,k*(Z+(depth*.5-.019-Z)*spread)]
  }
  for(const i of [-1,1]){
    for(const k of [-1,1]){
      board(leg(i,k,.008),leg(i,k,seat),.029,.029)
      const [x,,z]=leg(i,k,0)
      b.rod([x,-.004,z],[x,.011,z],.012,0x4c3830,'darkmetal')
      // Flush fixing caps at the seat and rail junctions.
      for(const y of [seat-.018,.52*seat]){
        const [u,,v]=leg(i,k,y)
        b.rod([u+i*.012,y,v],[u+i*.016,y,v],.0043,0xb09977,'darkmetal',10,.0038)
      }
      const y=seat*(k<0?.22:.52)
      board(leg(i,-1,y),leg(i,1,y),.017,.017)
    }
    for(const y of i<0?[.52*seat]:[.22*seat,.52*seat]){
      board(leg(-1,i,y),leg(1,i,y),.019,i<0?.032:.019)
    }
    board([i*X,seat,Z],[i*X,height-.002,Z+.037],.028,.028)
    board([i*X,seat,-Z],[i*X,height*.778,-Z],.024,.024)
    board([i*X,height*.778,-Z],[i*X,height*.778,Z+.02],.026,.022)
  }
  board([-X,height*.76,-Z],[X,height*.76,-Z],.023,.023)
  board([-X,height-.028,Z+.031],[X,height-.028,Z+.031],.028,.054)
  for(const k of [-1,0,1]){
    board([k*X*.45,seat,Z],[k*X*.45,height-.043,Z+.031],.016,.018)
  }
  board([0,seat-.012,0],[0,seat+.012,0],2*X+.063,2*Z+.068)
}

export function chair(T,b,item){
  if(Object.hasOwn(joinery,item.slug))highchair(T,b,item)
  else if(Object.hasOwn(upholstery,item.slug))stackable(T,b,item)
  else throw Error('Unknown upholstered or timber chair')
}
