// Grand Hall entrance furniture. The July elevation gives the side plate
// dimensions. Rectilinear view 019 gives handing. The open D02 study and
// detail views 018 / 075 give the main hardware proportions and screw
// layout. The profile depths, closed positions and finishes are inferred.
export function doorBrass(T,b,pos,{x,w,seam,main,columns,top}){
  const aged=0xbe995b,polish=0xd9b673,lip=0xedd099,shade=0x85613a,patina=0x61432c
  const black=0x251814,steel=0xc9ad7f
  const {sin,cos,PI}=Math, mm=.001
  const origin=pos(0,0,0),axis=pos(1,0,0)
  const c=axis[0]-origin[0],s=origin[2]-axis[2]
  const batches=new Map()
  function batch(col){
    if(!batches.has(col))batches.set(col,{p:[],n:[],uv:[],ix:[]})
    return batches.get(col)
  }
  function vertex(g,[u,v,t],[a,h,r]){
    g.p.push(...pos(u,v,t))
    g.n.push(c*a+s*r,h,-s*a+c*r)
    g.uv.push(u+.6*t,v+.8*t)
    return g.p.length/3-1
  }
  const ab=new T.Vector3(),ac=new T.Vector3(),corner=new T.Vector3()
  function face(col,A,B,C,D){
    const g=batch(col)
    corner.fromArray(A)
    const n=ab.fromArray(B).sub(corner).cross(ac.fromArray(C).sub(corner)).normalize().toArray()
    const a=vertex(g,A,n),b=vertex(g,B,n),c=vertex(g,C,n)
    g.ix.push(a,b,c)
    if(D)g.ix.push(a,c,vertex(g,D,n))
  }

  // Each turning station gives axial distance and radius in millimetres,
  // the finish toward the next station, and optionally the angle of the
  // crown normal from radial. Sharp shoulders keep their own split normals.
  function turn(u,v,t,profile,segments,vertical=false){
    const points=Array.from({length:segments},(_,i)=>[cos(2*PI*i/segments),sin(2*PI*i/segments)])
    let last,previous
    for(let i=1;i<profile.length;i++){
      const A=profile[i-1],B=profile[i],g=batch(A[2])
      const normal=Math.atan2(A[1]-B[1],B[0]-A[0])
      function ring([z,r,,degrees]){
        const angle=degrees===undefined?normal:degrees*PI/180
        const radial=cos(angle),axial=sin(angle)
        if(!r)return [vertex(g,vertical?[u,v+z*mm,t]:[u,v,t+z*mm],
          vertical?[0,Math.sign(axial),0]:[0,0,Math.sign(axial)])]
        return points.map(([a,h])=>vertical?
          vertex(g,[u+r*a*mm,v+z*mm,t-r*h*mm],[radial*a,axial,-radial*h]):
          vertex(g,[u+r*a*mm,v+r*h*mm,t+z*mm],[radial*a,radial*h,axial]))
      }
      const lower=last===g&&A[3]!==undefined?previous:ring(A),upper=ring(B)
      for(let j=0;j<segments;j++){
        const k=(j+1)%segments
        if(A[1])g.ix.push(lower[j],lower[k],upper[k]??upper[0])
        if(B[1])g.ix.push(lower[j]??lower[0],upper[k],upper[j])
      }
      last=g
      previous=upper
    }
  }

  // Chamfered outlines form the exposed return, rolled edge and field.
  function plate(u,v,width,height,profile){
    let last
    for(const [inset,depth,r,col] of profile){
      const a=width/2-inset,h=height/2-inset
      const edge=[[-a+r,-h],[a-r,-h],[a,-h+r],[a,h-r],
        [a-r,h],[-a+r,h],[-a,h-r],[-a,-h+r]].map(([p,q])=>[u+p*mm,v+q*mm,depth*mm])
      if(last)for(let j=0;j<8;j++){
        const k=(j+1)%8
        face(col,last[j],last[k],edge[k],edge[j])
      }
      last=edge
    }
    for(let j=1;j<7;j++)face(profile.at(-1)[4],last[0],last[j],last[j+1])
  }
  function screw(u,v,z,angle){
    turn(u,v,z,[[0,3.2,shade],[.55,2.95,lip],[.85,2.7,polish],[.85,0]],10)
    const p=(a,h)=>[u+a*cos(angle)-h*sin(angle),v+a*sin(angle)+h*cos(angle),z+.00096]
    face(black,p(-.0026,-.00045),p(.0026,-.00045),p(.0026,.00045),p(-.0026,.00045))
  }
  function beadRow(u,v,length,dx,dy){
    const g=batch(polish),count=Math.round(length/2.55)
    for(let j=0;j<count;j++){
      const t=((j+.5)/count-.5)*length*mm
      const a=u+t*dx,h=v+t*dy
      const tip=vertex(g,[a,h,.0229],[0,0,1])
      for(let k=0;k<8;k++){
        const p=cos(k*PI/4),q=sin(k*PI/4)
        vertex(g,[a+.00118*p,h+.00118*q,.02182],[p*.8,q*.8,.6])
        g.ix.push(tip,tip+1+k,tip+1+(k+1)%8)
      }
    }
  }
  function fingerPlate(f){
    const [u,y,width,h]=main?(f<0?[seam-.055,1.206,71,448]:[seam+.042,1.213,67,434]):
      [seam+f*.056,1.144,78,456]
    plate(u,y,width,h,[
      [0,16,1.8],[0,20,1.8,shade],[.8,21.2,1.3,polish],[1.4,22,1,lip],
      [3.7,22,.8,aged],[4.4,21.2,.8,shade],[5,21,.8,patina],
      [5.6,21.6,.8,polish],[7.1,21.6,.7,lip],[8.2,20.5,.7,0x716b45],
      [8.5,20,.7,shade,aged]
    ])
    if(main){
      for(const sign of [-1,1]){
        beadRow(u+sign*(width/2-2.55)*mm,y,h-6,0,1)
        beadRow(u,y+sign*(h/2-2.55)*mm,width-10,1,0)
      }
      // Fractions of the face inferred from the rectified photograph.
      const holes=f<0?[[.262,.967],[.763,.966],[.262,.525],[.809,.524],[.279,.045],[.833,.038]]:
        [[.211,.957],[.771,.956],[.242,.485],[.767,.486],[.238,.036],[.780,.043]]
      for(const [a,hf] of holes)
        screw(u+(a-.5)*width*mm,y+(hf-.5)*h*mm,.020,a*.75-hf*.6)
    }else{
      for(const sign of [-1,1])for(const row of [-1,0,1])
        screw(u+sign*.022,y+row*.211,.020,sign*.86+row*1.29+f*.4+u)
    }
  }
  function handle(u,key){
    const y=main?.898:.818
    // The main knob has a shallow coin face, three turned rings around
    // the perimeter, a waisted stem and a screw-fixed, polished rose.
    const knob=main?[
      [16,26,patina],[18.4,26,aged],[19.6,25.6,lip],[20.3,24.8,polish],[20.5,23,polish],
      [20.6,14.2,aged],[21.6,13,polish],[23,12.6,lip],[23.5,11.2,shade],
      [24.4,11,polish],[26.4,11,aged],[27.1,10.6,polish,42],
      [29,8.9,polish,31],[33,7.6,polish,9],[38,7.2,polish,0],[43,7.6,polish,-12],
      [47.5,9.5,polish,-31],[50.5,12,lip,-53],[52,15,aged],[53,15,polish],
      [54,13.8,polish],[55,13.8,polish,-55],[58,19.6,polish,-56],
      [61,23.6,polish,-32],[62.8,24.6,lip],[64.1,24.6,aged],[64.7,23.8,polish],
      [65.4,24.7,lip],[66.7,24.7,aged],[67.5,23.8,polish],[68.3,24.7,lip],
      [69.5,24.7,aged],[70.2,23.6,polish],[71,23.6,lip],[72,22.6,polish,69],
      [73.2,18,polish,80],[74.2,11,polish,85],[74.7,0]
    ]:[
      [16,42,patina],[19,42,aged],[20.3,40.8,polish],[21.1,39.4,lip],
      [21.25,38,aged],[20.6,36.9,shade],[20.6,35.7,polish],[21.4,34.7,aged],
      [21.4,25,shade],[22,23.5,polish],[24.8,22.4,lip],[25.5,21.8,aged],
      [26,19.8,shade],[26,17,polish],[30,17,aged],[31.4,15.5,polish,42],
      [34,13.5,aged,17],[42,12.2,aged,0],[47,13,polish,-18],[52,16.2,lip,-46],
      [53.7,18.8,polish],[55.4,18.8,shade],[56.4,17.4,polish],[58,17.4,polish,-46],
      [61,22,polish,-51],[66,27,polish,-34],[72,29.8,polish,-16],
      [78,30.7,polish,0],[84,30,polish,14],[91,27.2,polish,32],
      [96,23,polish,51],[100,17,polish,65],[102.5,9,polish,78],[103.4,0]
    ]
    turn(u,y,0,knob,36)
    for(const sign of [-1,1])screw(u,y+sign*(main?.019:.030),main?.0205:.0214,u+sign*.54)
    // Small oval escutcheon. Shape the mouth in relief, including its bit.
    const cy=y+.001
    for(let i=0;i<20;i++){
      function ring(j,r,z){
        const a=j*PI/10
        return [key+.012*r*cos(a),cy+.020*r*sin(a),z]
      }
      face(patina,ring(i,1,.016),ring(i+1,1,.016),ring(i+1,1,.019),ring(i,1,.019))
      face(aged,ring(i,1,.019),ring(i+1,1,.019),ring(i+1,.85,.0206),ring(i,.85,.0206))
      face(shade,ring(i,.85,.0206),ring(i+1,.85,.0206),[key,cy,.0206])
    }
    turn(key,cy+.005,.0206,[[0,4.4,black],[.3,0]],14)
    face(black,[key-.004,cy-.010,.021],[key+.004,cy-.010,.021],
      [key+.002,cy+.002,.021],[key-.002,cy+.002,.021])
    if(main)screw(key,cy+.013,.0206,.58)
  }
  function hinge(u,v){
    // Interleaved knuckles, fine joint lines and a radiused pin cap.
    const profile=[[0,0,shade],[0,5,aged],[1.6,6.5,aged]]
    for(let j=1;j<=4;j++){
      const h=j*16.6
      profile.push([h-.8,6.5,polish],[h-.35,6,patina],[h+.35,6,shade],[h+.8,6.5,aged])
    }
    profile.push([81,6.5,polish],[82.5,5.6,aged],[83,0])
    turn(u,v,.022,profile,10,true)
  }
  function closer(u,f){
    const v=top-.103
    plate(u,v,271,73,[
      [0,16,3],[0,64,3,aged],[1.2,67,3,polish],[3.4,69,2,steel],
      [5,69.5,1.3,lip,steel]
    ])
    // Two linked flat arms between the block spindle and the head bracket.
    const a=u-f*.033,j=seam+f*.032,k=u+f*.07
    const joint=(p,t,h,l)=>turn(p,v+h,t,[[0,0,shade],[0,11,aged],[l,11,polish],
      [l+1.5,9,steel],[l+1.5,0]],10,true)
    joint(a,.051,.036,22)
    joint(j,.091,.046,25)
    joint(k,.051,.058,21)
    const arm=(a,p,b,q,h)=>{
      const l=Math.hypot(a-b,p-q),dx=(p-q)/l*.009,dz=(b-a)/l*.009
      const pts=[[a+dx,p+dz],[b+dx,q+dz],[b-dx,q-dz],[a-dx,p-dz]]
      const low=pts.map(([u,t])=>[u,v+h,t]),high=pts.map(([u,t])=>[u,v+h+.008,t])
      for(let i=0;i<4;i++){
        const j=(i+1)%4
        face(steel,low[i],low[j],high[j],high[i])
      }
      face(shade,...low.reverse())
      face(polish,...high)
    }
    arm(a,.051,j,.091,.048)
    arm(j,.091,k,.051,.061)
    plate(k,v+.079,59,17,[[0,15,1],[0,57,1,shade],[1.5,60,1,polish,steel]])
  }
  for(const f of [-1,1]){
    fingerPlate(f)
    if(f<0)handle(seam-(main?.132:.122),seam-.053)
    for(const y of [.167,.964,2.092])hinge(x+f*(w/2-.007),y)
    if(!main){
      const [a,b]=columns[f<0?0:1]
      closer((a+b)/2,f)
    }
  }
  if(!main)for(const y of [.112,1.766]){
    const u=seam+.057
    plate(u,y,28,114,[[0,16,1],[0,17.2,1,shade],[1,18,1,aged,shade]])
    plate(u,y,15,45,[[0,17.9,1],[.8,18.3,1,patina,black]])
    plate(u,y+(y<1?-.01:.01),14,13,[[0,18,1],[1,22,1,shade],[2,23,1,aged,polish]])
  }
  for(const [col,{p,n,uv,ix}] of batches){
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(p,3))
    g.setAttribute('normal',new T.Float32BufferAttribute(n,3))
    g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
    g.setIndex(ix)
    b.geo(g,col,col===black?'darkmetal':'doorBrass')
  }
}
