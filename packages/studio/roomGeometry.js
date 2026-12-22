import * as T from './vendor/three.module.js'
import {Cabinet,floor} from './atelier.js'
import {prepareWindow,windowsFor} from './dressings.js'
import {stairDetail} from './craft/stairDetail.js'
import {build as hall} from './craft/hall.js?depth=06'
import {build as windows} from './craft/windows.js?depth=06'
import {build as heritage} from './craft/heritage.js'
import {build as saloon} from './craft/saloon.js'
import {build as canopy} from './craft/ceiling.js'
import {build as pendants} from './craft/pendants.js'
import {build as luminaires} from './craft/lights.js'
import {build as reception,ceremony} from './craft/reception.js'
import {build as adam} from './craft/adam.js'
import {build as conveners} from './craft/conveners.js?clean=06'
import {build as galleries} from './craft/galleries.js'
import {build as entry} from './craft/entry.js'

const bindings={'grand-hall':[hall,windows,heritage],saloon:[saloon],reception:[reception],
 'robert-adam':[adam],north:[galleries],south:[galleries],lady:[conveners],deacon:[conveners],foyer:[entry],stairs:[entry,stairDetail]}

export function sections(id){
 const names=['shell']
 if(windowsFor(id).length)names.push('cloth')
 if(id==='grand-hall')names.push('ceiling')
 if(['grand-hall','saloon','robert-adam','deacon','lady'].includes(id))names.push('lights')
 if(id==='reception')names.push('ceremony')
 return names
}

// The same builders feed both the browser worker and the headless / local
// fallback. Do not send a live scene, texture or a lighting uniform to a worker.
export function surveyInput({id,level,x,z,w,h,l,ceiling,floor,path}){
 return {id,level,x,z,w,h,l,ceiling,floor,path}
}

export function buildSection(d,kind){
 if(kind==='cloth')return windowsFor(d.id).flatMap((_,i)=>prepareWindow(T,Cabinet,d,i))
 const kit=new Cabinet(d)
 switch(kind){
 case 'shell':
   floor(T,kit,d)
   for(const fn of bindings[d.id]){kit.wall(0,0);fn(T,kit,d)}
   break
 case 'ceiling':canopy(T,kit,d);break
 case 'lights':(d.id==='grand-hall'?luminaires:pendants)(T,kit,d);break
 case 'ceremony':ceremony(T,kit,d);break
 default:throw Error('Unknown room section')
 }
 return kit.geometry()
}

// Transfer the typed arrays themselves, never slices or intermediate JSON.
// A fresh BufferAttribute wraps each received array without copying it.
export function packSection(d,kind){
 const transfers=[]
 function take(array){transfers.push(array.buffer);return array}
 const meshes=buildSection(d,kind).map(({g,name,cast,out,cover})=>{
   const attributes=Object.entries(g.attributes).map(([key,a])=>[key,a.itemSize,take(a.array)])
   const {center,radius}=g.boundingSphere
   if(cover){
     if(cover.shape){take(cover.shape.lower);take(cover.shape.loose)}
     for(const [,array] of cover.channels)take(array)
   }
   return {name,cast,out,cover,attributes,index:take(g.index.array),sphere:[...center.toArray(),radius]}
 })
 return {value:{kind,meshes,panes:kind==='shell'?d.lookingPanes:undefined},transfers}
}

export function unpackSection(d,packet){
 if(packet.panes)d.lookingPanes=packet.panes
 return packet.meshes.map(({name,cast,out,cover,attributes,index,sphere})=>{
    const g=new T.BufferGeometry()
    for(const [key,size,array] of attributes)g.setAttribute(key,new T.BufferAttribute(array,size))
    g.setIndex(new T.BufferAttribute(index,1))
    g.boundingSphere=new T.Sphere(new T.Vector3().fromArray(sphere),sphere[3])
    return {name,cast,out,cover,g}
 })
}
