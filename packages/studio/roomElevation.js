import * as T from './vendor/three.module.js'
import {elevationDrawing} from './elevationDrawing.js'

import {fixtures} from './fixtures.js'

// One transparent colour draw, never a pick target or a shadow caster.
// Pens expand perpendicular to the projected segment. The core keeps a
// consistent screen width, even on an oblique wall of a pulled-back storey.
const vertex=`
// Reveal the ink at its measured elevation. The age field is affine so
// adjacent wall triangles join exactly, even on long diagonal walls.
uniform vec2 pixels;
uniform vec4 planRect;
uniform float wallHeight;
attribute vec3 otherEnd;
attribute vec4 nib;
attribute vec2 outside;
varying vec4 paper;
varying vec4 pen;
varying vec2 aura;
varying vec3 metres;
void main(){
  vec4 c=projectionMatrix*modelViewMatrix*vec4(position,1.);
  vec2 uvPlan=clamp((position.xz-planRect.xy)/planRect.zw,0.,1.);
  float above=clamp(position.y/wallHeight,0.,1.);
  metres=position;
  vec2 eye=cameraPosition.xz-position.xz;
  float faced=dot(outside,eye/max(.01,length(eye)));
  float cut=1.-.83*smoothstep(.04,.66,faced);
  float age=.178+.47*above+.104*uvPlan.x+.105*uvPlan.y;
  if(nib.z==0.)age+=.051;
  if(nib.z==2.)age+=.031;
  // Pendant bodies are etched from the ceiling boss down. Bulbs follow
  // their fittings instead of materialising in the middle of the room.
  if(nib.z==9.)age=.679+.073*(1.-above)+.084*uvPlan.y+.055*uvPlan.x;
  if(nib.z==5.||nib.z==6.||nib.z==10.)age=.832+.063*uvPlan.x+.081*uvPlan.y;
  if(nib.z==11.)age=.008+.212*nib.w;
  float halfWidth=abs(nib.y)*.5;
  float margin=halfWidth+(nib.z==8.||nib.z==11.?7.:1.65);
  aura=vec2(0.);
  if(nib.z==6.||nib.z==7.||nib.z==10.){
    aura=vec2(sign(nib.y),nib.x);
    c.xy+=aura*abs(nib.y)*vec2(projectionMatrix[0][0],projectionMatrix[1][1]);
  }else if(halfWidth>0.){
    vec4 other=projectionMatrix*modelViewMatrix*vec4(otherEnd,1.);
    vec2 axis=(other.xy/other.w-c.xy/c.w)*pixels;
    vec2 along=axis*sign(nib.y)/max(.00001,length(axis));
    c.xy+=(vec2(-along.y,along.x)*nib.x*margin-along*sign(nib.y)*.27)*2.*c.w/pixels;
  }
  gl_Position=c;
  pen=vec4(nib.x*margin,halfWidth,nib.z,nib.z==11.?1.:nib.w);
  paper=vec4(age,above,cut,.56*outside.x+.38*outside.y);
}
`
const fragment=`
uniform float progress, strength;
varying vec4 paper;
varying vec4 pen;
varying vec2 aura;
varying vec3 metres;
void main(){
  float age=progress-paper.x;
  bool fixture=(pen.z>4.5&&pen.z<6.5)||(pen.z>9.5&&pen.z<10.5);
  float entered=smoothstep(0.,pen.z>10.5?.003:fixture?.086:.052,age);
  if(entered<.001)discard;
  float edge=1.-smoothstep(.025,.102,age);
  float cut=mix(1.,paper.z,smoothstep(.01,.34,paper.y));
  vec3 gold=vec3(2.24,1.12,.38);
  vec3 colour;
  float a;
  if((pen.z>5.5&&pen.z<7.5)||(pen.z>9.5&&pen.z<10.5)){
    // Small, tapered diffraction points at the cornice mitres and bulbs.
    float r=dot(aura,aura);
    if(r>=1.)discard;
    float star=exp(-abs(aura.x*aura.y)*570.-4.35*r);
    float wick=exp(-r*220.);
    colour=mix(vec3(1.95,.82,.18),vec3(4.2,2.68,1.17),min(1.,wick+.51*star));
    a=.26*exp(-r*6.)+.43*exp(-r*32.)+.89*wick+.84*star;
    if(pen.z>6.5&&pen.z<7.5){
      a*=1.16+.33*edge;
      cut=1.;
    }
  }else if(pen.y<.001){
    // Float a translucent gold section through the clear air. Only the
    // lower panels carry a wash of graphite hatching, fixed to the survey.
    float y=paper.y;
    float glazing=step(3.5,pen.z);
    float rail=1.-smoothstep(.38,.62,y);
    float stroke=12.3*(metres.x+metres.z)+8.1*metres.y;
    float freq=fwidth(stroke);
    float hatch=(1.-smoothstep(.0,.15+.33*freq,abs(fract(stroke)-.5)))*(1.-smoothstep(.28,.91,freq));
    float base=.043+.094*rail+.18*exp(-y*17.)+.12*rail*hatch;
    float gap=abs(age-.033);
    float band=exp(-gap*gap*49000.);
    colour=mix(vec3(.34,.14,.041)*(1.+paper.w*.24),vec3(1.38,.85,.36),glazing);
    colour=mix(colour,gold,edge*(.59+.41*band));
    a=mix(base,.26,glazing)+edge*.16+.47*band;
  }else{
    float d=abs(pen.x);
    float grain=sin(dot(metres,vec3(23.,27.,31.)))+.48*sin(dot(metres,vec3(59.,41.,47.)));
    float w=pen.y*(1.+.084*grain);
    float core=1.-smoothstep(max(.0,w-.61),w+.61,d);
    vec3 ink=vec3(.069,.023,.006);
    colour=ink;
    a=core*(pen.z<.5?.76:.94);
    if(pen.z>1.5&&pen.z<2.5)colour=vec3(.54,.216,.054);
    if(pen.z>.5&&pen.z<1.5)cut=max(.44,cut);
    if(pen.z>7.5&&pen.z<8.5){
      // Backlit rim, with a darker second hairline on the inside.
      colour=mix(vec3(1.64,.58,.116),vec3(3.41,1.73,.47),core);
      a=core*.93+.32*exp(-d*d*.113);
      cut=.91;
    }
    if(pen.z>10.5){
      float light=1.-smoothstep(.003,.019,age);
      colour=mix(ink,vec3(4.1,1.66,.49),light);
      a=core*.94+light*.64*exp(-d*d*.085);
      edge=0.;
    }
    if(fixture){colour=vec3(4.25,2.41,.87);a+=.56*exp(-d*d*.59);}
    colour=mix(colour,gold,edge*(pen.z>8.5?.39:.68));
    a+=.28*edge*exp(-d*d*.8);
  }
  gl_FragColor=vec4(colour,clamp(strength*a*entered*pen.w*cut,0.,1.));
}`

export function roomElevation(d,plane,upper){
  const {height,left,back,width,depth,faces,strokes}=elevationDrawing(d,upper)
  const points=[],other=[],nib=[],outward=[],indices=[]
  function quad(p,n,weight,style,alpha=1,end=alpha){
    const i=points.length/3
    for(let j=0;j<4;j++){
      points.push(...p[j])
      other.push(...p[j^1])
      outward.push(...n)
      nib.push(j<2?-1:1,j%2?-weight:weight,style,j%2?end:alpha)
    }
    indices.push(i,i+1,i+2,i+2,i+1,i+3)
  }
  for(const {points:[a,b,c,e],normal,glazing} of faces)quad([a,b,e,c],normal,0,glazing?4:3)
  for(const {a,b,normal,weight,style,alpha,end} of strokes)quad([a,b,a,b],normal,weight,style,alpha,end)
  for(const {kind,p,wall,initial} of fixtures[d.id]||[]){
    if(kind==='cove'||initial===0)continue
    const a=[p[0],p[1]-(upper?-.045:d.floor),p[2]]
    if(a[1]<=.12||a[1]>=height||a[0]<left||a[0]>left+width||a[2]<back||a[2]>back+depth)continue
    const pendant=kind==='pendant'
    quad([a,a,a,a],wall||[0,0],pendant?1.12:.72,6,pendant?.9:.78)
  }
  const g=new T.BufferGeometry()
  for(const [name,array,size] of [['position',points,3],['otherEnd',other,3],['outside',outward,2],['nib',nib,4]]){
    g.setAttribute(name,new T.Float32BufferAttribute(array,size))
  }
  g.setIndex(indices)
  g.computeBoundingSphere()
  const viewport=new T.Vector4(),pixels=new T.Vector2(1,1),progress={value:0}
  const material=new T.ShaderMaterial({
    uniforms:{pixels:{value:pixels},progress,strength:{value:1},wallHeight:{value:height},
      planRect:{value:new T.Vector4(left,back,width,depth)}},
    vertexShader:vertex,fragmentShader:fragment,side:T.DoubleSide,
    transparent:true,depthWrite:false,toneMapped:false
  })
  material.forceSinglePass=true
  const mesh=new T.Mesh(g,material)
  mesh.name='Room elevation'
  mesh.position.y=plane+.006
  mesh.layers.set(4)
  mesh.renderOrder=30.5
  mesh.onBeforeRender=renderer=>{
    renderer.getCurrentViewport(viewport)
    pixels.set(Math.max(1,viewport.z),Math.max(1,viewport.w))
  }
  // Raycast against the part already inked. The same affine section as
  // the vertex shader avoids a hidden wall holding the pointer in empty air.
  function drawnAt(p){
    const x=(p.x-left)/width,z=(p.z-back)/depth
    const y=(p.y-mesh.position.y)/height
    return progress.value>.178+.47*y+.104*x+.105*z+.02
  }
  return {mesh,drawnAt,advance(t){progress.value=t*1.064}}
}
