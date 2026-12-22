import {guestRoute} from './guestRoutes.js'
import {goldStream} from './goldStream.js'

// Keep one strip per directed physical connection. Returning to a room or
// scheduling a second wave changes the light, not the route geometry.
export function guestTrails(scene,rooms){
  const cache=new Map()
  let last=0,seconds=0,known=null
  function drop(key,item){
    scene.remove(item.art.group)
    item.art.dispose()
    cache.delete(key)
  }
  return function draw(flow,mode,focus,layered,furnished,reduced,width,height,now){
    const layout=furnished?rooms['grand-hall'].layout:null
    if(known!==layout){
      for(const [key,item] of cache)drop(key,item)
      known=layout
    }
    const dt=Math.max(0,Math.min(.08,(now-last)/1000))
    last=now
    if(!reduced)seconds+=dt
    const visible=new Map()
    if(flow)for(const r of flow.rows){
      const a=rooms[r.from],b=rooms[r.to]
      if(!a||!b||!r.moving)continue
      if(mode==='room'){
        if(r.from!==focus&&r.to!==focus)continue
        if(a.level!==b.level)continue
      }else if(mode==='floor'&&(!a.goal||!b.goal))continue
      const key=r.from+'>'+r.to+'/'+a.root.position.y+'/'+b.root.position.y+'/'+Number(layered)
      const entry=visible.get(key)
      if(!entry||r.weight>entry.weight)visible.set(key,r)
    }
    for(const [key,item] of cache)if(!visible.has(key))drop(key,item)
    let animate=false
    for(const [key,r] of visible){
      let item=cache.get(key)
      if(!item){
        const points=guestRoute(r.from,r.to,rooms,layered,furnished)
        if(points.length<2)continue
        const seed=Array.from(key).reduce((n,c)=>(n*31+c.charCodeAt(0))%901,0)
        const art=goldStream(points,seed)
        item={art,weight:0}
        cache.set(key,item)
        scene.add(art.group)
      }
      const stage=mode==='room'?rooms[focus].t:Math.min(rooms[r.from].t,rooms[r.to].t)
      const target=r.weight*Math.min(1,Math.max(0,(stage-.38)/.54))
      item.weight=reduced||Math.abs(item.weight-target)<.002?target:
        item.weight+(target-item.weight)*(1-Math.exp(-dt*5.75))
      item.art.group.visible=item.weight>.001
      item.art.update({time:seconds,weight:item.weight,amount:r.moving/flow.size,
        active:r.active,reduced,width,height})
      if(!reduced&&(r.active||item.weight!==target))animate=true
    }
    return animate&&!document.hidden
  }
}
