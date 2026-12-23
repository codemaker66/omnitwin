import * as T from './vendor/three.module.js'

// The glazing line is inset 1.12 m from the outer surround. The two pale
// shutters parked along the reveals, sill, stonework and fanlight stay still.
// Use the original indexed timber and brass castings, including the small
// differences between the two leaves, instead of superimposing a second door.
const centre=-.025, hingeZ=-6.03
const insideLeaf=(x,y,z)=>{
  const across=Math.abs(x-centre)
  return across<=.754&&y<=-1.4365&&y>=-3.664&&z<=-6.029&&z>=(across<.082?-6.133:-6.096)
}

// A linear, mipmapped field. Low-frequency ribbons, finer pores and the
// polished high spots on a rubbed edge share a direction in the wood.
function milling(){
  const width=256,height=512,bytes=new Uint8Array(width*height*4)
  let seed=1729
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
  const {sin,cos,PI}=Math
  const fibre=Float32Array.from({length:width},random)
  // The alpha plane carries a separate directional height signal for
  // the drawn sheet. Sharing the mip chain keeps the tiny marks stable.
  const comb=Float32Array.from({length:height},random)
  for(let y=0;y<height;y++){
    const v=2*PI*y/height
    for(let x=0;x<width;x++){
      const i=4*(x+y*width),u=2*PI*x/width
      const curve=.034*sin(v+1.3*sin(2*u))+.018*cos(2*v+u)+.008*sin(4*v+2*u)
      const q=u+curve
      const ring=sin(q*19+1.63*sin(6*q))+.6*sin(q*38+.34*sin(3*v))
      const line=fibre[Math.round(q*width/(2*PI)+width)%width]-.5
      const knot=.7*sin(5*q+sin(3*q))+.44*cos(9*q+.3*cos(2*v))
      const pore=random()-.5
      const tone=184+17*knot+11*ring+32*line+17*pore
      bytes[i]=tone;bytes[i+1]=tone-7+5*pore;bytes[i+2]=tone-15
      bytes[i+3]=128+104*(comb[y]-.5)+76*pore+14*cos(v*12.+.35*sin(u*2.))
    }
  }
  const map=new T.DataTexture(bytes,width,height)
  map.wrapS=map.wrapT=T.RepeatWrapping
  map.generateMipmaps=true;map.minFilter=T.LinearMipmapLinearFilter
  map.magFilter=T.LinearFilter;map.anisotropy=4;map.needsUpdate=true
  return map
}

function batch(){
  const position=[],normal=[],uv=[],color=[],index=[],work=new T.Color()
  function vertex(x,y,z,nx,ny,nz,u,v,tint){
    position.push(x,y,z);normal.push(nx,ny,nz);uv.push(u,v)
    work.setHex(tint)
    color.push(work.r,work.g,work.b)
    return position.length/3-1
  }
  // Merge the new backplates, pressed lips and turned fasteners into the
  // same draw as their leaf's hardware. Inputs are already in hinge space.
  function detail(g,tint){
    const {position:p,normal:n,uv:t}=g.attributes,base=position.length/3
    for(let i=0;i<p.count;i++)vertex(p.getX(i),p.getY(i),p.getZ(i),n.getX(i),n.getY(i),n.getZ(i),t.getX(i),t.getY(i),tint)
    for(const i of g.index.array)index.push(base+i)
    g.dispose()
  }
  function geometry(){
    const g=new T.BufferGeometry()
    for(const [key,array,count] of [['position',position,3],['normal',normal,3],['uv',uv,2],['color',color,3]])
      g.setAttribute(key,new T.Float32BufferAttribute(array,count))
    g.setIndex(index);return g
  }
  return {vertex,index,detail,geometry}
}

// The fixed head in the survey is a single board, shaded almost black
// in the deep recess. Face it with a sunk field and a stepped rebate,
// stopping above the moving leaves. Do not bridge the two hinge spaces.
function headRail(){
  const head=batch()
  const strip=(y,z,h,d,tint,w=1.494)=>head.detail(
    new T.BoxGeometry(w,h,d).translate(centre,y,z),tint)
  strip(-1.337,-.064,.192,.014,0x5d3928)
  strip(-1.347,-.074,.103,.010,0x44291b,1.394)
  strip(-1.347,-.081,.085,.008,0x704431,1.376)
  strip(-1.419,-.080,.025,.020,0x7e5032)
  strip(-1.406,-.092,.008,.008,0x9b653d)
  strip(-1.278,-.085,.021,.028,0x885133)
  strip(-1.258,-.102,.019,.038,0x774935)
  // The soffit extends to the fanlight. It stays put as the foyer loads.
  strip(-1.252,-.398,.048,.69,0xf2e7d2,1.578)
  strip(-1.282,-.408,.013,.48,0xbba07a,1.382)
  strip(-1.291,-.408,.011,.442,0xfff0d5,1.348)
  strip(-1.231,-.764,.024,.024,0xf2e7d2,1.598)
  strip(-1.054,-.764,.016,.024,0xf2e7d2,1.598)
  return head.geometry()
}

function joinery(side){
  const pivot=centre+side*.753
  const timber=batch(),brass=batch(),leaf=new T.Group()
  leaf.name=side<0?'Entrance · west leaf':'Entrance · east leaf'
  leaf.position.set(pivot,0,hingeZ)
  const fromCentre=x=>centre+side*x-pivot
  function hardware(){
    const x=fromCentre(.0475),cx=fromCentre(.3785),y=-2.4245
    const box=(u,v,z,w,h,d,tint)=>brass.detail(new T.BoxGeometry(w,h,d).translate(u,v,z),tint)
    const boss=(u,v,z,r,h,tint)=>brass.detail(new T.CylinderGeometry(r*.87,r,h,16).rotateX(-Math.PI/2).translate(u,v,z),tint)
    const gilt=0xd7a65d, bronze=0x82502a
    // Stamped rim around the narrow push plate, fixing screws above and
    // below the pull, and collars where the bow meets the backplate.
    for(const k of [-1,1]){
      box(x+k*.0276,y,-.0606,.0028,.398,.0023,gilt)
      box(x,y+k*.1978,-.0606,.056,.0028,.0023,gilt)
      const end=y+k*.181
      boss(x,end,-.061,.0048,.0028,gilt)
      box(x,end,-.0625,.0059,.0008,.0008,bronze)
      boss(x,y+k*.131,-.062,.017,.005,bronze)
      boss(x,y+k*.131,-.066,.014,.005,gilt)
      if(k>0)for(let j=0;j<6;j++){
        boss(cx-.337+j*.1348,-3.368,-.059,.0038,.0028,gilt)
        boss(cx-.337+j*.1348,-3.612,-.059,.0038,.0028,gilt)
      }
      box(cx,-3.49+k*.144,-.0586,.726,.003,.0024,gilt)
    }
    // Slim dark seal behind the meeting stiles closes the bright slit
    // without bridging the gap between the moving meshes.
    if(side<0)timber.detail(new T.BoxGeometry(.019,2.201,.007)
      .translate(fromCentre(.002),-2.538,.0036),0x3b1f11)
    // Brass lip on the interior face and a rebated bead behind the glass.
    box(cx,-3.503,.001,.721,.231,.004,0xaa7038)
    for(const k of [-1,1]){
      const glass=fromCentre(.3555)
      timber.detail(new T.BoxGeometry(.014,1.659,.012).translate(glass+k*.258,-2.432,-.014),0x8c4d27)
      timber.detail(new T.BoxGeometry(.53,.014,.012).translate(glass,-2.432+k*.824,-.014),0x98582f)
    }
    // A mitred ogee carries light along the arris next to the putty.
    // Model the profile in metres so the bead throws its own shadow.
    const glass=fromCentre(.3555)
    const edge=(w,h,z)=>[[-1,-1],[-1,1],[1,1],[1,-1]].map(([i,j])=>[glass+i*w,-2.432+j*h,z])
    let outer=edge(.275,.842,-.051)
    for(const [w,h,z,tint] of [[.274,.841,-.061,0x613c27],[.270,.837,-.065,0x926141],
        [.266,.833,-.065,0x875438],[.262,.829,-.061,0x5d3524],[.257,.824,-.059,0x7d482b],
        [.254,.821,-.055,0x966345],[.253,.820,-.0315,0x462318]]){
      const inner=edge(w,h,z)
      for(let j=0;j<4;j++){
        const next=(j+1)%4,quad=[outer[j],outer[next],inner[next],inner[j]]
        const a=new T.Vector3(...quad[0]),b=new T.Vector3(...quad[1]),c=new T.Vector3(...quad[2])
        const n=b.sub(a).cross(c.sub(a)).normalize()
        const indices=quad.map(([x,y,z])=>timber.vertex(x,y,z,n.x,n.y,n.z,x*3.2,y*.76,tint))
        timber.index.push(indices[0],indices[1],indices[2],indices[0],indices[2],indices[3])
      }
      outer=inner
    }
  }
  return {side,pivot,leaf,timber,brass,hardware}
}

// The street shell contains a solid section model behind the front doors.
// Reconstruct its untextured body batch in the same order as street.parts.
// Only the proxies in the footprint of the live foyer and stair may go.
function proxyBatch(parts){
  let vertices=0,indices=0
  const spans=[]
  for(const p of parts?.block?.primitives??[]){
    if(p.tex||p.style==='pane'||p.style==='lamp')continue
    if(p.rule.includes('saloon-state')&&!p.rule.includes('parked'))continue
    if(p.label==='section_navy_mass'||p.label==='h_main_stair_survey')
      spans.push([indices,indices+p.indices])
    vertices+=p.vertices
    indices+=p.indices
  }
  return {vertices,indices,spans}
}

function harvest(mesh,pair,restore,proxy,sections){
  const source=mesh.geometry
  if(!source?.index)return
  const {position:p,normal:n,finishCode:code}=source.attributes
  if(!p||!n)return
  const bb=source.boundingBox||new T.Box3().setFromBufferAttribute(p)
  const block=code&&proxy.vertices===p.count&&proxy.indices===source.index.count
  if(!block&&(bb.min.z>-6.029||bb.max.z< -6.133||bb.min.y> -1.4365||bb.max.y< -3.664))return
  const idx=source.index.array
  const kept=new idx.constructor(idx.length),mapped=new Map()
  let cursor=0
  const belongs=i=>insideLeaf(p.getX(i),p.getY(i),p.getZ(i))
  const passage=i=>Math.abs(p.getX(i))<3.1&&p.getY(i)<.1&&p.getZ(i)<11.8
  function emit(i){
    const existing=mapped.get(i)
    if(existing){existing.bucket.index.push(existing.vi);return}
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i)
    const door=pair[x<centre?0:1],fitting=code.getX(i)===5
    const bucket=fitting?door.brass:door.timber
    // Keep the bottom of the kick plate clear of the slightly higher
    // mosaic floor on the inner side of the threshold.
    const yy=y< -3.65?y+.025:y
    const along=Math.abs(x-centre)
    const rail=y> -1.608||y< -3.257
    const u=rail?yy*3.2:(x-centre)*3.2
    const v=rail?x*.76:yy*.76
    const tint=fitting?(y< -3.34?0xb38957:z< -6.091?0xe4b568:0xb3814f):
      z< -6.087?0x623f2c:along<.104?0x482b1f:0x533424
    const vi=bucket.vertex(x-door.pivot,yy,z-hingeZ,n.getX(i),n.getY(i),n.getZ(i),u,v,tint)
    bucket.index.push(vi)
    mapped.set(i,{bucket,vi})
  }
  let span=0
  for(let j=0;j<idx.length;j+=3){
    const a=idx[j],b=idx[j+1],c=idx[j+2]
    if(block){
      while(span<proxy.spans.length&&j>=proxy.spans[span][1])span++
      if(span<proxy.spans.length&&j>=proxy.spans[span][0]&&passage(a)&&passage(b)&&passage(c))continue
    }
    if((!code||code.getX(a)===5||code.getX(a)===6)&&belongs(a)&&belongs(b)&&belongs(c)){
      // Replace the opaque, street-only glass with a transparent pane.
      if(code){emit(a);emit(b);emit(c)}
    }else{kept[cursor++]=a;kept[cursor++]=b;kept[cursor++]=c}
  }
  if(cursor===idx.length)return
  // Share the original vertex data, replace only the draw index. Neither
  // original GPU buffers nor the material/shadow programs need changing.
  const shell=new T.BufferGeometry()
  for(const [name,attr] of Object.entries(source.attributes))shell.setAttribute(name,attr)
  shell.setIndex(new T.BufferAttribute(kept.subarray(0,cursor),1))
  shell.boundingBox=bb.clone();shell.boundingSphere=source.boundingSphere?.clone()??null
  mesh.geometry=shell
  if(block)sections.push({mesh,source,cut:shell})
  restore.push(()=>{
    if(mesh.geometry===shell)mesh.geometry=source
    for(const name of Object.keys(shell.attributes))shell.deleteAttribute(name)
    shell.dispose()
  })
}

// Coordinates remain in mill space as the leaves swing. The specular
// image is world locked to the threshold, cream reveals and street.
function coatLeaf(material,air,mill,metal){
  air.coat(material,'hardware')
  const previous=material.onBeforeCompile
  material.customProgramCacheKey=()=>metal?'entrance-brass-3':'entrance-oak-3'
  material.onBeforeCompile=function(s,gl){
    previous.call(this,s,gl)
    s.uniforms.milling={value:mill}
    s.vertexShader='varying vec3 joinery;\n'+s.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n joinery=position;')
    s.fragmentShader='varying vec3 joinery; uniform sampler2D milling;\n'+s.fragmentShader.replace(
      '#include <opaque_fragment>',finish+(metal?brassLight:oakLight)+'\n#include <opaque_fragment>')
  }
}
const finish=`
  float height=joinery.y;
  float edge=.753-abs(joinery.x);
  float sideLight=smoothstep(.003,.22,.758-abs(airPoint.x+.025));
  float headLight=1.-smoothstep(-1.93,-1.34,height);
  float reveal=.36+.64*sideLight*headLight;
  float sun=airTime.x*(1.-.38*airWeather.x);
  float glow=litRooms*(.21+.52*airTime.z+.27*airTime.y);
  vec3 ray=reflect(toAir,planeN);
  float face=smoothstep(.04,.82,-planeN.z);
  // Where a reflected ray leaves the outer lip of the recess. Include
  // its full one metre depth and the occlusion of both parked shutters.
  vec2 exitXY=airPoint.xy+ray.xy*max(.0,airPoint.z+7.12)/max(.08,-ray.z);
  float lip=abs(exitXY.x+.025);
  float skyView=(1.-smoothstep(.46,.88,lip))*(1.-smoothstep(-1.68,-1.14,exitXY.y))*face;
  float strip=exp(-9.*abs(lip-.72))*face;
  float low=.24+.76*smoothstep(-3.65,-3.46,height);
  float grazing=pow(1.-clamp(abs(dot(toAir,planeN)),.0,1.),4.);
`
const brassLight=`
  // The broad sheet has vertical tarnish marks and hairline horizontal
  // brushing. Filter high frequencies using the texture's mip chain.
  float sheet=1.-smoothstep(-3.36,-3.28,height);
  vec2 axes=mix(joinery.xy,joinery.yx,sheet);
  // The milling field changes along V. Horizontal brushing on the
  // kick plate, vertical on the push plates and draw handles.
  float brush=texture(milling,axes.yx*vec2(.96,1.48)).a-.5;
  float oxide=cloudNoise(joinery.xy*vec2(13.7,7.21))-.5;
  oxide+=.41*(cloudNoise(joinery.xy*vec2(66.,43.))-.5);
  float handle=smoothstep(.061,.084,-joinery.z)*(1.-sheet);
  float outer=abs(edge-.374);
  float pale=smoothstep(.34,.369,outer);
  float wear=.67+.17*low+.09*sideLight+.12*pale;
  float curb=-ray.y+.034*oxide;
  float stepLight=exp(-4.6*abs(curb-.28));
  // The carpet and pale sill soften the head-on reflected sky. The curved
  // handles have the much narrower, near-neutral streak of polished brass.
  float carpet=stepLight*(1.-smoothstep(.24,.69,lip));
  float lintel=exp(-12.*abs(exitXY.y+1.25))*face;
  vec3 environment=vec3(.059,.049,.033)+vec3(1.,.78,.5)*glow*.43;
  environment+=sun*(vec3(.095,.111,.151)+vec3(.69,.76,.89)*skyView*
    (.24+.61*smoothstep(-.09,.36,ray.y))+vec3(.39,.39,.36)*strip+vec3(.43,.44,.38)*lintel);
  environment+=sun*sheet*(vec3(.20,.19,.17)*stepLight-vec3(.005,.142,.108)*carpet);
  float glint=pow(max(.0,dot(ray,normalize(vec3(.68,.51,-.53)))),28.)
    +.74*pow(max(.0,dot(ray,normalize(vec3(-.76,-.1,-.58)))),49.);
  environment+=vec3(1.,.94,.79)*glint*(sun+.51*glow)*1.55;
  // Use alloy reflectance, never an orange emission term. The contact
  // below the bow and the edge roll-off belong to the sheet itself.
  vec3 alloy=mix(vec3(.68,.47,.259),vec3(.98,.821,.465),handle);
  vec3 metalBase=mix(alloy,vec3(1.),.31*grazing)*environment;
  float contrast=.55+.45*smoothstep(.10,.72,vColor.r);
  float contact=(1.-handle)*exp(-64.*abs(edge-.048))*(1.-sheet);
  // The brass kickplate has a pressed border. Roll the reflection
  // over that lip without changing the outline or the swinging pivot.
  float lipDirt=exp(-46.*abs(height+3.633));
  float hem=min(.363-outer,.144-abs(height+3.49));
  float bevel=1.-smoothstep(.0009,.004+.5*fwidth(hem),abs(hem-.003));
  float resolve=1.-smoothstep(.002,.016,fwidth(hem));
  metalBase+=vec3(.68,.48,.22)*sheet*resolve*bevel*(.42*sun+.81*glow);
  metalBase*=1.-.25*sheet*resolve*exp(-321.*abs(hem-.009));
  outgoingLight=(.34*outgoingLight+metalBase*contrast*(1.+.35*handle))*
      wear*reveal*max(.09,1.+brush*.60+oxide*.44-.44*contact-.42*lipDirt);
`
const oakLight=`
  float top=step(-1.437,height);
  float sidelight=(.28+.72*face)*(1.+.72*top);
  // Lay the grain across each rail and down both stiles, as it is
  // cut. Stop rail grain at the mortise and use the same rule for
  // the 45-degree joints on the ogee around the glass.
  vec2 distanceToGlass=abs(vec2(edge-.3555,height+2.432))-vec2(.254,.821);
  float glassEdge=max(distanceToGlass.x,distanceToGlass.y);
  float railMask=step(distanceToGlass.x,distanceToGlass.y)*step(distanceToGlass.x,.018);
  vec2 crosscut=mix(joinery.xy,joinery.yx,max(railMask,top));
  crosscut.y+=step(0.,joinery.x)*.291+railMask*.127;
  float fibre=texture(milling,crosscut*vec2(1.9,.84)).r;
  float escutcheon=length(max(abs(vec2(edge-.0475,height+2.4245))-vec2(.027,.20),vec2(0.)));
  float nearPlate=exp(-93.*escutcheon);
  vec3 fill=vec3(.84,.76,.64)*sun*(.68+.38*skyView)+vec3(1.,.49,.21)*glow;
  vec3 oak=vColor.rgb*fill*(.75+1.6*(fibre-.72));
  float polish=.014+.024*grazing+.28*grazing*grazing;
  // A narrow varnish reflection catches on the raised lip. Beneath
  // it, the recessed fillet is darker than the broad face of the stile.
  float resolveBead=1.-smoothstep(.002,.017,fwidth(glassEdge));
  float roll=exp(-240.*abs(glassEdge-.015))*resolveBead*(1.-top);
  float shadeLip=exp(-277.*abs(glassEdge-.022))*resolveBead*(1.-top);
  polish+=roll*.063;
  oak*=1.-.36*shadeLip;
  vec3 lacquer=polish*(sun*vec3(.89,.92,1.)*(.13+.68*skyView+.68*strip)+glow*vec3(.53,.31,.13));
  outgoingLight=(.51*outgoingLight+oak*sidelight+lacquer)*reveal*
    (1.-.63*nearPlate)*(.52+.48*low);
  // Painted soffit and the two fine beads below the fanlight.
  if(vColor.g>.30){
    vec3 bounce=vec3(.76,.86,1.)*sun*(.42+.12*planeN.y)+vec3(1.,.71,.45)*glow*.42;
    outgoingLight=vColor.rgb*bounce*(.68+.32*sideLight)*(.55+.45*smoothstep(.08,.78,-joinery.z));
  }
`

// A shallow projection is visible before arrival, while the survey
// proxy still seals the lobby. During arrival the director fades this
// out and the transparent leaves expose the fully modelled foyer.
function entranceGlass(window,glazing){
  glazing.customProgramCacheKey=()=>window.customProgramCacheKey()+'-entrance-3'
  glazing.onBeforeCompile=function(s,gl){
    window.onBeforeCompile.call(this,s,gl)
    s.vertexShader='varying vec2 glassCoord;\n'+s.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n glassCoord=uv;')
    s.fragmentShader='varying vec2 glassCoord;\n'+s.fragmentShader.replace('#include <opaque_fragment>',
      doorView+'\n#include <opaque_fragment>')
  }
}
const doorView=`
  {
    // Doors, linings and the three pendant centres use the same axes as
    // craft/entry. At oblique angles the nearest side wall hides the stair.
    vec3 origin=airPoint+vec3(.0,3.65,.0);
    float travel=(5.39-origin.z)/max(.06,toAir.z);
    float wall=(1.656-origin.x*sign(toAir.x))/max(.001,abs(toAir.x));
    float slab=(toAir.y>.0?3.23-origin.y:origin.y)/max(.001,abs(toAir.y));
    float depth=min(travel,min(wall,slab));
    vec3 hit=origin+toAir*depth;
    float ambient=litRooms*(.21+1.36*airTime.z+.43*airTime.y);
    float daylight=airTime.x*(1.-.46*airWeather.x);
    float woodPanel=abs(fract((hit.z+5.36)*2.054)-.5);
    float field=1.-smoothstep(.351,.425,woodPanel);
    float side=step(wall,min(slab,travel));
    float tread=abs(fract((hit.y-.19)*7.06)-.5);
    float reflectedFloor=smoothstep(.055,.16,abs(hit.x));
    float border=exp(-34.*abs(abs(hit.x)-1.13));
    float inlay=exp(-14.*abs(mod(hit.z+.68,2.71)-1.355));
    float floorColour=.13+.086*reflectedFloor-.082*border-.094*inlay;
    float wallColour=.083+.039*field+.063*smoothstep(1.98,2.61,hit.y)
      +.157*exp(-18.*abs(hit.y-2.661));
    float stair=(1.-smoothstep(1.74,1.88,hit.y))*(1.-smoothstep(1.18,1.24,abs(hit.x)));
    float post=exp(-20.*abs(abs(hit.x)-1.14))*smoothstep(.4,.95,hit.y);
    float glint=exp(-8.*abs(hit.y-1.89))*(1.-smoothstep(.67,.86,abs(hit.x)));
    float backColour=.035+.132*glint+.052*post+stair*(.023+.023*smoothstep(.36,.48,tread));
    float lampFalloff=.71+.29*cos((hit.z-.005)*2.325);
    vec3 interior=vec3(1.,.495,.192)*ambient*lampFalloff*
      mix(mix(backColour,wallColour,side),floorColour,step(slab,min(travel,wall)));
    // Turned newels and the opal globes either side of Stair 5's landing.
    vec2 pier=origin.xy+toAir.xy*((9.865-origin.z)/max(.04,toAir.z));
    float globe=length(vec2(abs(pier.x+.015)-1.2,pier.y-3.65));
    interior+=vec3(1.,.65,.31)*ambient*(1.-smoothstep(.19,.27,globe)+.41*exp(-4.2*globe));
    float scale=length(fwidth(glassCoord)*vec2(.511,1.646));
    for(int k=0;k<3;k++){
      float along=(-2.699+float(k)*2.7035-origin.z)/max(.01,toAir.z);
      vec2 size=(origin.xy+along*toAir.xy-vec2(.015,2.7075))*vec2(1.,.62);
      float radial=length(size);
      float softness=.016+clamp(scale*along,.0,.25);
      float flame=1.-smoothstep(.08,.11+softness,radial);
      float halo=exp(-8.*radial);
      interior+=vec3(1.,.66,.31)*ambient*step(along,depth+.12)*(.66*halo+1.84*flame);
    }
    vec2 local=abs(glassCoord-.5)*vec2(.511,1.646);
    vec2 frame=vec2(.2555,.823)-local;
    float contact=min(min(frame.x,frame.y),min(abs(local.x-.151),abs(local.y-.263)));
    contact=min(contact,abs((glassCoord.y-.5)*1.646-.711));
    float shade=1.-.56*exp(-52.*max(.0,contact-.009))*(1.-smoothstep(.014,.05,scale));
    // Trace the reflected direction through the actual parked shutters.
    // Rays outside the opening catch ivory instead of the opposite facade.
    vec2 edge=airPoint.xy+reflectDir.xy*max(.0,airPoint.z+6.77)/max(.04,-reflectDir.z);
    float aperture=max(abs(edge.x+.025)-.72,edge.y+1.285);
    float returning=1.-smoothstep(-.024,.058,aperture);
    vec3 ivory=vec3(.215,.186,.141)*(.15+.85*daylight);
    vec3 street=streetReturn(airPoint,reflectDir,clouds)*daylight;
    vec3 mirror=mix(ivory,street,returning);
    mirror+=vec3(.24,.23,.19)*exp(-8.*abs(aperture))*(daylight+.34*ambient);
    float oblique=pow(1.-clamp(abs(dot(toAir,planeN)),.0,1.),5.);
    // A narrow second highlight sits on the return, next to the
    // timber rebate. Filter it at the pane footprint, including on
    // glancing views when the leaf swings inward.
    float rim=1.-smoothstep(.001,.005+.55*scale,abs(contact-.015));
    vec3 spec=mirror*(.126+.779*oblique);
    spec+=ivory*.194*rim*min(1.,.006/max(.001,scale));
    float closed=smoothstep(.185,1.,opacity);
    vec3 room=interior*(1.-.63*oblique)+vec3(.004,.006,.008);
    outgoingLight=shade*(spec/max(.24,opacity)+room*closed);
  }
`

// Progress has already been eased by the camera director. A fixed pivot
// and an absolute angle make skipping and reversing frame-rate independent.
export function entryDoors(shell,parts,air){
  const pair=[joinery(-1),joinery(1)],release=[],proxy=proxyBatch(parts)
  const sections=[]
  let released=false,glazing
  const window=shell.getObjectByName('Glassford Street · glazing')?.material
  function dispose(){
    if(released)return
    released=true
    if(air?.entrance)air.entrance.entryOpen.value=0
    for(let i=release.length-1;i>=0;i--)release[i]()
    release.length=0
  }
  function own(resource){
    release.push(()=>resource.dispose())
    return resource
  }
  try{
    shell.traverse(mesh=>{if(mesh.isMesh)harvest(mesh,pair,release,proxy,sections)})
    if(pair.some(d=>!d.timber.index.length||!d.brass.index.length))
      throw Error('The entrance could not be resolved from the street geometry.')
    const map=own(milling())
    const wood=own(new T.MeshStandardMaterial({map,vertexColors:true,roughness:.31,
      side:T.DoubleSide,emissive:0x0b0604,envMapIntensity:.68}))
    const bronze=own(new T.MeshStandardMaterial({vertexColors:true,roughness:.34,
      metalness:.88,envMapIntensity:.94,side:T.DoubleSide}))
    if(air){
      coatLeaf(wood,air,map,false)
      coatLeaf(bronze,air,map,true)
    }
    const head=new T.Mesh(own(headRail()),wood)
    head.position.z=hingeZ
    head.name='Entrance · transom'
    head.receiveShadow=true
    shell.add(head)
    release.push(()=>head.removeFromParent())
    // Retain the street's reflected elevation and its evening glow on
    // the moving panes. Reuse the textures and the live sky uniforms.
    glazing=own(window?window.clone():new T.MeshStandardMaterial({color:0x8aafbc,metalness:.32,
      roughness:.085,transparent:true,opacity:.185,envMapIntensity:1.56,
      depthWrite:false,side:T.DoubleSide}))
    if(window){
      if(air)entranceGlass(window,glazing)
      glazing.transparent=true
      glazing.opacity=.185
      glazing.depthWrite=false
    }
    glazing.forceSinglePass=true
    for(const d of pair){
      const {leaf,timber,brass,side,pivot}=d
      d.hardware()
      const glass=own(new T.PlaneGeometry(.511,1.646))
      glass.rotateY(Math.PI).translate(centre+side*.3555-pivot,-2.432,-.031)
      glass.setAttribute('color',new T.Float32BufferAttribute(new Float32Array(12).fill(.15),3))
      for(const [name,g,m] of [['Oak',own(timber.geometry()),wood],
         ['Brass',own(brass.geometry()),bronze],['Glass',glass,glazing]]){
        const mesh=new T.Mesh(g,m)
        mesh.name=name;mesh.castShadow=mesh.receiveShadow=m!==glazing
        leaf.add(mesh)
      }
      shell.add(leaf)
      release.push(()=>leaf.removeFromParent())
    }
  }catch(error){dispose();throw error}
  return {
    left:pair[0].leaf,right:pair[1].leaf,
    street(){
      if(released)return
      this.set(0)
      for(const s of sections)s.mesh.geometry=s.source
      glazing.opacity=1
    },
    reveal(fraction){
      if(released)return
      for(const s of sections)s.mesh.geometry=s.cut
      glazing.opacity=1-.815*T.MathUtils.clamp(fraction,0,1)
    },
    set(openAmount){
      if(released)return
      const fraction=T.MathUtils.clamp(openAmount,0,1)
      if(air?.entrance)air.entrance.entryOpen.value=fraction
      const angle=fraction*Math.PI*.45
      for(const d of pair)d.leaf.rotation.y=d.side*angle
    },
    dispose
  }
}
