// Cosmetic restorations in the Grand Hall's surveyed oak. The source
// photograph, high-pass capture, light estimate and survey stay intact.
// Use the same board runs at every scale, before the renderer filters
// height, varnish, normals or colour. No per-frame shader or extra sampler.
import {hallOak as surveyOak} from './oak.js'

const width=2048,height=1024
function check(regions){
 if(!Array.isArray(regions)||regions.length>32)throw Error('Invalid oak finish')
 for(const {window:box,shift,tint,fade} of regions){
   if(!Array.isArray(box)||box.length!==4||!box.every(Number.isInteger)
    ||!Number.isInteger(shift)||!Number.isFinite(fade)||fade<1
    ||!Array.isArray(tint)||tint.length!==3
    ||tint.some(n=>!Number.isInteger(n)||Math.abs(n)>32))throw Error('Invalid oak board')
   const [x,y,r,b]=box
   if(Math.min(x,x+shift)<0||Math.max(r,r+shift)>width||y<0||b>height
    ||Math.min(r-x,b-y)<2*fade||Math.abs(shift)<r-x)throw Error('Invalid oak run')
 }
}

// The colour crop is top-down RGBA. readBand has already reversed
// the single-channel relief, including the two rows of wide tiles.
export function finishBoards(regions,colour,detail){
 check(regions)
 const scale=detail.width/width
 if((scale!==2&&scale!==4)||detail.height!==height*scale||
    detail.data.length!==detail.width*detail.height||
    colour.canvas.width!==width||colour.canvas.height!==height)throw Error('Unexpected oak resolution')
 for(const {window:[x,y,r,b],shift,tint,fade} of regions){
   const origin=Math.min(x,x+shift)
   const crop=colour.getImageData(origin,y,r-x+Math.abs(shift),b-y)
   for(const s of [1,scale]){
     const photo=s===1
     const pixels=photo?crop.data:detail.data
     const stride=photo?crop.width*4:detail.width
     const channels=photo?4:1
     const jump=shift*s*channels
     const w=(r-x)*s,h=(b-y)*s
     for(let j=0;j<h;j++){
       const edge=Math.min(j+.5,h-.5-j)
       let pos=photo?j*stride+(x-origin)*4:(detail.height-1-y*s-j)*stride+x*s
       for(let i=0;i<w;i++,pos+=channels){
         const t=Math.min(1,Math.min(edge,i+.5,w-.5-i)/(s*fade))
         const weight=t*t*(3-2*t)
         for(let c=0;c<(photo?3:1);c++){
           const p=pos+c
           const source=pixels[p+jump]+(photo?tint[c]:0)
           pixels[p]=Math.round(pixels[p]+weight*(source-pixels[p]))
         }
       }
     }
   }
   colour.putImageData(crop,origin,y,x-origin,0,r-x,b-y)
 }
}

export async function hallOak(T,file,maxTextureSize,preferWide=true){
 const [oak,regions]=await Promise.all([
   surveyOak(T,file,maxTextureSize,preferWide),
   fetch(file('oak-finish.json')).then(response=>{
     if(!response.ok)throw Error('Missing Grand Hall oak finish')
     return response.json()
   })
 ])
 const layer=document.createElement('canvas')
 layer.width=width
 layer.height=height
 const ctx=layer.getContext('2d',{willReadFrequently:true})
 if(!ctx)throw Error('Cannot prepare the Grand Hall oak')
 if(oak.photo.image.width!==width||oak.photo.image.height!==height)throw Error('Unexpected oak colour map size')
 ctx.drawImage(oak.photo.image,0,0)
 finishBoards(regions,ctx,oak.detail.image)
 oak.photo.image=layer
 oak.photo.needsUpdate=oak.detail.needsUpdate=true
 return oak
}

