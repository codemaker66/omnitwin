// Studio equipment in metres. The front of a screen or lens faces -Z.
// Cabinet merges each collection into a shared, shaded piece, so trim,
// inlays and hardware never issue their own draws.
const sides=[-1,1]
const black=0x1c1b20, charcoal=0x36373d, pewter=0x88898d, gold=0xd0a15e
const mahogany=0x673628, heart=0x562917, edge=0x81503c

// A two-plane roll around every edge catches the window even in silhouette.
// The six faces share their tangents at the seam. Avoid a bevelled grid on
// tiny handles, keys and seams that are already below a screen pixel.
function rolled(T,b,p,size,colour,kind,r=.006,pitch=0){
  const g=new T.BoxGeometry(2,2,2,3,3,3)
  const {position,normal}=g.attributes
  const v=new T.Vector3()
  r=Math.min(r,Math.min(...size)*.48)
  for(let j=0;j<position.count;j++){
    const x=position.getX(j),y=position.getY(j),z=position.getZ(j)
    v.set(Math.round(x),Math.round(y),Math.round(z)).normalize()
    normal.setXYZ(j,v.x,v.y,v.z)
    position.setXYZ(j,Math.sign(x)*(size[0]/2-r)+r*v.x,
      Math.sign(y)*(size[1]/2-r)+r*v.y,Math.sign(z)*(size[2]/2-r)+r*v.z)
  }
  if(pitch)g.rotateX(pitch)
  g.translate(...p)
  b.geo(g,colour,kind)
}

// The supplied bar and servery have different working sides. The public
// face is -Z. Keep shelves, catches and wheels within the plan envelope.
function castor(T,b,x,z,turn=0){
  const ax=Math.cos(turn),az=Math.sin(turn)
  const point=(u,y)=>[x+ax*u,y,z+az*u]
  const spindle=(a,r,c)=>b.rod(point(-a,.024),point(a,.024),r,c,'darkmetal',10)
  // Rotate around the swivel axis after laying the tyre flat on the
  // ground. A shortest-arc rotation to a tilted axle rolls the contact
  // point between facets and leaves the loaded trolley hovering.
  const tyre=new T.CylinderGeometry(.024,.024,.022,16)
  tyre.rotateZ(-Math.PI/2).rotateY(-turn).translate(x,.024,z)
  b.geo(tyre,black,'darkmetal')
  spindle(.012,.014,charcoal)
  spindle(.017,.004,pewter)
  for(const s of sides)b.box(point(s*.014,.037),[.003,.03,.018],pewter,'darkmetal',-turn)
  b.rod([x,.051,z],[x,.068,z],.013,pewter,'darkmetal',12)
}

// Cut the bead and reveal on a single mitred loop. The cove catches
// window light in profile even after the surrounding case is instanced.
// Each side keeps the grain direction of its rail or stile.
const bead=[
  [0,-.001,.53],[.002,.003,.81],[.005,.005,1.15],
  [.008,.005,1.04],[.011,.004,.86],[.015,.008,1.08],
  [.017,.013,1.2],[.02,.014,1.08],[.023,.013,.98],
  [.027,.005,.58],[.03,.003,.36],[.034,.003,.42],[.041,.007,.84],
  [.048,.009,1]
]
function frame(T,b,[x,y,z],w,h,angle,colour=mahogany){
  const c=Math.cos(angle),s=Math.sin(angle)
  const corners=[[-1,-1],[1,-1],[1,1],[-1,1]]
  const corner=(i,[inset,out])=>{
    const [a,d]=corners[i%4],u=a*(w/2-inset)
    return [x+c*u+s*out,y+d*(h/2-inset),z-s*u+c*out]
  }
  for(const direction of [0,1]){
    const pos=[],tones=[],index=[]
    function strip(points,light){
      const k=pos.length/3
      for(let i=0;i<4;i++){
        pos.push(...points[i])
        tones.push(light[i],light[i],light[i])
      }
      index.push(k,k+1,k+2,k,k+2,k+3)
    }
    for(let side=direction;side<4;side+=2){
      for(let i=1;i<bead.length;i++){
        const outer=bead[i-1],inner=bead[i]
        strip([corner(side,outer),corner(side+1,outer),corner(side+1,inner),corner(side,inner)],
          [outer[2],outer[2],inner[2],inner[2]])
      }
    }
    if(direction)strip(corners.map((_,i)=>corner(i,bead.at(-1))),[.83,.86,1,.98])
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(pos,3))
    g.setAttribute('color',new T.Float32BufferAttribute(tones,3))
    g.setIndex(index)
    g.computeVertexNormals()
    b.geo(g,colour,direction?'wood':'oak')
  }
}

// A raised horseshoe top leaves room for the operator's work surface.
// Form the concave apron as one continuous piece with no coincident boxes.
function barTop(T,b,w,h,d){
  function moulding(y,depth,margin,r,colour){
    const x=w/2-margin-r,z=d/2-margin-r,well=w*.381+margin+r,lip=.102-margin-r
    const path=new T.Shape()
    path.moveTo(-x,z)
    for(const [a,v] of [[x,z],[x,-z],[well,-z],[well,-lip],[-well,-lip],[-well,-z],[-x,-z]])
      path.lineTo(a,v)
    path.closePath()
    const g=new T.ExtrudeGeometry(path,{depth:depth-2*r,bevelSize:r,bevelThickness:r,
      bevelSegments:3,steps:1})
    g.rotateX(-Math.PI/2).translate(0,y-depth+r,0)
    b.geo(g,colour,'oak')
  }
  moulding(h-.061,.037,.035,.003,heart)
  moulding(h-.044,.018,.021,.004,mahogany)
  moulding(h,.045,0,.007,0x56281a)
}

function barShelves(T,b,w,d,base,top){
  const unit=w-.268,u=unit/3,left=-unit/2
  const steel=0x8c8780,lined=0x342f2b,lip=d/2-.053
  const work=top-.166
  const tray=(x,y,length,tint)=>{
    b.box([x,y,0],[length,.016,d-.117],tint,'darkmetal')
    rolled(T,b,[x,y-.006,lip],[length,.025,.014],steel,'darkmetal',.002)
  }
  // The back of each pigeonhole is shadowed even at planner scale.
  b.box([0,(base+top)/2,-d/2+.068],[w-.192,top-base,.018],lined,'darkmetal')
  tray(0,base+.014,unit,lined)
  for(let i=0;i<=3;i++){
    const x=left+i*u
    b.box([x,(work+base)/2,0],[.019,work-base,d-.108],steel,'darkmetal')
    b.box([x,(work+base)/2,lip],[.022,work-base,.008],0xb7b4ad,'darkmetal')
  }
  for(const a of [.37,.68])tray(left+u,base+(work-base)*a,2*u-.022,lined)
  tray(left+u,work,2*u+.018,0x474443)
  // Stepped bottle well at the right. Fit a rolled rim and recessed
  // drain positions into the folded steel face.
  const x=left+2.5*u
  for(let i=0;i<3;i++){
    const y=work-.263+.076*i,z=lip-.071-.15*i
    b.box([x,y,z],[u-.018,.012,.157],0x5f5e5e,'darkmetal')
    rolled(T,b,[x,y+.025,z+.069],[u-.02,.07,.013],0xaaa8a2,'darkmetal',.004)
    for(const sign of sides)b.box([x+sign*(u/2-.017),y+.035,z],[.008,.078,.15],steel,'darkmetal')
    for(let j=-4;j<=4;j++){
      const p=x+j*u*.092
      b.rod([p,y+.028,z+.075],[p,y+.028,z+.077],.008,black,'darkmetal',10)
    }
  }
}

function lattice(T,b,w,y,face){
  const z=-face-.007,l=.335*w,h=.064
  b.box([0,y,z],[2*l+.018,2*h+.018,.011],0x211b18,'darkmetal')
  for(const sign of sides){
    b.box([0,y+sign*(h+.005),z-.007],[2*l+.028,.012,.012],edge,'oak')
    b.box([sign*(l+.006),y,z-.007],[.012,2*h,.012],edge,'wood')
    // Separate the crossing strips by their diameter. Clip
    // the diagonal strips precisely at the edges of the opening.
    const step=.064
    for(let i=-Math.floor((l+h)/step);i<=Math.floor((l+h)/step);i++){
      const intercept=i*step,a=Math.max(-h,-l-intercept),v=Math.min(h,l-intercept)
      if(v-a<.004)continue
      const at=t=>[intercept+t,y+t*sign,z-.0105-sign*.0024]
      b.rod(at(a),at(v),.0023,0xc29a60,'brass',6)
    }
  }
}

function counter(T,b,{slug,width:w,height:h,depth:d}){
  const bar=slug==='bar-counter',base=bar?0:.066
  if(!bar)for(const x of [-w/2+.09,0,w/2-.09])for(const s of sides)castor(T,b,x,s*(d/2-.08),s*.24)
  const low=base+(bar?.106:.054),top=h-.098,mid=(low+top)/2,face=d/2-.054
  rolled(T,b,[0,(base+low)/2,0],[w-.064,low-base,d-.064],heart,'oak')
  rolled(T,b,[0,low,0],[w-.054,.015,d-.054],mahogany,'oak')
  // Separate carcass panels leave the working side of the bar open.
  b.box([0,mid,-face+.015],[w-.13,top-low,.03],heart,'wood')
  for(const s of sides){
    const x=s*(w/2-.052)
    rolled(T,b,[x-s*.038,mid,0],[.076,top-low,2*face+.012],heart,'wood',.004)
    frame(T,b,[x,mid,0],2*face-.076,top-low-.102,s*Math.PI/2)
  }
  const fieldWidth=bar?w-.226:w*.67
  const shoulder=bar?top-.063:top-.2
  for(let i=-1;i<=1;i++)
    frame(T,b,[i*fieldWidth/3,(low+.059+shoulder)/2,-face],
      fieldWidth/3-.04,shoulder-low-.059,Math.PI,bar?0x67321d:0x73432c)
  if(bar){
    barTop(T,b,w,h,d)
    barShelves(T,b,w,d,low,top)
    return
  }
  lattice(T,b,w,top-.105,face)
  b.box([0,mid,0],[w-.214,top-low,2*face-.011],heart,'wood')
  for(const s of sides){
    frame(T,b,[s*w*.391,mid,-face],w*.091,top-low-.08,Math.PI)
    const x=s*(w-.224)/4
    rolled(T,b,[x,mid,face],[2*Math.abs(x)-.004,top-low-.028,.027],heart,'wood',.003)
    frame(T,b,[x,mid,face+.0135],2*Math.abs(x)-.102,top-low-.123,0)
    const p=s*.034
    b.rod([p,mid,face+.013],[p,mid,face+.019],.012,gold,'brass',16)
    b.rod([p,mid,face+.019],[p,mid,face+.027],.005,gold,'brass',12)
    b.ball([p,mid,face+.028],[.011,.011,.009],gold,'brass',14)
  }
  rolled(T,b,[0,h-.081,0],[w-.068,.036,d-.068],heart,'oak')
  rolled(T,b,[0,h-.055,0],[w-.033,.02,d-.033],mahogany,'oak')
  rolled(T,b,[0,h-.023,0],[w,.046,d],heart,'oak',.009)
}

function lectern(T,b,{width:w,height:h,depth:d}){
  rolled(T,b,[0,.035,0],[w,.07,d],heart,'oak',.008)
  rolled(T,b,[0,.093,0],[w-.056,.048,d-.05],mahogany,'oak')
  rolled(T,b,[0,.121,0],[w-.082,.022,d-.07],heart,'oak')
  const slope=-Math.PI/18,s=Math.sin(slope),c=Math.cos(slope)
  const thickness=.03,depth=d-.018,r=.004
  const centre=h-((depth/2-r)*-s+thickness/2*c)
  const underside=z=>centre-z*s/c-thickness/(2*c)
  // Carry both cheeks up to the underside. The old flat support left
  // a suspended reading board and the lip floated above the slope.
  const plinth=.126
  const side=(x,z,width,length,col)=>{
    const g=new T.BoxGeometry(width,1,length)
    const p=g.attributes.position
    for(let i=0;i<p.count;i++){
      const at=z+p.getZ(i)
      p.setXYZ(i,x+p.getX(i),p.getY(i)>0?underside(at)+.001:plinth,at)
    }
    g.computeVertexNormals()
    b.geo(g,col,'wood')
  }
  side(0,.17,.442,.039,heart)
  for(const sign of sides){
    side(sign*.199,-.021,.044,.343,mahogany)
    frame(T,b,[sign*.221,.555,0],.283,.747,sign*Math.PI/2)
  }
  frame(T,b,[0,.578,.1895],.342,.79,0)
  b.box([0,.491,-.161],[.354,.727,.052],heart,'wood')
  frame(T,b,[0,.49,-.187],.28,.598,Math.PI)
  rolled(T,b,[0,.855,-.012],[.358,.023,.384],mahogany,'oak')
  // Recess the shelf interior. Leave it empty for independent AV choices.
  b.box([0,.947,.148],[.354,.161,.009],0x3e1f17,'wood')
  rolled(T,b,[0,centre,0],[w,thickness,depth],mahogany,'oak',r,slope)
  const local=(x,y,z)=>[x,centre+y*c-z*s,z*c+y*s]
  rolled(T,b,local(0,.027,-.211),[w-.066,.025,.018],heart,'oak',.003,slope)
  b.rod(local(-.249,.039,-.211),local(.249,.039,-.211),.0022,gold,'brass',12)
}

function divider(T,b,{width:w,height:h,depth:d}){
  const step=(w-.08)/8
  for(let j=0;j<8;j++){
    const x=(j-3.5)*step
    rolled(T,b,[x,(h+.109)/2,0],[step-.005,h-.129,.041],0x807d78,'carpet',.005)
    for(const y of [.107,h-.011])rolled(T,b,[x,y,0],[step-.004,.022,.046],charcoal,'darkmetal',.003)
    if(j){
      const seam=x-step/2
      b.rod([seam,.071,0],[seam,h-.019,0],.009,charcoal,'darkmetal',10)
      for(const y of [.168,h/2,h-.158])
        b.rod([seam,y-.043,0],[seam,y+.043,0],.013,pewter,'darkmetal',10)
      b.box([seam,.074,0],[.026,.024,.354],charcoal,'darkmetal')
      for(const z of [-.161,.161])castor(T,b,seam,z)
    }
  }
  for(const sign of sides){
    const x=sign*(w/2-.026)
    rolled(T,b,[x,.074,0],[.036,.023,d],charcoal,'darkmetal',.004)
    b.box([x,(h+.082)/2,0],[.031,h-.082,.046],charcoal,'darkmetal')
    for(const s of sides){
      const z=s*(d/2-.043)
      // A round grab rail returns into the post on each side of the fabric.
      const pts=[[x,.082,z],[x,.771,z]]
      for(let i=1;i<=6;i++){
        const a=i*Math.PI/12
        pts.push([x,.771+.062*Math.sin(a),z-s*.062*(1-Math.cos(a))])
      }
      pts.push([x,.833,0])
      b.path(pts,.009,charcoal,'darkmetal',10)
      b.rod([x,.083,z],[x,.124,z],.013,pewter,'darkmetal',12)
      castor(T,b,x,z)
    }
  }
}

// The dark stage skirt turns the corners below a black rolled nosing.
// Use a whole number of pleats along each edge so that the returns meet
// without light leaking through. Give the free hem more swing than the tape.
function platform(T,b,{width:w,depth:d,height:h}){
  rolled(T,b,[0,h-.022,0],[w,.024,d],0x302f32,'darkmetal',.003)
  rolled(T,b,[0,h-.006,0],[w-.003,.012,d-.003],charcoal,'carpet',.002)
  rolled(T,b,[0,h-.036,0],[w-.018,.014,d-.018],black,'fabric',.002)
  const pos=[],index=[],tones=[]
  for(const s of sides)for(const long of [true,false]){
    const length=(long?w:d)-.032
    const n=Math.round(length/.054)*6
    for(let i=0;i<=n;i++){
      const v=i/n-.5
      const envelope=Math.min(1,Math.min(i,n-i)/5)
      for(const t of [0,.026,.3,.828,1]){
        const phase=i*Math.PI/3+.53*t+.59*Math.sin(21*v+3*t)
        const fold=Math.cos(phase)
        const u=s*v*length
        const y=t*(h-.042)+.003*(1-t)*envelope*(1+Math.cos(phase+.72))
        const radius=s*((long?d:w)/2-.016+envelope*(.012-.006*t)*fold)
        const a=pos.length/3
        pos.push(long?u:radius,y,long?radius:-u)
        const light=(.775+.225*fold)*(t===1?.51:t===0?.46:.72+.28*t)
        tones.push(light,light,light)
        if(i&&t>0)index.push(a-6,a-1,a,a-6,a,a-5)
      }
    }
  }
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  g.setAttribute('color',new T.Float32BufferAttribute(tones,3))
  g.setIndex(index)
  g.computeVertexNormals()
  b.geo(g,0x28252a,'fabric')
  b.box([0,(h-.05)/2,0],[w-.071,h-.05,d-.071],black,'fabric')
}

// One closed, lightly arrised insert per oak finger. Keep the module
// square and the walking surface flat so adjoining panels tile cleanly.
function parquet(T,b,{width:w,height:h,depth:d}){
  b.box([0,(h-.013)/2,0],[w,h-.013,d],charcoal,'darkmetal')
  // Back the joints directly below the bevel so the fine gaps stay
  // shallow under magnification or low raking light.
  b.box([0,h-.007,0],[w-.001,.012,d-.001],0x57351e,'wood')
  const colours=[0xba8658,0xc39363,0xb57f53,0xa8754e,0xc38d5d,0xb78454,0xc39669]
  const pos=[],index=[],tones=[]
  const ring=[[-1,-1],[-1,1],[1,1],[1,-1]]
  for(let i=0;i<4;i++)for(let j=0;j<4;j++){
    const across=(i+j)%2===0
    for(let k=0;k<4;k++){
      const t=(k-1.5)/16
      const x=(i-1.5)*w/4+(across?0:t*w),z=(j-1.5)*d/4+(across?t*d:0)
      const u=w/(across?8:32)-.0004,v=d/(across?32:8)-.0004
      const col=new T.Color(colours[(i*13+j*17+k*5)%colours.length])
      const start=pos.length/3
      const quad=(a,c,e,f)=>index.push(start+a,start+c,start+e,start+a,start+e,start+f)
      // Duplicate rim vertices keep the wear surface planar, with a
      // distinct narrow highlight where it meets the bevel.
      for(const [y,inset,shade] of [[-.011,0,.44],[-.0008,0,.8],[0,.001,1],[0,.001,1]]){
        for(const [a,c] of ring){
          const light=shade*(1+.041*(across?c:a))
          pos.push(x+a*(u-inset),h+y,z+c*(v-inset))
          tones.push(col.r*light,col.g*light,col.b*light)
        }
      }
      for(let e=0;e<4;e++){
        const f=(e+1)%4
        quad(e,f,f+4,e+4)
        quad(e+4,f+4,f+8,e+8)
      }
      quad(12,13,14,15)
      quad(3,2,1,0)
    }
  }
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  g.setAttribute('color',new T.Float32BufferAttribute(tones,3))
  g.setIndex(index)
  g.computeVertexNormals()
  b.geo(g,0xffffff,'oak')
}

function screen(T,b,{slug,width:w,height:h,depth:d}){
  const tv=slug==='hisense-television',face=tv?w*9/16:h-.5
  const leg=tv?.314:w/2-.033
  rolled(T,b,[0,h-face/2,0],[w,face,.044],black,'darkmetal',.004)
  const gap=tv?.022:.088
  const panel=h-face/2
  // Soft laminated front with a narrow bezel, return and mounting bars.
  // Keep both displays off until the event supplies actual media.
  rolled(T,b,[0,panel,-.023],[w-gap,face-gap,.003],tv?0x10151f:0xf2f1ea,tv?'ceramic':'fabric',.001)
  if(tv){
    rolled(T,b,[0,panel+.012,.034],[w*.83,face*.71,.036],0x28272c,'darkmetal',.009)
    for(let j=-15;j<=15;j++)b.box([.028*j,panel+face*.29,.052],[.009,.051,.002],0x101015,'darkmetal')
    for(const y of [1.185,1.52]){
      b.box([0,y,.061],[2*leg+.107,.043,.023],black,'darkmetal')
      for(const sign of sides){
        const x=sign*(leg+.04)
        b.rod([x,y,.07],[x,y,.075],.006,pewter,'darkmetal',8)
      }
    }
    b.ball([w/2-.052,h-face+.005,-.022],[.002,.002,.001],0x943723,'ceramic',8)
  }else{
    for(const y of [h-.019,h-face+.019]){
      b.rod([-.5*w+.006,y,.008],[.5*w-.006,y,.008],.018,charcoal,'darkmetal',16)
      for(const sign of sides)b.rod([sign*(w/2-.029),y,.006],[sign*w/2,y,.006],.019,black,'darkmetal',16)
    }
    b.box([0,h-face-.173,0],[w-.061,.347,.009],0x26242a,'fabric')
    b.rod([-leg,h-face-.346,.002],[leg,h-face-.346,.002],.009,black,'darkmetal',12)
  }
  for(const s of sides){
    const x=s*leg,top=tv?h-.18:.54,foot=tv?.072:.032
    rolled(T,b,[x,foot,0],[.043,.037,d],black,'darkmetal')
    for(const a of sides){
      const z=a*(d/2-.035)
      if(tv)castor(T,b,x,z)
      else b.rod([x,0,z],[x,.019,z],.021,black,'darkmetal',14)
    }
    const post=tv?.089:0
    b.box([x,(top+foot)/2,post],[.038,top-foot,.041],tv?pewter:black,'darkmetal')
    if(tv){
      for(const y of [.137,.862,top-.015])b.box([x,y,post],[.042,.03,.045],black,'darkmetal')
      for(let j=0;j<5;j++){
        const y=.685+j*.029
        b.rod([x,y,post+.02],[x,y,post+.022],.0045,black,'darkmetal',10)
      }
    }else{
      for(const y of [.148,.41,.508])b.box([x,y,0],[.045,.028,.049],0x39393a,'darkmetal')
    }
  }
  if(tv)b.box([0,.085,0],[2*leg,.033,.035],black,'darkmetal')
}

function projector(T,b,{width:w,height:h,depth:d}){
  const lip=-d/2
  for(const s of sides){
    for(const a of sides)b.rod([a*.232,0,s*.125],[a*.232,.01,s*.125],.017,black,'darkmetal',14)
    b.box([s*.149,.05,lip+.008],[.183,.054,.004],black,'darkmetal')
    for(let j=0;j<8;j++)b.box([s*.149,.026+j*.007,lip+.005],[.187,.002,.005],charcoal,'darkmetal')
  }
  rolled(T,b,[0,(h+.006)/2,.004],[w-.004,h-.007,d-.008],0x49484c,'darkmetal',.014)
  for(const s of sides){
    const x=s*(w/2-.0018)
    b.box([x,.054,0],[.001,.063,.246],black,'darkmetal')
    for(let i=-11;i<=11;i++)
      b.box([x+s*.0009,.054,.0105*i],[.001,.06,.0025],0x595b60,'darkmetal')
    for(const z of [-.112,.112])
      b.rod([s*.194,h-.002,z],[s*.194,h,z],.004,black,'darkmetal',10)
  }
  // Stepped barrel, brushed flange and a convex coated optical surface.
  const barrel=(r,z,length,col)=>b.rod([0,.052,lip+z],[0,.052,lip+z+length],r,col,'darkmetal',36)
  barrel(.042,.003,.011,black)
  barrel(.037,.002,.003,pewter)
  barrel(.035,.001,.003,black)
  barrel(.03,.0008,.001,0x152125)
  b.ball([0,.052,lip+.004],[.028,.028,.004],0x1c3040,'crystal',24)
}

function laptop(T,b,{width:w,height:h,depth:d}){
  rolled(T,b,[0,.008,-.02],[w-.001,.016,d-.04],0xb4b3b6,'darkmetal',.005)
  b.box([0,.016,.006],[.308,.001,.102],black,'darkmetal')
  for(let j=0;j<6;j++)for(let i=0;i<16;i++){
    b.box([(i-7.5)*.019,.017,(j-2.5)*.016+.006],[.017,.002,.014],charcoal,'darkmetal')
  }
  rolled(T,b,[0,.016,-.081],[.115,.0006,.061],0x64656b,'darkmetal',.0002)
  b.box([0,.0164,-.081],[.113,.0002,.059],0xa9a9ad,'darkmetal')
  for(const sign of sides){
    for(let i=-8;i<=8;i++)b.box([sign*.166,.016,.005+i*.005],[.008,.0004,.001],charcoal,'darkmetal')
    for(const z of [.011,.041])b.box([sign*.179,.008,z],[.002,.004,.016],black,'darkmetal')
  }
  b.rod([-.17,.016,.079],[.17,.016,.079],.006,pewter,'darkmetal',14)
  const tilt=.174
  const height=(h-.017)/Math.cos(tilt)
  const y=h-(height/2*Math.cos(tilt)+.0015*Math.sin(tilt))
  const z=.079+Math.sin(tilt)*height/2
  rolled(T,b,[0,y,z],[w,height,.009],charcoal,'darkmetal',.003,tilt)
  rolled(T,b,[0,y+.0008,z-.005],[w-.018,height-.02,.002],0x11141c,'ceramic',.0006,tilt)
  const lensZ=z+Math.sin(tilt)*(height*.5-.006)-.0045
  b.ball([0,h-.005,lensZ],[.0025,.0025,.001],black,'darkmetal',10)
}

function microphones(T,b,{slug,height:h}){
  const post=(y,end,r,c=black,r2=r)=>b.rod([0,y,0],[0,end,0],r,c,'darkmetal',18,r2)
  if(slug==='mic-stand'){
    for(let i=0;i<3;i++){
      const a=2*Math.PI*i/3,x=.237*Math.sin(a),z=.237*Math.cos(a)
      b.rod([0,.263,0],[x,.01,z],.009,black,'darkmetal')
      b.rod([x,0,z],[x,.021,z],.012,black,'darkmetal')
    }
    post(.23,.288,.019)
    post(.237,.243,.02,charcoal)
    b.rod([0,.266,0],[.038,.266,0],.0045,pewter,'darkmetal',12)
    rolled(T,b,[.041,.266,0],[.009,.016,.034],charcoal,'darkmetal',.004)
    post(.288,.943,.012)
    post(.92,.99,.016)
    for(let j=0;j<6;j++)post(.929+j*.009,.933+j*.009,.0167,charcoal)
    post(.99,h-.061,.009,pewter)
    post(1.002,1.009,.011,black)
    post(h-.061,h,.016,black,.019)
  }else if(slug==='microphone'){
    post(0,.009,.05)
    post(.009,.023,.049,charcoal,.026)
    post(.023,.078,.005)
    post(.022,.03,.008,pewter,.006)
    for(let j=0;j<10;j++)post(.032+j*.004,.034+j*.004,.0056,charcoal)
    b.rod([0,.012,-.033],[0,.019,-.033],.005,0x373539,'darkmetal',12)
    const curve=new T.QuadraticBezierCurve3(
      new T.Vector3(0,.078,0),new T.Vector3(0,.164,0),new T.Vector3(0,.219,-.031))
    b.geo(new T.TubeGeometry(curve,10,.004,8,false),black,'darkmetal')
    b.rod([0,.216,-.029],[0,h-.003,-.039],.009,black,'darkmetal',14,.008)
    b.ball([0,h-.008,-.038],[.008,.008,.008],charcoal,'fabric')
  }else if(slug==='handheld-microphone'){
    post(0,.182,.014,black,.018)
    post(.002,.008,.0146,charcoal)
    post(.168,.177,.019,charcoal)
    post(.177,.182,.019,pewter)
    rolled(T,b,[0,.133,-.0165],[.01,.024,.003],0x424246,'darkmetal',.001)
    rolled(T,b,[0,.138,-.018],[.008,.01,.002],black,'darkmetal',.0008)
    // A pressed mesh dome with alternating highlights around the woven
    // courses. There is no transparency pass or UV texture dependency.
    const dome=new T.SphereGeometry(.025,48,24)
    const values=[]
    for(let j=0;j<=24;j++)for(let i=0;i<=48;i++){
      const shade=(i+j)%2?.45:1.12
      values.push(shade,shade,shade)
    }
    dome.setAttribute('color',new T.Float32BufferAttribute(values,3))
    dome.translate(0,h-.025,0)
    b.geo(dome,0xb4b5bc,'darkmetal')
    post(h-.027,h-.024,.025,charcoal)
  }else{
    rolled(T,b,[0,.038,0],[.05,.076,.028],black,'darkmetal',.005)
    rolled(T,b,[0,.047,.018],[.015,.052,.004],charcoal,'darkmetal',.001)
    b.rod([-.009,.068,.015],[.009,.068,.015],.004,pewter,'darkmetal',10)
    rolled(T,b,[0,.049,-.014],[.036,.022,.002],0x40404a,'darkmetal',.001)
    b.box([0,.049,-.015],[.032,.018,.001],0x12131a,'ceramic')
    for(const s of sides)b.rod([s*.01,.033,-.014],[s*.01,.033,-.016],.003,charcoal,'darkmetal',10)
    post(.076,.093,.003)
    b.ball([0,h-.007,0],[.005,.007,.005],charcoal,'fabric',12)
  }
}

export function equipment(T,b,item){
  switch(item.slug){
    case 'bar-counter':
    case 'servery-unit':return counter(T,b,item)
    case 'lectern':return lectern(T,b,item)
    case 'room-divider':return divider(T,b,item)
    case 'platform':
    case 'platform-narrow':
    case 'staging-deck-6x4':
    case 'staging-deck-6x3':return platform(T,b,item)
    case 'dancefloor-panel':return parquet(T,b,item)
    case 'hisense-television':
    case 'projector-screen':return screen(T,b,item)
    case 'projector':return projector(T,b,item)
    case 'laptop':return laptop(T,b,item)
    case 'mic-stand':
    case 'microphone':
    case 'handheld-microphone':
    case 'lapel-microphone':return microphones(T,b,item)
    default:throw new Error('Unsupported Studio equipment')
  }
}
