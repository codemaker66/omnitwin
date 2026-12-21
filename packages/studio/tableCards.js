import * as T from './vendor/three.module.js'
import {cardTable} from './seatHit.js'

// The card belongs to the table, so it travels with the guest's place on a
// move, rotation or build-up. One atlas and one opaque draw per occupied table.
const occupied=new WeakMap()
const width=320,height=160,margin=8
const col=width+2*margin,row=height+2*margin
const segments=typeof Intl.Segmenter==='function'?new Intl.Segmenter(undefined,{granularity:'grapheme'}):null

function label(value){
 if(typeof value!=='string')return ''
 return value.slice(0,512).normalize('NFC')
   .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\s]+/gu,' ').trim()
}

function lettering(ctx,name){
 const measures=text=>ctx.measureText(text).width
 ctx.textBaseline='middle'
 ctx.textAlign='center'
 ctx.direction=/^[^\p{Letter}]*[\u0590-\u08ff]/u.test(name)?'rtl':'ltr'
 ctx.fillStyle='#10372d'
 ctx.font='bold 44px Georgia, "Times New Roman", serif'
 const available=width-44
 if(measures(name)<available*1.35){
   ctx.fillText(name,0,2,available)
   return
 }
 // Preserve short names at a single line. For longer ones, balance the
 // line lengths without chopping combined accents or multi-codepoint glyphs.
 const letters=segments?Array.from(segments.segment(name),part=>part.segment):Array.from(name)
 if(letters.length>42)letters.splice(41,Infinity,'…')
 const middle=Math.ceil(letters.length/2)
 let split=middle,nearest=middle*.55
 letters.forEach((letter,i)=>{
   if(letter===' '&&Math.abs(i-middle)<nearest){split=i;nearest=Math.abs(i-middle)}
 })
 const lines=[letters.slice(0,split).join('').trim(),letters.slice(split).join('').trim()]
 const max=Math.max(...lines.map(measures))
 ctx.font='bold '+Math.max(22,Math.min(37,Math.floor(44*available/max)))+'px Georgia, "Times New Roman", serif'
 ctx.fillText(lines[0],0,-19,available)
 ctx.fillText(lines[1],0,22,available)
}

function printAtlas(places,columns,rows){
 const w=col*columns,h=row*rows
 const sheet=typeof globalThis.document?.createElement==='function'?document.createElement('canvas'):
   typeof OffscreenCanvas==='function'?new OffscreenCanvas(w,h):null
 if(!sheet)return null
 sheet.width=w;sheet.height=h
 const ctx=sheet.getContext?.('2d',{alpha:false})
 if(!ctx)return null
 // Leave generous unprinted gutters so the mip chain never pulls the ink
 // of one guest's name across the top edge of another guest's folded card.
 ctx.fillStyle='#faf5e8'
 ctx.fillRect(0,0,w,h)
 places.forEach(({name},i)=>{
   ctx.save()
   ctx.translate((i%columns+.5)*col,(Math.floor(i/columns)+.5)*row)
   const gold=ctx.createLinearGradient(-145,0,145,0)
   gold.addColorStop(0,'#94672e');gold.addColorStop(.4,'#d4ad60')
   gold.addColorStop(.65,'#ad7d38');gold.addColorStop(1,'#bc934b')
   ctx.strokeStyle=gold
   ctx.lineWidth=2
   ctx.strokeRect(-148,-67,296,134)
   ctx.fillStyle='#faf5e8'
   ctx.fillRect(-16,-72,32,10)
   ctx.fillStyle=gold
   ctx.beginPath()
   ctx.moveTo(-10,-67);ctx.lineTo(0,-73);ctx.lineTo(10,-67);ctx.lineTo(0,-61)
   ctx.fill()
   lettering(ctx,name)
   ctx.restore()
 })
 const map=new T.CanvasTexture(sheet)
 map.colorSpace=T.SRGBColorSpace
 map.anisotropy=4
 return map
}

function surface(){
 return {position:[],uv:[],color:[],index:[]}
}

function geometry({position,uv,color,index}){
 const g=new T.BufferGeometry()
 g.setAttribute('position',new T.Float32BufferAttribute(position,3))
 if(uv.length)g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
 g.setAttribute('color',new T.Float32BufferAttribute(color,uv.length?3:4))
 g.setIndex(index)
 if(uv.length)g.computeVertexNormals()
 return g
}

function quad(s,start,stride){
 s.index.push(start,start+1,start+stride,start+stride,start+1,start+stride+1)
}

function stationery(places){
 const paper=surface(),shade=surface()
 const columns=Math.min(4,places.length),rows=Math.ceil(places.length/columns)
 const map=printAtlas(places,columns,rows)
 places.forEach(({angle},i)=>{
   // Linen at 760 mm. The gilt charger starts at r=545 mm, the nearest
   // glass sits at x=132 mm, and the votives end at r=429 mm.
   const sin=Math.sin(angle),cos=Math.cos(angle)
   const point=(x,y,z)=>[cos*x+sin*(.4875+z),.7601+y,cos*(.4875+z)-sin*x]
   const u=(i%columns)*col+margin,v=Math.floor(i/columns)*row+margin
   for(const face of [1,-1]){
     // Two outward-reading faces with a rolled crease just under 1 mm.
     // The reverse has its own winding, keeping its lettering upright.
     const profile=[[.0285,0,0,.76],[.0262,.006,.08,.97],[.001,.072,.98,1],[.00065,.0726,.99,1],[0,.07285,1,1]]
     for(const [r,y,t,tint] of profile){
       const start=paper.position.length/3
       for(const side of [-1,1]){
         paper.position.push(...point(side*face*.077,y,face*r))
         paper.uv.push((u+(side+1)*width/2)/(col*columns),1-(v+(1-t)*height)/(row*rows))
         paper.color.push(tint,tint,tint)
       }
       if(t)quad(paper,start-2,2)
     }
   }
   // A feathered pool darkens the cloth inside the tent and under each
   // foot even in views with no directional shadow map.
   const xs=[[-.089,0],[-.077,.7],[-.069,1],[.069,1],[.077,.7],[.089,0]]
   for(const [z,density] of [[.04,0],[.0285,.32],[.021,.17],[-.021,.17],[-.0285,.32],[-.04,0]]){
     const start=shade.position.length/3
     for(const [x,fade] of xs){
       shade.position.push(...point(x,.0004,z))
       shade.color.push(1,1,1,density*fade)
     }
     if(z<.04)for(let k=0;k<xs.length-1;k++)quad(shade,start-xs.length+k,xs.length)
   }
 })
 const mesh=new T.Mesh(geometry(paper),new T.MeshStandardMaterial({
   map,color:map?0xffffff:0xfaf5e8,roughness:.83,side:T.DoubleSide,vertexColors:true
 }))
 mesh.name='Place cards'
 mesh.userData.placeCards=true
 // Layer 6 is a cached projection refreshed only by table transforms.
 // Mutable cards use the regular shadows and the local contact pass.
 mesh.layers.enable(2)
 mesh.receiveShadow=mesh.castShadow=true
 const print=new T.Mesh(geometry(shade),new T.MeshBasicMaterial({
   color:0x331709,vertexColors:true,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1
 }))
 print.name='Card contact'
 print.layers.set(4)
 print.raycast=()=>{}
 return [mesh,print]
}

function release(pieces){
 for(const mesh of pieces){
   mesh.removeFromParent()
   const map=mesh.material.map
   if(map){map.dispose();map.image.width=map.image.height=1}
   mesh.material.dispose()
   mesh.geometry.dispose()
 }
}

export function updateNameCards(grand,cards){
 if(!grand)return
 const active=occupied.get(grand)??new Map()
 const tables=grand.tables??[]
 for(const [table,record] of active)if(!tables.includes(table))record.clear()
 tables.forEach((table,i)=>{
   const old=active.get(table)
   const item=grand.layout?.[i],names=cards?.[i]
   // Never apply a stale preview with a different number of chairs.
   if(!Array.isArray(names)||!cardTable(item)||names.length!==item.seats.length){
     old?.clear()
     return
   }
   // Use the same local +Z frame as layoutKit's dinner service. Only
   // occupied settings consume atlas cells, in their original ID order.
   const places=[]
   for(const [slot,seat] of item.seats.entries()){
     const name=label(names[slot])
     if(name)places.push({name,angle:Math.atan2(seat.x,seat.z)})
   }
   if(old&&places.length===old.places.length&&places.every((place,j)=>
      place.name===old.places[j].name&&place.angle===old.places[j].angle))return
   old?.clear()
   if(!places.length)return
   const pieces=stationery(places)
   table.add(...pieces)
   function clear(){
     table.removeEventListener('removed',clear)
     grand.root?.removeEventListener('removed',clear)
     active.delete(table)
     release(pieces)
   }
   active.set(table,{places,clear})
   table.addEventListener('removed',clear)
   grand.root?.addEventListener('removed',clear)
 })
 if(active.size)occupied.set(grand,active)
 else occupied.delete(grand)
}
