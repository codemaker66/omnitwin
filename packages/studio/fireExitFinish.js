// The fire door occupies a small part of the fireplace wall's solid batch.
// In both cameras use survey-space positions, never screen-space highlights.
export const exitGLSL=`
bool onFireDoor(){
  return zone==1. && lampWall.x<-.5 && q.x< -10.377 && abs(q.z+3.235)<.585 && q.y<2.012;
}
void exitTimber(inout vec3 colour,inout float gloss,inout float height){
  vec2 p=vec2(-q.z-3.21,q.y);
  vec2 dx=dFdx(p),dy=dFdy(p);
  // The narrow rod and the pressed bar cast contact shadows into the
  // recessed panels. They roll off towards the flanking doorcase.
  float rod=exp(-abs(p.x+.032)*162.);
  float clip=exp(-52.*max(0.,abs(p.x)-.038)-54.*max(0.,abs(p.y-.968)-.091));
  float edge=1.-smoothstep(.484,.54,abs(p.x-.022));
  float rail=exp(-max(0.,abs(p.y-.961)-.024)*58.)*edge;
  float rim=exp(-abs(p.x)*155.)+exp(-abs(abs(p.x-.024)-.526)*124.);
  float shoe=1.-smoothstep(.008,.058,p.y);
  float shadow=.43*rod+.48*rail+.47*clip+.51*rim+.33*shoe;
  float depth=q.x+10.5675;
  float exposed=smoothstep(.012,.024,depth);
  // Break up fine vertical grain only on the long stiles and fields.
  // Horizontal cross rails keep their own grain below the kick line.
  float upright=smoothstep(.28,.34,p.y)*(1.-smoothstep(1.61,1.68,p.y));
  vec2 f=vec2(1.83,.15);
  vec3 grain=fibreGrad((p+vec2(.31*depth,0.))*f,dx*f,dy*f).rgb-.5;
  colour*=vec3(1.14,1.06,.985)*exp2(upright*(.36*grain.r+.18*grain.g+.14*grain.b));
  colour*=mix(.57,1.,exposed)*max(.17,1.-shadow);
  gloss=clamp(gloss+.023+.11*shadow,.17,.48);
  height+=.000026*upright*grain.b;
}

// Account for the two rolls at the ends of a pressed face. The brighter
// patches on the metal follow the observer.
vec3 exitReflection(vec3 N,vec3 V,vec3 pigment,float contact,float power,float rough){
  vec2 p=vec2(-q.z-3.210,q.y-.968);
  vec2 dx=dFdx(p),dy=dFdy(p);
  vec2 f=vec2(.42,10.84);
  vec3 brush=fibreGrad(p*f,dx*f,dy*f).rgb-.5;
  vec2 g=vec2(.655,.764);
  vec3 rub=fibreGrad(p*g,dx*g,dy*g).rgb-.5;
  float front=smoothstep(.77,.99,N.x);
  float press=front*smoothstep(.061,.081,abs(p.x))*(1.-smoothstep(.025,.03,abs(p.y)));
  float lip=press*pow(clamp(abs(p.y)*40.,0.,1.),4.);
  vec3 n=normalize(N+front*vec3(0.,p.y*(1.9*press+6.6*lip)+.006*brush.x+.012*rub.b,
    .009*rub.g+.004*brush.b));
  vec3 ray=reflect(-V,n);
  float day=averageOpening()*sunLevel;
  float y=ray.y;
  float spread=rough*rough+.011;
  // Broad warm oak below the horizon, dark panelling on the opposite
  // wall, then the plaster band. Resolve the windows individually.
  float floorWeight=1.-smoothstep(-.085-spread,-.085+spread,y);
  float plaster=smoothstep(.06-spread,.06+spread,y);
  float cove=1./(1.+pow(abs(y-.169)/(spread+.022),2.));
  float rail=1./(1.+pow(abs(y+.039)/(spread*.45),2.));
  vec3 house=vec3(1.,.78,.52)*power;
  vec3 sky=vec3(.78,.89,1.07)*day;
  vec3 light=(house+sky)*(.026+.24*plaster+.29*rail)+house*cove*1.54;
  float side=.54-.46*ray.z;
  vec3 floorLight=vec3(.71,.57,.39)*power+vec3(1.,.97,.86)*day;
  // Intersect the reflected ray with the floor. Grazing rays pick up
  // the bright lane of daylight along the window wall. Near the door
  // the oak is darker, especially on the return beneath the push pad.
  vec2 floorHit=q.xz+ray.xz*clamp(q.y/max(.04,-y),0.,21.);
  float lane=exp(-1.1*abs(floorHit.y+4.1));
  float band=exp(-abs(y+.265)*9.);
  float under=smoothstep(-.86,-.44,y);
  float base=(.03+.32*band+.25*lane+.13*side)*(.22+.78*under);
  light+=floorLight*floorWeight*base;
  if(ray.z<-.04&&sunLevel>.001){
    float t=(-5.39-q.z)/ray.z;
    vec2 hit=q.xy+t*ray.xy;
    float width=.085+t*spread;
    float window=0.;
    for(int i=0;i<5;i++){
      vec2 extent=paneFace[i].zw*vec2(openings[i],1.);
      vec2 d=hit-panePosition[i].xy;
      window+=mahoganySky(abs(d),extent,width);
    }
    light+=vec3(.89,.96,1.)*(window*sunLevel*3.1*smoothstep(.04,.24,-ray.z));
  }
  // A narrow angular extent for each chandelier. The adjacent cut edges
  // pick up the brighter ceiling on either side of the flat push plate.
  float glint=chandelierSheen(q,ray,n,spread,front);
  light+=vec3(1.,.899,.73)*glint*7.2;
  float edge=1.-smoothstep(.76,.998,N.x);
  light+=(house+sky)*edge*(.02+.29*max(0.,y));
  float bevel=1.-smoothstep(.07,.17,abs(y-.60));
  light+=(sky+.73*house)*(1.38*bevel+.44*lip);
  vec3 metal=lustreFresnel(pigment,max(dot(V,n),0.),rough);
  float clean=clamp(.97+.16*brush.y+.075*rub.r,.32,1.16);
  // The recessed side faces see their own channel and the shadow of
  // the backplate. Preserve a thin polished line on the return.
  float occlusion=mix(.22,1.,smoothstep(-.26,.59,ray.x));
  float gleam=exp(-52.*abs(N.x-.79));
  light+=gleam*(house+sky)*1.35;
  return light*metal*(.26+.74*contact)*(.80-.46*probeReady)*clean*occlusion;
}
`
export const exitSurface=(gloss,height)=>`
 bool atExit=onFireDoor();
 bool exitFitting=atExit&&k==3.;
 if(atExit&&(k==1.||k==2.))exitTimber(diffuseColor.rgb,${gloss},${height});
`
export const exitLight=power=>`
 if(atExit){
   vec3 V=inverseTransformDirection(normalize(vViewPosition),viewMatrix);
   vec3 N=inverseTransformDirection(normal,viewMatrix);
   if(exitFitting){
     reflectedLight.indirectSpecular+=exitReflection(N,V,diffuseColor.rgb,contact,${power},roughnessFactor);
   }
   if(k==8.){
     float edge=1.-smoothstep(.0,.069,1.944-q.y);
     float day=sunLevel*averageOpening();
     float grazing=1.-clamp(dot(N,V),0.,1.);
     vec3 R=reflect(-V,N);
     float glint=1./(1.+pow(abs(R.y-.33)/.049,2.));
     float diffuseSky=smoothstep(-.28,.27,-R.z);
     vec3 clear=vec3(.88,.956,1.);
     totalEmissiveRadiance+=diffuseColor.rgb*clear*(.58+.53*edge);
     reflectedLight.indirectSpecular+=clear*(.017+.089*edge+.18*grazing*grazing)*(.38+.62*day);
     reflectedLight.indirectSpecular+=clear*(.055+.112*diffuseSky)*glint*day;
   }
 }
`

