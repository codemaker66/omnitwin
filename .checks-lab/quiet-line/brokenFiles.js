// Safari keeps a file that was asked for ahead and broke off half way, and hands it to every later page too: a reload would lead back to
// the same broken script. It lets go of it once the file is asked for in another way. Nobody needs the answer.
// A link tells of its failure once and to whoever is listening by then, so index.html has this before its first link that asks ahead.
if(/^Apple/.test(navigator.vendor))addEventListener('error',({target:{rel,href}})=>{
 if(!/preload$/.test(rel))return
 const off=new AbortController()
 fetch(href,{method:'HEAD',signal:off.signal}).catch(()=>{})
 off.abort()
},true)
