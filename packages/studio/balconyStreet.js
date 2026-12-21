import {nightGlass} from './nightGlass.js'

// A single pitch across the painted elevation in scans 031/032. Heights
// above the kerb from the 0.5 m DSM, fitted before district simplification.
// The fallback ray intersections in sashFinish use the same dimensions.
export const bacchusRoof={
  left:-34.21,right:-5.69,front:-24.88,eaves:12.10,ridgeZ:-31.65,crest:15.98,back:-38.35
}

// The five sashes and the open balcony use the same measured architecture.
// Keep this one batched mesh separate from the planner's wider city scene.
const vertexShader=`
attribute vec3 finish;
varying vec3 p, surface;
varying vec2 st;
void main(){
  p=position;
  st=uv;
  surface=finish;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
  if(finish.x<.5)gl_Position.z=gl_Position.w*.999999;
}`
// Both the open balcony and the closed window shade the same street.
// Pass the ray explicitly so the planner's parallel projection also works.
export const streetSurface=`
float flagGrain(vec2 v){
  vec3 q=fract(vec3(v.xyx)*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float hash21(vec2 v){return flagGrain(v);}
${nightGlass}
float seam(float x,float w){
  float d=abs(fract(x+.5)-.5);
  float soft=max(.0005,fwidth(x)*.6);
  return (1.-smoothstep(w-soft,w+soft,d))*min(1.,1.5*w/soft);
}
vec3 streetColour(sampler2D frontage, vec3 view, vec3 p, vec3 surface, vec2 st, float e, float roof){
  float kind=surface.x;
  vec3 ray=normalize(view);
  vec3 sky=thFirmament(ray);
  if(kind<.5)return sky;
  float gold=4.*e*(1.-e);
  vec3 light=mix(vec3(1.10,1.03,.95),vec3(.091,.115,.19),e);
  light+=gold*vec3(.31,.072,.003);
  vec3 lamp=vec3(1.,.57,.235);
  vec3 col;
  if(kind<2.5){
    // High-res orthographic elevations. UV is fixed to each physical
    // wall, so neither the lane nor the opposite shops follow the eye.
    // The alpha channel records which openings actually transmit light.
    // In particular all the blind upper bays on the corner stay solid.
    vec4 painted=texture2D(frontage,st);
    vec3 tex=painted.rgb;
    float glazing=smoothstep(.515,.605,painted.a);
    float lit=smoothstep(.68,.88,painted.a);
    float fascia=smoothstep(.91,.96,painted.a);
    float h=p.y+3.79;
    float depth=max(0.,-24.88-p.z);
    float along=kind<1.5?p.x:depth;
    float sun=smoothstep(2.,8.,h+.32*p.x-.08*depth);
    float direct=mix(.78,1.43,sun);
    if(kind>1.5)direct*=p.x<0.?1.05:.73;
    float foot=.48+.52*smoothstep(.0,.74,h);
    float grain=thNoise(st*vec2(508.,412.))-.5;
    float lintel=exp(-max(0.,4.-h)*3.9)*step(h,4.);
    float overhang=exp(-max(0.,20.1-h)*1.63)*step(h,20.1)*step(16.,depth)*step(p.x,0.);
    col=tex*light*direct*surface.y*foot*(1.+.087*grain-.21*lintel-.39*overhang);
    // Cool reflected sky above the opposite roof, warm jambs in shadow.
    float skyLine=smoothstep(.065,.32,ray.y+.055*sin(.49*along));
    vec3 shine=mix(vec3(.028,.05,.082),vec3(.14,.205,.29),skyLine);
    col+=glazing*shine*(1.-.89*e)*(.62+.38*sun);
    float transmission=.058+1.68*dot(tex,vec3(.41,.49,.10));
    col+=lamp*e*lit*(1.-fascia)*transmission;
    col+=e*fascia*(tex*1.47+vec3(.002,.021,.012));
    col+=e*lamp*(.012+.04*exp(-.29*depth))*exp(-.82*abs(h-2.25));
    if(p.x< -5.5&&p.x> -19.4&&depth<15.6){
      float distanceToSign=kind<1.5?p.x+8.26:depth-13.09;
      float glow=exp(-.31*distanceToSign*distanceToSign-4.7*(h-3.58)*(h-3.58));
      col+=e*glow*tex*vec3(.91,.71,.51);
    }
  }else if(kind<4.5){
    // Large stone flags on Glassford, smaller warm setts on Garth.
    float side=abs(p.x);
    float garth=step(-p.z,67.1)*step(21.67,-p.z)*step(side,5.21);
    float carriage=garth*(1.-smoothstep(2.21,2.33,side));
    vec2 tiles=mix(p.xz*vec2(.93,1.52),p.xz*vec2(1.82,3.36),garth);
    tiles.x+=.5*mod(floor(tiles.y),2.);
    float joint=max(seam(tiles.x,.012),seam(tiles.y,.019));
    float shade=flagGrain(floor(tiles));
    vec3 limestone=mix(vec3(.277,.246,.215),vec3(.49,.443,.388),shade);
    vec3 slate=mix(vec3(.225,.222,.204),vec3(.39,.365,.318),shade);
    col=mix(limestone,slate,carriage)*(1.-.29*joint);
    float paint=seam((side-2.16)*4.,.065)*smoothstep(1.95,2.03,side)*(1.-smoothstep(2.19,2.25,side));
    col=mix(col,vec3(.67,.437,.115),paint*.72*garth);
    // Tie each post to the stone and give the building returns a cool
    // shadow. The staggered joints stay straight up to the wall.
    vec2 post=vec2(p.x-sign(p.x)*2.51,mod(p.z+25.58+1.295,2.59)-1.295);
    float posts=step(24.8,-p.z)*step(-p.z,65.1);
    vec2 shadow=vec2(-.66,.31);
    float shaft=length(post-shadow*clamp(dot(shadow,post)/dot(shadow,shadow),0.,1.));
    col*=1.-posts*(.57*exp(-length(post)*6.)+.31*exp(-shaft*15.)*(1.-e));
    float wallX=p.x>0.?5.21:mix(5.69,5.26,step(41.55,-p.z));
    float edge=min(abs(p.z+24.88)+max(0.,wallX-side),abs(side-wallX)+max(0.,24.88+p.z));
    float shadowLine=smoothstep(-.46,.49,p.x-.17*(p.z+25.)-1.85);
    float dappling=thNoise(p.xz*1.36);
    float direct=garth*shadowLine*(1.-smoothstep(26.,45.,-p.z))*(1.-e);
    col*=light*(.33+.58*smoothstep(.0,2.46,edge))*(.87+.23*dappling);
    col*=1.+garth*.34;
    col*=mix(vec3(.9,.96,1.02),vec3(1.72,1.51,1.23),direct);
    float glint=exp(-.69*pow(abs(mod(p.z+.5,3.2)-1.6),2.));
    col+=lamp*e*(.049+.124*glint)*exp(-.56*edge);
    col+=lamp*e*.22*exp(-abs(p.z+24.88))*smoothstep(5.2,8.,p.x);
  }else if(kind<5.5){
    vec2 asphalt=p.xz;
    float lane=abs(p.z+16.);
    float aggregate=flagGrain(floor(asphalt*66.));
    col=vec3(.076,.082,.085)*(.91+.18*aggregate+.11*cos(lane*3.24));
    float stripes=seam((lane-5.4)*.5,.016)*step(5.,lane);
    float dash=seam(p.x/5.,.146)*(1.-smoothstep(.036,.066,lane));
    col=mix(col,vec3(.38,.254,.084),stripes);
    col=mix(col,vec3(.46,.425,.35),dash);
    col*=light*(.97-.32*smoothstep(5.47,5.67,lane));
    // A long, broken skylight between the tenements. The returns throw
    // cooler shadows across the road. The side lane admits a shaft of sun.
    float across=p.x+.29*(p.z+16.);
    float gap=1.-smoothstep(3.75,6.1,abs(across));
    float roofline=-15.6+.21*p.x+.9*abs(fract(p.x*.113)-.5);
    float sunlit=1.-smoothstep(roofline-.46,roofline+.46,p.z);
    float bounce=exp(-.18*lane*lane)*(.88+.12*aggregate);
    col+=mix(vec3(.052,.143,.224)*bounce,vec3(.39,.334,.245),
      .80*sunlit+.20*gap)*(1.-e);
    // Small uneven elongated pools beneath the opposing shopfronts.
    float glint=mod(p.x+1.17+.11*aggregate,2.57)-1.285;
    col+=lamp*e*(.018+.097*exp(-4.8*glint*glint))*exp(-.32*(5.67-lane));
  }else if(kind>7.5){
    // Unfenestrated north return. Courses and standing seams follow the
    // building in metres on both the ray-traced and rasterised elevations.
    vec2 wall=vec2(-p.z-25.66,p.y+3.79);
    if(wall.y>22.87){
      vec2 sheet=vec2(wall.x/.61,(wall.y-22.87)/.52);
      float fold=seam(sheet.x,.018),joint=seam(sheet.y,.014);
      float panel=flagGrain(vec2(floor(sheet.x),1.));
      col=vec3(.306,.362,.412)*(.9+.14*panel-.27*fold-.1*joint);
      col*=.64+.36*smoothstep(0.,.47,wall.y-22.87);
    }else{
      vec2 blocks=vec2(wall.x/1.04,wall.y/.49);
      blocks.x+=.5*mod(floor(blocks.y),2.);
      float reveal=max(seam(blocks.x,.009),seam(blocks.y,.017));
      float change=.09*(flagGrain(floor(blocks))-.5)+.06*(thNoise(wall*1.1)-.5);
      col=vec3(.59,.527,.443)*(1.+change-.17*reveal);
      col*=1.-.29*exp(-max(0.,22.87-wall.y)*3.);
      float against=${bacchusRoof.eaves}+(${bacchusRoof.crest}-${bacchusRoof.eaves})*
        max(0.,1.-abs(p.z-(${bacchusRoof.ridgeZ}))/(${bacchusRoof.front}-(${bacchusRoof.ridgeZ})));
      col*=.61+.39*smoothstep(0.,2.4,wall.y-against);
    }
    col*=light*(.83+.13*smoothstep(4.,21.,wall.y));
  }else if(kind>6.5){
    bool northRoof=p.x<0.;
    vec2 slate=northRoof?vec2(p.x*3.92,(p.y+3.79-${bacchusRoof.eaves})*9.28):vec2(p.x*3.7,p.y*4.8);
    slate.x+=.5*mod(floor(slate.y),2.);
    if(northRoof){
      float lip=seam(slate.y-.117,.044);
      float coursing=.68*seam(slate.y,.048)+.37*seam(slate.x,.025);
      float variation=flagGrain(floor(slate))-.5;
      float detail=1.-smoothstep(.6,1.7,fwidth(slate.y));
      col=light*vec3(.139,.179,.236)*(1.+detail*(.44*variation+.19*lip-coursing));
      col*=.66+.34*smoothstep(.0,2.6,p.x-(${bacchusRoof.left}));
    }else{
      col=vec3(.088,.106,.129)*light*(.84+.31*flagGrain(floor(slate))-.26*seam(slate.y,.04));
    }
  }else{
    col=vec3(1.,.884,.73)*surface.y*light;
    col+=lamp*surface.z*(.011+e);
  }
  // Broad reflected shopfronts break up the cooler skylight on the road.
  // Use the same elevation and a wider vertical footprint for rough stone.
  if(kind>3.5&&kind<5.5){
    vec3 incident=normalize(view);
    vec3 reflected=vec3(incident.x,abs(incident.y),incident.z);
    float distanceToShops=max(.0,p.z+24.88)/max(.04,-reflected.z);
    vec2 shops=p.xy+distanceToShops*reflected.xy;
    float ripple=.054*sin(63.*p.z+7.4*p.x)+.032*sin(39.*p.x-51.*p.z);
    shops+=vec2(ripple,.096*sin(11.51*p.z)+ripple*1.75);
    vec2 face=vec2(clamp(shops.x+40.,.2,79.8)/80.,(45.+clamp(shops.y+3.79,.05,14.))/66.);
    vec2 footprint=vec2(.0012,.006)*(1.+distanceToShops*.044);
    vec3 shop=textureGrad(frontage,face,vec2(footprint.x,0.),vec2(0.,footprint.y)).rgb;
    float gloss=(kind>4.5?.23:.058)*smoothstep(.0,.39,-reflected.z);
    gloss*=smoothstep(-25.,-22.,p.z);
    gloss*=1.-smoothstep(.58,.97,abs(incident.y));
    vec3 returnLight=max(vec3(.01),shop*vec3(1.24,1.15,1.)-.061);
    returnLight+=vec3(.065,.121,.184)*smoothstep(-3.6,.0,shops.y);
    col=mix(col,returnLight*light,gloss*(1.-.75*e));
  }
  // Daylight along the street catches upper stone and the leading edges.
  float roll=smoothstep(-1.72,1.22,p.y+(.11*p.x-.21*p.z)-4.1);
  vec3 shade=mix(vec3(.73,.8,.91),vec3(1.34,1.19,1.03),roll);
  col*=mix(shade,vec3(1.),e);
  col*=vec3(.97,1.03,1.09)*(1.-.17*climate.x-.16*climate.y);
  col*=mix(vec3(1.),vec3(1.17,.75,.49),amber);

  // Both render paths measure the air column to the same point. Clear
  // air barely veils the far end of this lane. Only weather adds mist.
  float metres=isOrthographic?length(view):length(p-cameraPosition);
  float extinction=.00045+.0026*climate.y+.011*climate.w;
  float mist=1.-exp(-extinction*metres);
  col=mix(col,min(sky,vec3(1.35)),mist);
  col=mix(col,sky,roof);
  return col+vec3(.049,.091,.148)*dealLook*evening;
}`
const fragmentShader=`
uniform sampler2D frontage;
uniform float evening, sunLevel, amber, moon, windTime, dealLook;
uniform vec3 solarDir, sourceDir;
uniform vec4 climate;
const float zone=1.;
varying vec3 p, surface;
varying vec2 st;
${streetSurface}
void main(){
  vec3 view=p-cameraPosition;
  vec3 col=streetColour(frontage,view,p,surface,st,evening,0.);
  vec3 ray=normalize(view);
  // Anchor rain and snow to the sash while indoors, even with the pane raised.
  float toSash=clamp((cameraPosition.z+5.789)/max(.001,-ray.z),0.,length(view));
  vec3 start=cameraPosition+ray*toSash;
  gl_FragColor=vec4(thPrecip(col,start,ray,vec2(0.,1.)),1.);
}`

export function balconyStreet(T,texture,lighting){
  const root=new T.Group()
  root.name='Glassford Street · view from the balcony'
  root.layers.set(4)
  const xyz=[],uv=[],finish=[],index=[]
  const street=-3.79
  const {left:party,right:north,front,eaves,ridgeZ,crest,back}=bacchusRoof

  function quad(a,b,c,d,type,shade=1,lamp=0,rect=[0,0,1,1]){
    const i=xyz.length/3
    const [l,lo,r,hi]=rect
    xyz.push(...a,...b,...c,...d)
    uv.push(l,lo,r,lo,r,hi,l,hi)
    for(let n=0;n<4;n++)finish.push(type,shade,lamp)
    index.push(i,i+1,i+2,i,i+2,i+3)
  }
  function wall(x,u,b,t,z,type,shade,lamp,rect){
    quad([x,b,z],[u,b,z],[u,t,z],[x,t,z],type,shade,lamp,rect)
  }
  function floor(x,u,z,v,y,type,shade){
    quad([x,y,z],[u,y,z],[u,y,v],[x,y,v],type,shade)
  }
  function box(x,y,z,w,h,d,shade,lit=0){
    const l=x-w/2,r=x+w/2,b=y-h/2,t=y+h/2,f=z+d/2,k=z-d/2
    wall(l,r,b,t,f,6,shade,lit)
    wall(l,r,b,t,k,6,shade*.82,lit)
    for(const side of [l,r])quad([side,b,k],[side,b,f],[side,t,f],[side,t,k],6,shade*.72,lit)
    floor(l,r,k,f,t,6,shade*1.23)
    floor(l,r,k,f,b,6,shade*.49)
  }
  // In survey metres from the hall floor. Host planes from Studio's
  // district/near.json (Scottish Government and Fugro LiDAR, OGL v3.0).
  // Opening schedules from the Hall's 039/040/145 captures, July 2026.
  const south=5.21,end=-82.62,turn=-40.54,office=-41.55
  const Y=h=>street+h
  // Three 80 x 22 m bands. Each has one metre of bottom bleed.
  const strip=(row,x,u,b,t)=>[x/80,(45-22*row+b)/66,u/80,(45-22*row+t)/66]
  const frontWall=(x,u,b,t,z=front,shade=1,row=0,offset=40)=>
    wall(x,u,Y(b),Y(t),z,1,shade,0,strip(row,offset+x,offset+u,b,t))
  function flank(x,z,v,b,t,shade=1,lo=b,hi=t){
    const left=x<0
    const U=d=>left?1+front-d:44+d-front
    quad([x,Y(b),z],[x,Y(b),v],[x,Y(t),v],[x,Y(t),z],2,shade,0,
      strip(left?1:2,U(z),U(v),lo,hi))
  }
  function course(l,r,h,z,depth=.17,weight=.43){
    box((l+r)/2,Y(h),z+.4*depth,r-l,.142,depth,weight)
    box((l+r)/2,Y(h-.114),z+.23*depth,r-l,.083,depth*.67,weight*.6)
  }
  function returnBand(x,z,v,h,d=.17,w=.42){
    box(x-Math.sign(x)*d*.45,Y(h),(z+v)/2,d,.13,Math.abs(z-v),w)
  }
  function stack(x,z,h,w){
    box(x,Y(h),z,w,1.08,.71,.54)
    box(x,Y(h+.54),z,w+.18,.112,.89,.48)
    for(const t of [-.36,-.12,.12,.36])box(x+t*w,Y(h+.72),z,.19,.33,.19,.19)
  }
  // Both pitches continue over the shopfronts until the taller block,
  // with closed masonry at each end.
  frontWall(party,north,0,eaves)
  flank(north,front,turn,0,eaves,.94)
  for(const h of [4.045,eaves-.09]){
    course(party,north,h,front,.18,.56)
    returnBand(north,front,turn,h,.18,.57)
  }
  // Raised lip and cast iron brackets in front of the cornice.
  const run=north-party,centre=(party+north)*.5
  box(centre,Y(eaves+.018),front+.09,run,.112,.185,.049)
  box(centre,Y(eaves+.074),front+.179,run,.022,.027,.205)
  for(let x=north-.24;x>party;x-=1.68)box(x,Y(eaves-.014),front+.177,.056,.159,.038,.062)
  for(const [z,v,h,k] of [[front,ridgeZ,eaves,crest],[ridgeZ,back,crest,eaves]]){
    quad([party,Y(h),z],[north,Y(h),z],[north,Y(k),v],[party,Y(k),v],7,.74)
    // Each rake uses a triangle with UVs in wall metres, preserving the courses.
    for(const x of [north,party]){
      const i=xyz.length/3
      for(const [depth,height] of [[z,eaves],[v,eaves],[ridgeZ,crest]]){
        xyz.push(x,Y(height),depth)
        uv.push((1+front-depth)/80,(23+height)/66)
        finish.push(2,.96,0)
      }
      index.push(i,i+1,i+2)
    }
  }
  frontWall(party,north,0,eaves,turn,.7)
  floor(party,north,turn,back,Y(eaves),7,.74)
  quad([party,street,front],[party,street,turn],[party,Y(eaves),turn],[party,Y(eaves),front],6,.36)
  box(centre,Y(crest-.021),ridgeZ,run,.116,.235,.125)
  box(-6.94,Y(crest+.152),ridgeZ,1.07,.85,.77,.63)
  box(-6.94,Y(crest+.58),ridgeZ,1.19,.117,.88,.54)
  // Projecting light brackets on the two faces of the white corner.
  for(const [x,z,h,side] of [[-8.21,front,9.97,false],[north,-33.9,8.92,true]]){
    box(x,Y(h-.13),z,.15,.48,.16,.18)
    box(x+(side?.36:0),Y(h),z+(side?0:.36),side?.81:.068,.08,side?.068:.81,.105)
    box(x+(side?.79:0),Y(h+.051),z+(side?0:.79),side?.48:.29,.113,side?.29:.48,.15)
    box(x+(side?.79:0),Y(h-.01),z+(side?0:.79),side?.42:.24,.02,side?.24:.42,.69,.93)
  }
  // East tenement with a street-facing gable, chimney and slate neighbours.
  frontWall(south,40,0,14.05)
  const mid=10.83
  quad([south,Y(14.05),front],[16.45,Y(14.05),front],[mid+.84,Y(17.66),front],[mid-.84,Y(17.66),front],
      1,1,0,strip(0,south+40,56.45,14.05,17.66))
  stack(mid,front-.28,17.97,1.81)
  for(const x of [south,16.45]){
    const ridge=mid+Math.sign(x-mid)*.84
    quad([x,Y(14.05),front],[ridge,Y(17.66),front],[ridge,Y(17.66),-51.72],[x,Y(14.05),-51.72],7,.93)
  }
  quad([16.45,Y(14.05),front],[40,Y(14.05),front],[40,Y(17.35),front-3.7],[16.45,Y(17.35),front-3.7],7,.88)
  for(let x=19.35;x<40;x+=7.68)stack(x,front-3.7,17.5,1.37)
  for(const h of [4.05,11.15,14.01])course(south,40,h,front,.16,h===4.05?.115:.5)
  for(const x of [7.44,9.88,12.25,14.73,17.34,19.7,22.2,24.65,27.16,29.63,31.95,34.6,37.08,39.31]){
    for(const h of x<16.45?[4.3,7.85,11.45]:x>19&&x<23?[4.5,8.2,11.5]:[4.23,7.88,11.51]){
      box(x,Y(h-.04),front+.048,1.126,.066,.135,.61)
    }
  }
  for(const x of [-31.35,-28.45,-25.55,-22.65,-19.75,-16.9,-14.1,-11.4,-8.6])for(const h of [5,8.8])
    box(x,Y(h-.029),front+.04,1.075,.055,.112,.76)
  // Setbacks visible over the slate from the side sashes. The returns
  // meet the surveyed steps, rather than ending on a floating front.
  const sideWall=(x,z,v,h,k,shade)=>quad([x,Y(h),z],[x,Y(h),v],[x,Y(k),v],[x,Y(k),z],6,shade)
  wall(-50,party,street,Y(14.03),-25.66,1,.87,0,strip(0,58.26,74.05,0,14.02))
  wall(-50,party,Y(14.03),Y(22.87),-25.66,1,.87,0,strip(0,58.26,74.05,7.26,14.02))
  wall(-50,party,Y(22.87),Y(26.50),-26.78,1,.86,0,strip(2,46.55,61.15,15.67,20.75))
  for(const [z,lo,hi] of [[-25.66,0,22.87],[-26.78,22.87,26.5]]){
    quad([party,Y(lo),z],[party,Y(lo),-44.52],[party,Y(hi),-44.52],[party,Y(hi),z],8)
    returnBand(party,z,-44.52,hi-.065,.18,lo===0?.43:.18)
  }
  floor(-50,party,-26.78,-25.66,Y(22.87),6,.36)
  course(-50,party,14.03,-25.66,.17,.39)
  course(-50,party,22.79,-25.66,.21,.48)
  course(-50,party,26.46,-26.78,.16,.33)
  // Recessed wing at the rear of the court seen in station 032.
  wall(-35.22,-19.21,street,Y(24.1),-53.40,1,.87,0,strip(2,46.4,62.41,0,15.5))
  wall(-35.22,-19.21,Y(24.1),Y(28.48),-53.40,1,.90,0,strip(2,53.67,70.07,15.67,20.75))
  course(-35.22,-19.21,24.08,-53.40,.19,.44)
  course(-35.22,-19.21,28.44,-53.40,.17,.28)
  sideWall(-19.21,-40.68,-53.4,0,21.46,.42)
  sideWall(-19.21,-41.72,-53.4,21.46,28.48,.25)
  floor(-19.21,-11.53,-41.72,-40.68,Y(21.46),6,.44)
  // A deep office return and a second, inset storey of zinc and glass.
  // District roof levels are relative to the hall floor, not the kerb.
  // Register the two roof steps separately from the office openings.
  wall(-12.35,-5.26,street,20.43,office,1,.91,0,strip(2,56.86,63.95,0,15.5))
  wall(-19.21,-11.53,street,17.67,-40.68,1,.86,0,strip(2,46.9,54.58,0,15.5))
  wall(-19.21,-7.89,17.66,24.69,-41.72,1,.97,0,strip(2,47.12,58.44,15.67,20.75))
  quad([-7.89,20.41,office],[-7.89,20.41,-64.51],[-7.89,24.69,-64.51],[-7.89,24.69,office],
    2,.87,0,strip(2,46.91,69.87,17.66,20.75))
  flank(-5.26,office,-67.1,0,4.6,.91)
  flank(-5.26,office,-67.1,4.6,20.85,.91,4.6,17.73)
  flank(-5.26,office,-67.1,20.85,24.22,.88,17.94,20.76)
  course(-12.35,-5.26,24.15,office,.24,.47)
  course(-19.21,-11.53,21.39,-40.68,.2,.46)
  course(-19.21,-7.89,28.39,-41.72,.19,.27)
  for(let i=0;i<=8;i++){
    const z=front-(17.94+(i-.5)*2.965)
    // Striated limestone piers stand proud of the multi-pane sash bands.
    box(-5.15,Y(12.36),z,.29,15.41,.48,.42)
    box(-4.993,Y(12.36),z,.063,15.44,.27,.68)
    for(const h of [4.73,19.91])box(-5.10,Y(h),z,.44,.19,.65,.58)
  }
  for(const [h,d] of [[4.38,.32],[4.61,.24],[19.11,.24],[20.08,.56],[20.32,.86],[20.62,1.04],[24.18,.19]])
    returnBand(-5.26,office,-67.1,h,d,.52)
  flank(south,front,-51.72,0,14.05,.94)
  flank(south,-51.72,-66.24,0,14.64,.87)
  for(const h of [4.04,7.46,11.05,14.02])returnBand(south,front,-66.24,h,.15,h===4.04?.13:.47)
  // The closing building is on the far side of Hutcheson Street. Its
  // seven pairs of tall windows share a double-height colonnade.
  frontWall(-16.98,16.98,0,18.05,end,1,1,63)
  frontWall(-16.98,16.98,17.99,20.29,end-1.25,1,1,63)
  for(const h of [4.37,4.85,14.05,14.57,16.33,17.9])course(-16.98,16.98,h,end,.61,.46)
  for(const x of [-15.93,-13.44,-10.98,-8.58,-6.5,-4.25,-1.7,.9,3.4,5.85,8.35,10.81,13.29,15.76]){
    for(let i=0;i<12;i++){
      const a=i*Math.PI/6,b=a+Math.PI/6
      const at=(h,t,r)=>[x+r*Math.cos(t),Y(h),end+.26+r*Math.sin(t)]
      quad(at(4.92,a,.36),at(4.92,b,.36),at(13.56,b,.305),at(13.56,a,.305),6,.31+.25*Math.cos(a-1.1))
    }
    for(const [h,w,th] of [[5,.9,.37],[5.26,.79,.13],[13.45,.81,.23],[13.73,.99,.31],[13.98,1.16,.19]])
      box(x,Y(h),end+.3,w,th,.79,.45)
  }
  for(const side of [-1,1]){
    const x=side<0?-50:40,u=side*69
    wall(x,u,street,Y(14),front,1,.86,0,strip(0,59,79.94,0,14))
    if(side<0){
      sideWall(x,front,-25.66,0,14,.34)
      sideWall(x,-25.66,-44.52,14,22.87,.34)
      sideWall(x,-26.78,-44.52,22.87,26.5,.22)
    }
    wall(side*10.81,u,street,Y(16),-5.22,1,.69,0,strip(0,56.7,79.94,0,14))
    course(Math.min(x,u),Math.max(x,u),14,front)
  }
  // Garth is paved through the junction. Slender bollards define the
  // pedestrian strips. Both one-way signs face the hall.
  floor(-17,17,end,front,street,4)
  for(const side of [-1,1]){
    for(let i=0;i<16;i++){
      const x=side*2.51,z=-25.58-i*2.59
      box(x,Y(.451),z,.076,.902,.076,.154)
      box(x,Y(.876),z,.084,.071,.084,.65)
      box(x,Y(.687),z,.083,.034,.083,.478)
      box(x,Y(.047),z,.131,.094,.131,.09)
    }
    const x=side*2.71
    box(x,Y(1.45),-26.58,.065,2.9,.065,.123)
    wall(x-.299,x+.299,Y(2.12),Y(2.78),-26.525,1,1.12,0,strip(2,76.99,77.86,1.99,2.94))
  }
  floor(-69,69,front,-21.67,street,4)
  floor(-69,69,-21.67,-10.33,street-.132,5)
  floor(-69,69,-10.33,-4.96,street,4)
  for(const z of [-21.67,-10.33])box(0,street-.068,z,138,.14,.19,.32)
  for(const z of [-95,32])wall(-72,72,-20,49,z,0)
  for(const x of [-72,72])quad([x,-20,-95],[x,-20,32],[x,49,32],[x,49,-95],0)
  for(const y of [-20,49])floor(-72,72,-95,32,y,0)
  const geometry=new T.BufferGeometry()
  for(const [name,data,size] of [['position',xyz,3],['uv',uv,2],['finish',finish,3]]){
    geometry.setAttribute(name,new T.Float32BufferAttribute(data,size))
  }
  geometry.setIndex(index)
  const material=new T.ShaderMaterial({uniforms:{frontage:{value:texture},...lighting},
    vertexShader,fragmentShader,side:T.DoubleSide,toneMapped:false})
  const streetscape=new T.Mesh(geometry,material)
  streetscape.name='Glassford Street · elevations and sky'
  streetscape.layers.set(4)
  streetscape.renderOrder=15
  streetscape.raycast=()=>{}
  root.add(streetscape)
  return root
}
