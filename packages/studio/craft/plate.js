// The survey stores wall 33 as a chord. Its screen turns a quarter circle
// about planner (7.651, 7.270). Match the 18 segments of the upper floor
// in adam.js and its measured tangencies (1.052 m across, 1.049 m deep).
// The indexed wall path must retain the two endpoints and all 64 indices.
export function adamPlate(path) {
  const [x0,z0]=path[33], [x1,z1]=path[34]
  const arc=[]
  for(let i=1;i<18;i++){
    const a=i*Math.PI/36
    arc.push([x0+(x1-x0)*Math.sin(a),z1-(z1-z0)*Math.cos(a)])
  }
  return [...path.slice(0,34),...arc,...path.slice(34)]
}
