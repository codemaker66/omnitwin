// Packed linear data, sampled only on the single entrance batch. Appearance
// under moving light is reconstructed, not the lighting in the photographs.
export const joineryMap='hall-joinery.png'
export const joinerySurface=`
 bool isCentre=abs(q.x)<1.5;
 bool doorFront=q.y<2.37&&q.z>5.266;
 // Latch lines in the hall coordinates, including the off-centre side leaves.
 float latch=isCentre?.005:q.x>0.?8.835:-8.855;
 bool leftLeaf=q.x>latch;
 vec2 latchPoint=vec2(latch,isCentre?.898:.818);
 vec2 handlePoint=q.xy-latchPoint-vec2(isCentre?.132:.122,0.);
 vec2 offset=q.xy-vec2(latch,1.144)-vec2(isCentre?(leftLeaf?.055:-.042):(leftLeaf?.056:-.056),isCentre?(leftLeaf?.062:.069):0.);
 vec2 halfPlate=isCentre?vec2(leftLeaf?.0355:.0335,leftLeaf?.224:.217):vec2(.039,.228);
 vec3 milling=texture2D(map,vMapUv).rgb;
 float fittingShadow=1.;
 float glossChange=0.;
 if(k==20.){
    float figure=milling.r-.486;
    float pore=milling.g-.5;
    float polish=milling.b-.5;
    // Larger, slow ribbon figure gives way to the finer rays in the leaf.
    vec3 run=texture2D(map,vMapUv*vec2(.46,.61)+vec2(.137,.71)).rgb;
    float ribbon=run.r-.49;
    float depth=1.68*figure+.82*ribbon+.32*polish;
    diffuseColor.rgb*=exp2(depth*vec3(1.09,1.27,1.36));
    diffuseColor.rgb*=vec3(.94,1.035,1.10);
    woodHeight=.000063*pore+.000041*figure+.000031*polish;
    glossChange=clamp(.09*polish-.051*figure-.115*pore+.054*(run.b-.5),-.058,.069);
    if(doorFront){
       // Estimate short occlusion omitted by a pixel-scale SSAO gather.
       float plateDistance=length(max(abs(offset+vec2(0.,.001))-halfPlate,vec2(0.)));
       float rose=length(handlePoint)- (isCentre?.026:.042);
       float key=length((q.xy-latchPoint-vec2(.053,.001))*vec2(1.,.61))-.012;
       float gap=min(plateDistance,min(rose,key));
       float foot=dot(handlePoint+vec2(.003,.028),handlePoint+vec2(.003,.028));
       fittingShadow=(1.-.66*exp(-max(0.,gap)*325.))*(1.-.4*exp(-540.*foot));
       float useArea=.55*(1.-smoothstep(.015,.34,q.y))+.55*exp(-29.*abs(q.x-latch))+.9*exp(-33.*foot);
       float rubbed=useArea*smoothstep(.45,.89,polish+.5);
       glossChange+=rubbed*.036;
       diffuseColor.rgb*=1.+rubbed*vec3(.22,.27,.32);
    }
 }else{
    // Softly mottled oxide on the flats. The raised lip and the spindle
    // burnish with use. Avoid painting a reflection into the material.
    vec2 p=q.xy+q.z*vec2(.39,.53);
    vec3 metal=texture2D(map,p*vec2(1.82,1.16)).rgb;
    float rub=texture2D(map,p*vec2(4.1,2.73)).b;
    float wearField=.69*metal.b+.31*rub;
    float tarnish=(1.-smoothstep(.17,.62,wearField))*(1.-.67*smoothstep(.37,.58,diffuseColor.g));
    diffuseColor.rgb*=mix(vec3(1.12,1.095,1.02),vec3(.82,.83,.79),tarnish);
    diffuseColor.rgb*=1.+.23*(metal.g-.5);
    glossChange=.106*tarnish+.042*(rub-.5)-.047*smoothstep(.36,.57,diffuseColor.g);
    woodHeight=.000042*(metal.b-.5)+.000023*(metal.g-.5);
    // A thin pressed plate rolls toward the fasteners. Its reflected
    // horizon bends near the raised border instead of appearing painted.
    vec2 a=offset/halfPlate;
    float plate=(1.-smoothstep(.71,.88,abs(a.x)))*(1.-smoothstep(.91,.99,abs(a.y)));
    microSlope.xy+=plate*(vec2(.029*a.x+.009*sin(offset.y*21.),.026*a.y)+
       .014*(texture2D(map,p*vec2(.42,.17)).br-.5));

 }
`
// A rough reflected cone at the opposite wall can contain only part of an
// opening. Integrate the soft footprint against each projected window in
// survey metres. This recovers highlights lost in rough cubemap mips.
export const joineryLight=`
 if(indoors>.5){
   vec3 V=normalize(vViewPosition);
   vec3 R=inverseTransformDirection(reflect(-V,normal),viewMatrix);
   float facing=max(.0,dot(normal,V));
   float softness=roughnessFactor*roughnessFactor;
   vec3 F=lustreFresnel(k==21.?diffuseColor.rgb:vec3(.042),facing,roughnessFactor);
   vec3 N=inverseTransformDirection(normal,viewMatrix);
   float brass=k==21.?1.:0.;
   float clear=smoothstep(.06,.50,contact);
   // The mouldings retain dark returns and slim glints off the rolled
   // edges even at a distance where the bevel is narrower than a pixel.
   float side=abs(N.x);
   float bead=smoothstep(.08,.38,side)*(1.-smoothstep(.44,.9,side));
   float stepLight=smoothstep(.08,.37,N.y)*(1.-smoothstep(.42,.89,N.y));
   float clarity=.71+sunLevel*.22+roomPower*.31;
   vec3 roomFill=vec3(.9,.68,.45)*roomPower;
   vec3 windowFill=vec3(.58,.73,1.04)*averageOpening()*sunLevel;
   vec3 sky=windowFill+.16*roomFill;
   float profile=max(bead,stepLight);
   vec3 softbox=(roomFill*.34+.75*sky)*profile*clarity;
   float jointShade=k==20.?.28+.72*smoothstep(.07,.30,diffuseColor.r*3.):1.;
   vec3 added=softbox*mix(1.52,.34,brass);
   if(k==21.){
     // Bright floor and chandelier return separated by the dark dado.
     float f=.5+.5*tanh(16.*(-R.y-.014));
     float ceiling=smoothstep(.19,.45,R.y);
     vec3 oak=vec3(.63,.326,.115)*(.29*roomPower+.44*sunLevel*averageOpening());
     added+=oak*f+ceiling*(.47*roomFill+.3*windowFill);
     vec3 line=roomFill*.92+windowFill*.34;
     added+=line*(.09+.91*exp(-abs(R.y-.22)*28.))*.74;
     // A tighter return from the turned grip, and a broad, softer one on
     // the worn plate. Keep a darker band where the dado is reflected.
     float rim=max(smoothstep(.13,.66,abs(N.x)),smoothstep(.08,.52,abs(N.y)));
     float metalBand=exp(-42.*abs(R.y+.085))+.69*exp(-26.*abs(R.y-.52));
     added+=rim*(roomFill+windowFill)*(.25+2.4*metalBand);
     float grip=smoothstep(.028,.05,5.295-q.z);
     float horizon=grip*(1.-smoothstep(.02,.22,abs(R.y+.035)));
     reflectedLight.indirectSpecular*=1.-.64*horizon;
     reflectedLight.indirectDiffuse*=.76-.25*horizon;
     added*=1.-.43*horizon;
   }
   if(R.z<-.15&&sunLevel>.001){
     vec2 hit=physical.xy+R.xy*((physical.z+5.39)/-R.z);
     float spread=.145+11.6*softness/max(.27,-R.z);
     float skylight=0.;
     for(int i=0;i<5;i++){
       vec2 dist=abs(hit-panePosition[i].xy);
       vec2 halfWindow=paneFace[i].zw;
       halfWindow.x*=openings[i]*.87;
       vec2 cov=clamp(.5+(halfWindow-dist)/spread*.5,0.,1.)-clamp(.5-(halfWindow+dist)/spread*.5,0.,1.);
       cov=cov*cov*(3.-2.*cov);
       skylight+=cov.x*cov.y;
     }
     vec3 light=vec3(.54,.78,1.22)*(sunLevel*skylight)*smoothstep(.15,.64,-R.z);
     added+=light*(k==21.?1.14:1.43);
   }
   // Subtle catch at the transition from the cornice to the lit ceiling.
   float beam=smoothstep(.04,.2,R.y)*(1.-smoothstep(.25,.9,R.y));
   added+=vec3(.83,.608,.366)*beam*roomPower*.27;
   reflectedLight.indirectSpecular+=F*added*(.56+.44*clear)*jointShade;
   if(k==20.){
     float meet=abs(q.x-latch);
     float distanceFromJamb=(abs(q.x)<1.5?.725:.54)-meet;
     float recess=min(distanceFromJamb,(abs(q.x)<1.5?2.34:2.31)-q.y);
     float shade=mix(.43,1.,smoothstep(.0,.102,max(0.,recess)));
     shade*=mix(.22,1.,smoothstep(.002,.0085,meet));
     shade*=mix(.5,1.,smoothstep(0.,.125,q.y));
     shade=mix(1.,shade,step(5.266,q.z))*fittingShadow;
     reflectedLight.indirectDiffuse*=shade;
     reflectedLight.directDiffuse*=shade;
     reflectedLight.indirectSpecular*=.14+.86*shade;
     reflectedLight.directSpecular*=.48+.52*shade;
   }
 }
`
