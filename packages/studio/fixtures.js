// Trades Hall luminaires, in the unseparated survey frame. Positions and
// half extents are in metres. wall is the outward layer of the owning mesh,
// while n is the aiming direction. Lumens and Kelvin are visual estimates,
// not on-site photometry, dimming limits or a schedule of control circuits.
// Each multi-arm chandelier stays a single control. A zero-size cove denotes
// panel-only ceiling fill where the cutaway has no physical ceiling.
const down=[0,-1,0],X=[1,0],x=[-1,0],Z=[0,1],z=[0,-1]
const slant=[.999844149,-.017654294]
function lamp(name,kind,p,r,wall,lumens,kelvin,n,initial){
  n??=[-wall[0],0,-wall[1]]
  const length=Math.hypot(...n)
  return {name,kind,p,r,n:n.map(c=>c/length),lumens,kelvin,
          ...(wall?{wall}:{}),...(initial===0?{initial}:{} )}
}
const pendant=(name,p,r,lm,K=2700)=>lamp(name,'pendant',p,r,null,lm,K,down)
const sconce=(name,p,r,wall,lm,K=2700,n,initial)=>lamp(name,'wall',p,r,wall,lm,K,n,initial)
const strip=(name,p,r,wall,lm,K=2700)=>lamp(name,'cove',p,r,wall,lm,K)
const ceiling=(name,p,lm,K)=>lamp(name,'cove',p,[0,0,0],null,lm,K,down)
const reception=[
  ...[
    [-11.063,7.563,x],[-11.063,11.063,x],[-11.959,14.313,x],[-11.959,16.963,x],
    [-2.5871,17.6147,slant],[-2.6586,13.5653,slant],[-4.075,11.663,slant],
    [-4.075,8.763,slant],[-6.605,6.593,z]
  ].map(([u,v,wall],i)=>sconce('Wall light '+(i+1),[u,-.914,v],
     i===8?[.107,.145,.08]:[.08,.145,.107],wall,650)),
  strip('Entrance cove',[-7.569,-.776,6.3165],[3.627,.008,.186],z,1890),
  strip('Long cove 1',[-11.175,-.776,9.341],[.024,.008,2.882],x,1540),
  strip('Window cove 1',[-11.9625,-.776,15.492],[.130,.008,3.03],x,1570),
  strip('Window cove 2',[-2.511,-.776,15.58],[.075,.008,2.94],slant,1560),
  strip('Long cove 2',[-3.963,-.776,9.407],[.024,.008,3.276],slant,1720),
  strip('Display cabinet 1',[-8.36,-1.617,5.482],[1.126,.55,.014],z,480,2600),
  strip('Display cabinet 2',[-5.205,-1.638,5.482],[.87,.567,.014],z,320,2600),
  ceiling('Ceiling downlights',[-7.265,.137,12.325],10800,3000),
  strip('Side cove 1',[-11.084,-.776,12.3435],[.795,.008,.164],x,435),
  strip('Side cove 2',[-3.263,-.776,12.662],[.722,.008,.021],slant,370)
]
function gallery(north){
  const wall=north?x:X, opposite=north?X:x
  const v=north?[4.727,1.236,-1.741,-5.12]:[-4.882,-1.418,1.471,5.001]
  return [
    ...v.map((q,i)=>sconce('Wall light '+(i+1),[north?-10.6032:10.597,9.535,q],
      [north?.042:.052,.055,north?.205:.275],wall,730,2900,undefined,!north&&i<2?0:1)),
    ...[-1,0,1].map((q,i)=>sconce('Bay downlight '+(i+1),
       [north?(q?-6.231:-6.063):(q?6.226:6.058),north?9.9405:9.9205,
        north?-.1485+q:.019-q],[.061,.018,.061],opposite,355,3200,down,north?1:0)),
    ceiling(north?'Ceiling panels':'Ceiling lights',
      [north?-8.9:8.65,north?10.28:10.30,north?-.30:.05],north?12300:8900,north?3900:3500)
  ]
}
export const fixtures={
  'grand-hall':[
    // Keep the first five in the same order as craft/lights.js mounts.
    pendant('Centre chandelier',[-.014,4.533,-.006],[.96,.55,.96],5700),
    pendant('Chandelier 2',[-6.649,4.028,-2.755],[.716,.465,.716],3000),
    pendant('Chandelier 3',[-6.673,4.082,2.634],[.716,.465,.716],3000),
    pendant('Chandelier 4',[6.655,4.133,-2.695],[.716,.465,.716],3000),
    pendant('Chandelier 5',[6.659,4.111,2.627],[.755,.465,.755],3000),
    strip('Window frieze',[-.025,4.25,-5.2635],[7.55,.021,.015],z,2480),
    strip('Gallery frieze',[0,4.25,5.2635],[10.55,.021,.015],Z,3460),
    strip('End frieze 1',[-10.536,4.25,0],[.015,.021,5.28],x,1740),
    strip('End frieze 2',[10.536,4.25,0],[.015,.021,5.28],X,1740)
  ],
  saloon:[
    pendant('Chandelier 1',[10.877,4.188,9.871],[.746,.734,.746],4850),
    pendant('Chandelier 2',[10.901,4.208,15.132],[.746,.734,.746],4850),
    ...[[10.83,3.445,6.63,z],[14.402,3.408,9.935,X],[14.402,3.44,12.593,X],
        [14.402,3.377,15.194,X],[12.171,3.508,18.427,Z],[9.572,3.517,18.427,Z]]
      .map(([u,h,v,wall],i)=>sconce('Hood light '+(i+1),[u,h,v],
          wall===X?[.063,.023,.09]:[.09,.023,.063],wall,425))
  ],
  reception,
  'robert-adam':[
    pendant('Chandelier 1',[4.279,-1.094,.130],[.263,.274,.263],4200),
    pendant('Chandelier 2',[8.807,-1.142,.115],[.327,.35,.327],4800),
    pendant('Chandelier 3',[13.281,-1.123,.124],[.263,.274,.263],4200)
  ],
  north:gallery(true),south:gallery(false),
  foyer:[
    ...[-2.699,.005,2.708].map((u,i)=>pendant('Lantern '+(i+1),[.015,-.9425,u],[.113,.199,.113],880,2900)),
    strip('Entry cove 1',[-1.6035,-.956,0],[.033,.014,5.36],x,1680),
    strip('Entry cove 2',[1.6045,-.956,0],[.033,.014,5.335],X,1680),
    ...[[-2.337,1.239],[-.85,.485],[1.109,.468]].map(([u,w],i)=>
       strip('Display case '+(i+1),[1.755,-1.574,u],[.079,.014,w/2],X,230)),
    ...[-.2533,.4908].map((u,i)=>sconce('Door downlight '+(i+1),[2.102,-1.55,u],[.038,.013,.038],X,190,3000,down))
  ],
  stairs:[
    ...[-1.215,1.185].map((u,i)=>sconce('Landing globe '+(i+1),[u,1.711,9.865],[.216,.202,.216],null,960,2800,down)),
    sconce('Passage bowl 1',[-2.88,2.834,7.19],[.207,.16,.238],x,790),
    sconce('Passage bowl 2',[2.83,2.834,7.19],[.207,.16,.238],X,790),
    sconce('Crest lamp',[-.025,3.341,6.767],[.046,.061,.045],z,180)
  ],
  lady:[
    pendant('Chandelier',[-4.216,4.08,16.309],[.368,.302,.368],4800),
    sconce('Table lamp 1',[-6.081,2.685,17.623],[.15,.106,.15],x,390,2600),
    sconce('Table lamp 2',[-2.555,2.573,15.502],[.157,.112,.157],X,390,2600),
    sconce('Floor uplighter',[-2.664,2.97,16.529],[.149,.072,.149],X,760,2700,[0,1,0])
  ],
  deacon:[
    pendant('Chandelier',[-12.131,3.87,15.54],[.368,.302,.368],4800),
    ...[13.578,17.152].map((u,i)=>sconce('Wall light '+(i+1),[-14.7935,3.8605,u],[.093,.066,.177],x,610)),
    sconce('Floor lamp',[-14.618,2.652,18.087],[.203,.257,.203],x,670,2600),
    sconce('Window lamp 1',[-13.426,2.421,18.465],[.099,.072,.099],Z,290,2600),
    sconce('Window lamp 2',[-11.136,2.421,18.465],[.099,.072,.099],Z,290,2600),
    sconce('Table lamp',[-10.016,2.614,18.168],[.124,.089,.124],X,365,2600)
  ]
}

