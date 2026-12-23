import {musicSystem} from './musicSystem.js'
import {hallCases,grilleCentres,ventCentres} from '../hallCases.js'
// Trades Hall, Grand Hall. Interior faces, openings and levels use the July
// 2026 E57 survey (hall-spec.ts). u increases to the right when facing a wall.
// The narrow frieze maps contain the surveyed paintings alone. The gilt names
// are set separately, following the lettering on each of the four elevations.
const mahogany = 0x70341f, shade = 0x39170f, glint = 0xa45a33
const oak = 0x9e5528, oakShade = 0x55270e, oakGlint = 0xc58b4d
const gold = 0xc99643, honey = 0xf7cf80, bronze = 0x916128
const plaster = 0xf1dfc3, stone = 0xd1b598
const light = 'light', brass = 'brass', joinery = 'oak'
const L = 21.135, W = 10.59, H = 6.7
const walls = [
  ['window', L, 1, 0, W/2], ['end', W, 0, 1, L/2],
  ['door', L, -1, 0, W/2], ['fireplace', W, 0, -1, L/2],
]
const arches = [-9.035, -.025, 8.985]
const passageHalf=.445

// Clear openings at the plaster face, distinct from the more deeply set,
// offset glass lights. The same 48 chords form the heads of the reveals.
function arch(x,r) {
  return Array.from({length:49},(_,i)=>{
    const theta=Math.PI*i/48
    return [x-r*Math.cos(theta),3.76+r*Math.sin(theta)]
  })
}
const openings=[
  {sill:.915,head:arch(arches[0],1.35)},
  {sill:.935,head:[[-5.63,3.305],[-4.20,3.305]]},
  {sill:.915,head:arch(arches[1],1.335),passage:passageHalf},
  {sill:.935,head:[[4.15,3.305],[5.58,3.305]]},
  {sill:.915,head:arch(arches[2],1.35)},
]

function windowWall(T,b,cut) {
  // Pierce both skins of the section. The windows have their own continuous
  // linings from these jambs to the outer sashes.
  for(const back of [false,true]){
    const half=L/2+(back?cut:0), top=back?H-.01:H
    const face=new T.Shape()
    // The balcony opening reaches the floor. Trace it as part of the
    // perimeter so neither skin has a hole touching its lower edge.
    face.moveTo(-half,0)
    for (const {sill,head,passage} of openings){
      const aperture=passage?face:new T.Path()
      if(passage){
        face.lineTo(arches[1]-passage,0).lineTo(arches[1]-passage,sill)
          .lineTo(head[0][0],sill)
      }else aperture.moveTo(head[0][0],sill)
      for (const [x,y] of head)aperture.lineTo(x,y)
      aperture.lineTo(head.at(-1)[0],sill)
      if(passage)face.lineTo(arches[1]+passage,sill).lineTo(arches[1]+passage,0)
      else{
        aperture.closePath()
        face.holes.push(aperture)
      }
    }
    face.lineTo(half,0).lineTo(half,top).lineTo(-half,top).closePath()
    const g=new T.ShapeGeometry(face).translate(0,0,-W/2-(back?cut:0))
    if(back){
      const indices=g.index.array
      for(let i=0;i<indices.length;i+=3){
        const a=indices[i]
        indices[i]=indices[i+1]
        indices[i+1]=a
      }
      g.computeVertexNormals()
    }
    b.geo(g,back?0xc6a788:plaster,back?'stone':'plaster')
  }
}

function windowFrieze(T,b) {
  // Follow the very same chords where they cross the ledge. Keep the UVs
  // in original wall coordinates to leave the figures and lettering in place.
  const low=4.25,high=5.47
  const band=new T.Shape()
  band.moveTo(-L/2,low)
  for(const {head} of openings){
    for(let i=1;i<head.length;i++){
      const [x0,y0]=head[i-1], [x,y]=head[i]
      if((y0<low)!==(y<low))band.lineTo(x0+(x-x0)*(low-y0)/(y-y0),low)
      if(y>=low)band.lineTo(x,y)
    }
  }
  band.lineTo(L/2,low).lineTo(L/2,high).lineTo(-L/2,high).closePath()
  const g=new T.ShapeGeometry(band).translate(0,0,-W/2+.007)
  const {position,uv}=g.attributes
  for(let i=0;i<position.count;i++)
    uv.setXY(i,.5+position.getX(i)/L,(position.getY(i)-low)/(high-low))
  b.add(g,0xffffff,'plaster',null,'hall-frieze-window.webp')
}

const lettering = {
  window: [[733,6],[1600,9],[2472,6],[3342,7]],
  door: [[344,8],[1020,6],[1690,19],[2381,7],[3086,6],[3751,7]],
  end: [[513,7],[1555,6]], fireplace: [[496,7],[1466,8]],
}
const tone = (c,m) => ((Math.min(255,(c>>16)*m)|0)<<16)
    | ((Math.min(255,(c>>8&255)*m)|0)<<8) | (Math.min(255,(c&255)*m)|0)
const varied = (i,a=.065) => 1 + a*(.72*Math.sin(17.8*i+.5)+.28*Math.cos(13.17*i))
// Scan 002. Paired outside edges of the 21 end-wall fields, registered
// to the two survey corners. Lower ends behind the cabinet are inferred.
const endEdges = [
  0.0441,0.5261,0.566,0.9981,1.058,1.5067,1.5566,2.0153,
  2.0751,2.5106,2.577,3.0258,3.0856,3.5144,3.5875,4.0163,
  4.0861,4.5183,4.5947,5.0235,5.1066,5.5354,5.6119,6.0274,
  6.1204,6.5293,6.6257,7.0312,7.111,7.5199,7.5996,8.0085,
  8.0883,8.5137,8.5802,9.0057,9.0788,9.4977,9.5708,9.9963,
  10.0694,10.4816
]
// The lower panelling has one small rolled bead and a splayed inner edge.
// Keep the deeper, stepped mouldings above the frieze independent.
const dadoBead = [
  [0,.021,1],[.003,.028,1.01],[.006,.032,1.035],[.009,.034,1.05],
  [.012,.0335,1.02],[.015,.031,.97],[.018,.026,.87],[.021,.022,.80],
  [.023,.021,.87],[.027,.018,.96],[.036,.013,1],
]
// Inward directions from the bottom, right, top and left edges of a field.
const inward = [[0,1],[-1,0],[0,-1],[1,0]]
function profileAngle(section,i,j,scale=1) {
  const slope=k=>Math.atan2(section[k-1][1]-section[k][1],scale*(section[k][0]-section[k-1][0]))
  const a=slope(i)
  if(j<1||j>=section.length)return a
  const b=slope(j)
  return Math.abs(b-a)<1.02?(a+b)*.5:a
}
const relief = [
  [0,.019,1], [.006,.025,1.09], [.013,.025,1.04],
  [.016,.018,.62], [.022,.018,.56], [.028,.024,1.13],
  [.034,.028,1.28], [.040,.028,1.14], [.044,.021,.70],
  [.049,.013,.48], [.057,.013,.58], [.074,.021,1], [.080,.022,1.05],
]

export function build(T,b,d) {
  for (const [id,len,tx,tz,offset] of walls) {
    b.wall(tz,-tx)
    const yaw = -Math.atan2(tz,tx)
    const p = (u,v,z) => [
      (u-len/2)*tx + (offset-z)*tz, v, (u-len/2)*tz - (offset-z)*tx,
    ]
    const box = (u,v,z,w,h,depth,c,m=joinery) =>
      b.box(p(u,v,z), [w,h,depth], c, m, yaw)
    const bead = (u,v,z,rx,ry,rz,c,m=brass,s=8) =>
      b.ball(p(u,v,z), tx?[rx,ry,rz]:[rz,ry,rx], c, m, s)
    const groups = new Map(), colours = new Map()
    // Keep mitres and the edges of cuts sharp. Only the rounded parts
    // of the dado cap, foot and field beads share normals across stations.
    function poly(a,q,r,t,c,m,shades,curve) {
      if(!groups.has(m)) groups.set(m,{pos:[],rgb:[],ix:[],curves:[]})
      if(!colours.has(c)) colours.set(c,new T.Color(c))
      const {pos,rgb,ix}=groups.get(m), col=colours.get(c), start=pos.length/3
      if(curve)groups.get(m).curves.push([start,...curve])
      const path=t?[a,q,r,t]:[a,q,r]
      for(let i=0;i<path.length;i++) {
        const v=path[i], f=shades?.[i] ?? 1
        pos.push(...p(...v)); rgb.push(col.r*f,col.g*f,col.b*f)
      }
      ix.push(start,start+1,start+2)
      if(t) ix.push(start,start+2,start+3)
    }
    function flush(){
      for (const [m,{pos,rgb,ix,curves}] of groups){
        const g=new T.BufferGeometry()
        g.setAttribute('position',new T.Float32BufferAttribute(pos,3))
        g.setAttribute('color',new T.Float32BufferAttribute(rgb,3))
        g.setIndex(ix); g.computeVertexNormals()
        for(const [first,lower,upper,edge=0] of curves){
          const [du,dv]=inward[edge]
          for(let k=0;k<4;k++){
            const angle=k<2?lower:upper
            const across=Math.sin(angle),front=Math.cos(angle)
            g.attributes.normal.setXYZ(first+k,tx*du*across-tz*front,dv*across,tz*du*across+tx*front)
          }
        }
        b.geo(g,0xffffff,m)
      }
    }
    // Horizontal moulding section. Each row gives height, projection into
    // the room, finish of the arriving facet, and optional material.
    function run(l,r,section,m=joinery,close=true,mitre=true,rounded=false) {
      const at=(u,y,z)=>[mitre&&u===0 ? z : mitre&&u===len ? len-z : u,y,z]
      for(let i=1;i<section.length;i++) {
        const [y,z]=section[i-1], [v,k,c,mat=m]=section[i]
        const a=at(l,y,z), q=at(r,y,z), s=at(r,v,k), t=at(l,v,k)
        const curve=rounded&&((y>=1.84&&v<1.95)||(y>=.107&&v<=.185))?
          [profileAngle(section,i,i-1),profileAngle(section,i,i+1)]:null
        poly(a,q,s,t,c,mat,null,curve)
        if(!close||v===y) continue
        // The ends close back to the wall, including the cutaway corners.
        const endColour=tone(c,.81)
        if(z>0 && k>0) {
          poly([l,y,0],a,t,[l,v,0],endColour,mat)
          poly(q,[r,y,0],[r,v,0],s,endColour,mat)
        } else if(z>0){
          poly([l,y,0],a,t,null,endColour,mat)
          poly(q,[r,y,0],s,null,endColour,mat)
        } else if(k>0){
          poly([l,y,0],t,[l,v,0],null,endColour,mat)
          poly([r,y,0],[r,v,0],s,null,endColour,mat)
        }
      }
    }
    // Keep the narrow cut edge at the mitres. Only the window wall needs
    // pierced masonry to expose the full depth of the measured reveals.
    const cut=.28
    const underside=[[0,-cut],[0,0,stone]]
    if(id==='window'){
      const bay=len/2+arches[1]
      run(0,bay-passageHalf,underside,'stone',false)
      run(bay+passageHalf,len,underside,'stone',false)
      windowWall(T,b,cut)
    }else {
      run(0,len,underside,'stone',false)
      // Leave an actual opening behind the paired centre leaves. Their
      // closed faces travel together in hallFront when F.16 is separate.
      const spans=id==='door'?[[0,9.8375,0],[9.8375,11.2875,2.34],[11.2875,len,0]]:[[0,len,0]]
      for(const [l,r,y] of spans){
        run(l,r,[[y,0],[H,0,plaster]],'plaster',false)
        run(l,r,[[H-.01,-cut],[y,-cut,0xc6a788]],'stone',false)
      }
    }
    run(0,len,[
      [H,0],[H,-.025,0x976448,joinery],[H,-.037,gold,brass],
      [H,-.047,0x976448,joinery],[H,-.242,0xd6bca0],
      [H,-.248,0xa07e5e],[H,-.264,0xe2c9a7],
      [H-.01,-cut,0xd4b294],
    ],'stone',false)
    poly([-cut,0,-cut],[0,0,0],[0,H,0],[-cut,H,-cut],0xd0b193,'stone')
    poly([len,0,0],[len+cut,0,-cut],[len+cut,H,-cut],[len,H,0],0xd0b193,'stone')

    function panel(u,y,w,h,c,upper=false) {
      const scale=Math.min(upper?1.16:1,w/.265)
      const ring=(inset,z)=>[
        [u-w/2+inset,y-h/2+inset,z],[u+w/2-inset,y-h/2+inset,z],
        [u+w/2-inset,y+h/2-inset,z],[u-w/2+inset,y+h/2-inset,z],
      ]
      const z0=upper ? .005:0
      const section=upper?relief:dadoBead
      let a=ring(0,section[0][1]+z0)
      for(let i=1;i<section.length;i++){
        const [t,z,amount]=section[i], next=ring(t*scale,z+z0)
        const goingOut=z>section[i-1][1]
        // Stop the roll at the 21 mm quirk. Leave the inner splay flat
        // and the grain running along each individual rail or stile.
        const rolled=!upper&&t<=.021
        const angles=rolled?[profileAngle(section,i,i-1,scale),profileAngle(section,i,t<.021?i+1:i,scale)]:null
        // tone() scales sRGB. Interpolate the same falloff in linear light.
        const shades=rolled?[section[i-1][2]**2,section[i-1][2]**2,amount**2,amount**2]:null
        for(let j=0;j<4;j++) {
          const k=(j+1)%4
          const base=amount*(!upper||j%2?1:(j===0)===goingOut ? .79 : 1.17)
          poly(a[j],a[k],next[k],next[j],rolled?c:tone(c,base),j%2?'wood':joinery,
            shades,angles&&[...angles,j])
        }
        a=next
      }
      if(!upper){
        // Retain the measured opening and face colour. The showcase
        // finish continues the wood grain through the bevel and field.
        poly(a[0],a[1],a[2],a[3],c,'wood')
        return
      }
      // A small velvet shadow in the upper margin and a warm lifted centre.
      const centre=[u,y-.04,a[0][2]]
      for(let j=0;j<4;j++) {
        const k=(j+1)%4
        poly(a[j],a[k],centre,null,c,'wood',
          [j<2 ? .93:.72,k<2 ? .93:.72,1.16])
      }
    }

    function dado(l,r,n) {
      if(r-l<=.02) return
      run(l,r,[
        [0,0],[0,.059,shade],[.022,.059,0x462011],
        [.030,.054,glint],[.107,.054,0x4c2213],
        [.116,.051,0x7c3921],[.124,.044,glint],[.130,.042,shade],
        [.135,.052,0x452318],[.145,.053,0x71371b],
        [.153,.046,glint],[.157,.035,0x8c4829],[.162,.030,shade],
        [.177,.028,mahogany],[.185,.021,0x995137],[.203,.019,0x63301c],
        [.219,.019,0x7e4127],[.226,.011,shade],
        [1.740,.011,shade,'wood'],[1.748,.019,0x55231b],
        [1.765,.019,mahogany],[1.775,.025,0xa05532],
        [1.832,.025,0x6e311b],[1.841,.025,shade],
        [1.853,.032,0x75351c],[1.860,.040,0x7d3f24],
        [1.870,.044,glint],[1.882,.043,0x552115],
        [1.892,.031,0x38150d],[1.903,.040,0x54241a],
        [1.909,.055,0x87401e],[1.918,.061,0x9c562e],
        [1.930,.063,0x73361e],[1.941,.060,0x874425],
        [1.948,.052,0xae6840],[1.950,0,0x824026],
      ],joinery,true,true,true)
      if(n===0) return
      const step=(r-l)/n,stile=Math.min(.071,step*.18)
      const low=.302,high=1.728
      // Close the spaces above and below the fields with long-grain rails.
      for(const [a,b] of [[.226,low],[high,1.74]])
        box((l+r)/2,(a+b)/2,.015,r-l,b-a,.012,0x77402b)
      let edge=l
      for(let i=0;i<=n;i++){
        const left=i===n?r:id==='end'?endEdges[2*i]:l+i*step+stile/2
        const mid=(edge+left)/2
        box(mid,(low+high)/2,.015,left-edge,high-low,.012,tone(0x77402b,varied(mid,.062)),'wood')
        if(i===n)break
        const right=id==='end'?endEdges[2*i+1]:l+(i+1)*step-stile/2
        const u=(left+right)/2,c=tone(0x713924,varied(11*u,.088))
        panel(u,(low+high)/2,right-left,high-low,c)
        edge=right
      }
    }
    function plate(u,v,z,double=true) {
      const w=double ? .14:.084
      box(u,v,z,w,.071,.009,0x4b2318)
      box(u,v,z+.005,w-.006,.066,.006,gold,brass)
      for(const k of [-1,1]) bead(u+k*(w/2-.01),v,z+.008,.003,.003,.002,bronze)
      for(let i=0;i<(double?2:1);i++) {
        const x=u+(double?(i-.5)*.055:0)
        box(x,v,z+.009,.038,.036,.003,0xd4ad73,brass)
        for(const [dx,dy] of [[0,.009],[-.009,-.006],[.009,-.006]])
          box(x+dx,v+dy,z+.011,.004,.005,.002,0x261412,'darkmetal')
      }
    }
    if(id==='window'){
      // The pilasters and window stools own the intervening openings.
      for(const [x0,x1,n] of [[-7.435,-5.805,3],[-4.025,-1.61,5],[1.56,3.975,5],[5.755,7.385,3]])
        dado(x0+L/2,x1+L/2,n)
      plate(2.42+L/2,.246,.029,false)
    } else if(id==='door') {
      // Measured clear jambs plus the 390 mm carved doorcase on each side.
      let start=0
      for (const [x,width,count] of [[8.820,1.10,2],[.005,1.45,12],[-8.870,1.08,12]]) {
        const u=L/2-x, half=width/2+.39
        dado(start,u-half,count)
        start=u+half
      }
      dado(start,len,2)
      plate(7.18,.252,.029)
      plate(11.99,.252,.029,false)
      plate(16.20,.252,.029)
    } else if(id==='end'){
      dado(0,len,21)
      plate(2.53,.252,.029)
    } else {
      dado(0,4.19,8)
      dado(6.41,7.955,3)
      dado(9.105,len,3)
    }

    // The two lower heating cases. The dark brass lozenges are individual
    // crossings of the wire grille, trimmed at the edges of each opening.
    function radiator({from:l,to:r,proud,front,top}){
      // The case has a square return against the door wall. A mitre here
      // would remove most of a metre at the corner and detach the grilles.
      const a=l===0?l:l+.038,b=r===len?r:r-.038
      const at=f=>l+(r-l)*f
      const lid=top-.078
      run(a,b,[
        [0,0],[0,front+.022,shade],[.033,front+.022,0x54210e],
        [.044,front+.015,glint],[.098,front+.015,0x663017],
        [.104,front+.009,glint],[.113,front+.008,0x351a0c],
        [.121,front+.004,0x874521],[.159,front+.004,mahogany],
        [.167,front,glint],[lid,front,0x71331e],
      ],joinery,true,false)
      run(l,r,[
        [lid,0],[lid,front+.002,shade],[lid+.007,front+.006,glint],
        [lid+.012,front+.013,shade],[lid+.026,front+.018,mahogany],
        [top-.041,proud-.004,0x4f2316],[top-.016,proud,0x6e331a],
        [top-.006,proud-.004,glint],[top,proud-.013,0xa15f39],
        [top,0,0x773a21]
      ],joinery,true,false)
      // Twin inset vents with a shadow well, dark bronze rims and two ribs.
      // The mounting strips sit within the rounded clearance envelope.
      for(const fraction of ventCentres){
        const u=at(fraction),z=.262
        box(u,top+.0007,z,1.134,.0018,.211,0x352219,'darkmetal')
        box(u,top+.0015,z,1.11,.0012,.192,0x100f13,'darkmetal')
        for(let k=-4;k<=4;k++)
          box(u,top+.00225,z+k*.02,1.096,.0015,.008,0x494043,'darkmetal')
        for(const shift of [-.55,-.184,.184,.55])
          box(u+shift,top+.0028,z,.014,.002,.191,0x2a2221,'darkmetal')
      }
      box(at(.5),top+.00045,proud*.5,.004,.001,proud-.028,shade)
      for(const f of [.062,.469,.529,.937])
        box(at(f),(lid+.164)/2,front+.001,.007,lid-.167,.006,0x38180b)
      for(const f of grilleCentres){
        const u=at(f),v=(lid+.164)/2
        box(u,v,front+.004,.198,.341,.009,0x381811)
        box(u,v,front+.009,.159,.298,.006,0x221b15,'darkmetal')
        for(const k of [-1,1]){
          box(u+k*.087,v,front+.014,.011,.324,.011,0x9a5723)
          box(u,v+k*.157,front+.014,.165,.011,.011,0x955321)
        }
        for(let s=-1;s<=1;s+=2) {
          for(let i=-5;i<=5;i++){
            const a=i*.043
            const min=Math.max(-.08,(-.146-a)/1.43), max=Math.min(.08,(.146-a)/1.43)
            if(min+.002>=max)continue
            const lowerX=u+s*min,upperX=u+s*max
            const depth=front+.014+s*.001
            const lo=v+a+1.43*min,hi=v+a+1.43*max
            poly([lowerX-.0022,lo,depth],[lowerX+.0022,lo,depth],
              [upperX+.0022,hi,depth],[upperX-.0022,hi,depth],s===1?bronze:0xcda363,brass)
          }
        }
      }
      if(l===0)plate(.72,.642,front+.01)
    }
    const ledgeCase=hallCases.find(part=>part.id===id)
    if(ledgeCase)radiator(ledgeCase.profile)

    // The shadow quirk, ogee, cyma and thin gilded slip below
    // the processional painting. The ledge stops at the large portraits.
    const ledge=[
      [4.05,0],[4.05,.012,0xb09273],[4.060,.016,0xdbc39a],
      [4.068,.016,0xf3dec0],[4.073,.014,0xc2a783],
      [4.080,.023,0xb19879],[4.098,.023,0xe6cda5],
      [4.102,.012,0xffedce],[4.121,.012,0xab9065],
      [4.132,.015,0xd4bc93],[4.151,.032,0xd4b98f],
      [4.158,.049,0xab8c67],[4.162,.049,gold,brass],
      [4.167,.043,honey,brass],[4.189,.043,0xe1c9a6],
      [4.196,.055,0xb2956d],[4.211,.059,plaster],
      [4.222,.054,0xffecca],[4.226,.060,0x8c5a2c],
      [4.232,.060,gold,brass],[4.236,.058,0xf7d196,brass],
      [4.248,.058,0xefcb8e],[4.250,.045,0xf8e6b4],
      [4.250,.018,0xffc977,light],[4.250,.005,honey,brass],
    ]
    if(id==='window'){
      // Join the curving architrave of each window, course by course.
      const at=(i,y)=>Math.sqrt((i===1?1.532:1.547)**2-(y-3.76)**2)
      for(let i=0;i<2;i++){
        const l=arches[i]+len/2,r=arches[i+1]+len/2
        for(let j=1;j<ledge.length;j++) {
          const [v,z]=ledge[j-1],[y,f,c,m]=ledge[j]
          poly([l+at(i,v),v,z],[r-at(i+1,v),v,z],
            [r-at(i+1,y),y,f],[l+at(i,y),y,f],c,m??'plaster')
        }
      }
    } else if(id==='door')run(0,len,ledge,'plaster')
    else {
      const [l,r]=id==='end'?[4.31,6.33]:[4.22,6.38]
      run(0,l,ledge,'plaster'); run(r,len,ledge,'plaster')
    }
    if(id==='window') windowFrieze(T,b)
    else b.image(p(len/2,4.86,.007),len,1.22,'hall-frieze-'+id+'.webp',yaw)

    run(0,len,[
      [5.470,.006],[5.470,.021,0x5d321d],[5.478,.026,0x87522b],
      [5.485,.023,gold,brass],[5.489,.018,0xe5b15b,brass],
      [5.494,.015,0x4d2513],[5.607,.015,0x683617],
      [5.610,.024,0x492511],[5.615,.024,0xa45b27],
      [5.624,.031,0xc48c54],[5.628,.034,gold,brass],
      [5.634,.034,0xffde8d,brass],[5.639,.031,0x79431a],
      [5.645,.037,oakShade],[5.655,.044,0x9b602c],
      [5.663,.050,oakGlint],[5.674,.049,0xb16d32],
      [5.687,.045,0xe39e57],[5.691,.032,0x663515],
      [5.702,.032,oakShade],[5.721,.038,oak],[5.725,.038,gold,brass],
      [5.730,.035,honey,brass],[5.738,.048,0x6e3a19],
      [5.744,.051,oak],[5.750,.045,oakGlint],[5.750,.012,0x99572a],
    ])
    const labels=lettering[id]
    b.image(p(len/2,5.55,.023),len,.141,'hall-trades-'+id+'.png',yaw)
    // Thin double lining beside the name of each of the fourteen trades.
    let last=0
    for(let i=0;i<labels.length;i++){
      const x=labels[i][0]*10.59/2048, gap=.049*labels[i][1]+.061
      const end=i===labels.length-1?len:(labels[i+1][0]*10.59/2048+x)/2
      for(const [l,r] of [[last+.05,x-gap],[x+gap,end-.05]]) {
        if(r-l<.08)continue
        for(const s of [-1,1]){
          box((l+r)/2,5.55+s*.034,.018,r-l,.004,.005,0x986230)
          box(s===-1?l:r,5.55,.018,.004,.068,.005,0x986230)
        }
      }
      if(i>0){
        box(last,5.55,.019,.023,.106,.012,oakShade)
        bead(last,5.55,.028,.015,.024,.010,gold)
      }
      last=end
    }

    // The upper storey is oak. Two louvres replace the corresponding
    // panels over the side doors. The shorter returns have ten full bays.
    run(0,len,[
      [5.75,.012],[5.766,.021,oakShade],
      [5.819,.021,oak],[5.834,.026,oakGlint],
      [5.847,.024,0xab632d],[5.855,.012,oakShade],
      [6.566,.012,oakShade],[6.576,.024,0x613114],
      [6.590,.024,oak],[6.640,.024,0x8e481d],
      [6.646,.038,0x72401d],[6.658,.040,oakGlint],
      [6.667,.043,0x99572a],[6.678,.044,oakShade],
      [6.684,.056,gold,brass],[6.691,.056,honey,brass],
      [6.700,.047,0xcd8a40],[6.700,0,oakGlint],
    ])
    const count=tx?20:10, edge=tx ? .323:.214, pitch=(len-2*edge)/count
    for(let i=-1;i<=count;i++){
      const l=i===-1?0:edge+i*pitch
      const r=i===count?len:i===-1?edge:edge+(i+1)*pitch
      const u=(l+r)/2,w=r-l, vent=id==='door'&&(i===1||i===18)
      if(vent) {
        box(u,6.212,.024,w-.080,.720,.020,0x492710)
        box(u,6.212,.035,w-.133,.663,.006,0x221913,'darkmetal')
        for(let j=0;j<27;j++){
          const y=5.888+.0245*j, a=w/2-.066
          poly([u-a,y,.044],[u+a,y,.044],[u+a,y+.018,.040],[u-a,y+.018,.040],0x523c2e,'darkmetal')
          poly([u-a,y+.018,.040],[u+a,y+.018,.040],[u+a,y+.021,.036],[u-a,y+.021,.036],0x856343,brass)
        }
        box(u,6.212,.044,.016,.668,.018,0xa66a34)
      } else {
        panel(u,6.212,w-.106,.718,tone(oak,varied(i*4+offset,.10)),true)
      }
      if(i!==count){
        box(r,6.212,.017,.106,.718,.014,0x905124,'wood')
      }
    }

    if(id==='window'){
      // The house arms and the surrounding palm leaves at the crown of the
      // central arch. The painted shield uses the venue's own heraldic mark.
      const x=len/2-.025
      const spine=(s,t)=>[
        x+s*(.045+.36*Math.sin(t*Math.PI*.615)),
        5.797+.55*t*t+.044*t,.073+.035*t*(1-t),
      ]
      for(const s of [-1,1]){
        const stem=[]
        for(let i=0;i<=17;i++)stem.push(p(...spine(s,i/17)))
        b.path(stem,.013,gold,brass,7)
        for(let i=0;i<17;i++){
          const t=.035+i*.057
          const base=spine(s,t), ahead=spine(s,t+.006)
          const dx=ahead[0]-base[0],dy=ahead[1]-base[1]
          const length=Math.hypot(dx,dy)
          for(const side of [-1,1]){
            // Fold the two halves of each leaf along a convex midrib.
            const rise=.51*side*s, lenLeaf=.110+.040*Math.sin(t*3)
            const sx=(dx-dy*rise)/length*lenLeaf
            const sy=(dy+dx*rise)/length*lenLeaf
            const leaf=(u,v,z)=>[base[0]+u*sx-sy*v,base[1]+u*sy+sx*v,base[2]+z]
            const edge=[leaf(0,0,.002),leaf(.34,-.13,.006),leaf(.74,-.091,.013),
              leaf(1,0,.031),leaf(.69,.092,.010),leaf(.34,.13,.008)]
            const mid=leaf(.46,0,.034)
            for(let j=0;j<6;j++){
              const c=[bronze,0xad7a33,gold,honey,0xe4ad53,0xc18b36][j]
              poly(edge[j],edge[(j+1)%6],mid,null,c,brass)
            }
          }
        }
        const volute=[]
        for(let i=0;i<=28;i++){
          const t=i/28,theta=t*2.44*Math.PI-1.2,r=.076*(1-.82*t)
          volute.push(p(x+s*(.314+Math.cos(theta)*r),5.855+Math.sin(theta)*r,.119+.006*t))
        }
        b.path(volute,.0105,gold,brass,7)
        bead(x+s*.317,5.86,.117,.020,.021,.016,honey)
      }
      const w=.59,h=.7375, y=6.238
      const xy=(a,b)=>[x+(a/480-.5)*w,y+(.5-b/600)*h]
      const contour=[[65,160],[126,131],[170,123],[188,74],[237,52],
        [302,87],[310,124],[359,134],[404,170],[443,233],[432,282],
        [452,372],[414,452],[395,516],[292,567],[241,581],[182,567],
        [83,523],[50,441],[27,374],[48,266],[37,223]]
      const outline=new T.Shape(contour.map(([a,b])=>new T.Vector2(...xy(a,b))))
      const backing=new T.ExtrudeGeometry(outline,{
        depth:.037,bevelEnabled:true,bevelSegments:2,bevelSize:.008,bevelThickness:.006,
      }).translate(-len/2,0,.063-offset)
      b.geo(backing,0x9b6626,brass)
      b.image(p(x,y,.117),w,h,'hall-arms.webp')
      const edge=[[139,325],[140,465],[148,493],[159,512],[181,537],[207,551],
        [242,565],[272,554],[300,537],[320,517],[332,489],[339,458],[339,325]]
      b.path(edge.map(([a,b])=>p(...xy(a,b),.120)),.0048,0xecbb61,brass,6)
      for(const s of [-1,1])bead(x+s*.184,6.501,.105,.026,.026,.020,gold)
    }
    flush()
  }
  b.wall(0,0)
  musicSystem(T,b)
}
