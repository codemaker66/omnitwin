import {cabinet,cover} from '../musicCase.js'

// Fireplace-end AV rack. The two housings have their own frames so the
// handles, hinge and controls keep their parallax when viewed from the side.
export function musicSystem(T,b){
  const dark='darkmetal',plastic='ceramic',steel='silver'
  const black=0x18191c, enamel=0x303238, edge=0x44474d, voidBlack=0x0a0b0e
  const grey=0xb3b4b4, chrome=0xd9dbda, red=0xb72e21, ivory=0xe2dacc
  const both=[-1,1]
  let frame=cabinet
  function p(x,y,z){
    const c=Math.cos(frame.angle),s=Math.sin(frame.angle)
    return [frame.x+c*x+s*z,y,frame.z-s*x+c*z]
  }
  // Only ease the edges with a visible return. Reuse the solid room batch.
  function box(x,y,z,w,h,d,col=enamel,mat=dark,r=0){
    if(!r){b.box(p(x,y,z),[w,h,d],col,mat,frame.angle);return}
    const g=new T.BoxGeometry(w,h,d,3,3,3)
    const {position,normal}=g.attributes,v=new T.Vector3(),n=new T.Vector3()
    const half=[w*.5,h*.5,d*.5]
    for(let i=0;i<position.count;i++){
      v.fromBufferAttribute(position,i)
      n.fromBufferAttribute(normal,i)
      for(let j=0;j<3;j++){
        const dir=Math.sign(v.getComponent(j))
        v.setComponent(j,dir*(half[j]-r))
        if(!n.getComponent(j))n.setComponent(j,dir*.025)
      }
      n.normalize()
      v.addScaledVector(n,r)
      position.setXYZ(i,v.x,v.y,v.z)
      normal.setXYZ(i,n.x,n.y,n.z)
    }
    b.geo(g.rotateY(frame.angle).translate(...p(x,y,z)),col,mat)
  }
  const stud=(x,y,z,r,d,col=grey,mat=dark,n=12)=>
    b.rod(p(x,y,z),p(x,y,z+d),r,col,mat,n)
  const pin=(x,y,z,r,h,col,mat=dark,n=16)=>
    b.rod(p(x,y,z),p(x,y+h,z),r,col,mat,n)
  function screw(x,y,z){
    stud(x,y,z,.0038,.0018,grey,steel,8)
    box(x,y,z+.0021,.0047,.00085,.0006,voidBlack)
  }
  // The front left castor is visible. The other front support sits in
  // the cream cup visible below the projecting corner in station 34.
  for(const s of both)for(const t of both){
    const x=s*.258,z=t*.26
    if(s===1&&t===1){
      pin(x,0,z,.053,.047,ivory,plastic,36)
      pin(x,.047,z,.049,.008,0xaaa59a,plastic,32)
      pin(x,.055,z,.042,.004,black)
    }else{
      stud(x,.024,z-.011,.024,.022,0x212123,plastic,24)
      stud(x,.024,z+.011,.014,.002,grey)
      for(const a of both)box(x,.035,z+a*.015,.021,.029,.004,grey,steel)
      stud(x,.024,z+.017,.005,.003,chrome,steel)
      pin(x,.048,z,.013,.011,grey,steel)
    }
  }
  box(0,.065,0,.598,.015,.609,0x341911,'oak')
  box(0,.514,0,.620,.886,.622,0x7b3b23,'wood',.0035)
  box(0,.956,0,.627,.008,.629,0x472112,'oak')
  box(0,.967,0,cabinet.width,.017,cabinet.depth,0x864125,'oak',.003)
  // Folded steel, rolled top lip and inset removable side panel.
  box(0,.99,0,.6,.029,.601,black,dark,.003)
  box(0,1.273,-.053,.577,.54,.48,voidBlack)
  box(0,1.555,0,.602,.03,.604,enamel,dark,.003)
  for(const s of both){
    box(s*.288,1.272,0,.021,.536,.591,black)
    for(const a of both)box(s*.29,1.272,a*.267,.02,.534,.06,enamel,dark,.0016)
    box(s*.293,1.272,0,.014,.531,.468,0x34373e,dark,.0018)
    box(s*.301,1.493,.009,.003,.044,.028,black)
    box(s*.303,1.496,.009,.002,.023,.020,voidBlack)
    box(s*.304,1.487,.009,.004,.008,.020,edge)
    box(s*.262,1.272,.234,.034,.53,.091,black)
    box(s*.24,1.268,.236,.019,.514,.027,0x232328)
  }
  const face=.254
  function strip(y,h,col){
    box(0,y,face-.01,.477,h-.002,.020,col,dark,.0011)
    for(const s of both)for(const a of both)screw(s*.231,y+a*(h/2-.010),face)
  }
  const knob=(x,y,colour,r=.007)=>{
    stud(x,y,face,r+.0018,.003,black)
    stud(x,y,face+.003,r,.011,colour,dark,14)
    stud(x,y,face+.014,r*.82,.001,colour,plastic,14)
    box(x,y+r*.53,face+.0153,.0011,r*.8,.0006,ivory,plastic)
  }
  strip(1.456,.089,0x24262b)
  for(let j=0;j<9;j++){
    const x=(j-4)*.043
    for(let i=0;i<3;i++)knob(x,1.43+i*.025,[0xa7a096,0x94382d,0x6b4342][i],.0058)
    box(x,1.489,face+.0004,.016,.0013,.0008,grey,plastic)
  }
  strip(1.3895,.0445,0xb9b6ad)
  for(let j=0;j<8;j++){
    const x=-.18+.039*j
    knob(x,1.389,0x344563,.0073)
    stud(x-.013,1.389,face,.0026,.002,black)
  }
  box(.161,1.39,face+.001,.087,.025,.002,0x121419,plastic)
  for(let i=0;i<4;i++)for(let j=0;j<2;j++)
    box(.133+i*.017,1.385+j*.009,face+.0023,.009,.002,.0006,0x384661)
  // Letter the six small tape labels without a large texture allocation.
  const glyphs=[
    '0,4 0,0 1.5,2 3,0 3,4','0,0 2,0|1,0 1,4|0,4 2,4','2,0 0,0 0,4 2,4',
    '0,1 1,0 1,4|0,4 2,4','0,0 2,0 2,2 0,2 0,4 2,4','0,0 2,0 2,4 0,4|0,2 2,2',
    '0,0 0,2 2,2|2,0 2,4','2,0 0,0 0,2 2,2 2,4 0,4','2,0 0,0 0,4 2,4 2,2 0,2'
  ]
  function label(x,y,mic){
    box(x,y,face+.0006,.032,.012,.0012,ivory,plastic)
    const vertices=[]
    for(const [char,dx] of [[0,-7],[1,-2.5],[2,1],[mic+2,5]]){
      for(const path of glyphs[char].split('|')){
        const points=path.split(' ').map(pair=>pair.split(',').map(Number))
        for(let i=1;i<points.length;i++){
          const [a,h]=points[i-1],[u,v]=points[i]
          const k=.29/Math.hypot(u-a,v-h)
          const dot=(l,t,s)=>p(x+.00165*(dx+l+s*(v-h)*k),y+.00165*(2-t+s*(u-a)*k),face+.00149)
          const A=dot(a,h,1),B=dot(u,v,1),C=dot(u,v,-1),D=dot(a,h,-1)
          vertices.push(...A,...B,...C,...A,...C,...D)
        }
      }
    }
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
    b.geo(g,0x19191b,plastic)
  }
  for(let i=0;i<6;i++){
    const light=i===2||i>=4
    const x=i%2?.112:-.112,y=1.345-Math.floor(i/2)*.04445
    box(x,y,face-.01,.222,.042,.02,light?0xbab8ad:0x242328,dark,.001)
    label(x-.088,y+.006,i+1)
    box(x-.014,y,face+.001,.099,.032,.002,0x101115)
    box(x-.014,y,face+.0025,.09,.026,.001,0x172029,plastic)
    for(let j=0;j<5;j++)stud(x+.049+(j%3)*.014,y+.006-Math.floor(j/3)*.012,
      face,.0039,.003,light?0x414249:0x828387)
    stud(x+.094,y,face,.005,.004,light?0x7a7b78:0x626469)
    screw(Math.sign(x)*.231,y,face-.001)
  }
  b.rod(p(-.21,1.342,.28),p(-.269,1.427,.293),.0037,black,dark,10,.0023)
  strip(1.211,.0445,black)
  box(-.048,1.211,face+.001,.208,.023,.002,0x131a20,plastic)
  knob(.11,1.211,0x333539,.012)
  strip(1.1665,.0445,0x18191b)
  strip(1.122,.0445,0x333437)
  stud(-.159,1.123,face,.006,.003,0x7b281d,plastic)
  for(let i=0;i<7;i++){
    const x=-.107+i*.049
    box(x,1.121,face+.001,.045,.036,.002,0xb5ab98)
    box(x,1.121,face+.003,.032,.035,.005,black)
    box(x,1.121,face+.007,.022,.027,.006,red,plastic,.0015)
    box(x,1.128,face+.0102,.001,.006,.0004,ivory,plastic)
    box(x,1.114,face+.0102,.006,.001,.0004,0xbd8772,plastic)
  }
  strip(1.0555,.0889,0x242527)
  for(let j=0;j<3;j++)for(let i=0;i<17;i++)
    box(-.201+i*.025,1.035+j*.02,face+.0006,.014,.012,.0012,voidBlack)
  // Low ivory wedge and its curled lead on top of the rack.
  box(.219,1.585,-.161,.107,.029,.123,0xdad4c1,plastic,.004)
  const lid=new T.BoxGeometry(.109,.008,.124)
  const corners=lid.attributes.position
  for(let i=0;i<corners.count;i++){
    if(corners.getY(i)>0&&corners.getZ(i)<0)corners.setY(i,.030)
  }
  lid.computeVertexNormals()
  b.geo(lid.rotateY(cabinet.angle).translate(...p(.219,1.591,-.161)),ivory,plastic)
  for(let j=0;j<6;j++)box(.214,1.58+j*.0021,-.100,.063,.0007,.001,0x68665d)
  const cable=[]
  for(let i=0;i<=60;i++){
    const t=i/60
    cable.push(p(.174-.113*t,1.581+.006*Math.sin(16*Math.PI*t),-.176+.013*Math.cos(16*Math.PI*t)))
  }
  cable.push(p(.042,1.575,-.283),p(.043,1.566,-.307),p(.043,1.408,-.311))
  b.path(cable,.0025,ivory,plastic,6)
  // The door is ajar. Trace its glazing over the equipment in musicFinish.
  // Keep the metal rim, seal, lock escutcheon and hinge barrels in relief.
  frame=cover
  const mid=cover.y+cover.height*.5
  for(const s of both){
    box(s*.2605,mid,0,.083,.533,.019,0x26272b,dark,.002)
    box(0,mid+s*.24075,0,.438,.0515,.019,0x26272b,dark,.002)
    box(s*.217,mid,0,.005,.433,.007,voidBlack)
    box(0,mid+s*.213,0,.43,.004,.007,voidBlack)
    pin(.293,mid+s*.183-.031,0,.009,.062,edge)
  }
  stud(-.257,mid,.009,.015,.003,black,dark,24)
  stud(-.257,mid,.012,.013,.004,chrome,steel,28)
  stud(-.257,mid,.016,.009,.001,0x979898,dark,24)
  box(-.257,mid,.0177,.003,.012,.0016,voidBlack)
}

