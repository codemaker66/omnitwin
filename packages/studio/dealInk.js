import * as T from './vendor/three.module.js'
import {sat,smooth,lerp} from './dealPlan.js'

// One transparent draw for the traces, luminous landing rings and chair
// marks. All use the same dimensions and world positions as the furniture.
const vertexShader=`
  attribute vec4 mark;
  varying vec2 p;
  varying vec4 style;
  void main(){
    p=uv*2.-1.;
    style=mark;
    if(mark.x>3.5){
      vec3 lamp=(modelMatrix*instanceMatrix)[3].xyz;
      if(mark.x<4.5){
        vec4 center=viewMatrix*vec4(lamp,1.);
        center.xyz+=vec3(p*(mark.x>4.1?mark.z:.236),.027);
        gl_Position=projectionMatrix*center;
      }else{
        vec2 ray=lamp.xz-cameraPosition.xz;
        float len=max(.001,length(ray));
        vec2 axis=ray/len;
        vec2 right=vec2(axis.y,-axis.x);
        float height=max(.01,cameraPosition.y-lamp.y+mark.w);
        vec2 base=cameraPosition.xz+ray*(height/(height+mark.w));
        float width=min(.32,.091+.014*len);
        float span=min(11.,1.+len*2.8/(height+mark.w));
        vec2 streak=base+width*(right*p.x+axis*p.y*span);
        gl_Position=projectionMatrix*viewMatrix*vec4(streak.x,lamp.y-mark.w+.011,streak.y,1.);
      }
      return;
    }
    gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
  }`
const fragmentShader=`
  varying vec2 p;
  varying vec4 style;
  float stroke(float x,float w){
    float a=max(fwidth(x),.001);
    return 1.-smoothstep(w,w+a,abs(x));
  }
  void main(){
    float radius=length(p);
    float angle=atan(p.y,p.x);
    float kind=style.x;
    float pulse=style.z;
    float edge=radius-.77;
    float band=stroke(edge,.009)+.6*stroke(edge+.051,.003);
    float glow=exp(-abs(edge)*17.);
    float l=0.;
    if(kind>3.5){
      float d=dot(p,p);
      float taper=1.-smoothstep(.62,1.,d);
      vec3 amount=kind<4.5?
        vec3(1.,.48,.11)*(.048*exp(-3.7*d)+.29*exp(-43.*d)):
        vec3(1.,.54,.19)*(.054*exp(-4.9*d)+.202*exp(-42.*d));
      if(kind>4.1&&kind<4.5)amount=vec3(1.,.59,.23)*(.91*exp(-18.*d)+.09*exp(-3.*d));
      gl_FragColor=vec4(amount*style.y*taper,1.);
      return;
    }
    if(kind<-.5){
      float dist=kind< -1.5?max(abs(p.x),abs(p.y)):radius;
      float rim=exp(-abs(dist-.775)*33.);
      l=.42*(1.-smoothstep(.7,.78,dist))+rim*1.77;
      radius=dist;
    }else if(kind<.5){
      // The circular seal follows the table silhouette. Breaks
      // in the inner line pick out the bearings of the seated guests.
      float unit=6.2831853/max(1.,style.w);
      float lobe=.5+.5*cos(style.w*angle);
      float turn=mod(angle+.5*unit,unit)-.5*unit;
      vec2 dish=radius*vec2(cos(turn),sin(turn))-vec2(.52,0.);
      l=band*1.55+glow*.58+(.22+.18*lobe)*stroke(edge+.105,.006)
        +.09*(1.-smoothstep(.56,.77,radius))
        +pulse*(.32*exp(-radius*radius*3.)+glow)
        +step(.5,style.w)*.43*stroke(length(dish)-.093,.007);
    }else if(kind<1.5){
      float r=radius-.68;
      l=stroke(r,.017)*.9+.35*exp(-14.*abs(r))+.08*max(0.,1.-radius);
    }else if(kind<2.5){
      float r=radius-.66;
      l=.48*stroke(r,.006)+.28*exp(-17.*abs(r))+.98*exp(-radius*radius*5.);
    }else{
      vec2 q=abs(p)-vec2(.59,.51);
      float r=length(max(q,vec2(0)))+min(max(q.x,q.y),0.)-.15;
      radius=max(abs(p.x),abs(p.y));
      l=stroke(r,.016)*.81+.32*exp(-abs(r)*13.)+.16*(1.-smoothstep(-.1,.01,r));
    }
    float hot=clamp(.24+.38*pulse+.26*l,0.,1.);
    vec3 tint=mix(vec3(1.,.39,.085),vec3(1.,.9,.61),hot);
    gl_FragColor=vec4(tint*l*style.y*(1.-smoothstep(.89,1.,radius)),1.);
  }`

export function floorInk(grand,beats){
  const geo=new T.PlaneGeometry(2,2)
  const mat=new T.ShaderMaterial({vertexShader,fragmentShader,transparent:true,depthWrite:false,
    side:T.DoubleSide,blending:T.AdditiveBlending,toneMapped:false})
  mat.forceSinglePass=true
  // Dense rows have just a few glints each. Reserve the actual upper
  // bound, including six trail marks, landing, rim, ring and wick pairs.
  const sparks=o=>o.hero?108:Math.round(68*o.density*o.density)
  const capacity=beats.reduce((n,o)=>n+sparks(o)+9+o.seats.length+
    2*(grand.tables[o.index].userData.wicks?.length??0),4)
  const mesh=new T.InstancedMesh(geo,mat,capacity)
  const marks=new T.InstancedBufferAttribute(new Float32Array(mesh.instanceMatrix.count*4),4)
  geo.setAttribute('mark',marks)
  marks.setUsage(T.DynamicDrawUsage);mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
  mesh.name='Light on the oak';mesh.frustumCulled=false;mesh.layers.set(4)
  mesh.count=0;mesh.raycast=()=>{}
  grand.form.add(mesh)
  const object=new T.Object3D(),pi=Math.PI,floor=grand.floor+.018
  function stamp(kind,x,y,z,r,light,peak=0,yaw=0,tilt=0,roll=0,rZ=r,places=0){
    if(light<.001||r<.001)return
    object.position.set(x,y,z)
    object.rotation.set(-pi/2,yaw,tilt,'ZXY')
    object.rotateZ(roll)
    object.scale.set(r,rZ,1)
    object.updateMatrix()
    mesh.setMatrixAt(mesh.count,object.matrix)
    marks.setXYZW(mesh.count++,kind,light,peak,places)
  }
  function flight(o,u,axis,trail){
    if(u<0||u>1)return
    const {x,z,side,hero,angle}=o
    const arc=Math.sin(pi*u)
    const accel=1-(1-u)**(hero?1.95:1.39)
    // A fast throw off a single point, a small reverse bank, then a
    // distinct hinge towards horizontal in the last fraction of flight.
    const aim=o.sign*x
    const rush=Math.min(1.95,Math.max(.15,aim+7.15))
    const tx=lerp(o.sign*8.45,x,accel)-o.sign*(hero?rush:.23)*arc*arc
    const tz=lerp(axis,z,smooth((u-.08)/.92))-(hero?1.25:.51)*side*arc
    const fall=smooth((u-(hero?.58:.49))/(hero?.42:.51))
    const y=floor+o.y*fall+(1.98+(hero?.82:.41)*arc)*(1-fall)
    const scale=(.19+.81*smooth(u*1.8))*(hero?1+.055*arc:1)
    const bank=(1-smooth((u-.63)/.34))*(1.16+.32*Math.cos(u*pi*2))
    const roll=angle+side*(1-u)*pi*2.5
    const round=o.shape==='round'
    const loom=hero?1+.47*arc:1
    const rx=lerp(1.05,Math.max(.19,o.width*.65),fall)*scale*loom
    const rz=lerp(1.05,Math.max(.19,o.length*(round?.65:.74)),fall)*scale*loom
    stamp(trail?1:round?0:3,tx,y,tz,trail?rx*1.13:rx,
      smooth(u/.09)*(trail?.065*(1-trail/6)*(1-fall):.84),trail?0:.27,0,bank,roll,rz,o.seats.length)
  }
  function draw(beats,seconds,axis){
    mesh.count=0
    for(const o of beats){
      const {x,z,angle,land,launch,fanStart,build,hero,side}=o
      // The travelling highlight catches a few suspended points of light.
      // Sample a stable field in table space, never reseed between frames.
      const flare=seconds-5.94-o.wave*.77
      if(flare>0&&flare<1.46){
        for(let i=0;i<sparks(o);i++){
          const seed=(i+1)*2.399963+o.index*7.32
          const a=angle+seed, r=(.34+.87*(.5+.5*Math.sin(seed*5.31)))*Math.min(1,o.span*.56)
          const u=sat((flare-.29*(.5+.5*Math.sin(seed*1.82)))/1.16)
          const weight=Math.sin(u*pi)**2
          const glow=weight*(.63+1.98*Math.pow(.5+.5*Math.sin(seed*1.35+u*8.6),3))
          stamp(4.2,x+Math.sin(a)*r+u*.05,
            grand.floor+o.y+o.top+.015+u*(.24+.54*(.5+.5*Math.cos(seed*2.84))),z+Math.cos(a)*r,
            1,glow,.013+.032*(.5+.5*Math.sin(seed*3.37)))
        }
      }
      // The glass and the reflected wick belong to the same dinner
      // service. Their anchors stay in place when the walk lens resumes.
      const model=grand.tables[o.index]
      if(seconds>build+.4&&model.getObjectByName('Votives')?.visible){
        const glow=smooth((seconds-build-.4)/.26)*(1.22+.64*o.glint)
        const c=Math.cos(angle),s=Math.sin(angle)
        for(const [wx,wz] of model.userData.wicks??[]){
          const bx=x+(c*wx+s*wz)*o.scale,bz=z+(c*wz-s*wx)*o.scale
          const y=grand.floor+.004+o.y+o.top+.098*o.scale
          stamp(4,bx,y,bz,1,glow)
          stamp(5,bx,y,bz,1,glow,.0,0,0,0,1,y-grand.floor)
        }
      }
      const u=(seconds-launch)/(land-launch)
      const dt=seconds-land
      if(o.lead&&u>=0&&u<=1.11){
        for(let j=5;j>=0;j--)flight(o,u-j*.018,axis,j)
      }
      if(dt<0)continue
      const reveal=1-smooth((seconds-build-.08)/.39)
      const thump=Math.exp(-dt*(hero?7:11))
      const hit=1+.05*Math.sin(24*dt)*thump
      const round=o.shape==='round'
      const rx=Math.max(.12,o.width*.65)*hit,rz=Math.max(.12,o.length*(round?.65:.74))*hit
      stamp(round?0:3,x,floor+o.y,z,rx,reveal*(.86+3.4*thump),thump*1.5,0,0,angle,rz,o.seats.length)
      if(o.category==='table'&&o.edge>0&&o.edge<o.top){
        const lift=o.edge/o.top
        stamp(round?-1:-2,x,floor+o.y+o.edge-.012,z,rx,1.54*smooth(lift*4)*(1-smooth((lift-.77)/.23)),.48,0,0,angle,rz)
      }
      const life=sat(dt/(hero?.87:.61))
      if(o.lead)stamp(2,x,floor+.004,z,Math.min(1.19,o.span*.71)+(hero?3.3:1.71)*(1-(1-life)**2),
        (1-life)**2*(hero?6:3.1*o.density),thump)
      const fan=(seconds-fanStart)/.94
      if(fan>0&&reveal>0){
        for(const [j,p] of o.seats.entries()){
          const offset=(side>0?j:o.seats.length-1-j)/Math.max(1,o.seats.length-1)
          const a=smooth((fan-.28*offset)/.66)
          const theta=angle-.5*(1-a)*side,c=Math.cos(theta),s=Math.sin(theta)
          const r=lerp(.5,1,a)
          stamp(3,x+(p.x*c+p.z*s)*r,floor+.006+o.y+p.y,z+(p.z*c-p.x*s)*r,
            p.width*p.scale*.65*a,reveal*.96,0,0,0,theta+p.angle,p.depth*p.scale*.74*a)
        }
      }
      const lock=seconds-(build+.84)
      if(o.lead&&lock>=0&&lock<.71){
        const p=lock/.71
        stamp(2,x,floor,z,1.56+1.34*p,(1-p)**3*(hero?2.6:1.23*o.density),1-p)
      }
    }
    // Front from the lens to the far wall. Use the actual depth of
    // each piece to time the dust and rim accents, irrespective of count.
    const shock=(seconds-5.66)/.84
    const hero=beats.at(-1)
    if(hero&&shock>0&&shock<1){
      stamp(2,hero.x,floor,hero.z,.86+12*(1-(1-shock)**2),1.83*(1-shock)**2,1-shock)
    }
    if(!mesh.count)stamp(2,0,floor,0,.008,.001)
    mesh.instanceMatrix.needsUpdate=true;marks.needsUpdate=true
  }
  return {draw,dispose(){mesh.removeFromParent();mesh.dispose();geo.dispose();mat.dispose()}}
}
