// Glassford Street, in metres. The lamp origins, aiming vectors, mounting
// geometry and projector depths all use the same frame as the front mesh.
// The survey resolves the ledges. Exact fittings and optics are estimates.
import * as T from './vendor/three.module.js'
const centre=-.025
export const lamps=[]
for (const side of [-1,1]){
  function fit(x,y,z,dx,dz,spread,reach,flux,column=false){
    const d=Math.hypot(dx,1,dz)
    const aim=[side*dx/d,1/d,dz/d]
    const src=[centre+x*side,y+.133,z]
    lamps.push({src,aim,spread,reach,flux,column})
  }
  // Short return brackets over the edge of the 8 mm reveal clear the
  // torus at the foot of each shaft. The beams glance across the pair.
  fit(2.357,1.037,-7.369,-.103,.087,.225,5.31,.936,true)
  fit(2.805,1.037,-7.369, .103,.087,.225,5.31,.936,true)
  // Link sash, the two side lights of each Venetian window, end sash.
  fit(4.712,.954,-6.409,-.121,.158,.34,3.48,.52)
  fit(7.847,.962,-6.536,-.089,.188,.32,4.82,.82)
  fit(10.169,.962,-6.536,.089,.188,.32,4.82,.82)
  fit(13.221,.922,side>0?-6.528:-6.432,-.093,.142,.31,3.19,.51)
}

// Add to the existing ironwork batch. Powder-coated yoke and visor,
// recessed reflector, gaskets, rear cooling fins and two adjustable pivots.
export function mountGrazers(append){
  const graphite=[24,13,15,17],rim=[25,36,38,40],lens=[26,174,158,122],brass=[5,159,112,52]
  const unit=new T.BoxGeometry()
  const pin=new T.CylinderGeometry(1,1,1,12).rotateZ(Math.PI/2)
  const ring=new T.LatheGeometry([
    [0,-.065],[.046,-.065],[.056,-.054],[.056,-.023],
    [.061,-.016],[.061,-.006],[.058,0],[.051,0],[.047,-.009],[.047,-.014]
  ].map(([r,y])=>new T.Vector2(r,y)),24)
  const bezel=new T.TorusGeometry(.058,.0024,5,24).rotateX(Math.PI/2)
  const optic=new T.CylinderGeometry(.047,.047,.005,22)
  const fin=new T.CylinderGeometry(.057,.057,.003,22)
  const vertical=new T.Vector3(0,1,0)
  for(const {src,aim,column} of lamps){
    const [x,y,z]=src,base=y-.133
    const dir=new T.Vector3(...aim)
    const turn=new T.Quaternion().setFromUnitVectors(vertical,dir)
    const centre=new T.Vector3(...src).addScaledVector(dir,.015)
    const back=centre.clone().addScaledVector(dir,-.048)
    const foot=z+(column?.161:.033)
    const disc=(shape,h,colour)=>{
      const placed=shape.clone().applyQuaternion(turn)
      const c=centre.clone().addScaledVector(dir,h)
      append(placed,c.x,c.y,c.z,colour)
      placed.dispose()
    }
    // Folded return beneath the lamp overhangs the balcony lip.
    append(unit,x,base+.005,foot,graphite,.169,.011,column?.071:.106)
    append(unit,x,base+.017,(foot+back.z)/2,rim,.134,.013,Math.abs(foot-back.z)+.05)
    for(const s of [-1,1]){
      append(unit,x+s*.064,base+.061,back.z,graphite,.009,.091,.04)
      append(pin,x+s*.066,back.y,back.z,rim,.012,.022,.012)
      append(pin,x+s*.079,back.y,back.z,graphite,.007,.005,.007)
    }
    disc(ring,0,graphite)
    disc(bezel,-.003,rim)
    disc(optic,-.0125,lens)
    for(let i=0;i<4;i++)disc(fin,-.025-i*.008,rim)
  }
  // Brass flag sockets stand independently of the electrical fittings.
  const collar=new T.CylinderGeometry(.024,.031,.114,14,1,true).rotateX(-.32)
  const sleeve=new T.CylinderGeometry(.03,.03,.01,14).rotateX(-.32)
  for (const [x,y,z] of [[0,1.037,-7.044],[4.896,.954,-6.365],[9.008,.962,-6.494],[13.408,.922,-6.49]]){
    for(const s of x?[-1,1]:[1]){
      const a=centre+s*x,b=z+(x>13&&s<0?.096:0)
      append(unit,a,y+.009,b,brass,.125,.018,.074)
      append(collar,a,y+.070,b-.013,brass)
      append(sleeve,a,y+.121,b-.03,brass)
    }
  }
  for(const g of [unit,pin,ring,bezel,optic,fin,collar,sleeve])g.dispose()
}

// Project the actual stone silhouette from the optical centre of each
// fitting. R and G encode metres to the nearest surface along the Y axis.
// Compare four samples in receiver space. Bias on a grazing plane is
// proportional to its slope, never to the camera's range.
const f=v=>v.toFixed(7)
const calls=lamps.map(({src,aim,spread,reach,flux},i)=>
  '  if(abs(p.x-('+f(src[0])+'))<2.25) light+=projectLamp(p,n,vec3('+src.map(f)+'),vec3('+aim.map(f)+'),vec2('+
  f(i%4)+','+f(Math.floor(i/4))+'),'+[spread,reach,flux].map(f).join(',')+');'
).join('\n')
export const projectorGLSL=`
uniform sampler2D lampDepth;
float lampTest(ivec2 uv,float depth,float gap){
 vec2 packedRG=texelFetch(lampDepth,uv,0).rg;
 float limit=dot(packedRG,vec2(256.,1.))*(8./257.);
 return smoothstep(-gap*1.24,-.12*gap,limit-depth);
}
float projectLamp(vec3 p,vec3 n,vec3 src,vec3 dir,vec2 cell,float spread,float reach,float power){
 vec3 path=p-src;
 if(path.y<.021||path.y>reach)return 0.;
 vec2 ray=path.xz/path.y;
 if(max(abs(ray.x),abs(ray.y))>.976)return 0.;
 float r2=dot(path,path);
 float incident=dot(-path,n)*inversesqrt(r2);
 if(incident<-.08)return 0.;
 vec2 delta=(ray-dir.xz/dir.y)/vec2(spread,spread*.79);
 float axis=dot(delta,delta);
 if(axis>12.)return 0.;
 vec2 pix=(cell+.5+.5*ray)*512.-.5;
 ivec2 uv=ivec2(floor(pix));
 float gap=.009+min(.12,path.y*.0042/max(.086,incident));
 vec2 w=fract(pix);
 float visible=mix(mix(lampTest(uv,path.y,gap),lampTest(uv+ivec2(1,0),path.y,gap),w.x),
     mix(lampTest(uv+ivec2(0,1),path.y,gap),lampTest(uv+ivec2(1,1),path.y,gap),w.x),w.y);
 // Asymmetric grazing optic. Attenuate the near field, direct the
 // brightest part of the beam towards the head of the order.
 float tail=1.-smoothstep(.947*reach,reach,path.y);
 float field=(.83*exp2(-1.18*axis)+.17*exp2(-.39*axis))*smoothstep(.035,.42,path.y)*(1.-smoothstep(.65,.975,max(abs(ray.x),abs(ray.y))));
 float grazing=smoothstep(-.075,.098,incident)*clamp(.102+incident,.0,1.);
 float feather=reach>5.?smoothstep(.415,1.16,path.y):smoothstep(.12,.74,path.y);
 return power*visible*tail*field*feather*grazing*20./(r2+1.25);
}
float streetLamps(vec3 p,vec3 n){
 float light=0.;
 ${calls}
 return light;
}
`

