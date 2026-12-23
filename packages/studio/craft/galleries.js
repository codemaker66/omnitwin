// Trades Hall, second floor. Each elevation is drawn from inside, left to right,
// in the rectified June survey's own U coordinates. Positive depth faces the room.
// Rectified June material fields supply the carpet, woodwork and plaster.
// Seven prints, the grilles and signs come from the privacy-cleared atlas.
function galleryLayout(id) {
  const north=id==='north'
  const w=north?4.052:4.062, l=north?11.19:11.03
  const rear=north?5.298:5.343, street=rear-l
  const outer=north?-10.638:10.643, inner=north?-6.586:6.581
  const facing=north?-1:1
  // Left, right, sill, head, recess, left and right jamb setbacks.
  const sides=north?[[1.015,2.835,.785,2.26,.72,.071,.078],[7.91,9.78,.785,2.26,.705,.073,.094]]:
    [[1.3,3.16,.945,2.25,.68,.071,.079],[8.235,10.1,.755,2.25,.67,.102,.061]]
  const endBay=north?[.248,2.928,.345,1.505,.575,0,0]:[1.129,3.779,.315,1.495,.665,0,0]
  return {north,w,l,rear,street,outer,inner,facing,sides,endBay}
}

// Each of the two side sashes and the street three-light has its own
// roller. The June South Gallery scan shows the end blind part-way down.
// Retain its dark cloth and straight aluminium bottom rail. A narrow hem
// remains visible at full lift, so every intermediate mesh is nondegenerate.
export function dress(T,b,d,index,openness) {
  const {north,rear,street,outer,inner,facing,sides,endBay}=galleryLayout(d.id)
  const end=index===2
  const [left,right,sill,head,depth,a,c]=end?endBay:sides[index]
  const span=right-left-a-c, mid=(left+right+a-c)/2
  const top=head-(end?.057:.125), width=span-.029
  const foot=sill+.022+Math.min(1,Math.max(0,openness))*(top-sill-.063)
  const z0=(north?rear:street)+mid*facing, x0=Math.min(outer,inner)+mid
  const p=(u,y,k=0)=>end?
    [x0+u,d.floor+y,street-depth+.156+k]:
    [outer+facing*(depth-.156-k),d.floor+y,z0+facing*u]
  b.wall(end?0:facing,end?-1:0)
  // Face the room, with a millimetric bow from the weighted bar. Vertex
  // counts, normals and indices correspond across raised and lowered states.
  const cloth=new T.PlaneGeometry(width,top-foot,16,6)
  const {uv,position}=cloth.attributes, tint=[]
  for(let i=0;i<uv.count;i++) {
    const u=uv.getX(i),v=uv.getY(i)
    const ripple=Math.sin(Math.PI*u)*Math.sin(Math.PI*v)
    const glow=.84+.15*Math.sin(Math.PI*v)+.06*Math.sin((u+.07)*8)+.03*Math.cos(31*u)
    tint.push(glow,glow,glow)
    position.setXYZ(i,...p((u-.5)*width,foot+v*(top-foot),.0018*ripple))
  }
  cloth.setAttribute('color',new T.Float32BufferAttribute(tint,3))
  cloth.computeVertexNormals()
  b.geo(cloth,0x37383b,'fabric')
  const yaw=end?0:-facing*Math.PI/2
  b.box(p(0,foot+.009,.0006),[width,.019,.004],0x252428,'fabric',yaw)
  b.box(p(0,foot,.004),[width+.012,.027,.019],0xb7ac9c,'darkmetal',yaw)
  b.box(p(0,foot+.006,.014),[width+.007,.004,.002],0xe6dfd6,'silver',yaw)
  for(const sign of [-1,1])b.box(p(sign*(width*.5+.007),foot,.004),[.008,.028,.021],0x413933,'darkmetal',yaw)
}

export function build(T,b,d) {
  const {north,w,l,rear,street,outer,inner,facing,sides,endBay}=galleryLayout(d.id)
  const f=d.floor, H=d.ceiling-f, pi=Math.PI
  const wall=north?0xdac1ad:0xe3cbb4, rail=north?0xe3cbb6:0xead6bf
  const ivory=0xfff0d7, chalk=0xf6e1c8, shadow=0x937863, deep=0x544133
  const enamel=0x342e2a, black=0x191617, bevel=0x514339, gilt=0xc69b53, brass=0xe2b967
  let seed=north?361:294
  function rand() {seed=(Math.imul(seed,1664525)+1013904223)>>>0; return seed/4294967296}
  function frame(x,z,dx,dz) {
    const yaw=Math.atan2(-dz,dx)
    const p=(u,y,k)=>[x+u*dx-k*dz,f+y,z+u*dz+k*dx]
    function box(u,y,k,a,h,t,c,m='plaster'){ b.box(p(u,y,k),[a,h,t],c,m,yaw) }
    function block(a,end,lo,hi,back,front,c,m){
      if(end-a>1e-5&&hi-lo>1e-5) box((a+end)/2,(hi+lo)/2,(front+back)/2,end-a,hi-lo,front-back,c,m)
    }
    function rod(from,to,r,c,m='brass',n=8,r2=r){b.rod(p(...from),p(...to),r,c,m,n,r2)}
    function batch(){b.wall(dz,-dx)}
    function sub(u0,k0,u1,k1) {
      const [x0,,z0]=p(u0,0,k0), [x1,,z1]=p(u1,0,k1), L=Math.hypot(x1-x0,z1-z0)
      return [frame(x0,z0,(x1-x0)/L,(z1-z0)/L),L]
    }
    function prism(path,depth,start,c,m='plaster') {
      const shape=new T.Shape(path.map(q=>new T.Vector2(...q)))
      const geo=new T.ExtrudeGeometry(shape,{depth,bevelEnabled:false})
      b.geo(geo.translate(0,0,start).rotateY(yaw).translate(x,f,z),c,m)
    }
    return {p,yaw,box,block,rod,batch,sub,prism}
  }
  function mesh(vertices,c,m,indices=null,colors=null) {
    const g=new T.BufferGeometry(), uv=[]
    for(let i=0;i<vertices.length;i+=3) uv.push(vertices[i]+vertices[i+2],vertices[i+1])
    g.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
    g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
    if(colors)g.setAttribute('color',new T.Float32BufferAttribute(colors,3))
    if(indices)g.setIndex(indices)
    g.computeVertexNormals()
    b.geo(g,c,m)
  }
  function slab(F,plan,lo,hi,color,m='plaster'){
    const shape=new T.Shape(plan.map(([u,k])=>{
      const [x,,z]=F.p(u,0,k)
      return new T.Vector2(x,-z)
    }))
    const geo=new T.ExtrudeGeometry(shape,{depth:hi-lo,bevelEnabled:false})
    b.geo(geo.rotateX(-pi/2).translate(0,f+lo,0),color,m)
  }
  function quad(out,a,q,r,s){out.push(...a,...q,...r,...a,...r,...s)}
  const outerF=frame(outer,north?rear:street,0,facing)
  const innerF=frame(inner,north?street:rear,0,-facing)
  const streetF=frame(Math.min(outer,inner),street,1,0)
  const rearF=frame(Math.max(outer,inner),rear,-1,0)
  const surface='gal8-'+d.id+'-joinery.webp'
  const lamps=north?[.571,4.062,7.039,10.418]:[.805,4.269,7.158,10.688]
  function carpet(){
    const shape=new T.Shape(d.path.map(([x,z])=>new T.Vector2(x,-z)))
    const geo=new T.ShapeGeometry(shape).rotateX(-pi/2).translate(0,f+.0028,0)
    const {position,uv}=geo.attributes
    const left=Math.min(outer,inner)
    for(let i=0;i<position.count;i++){
      const u=(rear-position.getZ(i))/l,v=(position.getX(i)-left)/w
      uv.setXY(i,(160+2432*u)/2752,1-(280+896*v)/1456)
    }
    b.add(geo,0xffffff,'carpet',null,'gal8-'+d.id+'-carpet.webp')
  }
  // Native capture pixels, measured in the face plane. Sample insets avoid
  // colour leaking from neighbouring UV islands under mip-mapping.
  function fragment(F,u0,u1,y0,y1,k,[x,y,a,h],m='plaster',gain=1,nx=1,ny=1) {
    const g=new T.PlaneGeometry(u1-u0,y1-y0,nx,ny),{uv}=g.attributes,colors=[]
    for(let i=0;i<uv.count;i++){
      const s=uv.getX(i),t=uv.getY(i)
      uv.setXY(i,(x+s*a)/3072,1-(y+(1-t)*h)/2048)
      const q=typeof gain==='function'?gain(u0+s*(u1-u0),y0+t*(y1-y0)):gain
      if(typeof q==='number')colors.push(q,q,q)
      else colors.push(...q)
    }
    g.setAttribute('color',new T.Float32BufferAttribute(colors,3))
    const p=F.p((u0+u1)/2,(y0+y1)/2,k)
    b.add(g.rotateY(F.yaw).translate(...p),0xffffff,m,null,surface)
  }
  function painted(F,a,end,lo=0,hi=H){
    const side=F===outerF?0:F===innerF?1:F===streetF?2:F===rearF?3:-1
    if(side===-1)return
    const [sx,sy,width,height]=[[8,8,2048,508],[8,532,2048,508],[8,1056,766,527],[790,1056,766,527]][side]
    const extent=side<2?l:w
    const clip=[sx+a/extent*width,sy+(1-hi/H)*height,(end-a)/extent*width,(hi-lo)/H*height]
    // Only contact shading is fixed. Live sconces and daylight colour the wall.
    const tint=(x,y)=>{
      const corner=Math.min(x,extent-x)
      return (1-.24*Math.exp(-9*corner))*(1-.31*Math.exp(-7*y)-.14*Math.exp(-7*(H-y)))
    }
    const spacing=.255
    fragment(F,a,end,lo,hi,.0026,clip,'plaster',tint,Math.ceil((end-a)/spacing),Math.ceil((hi-lo)/spacing))
  }

  function crown(F,a,end) {
    // Rounded bed moulding, recessed cove and three narrow upper fillets.
    const section=[[.263,0],[.259,.012],[.252,.018],[.246,.016],[.241,.034],[.235,.039],
      [.228,.039],[.226,.031],[.222,.032],[.219,.044],[.205,.049],[.197,.058],
      [.192,.067],[.19,.076],[.18,.078],[.177,.073],[.169,.073],[.168,.084],
      [.155,.084],[.15,.085],[.135,.09],[.12,.099],[.108,.114],[.1,.131],
      [.096,.152],[.084,.155],[.083,.168],[.071,.168],[.069,.163],
      [.059,.166],[.053,.183],[.045,.192],[.036,.194],[.03,.19],[.026,.203],[0,.205]]
    const pos=[],uv=[],indices=[]
    for(let j=0;j<section.length;j++){
      const [drop,k]=section[j]
      for(const u of [a,end]){
        pos.push(...F.p(u,H-drop,k))
        uv.push((1024+965*(u-a)/(end-a))/3072,1-(1940+69*drop/.263)/2048)
      }
      if(j){const n=j*2;indices.push(n-2,n-1,n+1,n-2,n+1,n)}
    }
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(pos,3))
    g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
    g.setIndex(indices);g.computeVertexNormals()
    b.add(g,0xfff7ee,'plaster',null,surface)
    F.block(a,end,H-.004,H+.007,-.149,.208,0xe6c7a1,'oak')
    for(const edge of [a,end]){
      const cap=new T.Shape(section.map(([drop,k])=>new T.Vector2(k,H-drop)))
      cap.lineTo(0,H); cap.closePath()
      const side=new T.ShapeGeometry(cap).rotateY(-pi/2).rotateY(F.yaw)
      b.geo(side.translate(...F.p(edge,0,0)),0xecd8b9,'plaster')
    }
  }
  const lowerProfile=[
    [.001,.029,.038,black],[.029,.166,.032,enamel],[.166,.185,.037,bevel],
    [.185,.198,.033,0x241b17],[.198,.215,.027,bevel],[.215,.221,.014,shadow],
  ]
  const midProfile=[
    [.777,.797,.012,shadow],[.797,.813,.026,0xd1b9a2],[.813,.906,.03,rail],
    [.906,.92,.034,ivory],[.92,.927,.017,0xd0b69b]
  ]
  function rails(F,a,end,mid=true) {
    if(end-a<.01)return
    for(const [bot,top,t,c] of [...lowerProfile,...(mid?midProfile:[])]){
      F.block(a,end,bot,top,-.005,t,c,'oak')
      if(bot===.813)fragment(F,a,end,bot,top,.0318,[8,1940,979,69],'oak',1.09)
      if(bot===.029)fragment(F,a,end,bot,top,.0337,[1600,1248,421,136],'oak',1.16)
    }
  }
  function solid(F,a,end,trim=true) {
    F.block(a,end,0,H,-.15,0,wall)
    painted(F,a,end)
    if(trim)rails(F,a,end)
  }
  // Raised panels in ebonised doors. Light catches the mitred inside fillets.
  function rect(F,u,y,a,h,k,t,g,c,m='wood') {
    for(const sign of [-1,1]) {
      F.box(u+sign*(a-g)*.5,y,k,g,h,t,c,m)
      F.box(u,y+sign*(h-g)*.5,k,a-2*g,g,t,c,m==='wood'?'oak':m)
    }
  }
  function door(F,u,width=1.012,hand=1,h=2.126) {
    const A=width-.184
    F.box(u,h*.5,.012,width,h,.033,black,'wood')
    F.box(u,(h-.118)*.5,.032,A,h-.118,.035,enamel,'wood')
    for(const [inset,t,g,c] of [[0,.043,.016,bevel],[.016,.039,.013,black],[.029,.056,.042,enamel],[.071,.064,.012,bevel],[.083,.048,.014,black]]) {
      for(const s of [-1,1])F.box(u+s*(width*.5-inset-g*.5),(h-inset-g)*.5,t*.5,g,h-inset-g,t,c,'wood')
      F.box(u,h-inset-g*.5,t*.5,width-inset*2,g,t,c,'oak')
    }
    // Register the six panels and weathered black enamel to the same relief.
    const rearDoor=F===rearF&&!north
    const L=rearDoor||hand<0?2080:2573,T0=rearDoor?1015:8
    const uv=(x,v,dx,h0)=>[L+472*x,T0+985*(1-v-h0),472*dx,985*h0]
    fragment(F,u-A*.5,u+A*.5,.014,h-.096,.0515,uv(.1,.017,.8,.947),'wood',1.34)
    const panelY=rearDoor?[[.235,.685],[.885,1.535],[1.66,1.96]]:[[.231,.689],[.86,1.574],[1.695,1.925]]
    const texY=[[.115,.317],[.409,.738],[.79,.905]]
    for(const side of [-1,1])for(let p=0;p<3;p++){
      const [low,high]=panelY[p],[yl,yh]=texY[p]
      const x=u+side*A*.219, y=(low+high)*.5, a=A*.308, height=high-low
      const bands=[[0,.052],[.008,.061],[.014,.062],[.02,.055],[.036,.053],[.05,.057]]
      const points=[],ix=[],st=[]
      for(let j=0;j<bands.length;j++){
        const [r,depth]=bands[j]
        for(const [X,Y] of [[-1,-1],[1,-1],[1,1],[-1,1]]){
          const dx=X*(a/2-r),dy=Y*(height/2-r)
          points.push(...F.p(x+dx,y+dy,depth))
          st.push((L+472*(.5+side*.176+.234*dx/a))/3072,1-(T0+985*(1-(yl+yh)/2-(yh-yl)*dy/height))/2048)
        }
        for(let i=0;j>0&&i<4;i++){
          const a0=j*4+i,b0=j*4+(i+1)%4
          ix.push(a0-4,b0-4,b0,a0-4,b0,a0)
        }
      }
      const i0=points.length/3-4
      ix.push(i0,i0+1,i0+2,i0,i0+2,i0+3)
      const g=new T.BufferGeometry()
      g.setAttribute('position',new T.Float32BufferAttribute(points,3))
      g.setAttribute('uv',new T.Float32BufferAttribute(st,2))
      g.setIndex(ix);g.computeVertexNormals()
      b.add(g,0xf2e7de,'wood',null,surface)
    }
    F.box(u,.091,.054,A-.033,.136,.006,0xb08a53,'brass')
    fragment(F,u-A/2+.018,u+A/2-.018,.024,.158,.0585,uv(.12,.023,.76,.065),'brass',1.38)
    for(const s of [-1,1])for(const y of [.044,.14])
      F.rod([u+s*(A/2-.038),y,.058],[u+s*(A/2-.038),y,.062],.0053,brass,'brass',6)
    const x=u+hand*(A/2-.085)
    F.rod([x,.782,.052],[x,.782,.063],.042,gilt,'brass',16,.039)
    F.rod([x,.782,.063],[x,.782,.071],.03,brass,'brass',16,.022)
    F.rod([x,.782,.064],[x,.782,.115],.012,gilt)
    b.ball(F.p(x,.782,.119),[.029,.027,.026],brass,'brass',10)
    F.rod([x+hand*.052,.793,.05],[x+hand*.052,.793,.058],.014,brass)
    F.box(x+hand*.052,.794,.06,.004,.013,.004,0x412814,'darkmetal')
    for(const y of [.32,1.53,1.79])F.rod([u-hand*A*.5,y-.043,.06],[u-hand*A*.5,y+.043,.06],.008,gilt)
  }
  function print(F,u,y,i) {
    const landscape=north||i===3, a=landscape?.832:.578, h=landscape?.578:.832
    F.box(u,y-.013,.012,a+.008,h+.016,.027,0x655142,'wood')
    F.box(u,y,.031,a,h,.03,0x221a17,'oak')
    rect(F,u,y,a,h,.047,.032,.029,0x261d1a)
    rect(F,u,y,a-.058,h-.058,.048,.012,.008,bevel)
    fragment(F,u-a/2+.035,u+a/2-.035,y-h/2+.035,y+h/2-.035,.049,[622+i*264,1610,landscape?241:157,landscape?157:241],'ceramic',1.155)
  }
  function grille(F,u,y) {
    // Brass diamond lattice, spacing measured independently of the surrounding trim.
    const a=1.37,h=.421
    F.box(u,y,.004,a,h,.009,0x4b3927,'darkmetal')
    rect(F,u,y,a+.055,h+.055,.011,.024,.021,rail)
    rect(F,u,y,a+.015,h+.015,.015,.007,.011,0x987336,'brass')
    fragment(F,u-a/2,u+a/2,y-h/2,y+h/2,.012,[8,1610,592,182],'plaster',(x,v)=>
      1.06-.25*Math.exp(-31*(h/2-Math.abs(v-y)))-.21*Math.exp(-27*(a/2-Math.abs(x-u))),12,7)
  }
  function socket(F,u,y=.488) {
    F.box(u,y,.013,.148,.085,.025,0xab874e,'brass')
    for(const s of [-1,1]) {
      F.box(u+s*.032,y,.026,.043,.037,.003,0x46362a,'darkmetal')
      F.box(u+s*.061,y+.021,.027,.011,.024,.005,ivory)
    }
  }
  function heater(F,u,y,a,h=.4) {
    F.box(u,y-.029,.024,a+.014,h,.048,shadow)
    F.box(u,y,.074,a,h,.096,0xe1cfb6)
    F.box(u,y,.123,a-.025,h-.028,.008,0xfff4da)
    F.box(u,y+h*.5,.083,a-.04,.006,.047,0x938676)
    for(let i=1;i<a/.027;i++)F.box(u-a*.5+i*.027,y+h*.5+.005,.083,.008,.006,.05,ivory)
    F.box(u+a*.5-.072,y+h*.5-.038,.13,.074,.022,.005,0x867568)
  }
  function uplighter(F,u,y) {
    F.box(u,y,.017,.302,.075,.033,deep,'darkmetal')
    const a=north?.407:.544
    const curve=(i,k,off)=>F.p(u+i*a/2,y+off,k+(north?.006:.035)*(1-i*i))
    const band=[],lip=[],base=[]
    for(let j=0;j<16;j++) {
      const t=j/8-1,t1=t+.125
      quad(band,curve(t,.061,-.042),curve(t1,.061,-.042),curve(t1,.061,.042),curve(t,.061,.042))
      for(const h of [-.043,.043]) {
        quad(lip,curve(t,.056,h),curve(t1,.056,h),curve(t1,.056,h+.005),curve(t,.056,h+.005))
      }
      quad(base,curve(t,.059,.042),curve(t1,.059,.042),curve(t1,-.002,.042),curve(t,-.002,.042))
      quad(base,curve(t,-.002,-.042),curve(t1,-.002,-.042),curve(t1,.059,-.042),curve(t,.059,-.042))
    }
    mesh(band,north?0xe6c693:0xcac3bc,'brass')
    mesh(lip,north?0xfbe2ba:0xe9e4db,'brass')
    mesh(base,0xffdea2,'light')
    for(const s of [-1,1])F.box(u+s*(a/2-.003),y,.029,.009,.081,.061,gilt,'brass')
    for(const s of [-1,1]) F.box(u,y+s*.046,.052,a*.74,.014,.039,0xffe6ae,'light')
  }

  // Deep splayed jambs, box mullions and fine opening sashes.
  function sash(F,x,bot,top,a,k,thirds=false) {
    const h=top-bot, y=(bot+top)*.5, mid=thirds?bot+h*.56:north?1.69:bot>.9?1.74:1.665
    const leaves=thirds?[-.5,-.27,.27,.5]:[-.5,0,.5]
    F.box(x,y,k-.104,a,h,.072,0xbba88e,'wood')
    for(let i=1;i<leaves.length;i++){
      const left=x+leaves[i-1]*a,right=x+leaves[i]*a, c=(left+right)*.5
      const side=thirds?.139:.078, width=right-left-side
      F.box(c,y,k-.059,width,h-.03,.034,0x837664,'wood')
      for(let j=0;j<2;j++){
        const lo=j?mid:bot+.027, hi=j?top-.027:mid, pk=j?k-.015:k+.027
        // Opaque sky luminance field. No buildings or views through the glass.
        const glass=new T.PlaneGeometry(width-.037,hi-lo,6,6)
        const rgb=[],uv=glass.attributes.uv
        for(let n=0;n<uv.count;n++){
          const s=uv.getX(n),t=uv.getY(n),height=(lo+t*(hi-lo)-bot)/h
          const edge=Math.min(s,1-s,t,1-t),frost=1-.236*Math.exp(-16*edge)
          const cloud=.038*Math.cos(6.1*height+1.68*left+s*.48)
          rgb.push((1.03-height*.42+cloud)*frost,(.886-height*.03+cloud)*frost,(.708+height*.39)*frost)
        }
        glass.setAttribute('color',new T.Float32BufferAttribute(rgb,3))
        b.geo(glass.rotateY(F.yaw).translate(...F.p(c,(lo+hi)/2,pk-.004)),0xffffff,'glass')
        rect(F,c,(lo+hi)*.5,width-.008,hi-lo+.007,pk+.009,.036,.024,chalk)
        rect(F,c,(lo+hi)*.5,width-.055,hi-lo-.041,pk+.004,.012,.009,0xdecbb3)
        const divisions=thirds?(i===2?3:1):2
        for(let s=1;s<divisions;s++){
          const xx=c+(width-.022)*(s/divisions-.5)
          F.box(xx,(lo+hi)/2,pk+.003,.025,hi-lo-.022,.022,0xb69e80,'wood')
          F.box(xx,(lo+hi)/2,pk+.016,.018,hi-lo-.038,.015,ivory,'wood')
        }
      }
      F.box(c,mid,k+.041,width,.042,.04,0xd2b999,'oak')
      F.box(c,mid+.013,k+.057,width,.016,.022,ivory,'oak')
      F.box(c+width*.26,mid+.023,k+.067,.053,.013,.022,gilt,'brass')
      F.rod([c+width*.26,mid+.031,k+.065],[c+width*.26,mid+.052,k+.065],.011,gilt,'brass',8)
      F.rod([c+width*.26,mid+.052,k+.065],[c+width*.26-.05,mid+.047,k+.085],.007,brass,'brass',8,.009)
      for(const side of [-1,1]){
        const u=c+side*(width*.5-.015)
        F.box(u,y,k+.012,.021,h-.039,.122,0xc7b6a3,'wood')
        F.box(u,y,k+.073,.016,h-.049,.012,chalk,'wood')
      }
    }
    for(let i=1;i<leaves.length-1;i++) {
      const c=x+a*leaves[i], width=thirds?.289:.186
      F.box(c,y,k+.01,width,h,.123,0xccb79a,'wood')
      F.box(c,y,k+.074,width-.04,h,.015,ivory,'wood')
      fragment(F,c-width/2+.023,c+width/2-.023,bot+.03,top-.03,k+.083,[2592,1015,116,900],'wood',1.08)
      for(const s of [-1,1]) F.box(c+s*(width/2-.012),y,k+.073,.022,h,.036,chalk,'wood')
    }
    rect(F,x,y,a,h,k+.03,.093,.034,chalk)
    F.box(x,top-.021,k+.076,a,.049,.106,ivory,'oak')
    F.box(x,bot+.012,k+.069,a,.035,.081,0xe3c7a5,'oak')
  }
  function recess(F,left,right,bottom,head,depth,offsetA,offsetB,streetWindow) {
    const a=right-left,u=(right+left)/2, inset=streetWindow?depth:depth-.26
    const plan=[[left,0],[right,0]]
    if(!streetWindow)plan.push([right,-inset])
    plan.push([right-offsetB,-depth],[left+offsetA,-depth])
    if(!streetWindow)plan.push([left,-inset])
    slab(F,plan,0,bottom-.022,wall)
    F.block(left,right,head,H,-.15,0,wall)
    const headPlan=plan.map(([x,z])=>[x,Math.min(z,-.137)])
    slab(F,headPlan,head,head+.088,0xe7d2b9)
    painted(F,left,right,0,bottom-.023)
    painted(F,left,right,head,H)
    if(streetWindow){
      for(const s of [-1,1])F.box(u+s*(a/2+.034),(head+bottom)/2,-depth/2-.002,.08,head-bottom,depth,rail)
    }else{
      for(const s of [-1,1]){
        F.box(u+s*(a/2+.028),(head+bottom)/2,-inset/2-.002,.068,head-bottom,inset,rail)
        const [j,L]=s<0?F.sub(left,-inset,left+offsetA,-depth):F.sub(right-offsetB,-depth,right,-inset)
        j.block(0,L,bottom,head,-.057,0,0xe7d0b3)
        j.block(.008,L-.008,bottom,bottom+.018,0,.025,0xa67d54,'wood')
        j.block(0,L,head-.036,head,0,.03,ivory,'oak')
        j.box(L*.48,(bottom+head)/2,.015,L-.065,head-bottom-.16,.02,0xd8c2a6,'wood')
        rect(j,L*.48,(bottom+head)/2,L-.059,head-bottom-.14,.027,.024,.02,chalk)
      }
    }
    const lip=streetWindow?0x805234:0x70452f
    slab(F,plan,bottom-.022,bottom,lip,'oak')
    F.block(left,right,bottom-.023,bottom,0,.076,lip,'oak')
    F.block(left-.018,right+.018,bottom-.041,bottom-.023,0,.057,0x55372b,'oak')
    F.rod([left-.016,bottom-.012,.078],[right+.016,bottom-.012,.078],.013,0x895939,'oak',12)
    F.block(left-.013,right+.013,bottom-.031,bottom-.024,.041,.075,0x422619,'oak')
    F.block(left-.023,right+.023,head,head+.062,.003,.046,0xe6d1b8,'oak')
    F.block(left-.026,right+.026,head+.062,head+.079,.001,.056,ivory,'oak')
    F.block(left,right,head-.021,head,-.16,.018,0xa99276,'oak')
    sash(F,u+(offsetA-offsetB)/2,bottom,streetWindow?head:head-.115,a-offsetA-offsetB,-depth,streetWindow)
    if(!streetWindow){
      // Closed roller cassette and pull cord just above the upper leaf.
      const c=u+(offsetA-offsetB)/2,span=a-offsetA-offsetB
      F.box(c,head-.061,-depth+.038,span,.126,.147,0xbaa992,'wood')
      F.box(c,head-.058,-depth+.109,span-.014,.094,.034,0xe9dece)
      F.box(c,head-.107,-depth+.108,span-.013,.014,.035,0x907864)
      F.rod([c-span/2,head-.122,-depth+.14],[c+span/2,head-.122,-depth+.14],.017,ivory,'ceramic',12)
      const knob=c-span*.46
      F.box(knob,head-.115,-depth+.155,.038,.035,.073,ivory,'ceramic')
      for(const s of [-1,1])F.rod([knob+s*.007,head-.126,-depth+.185],[knob+s*.006,bottom+.273,-depth+.193],.0026,0xc8b697,'fabric',5)
      F.rod([knob,bottom+.244,-depth+.193],[knob,bottom+.294,-depth+.193],.012,brass,'brass',8,.009)
    }else{
      F.box(u,head-.029,-depth+.14,a-.008,.062,.092,0xe1dace,'ceramic')
      F.box(u,head-.056,-depth+.183,a-.018,.007,.012,0x887964,'darkmetal')
    }
    rails(F,left,right,false)
  }
  function longWindows() {
    const F=outerF
    F.batch()
    let x=0
    for(const op of sides) {
      solid(F,x,op[0])
      recess(F,...op,false)
      x=op[1]
    }
    solid(F,x,l); crown(F,0,l)
    const art=north?[[4.035,1.59],[5.612,2.026],[6.975,1.59]]:[[4.261,1.485],[5.654,1.753],[7.148,1.485]]
    art.forEach(([u,y],i)=>print(F,u,y,i))
    lamps.forEach(u=>uplighter(F,u,2.03))
    for(const u of north?[1.16,5.61,9.747]:[3.76,7.608])socket(F,u)
    if (north) heater(F,6.5125,.545,1.525,.41)
    else {
      heater(F,5.37,.639,1.524)
      // Compact water dispenser on the western cill.
      F.box(8.374,.908,-.128,.278,.307,.304,0x362f2f,'darkmetal')
      F.box(8.374,.93,.026,.234,.207,.018,0x15171a,'darkmetal')
      F.box(8.374,.831,.051,.216,.015,.066,0x656368,'darkmetal')
      F.box(8.374,1.059,-.128,.295,.037,.321,0x51474a,'ceramic')
      for(const s of [-1,1])F.box(8.374+.04*s,.988,.055,.041,.043,.051,s<0?0x853333:0x4a5976,'ceramic')
      F.rod([8.374,1.065,-.128],[8.374,1.157,-.128],.053,0x516491,'ceramic',16,.118)
      F.rod([8.374,1.15,-.128],[8.374,1.35,-.128],.116,0x455d91,'ceramic',16)
      for(const y of [1.161,1.187,1.312,1.338])F.rod([8.374,y,-.128],[8.374,y+.014,-.128],.122,0x6587b9,'ceramic',16)
      F.box(8.374,1.252,-.007,.114,.064,.009,0xaabbd1)
      b.path([[7.618,.494,.029],[7.759,.529,.043],[8.12,.73,.057],[8.256,.76,.056],[8.294,.855,.034]].map(q=>F.p(...q)),.008,0xd7b89f,'plaster',5)
    }
  }

  function shortFront(){
    const F=streetF
    F.batch()
    const [a,end,sill,head,depth]=endBay
    const pivot=north?2.918:1.091, pierDepth=north?.425:.321, h=1.98
    solid(F,north?0:end,north?a:w)
    recess(F,a,end,sill,head,depth,0,0,true)
    if(!north)print(F,2.401,2.013,3)
    const step=north?3.087:.975, start=north?step:0, stop=north?w:step
    F.block(start,stop,0,H,-.151,pierDepth,wall)
    const [flank,len]=north?F.sub(pivot,0,step,pierDepth):F.sub(step,pierDepth,pivot,0)
    flank.block(0,len,0,H,-.15,0,wall)
    rails(flank,0,len)
    const [pier,L]=F.sub(start,pierDepth,stop,pierDepth)
    rails(pier,0,L)
    // Bulkhead climbs into the cornice along the short return.
    F.prism(north?[[step-.021,H],[w,H],[w,h],[step-.021,h]]:
      [[0,H],[step+.02,H],[step+.02,h],[0,h]],.045,pierDepth,rail)
    const g=[], A=north?step:0, B=north?w:step, k0=pierDepth+.044, k1=pierDepth+1.124
    const V=(x,y,k)=>F.p(x,y,k)
    quad(g,V(A,h,k0),V(B,h,k0),V(B,H-.126,k1),V(A,H-.126,k1))
    quad(g,V(A,H-.126,k1),V(B,H-.126,k1),V(B,H,k1),V(A,H,k1))
    quad(g,V(A,H,k1),V(B,H,k1),V(B,H,k0),V(A,H,k0))
    quad(g,V(A,h,k0),V(A,H-.126,k1),V(A,H,k1),V(A,H,k0))
    quad(g,V(B,H,k0),V(B,H,k1),V(B,H-.126,k1),V(B,h,k0))
    mesh(g,rail,'plaster')
    crown(F,north?0:pivot,north?pivot:w)
  }

  function bow(F,a,end,r,head) {
    const u=(a+end)*.5, angle=Math.asin((end-a)/(2*r)), offset=r*Math.cos(angle)
    // Exact circular section, with continuous normals around each band.
    const material=(lo,hi,back,front,c,m,cap=false)=>{
      const count=48
      function profile(y,depth,other,depth2,color) {
        const pos=[],ix=[]
        for(let i=0;i<=count;i++){
          const theta=(i/count*2-1)*angle
          for(const [Y,d] of [[y,depth],[other,depth2]]){
            pos.push(...F.p(u+(r-d)*Math.sin(theta),Y,offset-(r-d)*Math.cos(theta)))
          }
          if(i){const v=i*2;ix.push(v-2,v,v+1,v-2,v+1,v-1)}
        }
        mesh(pos,color,m,ix)
      }
      if(cap) {
        // The three niche lights share this wall in both galleries.
        const pos=[], colors=[],ix=[], uv=[]
        const rows=12
        for(let i=0;i<=count;i++){
          const theta=(i/count*2-1)*angle
          const dx=r*Math.sin(theta),k=offset-r*Math.cos(theta)
          for(let j=0;j<=rows;j++){
            const y=j/rows*hi
            pos.push(...F.p(u+dx,y,k))
            uv.push((8+(u+dx)/l*2048)/3072,1-(532+(1-y/H)*508)/2048)
            const gain=1.01-.215*Math.exp(-(hi-y)*6)-.096*Math.exp(-y*4)
            colors.push(gain,gain,gain)
            if(i&&j){
              const n=i*(rows+1)+j
              ix.push(n-rows-2,n-1,n,n-rows-2,n,n-rows-1)
            }
          }
        }
        const g=new T.BufferGeometry()
        g.setAttribute('position',new T.Float32BufferAttribute(pos,3))
        g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
        g.setAttribute('color',new T.Float32BufferAttribute(colors,3))
        g.setIndex(ix);g.computeVertexNormals()
        b.add(g,0xffffff,m,null,surface)
      } else profile(lo,front,hi,front,c)
      profile(hi,front,hi,back,c)
      if(cap)profile(hi,back,lo,back,wall)
    }
    material(0,head,-.144,0,north?0xe1cfbe:wall,'plaster',true)
    for(const [lo,hi,t,c] of [...lowerProfile,...midProfile])material(lo,hi,-.002,t,c,'oak')
    // Thin soffit. The cut section traces the same arc as the niche and rail.
    const shape=new T.Shape()
    for(let i=0;i<=48;i++){
      const theta=(i/24-1)*angle,rad=r+.144
      const [x,,z]=F.p(u+rad*Math.sin(theta),0,offset-rad*Math.cos(theta))
      if(i===0)shape.moveTo(x,-z)
      else shape.lineTo(x,-z)
    }
    shape.closePath()
    b.geo(new T.ExtrudeGeometry(shape,{depth:H-head,bevelEnabled:false}).rotateX(-pi/2).translate(0,f+head,0),chalk)
    F.block(a,end,head,H,-.129,0,wall)
    painted(F,a,end,head,H)
    for(const delta of [-1,0,1]){
      const xx=u+delta, k=delta===0?-.523:-.355
      F.rod([xx,head-.017,k],[xx,head+.003,k],.06,0xb2997b,'brass',14)
      F.rod([xx,head-.023,k],[xx,head-.016,k],.047,0xffefbb,'light',14)
    }
    return [u,offset-r]
  }
  function av(F,u,k){
    // Wall-mounted videobar and freestanding screen in the South bow.
    F.box(u,1.706,k+.071,.741,.102,.115,0x25242a,'darkmetal')
    F.box(u,1.717,k+.121,.218,.106,.065,0x1b1a1b,'darkmetal')
    for(const side of [-1,1]){
      const x=u+side*.05
      F.rod([x,1.715,k+.15],[x,1.715,k+.163],.032,0x65656b,'darkmetal',12)
      F.rod([x,1.715,k+.161],[x,1.715,k+.166],.026,0x1b2431,'ceramic',12)
    }
    b.path([[0,1.692,.068],[-.009,1.51,.083],[.043,1.32,.098],[.143,1.15,.171],[.12,.687,.29]].map(([x,y,z])=>F.p(u+x,y,k+z)),.008,black,'darkmetal',5)
    const z=k+.296
    F.box(u,.036,z,.87,.035,.42,black,'darkmetal')
    F.box(u,.467,z,.067,.856,.055,enamel,'darkmetal')
    F.box(u,1.239,z,1.14,.661,.048,black,'darkmetal')
    F.box(u,1.239,z+.028,1.106,.625,.011,0x1d2024,'ceramic')
    // Dark, off-state panel. A soft unresolvable reflection of the glazing
    // avoids copying anything or anyone that was reflected in the screen.
    const panel=new T.PlaneGeometry(1.097,.617,18,8)
    const rgb=[]
    for(let i=0;i<panel.attributes.uv.count;i++){
      const t=panel.attributes.uv.getY(i),s=panel.attributes.uv.getX(i)
      const lobe=Math.exp(-(((s-.82+.06*t)/.147)**2)-(((t-.57)/.29)**2))
      const refl=.002+.008*t+.029*lobe
      rgb.push(refl,refl*.96,refl*.92)
    }
    panel.setAttribute('color',new T.Float32BufferAttribute(rgb,3))
    b.geo(panel.rotateY(F.yaw).translate(...F.p(u,1.239,z+.037)),0xffffff,'ceramic')
    F.box(u,.909,z+.027,.069,.008,.009,0xafa799,'darkmetal')
    // Dark linen covered desk with open laptop.
    for(const s of [-1,1])for(const v of [-1,1])F.box(u+s*.53,.353,k+.753+v*.196,.027,.701,.034,bevel,'darkmetal')
    F.box(u,.715,k+.747,1.198,.048,.522,enamel,'wood')
    cloth(F,u,k+.747,.748,1.25,.578,.281)
    F.box(u-.412,.756,k+.865,.259,.014,.177,0x76706d,'darkmetal')
    F.box(u-.412,.835,k+.783,.257,.157,.009,black,'darkmetal')
    F.box(u-.412,.835,k+.79,.24,.14,.005,0x5267a9,'ceramic')
    F.box(u-.412,.764,k+.852,.233,.005,.081,black,'darkmetal')
    F.box(u-.412,.764,k+.92,.075,.004,.04,0x8c8c8e,'darkmetal')
    for(let i=0;i<4;i++)F.box(u-.412,.767,k+.821+i*.02,.223,.003,.004,0x6b6564,'darkmetal')
    b.path([[-.293,.761,.859],[-.239,.755,.888],[-.055,.755,.777],[.06,.749,.49],[.06,.68,.447],[.03,.3,.419],[.02,.136,.305]].map(([x,y,z])=>F.p(u+x,y,k+z)),.004,black,'fabric',5)
  }
  function innerElevation() {
    const F=innerF
    F.batch()
    const [a,end,first,second,last]=north?[3.636,7.851,2.856,8.648,9.416]:[3.264,7.384,2.45,8.211,10.712]
    const start=north?.425:0
    for(const [left,right,x,s] of [[start,a,first,-1],[end,last,second,1]]) {
      solid(F,left,right,false)
      rails(F,left,x-.5)
      rails(F,x+.5,right)
      door(F,x,1.008,s)
    }
    const [u,depth]=bow(F,a,end,north?2.836:2.919,north?2.455:2.435)
    crown(F,start,north?l:last)
    const vents=north?[1.327]:[1.046,9.732]
    for(const x of vents)for(const y of [.492,1.675]) grille(F,x,y)
    for(const x of north?[3.596,7.96]:[3.167,7.421])socket(F,x)
    if(!north){
      for(const u of [3.083,3.276])F.box(u,1.468,.018,.095,.131,.031,ivory)
      F.box(3.083,1.483,.037,.075,.054,.009,0x706f59)
    }
    // Small red signs, smoke detector plate and thermostat.
    for(const x of north?[3.559,7.965]:[3.179]){
      F.box(x,.982,.009,.28,.086,.014,ivory)
      fragment(F,x-.139,x+.139,.94,1.024,.0175,[8,1818,160,54])
    }
    F.rod([first+.636,.655,.001],[first+.636,.655,.057],.095,rail,'plaster',20,.084)
    F.rod([first+.636,.655,.055],[first+.636,.655,.074],.053,ivory,'plaster',18,.044)
    if(north){
      // The North access door sits in a full metre-deep return.
      F.block(9.416,l,2.585,H,-1,0,wall)
      const [flank,L]=F.sub(9.416,0,9.389,-.994)
      // Keep the return end cap behind the inner elevation's paint face.
      solid(flank,.006,L)
      const [inside,a]=F.sub(9.389,-.994,l,-1.003)
      solid(inside,0,a)
      fragment(inside,.002,a-.002,.223,2.584,.0026,[1468,572,405,412])
      grille(inside,.79,1.747); grille(inside,.79,.559)
    }else av(F,u-.051,depth)
  }
  function rearElevation(){
    const F=rearF
    F.batch()
    if(north){
      solid(F,0,w)
      heater(F,2.024,.544,1.124)
      socket(F,2.745)
      const [reveal,L]=F.sub(-1.002,0,-.88,-.218)
      const [ret,R]=F.sub(-.88,-.218,-.14,-.211)
      const [close,C]=F.sub(-.14,-.211,0,0)
      solid(reveal,0,L); solid(ret,0,R,false); solid(close,0,C)
      door(ret,R*.5,.739,1,2.179)
      crown(F,0,w)
    }else{
      solid(F,0,w,false); rails(F,0,2.878)
      door(F,3.458,1.166,1,2.175)
      crown(F,0,w)
      F.box(3.457,2.284,.019,.31,.179,.046,0x245d47)
      F.box(3.411,2.286,.044,.062,.1,.005,ivory)
      F.box(3.502,2.286,.044,.014,.095,.005,ivory)
      F.prism([[3.466,2.271],[3.502,2.23],[3.538,2.271]],.005,.042,ivory)
      socket(F,1.468)
    }
    const x=north?.44:2.517
    F.box(x,1.297,.013,.244,.342,.028,black,'wood')
    F.box(x,1.297,.03,.202,.301,.007,chalk)
    for(let i=0;i<12;i++)F.box(x,1.391-.018*i,.035,i%3===0?.104:.149,.004,.002,0xac9682)
    for(const offset of [-.12,.11]){
      F.box(x+offset,.995,.008,.148,.09,.017,ivory)
      F.box(x+offset-.035,.995,.019,.056,.071,.005,0xbc2321)
    }
    const ex=north?.316:2.301
    F.rod([ex,.437,.102],[ex,.857,.102],.06,0xb8211b,'ceramic',12)
    F.rod([ex,.488,.102],[ex,.593,.102],.061,ivory,'plaster',12)
    F.rod([ex,.857,.102],[ex,.886,.102],.06,0xb8271b,'ceramic',12,.025)
    F.box(ex,.904,.102,.112,.023,.033,enamel,'darkmetal')
    b.path([[ex,.901,.128],[ex-.08,.878,.128],[ex-.085,.62,.122]].map(q=>F.p(...q)),.008,enamel,'darkmetal',6)
  }

  // Stretched black banquet-chair covers. The lower hem flares into pleats and
  // the rim of the rounded back rolls into the two faces as a separate seam.
  function chair(x,z,yaw,bare=false) {
    const F=frame(x,z,Math.cos(yaw),-Math.sin(yaw))
    const shade=bare?0x992b25:rand()<.5?0x322f31:0x373336
    const points=[], fold=[]
    // The cover gathers at the seat seam and opens out towards the floor.
    // Keep one normal across adjoining folds so the cloth catches grazing light.
    const seed=rand()*pi*2, pos=[],ix=[],colors=[],n=bare?28:44
    const levels=bare?[[.202,.191,.374,0,.63],[.213,.201,.388,0,.97],[.214,.203,.428,0,1],[.197,.19,.449,0,1.10]]:
      [[.227,.226,.014,.023,.54],[.231,.227,.033,.022,.94],[.22,.216,.286,.014,1],
       [.214,.212,.393,.007,.72],[.215,.213,.423,.002,1.14],[.203,.209,.444,.001,1.02]]
    for(let j=0;j<levels.length;j++)for(let i=0;i<n;i++){
      const [r,k,y,p,v]=levels[j],t=i*2*pi/n
      const theta=t+.017*Math.sin(3*t+seed)*(1-y/.445)
      const pleat=.68*Math.sin(12*theta+seed*.66+y*2.1)+.32*Math.cos(8*theta+.9*seed)
      const shape=a=>Math.sign(a)*Math.abs(a)**.518
      const lift=p*(.42*Math.sin(7*t+seed)+.29*pleat)+(!bare&&j<2?.008:0)
      const gain=v*(1+p*18*pleat)*(.91+.07*Math.sin(t))
      colors.push(gain,gain,gain)
      pos.push(...F.p(shape(Math.cos(theta))*(r+p*pleat),y+lift,shape(Math.sin(theta))*(k+p*pleat)))
      if(j>0){
        const a=j*n+i,b=j*n+(i+1)%n
        ix.push(a-n,a,b,a-n,b,b-n)
      }
    }
    const center=pos.length/3
    pos.push(...F.p(0,.454,.023));colors.push(1.19,1.19,1.19)
    for(let i=0;i<n;i++)ix.push(center-n+i,center,center-n+(i+1)%n)
    mesh(pos,shade,'fabric',ix,colors)
    const contour=[
      [-.176,.395],[.176,.395],[.185,.52],[.185,.675],
      ...Array.from({length:12},(_,i)=>[.185*Math.cos((i+1)*pi/12),.675+.187*Math.sin((i+1)*pi/12)]),
      [-.185,.52]
    ]
    const back=(i,scale,t)=>{
      const [xx,y]=contour[i%contour.length]
      return F.p(xx*scale,.634+(y-.634)*scale,-.187-.118*(y-.394)-.023*(1-(xx/.185)**2)+t)
    }
    for(let i=0;i<contour.length;i++){
      const layers=[[.52,.043],[.94,.035],[1,.022],[1,-.021],[.94,-.036],[.52,-.044]]
      for(let j=0;j<layers.length-1;j++){
        const A=layers[j],B=layers[j+1]
        quad(j===2?fold:points,back(i,...A),back(i,...B),back(i+1,...B),back(i+1,...A))
      }
      points.push(...back(i,...layers[0]),...back(i+1,...layers[0]),...F.p(0,.628,-.191))
      points.push(...back(i,...layers[5]),...F.p(0,.628,-.285),...back(i+1,...layers[5]))
    }
    mesh(points,shade,'fabric')
    mesh(fold,bare?gilt:0x464143,bare?'brass':'fabric')
    if(bare) {
      for(const s of [-1,1]){
        for(const j of [-1,1])F.rod([s*.194,.009,j*.183],[s*.161,.395,j*.158],.012,brass,'brass',6,.014)
        F.rod([s*.187,.204,-.172],[s*.187,.204,.172],.008,gilt,'brass',5)
        F.rod([s*.173,.337,-.152],[s*.174,.614,-.22],.012,gilt,'brass',6)
      }
    }
  }
  // The corners of the two black tablecloths hang below the side hems.
  function cloth(F,u,k,top,w,d,drop){
    const points=[],ix=[],colors=[],n=68
    for(let j=0;j<6;j++){
      const phase=[0,.03,.15,.63,.967,1][j], gain=[1.25,1.04,.97,.86,.79,.53][j]
      for(let i=0;i<n;i++){
        const t=i*2*pi/n,c=Math.cos(t),s=Math.sin(t)
        const r=(Math.abs(c)**20+Math.abs(s)**20)**(-.05)
        const corner=Math.min(Math.abs(r*c),Math.abs(r*s)),fold=corner**4
        const wave=Math.sin(t*19+phase*1.21)*.53+Math.cos(t*14+phase)*.47
        const amplitude=.004+.031*fold
        const over=(j===0?-.009:.016)+amplitude*wave*phase+.062*fold*phase
        const shade=gain*(1+wave*amplitude*8)
        colors.push(shade,shade,shade)
        points.push(...F.p(u+r*c*(w*.5+over),top-phase*(drop+fold*.14+wave*.016),k+r*s*(d*.5+over)))
        const a=j*n+i,b=j*n+(i+1)%n
        if(j>0)ix.push(a-n,b-n,b,a-n,b,a)
      }
    }
    const centre=points.length/3
    points.push(...F.p(u,top+.001,k));colors.push(1.1,1.1,1.1)
    for(let i=0;i<n;i++)ix.push(i,centre,(i+1)%n)
    mesh(points,0x342e31,'fabric',ix,colors)
  }
  function meeting() {
    // Four rectangular pale-topped folding tables, surveyed together at 3.61 by 1.64 m.
    const F=frame(8.67,.265,1,0)
    F.box(0,.664,0,1.616,.004,3.59,0x5f422b,'oak')
    for(const side of [-1,1])for(const along of [-1,1]){
      const u=side*.409,k=along*.903
      F.box(u,.682,k,.814,.032,1.802,0x926541,'oak')
      F.box(u,.697,k,.813,.013,1.801,0xc9955c,'oak')
      F.box(u,.702,k,.809,.017,1.797,side>0?0xd8aa70:0xe0b47b,'oak')
      // Pale veneered surface. Leave a narrow radius and an individually
      // rolled edge on each tabletop where the four leaves meet.
      const top=new T.PlaneGeometry(.801,1.789,9,14), shade=[]
      const wood=new T.Color(side>0?0xdab07a:0xe0b77f)
      for(let i=0;i<top.attributes.uv.count;i++){
        const x=top.attributes.uv.getX(i),z=top.attributes.uv.getY(i)
        const edge=Math.min(x,1-x,z,1-z)
        const arch=.974-.115*Math.exp(-50*edge)+.049*Math.sin(7.6*x+.085*Math.cos(z*5)+along*4)+.03*rand()
        shade.push(wood.r*arch,wood.g*arch,wood.b*arch)
      }
      top.setAttribute('color',new T.Float32BufferAttribute(shade,3))
      b.geo(top.rotateX(-pi/2).translate(...F.p(u,.7127,k)),0xffffff,'oak')
      for(const v of [-1,1]){
        F.box(u+v*.351,.638,k,.028,.053,1.721,0x49372a,'darkmetal')
        F.box(u,.564,k+v*.772,.692,.031,.028,bevel,'darkmetal')
        for(const q of [-1,1]){
          F.box(u+q*.35,.338,k+v*.772,.032,.652,.032,bevel,'darkmetal')
          F.box(u+q*.35,.012,k+v*.772,.038,.024,.038,black,'darkmetal')
          F.box(u+q*.35,.622,k+v*.772,.04,.069,.041,0x312725,'darkmetal')
          F.rod([u+q*.35,.624,k+v*.789],[u+q*.35,.624,k+v*.797],.007,0xb49c82,'brass',6)
          F.rod([u+q*.35,.427,k+v*.773],[u+q*.35,.641,k+v*.445],.008,0x544638,'darkmetal',5)
        }
      }
    }
    const up=pi/2
    for(const [i,z] of [-.754,.054,.592,1.219,1.697].entries()) chair(9.40+.017*(i%2),z,-up+[-.051,-.02,.035,.009,.03][i])
    for(const [i,z] of [-1.066,.02,.59,1.517].entries()) chair([7.901,8.011,7.913,7.895][i],z,up+[.046,-.037,.021,.046][i])
    chair(8.405,-1.783,.032)
    chair(9.153,-1.733,-.118)
    chair(8.353,1.96,pi+.019)
    chair(9.012,2.153,pi-.115)
    // The cloth-covered side table beside the street three-light.
    const desk=frame(8.733,-3.437,1,0)
    cloth(desk,0,0,.731,1.826,.754,.33)
    for(const v of [-1,1]){
      for(const q of [-1,1]){
        desk.box(v*.809,.357,q*.322,.031,.713,.037,0x4d4035,'darkmetal')
        desk.box(v*.809,.015,q*.322,.034,.027,.041,0x221d1f,'darkmetal')
      }
      desk.box(v*.809,.264,0,.021,.025,.617,0x564138,'darkmetal')
    }
    chair(8.744,-4.129,.057)
    for(const [i,x] of [8.234,8.831,9.368,9.924].entries())chair(x,[4.85,4.942,4.853,4.942][i],pi+[-.154,.018,-.027,.073][i],i%2===1)
    chair(10.224,4.458,pi+.393)
  }
  function ficus(x,z,scale) {
    const pt=(u,y,k)=>[x+scale*u,f+scale*y,z+scale*k]
    const twig=(a,end,r,t,c,n=6)=>b.rod(pt(...a),pt(...end),r*scale,c,'wood',n,t*scale)
    b.rod(pt(0,.004,0),pt(0,.028,0),.133*scale,0x261f1c,'ceramic',20,.145*scale)
    b.rod(pt(0,.027,0),pt(0,.315,0),.117*scale,0x3e312b,'ceramic',20,.16*scale)
    b.rod(pt(0,.294,0),pt(0,.306,0),.166*scale,0x231e1c,'ceramic',20)
    b.rod(pt(0,.304,0),pt(0,.335,0),.169*scale,0x635042,'ceramic',20)
    b.rod(pt(0,.333,0),pt(0,.34,0),.147*scale,0x342519,'stone',20)
    twig([0,.336,0],[-.024,.815,.015],.034,.021,0x6f4c2b)
    twig([-.024,.814,.015],[.043,1.396,0],.022,.011,0x92683e)
    twig([.043,1.396,0],[-.012,1.612,.034],.011,.006,0x977147)
    let start=[.03,.341,.008]
    for(let j=1;j<=11;j++){
      const t=j*1.23,end=[.031*Math.cos(t)+.011*Math.sin(j*.4),.341+.077*j,.032*Math.sin(t)]
      twig(start,end,.014,.011,0x977345,5)
      start=end
    }
    const leafColors=[0x283b22,0x475323,0x626d2b,0x758333,0xa7a758,0x55672d], foliage=leafColors.map(()=>[])
    for(let i=0;i<31;i++) {
      const theta=i*2.4, r=.082+.216*rand(), high=1.139+i*.016
      const u=r*Math.cos(theta), k=r*Math.sin(theta)
      twig([0,high-.234,0],[u,high,k],.009,.004,0x765635,5)
      for(let j=0;j<17;j++){
        const t=j*2.4+i*.53, spread=.159*Math.sqrt(rand())
        const c=u+Math.cos(t)*spread,h=high+.117*rand()-.066,d0=k+Math.sin(t)*spread
        const length=.061+rand()*.074, width=.023+rand()*.024, drop=rand()*.108
        const a0=pt(c,h,d0), a1=pt(c+Math.cos(t)*length,h-drop,d0+Math.sin(t)*length)
        const m=pt(c+Math.cos(t)*length*.5,h+.021-drop*.3,d0+Math.sin(t)*length*.5)
        const l=pt(c+Math.cos(t)*length*.5-Math.sin(t)*width,h-drop*.33,d0+Math.sin(t)*length*.5+Math.cos(t)*width)
        const r0=pt(c+Math.cos(t)*length*.5+Math.sin(t)*width,h-drop*.36,d0+Math.sin(t)*length*.5-Math.cos(t)*width)
        const surface=foliage[Math.floor(rand()*leafColors.length)]
        for(const [v0,v1,v2] of [[a0,l,m],[l,a1,m],[a1,r0,m],[r0,a0,m]]){
          surface.push(...v0,...v1,...v2)
        }
      }
    }
    foliage.forEach((v,i)=>mesh(v,leafColors[i],'fabric'))
  }
  longWindows()
  shortFront()
  innerElevation()
  rearElevation()
  b.wall(0,0)
  carpet()
  if(north) {
    for(const [i,z] of [-2.784,-2.285,-1.761,-1.174,-.572,-.039,1.257,1.754].entries()){
      chair(-10.263+.035*Math.sin(i*1.4),z,pi/2+[.046,.008,-.055,.027,.059,-.055,.067,-.01][i])
    }
    ficus(-10.173,-5.038,1.05)
    ficus(-7.044,-4.951,.975)
  }else{
    meeting()
    ficus(10.18,-4.937,.94)
    ficus(7.038,-4.836,1.047)
    ficus(10.248,4.97,.872)
  }
}
