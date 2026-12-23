// Two venue staff rehearsing a handover. One deterministic performance
// for playback, scrubbing, offline film frames and native photographs.
import * as T from './vendor/three.module.js'
import {GLTFLoader} from './vendor/GLTFLoader.js'
import {file,ease} from './atelier.js'
import {practicalUniforms} from './transport.js'
import {capsuleShade} from './capsuleShade.js'
import {footwork} from './footwork.js'
import {hands} from './hands.js'
import {tailoring} from './tailoring.js'
import {portrait} from './portrait.js'
import {acting} from './acting.js'
import {castLight} from './castLight.js'
import {retarget,walkingCut} from './wardrobe.js'
import {clearAisle} from './blocking.js'

function load(name,d,loadModel,asset,partner){
 const {scene:body,animations}=asset
 const root=new T.Group()
 root.userData.actor=name
 root.name=name==='woman'?'Host':'Coordinator'
 root.add(body)
 const mixer=new T.AnimationMixer(body)
 const performance=clips=>({
   clips:['Idle','Walk'].map(n=>mixer.clipAction(T.AnimationClip.findByName(clips,n)).setEffectiveWeight(0).play()),
   feet:footwork(body,clips)
 })
 const own=performance(animations),other=performance(retarget(partner,asset))
 const perform=acting(body,name)
 const face=portrait(body,name),dress=tailoring(body,name),fingers=hands(body,name)
 const light=loadModel?null:castLight(d)
 const colours=new Map()
 let sole
 body.traverse(o=>{
   if(!o.isMesh)return
   if(o.isSkinnedMesh)o.frustumCulled=false
   o.receiveShadow=true
   o.layers.enable(2)
   const m=o.material
   if(m.name.startsWith('Sole'))sole=o
   if(colours.has(m))return
   light?.apply(m)
   if(m.color)colours.set(m,m.color.clone())
   if(m.map)m.map.anisotropy=8
 })
 const shade=loadModel?null:capsuleShade(root,sole,d)
 const cut=name==='woman'?walkingCut(body):null
 let current,previous=-1,role=name
 const sample=t=>current.sample(role,t)
 function pose(route,t,eye,ambient,swap){
   const next=swap?(name==='woman'?'man':'woman'):name
   if(next!==role){
      cut?.(swap)
      role=next
      previous=-1
      root.name=role==='woman'?'Host':'Coordinator'
      for(const clip of (swap?own:other).clips)clip.setEffectiveWeight(0)
   }
   const p=route.sample(role,t)
   root.visible=!eye||Math.hypot(eye.x-p.x,eye.z-p.z)>.62
   if(!root.visible)return
   if(ambient)light?.tune(ambient)
   if(ambient)for(const [m,base] of colours)m.color.copy(base).multiplyScalar(ambient.reflectance)
   if(current!==route||t!==previous){
     current=route
     previous=t
     const {clips:[idle,walk],feet:legs}=swap?other:own
     const g=legs.gait(t,sample)
     const info={...p,greeter:role==='woman',phase:g.phase,duration:route.duration}
     root.position.set(p.x,0,p.z)
     root.rotation.y=p.yaw
     body.position.set(0,0,0)
     perform.reset()
     // Idle breath cycles span an integral number of repetitions.
     const breathe=idle.getClip().duration
     idle.time=((t/route.duration*Math.max(1,Math.round(route.duration/breathe))+
       (name==='woman'?.41:.09))%1)*breathe
     walk.time=g.time
     idle.setEffectiveWeight(1-g.weight)
     walk.setEffectiveWeight(g.weight)
     mixer.update(0)
     root.updateWorldMatrix(true,true)
     legs.solve(g)
     body.updateWorldMatrix(true,true)
     perform(t,info)
     fingers(t,info)
     dress(t,info)
     face(t,info)
     root.updateMatrixWorld(true)
   }
   if(shade&&ambient){
     shade.soleHeight()
     shade.update(0,ambient.dusk,ambient.weather,ambient.levels)
   }
 }
 return {root,pose}
}

async function company(d,loadModel){
 const group=new T.Group()
 group.name='Scale rehearsal'
 // The sole control includes a 5 mm contact margin. Remove it at the
 // room boundary so the visible tread actually touches the survey floor.
 group.position.y=d.floor-.005
 const names=['woman','man']
 const pair=await Promise.all(names.map(name=>loadModel?loadModel(name):
    new GLTFLoader().loadAsync(file('business-'+name+'.glb'))))
 const people=names.map((name,i)=>load(name,d,loadModel,pair[i],pair[1-i]))
 for(const actor of people)group.add(actor.root)
 function place(route,t,eye,ambient,swap=false){
   group.updateWorldMatrix(true,false)
   for(const actor of people)actor.pose(route,t,eye,ambient,swap)
 }
 return {group,place}
}

// Node owns the loader for embedded GLB images. No DOM or light probes
// are used on this path. The lighting of a pose comes from Cycles alone.
export async function castSession(d,loadModel,swap=false){
 const route=clearAisle(d)
 if(!route)return null
 const {group,place}=await company(d,loadModel)
 function seek(clock,eye){
   const local=(clock%route.duration+route.duration)%route.duration
   place(route,local,eye,undefined,swap)
   return group
 }
 return {seek,group,route}
}
export async function snapshotStaff(d,clock,dusk,weather,loadModel,eye,swap=false){
 const cast=await castSession(d,loadModel,swap)
 return cast?cast.seek(clock,eye):null
}

export function rehearsal(d){
 let lastReduced=false,manual=false,ready,cast,wanted=false,playing=false,swapped=false,clock=0,rate=1,key='',route=null,observer,revision=0
 const report=()=>observer?.(status())
 function status(){
   return {enabled:wanted&&!!cast,available:!!route,swapped,clock,duration:route?.duration??0,
      cue:route?.label(clock)??'No clear stretch of aisle',playing,rate}
 }
 function align(){
   const layout=d.tables.map(t=>t.visible?t.position.x+','+t.position.z:'-').join('|')
   if(!route||layout!==key){
     key=layout
     route=clearAisle(d)
     clock=route?.mark.welcome??0
     if(!route)playing=false
   }
 }
 async function enable(on,reduced=false){
   const ticket=++revision
   wanted=!!on
   if(cast)cast.group.visible=false
   playing=false
   if(!wanted){report();return false}
   if(!ready)ready=company(d)
   try{
     const ensemble=await ready
     if(ticket!==revision||!wanted)return false
     if(!cast){cast=ensemble;d.form.add(cast.group)}
     key='';align()
     lastReduced=reduced;manual=false
     playing=!!route&&!reduced
     clock=playing?0:route?.mark.welcome??0
     report()
     return true
   }catch(error){
     if(ticket===revision){wanted=false;ready=null;report()}
     throw error
   }
 }
 function command(action,value){
   if(!wanted||!cast)return
   align()
   if(!route){report();return}
   if(action!=='rate')manual=true
   if(action==='swap'){swapped=!swapped;playing=false}
   if(action==='play')playing=!!value
   if(action==='rate'&&[.5,1,1.5].includes(value))rate=value
   if(action==='seek'&&Number.isFinite(value)){
     clock=Math.max(0,Math.min(value,route.duration-.00001))
     playing=false
   }
   if(action==='mark'&&Object.hasOwn(route.mark,value)){
     clock=route.mark[value];playing=false
   }
   report()
 }
 function update(dt,reduced,eye,visible=true,dusk=0,weather){
   if(!cast)return false
   const {group,place}=cast
   if(!visible||!wanted||d.t<.999||!d.form.visible||!d.root.visible){group.visible=false;return false}
   align()
   group.visible=!!route
   if(!route){report();return false}
   if(lastReduced!==reduced){
      if(reduced){playing=false;manual=false}
      else if(!manual)playing=true
      lastReduced=reduced
   }
   if(playing)clock=(clock+Math.max(0,Math.min(dt,.12))*rate)%route.duration
   const practical=practicalUniforms('grand-hall')
   const light=practical.lampHouse.value
   const reflectance=1-dusk*(.84-.84*ease(light/.78))
   place(route,clock,eye,{dusk,weather,reflectance,levels:practical.lampLevel.value},swapped)
   report()
   return playing
 }
 return {enable,update,command,status,watch(fn){observer=fn;report()},
   get enabled(){return !!cast&&wanted},
   aim(){return wanted&&route?{route,clock,swapped}:null},
   get swapped(){return wanted&&cast&&route&&swapped||false},
   get time(){return wanted&&cast&&route?clock:undefined}}
}
