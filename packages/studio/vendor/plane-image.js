// Read the PNG scanlines directly. Sending data pixels through a colour-managed
// Image or canvas would make the metre coordinates depend on display settings.
const signature=[137,80,78,71,13,10,26,10];
const crcTable=Uint32Array.from({length:256},(_,i)=>{
  let n=i;for(let bit=0;bit<8;bit++)n=(n>>>1)^((n&1)?0xedb88320:0);return n>>>0;
});
export async function readBytePlane(input,rawBytes){
  const file=new Uint8Array(input.buffer,input.byteOffset,input.byteLength);
  const view=new DataView(file.buffer,file.byteOffset,file.byteLength);
  if(!signature.every((v,i)=>file[i]===v))throw Error('Invalid geometry PNG signature');
  let w=0,h=0,offset=8,ended=false;
  const blocks=[];
  while(offset+12<=file.length){
    const n=view.getUint32(offset),end=offset+8+n;
    if(end+4>file.length)throw Error('Truncated geometry image');
    let crc=0xffffffff;
    for(let i=offset+4;i<end;i++)crc=(crc>>>8)^crcTable[(crc^file[i])&255];
    if(((crc^0xffffffff)>>>0)!==view.getUint32(end))throw Error('Geometry PNG checksum mismatch');
    const tag=String.fromCharCode(...file.subarray(offset+4,offset+8)),at=offset+8;
    if(tag==='IHDR'){
      w=view.getUint32(at);h=view.getUint32(at+4);
      if(n!==13||w!==1024||h!==Math.ceil(rawBytes/w)||view.getUint8(at+8)!==8||
        file.subarray(at+9,at+13).some(v=>v!==0))throw Error('Unsupported geometry image');
    }else if(tag==='IDAT')blocks.push(file.subarray(at,end));
    else if(tag==='IEND'){ended=true;break;}
    offset=end+4;
  }
  if(!w||!h||!ended||!blocks.length)throw Error('Incomplete geometry image');
  const stream=new Blob(blocks).stream().pipeThrough(new DecompressionStream('deflate'));
  const rows=new Uint8Array(await new Response(stream).arrayBuffer());
  if(rows.length!==(w+1)*h)throw Error('Wrong geometry image extent');
  const plane=new Uint8Array(w*h);
  for(let y=0;y<h;y++){
    const start=y*(w+1);
    if(rows[start]!==1)throw Error('Unexpected data scanline filter');
    let left=0;
    for(let x=0;x<w;x++)plane[y*w+x]=left=(left+rows[start+1+x])&255;
  }
  return plane;
}
export async function readPlaneImage(input,chunk){
  const plane=await readBytePlane(input,chunk.rawBytes);
  const raw=new Uint8Array(chunk.rawBytes),written=new Set();
  for(const p of chunk.primitives){
    if(written.has(p.offset))continue;
    written.add(p.offset);
    let start=p.offset;
    for(const [stride,length] of [[16,p.vertices],[p.indexBytes,p.indices]]){
      for(let c=0;c<stride;c++){
        let dst=start+c,src=start+c*length;
        for(let j=0;j<length;j++,dst+=stride)raw[dst]=plane[src+j];
      }
      start+=stride*length;
    }
    const ixOffset=p.offset+p.vertices*16;
    const ix=p.indexBytes===2?new Uint16Array(raw.buffer,ixOffset,p.indices):new Uint32Array(raw.buffer,ixOffset,p.indices);
    for(let i=1;i<ix.length;i++)ix[i]+=ix[i-1];
  }
  return raw;
}
