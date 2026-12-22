// Stair 5, details mounted on the surveyed stone and the joinery in entry.js.
// Native sweeps 076 (landing), 081 (windows, stone) and 082 (oak and clock).
// Heights are absolute planner metres. No change to the measured flight solids.
const P=Math.PI, K=[-1,1], walnut=0x542d1e, umber=0x3b1c13, oak=0x995425, edge=0xae6937, gold=0xc79551, bright=0xf4d28c
const map=k=>'stair8-'+k+'.png'
export function stairDetail(T,b,d){
 if(d.id!=='stairs')return
 const box=(x,y,z,w,h,t,col,m='wood',a=0)=>b.box([x,y,z],[w,h,t],col,m,a)
 const rod=(p,q,r,col,m='wood',s=8,end=r)=>b.rod(p,q,r,col,m,s,end)
 const rim=(x,y,z,r,t,col,mat='wood',n=20)=>{
   const g=new T.TorusGeometry(r,t,5,n).rotateX(P*.5).translate(x,y,z)
   b.geo(g,col,mat)
 }
 b.wall(0,0)
 b.image([-.015,-.042,7.214],1.629,.998,map('griffins'),0,0xffefda,-P/2)
 // Rocking ogee, dark non-slip inlay and small borders on the straight steps.
 // The split runs have narrower edge bands, stopped against their oak strings.
 const flight=(lo,hi,stops,Y,dir,black)=>{
   const m=(hi+lo)/2,w=hi-lo
   for(let i=0;i<Y.length;i++){
     const z=stops[i],y=Y[i],next=stops[i+1],L=Math.abs(z-next),v=(z+next)/2
     const lead=z-.016*dir
     if(z>5.45){
     rod([lo+.002,y-.011,lead],[hi-.002,y-.011,lead],.0116,0xe7b779,'brass',10)
     box(m,y-.029,lead,w-.005,.008,.012,0x795436,'darkmetal')
     }
     box(m,y+.003,z+.056*dir,w-.008,.006,.019,0x293138,'darkmetal')
     box(m,y+.003,z+.068*dir,w-.005,.004,.005,0xcaa269,'brass')
     if(L<.46){
       b.image([m,y+.0018,v+dir*.028],w-2*black-.004,L-.076,map('stone'),0,0xffefdc,-P/2)
     }
     if(!black||z<5.45)continue
     for(const k of K){
       const x=m+k*(w-black)*.5
       box(x,y-.001,v+dir*.031,black,.009,L-.073,0x262b2d,'stone')
       box(x,y-.075,z-.001*dir,black,.099,.005,0x302c2b,'stone')
       box(x,y+.002,z+.014*dir,black,.011,.069,0x2d2f30,'darkmetal')
     }
   }
 }
 flight(-1.385,1.445,[5.443,5.71,5.988,6.27,7.66],[-3.455,-3.312,-3.173,-3.025],1,.069)
 flight(-1.215,1.185,[7.66,7.938,8.217,8.493,8.772,9.053,9.336,9.615,9.865,11.713],
   [-2.894,-2.754,-2.615,-2.473,-2.336,-2.183,-2.038,-1.895,-1.745],1,.174)
 for(const s of K){
   const c=s>0?1.185:-1.215,x=s>0?2.945:-2.995
   flight(Math.min(x,c),Math.max(x,c),[9.865,9.548,9.268,8.989,8.713,8.432,8.153],[-.897,-.756,-.603,-.461,-.318,-.179],-1,0)
 }
 // Folded leaves in the crossover, glazed on one side in a rectangular grid,
 // on the other with an elliptical light and a lozenge in its upper rail.
 for(const s of K){
   const pivot=s>0?1.185:-1.215,x=pivot+s*.096
   const a=s*.126,co=Math.cos(a),si=Math.sin(a)
   const pos=(u,h,v=0)=>[x+s*u*co+v*si,h-3.025,7.596-s*u*si+v*co]
   const bar=(u,h,t,w,d,g,c=oak,m='wood')=>b.box(pos(u,h,t),[w,d,g],c,m,a)
   const lead=(u,y,v,h,t,r,c,m='wood')=>rod(pos(u,y,t),pos(v,h,t),r,c,m)
   const bead=(u,h,w,j,size,t,c)=>{
     for(const k of K){
       bar(u+k*(w-size)*.5,h,t,size,j,.02,c)
       bar(u,h+k*(j-size)*.5,t,w-size*2,size,.021,c,'oak')
     }
   }
   // A narrow threshold bears the parked leaf at the open side passage.
   box(x+s*.635,-3.11,7.529,.949,.175,.297,0x85512c,'oak')
   box(x+s*.631,-3.018,7.394,.952,.014,.021,gold,'brass')
   box(x,-1.676,7.652,.162,2.698,.186,walnut)
   box(x-s*.069,-1.673,7.564,.058,2.703,.085,0x673e24)
   for(const k of K)bar(.579+k*.519,1.3,0,.117,2.564,.073,0x78431e)
   for(const [h,H]of [[.115,.188],[.912,.222],[1.995,.089],[2.53,.104]])
     bar(.579,h,0,.928,H,.074,oak,'oak')
   bar(.579,.503,0,.931,.626,.049,0x72411c)
   b.image(pos(.579,.509,-.027),.677,.345,map('walnut'),a+P,0xe9c593)
   for(const k of K){
     bead(.579,.509,.891,.564,.059,k*.033,0x8a4e20)
     bead(.579,.509,.796,.458,.016,k*.043,edge)
     bead(.579,.509,.696,.367,.01,k*.034,0xb67238)
     bar(.579,.913,k*.038,.914,.039,.018,0x562812,'oak')
     bar(.579,.967,k*.04,.91,.015,.013,edge,'oak')
   }
   for(const h of [.31,1.246,2.228]){
     rod(pos(.01,h-.086),pos(.01,h+.086),.021,gold,'brass',9)
     bar(.055,h,-.043,.083,.119,.011,0xa26538,'brass')
   }
   bar(.579,2.26,0,.928,.443,.011,0x887f68,'ceramic')
   if(s===1){
     bar(.579,1.488,0,.925,.94,.012,0x807a66,'ceramic')
     for(const k of K){
       bar(.579+k*.154,1.488,0,.029,.94,.055,0x673c22)
       bar(.579,1.488+k*.154,0,.928,.024,.057,walnut,'oak')
       bar(.579,2.26+k*.112,0,.542,.022,.061,walnut,'oak')
       bar(.579+k*.264,2.26,0,.025,.231,.064,walnut)
       bar(.579+k*.366,2.26,0,.201,.024,.056,walnut,'oak')
     }
   }else{
     bar(.579,1.488,0,.921,.945,.047,0x81451f)
     for(const k of K){
       for(const [rx,ry,r,c]of [[.393,.449,.026,walnut],[.371,.432,.023,edge],[.321,.382,.012,0x632e16],[.304,.365,.007,gold]]){
         let g=new T.TorusGeometry(1,r/.38,6,42).scale(rx,ry,.38).rotateY(a)
         b.geo(g.translate(...pos(.579,1.488,k*.039)),c,c===gold?'brass':'wood')
       }
       const g=new T.CircleGeometry(1,44).scale(.321,.388,1).rotateY(a+(k===1?0:P))
       b.geo(g.translate(...pos(.579,1.488,k*.032)),0x423426,'ceramic')
       for(const t of K){
         bar(.579+t*.104,1.488,k*.046,.015,.685,.016,0x6e4724)
         bar(.579,1.488+t*.121,k*.045,.594,.018,.019,0x673412)
         lead(.579,2.26+k*.212,.579+t*.291,2.26,0,.019,walnut)
       }
       bar(.579+k*.377,2.26,0,.177,.025,.063,walnut,'oak')
     }
   }
   // End stiles, return mouldings and brasses on the central rake.
   for(const [w,d,z,c] of [[.21,.11,7.701,walnut],[.184,.049,7.628,0x633218],[.11,.019,7.596,0x824625]]){
     box(pivot+s*.001,-1.662,z,w,2.669,d,c)
   }
   for(const [h,c] of [[-.412,walnut],[-.489,0x693719],[-.514,0x8c5128]]){
     box(pivot,h,7.72,.256,.057,.257,c,'oak')
   }
   const line=(z0,z1,t,y1,y2,r,c,m='oak')=>rod([pivot-s*t,y1,z0],[pivot-s*t,y2,z1],r,c,m)
   for(const [offset,r,c] of [[0,.064,0x704021],[.067,.024,0xa56a3d],[.098,.014,0x4b2717]]){
     line(7.667,9.849,.012,-2.871+offset,-1.659+offset,r,c)
   }
   for(const z of [7.908,8.299,8.727,9.193]){
     const bot=-2.837+(z-7.66)*.556,top=-.24-Math.max(0,z-8.066)*.507
     const width=z<8?.329:.357
     for(const h of [-.669,-1.397,-2.144]){
       if(h<bot+.3||h>top-.295)continue
       for(const k of K)line(z-width/2,z+width/2,.006,h+k*.013,h+k*.013,.012,k===1?0x481e10:edge)
     }
   }
   for(const z of [7.71,8.35,9.08,9.86]){
     const h=-2.158+(z-7.71)*.533
     const xf=pivot-s*.115
     rod([xf,h-.047,z],[pivot+s*.051,h-.145,z],.014,gold,'brass')
     rod([pivot+s*.022,h-.145,z],[pivot-s*.009,h-.145,z],.049,bright,'brass',10)
   }
 }

 // Spiral lower barrels on the turned walnut spindles. The slight difference
 // between the two radii catches light as the eye moves along the return.
 function spindles(x,z,y,dx,dz,dy,count){
   for(let i=1;i<=count;i++){
     const f=i/(count+1),a=x+f*dx,o=z+f*dz,h=y+f*dy
     for(const [v,R] of [[.126,.045],[.279,.041],[.551,.038],[.636,.031]]){
       rod([a,h+v-.009,o],[a,h+v+.008,o],R,0x47261b,'wood',9,.96*R)
     }
     const pts=[],idx=[]
     for(let j=0;j<=4;j++)for(let k=0;k<16;k++){
       const r=k%2===0?.044:.038,t=k*P/8+j*.236
       pts.push(a+r*Math.sin(t),h+.131+j*.035,o+r*Math.cos(t))
       if(j===4)continue
       const n=j*16+k,q=j*16+(k+1)%16
       idx.push(n,q,n+16,q,q+16,n+16)
     }
     const g=new T.BufferGeometry()
     g.setAttribute('position',new T.Float32BufferAttribute(pts,3))
     g.setIndex(idx)
     b.geo(g,0x572a16,'wood')
   }
 }
 spindles(-1.215,8.065,-.045,2.4,0,0,13)
 for(const s of K){
   const x=s>0?1.185:-1.215,z=9.865
   spindles(x,8.065,-.045,0,1.8,-.949,11)
   // The lantern shafts have a square panel below a fluted drum, and a
   // second fluted neck immediately below their opal bowl.
   box(x,-1.335,z,.265,.809,.259,walnut)
   box(x,-1.664,z,.339,.178,.337,0x4d291a)
   for(const [h,v,c]of [[-1.57,.311,0x865133],[-1.542,.28,0x411d0b],[-.957,.313,0x673a27],[-.922,.344,0x815238]])
     box(x,h,z,v,.038,v,c,'oak')
   for(const k of K){
     for(const t of K){
       box(x+k*.103,-1.24,z+t*.131,.019,.563,.016,0x74432c)
       box(x+k*.134,-1.24,z+t*.099,.017,.567,.019,0x713d29)
     }
   }
   for(const [h,r,w,c]of [[-.87,.139,.02,0x48251c],[-.83,.136,.017,0x824525],[-.42,.13,.017,0x7b3920],[-.386,.123,.013,0x4e281a],[-.19,.14,.01,0x7b4c28],[-.084,.154,.012,0x673519],[.071,.131,.009,0x4c241a],[.431,.104,.014,0x6c381c],[.49,.089,.01,0x6d4024],[.701,.097,.013,0x3c1d15],[.769,.109,.013,0x6e3b23],[1.226,.039,.006,gold],[1.407,.047,.008,gold],[1.528,.153,.009,0x4e2b18]]){
     rim(x,h,z,r,w,c,c===gold?'brass':'wood',16)
   }
   rod([x,-.858,z],[x,-.401,z],.124,0x512b1e,'wood',24)
   for(let i=0;i<20;i++){
     const a=i*P/10,q=Math.cos(a),v=Math.sin(a)
     rod([x+q*.124,-.819,z+v*.124],[x+q*.124,-.415,z+v*.124],.011,0x754124,'wood',6)
     rod([x+q*.03,1.202,z+v*.03],[x+q*.032,1.398,z+v*.032],.0041,gold,'brass',5)
     b.ball([x+q*.1,.338,z+v*.1],[.017,.066,.017],0x683a24,'wood',6)
     b.ball([x+q*.108,-.301,z+v*.108],[.019,.028,.019],0x74452b,'wood',6)
   }
   // Bracket return from the segmented handrail to the wall and the
   // curved brass return around the inside of each lantern pedestal.
   for(const [h,zz]of [[.78,8.08],[.362,8.81],[.001,9.53],[-.18,9.9]]){
     const X=s>0?2.945:-2.995
     rod([X-s*.088,h-.041,zz],[X-s*.082,h-.107,zz],.012,bright,'brass')
     rod([X-s*.082,h-.107,zz],[X-s*.025,h-.12,zz],.013,gold,'brass')
     rod([X-s*.032,h-.12,zz],[X-s*.049,h-.12,zz],.04,gold,'brass',10)
   }
   const arc=[]
   for(let i=0;i<=21;i++){
     const t=i*P/21
     arc.push([x-s*.254*Math.cos(t),-.98+i*.0405,z+.494*Math.sin(t)])
   }
   arc.unshift([x-s*.115,-.981,9.86])
   arc.push([x+s*.254,-.003,9.653])
   b.path(arc,.017,0xe5b36b,'brass',9)
   for(const i of [4,11,19])rod([x,arc[i][1]-.073,z],arc[i],.011,gold,'brass')
 }
 // Original leaded panels in the south arch and the heraldic hanging visible
 // through the reeded glass of the internal gallery. Each reveal has its own
 // solid transom so the photographed details stay behind the timber frame.
 for(const s of K){
   const X=s>0?2.945:-2.995
   const bar=(u,h,t,w,g,d,c,m='oak')=>box(X-s*t,h,9.774+s*u,d,g,w,c,m)
   const pic=(u,h,t,w,g,id)=>b.image([X-s*t,h,9.774+s*u],w,g,map(id),-s*P/2)
   b.wall(s,0)
   if(s===1){
     pic(0,2.497,-.17,2.386,2.179,'heraldry')
     pic(0,4.264,-.171,2.384,1.336,'sheaf')
     for(const q of K){
       for(const u of [.368,.429,1.151]){
         bar(q*u,2.518,-.104,.016,2.15,.022,0x77401f,'wood')
         if(u<1)bar(q*u,4.167,-.107,.016,1.115,.02,0x724020,'wood')
       }
     }
     bar(0,3.972,-.164,2.296,.009,.012,0x5e492e,'darkmetal')
     for(const [h,w,d,c] of [[3.524,.032,.126,0x4f2612],[3.565,.014,.135,0xbd7f44],[3.593,.021,.142,0x6a3a28],[3.658,.022,.161,0x8f562c]]){
       bar(0,h,-.022,2.392,w,d,c)
     }
   }else{
     for(let i=0;i<3;i++){
       for(let j=0;j<2;j++)pic((i-1)*.78,j===0?3.109:2.579,-.145,.732,j===0?.478:.529,'gallery'+i+j)
     }
     for(const q of K){
       const u=q*.391
       bar(u,3.519,.093,.24,.179,.127,0x61351e)
       bar(u,3.541,.155,.191,.042,.044,0x9b622e)
       bar(u,3.585,.154,.218,.049,.083,0x734125)
       b.ball([X+.165,3.483,9.774-u],[.03,.043,.043],0x301b13,'wood',10)
       for(const t of K)b.ball([X+.12,3.325,9.774-u+t*.066],[.033,.036,.044],0x492418,'wood',8)
     }
   }
   for(let i=0;i<80;i++)bar((i-39.5)*.0295,s===1?3.609:3.531,s===1?.045:.109,.019,.031,.021,0x94552e)
   for(const y of [1.051,1.246])bar(0,y,.082,3.814,.009,.017,0xa4653d)
 }
 // The clock case and the two brass closers over the doors to the rear.
 b.wall(0,1)
 const x=-.025,z=11.713,h=1.789
 const dial=new T.CircleGeometry(.235,54).rotateY(P).translate(x,h,z-.192)
 // Retain the face at its full native resolution within the circular bezel.
 b.add(dial,0xffffff,'plaster',null,map('roman'))
 for(const [r,w,c]of [[.233,.006,0x77462a],[.243,.005,0xf6ca7e],[.278,.009,0x804c28]]){
   b.geo(new T.TorusGeometry(r,w,6,48).translate(x,h,z-.202),c,c===0xf6ca7e?'brass':'wood')
 }
 for(const s of K){
   for(let i=0;i<5;i++){
     const u=x+s*(.392+i*.019)
     rod([u,1.519,z-.164],[u,1.961-i*.028,z-.164],.009,0x6d3b24,'wood',6)
   }
   box(x+s*.549,.506,z-.095,.233,.054,.054,0xbb8c4d,'brass')
   rod([x+s*.641,.549,z-.111],[x+s*.19,.641,z-.107],.012,0xb99255,'brass')
   box(x+s*.254,.625,z-.069,.147,.035,.081,0x8d6c45,'brass')
   for(const q of K){
     const u=x+s*.376+q*.283
     rod([u,-.886,z-.08],[u,.019,z-.08],.005,0x694124,'wood',6)
     rod([u,-1.611,z-.105],[u,-1.612,z-.114],.009,0x85532e,'brass',7)
   }
 }
 b.wall(0,0)
}

