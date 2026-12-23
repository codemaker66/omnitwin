// Trades Hall exterior. Survey-space anchors from block and crown in parts.json.
// Coping profiles, flue details and rainwater goods are reconstructed finishes.
// Each batch inherits the parent course's shaders, shadows and arrival motion.
import * as T from './vendor/three.module.js'

const lead=[3,71,75,81], ashlar=[1,139,113,88], sandstone=[14,118,93,75]
const pewter=[5,78,85,90], iron=[5,34,39,40], rebate=[0,24,20,16]

function batch(parent){
 const xyz=[],rgb=[],idx=[],finish=[],air=[],norm=[]
 const cube=new T.BoxGeometry(),v=new T.Vector3(),n=new T.Vector3()
 function append(g,x,y,z,paint,dx=1,dy=1,dz=1,rake=0,fall=0){
   const base=finish.length
   const {position,normal}=g.attributes
   for(let i=0;i<position.count;i++){
     v.fromBufferAttribute(position,i)
     xyz.push(x+dx*v.x,y+dy*v.y+rake*dx*v.x+fall*dz*v.z,z+dz*v.z)
     n.fromBufferAttribute(normal,i)
     n.x-=rake*n.y;n.z-=fall*n.y;n.normalize()
     norm.push(n.x,n.y,n.z)
     finish.push(paint[0]);rgb.push(paint[1],paint[2],paint[3])
     air.push(182+Math.round(58*n.y),191+Math.round(60*n.y))
   }
   for(const i of g.index.array)idx.push(base+i)
 }
 function box(x,y,z,w,h,d,c,rake=0,fall=0){
   append(cube,x,y,z,c,w,h,d,rake,fall)
 }
 function turn(x,y,z,profile,c,segments=16,arc=Math.PI){
   const g=new T.LatheGeometry(profile.map(q=>new T.Vector2(...q)),segments,-arc,arc*2)
   append(g,x,y,z,c)
   g.dispose()
 }
 function mount(){
   const g=new T.BufferGeometry()
   g.setAttribute('position',new T.Float32BufferAttribute(xyz,3))
   g.setAttribute('normal',new T.Float32BufferAttribute(norm,3))
   g.setAttribute('uv',new T.BufferAttribute(new Float32Array(2*finish.length),2))
   g.setAttribute('color',new T.Uint8BufferAttribute(rgb,3,true))
   g.setAttribute('finishCode',new T.Uint8BufferAttribute(finish,1))
   g.setAttribute('shellLight',new T.Uint8BufferAttribute(air,2,true))
   g.setIndex(idx)
   const m=new T.Mesh(g,parent.material)
   m.name='Trades Hall · roof joinery · '+parent.userData.course
   m.receiveShadow=m.castShadow=true
   parent.add(m);cube.dispose()
 }
 return {box,turn,mount}
}

// Bed each stone on one continuous dark drip. This leaves narrow recessed
// joints at the block ends, including on the two sloping north skews.
function parapets({box}){
 function run(x,a,b,low,high=low){
   const length=b-a,fall=(high-low)/length,count=Math.max(1,Math.round(length/.88))
   const pitch=length/count
   box(x,low+.5*(high-low)-.009,(a+b)/2,.524,.05,length,iron,0,fall)
   for(let i=0;i<count;i++){
     const dist=pitch*(i+.5),z=a+dist,y=low+fall*dist
     box(x,y+.058,z,.58,.092,pitch-.008,ashlar,0,fall)
     box(x,y+.113,z,.536,.025,pitch-.009,ashlar,0,fall)
   }
 }
 run(15.245,-5.89,6.313,7.239)
 run(15.245,6.311,11.55,11.09)
 run(15.245,15.368,19.263,11.09)
 run(-15.38,-5.84,8.127,7.205)
 run(-15.38,8.121,11.868,10.655)
 run(-15.38,11.868,11.968,10.655,10.839)
 run(-15.38,11.968,15.068,10.839,12.768)
 run(-15.38,15.068,18.568,12.768,10.687)
 run(-15.38,18.568,19.263,10.687)
 // The section cut exposes a black return beside both upper gables.
 // Alternate long and short quoins on the 382 mm ashlar beds. Keep
 // the string above all of the actual room openings and below the skew.
 function shoulder(x,side,z,top){
   for(let i=0,base=7.324;base<top;i++,base+=.382){
     const depth=i%2?.43:.748,height=Math.min(.382,top-base)
     box(x,base+height/2,z+depth/2,.526,height-.009,depth,ashlar)
   }
   const length=19.263-z,outer=x+side*.226
   box(x,7.265,z+.12,.526,.117,.24,ashlar)
   box(outer,7.196,z+length/2,.088,.084,length,sandstone)
   box(outer,7.28,z+length/2,.129,.086,length,ashlar)
 }
 shoulder(15.245,1,6.322,11.09)
 shoulder(-15.38,-1,8.132,10.655)
}

// Rounded salt-glazed cans over the quantised clay cores. The recessed
// throat is dark, unlike the silhouette of the sunlit rolled rim.
function flue({turn},x,y,z,h,r,clay){
 turn(x,y,z,[[r+.014,0],[r+.014,.056],[r,.087],[r,h-.13],
   [r+.009,h-.123],[r+.009,h-.108],[r,h-.10],[r,h-.084]],clay)
 const soot=[0,...clay.slice(1).map(v=>Math.round(v*.61))]
 turn(x,y,z,[[r,h-.084],[r+.019,h-.066],[r+.019,h-.019],[r+.006,h],
   [r-.031,h],[r-.04,h-.012],[r-.04,h-.046]],soot)
 turn(x,y,z,[[r-.04,h-.046],[.001,h-.046]], [0,5,4,3])
}
function stack({box},x,z,w,d,cap){
 box(x,cap-.15,z,w+.042,.038,d+.042,rebate)
 box(x,cap-.092,z,w+.094,.08,d+.094,sandstone)
 box(x,cap-.03,z,w+.122,.055,d+.122,ashlar)
 box(x,cap+.037,z,w+.17,.024,d+.17,iron)
}

// Raised lead kerbs follow the actual pitch of each bank. Running the
// centre bar downhill divides the original cross lights into smaller panes.
function lights({box}){
 function lamp(a,b,l,r,ya,yb){
   const slope=(yb-ya)/(b-a),x=(a+b)/2,y=(ya+yb)/2,z=(l+r)/2,w=b-a,d=r-l
   for(const side of [-1,1]){
     box(x,y+.004,z+side*(d-.051)/2,w,.026,.051,lead,slope)
     box(x+side*(w-.053)/2,y+.004+side*(w-.053)*slope/2,z,.053,.026,d-.106,lead,slope)
   }
   box(x,y+.006,z,w-.10,.043,.038,pewter,slope)
   const eave=slope>0?a:b
   box(eave,Math.min(ya,yb)-.025,z,.12,.04,d+.084,lead,slope)
 }
 for(const [l,r] of [[16.801,18.279],[14.387,15.914],[11.627,13.106],[9.262,10.691]])
   lamp(12.975,14.275,l,r,12.281,11.493)
 lamp(7.375,8.625,14.387,15.865,11.597,12.377)
 lamp(7.375,8.625,11.627,13.056,11.597,12.377)
 lamp(13.125,14.275,-.445,.836,8.28,7.626)
 lamp(13.025,14.175,-2.845,-1.945,8.337,7.682)
 lamp(-13.425,-12.025,-1.045,.935,8.034,8.747)
 lamp(-6.025,-4.975,9.853,11.135,11.91,11.305)
}

// The roof glazing frames were using the same near-black finish as the
// rear ironwork. Only lift the metal within the two banks of rooflights.
function glazing(parent,crown){
 const {position:p,color,finishCode}=parent.geometry.attributes
 for(let i=0;i<p.count;i++){
   if(finishCode.getX(i)!==5)continue
   const x=p.getX(i),y=p.getY(i),z=p.getZ(i)
   if(crown?y<10.62||y>12.39||Math.abs(x)>8.8:y<7.54||y>12.39||z>18.29)continue
   color.setXYZ(i,.217,.249,.275)
 }
 color.needsUpdate=true
}

// The gallery walls and their fall pipes are fixed. The gutter itself
// rides up with the crown and settles onto the hopper at full extension.
function gallery(fixed,crown,s){
 const x=s===1?11.725:-11.705
 const y=s===1?10.91:10.879
 const z=4.91
 const {box}=crown
 box(x+s*.048,y-.072,.53,.158,.126,11.56,lead)
 box(x+s*.125,y-.008,.53,.046,.04,11.56,pewter)
 box(x+s*.032,10.534,.53,.103,.092,11.56,ashlar)
 box(x+s*.039,10.478,.53,.117,.031,11.56,iron)
 for(let i=0;i<14;i++){
   const t=-4.8+i*.824
   box(x+s*.064,y-.148,t,.154,.038,.049,iron)
   box(x+s*.138,y-.071,t,.026,.133,.049,iron)
 }
 const h=y-.133,u=x+s*.118
 fixed.turn(u,h,z,[[.054,-.37],[.067,-.287],[.129,-.174],[.129,-.073],[.152,-.065],[.152,0]],iron)
 fixed.turn(u,7.175,z,[[.056,0],[.056,h-7.175-.322]],iron,12)
 for(const v of [7.39,8.47,9.61,10.36]){
   fixed.box(x+s*.057,v,z,.13,.05,.18,iron)
   fixed.turn(u,v,z,[[.056,-.037],[.069,-.032],[.069,.025],[.056,.033]],pewter,12)
 }
 fixed.box(u,7.209,z,.296,.06,.31,lead)
}
// The exhibition cut leaves a narrow pier at the change of roof height.
// Return the rainwater goods down that pier, clear of every sightline.
// These are interpreted finishes, not measured fittings.
function pier({box,turn},s){
 const wall=s===1?15.475:-15.605,z=s===1?5.97:5.747
 const x=wall+.117*s
 box(x,7.034,z,.276,.089,.431,lead)
 box(x,6.956,z,.239,.131,.388,iron)
 box(x,6.854,z,.211,.095,.308,pewter)
 turn(x,6.815,z,[[.071,-.128],[.13,-.019],[.13,.011]],iron)
 turn(x,0,z,[[.103,-3.805],[.103,-3.51],[.078,-3.44],[.078,-3.11],
   [.060,-3.075],[.06,6.73]],iron,12)
 for(const y of [-3.09,-1.52,.337,2.196,4.053,5.911,6.66]){
   box(wall+.044*s,y,z,.126,.077,.256,iron)
   turn(x,y,z,[[.061,-.066],[.078,-.053],[.078,.041],[.083,.052],
     [.083,.063],[.06,.068]],pewter,12)
 }
 // Drip at the base of the party wall. It stops short of the façade
 // and lies below the lowest of the two ground floor viewing slots.
 const base=wall+.021*s
 box(base,-3.73,6.73,.101,.115,24.98,sandstone)
 box(base,-3.659,6.73,.129,.032,24.98,ashlar)
 const start=s===1?3.46:5.46,end=s===1?8.46:6.10
 const step=(end-start)/Math.ceil((end-start)/1.35)
 for(let i=start;i<end-.02;i+=step){
   box(base,-3.427,i+step/2,.115,.406,step-.008,sandstone)
   box(base,-3.197,i+step/2,.143,.047,step-.008,ashlar)
 }
}

function ridges({box}){
 function roll(x,z,length,along,y){
   const band=(a,w,h,b,c)=>box(x+(along?a:0),y+h,z+(along?0:a),along?w:b,.042,along?b:w,c)
   band(0,length,-.023,.164,lead)
   band(0,length,.015,.079,pewter)
   const n=Math.ceil(length/1.39)
   for(let i=1;i<n;i++)band(length*(i/n-.5),.041,.026,.107,lead)
 }
 roll(10.691,12.163,11.49,false,13.621)
 roll(-6.087,15.05,18.024,true,12.698)
 roll(-7.464,11.573,6.776,false,12.697)
}

// The survey conductor straddles the drum skin at its lower clips. Lift
// only that run onto the outside of the new standing seams. Leave the
// fixings above the cornice connected and retain the original lead shape.
function conductor(crown){
 const {position,finishCode}=crown.geometry.attributes
 for(let i=0;i<position.count;i++){
   if(finishCode.getX(i)!==5)continue
   const x=position.getX(i),z=position.getZ(i),y=position.getY(i)
   if(y<12.47||y>15.4||x<2.43||x>2.69||z< -2.76||z> -2.66)continue
   const gap=.063*(1.-T.MathUtils.smoothstep(y,14.82,15.26))
   position.setXYZ(i,x+.74*gap,y,z-.673*gap)
 }
 position.needsUpdate=true
}
export function roofCraft(block){
 const crown=block.parent.children.find(o=>o.userData.course==='crown'&&o.geometry?.hasAttribute('finishCode'))
 if(!crown)return
 const lower=batch(block),upper=batch(crown)
 glazing(block,false);glazing(crown,true);conductor(crown)
 parapets(lower);ridges(lower);lights(lower)
 for(const side of [-1,1])gallery(lower,upper,side)
 // The two lead roll laps in the scan are coarser than their stand-off:
 // a 3.369–3.399 m radius crossing the 3.378 m drum. Cover them with
 // a continuous rolled hem, stopping inside the front aedicule jambs.
 for(const y of [13.552,14.624]){
   upper.turn(-.053,y,-.447,[[3.37,-.004],[3.407,-.004],[3.412,.006],
     [3.407,.037],[3.404,.055],[3.37,.059]],lead,144,2.745)
 }
 const umber=[0,96,44,25],smoke=[0,67,36,23],buff=[0,124,78,51]
 for(const [i,z] of [12.315,12.795,13.291,13.787,14.267,14.747].entries()){
   flue(lower,15.167,14.923,z,.453,.161,[smoke,umber,buff,umber,umber,smoke][i])
 }
 for(const x of [11.311,10.815])flue(lower,x,15.341,18.859,.292,.17,umber)
 flue(lower,.062,13.097,18.946,1.26,.145,smoke)
 flue(lower,-2.615,13.097,18.946,1.32,.145,umber)
 stack(lower,15.175,13.451,.608,3.808,14.642)
 stack(lower,-3.705,8.971,.608,.8,13.746)
 stack(lower,9.943,18.603,1.12,1.312,17.106)
 flue(upper,11.245,13.334,-1.652,.65,.189,umber)
 flue(upper,11.407,13.334,-5.027,.65,.202,buff)
 stack(upper,11.422,-5.015,.554,.449,13.041)
 stack(upper,11.252,-1.937,.894,1.406,13.041)
 stack(upper,11.422,.365,.554,1.10,13.191)
 stack(upper,-11.464,.863,.479,2.406,13.091)
 pier(lower,1);pier(lower,-1)
 lower.mount();upper.mount()
}
