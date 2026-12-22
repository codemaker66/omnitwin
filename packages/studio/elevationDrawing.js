// Survey-space elevations. Keep the pen independent of the furnished mesh,
// the geometry loader and the visible camera. Coordinates here are X, Y, Z
// in metres above the floor plate, with the storey's own winding.
import {openings} from './roomSketch.js'
import {panes} from './apertures.js'
import {fixtures} from './fixtures.js'
import {hallCases,ventCentres,grilleCentres} from './hallCases.js'

const turn=2*Math.PI
const outward={N:[0,-1],S:[0,1],E:[1,0],W:[-1,0]}
const free=[0,0]
export function elevationDrawing(d,upper){
  const {path,id}=d
  const height=id==='stairs'?(upper?3.45:3.58):d.ceiling-d.floor
  const xs=path.map(([x])=>x),zs=path.map(([,z])=>z)
  const left=Math.min(...xs),back=Math.min(...zs)
  const width=Math.max(...xs)-left,depth=Math.max(...zs)-back
  const sides=Math.sign(path.reduce((a,[x,z],i)=>{
    const [u,v]=path[(i+1)%path.length]
    return a+x*v-z*u
  },0))
  const faces=[],strokes=[]
  // 0 drafting pen, 1 section, 2 brass, 3 plaster, 4 glazing, 5 flame,
  // 6 lamp glow, 7 corner star, 8 illuminated edge, 9 pendant ink,
  // 10 candle glint, 11 perimeter pen (alpha stores distance along path).
  function glint(a,size,style,alpha=1){
    strokes.push({a,b:a,normal:free,weight:size,style,alpha})
  }
  function pen(normal=free){
    const line=(a,b,weight=1,style=0,alpha=1)=>{
      if(Math.hypot(...a.map((v,i)=>v-b[i]))>.001)strokes.push({a,b,normal,weight,style,alpha})
    }
    function run(p,...args){
      for(let i=1;i<p.length;i++)line(p[i-1],p[i],...args)
    }
    function arc(at,steps,...args){
      run(Array.from({length:steps+1},(_,i)=>at(i/steps)),...args)
    }
    function panel(a,b,c,d,glazing=false){
      faces.push({points:[a,b,c,d],normal,glazing})
    }
    return {line,run,arc,panel}
  }
  const plain=pen()
  const hall=id==='grand-hall',saloon=id==='saloon'
  const marks=openings[id]||[]
  // Project the openings onto each surveyed run. Stop skirting, dado and
  // panel stiles at the architraves, including those set back in a reveal.
  function solidRuns(x,z,dx,dz,len){
    const cuts=[]
    for(const [side,u,v,span] of marks){
      const [nx,nz]=outward[side]
      if((dz*nx-dx*nz)*sides<.94||Math.abs((u-x)*dz-(v-z)*dx)>.31)continue
      const along=(u-x)*dx+(v-z)*dz,r=span*.5+.13
      if(along+r>0&&along-r<len)cuts.push([along-r,along+r])
    }
    const runs=[]
    let start=0
    for(const [a,b] of cuts.sort((a,b)=>a[0]-b[0])){
      if(a>start+.125)runs.push([start,a])
      start=Math.max(start,b)
    }
    if(len>start+.125)runs.push([start,len])
    return runs
  }
  // The profiles are sparse sections through the joinery in craft/hall
  // and craft/saloon. Wide walls retain their characteristic panel rhythm.
  const perimeter=path.reduce((length,[x,z],i)=>{
    const [u,v]=path[(i+1)%path.length]
    return length+Math.hypot(u-x,v-z)
  },0)
  let travelled=0
  for(const [i,[x,z]] of path.entries()){
    const [u,v]=path[(i+1)%path.length],len=Math.hypot(u-x,v-z)
    if(len<.007)continue
    const dx=(u-x)/len,dz=(v-z)/len,nx=sides*dz,nz=-sides*dx
    const wall=pen([nx,nz])
    const at=(t,y,r=0)=>[x+dx*t-nx*r,y,z+dz*t-nz*r]
    const rail=(a,b,y,r,w=.78,alpha=.67)=>wall.line(at(a,y,r),at(b,y,r),w,0,alpha)
    function tablet(a,b,lo,hi,alpha){
      wall.run([at(a,lo),at(a,hi),at(b,hi),at(b,lo),at(a,lo)],.93,0,alpha)
      if(b-a>.44&&hi-lo>.39){
        const d=.062
        wall.run([at(a+d,lo+d),at(a+d,hi-d),at(b-d,hi-d),at(b-d,lo+d),at(a+d,lo+d)],.61,0,alpha*.71)
        for(const y of [lo,hi])for(const x of [a,b]){
          wall.line(at(x,y),at(x+(x===a?d:-d),y+(y===lo?d:-d)),.71,0,alpha)
        }
        for(let k=1;k<5;k++)wall.line(at(a+.037*k,hi),at(a,hi-.043*k),.54,0,.41)
      }
    }
    wall.panel(at(0,0),at(len,0),at(len,height),at(0,height))
    // Draw one continuous section along the surveyed outline. Timing
    // at shared endpoints agrees even where segment lengths differ.
    strokes.push({a:at(0,0),b:at(len,0),normal:free,weight:1.68,style:11,
      alpha:travelled/perimeter,end:(travelled+len)/perimeter})
    travelled+=len
    wall.line(at(0,0),at(0,height),len>.6?1.25:.81,1,.83)
    wall.line(at(0,height),at(len,height),1.32,8)
    if(len>1.45){
      glint(at(0,height),.68,7)
      wall.line(at(0,height),at(.16,height),.63,0,.59)
      wall.line(at(0,height-.23),at(0,height+.12),.58,0,.52)
    }
    if(len<.31)continue
    // The cornice has depth. The mitred inner return stays visible in plan.
    const lip=Math.min(.114,len*.19)
    rail(lip,len-lip,height,lip,.84,.85)
    wall.line(at(0,height),at(lip,height,lip),.77,0,.78)
    rail(0,len,height-.154,.03)
    if(hall){
      rail(0,len,5.47,.01)
      rail(0,len,5.75,.04)
      const n=len>15?20:10
      for(let i=0;i<n;i++)tablet((i+.11)*len/n,(i+.89)*len/n,5.89,6.49,.38)
    }
    if(len<.46)continue
    for(const [l,r] of solidRuns(x,z,dx,dz,len)){
      const ledge=hall?1.94:saloon?1.21:.91
      rail(l,r,.163,.046)
      rail(l,r,ledge,.08,.91,.8)
      if(!(hall||saloon))continue
      rail(l,r,ledge-.134,.036)
      if(saloon){
        rail(l,r,2.94,.046)
        rail(l,r,3.065,.112,.94,.82)
      }else rail(l,r,4.25,.05,.85,.74)
      if(r-l<.33)continue
      const n=Math.max(1,Math.round((r-l)/(hall?1.03:.86)))
      for(let k=0;k<n;k++){
        const a=l+(r-l)*k/n+.066,b=l+(r-l)*(k+1)/n-.066
        tablet(a,b,.281,ledge-.235,.58)
        if(saloon)tablet(a,b,1.56,2.755,.52)
      }
    }
  }
  const glass=panes(id)
  for(const [side,x,z,width,kind='pane'] of marks){
    const [nx,nz]=outward[side]
    const wall=pen([nx,nz]),w=width/2
    const at=(u,y,inset=.01)=>[x-nz*u-nx*inset,y,z+nx*u-nz*inset]
    const bar=(a,b,y,...args)=>wall.line(at(a,y),at(b,y),...args)
    const post=(u,a,b,...args)=>wall.line(at(u,a),at(u,b),...args)
    const pane=kind==='pane'
    const hearth=kind==='hearth'
    let bottom=0,top=hearth?1.31:Math.min(height*.85,2.46)
    if(pane){
      let best=Infinity
      for(let j=0;j<glass.paneCount.value;j++){
        const i=4*j,centre=glass.panePosition.value,face=glass.paneFace.value
        const dist=Math.hypot(centre[i]-x,centre[i+2]-z)
        if(dist>=best)continue
        best=dist
        const y=centre[i+1]-(upper?-.045:d.floor)
        bottom=Math.max(.18,Math.min(height*.55,y-face[i+3]))
        top=Math.min(height-.2,y+face[i+3])
      }
      if(!(top>bottom+.32))continue
    }
    const arched=pane&&(saloon||hall&&width>2)
    const spring=arched?(saloon?4.44:3.76):top
    if(arched)bottom=saloon?1.225:.915
    const depth=pane?.105:.128
    for(const s of [-1,1]){
      post(s*w,bottom,spring,1.22,1)
      wall.line(at(s*(w+.098),bottom,depth),at(s*(w+.098),spring,depth),.79,0,.78)
      for(const y of [bottom,spring]){
        wall.line(at(s*w,y),at(s*(w+.098),y,depth),.86,0,.82)
      }
      if(arched||!pane){
        bar(s*(w-.024),s*(w+.175),spring-.072,.81,0,.77)
        bar(s*(w-.024),s*(w+.175),spring,.91,2,.67)
        const foot=bottom+.165
        bar(s*(w-.024),s*(w+.121),foot,.79,0,.81)
      }
    }
    bar(-w-.092,w+.092,bottom,1.17,1)
    bar(-w-.072,w+.072,spring,1.12,1)
    if(arched){
      // Concentric archivolts and a pierced fanlight. Draw a separate
      // glass strip at each chord so the glazing fills the full arch.
      const fan=(t,r=w,inset=.01)=>at(r*Math.cos(Math.PI*t),spring+r*Math.sin(Math.PI*t),inset)
      const rim=saloon?.95:1.34,steps=18
      for(let i=0;i<steps;i++){
        const a=i/steps,b=(i+1)/steps
        wall.panel(at(w*Math.cos(a*Math.PI),spring),at(w*Math.cos(b*Math.PI),spring),
          fan(b),fan(a),true)
      }
      wall.arc(t=>fan(t),steps,1.17,1)
      if(saloon)for(let i=0;i<9;i++)wall.line(fan(i/8,rim,depth),fan(i/8,rim+.083,depth),.73,0,.67)
      wall.arc(t=>fan(t,rim,depth),steps,.79,0,.8)
      wall.arc(t=>fan(t,rim+.083,depth),steps,.68,0,.55)
      wall.arc(t=>fan(t,w*.43),10,.86,0,.83)
      for(let j=1;j<6;j++)wall.line(fan(j/6,w*.43),fan(j/6),.76,0,.74)
      wall.run([fan(.466,rim+.091,depth),fan(.478,w,depth),
        fan(.522,w,depth),fan(.534,rim+.091,depth)],.83,0,.9)
    }else{
      wall.line(at(-w-.14,top+.09,depth),at(w+.14,top+.09,depth),.91,0,.8)
      for(const s of [-1,1]){
        wall.line(at(s*(w+.098),spring,depth),at(s*(w+.14),top+.09,depth),.92,0,.9)
      }
    }
    if(pane){
      wall.panel(at(-w,bottom),at(w,bottom),at(w,spring),at(-w,spring),true)
      const columns=arched?4:w>.7?3:2
      for(let j=1;j<columns;j++)post(-w+j*width/columns,bottom,spring,.76,0,.75)
      if(saloon){
        // Leaded roundel and gilt inner band of each Saloon lancet.
        for(const [v,r] of [[spring-.42,w*.43],[bottom+1.43,w*.23]]){
          for(const q of [1,.79])wall.arc(t=>at(r*q*Math.cos(turn*t),v+r*q*Math.sin(turn*t)),20,.83,q===1?1:2,.96)
          wall.arc(t=>at(.54*r*Math.cos(3*turn*t)*Math.cos(turn*t),v+.54*r*Math.cos(3*turn*t)*Math.sin(turn*t)),24,.66,2)
        }
      }
      const rows=spring-bottom>2.35?(saloon?8:4):2
      for(let j=1;j<rows;j++)bar(-w,w,bottom+(spring-bottom)*j/rows,j*2===rows?1.08:.71,0,.79)
      wall.line(at(-w-.132,bottom-.077,.163),at(w+.132,bottom-.077,.163),.9,0,.9)
    }else if(hearth){
      for(const offset of [0,.095]){
        const r=w*.65+offset
        wall.run([at(-r,.02),at(-r,.94+offset),at(r,.94+offset),at(r,.02)],offset?.8:1.13,offset?0:1)
      }
      bar(-w-.1,w+.1,1.2,1.12,1)
      for(const s of [-1,1]){
        wall.run([at(s*(w+.12),top+.09,depth),at(s*(w+.12),top+.09,.34),
          at(s*(w+.12),top,.34),at(s*(w+.12),top,depth)],.9,0,.85)
      }
      for(const y of [top,top+.09])wall.line(at(-w-.12,y,.34),at(w+.12,y,.34),1.09,1)
      const r=w*.57
      bar(-r,r,.34,.84,0,.76)
      for(let k=-3;k<=3;k++)post(k*r*.26,.045,.34,.69,0,.64)
    }else{
      const n=kind==='pair'||kind==='press'?2:1
      if(n===2)post(0,.02,top,1,1)
      const rail=saloon?1.29:.94
      bar(-w+.06,w-.06,rail,.77,0,.72)
      for(let j=0;j<n;j++){
        const bays=width/n>.88?2:1
        for(let k=0;k<bays;k++){
          const l=-w+(j+k/bays)*width/n+.075,r=l+width/n/bays-.15
          for(const [lo,hi] of [[.15,rail-.119],[rail+.119,top-.129]]){
            wall.run([at(l,lo),at(l,hi),at(r,hi),at(r,lo),at(l,lo)],.73,0,.69)
          }
        }
        const knob=n===1?w-.14:(j===0?-.093:.093)
        wall.line(at(knob,rail-.045,.072),at(knob,rail+.045,.072),1.36,2,.86)
      }
      if(saloon)wall.run([at(-w-.08,top+.18),at(-w-.08,2.776),
        at(w+.08,2.776),at(w+.08,top+.18),at(-w-.08,top+.18)],.67,0,.64)
    }
  }
  // Use the measured centres of the light fittings. Only the small cores
  // of the bulbs carry emission, so they stay separate from the silverwork.
  for(const {kind,p:[x,y,z],r:[radius,extent],wall:side,initial} of fixtures[id]||[]){
    const h=y-(upper?-.045:d.floor)
    if(kind==='wall'&&side&&initial!==0&&h>.27&&h<height-.135){
      const [nx,nz]=side,holder=pen(side)
      const lamp=(s,v)=>[x-nz*s,h+v,z+nx*s]
      const r=Math.min(.145,Math.max(.085,radius))
      holder.run([lamp(-r,.056),lamp(-r*.71,-.073),lamp(0,-.109),
        lamp(r*.71,-.073),lamp(r,.056),lamp(-r,.056)],.81,0,.78)
      holder.run([lamp(-r,-.02),lamp(0,-.21),lamp(r,-.02)],.85,2,.88)
      holder.line(lamp(0,-.24),lamp(0,-.08),1.15,1,.95)
      holder.line(lamp(0,-.053),lamp(0,.083),2.2,5,.94)
    }
    if(kind!=='pendant')continue
    const at=(a,r,offset=0)=>[x+r*Math.cos(a),h+offset,z+r*Math.sin(a)]
    const large=radius>.5
    plain.line([x,height,z],[x,h-extent*.65,z],1.11,9,.92)
    const n=large?10:5
    for(const [r,v] of [[.19,.73],[.34,.57],[.35,-.54],[.2,-.73]]){
      plain.arc(t=>at(t*turn,radius*r,extent*v),n*2,.85,9,.78)
    }
    for(let j=0;j<n;j++){
      const a=turn*j/n
      plain.run([at(a,radius*.19,.73*extent),at(a,radius*.38,.35*extent),
        at(a,radius*.9),at(a,radius*.71,-extent*.34),at(a,radius*.35,-extent*.54),
        at(a,0,-extent*.87)],.85,9,.83)
      if(large){
        // Swags of cut glass and drops, suspended between curved arms.
        plain.arc(t=>at(a+t*turn/n,radius*.9,-.16*Math.sin(t*Math.PI)),6,.81,9,.85)
        plain.arc(t=>at(a,radius*(.27+.67*t),.092-.26*Math.sin(t*Math.PI)),7,1.08,9,.84)
        for(const offset of [.4,.82]){
          const angle=a+offset*turn/n
          plain.line(at(angle,.82*radius,-.14),at(angle,.82*radius,-.27),1.15,9,.97)
          plain.line(at(angle,.82*radius,-.26),at(angle,.82*radius,-.305),1.65,5,.69)
        }
        glint(at(a,radius,.208),.289,10,.89)
      }
      plain.line(at(a,radius*.93),at(a,radius,.138),1.12,9,.9)
      plain.line(at(a,radius,.13),at(a,radius,.226),large?2.04:1.72,5)
    }
    plain.line([x,h-.79*extent,z],[x,h-.95*extent,z],1.52,9,.88)
  }
  // The same survey profiles as the full mesh are visible when the Hall
  // is previewed from a neighbouring room.
  if(id==='grand-hall')for(const {id:side,profile} of hallCases){
    const {from,to,top,proud,front}=profile,sign=side==='end'?1:-1
    const at=(u,y,z)=>[sign*(10.5675-z),y,sign*(u-5.295)]
    const face=pen([sign,0]),centre=f=>from+(to-from)*f
    face.panel(at(from,0,front),at(to,0,front),at(to,top,front),at(from,top,front))
    face.panel(at(from,top,0),at(to,top,0),at(to,top,proud),at(from,top,proud))
    for(const u of [from,to])face.run([at(u,0,front),at(u,top,proud),at(u,top,0)],1.08,1)
    face.line(at(from,top,proud),at(to,top,proud),1.2,1)
    face.line(at(from,.12,front),at(to,.12,front),.88,0)
    for(const f of grilleCentres){
      const u=centre(f),p=(x,y)=>at(u+x,y,front)
      face.run([p(-.09,.27),p(.09,.27),p(.09,.59),p(-.09,.59),p(-.09,.27)],.76,0)
    }
    for(const f of ventCentres){
      const u=centre(f)
      for(const z of [.156,.26,.368])face.line(at(u-.55,top,z),at(u+.55,top,z),.81,0)
    }
  }
  if(id==='reception'){
    for(const [x,z] of [[-6.004,12.174],[-5.972,7.929]]){
      for(const s of [-1,1])for(const t of [-1,1]){
        plain.line([x+s*.141,.15,z+t*.139],[x+s*.141,height-.15,z+t*.139],.92,1)
      }
      for(const y of [0,.15,height-.15,height]){
        const r=y===0||y===height?.214:.176
        plain.run([[x-r,y,z-r],[x-r,y,z+r],[x+r,y,z+r],[x+r,y,z-r],[x-r,y,z-r]],.92,1)
      }
    }
  }
  if(saloon){
    // Closed case, hinge, fallboard and three legs of the surveyed piano.
    const lid=(u,v,h=1.009)=>[14.337-1.47*u,h,18.273-1.587*v]
    const rim=[[0,0],[1,0],[1,.772],[.972,.88],[.904,.95],[.804,.989],[.696,1],
      [.537,.99],[.42,.937],[.341,.861],[.309,.776],[.269,.64],[.2,.526],
      [.114,.449],[.037,.402],[0,.332],[0,0]]
    for(const h of [.641,1.009])plain.run(rim.map(([u,v])=>lid(u,v,h)),1.1,1,.93)
    for(const [u,v] of [[0,0],[1,0],[1,.772],[.696,1],[.309,.776],[0,.332]]){
      plain.line(lid(u,v,.641),lid(u,v),.76,0,.82)
    }
    for(const [u,v] of [[.053,.069],[.931,.066],[.634,.882]]){
      for(const s of [-1,1])plain.line(lid(u+s*.017,v,.012),lid(u+s*.039,v,.641),.83,0)
    }
    plain.line(lid(0,.315),lid(1,.328),.81,2,.78)
    plain.run([lid(0,0,.725),lid(0,-.103,.725),lid(1,-.103,.725),lid(1,0,.725)],1.12,1)
  }
  if(id==='stairs'){
    // Each half of Stair 5 starts at its own floor plate. The surveyed
    // nosings and fan turns are shared with stairs.js and stairDetail.js.
    function rail(a,b,n){
      const [x,y,z]=a,dx=b[0]-x,dy=b[1]-y,dz=b[2]-z
      const len=Math.hypot(dx,dz)
      const at=(t,h,s=0)=>[x+dx*(t+s/len),y+dy*t+h,z+dz*(t+s/len)]
      for(const h of [.038,.814,.901])plain.line(at(0,h),at(1,h),h>.88?1.25:.84,1)
      for(let i=1;i<=n;i++){
        const t=i/(n+1)
        for(const s of [-1,1])plain.run([at(t,.04,.047*s),at(t,.182,.026*s),
          at(t,.274,.055*s),at(t,.58,.022*s),at(t,.812,.042*s)],.69,0,.76)
      }
    }
    function steps(a,b,noses,levels){
      for(const [j,h] of levels.entries()){
        const z=noses[j],next=noses[j+1]
        plain.line([a,h,z],[b,h,z],1.02,1)
        for(const x of [a,b])plain.run([[x,j?levels[j-1]:h-.12,z],[x,h,z],[x,h,next]],.87,0)
      }
    }
    if(upper){
      rail([-1.215,1.7,8.065],[1.185,1.7,8.065],13)
      for(const sign of [-1,1]){
        const x=sign<0?-1.215:1.185,u=sign<0?-2.995:2.945
        for(let i=0;i<=5;i++){
          const t=i*Math.PI/10,s=Math.sin(t),c=Math.cos(t)
          const r=Math.min(Math.abs(u-x)/s,1.848/c)
          const y=.142*i
          plain.line([x,y,9.865],[x+sign*r*s,y,9.865+r*c],.94,1)
        }
        steps(x,u,[9.865,9.548,9.268,8.989,8.713,8.432,8.153],
          [.848,.989,1.142,1.284,1.427,1.566])
        plain.line([x,1.7,8.153],[u,1.7,8.153],1.14,1)
        rail([x,1.7,8.065],[x,.751,9.865],11)
        for(const s of [-1,1]){
          plain.line([x+s*.084,0,9.865],[x+s*.084,2.99,9.865],1.12,1)
          plain.line([x+s*.084,1.67,8.065],[x+s*.084,2.69,8.065],1,1)
        }
        for(const off of [0,Math.PI*.5]){
          plain.arc(t=>[x+.215*Math.cos(turn*t)*Math.cos(off),3.193+.203*Math.sin(turn*t),
            9.865+.215*Math.cos(turn*t)*Math.sin(off)],14,.82,0,.83)
        }
        plain.line([x,3.04,9.865],[x,3.337,9.865],3.22,5,.96)
      }
    }else{
      steps(-1.385,1.445,[5.443,5.71,5.988,6.27,7.66],[.14,.283,.422,.57])
      steps(-1.215,1.185,[7.66,7.938,8.217,8.493,8.772,9.053,9.336,9.615,9.865,11.713],
        [.701,.841,.98,1.122,1.259,1.412,1.557,1.7,1.85])
      for(const x of [-1.215,1.185]){
        rail([x,.672,7.66],[x,1.85,9.865],11)
        plain.line([x,1.85,9.865],[x,2.834,9.865],1.4,1)
      }
    }
  }
  return {height,left,back,width,depth,faces,strokes}
}
