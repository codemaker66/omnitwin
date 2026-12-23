// Grand Hall DN01. The survey is read looking straight at the fireplace
// wall, with u increasing to the right. z is projection from the plaster.
// The leaf divisions and hardware follow stations 33 and 34. Fit the head
// and threshold to the existing opening under the projecting board.
const {PI,sin,cos}=Math
const seam=8.505,centre=8.53,axis=.968,stock=.031
const oak=0x743f28,wood=0x733c24,line=0x301912,brass=0xe3ba6a,aged=0xb58a48
const bronze=0x69482b,steel=0x393737,aluminium=0xc7c4b8,ivory=0xf5f5e8
const gold='brass',metal='darkmetal',enamel='ceramic'

export function fireExit(T,b,pos,box,rod){
  const world=new T.Matrix4().makeRotationY(PI*.5).setPosition(...pos(0,0,0))
  function solid(geom,col,mat){
    geom.applyMatrix4(world)
    b.geo(geom,col,mat)
  }

  // Rolled edges catch the light on the housing, handles and fasteners.
  // Share the face normal across the long flat part and cut the radius
  // directly into the stock. The curved operators also bend in depth.
  function cast(x,y,z,w,h,d,r,c,m=gold,bend=null){
    const g=new T.BoxGeometry(w,h,d,6,bend?32:6,6)
    const {position:p,normal:n}=g.attributes
    const q=new T.Vector3(),v=new T.Vector3(),half=new T.Vector3(w/2-r,h/2-r,d/2-r)
    const lo=half.clone().negate()
    for(let i=0;i<p.count;i++){
      // Concentrate the two outside strips on each side in the roll.
      const edge=(a,s)=>Math.abs(a)<s*.08?0:Math.sign(a)*(s*.5-1.5*r*(1-2*Math.abs(a)/s))
      const a=edge(p.getX(i),w),k=bend?p.getY(i):edge(p.getY(i),h),t=edge(p.getZ(i),d)
      q.set(a,k,t).clamp(lo,half)
      v.set(a,k,t).sub(q).normalize()
      q.addScaledVector(v,r)
      if(bend){
        const [dx,dz]=bend(q.y,q.x)
        q.x+=dx;q.z+=dz
      }
      p.setXYZ(i,x+q.x,y+q.y,z+q.z)
      n.setXYZ(i,v.x,v.y,v.z)
    }
    if(bend)g.computeVertexNormals()
    solid(g,c,m)
  }

  // Profile stations give inset, projection and amount of light at the
  // bottom of a cut. Interpolate the normals across the ovolo and cove.
  function panel(l,r,low,high,short){
    const profile=[[0,stock,.86],[.002,.0315,1.04],[.004,.033,1.13],[.006,.034,1.19],
      [.008,.0335,.97],[.01,.031,.67],[.011,.028,.55],[.013,.0275,.74],
      [.0145,.028,.92],[.016,.027,.81],[.018,.024,.66],[.02,.019,.52],
      [.022,.0155,.41],[.024,.014,.42],[.027,.014,.49],[.029,.016,.85],
      [.031,.017,1.05],[.033,.017,.91],[.034,.016,.67],[.035,.015,.61],
      [.053,.024,1.08],[.055,.0246,1.04],[.056,.024,1]]
    const scale=short?.59:1
    const angle=i=>Math.atan2(profile[i-1][1]-profile[i][1],scale*(profile[i][0]-profile[i-1][0]))
    function roll(i,next){
      const a=angle(i)
      if(next<1||next>=profile.length||i>=19||next>=19)return a
      const d=angle(next)
      return Math.abs(a-d)<1.07?.5*(a+d):a
    }
    const ends=[[1,0],[0,1],[-1,0],[0,-1]]
    for(let j=0;j<4;j++){
      const g=new T.BufferGeometry(),p=[],n=[],idx=[],rgb=[]
      const [dx,dy]=ends[j],col=new T.Color(j%2?0x673622:0x754227)
      function pair(i,arc){
        const [u,z,s]=profile[i],a=u*scale
        const corners=[[l+a,low+a],[r-a,low+a],[r-a,high-a],[l+a,high-a]]
        for(const [x,y] of [corners[j],corners[(j+1)%4]]){
          p.push(x,y,z);n.push(-dy*sin(arc),dx*sin(arc),cos(arc))
          rgb.push(col.r*s,col.g*s,col.b*s)
        }
      }
      for(let i=1;i<profile.length;i++){
        const k=p.length/3
        pair(i-1,roll(i,i-1));pair(i,roll(i,i+1))
        idx.push(k,k+1,k+3,k,k+3,k+2)
      }
      for(const [name,values] of [['position',p],['normal',n],['color',rgb]])g.setAttribute(name,new T.Float32BufferAttribute(values,3))
      g.setIndex(idx)
      solid(g,0xffffff,j%2?'wood':'oak')
    }
    const a=.056*scale
    box((l+r)/2,(low+high)/2,.017,r-l-2*a,high-low-2*a,.014,
      short?0x754029:l<seam?0x78422b:0x713b26,short?'oak':'wood')
  }

  function leaf(l,r,a,d){
    const rows=[[.288,axis-.026],[axis+.026,1.65],[1.729,1.861]]
    const stile=(u,v)=>box((u+v)*.5,.954,.018,v-u,1.894,.026,wood)
    stile(l,a);stile(d,r)
    let prev=.007
    for(const [low,high] of rows){
      box((a+d)*.5,(prev+low)/2,.018,d-a,low-prev,.026,oak,'oak')
      panel(a,d,low,high,low>1.7)
      prev=high
    }
    box((a+d)*.5,(prev+1.901)/2,.018,d-a,1.901-prev,.026,oak,'oak')
  }

  // Keep the shadow of the 2 mm meeting joint and the two side rebates.
  box(centre,.96,.002,1.156,1.92,.004,line)
  leaf(8.003,seam-.001,8.055,8.46)
  leaf(seam+.001,9.053,8.548,8.967)
  for(const f of [-1,1]){
    const x=centre+f*.55
    cast(x,.953,.031,.043,1.905,.058,.003,wood,'wood')
    cast(x-f*.022,.953,.047,.009,1.905,.018,.002,0x552919,'wood')
    cast(x+f*.019,.953,.045,.012,1.905,.029,.004,oak,'wood')
    cast(x+f*.028,.953,.033,.012,1.905,.035,.002,0x573320,'wood')
  }
  cast(centre,1.924,.062,1.139,.046,.114,.002,0x6b381f,'oak')
  cast(centre,1.965,.067,1.144,.04,.128,.004,oak,'oak')
  cast(centre,.003,.043,1.059,.006,.033,.0015,aged)

  function screw(x,y,z,r,slant=0){
    rod(x,y,z-.001,x,y,z+.00028,r*2.36,bronze,gold,24)
    rod(x,y,z+.00018,x,y,z+.00045,r*2,0x241812,metal,24)
    rod(x,y,z+.00036,x,y,z+.00062,r*1.39,0x776250,metal,20)
    const k=r*.52,a=cos(slant)*k,h=sin(slant)*k
    rod(x-a,y-h,z+.00074,x+a,y+h,z+.00074,r*.23,0x191514,metal,8)
  }

  // Paired pressed brass bars. Their returns sit over a dark channel.
  // The inner latch covers roll forwards in profile and flare out
  // towards the linkage rather than ending in two square blocks.
  function pushBar(f,edge){
    const cx=seam+f*.023,tip=seam+f*.063,outer=edge-f*.026
    const x=(tip+outer)/2,len=Math.abs(outer-tip)
    const rear=(cx+edge)/2,span=Math.abs(edge-cx)
    cast(rear,axis,.039,span,.051,.018,.002,0x54361d,metal)
    cast(rear,axis+.0235,.053,span,.008,.036,.0015,aged)
    cast(rear,axis-.023,.052,span,.007,.034,.0014,bronze)
    cast(rear,axis+.029,.055,span-.003,.005,.034,.0017,brass)
    cast(x,axis,.071,len,.051,.031,.002,brass)
    cast(x,axis+.025,.072,len-.001,.003,.026,.0011,0xe8c883)
    cast(edge-f*.013,axis,.059,.025,.053,.058,.0025,0xd7af62)
    cast(edge-f*.027,axis,.069,.003,.05,.029,.001,bronze)
    cast(x-f*.014,axis+.0316,.055,.019,.0009,.008,.00035,steel,metal)
    screw(seam+f*.194,axis-.001,.0865,.0052,f*.6)
    // Bright rounded case with a dark reveal to the back of the lock.
    cast(cx,axis,.039,.031,.194,.018,.004,steel,metal)
    cast(cx,axis,.052,.029,.195,.025,.003,aged)
    cast(seam+f*.046,axis,.065,.036,.049,.031,.004,0x282119,metal)
    cast(seam+f*.046,axis,.066,.027,.031,.017,.004,bronze)
    cast(cx,axis,.052,.026,.19,.026,.0034,brass,gold,(y,u)=>{
      const t=Math.abs(y)/.095
      const shoulder=Math.min(1,Math.max(0,(.64-t)/.388))
      const reach=shoulder*shoulder*(3-2*shoulder)
      return [f*reach*.018*(.5+f*u/.026),.026*Math.sqrt(Math.max(0,1-t*t))-.43*u*u/.026]
    })
    for(const k of [-1,1]){
      cast(seam+f*.049,axis+k*.0245,.073,.031,.004,.023,.0015,aged)
      screw(cx,axis+.092*k,.0645,.002,1)
    }
  }
  pushBar(-1,8.012)
  pushBar(1,9.036)

  // Only the left-hand leaf carries a surface bolt. Two guides, top
  // keeper and steel shoe retain its rod down to the threshold plate.
  const rx=seam-.032
  rod(rx,.052,.052,rx,1.882,.052,.009,brass,gold,24)
  for(const y of [.491,1.472]){
    const upper=y>axis,mat=upper?gold:metal
    cast(rx,y,.041,.033,.017,.021,.002,upper?aged:steel,mat)
    cast(rx,y,.053,.031,.014,.012,.002,upper?brass:0x544b3f,mat)
    for(const f of [-1,1])screw(rx+f*.011,y,.059,.00195,f*.87)
  }
  cast(rx,1.839,.047,.027,.055,.033,.0025,aged)
  cast(rx,.013,.052,.058,.013,.046,.002,steel,metal)
  cast(rx,.058,.047,.033,.094,.037,.003,aged)
  cast(rx,.074,.059,.03,.075,.021,.003,0x3c3b37,metal)
  cast(rx,.026,.064,.03,.023,.012,.002,brass)
  screw(rx,.026,.07,.0036,.47)
  for(const f of [-1,1])screw(rx+f*.011,.096,.0695,.0018,-.82)

  // Edge-lit sign. The white and green silhouettes share the flat
  // surface of the lens. Digitised in the proportions of skybox 033.
  const sx=seam+.002,sy=1.875
  cast(sx,1.981,.147,.269,.052,.070,.006,aluminium,metal)
  for(let i=0;i<8;i++)cast(sx,1.965+i*.0047,.182,.264,.0019,.002,.0007,0x847f72,metal)
  for(const f of [-1,1])cast(sx+f*.134,1.98,.148,.0024,.055,.072,.001,aluminium,metal)
  cast(sx,1.953,.169,.265,.014,.023,.003,0xd2d1c4,metal)
  cast(sx,sy,.165,.274,.138,.012,.002,0xc7d2ca,enamel)
  cast(sx,sy,.171,.269,.131,.002,.00065,0x286854,enamel)
  // Thin printed detail, no rods or floating spheres. A shape may have a
  // hole for the green runner to show through the white silhouette.
  const map=([x,y])=>new T.Vector2(sx+(x-190)*.000695,sy+(89-y)*.000695)
  function ink(loop,holes=[]){
    const shape=new T.Shape(loop.map(map))
    for(const hole of holes)shape.holes.push(new T.Path(hole.map(map)))
    const g=new T.ShapeGeometry(shape).translate(0,0,.17245)
    solid(g,ivory,enamel)
  }
  ink([[182,-5],[201,-5],[201,183],[182,183]])
  ink([[280,15],[310,15],[310,81],[349,43],[349,86],[295,141],[241,86],[241,43],[280,81]])
  const head=Array.from({length:28},(_,j)=>[117+11.4*cos(2*PI*j/28),38+11.4*sin(2*PI*j/28)])
  ink([[59,15],[156,15],[156,72],[138,72],[123,54],[118,52],[86,52],
    [81,55],[68,73],[68,79],[73,82],[79,79],[90,63],[103,63],[91,86],[88,112],
    [59,112]], [head])
  ink([[156,84],[131,84],[122,72],[115,88],[139,141],[156,141]])
  ink([[100,98],[96,126],[51,126],[48,131],[59,131],[59,141],[119,141]])
  ink([[59,149],[125,149],[112,161],[47,161]])
  ink([[135,149],[156,149],[144,161],[123,161]])
}

