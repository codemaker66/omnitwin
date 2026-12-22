import {hallGrade,hallGradeGLSL} from './hallGrade.js'
import {reflectionPass} from './specular.js'
// Linear HDR colour and lens scatter. Render at the requested pixel dimensions.
// The bloom chain operates in scene radiance before the display transform.
import * as T from './vendor/three.module.js'
// Colour and depth must support the same coverage count. Query once per
// context. Some ANGLE devices expose 4 samples and no 2-sample mode.
function cameraSamples(gl,floating,compact){
 const context=gl.getContext()
 const counts=format=>Array.from(context.getInternalformatParameter(context.RENDERBUFFER,format,context.SAMPLES)??[])
 const depth=counts(context.DEPTH_COMPONENT24)
 const colour=counts(floating?context.RGBA16F:context.RGBA8)
 const common=colour.filter(n=>n>=2&&n<=4&&n<=gl.capabilities.maxSamples&&depth.includes(n))
 return compact&&common.includes(2)?2:Math.max(0,...common)
}

export function lens(gl,software=false,compact=false,dealLook={value:0},dealCue={value:1}){
 const floating=gl.extensions.has('EXT_color_buffer_float')
 const target=(samples=0)=>new T.WebGLRenderTarget(1,1,{
   type:floating?T.HalfFloatType:T.UnsignedByteType,depthBuffer:!!samples,
   minFilter:T.LinearFilter,magFilter:T.LinearFilter,samples})
 // Lower pixel budgets still need coverage of subpixel chair rails and
 // mouldings. Keep AA on the geometry, before the linear HDR resolve.
 const samples=cameraSamples(gl,floating,software||compact)
 const cameraTarget=()=>Object.assign(target(samples),{
   depthBuffer:true,resolveDepthBuffer:false,resolveStencilBuffer:false,
   storeMultisampledDepthBuffer:false,storeMultisampledColorBuffer:false})
 const raw=cameraTarget(),motion=cameraTarget()
 const levels=[target(),target(),target(),target(),target()]
 const fs=new T.Scene(), flat=new T.OrthographicCamera(-1,1,1,-1,0,2)
 const tri=new T.BufferGeometry()
 tri.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3))
 const pixel=new T.Vector2(),grade={value:0},interior={value:0}
 const mesh=new T.Mesh(tri);mesh.frustumCulled=false;fs.add(mesh)
 const pass=(uniforms,body)=>new T.ShaderMaterial({
 uniforms,depthTest:false,depthWrite:false,toneMapped:false,
 vertexShader:`varying vec2 st;void main(){st=position.xy*.5+.5;gl_Position=vec4(position,1.);}`,
 fragmentShader:'varying vec2 st;\n'+body})
 // Hold only the departing camera pass. WebGL allocates its attachments on
 // first use. Keep a single depth buffer so solid surfaces occlude the ink.
 const departure=target()
 departure.depthBuffer=true
 let captured=false
 const dissolvePass=pass({frame:{value:departure.texture}},`
 uniform sampler2D frame;
 void main(){gl_FragColor=texture2D(frame,st);}`)
 // Give coverage exactly the same weight as premultiplied scene radiance.
 Object.assign(dissolvePass,{name:'Room dissolve',blending:T.CustomBlending,
   blendSrc:T.ConstantAlphaFactor,blendDst:T.OneMinusConstantAlphaFactor})
 function releaseDeparture(){
   captured=false
   departure.setSize(1,1)
 }
 // A soft highlight gate keeps fine crystal glints while rejecting the
 // wardrobe and walls. Alpha carries log luminance through the same pyramid.
 // Four EV either side of middle grey fit even the SDR fallback.
 const reflectionPrograms=[]
 const reflect=floating&&!software&&!compact?reflectionPass(gl,fs,flat,mesh,(u,body)=>{
   const material=pass(u,body)
   reflectionPrograms.push(material)
   return material
 }):null
 const pre=pass({frame:{value:null},delta:{value:new T.Vector2()},first:{value:0}},`
 uniform sampler2D frame;
 uniform vec2 delta;
 uniform float first;
 vec4 box(vec2 dir){
   vec4 v=texture2D(frame,st+dir*delta);
   if(first<.5)return v;
   vec3 rgb=max(vec3(0.),v.rgb);
   float meter=clamp(.5+.125*log2((.001+dot(rgb,vec3(.2126,.7152,.0722)))/.18),0.,1.);
   float y=dot(rgb,vec3(.28,.59,.13));
   float knee=clamp(y-.38,0.,.6);
   float spill=max(y-.68,knee*knee/1.2);
   // Compress pathological peak samples so they cannot paint a square firefly.
   vec3 glow=rgb*spill/(y+.52);
   return vec4(glow*(18./(18.+max(glow.r,max(glow.g,glow.b)))),meter);
 }
 void main(){
   vec4 a=box(vec2(-.65,-.65))+box(vec2(.65,-.65))+box(vec2(-.65,.65))+box(vec2(.65,.65));
   vec4 b=box(vec2(-1.46,0))+box(vec2(1.46,0))+box(vec2(0,1.46))+box(vec2(0,-1.46));
   gl_FragColor=a*.15+b*.072+box(vec2(0.))*.112;
 }`)
 const sensor={value:new T.Vector4()}, sourceStep={value:new T.Vector2()}, wb={value:new T.Vector3()}
 const final=pass({exterior:{value:0},hallLUT:{value:hallGrade},isHall:{value:0},dealLook,dealCue,sensor,sourceStep,wb,toneMappingExposure:{value:1},mode:{value:0},quality:{value:0},
   distanceMap:{value:null},clip:{value:new T.Vector2()},frame:{value:raw.texture},pixel:{value:pixel},grade,interior,
 ...Object.fromEntries(levels.map((a,i)=>['b'+i,{value:a.texture}]))},`
 #include <tonemapping_pars_fragment>
 ${hallGradeGLSL}
 uniform float isHall,dealLook,dealCue;
 uniform sampler2D frame,b0,b1,b2,b3,b4;
 uniform vec2 pixel,clip,sourceStep;
 uniform highp sampler2D distanceMap;
 uniform vec4 sensor;
 uniform vec3 wb;
 uniform float exterior,grade,interior,quality,mode;
 const vec3 Y=vec3(.2126,.7152,.0722);
 float eyeZ(vec2 pos){
   float z=dot(textureLod(distanceMap,pos,0.).rgb,vec3(65536.,256.,1.)*(255./16777215.));
   return clip.x*clip.y/(clip.y-z*(clip.y-clip.x));
 }
 // Signed radius in display pixels for a thin lens. Positive is behind
 // focus, negative is in front. Depth is measured on the optical axis.
 float radiusAt(float dist){return sensor.y*(1.-sensor.x/dist);}
 vec3 portrait(vec3 centre,float radius){
   float reach=min(abs(radius),24.);
   if(reach<.54)return centre;
   // Golden-angle disk, rotated per sample during stationary integration.
   // Reject objects that are closer and whose blurred circle cannot reach
   // this pixel. Limit under-sampled glints under large defocus.
   vec2 axis=vec2(cos(sensor.w),sin(sensor.w));
   vec3 sum=centre;
   float weight=1.;
   int steps=reach<2.8?12:(reach<7.?24:40);
   for(int tap=0;tap<40;tap++){
     if(tap>=steps)break;
     axis=mat2(-.737369,.67549,-.67549,-.737369)*axis;
     float r=reach*sqrt((float(tap)+.66)/float(steps));
     vec2 pos=st+sourceStep*axis*r;
     float adjacent=radiusAt(eyeZ(pos));
     float overlap=smoothstep(r-.84,r+.18,abs(adjacent));
     float nearMask=1.-smoothstep(-.5,.5,radius);
     float amount=mix(overlap,1.,nearMask*smoothstep(-.35,.55,adjacent-radius));
     vec3 rgb=textureLod(frame,pos,0.).rgb;
     sum+=rgb*amount;weight+=amount;
   }
   return mix(centre,sum/weight,smoothstep(.54,1.3,reach));
 }
 // Native movement needs only a short edge pass. Direction and
 // contrast come from perceptual luminance and coverage, but the actual
 // samples and interpolation stay premultiplied linear HDR.
 float signal(vec4 a){return sqrt(max(0.,dot(a.rgb,Y)+a.a*.11));}
 // Resolve the Hall and the moving reveal through the same edge filter.
 // Reserve lens blur for shots that actually have an aperture and focus plane.
 vec4 resolveFrame(vec4 c){
   vec2 x=vec2(sourceStep.x,0.),y=vec2(0.,sourceStep.y);
   vec4 n=texture2D(frame,st+y),s=texture2D(frame,st-y);
   vec4 e=texture2D(frame,st+x),w=texture2D(frame,st-x);
   vec4 lo=min(c,min(min(n,s),min(e,w))),hi=max(c,max(max(n,s),max(e,w)));
   if(hi.a<=0.)return c;
   float high=signal(hi),low=signal(lo),span=high-low;
   // A local envelope prevents overshoot on white linen and brass.
   float gain=mix(.14,.32,quality)*(1.-smoothstep(.12,.62,span/(.06+high)));
   vec4 sharpened=clamp(c+(c-(n+s+e+w)*.25)*gain,lo,hi);
   sharpened.a=c.a;
   if(quality<.25||span<max(.028,high*.087))return sharpened;
   vec2 tangent=vec2(signal(s)-signal(n),signal(e)-signal(w));
   float mag=length(tangent);
   if(mag<span*.085)return c;
   vec2 axis=tangent*sourceStep/mag;
   vec4 a=(textureLod(frame,st+.45*axis,0.)+textureLod(frame,st-.45*axis,0.))*.5;
   // After MSAA, restrict cleanup to subpixel distances along the edge.
   // Only the fallback needs the wider reconstruction kernel.
   if(quality<.75)return mix(c,a,.54*smoothstep(.09,.42,span/(.05+high)));
   vec4 b=(textureLod(frame,st+1.18*axis,0.)+textureLod(frame,st-1.18*axis,0.))*.5;
   vec4 aa=mix(a,b,.37*(1.-smoothstep(.24,.7,abs(signal(b)-signal(c))/span)));
   return mix(sharpened,clamp(aa,lo,hi),.57*smoothstep(.07,.28,span/(.05+high)));
 }
 // A differentiated shoulder carries deep timber and bright enamel in the
 // same frame. Unlike a per-channel clamp this preserves the hue of gold
 // before the shoulder gradually desaturates near-white emitters.
 vec3 printCurve(vec3 rgb){
   float peak=max(rgb.r,max(rgb.g,rgb.b));
   float w=max(peak-.545,0.);
   float top=.545+.455*w/(w+.455);
   if(w>0.)rgb*=top/peak;
   rgb=mix(rgb,vec3(top),.89*w/(3.25+w));
   return mix(vec3(dot(rgb,Y)),rgb,.974);
 }
 vec3 spread(sampler2D tex, float radius){
   vec2 q=pixel*radius;
   vec3 total=texture2D(tex,st+q).rgb+texture2D(tex,st-q).rgb;
   total+=texture2D(tex,st+q*vec2(1,-1)).rgb+texture2D(tex,st+q*vec2(-1,1)).rgb;
   return total*.25;
 }
 float meter(){
   // Soft centre-weighted meter with limited travel. A room must still go
   // dark when lights are switched off. No GPU readback or history trails.
   float mid=texture2D(b4,vec2(.5)).a;
   vec2 o=vec2(.19,.14);
   float avg=(texture2D(b4,vec2(.5)+o).a+texture2D(b4,vec2(.5)-o).a+
     texture2D(b4,vec2(.5)+o*vec2(-1,1)).a+texture2D(b4,vec2(.5)+o*vec2(1,-1)).a)*.25;
   avg=mix(avg,mid,.16);
   float nearby=texture2D(b4,st).a;
   return exp2(sensor.z*(clamp((.396-avg)*.97,-.29,.22)+clamp((avg-nearby)*.27,-.115,.092)));
 }
 #ifdef FINISH_INTEGRATION
 uniform highp sampler2D priorImage;
 uniform float sampleWeight;
 #endif
 void outputPixel(vec3 rgb,float coverage){
   #ifdef FINISH_INTEGRATION
   // The last subpixel sample goes straight to the display. Match the
   // half-float store of the old blend pass before converting to sRGB.
   vec4 sum=texelFetch(priorImage,ivec2(gl_FragCoord.xy),0)+vec4(rgb*coverage,coverage);
   sum.xy=unpackHalf2x16(packHalf2x16(sum.xy));
   sum.zw=unpackHalf2x16(packHalf2x16(sum.zw));
   gl_FragColor=vec4(sum.rgb/max(.00001,sum.a),clamp(sum.a*sampleWeight,0.,1.));
   #else
   gl_FragColor=vec4(rgb,coverage);
   #endif
   #include <colorspace_fragment>
   gl_FragColor.rgb*=gl_FragColor.a;
 }
 void main(){
   vec4 src=texture2D(frame,st);
   // Only moving edges can acquire coverage from neighbouring pixels.
   // Empty pixels still integrate any coverage from previous samples.
   if(quality<.5&&src.a<=0.){outputPixel(vec3(0.),0.);return;}
   float radius=0.;
   if(sensor.y>0.)radius=radiusAt(eyeZ(st));
   if(abs(radius)<.54)src=resolveFrame(src);
   if(src.a<=0.){outputPixel(vec3(0.),0.);return;}
   vec3 linear=src.rgb;
   if(abs(radius)>=.54)linear=portrait(linear,radius);
   // Redistribute existing HDR taps. The soft outer halo follows the
   // candle, crystal and chandelier silhouettes without adding a pass.
   float ceremony=dealLook*isHall;
   vec3 nearGlow=spread(b0,1.35)*.22+spread(b1,2.7)*.24;
   vec3 wideGlow=spread(b2,5.4)*.21+spread(b3,10.8)*.18+spread(b4,21.6)*.15;
   vec3 glow=nearGlow+wideGlow*(1.-.36*ceremony);
   vec3 lift=glow*(.076+interior*.184)*vec3(1.,.949,.895);
   float amber=clamp((glow.r-glow.b)/(.075+glow.r),0.,1.);
   // Warm emulsion scatter extends past the brighter, near-white core.
   // Use only radiance in this frame so that a lone wick or the advancing
   // cut can light the room with no history trails or extra render pass.
   float warmth=ceremony*(.48+.52*amber)*(1.-.49*smoothstep(.58,.92,st.y));
   vec3 halo=wideGlow/(1.+dot(wideGlow,Y)*.37);
   lift+=warmth*(nearGlow*vec3(.12,.052,.018)+halo*vec3(.18,.102,.034));
   float coverage=clamp(src.a,0.,1.);
   vec3 rgb=max(vec3(0.),linear/max(.0001,coverage)+lift);
   vec2 offset=st-.5;
   rgb*=mix(1.035,1.112-.737*dot(offset,offset),interior);
   rgb*=mix(vec3(.99,1.,1.012),vec3(1.0,.988,1.022),grade);
   // Exterior print. Maintain cool ambient detail under the cornices
   // while bringing the mineral highlights forward. Use the existing
   // linear buffer, so orbit, animation and captures take the same path.
   if(exterior>.5){
      float key=dot(rgb,vec3(.2126,.7152,.0722));
      float toe=1.-smoothstep(.018,.27,key);
      float field=dot(offset,offset);
      rgb*=mix(vec3(1.081,1.064,1.026),vec3(.894,.948,1.037),toe);
      // Cool shade and warmer, more directional sun. Weight by luminance
      // to avoid crushing black doors or clipping pale limestone.
      float daylightBand=smoothstep(.035,.37,key);
      rgb*=1.22-.51*field+.16*grade;
      rgb*=mix(vec3(.916,.951,.986),vec3(1.122,1.087,1.042),daylightBand);
      rgb=mix(vec3(dot(rgb,vec3(.2126,.7152,.0722))),rgb,1.054);
      rgb+=vec3(.0015,.0032,.0055)*toe;
      rgb+=glow*vec3(.055,.041,.029)*(.52+grade*.55);
   }
   rgb*=wb;
   if(sensor.z>.0)rgb*=meter();
   // Roll gently through black so dark timber retains texture.
   rgb*=rgb/(rgb+mix(.0055,.001,mode<.5?isHall:0.));
   if(isHall>0.&&mode<.5){
     // Display matching for the same HDR room under daylight and tungsten.
     vec3 balanced=rgb*mix(vec3(.547,.54,.705),vec3(1.14,1.265,1.695),grade);
     float lum=dot(balanced,vec3(.2126,.7152,.0722));
     // A soft toe preserves separation in the mahogany and dark silver.
     balanced=balanced*(1.+.235*grade*exp(-lum*11.));
     balanced+=vec3(.0026,.00187,.0035)*grade*min(1.,lum*650.);
     vec3 dye=balanced*vec3(1.,1.,1.06);
     vec3 hallPrint=hallAgX(mix(balanced,dye,.32*grade));
     if(isHall<1.){
       vec3 roomPrint=pow(max(vec3(0.),printCurve(rgb)),vec3(1.037+.015*interior));
       rgb=mix(roomPrint,hallPrint,isHall);
     }else rgb=hallPrint;
   }else if(mode>1.5)rgb=ACESFilmicToneMapping(rgb*.77);
   else if(mode>.5)rgb=AgXToneMapping(rgb*1.18);
   else rgb=pow(max(vec3(0.),printCurve(rgb)),vec3(1.037+.015*interior));
   if(ceremony>0.){
     // Keep the house-light cue in the lit wood and crystal. Use gains
     // only, so unlit surfaces stay black throughout the frame and the
     // ceiling and foreground cannot acquire a screen-space colour wash.
     float light=dot(rgb,Y);
     float lit=smoothstep(.35,.91,light);
     float honey=smoothstep(.041,.235,light)*(1.-smoothstep(.48,.87,light));
     vec3 dusk=mix(vec3(.68,.79,.87),vec3(.98,1.,.90),dealCue);
     vec3 timber=dusk+vec3(.11,.009,-.126)*honey*dealCue;
     vec3 tint=mix(timber,vec3(1.035,1.012,.97),lit);
     rgb=mix(rgb,mix(vec3(light),rgb,.92)*tint,ceremony);
   }
   outputPixel(rgb,coverage);
 }`)
 // Still cameras integrate an interleaved set of subpixel samples. Keep
 // highlights and alpha in linear half-float until the final screen transfer.
 const accumulation=target()
 const accumulate=new T.ShaderMaterial({
  uniforms:final.uniforms,vertexShader:final.vertexShader,fragmentShader:final.fragmentShader,
  transparent:true,depthTest:false,depthWrite:false,toneMapped:false,
  blending:T.CustomBlending,blendEquation:T.AddEquation,blendSrc:T.OneFactor,blendDst:T.OneFactor
 })
 const complete=new T.ShaderMaterial({
   defines:{FINISH_INTEGRATION:1},depthTest:false,depthWrite:false,toneMapped:false,
   uniforms:{...final.uniforms,priorImage:{value:null},sampleWeight:{value:1}},
   vertexShader:final.vertexShader,fragmentShader:final.fragmentShader
 })
 pre.name='Bloom and meter'
 final.name='Display'
 accumulate.name='Integrate'
 complete.name='Integrate and display'

 // WebGLRenderer chooses a different output transform for offscreen
 // programs. Schedule both variants without drawing or allocating a 4K target.
 let warming=null
 function warm(){
   if(!gl.compileAsync)return Promise.resolve()
   if(warming)return warming
   const saved=gl.getRenderTarget(),face=gl.getActiveCubeFace?.()??0,mip=gl.getActiveMipmapLevel?.()??0
   const scratch=target()
   const compile=materials=>gl.compileAsync(new T.Mesh(tri,materials),flat,fs)
   try{
     gl.setRenderTarget(scratch)
     const linear=compile(floating&&!software?[pre,dissolvePass,accumulate,...reflectionPrograms]:[pre,dissolvePass])
     gl.setRenderTarget(null)
     const screen=compile(floating&&!software?[final,complete]:[final])
     warming=Promise.all([linear,screen]).then(()=>{},error=>{warming=null;throw error})
     return warming
   }finally{
     gl.setRenderTarget(saved,face,mip)
     scratch.dispose()
   }
 }
 // Begin at the device drawing-buffer cap. Step down only under load.
 // No readbacks, timer-query waits or per-frame reallocations.
 const tiers=Object.freeze(software?[285000,455000]:compact?[510000,820000,1160000,1770000,2550000]:[1050000,1900000,3230000,5100000,6553600,8294400])
 let tier=tiers.length-1,frames=0,slow=0,quick=0,cooldown=0
 let pixels=tiers[tier],history=null,integrated=0
 // Direct camera moves use the existing still target, including its MSAA
 // sample grid. Keep the adaptive target intact for animation and travel.
 let nativeMotion=false
 function setNativeMotion(active){nativeMotion=active}
 function budget(){
   if(nativeMotion){
     const {width,height}=raw,area=width*height
     return {pixels:area,tiers:[area],tier:0,width,height}
   }
   return {pixels,tiers,tier,width:motion.width,height:motion.height}
 }
 function setBudget(limit){
   if(nativeMotion||!Number.isFinite(limit)||limit<=0)return
   const cap=T.MathUtils.clamp(Math.round(limit),tiers[0],tiers[tiers.length-1])
   if(cap===pixels)return
   pixels=cap
   tier=tiers.reduce((best,n,i)=>Math.abs(n-cap)<Math.abs(tiers[best]-cap)?i:best,0)
   motionSize(raw.width,raw.height)
 }
 function pace(dt){
   if(nativeMotion||!dt||dt>.11){frames=slow=quick=0;return}
   if(cooldown){cooldown--;return}
   slow+=Number(dt>.0215);quick+=Number(dt<.015)
   if(++frames<48)return
   let level=tier
   if(slow>=8&&tier>0)level--
   if(quick>=42&&slow<=1&&tier<tiers.length-1&&motion.width<raw.width)level++
   if(level!==tier){
     setBudget(tiers[level]);cooldown=90
     if(new URLSearchParams(globalThis.location?.search).has('profile'))console.info('Motion target | '+motion.width+'x'+motion.height)
   }
   frames=slow=quick=0
 }
 function motionSize(w,h){
   // Reallocating the moving camera no longer touches still history.
   const k=Math.min(1,Math.sqrt(pixels/(w*h)))
   motion.setSize(Math.max(1,Math.round(w*k)),Math.max(1,Math.round(h*k)))
 }
 function endIntegration(){
   integrated=0
   history=null
   complete.uniforms.priorImage.value=null
 }
 // Dispose GPU attachments, leaving the target's dimensions, format and
 // coverage intact. Three will allocate them on the next actual draw.
 // An idle timeout can land between two samples of the same still.
 function releaseMotion(){
   motion.dispose()
   if(!history)accumulation.setSize(1,1)
 }
 function releaseIdle(){
   endIntegration()
   releaseDeparture()
   releaseMotion()
   reflect?.release()
   raw.dispose()
   for(const level of levels)level.dispose()
 }
 gl.domElement?.addEventListener?.('webglcontextrestored',()=>{warming=null;endIntegration();releaseDeparture()})
 function resize(w,h){
   releaseDeparture()
   endIntegration()
   if(w!==raw.width||h!==raw.height){
     accumulation.setSize(1,1)
     reflect?.release()
   }
   motionSize(w,h)
   raw.setSize(w,h);pixel.set(1/w,1/h)
   for(const t of levels){w=Math.ceil(w/2);h=Math.ceil(h/2);t.setSize(w,h)}
 }
 function render(scene,cam,inside,dusk,focus,sample=0,moving=false,macro=!!focus,surface=null,hall=false,city=false,dissolve=null){
   // Keep the same sample positions and subpixel coverage during a
   // gesture at native resolution. Never multisample the history.
   const reduced=moving&&!nativeMotion&&(motion.width!==raw.width||motion.height!==raw.height)
   const target=reduced?motion:raw
   const saved=gl.getRenderTarget(),face=gl.getActiveCubeFace?.()??0,mip=gl.getActiveMipmapLevel?.()??0
   if(dissolve==='source'){
     captured=false
     departure.setSize(target.width,target.height)
     try{
       gl.setRenderTarget(departure)
       gl.render(scene,cam)
       captured=true
       return gl.info.render.triangles
     }finally{
       gl.setRenderTarget(saved,face,mip)
       if(!captured)releaseDeparture()
     }
   }
   const blend=captured&&Number.isFinite(dissolve)&&dissolve<1
   captured=false
   if(!blend)releaseDeparture()
   final.uniforms.exterior.value=Number(city)
   const opt=cam.userData?.cine??{}
   const countSamples=Math.max(1,Math.min(64,Math.round(cam.userData?.samples||4)))
   const stops=T.MathUtils.clamp(opt.ev??0,-2,2)
   const kelvin=T.MathUtils.clamp(opt.whiteBalance??5000,2800,7800)
   const temp=(200-1e6/kelvin)*.0033
   wb.value.set(2**temp,1,2**(-1.52*temp))
   wb.value.multiplyScalar(2**stops/(wb.value.x*.2126+.7152+wb.value.z*.0722))
   const iris=opt.aperture??(macro?1.8:0)
   const plane=T.MathUtils.clamp(opt.focus??1.575,.3,80)
   const sensorHeight=Math.min(24,36/cam.aspect)
   const focalLength=sensorHeight*.5/Math.tan(cam.fov*Math.PI/360)
   const radius=inside&&focus&&iris>0&&(!moving||macro)?
     .5*target.height*focalLength**2/(sensorHeight*iris*(1000*plane-focalLength)):0
   sensor.value.set(plane,radius,opt.auto===false?0:Number(inside),sample*1.48326)
   sourceStep.value.set(1/target.width,1/target.height)
   final.uniforms.isHall.value=Number(hall&&inside)
   final.uniforms.mode.value=opt.look==='chrome'?2:opt.look==='filmic'?1:0
   // No second smoothing pass over already multisampled edges during
   // a drag. Retain directional antialiasing on devices without MSAA.
   const smoothEdges=moving&&(!nativeMotion||target.samples<2)
   final.uniforms.quality.value=smoothEdges?(target.samples>1 ? .5 : 1):0
   final.uniforms.frame.value=target.texture
   final.uniforms.distanceMap.value=focus
   final.uniforms.clip.value.set(cam.near,cam.far)
   const clear=gl.autoClear
   let continuing=false
   try{
     gl.setRenderTarget(target);gl.render(scene,cam)
     const count=gl.info.render.triangles
     // Each fullscreen stage either overwrites every pixel, or blends into
     // a fully populated target. None needs an implicit colour/depth clear.
     gl.autoClear=false
     if(blend){
       dissolvePass.blendAlpha=1-Math.max(0,dissolve)
       mesh.material=dissolvePass
       gl.render(fs,flat)
     }
     // A moving camera uses the current depth and sharp colour buffer.
     // The zero sample never reprojects a previous view into this one.
     const resolved=reflect&&surface?reflect(target,cam,surface,sample,hall):target
     final.uniforms.frame.value=resolved.texture
     let source=resolved
     mesh.material=pre
     for(const dest of levels){
       pre.uniforms.frame.value=source.texture;pre.uniforms.delta.value.set(1/source.width,1/source.height)
       pre.uniforms.first.value=Number(source===resolved)
       gl.setRenderTarget(dest);gl.render(fs,flat);source=dest
     }
     interior.value=Number(inside);grade.value=dusk
     const integrating=floating&&sample>0&&countSamples>1
     if(sample===1){history=null;integrated=0}
     if(integrating&&!history&&sample<countSamples){
       // Accumulation is always a single-sample, colour-only target.
       history=accumulation
       history.setSize(raw.width,raw.height)
     }
     if(integrating&&sample<countSamples){
       mesh.material=accumulate
       accumulate.blending=integrated===0?T.NoBlending:T.CustomBlending
       gl.setRenderTarget(history)
       gl.render(fs,flat)
       integrated++
       continuing=true
     }else{
       mesh.material=integrating&&history?complete:final
       if(integrating&&history){
         complete.uniforms.priorImage.value=history.texture
         complete.uniforms.sampleWeight.value=1/(integrated+1)
       }
       gl.setRenderTarget(null)
       gl.render(fs,flat)
     }
     return count
   }finally{
     gl.autoClear=clear
     if(saved||gl.getRenderTarget()!==null)gl.setRenderTarget(saved,face,mip)
     if(!continuing)endIntegration()
   }
 }
 return {render,resize,floating,pace,budget,setBudget,warm,setNativeMotion,releaseMotion,releaseIdle,
   get nativeMotion(){return nativeMotion},
   get motion(){return nativeMotion?raw:motion}}
}
