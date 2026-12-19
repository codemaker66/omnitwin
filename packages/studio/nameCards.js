// Shared by the private 2D desk and the WebGL hall. Only confirmed labels
// leave the dialog. Keep names out of HTML, URLs, telemetry and guest records.
import {optionsFor} from './tableService.js'
import {maxRoundSeats} from './chairLayout.js'
import { tryChairs, readCardDraft, readNames, saveNames, emptyNeeds, hasNeeds, tableNameLimit } from './nameCardStore.js'
import { notesPanel, bindNotes, markPlace, sameNotes } from './seatNotes.js'

const pad = number => String(number).padStart(2, '0')
const many = (n, item) => n + ' ' + item + (n === 1 ? '' : 's')
const tableLabel = (table,name) => 'Table '+pad(table.number)+(name?' · '+name:'')
const tau = 2 * Math.PI
const point = (a, r) => [r * Math.sin(a), -r * Math.cos(a)]
const icons = {
  dining:'M5 12a7 7 0 1 0 14 0a7 7 0 1 0-14 0ZM8 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0ZM2 4v16M22 4v16',
  card: 'M2 18 6 6h12l4 12H2ZM6 6l4 12M11 11h5m-4 3h5',
  party: 'M13 20v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2m9-13a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0Zm4-3a3.5 3.5 0 0 1 0 7m1 2a6 6 0 0 1 6 6',
  back:'M21 12H3m7-7-7 7 7 7', next:'M3 12h18m-7-7 7 7-7 7', close:'M5 5l14 14M19 5 5 19',
  eye:'M2 12Q12 -3 22 12Q12 27 2 12ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0'
}
function icon(id) {
  return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[id]+'"/></svg>'
}
function initials(name) {
  const words = name.trim().split(/\s+/u)
  const first = word => Array.from(word)[0] ?? ''
  return (first(words[0]) + (words.length>1 ? first(words.at(-1)) : '')).toLocaleUpperCase()
}
// Chair engraving shared in style with PartyChart. Spindles and rail rotate,
// while monograms and porcelain stay upright at every azimuth.
function engraving(angle) {
  return `<svg viewBox="-86 -86 172 172" aria-hidden="true" stroke="currentColor" stroke-linejoin="round" stroke-width="2.35">
    <g transform="rotate(${angle*180/Math.PI}) translate(0 -86)">
      <path d="M-71 15Q0 -9 71 15L69 24Q0 1 -69 24Z"/>
      <path d="M-73 17L-63 66L-56 61L-66 15ZM73 17L63 66L56 61L66 15Z"/>
      ${[-48,-24,0,24,48].map(x=>`<g transform="translate(${x} ${13+x*x/440}) rotate(${x/5})" stroke-width="1.6">
        <path d="M-1.4 0H1.4L1 33H-1Z"/><circle cy="5" r="2.2"/><circle cy="16" r="1.85"/><circle cy="27" r="2.2"/>
      </g>`).join('')}
      <circle cx="-71" cy="17" r="9"/><circle cx="71" cy="17" r="9"/>
      <path d="M-81 145Q-81 81 -66 63C-42 32 42 32 66 63Q81 81 81 145Q81 171 58 170Q0 163 -58 170Q-81 171 -81 145Z"/>
      <path fill="none" stroke-width="1.2" d="M-63 61Q-77 77 -73 146Q-72 163 -60 167M63 61Q77 77 73 146Q72 163 60 167"/>
    </g>
    <g transform="rotate(${angle*180/Math.PI}) translate(0 19) rotate(${-angle*180/Math.PI})"><text text-anchor="middle" dy=".34em" stroke="none" fill="currentColor"></text></g>
  </svg>`
}
// Keep each hit area and its dietary marks, even for a clear place.
function porcelain(a,scale,i,service) {
  return `<g transform="translate(${point(a,230).join(' ')}) scale(${scale})" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">
    ${service.plates?'<circle r="61"/><g stroke-width="1.25" stroke-opacity=".64"><circle r="54"/><circle r="45"/><circle r="40"/></g>':''}
    ${service.cutlery?`<path d="M-74 -51L-75 -29Q-75 -25 -70 -24L-72 42Q-72 48 -68 48T-64 42L-66 -24Q-61 -25 -61 -29L-62 -51M-70 -51V-31M-66 -51V-31"/>
    <path d="M71 -46Q59 -39 65 -3L68 -2L66 44Q66 49 70 49T74 44L72 -3Z"/>`:''}
    ${service.napkins?'<g transform="rotate(-32)" stroke-width="1.4"><rect x="-16" y="-33" width="32" height="66" rx="3"/><path d="M-16 -6H16M-16 6H16"/></g>':''}
    ${service.glasses?`<circle cx="52" cy="-57" r="14"/>
    <path d="M42 -59A10 10 0 1 1 62 -59A10 10 0 1 1 42 -59M45 -50Q52 -41 59 -50" stroke-width="1" stroke-opacity=".7"/>`:''}
    <g data-marks="${i}" pointer-events="none"></g>
    <circle data-plate="${i}" r="77" stroke="none" fill="transparent" cursor="pointer"/>
  </g>`
}
const doorway = '<path d="M-25 0H25" stroke="#f8f4e8" stroke-width="12"/><path d="M-25 0v24Q-1 24 0 0Q1 24 25 24V0" stroke-width="1.2" fill="none"/>'
function walls(hall,ratio) {
  const h = 440 / ratio
  return `<svg aria-hidden="true" viewBox="-10 -8 460 ${h+36}" stroke="currentColor" fill="none">
    <rect width="440" height="${h}" stroke-width="10" fill="#fffcf448"/>
    <rect x="8" y="8" width="424" height="${h-16}" stroke-width=".8" opacity=".65"/>
    ${hall ? [45,131,219,306,392].map((x,i)=>`<g transform="translate(${x} 0)"><rect x="-${i%2?15:24}" y="-5" width="${i%2?30:48}" height="12" fill="#fcf7e8"/><path d="M-14 0H14M-14 3H14" stroke-width=".8"/></g>`).join('')+[70,219,370].map(x=>`<g transform="translate(${x} ${h})">${doorway}</g>`).join('') : ''}
  </svg>`
}
let active
function panel(type,label) {
  active?.close()
  const el = document.createElement('dialog')
  el.className = 'nc nc-'+type
  el.setAttribute('aria-label',label)
  document.body.append(el)
  active = el
  el.addEventListener('close',()=>{
    if (active===el) active=null
    el.remove()
  }, { once:true })
  el.addEventListener('keydown',event=>event.stopPropagation())
  el.addEventListener('keyup',event=>event.stopPropagation())
  return el
}
export function closeTablePanel() { active?.close() }
export function tableMenu(options) {
  const { tables,index,seat,x,y,party } = options
  const table = tables[index]
  if (!table) return
  const ordinal = seat == null ? null : table.order?.indexOf(seat) ?? seat
  const name = readNames(options.planId,tables).tableNames?.[index]
  const label = tableLabel(table,name)+(ordinal==null?'':' · Seat '+pad(ordinal+1))
  const el = panel('menu',label)
  el.innerHTML = `<div><div class="nc-top"><span></span><button aria-label="Close">${icon('close')}</button></div>
    <button class="nc-place">${icon('card')} Place name cards</button>
    <button class="nc-party">${icon('party')} Seat a party</button></div>`
  el.querySelector('span').textContent=label
  el.querySelector('button').onclick=()=>el.close()
  const place=el.querySelector('.nc-place')
  if(options.settings){
    const settings=document.createElement('button')
    settings.className='nc-settings'
    settings.innerHTML=icon('dining')+' Table settings'
    settings.onclick=()=>{el.close();options.settings()}
    place.before(settings)
  }
  place.disabled=!table.seats
  if (!table.seats) place.title='Add chairs to this table first'
  place.onclick=()=>{ el.close(); openCards(options) }
  el.querySelector('.nc-party').onclick=()=>{ el.close(); party() }
  // The first release opens the menu. A second tap on the same piece
  // still invokes the original double-click camera shortcut in 3D.
  const opened=performance.now()
  el.onpointerdown=e=>{
    if(e.target!==el)return
    e.preventDefault()
    el.close()
    if(e.button===0&&performance.now()-opened<450&&Math.hypot(x-e.clientX,y-e.clientY)<8)options.inspect?.()
  }
  el.showModal()
  const {width,height} = el.getBoundingClientRect()
  const clamp = (v,limit)=>Math.max(8,Math.min(v,limit-8))
  el.style.left=clamp((x??innerWidth/2)-width/2,innerWidth-width)+'px'
  const top=y??innerHeight/2
  el.style.top=clamp(top+height+20>innerHeight?top-height-12:top+12,innerHeight-height)+'px'
  if (!place.disabled) place.focus({preventScroll:true})
}
export function openCards({planId,tables:source,furniture,index,seat,room,onSave,preview,prepareChairs,canResize}) {
  const tables=source.slice()
  if (!tables[index]?.seats) return
  const original=readCardDraft(planId,tables)
  const ids=original.chairIds?.map(row=>row.slice())??[]
  const suggestions=original.suggestions.map(row=>row.slice())
  const confirmedSeats=new Set()
  let placed=null
  const groups=original.groups.map(row=>row.slice())
  const tableNames=original.tableNames?.slice()??tables.map(()=>'')
  const needs=original.needs.map(row=>row.map(n=>({...n})))
  const owners=groups.map((row,i)=>row.map((name,j)=>hasNeeds(needs[i][j])?name:''))
  if(!groups[index]?.length){
    const warning=panel('menu','Name cards unavailable')
    const message=document.createElement('div')
    message.textContent=original.error||'No seats at this table.'
    const ok=document.createElement('button')
    ok.textContent='Close'
    ok.onclick=()=>warning.close()
    message.append(ok)
    warning.append(message)
    warning.style.inset='0'
    warning.style.margin='auto'
    warning.showModal()
    return
  }
  const el=panel('sheet','Place name cards')
  if(preview)el.classList.add('nc-over-room')
  el.innerHTML=`<div class="nc-grid">
    <div class="nc-side">
      <div class="nc-room"></div>
      <div class="nc-map" role="group" aria-label="Choose a table"></div>
      <div class="nc-key">
        <button type="button" dir="auto" class="nc-table"></button>
        <span id="nc-rename-help" hidden>Clear to restore the table number. Enter applies, Escape cancels. Choose Save changes to keep your edits.</span>
        <div class="nc-count"></div>
        <div class="nc-capacity" hidden>
          <div class="nc-adjust" role="group" aria-label="Chairs at this table">
            <button type="button" class="nc-minus" aria-label="Remove a chair">−</button>
            <span aria-live="polite" aria-atomic="true"></span>
            <button type="button" class="nc-plus" aria-label="Add a chair">+</button>
          </div>
          <div class="nc-confirm" hidden>
            <span></span>
            <button class="nc-keep" type="button">Keep</button>
            <button class="nc-confirm-remove" type="button">Remove chair</button>
          </div>
        </div>
        <div class="nc-step"><button aria-label="Previous table">${icon('back')}</button><button aria-label="Next table">${icon('next')}</button></div>
      </div>
    </div>
    <div class="nc-stage"><div class="nc-ring" role="group" aria-label="Choose a seat"></div></div>
    <div class="nc-rail">
      <div class="nc-hd"><h2>Name cards</h2><span class="nc-summary"></span></div>
      <div class="nc-write">
        <div class="nc-row">
          <label for="nc-name" aria-live="polite"></label>
          <button class="nc-pending-allergy" hidden></button>
          <div class="nc-step"><button aria-label="Previous seat">${icon('back')}</button><button aria-label="Next seat">${icon('next')}</button></div>
        </div>
        <div class="nc-paper">
          <input id="nc-name" aria-describedby="nc-hint" maxlength="80" dir="auto" autocomplete="off" spellcheck="false" placeholder="Guest name">
        </div>
        ${notesPanel()}
        <div class="nc-hint" id="nc-hint">Tab or Enter moves clockwise. Shift+Tab goes back. ↓ for details. Esc for actions. <span>Paste one name per line.</span></div>
        <div class="nc-options"><button class="nc-fill"></button>
          <button class="nc-remove" aria-label="Remove this card" title="Remove this card">${icon('close')} Remove</button>
        </div>
      </div>
      <div class="nc-actions">
        <div class="nc-error" role="alert"></div>
        <button class="nc-submit"></button>
        <button class="nc-cancel">Cancel</button>
      </div>
    </div>
  </div>`
  const q=selector=>el.querySelector(selector)
  const map=q('.nc-map'), ring=q('.nc-ring'), error=q('.nc-error'), input=q('#nc-name')
  const submit=q('.nc-submit'), fill=q('.nc-fill'), remove=q('.nc-remove')
  if(preview){
    const peek=document.createElement('button'), back=document.createElement('button')
    peek.className='nc-preview'
    peek.innerHTML=icon('eye')+'<span>See in room</span>'
    peek.setAttribute('aria-label','Preview cards in the room')
    peek.disabled=!!original.error
    q('.nc-key').append(peek)
    back.className='nc-return'
    back.innerHTML=icon('back')+'Back to name cards'
    back.hidden=true
    el.append(back)
    let restorePreview
    function reveal(show){
      const grid=q('.nc-grid')
      if(grid.hidden===show)return
      grid.hidden=show
      back.hidden=!show
      el.classList.toggle('nc-peeking',show)
      if(!show){restorePreview?.();restorePreview=null}
      preview(show?groups:null)
      if(el.open)(show?back:peek).focus({preventScroll:true})
    }
    peek.onclick=async()=>{
      if(saving||!el.open)return
      if(placed&&prepareChairs){
        saving=true
        el.inert=true
        try{
          const kit=await prepareChairs(placed)
          if(!el.open){kit.discard();return}
          restorePreview=kit.apply(true)
        }catch{
          error.textContent='Could not preview these chairs. Your edits are still here.'
          return
        }finally{el.inert=false;saving=false}
      }
      reveal(true)
    }
    back.onclick=()=>reveal(false)
    el.addEventListener('close',()=>reveal(false),{once:true})
    el.addEventListener('cancel',e=>{
      if(!back.hidden){e.preventDefault();reveal(false)}
    })
  }
  const ratio=Math.max(.8,Math.min(3,room.width/room.height))
  q('.nc-room').textContent=room.name
  map.style.aspectRatio=String(ratio)
  map.innerHTML=walls(room.hall,ratio)
  function drawPin(btn,t){
    btn.innerHTML=`<svg viewBox="-50 -50 100 100" aria-hidden="true">
      ${Array.from({length:Math.min(t.seats,12)},(_,k)=>`<rect transform="rotate(${k*360/Math.min(t.seats,12)})" x="-7" y="-48" width="14" height="13" rx="2.5" fill="#fff9ec" stroke="currentColor" stroke-width="1.6"/>`).join('')}
      <circle r="30" fill="currentColor"/><circle r="27" fill="none" stroke="#fff6d8" stroke-opacity=".5"/>
    </svg><span></span>`
    btn.querySelector('span').textContent=pad(t.number)
  }
  const nav=tables.map((t,i)=>{
    const btn=document.createElement('button')
    btn.className='nc-pin'
    btn.disabled=!t.seats
    btn.style.left=(50+100*t.x/room.width)+'%'
    btn.style.top=(50+100*t.z/room.height)+'%'
    drawPin(btn,t)
    btn.onclick=()=>choose(i)
    map.append(btn)
    return btn
  })
  let buttons=[], plates=[], order=[], saving=false
  const nameChanged=(i,j)=>groups[i][j].trim()!==original.groups[i][j]
  const notesChanged=(i,j)=>!sameNotes(needs[i][j],original.needs[i][j])
  const renamed=i=>tableNames[i]!== (original.tableNames?.[i]??'')
  const different=(a,b)=>a.length!==b.length||a.some((id,j)=>id!==b[j])
  const resized=i=>!!ids[i]&&different(ids[i],original.chairIds[i])
  const hasEdits=i=>resized(i)||renamed(i)||groups[i].some((_,j)=>nameChanged(i,j)||notesChanged(i,j))
  const changed=()=>groups.some((_,i)=>hasEdits(i))
  const available=(i,j)=>!groups[i][j].trim()&&!hasNeeds(needs[i][j])
  const reviewNeeded=(i,j)=>hasNeeds(needs[i][j]) && !!owners[i][j] &&
    owners[i][j].toLowerCase()!==groups[i][j].trim().toLowerCase()
  const capacity=q('.nc-capacity'), subtract=q('.nc-minus'), add=q('.nc-plus')
  const confirm=q('.nc-confirm')
  function keepChair(){
    confirm.hidden=true
    if(!saving)submit.disabled=!changed()||!!original.error
  }
  function showChairs(){
    const count=groups[index].length
    capacity.hidden=!original.rounds?.[index]
    if(capacity.hidden)return
    q('.nc-adjust span').textContent=many(count,'chair')
    subtract.disabled=count<=1
    subtract.title=count<=1?'Keep one chair at the table':'Remove Seat '+pad(order.indexOf(seat)+1)
    subtract.setAttribute('aria-description',subtract.title)
    add.disabled=count>=maxRoundSeats
    add.title=add.disabled?'This round holds up to '+maxRoundSeats+' chairs':'Add a chair'
  }
  function adjust(delta,confirmed=false){
    if(saving||capacity.hidden||!el.open)return
    if(canResize&&!canResize()){
      error.textContent='Finish the current room edit or rehearsal before changing chairs.'
      return
    }
    if(trigger)editor.blur()
    const at=index, current=seat, n=groups[at].length
    const priorSeats=new Map(order.map((j,k)=>[ids[at][j],buttons[k].style]))
    if((delta<0&&n<=1)||(delta>0&&n>=maxRoundSeats))return
    if(delta<0&&suggestions[at][current]){
      keepChair()
      error.textContent='Move this guest to another seat in the guest list first.'
      return
    }
    const oldIds=ids[at],removed=oldIds[current]
    const ordinal=order.indexOf(current)
    const origin=original.chairIds[at].indexOf(removed)
    if(delta<0&&!confirmed&&(!available(at,current)||(origin>=0&&
        (original.groups[at][origin]||hasNeeds(original.needs[at][origin]))))){
      confirm.hidden=false
      q('.nc-confirm span').textContent='Remove Seat '+pad(ordinal+1)+' with its card and seat details?'
      submit.disabled=true
      q('.nc-keep').focus({preventScroll:true})
      return
    }
    keepChair()
    const row=delta>0?oldIds.concat(crypto.randomUUID()):oldIds.filter(id=>id!==removed)
    const proposed=ids.with(at,row)
    const dirty=proposed.some((list,i)=>different(list,original.chairIds[i]))
    const result=dirty?tryChairs(planId,source,original.token,{ids:proposed,canResize}):null
    if(result?.error){error.textContent=result.error;return}
    rememberGuest()
    seat=null
    if(delta<0&&confirmed)confirmedSeats.add(removed)
    for(const [rows,empty] of [[groups,()=>''],[needs,emptyNeeds],[owners,()=>''],[suggestions,()=>'']]){
      rows[at]=row.map(id=>{
        const j=oldIds.indexOf(id)
        return j<0?empty():rows[at][j]
      })
    }
    ids[at]=row
    tables[at]=resized(at)?{...source[at],...result.tables[at]}:source[at]
    placed=result?.placed??null
    drawPin(nav[at],tables[at])
    const sequence=tables[at].order??row.map((_,j)=>j)
    const target=delta>0?row.length-1:sequence[Math.min(ordinal,row.length-1)]
    choose(at,target,false)
    if(!matchMedia('(prefers-reduced-motion: reduce)').matches){
      const easing='cubic-bezier(.22,.7,.24,1)'
      for(const [k,button] of buttons.entries()){
        const prior=priorSeats.get(row[order[k]])
        const from=prior?{left:prior.left,top:prior.top,width:prior.width}:{opacity:0,scale:.75}
        button.animate?.([from,{}],{duration:260,easing})
      }
    }
    const focus=delta>0?add:subtract
    const nextFocus=focus.disabled?(delta>0?subtract:add):focus
    nextFocus.focus({preventScroll:true})
  }
  add.onclick=()=>adjust(1)
  subtract.onclick=()=>adjust(-1)
  q('.nc-keep').onclick=()=>{keepChair();subtract.focus({preventScroll:true})}
  q('.nc-confirm-remove').onclick=()=>adjust(-1,true)
  const notes=bindNotes({
    root:q('.nc-notes'),input,current:()=>needs[index][seat],error,
    change(){
      const marked=hasNeeds(needs[index][seat])
      if(!marked||!owners[index][seat])owners[index][seat]=marked?groups[index][seat].trim():''
      error.textContent=original.error??''
      refresh()
    },
    review(keep){
      if(!keep)needs[index][seat]=emptyNeeds()
      owners[index][seat]=keep?groups[index][seat].trim():''
      error.textContent=original.error??''
      refresh()
    }
  })
  // Incomplete allergy notes can be left in a draft or saved for follow-up.
  // Stay in this plan and visit outstanding places in the displayed chair order.
  function updatePending(){
    const targets=[]
    for(let d=0;d<tables.length;d++){
      const i=(index+d)%tables.length
      const sequence=tables[i].order??needs[i].keys()
      for(const j of sequence){
        const n=needs[i][j]
        if(n.allergy&&!n.allergens.trim())targets.push([i,j])
      }
    }
    const button=q('.nc-pending-allergy')
    const here=targets.findIndex(([i,j])=>i===index&&j===seat)
    button.hidden=!targets.length||(targets.length===1&&here===0)
    if(button.hidden){button.onclick=null;return}
    const [i,j]=targets[here+1]??targets[0]
    button.textContent=targets.length+' pending'
    button.title='Missing allergy details · Go to '+tableLabel(tables[i],tableNames[i])+', Seat '+pad((tables[i].order?.indexOf(j)??j)+1)
    button.setAttribute('aria-label',button.textContent+' · '+button.title)
    button.onclick=()=>{choose(i,j,false);q('#nc-foods').focus()}
  }
  // One editor in the clicked position. The other label mirrors the draft.
  // The number on the map remains a stable way to find the table.
  const editor=document.createElement('input')
  editor.id='nc-table-name'
  editor.maxLength=tableNameLimit
  editor.autocomplete='off'
  editor.dir='auto'
  editor.spellcheck=false
  editor.setAttribute('aria-label','Table name')
  editor.setAttribute('aria-describedby','nc-rename-help')
  let trigger=null
  function showTable(){
    const t=tables[index], number=pad(t.number), name=tableNames[index]
    const title=name||'Table '+number
    const side=q('.nc-table'), centre=q('.nc-number')
    side.textContent=title
    centre.firstElementChild.textContent=name||number
    for(const button of [side,centre]){
      button.classList.toggle('nc-named',!!name)
      button.title='Rename '+tableLabel(t,name)
      button.setAttribute('aria-label',button.title)
      button.style.setProperty('--chars',Array.from(title).length)
    }
    const row=groups[index], filled=row.filter(n=>n.trim()).length
    const count=(capacity.hidden?many(row.length,'seat')+' · ':'')+many(filled,'card')
    q('.nc-count').textContent=name?'Table '+number+' · '+count:count
  }
  function editTable(button){
    if(trigger||saving||original.error)return
    const fallback='Table '+pad(tables[index].number)
    const prior=tableNames[index]
    trigger=button
    editor.placeholder=fallback
    editor.value=prior||fallback
    editor.className=button.classList.contains('nc-number')?'nc-edit-centre':'nc-edit-side'
    editor.oninput=()=>{
      const value=editor.value.trim()
      tableNames[index]=value===fallback?'':value
      error.textContent=''
      refresh()
    }
    function finish(restore,focus){
      if(!trigger)return
      trigger=null
      editor.onblur=null
      if(restore)tableNames[index]=prior
      editor.remove()
      button.hidden=false
      refresh()
      if(focus)button.focus({preventScroll:true})
    }
    editor.onkeydown=e=>{
      if(e.isComposing||!['Escape','Enter'].includes(e.key))return
      e.preventDefault()
      finish(e.key==='Escape',true)
    }
    editor.onblur=()=>finish(false,false)
    button.hidden=true
    button.after(editor)
    editor.focus({preventScroll:true})
    editor.select()
  }
  q('.nc-table').onclick=e=>editTable(e.currentTarget)
  function refresh(){
    keepChair()
    showChairs()
    const row=groups[index]
    const filled=row.filter(n=>n.trim()).length
    const edits=changed()
    const hasNoteEdits=!placed&&needs.some((g,i)=>g.some((_,j)=>notesChanged(i,j)))
    q('.nc-summary').textContent=filled+' of '+row.length+' places named'
    showTable()
    const suggested=suggestions[index].filter((n,j)=>n&&available(index,j))
    fill.hidden=!suggested.length
    fill.textContent='Use '+many(suggested.length,'seated name')
    const marked=hasNeeds(needs[index][seat])
    remove.hidden=!row[seat].trim()&&!marked
    remove.lastChild.textContent=marked?' Clear seat':' Remove card'
    remove.title=marked?'Clear name and seat details':'Remove this card'
    remove.setAttribute('aria-label',remove.title)
    notes.update(needs[index][seat],reviewNeeded(index,seat))
    q('.nc-hint span').textContent=marked?'Seat details stay in this browser, off the cards.':'Paste one name per line.'
    updatePending()
    const onlyAdding=!placed&&!tables.some((_,i)=>renamed(i))&&!hasNoteEdits&&!groups.some((g,i)=>g.some((_,j)=>original.groups[i][j]&&nameChanged(i,j)))
    const additions=onlyAdding?groups.reduce((sum,g,i)=>sum+g.filter((_,j)=>nameChanged(i,j)).length,0):0
    submit.textContent=additions ? 'Place '+many(additions,'card') : edits ? 'Save changes' : 'Place name cards'
    submit.disabled=!edits||!!original.error||saving
    input.style.fontSize='clamp(16px,'+Math.min(12,146/Math.max(1,input.value.length))+'cqi,36px)'
    buttons.forEach((b,k)=>{
      const j=order[k], name=row[j].trim()
      b.setAttribute('aria-pressed',String(j===seat))
      b.classList.toggle('nc-written',!!name)
      const detail=markPlace(b,plates[k],needs[index][j],row.length>10)
      b.title='Seat '+pad(k+1)+(name?' · '+name:'')+(detail?' · '+detail:'')
      b.setAttribute('aria-label',b.title)
      b.querySelector('text').textContent=name?initials(name):j===seat?pad(k+1):''
    })
    nav.forEach((b,i)=>{
      b.setAttribute('aria-pressed',String(index===i))
      b.classList.toggle('nc-pending',hasEdits(i))
      b.title=tableLabel(tables[i],tableNames[i])
      b.setAttribute('aria-label',b.title)
    })
  }
  function rememberGuest(){
    if(seat!=null&&hasNeeds(needs[index][seat])&&!owners[index][seat])
      owners[index][seat]=groups[index][seat].trim()
  }
  function select(j,focus=true){
    rememberGuest()
    seat=j
    error.textContent=original.error??''
    q('label[for="nc-name"]').textContent='Seat '+pad(order.indexOf(seat)+1)
    input.value=groups[index][seat]
    refresh()
    if(focus){input.focus({preventScroll:true});input.select()}
  }
  function choose(i,preferred=null,focus=true){
    if(trigger)editor.blur()
    rememberGuest()
    seat=null
    index=i
    const t=tables[i]
    order=t.order??groups[i].map((_,j)=>j)
    const service=optionsFor(furniture?.find(piece=>piece.id===t.id)??t)
    const size=Math.min(1,8/t.seats)
    const angles=order.map((j,k)=>tau*k/t.seats+(t.start??0))
    ring.innerHTML=`<svg class="nc-porcelain" viewBox="-500 -500 1000 1000" fill="none" stroke="currentColor" aria-hidden="true">
      <circle r="338" stroke-width="3.5" fill="#fffdf732"/>
      <circle r="323" stroke-width="1.45"/>
      ${angles.map((a,k)=>porcelain(a,size,order[k],service)).join('')}
    </svg><button type="button" class="nc-number"><span dir="auto"></span></button>`
    q('.nc-number').onclick=e=>editTable(e.currentTarget)
    plates=[...ring.querySelectorAll('[data-marks]')]
    buttons=order.map((j,k)=>{
      const b=document.createElement('button')
      b.className='nc-chair'
      const [x,y]=point(angles[k],33+8.4*size)
      b.style.cssText='left:'+(50+x)+'%;top:'+(50+y)+'%;width:'+16.45*size+'%'
      b.innerHTML=engraving(angles[k])
      b.onclick=()=>select(j)
      ring.append(b)
      return b
    })
    select(preferred??order.find(j=>!groups[i][j])??order[0],focus)
  }
  function advance(delta){
    select(order[(order.indexOf(seat)+delta+order.length)%order.length])
  }
  ring.onclick=e=>{
    const j=e.target.getAttribute('data-plate')
    if(j!==null) select(Number(j))
  }
  q('.nc-side .nc-step').querySelectorAll('button').forEach((b,k)=>{
    b.disabled=tables.filter(t=>t.seats).length<2
    b.onclick=()=>{
      for(let d=1;d<tables.length;d++){
        const i=(index+(k?d:-d)+tables.length)%tables.length
        if(tables[i].seats){choose(i);break}
      }
    }
  })
  q('.nc-row').querySelectorAll('button').forEach((b,k)=>b.onclick=()=>advance(k?1:-1))
  input.oninput=()=>{
    error.textContent=original.error??''
    groups[index][seat]=input.value
    refresh()
  }
  function stepFromField(e){
    if(e.defaultPrevented||e.isComposing||e.altKey||e.ctrlKey||e.metaKey)return
    if(e.key==='Tab'&&order.length>1){
      e.preventDefault()
      advance(e.shiftKey?-1:1)
      return
    }
    if(e.target!==input)return
    if(e.key==='ArrowDown'&&!e.shiftKey){
      e.preventDefault()
      notes.focus()
      return
    }
    if(e.key==='Escape'){
      // Leave the seat loop without losing the draft. Tab works normally on the controls.
      e.preventDefault()
      const action=submit.disabled?q('.nc-cancel'):submit
      action.focus()
      return
    }
    if(e.key==='Enter'){
      e.preventDefault()
      advance(e.shiftKey?-1:1)
    }
  }
  input.onkeydown=stepFromField
  q('#nc-foods').onkeydown=stepFromField
  input.onpaste=e=>{
    const text=e.clipboardData?.getData('text/plain')
    if(!text)return
    const list=text.trim().split(/\r\n?|\n/).map(n=>n.trim()).filter(Boolean)
    if(list.length<=1&&text.length<=80)return
    e.preventDefault()
    const start=order.indexOf(seat)
    const free=order.slice(start).concat(order.slice(0,start)).filter(j=>available(index,j))
    if(list.some(n=>n.length>80)){error.textContent='Each name can have up to 80 characters.';return}
    if(list.length>free.length){error.textContent='Only '+many(free.length,'seat')+' without names or notes. Paste fewer names.';return}
    list.forEach((n,k)=>groups[index][free[k]]=n)
    error.textContent=''
    select(free[list.length-1]??seat)
  }
  fill.onclick=()=>{
    suggestions[index].forEach((n,j)=>{if(n&&available(index,j)) groups[index][j]=n})
    select(seat)
  }
  remove.onclick=()=>{
    groups[index][seat]=''
    needs[index][seat]=emptyNeeds()
    owners[index][seat]=''
    error.textContent=original.error??''
    select(seat)
  }
  el.oncancel=e=>{
    if(saving||!confirm.hidden)e.preventDefault()
    if(!confirm.hidden){keepChair();subtract.focus({preventScroll:true})}
  }
  q('.nc-cancel').onclick=()=>{if(!saving)el.close()}
  el.onpointerdown=e=>{
    if(e.target!==el||saving)return
    if(el.classList.contains('nc-peeking'))q('.nc-return').click()
    else if(!changed())el.close()
  }
  submit.onclick=async()=>{
    if(saving||!confirm.hidden||!changed())return
    // A replacement guest must not silently inherit another person's meal or access notes.
    for(const [i,row] of groups.entries()){
      const j=row.findIndex((_,j)=>reviewNeeded(i,j))
      if(j>=0){choose(i,j,false);notes.focusReview();return}
    }
    saving=true
    el.inert=true
    let kit,result
    try{
      if(placed&&prepareChairs)kit=await prepareChairs(placed)
      if(!el.open){kit?.discard();return}
      const edit=placed?{ids,confirmed:[...confirmedSeats],canResize}:null
      result=await saveNames(planId,source,groups,original.token,needs,tableNames,edit)
      if(result.error)kit?.discard()
    }catch{
      kit?.discard()
      result={error:'Could not prepare these chairs. Your edits are still here.'}
    }finally{
      el.inert=false
      saving=false
    }
    if(result.error){
      error.textContent=result.error
      input.focus()
      return
    }
    kit?.apply(false)
    el.close()
    onSave(result.groups,result.tableNames,tableNames.some((_,i)=>renamed(i)),!!placed)
  }
  error.textContent=original.error??''
  choose(index,seat,false)
  if(matchMedia('(pointer:fine)').matches)input.autofocus=true
  el.showModal()
  if(input.autofocus)input.select()
}
