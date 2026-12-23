// The catalogue is the same one used to write the plan. Keep the hotbar local
// to this visit. Changing tools must never change a room or its guest list.
import {walkInventory} from './walkEdit.js'

const categories=[
 ['All',''],['Chairs','chair'],['Tables','table'],['Staging','stage'],
 ['AV','av'],['Other','other']
]
const starting=['burgess-turini-18-3','chiavari-chair','round-table-6ft-white','trestle-6ft',
 'poseur-table','platform','lectern','bar-counter','projector-screen']
const pieces=new Map(walkInventory.map(p=>[p.slug,p]))
const lines={
 chair:'M9 17V8Q9 3 16 3T23 8V17M8 17L5 21Q5 23 7 23H25Q27 23 27 21L24 17ZM8 23 7 29M24 23 25 29M10 14H22',
 chiavari:'M8 17 7 3M24 17 25 3M8 5Q16 2 24 5M8 8H24M12 8V17M16 8V17M20 8V17M8 17 5 22H27L24 17ZM7 22 6 29M25 22 26 29M7 26H25',
 round:'M2 11a14 5 0 1 0 28 0a14 5 0 1 0-28 0M3 13V24Q16 30 29 24V13M8 16 7 25M23 16 24 25',
 table:'M6 8H26L30 15H2ZM2 18H30M5 18V27M27 18V27M9 18V24M23 18V24',
 tall:'M7 8a9 3 0 1 0 18 0a9 3 0 1 0-18 0M16 11V26M10 27Q16 24 22 27',
 stage:'M3 17 10 10H29L24 17ZM3 17V23H24V17M24 23 29 16V10M7 18V22M11 18V22M15 18V22M19 18V22',
 deck:'M2 21 13 8 30 12 19 25ZM8 15 24 19M10 23 21 10',
 lectern:'M6 6 26 3V9L6 12ZM10 12V25L23 23V10M6 26 24 23 27 26 9 29Z',
 screen:'M3 5H29V21H3ZM16 21V27M10 29 16 26 22 29',
 projector:'M4 11H28L30 16V23H2V16ZM2 16H30M22 19.5a2 2 0 1 0 4 0a2 2 0 1 0-4 0M6 19H12',
 laptop:'M6 6H26V21H6ZM6 21 2 26H30L26 21M14 24H18',
 mic:'M12 7a4 4 0 1 1 8 0v7a4 4 0 0 1-8 0ZM8 12V14a8 8 0 0 0 16 0V12M16 22V28M11 28H21',
 other:'M3 9 7 6H29L25 9ZM3 9V25H25V9M25 25 29 21V6M6 13H22M6 16V22M21 16V22',
 divider:'M3 5 12 8 20 5 29 8V28L20 25 12 28 3 25ZM12 8V28M20 5V25'
}
function symbol(item){
 const k=item.slug
 const type=k==='chiavari-chair'?'chiavari':k.startsWith('poseur-')?'tall':
   k==='room-divider'?'divider':k==='dancefloor-panel'?'deck':item.shape==='round'?'round':
   k.includes('mic')?'mic':k==='projector'||k==='laptop'?k:item.category==='av'?'screen':item.category
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
 svg.setAttribute('viewBox','0 0 32 32')
 svg.setAttribute('aria-hidden','true')
 svg.innerHTML='<path d="'+(lines[type]??lines.other)+'" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.45"/>'
 return svg
}
export function walkShelf({root,canvas,release,select}){
 const dialog=root.querySelector('dialog'),grid=dialog.querySelector('.wi-grid')
 const search=dialog.querySelector('input'),filters=dialog.querySelector('.wi-filters')
 const tray=root.querySelector('.wi-slots')
 const slots=starting.map(k=>pieces.get(k)).filter(Boolean)
 for(const piece of walkInventory)if(slots.length<9&&!slots.includes(piece))slots.push(piece)
 let current=0,category='',equipped=false
 function draw(){
   const term=search.value.trim().toLowerCase()
   grid.replaceChildren()
   for(const item of walkInventory){
     const kind=item.category==='lectern'?'other':item.category
     if(category&&kind!==category)continue
     if(term&&!(item.label+' '+item.slug.replaceAll('-',' ')).toLowerCase().includes(term))continue
     const b=document.createElement('button')
     const name=document.createElement('strong'),size=document.createElement('small')
     name.textContent=item.label
     size.textContent=Math.round(item.width*100)+' × '+Math.round(item.depth*100)+' cm'
     b.append(symbol(item),name,size)
     b.setAttribute('aria-pressed',String(equipped&&item===slots[current]))
     b.onclick=()=>{
       const pos=slots.indexOf(item)
       if(pos<0)slots[current]=item
       close()
       equip(pos<0?current:pos,true)
     }
     grid.append(b)
   }
   dialog.querySelector('.wi-empty').hidden=!!grid.childElementCount
   grid.scrollTop=0
 }
 for(const [label,id] of categories){
   const b=document.createElement('button')
   b.textContent=label
   b.onclick=()=>{
     category=id
     for(const el of filters.children)el.setAttribute('aria-pressed',String(el===b))
     draw()
   }
   filters.append(b)
 }
 function equip(index,lock=false){
   if(!slots[index])return
   current=index
   equipped=true
   tray.replaceChildren()
   slots.forEach((item,i)=>{
     const slot=document.createElement('button'),k=document.createElement('small')
     slot.title=item.label+' ('+(i+1)+')'
     slot.setAttribute('aria-label',slot.title)
     slot.setAttribute('aria-pressed',String(i===current))
     k.textContent=i+1
     slot.append(k,symbol(item))
     slot.onclick=()=>equip(i)
     tray.append(slot)
   })
   canvas.focus({preventScroll:true})
   select(slots[current],lock)
 }
 function show(){
   if(dialog.open)return
   release()
   search.value=''
   filters.firstElementChild.click()
   dialog.showModal()
   search.focus({preventScroll:true})
 }
 function close(){
   if(dialog.open)dialog.close()
   canvas.focus({preventScroll:true})
 }
 dialog.querySelector('.wi-close').onclick=close
 dialog.addEventListener('cancel',e=>{e.preventDefault();close()})
 dialog.addEventListener('click',e=>{if(e.target===dialog)close()})
 search.oninput=draw
 search.onkeydown=e=>{
   if(e.key==='Enter'&&!e.isComposing){e.preventDefault();grid.firstElementChild?.click()}
 }
 return {show,close,get open(){return dialog.open},equip,
   cycle(dir){equip((current+slots.length+dir)%slots.length)}}
}

