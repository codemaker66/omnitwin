// The projector passes only the next validated range. The reader owns
// network IO, the projector owns WebCodecs and the presentation clock.
import {fetchBytes} from './flightDecoder.js'

self.onmessage=async({data:{url,bytes,lo,hi}})=>{
  try{
    const buffer=await fetchBytes(url,undefined,bytes,lo,hi)
    self.postMessage(buffer,[buffer])
  }catch{
    self.postMessage(null)
  }
}
