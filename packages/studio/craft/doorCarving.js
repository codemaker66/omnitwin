// Grand Hall door heads. The clock elevation gives the outline of the turned
// drop and the curling foliage. The undersides and individual cuts are modelled
// interpretations. Dimensions here are millimetres above the main door head.
export function doorCarving(T,b,pos,{x,w,main}){
  const {PI,sin,cos,hypot}=Math
  const xyz=[],rgb=[],index=[]
  const stock=main?0x844a29:0x67301f
  // Rounded sections share normals along each cut, but keep a crisp edge
  // where two lobes overlap. Only the two outer sprays change with width.
  function strip(hand,steps,cuts,section,pilaster=false){
    const start=xyz.length/3
    for(let i=0;i<=steps;i++){
      const sample=section(i/steps,i)
      for(let j=0;j<=cuts;j++){
        const [u,v,z,tone]=sample(j/cuts)
        // Both frieze boards are at the same level. Stretch the pendant
        // slightly further down over the side doors' lower head moulding.
        const y=pilaster?2.03+v*.001:2.34+v*.001-(main?0:.03*Math.max(0,1-v/210))
        xyz.push(...pos(x+hand*(u*.001+(pilaster?w*.5+.285:0)),y,z*.001))
        rgb.push(tone,tone*(.96+.04*tone),tone)
        if(i&&j){
          const d=start+i*(cuts+1)+j,c=d-1,a=c-cuts-1,k=a+1
          if(hand===1)index.push(a,c,d,d,k,a)
          else index.push(a,d,c,d,a,k)
        }
      }
    }
  }
  // Half-round turning, returning through the backboard at each edge.
  // Each row gives elevation, semi-width, front depth and recess colour.
  const turning=[
    [11,14,109,.36],[16,26,147,.54],[26,31,161,.66],
    [58,48,166,.86],[80,65,168,.91],[99,78,169,.84],
    [108,80,168,.6],[114,77,164,.56],[122,83,169,1.08],
    [129,87,170,1.12],[178,102,166,1.05],[219,101,159,.97],
    [241,93,152,.91],[251,80,148,.8],[258,73,141,.51],
    [265,78,148,.93],[274,77,147,1.02],[282,66,137,.69],
    [289,59,129,.55],[296,62,133,.87],[301,75,144,1.07],
    [311,77,146,.97],[318,74,143,.86],[330,59,140,.88],
    [346,37,132,.85],[352,25,125,.62],[359,31,132,1.03],
    [365,28,130,.86],[371,13,119,.69],[379,9,105,.49]
  ]
  strip(1,turning.length-1,18,(_,i)=>{
    const [v,r,z,tone]=turning[i]
    return t=>{
      const a=PI*(.5-t),arc=cos(a)
      return [sin(a)*r,v,52+(z-52)*arc,tone*(.42+.58*arc)]
    }
  })

  // The tool follows a cubic spine. A varying arch across it gives rolled
  // edges to the stems and a stronger centre vein on the spreading leaves.
  function leaf(hand,[a,b,c,d,e,f,g,h],width,foot,rise,shade=1,steps=9,cuts=6,pilaster=false){
    strip(hand,steps,cuts,t=>{
      const r=1-t
      const u=r*r*r*a+3*r*t*(r*c+t*e)+t*t*t*g
      const v=r*r*r*b+3*r*t*(r*d+t*f)+t*t*t*h
      const du=r*r*(c-a)+2*r*t*(e-c)+t*t*(g-e)
      const dv=r*r*(d-b)+2*r*t*(f-d)+t*t*(h-f)
      const spread=.045+.955*Math.pow(sin(PI*t),.68)*(.65+.7*t)
      const half=width*spread*1.04/hypot(du,dv)
      return q=>{
        const a=PI*(q-.5),across=sin(a)*half
        const fold=.8*cos(a)+.2*Math.pow(cos(a),12)
        const relief=spread*fold
        const base=v+du*across
        return [u-dv*across,base,seat(foot,base,fold,t,pilaster)+rise*relief,shade*(.43+.63*relief)]
      }
    },pilaster)
  }
  // Run the sides and the tips of every cut back into the timber to keep
  // the carving continuous when seen from the threshold, looking up.
  function seat(foot,v,fold,t,pilaster){
    const back=pilaster?69:66+24*Math.max(0,Math.min(1,(v-97)/60))
    return back+(foot-back)*Math.min(1,fold*2.3,5*t,5-5*t)
  }
  // A volute tightens towards its eye. Both the profile radius and the
  // cutting width taper so the centre does not pinch or fold over.
  function curl(hand,u,v,radius,start,sense,foot,rise){
    strip(hand,23,6,t=>{
      const a=start+sense*PI*2.36*t
      const width=radius*(.016+.28*Math.pow(sin(PI*t),.54))
      return q=>{
        const arc=PI*(q-.5)
        const r=radius*(1-.922*t)-sense*width*sin(arc)
        const ridge=cos(arc)*Math.pow(sin(PI*t),.52)
        const base=v+r*sin(a)
        return [u+r*cos(a),base,seat(foot,base,cos(arc),t)+rise*ridge,.52+.64*ridge]
      }
    })
  }
  for(const f of [-1,1]){
    // Clasp, fluted shoulder and rolled pendant below the central turning.
    leaf(f,[28,55,157,112,183,315,13,381],29,99,49,.92,14,8)
    leaf(f,[24,60,109,120,138,235,79,300],16,111,39,.77)
    leaf(f,[18,10,23,112,98,134,188,112],25,114,52,.94,10,8)
    curl(f,74,48,52,1.12,1,117,48)
    leaf(f,[56,78,129,95,175,61,202,40],14,108,34,.9)
    leaf(f,[55,78,132,71,178,102,225,123],13,109,37,1.05)
    leaf(f,[45,98,108,145,170,116,237,170],18,113,37,.96)
    for(let j=0;j<2;j++){
      const offset=12+j*20
      leaf(f,[offset*.35,15,offset*.79,44,offset*1.83,111,offset,143],
        10+j*3,151-j*4,29,.84)
    }
    // Acanthus breaking out of the collar and into the flatter frieze.
    leaf(f,[112,107,202,133,119,311,222,344],22,95,40,.84)
    leaf(f,[103,107,201,150,180,307,283,335],21,101,44,.99)
    leaf(f,[113,111,194,136,201,253,277,226],17,102,45,1.04)
    curl(f,259,207,35,2.77,-1,103,32)
    leaf(f,[121,125,182,126,199,191,237,199],12,102,34,.83)

    // The longer rail under the clock takes a broader double scroll.
    const scale=(w*500-261)/460
    function spray(points,width,rise,shade){
      const path=points.map((n,i)=>i%2?n:261+scale*(n-261))
      leaf(f,path,width,94,rise,shade,8,6)
    }
    curl(f,261+47*scale,308,49*scale,-1.25,-1,100,28)
    spray([273,304,309,254,410,288,540,331],22,23,1.06)
    spray([263,294,322,211,457,259,533,316],20,29,.87)
    spray([257,267,329,162,477,200,525,280],22,27,1.18)
    spray([268,260,289,219,341,174,409,188],15,25,.85)
    spray([335,312,387,340,437,313,468,349],11,24,.8)
    spray([369,239,495,295,515,378,609,323],21,25,.97)
    spray([363,211,477,161,494,292,563,286],18,27,1.09)
    curl(f,261+312*scale,259,67*scale,1.74,-1,99,25)
    spray([523,201,614,156,645,321,702,334],27,24,.89)
    spray([587,182,649,193,652,289,718,279],21,22,1.04)
    spray([617,193,671,192,675,246,709,240],13,25,.98)
  }
  leaf(1,[0,13,0,65,0,131,0,148],10,159,26,1.04,11)

  // The narrow panels flanking the opening have two different scrolls.
  // Their ribs have transverse cuts, visible in scan 019. These rise from
  // the same recessed ground as the leaves. Dimensions start at 2.03 m.
  for(const hand of [-1,1]){
    function rib(a,b,c,d,start,length){
      // Carry the cross section all the way round each eye to avoid a
      // break in the polished highlight where the stem meets a scroll.
      const turn=18,stem=34
      strip(hand,2*turn+stem,6,(_,row)=>{
        const i=row-turn
        if(i<0||i>stem){
          const lower=i<0,t=(lower?-i:i-stem)/turn
          const theta=(lower?PI:0)+PI*2.36*t
          const width=(9+4*t)*(1-.92*t)
          const v=lower?start:start+length
          return q=>{
            const angle=(q-.5)*PI
            const r=26*(1-.91*t)+(lower?1:-1)*width*sin(angle)
            const ridge=cos(angle),fade=Math.min(1,(1-t)*5)
            const z=69+ridge*fade*(16-4*t+3*ridge**5)
            return [(lower?a+26:d-26)+r*cos(theta),v+r*sin(theta),z,.47+.68*ridge]
          }
        }
        const t=i/stem
        const r=1-t
        const u=a*r*r*r+3*r*t*(b*r+c*t)+d*t*t*t
        const slope=3*((b-a)*r*r+2*(c-b)*r*t+(d-c)*t*t)/length
        const width=(9+3.5*sin(PI*t))/hypot(1,slope)
        const reed=(i%2)*sin(PI*t)
        return q=>{
          const angle=(q-.5)*PI
          const across=sin(angle)*width
          const ridge=cos(angle)
          const crown=ridge**6
          const z=69+ridge*(16+5*sin(PI*t))+crown*(3-3*reed)
          return [u-across,start+length*t+slope*across,z,.48+.57*ridge+crown*(.38-.41*reed)]
        }
      },true)
    }
    function lobe(path,width,rise,shade){
      leaf(hand,path,width,72,rise,shade,7,6,true)
    }
    // Lower S and the leaves swept to either side of its central stem.
    rib(-41,-48,45,40,44,222)
    lobe([-31,50,-10,95,30,97,52,50],11,15,1.12)
    lobe([-18,8,18,11,11,59,46,42],8,12,.92)
    lobe([-35,67,-1,117,17,119,54,106],10,13,.95)
    lobe([-33,79,2,133,47,134,41,209],14,14,1.15)
    lobe([-23,103,-7,140,43,165,34,229],8,11,.83)
    lobe([-46,83,-54,149,6,213,30,254],10,13,1.12)
    lobe([-46,150,-39,201,-24,232,25,248],9,15,.9)
    lobe([-1,246,-23,237,-44,250,-49,279],10,14,1.06)
    // The upper scroll makes a shallower turn alongside the bracket.
    rib(-5,-29,50,41,334,218)
    lobe([25,301,-4,282,-30,292,-53,270],8,11,.92)
    lobe([14,301,-19,312,-41,295,-55,332],8,14,1.01)
    lobe([6,310,-43,321,-17,381,-50,406],12,14,1.08)
    lobe([-42,338,-34,396,2,419,17,483],10,10,.94)
    lobe([-48,392,-26,441,-41,488,11,540],14,15,1.14)
    lobe([-52,449,-29,462,-23,525,19,535],8,12,.97)
    lobe([-27,440,5,504,-24,515,-20,565],10,11,1.02)
    lobe([-21,375,-17,425,17,507,7,530],11,16,1.17)
    lobe([-46,504,-24,525,-41,571,18,578],13,14,1.15)
    lobe([43,519,57,461,14,416,49,371],10,14,1.07)
    lobe([27,459,22,406,-3,397,29,359],9,12,.87)
  }
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(xyz,3))
  g.setAttribute('color',new T.Float32BufferAttribute(rgb,3))
  g.setIndex(index)
  g.computeVertexNormals()
  const uv=[]
  for(let i=0;i<xyz.length;i+=3)uv.push(-xyz[i]+.54*xyz[i+2],xyz[i+1]+.79*xyz[i+2])
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  b.geo(g,stock,'doorWood')
}
