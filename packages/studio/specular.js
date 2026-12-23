// Local glossy reflections. Trace the current frame in reciprocal depth,
// then the depth panorama if the ray exits the view. Filter only during a still.
// Both sources share a surveyed, box-projected room capture as the baseline.
// All distances in metres. Work in scene-linear radiance, before bloom.
import * as T from './vendor/three.module.js'
import {probeUniforms,probeDepthUniforms,probeGLSL} from './capture.js'
import {blueNoise,momentFilter} from './moments.js'
import {lustreGLSL} from './lustre.js'

// Reuse the visibility pass needed by the horizon integrator. Store a
// view-space octahedral normal, roughness and material ID in attachment 1.
// The first attachment retains the original 24-bit depth format.
export function depthSurface(mrt){
 const cast=new T.ShaderMaterial({side:T.DoubleSide,
   defines:mrt?{REFLECT_SURFACE:1}:{},
   vertexShader:`
   #include <skinning_pars_vertex>
   #ifdef REFLECT_SURFACE
    attribute float kind;
    varying vec3 castNormal,localPoint;
    varying float castKind;
   #endif
   void main(){
    #include <skinbase_vertex>
    #ifdef REFLECT_SURFACE
     #include <beginnormal_vertex>
     #include <skinnormal_vertex>
     #include <defaultnormal_vertex>
     castNormal=transformedNormal;
     localPoint=position;
     castKind=kind;
    #endif
    #include <begin_vertex>
    #include <skinning_vertex>
    vec4 vert=vec4(transformed,1.);
    #ifdef USE_INSTANCING
     vert=instanceMatrix*vert;
    #endif
    gl_Position=projectionMatrix*modelViewMatrix*vert;
   }`,
   fragmentShader:`
   #ifdef REFLECT_SURFACE
    varying vec3 castNormal,localPoint;
    varying float castKind;
    layout(location=1) out highp vec4 surfaceData;
    ${lustreGLSL}
   #endif
   void main(){
     float z=floor(gl_FragCoord.z*16777215.+.5);
     gl_FragColor=vec4(floor(z/65536.),floor(mod(z,65536.)/256.),mod(z,256.),255.)/255.;
     #ifdef REFLECT_SURFACE
      vec3 n=(gl_FrontFacing?1.:-1.)*castNormal;
      n*=inversesqrt(max(1.e-12,dot(n,n)));
      vec2 oct=n.xy/max(.00001,dot(vec3(1.),abs(n)));
      if(n.z<0.)oct=(1.-abs(oct.yx))*mix(vec2(-1.),vec2(1.),step(vec2(0.),oct));
      float k=floor(castKind+.5);
      float r=resolveRoughness(surfaceGloss(k,0.),k,n,localPoint,0.);
      surfaceData=vec4(.5+.5*oct,r,k/255.);
     #endif
   }`})
 cast.defaultAttributeValues.kind=[0]
 return cast
}

const shared=`
 uniform highp sampler2D zFront;
 uniform mat4 clipToEye;
 float eyeDistance(vec2 uv){
   float z=dot(texture2D(zFront,uv).rgb,vec3(65536.,256.,1.))*(255./16777215.);
   return 1./max(.00004,clipToEye[2].w*(2.*z-1.)+clipToEye[3].w);
 }
`
// Each texel encloses the distance interval of a 2x2 block. Fetch exactly
// four parents, replicating the final sample of an odd row or column.
const reduce=shared+`
 uniform highp sampler2D parentLevel;
 uniform float bottom;
 vec2 distanceRange(ivec2 p){
   vec2 r=vec2(0.);
   if(bottom<.5){
     ivec2 q=min(p,textureSize(parentLevel,0)-1);
     r=texelFetch(parentLevel,q,0).rg;
   }else{
     vec2 sz=vec2(textureSize(zFront,0));
     r=vec2(eyeDistance(min(vec2(p)+.5,sz-.5)/sz));
   }
   return r;
 }
 void main(){
   ivec2 base=ivec2(gl_FragCoord.xy)*2;
   vec2 a=distanceRange(base),b=distanceRange(base+ivec2(1,0));
   vec2 c=distanceRange(base+ivec2(0,1)),d=distanceRange(base+ivec2(1));
   gl_FragColor=vec4(min(min(a.x,b.x),min(c.x,d.x)),max(max(a.y,b.y),max(c.y,d.y)),0.,1.);
 }`
const trace=shared+probeGLSL+lustreGLSL+`
 uniform highp sampler2D frameTex,normalTex,p2,p4,p8,p16,p32;
 uniform highp sampler2D rankTex;
 uniform highp samplerCube traceDepth;
 uniform vec2 traceClip,extentPx;
 uniform mat4 eyeToClip,eyeToWorld;
 uniform vec3 traceOrigin;
 uniform float phase;
 uniform int budget;
 uniform bool grandHall;
 vec3 decodeNormal(vec4 m){
    vec2 p=2.*m.rg-1.;
    vec3 v=vec3(p,1.-abs(p.x)-abs(p.y));
    float t=max(0.,-v.z);
    v.xy+=mix(vec2(t),vec2(-t),step(vec2(0.),v.xy));
    return normalize(v);
 }
 vec2 interval(ivec2 cell,int mip){
    vec2 r=vec2(0.);
    if(mip==5)r=texelFetch(p32,cell,0).rg;
    else if(mip==4)r=texelFetch(p16,cell,0).rg;
    else if(mip==3)r=texelFetch(p8,cell,0).rg;
    else if(mip==2)r=texelFetch(p4,cell,0).rg;
    else if(mip==1)r=texelFetch(p2,cell,0).rg;
    else r=vec2(eyeDistance((vec2(cell)+.5)/extentPx));
    return r;
 }
 vec3 localGloss(vec2 uv,vec2 footprint){
    vec3 sum=texture2D(frameTex,uv).rgb*2.;
    vec2 offset=footprint*vec2(.92388,.38268);
    sum+=texture2D(frameTex,uv+offset).rgb+texture2D(frameTex,uv-offset).rgb;
    offset=footprint*vec2(-.38268,.92388);
    sum+=texture2D(frameTex,uv+offset).rgb+texture2D(frameTex,uv-offset).rgb;
    return sum*(1./6.);
 }
 // Walk exact cell boundaries. In screen space inverse distance is
 // affine along the ray, including asymmetric pan and sub-pixel jitter.
 vec4 screenRay(vec3 origin,vec3 dir,float rough){
    float range=dir.z>.0001?min(17.,(-.061-origin.z)/dir.z):17.;
    if(range<.03)return vec4(0.);
    vec3 endPoint=origin+dir*range;
    vec4 a=eyeToClip*vec4(origin,1.),b=eyeToClip*vec4(endPoint,1.);
    vec2 start=(a.xy/a.w*.5+.5)*extentPx;
    vec2 travel=(b.xy/b.w*.5+.5)*extentPx-start;
    float pixels=max(abs(travel.x),abs(travel.y));
    if(pixels<2.)return vec4(0.);
    vec2 delta=travel/pixels;
    vec2 velocity=mix(vec2(-1.),vec2(1.),step(vec2(0.),delta))/max(abs(delta),vec2(.000001));
    float z0=1./a.w,dz=(1./b.w-z0)/pixels;
    float t=1.65;
    int level=1;
    for(int i=0;i<budget;i++){
       if(t>=pixels)break;
       vec2 at=start+delta*t;
       if(any(lessThan(at,vec2(0.)))||any(greaterThanEqual(at,extentPx)))break;
       float width=exp2(float(level));
       vec2 cell=floor(at/width);
       vec2 edge=width*(cell+step(vec2(0.),delta));
       vec2 dist=(edge-at)*velocity;
       float nextT=min(pixels,t+max(.001,min(dist.x,dist.y)));
       vec2 ray=1./(z0+dz*vec2(t,nextT));
       vec2 layer=interval(ivec2(cell),level);
       float eps=.001+max(ray.x,ray.y)*.0013;
       float thick=.016+min(.103,.0065*layer.x);
       if(min(ray.x,ray.y)<=layer.y+thick+eps&&max(ray.x,ray.y)>=layer.x-eps){
          if(level>0){level--;continue;}
          vec2 uv=(cell+.5)/extentPx;
          vec3 hitN=decodeNormal(texture2D(normalTex,uv));
          float angular=smoothstep(.04,.36,-dot(hitN,dir));
          float separation=length(gl_FragCoord.xy-cell-.5);
          float behind=min(ray.x,ray.y)-layer.x;
          if(angular>.0&&behind<thick&&separation>2.7){
             vec2 edgeFade=min(uv,1.-uv);
             float w=smoothstep(.0,.063,min(edgeFade.x,edgeFade.y));
             w*=angular*smoothstep(2.7,10.,separation)*(1.-smoothstep(.32,1.,behind/thick));
             float cone=clamp(separation*rough*rough*.18,.48,6.3);
             if(w>.018)return vec4(localGloss(uv,cone/extentPx),w);
          }
       }
       t=nextT+.006;
       level=min(level+1,5);
    }
    return vec4(0.);
 }
 // Probe depth encodes the distance on the active face's major axis.
 // Intersect the ray with the captured first surface, not a wall at a
 // fixed radius. Reject depth discontinuities and unobserved space.
 float excess(vec3 point){
    vec3 v=abs(point);
    float major=max(v.x,max(v.y,v.z));
    if(major<.001)return -traceClip.y;
    float z=textureLod(traceDepth,point,0.).x;
    float farD=traceClip.y,nearD=traceClip.x;
    return major-nearD*farD/(farD-z*(farD-nearD));
 }
 vec4 outsideRay(vec3 p,vec3 d,float rough){
    vec3 x=p-traceOrigin;
    float lo=.018;
    float g=excess(x+d*lo);
    for(int j=0;j<13;j++){
       float hi=lo*1.46+.075;
       vec3 point=x+d*hi;
       float gap=excess(point);
       if(g<-.007&&gap>=0.){
          for(int i=0;i<5;i++){
             float mid=.5*(lo+hi);
             if(excess(x+d*mid)<0.)lo=mid;else hi=mid;
          }
          vec3 h=x+d*hi;
          float error=abs(excess(h));
          float footprint=.012+.014*length(h)+.006*hi;
          float w=(1.-smoothstep(footprint,footprint*2.2,error))*smoothstep(.025,.16,hi);
          float cone=max(.004,rough*rough*.42*hi/max(length(h),.15));
          if(w>.05&&dot(h,h)>.0036)
             return vec4(textureLod(probeCube,h,clamp(log2(cone*probeSize),.1,5.)).rgb,w);
          return vec4(0.);
       }
       lo=hi;g=gap;
       if(lo>=24.)break;
    }
    return vec4(0.);
 }

 // Bounded low-discrepancy jitter on the central glossy lobe. The eight
 // settled samples use distinct azimuths. First draw stays deterministic.
 vec3 scatter(vec3 R, float rough){
    if(phase<.5)return R;
    vec3 u=normalize(abs(R.z)<.9?cross(R,vec3(0.,0.,1.)):cross(R,vec3(0.,1.,0.)));
    ivec2 px=ivec2(gl_FragCoord.xy);
    float rotate=(texelFetch(rankTex,px&ivec2(63),0).r*255.+.5)/256.;
    float radial=(texelFetch(rankTex,(px+ivec2(35,47))&ivec2(63),0).r*255.+.5)/256.;
    float angle=6.2831853*fract(rotate+.381966*phase);
    // In the Grand Hall both localGloss and outsideRay already filter
    // the roughness footprint. A second full cone just at rest smears
    // glints. Sample within half a camera pixel at the optical axis.
    float spread=.36*rough*rough;
    if(grandHall)spread=min(spread,1./(extentPx.y*eyeToClip[1][1]));
    float radius=spread*sqrt(fract(radial+.375*phase));
    return normalize(R+radius*(cos(angle)*u+sin(angle)*cross(R,u)));
 }
 void main(){
   vec4 frame=texture2D(frameTex,st);
   gl_FragColor=frame;
   vec4 data=texture2D(normalTex,st);
   float k=floor(255.*data.a+.5);
   // Timber floors are better served by the geometrically exact plane.
   // Keep drawn cloth, painted walls and translucent panes out of tracing.
   if(!(k==1.||k==2.||k==3.||k==8.||k==9.||k==15.||k==16.)||data.b>=.495||frame.a<.95)return;
   float z=eyeDistance(st);
   // The Room lens orbits at about 60 m. A fixed eye-depth cutoff
   // removed the timber reflections even on a close crop of the hall.
   // Only extend the search for wood, within the single-room pass.
   bool varnished=grandHall&&(k==1.||k==2.);
   if(z>(varnished?94.:38.)||z<.051)return;
   vec3 n=decodeNormal(data);
   vec3 P=(clipToEye*vec4(2.*st-1.,0.,1.)).xyz*z;
   vec3 V=-normalize(P);
   float nv=dot(V,n);
   if(nv<.023)return;
   vec3 R=reflect(-V,n);
   // Match the finer polish on flat wall timber. Preserve the larger
   // footprint of a rolled moulding recorded in the normal attachment.
   float rough=varnished?max(.215,data.b-.145*(1.-smoothstep(.36,.44,data.b))):data.b;
   vec3 d=scatter(R,rough);
   vec3 bias=P+n*(.0028+z*.00065);
   vec4 hit=screenRay(bias,d,rough);
   vec3 p=(eyeToWorld*vec4(P,1.)).xyz;
   vec3 ray=mat3(eyeToWorld)*R;
   vec3 base=roomRadiance(p,ray,rough);
   vec3 result=base;
   if(hit.a<.985){
      vec4 off=outsideRay((eyeToWorld*vec4(bias,1.)).xyz,mat3(eyeToWorld)*d,rough);
      result=mix(base,off.rgb,off.a*.73);
   }
   result=mix(result,hit.rgb,hit.a);
   bool metal=k==3.||k==9.||k==16.;
   vec3 tint=k==3.?vec3(.53,.322,.122):k==9.?vec3(.28,.17,.08):k==16.?vec3(.73,.72,.68):vec3(lustreDielectric(k));
   vec3 F=lustreFresnel(tint,nv,rough);
   float weight=(metal?.52:.68)*(1.-smoothstep(.29,.495,data.b));
   // Only replace captured energy. Avoid double-counting the same
   // luminaires, and cap outliers on narrow subpixel highlights.
   vec3 delta=clamp(result-base,-frame.rgb*.42/max(vec3(.015),F),vec3(2.8));
   gl_FragColor.rgb=max(vec3(0.),frame.rgb+F*weight*delta);
 }
`
export {trace,reduce}

export function reflectionPass(gl,fs,flat,mesh,pass){
 const pyramid=Array.from({length:5},()=>new T.WebGLRenderTarget(1,1,{
    type:T.HalfFloatType,format:T.RGFormat,depthBuffer:false,
    minFilter:T.NearestFilter,magFilter:T.NearestFilter
 }))
 const output=new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,depthBuffer:false})
 const shared={zFront:{value:null},clipToEye:{value:new T.Matrix4()}}
 const down=pass({...shared,parentLevel:{value:null},bottom:{value:1}},reduce)
 const u={...shared,...probeUniforms,...probeDepthUniforms,
    grandHall:{value:false},frameTex:{value:null},normalTex:{value:null},extentPx:{value:new T.Vector2()},
    eyeToClip:{value:new T.Matrix4()},eyeToWorld:{value:new T.Matrix4()},
    rankTex:{value:blueNoise()},phase:{value:0},budget:{value:44},
    ...Object.fromEntries(pyramid.map((t,i)=>['p'+(2**(i+1)),{value:t.texture}]))
 }
 const ray=pass(u,trace)
 const denoise=momentFilter(gl,fs,flat,mesh,pass)
 function reflectFrame(source,cam,depth,sample,hall=false){
    let w=source.width,h=source.height
    if(!depth?.textures?.[1]||!u.probeReady.value||!u.traceDepth.value||depth.width!==w||depth.height!==h){
       denoise(null)
       return source
    }
    u.extentPx.value.set(w,h)
    u.phase.value=sample
    u.grandHall.value=hall
    // A 4K ray to the opposite side of the room traverses more cells.
    u.budget.value=Math.min(88,Math.max(hall||sample?54:36,Math.ceil(Math.max(w,h)/64)+12))
    u.zFront.value=depth.texture
    u.clipToEye.value.copy(cam.projectionMatrixInverse)
    u.eyeToWorld.value.copy(cam.matrixWorld)
    u.eyeToClip.value.copy(cam.projectionMatrix)
    u.normalTex.value=depth.textures[1]
    u.frameTex.value=source.texture
    output.setSize(w,h)
    const old=mesh.material,prior=gl.getRenderTarget(),face=gl.getActiveCubeFace?.()??0,mip=gl.getActiveMipmapLevel?.()??0
    try{
      mesh.material=down
      let prev=depth
      for(const level of pyramid){
         down.uniforms.parentLevel.value=prev.texture
         down.uniforms.bottom.value=Number(prev===depth)
         w=Math.ceil(w/2);h=Math.ceil(h/2)
         level.setSize(w,h)
         gl.setRenderTarget(level);gl.render(fs,flat)
         prev=level
      }
      mesh.material=ray
      gl.setRenderTarget(output);gl.render(fs,flat)
      denoise(source,cam,depth,sample,output)
      return output
    }finally{
      mesh.material=old
      gl.setRenderTarget(prior,face,mip)
    }
 }
 reflectFrame.release=()=>{
   denoise.release()
   output.setSize(1,1)
   for(const level of pyramid)level.setSize(1,1)
 }
 return reflectFrame
}
