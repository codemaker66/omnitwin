import * as T from './vendor/three.module.js'

// A single strip follows the room survey in metres. Widen in the image
// plane so a steep section of the stairs still catches a thread of light.
// route = arc length, side, cap ordinate, kind (0 path, 1 source, 2 arrival).
const vertexShader=`
  uniform vec2 viewport;
  uniform float share;
  attribute vec4 route;
  attribute vec3 beforePoint,afterPoint;
  varying vec4 strand;
  varying float gauge;

  vec2 screen(vec4 p){return viewport*p.xy/max(.001,p.w);}
  vec2 unit(vec2 d){return d/max(length(d),.0001);}
  void main(){
    vec4 clip=projectionMatrix*modelViewMatrix*vec4(position,1.);
    float ppm=.5*viewport.y*projectionMatrix[1][1]/max(.001,clip.w);
    gauge=clamp(.031*ppm,1.12,2.38)*(.95+.22*share);
    strand=route;
    vec2 offset;
    if(route.w<.5){
      vec2 here=screen(clip);
      vec2 a=unit(here-screen(projectionMatrix*modelViewMatrix*vec4(beforePoint,1.)));
      vec2 b=unit(screen(projectionMatrix*modelViewMatrix*vec4(afterPoint,1.))-here);
      vec2 axis=unit(a+b);
      if(dot(axis,axis)<.01)axis=b;
      float join=max(dot(axis,a),dot(axis,b));
      offset=vec2(-axis.y,axis.x)*route.y*gauge/max(.72,join);
    }else{
      // Elliptical pools sit on the floor rather than facing the lens.
      float pitch=clamp(abs(modelViewMatrix[1].z),.43,1.);
      offset=route.yz*vec2(1.,pitch)*gauge*13.;
    }
    clip.xy+=2.*offset/viewport*clip.w;
    gl_Position=clip;
  }`

const fragmentShader=`
  uniform float seconds,phase,span,share,strength,through,still;
  varying vec4 strand;
  varying float gauge;

  float glow(float d){return exp(-d*d);}
  float thread(float d,float radius){
    float aa=clamp(.53*fwidth(d),.14,1.15);
    return 1.-smoothstep(radius-aa,radius+aa,abs(d));
  }
  void main(){
    float s=strand.x;
    float u=s/span;
    float tide=seconds*1.14+phase;
    // A slow change of pace, always travelling towards the next room.
    float travel=seconds*1.38+.19*sin(tide);
    float pitch=span/max(1.,floor(span/6.1+.5));
    float station=(s-travel)/pitch+phase;
    float wake=(fract(station+.5)-.5)*pitch;
    float ds=max(.001,length(vec2(dFdx(s),dFdy(s))));
    float head=glow(wake/max(.085,1.25*ds));
    float tail=exp(min(wake,0.)/.54-max(wake,0.)/.055);
    float breath=.5+.5*sin(s*1.05-tide);
    vec3 gold=vec3(1.93,1.02,.16);
    vec3 honey=vec3(.89,.355,.044);
    vec3 pearl=vec3(3.5,2.33,.93);
    vec3 light;
    float alpha;
    if(strand.w>.5){
      float r=length(strand.yz);
      float endPulse=tail*.54+head*.46;
      float ring=thread((r-(strand.w>1.5?.47:.31))*13.,.40);
      float pool=glow(r*2.15);
      float wick=glow(r*6.7);
      alpha=(.33*pool+wick+.52*ring)*(1.-smoothstep(.72,1.,r));
      light=mix(honey,gold,ring)+pearl*wick*(.77+endPulse);
    }else{
      float y=strand.y;
      float taper=smoothstep(0.,min(.92,span*.29),min(s,span-s));
      float width=(.46+.44*taper+.19*tail)*(.9+.17*share);
      float mainLine=thread(y,width);
      if(through>.5){
        // A muted amber trace through solid cutaway walls. Keep the
        // luminous filaments and sparks on the visible side only.
        alpha=mainLine+.18*glow(y*.35);
        light=mix(honey,gold,.45+.45*tail);
      }else{
        float crest=sin(s*1.52-tide);
        float ebb=sin(s*.87-tide*.67+.48*crest);
        float spread=(1.68+.92*share)*taper;
        float threadA=thread(y-spread*(crest+.42*ebb),.29);
        float threadB=thread(y+spread*(ebb-.32*crest),.22);
        float lace=taper*(.42*threadA+.31*threadB)*(.62+.38*breath);
        float halo=glow(y*.29)*(.20+.14*breath+.12*tail);
        float fleck=2.1*(s-.72*travel)+phase;
        float code=floor(fleck);
        float sparkle=.5+.5*sin(4.83*code+2.27*tide);
        float drift=sin(2.49*code+.37*crest)*spread*1.78;
        float grain=glow((fract(fleck)-.5)/max(.029,ds*2.2))*glow((y-drift)*1.53);
        grain*=taper*sparkle*sparkle;
        // The leading tip is brighter than the receding tail. A fine
        // forward chevron keeps direction legible with motion disabled.
        float taperTip=(s-.59*span)/ds;
        float tip=thread(taperTip+abs(y)*gauge*1.42,.65)*(1.-smoothstep(2.35,3.5,abs(y)));
        float flare=head*(glow(y*.74)+.33*glow(y*.27));
        float core=min(1.,mainLine+lace);
        light=mix(honey,gold,core)+pearl*(.45*tail*core+flare+grain+tip*still);
        alpha=core+halo+.38*flare+.78*grain+tip*still;
      }
    }
    float cover=clamp(alpha,0.,1.)*strength*mix(1.,.41,through);
    gl_FragColor=vec4(light*cover,cover);
  }`

function ribbon(samples){
  const vertices=[],before=[],after=[],marks=[],indices=[]
  let length=0
  function add(i,side,cap,kind){
    vertices.push(...samples[i])
    before.push(...samples[Math.max(0,i-1)])
    after.push(...samples[Math.min(samples.length-1,i+1)])
    marks.push(length,side,cap,kind)
  }
  function quad(j){indices.push(j,j+1,j+2,j+2,j+1,j+3)}
  const end=samples.length-1
  for(let i=0;i<=end;i++){
    if(i){
      const [x,y,z]=samples[i],p=samples[i-1]
      length+=Math.hypot(x-p[0],y-p[1],z-p[2])
      quad(2*i-2)
    }
    add(i,-10,0,0)
    add(i,10,0,0)
  }
  const span=length
  for(const i of [end,0]){
    if(!i)length=0
    quad(vertices.length/3)
    for(const y of [-1,1])for(const x of [-1,1])add(i,x,y,i?2:1)
  }
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
  geo.setAttribute('beforePoint',new T.Float32BufferAttribute(before,3))
  geo.setAttribute('afterPoint',new T.Float32BufferAttribute(after,3))
  geo.setAttribute('route',new T.Float32BufferAttribute(marks,4))
  geo.setIndex(indices)
  return {geo,span}
}

// One colour draw and one complementary depth comparison. Shared geometry
// and uniforms stay resident while the user orbits or scrubs the schedule.
export function goldStream(points,seed=0){
  const group=new T.Group()
  group.name='Guest flow'
  group.layers.set(4)
  group.visible=false
  if(points.length<2)return {group,update(){},dispose(){}}
  const {geo,span}=ribbon(points)
  let hash=0
  for(const char of String(seed))hash=(Math.imul(hash,31)+char.charCodeAt(0))>>>0
  const uniforms={
    viewport:{value:new T.Vector2(1,1)},seconds:{value:0},phase:{value:((hash*.618034)%1)*6.283},
    span:{value:Math.max(span,.01)},share:{value:1},strength:{value:0},still:{value:0}
  }
  for(const through of [true,false]){
    const mat=new T.ShaderMaterial({vertexShader,fragmentShader,
      uniforms:{...uniforms,through:{value:Number(through)}},
      side:T.DoubleSide,transparent:true,toneMapped:false,premultipliedAlpha:true,
      depthWrite:false,depthTest:true,depthFunc:through?T.GreaterDepth:T.LessEqualDepth})
    mat.forceSinglePass=true
    const mesh=new T.Mesh(geo,mat)
    mesh.layers.set(4)
    mesh.renderOrder=through?36:37
    mesh.frustumCulled=false
    mesh.raycast=()=>{}
    group.add(mesh)
  }
  let lastTime
  function update({time,weight,amount,active,reduced,width,height}){
    // Hold the last glint in place while a scheduled passage fades. A
    // second wave resumes from there, even after scrubbing backwards.
    const dt=lastTime===undefined?0:Math.max(0,time-lastTime)
    if(lastTime===undefined)uniforms.seconds.value=time
    else if(active&&!reduced)uniforms.seconds.value+=dt
    const still=Number(!active||reduced)
    const blend=reduced||lastTime===undefined?1:1-Math.exp(-dt*8)
    uniforms.still.value+=(still-uniforms.still.value)*blend
    lastTime=time
    group.visible=weight>.001&&span>.01&&width>0&&height>0
    if(!group.visible)return
    uniforms.viewport.value.set(width,height)
    uniforms.share.value=Math.sqrt(T.MathUtils.clamp(amount,0,1))
    uniforms.strength.value=T.MathUtils.clamp(weight,0,1)
  }
  function dispose(){
    group.removeFromParent()
    for(const mesh of group.children)mesh.material.dispose()
    group.clear()
    geo.dispose()
  }
  return {group,update,dispose}
}
