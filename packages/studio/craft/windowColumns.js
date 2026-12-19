// Window joinery survey, in metres. Studio X runs opposite the capture X.
// Each row is a half spacing, then [lower radius, transition height] for
// each side. W05 and W01 have rectangular friezes above the necking.
const bays = {
  0:{axis:.7754, left:[.1551,.170], right:[.1573,.166], frieze:.154, crown:.3926},
  2:{axis:.7820, left:[.17896,.150], right:[.17204,.150]},
  4:{axis:.7697, left:[.1737,.140], right:[.1687,.132], frieze:.199, crown:.3764}
}
const paint=0xf4eada
// Central column construction section [height, radius, local contact].
// The small fillets between rolls matter most at walking height.
const foot=[
  [0,.211,.48],[.003,.216,.65],[.007,.220,.88],[.012,.223,.97],
  [.017,.224,1],[.022,.223,1],[.027,.221,1],[.032,.216,.99],
  [.035,.211,.98],[.040,.201,.78],[.042,.200,.65],[.046,.199,.69],
  [.048,.199,.77],[.050,.203,.82],[.053,.207,.95],[.057,.208,1],
  [.060,.208,1],[.064,.206,1],[.067,.202,.95],[.072,.194,.79],
  [.076,.192,.74],[.080,.192,.76],[.082,.193,.84],[.085,.196,.96],
  [.089,.196,1],[.093,.195,1],[.096,.192,.99],[.099,.187,.91],
  [.108,.178,.89],[.115,.174,.91],[.120,.17238,.94],[.15,.17204,.97]
]
const neck=[
  [0,0,1],[.014,0,.91],[.019,.003,.79],[.025,.012,.76],
  [.030,.017,.92],[.036,.018,1],[.043,.018,1],[.047,.016,.88],
  [.050,.012,.73],[.055,.012,.84],[.062,.014,.94],[.075,.024,.98],
  [.090,.037,1],[.106,.052,1],[.124,.063,.98],[.138,.069,.88],[.149,.070,.68]
]

export function windowColumn(T,b,w,ordinal,side){
  const bay=bays[ordinal],left=side<0,central=ordinal===2
  const x=w.x+side*bay.axis,z=-5.295+w.glassZ+.285
  const [lower,rise]=left?bay.left:bay.right
  const pad=.018,base=w.sill+pad
  const cap=w.head-(central?.195:.570)
  const taper=central?(left?.009671:.011407):.010
  const upper=lower-taper*(cap-base-rise)
  const roll=central?.224:lower+.048
  // A fine eased edge catches the window reflection across the thin pad.
  function slab(bottom,top,halfWidth,halfDepth,edge,colour=paint){
    const a=halfWidth-edge,c=halfDepth-edge
    const shape=new T.Shape()
    shape.moveTo(-a,-c);shape.lineTo(a,-c);shape.lineTo(a,c)
    shape.lineTo(-a,c);shape.closePath()
    const g=new T.ExtrudeGeometry(shape,{depth:top-bottom-2*edge,
      bevelSegments:2,bevelThickness:edge,bevelSize:edge,curveSegments:1})
    g.rotateX(-Math.PI/2).translate(x,bottom+edge,z)
    b.geo(g,colour,'stone')
  }
  slab(w.sill,w.sill+.004,roll+.001,.205,.0008,0xb9a78e)
  slab(w.sill+.004,base,roll+.005,.217,.0026)
  const rows=foot.map(([h,r,light])=>{
    const radius=lower+(roll-lower)*(r-.17204)/(.224-.17204)
    return [base+h*rise/.15,radius,light]
  })
  // Match the two fitted ends. Only the very gentle swell between is inferred.
  for(const t of [.035,.15,.39,.67,.93]){
    rows.push([base+rise+t*(cap-base-rise),lower+(upper-lower)*t+.0015*Math.sin(Math.PI*t),1])
  }
  for(const [h,r,light] of neck)rows.push([cap+h,upper+r,light])
  const segments=64
  const shaft=new T.LatheGeometry(rows.map(([y,r])=>new T.Vector2(r,y)),segments)
  const colours=new T.BufferAttribute(new Float32Array(shaft.attributes.position.count*3),3)
  const normals=shaft.attributes.normal
  // Average unit tangents, so a long shaft span cannot flatten the fine
  // moulding next to it. Use identical normals at the lathe seam.
  for(let j=0;j<rows.length;j++){
    const [y,r,light]=rows[j]
    let radial=0,vertical=0
    for(const dir of [-1,1]){
      const neighbour=rows[j+dir]
      if(!neighbour)continue
      const dy=(neighbour[0]-y)*dir,dr=(neighbour[1]-r)*dir,len=Math.hypot(dy,dr)
      radial+=dy/len;vertical-=dr/len
    }
    const l=Math.hypot(radial,vertical)
    for(let i=0;i<=segments;i++){
      const angle=2*Math.PI*(i%segments)/segments
      normals.setXYZ(i*rows.length+j,radial*Math.sin(angle)/l,vertical/l,radial*Math.cos(angle)/l)
      colours.setXYZ(i*rows.length+j,light,light,light)
    }
  }
  shaft.setAttribute('color',colours)
  b.geo(shaft.translate(x,0,z),paint,'stone')
  // Centre head is concealed by the dressing. The two outer stepped heads
  // retain their surveyed widths and are fitted to the Studio head levels.
  const end=cap+.149
  if(central){
    slab(end,end+.017,.226,.214,.003,0xd4c3a9)
    slab(end+.017,w.head,.235,.222,.004)
  }else{
    slab(end,end+.020,.222,.208,.003)
    slab(end+.020,w.head-.148,bay.frieze,.182,.002)
    slab(w.head-.148,w.head-.123,bay.frieze+.018,.198,.003)
    slab(w.head-.123,w.head-.091,bay.frieze+.046,.205,.004)
    slab(w.head-.091,w.head-.059,bay.crown-.056,.209,.004,0xe4d5be)
    slab(w.head-.059,w.head-.042,bay.crown-.026,.212,.003)
    slab(w.head-.042,w.head,bay.crown,.22,.004)
  }
}

