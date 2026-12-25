// The line can go quiet while the planner opens: the phone changes mast, a router forgets the connection. Nothing fails then, the
// browser says nothing, and the wait has no end. So the silent seconds are counted while #busy is up. After eleven a tiny question
// goes out, which makes a browser test its line, and after 24 an opening offers "Try again". Nobody is told that the line is slow or
// broken: this file can't know that.
const ASK=11,ASK_AGAIN=16,OFFER=24   // silent seconds, while somebody looks
const WORK=60                        // seconds while somebody looks: the longest that a device at work holds "Try again" back
const BEAT=1e3,BEAT_MOST=3e3         // milliseconds, like all that follow
const LOST=11e3,REFUSED=3e3          // once somebody is leaving: when to ask again, after silence and after a no
const PATIENCE=12e3                  // and when to say that nothing has come
const JUST=2e3                       // for so long a pressed link may still take away a planner that has opened meanwhile
const SIGNS=['beforeunload','pagehide']
const BEGUN=['pointerdown','keydown','wheel','click','beforeunload'] // somebody is at work in the open planner, or goes elsewhere

export function quietLine(host){
  let busy,again,why                    // the waiting screen, the button "Try again", the words before it
  let clock,last,quiet=0,due=ASK        // the beat, the time of the last one, the silent seconds, at how many of them to ask
  let offered=false,opened=false        // "Try again" is on the screen; the planner has been open
  const jobs=new Map                    // what this device is at work on, and for how many seconds more that counts, see atWork
  let left=false,stage=''               // this page is being left; how far leave() is with it: 'asking', 'gone' or, see leaving, 'overtaken'
  let by=null,presses=0                 // the control that was pressed, and how often
  let asked=0,refused=false,askAt       // the newest question, whether the line said no to it, when to ask again
  let tellAt,late=false                 // when to say that nothing has come, and whether that time is past
  let was=''                            // this page's own address, while it carries another one
  let soon=''                           // the same of a link that was pressed before, while the planner has only just opened
  let own=false                         // this file has just sent the page away, so the next "beforeunload" is its own doing

  const now=()=>host.performance.now()
  const address=()=>host.location.origin+host.location.pathname
  const offline=()=>host.navigator.onLine===false
  // The line of words. An end screen has none, whoever put it there: nobody waits then.
  const label=()=>busy.querySelector('.vv-activity-status__label')
  const write=(node,text)=>{if(node.textContent!==text)node.textContent=text}
  const wait=()=>{late=false;tellAt=now()+PATIENCE}
  /** Something arrived. A large file says so with every piece. */
  const came=()=>{quiet=0;due=ASK}
  /** A room has all its files and only this device is at work: an old one can take half a minute to get its graphics card ready, and to
   *  start afresh would throw that work away. So "Try again" waits, for a minute at most for each room. The questions go on: another
   *  room's files may still be on their way. */
  const atWork=job=>{
    const done=()=>{
      jobs.delete(job)
      came()
    }
    jobs.set(job,WORK)
    job.then(done,done)
    return job
  }
  // Past the cache, or it would never leave the device. Any answer will do, whatever it says.
  const ask=()=>host.fetch(address(),{method:'HEAD',cache:'no-store',redirect:'manual'})
  const nudge=()=>{if(!busy.hidden&&!host.document.hidden&&label()&&!stage)ask().catch(()=>{/* The browser has noticed by now. */})}

  // What is going on stands in the line of words. On an end screen the pressed control says it.
  function tell(){
    const line=label(),name=by?.dataset.words
    const trouble=offline()?'This device is offline. ':late?'No answer yet. ':by?'':'This is taking longer than it should. '
    const doing=by?.href?name.replace(/^Back /,'Going back ')+'…':'Trying again…'
    if(!line)write(by,trouble?trouble+name:doing)
    else if(by?.href&&!trouble)write(line,doing)
    else{
      write(why,trouble)
      write(again,trouble?'Try again':doing)
      if(!again.isConnected)line.replaceChildren(why,again)
    }
  }

  // Firefox lets a beat come late while a page loads, so the clock is read. But a page that slept, or was hard at work, has not been
  // waiting: three seconds are the most that one beat counts for.
  function beat(){
    const step=Math.min(now()-last,BEAT_MOST)/1e3
    last=now()
    if(stage&&last>=tellAt)late=true
    if(stage&&last>=askAt)question()
    if(offered&&!again.isConnected){offered=false;came()} // The planner wrote something else there: it is at work.
    if(!host.document.hidden&&label()){
      quiet+=step
      if(quiet>=due){due=due===ASK?ASK_AGAIN:due+ASK;nudge()}
      if(late||!opened&&!jobs.size&&quiet>=(offline()?ASK:OFFER))offered=true
      for(const [job,rest] of jobs){if(rest>step)jobs.set(job,rest-step);else jobs.delete(job)}
    }
    if(offered||by)tell()
  }

  // Asked for as long as this page is still here: the line can go quiet again while the next page is on its way. A browser may refuse to
  // ask anything by then, so a no counts only before.
  function question(){
    const newest=++asked,link=by?.href
    refused=false
    askAt=now()+LOST
    ask().then(()=>{
      if(soon==='asking'){soon='gone';own=true;host.location.assign(link)}
      if(stage!=='asking')return
      came()
      go()
    },()=>{
      if(stage!=='asking'||newest!==asked)return
      refused=true
      askAt=now()+REFUSED
    })
  }
  // Firefox alone listens to `hard`: it takes a new connection then, where it would wait a minute for the old one. Only a reload can ask
  // for that, so a link becomes this page's own address first, until somebody changes their mind or the planner opens after all.
  function go(hard=false){
    const link=by?.href
    stage='gone'
    own=true
    askAt=now()+LOST
    wait()
    if(link&&!hard){host.location.assign(link);return}
    if(link){
      was||=host.location.href
      host.history.replaceState(null,'',link)
    }
    host.location.reload(hard)
  }
  function ownAddress(){
    if(was)host.history.replaceState(null,'',was)
    was=''
  }

  /** Leaves this page, by the pressed link or to open it afresh. The line is freed first: full of files that never come, it would hold
   *  back a link and a reload as well. Then something tiny is asked for, and any answer will do to go, so nobody is sent to the browser's
   *  own error page while the line is dead. While the screen says that it is trying, another press changes nothing. After that a press
   *  goes without asking, because something on the way may never answer such a question. Only where the line has just said no is it asked
   *  once more. All that lasts while the waiting screen is up: once it is hidden the planner is open and stays. So whoever sends an open
   *  planner away for good keeps the screen up until it has gone. */
  function leave(control=null){
    const same=control&&control===by
    if(same&&!late&&!offline())return
    const insists=same&&!offline()&&!(refused&&presses===1)
    if(!same){
      ownAddress()
      if(by)write(by,by.dataset.words)
      if(control)control.dataset.words=control.textContent
      by=control
      presses=0
    }
    presses++
    left=true
    soon='' // This page is sent on by itself: that ends an older press as well.
    own=false
    for(const sign of SIGNS)host.addEventListener(sign,leaving)
    wait()
    if(insists)go(true)
    else{
      host.stop()
      stage='asking'
      question()
    }
    if(by)tell()
  }

  function forget(){
    if(by)write(by,by.dataset.words)
    by=null
    stage=''
    left=late=false
    // Somebody at work in the open planner may answer "Leave this page?" with no, so their going leaves no mark until the next leave().
    for(const sign of SIGNS)host.removeEventListener(sign,leaving)
    came()
  }
  // Nobody works yet in a planner that has only just opened, so a link pressed before may still take it away: for two seconds, or until
  // the first touch. Then it is called off. On a line that has died it would wait in the browser until the next file wakes that line up,
  // ten minutes later perhaps, and nobody would be asked "Leave this page?" then. stop() also breaks off what the open planner is fetching,
  // and in Firefox the page of somebody who goes elsewhere by the browser's own controls. So it comes only where our link is on its way.
  function briefly(how){
    const end=event=>{
      const leaves=event?.type==='beforeunload',gone=soon==='gone'
      if(leaves&&gone&&own){own=false;return}
      soon=''
      host.clearTimeout(timer)
      for(const sign of BEGUN)host.removeEventListener(sign,end,{capture:true})
      if(gone&&!leaves)host.stop()
    }
    const timer=host.setTimeout(end,JUST)
    for(const sign of BEGUN)host.addEventListener(sign,end,{capture:true})
    soon=how
  }
  // The planner is open, perhaps after all. Our own reload is called off, and so is a link once "No answer yet" is due.
  function over(){
    const how=stage,link=by?.href,off=how==='gone'&&(!link||was||now()>=tellAt)
    opened=true
    forget()
    if(off)host.stop()
    else if(link)briefly(how)
    ownAddress()
  }
  // The browser says this to our own going too, once each time. Any other is somebody who goes elsewhere by the browser's own controls:
  // no answer may take them back, and no stop() of ours may hold them up.
  const leaving=()=>{
    left=true
    if(own)own=false
    else if(stage)stage='overtaken'
  }
  // The browser kept this page and shows it again. What broke off when it was left doesn't come back by itself, so an opening starts afresh.
  // A planner that has been open doesn't: what only this page holds would go with it. Unless it was being loaded again, or sent on with no
  // control that anybody could press again: its waiting screen would stand for ever.
  function back(event){
    if(!event.persisted)return
    const sent=stage&&(label()||!by?.isConnected)
    forget()
    soon='' // Our link did go.
    if(opened&&!sent)return
    if(label())label().textContent='Trying again…'
    leave()
  }
  function shown(){
    host.clearInterval(clock)
    if(busy.hidden){over();return}
    last=now()
    clock=host.setInterval(beat,BEAT)
  }

  /** Looks after the opening screen from now on, and after every later wait on it. Whoever starts first calls it, before leave(). A second
   *  call changes nothing. */
  function watch(screen){
    if(busy)return
    busy=screen
    const {document}=host
    why=document.createTextNode('')
    again=document.createElement('button')
    again.type='button'
    again.addEventListener('click',()=>leave(by??again))
    // A file that never began is no sign of life, and neither is the answer to a question of ours.
    new host.PerformanceObserver(files=>{
      if(files.getEntries().some(file=>file.responseStatus!==0&&file.name!==address()))came()
    }).observe({type:'resource'})
    new host.MutationObserver(shown).observe(busy,{attributes:true,attributeFilter:['hidden']})
    document.addEventListener('visibilitychange',nudge)
    host.addEventListener('online',nudge)
    // Firefox breaks off what is under way as soon as somebody leaves, well before pagehide. Without this mark the broken-off script
    // would open the planner again, over the page that was asked for.
    for(const sign of SIGNS)host.addEventListener(sign,leaving)
    host.addEventListener('pageshow',back)
    busy.addEventListener('click',event=>{
      const link=event.target.closest('a[href]')
      // Only while the planner opens, couldn't, or is being loaded again, and only a plain press that takes this page away: no new tab, no
      // telephone number.
      if(opened&&label()&&!stage||!link||event.defaultPrevented||link.origin!==host.location.origin||link.target||
        event.button||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return
      event.preventDefault()
      leave(link)
    })
    shown()
  }
  return {came,atWork,watch,leave,beingLeft:()=>left}
}
export const {came,atWork,watch,leave,beingLeft}=quietLine(globalThis)
