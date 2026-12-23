import {cabinet,cover} from './musicCase.js'

// Survey-space frames. The controls and the rim are solids. Intersect the
// view ray with the inset pane for reflections, without sorting a second
// transparent shell against the glazing of the window or the cutaway.
const centre=o=>'vec3('+[o.x,(o.y||0)+o.height*.5,o.z].map(v=>v.toFixed(6)).join(',')+')'
const outward=o=>'vec3('+Math.sin(o.angle).toFixed(7)+',0.,'+Math.cos(o.angle).toFixed(7)+')'

export const musicGLSL=`
const vec3 rackFront=${outward(cabinet)};
const vec3 rackCentre=${centre(cabinet)};
const vec3 lidFront=${outward(cover)};
const vec3 lidCentre=${centre(cover)};
vec3 rackLocal(vec3 point,vec3 axis){
 return vec3(dot(point.xz,vec2(axis.z,-axis.x)),point.y,dot(point,axis));
}
bool soundCase(){
 if(zone!=1.||q.x> -9.72||q.z> -4.14||q.y>1.63||q.y<.0001||dot(lampWall,lampWall)>.01)return false;
 vec3 local=rackLocal(q-rackCentre,rackFront);
 vec3 lid=rackLocal(q-lidCentre,lidFront);
 return (abs(local.x)<.32&&abs(local.z)<.321)||
    (abs(lid.x)<.309&&abs(lid.y)<.268&&abs(lid.z)<.021);
}
vec3 plinthGrain(){
 vec3 local=rackLocal(q-rackCentre,rackFront);
 vec2 grainUV=vec2(local.x+local.z,q.y);
 float figure=fibreSample(grainUV*vec2(.028,.0062)).r-.5;
 grainUV.x+=.025*figure;
 float threads=fibreSample(grainUV*vec2(.82,.105)).b-.5;
 float pore=fibreSample(grainUV*vec2(1.71,.32)).b-.5;
 float cross=fibreSample(grainUV*vec2(.316,.058)).g-.5;
 float ribbon=fibreSample(grainUV*vec2(.133,.012)).g-.5;
 return vec3(1.,.97,.92)*(1.+.24*figure+.24*ribbon+.24*threads+.33*pore+.29*cross);
}
`
export const musicSurface=`
 bool equipment=soundCase();
 if(equipment&&(k==1.||k==2.))diffuseColor.rgb*=plinthGrain();
`

export const musicLight=power=>`
 if(zone==1.&&q.x< -9.2&&q.z< -4.14&&q.y<2.52){
   vec3 V=inverseTransformDirection(normalize(vViewPosition),viewMatrix);
   vec3 N=inverseTransformDirection(normal,viewMatrix);
   vec3 R=reflect(-V,N);
   float lamps=${power};
   float daylight=openings[0]*sunLevel;
   vec3 cool=vec3(.52,.68,1.)*daylight;
   vec3 warm=vec3(1.,.78,.56)*(.43*lamps+.57*daylight);
   vec3 local=rackLocal(q-rackCentre,rackFront);
   if(k==11.&&abs(q.y)<.01){
     vec2 delta=abs(local.xz)-vec2(.31,.311);
     float edge=max(delta.x,delta.y);
     float footprint=length(max(vec2(0.),delta))+min(edge,0.);
     float foot=length(abs(local.xz)-vec2(.258,.26));
     float shade=(.23+.77*smoothstep(-.058,.153,footprint))*(.28+.72*smoothstep(.026,.093,foot));
     reflectedLight.indirectDiffuse*=shade;
     reflectedLight.directDiffuse*=shade;
     reflectedLight.indirectSpecular*=shade;
     reflectedLight.directSpecular*=shade;
   }
   if(equipment){
     float up=max(0.,N.y);
     float fromBay=max(.0,dot(N,vec3(.76,.51,-.40)));
     float top=.54+.46*smoothstep(.05,.34,q.y);
     float light=top*(.30+.70*contact);
     bool timber=k==1.||k==2.;
     bool panel=q.y>1.&&q.y<1.54&&local.z<.284&&abs(local.x)<.248;
     float reveal=panel?.62+.38*(1.-smoothstep(.16,.25,abs(local.x))):1.;
     vec3 bounce=warm*(.88+.61*up)+cool*fromBay*1.3;
     if(timber){
       float toe=.36+.64*smoothstep(.056,.28,q.y);
       float lip=.36+.64*smoothstep(.0,.047,abs(q.y-.957));
       float shade=.62+.38*smoothstep(-.33,.28,local.x+local.z*.42);
       bounce*=toe*lip*shade*vec3(.76,.82,.76);
     }
     reflectedLight.indirectDiffuse+=diffuseColor.rgb*bounce*light*reveal;
     float grazing=1.-max(.0,dot(N,V));
     float edge=.022+.078*grazing*grazing;
     float sky=smoothstep(-.88,.0,R.x)*(.46+.54*smoothstep(-.50,.65,R.y));
     vec3 tint=warm*(.18+.41*up)+cool*sky*(.07+1.32*fromBay);
     if(timber){
       float polish=.19+.81*smoothstep(-.35,.74,R.y);
       float pool=smoothstep(-.1,.32,local.z)*smoothstep(.06,.58,q.y);
       tint=(warm*.8+cool*.54)*polish*(.35+.94*fromBay);
       tint+=cool*pool*(.22+.58*fromBay);
       tint+=roomRadiance(physical,R,.32)*.69;
       edge*=.82;
     }else if(k==16.){
       tint+=(cool+warm)*(.23+1.2*smoothstep(.04,.36,R.y));
       edge=.43;
     }else{
       float enamel=smoothstep(.002,.029,diffuseColor.g);
       tint*=mix(.16,1.,enamel);
       float topEdge=smoothstep(1.28,1.57,q.y);
       float skyEdge=smoothstep(.04,.32,local.z)*topEdge;
       float sheen=skyEdge*.82+.07+.3*up;
       tint+=(warm*.52+cool*.75)*sheen;
       edge+=.016;
     }
     reflectedLight.indirectSpecular+=tint*edge*light*reveal;
   }
   vec3 a=rackLocal(q-lidCentre,lidFront);
   vec3 v=rackLocal(V,lidFront);
   if(a.z<0.&&v.z>.001){
     float travel=-a.z/v.z;
     vec2 point=a.xy+v.xy*travel;
     vec2 border=vec2(.215,.211)-abs(point);
     if(min(border.x,border.y)>0.){
       vec3 ray=reflect(-V,lidFront);
       float grazing=1.-clamp(v.z,0.,1.);
       float fresnel=.068+.74*pow(grazing,5.);
       vec3 hall=roomRadiance(physical+V*travel,ray,.17);
       // The tall window and polished walls are reflected at grazing
       // incidence. Leave the hardware in shadow just beneath the gasket.
       float window=smoothstep(.22,.78,ray.x)*smoothstep(-.52,.23,ray.y);
       float bar=ray.x-.36-.13*point.x;
       float mullion=exp(-62.*abs(bar))+.63*exp(-82.*abs(bar-.11));
       float drape=smoothstep(.01,.29,ray.x)*(1.-smoothstep(.34,.65,ray.x));
       vec3 sheen=warm*(.14+.26*drape)+cool*(.06+.56*window+.48*mullion)+.77*hall;
       float seal=smoothstep(.0,.012,min(border.x,border.y));
       vec3 transmit=vec3(.77,.79,.81)*(1.-fresnel)*(.58+.42*seal);
       reflectedLight.indirectDiffuse*=transmit;
       reflectedLight.directDiffuse*=transmit;
       reflectedLight.indirectSpecular*=transmit;
       reflectedLight.directSpecular*=transmit;
       reflectedLight.indirectSpecular+=sheen*fresnel*seal;
     }
   }
 }
`

