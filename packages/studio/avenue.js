import * as T from './vendor/three.module.js'
import {file} from './atelier.js'
import {entranceLight} from './entranceLight.js'
import {blockCutawayGLSL} from './cityBlocks.js'
import {shopInputs} from './shopLight.js'

// Modelled kerb profile around the hall. Both surface and section use the same
// signed distance field, so side streets cut through the gutter as well.
// The measured datum under the door, the runner and street furniture
// stays fixed. Only the carriageway sinks. No extra draw or coplanar decal.
const crown=`
attribute float castPost;
varying float streetPost;
uniform float streetTiming;
uniform sampler2D kerbField;
uniform float streetsOn;
float glassfordDip(vec2 p){
  if(streetsOn==0. || abs(p.x)>=24. || p.y<=-36. || p.y>=-8.)return 0.;
  float edge=(textureLod(kerbField,p/320.+.5,0.).r-.5)*5.;
  float drop=1.-smoothstep(-.028,.019,edge);
  // Fall from the middle towards the gutter. Ease into the old surface
  // well before the boundary of the level pad around the building.
  float fall=.082+.036*smoothstep(-2.4,-.09,edge);
  float mainWay=(1.-smoothstep(20.,24.,abs(p.x)))*(1.-smoothstep(6.,8.,abs(p.y+16.)));
  float approach=(1.-smoothstep(3.15,4.6,abs(p.x)))*smoothstep(-36.,-33.,p.y)*(1.-smoothstep(-23.,-21.,p.y));
  return streetsOn*drop*fall*max(mainWay,approach);
}
`

// Preserve the integrated width of a thin joint as its footprint widens.
const helpers=`
varying float streetPost;
float bedJoint(float d,float w,float px){
  float feather=max(.001,px*.53);
  float radius=max(w,feather);
  return (w/radius)*(1.-smoothstep(radius-feather,radius+feather,d));
}
float ironRect(vec2 p,vec2 size,float px){
  vec2 gap=abs(p)-size;
  return 1.-smoothstep(-px,px,max(gap.x,gap.y));
}
`

// Unroll the mineral samples over the near-vertical risers on both
// sides of each road. The markings, seams and kerb field keep their
// original plan coordinates. No additional texture reads are needed.
const dressStone=`
vec2 gritUV=positionXZ;
if(streetPost<.5 && abs(positionXZ.x)<24. && positionXZ.y>-36. && positionXZ.y< -8.){
  float streetY=airPoint.y+3.79;
  float approachAxis=smoothstep(21.26,22.68,-positionXZ.y)*(1.-smoothstep(2.8,4.12,abs(positionXZ.x+.3)));
  vec2 outward=vec2(approachAxis*clamp(positionXZ.x+.3,-1.,1.),
                   (1.-approachAxis)*clamp((positionXZ.y+16.53)*.33,-1.,1.));
  gritUV+=streetY*outward;
}
vec4 stone=texture(streetGrain,gritUV*.253);
vec4 fine=texture(streetGrain,gritUV*.84);`

const paving=`
vec2 streets=texture(kerbField,positionXZ/320.+.5).rg;
float radius=length(positionXZ);
float laneZ=positionXZ.y+16.53;
float edgeDistance=(streets.r-.5)*5.;
vec2 span=max(fwidth(positionXZ),vec2(.002));
float pix=max(span.x,span.y);
float blur=clamp(pix*.41,.005,.81);
float core=(1.-smoothstep(119.,155.,radius))*streetsOn;
float asphalt=(1.-smoothstep(-blur,blur,edgeDistance+.017))*core;
float wall=streets.g*blocksOn*(1.-smoothstep(141.,158.,radius));
float glassford=(1.-smoothstep(24.,39.,abs(positionXZ.x)))*(1.-smoothstep(5.3,6.1,abs(positionXZ.y+16.5)));
float garth=(1.-smoothstep(5.3,6.0,abs(positionXZ.x+.31)))*smoothstep(-50.,-42.,positionXZ.y)
            *(1.-smoothstep(-23.7,-21.7,positionXZ.y));
float crisp=1.-smoothstep(.07,.34,pix);
float closeStreet=core*(1.-smoothstep(.045,.19,pix))*(1.-smoothstep(37.,63.,radius));
float grit=dot(fine-.5,vec4(.16,.18,.31,.35));
float chip=dot(stone-.5,vec4(.15,.22,.31,.32));
// Rotate the second aggregate sample relative to the survey and the first
// noise sample. Keep the millimetre-scale flecks in the mip chain. A flat
// white-noise hash here would crawl at the glancing angle of the arrival.
vec4 aggregate=texture(streetGrain,mat2(.332,-.192,.192,.332)*gritUV+.018*low.ba)-.5;
float gravel=aggregate.a+.52*stone.a-.26+.57*(fine.b-.5);
float flint=smoothstep(.10,.49,gravel);
float pit=smoothstep(.14,.5,-gravel);
float dust=(aggregate.b*.6+aggregate.g*.35+chip*.45);
// An aggregate is a bed of grains with occasional polished inclusions,
// not an unbounded cloud pattern. Keep the binder continuous at distance.
float mineral=.14*grit+.12*chip+.12*aggregate.b+.32*gravel+.19*flint-.12*pit;
float inclusion=closeStreet*(.81*flint-.62*pit+.28*(fine.a-.5));

// Ground the stone plinth even when the sun is on the far side of the
// street. Use distance to the return as well as the projecting front so
// the shadow wraps the corners. The terrace behind has its own datum.
float portico=length(max(abs(positionXZ+vec2(.025,6.64))-vec2(3.51,.55),vec2(0.)));
float fascia=length(max(abs(positionXZ+vec2(.025,6.0))-vec2(15.07,.59),vec2(0.)));
float service=length(max(abs(positionXZ-vec2(-7.37,18.75))-vec2(7.75,.51),vec2(0.)));
// deliverySill() is 1.70 by .48 m, projecting to z=19.525. Its small
// overhang needs a contact core as well as the diffuse wall penumbra.
float sill=length(max(abs(positionXZ-vec2(-1.085,19.285))-vec2(.85,.24),vec2(0.)));
float toe=min(service,min(portico,fascia));
float apron=.31*exp(-2.32*toe)+.47*exp(-18.*toe);
apron=max(apron,.61*exp(-17.*sill)+.24*exp(-4.3*sill));
float soot=.18*wall+.36*pow(max(wall,0.),6.);
// No phantom party-wall silhouette on the exposed floor of a cut block.
// Feather the narrow contact at the real edge of the Hall instead.
float returnFace=length(max(abs(positionXZ-vec2(-.065,6.65))-vec2(15.54,12.54),vec2(0.)));
float sideStone=smoothstep(14.8,15.55,abs(positionXZ.x));
float sideToe=sideStone*(.54*exp(-13.*returnFace)+.41*exp(-2.1*returnFace));
float foot=max(max(apron,soot*.66),sideToe);

// Front flags use aligned seams measured near the threshold in scan 145.
// The rose panel, granite borders and two pavement finishes follow the
// September 2025 Ross photo. Coverage beyond the frame is inferred.
vec2 flag=positionXZ+vec2(.02,8.58);
vec2 slabSize=vec2(.61,.57);
vec2 paver=flag+vec2(.0065*grit,.007*chip);
// Garth Street's pedestrian edge is coursed in narrow, mixed-tone
// rectangular flags. Keep this separate from the measured Hall apron.
vec2 run=positionXZ+vec2(.003*chip,.004*grit);
run.y+=mod(floor(run.x/.355),2.)*.308;
if(garth>.5){paver=run;slabSize=vec2(.355,.616);}
vec2 blockId=floor(paver/slabSize);
float quarry=(airHash(blockId)-.5)*(1.-smoothstep(.13,.62,pix));
vec2 seam=abs(fract(paver/slabSize+.5)-.5)*slabSize;
float slotWidth=max(.003,.0058+.006*grit+.003*aggregate.b);
float joint=max(bedJoint(seam.x,slotWidth,span.x),bedJoint(seam.y,slotWidth,span.y));
float bevel=max(bedJoint(abs(seam.x-.011),.004,span.x),bedJoint(abs(seam.y-.011),.004,span.y));
float sour=exp(-20.*min(seam.x,seam.y))*(.11+.19*chip+.15*dust);
float mortar=(.59*joint-.15*bevel+sour)*crisp;
float frontWalk=ironRect(positionXZ+vec2(0.,8.85),vec2(15.0,2.82),blur)*core;
float rose=1.-smoothstep(3.05-blur,3.05+blur,abs(flag.x));
float border=1.-smoothstep(3.66-blur,3.66+blur,abs(flag.x));
float terra=1.-smoothstep(.285-blur,.285+blur,abs(flag.y+2.565));
vec3 footway=mix(vec3(.332,.312,.266),mix(vec3(.182,.189,.182),vec3(.408,.256,.155),terra),
                 step(0.,flag.x));
footway=mix(footway,mix(vec3(.55,.528,.46),vec3(.36,.246,.208),rose),border);
vec3 slab=mix(vec3(.384,.367,.335)+vec3(.081,.034,-.036)*(low.r-.5),footway,frontWalk);
vec3 york=mix(vec3(.252,.236,.21),vec3(.499,.428,.31),airHash(blockId+8.14));
slab=mix(slab,york,garth*.74*(1.-smoothstep(.071,.32,pix)));
// Give the flanks of the bevel opposite normals. Light turns with the
// sun but the cut and the honed grain stay fixed in the stone. Keep
// the two short arrises distinct below one pixel per centimetre.
vec2 localSlab=fract(paver/slabSize)-.5;
vec2 lipAxis=mix(vec2(1.,0.),vec2(0.,1.),smoothstep(-.009,.009,seam.x-seam.y));
float lightEdge=dot(lipAxis*sign(localSlab),airSolar.xz)*airTime.x*(1.-airWeather.x);
float glancing=bevel*closeStreet*lightEdge;
// The broad clasts and compressed veining run across an individual
// slab, while quarry colour breaks at its edges. Avoid dark freckling
// in the light greys at Virginia Place.
float bedTone=.71*quarry+.19*dot(localSlab,vec2(.72,-.74))*crisp;
float grainLine=aggregate.r+.37*(low.b-.5);
slab*=1.+.27*mineral+.093*(low.g-.5)+.244*bedTone-.82*mortar+.29*glancing+.078*inclusion;
slab+=vec3(.044,.028,.006)*(bedTone+.38*chip+.64*grainLine)*closeStreet;
float tideline=exp(-7.5*abs(edgeDistance-.244));
slab*=1.-(.16+.14*dust)*tideline*core;
// Break the uninterrupted cutaway pad with close-set whinstone,
// in long staggered courses away from the measured entrance flags.
float yard=core*smoothstep(-6.5,-5.9,positionXZ.y)*(1.-smoothstep(18.57,19.33,positionXZ.y))
   *smoothstep(14.8,15.34,abs(positionXZ.x))*(1.-smoothstep(29.,34.,abs(positionXZ.x)));
vec2 pavingRun=positionXZ+vec2(.013*dust,.017*grit);
float row=floor(pavingRun.y/.189);
pavingRun.x+=mod(row,2.)*.16+.041*sin(row*6.84);
vec2 laid=vec2(.369,.189);
vec2 keyStone=abs(fract(pavingRun/laid+.5)-.5)*laid;
float arris=max(bedJoint(keyStone.x,.008,span.x),bedJoint(keyStone.y,.009,span.y));
float stoneId=airHash(floor(pavingRun/laid))-.5;
float keyWear=exp(-1.45*returnFace);
float variation=(1.-smoothstep(.091,.249,pix))*(.46*stoneId-.63*arris);
vec3 sett=mix(vec3(.342,.34,.324),vec3(.46,.426,.375),low.b);
sett*=1.+variation+.68*mineral+.4*(low.g-.5)-.34*keyWear;
slab=mix(slab,sett,yard);

// Whinstone gutter with split-face granite kerbstones. Keep their divisions
// in metres and fade the small bevels before subpixel moiré can form.
float axis=step(abs(dFdx(edgeDistance)*dFdy(positionXZ.x)-dFdy(edgeDistance)*dFdx(positionXZ.x)),
                abs(dFdx(edgeDistance)*dFdy(positionXZ.y)-dFdy(edgeDistance)*dFdx(positionXZ.y)));
float along=mix(positionXZ.x,positionXZ.y,axis);
float alongSpan=mix(span.x,span.y,axis);
float edgeSpan=mix(span.y,span.x,axis);
float cut=(along+.35+.007*chip)/.91;
float block=abs(fract(cut+.5)-.5)*.91;
float kerbSeam=bedJoint(block,.010,alongSpan)*crisp;
float setTone=(airHash(vec2(floor(cut),13.))-.5)*crisp;
float trim=(1.-smoothstep(.134-blur,.134+blur,abs(edgeDistance-.091)))*core;
float lip=bedJoint(abs(edgeDistance-.034+.016*dust),.013,edgeSpan);
float nosing=1.-smoothstep(-.03,.026,edgeDistance);
vec3 granite=vec3(.475,.449,.395)*(1.+.75*mineral+.19*setTone+.21*lip);
granite*=1.-.73*kerbSeam-(.25+.16*dust)*nosing;
slab=mix(slab,granite,trim);
float channel=1.-smoothstep(.077-blur,.103+blur,abs(edgeDistance+.126));
float setts=abs(fract(along/.36+.5)-.5)*.36;
float gutterSeam=bedJoint(setts,.0065,alongSpan);
vec3 tar=vec3(.143,.138,.129)*(1.+.53*mineral+.095*inclusion+.13*(low.b-.5)+.09*(low.r-.5));
tar=mix(tar,vec3(.142,.143,.132)*(.89+.64*mineral-.42*gutterSeam),channel*.92);

// Rubber darkens and polishes two pairs of wheel paths. Quiet shoulders
// collect dust and a band of binder follows the long resurfacing joint.
float wear=abs(abs(laneZ)-2.45);
float track=glassford*(1.-smoothstep(.04,.57,abs(wear-.82+.058*(low.g-.5)+.032*chip)));
float tyreX=abs(positionXZ.x+.298+.062*(low.r-.5)+.035*chip);
track+=garth*(1.-smoothstep(.05,.38,abs(tyreX-.84)));
float shoulder=max(garth,glassford)*exp(-1.93*abs(edgeDistance+.45));
float tarJoin=bedJoint(abs(abs(laneZ)-4.34+.08*(low.g-.5)+.023*dust),.018,span.y)*glassford;
// Rolling and polishing run parallel to the road. Keep this broad
// directional layer separate from the chipped limestone grain.
float roller=0.;
if(closeStreet>0. && (glassford+garth)>0.){
  vec2 direction=mix(positionXZ.yx,positionXZ,glassford);
  vec2 rut=direction*vec2(.0107,.221)+vec2(0.,.004*chip+.003*grit);
  vec2 rutSpan=mix(span.yx,span,glassford)*vec2(.0107,.221);
  vec3 roll=textureGrad(streetGrain,rut,vec2(rutSpan.x,0.),vec2(0.,rutSpan.y)).rgb-.5;
  roller=(dot(roll,vec3(.64,.30,.21))+.077*low.g)*closeStreet;
}
tar*=1.-(.212+.124*dust)*track-.37*tarJoin+.096*shoulder+.19*roller;
tar+=vec3(.019,.012,.006)*shoulder*(.76+chip);
float metalTrim=0.;
float iron=0.;
float pavingLid=0.;
if(abs(positionXZ.x)<34. && abs(laneZ)<10. && pix<.34 && streetsOn>.0){
  float grade=crisp*(1.-smoothstep(27.,34.,abs(positionXZ.x)));
  float gutterX=mod(positionXZ.x+(laneZ>0.?2.4:4.08),17.7)-8.85;
  vec2 drain=vec2(gutterX,edgeDistance+.205);
  float grate=ironRect(drain,vec2(.323,.174),blur)*grade*glassford;
  float insideDrain=ironRect(drain,vec2(.287,.137),blur);
  float slots=bedJoint(abs(fract(drain.x/.054+.5)-.5)*.054,.017,pix);
  float rib=bedJoint(abs(drain.y),.012,pix);
  float lidR=length(positionXZ-vec2(-7.53,-17.16));
  float cover=grade*(1.-smoothstep(.394-blur,.394+blur,lidR));
  float rings=bedJoint(abs(lidR-.345),.014,pix)+bedJoint(abs(lidR-.287),.008,pix);
  // Grating and inspection cover off the front step in scan 145. The
  // grating sits beneath the removable runner when event dressing is on.
  vec2 holesAt=positionXZ-vec2(-.14,-7.87);
  float squareDrain=ironRect(holesAt,vec2(.115),blur);
  vec2 holes=abs(fract(holesAt/.022+.5)-.5)*.022;
  float perforated=bedJoint(length(holes),.006,pix)*ironRect(holesAt,vec2(.093),blur);
  vec2 lidPoint=positionXZ-vec2(-1.28,-9.28);
  pavingLid=ironRect(lidPoint,vec2(.094,.078),blur)*grade;
  float rim=ironRect(lidPoint,vec2(.079,.064),blur);
  float insideLid=ironRect(lidPoint,vec2(.071,.056),blur);
  vec2 check=abs(fract(vec2(positionXZ.x+positionXZ.y,positionXZ.x-positionXZ.y)*15.+.5)-.5)/15.;
  float raised=max(bedJoint(check.x,.007,pix),bedJoint(check.y,.007,pix));
  vec3 castIron=vec3(.108,.104,.092)*(.91+.29*chip+.27*raised);
  slab=mix(slab,castIron*(.72+.38*rim+.34*insideLid),pavingLid);
  // Short paired drainage channels to the right of the red entrance
  // paving, visible without the optional event runner in the Ross photo.
  vec2 slotAt=positionXZ-vec2(-4.32,-9.76);
  float twin=ironRect(slotAt,vec2(.58,.129),blur)*grade;
  float slotsAcross=bedJoint(abs(abs(slotAt.y)-.066),.033,span.y);
  float bridge=bedJoint(abs(fract(slotAt.x/.065+.5)-.5)*.065,.009,span.x);
  slab=mix(slab,castIron*(.98-.78*slotsAcross*(1.-bridge)),twin);
  pavingLid=max(pavingLid,twin);
  vec2 trench=positionXZ-vec2(8.05,-14.52);
  vec2 cutRoad=trench+vec2(.041*chip,.034*grit);
  float mend=ironRect(cutRoad,vec2(1.95,.91),blur);
  float bond=mend-ironRect(cutRoad,vec2(1.91,.87),blur);
  tar*=1.-(.17*mend+.24*bond)*grade;
  slab=mix(slab,castIron*(.74-.55*perforated),squareDrain*grade);
  pavingLid=max(pavingLid,squareDrain*grade);
  tar=mix(tar,castIron*(1.+.48*rings),cover);
  tar=mix(tar,castIron*(.85-.72*insideDrain*slots*(1.-rib)),grate);
  metalTrim=clamp(cover+grate,0.,1.);
  iron=max(pavingLid,metalTrim);
}
// Two cast iron gully inlets at the mouth of Garth Street, offset
// along the gutter. Their placement is illustrative, like the wheel tracks.
if(garth>.01 && pix<.28 && streetsOn>.0){
  vec2 inlet=vec2(edgeDistance+.19,positionXZ.y+(positionXZ.x>0.?29.15:25.58));
  float plate=ironRect(inlet,vec2(.161,.315),blur)*crisp*garth;
  float voids=ironRect(inlet,vec2(.124,.277),blur);
  float flutes=bedJoint(abs(fract(inlet.y/.053+.5)-.5)*.053,.016,span.y);
  float brace=bedJoint(abs(inlet.x),.012,span.x);
  tar=mix(tar,vec3(.106,.099,.086)*(.99+.31*grit-.81*voids*flutes*(1.-brace)),plate);
  metalTrim=max(metalTrim,plate);
  iron=max(iron,plate);
}
// One stroke along the hall side of Glassford Street (Ross, 2025).
// Retain the turn and paired strokes on Virginia Place (Geograph, 2017).
float sideLine=abs(edgeDistance+.296+.012*grit+.013*chip);
float doubleLine=abs(abs(edgeDistance+.362+.014*chip)-.090);
float lane=1.-smoothstep(5.3,7.6,abs(positionXZ.x+4.3));
lane*=smoothstep(18.9,20.4,positionXZ.y)*(1.-smoothstep(40.,45.,positionXZ.y));
float flakes=smoothstep(-.44,.016,gravel+.53*dust+.26*(low.r-.5));
float scuff=clamp(.76+.41*chip+.29*grit+.28*(low.r-.5),.34,.91);
float amber=bedJoint(mix(doubleLine,sideLine,step(0.,laneZ)),.049,edgeSpan)*glassford;
amber+=bedJoint(doubleLine,.047,edgeSpan)*lane*scuff;
amber+=bedJoint(doubleLine,.05,edgeSpan)*garth*scuff;
amber*=mix(.49,.9,flakes)*core*(1.-metalTrim);
tar=mix(tar,vec3(.89,.632,.114)*(.96+.28*mineral),amber);
// Worn centre marks and a pale stone threshold across the Garth entrance.
// Stroke lengths and the extent of the crossover are inferred.
float dash=1.-smoothstep(1.51-blur,1.53+blur,abs(mod(positionXZ.x+2.26+.038*dust,6.)-3.));
float middle=dash*bedJoint(abs(laneZ+.022*grit+.015*chip),.053,span.y)*glassford*core;
middle*=mix(.38,.88,flakes)*(1.-metalTrim);
tar=mix(tar,vec3(.801,.782,.721)*(.94+.36*mineral),middle);
float crossing=(1.-smoothstep(2.04,2.44,abs(positionXZ.x+.32)))*core;
crossing*=smoothstep(4.88,5.28,-laneZ)*(1.-smoothstep(7.89,8.44,-laneZ));
tar=mix(tar,slab*1.10,crossing);
float edgeShade=exp(-11.*abs(edgeDistance+.046))*(1.-smoothstep(.18,.67,pix));
// Dark contact under the iron shoes. Falloff in real metres, with a
// grazing penumbra along the footway and a sealed joint at the plinth.
vec2 bollard=vec2(abs(positionXZ.x+.30)-2.82,positionXZ.y+24.55);
float pin=clamp(round(-bollard.y/3.55),0.,6.);
bollard.y+=pin*3.55;
float seat=sqrt(dot(bollard,bollard));
float raisedPosts=streetTiming>0.?smoothstep(4.89,5.84,streetTiming):1.;
float shade=(.72*exp(-14.*max(0.,seat-.097))+.28*exp(-3.9*seat))*core*crisp*raisedPosts;
slab*=1.-shade;
vec3 paving=mix(slab,tar,asphalt)*(1.-.62*edgeShade*core);
paving=mix(paving,vec3(.405,.413,.384)*(.945+.12*low.r),smoothstep(96.,217.,radius));
diffuseColor.rgb*=paving*(1.-foot);
// Leave a small hollow beside each kerb and in the wheel tracks so rain
// pools first across the lower parts of the road. Mix close detail prior
// to the normal calculation. Only the joint is cut into the pavement.
bed-=.38*joint*crisp*(1.-asphalt)*(1.-trim)+.15*channel*asphalt+.11*iron;
bed+=.072*chip+.07*grit+.079*gravel+.085*bevel*crisp*(1.-asphalt)+.09*inclusion;
bed+=.041*roller*asphalt+.056*(amber+middle)*asphalt;
bed-=.085*track+.068*shoulder+.11*kerbSeam*trim;
bed+=yard*(.12*variation-.29*arris)*(1.-asphalt);
float streetPolish=.166*track+.265*iron+.128*(amber+middle)*asphalt
                   +closeStreet*(.082+.067*inclusion+.063*roller+(.071+.067*bedTone-.165*joint)*(1.-asphalt));
float dryGrit=.045*asphalt+.05*aggregate.b-.072*gravel;
vec3 roadN=normalize(cross(dFdx(airPoint),dFdy(airPoint)));
// Keep smooth lathed normals on the ironwork. Only the kerb, channel
// and cambered road receive the slope reconstructed from the terrain.
outsideN=normalize(mix(outsideN,roadN,max(glassford,garth)*core*(1.-streetPost)));
float postHeight=airPoint.y+3.79+(1.-streetsOn*raisedPosts)*1.07;
float postSpan=max(.001,fwidth(postHeight));
if(streetPost>.5){
  // Japanned iron, moulded collars, a narrow reflective band.
  float ring=bedJoint(abs(postHeight-.779),.028,postSpan);
  float footContact=.55+.45*smoothstep(-3.79,-3.66,airPoint.y);
  diffuseColor.rgb=mix(vec3(.021,.032,.031),vec3(.841,.664,.298),ring)*footContact;
  streetPolish=.45-.107*ring;
  dryGrit=.012*chip;
  bed=.62;
}
`

// Rain-darkened flags and tar carry a soft, broken image of the three tall
// hall windows. Intersect the reflected view with the front wall in world
// metres. The existing water pass supplies the roof, sky and vestibule.
// This is an approximation of the glazing, not an extra scene render.
const rainGlass=`
// Broad, view-dependent sky and opposite sandstone on the rubbed
// aggregate. Analytic footprints keep the lobes stable under the dolly.
if(core>.01 && snow<.992 && streetPost<.5){
   float sampleSun=airTime.x*(1.-airWeather.x*.86);
   // Project the tapered post along the actual solar vector. For a
   // low sun, measure to the nearest casting halfway down the shadow
   // to avoid a discontinuity at the midpoint between two posts.
   if(garth>.0 && sampleSun>.0 && airSolar.y>.01 && raisedPosts>.001){
     vec2 stroke=-.946*raisedPosts*airSolar.xz/max(.26,airSolar.y);
     vec2 base=vec2(positionXZ.x+.30,positionXZ.y+24.55);
     base.x-=sign(base.x-.5*stroke.x)*2.82;
     base.y+=3.55*clamp(round((.5*stroke.y-base.y)/3.55),0.,6.);
     float travel=clamp(dot(base,stroke)/max(.0001,dot(stroke,stroke)),0.,1.);
     float distanceToPost=length(base-travel*stroke);
     float r=.063+.027*(1.-smoothstep(.04,.29,travel));
     float penumbra=.008+blur+travel*(.028+.012*length(stroke));
     float form=1.-smoothstep(r-penumbra,r+penumbra,distanceToPost);
     float direct=smoothstep(.046,.215,dot(outgoingLight,vec3(.21,.71,.08)));
     outgoingLight*=1.-vec3(.48,.435,.35)*direct*form*sampleSun*crisp*garth*raisedPosts;
   }
   float shallow=pow(clamp(1.+toAir.y,0.,1.),3.);
   vec3 dryRay=reflect(toAir,vec3(0.,1.,0.));
   float openStreet=1.-smoothstep(.18,.77,abs(dryRay.z));
   float shear=clamp(.39+.61*(low.r-.5)+.21*dust+.5*gravel+.23*track,0.,1.);
   float coat=(.047+.139*shallow)*shear*core*(1.-snow)*(1.-.57*closeStreet);
   vec3 reflectedBlue=vec3(.196,.279,.348)*(.21+.79*openStreet);
   vec3 reflectedWarm=vec3(.435,.275,.156)*smoothstep(.04,.74,dryRay.z);
   float roadFilm=asphalt*(.38+.23*track+.24*shoulder);
   float worn=roadFilm+.29*(1.-asphalt)*(.68+.24*yard+.34*trim-.61*joint);
   outgoingLight+=worn*coat*(reflectedBlue*airTime.x+reflectedWarm*sampleSun)*(1.-foot);
   float graze=pow(max(0.,dot(dryRay,airSolar)),18.);
   outgoingLight+=vec3(.81,.584,.317)*graze*coat*sampleSun*(.71+.35*asphalt);
   outgoingLight*=1.-.119*asphalt-.09*channel*core+.025*yard;
   // Virginia Place has a much smaller sky opening. Pick up the
   // stone opposite and the pale glazing immediately under the rear
   // windows. Keep the sill and recess dark at ground contact.
   if(airPoint.z>19. && airPoint.z<24. && airPoint.x<.48 && airPoint.x>-15.){
     float rear=closeStreet*(1.-foot)*(1.-snow)*(1.-asphalt)*airTime.x;
     rear*=smoothstep(-15.,-13.,airPoint.x)*(1.-smoothstep(-.25,.48,airPoint.x));
     float apronLight=1.-smoothstep(19.64,23.98,airPoint.z);
     float windowBounce=1.-smoothstep(-4.16,-2.46,airPoint.x);
     vec3 stoneBank=mix(vec3(.29,.119,.062),vec3(.317,.29,.241),windowBounce);
     outgoingLight+=stoneBank*rear*apronLight*diffuseColor.rgb*(.72+.49*shallow);
   }
   // Low-angle response of dry rubbed stone. Project the ground's
   // reflected eye ray onto the actual street elevations. These broad
   // analytic lobes stay attached to the ground during the arrival.
   if(closeStreet>0. && airPoint.z<-5.7){
     float dayOpen=1.-airTime.z;
     float lampLevel=.26+.62*airTime.z+.38*airTime.y;
     float receive=closeStreet*(1.-snow)*(1.-foot)*smoothstep(5.7,7.4,-airPoint.z)*smoothstep(.23,.69,outsideN.y);
     float crownFilm=clamp(.48+.23*track+.27*roller+.16*chip+.17*grit+.32*gravel,.06,1.);
     float surface=(1.-.67*joint*(1.-asphalt))*(1.-.49*iron)*crownFilm;
     float skimFilm=surface*(.14+.86*shallow)*(.69+.31*asphalt+.18*rain);
     // The stone above each high window is warm. The pavement in
     // the centre of a lane sees proportionally more cool sky.
     float wallDistance=abs(airPoint.z+6.67);
     float laneEdge=max(0.,5.37-abs(airPoint.x+.19));
     float exposed=mix(clamp(.33+.134*wallDistance,.38,1.),.31+.103*laneEdge,garth);
     float horizon=clamp(.74*exposed+.32*openStreet-.17*wall-.24*asphalt,.1,1.);
     vec3 skyWash=mix(vec3(.086,.092,.111),vec3(.281,.391,.539),horizon);
     skyWash*=mix(vec3(1.),vec3(1.19,.88,.61),airTime.y);
     outgoingLight+=skyWash*skimFilm*receive*dayOpen*(.38+.24*roller);
     // The bright upper elevation and deep window bays subtend a broad
     // arc in dry, rough pavement. Integrate them as soft bands, leaving
     // a separate tighter response to the wet layer below. Broadening is
     // in world metres, so this never projects a sharp mirror on dry tar.
     if(dryRay.z>.07 && airPoint.z>-25. && abs(airPoint.x)<21.){
       float reachHall=wallDistance/max(.1,dryRay.z);
       vec2 elevation=airPoint.xy+reachHall*dryRay.xy;
       float wing=abs(elevation.x+.025);
       float sigma=1.43+.16*reachHall;
       float bayAxis=min(wing,abs(wing-8.58));
       float brightCourse=1.-smoothstep(2.,5.4+sigma,abs(elevation.y-5.8));
       float hallMask=(1.-smoothstep(13.9,15.5+sigma,wing))*smoothstep(.07,.38,dryRay.z);
       hallMask*=1.-smoothstep(16.,21.,abs(airPoint.x));
       float glazing=1./(1.+bayAxis*bayAxis/(.75+sigma));
       float paleStone=brightCourse*(1.-.53*glazing);
       vec3 bank=mix(vec3(.244,.182,.111),vec3(.936,.63,.334),paleStone);
       float bounceStrength=dayOpen*(.52+.48*sampleSun)*(.99-.68*puddle);
       outgoingLight+=bank*hallMask*receive*skimFilm*bounceStrength*(.49+.16*track);
     }
     // Daylight bouncing from the frontage.
     if(abs(airPoint.x)<19. && airPoint.z>-25.){
       float reach=receive*(1.-smoothstep(14.,19.,abs(airPoint.x)))*(1.-smoothstep(18.,25.,-airPoint.z));
       // Sandstone apron receives stronger bounce than carriageway.
       float echo=1./(1.+.131*wallDistance*wallDistance);
       outgoingLight+=diffuseColor.rgb*vec3(.238,.158,.073)*dayOpen*echo*reach;
     }
     // The paired Garth Street shopfronts face one another. A short
     // ground throw at dusk separates the dark ironwork from the lane.
     if(garth>.001 && blocksOn>.0){
       float bounce=1./(1.+.68*laneEdge*laneEdge);
       float pane=.63+.37*smoothstep(.03,.27,abs(fract((airPoint.z+24.88)/3.52+.5)-.5));
       float shop=garth*blocksOn*receive*(1.-smoothstep(-26.,-25.,airPoint.z));
       shop*=streetTiming>0.?smoothstep(4.89,5.84,streetTiming):1.;
       float pool=shop*pane*bounce*(1.-shade);
       outgoingLight+=vec3(1.,.50,.18)*lampLevel*(.38*diffuseColor.rgb+.121*surface)*pool;
       outgoingLight*=1.-.32*shade*shop;
     }
   }
}
if(streetPost>.5){
  // Reflections along the rounded enamel shoulder and rolled beads.
  // On either side of Garth Street the sky slit follows the street axis.
  vec3 skyRayIron=reflect(toAir,planeN);
  float stripSky=smoothstep(.24,.84,skyRayIron.y+.44*(1.-abs(skyRayIron.x)));
  float coatEdge=1.-clamp(dot(-toAir,planeN),.0,1.);
  float glint=.048+.31*coatEdge*coatEdge*coatEdge;
  float pane=.11+.41*smoothstep(.64,.92,abs(skyRayIron.x));
  vec3 ironSky=vec3(.38,.51,.64)*airTime.x*stripSky;
  vec3 shopGlass=vec3(.791,.408,.151)*pane*(.26*airTime.x+.87*airTime.z*blocksOn);
  outgoingLight+=(ironSky+shopGlass)*glint*smoothstep(-3.8,-3.61,airPoint.y);
}
if(rain>.025 && airPoint.z<-7.18 && airPoint.z>-23. && abs(airPoint.x)<25. && streetPost<.5){
  vec3 rayGlass=reflect(toAir,normalize(mix(vec3(0.,1.,0.),planeN,.42+.43*puddle)));
  float runGlass=(-6.65-airPoint.z)/max(.09,rayGlass.z);
  vec2 windowAt=airPoint.xy+rayGlass.xy*runGlass;
  float offset=min(abs(windowAt.x+.025),abs(abs(windowAt.x+.025)-8.58));
  float soft=.25+runGlass*(.084-.054*puddle);
  float arch=length(vec2(offset,max(0.,windowAt.y-4.48)));
  float aperture=(1.-smoothstep(1.68-soft,1.68+soft,arch))*smoothstep(.88-soft,.88+soft,windowAt.y);
  float shimmer=smoothstep(.07,.79,rain)*smoothstep(.09,.37,rayGlass.z)*(1.-snow);
  shimmer*=smoothstep(.42,.88,planeN.y)*(1.-smoothstep(17.,22.9,-airPoint.z));
  shimmer*=mix(.24+.19*dust,1.,puddle)*(1.-.36*iron);
  float skim=.045+.35*pow(1.-clamp(-toAir.y,0.,1.),4.);
  vec3 windows=vec3(.096,.122,.156)*(1.-airTime.z);
  windows+=vec3(1.13,.555,.174)*litRooms*(.02+.85*airTime.z+.14*airTime.y);
  outgoingLight+=windows*(aperture*shimmer*skim);
}
`

const entranceSpill=`
// Add practical light after the cool city grade and before extinction.
// Keep the broad illumination at oblique angles and on snow. Only the
// glint and the grain use the fine paving data.
if(streetPost<.5 && abs(airPoint.x+.025)<8.5 && airPoint.z< -7.23 && airPoint.z> -15.257){
  float run=-airPoint.z-7.257;
  vec3 beamN=normalize(mix(outsideN,planeN,.34));
  vec3 fieldLight=entranceIrradiance(airPoint,beamN,welcomeBoard,welcomeHosts,airTime,litRooms);
  float pavingRim=smoothstep(-.027,.071,run)*smoothstep(.2,.72,beamN.y);
  float visible=pavingRim*(1.-.55*iron)*(1.-.51*asphalt);
  float grains=clamp(.97+.14*chip+.074*gravel-.16*joint,.65,1.12);
  vec3 body=diffuseColor.rgb*(1.-.52*snow);
  outgoingLight+=fieldLight*body*grains*visible;

  // Dry brushed flags have a broad sheen. Rain adds a tighter,
  // view-dependent reflection without moving the diffuse pools.
  vec3 rebound=reflect(toAir,normalize(mix(vec3(0.,1.,0.),planeN,.11+.17*rain)));
  float wet=rain*(.51+.49*puddle);
  vec2 hit=airPoint.xz+rebound.xz*((-.774-airPoint.y)/max(.035,rebound.y));
  vec2 miss=vec2(abs(hit.x+.025)-2.461,hit.y+7.363);
  miss/=mix(vec2(.96,1.75),vec2(.42,1.06),wet)+vec2(.135,.22)*run;
  float highlight=1./(1.+dot(miss,miss));
  float gloss=visible*grains*(1.-snow)*smoothstep(.02,.13,rebound.y);
  float exposure=clamp(.032+airTime.z+.31*airTime.y,0.,1.);
  float tail=(1.-smoothstep(5.3,8.,run))*(1.-smoothstep(6.4,8.5,abs(airPoint.x+.025)));
  outgoingLight+=vec3(1.,.492,.193)*exposure*gloss*tail*highlight*highlight*(.032+.31*wet);
}
`

// Subdivide the flat entrance pad only. A single indexed skin shares its
// outer edges with the original four metre grid. Fans stitch the different
// sampling rates. No split at -8 m passes through the door runner.
function streetMesh(data){
 const side=data.step*(data.size-1)
 const mesh=new T.PlaneGeometry(side,side,data.size-1,data.size-1).rotateX(-Math.PI/2)
 const p=mesh.attributes.position
 for(let i=0;i<data.y.length;i++)p.setY(i,data.y[i]*.01)
 mesh.computeVertexNormals()
 // The original terrain includes a levelled pad at y=-3.79. Do not
 // overwrite relief if a later survey supplies a different street grade.
 const id=(x,z)=>((z-data.origin)/data.step)*data.size+(x-data.origin)/data.step
 const left=-28,right=28,back=-40,front=-4
 if(data.step!==4||data.origin!==-512||data.size!==257)return mesh
 for(let x=left;x<=right;x+=4)for(let z=back;z<=front;z+=4){
   if(data.y[id(x,z)]!==-379)return mesh
 }
 const points=Array.from(p.array),normals=Array.from(mesh.attributes.normal.array)
 const indices=[]
 const source=mesh.index.array
 for(let i=0;i<source.length;i+=6){
    const k=source[i]
    const x=p.getX(k),z=p.getZ(k)
    if(x>=left&&x<right&&z>=back&&z<front)continue
    indices.push(source[i],source[i+1],source[i+2],source[i+3],source[i+4],source[i+5])
 }
 // Rows concentrate around the two Glassford kerbs. Extra columns sample
 // the radius where Garth Street meets the far pavement.
 const axis=spans=>{
    const output=[]
    for(const [a,b,n] of spans)for(let i=0;i<n;i++)output.push(a+(b-a)*i/n)
    output.push(spans.at(-1)[1])
    return output
 }
 const xs=axis([[-24,-5,38],[-5,-2.88,20],[-2.88,-2.44,22],[-2.44,1.84,24],[1.84,2.28,22],[2.28,4,19],[4,24,40]])
 const zs=axis([[-36,-24,20],[-24,-21.83,12],[-21.83,-21.25,24],[-21.25,-18,6],[-18,-12,6],
    [-12,-11.88,1],[-11.88,-11.27,24],[-11.27,-8,6]])
 const start=points.length/3,w=xs.length,h=zs.length
 for(let j=0;j<h;j++)for(let i=0;i<w;i++){
   const a=points.length/3
   points.push(xs[i],-3.79,zs[j]);normals.push(0,1,0)
   if(i&&j)indices.push(a-w-1,a-1,a-w,a-1,a,a-w)
 }
 // Join two parallel chains from their low coordinate to high coordinate.
 function stitch(values,first,count,outer,inner,flip){
    const add=(a,b,c)=>flip?indices.push(a,c,b):indices.push(a,b,c)
    let j=0,k=0
    while(j<count||k<values.length-1){
       if(k===values.length-1||j<count&&first+(j+1)*4<values[k+1]){
          add(outer(j),inner(k),outer(j+1));j++
       }else{
          add(outer(j),inner(k),inner(k+1));k++
       }
    }
 }
 stitch(xs,left,14,i=>id(left+4*i,back),i=>start+i,false)
 stitch(xs,left,14,i=>id(left+4*i,front),i=>start+(h-1)*w+i,true)
 stitch(zs,back,9,i=>id(left,back+4*i),i=>start+i*w,true)
 stitch(zs,back,9,i=>id(right,back+4*i),i=>start+(i+1)*w-1,false)
 // UVs are unnecessary. The weather material uses surveyed XZ throughout.
 mesh.deleteAttribute('uv')
 mesh.setAttribute('position',new T.Float32BufferAttribute(points,3))
 mesh.setAttribute('normal',new T.Float32BufferAttribute(normals,3))
 mesh.setIndex(indices)
 return mesh
}

function castings(){
 // Glasgow City Council's Garth Street photos show iron pedestrian
 // bollards, rectangular flags and paired lines. The pitch and turning
 // profile are inferred. All fourteen castings share one small, cullable draw.
 const points=[],normals=[],indices=[]
 const mesh=new T.BufferGeometry()
 const turning=new T.LatheGeometry([
   [.104,-.018],[.104,.021],[.097,.029],[.086,.038],[.084,.079],[.086,.086],
   [.086,.095],[.081,.102],[.074,.109],[.067,.244],[.063,.64],[.071,.652],
   [.074,.656],[.074,.667],[.066,.675],[.062,.688],[.062,.831],[.07,.838],
   [.075,.845],[.075,.859],[.071,.865],[.063,.871],[.066,.88],[.065,.899],
   [.059,.919],[.046,.936],[.028,.947],[.012,.952],[0,.953]
 ].map(([x,y])=>new T.Vector2(x,y)),16)
 const pos=turning.attributes.position,nrm=turning.attributes.normal
 for(const side of [-1,1])for(let k=0;k<7;k++){
   const base=points.length/3
   for(let i=0;i<pos.count;i++){
     points.push(-.30+side*2.82+pos.getX(i),-3.79+pos.getY(i),-24.55-3.55*k+pos.getZ(i))
     normals.push(nrm.getX(i),nrm.getY(i),nrm.getZ(i))
   }
   const index=turning.index.array
   for(let t=0;t<index.length;t+=3){
     const a=index[t],b=index[t+1],c=index[t+2]
     if(Number(pos.getY(a)>.951)+Number(pos.getY(b)>.951)+Number(pos.getY(c)>.951)>1)continue
     indices.push(base+a,base+b,base+c)
   }
 }
 turning.dispose()
 mesh.setAttribute('castPost',new T.Uint8BufferAttribute(new Uint8Array(points.length/3).fill(1),1))
 mesh.setAttribute('position',new T.Float32BufferAttribute(points,3))
 mesh.setAttribute('normal',new T.Float32BufferAttribute(normals,3))
 mesh.setIndex(indices)
 mesh.computeBoundingSphere()
 mesh.boundingSphere.radius+=1.07
 return mesh
}

export async function streetsTexture(){
 const field=await new T.TextureLoader().loadAsync(file('district/streets.png'))
 field.flipY=false;field.anisotropy=8
 return field
}

export function avenue(data,air,field,welcome,hosts,shops){
 const spill=shopInputs(shops)
 const g=streetMesh(data)
 g.setAttribute('castPost',new T.Uint8BufferAttribute(new Uint8Array(g.attributes.position.count),1))
 g.computeBoundingSphere()
 g.boundingSphere.radius+=.12
 const mat=new T.MeshStandardMaterial({color:0xffffff,roughness:.76})
 air.coat(mat,'ground')
 const base=mat.onBeforeCompile
 const uniforms={
   streetTiming:air.clock??{value:0},kerbField:{value:field},blocksOn:{value:1},streetsOn:{value:1},
   entryOpen:air.entrance?.entryOpen??{value:0},welcomeHosts:{get value(){return hosts?.visible?1:0}},
   welcomeBoard:{get value(){return welcome?.visible?1:0}}
 }
 mat.onBeforeCompile=function(s,gl){
   base.call(this,s,gl)
   Object.assign(s.uniforms,uniforms,spill.uniforms)
   const marker='float relief=.53*bed'
   const rough='roughnessFactor=mix(mix(.79-.51*rain,.103,puddle),.86,snow);'
   const puddles='float puddle=smoothstep'
   const rim='float edge=cityRim(airPoint);'
   const haze='outgoingLight=mix(outgoingLight,haze,foggy);'
   const grain='vec4 stone=texture(streetGrain,positionXZ*.253);\n vec4 fine=texture(streetGrain,positionXZ*.84);'
   const slope='mineralNormal(outsideN,height)'
   if(![marker,rough,puddles,rim,grain,slope,haze].every(h=>s.fragmentShader.includes(h)))throw Error('Street shading unavailable')
   s.vertexShader=crown+s.vertexShader.replace('#include <begin_vertex>',
     `#include <begin_vertex>
      streetPost=castPost;
      if(castPost>.5){
        float showPost=streetTiming>0.?smoothstep(4.89,5.84,streetTiming):1.;
        transformed.y-=(1.-streetsOn*showPost)*1.07;
      }else transformed.y-=glassfordDip(position.xz);`)
   s.fragmentShader='uniform sampler2D kerbField;uniform float blocksOn,streetsOn,streetTiming,welcomeBoard,welcomeHosts;\n'+helpers+entranceLight+
     (spill.code?blockCutawayGLSL+spill.declarations:'')+
     s.fragmentShader.replace(grain,dressStone)
     .replace(marker,paving+'\n'+marker)
     .replace(slope,'mineralNormal(outsideN,height*(1.-streetPost))')
     .replace(puddles,'float puddle=(1.-streetPost)*smoothstep')
     .replace(rough,
       'roughnessFactor=mix(mix(clamp(.77+dryGrit-streetPolish-(.47-.34*streetPost)*rain,.15,.95),.103,puddle),.86,snow);')
     .replace(rim,rainGlass+'\n'+rim)
     .replace(haze,entranceSpill+'\n'+spill.code+'\n'+haze)
 }
 mat.customProgramCacheKey=()=> 'glassford-stone-63-shop-'+(shops?.rows.length??0)
 const terrain=new T.Mesh(g,mat)
 terrain.name='Merchant City • relief & paving'
 terrain.receiveShadow=true
 if(data.step===4&&data.origin===-512&&data.size===257){
   const posts=new T.Mesh(castings(),mat)
   posts.receiveShadow=true
   posts.name='Garth Street · kerb irons'
   terrain.add(posts)
   g.addEventListener('dispose',()=>posts.geometry.dispose())
 }
 terrain.userData.settings=uniforms
 return terrain
}
