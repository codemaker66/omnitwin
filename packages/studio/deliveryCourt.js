import * as T from './vendor/three.module.js'

// Estimate the short rise along Virginia Place on the old levelled pad.
// Rear elevation TH-(10)-020, rear-r2 stair-door detail and block datum.
// Leave the west fire exit just above grade. Feather into the wider terrain.
export function rearRise(x,z){
  if(x<=-28||x>=12||z<=8||z>=36)return 0
  const ease=T.MathUtils.smoothstep
  const rise=.39+.18*ease(x,-12,-2)
  return rise*ease(x,-28,-16)*(1-ease(x,0,12))*ease(z,8,16)*(1-ease(z,24,36))
}

// Terrain, wall feet, cutaways and lamp brackets must sample the same surface.
// Keep the original DSM intact and retire this estimate on resurvey.
export function laneRelief(data){
  const {origin,step,size,y}=data
  if(origin!==-512||step!==4||size!==257)return data
  const elevated=y.slice()
  for(let z=12;z<=32;z+=step)for(let x=-24;x<=8;x+=step){
    const i=((z-origin)/step)*size+(x-origin)/step
    if(y[i]!==-379)return data
    elevated[i]+=Math.round(100*rearRise(x,z))
  }
  return {...data,y:elevated}
}

// A single shallow dressed sill with a worn leading edge. The back tucks
// into the stone reveal below the existing double leaves and fanlight.
export function deliverySill(air){
  const section=new T.Shape()
  section.moveTo(0,0)
  section.lineTo(.48,0)
  section.lineTo(.48,.18)
  section.lineTo(.467,.194)
  section.lineTo(0,.201)
  section.closePath()
  const g=new T.ExtrudeGeometry(section,{depth:1.70,bevelEnabled:false})
  g.rotateY(-Math.PI/2)
  g.translate(-.235,-3.253,19.045)
  const mat=new T.MeshStandardMaterial({color:0x948572,roughness:.87})
  air?.coat(mat,'body')
  const sill=new T.Mesh(g,mat)
  sill.name='Virginia Place · delivery sill'
  sill.castShadow=sill.receiveShadow=true
  return sill
}
// Virginia Place, based on the 2014 and 2017 rear photographs. Restrict
// these finishes to the exposed return of the block, including its reveals.
// The surveyed sashes and grille remain geometry. All lengths are metres.
const courtGlass=`
 if(airPoint.z>19.08 && planeN.z>.53){
   vec2 loc=airPoint.xy;
   float night=airTime.z;
   float day=airTime.x;
   vec3 ref=reflectDir;
   vec2 reflected=loc+ref.xy*8.8/max(.23,ref.z);
   // The narrow strip of brighter sky above the sandstone opposite.
   vec2 grid=reflected*vec2(.385,.28);
   vec2 halfCell=abs(fract(grid)-.5);
   float viewGap=smoothstep(10.,15.6,reflected.y);
   float opening=1.-smoothstep(.193,.24,max(halfCell.x,halfCell.y*.77));
   vec3 lane=mix(vec3(.192,.121,.082)*(1.-.72*opening),vec3(.186,.323,.537),viewGap);
   float cover=1.-smoothstep(-2.96,-2.74,loc.x);
   float white=cover*(1.-smoothstep(1.06,1.19,loc.y));
   float door=1.-smoothstep(.83,.90,abs(loc.x+1.085));
   // Translucent screening across the lower rear sashes. The upper
   // leaded lights reflect a narrower slice of the opposite buildings.
   float topShade=1.-smoothstep(-.51,1.08,loc.y);
   float blind=.88-.19*topShade+.018*sin(loc.x*39.+sin(loc.x*5.));
   float lamp=.012+.268*night+.084*airTime.y;
   vec3 screen=vec3(.44,.62,.73)*(.32+.67*day)*blind;
   vec3 amber=vec3(1.,.587,.237)*lamp*litRooms;
   vec3 sash=vec3(.019,.037,.054)+amber;
   sash=mix(sash,screen+amber*.82,white);
   sash*=1.-door*(1.-smoothstep(.8,1.,loc.y))*.76;
   vec2 bars=abs(fract((loc+vec2(.14,.06))*vec2(4.82,5.73))-.5);
   float lead=smoothstep(.43,.49,max(bars.x,bars.y))*step(2.,loc.y)*step(loc.y,5.9);
   // The four screened panes are on the rear survey, not the front
   // plate. Recover the offset of each mullion and the depth of the
   // opening instead of treating the screen as a luminous rectangle.
   float height=loc.y+2.097;
   float centre=loc.x< -9.91?-11.0545:loc.x< -7.61?-8.768:loc.x< -5.34?-6.4825:-4.1775;
   float bay=loc.x-centre;
   float edgeX=max(.0,1.-abs(bay));
   float edgeY=max(.0,min(height,2.865-height));
   float jamb=(1.-.48*exp(-19.*edgeX))*(1.-.49*exp(-13.*edgeY));
   float shade=1.-.43*exp(-abs(2.865-height)*3.6);
   float bar=1.-.29*exp(-19.*abs(bay))-.20*exp(-21.*abs(height-1.811));
   float folds=.04*sin(29.*bay+1.86*sin(5.*loc.x)+.47*height)+.021*sin(57.*bay);
   float incidence=.68+.26*smoothstep(-2.1,.73,loc.y)+.08*bay;
   vec3 cloth=vec3(.297,.309,.322)*(.09+.75*day)*incidence*(1.+folds);
   cloth+=amber*vec3(.86,.93,1.13)*(.64+.11*sin(.96*loc.x));
   float angle=clamp(.065+.98*fresnel,.07,.92);
   // One opposite row in the narrow lane. Account for the glass
   // thickness via a faint second reflection, including the pane rail.
   float rows=smoothstep(.12,.18,halfCell.y)*(1.-smoothstep(.20,.23,halfCell.y));
   float stile=1.-smoothstep(.01,.024,halfCell.x);
   vec3 returns=mix(lane,vec3(.456,.317,.234),.38*max(stile*opening,rows));
   vec3 west=(.24+.78*angle)*returns*(day+.08);
   west+=vec3(.052,.091,.136)*day*(.3+.7*smoothstep(-.9,.4,ref.y));
   vec3 curtained=(cloth*shade*bar+west)*jamb;
   float whiteField=white*smoothstep(-2.12,-2.09,loc.y)*(1.-smoothstep(.767,.792,loc.y));
   outgoingLight=mix((sash+lane*(angle+.19)*(day+.06)+.45*angle*clouds)*(1.-.37*lead),curtained,whiteField);
 }
`
const courtStone=`
 if(airPoint.z>19.05 && airPoint.x<.422){
   vec2 loc=airPoint.xy;
   float day=airTime.x*(1.-.52*airWeather.x);
   float dusk=airTime.z;
   float wall=smoothstep(.26,.9,planeN.z);
   float jointY=(loc.y+3.12)/.388;
   vec2 bed=vec2((loc.x+.3)*1.22+.48*mod(floor(jointY),2.),jointY);
   vec2 width=abs(fract(bed+.5)-.5)*vec2(.82,.388);
   float radius=min(.23,max(.002,length(fwidth(loc))));
   float mortar=1.-smoothstep(.0004,.006+.46*radius,min(width.x,width.y));
   float wear=airHash(floor(bed))-.5;
   float patina=cloudNoise(vec2(loc.x*3.1,loc.y*.87));
   float grime=exp(-3.8*max(.0,loc.y+3.112-.22*patina));
   float ledge=exp(-4.65*abs(loc.y-1.32))+.59*exp(-5.5*abs(loc.y-6.24));
   float edge=exp(-6.*max(.0,abs(loc.x+1.085)-.79))*(1.-smoothstep(.79,1.07,loc.y));
   float returnShade=1.-.61*edge-.36*ledge-.37*grime;
   vec3 bounce=mix(vec3(.171,.128,.077),vec3(.155,.148,.134),patina)*day;
   bounce+=vec3(.027,.033,.055)*dusk;
   // The pipe, transom and sill occlude daylight on the narrow court.
   float pipe=exp(-13.*abs(loc.x+.439));
   float head=exp(-8.*abs(loc.y-.816))*smoothstep(.72,.80,loc.y);
   float returnAO=clamp(.28*pipe+.24*head+.32*exp(-14.*abs(loc.y+3.216)),0.,.55);
   if(mineral>.5){
     vec3 blockTint=vec3(1.)+vec3(.248,.166,.097)*wear+vec3(.109,.122,.156)*(patina-.5);
     outgoingLight=(outgoingLight*blockTint+bounce*(.18+.82*wall))*max(.23,returnShade);
     float gap=min(width.x,width.y);
     float edgeAA=1.-smoothstep(.013,.061,radius);
     float arris=exp(-137.*abs(gap-.009))*edgeAA;
     float rake=width.x<width.y?sign(.5-fract(bed.x)):sign(.5-fract(bed.y));
     float sediment=sin(42.*loc.y+2.*patina+sin(5.*loc.x)+7.*wear)*.026*edgeAA;
     outgoingLight*=1.-.74*wall*mortar*min(.57,.005/radius);
     outgoingLight*=(1.-returnAO)*(.99+sediment+.15*wall*rake*arris+.066*(grit-.5));
     outgoingLight+=vec3(.045,.026,.014)*wall*day*smoothstep(-3.2,-1.1,loc.y);
   }
   if(ivory>.5)outgoingLight+=vec3(.33,.38,.42)*day*(.25+.75*wall);
   // Deep graphite paint on the delivery pair, with a closely spaced
   // tongue-and-groove face and a thin highlight on each rounded bead.
   if(classId==7. && abs(loc.x+1.085)<.82 && loc.y<.82){
     float v=fract((loc.x+1.086)*11.97);
     float joint=1.-smoothstep(.008,.043+radius*4.,min(v,1.-v));
     float lip=1.-smoothstep(.018,.049+radius*4.,abs(.921-v));
     float detail=(1.-smoothstep(.011,.066,radius))*wall;
     float rim=pow(1.-min(1.,abs(dot(toAir,planeN))),2.);
     vec3 windowLight=vec3(.031,.046,.056)*day+vec3(.016,.020,.040)*dusk;
     outgoingLight+=windowLight*(.44+.48*rim+.37*(1.-wall)+.15*patina+.115*lip*detail);
     float knobLevel=exp(-4.05*abs(loc.y+2.04));
     float satin=(.29+.71*smoothstep(-3.11,-.44,loc.y))*(1.-.48*edge);
     outgoingLight+=vec3(.064,.077,.09)*day*satin*(.34+.66*wall)*(.78+.34*rim+.44*lip*detail);
     outgoingLight+=vec3(.017,.011,.008)*day*knobLevel;
     outgoingLight*=1.-joint*detail*.39;
   }
 }
`
export function courtFinish(m,kind){
  const base=m.onBeforeCompile,cache=m.customProgramCacheKey()
  const pass=kind==='pane'?courtGlass:courtStone
  m.customProgramCacheKey=()=>cache+'-court-1'
  m.onBeforeCompile=function(shader,gl){
    base.call(this,shader,gl)
    shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',pass+'\n#include <opaque_fragment>')
  }
}

// The two pulls, bevelled panel fillets, vent rim and rain drip are
// interpretations at the existing stile and rail positions. One draw.
export function serviceTrim(){
  const xyz=[],normals=[],colours=[],indices=[],colour=new T.Color()
  function part(g,tint,x,y,z){
    g.translate(x,y,z)
    const start=xyz.length/3
    colour.setHex(tint)
    xyz.push(...g.attributes.position.array)
    normals.push(...g.attributes.normal.array)
    for(let i=0;i<g.attributes.position.count;i++)colours.push(colour.r,colour.g,colour.b)
    for(const i of g.index.array)indices.push(start+i)
    g.dispose()
  }
  const box=(x,y,z,w,h,d,tint)=>part(new T.BoxGeometry(w,h,d),tint,x,y,z)
  const enamel=0x36393c,edge=0x494b4b,nickel=0x95876a
  for(const side of [-1,1]){
    const x=-1.093+side*.059
    box(x,-1.945,19.164,.046,.294,.011,0x262c31)
    for(const h of [-.104,.104]){
      part(new T.CylinderGeometry(.019,.023,.018,12).rotateX(Math.PI/2),nickel,x,-1.945+h,19.178)
      part(new T.CylinderGeometry(.009,.009,.048,12).rotateX(Math.PI/2),nickel,x,-1.945+h,19.202)
    }
    part(new T.CylinderGeometry(.012,.012,.232,12),nickel,x,-1.945,19.225)
    const mid=side<0?-1.463:-.719
    for(const [lo,hi] of [[-2.79,-1.34],[-1.17,-.628],side<0?[-.455,-.065]:[-.545,-.13]]){
      const half=side<0?.263:.275
      for(const s of [-1,1])box(mid+s*half,(lo+hi)/2,19.173,.016,hi-lo,.024,enamel)
      box(mid,lo,19.173,half*2,.018,.023,edge)
      box(mid,hi,19.173,half*2,.018,.023,enamel)
    }
  }
  box(-1.085,.906,19.303,1.92,.058,.137,0x948672)
  box(-1.085,.883,19.379,1.92,.019,.029,0x645749)
  const g=new T.BufferGeometry()
  for(const [key,values] of [['position',xyz],['normal',normals],['color',colours]])g.setAttribute(key,new T.Float32BufferAttribute(values,3))
  g.setIndex(indices)
  const trim=new T.Mesh(g,new T.MeshStandardMaterial({vertexColors:true,metalness:.32,roughness:.44}))
  trim.castShadow=trim.receiveShadow=true
  trim.name='Virginia Place · door furniture'
  return trim
}
