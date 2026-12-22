// The two pavilion lights shared a voxel contour with each pane cut around
// the glazing bars. Fit one sheet behind the swept joinery instead. This
// keeps the same glass material and the original transoms, stiles and doors.
export function restoreFans(g){
 const {position:p,finishCode,uv}=g.attributes
 const pane=!finishCode
 if(p.count!==(pane?14832:128278))return
 const source=g.index.array,free=new Int8Array(p.count)
 // Restrict the cut to front_glass_r2 and the two ground joinery
 // primitives. The north pane shares its source block with other glass.
 const ranges=pane?[[168,1332],[13134,14832]]:[[94374,95986],[106990,110754]]
 const inside=new Uint8Array(p.count)
 for(const [lo,hi] of ranges)for(let i=lo;i<hi;i++){
   const y=p.getY(i)
   if(y>-.8&&y<.02&&p.getZ(i)<-6.24&&Math.abs(Math.abs(p.getX(i)+.025)-9.034)<1.48&&
      (pane||finishCode.getX(i)===9))inside[i]=1
 }
 // Retain shared addresses at the transom. Only disconnected vertices
 // can move, since shellLight must keep its original byte addressing.
 const next=new source.constructor(source.length)
 let cursor=0
 for(let k=0;k<source.length;k+=3){
   const a=source[k],b=source[k+1],c=source[k+2]
   if(inside[a]&&inside[b]&&inside[c]){
     if(!free[a])free[a]=1
     if(!free[b])free[b]=1
     if(!free[c])free[c]=1
   }else{
     free[a]=free[b]=free[c]=-1
     next[cursor++]=a;next[cursor++]=b;next[cursor++]=c
   }
 }
 const pool=[]
 for(let i=0;i<free.length;i++)if(free[i]===1)pool.push(i)
 if(pool.length!==(pane?1932:2560))return
 function triangle(a,b,c){
   if(cursor+3>next.length)throw Error('Fanlight index budget exceeded')
   next[cursor++]=a;next[cursor++]=b;next[cursor++]=c
 }
 function strip(a,b){
   for(let i=1;i<a.length;i++){
     triangle(a[i-1],a[i],b[i-1])
     triangle(b[i-1],a[i],b[i])
   }
 }
 const span=1.431,rise=.765,spring=-.763
 const radius=(span*span+rise*rise)/(2*rise),centre=spring+rise-radius
 for(const side of [-1,1]){
   const cx=side*9.034-.025,glass=side>0?-6.395:-6.407
   const face=side>0?-6.434:-6.458
   function vertex(x,y,z){
     const id=pool.pop()
     if(id===undefined)throw Error('Fanlight vertex budget exceeded')
     p.setXYZ(id,cx+x,y,z)
     if(!pane)uv.setXY(id,-4,.72)
     return id
   }
   // All profiles finish just inside the retained transom. The spring
   // coordinate is common to the masonry, the rim and the centre light.
   function arc(r,z,hub=false){
     const cy=hub?spring:centre
     const cut=Math.acos((spring-.009-cy)/r),n=hub?28:48
     const pts=[]
     for(let i=0;i<=n;i++){
       const a=cut*(2*i/n-1)
       pts.push(vertex(r*Math.sin(a),cy+r*Math.cos(a),z))
     }
     return pts
   }
   if(pane){
     const origin=vertex(0,spring-.009,glass),edge=arc(radius,glass)
     for(let i=1;i<edge.length;i++)triangle(origin,edge[i-1],edge[i])
     continue
   }
   // Stop, face and painted putty bevel. Keep normals discontinuous at
   // the inner reveal so the broad front rail still reads as planed wood.
   for(const hub of [false,true]){
     const inner=hub?.266:radius-.072,outer=hub?.295:radius+.019
     const z=face+(hub?.006:0)
     if(hub)strip(arc(outer,glass+.004,true),arc(outer,z+.004,true))
     strip(arc(outer,z+.004,hub),arc(outer-.004,z,hub))
     strip(arc(outer-.004,z,hub),arc(inner+.005,z,hub))
     strip(arc(inner+.005,z,hub),arc(inner,z+.006,hub))
     strip(arc(inner,z+.006,hub),arc(inner,glass+.004,hub))
   }
   // Each side of a bead intersects the inner circle independently.
   // Keep the ends buried in the rebates, including the low oblique pair.
   for(const degrees of [-76,-56,-36,-18,0,18,36,56,76]){
     const t=degrees*Math.PI/180,s=Math.sin(t),c=Math.cos(t)
     const vertical=spring-centre,z=face+.011
     function edge(offset,depth){
       const projection=vertical*c
       const end=Math.sqrt((radius-.065)**2-(vertical*s+offset)**2)-projection
       return [.289,end].map(d=>vertex(d*s-offset*c,spring+d*c+offset*s,depth))
     }
     strip(edge(.014,glass+.002),edge(.014,z+.005))
     strip(edge(.014,z+.005),edge(.010,z))
     strip(edge(.010,z),edge(-.010,z))
     strip(edge(-.010,z),edge(-.014,z+.005))
     strip(edge(-.014,z+.005),edge(-.014,glass+.002))
   }
 }
 g.setIndex(new g.index.constructor(next.subarray(0,cursor),1))
}
