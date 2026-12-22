import {walkClear} from './placement.js'
// One floor-space plan per performance. Keep order independent of frame rate.
export const clip=8.8
export const sat=x=>Math.max(0,Math.min(1,x))
export function smooth(x){x=sat(x);return x*x*(3-2*x)}
export const lerp=(a,b,u)=>a+(b-a)*u

const cap=(v,l,h)=>Math.max(l,Math.min(h,v))
const size=o=>Math.max(o.width??1.83,o.depth??1.83)*(o.scale??1)
function cameraPlan(layout){
 const centre=layout.reduce((s,t)=>s+t.z,0)/Math.max(1,layout.length)
 const chairs=layout.filter(p=>p.category==='chair'&&!p.stacked).length
 const theatre=chairs>layout.length*.54
 let sign=1
 // Reverse the move when the dining room is pressed against the
 // usual camera end. Give precedence to a stage's actual position.
 const stage=layout.filter(o=>o.category==='stage'&&o.slug!=='dancefloor-panel')
 if(stage.length&&stage.reduce((s,p)=>s+p.x,0)/stage.length<-1)sign=-1
 else if(layout.length&&!stage.length&&Math.max(...layout.map(p=>p.x))<-2)sign=-1
 const front=layout.filter(o=>o.category==='table'||(theatre&&o.category==='chair'&&!o.stacked))
 const items=front.length?front:layout
 const near=items.filter(o=>o.x*sign>-8.45)
 const nearest=Math.min(...(near.length?near:items).map(o=>o.x*sign))
 const depth=theatre?4.55:3.44
 // A sparse layout can be several metres away from the camera mark.
 // Carry the dolly into the room with it.
 let best=-Infinity,anchor=null,eye=0,track=-9.69
 const first=cap(nearest-depth,-9.69,5)
 for(const item of (near.length?near:items)){
   const x=item.x*sign
   if(x>nearest+2.8)continue
   const range=Math.max(1.6,x-first)
   const grade=1.6*Math.min(size(item),2)+.4*Number(item.shape==='round')+
       .09*Math.min(10,item.seats?.length??0)-.32*Math.abs(item.z)-.69*(x-nearest)
       -1.6*Math.max(0,Math.abs(item.z)-range*.76)
   if(grade>best){best=grade;anchor=item}
 }
 const aim=anchor?.z??0
 const ideal=theatre?centre*.42:cap(aim*.82+centre*.05,-3.75,3.75)
 best=-Infinity
 for(let i=0;i<6;i++){
   const x=cap(first-i*.48,-9.69,7)
   for(let j=-34;j<=34;j++){
     const z=j*.12
     if(!walkClear(layout,x*sign,z,.26))continue
     const depthError=Math.abs(x-first)
     const score=-Math.abs(z-ideal)-depthError*.58-.11*Math.abs(z)+.32*Number(walkClear(layout,x*sign,z,.57))
     if(score>best){best=score;eye=z;track=x}
   }
   if(x===-9.69||best>-.16)break
 }
 const x=track*sign
 const high=best===-Infinity||anchor&&Math.hypot(anchor.x-x,anchor.z-eye)<2.44
 const height=high?2.23:theatre?1.86:1.62
 const tilt=theatre?.074:high?.242:.157
 const lens=theatre?51:high?61:50.5
 const horizon=eye+cap((aim-eye)*.98,-2.42,2.42)
 const end=[x,height,eye,x+10*sign,height-10*tilt,theatre?centre*.28:horizon,lens]
 const opening=[-9.61*sign,1.74,cap(eye*.33,-1.46,1.46),sign,1.04,centre*.39,54]
 return {end,opening,sign,anchor,theatre}
}
export const closingFrame=layout=>cameraPlan(layout).end
export const aisle=layout=>cameraPlan(layout).opening

export function dealBeats(layout){
 const {opening,sign,anchor,theatre}=cameraPlan(layout)
 const [x,,z]=opening
 const list=layout.map((item,index)=>{
   const {x:tx,z:tz,angle}=item
   const depth=(tx-x)*sign
   const span=size(item),scale=item.scale??1
   const top=item.height*scale
   const seats=item.seats??[]
   const rise=Math.max(.15,top+(item.category==='table'?.64*scale:.12),
      ...seats.map(s=>s.height*s.scale+s.y+.055))
   return {index,x:tx,z:tz,y:item.y??0,angle,depth,span,scale,top,rise,
     category:item.category,shape:item.shape,width:item.width*scale,length:item.depth*scale,seats,
     sign,theatre,pan:cap((tz-z)*sign/Math.max(2,depth)*1.55,-.86,.86)}
 })
 list.sort((a,b)=>b.depth-a.depth||(b.z-a.z)*sign||a.index-b.index)
 const far=list[0]?.depth??0,near=list.at(-1)?.depth??0
 if(anchor)list.push(...list.splice(list.findIndex(o=>layout[o.index]===anchor),1))
 return list.map((o,i)=>{
   const hero=i===list.length-1
   const f=i/Math.max(1,list.length-2)
   const land=hero?3.19:.97+1.14*(1-Math.pow(1-f,1.44))
   const launch=hero?2.04:land-(.57-.19*f)
   const build=hero?4.78:4.03+.61*f
   const fanStart=3.29+.28*i/Math.max(1,list.length-1)
   // In deep theatre rows alternate the leading beams, then fan out to
   // every chair. Keep the row ends legible as the tempo accelerates.
   const every=Math.max(1,Math.ceil(list.length/26))
   const lead=hero||i%every===0||o.category==='stage'
   return {...o,hero,lead,launch,land,build,fanStart,fanEnd:fanStart+.94,
     density:Math.max(.22,Math.min(1,Math.sqrt(18/list.length))),
     wave:(o.depth-near)/Math.max(.5,far-near),side:o.z>=z?1:-1}
 })
}
