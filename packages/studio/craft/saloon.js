// 2 mm survey charts, masked surface projections and original inscriptions,
// packed with a 6-texel gutter. Dimensions in texels, origin at upper left.
const sheetWidth=3072,sheetHeight=2215;
const swatches={
  "lid":[6,6,701,766],
  "turn":[719,6,91,719],
  "facia":[822,6,144,556],
  "pierwood":[978,6,151,531],
  "south-07":[1141,6,196,509],
  "opal1":[1349,6,356,484],
  "opal2":[1717,6,356,484],
  "opal3":[2085,6,356,484],
  "marble":[2453,6,173,480],
  "south-14":[2638,6,196,478],
  "south-02":[2846,6,196,470],
  "west-05":[6,784,247,470],
  "west-10":[265,784,247,465],
  "south-06":[524,784,196,464],
  "pier":[732,784,107,461],
  "west-12":[851,784,247,460],
  "south-10":[1110,784,196,458],
  "south-18":[1318,784,196,457],
  "west-02":[1526,784,247,454],
  "west-03":[1785,784,247,450],
  "west-13":[2044,784,247,450],
  "south-04":[2303,784,196,440],
  "west-08":[2511,784,247,431],
  "south-12":[2770,784,196,428],
  "south-08":[6,1266,196,427],
  "south-16":[214,1266,196,412],
  "fan1":[422,1266,356,391],
  "fan2":[790,1266,356,391],
  "fan3":[1158,1266,356,391],
  "west-07":[1526,1266,247,386],
  "east-05":[1785,1266,196,370],
  "east-03":[1993,1266,196,361],
  "east-01":[2201,1266,196,342],
  "door":[2409,1266,138,295],
  "town":[2559,1266,207,276],
  "royalB":[2778,1266,210,267],
  "figure-3":[6,1705,237,262],
  "royalA":[255,1705,198,261],
  "hall":[465,1705,188,254],
  "embroidered":[665,1705,216,249],
  "grille":[893,1705,170,239],
  "plaster":[1075,1705,560,237],
  "arms-2":[1647,1705,151,219],
  "arms-3":[1810,1705,151,219],
  "frieze":[1973,1705,603,166],
  "arms-1":[2588,1705,106,153],
  "oyster":[2706,1705,191,148],
  "figure-2":[2909,1705,130,145],
  "figure-1":[6,1979,125,138],
  "burr":[143,1979,28,131],
  "surface":[183,1979,417,105],
  "dado":[612,1979,420,95],
  "fireplace2":[1044,1979,132,84],
  "fireplace4":[1188,1979,132,84],
  "fireplace6":[1332,1979,132,84],
  "fireplace8":[1476,1979,132,84],
  "fireplace12":[1620,1979,132,84],
  "fireplace14":[1764,1979,132,84],
  "fireplace16":[1908,1979,132,84],
  "fireplace18":[2052,1979,132,84],
  "rear2":[2196,1979,132,81],
  "rear3":[2340,1979,132,81],
  "rear7":[2484,1979,132,81],
  "rear8":[2628,1979,132,81],
  "rear12":[2772,1979,132,81],
  "rear13":[2916,1979,132,81],
  "inlay":[6,2129,112,80],
  "front5":[130,2129,132,79],
  "front1":[274,2129,132,79],
  "socket":[418,2129,85,69],
  "case":[515,2129,205,63],
  "lintel":[732,2129,480,60],
  "drawer":[1224,2129,57,37]
};
// Saloon, July 2026 survey. Wall-local x is the horizontal E57 coordinate
// viewed from inside (negated on the front and glazing walls). d points in.
// The surveyed wall path is the face of the principal upright stiles.
export function build(T,b,d) {
  const {path,floor}=d, PI=Math.PI, {sin,cos}=Math;
  const [claret,chine,shade,body,walnut,honey,amber]=[0x281618,0x3e201d,0x4d281e,0x62301f,0x743b22,0x874b2e,0xa56740];
  const cream=0xe9d8bc, putty=0xcaba9f, chalk=0xffefd7, wall=0xd5c4a9;
  const brass=0xd0a25a, gold=0xe3bc71, bronze=0x895d34, lead=0x342824, ebony=0x231919;
  const wood='wood', oak='oak', metal='brass', stucco='plaster', stone='stone', dark='darkmetal';
  const sides=[-1,1];
  let start,end,X,Z,u,v,yaw;
  const P=(x,y,z)=>[X+u*x-v*z,floor+y,Z+v*x+u*z];
  const box=(x,y,z,w,h,l,c,m=wood)=>b.box(P(x,y,z),[w,h,l],c,m,yaw);
  const slab=(a,q,j,k,d0,d1,c,m=wood)=>box(.5*(a+q),.5*(j+k),.5*(d0+d1),q-a,k-j,d1-d0,c,m);
  const bar=(x0,x1,y,z,r,c,m=oak,n=8)=>b.rod(P(x0,y,z),P(x1,y,z),r,c,m,n);
  const rod=(a,q,r,c,m=wood,n=8,r1=r)=>b.rod(P(...a),P(...q),r,c,m,n,r1);
  const ball=(x,y,z,w,h,l,c,m=wood,n=8)=>b.ball(P(x,y,z),u?[w,h,l]:[l,h,w],c,m,n);
  // Every object on a side shares one atlas. Its gutter is replicated so
  // the letters and polished edges stay clean at oblique cuts.
  const litGlass='glass';
  function patch(tag,points,c=0xffffff,m=wood,uv=[[0,0],[1,0],[1,1],[0,1]],shading){
    const [l,t,w,h]=swatches[tag],key='map-'+m+c;
    let batch=batches.get(key);
    if(!batch){batch={p:[],t:[],c,m,tone:[]};batches.set(key,batch)}
    const add=i=>{
      const [u,v]=uv[i];
      batch.p.push(...P(...points[i]));
      batch.t.push((l+.5+u*(w-1))/sheetWidth,1-(t+.5+(1-v)*(h-1))/sheetHeight);
      const tone=shading?.[i]??1;
      batch.tone.push(tone,tone,tone);
    };
    add(0);add(1);add(2);
    if(points.length>3){add(0);add(2);add(3)}
  }
  const chart=(tag,a,q,j,k,z,c=0xffffff,m=wood,uv)=>patch(tag,[[a,j,z],[q,j,z],[q,k,z],[a,k,z]],c,m,uv);
  const inset=(a=0,q=1,j=0,k=1)=>[[a,j],[q,j],[q,k],[a,k]];
  const image=(x,y,z,w,h,tag,c=0xffffff)=>chart(tag,x-w/2,x+w/2,y-h/2,y+h/2,z,c,tag==='embroidered'?'fabric':oak);
  function field(pts,c,m){
    const [[a,j],[q],[,k]]=pts;
    if(m!==wood||Math.min(q-a,k-j)<.042)return face(...pts,c,m);
    const i=Math.sin((q+a)*6.9+.42*j);
    const key=q-a>(k-j)*1.5?'dado':j>.99?(i>0?'door':'facia'):'pierwood';
    const tall=k-j>1.3;
    const colour=c===shade?0xbd9f92:c===body?0xebcdc2:0xffede4;
    patch(key,pts,colour,key==='dado'?oak:wood,inset(i<.3?.96:.07,i<.3?.1:.93,tall?.04:.1,tall?.95:.84),[.8,.85,.89,.79]);
  }
  // Fixed contact shading around the plaster edges. Lamp hoods light it at runtime.
  function upperSurface(a,q,base){
    const n=Math.max(2,Math.ceil((q-a)/.31)),levels=[base,base+.08,base+.16,base+.28,base+.46,base+.57,base+.85,4.48,4.82,5.05,5.23,5.33,5.404,5.49];
    const light=(x,y)=>{
      const distance=Math.min(x-a,q-x);
      const fade=.77+.23*(1-Math.exp(-Math.max(0,distance)*5.1));
      const top=1-.17*Math.exp(-Math.abs(5.45-y)*6);
      return (.72+.28*fade)*top;
    };
    for(let i=0;i<n;i++)for(let j=1;j<levels.length;j++){
      const l=a+(q-a)*i/n,r=a+(q-a)*(i+1)/n;
      const p=[[l,levels[j-1],-.016],[r,levels[j-1],-.016],[r,levels[j],-.016],[l,levels[j],-.016]];
      const wide=q-a>2.5;
      const texX=wide?.024:.23;
      const span=wide?.437:.117;
      const uv=p.map(([x,y])=>[texX+span*(x-a)/(q-a),.115+.76*(y-base)/(5.49-base)]);
      patch('plaster',p,0xfff5e7,stucco,uv,p.map(([x,y])=>light(x,y)));
    }
  }
  function outlet(x,z=.131){
    box(x,.107,z,.164,.092,.014,bronze,metal);
    chart('socket',x-.076,x+.076,.066,.148,z+.008,0xffefde,metal);
    for(const s of sides)ball(x+.069*s,.109,z+.009,.0031,.0031,.002,brass,metal,5);
  }

  // Group the swept and mitred profiles now, before the static scene batches.
  const batches=new Map();
  function face(a,g,h,i,c,m=wood) {
    const key=m+'-'+c;
    let batch=batches.get(key);
    if(!batch){batch={p:[],t:[],c,m};batches.set(key,batch)}
    const add=t=>{batch.p.push(...P(...t));batch.t.push(t[0]+t[2]*.53,t[1]+t[2]*.87)};
    add(a);add(g);add(h);
    if(i){add(a);add(h);add(i)}
  }
  function flush(){
    for(const {p,t,c,m,tone} of batches.values()){
      const g=new T.BufferGeometry();
      g.setAttribute('position',new T.Float32BufferAttribute(p,3));
      g.setAttribute('uv',new T.Float32BufferAttribute(t,2));
      g.computeVertexNormals();
      if(tone){
        g.setAttribute('color',new T.Float32BufferAttribute(tone,3));
        b.add(g,c,m,null,'sal8-inlays.webp');
      }else b.geo(g,c,m);
    }
    batches.clear();
  }

  function cornice(a,q,steps,m=oak){
    // The colours on the lower arrises describe the persistent shadow.
    for(let k=1;k<steps.length;k++){
      const [y,z]=steps[k-1], [Y,D,c]=steps[k];
      face([a,y,z],[q,y,z],[q,Y,D],[a,Y,D],c,m);
    }
    for(const x of [a,q]){
      const first=[x,...steps[0].slice(0,2)];
      for(let k=2;k<steps.length;k++){
        const A=[x,...steps[k-1].slice(0,2)],B=[x,...steps[k].slice(0,2)];
        face(first,x===a?B:A,x===a?A:B,null,steps[k][2],m);
      }
    }
  }
  function frame(a,q,j,k,z,steps,fill=0,m=wood,open=false){
    let prior;
    for (const [s,dz,c] of steps) {
      const h=z+dz,y=open?j:j+s;
      const pts=[[a+s,y,h],[q-s,y,h],[q-s,k-s,h],[a+s,k-s,h]];
      if(prior)for(let t=open?1:0;t<4;t++){
        const f=(t+1)%4;
        face(prior[t],prior[f],pts[f],pts[t],c,m===wood&&t%2===0?oak:m);
      }
      prior=pts;
    }
    if(fill)field(prior,fill,m);
  }
  const raised=[[0,0],[.004,.012,shade],[.011,.014,honey],[.016,.006,body],[.023,-.002,claret],[.031,.001,chine],[.054,.016,walnut],[.059,.02,honey]];
  const fine=[[0,0],[.002,.009,shade],[.008,.012,amber],[.014,.008,walnut],[.020,.002,claret]];
  function tablet(a,q,j,k,z,color=body,small=false){
    const cuts=small||q-a<.145||k-j<.15?fine:raised;
    frame(a,q,j,k,z,cuts,color);
  }
  function pedestal(a,q,patterns){
    slab(a,q,0,1.194,-.061,.067,body);
    cornice(a,q,[[0,.065],[0,.129,claret],[.049,.129,chine],[.059,.118,walnut],[.067,.115,claret],[.155,.113,body],[.16,.122,walnut],[.172,.122,shade],[.184,.107,honey],[.195,.09,walnut],[.195,.065,claret]]);
    cornice(a,q,[[1.044,.066],[1.05,.085,chine],[1.073,.09,body],[1.078,.097,walnut],[1.084,.101,amber],[1.102,.099,shade],[1.106,.114,claret],[1.119,.116,honey],[1.13,.110,body],[1.165,.107,walnut],[1.17,.129,claret],[1.187,.132,shade],[1.198,.129,honey],[1.205,.124,amber],[1.21,.106,body],[1.222,.099,walnut],[1.234,.03,honey],[1.235,-.01,walnut]]);
    for(const [l,r] of (patterns||[[a,q]])){
      if (r-l<.15)continue;
      tablet(l+.035,r-.035,.278,1.004,.071,shade);
      if(r-l>.42)tablet(l+.115,r-.115,.36,.923,.093,body);
    }
  }
  function rail(a,q) {
    cornice(a,q,[[1.438,0],[1.45,.018,claret],[1.467,.021,body],[1.473,.035,shade],[1.492,.043,walnut],[1.501,.049,amber],[1.511,.045,body],[1.518,.029,walnut],[1.523,0,honey]]);
  }
  function crown(a,q,shift=0) {
    const pr=[[2.794,0],[2.803,.03,claret],[2.817,.04,body],[2.824,.044,amber],[2.829,.038,shade],[2.841,.033,body],[2.89,.036,walnut],[2.931,.043,body],[2.95,.063,honey],[2.96,.069,shade],[2.976,.069,chine],[2.983,.077,walnut],[2.991,.08,amber],[3,.088,claret],[3.014,.101,shade],[3.024,.11,body],[3.054,.11,walnut],[3.066,.105,honey],[3.08,.09,body],[3.086,.06,honey],[3.087,-.024,walnut]];
    cornice(a,q,pr.map(([h,z,c])=>[h+shift,z,c]));
  }
  function plaster(a,q,base=3.057){
    const deep=base===3.101;
    slab(a-(a===start?.022:0),q+(q===end?.022:0),base,5.515,deep?-.62:-.16,-.022,wall,stucco);
    upperSurface(a,q,base);
  }
  function ceilingTrim(a,q) {
    cornice(a,q,[[5.408,-.018],[5.415,.004,putty],[5.424,.009,cream],[5.431,.019,chalk],[5.44,.013,putty],[5.475,.019,cream],[5.478,.037,putty],[5.486,.038,chalk],[5.495,.052,cream],[5.503,.064,chalk],[5.515,.067,cream],[5.515,-.016,cream]],stucco);
    const n=Math.floor((q-a)/.084);
    for(let i=0;i<n;i++){
      const x=a+(q-a)*(i+.5)/n;
      face([x-.028,5.473,.02],[x,5.439,.021],[x+.028,5.473,.02],[x,5.477,.034],putty,stucco);
      face([x-.017,5.471,.021],[x,5.444,.03],[x+.017,5.471,.021],[x,5.476,.037],chalk,stucco);
    }
  }
  function door(x,w,h,kind) {
    const a=x-w/2,q=x+w/2;
    slab(a,q,0,h,-.15,-.038,ebony);
    slab(a+.009,q-.009,.011,h-.009,-.036,-.025,walnut);
    frame(a-.159,q+.159,0,h+.159,0,[[0,-.008],[.002,.035,chine],[.009,.04,honey],[.018,.054,body],[.034,.088,walnut],[.043,.089,honey],[.057,.068,shade],[.068,.086,body],[.079,.099,walnut],[.092,.095,honey],[.106,.057,body],[.124,.044,shade],[.133,.039,amber],[.135,.003,claret],[.151,0,walnut],[.159,-.047,chine]],0,wood,true);
    const stair=kind==='stair';
    const spans=stair?[[.045,.24],[.34,.48],[.545,w-.05]]:[[.06,w*.267],[w*.326,w*.675],[w*.735,w-.06]];
    for(const [l,r] of spans){
      for(const [j,k] of [[.12,1.119],[1.518,h-.108]]){
        tablet(a+l,a+r,j,k,-.022,body);
        if(r-l>.24)tablet(a+l+.068,a+r-.068,j+.071,k-.071,.0,walnut,true);
      }
    }
    box(x,1.145,-.008,w-.117,.029,.044,chine,oak);
    box(x,1.475,-.005,w-.117,.028,.046,shade,oak);
    box(x,1.495,.016,w-.111,.009,.013,honey,oak);
    chart('lintel',a-.09,q+.09,h+.222,2.76,.024,0xded0bf,oak);
    if(stair)slab(a+.289,a+.314,0,h,-.024,.006,chine);
    for(const [j,k] of [[.033,.093],[1.176,1.475],[h-.091,h-.025]])slab(a+.035,q-.036,j,k,-.024,-.019,body,oak);
    for(const s of sides){
      const e=s<0?a-.08:q+.08;
      box(e,.114,.053,.158,.227,.119,body);
      box(e,.229,.057,.161,.023,.124,honey,oak);
    }
    const hand=kind==='lobby'||kind==='stair'||kind==='cupboard'?-1:1,knob=stair?a+.397:x+hand*(w*.5-.127);
    box(knob,1.266,-.009,.056,.151,.026,bronze,metal);
    rod([knob,1.302,0],[knob,1.302,.013],.045,brass,metal,14);
    rod([knob,1.302,.013],[knob,1.302,.057],.017,bronze,metal,10);
    ball(knob,1.302,.072,.034,.034,.032,gold,metal,10);
    ball(knob,1.226,.007,.007,.013,.006,ebony,dark,6);
    for (const y of [.202,1.31,2.21])rod([x-hand*w*.5,y-.046,.003],[x-hand*w*.5,y+.046,.003],.009,brass,metal,6);
    // Bolection panel over the lintel.
    tablet(a-.11,q+.11,h+.185,2.785,.006,body,true);
  }
  function plainRun(a,q){
    if(q-a<.001)return;
    pedestal(a,q);
    if(q-a>.15)tablet(a+.037,q-.037,1.576,2.745,.008,body);
    rail(a,q);
  }
  function timbers(a,q){
    slab(a,q,0,3.06,-.155,0,body);
  }
  function simple(doors){
    let l=start;
    for(const [x,w,h,type] of doors){
      const a=x-w*.5,q=x+w*.5;
      timbers(l,a);plainRun(l,a-.143);
      slab(a,q,h,3.06,-.155,0,body);
      door(x,w,h,type);
      l=q;
    }
    timbers(l,end);plainRun(l+.143,end);
    crown(start,end);
  }

  const circlePoint=(x,y,r,z,t)=>[x+cos(t)*r,y+sin(t)*r,z];
  // A sweep can continue straight down both sides of its arch. Every
  // successive section has an independent springing height and setback.
  function vault(x,sections,mat,foot=0,N=32) {
    for(let j=1;j<sections.length;j++){
      const [r,y,z]=sections[j-1], [R,Y,D,c]=sections[j];
      for(let k=0;k<N;k++){
        let a=k*PI/N,b=(k+1)*PI/N;
        face(circlePoint(x,y,r,z,a),circlePoint(x,y,r,z,b),circlePoint(x,Y,R,D,b),circlePoint(x,Y,R,D,a),c,mat);
      }
      if(foot)for(const s of sides){
        const pts=[[x+s*r,foot,z],[x+s*r,y,z],[x+s*R,Y,D],[x+s*R,foot,D]];
        if(s<0)pts.reverse();
        face(...pts,c,mat);
      }
    }
  }
  function meshGrille(x){
    tablet(x-.215,x+.215,.298,1.003,.07,body);
    frame(x-.166,x+.166,.405,.928,.092,[[0,0],[.006,.012,walnut],[.013,.01,honey],[.021,-.003,shade]],0x493322);
    chart('grille',x-.144,x+.144,.427,.905,.091,0xdbbc92,wood);
    for(const s of sides)for(let k=-8;k<=8;k++){
      const b=k*.064;
      const l=Math.max(-.146,(-.234-b)/1.28), r=Math.min(.146,(.234-b)/1.28);
      if(l+.005<r)rod([x+s*l,.667+l*1.28+b,.096],[x+s*r,.667+r*1.28+b,.096],.0038,s===1?gold:brass,metal,4);
    }
  }
  function leadedGlass(x,n){
    const xs=[-.8125,-.60,-.396,-.20,0,.20,.396,.60,.8125];
    const levels=[1.31,1.551,1.831,2.091,2.39,2.66,2.91,3.161,3.49,3.701,3.99,4.25,4.49];
    const opal=(pts,upper)=>{
      const uv=pts.map(([u,v])=>[(u-x)/1.625+.5,upper?(v-3.52)/1.7825:(v-1.31)/2.21]);
      patch((upper?'fan':'opal')+(upper&&n===3?2:n),pts,upper?0xc8d4da:0xe2e3dc,litGlass,uv.map(p=>p.map(x=>Math.min(.999,Math.max(.001,x)))));
    };
    // Each quarry has a slightly different opal tint. These are backlit
    // interior lights under a roof, not an invented view beyond the windows.
    for(let k=0;k<12;k++){
      const z=k<8?-.546:-.596;
      for(let i=0;i<8;i++){
        if((i===3||i===4)&&(k===4||k===5))continue;
        if(k>9&&i>=2&&i<=5)continue;
        const a=x+xs[i],q=x+xs[i+1],lo=levels[k],hi=levels[k+1];
        opal([[a,lo,z],[q,lo,z],[q,hi,z],[a,hi,z]],k>=8);
      }
    }
    for(let k=0;k<24;k++){
      const a=k*PI/24,t=(k+1)*PI/24;
      const arc=(r,v)=>circlePoint(x,4.49,r,-.596,v);
      opal([arc(.8125,a),arc(.8125,t),arc(.619,t),arc(.619,a)],true);
      opal([arc(.619,a),arc(.619,t),arc(.382,t),arc(.382,a)],true);
    }
    const vertical=(u,l,h,w,z)=>slab(x+u-w/2,x+u+w/2,l,h,z-.002,z+w*.72,lead,dark);
    for(let i=1;i<8;i++){
      const u=xs[i], w=[0,.012,.042,.018,.012,.018,.042,.012][i];
      if(i===4){vertical(u,1.31,2.39,w,-.546);vertical(u,2.91,3.5,w,-.546)}
      else vertical(u,1.31,3.5,w,-.546);
      vertical(u,3.49,Math.abs(u)<.35?3.99:4.49,w,-.596);
    }
    for(let j=1;j<levels.length;j++){
      if (j===8)continue;
      const half=[0,.006,.012,.006,.012,.006,.014,.006,.032,.006,.015,.006,.013][j];
      const h=levels[j];
      const z=j<8?-.546:-.596;
      const gap=j===5?.20:j>10?.396:0;
      const cross=(a,q)=>slab(a,q,h-half,h+half,z-.001,z+.012+(j%2)*.002,lead,dark);
      if(!gap)cross(x-.813,x+.813);
      else{cross(x-.813,x-gap);cross(x+gap,x+.813)}
    }
    slab(x-.854,x+.854,3.449,3.52,-.611,-.483,chine,oak);
    bar(x-.843,x+.843,3.515,-.48,.008,walnut);
    // The two coats of leadwork have 8 and 12 radial lights respectively.
    for(const [r,w] of [[.389,.035],[.619,.012],[.801,.028]]){
      const f=r<.4?3.991:0;
      vault(x,[[r+w/2,4.49,-.599],[r+w/2,4.49,-.569,lead],[r-w/2,4.49,-.565,lead],[r-w/2,4.49,-.598,ebony]],dark,f,48);
    }
    for(let i=1;i<=7;i++){
      const a=i*PI/8, v=r=>circlePoint(x,4.49,r,-.574,a);
      rod(v(.39),v(i%2?.62:.80),i%2?.0055:.012,lead,dark,6);
    }
    for(let i=1;i<=11;i++)if(i%3){
      const a=i*PI/12,v=r=>circlePoint(x,4.49,r,-.574,a);
      rod(v(.619),v(.799),.0058,lead,dark,6);
    }
    chart('figure-'+n,x-.394,x+.394,3.986,4.884,-.601,0xdad4c3,litGlass);
    chart('arms-'+n,x-.199,x+.199,2.392,2.908,-.542,0xffe4d0,litGlass);
  }
  function bay(x,n,r) {
    // Cut the spandrel and form the measured inclined soffit instead of
    // applying a window to a solid plane.
    for(let i=0;i<32;i++){
      const a=circlePoint(x,4.44,r,-.017,i*PI/32),q=circlePoint(x,4.44,r,-.017,(i+1)*PI/32);
      const spandrel=[q,a,[a[0],5.515,-.017],[q[0],5.515,-.017]];
      patch('plaster',spandrel,0xfff5e7,stucco,spandrel.map(([u,y])=>[.234+.106*(u-x),.115+.76*(y-3.101)/2.389]),[.976,.976,.83,.83]);
      face([a[0],5.515,-.017],[a[0],5.515,-.62],[q[0],5.515,-.62],[q[0],5.515,-.017],wall,stucco);
    }
    vault(x,[[r+.074,4.44,-.019],[r+.069,4.44,.003,putty],[r+.065,4.44,.017,chalk],[r+.054,4.44,.018,cream],[r+.05,4.44,.012,putty],[r+.04,4.44,.025,cream],[r+.031,4.44,.046,chalk],[r+.015,4.44,.049,cream],[r+.004,4.44,.043,chalk],[r-.005,4.44,.023,cream],[r-.009,4.44,.007,putty],[r-.015,4.44,.008,chalk],[r-.017,4.445,-.033,cream],[.866,4.477,-.415,0xd4c5b3],[.862,4.48,-.417,chalk],[.858,4.48,-.431,cream],[.846,4.484,-.436,putty]],stucco,3.064);
    vault(x,[[.848,4.484,-.436],[.841,4.486,-.442,body],[.828,4.49,-.461,chine],[.818,4.49,-.475,shade],[.81,4.49,-.486,lead],[.81,4.49,-.609,ebony]],wood,1.225);
    for(const s of sides){
      const a=x+s*(r+.025);
      box(a,4.438,.039,.076,.049,.052,bronze,metal);
      box(a,4.463,.038,.088,.009,.062,brass,metal);
      for(let i=-1;i<=1;i++)ball(a+i*.024,4.436,.065,.012,.016,.007,gold,metal,6);
      // Return the mahogany casing inside the half-metre deep recess.
      const inside=(depth,height)=>[x+s*(r-.001+.196*depth),height,depth];
      const reveal=(z0,z1,j,k,d0,d1,c)=>{
        const point=(z,y,d)=>{const p=inside(z,y);p[0]-=s*d;return p};
        let pts=[point(z0,j,d0),point(z1,j,d1),point(z1,k,d1),point(z0,k,d0)];
        if(s<0)pts.reverse();
        face(...pts,c,wood);
      };
      reveal(-.458,.016,1.194,3.091,0,0,walnut);
      for(const [j,k] of [[1.252,1.455],[1.568,2.866]]){
        reveal(-.411,-.042,j,k,.003,.003,chine);
        reveal(-.398,-.055,j+.022,k-.022,.009,.009,body);
        reveal(-.398,-.384,j+.022,k-.022,.009,.022,honey);
        reveal(-.072,-.055,j+.022,k-.022,.022,.009,honey);
      }
      for(const [h,l] of [[1.52,.037],[2.955,.06],[3.066,.09]]){
        const a=inside(-.454,h),q=inside(.056,h);
        rod(a,q,l*.39,shade,oak,8);
        rod([a[0],h+l*.38,a[2]],[q[0],h+l*.38,q[2]],l*.13,honey,oak,6);
      }
    }
    slab(x-r,x+r,0,1.202,-.558,.058,body);
    pedestal(x-r,x+r,[]);
    slab(x-r-.02,x+r+.02,1.199,1.239,-.554,.142,walnut,oak);
    slab(x-.871,x+.871,1.239,1.305,-.559,-.46,shade,oak);
    bar(x-r,x+r,1.232,.136,.013,honey);
    patch('dado',[[x-r+.005,1.240,.123],[x+r-.005,1.240,.123],[x+r-.105,1.24,-.448],[x-r+.105,1.24,-.448]],0xffe2d0,oak);
    for(const u of [-.6,0,.6])meshGrille(x+u);
    outlet(x);
    leadedGlass(x,n);
  }
  function windows() {
    let l=start;
    const pier=(a,q)=>{
      const wide=q-a>.49;
      slab(a,q,0,3.103,-.48,.003,body);
      plaster(a,q,3.101);
      pedestal(a,q);
      const rim=wide?.082:.034;
      slab(a+.014,q-.014,1.239,3.056,.001,.05,body);
      tablet(a+rim,q-rim,1.58,2.823,.052,walnut);
      slab(a+.019,q-.019,1.45,1.52,.031,.092,body,oak);
      bar(a,q,1.514,.091,.012,honey);
      slab(a+.015,q-.015,2.849,3.073,.002,.051,body,oak);
      crown(a,q,.06);
    };
    for(const [x,n,r] of [[-10.075,3,.95],[-7.499,2,.94],[-4.926,1,.95]]){
      pier(l,x-r);bay(x,n,r);l=x+r;
    }
    pier(l,end);
  }

  // Digitised stiles of the three inscriptions runs, in the survey axes.
  // 13 in the fireplace run is the unlettered panel next to the Clerks list.
  const records={
    east:[[5,.843,1.52],[3,1.712,2.405],[1,2.558,3.289]],
    south:[[2,3.954,4.485],[4,4.662,5.231],[6,5.431,5.969],[7,5.969,6.462],[8,6.462,7.046],[10,7.262,7.808],[12,8.015,8.6],[13,8.6,9.108],[14,9.108,9.631],[16,9.831,10.438],[18,10.623,11.169]],
    west:[[2,-5.228,-4.535],[3,-4.535,-3.835],[5,-3.728,-3.058],[7,-2.874,-2.058],[8,-2.058,-1.328],[10,-1.189,-.512],[12,-.328,.357],[13,.357,1.057]]
  };
  // Measured bonnet crowns, 058, 061 and 062. The timber returns flatten
  // by different amounts, especially the third on the fireplace side.
  const hoods={
    east:[[2.035,.610,1.585,2.501,[3.495,3.495,3.458,3.406,3.369,3.297,3.197,3.123,3.103,3.086,3.086,3.075]]],
    south:[[4.972,.609,4.526,5.420,[3.458,3.446,3.399,3.36,3.32,3.241,3.167,3.145,3.134,3.132,3.107,3.065]],[7.63,.584,7.073,7.981,[3.490,3.484,3.469,3.45,3.402,3.34,3.265,3.195,3.129,3.109,3.109,3.086]],[10.231,.610,9.696,10.597,[3.427,3.415,3.415,3.415,3.407,3.351,3.325,3.26,3.214,3.143,3.101,3.07]]],
    west:[[-3.376,.605,-3.778,-2.923,[3.558,3.547,3.525,3.492,3.442,3.365,3.255,3.161,3.149,3.149,3.149,3.09]],[-.777,.61,-1.263,-.385,[3.567,3.558,3.535,3.502,3.453,3.376,3.27,3.18,3.154,3.15,3.147,3.098]]]
  };
  function standard(x,foot){
    // Turned mahogany baluster with barley-twist neck and flared capital.
    const h=2.994-foot,z=.104,N=14;
    const land=[0,.011,.026,.036,.051,.068,.074,.092,.108,.127,.145,.164,.179,.19,.235,.259,.27,.29,.31,.328,.35,.375,.397,.414,.43,.448,.49,.54,.62,.74,.84,.86,.874,.889,.91,.932,.955,.98,1];
    const radii=[52,67,68,54,42,46,56,53,38,30,37,46,43,49,49,47,51,47,34,43,49,52,51,41,33,44,49,50,44,38,34,39,47,47,64,69,60,75,78];
    const point=(i,t)=>[x+sin(t)*radii[i]*.001,foot+land[i]*h,z+cos(t)*radii[i]*.001];
    for(let i=1;i<land.length;i++){
      const c=(i>33||i>=12&&i<25)?chine:radii[i]-radii[i-1]>6?shade:radii[i]<radii[i-1]-7?honey:walnut;
      for(let k=0;k<N;k++){
        const a=k*2*PI/N,t=(k+1)*2*PI/N;
        const corners=[point(i-1,a),point(i-1,t),point(i,t),point(i,a)];
        if(cos((a+t)*.5)>.05){
          const uv=corners.map(([u,v],j)=>{
            const section=j<2?i-1:i;
            return [.5+(u-x)/(radii[section]*.001)*.209,land[section]];
          });
          patch('turn',corners,0xf7e8dc,wood,uv);
        }else face(...corners,c,wood);
      }
    }
    for(let k=0;k<8;k++){
      const a=(k-3.5)*.426-.54;
      for(let i=0;i<3;i++){
        const t=a+i*.34,r=(v,j)=>[x+sin(v)*.048,foot+h*(.185+j*.028),z+cos(v)*.048];
        rod(r(t,i),r(t+.34,i+1),.005,body,wood,5);
      }
    }
    for(let k=-2;k<=2;k++){
      const a=k*.629;
      for(const f of [.371,.924]){
        const lo=foot+h*f;
        const k1=f>.9?.063:.049;
        rod([x+sin(a)*k1,lo-.037,z+cos(a)*k1],[x+sin(a)*k1,lo+.034,z+cos(a)*k1],.013,body,wood,5,.003);
      }
    }
    for(const dy of [0,.007,.091,.101,.153,.16,.266,.317,.409,.442,.856,.873,.966]) {
      const y=foot+h*dy;
      const k=land.findIndex(t=>t>=dy);
      const r=(radii[k]+4)*.001;
      rod([x,y,z],[x,y+.008,z],r,dy===.007||dy===.873?amber:body,oak,14);
    }
    for(const [y,w,depth,c] of [[foot+.005,.172,.208,shade],[foot+.025,.154,.199,walnut],[2.957,.16,.19,body],[2.974,.201,.218,walnut],[2.998,.223,.236,shade],[3.013,.23,.247,amber]])
      box(x,y,depth*.5,w,.018,depth,c,oak);
    if(foot<1.549) {
      slab(x-.064,x+.064,1.204,1.469,.001,.071,shade);
      for(let j=-1;j<=1;j++){
        const p=[1.215,1.278,1.367,1.406,1.435,1.457].map((t,i)=>P(x+j*.029,t,[.08,.097,.14,.161,.153,.123][i]));
        b.path(p,j===0?.019:.013,body,wood,6);
      }
    }
  }
  function leaf(x,y,z,w,h,tilt,c,m){
    const pt=(a,d,v)=>[x+a*cos(tilt)-d*sin(tilt),y+a*sin(tilt)+d*cos(tilt),z+v];
    const left=pt(-w*.5,0,0),right=pt(w*.5,0,0),top=pt(0,h*.5,0),low=pt(0,-h*.5,0),ridge=pt(0,-h*.06,w*.24);
    face(low,right,ridge,null,c,m);face(right,top,ridge,null,c,m);
    face(top,left,ridge,null,c,m);face(left,low,ridge,null,c,m);
  }
  function badge(x,y,z,tag) {
    // Trace the original four large coats of arms and the oak escutcheons.
    // Each horizontal station gives the silhouette width in the chart.
    const large=['hall','town','royalA','royalB','oyster'].includes(tag);
    const cap=tag==='oyster';
    const [,,w,h]=swatches[tag],height=cap?.304:large?.517:tag.startsWith('fireplace')?.202:.194;
    const width=cap?.428:large?height*w/h:.324;
    const spans=cap?[.88,.87,.91,.97,1,.94,.87,.82,.7,.54,.31]:
       tag==='town'?[.65,.96,.99,.97,.9,.88,.88,.84,.72,.58,.32]:
       tag==='hall'?[.62,.91,.91,.82,.83,.76,.72,.86,.77,.58,.4]:
       large?[.87,.94,.82,.86,.89,.94,.95,.95,.85,.5,.173]:
       [.54,.91,.99,.97,.919,.923,.98,1,.91,.784,.38];
    const n=large?12:6,thickness=large?.019:.009;
    const vertex=(i,j)=>{
      const h=j/10,t=(i/n-.5)*spans[j];
      const ridge=Math.pow(Math.max(0,1-5.1*t*t),2)*(1-Math.min(1,4*(h-.49)**2));
      const round=(.24+.76*ridge)*thickness;
      const depth=z+round+Math.sin(h*21)*Math.cos(t*19)*thickness*.096;
      return [x+width*t,y+(h-.5)*height,depth];
    };
    const sample=([u,v])=>[(u-x)/width+.5,(v-y)/height+.5];
    for(let j=0;j<10;j++)for(let i=0;i<n;i++){
      const pts=[vertex(i,j),vertex(i+1,j),vertex(i+1,j+1),vertex(i,j+1)];
      patch(tag,pts,cap?0xfff3dc:0xfff7ed,cap?stone:oak,pts.map(sample));
      // An undercut dark rim joins each crest to the moulding.
      for(const k of [0,1,2,3]){
        if(!(k===0&&j===0||k===1&&i===n-1||k===2&&j===9||k===3&&i===0))continue;
        const a=pts[k],b=pts[(k+1)%4],back=p=>[p[0],p[1],z-(cap?.07:large?.051:.043)];
        face(a,back(a),back(b),b,cap?putty:0x392421,cap?stone:wood);
      }
    }
  }

  function pediment(data,run,idx) {
    const [x,r,left,right,arr]=data;
    const f=[0,.12,.24,.36,.48,.6,.70,.78,.85,.91,.96,1];
    const bands=[[0,-.021],[0,.101,shade],[.004,.153,body],[.014,.178,walnut],[.022,.188,honey],[.038,.189,walnut],[.054,.163,shade],[.063,.157,claret],[.070,.148,walnut],[.079,.148,honey],[.089,.137,shade],[.099,.118,walnut],[.109,.114,honey],[.115,.109,shade]];
    const hoodProfile=[]; 
    // A tangent-continuous interpolation keeps the registered shoulders
    // and asymmetry of the profile without scalloped silhouettes.
    const interp=(a,b,c,d,t)=>b+.5*t*(c-a+t*(2*a-5*b+4*c-d+t*(3*b-3*c+d-a)));
    for(let i=-11;i<11;i++){
      const at=(j,axis)=>{const v=Math.max(-11,Math.min(11,j)); return axis?arr[Math.abs(v)]:Math.sign(v)*f[Math.abs(v)]};
      for(let t=0;t<3;t++)hoodProfile.push([0,1].map(a=>interp(at(i-1,a),at(i,a),at(i+1,a),at(i+2,a),t/3)));
    }
    hoodProfile.push([1,arr[11]]);
    const edge=(i,k)=>{
      const [s,z]=bands[k], [dx,dy]=hoodProfile[i];
      return [x+dx*(r-s),dy-s,z];
    };
    for(let i=0;i<hoodProfile.length-1;i++){
      for(let k=1;k<bands.length;k++){
        face(edge(i+1,k-1),edge(i,k-1),edge(i,k),edge(i+1,k),bands[k][2],oak);
      }
      const a=edge(i,13),q=edge(i+1,13);
      face([a[0],2.814,.109],[q[0],2.814,.109],q,a,walnut,wood);
    }
    const mid=(left+right)*.5;
    const common=run==='south'&&idx===1,quarter=run==='west';
    for(const p of [left,right])standard(p,common?1.556:1.507);
    // Empty tympana at the flanks of the central Commonweal hood.
    if(quarter||common||run==='east')badge(mid,3.101,.171,quarter?(idx?'royalB':'royalA'):common?'town':'hall');
    else badge(mid,2.917,.159,idx===0?'fireplace4':'fireplace16');
    box(x,arr[0]+.009,.11,.177,.027,.185,0x43342b,dark);
    box(x,arr[0]-.007,.197,.134,.006,.012,0xffd88a,'light');
  }
  const legend={east:'front',south:'fireplace',west:'rear'};
  function archive(run,a,q) {
    const row=records[run],bonnets=hoods[run];
    for(const [i,l,r] of row){
      const x=(l+r)*.5;
      const blank=run==='south'&&i===13;
      if(blank)tablet(l+.021,r-.021,1.538,2.814,.007,shade,true);
      else{
        image(x,2.1775,.007,r-l-.007,1.275,run+'-'+String(i).padStart(2,'0'));
        frame(l+.001,r-.001,1.537,2.82,.007,[[0,-.004],[.003,.012,shade],[.008,.021,walnut],[.014,.022,honey],[.019,.011,chine],[.023,.003,body]]);
      }
      if(!bonnets.some(c=>x>=c[2]&&x<=c[3])&&!(run==='south'&&(i===7||i===13))) {
        badge(x,2.909,.093,legend[run]+i);
      }
    }
    let last=a;
    for(const [j,h] of bonnets.entries()){
      crown(last,h[2]+.05);
      last=h[3]-.05;
      pediment(h,run,j);
    }
    crown(last,q);
    if(run==='south'){
      rail(a,6.45);rail(8.65,q);
      pedestal(a,6.55,[[a,6.003],[6.003,6.55]]);
      pedestal(8.525,q,[[8.525,9.169],[9.169,q]]);
    }else{
      rail(a,q);
      if(run==='west')pedestal(a,q,[[a,-3.91],[-3.91,-3.11],[-3.11,-1.441],[-1.441,-.64],[-.64,q]]);
      else pedestal(a,q);
    }
  }

  function clock(x) {
    box(x,1.566,.102,.439,.028,.134,cream,stone);
    box(x,1.583,.101,.419,.012,.128,chalk,stone);
    // The freestanding Royal Arms clock is read from the original detail,
    // in front of the measured shelf. The feet, plinth and bezel stand proud.
    badge(x,1.727,.157,'oyster');
    for(const s of sides){
      rod([x+s*.138,1.58,.09],[x+s*.09,1.762,.092],.024,putty,stone,7,.042);
      ball(x+s*.092,1.767,.103,.047,.059,.044,cream,stone,8);
    }
    const rim=(radius,z,colour)=>{
      const pts=Array.from({length:29},(_,k)=>P(x+sin(k*PI/14)*radius,1.717+cos(k*PI/14)*radius,z));
      b.path(pts,.0036,colour,metal,5);
    };
    rim(.073,.178,bronze);
  }

  function hearth(){
    const x=7.543,marble=0xe1d1bb,buff=0xc4b196;
    // Cut firebox and stepped marble surround. Brass flutes behind the screen.
    slab(6.925,8.16,.018,.991,-.235,-.192,0x1d1716,dark);
    slab(6.55,6.925,.022,1.055,-.203,.056,marble,stone);
    slab(8.16,8.525,.022,1.055,-.203,.056,marble,stone);
    slab(6.55,8.525,.99,1.515,-.196,.076,marble,stone);
    for(const s of sides){
      const j=x+s*.799;
      box(j,.524,.076,.15,.976,.041,cream,stone);
      chart('marble',j-.162,j+.162,.035,.989,.103,0xfff7ef,stone,inset(s>0?.962:.034,s>0?.034:.962,.01,.991));
      box(j,.068,.065,.228,.09,.114,buff,stone);
      for(const t of sides){
        box(j+.117*t,.562,.064,.023,.942,.043,buff,stone);
        rod([j+.117*t,.108,.084],[j+.117*t,1.014,.084],.009,cream,stone,8);
      }
      const axis=x+s*.544;
      box(axis,.511,.002,.12,.925,.053,bronze,metal);
      for(let i=-2;i<=2;i++)
        rod([axis+i*.022,.103,.035],[axis+i*.022,.855,.035],.008,i%2?bronze:brass,metal,8);
      for(const h of [.087,.912]){
        box(axis,h,.042,.131,.114,.046,brass,metal);
        ball(axis,h,.072,.04,.04,.011,bronze,metal,7);
        for(let i=0;i<6;i++)leaf(axis+.021*sin(i*PI/3),h+.021*cos(i*PI/3),.083,.018,.037,-i*PI/3,gold,metal);
      }
      for(let f=0;f<=1;f++){
        const points=Array.from({length:17},(_,i)=>{let a=PI*i/16;return P(j-(.091-f*.015)*cos(a),1.01-(.208-f*.039)*sin(a),.101)});
        b.path(points,f?.006:.009,f?buff:chalk,stone,6);
      }
      for(let i=-2;i<=2;i++)leaf(j+i*.02,.953-.023*(2-Math.abs(i)),.104,.024,.069,i*.33,cream,stone);
    }
    box(x,.909,.013,.978,.129,.032,bronze,metal);
    for(const h of [.862,.893,.923,.951])bar(x-.494,x+.494,h,.037,.007,brass,metal,7);
    for(const h of [.993,1.007,1.092,1.118,1.376,1.398])bar(6.521,8.558,h,.092,.011,h===1.007?buff:chalk,stone,7);
    for(let i=0;i<47;i++){
      const u=6.575+i*.042;
      box(u,1.244,.082,.034,.227,.016,cream,stone);
      rod([u-.014,1.136,.086],[u-.014,1.35,.086],.005,buff,stone,6);
      rod([u+.012,1.136,.09],[u+.012,1.35,.09],.005,chalk,stone,6);
    }
    for(let i=0;i<9;i++){
      const u=x+.192*(i-4);
      rod([u,1.048,.078],[u,1.048,.086],.031,buff,stone,11);
      for(let j=0;j<6;j++){
        const a=j*PI/3;
        leaf(u+sin(a)*.015,1.048+cos(a)*.015,.091,.015,.021,-a,chalk,stone);
      }
    }
    for(const [w,y,z,h,c] of [[2.069,1.404,.098,.022,cream],[2.092,1.436,.107,.047,buff],[2.121,1.467,.129,.013,cream],[2.161,1.49,.137,.033,marble],[2.202,1.531,.151,.041,chalk]]){
      box(x,y,(z-.01)*.5,w,h,z+.01,c,stone);
    }
    for(let i=0;i<66;i++)box(6.52+i*.0315,1.435,.115,.02,.037,.039,chalk,stone);
    slab(6.642,8.452,.001,.028,.005,.645,marble,stone);
    for(const [z,h,w,c] of [[.644,.042,.055,bronze],[.639,.057,.045,brass],[.629,.069,.025,gold]]){
      box(x,h,z-w/2,1.81,.016,w,c,metal);
      for(const s of sides)box(x+s*(.905-w/2),h,z/2+.034,w,.016,z-.067,c,metal);
    }
    // The embroidered fire-screen has its own feet, frame and gilt studs.
    box(x,.533,.219,.696,.824,.034,walnut);
    image(x,.54,.239,.485,.649,'embroidered');
    frame(x-.328,x+.328,.148,.926,.239,[[0,0],[.014,.013,honey],[.034,.015,body],[.069,.016,walnut],[.078,.01,chine],[.085,.004,honey]]);
    for(const s of sides){
      const k=x+.295*s;
      box(k,.461,.224,.065,.747,.05,body);
      b.path([[k,.04,.061],[k,.059,.123],[k,.175,.183],[k,.192,.245],[k,.162,.307],[k,.065,.361],[k,.043,.439]].map(p=>P(...p)),.026,walnut,wood,7);
      for(let i=0;i<7;i++)leaf(k,.228+i*.098,.256,.03,.058,s*.16,shade,wood);
      rod([x+s*.301,.929,.224],[x,.988,.224],.024,body,wood,7);
      const j=x+s*.44;
      rod([j,.038,.117],[j,.531,.117],.014,brass,metal,8);
      for(const h of [.092,.154,.175,.319,.403,.51])ball(j,h,.117,.025,.028,.025,gold,metal,6);
    }
    box(x,.927,.257,.079,.03,.005,brass,metal);
    chart('frieze',6.938,8.145,1.01,1.372,.096,0xfff9f5,stone);
    outlet(6.326);outlet(8.973);
    clock(x);
  }
  function front(){
    const l=-.545,r=.555,L=3.485,R=4.675;
    timbers(start,l);timbers(r,L);timbers(R,end);
    slab(l,r,2.45,3.06,-.155,0,body);
    slab(L,R,2.44,3.06,-.155,0,body);
    door(.005,1.1,2.45,'lobby');door(4.08,1.19,2.44,'store');
    plainRun(start,l-.15);plainRun(R+.15,end);
    crown(start,r+.15);crown(L-.15,end);
    archive('east',r+.15,L-.15);
  }
  // Casework in the same measured frame as the room. The horizontal and
  // curved faces have independent grain directions. The outside edge is
  // machined through the full thickness, including the thin rounded lips.
  function rim(outline,lo,hi,bev,c,m=oak){
    const g=new T.ExtrudeGeometry(outline,{depth:hi-lo-2*bev,curveSegments:12,bevelSegments:2,bevelThickness:bev,bevelSize:bev,bevelEnabled:!!bev});
    g.rotateX(-PI*.5).rotateY(yaw).translate(X,floor+lo+bev,Z);
    b.geo(g,c,m);
  }
  function leafTop(outline,h,key,colour,uv){
    const g=new T.ShapeGeometry(outline,12);
    const {position:p}=g.attributes;
    for(let j=0;j<g.index.count;j+=3){
      const points=[];
      for(let k=0;k<3;k++){
        const id=g.index.getX(j+k);
        points.push([p.getX(id),h,-p.getY(id)]);
      }
      patch(key,points,colour,oak,points.map(([x,,z])=>uv(x,z)));
    }
  }
  function outerBand(outline,lo,hi,key,c,scale=.89){
    const line=outline.getPoints(12);
    let distance=0;
    for(let i=1;i<line.length;i++){
      const {x:a,y:j}=line[i-1],{x:q,y:k}=line[i],len=Math.hypot(a-q,k-j);
      if(len<.0001)continue;
      // Reflected atlas coordinates at each joint avoid seams on the bend.
      let cuts=[0];
      for(let r=Math.floor(distance/scale)+1;r*scale<distance+len-.0001;r++){
        const f=(r*scale-distance)/len;
        if(f>.001)cuts.push(f);
      }
      cuts.push(1);
      const uv=t=>Math.abs(((distance+len*t)/scale)%2-1);
      for(let t=1;t<cuts.length;t++){
        const s=cuts[t-1],e=cuts[t],point=(f,y)=>[a+f*(q-a),y,-j-f*(k-j)];
        patch(key,[point(s,lo),point(e,lo),point(e,hi),point(s,hi)],c,oak,inset(uv(s),uv(e)));
      }
      distance+=len;
    }
  }
  function beveledLeg(x,z,lo,hi,foot,head,c){
    // Four tapered faces with clipped corners.
    const corners=[[-.7,-1],[.7,-1],[1,-.7],[1,.7],[.7,1],[-.7,1],[-1,.7],[-1,-.7]];
    const p=(i,r,y)=>[x+corners[i][0]*r*.5,y,z+corners[i][1]*r*.5];
    for(let k=0;k<8;k++){
      const t=(k+1)%8;
      if(k%2===0)patch('burr',[p(t,foot,lo),p(k,foot,lo),p(k,head,hi),p(t,head,hi)],c,wood);
      else face(p(t,foot,lo),p(k,foot,lo),p(k,head,hi),p(t,head,hi),walnut);
    }
  }
  function sideboard() {
    // Station 62 provides the veneer, floral oval and centre fall.
    // The right leg stations are the released survey's fitted face axes.
    const x=2.121;
    const outline=new T.Shape();
    outline.moveTo(x-1.142,-.112);
    outline.lineTo(x+1.142,-.112);
    outline.lineTo(x+1.142,-.459);
    outline.bezierCurveTo(x+1.142,-.68,x+1.011,-.808,x+.762,-.809);
    outline.lineTo(x+.185,-.809);
    outline.lineTo(x+.173,-.79);
    outline.lineTo(x-.173,-.79);
    outline.lineTo(x-.185,-.809);
    outline.lineTo(x-.762,-.809);
    outline.bezierCurveTo(x-1.011,-.808,x-1.142,-.68,x-1.142,-.459);
    outline.closePath();
    rim(outline,.692,.925,0,body);
    rim(outline,.92,.949,.006,honey);
    leafTop(outline,.9498,'surface',0xffe7d2,(a,z)=>[(a-x)/2.29+.5,(.82-z)/.712]);
    box(x,1.016,.16,2.24,.184,.058,body);
    for(const i of [-1,0,1]){
      const a=x+i*.738;
      frame(a-.364,a+.364,.957,1.106,.192,fine);
      chart('surface',a-.342,a+.342,.977,1.084,.195,i===0?0xffdbca:0xe4c8ad,oak);
    }
    bar(x-1.137,x+1.137,1.109,.18,.009,honey);
    for(const s of sides){
      for(const [t,z] of [[.748,.778],[1.088,.647],[1.086,.151]]){
        const xx=x+s*t;
        beveledLeg(xx,z,.019,.527,.024,.058,0xf8e1ca);
        box(xx,.018,z,.028,.036,.028,bronze,metal);
        box(xx,.511,z,.061,.019,.062,walnut,oak);
        if(t>.9)continue; // The outer pair enters the underside of the end cupboards.
        box(xx,.61,z,.059,.215,.06,body);
        chart('burr',xx-.025,xx+.025,.521,.699,z+.031,0xf1ddc4);
      }
      // Rounded cupboard fronts bend into a deep apron across both ends.
      const wing=new T.Shape();
      const pt=(a,z)=>[x+s*a,-z];
      wing.moveTo(...pt(1.12,.151));wing.lineTo(...pt(1.12,.446));
      wing.bezierCurveTo(...pt(1.122,.698),...pt(1.018,.784),...pt(.77,.793));
      wing.lineTo(...pt(.77,.151));wing.closePath();
      rim(wing,.508,.895,0,shade);
      rim(wing,.497,.516,.004,walnut);
      const curve=[];
      const bezier=(a,b,c,d,t)=>a*(1-t)**3+3*b*t*(1-t)**2+3*c*t*t*(1-t)+d*t**3;
      const xx=x+s*.77;
      for(let i=0;i<=18;i++){
        const t=i/18;
        curve.push([x+s*bezier(.762,1.013,1.145,1.145,t),bezier(.813,.812,.68,.459,t)]);
      }
      for(let j=1;j<curve.length;j++){
        const [a,h]=curve[j-1],[q,H]=curve[j];
        patch('burr',[[a,.513,h],[q,.513,H],[q,.909,H],[a,.909,h]],0xecdbca,wood,inset((j-1)/18,j/18));
      }
      for(const [y,r,c] of [[.519,.004,amber],[.544,.003,body],[.874,.003,chine],[.912,.006,walnut]]){
        b.path(curve.map(([a,z])=>P(a,y,z)),r,c,oak,5);
      }
      const palm=(j,h,dz)=>[curve[9][0]+j*.704+s*dz*.71,h,curve[9][1]-j*s*.71+dz*.704];
      const wingEnds=[[x+s*1.145,.51,.156],[x+s*1.145,.51,.459],[x+s*1.145,.904,.459],[x+s*1.145,.904,.156]];
      patch('burr',wingEnds,0xe2cfb9,wood);
      const hinge=(y,r,m)=>rod(palm(0,y,.009),palm(0,y,.021),r,m,metal,14);
      hinge(.721,.038,bronze);hinge(.862,.008,bronze);
      rod(palm(0,.721,.021),palm(0,.721,.029),.028,brass,metal,14);
      b.path(Array.from({length:19},(_,j)=>P(...palm(.026*cos(j*PI/9),.699+.032*sin(j*PI/9),.039))),.0047,gold,metal,6);
      // The two fitted drawers and the pierced triangular brackets below.
      const a=x+s*.459;
      chart('surface',a-.264,a+.264,.706,.902,.811,0xffdfca,oak);
      frame(a-.264,a+.264,.703,.903,.812,fine);
      chart('drawer',a-.24,a+.24,.727,.879,.815,0xf6cebd,oak);
      const knob=x+s*.464;
      rod([knob,.81,.817],[knob,.81,.832],.0185,brass,metal,12,.009);
      rod([knob,.81,.829],[knob,.81,.854],.006,bronze,metal,8);
      ball(knob,.81,.857,.014,.014,.014,gold,metal,8);
      const bracket=(i,k)=>P(x+s*(.725-i),.69-k,.781);
      b.path([[0,.119],[.009,.069],[.032,.042],[.074,.009],[.128,.004]].map(t=>bracket(...t)),.0085,walnut,wood,6);
      for(let i=0;i<3;i++){
        const u=.054-.019*i,v=.011+.019*i;
        const pts=Array.from({length:11},(_,k)=>bracket(u+.0125*cos(k*.602),v+.0125*sin(k*.602)));
        b.path(pts,.0036,honey,wood,5);
      }
      box(xx,.796,.796,.047,.247,.032,walnut);
    }
    box(x,.787,.782,.339,.217,.042,body);
    chart('inlay',x-.164,x+.164,.687,.891,.805,0xffe1c5,oak);
    bar(x-.16,x+.16,.693,.804,.006,honey);
    box(x,.327,.36,.304,.645,.564,0x242123,dark);
    box(x,.335,.647,.268,.577,.02,0x17191b,'fabric');
    for(let i=0;i<28;i++)box(x+(i-13.5)*.0092,.338,.658,.003,.552,.002,0x363435,dark);
    box(x,.112,.66,.041,.012,.004,bronze,metal);
  }
  function piano(){
    // The straight spine is at the right as seen from the room. The bent
    // rim and tail are traced from the lid in 068 and 071 and checked
    // against horizontal sections through the room's released case mesh.
    const l=-5.542,r=-4.072,near=.351,far=1.938;
    const caseLine=new T.Shape();
    const at=(s,t)=>[l+(r-l)*s,-(near+(far-near)*t)];
    caseLine.moveTo(...at(0,0));caseLine.lineTo(...at(1,0));
    caseLine.lineTo(...at(1,.772));
    caseLine.bezierCurveTo(...at(1,.932),...at(.877,.997),...at(.696,1));
    caseLine.bezierCurveTo(...at(.471,1.008),...at(.342,.926),...at(.309,.776));
    caseLine.bezierCurveTo(...at(.273,.607),...at(.213,.494),...at(.037,.402));
    caseLine.bezierCurveTo(...at(.005,.385),...at(0,.362),...at(0,.332));
    caseLine.closePath();
    // Stepped base, curved mahogany case and closed fallboard.
    rim(caseLine,.631,.671,.009,walnut);
    rim(caseLine,.66,.679,.004,shade);
    rim(caseLine,.674,.969,0,body);
    const smaller=caseLine.getPoints(12).map(p=>new T.Vector2(-4.78+(p.x+4.78)*1.004,-1.12+(p.y+1.12)*1.004));
    outerBand(new T.Shape(smaller),.679,.96,'case',0xf7ddcf,1.41);
    rim(caseLine,.963,.98,.004,chine);
    rim(caseLine,.978,1.008,.012,walnut);
    leafTop(caseLine,1.0092,'lid',0xdab69e,(a,z)=>{
      const fy=(z-near)/(far-near),fx=(a-l)/(r-l);
      return [.019+.97*fx+.028*Math.sin(Math.PI*fy)*(1-fx),.989-.972*fy];
    });
    // Piano hinge, brass leaves and screws along the long edge.
    const seam=z=>.85+.021*z;
    rod([l,1.012,seam(0)],[r,1.012,seam(1)],.0057,0x694628,metal,7);
    for(let i=0;i<16;i++){
      const a=l+.065+i*.089;
      rod([a,1.012,seam((a-l)/1.47)],[a+.044,1.012,seam((a+.044-l)/1.47)],.0059,brass,metal,7);
    }
    for(const z of [.556,1.071,1.638]){
      box(r+.005,.982,z,.016,.049,.063,brass,metal);
      for(const t of sides)ball(r+.015,.979,z+t*.019,.0028,.003,.003,bronze,metal,6);
    }
    const cx=(l+r)/2;
    box(cx,.655,.287,1.47,.089,.244,walnut,oak);
    box(cx,.738,.295,1.342,.095,.155,body,oak);
    for(const s of sides) {
      const cheek=cx+s*.699;
      box(cheek,.755,.286,.073,.193,.15,walnut);
      bar(cheek-.036,cheek+.036,.845,.225,.015,honey);
    }
    // Thin curved fall of the closed keyboard. The stool sits beneath it.
    for(let i=0;i<8;i++){
      const p=(t,a)=>[a,.75+.124*sin(t*PI/16),.353-.155*cos(t*PI/16)];
      face(p(i,r-.061),p(i,l+.061),p(i+1,l+.061),p(i+1,r-.061),walnut,oak);
    }
    bar(l+.061,r-.061,.866,.344,.006,brass,metal,8);
    const legs=[[-5.464,.46],[-4.174,.456],[-4.61,1.75]];
    for(const [k,[x,z]] of legs.entries()){
      const [t,p]=legs[(k+1)%3];
      rod([x,.073,z],[t,.073,p],.018,0x3e3d36,dark,8);
      beveledLeg(x,z,.096,.608,.06,.119,0xe4cdb9);
      box(x,.615,z,.142,.062,.141,body);
      for(const [y,w,c] of [[.608,.149,honey],[.584,.134,walnut],[.122,.077,bronze]])box(x,y,z,w,.012,w,c,c===bronze?metal:oak);
      rod([x,.067,z],[x,.108,z],.061,0x534940,dark,12,.053);
      for(const s of sides){
        rod([x+.024*s,.031,z],[x+.045*s,.031,z],.031,0x3e3734,dark,9);
        ball(x+.047*s,.032,z,.004,.012,.012,brass,metal,6);
      }
    }
    for(const s of sides)rod([-4.82+s*.083,.119,.61],[-4.82+s*.125,.645,.631],.025,body,wood,8);
    box(-4.82,.11,.576,.28,.054,.122,body);
    for(let i=-1;i<=1;i++){
      rod([-4.82+i*.054,.11,.58],[-4.82+i*.054,.082,.404],.013,brass,metal,6,.019);
      rod([-4.82+i*.054,.121,.584],[-4.82+i*.054,.61,.64],.0039,brass,metal,5);
    }
    box(-4.48,.423,.222,.628,.077,.232,body,oak);
    box(-4.48,.47,.222,.62,.052,.229,walnut,'fabric');
    for(const s of sides)for(const t of sides)beveledLeg(-4.48+s*.282,.222+t*.09,0,.405,.023,.041,0xf2cfbb);
  }

  // Origins use E57 in metres. The room polygon gives the measured line of
  // each wall, including the four short steps in the two long elevations.
  const origins=[-1.429,-3.630,0,-11.4,0,-13.661,-5.626,11.462,0,3.679,0,1.47];
  for(let i=0;i<12;i++){
    const a=path[(i+1)%12],q=path[i],len=Math.hypot(q[0]-a[0],q[1]-a[1]);
    u=(q[0]-a[0])/len;v=(q[1]-a[1])/len;
    start=origins[i];end=start+len;
    X=a[0]-u*start;Z=a[1]-v*start;
    yaw=Math.atan2(-v,u);
    // Short returns follow the long wall on cut. Individual axial clipping would leave them hanging in space.
    if(i===2||i===4)b.wall(-1,0);
    else if(i===8||i===10)b.wall(1,0);
    else b.wall(v,-u);
    if(i!==3)plaster(start,end);
    if(i===0)front();
    else if(i===1)simple([[-2.34,1.12,2.45,'passage']]);
    else if(i===3)windows();
    else if(i===5)simple([[-12.67,1.09,2.46,'stair']]);
    else if(i===6){timbers(start,end);archive('west',start,end)}
    else if(i===7)simple([[12.71,1.23,2.46,'cupboard']]);
    else if(i===9){
      timbers(start,6.925);timbers(8.16,end);
      slab(6.925,8.16,.99,3.06,-.155,0,body);
      archive('south',start,end);hearth();
    }
    else if(i===11)simple([[2.42,1.22,2.43,'cupboard']]);
    else{timbers(start,end);plainRun(start,end);crown(start,end)}
    ceilingTrim(start,end);flush();
    if(i===0||i===6){
      b.wall(0,0);
      if(i===0)sideboard();else piano();
      flush();
    }
  }
  b.wall(0,0);
}





