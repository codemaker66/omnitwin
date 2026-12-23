// Relight the Hall's unique scan, retain the Saloon's 8:1 herringbone and
// index each remaining straight plank by row and cut. Distances in metres.
// Each shader runs inside the room material and reuses its grain sampler.
export const woodGLSL=`
// Radial cut with alternating pale and dark ribbon figure. Run follows
// the rail or stile in metres. Bend the growth lines together, then
// filter their harmonics independently as the camera pulls back.
vec3 hallVeneer(vec2 run, float height, inout float relief, out float polish) {
 vec2 p=run.yx;
 vec3 curl=fibreSample(p*vec2(.021,.0049)).rgb-.5;
 p.x+=.006*sin(3.4*p.y+8.1*p.x)+.009*curl.g+.003*curl.b;
 float ring=204.0*p.x+1.3*sin(p.x*38.+p.y*2.7)+.85*curl.r;
 float footprint=fwidth(ring);
 float band=sin(ring)*(1.-smoothstep(.72,3.1,footprint));
 float line=cos(ring*2.28)*(1.-smoothstep(.38,1.37,footprint));
 float pore=fibreSample(p*vec2(1.8,.065)).b-.5;
 vec3 cut=fibreSample(p*vec2(.164,.011)).rgb-.5;
 float stripe=.12*band+.065*line+.32*cut.g+.19*pore;
 float depth=.35*curl.r+.19*curl.b+stripe;
 relief=depth*.00027+pore*.000038;
 polish=.30+.065*curl.r+.039*cut.b-.042*stripe;
 // Mahogany below, lighter oak above the frieze.
 vec3 stain=mix(vec3(1.5,1.93,1.92),vec3(1.11,1.24,1.18),smoothstep(4.2,5.6,height));
 return stain*exp2(depth*vec3(.96,1.19,1.32));
}
vec2 oakOrigin(vec2 xz) {
 vec2 a=xz/vec2(21.135,10.59);
 vec2 edge=vec2(.435,.471);
 return .5+sign(a)*(edge-abs(abs(a)-edge));
}
#ifdef RAKING_VIEW
// Intersect a shallow relief inferred from the high frequency capture.
// A continuous LOD footprint and interpolated crossing avoid stepping.
// The deepest recess is 0.59 mm. We disable the walk where it would
// only move the sample by a fraction of a texel, or appear in a mirror.
vec2 oakHit(vec2 st,vec2 dx,vec2 dy,vec2 toEye,float lift) {
 vec2 reach=toEye*lift;
 float prior=.0;
 for(int j=0;j<6;j++) {
   float d=float(j)*.2;
   float value=textureGrad(oakDetail,st-d*reach,dx,dy).r;
   float below=clamp((.54-value)*1.94,0.,1.)-d;
   if(below<=0.){
     float t=clamp(-below/max(prior-below,.00001),0.,1.);
     return st-max(0.,d-.2*t)*reach;
   }
   prior=below;
 }
 return st-reach;
}
#endif
// The original photograph's mip chain includes the unmeasured perimeter.
// Use the same 42 × 21 mirrored, cubic illumination field as the native
// renderer, packed into the spare alpha of the existing grain texture.
vec3 oakLight(vec2 uv){
 vec2 p=uv*vec2(1.,80./256.);
 vec3 light=vec3(
   textureLod(grain,vec3(p,0.),0.).a,
   textureLod(grain,vec3(p+vec2(0.,80./256.),0.),0.).a,
   textureLod(grain,vec3(p+vec2(0.,160./256.),0.),0.).a);
 return max(light*light,vec3(.07));
}
vec3 scanOak(vec2 p,vec2 dx,vec2 dy,vec3 sight,out float relief,out float wear){
 vec2 size=vec2(21.135,10.59);
 vec2 signUV=(vec2(1.)-2.*step(vec2(.435,.471),abs(p/size)))/size;
 vec2 uv=oakOrigin(p);
 vec2 gx=dx*signUV,gy=dy*signUV;
 float pixel=max(length(dx),length(dy));
 #ifdef RAKING_VIEW
 if(indoors>.5 && hasMirror>.5 && !isOrthographic && sight.y>.0){
   float grazing=1.-smoothstep(.58,.98,sight.y);
   float lift=.00059*grazing*(1.-smoothstep(.0025,.008,pixel));
   if(lift>.00001)uv=oakHit(uv,gx,gy,signUV*sight.xz/max(.12,sight.y),lift);
 }
 #endif
 // Divide away existing room illumination. Surface pigment and fine
 // height share UVs while the lighting estimate stays on the ground.
 vec3 pigment=textureGrad(oakPhoto,uv,gx,gy).rgb;
 vec3 low=oakLight(oakOrigin(p));
 float detail=textureGrad(oakDetail,uv,gx,gy).r;
 // A freshly finished version of the survey. Keep board-to-board
 // variation but roll off the dark stains and colour casts in the
 // capture. Apply the same toe to the detail driving the clear coat.
 vec3 figure=clamp(pigment/low,.38,1.54);
 float tone=dot(figure,vec3(.25,.67,.08));
 float lift=max(0.,.96-tone);
 float clean=tone+lift-lift*inversesqrt(1.+54.*lift*lift);
 figure=vec3(clean)+.39*(figure-tone);
 float mark=max(0.,.51-detail);
 detail+=mark-mark*inversesqrt(1.+63.*mark*mark);
 // Native finish frequencies are in cycles/metre. The grain field is
 // 256 texels wide. Keep pores out of the specular normal so subpixel
 // fibres cannot shake reflections as the camera travels.
 const vec2 buff=vec2(1.8,19.)/256.;
 float seal=fibreGrad(p*buff,dx*buff,dy*buff).r;
 float ray=.5;
 #ifdef RAKING_VIEW
 if(pixel<.009){
   const vec2 grainScale=vec2(10.,430.)/256.;
   float fine=fibreGrad(p*grainScale,dx*grainScale,dy*grainScale).g;
   ray=mix(fine,.5,smoothstep(.003,.009,pixel));
 }
 #endif
 // Project the native substrate and varnish onto the single web lobe.
 // Grazing views favour the smoother finish over the diffuse substrate.
 float worn=clamp(1.53-3.4*detail,0.,1.);
 float varnish=.302-.116*seal+.128*worn;
 float body=clamp(.563-.47*detail,.258,.49);
 float gloss=mix(body,varnish,(.43-.2*worn)*(1.-.48*clamp(sight.y,0.,1.)));
 wear=clamp((gloss-.343)/.48,-.18,.57);
 relief=clamp((detail-.5)*.0011,-.00062,.00037);
 vec3 oak=vec3(.292,.163,.079)*mix(vec3(1.),figure,.86);
 return oak*(.22+.78*detail*(255./128.))*(.9515+.097*ray);
}

// 'along' and 'across' are distances from the same corner. In the
// herringbone case a half-turn toggles stave direction at the diagonal.
vec3 cutOak(vec2 xz,vec2 dx,vec2 dy,bool zigzag,bool crosswise,
            out vec2 axis,out float relief,out float wear){
 const float s=.7071067812;
 vec2 id,local,span;
 if(zigzag){
   vec2 t=mat2(s,s,-s,s)*xz/.0605;
   bool swap=mod(floor(t.x)-floor(t.y),16.)>=8.;
   axis=swap?vec2(s,s):vec2(s,-s);
   float row=floor(swap?t.x:t.y);
   float along=(swap?t.y-1.:t.x)-row;
   id=vec2(floor(along/16.),2.*row+(swap?1.:0.));
   local=vec2(mod(along,16.),fract(swap?t.x:t.y))*.0605;
   span=vec2(.484,.0605);
 }else{
   axis=crosswise?vec2(0.,1.):vec2(1.,0.);
   span=vec2(2.9,.139);
   vec2 u=(crosswise?xz.yx:xz)/span;
   u.x+=hash21(vec2(floor(u.y),2.));
   id=floor(u);
   local=fract(u)*span;
 }
 vec2 across=vec2(-axis.y,axis.x);
 mat2 orient=mat2(axis.x,across.x,axis.y,across.y);
 vec2 gx=orient*dx,gy=orient*dy;
 vec2 footprint=max(abs(gx)+abs(gy),vec2(.0001));
 float fade=1.-smoothstep(.46,1.84,max(footprint.x/span.x,footprint.y/span.y));
 vec2 seed=vec2(hash21(id+vec2(24.,-19.)),hash21(id.yx+vec2(-1.,71.)));
 vec2 uv=orient*xz+seed*17.;
 vec2 macroScale=vec2(.023,.244),fineScale=vec2(.113,2.07);
 vec3 wave=fibreGrad(uv*macroScale,gx*macroScale,gy*macroScale).rgb-.5;
 uv.y+=.0024*wave.x+sin(uv.x*3.1+seed.y*5.)*.004;
 vec2 pore=fibreGrad(uv*fineScale,gx*fineScale,gy*fineScale).rg-.5;
 float figure=dot(wave.xy,vec2(.155,.117))+.163*pore.g+.11*pore.r;
 // Integrate seam coverage over the pixel instead of widening distant
 // joints to one pixel. The broad shoulder rolls into a darker crease.
 vec2 edge=min(local,span-local);
 vec2 width=.66*footprint;
 vec2 crease=(1.-smoothstep(vec2(0.),width+.00165,edge))*(.00165/(.00165+width));
 float seam=max(crease.x,crease.y);
 vec2 shoulder=(1.-smoothstep(vec2(0.),width+.0029,edge))*(.0029/(.0029+width));
 float bevel=max(shoulder.x,shoulder.y);
 relief=fade*(.000205*figure+.000048*wave.z-.00034*bevel);
 wear=fade*clamp(.16*(seed.y-.5)+.19*wave.z-.22*figure+.34*bevel,-.17,.55);
 vec3 tint=mix(vec3(.866,.836,.837),vec3(1.15,1.11,1.062),seed.x);
 return mix(vec3(1.),tint*(1.+figure)*(1.-.55*seam),fade);
}

// Project the cross-grain direction into the reflected camera. Use
// screen-normalised displacements so the footprint turns with the lens.
vec2 coatAxis(vec2 axis,vec3 eye,vec2 viewport) {
 vec3 ray=mat3(viewMatrix)*vec3(-axis.y,0.,axis.x);
 vec2 proj=ray.xy;
 if(!isOrthographic)proj-=ray.z*eye.xy/max(eye.z,.001);
 proj.y=-proj.y;
 float l=length(proj);
 return (l>.025?proj/l:vec2(0.,1.))*vec2(viewport.y/max(viewport.x,1.),1.);
}
`
