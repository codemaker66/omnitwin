// An uninterrupted move from the displayed lens, including its off-axis
// shift. Work in the actual survey rather than a sequence of saved poses.
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x))
const smooth=t=>t*t*(3-2*t)
const halfTurn=Math.PI
export function glideBearing(from,preferred){
  // A room has two ends. Choose the closer reverse angle, then keep the
  // dolly on the same side of the cutaway throughout. Crossing .325 in
  // updateSections would insert a whole wall across the composition.
  const delta=preferred-from
  const turn=delta-halfTurn*Math.round(delta/halfTurn)
  const axis=halfTurn/2
  const center=axis*Math.round(from/axis)
  const offset=from-center
  const limit=Math.asin(.325)
  const lo=offset<=-limit?-axis+limit:offset>=limit?limit:-limit
  const hi=offset>=limit?axis-limit:offset<=-limit?-limit:limit
  return center+clamp(offset+clamp(turn,-.32,.32),Math.min(offset,lo+.045),Math.max(offset,hi-.045))
}

export function glideDuration(from,to,zoom){
  const span=Math.hypot(to.x-from.x,to.floor-from.floor,to.z-from.z)
  return 2.06+Math.min(.51,span*.024)+Math.min(.36,Math.abs(Math.log(zoom))*.24)
}

export function glideCue(t,reveal=.075){
  // Broaden the middle of the move. The ease has a flat tangent at each
  // endpoint. The colour change finishes just ahead of the camera.
  const u=clamp(t,0,1)
  const progress=smooth(u)
  const crane=16*u*u*(1-u)*(1-u)
  return {progress,crane,blend:smooth(clamp((u-reveal)/(.865-reveal),0,1))}
}
