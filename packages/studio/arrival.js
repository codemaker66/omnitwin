import * as T from './vendor/three.module.js'
import {arrivalLight,prepareEntrance} from './arrivalLight.js'
import {arrivalShot} from './arrivalShot.js'
import {entryDoors} from './entryDoors.js'
import {foyerPassage} from './foyerPassage.js'

import {playFlight} from './flightPlayer.js'
import {foyerVisit} from './foyerVisit.js'
import {mountWallSconces} from './sconces.js'

function controls(onExit,onSkip){
  const dlg=document.createElement('dialog')
  dlg.className='vv-arrival'
  dlg.setAttribute('aria-label','Enter Trades Hall')
  dlg.innerHTML=`<div data-foyer hidden tabindex="0" role="application" aria-label="Entrance foyer. Drag to look around. Scroll to walk. Up and down walk, left and right turn, Page Up and Page Down tilt. Home centres the view."></div>
    <div class="arrival-band">
    <button type="button" data-exit="city"><svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true"><path d="M12 4l-6 6 6 6"/></svg>Back to city</button>
    <div class="flight-actions">
    <button type="button" data-pick-rooms>Choose rooms</button>
    <button type="button" data-hold hidden aria-label="Pause" title="Pause"><svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14"/></svg></button>
    <button type="button" data-sound hidden aria-label="Turn sound on"><svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path/></svg></button>
    <button type="button" data-skip>Skip intro<svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true"><path d="M4 4l8 6-8 6zM16 4v12"/></svg></button>
    </div>
    <div class="foyer-views" hidden role="group" aria-label="Foyer viewpoints">
      <button type="button" data-vista="benches" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 13V6q7-4 14 0v7M3 11l1 6h16l1-6M5 17v3m14-3v3M4 14h16M9 8v3m3-4v4m3-3v3"/></svg>Benches</button>
      <button type="button" data-vista="ceiling" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3h8m-4 0v4m-5 4a5 5 0 0 1 10 0zm0 0q0 8 5 8t5-8m-5 8v2M4 14l-1 1m17-1 1 1M6 18l-1 2m13-2 1 2"/></svg>Ceiling</button>
      <button type="button" data-vista="stairs" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 20h6v-5h5v-5h5V5h3M3 13 14 2M5 11v4m6-10v4"/></svg>Staircase</button>
    </div></div>
    <div class="arrival-choice" hidden>
      <div aria-live="polite"><span>Trades Hall Glasgow</span><strong>Entrance foyer</strong></div>
      <div class="foyer-navigation" hidden>
       <div class="pace">
       <button type="button" data-reverse aria-label="Step back" title="Step back"><svg width="20" height="20" viewBox="0 0 24 24"><path d="M5 10l7 7 7-7"/></svg><span>Step back</span></button>
       <button type="button" data-centre title="Centre view" aria-label="Centre view"><svg width="20" height="20" viewBox="0 0 24 24"><path d="M4 10a8 8 0 1 1 1 7M4 4v6h6"/></svg></button>
       <button type="button" data-forward aria-label="Step forward" title="Step forward"><svg width="20" height="20" viewBox="0 0 24 24"><path d="M5 14l7-7 7 7"/></svg><span>Step forward</span></button>
       </div>
       <span class="walk-tip">Drag to look around</span>
      </div>
      <div class="arrival-actions"><button type="button" data-exit="room">Foyer plan</button>
      <button type="button" data-exit="building">Explore rooms</button>
      <button type="button" data-pick-rooms>Choose rooms<svg width="19" height="19" viewBox="0 0 20 20" aria-hidden="true"><path d="M2 10h15m-6-6 6 6-6 6"/></svg></button></div>
    </div>`
  const skip=dlg.querySelector('[data-skip]'),choice=dlg.querySelector('.arrival-choice')
  const status=document.querySelector('#busy .vv-activity-status')?.cloneNode(true)
  if(status){
    status.removeAttribute('id')
    status.querySelectorAll('[id]').forEach(node=>node.removeAttribute('id'))
    status.querySelector('.vv-activity-status__label').textContent='Preparing the entrance…'
    const wait=document.createElement('div')
    wait.className='arrival-preparing';wait.hidden=true
    wait.append(status);dlg.append(wait)
  }
  const loading=dlg.querySelector('.arrival-preparing')
  const back=dlg.querySelector('[data-exit="city"]')
  for(const btn of dlg.querySelectorAll('[data-exit]'))btn.onclick=()=>onExit(btn.dataset.exit)
  skip.onclick=onSkip
  dlg.oncancel=e=>{e.preventDefault();onExit('city')}
  dlg.onkeydown=e=>{
    e.stopPropagation()
    if(e.key==='Escape'){e.preventDefault();onExit('city')}
  }
  dlg.onkeyup=e=>e.stopPropagation()
  document.body.append(dlg)
  document.body.classList.add('arrival-live')
  dlg.showModal()
  back.focus({preventScroll:true})
  return {
    dialog:dlg,
    wait(v,label){
      if(!loading)return
      if(label)loading.querySelector('.vv-activity-status__label').textContent=label
      loading.hidden=!v
    },
    landed(interactive=false){
      if(loading)loading.hidden=true
      skip.hidden=true;choice.hidden=false
      dlg.querySelector('.flight-actions [data-pick-rooms]').hidden=true
      if(interactive){
        dlg.classList.remove('waiting-foyer')
        dlg.classList.add('in-foyer')
        const floor=dlg.querySelector('[data-foyer]')
        floor.hidden=false
        dlg.querySelector('.foyer-navigation').hidden=false
        dlg.querySelector('.foyer-views').hidden=false
        floor.focus({preventScroll:true})
      }else if(document.activeElement===skip||document.activeElement===dlg)choice.querySelector('[data-exit=room]').focus({preventScroll:true})
    },
    close(){
      document.body.classList.remove('arrival-live')
      dlg.close();dlg.remove()
    }
  }
}

export function canProject(){
  return location.protocol!=='file:'&&new URLSearchParams(location.search).get('flight')!=='live'
}

// Media and geometry have separate clocks. A visitor can cancel, skip,
// mute or pause even while the city and shader programs are still loading.
export function openFilm(automatic,still=false){
  let player,exit,notify,closed=false,skipped=false,ready=false
  const panel=controls(where=>exit?exit(where):close(),skip)
  const dlg=panel.dialog
  dlg.classList.add('film-visit')
  const skipButton=dlg.querySelector('[data-skip]')
  function close(){
    if(closed)return
    closed=true
    player?.dispose()
    panel.close()
  }
  function skip(){
    if(closed||skipped)return
    skipped=true
    if(!ready){
      dlg.classList.add('waiting-foyer')
      panel.wait(true)
    }
    if(document.activeElement?.matches('[data-skip],[data-sound],[data-hold]')){
      dlg.querySelector('[data-exit=city]').focus({preventScroll:true})
    }
    skipButton.hidden=true
    player?.dispose(ready&&!still)
    notify?.()
  }
  try{
    if(still)skip()
    else{
      panel.wait(true)
      dlg.querySelector('[data-sound]').hidden=false
      player=playFlight(dlg,automatic,skip)
    }
  }catch(e){close();throw e}
  return {
    get closed(){return closed},get skipped(){return skipped},
    panel,close,skip,
    bind(onExit,onSkip){exit=onExit;notify=onSkip},
    projected(){ready=true}
  }
}

// A single director owns the temporary architecture, the lens and its
// cancellation. All mutations of the survey are reversed on every exit.
export function arrival({buildUp,cam,rooms,shell,gfx,ui,redraw,reset,levels,updateSections}){
  // One pair of fitted leaves from the first exterior frame through the
  // threshold. Never rebuild the metalwork or replace the timber on click.
  let take=null,doors
  function mount(group,parts,air){
    doors=entryDoors(group,parts,air)
    doors.street()
  }
  const cast=[rooms.foyer,rooms.stairs]
  // The district is never drawn behind the automatic film. Once the
  // interior is on the GPU, link the return view separately. A quick
  // Escape stays responsive even when the driver has a cold cache.
  function warmReturn(s){
    if(!s.cold||!gfx.prepare)return
    return s.linking??=(async()=>{
      for(const root of [s.urban,shell]){
        if(take!==s)return
        await gfx.prepare(root)
      }
    })().catch(e=>console.warn('District shader warm-up',e)).finally(()=>{s.cold=false})
  }
  function leave(s,destination){
    if(s!==take||s.leaving)return
    if(destination!=='city'||!s.cold||!gfx.prepare)return finish(destination)
    s.leaving=true
    s.opening.skip()
    s.panel.dialog.classList.add('returning')
    s.panel.wait(true,'Opening Glasgow…')
    warmReturn(s).then(()=>{if(take===s)finish('city')})
  }
  function finish(destination){
    const s=take
    if(!s)return
    take=null
    if(s.opening)s.opening.close()
    else s.panel?.close()
    for(const undo of s.restore.reverse())undo()
    shell.visible=s.outside
    s.urban.visible=s.district
    gfx.gl.toneMappingExposure=s.exposure
    gfx.fit(s.bounds)
    cam.copy(s.start)
    reset()
    if(destination==='building')ui.wider('city')
    if(destination==='room')ui.enter('foyer')
  }
  function fail(s,e){
    if(take!==s)return
    console.error('Entrance sequence',e)
    finish('city')
    ui.notice('The entrance couldn’t open. You’re back outside. Please try again.')
  }
  async function prepare(s){
    const gl=gfx.gl.getContext()
    await Promise.all([prepareEntrance(gl.getParameter(gl.MAX_3D_TEXTURE_SIZE)),...cast.map(d=>d.ready?d:d.acquire())])
    if(take!==s)return
    for(const d of cast){
      const old={t:d.t,y:d.root.position.y,pad:d.pad.visible,visible:d.root.visible}
      s.restore.push(()=>{
        d.root.position.y=old.y;d.pad.visible=old.pad;d.root.visible=old.visible
        d.t=old.t;buildUp(d,d.t,Math.PI,true,false,false,false,false)
      })
      d.t=1;d.root.position.y=0;d.pad.visible=false
      buildUp(d,1,Math.PI,true,true,s.dusk>.29,false,false)
      d.root.visible=true
      d.root.updateMatrixWorld(true)
    }
    s.doors=doors
    s.restore.push(()=>doors.street())
    s.lining=foyerPassage(rooms.foyer)
    s.restore.push(()=>s.lining.dispose())
    s.restore.push(arrivalLight(cast,s.dusk,levels,gfx.contactDepth))
    // Compile into the same linear target used by the film pass, before
    // starting the shot clock. The live city frame stays on screen.
    if(gfx.prepare){
      // A short-lived root keeps the normal room warm-up cache independent
      // of these temporary materials, including on repeat visits.
      const samples=new T.Group(),seen=new Set()
      for(const root of [s.doors.left,s.doors.right,...cast.map(d=>d.root)]){
        root.traverseVisible(m=>{
          if(!m.isMesh||seen.has(m.material))return
          seen.add(m.material)
          samples.add(new T.Mesh(m.geometry,m.material))
        })
      }
      const linked=gfx.prepare(samples)
      // Divide first-use uploads across refreshes while drivers link.
      // Never warm a render target, never touch a departed visit.
      const prime=async()=>{
        if(!s.cinematic||s.skip||!gfx.gl.initTexture)return
        const maps=new Set()
        for(const m of seen){
          for(const u of Object.values(m.uniforms||{})){
            const tex=u?.value
            if(tex?.isTexture&&tex.image&&!tex.isRenderTargetTexture)maps.add(tex)
          }
        }
        // Texture submission is asynchronous. CPU call duration alone can
        // queue all the biggest uploads behind one another in the GPU process.
        // Let playback present between transfers, even on a fast CPU.
        for(const map of maps){
          if(take!==s||s.skip)return
          gfx.gl.initTexture(map)
          await new Promise(resolve=>requestAnimationFrame(resolve))
        }
      }
      await Promise.all([linked,prime()])
    }
    if(take!==s)return
    if(!s.cinematic&&s.shot.assemble&&s.urban.userData.overture){
      const base=shell.position.y
      const crown=shell.children.filter(m=>['crown','mast'].includes(m.userData.course))
        .map(m=>({m,y:m.position.y,delay:m.userData.course==='mast'?.37:0}))
      // The actual copper lantern and mast follow the sandstone. Keep the
      // foyer hidden until its envelope is up, even on a reversed command.
      const rise=(time,a,b)=>{
        const t=T.MathUtils.clamp((time-a)/(b-a),0,1)
        return t*t*t*(20+t*(-45+t*(36-t*10)))
      }
      s.prologue=t=>{
        s.urban.userData.overture(t)
        const u=t>=.9?t:8
        shell.position.y=base-19*(1-rise(u,1.25,3.35))
        for(const {m,y,delay} of crown)m.position.y=y-(delay?14:7.6)*(1-rise(u,2.22+delay,3.84+delay))
        for(const room of cast)room.root.visible=u>=3.35
      }
      s.restore.push(()=>s.prologue(0))
    }
    s.ready=true;s.last=0;s.dirty=true
    if(!s.cinematic)s.panel.wait(false)
    redraw()
  }
  function begin(urban,bounds,dusk,automatic=false,opening=null){
    if(take||!urban)return
    const s=take={start:cam.clone(),shot:arrivalShot(cam),urban,bounds,dusk,
      district:urban.visible,outside:shell.visible,exposure:gfx.gl.toneMappingExposure,
      time:0,last:0,skip:ui.reduced(),restore:[],ready:false,dirty:false,landed:false}
    try{
      s.cinematic=canProject()
      const skip=()=>{s.skip=true;redraw()}
      if(s.cinematic){
        s.opening=opening||openFilm(automatic,s.skip)
        s.panel=s.opening.panel
        s.cold=!!opening
        s.opening.bind(destination=>leave(s,destination),skip)
        s.visit=foyerVisit(s.panel.dialog,redraw,ui.reduced)
        if(s.opening.skipped)s.skip=true
      }else{
        s.panel=controls(finish,skip)
        s.panel.wait(true)
      }
      prepare(s).catch(e=>fail(s,e))
      redraw()
    }catch(e){fail(s,e)}
  }
  function frame(now,w,h){
    const s=take
    if(!s)return false
    try{
      // Accumulate presented time. A tab suspension, first shader compile
      // or a slow tile must never teleport the camera through the woodwork.
      const dt=s.last?Math.max(0,Math.min(.058,(now-s.last)*.001)):0
      s.last=now
      const stop=s.shot.duration
      s.skip ||= ui.reduced()
      if(s.leaving)return false
      if(s.skip&&!s.landed)s.opening?.skip()
      if(!s.ready)return false
      if(s.cinematic){
        const first=!s.started
        if(first){
          s.urban.visible=shell.visible=false
          gfx.fit([new T.Vector3(-3,-3.8,-7.4),new T.Vector3(3,5.9,11.8)])
          s.doors.reveal(1);s.doors.set(1);s.lining.set(1)
          gfx.look(false,false,s.dusk,false)
          gfx.gl.toneMappingExposure=s.exposure*1.055
          s.started=true
        }
        const moving=s.visit(cam,w,h,now)
        if(first||s.w!==w||s.h!==h||s.landed){
          s.w=w;s.h=h
          gfx.drawEntrance(first)
        }
        if(first){
          s.opening.projected()
          if(s.cold)requestAnimationFrame(()=>{if(take===s)warmReturn(s)})
        }
        if(s.skip&&!s.landed){
          s.landed=true
          s.panel.landed(true)
        }
        return moving
      }
      s.time=s.skip?stop:Math.min(stop,s.time+dt)
      const {r,open,axis,zoom,inside}=s.shot.at(s.time,cam,w,h)
      updateSections?.(s.dusk)
      const interior=r<-.46
      const world=s.urban.userData
      if(world.cityDir)world.cityDir.value.set(axis.x,axis.z)
      if(!interior){
        if(world.update)world.update(cam,zoom,s.dusk,false,s.shot.assemble?'street':'approach')
        else if(world.level)world.level.value=T.MathUtils.clamp((zoom-.32)*2.5,0,1)
      }
      if(s.prologue&&!s.assembled){
        s.prologue(s.time)
        // The graphic pass replaces the street lighting, so hold the
        // cached sun until the lantern is seated. No per-frame shadow redraw.
        if(!s.crownLit&&s.time>=4.22){s.crownLit=true;s.dirty=true}
        s.assembled=s.time>=6.32
      }
      // Fold the foyer into the street reflection over the approach.
      const reveal=T.MathUtils.smoothstep(s.time,0,.87)*(1-T.MathUtils.smoothstep(r,4.65,12.3))
      s.doors.reveal(reveal)
      s.doors.set(open);s.lining.set(open)
      if(s.lastOpen!==open){s.lastOpen=open;s.dirty=true}
      if(interior!==s.interior){
        s.interior=interior;s.dirty=true
        s.urban.visible=s.district&&!interior
        shell.visible=s.outside&&!interior
        if(interior)gfx.fit([new T.Vector3(-3,-3.8,-7.4),new T.Vector3(3,5.9,11.8)])
      }
      gfx.look(false,interior,s.dusk,!interior)
      gfx.gl.toneMappingExposure=s.exposure*(1+inside*.055)
      const settled=s.time>=stop
      gfx.draw(s.dirty,!interior,!settled,null,undefined,false,0,null)
      if(!s.started){s.started=true;s.last=0}
      s.dirty=false
      if(settled&&!s.landed){s.landed=true;s.panel.landed()}
      return !settled
    }catch(e){fail(s,e);return false}
  }
  return {mount,lights:()=>mountWallSconces(shell),begin,frame,cancel:()=>finish('city'),get active(){return !!take}}
}
