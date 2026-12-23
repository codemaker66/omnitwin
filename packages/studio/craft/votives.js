// A continuous pressed-glass shell. Only the studio requests this
// density. Radius, height and the amplitude of the 30 vertical flutes.
export function enableGlass(){turned=true}
let turned=false
function nightLight(T,b,x,z,top){
 function turn(path,material,colour,n=96){
   const position=[],indices=[]
   let prev
   for(const [r,y,f=0,tilt=0] of path){
     const row=[]
     for(let i=0;i<(r?n:1);i++){
       const a=i*2*Math.PI/n
       const q=r+f*(.55*Math.cos(30*a)+.083*Math.cos(60*a))
       row.push(position.length/3)
       position.push(x+q*Math.sin(a)+tilt*.63,top+y,z+q*Math.cos(a)+tilt*.78)
     }
     if(prev)for(let i=0;i<n;i++){
       const p=prev[i%prev.length],h=prev[(i+1)%prev.length],a=row[i%row.length],c=row[(i+1)%row.length]
       if(p!==h)indices.push(p,h,a)
       if(a!==c)indices.push(h,c,a)
     }
     prev=row
   }
   const g=new T.BufferGeometry()
   g.setAttribute('position',new T.Float32BufferAttribute(position,3))
   g.setIndex(indices)
   g.computeVertexNormals()
   b.geo(g,colour,material)
 }
 turn([[0,0],[.037,0],[.0393,.00052],[.03991,.0014],[.03991,.0025],
    [.0394,.00311],[.0386,.00356],[.0385,.0051],[.039,.00539],
    [.03945,.00609],[.0393,.00723],[.0381,.00772],[0,.00772]],'brass',0xb58b54)
 turn([[.0376,.00751],[.0381,.0081],[.03883,.0092,.0007],[.039,.0106,.00198],
   [.0393,.014,.0022],[.0428,.071,.0022],[.04296,.0762,.0018],[.0428,.0778,.00059],
   [.04262,.079],[.04238,.0798],[.04189,.08023],[.04084,.08032],[.03997,.07981],
   [.0397,.0785],[.0396,.075],[.03545,.012],[.0349,.009],[.0348,.00751],[.0376,.00751]],
   'alabaster',0xffce92,240)
 turn([[.0427,.0778],[.04294,.0782],[.04287,.07892],[.0425,.07906]],'brass',0xe0b779,112)
 turn([[.03474,.00756],[.0383,.066],[.03826,.06833],[.03784,.06867],[.0358,.06815],
    [.03,.067],[.0202,.0655],[.0186,.0653],[.01762,.06513],[.01045,.06508],[.0023,.06513],
    [0,.06534]],'ceramic',0xffe9bb)
 turn([[.00088,.065],[.00113,.067],[.00111,.075],[.00097,.083,.0,.00033],
   [.00082,.089,0,.00082],[0,.0898,0,.0011]],'wood',0x2c1710,12)
 turn([[0,.081],[.0021,.0819],[.0034,.0832],[.00431,.0861],[.00458,.0901],
    [.00439,.09352,0,.0002],[.00385,.0978,0,.0006],[.00283,.1024,0,.001],
    [.00156,.1065,0,.0017],[.00077,.1102,0,.00275],[0,.1133,0,.00374]],'light',0xffcf82,32)
}
// Use the same local emitters for the glasswork and its moving reflections.
export const standardWicks=Array.from({length:6},(_,i)=>{
 const a=i*Math.PI/3+.39
 return [.385*Math.sin(a),.385*Math.cos(a)]
})
export function votives(T,b,wicks=standardWicks,top=.76){
 for(const [x,z] of wicks){
  if(turned){nightLight(T,b,x,z,top);continue}
  const at=(y,t=0,r=0)=>[x+r*Math.sin(t),top+y,z+r*Math.cos(t)]
  b.rod(at(0),at(.009),.041,0xaa7534,'brass',32)
  b.rod(at(.009),at(.077),.038,0xffbd68,'alabaster',32,.043)
  for(let n=0;n<30;n++){
   const t=n*Math.PI/15
   b.rod(at(.01,t,.0376),at(.077,t,.0426),.0017,0xedbf7c,'brass',5)
  }
  b.rod(at(.077),at(.079),.0431,0xffd086,'brass',32)
  b.rod(at(.079),at(.08),.0386,0xffeba4,'alabaster',32)
  b.rod(at(.08),at(.089),.0014,0x512d12,'wood',7)
  b.ball(at(.098),[.005,.012,.005],0xffcd77,'light',10)
  b.rod(at(.10),at(.116,.5,.003),.004,0xffae42,'light',7,.00045)
 }
}
