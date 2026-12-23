// Use the chair poses measured by the 2D editor. Furniture scale and the
// chair's own scale are independent, including at the end of the fan.
const chairs=new WeakMap()
function parts(table){
  let list=chairs.get(table)
  if(!list){
    list=table.children.filter(child=>Number.isInteger(child.userData.dealSeat))
    chairs.set(table,list)
  }
  return list
}
function rest(seat){
 const {x,y,z,angle,scale}=seat.userData.home
 seat.visible=true
 seat.position.set(x,y,z)
 seat.rotation.set(0,angle,0)
 seat.scale.setScalar(scale)
}
export function restSeats(table){for(const seat of parts(table))rest(seat)}
function ease(x){
  if(x<=0)return 0
  if(x>=1)return 1
  return x*x*(3-2*x)
}

// Sweep clockwise or anticlockwise from the same local origin as the
// table. Each foot stays on the floor as the seat emerges past the hem.
// The last 26% of travel takes up a 2 cm overshoot and a slight counterturn.
export function fanSeats(table,progress,side=1){
  const direction=side<0?-1:1
  const list=parts(table)
  if(!list.length)return
  const count=1+Math.max(...list.map(v=>v.userData.dealSeat))
  for(const seat of list){
    const slot=seat.userData.dealSeat
    const order=direction>0?slot:count-1-slot
    const t=(progress-.26*order/Math.max(1,count-1))/.74
    if(t<=0){seat.visible=false;continue}
    if(t>=1||progress>=1){rest(seat);continue}
    const {x,y,z,angle,scale}=seat.userData.home
    const slide=ease(t/.74),settle=ease((t-.74)/.26)
    const push=slide-settle,yaw=-direction*.42*(1-slide)
    const c=Math.cos(yaw),s=Math.sin(yaw)
    const reach=.5+.5*slide+.017*push
    seat.visible=true
    seat.position.set((x*c+z*s)*reach,y,(z*c-x*s)*reach)
    seat.rotation.set(0,angle+yaw+direction*(.32*(1-ease(t/.7))-.045*push),0)
    seat.scale.setScalar(scale*ease(t/.71))
  }
}
