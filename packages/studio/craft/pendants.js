import {fixtures} from '../fixtures.js'

// Positions are in the registration frame of the survey. All local dimensions
// below are in metres from a pendant's light centre, not its ceiling rose.
const turn=2*Math.PI,deg=turn/360
const brass=0xcea359,gilt=0xf2ce88,bronze=0x7c502d
const finishes={
  ormolu:[brass,'brass'],gilt:[gilt,'brass'],patina:[bronze,'darkmetal'],
  nickel:[0xdfdad4,'silver'],glass:[0xf0ebe3,'crystal'],
  ivory:[0xffefcd,'ceramic'],bulb:[0xffe7bf,'light']
}
const radial=([x,y,z],a,r,h,s=0)=>[
  x+r*Math.cos(a)-s*Math.sin(a),y+h,z+r*Math.sin(a)+s*Math.cos(a)
]
const lift=([x,y,z],h)=>[x,y+h,z]
const circle=(count,fn,phase=0)=>Array.from({length:count},(_,i)=>fn(phase+i*turn/count,i))
const cubic=([start,c1,c2,end],steps=9)=>Array.from({length:steps+1},(_,i)=>{
  const t=i/steps,s=1-t
  return start.map((v,j)=>v*s*s*s+3*c1[j]*s*s*t+3*c2[j]*s*t*t+end[j]*t*t*t)
})

// Keep every turned part smooth at its seam. The brass profile and cable
// sections share vertices. Crystal facets deliberately have individual normals.
function foundry(T,b){
  const parts=new Map()
  function material(key){
    if(!parts.has(key))parts.set(key,{xyz:[],indices:[],colors:[]})
    return parts.get(key)
  }
  function vertex(part,p,value=1){
    part.colors.push(value,value,value)
    return part.xyz.push(...p)/3-1
  }
  function join(part,lo,hi){
    if(!lo)return
    const n=Math.max(lo.length,hi.length)
    for(let i=0;i<n;i++){
      const a=lo[i%lo.length],b=hi[i%hi.length],c=lo[(i+1)%lo.length],d=hi[(i+1)%hi.length]
      if(a!==c)part.indices.push(a,b,c)
      if(b!==d)part.indices.push(b,d,c)
    }
  }
  function turnPart(p,profile,key='ormolu',steps=12){
    const part=material(key)
    let previous
    for(const [h,r,value] of profile){
      const ring=r?circle(steps,a=>vertex(part,radial(p,a,r,h),value)):[vertex(part,lift(p,h),value)]
      join(part,previous,ring)
      previous=ring
    }
  }
  // Radius/height spine in a vertical plane. A third coordinate can taper
  // the width of a casting as it sweeps from the hub to the candle.
  function sweep(p,a,spine,r,key='ormolu',steps=6,flat=1,closed=false){
    const part=material(key),n=spine.length
    let first,last
    for(let i=0;i<n;i++){
      const [x,y,w=1]=spine[i]
      const left=spine[closed?(i+n-1)%n:Math.max(i-1,0)]
      const right=spine[closed?(i+1)%n:Math.min(i+1,n-1)]
      const dx=right[0]-left[0],dy=right[1]-left[1],l=Math.hypot(dx,dy)
      const ring=circle(steps,phi=>{
        const d=Math.cos(phi)*r*w/l
        return vertex(part,radial(p,a,x+dy*d,y-dx*d,Math.sin(phi)*r*w*flat))
      })
      if(i===0)first=ring
      join(part,last,ring)
      last=ring
    }
    if(closed)join(part,last,first)
  }
  function drop(p,size,a){
    const part=material('glass')
    const triangle=(a,b,c)=>part.indices.push(vertex(part,a),vertex(part,b),vertex(part,c))
    const band=(count,width,height,phase)=>circle(count,t=>radial(p,t,width*size,-height*size),a+phase)
    const cap=band(4,.106,.095,.3),joint=lift(p,-size*.184)
    for(let i=0;i<4;i++){
      triangle(cap[i],p,cap[(i+1)%4])
      triangle(joint,cap[i],cap[(i+1)%4])
    }
    // Half a facet of stagger between the shoulder and pavilion produces
    // alternating glints as the viewer orbits the fitting.
    const shoulder=band(6,.163,.69,0),base=band(6,.128,.883,turn/12)
    const bottom=lift(p,-size)
    for(let i=0;i<6;i++){
      const j=(i+1)%6
      triangle(shoulder[i],joint,shoulder[j])
      triangle(base[i],shoulder[i],shoulder[j])
      triangle(base[i],shoulder[j],base[j])
      triangle(bottom,base[i],base[j])
    }
  }
  function swag(p,q,sag,count,r,a){
    const pos=t=>[p[0]+(q[0]-p[0])*t,p[1]+(q[1]-p[1])*t-4*sag*t*(1-t),p[2]+(q[2]-p[2])*t]
    // Elliptical bead string follows a shallow parabola between the cups.
    const marks=Array.from({length:count+1},(_,i)=>pos(i/count))
    for(let j=1;j<marks.length;j++){
      const lo=marks[j-1],hi=marks[j]
      const mid=pos((j-.5)/count)
      // A vertical girdle keeps horizontal runs from flattening out.
      const angle=Math.atan2(hi[2]-lo[2],hi[0]-lo[0])
      const ring=circle(4,phi=>radial(mid,angle,0,Math.cos(phi)*r,Math.sin(phi)*r),a+j*1.35)
      const part=material('glass')
      for(let k=0;k<4;k++){
        const u=ring[k],v=ring[(k+1)%4]
        part.indices.push(vertex(part,lo),vertex(part,v),vertex(part,u),vertex(part,hi),vertex(part,u),vertex(part,v))
      }
    }
  }
  function finish(){
    for(const [key,part] of parts){
      const g=new T.BufferGeometry()
      g.setAttribute('position',new T.Float32BufferAttribute(part.xyz,3))
      g.setAttribute('color',new T.Float32BufferAttribute(part.colors,3))
      g.setIndex(part.indices)
      b.geo(g,...finishes[key])
      g.dispose()
    }
  }
  return {turnPart,sweep,drop,swag,finish}
}

// End the suspension at the cut plane. The Adam room's stepped plaster
// ceiling leaves room only for a short silver neck under the rose.
function suspension(f,p,start,ceiling,metal='ormolu'){
  const top=ceiling-p[1]-.001,neck=top-.042
  f.turnPart(p,[[neck,0],[neck,.018],[neck+.01,.02],[top-.014,.058],[top-.007,.067],[top,.067],[top,0]],metal,16)
  if(neck-start<.11){
    f.turnPart(p,[[start,.012],[neck+.004,.012]],metal)
    return
  }
  const count=Math.round((neck-start)/.052)
  const pitch=(neck-start)/count
  for(let i=0;i<count;i++){
    const centre=start+pitch*(i+.5)
    const link=circle(10,t=>[.015*Math.cos(t),centre+(pitch/2+.0055)*Math.sin(t)])
    f.sweep(p,.53+i*Math.PI/2,link,.0037,metal,5,1,true)
  }
  f.turnPart(p,[[start,.0027],[neck,.0027]],'patina',5)
}

// The luminous bulb is its own material. The saucer, socket and ceramic
// imitation candle remain visible when the corresponding circuit is off.
function candle(f,p,style){
  const adam=style==='adam',saloon=style==='saloon'
  const metal=adam?'nickel':saloon?'gilt':'ormolu'
  const foot=lift(p,adam?-.108:saloon?-.155:-.13)
  const r=adam?.036:saloon?.059:.044
  f.turnPart(foot,[[-.025,0],[-.025,.013,.6],[-.017,.021],[-.013,.02],[-.006,r*.84],[.002,r],[.007,r],[.004,.021],[.013,.017],[.013,0]],adam?'glass':metal,10)
  f.turnPart(foot,[[.008,.013],[.016,.016],[.02,.016],[.024,.012]],metal,8)
  f.turnPart(p,[[foot[1]-p[1]+.02,.012],[-.04,.012],[-.036,.01],[-.036,0]],'ivory',9)
  f.turnPart(p,[[-.039,0],[-.039,.009],[-.023,.011],[-.012,.017],[.001,.0185],[.016,.015],[.031,.006],[.042,0]],'bulb',9)
  if(adam||saloon){
    circle(adam?4:3,a=>f.drop(radial(foot,a,r*.9,0),adam?.051:.084,a+1))
  }
  return foot
}

// Two-storey Flemish brass fittings. Phases and radii come from fitting
// candle clusters in the registered Convener room point clouds, in plan.
function flemish(f,p,ceiling,lady){
  const profile=[
    [-.28,0],[-.268,.014],[-.252,.017],[-.244,.012],[-.241,.028,.55],
    [-.233,.033],[-.229,.022],[-.218,.045],[-.195,.063],[-.168,.068],
    [-.142,.061],[-.122,.043],[-.115,.037,.55],[-.11,.052],[-.103,.055],
    [-.098,.033],[-.079,.047],[-.067,.053],[-.058,.054,.6],[-.054,.059],
    [-.048,.059],[-.046,.029,.6],[-.041,.027],[-.012,.019],[.015,.031],
    [.026,.031],[.034,.022],[.054,.019],[.065,.033],[.074,.039],[.082,.043],
    [.09,.041],[.094,.018,.6],[.103,.022],[.13,.028],[.158,.019],
    [.179,.014],[.19,.024],[.2,.035],[.208,.035],[.216,.021],[.239,.012],[.24,0]
  ]
  f.turnPart(p,profile,'ormolu',18)
  for(const [n,phase,r,y] of (lady?
      [[8,-19.2,.315,-.006],[4,-11.9,.19,.125]]:
      [[8,19.4,.313,.004],[4,29.2,.187,.145]])){
    circle(n,a=>{
      candle(f,radial(p,a,r,y),'brass')
      const base=y-.145,origin=n===4?.075:-.069
      const branch=cubic([[.031,origin,1.5],[r*.57,origin+.048,1.1],[r*.44,base-.088,.77],[r*.8,base-.07,.94]],12)
      branch.push(...cubic([[r*.8,base-.07,.94],[r*.99,base-.063,1.02],[r,base-.035,1.12],[r,base,1.27]],6).slice(1))
      f.sweep(p,a,branch,.008,'ormolu',7)
      f.sweep(p,a,cubic([[r*.8,base-.069,1],[r*.48,base-.053,.9],[r*.88,base+.061,.64],[r*.77,base-.007,.48]]),.006,'gilt')
      f.turnPart(radial(p,a,r,base),[[-.035,0],[-.026,.011],[-.021,.012],[-.014,.009],[-.007,.017],[.003,.018]],'gilt',8)
    },phase*deg)
  }
  circle(4,a=>{
    f.sweep(p,a,cubic([[.02,.135,1],[.079,.092,1],[.112,.232,.8],[.071,.197,.4]]),.006,'gilt')
  },(lady?-11.9:29.2)*deg)
  suspension(f,p,.236,ceiling)
}

// Saloon. The six radiating castings each carry a triplet above a lower
// candle. Registration constrains each bank separately, down to its rotation.
function rococo(f,p,ceiling,second){
  f.turnPart(p,[
    [-.659,0],[-.641,.018],[-.612,.037],[-.603,.042],[-.594,.029],
    [-.588,.056],[-.572,.054],[-.56,.032,.52],[-.547,.07],[-.519,.103],
    [-.492,.105],[-.475,.1,.5],[-.459,.126],[-.449,.132],[-.439,.132],
    [-.431,.088,.49],[-.419,.092],[-.408,.089],[-.386,.065],[-.364,.065],
    [-.34,.078],[-.322,.11],[-.299,.114,.52],[-.291,.127],[-.28,.129],
    [-.275,.092],[-.263,.087,.61],[-.242,.106],[-.222,.108],[-.206,.081],
    [-.19,.06],[-.145,.049],[-.124,.058],[-.108,.066,.64],[-.099,.077],
    [-.085,.074],[-.077,.056],[-.073,.064],[-.042,.084],[-.015,.104],
    [.018,.116],[.049,.114],[.072,.101],[.1,.078],[.106,.093,.49],
    [.113,.094],[.123,.078],[.135,.055],[.171,.035],[.212,.031],
    [.227,.041],[.238,.052],[.249,.052],[.26,.037],[.291,.029],[.4,.027],
    [.455,.041],[.468,.073],[.483,.088],[.494,.082,.61],[.507,.095],
    [.517,.095],[.531,.071],[.555,.048],[.571,.048],[.577,.037],
    [.587,.037],[.59,.049],[.604,.047],[.621,.024],[.644,.017],[.644,0]
  ],'ormolu',24)
  const phase=(second?11:9)*deg,lower=second?.369:.311
  circle(6,(a,i)=>{
    const low=second?-.265:-.256,base=low-.173
    candle(f,radial(p,a,lower,low),'saloon')
    f.sweep(p,a,cubic([[.065,-.386,1.3],[.194,-.28,.8],[lower*.71,-.622,.79],[lower,base,1.2]],16),.015,'ormolu',8)
    f.sweep(p,a,cubic([[.055,-.472,1.3],[.155,-.502,1],[lower*.65,-.357,.61],[lower*.55,-.455,.42]]),.009,'gilt')
    const socket=radial(p,a,lower,base)
    f.turnPart(socket,[[-.035,0],[-.032,.011],[-.026,.012],[-.016,.009],[-.011,.017],[-.005,.015]],'gilt',8)
    f.drop(lift(socket,-.033),.14,a)
    const branch=radial(p,a,.474,-.137)
    const central=cubic([[.067,-.22,1.65],[.285,-.085,1.36],[.372,-.35,.92],[.474,-.137,1]],18)
    f.sweep(p,a,central,.021,'ormolu',8,.74)
    f.sweep(p,a,central.map(([r,h,t])=>[r,h+.015,t]),.006,'gilt')
    f.sweep(p,a,cubic([[.071,-.25,1.3],[.267,-.142,.82],[.252,-.376,.67],[.202,-.292,.28]],14),.012,'gilt',7)
    f.sweep(p,a,cubic([[.056,.484,1.3],[.243,.41,.86],[.274,-.137,.76],[.479,-.138,1.5]],18),.009,'ormolu')
    f.sweep(p,a,cubic([[.108,.45,1.26],[.131,.585,1.1],[.284,.449,.88],[.203,.43,.4]]),.007,'gilt')
    f.drop(radial(p,a,.225,.448),.147,a)
    f.drop(radial(p,a,.402,-.204),.13,a+.37)
    f.turnPart(branch,[[-.082,0],[-.07,.019],[-.047,.021],[-.039,.034],[-.031,.034],[-.018,.025],[-.01,.045],[.007,.042],[.016,.023],[.035,.016],[.042,0]],'ormolu')
    circle(3,(theta,j)=>{
      const high=.066+(j===0?.041:0)
      const foot=candle(f,radial(branch,theta,.182,.137+high),'saloon')
      f.sweep(branch,theta,cubic([[.012,-.003,1.4],[.081,-.011,1],[.16,-.074,.9],[.182,high-.034,1.25]],10),.012,'ormolu',7)
      f.sweep(branch,theta,cubic([[.017,-.009,1],[.078,.032,.95],[.154,-.007,.8],[.105,-.014,.4]]),.006,'gilt')
      f.swag(lift(branch,-.029),lift(foot,-.004),.084,14,.009,a+j)
    },a+.09)
    // A small elongated leaf over each cast arm.
    f.sweep(p,a,cubic([[.06,-.188,.6],[.114,-.098,1.87],[.215,-.124,1.2],[.239,-.171,.06]]),.009,'gilt',6,2.4)
    f.drop(radial(p,a,.12,-.452),.151,i*.66)
  },phase)
  circle(12,a=>{
    f.sweep(p,a,cubic([[.057,-.064,.4],[.127,-.005,1.8],[.149,.054,1],[.078,.104,.15]]),.008,'gilt',5,1.8)
    f.sweep(p,a,cubic([[.029,-.575,.4],[.057,-.535,1.3],[.129,-.523,1],[.114,-.456,.2]]),.007,'gilt',5,2.1)
  },phase)
  f.drop(lift(p,-.646),.08,.69)
  suspension(f,p,.642,ceiling)
}

// Robert Adam. A taller double tier is flanked by smaller single-tier
// fittings. The bead chains and drops are real faceted geometry.
function bohemian(f,p,ceiling,middle){
  const radius=middle?.232:.191,arms=middle?8:6
  const crown=middle?.224:.167,phase=middle?-.075:.28
  const stem=[
    [-.196,0],[-.187,.017],[-.174,.016],[-.173,.031],[-.166,.046],
    [-.158,.063],[-.15,.068],[-.145,.066],[-.149,.034],[-.143,.029],
    [-.122,.034],[-.12,.046],[-.113,.05],[-.106,.044],[-.104,.02],
    [-.095,.023],[-.087,.034],[-.069,.045],[-.044,.039],[-.024,.022],
    [-.017,.025],[-.011,.026],[.001,.016],[.024,.015],[.045,.027],
    [.057,.026],[.066,.019],[.08,.015],[crown-.05,.014],[crown-.023,.03],
    [crown-.007,.046],[crown,.055],[crown+.005,.052],[crown,.017],[crown,0]
  ]
  f.turnPart(p,stem,'glass',16)
  f.turnPart(p,[[-.161,.013],[crown+.013,.013]],'nickel')
  f.turnPart(p,[[-.127,.03],[-.125,.044],[-.115,.045],[-.11,.029]],'nickel')
  f.drop(lift(p,-.183),middle?.132:.086,.7)
  for(const [count,r,y,angle] of (middle?[[arms,radius,-.008,phase],[4,.154,.124,42*deg]]:[[arms,radius,0,phase]])){
    const feet=circle(count,a=>{
      const foot=candle(f,radial(p,a,r,y),'adam')
      const start=y-.118
      f.sweep(p,a,cubic([[.016,start,1.5],[r*.33,start+.092,1],[r*.74,start-.153,1],[r,start-.003,1.25]],16),.009,'glass',7)
      f.sweep(p,a,cubic([[.018,start,1.3],[r*.44,start-.06,1],[r*.87,start+.085,.86],[r*.68,start+.022,.25]],11),.006,'glass',6)
      f.swag(radial(p,a,.043,crown),foot,.047,19,.0085,a)
      if(y<.01)f.drop(radial(p,a,.062,-.15),.087,a)
      return foot
    },angle)
    for(let i=0;i<feet.length;i++){
      const here=feet[i],next=feet[(i+1)%feet.length],sag=.044
      f.swag(here,next,sag,11,.0075,i)
      f.drop(here.map((v,j)=>(v+next[j])/2-(j===1?sag:0)),.065,i)
    }
  }
  circle(arms,a=>{
    f.sweep(p,a,cubic([[.019,crown-.005,1.2],[.042,crown+.036,1.2],[.098,crown+.021,.78],[.096,crown-.024,.7]]),.0065,'glass')
    f.drop(radial(p,a,.096,crown-.023),.103,a)
  },phase+Math.PI/arms)
  suspension(f,p,crown+.006,ceiling,'nickel')
}

export function build(T,b,d){
  if(!['saloon','robert-adam','lady','deacon'].includes(d.id))return
  b.wall(0,0)
  const f=foundry(T,b)
  const lamps=fixtures[d.id].filter(item=>item.kind==='pendant')
  lamps.forEach(({p},i)=>{
    if(d.id==='saloon')rococo(f,p,d.ceiling,i===1)
    else if(d.id==='robert-adam')bohemian(f,p,d.ceiling,i===1)
    else flemish(f,p,d.ceiling,d.id==='lady')
  })
  f.finish()
}

