import {openings} from './roomSketch.js'
import {footprint,walkClear} from './placement.js'

// Illustrative guest movement in the Studio survey frame. Door centres and
// Stair 5 follow the model. The links between modelled spaces (including the
// gallery level change) are schematic, not surveyed walking or escape routes.
const hall='grand-hall'
const length=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2])
const mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t)

// Trim adjacent segments by equal distances, then join them with a tangent
// quadratic. No overshoot into the jambs on tight turns. Sample the straight
// runs too, so phase can follow distance regardless of the number of corners.
function flowing(points){
  if(points.length<2)return []
  const result=[points[0]]
  const line=p=>{
    const a=result.at(-1),steps=Math.ceil(length(a,p)/.17)
    for(let i=1;i<=steps;i++)result.push(mix(a,p,i/steps))
  }
  for(let i=1;i<points.length-1;i++){
    const a=points[i-1],b=points[i],c=points[i+1]
    const ab=length(a,b),bc=length(b,c)
    const r=Math.min(.93,ab*.44,bc*.44)
    if(r<.001)continue
    const p=mix(b,a,r/ab),q=mix(b,c,r/bc)
    line(p)
    const n=Math.max(3,Math.ceil(2*r/.16))
    for(let j=1;j<=n;j++){
      const t=j/n
      result.push(mix(mix(p,b,t),mix(b,q,t),t))
    }
  }
  line(points.at(-1))
  return result
}

// Find a reachable part of the central aisle from the actual entrance.
// Rasterise just the neighbourhood of each kit, including rotated chairs.
// Only build this at a layout/connection change, never on an animation tick.
function hallAisle(door,layout){
  const [x,y]=door,side=x>4
  const start=side?94:50,width=101,count=width*49
  const X=i=>x+((i%width)-start)*.2,Z=i=>4.8-Math.floor(i/width)*.2
  const point=i=>[X(i),y,Z(i)]
  const prev=new Int16Array(count).fill(-1)
  const indexX=v=>Math.min(width-1,Math.max(0,Math.round(start+(v-x)/.2)))
  const indexZ=v=>Math.min(48,Math.max(0,Math.round((4.8-v)/.2)))
  for(let i=0;i<count;i++)if(Math.abs(X(i))>9&&!walkClear([],X(i),Z(i),.22))prev[i]=-2
  for(const item of layout){
    const single=[item]
    for(const b of footprint(item)){
      const min=indexX(b.x-b.dx-.23),max=indexX(b.x+b.dx+.23)
      const low=indexZ(b.z+b.dz+.23),high=indexZ(b.z-b.dz-.23)
      for(let row=low;row<=high;row++)for(let col=min;col<=max;col++){
        const i=row*width+col
        if(prev[i]===-1&&!walkClear(single,X(i),Z(i),.22))prev[i]=-2
      }
    }
  }
  if(prev[start]!==-1)return [door]
  const queue=new Int16Array(count),depth=new Uint16Array(count)
  queue[0]=prev[start]=start
  let best=start,score=Infinity,tail=1
  for(let j=0;j<tail;j++){
    const k=queue[j],col=k%width
    const merit=Math.hypot(X(k)-(side?2.7:.005),Z(k)+.35)+.035*depth[k]
    if(merit<score){score=merit;best=k}
    for(const step of [width,1,-1,-width]){
      if(step===1&&col===width-1||step===-1&&!col)continue
      const i=k+step
      if(prev[i]!==-1)continue
      prev[i]=k;depth[i]=depth[k]+1;queue[tail++]=i
    }
  }
  // Remove the grid's stair-step artefacts with unobstructed sightlines.
  const path=[best]
  while(path.at(-1)!==start)path.push(prev[path.at(-1)])
  function clear(a,b){
    const n=Math.ceil(Math.hypot(X(a)-X(b),Z(a)-Z(b))/.072)
    for(let j=1;j<n;j++){
      const col=Math.round(a%width+((b%width)-(a%width))*j/n)
      const row=indexZ(Z(a)+(Z(b)-Z(a))*j/n)
      if(prev[row*width+col]===-2)return false
    }
    return true
  }
  const result=[point(best)]
  for(let i=0;i<path.length-1;){
    let j=path.length-1
    while(j>i+1&&!clear(path[i],path[j]))j--
    result.push(point(path[j]));i=j
  }
  result.push(door)
  // Let the longer uninterrupted aisles bend gently. Reject a flourish
  // wherever a chair or a table would cut through its inner edge.
  const sweep=[result[0]]
  for(let i=1;i<result.length;i++){
    const a=result[i-1],b=result[i],len=length(a,b)
    if(len>3.5){
      const arc=[.29,.7].map((t,j)=>{
        const p=mix(a,b,t),d=(j?-.27:.39)/len
        return [p[0]+d*(b[2]-a[2]),y,p[2]-d*(b[0]-a[0])]
      })
      if(flowing([a,...arc,b]).every(([x,,z])=>Math.abs(z)<4.94&&Math.abs(x)<10.1&&walkClear(layout,x,z,.18)))sweep.push(...arc)
    }
    sweep.push(b)
  }
  return sweep
}

// Each branch runs from its room towards a shared junction. Meeting at
// the first common junction avoids doubling back through an unrelated room.
export function guestRoute(fromId,toId,rooms,layered=false,furnished=true){
  if(fromId===toId||!rooms?.[fromId]||!rooms[toId])return []
  const uses=id=>fromId===id||toId===id
  const offset=id=>rooms[id]?.root?.position?.y??0
  const at=(id,x,z)=>[x,(rooms[id]?.floor??-3.645)+offset(id)+.12,z]
  const door=(id,side,kind)=>{
    const [,x,z]=openings[id].find(d=>d[0]===side&&d[4]===kind)
    return at(id,x,z)
  }
  const direct=uses(hall)&&uses('saloon')
  const roomPaths={}
  if(uses(hall)){
    const [,x,z]=openings[hall].filter(d=>d[4]==='pair')[direct?2:1]
    roomPaths[hall]=hallAisle(at(hall,x,z),furnished?rooms[hall].layout??[]:[])
  }
  if(uses('saloon')){
    const p=(x,z)=>at('saloon',x,z)
    roomPaths.saloon=[p(10.48,10.66),p(9.15,10.44),p(8.68,9.63),
      ...(direct?[p(8.8,7.57),door('saloon','N','reverse')]:
        [p(8.56,7.303),door('saloon','W','door')])]
  }
  if(direct)return flowing([...roomPaths[fromId],...roomPaths[toId].reverse()])

  const g=offset('stairs'),f=offset(hall),u=offset('north')
  const lobby=[.012,g-2.905,7.11]
  const landing=[-.025,f+.075,7.22],west=[-2.155,f+.075,7.19],east=[2.125,f+.075,7.22]
  const upper=[-4.9,f+1.275,13.24],gallery=[4.06,u+7.625,7.32]
  const bridge=(x,y,z)=>[x,f+y+.12,z]
  const plate=(x,z)=>[x,u+7.625,z]
  // Stair 5's approach, central run, fan and return follow stairs.js.
  // A separated floor connects vertically over the stairwell. The model's
  // upper landing copy belongs to the first floor if stairs aren't selected.
  const side=uses('lady')||uses('deacon')?-1:1
  const pivot=side>0?1.185:-1.215
  const h=layered&&!rooms.stairs?.root?.visible?f:g
  const arm=(x,y,z)=>[x,h+y+.19,z]
  const split=arm(.01,-1.745,10.01),bend=bridge(4.08,-.045,7.24)
  const branch={
    foyer:['lobby',[at('foyer',.02,.12),[.12,g-3.49,3.38],[.015,g-3.45,5.385],lobby]],
    'robert-adam':['foyer',uses('robert-adam')?[at('robert-adam',8.8,.14),at('robert-adam',6.39,-.18),
      door('robert-adam','W','pair'),[1.83,g-3.51,.118],at('foyer',.02,.12)]:[]],
    reception:['lobby',uses('reception')?[at('reception',-7.06,11.56),at('reception',-7.82,9.69),
      at('reception',-7.29,7.115),door('reception','E','door'),lobby]:[]],
    lobby:['stairs',[lobby,...(h!==g?[[.01,g-2.846,7.66]]:[]),arm(.01,-2.93,7.66),split]],
    stairs:[side>0?'east':'west',[split,arm(.18*side,-1.745,10.82),arm(pivot,-1.643,10.86),
      arm(pivot+side*.785,-1.323,10.61),arm(pivot+side*.94,-.96,9.85),
      arm(pivot+side*.94,-.05,8.15),...(h!==f?[bridge(pivot+side*.94,-.045,8.15)]:[]),
      side>0?east:west]],
    [hall]:['landing',[...(roomPaths[hall]??[]),bridge(-.025,-.045,6.443),landing]],
    saloon:['bend',[...(roomPaths.saloon??[]),bend]],
    lady:['upper',uses('lady')?[at('lady',-4.03,16.4),at('lady',-4.976,15.26),
      door('lady','N','reverse'),upper]:[]],
    deacon:['upper',uses('deacon')?[at('deacon',-12.09,15.32),at('deacon',-11.56,13.336),
      door('deacon','E','reverse'),upper]:[]],
    upper:['west',[upper,bridge(-5.13,1.155,12.33),bridge(-5.13,-.045,7.14),west]],
    north:['gallery',uses('north')?[at('north',-8.43,-.15),plate(-8.15,3.86),plate(-6.043,4.35),
      door('north','S','door'),plate(-6.043,7.32),gallery]:[]],
    south:['gallery',uses('south')?[at('south',8.58,.08),plate(8.33,3.5),plate(7.185,4.64),
      door('south','S','door'),plate(7.185,7.32),gallery]:[]],
    gallery:['bend',[gallery,plate(4.08,8.71),bridge(4.08,-.045,8.71),bend]],
    bend:['east',[bend,east]],
    east:['landing',[east,landing]],
    west:['landing',[west,landing]],
    landing:null
  }
  if(!Object.hasOwn(branch,fromId)||!Object.hasOwn(branch,toId))return []
  function ancestors(id){
    const path=[id]
    while(branch[id])path.push(id=branch[id][0])
    return path
  }
  const a=ancestors(fromId),b=ancestors(toId)
  const junction=a.find(id=>b.includes(id))
  function leg(path){
    const points=[]
    for(const id of path){
      if(id===junction)break
      const p=branch[id][1]
      points.push(...(points.length?p.slice(1):p))
    }
    return points
  }
  const first=leg(a),last=leg(b).reverse()
  if(first.length&&last.length)last.shift()
  return flowing([...first,...last])
}
