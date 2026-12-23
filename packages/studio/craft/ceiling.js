// Trades Hall, Glasgow. Hall planner metres, the July 2026 ceiling survey.
// The stepped avodire field, its half coffers and pendant surrounds follow
// the reflected ceiling plan. The bell and spherical cap follow HALL_DOME.
const {PI,sin,cos,sqrt,abs,max,min}=Math
const pitch=1.0235, rowStep=.894, L=10.5675,W=5.295
const roseX=6.5*pitch, roseZ=3*rowStep
const full=2*PI, N=14*12, sector=full/14, h3=sqrt(3)/2
const Y=6.738
const ring=(r,y,t,x=0,z=0)=>[x+r*cos(t),y,z+r*sin(t)]
const wax=0xc28c51,avodire=0xcda16a, lightwood=0xe6bf82,amber=0xb77e41
const nut=0x8e592f,inner=0x603617,bronze=0x91612e, gold=0xdbab57, highlight=0xffdc89
const gilt='brass',wood='oak',stone='plaster',arms='ceiling-heraldry.webp'
const power=(n,a=.09)=>1+a*(.48*sin(n*1.3124)+.52*cos(n*13.811))
const tint=(c,s)=>((min(255,Math.round((c>>16)*s)))<<16)+(min(255,Math.round((c>>8&255)*s))<<8)+min(255,Math.round((c&255)*s))

export function build(T,b,d) {
  b.wall(0,0)
  const groups=new Map(),inks=new Map()
  // Raised fillets have sharp normals, the curvature of the dome is smooth.
  // The UV charts are needed only on the painted heraldic surfaces.
  function face(points,c,kind=wood,light=null,st=null,smooth=null) {
    const key=st?arms:kind
    if(!groups.has(key))groups.set(key,{v:[],col:[],ix:[],uv:[],norm:[],kind})
    if(!inks.has(c))inks.set(c,new T.Color(c))
    const colour=inks.get(c),{v,col,ix,uv,norm}=groups.get(key)
    const start=v.length/3
    let flat
    if(!smooth){
      const [a,q,r]=points
      const u=q[0]-a[0],v=q[1]-a[1],w=q[2]-a[2]
      const x=r[0]-a[0],y=r[1]-a[1],z=r[2]-a[2]
      const nx=v*z-w*y,ny=w*x-u*z,nz=u*y-v*x
      const length=Math.hypot(nx,ny,nz)
      flat=[nx/length,ny/length,nz/length]
    }
    for(let j=0;j<points.length;j++){
      const pt=points[j],gain=light?.[j]??1
      v.push(...pt)
      col.push(colour.r*gain,colour.g*gain,colour.b*gain)
      uv.push(...(st?st[j]:[pt[0],pt[2]]))
      norm.push(...(smooth?smooth[j]:flat))
    }
    ix.push(start,start+1,start+2)
    if(points.length===4)ix.push(start,start+2,start+3)
  }
  function finish(){
    for(const [key,{v,col,ix,uv,norm,kind}] of groups){
      const g=new T.BufferGeometry()
      for(const [name,a,count] of [['position',v,3],['normal',norm,3],['uv',uv,2],['color',col,3]])
        g.setAttribute(name,new T.Float32BufferAttribute(a,count))
      g.setIndex(ix)
      if(key===arms)b.add(g,0xffffff,kind,null,arms)
      else b.geo(g,0xffffff,kind)
    }
  }
  // All outlines run from +X towards +Z, their undersides face the room.
  function join(a,q,c,m=wood,s=null) {
    for(let j=0;j<a.length;j++){
      const k=(j+1)%a.length
      face([a[j],a[k],q[k],q[j]],c,m,s)
    }
  }
  function centre(a,c,k=1,mid=null) {
    const pivot=mid??[0,1,2].map(i=>a.reduce((s,v)=>s+v[i],0)/a.length)
    for(let j=0;j<a.length;j++)
      face([a[j],a[(j+1)%a.length],pivot],c,wood,[k,k,1.078])
  }
  function lathe(profile,count=N,x=0,z=0) {
    const azimuths=Array.from({length:count},(_,i)=>i*full/count)
    let last,priorR,priorY
    for(const [r,y,c,m] of profile) {
      const current=azimuths.map(t=>ring(r,y,t,x,z))
      if(last){
        // Soft around the axis but preserve each change of the profile.
        const dr=r-priorR,dh=y-priorY,n=Math.hypot(dr,dh)
        const normals=azimuths.map(t=>[-dh*cos(t)/n,dr/n,-dh*sin(t)/n])
        for(let i=0;i<count;i++){
          const k=(i+1)%count
          face([last[i],last[k],current[k],current[i]],c,m,null,null,
            [normals[i],normals[k],normals[k],normals[i]])
        }
      }
      last=current
      priorR=r
      priorY=y
    }
    return last
  }
  // Sweep the fine twisted-wire moulding as one contiguous tube per curl.
  function wire(points) {
    const bend=new T.CatmullRomCurve3(points.map(p=>new T.Vector3(...p)))
    b.geo(new T.TubeGeometry(bend,points.length-1,.009,5,false),gold,gilt)
  }
  function reveal(sequence,outline) {
    let last
    for(const [r,y,c,m] of sequence) {
      const next=outline(r,y)
      if(last)join(last,next,c,m)
      last=next
    }
    return last
  }
  function polygon(x,z,n=6){
    return (r,y)=>Array.from({length:n},(_,i)=>ring(r,y,i*full/n,x,z))
  }
  function panelWithOculus(boundary,rad,y,c) {
    const contour=new T.Shape(boundary.map(([x,,z])=>new T.Vector2(x,z)))
    const hole=Array.from({length:N},(_,i)=>new T.Vector2(rad*cos(i*full/N),rad*sin(i*full/N)))
    contour.holes.push(new T.Path(hole))
    b.geo(new T.ShapeGeometry(contour).rotateX(PI/2).translate(0,y,0),c,wood)
  }
  const rect=(u,y)=>[[-L+u,y,-W+u],[L-u,y,-W+u],[L-u,y,W-u],[-L+u,y,W-u]]
  panelWithOculus(rect(.30,Y),3.32,Y,0xb88a55)
  reveal([[0,6.70],[.03,6.69,nut],[.051,6.684,amber],[.065,6.682,gold,gilt],
    [.073,6.691,bronze,gilt],[.089,6.71,lightwood],[.122,6.724,wax],[.278,6.724,avodire],
    [.289,6.718,amber],[.296,6.716,gold,gilt],[.300,Y,inner]],rect)

  // The lattice is interrupted by a half cell on the two short sides,
  // short trapezoids alongside the fixture surrounds and at the dome.
  function coffer(col,row,clipX=0,clipZ=0){
    const x=col*pitch,z=row*rowStep
    const variation=power(11.75*col+row)
    const outline=(r,y)=>{
      const e=h3*r
      const dl=(.485-r)*h3
      const a=(clipX ? .025 : .031)+dl
      let plan
      if(clipX){
        plan=[[r,0],[r/2,e],[a,e],[a,-e],[r/2,-e]]
        if(clipX<0)plan=plan.reverse().map(([x,z])=>[-x,z])
      }else if(clipZ) {
        const l=r-a/sqrt(3)
        plan=[[l,a],[r/2,e],[-r/2,e],[-l,a]]
        if(clipZ<0)plan=plan.reverse().map(([x,z])=>[x,-z])
      }else return polygon(x,z)(r,y)
      return plan.map(([u,v])=>[x+u,y,z+v])
    }
    const cap=reveal([
      [.485,Y],[.479,6.722,nut],[.473,6.708,bronze,gilt],
      [.468,6.702,gold,gilt],[.461,6.701,highlight,gilt],[.455,6.708,0xc59343,gilt],
      [.442,6.714,amber],[.414,6.714,tint(avodire,variation)],
      [.399,6.708,lightwood],[.39,6.700,0xd4a165],[.381,6.702,0xd7a55b,gilt],
      [.372,6.707,amber],[.352,6.716,0x99622f],[.338,6.727,0x794624],
      [.330,6.73,0xab7947],
    ],outline)
    centre(cap,tint(0xd3a870,variation),.78)
  }
  for(let row=-5;row<=5;row++) {
    const j=abs(row)
    for(let col=j%2?-10:-9.5;col<=10;col++){
      const i=abs(col)
      if(i<[4.5,4,3.5,3,0,0][j])continue
      if(j===3&&(i===6||i===7))continue
      let cutZ=0
      if(j===4&&(i===6.5||i<=1.5))cutZ=Math.sign(row)
      if(j===2&&i===6.5)cutZ=-Math.sign(row)
      coffer(col,row,i===10?-Math.sign(col):0,cutZ)
    }
  }
  // Triangular veneer slips remain between the hexagons. Their long edges
  // form the fine straight joints visible between rows in the orthophoto.
  const gauge=(x,z)=>max(abs(x)+abs(z)/sqrt(3),abs(z)/h3)
  for(let row=-5;row<=5;row++)for(let k=abs(row)%2?-9:-9.5;k<=9.5;k++){
    const x=k*pitch,z=row*rowStep
    for(const sign of [-1,1]){
      const y=6.735,l=.243,h=rowStep*.5+.003
      const a=[x-sign*l,y,z+sign*h], q=[x+sign*l,y,z+sign*h], c=[x,y,z+sign*(rowStep-.016)]
      const vertices=[a,q,c]
      const overlaps=vertices.some(([u,,v])=>
        abs(v)>W-.34||gauge(u,v)<4.066||gauge(abs(u)-roseX,abs(v)-roseZ)<1.026)
      if(overlaps)continue
      face(vertices,tint(0xb98e5d,power(29*row+sign*3*k,.062)),wood,[.80,.83,1.07])
      face([[a[0],y,a[2]-sign*.004],[q[0],y,q[2]-sign*.004],q,a],0x935f33)
    }
  }
  // Four pendant seats. The canopy and chain are supplied by the fitting.
  for(const x of [-roseX,roseX])for(const z of [-roseZ,roseZ]){
    const cap=reveal([[1.022,Y],[1.016,6.708,inner],[.992,6.707,0x85522b],
      [.972,6.713,amber],[.958,6.703,nut],[.936,6.695,0xb77a3c],
      [.916,6.689,wax],[.898,6.690,0x885129],[.874,6.700,nut],
      [.821,6.705,0xad733e],[.791,6.706,inner],[.774,6.696,amber],
      [.756,6.686,bronze,gilt],[.745,6.684,highlight,gilt],[.733,6.688,gold,gilt],
      [.716,6.700,nut],[.698,6.706,0x87552e],[.68,6.709,0x7b4320]
    ],polygon(x,z))
    centre(cap,0x956032,.84)
    const disc=lathe([[.462,6.707],[.453,6.696,inner],[.443,6.692,amber],
      [.436,6.695,0x946333],[.418,6.702,wax],[.227,6.702,0xb47a3c],
      [.206,6.694,nut],[.193,6.680,bronze,gilt],[.181,6.678,highlight,gilt],
      [.171,6.683,gold,gilt],[.155,6.693,0x8d5423],[.147,6.695,gold,gilt],
      [.126,6.698,bronze,gilt],[.115,6.700,nut]],48,x,z)
    centre(disc,0xb58b43)
    const u0=x+Math.sign(x)*.565
    b.rod([u0,6.706,z],[u0,6.682,z],.032,bronze,gilt,10,.027)
    b.ball([u0,6.681,z],[.02,.009,.02],gold,gilt,8)
    // The two small white fittings visible on diagonally opposite roses.
    if(x*z>0) {
      const u=x+Math.sign(x)*.264,v=z+.497
      b.rod([u,6.698,v],[u,6.670,v],.060,0xd9c7ab,stone,24,.056)
      b.rod([u,6.669,v],[u,6.656,v],.049,0xf3e3c6,stone,24,.039)
    }
  }

  // Hexagonal frame, spandrels and gilt arris. Leave the centre open all
  // the way up to the plate. One uninterrupted circle of 168 shared chords.
  const frame=reveal([[4.062,Y],[4.053,6.705,inner],[4.032,6.691,nut],
    [4.013,6.688,wax],[4.002,6.693,gold,gilt],[3.996,6.697,bronze,gilt],
    [3.98,6.707,0x734327],[3.966,6.705,0xcf9b52],
    [3.94,6.696,gold,gilt],[3.929,6.70,0xb7803b],[3.919,6.72,nut]],polygon(0,0))
  panelWithOculus(frame,3.32,6.72,0xb37e42)
  lathe([[3.32,6.72],[3.32,6.70,nut],[3.355,6.694,0x6e4223],
    [3.375,6.682,amber],[3.381,6.670,bronze,gilt],[3.382,6.659,gold,gilt],
    [3.374,6.639,highlight,gilt],[3.361,6.627,gold,gilt],
    [3.34,6.620,0xf2c267,gilt],[3.321,6.624,gold,gilt],
    [3.302,6.64,bronze,gilt],[3.294,6.65,0x713c1c],[3.29,6.662,gold,gilt],
    [3.288,6.685,0xac6a30],[3.297,6.696,0xf4c878,gilt],
    [3.302,6.716,nut],[3.308,6.751,wax],[3.308,6.77,gold,gilt],
    [3.304,6.781,highlight,gilt],[3.304,6.791,bronze,gilt]])

  // As seen from the centre facing +X, proceeding towards +Z. The first
  // device straddles the seam of the surveyed dome orthophoto. The shields
  // and legends come from the house's fourteen Incorporation marks.
  const tile=(j,u,v)=>[((j%7)*512+u)/3584,1-(Math.floor(j/7)*448+v)/896]
  for(let j=0;j<14;j++) {
    const u0=sector*j
    for(let k=0;k<12;k++){
      const a=u0+(k-6)*full/N,t=a+full/N
      const uv=(dk,h)=>tile(j,1+510*(k+dk)/12,h?407:435)
      face([ring(3.304,6.791,a),ring(3.304,6.791,t),ring(3.304,6.863,t),ring(3.304,6.863,a)],
        0xffedcd,stone,[.85,.85,1,1],[uv(0,0),uv(1,0),uv(1,1),uv(0,1)])
    }
  }
  const capY=r=>5.371+sqrt(3.67**2-r**2)
  const rise=capY(2.95)-6.7
  const cove=[[3.304,6.863],[3.303,6.874,bronze,gilt],[3.296,6.882,highlight,gilt],
    [3.297,6.895,gold,gilt],[3.308,6.903,nut]]
  for(const [theta,c,m] of [
    [.275,0x79502c],[.30,amber],[.34,wax],[.50,avodire],
    [.63,0xc99658],[.68,amber],[.698,nut],[.71,bronze,gilt],[.728,gold,gilt],
    [.739,highlight,gilt],[.756,nut],[.821,0xb5884e],[.94,0xd6b584],
    [1.05,0xd3b68c],[1.17,0xc7ad83],[1.31,0xc6b089],[1.45,0xc1a780],[PI/2,0xb79a74]
  ])cove.push([2.95+.37*cos(theta),6.7+rise*sin(theta),c,m])
  lathe(cove)

  // Fourteen spherical segments. A projecting fillet on either side defines
  // each broad panel against the more muted timber rib. The first and last
  // rows feather into the exact circles of the cove and crown ring.
  const panelSteps=[
    [-.5],[-5/12,0xa68c68],[-4/12,0xc3a77d],
    [-.323,0x78482b],[-.315,0x98602f],[-.306,0xd3a15d,gilt],
    [-.30,0xd5a264],[-.25,0xb98854],[-2/12,0xcb985f],[-1/12,0xd7a76f],
    [0,0xd9a970],[1/12,0xd9a970],[2/12,0xd7a76f],[.25,0xcb985f],[.3,0xb98854],
    [.306,0xd5a264],[.315,0xd3a15d,gilt],[.323,0x98602f],[4/12,0x78482b],
    [5/12,0xc3a77d],[.5,0xa68c68]
  ]
  const radialSteps=[2.95,2.938,2.923,2.902,2.85,2.79,2.69,2.59,2.49,2.39,
    2.28,2.17,2.06,1.95,1.84,1.73,1.62,1.51,1.4,1.31,1.256,1.226,1.21,1.2]
  for(let j=0;j<14;j++){
    let prev
    for(let ri=0;ri<radialSteps.length;ri++){
      const r=radialSteps[ri],y=capY(r)
      const rd=radialSteps.length-1-ri, margin=min(ri,rd)
      const next=panelSteps.map(([q])=>{
        const t=sector*(j+q),s=abs(q)
        const offset=s>=1/3?0:s>=.323 ? .005:s>=.306 ? .026:.017
        const drop=offset*min(1,margin*.5)
        // Match the polygon chords, including extra vertices of the fillet.
        let p=ring(r-drop*r/3.67,y-drop*(y-5.371)/3.67,t)
        if(margin===0){
          const a=Math.floor(q*12)/12, k=(q-a)*12
          const l=ring(r,y,sector*(j+a)),h=ring(r,y,sector*(j+a+1/12))
          p=l.map((v,i)=>v+(h[i]-v)*k)
        }
        return {p,n:[-r*cos(t)/3.67,-(y-5.371)/3.67,-r*sin(t)/3.67]}
      })
      if(prev)for(let k=1;k<next.length;k++){
        const [q,c,m]=panelSteps[k],strip=[prev[k-1],prev[k],next[k],next[k-1]]
        const rim=abs((q+panelSteps[k-1][0])*.5)
        const glow=(i)=>.73+.27*min(1,min(i,radialSteps.length-1-i)*.37)
        const normal=rim>.3&&rim<.334?null:strip.map(v=>v.n)
        const paint=rim<=.3?0xd9a970:rim>=1/3?0xc3aa87:c
        const shade=q=>rim<=.3 ? 1-.29*(abs(q)/.3)**4 : rim>=1/3 ? .91-.15*cos((abs(q)-1/3)*6*PI) : 1
        const l=shade(panelSteps[k-1][0]),h=shade(q)
        face(strip.map(v=>v.p),tint(paint,power(j,.038)),m,
          [l*glow(ri-1),h*glow(ri-1),h*glow(ri),l*glow(ri)],null,normal)
      }
      prev=next
    }
  }

  // The raised ring catches the indirect light. The central timber plate is
  // hung 180 mm below the high point and terminates the great pendant.
  lathe([[1.20,capY(1.2)],[1.186,8.840,inner],[1.17,8.818,nut],
    [1.153,8.814,gold,gilt],[1.14,8.826,highlight,gilt],[1.13,8.854,0x8b5429],
    [1.119,8.879,0xc9995c],[1.097,8.893,0xf3e5c7,stone],
    [1.053,8.909,0xfff0cc,stone],[1.024,8.917,0xdab78b,stone],
    [1.002,8.924,0xa06c42],[.991,8.93,gold,gilt],[.98,8.93,amber],
    [.917,8.911,0xfbe4ba,stone],[.88,8.89,0xffedc6,stone],
    [.87,8.86,0xffdda2,stone],[.861,8.821,0xffedc3,stone],
    [.862,8.79,0xffe3af,stone],[.86,8.77,0x995420],
    [.846,8.756,0xd79d55,gilt],[.838,8.753,gold,gilt],[.82,8.75,0x844527]])
  for(let j=0;j<N;j++){
    const a=j*full/N,t=(j+1)*full/N
    const tone=tint(0x945029,power(Math.floor(j/12),.165))
    face([ring(.82,8.75,a),ring(.82,8.75,t),ring(.101,8.75,t),ring(.101,8.75,a)],
      tone,wood,[j%12===0 ? .69:1,j%12===11 ? .69:1,.6,.6])
    face([ring(.101,8.75,a),ring(.101,8.75,t),[0,8.75,0]],inner)
  }

  // Fourteen coloured escutcheons with separate burnished surrounds,
  // paired gilded leaves and the two additional crests seen in the scan.
  for(let j=0;j<14;j++){
    const t=j*sector,cx=cos(t),cz=sin(t)
    const locate=(u,v,p)=> {
      const radius=3.134-.45*v-p
      return [radius*cx-u*cz,7.204+v,radius*cz+u*cx]
    }
    const gardener=j===1
    const uvShape=gardener?
      [[279,10],[59,10],[59,195],[66,235],[78,255],[100,281],[133,307],[169,325],
       [206,305],[240,278],[255,258],[270,230],[279,192]]:
      [[249,69],[73,69],[73,194],[81,207],[102,230],[123,248],[142,260],[161,271],
       [181,260],[202,246],[222,228],[239,208],[249,194]]
    const points=uvShape.map(([px,py])=>gardener?[(px-169)*.00174,(167-py)*.00169]:
      [(px-161)*.00215,(170-py)*.00256])
    const around=(s,depth)=>points.map(([u,v])=>locate(s*u,s*v,depth))
    const rim=reveal([[1.12,-.077],[1.12,-.004,0x6b3615],[1.114,.006,bronze,gilt],
      [1.09,.02,gold,gilt],[1.054,.024,highlight,gilt],[1.034,.021,gold,gilt],
      [1.012,.013,bronze,gilt],[1,.012,0x784623]],around)
    const ink=uvShape.map(([x,y])=>tile(j,x+96,y))
    for(let k=0;k<rim.length;k++){
      const l=(k+1)%rim.length
      face([rim[k],rim[l],locate(0,0,.012)],0xfbe6bb,stone,
        [.70,.70,1.04],[ink[k],ink[l],tile(j,gardener?265:257,gardener?167:170)])
    }
    for(const side of [-1,1]){
      // A succession of overlapping flutes, each with a folded midrib.
      const stem=[]
      for(let n=0;n<=14;n++){
        const f=n/14, x=.149+.081*sin(f*PI*.79)
        stem.push(locate(side*x,-.23+.49*f,.009))
        if(n===14)continue
        const leaf=(u,v,w)=>locate(side*(x+u),-.23+.49*f+v,w)
        const leafTip=leaf(.062,.077,.021)
        const pts=[leaf(-.014,0,.007),leaf(.037,.002,.014),leaf(.056,.028,.025),
          leafTip,leaf(.016,.056,.017),leaf(-.007,.038,.009)]
        const peak=leaf(.028,.036,.037)
        for(let k=0;k<6;k++){
          const a=pts[k],q=pts[(k+1)%6]
          face(side===1?[a,q,peak]:[q,a,peak],[bronze,0xd39b4e,gold,highlight,0xe7b967,0xb98335][k],gilt)
        }
      }
      wire(stem)
      const curl=[]
      for(let k=0;k<=10;k++){
        const a=k*.23*PI-PI/2,r=.036-.0027*k
        curl.push(locate(side*(.188+.89*r*cos(a)),-.22+r*sin(a),.031))
      }
      wire(curl)
      b.ball(locate(side*.184,-.22,.033),[.013,.014,.013],highlight,gilt,7)
    }
    if(j===8||j===10) {
      // Extra gilt crest above the Cordiners and Hammermen panels.
      const peak=(u,v,z)=>{
        const r=3.005-.82*v-z
        return [r*cx-u*cz,7.449+v,r*cz+u*cx]
      }
      face([peak(-.117,0,0),peak(.117,0,0),peak(.079,.235,0),peak(-.079,.235,0)],0xb38c52)
      for(const side of [-1,1])
        b.rod(peak(side*.117,0,.006),peak(side*.079,.235,.006),.009,gold,gilt,6)
      b.rod(peak(-.086,.233,.005),peak(.086,.233,.005),.013,gold,gilt,7)
      b.ball(peak(0,.127,.014),[.044,.046,.044],bronze,gilt,9)
      b.ball(peak(0,.165,.031),[.026,.035,.026],gold,gilt,9)
    }
  }
  finish()
}

