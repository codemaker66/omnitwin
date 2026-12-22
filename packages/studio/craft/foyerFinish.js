// Shared by the full studio and the lighter travelling camera. Work in
// survey metres so the grain, lamp images and tesserae stay on the joinery
// as the planner animates between the stacked and exploded floors.
export const foyerFinish=`
float vestibuleFit(float x){return exp2(-x*x);}
// The survey contains repeated exposure seams and dark pinholes in the
// limestone. Re-lay only the pale fields inside the measured borders.
// The wave frieze, rosettes, armorial inlay and rules keep the survey UVs.
float inlayBand(float u,float mid,float width,float aa){
 return 1.-smoothstep(width-aa,width+aa,abs(u-mid));
}
vec4 laidStone(vec3 rgb,vec2 metres){
 vec2 uv=(metres+vec2(1.634,5.32))*vec2(1110./3.277,3620./10.747);
 vec2 aa=clamp(.76*fwidth(uv),vec2(.6),vec2(9.));
 float u=uv.x,t=uv.y;
 float field=max(inlayBand(t,587.,270.,aa.y),max(inlayBand(t,1792.,277.,aa.y),inlayBand(t,2997.,270.,aa.y)));
 float lines=max(inlayBand(u,211.5,10.5,aa.x),inlayBand(u,904.5,10.5,aa.x));
 float eagle=1.-smoothstep(.87,1.,length((uv-vec2(555.,1786.))/vec2(144.,212.)));
 // Pale margins either side of each of the six wave courses. The
 // rosettes in the right-hand verge are separate stonework.
 float scroll=min(min(abs(t-156.),abs(t-1014.)),min(min(abs(t-1357.),abs(t-2227.)),min(abs(t-2570.),abs(t-3426.))));
 float verge=inlayBand(scroll,106.,32.,aa.y)*(1.-smoothstep(893.-aa.x,893.+aa.x,u));
 float openStone=max(field,verge)*(1.-lines)*(1.-smoothstep(979.-aa.x,979.+aa.x,u))*(1.-eagle);
 // Hand laid 13 mm travertine tesserae. A continuous slight bow in each
 // course prevents dead-straight digital rulings. Integrate to the mean
 // ivory when a single chip is smaller than the projected footprint.
 vec2 course=metres*vec2(76.,74.);
 course+=.09*sin(course.yx*.19+sin(course*.098));
 vec2 chip=floor(course);
 vec3 seed=fract(chip.xyx*vec3(.1031,.103,.0973));
 seed+=dot(seed,seed.yzx+33.33);
 vec2 shade=fract((seed.xx+seed.yz)*seed.zy)-.5;
 vec2 span=fwidth(course);
 float nearTile=1.-smoothstep(.28,1.08,max(span.x,span.y));
 vec2 gap=abs(fract(course)-.5);
 vec2 grout=smoothstep(.47-.5*span-.018,.47+.5*span+.018,gap);
 float joint=max(grout.x,grout.y);
 float limestone=(.083*shade.x+.041*shade.y+.017-.19*joint)*nearTile;
 float vein=sin(16.*metres.x+4.*metres.y+.71*sin(12.*metres.y+13.*metres.x));
 vec3 porcelain=vec3(.805,.725,.59)*(1.+limestone+.007*vein);
 porcelain+=vec3(.009,.002,-.017)*nearTile*shade.y;
 // Keep the darker stone inlays and coloured tesserae. Clean incidental
 // grains in the narrow cream courses without treating the crest as dirt.
 float value=dot(rgb,vec3(.25,.65,.1));
 float cream=smoothstep(.085,.242,value)*(1.-smoothstep(.028,.102,max(rgb.r*.69-rgb.g,rgb.b-rgb.g)));
 vec3 border=mix(rgb*vec3(.99,.964,.988),porcelain+.29*(rgb-vec3(.433,.326,.217)),cream);
 float laid=max(openStone,cream);
 // The grout in a dark course is still legible, but individual scan
 // flecks are given a much lower contrast in pale marginal stone.
 float relief=laid*.000043*nearTile*(.27*shade.x-joint);
 // Preserve the accent courses between adjacent panels without
 // copying the scanner's pepper noise onto the surrounding white chips.
 float central=inlayBand(u,557.,335.,aa.x);
 float seam=inlayBand(t,1186.,10.,aa.y)+inlayBand(t,2398.,10.,aa.y);
 vec3 finish=mix(border,porcelain,max(openStone,central*seam));
 // Contact shadow of the four sockets, including their narrow seals.
 vec2 local=metres-vec2(1.408,0.);
 float closest=min(min(abs(local.y-3.956),abs(local.y-4.323)),min(abs(local.y-4.701),abs(local.y-5.151)));
 float gapFeet=length(max(vec2(abs(local.x),closest)-vec2(.068,.067),vec2(0.)));
 float footShade=1.-.56*exp2(-gapFeet*84.)-.20*exp2(-gapFeet*19.);
 return vec4(finish*footShade,relief);
}
vec4 entryTimber(vec3 rgb, vec3 p, vec3 n, float k) {
 float h=p.y+3.645;
 // Orient the figure separately on uprights and rails. Gently offset the
 // sawn rings from one field to the next. Fade fibres below pixel pitch.
 vec2 st=vec2(abs(n.x)>abs(n.z)?p.z:p.x,h);
 if(abs(n.y)>.82)st=vec2(p.x,p.z);
 else if(k==2.)st=st.yx;
 float band=fract(sin(floor((st.x+5.36)/.487)*3.871)*36.75);
 float u=st.x,y=st.y+.46*band;
 float slow=sin(9.7*u+2.72*y)+.45*cos(42.*u-2.8*y);
 u+=.0078*slow+.002*sin(71.*u+5.*y);
 float rad=length(vec2(.11*sin(12.*u)+.022*band,.042*cos(2.71*y+u*4.7)));
 float rings=148.*u+5.45*sin(21.*u+2.*y)+169.*rad;
 float px=fwidth(st.x);
 float ripple=sin(rings+2.7*sin(.49*rings)+.4*slow);
 float early=(.076*ripple+.041*sin(rings*1.94))*(1.-smoothstep(.003,.013,px));
 float pore=sin(1191.*u+.58*rings+1.43*sin(12.*y+160.*u));
 float ray=sin(625.*u+1.22*sin(67.*u+4.2*y));
 float fine=(.061*pore+.069*ray)*(1.-smoothstep(.00054,.0037,px));
 float pattern=1.+.041*slow+.038*sin(38.*u+.74*y)+early+fine;
 float relief=.00043*(early+fine);
 // A darker, less yellow cut on the tall inset panels. Leave the carved
 // oak seats and leather at their measured value and ground the skirting.
 float field=smoothstep(.94,1.18,h)*(1.-smoothstep(2.04,2.23,h));
 float honey=smoothstep(.13,.36,rgb.r);
 vec3 oil=mix(vec3(.95,.962,.988),vec3(.779,.737,.839),honey);
 oil*=mix(vec3(1.),vec3(.888,.811,.774),field*honey);
 float seam=smoothstep(.024,.24,h);
 return vec4(rgb*oil*(.76+.24*seam)*pattern,relief);
}
vec4 entryFinish(vec3 rgb, vec3 p, vec3 n, float k) {
 vec4 result=vec4(rgb,0.);
 if(k==4.&&p.y+3.645<.065&&p.z> -5.34&&n.y>.75){
   result=laidStone(rgb,p.xz);
 }else if(k==1.||k==2.){
   result=entryTimber(rgb,p,n,k);
 }
 return result;
}
// Analytic reflected pendants and cove, including sources behind the eye.
// Each glint is locked to a light position, clipped at the end of its run.
vec3 entryGlaze(vec3 p,vec3 n,vec3 eye,float k,float lit,float day){
 bool floorStone=k==4.&&p.y< -3.58&&n.y>.75&&p.z> -5.34;
 bool timber=k==1.||k==2.,glass=k==6.;
 if(!floorStone&&!timber&&!glass)return vec3(0.);
 vec3 ray=reflect(-eye,n);
 float edge=1.-clamp(dot(n,eye),0.,1.);
 float coat=.035+.49*edge*edge*edge*edge;
 float height=-.943-p.y;
 float d=height/max(.002,ray.y);
 vec2 hit=p.xz+ray.xz*d;
 float distanceToLamp=abs(hit.y-.005-2.7035*clamp(floor((hit.y-.005)/2.7035+.5),-1.,1.));
 float breadth=.16+(glass?.025:floorStone?.05:.074)*abs(d);
 float image=vestibuleFit((hit.x-.015)/breadth)*vestibuleFit(distanceToLamp/(1.47*breadth));
 float strip=vestibuleFit((abs(hit.x)-1.54)/(.118+.8*breadth))*(1.-smoothstep(5.16,5.73,abs(hit.y)));
 float allowed=smoothstep(.003,.13,ray.y)*smoothstep(.02,.25,height)*(1.-smoothstep(11.,17.,d));
 vec3 warm=vec3(1.,.832,.597)*lit;
 vec3 glow=warm*allowed*(2.75*image+.437*strip);
 if(floorStone){
   // Reflect the lit opening at the foot of the stair and the side walls
   // in honed stone. Evaluate on the reflected ray; soften with distance.
   float dz=(5.48-p.z)/max(.025,ray.z);
   vec2 stair=p.xy+ray.xy*dz;
   float blur=.095+.087*dz;
   float aperture=inlayBand(stair.x,-.01,1.265,blur)*inlayBand(stair.y,-2.08,1.40,blur);
   float bounce=vestibuleFit((stair.y+2.87)/(.45+blur));
   vec3 stairLight=vec3(.73,.865,1.04)*day*(.26+.89*bounce)+warm*.34;
   glow+=aperture*stairLight*smoothstep(.07,.45,ray.z);
   float wall=(1.54-sign(ray.x)*p.x)/max(.015,abs(ray.x));
   vec2 wood=p.yz+ray.yz*wall;
   float panels=1.-smoothstep(4.96,5.58,abs(wood.y));
   glow+=panels*vec3(.37,.182,.072)*lit*vestibuleFit((wood.x+2.32)/1.26);
   glow+=warm*allowed*(.86*image+.23*strip);
   coat=.049+.39*pow(edge,4.);
 }
 if(glass){
   // Dark recesses behind side-door panes with the rails opposite
   // reflected across them, instead of a solid blue rectangle.
   float across=3.1/max(.024,abs(ray.x));
   float rise=p.y+3.645+across*ray.y;
   float shelf=vestibuleFit((rise-2.43)/.13)+.811*vestibuleFit((rise-.95)/.073);
   glow+=warm*(.22+.81*shelf)*(1.-smoothstep(5.21,5.47,abs(p.z+across*ray.z)));
 }
 return coat*(glow+day*vec3(.176,.205,.25)*smoothstep(.51,.913,-ray.z));
}
`
