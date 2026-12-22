// Screen-space itinerary. These curves encode the order of events, not a walkable path.
// All geometry below is in CSS pixels, independent of the render target density.
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v))
const finite=Number.isFinite
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)
const pin=18, pitch=40
const round=n=>Math.round(n*4)/4
const coord=p=>round(p.x)+' '+round(p.y)

function plot(points,box,prior){
 const {x0,x1,y0,y1}=box
 const fitted=p=>{p.x=clamp(p.x,x0,x1);p.y=clamp(p.y,y0,y1)}
 const nodes=points.map((p,i)=>{
   const q=prior?.nodes?.[i]
   // Preserve only the previous collision offset through a crossing. A hard
   // distance threshold here would make displaced pins jump on release.
   const hold=q&&q.id===p.id&&distance(q.anchor,p)<24&&distance(q.anchor,q)>.125
   const node={id:p.id,anchor:{x:p.x,y:p.y},x:p.x,y:p.y}
   if(hold){
     node.x+=.87*(q.x-q.anchor.x)
     node.y+=.87*(q.y-q.anchor.y)
   }
   fitted(node)
   return node
 })
 // At an exact head-on crossing, radial separation alone can trap pins on the
 // wrong side forever. Start a gentle tangent motion to let them pass.
 for(let i=1;i<nodes.length;i++)for(let j=0;j<i;j++){
   const a=nodes[j],b=nodes[i],dx=b.x-a.x,dy=b.y-a.y
   const u=b.anchor.x-a.anchor.x,v=b.anchor.y-a.anchor.y
   if(dx*u+dy*v>=0||dx*dx+dy*dy>pitch*pitch)continue
   const s=(dx*v>=dy*u?1:-1)*2/Math.max(1,Math.hypot(dx,dy))
   a.x+=s*dy;a.y-=s*dx;b.x-=s*dy;b.y+=s*dx
   fitted(a);fitted(b)
 }
 // Symmetric separation for the normal case. No raster or layout reads.
 for(let pass=0;pass<16;pass++){
   let crowded=false
   for(let i=1;i<nodes.length;i++)for(let j=0;j<i;j++){
     const a=nodes[j],b=nodes[i],d=distance(a,b)
     if(d>pitch-.1)continue
     crowded=true
     const s=(pitch-d)/2+.055
     const dx=s*(d>.05?(b.x-a.x)/d:Math.cos(i*2.4))
     const dy=s*(d>.05?(b.y-a.y)/d:Math.sin(i*2.4))
     a.x-=dx;a.y-=dy;b.x+=dx;b.y+=dy
     fitted(a);fitted(b)
   }
   if(!crowded)return nodes
 }
 // A stack viewed exactly end-on, or squeezed against a screen edge. Assign
 // distinct cells near the real centres. Never draw half a numbered chain.
 if(nodes.every((a,i)=>nodes.every((b,j)=>i===j||distance(a,b)>pitch-1)))return nodes
 const nx=1+Math.floor((x1-x0)/pitch),ny=1+Math.floor((y1-y0)/pitch)
 if(nx*ny<nodes.length)return null
 const left=(x0+x1-(nx-1)*pitch)/2,top=(y0+y1-(ny-1)*pitch)/2
 const used=new Set()
 for(const p of nodes){
   const column=Math.round((p.x-left)/pitch),row=Math.round((p.y-top)/pitch)
   let best=Infinity,key
   const target={x:p.x,y:p.y}
   // With at most ten rooms the nearest unused cell is within ten pitches.
   for(let y=Math.max(0,row-nodes.length);y<Math.min(ny,row+nodes.length+1);y++)
   for(let x=Math.max(0,column-nodes.length);x<Math.min(nx,column+nodes.length+1);x++){
      if(used.has(y*nx+x))continue
      const u=left+x*pitch,v=top+y*pitch
      const d=(u-target.x)**2+(v-target.y)**2
      if(d<best){best=d;key=y*nx+x;p.x=u;p.y=v}
   }
   if(!finite(best))return null
   used.add(key)
 }
 return nodes
}

function arc(nodes,i,box,previous){
 const a=nodes[i],b=nodes[i+1],length=distance(a,b)
 const mx=(a.x+b.x)/2,my=(a.y+b.y)/2
 const dx=(b.x-a.x)/length,dy=(b.y-a.y)/length
 const bend=clamp(length*.26,10,65)
 let best=Infinity,control,side
 // Estimate whether the copper stroke would pass through a third marker.
 // Prefer preserving the current side until the alternative is clearly better.
 for(const k of [-1,1,-2,2,0]){
   const c={x:clamp(mx-dy*bend*k,box.x0,box.x1),y:clamp(my+dx*bend*k,box.y0,box.y1)}
   let cost=(k>0 ? .1 : 0)+(k===0?4:Math.abs(k))+(previous&&previous.side!==k?4:0)
   for(const p of nodes){
     if(p===a||p===b)continue
     const t=clamp(((p.x-a.x)*dx+(p.y-a.y)*dy)/length,0,1)
     const u=2*(1-t)*t
     const gap=Math.hypot(a.x+(b.x-a.x)*t+u*(c.x-mx)-p.x,a.y+(b.y-a.y)*t+u*(c.y-my)-p.y)
     cost+=Math.max(0,22-gap)*2
   }
   if(cost<best){best=cost;side=k;control=c}
   if(cost<=1.1)break
 }
 const x=(mx+control.x)/2,y=(my+control.y)/2
 let direction=''
 if(length>73&&nodes.every(p=>distance(p,{x,y})>22)){
   const v={x:x+dx*3.8,y:y+dy*3.8}
   const wing=s=>coord({x:x-dx*3.2+s*dy*3.6,y:y-dy*3.2-s*dx*3.6})
   direction='M'+wing(1)+'L'+coord(v)+'L'+wing(-1)
 }
 return {side,path:'M'+coord(a)+'Q'+coord(control)+' '+coord(b),direction}
}

export function sequenceLayout(points,w,h,safe={},prior=null){
 if(!Array.isArray(points)||!points.length||points.length>10||!finite(w)||!finite(h)||w<1||h<1)return null
 if(points.some(p=>!p||!finite(p.x)||!finite(p.y)||p.x<0||p.y<0||p.x>w||p.y>h))return null
 const box={x0:pin+(safe.left??0),y0:pin+(safe.top??0),x1:w-pin-(safe.right??0),y1:h-pin-(safe.bottom??0)}
 if(!Object.values(box).every(finite)||box.x0>box.x1||box.y0>box.y1)return null
 const nodes=plot(points,box,prior)
 if(!nodes)return null
 const links=[]
 for(let i=0;i+1<nodes.length;i++)links.push(arc(nodes,i,box,prior?.links?.[i]))
 return {box,nodes,links}
}

const svg=tag=>document.createElementNS('http://www.w3.org/2000/svg',tag)
function paths(root,kind){
 const pair=['rim','core'].map(part=>{
   const line=svg('path')
   line.setAttribute('class',kind+' '+part)
   if(kind==='arc')line.setAttribute('pathLength','1')
   root.append(line)
   return line
 })
 let last
 return d=>{if(d===last)return;last=d;for(const p of pair)p.setAttribute('d',d)}
}

export function itinerary(element,onPick){
 let links,pins,leader,key='',layout=null,wasHidden=true
 element.setAttribute('role','group')
 element.setAttribute('aria-label','Event sequence')
 function assemble(points){
    const drawing=svg('svg')
    drawing.setAttribute('aria-hidden','true')
    element.replaceChildren(drawing)
    leader=paths(drawing,'tether')
    const tracks=points.slice(1).map((_,i)=>{
       const group=svg('g')
       group.style.setProperty('--delay',Math.min(420,i*96)+'ms')
       drawing.append(group)
       return paths(group,'arc')
    })
    const arrows=paths(drawing,'point')
    links=curves=>{
       let marks=''
       curves.forEach(({path,direction},i)=>{tracks[i](path);marks+=direction})
       arrows(marks)
    }
    pins=points.map(({id,name,time,use},i)=>{
       const b=document.createElement('button')
       b.type='button'
       b.setAttribute('aria-label',[String(i+1),time,name,use].filter(Boolean).join(' · '))
       b.onclick=()=>onPick(id)
       const number=document.createElement('span')
       number.textContent=String(i+1).padStart(2,'0')
       const label=document.createElement('span')
       label.className='place'
       label.setAttribute('aria-hidden','true')
       const sub=document.createElement('small'),room=document.createElement('b')
       sub.textContent=[time,use].filter(Boolean).join(' · ')
       room.textContent=name
       label.append(sub,room)
       b.append(number,label);element.append(b)
       return {b,label,at:''}
    })
 }
 function hide(){
    if(!element.hidden)element.hidden=true
    wasHidden=true;layout=null
 }
 function draw(points,w,h,safe={},reduced=false){
    const list=Array.isArray(points)?points:[]
    const next=list.length<=10?JSON.stringify(list.map(p=>p&&[p.id,p.name,p.time,p.use])):''
    layout=sequenceLayout(list,w,h,safe,key===next?layout:null)
    if(!layout){hide();return}
    if(next!==key){assemble(list);key=next}
    if(wasHidden){element.hidden=false;wasHidden=false}
    element.classList.toggle('still',!!reduced)
    const {nodes,box}=layout
    const width=Math.floor(Math.min(211,box.x1-box.x0+pin*2))
    let tethers=''
    for(let i=0;i<nodes.length;i++){
       const p=nodes[i],{b,label,at}=pins[i]
       if(distance(p,p.anchor)>pin){
         const q={x:clamp(p.anchor.x,box.x0-pin,box.x1+pin),y:clamp(p.anchor.y,box.y0-pin,box.y1+pin)}
         tethers+='M'+coord(q)+'L'+coord(p)
       }
       const x=round(p.x),y=round(p.y)
       const offset=clamp(x-width/2,box.x0-pin,box.x1+pin-width)-x
       const below=y-box.y0<69&&box.y1-y>y-box.y0
       const pos=[x,y,width,offset,below].join(',')
       if(at===pos)continue
       pins[i].at=pos
       b.style.transform='translate('+x+'px,'+y+'px) translate(-50%,-50%)'
       label.style.width=width+'px'
       label.style.left=pin+offset+'px'
       label.classList.toggle('below',below)
    }
    leader(tethers);links(layout.links)
 }
 return {draw,hide}
}
