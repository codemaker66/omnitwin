// Private review link only. The planner's own pointer handler owns the
// raycast, dwell, drawing and retreat. Deliberately never send a click.
export function playHover(canvas, targets) {
  const cursor = document.createElement('div')
  cursor.setAttribute('aria-hidden', 'true')
  cursor.style.cssText = 'position:fixed;left:0;top:0;width:30px;height:36px;filter:drop-shadow(0 1.4px 2px #523a2a55);pointer-events:none;z-index:2147483647;will-change:transform'
  cursor.innerHTML = '<svg width="29" height="35" viewBox="0 0 29 35"><path stroke="#fffcf3" stroke-linejoin="round" stroke-width="2.2" fill="#123b33" d="M3 3 L4 28 L10.6 21.7 L15.3 32 L20.6 29.6 L15.7 19.7 L25 19 Z"/></svg>'
  const control = new AbortController()
  let raf, previous, origin, sent = false, distance = 0
  function stop() {
    control.abort()
    cancelAnimationFrame(raf)
    cursor.remove()
    if (sent) canvas.dispatchEvent(new PointerEvent('pointerleave', {pointerType:'mouse'}))
  }
  const options = {capture:true, signal:control.signal, passive:true}
  for (const event of ['pointerdown','wheel','keydown','pagehide','resize','visibilitychange']) {
    window.addEventListener(event, stop, options)
  }
  window.addEventListener('pointermove', e => {
    if (!e.isTrusted) return
    distance += Math.hypot(e.movementX, e.movementY)
    if (distance > 6) stop()
  }, options)
  const move = ([clientX, clientY]) => {
    if (previous && previous[0] === clientX && previous[1] === clientY) return
    previous = [clientX, clientY]
    cursor.style.transform = 'translate3d('+(clientX-3)+'px,'+(clientY-3)+'px,0)'
    sent = true
    canvas.dispatchEvent(new PointerEvent('pointermove', {
      pointerType:'mouse', isPrimary:true, clientX, clientY, bubbles:true
    }))
  }
  function start() {
    if (document.hidden || !document.getElementById('busy').hidden) {
      raf = requestAnimationFrame(start)
      return
    }
    const positions = targets()
    if (!positions) return stop()
    const [saloon, lady] = positions
    const rect = canvas.getBoundingClientRect()
    const from = [rect.right - rect.width * .17, rect.top + rect.height * .78]
    const exit = [rect.left + rect.width * .18, rect.top + rect.height * .69]
    function travel(a, b, t) {
      const u = t*t*(3-2*t)
      move([a[0]+(b[0]-a[0])*u, a[1]+(b[1]-a[1])*u+Math.sin(Math.PI*u)*12])
    }
    function tick(now) {
      origin ??= now
      const t = now - origin
      if (t < 500) move(from)
      else if (t < 1125) travel(from,saloon,(t-500)/625)
      else if (t < 5450) move(saloon)
      else if (t < 6110) travel(saloon,lady,(t-5450)/660)
      else if (t < 10660) move(lady)
      else if (t < 11120) travel(lady,exit,(t-10660)/460)
      else return stop()
      raf = requestAnimationFrame(tick)
    }
    document.body.append(cursor)
    tick(performance.now())
  }
  const timer = setTimeout(start, 1250)
  control.signal.addEventListener('abort', () => clearTimeout(timer), {once:true})
}
