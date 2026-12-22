import {hinge,sillTimber} from './craft/windowCabinet.js'
import {panelLeaf} from './craft/windows.js'
import {portico} from './craft/portico.js'
import {balconyStreet} from './balconyStreet.js'
import {loadMap,streetLighting} from './finish.js'
import {nearer} from './dressings.js'

const centre=-.025,sill=.915
const brass=0xc79348,walnut=0x62301c,warm=0xe1c59f
const sides=[-1,1]

// Two vertical bars and a horizontal rail divide the six lower lights.
// Run the lower sash on a separate track, just inside the fixed lights.
function sash(T,b){
  b.wall(0,-1)
  const x=centre-.009,z=-5.789,top=2.177
  const box=(dx,y,d,w,h,t,c,m='plaster')=>b.box([x+dx,y,z+d],[w,h,t],c,m)
  const pane=new T.BoxGeometry(1.046,top-sill,.008).translate(x,(sill+top)/2,z)
  b.add(pane,0xe4dac5,'glass',null,'windows-view.webp')
  for(const sign of sides){
    for(const [dx,w] of [[.505,.041],[.184,.022]]){
      box(dx*sign,1.546,.007,w,1.262,.054,0xa88e71)
      box(dx*sign,1.546,.035,w*.62,1.262,.006,warm)
    }
    const at=.36*sign
    box(at,.949,.046,.092,.036,.012,0xb07c40,'brass')
    for(const s of sides)b.rod([x+at+s*.035,.949,z+.051],[x+at+s*.035,.98,z+.087],.006,brass,'brass')
    b.rod([x+at-.035,.98,z+.087],[x+at+.035,.98,z+.087],.007,0xe1b770,'brass',12)
  }
  for(const [y,h] of [[.938,.046],[1.568,.022],[2.163,.032]]){
    box(0,y,.008,1.045,h,.057,0x9c7959)
    box(0,y,.038,1.045,h*.68,.007,warm)
  }
  box(0,2.16,.048,.085,.024,.035,brass,'brass')
  b.ball([x,2.174,z+.075],[.015,.018,.016],0xdfa958,'brass')
}

// Fixed stone cheeks stop at the jambs. The threshold and balcony flags
// are laid together in the portico, flush with the hall floor.
export function passage(b){
  b.wall(0,-1)
  const box=(x,y,z,w,h,d,c,m)=>b.box([centre+x,y,z],[w,h,d],c,m)
  for(const side of sides){
    box(side*.9475,.342,-5.759,1.005,1.13,.928,0xcbbba6,'stone')
    box(side*1.59,.391,-6.223,.28,1.29,.18,0xc4ab89,'stone')
    box(side*.4275,.443,-5.776,.035,.886,.121,0x71311d,'wood')
    for(const y of [.16,.707]){
      box(side*.422,y,hinge.z+.005,.023,.074,.006,brass,'brass')
      for(let n=-2;n<=2;n++){
        const mid=y+n*.017
        b.rod([centre+side*hinge.x,mid-.008,hinge.z],[centre+side*hinge.x,mid+.008,hinge.z],
          .006,n%2?0xb0803f:0xedbf6d,'brass',12)
      }
    }
  }
}

// The sill now spans just the recessed leaf head below the sash.
// The floor in front of the pair remains level and open.
export function hingedSill(b,sign){
  const x=centre+sign*.2225
  b.box([x,.895,-5.787],[.443,.04,.156],sillTimber,'oak')
  b.box([x,.901,-5.706],[.443,.018,.012],walnut,'oak')
  b.box([x,.909,-5.702],[.442,.006,.009],0x904b2a,'oak')
  b.box([centre+sign*.432,.916,-5.724],[.024,.003,.036],brass,'brass')
}

export async function attachBalcony(T,Cabinet,d){
  const fixed=new Cabinet(d)
  passage(fixed)
  await portico(T,fixed)
  const first=d.form.children.length
  await fixed.finish(d.form)
  const exterior=d.form.children.slice(first)
  async function batch(name,make){
    const kit=new Cabinet(d),first=d.form.children.length
    kit.wall(0,-1)
    make(kit)
    await kit.finish(d.form)
    const parts=d.form.children.slice(first)
    for(const mesh of parts){mesh.name=name;mesh.userData.balcony=true}
    return parts
  }
  const glass=await batch('Glassford Street · lifting sash',b=>sash(T,b))
  const doors=[],lids=[]
  for(const sign of sides){
    doors.push(await batch('Balcony · mahogany leaf',b=>panelLeaf(T,b,sign)))
    lids.push(await batch('Balcony · hinged sill',b=>hingedSill(b,sign)))
  }
  const street=balconyStreet(T,await loadMap('windows-view.webp'),streetLighting)
  street.visible=false
  d.root.add(street)
  const smooth=T.MathUtils.smoothstep
  function pivot(parts,x,y,z,axis,theta){
    for(const m of parts){
      m.rotation[axis]=theta
      // Keep the original survey-space vertex coordinates for wood grain.
      m.position.set(-x,-y,-z).applyQuaternion(m.quaternion)
      m.position.x+=x;m.position.y+=y;m.position.z+=z
    }
  }
  const bay=d.balcony={
    value:0,goal:0,street,exterior,
    tick(dt,instant,inside){
      const before=bay.value
      const amount=instant?bay.goal:T.MathUtils.clamp(bay.goal,before-dt/1.87,before+dt/2.25)
      bay.value=amount
      street.visible=inside&&amount>0
      if(before===amount)return false
      for(const mesh of glass)mesh.position.y=1.31*smooth(amount,0,.68)
      for(const [i,s] of sides.entries()){
        pivot(doors[i],centre+s*hinge.x,0,hinge.z,'y',s*1.53*smooth(amount,.14+.046*i,.87+.046*i))
        pivot(lids[i],centre+s*.445,hinge.head,0,'z',-s*1.57*smooth(amount,.42+.04*i,.96+.04*i))
      }
      return true
    },
    hit(cast){
      if(!glass[0].layers.test(cast.layers)||d.t<.99)return false
      const {origin:o,direction:v}=cast.ray
      if(Math.abs(v.z)<.001)return false
      // The brass handles, lower doors and middle lights are independent
      // of the curtain pull. Nearby furniture and the arch can occlude them.
      const at=z=>(z-o.z)/v.z
      const on=(z,y0,y1,width)=>{
        const t=at(z),y=o.y+t*v.y
        return t>0&&y>=y0&&y<=y1&&Math.abs(o.x+t*v.x-centre)<width?t:Infinity
      }
      const distance=Math.min(on(hinge.z,.008,.915,hinge.x),on(-5.79,.915,2.184,.524))
      if(!Number.isFinite(distance))return false
      const limit=distance-.084
      let clear=true
      d.form.traverseVisible(m=>{
        if(clear&&m.isMesh&&!m.userData.balcony&&nearer(m,cast,limit,true)<limit)clear=false
      })
      return clear
    }
  }
}
