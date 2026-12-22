import * as T from './vendor/three.module.js'

// A shallow relief in the paper model, from the Stair 5 tread survey in
// stairs.js. Plan coordinates are full size. Compress only the rise so the
// descending flight stays legible at the low planner camera. No railwork.
export function clayStair(plane,upper){
  const points=[],colours=[]
  const clay=new T.Color(0xffdfb0)
  const level=y=>plane-.008+(y+.045)*.176
  const base=level(upper?-2.894:-3.595)
  function vertex([x,z],h,k){
    points.push(x,h,z)
    colours.push(clay.r*k,clay.g*k,clay.b*k)
  }
  // Run from the leading edge towards the next riser. A rolled lip and
  // a soft crease in the same material pick out each shallow step.
  function tread(path,y){
    const h=level(y)
    const [a,b]=path
    const dx=b[0]-a[0],dz=b[1]-a[1],length=Math.hypot(dx,dz)
    const depth=([x,z])=>Math.abs((x-a[0])*dz-(z-a[1])*dx)/length
    const high=Math.max(...path.slice(2).map(depth))
    const tone=1+.082*y
    // Each leading edge faces the previous, lower tread. Use an inset
    // ring on every outline, including both corners of the winders.
    const mid=path.reduce(([x,z],[u,v])=>[x+u/path.length,z+v/path.length],[0,0])
    const inset=path.map(([x,z])=>[x+(mid[0]-x)*.064,z+(mid[1]-z)*.064])
    const shade=p=>tone*(1.14-.36*depth(p)/high)
    for(const [j,p] of path.entries()){
      const k=(j+1)%path.length,q=path[k]
      const u=inset[j],v=inset[k]
      for(const r of [u,v,mid])vertex(r,h,shade(r))
      const r=h-.005,edge=j===0?1.23:.77
      vertex(p,r,tone*edge);vertex(q,r,tone*edge);vertex(u,h,shade(u))
      vertex(u,h,shade(u));vertex(q,r,tone*edge);vertex(v,h,shade(v))
      vertex(p,r,tone*.58);vertex(p,base,tone*.33);vertex(q,r,tone*.58)
      vertex(q,r,tone*.58);vertex(p,base,tone*.33);vertex(q,base,tone*.33)
    }
  }
  function run(a,b,z,y){
    y.forEach((h,i)=>tread([[a,z[i]],[b,z[i]],[b,z[i+1]],[a,z[i+1]]],h))
  }
  if(upper){
    // Leave the F.16 corridor on the original plan, outside the well.
    run(-2.995,2.945,[8.153,6.443],[-.045])
    run(-1.215,1.185,[8.153,8.217,8.493,8.772,9.053,9.336,9.615,9.865,11.713],
      [-2.754,-2.615,-2.473,-2.336,-2.183,-2.038,-1.895,-1.745])
  }else{
    run(-1.385,1.445,[5.443,5.71,5.988,6.27,7.66],[-3.455,-3.312,-3.173,-3.025])
    run(-1.215,1.185,[7.66,7.938,8.217,8.493,8.772,9.053,9.336,9.615,9.865,11.713],
      [-2.894,-2.754,-2.615,-2.473,-2.336,-2.183,-2.038,-1.895,-1.745])
  }
  for(const side of [-1,1]){
    const pivot=side<0?-1.215:1.185,end=side<0?-2.995:2.945
    const width=Math.abs(end-pivot),corner=Math.atan2(width,1.848)*10/Math.PI
    function rim(i){
      const a=i*Math.PI/10,s=Math.sin(a),c=Math.cos(a)
      const r=Math.min(width/s,1.848/c)
      return [pivot+side*s*r,9.865+c*r]
    }
    for(let i=0;i<5;i++){
      const path=[[pivot,9.865],rim(i)]
      if(i<corner&&i+1>corner)path.push([end,11.713])
      path.push(rim(i+1))
      tread(path,-1.745+(i+1)*.142)
    }
    run(pivot,end,[9.865,9.548,9.268,8.989,8.713,8.432,8.153],
      [-.897,-.756,-.603,-.461,-.318,-.179])
  }
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute(points,3))
  geometry.setAttribute('color',new T.Float32BufferAttribute(colours,3))
  const relief=new T.Mesh(geometry,new T.MeshBasicMaterial({
    vertexColors:true,side:T.DoubleSide,transparent:true,toneMapped:false,opacity:.82
  }))
  relief.material.forceSinglePass=true
  relief.layers.set(4)
  relief.name='Stair 5 · Clay relief'
  relief.renderOrder=29
  return relief
}
