import {walkKey} from './footsteps.js'

// Scroll-in starts with free look. In Step inside, leave the cursor
// available for the controls until a click on the room captures it.
export function hallWalkInput(canvas,lens,active,look,redraw,free=()=>true){
  const locked=()=>document.pointerLockElement===canvas
  const editing=el=>el?.isContentEditable||el?.closest?.('input, textarea, select, [role="textbox"], [role="slider"], [role="dialog"]')
  const available=()=>active()&&!document.hidden&&!editing(document.activeElement)&&
    !document.querySelector?.('dialog[open]')
  let capture=false,paused=false,ctrl=false
  function release(){
    if(locked()||capture)paused=true
    capture=false
    if(locked())document.exitPointerLock()
  }
  function arrive(){
    paused=false
    if(!editing(document.activeElement)&&!document.hidden)canvas.focus({preventScroll:true})
  }
  function stop(){
    ctrl=false
    lens.stop()
    release()
  }
  function press(e){
    if(e.defaultPrevented||e.metaKey||e.altKey||!available())return false
    if(e.target!==canvas&&e.target!==document.body)return false
    const k=walkKey(e)
    if(!k||k.startsWith('arrow'))return false
    // Do not turn browser shortcuts into motion outside the walk canvas.
    if(k==='sprint')ctrl=true
    if(e.ctrlKey&&!locked()&&!ctrl)return false
    if(lens.press(e))redraw()
    return true
  }
  window.addEventListener('keyup',e=>{if(walkKey(e)==='sprint')ctrl=false})
  function move(e){
    if(e.movementX||e.movementY)look(e.movementX,-e.movementY)
  }
  canvas.addEventListener('pointermove',e=>{
    if(e.pointerType==='mouse'&&!e.buttons&&free()&&!paused&&!locked()&&available())move(e)
  })
  document.addEventListener('mousemove',e=>{
    if(locked()&&available())move(e)
  })
  function lock(){
    if(!available()||locked()||!canvas.requestPointerLock)return
    canvas.focus({preventScroll:true})
    capture=true
    try{
      canvas.requestPointerLock()?.catch(()=>{capture=false})
    }catch{capture=false}
  }
  canvas.addEventListener('click',e=>{
    if(e.defaultPrevented||e.button!==0||!e.detail||e.pointerType&&e.pointerType!=='mouse')return
    lock()
  })
  document.addEventListener('pointerlockerror',()=>{if(!locked())capture=false})
  document.addEventListener('pointerlockchange',()=>{
    canvas.classList?.toggle('mouse-look',locked()&&capture)
    if(locked()){
      if(!capture||!available())release()
    }else if(capture){
      capture=false
      paused=true
      ctrl=false
      lens.stop()
      redraw()
    }
  })
  document.addEventListener('focusin',e=>{
    if(e.target!==canvas&&(active()||capture))stop()
  })
  function escape(){
    if(!capture&&!locked())return false
    stop()
    redraw()
    return true
  }
  return {arrive,press,lock,locked,release,stop,escape}
}
