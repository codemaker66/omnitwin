// Do not synchronise with the GPU. This pool is shared across passes so an
// invalid clock interval can discard every affected query, including the
// ones for which the driver has just reported a result.
export function gpuClock(gl,limit=12){
 const ext=gl?.getExtension?.('EXT_disjoint_timer_query_webgl2')
 if(!ext)return null
 const target=ext.TIME_ELAPSED_EXT,free=[],queue=[]
 let active=null,count=0,lost=0
 function reset(){
   if(active&&!gl.isContextLost())gl.endQuery(target)
   if(active)queue.push(active)
   active=null
   for(const {query} of queue)gl.deleteQuery(query)
   for(const q of free)gl.deleteQuery(q)
   count=0;queue.length=free.length=0
 }
 function poll(receive){
   if(gl.isContextLost()){reset();return}
   if(!queue.length)return
   // Consume the disjoint flag once, not once per query. Never ask for a
   // result on a query whose availability has not yet been observed.
   let n=0
   while(n<queue.length&&gl.getQueryParameter(queue[n].query,gl.QUERY_RESULT_AVAILABLE))n++
   if(!n)return
   if(gl.getParameter(ext.GPU_DISJOINT_EXT)){lost+=queue.length;reset();return}
   for(let i=0;i<n;i++){
     const {query,tag}=queue.shift()
     const ms=gl.getQueryParameter(query,gl.QUERY_RESULT)/1e6
     free.push(query)
     if(Number.isFinite(ms)&&ms>0)receive(tag,ms)
   }
 }
 function begin(tag){
   if(active||gl.isContextLost()||count>=limit&&!free.length)return false
   let query=free.pop()
   if(!query){
     query=gl.createQuery()
     if(!query)return false
     count++
   }
   gl.beginQuery(target,query)
   active={query,tag}
   return true
 }
 function end(){
   if(!active)return
   gl.endQuery(target)
   queue.push(active);active=null
 }
 return {begin,end,poll,reset,get pending(){return queue.length},get discarded(){return lost}}
}
