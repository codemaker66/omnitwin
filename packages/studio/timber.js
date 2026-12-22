import * as T from './vendor/three.module.js'
import {file} from './atelier.js'

// CC0, Poly Haven. Oak Veneer 01 by Jenelle van Heerden (1.8 m).
// Dark Wood by Dimitrios Savva, Dario Barresi and Rico Cilliers (2 m).
// Linear packed maps, each with roughness, de-lit grain and pore slope.
// Single in-flight request shared by repeated visits to the same Studio.
let cached
export function loadTimber(){
 if(!cached){
   const read=async id=>{
     const tex=await new T.TextureLoader().loadAsync(file('entrance-'+id+'.jpg'))
     tex.wrapS=tex.wrapT=T.RepeatWrapping
     tex.colorSpace=T.NoColorSpace
     tex.anisotropy=8
     return tex
   }
   cached=Promise.allSettled([read('oak'),read('mahogany'),new T.TextureLoader().loadAsync(file('ray-oak.png')).then(tex=>{
     tex.wrapS=tex.wrapT=T.MirroredRepeatWrapping
     tex.anisotropy=8
     tex.colorSpace=T.SRGBColorSpace
     return tex
   })]).then(maps=>{
     if(maps.some(m=>m.status==='rejected')){
       for(const m of maps)if(m.status==='fulfilled')m.value.dispose()
       cached=null
       console.warn('Joinery detail unavailable. Using the survey colours.')
       return {jOak:{value:null},jDark:{value:null},jRay:{value:null},jLoaded:{value:false}}
     }
     return {jOak:{value:maps[0].value},jDark:{value:maps[1].value},jRay:{value:maps[2].value},jLoaded:{value:true}}
   })
 }
 return cached
}
export const timberShader=`
uniform sampler2D jOak,jDark,jRay;
uniform bool jLoaded;
float jRand(float n){
 vec3 p=fract(n*vec3(.1031,.11369,.13787));
 p+=dot(p,p.yzx+19.19);
 return fract((p.x+p.y)*p.z);
}
// The 20 fitted bays on the bench elevation run along -Z. The
// opposite elevation has two five-bay runs interrupted by the doors.
float jIndex(vec3 p){
 if(p.x<0.)return floor((5.36-p.z)*(20./10.71));
 if(p.z< -2.966)return 51.+floor((p.z+5.348)*(5./2.382));
 if(p.z>=3.09)return 61.+floor((p.z-3.09)*(5./2.254));
 return p.z>0.?77.:74.;
}
void applyJoinery(vec3 p,float k,bool printed,inout vec3 ink,
                  inout vec3 n,inout float polish,inout float roughness){
 vec3 dx=dFdx(p),dy=dFdy(p);
 bool metal=k==3.||k==9.;
 bool wall=k==0.&&!printed;
 bool timber=k==1.||k==2.;
 if(!jLoaded||(!timber&&!metal&&!wall))return;
 bool crossWall=abs(n.z)>abs(n.x);
 vec3 across=crossWall?vec3(1.,0.,0.):vec3(0.,0.,1.);
 vec3 up=vec3(0.,1.,0.);
 bool rail=k==2.;
 bool levelFace=abs(n.y)>.76;
 vec3 U=rail?up:across,V=rail?across:up;
 if(levelFace){
   V=abs(p.x)>1.?vec3(0.,0.,1.):vec3(1.,0.,0.);
   U=V.z>.5?vec3(1.,0.,0.):vec3(0.,0.,1.);
 }
 float h=p.y+3.645,x=abs(p.x);
 bool vestibule=p.z<5.44&&p.y<0.;
 bool side=vestibule&&x>1.573&&x<1.676&&p.z> -5.32&&p.z<5.344;
 bool panel=side&&printed&&k==1.&&h>.17&&h<2.17;
 bool bench=vestibule&&p.x< -1.015&&p.x> -1.61&&h<1.118;
 // Leave the mapped books, drawings, leather and image inserts intact.
 if(printed&&!panel)return;
 bool dark=bench||!vestibule;
 float index=side&&!rail?jIndex(p):0.;
 float offset=jRand(index+8.4);
 vec2 st=vec2(dot(p,U),dot(p,V));
 vec2 du=vec2(dot(dx,U),dot(dx,V));
 vec2 dv=vec2(dot(dy,U),dot(dy,V));
 // Brush marks are deliberately confined to thin reflected highlights.
 vec2 scale=metal?vec2(7.8,.87):wall?vec2(1.64):vec2(dark?.5:.55556);
 vec2 uv=st*scale+vec2(.287,.186);
 if(timber){
   if(panel)uv+=vec2(.642*offset,jRand(index+16.2));
   else if(rail)uv+=vec2(.431,.865);
   else uv+=vec2(.059*p.x,.431*p.x);
 }
 vec3 grain;
 if(dark||wall||metal){
   grain=textureGrad(jDark,uv,du*scale,dv*scale).rgb;
 }else{
   grain=textureGrad(jOak,uv,du*scale,dv*scale).rgb;
 }
 vec3 micro=clamp((grain-vec3(128./255.))*7.5,vec3(-2.45),vec3(2.45));
 vec3 slope=U-n*dot(U,n);
 if(metal){
   n=normalize(n+slope*(.004*micro.z));
   roughness=clamp((k==3.?.231:.325)+.049*micro.r,.15,.47);
   polish*=clamp(1.-.118*micro.r,.73,1.32);
   return;
 }
 // Suppress broad figure on the limework, retaining only fine relief.
 if(wall){
   n=normalize(n+.005*slope*micro.z);
   roughness=.732+.04*micro.r;
   return;
 }
 float value=micro.g;
 float detail=panel?.171:dark?.208:.16;
 vec3 fibre=exp2(vec3(.89,1.04,1.16)*value*detail);
 if(vestibule){
   // Temper yellow in the scan and restrain the contrast of the beads.
   float honey=smoothstep(.11,.38,ink.r);
   ink*=mix(vec3(.952,.967,.989),vec3(.789,.72,.792),honey);
   if(panel){
     vec3 field=vec3(.317,.144,.045)*(1.+.12*(offset-.5));
     ink=mix(ink,field,.694);
   }
   ink*=.81+.19*smoothstep(.016,.166,h);
 }
 
 if(!dark){
   // Marry the restored fleck figure to physical oak pores. The fields
   // have their own cut and the rails follow the grain along the wall.
   vec2 cut=vec2(.931,.802);
   vec2 pos=st*cut+vec2(.267,.538);
   if(!rail)pos+=vec2(offset*.93,jRand(index+4.1));
   vec3 sheen=textureGrad(jRay,pos,du*cut,dv*cut).rgb;
   float ribbon=clamp(dot(sheen,vec3(.28,1.6,.3))+.44,.46,1.82);
   ink*=vec3(.85,.759,.572)*pow(ribbon,panel?1.16:.764);
   value+=.4*(ribbon-1.);
 }
 ink*=fibre;

 n=normalize(n+slope*micro.z*(dark?.014:.019));
 roughness=clamp((dark?.226:.251)+micro.r*.042-value*.014,.204,.47);
 polish=(dark?.855:.74)*clamp(1.-.099*micro.r+.046*value,.69,1.29);
}
`

