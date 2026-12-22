import * as T from './vendor/three.module.js'

// The leaves on the intermediate landing terminate the entrance sightline.
// Map the rectified photograph continuously across the existing modelled
// fields. Elevation faces -Z, with the centre seam at x = -25 mm.
export const doorShader=`
uniform sampler2D landingLeaf;
uniform bool landingReady;
void dressDoor(vec3 P, vec3 n, inout vec3 ink, inout float roughness) {
 vec2 plane=vec2(-P.x-.025,P.y);
 float x=abs(plane.x);
 float relief=11.713-P.z;
 if(!landingReady||x>.961||P.y< -1.745||P.y>.9001||relief< -.005||relief>.207)return;
 bool leaf=x<.7475&&P.y<.686;
 // Respect the physical handles and the door closers, whose reflections
 // should move with the viewer. The scan of the pulls has been removed.
 if(leaf&&((x<.139&&abs(P.y+.694)<.158&&relief>.098)||
           (P.y>.466&&relief>.082))){
    ink=vec3(.681,.381,.121)*(.82+.18*clamp(n.y*.5+.5,0.,1.));
    roughness=.227;
    return;
 }
 vec2 uv=(plane-vec2(-.96,-1.745))/vec2(1.92,2.645);
 vec3 finishPhoto=texture2D(landingLeaf,uv).rgb;
 bool shoe=leaf&&P.y< -1.5715&&P.y>= -1.729&&x>.031&&x<.721;
 float front=smoothstep(.12,.8,-n.z);
 float level=dot(finishPhoto,vec3(.2126,.7152,.0722));
 ink=mix(ink,finishPhoto*(leaf?1.18:1.38),mix(.36,.966,front));
 roughness=shoe?.31:leaf?clamp(.34-.37*level,.214,.34):.391;
}
`

let loaded
export function loadDoor(){
 if(!loaded)loaded=new T.TextureLoader().loadAsync(new URL('./assets/stair-landing.jpg',import.meta.url).href).then(texture=>{
  texture.colorSpace=T.SRGBColorSpace
  texture.anisotropy=4
  return {landingLeaf:{value:texture},landingReady:{value:true}}
 }).catch(error=>{
  loaded=undefined
  console.warn('Landing veneer unavailable. Keeping the modelled finish.',error)
  return {landingLeaf:{value:null},landingReady:{value:false}}
 })
 return loaded
}

