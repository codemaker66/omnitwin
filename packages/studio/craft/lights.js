// Grand Hall, five foliate fittings. The canopy centres follow the coffer
// grid. Lamp tiers fitted separately from bearings in 40 registered 8K
// panorama stations. Six pendant clusters per fitting, each with its own
// rotation. The strips and repoussé leaves are drawn in the style of the
// photographed metalwork. No crystal strings on these fittings.
//
// x, z, offset x/z below canopy, bottom ring y, pendant ring y,
// bottom reach and phase, arm reach and phase, pendant radius, twists.
const mounts = [
  [0,0, -.014,-.006, 4.359,4.701, .446,10.3,.713,8.7,.207,[34,7,19,-9,-19,-8]],
  [-6.65275,-2.682, .004,-.073, 3.856,4.200,.324,40.4,.489,31.9,.205,[-47,-52,-18,54,-9,-32]],
  [-6.65275, 2.682,-.020,-.048, 3.898,4.255,.336,44.9,.474,46.0,.204,[-8,11,14,46,23,-16]],
  [ 6.65275,-2.682, .003,-.013, 3.942,4.304,.319, 9.7,.490, 9.1,.212,[61,-57,-18,15,-38,-32]],
  [ 6.65275, 2.682, .007,-.055, 3.967,4.238,.317,41.2,.501,40.3,.214,[-27,-3,15,27,2,-24]]
]
// Hanging rosettes can turn and hang slightly off centre. Trim in mm,
// from the median offsets of at least two matching flame centres.
// Limit the correction where the fixture is occluded in several views.
const trim = [
  [[23,-18,-21],[-8,2,15],[4,14,-4],[14,25,-21],[-20,-1,13],[1,-34,9]],
  [[-19,-12,-9],[10,3,16],[18,-33,-5],[-30,-13,-26],[-2,2,18],[27,20,29]],
  [[14,17,-4],[-29,-6,5],[10,-14,5],[-2,-29,-15],[4,31,8],[-2,0,4]],
  [[0,10,16],[6,-8,-16],[-2,24,16],[-1,-33,-12],[9,39,1],[0,0,0]],
  [[0,0,0],[4,37,8],[-5,-1,3],[30,-15,32],[0,0,0],[0,0,0]]
]
export const bulbs = []
const {PI, sin, cos, hypot} = Math, tau=2*PI, deg=PI/180
const polar=([x,y,z],a,r,h=0,w=0)=>[x+r*cos(a)-w*sin(a),y+h,z+r*sin(a)+w*cos(a)]
const mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t)
const atY=(p,h)=>[p[0],h,p[2]]
const radial=(n,fn,phase=0)=>{for(let i=0;i<n;i++)fn(phase+tau*i/n,i)}
const bez=(points,n)=>Array.from({length:n+1},(_,i)=>{
  const t=i/n
  let p=points
  while(p.length>1)p=p.slice(1).map((v,k)=>mix(p[k],v,t))
  return p[0]
})
const join=(...parts)=>parts.flatMap((arr,i)=>i?arr.slice(1):arr)

// Weld at the poles. The smooth lathed surfaces use a separate set of
// vertices for each bead or reeded band so their shoulders stay sharp.
export function build(T,b,d){
  if(d.id!=='grand-hall')return
  b.wall(0,0)
  bulbs.length=0
  const batches=new Map()
  function metal(tint,material='brass'){
    if(batches.has(tint))return batches.get(tint)
    const xyz=[],rgb=[],index=[]
    const batch={xyz,rgb,index,tint,material,
      v(p,shade=1){
        rgb.push(shade,shade,shade)
        xyz.push(...p)
        return xyz.length/3-1
      },
      link(lo,hi,closed=true){
        const n=Math.max(lo.length,hi.length)
        for(let i=0;i<n-(closed?0:1);i++){
          const j=(i+1)%n
          const l=lo[i%lo.length],r=lo[j%lo.length],u=hi[i%hi.length],v=hi[j%hi.length]
          if(l!==r)index.push(l,u,r)
          if(u!==v)index.push(u,v,r)
        }
      }
    }
    batches.set(tint,batch)
    return batch
  }
  const gilt=metal(0xe3cfaa), leaf=metal(0xeeebd5), body=metal(0xb19663),
        aged=metal(0x946730), bronze=metal(0x62452a,'darkmetal'), glow=metal(0xffebc0,'light')
  function turn(m,p,profile,n=14,flutes=0){
    let prior
    for(const [h,r,value=1,lobe=0] of profile){
      const ring=[]
      if(!r)ring.push(m.v(atY(p,p[1]+h),value))
      else radial(n,a=>{
        const relief=flutes?cos(a*flutes):0
        ring.push(m.v(polar(p,a,r*(1+lobe*relief),h),value*(1+lobe*relief)))
      })
      if(prior)m.link(prior,ring)
      prior=ring
    }
  }

  // A hammered strip. Separate front and side normals and a subdued
  // colour along its edges let the curves survive bright grazing light.
  function strip(m,p,a,path,w,t,taper=.72){
    let prior
    for(let k=0;k<path.length;k++){
      const prev=path[Math.max(0,k-1)],next=path[Math.min(k+1,path.length-1)]
      let dr=next[0]-prev[0],dy=next[1]-prev[1]
      const l=hypot(dr,dy)
      dr/=l;dy/=l
      const [r,h]=path[k],f=.5*(1-(1-taper)*k/(path.length-1))
      const ring=[[1,1],[-1,1],[-1,-1],[1,-1]].map(([s,u])=>
        polar(p,a,r-dy*t*f*u,h+dr*t*f*u,w*f*s))
      const sides=ring.map((pt,j)=>{
        const shade=j%2===0?1:.68
        return [m.v(pt,shade),m.v(ring[(j+1)%4],shade)]
      })
      if(prior)for(let j=0;j<4;j++)m.link(prior[j],sides[j],false)
      prior=sides
    }
  }
  function curl(p,a,start,radius,direction,phase=0,w=.016,m=gilt){
    const path=[]
    for(let j=0;j<=15;j++){
      const t=j/15,r=radius*(1-.80*t),b=phase+direction*t*7.68
      path.push([start[0]+r*cos(b)-radius*cos(phase),start[1]+r*sin(b)-radius*sin(phase)])
    }
    strip(m,p,a,path,w,.0053,.48)
  }
  // The acanthus has a polished midrib, two recessed channels and lobes
  // picked out in relief. The edge follows a curling spine.
  function blade(p,a,len,breadth,slope,bend,dense=false){
    let prior,dr=0,dh=0
    const steps=dense?9:6
    for(let j=0;j<=steps;j++){
      const t=j/steps,alpha=slope-bend*t
      const mid=alpha+bend*.5/steps
      if(j>0){dr+=cos(mid)*len/steps;dh+=sin(mid)*len/steps}
      const width=.5*breadth*Math.pow(sin(PI*t),.64)*(j%2?1:.72)
      const section=[]
      if(j===0||j===steps)section.push(leaf.v(polar(p,a,dr,dh),j===0?.46:1.12))
      else for(const u of [-1,-.34,0,.34,1]){
        const side=Math.abs(u)
        const fall=side*(j%2?-.007:-.001)*breadth/.065
        const relief=(side===0?.30:side===1?.18:-.25)*width
        const r=dr-relief*sin(alpha)+fall*cos(alpha)
        const h=dh+relief*cos(alpha)+fall*sin(alpha)
        const shade=(side===0?1.31:side===1?1.03:.42)*(.68+.45*sin(t*2.45))
        section.push(leaf.v(polar(p,a,r,h,u*width),shade))
      }
      if(prior)leaf.link(prior,section,false)
      prior=section
    }
  }
  function crown(p,r,h,n,phase,length,width,slope,bend,dense=false){
    radial(n,a=>blade(polar(p,a,r,h),a,length,width,slope,bend,dense),phase)
  }

  // Down-facing opal lamp, black ceramic shoulder and a flared petal cup.
  function lamp(p){
    bulbs.push([...p])
    turn(body,p,[[.016,.011],[.021,.017],[.024,.016]],8)
    turn(glow,p,[[-.046,0,.71],[-.030,.0125,.94],[-.014,.0185],[.001,.020],[.012,.018],[.022,.011,.86],[.026,0,.56]],9)
    turn(bronze,p,[[.018,0],[.019,.014],[.026,.016],[.040,.014],[.041,0]],8)
    turn(leaf,p,[[.022,.032,.81,.29],[.031,.031,1.18,.24],[.042,.023,.96,.1],[.048,.010,.71],[.057,.008],[.058,0]],15,5)
  }
  function flower(p,a,r){
    const arch=join(bez([[.015,.012],[.082,-.009],[r*.55,.122],[r*.87,.10]],8),
      bez([[r*.87,.10],[r*.985,.10],[r+.004,.08],[r,.048]],4))
    strip(gilt,p,a,arch,.021,.007)
    curl(p,a,arch[6],.021,1,-.94,.012)
    blade(polar(p,a,.013,.008),a,.124,.062,.2,-.85,true)
    lamp(polar(p,a,r))
  }

  function rosette(p,phase,r,count){
    turn(body,p,[[-.115,0],[-.103,.016],[-.077,.034,.94],[-.043,.055],[.005,.032,.8],[.036,.021],[.062,.030],[.085,.015],[.133,.01],[.142,0]],10)
    turn(gilt,p,[[.034,.018],[.043,.024],[.057,.023],[.061,.014]],10)
    crown(p,.008,-.10,5,phase+.26,.061,.035,.55,1.4)
    crown(p,.013,-.078,count,phase,.143,.084,.15,-1.27,true)
    crown(p,.033,-.043,count,phase+PI/count,.097,.061,.34,-1.3)
    radial(count,a=>flower(p,a,r),phase)
    turn(leaf,p,[[-.124,0],[-.116,.015],[-.105,.020],[-.098,.01],[-.09,0]],8)
  }

  // Lower six S-scrolls are part of the basket itself. The bottom finial
  // is deliberately separate from the bulbs. Each turn catches a
  // different line of light as the camera passes underneath.
  function basket(p,r,phase,big){
    const s=big?1.34:1
    const at=(m,profile)=>turn(m,p,profile.map(([h,r,v])=>[h*s,r*s,v]),18)
    at(bronze,[[-.292,0],[-.287,.018],[-.279,.020],[-.267,.017],[-.255,.011],[-.21,.01],[-.19,.021],[-.18,.025],[-.172,.016],[-.14,.014]])
    at(gilt,[[-.274,.019],[-.269,.022],[-.264,.019],[-.260,.014],[-.255,.013],[-.248,.016],[-.24,.011]])
    at(body,[[-.174,.018],[-.16,.032],[-.145,.037],[-.11,.019],[-.076,.023],[-.047,.045],[-.022,.071],[.008,.077],[.04,.072],[.065,.057],[.09,.033],[.14,.023],[.21,.022],[.218,.046],[.224,.048],[.23,.024],[.265,.024]])
    at(gilt,[[-.072,.022],[-.067,.033],[-.061,.033],[-.057,.029]])
    at(leaf,[[.014,.074],[.017,.08],[.024,.077],[.026,.073]])
    // A second layer of underturned straps curls in the gaps of the
    // pierced basket. The bright lower lip catches the light at eye height.
    radial(6,a=>{
      const inner=bez([[.017,-.157*s],[.09*s,-.207*s],[.176*s,-.132*s],[.134*s,-.011*s]],10)
      strip(gilt,p,a,inner,.017*s,.0064*s,.69)
      curl(p,a,inner[10],.040*s,1,.34,.016*s)
      curl(p,a,inner[5],.021*s,-1,2.38,.009*s)
      blade(polar(p,a,inner[5][0],inner[5][1]),a,.093*s,.057*s,.86,-.84,true)
    },phase+PI/6)
    crown(p,.019*s,-.14*s,6,phase+.52,.065*s,.042*s,1.24,.6)
    crown(p,.036*s,-.052*s,6,phase,.138*s,.071*s,.12,-1.31,true)
    radial(6,a=>{
      const curve=join(bez([[.019,-.145*s],[r*.75,-.14*s],[r*.44,.226*s],[r*.91,.113*s]],13),
        bez([[r*.91,.113*s],[r*1.03,.074*s],[r,.083],[r,.048]],5))
      strip(leaf,p,a,curve,.031*s,.011*s,.53)
      strip(gilt,p,a+.09,bez([[.011,.205*s],[r*.39,.10*s],[r*.49,.34*s],[r*.69,.092*s]],12),.019*s,.008*s)
      curl(p,a,curve[7],.055*s,1,-.38,.022*s)
      curl(p,a,curve[4],.032*s,-1,2.54,.014*s)
      for(let i=-1;i<=1;i++){
        const [dr,dh]=curve[i===0?5:6]
        blade(polar(p,a,dr,dh),a+.42*i,.136*s,.057*s,1.25,.86,true)
      }
      lamp(polar(p,a,r))
    },phase)
  }

  function column(p,height,big,phase){
    const s=big?1.32:1
    const at=(m,h,profile,n=14)=>turn(m,atY(p,p[1]+h),profile.map(([z,r,v])=>[z*s,r*s,v]),n)
    turn(aged,p,[[.175,.019],[height,.020]],12)
    for(const fraction of big?[.23,.46,.67,.90]:[.30,.60,.90]){
      const h=height*fraction
      at(body,h,[[-.094,.021],[-.089,.027],[-.077,.033],[-.068,.026],[-.058,.032],[-.03,.052],[.005,.058],[.028,.052],[.046,.036],[.059,.031],[.066,.048],[.079,.042],[.091,.018]],16)
      at(leaf,h,[[-.015,.057],[0,.063],[.007,.061],[.009,.056]])
      at(gilt,h,[[.064,.046],[.067,.052],[.074,.048],[.078,.042]])
    }
    radial(6,a=>{
      const top=bez([[.009,.887*height],[.194*s,.847*height],[.16*s,.748*height],[.094*s,.67*height]],10)
      strip(gilt,p,a,top,.021*s,.0058*s)
      curl(p,a,top[10],.034*s,1,2.64,.014*s)
    },phase)
    crown(p,.03,.27*height,6,phase,.18*s,.061*s,.98,-.47,true)
    crown(p,.035,.46*height,6,phase+.52,.162*s,.076*s,.48,1.5,true)
    radial(6,a=>{
      const r=.21*s
      const arc=bez([[.012,.28*height],[r,.32*height],[r*1.18,.48*height],[r*.82,.61*height]],12)
      strip(gilt,p,a,arc,.02*s,.007*s)
      curl(p,a,arc[12],.040*s,1,.41,.014*s)
      curl(p,a,arc[6],.034*s,-1,2.6,.014*s)
      blade(polar(p,a,arc[5][0],arc[5][1]),a,.125*s,.059*s,1.45,.92,true)
    },phase+PI/6)
  }

  function arm(p,a,reach,spin,spread,big,adjust){
    const s=big?1.25:1
    const h=.085*s
    const curve=join(bez([[.012,h],[reach*.36,-.092*s],[reach*.61,.512*s],[reach*.956,.398*s]],14),
      bez([[reach*.956,.398*s],[reach+.07,.364*s],[reach+.04,.278*s],[reach,.293*s]],6))
    strip(gilt,p,a,curve,.034*s,.010*s,.57)
    curl(p,a,curve[20],.018,1,1.87,.017)
    curl(p,a,curve[8],.044*s,-1,2.56,.022*s)
    curl(p,a,curve[5],.057*s,1,-.51,.017*s)
    for(const off of [-.50,.0,.5]){
      blade(polar(p,a,curve[5][0],curve[5][1]),a+off,.171*s,.075*s,.52,-.64,true)
    }
    const hook=polar(p,a,reach)
    const q=hook.map((v,i)=>v+adjust[i]*.001)
    b.rod(polar(q,0,0,.228),polar(hook,0,0,.299*s),.006,0xd7b677,'brass',6)
    turn(body,q,[[.131,.006],[.139,.019],[.152,.02],[.172,.012],[.213,.009],[.217,.022],[.229,.023],[.244,.008],[.246,0]],10)
    turn(gilt,q,[[.174,.011],[.179,.019],[.188,.017],[.196,.009]],8)
    crown(q,.008,.217,3,a,.053,.031,.58,1.65)
    rosette(q,a+spin*deg,spread,big?5:3)
    // Slender check chains visible between the centre and the outer hooks
    // of the large fitting. A twisted open glint is visible in each link.
    if(big){
      const start=polar(p,a,.054,.73),end=polar(p,a,reach-.032,.407*s)
      const sample=t=>{
        const v=mix(start,end,t)
        v[1]-=.16*t*(1-t)
        return v
      }
      for(let i=0;i<24;i++){
        const pts=[]
        for(let j=0;j<8;j++){
          const theta=j*PI/4,t=(i+.5+.65*cos(theta))/24
          const v=sample(t),u=.007*sin(theta)
          pts.push(polar(v,a,0,i%2?u:0,i%2?0:u))
        }
        pts.push(pts[0])
        for(let k=0;k<8;k++)b.rod(pts[k],pts[k+1],.0019,0xd6be95,'brass',3)
      }
    }
  }

  function lantern(p){
    // Small cylindrical uplights focused into the vault.
    turn(body,p,[[-.054,.024],[-.04,.075],[-.015,.094],[.025,.094],[.044,.071],[.061,.025]],24)
    turn(leaf,p,[[0,.151],[.003,.164],[.021,.164],[.024,.151]],36)
    radial(10,a=>{
      const u=polar(p,a,.155,.012),v=polar(p,a,.238,.195)
      b.rod(polar(p,a,.055,.02),u,.008,0xa78752,'brass',6)
      b.rod(u,v,.025,0xb89052,'brass',10,.032)
      b.rod(mix(u,v,.89),v,.034,0xe5d6b4,'brass',10)
      b.rod(v,polar(v,a,.001,.002),.028,0xffe5b2,'light',10)
    })
  }

  function suspension(p,roof,head,big){
    const s=big?1.34:1
    const bottom=atY(p,head-.016)
    b.rod(bottom,roof,.017*s,0x845f35,'darkmetal',10)
    turn(bronze,roof,[[-.154,.02],[-.148,.032],[-.117,.04],[-.108,.037],[-.092,.046],[-.069,.072],[-.041,.081],[-.036,.093],[-.027,.092],[-.022,.11],[.01,.11]].map(([h,r])=>[h*s,r*s]),24)
    turn(body,roof,[[-.092,.044],[-.083,.062],[-.076,.058],[-.07,.056]].map(([h,r])=>[h*s,r*s]),20)
    turn(gilt,roof,[[-.038*s,.092*s],[-.035*s,.096*s],[-.031*s,.096*s],[-.027*s,.091*s]],24)
    const rise=roof[1]-head
    for(let i=0;i<3;i++){
      const v=mix(bottom,roof,(.225*i+.093))
      turn(aged,v,[[-.071,.017],[-.064,.038],[-.053,.026],[-.031,.046],[.016,.054],[.046,.036],[.051,.06],[.059,.058],[.066,.017]],14)
      turn(body,v,[[-.011,.055],[.0,.063],[.013,.058],[.016,.048]],14)
    }
    radial(5,a=>{
      const q=bez([[.008,rise*.12],[.18*s,rise*.15],[.11*s,rise*.28],[.042,rise*.33]],10)
      strip(aged,bottom,a,q,.023,.008)
      curl(bottom,a,q[5],.029*s,1,-.1,.013)
      if(big){
        const arc=bez([[.014,.60*rise],[.146,.65*rise],[.2,.84*rise],[.012,.87*rise]],10)
        strip(bronze,bottom,a,arc,.026,.01)
        curl(bottom,a,arc[6],.037,1,.06,.018,aged)
      }
    })
  }

  for(const [i,mount] of mounts.entries()){
    const [x,z,dx,dz,low,ring,r,phi,reach,theta,spread,phases]=mount
    const big=i===0
    const p=[x+dx,low,z+dz],q=atY(p,ring),a0=theta*deg
    const head=big?6.345:low+1.33
    basket(p,r,phi*deg,big)
    column(p,head-low,big,a0)
    radial(6,(a,k)=>arm(q,a,reach,phases[k],spread,big,trim[i][k]),a0)
    if(big){
      lantern(atY(p,head-.031))
      turn(aged,q,[[.692,.015],[.708,.047],[.724,.061],[.75,.061],[.764,.016]],20)
    }
    const top=atY(p,big?5.831:ring+.49)
    radial(6,a=>{
      const R=big?.445:.273
      const arch=join(bez([[.012,-.12],[R*.4,-.11],[R*.64,.198],[R*.93,.1]],14),
        bez([[R*.93,.1],[R*1.03,.085],[R,.065],[R,.049]],5))
      strip(gilt,top,a,arch,.026,.008)
      curl(top,a,arch[8],.043,-1,2.62,.018)
      blade(polar(top,a,arch[5][0],arch[5][1]),a,.156,.065,.56,-.97,true)
      if(big)lamp(polar(top,a,R))
      else curl(top,a,arch[19],.03,-1,-.13,.019)
    },big?a0:a0+PI/6)
    suspension(p,[x,big?8.75:6.7,z],head,big)
  }

  for(const {xyz,rgb,index,tint,material} of batches.values()){
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(xyz,3))
    g.setAttribute('color',new T.Float32BufferAttribute(rgb,3))
    g.setIndex(index)
    g.computeVertexNormals()
    b.geo(g,tint,material)
  }
}

