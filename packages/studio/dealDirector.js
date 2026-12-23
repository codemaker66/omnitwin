import * as T from './vendor/three.module.js'
import {clip,aisle,dealBeats,sat,smooth,lerp} from './dealPlan.js'
import {fanSeats,restSeats} from './dealSeats.js'
import {floorInk} from './dealInk.js'
import {setDealLook,setDealCue} from './finish.js'
import {dealSound} from './dealSound.js'

const resting=new T.Quaternion(),centre=new T.Vector3(),destination=new T.Vector3()
function compose(cam,show,t,w,h){
  // The walk lens is set first by Studio on every frame. Blend back to
  // that exact lens, down to its aspect correction and user-set focal length.
  const finish=smooth((t-5.69)/2.08)
  if(finish===1)return
  const [,,z,,,aim]=show.pose,last=show.beats.at(-1)
  const hero=smooth((t-1.78)/.86)*(1-smooth((t-2.69)/.57))
  const crane=smooth((t-2.76)/1.38)
  const hit=t-3.19
  const settling=hit>0?Math.sin(27*hit)*Math.exp(-9*hit):0
  const lower=smooth((t-4.23)/1.71)
  const side=last.side,sign=last.sign
  const push=smooth(t/2.62)
  cam.aspect=w/h
  resting.copy(cam.quaternion);destination.copy(cam.position)
  cam.position.set(sign*(-9.68+.54*push-.48*crane),1.77+.26*push+crane*1.19-lower*.86-.114*settling,
    z-.23*side+.19*side*push-.12*hero*side+.22*side*crane)
  centre.set(.12*sign,.19+.82*hero-.92*crane+1.02*lower+.11*settling,aim+.12*side+hero*side*.29+.20*crane*side)
  cam.lookAt(centre)
  cam.quaternion.slerp(resting,finish)
  cam.position.lerp(destination,finish)
  cam.fov=lerp(Math.min(94,(60+hero*3+crane*9-7*lower)*Math.sqrt(Math.max(.78,1.778*h/w))),cam.fov,finish)
  cam.updateProjectionMatrix();cam.updateMatrixWorld(true)
}

export function roomDeal(grand,redraw){
  let show=null,retained=false,held=null
  function restore(){
    if(!show)return
    for(const entry of show.beats){
      const table=grand.tables[entry.index]
      if(!table)continue
      table.scale.set(1,1,1);table.visible=true
      table.userData.chairSignal.set(100,0,-1)
      table.userData.reveal.x=100;table.userData.reveal.y=0
      table.position.set(entry.x,grand.floor+.004+entry.y,entry.z)
      table.rotation.set(0,entry.angle,0)
      for(const child of table.children){
        if(child.name==='Crystal'||child.name==='Place cards'||child.name==='Card contact')child.visible=true
      }
      restSeats(table)
    }
    setDealCue(1)
    const finished=show
    show=null
    finished.sound?.stop()
    for(const o of finished.beats){o.glint=0;o.edge=o.top}
    // Only candle glows survive the reveal. Theatre rows and empty
    // stages need no transparent instance buffer on the closing frame.
    if(grand.tables.some(t=>t.userData.wicks?.length)){
      held=finished.ink
      held.draw(finished.beats,clip,finished.pose[2])
    }else finished.ink.dispose()
    finished.close()
    redraw()
  }
  function exit(){restore();held?.dispose();held=null;retained=false;setDealLook(0)}
  function begin({close,manual=false,sound=false,reduced=false}){
    exit()
    const layout=grand.layout
    if(!layout?.length||layout.length!==grand.tables?.length)return false
    retained=true
    setDealLook(1)
    if(reduced) {close();redraw();return true}
    const beats=dealBeats(layout)
    const take={beats,layout,pose:aisle(layout),manual,close,time:0,
      first:true,sound:null,ink:floorInk(grand,beats)}
    show=take
    if(sound)take.sound=dealSound(beats)
    redraw()
    return true
  }
  function apply(cam,w,h,dt){
    if(!show)return
    if(show.layout!==grand.layout){exit();return}
    if(!show.manual&&!show.first&&!document.hidden)show.time+=Math.min(dt,.12)
    show.first=false
    const t=show.time
    if(t>=clip){restore();return}
    compose(cam,show,t,w,h)
    for(const o of show.beats){
      const table=grand.tables[o.index]
      const age=t-o.build
      table.visible=age>0
      // Reveal the actual geometry with a world-space cut. Crystal and
      // name tags have their own shaders and follow the table at its rim.
      const k=sat(age/.84)
      o.edge=o.rise*(1-Math.pow(1-k,1.76))
      const warm=t-6.17-.79*o.wave
      o.glint=Math.exp(-warm*warm*36)+(o.hero?.97:.63)*Math.exp(-Math.pow((t-5.69)*10,2))
      const reveal=table.userData.reveal
      reveal.x=age>=.84?Math.max(o.y+o.rise+.28,9):o.y+.004+o.edge
      reveal.y=o.glint
      table.userData.chairSignal.set(reveal.x,o.glint*.45,-1)
      if(!table.visible)continue
      for(const child of table.children){
        if(child.name==='Crystal'||child.name==='Place cards'||child.name==='Card contact')
          child.visible=o.edge>=o.top
      }
      const fan=sat((t-o.fanStart)/.94)
      fanSeats(table,fan,o.side)
    }
    show.ink.draw(show.beats,t,show.pose[2])
    setDealCue(.1+.9*smooth((t-5.82)/1.32))
    show.sound?.tick(t)
  }
  return {begin,apply,exit,skip:restore,
    get running(){return !!show},
    get playing(){return !!show&&!show.manual&&!document.hidden},
    get retained(){return retained},
    get time(){return show?.time??clip},
    get beats(){return show?.beats},
    seek(t){if(!show?.manual||!Number.isFinite(t))return false;show.time=Math.max(0,t);redraw();return true}}
}
