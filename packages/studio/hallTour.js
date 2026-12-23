// Four recorded camera moves, measured in the same metre and lens space
// as the native texture review. All scene geometry is drawn by the live planner.
const shots=[
 {
  "name": "aisle-gold",
  "frames": 78,
  "time": 1430,
  "eye": [
   9.0388,
   1.447,
   0.0584
  ],
  "axis": [
   0.9944998000853059,
   -0.10468233544006081,
   0.0034287427872685683
  ],
  "fov": 55.00343739258483,
  "focus": 1.6,
  "f": 0,
  "ev": 0
 },
 {
  "name": "rake4",
  "frames": 60,
  "time": 570,
  "eye": [
   0.25,
   0.926,
   -0.6900000000000002
  ],
  "axis": [
   -0.372892674723101,
   0.3811283411587034,
   0.8459859577460295
  ],
  "fov": 28.409272326265217,
  "focus": 2.0525522688939346,
  "f": 8,
  "ev": -0.31
 },
 {
  "name": "linen4",
  "frames": 54,
  "time": 1430,
  "eye": [
   -1.7009999999999998,
   1.24,
   3.2800000000000002
  ],
  "axis": [
   0.684761830256031,
   0.5302951296476546,
   0.49988829881923413
  ],
  "fov": 28.409272326265217,
  "focus": 0.8040539089620906,
  "f": 6.300000190734863,
  "ev": -0.13
 },
 {
  "name": "dinner",
  "frames": 72,
  "time": 1430,
  "eye": [
   -0.9499999999999997,
   1.26,
   3.24
  ],
  "axis": [
   0.7678976768716289,
   0.15900911490776148,
   0.6205233752498012
  ],
  "fov": 43.00268741602087,
  "focus": 1.5610208152333396,
  "f": 2.3499999046325684,
  "ev": 0
 }
]
const upAngle=Math.PI*2
export function hallPose(seconds){
 const frame=Math.min(263,Math.max(0,seconds*24))
 const i=frame<78?0:frame<138?1:frame<192?2:3
 const {eye,axis,frames,fov,time,f,focus,ev}=shots[i]
 const t=Math.min(1,(frame-[0,78,138,192][i])/(frames-1))
 const u=t-.36*Math.sin(upAngle*t)/upAngle
 const [x,y,z]=eye,[a,b,c]=axis
 const result={i,time,fov,focus,aperture:f,ev}
 if(i===0){
   const length=Math.hypot(a,c),tilt=.065*u-.033
   const h=Math.cos(tilt)*length+Math.sin(tilt)*b
   result.at=[x-1.43*u*a/length,y+.1*u-.055,z-1.43*u*c/length]
   result.axis=[a*h/length,b*Math.cos(tilt)-length*Math.sin(tilt),c*h/length]
 }else{
   const pivot=i===3?1.62:focus
   const turn=(i===3?.23:-.17)*(u-.5)
   const push=[0,.125,.063,.092][i]*(u-.5)
   const cs=Math.cos(turn),sn=Math.sin(turn),dx=a*cs+c*sn,dz=c*cs-a*sn
   result.at=[x-pivot*a+(pivot-push)*dx,y-push*b,z-pivot*c+(pivot-push)*dz]
   result.axis=[dx,b,dz]
   result.focus-=push
 }
 return result
}
export function applyPose(camera,pose){
 const [x,y,z]=pose.at,[a,b,c]=pose.axis
 camera.position.set(x,y,z)
 camera.lookAt(x-a,y-b,z-c)
 camera.fov=pose.fov
 camera.userData.cine={...camera.userData.cine,focus:pose.focus,aperture:pose.aperture,ev:pose.ev}
 camera.updateMatrixWorld(true)
 camera.updateProjectionMatrix()
}

