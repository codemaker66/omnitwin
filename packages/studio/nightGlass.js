// Atmospheric radiance at exterior glass in the registered survey frame.
// RGB is linear, before room exposure / tone mapping. Exterior weather is
// illustrative. It does not change the captured survey images.
export const nightGlass = `
// A bent ray through two exponential layers. Approximate the terrestrial
// tangent-path limit rather than letting optical depth blow up at sunset.
float thAirMass(float mu,float h){
 float y=max(mu,0.);
 return (1.+sqrt(1.+h))/(y+sqrt(y*y+h));
}
vec3 thColumns(float mu){
 vec3 rayleigh=vec3(.047,.108,.255)*thAirMass(mu,.0031);
 float veil=.018+.095*climate.w+.041*climate.y;
 return rayleigh+veil*thAirMass(mu,.00048);
}
float thNoise(vec2 p){
 vec2 a=floor(p),v=fract(p);
 v=v*v*(3.-2.*v);
 return mix(mix(hash21(a),hash21(a+vec2(1.,0.)),v.x),
            mix(hash21(a+vec2(0.,1.)),hash21(a+vec2(1.,1.)),v.x),v.y);
}
// Perspective through a high cirrus layer and a lower cloud deck. Layers
// move at different rates and the sunward edges sample a thinner column.
float thCloud(vec2 p){
 mat2 spin=mat2(1.61,1.27,-1.27,1.61);
 vec2 a=spin*p+vec2(9.,.01*windTime);
 vec2 b=spin*a+vec2(3.7,2.);
 return .55*thNoise(p)+.27*thNoise(a)+.13*thNoise(b)+.05*thNoise(spin*b);
}
vec3 thFirmament(vec3 d){
 float mu=clamp(dot(solarDir,d),-1.,1.);
 float day=smoothstep(-.109,.045,solarDir.y);
 float up=.5*(d.y+sqrt(d.y*d.y+.0012));
 float low=exp(-5.*up);
 float c=climate.x,wet=climate.y,ice=climate.z,veil=climate.w;
 vec3 trans=exp(-thColumns(up));
 vec3 sunTrans=exp(-thColumns(solarDir.y));
 float rayPhase=.75*(1.+mu*mu);
 float mieDen=max(.0324,1.6724-1.64*mu);
 float miePhase=.3276/(mieDen*sqrt(mieDen));
 // Broad blue multiple-scatter approximation and forward Mie lobe.
 float haze=.045+.21*veil+.115*wet;
 vec3 light=mix(vec3(.66,.81,1.),sunTrans,.52);
 vec3 sky=(1.-trans)*light*rayPhase*1.82+vec3(.17,.30,.55);
 sky+=sunTrans*miePhase*haze*(.18+.82*low);
 float disc=length(d-solarDir),aa=clamp(length(fwidth(d))*.64,.00032,.022);
 float disk=1.-smoothstep(.00464-aa,.00464+aa,disc);
 sky+=sunTrans*(24.*disk+.46*exp(-18.*disc))*smoothstep(-.011,.004,solarDir.y);
 // Low sun from the real azimuth. A cool horizon remains opposite the sun.
 vec3 twilight=mix(vec3(.109,.153,.29),vec3(.52,.135,.062),smoothstep(-.25,.93,mu)*low);
 float glow=smoothstep(-.235,-.034,solarDir.y)*(1.-smoothstep(-.045,.15,solarDir.y));
 vec3 dark=mix(vec3(.003,.008,.024),vec3(.016,.029,.055),low);
 dark+=moon*vec3(.038,.067,.122)+twilight*glow;
 sky=mix(dark,sky,day*(.50+.50*smoothstep(-.055,.26,solarDir.y)));
 vec3 sunset=vec3(1.65,.58,.151)*(.35+.8*max(0.,mu))+vec3(.06,.06,.123);
 sky=mix(sky,sunset,amber*day*low*(.295+.57*smoothstep(-.4,.72,mu)));
 if(solarDir.y<-.016&&d.y>0.){
  // Stereographic hemisphere, avoiding a seam at the north meridian.
  vec2 field=d.xz*(135./(1.+d.y));
  vec2 cell=floor(field);
  float gate=hash21(cell+72.94);
  vec2 off=.15+.7*vec2(hash21(cell-.64),hash21(cell+4.7));
  float r=length(fract(field)-off);
  float size=.032+.055*smoothstep(.97,1.,gate);
  float px=max(.018,aa*92.);
  float star=(1.-smoothstep(size-px,size+px,r))*min(1.,size/px);
  sky+=vec3(.75,.83,1.)*star*smoothstep(.89,1.,gate)
    *smoothstep(.055,.365,up)*(1.-smoothstep(-.26,-.115,solarDir.y))*(1.-.7*moon);
  // At night sourceDir is the ephemeris direction of the moon.
  vec3 delta=d-sourceDir;
  float lunar=length(delta);
  float radius=.00452;
  vec3 offset=delta/radius;
  vec3 normalL=offset-sourceDir*sqrt(max(0.,1.-dot(offset,offset)));
  float phaseLit=smoothstep(-.15,.18,dot(normalL,solarDir));
  float diskL=1.-smoothstep(radius-aa,radius+aa,lunar);
  vec3 moonColour=vec3(.76,.843,1.);
  sky+=moonColour*((.029+phaseLit*3.95)*diskL*min(1.,radius/aa)
       +moon*(.39*exp(-lunar*10.)+1.43*exp(-lunar*74.)))*smoothstep(-.01,.01,sourceDir.y);
 }
 if(c>.001){
  float altitude=smoothstep(-.017,.122,d.y);
  vec2 deck=d.xz*(2.4/(.19+up))+windTime*vec2(.021,-.008);
  float body=thCloud(deck);
  float cirrus=thNoise(deck*vec2(.6,3.1)+windTime*vec2(.013,.009));
  float density=smoothstep(.73-c*.82,1.13-c*.82,body+.079*cirrus)*smoothstep(0.,.14,c);
  float rim=max(0.,thNoise(deck)-thNoise(deck+solarDir.xz*.146));
  vec3 silver=mix(vec3(.51,.605,.74),vec3(1.07,1.13,1.2),low);
  silver*=1.19-.59*body+.32*ice-.24*wet;
  silver=mix(silver,silver*vec3(1.22,.65,.4),amber*.72);
  silver+=sunTrans*rim*(.36+.44*miePhase);
  vec3 cloud=mix(dark*vec3(1.36,1.18,1.06),silver,day);
  // Below the horizon the view terminates on masonry or the forecourt.
  // Fade the turbulent detail into a continuous ground-level haze.
  vec3 ground=mix(dark*vec3(1.36,1.18,1.06),
    vec3(.82,.857,.91)*(1.+.29*ice-.29*wet)*mix(vec3(1.),vec3(1.22,.65,.4),amber*.72),day);
  float blend=mix(c*.91,density+(1.-density)*cirrus*.21*c,altitude);
  sky=mix(sky,mix(ground,cloud,altitude),blend);
 }
 return max(sky,vec3(0.));
}

// Wind and gravity move two separate sheets of particles at fixed distances
// beyond the glass. Each drop or flake lives in the same metric frame as the
// room so that it continues across mullions and cannot fall indoors.
float thDrift(vec2 at,float t,float salt,float flake){
 float wind=.16+.045*sin(.86*t+salt);
 vec2 p=at;
 p.x+=wind*p.y;
 if(flake>.01)p.x+=.047*sin(3.*p.y+1.4*t+salt);
 p.y+=t*mix(5.74,.834,flake)*(1.+salt*.017);
 vec2 cells=p*mix(vec2(13.,4.1),vec2(8.,7.),flake)+salt;
 vec2 tile=floor(cells);
 vec2 uv=fract(cells)-.5;
 uv+=vec2(hash21(tile+salt)-.5,hash21(tile-salt)-.5)*vec2(.61,.2);
 float a=hash21(tile+17.713);
 float size=mix(.012,.027+.036*a,flake);
 vec2 size2=vec2(size,mix(.222,size,flake));
 vec2 span=max(fwidth(cells),vec2(.002));
 vec2 blur=max(size2,span*.49);
 float area=(size2.x*size2.y)/(blur.x*blur.y);
 float falloff=exp(-dot(uv/blur,uv/blur));
 return area*falloff*smoothstep(.14,.96,a)*(1.-smoothstep(.7,1.8,max(span.x,span.y)));
}
vec3 thPrecip(vec3 colour,vec3 p,vec3 d,vec2 axis){
 float strength=max(climate.y,climate.z);
 if(strength<.001)return colour;
 vec2 lateral=vec2(axis.y,-axis.x);
 vec2 at=vec2(dot(p.xz,lateral),p.y);
 vec2 slope=vec2(dot(d.xz,lateral),d.y)/max(.263,dot(d.xz,axis));
 float flake=smoothstep(0.,.8,climate.z);
 float drops=thDrift(at+.41*slope,windTime,2.3,flake)
             +.77*thDrift(at+1.87*slope,windTime,8.9,flake);
 float highlight=mix(.13,.51,sunLevel)+.17*moon;
 vec3 wet=vec3(.76,.84,1.)*(highlight+.33*flake);
 return colour+wet*strength*drops;
}
vec3 skyThroughGlass(vec3 old,vec3 p,vec3 eye){
 // k=6 also occurs on interior fanlights and screens. Only expose a
 // weather surface at room-specific exterior openings.
 if(zone==10.||(zone==9.&&p.z>-5.3)||(zone==4.&&p.z>-6.)
    ||((zone==7.||zone==8.)&&p.z<18.5))return old;
 vec2 outward=vec2(0.,-1.);
 if(zone==2.||((zone==5.||zone==6.)&&p.z>-6.2))outward=vec2(zone==6.?1.:-1.,0.);
 if(zone==7.||zone==8.)outward=vec2(0.,1.);
 vec3 dir=-eye;
 float face=dot(dir.xz,outward);
 if(face<=.03)return old;
 // Maintain the photographed Glassford Street elevation on the reference
 // plane at Z = -24.88 m. The ascending ray clears its roofs above 14 m.
 bool street=zone==1.||zone==4.||zone==9.||((zone==5.||zone==6.)&&p.z<-6.2);
 float projected=p.y+dir.y*(street?max(1.,p.z+24.88):8.)/max(.16,face);
 float skyFraction=street?smoothstep(11.4,14.8,projected):smoothstep(2.4,5.1,projected);
 vec3 sky=thFirmament(dir);
 float thin=climate.w+.35*climate.z;
 float mist=(1.-exp(-thin*(street?.87:.39)))*exp(-max(0.,p.y)*.046);
 vec3 softened=old*max(.29,1.-.22*climate.x-.28*climate.y);
 // Nearer rooftops and the surface of the glazing retain a faint skylight.
 vec3 reflected=sky*(.35+.34*smoothstep(-.15,.45,dir.y));
 vec3 light=mix(softened,reflected,.13+.51*mist);
 light=mix(light,sky,skyFraction*.935);
 return thPrecip(light,p,dir,outward);
}

// Warm iron lantern against a shaded court. Separate the near lantern from
// its pool of light on wet stone, so the two move relative to one another.
vec3 courtLamp(vec3 colour,vec2 uv,vec2 base,float lit,float day){
 vec2 a=uv*vec2(1.,.84);
 float r2=dot(a,a);
 vec2 wet=base*vec2(1.14,1.55);
 float wash=exp(-dot(wet,wet));
 float shaft=1.-smoothstep(.018,.032,abs(uv.x));
 float foot=1.-smoothstep(.065,.089,abs(uv.x));
 float post=mix(shaft,foot,1.-smoothstep(-.88,-.73,uv.y))*(1.-smoothstep(-.17,-.115,uv.y));
 float shade=1.-smoothstep(.011,.031,abs(uv.x)+1.56*abs(uv.y-.173)-.13);
 float finial=1.-smoothstep(.016,.031,length(uv-vec2(0.,.28)));
 float glass=1.-smoothstep(-.009,.013,max(abs(uv.x)-.094-.108*uv.y,abs(uv.y)-.133));
 float frame=1.-smoothstep(-.01,.009,max(abs(uv.x)-.111-.108*uv.y,abs(uv.y)-.152));
 float edge=max(max(shade,finial),max(post,frame));
 vec3 iron=mix(vec3(.009,.012,.017),vec3(.16,.17,.18),day);
 colour=mix(colour,iron,edge*.89);
 vec3 warm=vec3(1.,.445,.137);
 colour+=warm*lit*(.135*wash+.063*exp(-r2*1.91)+.41*exp(-r2*16.));
 float glow=glass*(.78+.22*smoothstep(.0,.024,abs(uv.x-.028)));
 return colour+glow*(lit*(warm*1.6+vec3(2.71,1.78,.882)*exp(-r2*62.))+day*vec3(.52,.54,.53));
}

vec3 courtyard(vec3 p,vec3 eye,float night,float amber,float moon){
 // Small changes in the sightline translate across a continuous elevation.
 // Compress the vertical field from high dollhouse angles to keep the
 // ground in view without letting a low sill fill every pane with paving.
 vec2 slope=-eye.xy/max(.32,-eye.z);
 vec2 ray=slope/(1.+abs(slope)*vec2(.45,1.54));
 vec2 wall=p.xy+ray*vec2(6.32,3.86);
 // Seen steeply from above, the camera looks down into a lower court.
 // Keep the plane continuous across all four panes.
 wall.y+=1.12;
 vec2 nearPlane=p.xy+ray*1.98;
 float dusk=clamp(night,0.,1.);
 float day=1.-dusk;
 float lamps=smoothstep(.22,.86,dusk);
 float blueHour=4.*dusk*day;
 float top=smoothstep(-2.87,1.18,wall.y);
 float lift=clamp(moon,0.,1.)*dusk;
 vec3 sky=thFirmament(-eye);
 // Stone window bays on the far side. Vary the lintel, reveal and
 // illumination by bay while keeping the repetition tied to world metres.
 float bay=floor((wall.x+.84)/2.61);
 float x=fract((wall.x+.84)/2.61)*2.61-1.305;
 float seed=fract(sin(17.6*bay+1.163)*51.27);
 float y=wall.y+1.19+.116*seed;
 float head=length(vec2(x,max(0.,y-.31)));
 float arch=max(head-.532,-y-.796);
 float inside=1.-smoothstep(-.02,.038,arch);
 float reveal=1.-smoothstep(.012,.115,abs(arch-.065));
 float astragal=1.-smoothstep(.012,.043,min(abs(x),abs(y-.146)));
 float lit=smoothstep(.62,.88,seed);
 vec3 shade=mix(vec3(.64,.65,.66),vec3(.012,.021,.041),dusk);
 vec2 masonry=wall*vec2(1.26,3.1);
 masonry.x+=.5*mod(floor(masonry.y),2.);
 vec2 grain=abs(fract(masonry)-.5);
 float mortar=smoothstep(.457,.499,max(grain.x,grain.y));
 shade*=1.-.18*climate.x-.23*climate.y;
 vec3 stone=shade*(.79+.18*seed+.21*reveal-.118*mortar);
 stone+=shade*.135*exp(-63.*abs(y+.852));
 stone+=vec3(.015,.026,.048)*(lift+blueHour);
 vec3 recess=mix(vec3(.34,.432,.54),vec3(.004,.009,.027),dusk);
 recess+=lamps*lit*vec3(.367,.166,.054);
 stone=mix(stone,recess,inside*(1.-.77*astragal));
 float cornice=.94+.48*step(.38,seed);
 float roof=smoothstep(cornice-.05,cornice+.03,wall.y);
 vec3 colour=mix(stone,sky,roof);
 // Reflected sky on the court and soft backscatter in the glazing.
 float floorMask=1.-smoothstep(-2.96,-2.78,wall.y);
 colour=mix(colour,sky*vec3(.37,.438,.55),floorMask);
 colour=mix(colour,sky,.26+.22*top+.18*climate.w);
 vec2 paving=p.xy+ray*3.42;
 float reflected=exp(-24.*pow(abs(paving.x+4.635),2.))+exp(-21.*pow(abs(paving.x+10.516),2.));
 float glints=.55+.24*sin(57.*paving.y+7.*paving.x)+.21*sin(108.*paving.y);
 colour+=lamps*reflected*(.83+1.29*climate.y)*vec3(.26,.095,.021)*glints*smoothstep(.45,1.15,-paving.y-2.4);
 colour=courtLamp(colour,nearPlane-vec2(-4.635,-1.819),paving-vec2(-4.635,-2.91),lamps,day);
 colour=courtLamp(colour,nearPlane-vec2(-10.516,-1.819),paving-vec2(-10.516,-2.91),lamps,day);
 float sheen=pow(1.-clamp(-eye.z,0.,1.),3.);
 colour+=vec3(.06,.052,.038)*(sheen+.079);
 // Sunlit panes retain a high minimum level, with detail reappearing
 // as the exterior darkens relative to the electric light indoors.
 colour=mix(colour,sky*(.91+.11*top),day*.43);
 return thPrecip(colour,p,-eye,vec2(0.,1.));
}
`
