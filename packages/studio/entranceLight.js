// Glassford Street, in survey metres. Light is evaluated on each receiver,
// including the optional runner. Only reflected highlights follow the eye.
// No dependency on the street texture LOD or the district lamp switch.
export const entranceLight=`
uniform float entryOpen;
float opalPool(vec3 d,vec3 n){
  // Sconces at y=-.774. Integrate the broad skirt below the metal hood.
  float invR=inversesqrt(.036+dot(d,d));
  float incidence=max(0.,dot(n,d)*invR);
  // The wall masks the rear hemisphere. Angle the broad lobe out
  // over the flags, keeping the distances measured from the opal.
  float down=max(0.,(.962*d.y+.273*d.z)*invR);
  float cone=down*down;
  cone*=cone;
  return incidence*invR*invR*(1.61+12.76*cone*cone);
}

vec3 entranceIrradiance(vec3 p,vec3 n,float board,float hosts,vec4 day,float interior){
  float x=p.x+.025, z=-p.z-7.257;
  float r=abs(x);
  float limit=(1.-smoothstep(6.4,8.5,r))*(1.-smoothstep(5.3,8.,z));
  float dusk=clamp(day.z+.32*day.y,0.,1.);
  float response=mix(.016,1.,dusk)+.086*day.y;
  vec3 lamp=vec3(-x,-.774-p.y,z-.106);
  vec3 pair=vec3(2.461,0.,0.);
  float left=opalPool(lamp+pair,n);
  float right=opalPool(lamp-pair,n);
  if(board>.5 && z>1.52){
    // Intersect the light ray with the welcome board. The iron foot
    // retains its own contact shadow when the lantern is behind it.
    float t=1.414/(z-.106);
    float dx=abs(mix(2.461,x,t)-2.369);
    float h=3.016-lamp.y*t;
    float pen=.024+.119*(1.-t);
    float cap=length(vec2(dx,max(0.,h-1.128)));
    float panel=(1.-smoothstep(.315-pen,.315+pen,cap))*smoothstep(.535-pen,.535+pen,h);
    float stem=1.-smoothstep(.015,.055+pen,dx);
    left*=1.-.78*max(panel,.58*stem);
  }
  // The two hosts stand on fixed marks. Approximate the soft shadows
  // from the nearby lamp with the body axes between heel and shoulder.
  if(hosts>.5 && x<0. && z>0.){
    vec2 delta=vec2(x+2.461,z-.106);
    float along=dot(delta,delta);
    vec2 t=clamp(vec2(dot(delta,vec2(1.006,.597)),dot(delta,vec2(-.034,1.027)))
                 /max(.01,along),.46,1.);
    float first=length(t.x*delta-vec2(1.006,.597));
    float second=length(t.y*delta-vec2(-.034,1.027));
    vec2 occlusion=1.-smoothstep(.032*t,vec2(.455)-.25*t,vec2(first,second));
    right*=1.-.64*max(occlusion.x,occlusion.y);
  }
  vec3 amber=vec3(1.,.52,.218)*(left+right);
  if(interior>0.){
    // The soffit source sits 567 mm behind the front stone. Project
    // the recessed glazing through the jambs, with a softer penumbra
    // the further the light travels. The leaves part from the middle.
    float travel=max(0.,z);
    vec3 d=vec3(-x,-1.285-p.y,travel+.567);
    float invR=inversesqrt(.042+dot(d,d));
    float lit=max(0.,dot(n,d)*invR);
    float halfWidth=.791+travel*(.292+.087*entryOpen);
    float soft=.067+.178*travel;
    float aperture=1.-smoothstep(halfWidth-soft,halfWidth+soft,r);
    float centre=r/(1.+.38*travel);
    float meeting=1.-smoothstep(.048,.17+.14*travel,centre);
    float glass=(1.-.51*meeting)*(1.-smoothstep(.44,.78+.09*travel,centre));
    float transmission=mix(glass,1.15,entryOpen);
    float beam=(.45+1.02*transmission)*aperture/(1.+.195*travel*travel);
    float ceiling=2.62*lit*lit;
    amber+=vec3(1.,.606,.299)*interior*lit*invR*invR*(ceiling+9.35*beam);
  }
  return amber*response*limit;
}
`

// Cloth and brass share the entrance lighting state with the street.
// Directional light and the environment are already in outgoingLight.
export function lightDressing(material,uniforms,metal){
  material.customProgramCacheKey=()=>metal?'door-brass-57':'door-weave-57'
  material.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,uniforms)
    shader.vertexShader='varying vec3 welcomePoint;\n'+shader.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\n welcomePoint=(modelMatrix*vec4(transformed,1.)).xyz;')
    shader.fragmentShader='varying vec3 welcomePoint;uniform vec4 airTime;uniform float litRooms;\n'+
      entranceLight+shader.fragmentShader.replace('#include <opaque_fragment>',`
      vec3 welcomeN=normalize(normal*mat3(viewMatrix));
      vec3 welcomeLux=entranceIrradiance(welcomePoint,welcomeN,0.,0.,airTime,litRooms);
      vec3 welcomeBase=diffuseColor.rgb;
      ${metal?`
      // Narrow brushed catches along the rolled edges of the sign and rods.
      vec3 beam=normalize(vec3(2.436,-.774,-7.363)-welcomePoint);
      vec3 sight=normalize(cameraPosition-welcomePoint);
      float gleam=pow(max(0.,dot(welcomeN,normalize(beam+sight))),16.);
      outgoingLight+=welcomeLux*(.34+1.52*gleam)*welcomeBase;`:`
      // Grazing fibres scatter some of the warm light before the dye.
      float rug=(1.-smoothstep(-3.755,-3.72,welcomePoint.y))*max(0.,welcomeN.y);
      float brush=1.-abs(dot(welcomeN,normalize(cameraPosition-welcomePoint)));
      outgoingLight+=welcomeLux*(welcomeBase*.68+rug*(.061+.161*brush*brush));`}
      #include <opaque_fragment>`)
  }
}
