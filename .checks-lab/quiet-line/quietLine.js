// The line can go quiet while the planner opens: the phone changes mast, a router forgets the connection. Nothing fails then, the
// browser says nothing, and the wait has no end. So the silent seconds are counted while #busy is up. After eleven a tiny question
// goes out, which makes a browser test its line, and after 24 an opening offers "Try again". Nobody is told that the line is slow or
// broken: this file can't know that.
const ASK=11,ASK_AGAIN=16,OFFER=24   // silent seconds, while somebody looks
const BEAT=1e3,BEAT_MOST=3e3         // milliseconds, like all that follow
const LOST=11e3,REFUSED=3e3          // once somebody is leaving: when to ask again, after silence and after a no
const PATIENCE=12e3                  // and when to say that nothing has come
const JUST=2e3                       // a link pressed this short before the planner opened still counts
const WORK=60e3                      // the longest that a device at work holds "Try again" back
const SIGNS=['beforeunload','pagehide']

export function quietLine(host){
  let busy,again,why                    // the waiting screen, the button "Try again", the words before it
  let clock,last,quiet=0,due=ASK        // the beat, the time of the last one, the silent seconds, at how many of them to ask
  let offered=false,opened=false        // "Try again" is on the screen; the planner has been open
  const jobs=new Set                    // what this device is at work on, see atWork
  let left=false,stage=''               // this page is being left; how far leave() is with it: 'asking', 'gone' or, see leaving, 'overtaken'
  let by=null,presses=0,pressed         // the control that was pressed, how often, and when last
  let asked=0,refused=false,askAt       // the newest question, whether the line said no to it, when to ask again
  let tellAt,late=false                 // when to say that nothing has come, and whether that time is past
  let was=''                            // this page's own address, while it carries another one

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
   *  start afresh would throw that work away. So "Try again" waits, for a minute at most. The questions go on: another room's files may
   *  still be on their way. */
  const atWork=job=>{
    const rest=()=>jobs.delete(job)
    const most=host.setTimeout(rest,WORK)
    const done=()=>{
      host.clearTimeout(most)
      rest()
      if(!left)came()
    }
    jobs.add(job)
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
      if(!opened&&(late||!jobs.size&&quiet>=(offline()?ASK:OFFER)))offered=true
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
      // The planner may have opened in the half second since the press. Nobody works in it yet.
      if(!stage&&link&&now()-pressed<JUST)host.location.assign(link)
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
   *  back a link and a reload as well. Then something tiny is asked for, and any answer will do to go, so nobody ends on the browser's own
   *  error page. While the screen says that it is trying, another press changes nothing. After that a press goes without asking, because
   *  something on the way may never answer such a question. Only where the line has just said no is it asked once more. */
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
    pressed=now()
    left=true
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
    left=false
    came()
  }
  // The planner is open, perhaps after all. Whatever was asked for while it opened must not take it away from somebody at work, minutes
  // later perhaps: our own reload is called off, and so is a link on a quiet line. And from now on "Leave this page?" may be answered
  // with no, so it leaves no mark.
  function over(){
    const off=stage==='gone'&&(!by?.href||was||quiet>=ASK)
    for(const sign of SIGNS)host.removeEventListener(sign,leaving)
    opened=true
    forget()
    if(off)host.stop()
    ownAddress()
  }
  // While leave() still asks, this can only be somebody who goes elsewhere by the browser's own controls. No answer may take them back.
  const leaving=()=>{
    left=true
    if(stage==='asking')stage='overtaken'
  }
  // The browser kept this page and shows it again. What broke off when it was left doesn't come back by itself, so an opening starts afresh.
  // A planner that has been open doesn't: what only this page holds would go with it.
  function back(event){
    if(!event.persisted)return
    forget()
    if(opened)return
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
      // Only while the planner opens or couldn't, and only a plain press that takes this page away: no new tab, no telephone number.
      if(opened&&label()||!link||event.defaultPrevented||link.origin!==host.location.origin||link.target||
        event.button||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return
      event.preventDefault()
      leave(link)
    })
    shown()
  }
  return {came,atWork,watch,leave,beingLeft:()=>left}
}
export const {came,atWork,watch,leave,beingLeft}=quietLine(globalThis)
