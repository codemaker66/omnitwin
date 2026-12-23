// Surroundings of Trades Hall. Only the envelopes come from the Scottish LiDAR
// massing. Bay rhythm, material colours, roof furniture and evening occupancy
// are illustrative. The source credit travels with each generated tile.
import * as T from './vendor/three.module.js'
import {shopGLSL} from './shopLight.js'

const parsed = new WeakMap()
// Millimetre coordinates from the exporter fit in an exact integer pair.
// Keep a lossless fallback for any future higher-precision or larger survey.
function key(x,z) {
  const a=Math.round(x*1000), b=Math.round(z*1000)
  return a/1000===x && b/1000===z && Math.abs(a)<1e7 && Math.abs(b)<1e7
    ? a*2e7+b : x+','+z
}
const pavement = () => -3.79
function random(i) {
  let x = Math.imul(i ^ 0xa53a9e13, 0x7feb352d)
  x = Math.imul(x ^ x>>>15, 0x846ca68b)
  return ((x ^ x>>>16) >>> 0)/4294967296
}

function area(path) {
  let a=0, [x,z]=path.at(-1)
  for(const [u,v] of path){a+=x*v-z*u; x=u; z=v}
  return Math.abs(a)/2
}

function inside(x,z,path) {
  let hit=false, [p,q]=path.at(-1)
  for(const [u,v] of path){
    if((v>z)!==(q>z) && x<(p-u)*(z-v)/(q-v)+u) hit=!hit
    p=u; q=v
  }
  return hit
}
function contains(b,x,z) {
  return inside(x,z,b.path) && !b.holes.some(path=>inside(x,z,path))
}

// Recover connected solids from the triangle soup. An object spanning a tile
// boundary keeps its roof, facades and details together throughout streaming.
function solids(p,counts) {
  if(!p?.length || p.length%9) throw Error('Expected complete city triangles')
  if(counts!==undefined){
    if(!Array.isArray(counts) || counts.some(n=>!Number.isInteger(n)||n<4) ||
       counts.reduce((sum,n)=>sum+n,0)*9!==p.length) throw Error('Invalid district face counts')
    let j=0
    return counts.map(n=>{
      const group=new Uint32Array(n)
      for(let i=0;i<n;i++,j+=9)group[i]=j
      return group
    })
  }
  const n=p.length/9, parent=new Int32Array(n), vertices=new Map()
  function root(i){
    while(i!==parent[i]) {parent[i]=parent[parent[i]]; i=parent[i]}
    return i
  }
  for(let i=0;i<n;i++){
    parent[i]=i
    for(let j=i*9;j<i*9+9;j+=3){
      if(!Number.isFinite(p[j]+p[j+1]+p[j+2]))throw Error('Non-finite city point')
      const k=p[j]+','+p[j+1]+','+p[j+2], other=vertices.get(k)
      if(other===undefined) vertices.set(k,i)
      else parent[root(i)]=root(other)
    }
  }
  const groups=new Map()
  for(let i=0;i<n;i++){
    const r=root(i)
    if(!groups.has(r)) groups.set(r,[])
    groups.get(r).push(i*9)
  }
  return [...groups.values()]
}

function footprint(p,faces,id) {
  let base=Infinity, top=-Infinity, left=Infinity,right=-Infinity,front=Infinity,back=-Infinity
  const levels=new Map()
  for(const i of faces)for(let j=i;j<i+9;j+=3){
    const x=p[j],y=p[j+1],z=p[j+2], k=key(x,z)
    base=Math.min(base,y); top=Math.max(top,y)
    if(!Number.isFinite(x+y+z))throw Error('Non-finite city point')
    left=Math.min(left,x); right=Math.max(right,x)
    front=Math.min(front,z); back=Math.max(back,z)
    levels.set(k,Math.max(y,levels.get(k)??-Infinity))
  }
  // Exactly two vertices of each lower wall triangle lie on its base.
  // Their winding gives a directed half-edge. Courtyards run the other way.
  const links=new Map()
  for(const i of faces){
    const a=+(p[i+1]===base), b=+(p[i+4]===base), c=+(p[i+7]===base)
    if(a+b+c!==2)continue
    const u=i+(!a?3:!b?6:0), v=u===i+6?i:u+3
    links.set(key(p[u],p[u+2]),{point:[p[u],p[u+2]],next:key(p[v],p[v+2])})
  }
  const rings=[]
  let eave=Infinity
  while(links.size){
    const first=links.keys().next().value, ring=[]
    let k=first
    do {
      const link=links.get(k)
      if(!link)throw Error('Open city wall at '+k)
      ring.push(link.point)
      eave=Math.min(eave,levels.get(k))
      links.delete(k)
      k=link.next
    } while(k!==first)
    rings.push(ring)
  }
  if(!rings.length || eave<=base) throw Error('Invalid city footprint '+id)
  rings.sort((a,b)=>area(b)-area(a))
  const [path,...holes]=rings
  return {source:{id,base,top,path,holes,box:[(left+right)/2,(front+back)/2,(right-left)/2,(back-front)/2]},faces,eave,left,right,front,back,
    x:(left+right)/2,z:(front+back)/2}
}

function survey(city) {
  if(!parsed.has(city)) {
    const p=city.positions
    parsed.set(city,solids(p,city.faceCounts).map((faces,id)=>footprint(p,faces,id)))
  }
  return parsed.get(city)
}
export const blockFootprints = city => survey(city).map(b=>b.source)

const stone=[
  [121,93,64],[102,73,50],[159,124,82],[140,91,63],
  [117,48,31],[142,81,48],[144,126,99],[92,94,83]
]
const slate=[[24,26,29],[35,42,52],[71,67,58],[45,44,45],[30,36,33],[95,89,83],[37,38,44]]
const tint=(rgb,k)=>rgb.map(c=>Math.round(c*k))

// Distinguish the two party walls in the venue's grand-hall-facade-3
// photograph. Dark upper cladding and pale stone dressings are estimates.
const address=b=>{
  if(Math.abs(b.left-15.30)<.03&&Math.abs(b.front+8.73)<.03)return 1
  if(Math.abs(b.right+15.353)<.03&&Math.abs(b.front+9.512)<.03)return 2
  return 0
}
// The red sandstone return alongside the delivery entrance is solid at
// pavement level (Virginia Place, rear views 2014 and 2017). Match the
// revised lane face by its geometry so this also works on the compact mesh.
const laneWall=w=>Math.abs(w.x-.425)<.002&&Math.abs(w.z-19.413)<.002&&w.dz>.999
const laneStone=[119,57,39]
const garthFront=w=>(w.dz>.999&&Math.abs(w.x-5.21)<.025)||
  (w.dz<-.999&&(Math.abs(w.x+5.69)<.025||Math.abs(w.x+5.26)<.025))
const facesEastSurvey=w=>w.dx>.9999&&Math.abs(w.z+24.88)<.01

// Glassford-east from tools/grand-hall-survey/context/facade-survey.json,
// public Trades Hall panoramas, July 2026. Span in x, height above pavement.
// Clip panels to their actual host face. The short return has no host.
// -3 sash, -4 blind, -5 shop, -6 entry, -7 fascia without lettering.
const eastBays=[]
function openings(spans,levels,kind=-3){
  for(const [a,b] of spans)for(const [y,h] of levels)
    eastBays.push([a,b,y,h,a===9.38&&y===11.45?-4:kind])
}
openings([[6.95,7.93],[9.38,10.38],[11.75,12.75],[14.25,15.2]],[[4.3,6.3],[7.85,9.88],[11.45,13.5]])
openings([[16.88,17.8]],[[4.25,6.25],[7.8,9.83],[11.33,13.4]])
openings([[19.3,20.1],[21.8,22.6]],[[4.5,6.4],[8.2,10],[11.5,13.4]])
openings([[-17.4,-16.4],[-14.6,-13.6],[-11.9,-10.9],[-9.1,-8.1]],[[5,7],[8.8,10.8]],-4)
openings([[6.6,8.3],[9,10.7],[13.9,15.5]],[[1,3]],-5)
eastBays.push([-10.25,-7.9,.4,2.9,-5],[11.6,13.1,0,2.6,-6],[-15.55,-14.05,.25,2.7,-6],
 [5.6,16.6,3.4,4,-7],[-10.6,-6.2,3.1,3.9,-7],[-6,-5.6,3.1,3.9,-7])

function facadePlan(b,blocks,height) {
  const {left,right,front,back,eave,source}=b
  const neighbours=blocks.filter(q=>q!==b && q.left<right+.5 && q.right>left-.5 &&
    q.front<back+.5 && q.back>front-.5)
  const occupied=(x,z)=>(x>-15.61 && x<15.48 && z>-10.25 && z<19.27) ||
    neighbours.some(q=>x>q.left && x<q.right && z>q.front && z<q.back && contains(q.source,x,z))
  const walls=[], corners=new Map()
  let base=source.base
  const seed=random(source.id)
  for(const path of [source.path,...source.holes])for(let i=0;i<path.length;i++){
    const [x,z]=path[i], [u,v]=path[(i+1)%path.length]
    const len=Math.hypot(u-x,v-z), dx=(u-x)/len, dz=(v-z)/len
    const wall={x,z,dx,dz,len,storeys:0,seed:random(65537*source.id+walls.length)}
    walls.push(wall)
    for(const k of [key(x,z),key(u,v)]){
      if(!corners.has(k))corners.set(k,[])
      corners.get(k).push(wall)
    }
    // Fit bays in the clear width between arrises. Check along the entire
    // frontage, excluding shared walls and the Trades Hall socket.
    const samples=Math.max(1,Math.ceil(len/2))
    let clear=len>2.45, datum=-Infinity,exposed=0,touchHall=false
    for(let s=0;s<=samples;s++){
      const t=s/samples*len, px=x+dx*t,pz=z+dz*t,h=height(px,pz)
      datum=Math.max(datum,h)
      base=Math.min(base,h-.3)
      const test=Math.max(.26,Math.min(len-.26,t))
      const sx=x+dx*test-dz*.31,sz=z+dz*test+dx*.31
      if(sx>-15.82&&sx<15.69&&sz>-10.43&&sz<19.57)touchHall=true
      if(occupied(sx,sz))clear=false
      else exposed++
    }
    if(!Number.isFinite(datum))throw Error('Invalid city ground sample')
    wall.datum=datum
    // A short return at the end of an otherwise clear frontage can
    // obscure a single trial point. Restore the visible bays as ink on
    // their host face, without pushing fittings through a party wall.
    wall.recover=!clear&&!touchHall&&len>7.7&&exposed>(samples+1)*.72
    if(!(clear||wall.recover)||eave-datum<2.7)continue
    wall.bays=Math.max(1,Math.round(len/(2.5+.76*seed)))
    wall.storeys=Math.max(1,Math.round((eave-datum)/(3.54+.56*seed)))
    // Glassford Street, Ross photograph (September 2025). The two flanks
    // differ in height and rhythm. Fit the visible patterns to the hosts
    // without moving their outer walls, eaves, lane or roof vertices.
    if(dx<-.999 && z<0 && len>14){
      if(address(b)===1){wall.bays=8;wall.storeys=6}
      if(address(b)===2){wall.bays=9;wall.storeys=4}
    }
    wall.pitch=(eave-datum)/wall.storeys
  }
  return {walls,corners,base,neighbours}
}

// Some ridged roofs insert extra vertices along the top of a side face.
// Match both triangles of each bay to the same local architectural grid.
function wallAt(p,i,base,corners) {
  const j=p[i+1]===base?i:p[i+4]===base?i+3:i+6
  const candidates=corners.get(key(p[j],p[j+2]))
  let match, error=Infinity
  for(const w of candidates){
    let residual=0
    for(let a=i;a<i+9;a+=3){
      const x=p[a]-w.x,z=p[a+2]-w.z,t=x*w.dx+z*w.dz
      residual+=Math.abs(x*w.dz-z*w.dx)+Math.max(0,-t,t-w.len)
    }
    if(residual<error){match=w; error=residual}
  }
  return match
}

function drawSolid(buf,b,p,plan,height,detail) {
  const {source,eave,left,right,front,back}=b
  const {base,walls,corners}=plan
  const {id,top}=source, seed=random(id)
  const style=address(b)
  const ashlar=style===1?[184,169,123]:style===2?[173,146,108]:stone[Math.floor(seed*stone.length)]
  const roof=slate[Math.floor(random(id+1000)*slate.length)]
  const halfX=(right-left)/2,halfZ=(back-front)/2
  const cache=new Map()
  function point(x,y,z,rgb,u=0,v=0,n=0,k=seed) {
    const label=key(x,z)
    let ground=cache.get(label)
    if(ground===undefined){ground=height(x,z);cache.set(label,ground)}
    buf.pos.push(x,y,z)
    buf.mass.push(b.x,b.z,halfX,halfZ)
    buf.ground.push(ground)
    // Integer facade class plus stable per-wall variation in one attribute.
    buf.detail.push(u,v,n,k+(n>=0?style:0))
    buf.color.push(...rgb)
  }
  for(const i of b.faces){
    const bottom=+(p[i+1]===source.base)+ +(p[i+4]===source.base)+ +(p[i+7]===source.base)
    const w=bottom===1||bottom===2 ? wallAt(p,i,source.base,corners):null
    for(let j=i;j<i+9;j+=3){
      const x=p[j],y=p[j+1]===source.base?base:p[j+1],z=p[j+2]
      if(!bottom)point(x,y,z,roof,x,z,-1)
      else if(w?.storeys)point(x,y,z,laneWall(w)?laneStone:ashlar,
        ((x-w.x)*w.dx+(z-w.z)*w.dz)*w.bays/w.len,(y-w.datum)/w.pitch,w.storeys,w.seed+(laneWall(w)?4:facesEastSurvey(w)?3:garthFront(w)?5:0))
      else point(x,y,z,ashlar,w?(x-w.x)*w.dx+(z-w.z)*w.dz:0,y-eave)
    }
  }
  if(!detail)return

  // Five-sided trims intersect the wall at their open back. Each is emitted
  // into the same draw as its host, with the exact same cutaway coefficients.
  function trim(w,a,c,y,h,d,rgb){
    const pt=(s,t,r)=>[w.x+w.dx*s-w.dz*r,t,w.z+w.dz*s+w.dx*r]
    const l=pt(a,y,d),r=pt(c,y,d),lt=pt(a,y+h,d),rt=pt(c,y+h,d)
    const il=pt(a,y,-.025),ir=pt(c,y,-.025),ilt=pt(a,y+h,-.025),irt=pt(c,y+h,-.025)
    // Wide mouldings fold back to the wall in a single bevel. This
    // preserves the silhouette, sheds rain and keeps the entire district
    // inside its 16-bit page, including all the detailed shopfronts.
    if(c-a>3.9&&h<.36){
      quad(lt,rt,irt,ilt,tint(rgb,1.14))
      quad(il,ir,rt,lt,rgb)
      return
    }
    if(h<.166&&c-a>.39){
      quad(lt,rt,irt,ilt,tint(rgb,1.14))
      quad(il,ir,rt,lt,rgb)
      for(const v of [il,lt,ilt,ir,irt,rt])point(...v,rgb,0,0,-2)
      return
    }
    // Shade the throat of each moulding as it turns into the wall. The
    // upper arris picks up a narrow reflected highlight even in shadow.
    for(const v of [l,r,rt,l,rt,lt])point(...v,rgb,1,+(v===rt||v===lt),-2)
    quad(lt,rt,irt,ilt,tint(rgb,1.13))
    quad(il,ir,r,l,tint(rgb,.7)); quad(il,l,lt,ilt,rgb); quad(r,ir,irt,rt,rgb)
  }
  function quad(a,c,d,e,rgb){
    for(const v of [a,c,d,a,d,e]) point(v[0],v[1],v[2],rgb,0,0,-2)
  }
  // The narrow approach opposite the entrance. Match the surveyed faces
  // by position as the exporter can reorder solids. All dressings here
  // are illustrative and travel in the host parcel's existing draw.
  const iron=[24,28,28],lead=[48,54,58],cap=tint(ashlar,1.16)
  const radius=Math.hypot(b.x,b.z)
  // The ground-level adjacency test seals a whole elevation if even one
  // corner touches another parcel. Recover only the unobstructed upper bays
  // over substantially lower service roofs. Keep the venue socket blind.
  function returnBays(w){
    if(w.len<5 || radius>76 || eave-w.datum<7)return
    const pt=(s,y,d)=>[w.x+w.dx*s-w.dz*d,y,w.z+w.dz*s+w.dx*d]
    const count=Math.floor(w.len/(3.05+.66*w.seed)),step=w.len/count
    const floors=Math.round((eave-w.datum)/(3.54+.56*seed)),pitch=(eave-w.datum)/floors
    const r=Math.min(.77,step*.187)
    for(let i=0;i<count;i++){
      const mid=step*(i+.5)
      let high=w.datum
      for(const u of [mid-r-.22,mid,mid+r+.22])for(const d of [.1,.51,1.37]){
        const [x,,z]=pt(u,0,d)
        if(x>-15.82&&x<15.69&&z>-10.43&&z<19.57)high=Infinity
        for(const q of plan.neighbours)if(contains(q.source,x,z))high=Math.max(high,q.source.top)
      }
      for(let j=1;j<floors;j++){
        const y=w.datum+(j+.256)*pitch,h=.509*pitch
        if(y<high+.73)continue
        const light=random(id*1079+i*71+j)
        const pane=(u,v)=>point(...pt(mid+(2*u-1)*r,y+v*h,.041),ashlar,u,v,light<.15?-4:-3,light)
        pane(0,0);pane(1,0);pane(1,1);pane(0,0);pane(1,1);pane(0,1)
        if(j!==1&&j!==floors-1)continue
        // Projecting stone sill with bright lip and soot-dark underside.
        const l=mid-r-.108,t=mid+r+.108
        quad(pt(l,y-.136,.17),pt(t,y-.136,.17),pt(t,y,.17),pt(l,y,.17),cap)
        quad(pt(l,y,.17),pt(t,y,.17),pt(t,y,-.017),pt(l,y,-.017),ashlar)
      }
    }
  }
  const at=(x,y)=>Math.abs(x-y)<.025
  function grille(w,mid,y,r,h){
    trim(w,mid-r-.075,mid+r+.075,y-.076,h+.15,.066,tint(ashlar,.72))
    trim(w,mid-r,mid+r,y,h,.078,[11,14,15])
    trim(w,mid-r-.119,mid+r+.119,y-.105,.087,.137,cap)
    trim(w,mid-r-.102,mid+r+.102,y+h+.03,.102,.142,ashlar)
    for(let j=1;j<=5;j++){
      const z=y+h*j/6
      const pt=(x,t)=>[w.x+w.dx*x-w.dz*.103,t,w.z+w.dz*x+w.dx*.103]
      const a=mid-r+.044,b=mid+r-.044
      quad(pt(a,z),pt(b,z),pt(b,z+.042),pt(a,z+.042),lead)
    }
  }
  function drain(w,mid){
    // Half-round cast iron, a hopper and individual socket collars.
    const pt=(a,y,d)=>[w.x+w.dx*a-w.dz*d,y,w.z+w.dz*a+w.dx*d]
    const rim=(i,y)=>pt(mid-.071*Math.cos(i*Math.PI/5),y,.069+.071*Math.sin(i*Math.PI/5))
    const bottom=w.datum-.18,head=eave-.5
    for(let i=0;i<5;i++)
      quad(rim(i,bottom),rim(i+1,bottom),rim(i+1,head),rim(i,head),iron)
    trim(w,mid-.11,mid+.11,head-.063,.218,.171,iron)
    trim(w,mid-.151,mid+.151,head+.098,.077,.207,lead)
    for(let j=0;j<w.storeys;j++)
      trim(w,mid-.093,mid+.093,w.datum+(.31+j)*w.pitch,.075,.156,iron)
  }
  function laneFinish(w){
    const step=w.len/w.bays
    const civic=at(w.x,-5.26)||at(w.z,-67.1)
    trim(w,.018,w.len-.018,eave-.412,.105,.154,tint(ashlar,.56))
    trim(w,.012,w.len-.012,eave-.123,.103,.268,cap)
    trim(w,.018,w.len-.018,eave-.023,.071,.234,lead)
    const wide=w.seed<.22
    const r=step*(wide?.362:.237+.065*w.seed)
    for(let j=1;j<w.storeys;j++){
      const y=w.datum+w.pitch*j
      const belt=j===1||j===w.storeys-1||civic
      if(belt){
        trim(w,.026,w.len-.026,y+.218*w.pitch-.208,.078,.117,tint(ashlar,.56))
        trim(w,.024,w.len-.024,y+.218*w.pitch-.13,.116,.156,cap)
      }
      for(let i=0;i<w.bays;i++){
        const mid=(i+.5)*step
        if(!belt)trim(w,mid-r,mid+r,y+.218*w.pitch-.134,.122,.186,cap)
        if(j===1&&w.len>16)
          trim(w,mid-r-.041,mid+r+.041,y+.837*w.pitch,.109,.146,tint(ashlar,1.06))
      }
    }
    if(w.dz!==0){
      drain(w,step*.086)
      if(w.len>16)drain(w,(w.bays-2)*step)
    }
    if(civic){
      // A shallow corner pilaster, not a change to the measured corner.
      const x=w.dz!==0?w.len-.139:.139
      trim(w,x-.133,x+.133,w.datum+.15,eave-w.datum-.61,.081,tint(ashlar,1.065))
    }
  }
  // Cut stone and metalwork on the actual approach. Keep every return
  // within the 35 cm parcel margin so lowered cells and adjacent lanes stay clear.
  function shopfront(w,lane){
    const step=w.len/w.bays,base=w.datum,floor=w.pitch
    const brass=[140,88,36], bronze=[34,25,18], enamel=[14,33,31]
    if(lane){
      // Enamel street plates and descriptive gilding. No invented
      // businesses. The street name and corner plate follow the hall photo.
      function plate(x,y,width,h,d,row,rgb){
        const corner=(u,v)=>{
          const s=x+(u-.5)*width
          point(w.x+w.dx*s-w.dz*d,y+(v-.5)*h,w.z+w.dz*s+w.dx*d,rgb,u,v,-9,row+.5)
        }
        corner(0,0);corner(1,0);corner(1,1)
        corner(0,0);corner(1,1);corner(0,1)
      }
      const right=w.dz<0
      if(at(w.x,-5.69)||at(w.x,5.21)){
        const mid=right?.881:w.len-.881
        const y=base+floor*1.108
        trim(w,mid-.743,mid+.743,y-.173,.346,.061,iron)
        plate(mid,y,1.43,.298,.076,0,lead)
      }
      // Short runs of shopfront between dressed masonry piers. A zinc
      // canopy, a recessed painted frieze and an intermittent brass fillet.
      for(let i=0;i<w.bays;i+=3){
        const a=i*step+.079,c=Math.min(i+3,w.bays)*step-.079
        const colour=right?enamel:bronze
        // Register the lettering between the top and bottom string lines.
        if(c-a>4&&(right?i===0:i===6)){
          const type=right?2:3
          plate((a+c)*.5,base+.87*floor,Math.min((c-a)*.76,floor*.885),floor*.095,.179,type,colour)
        }
        trim(w,a,c,base+.808*floor,.13*floor,.153,colour)
        trim(w,a-.016,c+.016,base+.938*floor,.072,.291,lead)
        trim(w,a+.043,c-.043,base+.824*floor,.03,.17,brass)
        trim(w,a+.039,c-.039,base+.916*floor,.025,.171,brass)
      }
      for(let i=1;i<w.bays;i++){
        const x=i*step
        trim(w,x-.18,x+.18,base-.067,.826*floor,.203,tint(ashlar,.98))
        trim(w,x-.229,x+.229,base+.77*floor,.136,.239,cap)
        trim(w,x-.224,x+.224,base-.087,.49,.242,tint(ashlar,.67))
      }
      return
    }
    if(style===1){
      // Slender dark mullions and paired zinc returns beside the hotel
      // entrance. Project them in front of the office glazing at grazing angles.
      for(let i=1;i<w.bays-1;i++){
        const x=i*step
        trim(w,x-.058,x+.058,base-.105,floor+.081,.131,iron)
        if(i%2===0)continue
        trim(w,x-.044,x+.044,base+floor,2*floor,.088,[24,23,20])
      }
      for(let i=0;i<w.bays;i++)for(let j=4;j<6;j++){
        const x=(i+.5)*step
        trim(w,x-.291*step,x+.291*step,base+(j+.218)*floor-.047,.047,.104,lead)
      }
      trim(w,.03,w.len-.03,base+floor-.175,.11,.227,iron)
      trim(w,6.029*step,7.96*step,base+.727*floor-.047,.063,.332,bronze)
    }else{
      // Quoined piers between the ground floor lights and a turned
      // metal guard rail to the first floor. Leave the arcade openings clear.
      for(let i=0;i<w.bays;i++){
        const x=(i+.5)*step
        trim(w,x-.322*step,x+.322*step,base+.836*floor,.121,.172,cap)
        trim(w,x-.281*step,x+.281*step,base+1.36*floor,.041,.195,[45,42,33])
        for(const sign of [-1,1]){
          const u=x+sign*.303*step
          trim(w,u-.047,u+.047,base+1.20*floor,.613*floor,.111,tint(ashlar,1.09))
        }
        if(i===0)continue
        const u=i*step
        trim(w,u-.165,u+.165,base+.2*floor,.659*floor,.068,tint(ashlar,.97))
        trim(w,u-.24,u+.24,base+.812*floor,.118,.19,cap)
      }
    }
  }
  for(const w of walls){
    // The raised service wall behind the eastern parapet has no openings
    // below its neighbour's roof. Recessed screens only above that datum.
    if(at(w.x,-7.89)&&at(w.z,-40.68)&&w.dz<-.999&&at(eave,24.57)){
      trim(w,.019,w.len-.019,eave-.32,.14,.182,tint(ashlar,.69))
      trim(w,.01,w.len-.01,eave-.186,.213,.239,cap)
      trim(w,.026,w.len-.026,20.47,.19,.143,lead)
      for(let j=0;j<=6;j++){
        const x=.17+j*(w.len-.34)/6
        trim(w,x-.138,x+.138,20.63,3.61,.116,tint(ashlar,1.065))
      }
      for(const i of [1,3,4])grille(w,(i+.5)*w.len/6,21.61,.76,1.19)
      continue
    }
    if(w.recover)continue
    if(!w.storeys){returnBays(w);continue}
    if(w.len<4.4)continue
    const laneSide=garthFront(w)
    const nearCorner=w.dx<-.999&&((at(w.x,-5.38)&&at(w.z,-67.1))||(at(w.x,16.72)&&at(w.z,-66.24)))
    if(laneSide||nearCorner){
      laneFinish(w)
      if(laneSide)shopfront(w,true)
      if(nearCorner&&w.x>0)grille(w,5.37,11.36,.64,.83)
      if(laneSide&&at(w.x,-5.69)){
        // The surveyed pitched gable rises towards the Hall. Follow its
        // two slopes with a thin verge and a single louvred air brick.
        const edge=(s,y)=>[w.x+.062,y,w.z-s]
        const verge=(a,y,b,t)=>quad(edge(a,y-.144),edge(b,t-.144),edge(b,t),edge(a,y),cap)
        verge(.018,8.265,5.12,11.276)
        verge(5.12,11.276,w.len-.018,8.91)
        grille(w,5.12,8.38,.653,1.035)
        trim(w,.025,w.len-.025,eave+.136,.107,.137,tint(ashlar,.76))
      }
    }
    if(laneWall(w)){
      // Shallow rusticated piers, a darker plinth and a projecting string
      // course, all in the same mesh and cutaway as their parent wall.
      const top=w.datum+w.pitch,step=w.len/w.bays
      trim(w,.02,w.len-.02,w.datum-1.3,1.96,.064,tint(laneStone,.74))
      trim(w,.02,w.len-.02,w.datum+.66,.075,.097,tint(laneStone,.96))
      for(let i=1;i<w.bays;i++){
        const mid=i*step
        trim(w,mid-.26,mid+.26,w.datum+.735,top-w.datum-.735,.085,laneStone)
      }
      trim(w,.02,w.len-.02,top-.02,.12,.13,tint(laneStone,1.08))
      trim(w,.02,w.len-.02,eave-.32,.22,.22,tint(laneStone,1.07))
      continue
    }
    if(!style&&!laneSide&&!nearCorner&&!facesEastSurvey(w)&&radius<64&&w.len>8&&w.storeys>2){
      const step=w.len/w.bays
      trim(w,.017,w.len-.017,eave-.425,.105,.146,tint(ashlar,.53))
      trim(w,.016,w.len-.016,eave-.107,.103,.267,cap)
      const x=w.seed<.5?step*.082:w.len-step*.082
      trim(w,x-.059,x+.059,w.datum-.35,eave-w.datum-.08,.128,iron)
      trim(w,x-.147,x+.147,eave-.66,.211,.191,lead)
      trim(w,.08,w.len-.08,w.datum+w.pitch*1.22-.137,.127,.179,cap)
      if(w.len>16)for(let j=1;j<w.bays;j+=2){
        const u=j*step
        trim(w,u-.137,u+.137,w.datum,w.pitch,.131,tint(ashlar,1.11))
      }
    }
    if(facesEastSurvey(w)){
      for(const [a,b,y,h,kind] of eastBays){
        const l=Math.max(w.x+.02,a),r=Math.min(w.x+w.len-.02,b)
        if(r-l<.14)continue
        const light=random(Math.round(a*100+h*10))
        const pt=(x,v)=>point(x,w.datum+(v?h:y),w.z+.045,ashlar,(x-a)/(b-a),v,kind,light)
        pt(l,0);pt(r,0);pt(r,1);pt(l,0);pt(r,1);pt(l,1)
      }
    }
    if(style&&w.dx<-.999&&w.z<0){
      shopfront(w,false)
      const step=w.len/w.bays
      trim(w,.04,w.len-.04,eave-.47,.11,.15,tint(ashlar,.67))
      trim(w,.03,w.len-.03,eave-.12,.09,.29,tint(ashlar,1.19))
      if(style===2){
        // Shadow lines under the projecting cornices, arcade returns
        // and the deep rail at the foot of the attic colonnade.
        const band=(y,d)=>{
          trim(w,.02,w.len-.02,y-.18,.145,d*.74,tint(ashlar,.67))
          trim(w,.02,w.len-.02,y-.035,.125,d,tint(ashlar,1.21))
        }
        band(w.datum+w.pitch,.27)
        band(w.datum+3*w.pitch,.31)
        band(w.datum+3.18*w.pitch,.28)
        for(let i=1;i<w.bays;i++){
          const x=i*step
          trim(w,x-.199,x+.199,w.datum+3.18*w.pitch,.72*w.pitch,.185,tint(ashlar,1.12))
          trim(w,x-.266,x+.266,w.datum+3.18*w.pitch,.19,.23,ashlar)
          trim(w,x-.27,x+.27,w.datum+3.89*w.pitch,.15,.23,tint(ashlar,1.15))
        }
        for(let row=1;row<w.storeys;row++){
          const y=w.datum+w.pitch*row
          for(let i=0;i<w.bays;i++){
            trim(w,(i+.19)*step,(i+.81)*step,y+.174*w.pitch,.105,.125,tint(ashlar,1.18))
            if(row>2)continue
            const hood=y+.823*w.pitch
            trim(w,(i+.185)*step,(i+.815)*step,hood,.115,.124,tint(ashlar,.72))
            trim(w,(i+.15)*step,(i+.85)*step,hood+.115,.082,row===1?.235:.168,tint(ashlar,1.17))
            if(row===1)trim(w,(i+.128)*step,(i+.872)*step,hood+.197,.071,.273,ashlar)
          }
        }
        // Deep dentils cast a broken line of shade under the roof edge.
        for(let i=0;i<4*w.bays;i++){
          const mid=(i+.5)*step*.25
          trim(w,mid-.114,mid+.114,eave-.35,.196,.272,tint(ashlar,.83))
        }
        trim(w,.02,w.len-.02,w.datum+.12*w.pitch,.058,.15,tint(ashlar,1.17))
        trim(w,.02,w.len-.02,w.datum+.173*w.pitch,.071,.14,tint(ashlar,1.11))
      }else{
        trim(w,.03,w.len-.03,w.datum+4*w.pitch-.115,.115,.15,tint(ashlar,1.12))
        trim(w,.03,w.len-.03,w.datum+3*w.pitch-.076,.084,.127,tint(ashlar,.78))
        // Projecting dark shop fascia and bronze cap over the recessed entry.
        trim(w,6.055*step,7.945*step,w.datum+.727*w.pitch,.46,.196,[10,11,12])
        trim(w,6.055*step,7.945*step,w.datum+.727*w.pitch+.46,.047,.202,[114,76,35])
        for(const i of [6,7]){
          const mid=(i+.5)*step
          for(const offset of [-.27,.27]){
            const x=mid+offset*step
            trim(w,x-.041,x+.041,w.datum+w.pitch,1.98*w.pitch,.062,[29,34,36])
          }
        }
        for(const i of [2,4,6]){
          const x=i*step
          trim(w,x-.16,x+.16,w.datum+w.pitch,2.96*w.pitch,.108,tint(ashlar,1.10))
        }
        trim(w,.03,w.len-.03,eave-.26,.23,.3,[45,40,39])
      }
    }
    if(!style&&!laneSide&&!nearCorner&&!facesEastSurvey(w)&&radius<73&&w.len>9&&w.storeys>2){
      const y=w.datum+w.pitch*(w.storeys-.782)
      trim(w,.038,w.len-.038,y-.14,.137,.147,cap)
    }
    if(radius>78){
      // At the district perimeter keep the cornice silhouette in two
      // folded faces. The lower string course is in the facade material.
      const pt=(s,y,d)=>[w.x+w.dx*s-w.dz*d,y,w.z+w.dz*s+w.dx*d]
      const a=pt(0,eave-.08,.194),c=pt(w.len,eave-.08,.194)
      quad(pt(0,eave-.336,0),pt(w.len,eave-.336,0),c,a,ashlar)
      quad(a,c,pt(w.len,eave,-.025),pt(0,eave,-.025),cap)
      continue
    }
    trim(w,.02,w.len-.02,eave-.32,.22,.22,tint(ashlar,1.07))
    if(w.storeys>1)trim(w,.06,w.len-.06,w.datum+w.pitch-.02,.13,.105,ashlar)
  }
  // Sample a margin within the actual footprint, including its courtyards.
  if(eave-base<5.5)return
  let w=walls.reduce((a,c)=>a.len>c.len?a:c)
  if(w.len<8)return
  function roofBox(center,depth,r,s,y,h,rgb){
    const pt=(a,t,b)=>[w.x+w.dx*(center+a)+w.dz*(depth-b),t,w.z+w.dz*(center+a)-w.dx*(depth-b)]
    const a=pt(-r,y,s),c=pt(r,y,s),d=pt(r,y,-s),e=pt(-r,y,-s)
    const f=pt(-r,y+h,s),g=pt(r,y+h,s),i=pt(r,y+h,-s),j=pt(-r,y+h,-s)
    quad(a,c,g,f,rgb); quad(c,d,i,g,rgb); quad(d,e,j,i,rgb); quad(e,a,f,j,rgb)
    quad(f,g,i,j,tint(rgb,1.1))
  }
  function fits(center,depth,r,s){
    for(let t=-r;t<=r+.001;t+=r/2)for(let v=-s;v<=s+.001;v+=s){
      const u=center+t,d=depth+v
      if(!contains(source,w.x+w.dx*u+w.dz*d,w.z+w.dz*u-w.dx*d))return false
    }
    return true
  }
  // Limewashed caps, lead aprons and tapered terracotta pots. Each pot
  // has a rolled collar over a dark opening. Use the same local frame for
  // the pots, flue and flashings so they descend as one with the parcel.
  function pots(center,depth,y){
    for(const offset of [-.465,0,.465]){
      const h=.412+.218*random(id*53+Math.round((center+offset)*100))
      const clay=offset===0?[102,44,23]:[82,39,24]
      const pt=(i,t,r)=>{
        const a=center+offset+r*Math.cos(i*Math.PI/3),d=depth+r*Math.sin(i*Math.PI/3)
        return [w.x+w.dx*a+w.dz*d,y+t,w.z+w.dz*a-w.dx*d]
      }
      for(let i=0;i<6;i++){
        const a=pt(i,h-.096,.12),c=pt(i+1,h-.096,.12)
        quad(pt(i,-.01,.158),pt(i+1,-.01,.158),c,a,clay)
        quad(a,c,pt(i+1,h,.158),pt(i,h,.158),tint(clay,1.39))
      }
      for(let i=1;i<5;i++)for(const j of [0,i,i+1])point(...pt(j,h,.158),iron,0,0,-2)
    }
  }
  if(top-eave>.16){
    // The survey contains both pitched ridges and one-metre wide flat
    // ridge strips. Derive their axes and ends from the top vertices.
    if(radius>86)return
    let x0=Infinity,z0=Infinity,x1=-Infinity,z1=-Infinity
    for(const face of b.faces)for(let j=face;j<face+9;j+=3)if(p[j+1]===top){
      x0=Math.min(x0,p[j]);x1=Math.max(x1,p[j])
      z0=Math.min(z0,p[j+2]);z1=Math.max(z1,p[j+2])
    }
    const lx=x1-x0,lz=z1-z0
    if(Math.min(lx,lz)>1.05||Math.max(lx,lz)<9)return
    w=lx>lz?{x:x0,z:(z0+z1)/2,dx:1,dz:0,len:lx}:{x:(x0+x1)/2,z:z0,dx:0,dz:1,len:lz}
    const strip=Math.min(lx,lz)
    if(fits(w.len/2,0,w.len/2-.29,.135))
      roofBox(w.len/2,0,w.len/2-.29,.135,top-.145,.243,tint(lead,1.35))
    for(const u of [1.93,w.len-2.32]){
      if(!fits(u,0,1.18,.63))continue
      const rise=.916+random(Math.round(u*101))*.77
      roofBox(u,0,1.061,.557,top-(strip>.5?.16:.53),strip>.5?.35:.72,lead)
      roofBox(u,0,.878,.389,top+.155,rise-.155,tint(ashlar,.81))
      roofBox(u,0,.934,.434,top+rise-.181,.109,tint(ashlar,.61))
      roofBox(u,0,.992,.493,top+rise-.074,.157,cap)
      pots(u,0,top+rise+.083)
    }
    return
  }
  // Low lead-capped parapets along clear street edges. Inset the masonry
  // and end returns so the coping cannot bridge a lane or clip the corner.
  if(radius<52&&eave>9){
    const longest=w
    for(const edge of walls){
      if(!edge.storeys||edge.recover||edge.len<7||laneWall(edge))continue
      w=edge
      const mid=w.len*.5
      if(!fits(mid,.211,mid-.24,.155))continue
      const head=top+.312+.161*w.seed
      roofBox(mid,.211,mid-.25,.136,eave-.08,head-eave+.08,tint(ashlar,.92))
      roofBox(mid,.211,mid-.19,.199,head-.009,.087,lead)
    }
    w=longest
  }
  // Shallow pitched lights with blue-grey reflected sky, rolled lead
  // edges and mullions. Their double slopes catch different sky elevations.
  function roofLight(mid,depth,r,s){
    const y=top+.253
    // Return the glazing into a broad, dark lead flashing. The lower
    // folded edge sits just above the roof so the contact reads at distance.
    roofBox(mid,depth,r+.219,s+.192,top-.031,.086,tint(roof,.31))
    roofBox(mid,depth,r+.09,s+.084,top+.038,.218,tint(roof,.64))
    const pt=(x,z,h)=>[w.x+w.dx*(mid+x)+w.dz*(depth-z),y+h,
      w.z+w.dz*(mid+x)-w.dx*(depth-z)]
    const ridge=.347*s
    const rib=(a,c,hue,off)=>{
      for(const sign of [-1,1]){
        const a0=pt(a,0,ridge+off),c0=pt(c,0,ridge+off)
        const a1=pt(a,s*sign,off),c1=pt(c,s*sign,off)
        if(off){
          if(sign>0)quad(a1,c1,c0,a0,hue)
          else quad(c1,a1,a0,c0,hue)
        }else{
          const pane=sign>0?[a1,c1,c0,a1,c0,a0]:[c1,a1,a0,c1,a0,c0]
          for(const v of pane)point(...v,hue,0,v===a0||v===c0?1:0,-8)
        }
      }
    }
    const n=Math.round(2*r/.72)
    rib(-r,r,[37,52,62],0)
    for(let j=0;j<=n;j++){
      const x=r*(2*j/n-1)
      rib(x-.034,x+.034,lead,.039)
    }
    for(const sign of [-1,1])for(const v of [pt(sign*r,sign*s,0),pt(sign*r,-sign*s,0),pt(sign*r,0,ridge)])
      point(...v,lead,0,0,-2)
    roofBox(mid,depth,r+.036,.047,y+ridge-.032,.095,lead)
  }
  // The low flat roof on the other side of the approach has sufficient
  // depth for a pair of flue stacks and a lead-framed run of roof lights.
  // Orient every fitting from the lane edge and test its real roof polygon.
  const lane=walls.find(q=>at(q.x,5.21)&&at(q.z,-51.58)&&q.dz>.999)
  if(lane&&at(top,13.87)){
    for(const along of [4.18,17.93]){
      const center=w.z-lane.z-along,depth=w.x-lane.x-2.76
      if(!fits(center,depth,1.18,.63))continue
      roofBox(center,depth,1.14,.61,top-.04,.161,lead)
      roofBox(center,depth,.918,.426,top+.105,.844,tint(ashlar,.81))
      roofBox(center,depth,.988,.489,top+.933,.151,cap)
      for(const k of [-.576,0,.576]){
        roofBox(center+k,depth,.134,.134,top+1.067,.267,[87,47,34])
        roofBox(center+k,depth,.158,.158,top+1.33,.063,[62,38,27])
      }
    }
    const center=w.z-lane.z-10.78,depth=w.x-lane.x-5.23
    if(fits(center,depth,2.36,1.26)){
      roofLight(center,depth,2.207,1.068)
      if(fits(center,depth-4.35,2.36,1.26))
        roofLight(center,depth-4.35,2.207,1.068)
    }
  }
  // Low dual-pitch lanterns borrow the parcel draw. Each glass slope
  // carries sections in metres so glazing bars can fade out before they alias.
  const fittings=layout(b)
  const wide=right-left>=back-front
  if(radius<74){
    const edge=[41,46,49],glass=[38,62,78]
    for(const {x,y,length,width,vent} of fittings){
      const pt=(u,v,h)=>[b.x+(wide?u:-v),top+h,b.z+(wide?v:u)]
      if(vent){
        // Dark louvres under a folded zinc hood. The servicing apron
        // lives in the matching atlas, so it survives the LOD switch.
        if(radius<65){
          const rise=.48+.33*seed
          const hood=[85,89,88],shade=[29,32,34]
          const rim=(size,h)=>[[-1,-1],[-1,1],[1,1],[1,-1]].map(([i,j])=>pt(x+i*size*length,y+j*size*width,h))
          const foot=rim(.43,-.04),lip=rim(.46,rise-.12),cap=rim(.49,rise)
          for(let a=0;a<4;a++){
            const c=(a+1)%4
            quad(foot[a],foot[c],lip[c],lip[a],a%2?shade:[55,57,59])
            quad(lip[a],lip[c],cap[c],cap[a],hood)
          }
          quad(...cap,[107,111,112])
        }
        continue
      }
      const a=x-length*.5,c=x+length*.5
      const l=pt(a,y-width*.5,-.015),ll=pt(c,y-width*.5,-.015)
      const m=pt(a,y,.458),mm=pt(c,y,.458)
      const r=pt(a,y+width*.5,-.015),rr=pt(c,y+width*.5,-.015)
      const panes=Math.max(1,Math.round(length/.93))
      const topPane=(v,side)=>point(...v,glass,(v===ll||v===rr||v===mm)?panes:0,+(v===m||v===mm),-10,side)
      for(const v of [l,m,mm,l,mm,ll])topPane(v,.35)
      for(const v of [r,rr,mm,r,mm,m])topPane(v,.72)
      for(const v of [l,r,m,ll,mm,rr])point(...v,edge,0,0,-2)
    }
  }
  const offset=w.len*(.14+seed*.16)
  const cx=w.x+w.dx*offset+w.dz*1.65-b.x
  const cz=w.z+w.dz*offset-w.dx*1.65-b.z
  const intersectsLamp=fittings.some(a=>Math.abs(a.x-(wide?cx:cz))<a.length*.5+1.26&&
    Math.abs(a.y-(wide?cz:-cx))<a.width*.5+1.26)
  if(!intersectsLamp&&seed>.09 && fits(offset,1.65,1.08,.7)){
    const rise=.58+seed*.43
    roofBox(offset,1.65,.73,.32,eave-.05,rise+top-eave,tint(ashlar,.75))
    if(radius>78)return
    roofBox(offset,1.65,.83,.4,top+rise-.06,.12,ashlar)
    if(radius<48&&eave>8&&!style)pots(offset,1.65,top+rise+.06)
    else if(seed>.53)for(const s of [-.42,0,.42])
      roofBox(offset+s,1.65,.105,.105,top+rise+.05,.28,tint(ashlar,.54))
  }
  if(fittings.length)return
  const mid=w.len*(.55+.14*seed), depth=3.5+seed*2
  if(radius<=78 && seed<.69 && w.len>13 && fits(mid,depth,2.45,1.6)){
    const r=1.49+seed
    roofLight(mid,depth,r,1.08)
  }
}

// Keep the skyline at the back and glide foreground masses down into
// their surveyed ground. One multiplier per building, including any fixtures.
export const blockCutawayGLSL=`
float blockScale(vec4 box,vec2 dir,float fade){
  vec2 delta=box.xy-vec2(0.,5.);
  vec2 side=vec2(dir.y,-dir.x);
  float along=dot(delta,dir);
  float lateral=abs(dot(delta,side))-dot(box.zw,abs(side));
  float distanceToFront=along-dot(box.zw,abs(dir));
  float cover=smoothstep(1.5,11.,along)*(1.-smoothstep(20.,33.,lateral));
  // A neighbour sharing the party wall should keep its full silhouette
  // when viewed along Glassford Street. Only lower it on the turn.
  float sideBySide=smoothstep(12.,15.,abs(box.x)-box.z);
  float frontage=1.-smoothstep(11.,16.,abs(delta.y)-box.w);
  cover*=1.-sideBySide*frontage*smoothstep(.72,.92,abs(dir.y));
  cover*=1.-smoothstep(54.,80.,distanceToFront);
  return 1.-.99*cover*clamp(fade,0.,1.);
}
`

// One small, mip-filtered mineral sample for every block. Pack grain,
// oxide blooms, rain tracks and shell inclusions separately so that a
// second, wider sample can break up the repeat on exposed party walls.
function quarrySample(){
  const size=256, data=new Uint8Array(size*size*4)
  function noise(x,y,seed,w,h=w){
    const u=x*w/size,v=y*h/size,i=Math.floor(u),j=Math.floor(v)
    const at=(a,b)=>random(seed+(i+a)%w+w*((j+b)%h))
    const s=(u-i)**2*(3-2*(u-i)), t=(v-j)**2*(3-2*(v-j))
    return ((1-s)*at(0,0)+s*at(1,0))*(1-t)+((1-s)*at(0,1)+s*at(1,1))*t
  }
  for(let y=0,k=0;y<size;y++)for(let x=0;x<size;x++){
    const grit=random(k+16381),grain=noise(x,y,179,63,91)
    data[k++]=255*(.56*grit+.44*grain)
    data[k++]=255*(.53*noise(x,y,1303,7,9)+.32*noise(x,y,411,25,23)+.15*grain)
    data[k++]=255*(.52*noise(x,y,973,23,2)+.32*noise(x,y,297,57,5)+.16*noise(x,y,679,123,16))
    data[k++]=255*(.63*noise(x,y,147,107,37)+.37*grit)
  }
  const sample=new T.DataTexture(data,size,size,T.RGBAFormat)
  sample.name='Merchant City · mineral grain'
  sample.wrapS=sample.wrapT=T.RepeatWrapping
  sample.generateMipmaps=true
  sample.minFilter=T.LinearMipmapLinearFilter
  sample.magFilter=T.LinearFilter
  sample.anisotropy=4
  sample.needsUpdate=true
  return sample
}

// Generate the plan and the close-up relief from the same layouts.
// Set back each run from gable edges, access wells and eaves.
const lanterns=new WeakMap()
function layout(b){
  if(lanterns.has(b))return lanterns.get(b)
  const {source,left,right,front,back}=b
  const flat=source.top-b.eave<.16
  const wide=right-left>=back-front
  const fittings=[]
  // The low return on Garth Street has a bespoke pair of glazed bays.
  if(!(Math.abs(source.top-13.87)<.025&&source.path.some(([x,z])=>Math.abs(x-5.21)<.025&&Math.abs(z+51.58)<.025))){
    const a=wide?right-left:back-front,c=wide?back-front:right-left
    const seed=random(source.id+2429)
    const xStep=7+seed*5,zStep=5.8+3.71*random(source.id+2702)
    const count=Math.max(1,Math.floor(a/xStep)),rows=Math.max(1,Math.floor(c/zStep))
    if(a>7.7&&c>5.1&&Math.abs(b.x)+Math.abs(b.z)<159){
      for(let row=0;row<rows;row++)for(let col=0;col<count;col++){
        const k=source.id*7919+row*127+col
        const vent=flat&&random(k+13)>.76
        if(random(k+79)<(flat?.26:.56))continue
        const pitch=a/count
        const length=vent?1.66:flat?Math.min(5.1,pitch*.38):1.12
        const width=vent?1.54:flat?1.39:1.65
        const x=(col+.48+.18*(seed-.5))*pitch-a/2
        const y=(row+.544)*c/rows-c/2
        // Keep the bargeboard and valley clear. Use the same space
        // between adjacent panels even on a stepped roof.
        const fits=(u,v)=>contains(source,b.x+(wide?u:-v),b.z+(wide?v:u))
        const r=length*.5+1.23,s=width*.5+1.23
        if(!fits(x,y)||!fits(x-r,y-s)||!fits(x-r,y+s)||!fits(x+r,y-s)||!fits(x+r,y+s))continue
        if(!fits(x-r,y)||!fits(x+r,y)||!fits(x,y-s)||!fits(x,y+s))continue
        fittings.push({x,y,width,length,k,vent})
      }
    }
  }
  lanterns.set(b,fittings)
  return fittings
}
// Every roof in the close view borrows one shared orthophoto-sized
// material mask. The red channel stores recessed flashing / occlusion,
// green gives the roof-light glazing, blue the coping. Fit each run to
// the survey including light wells. These marks are illustrative, never
// change the measured edges and stay fixed to the falling parcel.
function roofCourses(blocks){
  if(typeof document==='undefined')return new T.Texture()
  const canvas=document.createElement('canvas')
  const compact=(globalThis.navigator?.deviceMemory??8)<=4||(globalThis.navigator?.hardwareConcurrency??8)<=4
  const resolution=compact?768:1024
  canvas.width=canvas.height=resolution
  const ctx=canvas.getContext('2d',{alpha:false})
  ctx.fillStyle='#800000'
  ctx.fillRect(0,0,resolution,resolution)
  ctx.setTransform(resolution/256,0,0,resolution/256,resolution*.5,resolution*.5)
  const line=(width,ink)=>{
    ctx.strokeStyle=ink;ctx.lineWidth=width;ctx.stroke()
  }
  for(const b of blocks){
    const {source,left,right,front,back}=b
    if(left>127||right< -127||front>127||back< -127)continue
    ctx.save()
    ctx.beginPath()
    for(const ring of [source.path,...source.holes]){
      for(let i=0;i<ring.length;i++){
        const [x,z]=ring[i]
        if(!i)ctx.moveTo(x,z)
        else ctx.lineTo(x,z)
      }
      ctx.closePath()
    }
    ctx.clip('evenodd')
    ctx.lineJoin='round'
    const flat=source.top-b.eave<.16
    line(flat?3.61:1.61,'#700000')
    line(flat?2.21:1.15,'#530000')
    line(flat?1.32:.85,'#310000')
    line(flat?.84:.47,flat?'#7a007e':'#910049')
    if(flat)line(.23,'#450018')
    // A roof next to a high party wall sees less overcast sky.
    // Integrate the wall's projected solid angle in nested strips on
    // the receiver's clipped roof plan. No extra texture or runtime
    // shadow pass. Fit the penumbra to the surveyed difference in
    // eaves and preserve the unoccluded glass on the following layer.
    for(const other of blocks){
      const rise=other.eave-source.top
      if(rise<.65)continue
      const reach=Math.min(6.5,rise*1.18)
      if(other.left>right+reach||other.right<left-reach||other.front>back+reach||other.back<front-reach)continue
      ctx.beginPath()
      for(const ring of [other.source.path,...other.source.holes]){
        for(let i=0;i<ring.length;i++){
          const [x,z]=ring[i]
          if(!i)ctx.moveTo(x,z)
          else ctx.lineTo(x,z)
        }
        ctx.closePath()
      }
      const strength=Math.min(.47,.19+.055*rise)
      const bands=compact?4:8
      for(let i=bands;i>0;i--){
        const t=(i-.5)/bands
        const radius=reach*(1.-Math.pow(1.-t,.66))
        line(2*radius,'rgba(15,0,0,'+strength/bands+')')
      }
    }
    const wide=right-left>=back-front
    ctx.translate(b.x,b.z)
    if(!wide)ctx.rotate(Math.PI/2)
    const fill=(x,y,w,h,color)=>{
      ctx.fillStyle=color;ctx.fillRect(x,y,w,h)
    }
    for(const {x,y,length,width,vent,k} of layout(b)){
      const u=x-length*.5,v=y-width*.5
      fill(u-.54,v-.49,length+1.08,width+.98,'#530000')
      fill(u-.38,v-.31,length+.76,width+.62,'#170000')
      fill(u-.23,v-.23,length+.46,width+.46,'#6200ad')
      fill(u-.11,v-.11,length+.22,width+.22,'#240000')
      if(vent){
        fill(u,v,length,width,'#9a0028')
        for(let i=0;i<3;i++)fill(u+.23+i*.48,v+.19,.26,width-.38,'#3c0000')
      }else{
        const panels=Math.max(1,Math.round(length/.93))
        const side=length/panels
        for(let i=0;i<panels;i++){
          const glass=random(k+43*i)>.43?'#1a9b00':'#266b00'
          fill(u+i*side,v,side-.13,width,glass)
          fill(u+i*side,v,side-.13,width*.44,'#48ee00')
        }
        fill(u-.2,y-.09,length+.4,.18,'#47002b')
      }
    }
    ctx.restore()
  }
  const map=new T.CanvasTexture(canvas)
  map.name='Merchant City · parapets, flashings and roof lanterns'
  map.flipY=false
  map.anisotropy=2
  return map
}

// One small painted atlas. Rows 0–3 contain the street plate and gilded
// descriptors, with generous gutters for oblique mip filtering. The bottom
// half is a pair of illustrative bar interiors, sampled behind the sash and
// the reflections. These ride on the existing host parcels in one draw.
function shopAtlas(){
  if(typeof document==='undefined')return new T.Texture()
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=1024
  const ctx=canvas.getContext('2d')
  ctx.fillStyle='#000';ctx.fillRect(0,0,1024,1024)
  ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='#fff'
  const lines=['GARTH STREET','B A R   ·   D I N I N G','C A F É    ·    B A R','R E S T A U R A N T']
  for(let i=0;i<lines.length;i++){
    ctx.save()
    ctx.translate(512,128*i+67)
    ctx.scale(1,i===0?.76:1)
    ctx.font=i===0?'bold 101px Arial':'bold 69px Georgia'
    ctx.fillText(lines[i],0,0,921)
    ctx.restore()
  }
  ctx.strokeStyle='#fff';ctx.lineWidth=5;ctx.strokeRect(15,8,994,111)
  for(let j=0;j<2;j++){
    ctx.save()
    ctx.translate(512*j,512)
    ctx.beginPath();ctx.rect(0,0,512,512);ctx.clip()
    function box(x,y,w,h,colour){ctx.fillStyle=colour;ctx.fillRect(x,y,w,h)}
    function glow(x,y,r,c){
      const g=ctx.createRadialGradient(x,y,0,x,y,r)
      g.addColorStop(0,c);g.addColorStop(1,'rgba(180,65,10,0)')
      box(x-r,y-r,2*r,2*r,g)
    }
    box(0,0,512,512,j?'#302725':'#162a2a')
    box(0,42,512,179,j?'#67422a':'#59402e')
    for(let i=0;i<4;i++){
      const x=i*128
      box(x+3,57,122,167,'#28180f')
      if(j===1&&i!==1){
        box(x+8,62,112,152,'#304047')
        box(x+14,68,100,136,'#445254')
        box(x+18,72,92,128,'#213338')
        glow(x+61,133,96,'rgba(174,180,169,.42)')
        continue
      }
      for(let k=0;k<3;k++){
        const y=105+k*55
        glow(x+65,y-34,75,'rgba(255,190,98,.72)')
        for(let n=0;n<8;n++){
          const f=random(j*128+32*i+8*k+n)
          const u=x+n*14+8,h=15+f*14
          const glass=f<.36?'#2a3228':f<.62?'#703b17':'#492217'
          box(u,y-h,11,h,glass);box(u+3,y-h-7,5,10,glass)
          if(f>.18)box(u+1,y-h*.71,8,3+4*f,f>.57?'#85634a':'#bca982')
          box(u+2,y-h,1,h,'rgba(255,253,226,.42)')
        }
        box(x+1,y,127,5,'#1d1311');box(x+1,y,127,1,'#bd9361')
      }
    }
    box(0,231,512,12,'#281a12');box(0,230,512,3,'#ce9756')
    box(0,243,512,152,j?'#41291b':'#17211f')
    for(let i=0;i<4;i++){
      const x=58+128*i,y=67+random(i+j*4)*54
      box(x-2,0,4,y,'#191613')
      glow(x,y,82,'rgba(255,193,91,.62)')
      ctx.fillStyle='#fff8d4';ctx.beginPath();ctx.arc(x,y,11,0,2*Math.PI);ctx.fill()
      box(x-20,y-8,40,5,'#8b653f');box(x-13,y-14,26,6,'#4f301b')
      glow(x,264,97,'rgba(228,139,81,.43)')
      box(x-25,285,50,130,'#160e0a');box(x-31,281,62,14,'#532f17')
      box(x-31,281,62,2,'#9f6941');box(x-28,297,8,79,'#56331f')
      box(x+20,297,8,79,'#432719');box(x-28,345,56,4,'#775233')
    }
    ctx.restore()
  }
  const map=new T.CanvasTexture(canvas)
  map.name='Glassford · etched lettering and interior light'
  map.anisotropy=8
  return map
}

// Analytical bays retain shadowed reveals, a stone sill, shop arches and
// recessed sash lights without geometry for each opening. Fade detailing by
// projected pixel width before the rhythm can alias against a moving camera.
const relief=shopGLSL+`
varying vec4 blockFace;
varying float reveal;
varying vec3 blockStone;
uniform float bayContrast;
uniform float districtWindows;
uniform sampler2D blockGrain,shopInk,roofInk;
float blockWash(vec2 p){
  vec2 f=fract(p);
  f=f*f*(3.-2.*f);
  vec3 s=vec3(floor(p),.72);
  return mix(mix(blockHash(s),blockHash(s+vec3(1,0,0)),f.x),
             mix(blockHash(s+vec3(0,1,0)),blockHash(s+vec3(1,1,0)),f.x),f.y);
}
float blockMask(float d,float width){
  return 1.-smoothstep(-width,width,d);
}
// Opposite edges must cancel as a joint becomes subpixel. Filtering
// just the nearer edge makes mortar, lead and slate darken with distance.
float blockLine(float d,float halfWidth,float pixel){
  float w=max(.001,pixel*.65);
  return blockMask(d-halfWidth,w)-blockMask(d+halfWidth,w);
}
`
const finish=`
 vec2 bays=blockFace.xy;
 // A perspective interpolation can differ by an ulp even for a constant
 // vertex attribute. Quantise discrete floors before testing dormer rows.
 float storeys=floor(blockFace.z+.5);
 float frontage=floor(blockFace.w);
 float seed=floor(fract(blockFace.w)*1023.+.5)/1023.;
 vec2 footprintPx=max(fwidth(bays),vec2(.0001));
 float blur=max(footprintPx.x,footprintPx.y);
 vec2 stone=blockStone.xy*vec2(.91+.34*seed,2.12+.65*seed);
 if(storeys==0.)stone*=mix(vec2(1.394,1.37),vec2(2.72,2.57),step(.66,seed));
 vec2 pixel=max(fwidth(stone),vec2(.0001));
 float blockGlass=0.;
 float blockWarmth=0.;
 vec3 practical=vec3(0.);
 vec3 lampColour=vec3(1.3,.58,.168);
 float paneShade=1.;
 float roofSheen=0.;
 float quarryRoughness=.86;
 vec3 cutNormal=vec3(0.);
 vec3 blockView=normalize(vViewPosition)*mat3(viewMatrix);
 vec3 blockNormal=normalize(vNormal)*mat3(viewMatrix);
 float facingBay=max(.14,dot(blockNormal,blockView));
 vec2 sightSlope=clamp(vec2(dot(blockView.xz,vec2(blockNormal.z,-blockNormal.x)),blockView.y)/facingBay,-2.,2.);
 if(storeys>=0.){
   // Staggered ashlar, washed lintels and a damp foot. Keep the joint
   // width stable as walls recede, then let it disappear into the stone.
   vec2 rockUV=blockStone.xy+vec2(seed*19.,seed*37.);
   vec4 mineral=texture2D(blockGrain,rockUV*vec2(.307,.221))-.5;
   // Cross the larger sample at the bedding angle. A low-frequency
   // displacement breaks the repeated streaks on exposed end walls.
   vec4 oxide=texture2D(blockGrain,rockUV*vec2(.089,.067))-.5;
   vec2 strataUV=vec2(.119*rockUV.x-.028*rockUV.y,.62*rockUV.y+.044*rockUV.x);
   vec4 strata=texture2D(blockGrain,strataUV+.091*oxide.ag)-.5;
   // Dressed street stone and narrower rubble on exposed gables. Vary
   // the bond by course, keeping the beds true and the arrises chipped.
   float gable=1.-step(.5,storeys);
   stone+=(.025+.044*gable)*mineral.ag;
   float courseSeed=blockHash(vec3(floor(stone.y),seed,.32))-.5;
   stone.x*=1.+(.086+.22*gable)*courseSeed;
   stone.x+=mod(floor(stone.y),2.)*.5+.52*courseSeed+.076*oxide.g;
   vec2 bed=fract(stone+.5)-.5;
   float scale=1.-smoothstep(.26,.86,max(pixel.x,pixel.y));
   float variation=blockHash(vec3(floor(stone),seed*9.9))-.5;
   float stain=blockWash(blockStone.xy*vec2(.27,.149)+seed*3.)-.5;
   float foot=1.-smoothstep(-.12,1.93,blockStone.z+stain*.98+.61*oxide.g);
   float streak=.64*oxide.b+.36*mineral.b;
   float wash=.21*stain+.093*streak+.22*oxide.g+.137*mineral.g+.25*mineral.r;
   wash+=.176*strata.g+.082*strata.a;
   // Soot and lime blooms cross the mortar. Most of the variation belongs
   // to that shared surface rather than to the individual quarry blocks.
   wash+=gable*(.076*stain+.066*oxide.g+.054*mineral.g+.041*oxide.a);
   float cut=0.;
   if(scale>0.){
     float chisel=1.+.56*mineral.g+.31*gable;
     float joint=max(blockLine(bed.x,.010*chisel,pixel.x),blockLine(bed.y,.023*chisel,pixel.y));
     float lip=blockLine(bed.y+.047,.023,pixel.y);
     float pit=smoothstep(.23,.39,mineral.a);
     float exposureStone=clamp(1.+.63*mineral.g+.47*oxide.g,.5,1.32);
     cut=scale*(exposureStone*((.253-.057*gable)*variation-.485*joint+.225*lip)-.195*pit);
     // Local normals follow a shallow sloped edge, even in the shade
     // between buildings. The wider worn face stays almost planar.
     vec2 slope=vec2(blockLine(bed.x+.023,.014,pixel.x)-blockLine(bed.x-.023,.014,pixel.x),
                     lip-blockLine(bed.y-.047,.023,pixel.y));
     slope=scale*reveal*(.43*slope+.078*mineral.ar+.033*strata.gr+.049*vec2(courseSeed,variation));
     cutNormal=vec3(blockNormal.z*slope.x,slope.y,-blockNormal.x*slope.x);
   }
   float patina=smoothstep(.115,.36,.5*streak+.48*mineral.g+.35*stain+.21*foot);
   diffuseColor.rgb*=1.+reveal*clamp(wash+cut-.54*foot-.012,-.81,.73);
   diffuseColor.rgb*=1.+reveal*vec3(.169,-.023,-.191)*(.67*variation*scale-oxide.g+.34*stain+.53*strata.g);
   diffuseColor.rgb*=mix(vec3(1.),vec3(.78,.811,.734),reveal*patina);
   quarryRoughness=clamp(.849+.16*mineral.g-.09*patina-.12*foot,.59,.975);
   if(storeys==0.&&scale>0.){
     // Weather collects in the lee of a gable and below lead flashings.
     // Fine brick courses read only nearby, leaving longer lime blooms at distance.
     float brick=step(.66,seed);
     vec3 warmStone=vec3(1.13,.936,.848);
     float ironStain=smoothstep(-.047,.34,stain+.61*oxide.b+.36*mineral.g);
     diffuseColor.rgb*=mix(vec3(1.),warmStone,brick*scale);
     diffuseColor.rgb*=mix(vec3(1.),vec3(.658,.639,.588),ironStain*reveal);
     float bloom=smoothstep(.10,.36,oxide.g+.7*mineral.g-.45*streak);
     diffuseColor.rgb+=bloom*reveal*vec3(.024,.023,.021);
     // Return walls keep their solid party-wall footprint. Use the wall
     // datum for a coping bed, darker water table and alternating quoins.
     float under=-bays.y;
     float band=blockLine(under-.17,.104,footprintPx.y);
     float throat=blockLine(under-.306,.038,footprintPx.y);
     float arris=blockLine(under-.051,.031,footprintPx.y);
     float run=1.-smoothstep(.01,2.71,abs(under)-3.2*streak-.51*oxide.g);
     float quoin=.44+.215*mod(floor(stone.y),2.);
     float endStone=blockMask(bays.x-quoin,.013+footprintPx.x*.57);
     float header=blockLine(bays.x-quoin,.016,footprintPx.x);
     float lipShade=.46*throat+.24*run+.22*header;
     float trim=.173*endStone+.21*band+.238*arris;
     diffuseColor.rgb*=1.+scale*reveal*(trim-lipShade);
   }
   // Satin zinc cladding on the modern upper two floors. Keep the
   // party-wall datum continuous around the corner.
   if(frontage==1.&&(storeys>0.?bays.y>=4.:blockStone.z>15.82)){
     vec2 sheets=blockStone.xy*vec2(.883,.506);
     vec2 sheet=abs(fract(sheets+.5)-.5);
     float seam=blockMask(min(sheet.x,sheet.y)-.009,max(.004,pixel.x*.48));
     float tone=blockHash(vec3(floor(sheets+.5),seed))-.5;
     vec3 zinc=vec3(.127,.172,.198)*(1.+.145*stain+.16*tone-.69*seam*scale+.12*streak+.11*mineral.r);
     diffuseColor.rgb=mix(diffuseColor.rgb,zinc,reveal);
     // Standing seams catch opposite strips of sky on either side.
     vec2 jointPx=pixel*vec2(.82,.22);
     vec2 offset=fract(sheets+.5)-.5;
     float fold=blockLine(offset.x+.023,.013,jointPx.x)-blockLine(offset.x-.023,.013,jointPx.x);
     float hem=blockLine(offset.y+.028,.011,jointPx.y)-blockLine(offset.y-.015,.012,jointPx.y);
     diffuseColor.rgb*=1.+reveal*scale*(.39*fold+.53*hem);
     float catchSky=smoothstep(15.5,21.,blockStone.z);
     diffuseColor.rgb*=1.+.36*catchSky*(1.+.53*tone);
     quarryRoughness=.472+.122*streak;
     cutNormal*=.16;
   }else if(frontage==2.){
     // Stone colour variation and soft streaks on the exposed party wall.
     float iron=smoothstep(-.29,.34,oxide.g+.61*stain+.22*variation*scale);
     vec3 band=mix(vec3(.96,.98,1.02),vec3(1.09,.968,.826),iron);
     diffuseColor.rgb*=mix(vec3(1.),band,reveal*.74);
     float water=1.-smoothstep(14.35,19.8,blockStone.z+7.14*streak+2.*oxide.g);
     diffuseColor.rgb*=mix(vec3(.748,.815,.702),vec3(1.),water);
     if(storeys==0.)diffuseColor.rgb*=vec3(1.21,1.165,1.06);
   }
 }
 if(storeys>0.){
   vec2 cell=floor(bays),q=fract(bays);
   float hash=blockHash(vec3(cell,seed*7.63));
   float width=max(blur*.49,.004);
   float x=abs(q.x-.5),y=q.y;
   bool shop=cell.y==0.;
   float streetZ=cameraPosition.z-(vViewPosition*mat3(viewMatrix)).z;
   bool glassfordBay=shop&&blockNormal.z<-.99&&abs(blockStone.x)<54.&&abs(blockStone.x)>15.3&&abs(streetZ+8.5)<1.5;
   bool garth=frontage==5.;
   bool modern=frontage==1.&&blockNormal.z<-.99;
   bool classical=frontage==2.&&blockNormal.z<-.99;
   bool attic=classical&&cell.y==3.;
   bool ribbon=modern&&!shop&&cell.y<3.;
   bool pairedOffice=modern&&cell.x<6.&&cell.y>0.&&cell.y<4.;
   bool lobby=modern&&shop&&cell.x>=6.;
   // Each of the first three pairs shares a pier. The last pair above
   // the hotel entry is much slimmer with deeper intermediate spandrels.
   if(pairedOffice)q.x+=mix(-.085,.085,mod(cell.x,2.));
   if(lobby){
     // One recessed entrance across the double bay.
     q.x=.5*(bays.x-6.);
     cell.x=6.;
     hash=blockHash(vec3(cell,seed*7.63));
   }
   x=abs(q.x-.5);
   bool paired=!shop && seed<.22;
   bool roundTop=shop?seed>.45:(frontage==0.&&seed>.78&&cell.y==storeys-1.);
   float halfBay=shop?(roundTop?.298:.357):(paired?.317:.182+.065*seed);
   float arch=roundTop ? .147*pow(min(x/halfBay,1.),2.) : 0.;
   if(garth&&shop){
     halfBay=.387;
     if(blockNormal.x<0.)arch=0.;
   }
   if(modern){halfBay=pairedOffice?.383:lobby?.438:shop?.434:.269;arch=0.;}
   if(classical){
     halfBay=shop?.309:attic?.318:.266;
     arch=attic?.129*(1.-sqrt(max(0.,1.-pow(min(x/halfBay,1.),2.)))):0.;
   }
   float horizontal=x-halfBay;
   float bottom=shop?(classical?.185:.035):ribbon?.042:attic?.21:cell.y==1.&&classical?.201:.218;
   float head=shop&&classical?.847:ribbon?.97:lobby?.715:.822;
   float vertical=max(bottom-y,y-head+arch);
   float d=max(horizontal,vertical);
   float opening=blockMask(d,width);
   // Intersect both the stone aperture and the setback frame. One
   // reveal grows as the other recedes on a moving, oblique shot.
   vec2 inner=q-vec2(lobby?.048:.083,.049)*sightSlope;
   float innerX=abs(inner.x-.5)-halfBay;
   float innerY=max(bottom-inner.y,inner.y-head+arch);
   float backEdge=max(innerX+.023,innerY+.014);
   float setback=max(d,backEdge);
   float recess=blockMask(setback,width);
   float sill=blockMask(max(horizontal-.052,abs(y-bottom+.021)-.026),width);
   float course=blockMask(abs(y-.95)-.024,width);
   float bars=min(abs(inner.x-.5)-(paired?.034:.01),abs(inner.y-.574)-.011);
   if(classical){
     bars=shop?abs(inner.y-.428)-.005:abs(inner.y-(attic?.65:.535))-.01;
     if(attic&&inner.y>.65){
       vec2 fan=vec2(inner.x-.5,(inner.y-.65)*1.84);
       bars=min(bars,min(abs(fan.x),abs(abs(fan.x)-fan.y))-.008);
     }
   }
   if(modern){
     bars=shop?abs(inner.x-.5)-.014:ribbon?abs(inner.y-.572)-.011:.5;
     if(pairedOffice)bars=min(bars,abs(inner.x-.5)-.029);
     if(lobby)bars=min(abs(abs(inner.x-.5)-.196)-.016,abs(inner.y-.612)-.017);
   }
   bars=min(bars,-backEdge-.021);
   float mullion=blockMask(bars,width);
   if(lobby){
     float stile=blockLine(inner.x-.5,.005,footprintPx.x*.5);
     mullion=max(mullion,stile*blockMask(inner.y-.62,width));
   }
   // A narrow glazing bar must not grow to fill the window as the orbit
   // foreshortens it. Keep the horizontal meeting rail on taller lights.
   if(!classical&&!modern){
     float fine=1.-smoothstep(.014,.073,blur);
     float upright=blockLine(inner.x-.5,paired?.034:.010,footprintPx.x);
     float meeting=blockLine(inner.y-.574,.015,footprintPx.y);
     float rim=blockMask(-backEdge-.021,width);
     float rail=max(blockLine(abs(inner.x-.5)-halfBay*.47,.005,footprintPx.x),
                    blockLine(abs(inner.y-.574)-.136,.005,footprintPx.y));
     if(garth&&shop){
       upright=blockLine(abs(inner.x-.5)-.226,.009,footprintPx.x);
       meeting=blockLine(inner.y-.612,.014,footprintPx.y);
       rail=blockLine(abs(inner.x-.5)-.089,.006,footprintPx.x)*smoothstep(.58,.63,inner.y);
     }
     mullion=max(max(rim,meeting),max(upright,rail*.69*fine));
   }
   float apron=blockMask(max(horizontal-.037,abs(y-.849+arch)-.033),width);
   float sharp=1.-smoothstep(.036,.17,blur);
   float clear=(1.-smoothstep(.18,.70,blur))*reveal;
   float inRow=step(0.,cell.y)*(1.-step(storeys,cell.y));
   float detail=clear*inRow*bayContrast;
   if(frontage==4.&&shop)detail=0.;
   if(frontage==3.){
     float along=blockStone.x;
     if((along>5.2&&along<23.35)||(along< -5.6&&along> -18.25))detail=0.;
   }
   float belt=blockMask(abs(y-.896)-.022,width);
   float drip=blockMask(max(horizontal-.052,abs(y-bottom+.094)-.055),width);
   float dressed=blockMask(abs(horizontal-.027)-.026,width);
   float pier=blockMask(.437-x,width);
   float arcade=shop||seed<.32?1.:.12;
   float gradient=.153*course+.34*apron+.43*sill-.223*belt-.37*drip;
   float casing=blockMask(d-.045,width)-opening;
   gradient+=casing*(.18-.38*step(.5,q.x))-.29*blockMask(abs(y-.156)-.015,width)*sill;
   gradient+=.106*blockMask(abs(y-.884+arch)-.01,width)*apron;
   gradient+=arcade*(.116*pier-.168*blockMask(abs(x-.42)-.018,width))+.108*dressed;
   float eaveShade=smoothstep(storeys-.23,storeys-.05,bays.y);
   if(modern)gradient*=.14;
   if(classical)gradient*=.41;
   float sillShade=blockMask(horizontal-.085,width+.028)*exp(-max(bottom-.029-y,0.)*22.)*blockMask(y-bottom+.023,width);
   // The underside of the eaves darkens before the last line of stone.
   float contact=1.-.42*eaveShade-.37*sillShade*sharp;
   diffuseColor.rgb*=mix(1.,max(.19,1.+gradient*sharp-opening*.69)*contact,detail);
   // Moulding normals turn into the jamb, then back towards the sky
   // at the arris of the sill. Use the derivative-filtered profiles so the
   // narrow highlights lose contrast at distance instead of crawling.
   float shoulder=blockLine(horizontal-.012,.017,footprintPx.x)*blockMask(vertical-.039,width);
   float headBed=blockLine(y-head+arch-.019,.02,footprintPx.y);
   float dripNose=blockLine(y-bottom+.004,.014,footprintPx.y);
   float returnEdge=blockLine(y-bottom+.047,.014,footprintPx.y);
   float slopeY=(.66*dripNose-.39*returnEdge-.32*headBed)*blockMask(horizontal-.057,width);
   vec3 sideN=vec3(blockNormal.z,0.,-blockNormal.x);
   cutNormal+=detail*sharp*(sideN*(.53*shoulder*sign(.5-q.x))+vec3(0.,slopeY,0.));
   cutNormal*=1.-opening*detail;
   if((garth||frontage==0.)&&!shop){
     // The lighter dressed edge and dark groove turn into the reveal.
     float outerBand=blockMask(d-.067,width)-blockMask(d-.008,width);
     float throat=blockLine(d-.052,.012,blur);
     float upper=blockMask(max(vertical-.061,horizontal-.104),width)*step(head,y);
     float stop=blockMask(x-.046,width)*upper;
     diffuseColor.rgb*=1.+detail*sharp*(.314*outerBand-.46*throat+.23*upper+.316*stop);
   }
   if(!modern&&!classical&&sharp>0.){
     // Sill returns have a darker underside and a pale nosing. At sash
     // heads a projecting keystone interrupts the concentric arch mould.
     float cornice=blockLine(y-bottom+.009,.012,footprintPx.y)*sill;
     float soffit=blockLine(y-bottom+.042,.012,footprintPx.y)*sill;
     float ring=blockLine(d-.045,.011,blur);
     float returnLine=blockLine(d-.02,.008,blur);
     float keyStone=blockMask(max(x-.047-.18*(y-head),abs(y-head-.061)-.056),width);
     float hoodShade=blockMask(horizontal-.087,width+.019)*blockMask(y-head-.002,width)
                *exp(-max(head-y,0.)*13.);
     float mould=.31*cornice-.54*soffit+.223*ring-.29*returnLine+.285*keyStone-.39*hoodShade;
     diffuseColor.rgb*=1.+sharp*detail*mould;
   }
   float guard=0.;
   if(classical){
     // The balustrade is behind the real top and bottom rails. Derivative
     // coverage lets the spindles recede together on the district view.
     float cornice=exp(-max(0.,1.-y)*18.);
     float stepLight=blockMask(abs(y-.875)-.012,width);
     if(shop){
       float channel=blockMask(abs(fract(y*10.)-.5)-.059,width*10.);
       float chamfer=blockMask(abs(fract(y*10.)-.369)-.061,width*10.);
       diffuseColor.rgb*=1.+detail*sharp*(-.56*channel+.25*chamfer-.22*exp(-abs(horizontal)*18.));
     }else if(!attic){
       float revealEdge=blockMask(d-.068,width)-opening;
       float moulding=blockMask(abs(d-.049)-.011,width)-blockMask(abs(d-.027)-.008,width);
       float ext=blockMask(horizontal-.107,width+.027);
       float hood=ext*exp(-max(head-y,0.)*21.)*blockMask(y-head,width);
       diffuseColor.rgb*=1.+detail*sharp*(.24*revealEdge+.32*moulding-.36*hood);
       if(cell.y==1.){
         float uprights=blockMask(abs(fract(q.x*17.)-.5)-.09,width*17.);
         float rails=blockMask(abs(abs(y-.299)-.066)-.006,width);
         guard=max(uprights*.71,rails)*blockMask(max(x-.288,abs(y-.299)-.075),width);
       }
     }
     diffuseColor.rgb*=1.+detail*sharp*(.27*stepLight-.54*cornice);
     if(attic){
       float bayRail=blockMask(max(x-.425,abs(y-.088)-.074),width);
       float turn=sin(clamp((y-.024)*24.,0.,3.142));
       float spindleX=fract(q.x*6.)-.5;
       float spindle=blockMask(abs(spindleX)-.274+.116*turn,width*6.);
       float lightReturn=.95-.76*spindleX+.19*sin(y*107.);
       diffuseColor.rgb*=1.+detail*sharp*bayRail*(spindle*lightReturn-.87);
       diffuseColor.rgb*=1.-detail*sharp*.28*blockMask(x-.388,width)*smoothstep(.76,.925,y);
     }
   }
   if(modern){
     float damp=exp(-max(1.-y,0.)*12.);
     float pierShadow=blockMask(.795-abs(mod(bays.x,2.)-1.),width+.083);
     diffuseColor.rgb*=1.-detail*sharp*(.34*damp+.11*pierShadow+.19*exp(-abs(bays.x-6.)*6.));
   }
   float shopFrame=blockMask(max(horizontal-.034,abs(y-.456)-.392),width);
   float shopId=blockHash(vec3(floor(cell.x/3.),7.1,seed));
   vec3 paint=shopId<.4?vec3(.08,.24,.209):shopId<.66?vec3(.385,.084,.064):vec3(.133,.207,.302);
   if(shop&&!classical&&!lobby){
     if(modern)paint=vec3(.077,.072,.063);
     float fascia=blockMask(max(x-.48,abs(y-.856)-.067),width);
     float gold=blockMask(abs(abs(y-.856)-.048)-.006,width);
     diffuseColor.rgb*=mix(vec3(1.),paint,detail*max(shopFrame,fascia));
     diffuseColor.rgb+=vec3(.34,.219,.083)*gold*fascia*sharp*detail;
   }
   float spandrel=0.;
   if(ribbon){
     float groove=blockMask(abs(fract(inner.x*19.)-.5)-.209,width*19.);
     float band=pairedOffice?.126:.208;
     spandrel=blockMask(abs(inner.y-.219)-band,width);
     vec3 bronze=vec3(.093,.076,.071)*(1.-.58*groove*sharp);
     diffuseColor.rgb=mix(diffuseColor.rgb,bronze,recess*detail*spandrel);
   }
   float pane=recess*(1.-sharp*max(spandrel,mullion));
   blockGlass=pane*detail;
   vec3 sash=classical?vec3(.815,.767,.684):mix(vec3(.055,.071,.074),vec3(.511,.495,.425),step(.4,seed));
   if(modern)sash=shop?vec3(.069,.06,.051):vec3(.143,.167,.184);
   if(classical&&shop)sash=vec3(.305,.402,.354);
   if(garth&&shop)sash=blockNormal.x<0.?vec3(.085,.048,.025):vec3(.014,.041,.041);
   float sashLip=blockLine(inner.y-.564,.006,footprintPx.y)*sharp;
   diffuseColor.rgb=mix(diffuseColor.rgb,sash*(.88+.18*hash+.37*sashLip),mullion*recess*detail*sharp);
   float frame=opening-recess;
   float jamb=innerX>innerY?mix(.28,.51,step(.5,inner.x)):mix(1.26,.074,step(.5,inner.y));
   vec3 bedStone=modern&&cell.y>=4.?vec3(.113,.148,.196):vColor.rgb;
   float inset=clamp((backEdge-d)*6.4,0.,1.);
   diffuseColor.rgb=mix(diffuseColor.rgb,bedStone*jamb*(.63+.37*inset),frame*detail*sharp);
   if(glassfordBay){
     // Keep the recessed stone returns and the upward-facing sill in
     // contact with the light. No wash above the lintel or across piers.
     float key=blockHash(vec3(floor(cell.x*.5),0.,seed*37.91));
     float facingReturn=1.-smoothstep(.0,.082,abs(backEdge));
     float rebateLight=max(0.,frame)*mix(.055,.153,jamb)*(.24+.76*facingReturn);
     float reflected=sill*blockMask(horizontal+.012,width)*.074*
       (1.-smoothstep(.0,.045,abs(y-bottom)))*(1.-.58*smoothstep(.0,halfBay,x));
     #ifdef VENVIEWER_LIT_BAYS
       float intensity=(.014+.97*airTime.z+.123*airTime.y);
     #else
       float intensity=.014;
     #endif
     practical+=shopKelvin(key)*shopOutput(key)*intensity*bedStone*
       detail*sharp*(rebateLight+reflected);
   }
   if(blockGlass>.001){
     vec3 interior=vec3(.017,.029,.042);
     float lightPool=.58;
     float roomKey=blockHash(vec3(floor(cell.x*.5),cell.y,seed*37.91));
     if(blur<.139){
       // Trace the view into a shallow room behind each opening. Clipping
       // against side walls, floor and ceiling keeps lamps and shelves in
       // that room even when looking almost parallel to Glassford Street.
       vec2 origin=vec2(inner.x-.5,inner.y-.5);
       vec2 ray=-sightSlope*vec2(lobby?.51:1.,.627);
       vec2 walls=(vec2(.505,.48)-sign(ray)*origin)/max(abs(ray),vec2(.0001));
       float depth=shop?1.57:.81+.33*roomKey;
       float t=clamp(min(walls.x,walls.y),0.,depth);
       vec2 hit=origin+t*ray;
       float roomWidth=width*(1.+2.*t);
       float back=smoothstep(depth-.02-roomWidth,depth+roomWidth,t);
       float side=smoothstep(.44-roomWidth,.50+roomWidth,abs(hit.x));
       float ceiling=smoothstep(.4-roomWidth,.48+roomWidth,hit.y);
       float dado=glassfordBay?1.-smoothstep(-.28,.04,hit.y):blockMask(hit.y+.129,roomWidth);
       float fixture=blockMask(max(abs(hit.x)-.218,abs(t-depth*.54)-.042),roomWidth)*ceiling;
       float glow=exp(-4.6*abs(hit.y-.311)-3.4*abs(hit.x));
       float divider=blockMask(abs(hit.x-.124+.287*(roomKey-.5))-.039,roomWidth)*back;
       float detailRoom=1.-smoothstep(.057,.139,blur);
       vec3 plaster=mix(vec3(.072,.052,.036),vec3(.044,.074,.116),roomKey);
       float reflection=.79+.48*side+.27*back-.53*dado-.34*divider-.28*ceiling;
       interior=mix(interior,plaster*reflection*(.55+.69*hash),detailRoom);
       lightPool=mix(lightPool,.19+.42*reflection+.81*glow+1.83*fixture,detailRoom);
       vec2 lining=inner-.076*sightSlope;
       float shade=step(.673,hash)*smoothstep(-width,width,lining.y-.24-.49*fract(hash*17.));
       float slats=blockLine(fract(lining.y*26.)-.5,.196,footprintPx.y*26.);
       float curtain=blockMask(halfBay*(.771+.24*hash)-abs(lining.x-.5),width*1.5);
       float pleat=.86+.14*sin(lining.x*81.+hash*9.)*(1.-smoothstep(.012,.042,blur));
       vec3 cloth=mix(vec3(.255,.206,.137),vec3(.32,.344,.33),roomKey)*pleat;
       if(classical&&shop){
         // Preserve the muted green screen behind these sashes. A recessed
         // sill and gathered voile keep the midday lights from going black.
         float linen=step(.33,hash)*smoothstep(-width,width,lining.y-.42-.17*fract(hash*7.));
         interior=mix(vec3(.032,.076,.074),vec3(.121,.217,.185),smoothstep(.24,.618,inner.y));
         interior=mix(interior,cloth*(1.-.33*slats*sharp),linen*.81);
         // Lower glazed screens with individual fanlights. A run of
         // green glass still belongs to the same ground-floor interior.
         float topLight=smoothstep(.411-width,.448+width,inner.y);
         float rail=blockLine(lining.y-.443,.019,footprintPx.y);
         float screen=blockMask(lining.y-.411,width);
         float rib=blockLine(fract(lining.x*19.)-.5,.147,19.*footprintPx.x);
         float frames=blockLine(abs(lining.x-.5)-.239,.016,footprintPx.x);
         interior=mix(interior,plaster*(.31+.98*reflection),topLight*(1.-.76*linen)*detailRoom);
         interior*=1.-.64*max(rail,frames)*sharp-.187*screen*rib*sharp;
         // Diffuse glass and pleated screens soften the interior. A sharp
         // image of the wall/floor junction should never traverse the voile.
         float surround=smoothstep(.0,.084,-backEdge);
         float fibres=mix(1.,pleat/.86,.52*topLight);
         float falloff=1.-smoothstep(.035,.39,abs(inner.y-.602+.067*hash));
         float through=mix(.184,.379,topLight)*(.78+.22*surround)*fibres*(.87+.35*falloff);
         lightPool=mix(.58,through*(.88+.19*hash),detailRoom);
         float reading=exp(-10.*abs(lining.y-.56)-7.*abs(lining.x-.39-.22*roomKey));
         float upright=blockLine(lining.x-.365,.012,footprintPx.x);
         float drape=blockMask(lining.y-.614+.051*hash,width);
         float rimLight=blockLine(lining.y-.655,.008,footprintPx.y);
         float detailLit=(.24+.84*hash)*smoothstep(.39,.83,roomKey);
         interior*=1.-.63*sharp*topLight*max(drape*upright,rimLight);
         practical+=blockGlass*detailRoom*vec3(.334,.182,.076)*(reading+.52*rimLight)*detailLit;
       }else if(!shop){
         float folds=classical?.87:modern?.213:.39;
         interior=mix(interior,cloth,curtain*folds*detailRoom);
         interior=mix(interior,cloth*(.76-.21*slats*sharp),shade*detailRoom);
         lightPool*=1.-detailRoom*max(.48*curtain*folds,.62*shade);
       }else{
         float display=blockMask(abs(lining.y-.285)-.017,width);
         float riser=blockMask(lining.y-.246,width);
         vec3 joinery=vec3(.104,.059,.037)*(.54+.46*display);
         interior=mix(interior,joinery,detailRoom*max(display,riser));
         float strip=blockMask(abs(lining.y-.641)-.013,width);
         float accent=strip*blockMask(abs(lining.x-.5)-.238,width);
         float revealLight=exp(-10.*abs(lining.y-.585)-3.*abs(lining.x-.5));
         lightPool*=1.+detailRoom*(.42*display-.8*riser+.78*accent+.69*revealLight);
         // At the recessed display plane, amber pendants and grouped
         // shelves read through the glazing. Fade the fittings below 1 px.
         float small=1.-smoothstep(.012,.072,blur);
         vec2 pendant=vec2(abs(lining.x-.5)-.146,lining.y-.563-.048*shopId);
         float shadeCap=blockMask(max(abs(pendant.x)-.036+.53*pendant.y,abs(pendant.y)-.022),width);
         float bulb=blockMask(length(pendant*vec2(1.,1.42))-.018,width);
         float cable=blockLine(pendant.x,.004,footprintPx.x)*step(.021,pendant.y);
         float halo=exp(-16.*length(pendant));
         float shelf=blockLine(abs(lining.y-.389)-.068,.008,footprintPx.y);
         float unit=abs(fract(lining.x*13.+hash)-.5);
         float stock=blockMask(unit-.217,width*13.)*step(.32,lining.y)*step(lining.y,.422+.027*unit);
         float fixtures=small*(1.-float(modern));
         interior=mix(interior,vec3(.042,.024,.011),fixtures*max(cable,max(shelf,stock)));
         interior+=detailRoom*vec3(.23,.141,.065)*(.34*revealLight+.75*accent);
         lightPool+=fixtures*(3.15*bulb+.47*shadeCap+.91*halo);
         blockWarmth+=fixtures*(.215*bulb+.039*shadeCap+.019*halo)*blockGlass;
         if(modern){
           // Glazed lobby and adjacent hotel. A warm soffit frames
           // the deep cooler recess, with a counter on the inner plane
           // and bronze pulls set on the glass itself.
           float openLobby=float(lobby);
           vec2 plane=inner-sightSlope*vec2(lobby?.09:.18,.121);
           float ceilingEdge=.72-.134*openLobby;
           float trough=blockLine(plane.y-ceilingEdge,.013,footprintPx.y);
           float flutes=blockLine(fract(plane.x*(lobby?47.:27.))-.5,.187,footprintPx.x*27.);
           float oak=smoothstep(.24,.34,abs(plane.x-.5));
           vec3 innerWall=mix(vec3(.023,.033,.036),vec3(.18,.093,.044)*(.87-.41*flutes*sharp),oak);
           float bloom=exp(-6.4*abs(plane.y-ceilingEdge));
           float pelmet=blockMask(plane.y-.312+.093*openLobby,width);
           float oakRail=blockLine(plane.y-.312+.093*openLobby,.018,footprintPx.y);
           vec3 plinth=mix(vec3(.032,.023,.019),vec3(.172,.121,.062),oakRail);
           vec3 vestibule=mix(innerWall*(1.+bloom),plinth,pelmet);
           float handle=blockLine(abs(inner.x-.5)-.031,.004,footprintPx.x*.5)
              *blockMask(abs(inner.y-.292)-.118,width)*openLobby;
           vestibule=mix(vestibule,vec3(.625,.411,.182),handle);
           float valance=blockMask(inner.y-.157,width)*(1.-openLobby);
           vestibule=mix(vestibule,vec3(.016,.031,.042),valance);
           interior=mix(interior,vestibule,detailRoom);
           // Recessed bar and seating occupy the same atlas as the
           // smaller shop interiors. A continuous rear plane spans the
           // six hotel panes. Separate the counter and chairs by depth.
           vec2 barUV=clamp(vec2(.339*plane.x+.082*cell.x,.89*plane.y+.07),.013,.986);
           vec3 lounge=texture2D(shopInk,vec2(.5,0.)+.5*barUV).rgb;
           lounge*=lounge;
           float frameUpper=smoothstep(.332,.366,plane.y)*blockMask(plane.y-.686,width);
           float recessLight=frameUpper*(1.-openLobby)*(.46+.31*hash);
           interior=mix(interior,lounge+.018,recessLight);
           practical+=blockGlass*detailRoom*lounge*recessLight*.74;
           // Pendant stems and brass-edged opal shades are visible
           // above a low chair. The entrance itself remains clear.
           vec2 seatUV=inner-.051*sightSlope;
           float offset=.23+.53*hash;
           float chairBack=blockMask(max(abs(seatUV.x-offset)-.122,abs(seatUV.y-.291)-.067),width);
           float seat=blockMask(max(abs(seatUV.x-offset-.044)-.166,abs(seatUV.y-.205)-.032),width);
           float furniture=max(seat,chairBack)*(1.-openLobby)*sharp*step(.317,hash);
           float seam=blockLine(seatUV.y-.343,.008,footprintPx.y)*chairBack;
           interior=mix(interior,vec3(.091,.037,.02)+seam*vec3(.23,.142,.088),furniture);
           vec2 pendantUV=plane-vec2(.36+.32*hash,.52+.118*roomKey);
           float cord=blockLine(pendantUV.x,.006,footprintPx.x)*smoothstep(.019,.041,pendantUV.y);
           float lamp=blockMask(length(pendantUV*vec2(1.,1.48))-.043,width);
           float shadeTop=blockMask(max(abs(pendantUV.y-.023)-.009,abs(pendantUV.x)-.052),width);
           float hangs=sharp*(1.-openLobby)*step(.53,hash);
           interior*=1.-.74*hangs*max(cord,shadeTop);
           practical+=blockGlass*hangs*vec3(1.91,1.22,.47)*lamp;
           float poolHeight=plane.y-.439+.078*openLobby;
           float spot=exp(-7.8*abs(poolHeight)-7.*abs(plane.x-.34-.27*hash));
           float lobbyLight=.92*trough+.117*bloom+.079*oakRail+.15*spot;
           float level=(.16+.68*hash+.79*openLobby);
           practical+=blockGlass*detailRoom*vec3(.715,.375,.136)*level*(lobbyLight+.19*handle);
           lightPool*=.39+.52*lobbyLight;
         }
       }
     }
     // Pale sky near the head, street at the foot. Oblique reflections
     // remain visible against the shaded side of the street.
     if(shop&&!classical&&!lobby&&!modern){
       // Trace into the front quarter of the room, retaining a view of
       // the lit back bar even at glancing angles. Shade the jamb separately.
       vec2 roomUV=clamp(vec2((inner.x-.5)*.93+.5,1.05*inner.y+.118)-.071*sightSlope,.014,.986);
       roomUV.x=roomUV.x*.65+.31*hash;
       roomUV.y=roomUV.y*(.67+.27*roomKey)+.054*hash;
       roomUV.x=mix(roomUV.x,1.-roomUV.x,step(.61,shopId));
       vec2 uv=.5*roomUV+vec2(.5*(garth?step(0.,blockNormal.x):step(.39,shopId)),0.);
       vec3 interiorInk=texture2D(shopInk,uv).rgb;
       interiorInk*=interiorInk;
       float windowLight=1.-smoothstep(.04,.116,blur);
       float bar=step(.143,inner.y)*windowLight;
       float glow=(.36+.28*roomKey+.29*hash)*(garth?1.:.29+.87*smoothstep(.156,.32,shopId));
       if(mod(cell.x,3.)==1.)glow*=.13;
       interiorInk=mix(interiorInk,vec3(dot(interiorInk,vec3(.24,.67,.09))),.22);
       practical+=bar*blockGlass*interiorInk*(.317+1.08*interiorInk)*glow;
       interior=mix(interior,interiorInk*(.59*glow)+vec3(.009,.015,.017),windowLight);
       lightPool*=.58;
     }
     if(!shop&&frontage!=4.){
       // Slightly different apertures on each floor, half-drawn linen
       // and warm task lights. Keep the reflected street above these.
       float linenAmount=fract(hash*26.3);
       float seam=abs(inner.x-.5-.057*sightSlope.x);
       float folds=.71+.29*sin(seam*123.+seed*2.7)*(1.-smoothstep(.016,.044,blur));
       float curtain=smoothstep(-width,width,seam-halfBay*(.23+.81*linenAmount));
       vec3 voile=mix(vec3(.127,.161,.194),vec3(.55,.465,.308),roomKey);
       float daylightFold=curtain*(1.-smoothstep(.039,.119,blur))*(modern&&cell.y<4.?.09:.85);
       interior=mix(interior,voile*folds,daylightFold*.74);
       float activeOffice=smoothstep(.42,.88,.63*roomKey+.37*hash)*(.175+.975*hash);
       // For deeper windows the light is a soft patch reflected from a
       // warm side wall, interrupted by the meeting rail and curtains.
       float revealShade=1.-smoothstep(.011,.13,blur);
       float pool=exp(-5.3*abs(inner.x-.5+.184*(hash-.5))-5.7*abs(inner.y-.64));
       practical+=blockGlass*activeOffice*vec3(.335,.148,.041)*(.114+.85*pool)
                   *(1.-.61*curtain)*revealShade;
       float overhead=exp(-17.*abs(inner.y-.71)-4.2*seam);
       // Keep an occupied office legible through the glass. A negative
       // silhouette on the lit band, a task light below the blind and
       // intermittent shelving break up the unbroken pools of colour.
       vec2 work=inner-sightSlope*vec2(.129,.085);
       float ledge=.38+.04*roomKey;
       float desk=blockMask(max(abs(work.x-.47)-.239,abs(work.y-ledge)-.017),width);
       float upright=blockMask(max(abs(work.x-.49-.23*(hash-.5))-.076,abs(work.y-ledge-.089)-.062),width);
       float silhouette=sharp*max(desk,upright)*step(.441,roomKey)*step(.397,hash);
       interior=mix(interior,vec3(.019,.016,.014),silhouette*.78);
       // The blind and furniture mask the lit room as well as the day
       // reflectance. Preserve a lower average intensity at distance.
       float occupied=(.58+.34*overhead)*(1.-.54*curtain)*(1.-.81*silhouette);
       lightPool*=mix(.65,occupied,revealShade);
       float strip=blockMask(max(abs(work.x-.51)-.101,abs(work.y-.688)-.008),width);
       practical+=blockGlass*activeOffice*sharp*vec3(.739,.524,.256)*strip;
       practical*=1.-.84*silhouette;
       practical+=blockGlass*activeOffice*vec3(.177,.092,.036)*(.43+overhead)*(1.-.74*curtain);
     }
     paneShade=(.79+.43*hash)*(.91+.39*smoothstep(.156,.702,inner.y));
     if(garth&&shop)paneShade*=.74;
     paneShade*=1.-.56*exp(min(0.,backEdge)*21.)*sharp;
     diffuseColor.rgb=mix(diffuseColor.rgb,interior*paneShade,blockGlass);
     float lit=shop?shopOutput(roomKey):.24*smoothstep(.72,.94,hash)+.68*smoothstep(.53,.72,roomKey);
     // Counter the cool exterior fill for practical lights only.
     lampColour=shopKelvin(roomKey);
     blockWarmth+=lit*lightPool*blockGlass*paneShade;
     if(shop)blockWarmth+=.026*lightPool*blockGlass*paneShade;
   }
   if((garth||frontage==0.)&&shop){
     // Panelled stall riser beneath the plate glass. Every third opening
     // is an entrance, with a pair of bronze pull handles and a kick plate.
     bool entryBay=mod(cell.x,3.)==1.;
     float stile=abs(inner.x-.5);
     float kick=entryBay?.103:.213;
     float board=recess*detail*blockMask(inner.y-kick,width);
     float brassRail=blockLine(inner.y-kick,.007,footprintPx.y)*recess;
     float rebate=max(abs(stile-.174)-.125,abs(inner.y-.129)-.043);
     float bevel=blockLine(rebate,.009,width);
     float strip=blockLine(inner.x-.5,.021,footprintPx.x);
     float handle=blockLine(stile-.063,.01,footprintPx.x)*blockMask(abs(inner.y-.329)-.082,width);
     vec3 brass=vec3(.531,.284,.08);
     vec3 timber=garth?(blockNormal.x<0.?vec3(.063,.039,.025):vec3(.013,.045,.04)):paint*.19;
     float framing=board;
     vec3 panel=timber*(1.+bevel*.92-2.1*(inner.y-.10));
     if(entryBay){
       framing=max(framing,recess*max(strip,handle)*detail);
       panel=mix(timber,brass,.68*board+handle*.32);
       practical+=recess*detail*brass*handle*.32;
     }
     diffuseColor.rgb=mix(diffuseColor.rgb,panel,framing);
     diffuseColor.rgb=mix(diffuseColor.rgb,brass,brassRail);
     practical+=brass*brassRail*.125;
     blockGlass*=1.-framing;
     blockWarmth*=1.-framing;
   }
   guard*=sharp*detail;
   diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.045,.049,.041),guard);
   blockGlass*=1.-guard;
   blockWarmth*=1.-guard;
 }else if(storeys==-3.||storeys==-4.){
   // Individual sash lights over the lower roofs and on the surveyed
   // street return. The stone throat and the set-back timber have two
   // different sight lines. Keep the painted rails crisp as they overlap.
   vec2 p=bays-.5;
   vec2 fw=max(.003*vec2(1.),footprintPx);
   float fine=1.-smoothstep(.077,.235,blur);
   vec2 opening=abs(p)-vec2(.435,.426);
   float hole=blockMask(opening.x,.57*fw.x)*blockMask(opening.y,.57*fw.y);
   vec2 inner=p-vec2(.106,.063)*sightSlope;
   vec2 edge=abs(inner)-vec2(.409,.411);
   float back=blockMask(edge.x,.58*fw.x)*blockMask(edge.y,.58*fw.y)*hole;
   float sashFrame=max(blockMask(-edge.x-.041,.54*fw.x),blockMask(-edge.y-.031,.54*fw.y));
   float transom=blockLine(inner.y-.028,.026,fw.y);
   float mullion=blockLine(inner.x,.019,fw.x);
   float bars=max(transom,mullion);
   float thin=blockLine(abs(inner.y-.028)-.183,.005,fw.y)*.54;
   float painted=max(sashFrame,max(bars,thin*fine))*fine;
   float glass=back*(1.-painted);
   float top=blockLine(p.y-.457,.036,fw.y);
   float nose=blockLine(p.y+.446,.024,fw.y);
   float drip=blockLine(p.y+.484,.017,fw.y);
   float bed=blockLine(abs(p.x)-.46,.024,fw.x);
   vec3 stoneTint=diffuseColor.rgb;
   vec3 casing=stoneTint*(.94+fine*(.344*top+.78*nose-.641*drip+.126*bed));
   float jamb=edge.x>edge.y?mix(.22,.51,step(0.,inner.x)):mix(.78,.064,step(0.,inner.y));
   casing=mix(casing,stoneTint*jamb,hole);
   vec3 paint=vec3(.546,.518,.454)*(.69+.26*seed+.25*transom);
   float shade=1.-.57*exp(min(0.,max(edge.x,edge.y))*13.)*fine;
   vec3 interior=mix(vec3(.011,.019,.028),vec3(.041,.034,.03),seed);
   float blindHeight=storeys==-4.?-.48:seed>.688?.213-.574*fract(seed*6.25):.62;
   float blinds=smoothstep(-fw.y,fw.y,inner.y-.068*sightSlope.y-blindHeight);
   float fold=blockLine(fract((inner.y-.068*sightSlope.y)*12.)-.5,.171,fw.y*12.);
   vec3 linen=mix(vec3(.218,.211,.186),vec3(.305,.258,.193),seed);
   interior=mix(interior,linen*(.815-.198*fold*fine),blinds);
   vec3 frame=mix(interior*shade,paint,painted);
   diffuseColor.rgb=mix(diffuseColor.rgb,mix(casing,frame,back),reveal);
   paneShade=(.28+.27*seed)*shade*(1.-.64*blinds);
   blockGlass=glass*reveal;
   float lightKey=blockHash(vec3(seed*24.6,floor(blockStone.x*.31),floor(blockStone.y*.22)));
   blockWarmth=blockGlass*smoothstep(.62,.85,lightKey)*(.51-.34*blinds);
 }else if(storeys==-10.){
   float divider=blockLine(fract(bays.x+.5)-.5,.044,footprintPx.x);
   float seam=max(blockLine(bays.y-1.,.071,footprintPx.y),blockLine(bays.y,.081,footprintPx.y));
   float glazing=(1.-max(divider,seam))*reveal;
   blockGlass=glazing;
   paneShade=.54+.34*bays.y+.31*seed;
   diffuseColor.rgb*=.24+.69*glazing;
   quarryRoughness=.54-.31*glazing;
 }else if(storeys==-9.){
   float row=floor(blockFace.w);
   float ink=texture2D(shopInk,vec2(bays.x,1.-(row+1.-bays.y)*.125)).r;
   if(row==0.){
     diffuseColor.rgb=mix(vec3(.734,.682,.548),vec3(.019,.021,.022),ink);
   }else{
     vec3 gold=vec3(.981,.73,.387);
     diffuseColor.rgb=mix(diffuseColor.rgb,gold,ink);
     practical+=gold*ink*.294;
   }
 }else if(storeys==-8.){
   // No opposing street on a skylight. Reflect only its hemisphere.
   blockGlass=reveal;
   float seal=smoothstep(.03,.16,bays.y);
   paneShade=seal*(.59+.23*bays.y+.17*blockNormal.x+.18*blockNormal.z);
   diffuseColor.rgb*=.32+.57*bays.y;
 }else if(storeys<=-5.){
   vec2 edge=abs(bays-.5);
   float w=max(.003,blur*.48);
   float frame=blockMask(max(edge.x-.43,edge.y-.457),w);
   float sash=blockMask(min(edge.x-.018,edge.y-.013),w);
   vec3 trim=vec3(.038,.105,.101);
   blockGlass=frame*(1.-.78*sash)*reveal;
   vec3 glass=vec3(.028,.061,.078);
   if(storeys==-7.){
     blockGlass=0.;
     trim+=vec3(.35,.204,.083)*blockMask(abs(edge.y-.409)-.021,w);
   }
   diffuseColor.rgb=mix(diffuseColor.rgb,mix(trim,glass,blockGlass),reveal);
   blockWarmth=blockGlass*.86;
 }else if(storeys==-2.){
   float fluting=.79+.17*bays.y+.24*smoothstep(.82,1.,bays.y);
   float grime=texture2D(blockGrain,blockStone.xy*vec2(.191,.24)).g-.5;
   diffuseColor.rgb*=1.+reveal*(.37*grime+bays.x*(fluting-1.));
 }else if(storeys==-1.){
   // Follow the ridge on pitched roofs. Compensate for foreshortening
   // so the slate courses step at a constant spacing down the slope.
   float pitched=1.-step(.99,blockNormal.y);
   vec2 fall=pitched>.5?normalize(blockNormal.xz):mix(vec2(0.,1.),vec2(1.,0.),step(.42,seed));
   vec2 uv=vec2(dot(bays,vec2(fall.y,-fall.x)),dot(bays,fall)/max(.48,blockNormal.y));
   vec2 footprintRoof=max(fwidth(uv),vec2(.0001));
   float sharp=1.-smoothstep(.104,.59,max(footprintRoof.x,footprintRoof.y));
   vec4 grime=texture2D(blockGrain,uv*vec2(.098,.079)+17.*seed)-.5;
   float tarnish=.62*grime.g+.27*grime.b+.16*grime.r;
   float patina=smoothstep(.086,.268,tarnish);
   float lap=0.;
   if(sharp>0.){
     if(pitched>.5){
       // True staggered slate, with an exposed lower lip and a darker
       // return above each new course. Close the laps before aliasing.
       vec2 tile=uv*vec2(3.04,4.21);
       tile.x+=.5*mod(floor(tile.y),2.);
       vec2 gaps=fract(tile+.5)-.5;
       vec2 cover=footprintRoof*vec2(3.04,4.21);
       float edge=blockLine(gaps.y+.066,.048,cover.y);
       float trough=blockLine(gaps.y-.043,.079,cover.y);
       float joint=blockLine(gaps.x,.029,cover.x);
       float slip=blockHash(vec3(floor(tile),seed))-.5;
       float resolve=1.-smoothstep(.29,.99,max(cover.x,cover.y));
       lap=(.46*slip+.41*edge-.68*trough-.44*joint+.16*(fract(tile.y)-.5))*resolve;
       vec3 downhill=normalize(blockNormal*blockNormal.y-vec3(0.,1.,0.));
       cutNormal=downhill*reveal*resolve*(.226*(edge-trough)+.043*slip);
     }else{
       // The flat bays are weathered lead sheets, in long runs with
       // rolled seams and staggered cross laps, not oversized roof slates.
       vec2 sheet=uv*vec2(1.23,.383);
       sheet.y+=.47*mod(floor(sheet.x),2.);
       vec2 edge=fract(sheet+.5)-.5;
       float toe=blockLine(edge.x-.036,.038,footprintRoof.x*1.23);
       float bead=blockLine(edge.x+.027,.029,footprintRoof.x*1.23);
       float crossLap=blockLine(edge.y,.011,footprintRoof.y*.383);
       float tone=blockHash(vec3(floor(sheet),seed))-.5;
       lap=(.235*tone-.59*toe+.48*bead-.44*crossLap)*sharp;
       cutNormal=vec3(fall.y,0.,-fall.x)*sharp*reveal*.27*(bead-toe);
     }
   }
   // Downhill runoff and fine zinc oxidation in the seams.
   vec4 roofWash=texture2D(blockGrain,uv*vec2(.29,.053)+seed*3.)-.5;
   diffuseColor.rgb*=1.+reveal*(.63*tarnish+.25*grime.a+.42*roofWash.b+.27*roofWash.r+lap);
   diffuseColor.rgb*=1.+reveal*vec3(.114,.035,-.097)*(roofWash.g+1.43*grime.g);
   diffuseColor.rgb*=mix(vec3(1.),vec3(.905,.908,.743),patina*reveal);
   quarryRoughness=clamp(.604+.103*pitched+.222*tarnish+.121*lap,.45,.88);
   roofSheen=reveal*(.65+.22*pitched+.29*tarnish+.46*lap);
   // The plan stays in world metres. Shape the silhouette of felt,
   // standing-seam zinc, copper and grey slate through both pigment
   // and reflectance, rather than applying the same blue to every roof.
   vec3 roofPlan=texture2D(roofInk,bays/256.+.5).rgb;
   float nearRoof=1.-smoothstep(111.,126.,max(abs(bays.x),abs(bays.y)));
   roofPlan=mix(vec3(.502,0.,0.),roofPlan,nearRoof);
   float damp=clamp(.35-.83*roofWash.g+1.7*grime.g,0.,1.);
   float coping=roofPlan.b;
   float lantern=roofPlan.g;
   vec3 dryLead=mix(vec3(.87,.91,.975),vec3(1.31,1.15,.903),smoothstep(.27,.59,seed));
   vec3 mineralRoof=mix(dryLead,vec3(.814,.963,.989),smoothstep(.705,.858,seed));
   diffuseColor.rgb*=mix(vec3(1.),mineralRoof,1.-.46*pitched);
   diffuseColor.rgb*=max(.117,roofPlan.r*1.973)*(.94+.18*damp);
   diffuseColor.rgb+=coping*mix(vec3(.27,.244,.199),vec3(.406,.308,.208),seed);
   diffuseColor.rgb+=vec3(.047,.103,.141)*lantern;
   roofSheen*=.25+.48*damp+.213*pitched;
   roofSheen+=reveal*(3.07*lantern+.28*coping);
   quarryRoughness=mix(quarryRoughness,.28,lantern);
   diffuseColor.rgb=mix(vec3(.355,.334,.297),diffuseColor.rgb,.26+.74*reveal);
 }
`
function blockMaterial(air,cityDir,level,blocks) {
  const mat=new T.MeshStandardMaterial({vertexColors:true,roughness:.86})
  mat.name='Merchant City · sandstone and lead'
  const bayContrast={value:.974}, districtWindows={value:1}
  const blockGrain={value:quarrySample()},shopInk={value:shopAtlas()}
  const roofInk={value:roofCourses(blocks)}
  mat.addEventListener('dispose',()=>roofInk.value.dispose())
  mat.addEventListener('dispose',()=>shopInk.value.dispose())
  mat.addEventListener('dispose',()=>blockGrain.value.dispose())
  mat.userData={bayContrast,districtWindows}
  mat.onBeforeCompile=s=>{
    Object.assign(s.uniforms,{cityDir,level,bayContrast,districtWindows,blockGrain,shopInk,roofInk})
    s.vertexShader=blockCutawayGLSL+`
      uniform vec2 cityDir;
      uniform float level;
      attribute vec4 blockBox;
      attribute vec4 blockDetail;
      attribute float blockGround;
      attribute vec2 parcel;
      varying vec4 blockFace;
      varying float reveal;
      varying vec3 blockStone;
    `+s.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      float scaleY=blockScale(blockBox,cityDir,level);
      // Cut away in metres so sills and chimneys never telescope.
      transformed.y-=(1.-scaleY)*parcel.y;
      blockFace=blockDetail;
      blockStone=vec3(dot(position.xz,vec2(normal.z,-normal.x)),position.y,position.y-blockGround);
      reveal=smoothstep(.02,.48,scaleY);
    `)
    const light=air?'(.97*airTime.z+.123*airTime.y)':'0.'
    s.fragmentShader=relief+s.fragmentShader
      .replace('#include <color_fragment>','#include <color_fragment>\n'+finish)
      .replace('#include <roughnessmap_fragment>',`
        #include <roughnessmap_fragment>
        roughnessFactor=quarryRoughness;
        roughnessFactor=mix(roughnessFactor,.33,blockGlass);
      `)
      .replace('#include <normal_fragment_maps>',`
        #include <normal_fragment_maps>
        normal=normalize(normal+mat3(viewMatrix)*cutNormal);
      `)
      .replace('#include <opaque_fragment>',`
        // The district height field and snow need the unperturbed plane.
        normal=nonPerturbedNormal;
        // A cool daylight return follows the reflected street and sky as
        // the camera travels. Keep the lamps behind each sash and blind.
        vec3 reflectedStreet=reflect(-blockView,blockNormal);
        float openSky=smoothstep(-.23,.33,reflectedStreet.y+.11*clamp(blockStone.z/16.,0.,1.));
        vec3 daylight=mix(vec3(.024,.037,.062),vec3(.168,.273,.391),openSky);
        // Reflect a virtual opposing frontage a street-width away. The
        // projected openings move continuously with the eye, unlike tint
        // baked into the windows. Preserve the warm room lights after dark.
        if(blockGlass>.001&&storeys!=-8.&&storeys!=-10.&&blur<.124){
          // A little pane-to-pane wedge and waviness in older glass
          // break the reflected cornice without moving the sash itself.
          float wedge=blockHash(vec3(floor(blockFace.xy),seed*8.32))-.5;
          vec2 bow=sin(blockStone.xy*vec2(4.7,3.7)+seed*42.+wedge*7.);
          float age=frontage==1.?.39:1.;
          // The two main elevations see the opposite tenements and
          // the gap along Garth Street. Use their measured stand-off
          // and roof datums from the same district mesh. Waviness is
          // fixed to the pane, so a passing reflection stays coherent.
          bool acrossGlassford=(frontage==1.||frontage==2.)&&blockNormal.z<-.99;
          float setback=acrossGlassford?(frontage==1.?16.15:15.37):16.8;
          vec2 mirror=blockStone.xy-setback*sightSlope+age*(.117*bow+vec2(.41,.21)*wedge);
          vec2 opposite=mirror*vec2(.36,.27);
          vec2 lite=abs(fract(opposite)-.5);
          float lens=min(.49,.017+blur*1.21/facingBay);
          float voids=blockMask(max(lite.x-.204,lite.y-.292),lens);
          float cornice=blockMask(abs(lite.y-.413)-.031,lens);
          float bevels=blockMask(max(lite.x-.232,lite.y-.318),lens)-voids;
          // Sloping slate, chimneys and unequal neighbouring eaves break
          // the horizon reflected in the zinc-clad attic. Keep the return
          // below white and let the reflected cloud bank darken towards
          // the zenith even while the camera is looking down from above.
          float stack=blockMask(abs(fract(opposite.x*.294)-.25)-.057,.016+.21*lens);
          float ridge=1.-abs(fract(opposite.x*.182+.39)*2.-1.);
          float roofLine=14.12+1.36*sin(opposite.x*.81)+1.17*ridge+.89*stack;
          if(acrossGlassford){
            float across=-mirror.x;
            float edgeSoft=.26+2.4*lens;
            float west=1.-smoothstep(-5.69-edgeSoft,-5.69+edgeSoft,across);
            float east=smoothstep(5.21-edgeSoft,5.21+edgeSoft,across);
            float end=smoothstep(34.79-edgeSoft,34.79+edgeSoft,-across);
            roofLine=mix(2.42,11.42,west)+11.45*east+11.29*end;
            roofLine+=.78*(ridge-.5)+.94*stack;
          }
          float horizon=mirror.y-roofLine;
          float airGap=smoothstep(-.23-lens,.23+lens,horizon);
          float lightSide=blockHash(vec3(floor(opposite.x*.22),.74,seed));
          vec3 wall=mix(vec3(.109,.114,.148),vec3(.417,.319,.221),lightSide)*(1.-.86*voids+.71*cornice+.51*bevels);
          wall*=.29+.71*smoothstep(-3.,6.,mirror.y);
          vec3 asphalt=mix(vec3(.074,.085,.103),vec3(.236,.215,.192),smoothstep(-6.,-3.8,mirror.y));
          wall=mix(asphalt,wall,smoothstep(-4.4,-3.4,mirror.y));
          float cirrus=blockWash(mirror*vec2(.173,.51)+vec2(seed,0.));
          float altitude=smoothstep(-.44,5.7,horizon+.94*cirrus);
          vec3 skyGlass=mix(vec3(.432,.554,.663),vec3(.081,.196,.373),altitude);
          skyGlass*=.715+.42*cirrus+.23*wedge;
          vec3 lead=vec3(.049,.074,.105)*(.73+.47*ridge);
          wall=mix(wall,lead,smoothstep(-1.87-lens,-1.42+lens,horizon));
          float resolve=1.-smoothstep(.052,.124,blur);
          // Keep double glazing distinct from a uniformly luminous
          // panel. Reflected meeting rails on the opposite side stay
          // registered to the reflected openings, even while orbiting.
          float glazingBar=max(blockLine(lite.x,.014,lens),blockLine(lite.y-.071,.014,lens));
          wall+=vec3(.105,.098,.081)*voids*glazingBar*resolve;
          daylight=mix(daylight,mix(wall*vec3(.913,1.,1.13),skyGlass,airGap),resolve);
          #ifdef VENVIEWER_LIT_BAYS
            // Warm opposing elevations only as the key reaches them.
            float returnSun=max(0.,-dot(blockNormal,airSolar))*airTime.x*(1.-airWeather.x);
            float reach=returnSun*smoothstep(-2.,13.,mirror.y);
            daylight*=mix(vec3(1.),vec3(1.71,1.39,1.08),reach*(1.-airGap));
            daylight*=mix(vec3(1.),vec3(1.28,.93,.61),airTime.y*.84);
          #endif
        }
        float fresnel=.379+1.06*pow(1.-min(1.,facingBay),3.);
        outgoingLight+=daylight*blockGlass*paneShade*fresnel*${air?'(1.-.959*airTime.z)':'1.'};
        outgoingLight+=vec3(.028,.044,.065)*roofSheen*openSky*(.5+fresnel)*${air?'airTime.x*(1.+.55*airWeather.y)':'1.'};
        vec3 districtEmission=practical*districtWindows+lampColour*blockWarmth*districtWindows*(${light}+.014);
        #ifndef VENVIEWER_LIT_BAYS
          outgoingLight+=districtEmission;
        #endif
        #include <opaque_fragment>
      `)
  }
  if(air)mat.defines.VENVIEWER_LIT_BAYS=1
  air?.coat(mat,'city')
  mat.customProgramCacheKey=()=>air?'district-air-62-spill':'district-62-spill'
  return mat
}

export function districtBlocks(city,air,cityDir,level,{tileSize=32,height=pavement}={}) {
  if(!Number.isFinite(tileSize)||tileSize<=0)throw Error('Invalid district tile size')
  const blocks=survey(city), material=blockMaterial(air,cityDir,level,blocks)
  const buckets=new Map(), tiles=[]
  for(const b of blocks){
    const id=Math.floor(b.x/tileSize)+','+Math.floor(b.z/tileSize)
    if(!buckets.has(id))buckets.set(id,[])
    buckets.get(id).push(b)
  }
  for(const [id,members] of buckets){
    const x0=Math.min(...members.map(q=>q.left))-.35, z0=Math.min(...members.map(q=>q.front))-.35
    const x1=Math.max(...members.map(q=>q.right))+.35, z1=Math.max(...members.map(q=>q.back))+.35
    tiles.push({id,x:(x0+x1)/2,z:(z0+z1)/2,bounds:[x0,z0,x1,z1],ids:members.map(b=>b.source.id)})
  }
  // Reuse the exterior elevations bordering the two Glassford footways.
  // The cutaway box and its vertical travel match drawSolid and build.
  const plans=new Map(),rows=[]
  for(const b of blocks){
    if(b.front> -7||b.back< -10||b.left>54||b.right< -50)continue
    const plan=facadePlan(b,blocks,height)
    plans.set(b,plan)
    for(const w of plan.walls){
      if(!w.storeys||w.dx>-.999||w.z>=-7||w.z<=-10||w.x>54||w.x< -50)continue
      const {top,base}=b.source
      rows.push({w,style:address(b),box:[b.x,b.z,(b.right-b.left)/2,(b.back-b.front)/2],drop:Math.max(3,top-base+4)})
    }
  }
  const shopLights={rows,cityDir,level,...material.userData}
  function build(tile,detail=true) {
    const members=buckets.get(tile.id)
    if(!members)throw Error('Unrecognised district tile')
    const buf={pos:[],ground:[],mass:[],detail:[],color:[]}
    const parcels=[]
    for(const b of members){
      const first=buf.ground.length
      if(!plans.has(b))plans.set(b,facadePlan(b,blocks,height))
      drawSolid(buf,b,city.positions,plans.get(b),height,detail)
      // Parcel height must survive detail switches as a single value.
      // Cap it at the surveyed ridge, independent of fittings and flues.
      const {top,base}=b.source
      for(let j=first;j<buf.ground.length;j++)parcels.push(top,Math.max(3,top-base+4))
    }
    const geom=new T.BufferGeometry()
    geom.setAttribute('position',new T.Float32BufferAttribute(buf.pos,3))
    geom.setAttribute('blockBox',new T.Float32BufferAttribute(buf.mass,4))
    geom.setAttribute('parcel',new T.Float32BufferAttribute(parcels,2))
    geom.setAttribute('blockGround',new T.Float32BufferAttribute(buf.ground,1))
    geom.setAttribute('blockDetail',new T.Float32BufferAttribute(buf.detail,4))
    geom.setAttribute('color',new T.Uint8BufferAttribute(buf.color,3,true))
    geom.computeVertexNormals()
    geom.computeBoundingSphere()
    const mesh=new T.Mesh(geom,material)
    mesh.receiveShadow=true
    mesh.name='Merchant City · '+tile.id
    mesh.userData={credit:city.credit,blocks:tile.ids,detail}
    return mesh
  }
  return {tiles,material,build,shopLights,footprints:blocks.map(b=>b.source)}
}
