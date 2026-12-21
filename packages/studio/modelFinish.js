import {tableFabric,seatFinish} from './surfaces.js'
// Multi-room views use a single lighting model, keyed only by Three's
// mapped and instanced layouts. Meter the actual lamps and apertures in the
// room's native survey frame so spreading the floors does not drag the sun.
import {musicSurface,musicLight} from './musicFinish.js'
import {columnSurface,columnLight} from './windowColumnFinish.js'
import {exitSurface,exitLight} from './fireExitFinish.js'
import {sectionShader} from './wallReveal.js'

export function modelFinish(mat,s,common,joinery,assembly){
 s.uniforms.printKind={value:joinery?1:0}
 s.fragmentShader='#define SURVEY_STONE\nuniform int printKind;uniform float hallGilt;\n'+common+s.fragmentShader
 .replace('#include <map_fragment>',`
 #ifdef USE_MAP
 if(printKind==0){
   #include <map_fragment>
 }
 #endif`)
 .replace('#include <color_fragment>',`
 #include <color_fragment>
 ${assembly}
 ${tableFabric}
 #ifdef USE_MAP
 if(printKind==1)diffuseColor.rgb*=.78+.44*texture2D(map,vMapUv).r;
 #endif
 vec2 timber=vec2(q.x+q.z,q.y);
 float finishWear=0.,heightRelief=0.;
 vec2 boardAxis=vec2(0.);
 vec2 dxBoard=dFdx(q.xz),dyBoard=dFdy(q.xz);
 if(k==11.&&zone==1.&&hasOak>.5){
   diffuseColor.rgb=scanOak(q.xz,dxBoard,dyBoard,normalize(cameraPosition-physical),heightRelief,finishWear);
 }else if(k==11.||k==12.){
   diffuseColor.rgb*=cutOak(q.xz,dxBoard,dyBoard,k==12.,zone>2.5,boardAxis,heightRelief,finishWear);
 }
 ${musicSurface}
 if(zone==1.&&lampWall.y<-.5&&k==5.&&q.y<.76&&q.z< -5.19)
   diffuseColor.rgb*=screenWeave(q.xy);
 bool panelWood=hallTimber(k);
 float panelGloss=.35;
 if(panelWood){
   diffuseColor.rgb*=cabinetFinish(k,h,heightRelief,panelGloss);
 }else if(!equipment&&(k==1.||k==2.)){
   vec2 run=k==1.?timber.yx:timber;
   float grainValue=fibreSample(timber*vec2(.014,.0014)).r;
   diffuseColor.rgb*=vec3(.91,.927,1.04)*(.76+.4*grainValue)*grainLong(run);
 }
 ${exitSurface('panelGloss','heightRelief')}
 ${columnSurface('heightRelief')}
 if(k==13.)diffuseColor.rgb*=vec3(.936,.922,.97)*(.83+.28*fibreSample(q.xz*.08).b);
 if(k==14.)diffuseColor.rgb*=joint(q.xz/.058,vec2(.058))*(.89+.2*hash21(floor(q.xz/.058)));
 if(k==0.&&h>1.)diffuseColor.rgb*=.862+.136*smoothstep(.18,1.45,abs(h-1.4))+.036*fibreSample(timber*.055).b;
 if(k==5.)diffuseColor.rgb*=vec3(.97,1.02,1.125);
 if(k==3.)diffuseColor.rgb*=hallGilt>.5?vec3(.88,.552,.105):vec3(1.08,1.13,1.19);
 if(k==15.)diffuseColor.rgb=vec3(.46,.51,.57);
 if(zone==9.&&k==4.&&h<.065&&q.z> -5.34&&surfaceN.y>.75)diffuseColor.rgb=laidStone(diffuseColor.rgb,q.xz).rgb;
 if(k==16.&&zone!=9.)diffuseColor.rgb=vec3(.805,.79,.735);
 if(k==6.)diffuseColor.rgb*=mix(vec3(1.),vec3(.012,.028,.071)+moon*vec3(.024,.042,.094),evening);
 `)
 .replace('#include <roughnessmap_fragment>',`
 float roughnessFactor=tableLinen?.48:equipment?(k==16.?.195:k==9.?.398:k==8.?.29:.344):columnBay>=0?.47:exitFitting?.196:k==3.? .265:k==15.?.106:k==11.||k==12.?.315:
                     panelWood?panelGloss:k==1.||k==2.||k==16.||k>19.?.35:.655;`)
 .replace('#include <metalnessmap_fragment>',`
 float metalnessFactor=exitFitting?.88:k==3.||k==21.?.76:k==16.?.95:k==9.||k==15.?.52:.012;
 if(vvCut.z<0.&&k==9.)metalnessFactor=.07;`)
 .replace('#include <emissivemap_fragment>',`
 float power=houseLevel();
 float admit=averageOpening();
 if(k==7.){
   float level=zone==1.&&h<2.?1.:emitterLevel(q,lampWall);
   float bulb=zone==1.?(h>3.?27.:61.):(zone==4.?7.5:4.1);
   if(hallGilt>.5)bulb=5.;
   totalEmissiveRadiance+=diffuseColor.rgb*mix(vec3(1.,.47,.17),vec3(1.,.91,.75),sqrt(level))*(bulb*level);
 }
 if(k==6.)totalEmissiveRadiance+=diffuseColor.rgb*vec3(1.04,1.24,1.62)*(.45+1.42*smoothstep(.75,4.75,h));
 if(k==6.&&zone==3.)totalEmissiveRadiance=mix(vec3(.36,.338,.29),vec3(.52,.64,.858),smoothstep(.66,3.92,h))*mix(1.,.036+.048*moon,evening);
 if(k==15.)totalEmissiveRadiance+=vec3(.245,.201,.168)*power;
 if(zone==1.&&k==10.)totalEmissiveRadiance+=diffuseColor.rgb*vec3(.29,.175,.085)*(.02+.62*sunLevel*admit+.48*power);
 if(phase<.998){
   float spark=hash21(floor(vec2(q.x+q.z,q.y)*38.));
   totalEmissiveRadiance+=vec3(1.,.655,.22)*(2.24*(1.-smoothstep(.0,.0022,age))+exp(-118.*age)*(.28+4.2*pow(spark,23.)));
 }
 `)
 .replace('#include <aomap_fragment>',`
 vec3 wn=inverseTransformDirection(normal,viewMatrix);
 vec3 localPoint=hasContact>.5?physical:vec3(physical.x,q.y,physical.z);
 vec2 wallField=enclosureSample(physical.xz);
 float wall=max(.0,wallField.x);
 float contact=k==6.||k==7.?1.:nearby(-vViewPosition,nonPerturbedNormal);
 if(h<.12)contact*=enclosureStrength(wallField,h);
 if(k==11.&&zone==1.){
   contact*=mix(.25,1.,smoothstep(-.04,1.58,wall));
   reflectedLight.indirectDiffuse*=mix(vec3(.59,.47,.42),vec3(1.),smoothstep(.15,1.75,wall));
 }
 if(hasContact>.5&&h<.018&&(k==11.||k==12.||k==13.||k==14.)){
   vec2 uv=.5+.5*(physical.xz-room.xy)/(room.zw+.35);
   float density=float(textureSize(footprint,0).x)/max(1.,room.z+room.w+.7);
   float body=textureLod(footprint,uv,log2(.135*density)).g;
   float skirt=textureLod(footprint,uv,log2(.59*density)).b;
   contact*=clamp(1.-.78*body-.5*skirt,.17,1.);
 }
 float shut=(1.-admit)*sunLevel;
 reflectedLight.directDiffuse*=mix(.28,.062,evening)*(1.-.79*shut);
 reflectedLight.directSpecular*=.68*(1.-.60*shut);
 reflectedLight.indirectDiffuse*=mix(1.,.22+.42*power,evening)*(1.-.4*shut);
 reflectedLight.indirectSpecular*=mix(1.,.22+.42*power,evening)*(1.-.6*shut);
 if(k!=6.&&k!=7.){
   vec3 highlights;
   vec3 bulbs=practicalLight(localPoint,wn,normalize(cameraPosition-physical),roughnessFactor,highlights);
   float weight=(zone==1.?.9:zone==2.?.8:zone==5.||zone==6.?.5:.65)*(1.-.42*sunLevel);
   vec3 daylight=columnBay>=0?vec3(0.):lightStudy(panelWood?sillLightPoint(localPoint):localPoint,wn,contact);
   vec3 wash=vec3(1.,.795,.526)*(.05+.45*sunLevel+.38*power)*(.035+.18*exp(-wall*1.32));
   // Keep the Hall's interior cove behind the shared landing wall.
   if(zone==1.&&physical.z<5.45){
     float coving=exp(-wall*1.25-abs(h-4.72)*1.64);
     wash+=vec3(1.,.76,.65)*coving*(.67-.14*evening)*power;
     // As in the detailed finish, the frieze stops at the curtains.
     if(wall<.35&&k!=5.&&k!=10.)totalEmissiveRadiance+=diffuseColor.rgb*vec3(2.32,1.57,1.38)*exp(-7.5*abs(h-4.38))*power;
   }
   reflectedLight.indirectDiffuse+=diffuseColor.rgb*(wash+daylight+bulbs*weight*(1.-.78*metalnessFactor));
   reflectedLight.directSpecular+=highlights*weight*mix(vec3(1.),diffuseColor.rgb*7.,metalnessFactor);
 }
 reflectedLight.indirectDiffuse*=aoBounce(contact,diffuseColor.rgb);
 reflectedLight.indirectDiffuse+=diffuseColor.rgb*(.13*glow);
 reflectedLight.directDiffuse*=.78+.22*contact;
 reflectedLight.indirectSpecular*=aoSpecular(contact,roughnessFactor,dot(normal,normalize(vViewPosition)));
 if(tableLinen){
   vec3 eye=inverseTransformDirection(normalize(vViewPosition),viewMatrix);
   reflectedLight.indirectSpecular+=cottonSheen(wn,eye,physical,diffuseColor.rgb,sunLevel*admit,power)
     *smoothstep(-.03,.21,q.y)*contact;
 }
 if(panelWood){
   vec3 eye=inverseTransformDirection(normalize(vViewPosition),viewMatrix);
   reflectedLight.indirectSpecular+=varnishLight(q,wn,eye,panelGloss,power,contact);
 }
 ${seatFinish}
 ${exitLight('power')}
 ${columnLight('power')}
 ${musicLight('power')}
 `)
 sectionShader(mat,s)
}

