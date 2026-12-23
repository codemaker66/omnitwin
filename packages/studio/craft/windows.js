// Glassford Street, seen from the Grand Hall. All dimensions in metres.
// The opening, light offset, sash bars, meeting rail and pierced fanlight follow
// HALL_OPENINGS and HALL_GLAZING in hall-spec.ts. The splayed reveals and
// measured sash planes run through the sectioned wall. Drapery,
// joinery and radiator fronts are modelled from the window-wall photograph.
import {windowCabinet,balconyLeaf} from './windowCabinet.js'
import {windowPilaster} from './windowPilaster.js'
import {windowColumn} from './windowColumns.js'
const windows = [
  {x:-9.035, glassZ:-.899, outerZ:-.976, clothZ:-.369, r:1.35,  offset:-.003, sill:.915, head:3.762, bars:[1.544,2.701,3.275], rail:2.151, bar:.185, ring:[.530,.746]},
  {x:-4.915, glassZ:-.814, outerZ:-.924, clothZ:-.672, r:.715,  offset:-.006, sill:.935, head:3.250, bars:[1.528,2.640],       rail:2.126, bar:.189},
  {x:-.025, glassZ:-.569, outerZ:-.924, clothZ:-.072,  r:1.335, offset:-.009, sill:.915, head:3.815, bars:[1.568,2.716,3.283], rail:2.177, bar:.184, ring:[.486,.709]},
  {x:4.865, glassZ:-.817, outerZ:-.924, clothZ:-.668,  r:.715,  offset:-.004, sill:.935, head:3.250, bars:[1.541,2.640],       rail:2.119, bar:.185},
  {x:8.985, glassZ:-.900, outerZ:-.976, clothZ:-.419,  r:1.35,  offset:-.017, sill:.915, head:3.769, bars:[1.560,2.714,3.285], rail:2.154, bar:.183, ring:[.530,.746]}
];
// Keep glass edge shading registered to the actual sash bars. The moving
// centre sash also uses these positions in its rest frame.
const hangingPlane=({ring,clothZ,glassZ})=>ring?glassZ+.578:clothZ
export const sashSections=windows.map(({x,offset,bar,rail,bars,sill,head,r},i)=>
  ({centre:x+offset,bar,rail,heights:[sill,...bars,head],r,drapePlane:hangingPlane(windows[i])-5.295}))
const {sin,cos,PI,sqrt,abs,min,max} = Math;
const lerp = (a,b,t) => a + (b-a)*t;
const colors = {
  walnut:0x602c1a, mahogany:0x74331d, auburn:0x8c4d2c, burnish:0xab6b40, shade:0x371710,
  recess:0x452015, gold:0xc79242, braid:0xe4b460, wax:0xf6dfb5, chalk:0xffedce,
  warmGrey:0xc3ad8f, under:0x86705a, stile:0xc5ad8f, putty:0xe6d4b3
};
const signs = [-1,1];

export function build(T,b,d) {
  b.wall(0,-1);
  for (const [i,w] of windows.entries()) makeWindow(T,b,w,i);
  b.wall(0,0);
}

// The heading stays on the curved rail. A drawn curtain is released
// from its holdback, so the central edges move across the light while
// the fixed top edge still follows the arch. Each bay is independent.
export function dress(T,b,d,index,openness) {
  if(!Number.isInteger(index)||!windows[index]) throw new RangeError('Unknown Grand Hall window');
  if(!Number.isFinite(openness)) throw new RangeError('Invalid Grand Hall curtain position');
  b.wall(0,-1);
  makeWindow(T,b,windows[index],index,max(0,min(openness,1)));
  b.wall(0,0);
}

// Reuse the exact panel mouldings and brass pulls for each moving leaf.
export function panelLeaf(T,b,side){
  b.wall(0,-1)
  balconyLeaf(T,b,windows[2].x,side)
}

function makeWindow(T,b,w,ordinal,openness=null) {
  const {x:cx,r,sill,head,offset,ring,rail,bars,bar,glassZ,outerZ,clothZ}=w;
  const arch = !!ring, centre = ordinal===2, spring=3.76, back=-5.295;
  const {walnut,mahogany,auburn,burnish,shade,recess,gold,braid,wax,chalk,warmGrey,under,stile,putty}=colors;
  // Local depths of the separate glazing and cloth assemblies are relative
  // to the sash plane and the hanging rail respectively.
  let originZ=0, relief=1;
  // Clear the roll, square foot and head even at maximum billow. Bring the
  // cords and holdbacks with the folds and ease back onto the existing rail.
  const throwZ=openness===null?0:hangingPlane(w)-clothZ;
  const p = (x,y,z) => {
    const t=throwZ?min(1,max(0,(y-head)/.52)):1;
    return [cx+x,y,back+originZ+relief*z+throwZ*(1-t*t*(3-2*t))];
  };
  const box = (x,y,z,width,height,depth,color,mat='wood') =>
    b.box(p(x,y,z),[width,height,depth*relief],color,mat);
  const railBox = (x,y,z,width,height,depth,color) =>
    box(x,y,z,width,height,depth,color,'oak');
  const rod = (x,y,z,toX,toY,toZ,radius,color,mat='brass',n=8,top=radius) =>
    b.rod(p(x,y,z),p(toX,toY,toZ),radius,color,mat,n,top);
  const ball = (x,y,z,rx,ry,rz,color,mat='brass',n=8) =>
    b.ball(p(x,y,z),[rx,ry,rz*relief],color,mat,n);

  // One finish across the complete opening, including arch and side lights.
  const pane=(geometry,color)=>b.add(geometry,color,'glass',null,'windows-view.webp');

  // All grids follow the same winding convention. U cross V points to the room.
  function sheet(nx,ny,at,color,mat='plaster',uv=null,reverse=false,tone=null) {
    const xyz=[], st=[], indices=[], rgb=[];
    for(let j=0;j<=ny;j++) {
      for(let i=0;i<=nx;i++) {
        const u=i/nx,v=j/ny, a=xyz.length/3;
        const point=at(u,v);
        xyz.push(...point);
        if (tone) rgb.push(...tone(u,v,point));
        st.push(...(uv ? uv(u,v,point) : [u,v]));
        if(i && j) {
          const v0=a-nx-2,v1=a-nx-1;
          if(reverse) indices.push(v0,a,v1,v0,a-1,a);
          else indices.push(v0,v1,a,v0,a,a-1);
        }
      }
    }
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
    g.setAttribute('uv',new T.Float32BufferAttribute(st,2));
    if(tone) g.setAttribute('color',new T.Float32BufferAttribute(rgb,3));
    g.setIndex(indices);
    g.computeVertexNormals();
    b.geo(g,color,mat);
  }

  // Swept mouldings. The two returns at the ends of the hall meet the
  // perpendicular wall, so their outer lips taper only at the springing.
  function outerRadius(radius,angle) {
    if(radius<=r || abs(cx)<7) return radius;
    const clearance=10.546-abs(cx)-r;
    const end=max(0,cos(angle)*Math.sign(cx));
    return radius - max(0,.268-clearance)*Math.pow(end,14)*(radius-r)/.268;
  }
  function mould(x,y,profile,n=48,mat='plaster',trim=false) {
    for(let i=1;i<profile.length;i++) {
      const [a,z]=profile[i-1], [c,k,color]=profile[i];
      sheet(1,n,(u,v)=>{
        const angle=v*PI, q=lerp(a,c,u);
        const radius=trim ? outerRadius(q,angle) : q;
        return p(x+radius*cos(angle),y+radius*sin(angle),lerp(z,k,u));
      },color,mat);
    }
  }


  // Return the opening to the glass plane, then out to the external stone
  // arris and back to the sectioned .28 m shell. The front and rear mouths of
  // both cut wall faces use the same 48 intervals as the arched intrados.
  function reveals() {
    const throat=arch?r:.60;
    const crown=arch?spring:3.305;
    const rearHead=arch?spring:head;
    const mouth=[0,r,sill,crown], light=[glassZ,throat,sill,rearHead];
    const outside=[outerZ,throat,sill,rearHead];
    function bottom(base,col,mat) {
      if(!centre){sheet(1,1,base,col,mat);return}
      for(const i of [0,2])sheet(1,1,(u,v)=>base((u+i)/3,v),col,mat)
    }
    function ringBetween(a,b,col,mat,showSill=true) {
      const point=(v,k)=>lerp(a[k],b[k],v);
      const side=(u,v)=>p(point(v,1),lerp(point(v,2),point(v,3),u),point(v,0));
      const base=(u,v)=>p((2*u-1)*point(v,1),point(v,2),point(v,0));
      const top=(u,v)=>p(point(v,1)*(arch?cos(PI*u):1-2*u),
        point(v,3)+(arch?point(v,1)*sin(PI*u):0),point(v,0));
      if(showSill) bottom(base,col,mat);
      sheet(1,1,side,col,mat);
      sheet(1,1,(u,v)=>p(-point(v,1),lerp(point(v,3),point(v,2),u),point(v,0)),col,mat);
      sheet(arch?48:1,1,top,col,mat);
    }
    const wood=arch?0x61301e:0x542216;
    // A continuous planted stop closes the arris between casing and lining.
    for(const s of signs) {
      box(s*(r-.005),(crown+sill)/2,.002,.023,crown-sill,.031,walnut);
      box(s*(r-.012),(crown+sill)/2,.021,.011,crown-sill,.009,auburn);
    }
    ringBetween(mouth,light,wood,'wood',false);
    // windowCabinet supplies the top, its reveals and the recessed registers.
    if(arch) {
      mould(0,spring,[
        [r-.028,glassZ+.041],[r-.028,-.043,0xebdabf],[r-.039,-.025,0xdac7a4],
        [r-.039,.017,0xffeecd],[r-.032,.058*.48,0xe5d5bd]
      ]);
      // The sash and the curtain track sit well behind the visible architrave.
      const track=clothZ-.009;
      mould(0,spring,[
        [r-.028,track-.025],[r-.054,track-.025,0x98775a],
        [r-.054,track+.019,0xd4bc96],[r-.028,track+.019,0xe8d4b0]
      ]);
    }
    // Four-sided return lining. The little sashes have panelled splayed
    // shutters on each cheek. The arch bays have wider plainer cheeks.
    const fall=r-throat, span=Math.hypot(fall,glassZ);
    const faceAngle=Math.atan2(fall,-glassZ);
    for(const s of signs) {
      function leaf(y,h,start,end,projection,thickness,c,mat='wood') {
        const t=(start+end)/(2*span);
        const q=lerp(r,throat,t)-projection*cos(faceAngle);
        b.box(p(s*q,y,t*glassZ+projection*sin(faceAngle)),
          [thickness,h,end-start],c,mat,s*faceAngle);
      }
      const stop=arch?Math.max(.245,-clothZ-.062):span-.138;
      const bottom=sill+.025, top=arch?3.704:3.209;
      for(const [lo,hi] of [[bottom,1.873],[1.954,2.58],[2.618,top]]) {
        if(stop<.139) continue;
        const mid=(lo+hi)/2, h=hi-lo;
        leaf(mid,h,.033,stop,.004,.012,auburn);
        leaf(mid,h-.021,.044,stop-.011,.011,.009,recess);
        leaf(mid,h-.047,.058,stop-.025,.015,.011,0x884127);
        leaf(mid,h-.077,.074,stop-.041,.021,.011,walnut);
        leaf(mid,h-.123,.098,stop-.065,.027,.008,mahogany);
      }
      for(const [y,h,c] of [[1.882,.029,recess],[1.909,.027,mahogany],[1.931,.016,burnish],[2.6,.023,auburn]]) {
        leaf(y,h,.002,span-.065,.015,.032,c,'oak');
      }
      leaf((sill+rearHead)/2,rearHead-sill,span-.073,span-.017,.012,.031,
        arch?putty:walnut,arch?'plaster':'wood');
    }
    if(!arch) {
      box(0,3.247,clothZ,.1+throat*2,.027,.057,walnut,'oak');
      railBox(0,sill+.005,glassZ+.071,1.216,.01,.013,0xb38945);
    }
    const stop=[glassZ-.058,throat,sill,rearHead];
    ringBetween(light,stop,putty,'plaster');
    ringBetween(stop,outside,0xb8a17f,'stone');
    const arris=[outerZ,throat+.017,sill-.017,arch?spring:rearHead+.017];
    const outer=[outerZ+.023,r+.097,sill-.097,arch?spring:crown+.097];
    const stone=[outerZ+.025,r+.117,sill-.117,arch?spring:crown+.117];
    // Projecting haze-grey sill and the reveal's two vertical stone arrises.
    if(centre)for(const s of signs)box(s*(r+.133+.445)/2,sill-.079,outerZ+.054,r+.133-.445,.068,.107,0xd4baa0,'stone');
    else box(0,sill-.079,outerZ+.054,2*r+.266,.068,.107,0xd4baa0,'stone');
    for (const s of signs) {
      box(s*(throat-.026),(sill+rearHead)/2,glassZ-.018,.043,rearHead-sill,.027,putty,'plaster');
    }
    ringBetween(outside,arris,0xd2b98e,'stone');
    ringBetween(arris,outer,0xdac4a3,'stone');
    ringBetween(outer,stone,0xb69776,'stone');
    ringBetween(stone,[-.278,r+.117,sill-.117,arch?spring:crown+.117],0xb79572,'stone');
  }

  // Five separate lights. Keep a change of sky colour between the hand-made
  // panes, including the little side lights glimpsed behind the white columns.
  function glazing() {
    const half=arch?r:.600, transom=arch?spring:head;
    function light(a,b,low){
      pane(new T.BoxGeometry(b-a,transom-low+.004,.008)
        .translate(...p((a+b)/2,(low+transom+.004)/2,.015)),0xb4c5c4)
    }
    if(centre){
      light(-half,offset-.535,sill);light(offset+.535,half,sill)
      light(offset-.535,offset+.535,rail)
    }else light(-half,half,sill)
    // Each opening has one thickness of glass. The finish now computes
    // the individual light edges from the bars without extra tinted sheets.
    if(arch) {
      const sh=new T.Shape(arcPoints(r,48));
      pane(new T.ShapeGeometry(sh,24).translate(...p(0,spring,.0195)),0xb1c8d9);
      mould(0,spring,[[r,.003],[r-.055,.003,0xb69976],[r-.055,.060,under],[r-.028,.066,putty],[r,.066,stile]],48);
      for(const s of signs) {
        for(const h of [rail,bars[0],bars[1],bars[2]]) {
          box(s*(r+.556)/2,h,.026,r-.556,.021,.044,stile,'plaster');
        }
        box(s*1.01,(spring+sill)/2,.025,.025,spring-sill,.045,stile,'plaster');
      }
    }
    for(const s of signs) {
      const x=offset+s*.544;
      box(x,(sill+head)/2,.036,.052,head-sill,.077,stile,'plaster');
      box(x-s*.013,(sill+head)/2,.076,.013,head-sill,.006,putty,'plaster');
      const low=centre?rail:sill
      box(offset+s*bar,(low+head)/2,.030,.022,head-low,.050,0xa48b6d,'plaster');
      box(offset+s*bar-.003,(low+head)/2,.056,.011,head-low,.004,putty,'plaster');
    }
    for(const h of [sill+.025,...bars,rail,head]) {
      if(centre&&h<rail)continue
      const broad=h===head||h===rail||h<sill+.04;
      const width=arch&&(h===head||h<sill+.04)?2*r:arch?1.107:1.15;
      box(width===2*r?0:offset,h,broad?.036:.027,width,broad?.042:.022,broad?.073:.051,0x9a7e60,'plaster');
      box(width===2*r?0:offset,h+.003,broad?.074:.058,width,broad?.024:.012,.006,putty,'plaster');
    }
    if(centre){fanlight();return}
    // Paired sash lifts and the keeper on the meeting rail.
    for(const s of signs) {
      const pos=offset+s*.36;
      box(pos,sill+.031,.077,.084,.025,.013,0xad7937,'brass');
      for(const side of signs) {
        const e=pos+.031*side;
        rod(e,sill+.031,.084,e,sill+.031,.088,.005,braid,'brass',7);
        rod(e,sill+.031,.084,e,sill+.054,.103,.005,gold,'brass',8);
      }
      rod(pos-.031,sill+.054,.103,pos+.031,sill+.054,.103,.006,braid,'brass',10);
    }
    box(offset,rail+.013,.085,.082,.024,.031,0x956030,'brass');
    rod(offset-.012,rail+.026,.097,offset+.042,rail+.04,.101,.006,braid);
    rod(offset-.012,rail+.02,.097,offset-.012,rail+.04,.097,.013,0xb58242,'brass',12,.009);
    ball(offset+.043,rail+.04,.101,.009,.011,.012,0xe3bd7b,'brass',10);
    for(const s of signs) {
      const a=offset+s*.501;
      box(a,rail+.021,.077,.024,.044,.01,0xb59763,'brass');
      rod(a,rail+.012,.078,a,rail+.012,.084,.004,0x725836,'brass',6);
    }
    if(arch) fanlight();
  }

  function arcPoints(radius,steps) {
    return Array.from({length:steps+1},(_,k)=>{
      const a=PI*k/steps;
      return new T.Vector2(radius*cos(a),radius*sin(a));
    });
  }
  function fanlight() {
    function radial(angle,start,end) {
      const t=angle*PI/180, q=(end+start)/2;
      const g=new T.BoxGeometry(end-start,.028,.054);
      g.rotateZ(t).translate(...p(offset+q*cos(t),head+q*sin(t),.033));
      b.geo(g,0xc1a380,'plaster');
    }
    for(const angle of [58,122]) radial(angle,.18,ring[0]);
    for(const angle of [80.5,99.5]) radial(angle,ring[1],1.06/sin(angle*PI/180));
    function rim(y,radius,width=.015) {
      mould(offset,y,[[radius-width,.003],[radius-width,.052,under],[radius-.006,.061,wax],
        [radius+width,.061,stile],[radius+width,.003,warmGrey],[radius-width,.003,0x9a826c]],radius<.3?12:28);
    }
    rim(head,.18,.017);
    rim(head+1.06,.19);
    const [inside,outside]=ring, mid=(inside+outside)/2;
    const band=new T.Shape([...arcPoints(outside,36),...arcPoints(inside,36).reverse()]);
    for(let a=5;a<180;a+=10) {
      const t=a*PI/180;
      const circle=Array.from({length:16},(_,i)=>new T.Vector2(
        cos(t)*mid+.038*cos(i*PI/8),sin(t)*mid+.038*sin(i*PI/8)));
      band.holes.push(new T.Path(circle));
    }
    const casting=new T.ShapeGeometry(band,9).translate(...p(offset,head,.053));
    b.geo(casting,0xbca587,'plaster');
    b.geo(casting.clone().translate(0,0,-.049),0x947d61,'plaster');
    for(let a=5;a<180;a+=10) {
      const t=a*PI/180;
      sheet(16,1,(u,v)=>p(offset+cos(t)*mid+.038*cos(2*PI*u),
        head+sin(t)*mid+.038*sin(2*PI*u),.053-.049*v),0x876e53,'plaster');
      sheet(16,1,(u,v)=>p(offset+cos(t)*mid+(.038+.004*v)*cos(2*PI*u),
        head+sin(t)*mid+(.038+.004*v)*sin(2*PI*u),.053+.003*v),0xe8d1a8,'plaster',null,true);
    }
    rim(head,inside);
    rim(head,outside);
  }

  function archway() {
    mould(0,spring,[
      [r-.032,.058],[r-.032,.199,0xbca583],[r-.023,.236,wax],
      [r-.004,.246,chalk],[r+.013,.246,putty],[r+.021,.236,warmGrey],
      [r+.028,.239,0xccb086],[r+.035,.248,chalk],[r+.077,.248,0xf8e3c1],
      [r+.088,.256,wax],[r+.098,.267,chalk],[r+.106,.267,0xd8bd94],
      [r+.116,.247,under],[r+.128,.247,0xb2956d],[r+.138,.269,chalk],
      [r+.151,.274,putty],[r+.158,.257,under],[r+.221,.257,0xb69467],
      [r+.227,.276,wax],[r+.239,.276,chalk],[r+.254,.263,putty],
      [r+.268,.263,wax],[r+.268,.003,0xbc996d]
    ],48,'plaster',true);

    // Small cast leaves in the recessed archivolt, catching light on a convex
    // lobe with a deep dart between lobes. Their scale follows the photographed
    // course, including the tapered ends where it returns into the side walls.
    const count=58;
    for(let i=0;i<count;i++) {
      const angle=PI*(i+.5)/count, half=PI*.44/count;
      sheet(3,3,(u,v)=>{
        const theta=angle+half*(v*2-1)*(.57+.4*sin(PI*u)+.1*u);
        const q=outerRadius(r+.161+.058*u,theta);
        return p(cos(theta)*q,spring+sin(theta)*q,.258+.024*sin(PI*u)*sin(PI*v));
      },0xfce6bf);
      sheet(1,2,(u,v)=>{
        const theta=angle-PI*.5/count+(v*2-1)*(.001+.006*u);
        const q=outerRadius(r+.165+.051*u,theta);
        return p(q*cos(theta),spring+q*sin(theta),.262+.009*sin(PI*v));
      },0xefca95);
    }

    for(const s of signs)windowPilaster(T,b,w,ordinal,s)
  }

  function casework() {
    // Splayed side returns, with mahogany bolection mouldings on the face.
    for(const s of signs) {
      const inner=s*.676;
      sheet(1,1,(u,v)=>p(lerp(inner,s*(r+.01),u),lerp(sill,3.32,v),lerp(.003,.202,u)),
        mahogany,'wood',null,s<0);
      box(s*.68,2.116,.122,.09,2.4,.123,walnut);
      box(s*.65,2.116,.168,.019,2.40,.027,auburn);
      for(const [y,width,height,depth,color] of [
        [1.92,.121,.063,.232,shade],
        [1.964,.126,.025,.244,mahogany],
        [1.984,.118,.017,.248,burnish],
        [2.588,.095,.019,.214,walnut],
        [2.612,.094,.021,.219,auburn]
      ]) railBox(s*.676,y,depth-.047,width,height,.094,color);
    }
    const top=3.305, profile=[
      [-.021,.015,.177,recess],[.001,.029,.211,mahogany],[.024,.017,.217,burnish],
      [.046,.03,.193,walnut],[.088,.058,.208,mahogany],[.117,.013,.218,shade],
      [.138,.031,.229,auburn],[.164,.022,.24,walnut],[.182,.017,.231,burnish]
    ];
    for(const [u,width,depth,color] of profile) {
      const height=top+u+width/2;
      for(const s of signs) {
        box(s*(r+u),height/2,depth/2,width,height,depth,color);
      }
      railBox(0,top+u,depth/2,2*(r+u)-width,width,depth,color);
    }
    // Separate lintel face and the shadow immediately below it.
    railBox(0,3.268,.107,1.424,.082,.124,shade);
    railBox(0,3.291,.19,1.433,.033,.036,mahogany);
    railBox(0,3.497,.116,1.872,.031,.226,walnut);
    railBox(0,3.518,.128,1.883,.018,.244,auburn);
    railBox(0,3.533,.114,1.85,.014,.211,burnish);
  }

  // Parallel edge cords follow each mesh row, including the closely spaced
  // points at the pinch and hem. A continuous tube avoids internal end caps.
  function cord(points,radius,color,mat,n) {
    const knots=points.map(q=>new T.Vector3(...q));
    const tangent=(j)=>new T.Vector3().subVectors(knots[min(j+1,knots.length-1)],
      knots[max(j-1,0)]).normalize();
    const frames=knots.map((q,j)=>{
      const t=tangent(j), u=new T.Vector3(-t.y,t.x,0).normalize();
      return [q,u,new T.Vector3().crossVectors(t,u)];
    });
    sheet(n,frames.length-1,(u,v)=>{
      const [q,x,y]=frames[Math.round(v*(frames.length-1))];
      return q.clone().addScaledVector(x,radius*cos(u*2*PI))
        .addScaledVector(y,radius*sin(u*2*PI)).toArray();
    },color,mat);
  }
  function drape(s) {
    // The warp follows the hanging folds. A single continuous panel runs from
    // the track inside the head, through the tie, to the kicked-out hem. Extra
    // rows are concentrated at the gathered heading and at the turned edge.
    const seed=ordinal*1.913+s*1.072;
    const rows=[0,.004,.011,.017,.024,.032,.041,.048,.056,.068,.082,.104,.141,.188,.237,
      .296,.358,.427,.498,.575,.64,.702,.76,.817,.864,.91,.945,.978,1,
      1.035,1.103,1.21,1.32,1.47,1.59,1.722,1.838,1.92,1.968,1.99,2];
    const folds=arch?11:6;
    const segments=folds*12;
    const knotY=(arch?1.37:1.315)+.028*sin(seed);
    const neckWidth=(arch?.284:.162)+.014*cos(seed);
    const gather=arch?r-.024:.595;
    const knot=gather-neckWidth-(arch?.039:.022);
    const innerGap=arch?.006:.005;
    const short=arch?0:.056;
    const edge=s>0?.004:-.004;
    const fold=(u,v,below)=>2*PI*(folds*u+.148*sin(13*u+seed-1.8*v)+.09*sin(19*u+v*3.4)
      +.23*sin(v*PI+seed*.7)*sin(PI*u)+.134*sin(seed+u*31)*below);
    function surface(u,t,open=openness) {
      const v=min(1,t), below=max(0,t-1);
      const phase=fold(u,v,below);
      const pinned=innerGap+(arch?r-.013:.599)*(.85*u+.15*sin(u*PI/2));
      const crown=arch?spring+sqrt(max(0,(r-.002)**2-pinned**2)):3.249;
      const waist=knot+neckWidth*u;
      const tie=knotY+(arch?.114:.09)*u;
      const hem=sill+.003+.006*(1+sin(phase))+.008*(1+sin(17*u+seed));
      const fall=v*((arch?.59:.61)+(arch?.41:.39)*v);
      const wiggle=.015*sin(seed+4.7*v+u*15.2)*sin(PI*v);
      let x=lerp(pinned,waist,fall)+wiggle+edge;
      let y=lerp(crown,tie,v)-.022*sin(PI*v)*cos(phase*.55);
      if(below>0) {
        const gatherEnd=waist+(u-.5)*(arch?.103:.081)+.016*cos(seed);
        x=lerp(waist,gatherEnd,below**1.4)+edge+.009*sin(PI*below)*sin(phase);
        y=lerp(tie,hem,below);
      }
      const roll=.89*cos(phase)-.102*cos(phase*2-.19)+.165*sin(phase*.48+.35*v)
        +.051*sin(3*phase+2.1*v);
      const fullness=arch?.039:.026;
      const tension=.92-.47*v**5+.62*below;
      // Each hand-sewn heading has a compressed triple pinch. It spreads
      // into a broader rounded fold across the first quarter of the drop.
      const pin=sin(PI*min(1,11*v));
      const heading=.011*pin*cos(phase*2-.7)+.007*pin*sin(phase*3-1.5)
        -.008*pin*cos(PI*115*v)+.004*sin(38*PI*v)*pin;
      x+=.004*pin*sin(phase*2)-.004*sin(phase)*sin(PI*v);
      y+=pin*(.005*cos(phase)+.003*sin(phase*2+.5));
      const tuck=.008*sin(PI*min(1,1.25*below))*(sin(phase*.6)+sin(4.2*PI*below+.51*phase));
      const belly=.018*sin(PI*v)+.021*sin(PI*u)*v**6;
      const z=.191-short+fullness*tension*roll+belly+heading+tuck+.013*below;
      const tiedDepth=arch ? z : min(z,.146+v*.56);
      if(open===1) return [x*s,y,tiedDepth];

      // In the released state the lower return spreads to fill the bay.
      // At the meeting edge the right leaf runs in front of the left
      // one, leaving a narrow overlap without coincident triangles.
      const settle=min(1,t/.104), blend=settle*settle*(3-2*settle);
      const half=arch?r-.024:.596;
      const vertical=lerp(-.019,half,u);
      const xFree=lerp(pinned-.016*(1-u),vertical,blend)
        +.009*sin(13*u+3.6*t+seed)*sin(PI*u)*blend;
      const easeT=min(1,t/.78);
      const twist=sin(PI*easeT)*.0055*sin(phase);
      const hang=crown-(crown-hem)*(v*(crown-tie)/(crown-hem)+below*(tie-hem)/(crown-hem));
      const yFree=hang+pin*.006*cos(phase)+twist;
      const fallZ=arch?.039:.0245;
      const seam=min(1,u*(arch?11:7));
      const lip=.191-short+.016*s+.004*cos(v*PI*2)+.005*below;
      const draped=.191-short+fallZ*roll*(.97+.063*v)+heading+tuck
        +.008*sin(v*PI)+.022*below*below;
      const zFree=lerp(lip,draped,seam*seam*(3-2*seam));
      return [lerp(xFree,x,open)*s,lerp(yFree,y,open),lerp(zFree,tiedDepth,open)];
    }
    const atRow=v=>rows[Math.round(v*(rows.length-1))];
    sheet(segments,rows.length-1,
      (u,v)=>p(...surface(u,atRow(v))),s>0?0xfff7eb:0xf8f1ea,'damask',
      // Material coordinates are fixed in the cloth, including the
      // visible weave on the tied original. Only the vertices move.
      (u,v)=>[u*(arch?3.49:1.69)+.2*seed,surface(u,atRow(v),1)[1]/.41+.16*u+.11*seed
        +.021*sin(11*u+3*v)],s>0,
      (u,v)=>{
        const t=atRow(v), phi=fold(u,min(1,t),max(0,t-1));
        const focus=.83+.274*cos(phi)-.049*cos(phi*2+.2)+.028*sin(phi*.60);
        const shade=min(1,.67+4.2*t)*min(1,.78+abs(t-1)*1.65)*min(1,.65+6*(1-u));
        return [focus*shade,focus*shade*(.97+.035*cos(phi)),focus*shade*(.94+.061*cos(phi))];
      });

    // A bound leading edge follows the cloth exact fold for fold.
    const piping=rows.map(t=>{
      const [x,y,z]=surface(0,t);
      return p(x,y,z+.005);
    });
    cord(piping,arch?.0078:.006,0xa9763c,'fabric',7);
    cord(piping.map(([x,y,z],j)=>[x+.004*s,y,z+.005+.0009*sin(1.32*j)]),
      arch?.0031:.0023,0xf6d6a2,'fabric',5);
    // The braid is tacked to the leading edge, with a narrow piping return.
    const edgeTrim=rows.map(t=>{
      const [x,y,z]=surface(.014,t);
      return p(x,y,z+.0035);
    });
    cord(edgeTrim,.0028,0xffe4bb,'fabric',5);

    // Double twisted tie-backs follow an arc round the bundle. A turned
    // gilt head and a silk tassel drop from the knot just inside the light.
    const reach=arch?r-.019:.609;
    const tied=(u,line)=>{
      const [x,y]=surface(u,1,1);
      const hookWidth=arch?.097:.075;
      // With no gathered cloth to wrap, the cord is looped back
      // onto the brass hook and hangs lower under the tassel's weight.
      const xFree=s*(reach-.031-hookWidth*(1-u)+.019*sin(PI*u));
      const yFree=knotY+(arch?.114:.09)-.208*(1-u)-.043*sin(PI*u);
      return [lerp(xFree,x,openness),
        lerp(yFree,y+.008*sin(PI*u),openness)+.009*line,
        lerp(.254-short+.012*sin(PI*u),.217-short+.026*sin(PI*u),openness)+.002*line];
    };
    for(const j of [-1,1]) {
      const path=Array.from({length:11},(_,k)=>p(...tied(k/10,j)));
      cord(path,.008,j===1?braid:0xb17a3a,'brass',6);
    }
    // Two finer strands of passing gold thread wind around the silk rope.
    for(const d of [0,PI]) {
      const twist=Array.from({length:50},(_,i)=>{
        const [x,y,z]=tied(i/49,0);
        return p(x,y+.011*sin(PI*i*.46+d),z+.008+.004*cos(PI*i*.46+d));
      });
      cord(twist,.0026,0xffda8a,'brass',4);
    }
    const [x0,y0,z0]=tied(0,1), tx=x0-.024*s, z=.235-short+.041*(1-openness);
    // A return loop runs around the outer edge to its fixed brass holdback.
    const [xf,yf,zf]=tied(1,0);
    const catchZ=.112-short;
    cord([p(xf,yf,zf),p(xf+.01*s,yf+.008,zf-.006),
      p(s*reach,yf+.048,catchZ+.045),p(s*reach,yf+.088,catchZ)],.008,braid,'brass',6);
    rod(s*reach,yf+.088,catchZ,s*(reach+.029),yf+.088,catchZ,.014,gold,'brass',8,.024);
    ball(s*reach,yf+.088,catchZ,.018,.022,.018,braid,'brass',8);
    const ty=y0-(arch?.157:.115)+.074*(1-openness);
    b.path([p(x0,y0,z0),p(tx-.009*s,y0-.046,z-.013),p(tx,ty+.052,z)],.009,braid,'brass',6);
    ball(x0,y0,z0,.023,.023,.024,0xdaab59,'brass',6);
    const f=arch?1:.83;
    const lathe=[
      [.045,-.19],[.051,-.177],[.044,-.155],[.032,-.089],[.03,-.052],
      [.038,-.04],[.038,-.026],[.026,-.019],[.026,-.011],[.032,0],
      [.03,.016],[.019,.025],[.026,.039],[.017,.056],[.008,.059]
    ].map(([a,h])=>new T.Vector2(f*a,f*h));
    b.geo(new T.LatheGeometry(lathe,22).translate(...p(tx,ty,z)),0xc59246,'brass');
    for(const h of [-.027,.021,.044]) {
      rod(tx,ty+h*f,z,tx,ty+(h+.007)*f,z,(h<0?.04:.027)*f,0xf8da8f,'brass',9);
    }
    for(let i=0;i<25;i++) {
      const a=i*2*PI/25;
      const thread=[[.032,.044],[.036,.093],[.043,.144],[.051,.183],[.054,.194+.004*sin(13*a+seed)]];
      const strand=thread.map(([r,h],j)=>p(
        tx+sin(a+.007*j)*r*f+.0012*cos(a*2+j*.5),ty-h*f,
        z+cos(a+.007*j)*r*f));
      cord(strand,(.0036+.00055*sin(11*a+seed))*f,[0xe4bb71,0xffda93,0xb98237,0xf2c478][i%4],'fabric',5);
    }
    for(const band of [-.043,-.028,.018,.041]) {
      const radius=(band<0?.037:.026)*f;
      const circ=new T.TorusGeometry(radius,.0028*f,5,18);
      b.geo(circ.rotateX(PI/2).translate(...p(tx,ty+band*f,z)),0xebc580,'brass');
    }
  }

  if(openness!==null) {
    originZ=clothZ-(arch?.191:.135);
    for(const s of signs) drape(s);
    return;
  }
  originZ=glassZ-.022;
  glazing();
  originZ=0;
  reveals();
  if(arch) for(const s of signs) windowColumn(T,b,w,ordinal,s);
  windowCabinet(T,b,w,ordinal);
  // The older archivolt and short sash casings use scaled depths.
  relief=.48;
  if(arch) archway();
  else casework();
}


