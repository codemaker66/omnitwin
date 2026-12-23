// T-857's measured oak floor. The 8192 detail tiles are published top row
// first, with columns running away from the fireplace. Assemble the red
// channels into one texture so mip levels and anisotropy cross tile edges.
export function readBand(target,cols,w,h,x,y,row,rgba) {
  const width = cols*w
  const height = target.length/width
  const count = rgba.length/(4*w)
  if (!Number.isInteger(count) || x<0 || y<0 || x>=cols || (y+1)*h>height || row+count>h) {
    throw new Error('Invalid Grand Hall floor map band')
  }
  let src=0
  for(let j=0;j<count;j++){
    let dst=(height-1-y*h-row-j)*width+x*w
    for(let i=0;i<w;i++,src+=4) target[dst++]=rgba[src]
  }
}

async function detailLayer(T,file,wide) {
  const cols=wide?2:1,w=4096,h=2048
  const output = new Uint8Array(cols*cols*w*h)
  const canvas = document.createElement('canvas')
  canvas.width=w
  canvas.height=h
  const ctx=canvas.getContext('2d',{willReadFrequently:true})
  if (!ctx) throw new Error('Cannot decode photographed Grand Hall floor')
  try {
    for(let y=0;y<cols;y++) for(let x=0;x<cols;x++){
      const suffix=wide?'8192-'+x+y:'4096'
      const response=await fetch(file('floor-detail-'+suffix+'.webp'))
      if(!response.ok) throw new Error('Missing Grand Hall floor detail '+suffix)
      const bitmap=await createImageBitmap(await response.blob(),{colorSpaceConversion:'none'})
      try {
        if(bitmap.width!==w||bitmap.height!==h) throw new Error('Unexpected Grand Hall floor texture size')
        ctx.drawImage(bitmap,0,0)
      } finally {
        bitmap.close()
      }
      for(let j=0;j<h;j+=256){
        const band=ctx.getImageData(0,j,w,256).data
        readBand(output,cols,w,h,x,y,j,band)
        if(j===768 || j===1536) await new Promise(resolve=>setTimeout(resolve,0))
      }
    }
  } finally {
    canvas.width=canvas.height=1
  }
  return new T.DataTexture(output,cols*w,cols*h,T.RedFormat,T.UnsignedByteType)
}

export async function hallOak(T,file,maxTextureSize,preferWide=true) {
  const wide = preferWide && maxTextureSize>=8192
  const [photo,detail]=await Promise.all([
    new T.TextureLoader().loadAsync(file('floor-photo-2048.webp')),
    detailLayer(T,file,wide)
  ])
  photo.colorSpace=T.SRGBColorSpace
  detail.colorSpace=T.NoColorSpace
  for(const tex of [photo,detail]){
    tex.wrapS=tex.wrapT=T.MirroredRepeatWrapping
    tex.minFilter=T.LinearMipmapLinearFilter
    tex.magFilter=T.LinearFilter
    tex.anisotropy=16
    tex.generateMipmaps=true
    tex.needsUpdate=true
  }
  return {photo,detail}
}

