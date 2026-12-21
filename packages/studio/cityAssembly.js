import * as T from './vendor/three.module.js'

// The opening drawing is projected from the same camera and district fields
// as the flight. Nothing is painted over a recording or pre-rendered view.
const engraving=`
uniform float overture;
uniform sampler2D streetsAtlas,heightAtlas;
float diagramTime(vec2 p){
   return 1.13+2.89*(1.-smoothstep(12.,200.,length(p*vec2(1.,.92))));
}
vec3 engravingAt(vec2 p){
  vec2 uv=p/1024.+.5;
  float w=max(.04,max(fwidth(p.x),fwidth(p.y)));
  vec2 stepUV=vec2(.00085+.0007*w,0.);
  float relief=texture(heightAtlas,uv).r;
  float trim=abs(relief-texture(heightAtlas,uv+stepUV.xy).r)
            +abs(relief-texture(heightAtlas,uv+stepUV.yx).r);
  float parapet=smoothstep(.02,.126,trim);
  vec2 kerb=texture(streetsAtlas,p/320.+.5).rg;
  float core=1.-smoothstep(143.,157.,max(abs(p.x),abs(p.y)));
  float line=(1.-smoothstep(.024,.082+.204*w,abs(kerb.r-.5)))*core;
  vec2 h=abs(p-vec2(0.,6.2))-vec2(15.15,12.26);
  float hall=max(h.x,h.y);
  float dome=abs(length(p-vec2(0.,4.75))-3.24);
  float outline=1.-smoothstep(.08,.17+w,min(dome,abs(hall)));
  float t=overture-diagramTime(p)+.61;
  float tip=exp(-12.*t*t);
  float lantern=exp(-max(0.,hall)*.14)*smoothstep(.58,1.86,overture);
  vec2 g=abs(fract(p/25.-.5)-.5)*25.;
  float ruling=(1.-smoothstep(.0,w,min(g.x,g.y)))*(1.-smoothstep(.48,2.,w));
  vec3 blue=vec3(.0065,.016,.033)+vec3(.008,.014,.021)*(core*kerb.g+.53*ruling+relief);
  vec3 leaf=vec3(1.24,.666,.22);
  blue+=vec3(.016,.028,.041)*(line+.67*parapet);
  blue+=leaf*((.011+.32*tip)*(parapet+.59*line)+.019*tip+.32*outline+.033*lantern);
  return blue*(1.-.58*smoothstep(154.,464.,length(p)));
}
`
// One signed distance per address. The street fabric rises rigidly, including
// chimneys and setbacks. Only the base crosses the pavement. The four bytes on
// streamed contours hold one shared cue per building, independent of tile order.
const movement=`
uniform float overture;
varying vec3 foundry;
float travel(vec2 centre,float span){
  float phase=fract(dot(floor(centre*2.),vec2(.371,.173)));
  float cue=1.13+2.89*(1.-smoothstep(12.,200.,length(centre*vec2(1.,.92))))+.38*phase;
  float t=clamp((overture-cue)/(1.23+.44*phase),0.,1.);
  float lift=t*t*t*(20.+t*(-45.+t*(36.-10.*t)));
  return (1.-lift)*span;
}
`
const etch=`
 if(overture>.0){
   float metal=1.-smoothstep(4.57,6.3,overture);
   float a=foundry.z;
   float top=1.-smoothstep(.08,.165+fwidth(foundry.x)*1.27,abs(foundry.x));
   float groundHalo=exp(-max(0.,airPoint.y+3.34)*.47);
   float courses=abs(fract(foundry.y*.285)-.5);
   float floorLine=(1.-smoothstep(.009,.023+fwidth(foundry.y)*.28,courses))*(1.-smoothstep(.22,1.8,fwidth(foundry.y)));
   float front=clamp(1.-abs(planeN.y),0.,1.);
   // Pick out the roofline on the vertical faces, and illuminate the
   // base only where the masonry has just broken through the drawing.
   float fine=1.-smoothstep(.17,1.05,fwidth(airPoint.y));
   float courseTrace=.023*floorLine*(.52+.48*fine);
   float edgeGold=(.61*top+courseTrace+groundHalo*(.055+.99*a))*front;
   vec3 ink=vec3(.008,.015,.029)+.155*outgoingLight*vec3(.55,.656,.89);
   ink+=vec3(1.36,.749,.291)*(edgeGold+.008*a+.021*a*abs(planeN.y));
   outgoingLight=mix(outgoingLight,ink,metal*(1.-smoothstep(333.,470.,length(airPoint.xz))));
 }
`
export function cityAssembly(root,streets,height,clock={value:0}){
 const uniforms={overture:clock,streetsAtlas:{value:streets},heightAtlas:{value:height}}
 const veilClock={value:0}
 const shape=new T.BufferGeometry()
 shape.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3))
 const veil=new T.Mesh(shape,new T.ShaderMaterial({
    uniforms:{...uniforms,overture:veilClock},depthWrite:false,depthTest:false,transparent:true,toneMapped:false,
    vertexShader:`varying vec3 lineOfSight;
    void main(){
      vec2 uv=(position.xy+vec2(projectionMatrix[2].x,projectionMatrix[2].y))/
        vec2(projectionMatrix[0].x,projectionMatrix[1].y);
      lineOfSight=vec3(uv,-1.)*mat3(viewMatrix);
      gl_Position=vec4(position.xy,0.,1.);
    }`,
    fragmentShader:engraving+`
    varying vec3 lineOfSight;
    void main(){
      vec2 p=cameraPosition.xz+lineOfSight.xz*((-3.79-cameraPosition.y)/min(-.001,lineOfSight.y));
      float cover=smoothstep(.02,.79,overture)*(1.-smoothstep(1.02,1.71,overture));
      gl_FragColor=vec4(engravingAt(p),cover);
    }`
 }))
 veil.name='Glassford Street · arrival drawing'
 veil.layers.set(4);veil.frustumCulled=false;veil.renderOrder=10001;veil.visible=false
 root.add(veil)
 function mount(mat,kind){
   const previous=mat.onBeforeCompile,key=mat.customProgramCacheKey()
   mat.customProgramCacheKey=()=>key+'-assemble-'+kind
   mat.onBeforeCompile=function(s,gl){
     previous.call(this,s,gl)
     Object.assign(s.uniforms,uniforms)
     const hook='#include <opaque_fragment>'
     if(kind==='street'){
       s.fragmentShader=engraving+s.fragmentShader.replace(hook,`
          if(overture>0.)outgoingLight=mix(outgoingLight,engravingAt(airPoint.xz),1.-smoothstep(4.76,6.28,overture));
          `+hook)
     }else{
       const far=kind==='far'
       const datum=far?`
          vec2 centre=contour.xy*4.-512.;
          float cap=contour.z-48.,span=contour.w;
          float baseY=cap-span+4.;
       `:`
          vec2 centre=blockBox.xy;
          float cap=parcel.x,span=parcel.y;
          float baseY=blockGround;
       `
       const proj='#include <project_vertex>'
       s.vertexShader=movement+(far?'attribute vec4 contour;':'')+'\n'+
       s.vertexShader.replace(proj,`
         foundry=vec3(0.);
         if(overture>.0){
           ${datum}
           float drop=travel(centre,span);
           transformed.y-=drop;
           foundry=vec3(max(0.,cap-position.y),position.y-baseY,smoothstep(0.,.42,drop/span));
         }
       `+proj)
       s.fragmentShader='uniform float overture;varying vec3 foundry;\n'+s.fragmentShader.replace(hook,etch+hook)
     }
   }
 }
 function set(t){
   veil.visible=t>0&&t<1.72
   clock.value=t>=.9&&t<6.31?t:0
   veilClock.value=t
 }
 return {mount,set,dispose(){shape.dispose();veil.material.dispose()}}
}