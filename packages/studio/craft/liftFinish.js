// Folded platform on the east panelling. Analytic satin reflections in
// survey metres, shared by the travelling camera and the room material.
export const liftFinish=`
float liftSoft(float distanceToLight,float width){
 float a=distanceToLight/width;
 return exp2(-a*a);
}
vec3 liftRadiance(vec3 p,vec3 n,vec3 eye,float k,vec3 albedo,vec3 scene,
                  float lamps,float day,float contact,vec3 survey){
 // Only the powder coat, alloy and elastomer in the surveyed lift envelope.
 if((k!=8.&&k!=16.&&k!=9.)||p.x<1.23||p.x>1.66||p.y> -2.13||p.y< -3.65||
    p.z<3.54||p.z>5.49)return scene;
 vec3 q=vec3(p.z,p.y+3.645,1.659-p.x);
 bool alloy=k==16.;
 if(k==9.)return scene*.54+albedo*(.036+.064*day+.053*lamps)*contact;
 // The rolled lip rounds into the face, even when its physical bevel is
 // subpixel. A slight crown prevents the sheet behaving like a flat mirror.
 bool face=!alloy&&q.z>.381&&q.x>4.08&&q.x<5.283&&n.x<-.70;
 float edge=1.;
 if(face){
   vec2 local=q.xy-vec2(4.682,.778);
   vec2 gap=vec2(.5955,.4375)-abs(local);
   vec2 curve=sign(local)*(.164*(1.-smoothstep(vec2(.0),vec2(.018),gap)))+.046*local;
   n=normalize(n+vec3(0.,curve.y,curve.x));
   edge=min(gap.x,gap.y);
 }
 float nv=clamp(dot(n,eye),0.,1.);
 vec3 r=reflect(-eye,n);
 float fresnel=pow(1.-nv,5.);
 // A wide lobe for the coating, a sharper band on the exposed steel.
 float spread=alloy?.104:.23;
 float up=smoothstep(-.09,.51,r.y);
 float stair=smoothstep(.27,.98,r.z);
 float coveHit=max(0.,1.53-sign(r.x)*p.x)/max(abs(r.x),.012);
 float cove=liftSoft(p.y+r.y*coveHit+.872,.068+spread*coveHit)*
             (1.-smoothstep(5.17,5.78,abs(p.z+r.z*coveHit)));
 vec3 toLamp=normalize(vec3(.015,-.975,2.708)-p);
 float pendant=exp2((dot(toLamp,r)-1.)*(alloy?74.:21.));
 float arch=liftSoft(r.y-.31,.13+spread)*stair;
 vec3 light=vec3(1.08,.973,.843)*lamps;
 vec3 skyLight=vec3(.734,.92,1.18)*day;
 vec3 env=mix(vec3(.347,.26,.184),vec3(.109,.052,.026),smoothstep(-.55,-.12,r.y));
 env=mix(env,vec3(.56,.493,.417),up);
 env=env*(.03+.72*lamps+.42*day)+
     light*(1.84*cove+2.13*pendant)+skyLight*(.091+.53*arch+.213*stair);
 float visibility=clamp(contact,.14,1.);
 if(face){
   vec2 delta=vec2(abs(q.x-4.682)-.167,q.y-.961);
   visibility*=1.-.32*exp2(-dot(delta,delta)/.000204);
 }
 // Decouple the carriage face from two former buttons in the older
 // contact field. Keep the live shadow at the upper cover and ramp.
 if(alloy&&q.x>4.49&&q.x<4.665&&q.y>1.313&&q.y<1.395&&q.z>.293){
    float patchWeight=liftSoft((q.x-4.574)/.064,1.)*liftSoft(q.y-1.349,.032);
    visibility=mix(visibility,max(visibility,.975),min(1.,patchWeight*2.5));
 }
 float height=smoothstep(.32,1.35,q.y);
 float along=smoothstep(3.96,5.39,q.x);
 // Warm reflected oak and pavement under a cooler stair reveal.
 vec3 diffuse=light*(.18+.23*height+.15*max(0.,dot(n,toLamp)))+
   skyLight*(.039+.196*along+.18*max(0.,n.z)+.19*max(0.,n.y))+
   vec3(.132,.059,.018)*lamps*(1.-height);
 float grainAxis=q.y+.07*q.z;
 // Integrate the rolled finish away towards long shots. No screen hash.
 float grain=(sin(1851.*grainAxis)+.46*sin(2577.*grainAxis+.714*sin(91.*q.x)))*
    (1.-smoothstep(.46,1.71,length(cameraPosition-p)));
 // The plate faces the low approach to Stair 5. Project the four warm
 // brass edges and the wider illuminated crossover into its brushed
 // lobe. Each blur grows with the distance from the edge to the sheet.
 if(face||alloy){
   float travel=max(0.,5.443-p.z)/max(.12,r.z);
   float slope=r.y/max(.12,r.z);
   float t=q.y+travel*r.y;
   float spreadAtStair=.058+.042*travel;
   float lip=liftSoft(t-.19,spreadAtStair)+
      liftSoft(t+.267*slope-.333,spreadAtStair+.011)+
      liftSoft(t+.545*slope-.472,spreadAtStair+.023)+
      liftSoft(t+.827*slope-.62,spreadAtStair+.035);
   float landing=liftSoft(t+1.36*slope-.62,spreadAtStair+.17);
   float opening=stair*(1.-smoothstep(1.13,1.58,abs(p.x+r.x*travel)));
   env+=opening*(vec3(.47,.293,.116)*lamps*lip+
       skyLight*(1.36*landing+.39*smoothstep(.18,.6,t)));
   env+=.56*min(survey,vec3(1.42));
 }
 // On the white inner ramp the earlier contact bake intersects the
 // raised sheet. Compute the occlusion of the folded edge in metres.
 if(!alloy&&albedo.r>.89&&q.z>.27&&q.y>1.16){
    float clear=smoothstep(1.21,1.296,q.y);
    float shadow=.57+.41*clear;
    return shadow*(albedo*diffuse+env*(.034+.12*fresnel))+.042*scene;
 }
 if(alloy){
   vec3 spec=env*mix(albedo,vec3(.91),.12+.77*fresnel);
   return scene*.085+visibility*(spec*(.81+.045*grain)+diffuse*albedo*.28);
 }
 vec3 coat=env*(face?.148+.253*fresnel:.046+.39*fresnel);
 vec3 body=albedo*diffuse*(.98+.023*grain)*(.68+.32*smoothstep(.0,.018,edge));
 return scene*(face?.22:.34)+visibility*(body*(face?.59:.71)+coat);
}
`
