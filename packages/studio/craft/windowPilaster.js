// Timber flanking the three arched lights. Heights and projections are
// metres from the room floor and plaster, independent of the arch scale.
// Sections of W03 at x = ±1.52 m have a 74 mm shaft, a 100 mm toe and
// a 127 mm lip. The outer bays have shallower shafts. The rolls between
// those sections follow the daylight photographs at scans 14 and 22.
//
// Each station gives height, projection, side overhang and contact shade.
// Keep the two broad vertical boards plain, including the one below the
// window stool. Only the short courses run across the grain.
const foot=[
  [0,.102,.020,.54],[.012,.102,.020,.77],[.026,.102,.020,.95],
  [.119,.102,.020,.98],[.124,.101,.019,1],[.128,.096,.014,1],
  [.132,.093,.011,.68],[.136,.093,.011,.62],[.138,.099,.017,.89],
  [.141,.102,.020,1],[.145,.103,.021,1],[.149,.102,.020,1],
  [.155,.096,.014,.96],[.159,.090,.008,.69],[.161,.089,.007,.61],
  [.164,.092,.010,.86],[.169,.092,.010,1],[.173,.089,.007,1],
  [.177,.083,.003,.76],[.180,.081,.002,.87],[.193,.081,.002,.96],
  [.197,.079,.001,.98],[.200,.074,0,.77]
]
const stool=[
  [.770,.074,0,.66],[.775,.078,.004,.72],[.780,.080,.006,.92],
  [.789,.080,.006,.93],[.792,.084,.010,.74],[.795,.090,.016,.84],
  [.799,.093,.019,1],[.803,.094,.020,1],[.807,.093,.019,.94],
  [.812,.089,.015,.63],[.817,.089,.015,.58],[.821,.095,.021,.77],
  [.827,.098,.024,1],[.834,.098,.024,1],[.837,.095,.021,.82],
  [.840,.095,.021,.58],[.844,.102,.028,.77],[.862,.102,.028,.91],
  [.867,.104,.030,.87],[.874,.113,.039,.91],[.878,.117,.043,.97],
  [.882,.118,.044,1],[.887,.118,.044,.89],[.889,.115,.041,.66],
  [.892,.115,.041,.58],[.895,.124,.050,.8],[.899,.128,.054,1],
  [.913,.128,.054,1],[.916,.127,.053,1],[.918,.124,.050,.99]
]
const neck=[
  [3.295,.074,0,.65],[3.299,.080,.006,.78],[3.306,.080,.006,.91],
  [3.310,.086,.012,.89],[3.315,.091,.017,1],[3.321,.092,.018,1],
  [3.326,.089,.015,.82],[3.329,.089,.015,.65],[3.332,.097,.023,.86],
  [3.335,.099,.025,1],[3.342,.099,.025,.99],[3.345,.096,.022,1],
  [3.346,.077,.003,.72]
]
const capital=[
  [3.570,.077,.003,.59],[3.574,.083,.009,.79],[3.583,.083,.009,.89],
  [3.586,.091,.017,.76],[3.590,.095,.021,.92],[3.596,.096,.022,1],
  [3.603,.092,.018,.78],[3.606,.092,.018,.53],[3.609,.101,.027,.75],
  [3.613,.104,.030,1],[3.623,.104,.030,.91],[3.626,.102,.028,.55],
  [3.639,.102,.028,.51],[3.642,.121,.047,.65],[3.647,.123,.049,.94],
  [3.660,.123,.049,.95],[3.664,.119,.045,.62],[3.670,.119,.045,.54],
  [3.673,.125,.051,.78],[3.679,.129,.055,.87],[3.689,.132,.058,.91],
  [3.699,.136,.062,.93],[3.707,.142,.068,.94],[3.713,.148,.074,.98],
  [3.719,.151,.077,1],[3.726,.151,.077,.86],[3.730,.148,.074,.57],
  [3.736,.148,.074,.52],[3.739,.160,.086,.73],[3.743,.163,.089,.97],
  [3.769,.163,.089,.98],[3.773,.162,.088,1],[3.776,.158,.084,1]
]

export function windowPilaster(T,b,w,ordinal,s){
  const centre=ordinal===2,back=-5.295
  const room=Math.min(.266,10.544-s*w.x-w.r)
  const x=w.x+s*(w.r+room/2)
  const setback=centre?0:(s*w.x>0?.024:.017)
  // The round at the front corner is 3 mm in plan. Sweep the same tool
  // around each return, cutting the outside end against the room corner.
  // Keep the inner edge flush with the cabinet up to the stool top.
  function ring([y,d,over,shade]){
    const atWindow=y<1
    const l=Math.max(-10.55,x-room/2-(atWindow&&s===1?0:over))
    const r=Math.min(10.55,x+room/2+(atWindow&&s===-1?0:over))
    const front=back+d-setback*Math.max(0,1-Math.max(0,d-.074)/.054)
    const radius=.003
    const row=[[l,y,back-.002]]
    for(const sign of [-1,1]){
      const c=sign<0?l+radius:r-radius
      for(let i=0;i<=3;i++){
        const a=(sign<0?i-3:i)*Math.PI/6
        row.push([c+radius*Math.sin(a),y,front-radius*(1-Math.cos(a))])
      }
    }
    row.push([r,y,back-.002])
    return {row,shade}
  }
  function sweep(profile,colour,material='oak',cap=false){
    const rows=profile.map(ring)
    const points=[],normals=[],colours=[],triangles=[]
    // Equal weight per adjoining surface keeps short fillets round even
    // next to a long, flat board. A square shoulder retains its crease.
    const v=a=>new T.Vector3(...a)
    const slopes=rows.slice(1).map(({row},i)=>row.map((p,j)=>{
      const rise=v(p).sub(v(rows[i].row[j]))
      const angle=[-3,-3,-2,-1,0,0,1,2,3,3][j]*Math.PI/6
      return new T.Vector3(Math.cos(angle),0,-Math.sin(angle)).cross(rise).normalize()
    }))
    for(let k=0;k<slopes.length;k++){
      const start=points.length/3
      for(let end=0;end<=1;end++){
        const {row,shade}=rows[k+end]
        for(const [j,p] of row.entries()){
          const n=slopes[k][j].clone(),next=slopes[k+(end?1:-1)]?.[j]
          if(next&&next.dot(n)>.69)n.add(next).normalize()
          points.push(...p)
          normals.push(n.x,n.y,n.z)
          const t=shade*(j===0||j===row.length-1 ? .63 : 1)
          colours.push(t,t,t)
        }
      }
      const length=rows[k].row.length
      for(let j=0;j<length-1;j++){
        const a=start+j,c=a+length
        triangles.push(a,a+1,c,c,a+1,c+1)
      }
    }
    if(cap){
      const start=points.length/3
      for(const [j,p] of rows.at(-1).row.entries()){
        points.push(...p)
        normals.push(0,1,0)
        colours.push(1,1,1)
        if(j>1)triangles.push(start,start+j-1,start+j)
      }
    }
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(points,3))
    g.setAttribute('normal',new T.Float32BufferAttribute(normals,3))
    g.setAttribute('color',new T.Float32BufferAttribute(colours,3))
    g.setIndex(triangles)
    b.geo(g,colour,material)
  }
  const mahogany=centre?0x7b4029:0x763b24
  sweep(foot,0x643019)
  sweep([foot.at(-1),[.226,.074,0,.98],[.736,.074,0,1],stool[0]],mahogany,'wood')
  sweep(stool,0x73371e,'oak',true)
  sweep([[.918,.074,0,.73],[.939,.074,0,.98],[3.239,.074,0,1],neck[0]],mahogany,'wood')
  sweep(neck,0x6f341d)
  sweep([neck.at(-1),[3.368,.077,.003,1],[3.525,.077,.003,.92],capital[0]],mahogany,'wood')
  sweep(capital,0x70341e,'oak',true)
  if(centre)socket(T,b,x,back+.074)
}

// The two fittings at W03 are hollow metal sockets on timber mounting
// plates. Scans 13, 22 and 39 show their tilted tubes, braces and collars.
function socket(T,b,x,z){
  const y=3.125,bronze=0x774526,edge=0xb78146
  const pos=(dx,dy,d)=>[x+dx,y+dy,z+d]
  const shape=new T.Shape()
  shape.moveTo(-.067,-.116).lineTo(.067,-.116).lineTo(.067,.116).lineTo(-.067,.116).closePath()
  const plate=new T.ExtrudeGeometry(shape,{depth:.009,bevelSegments:3,bevelThickness:.006,bevelSize:.007})
  b.geo(plate.translate(x,y,z+.005),0x62301c,'wood')
  for(const side of [-1,1])for(const h of [-.089,-.015,.079]){
    b.rod(pos(side*.043,h,.019),pos(side*.043,h,.022),.009,bronze,'brass',12)
    b.ball(pos(side*.043,h,.022),[.005,.005,.003],edge,'brass',8)
  }
  b.rod(pos(0,-.04,.018),pos(0,-.04,.029),.036,bronze,'brass',24,.031)
  const rise=.081,reach=.146,length=Math.hypot(rise,reach)
  const at=t=>pos(0,-.04+rise*t,.024+reach*t)
  const tube=new T.LatheGeometry([
    [.018,.001],[.018,length-.011],[.023,length-.010],
    [.023,length-.007],[.021,length-.005],[.021,length],
    [.014,length],[.014,.004]
  ].map(([r,h])=>new T.Vector2(r,h)),24)
  tube.rotateX(Math.atan2(reach,rise)).translate(...at(0))
  b.geo(tube,bronze,'brass')
  b.rod(at(.46),at(.52),.021,edge,'brass',20)
  b.box(pos(0,.075,.022),[.064,.026,.007],bronze,'brass')
  b.rod(pos(0,.075,.023),at(.49),.008,bronze,'brass',12)
}
