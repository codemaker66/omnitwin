// Glassford Street, in the Hall's unseparated survey frame (metres).
// Studio's front_podium_band and front_ground_core determine the projection.
// The rail follows frontFittings.js, the column axes and profiles use ionic.js.
// The hall and balcony share a level. The raised exterior band supports
// the columns and rail along the edge, not the visitor's feet.
const coping=1.036
const centre=-.025,axis=-6.836,limestone=0xc4ae90,cream=0xd6c1a4
const columns=[-3.088,-2.173,2.123,3.038]

async function order(T){
  if(typeof location==='undefined')return null
  try{
    const {loadOrder}=await import('../ionic.js')
    // Keep the full turned profiles at the ends of the handrail. For the
    // outer pair behind them use Studio's lighter model.
    const [near,far]=await loadOrder()
    for(const g of [near,far]){
      const {shellLight:s}=g.attributes
      const rgb=new Float32Array(3*s.count)
      for(let i=0;i<s.count;i++)rgb.fill(.57+.27*s.getX(i)+.16*s.getY(i),3*i,3*i+3)
      g.setAttribute('color',new T.BufferAttribute(rgb,3))
    }
    return {near,far}
  }catch(error){
    console.warn('Using simplified portico profiles',error)
    return null
  }
}

function turnedColumn(T,b,x){
  // Offline profile from the plinth, lower torus, shaft and abacus heights.
  const profile=[[.34,1.14],[.396,1.186],[.396,1.21],[.31,1.275],[.342,1.33],
    [.303,1.41],[.303,2.56],[.265,5.72],[.292,5.74],[.292,5.78],[.27,5.8],
    [.27,5.94],[.336,6.01],[.346,6.06],[.33,6.09],[.36,6.27]]
  const g=new T.LatheGeometry(profile.map(p=>new T.Vector2(...p)),32)
  b.geo(g.translate(x,0,axis),limestone,'stone')
  b.box([x,1.09,axis],[.80,.114,.80],limestone,'stone')
  b.box([x,6.303,axis],[.80,.08,.80],cream,'stone')
  for(const side of [-1,1]){
    const u=x+side*.299
    b.rod([u,6.14,axis-.35],[u,6.14,axis+.35],.126,limestone,'stone',20)
    for(const face of [-1,1]){
      const z=axis+.35*face
      b.rod([u,6.14,z],[u,6.14,z+face*.023],.078,cream,'stone',20,.041)
    }
  }
}

// Pale, fine-grained flags. Millimetre arrises catch daylight and a
// continuous stone bed in the joints prevents a view through the floor.
function paving(T,b){
  const shades=[0xc2b9aa,0xc9c0af,0xbeb7aa,0xc5bcb0,0xc2baae]
  function flag(l,r,near,far,index){
    const nx=16,nz=12
    const g=new T.PlaneGeometry(1,1,nx,nz).rotateX(-Math.PI/2)
    const p=g.attributes.position,rgb=new Float32Array(p.count*3)
    const edge=(i,n)=>i===0?.001:i===n?-.001:0
    for(let j=0;j<=nz;j++)for(let i=0;i<=nx;i++){
      const k=j*(nx+1)+i
      const x=centre+l+(r-l)*i/nx+edge(i,nx)
      const z=far+(near-far)*j/nz+edge(j,nz)
      const rim=i===0||i===nx||j===0||j===nz
      const grain=Math.sin(x*83+z*37)*Math.cos(z*65-x*29)
      const vein=Math.sin(z*17+x*8+grain*.37)+Math.cos(x*19-z*4)
      const light=(rim?.78:1)+.025*vein+.044*grain
      p.setXYZ(k,x,rim?-.002:0,z)
      rgb.fill(light,k*3,k*3+3)
    }
    g.setAttribute('color',new T.BufferAttribute(rgb,3))
    g.computeVertexNormals()
    b.geo(g,shades[index],'stone')
  }
  // The threshold meets the last hall board at z = -5.295.
  b.box([centre,-.129,-5.759],[.89,.254,.928],0x968d80,'stone')
  flag(-.445,.445,-5.295,-5.759,3)
  flag(-.445,.445,-5.759,-6.223,0)
  b.box([centre,-.129,-6.514],[3.46,.254,.582],0x968d80,'stone')
  for(let i=0;i<5;i++)flag(-1.73+i*.692,-1.73+(i+1)*.692,-6.223,-6.805,[1,0,4,2,3][i])
}

export async function portico(T,b){
  const column=await order(T)
  b.wall(0,-1)
  const box=(x,y,z,w,h,d,c)=>b.box([centre+x,y,z],[w,h,d],c,'stone')
  // Keep the street elevation and column bases at their registered heights.
  // Only the outer edge and the end plinths rise above the paving.
  for(const k of [-1,1]){
    box(k*2.493,.391,-5.899,2.086,1.29,.648,limestone)
    box(k*2.615,.195,-6.514,1.77,.898,.582,0xb39b7f)
    box(k*2.633,.822,-6.514,1.806,.356,.582,0xbca588)
    box(k*2.633,coping-.018,-6.514,1.806,.036,.582,limestone)
  }
  box(0,.195,-6.99,7,.898,.37,0xb39b7f)
  box(0,.822,-7.0275,7.072,.356,.445,0xbca588)
  box(0,.663,-7.245,7.062,.022,.019,0x937b60)
  for(let i=-4;i<=4;i++){
    box(i*.7858,coping-.018,-7.016,.782,.036,.468,i%2?0xc8b396:0xc5af92)
  }
  paving(T,b)
  for(const x of columns){
    if(column)b.add(Math.abs(x)<2.5?column.near:column.far,limestone,'stone',new T.Matrix4().makeTranslation(x,3.6885,axis))
    else turnedColumn(T,b,x)
  }
  // The cutaway ends below the full entablature. A stepped fascia closes it.
  box(0,6.451,-6.444,7.11,.218,1.738,limestone)
  box(0,6.378,-6.466,7.151,.071,1.782,cream)
  box(0,6.578,-6.481,7.19,.052,1.812,0xab9374)
  box(0,6.642,-6.502,7.26,.076,1.854,cream)

  const gold=0xe1b16c,bronze=0x96704a
  b.rod([centre-1.86,1.376,axis],[centre+1.86,1.376,axis],.026,gold,'brass',16)
  for(const x of [centre-1.5,centre,centre+1.5]){
    for(const [y,top,r,c] of [[coping,1.073,.045,bronze],[1.067,1.376,.019,gold],[1.335,1.363,.029,bronze]]){
      b.rod([x,y,axis],[x,top,axis],r,c,'brass',16)
    }
  }
}
