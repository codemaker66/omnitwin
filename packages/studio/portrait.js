// The two CC BY Venviewer rehearsal figures use a common equirectangular
// facial chart. Work in its original 1024 x 512 coordinates for both heads.
// The detailed patch remains on the original skeleton in bind space. It
// follows the mixer, including neck weights around the underside of the jaw.
import * as T from './vendor/three.module.js'
const {sin,cos,abs,min,max,sqrt,exp,PI}=Math
const clamp=x=>min(1,max(0,x))
const smooth=x=>{x=clamp(x);return x*x*(3-2*x)}
const bell=x=>exp(-x*x)
const patch=(x,y)=>exp(-x*x-y*y)
const mix=(a,b,t)=>a+t*(b-a)
const unit=(x,y)=>{let v=Math.imul(x,19349663)^Math.imul(y,73856093);v=Math.imul(v^(v>>>16),0x7feb352d);return ((v^(v>>>15))>>>0)/4294967296}
const lip=x=>376+1.54*bell((x-14)/10)-3.65*(x/55)**2+.8*bell(x/6)
const brow=(x,w)=>221+(w?2:0)+5.4*((x-71)/38)**2-1.35*cos(.083*(x-79))
const eye=x=>255-1.75*(x-62)/30
const spread=x=>max(0,1-((x-62)/30)**2)
const WIDTH=512
// Allocate most of the samples to the face, with a coarser nape.
const chart=x=>Math.sign(x)*(abs(x)<144?abs(x)*4/3:192+(abs(x)-144)*64/368)
const fromChart=i=>Math.sign(i)*(abs(i)<192?abs(i)*.75:144+(abs(i)-192)*368/64)
function texture(data,srgb){
 const map=new T.DataTexture(data,WIDTH,512)
 map.wrapS=T.ClampToEdgeWrapping;map.wrapT=T.ClampToEdgeWrapping
 map.generateMipmaps=true;map.minFilter=T.LinearMipmapLinearFilter
 map.magFilter=T.LinearFilter;map.flipY=false
 if(srgb)map.colorSpace=T.SRGBColorSpace
 map.needsUpdate=true
 return map
}

function paint(mat,w){
 const pigment=new Uint8Array(WIDTH*512*4),oil=new Uint8Array(pigment.length)
 const under=w?[113,71,53]:[223,168,134],mouth=w?[128,60,61]:[184,106,92]
 const fur=w?[43,25,22]:[73,43,30]
 const eyes=[]
 for(let j=0;j<512;j++)for(let i=0;i<WIDTH;i++){
   const f=4*(i+j*WIDTH),u=fromChart(i-255.5),x=abs(u),y=j+.5,sign=Math.sign(u)
   const speck=unit(i,j)-.5,grain=sin(x*.13+sin(y*.7))*sin(y*.073+sin(.72*u))
   const tone=(1+.055*speck+.012*grain)
   let r=under[0]*tone,g=under[1]*tone,b=under[2]*tone
   let gloss=.61+.08*speck
   if(x<175&&y>90&&y<480){
     const cheek=patch((x-93)/40,(y-308)/33)
     const orbit=patch((x-65)/40,(y-250)/22)
     const bridge=patch(x/22,(y-285)/58)
     const nose=patch(x/33,(y-325)/21)
     const muzzle=patch((x-28)/70,(y-402)/49)
     const sideburn=patch((x-145)/21,(y-286)/110)
     const fold=patch((x-(38+.47*(y-335)))/6,(y-363)/32)
     const bags=patch((x-63)/28,(y-(278-((x-60)/12)**2))/6)
     const browShade=patch((x-59)/34,(y-234)/16)
     const highlight=.027*bridge+.051*cheek+.034*nose+.02*patch(x/45,(y-423)/25)
     const depth=.105*orbit+.069*fold+.063*bags+.088*browShade+
         (w?.021:.087)*muzzle+.115*sideburn+.104*patch(x/28,(y-397)/5.3)
     const warmth=(w?.061:.041)*(cheek+nose+.64*orbit)
     const shadow=1-depth+highlight
     r*=shadow+warmth;g*=shadow-warmth*.67;b*=shadow-warmth*.45
     gloss-=.117*bridge+.07*nose+.056*cheek
     // Nostril and alar crease shapes follow the height field.
     const groove=patch((x-24+.43*(y-334))/10.3,(y-335-.11*(x-22))/3.9)
     const crease=patch((x-35+.047*(y-331)**2)/3.2,(y-331)/12)
     const noseShade=1-.73*groove-.184*crease-.13*patch(x/28,(y-340)/6)
     r*=noseShade;g*=noseShade;b*=noseShade
     // Broken, individually tapered strokes at the eyebrows.
     if(y>195&&y<245&&x>19&&x<118){
       const path=brow(x,w),progress=(x-27)/77
       const hair=smooth(progress*6)*smooth((1-progress)*3.55)
       const height=(w?4.8:6.4)*(.63+.56*(1-progress))
       const striation=sin(x*2.8+sign*.4+(.8+progress*2)*(y-path))
       const coverage=hair*smooth(1.47-abs(y-path+.9*striation)/height)*(.89+.09*speck+.08*striation)
       r=mix(r,fur[0],coverage);g=mix(g,fur[1],coverage);b=mix(b,fur[2],coverage)
     }
     if(x<65&&abs(y-376)<31){
       const d=y-lip(x)
       const mask=clamp(1-(x/55)**1.83)
       const width=(d<0?(w?12.9:10.8)+1.39*bell((x-13)/8)-1.6*bell(x/6):w?15.2:12.4)
       const edge=smooth((width*mask**.73-abs(d)+1.2)/3.6)*smooth((56-x)/4)
       const crease=patch((x-51)/6,d/3)
       const inside=smooth(1.67-abs(d)/(.7+.65*mask))*smooth((56-x)/7)
       const shine=1+.057*speck+.09*sin(d*.245)+.09*patch(x/21,(d-6)/3)-.064*bell(d/4)
       r=mix(r,mouth[0]*shine,edge);g=mix(g,mouth[1]*shine,edge);b=mix(b,mouth[2]*shine,edge)
       r=mix(r,56,inside);g=mix(g,21,inside);b=mix(b,25,inside)
       r*=1-.18*crease;g*=1-.22*crease;b*=1-.22*crease
       gloss=mix(gloss,.445+.08*speck-.027*sin(d*.17),edge)
     }
     if(x>28&&x<98&&y>232&&y<271){
       const s=spread(x),line=eye(x)
       eyes.push({f,r,g,b,gloss,x,y,sign,dy:y-line,s,shell:s**.78,span:s**.7})
     }
   }
   pigment[f]=min(r,255);pigment[f+1]=min(g,255);pigment[f+2]=min(b,255);pigment[f+3]=255
   oil[f]=oil[f+1]=oil[f+2]=gloss*255;oil[f+3]=255
 }
 const map=texture(pigment,true),rough=texture(oil,false)
 mat.map=map;mat.roughness=1;mat.roughnessMap=rough
 let cached=-1
 return function look(lid,lateral,vertical){
   // Hold between saccades, without uploading two new maps on every frame.
   lid=Math.round(lid*30)/30;lateral=Math.round(lateral*3)/3;vertical=Math.round(vertical*3)/3
   const key=lid*30+(lateral*3+64)*32+(vertical*3+32)*4096
   if(key===cached)return
   cached=key
   for(const p of eyes){
     const {f,x,y,sign,dy,s,shell,span}=p
     let {r,g,b,gloss}=p
     const bottom=dy-8*shell
     const top=dy+10.8*span-lid*(10.8*span+8*shell)
     const edge=min(top,-bottom)
     if(s>0.001){
       const coverage=smooth(edge+.58)*(1-lid**8)
       const dx=(x-61)*sign-lateral,dist=y-254-vertical
       const rr=sqrt(dx*dx+dist*dist)
       const sclera=.97-.32*bell(top/4)-.12*bell(bottom/3)-.12*(1-s)
       const iris=smooth((13.2-rr)*.96)
       const inner=smooth(7-rr)
       const glint=patch((dx+4)/1.54,(dist+4)/1.48)+.38*patch((dx-5)/1.1,(dist-3)/.9)
       const detail=.083*sin(Math.atan2(dist,dx)*39+sin(2.4*rr))
       const hazel=(.94-.36*bell((rr-12)/2)+detail+.15*dist/10)*sclera
       r=mix(r,min(255,mix(mix(219*sclera,(w?79:102)*hazel,iris),23,inner)+glint*263),coverage)
       g=mix(g,min(255,mix(mix(204*sclera,(w?51:78)*hazel,iris),18,inner)+glint*264),coverage)
       b=mix(b,min(255,mix(mix(187*sclera,(w?41:54)*hazel,iris),19,inner)+glint*264),coverage)
       gloss=mix(gloss,.143-.018*iris,coverage)
       const lash=(w?.9:.82)*bell(top/(w?1.63:1.35))*smooth(s*5)
       const fold=.22*bell((top+(5+2*s)*(1-lid*.46))/1.37)*s
       const bottomLid=.22*bell(bottom/1.43)*s
       const transmission=1-fold-bottomLid
       r=mix(r*transmission,38,lash);g=mix(g*transmission,22,lash);b=mix(b*transmission,19,lash)
       const wet=bell((bottom-1.6)/1.14)*s*(1-lid)
       gloss=mix(gloss,.22,wet)
       r+=wet*14;g+=wet*8;b+=wet*7
     }
     pigment[f]=min(r,255);pigment[f+1]=min(g,255);pigment[f+2]=min(b,255)
     oil[f]=oil[f+1]=oil[f+2]=gloss*255
   }
   map.needsUpdate=rough.needsUpdate=true
 }
}

// The original chart has 49 longitudinal samples and 33 latitude lines.
// Adaptively refine the expressive portion and retain the source neck seam.
function buildFace(face,w){
 const src=face.geometry,{uv,position,skinIndex,skinWeight}=src.attributes
 const heights=Array.from(new Set(Array.from({length:uv.count},(_,i)=>uv.getY(i)*512))).sort((a,b)=>a-b)
 if(heights.length!==33||uv.count!==49*33)return false
 const grid=new Int32Array(49*33)
 for(let i=0;i<uv.count;i++)grid[Math.round(uv.getX(i)*48)+49*heights.indexOf(uv.getY(i)*512)]=i
 const weight=f=>[-.5*f*(1-f)**2,1+f*f*(1.5*f-2.5),f*(.5+f*(2-1.5*f)),.5*f*f*(f-1)]
 const field=[],coord=[],index=[],joints=[],weights=[]
 const blink=[],brows=[],corners=[],jaw=[]
 const axis=(len,point,count)=>{
   const knots=[]
   for(let j=0;j<len;j++)for(let s=0,n=count(j);s<n;s++)knots.push({uv:mix(point(j),point(j+1),s/n),pk:j+s/n})
   knots.push({uv:point(len),pk:len})
   return knots
 }
 const xs=axis(48,i=>(i-24)*1024/48,i=>abs(i-23.5)<5?7:abs(i-23.5)<8?2:1)
 const ys=axis(32,i=>heights[i],i=>[2,3,4,6,11,16,12,11,13,14,12,6,3,2][i-11]||1)
 const scale=w?.00093:.001
 for(const [iy,Y] of ys.entries())for(const [ix,X] of xs.entries()){
   const u=X.uv,x=abs(u),y=Y.uv
   const i=Math.floor(X.pk),j=Math.floor(Y.pk)
   const wx=weight(X.pk-i),wy=weight(Y.pk-j)
   let a=0,b=0,c=0
   for(let dy=0;dy<4;dy++)for(let dx=0;dx<4;dx++){
     const col=(i+dx-1+48)%48,row=max(0,min(32,j+dy-1))
     const from=grid[col+49*row],s=wx[dx]*wy[dy]
     a+=position.getX(from)*s;b+=position.getY(from)*s;c+=position.getZ(from)*s
   }
   const id=grid[min(48,Math.round(X.pk))+49*Math.round(Y.pk)]
   for(let k=0;k<4;k++){joints.push(skinIndex.getComponent(id,k));weights.push(skinWeight.getComponent(id,k))}
   const dy=y-eye(x),mouthY=y-lip(x)
   const orbit=patch((x-63)/38,dy/30),plump=patch((x-84)/52,(y-307)/36)
   const eyeShell=patch((x-62)/23,dy/15)
   const lid=spread(x)**.74
   const lashes=bell((dy+10.8*lid)/3.47)*lid
   const corner=patch((x-50)/19,mouthY/14)
   const bow=patch((x-68)/48,(y-brow(x,w))/17)
   // All relief is expressed in mm. Support the outer orbit, recess the inner
   // one, then roll the cornea and upper lid onto this continuous surface.
   const eyes=2.4*bow-3.14*orbit+4.51*eyeShell+.94*lashes+.58*bell((dy-9*lid)/4)*lid
   const cheeks=4.2*plump+1.7*patch((x-124)/37,(y-248)/39)
   const nostril=patch((x-22)/8,(y-335-.11*(x-22))/4)
   const nose=2.35*patch(x/20,(y-319)/15)+1.38*patch(x/18,(y-294)/25)+1.9*patch(x/33,(y-350)/13)+
      2.86*patch((x-27)/12,(y-328)/11)-2.32*nostril-1.09*patch((x-37)/6,(y-330)/13)-
      .76*patch(x/6,(y-353)/11)
   const lipVolume=bell(x/42)*(1.74*bell((mouthY+6)/5.3)+2.01*bell((mouthY-7)/5.5)-.88*bell(mouthY/2.2))
   const chin=(w?10.5:12.9)*patch(x/74,(y-438)/39)-1.28*patch(x/22,(y-398)/9)+5.2*patch((x-70)/48,(y-437)/37)
   const bridge=-5.1*patch(x/21,(y-250)/35)-1.2*patch(x/55,(y-176)/52)-2.35*patch(x/39,(y-207)/27)
   const jowl=patch((x-123)/93,(y-445)/53)
   const plane=smooth((y-437)/68)*smooth((369-x)/130)
   b+=scale*((w?11:14)*plane+1.32*jowl)
   const shape=patch((x-93)/51,(y-421)/54)
   a+=Math.sign(u)*scale*(shape*(w?3.8:5.6)+jowl*(w?1.8:4.7))
   c+=scale*(eyes+cheeks+nose+lipVolume-corner+chin+bridge)
   field.push(a,b,c);coord.push(.5+chart(u)/WIDTH,y/512)
   blink.push(0,-scale*1.54*bell((dy+7)/9)*lid,scale*(-.9*lashes+.67*eyeShell))
   brows.push(0,scale*3*bow,scale*.72*bow)
   corners.push(Math.sign(u)*scale*1.16*corner,scale*(3*corner+1.16*plump),scale*(.86*plump-.72*corner))
   const lower=smooth((mouthY+2)/4)*bell(x/72)*smooth((492-y)/44)
   jaw.push(0,-scale*4.53*lower,scale*(-1.08*lower-.7*patch(x/36,mouthY/5)))
   if(ix&&iy){
     const v=iy*xs.length+ix
     if(iy!==1)index.push(v-xs.length-1,v,v-xs.length)
     if(iy!==ys.length-1)index.push(v-xs.length-1,v-1,v)
   }
 }
 // The outermost samples of each pole have no incident triangles.
 for(const k of [xs.length*(ys.length-1),xs.length-1]){
   for(const buffer of [field,blink,brows,corners,jaw])buffer.splice(k*3,3)
   for(const buffer of [weights,joints])buffer.splice(k*4,4)
   coord.splice(k*2,2)
   for(let i=0;i<index.length;i++)if(index[i]>k)index[i]--
 }
 const g=new T.BufferGeometry()
 g.setAttribute('position',new T.Float32BufferAttribute(field,3))
 g.setAttribute('uv',new T.Float32BufferAttribute(coord,2))
 g.setAttribute('skinIndex',new T.Uint16BufferAttribute(joints,4))
 g.setAttribute('skinWeight',new T.Float32BufferAttribute(weights,4))
 g.setIndex(index);g.computeVertexNormals()
 g.morphAttributes.normal=[]
 g.morphAttributes.position=[blink,brows,corners,jaw].map((points,i)=>{
   const pos=new T.Float32BufferAttribute(points,3)
   pos.name=['Lids','BrowLift','Cheeks','JawOpen'][i]
   const alt=new T.BufferGeometry()
   alt.setAttribute('position',new T.Float32BufferAttribute(points.map((p,j)=>field[j]+p),3))
   alt.setIndex(index);alt.computeVertexNormals()
   const n=alt.attributes.normal
   for(let j=0;j<n.array.length;j++)n.array[j]-=g.attributes.normal.array[j]
   g.morphAttributes.normal.push(n)
   return pos
 })
 g.morphTargetsRelative=true
 g.computeBoundingSphere()
 face.geometry=g;face.updateMorphTargets()
 return true
}

// Narrow the trunk between the shirt and the jaw. The GLBs share bind
// weights, but have different collar elevations. Do not touch the ears.
function neckline(skin,w){
 const g=skin.geometry.clone(),{position:p,skinIndex:j}=g.attributes
 const base=w?1.44:1.527
 for(let i=0;i<p.count;i++){
   const x=p.getX(i),y=p.getY(i),z=p.getZ(i)
   if(j.getX(i)===4&&abs(x)>.064){
     // The small paired ear shells share this skin mesh.
     const h=y-(w?1.558:1.669),d=z+.0005
     p.setXYZ(i,x-Math.sign(x)*.0024*patch(h/.018,d/.008),y-.1*h,z-.15*d-.19*h)
     continue
   }
   if(y<=base||y>=base+.174||abs(x)>.065)continue
   const taper=smooth((y-base)/.058)
   p.setXYZ(i,x*(1-.257*taper),y,z-(z+.023)*.275*taper)
 }
 g.computeVertexNormals()
 skin.geometry=g
}

// Dress the original cap in a swept part and small overlapping swept locks.
// Each ribbon follows the actual bind-space scalp, with a tapered crown
// and tips. The comb's tributaries carry the underlying UV fibre pattern.
function groom(hair,w){
 const base=hair.geometry
 const {position:p,normal:n,uv,skinIndex:joint,skinWeight:weight}=base.attributes
 if(p.count!==(w?1087:735))return
 const P=[],N=[],U=[],J=[],W=[],C=[],I=Array.from(base.index.array)
 const A=[],B=[]
 const V=T.Vector3
 for(let i=0;i<p.count;i++){
   const point=new V().fromBufferAttribute(p,i),axis=new V().fromBufferAttribute(n,i)
   const a=uv.getX(i),s=uv.getY(i)
   if(i<735){
     const t=(i<30?(i<2?0:Math.floor(i/2)):i%15)/14
     const peak=bell((a+.75)/1.45)
     const part=bell((a-.89)/.18)
     const body=(.004+.005*peak-.003*part)*sin(PI*t)**1.25
     point.addScaledVector(axis,body)
     point.x-=.009*peak*sin(t*PI)
     if(w&&abs(a)>1.7)point.y+=.002*cos(a*7)*t*t
     A.push({point,axis,a,s})
   }else{
     const tail=clamp((s-3.33)/5)
     const tuft=.0031*cos(11*a+.92*sin(5*tail))
     point.x*=1+.083*sin(tail*PI)-.205*tail**4
     const y=.014*tail**4*(.64+.23*cos(5*a)+.15*sin(7*a))
     point.y+=y
     point.z+=tuft-.014*tail*tail
     point.x+=tuft*Math.sign(a)
     B.push({point,axis,a,s})
   }
   P.push(point.x,point.y,point.z);N.push(axis.x,axis.y,axis.z)
   U.push(a,s)
   for(let k=0;k<4;k++){J.push(joint.getComponent(i,k));W.push(weight.getComponent(i,k))}
   const shade=.72+.057*cos(11*a+sin(s))
   C.push(shade,shade,shade)
 }
 for(const parts of [A,B])parts.sort((a,b)=>a.a-b.a||a.s-b.s)
 const sample=(u,v)=>{
   u=max(.001,min(47.999,u));v=max(.001,min(13.999,v))
   const i=Math.floor(u),j=Math.floor(v),k=i*15+j
   const interp=key=>A[k][key].clone().lerp(A[k+1][key],v-j).lerp(
     A[k+15][key].clone().lerp(A[k+16][key],v-j),u-i)
   return {centre:interp('point'),axis:interp('axis').normalize()}
 }
 function lock(points,width,shade,id,length,wisp=false){
   const count=points.length
   const sides=wisp?[-1,1]:[-1,-.52,.11,.62,1]
   for(let j=0;j<count;j++){
     const f=j/(count-1),{centre,axis}=points[j]
     const tangent=points[min(count-1,j+1)].centre.clone().sub(points[max(0,j-1)].centre).normalize()
     const bitangent=tangent.clone().cross(axis).normalize()
     for(let q=0;q<sides.length;q++){
       const s=sides[q],tip=.025+.975*sin(PI*f)**.49
       const r=width*tip
       const point=centre.clone().addScaledVector(bitangent,r*s).addScaledVector(axis,(1-s*s)*r*.38)
       const normal=bitangent.clone().multiplyScalar(s*.78).add(axis).normalize()
       const depth=clamp(((w?1.59:1.75)-point.y)*7)
       P.push(point.x,point.y,point.z);N.push(normal.x,normal.y,normal.z)
       U.push(id*.182+s*width*14,f*length)
       J.push(4,3,0,0);W.push(1-(w?.47:0)*depth*depth,(w?.47:0)*depth*depth,0,0)
       const ind=P.length/3-1
       const glow=shade*(.76+.23*tip+.16*(1-abs(s)))
       C.push(glow,glow,glow)
       if(q&&j)I.push(ind-sides.length-1,ind-sides.length,ind,ind-sides.length-1,ind,ind-1)
     }
   }
 }
 const roots=w?112:103
 for(let id=0;id<roots;id++){
   const start=(id+.5+unit(id,3)*.36)*48/roots
   const peak=bell((start-21)/7.3),rand=unit(id,1)
   const curl=(w?.41:.72)+.31*unit(id,2)
   const loft=.001+peak*(w?.0033:.0055)+.002*rand
   const path=[]
   const part=start<28.7?-1:1
   const flow=sin(min(1,abs(start-28.7)/20)*PI)
   for(let j=0;j<=14;j++){
     const f=j/14
     const u=start+part*flow*curl*(w?4:6)*sin(PI*f)-peak*f*3.7
     const v=14*(1-f*.92)
     const {centre,axis}=sample(u,v)
     const root=.001+.0028*peak*unit(id,4)
     centre.y-=root*bell(f/.15)
     centre.addScaledVector(axis,loft*sin(f*PI)**.63+.0011-.007*bell((f-1)/.17))
     path.push({centre,axis})
   }
   lock(path,.004+.002*rand,.78+.53*unit(id,6),id,2)
   const fly=path.map(({centre,axis},i)=>{
     const p=centre.clone()
     p.x+=.0016*cos(id*12+i*.38)
     p.y-=.0015*bell(i/2)
     p.addScaledVector(axis,.0012+.0011*sin(id*3+i*.54))
     return {centre:p,axis}
   })
   lock(fly,.00028,.97+.58*unit(id,8),id+3,2,true)
 }
 // Finish the bob with a broken, inward turning edge.
 if(w)for(let id=0;id<88;id++){
   const side=id<44?-1:1,q=(id%44+.13)/44
   const raw=side<0?15-15*q:16+15*q
   const u=Math.floor(raw),path=[]
   for(let j=0;j<=10;j++){
     const a=B[u*11+j],b=B[(u+1)*11+j]
     const f=j/10
     const centre=a.point.clone().lerp(b.point,raw-u)
     const axis=new V(centre.x,0,centre.z-.01).normalize()
     centre.addScaledVector(axis,.0038+.0027*cos(6*f+id))
     centre.x+=side*.0038*sin(1.2*PI*f+.65*cos(id))
     centre.y-=.011*f**4*(.36+unit(id,11))
     centre.z+=.0045*sin(4.9*f+id*.25)
     path.push({centre,axis})
   }
   lock(path,.0048+.003*unit(id,21),.72+.6*unit(id,2),id,4.5)
 }
 const g=new T.BufferGeometry()
 for(const [key,buf,dim]of [['position',P,3],['normal',N,3],['uv',U,2],['color',C,3],['skinIndex',J,4],['skinWeight',W,4]]){
   g.setAttribute(key,key==='skinIndex'?new T.Uint16BufferAttribute(buf,dim):new T.Float32BufferAttribute(buf,dim))
 }
 g.setIndex(I);g.computeBoundingSphere()
 hair.geometry=g
 hair.material.vertexColors=true
 hair.material.side=T.DoubleSide
 hair.material.roughness=.53
}

function breeze(hair,w){
 const g=hair.geometry,{position:p}=g.attributes,first=w?1.576:1.77
 const swing=[],lift=[]
 for(let i=0;i<p.count;i++){
   const x=p.getX(i),y=p.getY(i),z=p.getZ(i)
   const len=w?clamp((first-y)/.124)**2:.18*clamp((first-y)/.14)
   const lock=1+.16*cos(187*x+96*z)
   swing.push(.009*len*lock,0,.001*len)
   lift.push(0,.002*len*lock,-.005*len*lock)
 }
 g.morphAttributes.position=[swing,lift].map((points,i)=>{
   const attr=new T.Float32BufferAttribute(points,3);attr.name=i?'Follow':'Swing';return attr
 })
 g.morphTargetsRelative=true;hair.updateMorphTargets()
 return (wind,rise)=>{hair.morphTargetInfluences[0]=wind;hair.morphTargetInfluences[1]=rise}
}

export function portrait(body,name){
 let face,hair,skin
 const w=name==='woman'
 body.traverse(o=>{
   if(!o.isSkinnedMesh)return
   if(o.material.name.startsWith('Skin_'))skin=o
   if(o.material.name.startsWith('Face_'))face=o
   if(o.material.name.startsWith('Hair_'))hair=o
 })
 if(!face||!buildFace(face,w))return ()=>{}
 if(skin)neckline(skin,w)
 if(hair)groom(hair,w)
 const look=paint(face.material,w)
 const move=hair?breeze(hair,w):()=>{}
 const seed=w?.34:2.185
 const pulse=u=>smooth(u/.076)*smooth((.239-u)/.147)
 function update(clock,{speed=0,talk=0,gaze=0,turn=0,phase=0,duration=0}={}){
   const t=clock+seed
   const a=(t%13.73+13.73)%13.73
   const seam=duration>1?smooth((clock-duration+1.2)/1.2):0
   const loop=f=>mix(f(t),f(t-duration),seam)
   const blink=(1-seam)*max(pulse(a-2.31),pulse(a-6.09),pulse(a-6.54)*.68,pulse(a-11.84))
   const pupil=loop(x=>.65*sin(x*3.24)+.48*sin(x*1.57))
   const activity=clamp(talk),pace=clamp(speed/1.25)
   const smile=.31+.17*loop(x=>sin(.9*x))+.184*activity
   const speech=loop(x=>.42+.32*sin(23*x)+.17*sin(33.5*x)+.09*sin(41.7*x))
   const morph=face.morphTargetInfluences
   morph[0]=blink;morph[1]=.125+.088*loop(x=>sin(2.7*x))+activity*(.07+.47*speech)
   morph[2]=smile;morph[3]=activity*speech
   look(blink,max(-5,min(5,3.63*gaze+pupil)),loop(x=>.59*sin(1.3*x)+.37*sin(2.97*x)))
   const stride=2*PI*phase
   move(.34*Math.tanh(turn)+.38*pace*sin(stride-.73)+.076*loop(x=>sin(1.52*x)),.44*pace*sin(2*stride-.5)+.095*loop(x=>cos(1.76*x)))
 }
 update(0)
 return update
}
