import {hallCases} from './hallCases.js'
import {sashSections} from './craft/windows.js'

// Project the glazing bars from the measured outer sashes into their
// polished ledges. The two end windows have different meeting rails.
function outerBars(i){
  const {centre,bar,heights,rail}=sashSections[i]
  return 'vec4('+[centre,bar,heights[1],rail].map(n=>n.toFixed(4)).join(',')+')'
}

// Include the entire measured envelope, right out to the projecting
// nosing. Both lids and their square returns belong to end-wall batches.
function caseLimits(id){
  const {minX,maxX,minZ,top}=hallCases.find(part=>part.id===id)
  const front=Math.min(Math.abs(minX),Math.abs(maxX))
  return 'vec3('+[front,minZ,top].map(v=>v.toFixed(4)).join(',')+')'
}

// Pristine polished mahogany across all four walls. Both the grain and
// the reflected room are evaluated in metres, independent of survey wear.
export const mahoganyGLSL=`
bool heatingCase(){
  vec3 edge=lampWall.x>0.?${caseLimits('end')}:${caseLimits('fireplace')};
  return abs(lampWall.x)>.5&&abs(q.x)>=edge.x&&q.z>=edge.y&&q.y<=edge.z;
}
bool hallTimber(float kind){
  return zone==1.&&(kind==1.||kind==2.)&&dot(lampWall,lampWall)>.5
    &&(abs(q.x)>9.9||abs(q.z)>4.7||heatingCase());
}
// The carved seats under the board and the consoles above the three doors
// see less sky than a plain panel. Use wall coordinates, even in cutaway.
float reliefZone(vec3 point){
  float end=abs(lampWall.x)*smoothstep(1.64,1.72,point.y)*
    (1.-smoothstep(3.99,4.07,point.y))*smoothstep(1.38,1.67,abs(point.z));
  float lintel=max(lampWall.y,0.)*smoothstep(2.41,2.49,point.y)*
    (1.-smoothstep(2.74,2.82,point.y));
  return max(end,lintel);
}
// Horizontal show faces at the arched and square windows. Test in stock
// coordinates so a lid opening towards the sash keeps the same finish.
float sillFace(){
  if(lampWall.y>-.5||q.z> -5.16||q.y<.90||q.y>.945)return 0.;
  return smoothstep(.72,.98,surfaceN.y);
}
// The projecting radiator fronts and the hinged leaves are a different
// cut from the recessed fields behind them. Keep the shadow of the
// overhanging nosing on the front of the case.
float belowSash(){
  if(lampWall.y>-.5||q.y>.97)return 0.;
  int i=q.x< -7.?0:q.x< -3.?1:q.x<3.?2:q.x<7.?3:4;
  float edge=abs(q.x-panePosition[i].x)-paneFace[i].z;
  return (1.-smoothstep(.09,.21,edge))*(1.-smoothstep(.90,.97,q.y));
}
float sashDepth(float x){
  return abs(x)<1.7?5.864:abs(x)<7.?6.11:6.194;
}
// The Hall light field uses a single plane near the wall. These boards
// extend behind it. Match the distance to the recessed pane for daylight
// so its cutoff cannot draw a straight line across the top of the wood.
vec3 sillLightPoint(vec3 p){
  if(sillFace()>0.)p.z+=sashDepth(q.x)+panePosition[2].z;
  return p;
}
vec3 cabinetFinish(float kind,float height,out float relief,out float polish){
  // Project onto the wall tangent. A mitre changes the cut direction,
  // but the depth of the bead must not displace the grain.
  float along=dot(q.xz,vec2(-lampWall.y,lampWall.x));
  vec2 p=kind==1.?vec2(along,q.y):vec2(q.y,along);
  // Slice through the stock on a turning, carrying the figure down the
  // sides. Leave the registered face grain alone on the flat panels.
  float cut=reliefZone(q);
  float into=dot(q.xz,lampWall);
  p+=cut*vec2(.32,.14)*(into-(abs(lampWall.x)>.5?10.47:5.16));
  // A wall projection has no depth coordinate. Cut the lid along the
  // run and turn the grain on the end boards, in the same metre scale.
  bool bay=lampWall.y<-.5;
  float sill=sillFace();
  if(bay){
    // Cut the veneer on the return as well as the face. The loss of
    // depth on a flat projection used to stretch one fibre over the lid.
    p+=vec2(.17,.08)*(into-5.21);
    if(abs(surfaceN.x)>.965)p=kind==1.?vec2(into,q.y):vec2(q.y,into);
    if(abs(surfaceN.y)>.965||sill>0.)p=vec2(into,along);
  }
  if(heatingCase()&&kind==2.){
    if(abs(surfaceN.y)>.99)p=vec2(into,along);
    else if(abs(surfaceN.z)>.99)p=vec2(q.y,into);
  }
  vec2 dx=dFdx(p),dy=dFdy(p);
  float pixel=max(length(dx),length(dy));
  vec2 offset=lampWall*vec2(.361,.273);
  vec2 scale=vec2(.018,.0048);
  vec3 curl=fibreGrad(p*scale+offset,dx*scale,dy*scale).rgb-.5;
  // Slight runout follows the growth of the board through the length
  // of the stock. Break up the ruler-straight streaks on the broad faces.
  p.x+=(.035*curl.x+.014*curl.y+.007*curl.z)*(1.+.87*sill);
  scale=vec2(.13,.009);
  vec3 ribbon=fibreGrad(p*scale-offset,dx*scale,dy*scale).rgb-.5;
  p.x+=.0038*ribbon.g;
  scale=vec2(.55,.031);
  vec3 strand=fibreGrad(p*scale+offset,dx*scale,dy*scale).rgb-.5;
  scale=vec2(1.76,.16);
  float pore=fibreGrad(p*scale,dx*scale,dy*scale).b-.5;
  float figure=dot(curl,vec3(.56,.26,.16))+.39*ribbon.b+.22*strand.r+.14*pore;
  // Interrupted, lengthwise vessels beneath the polish. The coarse
  // ribbon sways through the short fibres, never with the observer.
  vec2 growth=vec2(.31,.022);
  vec3 fibres=fibreGrad(p*growth-offset,dx*growth,dy*growth).rgb-.5;
  vec2 cell=vec2(4.42,.86);
  vec3 rays=fibreGrad(p*cell+offset,dx*cell,dy*cell).rgb-.5;
  float fleck=smoothstep(.19,.395,rays.r+.46*strand.b);
  float vessel=smoothstep(.19,.44,pore+.31*fibres.b+.24*rays.g);
  float detail=dot(fibres,vec3(.47,.28,.19))+.41*strand.x+.32*pore+
    .23*rays.z-.44*vessel+.19*fleck;
  float close=1.-smoothstep(.0018,.008,pixel);
  // Read the broad ribbon under the reflected sash, even in full day.
  // Follow the length of the board on both sides of the inset register.
  figure+=sill*(.54*ribbon.r+.46*curl.b+.31*strand.g);
  float clarity=bay?.86+.39*sill:mix(.53,1.13,cut);
  figure+=detail*clarity*(.32+.68*close);
  float farView=smoothstep(.002,.019,pixel);
  relief=(.00076*curl.r+.000095*ribbon.b+.000022*strand.r+.000006*pore)*(1.-farView);
  polish=clamp(.178+.048*curl.b+.034*ribbon.r+.021*strand.g+.116*farView,.157,.41);
  relief+=(.000071*fibres.y-.000026*vessel+.000018*rays.z)*clarity*close*mix(.32,1.,cut);
  polish=clamp(polish+(.045*detail+.033*vessel)*clarity*close,.133,.42);
  float upper=smoothstep(4.2,5.6,height);
  vec3 stain=mix(vec3(.96,.87,.83),vec3(1.04,1.19,1.22),upper);
  stain*=mix(vec3(1.),vec3(1.43,1.24,.94),cut);
  if(bay){
    // Oak floor bounce, warmest on the vertical fronts. Keep the fine
    // beading satin at a distance so each quirk retains a stable edge.
    float front=smoothstep(.4,.98,abs(surfaceN.z));
    stain*=vec3(1.11,1.065,1.04)+front*vec3(.18,.16,.12);
    polish+=.033+.07*(1.-front)*smoothstep(.001,.005,pixel);
    if(sill>0.&&abs(q.x)>7.){
      // Keep the ribbon dark and continuous on both sides of the vent.
      int bayIndex=q.x<0.?0:4;
      float padX=abs(q.x-panePosition[bayIndex].x)-(bayIndex==0?.7754:.7697);
      float behind=sashDepth(q.x)+q.z;
      vec2 edge=abs(vec2(padX,behind-.285))-vec2(bayIndex==0?.208:.224,.217);
      float seat=1.-smoothstep(.0,.052,length(max(edge,vec2(0.))));
      float shade=1.-smoothstep(.063,.155,behind);
      stain*=mix(vec3(1.),vec3(.85,.77,.68)*(1.-.39*max(shade,seat)),sill);
      figure+=sill*(.27*curl.r+.46*ribbon.b+.44*detail*close);
      polish-=.046*sill*(1.-farView);
    }
  }
  // In the five-window elevation the fields are significantly darker
  // and less orange than the stiles. Work in linear light, separately
  // from the untinted reflection in the topcoat. Keep the sill treatment.
  float wall=(1.-sill)*(1.-cut)*(1.-smoothstep(4.08,4.32,height))*(1.-.69*belowSash());
  float setback=dot(abs(lampWall),room.zw)-into;
  float field=smoothstep(.24,.31,height)*(1.-smoothstep(1.72,1.75,height))*
              smoothstep(-.004,.009,setback)*(1.-smoothstep(.014,.021,setback));
  vec3 body=bay?vec3(.72,.64,.81):vec3(.85,.82,.96);
  stain*=mix(vec3(1.),body*mix(1.,.79,field),wall);
  // The survey shows short interlocking bands under a level film of
  // polish. Keep pores in the pigment, with very little surface relief.
  float band=dot(curl,vec3(.54,-.36,.24))+.57*ribbon.g+.31*fibres.x;
  float ribbonLight=band*(.41+.24*close)+.16*detail*close;
  vec2 rayScale=vec2(.072,.032);
  vec3 cloud=fibreGrad(p*rayScale-offset,dx*rayScale,dy*rayScale).rgb-.5;
  // Keep the long rays interrupted by a softer, cross-cut figure.
  float mottling=dot(cloud,vec3(.47,.36,.22));
  figure=mix(figure,figure*.72+ribbonLight+.91*mottling,wall);
  relief=relief*(1.-.46*wall)+.00019*wall*mottling*(1.-farView);
  polish=mix(polish,clamp(.158+.032*band+.023*detail+.043*farView,.135,.245),wall);
  return stain*exp2(figure*vec3(1.17,1.25,1.31)+curl.g*vec3(-.058,.21,.335));
}

// Fine dark woven screen behind the gilt diamonds. Integrate the weave
// to its mean before it becomes a subpixel grating in the overhead view.
float screenWeave(vec2 point){
  vec2 turn=vec2(point.x+point.y,point.y-point.x)*196.;
  vec2 coverage=1.-smoothstep(vec2(.16),vec2(.53),fwidth(turn));
  vec2 thread=cos(6.2831853*turn)*coverage;
  return .62+.235*(thread.x+thread.y)-.116*thread.x*thread.y;
}
// Integrate a reflected footprint against each open part of a window.
// The core belongs to the thin clear film, the wider tail to the fibres
// underneath. The same aperture positions and curtain amounts light the room.
float mahoganySky(vec2 at,vec2 size,float width){
  vec2 coverage=clamp(.5+.5*(size-at)/width,0.,1.)-clamp(.5-.5*(size+at)/width,0.,1.);
  vec2 edge=coverage*coverage*(3.-2.*coverage);
  return edge.x*edge.y;
}
// Narrow reflections sit in a broad varnish highlight. Convolve the
// muntins with the reflected footprint so they soften into the grain.
float sillGlazing(vec2 hit,vec3 ray,float t,float cone){
  vec4 frame=q.x<0.?${outerBars(0)}:${outerBars(4)};
  float x=abs(hit.x-frame.x);
  float w=.012+t*cone*.58;
  float halfBar=min(abs(x-frame.y),abs(hit.y-frame.z));
  float halfStile=min(abs(x-.556),abs(hit.y-frame.w));
  float bars=.012/max(.012,w)*exp(-halfBar*halfBar/(w*w));
  float stiles=.025/max(.025,w)*exp(-halfStile*halfStile/(w*w+.00046));
  float glass=smoothstep(.951-w,.965+w,hit.y)*(1.-.93*max(bars,stiles));
  // The painted shafts stand 285 mm in front of the glass. Their soft
  // silhouettes move across the varnish as the observer passes the bay.
  int index=q.x<0.?0:4;
  vec2 toAxis=vec2(panePosition[index].x-q.x,.285-sashDepth(q.x)-q.z);
  float spacing=index==0?.7754:.7697;
  float crossing=clamp(toAxis.y/ray.z,0.,t);
  float gap=abs(abs(toAxis.x-crossing*ray.x)-spacing);
  float column=(1.-smoothstep(.145-w,.194+w,gap))*smoothstep(-.065,.052,-toAxis.y);
  return glass*(1.-.78*column);
}
// A distant chandelier is much smaller than a filtered cube face. Resolve
// each cluster as an extended emitter at its real position. Curved rails
// spread the reflection across the bevel. Respect each circuit's dimmer.
float chandelierSheen(vec3 point,vec3 ray,vec3 n,float cone,float roll){
  float total=0.;
  float arc=smoothstep(.018,.20,abs(n.y))*(1.-smoothstep(.42,.84,abs(n.y)));
  float rail=arc*smoothstep(1.81,1.85,point.y)*(1.-smoothstep(1.94,1.96,point.y));
  vec2 tangent=vec2(-lampWall.y,lampWall.x);
  for(int i=0;i<5;i++){
    vec3 delta=lampPosition[i].xyz-point;
    float d2=max(dot(delta,delta),.01);
    vec3 l=delta*inversesqrt(d2);
    float radius=lampPosition[i].w/d2;
    float width=1./(.0018+cone*cone+radius*.51);
    float side=dot((ray-l).xz,tangent);
    float miss=max(.0,2.-2.*dot(ray,l)-side*side);
    float curve=.165*arc+.12*rail;
    float lobe=1./(1.+width*side*side+miss*width/(1.+width*curve*curve));
    total+=lampLevel[i]*smoothstep(0.,.45,dot(l,n))*lobe*lobe*
           min(1.,radius*width)*(.85+.51*roll+.96*arc+4.3*rail);
  }
  return total;
}
// At planner height the varnish mostly sees the floor. Evaluate where
// its reflected cone meets the oak, in hall metres. The cool pools widen
// away from each aperture. The softer secondary reflection of the five
// pendants follows the specular ray reflected again in the floor.
vec3 reflectedParquet(vec3 point,vec3 ray,float cone,float day){
  float distanceToFloor=point.y/max(.025,-ray.y);
  vec2 hit=point.xz+distanceToFloor*ray.xz;
  float depth=max(0.,hit.y+5.295);
  float blur=min(1.6,cone*distanceToFloor);
  float spread=.21+.17*depth+blur;
  float sky=0.;
  if(day>.001){
    for(int i=0;i<5;i++){
      float aperture=paneFace[i].z*openings[i];
      float span=spread+aperture;
      float x=(hit.x-panePosition[i].x)/span;
      sky+=aperture/span*exp2(-1.87*x*x);
    }
  }
  float penumbra=.51+blur;
  float pool=smoothstep(.53,2.15+blur,depth)*
             (1.-smoothstep(2.12-penumbra,4.03+penumbra,depth));
  vec3 blue=mix(vec3(.59,.74,1.02),vec3(1.,.76,.55),amber);
  vec3 wash=blue*pool*(.83*day+2.77*sky*sunLevel);
  // Broad oak roughness blurs individual bulbs into the fitting.
  float image=chandelierSheen(vec3(hit.x,0.,hit.y),vec3(ray.x,-ray.y,ray.z),
                            vec3(0.,1.,0.),cone+.176,0.);
  // The planner already rasterises the layout's shadow footprint. Filter
  // it across the reflected cone so the wash breaks up under furniture.
  float visible=1.;
  if(hasContact>.5){
    vec2 uv=.5+.5*hit/(room.zw+.35);
    float width=float(textureSize(footprint,0).x)*(.12+blur)/(2.*room.z+.7);
    vec3 occ=textureLod(footprint,uv,log2(max(1.,width))).rgb;
    visible=1.-min(.64,dot(occ,vec3(.28,.68,.51)));
  }
  float fresnel=pow(max(0.,1.-abs(ray.y)),4.);
  return visible*(wash+vec3(1.,.69,.42)*image*(1.48+2.1*fresnel));
}
vec3 varnishLight(vec3 point,vec3 n,vec3 view,float rough,float lamps,float contact){
  // Unlike the broad lower panels, the turned columns and acanthus
  // change direction within one pixel. Filter the window reflection
  // too, since it bypasses the roughness filter on Three's direct light.
  float carving=reliefZone(point);
  vec3 sx=dFdx(n),sy=dFdy(n);
  float variance=dot(sx,sx)+dot(sy,sy);
  float curve=carving*smoothstep(.0006,.092,variance);
  rough=min(.59,sqrt(rough*rough+.022*carving+.109*curve));
  vec3 ray=reflect(-view,n);
  float nv=clamp(dot(n,view),0.,1.);
  vec3 F=lustreFresnel(vec3(.039),nv,rough);
  float day=sunLevel*averageOpening();
  float tilt=1.-abs(dot(n.xz,lampWall));
  float roll=smoothstep(.001,.082,tilt)*(1.-smoothstep(.48,.97,tilt));
  // The narrow rolled edges reflect long shapes. Fade them as the pixel
  // footprint grows. Leave the front face slightly softer.
  float cone=rough*rough*(1.95-.68*roll);
  vec3 windowTint=mix(vec3(.94,.97,1.03),vec3(1.,.71,.414),amber);
  vec3 warm=vec3(1.,.664,.382);
  vec3 light=vec3(0.);
  // Use the actual recessed sash for the reflection in a sill. The
  // nearby nosing straddles the old binary cutoff at Z = -5.18.
  bool bay=lampWall.y<-.5;
  float depth=bay?sashDepth(point.x):5.39;
  if(ray.z<-.055&&(bay||point.z> -5.18)&&sunLevel>.001){
    float t=max(.002,point.z+depth)/-ray.z;
    vec2 hit=point.xy+t*ray.xy;
    float width=.10+t*cone;
    float sky=0.;
    for(int i=0;i<5;i++){
      vec2 delta=abs(hit-panePosition[i].xy);
      vec2 extent=paneFace[i].zw;
      extent.x*=openings[i]*.90;
      float radius=width*(1.+.28*(1.+ray.z));
      // A thin layer of polish resolves the two glazing bars and meeting
      // rail in the core. Their contrast falls as the reflection spreads.
      float coreWidth=max(.074,.43*radius);
      float core=mahoganySky(delta,extent,coreWidth);
      float bars=abs(delta.x-.185);
      float rail=abs(hit.y-2.15);
      vec2 nearBar=vec2(bars,rail)/coreWidth;
      float joinery=dot(vec2(.028,.053),1./(1.+nearBar*nearBar));
      core*=1.-min(.72,joinery/coreWidth);
      sky+=core*.63+mahoganySky(delta,extent,1.55*radius)*.37;
    }
    float admission=sunLevel*smoothstep(.055,.35,-ray.z);
    // The sill sits behind the deep lower rail. It receives less of the
    // sky than the open wall, with a clear highlight on the rolled nose.
    float top=sillFace();
    float strength=1.-.47*top;
    if(top>0.&&abs(q.x)>7.){
      float glazing=sillGlazing(hit,ray,t,cone);
      strength=mix(strength,.10+.53*glazing,top);
      windowTint=mix(windowTint,vec3(1.,.60,.255),top);
    }
    // The return boards see a short, bright image of their own sash.
    // Their reflection is less diffused than the view across the hall.
    bool cheek=bay&&abs(point.x)>3.98&&abs(point.x)<5.78&&point.z< -5.295;
    float reveal=cheek?smoothstep(.72,.98,abs(n.x)):0.;
    if(reveal>0.){
      // Short returns see the tied damask in front of the panes. Intersect
      // its plane before the glass. The gap narrows above the waist.
      int i=point.x<0.?1:3;
      vec4 frame=i==1?${outerBars(1)}:${outerBars(3)};
      float track=i==1?${sashSections[1].drapePlane.toFixed(4)}:${sashSections[3].drapePlane.toFixed(4)};
      vec2 curtain=point.xy+ray.xy*clamp((track-point.z)/ray.z,0.,t);
      float drop=clamp((3.25-curtain.y)/1.935,0.,1.);
      float gap=.411*drop*(.61+.39*drop)*openings[i];
      float w=.105+t*cone;
      float glass=1.-smoothstep(gap-w,gap+w,abs(curtain.x-frame.x));
      float stile=abs(abs(hit.x-frame.x)-frame.y);
      float crossbar=min(abs(hit.y-frame.z),abs(hit.y-frame.w));
      float sash=exp(-min(stile*stile,crossbar*crossbar)/(.24*w*w));
      sky*=mix(1.,(.085+.915*glass)*(1.-.37*sash),reveal);
    }
    light+=windowTint*sky*admission*(3.48+5.95*roll+17.8*reveal)*strength;
  }
  // Keep a low, broad return from the lit floor and the warmer cove.
  // Evaluate the opposite wall in the unseparated hall frame. This also
  // works during camera moves and cutaways with no active reflection probe.
  vec2 toEdge=vec2(10.565,5.295)-point.xz*sign(ray.xz);
  vec2 times=max(vec2(.012),toEdge)/max(abs(ray.xz),vec2(.0001));
  float span=min(times.x,times.y);
  float wallY=point.y+ray.y*span;
  float spread=.096+span*cone;
  float cove=(wallY-4.25)/spread;
  float strip=1./((1.+cove*cove)*max(.35,spread));
  float floorHit=smoothstep(-.06,.32,-ray.y)*smoothstep(-.4,.85,-wallY);
  float grazing=1.-nv;
  float sideWash=smoothstep(-.1,.9,-ray.z);
  // Return from the oak is strongest opposite the windows. It softens
  // as the reflected footprint approaches the base of the wall.
  float apron=smoothstep(.02,.8,point.y);
  float sideLight=smoothstep(.1,1.,sideWash);
  vec3 oak=vec3(.72,.63,.42)+vec3(.69,.78,.75)*sideLight;
  light+=oak*floorHit*(.25+.75*apron)*(day*.39+lamps*.093);
  float join=smoothstep(-spread,spread,times.x-times.y);
  float across=ray.z<0.?lampLevel[5]:lampLevel[6];
  if(ray.z<0.)across*=1.-smoothstep(7.55-spread,7.55+spread,abs(point.x+ray.x*span+.025));
  float coveLevel=mix(ray.x<0.?lampLevel[7]:lampLevel[8],across,join);
  light+=warm*(lamps*.046+1.58*strip*coveLevel);
  float boards=(1.-carving)*(1.-sillFace())*(1.-smoothstep(4.08,4.32,point.y))*(1.-.82*belowSash());
  float surface=boards*(1.-smoothstep(.08,.42,abs(n.y)));
  if(surface*floorHit>.001){
    // The flat panel centres see the broadest pool. The stiles stand
    // proud, with different grain and a narrower strip of exposed polish.
    float projection=dot(abs(lampWall),room.zw)-dot(lampWall,point.xz);
    float inset=1.-smoothstep(.002,.009,abs(projection-.013));
    light+=surface*floorHit*(.59+.41*inset)*reflectedParquet(point,ray,cone,day);
  }
  // The case sees the nearby dark panelling in the polish. Limit the
  // broad sky fill there, leaving reflected lamps and glazing distinct.
  float skyFill=1.;
  if(heatingCase()){
    float projection=smoothstep(.06,.17,room.z-abs(q.x));
    skyFill-=.76*projection*(1.-smoothstep(1.,3.,span));
  }
  light+=vec3(.92,.72,.61)*day*(.084+.048*sideWash+.12*grazing)*skyFill;
  // Narrow cuts catch the bright ceiling and skirting. On a rounded
  // profile the catch travels across the cut as the eye moves past.
  float crown=roll*smoothstep(.06,.58,abs(ray.y));
  light+=(roll+.92*crown)*(warm*lamps*.63+windowTint*day*.56);
  // The native punctual lobe handles the wick. This softer return
  // follows its crystal surround and survives reflection-probe updates.
  if(lamps>.001&&ray.y>-.36){
    float sparkle=chandelierSheen(point,ray,n,cone,roll);
    light+=mix(vec3(1.,.954,.87),vec3(1.,.77,.47),evening)*
           sparkle*(10.8+16.7*roll)*smoothstep(-.36,-.18,ray.y);
  }
  if(bay){
    // In a window reveal the convex courses reflect the adjacent dark
    // cabinetry, with a narrow warm highlight from the opposite cove.
    float micro=smoothstep(.003,.14,variance);
    float crest=roll*(.3+.7*micro);
    light*=mix(vec3(1.),vec3(.64,.44,.30),crest*(1.-boards));
    light+=vec3(.83,.46,.24)*(.23*day+.13*lamps)*smoothstep(.05,.5,point.y);
  }
  // Scan S05 resolves a narrow glint on the upper splay and along
  // the rounded arrises. Integrate a band of incident light over the
  // rolled cut so the highlight survives at overview scale.
  float ridge=smoothstep(.16,.44,abs(n.y))*(1.-smoothstep(.68,.88,abs(n.y)));
  float fascia=smoothstep(.29,.35,point.y)*(1.-smoothstep(1.73,1.76,point.y));
  float upper=ridge*smoothstep(.1,.43,-n.y)*smoothstep(.5,.94,-ray.y);
  float reflectionAxis=.5+.5*cos(min(3.14159,abs(ray.x)*3.8));
  float catchment=roll*(.11+.32*ridge+upper*(.58+6.1*fascia)*(.38+.62*reflectionAxis));
  vec3 fill=mix(vec3(.75,.88,1.19),warm,amber)*day+vec3(1.,.83,.66)*lamps*.69;
  // Separate the fine beading from the broad splay. In the recess
  // the room occupies only a fraction of the reflected hemisphere.
  light*=1.-.52*roll*boards*(1.-upper);
  light+=boards*catchment*fill;
  float shadow=.18+.82*contact;
  // A live probe also contains the floor, apertures and chandeliers.
  // Reduce that overlap in the room while keeping the cutaway legible.
  vec3 energy=light*F*shadow*(1.-(.38-.24*boards)*probeReady);
  // The tight recesses see little of the room. Avoid the silver
  // outlines a wide, exposed panel's Fresnel return would give them.
  // Warm broad reflections from the timber. Preserve the small clear
  // glints, softening the return where the gouge cuts into shadow.
  float exposed=smoothstep(.145,.60,max(energy.x,max(energy.y,energy.z)));
  vec3 wax=mix(vec3(.38,.26,.16),vec3(.81,.72,.58),exposed)*(1.-.72*curve);
  energy*=mix(vec3(1.),wax,carving);
  // Bound glancing highlights on subpixel cuts in the moulding.
  float edge=roll*(1.-smoothstep(.07,.4,nv));
  return energy*(1.-.52*edge)/(1.+max(energy.x,max(energy.y,energy.z))*(.09+1.12*edge));
}
`
