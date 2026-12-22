// World cells have one owner. In particular a late response from a previous
// view must never steal the slot of a second request for the same cell.
export function partition({read,attach,release,redraw,problem,limit=4,retain=12}){
 const resident=new Map(),pending=new Map(),misses=new Set()
 if(!Number.isInteger(limit)||limit<1||!Number.isInteger(retain)||retain<0)throw RangeError('Invalid district stream limits')
 const queue=[]
 let wanted=new Map(),waiters=[],dead=false
 function trim(){
    if(resident.size<=retain)return
    let cold=0
    for(const key of resident.keys())if(!wanted.has(key))cold++
    for(const [key,item] of resident){
       if(cold<=retain)break
       if(wanted.has(key))continue
       resident.delete(key);release(item);cold--
    }
 }
 function finish(){
    if(queue.length||pending.size||!waiters.length)return
    const list=waiters;waiters=[]
    for(const done of list)done(!misses.size&&!dead)
 }
 function pump(){
    while(queue.length&&pending.size<limit){
      const tile=queue.pop(),key=tile.id
      const token=new AbortController()
      pending.set(key,token)
      Promise.resolve().then(()=>token.signal.aborted?undefined:read(tile,token.signal)).then(data=>{
        if(!token.signal.aborted&&pending.get(key)===token&&wanted.has(key)){
           resident.set(key,attach(data,tile))
           redraw()
        }
      }).catch(e=>{
        if(!token.signal.aborted&&pending.get(key)===token){
           // The error handler may retry synchronously.
           pending.delete(key);misses.add(key)
           try{problem(key,e)}finally{pump()}
        }
      }).finally(()=>{
         if(pending.get(key)===token){pending.delete(key);pump()}
      })
    }
    finish()
 }
 function seek(ordered){
    if(dead)return
    const next=new Map()
    let changed=false
    for(const tile of ordered){
       if(!wanted.has(tile.id))changed=true
       if(!next.has(tile.id))next.set(tile.id,tile)
    }
    if(changed||wanted.size!==next.size){
       // A capture awaiting the previous camera must never report success
       // if the page was hidden or a different view superseded the request.
       const stale=waiters;waiters=[]
       for(const done of stale)done(false)
    }
    wanted=next
    for(const [key,token] of pending)if(!wanted.has(key)){
      pending.delete(key);token.abort()
    }
    for(const key of misses)if(!wanted.has(key))misses.delete(key)
    queue.length=0
    for(const [key,tile] of wanted){
       if(resident.has(key)){
         const value=resident.get(key)
         resident.delete(key);resident.set(key,value)
       }else if(!pending.has(key)&&!misses.has(key))queue.push(tile)
    }
    queue.reverse()
    trim();pump()
 }
 function retry(){
    if(dead||!misses.size)return
    misses.clear()
    // Retry is an operation, not an acknowledgement. A waiting capture
    // cannot report success before the missing cells have actually loaded.
    seek(wanted.values())
 }
 function dispose(){
    if(dead)return
    seek([]);dead=true
    for(const value of resident.values())release(value)
    resident.clear()
 }
 function ready(){return new Promise(resolve=>{waiters.push(resolve);finish()})}
 return {seek,ready,dispose,retry,stats:()=>({cached:resident.size,visible:wanted.size,loading:pending.size,queued:queue.length,failed:misses.size})}
}
