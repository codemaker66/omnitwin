// Low cream roses and sage in a fluted gold compote. Local metres.
// The same spiral petals are sampled at three densities, so stepping
// closer preserves the flowers' colouring, pose and silhouette.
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
const X = [1,0,0], Y = [0,1,0], Z = [0,0,1]
const radial = a => [sin(a),0,cos(a)]
const satin=0xd5a963, gold=0xe9c888

// Local frames let the blooms follow their actual stems and gaze outwards.
function flowerFrame(center,normal) {
  const u=unit(cross(normal,abs(normal[2])<.88?Z:X))
  const v=cross(u,normal)
  return (a,r,h)=>offset(offset(offset(center,normal,h),u,r*sin(a)),v,r*cos(a))
}

const roseTones = [
  [0xfffdf7,0xfff9e9,0xffefd4,0xf2d6ac,0xe8bb89,0xc79967],
  [0xfff7ef,0xffeddb,0xffddc3,0xfbc4a5,0xe9a984,0xbe8064],
  [0xfaf9ef,0xfffdef,0xfcf1e1,0xf3e3c8,0xeed2ac,0xc99e6c],
  [0xffe4e0,0xf6cfc3,0xf2b5ac,0xe59a8d,0xd2877c,0xbd6a58]
]
// Pearl, buttercream and ivory for the white dinner service. Keep the
// original saloon arrangement and the more saturated hired roses separate.
const ivoryTones = [
  [0xfffffa,0xfffdf5,0xfff3d7,0xffe9bc,0xffecc4,0xffdaa3],
  [0xfffcef,0xfff9e6,0xfff5e1,0xffe9c8,0xffebc6,0xffdfb8],
  [0xfffffa,0xfffef9,0xfffaec,0xfff5e0,0xffefd3,0xffe6c2],
  [0xfffaf0,0xfff7e8,0xfff2dc,0xffe7c7,0xffeac6,0xffd5a8]
]
const sage=[0x526d48,0x748666,0x83976c,0x405b44,0x869f84,0x69816a,0x9dae89]


// The desktop exporter opts in before building any of the instanced tables.
// All versions share deterministic stem placement.
export let botanicalDetail = false
export function enableBotanicalDetail() { botanicalDetail = true }

const cubic = (a,b,c,d,t) => (1-t)**3*a + 3*t*(1-t)**2*b + 3*t*t*(1-t)*c + t**3*d
const samples = (n,fn) => Array.from({length:n+1},(_,i)=>fn(i/n))
// Space the control rings more closely at the lip, where the petal rolls back.
const petalRings = [0,.15,.31,.47,.60,.71,.80,.87,.93,.97,1]
// The live bouquet is shared across tables. Bake the relative visibility
// inside each spiral into its existing colour stream. The cup is screened
// by successive whorls and the thin turned lip sees most of the room.
function petalExposure(v,layer,side) {
  const crown=.46+.37*v+.16*v*v
  const recess=1-.038*layer-.123*side
  return crown*recess
}
function rose({rows,live,dinner},p,dir,r,base,tones) {
  const at=flowerFrame(p,dir)
  const compact=!live&&!botanicalDetail
  const rings=botanicalDetail?petalRings:live?[0,.28,.55,.72,.85,.94,1]:[0,.51,.82,1]
  const paper=dinner?'petal':'plaster'
  const whorls=[[6,1,.24,20],[5,.79,.44,18],[4,.57,.57,16],[3,.38,.62,15],[2,.209,.63,14]]
  for(const [i,[n,radius,height,steps]] of whorls.entries()) {
    const openness=(1-.22*i)*(.86+.14*cos(2*base))
    const segments=compact?(i<2?6:4):botanicalDetail?steps:Math.ceil(.55*steps)
    for(let j=0;j<n;j++) {
      const phase=base+i*2.4+TAU*j/n+.063*sin(i*4+j*7+base)
      const span=PI/n*(1.28+.17*openness+.04*cos(phase*2.8))
      const size=radius*(1+.084*sin(3.7*phase))
      const tip=height+.079*cos(2.1*phase)
      const bias=.73*sin(7.4*phase)
      const curl=(.11+.89*openness)*(.73+.27*cos(5.4*phase))
      // Lay each petal over the preceding one. Its sheltered edge cups
      // inward, while the other unfurls past the body of the bloom.
      const surface=rings.map(v=>samples(segments,u=>{
        const t=u*2-1, side=t*t, lip=v**5
        const spread=cubic(.47,1.07,1.04,.98,v)
        const ang=phase+.22*(2-v)*v-t*span*spread+.026*v*sin(phase*4.1+2*t)
        const lobe=sin(t*4.3+phase)+.42*sin(t*10+phase*3.8)+.21*cos(t*16-phase)
        const crease=.5+.5*sin(19*t+1.3*sin(3*t+phase)+phase*.99)
        const arch=.42*side+.58*side*side
        const fold=.016*lobe+.009*(crease-.5)
        const radial=cubic(.28,.91,.717,.88+.105*openness,v)
        const reach=radial*size*(1-.092*arch+.107*t+.028*bias*t
          +v*(.026*cos(4*t+phase)+fold)+lip*.033*lobe)
        const crown=cubic(-.51,tip-.39,tip+.22*curl-.12*(1-openness),tip-.057*curl,v)
        // Shallow notch and a curled rim. The petal is almost smooth at
        // its root, the small edge relief belongs only to the free margin.
        const notch=.034*Math.exp(-((t-.27*bias)**2)/.014)
        const y=crown+v*(.34+.66*openness)*(.082*t-.267*arch+.02*bias*t+fold)
          +lip*(.49+.51*openness)*(.024*lobe-notch+.039*t*bias-.038*curl*cos(3*t+phase))
        // Thin outer tissue admits light. A warmer veil settles into
        // the cup and radiates in minute streaks toward the rolled edge.
        const exposure=dinner?petalExposure(v,i,arch):1
        const gain=(.756+.207*v+.105*lip-.04*arch+.03*bias+.038*crease)*exposure
        const blush=.918+.082*v+.017*sin(t*7+phase)
        const pigment=dinner?.95+.05*v:1
        return [...at(ang,r*reach,r*y),gain,gain*blush*pigment,gain*blush*(.876+.105*v)*pigment]
      }))
      rows(tones[i],paper,surface,false)
    }
  }
  const heart=(compact?[0,1]:[0,.4,.73,.9,1]).map(v=>samples(compact?12:live?25:44,t=>{
    const a=base+t*2.95*PI+.15*(1-v)
    const radius=.02+.158*t*(.86+.14*v)+.005*v*sin(a*3)
    return [...at(a,r*radius,r*(.18+v*(.41+.042*sin(a+base)+.011*sin(4*a)))),(.66+.42*v)*(dinner?.24+.31*v*v:1)]
  }))
  rows(tones[5],paper,heart,false)
  const cap=compact?8:24
  rows(tones[5],paper,[samples(cap-1,j=>[...at(-TAU*j*(cap-1)/cap,r*.21,r*.31),.33]),[[...at(0,0,r*.46),.51]]])
}

function sageLeaf(rows,p,q,width,angle,color,l,u,normal,live=false) {
  const blade=[[[...p,.58]]]
  const phase=angle*3.8+p[0]*19+q[1]*31
  const ribs=live?[-1,-.45,-.055,0,.055,.45,1]:[-1,-.75,-.42,-.085,-.027,0,.027,.085,.42,.75,1]
  for(let j=1;j<13;j++) {
    const t=j/13, mid=sin(t*PI), twist=(t-.36)*.54
    const bend=.1*mid+.022*sin(2*PI*t)*cos(phase)
    const spine=offset(offset(mix(p,q,t),normal,bend*l),u,.086*mid*width*sin(phase+2*t))
    const w=width*pow(mid,.69)*(1+.07*sin(phase+4*t))
    blade.push(ribs.map(s=>{
      const edge=abs(s), vein=cos(2*PI*(4.2*t-.58*edge)+phase)
      const pleat=-.31*edge+.093*edge*edge+.079*sin(t*8+angle*2.5)*edge*edge
      const relief=.018*vein*edge+.034*sin(phase+10*t)*s**3
      const point=offset(offset(spine,u,s*w*(1+.041*s*sin(phase+7*t))),normal,w*(pleat+twist*s+relief))
      const gain=(.57+.46*t)*(1+.038*vein+.078*s+.084*edge**4+(s===0?.33:0))
      return [...point,gain*(.94+.12*t),gain,gain*(.95+.083*t)]
    }))
  }
  blade.push([[...q,1.12]])
  rows(color,live?'blade':'plaster',blade,false)
}

function sprayFlower(rows,ring,world,r,base,ivory) {
  for(let i=0;i<6;i++){
    const phase=base+i*TAU/6
    const scale=.93+.068*cos(3.31*phase)
    const surface=[0,.26,.52,.73,.89,1].map(v=>samples(7,u=>{
      const t=2*u-1
      const a=phase+.17*v-.608*t*(.61+.39*sin(PI*v*.89))
      const radius=.167+v*(.83-.21*t*t-.18*t**4+.04*sin(4*t+phase))
      const h=.12+.58*v-.21*v*v+.091*v*sin(3.1*phase)+.124*t*t*v-.081*t**4*v*v
      return [...world(a,r*radius*scale,r*h),.76+.34*v]
    }))
    rows(ivory,'plaster',surface,false)
  }
  rows(0xe1b269,'plaster',[
    ring(12,t=>world(t,r*.23,r*.16)),ring(12,t=>world(t,r*.18,r*.32)),[world(0,0,r*.39)]
  ])
}

export function leaf({rows,live},p,q,width,angle,color) {
  const d=axis(p,q), l=hypot(...add(q,mul(p,-1)))
  const across=unit(cross(d,abs(d[1])<.85?Y:X))
  const u=add(mul(across,cos(angle)),mul(cross(d,across),sin(angle)))
  const normal=cross(u,d)
  if(botanicalDetail||live)return sageLeaf(rows,p,q,width,angle,color,l,u,normal,live)
  function row(t,w,bend,twist) {
    const m=offset(mix(p,q,t),normal,bend*l)
    return [-1,-.14,0,.14,1].map(s=>{
      const roll=twist*s-.31*abs(s)+.093*s*s+.085*sin(t*8+angle*2.5)*s*s
      const point=offset(offset(m,u,s*w*width),normal,roll*width)
      return [...point,(.54+.58*t)*(s===0?1.32:s<0?.92:1.085)]
    })
  }
  rows(color,'blade',[[[...p,.54]],row(.24,.76,.07,-.16),row(.5,1,.105,.07),
    row(.78,.76,.071,.24),[[...q,1.17]]],false)
}

// Little wax flowers, from closed buds to six open lobes. Keep the
// scalloped rim continuous around a narrow collar of warm pollen.
function blossom({rows,ring,live,dinner},p,dir,r,base,ivory) {
  const world=flowerFrame(p,dir)
  if(botanicalDetail)return sprayFlower(rows,ring,world,r,base,ivory)
  const n=live?24:12
  const open=.77+.23*cos(base*3.71)
  const collar=ring(n,t=>[...world(t+base,r*.27,r*.21),.62])
  const edge=ring(n,t=>{
    const lobe=.5+.5*cos(6*t)
    const reach=(.62+.38*lobe)*open*(1+.085*sin(3*t+base))
    return [...world(t+base,r*reach,r*(.41+.113*lobe+.115*sin(2*t+base)+.74*(1-open))),1.04]
  })
  const shell=[collar]
  if(live)shell.push(ring(n,t=>[
    ...world(t+base,r*(.474+.12*open),r*(.43+.04*cos(6*t)+.52*(1-open))),.92]))
  rows(ivory,dinner?'petal':'plaster',[...shell,edge])
  rows(0xe8b35e,'plaster',[[[...world(0,0,.405*r),1.36]],collar])
}


export function arrangement(a,standing) {
  const {lathe,rod,rows,ring}=a
  a.dinner=!standing&&!botanicalDetail
  let seed=standing?373:711
  const rand=()=>((seed=(1664525*seed+1013904223)>>>0)/4294967296)
  const randomLeaf=()=>sage[Math.floor(rand()*sage.length)]
  const c=[0,0,0]
  // Low trumpet-footed compote with flutes caught between two rolled bands.
  const turns=a.live||botanicalDetail?56:32
  lathe(c,[[.091,0],[.092,.002],[.092,.005],[.091,.0065],[.086,.011],
    [.078,.0117],[.067,.013],[.04,.019],[.027,.027],
    [.022,.044],[.031,.055],[.035,.062],[.032,.072],[.025,.08],[.049,.092]],turns,satin)
  lathe(c,[[.032,.054],[.035,.055],[.036,.058],[.035,.061],[.033,.062]],turns,gold)
  rows(0xcd9a53,'brass',[[.043,.088],[.066,.098],[.089,.109],[.112,.128],[.124,.145],[.127,.166]].map(([r,h])=>
    ring(120,t=>{
      const flute=cos(24*t)
      return [...offset(mul(radial(t),r*(1+.031*flute)),Y,h),.91+.09*flute]
    })))
  lathe(c,[[.125,.157],[.132,.161],[.133,.165],[.131,.171],[.128,.173],[.121,.175],[.119,.158]],turns,gold)
  lathe(c,[[.12,.158],[.122,.198],[.091,.259],[0,.306]],21,0x455034,'plaster')

  // Sprigs fan out below the heads. Warmer olive undersides and silvery sage
  // tips break up the silhouette, with a little trailing growth at the feet.
  for(let i=0;i<24;i++) {
    const theta=i*TAU/24+.11*rand()
    const out=radial(theta), side=radial(theta+PI/2)
    const root=offset(mul(out,.055),Y,.172)
    const end=offset(mul(out,.235+.067*rand()),Y,.102+.107*rand())
    const mid=offset(mix(root,end,.56),Y,.031)
    rod(root,mid,.0037,0x4a5834,.75,'plaster',5)
    rod(mid,mix(mid,end,.74),.0029,0x61724b,.5,'plaster',5)
    for(let j=0;j<4;j++) {
      const q=j<2?mix(root,mid,.74+.13*j):mix(mid,end,(j-2)/3)
      const v=offset(offset(offset(q,side,(j%2?1:-1)*(.032+.024*rand())),out,.027+.041*rand()),Y,.033*rand()-.035)
      leaf(a,q,v,.021+.012*rand(),rand()*1.8-.8,randomLeaf())
    }
    leaf(a,mix(mid,end,.73),offset(end,Y,-.05),.024,rand()-.5,randomLeaf())
  }

  for(const [k,[n,r,h,tilt,size]] of [[13,.2,.23,1.22,.059],[10,.132,.316,.71,.055],[5,.064,.369,.32,.048],[1,0,.394,0,.047]].entries()) {
    for(let i=0;i<n;i++) {
      const theta=i*TAU/n+1.34*k+.116*rand()
      const out=radial(theta)
      // Uneven stem lengths tilt a few faces toward the room. The
      // shorter, half-open heads recede between larger guard petals.
      const twist=.173*sin(i*3.7+2*k+.68)
      const nod=tilt+.176*cos(i*5.75+k*3.87+.72)
      const dir=unit(offset(mul(radial(theta+twist),sin(nod)),Y,cos(nod)+rand()*.2-.09))
      const p=offset(mul(out,r+rand()*.023-.004),Y,h+rand()*.035-.015)
      const root=offset(mul(out,.034),Y,.153)
      rod(root,p,.0053,0x6b7547,.7,'plaster',5)
      for(let j=0;j<2;j++) {
        const t=theta+(j?1:-1)*PI*.5
        const q=offset(offset(p,dir,-.049),radial(t),size*1.19)
        leaf(a,mix(root,p,.47),q,.032,t*.34,randomLeaf())
      }
      if(k>0&&i%2===0){
        const tip=offset(offset(p,dir,.006),radial(theta+PI/2),.071)
        leaf(a,mix(root,p,.6),tip,.022,theta*.7,sage[(i+k)%sage.length])
      }
      const tone=(i+3*k)%8===1?3:Math.floor(rand()*3)
      rose(a,p,dir,size*((a.ivory?1.008:.98)+rand()*.26),TAU*rand(),(a.ivory?ivoryTones:roseTones)[tone])
    }
  }
  // Small branched stems carrying pale buds in the gaps between the roses.
  for(let i=0;i<16;i++) {
    const tall=i%3===1
    // Guide sprays between rose faces rather than through a petal cup.
    const slot=tall?2*Math.floor(i/3):Math.floor(i*13/16)
    const theta=(slot+.5)*TAU/(tall?10:13)+(tall?1.34:0)+.054
    const out=radial(theta), t=radial(theta+PI/2)
    const root=offset(mul(out,.079),Y,.171)
    const end=offset(mul(out,tall?.144:.23+.047*rand()),Y,tall?.367+.024*rand():.225+.092*rand())
    rod(root,mix(root,end,.87),.0023,0x65784b,.68,'plaster',4)
    for(let j=0;j<4;j++) {
      const q=offset(offset(end,t,(j-1.5)*.017),out,.03*rand())
      const bud=offset(q,Y,.012+.038*rand())
      const base=mix(root,end,.74+.04*j)
      if(j%2) leaf(a,base,offset(offset(q,Y,-.043),out,-.048),.013,rand(),randomLeaf())
      const r=.007+.008*rand()
      const dir=unit(offset(mul(out,.72+.33*sin(j*3)),Y,.5+.51*rand()))
      rod(base,offset(bud,dir,.32*r),.00148,0x859053,.62,'plaster',4)
      blossom(a,bud,dir,r,theta+j*1.2,j===1?0xffe4b9:0xfff8e5)
    }
  }
}
