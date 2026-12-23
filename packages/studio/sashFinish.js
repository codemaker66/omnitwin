// The same optical surface in the planner, the room and its reflection passes.
// Nothing behind the sectioned wall needs to be blended into the floor plan.
import {sashSections} from './craft/windows.js'
import {streetSurface,bacchusRoof} from './balconyStreet.js'
import {probeGLSL} from './capture.js'

const bars=sashSections.map(({centre,bar,rail,heights,r,drapePlane},i)=>{
 const [sill,first,second,third]=heights
 const next=sashSections[i+1]
 const guard=next?'if (q.x < '+((centre+next.centre)/2).toFixed(3)+') ':''
 return `${guard}{
    bay=vec4(${centre.toFixed(3)},${bar},${rail},${heights.at(-1)});
    lines=vec4(${sill},${first},${second},${third});
    radius=${r};
    clothDepth=${drapePlane.toFixed(3)}-q.z;
    opening=openings[${i}];
  }`
}).join(' else ')

export function sashFragment(assembly){return `
#include <common>
#include <clipping_planes_pars_fragment>
#include <fog_pars_fragment>
#include <dithering_pars_fragment>
uniform sampler2D map, sashLining;
uniform float openings[5], liningReady, lampHouse, sunLevel, evening, amber, moon, windTime, dealLook;
uniform float floorY, heightLimit, phase, cutPlane, indoors;
uniform vec3 solarDir, sourceDir;
uniform vec4 room, climate;
varying vec3 physical, q, vvCut;
const float zone=1.;
#define STREET_PANE
${streetSurface}
${probeGLSL}

// Planner, software and off-screen rays use the same metre-based bands
// as the balcony mesh. Ignore a low roof when a taller return is behind it.
vec3 outsideSash(vec3 p,vec3 ray){
  const float edge=${bacchusRoof.left}, corner=${bacchusRoof.right}, streetZ=${bacchusRoof.front};
  const float eaves=${bacchusRoof.eaves}, crest=${bacchusRoof.crest}, ridgeZ=${bacchusRoof.ridgeZ};
  const float run=streetZ-ridgeZ, back=streetZ-(${bacchusRoof.back});
  float dz=max(.001,-ray.z);
  float t=1e5;
  vec3 finish=vec3(0.,1.,0.);
  vec2 atlas=vec2(40.,45.);
  float a=(p.z-streetZ)/dz;
  vec3 face=p+a*ray;
  float x=face.x;
  float h=face.y+3.79;
  float roof=x< -50.?14.:x<0.?eaves:14.05;
  if(x>5.21&&x<16.45)roof+=3.61*clamp((5.62-abs(x-10.83))/4.78,0.,1.);
  if((x< -50.||(x>=edge&&x<=corner)||x>=5.21)&&abs(x)<69.&&h<=roof){
    t=a;
    finish.x=1.;
    float u=x< -50.?59.+(-x-50.)*(20.94/19.):x<=40.?x+40.:59.+(x-40.)*.722;
    atlas=vec2(u,45.+h);
    if(x>=edge&&x<=corner&&h>eaves-.07)finish=vec3(6.,.049,0.);
  }else{
    bool left=ray.x<0.;
    float side=left?corner:5.21;
    float b=(side-p.x)/(left?min(-.0001,ray.x):max(.0001,ray.x));
    vec3 pos=p+b*ray;
    float depth=streetZ-pos.z;
    float y=pos.y+3.79;
    float ridge=(crest-eaves)*max(0.,min(depth/run,(back-depth)/(back-run)));
    if(b>0.&&depth>=0.&&depth<(left?15.66:41.36)&&y<=(left?eaves+ridge:14.05)){
      t=b; finish=vec3(2.,.94,0.);
      atlas=left?vec2(1.+depth,23.+y):vec2(44.-depth,1.+y);
    }
    // Intersect the slate pitch behind the white eaves.
    float slope=(crest-eaves)/run;
    float pitch=(p.y+3.79-eaves+slope*(p.z-streetZ))/max(.0001,slope*dz-ray.y);
    vec3 slate=p+pitch*ray;
    if(pitch>0.&&pitch<t&&slate.x>=edge&&slate.x<=corner&&slate.z>=ridgeZ&&slate.z<=streetZ){
      t=pitch;finish=vec3(7.,.74,0.);
    }
    // Beyond the continuous ridge the higher masonry is set back.
    // A ray can enter through the side of the block after passing its face.
    if(left&&x<corner){
      b=(p.z+25.66)/dz;
      pos=p+b*ray;
      if(b<t&&pos.x>=-50.&&pos.x<=edge&&pos.y+3.79<=22.87){
        float wall=pos.y+3.79;
        float band=wall<14.03?wall*(14.02/14.03):7.26+(wall-14.03)*(6.76/8.84);
        t=b;finish=vec3(1.,.87,0.);atlas=vec2(108.26+pos.x,45.+band);
      }
      b=(p.z+26.78)/dz;
      pos=p+b*ray;
      if(b<t&&pos.x>=-50.&&pos.x<=edge&&pos.y+3.79>=22.87&&pos.y+3.79<=26.5){
        t=b;finish=vec3(1.,.86,0.);atlas=vec2(46.55+(pos.x+50.)*(14.60/15.79),16.67+(pos.y-19.08)*(5.08/3.63));
      }
      b=(edge-p.x)/ray.x;
      pos=p+b*ray;
      bool upper=pos.y+3.79>22.87;
      if(b<t&&pos.z<=(upper?-26.78:-25.66)&&pos.z>=-44.52&&pos.y+3.79<=26.5){
        t=b;finish=vec3(8.,1.,0.);
      }
      b=(p.z+53.4)/dz;
      pos=p+b*ray;
      if(b<t&&pos.x>=-35.22&&pos.x<=-19.21&&pos.y+3.79<=28.48){
        t=b;
        upper=pos.y+3.79>24.1;
        finish=vec3(1.,upper?.90:.87,0.);
        atlas=upper?vec2(53.67+(pos.x+35.22)*(16.4/16.01),16.67+(pos.y-20.31)*(5.08/4.38)):
                    vec2(81.62+pos.x,1.+(pos.y+3.79)*(15.5/24.1));
      }
    }
    // The ribbed north block is set back behind the white corner.
    b=(p.z+41.55)/dz;
    pos=p+b*ray;
    if(b<t&&pos.x< -5.26&&pos.x> -12.35&&pos.y<20.43){
      t=b;finish=vec3(1.,.91,0.);atlas=vec2(69.21+pos.x,1.+(pos.y+3.79)*(15.5/24.22));
    }
    b=(p.z+40.68)/dz;
    pos=p+b*ray;
    if(b<t&&pos.x< -11.53&&pos.x> -19.21&&pos.y<17.67){
      t=b;finish=vec3(1.,.86,0.);atlas=vec2(66.11+pos.x,1.+(pos.y+3.79)*(15.5/21.46));
    }
    b=(p.z+41.72)/dz;
    pos=p+b*ray;
    if(b<t&&pos.x< -7.89&&pos.x> -19.21&&pos.y>=17.66&&pos.y<24.69){
      t=b;finish=vec3(1.,.97,0.);atlas=vec2(66.33+pos.x,16.67+(pos.y-17.66)*(5.08/7.03));
    }
    b=(-5.26-p.x)/min(-.0001,ray.x);
    pos=p+b*ray;
    if(left&&b<t&&pos.z<=-41.55&&pos.z>=-67.1&&pos.y<20.43){
      float wall=pos.y+3.79;
      if(wall>20.85)wall=17.94+(wall-20.85)*(2.82/3.37);
      else if(wall>4.6)wall=4.6+(wall-4.6)*(13.13/16.25);
      t=b;finish=vec3(2.,.91,0.);atlas=vec2(-23.88-pos.z,23.+wall);
    }
    b=(-7.89-p.x)/min(-.0001,ray.x);
    pos=p+b*ray;
    if(left&&b<t&&pos.z<=-41.55&&pos.z>=-64.51&&pos.y>=20.41&&pos.y<24.69){
      t=b;finish=vec3(2.,.87,0.);atlas=vec2(5.36-pos.z,18.66+(pos.y-20.41)*(3.09/4.28));
    }
    b=(p.z+82.62)/dz;
    pos=p+b*ray;
    if(b<t&&abs(pos.x)<16.98&&pos.y+3.79<20.29){
      t=b;finish=vec3(1.,1.,0.);atlas=vec2(63.+pos.x,26.79+pos.y);
    }
  }
  float ground=(p.y+3.79)/max(.0001,-ray.y);
  if(ground<t&&ray.y<0.&&p.z+ray.z*ground>=-82.62){
    float kerb=abs(p.z+ray.z*ground+16.)-5.67;
    bool road=kerb<0.;
    t=min(t,ground+(road?.132/max(.0001,-ray.y):0.));
    finish.x=road?5.:4.;
    if(abs(kerb)<.095)finish=vec3(6.,.32,0.);
  }
  // A ray crossing the lane can only meet a post close to where it
  // crosses that row. Test the two nearest depths rather than all 32.
  if(t>a&&ray.y<0.&&abs(x)<5.7){
    for(int k=0;k<2;k++){
      float side=k==0?-1.:1.;
      float stand=(p.z+26.58)/dz;
      vec2 mark=(p+stand*ray).xy-vec2(side*2.71,-3.79);
      if(stand<t&&abs(mark.x)<.299&&mark.y>=2.12&&mark.y<2.78){
        t=stand;finish=vec3(1.,1.12,0.);
        atlas=vec2(76.99,2.99)+vec2(mark.x+.299,mark.y-2.12)*vec2(.87/.598,.95/.66);
      }else if(stand<t&&abs(mark.x)<.033&&mark.y>=0.&&mark.y<2.9){
        t=stand;finish=vec3(6.,.123,0.);
      }
      float crossAt=(side*2.51-p.x)/(ray.x<0.?min(-.0001,ray.x):max(.0001,ray.x));
      float row=clamp(floor((dz*crossAt-p.z-25.58)/2.59),0.,14.);
      for(int j=0;j<2;j++){
        float post=(p.z+25.58+2.59*(row+float(j)))/dz;
        vec2 v=(p+post*ray).xy-vec2(side*2.51,-3.79);
        if(post<t&&abs(v.x)<.04&&v.y>=0.&&v.y<.91){
          t=post;finish=vec3(6.,v.y>.84?.65:.154,0.);
        }
      }
    }
  }
  vec3 hit=p+ray*min(t,112.);
  vec2 uv=clamp(atlas/vec2(80.,66.),.001,.999);
  vec3 col=streetColour(map,hit-p,hit,finish,uv,evening,smoothstep(55.,69.,abs(hit.x)));
  // The portico is normally occluded behind the opaque section mask.
  // Its real brass rail and slab are just a metre beyond the centre sash.
  vec2 at=p.xy+ray.xy*((p.z+6.836)/max(.001,-ray.z));
  float dx=abs(at.x+.025);
  float rod=max(dx-1.86,abs(at.y-1.376)-.026);
  float post=max(min(dx,abs(dx-1.5))-.019,abs(at.y-1.206)-.17);
  float aa=clamp(length(fwidth(at))*.54,.002,.12);
  float brass=1.-smoothstep(-aa,aa,min(rod,post));
  float slab=max(dx-3.52,at.y-1.036+.414*ray.y/max(.001,-ray.z));
  float sun=1.-.91*evening;
  vec2 deck=p.xz+ray.xz*clamp((p.y-1.036)/max(.001,-ray.y),.0,3.);
  float course=(deck.x+.025)/.7858+.5;
  float band=1.-.27*seam(course,.005)-.035*mod(floor(course),2.);
  float foot=length(vec2(abs(mod(deck.x+.775,1.5)-.75),deck.y+6.836));
  float shade=.65+.35*smoothstep(.01,.15,foot);
  shade*=1.-.27*exp(-46.*abs(deck.y+6.624));
  vec3 paving=vec3(.61,.494,.356)*band*shade*sun;
  paving*=.63+.48*smoothstep(6.53,6.82,-deck.y);
  col=mix(col,paving,1.-smoothstep(-aa,aa,slab));
  float railShine=exp(-abs(at.y-1.388)*92.);
  col=mix(col,vec3(.37,.195,.054)*sun*(.70+2.74*railShine),brass);
  return thPrecip(col,p,ray,vec2(0.,1.));
}

uniform sampler2D sashMirror,sashView;
uniform mat4 sashProjection,sashOutside;
uniform float sashWeight;

// Project the exiting ray into the same street the observer sees when
// the lower sash is raised. The rail is a metre from the centre pane.
// The lane beyond it is much farther away, so its parallax is smaller.
vec3 sashTransmission(vec3 start,vec3 ray,float footprint){
  vec3 rail=start+ray*((start.z+6.836)/max(.001,-ray.z));
  float hit=smoothstep(1.42,1.47,rail.y)+smoothstep(1.78,1.88,abs(rail.x+.025));
  float distanceZ=mix(6.836,24.88,min(1.,hit));
  vec3 point=start+ray*((start.z+distanceZ)/max(.001,-ray.z));
  vec4 clip=sashOutside*vec4(point,1.);
  vec2 uv=.5+.5*clip.xy/max(.001,clip.w);
  vec2 margin=min(uv,1.-uv);
  float live=sashWeight*smoothstep(.001,.021,min(margin.x,margin.y));
  vec3 col=textureLod(sashView,clamp(uv,.001,.999),clamp(log2(max(1.,footprint*113.)),0.,3.)).rgb;
  if(live>=.999)return col;
  return mix(outsideSash(start,ray),col,live);
}

// For the same ray, resolve the front reflection and the weaker return
// from the rear face against the same live image. Its transparent border
// exposes the registered survey only where the room has no coverage.
vec3 sashHit(vec3 p,vec3 ray){
  vec3 box=vec3(10.565-sign(ray.x)*p.x,ray.y>0.?6.70-p.y:p.y,5.295-p.z);
  vec3 dist=box/max(abs(ray),vec3(.0001));
  return p+ray*min(dist.x,min(dist.y,dist.z));
}
vec4 sashSample(vec3 hit,float lod){
  vec4 clip=sashProjection*vec4(hit,1.);
  vec2 uv=.5+.5*clip.xy/max(.001,clip.w);
  vec2 margin=min(uv,1.-uv);
  float coverage=smoothstep(.001,.028,min(margin.x,margin.y));
  return textureLod(sashMirror,clamp(uv,.001,.999),lod)*coverage;
}

// Scan 039, shot just inside the middle reveal, covers plan views and
// renderers without a live reflection. Keep the recess depth in the ray.
vec3 insideSash(vec3 p,vec3 ray,vec3 ghostPoint,vec3 ghostRay,float rearShare,float footprint){
  vec3 pt=sashHit(p,ray);
  vec3 v=pt-vec3(-.021,1.519,-4.69);
  vec2 uv=vec2(.5057,.5)+vec2(-atan(v.x,max(.008,v.z)),atan(v.y,max(.001,length(v.xz))))*.31830989;
  vec3 lining=texture2D(sashLining,clamp(uv,.004,.996),.16).rgb;
  vec3 roomLight=vec3(.88,.94,1.)*sunLevel*.68+vec3(.79,.55,.33)*lampHouse;
  vec3 shade=mix(vec3(.26,.165,.087),lining,liningReady*smoothstep(.0,.46,v.z));
  vec3 reflected=shade*roomLight;
  float glint=smoothstep(.70,.975,min(shade.g,shade.b));
  reflected+=vec3(3.5,2.54,1.46)*glint*lampHouse;
  if(probeReady>.5){
    vec3 live=textureLod(probeCube,pt-probeEye,clamp(log2(max(1.,footprint*probeSize)),.62,3.)).rgb;
    reflected=mix(reflected,live,.77);
  }
  if(sashWeight>0.&&cameraPosition.z>p.z){
    float lod=clamp(log2(max(1.,footprint*112.)),.06,3.);
    vec4 front=sashSample(pt,lod);
    vec4 rear=sashSample(sashHit(ghostPoint,ghostRay),lod+.31);
    vec4 live=mix(front,rear,rearShare);
    reflected=reflected*(1.-sashWeight*live.a)+sashWeight*live.rgb;
  }
  return reflected;
}

// Unpolarised dielectric reflectance at an air/crown-glass interface.
const float glassIOR=1.52;
float sashFresnel(float airCos,float glassCos){
  vec2 a=vec2(airCos,glassIOR*airCos);
  vec2 b=vec2(glassIOR*glassCos,glassCos);
  vec2 f=(a-b)/max(a+b,vec2(.0001));
  return .5*dot(f,f);
}

void main(){
  #include <clipping_planes_fragment>
  if(physical.y-floorY>vvCut.x)discard;
  ${assembly}
  vec3 eye=isOrthographic?normalize(vec3(viewMatrix[0].z,viewMatrix[1].z,viewMatrix[2].z))
                          :normalize(cameraPosition-physical);
  vec4 bay, lines;
  float radius,clothDepth,opening;
  ${bars}
  // The glass figure follows the wooden sash when it slides. Use the
  // moved position only when tracing into the street and into the hall.
  float x=q.x-bay.x,ax=abs(x);
  bool arch=radius>1.;
  bool lower=abs(bay.x)<.1&&ax<.535&&q.y<bay.z;
  vec4 d=abs(q.y-lines);
  float stile=lower?.505:.544;
  float jamb=abs(ax-stile)-(lower?.0205:.026);
  float vertical=min(abs(ax-bay.y)-.011,jamb);
  if(arch)vertical=min(vertical,abs(ax-1.01)-.0125);
  float horizontal=min(min(d.y,d.z),d.w)-.011;
  horizontal=min(horizontal,abs(q.y-bay.z)-(ax>.56?.0105:.021));
  horizontal=min(horizontal,min(d.x-.046,abs(q.y-bay.w)-.021));
  float row=dot(step(lines,vec4(q.y)),vec4(1.))+step(bay.z,q.y);
  float col=sign(x)*(step(bay.y,ax)+step(.544,ax)+step(1.01,ax));
  if(q.y>bay.w){
    horizontal=q.y-bay.w-.021;
    vertical=radius-length(vec2(x,q.y-3.76))-.055;
    col=0.;
  }
  float footprint=max(.0001,length(fwidth(q.xy)));
  float resolve=1.-smoothstep(.009,.068,footprint);
  float edge=max(0.,min(horizontal,vertical));
  float lip=exp(-edge*95.)*resolve;
  float seed=hash21(vec2(col+5.*bay.x,row));
  vec2 bias=vec2(seed,fract(17.41*seed))-.5;
  vec2 st=q.xy+17.3*bias;
  // Slightly bowed individual lights, with a narrow roll by the putty
  // and much finer variations in wedge angle between the two faces.
  vec2 roll=vec2(sin(8.6*st.y+3.2*st.x),cos(6.1*st.x-4.3*st.y));
  vec2 stria=vec2(thNoise(st*vec2(17.,3.)),thNoise(st.yx*vec2(12.,2.)))-.5;
  vec2 tilt=bias*.008+.0024*roll+.0023*stria*resolve;
  vec2 rimSlope=lip*vec2(sign(x)*step(vertical,horizontal),step(horizontal,vertical));
  tilt+=.026*rimSlope;
  vec2 wedge=.0018*bias+.0012*roll+.0029*stria*resolve-.009*rimSlope;
  bool within=eye.z>=0.;
  float side=within?1.:-1.;
  vec3 frontNormal=side*normalize(vec3(tilt,1.));
  vec3 rearNormal=side*normalize(vec3(tilt+side*wedge,1.));
  float nv=clamp(dot(eye,frontNormal),0.,1.);
  vec3 inGlass=refract(-eye,frontNormal,1./glassIOR);
  float path=.008/max(.1,-dot(inGlass,rearNormal));
  vec3 exitPoint=physical+inGlass*path;
  vec3 transmitted=refract(inGlass,rearNormal,glassIOR);
  vec3 bounce=reflect(-eye,frontNormal);
  vec3 back=reflect(inGlass,rearNormal);
  vec3 ghostPoint=exitPoint+back*(.008/max(.1,dot(back,frontNormal)));
  vec3 ghostRay=refract(back,-frontNormal,glassIOR);
  float f=sashFresnel(nv,-dot(inGlass,frontNormal));
  float fr=sashFresnel(max(0.,-dot(transmitted,rearNormal)),-dot(inGlass,rearNormal));
  float second=(1.-f)*(1.-f)*fr/max(.0001,1.-f*fr);
  float reflection=min(1.,f+second);
  // Near grazing incidence the rear ray may be totally internally reflected.
  if(dot(transmitted,transmitted)<.5){reflection=1.;transmitted=-eye;}
  if(dot(ghostRay,ghostRay)<.5)ghostRay=bounce;
  transmitted.z=-side*max(.001,abs(transmitted.z));
  bounce.z=side*max(.001,abs(bounce.z));
  ghostRay.z=side*max(.001,abs(ghostRay.z));
  vec3 street=within&&sashWeight>0.?sashTransmission(exitPoint,transmitted,footprint):
    outsideSash(within?exitPoint:physical,within?transmitted:bounce);
  vec3 roomRay=within?bounce:transmitted;
  vec3 hall=insideSash(within?physical:exitPoint,roomRay,ghostPoint,ghostRay,second/max(.001,reflection),footprint);
  // The curtains stand between the pane and the room probe. Catch their
  // warm reverse folds when the reflected ray crosses a drawn leaf.
  vec2 cloth=vec2(x,physical.y)+roomRay.xy*(clothDepth/max(.018,roomRay.z));
  float drop=clamp(((arch?5.10:3.25)-cloth.y)/(arch?3.73:1.935),0.,1.);
  float gap=opening*drop*(.59+.41*drop)*(arch?radius-.347:.411);
  float hem=abs(cloth.x)-gap;
  float wave=hem*(arch?11.:6.)/max(.21,(arch?radius:.595)-gap);
  float fold=cos(6.283*(wave+.12*sin(1.37*wave-3.*drop)));
  float softness=clamp(length(fwidth(cloth))*.54,.009,.095);
  float edges=smoothstep(-softness,softness,hem)*(1.-smoothstep(radius,radius+.14,abs(cloth.x)));
  float pleat=.73+.285*fold*(1.-smoothstep(.22,.62,fwidth(wave)));
  vec3 linen=vec3(1.,.71,.424)*(.88*sunLevel+.34*lampHouse);
  hall=mix(hall,linen*pleat,edges*smoothstep(.91,.96,cloth.y));
  // The live hall is exposed for a dark timber interior. Recover the
  // warm highlights in its reflected image without lifting the blacks.
  vec3 silver=within?hall:street;
  if(within){
    silver*=1.+(1.-reflection)*mix(1.85,.72,evening);
    silver/=1.+silver*.031;
  }
  vec3 transmittance=exp(-vec3(4.35,1.04,1.79)*path)*(.992+.012*seed);
  vec3 outgoingLight=mix((within?street:hall)*transmittance,silver,reflection);
  // Contact shadow, a fine cool arris and a warmer reflected putty bead.
  float bead=exp(-abs(edge-.004)*530.)*resolve;
  outgoingLight*=1.-.32*lip;
  outgoingLight+=vec3(.55,.69,.70)*(.11*lip+.32*bead)*(.73*sunLevel+.27*lampHouse);
  if(phase<.998)outgoingLight+=vec3(1.,.655,.22)*2.24*(1.-smoothstep(0.,.0022,age));
  vec4 diffuseColor=vec4(1.);
  #include <opaque_fragment>
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
  #include <premultiplied_alpha_fragment>
  #include <dithering_fragment>
}
`}
