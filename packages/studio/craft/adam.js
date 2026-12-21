// Robert Adam Room. All tuple literals below are in the local metric survey frame,
// lower floor = 0. The street is at -z, the two columns at +z. Vertices follow
// robert-adam-room.room.json in order, including the small returns by the doors.
export function build(T,b,d) {
  const X=8.475, Z=4.923, F=d.floor, UP=.594, tau=2*Math.PI
  const P=(x,y,z)=>[X+x,F+y,Z+z]
  const V=d.path.map(([x,z])=>[+(x-X).toFixed(4),+(z-Z).toFixed(4)])
  const end=i=>V[(i+V.length)%V.length]
  const cream=0xf0e6d5, milk=0xf8f2e8, ivory=0xf5ecdb, parchment=0xe4d8c4
  const chalk=0xf2ede2, groove=0xbbae9a, pewter=0x918e81, white=0xfff8e8
  const walnut=0x572f20, warm=0x7c4529, edge=0xa46839, brown=0x3b2119, deep=0x2e1b18
  const gold=0xd2a65a, gilt=0xe6c67b, bronze=0xa67a41, steel=0xb9b5aa, black=0x3b3932
  const wood='wood', oak='oak', brass='brass', metal='darkmetal', glass='glass'
  let seed=1978
  const rnd=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296)
  const box=(x,y,z,w,h,t,c,m,a=0)=>b.box(P(x,y,z),[w,h,t],c,m,a)
  const rod=(x,y,z,h,r,c,m,n=12,R=r)=>b.rod(P(x,y,z),P(x,y+h,z),r,c,m,n,R)
  // A wall-relative basis. Local x is to the right when facing this elevation,
  // local +z into the room. Reuse the basis for mitred profiles and all fixtures.
  function axis(a,e) {
    const dx=e[0]-a[0],dz=e[1]-a[1],w=Math.hypot(dx,dz),u=dx/w,v=dz/w
    const angle=Math.atan2(-v,u)
    const at=(x,y,z)=>P(a[0]+u*x-v*z,y,a[1]+v*x+u*z)
    const B=(x,y,z,W,H,D,c,m)=>b.box(at(x,y,z),[W,H,D],c,m,angle)
    const R=(p,q,r,c,m,n=8,r2=r)=>b.rod(at(...p),at(...q),r,c,m,n,r2)
    const TUBE=(p,r,c,m,n=8)=>b.path(p.map(q=>at(...q)),r,c,m,n)
    return {a,e,u,v,w,at,B,R,TUBE,angle}
  }
  const wall=i=>({...axis(end(i+1),end(i)),i})
  // Remove a recess, its returns and all their hardware together when
  // cutting through the front of that elevation. This also prevents
  // isolated fragments of the piers remaining in front of the steps.
  function orient(f){
    const i=f.i
    if(i<=14||i>=48&&i<=51)b.wall(0,-1)
    else if(i<=23||i>=30&&i<=35)b.wall(-1,0)
    else if(i<=29||i<=43||i>=52&&i<=59)b.wall(0,1)
    else if(i<=47||i>=60)b.wall(1,0)
    else b.wall(f.v,-f.u)
  }
  // Submit quads as separate faces to preserve sharp arrises.
  function faces(quads,c,m) {
    const pos=[],uv=[],idx=[],colors=[]
    for(const q of quads){
      const n=pos.length/3
      for(let i=0;i<q.length;i++){
        pos.push(...q[i]); uv.push(i===1||i===2?1:0,i>1?1:0)
        if(q[i].tint)colors.push(...q[i].tint)
      }
      for(let j=1;j<q.length-1;j++)idx.push(n,n+j,n+j+1)
    }
    if(!pos.length)return
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(pos,3))
    g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
    if(colors.length===pos.length)g.setAttribute('color',new T.Float32BufferAttribute(colors,3))
    g.setIndex(idx);g.computeVertexNormals()
    b.geo(g,c,m)
  }
  function mitre(f,g) {return (f.v*g.u-f.u*g.v)/Math.max(.3,1+f.u*g.u+f.v*g.v)}
  function strip(f,l,r,y,h,z,t,c,m) {
    if(r-l<.0001||h<.0001||t<.0001)return
    const corners=d=>{
      const a=l+(l===0?f.left*d:0),b=r+(r===f.w?f.right*d:0)
      const i=Math.min(a,(a+b)*.5-.0001),j=Math.max(b,(a+b)*.5+.0001)
      return [f.at(i,y,d),f.at(j,y,d),f.at(j,y+h,d),f.at(i,y+h,d)]
    }
    const [a,b1,e,d]=corners(z+t),[A,B,E,D]=corners(z)
    faces([[a,b1,e,d],[B,A,D,E],[A,a,d,D],[b1,B,E,e],[d,e,E,D],[A,B,b1,a]],c,m)
  }
  function trim(f,l,r,base,profile) {
    for(const [y,h,d,c,m] of profile)strip(f,l,r,base+y,h,0,d,c,m)
  }
  // Profile through the dark moulded timber skirting and the enamel skirting
  // in the upper room. Slight colour breaks give the narrow quirks a shadow.
  const skirt=[
    [.001,.022,.049,deep,oak],[.023,.031,.043,walnut,oak],[.054,.009,.039,warm,oak],
    [.063,.14,.028,walnut,oak],[.203,.009,.032,brown,oak],[.212,.016,.042,warm,oak],
    [.228,.008,.046,edge,oak],[.236,.021,.034,walnut,oak],[.257,.01,.028,warm,oak],
    [.267,.012,.018,edge,oak]
  ]
  const enamel=[[0,.012,.021,groove],[.012,.075,.017,ivory],[.087,.012,.02,milk]]
  const crown=[
    [-.22,.012,.018,groove],[-.208,.012,.031,ivory],[-.196,.022,.039,milk],
    [-.174,.086,.034,parchment],[-.088,.015,.047,cream],[-.073,.009,.054,groove],
    [-.064,.018,.065,milk],[-.046,.015,.084,ivory],[-.031,.031,.113,milk]
  ]
  const fillet=[[-.065,.009,.014,parchment],[-.056,.024,.02,ivory],[-.032,.032,.039,milk]]
  function panel(f,x,y,z,w,h,k,c,m=wood,open=false,depth=.012){
    const {B}=f
    for(const a of [-1,1]) B(x+a*(w-k)/2,y-(open?k/2:0),z,k,h-(open?k:2*k),depth,c,m)
    B(x,y+(h-k)/2,z,w,k,depth,c,m===wood?oak:m)
    if(!open)B(x,y-(h-k)/2,z,w,k,depth,c,m===wood?oak:m)
  }
  function wiredFrame(f,x,bottom,w,h,z=0,span=.14) {
    const widths=[.009,.023,.012,.024,.045,.012,.015]
    const depths=[.038,.048,.033,.029,.02,.031,.041]
    const colors=[brown,warm,edge,walnut,warm,brown,edge]
    let inset=0
    widths.forEach((v,i)=>{
      const k=v*span/.14, t=depths[i]
      panel(f,x,bottom+(h+inset+k)/2,z+t/2,w+2*(inset+k),h+inset+k,k,colors[i],wood,true,t)
      inset+=k
    })
  }
  function socket(f,x,y,z=0,dark=false){
    f.B(x,y,z+.004,.146,.075,.01,dark?brown:groove)
    f.B(x,y,z+.011,.14,.068,.009,dark?gold:milk,dark?brass:undefined)
    for(const a of [-1,1]){
      const q=x+a*.034
      f.B(q,y,z+.018,.042,.041,.006,dark?black:parchment)
      for(const [i,j] of [[0,.009],[-.011,-.008],[.011,-.008]])f.B(q+i,y+j,z+.022,.005,.009,.003,black)
    }
  }
  function grill(f,x,y,z,w,h,n=9) {
    f.B(x,y,z+.004,w,h,.011,0x514a41,metal)
    panel(f,x,y,z+.013,w+.019,h+.019,.013,ivory,'plaster',false,.01)
    for(let i=0;i<n;i++)f.B(x,y-h/2+(i+.5)*h/n,z+.015,w-.005,h/n*.45,.013,0xe7dfd0,metal)
    if(w>.22)f.B(x,y,z+.021,.014,h,.011,ivory)
  }
  function sign(f,x,y,z){
    // The illuminated direction plate and two simplified raised white figures.
    const {B,R}=f
    B(x,y,z+.016,.365,.112,.036,steel,metal)
    B(x,y,z+.037,.323,.09,.008,0x1d624c)
    const dot=(a,q)=>[x+a,y+q,z+.045]
    for(const [a,k,c,j] of [[.072,.032,.072,-.022],[.052,0,.072,-.023],[.091,0,.072,-.023],[-.083,.018,-.094,-.007],[-.094,-.007,-.074,-.026],[-.094,-.007,-.11,-.025],[-.106,.008,-.073,.01]]){
      R(dot(a,k),dot(c,j),.0048,white,'light',5)
    }
    B(x-.089,y+.026,z+.044,.01,.01,.008,white,'light')
    B(x-.116,y,z+.044,.006,.058,.006,milk)
  }
  function call(f,x,y,z){
    f.B(x,y,z+.017,.091,.09,.037,0x922a1f)
    f.B(x,y-.007,z+.038,.061,.028,.007,milk)
    f.B(x,y-.007,z+.043,.015,.008,.005,black)
  }
  function pull(f,x,y,z,h=.315,c=gold){
    const p=[[0,.001],[0,.04],[.01,.055],[.024,.06],[h-.024,.06],[h-.01,.055],[h,.04],[h,.001]]
    f.TUBE(p.map(([a,b])=>[x,y+a-h/2,z+b]),.011,c,brass)
    for(const a of [-1,1])f.R([x,y+a*h/2,z],[x,y+a*h/2,z+.009],.019,bronze,brass)
  }
  function corner(i){
    const f=wall(i)
    f.left=mitre(f,wall(i+1))
    f.right=mitre(f,wall(i-1))
    if(i===34||i===32)f.left=f.right=0
    return f
  }
  // The rounded lobby screen is a 1.052 m arc. The six short chords in the
  // rear nook are intentionally left as surveyed. They do not form a circle.
  const arc=Array.from({length:19},(_,j)=>{
    const a=j*Math.PI/36
    return [-.824+1.052*Math.sin(a),2.347-1.049*Math.cos(a)]
  })
  const plan=[...V.slice(29,33),...arc,...V.slice(35,49),[4.386,.04],[3.392,.04],...V.slice(49,54)]
  const shape=new T.Shape(plan.map(([x,z])=>new T.Vector2(x,-z)))
  const under=new T.ExtrudeGeometry(shape,{depth:UP-.009,bevelEnabled:false})
  b.wall(0,0)
  b.geo(under.rotateX(-Math.PI/2).translate(X,F+.001,Z),0x6c4028,oak)
  // The two surface atlases contain just the unoccluded materials needed
  // on the model. UVs are local to the joinery, never pinned to a camera.
  const glassAtlas='adam8-lights.webp', oakAtlas='adam8-oak.webp'
  function mapped(xyz,uv,tri,c,m,name) {
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(xyz,3))
    g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
    g.setIndex(tri)
    g.computeVertexNormals()
    b.add(g,c,m,null,name)
  }
  function picture(f,x,y,z,w,h,rect,c=0xffffff,m='plaster') {
    const [a,t,r,s]=rect
    const v=[f.at(x-w/2,y-h/2,z),f.at(x+w/2,y-h/2,z),
      f.at(x+w/2,y+h/2,z),f.at(x-w/2,y+h/2,z)]
    const uv=[a/2048,1-s/1920,r/2048,1-s/1920,r/2048,1-t/1920,a/2048,1-t/1920]
    mapped(v.flat(),uv,[0,1,2,0,2,3],c,m,glassAtlas)
  }
  // Native E57 views 102 and 106 were sampled on the floor plane. Their
  // long-wavelength highlights were normalised before baking 44 strips.
  // Joint spacing measured across views 103, 106 and 117 is ~125 mm.
  // The cut lengths and lay of each individual board are reconstructed.
  function boards(outline,y,across=false,base=true){
    const plan=across?outline.map(([x,z])=>[z,x]):outline
    const tonal=[0xf9eee8,0xeddfd4,0xfffbef,0xfff6eb,0xfaf5ed,0xf6eae4,0xfff9f2]
    if(base){
      const path=new T.Shape(outline.map(([x,z])=>new T.Vector2(x,-z)))
      b.geo(new T.ShapeGeometry(path).rotateX(-Math.PI/2).translate(X,F+y-.002,Z),0x432819,oak)
    }
    function clip(src,limit,side){
      const dst=[]
      for(let i=0;i<src.length;i++){
        const a=src[i],b=src[(i+1)%src.length]
        if(side*(a[1]-limit)>=0)dst.push(a)
        if((a[1]-limit)*(b[1]-limit)<0)
          dst.push([a[0]+(b[0]-a[0])*(limit-a[1])/(b[1]-a[1]),limit])
      }
      return dst
    }
    const cuts=plan.map(p=>p[0]), zs=plan.map(p=>p[1])
    const west=Math.min(...cuts),east=Math.max(...cuts),north=Math.max(...zs),south=Math.min(...zs)
    const pitch=.125, xstart=across?west-.014:Math.floor((west+.016)/pitch)*pitch-.016
    const bucket=tonal.map(()=>({xyz:[],uv:[],tri:[]}))
    for(let x=xstart;x<east;x+=pitch){
      const a=Math.max(west,x+.00086),q=Math.min(east,x+pitch-.00086)
      if(q-a<.0001)continue
      const col=[...new Set([a,...cuts.filter(s=>s>a&&s<q),q])].sort((a,b)=>a-b)
      const grades=[]
      for(let z=south-rnd()*1.18;z<north;){
        const e=z+.973+rnd()*.435
        const board=Math.floor(rnd()*44)
        grades.push([z+.0011,e-.0011,bucket[Math.floor(rnd()*tonal.length)],
          board%22,Math.floor(board/22),rnd()<.5,rnd()<.5])
        z=e
      }
      for(let i=1;i<col.length;i++){
        const l=col[i-1],r=col[i],mid=(l+r)/2
        if(r-l<.00005)continue
        const hits=[]
        for(let n=0;n<plan.length;n++){
          const [x0,z0]=plan[n],[x1,z1]=plan[(n+1)%plan.length]
          if((x0-mid)*(x1-mid)<0){
            const z=u=>z0+(z1-z0)*(u-x0)/(x1-x0)
            hits.push([z(l),z(r),z(mid)])
          }
        }
        hits.sort((i,j)=>i[2]-j[2])
        for(let j=1;j<hits.length;j+=2){
          const [s,t]=hits[j-1],[u,v]=hits[j]
          for(const [z0,z1,{xyz,tri,uv},ix,iy,mx,my] of grades){
            const poly=clip(clip([[l,s],[l,u],[r,v],[r,t]],z0,1),z1,-1)
              .filter(([x,z],j,p)=>{
                const q=p[(j+1)%p.length]
                return Math.abs(q[0]-x)+Math.abs(q[1]-z)>.000004
              })
            if(poly.length<3)continue
            if(across)poly.reverse()
            const off=xyz.length/3
            for(const [px,pz] of poly){
              xyz.push(...(across?P(pz,y,px):P(px,y,pz)))
              const su=.043+.914*(px-x)/pitch,sv=.009+.982*(pz-z0)/1.425
              uv.push((ix+(mx?1-su:su))/22,1-(iy+(my?1-sv:sv))/2)
            }
            for(let k=1;k<poly.length-1;k++)tri.push(off,off+k,off+k+1)
          }
        }
      }
    }
    bucket.forEach(({xyz,uv,tri},i)=>{if(tri.length)mapped(xyz,uv,tri,tonal[i],oak,oakAtlas)})
  }
  boards([...V.slice(0,29),...V.slice(53)],0)
  boards(plan,UP)
  // Openings as measured clear widths, with their positions tied to actual
  // wall ends, including the skew in both of the upper room's long walls.
  const apertures={
    0:[[4.926-3.146,2.26,.605,2.677]],
    6:[[1.3965,2.72,.285,2.745]],
    12:[[-3.615+4.744,2.23,.637,2.716]],
    19:[[.970,1.35,0,2.05]],
    35:[[(9.90-7.535)/(-wall(35).v),1.66,UP,2.634]],
    43:[[(5.808-3.105)/(-wall(43).u),.95,UP,2.584],[(5.808-.54)/(-wall(43).u),.94,UP,2.599]],
    61:[[.543,.71,0,2.045]]
  }
  function makeWall(f,i,y,h,thin=false){
    const {w}=f
    const upper=y===UP
    const pilaster=[2,10,26,55].includes(i)
    const paint=upper?chalk:pilaster?parchment:cream
    const t=thin?.074:.125
    const pieces=[]
    function segment(l,r){
      if(r-l<=.001)return
      if(i===63){
        strip(f,l,r,0,1.19,-t, t,cream)
        strip(f,l,r,1.19,h-1.19,-t-.165,t,cream)
        strip(f,l,r,1.17,.046,-.21,.246,milk)
        strip(f,l,r,1.144,.026,0,.024,parchment)
        strip(f,l,r,1.13,.014,0,.014,groove)
      }else strip(f,l,r,y,h-y,-t,t,paint)
      pieces.push([l,r])
    }
    let last=0
    for(const [mid,width,sill,head] of apertures[i]||[]){
      const a=mid-width/2,e=mid+width/2
      segment(last,a)
      if(sill>y){
        strip(f,a,e,y,sill-y,-t,t,cream)
        pieces.push([a,e])
      }
      strip(f,a,e,head,h-head,-t,t,paint)
      last=e
    }
    segment(last,w)
    for(const [l,r] of pieces)trim(f,l,r,y,upper?enamel:skirt)
    if(i===63){
      for(const [offset,dy,z,c] of crown)strip(f,0,w,h+offset,dy,-.165,z,c)
    }else trim(f,0,w,h,upper||[18,19,20].includes(i)?fillet:crown)
    // Narrow fluted frieze in the raised ceiling panels on the lower walls.
    if(!upper&&h>3&&w>.42){
      const n=Math.floor(w/.075)
      for(let j=0;j<n;j++){
        const u=(j+.5)*w/n
        f.B(u,h-.132,i===63?-.126:.038,.027,.064,.009,0xefe4d1)
      }
    }
  }
  const heights=[
    2.80,2.80,2.80,2.80,2.80,2.80,2.80,2.80,2.80,2.824,2.824,2.824,2.824,2.824,2.824,2.824,
    2.824,3.18,2.225,2.225,2.225,3.18,3.18,3.18,3.18,2.824,2.824,3.18,3.18,2.772,2.772,2.772,
    2.772,2.772,2.772,2.772,2.632,2.632,2.632,2.699,2.772,2.772,2.772,2.772,2.772,2.772,2.772,2.772,
    2.772,2.772,2.772,2.772,2.772,3.18,3.18,2.80,2.708,.594,2.708,2.708,3.13,3.13,3.13,3.18
  ]
  for(let i=0;i<64;i++){
    if([29,33,48,52,57].includes(i))continue
    const f=corner(i)
    orient(f)
    makeWall(f,i,i>=30&&i<=51?UP:0,heights[i],i===12||i===30||i===51)
  }
  // Build a smooth skirting, core and head through the turn, with common
  // normals for each band of the extrados.
  b.wall(-1,0)
  function curve(z,y,h,c){
    const pos=[],idx=[],uv=[]
    for(let i=0;i<arc.length;i++){
      const a=Math.PI*i/36
      for(const Y of [y,y+h]){
        pos.push(...P(arc[i][0]+z*Math.sin(a),Y,arc[i][1]-z*Math.cos(a)))
        uv.push(i/18,Y)
      }
      if(i){
        const j=2*i
        idx.push(j-2,j-1,j,j,j-1,j+1)
      }
    }
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(pos,3))
    g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
    g.setIndex(idx);g.computeVertexNormals()
    b.geo(g,c)
  }
  curve(0,UP,2.772-UP,chalk)
  for(const [y,h,z,c] of enamel)curve(z,UP+y,h,c)
  for(const [y,h,z,c] of fillet)curve(z,2.772+y,h,c)
  for(let i=1;i<arc.length;i++){
    const f=axis(arc[i],arc[i-1])
    f.left=i===18?0:-Math.tan(Math.PI/72)
    f.right=i===1?0:Math.tan(Math.PI/72)
    strip(f,0,f.w,2.753,.019,-.123,.163,milk)
  }
  // Lift landing crosses a gap between two separate parts of the wall trace.
  for(const i of [47,50]){
    const x=i===47?4.386:3.392
    const f=i===47?axis([x,.04],[x,1.493]):axis([x,1.493],[x,.04])
    f.left=f.right=0;b.wall(0,-1)
    makeWall(f,i,UP,2.574)
  }
  b.wall(0,-1)
  box(3.889,2.671,1.493,1.008,.202,.153,cream)
  box(3.889,2.581,1.555,1.02,.036,.04,milk)
  for(const x of [3.383,4.396])box(x,1.589,1.492,.061,1.99,.162,ivory)
  b.wall(0,1)
  box(3.89,.283,.036,.998,.562,.058,parchment)
  // The lower lobby casing stops at a shelf. Behind it the main wall
  // continues to the cornice, above the recess for the folded doors.
  b.wall(-1,0)
  box(-5.99,2.7,-4.801,.127,.96,1.956,cream)
  box(-5.42,2.182,-4.801,1.017,.086,1.954,cream)
  const back=axis([-5.925,-3.825],[-5.925,-5.777])
  back.left=back.right=0
  trim(back,0,back.w,3.18,crown)
  // Cabled flutes in two banks either side of a plain centre. The channels
  // are scooped in section. Their rounded ends stop short of the capital.
  function pier(i){
    const f=wall(i),{B,at,w}=f,h=heights[i]
    orient(f)
    // Groove centres are from the projected elevation profiles. Count
    // differs on the coffer pilasters. Keep the wider central tablet.
    const runs={
      2:[.08,.14,.21,.27,.34,.397,.67,.73,.8,.86,.93,1],
      10:[.05,.113,.19,.25,.32,.38,.68,.735,.8,.861,.92,.99],
      26:[.038,.108,.168,.232,.295,.36,.425,.72,.802,.868,.932,.998,1.06],
      55:[.065,.168,.232,.298,.362,.435,.72,.83,.895,.96,1.025,1.08]
    }[i]
    B(w/2,1.382,.018,w-.022,2.207,.037,ivory)
    for(const s of [-1,1]){
      const centres=runs.filter(u=>(u-w/2)*s>0)
      for(const x of centres){
        const k=.058
        B(x,1.38,.019,k-.0015,2.202,.041,ivory)
        const R=.0195,A=1.039,C=h-.287
        const q=[],t=[]
        for(let l=0;l<7;l++){
          const angle=-Math.PI/2+l*Math.PI/6
          const a=x+R*Math.sin(angle),z=.059-.014*Math.cos(angle)
          q.push(at(a,A-R*Math.cos(angle),z))
          t.push(at(a,C+R*Math.cos(angle),z))
        }
        for(let l=0;l<6;l++){
          faces([[q[l],q[l+1],t[l+1],t[l]]],[0xece1ce,0xdcd0bb,0xc7bba6,0xccc1af,0xe2d5be,0xf7efdc][l])
          faces([[q[l],at(x,A,.06),q[l+1]],[t[l+1],at(x,C,.06),t[l]]],parchment)
        }
        B(x-k*.41,(C+.278)/2,.05,k*.195,C-.278,.021,ivory)
        B(x+k*.41,(C+.278)/2,.05,k*.195,C-.278,.021,milk)
        B(x,(A+.279)/2,.048,R*2,A-.279,.017,cream)
      }
      B(w/2+s*w*.477,1.388,.032,w*.046,2.218,.063,milk)
    }
    for(const [y,dy,z,c] of [[-.306,.013,.064,groove],[-.293,.027,.073,cream],[-.266,.019,.082,milk],[-.247,.03,.088,parchment],[-.217,.015,.107,white],[-.202,.022,.119,ivory],[-.18,.084,.114,cream],[-.096,.019,.135,parchment],[-.077,.029,.153,ivory],[-.048,.048,.182,white]]){
      B(w/2,h+y+dy*.5,z/2,w+.65*z,dy,z,c)
    }
    B(w/2,.294,.036,w+.01,.031,.071,milk)
    B(w/2,.267,.041,w+.03,.031,.084,walnut,oak)
    B(w/2,.281,.045,w+.042,.01,.09,edge,oak)
    B(w/2,.125,.034,w,.223,.067,walnut,oak)
    socket(f,w/2,.135,.069,true)
    const y=h-.381
    B(w/2,y+.048,.112,.154,.086,.136,pewter,metal)
    B(w/2,y,.167,.265,.154,.118,0xccc6b8)
    B(w/2,y,.23,.249,.143,.012,0xa8a394,'fabric')
    for(let a=-5;a<=5;a++)B(w/2,y+a*.011,.238,.231,.002,.004,0xc6c1b6)
    B(w/2,y-.052,.241,.028,.007,.006,0x8b887f)
    // Side returns of the casings are also fluted along the first
    // 300 mm, visible when the model is rotated above the landing.
    for(const a of [-1,1]){
      const x=a===1?w:0
      const q=(u,y,v)=>at(x+a*v,y,-u)
      for(const u of [.068,.132,.196,.260]){
        for(let j=0;j<6;j++){
          const p=j=>[u+.021*Math.sin(j*Math.PI/6-Math.PI/2),.028-.013*Math.sin(j*Math.PI/6)]
          const [u0,v0]=p(j),[u1,v1]=p(j+1)
          faces([[q(u0,.3,v0),q(u1,.3,v1),q(u1,h-.305,v1),q(u0,h-.305,v0)]],
            [0xf5eddd,0xe2d6bc,0xd4c7b4,0xe6d9c5,0xe8dcd1,0xf4eddf][j])
        }
        B(x+a*.013,1.385,-u-.03,.028,2.16,.018,ivory)
      }
    }
    if(i===55){
      B(.60*w,1.04,.06,.055,.158,.034,steel,metal)
      f.R([.60*w,1.04,.077],[.60*w,1.04,.093],.016,black,metal)
    }
  }
  for(const i of [2,10,26,55])pier(i)
  // Close the section through each solid pier. Long inboard setbacks
  // remain open to daylight at the three street windows.
  b.wall(0,-1)
  for(const [a,e,z0,z1,h] of [[2.069,3.146,-10.248,-8.059,2.8],[-2.443,-1.408,-10.221,-8.043,2.824]]){
    const x=(a+e)/2,z=(z0+z1)/2
    box(x,h/2-.006,z,e-a-.029,h-.011,z1-z0-.027,parchment)
    box(x,h-.019,z,e-a-.18,.031,z1-z0-.18,ivory)
  }
  b.wall(0,1)
  box(2.627,1.394,-.564,1.117,2.784,1.921,cream)
  box(2.627,2.764,-.566,1.031,.04,1.794,ivory)
  // Make good the return from the inset west wall to the sill.
  b.wall(1,0)
  box(6.342,1.995,-10.932,.201,1.6,.111,cream)
  box(6.315,2.156,-3.199,.205,1.926,.103,cream)
  // Deep street reveals, three-part frosted glazing with seven pale etched
  // shields in each bay. The transoms are clear above the film line.
  // Film and street are texture samples from the opening's own glass
  // plane. The reversed letters face out towards Glassford Street.
  for(const i of [0,12]){
    const f=wall(i), {B}=f, [x,w,s,h]=apertures[i][0]
    orient(f)
    const p=i===0?.398:.413, film=i===0?2:2.04, U=i===0?0:1024
    B(x,(h+s)/2,-p-.049,w+.092,h-s,.046,parchment)
    for(const side of [-1,1]){
      B(x+side*(w+.042)/2,(s+h)/2,-p/2,.058,h-s,p,cream)
      B(x+side*(w-.034)/2,(s+h)/2,-p+.015,.068,h-s,.068,ivory)
    }
    B(x,(h+s)/2,-p-.015,w,h-s,.019,0xe9dabd)
    for(const j of [-1,0,1]){
      const W=j?.469:1.024, q=x+j*.851
      const [a,r]=[[17,221],[283,735],[800,1005]][j+1]
      picture(f,q,(film+h)/2,-p+.004,W,h-film,[U+a,3,U+r,307],0xc4ccc9,glass)
      const rect=j===-1&&i===12?[1036,324,1204,930]:[U+a,316,U+r,934]
      picture(f,q,(s+film)/2,-p+.004,W,film-s,rect,0xbcbeb7,glass)
      panel(f,q,(h+s)/2,-p+.02,W+.009,h-s,.017,0xd6cec0,'plaster',false,.018)
      panel(f,q,(h+s)/2,-p+.043,W+.026,h-s,.013,ivory,'plaster',false,.032)
      for(const k of [-1,1])B(q+k*(W/2-.013),(s+h)/2,-p+.011,.005,h-s,.012,0x918778)
    }
    for(const j of [-1,1]){
      B(x+j*.57,(s+h)/2,-p+.052,.107,h-s,.074,white)
      B(x+j*.57,(s+h)/2,-p+.093,.079,h-s,.014,ivory)
      B(x+j*.57,(s+h)/2,-p+.105,.05,h-s,.011,milk)
    }
    B(x,s-.026,-p/2+.028,w+.067,.058,p+.094,ivory)
    B(x,s-.058,.057,w+.081,.025,.061,parchment)
    B(x,s-.085,.03,w+.025,.031,.039,cream)
    B(x,s-.121,.013,w-.066,.061,.033,parchment)
    B(x,h+.065,-p*.53,w+.08,.134,p+.055,cream)
    B(x,h+.039,.191,w+.036,.081,.462,ivory)
    B(x,h+.012,.411,w+.041,.034,.041,white)
  }
  {
    const f=wall(6),{B}=f,C=f.w/2
    orient(f)
    B(C,.146,.023,f.w,.29,.054,walnut,oak)
    B(C,.284,.026,f.w,.03,.076,edge,oak)
    for(const j of [-1,0,1]){
      const x=C+j*.973,z=j?-.05:0,s=j?.303:.535,w=j?.705:.79
      if(!j){
        picture(f,x,(s+2.612)/2,z+.001,w,2.612-s,[4,963,372,1915],0xc0bdb4,glass)
        B(x,.409,.002,1.16,.236,.069,ivory)
        B(x,2.702,.012,1.16,.175,.061,ivory)
        panel(f,x,(s+2.612)/2,.023,w+.049,2.612-s+.054,.025,milk,'plaster',false,.033)
      }else{
        const v=j===1?1324:964
        picture(f,x,2.346,z,w,.798,[397,v,727,v+347],0xc4c7bd,glass)
        picture(f,x,(s+1.947)/2,z,w,1.947-s,[290,325,352,923],0xd3cfc5,glass)
        panel(f,x,(s+2.745)/2,z+.011,w+.058,2.745-s+.027,.037,milk,'plaster',false,.039)
      }
    }
    for(const a of [-1,1]){
      B(C+a*.505,1.535,.007,.202,2.492,.081,ivory)
      B(C+a*.587,1.535,.053,.037,2.492,.025,milk)
      B(C+a*1.34,1.53,-.013,.074,2.479,.093,milk)
      B(C+a*.606,1.518,.035,.006,2.389,.022,groove)
    }
    for(const h of [.532,1.685,2.063,2.452]){
      f.R([C+.553,h-.056,.057],[C+.553,h+.056,.057],.008,gold,brass,9)
      B(C+.565,h,.054,.03,.096,.005,bronze,brass)
    }
    f.R([C-.474,.92,.043],[C-.474,.92,.062],.027,bronze,brass,16)
    b.ball(f.at(C-.474,.92,.072),[.024,.024,.017],gold,brass,8)
  }
  // Panelled door to the west, and the two recessed pairs of leaves in
  // the east casing. Each rail and stile meets a separate raised field.
  function timber(f,x,w,z,hinge=1){
    const {B}=f
    B(x,1.017,z,w,2.03,.052,walnut,wood)
    for(const a of [-1,1]){
      B(x+a*(w/2-.046),1.02,z+.031,.091,2.024,.015,warm,wood)
      for(const [y,h] of [[.309,.316],[1.011,.906],[1.772,.243]]){
        const u=x+a*(w/4-.017),W=w/2-.126
        B(u,y,z+.028,W,h,.01,brown,wood)
        panel(f,u,y,z+.038,W+.029,h+.03,.013,edge,wood)
        panel(f,u,y,z+.044,W-.004,h-.004,.013,walnut,wood)
        panel(f,u,y,z+.048,W-.03,h-.03,.009,edge,wood)
        B(u,y,z+.038,W-.047,h-.048,.021,0x79472e,wood)
      }
    }
    for(const [y,h] of [[.076,.137],[.51,.078],[1.556,.151],[1.964,.114]])
      B(x,y,z+.033,w-.185,h,.015,0x693b28,oak)
    const k=x+hinge*(w/2-.053)
    B(k,.99,z+.049,.044,.137,.015,bronze,brass)
    f.R([k,1.017,z+.044],[k,1.017,z+.098],.013,bronze,brass)
    b.ball(f.at(k,1.017,z+.102),[.024,.024,.024],gold,brass,8)
    B(k,.952,z+.06,.008,.017,.005,deep)
    for(const h of [.235,1,1.846])B(x-hinge*(w/2-.004),h,z+.05,.021,.08,.013,gold,brass)
  }
  {
    const f=wall(61),{B}=f, [x,w,,h]=apertures[61][0]
    orient(f)
    for(const a of [-1,1])B(x+a*(w+.024)/2,h/2,-.071,.063,h,.141,brown,wood)
    B(x,h-.007,-.062,w,.035,.121,walnut,oak)
    // Survey view 100 shows four fields in this particular door. Give
    // each planted bead its own depth while retaining the oak figure.
    B(x,1.018,-.137,w-.007,2.03,.043,walnut,wood)
    picture(f,x,1.017,-.112,.694,2.017,[743,960,1064,1915],0xfff9f5,wood)
    for(const a of [-1,1]){
      const q=x+a*.157
      for(const [y,h] of [[.834,1.211],[1.805,.211]]){
        panel(f,q,y,-.11,.213,h,.009,brown,wood,false,.01)
        panel(f,q,y,-.105,.195,h-.018,.012,warm,wood,false,.016)
        panel(f,q,y,-.101,.171,h-.042,.005,edge,wood,false,.012)
        panel(f,q,y,-.107,.161,h-.052,.007,walnut,wood,false,.011)
      }
    }
    const u=x+.307
    f.R([u,1.008,-.11],[u,1.008,-.087],.019,bronze,brass,14)
    b.ball(f.at(u,1.008,-.076),[.019,.019,.023],gold,brass,10)
    for(const s of [.21,.88,1.796])B(x-w/2+.012,s,-.047,.012,.061,.024,bronze,brass)
    wiredFrame(f,x,0,w,h,0,.157)
    for(const y of [.463,.968])grill(f,1.37,y,.003,.673,.143,8)
    B(1.166,1.125,.013,.076,.078,.029,milk)
    B(1.166,1.125,.03,.027,.036,.006,parchment)
    f.R([1.735,2.612,.012],[1.735,2.612,.061],.055,0x8b2822,metal,12)
  }
  {
    const f=wall(19),[x,w,,h]=apertures[19][0]
    orient(f)
    wiredFrame(f,x,0,w,h,.001,.138)
    f.B(x,2.236,.008,2.016,.037,.147,walnut,oak)
    f.B(x,2.256,.018,2.053,.022,.16,edge,oak)
    sign(f,x,2.248,.091)
    call(f,1.85,1.26,.006)
    // The passage faces towards the entrance hall. Leave the centre clear.
    f.B(x,.004,-.736,w,.022,1.484,0x875335,oak)
    f.B(x,2.075,-.736,w,.055,1.41,walnut,oak)
    for(const a of [-1,1]){
      const z=-4.795+a*(w/2+.046)
      const g=a===1?axis([-6.364,z],[-4.949,z]):axis([-4.949,z],[-6.364,z])
      const along=t=>a===1?g.w-t:t
      // local +z is into the passage
      const G=axis(g.e,g.a)
      const m=t=>G.w-along(t)
      G.B(G.w/2,h/2,-.033,G.w,h,.081,walnut,wood)
      timber(G,m(.345),.664,.025,a)
      const u=m(1.045)
      G.B(u,1.035,.029,.672,2.018,.052,0x97704a,wood)
      G.B(u,1.11,.058,.532,1.633,.018,0xc4d3d1,glass)
      panel(G,u,1.11,.072,.563,1.668,.029,ivory,'plaster')
      for(const j of [-1,1])G.B(u+j*.104,1.11,.08,.014,1.63,.015,0xdfc78c,brass)
      for(const y of [.814,1.39])G.B(u,y,.08,.544,.018,.015,0xdfc78c,brass)
      pull(G,m(.8),1.032,.083,.318)
      G.R([m(.082),2.012,.031],[m(.207),2.012,.193],.01,gold,brass)
    }
  }
  // A flush cupboard pair in the short south-east return.
  {
    const f=wall(14),{B}=f
    orient(f)
    B(.718,1.214,.005,1.047,1.956,.012,groove)
    for(const a of [-1,1]){
      B(.718+a*.257,1.216,.014,.503,1.925,.016,chalk)
      pull(f,.718+a*.029,1,.021,.094,steel)
    }
  }
  for(const [i,k] of [[63,0],[15,1],[24,2],[18,3]]){
    const f=wall(i)
    orient(f)
    for(const u of [[.29,2.96,5.86],[.38,2.965],[.417,2.15],[.46]][k])socket(f,u,.136,.03,true)
    if(i===63){
      const x=1.58
      f.B(x,2.766,-.064,2.68,.135,.196,milk)
      f.B(x,2.724,.035,2.555,.033,.014,0xb3ad9f)
      f.B(x,2.715,.043,2.476,.013,.01,milk)
      f.B(x,2.76,.041,.031,.009,.012,0x99b883)
      f.B(.38,1.458,-.141,.048,.137,.056,ivory)
    }
  }
  // The two plain upper doors to the rear, with kick plates and the grille,
  // and the paired doors into the rear corridor opposite the columns.
  function door(f,ap,style){
    const {B}=f,[x,w,s,head]=ap,h=head-s,y=(head+s)/2
    B(x,y,-.067,w+.019,h,.065,0x817867,wood)
    for(const [k,c,z] of [[.082,groove,.002],[.071,ivory,.014],[.018,milk,.023]])
      panel(f,x,y+k/2,z,w+2*k,h+k,k,c,'plaster',true,.021)
    const both=style==='pair',gr=style==='grill'
    for(const a of both?[-1,1]:[1]){
      const W=both?w/2:w,q=both?x+a*w/4:x
      B(q,y,-.0215,W-.011,h-.019,.039,0xf3ecdc)
      for(const dy of [.176,1.05,h-.171])B(q+a*(W/2-.003),s+dy,.009,.015,.079,.021,steel,metal)
      if(!both){
        B(q,s+.064,.004,W-.014,.113,.012,0xb7b2a9,metal)
        B(q-W/2+.061,s+1.032,.007,.051,.189,.027,steel,metal)
        if(gr){
          B(q-W/2+.061,s+1.145,.017,.044,.073,.028,black,metal)
          pull(f,q-W/2+.062,s+.977,.024,.157,steel)
          grill(f,q,s+.24,.002,.247,.199,12)
        }else{
          B(q-W/2+.061,s+1.013,.052,.034,.068,.073,pewter,metal)
          B(q-W/2+.105,s+1.03,.079,.116,.027,.019,steel,metal)
        }
      }else pull(f,x+a*.058,s+1.15,.004,.298)
    }
    if(both)sign(f,x,head+.061,.025)
  }
  {
    const n=wall(43),e=wall(35),w=wall(44),r=wall(45)
    orient(n)
    door(n,apertures[43][0],'grill')
    door(n,apertures[43][1],'plain')
    socket(n,1.184,.828)
    orient(e);door(e,apertures[35][0],'pair')
    socket(e,3.531,.934)
    e.B(1.303,1.678,.092,.304,2.167,.189,cream)
    e.B(.765,1.028,.157,1.421,.869,.316,chalk)
    e.B(.765,1.468,.158,1.452,.031,.352,milk)
    e.B(.765,1.443,.314,1.451,.013,.039,groove)
    grill(e,.602,.747,.316,.92,.148,8)
    e.B(.602,1.488,.182,.925,.012,.142,pewter,metal)
    for(let j=-3;j<=3;j++)e.B(.602,1.495,.182+j*.019,.926,.008,.009,ivory)
    orient(w)
    w.B(4.015,1.366,.121,3.14,1.547,.254,chalk)
    w.B(4.015,2.143,.122,3.14,.036,.277,milk)
    w.B(4.015,2.111,.243,3.14,.012,.029,groove)
    for(const y of [.759,1.341])grill(w,3.04,y,.251,.996,.164,8)
    w.B(4.015,1.697,.247,3.14,.017,.029,parchment)
    socket(w,.565,.919)
    orient(r)
    call(r,1.263,1.695,.004)
    r.B(.695,1.643,.017,.936,2.029,.041,groove)
    r.B(.695,1.643,.042,.923,2.002,.045,chalk)
    panel(r,.695,1.645,.055,1.045,2.12,.064,ivory,'plaster',true)
    r.B(.311,1.631,.079,.058,.221,.029,pewter,metal)
    r.B(.311,1.602,.104,.063,.052,.044,steel,metal)
    sign(r,.697,2.694,.071)
  }
  for(const i of [35,46]){
    const f=wall(i), side=i===35?1:-1, x=i===35?f.w-1.019:.996
    orient(f)
    f.B(x,1.645,.155,1.843,1.965,.078,0xf4eddf)
    f.B(x,1.64,.197,.008,1.953,.006,parchment)
    f.B(x,2.623,.146,1.845,.022,.102,milk)
    f.B(x,1.665,.201,.079,.302,.011,bronze,brass)
    f.B(x,1.665,.209,.057,.274,.008,gold,brass)
    pull(f,x-side*.877,1.677,.202,.288)
    for(const s of [-1,1])f.B(x+s*.844,.631,.149,.042,.068,.054,black,metal)
    if(i===46)f.B(1.341,2.67,.054,2.671,.182,.115,ivory)
  }
  b.wall(0,0)
  for(const [x,z] of [[2.382,6.262],[2.358,8.83]]){
    rod(x,UP,z,2.288,.076,chalk,'plaster',24)
    rod(x,UP+.001,z,.012,.082,parchment,'plaster',24)
    rod(x,2.847,z,.014,.078,ivory,'plaster',24,.093)
    rod(x,2.861,z,.021,.093,milk,'plaster',24)
  }
  // The second opening has a low square head, with an enamel door track.
  b.wall(0,1)
  box(2.292,2.709,3.09,4.143,.121,.16,cream)
  box(2.292,2.659,3.09,4.154,.024,.176,milk)
  box(2.292,2.641,3.09,4.147,.014,.031,pewter,metal)
  for(const x of [.282,4.322]){
    box(x,1.619,3.09,.094,2.05,.152,ivory)
    box(x,1.617,3.006,.105,2.045,.019,milk)
  }
  // Wooden lining and outer face of the step opening. All the apparent
  // arcs in an equirectangular view are straight in the pinhole evidence.
  const mid=.3765
  d.lookingPanes=[]
  for(const i of [27,54]){
    const f=wall(i)
    orient(f)
    const x=f.w/2+(i===27?-.103:.103),y=1.578,W=1.425,H=2.338
    f.B(x,y,.017,W,H,.039,brown,wood)
    // Reflections are restricted to the glass rebate and the visible
    // landing-side field at survey view 112. Neither mirror images a visitor.
    const reflection=i===27?[1471,966,1188,1784]:[1944,976,1628,1785]
    picture(f,x,y,.046,W-.091,H-.093,reflection,0xd1dad9,metal)
    d.lookingPanes.push({centre:f.at(x,y,.046),normal:[-f.v,f.u],w:W-.091,h:H-.093,wall:[0,1]})
    for(const [k,n,z,c] of [[0,.029,.049,warm],[.057,.015,.053,edge],[.087,.007,.052,bronze]])
      panel(f,x,y,z,W-k,H-k,n,c,wood,false,.019)
    panel(f,x,y,.054,W-.104,H-.104,.01,0xced5cb,metal)
  }
  for(const s of [-1,1]){
    b.wall(0,1)
    box(mid+s*1.23,1.676,.567,.086,2.199,.303,warm,wood)
    box(mid+s*1.197,1.675,.599,.021,2.166,.197,0x8f572f,wood)
    box(mid+s*1.239,1.677,.722,.109,2.173,.026,edge,wood)
  }
  b.wall(0,1)
  box(mid,2.98,.47,2.4,.401,.112,cream)
  box(mid,2.748,.565,2.401,.062,.318,ivory)
  box(mid,2.761,.73,2.595,.065,.022,warm,oak)
  const portal=axis([mid,.416],[mid-1,.416])
  // The survey-97 casing profile has separate dimensions over the
  // lintel and on the jambs. Sweep it continuously through the mitres.
  const bands=[
    [0,0,0,brown],[0,0,.013,brown],[.011,.016,.03,warm],
    [.024,.035,.034,edge],[.046,.064,.021,walnut],
    [.09,.123,.024,0x88502f],[.131,.18,.045,0x915531],
    [.151,.204,.032,warm],[.151,.204,0,walnut]
  ]
  function portalRing([extra,rise,relief]){
    const w=1.1875+extra,t=2.717+rise
    return [[-w,UP],[-w,t],[w,t],[w,UP]].map(([x,y])=>portal.at(x,y,relief))
  }
  for(let i=1;i<bands.length;i++){
    const a=portalRing(bands[i-1]),b=portalRing(bands[i])
    for(let j=0;j<3;j++)
      faces([[a[j],a[j+1],b[j+1],b[j]]],bands[i][3],j===1?oak:wood)
  }
  portal.B(0,2.98,.014,2.412,.022,.024,milk)
  portal.B(0,3.128,.023,2.449,.103,.064,ivory)
  b.wall(0,0)
  for(const [x,z,width,depth,height] of [
    [.3695,-.496,2.933,.298,.146],[.381,-.198,2.402,.305,.286],
    [.381,.107,2.402,.309,.43],[.3765,.416,2.375,.048,UP]
  ]){
    const h=height
    box(x,h/2-.011,z+depth/2-(h===UP?.003:0),width,h-.025,depth-.002,0x814826,oak)
    box(x,h-.019,z+depth/2-.002,width+.003,.034,depth+.005,0x63351e,oak)
    if(h!==UP){
      const l=x-width/2,r=x+width/2
      boards([[l,z],[l,z+depth],[r,z+depth],[r,z]],h,true,false)
    }
    for(const a of [-1,1])for(let i=0;i<5;i++){
      const t=x+a*(.034+(.5*width-.076)*i/4)
      rod(t,h+.005,z+.012,.0018,.0043,bronze,brass,7)
    }
    box(x,h-.039,z-.003,width,.009,.01,brown,oak)
    box(x,h-.015,z-.005,width+.009,.03,.011,bronze,brass)
    box(x,h+.002,z+.014,width+.009,.007,.045,gold,brass)
    box(x,h+.006,z+.023,width+.003,.003,.007,gilt,brass)
    b.rod(P(x-width/2,h-.001,z-.006),P(x+width/2,h-.001,z-.006),.007,gilt,brass,8)
    if(z<-.4)for(const a of [-1,1])
      box(x+a*(width/2-.012),h+.002,z+depth/2,.028,.008,depth,gold,brass)
  }
  for(const [x,w] of [[1.7145,.265],[-.9585,.277]]){
    box(x,.206,.109,w,.412,.61,walnut,wood)
    box(x,.414,.109,w+.014,.035,.617,warm,oak)
    box(x,.391,.109,w+.007,.01,.613,edge,oak)
  }
  // The posts sit in the strips alongside the first tread. Each sloped
  // rail has a level approach, turned foot, socket and return to the jamb.
  // Positions measured from the matched west and east profile images.
  // In particular the end returns bend towards the portal at different angles.
  const rails=[
    [[1.8734,.9695,-.7277],[1.8039,.9532,-.5115],[1.6124,1.1837,.0842],
      [1.4806,1.4705,.494],[1.4731,1.6636,.5175],[1.416,1.6676,.6949]],
    [[-1.0848,.9695,-.7807],[-1.0224,.9532,-.5539],[-.838,1.1837,.0524],
      [-.7133,1.4705,.4728],[-.7129,1.6636,.5069],[-.663,1.6676,.6949]]
  ]
  for(const [k,line] of rails.entries()){
    const side=k===0?1:-1
    const path=line.map(v=>P(...v))
    b.path(path,.015,gold,brass,14)
    for(const v of path)b.ball(v,[.0154,.0154,.0154],gilt,brass,8)
    for(const [j,base] of [[0,0],[2,.43],[5,UP]]){
      const [x,h,z]=line[j]
      rod(x,base,z,h-base,.0125,gold,brass,12)
      rod(x,base,z,.009,.043,bronze,brass)
      rod(x,base+.009,z,.012,.037,gilt,brass,12,.024)
      rod(x,base+.021,z,.043,.017,gold,brass,10)
      rod(x,h-.035,z,.024,.017,gilt,brass,10)
      for(const sign of [-1,1]){
        rod(x+sign*.029,base+.012,z,.003,.003,brown,brass,6)
      }
    }
    const [X1,Y1,Z1]=line[4]
    b.rod(P(X1,Y1,Z1),P(mid+side*1.189,Y1,Z1),.014,gold,brass,12)
    b.rod(P(mid+side*1.166,Y1,Z1),P(mid+side*1.192,Y1,Z1),.043,gold,brass,16)
  }
  // Platform lift in its recorded down position, with the two differently
  // shaped gates, moving deck, control column and upper interlock.
  {
    const x=3.835
    box(x,.021,-.79,1.005,.04,1.59,black,metal)
    box(x,.068,-.79,1.027,.065,1.59,steel,metal)
    box(x,.109,-.79,.977,.016,1.566,0x666560,'fabric')
    for(const s of [-1,1]){
      const q=x+s*.49
      box(q,.514,-.798,.046,.808,1.537,0xc6c9bf,metal)
      box(q,1.105,-.788,.017,.411,1.526,0xb1c5c3,glass)
      box(q,1.321,-.788,.041,.033,1.558,0x514e46,metal)
      for(const z of [-1.555,-.013])box(q,.717,z,.043,1.246,.05,pewter,metal)
      box(q,1.148,.039,.043,1.126,.05,black,metal)
    }
    box(x,.533,-1.578,.957,.804,.044,0xb8b9b2,metal)
    box(x,1.114,-1.579,.951,.369,.015,0xaabbb9,glass)
    const rail=[]
    for(let i=0;i<=12;i++)rail.push(P(x-.5+i/12,1.292+.045*Math.sin(Math.PI*i/12),-1.582))
    b.path(rail,.014,black,metal,6)
    for(const y of [.178,.851])box(x+.48,y,-1.609,.061,.049,.017,pewter,metal)
    box(x,1.146,.033,.95,1.077,.013,0xb7cac5,glass)
    for(const y of [.636,1.693])box(x,y,.032,1.003,.049,.043,black,metal)
    box(x+.401,1.135,.071,.093,.293,.038,black,metal)
    box(x-.476,.778,-1.166,.095,1.356,.236,steel,metal)
    box(x-.417,1.186,-1.163,.029,.413,.195,pewter,metal)
    for(const h of [1.112,1.217])b.rod(P(x-.408,h,-1.162),P(x-.379,h,-1.162),.03,h>1.2?gold:black,metal,10)
  }
  // Miniature of the framed architectural elevation on the upper landing:
  // stepped gilt slip, paper mount, sandstone frontage, roof and dome.
  {
    const f=wall(49),{B,R}=f,x=.882,y=1.962
    orient(f)
    B(x,y,.024,1.185,.99,.043,walnut,wood)
    B(x,y,.052,1.137,.954,.025,0xf1deb9)
    for(const [w,h,z,t,c] of [[1.186,.998,.062,.023,bronze],[1.142,.954,.071,.021,gold],[1.106,.922,.074,.01,gilt],[1.082,.898,.071,.012,warm],[.875,.662,.068,.008,bronze]])
      panel(f,x,y,z,w,h,t,c,brass)
    B(x,y,.067,.866,.651,.005,0x99b3b9)
    for(const [a,q,w,h,c,depth] of [[0,-.206,.862,.214,0xa3957d,.07],[0,-.021,.68,.295,0xb6885d,.072],[0,.13,.706,.034,0x6a5041,.074],[0,.159,.574,.042,0x735e53,.073],[0,.18,.14,.103,0xcfb086,.075],[0,-.019,.229,.324,0xd2af81,.076]]){
      B(x+a,y+q,depth,w,h,.0015,c)
    }
    for(let i=-4;i<=4;i++){
      const q=x+.074*i
      for(const h of [-.112,.002,.085])
        B(q,y+h,.078,.033,h<0?.088:.045,.003,0x574438)
      if(Math.abs(i)<=1)B(q-.034,y-.032,.082,.011,.216,.003,0xd7bb88)
    }
    B(x,y+.116,.086,.262,.02,.004,0xe6c89e)
    B(x,y-.173,.081,.772,.013,.004,0x735744)
    R([x,y+.221,.076],[x,y+.221,.08],.059,0x536d68,'plaster',12)
    B(x,y+.279,.079,.015,.045,.003,0x554b3d)
    call(f,.088,1.616,.007)
    socket(f,1.575,1.508,.008)
    R([x,2.59,.021],[x,2.59,.06],.051,0x842e1c,metal,12)
    const p=f.at(.149,UP+.017,.128),q=f.at(.149,UP+.429,.128)
    b.rod(p,q,.079,0xa83120,metal,12)
    b.ball(q,[.078,.05,.078],0xab3721,metal,10)
    B(.149,1.091,.132,.112,.048,.063,black,metal)
    B(.149,.889,.21,.088,.092,.01,parchment)
  }
  // Variegated ficus in the surveyed pots. Fold the two halves of each
  // leaf separately, bending the terminal leaves down under their weight.
  function ficus(x,y,z,height,radius,style){
    const tall=style==='plinth', whiteBox=style==='screen',topiary=style==='nook'
    const Y=y+(tall?.323:whiteBox?.392:.276),h=height+y-Y
    if(whiteBox){
      box(x,y+.037,z,.65,.071,.407,parchment)
      box(x,y+.212,z,.741,.35,.465,ivory)
      box(x,y+.379,z,.77,.052,.498,milk)
      box(x,y+.409,z,.705,.009,.431,0x453723,'stone')
      const front=axis([x,z+.23],[x+1,z+.23])
      panel(front,0,y+.213,.003,.665,.253,.012,parchment,'plaster',false,.011)
      panel(front,0,y+.213,.007,.64,.228,.013,milk,'plaster',false,.009)
      for(const a of [-1,1]){
        box(x+a*.335,y+.203,z,.047,.355,.483,milk)
        box(x+a*.335,y+.034,z,.065,.066,.491,ivory)
      }
      box(x,y+.217,z+.236,.192,.074,.011,bronze,brass)
      box(x,y+.217,z+.244,.178,.06,.007,gold,brass)
      for(const s of [-1,1])box(x+s*.068,y+.217,z+.249,.008,.008,.009,brown)
    }else{
      const r=tall?.137:topiary?.126:.164,rz=tall?0x6d3825:0x454037
      rod(x,y,z,.022,.724*r,deep,'ceramic',14)
      rod(x,y+.022,z,Y-y-.043,.73*r,rz,'ceramic',14,r)
      rod(x,Y-.039,z,.035,r*1.032,tall?warm:0x5c5343,'ceramic',14)
      rod(x,Y-.004,z,.006,.915*r,0x31271f,'stone',12)
      if(tall)rod(x,Y-.059,z,.011,1.018*r,bronze,brass,14)
    }
    const greens=[0x435632,0x283e29,0x536735,0x788447,0x4a5d2e,0x828c4d,0x253929,0x405128,0x5a7441,0x919755,0xb5ae73]
    const leaves=greens.map(()=>[])
    function leaf(X,Y,Z,A,L,W,dy,shade){
      const c=Math.cos(A),s=Math.sin(A),tilt=rnd()*.032-.016
      const t=(u,v,w)=>P(X+u*c-w*s,Y+v,Z+u*s+w*c)
      const a=t(0,0,0),l=t(L*.48,dy*.36+.009-tilt,-W),r=t(L*.52,dy*.36+.012+tilt,W)
      const m=t(L*.47,.009+dy*.37,0),e=t(L,dy,0)
      const rim=whiteBox&&Math.sin(A*3+X+Y*11)>.14
      a.tint=[.33,.43,.37]
      m.tint=[.69,.79,.71]
      l.tint=rim?[1.85,1.46,1.65]:[.95,1,.86]
      r.tint=rim?[2.23,1.68,1.76]:[1.11,1.11,.97]
      e.tint=[1.24,1.18,.89]
      leaves[shade].push([a,l,m],[l,e,m])
      leaves[Math.min(10,shade+(rnd()<.38?1:0))].push([a,m,r],[m,e,r])
    }
    for(let j=0;j<3;j++){
      const line=[]
      for(let k=0;k<=4;k++){
        const q=j*2.09+k*1.29
        line.push(P(x+.015*Math.cos(q)+.009*k,Y+h*k*.185,z+.018*Math.sin(q)))
      }
      b.path(line,.0085,j===1?warm:0x5d4a30,wood,5)
    }
    const count=topiary?24:tall?34:29
    for(let j=0;j<count;j++){
      const a=tau*j*.381966+.14*rnd()
      const t=(j+.5)/count,v=(topiary?.686:.294)+t*(topiary?.241:.627)
      const r=radius*(.55+.33*rnd())*(.38+.71*Math.sin(Math.PI*(t+.19)*.81))
      const dx=r*Math.cos(a),dz=r*Math.sin(a)
      const q=Y+h*v
      b.rod(P(x+.021,Y+h*Math.max(.08,v-.214),z),P(x+dx,q,z+dz),.0055,0x705433,wood,5,.0025)
      for(let k=0;k<17;k++){
        const u=.375+.687*rnd(),angle=a+(k%2?1:-1)*rnd()*1.8
        const xx=x+dx*u+rnd()*.077-.037,zz=z+dz*u+rnd()*.077-.036
        const yy=q-h*(1-u)*.196+.118*(rnd()-.45)
        leaf(xx,yy,zz,angle,.048+rnd()*.089,.017+rnd()*.021,-.099+.131*rnd(),Math.floor(rnd()*8+(u>.81?1:0)))
      }
    }
    if(whiteBox)for(let j=0;j<93;j++){
      const a=rnd()*tau, r=.139+.17*rnd()
      leaf(x+r*Math.cos(a),Y+.014+rnd()*.084,z+.47*r*Math.sin(a),a,.103+rnd()*.103,.028+.022*rnd(),rnd()*.21-.106,Math.floor(rnd()*8)+1)
    }
    for(let j=0;j<greens.length;j++)faces(leaves[j],greens[j],'fabric')
  }
  b.wall(0,-1)
  for(const x of [-.298,1.254])ficus(x,0,-10.894,1.645,.353,'screen')
  for(const [x,z,h] of [[-4.427,-10.346,1.591],[-2.749,-10.361,1.452],[5.918,-10.586,1.508]])
    ficus(x,0,z,h,.334,'round')
  b.wall(0,0)
  for(const x of [-.9585,1.7145])ficus(x,.43,.149,1.722,.365,'plinth')
  b.wall(0,1)
  ficus(.052,UP,10.776,1.554,.298,'nook')
  b.wall(0,0)
}

