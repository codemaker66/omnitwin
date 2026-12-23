// F.16, faces to the landing and the two adjacent passages, in metres.
// Registration from first-floor-2010 and beyond-doors. The brass labels
// use the original projected photographs with UVs on the actual plates.
// Moulding sections and small fixtures are estimated from sweeps 075–077,
// 146 and 147. No part of the generated finish reference is in this mesh.
const sides=[-1,1],wood=0x552622,dark=0x351a15,oak=0x753c2a
const gold=0xcea055,light=0xf3d798,shade=0x805327
const paper=0xfff2d8,base=0xdecbb2,brass='brass',grain='oak',plaster='plaster'

// Edge points are TL, TR, BL, BR in the source photograph. Subdivide so
// the inscription follows the original lens without a diagonal crease.
function print(e,u,v,z,w,h,file,width,height,corners){
  const {T,b}=e,geo=new T.PlaneGeometry(w,h,6,3)
  const uv=geo.attributes.uv,at=(j,x,y)=>((1-x)*corners[j]+x*corners[j+2])*(1-y)+
    ((1-x)*corners[j+4]+x*corners[j+6])*y
  for(let i=0;i<uv.count;i++){
    const x=uv.getX(i),y=1-uv.getY(i)
    uv.setXY(i,at(0,x,y)/width,1-at(1,x,y)/height)
  }
  const p=e.point(0,0,0),a=e.point(1,0,0)
  geo.rotateY(Math.atan2(p[2]-a[2],a[0]-p[0])).translate(...e.point(u,v,z))
  b.add(geo,0xffffff,plaster,null,'entry-'+file)
}
function sign(e,u,v,z,w,h,l,t,r,b){
  print(e,u,v,z,w,h,'landing.svg',768,768,[l,t,r,t,l,b,r,b])
}

function portrait(e,u,v,w,h,name){
  const {box,bead,pic,rod,ball}=e
  box(u,v,.04,w,h,.076,dark)
  const edges=[[0,.017,.092,shade],[.011,.012,.111,light],[.021,.021,.107,gold],
    [.04,.019,.101,0xb28243],[.056,.015,.106,shade],[.069,.012,.118,light],
    [.079,.012,.116,gold],[.088,.006,.11,shade]]
  for(const [d,size,z,c] of edges)bead(u,v,z,w-d*2,h-d*2,size,.029,c,brass)
  pic(u,v,.099,w-.177,h-.177,name)
  // Chased leaf corners, with a fine gilded ridge along the rolled outer slip.
  for(const s of sides)for(const k of sides){
    const x=u+s*(w/2-.041),y=v+k*(h/2-.041)
    ball(x,y,.129,.019,.019,.009,light,brass,8)
    for(const swap of [true,false]){
      const p=(a,d,t)=>[x-s*(swap?d:a),y-k*(swap?a:d),t]
      let last=p(0,0,.127)
      for(let i=1;i<=8;i++){
        const a=i*.026,d=.011*Math.sin(i*1.16)
        const at=p(a,d,.13)
        rod(last,at,.004,gold,brass,5)
        if(i<8)rod(at,p(a+.028,i%2?.023:-.023,.127),.01,light,brass,6,.001)
        last=at
      }
    }
  }
  const y=v-h/2+.042,wTag=w*.214
  box(u,y,.134,wTag,.045,.011,shade,brass)
  if(name==='monarch')print(e,u,y,.141,wTag,.043,'name-076.jpg',762,222,[86,101,608,74,80,162,610,141])
  else print(e,u,y,.141,wTag,.043,'name-075.jpg',736,499,[144,111,444,82,138,149,442,119])
}

function extinguisher(e){
  const {box,rod,ball,disk}=e,x=-2.786,z=.195,red=0xbb2018
  box(x,.106,.063,.104,.249,.04,0x242124,'darkmetal')
  for(const [a,h,r,r2,c] of [[-.034,.043,.096,.096,0x272225],[.009,.417,.081,.081,red],
    [.426,.035,.081,.055,red],[.461,.02,.055,.018,red],[.481,.044,.02,.02,0xbd914f]]){
    rod([x,a,z],[x,a+h,z],r,c,c===red?'wood':'darkmetal',24,r2)
  }
  for(const [y,r,c] of [[.056,.082,0x243550],[.086,.082,0xfcf4d7],[.284,.082,0xfcf4d7],[.374,.082,0xfff3df]])
    rod([x,y,z],[x,y+.011,z],r,c,'wood',24)
  box(x,.19,.276,.077,.139,.005,0xeee5cf,plaster)
  for(let i=0;i<6;i++)box(x,.14+i*.018,.28,.061,.006,.003,i%3?0x443e37:red)
  box(x,.51,z,.146,.024,.044,0x282626,'darkmetal')
  rod([x-.048,.516,z],[x+.09,.549,z],.009,red,'wood')
  disk(x,.502,z+.024,.019,.014,gold,brass,12)
  disk(x,.502,z+.04,.015,.002,paper,plaster,12)
  const hose=[[0,.503],[-.069,.482],[-.114,.424],[-.11,.235],[-.082,.136]]
  for(let i=1;i<hose.length;i++){
    const p=([dx,y])=>[x+dx,y,z+.026]
    rod(p(hose[i-1]),p(hose[i]),.009,0x1a1717,'darkmetal',8)
  }
  disk(x,.819,.05,.072,.06,red,'wood',18)
  ball(x,.821,.111,.061,.05,.01,red)
  rod([x,.821,.117],[x+.037,.525,z],.0025,0x8f948d,'darkmetal')
}

export function dressLanding(e){
  const {box}=e
  portrait(e,-2.008,2.558,1.405,2.046,'monarch')
  portrait(e,2.018,2.573,1.367,2.049,'consort')
  for(const k of sides){
    // Sweeps show the green access notice on the left, a brass biography
    // on the right, and a room plate on each side of the architrave.
    const x=k*1.267
    box(x,1.399,.012,.33,.052,.008,shade,brass)
    sign(e,x,1.399,.017,.323,.048,5,504,763,621)
    box(k*2.657,.951,.053,.123,.06,.008,paper,plaster)
    sign(e,k*2.657,.951,.058,.119,.055,399,312,759,478)
    for(const [y,h,z,d,c] of [[.025,.121,.035,.038,dark],[.105,.037,.043,.071,wood],
      [1.076,.026,.043,.054,oak],[1.098,.011,.04,.04,dark],[1.202,.015,.039,.041,oak],
      [1.244,.014,.081,.022,dark],[1.274,.014,.103,.012,oak]])
      box(k*2.006,y,z,1.925,h,d,c,grain)
    box(k*2.925,4.518,.031,.09,1.773,.059,paper,plaster)
  }
  const bx=2.002
  box(bx,1.437,.012,.171,.185,.012,gold,brass)
  print(e,bx,1.437,.019,.169,.183,'name-075.jpg',736,499,[219,237,437,231,214,477,445,488])
  box(-1.229,.873,.057,.196,.244,.007,paper,plaster)
  sign(e,-1.229,.873,.062,.192,.239,0,0,388,484)
  extinguisher(e)
}

// View from the central landing towards each passage, as in sweep 146.
export function passageSign(e,u,side){
  e.box(u,2.564,.09,.313,.129,.065,0xe6e4ce,plaster)
  const top=side>0?5:157
  sign(e,u,2.564,.124,.299,.115,404,top,757,top+136)
  if(side>0){
    e.disk(u-.764,2.419,.024,.068,.071,0xae2117,'wood',16)
    e.disk(u-.764,2.419,.095,.036,.017,paper,plaster,16)
  }
}

// Side passages only. Keep the floor, stair void and survey clearances
// unchanged. The stepped depth is the actual outer plaster line, not
// the back of the thin cutaway skin. Terminate the dado at each door.
export function landingWings(at){
  for(const [l,r,z,door] of [
    [-10.5675,-8.33,6.075,[-8.87,1.08]],[-8.33,-6,5.755],[-6,-2.995,6.435],
    [2.945,3,6.435],[3,7,6.575],[7,10.5675,6.435,[8.82,1.1]]
  ]){
    const e=at(0,z),{box}=e,w=r-l,x=(l+r)*.5,depth=z-5.57
    // Corner returns close the edge of every offset without extending
    // the stair footprint. The plaster cap sits below the Hall frieze.
    box(x,2.986,-depth/2,w,6.06,depth,base,plaster)
    box(x,6.03,-depth/2,w,.027,depth+.006,paper,plaster)
    for(const [y,h,g,c] of [[5.983,.076,.106,paper],[5.918,.061,.073,base],[5.87,.031,.052,paper],
      [3.229,.019,.039,base],[3.257,.037,.064,paper],[3.292,.014,.075,paper],[3.315,.033,.039,base]])
      e.course(x,y,w,h,0,g,c,plaster)
    const rail=(a,b)=>{
      if(b-a<.021)return
      const u=(b+a)/2,m=b-a
      e.course(u,.573,m,1.236,0,.036,wood)
      for(const [y,h,d,c] of [[.008,.108,.074,dark],[.078,.035,.067,oak],[.099,.01,.058,wood],
        [1.117,.109,.047,wood],[1.168,.024,.064,oak],[1.199,.028,.082,wood],[1.217,.014,.079,oak]])
        e.course(u,y,m,h,.036,d-.036,c,grain)
      const count=Math.max(1,Math.round(m/.515))
      for(let i=0;i<count;i++){
        const cx=a+m*(i+.5)/count,width=m/count
        if(width<.2)continue
        e.bead(cx,.596,.043,width-.048,.904,.017,.013,dark)
        e.bead(cx,.596,.048,width-.076,.874,.012,.019,oak)
        e.bead(cx,.596,.049,width-.095,.855,.011,.017,wood)
        box(cx,.596,.043,width-.121,.812,.013,0x54291c)
      }
    }
    if(!door){rail(l,r);continue}
    const [u,d]=door
    rail(l,u-d/2-.18);rail(u+d/2+.18,r)
    for(const [y,h,w,t,c] of [[2.51,.054,.493,.131,dark],[2.55,.028,.523,.158,oak],[2.578,.023,.567,.181,wood]])
      e.course(u,y,d+w,h,.006,t,c,grain)
  }
}

