import {sections,packSection} from './roomGeometry.js'

// Section-sized transfers release the scratch geometry before the next
// cabinet is built. Only the host can start a job on this private port.
self.onmessage=({data})=>{
 const {ticket,room}=data,started=performance.now()
 let bytes=0
 for(const kind of sections(room.id)){
    const {value,transfers}=packSection(room,kind)
    for(const stream of transfers)bytes+=stream.byteLength
    self.postMessage({ticket,value},transfers)
 }
 self.postMessage({ticket,complete:true,bytes,milliseconds:performance.now()-started})
}
