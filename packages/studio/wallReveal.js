import {Mesh, MeshDepthMaterial, DoubleSide, CustomBlending, NoBlending,
        OneFactor, SrcAlphaFactor, OneMinusSrcAlphaFactor, EqualDepth, LessEqualDepth} from './vendor/three.module.js'

// A section is tied to the displayed bearing. No history, timer or angle wrap
// to unwind when the operator changes direction. The near walls have cleared
// at the original home bearing (-.61 radians). Zero normals belong to the floor.
// Event plans on one storey use the same section as an exploded stack.
// Stacking affects the camera fit, never how the eye passes a wall.
export function smoothSections(mode){
 return mode==='event'||mode==='building'
}

export function revealAt(facing){
 return Math.min(1,Math.max(0,(.56-facing)/.48))
}

// The cornice recedes first. A broad feather keeps the sill grounded until
// the interior comes through, with a level tangent at both ends. Apply after
// the map's alpha test so the printed portraits and curtains fade in register.
export function sectionShader(material,shader){
 shader.uniforms.wallReveal=material.userData.wallReveal??={value:1}
 shader.fragmentShader='uniform float wallReveal;\n'+shader.fragmentShader.replace(
   '#include <opaque_fragment>',`#include <opaque_fragment>
   float wallLevel=clamp((q.y-floorY)/max(.1,heightLimit),0.,1.);
   gl_FragColor.a=smoothstep(0.,.70,wallReveal-.30*wallLevel);`)
}

// First establish the nearest architectural surface over the completed room.
// Then blend only its colour, once, even for double-sided mouldings, frames
// and glass. The mask shares its parent's live geometry, including the pleats.
// It lives only on colour layer 4 and never participates in lighting or picks.
const plain=new MeshDepthMaterial({side:DoubleSide,colorWrite:false})
const printed=new WeakMap()
function maskFor(mesh){
 const {map,alphaTest}=mesh.material
 let depth=plain
 if(map&&alphaTest){
   depth=printed.get(map)
   if(!depth){
     depth=new MeshDepthMaterial({side:DoubleSide,colorWrite:false,alphaTest,map})
     printed.set(map,depth)
   }
 }
 const mask=new Mesh(mesh.geometry,depth)
 mask.layers.set(4)
 mask.renderOrder=10
 mask.visible=false
 mask.matrixAutoUpdate=false
 mesh.add(mask)
 return mask
}

const cached=new WeakMap()
export function prepareSections(form){
 let panels=cached.get(form)
 if(panels)return panels
 panels=[]
 for(const mesh of form.children){
    const out=mesh.userData.wall
    if(!out||!out[0]&&!out[1])continue
    const reveal=mesh.material.userData.wallReveal??={value:1}
    panels.push({mesh,out,reveal,mask:maskFor(mesh)})
 }
 cached.set(form,panels)
 return panels
}

export function updateSections(form,yaw,inside,smooth,front=null,section=null){
 const sx=Math.sin(yaw),cz=Math.cos(yaw)
 let changed=false
 for(const {mesh,out,reveal,mask} of prepareSections(form)){
   const facing=out[0]*sx+out[1]*cz
   // Feather each near wall during a turn. Keep the narrower room reveal
   // so the far joinery stays opaque in a three-quarter view.
   const sweep=Math.min(1,Math.max(0,(.405-facing)/.16))
   const edge=sweep*sweep*(3-2*sweep)
   const cut=inside&&!section?1:smooth?revealAt(facing):edge
   const value=section?section(out,cut):cut
   const t=out[1]===1&&front!==null?Math.max(value,front):value
   const on=t>0,partial=on&&t<1
   reveal.value=t
   if(partial!==mask.visible){
     mask.visible=partial
     mesh.renderOrder=partial?11:0
     const m=mesh.material
     m.depthFunc=partial?EqualDepth:LessEqualDepth
     m.depthWrite=!partial
     m.blending=partial?CustomBlending:NoBlending
     m.blendSrc=SrcAlphaFactor
     m.blendDst=OneMinusSrcAlphaFactor
     m.blendSrcAlpha=OneFactor
     m.blendDstAlpha=OneMinusSrcAlphaFactor
   }
   if(mesh.userData.exposed!==on){
     mesh.userData.exposed=on
     // The sun still sees both layers, even when the eye sees no wall.
     mesh.layers.mask=on?5:8
     changed=true
   }
 }
 return changed
}

// Keep a leader on the left rim of the projected floor. The leftmost vertex
// jumps to the far end of an edge at a cardinal view. Trace the mid-height
// of the silhouette instead, bridging the small notches at the entry.
export function floorLeader(points){
 let top=Infinity,bottom=-Infinity
 for(const [,y] of points){top=Math.min(top,y);bottom=Math.max(bottom,y)}
 const y=(top+bottom)*.5
 let x=Infinity
 for(const [a,b] of points){
   if(b===y)x=Math.min(x,a)
   if(b>=y)continue
   for(const [c,d] of points)if(d>y)x=Math.min(x,a+(c-a)*((y-b)/(d-b)))
 }
 return [x,y]
}

// A single highest corner is ambiguous when an edge faces the eye.
// Ease the anchor along the upper silhouette as a pair of corners level
// out. Intersect the projected hull at that x so the dot rests on the rim.
export function eventLeader(points){
 let top=Infinity,bottom=-Infinity
 for(const [,y] of points){top=Math.min(top,y);bottom=Math.max(bottom,y)}
 const reach=Math.max(12,(bottom-top)*.17)
 let sum=0,weight=0
 for(const [x,y] of points){
   const w=Math.exp((top-y)/reach)
   sum+=w*x;weight+=w
 }
 const x=sum/weight
 let y=Infinity
 for(const [a,b] of points){
   if(a===x)y=Math.min(y,b)
   if(a>=x)continue
   for(const [c,d] of points)if(c>x)y=Math.min(y,b+(d-b)*((x-a)/(c-a)))
 }
 return [x,Number.isFinite(y)?y:top]
}
