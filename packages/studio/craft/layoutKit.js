import * as T from '../vendor/three.module.js'
import {Cabinet} from '../atelier.js'
import {optionsFor} from '../tableService.js'
import {catalogue} from '../plan-link.js'
import {pitch} from '../stacks.js'
import {crystalMaterial} from '../crystal.js'
import {votives,standardWicks} from './votives.js'
import {buildTable,buildSeat,buildDecor,bouquet,crystalProxy,crystalBowls} from './banquet.js'
import {chair} from './chairs.js'
import {equipment} from './equipment.js'

const {abs,cos,sin,PI,min,max,hypot}=Math
const tau=2*PI
const clamp=(n,limit)=>max(-limit,min(limit,n))
const snap=n=>Math.round(n*1e5)/1e5

// Place each cover at its guest's edge, with the fork and glass to the
// guest's left and right. Use the catalogue cover count only for service
// explicitly ordered on a table with no grouped seats.
function covers(item) {
  const round=item.shape==='round',u=item.width*.5,v=item.depth*.5
  const seats=item.seats.map(p=>({x:p.x/item.scale,z:p.z/item.scale}))
  if(!seats.length){
    if(round){
      const n=u>.8?10:4
      for(let i=0;i<n;i++)seats.push({x:u*sin(i*tau/n),z:v*cos(i*tau/n)})
    }else{
      const n=u>.8?3:2
      for(const z of [-v,v])for(let i=0;i<n;i++)seats.push({x:u*((2*i+1)/n-1),z})
    }
  }
  const places=seats.map(({x,z})=>{
    if(round){
      const angle=Math.atan2(snap(x),snap(z)),r=u-min(.209,u*.36)
      return {x:sin(angle)*r,z:cos(angle)*r,angle,scale:min(1,u*1.76)}
    }
    if(abs(x)-u>abs(z)-v)
      return {x:Math.sign(x)*(u-.2),z:clamp(z,v-.215),angle:Math.sign(x)*PI/2,scale:.89}
    return {x:clamp(x,u-.215),z:(z<0?-1:1)*(v-.2),angle:z<0?PI:0,scale:.89}
  })
  // Leave room for both forks at twelve-place rounds and narrower cafés.
  for(const p of places){
    for(const q of places)if(p!==q)
      p.scale=min(p.scale,max(.55,hypot(p.x-q.x,p.z-q.z)/.439))
    for(const key of ['x','z','angle','scale'])p[key]=snap(p[key])
  }
  return places
}

// Empty radius at a point on the runner, accounting for both bowls and
// the outside starter fork. The charger radius includes its turned rim.
function clearance(item,places,x,z){
  let space=min(item.width/2-abs(x),item.depth/2-abs(z))
  for(const p of places){
    const c=cos(p.angle),s=sin(p.angle)
    const u=((x-p.x)*c-(z-p.z)*s)/p.scale,v=((x-p.x)*s+(z-p.z)*c)/p.scale
    let room=min(hypot(u,v)-.161,hypot(u-.132,v+.207)-.044,hypot(u-.211,v+.161)-.034)
    for(const a of [-.184,-.221,.184])room=min(room,hypot(u-a,max(0,abs(v)-.118))-.013)
    space=min(space,room*p.scale)
  }
  return space
}

function roses(item,places){
  if(item.width>=1.8&&item.shape==='round')return {x:0,z:0,scale:1}
  if(!places.length)return {x:0,z:0,scale:min(1,item.depth*.94)}
  if(item.shape==='round')return {x:0,z:0,scale:.32}
  // A head table has one row of settings. Centre the arrangement along
  // its free edge. On a double-sided trestle, find the clearest gap.
  let best=-Infinity,result
  for(let i=-7;i<=7;i++)for(let j=-4;j<=4;j++){
    const x=i*.05,z=j*.045
    const space=clearance(item,places,x,z)
    const score=space-.25*abs(x)-.07*abs(z)
    if(score>best){
      best=score
      result={x,z,scale:min(.78,max(.22,space/.314))}
    }
  }
  return result
}

function candlePositions(item,places,flowers){
  if(item.shape==='round'&&item.width>=1.8)return standardWicks
  const wicks=[]
  for(const side of [-1,1]){
    let best=-Infinity,point
    for(let i=2;i<item.width/.08;i++)for(let j=-6;j<=6;j++){
      const x=.04*i*side,z=.04*j
      let space=clearance(item,places,x,z)
      if(item.shape==='round')space=min(space,item.width*.5-hypot(x,z))
      if(flowers)space=min(space,hypot(x-flowers.x,z-flowers.z)-flowers.scale*.33)
      if(space<.055)continue
      const score=min(space,.15)-.084*abs(x-side*item.width*.255)-.13*abs(z)
      if(score>best){best=score;point=[snap(x),snap(z)]}
    }
    if(point)wicks.push(point)
  }
  if(!wicks.length&&!flowers&&clearance(item,places,0,0)>=.052)wicks.push([0,0])
  return wicks
}

export function serviceFor(item){
  const included=item.slug.endsWith('-black')?'black':
    item.slug.endsWith('-white')||item.slug==='cake-cutting-table'||item.slug==='ceremony-table'?'white':null
  const cloth=item.isStudioDefault?'white':item.clothed?(item.clothStyle??'black'):included
  const {plates,cutlery,glasses,napkins,flowers:floral,candles}=optionsFor(item)
  const places=plates||cutlery||glasses||napkins?covers(item):[]
  const flowers=floral?roses(item,places):null
  const wicks=candles?candlePositions(item,places,flowers):[]
  return {cloth,places,plates,cutlery,glasses,napkins,flowers,candles:wicks.length>0,wicks}
}

function chairKind(item){
  if(item.isStudioDefault)return 'chiavari-chair'
  const style=item.chairStyle?.trim().toLowerCase()
  if(style==='chiavari')return 'chiavari-chair'
  return catalogue[style]?.category==='chair'?style:item.slug
}

// Cache actual geometry by local configuration, never by world pose.
// Identical settings on rotated tables continue to share the same mesh in
// Studio's instancing pass for both the picture and the floor reflection.
export async function furnishPlan(d,layout,close,shadow){
  const cache=new Map(),materials=new Map()
  const once=(key,make)=>{
    if(!cache.has(key))cache.set(key,make())
    return cache.get(key)
  }
  async function made(name,draw){
    const kit=new Cabinet(d),group=new T.Group()
    draw(kit)
    await kit.finish(group)
    group.name=name
    for(const part of group.children)part.layers.enable(6)
    return group
  }
  const stems=(wicks,top)=>{
    const key=JSON.stringify([top,wicks])
    if(!materials.has(key))materials.set(key,crystalMaterial(T,d,wicks,top))
    return materials.get(key)
  }
  async function flower(){
    async function make(live){
      const source=await made('Roses',b=>bouquet(T,b,live))
      if(source.children.length!==1)throw Error('Unexpected flower material groups')
      const mesh=source.children[0]
      mesh.name='Garden roses'
      return mesh
    }
    const bunch=await make(false)
    if(close){
      const portrait=await make(true)
      portrait.material.dispose()
      d.flowers={small:bunch.geometry,large:portrait.geometry}
    }
    return bunch
  }
  async function table(item,service){
    const {flowers,places,candles,wicks}=service
    const group=await made(item.slug,b=>buildTable(T,b,item,service,close))
    if(flowers){
      const bunch=(await once('roses',flower)).clone()
      bunch.scale.setScalar(flowers.scale)
      bunch.position.set(flowers.x,item.height-.76*flowers.scale,flowers.z)
      group.add(bunch)
    }
    if(candles){
      const trim=await once('candles'+JSON.stringify([item.height,wicks]),
        ()=>made('Votives',b=>votives(T,b,wicks,item.height)))
      const lights=trim.clone()
      group.add(lights)
    }
    if(service.glasses&&places.length){
      const glass=new T.Mesh(crystalBowls(T,places,item.height),stems(wicks,item.height))
      glass.name='Crystal'
      glass.visible=false
      glass.layers.set(4)
      group.add(glass,await made('Stemware',b=>crystalProxy(T,b,places,item.height)))
    }
    group.userData.covers=places.length
    group.userData.candles=candles
    group.userData.wicks=wicks
    return group
  }
  async function seating(slug){
    const source=await made(slug,b=>{
      if(slug==='chiavari-chair')buildSeat(T,b)
      else chair(T,b,catalogue[slug])
    })
    if(slug==='chiavari-chair')
      for(const part of source.children)part.geometry.translate(0,0,-1.126)
    return source
  }
  async function build(item,service){
    if(service)return table(item,service)
    if(item.category==='chair')return seating(chairKind(item))
    return made(item.slug,b=>{
      if(item.category==='decor')buildDecor(T,b,item)
      else equipment(T,b,catalogue[item.slug]??item)
    })
  }
  const result=[]
  for(const [index,item] of layout.entries()){
    const service=item.category==='table'?serviceFor(item):null
    const key=service?item.slug+JSON.stringify(service):item.category==='chair'?chairKind(item):item.slug
    const model=(await once(key,()=>build(item,service))).clone()
    model.userData.no=index
    model.userData.furnishing=true
    model.userData.isChair=item.category==='chair'
    model.userData.wicks??=[]
    const s=item.scale
    for(const child of model.children){
      child.scale.multiplyScalar(s)
      child.position.multiplyScalar(s)
    }
    if(item.stacked){
      // Reuse the complete, unscaled prototype at each level, including its
      // original skirt or cushion. Only the bottom layer casts a floor blob.
      const {up,forward}=pitch(item)
      const parts=model.children.slice()
      for(let level=1;level<=item.stacked.length;level++)for(const part of parts){
        const copy=part.clone()
        copy.position.y+=level*up*s
        copy.position.z-=level*forward*s
        copy.userData.stackLevel=level
        model.add(copy)
      }
    }
    for(const [slot,p] of item.seats.entries()){
      const kind=item.isStudioDefault?'chiavari-chair':chairKind(p)
      const source=await once(kind,()=>seating(kind))
      for(const part of source.children){
        const seat=part.clone()
        const {x,z,y=0,angle,scale=1}=p
        seat.name=kind+' '+(slot+1)
        seat.userData.dealSeat=slot
        seat.userData.home={x,y,z,angle,scale}
        seat.position.set(x,y,z)
        seat.rotation.set(0,angle,0)
        seat.scale.setScalar(scale)
        model.add(seat)
      }
    }
    if(item.y<=.01&&item.category!=='decor'&&item.slug!=='dancefloor-panel'){
      const w=item.width*s,l=item.depth*s
      const margin=item.seats.length?1.52:item.category==='chair'?.29:.48
      shadow(model,0,.005,-(item.nest??0)*s/2,w+margin,l+margin,item.category==='chair'?.24:.31)
      if(service)shadow(model,.13*w,.009,.08*l,(w+margin)*1.15,(l+margin)*.91,.14)
    }
    result.push(model)
  }
  return result
}
