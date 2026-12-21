// Each MP4 sample is indexed once at export in decode order. The index holds
// [byte offset, length, presentation frame, key]. DTS order differs from PTS
// on the B-frames. Never feed the decoder a presentation-sorted sequence.
const pageBytes=8*1024*1024
const micros=i=>Math.round(i*1e6/60)
const integer=Number.isSafeInteger
function check(ok,message='Invalid flight index'){
  if(!ok)throw new Error(message)
}

async function manifest(url,signal){
  const response=await fetch(url,{signal,mode:'same-origin'})
  check(response.ok&&Number(response.headers.get('Content-Length'))<2*1024*1024,'Missing flight index')
  const {v,width,height,bytes,fps,avcC,samples}=await response.json()
  check(v===1&&fps===60&&integer(bytes)&&bytes>0&&integer(width)&&integer(height)&&
    width>0&&width<=4096&&height>0&&height<=2160&&typeof avcC==='string'&&avcC.length<=65536)
  check(Array.isArray(samples)&&samples.length>0&&samples.length<=36000)
  const seen=new Uint8Array(samples.length)
  let end=0
  for(const sample of samples){
    check(Array.isArray(sample)&&sample.length===4)
    const [offset,size,i,key]=sample
    check(integer(offset)&&offset>=end&&integer(size)&&size>0&&size<=pageBytes&&
      offset+size<=bytes&&integer(i)&&i>=0&&i<samples.length&&!seen[i]&&(key===0||key===1))
    seen[i]=1;end=offset+size
  }
  check(samples[0][3]===1)
  const description=Uint8Array.from(atob(avcC),c=>c.charCodeAt(0))
  check(description.length>=7&&description[0]===1)
  const codec='avc1.'+[...description.subarray(1,4)].map(b=>b.toString(16).padStart(2,'0')).join('')
  return {config:{codec,codedWidth:width,codedHeight:height,description},samples,bytes}
}

// Read adjacent ranges sequentially. Bound each response before
// materialising it, even if a host ignores Range and attempts a full download.
async function readRange(read,samples,first){
  const lo=samples[first][0]
  let hi=lo,next=first
  while(next<samples.length){
    const [offset,size]=samples[next]
    if(offset+size-lo>pageBytes)break
    hi=offset+size;next++
  }
  const data=await read(lo,hi)
  return {data,lo,next}
}

export async function fetchBytes(url,signal,bytes,lo,hi){
  check(integer(lo)&&integer(hi)&&integer(bytes)&&lo>=0&&hi>lo&&hi-lo<=pageBytes&&hi<=bytes)
  const response=await fetch(url,{signal,mode:'same-origin',headers:{Range:'bytes='+lo+'-'+(hi-1)}})
  check(response.status===206&&response.headers.get('Content-Range')==='bytes '+lo+'-'+(hi-1)+'/'+bytes&&
    Number(response.headers.get('Content-Length'))===hi-lo,'Flight byte range unavailable')
  const data=await response.arrayBuffer()
  check(data.byteLength===hi-lo,'Short flight byte range')
  return data
}

// Ranges are large enough that materialising them on the projection thread
// competes with the next animation tick. Keep a single serial reader and
// transfer ownership of the finished buffer. Never add a second read queue.
function byteReader(url,bytes,signal){
  let reader,pending
  function stop(){
    reader?.terminate()
    reader=null
    if(pending){
      const {reject}=pending
      pending=null
      reject(signal.reason||new Error('Flight read interrupted'))
    }
  }
  // Some browsers can run the projector but cannot spawn a nested worker.
  // In those browsers keep validation and abort semantics on the local path.
  if(typeof Worker==='function'){
    try{
      reader=new Worker(new URL('./flightIO.js',import.meta.url),{type:'module'})
      reader.onmessage=({data})=>{
        if(!pending)return
        const {resolve,reject,size}=pending
        pending=null
        if(data instanceof ArrayBuffer&&data.byteLength===size)resolve(data)
        else reject(new Error('Invalid flight byte range'))
      }
      reader.onerror=event=>{
        event.preventDefault()
        const retry=pending
        pending=null
        stop()
        if(retry)retry.resolve(fetchBytes(url,signal,bytes,retry.lo,retry.hi))
      }
      reader.onmessageerror=stop
      signal.addEventListener('abort',stop,{once:true})
    }catch{stop()}
  }
  return (lo,hi)=>{
    signal.throwIfAborted()
    if(!reader)return fetchBytes(url,signal,bytes,lo,hi)
    check(!pending,'Overlapping flight read')
    return new Promise((resolve,reject)=>{
      pending={resolve,reject,size:hi-lo,lo,hi}
      reader.postMessage({url,bytes,lo,hi})
    })
  }
}

// peek borrows the front frame. take transfers ownership to the presenter,
// which must close it after drawing. Abort and close release everything else.
export async function openFrames(url,indexURL,signal){
  signal?.throwIfAborted()
  check(typeof VideoDecoder==='function'&&typeof EncodedVideoChunk==='function','Video decoding unavailable')
  const {config,samples,bytes}=await manifest(indexURL,signal)
  signal?.throwIfAborted()
  const controller=new AbortController()
  const read=byteReader(url,bytes,controller.signal)
  const length=samples.length,ready=[]
  // Bound hardware surfaces including queued inputs, references and B-frame
  // reordering. The consumer's cadence governs all decoding after the priming run.
  const depth=config.codedWidth>2560?18:20
  // A complex UHD shot can exhaust one 8 MiB range in less time than a
  // cold disk seek plus the next read. Fill a FIFO of compressed bytes
  // during room preparation. Decoded surfaces retain the original limit.
  const wide=config.codedWidth>2560
  const compact=(globalThis.navigator?.deviceMemory??8)<=4
  const ahead=[],capacity=compact?2:wide?8:3
  let loading=false,requested=0,firstReady=false,primed=false,grace
  let decoder,page,error=null,closed=false,submitted=0,consumed=0,produced=0
  // Large key pictures require a synchronous copy into EncodedVideoChunk.
  // When there is headroom, do this in a separate worker task so the
  // presenter can submit its canvas to the compositor first. Coalesce
  // requests and refill inline if the decoded runway gets short.
  const refill=new MessageChannel()
  let pending=false
  refill.port1.onmessage=()=>{pending=false;pump()}
  let resolve,reject
  const prime=new Promise((ok,bad)=>{resolve=ok;reject=bad})
  const timer=setTimeout(()=>fail(new Error('Flight decoder did not start')),6000)
  function close(){
    if(closed)return
    closed=true
    refill.port1.close();refill.port2.close()
    clearTimeout(timer)
    clearTimeout(grace)
    signal?.removeEventListener('abort',cancel)
    controller.abort()
    if(decoder&&decoder.state!=='closed')decoder.close()
    for(const frame of ready)frame.close()
    ready.length=0
    page=null;ahead.length=0
    reject(error||new DOMException('Flight cancelled','AbortError'))
  }
  function cancel(){close()}
  function fail(reason){
    if(closed)return
    error=reason;close()
  }
  const frames={
    get length(){return length},
    get buffered(){return ready.length},
    get error(){return error},
    get ended(){return closed||consumed===length},
    peek:()=>ready[0],
    take(){
      const frame=ready.shift()
      if(frame){
        consumed++
        if(consumed===length)close()
        else if(ready.length<3)pump()
        else if(!pending&&submitted<length){
          pending=true
          refill.port2.postMessage(null)
        }
      }
      return frame
    },
    close
  }
  function receive(frame){
    if(closed||frame.timestamp!==micros(produced)||produced>=length){
      frame.close()
      fail(new Error('Flight frames out of sequence'))
      return
    }
    produced++
    ready.push(frame)
    // Some Windows hardware decoders expose seven surfaces before stalling.
    if(ready.length===Math.min(5,length)){
      firstReady=true
      // Short films and the HD fallback may start straight away.
      settle()
      if(!primed)grace=setTimeout(()=>settle(true),2100)
    }
  }
  function settle(elapsed=false){
    if(closed||primed||!firstReady)return
    if(wide&&!elapsed&&requested<length&&ahead.length<Math.min(3,capacity))return
    primed=true
    clearTimeout(grace)
    clearTimeout(timer)
    resolve(frames)
  }
  function fill(){
    if(loading||closed||requested===length||ahead.length>=capacity)return
    loading=true
    readRange(read,samples,requested).then(chunk=>{
      if(closed)return
      requested=chunk.next
      loading=false
      ahead.push(chunk)
      pump()
      settle()
      fill()
    }).catch(fail)
  }
  function pump(){
    if(closed||submitted>=length)return
    try{
      while(submitted<length&&submitted-consumed<depth){
        if(!page||submitted===page.next){
          if(!ahead.length)return
          page=ahead.shift()
          fill()
        }
        const [offset,size,i,key]=samples[submitted++]
        decoder.decode(new EncodedVideoChunk({
          type:key?'key':'delta',timestamp:micros(i),duration:micros(i+1)-micros(i),
          data:new Uint8Array(page.data,offset-page.lo,size)
        }))
      }
      if(submitted===length){
        page=null
        decoder.flush().then(()=>check(produced===length,'Incomplete flight')).catch(fail)
      }
    }catch(e){fail(e)}
  }
  signal?.addEventListener('abort',cancel,{once:true})
  try{
    decoder=new VideoDecoder({output:receive,error:fail})
    decoder.configure(config)
    fill()
  }catch(e){fail(e)}
  return prime
}
