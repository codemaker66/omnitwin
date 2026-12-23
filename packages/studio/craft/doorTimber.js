// Hall-facing joinery. Coordinates are metres in the surveyed door elevation.
// D02 fields follow the two open leaves in T-597, reconstructed closed within
// the planner jambs. Left is the knob side in rectilinear Matterport view 019.
// Each row [distance from seam, sill, distance from seam, head].
// Fit common rails through corresponding left/right corners. This removes
// perspective errors from the open poses without rotating the grain.
const centre=[
 [.107,.241,.305,.770],[.395,.241,.598,.770],[.099,1.001,.590,1.767],
 [.107,1.928,.305,2.216],[.395,1.928,.598,2.216]
]
// Inset, projection and local reflectance. A turned bead rises proud of the
// door, falls to a narrow quirk, then sweeps down to the floating field.
// Narrower depth here leaves the backing in front of the uncut wall shell.
const ovolo=[
 [0,16.5,.86],[1,16.7,.88],[2.2,17.6,1.04],[3.2,19.5,1],[4,20.6,1.04],
 [5.4,21.35,1.11],[6.8,21.5,1.1],[8,21.2,1.07],[9.4,20.3,.96],[10.3,18.7,.86],
 [10.9,16.05,.65],[11.2,15.75,.54],[12.5,15.75,.5],[12.9,16.4,.7],
 [13.5,16.6,.93],[14.3,16.22,.9],[15.3,15.4,.89],[16.5,13.3,.82],
 [19.3,8.4,.74],[20.5,7.1,.68],[22.1,6.5,.61],[23.2,6.3,.6],
 [23.6,4.1,.36],[24,3.5,.44],[25,3.5,.5]
]
// Rounded cyma between the stepped fillets of the doorcase.
const caseProfile=[
 [0,9,.46],[1,66,.62],[3,70,.8],[5,72,.95],[9,72,.98],
 [10,83,.52],[12,88,.94],[15,90,1.02],[20,91,1.05],
 [24,93,1.02],[28,97,.92],[30,104,.92],[33,109,1.03],[36,111,1.08],
 [40,112,1.09],[44,111,1.09],[48,108,1.05],[50,104,.95],
 [51,101,.76],[51.7,91,.69],[53,89,.56],[55,89,.63],[56,91,.79],
 [58,92,.96],[60,91,1],[62,89,1],[63,82,.72],[64,80,.8],
 [69,79,.89],[81,78,1.01],[111,76,1.12],[120,75,1.09],[126,73,1.03],
 [131,70,.93],[136,65,.98],[141,61,1],[144,60,.95],[145,58,.69],
 [147,58,.77],[148,60,.92],[149,62,1.01],[152,63,1.1],[154,62,1.06],
 [155,61,.96],[156,57,.94],[158,56,.91],[163,56,.8],[164,52,.59],
 [166,49,.71],[171,48,.92],[175,46,1.04],[178,44,1.02],[179,40,.94],
 [180,34,.87],[180,16,.48],[180,1,.3]
]
const mm=.001
export function doorTimber(T,b,pos,{x,w,top,columns,seam,main}){
 const xyz=[],normal=[],colors=[],uv=[],indices=[]
 const face=.0165, base=new T.Color(), axis=pos(1,0,0),o=pos(0,0,0)
 const c=axis[0]-o[0],s=o[2]-axis[2]
 // Each member is cut from its own run, with no grain crossing a mitre.
 let part=0
 function board(rgb,horizontal=false){
   base.setHex(rgb)
   const id=++part+13*x
   const U=id*.31891%1,V=id*.72917%1
   return (a,y,z,shade,nx=0,ny=0,nz=1)=>{
     xyz.push(...pos(a,y,z))
     normal.push(c*nx+s*nz,ny,-s*nx+c*nz)
     colors.push(base.r*shade,base.g*shade,base.b*shade)
     uv.push(U+((horizontal?y:a-x)+z*.38)/.818,V+((horizontal?a-x:y)+z*.27)/1.615)
     return xyz.length/3-1
   }
 }
 const quad=(a,b,c,d)=>indices.push(a,b,c,a,c,d)
 function flat(u,v,r,t,z,color,horizontal=false,low=1,high=1){
    const at=board(color,horizontal)
    quad(at(u,v,z,low),at(r,v,z,low),at(r,t,z,high),at(u,t,z,high))
 }
 // Each long section has continuous normals across a round, split along
 // the mitre. A vertical face at a sharp return keeps its own tangent.
 function trim(l,v,r,t,profile,rgb,openFoot=false){
   const cross=profile.slice(1).map(([i,z],j)=>{
     const [u,h]=profile[j],len=Math.hypot(i-u,z-h)
     return [(h-z)/len,(i-u)/len]
   })
   for(let side=openFoot?1:0;side<4;side++){
     const [dx,dy]=[[0,1],[-1,0],[0,-1],[1,0]][side]
     const at=board(rgb,side%2===0)
     function row(j){
       const [u,h,tint]=profile[j],i=u*mm,z=h*mm
       const a=cross[j-1]??cross[0],b=cross[j]??a
       const norm=Math.hypot(a[0]+b[0],a[1]+b[1])
       const slope=(a[0]+b[0])/norm
       const p=(x,y)=>at(x,y,z,tint*(side===2?.95:1),slope*dx,slope*dy,(a[1]+b[1])/norm)
       const foot=openFoot?v:v+i
       const point=[[l+i,foot],[r-i,foot],[r-i,t-i],[l+i,t-i]]
       return [p(...point[side]),p(...point[(side+1)%4])]
     }
     let [a,b]=row(0)
     for(let j=1;j<profile.length;j++){
       const [c,d]=row(j)
       quad(a,b,d,c)
       a=c;b=d
     }
   }
 }
 function field(l,v,r,t){
   trim(l,v,r,t,ovolo,0x632c1b)
   const paint=board(0x713523)
   function ring(d,shade,topShade){
     const z=.0035
     return [paint(l+d,v+d,z,shade),paint(r-d,v+d,z,shade),
             paint(r-d,t-d,z,topShade),paint(l+d,t-d,z,topShade)]
   }
   let a=ring(.025,.56,.37)
   for(const [d,m,n] of [[.031,.87,.68],[.047,1,.93],[.067,1.04,.995]]){
     const b=ring(d,m,n)
     for(let i=0;i<4;i++)quad(a[i],a[(i+1)%4],b[(i+1)%4],b[i])
     a=b
   }
   quad(...a)
 }
 // A staved frame surrounding each group of mortised panels. The cross
 // rails terminate at the stiles, including between split fields.
 flat(x-w/2-.002,0,x+w/2+.002,top,.0013,0x21120e)
 for(const hand of [-1,1]){
   const side=hand<0?0:1
   const [u,r]=columns[side]
   const panels=main?centre.map(([a,b,c,d])=>[seam+hand*(hand===1?a:c),b,seam+hand*(hand===1?c:a),d]):
     [[u,.195,r,.705],[u,.94,r,1.7],[u,1.88,r,2.158]]
   const rows=main?[panels.slice(0,2),[panels[2]],panels.slice(3)]:panels.map(p=>[p])
   const l=hand<0?x-w/2+.0025:seam+.00265
   const h=hand<0?seam-.00265:x+w/2-.0025
   const left=Math.min(...panels.map(a=>a[0])),right=Math.max(...panels.map(a=>a[2]))
   const line=hand<0?0x773825:0x753725
   function stile(a,b,color,returnLeft){
     const at=board(color)
     let prev
     const size=b-a
     for(const d of [0,.003,.014,size-.014,size-.003,size]){
       const edge=returnLeft?d:size-d
       const inside=hand<0?!returnLeft:returnLeft
       const k=inside?(edge<.001?.42:edge<.005?.82:1):(edge<.001?.31:edge<.009?.51:edge<.02?.79:1)
       const low=at(a+d,.006,face,.88*k),high=at(a+d,top-.005,face,.94*k)
       if(prev)quad(prev[0],low,high,prev[1])
       prev=[low,high]
     }
   }
   stile(l,left,line,true)
   stile(right,h,0x713321,false)
   let base=.006
   for(const group of rows){
     const bot=Math.min(...group.map(p=>p[1])),head=Math.max(...group.map(p=>p[3]))
     flat(left,base,right,bot,face,0x743522,true,.91,1.02)
     let last=left
     for(const [a,b,c,d] of group.sort((a,b)=>a[0]-b[0])){
       if(a>last)flat(last,bot,a,head,face,0x713121)
       if(b>bot)flat(a,bot,c,b,face,0x713121,true)
       if(d<head)flat(a,d,c,head,face,0x713121,true)
       field(a,b,c,d)
       last=c
     }
     if(last<right)flat(last,bot,right,head,face,0x723422)
     base=head
   }
   flat(left,base,right,top-.005,face,0x6c301d,true,.95,.78)
   // Bevel into the narrow latch gap, edge returning to the backing.
   for(const [a,direction] of [[l,-1],[h,1]]){
     const p=board(0x472219)
     const rows=[[0,face,1,0,1],[.0008,.0158,.96,.77,.638],[.001,.014,.8,1,0],[.001,.0013,.42,1,0]]
     let previous
     for(const [dist,z,k,nx,nz] of rows){
       const row=[.006,top-.005].map(y=>p(a+direction*dist,y,z,k,direction*nx,0,nz))
       if(previous)direction>0?quad(row[0],row[1],previous[1],previous[0]):quad(previous[0],previous[1],row[1],row[0])
       previous=row
     }
   }
 }
 trim(x-w/2-.18,0,x+w/2+.18,top+.18,caseProfile,0x803e24,true)
 const g=new T.BufferGeometry()
 for(const [id,data,n] of [['position',xyz,3],['normal',normal,3],['color',colors,3],['uv',uv,2]]){
   g.setAttribute(id,new T.Float32BufferAttribute(data,n))
 }
 g.setIndex(indices)
 b.geo(g,0xffffff,'doorWood')
}

// A returned timber section. Ease the exposed edge of the feet, clock case,
// bracket ledges and cornice. Its highlight rolls across the section rather
// than switching between the front face and a square return in one step.
export function caseMember(T,b,pos,u,v,t,w,h,depth,color){
 const xyz=[],uv=[],ix=[],normal=[],rgb=[]
 const ease=Math.min(.0054,w*.126,h*.143,depth*.22)
 const front=t+depth/2,left=u-w/2,right=u+w/2,bottom=v-h/2,top=v+h/2
 const offsets=[[0,1],[-1,0],[0,-1],[1,0]]
 for(let j=0;j<4;j++){
   const [du,dv]=offsets[j]
   const bevel=[
     [0,depth,0,.69],[0,ease,0,.86],
     [.134*ease,.5*ease,.5,.98],[.5*ease,.134*ease,.866,1.05],[ease,0,1,1.]
   ]
   for(const [i,z,n,gloss] of bevel){
     const q=[ [left+i,bottom+i],[right-i,bottom+i],[right-i,top-i],[left+i,top-i] ]
     const start=xyz.length/3
     for(const [x,y] of [q[j],q[(j+1)%4]]){
       xyz.push(...pos(x,y,front-z))
       // The rear elevation has its survey X and Z axes reversed.
       const side=Math.sqrt(1-n*n)
       normal.push(du*side,-dv*side,-n)
       const a=x+(front-z)*.59,d=y+(front-z)*.81
       uv.push((w>h?d:a)/.818+u*.46,(w>h?a:d)/1.615+v*.74)
       rgb.push(gloss,gloss,gloss)
     }
     if(z<depth)ix.push(start-2,start-1,start+1,start-2,start+1,start)
   }
 }
 ix.push(8,18,28,8,28,38)
 // Close the back. Split its normals for adjacent steps visible from below.
 for(let j=0;j<4;j++){
   const start=j*30
   xyz.push(...xyz.slice(start,start+3))
   normal.push(0,0,1)
   rgb.push(.6,.6,.6)
   uv.push(...uv.slice(j*20,j*20+2))
 }
 ix.push(40,43,42,40,42,41)
 const g=new T.BufferGeometry()
 for(const [id,data,n] of [['position',xyz,3],['normal',normal,3],['color',rgb,3],['uv',uv,2]]){
   g.setAttribute(id,new T.Float32BufferAttribute(data,n))
 }
 g.setIndex(ix)
 b.geo(g,color,'doorWood')
}
