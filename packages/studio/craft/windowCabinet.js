// Glassford Street radiator cabinets and the two moving balcony leaves.
// Local units are metres. Z is positive into the Hall from the plaster line.
// Measurements from the W01..W05 rectified survey, with Studio X reversed.
const sides=[-1,1],back=-5.295
const heart=0x783722,rail=0x72321f,lip=0x854227,groove=0x431d13
const brass=0xe5b463,gilt=0xffda8b,bronze=0xa36a31
// The fixed boards and the two lifting lids are cut from the same stock.
// 'oak' selects lengthwise grain in the Hall's mahogany finish.
export const sillTimber=0x6b2f1b
export const hinge={x:.408,z:-5.727,head:.915}
const doorZ=hinge.z-back-.007
const grillPitch=.053,gradient=1.34
const centres=[
 [-1.114,-.668,-.223,.223,.668,1.114],
 [-.542,-.182,.170,.529],[-1.088,-.661,.661,1.088],
 [-.535,-.182,.176,.534],[-1.114,-.668,-.223,.223,.668,1.114]
]
const outlets=[[-.895,-.447,0,.895],[0],[-.881],[],[0]]
const jacks=[.895,0,-.881,null,null]

// Mitres turn the grain at each corner. The inner fillet runs right down
// into the rebate so the screen has real occlusion from the side.
const bead=[
 [0,-.021,groove],[.001,-.006,0x61301e],[.002,-.003,0x905332],
 [.004,-.002,lip],[.005,-.001,rail],[.006,.003,heart],
 [.007,.005,lip],[.009,.006,0x965433],[.011,.005,lip],
 [.012,.003,heart],[.014,.001,rail],[.016,.001,0x4e2114],
 [.017,.003,rail],[.019,.004,lip],[.021,.003,heart],[.022,-.001,groove]
]
const field=[
 [0,-.006,heart],[.007,-.011,rail],[.011,-.015,0x612b1c],
 [.014,-.015,groove],[.015,-.01,0x61301e],...bead.slice(1).map(([u,z,c])=>[u+.015,z,c])
]
function ring(T,b,point,w,h,profile){
  const corner=(j,r,z)=>point((j===1||j===2?1:-1)*(w/2+r),j<2?h/2+r:-h/2-r,z)
  for(let j=0;j<4;j++){
    const xyz=[],rgb=[],idx=[],k=(j+1)%4
    for(const [r,z,tone] of profile){
      const i=xyz.length/3,c=new T.Color(tone)
      xyz.push(...corner(j,r,z),...corner(k,r,z))
      rgb.push(c.r,c.g,c.b,c.r,c.g,c.b)
      if(i)idx.push(i-2,i-1,i,i,i-1,i+1)
    }
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(xyz,3))
    g.setAttribute('color',new T.Float32BufferAttribute(rgb,3))
    g.setIndex(idx);g.computeVertexNormals()
    b.geo(g,0xffffff,j%2?'wood':'oak')
  }
}

// Half-round gilt wire, cut into the timber rebate. The two ranks sit at
// different depths. Pressed bosses join the wires at their true crossings.
function grille(T,b,centre,y,z,w,h){
  const xyz=[],norm=[],idx=[],rgb=[]
  function v(x,t,d,nx,ny,nz,c){
    xyz.push(centre+x,y+t,z+d)
    norm.push(nx,ny,nz);rgb.push(c.r,c.g,c.b)
  }
  const dx=grillPitch,dy=dx*gradient
  const length=Math.hypot(dx,dy),u=dy/length,l=dx/length
  const hw=w*.5+.003,hh=h*.5+.003
  for(const sign of sides){
    const wire=new T.Color(sign===1?brass:0xd8a253)
    const d=sign*.00115
    for(let row=-Math.ceil((hw+hh/gradient)/dx);row*dx<hw+hh/gradient;row++){
      const x=row*dx
      const lo=Math.max(-hh,(-hw-x)*gradient),hi=Math.min(hh,(hw-x)*gradient)
      if(hi-lo<.002)continue
      for(let j=0;j<=4;j++){
        const theta=(j-2)*Math.PI/4,a=Math.sin(theta),c=Math.cos(theta)
        const nx=u*a,ny=-l*a*sign
        const i=xyz.length/3
        for(const t of [lo,hi])v(sign*(x+t/gradient)+.00173*nx,t+.00173*ny,d+.0015*c,nx,ny,c,wire)
        if(j)idx.push(i-2,i,i-1,i-1,i,i+1)
      }
    }
  }
  const head=new T.Color(gilt)
  for(let j=-Math.floor((hh-.007)*2/dy);j*dy/2<=hh-.007;j++){
    const t=j*dy/2
    for(let k=-Math.floor(hw/dx)-1;k<=Math.ceil(hw/dx);k++){
      const x=(k+(j%2?.5:0))*dx
      if(Math.abs(x)>hw-.007)continue
      const start=xyz.length/3
      v(x,t,.0042,0,0,1,head)
      for(let n=0;n<6;n++){
        const a=n*Math.PI/3,nx=Math.cos(a),ny=Math.sin(a)
        v(x+nx*.00365,t+ny*.0041,-.0003,.96*nx,.96*ny,.28,head)
        idx.push(start,start+n+1,start+(n+1)%6+1)
      }
    }
  }
  const g=new T.BufferGeometry()
  for(const [key,data] of [['position',xyz],['normal',norm],['color',rgb]])
    g.setAttribute(key,new T.Float32BufferAttribute(data,3))
  g.setIndex(idx)
  b.geo(g,0xffffff,'brass')
}

// Sweep a rounded cabinet profile along the rail, returning both ends.
// Keep square joins between the boards and a continuous roll at the nose.
function moulding(T,b,x0,x1,rear,front,profile,side){
  const xyz=[],rgb=[],idx=[]
  for(const [y,depth,extra,tint] of profile){
    const c=new T.Color(tint),z=front+depth
    const i=xyz.length/3
    // Relief returns only into the opening. At the outer jamb it butts
    // into the pilaster. Split the corner normals to keep long rails flat.
    const l=x0-(side===1?extra:0),r=x1+(side===-1?extra:0)
    for(const [x,t] of [[l,rear],[l,z],[l,z],[r,z],[r,z],[r,rear]]){
      xyz.push(x,y,t);rgb.push(c.r,c.g,c.b)
    }
    if(i)for(let j=0;j<6;j+=2){
      const a=i+j
      idx.push(a-6,a-5,a,a,a-5,a+1)
    }
  }
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(xyz,3))
  g.setAttribute('color',new T.Float32BufferAttribute(rgb,3))
  g.setIndex(idx);g.computeVertexNormals()
  b.geo(g,0xffffff,'oak')
}

// Recessed blackened metal register. A slender rolled rim and dividers
// surround the individual blades. Leave the foot of the column free.
function register(b,x,y,z,w,h,count){
  const box=(u,t,d,width,height,depth,color)=>b.box([x+u,y+t,z+d],[width,height,depth],color,'darkmetal')
  box(0,-.008,0,w,.003,h,0x251d1b)
  const inset=.009,bank=(w-2*inset)/count
  for(const side of sides){
    box(0,.0006,side*(h-inset)*.5,w,.0044,inset,0x605348)
    box(0,.0028,side*(h-.0016)*.5,w,.0011,.0016,0x958270)
    box(0,.001,side*(h*.5-inset),w-.015,.002,.0018,0x7d7266)
  }
  for(let i=0;i<=count;i++){
    const u=i===0?-(w-inset)*.5:i===count?(w-inset)*.5:-w*.5+inset+bank*i
    box(u,.0005,0,inset,.0043,h-inset*2,0x635950)
    box(u,.0027,0,.00165,.0007,h-inset*2,0x928778)
    if(i!==0&&i!==count)continue
    for(const side of sides)b.rod([x+u,y+.0027,z+side*(h/2-.016)],[x+u,y+.0033,z+side*(h/2-.016)],.0023,0x514037,'darkmetal',8)
  }
  const n=Math.round((h-2*inset)/.016),pitch=(h-2*inset)/n
  for(let j=0;j<n;j++){
    const d=pitch*(j-(n-1)/2)
    box(0,-.0024,d,w-.016,.0065,.006,0x514941)
    box(0,.00098,d-.0019,w-.016,.00066,.00195,0x8e8376)
  }
}

function socket(b,x,y,z,jack){
  const w=jack?.082:.144,h=.08
  const box=(u,v,d,a,t,r,c,m='brass')=>b.box([x+u,y+v,z+d],[a,t,r],c,m)
  box(0,0,.001,w+.002,h+.002,.003,groove,'wood')
  box(0,0,.0035,w,h,.003,bronze)
  box(0,0,.005,w-.002,h-.002,.002,brass)
  for(const s of sides){
    box(0,s*(h/2-.0015),.005,w-.002,.0013,.0015,gilt)
    b.ball([x+s*(w/2-.009),y,z+.006],[.0029,.0029,.0012],bronze,'brass',10)
    box(s*(w/2-.009),0,.0072,.0043,.0006,.0004,0x623e1a,'darkmetal')
  }
  if(jack){
    b.rod([x,y,z+.006],[x,y,z+.008],.024,bronze,'brass',20)
    b.rod([x,y,z+.008],[x,y,z+.009],.019,0x292321,'darkmetal',20)
    for(const u of [-.008,0,.008])b.rod([x+u,y,z+.009],[x+u,y,z+.01],.0024,0x100c0a,'darkmetal',8)
  }else for(const s of sides){
    const u=s*.031
    box(u,-.009,.006,.042,.037,.003,0xeee2c5,'ceramic')
    box(u,-.002,.008,.0048,.008,.0012,0x21160c,'darkmetal')
    for(const p of sides)box(u+p*.011,-.016,.008,.007,.0043,.0012,0x21160c,'darkmetal')
    box(s*.007,.022,.0064,.012,.018,.002,bronze)
    box(s*.007,.022,.0081,.010,.015,.004,0xf4ead6,'ceramic')
  }
}

// Each bank shares continuous rails and a single top with real slots
// around the ironwork. The centre return faces into the open passage.
function bank(T,b,w,i,s){
  const {x:cx,sill}=w,centre=i===2,tall=!!w.ring
  const left=cx+(s>0?.445:-w.r),right=cx+(s<0?-.445:w.r)
  const width=right-left,x=(right+left)/2
  const front=back+(centre?.073:tall?.059:.078)
  const y=centre?.511:tall?.536:.507
  const gw=centre?.336:tall?.307:.238,gh=centre?.365:tall?.356:.338
  const holes=centres[i].filter(u=>!s||u*s>0)
  const a=y-gh/2-.019,c=y+gh/2+.019
  const board=(x0,x1,y0,y1,z,col,mat='oak',rear=back+.002)=>{
    b.box([(x0+x1)/2,(y0+y1)/2,(z+rear)/2],[x1-x0,y1-y0,z-rear],col,mat)
  }
  // Shadow inside the carcass, behind the separately recessed screens.
  board(left,right,0,sill-.032,front-.034,groove,'wood',back+.0005)
  board(left,right,.159,a,front,rail)
  board(left,right,c,sill-.057,front,rail)
  let edge=left
  for(const u of holes){
    const at=cx+u,half=gw/2+.019
    board(edge,at-half,a,c,front,heart,'wood')
    edge=at+half
    // Fade the screen under the rebate and at the dust rail, independent
    // of shadow-map resolution. A woven backing lies behind both wires.
    const screen=new T.PlaneGeometry(2*half,c-a,12,14)
    const p=screen.attributes.position,light=[]
    for(let v=0;v<p.count;v++){
      const edge=Math.min(half-Math.abs(p.getX(v)),(c-a)/2-Math.abs(p.getY(v)))
      const k=(.24+.76*T.MathUtils.smoothstep(edge,0,.077))*(.94-.36*p.getY(v))
      light.push(k,k,k)
    }
    screen.setAttribute('color',new T.Float32BufferAttribute(light,3))
    b.geo(screen.translate(at,y,front-.024),0x9f8062,'fabric')
    ring(T,b,(dx,dy,dz)=>[at+dx,y+dy,front+dz],gw,gh,bead)
    grille(T,b,at,y,front-.010,gw,gh)
  }
  board(edge,right,a,c,front,heart,'wood')
  // Trim around the aperture extends under the bead to mask cut ends.
  for(const u of holes)for(const sign of sides){
    b.box([cx+u+sign*(gw/2+.003),y,front-.018],[.006,gh+.004,.016],groove,'wood')
    b.box([cx+u,y+sign*(gh/2+.003),front-.018],[gw,.006,.016],groove,'oak')
  }
  const rear=centre?back-.487:back-.003
  const ledgeL=left-(s===1?.009:0),ledgeR=right+(s===-1?.009:0)
  if(centre){
    const cheek=cx+s*.445
    b.box([cheek+s*.011,.47,(rear+front)/2],[.021,.658,front-rear],rail,'wood')
    const mid=(rear+front)/2
    // Profiled field between the back jamb and the leading stile.
    const place=(u,v,d)=>[cheek-s*(.019+d),y+v,mid+s*u]
    ring(T,b,place,.343,.431,field)
    b.box(place(0,0,-.0145),[.017,.432,.344],heart,'wood')
    for(const k of sides){
      b.box(place(k*.231,0,-.010),[.02,.526,.05],rail,'wood')
      b.box(place(0,k*.274,-.010),[.02,.046,.511],rail,'oak')
    }
  }
  const nose=back+.128
  // Rolled skirting, torus and quirk. Ends on either side of the threshold.
  board(ledgeL,ledgeR,.001,.124,back+.096,0x622c1b,'oak',rear)
  moulding(T,b,left,right,rear,back,[
    [.116,.096,0,rail],[.119,.1,.004,lip],[.123,.102,.006,lip],
    [.126,.101,.005,rail],[.129,.096,.002,rail],[.13,.09,0,groove],
    [.135,.09,0,groove],[.137,.098,.005,rail],[.14,.103,.008,lip],
    [.145,.104,.009,lip],[.149,.103,.008,heart],[.153,.098,.005,rail],
    [.154,.093,.002,groove],[.158,.092,.001,groove],[.16,.095,.004,rail],
    [.166,.095,.004,lip],[.17,.089,.002,rail],[.177,.082,0,heart],
    [.181,.081,0,rail],[.184,.085,.002,lip],[.187,.086,.003,lip],
    [.19,.082,.001,heart],[.191,front-back-.002,-.001,groove]
  ],s)
  const top=sill+.003
  moulding(T,b,left,right,rear,back,[
    [-.105,front-back-.002,0,groove],[-.102,front-back+.006,.002,heart],
    [-.097,front-back+.009,.004,lip],[-.093,front-back+.005,.003,rail],
    [-.09,front-back+.004,.003,groove],[-.083,.09,.005,rail],
    [-.078,.102,.008,heart],[-.075,.106,.009,lip],[-.07,.107,.009,lip],
    [-.065,.104,.008,heart],[-.061,.098,.006,rail],[-.056,.098,.006,groove],
    [-.055,.111,.011,rail],[-.048,.111,.011,lip],[-.046,.108,.01,groove],
    [-.037,.108,.01,groove],[-.032,.118,.014,rail],[-.026,.125,.018,lip],
    [-.02,.128,.02,lip],[-.011,.128,.02,lip],[-.007,.127,.019,lip],
    [-.003,.124,.016,lip],[-.001,.121,.013,lip],[0,.117,.009,sillTimber]
  ].map(([dy,z,e,k])=>[top+dy,z,e,k]),s)
  // Vent rows pass in front of the white column plinths and behind the lip.
  const ventZ=back+(centre?.012:tall?-.156:-.176)
  const depth=centre?.126:.192,ventW=centre?.714:tall?2.30:1.095
  const start=ventZ-depth/2,end=ventZ+depth/2
  const l=x-ventW/2,r=x+ventW/2
  const slab=(p,q,v,t)=>board(p,q,top-.012,top,t,sillTimber,'oak',v)
  const far=back+w.glassZ
  slab(ledgeL,ledgeR,end,nose-.011)
  slab(ledgeL,l,start,end);slab(r,ledgeR,start,end)
  slab(ledgeL,ledgeR,far,start)
  register(b,x,top,ventZ,ventW,depth,centre?2:tall?6:3)
  for(const u of outlets[i])if(!s||u*s>0)socket(b,cx+u,c+.043,front,false)
  const jack=jacks[i]
  if(jack!=null&&(!s||jack*s>0))socket(b,cx+jack,a-.041,front,true)
}

export function windowCabinet(T,b,w,ordinal){
  if(ordinal===2)for(const side of sides)bank(T,b,w,ordinal,side)
  else bank(T,b,w,ordinal,0)
}

// The sash, hinges and catch move with the same pair of recessed doors.
// A small brass keeper on one leaf receives the bolt on its neighbour.
export function balconyLeaf(T,b,cx,s){
  const x=cx+s*.204,front=back+doorZ
  const box=(u,v,d,a,h,t,c,m='wood')=>b.box([x+u,v,front+d],[a,h,t],c,m)
  const rod=(u,v,d,u2,v2,d2,r,c)=>b.rod([x+u,v,front+d],[x+u2,v2,front+d2],r,c,'brass',14)
  // Ease the meeting edges on the backs so their corners clear each
  // other through the first few degrees of swing. The right-hand leaf
  // carries a rebated stop behind the joint to exclude a line of sky.
  box(s*.0015,.441,-.033,.401,.868,.03,rail)
  if(s===1)box(-.202,.441,-.055,.026,.866,.012,groove)
  for(const k of sides)box(.16*k,.441,-.009,.084,.868,.018,heart)
  for(const [v,h] of [[.069,.124],[.814,.122]])box(0,v,-.009,.236,h,.018,rail,'oak')
  ring(T,b,(u,v,d)=>[x+u,.442+v,front+d],.184,.564,field)
  box(0,.442,-.013,.185,.565,.014,0x803e26)
  // Stops, a rolled edge on the bottom rail and a hand-polished catch.
  box(0,.024,.002,.4,.018,.009,rail,'oak')
  box(0,.036,.003,.4,.005,.008,lip,'oak')
  const handle=-s*.166
  box(handle,.835,.002,.061,.039,.005,bronze,'brass')
  box(handle,.835,.005,.057,.035,.003,brass,'brass')
  for(const a of sides)for(const t of sides)b.ball([x+handle+a*.023,.835+t*.012,front+.007],[.0024,.0024,.0016],gilt,'brass',8)
  for(const a of sides)rod(handle+a*.013-.005,.835,.013,handle+a*.013+.005,.835,.013,.010,brass)
  rod(handle-.032,.835,.013,handle+.032,.835,.013,.0067,gilt)
  if(s===1){
    rod(handle,.835,.015,handle,.812,.022,.0037,gilt)
    b.ball([x+handle,.811,front+.022],[.006,.008,.005],gilt,'brass',10)
    const u=-.177
    box(u,.078,.005,.027,.128,.006,bronze,'brass')
    rod(u,.012,.014,u,.145,.014,.0055,gilt)
    for(const y of [.032,.106])rod(u,y-.008,.014,u,y+.008,.014,.009,brass)
    b.ball([x+u,.142,front+.014],[.008,.011,.008],gilt,'brass',10)
  }
  for(const v of [.16,.707])box(s*.186,v,.002,.03,.073,.003,bronze,'brass')
}

