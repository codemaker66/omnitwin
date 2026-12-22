import {chiavari} from './chairs.js'
import {arrangement,leaf,botanicalDetail,enableBotanicalDetail} from './floristry.js'
export {enableBotanicalDetail}

// Trades Hall dinner study. Local metres, facing -Z before each setting is turned.
// The venue photographs show a gold turned chair with five spindles, three lower
// rails and a piped ivory pad. Its dimensions follow the approximate hire catalogue.
// Flowers and place settings are illustrative. All material and light work is shared.
const { PI, cos, sin, hypot, abs, pow } = Math
const TAU = PI * 2
const add = ([x,y,z], [a,b,c]) => [x+a,y+b,z+c]
const mul = ([x,y,z], s) => [x*s,y*s,z*s]
const offset = (p, u, v) => add(p,mul(u,v))
const mix = (a,b,t) => add(mul(a,1-t),mul(b,t))
const cross = ([x,y,z],[a,b,c]) => [y*c-z*b,z*a-x*c,x*b-y*a]
const unit = p => mul(p,1/hypot(...p))
const axis = (a,b) => {
  const x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2]
  const f=1/Math.sqrt(x*x+y*y+z*z)
  return [f*x,f*y,f*z]
}
const Y = [0,1,0], Z = [0,0,1]
const gold = 0xe9c888
const softSquare = (x,n) => Math.sign(x)*pow(abs(x),n)

// Use the same plain cream for the cloth, turned hem, cushion and ties.
// Geometry and the existing vertex shading carry the folds and piping.
const cream = 0xfff3d9, bone = 0xfffdf7

// Accumulate disconnected surfaces in one indexed buffer per finish, preserving
// smooth normals across a ring. A profile ending on its axis closes with a fan.
function atelier(T,b) {
  let ca = 1, sa = 0, scale = 1, lift = 0, tx=0, tz=0
  const parts = new Map()
  function finish(tone, material='plaster') {
    const id = material+tone
    if(!parts.has(id)) parts.set(id,{tone,material,xyz:[],uv:[],gain:[],tri:[],norm:[]})
    return parts.get(id)
  }
  function vertex(s,[x,y,z,shade=1,green=shade,blue=shade],normal) {
    const i = s.xyz.length/3
    s.xyz.push(tx+scale*(ca*x+sa*z),y*scale+lift,tz+scale*(ca*z-sa*x))
    const [nx,ny,nz]=normal
    s.norm.push(ca*nx+sa*nz,ny,ca*nz-sa*nx)
    s.gain.push(shade,green,blue)
    s.uv.push((x+.35*z)*scale,(y+.76*z)*scale)
    return i
  }
  function rows(tone,material,series,closed=true) {
    const s = finish(tone,material)
    let prior
    // Tangent normals keep the thin rolls and rims distinct from their much
    // larger adjacent surfaces. Face-area weighting would erase the bevels.
    for (const [j,row] of series.entries()) {
      const lo=series[j-1], hi=series[j+1]
      const ids = row.map((p,k)=>{
        const n=row.length
        if(n===1) {
          const rim=lo||hi
          const face=cross(axis(p,rim[0]),axis(p,rim[Math.max(1,Math.floor(rim.length/4))]))
          return vertex(s,p,mul(unit(face),lo?1:-1))
        }
        const a=k>0?row[k-1]:closed?row[n-1]:null
        const c=k<n-1?row[k+1]:closed?row[0]:null
        const d=lo?.[k%lo.length], e=hi?.[k%hi.length]
        const around=a&&c?add(axis(a,p),axis(p,c)):a?axis(a,p):axis(p,c)
        const along=d&&e?add(axis(d,p),axis(p,e)):d?axis(d,p):axis(p,e)
        return vertex(s,p,unit(cross(around,along)))
      })
      if(prior) {
        const n = Math.max(ids.length,prior.length)
        for(let k=0;k<n-(closed?0:1);k++) {
          const a=prior[k%prior.length], c=prior[(k+1)%prior.length]
          const d=ids[k%ids.length], e=ids[(k+1)%ids.length]
          if(a!==c) s.tri.push(a,c,d)
          if(d!==e) s.tri.push(c,e,d)
        }
      }
      prior=ids
    }
  }
  const ring = (n,fn)=>Array.from({length:n},(_,i)=>fn(TAU*i/n,i))
  function lathe(center,profile,n,tone,material='brass',shade) {
    const point=(x,h,z)=>{
      const p=add(center,[x,h,z])
      if(shade)p.push(shade(x,h,z))
      return p
    }
    rows(tone, material, profile.map(([r,h]) => r===0 ? [point(0,h,0)] :
      ring(n,a=>point(r*sin(a),h,r*cos(a)))))
  }
  function cane(p,q,r,profile,n,tone,material='brass',bow=0) {
    const dir = axis(p,q)
    const u = unit(cross(dir,abs(dir[2])<.9?Z:Y))
    const v = cross(u,dir)
    rows(tone,material,profile.map(([t,f,shade=1]) => {
      const c = offset(mix(p,q,t),Z,bow*4*t*(1-t))
      return f===0?[c]:ring(n,a=>{
        const point=offset(offset(c,u,sin(a)*r*f),v,cos(a)*r*f)
        if(t===0 && p[1]===0) point[1]=0
        return [...point,shade]
      })
    }))
  }
  function rod(p,q,r,tone,f=1,material='brass',n=6) {
    cane(p,q,r,[[0,1],[1,f]],n,tone,material)
  }
  function frame(a=0,h=0,s=1,x=0,z=0) { ca=cos(a); sa=sin(a); lift=h; scale=s; tx=x; tz=z }
  // Copy turned parts with their bevel normals. Make a single set of chairs
  // and service once, then vary the soft napery separately at each place.
  function around(count,make) {
    const previous=new Map()
    for(const s of parts.values()) previous.set(s,[s.xyz.length,s.tri.length])
    make()
    for(const s of parts.values()) {
      const [p,t]=previous.get(s)||[0,0]
      const {xyz,norm,uv,gain,tri}=s
      const end=xyz.length, stop=tri.length
      if(p===end) continue
      for(let i=1;i<count;i++) {
        const c=cos(TAU*i/count), q=sin(TAU*i/count)
        for(let j=p;j<end;j+=3) {
          xyz.push(c*xyz[j]+q*xyz[j+2],xyz[j+1],c*xyz[j+2]-q*xyz[j])
          norm.push(c*norm[j]+q*norm[j+2],norm[j+1],c*norm[j+2]-q*norm[j])
          gain.push(gain[j],gain[j+1],gain[j+2])
          uv.push(uv[2*j/3],uv[2*j/3+1])
        }
        const shift=i*(end-p)/3
        for(let j=t;j<stop;j++) tri.push(shift+tri[j])
      }
    }
  }
  function submit() {
    for (const {tone,material,xyz,uv,gain,tri,norm} of parts.values()) {
      const g = new T.BufferGeometry()
      g.setAttribute('position',new T.Float32BufferAttribute(xyz,3))
      g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
      if(gain.some(v=>v!==1)) g.setAttribute('color',new T.Float32BufferAttribute(gain,3))
      g.setIndex(tri)
      g.setAttribute('normal',new T.Float32BufferAttribute(norm,3))
      b.geo(g,tone,material)
    }
  }
  return { rows, ring, lathe, cane, rod, frame, around, submit }
}

// The scallop at the hem follows each heavy fold. Folds split towards the
// floor and lose depth where the rim of the table draws the fabric tight.
function linen({ring,rows},top,r,standing,contact,black=false) {
  const fabricTone=black?0x302f34:cream
  const n=(standing?256:272)*(botanicalDetail?2:1), waves=standing?17:27
  function fabric(t,roll=0,y=0) {
    return ring(n,a=>{
      // Asymmetric draw at the top of each pleat propagates into gravity-
      // tensioned flutes, which bifurcate close to the floor.
      const bias=sin(5*a+t*.41), fullness=1+.19*bias+.081*cos(11*a+.37)
      const phase=waves*a+.49*sin(6*a+.59*t)+.27*sin(11*a-1.1*t)+.7*t*sin(3*a)
      const flute=.82*cos(phase)-.18*cos(2*phase+.28)+.19*sin((waves-7)*a+1.2*t)
        +(.05+.092*t*t)*sin(3*phase+t*1.9)+.126*cos(2*phase+5*a)*t*t
      const reach=(standing?.063:.052)*pow(t,.75)*fullness
      const belly=standing?.043*t*t:.004*t
      const eave=pow(1-t,16)*(.0017*sin(phase)+.0008*sin(2*phase-.7))
      // The tucked underside of the pressed hem has two small ridges.
      // Tension wrinkles relax into the vertical folds below the rim.
      const pull=botanicalDetail?.00092*sin(4*phase+.8*t)*sin(15*a+t)*Math.exp(-8*t):0
      const radius=r+roll+belly+reach*(flute+.11*sin(8*a-.3))+eave+pull
      const hem=.014+.008*sin(phase+.45)+.005*sin(5*a)
      const crease=Math.max(0,-flute+.09)
      const shade=1-.29*crease*pow(t,.54)-.24*t**6-.034*crease*pow(1-t,8)
      return [sin(a)*radius,top+(hem-top)*t+y,cos(a)*radius,shade]
    })
  }
  // Graduated contact shadows at the china and compote foot.
  const foot=standing?.061:.092
  const surface=[]
  if(contact.active)for(let reach=r-.06;reach>foot+.05;reach-=.034){
    surface.push(ring(n,a=>{
      const x=sin(a)*reach,z=cos(a)*reach
      return [x,top,z,contact(x,z)]
    }))
  }
  const lower=fabric(1)
  if(standing) lower.reduce((a,b)=>a[1]<b[1]?a:b)[1]=0
  const side=botanicalDetail?
    [.984,.963,.94,.893,.839,.77,.7,.63,.557,.49,.424,.365,.31,.25,.19,.133,.093,.065,.047,.032,.023,.017]:
    [.984,.94,.839,.7,.557,.424,.31,.19,.093,.047,.023]
  rows(black?0x232128:cream,'fabric',botanicalDetail?
    [lower,fabric(.999,.001),fabric(.997,.00132),fabric(.99,.0011),fabric(.988,.00045),
      fabric(.9875,.00092),fabric(.9868,.00097),fabric(.986,.00053),fabric(.984)]:
    [lower,fabric(.995,.0013),fabric(.987,.001),fabric(.984)])
  rows(fabricTone,'fabric',side.map(t=>fabric(t))
    .concat([fabric(0,0,-.009),fabric(0,-.0017,-.004),fabric(0,-.005,-.001),fabric(0,-.011,0),fabric(0,-.031,0)]))
  const ledge=fabric(0,-.031,0)
  const well=radius=>ring(n,a=>{
    const x=sin(a)*radius,z=cos(a)*radius
    return [x,top,z,contact(x,z)]
  })
  rows(fabricTone,'fabric',[ledge,...surface,well(foot+.037),well(foot),[[0,top,0,contact(0,0)]]])
}


// Place settings in tabletop coordinates. The guest sits on +Z.
const bowlSurface=[[.129,.03002],[.1151,.02849],[.114,.02835],[.108,.027],
  [.102,.024],[.091,.016],[.084,.0145],[.076,.014],[0,.014]]
// Settle low pleats against the actual sloping china rather than letting a
// corner cut into it. Feather the compression over the last millimetre.
function onChina(x,y,z) {
  const r=hypot(x,z)
  const i=bowlSurface.findIndex(([radius])=>radius<=r)
  if(i<=0)return Math.max(y,bowlSurface[0][1])
  const [a,b]=bowlSurface[i-1], [c,d]=bowlSurface[i]
  const allowance=.00013+.00069*Math.min(1,Math.max(0,(r-.087)/.014))
  const lip=d+(b-d)*(r-c)/(a-c)+allowance
  const dy=y-lip
  return lip+.5*(dy+hypot(dy,.00083))
}

// Each ring of the raised gold decoration shares vertices in space with
// the adjacent glaze. The thinning edge rolls over a low, fluted shoulder.
function dinnerWare(a,shade) {
  const lip=(r,y,f=0)=>a.ring(180,t=>{
    const wave=.5+.5*cos(30*t+.25)
    const radius=r+.00065*f*wave
    return [radius*sin(t),y+.00057*f*wave,.706+radius*cos(t),chargerGain(r)*(1-.065*f*(1-wave))]
  })
  a.rows(0xba8b4b,'brass',[[[0,.002,.706]],lip(.10,.00078),lip(.11,0),lip(.112,0),
    lip(.12,.001),lip(.155,.008,.45),lip(.158,.0094,.65),lip(.1598,.011,.79),
    lip(.1603,.013,.87),lip(.1601,.0142,.87),lip(.159,.0153,.83)])
  a.rows(gold,'brass',[lip(.159,.0153,.83),lip(.158,.01587,.88),lip(.1566,.0161,.96),
    lip(.1555,.0158,1),lip(.154,.0151,1)])
  a.rows(0xd1a361,'brass',[lip(.154,.0151,1),lip(.151,.0143,1),lip(.14,.0128,.9),
    lip(.138,.01246,.85),lip(.1375,.01258,.75),lip(.137,.01251,.65),lip(.136,.01214,.55),
    lip(.13,.0113,.3),lip(.114,.009),[[0,.008,.706]]])
  const bowl=(part,tone=bone,kind='ceramic')=>a.lathe([0,0,.706],part,128,tone,kind,shade)
  // Raised underside with a narrow foot bearing on the charger.
  bowl([[0,.01016],[.081,.01016],[.084,.01004],[.085,.00982],[.0858,.009],
    [.0865,.008775],[.0884,.00878],[.089,.00888],[.09,.00963],[.094,.01162],
    [.098,.01421],[.104,.01802],[.11,.02035],[.121,.02264],[.132,.02479],
    [.1341,.0252],[.13526,.02614],[.1357,.02745],[.13552,.02864],
    [.1348,.0296],[.1336,.02991],[.132,.03005]])
  bowl([[.132,.03005],[.1315,.03008],[.1305,.03005],[.129,.03002]],0xc39a54,'brass')
  bowl([[.129,.03002],[.128,.02996],[.12754,.02978]])
  bowl([[.12754,.02978],[.12712,.02973]],0xcfaa67,'brass')
  // Porcelain under the napery follows the same onChina support profile.
  bowl([[.12712,.02973],bowlSurface[1]])
  bowl(bowlSurface.slice(1,3),0xcfaa67,'brass')
  bowl(wellSurface(shade))
}

// Shade the turned shoulder under the actual plate. The napkin undercut
// rotates with each fold. A plain plate keeps an untouched ivory well.
function chargerGain(r){
  return .38+.62*Math.max(0,Math.min(1,(r-.127)/.024))
}
const napkinBend=i=>.071*sin(2.421*i+.64)
function napkinContact(i){
  const angle=napkinBend(i),c=cos(angle),s=sin(angle)
  return (x,h,z)=>{
    if(h<.0139)return 1
    const across=abs(c*x-s*z),along=abs(c*z+s*x)
    const width=.026+.027*Math.min(1,along/.103)
    const margin=Math.max(across-width,along-.103)
    return 1-.52*Math.min(1,Math.max(0,(.027-margin)/.042))
  }
}
const wellSurface=shade=>shade?[...bowlSurface.slice(2,-1),[.053,.014],[.03,.014],[0,.014]]:bowlSurface.slice(2)

function placeSetting(a,service={},i=0) {
  if(service.plates!==false){
    const shade=service.napkins===false?null:napkinContact(i)
    if(botanicalDetail)dinnerWare(a,shade)
    else serviceWare(a,shade)
  }
  if(service.cutlery!==false){
    cutlery(a,-.184,.823,'fork')
    cutlery(a,-.221,.82,'starter')
    cutlery(a,.184,.824,'knife')
  }
}

function serviceWare(a,shade) {
  const {lathe}=a
  const centre=[0,0,.706], resolution=a.compact?48:72
  // A rolled gilt charger and raised bone china. Let the banding and
  // porcelain share the exact silhouette and meet at their tangent rings.
  // Thin gold ridges carried above the bowl used to hover on grazing views.
  const charger=(r,h,f=0)=>a.ring(a.compact?48:80,t=>{
    const flute=.5+.5*cos((a.compact?16:20)*t+.25), radius=r+.0008*f*flute
    return [radius*sin(t),h+.00064*f*flute,.706+radius*cos(t),chargerGain(r)*(1-.09*f*(1-flute))]
  })
  a.rows(0xba8b4b,'brass',[[[0,.002,.706]],charger(.111,0),charger(.156,.008,.45),
    charger(.1598,.011,.79),charger(.1601,.0142,.87),charger(.159,.0153,.83)])
  a.rows(gold,'brass',[charger(.159,.0153,.83),charger(.158,.01587,.88),charger(.1566,.0161,.96),charger(.154,.0151,1)])
  a.rows(0xd1a361,'brass',[charger(.154,.0151,1),charger(.137,.01251,.65),charger(.114,.009),[[0,.008,.706]]])
  // The foot lands on the charger, with a raised underside above its well.
  lathe(centre,[[0,.01016],[.0865,.008775],[.089,.00888],[.11,.02],[.1341,.0252],
    [.1357,.0278],[.1348,.0296],[.132,.03005]],resolution,bone,'ceramic')
  lathe(centre,[[.132,.03005],[.1306,.03014],[.129,.03002]],resolution,0xd9b877)
  lathe(centre,bowlSurface.slice(0,2),resolution,bone,'ceramic',shade)
  lathe(centre,bowlSurface.slice(1,3),resolution,0xcfaa67,'brass',shade)
  lathe(centre,wellSurface(shade),resolution,bone,'ceramic',shade)
}

// Folded linen has an almost elliptical section beneath the ring. The
// narrow pinches there open into wider fans at both hand-rolled ends.
function folded(a,i,turn,plated) {
  const {rows,ring}=a
  // The camera and native passes now solve the same cloth. Keep the
  // returns at the lips but sample fewer sections in the web planner.
  const n=botanicalDetail?64:a.compact?20:24
  const section=(z,f=1,dz=0,shade=1,seam=0)=>ring(n,t=>{
    const edge=abs(z)/.104, side=Math.sign(z)
    const d=Math.max(0,(edge-.138)/.862)
    const release=d*d*(3-2*d)
    const draw=.21*sin(i*1.94)
    const x=softSquare(sin(t),.97-.23*release)
    const y=softSquare(cos(t),1-.35*release)
    const w=.02335+.0027*d+(.025-.0035*side)*release+.0062*sin(PI*d)
    const h=.01332-.0032*release
    // Without porcelain the ends fall to a flat board on either side of
    // the napkin ring. Keep the same fold thickness and rolled return.
    const cy=.03155+release*((plated?.0066:-.0095)+.0014*draw*x)-.0033*sin(PI*d)
    const a0=x*7.4+.51+z*4+.21*i+.23*cos(4*x+z*10)
    const tension=sin(1.93*a0+side+d*1.3)
    const ridge=.95+.038*cos(x*9+z+.18*i)+.012*tension
    const relief=(.00038+.0054*release)*(sin(a0)+.21*tension)*(1-.84*x*x)
    const flutter=edge**3*(.0042*x+.00225*sin(6*x+z*5+i*.24))
    const offset=d*d*(.0014+.0018*draw)*sin(3*d+side)
    const u=x*(w-.002*(1-f)+seam)+offset
    const v=z+flutter+dz
    // Solve contact with the underside of the cloth once, then carry
    // that compression through the entire folded stack. Clamping each
    // layer separately can invert the return radius at the lip.
    const underside=cy-(h+Math.max(0,seam))*abs(y)+relief
    const lift=plated?onChina(u,underside-platedDrop,v)-underside+platedDrop:Math.max(0,bandFoot-underside)
    const height=cy-(h*f+seam)*y+relief+lift
    return [...turn(u,height,v),shade*ridge]
  })
  const fan=[]
  if(botanicalDetail)for(let k=-12;k<=12;k++)fan.push(section(.094*k/12))
  else for(const z of [-.094,-.069,-.047,-.03,-.014,0,.014,.03,.047,.069,.094])fan.push(section(z))
  rows(0xeee0c6,'fabric',fan)
  for(const s of [-1,1]){
    const hem=(z,h=0,gain=1)=>section(s*z,1,0,gain,h)
    const facing=botanicalDetail?[hem(.094),hem(.095,-.00007,.90),hem(.09551,.00031),
      hem(.09613,.00037,1.07),hem(.09666,-.00005,.88),hem(.0974),hem(.101),hem(.104)]:
      [hem(.094),hem(.09613,.00037,1.05),hem(.104)]
    rows(0xeee0c6,'fabric',s<0?facing.reverse():facing)
    const lip=(f,shift,shade)=>section(s*.104,f,s*shift,shade)
    const ends=botanicalDetail?[lip(1,0,1),lip(.994,.00185,1.02),lip(.932,.00364,1.04),lip(.838,.00436,1),
      lip(.72,.00444,.92),lip(.59,.0039,.83),lip(.51,.00233,.74),lip(.46,-.00191,.61)]:
      [lip(1,0,1),lip(.932,.00364,1.04),lip(.72,.00444,.92),lip(.51,.00233,.74),lip(.46,-.00191,.61)]
    rows(0xe4d0ae,'fabric',s<0?ends.reverse():ends)
    const inside=botanicalDetail?[lip(.46,-.00191,.61),lip(.43,.00005,.7),lip(.38,.00246,.92),
      lip(.305,.00313,.96),lip(.226,.00327,.85),lip(.119,.0027,.68)]:
      [lip(.46,-.00191,.61),lip(.305,.00313,.96),lip(.119,.0027,.68)]
    const last=inside.at(-1)
    rows(0xe8d5b6,'fabric',s<0?inside.reverse():inside)
    const seam=Array.from({length:n/2+1},(_,j)=>{
      const high=last[3*n/4-j],low=last[(3*n/4+j)%n]
      return high===low?[high]:[high,low]
    })
    rows(0xa98966,'fabric',s<0?seam.reverse():seam,false)
  }
  // Hollow rolled gold band. Mill the two fine edges without placing a
  // second reflective shell on top of the first.
  const profile=[[-.010,0],[-.013,0],[-.01387,.00016],[-.01434,.00055],[-.0144,.00125],
    [-.01403,.00195],[-.01348,.00234],[-.01273,.00242],[-.01203,.00208],[-.0115,.00136],
    [-.01061,.00132],[-.01018,.00179],[-.00956,.00184],[-.0091,.00139],[-.0082,.00135]]
  const rail=botanicalDetail?profile:[profile[1],profile[3],profile[5],profile[7],profile[9],profile[11]]
  const band=rail.concat(rail.slice().reverse().map(([z,r])=>[-z,r]),[rail[0]])
  rows(0xc3924b,'brass',band.map(([z,r])=>ring(botanicalDetail?56:a.compact?16:20,t=>
    turn((.026+r)*sin(t),.03155-(.0148+.75*r)*cos(t),z))))
}

// The outside of the rolled ferrule bears on the centre or the bare table.
const bandFoot=.03155-(.0148+.75*.00242)
const platedDrop=bandFoot-bowlSurface.at(-1)[1]
function napery(a,i,plated=true) {
  const {rod}=a
  // Layered, gathered hemstitch linen. The two fans pull through a gently
  // flared band. Set each one a few degrees differently, as a server would.
  const bend=napkinBend(i)
  const turn=(x,y,z)=>[cos(bend)*x+sin(bend)*z,y-(plated?platedDrop:bandFoot),.706+cos(bend)*z-sin(bend)*x]
  folded(a,i,turn,plated)
  // Fresh myrtle tucked under the ring.
  const stem=turn(.001,.04553,-.0154), tip=turn(-.009,.061,-.072)
  if(botanicalDetail){
    rod(turn(.003,.04548,-.007),stem,.00067,0x6b7347,1,'plaster',8)
    rod(stem,tip,.00067,0x6b7347,.56,'plaster',8)
  }else rod(turn(.003,.04548,-.007),tip,.00097,0x6b7347,.5,'plaster',5)
  for(let k=0;k<5;k++) {
    const u=k/5, s=k%2?1:-1
    const pt=botanicalDetail?mix(stem,tip,.05+u):
      turn(.0011-.009*u,.0468+.0123*u,-.014-.052*u)
    const v=turn(k===4?-.015:s*.022-.012*u,.055+.011*u,-.041-.053*u)
    leaf(a,pt,v,.0085-u*.003,.24*s,k%2?0x557052:0x7b915c)
  }
}

function cutlery({rows,ring},x,z,kind) {
  const s=kind==='starter'?.89:1
  const blade=kind==='knife'
  const argent=0xe4e1d9
  // Narrow outside chamfers make a separate highlight from the raised
  // central panel. Spend the vertices on the visible side of the handle.
  const handle=(u,w,h,y)=>[
    [-1,.19],[-.91,.64],[-.69,.76],[-.54,.92],[0,1],[.54,.92],[.69,.76],[.91,.64],[1,.19],
    [.89,-.74],[0,-1],[-.89,-.74]
  ].map(([dx,dy])=>[x+dx*s*w,y+dy*h,z-s*u])
  rows(argent,'silver',[[[x,.0044,z]],handle(.002,.006,.0034,.0044),handle(.006,.0087,.0039,.0043),handle(.009,.0093,.004,.004),
    handle(.023,.0087,.003,.0044),handle(.045,.006,.0026,.0045),handle(.092,.0045,.0021,.005),
    handle(.111,.0046,.0026,.0052),handle(.114,.0048,.00275,.0052),handle(.115,.00595,.0032,.0052),
    handle(.117,.006,.0035,.0051),handle(.12,.0043,.0032,.005)])
  if(blade) {
    // Edge ground on the left, spine rolled on the right.
    const edge=(u,left,right,y)=>[
      [left,.0002],[left+.003,.001],[right-.002,.0018],[right,.0013],[right,-.00135],
      [right-.002,-.00176],[left+.003,-.001],[left,-.0002]
    ].map(([dx,dy])=>[x+dx,y+dy,z-u])
    rows(0xe9ebea,'silver',[edge(.119,-.004,.004,.005),edge(.127,-.005,.0047,.0048),
      edge(.132,-.013,.005,.0044),edge(.197,-.013,.0063,.0033),
      edge(.221,-.011,.006,.0026),edge(.227,-.0096,.0059,.0022),edge(.231,-.006,.0056,.00176),
      [[x+.004,.002,z-.235]]])
  } else {
    rows(0xdedfdc,'silver',[handle(.12,.0043,.0032,.005),handle(.133,.004,.0025,.004),
      handle(.145,.011,.0016,.0016),handle(.155,.0122,.0014,.0026),handle(.1555,.012,.0004,.0026)])
    for(const i of [-3,-1,1,3]) {
      const rib=(u,y,w)=>ring(6,t=>[x+s*(i*.0031+w*sin(t)),y+.0011*cos(t),z-u*s])
      rows(0xebebea,'silver',[rib(.154,.0026,.0026),rib(.169,.0038,.00215),rib(.189,.0097,.00168),
        rib(.201,.0124,.00122),[[x+s*i*.0031,.0126,z-.204*s]]])
    }
  }
}

const stems=[[.132,.499,1],[.211,.545,.77]]
const bowlProfile=[[.021,.106],[.032,.112],[.039,.121],[.043,.132],[.044,.144],
    [.043,.157],[.0405,.172],[.036,.19],[.0325,.203]]

// The overview only needs the foot, stem and fine lip. Isolate the
// simplified geometry so it cannot show through a transparent bowl.
const ringOfEight=Array.from({length:8},(_,i)=>{
  const angle=i*TAU/8
  return {angle,x:.706*sin(angle),z:.706*cos(angle),scale:1}
})
function atCover(a,cover,top) {
  const {angle,x,z,scale}=cover
  a.frame(angle,top,scale,x-.706*scale*sin(angle),z-.706*scale*cos(angle))
}
export function crystalProxy(T,b,places=ringOfEight,top=.76) {
  const a=atelier(T,b)
  for(const cover of places){
    atCover(a,cover,top)
    for(const [x,z,s] of stems) {
      const spin=(p,n,col)=>a.lathe([x,0,z],p.map(([r,h])=>[s*r,s*h]),n,col,'crystal')
      spin([[.034,0],[.036,.0016],[.032,.0028],[.019,.0035],[.008,.005],[.003,.015],
        [.0027,.083],[.0035,.095],[.008,.101],[.022,.107]],s<1?12:16,0xe0e9e8)
      spin([[.033,.202],[.0322,.2044],[.0313,.2024]],s<1?20:28,0xfef9ed)
    }
  }
  a.submit()
}

export function bouquet(T,b,live){
  const a=atelier(T,b)
  a.frame(0,.76,1)
  a.live=live
  a.ivory=true
  arrangement(a,false)
  a.submit()
}
// The live Hall can hold one shared chair separately from the linen and
// service. Exports and the other rooms still build the combined prototype.
export function buildSeat(T,b) {
  const a=atelier(T,b)
  chiavari(a)
  a.submit()
}

// Compute in cover space for every placement, even on a double-sided
// trestle. Only the service actually selected can cast contact shade.
function tableContact({places,flowers,wicks=[],plates=true,glasses=true,cutlery=true,napkins=true}){
  const seats=places.map(({x,z,angle,scale})=>({x,z,c:cos(angle)/scale,s:sin(angle)/scale}))
  const foot=.092*(flowers?.scale??1)
  const soften=(distance,width)=>Math.min(1,Math.max(0,1-distance/width))
  const gain=(x,z)=>{
    let dark=0
    if(flowers)dark=.37*soften(hypot(x-(flowers.x??0),z-(flowers.z??0))-foot,.034)
    for(const [u,v] of wicks)
      dark=Math.max(dark,.24*soften(hypot(x-u,z-v)-.029,.025))
    for(const p of seats){
      const dx=x-p.x,dz=z-p.z
      const u=dx*p.c-dz*p.s,v=dz*p.c+dx*p.s
      if(abs(u)>.27||v<-.291||v>.187)continue
      if(plates)dark=Math.max(dark,.34*soften(hypot(u,v)-.124,.057))
      else if(napkins)dark=Math.max(dark,.28*soften(Math.max(abs(u)-.031,abs(v)-.093),.035))
      if(glasses&&v<-.103)for(const [cx,cz,size] of stems)
        dark=Math.max(dark,.19*soften(hypot(u-cx,v-(cz-.706))-.034*size,.023))
      if(cutlery&&abs(v)<.147){
        const gap=Math.min(abs(abs(u)-.184),abs(u+.221))
        dark=Math.max(dark,.17*soften(Math.max(gap-.009,abs(v)-.10),.024))
      }
    }
    return 1-dark
  }
  gain.active=!!(flowers||wicks.length||(seats.length&&(plates||glasses||cutlery||napkins)))
  return gain
}

// Pattern-cut corners drape more freely than the straight edge. Rounded
// corners use denser sections to keep the turned hem continuous below
// the double folds. The cut is the full length of the actual trestle.
function trestle({rows},top,width,depth,contact,black) {
  const cloth=black?0x302f34:cream,hem=black?0x26242b:cream
  const w=width*.5,l=depth*.5,r=.026
  const stations=[]
  let along=0
  for(let j=0;j<4;j++){
    const angle=j*PI*.5,u=sin(angle),v=cos(angle)
    const len=(j%2?l:w)-r,rad=(j%2?w:l)
    const n=Math.ceil(len/.0105)
    for(let i=0;i<n;i++){
      const a=(2*i/n-1)*len
      stations.push({x:rad*u+a*v,z:rad*v-a*u,u,v,corner:Math.exp(-(len-abs(a))*12),along})
      along+=2*len/n
    }
    for(let i=0;i<11;i++){
      const t=i*PI/22,s=sin(angle+t),c=cos(angle+t)
      stations.push({x:(rad-r)*u+len*v+r*s,z:(rad-r)*v-len*u+r*c,u:s,v:c,corner:1,along})
      along+=r*PI/22
    }
  }
  const waves=Math.round(along/.206)
  function skirt(t,roll=0,y=0){
    return stations.map(({x,z,u,v,corner,along:d})=>{
      const a=d*TAU/along
      const phase=waves*a+.51*cos(5*a+.3*t)+.37*sin(11*a+t)+.65*t*sin(6*a)
      const fold=.74*cos(phase)-.14*cos(phase*2+.83)+.15*sin(17*a+.27)
      const crease=(.017+.029*corner)*t**.86*(fold+.13*t*cos(3*phase-.38))
      const margin=roll+.0012*cos(phase)+crease+.05*corner*t**1.62
      const h=.018+.006*sin(phase+.21)+.005*cos(17*a)
      return [x+margin*u,top+(h-top)*t+y,z+margin*v,1-.36*Math.max(0,-fold)*t**.55-.19*t**6]
    })
  }
  rows(hem,'fabric',[skirt(1),skirt(.998,.0013),skirt(.989,.0013),skirt(.985)])
  const edge=skirt(0,-.009)
  rows(cloth,'fabric',[
    ...[.985,.929,.826,.71,.59,.48,.37,.26,.16,.093,.047,.026].map(t=>skirt(t)),
    skirt(0,0,-.009),skirt(0,-.002,-.003),edge
  ])
  const surface=[edge]
  if(contact.active){
    const n=Math.ceil(w/.025)
    for(let i=1;i<n;i++){
      const t=1-i/n
      surface.push(edge.map(([x,,z])=>[x*t,top,z*t,contact(x*t,z*t)]))
    }
  }
  rows(cloth,'fabric',[...surface,[[0,top,0,contact(0,0)]]])
}

// Rolled laminate, exposed ply and the brushed aluminium frame. The
// footprint and top elevation stay on the catalogue measurements.
function undressed(T,b,a,item,contact) {
  const {width:w,depth:d,height:h}=item
  const round=item.shape==='round',wood=item.slug.endsWith('-wooden')
  const tone=wood?0xaa7142:0xd2aa73,edge=wood?0x7d4627:0x765038
  function board(width,depth,centre,col){
    const half=width*.5,span=depth*.5,corner=wood?.011:.024
    function rim(inset,y,lit){
      const at=(x,z)=>[x,h+y,z+centre,lit?contact(x,z+centre):1]
      if(round)return a.ring(160,t=>at((half-inset)*sin(t),(span-inset)*cos(t)))
      const points=[]
      for(let side=0;side<4;side++){
        const cx=side<2?half-corner:corner-half
        const cz=side===0||side===3?span-corner:corner-span
        const r=corner-inset
        for(let j=0;j<=6;j++){
          const t=(side+j/6)*PI*.5
          points.push(at(cx+r*sin(t),cz+r*cos(t)))
        }
        const next=(side+1)*PI*.5,u=sin(next),v=cos(next)
        const steps=Math.ceil(2*((side%2?half:span)-corner)/(contact.active?.034:.11))
        for(let j=1;j<steps;j++){
          const x=cx*(side%2?1-2*j/steps:1),z=cz*(side%2?1:1-2*j/steps)
          points.push(at(x+r*u,z+r*v))
        }
      }
      return points
    }
    const shoulder=rim(.0007,-.0038)
    a.rows(edge,'wood',[[[0,h-.032,centre]],rim(.005,-.032),rim(.0013,-.0304),
      rim(0,-.027),rim(0,-.009),rim(.00065,-.0072),shoulder])
    const top=rim(.006,0,contact.active)
    const face=[shoulder,rim(.002,-.0015),top]
    // Subdivide only when contact marks can be seen.
    const n=contact.active?Math.ceil(Math.max(half,span)/.034):1
    for(let j=1;j<n;j++){
      const s=1-j/n
      face.push(top.map(([x,,z])=>{
        const u=x*s,v=(z-centre)*s+centre
        return [u,h,v,contact(u,v)]
      }))
    }
    a.rows(col,'oak',[...face,[[0,h,centre,contact(0,centre)]]])
  }
  if(wood){
    const grains=[0x9c6034,0xa96c3d,0xb17b49,0xa46b3c,0xb37b4b,0xb28051]
    grains.forEach((col,i)=>board(w,d/grains.length-.0007,((i+.5)/grains.length-.5)*d,col))
  }else board(w,d,0,tone)
  if(!round)for(const s of [-1,1])
    b.box([0,h-.055,s*(d*.5-.033)],[w-.1,.046,.027],edge,'wood')
  // A turned weighted foot on the cocktail pedestal. Folding trestles
  // and the larger round tops have paired legs and diagonal stays.
  if(w<1.12){
    a.lathe([0,0,0],[[.24,0],[.244,.008],[.236,.018],[.102,.028],[.051,.038],
      [.04,.061],[.035,.077],[.035,h-.11],[.041,h-.08],[.102,h-.048],
      [.142,h-.043],[.142,h-.032]],52,0x998877,'silver')
    return
  }
  for(const side of [-1,1]){
    const base=side*w*.32
    const spread=round?d*.24:d*.39
    for(const leg of [-1,1]){
      const z=spread*leg
      b.rod([base,.009,z],[base*.91,h-.026,z*.85],.017,0x52483e,'darkmetal',10)
      b.rod([base,-.004,z],[base,.021,z],.019,0x232125,'darkmetal',10)
      b.rod([base*.97,.16,z*.92],[base*.36,h-.032,z*.73],.0075,0x918270,'silver')
    }
    b.rod([base,.092,-spread*.98],[base,.092,spread*.98],.012,0x625c51,'darkmetal')
  }
}

// All table details are modelled together at their final height. The only
// separate primitives are the glass, flowers and lit cups that need their
// own materials, and the chairs moved by the director.
export function buildTable(T,b,item,service,close) {
  const {height:top,width,depth}=item
  const {cloth,places}=service,a=atelier(T,b)
  const contact=tableContact(service)
  if(!cloth)undressed(T,b,a,item,contact)
  else if(item.shape==='round')
    linen(a,top,width*.5,width<1.2,contact,cloth==='black')
  else trestle(a,top,width,depth,contact,cloth==='black')
  a.compact=!close
  for(const [i,place] of places.entries()){
    atCover(a,place,top)
    placeSetting(a,service,i)
    if(service.napkins!==false)napery(a,i,service.plates!==false)
  }
  a.submit()
}

export function buildDecor(T,b,item) {
  if(item.slug==='dinner-place-setting'){
    const a=atelier(T,b)
    atCover(a,{x:0,z:0,angle:0,scale:.83},0)
    placeSetting(a)
    napery(a,0)
    a.submit()
  }else{
    const cloth=item.slug.startsWith('black')?0x302f34:cream
    b.box([0,.004,0],[.5,.008,.5],cloth,'fabric')
    for(const side of [-1,1]){
      b.box([.239*side,.009,0],[.008,.002,.5],cloth,'fabric')
      b.box([0,.009,.239*side],[.5,.002,.008],cloth,'fabric')
    }
  }
}

export function build(T,b,d,split=false,splitSeats=false) {
  if(d.id!=='grand-hall'&&d.id!=='saloon') return
  const standing=d.id==='saloon', h=standing?1.05:.76
  const a=atelier(T,b)
  // The room prototype supplies linen and seating only. A service is
  // attached exclusively to the chosen layout by buildTable.
  linen(a,h,standing?.45:.91,standing,tableContact({places:[]}))
  if(!standing&&!splitSeats)a.around(8,()=>chiavari(a))
  a.submit()
}

// Use the same control profile along the stem and hollow return. A corner
// cut on the curved bowl softens polygonal changes of refraction. The lip
// itself keeps its original thickness and fire-polished crown.
function polish(p) {
  const curve=(i,j)=>{
    const out=[]
    for(let k=i;k<j;k++) {
      const a=p[k], b=p[k+1]
      for(const t of [.25,.75])out.push(a.map((v,u)=>v+(b[u]-v)*t))
    }
    return out
  }
  return [p[0],[.031,0,.003,0],...curve(1,8),p[8],p[9],
    ...curve(9,21),...p.slice(21,26),...curve(25,33),p[34]]
}

// Complete crystal body. The bowl is hollow and the profile turns back
// over the fire-polished rim. Thin front and rear walls are integrated by
// the shader, so there is no coplanar inner pane. The last two columns
// give the local optical thickness and fraction of hollow bowl.
export function crystalBowls(T,places=ringOfEight,top=.76) {
  const position=[],normal=[],optics=[],index=[],turn=[]
  let profile=[
    [0,.0008,.003,0],[.034,0,.0029,0],[.0358,.0007,.0025,0],
    [.036,.0017,.0022,0],[.035,.0027,.0026,0],[.018,.0034,.0031,0],
    [.008,.005,.005,0],[.004,.009,.007,0],[.003,.015,.006,0],
    [.0027,.083,.0054,0],[.0035,.095,.007,0],[.008,.101,.012,0],
    [.014,.104,.009,.24],
    ...bowlProfile.map(([r,y],i)=>[r,y,[.005,.003,.0017,.0012,.0011,.0011,.001,.00094,.00092][i],1]),
    [.0323,.2038,.0009,.85],[.03188,.20415,.001,.45],
    [.03143,.20384,.001,.55],[.0316,.20295,.001,.98],
    [.035,.190,.001,1],[.0394,.172,.001,1],[.04185,.157,.0011,1],
    [.0428,.144,.0012,1],[.0417,.132,.0013,1],[.0373,.121,.0017,1],
    [.030,.114,.002,1],[.019,.11,.004,.9],[0,.109,.007,.3]
  ]
  if(botanicalDetail) profile=polish(profile)
  const angles=profile.slice(1).map(([r,h],i)=>Math.atan2(r-profile[i][0],h-profile[i][1]))
  for(const cover of places) {
    const {angle}=cover,c=cos(angle),s=sin(angle)
    for(const [x,z,size] of stems) {
      const scale=cover.scale*size
      const cx=cover.x+cover.scale*(c*x+s*(z-.706))
      const cz=cover.z+cover.scale*(c*(z-.706)-s*x)
      const count=botanicalDetail?(scale<1?56:72):(scale<1?28:40)
      let prior
      for(let j=0;j<profile.length;j++){
        const [r,h,t,hollow]=profile[j]
        const ring=[]
        const a=angles[j-1]??0,b=angles[j]??0
        // Average tangents at the joint, including the +/- pi branch cut.
        const theta=Math.atan2(sin(a)+sin(b),cos(a)+cos(b))
        for(let k=0;k<(r===0?1:count);k++){
          const phase=angle+TAU*k/count,u=sin(phase),v=cos(phase)
          ring.push(position.length/3)
          position.push(cx+u*r*scale,top+h*scale,cz+v*r*scale)
          turn.push(u*r,h,v*r)
          if(r===0)normal.push(0,j?1:-1,0)
          else normal.push(u*cos(theta),-sin(theta),v*cos(theta))
          optics.push(t*scale,hollow)
        }
        if(prior)for(let k=0;k<count;k++){
          const a=prior[k%prior.length],b=prior[(k+1)%prior.length]
          const c=ring[k%ring.length],d=ring[(k+1)%ring.length]
          if(a!==b)index.push(a,b,c)
          if(c!==d)index.push(b,d,c)
        }
        prior=ring
      }
    }
  }
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(position,3))
  g.setAttribute('normal',new T.Float32BufferAttribute(normal,3))
  g.setAttribute('optics',new T.Float32BufferAttribute(optics,2))
  g.setAttribute('turn',new T.Float32BufferAttribute(turn,3))
  g.setIndex(index)
  g.computeBoundingSphere()
  return g
}
