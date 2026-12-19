import * as T from './vendor/three.module.js'
import {roomSketch,openings} from './roomSketch.js'
import {fixtures} from './fixtures.js'
import {roomElevation} from './roomElevation.js'
import {clayStair} from './clayStair.js'

// Measured clear fields in the X,Z survey, in metres. Use the actual
// chamber, not the outside bounds of the adjoining passages. In particular,
// the Robert Adam Room has a dogleg and the foyer narrows at the doors.
// Centre X, centre Z, length along the floor, width across it, baseline.
const along=-Math.PI/2
const plates={
  'grand-hall':[0,0,13.75,3.67,0],saloon:[10.86,12.5,9.5,2.31,along],
  reception:[-7.23,12.55,9.05,3.69,along],'robert-adam':[8.83,.1,8.52,3.39,0],
  north:[-8.14,-.15,8.71,2.21,along],south:[8.19,.03,8.59,2.15,along],
  foyer:[.01,.12,8.42,1.87,along],stairs:[-.025,9.88,5.42,1.61,0],
  // The Convener rooms read across the plan from the Grand Hall.
  // Centre the larger title clear of the recess along the west wall.
  lady:[-4.32,16.32,3.53,2.96,0],deacon:[-12.15,15.61,4.16,3.49,0],
  kitchen:[-13.413,2.92,5.52,1.53,along],'service-elevator':[-13.266,10.405,3.09,1.946,0],
  // First-floor Library beside the service elevator, centred inside
  // the notched outline at X −11.328…−6.175 and Z 8.532…12.337.
  library:[-8.7515,10.4345,4.28,1.52,0],
  // The same shaft appears beside the rear stair on all three survey sheets.
  // Keep the lettering inside its 1.731 × 1.206 m outline.
  lift:[3.9515,14.848,1.58,.94,0]
}
// These inscriptions label the floor without adding selectable rooms.
// The venue identifies the field beside F.10 as the Library.
const annotations=[
  {id:'kitchen',name:'Kitchen',level:1,annotation:true},
  {id:'service-elevator',name:'Service elevator',level:1,annotation:true},
  {id:'library',name:'Library',level:1,annotation:true},
  ...[0,1,2].map(level=>({id:'lift',name:'Lift',level,annotation:true}))
]

// Stair 5 on the first floor runs from the Hall entrance to the rear wall.
// The full F.16 landing also contains the west corridor. Keep it in the
// building model, outside the stair drawing and its pointer target.
export const upperStairOutline=[[2.945,6.443],[-2.995,6.443],[-2.995,11.713],[2.945,11.713]]
// On the first floor the flat landing carries the inscription. Leave
// both fans of winders and the run between them entirely clear.
const landingPlate=[-.025,(6.443+8.153)/2,5.42,1.61,0]
const plateFor=(id,upper)=>upper?landingPlate:plates[id]
const clamp=T.MathUtils.clamp
const vec=()=>new T.Vector3()
function canvas(w,h){
  const c=document.createElement('canvas')
  c.width=w;c.height=h
  return c.getContext('2d')
}

// The same semibold face carries every floor inscription. Keep a full name
// on one line where it fits. Only the Room suffix takes the small, spaced line.
function typeScale(id){
  if(id==='service-elevator'||id==='lift')return .94
  if(id==='kitchen'||id==='library')return .76
  return id==='deacon'||id==='lady'?.84:id==='stairs'?.70:.58
}
function paint(ctx,d,hot){
  const {id,name}=d
  const compact=id==='deacon'||id==='lady'
  const pair=id==='service-elevator'
  const room=name.endsWith(' Room')
  const title=room?name.slice(0,-5):name
  const lines=(compact||pair?title.split(' '):[title]).map(s=>s.toLocaleUpperCase('en-GB'))
  const main=lines.length-1
  if(room)lines.push('ROOM')
  // The Grand Hall has a lower camera. Its sideways titles need extra
  // cap height. The Saloon runs into the depth of that view already.
  // These proportions stay fixed to the plan during orbit.
  const aspect=compact||pair||id==='stairs'?1.2:1
  const {width:w,height}=ctx.canvas
  const h=height/aspect
  ctx.clearRect(0,0,w,height)
  ctx.save()
  const proportion=typeScale(id)
  ctx.translate(w/2,height/2)
  ctx.scale(proportion,aspect*proportion)
  ctx.translate(-w/2,-h/2)
  ctx.textAlign='left';ctx.textBaseline='alphabetic';ctx.lineJoin='round'
  const band=h*(.899-.039*(lines.length-1))/lines.length
  function setSize(px,text){
    ctx.font='600 '+px+'px Inter, Arial, sans-serif'
    ctx.letterSpacing=px*(text==='ROOM' ? .21 : .074)+'px'
  }
  const sizes=lines.map(text=>{
    setSize(200,text)
    const m=ctx.measureText(text)
    const width=m.actualBoundingBoxLeft+m.actualBoundingBoxRight||m.width
    return 200*Math.min(w*.926/width,band/(m.actualBoundingBoxAscent+m.actualBoundingBoxDescent))
  })
  for(const [i,text] of lines.entries()){
    const scale=pair||i===main ? 1 : (i<main ? 1.12 : .72)
    const size=Math.min(sizes[i],sizes[main]*scale)
    setSize(size,text)
    const m=ctx.measureText(text)
    let center=h/2
    if(pair)center=h*(i===0 ? .345 : .655)
    else if(compact)center=h*[.071,.379,.68][i]+band/2
    else if(room)center=h*(i===0 ? .317 : .765)
    const left=m.actualBoundingBoxLeft??0,right=m.actualBoundingBoxRight??m.width
    const x=(w+left-right)/2
    const y=center+(m.actualBoundingBoxAscent-m.actualBoundingBoxDescent)/2
    const ink=ctx.createLinearGradient(w*.5,y-m.actualBoundingBoxAscent,w*.5+size*.044,y+m.actualBoundingBoxDescent)
    ink.addColorStop(0,hot?'#c41d22':'#a11820')
    ink.addColorStop(1,hot?'#ad121a':'#861019')
    ctx.shadowColor='rgba(255,249,233,.97)'
    ctx.shadowBlur=Math.max(2,size*.08)
    ctx.shadowOffsetY=Math.max(1,size*.023)
    ctx.fillStyle=ink
    ctx.fillText(text,x,y)
  }
  ctx.restore()
}

function print(ctx,w,h,x,y,z,order){
  const texture=new T.CanvasTexture(ctx.canvas)
  texture.colorSpace=T.SRGBColorSpace;texture.anisotropy=8
  const mesh=new T.Mesh(new T.PlaneGeometry(w,h).rotateX(-Math.PI/2),
    new T.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false,toneMapped:false}))
  mesh.layers.set(4);mesh.position.set(x,y,z);mesh.renderOrder=order
  return mesh
}

// A single, clipped parchment wash sits behind the floor engraving. Cast the
// amber pools from real lamp and doorway centres once per hoverable room.
function stone(d,outline,w,h,x,z,sx,sz){
  const ctx=canvas(w,h)
  ctx.setTransform(sx,0,0,sz,-x*sx,-z*sz)
  ctx.clip(outline)
  const base=ctx.createLinearGradient(x,z,x+w/sx,z+h/sz)
  base.addColorStop(0,'#d7a566');base.addColorStop(.59,'#ffebc2');base.addColorStop(1,'#eab574')
  ctx.fillStyle=base;ctx.fillRect(x,z,w/sx,h/sz)
  function pool(px,pz,rx,rz,intensity){
    ctx.save()
    ctx.translate(px,pz)
    ctx.scale(rx,rz)
    const light=ctx.createRadialGradient(0,0,0,0,0,1)
    light.addColorStop(0,'rgba(255,255,225,.94)')
    light.addColorStop(.25,'rgba(255,225,148,.74)')
    light.addColorStop(.62,'rgba(249,193,103,.28)')
    light.addColorStop(1,'rgba(176,129,87,0)')
    ctx.globalAlpha=intensity
    ctx.fillStyle=light;ctx.fillRect(-1,-1,2,2)
    ctx.restore()
  }
  for(const {p:[a,,b],n,kind,initial} of fixtures[d.id]||[]){
    if(kind==='cove'||initial===0)continue
    if(kind==='pendant')pool(a,b,2.05,1.83,.91)
    else pool(a+n[0]*.42,b+n[2]*.42,.93,1.02,.82)
  }
  // Raking light across the threshold is elongated along the entry axis.
  for(const [side,a,b,span,kind] of openings[d.id]||[]){
    if(!['door','reverse','pair'].includes(kind))continue
    const dx=side==='W'?1:side==='E'?-1:0,dz=side==='N'?1:side==='S'?-1:0
    const size=span*.58
    pool(a+dx*.65,b+dz*.65,dx?2.08:size,dz?2.08:size,.46)
  }
  return ctx.canvas
}

function drawing(d,y,upper){
  const xx=d.path.map(p=>p[0]),zz=d.path.map(p=>p[1])
  const x=Math.min(...xx),z=Math.min(...zz),w=Math.max(...xx)-x,h=Math.max(...zz)-z
  const ppm=Math.min(92,896/Math.max(w,h))
  const ctx=canvas(Math.ceil(ppm*w),Math.ceil(ppm*h))
  const sx=ctx.canvas.width/w,sz=ctx.canvas.height/h
  const sheet=new T.Group(),floor=print(ctx,w,h,x+w/2,y,z+h/2,30)
  const elevation=roomElevation(d,y,upper)
  sheet.name=d.name+' working drawing'
  sheet.add(floor,elevation.mesh)
  const outline=new Path2D()
  d.path.forEach(([u,v],i)=>i?outline.lineTo(u,v):outline.moveTo(u,v));outline.closePath()
  const draw=roomSketch(d)
  const parchment=stone(d,outline,ctx.canvas.width,ctx.canvas.height,x,z,sx,sz)
  const [cx,cz,width,height,axis]=plateFor(d.id,upper)
  // Rasterise the engraving once. Reveal the cached pigment in plan
  // space so neither the floor nor its mip chain needs per-frame uploads.
  ctx.save()
  ctx.setTransform(sx,0,0,sz,-x*sx,-z*sz)
  ctx.clip(outline)
  draw(ctx,1)
  // Knock back the hatching beneath the ink without a rectangular plaque.
  ctx.translate(cx,cz)
  ctx.rotate(-axis)
  ctx.scale(width*.73,height*.91)
  const mask=ctx.createRadialGradient(0,0,0,0,0,1)
  mask.addColorStop(0,'rgba(0,0,0,.95)');mask.addColorStop(.62,'rgba(0,0,0,.85)')
  mask.addColorStop(1,'rgba(0,0,0,0)')
  ctx.globalCompositeOperation='destination-out';ctx.fillStyle=mask;ctx.fillRect(-1,-1,2,2)
  ctx.restore()
  ctx.save()
  ctx.globalCompositeOperation='destination-over'
  ctx.globalAlpha=.79
  ctx.drawImage(parchment,0,0)
  ctx.restore()
  const phase=elevation.mesh.material.uniforms.progress
  floor.material.onBeforeCompile=shader=>{
    shader.uniforms.inkAge=phase
    shader.fragmentShader='uniform float inkAge;\n'+shader.fragmentShader.replace(
      '#include <map_fragment>',`#include <map_fragment>
      float sweep=.042+.175*vMapUv.x+.211*(1.-vMapUv.y);
      float stain=smoothstep(0.,.176,inkAge-sweep);
      diffuseColor.a*=stain;
      diffuseColor.rgb+=vec3(.48,.235,.065)*4.*stain*(1.-stain);`)
  }
  function reveal(t){
    elevation.advance(.61*t+.39*T.MathUtils.smoothstep(t,0,1))
  }
  function opacity(amount){
    floor.material.opacity=amount
    elevation.mesh.material.uniforms.strength.value=amount
  }
  return {sheet,reveal,opacity,drawnAt:elevation.drawnAt,elevation:elevation.mesh}
}

// At the end of a pull-back, fit the surveyed storey in the available
// viewport. Preserve the normal cursor-centred zoom at working distances.
export const mapLimit=.4
export function releaseAnchor(pose,from){
  // When pulling back into the overview, let the floor recenter gently.
  // Manual pan is still 1:1 even at the map limit.
  if(pose.zoom>=from||pose.zoom>=.93)return
  const retain=(1-mapExtent(pose.zoom))/Math.max(1e-8,1-mapExtent(from))
  pose.dx*=retain;pose.dy*=retain
}
export function mapExtent(zoom){
  return 1-T.MathUtils.smoothstep(zoom,mapLimit,.93)
}
export function fitStorey(loop,y,cam,rect,vx,vy,mid,scale,t,zoom){
  const full=rect.clone(),v=vec(),p=new T.Vector2()
  for(const [x,z] of loop){
    v.set(x,y,z).applyMatrix4(cam.matrixWorldInverse)
    full.expandByPoint(p.set(-v.x/v.z,-v.y/v.z))
  }
  const box=full.getSize(p)
  const fit=Math.min(.94*vx/box.x,.94*vy/box.y,scale*.9)
  mid.lerp(full.getCenter(p),t)
  // Maintain a monotonic scale on either side of the normal zoom limit.
  // Match the working lens speed where the room starts to open out.
  // Approach the storey fit without a sudden change in wheel sensitivity.
  const u=clamp((zoom-mapLimit)/(.93-mapLimit),0,1)
  const slope=Math.min(2.2,(.93-mapLimit)*scale/(.93*scale-fit))
  return T.MathUtils.lerp(fit,.93*scale,u+(1-slope)*u**6*(1-u))
}

// Intersect the same polygon as the print, then reject routes through the
// active room. The slab, furniture, chandeliers and curtains own those rays.
function behindRoom(ray,d,y,includes){
  const {origin:o,direction:v}=ray
  const start=ray.at(Math.max(0,(d.ceiling-o.y)/v.y),vec())
  const end=ray.at((y-o.y)/v.y,vec())
  if(includes(start,d.path)||includes(end,d.path))return true
  const dx=end.x-start.x,dz=end.z-start.z
  for(let i=0,j=d.path.length-1;i<d.path.length;j=i++){
    const [x,z]=d.path[j],[xx,zz]=d.path[i],ex=xx-x,ez=zz-z
    const det=dx*ez-dz*ex
    if(Math.abs(det)<1e-9)continue
    const t=((x-start.x)*ez-(z-start.z)*ex)/det
    const u=((x-start.x)*dz-(z-start.z)*dx)/det
    if(t>=0&&t<=1&&u>=0&&u<=1)return true
  }
  return false
}

export function roomAtlas({scene,rooms,levels,redraw,reduced,dissolve=false,includes,cam,anticipate}){
  const root=new T.Group(),point=vec(),corner=vec()
  scene.add(root)
  root.name='Painted room plan';root.visible=false
  let active=null,entries=[],hovered=null,plane=0,previous=0
  let pinned=null,pending=null
  const cache=new Map(),walls=new T.Raycaster()
  walls.layers.set(4)
  function entry(d,level){
    const key=level+':'+d.id
    if(cache.has(key))return cache.get(key)
    const upper=level===1&&d.id==='stairs'
    const [x,z,w,h]=plateFor(d.id,upper)
    const width=w>8?1280:896
    const ctx=canvas(width,Math.ceil(width*h/w))
    const label=print(ctx,w,h,x,plane+.004,z,31)
    label.name=d.name
    root.add(label)
    const item={d,ctx,label,t:0,strength:1,ink:null,upper}
    if(d.id==='stairs'){
      item.clay=clayStair(plane,item.upper)
      root.add(item.clay)
    }
    cache.set(key,item)
    type(item)
    return item
  }
  function type(item){
    paint(item.ctx,item.d,item===hovered)
    item.label.material.map.needsUpdate=true
  }
  // The atlas may open before the bundled Inter face has loaded.
  document.fonts?.load('600 200px Inter').then(()=>{
    cache.forEach(type)
    if(active)redraw()
  }).catch(()=>{}) // Retain the sans-serif fallback if the local file is unavailable.
  // Only the fallback hint depends on the view. The floor paint stays
  // opaque and the viewport and solid walls clip it just like the plan.
  function nameInView({label,d}){
    if(!cam)return true
    const [,,width,height]=plates[d.id]
    const w=width*typeScale(d.id),h=height*typeScale(d.id)
    const top=cam.view?.height?Math.min(.28,146/cam.view.height):0
    label.updateMatrix()
    for(let i=0;i<4;i++){
      corner.set((i&1?1:-1)*w*.473,0,(i&2?1:-1)*h*.465)
      corner.applyMatrix4(label.matrix).project(cam)
      if(Math.abs(corner.x)>.99||corner.y<-.99||corner.y+top>.99)return false
    }
    return true
  }
  function hover(id){
    const next=pending||id&&entries.find(e=>!e.d.annotation&&e.d.id===id)||null
    if(next&&next!==pinned)pinned=null
    if(next!==hovered){
      const last=hovered
      hovered=next
      anticipate?.(next?.d)
      if(last)type(last)
      if(next)type(next)
      previous=performance.now()
      if(next&&!next.t)next.since=previous
      redraw()
    }
    return !!next&&nameInView(next)
  }
  function pick(ray){
    if(!active||ray.direction.y>=-1e-6)return null
    const distance=(plane-ray.origin.y)/ray.direction.y
    if(distance<=0)return null
    ray.at(distance,point)
    const match=entries.find(({d})=>!d.annotation&&includes(point,d.path))
    if(behindRoom(ray,active,plane,includes))return null
    if(match)return match.d.id
    // A raised elevation extends above the floor's silhouette. Keep the
    // pointer on it as it crosses a visible wall or window.
    const raised=hovered||pinned
    if(raised?.ink&&raised.t>.1){
      walls.ray.copy(ray)
      const mesh=raised.ink.elevation
      const hit=walls.intersectObject(mesh,false)[0]
      if(hit&&raised.strength>.13&&raised.ink.drawnAt(hit.point))return raised.d.id
    }
    return null
  }
  function clayVisibility(item){
    if(!item.clay)return
    const traced=item.t*item.strength
    item.clay.visible=item.label.visible&&traced<.5
    item.clay.material.opacity=.82*(1-T.MathUtils.smoothstep(traced,.015,.5))
  }
  function display(item,visible){
    item.label.visible=visible
    clayVisibility(item)
    if(item.ink)item.ink.sheet.visible=visible&&item.t>0
  }
  function show(d,yaw,keep=false){
    const prior=entries
    pinned=pending=null
    for(const item of entries){
      if(!keep){item.t=0;item.strength=1}
      display(item,false)
    }
    const old=hovered
    active=d;hovered=null;entries=[]
    if(old&&!keep)type(old)
    root.visible=!!d
    if(!d)return
    const level=d.level
    plane=levels[level].userData.base-.071
    for(const room of [...Object.values(rooms),...annotations]){
      if(room===d||!plates[room.id])continue
      const upper=room.id==='stairs'&&level===1
      if(room.level!==level&&!upper)continue
      const plan=upper?{...room,path:upperStairOutline}:room
      const item=entry(plan,level)
      // Choose the reading end when this plan is first laid out. Thereafter
      // the ink stays bonded to the survey through every pan, zoom and orbit.
      const axis=plates[room.id][4]
      if(!keep||!prior.includes(item))item.label.rotation.y=axis+(Math.cos(yaw-axis)<0?Math.PI:0)
      item.label.material.opacity=1
      display(item,true)
      entries.push(item)
    }
  }
  function hold(id){
    pending=entries.find(item=>!item.d.annotation&&item.d.id===id)||null
    hover(id)
    return !!pending
  }
  function trace(item,t,y,strength){
    if(!item.ink){
      item.ink=drawing(item.d,y,item.upper)
      root.add(item.ink.sheet)
    }
    item.ink.sheet.visible=t>0
    if(t>0)item.ink.reveal(t)
    item.ink.opacity(strength)
    item.strength=strength
    item.t=t
    clayVisibility(item)
  }
  // Two live views of one survey share a camera and all unaffected labels.
  // Keep the partial drawing from the pointer, even on a very quick press.
  function exchange(id,yaw,at=0){
    const from=active,before=entries,sourcePlane=plane
    const next=before.find(item=>item.d.id===id)
    const start=next?.t||0
    // The upper landing opens onto a different floor. Briefly carry the
    // old storey's drawing through the descent, without a floating label.
    const upper=from.level!==rooms[id].level?entry(from,from.level):null
    if(upper)upper.label.visible=false
    show(rooms[id],yaw,true)
    const after=entries
    pinned=after.find(item=>item.d.id===from.id)||null
    if(pinned)trace(pinned,.015,plane,.62)
    if(upper)trace(upper,1,sourcePlane,.62)
    const removed=before.filter(item=>!after.includes(item))
    const added=after.filter(item=>!before.includes(item))
    function layer(source,t){
      if(source&&next){
        const elapsed=clamp((t-at)/Math.max(.01,1-at),0,1)
        trace(next,start+(1-start)*T.MathUtils.smoothstep(elapsed,0,.69),sourcePlane,1)
        next.label.material.opacity=1-T.MathUtils.smoothstep(elapsed,.02,.38)
      }
      if(upper){
        const amount=1-T.MathUtils.smoothstep(t,.32,.84)
        upper.ink.opacity(.62*amount)
        upper.ink.sheet.visible=!source&&amount>0
      }
      for(const group of [removed,added]){
        const visible=source===(group===removed)
        for(const item of group)display(item,visible)
      }
    }
    function release(){
      if(upper){
        upper.ink.sheet.visible=false
        upper.t=0;upper.strength=1
      }
      for(const item of removed){
        item.t=0;item.strength=1
        item.label.material.opacity=1
        if(item===next)type(item)
      }
    }
    return {layer,release}
  }
  // Only a settled pointer starts a preview. A click or tap may always
  // enter during this pause. Interruptions reuse the current drawing.
  const dwell=180,build=3520,retreat=760
  function update(id,yaw=0){
    const d=rooms[id]||null
    if(d!==active)show(d,yaw)
    if(!active)return false
    const now=performance.now(),dt=Math.min(80,Math.max(0,now-previous))
    previous=now
    let animating=false
    const still=reduced()
    for(const item of entries){
      const retained=item===pinned&&item!==hovered
      const target=item===hovered?1:retained?(still?1:.59):0
      const opacity=retained?.62:1
      if(item.t===target&&(!target||item.strength===opacity))continue
      let elapsed=dt
      if(item===hovered&&!pending&&!item.t&&(!still||dissolve)){
        elapsed=Math.min(dt,now-item.since-dwell)
        if(elapsed<=0){animating=true;continue}
      }
      if(still){
        // A stationary drawing for reduced motion. The UI can opt into a
        // soft dissolve without travelling lines or moving light sources.
        const start=item.t?item.strength:0
        const goal=target?opacity:0
        const amount=dissolve?clamp(goal,start-elapsed/430,start+elapsed/1450):goal
        trace(item,amount?1:0,plane,amount)
        if(amount!==goal)animating=true
        continue
      }
      const t=clamp(target,item.t-elapsed/retreat,item.t+elapsed/build)
      const start=item.t?item.strength:0
      const amount=target?clamp(opacity,start-elapsed/500,start+elapsed/390):
        Math.max(0,start-elapsed/retreat)
      trace(item,t,plane,amount)
      if(t!==target||target&&amount!==opacity)animating=true
    }
    return animating
  }
  return {pick,hover,hold,exchange,update}
}
