import {writeOakLight} from './oakLight.js'
// A single texture unit. Each slice wraps independently, also at the coarsest mip.
// RG holds signed tangent slopes, B relief and A the local polish / fibre face.
// The original seed remains in slice zero so the floor and joinery stay registered.
export function mill(T,compact=false){
 const n=256,N=n*n,layers=compact?1:5,bytes=new Uint8Array(N*4*layers)
 let seed=34728
 const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)>>>8)/16777216
 for(let i=0;i<N;i++){bytes[4*i]=rand()*255;bytes[4*i+1]=rand()*255;bytes[4*i+2]=rand()*255;bytes[4*i+3]=255}
 const texel=(x,y)=>(x&255)+((y&255)<<8)
 const clamp=x=>Math.min(1,Math.max(0,x))
 const pi=Math.PI
 function relief(index,gain,field){
   const heights=new Float32Array(N)
   for(let y=0;y<n;y++)for(let x=0;x<n;x++){
     const i=x+n*y
     const [h,polish]=field(x,y,i)
     heights[i]=clamp(h)
     bytes[4*(N*index+i)+2]=Math.round(255*heights[i])
     bytes[4*(N*index+i)+3]=Math.round(255*clamp(polish))
   }
   for(let y=0;y<n;y++)for(let x=0;x<n;x++){
     const i=4*(N*index+texel(x,y))
     bytes[i]=Math.round(255*clamp(.5+gain*(heights[texel(x+1,y)]-heights[texel(x-1,y)])))
     bytes[i+1]=Math.round(255*clamp(.5+gain*(heights[texel(x,y+1)]-heights[texel(x,y-1)])))
   }
 }
 if(!compact){
   relief(1,.68,(x,y,i)=>{
     const a=x*pi/8+.17*Math.sin(y*pi/32), b=y*pi/8+.13*Math.sin(x*pi/16)
     const warp=.5+.5*Math.cos(a)*Math.cos(b)
     return [.5+.38*(Math.cos(2*a)*warp+Math.cos(2*b)*(1-warp))+.085*(bytes[i*4]/255-.5),warp]
   })
   // Periodic value noise, octave size is always an integer divisor of 256.
   function chalk(x,y,size){
     const u=(x%size)/size,v=(y%size)/size,a=x-x%size,b=y-y%size
     const t=u*u*(3-2*u),s=v*v*(3-2*v)
     return ((1-s)*((1-t)*bytes[4*texel(a,b)]+t*bytes[4*texel(a+size,b)])+
       s*((1-t)*bytes[4*texel(a,b+size)]+t*bytes[4*texel(a+size,b+size)]))/255
   }
   relief(2,1.35,(x,y,i)=>{
     const pits=clamp(4*chalk(x,y,4)-3.03),trowel=chalk(x,y,32)
     return [.22+.29*trowel+.21*chalk(x,y,8)+.21*chalk(x,y,2)-.31*pits+.08*bytes[i*4+2]/255,.28+.34*trowel+.45*pits]
   })
   relief(3,.86,(x,y)=>{
     const stria=bytes[4*y+1]/255, drag=chalk(x,y,16)
     return [.31+.3*stria+.17*drag+.08*chalk(x,y,2),.48*stria+.52*drag]
   })
   relief(4,3.9,(x,y)=>{
     const a=Math.cos(2*pi*x/n),b=Math.cos(2*pi*y/n),f=Math.abs(a*b+.32*(a+b))
     const face=clamp(8*f-2.6)-clamp(11*f-8.7),cut=clamp(1-21*Math.abs(f-.22))
     return [.19+.48*face+.3*cut,.04+.53*cut+.84*face]
   })
 }
 writeOakLight(bytes)
 const tex=new T.DataArrayTexture(bytes,n,n,layers)
 tex.wrapS=tex.wrapT=T.RepeatWrapping
 tex.minFilter=T.LinearMipmapLinearFilter;tex.magFilter=T.LinearFilter
 tex.generateMipmaps=true;tex.needsUpdate=true
 return tex
}

// The reveal stream distinguishes chair pads from covers even during the deal.
// Test the furniture-local coordinates, independent of table size and room pose.
export const tableFabric=`bool tableLinen=k==5.&&zone==1.&&vvCut.z>=0.&&q.y<1.2&&dot(lampWall,lampWall)<.5;`

// Runs after the lamp, window and occlusion terms, before Three combines
// the lobes. Use one finish for table seats, loose seats and reflections.
// Surface directions are in the survey frame, the weave stays in the cloth.
export const seatFinish=`
 if(zone==1.&&vvCut.z<0.&&(k==5.||k==9.)){
   vec3 axis=inverseTransformDirection(nonPerturbedNormal,viewMatrix);
   vec3 toEye=inverseTransformDirection(isOrthographic?vec3(0.,0.,1.):normalize(vViewPosition),viewMatrix);
   float nv=clamp(dot(axis,toEye),0.,1.);
   float top=clamp(axis.y,0.,1.);
   float rim=(1.-nv)*(1.-nv);
   float heightAboveFoot=q.y;
   vec3 ray=reflect(-toEye,axis);
   // The existing normal-variance filter broadens highlights when a
   // tube is only a pixel wide. Conserve energy as the lobe widens.
   float blur=k==9.?.023+.13*max(0.,roughnessFactor-.36):.24;
   // Integrate the visible size of the five sashes against a broad,
   // low pile and a narrower reflected band on the enamel. The light
   // through the glass at night includes the blue street seen outside.
   vec3 sky=skyRadiance+evening*vec3(.091,.116,.152);
   float incoming=0.,gloss=0.;
   for(int i=0;i<paneCount;i++){
     vec3 route=panePosition[i].xyz-physical;
     vec2 halfSize=paneFace[i].zw;
     float d2=dot(route,route);
     vec3 l=route*inversesqrt(d2+.0001);
     float area=4.*halfSize.x*halfSize.y;
     float solid=area/(area+d2);
     float window=openings[i]*max(0.,-l.z)*(.55+.9*skyView[i]);
     float cosine=max(0.,dot(l,axis));
     incoming+=window*solid*(.12+.88*cosine);
     float spread=blur+.23*solid;
     float delta=max(0.,1.-dot(ray,l))/spread;
     gloss+=window*solid*cosine/(spread*(1.+delta)*(1.+delta));
   }
   vec3 incident=sky*incoming*contact;
   vec3 reflection=sky*gloss*contact;
   if(k==5.){
     // Pile absorbs across the vertical back, catches along the welt.
     // Occlusion at the seat/back junction and the sheltered underside
     // are local to the chair and independent of the camera.
     float rise=smoothstep(.49,.85,q.y);
     float back=smoothstep(.46,.54,q.y);
     float relief=mix(.47+.53*rise,1.,top);
     float lift=mix(.44,1.,smoothstep(.012,.206,.207-q.z));
     float shelter=mix(lift,1.,back)*mix(.42,1.,smoothstep(-.8,.02,axis.y));
     // A deeper return through the red velvet. Preserve white pads
     // and the other, lighter swatches in the furniture catalogue.
     float chroma=smoothstep(.50,.72,1.-diffuseColor.g/max(.001,diffuseColor.r));
     vec3 pile=mix(vec3(1.),vec3(.78,.41,.39),chroma);
     vec3 absorb=pile*relief*shelter;
     reflectedLight.indirectDiffuse*=absorb*(.59+.32*top);
     reflectedLight.directDiffuse*=absorb*(.76+.26*top);
     vec3 dye=diffuseColor.rgb*pile;
     vec3 fibre=mix(vec3(1.),sqrt(max(vec3(0.),dye)),.61);
     vec3 local=reflectedLight.directDiffuse+reflectedLight.indirectDiffuse;
     float edge=smoothstep(.09,.72,top)*(1.-smoothstep(.84,1.,top));
     float tips=top*top*(.12+.88*rim)+edge*.38;
     // Red fibres extinguish the blue component over the longer
     // internal path. Keep the incident colour on the exposed tips.
     vec3 scattering=mix(vec3(1.),vec3(1.26,.87,.42),chroma);
     reflectedLight.indirectDiffuse+=incident*dye*scattering*(.36+2.13*evening)*relief*shelter;
     reflectedLight.directSpecular*=.46;
     reflectedLight.indirectSpecular*=.35;
     reflectedLight.indirectSpecular+=shelter*fibre*(
       incident*(.016+.31*rim+.39*tips)+reflection*(.043+.26*rim+.37*tips));
     reflectedLight.indirectSpecular+=local*(.085*top+.55*rim+.41*edge);
   }else{
     float foot=smoothstep(.0,.41,heightAboveFoot);
     reflectedLight.indirectSpecular+=(.33+.67*foot)*(
       incident*(.025+.15*rim)+reflection*(.33+.59*rim));
     // Smooth the chandelier arms into finite emitters on the curved
     // tubing. Their solid angle, colour and dimmer travel together.
     for(int j=0;j<min(5,lampCount);j++){
       float power=lampLevel[j];
       if(lampColour[j].w!=1.||power<=0.)continue;
       #ifndef SURVEY_STONE
       power*=pendantVisibility(j);
       #endif
       vec3 v=lampPosition[j].xyz-physical;
       float d2=dot(v,v);
       vec3 l=v*inversesqrt(d2+.001);
       float width=blur+.39*lampPosition[j].w/(1.+d2);
       float a=1.+max(0.,1.-dot(ray,l))/width;
       reflectedLight.indirectSpecular+=lampColour[j].rgb*(power*contact*
           max(0.,dot(l,axis))*(.105+.25*rim)/(width*a*a*(1.+d2)));
     }
   }
 }
`

export const fabricLibrary=`
// The long floats of smooth cotton catch a broad band of light. Use the
// horizontal reflection for the window bank, with a softer grazing return
// on the vertical pleats. The hall's existing lights supply all the energy.
vec3 cottonSheen(vec3 n,vec3 eye,vec3 point,vec3 colour,float sky,float lamps){
 float side=1.-smoothstep(.13,.99,abs(n.y));
 float grazing=1.-clamp(dot(n,eye),0.,1.);
 vec3 ray=reflect(-eye,n);
 vec3 windowDir=normalize(vec3(-point.x*.39,2.3-point.y,-5.39-point.z));
 float window=max(0.,dot(ray,windowDir));
 float broad=window*window;
 // Fade the azimuthal lobe out for a level tabletop or overhead eye.
 float span=dot(n.xz,n.xz)*dot(eye.xz,eye.xz);
 float facing=dot(n.xz,eye.xz)*inversesqrt(max(.025,span));
 float crest=side*pow(clamp(facing,0.,1.),22.);
 float sheen=.038+.14*grazing*grazing+.115*crest+.28*broad*broad;
 vec3 key=vec3(1.,.98,.935)*sky+vec3(1.,.79,.54)*lamps*.63;
 return mix(.06,1.,side)*key*sheen*mix(colour,sqrt(max(vec3(0.),colour)),.45);
}
uniform highp sampler2DArray grain;
vec4 fibreSample(vec2 uv){return texture(grain,vec3(uv,0.));}
vec4 fibreGrad(vec2 uv,vec2 dx,vec2 dy){return textureGrad(grain,vec3(uv,0.),dx,dy);}
#ifdef RAKING_VIEW
vec4 microTile(vec2 uv,vec2 dx,vec2 dy,float layer){
 return textureGrad(grain,vec3(uv,layer),dx,dy);
}
// Blend in a common local frame. A low edge on one face gives way to a
// higher one on the neighbouring face, without seams in the low mips.
vec3 finishAt(vec3 p,vec3 dx,vec3 dy,vec3 n,float layer,out vec2 face){
 vec3 w=n*n;w*=w;
 vec4 x=vec4(.5),y=x,z=x;
 if(w.x>.0001)x=microTile(p.zy,dx.zy,dy.zy,layer);
 if(w.y>.0001)y=microTile(p.xz,dx.xz,dy.xz,layer);
 if(w.z>.0001)z=microTile(p.xy,dx.xy,dy.xy,layer);
 w*=.45+vec3(x.b,y.b,z.b);
 w/=max(.001,dot(w,vec3(1.)));
 face=x.ba*w.x+y.ba*w.y+z.ba*w.z;
 return (vec3(0.,x.g-.5,x.r-.5)*w.x+vec3(y.r-.5,0.,y.g-.5)*w.y+vec3(z.r-.5,z.g-.5,0.)*w.z);
}
#endif
`

export const fabricLayers=`
 vec3 microDx=dFdx(q),microDy=dFdy(q),microSlope=vec3(0.);
 float finishGloss=0.,dinnerContact=1.;
 #ifdef RAKING_VIEW
 float stepSize=max(length(microDx),length(microDy));
 float fade=tableLinen?1.-smoothstep(.00014,.00062,stepSize):1.-smoothstep(.005,.024,stepSize);
 bool woven=k==5.||k==10.||k==13.;
 bool chased=k==3.||k==9.||k==16.;
 bool chalky=k==4.||k==14.;
 #ifndef USE_MAP
 chalky=chalky||(k==0.&&h>1.1);
 #endif
 if(fade>.001&&(woven||chased||chalky||k==8.)){
   vec2 finishFace;
   // The tiled weave has 32 threads per repeat. At 68 repeats per
   // metre the pitch is about 0.46 mm. Filter it before it aliases.
   bool velvet=k==5.&&vvCut.z<0.;
   float repeatRate=tableLinen?68.:velvet?15.:woven?32.:chased?18.:k==8.?12.:4.9;
   float wave=woven?1.:chased?3.:2.;
   vec3 n=normalize(surfaceN+vec3(1.e-8));
   vec3 bumps=finishAt(q*repeatRate,microDx*repeatRate,microDy*repeatRate,n,wave,finishFace);
   if(tableLinen){
     microSlope=bumps*(.085*fade);
     finishGloss=(finishFace.y-.5)*.045*fade;
     diffuseColor.rgb*=1.+(finishFace.x-.5)*.11*fade;
   }else if(velvet){
     // Resolve the nap at close range. Project in chair space and
     // use explicit gradients so the rows converge to the mean dye.
     vec2 uv=vec2(q.x,q.y+q.z);
     vec2 dx=vec2(microDx.x,microDx.y+microDx.z);
     vec2 dy=vec2(microDy.x,microDy.y+microDy.z);
     float tuft=fibreGrad(uv*.86,dx*.86,dy*.86).b-.5;
     float nap=fibreGrad(uv*.093,dx*.093,dy*.093).r-.5;
     microSlope=bumps*(.44*fade);
     finishGloss=fade*(.12*tuft-.10*nap);
     diffuseColor.rgb*=1.+fade*(.27*tuft+.115*nap+.25*(finishFace.x-.5));
   }else{
     microSlope=bumps*fade*(woven?.64:chased?.19:k==8.?.027:.26);
     finishGloss=(finishFace.y-.5)*fade*(woven?.22:chased?.24:k==8.?.045:.18);
     diffuseColor.rgb*=1.+(finishFace.x-.5)*fade*(woven?.18:chased?.075:k==8.?.017:.19);
   }
 }
 if(k==10.){
   vec3 L=vec3(1.,.64,0.)/.119,R=vec3(0.,-.768,1.)/.157;
   vec4 face=microTile(vec2(dot(q,L),dot(q,R)),vec2(dot(microDx,L),dot(microDx,R)),vec2(dot(microDy,L),dot(microDy,R)),4.);
   float wovenFace=(face.a-.44)*(1.-smoothstep(.018,.078,stepSize));
   microSlope+=.008*fade*((face.r-.5)*L+(face.g-.5)*R);
   finishGloss-=wovenFace*.144;
   diffuseColor.rgb*=1.+wovenFace*.15;
 }
 #endif
 #ifdef HALL_SURFACE
 // Translucent cream petals scatter warm light through adjacent layers.
 // Keep the sheltered centre in relief even in full afternoon light.
 if(k==18.){
   diffuseColor.rgb*=vec3(1.06,1.024,.891);
   float edge=1.-abs(dot(normalize(vNormal),normalize(vViewPosition)));
   dinnerContact=1.06+.15*edge*edge;
 }
 // Contact with the plate, charger and napkin is baked in the local
 // cover frame by banquet.js. It belongs only to the pieces present.
 if(zone==1.&&q.y<.925&&(k==5.||k==8.||k==3.||k==16.)){
   float r2=dot(q.xz,q.xz);
   if(r2<2.1){
     bool setting=vvCut.z>=0.&&q.y>.716&&r2<1.35;
     if(k==5.){
       dinnerContact=.54+.46*smoothstep(.0,.30,q.y);
     }else if(k==8.){
       // The rolled lip carries a narrower, brighter porcelain highlight.
       diffuseColor.rgb*=vec3(1.05,1.018,.902);
       finishGloss-=.035;
     }else if(k==3.&&setting){
       finishGloss-=.048;
     }else if(k==3.&&(vvCut.z<0.||r2>.884)){
       // Gilt beech has a broader, quieter lobe than the polished charger.
       diffuseColor.rgb=mix(diffuseColor.rgb*vec3(.854,.987,.965),vec3(.70,.534,.252),.18);
       finishGloss+=.117;
       dinnerContact=.60+.40*smoothstep(.0,.25,q.y);
     }else if(k==16.){
       diffuseColor.rgb=vec3(.913,.916,.921);
       finishGloss-=.024;
     }
     if((k==3.||k==8.||k==16.)&&setting){
       // In the polished lip the dark timber dados sit below a long
       // bright cove. Follow the broad reflected elevation of each
       // rounded bevel. Use smooth normals here to avoid speckling in
       // narrow bands when the camera moves across the table.
       vec3 eye=isOrthographic?vec3(0.,0.,1.):normalize(vViewPosition);
       vec3 polishN=normalize(vNormal+vec3(1.e-8));
       vec3 ray=inverseTransformDirection(reflect(-eye,polishN),viewMatrix);
       float edge=1.-abs(dot(polishN,eye));
       float bevel=smoothstep(.045,.42,1.-abs(surfaceN.y));
       float detail=1.-smoothstep(.001,.007,max(length(microDx),length(microDy)));
       float cove=1.-smoothstep(.035,.17,abs(ray.y-.36));
       float returnLight=1.-smoothstep(.035,.21,abs(ray.y+.34));
       float lightBand=(1.54*cove+.77*returnLight)*(.57+.43*abs(ray.z));
       float glint=detail*(lightBand+.72*edge*edge);
       if(k==8.){
         dinnerContact*=1.+.25*glint*smoothstep(.94,1.,dinnerContact);
       }else if(k==16.){
         // Warm broad face with a narrow silver edge on the burnisher.
         diffuseColor.rgb*=mix(vec3(1.,.973,.929),vec3(.967,1.002,1.04),bevel);
         dinnerContact*=.78+detail*bevel*.76+glint*(.39+.71*bevel);
       }else{
         // Carry local undercut shading through the champagne finish.
         float patina=smoothstep(.12,.65,diffuseColor.g);
         vec3 gilt=mix(vec3(.46,.315,.19),vec3(.79,.628,.391),patina);
         diffuseColor.rgb=mix(diffuseColor.rgb,gilt,.43);
         diffuseColor.rgb*=mix(vec3(1.),vec3(1.04,1.10,1.19),min(1.,glint));
         dinnerContact*=.76+.79*detail*bevel+glint*(.49+.63*bevel);
       }
     }
   }
 }
 #endif
`
