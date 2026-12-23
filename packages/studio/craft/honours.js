// The four triptychs and three door surrounds. Local x is across the board,
// y is height above its lower field datum, z is projection into the room.
// Profiles follow board B, station 35. The other bays use the same design.
const {PI,sin,cos,abs,sqrt,pow}=Math, tau=2*PI
const mix=(a,b,u)=>a+(b-a)*u
const heart=0x834424, honey=0xa76132, dark=0x482514, walnut=0x67391f
const relief=0x7f512e, high=0x995d32
const colours=new Map()

// Interpolate traced paths, widths and projections at shared stations.
function through(path,t){
  const k=t*(path.length-1),i=Math.min(path.length-2,Math.floor(k)),f=k-i
  const b=path[i],c=path[i+1],a=path[i-1]||b,d=path[i+2]||c
  return b.map((v,j)=>v+.5*f*(c[j]-a[j]+f*(2*a[j]-5*v+4*c[j]-d[j]+f*(3*(v-c[j])+d[j]-a[j]))))
}
export function carver(T,b,pos){
  const groups=new Map()
  // Share indices around the rounded sections. Separate profile strips
  // stop the highlight at a sharp quirk or a mitre.
  function grid(n,m,point,col,reverse=false,wrap=false,stock='wood'){
    let g=groups.get(stock)
    if(!g)groups.set(stock,g={xyz:[],rgb:[],uv:[],ix:[]})
    if(!colours.has(col))colours.set(col,new T.Color(col))
    const c=colours.get(col),offset=g.xyz.length/3,stride=wrap?n:n+1
    for(let j=0;j<=m;j++)for(let i=0;i<stride;i++){
      const [x,y,z,gain=1,u,v]=point(i/n,j/m,i,j)
      g.xyz.push(...pos(x,y,z))
      g.rgb.push(c.r*gain,c.g*gain,c.b*gain)
      if(stock==='detail')g.uv.push((u+.5)/800,1-(v+.5)/384)
      if(!j||(!wrap&&i===n))continue
      const d=offset+j*stride+i,a=d-stride,b=a+(i+1===stride?1-stride:1),e=b+stride
      if(reverse)g.ix.push(a,e,b,a,d,e)
      else g.ix.push(a,b,e,a,e,d)
    }
  }
  function flush(){
    for(const [stock,{xyz,rgb,uv,ix}] of groups){
      const g=new T.BufferGeometry()
      g.setAttribute('position',new T.Float32BufferAttribute(xyz,3))
      g.setAttribute('color',new T.Float32BufferAttribute(rgb,3))
      g.setIndex(ix)
      g.computeVertexNormals()
      if(stock==='detail'){
        g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
        b.add(g,0xffffff,'oak',null,'honours-carving.png')
      }else b.geo(g,0xffffff,stock)
    }
    groups.clear()
  }

  // Rounded rectangular abacus. Turn the rail around each corner;
  // the stepped blocks above the Ionic curls have a rolled top edge.
  function capital(x,v){
    const sections=[
      [1.204,.060,.208,.54],[1.211,.070,.219,1.10],[1.217,.071,.219,1.26],
      [1.222,.069,.216,.75],[1.228,.075,.222,1.22],[1.232,.076,.223,1.38],
      [1.235,.075,.222,.84],[1.238,.072,.219,.64],[1.244,.072,.219,1.02],
      [1.251,.066,.213,.68],[1.315,.059,.206,1.22],[1.321,.061,.207,.75],
      [1.324,.068,.214,1.34],[1.328,.070,.215,1.45],[1.333,.070,.215,.93],
      [1.336,.078,.223,1.19],[1.341,.08,.225,1.27],[1.348,.08,.225,.67],
      [1.358,.104,.25,.57],[1.364,.108,.254,1.21],[1.372,.112,.257,1.32],
      [1.375,.11,.256,.75],[1.378,.115,.261,1.05],[1.386,.116,.264,.94],
      [1.392,.113,.26,.67],[1.395,.112,.26,.96],[1.408,.126,.274,1.18],
      [1.431,.138,.284,1.38],[1.449,.142,.287,1.33],[1.457,.142,.287,1.02],
      [1.461,.14,.285,.73],[1.464,.143,.288,.91],[1.468,.143,.288,1.31],
      [1.471,.139,.284,1.34],[1.472,.135,.281,1.27]
    ]
    block(x,v,sections)
  }
  function block(x,v,sections,col=heart,back=.026){
    // The rear of each moulding returns to the board. Round only the
    // exposed corners, and close the top and underside with planar caps.
    const ring=[[-1,0,.008],[-1,0,.003],[-1,.0008,.0008],[-1,.003,0],[-1,.008,0],
      [1,.008,0],[1,.003,0],[1,.0008,.0008],[1,0,.003],[1,0,.008],[1,0,null],[-1,0,null]]
    function edge(j,i){
      const [h,w,d,g]=sections[j],[side,dx,dz]=ring[i]
      return [x+side*(w-dx),v+h,dz===null?back:d-dz,g]
    }
    grid(ring.length,sections.length-1,(_,t,i,j)=>edge(j,i),col,false,true,'oak')
    for(const j of [0,sections.length-1]){
      // The last two pairs lie in the same front plane. Stop on the
      // outer pair so the cap contains no zero-area triangles.
      grid(1,4,(_,t,i,k)=>edge(j,i?10-k:(k===0?11:k-1)),col,j>0,false,'oak')
    }
  }
  function shaft(x,y,z,profile,n=28,flutes=0){
    grid(n,profile.length-1,(u,_,i,j)=>{
      const [h,r,g=1]=profile[j],a=tau*u
      const k=flutes ? .5+.5*cos(flutes*a) : 0,rad=r-.00165*k
      return [x+rad*sin(a),y+h,z+rad*cos(a),g*(1-.23*k)]
    },heart,false,true)
  }

  // A varying cross-section swept along a planar spline. The relief
  // rises out of the cabinet, with a narrow keel and two cupped flanks.
  function sweep(path,col,fluted=false,steps=3,project=null){
    const n=(path.length-1)*steps
    const spine=Array.from({length:n+1},(_,i)=>through(path,i/n))
    const rows=spine.map(([x,y,z,w,h],i)=>{
      const a=spine[Math.max(0,i-1)],d=spine[Math.min(n,i+1)]
      const dx=d[0]-a[0],dy=d[1]-a[1],s=1/Math.hypot(dx,dy)
      return [x,y,z,w,h,-dy*s,dx*s]
    })
    // The outer rows roll back into the stock. Keep the radius of
    // curled tips independent of the width at the root of each leaf.
    const cuts=fluted?[-1.12,-1,-.74,-.43,-.23,0,.23,.43,.74,1,1.12]:
      [-1.10,-1,-.64,0,.64,1,1.10]
    grid(n,cuts.length-1,(_,v,i,j)=>{
      const [x,y,z,w,h,nx,ny]=rows[i],s=cuts[j],r=abs(s)
      const across=w*(r>1?s*.78:s)
      const bulge=r>1?-.68:fluted?[1,.78,.46,.61,.04][Math.round(r*4)]:sqrt(Math.max(0,1-s*s))
      const gain=(r>1?.42:r===1?.61:fluted&&r===.43?.65:1+.15*bulge)
      const px=x+nx*across,py=y+ny*across,pz=z+h*bulge
      return project?project(px,py,pz,gain):[px,py,pz,gain]
    },col)
  }
  function scroll(x,y,z,r,side,angle,col,scale=1){
    const path=[]
    for(let i=0;i<=13;i++){
      const t=i/13,a=angle+t*2.43*PI,f=r*(1-.94*t),w=r*(.23-.088*t)*scale
      path.push([x+side*cos(a)*f,y+sin(a)*f,z+.005*t,w,w*.92])
    }
    sweep(path,col,false,2)
  }

  // The lintel consoles and the shelf brackets both carry a carved leaf.
  // The lintel's scroll runs downwards. On the shelf it curls up. Stations
  // follow the visible inner and shallow end returns at scans 33 and 35.
  function consoleLeaf(x,base,style){
    const door=style==='lintel', inner=style==='deep'
    const width=door?.074:.055
    const y0=door?.025:.065, y1=door?.201:.249
    const depths=door?[.128,.137,.161,.192,.206,.211,.228]:
      inner?[.095,.125,.138,.148,.159,.188,.201]:[.078,.103,.116,.121,.122,.113,.104]
    const face=t=>{
      const k=Math.max(0,Math.min(6,t*6)), i=Math.min(5,Math.floor(k))
      return mix(depths[i],depths[i+1],k-i)
    }
    const y=t=>base+mix(y0,y1,t)
    // Side cheeks have a softly rolled arris. Recess the carved ground
    // between them, carrying the undercut around to the side of the return.
    const cuts=[[-1,-.08],[-1,-.005],[-.98,-.001],[-.91,.002],[-.81,.002],
      [-.75,-.004],[-.65,-.006],[0,-.004],[.65,-.006],[.75,-.004],[.81,.002],
      [.91,.002],[.98,-.001],[1,-.005],[1,-.08],[1,null],[-1,null]]
    grid(cuts.length,12,(_,t,i)=>{
      const [u,offset]=cuts[i], depth=face(t)
      const z=offset===null?.022:offset===-.08?mix(.022,depth,.65):depth+offset
      const light=offset===.002?1.08:abs(u)<.77?.44:.78
      return [x+width*u,y(t),z,light]
    },walnut,false,true)
    // One keel, with overlapping lobes on either bank. Sink the foot
    // of every leaf into the curved ground, turn the tips back into it.
    function vein(path,col,ribbed=false){
      sweep(path.map(([u,s,w,h,seat=0])=>{
        const t=inner?s:1-s
        return [x+u*width,y(t),face(t)+seat,w*width,h]
      }),col,ribbed,2)
    }
    for(const f of [-1,1]){
      const count=inner?5:4
      for(let i=0;i<count;i++){
        const a=.004+i*(inner?.148:.173),l=(inner?.281:.306)-i*.016
        const tip=.71-.042*cos(i*1.51+f*.4)
        vein([[.01*f,a,.046,.003,-.006],[.115*f,a+l*.33,.136,.009],
          [.32*f,a+l*.72,.213,.011,-.001],[.53*f,a+l*.98,.155,.013,0],
          [tip*f,a+l,.084,.009],[.716*f,a+l*.87,.014,.002,-.006]],i%2?walnut:0x744527,true)
      }
      vein([[.028*f,.015,.025,.003,-.004],[.048*f,.264,.061,.008,.002],
        [.077*f,.61,.06,.009,.002],[.176*f,.815,.095,.01,.004],
        [.37*f,.921,.124,.013],[.55*f,.987,.038,.005,-.004]],relief)
    }
    vein([[0,0,.042,.004,-.004],[0,.205,.07,.008,.004],[0,.534,.09,.009,.006],
      [0,.788,.116,.009,.005],[0,.882,.22,.017,.004],
      [0,.925,.247,.019,.003],[0,.965,.196,.013,-.001],[0,1,.09,.003,-.005]],high)
    // Horizontal turned roll, with a pair of round knops and central bead.
    const roller=[[0,.78,.82],[.055,.92,1.32],[.123,.86,1.03],[.151,.71,.56],
      [.188,.85,.84],[.30,.99,1.1],[.417,1,1.36],[.51,.89,1.2],
      [.633,.72,.84],[.693,.71,.73],[.75,.87,1.22],[.82,.91,1.24],
      [.954,.91,.93],[.99,.84,.86],[1,.71,.74],[1,.016,.54]]
    const profile=roller.slice(1).reverse().map(([p,r,g])=>[-p,r,g]).concat(roller)
    const radius=door?.018:.021
    grid(16,profile.length-1,(u,_,i,j)=>{
      const [t,r,g]=profile[j],a=tau*u
      return [x+t*width*1.055,y(door?0:1)+sin(a)*r*radius,
        face(door?0:1)+cos(a)*r*radius,g]
    },relief,true,true,'oak')
    if(door){
      block(x,base,[[0,.069,.129,.8],[.005,.076,.141,1.2],[.009,.075,.142,1.27],
        [.014,.072,.134,.81],[.024,.069,.133,.54]])
      block(x,base,[[.192,.074,.229,.69],[.199,.077,.235,1.11],[.203,.078,.235,1.31],
        [.206,.076,.231,.71],[.209,.078,.233,.86],[.216,.082,.243,1.26],
        [.223,.085,.247,1.18],[.228,.085,.248,.73],[.233,.089,.256,1.01],
        [.245,.096,.262,1.23],[.255,.097,.266,1.12],[.261,.096,.264,.78]])
      return
    }
    // The stepped foot sits in front of the dado. Four turned drops
    // are visible underneath it in the frontal and underside surveys.
    const d=inner?.088:.072
    block(x,base,[[.014,.042,d-.018,.55],[.018,.046,d-.012,1.03],[.021,.046,d-.009,1.22],
      [.023,.044,d-.012,.61],[.027,.048,d-.009,.74],[.033,.05,d-.004,1.27],
      [.037,.051,d-.003,.81],[.043,.051,d-.002,.99],[.051,.055,d+.004,1.22],
      [.053,.056,d+.004,.66],[.055,.058,d+.007,1.18],[.058,.059,d+.008,1.28],
      [.06,.058,d+.006,.79],[.064,.06,d+.012,1.3],[.067,.06,d+.012,.81]])
    for(let i=-1.5;i<=1.5;i++)
      shaft(x+i*.021,base,d-.027,[[0,.001,.5],[.001,.007,.71],[.004,.009,.82],
        [.013,.01,.84],[.017,.009,.61]],12)
    const head=inner?.204:.107
    block(x,base,[[.246,.055,head,.46],[.268,.056,head+.004,.64],
      [.272,.057,head+.007,1.02],[.277,.061,head+.012,1.21],
      [.28,.062,head+.012,.81],[.283,.061,head+.011,.69],
      [.288,.067,head+.017,1.38],[.293,.069,head+.019,1.05],
      [.297,.069,head+.019,.85],[.302,.076,head+.026,1.19],[.31,.08,head+.03,.56]])
  }

  // The bead returns around each shelf end. Use nested volumes with a
  // small setback on the central underside so their caps never coincide.
  function sill(x,v,w,pitch){
    function ledge(r,d,centre){
      const section=[[-.157,-.034,-.046,.43],[-.151,-.028,-.039,.83],
        [-.147,-.027,-.037,1.09],[-.144,-.027,-.036,.59],
        [-.138,-.026,-.034,.77],[-.134,-.023,-.031,1.22],
        [-.131,-.022,-.03,.92],[-.126,-.023,-.033,.61],
        [-.122,-.021,-.029,.92],[-.118,-.018,-.026,1.19],
        [-.114,-.017,-.026,.67],[-.111,-.016,-.024,.86],
        [-.108,-.014,-.022,1.15],[-.104,-.013,-.022,.73],
        [-.100,-.014,-.025,.62],[-.093,-.013,-.024,1.04],
        [-.082,-.01,-.021,1.18],[-.068,-.004,-.01,1.34],
        [-.057,-.002,-.005,1.41],[-.047,-.002,-.004,1.49],
        [-.039,-.003,-.005,1.12],[-.034,-.004,-.008,.86],
        [-.031,-.002,-.003,.95],[-.027,0,0,1.32],[-.019,0,0,1.39],
        [-.015,-.002,-.002,1.31]]
      block(x,v-(centre?.003:0),section.map(([h,a,b,g])=>[h,r+a,d+b,g]),heart,centre?.075:.009)
    }
    ledge(w/2+.016,.174,false)
    ledge(pitch*.5+.127,.292,true)
  }

  function cornice(x,y,w){
    block(x,y,[[0,w-.015,.082,.83],[.012,w-.013,.089,1.22],[.019,w-.013,.089,1.1],
      [.022,w-.015,.086,.64],[.076,w,.094,.93],[.086,w+.005,.103,.76],
      [.096,w+.006,.109,1.22],[.10,w+.007,.11,1.38],[.103,w+.006,.11,.7],
      [.109,w+.008,.128,.8],[.114,w+.01,.135,1.34],[.119,w+.01,.135,.97],
      [.123,w+.008,.132,.65],[.136,w+.009,.134,.87],[.151,w+.012,.145,1.21],
      [.162,w+.014,.153,1.34],[.175,w+.015,.155,1.38],[.186,w+.015,.154,.9],
      [.189,w+.016,.157,1.07],[.193,w+.017,.159,1.35],[.2,w+.017,.159,1.24],
      [.204,w+.014,.155,.83],[.208,w+.009,.142,.83],[.215,w,.091,.57],
      [.251,w,.091,1.04],[.26,w+.008,.131,1.1],[.264,w+.012,.137,1.42],
      [.271,w+.012,.137,1.26],[.273,w+.011,.136,.89]])
  }

  // Round boss with a raised border. The closing face is sunk into its seat.
  function boss(x,y,z,r,depth,col){
    const profile=[[.008,1,1.26],[.25,.977,1.25],[.53,.885,1.21],[.72,.74,1.17],
      [.87,.55,1.09],[.94,.4,.89],[.96,.23,.64],[1,.19,.98],[1.06,.15,1.1],[1.09,-.2,.57]]
    grid(r<.02?16:24,profile.length-1,(u,_,i,j)=>{
      const [k,h,g]=profile[j]
      return [x+r*k*sin(u*tau),y+r*k*cos(u*tau),z+depth*h,g]
    },col,false,true)
  }

  // Matched pairs of C scrolls around a polished centre, with two short
  // sprays underneath. The upper tips face inward just above the boss.
  function ornament(x,y,z){
    boss(x,y,z,.064,.014,walnut)
    boss(x,y,z+.011,.038,.034,high)
    for(const f of [-1,1]){
      function cut(path,col,rib=false){
        sweep(path.map(([u,v,w,r,d])=>[x+f*u*.001,y+v*.001,z+d*.001,w*.001,r*.001]),col,rib)
      }
      cut([[4,-57,5,4,3],[42,-44,13,10,8],[60,-17,16,14,11],
        [61,18,16,15,10],[46,46,16,14,10],[22,58,14,11,9],[6,56,5,6,8]],relief,true)
      cut([[2,-58,4,5,13],[37,-47,7,8,15],[68,-17,6,8,15],
        [78,23,9,10,6],[93,31,9,9,1],[98,28,2,3,-4]],high)
      scroll(x+f*.015,y+.052,z+.016,.014,f,-1.6,high)
      cut([[4,-49,3,4,4],[41,-57,14,11,8],[68,-45,12,9,3],[94,-48,2,3,-6]],relief,true)
      cut([[3,-46,3,3,4],[30,-63,11,9,8],[55,-64,10,9,5],[80,-71,2,2,-7]],walnut,true)
      scroll(x+f*.017,y-.058,z+.019,.016,f,1.4,high)
    }
    sweep([[x,y-.055,z+.015,.004,.008],[x,y-.071,z+.019,.013,.013],
      [x,y-.085,z+.004,.003,.003]],relief,true)
  }

  function pilaster(x,v){
    block(x,v,[[1.022,.049,.116,.73],[1.027,.053,.126,1.22],[1.031,.054,.127,1.36],
      [1.037,.051,.122,.74],[1.043,.049,.119,.62],[1.067,.05,.122,.67],
      [1.103,.064,.141,.75],[1.14,.071,.147,.68],[1.152,.071,.148,.58],
      [1.158,.075,.152,1.16],[1.163,.076,.152,1.31],[1.169,.069,.143,.72],
      [1.174,.065,.138,.83],[1.207,.057,.13,1.25],[1.214,.062,.136,.78],
      [1.22,.072,.146,1.29],[1.225,.073,.148,1.36],[1.228,.071,.146,.85],
      [1.237,.079,.157,1.21],[1.253,.081,.16,1.02],[1.266,.083,.161,.77]])
    for(const f of [-1,1]){
      const cut=(path,col,rib=false)=>sweep(path.map(([u,h,d,w,r])=>
        [x+f*u*.001,v+1+h*.001,d*.001,w*.001,r*.001]),col,rib)
      cut([[2,40,120,3,3],[23,62,133,10,9],[26,86,143,12,11],
        [11,110,151,15,14],[20,128,154,16,13],[46,133,152,13,12],[66,119,146,6,6]],relief,true)
      scroll(x+f*.048,v+1.103,.162,.028,f,1.68,high)
      cut([[2,147,150,3,3],[19,139,153,7,7],[42,143,153,8,8],
        [64,152,149,9,9],[77,146,138,2,2]],high)
      cut([[5,42,118,2,2],[6,66,135,9,10],[18,74,143,9,9],
        [36,65,130,8,8],[41,57,118,2,2]],high,true)
    }
    boss(x,v+1.081,.139,.011,.014,high)
  }

  // Cut the helix into the drum. Each ring turns with the gouge so the
  // narrow floors of the flutes connect from one station to the next.
  // Easing both depth and rotation gives the stops their rounded ends.
  function drum(x,v,z){
    const stations=[0,.018,.046,.076,.112,.2,.305,.405,.5,.593,.681,.781,.88,.924,.956,.982,1]
    const flutes=16
    grid(flutes*6,stations.length-1,(u,_,i,j)=>{
      const t=stations[j], end=Math.min(1,t*10,(1-t)*10)
      const cut=pow(.5+.5*cos(flutes*tau*u),2.4)*sqrt(end*(2-end))
      const a=tau*u+.985*t*t*(3-2*t)
      const r=.044+.011*pow(sin(t*PI),1.43)+.003*t-.00485*cut
      const shade=(.81+.21*sin(t*PI))*(1-.66*cut)
      return [x+r*sin(a),v+.252+.138*t,z+r*cos(a),shade]
    },heart,false,true)
  }

  // The recessed band seen just beneath the pear at station 33. Draw
  // the foliage on an unrolled cylinder, then wind it around the drum.
  function collar(x,v,z){
    const y=v+.56
    const rows=[[-.059,.044,.61],[-.051,.054,.82],[-.046,.057,.94],
      [-.039,.058,.76],[-.031,.056,.64],[-.022,.053,.78],
      [.004,.052,.56],[.034,.053,.69],[.044,.053,.64],[.051,.048,.46]]
    grid(32,rows.length-1,(u,_,i,j)=>{
      const [h,r,g]=rows[j],a=tau*u
      return [x+r*sin(a),y+h,z+r*cos(a),g]
    },walnut,false,true)
    function wrap(s,t,r,g){
      const a=s/.054
      return [x+r*sin(a),y+t,z+r*cos(a),g]
    }
    for(const sign of [-1,1]){
      function cut(path,col,rib=false){
        sweep(path.map(([u,h,d,w,r])=>[sign*u*.001,h*.001,d*.001,w*.001,r*.001]),col,rib,3,wrap)
      }
      cut([[0,18,51,2,3],[14,15,54,5,5],[22,4,54,5,6],
        [20,-9,54,6,6],[11,-16,54,5,6],[0,-18,51,2,4]],relief)
      cut([[1,12,51,2,3],[5,23,54,7,6],[17,28,55,9,8],
        [30,25,53,7,6],[44,33,51,9,7],[58,30,49,2,3]],walnut,true)
      cut([[20,3,51,3,4],[34,10,53,7,7],[48,5,55,8,8],
        [63,-7,54,9,6],[79,1,51,3,3]],relief,true)
      cut([[0,-24,51,2,3],[15,-29,55,9,8],[29,-24,56,10,8],
        [33,-13,55,6,7],[44,-13,51,2,3]],walnut,true)
      cut([[19,-33,54,2,2],[41,-36,57,7,6],[52,-28,57,8,8],
        [70,-26,55,6,7],[87,-36,51,2,3]],walnut,true)
    }
    boss(x,y,z+.052,.015,.005,walnut)
    boss(x,y,z+.056,.010,.008,honey)
    boss(x,y-.026,z+.054,.008,.007,relief)
  }

  // Retain the turned bulb, fillets and collars as continuous profiles.
  function column(x,v){
    capital(x,v)
    const z=.148
    block(x,v,[[-.018,.073,.22,.93],[.009,.073,.22,1.29],[.016,.07,.217,1.14],
      [.023,.063,.211,.82],[.03,.059,.207,.92],[.034,.059,.207,1.04]],heart,.078)
    shaft(x,v,z,[
      [.03,.057,.85],[.042,.057,1.08],[.049,.054,1.16],[.053,.05,.87],
      [.061,.056,1.05],[.072,.06,1.21],[.085,.061,1.37],[.1,.056,1.34],
      [.111,.042,1.13],[.115,.043,.58],[.119,.051,1.11],[.124,.052,1.25],
      [.127,.05,.68],[.131,.055,.93],[.135,.058,1.15],[.14,.058,1.22],
      [.144,.053,.69],[.148,.054,.72],[.152,.059,1.28],[.156,.059,1.34],
      [.161,.051,.93],[.17,.036,1.18],[.18,.03,1.21],[.199,.027,1.34],
      [.207,.033,1.02],[.212,.047,.78],[.219,.053,1.21],[.223,.054,1.22],
      [.227,.049,.72],[.23,.042,.56],[.236,.041,.71],[.24,.047,.97],
      [.243,.052,1.22],[.247,.053,1.29],[.251,.049,.84],[.252,.044,.57],[.255,.042,.57]
    ],36)
    drum(x,v,z)
    shaft(x,v,z,[
      [.387,.045,.56],[.39,.047,.57],[.394,.052,.9],[.398,.055,1.35],[.402,.055,1.21],
      [.406,.05,.68],[.411,.052,.91],[.417,.057,1.36],[.424,.054,1.2],
      [.431,.044,1.08],[.439,.03,1.11],[.45,.024,1.26],[.466,.025,1.22],
      [.476,.031,.98],[.483,.049,.75],[.487,.054,1.13],[.493,.055,1.36],
      [.498,.051,.81],[.502,.047,.66],[.507,.055,1.05],[.511,.055,.94],
      [.515,.051,.69]
    ],36)
    collar(x,v,z)
    shaft(x,v,z,[
      [.601,.048,.57],[.609,.056,.68],[.614,.058,1.16],[.618,.058,1.27],
      [.622,.054,.77],[.625,.056,.91],[.629,.058,1.39],[.633,.057,1.21],
      [.637,.052,.94],[.644,.052,.93],[.658,.061,1.1],[.678,.069,1.24],
      [.71,.071,1.33],[.749,.067,1.4],[.79,.059,1.46],[.852,.047,1.53],
      [.928,.036,1.6],[1.026,.028,1.62],[1.066,.029,1.36],
      [1.071,.036,.7],[1.079,.039,1.11],[1.088,.036,.65],[1.145,.035,.74],
      [1.155,.04,.94],[1.168,.049,.62],[1.187,.062,.82],[1.207,.068,.77],
      [1.215,.068,.65],[1.224,.061,.58]
    ],36)
    shaft(x,v,z,[[1.084,.038,.66],[1.092,.04,1.12],[1.137,.041,1.24],[1.146,.039,.72]],48,12)
    for(const f of [-1,1]){
      scroll(x+f*.043,v+1.187,z+.061,.035,f,1.89,relief)
      sweep([[x+f*.015,v+1.167,z+.052,.003,.003],
        [x+f*.015,v+1.202,z+.059,.011,.012],[x+f*.043,v+1.219,z+.059,.006,.006],
        [x+f*.069,v+1.204,z+.06,.003,.005]],high)
    }
    for(let i=-2;i<=2;i++){
      const u=sin(i*.47),c=cos(i*.47)
      sweep([[x+.036*u,v+1.146,z+c*.036,.003,.002],
        [x+.046*u,v+1.17,z+c*.046,.009,.01],[x+.052*u,v+1.188,z+c*.051,.002,.003]],relief,true)
    }
  }

  // Both halves curl towards the crown. Stations here and on the
  // ornament below use the 1050 by 566 survey detail at (1420,690).
  function crest(cx,v){
    const top=Math.min(v+1.768,3.992)
    const px=u=>cx+(u-525)*.00133,py=y=>v+1.119+(500-y)*.0015
    const hoodY=y=>top-(y-32)*.00160
    const hood=[[0,53,74],[20,44,63],[41,40,58],[82,40,61],[124,50,78],
      [168,65,109],[219,88,139],[267,118,160],[305,149,176],[337,166,184],[355,168,184]]
    // A mitred fascia, curved from back to nose. Each cove returns a
    // little less far into the room, exposing a rib underneath.
    const profile=[
      [0,.025,.65],[0,.16,.88],[0,.187,1.15],[.004,.189,1.31],
      [.009,.19,.79],[.012,.186,.55],[.017,.183,.74],[.018,.172,.67],
      [.022,.165,.96],[.026,.162,1.12],[.031,.157,.84],[.032,.152,.46],
      [.033,.135,.59],[.039,.129,.9],[.042,.123,.96],[.043,.117,.58],
      [.044,.104,.49],[.05,.099,.96],[.055,.092,1.04],[.056,.079,.46],
      [.062,.075,.68],[.066,.065,.95],[.067,.052,.53],[.069,.018,.36]
    ]
    const section=Array.from({length:39},(_,i)=>through(hood,i/38))
    for(const f of [-1,1]){
      const at=(x,y,z)=>[cx+f*x*.00133,hoodY(y),z]
      grid(38,profile.length-1,(_,t,i,j)=>{
        const [x,hi,lo]=section[i],[drop,z,g]=profile[j]
        return [cx+f*x*.00133,hoodY(lo)-drop,z,g]
      },heart,f>0,false,'oak')
      // Keep the historical incised pattern on the curved front only.
      grid(38,5,(_,t,i,j)=>{
        const [x,hi,lo]=section[i],y=mix(hi,lo,t)
        return [...at(x,y,.187+.003*sin(PI*t)),j===0||j===5?1.12:1.70,
                400+f*x,y-21]
      },high,f>0,false,'detail')
      grid(38,2,(_,t,i,j)=>{
        const [x,hi]=section[i]
        return [...at(x,hi-j*.62,[.187,.181,.019][j]),1]
      },heart,f>0,false,'oak')
      for(const [k,col] of [[1,honey],[2,relief]]){
        const path=hood.map(([x,hi,lo])=>[...at(x,k===1?hi:lo,.19),.004,.0042])
        sweep(path,col,false,4)
      }
      // Backboard and throat follow the outline of the return, closing
      // the gap between the two scrolls and the centre of the frieze.
      grid(38,1,(_,t,i)=>{
        const [x,hi]=section[i]
        return [cx+f*x*.00133,mix(v+1.20,hoodY(hi)-.005,t),.050,.81+t*.11]
      },dark,f<0)
      scroll(cx+f*.046,hoodY(78),.193,.042,-f,.23,honey,1.15)
      scroll(cx+f*.485,hoodY(165),.189,.038,f,-1.91,relief)
      sweep([[cx,top-.076,.183,.003,.006],[cx+f*.011,top-.05,.192,.012,.008],
        [cx+f*.009,top-.018,.190,.014,.012],[cx,top+.002,.181,.002,.004]],relief,true)
    }
    // Oval raised field, with the actual tree and bowl carried over a
    // shallow dome. The separate arrises follow the oval, not its chords.
    const ry=py(323)
    const oval=(w,h,z,profile,n,col)=>{
      grid(n,profile.length-1,(s,_,i,j)=>{
        const [off,d,g]=profile[j]
        return [cx+(w+off)*cos(tau*s),ry+(h+off)*sin(tau*s),z+d,g]
      },col,true,true)
    }
    oval(.099,.114,.065,[
      [-.006,.009,.57],[-.002,.018,.75],[.002,.021,1.28],[.005,.021,1.34],
      [.009,.017,.94],[.011,.013,.62],[.015,.012,.68],[.017,.016,1.14],
      [.022,.018,1.24],[.027,.018,1.02],[.044,.014,1.1],[.058,.008,.87],
      [.068,-.002,.55],[.072,-.015,.43]
    ],64,relief)
    // Raised islands on the canopy and the bowl lip, traced in the
    // emblem's own pixels. Depth of the fine chiselling is inferred.
    const foliage=[
      [-8,-54,11,8],[5,-49,12,7],[-22,-45,10,6],[20,-42,10,8],
      [-32,-37,9,6],[-6,-37,14,7],[9,-33,11,6],[32,-34,13,6],
      [-43,-26,8,7],[-23,-28,11,7],[-7,-22,11,6],[18,-23,13,7],
      [41,-27,8,8],[-39,-13,11,7],[-18,-13,12,6],[4,-12,11,6],
      [24,-13,12,5],[41,-13,12,6],[-6,-5,8,6]
    ]
    function chisel(x,y){
      let crown=0
      if(y<5)for(const [u,v,w,h] of foliage){
        const r=((x-u)/w)**2+((y-v)/h)**2
        if(r<1.6)crown=Math.max(crown,1-r/1.6)
      }
      const trunk=(x+.6-.17*y)/5.4
      const stem=Math.max(0,1-trunk*trunk-((y-5)/19)**4)
      const bowl=Math.max(0,1-((x-2)/39)**2-((y-25)/9)**2)
      const rim=Math.max(0,1-((y-22+.005*x*x)/4)**2-(x/45)**8)
      const root=Math.max(0,1-(x/6)**2-((y-39)/14)**2)
      return .0062*crown+.0042*stem+.0041*bowl+.0038*rim+.0038*root
    }
    // Map a square grid onto the ellipse to avoid a polar singularity.
    grid(44,44,(s,t)=>{
      const a=2*s-1,b=2*t-1,x=a*sqrt(1-.5*b*b),y=b*sqrt(1-.5*a*a)
      const dome=(1-x*x-y*y)
      return [cx+.099*x,ry+.114*y,.078+.017*dome+chisel(71*x,-72*y),1.97+.64*dome,399+71*x,280-72*y]
    },relief,false,false,'detail')

    for(const f of [-1,1]){
      const cut=(points,col=relief,groove=true,steps=3)=>{
        sweep(points.map(([x,y,z,w,h])=>[px(525+f*x),py(y),z*.001,w*.001,h*.001]),col,groove,steps)
      }
      const curl=(x,y,z,r,a,col=relief,k=1)=>scroll(px(525+f*x),py(y),z*.001,r*.001,f,a,col,k)
      // The two C-scrolls, their returns and the little split buds
      // on either side of the emblem.
      cut([[32,197,77,4,5],[57,202,76,10,9],[103,223,74,15,12],
        [131,264,74,13,13],[139,323,70,13,13],[126,381,68,13,11],
        [97,415,73,12,11],[57,422,78,10,10],[34,409,78,4,6]],high,false,4)
      cut([[53,192,74,2,3],[109,212,71,8,8],[145,269,67,9,7],
        [150,333,66,7,7],[123,394,65,6,7],[85,425,73,3,4]],walnut,false)
      for(const [y,sgn] of [[282,-1],[378,1]]){
        cut([[103,330,78,7,7],[113,330+sgn*29,81,10,10],[111,y,79,7,8],
          [101,y+sgn*14,80,4,5]],relief,false)
        curl(100,y,83,19,sgn*.55,high,1.02)
      }
      cut([[4,202,69,7,5],[31,190,68,11,9],[49,171,61,9,9],[53,156,57,1,2]],relief)
      cut([[6,199,67,3,5],[33,204,67,15,11],[83,225,66,23,16],
        [119,256,62,16,10],[128,292,62,3,3]],relief,false)
      curl(39,209,81,18,1.33,relief)
      curl(47,408,81,18,-1.4,high)
      for(const i of [-1,0,1])cut([[102,351,81,2,2],[105+i*10,330,87,7,8],
        [105+i*14,316+8*abs(i),84,6,6],[105+i*9,309+9*abs(i),83,2,3]],high,true,2)
      // Acanthus stems and recurved blades. Each rib is swept along
      // the direction of growth. Curl the ends back over the stem.
      cut([[13,393,75,3,3],[48,432,72,10,8],[102,430,64,15,9],
        [147,401,64,20,13],[168,351,60,19,11],[169,277,59,22,14],
        [146,213,57,13,10],[122,168,54,2,2]],relief)
      const blades=[
        [[112,236,57,6,5],[92,207,69,16,14],[78,178,63,12,9],[75,153,54,1,2]],
        [[139,248,55,7,6],[124,203,68,18,14],[106,180,63,13,10],[109,161,52,1,2]],
        [[150,286,67,11,7],[143,224,75,16,12],[128,197,72,12,9],[120,169,57,1,1]],
        [[156,332,62,7,7],[164,260,72,17,11],[167,222,69,12,10],[155,193,54,1,1]],
        [[142,378,64,11,7],[171,312,71,20,13],[184,249,70,14,14],[187,222,51,1,1]],
        [[109,417,64,9,9],[151,371,66,18,12],[205,272,67,19,14],[235,262,61,11,9],[253,268,55,2,2]],
        [[100,419,62,7,7],[154,372,69,14,11],[209,305,72,21,15],[239,301,64,14,13],[248,316,62,6,7],[240,323,63,1,2]],
        [[85,429,62,6,5],[149,397,66,12,9],[216,339,71,20,14],[238,337,79,13,14],[252,360,65,8,8],[264,353,59,2,3]],
        [[60,430,72,5,5],[132,413,74,13,12],[213,372,73,18,14],[238,394,66,11,11],[260,406,60,7,9],[269,390,57,1,2]],
        [[37,426,75,6,6],[103,432,75,13,11],[194,404,72,18,12],[218,411,66,10,9],[241,425,58,2,2]],
        [[27,420,79,5,5],[85,439,78,16,12],[181,431,81,20,16],[201,446,80,14,14],[200,463,71,9,8],[184,467,67,2,3]],
        [[24,418,80,5,5],[65,448,85,16,14],[117,459,83,15,14],[163,463,79,12,9],[175,451,76,3,3]],
        [[19,403,83,4,4],[41,447,88,17,15],[92,477,85,14,13],[112,482,82,11,10],[123,469,78,2,3]],
        [[8,402,86,3,3],[23,446,91,12,12],[51,481,88,14,14],[72,494,87,11,9],[81,478,80,2,2]],
        [[4,410,83,4,6],[16,463,92,16,13],[23,493,94,13,13],[11,503,83,4,5]]
      ]
      for(const [i,blade] of blades.entries())cut(blade,i%3===0?high:relief)
      cut([[3,399,86,2,3],[21,386,88,9,9],[29,401,90,9,10],[31,419,83,3,4]],high)
      cut([[2,195,73,8,5],[13,171,78,11,8],[20,156,69,7,7],[11,147,57,2,1]],relief)
    }
    // Collar at the mouth of the palmette and the finial below the scrolls.
    shaft(cx,py(222),.071,[[0,.028,.58],[.009,.039,.76],[.018,.042,1.05],
      [.034,.042,1.24],[.046,.034,1.15],[.05,.023,.79],[.094,.005,.8]],24)
    sweep([[cx,py(395),.088,.004,.004],[cx,py(444),.100,.015,.012],
      [cx,py(483),.104,.016,.012],[cx,py(496),.086,.005,.005]],high,true,4)
  }
  return {column,crest,consoleLeaf,pilaster,ornament,cornice,sill,flush}
}
