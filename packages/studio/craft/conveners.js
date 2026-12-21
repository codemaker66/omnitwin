// First floor F.05 and F.07. Measurements are in the local axes of each
// elevation, running left to right as seen from indoors. Common floor datum.
export function build(T,b,d){d.lookingPanes=[];suite(T,b,d,null,1)}
// The Deacon's first two bays face outwards. The third is the single
// internal light above the chest. The Lady Convener's room has one bay.
export function dress(T,b,d,index,openness){
 const bays=d.id==='lady'?1:d.id==='deacon'?3:0
 if(!Number.isInteger(index)||index<0||index>=bays)throw new RangeError('Unknown Convener room window')
 if(!Number.isFinite(openness)||openness<0||openness>1)throw new RangeError('Invalid curtain position')
 suite(T,b,d,index,openness)
}
function suite(T,b,d,index,openness){
 const lady=d.id==='lady', W=d.w,L=d.l,H=d.h, π=Math.PI, sin=Math.sin, cos=Math.cos
 const X=d.x-W/2,Z=d.z-L/2,Y=d.floor
 const oak=lady?0x86412b:0x895331, lightOak=lady?0xb56846:0xaf754c, burnish=0xc28b55
 const shadow=0x43281d, mahogany=0x562c1b, deep=0x321f19, wax=lady?0x713920:0x744126
 const bronze=0x8f612c, brass=0xd3a350, gilt=0xf2d393, marble=0xead9c2, ecru=0xfff1d9
 const plaster=lady?0xedd8c7:0xb6c5c0, cornice=lady?0xffe6cc:0xf3e5d0
 const sides=[-1,1], repeat=(n,f)=>{for(let i=0;i<n;i++)f(i)}
 // Padded atlas. The small decorative fields are orthographic samples from
 // each room's registered points. The first four maps are material studies.
 const regions={
  oak:[12,12,656,784],linen:[1093,12,432,512],lime:[12,820,512,512],hide:[901,820,352,352],
  woven:[692,12,377,646],medals:[548,820,329,409],mirrorstand:[1277,820,174,306],arms:[1475,820,215,297],
  mirrorwall:[12,1356,331,253],magnolia:[367,1356,334,252],street:[817,1356,244,173],
  doc0:[1259,1356,104,130],doc1:[827,1633,124,87],doc2:[103,1633,67,105],
  doc3:[12,1633,67,109],doc4:[725,1356,68,234],doc5:[1387,1356,292,130],doc6:[703,1633,100,91],
  goldseal:[321,1633,126,95],plate:[1846,1356,117,116],mace:[471,1633,92,94],scutcheon:[587,1633,92,92]
 }
 function grainOffset(u,v){return .5+.5*sin(44.671*u+33.09*v)}
 function paint(f,x,y,z,w,h,key,mat='plaster',tint=0xffffff,sub=[0,0,1,1]){
  const pts=[],uv=[]
  for(const [a,b] of [[0,1],[1,1],[1,0],[0,0]]){
   pts.push(...f.p(x+(a-.5)*w,y+(.5-b)*h,z))
   uv.push(sub[0]+a*sub[2],sub[1]+b*sub[3])
  }
  surface(pts,[0,1,2,0,2,3],tint,mat,null,key,uv)
 }
 function cameo(f,u,v,w,rx,ry,key,region,mat='ceramic',tint=0xffffff){
  const [x,y,width,height]=region
  const pts=f.p(u,v,w+.004),ids=[],uv=[x+width/2,y+height/2]
  repeat(24,i=>{
   const a=i*π/12
   pts.push(...f.p(u+cos(a)*rx,v+sin(a)*ry,w))
   uv.push(x+(.5+.5*cos(a))*width,y+(.5-.5*sin(a))*height)
   ids.push(0,i+1,1+(i+1)%24)
  })
  surface(pts,ids,tint,mat,null,key,uv)
 }
 // A board, chair or entire wall uses one drawing plane, local +z toward the room.
 function axes(x,z,a=0) {
  const c=cos(a),s=sin(a), p=(u,v,w)=>[X+x+u*c+w*s,Y+v,Z+z-u*s+w*c]
  const box=(u,v,w,dx,dy,dz,col,mat='wood',rot=0)=>b.box(p(u,v,w),[dx,dy,dz],col,mat,a+rot)
  const rod=(start,end,r,col,mat='wood',n=6,r2=r)=>b.rod(p(...start),p(...end),r,col,mat,n,r2)
  const post=(u,w,v,h,r,col,mat,n,r2)=>rod([u,v,w],[u,h,w],r,col,mat,n,r2)
  const ball=(u,v,w,rx,ry,rz,col,mat='wood',n=7)=>b.ball(p(u,v,w),Math.abs(c)>.7?[rx,ry,rz]:[rz,ry,rx],col,mat,n)
  const picture=(u,v,w,width,height,file,tint=0xffffff)=>b.image(p(u,v,w),width,height,'conveners-'+file+'.webp',a,tint)
  const panel=(u,v,w,width,height,thick,rise,col,mat='oak')=>{
   const pts=[],ids=[]
   for(const [k,t] of [[0,0],[.43,1],[1,.15]]) for(const [i,j] of [[-1,-1],[1,-1],[1,1],[-1,1]])
    pts.push(...p(u+i*(width/2-thick*k),v+j*(height/2-thick*k),w+rise*t))
   repeat(8,i=>{const j=i%4===3?i-3:i+1;ids.push(i,j,j+4,i,j+4,i+4)})
   surface(pts,ids,col,mat)
  }
  const imageFrame=(u,v,w,dx,dy,col,edge=brass,file=null)=>{
   box(u,v,w+.015,dx,dy,.03,deep)
   box(u,v,w+.032,dx-.03,dy-.03,.008,col,'fabric')
   panel(u,v,w+.034,dx,dy,.025,.021,edge,edge===brass?'brass':'oak')
   if(file) picture(u,v,w+.038,dx-.082,dy-.082,file)
  }
  const poly=(verts,col,mat='plaster')=>{
   const ids=[]
   for(let j=1;j<verts.length-1;j++)ids.push(0,j,j+1)
   surface(verts.flatMap(t=>p(...t)),ids,col,mat)
  }
  const stripe=(u,v,u1,v1,w,t,col,mat='darkmetal')=>{
   const k=t/2/Math.hypot(u1-u,v1-v),dx=-(v1-v)*k,dy=(u1-u)*k
   poly([[u-dx,v-dy,w],[u1-dx,v1-dy,w],[u1+dx,v1+dy,w],[u+dx,v+dy,w]],col,mat)
  }
  return {p,box,rod,post,ball,picture,panel,imageFrame,poly,stripe}
 }
 function surface(pts,ids,col,mat,rgb,region,uv){
  // Window openings leave unused grid points. Compact them before computing normals.
  const used=new Set(ids)
  if(used.size!==pts.length/3){
   const remap=new Map(Array.from(used,(v,i)=>[v,i]))
   const pack=a=>Array.from(used).flatMap(i=>[a[3*i],a[3*i+1],a[3*i+2]])
   pts=pack(pts);if(rgb)rgb=pack(rgb)
   if(uv)uv=Array.from(used).flatMap(i=>[uv[i*2],uv[i*2+1]])
   ids=ids.map(i=>remap.get(i))
  }
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(pts,3))
  if(region){
   const [x,y,w,h]=regions[region]
   uv=uv.map((v,i)=>i%2?1-(y+.5+(h-1)*v)/2048:(x+.5+(w-1)*v)/2048)
  }
  g.setAttribute('uv',new T.Float32BufferAttribute(uv||new Float32Array(pts.length/3*2),2))
  if(rgb)g.setAttribute('color',new T.Float32BufferAttribute(rgb,3))
  g.setIndex(ids);g.computeVertexNormals()
  if(region)b.add(g,col,mat,null,'con8-materials.webp')
  else b.geo(g,col,mat)
 }
 const Back=axes(0,0), Left=axes(0,L,π/2), Front=axes(W,L,π), Right=axes(W,0,-π/2)
 const dado=lady?1.315:2.49
 const sconces=[1.461,5.035],opalescent=2.691
 const falloff=x=>Math.exp(-x*x)
 // Model contact shadows here. The dimmers control light on these surfaces.
 function facing(f,us,ys,z,mat,tint){
  const pts=[],ids=[],rgb=[],uv=[],n=us.length,wood=mat==='wood',wall=mat==='plaster'
  const right=us[n-1],top=ys[ys.length-1]
  const uStart=grainOffset(us[0],z)*.74
  for(let j=0;j<ys.length;j++)for(let i=0;i<n;i++){
   const u=us[i],h=ys[j],k=j*n+i
   pts.push(...f.p(u,h,z))
   const color=tint(u,h),gain=wood?1.48:wall?1.356:1
   rgb.push(...color.map(t=>t*gain))
   const a=(u-us[0])/(right-us[0]),b=(top-h)/(top-ys[0])
   uv.push(wood?uStart+a*.211:a,wood?.05+b*.87:b)
   if(j&&i)ids.push(k-n-1,k-n,k,k-n-1,k,k-1)
  }
  surface(pts,ids,0xffffff,mat,rgb,wood?'oak':wall?'lime':null,uv)
 }
 function samples(a,c,step){
  const n=Math.max(1,Math.ceil((c-a)/step))
  return Array.from({length:n+1},(_,i)=>a+(c-a)*i/n)
 }
 function wallFinish(f,a,c,start,z){
  const base=new T.Color(plaster)
  const side=f===Left||f===Right
  const width=side?L:W
  const breaks=[1.327,1.84,2.49,3.209,3.588,3.692,3.752,3.83,3.944,4.134,4.22]
  const rows=[start,...breaks.filter(h=>h>start+.006),4.25]
  const span=samples(a,c,.18)
  facing(f,span,rows,z,'plaster',(u,h)=>{
   const edge=Math.min(u,width-u)
   const shade=1-.145*falloff(edge/.135)-.11*falloff((h-3.744)/.09)-.094*falloff((h-4.21)/.063)
   return [base.r*shade,base.g*shade,base.b*shade]
  })
 }
 function trim(f,x0,x1,dep,rows,mat='oak'){
  for(const [y,h,z,color] of rows) f.box((x0+x1)/2,y,dep+z/2,x1-x0,h,z,color,mat)
 }
 // Small swept profiles catch the oblique light on the rail shoulders.
 function moulding(f,x0,x1,z,profile,col,mat='plaster'){
  const pts=[],ids=[],rgb=[]
  profile.forEach(([h,r,v],i)=>{
   pts.push(...f.p(x0,h,z+r),...f.p(x1,h,z+r))
   rgb.push(v,v,v,v,v,v)
   const k=i*2
   if(i)ids.push(k-2,k-1,k,k,k-1,k+1)
  })
  surface(pts,ids,col,mat,rgb)
 }
 const rail=[[dado-.045,.066,.59],[dado-.039,.078,.79],[dado-.033,.083,1],
  [dado-.024,.087,1.03],[dado-.015,.084,1.14],[dado-.009,.077,.92],[dado-.008,.069,.62]]
 function dadoRun(f,x0,x1,depth=0,n=0){
  const {box,panel}=f,w=x1-x0
  if(w<.04)return
  box((x0+x1)/2,dado/2,depth-.004,w,dado,.054,oak)
  trim(f,x0,x1,depth,[
   [.04,.08,.072,shadow],[.117,.088,.065,wax],[.172,.022,.074,lightOak],
   [.201,.036,.056,oak],[.227,.022,.05,wax],[.246,.015,.065,lightOak],
   [dado-.119,.067,.044,wax],[dado-.069,.04,.059,oak],[dado-.042,.016,.071,lightOak],
   [dado-.021,.019,.075,shadow],[dado-.006,.017,.072,lightOak]])
  moulding(f,x0,x1,depth,rail,lightOak,'oak')
  if(w<.19)return
  n=n||Math.max(1,Math.round(w/.465))
  const step=w/n,bot=.333,top=dado-.219,h=top-bot
  repeat(n,i=>{
   const x=x0+(i+.5)*step
   box(x,bot+h/2,depth+.024,step-.067,h,.009,wax)
   const wood=new T.Color(i%3===0?0x965837:oak),m=(step-.115)/2
   const low=bot+.0255,high=top-.0255
    const ys=[low,low+.042,high-.064,high]
   facing(f,[x-m,x-m+.034,x+m-.034,x+m],ys,depth+.038,'wood',(u,y)=>{
    const edge=Math.min(m-Math.abs(u-x),y-low,high-y)
    const v=.99-.243*falloff(edge/.024)-.122*falloff((y-low)/.193)
    return [wood.r*v,wood.g*v,wood.b*v]
   })
   panel(x,bot+h/2,depth+.034,step-.073,h,.023,.016,lightOak)
   panel(x,bot+h/2,depth+.039,step-.127,h-.055,.01,.004,wax)
  })
 }
 function upper(f,x0,x1,depth=0){
  const w=x1-x0
  const pale=lady?0xe6c5a7:0xd6c3a9
  trim(f,x0,x1,depth,[
    [3.733,.019,.019,pale],[3.764,.037,.045,cornice],[3.793,.025,.055,pale],
    [3.847,.091,.058,cornice],[3.909,.036,.092,lady?0xc99a74:bronze],[3.94,.027,.115,cornice],
    [4.207,.035,.047,pale],[4.25,.064,.084,cornice],[4.309,.057,.128,pale],
    [4.366,.057,.156,cornice],[4.418,.042,.155,lady?0xb68959:bronze],
    [4.479,.089,.221,cornice],[(H+4.518)/2,H-4.518,.198,pale],
    [H-.026,.05,.276,lightOak]],'plaster')
  moulding(f,x0,x1,depth,[[3.785,.035,.69],[3.796,.06,.87],[3.807,.074,.94],
   [3.818,.075,1.06],[3.828,.064,.87],[3.849,.068,.92],[3.875,.088,1.02],[3.894,.099,1.08]],cornice)
  moulding(f,x0,x1,depth,[[4.195,.021,.61],[4.21,.052,.73],[4.23,.072,.97],
   [4.239,.086,1.07],[4.25,.095,1.08],[4.26,.092,.94],[4.28,.129,.8]],cornice)
  const n=Math.floor(w/.102)
  repeat(n,i=>f.box(x0+w*(i+.5)/n,4.331,depth+.148,.046,.068,.052,cornice))
 }
 function belt(f,x0,x1){
  if(!lady||x1-x0<.02)return
  trim(f,x0,x1,0,[[2.344,.021,.024,0xceab8d],[2.369,.028,.045,cornice],[2.432,.103,.026,0xe3bf9f],[2.491,.023,.041,cornice]],'plaster')
  const n=Math.floor((x1-x0)/.033)
  repeat(n,i=>f.box(x0+(i+.5)*(x1-x0)/n,2.426,.028,i%14===0?.063:.016,.083,i%14===0?.04:.009,cornice,'plaster'))
 }
 // Actual openings, projecting chimney breast and recessed door tops are kept
 // separate from the skirtings so their jambs survive changes of view.
 function wall(f,nx,nz,width,cutouts=[],breast=false){
  b.wall(nx,nz)
  let p=0
  function solid(a,c,depth=0){
   if(c-a<.005)return
   f.box((a+c)/2,H/2,depth-.07,c-a,H,.128,plaster,'plaster')
   wallFinish(f,a,c,dado-.01,depth)
   dadoRun(f,a,c,depth)
   belt(f,a,c)
  }
  for(const [u,w,head,sill=0] of cutouts){
   const l=u-w/2,r=u+w/2
   solid(p,l)
   if(head===-1) {
    solid(l,r,.29)
    for(const [face,start] of [[axes(0,L-l,0),0],[axes(.29,L-r,π),0]]){
     face.box(.145,H/2,-.055,.29,H,.11,plaster,'plaster')
     dadoRun(face,start,.29)
     upper(face,0,.29)
    }
   } else {
    f.box(u,(head+H)/2,-.07,w,H-head,.128,plaster,'plaster')
    wallFinish(f,l,r,head,0)
    if(sill>0){
     const inset=f===Back&&!lady?-.31:0
     f.box(u,sill/2,inset-.067,w,sill,.134,oak)
     f.box(u,sill-.012,inset+.046,w+.11,.054,.22,lightOak,'oak')
     f.panel(u,sill*.52,inset+.002,w-.11,sill-.187,.031,.025,wax)
     if(inset){
      for(const s of sides)f.box(u+s*(w/2-.021),sill/2,-.155,.048,sill,.334,wax)
      f.box(u,.015,-.157,w,.029,.315,mahogany)
      f.box(u,sill-.053,-.214,w,.041,.323,oak,'oak')
     }
    }
   }
   p=r
  }
  solid(p,width)
  if(breast){upper(f,0,2.15);upper(f,2.15,4.05,.29);upper(f,4.05,width)}
  else upper(f,0,width)
 }
 function door(f,u,w,fan=false,pair=false,ajar=false){
  const {box,panel,ball,rod}=f, height=fan?2.91:2.425, face=ajar?-.158:.01
  const jamb=(w-.21)/2
  box(u,height/2,face-.044,w,height,.069,deep)
  for(const s of sides){
   box(u+s*(w/2-.052),height/2,.021,.11,height,.129,wax)
   box(u+s*(w/2-.013),height/2,.086,.028,height,.047,lightOak)
   box(u+s*jamb,height/2,.04,.033,height,.122,lightOak)
   box(u+s*jamb,.132,.049,.122,.264,.124,oak)
   if(ajar)box(u+s*(jamb-.007),1.17,-.085,.032,2.34,.206,wax)
  }
  box(u,height-.041,.026,w+.038,.125,.152,wax,'oak')
  box(u,height+.014,.084,w+.067,.039,.071,lightOak,'oak')
  const n=pair?2:1, step=(jamb*2-.033)/n, hd=2.325
  repeat(n,i=>{
   const a=u-step*(n-1)/2+i*step
   box(a,hd/2+.009,face,step-.008,hd,.051,oak)
   panel(a,1.165,face+.027,step-.069,2.245,.033,.02,wax)
   const sections=pair?[[.5,.733],[1.547,1.211]]:[[1.156,1.881]]
   for(const [y,h] of sections){
    box(a,y,face+.029,step-.201,h,.018,lightOak)
    box(a,y,face+.039,step-.261,h-.089,.009,oak)
    panel(a,y,face+.037,step-.184,h+.02,.044,.023,wax)
    paint(f,a,y,face+.046,step-.259,h-.079,'oak','wood',lady?0xa4603e:0xb77a4e,[.51*grainOffset(a,y),.027,.462,.947])
    panel(a,y,face+.048,step-.278,h-.096,.01,.004,lightOak)
   }
   const k=a+(i===1||!pair?-1:1)*(step/2-.071)
   rod([k,1.069,face+.029],[k,1.069,face+.099],.024,bronze,'brass',8)
   ball(k,1.069,face+.112,.034,.036,.035,brass,'brass')
  })
  if(fan){
   box(u,2.619,.007,w-.237,.385,.036,0x647378,'glass')
   panel(u,2.62,.026,w-.206,.44,.035,.041,lightOak)
   box(u,2.372,.035,w-.212,.091,.07,wax)
  }
  if(pair)box(u,1.188,.07,.033,2.292,.051,lightOak)
 }
 // Leaded squares, diamond spacers and coloured marginal lights.
 function light(f,u,inner=false){
  const {box,stripe,panel}=f, w=1.27, base=inner?.865:.978,split=2.752,h=3.722
  for(const s of sides){
   box(u+s*(w/2+.044),2.308,-.049,.11,2.853,.21,wax)
   box(u+s*(w/2+.087),2.308,.083,.042,2.88,.06,lightOak)
  }
  // A single sheet across the transom. Shared glass shading supplies the
  // sky's luminance by room height. Only the lower horizon carries a tint.
  facing(f,[u-w/2,u+w/2],[base,1.61,2.344,3.085,h],-.076,'glass',(_,y)=>{
   const t=falloff((y-base)/1.36)
   return [.488+.111*t,.489+.046*t,.493-(inner?.078:.046)*t]
  })
  for(const [lo,hi,n] of [[base,split,6],[split,h,3]]){
   const y=(hi+lo)/2,dy=hi-lo
   panel(u,y,-.052,w,dy,.037,.01,0x973150,'fabric')
   panel(u,y,-.054,w+.05,dy+.048,.025,.05,deep)
   const dx=(w-.1)/4,dv=(dy-.10)/n
   repeat(4,i=>repeat(n,j=>{
    const x=u-(w-.1)/2+dx*i,z=lo+.05+dv*j,r=.049
    const pts=[[x+r,z],[x+dx-r,z],[x+dx,z+r],[x+dx,z+dv-r],[x+dx-r,z+dv],[x+r,z+dv],[x,z+dv-r],[x,z+r]]
    // Only one came per edge shared by neighbouring panes.
    for(let k=0;k<8;k++)if(!((k===0&&j>0)||(k===6&&i>0))) stripe(...pts[k],...pts[(k+1)%8],-.062,.012,0x4a3e34)
   }))
  }
  box(u,split,-.012,1.329,.066,.119,deep,'oak')
  box(u,split+.024,.031,1.347,.013,.044,lightOak,'oak')
  box(u,(base+split)/2,-.019,.036,split-base,.091,mahogany)
  box(u,base-.012,inner?-.138:.058,1.428,.057,inner?.11:.219,oak,'oak')
 }
 // The poles and finials are attached to the room. The rings move with
 // each curtain leaf. Shorten the inner finials beside the longcase clock.
 function curtainPole(f,u){
  const end=s=>f===Front&&!lady&&(u<2?s===1:s===-1)?1.072:1.18
  f.rod([u-end(-1),3.801,.164],[u+end(1),3.801,.164],.021,brass,'brass',12)
  for(const s of sides){
   f.ball(u+s*(end(s)+.011),3.801,.164,.043,.043,.044,bronze,'brass')
   f.rod([u+s*.996,3.801,.014],[u+s*.996,3.801,.164],.013,bronze,'brass',8)
  }
 }
 function curtain(f,u,plain=false){
  const {p,rod,post,ball}=f, redFront=!plain&&!lady
  const cloth=lady?0x56464a:0xa32c22, braid=lady?0xb9a591:0xc64a31
  const ramp=x=>{x=Math.max(0,Math.min(1,x));return x*x*(3-2*x)}
  for(const side of sides){
   const pulled=!plain||side<0
   const byClock=redFront&&(u<2?side===1:side===-1)
   // Each leaf keeps the same six folds and UVs throughout its travel.
   // At the tie the fullness gathers against the jamb. At the hem the
   // cloth stands off from the radiator cases and the chest in the reveal.
   function local(s,t,delta=0,opening=openness){
    const inward=side<0?s:1-s
    const vol=pulled?.98-.59*falloff((t-.316)/.209):1
    const lower=ramp((.585-t)/.265)
    let reach=1.087+.011*vol-(pulled?.058*(1-t):0)
    if(byClock)reach=1.027-((u<2?.158:.222)*ramp((.706-t)/.147))
    if(plain&&side>0)reach=1.088-.299*ramp((.41-t)/.159)
    const drawn=Math.min(reach-.152,1.087-.98*.56*vol-(pulled?.058*(1-t):0))
    const edge=-.006+(drawn+.006)*opening
    const x=u+side*(reach+(edge-reach)*inward)
    const pleat=sin((s*6+t*.042)*2*π)
    const hem=.012*(1-t)*pleat+.011*(1-t)*cos(π*s*3)
    const y=.039+3.727*t+hem
    const waist=.055*vol
    const depth=.042+opening*(waist-.042)
    const drape=redFront?.228*lower:plain?.119*ramp((.38-t)/.214):.057*lower
    const seam=side*.014*(1-opening)*inward**9
    return [x,y,.166+drape+depth*pleat+seam+delta]
   }
   const point=(s,t,delta=0)=>p(...local(s,t,delta))
   const n=72,m=26,pts=[],ids=[],uv=[],rgb=[]
   repeat(m+1,j=>repeat(n+1,i=>{
     const k=j*(n+1)+i,s=i/n,t=j/m
     pts.push(...point(s,t))
     const crest=.5+.5*sin((s*6+t*.042)*2*π),edge=Math.abs(s-.5)*2
     const value=(.85+1.06*crest+.42*edge**5)*(.93+.095*sin(t*7.64+.73*s))
     rgb.push(value,value*.98,value*.93)
     uv.push(s,1-t)
     if(i<n&&j<m)ids.push(k,k+1,k+n+2,k,k+n+2,k+n+1)
   }))
   surface(pts,ids,cloth,'fabric',rgb,'linen',uv)
   // Align the trim with the underlying grid. This keeps it clear of
   // the folds even when the endpoints are interpolated on a slow drag.
   for(const i of [0,n-1]){
    const edge=[],id=[]
    repeat(m+1,j=>edge.push(...point(i/n,j/m,.002),...point((i+1)/n,j/m,.002)))
    repeat(m,j=>{const k=2*j;id.push(k,k+1,k+3,k,k+3,k+2)})
    surface(edge,id,braid,'fabric')
   }
   repeat(6,i=>{
    const [x,y,z]=local((i+.46)/6,1)
    const ring=new T.TorusGeometry(.028,.0048,5,12).rotateY(π/2).translate(...p(x,3.801,.164))
    b.geo(ring,brass,'brass')
    rod([x,3.776,.164],[x,y-.028,z],.009,bronze,'brass',7)
   })
   if(pulled){
    // A fixed hook with a braided return. The tassel settles against the
    // outer fold as the two leading edges meet in the middle.
    const [outer,,z]=local(side<0?0:1,.32)
    const [inside]=local(side<0?1:0,.32,0,1)
    const a=outer+side*.017, t=outer+side*.011+(inside-outer-side*.022)*openness
    const h=1.258-.034*(1-openness), w=z+.074
    rod([a,1.27,.058],[a,1.27,w],.011,bronze,'brass',8)
    rod([a,1.27,w],[t,h,w+.012],.018,brass,'brass',10)
    ball(t,h,w+.012,.026,.024,.024,gilt,'brass')
    rod([t,h,w+.012],[t-.025*side,h-.19,w+.02],.008,gilt,'brass')
    post(t-.025*side,w+.02,h-.282,h-.19,.028,gilt,'fabric',10,.011)
   }
  }
 }

 if(index!==null){
  const reverse=!lady&&index===2
  b.wall(0,reverse?-1:1)
  curtain(reverse?Back:Front,lady?1.655:[1.441,3.731,1.642][index],reverse)
  return
 }

 // A swept rectangular profile gives soft cushion rolls and quarter-round
 // table edges without facet-heavy subdivision of the hidden faces.
 function rounded(f,u,z,width,depth,steps,col,mat='oak'){
  const pts=[],ids=[],uv=[],rgb=[],N=16
  steps.forEach(([v,inset,rad],k)=>{
   repeat(N,i=>{
    const q=Math.floor(i/4),a=(q+i%4/3)*π/2
    const x=(q===0||q===3?1:-1)*(width/2-inset-rad)
    const y=(q<=1?1:-1)*(depth/2-inset-rad)
    const dx=x+cos(a)*rad,dz=y+sin(a)*rad
    pts.push(...f.p(u+dx,v,z+dz))
    const value=k===0?.743:k+1===steps.length?1.54:1.326
    rgb.push(value,value*.966,value*.957)
    uv.push(.505+.95*dz/depth,.491-.96*dx/width)
    if(k>0){
     const j=(k-1)*N+i,m=(k-1)*N+(i+1)%N
     ids.push(j,j+N,m,m,j+N,m+N)
    }
   })
  })
  const last=(steps.length-1)*N
  repeat(N-2,i=>ids.push(0,i+1,i+2,last,last+i+2,last+i+1))
  surface(pts,ids,col,mat,rgb,mat==='oak'?'oak':lady?'linen':'hide',uv)
 }
 function polishedTop(f,x,y,z,w,h,mat,tint){
  // Matched leaves with alternating figure run across the slab. Vary the
  // offset through each plank, keeping the grain parallel to its long side.
  const pts=[],ids=[],uv=[],rgb=[]
  const rows=[-1,-.95,-.836,-.669,-.512,-.285,-.031,.243,.498,.635,.814,.932,1]
  const tone=[.936,.956,.924,1.06,1.09,.964,1.13,1.042,.941,1.01,.966,.939]
  for(let i=1;i<rows.length;i++){
   const offset=.09+.074*(i%3),v=1.52*tone[i-1],k=pts.length/3
   for(const t of [rows[i-1],rows[i]]){
    const r=.201
    const kx=Math.max(0,r-(1-Math.abs(t))*h/2)
    const a=w/2-(r-Math.sqrt(Math.max(0,r*r-kx*kx)))
    for(const s of sides){
     pts.push(...f.p(x+s*a,y,z+t*h/2))
     uv.push(.166+.548*(.5+t*.5)+offset,.5+.885*s*a/w)
     rgb.push(v,v*.956,v*.922)
    }
   }
   ids.push(k,k+2,k+1,k+2,k+3,k+1)
  }
  surface(pts,ids,tint,mat,rgb,'oak',uv)
 }
 function veneer(f,x,y,z,w,d,tint){
  const pts=[],ids=[],uv=[],rgb=[]
  const offset=.48*grainOffset(x,z)
  for(const a of [-.5,-.44,.439,.5]){
   for(const t of [-.5,-.469,.468,.5]){
    const u=pts.length/3
    pts.push(...f.p(x+w*t,y,z+d*a))
    uv.push(.219+offset+.395*a,.5+.93*t)
    const light=Math.abs(t)===.5||Math.abs(a)===.5?1.11:1.51
    rgb.push(light,light,light)
    if(u>3&&u%4)ids.push(u-5,u-1,u,u-5,u,u-4)
   }
  }
  surface(pts,ids,tint,'oak',rgb,'oak',uv)
 }
 // Bowed stitched surfaces follow the frame at the seams and swell toward
 // the centre. The upper roll and the piping are separate from the shell.
 function pad(f,x,y,z,w,h,r,tint,material,lean=.012){
  const pts=[],ids=[],uv=[],rgb=[],levels=[-1,-.94,-.78,-.41,0,.41,.78,.94,1],n=levels.length
  levels.forEach((t,j)=>levels.forEach((s,i)=>{
   const a=1-s*s,c=1-t*t,soft=Math.sqrt(a*c),q=j*n+i
   pts.push(...f.p(x+s*w*(.461+.039*c),y+t*h*(.461+.039*a),z+soft*r-t*lean))
   uv.push(.5+s*.492,.5-t*.492)
   const v=1.19+.283*soft+.297*(t+.28)-.269*(1-soft)**4
   rgb.push(v,v*.997,v*.992)
   if(i&&j)ids.push(q-n-1,q-n,q,q-n-1,q,q-1)
  }))
  surface(pts,ids,tint,'fabric',rgb,material,uv)
 }
 function taper(f,x,y,z,heights,col,mat='wood',n=10){
  for(let j=1;j<heights.length;j++){
   const [s,r]=heights[j-1],[t,h]=heights[j]
   f.post(x,z,y+s,y+t,r,col,mat,n,h)
  }
 }
 function standard(f,u,y,z,size,shade=0xf7dc99){
  const {post,ball,p}=f
  const shadeSize=Math.min(size,.974)
  taper(f,u,y,z,[[0,.11*size],[.028,.115*size],[.055,.045*size],[.103,.023*size]],bronze,'brass')
  post(u,z,y+.103,y+size*.849,.013*size,brass,'brass')
  ball(u,y+.701*size,z,.065*size,.08*size,.065*size,bronze,'brass')
  const pts=[],ids=[],rgb=[],uv=[],n=44
  for(let j=0;j<4;j++)repeat(n+1,i=>{
   const h=[.716,.749,.916,1][j],r=(.207-.075*(h-.716)/.284-(i%2)*.008)*shadeSize
   const a=2*π*i/n,t=(.82+.18*(1-i%2))*[.75,1,1,.74][j]
   pts.push(...p(u+r*cos(a),y+size*h,z+r*sin(a)))
   uv.push(i/n,(1-h)/.284)
   rgb.push(t,t*.95,t*.833)
   const q=j*(n+1)+i
   if(j&&i)ids.push(q-n-2,q-1,q,q-n-2,q,q-n-1)
  })
  surface(pts,ids,shade,'light',rgb,'linen',uv)
  post(u,z,y+size*.71,y+size*.725,.207*shadeSize,brass,'brass',20)
  post(u,z,y+size*.716,y+size*.923,.173*shadeSize,0xc28542,'light',18,.118*shadeSize)
  post(u,z,y+size*.994,y+size*1.002,.133*shadeSize,bronze,'brass',22)
  post(u,z,y+size*1.002,y+size*1.006,.119*shadeSize,0xd39857,'light',20)
  ball(u,y+size*1.012,z,.015,.022,.015,brass,'brass',6)
 }
 function daisies(f,u,y,z,k=1){
  const {ball,rod,p}=f
  taper(f,u,y,z,[[0,.066*k],[.015*k,.073*k],[.115*k,.082*k],[.146*k,.069*k],[.166*k,.048*k],[.18*k,.056*k]],0x528478,lady?'ceramic':'crystal',14)
  f.post(u,z,y+.16*k,y+.169*k,.056*k,brass,'brass',12)
  repeat(13,i=>{
   const a=i*2.39996,r=Math.sqrt(i)*.039*k
   const x=u+sin(a)*r,d=z+cos(a)*r,h=y+k*(.385-.012*i+.031*sin(a))
   rod([u,y+.145*k,z],[x,h,d],.003*k,0x657446,'wood',4)
   for(const s of sides){
    const t=a+s*.76,R=k*(.06+i*.002)
    const leaf=[[0,0,0],[.48,.232,.143],[.98,0,-.247],[.51,-.227,.137],[.57,0,.241]]
    const branch=leaf.flatMap(([v,j,b])=>p(x+R*(v*cos(t)-j*sin(t)),h+k*(-.062+b*.068),d+R*(v*sin(t)+j*cos(t))))
    surface(branch,[0,1,4,1,2,4,2,3,4,3,0,4],s>0?0x4d6636:0x657941,'fabric')
   }
   const colour=[0xfff4d6,0xd9a6ad,0xead1b3,0xfef4dc,0xebd7bf][i%5]
   const petals=[],ids=[],rgb=[]
   repeat(9,j=>{
    const t=j*2.39996+a,v=.044*k*(1+.211*sin(i))*(1-.046*j),q=petals.length/3
    for(const [e,g,jj,light] of [[0,0,-.2,.62],[.58,-.445,.18,.87],[1,-.182,.349,1],[1,.218,.491,1.2],[.59,.44,.326,1],[.64,0,.029,.91]]){
     petals.push(...p(x+v*(e*cos(t)-g*sin(t)),h+v*(jj+.084*j+.46*cos(t-a)*e),d+v*(e*sin(t)+g*cos(t))))
     rgb.push(light,light*.98,light*.95)
    }
    repeat(5,l=>ids.push(q+l,q+(l+1)%5,q+5))
   })
   surface(petals,ids,colour,'fabric',rgb)
   ball(x,h+.017*k,d,k*.009,k*.011,k*.009,0xbd8842,'ceramic',5)
  })
 }
 function radiator(f,u,width,depth,top){
  const {box,panel,picture}=f,y=top/2
  box(u,y,depth/2,width,top-.042,depth,wax)
  box(u,top,depth/2,width+.056,.047,depth+.056,lightOak,'oak')
  veneer(f,u,top+.025,depth/2,width+.044,depth+.036,lightOak)
  box(u,y-.026,depth+.003,width-.116,top-.215,.016,lady?lightOak:0xa57750,'oak')
  picture(u,y-.026,depth+.013,width-.118,top-.212,'cane')
  panel(u,y-.026,depth+.013,width-.084,top-.172,.023,.012,oak)
 }
 function certificate(f,x,y,w,h,red=false){
  // The originals differ in format, mat colour, seals and ornament.
  const field=f===Right?'goldseal':f===Left?'doc1':x<3.24?(y>1.5?'doc0':'doc1'):
   x<3.75?(y>1.5?'doc2':'doc3'):x<4.2?'doc4':x>4.55?'doc5':'doc6'
  f.imageFrame(x,y,.053,w,h,0xe8d2a6,f===Right?brass:deep)
  paint(f,x,y,.094,w-.044,h-.044,field)
  f.panel(x,y,.095,w-.038,h-.037,.007,.006,red?brass:bronze,'brass')
 }
 function clock(f,x,y,z,width){
  f.rod([x,y,z],[x,y,z+.029],width/2+.011,brass,'brass',24)
  f.picture(x,y,z+.031,width,width,'hours')
 }
 function crestChair(f,burgundy=false){
  const {box,rod,picture}=f,seat=burgundy?0x971b3f:0x164845
  const frame=burgundy?0x49201a:0x9c5d39
  for(const s of sides){
   rod([s*.208,.01,.191],[s*.193,.398,.169],.015,frame,'wood',6,.025)
   rod([s*.203,.01,-.214],[s*.188,.425,-.164],.014,frame,'wood',6,.024)
   rod([s*.189,.405,-.164],[s*.187,.887,-.236],.021,frame,'wood',6,.024)
   box(s*.192,.36,.002,.025,.055,.357,frame)
   box(0,.362,s*.167,.4,.058,.036,frame,'oak')
  }
  box(0,.638,-.191,.374,.4,.053,frame)
  box(0,.654,-.22,.343,.324,.011,seat,'fabric')
  for(const s of sides){
   box(.165*s,.653,-.229,.009,.324,.008,frame)
   box(0,.655+s*.162,-.228,.335,.009,.009,frame,'oak')
   rod([s*.206,.012,.189],[s*.206,.037,.189],.016,bronze,'brass')
   repeat(5,i=>rod([s*.148,.523+i*.063,-.135],[s*.148,.523+i*.063,-.127],.0045,brass,'brass',4))
  }
  box(0,.866,-.231,.391,.051,.045,frame,'oak')
  box(0,.887,-.23,.401,.012,.053,burgundy?wax:lightOak,'oak')
  box(0,.657,-.168,.336,.315,.031,seat,'fabric')
  pad(f,0,.66,-.151,.333,.317,.038,seat,'hide',.004)
  picture(0,.673,-.11,.131,.123,'badge')
  rounded(f,0,.021,.449,.416,[[.387,.022,.046],[.397,0,.048],[.451,.007,.055],[.465,.033,.06]],seat,'fabric')
 }
 function desk(){
  const f=axes(2.582,4.025,-.085),{box,rod}=f
  for(const s of sides){
   box(s*.705,.653,0,.075,.116,.73,oak)
   box(0,.655,s*.334,1.461,.121,.042,wax,'oak')
   box(0,.617,s*.357,1.475,.014,.011,lightOak,'oak')
   for(const t of sides){
    const u=s*.694,v=t*.326
    taper(f,u,0,v,[[0,.036],[.057,.05],[.092,.041],[.454,.041],[.53,.063],[.623,.054]],oak,'wood',8)
    rod([u,.071,v],[u,.093,v],.045,bronze,'brass',8)
   }
  }
  rounded(f,0,0,1.814,.916,[[.697,.029,.183],[.709,0,.202],[.729,0,.202]],mahogany)
  rounded(f,0,0,1.829,.937,[[.728,0,.209],[.754,0,.209],[.767,.024,.21]],lightOak)
  polishedTop(f,0,.769,0,1.773,.885,'oak',0xb7784b)
  for(const s of sides)box(0,.729,s*.468,.984,.007,.004,0xdaac73,'oak')
 }
 function wallLamp(f,x){
  const {box,rod,ball,post}=f,y=opalescent,z=.016
  // A half bowl returning to a real backplate. The underturned brass rim
  // masks the diffuser at eye level and rings it in the elevated view.
  box(x,y-.096,.026,.153,.175,.057,mahogany)
  box(x,y-.091,.057,.13,.15,.021,bronze,'brass')
  for(const s of sides)ball(x+s*.052,y-.151,.072,.008,.008,.007,gilt,'brass',6)
  rod([x,y-.127,.054],[x,y-.159,.125],.015,brass,'brass',8)
  post(x,.124,y-.189,y-.137,.014,bronze,'brass',8,.022)
  ball(x,y-.193,.124,.015,.019,.016,brass,'brass',7)
  function bowl(profile,mat,color,fluted=false){
   const pts=[],ids=[],rgb=[],n=32
   profile.forEach(([h,r,tone],j)=>{
    repeat(n+1,i=>{
     const a=i*π/n,k=j*(n+1)+i,v=fluted&&j>0&&i%2?.004:0
     pts.push(...f.p(x+(r+v)*cos(a),y+h,z+(r+v)*sin(a)))
     rgb.push(...tone)
     if(i&&j)ids.push(k-n-2,k-1,k,k-n-2,k,k-n-1)
    })
   })
   surface(pts,ids,color,mat,rgb)
  }
  bowl([[-.15,.031,[.37,.31,.24]],[-.123,.1,[.61,.55,.46]],[-.079,.15,[1,.92,.78]],
   [-.037,.178,[.84,.74,.57]],[-.012,.186,[1,.9,.74]]],'brass',brass,true)
  bowl([[-.041,.179,[.56,.47,.41]],[-.034,.193,[1,.93,.85]],[-.021,.194,[.63,.52,.43]],
   [-.017,.191,[.38,.28,.17]],[-.006,.202,[1,1,.96]],[.005,.202,[1,.95,.84]],[.006,.17,[.81,.69,.45]]],'brass',gilt)
  bowl([[.003,.171,[.29,.128,.039]],[.014,.143,[.55,.308,.108]],[.021,.093,[.766,.513,.242]],
   [.026,.009,[.899,.693,.354]]],'light',0xffffff)
  ball(x,y+.011,z,.012,.013,.012,brass,'brass',6)
 }
 function hearth(){
  const f=Left,{box,panel,rod,picture,poly}=f,k=3.186
  // Stone hearth, charcoal basket and ogee timber surround stepped into the
  // measured 290 mm chimney projection.
  box(k,.032,.553,1.519,.058,.643,0xb59979,'stone')
  box(k,.556,.359,1.214,1.053,.082,0x46342a,'stone')
  box(k,.53,.411,.827,.937,.042,0x281e1b,'stone')
  box(k,.55,.434,.568,.715,.028,0x71543c,'stone')
  for(const s of sides){
   box(k+s*.479,.529,.482,.172,1.023,.19,marble,'stone')
   box(k+s*.631,.638,.48,.133,1.239,.237,oak)
   box(k+s*.611,.551,.606,.031,1.051,.035,lightOak)
   box(k+s*.645,.149,.618,.141,.228,.047,wax)
   box(k+s*.63,1.301,.469,.194,.186,.324,wax)
   box(k+s*.634,1.33,.622,.164,.079,.054,lightOak)
   box(k+s*.635,1.374,.654,.177,.028,.027,mahogany)
  }
  box(k,1.029,.479,1.139,.144,.194,marble,'stone')
  box(k,1.217,.476,1.134,.216,.214,oak)
  panel(k,1.223,.585,.895,.169,.027,.013,lightOak)
  box(k,1.36,.481,1.571,.071,.391,wax,'oak')
  box(k,1.413,.489,1.695,.048,.44,lightOak,'oak')
  box(k,1.447,.491,1.708,.029,.452,oak,'oak')
  box(k,.099,.606,.607,.087,.246,0x231b17,'darkmetal')
  for(const s of sides)f.post(k+s*.307,.702,.093,.375,.018,bronze,'brass')
  repeat(4,i=>rod([k-.312,.152+i*.057,.701],[k+.312,.152+i*.057,.701],.012,0x46372c,'darkmetal'))
  repeat(9,i=>f.ball(k-.231+i*.057,.25+.037*sin(i),.585,.061,.051,.086,0x302927,'darkmetal',5))
  // Pediment and heraldic carving between the two display plates.
  box(k,1.949,.371,.692,1.017,.116,wax)
  panel(k,1.954,.434,.655,.94,.039,.021,lightOak)
  poly([[k-.416,2.431,.467],[k+.416,2.431,.467],[k,2.611,.467]],wax,'wood')
  for(const s of sides){
   rod([k+s*.435,2.444,.47],[k,2.624,.47],.026,lightOak,'oak')
   box(k+s*.321,1.937,.445,.042,.972,.051,lightOak)
   f.ball(k+s*.185,1.961,.48,.057,.253,.048,0x58301d)
   f.rod([k+s*.488,1.602,.487],[k+s*.488,1.602,.529],.133,ecru,'ceramic',24,.139)
   cameo(f,k+s*.488,1.602,.531,.121,.12,'plate',[.037,.056,.931,.925])
   f.rod([k+s*.624,2.635,.354],[k+s*.624,2.635,.383],.153,bronze,'brass',20)
   picture(k+s*.624,2.635,.39,.279,.281,'porcelain',0xd0a477)
  }
  // A shallow carved field follows the overmantel rather than floating in
  // front of the case. The observed relief is about 30 mm deep at its crown.
  box(k,1.943,.449,.484,.67,.057,wax)
  panel(k,1.943,.48,.493,.674,.031,.023,lightOak)
  paint(f,k,1.942,.484,.443,.625,'arms','wood',0xffedcb)
  for(const s of sides){
   rod([k+s*.257,1.68,.48],[k+s*.257,2.192,.48],.017,lightOak)
   f.ball(k+s*.256,2.217,.481,.031,.049,.028,oak)
  }
  box(k,2.441,.437,.788,.059,.094,lightOak,'oak')
  clock(f,k,1.54,.568,.143)
  for(const x of sconces)wallLamp(f,x)
 }

 function display(){
  // The measured black velvet is recessed about 100 mm into the wall. The
  // front rail projects only 120 mm, leaving both flanking doorways clear.
  const f=axes(W+.333,0,-π/2),{box,panel,rod,post,ball}=f,x=1.906
  box(x,1.205,.11,1.083,2.41,.177,wax)
  box(x,1.309,.202,.939,1.943,.036,0x172242,'fabric')
  for(const s of sides){
   box(x+s*.508,1.223,.286,.072,2.437,.344,oak)
   box(x+s*.482,1.219,.449,.026,2.405,.043,lightOak)
   box(x+s*.526,1.224,.451,.016,2.418,.033,wax)
  }
  for(const [y,h] of [[.169,.299],[1.053,.128],[2.312,.108]]){
   box(x,y,.311,.996,h,.299,oak,'oak')
   box(x,y+h*.449,.452,1.015,.024,.034,lightOak,'oak')
   box(x,y-h*.351,.46,.978,.035,.042,wax,'oak')
  }
  box(x,2.402,.301,1.174,.051,.385,lightOak,'oak')
  box(x,2.449,.349,1.087,.082,.108,oak)
  box(x,2.49,.354,1.096,.017,.119,lightOak)
  paint(f,x,.661,.224,.885,.643,'linen','fabric',0x252944)
  paint(f,x,1.695,.224,.89,1.127,'linen','fabric',0x272449)
  panel(x,.669,.456,.945,.709,.016,.009,bronze)
  panel(x,1.693,.456,.948,1.152,.016,.009,bronze)
  // Six mounted medallions and the row of shields inside the glazed trophy case.
  repeat(6,i=>{
   const u=x+(i%3-1)*.247,y=2.071-Math.floor(i/3)*.242
   const px=[.244,.507,.775,.245,.498,.781][i],py=i<3?.154:.365
   rod([u,y,.221],[u,y,.254],.085,brass,'brass',20)
   cameo(f,u,y,.256,.078,.082,'medals',[px-.095,py-.076,.19,.155])
   box(u,y+.086,.249,.064,.036,.018,bronze,'brass')
   for(const s of sides)ball(u+s*.019,y+.113,.249,.009,.015,.011,gilt,'brass',5)
  })
  repeat(3,i=>{
   const u=x+(i-1)*.275
   const pts=[[-.111,.127],[-.096,-.023],[-.069,-.069],[0,-.129],[.069,-.069],[.096,-.023],[.111,.127]]
   f.poly(pts.map(([a,h])=>[u+1.051*a,1.539+1.049*h,.238]),gilt,'brass')
   const mid=[.205,.514,.815][i]
   surface(pts.flatMap(([a,h])=>f.p(u+a,1.539+h,.245)),
    [0,1,2,0,2,3,0,3,4,0,4,5,0,5,6],0xffffff,'fabric',null,'medals',
    pts.flatMap(([a,h])=>[mid+a*1.069,.605-h*.879]))
   box(u,1.333-.068*(i%2),.23,.16,.052,.019,marble)
  })
  for(const s of sides){
   box(x+s*.006,1.683,.469,.006,1.152,.014,bronze,'brass')
   ball(x+s*.039,1.302,.478,.012,.017,.011,brass,'brass')
  }
  ball(x-.285,.522,.323,.15,.15,.038,0xc5b7a6,'silver',16)
  rod([x-.285,.522,.361],[x-.285,.522,.369],.108,0xe4ccb0,'silver',24)
  taper(f,x+.106,.316,.324,[[0,.091],[.041,.073],[.06,.028],[.15,.023],[.193,.092],[.323,.125],[.345,.129]],0xdeceb0,'silver',16)
  for(const s of sides)rod([x+.106+s*.099,.597,.325],[x+.106+s*.154,.678,.325],.011,gilt,'brass',6)
  box(x+.285,.342,.341,.158,.048,.119,bronze)
  for(const s of sides)rod([x+.27,.358,.34],[x+.31+s*.068,.521,.34],.021,brass,'brass',6,.006)
  taper(f,x,2.47,.447,[[0,.081],[.149,.114],[.25,.102]],0xac6a37)
  repeat(5,i=>post(x,.447,2.493+i*.045,2.504+i*.045,.11,burnish))
  repeat(9,i=>rod([x+sin(i)*.053,2.672,.448],[x+sin(i*4)*.188,2.983+.058*cos(i),.451+cos(i)*.06],.014,lightOak,'wood',6,.024))
 }
 function credenza(){
  const f=Right,{box,panel,ball,rod,picture,imageFrame}=f,k=4.414
  for(const s of sides)for(const v of [.122,.412])taper(f,k+s*.664,.011,v,[[0,.023],[.14,.031],[.215,.04],[.291,.051]],lightOak,'wood',7)
  box(k,.597,.26,1.474,.664,.429,oak)
  box(k,.949,.266,1.535,.042,.491,lightOak,'oak')
  veneer(f,k,.972,.266,1.509,.477,lightOak)
  box(k,.907,.261,1.509,.02,.47,shadow,'oak')
  box(k,.292,.263,1.512,.042,.462,lightOak,'oak')
  for(const s of sides){
   box(k+s*.519,.604,.484,.36,.587,.027,0x98603d)
   panel(k+s*.519,.6,.496,.316,.531,.017,.008,lightOak)
   ball(k+s*.396,.579,.51,.015,.031,.015,brass,'brass')
   picture(k+s*.554,.703,.513,.119,.112,'badge',0x9b7258)
  }
  repeat(3,i=>{
   const y=.403+.199*i
   box(k,y,.477,.653,.184,.048,i===1?lightOak:0x995f37,'oak')
   panel(k,y,.501,.632,.161,.013,.012,oak)
   for(const s of sides)ball(k+s*.17,y,.531,.016,.031,.017,brass,'brass')
  })
  certificate(f,3.953,1.528,.398,.342,true)
  certificate(f,5.408,1.528,.4,.342,true)
  picture(4.644,2.035,.102,.265,.265,'porcelain')
  paint(f,4.644,1.637,.115,.166,.19,'mace')
  for(const s of sides){
   rod([4.636-s*.446,1.225,.095],[4.636+s*.461,1.794,.095],.009,deep)
   rod([4.636+s*.461,1.794,.095],[4.636+s*.557,1.853,.095],.026,bronze)
  }
  daisies(f,k-.084,.97,.269)
  taper(f,k-.557,.973,.223,[[0,.07],[.019,.079],[.042,.037],[.063,.079],[.121,.105],[.176,.076]],0xd7c3b5,'crystal',14)
  f.post(k-.557,.223,1.146,1.153,.077,gilt,'brass',14)
  box(k+.416,.988,.314,.267,.037,.163,marble,'fabric',.083)
  box(5.612,.486,.32,.58,.901,.469,wax)
  box(5.612,.922,.32,.638,.061,.509,lightOak,'oak')
  veneer(f,5.612,.955,.32,.622,.484,oak)
  panel(5.612,.517,.559,.502,.736,.027,.017,lightOak)
  standard(f,5.555,.951,.321,.59,0xb1202a)
  imageFrame(5.657,1.061,.495,.25,.222,ecru,brass,'print')
  imageFrame(5.417,1.079,.482,.163,.259,ecru,brass,'magnolia')
 }
 function longcase(){
  const f=Front,x=2.615,{box,panel,post,rod,ball}=f
  box(x,1.083,.221,.448,2.069,.337,mahogany)
  box(x,.283,.228,.513,.529,.431,wax)
  panel(x,.277,.445,.454,.426,.036,.02,lightOak)
  box(x,.956,.393,.366,.811,.021,deep)
  panel(x,.961,.414,.384,.847,.029,.022,lightOak)
  post(x,.417,.787,1.338,.007,brass,'brass')
  ball(x,.785,.423,.076,.078,.023,brass,'brass',10)
  for(const [y,w] of [[.061,.554],[.54,.509],[1.38,.536],[1.457,.563],[2.044,.57],[2.112,.546]]){
   box(x,y,.224,w,.046,.461,lightOak,'oak')
   box(x,y-.024,.224,w+.011,.018,.466,shadow,'oak')
  }
  box(x,1.754,.288,.505,.526,.291,wax)
  for(const s of sides){
   post(x+s*.224,.438,1.466,2.045,.024,lightOak)
   post(x+s*.224,.438,1.476,1.531,.036,bronze,'brass')
   rod([x+s*.25,2.122,.418],[x,2.235,.418],.025,oak)
  }
  clock(f,x,1.737,.437,.351)
  ball(x,2.131,.222,.193,.124,.145,wax)
  ball(x,2.296,.222,.037,.065,.037,brass,'brass')
 }
 // Retain the clear gold filigree at the carpet edge. Within the woven
 // cartouche, reinstate the actual 1605 seal with its tree, fish and crown.
 function centreSeal(){
  const pts=[],ids=[],uv=[]
  const borders=[
   [.028,.52,.59],[.081,.374,.72],[.132,.3,.803],[.204,.204,.873],
   [.31,.108,.941],[.42,.067,.954],[.54,.055,.93],[.65,.082,.883],
   [.751,.122,.811],[.84,.205,.714],[.904,.318,.604],[.949,.439,.503]]
  borders.forEach(([v,l,r],i)=>{
   for(const a of [l,r]){
    const u=2.224+1.146*(a-.5)
    pts.push(...Front.p(u,.012,L-2.956+1.964*(v-.5)))
    uv.push(a,v)
   }
   if(i){const j=2*i;ids.push(j-2,j,j-1,j-1,j,j+1)}
  })
  surface(pts,ids,0xffffff,'carpet',null,'woven',uv)
 }
 function refreshmentTable(){
  const f=Left,x=4.926,pts=[],ids=[],uv=[],rgb=[]
  // A plain black cloth over the side table. The hem turns back at each
  // corner, with deeper flutes where the cloth pools near the skirting.
  f.box(x,.353,.349,1.194,.668,.603,0x292328,'fabric')
  rounded(f,x,.358,1.248,.666,[[.659,0,.052],[.716,0,.057],[.735,.014,.06]],0x392f32,'fabric')
  const n=56,m=6
  repeat(m+1,j=>repeat(n+1,i=>{
   const t=i/n,s=t-.5,v=j/m,edge=Math.abs(s)*2
   const pleat=sin(π*22*t+.53*sin(t*8)+.42*v)+.23*sin(π*36*t+.71*v)
   const a=pleat*(.009+.037*(1-v)**2)*(.66+edge**3)
   const h=(.018+.015*cos(t*44))*(1-v)+.704*v
   pts.push(...f.p(x+1.25*s,h,.688+.012*(1-v)+a-.054*edge**26))
   uv.push(t,1-v)
   const gain=.97+.38*pleat+.34*v
   rgb.push(gain,gain,gain*1.02)
   const q=j*(n+1)+i
   if(i&&j)ids.push(q-n-2,q-n-1,q,q-n-2,q,q-1)
  }))
  surface(pts,ids,0x32292b,'fabric',rgb,'linen',uv)
  // The service urn and bound folders sit on the measured table surface.
  taper(f,4.691,.736,.253,[[0,.118],[.022,.121],[.041,.093],[.222,.101],[.239,.117],[.263,.067]],0x39312f,'darkmetal',14)
  f.post(4.691,.253,.973,.989,.119,bronze,'brass',16)
  f.ball(4.691,1.012,.253,.034,.022,.033,0x282326,'darkmetal')
  for(const s of sides){
   const a=4.691+s*.11
   f.rod([a,.903,.253],[a+s*.033,.903,.253],.01,bronze,'brass')
   f.rod([a+s*.033,.903,.253],[a+s*.033,.856,.253],.011,mahogany)
  }
  f.rod([4.691,.834,.336],[4.691,.834,.409],.013,bronze,'brass')
  f.post(4.691,.408,.808,.861,.014,brass,'brass')
  for(const s of sides){
   f.box(5.244,.762+s*.023,.49,.263,.011,.178,0x695643,'fabric',.048)
  }
  f.box(5.244,.762,.49,.255,.038,.17,marble,'fabric',.048)
  f.box(5.255,.807,.492,.248,.025,.153,0x2f4176,'fabric',.079)
  f.box(5.255,.823,.492,.19,.008,.131,ecru,'fabric',.08)
 }
 function deacon(){
  wall(Back,0,-1,W,[[1.642,1.412,3.716,.882]])
  light(Back,1.642,true);curtainPole(Back,1.642)
  for(const q of [[3.032,1.771,.385,.47],[3.03,1.33,.451,.329,true],[3.494,1.749,.266,.388],[3.494,1.307,.264,.401],[3.957,1.505,.267,.813],[4.72,1.826,1.006,.473,true],[4.45,1.322,.372,.342]]) certificate(Back,...q)
  // The chest is set in the lower window reveal, where the section places
  // the face just 140 mm inside the nominal wall line.
  const chest=axes(0,-.294),{box}=chest
  box(1.645,.26,.263,.889,.447,.412,deep)
  box(1.645,.489,.261,.931,.061,.444,mahogany)
  box(1.645,.068,.26,.939,.054,.464,wax)
  box(1.645,.259,.476,.162,.082,.021,bronze)
  chest.panel(1.645,.268,.474,.832,.342,.019,.012,wax)
  for(const s of sides){
   box(1.645+s*.368,.412,.482,.045,.041,.024,bronze)
   chest.ball(1.645+s*.368,.413,.504,.011,.01,.009,brass,'brass')
  }
  box(1.645,.759,.231,.45,.474,.244,lightOak)
  box(1.645,1.015,.231,.505,.039,.275,burnish)
  paint(chest,1.645,.777,.359,.255,.259,'scutcheon','wood')
  wall(Left,-1,0,L,[[1.445,1.229,2.435],[3.1,1.9,-1],[5.015,1.183,2.435]],true)
  door(Left,1.445,1.229);door(Left,5.015,1.183)
  hearth()
  refreshmentTable()
  standard(Left,.526,0,.277,1.744)
  certificate(Left,.512,1.705,.444,.357)
  wall(Right,1,0,L,[[.723,1.209,2.431],[1.906,1.068,2.433],[3.039,1.123,2.431]])
  door(Right,.723,1.209);door(Right,3.039,1.123)
  display();credenza()
  exitPlaque(.723)
  wall(Front,0,1,W,[[1.441,1.419,3.716,.962],[3.731,1.419,3.716,.962]])
  for(const x of [1.441,3.731]){
   light(Front,x);curtainPole(Front,x)
   radiator(Front,x,1.461,.28,.834)
   standard(Front,x,.861,.148,.47)
  }
  longcase()
  b.wall(0,0)
  b.image([d.x,Y+.008,d.z],W,L,'conveners-insignia.webp',π,0xffffff,-π/2)
  centreSeal()
  repeat(4,i=>crestChair(axes(2.681+i*.492,.521-.022*i,-.021),true))
  repeat(3,i=>crestChair(axes(.394,5.117-i*.526,π/2-.024)))
  desk()
  for(const [x,z,a] of [[1.508,3.975,1.598],[3.619,4.138,-1.455],[2.69,3.375,-.106],[2.421,4.699,3.014]])crestChair(axes(x,z,a))
 }

 // Seats have a striped fabric that follows the continuous sweep from one
 // arm through the flared tub back to the other arm. Piping follows that seam.
 function striped(f,lounge=false){
  const {rod,box,ball,picture}=f
  const color=[0x8b634e,0x8b634e,0xe2c9a4,0x4b392f,0x84745c,0x9a8e76,0xd5c2a5,0x673f30,0x735746,0xbba688,0xb3a388,0xefe2bc]
  const curvature=lounge?10:6
  const width=lounge?1.314:.683,half=width/2
  for(const s of sides)for(const t of sides){
   const u=s*(half-.077)
   rod([u*1.065,.006,t*.275],[u,.349,t*.226],.018,mahogany,'wood',7,.03)
   rod([u,.277,t*.226],[u,.317,t*.226],.034,oak,'wood',7)
  }
  const lip=[]
  const n=lounge?54:32
  repeat(n,i=>{
   const pts=[],ids=[]
   for(const k of [i,i+1]){
    const u=(k/n-.5)*(width-.035)
    const bottom=.287-.01*Math.pow(u/half,4),cushion=.459-.017*Math.pow(u/half,4)
    const r=Math.abs(u/(half-.0175)),rear=-.306+.517*r**curvature
    pts.push(...f.p(.982*u,.295,.279),...f.p(u,.311,.297),...f.p(u,.411,.304),...f.p(u,cushion-.008,bottom-.005),...f.p(u,cushion,bottom-.048),...f.p(u,cushion,rear+.014),...f.p(u*.986,.302,rear),...f.p(0,.295,0))
    if(k===i)lip.push(f.p(u,.416,.304))
   }
   repeat(6,j=>ids.push(j,j+8,j+1,j+8,j+9,j+1))
   ids.push(6,14,7)
   const uv=[],rgb=[]
   for(const k of [i,i+1])for(const [v,r] of [[.994,.77],[.939,1.31],[.864,1.5],[.778,1.78],[.698,1.59],[.104,1.21],[.05,1],[.004,.84]]){
    uv.push(k/n,v);rgb.push(r,r*.96,r*.942)
   }
   surface(pts,ids,color[i%12],'fabric',rgb,'linen',uv)
  })
  b.path(lip,.006,0xc9ae8b,'fabric',4)
  const pieces=lounge?82:62
  const seam=[]
  function edge(t,off){
   const a=π*(t-.5),q=sin(a),v=cos(a)
   const d=Math.abs(q),x=(half-.026)*q
   const y=lounge?.707+.12*v+.026*cos(6*a):.574+.336*(1-d**3)
   const z=-.341+Math.pow(d,curvature)*.629
   return [x+q*(.029+off),y,z-.052*v-off*v]
  }
  repeat(pieces,i=>{
   const pts=[],ids=[]
   for(const t of [i/pieces,(i+1)/pieces]){
    const [u,h,z]=edge(t,0),[x,y,v]=edge(t,-.074),[k,j,w]=edge(t,-.037)
    pts.push(...f.p(u*.952,.295,z*.919),...f.p(u,h-.025,z),...f.p(k,j,w),...f.p(x,y-.025,v),...f.p(x*.951,.383,v*.802))
   }
   repeat(4,j=>ids.push(j,j+1,j+5,j+5,j+1,j+6))
   const uv=[],rgb=[]
   for(const k of [i,i+1])for(const [v,r] of [[.996,.96],[.49,1.36],[.46,1.82],[.43,1.38],[.004,.75]]){
    uv.push(k/pieces,v)
    const q=r*(1+.095*sin(k*.71))
    rgb.push(q,q*.976,q*.957)
   }
   surface(pts,ids,color[(i+3)%12],'fabric',rgb,'linen',uv)
   seam.push(f.p(...edge(i/pieces,-.036)))
  })
  seam.push(f.p(...edge(1,-.036)))
  for(const t of [0,1]){
   const [x,y,z]=edge(t,0),[i,j,k]=edge(t,-.074)
   f.poly([[x*.952,.3,z*.919],[x,y-.024,z],edge(t,-.037),[i,j-.025,k],[i*.951,.382,k*.802]],0xba926a,'fabric')
   rod([x*.952,.318,z*.919],[x,y-.024,z],.009,0xe6c396,'fabric')
  }
  b.path(seam,.009,0xe3c099,'fabric',5)
  if(lounge){
   for(const s of sides){
    ball(s*.459,.581,-.064,.138,.153,.151,0x93afae,'fabric',10)
    ball(s*.414,.611,-.072,.114,.164,.125,0xc1cec3,'fabric',9)
   }
  }
  const cushion=lounge?.294:.322
  box(.009,.58,-.176,cushion-.044,.218,.091,0x563229,'fabric')
  pad(f,.009,.58,-.147,cushion,.272,.079,lounge?0x563229:0x674235,'linen',.038)
  picture(.009,.58,-.057,.171,.164,'badge',0xfedfc0)
 }
 function salonChair(f){
  const {rod,box,picture,ball}=f
  rounded(f,0,.009,.492,.478,[[.388,.018,.046],[.405,0,.047],[.455,.001,.055],[.487,.024,.048]],0xd7ba93,'fabric')
  for(const s of sides){
   rod([s*.219,.006,.207],[s*.213,.415,.187],.013,mahogany,'wood',7,.025)
   rod([s*.194,.007,-.232],[s*.198,.415,-.199],.014,mahogany,'wood',7,.026)
   rod([s*.198,.415,-.199],[s*.182,.823,-.221],.025,wax,'wood',7,.023)
   rod([s*.215,.421,.153],[s*.217,.656,.164],.016,oak)
   rod([s*.22,.654,.191],[s*.198,.719,-.207],.022,mahogany)
   box(s*.212,.376,0,.031,.049,.425,wax)
   rod([s*.161,.771,-.213],[s*.062,.597,-.185],.021,oak)
   ball(s*.217,.655,.193,.022,.023,.024,oak)
  }
  box(0,.383,.191,.437,.053,.034,wax)
  const rail=[]
  repeat(11,i=>rail.push(f.p(-.195+i*.039,.817+.066*sin(π*i/10),-.213)))
  b.path(rail,.026,mahogany,'wood')
  box(0,.594,-.112,.238,.183,.1,0x5e3a30,'fabric')
  pad(f,0,.594,-.083,.272,.232,.069,0x5b392d,'linen',.026)
  picture(0,.595,-.008,.141,.139,'badge')
 }
 function mirror(f,u,y,z,w,h){
  const {box,panel}=f
  box(u,y,z,w,h,.057,mahogany)
  // Desaturated opposite elevation, flipped across the silvered glass.
  // The reflected room shares the current light. Only windows emit sky light.
  box(u,y,z+.034,w-.072,h-.08,.021,0x766555,'wood')
  paint(f,u,y,z+.046,w-.106,h-.112,f===Back?'mirrorstand':'mirrorwall','ceramic',0xd9e4e4)
  d.lookingPanes.push({centre:f.p(u,y,z+.046),normal:f===Back?[0,1]:[-1,0],
    w:w-.106,h:h-.112,wall:f===Back?[0,0]:[1,0]})
  panel(u,y,z+.046,w-.027,h-.032,.035,.024,brass,'brass')
  panel(u,y,z+.049,w-.097,h-.103,.009,.006,gilt,'brass')
  panel(u,y,z+.052,w-.113,h-.119,.012,.005,0xbec9be,'silver')
  if(f===Back){
   // The mirror's walnut reverse remains on view from the door.
   panel(u,y,z-.035,w-.023,h-.031,.036,-.014,lightOak)
   for(const s of sides){
    box(u+s*.193,y,z-.041,.023,h-.14,.025,wax)
    box(u,y+s*.445,z-.052,w-.106,.024,.019,oak)
   }
  }
 }
 function cheval(){
  const {rod,box,ball}=Back,x=2.488
  mirror(Back,x,.865,.48,.566,1.213)
  for(const s of sides){
   const k=x+s*.329
   box(k,.071,.479,.033,.034,.626,wax)
   box(k,.592,.482,.037,1.021,.038,oak)
   rod([k,.084,.321],[k,.363,.476],.015,wax)
   rod([k,.084,.643],[k,.363,.476],.015,wax)
   rod([k,.986,.48],[k-s*.075,.986,.48],.011,brass,'brass')
   ball(k,.984,.481,.028,.029,.045,bronze,'brass')
   ball(k,1.116,.481,.025,.049,.025,lightOak)
   for(const t of sides)ball(k,.038,.481+t*.274,.031,.033,.035,bronze,'brass')
  }
  box(x,.145,.48,.654,.042,.031,wax)
 }
 function exitPlaque(u) {
  const {box,stripe,ball}=Right
  const y=2.614
  box(u,y,.074,.355,.172,.094,0x777e6d)
  box(u,y,.127,.334,.152,.021,0x396853)
  const mark=(a,b,c,d)=>stripe(u+a,y+b,u+c,y+d,.141,.012,ecru,'fabric')
  mark(-.109,-.052,-.109,.052)
  mark(-.119,.051,-.037,.051)
  mark(-.049,.051,-.049,-.049)
  ball(u-.078,y+.023,.143,.013,.012,.006,ecru)
  mark(-.078,.012,-.072,-.016)
  mark(-.072,-.015,-.095,-.046)
  mark(-.072,-.015,-.053,-.042)
  mark(-.093,-.006,-.061,.008)
  mark(.065,.047,.065,-.049)
  mark(.02,-.005,.065,-.052)
  mark(.109,-.005,.065,-.052)
 }
 function timepiece(){
  const {box,panel,ball,post}=Back,x=.375
  box(x,1.792,.097,.192,.487,.147,wax)
  panel(x,1.787,.174,.178,.461,.018,.012,lightOak)
  box(x,1.712,.175,.135,.219,.017,0x4a4137,'ceramic')
  clock(Back,x,1.919,.19,.132)
  post(x,.194,1.633,1.831,.006,brass,'brass')
  ball(x,1.637,.191,.034,.035,.014,brass,'brass',9)
  for(const t of sides)box(x,1.799+t*.258,.118,.248,.032,.171,mahogany)
  ball(x,2.09,.12,.071,.036,.056,wax)
  // Pierced turquoise ceramic on a turned tripod.
  const k=.217,z=.291
  taper(Back,k,.043,z,[[0,.022],[.105,.037],[.157,.017],[.22,.044],[.277,.029],[.725,.015],[.801,.038],[.896,.029],[.935,.134],[.96,.146]],mahogany,'wood',9)
  repeat(3,i=>Back.rod([k,.194,z],[k+sin(π*2*i/3)*.151,.013,z+cos(π*2*i/3)*.151],.017,wax))
  taper(Back,k,1.006,z,[[0,.064],[.043,.066],[.335,.068],[.398,.044],[.439,.035],[.457,.042]],0x277976,'ceramic')
  repeat(4,i=>{
   post(k,z,1.041+i*.082,1.055+i*.082,.069,0x78adaa,'ceramic',9)
   repeat(6,j=>{
    const a=j*π/3+i*.33
    ball(k+.064*sin(a),1.087+.082*i,z+.064*cos(a),.012,.024,.012,0x164f4d,'ceramic',5)
   })
  })
 }
 function vanity(){
  const {box,panel,post,rod,ball}=Right,u=1.831
  mirror(Right,1.483,1.767,.093,1.111,.837)
  for(const s of sides)for(const t of sides){
   const x=u+s*.396,z=.285+t*.164
   taper(Right,x,.009,z,[[0,.017],[.081,.026],[.117,.016],[.537,.018],[.593,.032],[.721,.033]],mahogany,'wood',8)
   post(x,z,.581,.61,.032,brass,'brass',8)
  }
  box(u,.665,.281,.871,.135,.414,wax,'oak')
  box(u,.744,.289,.955,.039,.459,mahogany,'oak')
  box(u,.762,.289,.973,.019,.482,lightOak,'oak')
  veneer(Right,u,.774,.289,.958,.459,0x9c5134)
  for(const s of sides){
   const v=u+s*.21
   panel(v,.661,.491,.39,.112,.015,.014,lightOak)
   ball(v,.663,.518,.018,.018,.013,brass,'brass')
  }
  box(u,.191,.272,.84,.041,.346,mahogany,'oak')
  box(u,.227,.271,.796,.031,.312,oak,'oak')
  veneer(Right,u,.244,.271,.781,.309,oak)
  standard(Right,1.449,.775,.21,.747)
  daisies(Right,1.887,.778,.265,1.43)
  for(const s of [0,1,2]){
   const x=2.092+s*.053
   post(x,.402,.777,.856,.023,[0x809d97,0xa88175,0x866433][s],'ceramic')
   post(x,.402,.856,.883,.014,gilt,'brass')
  }
  // Slender uplighter standing between the seat and dressing table.
  const l=2.476
  taper(Right,l,0,.319,[[0,.115],[.041,.117],[.083,.024],[1.568,.012],[1.677,.031],[1.794,.142]],brass,'brass',10)
  post(l,.319,1.79,1.805,.149,gilt,'brass',18)
  post(l,.319,1.805,1.817,.126,0xc99458,'light',18,.107)
  ball(l,1.815,.319,.093,.014,.093,0xeab16d,'light',12)
  rod([l,1.39,.317],[l+.107,1.522,.427],.012,bronze,'brass')
  ball(l+.113,1.512,.428,.042,.056,.049,brass,'brass')
 }
 function ladyRoom(){
  wall(Back,0,-1,W,[[1.319,1.147,2.944]])
  door(Back,1.319,1.147,true)
  timepiece()
  Back.imageFrame(3.003,1.837,.052,.776,.618,0xe9d7b6,brass)
  paint(Back,3.003,1.837,.091,.537,.37,'street')
  Back.panel(3.003,1.837,.094,.575,.411,.013,.007,0xad8760)
  wall(Left,-1,0,L,[[3.118,1.146,2.447]])
  door(Left,3.118,1.146,false,false,true)
  Left.imageFrame(1.281,1.787,.058,1.114,.897,0x3d332d,brass)
  Left.panel(1.281,1.787,.097,.915,.685,.021,.007,0xbda284)
  paint(Left,1.281,1.787,.101,.862,.632,'magnolia','plaster',0xffffff,[.029,.041,.93,.9])
  radiator(Left,.919,1.495,.284,.891)
  standard(Left,.97,.913,.214,.716)
  for(const u of [.58,1.22,1.389]){
   Left.post(u,.207,.915,.976,.035,u===.58?0x267571:0xb2c2b2,'ceramic')
   Left.post(u,.207,.97,1.001,.019,brass,'brass')
  }
  wall(Right,1,0,L,[[3.714,1.425,2.451]])
  door(Right,3.714,1.425,false,true)
  vanity()
  exitPlaque(3.726)
  wall(Front,0,1,W,[[1.655,1.471,3.717,.965]])
  light(Front,1.655)
  curtainPole(Front,1.655)
  b.wall(0,0)
  cheval()
  striped(axes(.603,2.566,1.307))
  striped(axes(.819,3.956,2.566))
  striped(axes(2.304,4.159,π),true)
  salonChair(axes(3.482,.503,-.844))
  salonChair(axes(3.565,2.802,-1.526))
 }
 if(lady) ladyRoom()
 else deacon()
}
