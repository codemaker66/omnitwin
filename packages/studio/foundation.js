// Recut the Glassford Street podium from its actual spring lines. The
// compressed elevation uses a 54 mm grid here, wider than complete mortar
// joints. Lay the voussoirs on the same circles as the entrance lining and
// pavilion fanlights. March the adjoining bed joints up to the radial cuts.
// Dimensions are metres. Use the M8 front mesh as the source of the openings. The
// stepped coursing and joint treatment follow the street photographs.
export function restoreFoundation(g) {
 const {position:p,normal,uv,finishCode:f}=g.attributes
 if(!f||!normal||!uv||p.count!==128278)return
 // Addresses of front_rustication, front_rustication_hidden,
 // front_flat_arches and front_voussoirs in the current opaque batch.
 // Exclude the first 82 repaired stones (20) and the structural backing.
 const pool=[]
 for(const [begin,end] of [[59328,65784],[102225,102740]]){
   for(let i=begin;i<end;i++)if(f.getX(i)===13)pool.push(i)
 }
 if(pool.length!==5987)return
 const cut=i=>((i>=59328&&i<65784)||(i>=102225&&i<102740))&&f.getX(i)===13
 // Copy consecutive source runs directly. The replacement has 52 more
 // triangles in the same draw call. The original buffers remain valid.
 const ix=g.index.array,indices=new Uint32Array(ix.length+52*3)
 let at=0,start=0
 for(let k=0;k<ix.length;k+=3){
   const excluded=cut(ix[k])
   if(excluded!==cut(ix[k+1])||excluded!==cut(ix[k+2]))return
   if(!excluded)continue
   if(start<k){
     indices.set(ix.subarray(start,k),at)
     at+=k-start
   }
   start=k+3
 }
 indices.set(ix.subarray(start),at)
 at+=ix.length-start
 if(ix.length-at!==3495*3)return
 function tri(a,b,c){
   indices[at++]=a
   indices[at++]=b
   indices[at++]=c
 }
 let seed=0xb719d24f
 // Separate the hewn face from the fillet. Two normals across the lip
 // give a rolled glint without rounding the broad face into a cushion.
 // turn is +1 or -1 for the course returns. In that frame u is signed
 // depth, z runs inwards along x. Keep the visibility byte plane intact.
 function stone(z,poly,turn=0,depth=turn?.054:.030){
   let area=0
   const n=poly.length
   for(let j=0;j<n;j++){
     const [x,y]=poly[j],[X,Y]=poly[(j+1)%n]
     area+=x*Y-X*y
   }
   if(area>0)poly.reverse()
   // The front shader reads one stable quarry variation per stone.
   seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5
   const tint=-5-(seed>>>0)/4294967296
   const light=turn?.56:.77
   function vertex(x,y,d,nx,ny,nz,sky){
     const i=pool.pop()
     if(i===undefined)throw Error('Podium vertex budget exceeded')
     if(turn){
       p.setXYZ(i,-turn*d-.025,y,turn*x)
       normal.setXYZ(i,-turn*nz,ny,turn*nx)
     }else{
       p.setXYZ(i,x-.025,y,d)
       normal.setXYZ(i,nx,ny,nz)
     }
     uv.setXY(i,tint,sky)
     return i
   }
   const edges=poly.map(([x,y],i)=>{
     const [X,Y]=poly[(i+1)%n],len=Math.hypot(X-x,Y-y)
     return [(y-Y)/len,(X-x)/len]
   })
   const face=[],lip=[],root=[]
   for(let i=0;i<n;i++){
     const [x,y]=poly[i],a=edges[(i+n-1)%n],b=edges[i]
     const dx=a[0]+b[0],dy=a[1]+b[1]
     const scale=1/(1+a[0]*b[0]+a[1]*b[1]),len=Math.hypot(dx,dy)
     const px=x-.016*dx*scale,py=y-.016*dy*scale
     face.push(vertex(px,py,z,0,0,-1,light))
     lip.push(vertex(px,py,z,.60*dx/len,.60*dy/len,-.80,light))
     root.push(vertex(x-.005*dx*scale,y-.005*dy*scale,z+depth,.96*dx/len,.96*dy/len,-.28,.24))
   }
   for(let j=1;j<n-1;j++)tri(face[0],face[j],face[j+1])
   for(let j=0;j<n;j++){
     const k=(j+1)%n
     tri(lip[j],root[j],root[k])
     tri(lip[j],root[k],lip[k])
   }
 }

 // Segmental heads. Eleven radial stones each, stepped out to meet
 // the straight courses. A four-part arc on each soffit keeps the
 // silhouette smooth at the pedestrian camera's closest approach.
 function segment(cx,z,span,spring,crown){
   const rise=crown-spring,r=(span*span+rise*rise)/(2*rise)
   const cy=crown-r,step=Math.asin(span/r)/5.5
   const count=cx?2:3
   const spoke=(i,y)=>(y-cy)*Math.tan((i+.5)*step)
   for(let i=-5;i<=5;i++){
     const top=.642-.324*Math.max(0,Math.abs(i)-count)
     const poly=[[cx+spoke(i-1,top),top],[cx+spoke(i,top),top]]
     for(let s=0;s<=4;s++){
       const a=(i+.5-s/4)*step
       poly.push([cx+r*Math.sin(a),cy+r*Math.cos(a)])
     }
     stone(z,poly)
   }
   // Quoins: terminate each bed at the joint of the relevant wedge,
   // including the narrower course just below the pavilion spring.
   for(const sign of [-1,1]){
     const end=cx?Math.abs((cx*sign>0?11.664:6.318)-Math.abs(cx)):3.51
     const run=(a,b,x,y)=>stone(z,[[cx+sign*x,a],[cx+sign*y,b],[cx+sign*end,b],[cx+sign*end,a]])
     for(let i=count;i<=5;i++){
       const b=.642-.324*(i-count)
       const a=i<5?b-.324:cx?-.601:spring
       const x=spoke(i,a),y=spoke(i,b)
       // Fill from the outer corner inwards, keeping full stones at
       // the edge and avoiding a sliver against the diagonal cut.
       let edge=end
       for(let q=end-((i-count)%2?.702:.351);q>Math.max(x,y)+.235;q-=.702){
         stone(z,[[cx+sign*q,a],[cx+sign*q,b],[cx+sign*edge,b],[cx+sign*edge,a]])
         edge=q
       }
       stone(z,[[cx+sign*x,a],[cx+sign*y,b],[cx+sign*edge,b],[cx+sign*edge,a]])
     }
     if(cx){
       run(spring,-.601,span,spoke(5,-.601))
       const foot=cx+sign*span
       for(let i=1;i<=6;i++){
         const hi=i===1?spring:-.277-.324*i,lo=-.277-.324*(i+1)
         const joint=i%2?.52:.71
         stone(z,[[foot,lo],[foot,hi],[foot+sign*joint,hi],[foot+sign*joint,lo]])
         run(lo,hi,span+joint,span+joint)
       }
     }
   }
 }

 function jack(side,outer){
   const z=outer?(side>0?-6.543:-6.433):-6.335
   const a=outer?11.664:3.510,b=outer?15.292:6.318
   const left=outer?12.252:3.750,right=outer?14.654:6.141
   const bottom=outer?-.712:-.721,top=-.006
   const l=outer?11.81:3.568,r=outer?15.096:6.258
   const bed=(y0,y1,x0,x1,x2=x0,x3=x1)=>stone(z,[
      [side*x0,y0],[side*x2,y1],[side*x3,y1],[side*x1,y0]])
   const foot=k=>left+(right-left)*k/9,head=k=>l+(r-l)*k/9
   for(let j=0;j<9;j++){
     bed(bottom,top,foot(j),foot(j+1),head(j),head(j+1))
   }
   bed(bottom,top,a,left,a,l)
   bed(bottom,top,right,b,r,b)
   for(let i=1;i<=8;i++){
     const hi=i===1?bottom:-.277-.324*i,lo=-.277-.324*(i+1)
     bed(lo,hi,a,left)
     bed(lo,hi,right,b)
   }
   // Dressed lintel cap with the oversailing fillet below it.
   bed(.056,.642,a,b)
   stone(z-.024,[[side*a,.004],[side*a,.069],[side*b,.069],[side*b,.004]],0,.057)
 }
 segment(0,-7.191,1.416,-.304,.191)
 for(const side of [-1,1]){
   segment(9.034*side,-6.597,1.431,-.763,.002)
   jack(side,true)
   jack(side,false)
   for(const [x,z,back,turn] of [[3.510,-7.191,-6.312,side],[6.318,-6.597,-6.312,-side],[11.664,-6.597,side>0?-6.522:-6.412,side]]){
     for(let i=0;i<12;i++){
       const y=k=>k<3?.642-k*.324:-.277-(k-3)*.324
       const a=y(i+1),b=y(i)
       stone(-turn*side*x,[[turn*z,a],[turn*z,b],[turn*back,b],[turn*back,a]],turn)
     }
   }
 }
 if(at!==indices.length)throw Error('Unexpected podium index count')
 g.setIndex(new g.index.constructor(indices,1))
}
