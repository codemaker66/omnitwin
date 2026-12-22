// The ornamental courses use the original elevation axes. The compressed
// mesh had snapped the narrow waists of adjacent balusters to one another
// and flattened the 13 flowers onto the back of their sockets. Reuse only
// those parts' own vertex slots. Leave the shell-light addresses intact.
// Coordinates below are millimetres from the centreline (+x to the south,
// +y up, +depth towards the street). Profiles in shadow are interpretations
// of the street photos, the high frieze detail and the front elevation.
export function restorePediment(g){
 const {position:p,finishCode,color,uv}=g.attributes
 if(p.count!==128278)return
 const retired=new Uint8Array(p.count)
 // The cornice and rake, pavilion bosses, through and blind balustrades,
 // then the attic medallions. The same ranges apply in the linked viewers.
 for(const [start,end] of [[17511,18207],[73013,74163],[74575,81713],[83266,87668],[93110,94374]]){
   retired.fill(1,start,end)
 }
 // The two smaller gables share a primitive with the stone architraves.
 for(let j=68792;j<69879;j++){
   if(Math.abs(p.getX(j))<6.2&&p.getY(j)>3.8&&p.getY(j)<4.5)retired[j]=1
 }
 const idx=g.index.array,keep=[],pool=[]
 for(let j=0;j<idx.length;j+=3){
   const a=idx[j],b=idx[j+1],c=idx[j+2]
   if(retired[a]&&retired[b]&&retired[c])continue
   keep.push(a,b,c)
   retired[a]=retired[b]=retired[c]=0
 }
 for(let j=0;j<retired.length;j++)if(retired[j])pool.push(j)
 if(pool.length!==14769)throw Error('Unexpected cornice ranges')
 function point(x,y,d,sky,metal=false){
   const j=pool.pop()
   if(j===undefined)throw Error('Out of cornice vertices')
   p.setXYZ(j,(x-25)*.001,y*.001,-d*.001)
   finishCode.setX(j,metal?3:12)
   color.setXYZ(j,.49,.407,.337)
   // Same local sky convention as the swept entrance. This also rejects
   // the stale shadow of the simplified railings in the horizon texture.
   uv.setXY(j,-1.7,sky)
   return j
 }
 function quad(a,b,c,d){
   keep.push(a,b,d,b,c,d)
 }
 function face(a,b,c,d,metal=false){
   const v=pt=>point(...pt,metal)
   quad(v(a),v(b),v(c),v(d))
 }

 // Horizontal cornices. Vary width with projection so the profile also
 // wraps around the two mitred returns. Never share normals across creases.
 function beam(cx,back,sections){
   function ring([y,w,d,s]){
     return [[cx-w,y,back,s],[cx-w,y,d,s],[cx+w,y,d,s],[cx+w,y,back,s]]
   }
   let lo=ring(sections[0])
   face(...lo)
   for(let j=1;j<sections.length;j++){
     const hi=ring(sections[j])
     for(let k=0;k<4;k++){
       const n=(k+1)%4
       face(lo[k],hi[k],hi[n],lo[n])
     }
     lo=hi
   }
   face(...lo.reverse())
 }
 function block(cx,w,b,t,near,far,s){
   beam(cx,far,[[b,w,near,s],[t,w,near,s]])
 }

 // The tympanum, undercut fillets, projecting corona and folded lead
 // weathering are separate planes. Each side is swept in a single span
 // from its true springing to the mitre. No horizontal staircase at apex.
 function gable(cx,y,w,h,back,d,projection,depth){
   let last
   const profile=[
     [0,0,.44],[.04,.08,.51],[.11,.11,.68],[.15,.11,.46],
     [.22,.25,.65],[.27,.32,.76],[.29,.76,.34],[.31,.80,.56],
     [.59,.80,.69],[.64,.84,.76],[.70,.85,.51],[.76,.94,.66],
     [.86,.96,.72],[.93,.96,.78],[.94,1,.77],[1,1,.92]
   ]
   const inner=h-depth
   const central=w>3000
   const sky=central?.31:.65
   keep.push(point(cx-inner*w/h,y,d,sky),point(cx,y+inner,d,.33),point(cx+inner*w/h,y,d,sky))
   // The joint field here is clipped to the inside of the sloping bed.
   // A narrow bevel around each ashlar softens the seam in grazing light.
   if(central){
     for(let j=0;j<3;j++){
       const width=H=>(inner-H)*w/h
       const low=j*inner/3+3, high=(j+1)*inner/3-3
       const span=width(low),inset=width(high)
       const ends=j===0?[-span,-1630,-726,134,1113,1724,span]:
                  j===1?[-span,-839,62,872,span]:[-span,span]
       for(let i=1;i<ends.length;i++){
         const l=ends[i-1]+2,r=ends[i]-2
         const rim=[[l,low],[Math.max(l,-inset),high],[Math.min(r,inset),high],[r,low]]
         const top=rim.map(([x,t],k)=>{
           const xx=x+(k<2?4:-4), yy=t+(k===0||k===3?3:-3)
           const shade=.80-.45*Math.exp(-Math.max(0,width(yy)-Math.abs(xx))/670)
           return [cx+xx,y+yy,d+6,shade]
         })
         face(...top)
         const lower=rim.map(([x,t])=>[cx+x,y+t,d,.28])
         for(let k=0;k<4;k++){
           const u=(k+1)%4
           face(lower[k],lower[u],top[u],top[k])
         }
       }
     }
   }
   for(const [r,q,s] of profile){
     const H=inner+r*depth,z=d+projection*q
     const row=[[-1,1].map(k=>[cx+k*w*H/h,y,z,s]),[cx,y+H,z,s]]
     if(last){
       const [[a,b],top]=last,[[c,e],ridge]=row
       face(a,c,ridge,top,r===1)
       face(top,ridge,e,b,r===1)
     }
     last=row
   }
   const [[l,r],top]=last
   const backFace=([x,Y])=>[x,Y,back,.67]
   face(l,backFace(l),backFace(top),top,true)
   face(top,backFace(top),backFace(r),r,true)
   keep.push(point(...backFace(l)),point(...backFace(r)),point(...backFace(top)))
   // Raised folds on the lead above the portico, running from drip to
   // masonry. Extend them under the lap to avoid coplanar edges.
   if(central)for(const side of [-1,1])for(const station of [860,1740,2620]){
     function seam(offset,rise,z){
       const x=station*side+offset
       return [cx+x,y+h*(1-Math.abs(x)/w)+rise,z,.83]
     }
     for(const [a,b] of [[-16,-5],[-5,5],[5,16]]){
       const edge=x=>Math.abs(x)===5?23:-1
       const z=d+projection
       face(seam(a,edge(a),back),seam(b,edge(b),back),seam(b,edge(b),z),seam(a,edge(a),z),true)
       if(a===-5)face(seam(a,-3,z),seam(a,23,z),seam(b,23,z),seam(b,-3,z),true)
     }
   }
 }
 beam(0,6290,[
   [6971,3320,7095,.31],[6991,3320,7095,.38],[7050,3330,7105,.52],
   [7108,3354,7129,.61],[7138,3394,7169,.67],[7145,3407,7182,.66],
   [7162,3407,7182,.42],[7178,3432,7207,.58],[7191,3447,7222,.67],
   [7195,3657,7432,.36],[7201,3665,7440,.67],[7255,3665,7440,.75],
   [7265,3677,7452,.80],[7298,3677,7452,.89]
 ])
 gable(0,7298,3677,1288,6286,7130,322,312)
 for(const sign of [-1,1]){
   const x=4896*sign
   beam(x,6309,[
     [3802,1020,6549,.42],[3814,1031,6551,.54],[3844,1090,6564,.73],
     [3848,1124,6578,.53],[3885,1124,6578,.77]
   ])
   gable(x,3885,1124,584,6309,6440,138,122)
   // Slender pendant consoles on the two shoulders of each link window.
   // The surviving square core carries the load under this curved face.
   for(const dx of [-896,896]){
     beam(x+dx,6460,[
       [3046,44,6475,.49],[3068,61,6509,.68],[3117,68,6521,.83],
       [3156,61,6503,.61],[3165,67,6499,.43],[3192,75,6508,.73],
       [3250,64,6497,.58],[3512,76,6541,.66],[3674,85,6548,.58],
       [3711,91,6555,.53],[3745,91,6555,.61],[3751,89,6545,.48],
       [3804,89,6545,.44]
     ])
   }
 }

 // Seal the bases and tops inside the rails. The open and blind groups
 // have different depths and heights but use the same turned silhouette.
 const profile=[
   [0,1,.34],[.074,1,.58],[.095,.85,.7],[.123,.55,.39],
   [.165,.63,.59],[.235,.92,.67],[.30,1,.77],[.396,.935,.8],
   [.54,.72,.75],[.697,.54,.69],[.824,.49,.53],[.846,.71,.42],
   [.88,.78,.65],[.928,.80,.52],[.944,1,.46],[1,1,.36]
 ]
 function turn(x,y,h,d,r,blind=false){
   let lower
   const count=blind?8:9
   for(const [t,rho,s] of profile){
     if(blind&&[.095,.165,.235,.54,.846,.928].includes(t))continue
     const ring=Array.from({length:count},(_,j)=>{
       const theta=j*2*Math.PI/count,alpha=Math.sin(theta)
       const sky=s*(blind?.78:.94)*(.89+.11*alpha)
       return point(x+r*rho*Math.cos(theta),y+t*h,d+r*rho*alpha,sky)
     })
     if(lower)for(let i=0;i<count;i++){
       const j=(i+1)%count
       quad(lower[i],lower[j],ring[j],ring[i])
     }
     lower=ring
   }
 }
 function rail(a,b,bottom,foot,head,top,d,n,pier){
   const w=Math.abs(b-a)*.5,x=(a+b)*.5,span=(2*w-2*pier)/(n+1)
   beam(x,d-176,[[bottom,w,d+174,.42],[foot-24,w,d+174,.56],[foot,w,d+148,.72]])
   for(const s of [-1,1])block(x+s*(w-.5*pier),pier*.5,foot,head,d+138,d-145,.55)
   for(let i=1;i<=n;i++)turn(x-w+pier+span*i,foot-1,head-foot+2,d,span*.366)
   beam(x,d-190,[
     [head,w,d+156,.37],[head+29,w,d+156,.61],[head+57,w+36,d+192,.69],
     [top-17,w+36,d+192,.62],[top,w+43,d+199,.75]
   ])
 }
 for(const s of [-1,1]){
   rail(s*3800,s*6360,9108,9310,10175,10315,6092,9,300)
   rail(s*11720,s*15280,7149,7329,8103,8228,s>0?6347:6237,13,260)
   for(const [dx,count] of [[-1121,3],[0,8],[1121,3]]){
     for(let i=0;i<count;i++)turn(s*9008+dx+148*(i-(count-1)/2),10529,450,6531,54,true)
   }
 }

 // Octagonal surrounds and flower carving. Circular dishes under the
 // pavilion cornices follow the same cut, at a smaller scale. Ring order
 // runs inwards, with the outer return buried in its mortise.
 function rosette(x,y,d,attic){
   let previous
   const n=attic?8:16
   function row(count,r,dz,shade,lobe=0){
     const ring=Array.from({length:count},(_,i)=>{
       const a=(i+(count===8?.5:0))*Math.PI*2/count
       const t=lobe?Math.cos(8*a):0
       const radius=r*(1+t*lobe)
       return point(x+radius*Math.cos(a),y+radius*Math.sin(a),d+dz+t*40*lobe,shade+t*.13)
     })
     if(previous)for(let i=0;i<count;i++){
       const j=(i+1)%count
       quad(previous[i],ring[i],ring[j],previous[j])
     }
     previous=ring
   }
   const field=attic
      ?[[272,-3,.28],[272,25,.47],[265,31,.72],[189,31,.7],[180,26,.44],[177,14,.25],[155,14,.5],[148,5,.26]]
      :[[167,-4,.26],[167,22,.49],[154,43,.64],[139,44,.73],[134,38,.59],[126,17,.28],[115,12,.20]]
   for(const section of field)row(n,...section)
   const centre=point(x,y,d+4,.21)
   for(let i=0;i<n;i++)keep.push(previous[i],centre,previous[(i+1)%n])
   previous=null
   const k=attic?1:.8
   for(const [r,z,s,scallop] of [[116,3,.26,.19],[113,27,.66,.2],[70,39,.67,.17],[48,28,.39,0],[37,49,.83,0]]){
     row(16,r*k,z,s,scallop)
   }
   const boss=point(x,y,d+55,.73)
   for(let i=0;i<16;i++)keep.push(previous[i],boss,previous[(i+1)%16])
 }
 for(let i=-6;i<=6;i++)rosette(i*522,10082,6235,true)
 for(const sign of [-1,1])for(const delta of [-2106,-767,768,2106]){
   rosette(sign*9008+delta,6659,6642,false)
 }
 g.setIndex(keep)
}
