import {hallDoor} from './portal.js'
import {dressLanding,landingWings,passageSign} from './landingTrim.js'
// Entrance G.07 and Stair 5. Planner metres. The surveyed flight, rail and landing
// solids live in stairs.js. Cross-sections here follow the MatterPak room trace.
// Object inserts are bounded rectifications from sweeps 076–084, 145–147.
// The moulding profiles, statues and contents of the cases are interpretations.
const P=Math.PI,S=[-1,1]
const walnut=0x512c20,umber=0x331a15,carved=0x754829,rail=0x61331e,
  leaf=0xe9bd72,bronze=0xa87038,strike=0xf9dfa1,pearl=0xf3dfbd,
  milk=0xfff0d9,putty=0xb69c79,shade=0x54331e,
  honey=0xb37636,husk=0x8c552b,oak=0xc88c47,linen=0xe3cbb0
const wood='wood',grain='oak',metal='brass',stone='stone',light='light',glass='glass'
const plate=id=>'entry-'+id+'.png'

// u is right, v is up, depth projects into the room.
function elevation(T,b,x,y,z,yaw,cut=true) {
  const co=+Math.cos(yaw).toFixed(7),si=+Math.sin(yaw).toFixed(7)
  const point=(u,v,t)=>[x+co*u+si*t,y+v,z-si*u+co*t]
  function attach(){b.wall(-si,-co)}
  if(cut)attach()
  function box(u,v,t,w,h,d,color,mat=wood,angle=0) {
    b.box(point(u,v,t),[w,h,d],color,mat,yaw+angle)
  }
  function course(u,v,w,h,t,d,color,mat=grain) {
    box(u,v,t+d/2,w,h,d,color,mat)
  }
  function pic(u,v,t,w,h,id,color=0xffffff){
    b.image(point(u,v,t),w,h,plate(id),yaw,color)
  }
  function bead(u,v,t,w,h,size,d,color,mat=grain) {
    for(const k of S){
      box(u+k*(w-size)/2,v,t,size,h,d,color,mat===grain?wood:mat)
      box(u,v+k*(h-size)/2,t,w-2*size,size,d,color,mat)
    }
  }
  function rod(a,r,j,c,m=metal,seg=7,k=j){
    b.rod(point(...a),point(...r),j,c,m,seg,k)
  }
  function ball(u,v,t,rx,ry,rz,color,m=wood,n=8){
    b.ball(point(u,v,t),co?[rx,ry,rz]:[rz,ry,rx],color,m,n)
  }
  function solid(path,t,depth,c,m='plaster') {
    const q=new T.Shape(path.map(p=>new T.Vector2(...p)))
    const g=new T.ExtrudeGeometry(q,{depth,bevelEnabled:false,curveSegments:2})
    b.geo(g.rotateY(yaw).translate(...point(0,0,t)),c,m)
  }
  function band(u,v,t,r,s,d,c,m='plaster',n=28,start=0,arc=P) {
    const out=[],inside=[]
    for(let i=0;i<=n;i++){
      const a=start+arc*i/n
      out.push([u+Math.cos(a)*r,v+Math.sin(a)*r])
      inside.push([u+Math.cos(a)*(r-s),v+Math.sin(a)*(r-s)])
    }
    solid([...out,...inside.reverse()],t,d,c,m)
  }
  function disk(u,v,t,r,d,c,m=metal,n=20){
    rod([u,v,t],[u,v,t+d],r,c,m,n)
  }
  return {T,b,box,course,pic,bead,rod,ball,solid,band,disk,point,attach}
}

// Short mitres, a shadow bead and a raised field, all in real relief.
function panel(e,u,y,t,w,h,rich=false) {
  const {box,bead}=e, edge=Math.min(.037,w*.113)
  box(u,y,t+.007,w,h,.017,rich?umber:shade)
  bead(u,y,t+.022,w,h,edge,.028,rich?carved:oak)
  box(u,y,t+.018,w-edge*2.84,h-edge*2.84,.016,rich?walnut:honey)
}
function archSpandrel(e,u,spring,r,top,t,depth,color,mat='plaster',rise=r) {
  const points=[[u-r,top],[u+r,top]]
  for(let i=0;i<=30;i++)points.push([u+r*Math.cos(i*P/30),spring+rise*Math.sin(i*P/30)])
  e.solid(points,t,depth,color,mat)
}
function handle(e,u,y,t,sign=1) {
  const {box,rod,disk}=e
  box(u,y,t,.057,.308,.014,bronze,metal)
  box(u,y,t+.011,.049,.288,.009,leaf,metal)
  for(const s of S) {
    disk(u,y+s*.086,t+.017,.021,.036,leaf)
    rod([u,y+s*.086,t+.05],[u+sign*.015,y+s*.067,t+.081],.011,leaf)
  }
  rod([u+sign*.015,y-.068,t+.081],[u+sign*.015,y+.068,t+.081],.012,leaf)
}


// Texture coordinates of individual carvings and materials in the joinery atlas.
// Each is a rectified detail from the local cube faces. No wall photographs.
const inserts={
  carving:[8,8,84,96], plaque:[109,8,116,115], pottery:[242,8,178,178],
  cloak:[437,8,94,100], crown:[548,8,51,106], reliquary:[616,8,99,21],
  cim:[8,204,906,48], acanthus:[931,204,522,20], detail:[8,270,419,60],
  stool:[444,270,365,60], herald:[8,348,748,185], herald2:[773,348,453,181],
  woodA:[8,551,108,313], woodB:[133,551,100,319], woodC:[257,551,92,319],
  woodD:[374,551,95,319], leather:[491,551,632,108]
}
function mappedPatch(T,b,corners,key,m,c=0xffffff,sub=[0,0,1,1]) {
  const [u,v,w,h]=key?inserts[key]:[0,0,1536,900]
  const [l,t,r,bottom]=sub
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(corners.flat(),3))
  g.setAttribute('uv',new T.Float32BufferAttribute(
    [[l,bottom],[r,bottom],[r,t],[l,t]].flatMap(([s,k])=>[(u+s*w)/1536,1-(v+k*h)/900]),2))
  g.setIndex([0,1,2,2,3,0])
  g.computeVertexNormals()
  b.add(g,c,m,null,key?'entry8-relief.png':'entry8-mosaic.jpg')
}
function joinery(T,b,...args){
  const e=elevation(T,b,...args)
  e.face=(key,u,v,t,w,h,c,sub)=>{
    const points=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([i,j])=>e.point(u+i*w/2,v+j*h/2,t))
    mappedPatch(T,b,points,key,wood,c,sub)
  }
  e.shelf=(key,u,v,t,w,d,c)=>{
    const points=[[-1,1],[1,1],[1,-1],[-1,-1]].map(([i,j])=>e.point(u+i*w/2,v,t+j*d/2))
    mappedPatch(T,b,points,key,grain,c)
  }
  // Four mitres meeting at the arrises of each routed moulding.
  e.mould=(u,v,t,w,h,profile)=>{
    const corners=([f,d])=>[[-1,-1],[1,-1],[1,1],[-1,1]].map(([i,j])=>e.point(u+i*(w/2-f),v+j*(h/2-f),t+d))
    let out=corners(profile[0])
    for(const layer of profile.slice(1)){
      const inner=corners(layer)
      const g=new T.BufferGeometry(),pts=[],idx=[]
      for(let k=0;k<4;k++){
        const n=(k+1)%4,a=4*k
        pts.push(...out[k],...out[n],...inner[n],...inner[k])
        idx.push(a,a+1,a+2,a+2,a+3,a)
      }
      g.setAttribute('position',new T.Float32BufferAttribute(pts,3))
      g.setIndex(idx);g.computeVertexNormals()
      b.geo(g,layer[2],wood)
      out=inner
    }
  }
  return e
}
// MatterPak median floor over the walkable strip. Keep the street end just
// clear of the nominal plinth. Blend up to the independently measured nosing.
const pavement=[[-5.32,.002],[-1.80,.003],[.50,.010],[2.60,.025],[4.60,.046],[5.339,.049],[5.443,.050]]
// Both sides of the contact pass need the same vertical datum as the
// mosaic. Evaluate per fragment so a long bench can cross several slopes.
export const foyerRiseGLSL=`
float foyerRise(float z){
 float y=${pavement[0][1].toFixed(6)};
${pavement.slice(1).map(([end,h],i)=>{
  const [start,base]=pavement[i]
  return ` y+=${(h-base).toFixed(6)}*clamp((z-(${start.toFixed(6)}))/${(end-start).toFixed(6)},0.,1.);`
}).join('\n')}
 return y;
}
`
export function rise(z) {
  for(let i=1;i<pavement.length;i++){
    const [a,v]=pavement[i-1],[b,w]=pavement[i]
    if(z<=b)return v+(w-v)*Math.max(0,z-a)/(b-a)
  }
  return .05
}
function mosaic(T,b,y) {
  // A survey-scaled surface assembled from the exposed fields, wave repeats,
  // rosettes and armorial inlay. Repeats fill areas obscured by the tripod.
  for(let j=1;j<pavement.length;j++){
    const [a,ya]=pavement[j-1],[z,yz]=pavement[j]
    const last=j===pavement.length-1
    const x1=last?-1.383:-1.634,x2=last?1.444:1.643
    const corners=[[x1,y+yz,z],[x2,y+yz,z],[x2,y+ya,a],[x1,y+ya,a]]
    const u=x=>(x+1.634)/3.277, v=t=>(t+5.32)/10.747
    mappedPatch(T,b,corners,null,stone,0xffffff,[u(x1),v(a),u(x2),Math.min(1,v(z))])
    for(const x of [x1,x2]){
      const edge=new T.BufferGeometry()
      edge.setAttribute('position',new T.Float32BufferAttribute([x,y,a,x,y,z,x,y+yz,z,x,y+ya,a],3))
      edge.setIndex(x>0?[0,3,2,2,1,0]:[0,1,2,2,3,0])
      edge.computeVertexNormals();b.geo(edge,0xb28351,stone)
    }
  }
  b.box([.01,y+.009,-3.93],[1.82,.012,1.125],0x201e25,'fabric',-.042)
  b.image([.01,y+.0165,-3.93],1.785,1.098,plate('mat'),P-.042,0xfffcff,-P/2)
  b.box([-.015,y+.003,-6.668],[1.628,.005,1.277],0x9b826b,stone)
  for(let i=0;i<6;i++)b.box([-.015,y+.006,-6.22-.192*i],[1.617,.002,.008],0x614837,stone)
}
function field(e,u,v,w,h,n,t=0) {
  const tone=[0xc3a16c,0xc49c62,0xcdb087,0xbb925d][n%4]
  e.box(u,v,t+.008,w,h,.014,honey)
  e.mould(u,v,t,w,h,[
    [0,.009],[.009,.021,0xce9854],[.017,.029,0xe3b06d],[.028,.019,0x906134],
    [.039,.013,0x563520],[.044,.014,0x6a431f],[.056,.021,0xbe8143],
    [.064,.022,0xe0b475],[.069,.015,0x765332],[.078,.016,tone]
  ])
  e.face(['woodA','woodB','woodD','woodC'][n%4],u,v,t+.0165,w-.155,h-.155,
    [0xfffdfa,0xfff0d7,0xf5e7d7,0xfffae9][n%4])
}

function canopy(e,a,l,fancy=false) {
  const {box,course}=e
  course(a,2.836,l,.788,-.104,.104,pearl,'plaster')
  course(a,3.139,l,.074,0,.078,milk,'plaster')
  course(a,3.193,l,.071,0,.124,milk,'plaster')
  course(a,3.083,l,.028,0,.045,linen,'plaster')
  for(const [v,h,d,c] of [[2.268,.09,.054,honey],[2.334,.038,.064,husk],[2.406,.11,.061,honey],[2.484,.045,.08,shade],[2.52,.042,.106,husk],[2.554,.024,.125,oak],[2.604,.085,.134,honey],[2.663,.034,.153,husk],[2.688,.017,.132,0xfbd48a]])
    course(a,v,l,h,0,d,c)
  for(let i=0;i<5;i++)e.face('cim',a+l*((i+.5)/5-.5),2.604,.135,l/5,.075,0xf6e6cc)
  for(const [y,h,d,c]of [[2.218,.016,.047,husk],[2.239,.012,.065,oak],[2.315,.011,.067,shade],[2.478,.011,.088,oak],[2.652,.014,.151,0xf0c684]])
    course(a,y,l,h,.002,d,c)
  // The uplighter recess is below a stepped white plaster return.
  course(a,2.689,l-.04,.009,.022,.065,0xffe8c0,light)
  course(a,3.039,l,.032,.003,.026,0xf7e5c7,'plaster')
  if(fancy) {
    const n=Math.floor((l*.556)/.036)
    for(let j=0;j<n;j++)box(a+l*.556*((j+.5)/n-.5),2.408,.068,.023,.094,.017,oak)
    for(const x of [-2.542,-1.647,-.692,.777,1.702,2.604]){
      e.disk(x,2.408,.077,.049,.012,husk,wood,12)
      e.disk(x,2.408,.092,.043,.011,oak,wood,12)
    }
    e.box(.119,2.403,.079,.823,.106,.039,husk,grain)
    e.face('detail',.119,2.404,.102,.791,.082)
  }
}
function bench(T,b,y) {

  const ends=[-5.27,-3.624,-2.461,-1.317,.396,1.642,3.305,4.492]
  for(let j=0;j<ends.length-1;j++){
    const w=ends[j+1]-ends[j],u=(ends[j+1]+ends[j])/2
    const e=joinery(T,b,-1.658,y+rise(-u),0,P/2,false)
    const {box,pic,rod}=e
    box(u,.192,.312,w-.002,.374,.423,umber)
    for(const [v,h,d,c] of [[.055,.103,.553,carved],[.124,.035,.557,rail],[.316,.057,.547,carved],[.354,.019,.559,husk]]){
      box(u,v,d-.053,w,h,.106,c,grain)
    }
    pic(u,.216,.527,w-.087,.16,'seat',0xfff8ea)
    e.bead(u,.217,.531,w-.076,.161,.012,.016,carved)
    e.box(u,.089,.545,w-.058,.021,.047,husk,grain)
    box(u,.405,.309,w-.042,.1,.491,0x492d1c,'fabric')
    e.shelf('leather',u,.457,.308,w-.082,.468,0xfff1da)
    rod([u-w*.471,.451,.532],[u+w*.471,.451,.532],.008,0x815238,'fabric',6)
    rod([u-w*.481,.407,.552],[u+w*.481,.407,.552],.047,0x523021,'fabric',8)
    rod([u-w*.475,.375,.585],[u+w*.475,.375,.585],.005,0x835333,grain,5)
    box(u,.73,.083,w,.54,.077,rail)
    const n=w>1.37?6:4
    const attested=j===0?'herald':j===6?'herald2':null
    if(attested)e.face(attested,u,.704,.126,w-.129,.386)
    else if(n===6)pic(u,.704,.126,w-.129,.387,'arms')
    else e.face('herald2',u,.704,.126,w-.129,.386)
    e.face('acanthus',u,.979,.156,w-.079,.037)
    for(let k=0;k<=n;k++) {
      const a=u+(w-.13)*(k/n-.5)
      box(a,.702,.128,.021,.392,.025,0x693b21)
      box(a+.007,.704,.142,.005,.37,.005,0xa36636)
    }
    e.bead(u,.708,.128,w-.102,.444,.029,.042,0x66381f)
    e.box(u,.938,.138,w-.087,.009,.055,husk,grain)
    e.box(u,1.059,.104,w,.012,.114,husk,grain)
    for(const [v,h,d,c] of [[.481,.028,.151,carved],[.936,.027,.134,carved],[.997,.051,.154,umber],[1.043,.03,.169,carved]])
      box(u,v,d-.064,w,h,.128,c,grain)
  }
  // Carved end cheeks seen in profile. The knees and rolled arms project
  // beyond the upholstered seat, and return to the lunette in the back.
  for(const u of ends){
    const e=joinery(T,b,-1.658,y+rise(-u),0,P/2,false)
    const {rod,ball}=e
    const a=e.point(u,0,0)
    const yz=(offset,t,c)=> {
      const points=[[.079,.31],[.11,1.072],[.17,1.058],[.19,.929],[.22,.833],[.296,.736],[.402,.679],[.516,.654],[.616,.65],[.638,.605],[.599,.557],[.577,.453],[.539,.035],[.455,.035],[.476,.493],[.375,.494],[.256,.543],[.167,.576]]
      const q=new T.Shape(points.map(([x,v])=>new T.Vector2(x,v)))
      const g=new T.ExtrudeGeometry(q,{depth:t,bevelEnabled:false})
      b.geo(g.translate(0,0,-t/2+offset).translate(...a),c,wood)
    }
    yz(0,.069,walnut)
    for(const k of S) {
      const edge=[[.142,1.064],[.16,.91],[.224,.777],[.333,.686],[.508,.628],[.575,.627]]
      let prev
      for(const [t,y] of edge) {
        const p=[u+k*.034,y,t]
        if(prev)rod(prev,p,.012,carved,wood,5)
        prev=p
      }
      ball(u+k*.028,.617,.574,.025,.057,.055,carved)
    }
    ball(u,1.073,.146,.061,.073,.049,walnut)
    e.face('crown',u,1.016,.197,.09,.174)
    // Deeply fluted curve of each chair cheek, picked out by two glints.
    for(const s of S){
      const arc=[[.191,.952],[.224,.845],[.302,.743],[.431,.691],[.528,.672],[.573,.636]]
      for(let i=1;i<arc.length;i++) {
        const pt=([d,h])=>[u+.015*s,h,d]
        rod(pt(arc[i-1]),pt(arc[i]),.009,s<0?0x8f5e38:0x633721,wood,5)
      }
      rod([u+.014*s,.091,.553],[u+.014*s,.557,.589],.008,carved,wood,5)
    }
    ball(u,.602,.589,.064,.05,.043,walnut)
    rod([u,.012,.531],[u,.074,.531],.055,umber,wood)
  }
}

function radiator(e,a,w){
  const {box,rod}=e
  const n=Math.round(w/.061)
  for(let i=0;i<n;i++) {
    const x=a-w/2+(i+.5)*w/n
    box(x,.522,.123,.034,.846,.109,0xb59465,metal)
    rod([x,.917,.08],[x,.917,.165],.021,0xc7af83,metal,6)
    box(x,.528,.177,.019,.806,.018,0xdbc395,metal)
  }
  for(const k of S){
    const y=.518+k*.38
    rod([a-w*.516,y,.119],[a+w*.516,y,.119],.037,bronze,metal)
    box(a+k*w*.397,.077,.106,.047,.154,.08,bronze,metal)
  }
}

function showcase(e,a,w,closed,shelves) {
  const {box,pic,bead,rod,ball,disk}=e
  box(a,1.11,-.212,w,2.22,.046,closed?0x795533:0x654222)
  box(a,2.071,-.096,w,.027,.155,0xffe2af,light)
  for(const k of S)box(a+k*(w-.044)/2,1.09,-.103,.044,2.18,.267,husk)
  box(a,.19,-.066,w,.366,.195,husk)
  for(const h of [.429,.961,1.52,2.09]){
    box(a,h,-.077,w,.025,.201,0x997046,grain)
    box(a,h,.024,w,.013,.01,leaf,metal)
  }
  if(closed) {
    for(let j=0;j<2;j++)for(let i=0;i<9;i++) {
      const x=a-w*.38+.044*i+j*.584,ht=.205+.077*Math.sin(i*1.7+j*.873)
      box(x,.448+ht/2,-.076,.041,ht,.123,[0x783928,0x585447,0x795d42,0xb42e1f,0xd9b981][(i+j)%5])
      box(x,.493,-.014,.036,.007,.008,leaf,metal)
    }
    for(const k of S) {
      const x=a+k*w*.244
      for(let i=0;i<4;i++)box(x+.015*Math.sin(i*2),1.002+.041*i,-.09,.349,.039,.148,[carved,0x443d32,0x30383e,milk][i])
      box(x,1.669,-.092,.205,.267,.04,walnut)
      box(x,1.671,-.065,.174,.238,.021,milk)
      for(let i=0;i<6;i++)box(x,1.723-.016*i,-.052,i?.117:.061,.003,.004,shade)
    }
  }else if(shelves){
    disk(a,.621,-.116,.179,.043,milk,'ceramic',24)
    e.face('pottery',a,.621,-.071,.351,.351)
    for(const k of S)rod([a+k*.071,.44,-.08],[a+k*.078,.517,-.053],.006,bronze)
    box(a,1.737,-.099,.266,.242,.055,leaf,metal)
    e.face('plaque',a,1.737,-.07,.258,.237)
    for(let i=0;i<3;i++)box(a+i*.011,.981+.012*i,-.091,.288,.011,.105,milk,wood,.059*i)
  }else{
    for(let k=0;k<2;k++){
      const x=a-.105+k*.147
      rod([x,1.538,-.096],[x,1.699-k*.057,-.096],.052,0xd4dcd9,'ceramic',8,.046)
      rod([x,1.68-k*.057,-.096],[x,1.731-k*.057,-.096],.046,0xc8d1ca,'ceramic',8,.017)
      ball(x,1.742-k*.057,-.096,.021,.022,.021,leaf,metal,7)
    }
    for(const [y,l,c] of [[.991,.316,walnut],[1.037,.29,bronze],[1.085,.301,leaf]])box(a,y,-.109,l,.047,.144,c,metal)
    e.face('reliquary',a,1.042,-.035,.28,.059)
    for(const k of S)box(a+k*.117,1.02,-.032,.011,.099,.012,leaf,metal)
    for(let i=0;i<3;i++)box(a,.456+.031*i,-.111,.221,.03,.116,i===1?putty:carved)
  }
  e.mould(a,1.2,.08,w-.045,1.917,[[0,0],[.01,.009,husk],[.018,.006,oak],[.025,-.008,shade]])
  bead(a,1.187,.033,w,2.009,.049,.092,oak)
  if(closed){
    box(a,1.124,.053,.078,1.937,.083,honey)
    for(const k of S)handle(e,a+.048*k,1.14,.095,k)
    for(const y of [.823,1.47,1.92])box(a,y,.06,w,.04,.062,honey,grain)
  }
}
function pilaster(e,u,w) {
  const {box,rod,disk}=e
  box(u,1.203,.055,w,2.214,.12,oak)
  field(e,u,1.202,w*.834,1.851,2,.114)
  for(const k of S)rod([u+k*w*.47,.167,.113],[u+k*w*.47,2.116,.113],.012,oak,wood,6)
  for(const [y,h,g,c] of [[.076,.148,.043,husk],[.163,.041,.063,oak],[.207,.037,.029,honey],[2.09,.046,.017,husk],[2.147,.029,.038,oak],[2.225,.136,.018,carved],[2.308,.032,.068,oak]])
    box(u,y,.102,w+g,h,.147+g*.5,c,grain)
  for(const k of S) {
    if(k>0)e.face('carving',u,2.224,.209,w*.83,.128)
    disk(u+k*w*.32,2.22,.175,.041,.022,oak,wood,9)
    disk(u+k*w*.32,2.22,.197,.023,.009,husk,wood,8)
  }
}

function sidePair(e,a,w){
  e.box(a,1.128,-.114,w,2.262,.153,umber)
  for(const k of S){
    const x=a+k*w*.245
    e.box(x,1.081,-.023,w*.445,2.085,.04,0x607282,glass)
    e.bead(x,1.079,.035,w*.482,2.152,.062,.087,honey)
    e.box(x,.158,.031,w*.427,.202,.062,husk)
    for(const y of [.471,1.014,1.761])
      e.box(x,y,.038,w*.426,.036,.066,honey,grain)
    for(const [v,h] of [[.362,.186],[.741,.51],[1.39,.709],[1.903,.253]])
      e.bead(x,v,.019,w*.375,h,.017,.042,oak)
    handle(e,a+k*.057,1.048,.076,k)
  }
}

// Sweep 86 shows a turned ceiling cup, alternating links, a smoke bell
// and slender stays holding a band around a rounded glass bowl.
function lanterns(T,b,y){
  const brass=0x815534, dark=0x573427
  for(const z of [-2.699,.005,2.708]){
    const p=(v,r=0,a=0)=>[.015+r*Math.cos(a),y+v,z+r*Math.sin(a)]
    const ring=(v,t,r,s,c=brass,m=metal,n=24)=>b.rod(p(v),p(t),r,c,m,n,s)
    function turn(profile,c=brass,m=metal,n=32){
      const g=new T.LatheGeometry(profile.map(([h,r])=>new T.Vector2(r,h)),n)
      b.geo(g.translate(.015,y,z),c,m)
    }
    ring(3.212,3.231,.116,.119,leaf,metal,40)
    turn([[3.207,.104],[3.208,.115],[3.21,.122],[3.216,.122],[3.22,.118]],bronze)
    turn([[3.138,.007],[3.145,.014],[3.157,.014],[3.16,.026],[3.164,.029],
      [3.17,.026],[3.176,.041],[3.183,.049],[3.19,.05],[3.195,.059],[3.2,.06],[3.21,.058]],dark,metal,24)
    // The wire loop runs inside the bronze suspension links.
    const link=new T.TorusGeometry(.0078,.002,5,12).scale(1,1.63,1)
    for(let j=0;j<11;j++){
      b.geo(link.clone().rotateY(.49+j*P/2).translate(...p(3.135-j*.019)),dark,metal)
    }
    b.rod(p(3.148,.011,.5),p(2.844,.011,.5),.0025,umber,metal,6)
    turn([[2.815,.011],[2.881,.009],[2.891,.02],[2.896,.024],[2.902,.023],
      [2.913,.013],[2.927,.011],[2.941,.006]],dark,metal,16)
    turn([[2.84,.134],[2.844,.137],[2.849,.136],[2.86,.122],[2.88,.086],
      [2.894,.045],[2.899,.008]],0xdddcc5,light,36)
    turn([[2.515,.001],[2.519,.014],[2.531,.021],[2.542,.015],[2.55,.02],
      [2.556,.047],[2.571,.074],[2.593,.095],[2.62,.109],[2.653,.115],
      [2.719,.117],[2.776,.117],[2.785,.119]],0xfff6d9,light,40)
    turn([[2.768,.115],[2.769,.12],[2.772,.124],[2.776,.122],[2.785,.122],
      [2.788,.124],[2.791,.119],[2.791,.112],[2.782,.112]],dark,metal,40)
    for(let i=0;i<3;i++){
      const a=i*2*P/3+.323
      b.rod(p(2.78,.127,a),p(2.891,.018,a),.0018,brass,metal,5)
      for(let j=1;j<9;j++){
        b.ball(p(2.78+.0111*j,.127-.0109*j,a),[.0037,.0037,.0037],bronze,metal,5)
      }
      b.rod(p(2.78,.121,a),p(2.78,.132,a),.004,leaf,metal,8)
      b.ball(p(2.78,.132,a),[.006,.006,.006],dark,metal,7)
    }
  }
}

function foyer(T,b,d) {
  const y=d.floor
  mosaic(T,b,y)
  lanterns(T,b,y)
  const west=joinery(T,b,-1.658,y,0,P/2)
  west.box(-.008,1.145,-.057,10.735,2.29,.114,honey)
  for(let i=0;i<20;i++)field(west,-5.36+(i+.5)*10.71/20,1.589,.443,1.076,i,.004)
  canopy(west,0,10.76)
  west.box(0,.997,.036,10.703,.097,.085,husk,grain)
  bench(T,b,y)
  // Notice rack and its little ledge at the front end of the bench.
  west.box(4.905,.484,.292,.801,.934,.544,husk)
  west.box(4.905,.97,.312,.817,.067,.588,oak,grain)
  field(west,4.905,.529,.659,.72,1,.563)
  west.shelf('stool',4.905,1.006,.31,.791,.568)
  west.disk(5.165,.814,.591,.012,.01,leaf)
  west.box(4.905,1.521,.145,.776,1.152,.073,husk)
  west.bead(4.905,1.513,.196,.764,1.147,.048,.054,oak)
  for(const k of S){
    west.box(4.905+k*.148,1.671,.231,.247,.341,.027,umber)
    west.box(4.905+k*.148,1.671,.251,.218,.308,.016,milk)
    for(let j=0;j<6;j++)west.box(4.905+k*.148,1.604+j*.029,.262,j===5?.084:.157,.006,.003,0xad8c6a)
  }
  for(let i=0;i<4;i++)west.box(4.67+.154*i,1.202,.233,.13,.195,.013,[0x699493,0xc0975f,0xeacb9d,0x6896ab][i])
  west.box(4.898,1.096,.264,.696,.095,.051,honey)
  west.box(4.904,2.113,.206,.894,.034,.249,oak)
  const east=joinery(T,b,1.659,y,0,-P/2)
  for(const [l,h,n] of [[-5.348,-2.966,5],[-1.73,-1.13,1],[1.54,2.02,1],[3.09,5.344,5]]){
    east.box((l+h)/2,1.155,-.055,h-l,2.31,.11,honey)
    for(let j=0;j<n;j++)field(east,l+(h-l)*(j+.5)/n,1.164,(h-l)/n-.081,1.976,j,.002)
    east.box((l+h)/2,.092,.032,h-l,.184,.074,husk,grain)
  }
  east.box(.023,2.236,-.082,10.72,.144,.16,husk)
  canopy(east,0,10.708,true)
  for(const [a,w,closed,left] of [[-2.337,1.239,true,true],[-.85,.485,false,true],[1.109,.468,false,false]])
    showcase(east,a,w,closed,left)
  sidePair(east,2.555,1.071)
  for(const x of [-1.612,-1.337,1.54,1.83])pilaster(east,x,.222)
  // Paired open Robert Adam Room doors inside the original reveal.
  // The surveyed opening at x=1.83 runs from z=-.513 to +.749.
  east.box(.118,2.165,-.113,1.531,.139,.35,carved,grain)
  east.box(.118,2.153,-.39,1.33,.106,.439,husk,grain)
  east.box(.118,-.033,-.3,1.342,.076,.633,carved)
  for(let j=0;j<7;j++)east.box(.118+(j-3)*.191,.01,-.303,.189,.009,.61,0x9f7045,'boards')
  east.box(.118,.017,-.023,1.274,.009,.053,bronze,metal)
  for(const k of S){
    const x=.118+k*.372
    east.rod([x,2.093,-.443],[x,2.109,-.443],.038,0x535047,'darkmetal',9)
    east.rod([x,2.092,-.443],[x,2.098,-.443],.025,0xfff9de,light,9)
  }
  for(const k of S){
    const edge=.118+k*.6715
    east.box(edge,1.069,-.115,.081,2.141,.38,husk)
    east.box(edge,1.069,.089,.052,2.141,.039,oak)
    const flute=edge+.046*k
    east.box(flute,1.125,.067,.078,2.113,.089,shade)
    for(let j=0;j<45;j++)east.box(flute,.121+j*.045,.116,.059,.033,.016,oak,grain)
    const leafFrame=elevation(T,b,1.964,y+.019,edge,k>0?P:0,false)
    leafFrame.bead(0,1.036,0,.602,2.072,.069,.062,honey)
    for(const i of S)leafFrame.box(i*.085,1.204,0,.019,1.529,.049,oak)
    leafFrame.box(0,.13,0,.48,.237,.043,honey)
    leafFrame.box(0,.067,.024,.484,.102,.009,bronze,metal)
    for(const v of [.25,.827,1.405])leafFrame.box(0,v,0,.559,.042,.053,honey,grain)
    handle(leafFrame,-k*.235,1.022,.036,k)
  }
  radiator(east,-4.429,.848)
  radiator(east,4.099,.892)
  east.face('cloak',3.311,1.616,.045,.173,.179)
  foldedLift(T,b,east)
  east.box(-3.45,.472,.226,.102,.941,.139,oak)
  east.box(-3.45,.05,.226,.37,.071,.323,husk)
  east.box(-3.45,.946,.226,.364,.072,.31,honey)
  for(let i=0;i<7;i++)east.box(-3.46+(i%3)*.014,1+i*.008,.247,.18,.008,.13,milk)
  const entry=joinery(T,b,0,y,-5.346,0)
  for(const k of S) {
    entry.box(k*1.215,1.23,-.061,.918,2.46,.122,honey)
    entry.box(k*1.332,2.817,-.051,.678,.829,.102,pearl,'plaster')
    field(entry,k*1.15,1.204,.394,1.933,k+1)
    entry.box(k*.73,1.188,.044,.113,2.376,.177,husk)
    entry.box(k*.766,1.179,.118,.029,2.358,.047,oak)
    entry.box(k*.47,2.386,.023,1.04,.139,.093,honey,grain)
  }
  entry.box(.01,2.302,.011,3.331,.105,.111,husk,grain)
  entry.box(0,2.437,.026,3.352,.077,.156,oak,grain)
  entry.box(0,2.763,-.118,2.046,.678,.057,0xb6ccce,glass)
  archSpandrel(entry,0,2.603,1.013,3.23,-.081,.087,pearl,'plaster',.553)
  for(const t of [-.808,-.403,0,.403,.808]){
    const h=.166+.551*Math.sqrt(1-(t/1.012)**2)
    entry.box(t,2.436+h/2,-.057,.028,h,.037,husk)
  }
  for(let j=0;j<2;j++)entry.box(0,2.584+j*.204,-.056,1.997,.033,.038,husk,grain)
  for(let j=0;j<22;j++){
    const p=i=>[Math.cos(P*i/22)*1.011,2.603+.548*Math.sin(P*i/22),.007]
    entry.rod(p(j),p(j+1),.037,husk,wood,6)
  }
  for(const k of S) {
    entry.box(k*.385,1.139,-.718,.793,2.275,.055,0xc5dada,glass)
    entry.bead(k*.384,1.13,-.678,.761,2.261,.092,.091,honey)
    for(const j of [-1,1])entry.box(k*.384+j*.156,1.19,-.637,.019,1.898,.038,oak)
    for(const h of [.236,.866,1.474,2.073])entry.box(k*.384,h,-.636,.64,.044,.041,oak,grain)
    handle(entry,k*.067,1.047,-.576,k)
    entry.box(k*.376,.127,-.619,.725,.201,.045,bronze,metal)
    const reveal=joinery(T,b,k*.764,y,-5.707,-k*P/2)
    reveal.box(0,1.169,-.032,.708,2.338,.073,husk)
    field(reveal,0,1.123,.562,1.998,k+2,.006)
    const street=elevation(T,b,k*.845,y,-6.819,-k*P/2)
    street.box(.147*k,1.17,-.027,1.276,2.34,.06,linen,'plaster')
    for(const [yy,h]of [[.414,.488],[1.26,.957],[1.996,.328]]){
      street.bead(0,yy,.035,.739,h,.045,.061,milk,'plaster')
      street.box(0,yy,.017,.602,h-.128,.027,pearl,'plaster')
    }
    street.box(.448*k,1.17,.045,.084,2.339,.119,milk,'plaster')
    street.box(.633*k,1.17,.042,.271,2.34,.116,milk,'plaster')
    entry.attach()
    for(const i of S)entry.disk(k*.376+i*.295,.173,-.593,.006,.007,strike,metal,6)
  }
  // A lined soffit closes the narrow vestibule between the paired jambs.
  entry.box(0,2.305,-.358,1.531,.101,.691,husk,grain)
  entry.box(0,2.25,-.352,1.421,.014,.641,oak,grain)
  entry.box(0,2.235,.067,1.381,.173,.195,0xc9b894,'ceramic')
  for(let j=0;j<3;j++)entry.box(0,2.182+j*.026,.169,1.216,.015,.009,0x675844,'darkmetal')
  entry.box(1.199,.336,.134,.591,.596,.154,0x9d221f,'ceramic')
  for(const k of S){
    const x=1.199+k*.125
    entry.rod([x,.068,.246],[x,.445,.246],.068,0xa2261d,'ceramic',10)
    entry.rod([x,.445,.246],[x,.479,.246],.068,0xaa2b21,'ceramic',10,.029)
    entry.box(x,.257,.311,.067,.127,.009,milk)
    entry.box(x,.498,.243,.134,.021,.051,0x2e241d,'darkmetal')
  }
  const top=elevation(T,b,.026,y,5.355,P)
  archSpandrel(top,0,2.586,1.443,3.23,-.091,.168,pearl,'plaster',.351)
  for(const k of S){
    top.box(k*1.555,1.616,-.031,.238,3.23,.112,honey)
    top.box(k*1.469,1.322,.039,.072,2.563,.064,husk)
    top.box(k*1.525,2.599,.066,.219,.079,.164,oak)
    top.box(k*1.541,2.935,.047,.251,.589,.085,pearl,'plaster')
  }
  for(let j=0;j<26;j++){
    const p=i=>[Math.cos(P*i/26)*1.446,2.603+.355*Math.sin(P*i/26),.083]
    top.rod(p(j),p(j+1),.029,milk,'plaster',6)
  }
  top.box(-1.142,2.955,.133,.482,.268,.039,0x2c2721,'darkmetal')
  top.box(-1.142,2.955,.156,.451,.24,.008,0x171a1d,'darkmetal')
  // Small freestanding easel on the display side, facing the street doors.
  b.wall(0,0)
  const sign=elevation(T,b,1.233,y,-2.218,P+.255,false)
  for(const k of S){
    sign.rod([k*.239,.012,.048],[k*.082,1.329,-.062],.019,milk,'plaster')
    sign.ball(k*.239,.032,.048,.035,.035,.035,milk,'plaster')
    sign.band(k*.093,1.219,-.027,.071,.014,.026,milk,'plaster',10)
  }
  sign.rod([0,.01,-.279],[0,1.171,0],.016,milk,'plaster')
  sign.rod([-.114,1.23,.013],[.114,1.23,.013],.017,milk,'plaster')
  sign.ball(0,1.321,0,.046,.072,.029,milk,'plaster')
  for(const k of S){
    sign.band(.134*k,1.257,.012,.042,.012,.023,milk,'plaster',10,-.21,P*1.478)
    sign.ball(k*.196,1.248,.021,.016,.021,.018,pearl,'plaster')
  }
  sign.box(0,.421,-.009,.385,.037,.043,milk)
  sign.box(0,.967,.033,.573,.458,.036,0x392317)
  sign.bead(0,.967,.056,.606,.49,.014,.037,leaf,metal)
  sign.pic(0,.967,.064,.575,.456,'notice')
  sign.box(0,.705,.03,.649,.042,.115,milk)
}


function portrait(e,u,v,w,h,name) {
  const {box,bead,pic,disk,ball}=e
  box(u,v,.045,w,h,.076,umber)
  bead(u,v,.097,w,h,.081,.065,bronze,metal)
  bead(u,v,.126,w-.025,h-.025,.018,.03,leaf,metal)
  bead(u,v,.131,w-.134,h-.134,.022,.019,strike,metal)
  bead(u,v,.114,w-.165,h-.165,.01,.016,0x704125)
  pic(u,v,.101,w-.177,h-.177,name)
  for(const i of S)for(const j of S){
    const x=u+i*(w/2-.057),y=v+j*(h/2-.057)
    disk(x,y,.136,.052,.021,leaf,metal,9)
    for(const [dx,dy] of [[-.066,0],[0,-.066]])ball(x+i*dx,y+j*dy,.146,.026,.031,.017,leaf,metal,6)
  }
  box(u,v-h/2+.028,.161,.188,.034,.009,leaf,metal)
}
function cornice(e,u,L,full=true) {
  const {course,box}=e
  for(const [y,h,d,c] of [[3.486,.038,.048,putty],[3.536,.061,.074,milk],[3.591,.052,.09,linen],[3.645,.055,.112,milk],[5.401,.044,.072,linen],[5.458,.08,.093,milk],[5.527,.057,.112,putty],[5.615,.106,.134,pearl],[5.7,.073,.156,linen],[5.769,.078,.211,milk],[5.928,.248,.042,linen],[6.041,.029,.143,milk]]){
    if(full||y>5)course(u,y,L,h,.006,d,c,'plaster')
  }
  const n=Math.round(L/.101)
  for(let j=0;j<n;j++)box(u-L/2+L*(j+.5)/n,5.568,.157,.057,.077,.043,milk,'plaster')
}
function pilasterPlaster(e,u) {
  const {box}=e
  box(u,4.517,.029,.249,1.731,.083,milk,'plaster')
  for(const [v,w,h,t,c] of [[3.69,.277,.056,.089,linen],[5.297,.271,.06,.082,linen],[5.34,.317,.039,.095,milk],[5.39,.344,.038,.114,pearl]])
    box(u,v,t,w,h,.094,c,'plaster')
}
function mahogany(e,u,w,base,braid=true) {
  const {box,pic}=e
  const h=1.267-base
  box(u,base+h/2,-.027,w,h,.105,0x673424)
  for(let v=1.028;v>base;v-=.256) {
    box(u,v,.032,w,.017,.016,0x3e221d,grain)
    box(u,v-.014,.031,w,.012,.027,0x844534,grain)
  }
  box(u,1.263,.026,w,.082,.153,walnut,grain)
  box(u,1.309,.036,w,.022,.145,carved,grain)
  if(!braid)return
  box(u,1.135,.045,w,.184,.045,umber,grain)
  const n=Math.round(w/.944)
  for(let i=0;i<n;i++)pic(u+w*((i+.5)/n-.5),1.14,.071,w/n,.126,'braid',0xe7c99d)
  for(const k of S){
    box(u,1.14+k*.081,.071,w,.022,.052,carved,grain)
    box(u,1.14+k*.066,.081,w,.008,.014,leaf,metal)
  }
}
function lintel(e,u,h,w,base=0) {
  const {box}=e
  for(const [offset,s,t,d,c] of [[.106,.184,.018,.104,walnut],[.192,.041,.047,.092,umber],[.142,.023,.079,.04,carved],[.112,.024,.074,.04,rail],[.046,.062,.043,.112,0x683e2b],[.011,.022,.028,.121,umber]]){
    for(const k of S)box(u+k*(w/2+offset),base+(h-base)/2+offset/2,t,s,h-base+offset,d,c)
    box(u,h+offset,t+.001,w+2*offset+s,s,d,c,grain)
  }
}
function backDoor(e) {
  const {box,rod,ball,bead,disk,solid,band,pic}=e
  box(0,-.519,-.016,1.534,2.465,.074,0x130f12)
  for(const k of S) {
    box(.376*k,-.526,.033,.74,2.418,.052,0x241819)
    for(const [v,h] of [[-1.316,.565],[-.444,1.002],[.356,.407]]) {
      bead(.376*k,v,.069,.568,h,.041,.024,0x392221)
      box(.376*k,v,.066,.457,h-.119,.021,0x261b1d)
    }
    box(.376*k,-1.65,.073,.688,.157,.053,bronze,metal)
    handle(e,.086*k,-.694,.11,k)
  }
  lintel(e,0,.686,1.495,-1.745)
  box(0,1.078,.084,1.986,.418,.156,walnut,grain)
  for(const k of S){
    box(k*.865,1.076,.161,.227,.398,.093,umber)
    ball(k*.865,1.083,.212,.073,.113,.018,leaf,metal)
  }
  for(const [v,w,h,c] of [[1.287,2.096,.081,umber],[1.347,2.199,.054,carved],[1.441,1.891,.142,walnut]])box(0,v,.109,w,h,.296,c,grain)
  const half=[[.743,1.49],[.667,1.504],[.514,1.605],[.451,1.701],[.426,1.898],[.469,1.989],[.511,2.033],[.424,2.056],[.352,2.144],[.261,2.282],[.191,2.316],[.12,2.3]]
  solid([...half,...half.map(([x,y])=>[-x,y]).reverse()],0,.162,walnut,wood)
  for(const s of S) {
    for(let i=0;i<half.length-1;i++)rod([s*half[i][0],half[i][1],.17],[s*half[i+1][0],half[i+1][1],.17],.022,carved,grain)
    const x=.845*s
    rod([x,1.492,.115],[x,1.674,.115],.079,bronze,metal,9,.033)
    ball(x,1.721,.116,.109,.109,.109,bronze,metal)
    rod([x,1.798,.115],[x,1.819,.115],.103,leaf)
    ball(x,1.867,.116,.038,.056,.038,leaf,metal)
  }
  pic(0,1.789,.188,.476,.473,'clock')
  band(0,1.789,.181,.322,.096,.031,walnut,wood,40,0,2*P-.0001)
  band(0,1.789,.203,.256,.027,.022,leaf,metal,40,0,2*P-.0001)
  for(let i=-4;i<=4;i++)rod([.013*i,2.104,.172],[.028*i,2.328,.185],.014,leaf,metal,6,.021)
}
function bust(e,u,left) {
  const {box,rod,ball}=e
  const marble=left?0xd9c7b1:0xe6d5b6
  box(u,-.075,.195,.242,.798,.246,marble,stone)
  box(u,-.472,.195,.296,.063,.302,linen,stone)
  box(u,.271,.195,.275,.092,.275,marble,stone)
  box(u,.188,.327,.137,.072,.013,bronze,metal)
  rod([u,.324,.193],[u,.359,.193],.107,linen,stone,12)
  rod([u,.352,.193],[u,.439,.193],.089,marble,stone,12,.061)
  rod([u,.428,.193],[u,.617,.193],.101,marble,stone,12,.204)
  ball(u,.602,.193,.221,.092,.121,marble,stone,10)
  rod([u,.613,.193],[u,.774,.193],.079,marble,stone,10,.059)
  ball(u,.794,.203,.104,.139,.111,marble,stone,12)
  ball(u,.747,.246,.077,.091,.081,marble,stone,9)
  ball(u,.786,.315,.017,.033,.026,marble,stone,7)
  for(const k of S) {
    rod([u+k*.072,.609,.274],[u+.007,.487,.318],.02,linen,stone,6)
    ball(u+k*.095,.784,.197,.017,.028,.019,marble,stone,7)
    rod([u+k*.016,.812,.308],[u+k*.057,.809,.294],.009,linen,stone,6)
  }
  if(left)for(let i=-3;i<=3;i++)ball(u+.028*i,.911-.004*i*i,.223,.031,.042,.06,marble,stone,6)
}
function windowHall(e,stained) {
  const {box,course,pic,band,solid,disk,rod,ball}=e
  const sign=stained?1:-1, r=1.193, y=3.755, x=0
  // The south recess holds the coloured glass, the north is an internal window.
  box(0,1.107,-.153,2.491,.403,.249,linen,'plaster')
  box(0,1.365,-.061,2.554,.117,.314,milk,'plaster')
  archSpandrel(e,0,y,r,5.656,-.208,.215,linen)
  for(const i of S) {
    box(i*(r+.032),2.543,-.056,.081,2.467,.246,milk,'plaster')
    const u=i*1.352
    disk(u,5.07,.008,.264,.041,putty,'plaster')
    disk(u,5.07,.046,.233,.066,pearl,'plaster')
    disk(u,5.07,.107,.184,.025,linen,'plaster')
  }
  for(const [ray,width,t,d,c] of [[1.238,.049,-.198,.282,milk],[1.296,.063,0,.065,pearl],[1.395,.102,.008,.081,milk],[1.454,.057,0,.125,pearl],[1.475,.027,.068,.078,milk]]) {
    band(x,y,t,ray,width,d,c)
  }
  solid([[-.126,5.35],[.126,5.35],[.072,5.042],[-.072,5.042]],.092,.103,milk)
  box(0,5.323,.143,.291,.049,.178,pearl,'plaster')
  if(stained) {
    pic(0,2.498,-.174,2.389,2.178,'glass')
    pic(0,4.266,-.176,2.387,1.338,'rose')
    for(const i of S)box(i*.401,3.071,-.132,.061,3.344,.088,carved)
    for(let j=0;j<3;j++)box(0,1.986+j*.531,-.147,2.38,.011,.033,0x604431,'darkmetal')
    box(0,3.584,-.118,2.417,.132,.172,walnut,grain)
    box(0,3.638,-.034,2.469,.048,.077,carved,grain)
    band(0,3.763,-.193,1.194,.043,.094,walnut,wood)
  }else{
    box(0,3.279,-.276,2.446,3.712,.108,0x9a795a,'plaster')
    box(0,2.481,-.174,2.393,2.028,.043,0xb7aea0,glass)
    for(let i=0;i<3;i++) {
      const u=(i-1)*.781
      box(u,2.46,-.078,.026,1.775,.059,carved)
      for(let j=0;j<5;j++) {
        const a=u+(j-2)*.119
        rod([a,1.458,.014],[a,1.613,.014],.027,carved,wood,7,.047)
        rod([a,1.615,.014],[a,1.842,.014],.047,rail,wood,7,.019)
      }
    }
    for(const i of S) {
      for(const j of [.391,1.155]){
        const u=i*j
        box(u,2.479,-.012,.102,2.023,.103,husk)
        box(u,1.663,.008,.162,.477,.156,carved)
        rod([u,1.919,.032],[u,3.33,.032],.069,carved,wood,12)
        for(let a=-2;a<=2;a++)rod([u+a*.018,1.996,.094],[u+a*.018,3.255,.094],.007,husk,grain,5)
        for(const v of [1.87,1.94,3.284,3.358])box(u,v,.047,.166,.043,.167,walnut)
      }
      ball(i*.391,3.749,-.023,.101,.118,.099,bronze,wood)
      box(i*.391,3.801,-.017,.19,.027,.181,carved)
      ball(i*.391,3.896,-.023,.028,.03,.027,walnut)
    }
    for(const v of [2.307,2.859])box(0,v,-.095,2.352,.036,.039,husk,grain)
    for(const [v,h,t,c] of [[1.446,.064,.03,carved],[1.863,.056,.04,carved],[1.906,.036,.035,husk],[3.421,.11,.031,walnut],[3.512,.081,.033,carved],[3.591,.075,.034,husk]])
      box(0,v,0,2.39,h,.18+t,c,grain)
  }
}

// One F.16 front for both the landing and the Hall on its own storey.
export function hallLanding(T,b,hallSide=false) {
  // The near-side cut must follow the owner of the room, including its mask.
  b.wall(0,hallSide?1:-1)
  const front=elevation(T,b,-.025,0,6.443,0,false)
  for(const k of S) {
    front.box(k*1.837,1.159,-.1,2.265,2.411,.204,linen,'plaster')
    mahogany(front,k*1.991,1.96,-.045,false)
  }
  front.box(0,4.184,-.098,5.94,3.718,.203,linen,'plaster')
  cornice(front,0,5.94,false)
  hallDoor(front)
  // The Grand Hall door is normally folded into the sides of the deep reveal.
  // The 45 mm landing step returns to the Hall floor at the inner pair.
  front.box(0,-.071,-.567,1.51,.051,1.152,0xd4bfa8,stone)
  front.box(0,-.022,-1.032,1.46,.042,.221,0x754932,grain)
  front.box(0,-.006,-.921,1.46,.01,.019,leaf,metal)
  front.box(0,-.039,-.082,1.506,.013,.063,leaf,metal)
  for(const k of S){
    const jamb=elevation(T,b,-.025+k*.71,-.045,5.933,-k*P/2,false)
    jamb.box(0,1.177,-.038,1.006,2.356,.089,walnut)
    jamb.box(-k*.073,1.138,.026,.738,2.273,.066,0x44231c)
    for(const [h,ht] of [[.417,.56],[1.227,.812],[1.956,.372]]){
      panel(jamb,-k*.073,h,.05,.568,ht,true)
    }
    jamb.box(.179*k,1.18,.081,.078,.432,.012,bronze,metal)
    jamb.bead(.179*k,1.18,.089,.072,.422,.004,.007,leaf,metal)
    for(const y of [.2,1.22,2.08])jamb.box(-.414*k,y,.065,.024,.099,.03,bronze,metal)
    jamb.disk(.179*k,.887,.068,.049,.068,bronze)
    jamb.ball(.179*k,.887,.158,.047,.048,.039,leaf,metal)
  }
  front.box(0,2.344,-.567,1.413,.062,1.151,walnut,grain)
  // Two recessed fields line the soffit of the deep opening (sweep 018).
  for(const k of S){
    for(const j of S){
      front.box(k*.318+j*.287,2.305,-.55,.018,.016,.788,umber)
      front.box(k*.318,2.305,-.55+j*.386,.56,.016,.018,umber,grain)
    }
    front.box(k*.717,1.156,-1.052,.066,2.318,.297,walnut)
  }
  dressLanding(front)
}

// Masonry between the 280 mm Hall shell and the measured F.16 face.
// Close the returns around the existing folded jambs, leaving the recess
// open to the backs of the main pair. The outer finish is interpretive.
export function landingReturns(T,b) {
  b.wall(0,1)
  const facade=elevation(T,b,-.025,0,6.443,0,false)
  for(const k of S){
    facade.box(k*1.873,1.14,-.529,2.194,2.37,.68,linen,'plaster')
    const side=elevation(T,b,-.025+k*2.97,0,6.009,k*P/2,false)
    mahogany(side,0,.868,-.045,false)
  }
  facade.box(0,4.187,-.53,5.94,3.716,.678,linen,'plaster')
  facade.box(0,6.043,-.527,5.94,.024,.685,pearl,'plaster')
  landingWings((x,z)=>elevation(T,b,x,0,z,0,false))
}

function staircase(T,b) {
  hallLanding(T,b)
  const rear=elevation(T,b,-.025,0,11.713,P)
  rear.box(0,3.351,-.091,5.94,5.389,.182,linen,'plaster')
  for(const s of S){
    rear.box(s*1.861,-.487,-.117,2.218,2.521,.186,linen,'plaster')
    mahogany(rear,s*1.975,1.981,-1.709)
    pilasterPlaster(rear,s*1.003)
    bust(rear,s*2.741,s<0)
  }
  cornice(rear,0,5.94)
  portrait(rear,-2.048,2.487,1.312,2.287,'provost')
  portrait(rear,2.013,2.376,1.571,2.148,'justice')
  portrait(rear,0,4.524,1.329,1.698,'medal')
  backDoor(rear)
  for(const side of S){
    const X=side>0?2.945:-2.995,Y=-side*P/2
    const wall=elevation(T,b,X,0,9.774,Y)
    const box=(z,v,t,w,h,d,c,m='plaster')=>wall.box((z-9.774)*side,v,t,w,h,d,c,m)
    const span=(lo,hi,bot,top)=>box((lo+hi)/2,(bot+top)/2,-.087,hi-lo,top-bot,.179,linen)
    span(6.38,8.581,2.379,6.054)
    span(6.38,6.565,-.045,2.39)
    span(7.819,8.581,-.045,2.393)
    span(10.967,11.747,-1.36,6.054)
    span(8.581,10.967,5.52,6.054)
    for(const [a,c]of [[6.387,8.58],[10.968,11.713]])cornice(wall,side*((a+c)/2-9.774),c-a)
    for(const h of [5.413,5.512,5.626,5.745,5.971])
      wall.box(0,h,.048,2.395,h>5.9?.154:.105,.147,h===5.745?milk:pearl,'plaster')
    for(const z of [8.001,11.56])pilasterPlaster(wall,side*(z-9.774))
    const door=(7.19-9.774)*side
    for(const s of S)wall.box(door+s*.628,1.172,.038,.124,2.445,.159,walnut)
    wall.box(door,2.392,.036,1.385,.136,.152,walnut,grain)
    wall.box(door,2.451,.085,1.422,.033,.092,carved,grain)
    passageSign(wall,door,side)
    // Frosted half bowl above each side passage.
    wall.ball(door,2.792,.052,.238,.118,.146,pearl,light,12)
    wall.rod([door-.204,2.834,.115],[door+.204,2.834,.115],.026,milk,light,9)
    for(const j of S){
      const lining=elevation(T,b,X+side*.154,-.045,7.19+j*.564,j<0?0:P,false)
      lining.box(0,1.178,-.009,.338,2.352,.06,walnut)
      lining.box(.019,1.178,.021,.041,2.352,.016,carved)
    }
    wall.box(door,2.343,-.161,1.15,.042,.324,walnut,grain)
    if(side>0){
      const opening=elevation(T,b,X+.28,-.045,7.744,P,false)
      opening.box(0,1.138,.031,.665,2.277,.059,0x371d18)
      for(const [y,h] of [[.461,.658],[1.336,.866],[2.026,.247]])panel(opening,0,y,.06,.547,h,true)
      handle(opening,-.231,1.073,.091)
    }
    mahogany(wall,(9.802-9.774)*side,3.823,-1.372)
    windowHall(wall,side>0)
    if(side<0) {
      // F.16 steps out beyond the northern side doorway.
      const wing=elevation(T,b,-4.45,0,6.363,0)
      wing.box(0,1.393,-.09,2.91,2.882,.183,linen,'plaster')
      mahogany(wing,0,2.91,-.051,false)
      wing.box(0,2.809,.038,2.91,.07,.137,pearl,'plaster')
      const returnWall=elevation(T,b,-4.45,0,7.863,P)
      returnWall.box(0,1.393,-.09,2.91,2.882,.183,linen,'plaster')
      mahogany(returnWall,0,2.91,-.051,false)
      returnWall.box(0,2.809,.038,2.91,.07,.137,pearl,'plaster')
    }
  }
  // Joinery below the landing follows the receding edges of the 9-tread run.
  for(const side of S){
    const x=side>0?1.185:-1.215
    const pan=elevation(T,b,x+side*.055,0,0,-side*P/2)
    const uv=(z,v)=>[z*side,v]
    pan.solid([uv(7.672,-3.016),uv(9.862,-1.786),uv(9.862,-1.033),uv(8.069,-.117),uv(7.672,-.117)],-.077,.096,husk,wood)
    for(const [drop,r,c] of [[0,.048,walnut],[-.076,.019,carved],[-.121,.013,rail]])
      pan.rod([8.076*side,-.137+drop,.043],[9.862*side,-1.034+drop,.043],r,c,wood)
    for(const z of [7.717,8.114,8.529,8.972,9.431,9.804]){
      const y=-3.036+(z-7.66)*.556,t=-.187-Math.max(0,z-8.066)*.507
      pan.box(z*side,(y+t)/2,.033,.045,t-y,.042,carved)
    }
    for(const y of [-1.411,-1.479])pan.box(8.756*side,y,.046,2.135,.03,.047,oak,grain)
    // Oak cheeks under the low segmental arch at the top of the foyer.
    const approach=elevation(T,b,side>0?1.445:-1.385,-3.595,6.02,-side*P/2)
    approach.box(0,1.344,-.062,1.141,2.684,.12,honey)
    panel(approach,0,1.555,.002,.85,1.912)
    approach.box(0,2.579,.021,1.167,.121,.087,husk,grain)
    approach.box(0,2.644,.043,1.175,.044,.113,oak,grain)
  }
  const crossing=elevation(T,b,-.015,0,8.155,P)
  crossing.box(0,-.198,.016,2.536,.326,.116,walnut,grain)
  for(const [y,h,t,c] of [[-.064,.044,.064,carved],[-.119,.041,.061,rail],[-.26,.023,.059,carved],[-.317,.054,.081,walnut]])
    crossing.box(0,y,t,2.519,h,.076,c,grain)
  // Section of plaster return exposed underneath the first-floor landing.
  const arch=elevation(T,b,.03,0,6.494,P)
  archSpandrel(arch,0,-1.019,1.417,-.287,-.048,.121,pearl,'plaster',.384)
}

export function build(T,b,d) {
  if(d.id==='foyer')foyer(T,b,d)
  if(d.id==='stairs')staircase(T,b)
  b.wall(0,0)
}

// Folded stair lift in the foyer sweep. Sweep facing Stair 5 records
// a white ramp lip, satin guard, shallow side return, two face fixings
// and four steel feet. Small joints and fasteners are reconstructed.
function foldedLift(T,b,east){
  const {box,rod,disk,point}=east
  const satin='silver', enamel='ceramic',rubber='darkmetal'
  const rim=0xf1f1ec,grey=0xc1c9d1,shadow=0x292b2e,steel=0xa1a9b0
  // Round the four corners in profile, then roll the front and back
  // edges. Even at a grazing angle there is a narrow highlight.
  function casing(u,y,d,w,h,t,r,c,m=enamel,angle=0,tilt=0){
    // Two quarter-rolls joined by a straight side. Analytic normals are
    // shared by the planar faces and the rolled edge, with no crease at
    // the tangencies. Keep all casings in the east-wall batch.
    const x=w/2-r,v=h/2-r,s=Math.min(.0045,t*.22,r*.65)
    const samples=r>.012?5:3, count=4*(samples+1), loops=6
    const positions=[],normals=[],indices=[]
    for(let ring=0;ring<loops;ring++){
      const side=ring<3?-1:1
      const a=(ring<3?ring-2:ring-3)*P/4
      const co=Math.cos(a),si=Math.sin(a)
      const z=side*(t/2-s)+si*s,rad=r-s+s*co
      for(let k=0;k<4;k++)for(let j=0;j<=samples;j++){
        const arc=(k+j/samples)*P/2,dx=Math.cos(arc),dy=Math.sin(arc)
        positions.push((k===0||k===3?x:-x)+rad*dx,(k<2?v:-v)+rad*dy,z)
        normals.push(dx*co,dy*co,si)
        if(ring){
          const i=k*(samples+1)+j,base=count*(ring-1)
          const l=base+i,h=base+(i+1)%count
          indices.push(l,h,h+count,l,h+count,l+count)
        }
      }
    }
    const back=count*loops,front=back+1,f=back-count
    positions.push(0,0,-t/2,0,0,t/2)
    normals.push(0,0,-1,0,0,1)
    for(let i=0;i<count;i++){
      const j=(i+1)%count
      indices.push(back,j,i,front,f+i,f+j)
    }
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(positions,3))
    g.setAttribute('normal',new T.Float32BufferAttribute(normals,3))
    g.setIndex(indices)
    g.rotateX(tilt).rotateY(-P/2+angle).translate(...point(u,y,d))
    b.geo(g,c,m)
  }
  function bolt(u,y,t,r=.008){
    disk(u,y,t,r,.001,shadow,rubber,12)
    disk(u,y,t+.001,r*.91,.0008,steel,satin,12)
    rod([u,y,t+.0018],[u,y,t+.0038],r*.82,rim,satin,12,r*.63)
    disk(u,y,t+.0038,r*.33,.0003,shadow,rubber,6)
  }
  // Feet follow the slope of the mosaic, independently of the carriage.
  const posts=[3.956,4.323,4.701,5.151]
  for(const u of posts){
    const base=rise(u),h=.455+.5043*(u-3.712)
    box(u,base+.001,.251,.14,.008,.144,shadow,rubber)
    box(u,base+.009,.251,.132,.009,.137,grey,satin)
    casing(u,(base+h)/2,.251,.051,h-base,.057,.005,grey,satin)
    box(u,h,.251,.052,.004,.058,steel,satin)
    box(u,base+.017,.251,.062,.008,.068,steel,satin)
    for(const s of S)for(const t of S){
      const x=u+s*.049,z=.251+t*.051
      rod([x,base+.013,z],[x,base+.016,z],.012,steel,satin,12)
      rod([x,base+.016,z],[x,base+.024,z],.0085,rim,satin,6)
      rod([x,base+.024,z],[x,base+.027,z],.0048,grey,satin,10)
    }
  }
  for(const dy of [.106,.403]){
    rod([3.712,dy,.3],[5.336,dy+.819,.3],.0165,grey,satin,18)
    rod([3.703,dy-.0045,.3],[3.713,dy+.0005,.3],.0163,steel,satin,18,.017)
    for(const u of posts){
      const h=dy+(u-3.712)*.5043
      box(u,h,.283,.052,.055,.04,steel,satin)
      bolt(u,h,.313)
    }
  }
  // Rounded carriage, separated top cap and recessed instrument fascia.
  casing(4.78,1.259,.253,.743,.313,.095,.018,steel,satin)
  box(4.78,1.422,.253,.716,.015,.081,shadow,rubber)
  casing(4.78,1.441,.25,.752,.025,.078,.005,rim,satin)
  casing(4.958,1.351,.303,.329,.069,.006,.006,0x1c3646)
  box(4.751,1.351,.304,.065,.066,.006,0x161921,enamel)
  box(4.751,1.351,.307,.056,.056,.002,0x242735,enamel)
  casing(4.968,1.351,.307,.034,.032,.003,.007,0xd17529)
  // Paper service plate. Avoid approximating the printed copy at scale.
  box(4.457,1.352,.302,.074,.064,.002,0xd8d4c9,enamel)
  disk(4.443,1.352,.303,.015,.0003,0x57514b,enamel,16)
  disk(4.443,1.352,.3033,.012,.0003,0xcac6bc,enamel,16)
  for(let i=0;i<3;i++)box(4.475,1.365-i*.012,.3035,.021,.003,.001,0x635c52,enamel)
  // The visible guard curves continuously over the top of the ramp.
  for(const k of S){
    const u=4.69+k*.544
    rod([4.78+k*.366,1.295,.266],[u,1.295,.266],.018,grey,satin,18)
    rod([4.78+k*.364,1.295,.266],[4.78+k*.384,1.295,.266],.022,shadow,rubber,18)
    const bend=new T.TorusGeometry(.046,.018,18,12,P/2)
    b.geo(bend.rotateZ(k===1?0:P/2).rotateY(-P/2)
      .translate(...point(u,1.249,.266)),grey,satin)
    rod([u+k*.046,1.249,.266],[u+k*.046,.479,.266],.018,grey,satin,18)
  }
  rod([5.184,1.234,.304],[5.184,1.234,.075],.023,rim,satin,22)
  disk(5.184,1.234,.069,.024,.008,grey,satin,22)
  // White inner ramp kicks back towards the guard. The folded plate
  // hides the drive and leaves a narrow gasket visible at the ends.
  casing(4.682,.831,.327,1.141,.95,.021,.038,0xf9f9f7,enamel,0,-.058)
  casing(4.682,.778,.358,1.191,.872,.026,.009,shadow,rubber)
  casing(4.682,.778,.381,1.191,.875,.024,.006,0xbbbfc3)
  box(4.682,1.214,.38,1.179,.008,.029,rim,satin)
  box(4.682,.344,.38,1.179,.007,.029,steel,satin)
  for(const s of S){
    bolt(4.682+s*.167,.961,.393,.012)
    for(const y of [.439,1.04])bolt(4.682+s*.564,y,.393,.004)
    const u=4.682+s*.6
    rod([u,.356,.367],[u,1.201,.367],.0065,steel,satin,12)
    for(const y of [.414,.788,1.135]){
      rod([u,y-.04,.367],[u,y+.04,.367],.009,rim,satin,12)
      rod([u,y-.004,.367],[u,y+.004,.367],.0094,shadow,rubber,12)
    }
  }
  casing(5.34,.778,.291,.191,.871,.016,.005,0xbec6cd,enamel,.969)
  box(5.394,.778,.212,.009,.868,.018,steel,satin,.969)
  // Call station fixed to the panelling, just clear of the radiator.
  casing(3.606,1.064,.042,.094,.151,.055,.011,0xe5e2d6)
  for(const s of S){
    disk(3.606,1.064+s*.029,.07,.019,.006,steel,satin,16)
    disk(3.606,1.064+s*.029,.076,.014,.003,s<0?0x3b464c:0x962a20,enamel,16)
  }
}


