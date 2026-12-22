// Grand Hall portal, F.16. Local X runs to the right across the landing.
// The opening, crest and tablet retain the surveyed positions in entry.js.
// Profiles, leaf relief and the lamp are estimates from sweeps 146 and 147.
const sides=[-1,1]
const {PI,sin,cos}=Math
const walnut=0x542e22, dark=0x311a14, edge=0x754530, field=0x603627
const gold=0xe0b66b, bronze=0xad783d, bright=0xf3d895, ivory=0xfff6e2
const row=(n,at)=>Array.from({length:n+1},(_,i)=>at(i/n,i))

// Merge each carved surface into the owning wall pack. Adjacent rows
// share normals along smooth rolls. A new strip starts at a sharp arris.
function strip(e,rows,color,material='wood',loop=false){
  const {T,b,point}=e
  const positions=[],index=[],n=rows[0].length
  for(const [i,line] of rows.entries()){
    for(const [j,p] of line.entries()){
      positions.push(...point(...p))
      if(!i||(!loop&&j===n-1))continue
      const a=(i-1)*n+j,d=(i-1)*n+(j+1)%n
      index.push(a,d,d+n,a,d+n,a+n)
    }
  }
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(positions,3))
  g.setIndex(index)
  b.geo(g,color,material)
}

// Overlapping leaves with a raised midrib, rolled margins and curved tips.
function leaf(e,x,y,z,a,length,width,rise,color,mat='brass'){
  const c=cos(a),s=sin(a)
  const lines=row(5,t=>{
    const u=t*length
    const span=width*(.014+.486*Math.pow(sin(PI*t**.82),.75))
    return [-1,-.36,0,.36,1].map(j=>{
      const v=j*span
      const ridge=1-.55*Math.abs(j)-.19*sin(PI*Math.abs(j))
      return [x+c*u-s*v,y+s*u+c*v,z+rise*(t*.4+sin(PI*t)*ridge)]
    }).reverse()
  })
  strip(e,lines,color,mat)
}

function architrave(e){
  // Quirks, ovolos and the broad sloping field. The head meets the
  // stiles on true mitres and the moulding never reduces the opening.
  const section=[
    [0,-.016],[0,.084],[.006,.093],[.016,.096],[.024,.096],
    [.031,.087],[.034,.078],[.044,.078],[.044,.089],[.052,.09],
    [.058,.083],[.134,.114],[.14,.119],[.145,.119],[.145,.111],
    [.154,.111],[.154,.126],[.161,.134],[.183,.14],[.195,.148],
    [.205,.148],[.213,.144],[.219,.136],[.219,.096],[.232,.09],[.232,-.012]
  ]
  const path=([offset,z])=>{
    const x=.704+offset,h=2.323+offset
    return [[-x,-.045,z],[-x,h,z],[x,h,z],[x,-.045,z]]
  }
  for(let i=1;i<section.length;i++){
    const lo=path(section[i-1]),hi=path(section[i])
    const c=[6,7,14,15,23].includes(i)?dark:[3,10,16,20].includes(i)?edge:walnut
    for(let j=0;j<3;j++)strip(e,[lo.slice(j,j+2),hi.slice(j,j+2)],c,j===1?'oak':'wood')
  }
  e.box(0,2.654,.051,1.924,.252,.126,field,'oak')
  e.bead(0,2.659,.12,1.255,.188,.031,.026,walnut)
  e.bead(0,2.659,.13,1.2,.133,.009,.01,dark)
  e.bead(0,2.659,.133,1.184,.117,.008,.012,edge)
}

function consoleBracket(e,side){
  const x=side*1.04
  e.box(x,1.374,.067,.21,2.838,.165,walnut)
  e.box(x,1.342,.143,.16,2.761,.033,field)
  for(const k of sides){
    e.box(x+k*.088,1.35,.153,.014,2.774,.019,dark)
    e.rod([x+k*.102,-.028,.146],[x+k*.102,2.769,.146],.007,edge,'wood')
  }
  e.box(x,.069,.076,.241,.228,.202,dark)
  e.box(x,.176,.1,.246,.039,.188,walnut,'oak')
  // The long curved bracket swells at the top. Three flutes run down
  // into the rolled lower end against a carved fan at the foot.
  const flutes=[[-.074,0],[-.067,.011],[-.058,.014],[-.047,.011],
    [-.041,.002],[-.035,.001],[-.021,.013],[0,.017],
    [.021,.013],[.035,.001],[.041,.002],[.047,.011],
    [.058,.014],[.067,.011],[.074,0]]
  const profile=[[2.118,.258],[2.161,.244],[2.263,.235],[2.409,.241],
    [2.53,.264],[2.597,.288],[2.642,.309],[2.681,.318],
    [2.717,.312],[2.749,.298],[2.779,.267]]
  strip(e,profile.map(([y,z])=>flutes.map(([u,t])=>[x+u,y,z+t])),field)
  for(const s of sides){
    const X=x+s*.074
    const cheek=profile.map(([y,z])=>[[X,y,z],[X,y,.148]])
    strip(e,s===1?cheek:cheek.reverse(),walnut)
    const end=x+s*.076
    const spiral=row(36,t=>{
      const r=.081-.076*t,a=PI*(1.5-2.8*t)
      return [end,2.685+r*sin(a),.229+r*cos(a)]
    })
    strip(e,spiral.map(([u,y,z],i)=>{
      const angle=PI*(1.5-2.8*i/36)
      return [[u,y,z],[u+s*.005,y+.008*sin(angle),z+.008*cos(angle)]]
    }),edge)
  }
  e.disk(x,2.042,.139,.087,.031,dark,'wood',24)
  for(let i=-3;i<=3;i++){
    leaf(e,x,2.084,.173,-PI/2+i*.289,.119,.028,.017,i%2?field:edge,'wood')
  }
  const turn=[[-.1,.003],[-.099,.035],[-.092,.047],[-.081,.05],
    [-.069,.043],[-.06,.037],[-.054,.039],[-.05,.045],[-.044,.045],
    [-.04,.036],[0,.032],[.04,.036],[.044,.045],[.05,.045],
    [.054,.039],[.06,.037],[.069,.043],[.081,.05],[.092,.047],
    [.099,.035],[.1,.003]]
  const roll=turn.map(([u,r])=>row(16,t=>[x+u,2.106+sin(t*2*PI)*r,.238+cos(t*2*PI)*r]).slice(0,-1))
  strip(e,roll.reverse(),walnut,'wood',true)
}

function entablature(e){
  e.box(0,2.868,.073,2.29,.223,.185,walnut,'oak')
  for(const [y,h,d,c] of [[2.77,.019,.198,dark],[2.792,.026,.225,field],
    [2.839,.019,.246,dark],[2.857,.017,.266,edge],[2.879,.027,.281,walnut],
    [2.901,.019,.285,dark],[2.932,.045,.312,field],[2.959,.012,.327,dark],
    [2.974,.018,.344,edge],[2.994,.023,.351,walnut]]){
    const outer=.916+d
    // Break the crown forward over each console.
    e.course(0,y,1.665,h,0,d,c)
    for(const s of sides)e.course(s*(outer+.8325)*.5,y,outer-.8325,h,0,d+.051,c)
  }
  for(let i=-23;i<=23;i++){
    const x=i*.047
    e.box(x,2.818,.214+(Math.abs(x)>.8325?.051:0),.029,.026,.055,walnut,'oak')
  }
}

function pediment(e){
  const shoulder=row(16,t=>{
    const a=t*PI/2
    return [1.064-.464*sin(a),3.135+.501*(1-cos(a))]
  })
  const half=[[1.064,2.988],...shoulder,[.732,3.636],[.732,3.683],
    [.537,3.683],[.441,3.879],[.306,3.986]]
  e.solid([...half,[0,4.129],...half.map(([x,y])=>[-x,y]).reverse()],0,.135,walnut)
  for(const s of sides){
    const rim=shoulder.map(([x,y],i)=>{
      const a=PI*i/32
      return [[0,.123],[0,.156],[.005,.166],[.014,.169],[.026,.159],
        [.033,.143],[.045,.133]].map(([r,z])=>[s*(x-r*sin(a)),y-r*cos(a),z])
    })
    strip(e,s===1?rim:rim.reverse(),field)
    e.box(s*.615,3.628,.1,.243,.047,.219,dark,'oak')
    e.box(s*.626,3.662,.103,.256,.027,.239,edge,'oak')
    e.box(s*.63,3.686,.103,.258,.022,.249,walnut,'oak')
    for(let i=0;i<6;i++){
      const y=3.691-i*.049
      for(const j of sides){
        leaf(e,s*.736,y,.224,-PI*.5+j*.44,.107-.006*i,.048,.027,
          (i+j)%3?gold:bright)
      }
    }
    leaf(e,s*.736,3.466,.23,-PI*.5,.108,.054,.028,gold)
  }
}

function crest(e){
  const y=3.644
  // A turned broad wooden dish, with a tiny gold fillet just inside
  // each roll. Cut the opening to the painted centre of the scan.
  const revolve=(profile,c,m)=>{
    const lines=profile.map(([r,z])=>row(64,t=>[r*cos(2*PI*t),y+r*sin(2*PI*t),z]).slice(0,-1))
    strip(e,lines.reverse(),c,m,true)
  }
  e.pic(0,y,.265,.521,.558,'crest')
  revolve([[.247,.241],[.247,.275],[.251,.281],[.259,.282],[.265,.275],
    [.272,.272],[.285,.27],[.341,.27],[.385,.273],[.424,.279],
    [.451,.286],[.457,.291]],field,'wood')
  revolve([[.268,.272],[.27,.279],[.274,.281],[.279,.278],[.281,.272]],bronze,'brass')
  revolve([[.457,.291],[.459,.3],[.464,.304],[.472,.304],[.477,.3],[.479,.291]],gold,'brass')
  revolve([[.479,.291],[.483,.29],[.491,.278],[.495,.277]],dark,'wood')
  revolve([[.495,.277],[.498,.312],[.507,.321],
    [.52,.325],[.537,.322],[.551,.309],[.557,.293],[.557,.267],
    [.564,.26],[.569,.246],[.569,.046]],walnut,'wood')
  revolve([[.569,.046],[.493,.046]],dark,'wood')
  // Two laurel sprays meet at the crown and turn down to the drops.
  for(const s of sides){
    const arc=t=>PI*.5+s*t*1.494
    const stem=row(28,t=>[.596*cos(arc(t)),y+.596*sin(arc(t)),.146])
    strip(e,stem.map(([x,v,z],i)=>[
      [x-.009*cos(arc(i/28)),v-.009*sin(arc(i/28)),z],
      [x,v,z+.009],[x+.009*cos(arc(i/28)),v+.009*sin(arc(i/28)),z]
    ]),bronze,'brass')
    for(let i=0;i<12;i++){
      const a=arc(i/12)
      for(const j of sides){
        leaf(e,.596*cos(a),y+.596*sin(a),.146+i*.001,a+s*(PI/2+j*.36),
          .121,.053,.031,(i+j)%3?gold:bright)
      }
    }
  }
  // Lamp projects clear of the crest. Its brass shoe and shade remain
  // opaque. Only the small upward-facing aperture emits light.
  e.box(0,3.083,.16,.066,.133,.059,bronze,'brass')
  e.box(0,3.081,.191,.05,.104,.016,gold,'brass')
  e.rod([0,3.059,.177],[0,3.059,.388],.014,bronze,'brass',12)
  e.rod([0,3.057,.383],[0,3.314,.393],.011,gold,'brass',12)
  e.rod([0,3.287,.408],[0,3.332,.38],.019,bronze,'brass',18,.04)
  e.rod([0,3.329,.382],[0,3.336,.378],.041,gold,'brass',18)
  e.rod([0,3.336,.378],[0,3.339,.376],.034,0xffecd1,'light',18)
}

function deed(e){
  const y=4.968,m='plaster'
  e.box(0,y,.065,2.181,1.129,.123,0xdec6a6,m)
  e.pic(0,y,.133,1.925,.887,'deed')
  e.bead(0,y,.139,2.168,1.131,.128,.049,0xe5d3ba,m)
  e.bead(0,y,.166,2.183,1.145,.018,.047,ivory,m)
  e.bead(0,y,.165,2.14,1.102,.013,.028,0xf0e0c9,m)
  e.bead(0,y,.154,1.955,.917,.021,.05,0xfff1d8,m)
  // Small alternating water leaves in the carved pale frame.
  for(const s of sides){
    for(let i=-10;i<=10;i++){
      const x=i*.0966
      leaf(e,x,y+.544*s,.164,-s*PI/2,.086,.089,.019,ivory,m)
    }
    for(let i=-4;i<=4;i++){
      leaf(e,s*1.062,y+i*.095,.164,s<0?0:PI,.086,.088,.019,ivory,m)
    }
  }
}

export function hallDoor(e){
  architrave(e)
  for(const s of sides)consoleBracket(e,s)
  entablature(e)
  pediment(e)
  crest(e)
  deed(e)
}

