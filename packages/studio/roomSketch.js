// Hover engraving. Coordinates are unseparated survey X/Z metres, as in
// assets/{survey,rooms}.json. Cache the returned painter per floor plate.
// Its strokes are reversible, including a hover interrupted part way through.
const ink='#44220e', walnut='#794521', brass='#c37b2d', ivory='#fff0cc'
const tau=Math.PI*2
const ease=t=>t<=0?0:t>=1?1:t*t*(3-2*t)
function line(path,x,z,u,v){
  path.moveTo(x,z)
  path.lineTo(u,v)
}
function circle(path,x,z,r){
  path.moveTo(x+r,z)
  path.arc(x,z,r,0,tau)
}

// The lighting apertures use the outside of the wall. Project symbols onto
// the inside face instead, so even the splayed gallery bays read in cutaway.
// Each row is wall side, X, Z, span, symbol. Door arcs are illustrative.
export const openings={
  'grand-hall':[
    ...[-9.035,-4.915,-.025,4.865,8.985].map((x,i)=>['N',x,-5.295,i%2?1.16:2.372]),
    ['S',-8.87,5.295,1.08,'pair'],['S',.005,5.295,1.45,'pair'],
    ['S',8.82,5.295,1.1,'pair'],['W',-10.568,.01,2.09,'hearth']
  ],
  saloon:[
    ...[9.887,12.462,15.037].map(z=>['W',7.126,z,1.574]),
    ['N',8.8,6.433,1.10,'reverse'],['N',12.875,6.433,1.19,'door'],
    ['W',7.366,7.303,1.12,'door'],['W',7.32,17.633,1.09,'reverse'],
    ['E',14.421,17.673,1.23,'press'],['E',14.374,7.383,1.22,'press'],
    ['E',14.599,12.506,1.975,'hearth']
  ],
  reception:[
    ...[-4.045,-6.265,-8.485,-10.705].map(x=>['S',x,18.525,1.62]),
    ['W',-11.884,13.028,.86,'door'],['E',-3.936,7.115,1.155,'door']
  ],
  'robert-adam':[
    ['N',4.86,-5.744,2.23],['N',8.9565,-6.437,2.72],['N',13.401,-5.957,2.26],
    ['W',3.526,.12,1.35,'pair'],['W',8.69,9.9,1.66,'pair'],
    ['S',9.826,16.222,.95,'door'],['S',12.391,16.261,.94,'door']
  ],
  north:[
    ['N',-9.05,-5.892,2.66],['W',-11.38,-3.536,1.54],['W',-11.39,3.377,1.58],
    ['E',-6.586,-3.036,1.008,'door'],['E',-6.586,2.756,1.008,'door'],
    ['S',-6.043,5.519,.739,'door']
  ],
  south:[
    ['N',9.035,-5.687,2.65],['E',11.37,-3.461,1.57],['E',11.41,3.501,1.57],
    ['W',6.581,2.893,1.008,'door'],['W',6.581,-2.868,1.008,'door'],
    ['S',7.185,5.343,1.166,'door']
  ],
  lady:[
    ['S',-4,18.593,1.176],['N',-4.976,14.053,1.147,'reverse'],
    ['W',-6.295,15.475,1.146,'door'],['E',-2.345,17.767,1.425,'press']
  ],
  deacon:[
    ['S',-11.136,18.613,1.14],['S',-13.426,18.613,1.14],['N',-13.253,12.613,1.16],
    ['W',-14.895,17.168,1.2,'door'],['W',-14.895,13.598,1.2,'door'],
    ['W',-14.605,15.427,1.9,'hearth'],['E',-9.695,13.336,1.12,'reverse'],
    ['E',-9.695,15.652,1.12,'door']
  ],
  foyer:[['N',-.01,-7.317,1.6,'pair']],
  stairs:[['W',-2.995,9.774,2.294]]
}

// Ceiling centres from fixtures.js. Engraved as small reflected-plan roses.
const roses={
  'grand-hall':[[-.014,-.006,.96],[-6.649,-2.755,.716],[-6.673,2.634,.716],
    [6.655,-2.695,.716],[6.659,2.627,.755]],
  saloon:[[10.877,9.871,.746],[10.901,15.132,.746]],
  'robert-adam':[[4.279,.13,.263],[8.807,.115,.327],[13.281,.124,.263]],
  foyer:[[.015,-2.699,.216],[.015,.005,.216],[.015,2.708,.216]],
  lady:[[-4.216,16.309,.368]],deacon:[[-12.131,15.54,.368]]
}

function drawOpening(add,start,[side,x,z,width,kind='pane']){
  // The same local drawing is turned toward the centre on all four walls.
  const frame={
    N:{a:1,b:0,c:0,d:1},S:{a:-1,b:0,c:0,d:-1},
    E:{a:0,b:1,c:-1,d:0},W:{a:0,b:-1,c:1,d:0}
  }[side]
  function layer(source,colour,weight,alpha,delay=0){
    const path=new Path2D()
    path.addPath(source,{...frame,e:x,f:z})
    add(path,colour,weight,alpha,start+delay,.19)
  }
  const w=width/2, frameLines=new Path2D(), field=new Path2D(), detail=new Path2D()
  const deep=kind==='hearth'?.5:.265
  field.rect(-w,0,width,deep)
  layer(field,ivory,0,.94)
  frameLines.rect(-w,.045,width,deep-.045)
  for(const sign of [-1,1]){
    frameLines.rect(sign*w-.05,.025,.1,deep+.041)
    line(detail,sign*(w+.112),.029,sign*(w+.112),deep-.053)
  }
  if(kind==='hearth'){
    frameLines.rect(-w*.63,.108,1.26*w,.268)
    line(detail,-w-.097,.59,w+.097,.59)
    for(let u=-w*.52;u<w*.53;u+=.082) line(detail,u,.161,u,.33)
  }else if(kind==='pane'){
    const panes=width>1.35?3:2
    for(const y of [.117,.177]) line(detail,-w,y,w,y)
    for(let i=1;i<panes;i++){
      const t=width*i/panes-w
      line(frameLines,t,.045,t,.265)
    }
    line(detail,-w-.12,.355,w+.12,.355)
  }else if(kind==='press'){
    line(frameLines,0,.045,0,.265)
    for(const s of [-1,1]) detail.rect(.1*s,.1,s*(w-.23),.115)
  }else{
    // Measure leaf travel between the inside faces of the jambs.
    const clear=w-.092, span=kind==='pair'?clear:2*clear
    for(const s of kind==='pair'?[-1,1]:[kind==='reverse'?1:-1]){
      const u=s*clear
      frameLines.rect(u-.022,.265,.044,span)
      detail.moveTo(u,.265+span)
      detail.arc(u,.265,span,Math.PI/2,s===1?Math.PI:0,s<0)
    }
  }
  layer(frameLines,ink,.035,.89)
  layer(detail,walnut,.017,.82,.08)
}

function drawRose(add,start,x,z,r){
  const rings=new Path2D(),petals=new Path2D(),points=new Path2D()
  for(const k of [.18,.72,1]) circle(rings,x,z,k*r)
  circle(points,x,z,.097*r)
  const count=r>.4?12:8
  for(let i=0;i<count;i++){
    const a=i*tau/count,c=r*Math.cos(a),s=r*Math.sin(a)
    petals.moveTo(x+.18*c,z+.18*s)
    petals.quadraticCurveTo(x+.51*c-.212*s,z+.51*s+.212*c,x+.72*c,z+.72*s)
    petals.quadraticCurveTo(x+.51*c+.212*s,z+.51*s-.212*c,x+.18*c,z+.18*s)
    circle(points,x+.86*c,z+.86*s,r*.057)
  }
  const reserve=new Path2D()
  circle(reserve,x,z,r*1.045)
  add(reserve,ivory,0,.73,start,.21)
  add(rings,walnut,.022,.77,start,.21,tau*r)
  add(petals,ink,.018,.71,start+.053,.19)
  add(points,brass,0,.97,start+.097,.145)
}

// The lid follows the traced Saloon instrument in craft/saloon.js.
function piano(add){
  const lid=new Path2D(), trim=new Path2D()
  const at=(u,v)=>[14.337-1.47*u,18.273-1.587*v]
  lid.moveTo(...at(0,0))
  lid.lineTo(...at(1,0))
  lid.lineTo(...at(1,.772))
  lid.bezierCurveTo(...at(1,.932),...at(.877,.997),...at(.696,1))
  lid.bezierCurveTo(...at(.471,1.008),...at(.342,.926),...at(.309,.776))
  lid.bezierCurveTo(...at(.273,.607),...at(.213,.494),...at(.037,.402))
  lid.bezierCurveTo(...at(.005,.385),...at(0,.362),...at(0,.332))
  lid.closePath()
  line(trim,...at(0,.142),...at(1,.142))
  line(trim,...at(.03,.208),...at(.97,.208))
  for(let k=1;k<24;k++) line(trim,...at(k/24,0),...at(k/24,.132))
  add(lid,walnut,0,.14,.61,.2)
  add(lid,ink,.041,.88,.57,.27,5.97)
  add(trim,walnut,.016,.82,.7,.19)
}

function stair(add){
  const rails=new Path2D(),fans=new Path2D()
  const treads=[5.443,5.71,5.988,6.27,7.66,7.938,8.217,8.493,8.772,9.053,9.336,9.615,9.865]
  treads.forEach((z,i)=>{
    const p=new Path2D()
    line(p,z<7?-1.107:-1.215,z,z<7?1.167:1.185,z)
    add(p,walnut,.022,.73,.22+.022*i,.14,2.84)
  })
  for(const [x,end,s] of [[-1.215,-2.995,-1],[1.185,2.945,1]]){
    line(rails,x,7.66,x,9.865)
    line(rails,x+s*.079,7.66,x+s*.079,9.865)
    circle(rails,x,9.865,.142)
    for(const z of [9.865,9.548,9.268,8.989,8.713,8.432,8.153]) line(fans,x,z,end-s*.278,z)
    for(let i=1;i<=4;i++){
      const a=i*Math.PI/10,dx=s*Math.sin(a),dz=Math.cos(a)
      const r=Math.min((end-s*.278-x)/dx,1.57/dz)
      line(fans,x+.142*dx,9.865+.142*dz,x+r*dx,9.865+r*dz)
    }
  }
  add(fans,walnut,.024,.75,.47,.24,2.6)
  add(rails,ink,.043,.92,.52,.31)
}

function floorLines(add,id,[x,z,u,v]){
  if(id==='stairs')return
  const p=new Path2D()
  if(id==='saloon'){
    // Herringbone drafted at a coarser pitch than the 3D finish, to hold
    // up under mipmapping when the user pulls back to the whole floor.
    for(let row=0;row*.184<v-z+.61;row++){
      const y=z-.61+row*.184
      for(let n=0;n*.552<u-x;n++){
        const a=x+.552*n, b=y+(n%2)*.552
        const sign=n%2?-1:1
        line(p,a,b,a+.552,b+sign*.552)
        line(p,a,b,a+.092,b-sign*.092)
      }
    }
  }else if(id==='foyer'||id==='landing'){
    const w=u-x
    for(let y=z-w;y<v;y+=.55){
      line(p,x,y,u,y+w)
      line(p,u,y,x,y+w)
    }
  }else if(id==='grand-hall'||id==='reception'||id==='robert-adam'){
    for(let i=0;i*.264<v-z;i++){
      const y=z+i*.264
      line(p,x,y,u,y)
      for(let a=x+(i%4)*.92;a<u;a+=3.68) line(p,a,y,a,y+.264)
    }
  }else{
    // Sparse woven lozenges in carpeted rooms.
    for(let i=0;i*.64<v-z;i++){
      for(let a=x+(i%2)*.53;a<u;a+=1.06){
        const b=z+i*.64
        p.moveTo(a,b-.11)
        p.lineTo(a+.076,b);p.lineTo(a,b+.11);p.lineTo(a-.076,b)
        p.closePath()
      }
    }
  }
  add(p,walnut,.013,id==='saloon'?.22:.14,.36,.52)
}

export function roomSketch({id,path}){
  const layers=[]
  function add(shape,colour,width,alpha,start,duration,travel=0){
    layers.push({shape,colour,width,alpha,start,duration,travel})
  }
  const xs=path.map(p=>p[0]),zs=path.map(p=>p[1])
  const bounds=[Math.min(...xs),Math.min(...zs),Math.max(...xs),Math.max(...zs)]
  const outline=new Path2D(),hatch=new Path2D(),rules=new Path2D()
  const winding=Math.sign(path.reduce((a,[x,z],i)=>{
    const [u,v]=path[(i+1)%path.length]
    return a+x*v-z*u
  },0))
  outline.moveTo(...path[0])
  let perimeter=0
  path.forEach(([x,z],i)=>{
    const [u,v]=path[(i+1)%path.length],length=Math.hypot(u-x,v-z)
    if(!length)return
    perimeter+=length
    outline.lineTo(u,v)
    const dx=(u-x)/length,dz=(v-z)/length
    const at=(t,inset)=>[x+t*dx-inset*dz*winding,z+t*dz+inset*dx*winding]
    for(let t=.074;t<length-.246;t+=.142) line(hatch,...at(t,.045),...at(t+.154,.211))
    if(length>.63){
      for(const depth of [.215,.278]) line(rules,...at(depth,depth),...at(length-depth,depth))
    }
  })
  outline.closePath()
  add(outline,ivory,0,.07,0,.51)
  floorLines(add,id,bounds)
  // A clipped broad nib lays in the cut wall. A fine ruling pen follows.
  add(outline,brass,.265,.16,.02,.48,perimeter)
  add(outline,ink,.063,.75,0,.43,perimeter)
  add(hatch,walnut,.014,.4,.18,.29)
  add(rules,walnut,.022,.5,.22,.26)
  if(id==='stairs')stair(add)
  const marks=openings[id]||[]
  marks.forEach((mark,i)=>drawOpening(add,.24+.32*i/marks.length,mark))
  const lights=roses[id]||[]
  lights.forEach(([x,z,r],i)=>drawRose(add,.51+.25*i/lights.length,x,z,r))
  if(id==='saloon')piano(add)
  if(id==='reception'){
    const pillars=new Path2D()
    for(const [x,z] of [[-6.004,12.174],[-5.972,7.929]]){
      pillars.rect(x-.142,z-.139,.284,.278)
      pillars.rect(x-.208,z-.205,.416,.41)
      line(pillars,x-.142,z-.139,x+.142,z+.139)
      line(pillars,x-.142,z+.139,x+.142,z-.139)
    }
    add(pillars,ink,.035,.87,.47,.32)
  }

  // The caller supplies a room-shaped clip. Preserve its transform, alpha,
  // path and blend mode. No texture allocations or timers during an orbit.
  return function draw(ctx,progress){
    if(!(progress>0))return
    const m=ctx.getTransform(), opacity=ctx.globalAlpha
    const pixel=1/Math.max(1,Math.hypot(m.a,m.b))
    ctx.save()
    ctx.lineJoin='round'
    ctx.lineCap='round'
    ctx.lineDashOffset=0
    ctx.setLineDash([])
    for(const {shape,colour,width,alpha,start,duration,travel} of layers){
      const t=ease((progress-start)/duration)
      if(!t)continue
      ctx.globalAlpha=opacity*alpha*(travel?Math.min(1,6*t):t)
      if(!width){
        ctx.fillStyle=colour
        ctx.fill(shape)
      }else{
        ctx.strokeStyle=colour
        ctx.lineWidth=Math.max(.85*pixel,width)
        if(travel&&t<1)ctx.setLineDash([t*travel,travel+1])
        ctx.stroke(shape)
        if(travel&&t<1)ctx.setLineDash([])
      }
    }
    ctx.restore()
  }
}
