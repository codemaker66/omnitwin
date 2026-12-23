// The 64 x 64 rank image was generated offline by toroidal void-and-cluster.
// Independent circular shifts choose angle and radial stratum. The texture
// stays in R8 data space and uses integer pixel coordinates, even for exports.
import * as T from './vendor/three.module.js'
const ranks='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'
export function blueNoise(){
 const bytes=Uint8Array.from(atob(ranks),c=>c.charCodeAt(0))
 const noise=new T.DataTexture(bytes,64,64,T.RedFormat)
 noise.magFilter=noise.minFilter=T.NearestFilter
 noise.needsUpdate=true
 return noise
}

// Store moments of the *change* due to traced glossy rays in scene-linear
// units. A still sequence has subpixel jitter only. The live camera never
// inherits these samples. Keep temporal statistics separate from the colour
// that the film integrates so an early ray never gets counted twice.
const common=`
 uniform highp sampler2D surfaceTex,layerTex,originalTex;
 uniform mat4 inverseLens;
 uniform vec2 imageExtent;
 vec3 directionAt(vec2 xy){
   return (inverseLens*vec4(2.*xy/imageExtent-1.,0.,1.)).xyz;
 }
 float distanceAt(ivec2 q){
   float z=dot(texelFetch(layerTex,q,0).rgb,vec3(65536.,256.,1.))*(255./16777215.);
   return 1./max(.00004,inverseLens[2].w*(2.*z-1.)+inverseLens[3].w);
 }
 vec3 unpackN(vec2 oct){
   vec2 p=2.*oct-1.;
   vec3 v=vec3(p,1.-abs(p.x)-abs(p.y));
   float t=max(0.,-v.z);
   v.xy+=mix(vec2(t),vec2(-t),step(vec2(0.),v.xy));
   return normalize(v);
 }
 float label(vec4 d){return floor(255.*d.a+.5);}
 bool glossy(vec4 d){
   float k=label(d);
   return d.b>.2&&d.b<.495&&(k==1.||k==2.||k==3.||k==8.||k==9.||k==15.||k==16.);
 }
 // Two 11-bit integers fit exactly in the two half-float lanes. The high
 // bits contain material and count, the low bits hold the quantized normal.
 vec3 summaryN(vec4 a){return unpackN(mod(a.zw,128.)/127.);}
 float surfaceId(vec4 a){return 1.+floor(a.z/128.);}
 float countOf(vec4 a){return floor(a.w/128.);}
 bool samePlane(vec3 n,vec3 p,vec3 other,float depth){
   return abs(p.z-other.z)<.065*depth&&abs(dot(other-p,n))<.0016+.0018*depth;
 }
`

export const updateMoments=common+`
 uniform highp sampler2D tracedTex,lastColour,lastGuide;
 uniform float reuse;
 layout(location=1) out highp vec4 guideOut;
 void main(){
   gl_FragColor=vec4(0.);
   guideOut=vec4(0.);
   ivec2 cell=ivec2(gl_FragCoord.xy),q=cell*2;
   if(any(greaterThanEqual(q+ivec2(1),ivec2(imageExtent))))return;
   vec4 anchor=texelFetch(surfaceTex,q,0);
   if(!glossy(anchor))return;
   float z=distanceAt(q);
   if(z<.051||z>38.)return;
   vec3 n=unpackN(anchor.rg),point=directionAt(vec2(q)+.5)*z;
   vec3 colour=vec3(0.);
   float meanZ=0.;
   // Mixed cells near a silhouette are deliberately left untouched.
   for(int i=0;i<4;i++){
     ivec2 p=q+ivec2(i&1,i>>1);
     vec4 d=texelFetch(surfaceTex,p,0);
     vec4 base=texelFetch(originalTex,p,0);
     if(d.a!=anchor.a||d.b<=.2||d.b>=.495||abs(d.b-anchor.b)>.045||base.a<.95)return;
     float depth=distanceAt(p);
     vec3 v=directionAt(vec2(p)+.5);
     vec3 m=unpackN(d.rg);
     if(dot(m,n)<.998||dot(m,-normalize(v))<.023||!samePlane(n,point,v*depth,z))return;
     colour+=texelFetch(tracedTex,p,0).rgb-base.rgb;
     meanZ+=depth;
   }
   meanZ*=.25;
   colour*=.25;
   float mean=dot(colour,vec3(.2126,.7152,.0722));
   float variance=0.,age=1.;
   if(reuse>.5){
     vec4 h=texelFetch(lastGuide,cell,0);
     if(countOf(h)>0.&&surfaceId(h)==label(anchor)&&abs(h.y-meanZ)<.001+.017*meanZ&&dot(n,summaryN(h))>.997){
        float previous=texelFetch(lastColour,cell,0).a;
        float diff=mean-previous;
        age=min(8.,countOf(h)+1.);
        float a=1./age;
        mean=previous+diff*a;
        variance=(1.-a)*(h.x+a*diff*diff);
     }
   }
   gl_FragColor=vec4(colour,mean);
   guideOut=vec4(min(variance,64000.),meanZ,floor(.5+127.*anchor.rg)+128.*vec2(label(anchor)-1.,age));
 }`

export const filterMoments=common+`
 uniform highp sampler2D cellColour,cellGuide;
 void main(){
   ivec2 px=ivec2(gl_FragCoord.xy);
   vec4 surface=texelFetch(surfaceTex,px,0);
   if(!glossy(surface))discard;
   ivec2 cell=px/2;
   vec4 center=texelFetch(cellGuide,cell,0);
   float age=countOf(center);
   if(age<2.)discard;
   vec4 sum=texelFetch(cellColour,cell,0);
   // A 128-ray panel comparison found visible bias on mirror-like silver
   // at roughness .18. Leave narrow lobes to the native subpixel samples.
   float confidence=smoothstep(1.,4.,age)*smoothstep(.2,.285,surface.b);
   // Treat repeatable glints as detail. Variance is measured on the
   // temporal signal, never across the printed pattern in the base frame.
   float noise=center.x/(center.x+.000007+.008*sum.a*sum.a);
   float blend=.83*confidence*noise;
   if(blend<.012)discard;
   vec3 n=unpackN(surface.rg);
   float z=distanceAt(px);
   vec3 point=directionAt(gl_FragCoord.xy)*z;
   float mean=sum.a;
   float weight=1.;
   ivec2 toward=(px-cell*2)*2-1;
   for(int i=1;i<4;i++){
     ivec2 at=cell+toward*ivec2(i&1,i>>1);
     if(any(lessThan(at,ivec2(0)))||any(greaterThanEqual(at,textureSize(cellGuide,0))))continue;
     vec4 s=texelFetch(cellGuide,at,0);
     if(countOf(s)<2.||surfaceId(s)!=label(surface))continue;
     if(abs(texelFetch(surfaceTex,at*2,0).b-surface.b)>.045)continue;
     float alignment=dot(summaryN(s),n);
     if(alignment<.998||!samePlane(n,point,directionAt(vec2(at*2)+1.)*s.y,z))continue;
     vec4 sampleCell=texelFetch(cellColour,at,0);
     float gap=sampleCell.a-mean;
     float stop=.000013+(s.x+center.x)*2.;
     float a=(i==3?1./9.:1./3.)*smoothstep(.998,.9998,alignment)*stop/(stop+gap*gap);
     sum.rgb+=a*sampleCell.rgb;
     weight+=a;
   }
   vec4 frame=texelFetch(originalTex,px,0);
   // Source-over with destination alpha preserved. Both sides contain
   // the exact same base pixel. Only the additive ray correction changes.
   vec3 delta=max(-frame.rgb*.42,sum.rgb/weight);
   gl_FragColor=vec4(frame.rgb+delta,blend);
 }`

export function momentFilter(gl,fs,flat,mesh,pass){
 const make=()=>new T.WebGLRenderTarget(1,1,{count:2,type:T.HalfFloatType,
   minFilter:T.NearestFilter,magFilter:T.NearestFilter,depthBuffer:false})
 const history=[make(),make()]
 const u={surfaceTex:{value:null},layerTex:{value:null},originalTex:{value:null},
          imageExtent:{value:new T.Vector2()},inverseLens:{value:new T.Matrix4()}}
 const moments=pass({...u,tracedTex:{value:null},lastColour:{value:null},
                     lastGuide:{value:null},reuse:{value:0}},updateMoments)
 const filter=pass({...u,cellColour:{value:null},cellGuide:{value:null}},filterMoments)
 Object.assign(filter,{transparent:true,blending:T.CustomBlending,
    blendEquation:T.AddEquation,blendSrc:T.SrcAlphaFactor,blendDst:T.OneMinusSrcAlphaFactor,
    blendEquationAlpha:T.AddEquation,blendSrcAlpha:T.ZeroFactor,blendDstAlpha:T.OneFactor})
 let previous=0
 const pose=new T.Matrix4()
 gl.domElement?.addEventListener?.('webglcontextrestored',()=>{previous=0})
 function filterFrame(source,cam,depth,sample,output){
   const before=previous
   previous=0
   if(!sample||sample>8||!source||!output)return
   const w=source.width,h=source.height
   const same=before===sample-1&&before!==0&&pose.equals(cam.matrixWorld)&&
              u.imageExtent.value.x===w&&u.imageExtent.value.y===h
   pose.copy(cam.matrixWorld)
   u.imageExtent.value.set(w,h)
   u.inverseLens.value.copy(cam.projectionMatrixInverse)
   u.surfaceTex.value=depth.textures[1]
   u.layerTex.value=depth.texture
   u.originalTex.value=source.texture
   const dest=history[sample&1],last=history[1-(sample&1)]
   dest.setSize(Math.ceil(w/2),Math.ceil(h/2))
   const m=moments.uniforms
   m.tracedTex.value=output.texture
   m.reuse.value=Number(same)
   m.lastColour.value=same?last.textures[0]:null
   m.lastGuide.value=same?last.textures[1]:null
   const clear=gl.autoClear
   try{
     mesh.material=moments
     gl.setRenderTarget(dest);gl.render(fs,flat)
     if(same){
       // Source and destination are distinct for both passes. Only the
       // hardware blend operation reads the existing output colour.
       filter.uniforms.cellColour.value=dest.textures[0]
       filter.uniforms.cellGuide.value=dest.textures[1]
       mesh.material=filter
       gl.autoClear=false
       gl.setRenderTarget(output);gl.render(fs,flat)
     }
     previous=sample
   }finally{gl.autoClear=clear}
 }
 filterFrame.release=()=>{
   previous=0
   for(const target of history)target.setSize(1,1)
 }
 return filterFrame
}
