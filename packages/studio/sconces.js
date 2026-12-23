import * as T from './vendor/three.module.js'

// Exterior wall lamps. The original shell's omitted glass vertices
// measure 168 to 240 mm across, widened toward the hood. Inherit the actual
// front mesh transform to keep the source and receiver rigidly coupled.
export function mountWallSconces(shell){
 const front=shell.children.find(m=>m.userData.course==='front'&&m.geometry?.attributes.finishCode)
 if(!front)throw Error('Missing entrance')
 if(front.getObjectByName('Glassford Street · a pair of wall lights'))return
 const lamps=new T.Group()
 lamps.name='Glassford Street · a pair of wall lights'
 front.add(lamps)
 const wall=front.material
 const before=wall.onBeforeCompile,id=wall.customProgramCacheKey()
 wall.customProgramCacheKey=()=>id+'-paired-lamps'
 wall.onBeforeCompile=function(s,gl){
  before.call(this,s,gl)
  s.vertexShader='varying vec3 doorLocal;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n doorLocal=position;')
  s.fragmentShader='varying vec3 doorLocal;\n'+s.fragmentShader.replace('#include <opaque_fragment>',`
   if(doorLocal.z< -7.00 && doorLocal.y<.4){
     vec3 dp=vec3(abs(doorLocal.x+.025)-2.461,doorLocal.y+.774,doorLocal.z+7.363);
     // Integrate radiance from the opal centre on the neighbouring courses.
     // 2550K. The collar, mounting plate and cap shade the back of the fitting.
     float spill=0.;
     for(int i=-2;i<=2;i++){
       vec3 d=vec3(dp.x,dp.y-.064*float(i),dp.z);
       d.x*=sign(doorLocal.x+.025);
       float r2=.014+dot(d,d);
       spill+=max(0.,dot(planeN,-d))*inversesqrt(r2)/r2;
     }
     float back=1.-.84*exp(-dp.x*dp.x*190.-dp.y*dp.y*22.);
     float mask=1.-smoothstep(.67,1.,length(dp.xy));
     float cut=1.-.67*smoothstep(.18,.58,abs(dp.y)-.38*abs(dp.x));
     outgoingLight+=diffuseColor.rgb*vec3(1.,.44,.133)*.028*spill*back*mask*cut;
   }
   #include <opaque_fragment>`)
 }
 wall.needsUpdate=true
 const mat=(rgb,metalness,roughness)=>new T.MeshStandardMaterial({color:rgb,metalness,roughness})
 const bronze=mat(0x594735,.71,.38),brass=mat(0xc89955,.78,.265),band=mat(0x916638,.67,.31)
 // Reflected sky along the rolled edges, dark pavement below. Directional
 // highlights and cast shadows still belong to the district lighting rig.
 for(const m of [bronze,band,brass]){
  m.onBeforeCompile=s=>{
   s.fragmentShader=s.fragmentShader.replace('#include <opaque_fragment>',`
    vec3 street=inverseTransformDirection(reflect(-normalize(vViewPosition),normal),viewMatrix);
    float roof=smoothstep(.12,.49,street.y);
    float strip=exp(-16.*abs(street.y+.19));
    outgoingLight+=diffuseColor.rgb*(vec3(.185,.148,.12)+roof*vec3(.62,.715,.91)+strip*vec3(.32,.24,.18));
    #include <opaque_fragment>`)
  }
  m.customProgramCacheKey=()=>'lamp-casting-53'
 }
 const glass=mat(0xe1d6bb,.09,.29)
 glass.onBeforeCompile=s=>{
  s.vertexShader='varying vec3 opal;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n opal=position;')
  s.fragmentShader='varying vec3 opal;\n'+s.fragmentShader.replace('#include <opaque_fragment>',`
    float glint=pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),3.);
    float flame=exp(-4.*abs(opal.x)-9.*abs(opal.y+.046));
    float band=smoothstep(-.231,-.135,opal.y)*(1.-smoothstep(.147,.231,opal.y));
    outgoingLight=outgoingLight*.17+vec3(1.,.496,.157)*(.68+band*.62+2.6*flame)+vec3(.34,.38,.44)*glint;
    #include <opaque_fragment>`)
 }
 glass.customProgramCacheKey=()=>'lamp-opal-53'
 const pivot=new T.Group()
 const put=(g,m,x=0,y=0,z=0)=>{
  const obj=new T.Mesh(g,m)
  obj.position.set(x,y,z)
  obj.castShadow=true;obj.receiveShadow=true
  pivot.add(obj)
  return obj
 }
 const unit=(points,m)=>put(new T.LatheGeometry(points.map(p=>new T.Vector2(...p)),36),m)
 function drum(yt,yb,rt,rb,m,sides=6){
  return put(new T.CylinderGeometry(rt,rb,yt-yb,sides,1,false,Math.PI/2),m,0,(yt+yb)*.5)
 }
 function bar(a,b,r,m){
  const p=new T.Vector3(...a),q=new T.Vector3(...b)
  const l=p.distanceTo(q),c=p.clone().lerp(q,.5)
  const object=put(new T.CylinderGeometry(r,r,l,12),m,c.x,c.y,c.z)
  object.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),q.sub(p).normalize())
 }
 // Enamelled lens and six beaded mullions seated inside each sleeve.
 drum(.229,-.223,.119,.084,glass)
 for(let k=0;k<6;k++){
  const x=Math.cos(k*Math.PI/3),z=Math.sin(k*Math.PI/3)
  bar([x*.087,-.226,z*.087],[x*.122,.228,z*.122],.0072,bronze)
  bar([x*.093,-.22,z*.093],[x*.128,.223,z*.128],.0021,brass)
 }
 function sleeve(c,r){
  drum(c+.012,c-.012,r,r,bronze)
  drum(c+.013,c+.006,r+.002,r+.006,brass)
  drum(c-.006,c-.013,r+.006,r+.002,band)
 }
 sleeve(-.223,.096)
 sleeve(.134,.122)
 sleeve(.224,.136)
 drum(.246,.237,.148,.14,brass)
 drum(.298,.246,.067,.147,bronze)
 drum(.305,.298,.067,.068,band)
 for(let i=0;i<6;i++){
  let x=Math.cos(i*Math.PI/3),z=Math.sin(i*Math.PI/3)
  bar([.146*x,.245,.146*z],[.068*x,.298,.068*z],.0035,band)
 }
 unit([[.07,.301],[.072,.311],[.064,.316],[.051,.318],[.043,.33],[.027,.339],[.026,.345],[.031,.349],[.031,.356],[.013,.358],[.012,.371],[.02,.38],[.021,.39],[.016,.399],[0,.415]],brass)
 unit([[0,-.29],[.014,-.287],[.021,-.274],[.02,-.263],[.025,-.26],[.026,-.256],[.039,-.251],[.04,-.243],[.065,-.235],[.069,-.234]],band)
 // Rear plate, its turned edging, anchors and two bent brass arms.
 const back=put(new T.CylinderGeometry(.056,.056,.025,32),bronze,0,-.012,.162)
 back.rotation.x=-Math.PI/2;back.scale.z=3.42
 const edge=put(new T.TorusGeometry(.053,.002,8,40),brass,0,-.012,.149)
 edge.scale.y=3.32
 for(let side of [-1,1]){
  put(new T.SphereGeometry(.006,12,8),brass,0,-.012+.143*side,.148)
  const end=side>0?.222:-.228
  const start=side>0?.102:-.117
  const curve=new T.CatmullRomCurve3([[0,start,.156],[0,start,.125],[0,end,.11],[0,end,.07]].map(p=>new T.Vector3(...p)))
  put(new T.TubeGeometry(curve,16,.012,12,false),band)
 }
 for(const sign of [-1,1]){
  const lamp=pivot.clone()
  lamp.position.set(-.025+2.461*sign,-.774,-7.363)
  lamps.add(lamp)
 }
}

