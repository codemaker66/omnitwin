// A pair of articulated hands for the Business rigs. Millimetres in a
// bone-local frame. Every digit has its own joint lengths and flex angles.
// The two end poses share topology and are blended in the viewer and bake.
import * as T from './vendor/three.module.js'
const {sin,cos,PI,abs,pow,sign}=Math
const sat=x=>Math.min(1,Math.max(0,x))

// Keep the animated wrist, including the blended cuff rows. Only remove
// connected shells skinned entirely to a Hand joint: two palms, two thumbs.
function uncuff(skin){
 const g=skin.geometry,indices=g.index.array
 const {skinIndex}=g.attributes
 const parents=Uint32Array.from({length:skinIndex.count},(_,i)=>i)
 function find(i){
   while(i!==parents[i]){parents[i]=parents[parents[i]];i=parents[i]}
   return i
 }
 for(let i=0;i<indices.length;i+=3){
   const root=find(indices[i])
   parents[find(indices[i+1])]=root
   parents[find(indices[i+2])]=root
 }
 const keep=new Set(),removed=new Set(),triangles=[]
 for(let i=0;i<parents.length;i++){
   const bone=skin.skeleton.bones[skinIndex.getX(i)]
   if(!/^Hand_[LR]$/.test(bone.name))keep.add(find(i))
 }
 for(let i=0;i<indices.length;i+=3){
   const id=find(indices[i])
   if(keep.has(id))triangles.push(indices[i],indices[i+1],indices[i+2])
   else removed.add(id)
 }
 if(removed.size!==4)throw Error('Unexpected hand topology')
 g.setIndex(triangles)
}

function shape(hand,side,size,flex){
 const forward=hand.position.clone().normalize()
 const palm=forward.clone().cross(new T.Vector3(0,0,1)).normalize().multiplyScalar(side)
 const lateral=palm.clone().cross(forward).multiplyScalar(side)
 const xyz=[],triangles=[],colors=[]
 const point=new T.Vector3()
 function vertex(w,h,d,tone,nail){
   point.copy(lateral).multiplyScalar(w).addScaledVector(forward,h).addScaledVector(palm,d)
   xyz.push(point.x*size,point.y*size,point.z*size)
   colors.push(tone+nail*.32,tone*.991+nail*.18,tone*.983+nail*.25)
   return xyz.length/3-1
 }
 function tri(a,b,c){
   if(side===1)triangles.push(a,c,b)
   else triangles.push(a,b,c)
 }
 function tube(count,profile){
   let prev
   for(const row of profile){
     const [x,y,z,width,depth,pitch=0,splay=0,tone=1,exponent=1,nail=0,knuckle=0]=row
     const ring=[]
     for(let i=0;i<(width?count:1);i++){
       const a=2*PI*i/count,c=cos(a),s=sin(a)
       const across=width*sign(c)*pow(abs(c),exponent)
       const height=depth*sign(s)*pow(abs(s),exponent)
       const ridge=knuckle*cos((x+across)*PI/9.95)
       const tip=nail*sat((-s-.46)*4)
       ring.push(vertex(x+across*cos(splay)-height*sin(pitch)*sin(splay),
         y-across*sin(splay)-height*sin(pitch)*cos(splay)+ridge*.85,
         z+height*cos(pitch)+ridge*.45,tone-.016*ridge+.035*s,tip))
     }
     if(prev)for(let i=0;i<count;i++){
       const a=prev[i%prev.length],b=prev[(i+1)%prev.length]
       const c=ring[i%ring.length],d=ring[(i+1)%ring.length]
       if(a!==b)tri(a,c,b)
       if(c!==d)tri(b,c,d)
     }
     prev=ring
   }
 }
 // Palm heel, thenar bulge and fan of metacarpals. The first rings
 // turn under the attached, original sleeve so the wrist stays sealed.
 tube(36,[
   [0,-14,0,0,0],[0,-8,0,23,16],[0,1,-.7,28,20],[0,11,-1,29.8,22],
   [.6,22,-1.8,32,21,0,0,1,.92],[.8,39,-2,36,18.6,0,0,.98,.83],
   [.35,59,-3,38,16.7,0,0,1,.76],[0,75,-4,39,15.3,0,0,.98,.74,0,.35],
   [0,84,-4.8,38,13,.01,-.04,.99,.76,0,.73],
   [1,90,-5,34,10,.04,-.04,.97,.8,0,1],
   [2,94,-5,28,7,.1,-.04,.95,.82,0,.67],[3,97,-5,0,0]
 ])
 // The index leads. The middle finger is longest. The little finger
 // starts farther back, follows a tighter curl and has a smaller tip.
 const digits=[
    [28.5,82,9.45,.089,41,22,20,.78],
    [9.2,83,9.8,.018,45,25,21,.93],
    [-10.6,81,9.3,-.044,43,23,20,1.07],
    [-28.8,76,8.3,-.126,34,19,16,1.23]
 ]
 for(const [x0,y0,r,splay,l1,l2,l3,curl] of digits){
   let x=x0,y=y0,z=-5,pitch=.038+curl*(.024+.175*flex),yaw=splay*(1.42-.83*flex)
   const profile=[[x,y-4,z,0,0]]
   function add(length,radius,tone=1,nail=0,bend=0){
     pitch+=bend*.5
     x+=length*sin(yaw)*cos(pitch)
     y+=length*cos(yaw)*cos(pitch)
     z+=length*sin(pitch)
     pitch+=bend*.5
     profile.push([x,y,z,r*radius,r*radius*.975,pitch,yaw,tone,.86,nail])
   }
   add(0,.95)
   add(.19*l1,1.02,.98)
   add(.42*l1,.924)
   add(.25*l1,.878)
   const pip=curl*(.13+.34*flex)
   add(.10*l1,.943,.96,0,pip*.35)
   add(.04*l1,.931,.94,0,pip*.3)
   add(.10*l2,.932,.974,0,pip*.35)
   add(.44*l2,.816)
   add(.27*l2,.785)
   const dip=curl*(.055+.19*flex)
   add(.14*l2,.826,.96,0,dip*.38)
   add(.05*l2,.815,.94,0,dip*.27)
   add(.125*l3,.798,.98,0,dip*.35)
   add(.18*l3,.802,1,.72)
   add(.265*l3,.78,1,.92)
   add(.18*l3,.701,.98,.87)
   add(.14*l3,.536,.99,.44)
   add(.08*l3,.321,.99)
   add(.03*l3,0)
   tube(14,profile)
 }
 const c=flex
 tube(18,[
   [17,19,4,0,0],[19,25,6,14,12,.2,.73],
   [25,36,8,17,14,.24,.65],[32,46,10,15.4,14,.23,.59],
   [39,55,12,12,12,.23,.55,.98],[44,63,14,11.95,11.3,.17,.5,.95],
   [49-c,73,16+c*2,10.35,10.2,.09+.13*c,.41,.99],
   [53-2*c,82,17+c*3,10.1,10,.1+.12*c,.34,.95],
   [55-3*c,87,17+c*3.5,10,9.8,-.04+.16*c,.24,.96],
   [57-4*c,94,16.6+c*5,9.5,9.7,-.08+.19*c,.21,1,.88,.76],
   [58-5*c,101,16+c*6.3,8.85,9,-.12+.24*c,.18,1,.88,.93],
   [59-6*c,106,15.5+c*7,6.7,6.5,-.13+.23*c,.16,.98,.92,.64],
   [59.3-6*c,108,15.4+c*7.2,4.15,4,-.13+.23*c,.16],
   [59.7-6*c,109.6,15+c*7.4,0,0]
 ])
 const g=new T.BufferGeometry()
 g.setAttribute('position',new T.Float32BufferAttribute(xyz,3))
 g.setAttribute('color',new T.Float32BufferAttribute(colors,3))
 g.setIndex(triangles)
 g.computeVertexNormals()
 return g
}

export function hands(body,name){
 let src
 body.traverse(m=>{if(m.isSkinnedMesh&&m.material.name.startsWith('Skin_'))src=m})
 if(!src)throw Error('Missing skin for hand rig')
 uncuff(src)
 const host=name==='woman',finish=src.material.clone()
 finish.vertexColors=true
 const digits=[1,-1].map(side=>{
   const hand=body.getObjectByName('Hand_'+(side===1?'L':'R'))
   const g=shape(hand,side,host?.000913:.001,0)
   const closed=shape(hand,side,host?.000913:.001,1)
   g.morphAttributes.position=[closed.attributes.position]
   g.morphAttributes.normal=[closed.attributes.normal]
   const fingers=new T.Mesh(g,finish)
   fingers.name=side===1?'Left fingers':'Right fingers'
   fingers.receiveShadow=true;fingers.layers.enable(2)
   // Slight wrist extension keeps the coordinator's fingertips clear of
   // the trouser leg through the aisle turn. The local thumb axis is +Z.
   if(!host)fingers.rotation.z=side*.049
   hand.add(fingers)
   return fingers.morphTargetInfluences
 })
 return (t,info)=>{
   const phase=(info.phase||0)*2*PI,walk=info.weight||0
   const release=sat((info.welcome||0)+.52*(info.talk||0))
   for(let i=0;i<2;i++){
     const active=(info.greeter??host)?i===1:i===0
     const rest=.73+(i===0?.048:-.021)+walk*(.13+.057*sin(phase+i*PI))
     digits[i][0]=active?rest*(1-.97*release):rest
   }
 }
}
