// The camera, compressed banquet batches, reflections and glass must sample
// one instant. A negative time is the original still pose, including exports.
export const candleTime={value:-1}
export const candleUniforms={candleTime}
const pref='vv:trades-hall:candle-motion'
const valid=value=>['auto','gentle','off'].includes(value)

export function candleControl(select,automatic,query,reduced,refresh){
 let choice=query.get('candle')
 if(!valid(choice))try{choice=localStorage.getItem(pref)}catch{}
 select.value=valid(choice)?choice:'auto'
 function sync(){automatic.textContent=reduced()?'Auto · steady':'Auto · gentle'}
 sync()
 select.onchange=()=>{
   try{localStorage.setItem(pref,select.value)}catch{}
   sync();refresh()
 }
 return {sync,enabled:()=>select.value==='gentle'||select.value==='auto'&&!reduced()}
}

// Idle only for an evening table close enough to resolve individual cups.
// Test the wick positions, including off-centre lenses and rotated tables.
// No extra lights, shadow refreshes, camera motion or reflection updates.
export function candleClock(T){
 const p=new T.Vector3()
 const wick=new T.Vector3()
 let seconds=0
 return (enabled,tables,camera,height,elapsed)=>{
   candleTime.value=-1
   if(!enabled||!tables?.length)return false
   const size=.043*height*camera.projectionMatrix.elements[5]
   for(const table of tables){
     if(!table.visible||!table.userData.wicks?.length)continue
     table.updateWorldMatrix(true,false)
     for(const [x,z] of table.userData.wicks){
       wick.set(x,table.userData.wicks.length>2?.85:.83,z)
       p.copy(wick).applyMatrix4(table.matrixWorld).applyMatrix4(camera.matrixWorldInverse)
       if(p.z>=-camera.near||size<8*-p.z)continue
       p.applyMatrix4(camera.projectionMatrix)
       if(Math.abs(p.x)>1.08||Math.abs(p.y)>1.08||Math.abs(p.z)>1.)continue
       // Each frequency below completes an integer number of cycles in
       // 128 s. Wrap exactly to avoid precision loss over a long session.
       seconds=(seconds+Math.min(.1,elapsed))%128
       candleTime.value=seconds
       return true
     }
   }
   return false
 }
}

export const candleGLSL=`
uniform float candleTime;
// The world centre, unlike gl_InstanceID, survives per-pass culling and
// batching. A continuous phase also avoids popping when moving furniture.
float wickPhase(vec2 centre){return dot(centre,vec2(1.17,1.83));}
float wickIndex(vec3 q){
 return mod(floor((atan(q.x+1.e-6,q.z)-.39)*.95492966+.5),6.);
}
// xyz = tip displacement in metres, w = signed change in radiant power.
// The slow draft and shorter, irregular ripples never snap frame to frame.
vec4 wickMotion(float phase,float wick){
 if(candleTime<0.)return vec4(0.);
 vec4 cycles=vec4(47.,109.,211.,331.)+wick*vec4(6.,-7.,17.,-19.);
 vec4 wave=sin(cycles*(candleTime*.0490873852)
        +phase*vec4(1.,-.68,1.91,.37)+wick*vec4(2.43,1.72,-.91,3.8));
 float warmth=dot(wave,vec4(.026,.051,.031,.012));
 return vec4(.0019*wave.x+.0007*wave.z,.021*warmth,
             .0014*wave.y+.0006*wave.w,warmth);
}
`
