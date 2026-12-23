// Reception Room, Trades Hall. All heights are relative to the surveyed floor.
// Face order, openings and columns follow tools/surveyed-rooms/reception-room.room.json.
// The survey's E57 plan maps into the building as x = 8.795 - X, z = 4.963 + Y.
const FIELDS = [2.419, 2.419, 2.419, 3.126, 3.126, 3.126, 3.126, 3.126,
                3.126, 3.126, 3.126, 3.126, 2.419, 2.514, 2.514, 2.514]
const SCONCES = {
  0: [7.265-6.1, 7.265-2.6],
  6: [12.51-12, 12.51-9.35],
  10: [8.6-7.672, 12.65-7.672],
  12: [3.8-1.162, 6.7-1.162],
  15: [19.997-15.4]
}
const WINDOWS = [12.84, 15.06, 17.28, 19.5].map(X=>X-11.227)
const GAPS = {
  4: [[8.79-8.065, .86, 0, 2.02]],
  9: WINDOWS.map(x=>[x, 1.62, .93, 2.58]),
  12: [[2.152-1.162, 1.155, 0, 2.02]],
  13: [[15.051-14, 1.84, 0, 1.93]],
  15: [[19.997-17.155, 2.35, 0, 1.93]]
}
const brass=0xc89343, gold=0xe8c47d, antique=0x845727, bronze=0x503322
const ivory=0xe7d6be, milk=0xf7ead6, putty=0xc5ad93, stone=0xbca68e
const timber=0x583724, cherry=0x785035, ebony=0x2c1915, mahogany=0x43281e
const sq=x=>x*x, clamp=x=>Math.min(1,Math.max(0,x)), tau=2*Math.PI
const smooth=x=>clamp(x)**2*(3-2*clamp(x))
const v2=(a,b)=>[a[0]-b[0],a[1]-b[1]]
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]
const perp=a=>[-a[1],a[0]]
const tangents=poly=>poly.map((a,i)=>{
  const vec=v2(a,poly[(i+1)%poly.length]), l=Math.hypot(...vec)
  return vec.map(v=>v/l)
})

// Shared grids keep the relief lighting and the long cloth folds smooth. Colours
// are linear at each vertex, including the champagne sheen inside the reveals.
function surface(T,b,material,swatch) {
  const painted=swatch&&typeof b.add==='function'
  const gain=painted?swatch.gain:1
  const positions=[],colours=[],uv=[],index=[]
  const add=(p,c,u,v)=>{
    positions.push(...p)
    if(painted)uv.push(...swatch.uv(u,v))
    else uv.push(u,v)
    const rgb=c.isColor?c:new T.Color(c)
    colours.push(rgb.r*gain,rgb.g*gain,rgb.b*gain)
  }
  function grid(xs,ys,fn) {
    const w=xs.length
    for(let j=0;j<ys.length;j++) for(let i=0;i<w;i++) {
      const [p,c]=fn(xs[i],ys[j],i,j)
      add(p,c,xs[i],ys[j])
      const k=positions.length/3-1
      if(i&&j) index.push(k-w-1,k-w,k,k-w-1,k,k-1)
    }
  }
  function quad(a,b,c,d,colour) {
    const k=positions.length/3
    const len=(s,t)=>Math.hypot(...s.map((x,i)=>x-t[i]))
    const w=len(a,b),h=len(a,d)
    add(a,colour,0,0); add(b,colour,w,0); add(c,colour,w,h); add(d,colour,0,h)
    index.push(k,k+1,k+2,k,k+2,k+3)
  }
  function finish() {
    if(!index.length) return
    const g=new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(positions,3))
    g.setAttribute('normal', new T.Float32BufferAttribute(new Float32Array(positions.length),3))
    g.setAttribute('uv', new T.Float32BufferAttribute(uv,2))
    g.setAttribute('color', new T.Float32BufferAttribute(colours,3))
    g.setIndex(index)
    g.computeVertexNormals()
    if(painted)b.add(g,0xffffff,material,null,swatch.file)
    else b.geo(g,0xffffff,material)
  }
  return {grid,quad,finish}
}

function wall(T,b,d,t,i) {
  const count=t.length, tangent=t[i], n=perp(tangent), yaw=Math.atan2(-tangent[1],tangent[0])
  const a=d.path[(i+1)%count], end=d.path[i], length=Math.hypot(...v2(end,a))
  // Mitre rails, plaster and skirtings to the actual neighbouring wall angles.
  const mitre=j=>{
    const adjacent=perp(t[(i+count+j)%count])
    return (1-dot(n,adjacent))/dot(tangent,adjacent)
  }
  const left=mitre(1),right=mitre(-1)
  const p=(x,h,depth=0)=>[a[0]+x*tangent[0]+depth*n[0], d.floor+h, a[1]+x*tangent[1]+depth*n[1]]
  const box=(x,y,z,w,h,l,c,m='plaster',r=0)=>b.box(p(x,y,z),[w,h,l],c,m,yaw+r)
  const rod=(x1,y1,z1,x2,y2,z2,r,c,m='brass',s=8,rt=r)=>b.rod(p(x1,y1,z1),p(x2,y2,z2),r,c,m,s,rt)
  const ball=(x,y,z,rx,ry,rz,c,m='brass',s=8)=>{
    const sideways=Math.abs(tangent[1])>.5
    b.ball(p(x,y,z),sideways?[rz,ry,rx]:[rx,ry,rz],c,m,s)
  }
  const path=(points,r,c,m='brass',s=6)=>b.path(points.map(v=>p(...v)),r,c,m,s)
  const cut=(x,y,z)=>p(x+(x===0?left:x===length?right:0)*z,y,z)
  const plaster=surface(T,b,'plaster')
  // Cross-sections are [height, projection, colour of face ending here].
  function mould(x1,x2,list) {
    for(let j=1;j<list.length;j++) {
      const [y,z]=list[j-1], [h,k,c]=list[j]
      plaster.quad(cut(x1,y,z),cut(x2,y,z),cut(x2,h,k),cut(x1,h,k),c)
    }
  }
  return {T,b,i,p,cut,box,rod,path,ball,mould,plaster,length,yaw,
          gaps:GAPS[i]||[],lights:SCONCES[i]||[],height:FIELDS[i]}
}

const plinth=[
  [.003,0], [.003,.027,0x80715b], [.015,.027,0x9b8268], [.02,.024,putty],
  [.065,.024,ivory], [.069,.032,stone], [.079,.032,milk], [.085,.023,putty],
  [.092,.023,ivory], [.102,.018,milk], [.195,.018,ivory], [.198,.026,stone],
  [.214,.026,0xd9c6aa], [.218,.034,0xb3997e], [.238,.034,milk],
  [.242,.023,putty], [.255,.023,ivory], [.263,.031,stone], [.275,.031,milk],
  [.28,.026,ivory], [.288,.021,stone], [.296,.022,milk], [.303,0,putty]
]
const beading=[
  [2.067,0],[2.078,.009,0x897462],[2.084,.016,putty],[2.095,.017,ivory],
  [2.102,.028,stone],[2.107,.046,0xab9070],[2.122,.046,ivory],
  [2.127,.051,milk],[2.137,.051,0xffedca],[2.137,0,0xfff0cb]
]
const coving=[
  [2.89,0],[2.898,.018,0xc7b197],[2.913,.02,ivory],[2.918,.034,milk],
  [2.925,.04,putty],[2.943,.043,ivory],[2.951,.055,0xbca082],
  [2.964,.06,milk],[2.979,.069,ivory],[2.998,.079,0xd8c8b2],[3.017,.101,0xe0ceb7],
  [3.026,.127,0xc3ab91],[3.037,.133,ivory],[3.044,.149,milk],[3.059,.149,putty],
  [3.067,.161,ivory],[3.071,.184,stone],[3.091,.187,ivory],[3.097,.205,milk],
  [3.126,.205,ivory],[3.126,0,0xd9c6ac]
]
function interior({T,b,i,cut,length:L,gaps,height:H,mould,plaster}) {
  // The survey shows narrow, horizontally slubbed grasscloth. Its scale
  // stays constant through the returns. A plain field is behind the voile.
  const cloth=surface(T,b,'fabric',i===9?null:{
    file:'rec8-grasscloth.webp',gain:1.27,
    uv:(x,y)=>[(x+.04+.006*i)/6.69,(y+.016)/3.164]
  })
  const taupe=new T.Color(i===9?0xd9c8ad:0xab9984)
  const cream=new T.Color(0xe7d7be)
  const xs=[0,.032,.108,L-.108,L-.032,L]
  const ys=[0,.298,.312,.37,.63,1.16,1.48,1.69,1.795,1.85,1.894,1.946,
            2.07,2.123,2.145,2.182,2.263,2.39,2.58,2.76,2.892,2.932,3.12]
  const ticks=(list,lo,hi)=>[lo,...list.filter(v=>v>lo+.008&&v<hi-.008).sort((a,b)=>a-b),hi]
  function tint(x,y) {
    const shade=(y<2.126?taupe:cream).clone()
    const ao=.19*Math.exp(-Math.min(x,L-x)*15)+.29*Math.exp(-Math.abs(.29-y)*33)
              +.22*Math.exp(-Math.abs(2.068-y)*30)+.18*Math.exp(-Math.abs(2.89-y)*12)
    return shade.multiplyScalar(1-ao)
  }
  const depth=-.108
  function span(x1,x2,y1,y2) {
    if(y2<=y1||x2<=x1) return
    cloth.grid(ticks(xs,x1,x2), ticks(ys,y1,y2), (x,y)=>[cut(x,y,0),tint(x,y)])
    mould(x1,x2,[[y2,depth],[y1,depth,stone],[y1,0,putty]])
    if(y1===0) mould(x1,x2,plinth)
  }
  // The strip in front of the cupboards rises 95 mm on two elevations.
  const step=i===12?2.725-1.162:i===15?19.997-18.05:0
  const sections=i===12?[[0,step,2.514],[step,L,2.419]]
                :i===15?[[0,step,2.419],[step,L,2.514]]:[[0,L,H]]
  function infill(a,c,y) {
    for(const [lo,hi,top] of sections) span(Math.max(a,lo),Math.min(c,hi),y,top)
  }
  let x0=0
  for(const [x,w,y1,y2] of gaps) {
    const a=x-w/2, c=x+w/2
    infill(x0,a,0)
    span(a,c,0,y1)
    infill(a,c,y2)
    if(y1>0) mould(a,c,[[y1,0],[y1,depth,milk]])
    for(const r of [a,c]) {
      const [start,end]=r===a?[0,depth]:[depth,0]
      plaster.quad(cut(r,y1,start),cut(r,y1,end),cut(r,y2,end),cut(r,y2,start),putty)
    }
    x0=c
  }
  infill(x0,L,0)
  for(const [a,c,h] of sections) {
    mould(a,c,[[h,0],[h,depth,ivory]])
    if(h<3) mould(a,c,[[h-.045,0],[h-.039,.014,putty],[h-.024,.026,ivory],
                        [h-.019,.039,milk],[h,.039,ivory],[h,0,0xdac7ac]])
  }
  // Solid section faces for any cutaway. Inset each endpoint very slightly,
  // so two neighbouring caps never share a plane while orbiting a corner.
  for(const side of [-1,1]) {
    const x=side<0?0:L, top=(side<0?sections[0]:sections.at(-1))[2]
    const a=cut(x,0,0), c=cut(x,0,depth)
    const vertical=pt=>[pt[0],pt[1]+top,pt[2]]
    const dir=cut(x-side*.0004,0,0)
    const shift=c.map((v,k)=>v+(dir[k]-a[k]))
    if(side<0) plaster.quad(a,shift,vertical(shift),vertical(a),stone)
    else plaster.quad(shift,a,vertical(a),vertical(shift),stone)
  }
  if(step) {
    const [start,end]=i===12?[0,depth]:[depth,0]
    plaster.quad(cut(step,2.419,start),cut(step,2.419,end),cut(step,2.514,end),cut(step,2.514,start),putty)
  }
  if(i!==9) {
    mould(0,L,beading)
    const r=surface(T,b,'light')
    r.quad(cut(0,2.137,.047),cut(L,2.137,.047),cut(L,2.139,.007),cut(0,2.139,.007),0xffdc8d)
    r.finish()
  }
  if(H>3&&i!==9) mould(0,L,coving)
  cloth.finish()
}

// The modern lights are opal cylinders inside rectangular brass cages. The
// diffuser and the narrow openings at both ends share the same circuit.
function lantern({T,b,p,box,rod},x) {
  box(x,2,.018,.103,.154,.036,bronze,'brass')
  box(x,2,.067,.049,.066,.092,antique,'brass')
  for(const k of [-1,1]) {
    box(x+k*.102,2,.151,.009,.285,.011,antique,'brass')
    box(x,2+k*.14,.151,.212,.009,.011,brass,'brass')
    box(x,2+k*.137,.107,.02,.009,.094,brass,'brass')
  }
  const opal=surface(T,b,'light')
  const around=Array.from({length:15},(_,j)=>tau*(j/14-.5))
  opal.grid(around,[-.108,-.098,-.064,0,.064,.098,.108],(a,v)=>{
    const edge=Math.pow(Math.abs(v)/.108,3)
    const c=new T.Color(0xeedbbb).lerp(new T.Color(0xfff7d9),edge)
      .multiplyScalar((.79+.21*Math.cos(a)**2)*(.82+.14*edge))
    return [p(x+.066*Math.sin(a),2+v,.139+.066*Math.cos(a)),c]
  })
  opal.finish()
  for(const k of [-1,1]) {
    const y=2+k*.11
    rod(x,y-k*.005,.139,x,y+k*.009,.139,.069,brass,'brass',16)
    rod(x,y+k*.009,.139,x,y+k*.014,.139,.061,0xffe5a9,'light',16)
  }
}

function controls({box,rod,path,i}) {
  const socket=(x,y=.409,w=.146)=>{
    box(x,y,.006,w+.007,.089,.014,0x674e3a)
    box(x,y,.015,w,.08,.01,0x2b2421,'darkmetal')
    for(const a of w>.1?[-1,1]:[0]) {
      box(x+a*.031,y,.022,.034,.044,.004,0x413831,'darkmetal')
      box(x+a*.031,y,.025,.023,.029,.003,0x221d19,'darkmetal')
    }
  }
  const thermostat=(x,y,long=false)=>{
    box(x,y,.012,.124,long?.17:.122,.026,0x97836e)
    box(x,y,.024,.116,long?.16:.113,.022,ivory,'ceramic')
    box(x,y+.017,.036,.086,.054,.004,0x504233,'darkmetal')
    box(x,y+.018,.039,.07,.041,.003,0x9aaeac,'ceramic')
    for(let j=-1;j<2;j++) box(x+.031*j,y-.029,.038,.023,.012,.004,putty,'ceramic')
    if(long) box(x,y-.057,.037,.079,.009,.004,0x907152)
  }
  if(i===0) {
    thermostat(7.265-5.58,1.305,true); thermostat(7.265-5.41,1.323)
    socket(.636); socket(3.095)
  } else if(i===6) {
    socket(.169,.401,.087); socket(.35); socket(3.13,.4,.087); socket(3.305)
    box(3.53,1.332,.011,.085,.084,.022,putty,'ceramic')
    box(3.53,1.332,.024,.032,.042,.008,stone,'ceramic')
  } else if(i===8) {
    box(.371,1.37,.016,.091,.09,.029,milk,'ceramic')
  } else if(i===10) {
    const x=10.65-7.672
    box(x,2.865,.075,2.4,.177,.149,0x96816b,'darkmetal')
    box(x,2.872,.145,2.367,.138,.049,ivory,'ceramic')
    box(x,2.799,.166,2.27,.014,.018,0x645345,'darkmetal')
    box(x,2.781,.178,2.289,.024,.022,milk)
    for(const s of [-1,1]) box(x+s*1.18,2.868,.094,.026,.17,.194,milk)
    path([[x,2.789,.179],[x,1.659,.181],[x+.003,1.58,.181]],.0038,putty,'fabric',5)
    rod(x,1.557,.181,x,1.61,.181,.009,bronze,'darkmetal')
    rod(1.078,.55,.008,1.078,.55,.042,.099,stone,'ceramic',16)
    rod(1.078,.55,.042,1.078,.55,.059,.097,ivory,'ceramic',16,.071)
    socket(1.076,.394,.083); socket(1.206,.394); socket(3.195); socket(3.325,.407,.083)
  } else if(i===11) {
    socket(.746); box(.42,1.325,.009,.085,.085,.018,milk,'ceramic')
  } else if(i===12) {
    socket(1.875,1.424); socket(5.59,.410,.084); socket(5.739)
    box(1.907,1.212,.026,.09,.091,.052,0x9f3427,'ceramic')
    box(1.907,1.213,.054,.058,.041,.007,milk,'ceramic')
    box(1.907,1.208,.059,.031,.018,.004,0xb43925)
    box(.205,1.367,.015,.09,.088,.03,milk,'ceramic')
  }
}

function exitSign({box,rod},x) {
  const y=2.303
  box(x,y,.025,.511,.186,.05,0xbfae98,'darkmetal')
  box(x,y,.052,.496,.174,.008,ivory,'ceramic')
  box(x,y,.058,.392,.17,.006,0x27735c,'plaster')
  const ink=0xfff1d4
  box(x+.126,y,.063,.076,.132,.004,ink)
  const stroke=(x1,y1,x2,y2,r=.007)=>rod(x+x1,y+y1,.065,x+x2,y+y2,.065,r,ink,'ceramic',6)
  stroke(.027,.044,.027,-.042)
  stroke(.003,-.014,.027,-.046); stroke(.051,-.014,.027,-.046)
  rod(x-.076,y+.055,.061,x-.076,y+.055,.068,.015,ink,'ceramic',10)
  stroke(-.084,.034,-.107,-.01,.014)
  stroke(-.115,.033,-.151,.006); stroke(-.115,.033,-.085,.03)
  stroke(-.082,.028,-.062,.003); stroke(-.062,.003,-.038,.012)
  stroke(-.104,-.008,-.13,-.04,.009); stroke(-.127,-.04,-.163,-.033)
  stroke(-.104,-.008,-.06,-.019,.01); stroke(-.06,-.017,-.055,-.065,.009)
  for(const k of [-1,1]) for(const a of [-1,1]) box(x+.224*k,y+.053*a,.061,.011,.011,.004,antique,'brass')
}

// Three-sided architraves use separate grain directions at the mitres.
function jamb({box},x,w,h,bands,wood=false) {
  let r=w/2
  for(const [breadth,projection,c] of bands) {
    for(const k of [-1,1])
      box(x+k*(r+breadth/2), (h+r-w/2)/2,projection/2,
          breadth,h+r-w/2,projection,c,wood?'wood':'plaster')
    box(x,h+r-w/2+breadth/2,projection/2,2*(r+breadth),breadth,projection,c,wood?'oak':'plaster')
    r+=breadth
  }
}
function architrave(wall,wood) {
  const [x,w,,h]=wall.gaps[0]
  jamb(wall,x,w,h,wood?
    [[.014,.033,ebony],[.012,.041,cherry],[.022,.04,mahogany],[.009,.046,timber],
     [.008,.032,ebony],[.031,.039,timber],[.014,.052,cherry],[.015,.043,mahogany]]:
    [[.016,.039,putty],[.013,.047,milk],[.012,.036,0xb4997c],[.018,.034,ivory],
     [.025,.029,ivory],[.012,.036,putty],[.018,.048,milk],[.011,.039,stone]],wood)
}

function leaf(wall,l,w,depth,escape) {
  const panel=(x,y,z,dx,dy,dz,c,m='plaster')=>
    wall.box(l+x,y,depth+z,dx,dy,dz,c,m)
  panel(w/2,1.009,escape?-.038:-.031,w,2.007,escape?.065:.051,0xcab79f)
  panel(w/2,.097,.001,w-.006,.185,.014,antique,'brass')
  panel(w/2,.183,.01,w-.018,.009,.003,brass,'brass')
  for(const u of [w*.25,w*.75]) {
    for(const [y,h] of [[.881,1.234],[1.78,.19]]) {
      const a=w*.5-.162
      panel(u,y,-.001,a,h,.012,0xa8957d)
      panel(u,y,.006,a-.044,h-.044,.01,0xdac8ad)
      for(const s of [-1,1]) {
        panel(u+s*(a-.012)/2,y,.011,.014,h,.023,milk)
        panel(u,y+s*(h-.012)/2,.011,a-.028,.014,.023,ivory)
        panel(u+s*(a-.035)/2,y,.007,.009,h-.028,.015,putty)
        panel(u,y+s*(h-.035)/2,.007,a-.042,.011,.015,putty)
      }
    }
  }
  if(escape) {
    for(const k of [-1,1]) {
      panel(w/2+k*(w/2-.062),.98,.029,.06,.116,.07,antique,'brass')
      panel(w/2+k*(w/2-.065),.982,.073,.044,.068,.046,gold,'brass')
    }
    panel(w/2,.98,.096,w-.068,.06,.041,brass,'brass')
    panel(w/2,.999,.121,w-.078,.011,.011,gold,'brass')
    for(const y of [1.146,1.253]) panel(.057,y,.035,.016,.018,.08,brass,'brass')
    panel(.057,1.2,.07,.016,.112,.016,gold,'brass')
  } else {
    panel(w-.047,1.12,.003,.041,.384,.013,antique,'brass')
    panel(w-.047,1.12,.012,.032,.376,.005,brass,'brass')

  }
}

function doorway(wall) {
  const {box,i,gaps,rod}=wall,[x,w,,h]=gaps[0], l=x-w/2, r=x+w/2
  const escape=i===4
  architrave(wall,false)
  for(const k of [-1,1]) {
    box(x+k*(w/2+.063),.125,.028,.134,.25,.055,ivory)
    box(x+k*(w/2-.011),h/2,escape?-.057:-.045,.022,h,escape?.14:.119,putty)
  }
  box(x,h-.014,escape?-.055:-.045,w,.028,escape?.14:.119,stone)
  box(x,.013,escape?-.042:-.025,w,.025,escape?.191:.156,antique,'brass')
  exitSign(wall,x)
  // The corridor door was open in the survey. Show the ivory leaf shut
  // within its reveal, using the survey's proposed 50 mm face setback.
  // The case on this side stays entirely within the 108 mm cutaway wall.
  const z=escape?-.078:-.045
  box(x,h/2,escape?-.116:-.102,w,h,escape?.038:.012,escape?mahogany:putty,escape?'wood':'plaster')
  leaf(wall,l+.018,w-.036,z,escape)
  const hinge=escape?r-.018:l+.018
  for(const y of [.28,1.01,1.78]) rod(hinge,y-.048,z+.017,hinge,y+.048,z+.017,.008,brass)
  if(!escape) {
    // Vertical brass pull and thumb turn visible on the south-hinged leaf.
    const pull=r-.065
    rod(pull,1.112,z+.041,pull,1.29,z+.041,.009,brass,'brass',10)
    for(const y of [1.112,1.29]) rod(pull,y,z+.008,pull,y,z+.041,.012,gold,'brass',10)
    rod(pull,.947,z+.002,pull,.947,z+.021,.021,antique,'brass',12)
    rod(pull,.947,z+.021,pull,.947,z+.035,.012,gold,'brass',10)
  }
}

function clothing({box,rod,path},x,w,z) {
  rod(x-w*.48,1.737,z,x+w*.48,1.737,z,.014,antique,'brass',10)
  for(const [j,k] of [-.36,-.295,-.22,-.055,.021,.35,.38].entries()) {
    const u=x+k*w, a=.112+.09*Math.sin(j*47)
    const cross=[[-.21,1.524],[-.079,1.615],[-.019,1.644],[.022,1.644],[.079,1.615],[.21,1.524],[-.21,1.524]]
    path(cross.map(([v,y])=>[u+v*Math.sin(a),y,z+v*Math.cos(a)]),.011,0xcda776,'oak',5)
    path([[u,1.641,z],[u,1.717,z],[u,1.755,z-.002],[u,1.756,z+.019],[u,1.721,z+.027]],.004,brass,'brass',5)
  }
}

function cupboard(wall) {
  const {T,b,i,box,rod,gaps,p}=wall,[x,w,,h]=gaps[0]
  const west=i===13, depth=west?.802:1.131
  architrave(wall,true)
  // Keep both measured recesses. The exposed sides and top of each backing
  // are finished in the same stone and lime tones as the wall sections.
  // The 108 mm offset below is the back of the cutaway wall.
  const front=.108, rear=depth+.062, run=rear-front, centre=-(front+rear)/2
  box(x,.991,-rear+.012,w+.115,1.982,.024,stone)
  for(const side of [-1,1])
    box(x+side*(w*.5+.032),.991,centre+.012,.051,1.982,run-.024,stone)
  box(x,1.99,centre,w+.116,.046,run,0xd9c6ac)
  box(x,2.023,centre-.002,w+.138,.02,run+.004,ivory)
  box(x,.048,centre-.004,w+.131,.096,run+.008,0x9c7a5c,'stone')
  // The cupboards are recessed the full measured depth. Warm shelf lights
  // rake the back veneer, which can be seen between the glazed stiles.
  const boards=west?[.073,.764,1.88]:[.073,.805,1.344,1.88]
  box(x,.963,-depth-.019,w+.034,1.926,.038,mahogany,'wood')
  for(const s of [-1,1])
    box(x+s*(w/2-.008),.968,-depth/2,.022,1.936,depth,putty,'wood')
  box(x,1.918,-depth/2,w,.059,depth,timber,'oak')
  box(x,1.95,-(depth+.108)/2,w+.032,.015,depth-.108,mahogany,'oak')
  const back=surface(T,b,'wood')
  const levels=[0,.35,.6,.78,.9,.977,1]
  for(let j=0;j<boards.length;j++) {
    const y=boards[j], length=depth-(j===boards.length-1?.082:.128)
    box(x,y-.017,-depth+length/2,w-.02,.038,length,0x997654,'oak')
    box(x,y-.016,-depth+length,w-.02,.052,.019,cherry,'oak')
    // Lighting is cast by the strip. Keep the oak neutral between shelves.
    if(j===0) continue
    box(x,y-.046,-depth+.159,w-.104,.013,.019,0xffd293,'light')
    const bottom=boards[j-1]
    back.grid([-.5,-.4,0,.4,.5],levels,(a,k)=>{
      const color=new T.Color(0x583825).multiplyScalar(1-.22*Math.pow(a*2,8)-.12*Math.pow(2*k-1,8))
      return [p(x+a*w,bottom+k*(y-bottom),-depth+.003),color]
    })
  }
  back.finish()
  for(const s of [-.41,-.096,.278,.46])
    box(x+w*s,.962,-depth+.011,.012,1.78,.01,ebony,'darkmetal')
  if(west) clothing(wall,x,w,-depth*.53)
  else {
    // Two dark cases are discernible on the lit centre shelves in ward_e.
    // The lower case has a sloped lid. No lettering is legible in the survey.
    const lid=surface(T,b,'oak')
    const q=(a,y,z)=>p(x+a,.809+y,z)
    const near=-.403,far=-.822,half=.241
    box(x,.83,-.612,.506,.041,.439,0x251812,'oak')
    box(x,.856,-.612,.486,.011,.423,brass,'brass')
    box(x,.93,-.612,.472,.146,.416,0x36241c,'wood')
    lid.quad(q(-half,.192,near),q(half,.192,near),q(half,.313,far),q(-half,.313,far),0x623f28)
    lid.quad(q(-half,.052,near),q(half,.052,near),q(half,.192,near),q(-half,.192,near),0x271717)
    lid.quad(q(half,.052,far),q(-half,.052,far),q(-half,.313,far),q(half,.313,far),mahogany)
    for(const sign of [-1,1]){
      const a=sign*half
      lid.quad(q(a,.052,near),q(a,.052,far),q(a,.313,far),q(a,.192,near),mahogany)
      rod(x+a,1.001,near,x+a,1.122,far,.0044,antique)
    }
    box(x,.988,near+.001,.482,.006,.008,antique,'brass')
    box(x,.947,near+.005,.037,.028,.01,gold,'brass')
    box(x,1.528,-.765,.395,.364,.09,0x172627,'fabric')
    box(x,1.356,-.753,.418,.015,.169,mahogany,'oak')
    rod(x,1.587,-.722,x,1.587,-.714,.041,antique,'brass',16)
    rod(x,1.587,-.715,x,1.587,-.711,.033,0x4c4727,'brass',16)
    lid.finish()
  }
  box(x,.026,-.066,w,.052,.127,mahogany,'oak')
  box(x,.0055,.005,w,.011,.026,ebony,'oak')
  const dx=w/3
  for(let leaf=-1;leaf<=1;leaf++) {
    const cx=x+leaf*dx, jamb=west?.108:.14
    const dw=dx-2*jamb
    for(const k of [-1,1]) {
      box(cx+k*(dx-jamb)/2,.966,-.035,jamb-.004,1.924,.07,timber,'wood')
      box(cx+k*(dx/2-.012),.963,.002,.008,1.91,.008,mahogany,'wood')
      box(cx+k*(dw/2+.008),.962,.005,.013,1.892,.016,cherry,'wood')
    }
    const centers=[.26,.692,1.124,1.556]
    for(const [j,y] of centers.entries()) {
      const bar=j===0?.088:.082
      box(cx,y-.208,-.035,dw,bar,.07,timber,'oak')
      for(const k of [-1,1]) {
        // A fine, cool bevel catches the light around all four panes.
        box(cx,y+.005+k*.169,-.022,dw,.011,.025,0x947862,'oak')
        box(cx+k*(dw/2-.004),y+.005,-.027,.008,.326,.018,0xb6b2a3,'darkmetal')
      }
    }
    box(cx,1.83,-.035,dw,.19,.07,timber,'oak')
    box(cx,1.745,.003,dw,.016,.012,cherry,'oak')
    const side=leaf===1?1:-1
    for(const y of [.186,.95,1.68]) {
      const ox=cx+side*(dx/2-.005)
      rod(ox,y-.05,.011,ox,y+.05,.011,.009,brass,'brass',8)
      box(ox-side*.014,y,.006,.027,.046,.01,antique,'brass')
    }
    if(leaf===0) {
      const u=cx+dx/2-.036
      box(u,1.028,.012,.043,.067,.022,brass,'brass')
      rod(u,1.031,.025,u,1.031,.037,.009,bronze,'darkmetal',8)
      box(u,1.017,.026,.008,.02,.006,ebony,'darkmetal')
    }
  }
}
export function build(T,b,d) {
  const t=tangents(d.path)
  d.path.forEach((_,i)=>{
    // Carry short returns on the enclosing elevation. A return left behind
    // when its parent wall is cut would look like a third, detached column.
    const enclosing=i<=8?0:i===11||i===12?10:i===14?13:i
    const [nx,nz]=perp(t[enclosing])
    b.wall(-nx,-nz)
    const frame=wall(T,b,d,t,i)
    interior(frame)
    for(const x of frame.lights) lantern(frame,x)
    controls(frame)
    if(i===4||i===12) doorway(frame)
    if(i===13||i===15) cupboard(frame)
    if(i===9) windows(frame)
    frame.plaster.finish()
  })
  b.wall(0,0)
  columns(T,b,d)
}


// World E57 X extents of the surveyed champagne stacks. Each intermediate
// stack is a pair of full drops on neighbouring tracks, with no tied swags.
// Split along the survey seam so each bay can be drawn independently.
const stacks=[[11.623,12.158],[13.397,14.302],[15.728,16.506],[17.972,18.865],[20.205,20.659]]
  .map(([l,r])=>[l-11.227,r-11.227])

// Keep the same pleat count and warp coordinates along both travel limits.
// Anchors at the shared stacks do not move. Pleats deepen as the runners
// bunch up on the rail. Both fabric layers finish beyond the glazing.
export function dress(T,b,d,index,openness) {
  if(!Number.isInteger(index)||index<0||index>=WINDOWS.length||!Number.isFinite(openness))
    throw new RangeError('Invalid Reception Room curtain')
  const t=tangents(d.path), frame=wall(T,b,d,t,9), normal=perp(t[9])
  b.wall(-normal[0],-normal[1])
  const open=clamp(openness),centre=WINDOWS[index]
  const shift=(x,y)=>x+(y-x)*open
  const seam=centre+.007*Math.sin(index*15+2),gap=.016+.007*Math.sin(.64+index*1.8)
  for(const sign of [-1,1]){
    const right=sign>0,j=index+Number(right)
    const [l,r]=stacks[j],outer=j===0||j===4
    const anchor=outer?(right?r:l):(l+r)/2-sign*.003
    const tip=right?l:r
    const seed=outer?5.64*j:6.36*j+(right?0:2.32)
    const reach=shift(tip,centre+sign*.814)
    const long=Math.abs(anchor-tip)
    brocade(frame,Math.min(anchor,reach),Math.max(anchor,reach),seed,long,open)
    const lead=shift(seam+sign*gap,centre+sign*.807)
    const parked=shift(centre+sign*.88,anchor-sign*.012)
    voile(frame,Math.min(lead,parked),Math.max(lead,parked),centre,right,
          2.69*index+(right?.6:0),open)
  }
}

function brocade({T,b,p},a,c,seed,span,open) {
  const width=c-a,n=Math.round(span/.093)
  const flip=Math.cos(seed)<0
  const textile=surface(T,b,'fabric',{
    file:'rec8-drops.webp',gain:1.48,
    uv:(u,v)=>[.011+.479*(flip?1-u:u),.006+.989*v]
  })
  const long=Array.from({length:12*n+1},(_,j)=>j/(12*n))
  const rows=[0,.013,.019,.04,.11,.23,.36,.5,.65,.79,.91,.961,.984,1]
  const wheat=new T.Color(0xd0b696),cocoa=new T.Color(0x7e6854)
  textile.grid(long,rows,(u,v)=>{
    const alpha=n*u
    const gust=.049*Math.sin(seed+alpha*1.18+v*4.7)+.062*Math.sin(alpha*2.2+seed)
    const rhythm=alpha+.039*Math.sin(3*alpha+v*2+seed)+gust+.067*Math.cos(alpha*1.68+v*4)
    const wave=tau*rhythm
    const drape=Math.cos(wave), f=.5-.5*drape
    const grain=.935+.112*Math.cos(alpha*2.3+seed)+.047*Math.sin(7*wave+14*v)
    const hem=.014+.009*(1-f)+.008*Math.sin(1.32*alpha+seed)
    const y=hem+(2.904-hem)*v
    const swing=(.044*Math.sin(seed+3*v+u)+.018*Math.cos(1.75*alpha+4*v))*(1-v)
    const x=a+width*(u+4*u*(1-u)*(swing+.005*Math.sin(wave)))
    const ridge=(.0355+.005*open)*(1.04-.21*v)
    const z=.18+.0062*x-ridge*drape+.0047*Math.sin(2*wave+.23)
           +.004*Math.sin(1.2*alpha+3*v+seed)+.003*(1-v)
    const lift=(.46+.56*f)*(.88+.12*Math.sin(2.53*y))
    const selvedge=1-.22*Math.exp(-12*Math.min(alpha,n-alpha))
    const occlusion=.72+.28*smooth(y/.16)*smooth((2.9-y)/.13)
    const colour=cocoa.clone().lerp(wheat,.05+.87*f)
          .multiplyScalar(lift*grain*selvedge*occlusion*(v===.013?.72:1))
    return [p(x,y,z),colour]
  })
  textile.finish()
}

// At this scale an opaque, illuminated voile is more stable than blended,
// intersecting planes during orbit. Tint each fold by the light it transmits
// from the jambs, sky, sill and the honey-coloured wall under the opening.
function voile({T,b,p},a,c,window,right,seed,open) {
  const textile=surface(T,b,'fabric',{
    file:'rec8-drops.webp',gain:1.156,
    uv:(u,y)=>[.503+.49*(right?1-u:u),y/2.93]
  })
  const folds=5, n=folds*10, samples=Array.from({length:n+1},(_,j)=>j/n)
  const rows=[.022,.041,.049,.099,.218,.46,.65,.77,.866,.92,.95,.984,1.05,
              1.19,1.42,1.69,1.92,2.15,2.38,2.506,2.562,2.599,2.657,2.79,2.905]
  const lower=new T.Color(0xdecaad),light=new T.Color(0xfff3d9),sky=new T.Color(0xc3def0)
  textile.grid(samples,rows,(u,v)=>{
    const alpha=u*folds, wave=tau*(alpha+.093*Math.sin(seed+alpha*2.11+v*1.4)+.129*Math.sin(1.6*alpha-1.82*v))
    const q=(Math.sin(wave)+1)*.5, seam=right?u:1-u
    const flutter=.018*Math.sin(seed+v*1.97+3*u)+.014*Math.sin(alpha*1.8+v)
    const ripple=flutter*(1-.22*v)+.032*(1-.296*v)*Math.sin(tau*u+seed)
    const x=a+(c-a)*(u+4*u*(1-u)*ripple)
    const y=v+.012*Math.sin(4.57*alpha+seed)*Math.exp(-5*v)
    const z=.0815+.0038*x+(.048+open*.023)*(q-.5)+.005*Math.sin(seed+.8*alpha+v)
    const across=smooth((.824-Math.abs(x-window))/.184)
    const up=smooth((y-.68)/.346)*smooth((2.769-y)/.219)
    const sill=Math.exp(-sq((y-.946)/.042))
    const mullion=Math.exp(-sq((x-window)/(.033+.013*q)))
    const frame=1-.27*mullion-.158*sill+.089*Math.exp(-sq((y-1.02)/.056))
    const cloud=light.clone().lerp(sky,.16+.65*smooth((y-1.14)/1.36)+.075*Math.sin(seed))
    const transmit=up*across
    const veil=.039*Math.sin(8.41*x+seed)*smooth((y-.84)/.46)
    const illumination=1.48+.195*Math.sin(seed*.35+2.63*x)+veil
    const colour=lower.clone().lerp(cloud.multiplyScalar(illumination),transmit)
    const shade=.62+.38*smooth(y/.137)*smooth((2.926-y)/.18)
    colour.multiplyScalar((.58+.32*q+.11*transmit)*frame*shade*(v===.041?.7:1)*
       (1-.19*Math.exp(-22*seam)))
    return [p(x,y,z),colour]
  })
  textile.finish()
}

function windows(wall) {
  const {T,b,length:L,p,cut,plaster,box,rod}=wall
  for(const x of WINDOWS) {
    // The 1.62 m width is the lower bound set by the visible glass. The
    // daylight opening is seen through the narrow seam in the two drops.
    const pane=surface(T,b,'glass')
    pane.grid([x-.8,x-.3,x+.3,x+.8],[.994,1.28,2.112,2.589],(u,y,k,r)=>{
      const tone=[0xf0d6a3,0xfcebcf,0xc0dcf0,0xb3d6ec][r]
      return [p(u,y,-.239),new T.Color(tone).multiplyScalar(k===0||k===3?.81:1)]
    })
    pane.finish()
    box(x,.941,-.164,1.66,.039,.221,ivory,'wood')
    box(x,.95,-.058,1.666,.029,.047,milk,'oak')
    box(x,.982,-.208,1.61,.051,.065,ivory,'oak')
    box(x,2.559,-.209,1.61,.049,.062,milk,'oak')
    box(x,2.582,-.173,1.62,.027,.145,putty)
    box(x,1.77,-.196,.039,1.572,.067,milk,'wood')
    for(const k of [-1,1]) {
      box(x+k*.79,1.766,-.175,.035,1.62,.147,ivory,'wood')
      box(x+k*.773,1.774,-.201,.021,1.591,.057,milk,'wood')
    }
    // Once the voile moves, the recessed sill and glazing beads are visible.
    // The return joins the surveyed plaster edge to the existing sash.
    box(x,.947,-.028,1.668,.036,.122,milk,'oak')
    box(x,.925,-.017,1.65,.013,.082,putty,'oak')
    box(x,.913,.015,1.618,.015,.024,ivory,'oak')
    box(x,2.548,-.151,1.56,.017,.064,putty,'oak')
    for(const sign of [-1,1]){
      box(x+.017*sign,1.768,-.161,.008,1.555,.021,ivory,'wood')
      box(x+.024*sign,1.768,-.211,.008,1.543,.038,0x847263,'wood')
      box(x+.765*sign,1.768,-.21,.009,1.543,.036,0x968571,'wood')
      box(x+.394*sign,1.012,-.21,.733,.009,.035,0x8f7964,'oak')
      box(x+.394*sign,2.53,-.21,.733,.009,.035,0x927f65,'oak')
    }
  }
  rod(.19,2.883,.158,L-.108,2.883,.202,.013,bronze,'brass')
  // The sloping pelmet runs 21 cm proud at one end and 30 cm at the other.
  // Match the existing mitres at the two ends of the plaster cornice.
  const cornice=[[2.89,-.21],[2.89,0,0xae9273],...coving.slice(1)]
  function pos(u,v,f) {
    const proj=Math.max(0,f)
    const forward=f<0||v===3.126&&f===0?0:.21+u*.0098+f*.56
    const m=cut(u,v,proj), axis=p(u,v,proj), shift=p(u,v,forward)
    return m.map((x,l)=>x-axis[l]+shift[l])
  }
  for(let j=1;j<cornice.length;j++) {
    const [y,z]=cornice[j-1], [h,k,colour]=cornice[j]
    plaster.quad(pos(0,y,z),pos(L,y,z),pos(L,h,k),pos(0,h,k),colour)
    for(const u of [0,L]) {
      if(h===y) continue
      // Return from the projecting pelmet to the normal side cornice.
      plaster.quad(pos(u,y,z),pos(u,h,k),cut(u,h,k),cut(u,y,z),putty)
    }
  }
}

function columns(T,b,d) {
  for(const [X,Y,sx,sz] of [[14.799,7.211,.284,.279],[14.767,2.966,.268,.306]]) {
    const x=8.795-X,z=4.963+Y
    const trim=surface(T,b,'plaster')
    // Each square support has a slight arris. Recover the gentle falloff
    // just above the projecting plinth and below the cut at the soffit.
    const hx=sx/2,hz=sz/2, bevel=.0045
    const corners=[[-hx+bevel,hz],[hx-bevel,hz],[hx,hz-bevel],[hx,-hz+bevel],
      [hx-bevel,-hz],[-hx+bevel,-hz],[-hx,-hz+bevel],[-hx,hz-bevel]]
    const levels=[.291,.303,.317,.351,.483,.95,1.53,2.214,2.351,2.411,2.419]
    for(let j=0;j<8;j++){
      const a=corners[j],c=corners[(j+1)%8],flat=j%2===0
      trim.grid(flat?[0,.057,.5,.943,1]:[0,1],levels,(u,y)=>{
        const tone=new T.Color(flat?ivory:milk)
        const occlusion=.245*Math.exp(-Math.abs(y-.303)*35)+.165*Math.exp(-Math.abs(2.405-y)*29)
        const lift=.935+.066*smooth((y-.29)/1.8)+(flat?.023*Math.sin(u*Math.PI):.033)
        return [[x+a[0]+u*(c[0]-a[0]),d.floor+y,z+a[1]+u*(c[1]-a[1])],tone.multiplyScalar(lift-occlusion)]
      })
    }
    const top=(dx,dz)=>[x+dx,d.floor+2.419,z+dz]
    trim.quad(top(-hx,-hz),top(-hx,hz),top(hx,hz),top(hx,-hz),milk)
    // Four mitred profiles, including the narrow haunch above the plinth.
    for(let j=0;j<4;j++) {
      const a=j*Math.PI/2, dx=Math.cos(a),dz=Math.sin(a)
      const w=(j%2?sz:sx)/2, depth=(j%2?sx:sz)/2
      function edge(k,y,r) {
        const span=k*(w+r)
        return [x+span*dx-(r+depth)*dz,d.floor+y,z+span*dz+(r+depth)*dx]
      }
      for(const profile of [plinth,[[2.375,0],[2.382,.004,putty],[2.395,.005,ivory],
                                     [2.4,.009,milk],[2.419,.009,ivory],[2.419,0,milk]]])
        for(let i=1;i<profile.length;i++) {
          const [y,r]=profile[i-1], [h,s,c]=profile[i]
          trim.quad(edge(-1,y,r),edge(1,y,r),edge(1,h,s),edge(-1,h,s),c)
        }
    }
    trim.finish()
  }
}

// Optional ceremony photographed looking through the junction towards the 
// four sheers. This is a staged arrangement, separate from the measured shell.
// All event parts share a single opaque batch and remain in building space.
const aisleX=-7.288, archZ=15.203
const offset=(p,v,k=1)=>[p[0]+k*v[0],p[1]+k*v[1],p[2]+k*v[2]]
const delta=(p,q)=>[p[0]-q[0],p[1]-q[1],p[2]-q[2]]
const interpolate=(p,q,t)=>offset(p,delta(q,p),t)
const normal=v=>v.map(x=>x/Math.hypot(...v))
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
function frame3(axis) {
  const along=normal(axis),u=normal(cross(along,Math.abs(along[1])>.9?[0,0,1]:[0,1,0]))
  return [u,cross(along,u)]
}
function seeded() {
  let state=1327003
  return ()=>((state=Math.imul(state,1664525)+1013904223>>>0)>>>8)/16777216
}

// Compact ring strips for bamboo-like gilded spindles, piped seat edges
// and stems. No coincident inner lids or overlapping cylinders at the joints.
function tissue(T,b,material,floor=-Infinity) {
  const pos=[],rgb=[],tri=[],inks=new Map()
  function vertex(point,tone,shade=1) {
    const j=pos.length/3
    if(!inks.has(tone))inks.set(tone,new T.Color(tone))
    const c=inks.get(tone)
    pos.push(point[0],point[1]<floor+.004?floor:point[1],point[2])
    rgb.push(c.r*shade,c.g*shade,c.b*shade)
    return j
  }
  function strip(first,next) {
    const n=Math.max(first.length,next.length)
    for(let i=0;i<n;i++) {
      const a=first[i%first.length],c=first[(i+1)%first.length]
      const d=next[i%next.length],e=next[(i+1)%next.length]
      if(a!==c)tri.push(a,c,d)
      if(d!==e)tri.push(c,e,d)
    }
  }
  function cane(a,z,r,tone,profile=[[0,1],[1,1]],sides=5,bow=null) {
    const [u,v]=frame3(delta(z,a))
    let row
    for(const [t,f,gain=1] of profile) {
      const center=interpolate(a,z,t)
      const mid=bow?offset(center,bow,4*t*(1-t)):center
      const ring=[]
      if(!f)ring.push(vertex(mid,tone,gain))
      else for(let k=0;k<sides;k++) {
        const alpha=tau*k/sides
        const p=offset(offset(mid,u,r*f*Math.cos(alpha)),v,r*f*Math.sin(alpha))
        ring.push(vertex(p,tone,gain))
      }
      if(row)strip(row,ring)
      row=ring
    }
  }
  function flush(){
    const geo=new T.BufferGeometry()
    geo.setAttribute('position',new T.Float32BufferAttribute(pos,3))
    geo.setAttribute('color',new T.Float32BufferAttribute(rgb,3))
    geo.setIndex(tri)
    geo.computeVertexNormals()
    b.geo(geo,0xffffff,material)
  }
  return {vertex,strip,cane,tri,flush}
}
function chiavari(frame,pad,origin,angle) {
  const C=Math.cos(angle),S=Math.sin(angle)
  const p=(x,y,z)=>[origin[0]+C*x+S*z,origin[1]+y,origin[2]-S*x+C*z]
  const cane=frame.cane, gild=0xd6a251, crest=0xe6ba72
  const foot=(s,back)=>p((back?.191:.203)*s,.001,back?-.194:.181)
  const seat=(s,back)=>p((back?.167:.18)*s,.417,back?-.14:.155)
  const back=(s,y)=>p(.167*s,y,-.141-.139*(y-.417)-.015*(1-s*s))
  const leg=(s,rear,y)=>interpolate(foot(s,rear),seat(s,rear),(y-.001)/.416)
  const toe=[[0,.83,.44],[.03,.87,.79],[.27,.91],[.296,1.18],[.323,.87,.79],
             [.574,1],[.616,1.21],[.648,.95,.81],[.955,1.08],[1,1.19,.72]]
  const post=[[0,1.07,.61],[.174,.97],[.329,.89],[.357,1.22],[.38,.9],[.526,1.19],
              [.544,.9],[.69,1.15],[.716,.98],[.939,.93],[.956,1.18],[.98,1.13],[1,0]]
  for(const s of [-1,1]){
    for(const rear of [false,true])cane(foot(s,rear),seat(s,rear),.0137,gild,toe,5)
    for(const h of [.124,.25])cane(leg(s,true,h),leg(s,false,h),.0081,gild,[[0,1,.65],[.48,.95],[.55,1.18],[1,1,.78]],4)
    cane(back(s,.417),back(s,.918),.014,crest,post,6)
    pad.cane(back(s,.436),back(s,.466),.0158,0xe3ceae,[[0,1],[1,1]],6)
  }
  for(const rear of [false,true])cane(leg(-1,rear,.189),leg(1,rear,.189),.0086,gild,[[0,1,.75],[.48,.89],[.55,1.12],[1,1,.67]],4)
  const bow=[-.016*S,0,-.016*C]
  for(const h of [.598,.682,.772,.892])
    cane(back(-1,h),back(1,h),h>.88?.014:.01,h>.88?crest:gild,
         [[0,1.08,.68],[.23,.91],[.486,.94],[.52,1.12],[.78,.94],[1,1.05,.69]],5,bow)
  for(let k=-2;k<=2;k++)cane(back(k/3,.772),back(k/3,.892),.0068,crest,
    [[0,1.12,.66],[.15,.89],[.48,1.17],[.65,.88],[1,1,.7]],4)
  // Soft square, with a fuller leading edge, a welt and a shallow crown.
  const round=x=>Math.sign(x)*Math.pow(Math.abs(x),.501)
  function profile(sheet,tone,rows) {
    let previous
    for(const [y,f,lift] of rows) {
      const row=[]
      if(!f)row.push(sheet.vertex(p(0,y,.012),tone,lift))
      else for(let j=0;j<16;j++){
        const a=tau*j/16,x=round(Math.sin(a)),z=round(Math.cos(a))
        row.push(sheet.vertex(p(f*(.189+.012*z)*x,y,.012+.169*z*f),tone,lift))
      }
      if(previous)sheet.strip(previous,row)
      previous=row
    }
  }
  profile(frame,0xc18e46,[[.392,0,.35],[.392,1,.68],[.418,1.014,1],[.43,.98,.58]])
  profile(pad,0xf3ead9,[[.429,.978,.54],[.439,.998,.89],[.442,1.015,1],[.445,1,.78],
                      [.463,1,1],[.478,.956,1],[.486,.66,1],[.487,0,.98]])
}

function chairBanks(T,b,floor,rng) {
  const frame=tissue(T,b,'brass',floor),pad=tissue(T,b,'fabric')
  for(const side of [-1,1])for(let row=0;row<4;row++)for(let place=0;place<5;place++){
    const across=1.234+.496*place+.025*row+.009*(rng()-.5)
    const x=aisleX+side*across
    const z=13.137+row*.854+.188*place+.016*place*row+.012*(rng()-.5)
    const yaw=-side*(.348+.071*row+.057*place+.035*(rng()-.5))
    chiavari(frame,pad,[x,floor,z],yaw)
  }
  frame.flush()
  pad.flush()
}
function runner(T,b,floor) {
  const start=12.14,end=17.775, half=.606
  b.box([aisleX,floor+.004,(start+end)*.5],[half*2,.008,end-start],0xb19c7a,'fabric')
  const linen=surface(T,b,'fabric')
  const depths=[0,.008,.015,.04,.089,.18,.29,.4,.53,.65,.79,.912,.97,.989,.997,1]
  linen.grid([-1,-.99,-.964,-.94,-.64,-.22,.3,.66,.94,.964,.99,1],depths,(u,t)=>{
    const z=end-t*(end-start)
    const y=.0089+.0017*Math.abs(u)**2*(1+Math.sin(7*z+3*u))
    const near=Math.min(Math.abs(z-archZ),Math.abs(z-start-.19))
    const occlusion=.36*Math.exp(-sq(near/.23)-sq((1-Math.abs(u))/.16))
    const edge=Math.abs(u)>.98?.81:Math.abs(u)===.964?.91:1
    const colour=new T.Color(0xf5ecdc).multiplyScalar(edge*(1-occlusion)*(.92+.08*Math.cos(t*5)))
    return [[aisleX+u*half,floor+y,z],colour]
  })
  linen.finish()
}

// Gathered white flowers, ivy and sage foliage. All blades, cups and stems
// are solid geometry. The two trees are forked independently, not mirrored.
function florist(T,b,floor,rng) {
  const greens=tissue(T,b,'fabric'),bark=tissue(T,b,'wood')
  const fronds=[0x344c22,0x48632b,0x758648,0x838f50,0x365534,0x68814b,0x4a622d]
  const ficus=[0x344c19,0x496129,0x425e16,0x6a7c27,0x264522,0x526e36,0x35531f]
  const bloom=[0xfff5db,0xf8ebd2,0xfffcf0,0xecdfbf,0xfff5ea]
  const choose=a=>a[Math.floor(a.length*rng())]
  function vector(angle,y=0) {return normal([Math.cos(angle),y,Math.sin(angle)])}
  function bounded(p) {p[1]=Math.max(floor+.012,p[1]);return p}
  function leaf(base,dir,length,width,tree=false) {
    const tone=choose(tree?ficus:fronds)
    const [u,v]=frame3(dir), angle=(rng()-.5)*2.1
    const side=offset(u.map(q=>q*Math.cos(angle)),v,Math.sin(angle))
    const center=offset(base,dir,length*.53)
    const tip=offset(base,dir,length)
    tip[1]-=length*(tree?.24:.13)
    const l=offset(center,side,width*.5),r=offset(center,side,-width*.5)
    const mid=offset(center,[0,1,0],width*.16)
    const vertex=(p,w)=>greens.vertex(bounded(p),tone,w)
    const a=vertex(base,.49),d=vertex(mid,1.1),f=vertex(tip,1.13)
    if(tree) {
      const shoulder=interpolate(base,center,.69), ridge=interpolate(center,tip,.365)
      const c=vertex(offset(shoulder,side,.462*width),.8),e=vertex(offset(shoulder,side,-.448*width),.72)
      const i=vertex(offset(ridge,side,.41*width),.93),j=vertex(offset(ridge,side,-.4*width),.82)
      greens.tri.push(a,c,d,a,d,e,c,i,d,i,f,d,d,f,j,d,j,e)
    } else {
      const c=vertex(l,.8),e=vertex(r,.74)
      greens.tri.push(a,c,d,a,d,e,c,f,d,d,f,e)
    }
  }
  function flower(base,dir,r,rose=false) {
    const [u,v]=frame3(dir), tone=choose(bloom), twist=rng()*tau
    const vertex=(x,y,z,gain)=>greens.vertex(bounded(offset(offset(offset(base,u,x*r),v,y*r),dir,z*r)),tone,gain)
    const center=vertex(0,0,.18,.61)
    const count=rose?10:6
    const ring=[]
    for(let i=0;i<count;i++){
      const a=twist+tau*i/count
      const size=(i%2?.846:1)*(.91+.143*rng())
      const lift=rose?.603+.114*Math.cos(a*3+twist):i%2?.32:.54
      ring.push(vertex(size*Math.cos(a),size*Math.sin(a),lift,(i%2?.89:1.03)+.06*rng()))
    }
    greens.strip([center],ring)
    if(rose) {
      const second=[]
      for(let i=0;i<count;i++) {
        const a=twist+tau*(i+.5)/count
        const size=.564+.078*Math.sin(a*3+twist)
        second.push(vertex(size*Math.cos(a),size*Math.sin(a),.931+.122*Math.cos(a*3+twist),i%2?.86:1.06))
      }
      greens.strip(ring,second)
      greens.strip(second,[vertex(.078,-.029,.633,.43)])
    }
  }
  function twig(a,z,r,tone=0x57492a,rt=.48) {
    bark.cane(a,z,r,tone,[[0,1,.72],[1,rt]],r<.005?4:5)
  }
  function cluster(at,r,density,weight=1) {
    for(let k=0;k<density;k++) {
      const dir=vector(k*2.4+rng()*.7,rng()*1.1-.21)
      const point=offset(at,dir,r*(.57+.41*rng()))
      const mix=vector(k*2.4-.86,.27)
      const vertical=offset(point,[0,1,0],.018*(rng()-.5))
      leaf(at,dir,r*(.77+.4*rng()),r*.32)
      leaf(interpolate(at,vertical,.47),mix,r*.44,r*.24)
      if(rng()<weight)flower(vertical,normal(offset(dir,[0,1,0],.63)),.021+.026*rng(),k%3===0)
    }
  }
  function arch() {
    const path=[]
    // A narrow gold frame widens to a rounded crown 2.16 m above the floor.
    for(let j=0;j<=90;j++) {
      const t=j/90
      const h=t<.23?t/.23:t>.77?(1-t)/.23:1
      const a=clamp((t-.23)/.54)*Math.PI
      const reach=.68+.218*smooth(h)
      path.push([aisleX-reach*Math.cos(a),floor+.012+h*1.249+.876*Math.sin(a),archZ])
    }
    for(let j=0;j<path.length;j++) {
      const p=path[j]
      if(j>0) {
        const q=path[j-1]
        bark.cane(q,p,.034,0x404823,[[0,1],[1,1]],6)
        for(const side of [-1,1]) {
          const a=offset(q,[0,0,1],side*.053),c=offset(p,[0,0,1],side*.053)
          twig(a,c,.006,0xb69153,1)
          if(j%2===0&&side===1)twig(a,offset(p,[0,0,1],-.053),.0046,0xb69153,.9)
        }
      }
      const direction=normal(delta(path[Math.min(j+1,90)],path[Math.max(0,j-1)]))
      const [u,v]=frame3(direction)
      const spread=.075+.026*Math.sin(j*.47)**2+.026*smooth((p[1]-floor-1.34)/.7)
      for(let k=0;k<10;k++){
        const angle=tau*k/10+.117*j+rng()*.43
        const dir=offset(u.map(n=>n*Math.cos(angle)),v,Math.sin(angle))
        const start=offset(p,dir,.026)
        const stem=offset(p,dir,spread*(.59+.45*rng()))
        const spin=normal(offset(dir,direction,(rng()-.5)*2.7))
        const len=.059+rng()*.072
        leaf(start,spin,len,len*.56)
        if(k%3===0)leaf(interpolate(start,stem,.66),normal(offset(dir,direction,.9)),.081,.036)
        if(k%2===0||rng()<.12) {
          const rose=k===2||k===8
          const size=rose?.045+rng()*.025:.019+.022*rng()
          flower(stem,spin,size,rose)
          if(!rose&&k%4===0) flower(offset(stem,direction,.028),direction,.021)
        }
      }
      if(j>8&&j<83&&j%5===1) {
        const end=offset(p,vector(j*.57,-.6),.181+rng()*.076)
        twig(p,end,.0036)
        for(let k=0;k<5;k++)leaf(interpolate(p,end,.3+k*.16),vector(j+1.72*k,.06),.063,.024)
        flower(end,[0,-1,0],.022)
      }
    }
    for(const side of [-1,1]){
      const x=aisleX+side*.693
      b.box([x,floor+.017,archZ],[.165,.027,.27],0x605838,'darkmetal')
      for(const j of [-1,0,1])cluster([x+side*.029*j,floor+.072,archZ+.146*j],j===0?.192:.15,21,.54)
      for(const j of [-1,0,1])cluster([aisleX+side*.653,floor+.076,12.315+.159*j],.175,20,j===0?.86:.39)
    }
  }
  function tree(x,z) {
    const trunk=[0,.36,.82,1.18,1.42,1.62,1.85,2.006].map((y,j)=>[x+.024*Math.sin(j*2.06),floor+.013+y,z+.031*Math.sin(1.2*j)])
    for(let j=1;j<trunk.length;j++)twig(trunk[j-1],trunk[j],.042-.0032*j,0x5c3c24,.92)
    // The base and its leafy scatter conceal the feet of the paired trees.
    b.rod([x,floor+.003,z],[x,floor+.075,z],.159,0x3a3221,'wood',12,.152)
    for(let k=0;k<5;k++) {
      const p=offset([x,floor+.036,z],vector(2.4*k),.123)
      cluster(p,.172,15,.09)
    }
    for(let arm=0;arm<14;arm++){
      const a=arm*2.399+1.3*rng(), h=arm/14
      const root=interpolate(trunk[3+Math.floor(h*3)],trunk[4+Math.floor(h*3)],rng())
      const reach=(.48+.248*rng())*(1-.5*h*h)
      const joint=offset(root,vector(a),reach*.44)
      joint[1]=root[1]+.188+rng()*.094
      twig(root,joint,.018,0x5e3f27,.66)
      for(let fork=0;fork<3;fork++){
        const theta=a+(fork-1)*(.368+.29*rng())
        const end=offset(joint,vector(theta),reach*(.48+.21*rng()))
        end[1]=Math.min(floor+2.224,joint[1]+.061+.215*rng())
        twig(joint,end,.0081,0x644627,.48)
        for(let k=0;k<4;k++){
          const start=interpolate(joint,end,.28+.22*k)
          const aim=theta+(k%2?1.043:-.624)+rng()*.48
          const tip=offset(start,vector(aim,.34+rng()*.6),.125+rng()*.083)
          tip[1]=Math.min(tip[1],floor+2.304)
          twig(start,tip,.0039,0x60602a,.52)
          for(let l=0;l<6;l++){
            const node=interpolate(start,tip,.18+l*.155)
            const dir=vector(aim+(l%2?1:-1)*(.64+.72*rng()),rng()*1.37-.34)
            leaf(node,dir,.075+.056*rng(),.043+.027*rng(),true)
          }
        }
      }
    }
  }
  arch()
  tree(-5.336,10.914)
  tree(-9.408,10.947)
  bark.flush()
  greens.flush()
}

export function ceremony(T,b,d) {
  const rng=seeded()
  b.wall(0,0)
  runner(T,b,d.floor)
  chairBanks(T,b,d.floor,rng)
  florist(T,b,d.floor,rng)
}

