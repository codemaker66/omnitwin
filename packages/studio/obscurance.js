// A local visibility correction for the room irradiance approximation.
// References and numerical checks are in the private review's model notes.
// Integrate the blocked arc in each cross-section analytically. Distances
// are in metres, including the bias for depth quantisation at guest height.
export const obscuranceGLSL=`
uniform int aoSlices;
uniform float aoPhase;

float aoDepth(ivec2 pixel){
 vec3 encoded=texelFetch(viewDepth,pixel,0).rgb;
 return dot(encoded,vec3(65536.,256.,1.)*(255./16777215.));
}

// In a plane through the eye let a be the tilt of the normal, and h the
// cosine of the angle from the eye ray to the horizon. The missing arc is
// the integral of cos(t-a)sin(t) between acos(h) and pi/2+a. Subtracting
// from full visibility makes an unobstructed slope exact for every slice.
vec2 aoArcs(vec2 h,float nc,vec2 ns){
 vec2 sine=sqrt(max(vec2(0.),vec2(1.)-h*h));
 vec2 span=max(vec2(0.),acos(-ns)-acos(h));
 return max(vec2(0.),.5*(nc*h*h+ns*(span+h*sine)));
}

float aoHorizon(vec3 P,vec3 N,vec3 V,vec2 offset,float base,float reach,vec2 scale){
 ivec2 px=ivec2(floor(gl_FragCoord.xy+offset));
 if(any(lessThan(px,ivec2(0)))||any(greaterThanEqual(px,ivec2(targetSize))))return base;
 float z=aoDepth(px);
 if(z>=1.)return base;
 vec4 qAO=inverseProjection*vec4((vec2(px)+.5)*scale-1.,2.*z-1.,1.);
 vec3 D=qAO.xyz/qAO.w-P;
 float front=dot(D,V);
 float d2=dot(D,D);
 // Reject thin objects across a discontinuity before estimating the angle.
 // Stop the horizon at the normal's tangent, never at a dark screen edge.
 float dist=sqrt(max(1e-10,d2+.47*front*front));
 float occ=1.-smoothstep(reach*.23,reach,dist);
 float bias=.0008+.018*dist;
 occ*=smoothstep(bias,bias+.0013+.04*dist,dot(N,D));
 float h=clamp(front*inversesqrt(max(1e-10,d2)),-1.,1.);
 return mix(base,max(h,base),occ);
}

float nearby(vec3 P,vec3 N){
 if(onAO<.5||P.z>=-.001)return 1.;
 vec3 V=normalize(-P);
 float nv=clamp(dot(N,V),.0001,1.);
 vec2 metres=2.*abs(vec2(inverseProjection[0][0],inverseProjection[1][1]))*(-P.z)/targetSize;
 // A short metric footprint includes fine china and wall relief. Restrict
 // work on extreme close-ups and fade smoothly below the sampling limit.
 float reach=clamp(112.*metres.y,.095,.39);
 float r=min(112.,reach/max(1.e-6,metres.y));
 if(r<1.5)return 1.;
 float seed=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
 float a=1.04719755*fract(seed+.375*aoPhase);
 vec2 dir=vec2(cos(a),sin(a)),scale=2./targetSize;
 float hidden=0.;
 vec3 nAO=fract(gl_FragCoord.xyx*vec3(.1031,.103,.0973));
 nAO+=dot(nAO,nAO.yzx+33.33);
 float radial=fract((nAO.x+nAO.y)*nAO.z);
 for(int j=0;j<aoSlices;j++){
   vec3 T=vec3(dir*metres,0.);
   T=normalize(T-dot(T,V)*V);
   float nt=dot(N,T);
   float proj=length(vec2(nt,nv));
   vec2 ns=clamp(vec2(nt,-nt)/proj,-1.,1.);
   vec2 horizonAO=-ns;
   float shift=fract(radial+float(j)*.381966+.125*aoPhase);
   for(int i=0;i<3;i++){
     float s=(float(i)+.12+.74*shift)/3.;
     vec2 offset=dir*(1.1+s*s*(r-1.1));
     horizonAO=max(horizonAO,vec2(
       aoHorizon(P,N,V, offset,-ns.x,reach,scale),
       aoHorizon(P,N,V,-offset,-ns.y,reach,scale)));
   }
   vec2 loss=aoArcs(horizonAO,nv/proj,ns);
   hidden+=proj*(loss.x+loss.y);
   dir=mat2(.5,.8660254,-.8660254,.5)*dir;
 }
 return clamp(1.-.91*hidden*(1./3.)*smoothstep(1.5,4.5,r),.265,1.);
}

// Local diffuse rebounds preserve the hue of stone, oak and linen. The
// return fraction is deliberately bounded because the room's large-scale
// irradiance already includes two diffuse returns.
vec3 aoBounce(float visibility,vec3 albedo){
 vec3 returned=.52*clamp(albedo,0.,1.)*(1.-visibility);
 return min(vec3(1.),vec3(visibility)/(1.-returned));
}

// Rough lobes follow broad ambient visibility. For the glancing edge of
// polished surfaces, the reflection has a smaller visible cone.
float aoSpecular(float visibility,float roughness,float noV){
 float rim=1.-clamp(noV,0.,1.);
 float spread=roughness*roughness;
 float coverage=mix(1.-.71*rim*rim,1.,spread);
 return clamp(visibility-(1.-coverage)*(1.-visibility)*1.35,.09,1.);
}

float aoMicro(float visibility,float noL){
 float rise=sqrt(max(0.,1.-visibility));
 return 1.-.30*rise*(1.-smoothstep(.0,.12+.88*rise,clamp(noL,0.,1.)));
}
`
