// Mineral finishes in survey metres. Retain the measured faces and the
// original vertex addresses used by the City visibility bake. The party
// elevations are interpretations of the Glassford Street ashlar, exposed
// only by the exhibition section. Never paint the room or its cut edges.
const ashlar=`
 {
   bool south=airPoint.x>0.;
   bool party=abs(airPoint.x-(south?15.475:-15.605))<.002;
   bool gallery=abs(airPoint.x-(south?11.725:-11.705))<.002 &&
     airPoint.y>7.108 && airPoint.y<10.487 && airPoint.z> -5.29 && airPoint.z<6.34;
   bool gable=abs(outsideN.z)>.96 && abs(airPoint.z-6.368)<.002 && airPoint.y>7.;
   bool returnWall=abs(outsideN.z)>.96 && abs(airPoint.z-19.263)<.002 && airPoint.x>.4;
   vec2 sideUV=vec2(gable||returnWall ? airPoint.x : airPoint.z,airPoint.y);
   vec2 pixel=max(fwidth(sideUV),vec2(.001));
   if(classId==1. && ((abs(outsideN.x)>.95 && (party||gallery))||gable||returnWall)){
     // Jitter the position of each vertical joint, not just the row
     // pitch. Both neighbours share the same worn edge. Retain the
     // 382 mm bed and its datum from the front elevation.
     float detail=1.-smoothstep(.07,.31,max(pixel.x,pixel.y));
     float wear=detail*(.006*(grit-.5)+.009*(chips.r-.5));
     float course=(sideUV.y-.83+wear)/.382;
     float row=floor(course);
     float cut=airHash(vec2(row,south?15.:31.));
     float span=.741+.369*cut;
     float u=(sideUV.x+5.92+wear)/span+.5*mod(row,2.)+.58*cut;
     float joint=floor(u+.5);
     float shift=.49*(airHash(vec2(joint,row))-.5);
     float gap=u-joint-shift;
     vec2 stone=vec2(joint-step(gap,0.),row);
     float shade=airHash(stone+vec2(8.1,11.7))-.5;
     float ochre=airHash(stone-vec2(16.,7.))-.5;
     vec2 edge=abs(vec2(gap*span,(fract(course+.5)-.5)*.382));

     // Integrate the small lime beds over their own projected widths.
     // Glancing views lose the uprights before the horizontals.
     vec2 w=.5*pixel;
     vec2 joints=clamp((w+.005-edge)/pixel,vec2(0.),min(vec2(1.),.010/pixel));
     vec2 rolls=clamp((w+.018-edge)/pixel,vec2(0.),min(vec2(1.),.036/pixel));
     float mortar=max(joints.x,joints.y);
     float bevel=max(rolls.x,rolls.y);
     float sand=.29*(bloom.r-.5)+.18*(bloom.g-.5)+.25*(grit-.5)-.17*pores;
     float chalk=smoothstep(.54,.83,.37*chips.r+.42*bloom.g+.21*vein.r);
     vec3 iron=vec3(.071,.021,-.052)*ochre;
     vec3 quarry=vec3(.393,.328,.257)*(1.+sand+detail*(.124*shade+iron));
     quarry+=vec3(.033,.041,.055)*chalk;

     // Dark sheltered band directly below the lead edge and much
     // longer wash marks down from it. Vary their extent, not just
     // their strength. Match the chimney break, stepped north wall
     // and set-back gallery to the shell, including the school skew.
     float high=south?11.09:10.655+2.11*smoothstep(11.87,15.07,sideUV.x);
     float cap=gallery?10.484:mix(7.205,high,step(south?6.458:8.268,sideUV.x));
     if(gable||returnWall)cap=sideUV.x>6.335?13.58-.616*abs(sideUV.x-10.69):10.855;
     float drop=max(.0,cap-sideUV.y);
     float trail=.49*vein.r+.23*vein.g+.14*bloom.g+.14*chips.r;
     float stain=smoothstep(.44,.77,trail);
     float head=exp(-drop*7.2);
     float wash=exp(-drop*mix(2.38,.41,stain))*(.16+.84*stain);
     float baseDist=sideUV.y-(gallery?7.111:-3.79);
     float foot=1.-smoothstep(.0,1.48,baseDist+.60*(trail-.5)+.32*(mottle-.5));
     float corner=min(sideUV.x+(gallery?5.284:5.94),(gallery?6.337:19.263)-sideUV.x);
     float returnAO=gable||returnWall?0.:1.-smoothstep(0.,.58,corner);
     float chimney=south&&party?1.-smoothstep(1.88,2.23,abs(sideUV.x-13.463)):0.;
     float pipeZ=south?5.97:5.747;
     float strip=party?abs(sideUV.x-pipeZ):8.;
     float shadePipe=(exp(-10.5*strip)*.47+exp(-2.*strip)*.21*trail)*step(0.,7.1-airPoint.y);
     float soot=shadePipe+wash*.34+head*.36+.125*streak+.14*patina+.09*returnAO+.17*chimney*exp(-drop*.53);
     vec3 deposit=vec3(.08,.076,.069);
     dry=mix(quarry,deposit,clamp(soot,0.,.81));
     dry*=1.-vec3(.47,.44,.39)*foot;
     // Oxide blush runs through groups of stones beneath the eaves.
     float band=smoothstep(.31,.8,.57*bloom.r+.22*bloom.g+.21*vein.b);
     dry*=mix(vec3(.87,.87,.903),vec3(1.10,1.035,.969),band);
     dry*=1.-detail*(.40*mortar+.07*bevel);
     cutRelief=detail*(.0019*(chips.g-.5)+.0023*shade-.002*pores-.003*bevel-.006*mortar);
     roughDry=clamp(.75+.19*(grit-.5)+.085*mortar-.06*stain,.59,.95);
   }
 }
`

// Preserve the existing slate courses, hipped valleys, lead rolls and
// dormer kerbs. The measured roof already carries the lap geometry.
const roof=`
 {
   float surveyWidth=max(length(dFdx(airPoint)),length(dFdy(airPoint)));
   float detail=1.-smoothstep(.044,.18,surveyWidth);
   if(slate>.5){
     // Blue-grey cleavage mixed with warmer, oxidised surfaces. Local
     // pale deposits on the slate and a softer contact below flashings.
     float iron=smoothstep(.51,.81,.52*fleck.r+.31*bloom.g+.17*chips.r);
     float cold=smoothstep(.29,.74,.76*bloom.r+.24*fleck.g);
     float age=smoothstep(.51,.83,.54*bloom.b+.31*fleck.g+.15*grit);
     vec3 shaleBlue=mix(vec3(.028,.039,.058),vec3(.108,.135,.158),cold);
     dry=mix(shaleBlue,vec3(.115,.103,.097),.64*iron);
     dry*=max(.43,1.+1.21*shale-.19*pores-.48*(1.-up));
     dry+=vec3(.061,.062,.046)*age;
     roughDry=clamp(.44+.21*(fleck.g-.5)+.17*age+.13*shale,.28,.69);
     cutRelief=detail*(.0028*(fleck.r-.5)+.0018*age-.0019*pores);
   }
   if(stackStone>.5){
     // Courses and stepped heads are in the mesh already. Soot gathers
     // on the upper shaft, the exposed lime face sees rain wash.
     float soot=smoothstep(11.5,14.,airPoint.y+.87*(vein.r-.5));
     float wash=smoothstep(.42,.78,.41*bloom.g+.35*vein.g+.24*chips.r);
     dry*=1.+.33*(bloom.r-.5)+.14*(chips.b-.5)-.34*wash*vertical-.30*soot;
     cutRelief=.0037*(chips.r-.5)-.0022*pores;
   }
   if(copper>.5){
     // Oxide grows across individual sheets. The darker folded seams
     // and sheltered waist of the lantern expose the brown underlayer.
     float panel=1.-smoothstep(.16,.59,azPx);
     float exposure=clamp(oxide+.32*flow+.26*(bloom.g-.5)+.16*bayTone*panel,0.,1.);
     vec3 mineralGreen=mix(vec3(.018,.077,.076),vec3(.202,.479,.362),exposure);
     float darkSeam=seamGreen+.48*(1.-smoothstep(.07,.24+azPx*.42,rib))*panel;
     float worn=smoothstep(.71,.91,.66*runnel.g+.34*chips.g)*detail;
     dry=mix(mineralGreen,vec3(.418,.664,.536),salt*.66);
     dry=mix(dry,vec3(.085,.051,.034),worn*.47);
     dry*=1.-.31*darkSeam-.33*exp(-5.*abs(airPoint.y-15.31));
     roughDry=clamp(.41+.23*exposure+.19*flow-.12*worn,.29,.76);
     cutRelief=detail*(.0027*(runnel.g-.5)+.0026*salt-.0014*worn);
   }
   if(lead>.5){
     // Sheet metal dulls irregularly. Use the surveyed bottom edge of
     // the cornice and both lap rings to locate sheltered runoff.
     float contact=exp(-4.*max(.0,15.058-airPoint.y))*step(airPoint.y,15.065);
     float lap=min(abs(airPoint.y-14.62),abs(airPoint.y-13.55));
     float skirt=1.-smoothstep(.005,.074+surveyWidth*.35,lap);
     float bay=(airHash(vec2(floor(az*24.),19.))-.5)*(1.-smoothstep(.12,.36,azPx));
     float shelter=drum*(.41*contact+.28*skirt+.087*streak);
     dry*=1.+drum*(.31*bay+.46*flow+.28*(bloom.r-.5))-.15*(1.-up)-shelter;
     roughDry=clamp(.43+.19*flow+.19*(bloom.b-.5)+.11*streak,.29,.68);
     cutRelief=detail*drum*(.0031*flow+.0029*flute-.0018*skirt);
   }
 }
`

// Project the dome into the skylights using the measured centre, radius
// and spring line. A soft cone around the mirrored ray avoids dancing
// silhouettes. This uses the existing sky, with no reflection pass.
const skylight=`
 // The little surviving panes beside the gallery cuts are vertical.
 // Let the adjacent roof and parapet occupy the bottom half of the glass.
 if(abs(airPoint.x)>11.4 && abs(airPoint.x)<11.61 &&
    airPoint.y>8.29 && airPoint.y<9.83 && airPoint.z< -3.14 && airPoint.z> -4.51){
    float pane=airHash(floor(vec2(airPoint.z*2.19,airPoint.y*1.49)));
    float bar=1.-smoothstep(.0,.044,min(abs(airPoint.y-9.352),
                 min(abs(airPoint.z+3.962),abs(airPoint.z+3.506))));
    float skyline=smoothstep(.06,.23,reflectDir.y+(airPoint.y-9.)*.17+.036*pane);
    vec3 glassLight=mix(vec3(.036,.071,.131),clouds,skyline);
    outgoingLight=(.16+fresnel+pane*.118)*glassLight*(.25+.75*airTime.x)
        +inner*vec3(.96,.884,.712)*(.32+.45*pane);
    outgoingLight*=1.-.47*bar;
 }
 if(roofGlass>.0){
   vec2 origin=airPoint.xz+vec2(.053,.447);
   vec2 direction=reflectDir.xz;
   float travel=max(.0,-dot(origin,direction)/max(.001,dot(direction,direction)));
   float miss=length(origin+direction*travel);
   float elevation=airPoint.y+travel*reflectDir.y;
   float fall=max(.0,elevation-15.29)*1.19;
   float cone=.086+.031*travel;
   float cover=1.-smoothstep(3.30-cone,3.30+cone,length(vec2(miss,fall)));
   float blueSky=smoothstep(-.04,.33,reflectDir.y);
   vec3 skyline=mix(vec3(.076,.095,.127),vec3(.056,.183,.149),smoothstep(15.1,15.5,elevation));
   float bright=.08+.92*airTime.x;
   vec3 field=mix(vec3(.126,.149,.17)*bright,clouds,blueSky);
   field=mix(field,skyline*bright,cover);
   float ripple=cloudNoise(airPoint.xz*vec2(.84,1.36));
   float film=clamp(.095+.76*fresnel+.102*ripple,.0,.86);
   vec3 view=glass*.45+inner*.53;
   view+=field*film*vec3(.82,.992,1.07);
   view+=vec3(1.,.83,.59)*sunSpot*.96*(1.-cover)*(1.-airWeather.x);
   outgoingLight=mix(outgoingLight,view,roofGlass);
 }
`

export function partyStone(material,kind='body'){
  const base=material.onBeforeCompile,key=material.customProgramCacheKey()
  material.customProgramCacheKey=()=>key+'-party-2'
  material.onBeforeCompile=function(shader,gl){
    base.call(this,shader,gl)
    shader.fragmentShader=kind==='pane'?
      shader.fragmentShader.replace('// SKYLIGHT',skylight):
      shader.fragmentShader.replace('// FRONT_STONE',ashlar+roof)
  }
}
