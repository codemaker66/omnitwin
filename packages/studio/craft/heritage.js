import {fireExit} from './fireExit.js'
import {carver} from './honours.js'
import {doorBrass} from './doorBrass.js'
import {doorTimber,caseMember} from './doorTimber.js'
import {doorCarving} from './doorCarving.js'
// Grand Hall collection. The survey runs left to right when looking at each elevation.
// Panel bounds are in metres on the wall. Only isolated paintings, shields, inscribed
// boards and the clock dial carry photographic textures. The frames are solid.
// The raised fields, dial and carved surrounds reference the measured July relief.
// Each replacement canvas uses only the relevant painted surface from the native
// photographs. No lettering has been retyped or extrapolated from the names.
export function build(T,b,d) {
  const pi=Math.PI, {sin,cos}=Math, sides=[-1,1]
  const wood=0x6d361f, shade=0x311711, dark=0x452014, edge=0x8d4b29, warm=0x995d33
  const brass=0xb77b35, gilt=0xe6b965, sun=0xffdf95, bronze=0x78451a
  let ox,oz,s,c,angle,doorcase=false
  const meshes=new Map()
  function wall(nx,nz) {
    flush()
    b.wall(nx,nz)
    c=-nz
    s=-nx
    angle=Math.atan2(s,c)
    ox=d.x + nx*d.w/2 - c*(nx?d.l:d.w)/2
    oz=d.z + nz*d.l/2 + s*(nx?d.l:d.w)/2
  }
  function pos(u,v,t){return [ox+c*u+s*t,d.floor+v,oz-s*u+c*t]}
  function box(x,y,z,w,h,t,col=wood,mat='wood'){
    if(doorcase&&(mat==='wood'||mat==='oak')){
      caseMember(T,b,pos,x,y,z,w,h,t,col)
    }else b.box(pos(x,y,z),[w,h,t],col,mat,angle)
  }
  function ball(x,y,z,a,r,h,col,mat='wood',segs=8){
    b.ball(pos(x,y,z),s?[h,r,a]:[a,r,h],col,mat,segs)
  }
  function rod(x,y,z,p,q,r,dia,col,mat='wood',n=7){
    b.rod(pos(x,y,z),pos(p,q,r),dia/2,col,mat,n)
  }
  function picture(name,x,y,z,w,h){
    b.image(pos(x,y,z),w,h,'heritage-'+name+'.webp',angle)
  }
  // Keep the bevels faceted and use one Geometry per finish on each elevation.
  function face(a,v,w,t,col,mat) {
    if(doorcase&&(mat==='wood'||mat==='oak'))mat='doorWood'
    const key=mat+col
    let mesh=meshes.get(key)
    if(!mesh) meshes.set(key,mesh={col,mat,xyz:[],uv:[]})
    const add=p=>{
      mesh.xyz.push(...pos(...p))
      mesh.uv.push(p[0]+p[2]*.6,p[1]+p[2]*.8)
    }
    add(a);add(v);add(w)
    if(t){add(a);add(w);add(t)}
  }
  function flush() {
    for(const {col,mat,xyz,uv} of meshes.values()) {
      const g=new T.BufferGeometry()
      g.setAttribute('position',new T.Float32BufferAttribute(xyz,3))
      g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
      g.computeVertexNormals()
      b.geo(g,col,mat)
    }
    meshes.clear()
  }
  // A mitred or circular closed moulding. Stations [inset, projection, finish].
  function mould(x,y,w,h,stations,mat='wood',segments=4,omitFoot=false){
    function loop(i,z) {
      const a=w/2-i,r=h/2-i
      if(segments===4)return [[x-a,y-r,z],[x+a,y-r,z],[x+a,y+r,z],[x-a,y+r,z]]
      return Array.from({length:segments},(_,j)=>[x+a*cos(j*2*pi/segments),y+r*sin(j*2*pi/segments),z])
    }
    let prev=loop(stations[0][0],stations[0][1])
    for(const [i,z,col] of stations.slice(1)) {
      const next=loop(i,z)
      for(let j=omitFoot?1:0;j<segments;j++){
        const k=(j+1)%segments
        face(prev[j],prev[k],next[k],next[j],col,mat)
      }
      prev=next
    }
  }
  function disk(x,y,z,w,h,col,mat='wood',n=16) {
    // A shallow edge keeps applied bosses and medallions seated in the timber.
    const depth=Math.min(z-.001,Math.max(.007,Math.min(.058,w*.22)))
    if(depth>0)mould(x,y,w,h,[[0,z-depth],[0,z,col]],mat,n)
    const at=i=>[x+w/2*cos(2*pi*i/n),y+h/2*sin(2*pi*i/n),z]
    for(let i=1;i<n-1;i++)face(at(0),at(i),at(i+1),null,col,mat)
  }
  // Revolved shafts with the diameter changes cut directly into the profile.
  function turned(x,y,z,profile,n=10,mat='wood') {
    let last
    for(const [v,r,col] of profile) {
      const cur=Array.from({length:n},(_,i)=>[x+sin(i*2*pi/n)*r,y+v,z+cos(i*2*pi/n)*r])
      if(last)for(let i=0;i<n;i++){
        const j=(i+1)%n
        face(last[i],last[j],cur[j],cur[i],col,mat)
      }
      last=cur
    }
  }
  // Folded leaf in the plane of the wall with a high central ridge.
  function leaf(x,y,z,u,v,len,wide,rise,col,mat='wood'){
    const a=[x-u*len,y-v*len,z],p=[x+u*len,y+v*len,z]
    const l=[x-v*wide,y+u*wide,z],r=[x+v*wide,y-u*wide,z],m=[x,y,z+rise]
    face(a,r,m,null,col,mat);face(r,p,m,null,col,mat)
    face(p,l,m,null,col,mat);face(l,a,m,null,col,mat)
  }
  // A curved rising rib with two cupped flanks. The ends turn down into the
  // base. Use the small diamond cut only for the shortest stippled details.
  function plume(x,y,z,u,v,len,wide,rise,col,mat='wood'){
    const root=z-Math.min(rise*.7,.021)
    const pt=(a,r,k)=>[x+u*len*a-v*wide*r,y+v*len*a+u*wide*r,root+k*(rise+z-root)]
    const start=pt(-1,0,0),end=pt(1,0,.11)
    const base=[pt(-.33,-.69,.22),pt(-.33,0,.79),pt(-.33,.69,.22)]
    const tip=[pt(.39,-.94,.30),pt(.39,0,1),pt(.39,.94,.30)]
    for(let j=0;j<2;j++){
      face(start,base[j],base[j+1],null,col,mat)
      face(base[j],tip[j],tip[j+1],base[j+1],col,mat)
      face(tip[j],end,tip[j+1],null,col,mat)
    }
    const keel=pt(.03,0,-.15)
    for(const k of [0,2]){
      face(start,base[k],keel,null,col,mat)
      face(base[k],tip[k],keel,null,col,mat)
      face(tip[k],end,keel,null,col,mat)
    }
  }
  function rosette(x,y,z,r,col,mat='wood',n=8) {
    for(let i=0;i<n;i++){
      const u=cos(2*pi*i/n),v=sin(2*pi*i/n)
      plume(x+r*u*.54,y+r*v*.54,z,u,v,.48*r,.18*r,r*.28,col,mat)
    }
    disk(x,y,z+Math.min(.012,r*.19),.47*r,.47*r,col,mat,10)
  }
  function ledges(x,y,width,base,profile,mat='oak') {
    let v=y
    for(const [h,t,over,col] of profile){
      box(x,v+h/2,base+t/2,width+2*over,h,t,col,mat)
      v+=h
    }
  }
  // A closed arched lintel cut from a curved profile, with a separate raised edge.
  function band(pts,w,z,t,col,mat='wood') {
    let prev
    for(let i=0;i<pts.length;i++){
      const [x,y]=pts[i],a=pts[Math.max(0,i-1)],b=pts[Math.min(i+1,pts.length-1)]
      const dx=b[0]-a[0],dy=b[1]-a[1],f=w/(2*Math.hypot(dx,dy))
      const p=[[x+dy*f,y-dx*f,z],[x+dy*f,y-dx*f,z+t],[x-dy*f,y+dx*f,z+t],[x-dy*f,y+dx*f,z]]
      if(prev){
        for(let k=0;k<3;k++)face(prev[k],p[k],p[k+1],prev[k+1],col,mat)
        if(i===pts.length-1) face(p[3],p[2],p[1],p[0],col,mat)
      }
      if(i===0)face(p[0],p[1],p[2],p[3],col,mat)
      prev=p
    }
  }
  // Full-resolution survey tiles 044 and 034. Both face away from
  // the viewer in the source panoramas. Trace the inside of the bevel
  // in top-left pixel coordinates to keep neighbouring gold leaf out.
  function portraitShield(name,x,bottom,front){
    const fireplace=name==='fireplace1'
    const [w,h,rise]=fireplace?[.28,.30,.128]:[.267,.298,.101]
    const [tw,th]=fireplace?[170,192]:[236,244]
    const chart=fireplace?
      [[23,5],[147,5],[165,25],[158,33],[154,42],[152,53],[152,67],
       [155,82],[161,98],[164,114],[164,133],[161,148],[155,160],
       [148,168],[137,173],[126,175],[104,175],[96,176],[90,179],
       [86,185],[81,179],[74,176],[66,175],[46,175],[34,173],
       [24,168],[16,159],[11,148],[8,134],[8,117],[11,102],
       [17,84],[21,65],[20,50],[17,40],[12,32],[6,24]]:
      [[32,5],[207,7],[229,30],[221,39],[215,52],[211,66],[211,82],
       [214,98],[223,125],[228,143],[229,161],[227,177],[221,193],
       [211,208],[197,217],[182,222],[162,222],[141,221],[130,222],
       [121,228],[116,236],[110,228],[100,224],[89,222],[62,222],
       [45,220],[32,215],[21,206],[13,194],[8,181],[6,166],[7,147],
       [11,131],[20,105],[24,86],[25,69],[23,57],[18,45],[7,29]]
    const uv=chart.map(([u,v])=>[u/tw,1-v/th])
    const field=uv.map(([u,v])=>new T.Vector2((.5-u)*w,(v-.5)*h))
    const triangles=T.ShapeUtils.triangulateShape(field,[])
    const at=(p,z,scale=1)=>[x+p.x*scale,bottom+rise+p.y*scale,front+z]
    // Recess the back into the gilt rail and close the perimeter with
    // a burnished bevel. The face uses the room's lit brass material.
    const back=field.map(p=>at(p,-.017,1.03))
    const lip=field.map(p=>at(p,.010,1.03))
    const bed=field.map(p=>at(p,.015))
    for(let i=0;i<field.length;i++){
      const j=(i+1)%field.length
      face(back[i],back[j],lip[j],lip[i],bronze,'brass')
      face(lip[i],lip[j],bed[j],bed[i],gilt,'brass')
    }
    for(const [a,b,c] of triangles){
      face(back[c],back[b],back[a],null,bronze,'brass')
    }
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(bed.flatMap(p=>pos(...p)),3))
    g.setAttribute('uv',new T.Float32BufferAttribute(uv.flat(),2))
    g.setIndex(triangles.flat())
    b.add(g,fireplace?0xfff6e5:0xffe1ac,'brass',null,'heritage-'+name+'-plaque.png')
  }
  // Profile on the gold slip, scotia and the rolled leaf-carved outer edge.
  function frame(name,u0,u1,y0,y1,opening,style,hook) {
    const x=(u0+u1)/2,y=(y0+y1)/2,w=u1-u0,h=y1-y0
    const [cx,cy,cw,ch]=opening
    const size=((w-cw)+(h-ch))/4
    const large=style===3
    const z=large?.046:.043
    box(x,y,(z-.002)/2,w-.018,h-.018,z+.001,dark)
    picture(name,cx,cy,z+.002,cw+.004,ch+.004)
    // Vary the step dimensions independently for each portrait and keep the
    // photographed window true even when the cassettes are slightly off-centre.
    const tone=style===0?0xca9d56:style===1?0xc99340:0xd8a64c
    const high=style===0?0xefcd82:style===1?0xe5b765:0xf5cf71
    const projection=large?.082:style===0?.045:.066
    const profile=[
      [0,-.036,0],[0,.003,bronze],[.036,.51,brass],[.10,.71,high],
      [.16,.68,brass],[.2,.41,bronze],[.24,.66,tone],[.43,.87,high],
      [.59,.63,tone],[.66,.27,bronze],[.70,.26,0x91551d],[.77,.40,brass],
      [.80,.49,high],[.86,.30,brass],[.93,.29,high],[.96,.13,tone],[1,.10,gilt],[1,-.10,bronze]
    ]
    const ring=(i,q)=>{
      const side=(u,v)=>[x+(cx-x)*i+u*((1-i)*w+i*cw)/2,y+(cy-y)*i+v*((1-i)*h+i*ch)/2,z+(i===0&&q<0?q:q*projection)]
      return [side(-1,-1),side(1,-1),side(1,1),side(-1,1)]
    }
    let prev=ring(...profile[0])
    for(const [i,q,col]of profile.slice(1)){
      const next=ring(i,q)
      for(let j=0;j<4;j++){
        const k=(j+1)%4
        face(prev[j],prev[k],next[k],next[j],col,'brass')
      }
      prev=next
    }
    const outer=ring(.416,.856)
    // Chased diagonal cuts and burnished lobes are modelled, even at the corners.
    for(let j=0;j<4;j++){
      const [X,Y,Z]=outer[j],[P,Q]=outer[(j+1)%4]
      const dist=Math.hypot(P-X,Q-Y),u=(P-X)/dist,v=(Q-Y)/dist
      const n=Math.ceil(dist/(style===0?.053:large?.049:.056))
      for(let i=0;i<n;i++){
        const t=(i+.5)/n,a=X+(P-X)*t,b=Y+(Q-Y)*t
        const roll=style===0?.42:.7
        leaf(a,b,Z-.011,u*roll-v*.71,v*roll+u*.71,size*(style===0?.15:.23),.015,.015,
          i%3===0?high:tone,'brass')
        if(large)plume(a+v*.011,b-u*.011,Z-.003,u*.69+v*.73,v*.69-u*.73,.051,.017,.016,high,'brass')
      }
      if(style>0)rosette(X,Y,Z-.004,large?.08:.04,high,'brass')
      // Applied foliate corners and centre stops were cast separately. Run the
      // trailing leaves along the two adjacent rails, clipped at each mitre.
      if(style>=1)for(const foot of [0,1]){
        const f=foot?-1:1
        for(let i=0;i<(large?5:3);i++){
          const move=(large?.083:.045)+i*(large?.043:.031)
          const A=X+u*(foot*dist+move*f),B=Y+v*(foot*dist+move*f)
          for(const side of sides){
            const offset=(large?.027:.013)*side
            const cosine=.92,sine=.39*side*f
            plume(A-v*offset,B+u*offset,Z-.009,u*cosine-v*sine,v*cosine+u*sine,
              large?.058:.034,large?.023:.011,.023,side===f?high:tone,'brass')
          }
        }
      }
      if(style===2||large){
        for(const side of sides){
          const a=(X+P)/2+u*.046*side,b=(Y+Q)/2+v*.046*side
          plume(a,b,Z-.009,u*side,v*side,.064,.02,.024,high,'brass')
        }
        rosette((X+P)/2,(Y+Q)/2,Z-.002,large?.06:.039,gilt,'brass')
      }
    }
    if(hook)for(const f of sides) {
      const x1=x+f*(w/2-.085),x2=x1+f*.03
      rod(x1,y1-.015,.026,x2,4.097,.023,.0115,0x795333,'darkmetal',5)
      box(x2,4.075,.018,.029,.035,.025,brass,'brass')
      disk(x2,4.08,.034,.011,.011,sun,'brass',7)
    }
    const front=z+projection+.007
    if(large){
      portraitShield(name,x,y0,front)
      disk(x,y1+.014,z+.022,.18,.097,brass,'brass')
      mould(x,y1+.014,.171,.096,[[0,z+.021],[.009,z+.034,gilt],[.019,z+.025,bronze]],'brass',20)
      disk(x,y1+.014,z+.026,.113,.051,0x9f692c,'brass',15)
      return
    }
    const plaquew=.148, plaqueh=.057
    const plaqueY=y0+size*.47
    box(x,plaqueY,front-.014,plaquew,plaqueh,.047,0x98632a,'brass')
    mould(x,plaqueY,plaquew+.002,plaqueh+.002,
      [[0,front+.002],[.004,front+.016,gilt],[.009,front+.018,bronze]],'brass')
    box(x,plaqueY,front+.012,plaquew-.017,plaqueh-.011,.01,0xe5b968,'brass')
    for(const f of sides){
      disk(x+f*plaquew*.395,plaqueY,front+.02,.011,.011,bronze,'brass',9)
      box(x+f*plaquew*.395,plaqueY,front+.021,.007,.0017,.002,0x5b341e,'brass')
    }
  }
  wall(0,-1)
  frame('window1',3.34,4.65,2.226,3.681,[3.992,2.949,1.055,1.214],0,true)
  frame('window2',7.065,8.343,2.228,3.752,[7.705,2.975,1.002,1.266],2,true)
  frame('window3',12.563,13.926,2.294,3.899,[13.248,3.09,.982,1.228],2,true)
  frame('window4',16.497,17.725,2.42,3.919,[17.108,3.133,1,1.246],1,true)
  wall(0,1)
  frame('door1',3.41,4.743,2.207,3.803,[4.086,2.956,1.012,1.252],1,true)
  frame('door2',5.63,6.95,2.193,3.839,[6.277,2.973,1.034,1.248],0,true)
  frame('door3',7.776,9.034,2.219,3.817,[8.41,2.968,.981,1.244],0,true)
  frame('door4',12.374,13.532,2.245,3.647,[12.939,2.93,.859,1.113],1,true)
  frame('door5',14.625,15.821,2.284,3.761,[15.223,3.007,1.016,1.265],2,true)
  frame('door6',16.873,18.055,2.276,3.694,[17.455,2.95,.895,1.117],1,true)


  const carving=carver(T,b,pos)
  function door(x,w,cols,main=false) {
    const top=main?2.34:2.31
    const opening={x,w,top,columns:cols,main,seam:main?x:x-.015}
    // The central pair has a separate, reversible closed state. The
    // stone shell, carved head and jambs remain in this fixed batch.
    if(!main){
      doorTimber(T,b,pos,opening)
      doorBrass(T,b,pos,opening)
    }else{
      for(const side of sides)for(const [off,size,depth,tint] of [
        [.079,.158,.055,wood],[.014,.028,.078,warm],[.042,.024,.095,edge],[.142,.032,.067,dark]
      ])box(x+side*(w/2+off),1.167,depth/2,size,2.334,depth,tint)
    }
    for(const f of sides){
      const p=x+f*(w/2+.285)
      box(p,1.36,.028,.214,2.72,.054,wood)
      box(p-f*.084,1.3,.068,.028,2.6,.029,edge)
      box(p+f*.092,1.31,.057,.026,2.62,.034,dark)
      box(p,.091,.074,.241,.181,.057,dark)
      box(p-f*.19,.102,.074,.202,.201,.102,wood)
      box(p,1.931,.069,.241,.08,.06,dark,'oak')
      box(p,1.958,.089,.248,.02,.054,edge,'oak')
      box(p,2.327,.06,.144,.627,.021,shade)
      mould(p,2.327,.16,.632,[[0,.049],[.008,.078,dark],[.014,.083,warm],[.019,.067,edge]])
      box(p,2.69,.07,.204,.076,.056,wood)
      const bracket=x+f*(w/2+.106)
      carving.consoleLeaf(bracket,2.477,'lintel')
    }
    box(x,2.662,.037,w+.106,.357,.074,wood,'oak')
    box(x,2.633,.080,w+.043,.186,.034,shade,'oak')
    doorCarving(T,b,pos,opening)
    ledges(x,2.737,w+.39,.004,[
      [.037,.11,.008,dark],[.03,.153,.034,edge],[.058,.192,.058,dark],
      [.021,.236,.112,wood],[.025,.268,.148,edge],[.052,.317,.177,wood],
      [.034,.338,.206,edge],[.036,.31,.186,dark],[.072,.158,.072,wood],
      [.048,.14,.04,edge],[.019,.157,.067,dark]
    ])
    for(let i=-10;i<=10;i++)box(x+i*(w+.302)/21,2.826,.201,.044,.045,.051,wood)
  }
  doorcase=true
  door(1.7475,1.10,[[1.274,1.619],[1.848,2.202]])
  door(10.5625,1.45,[[9.932,10.45],[10.676,11.191]],true)
  door(19.4375,1.08,[[18.962,19.307],[19.536,19.888]])

  carving.flush()

  function clock(x) {
    const y=3.45
    box(x,3.304,.063,1.818,.452,.126,wood,'oak')
    box(x,3.302,.127,1.772,.358,.022,dark,'oak')
    box(x,3.295,.141,1.736,.318,.021,wood,'oak')
    disk(x,3.49,.149,.84,.864,dark,'oak',40)
    mould(x,3.49,.84,.864,[[0,.003],[0,.09,dark]],'oak',40)
    const sweep=[]
    for(let i=-12;i<=12;i++){
      const q=i/12
      sweep.push([x+q*.465,3.529+.395*Math.pow(1-q*q,1.91)])
    }
    band(sweep,.104,.006,.159,wood)
    band(sweep.map(([u,v])=>[u,v+.04]),.022,.158,.025,edge)
    band(sweep.map(([u,v])=>[u,v-.028]),.022,.159,.019,dark)
    for(const f of sides){
      for(const r of [.455,.824]){
        const p=x+f*r
        ledges(p,3.067,.139,.004,[
          [.05,.203,.035,edge],[.036,.197,.022,dark],[.036,.175,.006,wood],
          [.238,.173,0,dark],[.052,.199,.013,edge],[.031,.19,.012,wood]
        ])
        plume(p,3.26,.176,.07,.97,.117,.059,.044,edge)
        ball(p,3.285,.209,.034,.041,.023,warm)
        for(const g of sides)plume(p+g*.036,3.343,.188,g*.68,.73,.044,.019,.019,wood)
        rosette(p,3.571,.158,.072,edge)
        disk(p,3.571,.153,.127,.126,dark)
      }
      for(let i=0;i<6;i++){
        const a=(.15+i*.157)*pi/2
        plume(x+f*.420*sin(a),y+.452*cos(a),.156,f*cos(a),-sin(a),.061,.021,.018,warm)
      }
    }
    rosette(x,3.911,.183,.067,edge)
    // Rolled bezel covers the square corners of the original enamel face.
    picture('dial',x,y,.186,.501,.501)
    mould(x,y,.726,.726,[
      [0,.124],[0,.189,dark],[.026,.21,edge],[.039,.216,wood],
      [.057,.2,dark],[.077,.208,edge],[.097,.192,shade],
      [.105,.201,brass],[.117,.198,gilt],[.119,.182,bronze]
    ],'wood',52)
    disk(x,y,.20,.028,.028,brass,'brass')
    // Fine polished brass inner bead and a black centre pin over the scanned hands.
    mould(x,y,.529,.529,[[0,.197],[.005,.206,brass],[.012,.211,gilt],[.017,.198,bronze]],'brass',64)
    disk(x,y,.204,.012,.012,shade,'darkmetal',12)
    ledges(x,3.059,.821,.015,[[.022,.217,.044,dark],[.047,.189,0,edge],[.037,.208,.028,wood],[.012,.221,.038,warm]])
    for(const f of sides) for(let i=0;i<4;i++)
      leaf(x+f*(.037+i*.058),3.153,.24,f*.86,.48,.082,.024,.021,edge)
  }
  clock(10.563)
  doorcase=false
  

  // Mahogany triptychs. Outer pilasters have carved caps. The two inner balusters
  // are vase-turned below the ogee shoulder, landing on a thick projecting sill.
  function honours(cx,v,pitch,wallId,index) {
    const w=3*pitch+.27
    const middle=v+.518
    const step=v-.107
    const sill=step-.051
    // Restrained moulded apron, including the continuous timber above the exit.
    box(cx,(sill+1.908)/2,.021,w-.061,sill-1.908,.04,wood,'oak')
    box(cx,sill-.017,.041,w-.069,.027,.02,dark,'oak')
    box(cx,1.96,.044,w-.061,.016,.02,edge,'oak')
    box(cx,middle+.012,.014,w-.03,1.444,.028,dark)
    box(cx,middle+.008,.034,w-.09,1.392,.018,wood)
    for(let i=-1;i<=1;++i){
      const x=cx+pitch*i,z=i===0?.055:.048
      const tw=pitch-.291
      box(x,middle,(z+.039)/2,pitch-.061,1.228,z-.035,wood)
      box(x,middle,z+.002,tw+.038,1.09,.012,shade)
      if(index){
        picture(wallId+(index+i+1),x,middle,z+.011,tw+.004,1.046)
      }else{
        // The three right-hand panels on the end wall show bare timber in the survey.
        box(x,middle,z+.01,tw+.006,1.052,.01,i===0?0x91552e:0x804427)
      }
      mould(x,middle,tw+.122,1.168,[
        [0,z],[.005,z+.004,dark],[.008,z+.009,wood],[.012,z+.011,edge],
        [.016,z+.01,dark],[.02,z+.015,wood],[.026,z+.019,edge],
        [.032,z+.021,warm],[.036,z+.021,edge],[.04,z+.019,wood],
        [.045,z+.015,dark],[.048,z+.015,shade],[.052,z+.019,edge],
        [.056,z+.019,warm],[.06,z+.014,dark],[.062,z+.008,shade]
      ])
      if(i!==0)carving.ornament(x,v+1.129,z+.016)
    }
    carving.sill(cx,v,w,pitch)
    // Return both wings around the central recess. A single cross rail
    // here would hide the leaves and the face of the carved shield.
    box(cx,v+1.267,.044,.895,.34,.009,dark)
    const wing=w/2-.40
    for(const f of sides)carving.cornice(cx+f*(.40+wing/2),v+1.215,wing/2)
    ledges(cx,v+1.165,pitch-.13,.016,[
      [.008,.037,0,dark],[.012,.042,0,warm],[.014,.04,0,wood],[.006,.045,0,edge]
    ])
    for(let i=0;i<4;i++){
      const x=cx+(i-1.5)*pitch
      const inner=i===1||i===2
      carving.consoleLeaf(x,step-.343,inner?'deep':'shallow')
      if(inner)carving.column(x,v)
      else {
        ledges(x,step+.076,.113,.028,[
          [.038,.077,.033,edge],[.023,.061,.023,dark],[.051,.04,.002,wood]
        ])
        box(x,v+.566,.078,.102,.972,.064,wood)
        for(const f of sides)box(x+f*.037,v+.564,.104,.015,.969,.027,edge)
        carving.pilaster(x,v)
      }
    }
    carving.crest(cx,v)
    carving.flush()
  }
  wall(1,0)
  frame('end1',4.309,6.329,1.981,4.796,[5.319,3.374,1.5,2.295],3,false)
  honours(2.055,2.233,1.001,'end',2)
  honours(8.571,2.233,1.005,'end',0)
  wall(-1,0)
  frame('fireplace1',4.224,6.379,1.649,4.641,[5.302,3.137,1.627,2.453],3,false)
  honours(2.029,2.168,1.001,'fireplace',2)
  honours(8.527,2.168,.979,'fireplace',5)
  fireExit(T,b,pos,box,rod)


  function hearth(x) {
    const stone=0xe1cdb0,cream=0xffebce,umber=0xb7a087,ivory=0xeddabc
    const iron=0x252422,cast=0x383331,black=0x100e0e,sheen=0x554b3e
    const M='darkmetal',S='stone'
    // A dark mahogany bed beneath the overmantel picture.
    box(x,1.575,.034,2.236,.173,.066,dark,'oak')
    ledges(x,1.484,2.166,.022,[
      [.028,.083,.09,wood],[.038,.067,.051,edge],[.035,.052,.012,dark],[.045,.039,.002,wood]
    ])
    // Pale carved marble, an inner cast-iron slip and black coal basket.
    box(x,.502,.024,1.594,1.004,.046,iron,M)
    box(x,.412,.049,.916,.824,.009,black,M)
    box(x,.253,.055,.774,.435,.012,0x1c1916,M)
    box(x,.018,.195,2.21,.036,.349,0x473c33,S)
    box(x,.04,.178,1.588,.013,.243,iron,M)
    box(x,.064,.124,.884,.036,.123,black,M)
    for(let i=0;i<17;i++)box(x-.331+.0414*i,.307,.065,.018,.252,.022,cast,M)
    mould(x,.5,1.535,1,[
      [0,.049],[.009,.084,iron],[.022,.081,cast],[.039,.068,iron],
      [.126,.059,cast],[.135,.069,sheen],[.146,.051,iron],[.178,.058,cast],
      [.19,.071,iron],[.205,.063,black],[.252,.051,iron],[.275,.074,sheen],[.301,.057,black]
    ],M,4,true)
    for(const f of sides){
      const u=x+f*.592
      box(u,.095,.066,.284,.124,.071,iron,M)
      box(u,.167,.074,.291,.021,.061,cast,M)
      // Iron lattice on the jambs.
      for(let i=0;i<18;i++){
        const y=.205+i*.033
        for(const q of sides)rod(x+f*.476,y-q*.027,.073,x+f*.555,y+q*.027,.073,.005,cast,M,4)
      }
      for(let i=0;i<5;i++){
        const y=.265+i*.128
        leaf(x+f*.652,y,.073,0,1,.047,.011,.01,sheen,M)
        rosette(x+f*.652,y+.038,.081,.026,cast,M,5)
      }
      rosette(x+f*.65,.919,.091,.045,sheen,M)
      // Fine cast garlands on the upper ironwork.
      const sw=[]
      for(let i=0;i<=12;i++)sw.push([x+f*(.37+.17*i/12),.942-.027*sin(pi*i/12)])
      band(sw,.008,.082,.011,sheen,M)
      disk(x+f*.297,.911,.075,.046,.058,sheen,M)
      disk(x+f*.297,.913,.076,.031,.042,iron,M)
      // Projecting fireguard. Two andirons and the bent fronts of the grate.
      const st=x+f*.321
      turned(st,.063,.165,[
        [0,.03],[.042,.023,cast],[.127,.017,iron],[.156,.028,sheen],
        [.18,.022,iron],[.39,.016,cast],[.415,.023,sheen],[.432,.011,iron]
      ],9,M)
      ball(st,.516,.165,.024,.032,.024,cast,M)
      for(const y of [.257,.319,.391])rod(st,y,.165,x+f*.401,y+.054,.067,.018,cast,M)
      for(let j=1;j<4;j++)rod(st+f*j*.021,.215,.165-j*.024,st+f*j*.021,.407+j*.015,.165-j*.024,.012,cast,M)
    }
    box(x,.946,.083,.227,.119,.065,iron,M)
    rosette(x,.949,.12,.047,sheen,M)
    leaf(x,.883,.105,0,1,.038,.017,.018,sheen,M)
    box(x,.201,.127,.848,.055,.162,iron,M)
    box(x,.229,.177,.864,.018,.085,cast,M)
    for(const y of [.255,.317,.389]){
      const list=[]
      for(let i=-8;i<=8;i++)list.push([x+.04*i,y-.021*cos(i*pi/16)])
      band(list,.018,.167,.018,sheen,M)
    }
    // Carved tapering uprights with scalloped drops, fluted frieze and
    // roundels measured on the fireplace detail tiles.
    const sidesX=.944
    for(const f of sides){
      const q=x+f*sidesX
      box(q,.656,.061,.337,1.302,.121,stone,S)
      box(q,.497,.126,.199,.925,.057,ivory,S)
      box(q,.073,.107,.349,.085,.206,ivory,S)
      box(q,.11,.114,.295,.019,.183,cream,S)
      for(const g of sides){
        box(q+.087*g,.436,.157,.012,.651,.018,cream,S)
        box(q+.073*g,.435,.156,.012,.655,.009,umber,S)
        box(q+.124*g,.541,.125,.015,.848,.019,cream,S)
      }
      box(q,.163,.158,.145,.012,.01,umber,S)
      const crescent=[]
      for(let i=0;i<=22;i++)crescent.push([q+.094*cos(pi*i/22),1.014-.303*sin(pi*i/22)])
      band(crescent,.013,.152,.019,umber,S)
      band(crescent.map(([p,v])=>[p,v+.02]),.016,.154,.022,cream,S)
      for(let j=0;j<7;j++){
        const t=j/7
        for(const g of sides)
          plume(q+g*(.041-.014*t),.973-t*.21,.162,g*.72,-.71,.037,.016,.026,cream,S)
      }
      plume(q,.852,.164,0,1,.112,.026,.015,cream,S)
    }
    ledges(x,.995,2.194,.002,[
      [.016,.156,.008,umber],[.014,.173,.009,cream],[.067,.125,0,stone],
      [.013,.157,.014,cream],[.013,.146,.008,umber],[.202,.11,.001,ivory],
      [.015,.142,.014,umber],[.017,.166,.026,cream],[.024,.184,.043,stone],
      [.043,.198,.072,umber],[.014,.235,.106,stone],[.032,.257,.144,cream]
    ],S)
    for(let i=-3;i<=3;i++){
      const u=x+i*.256
      disk(u,1.057,.134,.06,.06,umber,S)
      rosette(u,1.057,.136,.026,cream,S)
    }
    for(const f of sides){
      const q=x+f*sidesX
      box(q,1.055,.167,.213,.085,.062,ivory,S)
      disk(q,1.055,.201,.067,.067,umber,S)
      rosette(q,1.055,.203,.027,cream,S)
      box(q,1.221,.143,.222,.23,.055,ivory,S)
      box(q,1.351,.17,.284,.029,.062,stone,S)
      box(q,1.423,.203,.29,.043,.054,stone,S)
    }
    for(let j=-20;j<=20;j++){
      const q=x+j*.051
      const advanced=Math.abs(q-x)>.829
      const z=advanced?.175:.114
      box(q,1.216,z-.003,.037,.166,.017,stone,S)
      disk(q,1.297,z+.007,.036,.035,stone,S,10)
      box(q,1.183,z+.007,.011,.126,.008,cream,S)
      for(const g of sides)box(q+g*.021,1.212,z+.002,.005,.174,.017,cream,S)
      const bead=[]
      for(let k=0;k<=6;k++)bead.push([q+.021*cos(k*pi/6),1.296+.019*sin(k*pi/6)])
      band(bead,.006,z-.005,.016,cream,S)
    }
    for(let j=-38;j<=38;j++)box(x+j*.0299,1.404,.214,.018,.036,.036,ivory,S)
  }
  hearth(5.303)
  flush()
  b.wall(0,0)
}





