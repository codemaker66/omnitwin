// The clock changes uniforms only. Compile one variable-length loop instead
// of asking the graphics driver to inline every opening in the building.
// Per window in survey metres: centre XYZ, outward normal XZ, half width,
// half height, and transmittance for the internal openings.
const plan={
 'grand-hall':[-9.035,-4.915,-.025,4.865,8.985].map((x,i)=>[x,i%2?2.1:2.92,-5.39,0,-1,i%2?.58:1.186,i%2?1.15:2]),
 saloon:[-1,0,1].map(i=>[7.126,2.98,12.462+i*2.575,-1,0,.787,2.06]),
 reception:[-4.045,-6.265,-8.485,-10.705].map(x=>[x,-1.12,18.764,0,1,.799,.79]),
 'robert-adam':[[4.86,1.28],[8.9565,1.41],[13.401,1.027]].map(([x,w])=>[x,-2.05,-6.47,0,-1,w,1.1]),
 north:[[-11.202,8.97,3.3765,-1,0,.835,.68],[-11.187,8.97,-3.5365,-1,0,.838,.68],[-9.05,8.43,-6.311,0,-1,1.33,.58]],
 south:[[11.167,9.045,-3.461,1,0,.835,.595],[11.157,8.95,3.501,1,0,.838,.69],[9.035,8.41,-6.196,0,-1,1.33,.58]],
 lady:[[-4,3.5,18.669,0,1,.588,1.32]],
 deacon:[[-11.136,3.5,18.689,0,1,.57,1.32],[-13.426,3.5,18.689,0,1,.57,1.32],[-13.253,3.45,12.537,0,-1,.58,1.4,.32]],
 foyer:[[.225,-2.008,-6.06,0,-1,.866,1.23]],
 stairs:[[-3.169,2.58,9.774,-1,0,1.147,.954,.42]]
}
const packed=new Map()
export function panes(id){
 if(packed.has(id))return packed.get(id)
 const rows=plan[id]||[],centres=new Float32Array(20),faces=new Float32Array(20)
 for(const [i,[x,y,z,nx,nz,w,h,t=1]] of rows.entries()){
   centres.set([x,y,z,t],4*i);faces.set([nx,nz,w,h],4*i)
 }
 const values={paneCount:{value:rows.length},panePosition:{value:centres},paneFace:{value:faces}}
 packed.set(id,values)
 return values
}
// Window aperture transfer in world metres. Beam is attenuated separately
// from sky fill. The camera can cut a wall away without removing its effect.
export const apertures=`
uniform float openings[5];
uniform int paneCount;
uniform vec4 panePosition[5],paneFace[5];
uniform float horizon[5],skyView[5];
uniform float amber,moon,sunLevel;
uniform vec3 skyRadiance,beam,sourceDir;
float averageOpening(){
 if(zone==1.)return (openings[0]+openings[1]+openings[2]+openings[3]+openings[4])*.2;
 if(zone==3.)return .21+.1975*(openings[0]+openings[1]+openings[2]+openings[3]);
 if(zone==7.)return openings[0];
 if(zone==8.)return .44*(openings[0]+openings[1])+.12*openings[2];
 if(zone==5.||zone==6.)return .33333*(openings[0]+openings[1]+openings[2]);
 return 1.;
}
// Line from the receiving point toward the local celestial light. Evaluate
// the silhouette at the intersection with the actual plane of the window.
vec3 aperture(vec3 p,vec3 n,vec3 centre,vec3 outward,vec2 halfSize,float lift,float access,float skyFraction,inout float direct){
 vec3 v=centre-p;
 float depth=dot(v,outward);
 if(depth<-.06)return vec3(0.);
 float dist=length(v);
 float solidAngle=1.-exp(-5.6*halfSize.x*halfSize.y/(1.+dist*dist));
 vec3 toWindow=v/max(.001,dist);
 float facing=max(0.,dot(n,toWindow));
 float diffusion=zone==3.?.20+.80*lift:.025+.975*lift;
 // Use the half-visible sky as the reference and retain indirect light from masonry.
 vec3 bounce=skyRadiance*(.36+1.28*skyFraction)*diffusion*solidAngle*(.16+.94*facing)*sqrt(.25+.75*max(0.,dot(outward,toWindow)));
 float cosine=dot(sourceDir,outward);
 if(cosine<.035||access<.005||sourceDir.y<.0005||lift<.005)return bounce;
 float path=depth/cosine;
 vec3 offset=sourceDir*path-v;
 vec2 uv=vec2(dot(offset,vec3(outward.z,0.,-outward.x)),offset.y);
 float roller=zone==5.||zone==6.?1.:0.;
 vec2 box=halfSize;
 // Roller lifts from the sill. Paired drapes gather towards either edge.
 if(roller>.5){uv.y+=box.y*(1.-lift);box.y*=lift;}else box.x*=lift;
 if(zone==1.){
   float fall=clamp(((halfSize.x>1.?5.1:3.25)-centre.y-uv.y)/(halfSize.x>1.?3.73:1.935),0.,1.);
   box.x=max(.0,lift*(halfSize.x>1.?1.:.414)*fall*(.6+.4*fall)-.019*(1.-lift));
 }
 // Projected penumbra is narrow at the sill. As distance increases,
 // blend the window bars toward their mean coverage instead of widening
 // the opaque centre into black stripes.
 float pen=.005+(zone==1.?.0038:.0065)*abs(path)/max(.42,cosine);
 vec2 edge=abs(uv)-box;
 float sd=max(edge.x,edge.y);
 if((zone==1.&&halfSize.x>1.)||zone==2.)sd=max(sd,length(vec2(uv.x,max(0.,uv.y-halfSize.y+halfSize.x)))-halfSize.x);
 float visible=1.-smoothstep(-pen,pen,sd);
 if(zone==1.&&lift>.001){
    // Diffuse return on the boards from the bright aperture. Respect
    // each curtain, the exterior obstruction and the changing sun.
    float spill=max(0.,sd);
    bounce+=skyRadiance*lift*access*max(0.,n.y)*exp(-spill*spill*3.1)
            *smoothstep(.02,.28,cosine)*vec3(.44,.66,.992);
 }
 float bars=smoothstep(.011,.052+pen,abs(uv.x));
 if(zone==1.||zone==2.){
   vec2 grid=abs(fract((uv+halfSize)*vec2(2.04,1.84))-.5);
   float ratio=smoothstep(.035,.19,pen);
   bars*=mix(smoothstep(zone==1.?.020:.008,.046+pen*.33,min(grid.x,grid.y)),.892,ratio);
 }
 if(zone==3.)bars*=smoothstep(.014,.049+pen,abs(uv.y+.38));
 float incidence=max(0.,dot(n,sourceDir));
 direct+=visible*access*incidence*(zone==1.?.002+.998*bars:.16+.84*bars)*smoothstep(.035,.29,cosine)*2.52;
 return bounce;
}
vec3 windowKey=vec3(0.);
vec3 lightStudy(vec3 p,vec3 n,float ao){
 float direct=0.;
 if(zone==4.&&p.z>=5.)return vec3(0.);
 vec3 lit=vec3(0.);
 for(int i=0;i<paneCount;i++){
   vec4 c=panePosition[i],f=paneFace[i];
   float access=c.w<1.?0.:horizon[i];
   lit+=c.w*aperture(p,n,c.xyz,vec3(f.x,0.,f.y),f.zw,openings[i],access,skyView[i],direct);
   if(zone==3.){
     vec3 v=c.xyz-p;
     float veil=(.06+.20*(1.-openings[i]))/(1.+dot(v,v)*.18);
     lit+=(skyRadiance+vec3(.76,.49,.20)*amber)*veil;
   }
 }
 if(direct>.0001){
    float cover=cloudVisibility(p,solarDir,climate,windTime);
    float trans=solarVisibility(p,n)*aoMicro(ao,max(0.,dot(n,sourceDir)));
    if(trans>.01)trans*=screenContact(p,sourceDir);
    vec3 admitted=beam*(direct*cover*trans);
    windowKey=admitted*(1.24/max(.12,dot(n,sourceDir)));
    lit+=admitted*(zone==1.?mix(vec3(1.),vec3(92.,120.,188.),sunLevel):vec3(1.));
 }
 return lit;
}
// Local pools from the opal wall lights at a measured mounting height of 2 m.
float falloff(vec3 p,vec2 location){
 vec3 r=vec3(location.x,-.914,location.y)-p;
 float d=dot(r,r);
 return 1./(.25+d*(1.+d*.21));
}
float sconces(vec3 p){
 return falloff(p,vec2(-11.02,7.619))+falloff(p,vec2(-11.02,11.119))+
  falloff(p,vec2(-11.91,14.263))+falloff(p,vec2(-11.91,16.913))+
  falloff(p,vec2(-2.675,17.597))+falloff(p,vec2(-2.735,13.547))+
  falloff(p,vec2(-4.12,9.997))+falloff(p,vec2(-4.12,7.097))+
  falloff(p,vec2(-6.605,6.64));
}
`
