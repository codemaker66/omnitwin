import {editService} from './servicePicker.js'
import {isDeck,layers,stackable,stackIssue,stackLabel,joinedDecks} from './stacks.js'
import {hallKey,entranceMoves,readHall,prepareService} from './plan-link.js'
import {cardLayout} from './seatHit.js'
import {hallCardRows,visibleHallCards} from './walkCards.js'
import {layoutPanel} from './layoutPanel.js'
import {example,replacement,restoreLabel,BlockedLayout} from './layoutChange.js'
import {firstBlockedExit} from './placement.js'
import {roomSelection} from './roomSelection.js'
import {readEvent,saveModel,uniqueStops,storePlan} from './deskPlan.js'
import {guestFlowDesk} from './guestFlowDesk.js'
import {openFilm,canProject} from './arrival.js'
import {roomInvitation} from './roomInvitation.js'
import {tableMenu,openCards} from './nameCards.js'
import {HALL_PLAN,cardStorageKey} from './nameCardStore.js'
import {candleControl} from './candle.js'
import {rayStudio} from './rayStudio.js'
import {rehearsalDesk} from './rehearsalDesk.js'
import {cameraPanel} from './cameraPanel.js'
import {lightingPanel} from './lightingPanel.js'
import {dayPanel} from './dayPanel.js'
import {surveyTour} from './survey.js'
import {makeScene} from './scene.js?build=10'
import {data} from './collection.js?depth=07'
import {controls} from './controls.js'
import {file} from './atelier.js'
const $=id=>document.getElementById(id),create=(tag,props={},...kids)=>{
 const o=Object.assign(document.createElement(tag),props);o.append(...kids);return o
}
const lines={
 walk:'M16 4a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM5 13l1-4 5-1.7q1.5-.5 2.5 1l2.5 3.4 3 .8M12 8l-1.5 6 4.5 3 1.5 5M10.5 14 9 18l-4 3',
 marquee:'M3 8V4H7M11 4H14M18 4H21V8M21 12V15M3 12V15M3 18V20H7M11 20H13M12 10L21 16L17 17L16 21Z',
 link:'M3 4H15V9H21V20H9V15H3ZM9 15V9H15V15Z',
 lineUp:'M3 18H21M4 14V5H10V14ZM14 14V9H20V14Z',
 mixer:'M3 6H9M13 6H21M3 12H15M19 12H21M3 18H6M10 18H21M9 6a2 2 0 1 0 4 0a2 2 0 1 0 -4 0M15 12a2 2 0 1 0 4 0a2 2 0 1 0 -4 0M6 18a2 2 0 1 0 4 0a2 2 0 1 0 -4 0',
 cues:'M3 5h5v5H3zM12 7.5h9M3 14h5v5H3zM12 16.5h9',
 power:'M12 3v9M7.5 5.9a8 8 0 1 0 9 0',
 bin:'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7',
 eye:'M2 12Q12 -3 22 12Q12 27 2 12ZM15.5 12a3.5 3.5 0 1 0-7 0 3.5 3.5 0 1 0 7 0',
 save:'M4 9V6H8L10 3H14L16 6H21V20H3V9ZM16 13a4 4 0 1 0-8 0 4 4 0 1 0 8 0',
 moon:'M21 14A9 9 0 1 1 10 3A8 8 0 0 0 21 14Z',
 day:'M16 12A4 4 0 1 1 8 12A4 4 0 1 1 16 12ZM12 1V4M12 20V23M1 12H4M20 12H23M4 4L6 6M18 18L20 20M4 20L6 18M18 6L20 4',
 layers:'M2 7 12 2 22 7 12 12ZM2 12 12 17 22 12M2 17 12 22 22 17',
 plan:'M3 3H21V21H3ZM10 3V10H3M10 10V13M10 18V21M17 10H21',
 help:'M22 12A10 10 0 1 1 2 12 10 10 0 1 1 22 12M9 9C9 4 18 6 14 11L12 13V14M12 17V17.5',
 present:'M3 4H21V17H3ZM12 17V21M8 21H16M10 8 14 10.5 10 13Z',
 plus:'M4 12H20M12 4V20',minus:'M4 12H20',fit:'M9 4H4V9M15 4H20V9M20 15V20H15M9 20H4V15',
 motion:'M4 9A9 9 0 1 1 4 15M4 4V9H9M10 8.5 15 12 10 15.5Z',
 pause:'M8 5V19M16 5V19',play:'M6 4 20 12 6 20Z',
 turn:'M5 8A9 9 0 1 1 4 14M4 3V9H10M12 8V16M8 12H16',
 edit:'M4 20 5 15 17 3 21 7 9 19 4 20M14 6 18 10M13 20H21',
 undo:'M3 10 9 4M3 10 9 16M3 10H14Q21 10 21 17V19',
 close:'M5 5 19 19M19 5 5 19',back:'M20 12H4M10 6 4 12 10 18',
 chair:'M6 11V6C6 2 18 2 18 6V11M4 12Q3 15 5 16H19Q21 15 20 12L18 11H6ZM6 16V21M18 16V21',
 arrow:'M4 12H20M14 6 20 12 14 18',check:'M4 12 10 18 20 6'
}
function icon(k){
 const g=document.createElementNS('http://www.w3.org/2000/svg','svg')
 g.setAttribute('viewBox','0 0 24 24');g.setAttribute('aria-hidden','true')
 g.innerHTML='<path d="'+lines[k]+'" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.65"/>'
 return g
}
document.querySelectorAll('[data-i]').forEach(b=>b.prepend(icon(b.dataset.i)))
const hall='grand-hall',floors=['Ground floor','First floor','Second floor'],key='vv:trades-hall:06:event',state={
 mode:'room',active:hall,level:1,linen:true,stops:[]
}
const query=new URLSearchParams(location.search)
const flowExample=query.get('preview')==='guest-flow'&&query.get('view')==='event'
let planRecord=readEvent()
// An explicit, in-memory example for exploring the timeline. Never write
// this example over a live event, including from the model's other controls.
if(flowExample)planRecord=storePlan({...planRecord,available:false},{
 title:'Guest flow example',guests:'100',entries:[
   {id:'saloon',time:'18:00',use:'Drinks'},
   {id:hall,time:'19:00',finish:'19:30',use:'Dinner'}
 ],flow:{start:'saloon',links:[
   {from:'saloon',to:hall,kind:'window',time:'18:00',end:'18:45',unit:'people',amount:60},
   {from:'saloon',to:hall,kind:'timed',time:'19:00',duration:10,unit:'people',amount:30}
 ]}
})
const reduce=matchMedia('(prefers-reduced-motion: reduce)')
let reduced=reduce.matches,motionChoice=null
state.stops=uniqueStops(planRecord.plan)
state.linen=planRecord.doc.linen!==false
if(typeof planRecord.doc.reduced==='boolean')reduced=motionChoice=planRecord.doc.reduced
if(Object.hasOwn(data,query.get('room')))state.active=query.get('room')
const firstFlight='vv:trades-hall:18:visited'
const plainEntry=location.search===''&&!location.hash
let welcome=query.get('view')==='arrival'
if(!query.has('view')&&!query.has('room'))state.mode='building'
if(plainEntry){
  try{welcome=!localStorage.getItem(firstFlight)&&!localStorage.getItem(key)}catch{}
}
if(welcome&&(!reduced||!plainEntry))state.mode='city'
if(['building','city'].includes(query.get('view'))||query.get('view')==='event'&&state.stops.length)state.mode=query.get('view')
let walking=false,presenting=false,assembly=false,rendering=false,castDesk
let drawer='',clean=false,view,timer,animating=false,rendered,latest=0
const main=$('stage'),small=()=>innerWidth<691
const pressed=(b,v)=>b.setAttribute('aria-pressed',String(v))
const title=(btn,str)=>{btn.title=str;btn.setAttribute('aria-label',str)}
let fixedMessage=false,showOrder=query.get('sequence')==='1'
const cityButtons=[...document.querySelectorAll('[data-city]')],cityLayers=[...document.querySelectorAll('[data-layer]')]
const mapSources=$('mapSources'),scaleBar=$('scaleBar')
let pixelsAtFocus=0
function layerMenu(open,focus=false){
 if(!open)mapSources.open=false
 $('mapSheet').hidden=!open
 $('mapKey').setAttribute('aria-expanded',String(open))
 if(open)$('closeMap').focus({preventScroll:true})
 else if(focus)$('mapKey').focus({preventScroll:true})
}
$('mapKey').onclick=()=>layerMenu($('mapSheet').hidden)
$('closeMap').onclick=()=>layerMenu(false,true)
document.addEventListener('pointerdown',e=>{
 if(!$('mapSheet').hidden&&!$('cityDesk').contains(e.target))layerMenu(false)
})
document.addEventListener('focusin',e=>{
 if(!$('mapSheet').hidden&&!$('cityDesk').contains(e.target))layerMenu(false)
})
for(const b of cityButtons)b.onclick=()=>{
  const preset=b.dataset.city
  const side=preset==='south'||preset==='north'
  if(side){
    const cut=document.querySelector('[data-layer="cutaway"]')
    if(!cut.checked){cut.checked=true;cut.dispatchEvent(new Event('change'))}
  }
  layerMenu(false,side)
  if(preset==='hall')view?.enterHall()
  else view?.shot(preset)
}
function cityShot(id){
  const selected=id==='hall'?'facade':id
  for(const b of cityButtons)if(b.dataset.city!=='hall')pressed(b,b.dataset.city===selected)
  if(state.mode==='city')$('kicker').textContent=id==='south'?'Trades Hall  /  South side':id==='north'?'Trades Hall  /  North side':id==='deliveries'?'Deliveries  /  Virginia Place':id?'Trades Hall  /  Glassford Street':'Trades Hall'
}
for(const box of cityLayers)box.onchange=()=>{
 const values=Object.fromEntries(cityLayers.map(e=>[e.dataset.layer,e.checked]))
 for(const e of cityLayers)if(['lanterns','skyline','cutaway'].includes(e.dataset.layer))e.disabled=!values.town
 view?.layers(values)
}
$('pathButton').onclick=()=>{
 showOrder=!showOrder;pressed($('pathButton'),showOrder)
 if(showOrder)view?.home()
 view?.refreshPath()
}
$('venueSpot').onclick=()=>{layerMenu(false);view?.enterHall()}
function locate(x,y,w,h){
 const pin=$('venueSpot')
 pin.hidden=state.mode!=='city'||x===undefined||x<86||x>w-87||y<(small()?214:137)||y>h-83
 if(!pin.hidden)pin.style.transform='translate3d('+x+'px,'+y+'px,0) translate(-50%,-100%)'
}
function pathPoints(){
 return showOrder&&!drawer?state.stops.map(s=>({id:s.id,name:data[s.id].name,time:daylight.localLabel(s),use:s.use})):null
}
function followStop(id){
 const stop=state.stops.find(s=>s.id===id)
 if(stop){if(!desk.follow(stop))daylight.follow(stop);enter(id)}
}
mapSources.ontoggle=()=>{
 if(!mapSources.open)return
 metres(pixelsAtFocus)
 // A short display may have only the disclosure visible until it opens.
 const sheet=$('mapSheet')
 const overflow=mapSources.getBoundingClientRect().bottom-sheet.getBoundingClientRect().bottom
 if(overflow>0){
   const head=sheet.firstElementChild.offsetHeight
   sheet.scrollTop=Math.min(sheet.scrollTop+overflow+16,mapSources.offsetTop-head-10)
 }
}
function metres(pixels){
 pixelsAtFocus=pixels
 if(!mapSources.open||$('mapSheet').hidden||!(pixels>0))return
 const options=[.25,.5,1,2,5,10,20,50,100,200,500]
 const metres=options.filter(m=>m*pixels<=105).pop()??options[0]
 const length=(Math.round(pixels*metres*2)*.5)+'px'
 const label=metres>=1?metres+' m':metres*100+' cm'
 if(scaleBar.style.width!==length)scaleBar.style.width=length
 if(scaleBar.textContent!==label)scaleBar.textContent=label
}
function notice(s,fixed=false){
 fixedMessage=fixed
 clearTimeout(timer);$('toast').hidden=false;$('toast').textContent=s
 if(!fixed)timer=setTimeout(()=>$('toast').hidden=true,4100)
}
function persist(date){
 try{
  planRecord=saveModel(planRecord,{date,stops:state.stops,linen:state.linen,reduced:motionChoice})
  if(!planRecord.available&&!flowExample)notice('Browser storage unavailable. Changes last for this visit.')
 }catch(error){notice(error.message)}
}
function updateMotion(){
 $('busy').toggleAttribute('data-still',motionChoice===true)
 $('busy').toggleAttribute('data-full-motion',motionChoice===false)
 candles.sync()
 $('motion').replaceChildren(icon('motion'),reduced?'Enable automatic animation':'Reduce automatic animation')
 $('inheritMotion').hidden=motionChoice===null
}
function panelWidth(){return drawer&&innerWidth>=950?$('rooms').offsetWidth:daylight.width()}
function insets(){
 const inset=controlInsets()
 if(state.mode==='event'&&!daylight.active&&!clean&&!drawer){
   const dock=guestFlow.inset()
   if(dock)inset.bottom=Math.max(inset.bottom,dock+(small()?60:0))
 }
 return inset
}
function controlInsets(){
 if(daylight.active){
   if(innerWidth<800&&daylight.width())return {top:10,bottom:10,left:10,right:10}
   if(innerWidth<800)return {top:12,bottom:Math.max(12,daylight.inset()-2*(innerHeight-$('stage').parentElement.getBoundingClientRect().bottom)+10),left:10,right:10}
   return {top:clean?64:73,bottom:17,left:20,right:clean?20:78}
 }
 if(clean){const safe=Math.max(25,Math.min(innerHeight*.047,64));return {top:safe,bottom:safe,right:safe,left:safe}}
 if(small()&&innerHeight<=540)return {top:26,bottom:27,left:40,right:47}
 if(small())return {top:143,bottom:(state.mode==='building'&&state.stops.length)||(state.mode==='city'&&innerWidth<=500)?119:76,left:12,right:12}
 const gap=innerWidth*.025+57
 return {top:Math.min(innerHeight*.095,103),bottom:Math.min(innerHeight*.034,44),left:gap,right:gap}
}
function assembling(active,paused){
 animating=active
 const b=$('build')
 b.replaceChildren(icon(!active?'motion':paused?'play':'pause'))
 title(b,!active?'Replay assembly':paused?'Continue assembly':'Pause assembly')
}
// The WebGL mesh slots are fixed in local space. Display them in the
// same room-relative clockwise order as the guest planner after rotation.
function cardTables(){
 const layout=view?.tableLayout()??[]
 return cardLayout(layout)?hallCardRows(layout):[]
}
const tableTitles=new Map()
let selectedPiece=null,selectedSet=null
function itemTitle(piece){
 const label=isDeck(piece)?'Platform':piece.category==='chair'?'Chair':piece.category==='table'?'Table':'Item'
 const fallback=label+' '+String(tableIndex+1).padStart(2,'0')
 const name=selectedSet?.title??(piece.stacked?(isDeck(piece)?'Platform stack':'Chair stack'):tableTitles.get(piece.id))
 const text=document.createElement('span')
 text.dir='auto'
 text.textContent=name||fallback
 $('tableno').replaceChildren(icon('fit'),text)
 $('tableno').title=selectedSet?'Focus the selection or return to the room':(name?fallback+' · '+name+' · ':'')+'Focus this item or return to the room'
}
function updateTitles(tables,names){
 tableTitles.clear()
 names?.forEach((name,i)=>{if(name)tableTitles.set(tables[i].id,name)})
 if(selectedPiece)itemTitle(selectedPiece)
}
function refreshCards(){
 const {tables,tableNames,groups}=visibleHallCards(view?.tableLayout()??[])
 updateTitles(tables,tableNames)
 view?.setNameCards(groups)
}
let externalPlan=false
window.addEventListener('storage',e=>{
 if(!e.key||e.key===hallKey)externalPlan=true
 if(e.key===hallKey+'/piece-groups')view?.groupsChanged?.()
 if(!e.key||e.key===cardStorageKey(HALL_PLAN)||e.key==='vv:hall-review:06:2:room/'+HALL_PLAN)refreshCards()
})
function settingsAt(index){
 const layout=view.tableLayout(), item=layout[index]
 if(item?.category!=='table')return
 if(externalPlan||!view.canResizeSeats()){
   notice('Reopen the latest room before changing table settings.')
   return
 }
 const label=tableTitles.get(item.id)||'Table '+String(index+1).padStart(2,'0')
 editService({item,label,count:layout.filter(t=>t.dining).length,async save(options,all){
   const pending=!externalPlan&&prepareService(item.id,options,all)
   if(!pending)throw Error('Stale room')
   const kit=await view.prepareSeats(pending.layout)
   let committed=false
   try{committed=!externalPlan&&pending.commit()}
   finally{if(!committed)kit.discard()}
   if(!committed)throw Error('Concurrent edit')
   kit.apply(false)
   refreshCards()
   notice('Table settings saved on this device.')
 }})
}
function cardsAt(pick,direct=false){
 if(!$('instructions').hidden){notice('Save the layout before editing this table.');return}
 const tables=cardTables()
 if(!tables[pick.index]){
   if(!direct)settingsAt(pick.index)
   return
 }
 const show=direct?openCards:tableMenu
 show({...pick,planId:HALL_PLAN,tables,room:{name:'Grand Hall',hall:true,width:21.135,height:10.59},
   settings:()=>settingsAt(pick.index),
   inspect:walking?undefined:()=>view.inspect(),
   preview:groups=>groups?view.setNameCards(groups):refreshCards(),
   prepareChairs:layout=>view.prepareSeats(layout),
   canResize:()=>view.canResizeSeats(),
   party:()=>{location.href='./plan/index.html?sample=seating&party='+(pick.index+1)+'#/?space=grand-hall'},
   onSave:(groups,names,renamed,roomChanged)=>{
     if(roomChanged){
       // Rebase rigid drags and rotations on the newly committed chair IDs.
       externalPlan=!readHall()
       refreshCards()
     }else{
       if(renamed)updateTitles(tables,names)
       view.setNameCards(groups)
     }
     notice(roomChanged?'Seating saved on this device.':renamed?'Changes saved on this device.':'Name cards saved on this device.')
   }
 })
}
let tableIndex=-1
$('cards').onclick=()=>cardsAt({index:tableIndex,seat:null},true)
function selection(i,count,p,linked,issue,many=null){
 const changed=tableIndex!==i||selectedPiece?.id!==p?.id||layers(selectedPiece)!==layers(p)||selectedSet?.title!==many?.title
 selectedSet=many
 $('table').classList.toggle('multiple',!!many)
 selectedPiece=i<0?null:p
 tableIndex=i
 $('table').hidden=i<0
 if(i<0)return
 if(changed){
   itemTitle(p)
   $('seat').onclick=()=>{location.href='./plan/index.html?sample=seating&party='+(i+1)+'#/?space=grand-hall'}
 }
 // Position measured from the room's upper-left corner.
 const countLabel=p.stacked?stackLabel(p):p.seats.length?p.seats.length+(p.seats.length===1?' seat':' seats'):p.slug.replaceAll('-',' ')
 const heading=(linked?'':'Preview · ')+(many?.detail??countLabel)
 const position=many?'':' · '+(p.x+10.5675).toFixed(2)+' m × '+(p.z+5.295).toFixed(2)+' m'
 const pos=heading+position
 const coord=$('coord')
 if(coord.textContent!==pos){
   if(p.stacked&&!many){
     const details=document.createElement('span')
     details.textContent=position
     coord.replaceChildren(heading,details)
   }else coord.textContent=pos
 }
 $('undo').disabled=!count
 $('warning').hidden=!issue
 const warning=issue?(issue.name.endsWith('shelf')?'Overlaps the ':'Blocks the ')+issue.name:''
 if($('door').textContent!==warning)$('door').textContent=warning
 $('clear').hidden=!issue?.next
 $('cards').hidden=!!many||!linked||stackable(p)||!cardTables().length
 $('seat').hidden=!!many||!linked||!p.seats.length||i>=8||!cardTables().length
 const stack=$('stackPieces')
 stack.hidden=many?!many.stack:!stackable(p)
 stack.disabled=!many&&!!stackIssue(p,layers(p)+1)
 const stackText=many?'Stack '+many.stack:stack.disabled?'Stack full':'Stack +1'
 if(!stack.hidden&&stack.textContent!==stackText)stack.textContent=stackText
 stack.title=many?'Stack the selected pieces on the active one':'Add a matching piece on top'
 $('stackTen').hidden=!!many||stack.hidden||isDeck(p)||layers(p)>=9
 $('splitPiece').hidden=!!many||!p.stacked
 $('wholeStage').hidden=!!many||!isDeck(p)||joinedDecks(view?.tableLayout()??[],i).length<2
 $('table').classList.toggle('pile',!stack.hidden)
 $('matchPieces').hidden=!!many||p.category!=='chair'||!!p.stacked
 $('joinPieces').hidden=$('lineUp').hidden=!many
 if(many){
   const button=$('joinPieces')
   button.replaceChildren(icon('link'),many.grouped?'Ungroup':'Group')
   button.title=many.grouped?'Move separately again':'Keep these pieces together in the 3D planner'
   button.setAttribute('aria-keyshortcuts',many.grouped?'Control+Shift+g Meta+Shift+g':'Control+g Meta+g')
   button.classList.toggle('joined',many.grouped)
 }

}
// Older or externally edited drafts remain intact until the user chooses a fix.
function reviewExits(presenting=false){
 if(state.mode!=='room'||state.active!==hall||!state.linen)return true
 const index=firstBlockedExit(view.tableLayout())
 if(index<0)return true
 if(clean)present(false)
 view.select(index)
 if(presenting)notice('Move the selected item clear of the doorway before presenting.')
 return false
}
let entranceAnnounced=false
function ready(disconnected){
 reviewExits()
 if(!disconnected&&!entranceAnnounced&&entranceMoves&&state.mode==='room'&&state.active===hall&&state.linen){
   notice(entranceMoves+(entranceMoves===1?' chair moved':' chairs moved')+' to keep the main doors clear. Seat count unchanged.')
   entranceAnnounced=true
 }
 $('instructions').hidden=!disconnected
 $('instructions').replaceChildren()
 if(disconnected&&view?.tableLayout()?.length){
   const keep=create('button',{textContent:'Replace draft',type:'button',className:'dark'})
   keep.onclick=()=>layOut(null,null,false,view.tableLayout())
   $('instructions').append('Preview only',keep)
 }else if(disconnected)$('instructions').textContent='The saved 2D plan could not be opened.'
}
const daylight=dayPanel({state,plannedDate:planRecord.plan.date,data,view:()=>view,icon,notice,persist,closeRooms:()=>panel(''),relist:stops})
const candles=candleControl($('candleMotion'),$('candleAuto'),query,()=>reduced,()=>view?.refresh())
const desk=lightingPanel({state,data,view:()=>view,daylight,icon,notice})
const inviteRoom=roomInvitation({state,data,daylight,persist,stops,refresh,notice,
  reduced:()=>reduced,hallLayout:()=>view?.tableLayout?.()})
// A room preview only draws on the current storey. Picking, adding rooms and
// scheduling remain on their existing explicit actions.
let previewOwner=null
function clearPreview(){
 if(!previewOwner)return
 previewOwner=null
 view?.previewRoom(null)
}
function previewOn(button,id){
 function begin(){
   previewOwner=button
   view?.previewRoom(id)
 }
 function end(){if(previewOwner===button)clearPreview()}
 button.onpointerenter=e=>{if(e.pointerType!=='touch'&&!e.buttons)begin()}
 button.onpointerleave=button.onpointercancel=button.onblur=end
 button.onfocus=()=>{if(button.matches(':focus-visible'))begin()}
 button.onpointerdown=end
}
async function neighbour(id){
 clearPreview()
 if(state.mode!=='room'||id===state.active)return enter(id)
 if(!view||!$('busy').hidden)return
 const current=latest
 // Keep the partially drawn room while the optional schedule invitation is open.
 view.previewRoom(id)
 try{
   const answer=await inviteRoom(id)
   if(answer&&current===latest)enter(id,typeof answer==='function'?answer:undefined)
 }finally{if(current===latest)view.previewRoom(null)}
}
const guestFlow=guestFlowDesk({
 state,read:()=>planRecord,view:()=>view,notice,choose:()=>chooseRooms(null,true),event:()=>go('event'),
 save(base,flow){
   if(base.raw!==planRecord.raw)throw Error('The event has changed. Reopen Guest flow to review it.')
   planRecord=storePlan(base,{...base.plan,flow})
 }
})
const activityLabel=$('busy').querySelector('.vv-activity-status__label')
const defaultActivity=activityLabel.textContent
// The lightweight drawing follows the user's motion preference even if
// software rendering automatically shortens the larger camera moves.
// Read the same live preference for a click before the media query's
// change listener has had a chance to update the buttons.
const drawSketch=new URLSearchParams(location.search).get('sketch')==='draw'
const reduceSketch=()=>motionChoice??(reduce.matches&&!drawSketch)
const reduceScene=()=>(motionChoice??reduce.matches)||(motionChoice===null&&!!view?.software)
const ui={flow:()=>!showOrder||state.mode!=='building'?guestFlow.frame():null,reduceSketch,preparing:text=>{activityLabel.textContent=text},neighbour,tableMenu:pick=>cardsAt(pick),tablesReady:refreshCards,candle:candles.enabled,locate,pathPoints,followStop,metres,shot:cityShot,lamp:desk.tap,lampHint:desk.hint,hideLamp:desk.hide,mark:desk.mark,cloth:daylight.toggle,clothMotion:daylight.clothMotion,clothFrame:daylight.clothFrame,floor:i=>{state.level=i;go("floor")},panelWidth,insets,notice,ready,enter,selection,assembling,reduced:reduceScene,clean:()=>clean,busy:(v,glide=false)=>{$('busy').classList.toggle('in-place',v&&glide);$('busy').hidden=!v;if(!v)activityLabel.textContent=defaultActivity;  for(const id of ['tools','topTools','table','pins','itinerary','pathButton','flowDock','guestFlow','venueSpot','cityDesk','dayPanel','lightDock','stageList'])$(id).inert=v},
 wider:mode=>{if($('busy').hidden)go(mode==='building'?'city':mode==='city'?'building':mode==='room'&&state.stops.length>1?'event':'building')}}
const tour=surveyTour({
 data,reduced:()=>reduced,busy:ui.busy,notice,
 exit(){
   document.body.classList.remove('clean')
   document.title=$('heading').textContent+' · Venviewer'
   main.focus({preventScroll:true});view?.refresh()
 },
 model(id){
   if(id!==hall){enter(id);return}
   if(state.active===hall&&state.mode==='room')present(true,true)
   else{state.active=hall;state.mode='room';display().then(()=>{if(state.active===hall&&state.mode==='room'&&rendered)present(true,true)})}
 }
})
function survey(id){
 daylight.show(false)
 if(clean)present(false)
 panel('')
 view?.still()
 document.body.classList.add('clean')
 tour.open(id)
}
function stops(){
 guestFlow.sync()
 pressed($('pathButton'),showOrder)
 $('pathButton').hidden=state.mode!=='building'||!state.stops.length
 view?.refreshPath?.()
 const box=$('stops')
 if(box.contains(previewOwner))clearPreview()
 let selectedStop=null
 box.replaceChildren()
 for(const [i,s] of state.stops.entries()){
 const b=create('button',{className:'stop',onclick:()=>followStop(s.id)},create('time',{textContent:daylight.localLabel(s)}),create('span',{},create('b',{textContent:data[s.id].name}),create('small',{textContent:s.use})))
 if(i)box.append(create('span',{className:'arrow',textContent:'→'}))
 previewOn(b,s.id)
 pressed(b,state.mode==='room'&&state.active===s.id);box.append(b)
 if(b.getAttribute('aria-pressed')==='true')selectedStop=b
 }
 if(selectedStop)box.scrollLeft=selectedStop.offsetLeft-box.offsetLeft-box.clientWidth/2+selectedStop.clientWidth/2
 $('eventTimes').hidden=!state.stops.length
 $('edit').replaceChildren(icon('edit'),state.stops.length?'Change rooms':'Schedule')
 $('edit').onclick=state.stops.length?()=>chooseRooms():()=>panel('edit')
 if(!state.stops.length)box.append(create('button',{onclick:()=>chooseRooms()},icon('plus'),'Choose rooms'))
}
async function display(keep=false,previewSettings=false,afterOpen,prior=null){
 const job=++latest
 const m=state.mode,d=data[state.active],room=m==='room',event=m==='event',city=m==='city'
 document.querySelectorAll('[data-view]').forEach(b=>pressed(b,b.dataset.view===m||m==='floor'&&b.dataset.view==='building'))
 const names={room:d.name,building:'Trades Hall',city:'Glasgow',event:'Event rooms',floor:floors[state.level]}
 const notes={room:floors[d.level],building:'Exploded view  /  Three floors',city:'Trades Hall  /  Glassford Street',event:state.stops.length+(state.stops.length===1?' room':' rooms')+(new Set(state.stops.map(s=>data[s.id].level)).size>1?'  /  Floors separated':''),floor:'Trades Hall'}
 $('heading').textContent=names[m];$('kicker').textContent=flowExample?'Example · Changes last this visit':notes[m]
 document.title=names[m]+' · Venviewer'
 $('layOut').hidden=!room||state.active!==hall
 $('plan').hidden=!(room&&d.slug)&&m!=='building'&&m!=='floor'
 $('plan').replaceChildren(icon('plan'),room?'2D plan':'Floor plans')
 document.body.classList.toggle('dollhouse',m==='building'||m==='floor')
 $('inside').hidden=!room
 const walk=state.active===hall
 $('inside').dataset.i=walk?'walk':'eye'
 $('inside').replaceChildren(...(walk?[icon('walk')]:[icon('eye'),'Step inside']))
 $('inside').title=walk?'Step inside · Walk and arrange furniture':'Step inside'
 $('present').title=room?'Present the current room layout':'Present this view'
 $('photograph').hidden=!(room&&state.active===hall)&&m!=='building'&&m!=='floor'
 $('photograph').replaceChildren(icon('eye'),room?'Survey':'Walk through')
 $('orbit').hidden=m!=='building'
 $('orbit').setAttribute('aria-pressed','false')
 $('orbit').replaceChildren(icon('play'),'Orbit')
 $('cityDesk').hidden=!city
 $('venueSpot').hidden=true
 layerMenu(false)
 document.body.classList.toggle('metropolis',city)
 $('build').hidden=city
 $('linen').hidden=city||room&&![hall,'saloon','reception'].includes(state.active)
 pressed($('linen'),state.linen)
 title($('linen'),state.linen?'Hide furniture':'Show furniture')
 daylight.refresh()
 stops()
 try{
 await view.arrange(previewSettings?{...state,linen:true}:state,keep)
 if(job!==latest)return false
 afterOpen?.()
 rendered=structuredClone(state)
 return true
 }catch(e){
 console.error(e)
 if(job!==latest)return
 if(prior){Object.assign(state,prior)}
 if(rendered){
   const failed=names[m]
   const current={stops:state.stops,linen:state.linen,openings:state.openings,lights:state.lights}
   Object.assign(state,rendered,current);rendered=null;panel('')
   if(await display())notice('Couldn’t open '+failed+'. Your previous view is back. Try again when you’re ready.')
   return false
 }
 notice('The model couldn’t open. Reload this page to try again.',true)
 }
}
function go(m,keep=false,afterOpen){
 if(!view)return
 if(m==='event'&&!state.stops.length){chooseRooms(null,true);return}
 if(!keep){daylight.show(false);panel('')}
 state.mode=m
 display(keep,false,afterOpen)
}
function enter(id,afterOpen){
 state.active=id;state.level=data[id].level
 go('room',false,afterOpen)
}
function change(id){
 const idx=state.stops.findIndex(x=>x.id===id)
 if(idx<0){
 const time=state.stops.at(-1)?.time||'17:00'
 const t=String(Math.min(23,+time.slice(0,2)+1)).padStart(2,'0')+time.slice(2)
 state.stops.push({id,time:daylight.validate(t)?t:'02'+t.slice(2),use:data[id].use})
 daylight.orderStops()
 }else{
   if(planRecord.plan.entries.filter(e=>e.id===id).length>1&&!window.confirm('Remove every activity in '+data[id].name+' from your event?'))return
   state.stops.splice(idx,1)
 }
 persist()
 state.mode=state.stops.length?'event':'floor'
 if(!state.stops.length)state.level=data[id].level
 refresh()
 display(true)
 $('add-'+id).focus({preventScroll:true})
}

function refresh(){
 if(!drawer)return
 const edit=drawer==='edit'
 pressed($('inspect'),!edit);pressed($('schedule'),edit)
 const box=$('choices'),scroll=box.scrollTop
 if(box.contains(previewOwner))clearPreview()
 box.replaceChildren()
 if(edit){
   const label=create('label',{className:'eventDay'},'Event date')
   const field=create('input',{type:'date',value:daylight.at.date,min:'2000-01-01',max:'2099-12-31'})
   field.onchange=()=>{
     $('eventDate').value=field.value
     $('eventDate').onchange()
     field.value=daylight.at.date
     if(!$('clockWarning').hidden)notice($('clockWarning').textContent)
   }
   label.append(field);box.append(label)
 }
 for(const [i,label] of floors.entries()){
 const floor=create('button',{onclick:()=>{state.level=i;go('floor')}},'View floor')
 title(floor,'View '+label.toLowerCase())
 box.append(create('div',{className:'floor'},create('span',{className:'tiny',textContent:label}),floor))
 for(const [id,d] of Object.entries(data)){
 if(d.level!==i)continue
 const stop=state.stops.find(x=>x.id===id)
 const preview=create('button',{className:'open',onclick:()=>neighbour(id)},create('img',{src:['grand-hall','saloon','north','south','robert-adam','reception'].includes(id)?'./assets/booking/'+id+'-480.webp':file(d.pic||d.slug+'.jpg'),alt:'',loading:'lazy'}),d.name)
 previewOn(preview,id)
 pressed(preview,state.mode==='room'&&state.active===id)
 const toggle=create('button',{id:'add-'+id,className:'check',onclick:()=>change(id)},icon(stop?'check':'plus'))
 pressed(toggle,!!stop);title(toggle,(stop?'Remove ':'Add ')+d.name+(stop?' from event':' to event'))
 box.append(create('div',{className:'row'},preview,toggle))
 if(edit&&stop){
 const time=create('input',{type:'time',value:stop.pending?'':stop.time}),use=create('input',{type:'text',maxLength:30,value:stop.use})
 time.setAttribute('aria-label',d.name+' time');use.setAttribute('aria-label',d.name+' activity')
 time.onchange=()=>{
 if(!time.value){time.value=stop.pending?'':stop.time;return}
 if(!daylight.validate(time.value)){time.value=stop.pending?'':stop.time;return}
 stop.time=time.value;delete stop.pending;stop.fold=0;daylight.follow(stop);daylight.orderStops();persist();stops()
 if(state.mode==='event')display(true)
 }
 use.onchange=()=>{stop.use=use.value=use.value.trim()||d.use;persist();stops()}
 box.append(create('div',{className:'data'},time,use))
 }
 }
 }
 box.scrollTop=scroll
 $('show').textContent=state.stops.length?'See event · '+state.stops.length+(state.stops.length===1?' room':' rooms'):'See the building'
}
function panel(type){
 clearPreview()
 if(type){desk.hide();if(daylight.active)daylight.show(false)}
 drawer=type
 $('rooms').hidden=!drawer;$('browse').setAttribute('aria-expanded',String(!!drawer))
 document.body.classList.toggle('panel',!!drawer)
 refresh();view?.refresh()
}
function where(name){
 if($('handover').classList.contains('detached'))ui.manual(false)
 for(const b of document.querySelectorAll('[data-shot]'))pressed(b,b.dataset.shot===name)
 view.visit(name)
 main.focus({preventScroll:true})
}
const studio=rayStudio({
  snapshot(){
    const {date,minutes,fold,sky}=daylight.at
    const room=state.active
    const station=walking?document.querySelector('[data-shot][aria-pressed=true],#handover.detached'):null
    if(room===hall&&view.castStatus().playing)view.castControl('play',false)
    const job={room,shot:station?.dataset.shot||'overview',...view.tracePose(),
      at:{date,minutes,fold:fold===1?1:0},weather:sky,linen:state.linen,
      lights:{[room]:Array.from(state.lights[room])},openings:{[room]:Array.from(state.openings[room])}}
    return {job,roomName:data[room].name,shotName:station?.textContent||'Room view'}
  },notice
})
let priorTime=null
ui.presenting=()=>presenting
function present(v,walk=false,station=null){
 if(!view||rendering||!$('busy').hidden)return
 const returning=presenting&&!v
 assembly=false
 presenting=v&&!walk&&state.mode==='room'
 if(!presenting&&priorTime){
   const restore=priorTime;priorTime=null
   if(daylight.at.minutes===23*60+50)daylight.recall(restore)
 }
 daylight.show(false)
 desk.hide();clean=v;walking=walk;panel('')
 studio.enable(v&&state.mode==='room')
 document.body.classList.toggle('clean',v)
 document.body.classList.toggle('walking',walk)
 document.body.classList.toggle('presenting',presenting)
 document.body.classList.remove('unframed')
 $('showControls').hidden=$('skipDeal').hidden=true
 $('showWalk').hidden=state.active!==hall
 $('return').hidden=$('exposure').hidden=!v
 $('sights').hidden=!walk
 $('surveyLink').hidden=!walk
 $('light').hidden=false
 view.select(-1);view.still()
 where(station||(walk?(view.castStatus().enabled?'handover':'aisle'):null))
 if(returning)$('present').focus({preventScroll:true})
}
ui.balconyView=()=>present(true,true,'balcony')
const bayControls=$('balconyControls'),bayAction=$('balconyAction'),bayStep=$('balconyStep')
let lastBalcony=''
ui.balconyControls=(visible,open,ready,away,moving)=>{
  const signature=visible?[open,ready,away,moving].join('/'):''
  if(lastBalcony===signature)return
  lastBalcony=signature
  bayControls.hidden=!visible
  if(!visible)return
  bayAction.textContent=open?'Close balcony':'Open balcony'
  bayAction.hidden=away
  bayAction.disabled=moving
  bayStep.hidden=!ready||!open
  bayStep.disabled=moving
  bayStep.textContent=away?'Step inside':'Step outside'
}
bayAction.onclick=()=>{view.toggleBalcony();main.focus({preventScroll:true})}
bayStep.onclick=()=>{view.balconyStep();main.focus({preventScroll:true})}
$('inside').onclick=()=>state.active===hall?present(true,true):survey(state.active)
$('photograph').onclick=()=>survey(state.mode==='room'?state.active:state.mode==='building'?'foyer':['foyer',hall,'north'][state.level])
$('surveyLink').onclick=()=>survey(hall)
ui.manual=on=>{
 const follow=$('handover')
 follow.textContent=on?'Resume follow':'Follow staff'
 follow.title=on?'Follow staff again (0)':'Follow the rehearsal'
 follow.classList.toggle('detached',on)
 if(follow.dataset.shot==='handover'&&walking&&on)pressed(follow,false)
 if(!on&&walking&&!document.querySelector('[data-shot][aria-pressed=true]'))pressed(follow,true)
}
ui.orbit=on=>{
 $('orbit').setAttribute('aria-pressed',String(on))
 $('orbit').replaceChildren(icon(on?'pause':'play'),on?'Pause':'Orbit')
}
$('orbit').onclick=()=>view?.orbit()
for(const b of document.querySelectorAll('[data-shot]'))b.onclick=()=>where(b.dataset.shot)

function conceal(){
 view?.walkExit()
 daylight.show(false)
 document.body.classList.toggle('unframed')
 view?.refresh()
 main.focus({preventScroll:true})
}
$('reveal').onclick=conceal
$('hideShow').onclick=conceal
$('showWalk').onclick=()=>present(true,true)
main.addEventListener('click',()=>{if(document.pointerLockElement!==main&&document.body.classList.contains('unframed')&&!document.querySelector('dialog.nc[open]'))conceal()})
$('tourExport').onclick=$('capture').onclick=async()=>{
 if(rendering)return
 rendering=true
 daylight.show(false)
 const lab=$('busy').querySelector('.vv-activity-status__label')
 const text=lab.textContent
 lab.textContent='Rendering 4K…';ui.busy(true)
 $('showControls').inert=$('tour').inert=$('exposure').inert=$('sights').inert=true
 try{
 await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
 const blob=await (tour.active?tour.capture():view.still4K())
 const a=create('a',{href:URL.createObjectURL(blob),download:tour.active?'Venviewer-'+tour.name+'-4K.png':'Venviewer-'+(state.mode==='room'?state.active:state.mode)+'-'+(walking?document.querySelector('[data-shot][aria-pressed=true]')?.dataset.shot||'manual':'overview')+'-'+daylight.at.date+'-'+String(daylight.at.minutes/60|0).padStart(2,'0')+String(daylight.at.minutes%60).padStart(2,'0')+'-'+daylight.at.zone+'-4K.png'})
 document.body.append(a);a.click();a.remove()
 setTimeout(()=>URL.revokeObjectURL(a.href),120000)
 }catch(e){console.error(e);notice(e.message==='Incomplete skyline'?'City view interrupted. Let the skyline load, then try again.':'Couldn’t render the still. Check available graphics memory and try again.')}
 finally{lab.textContent=text;ui.busy(false);$('showControls').inert=$('tour').inert=$('exposure').inert=$('sights').inert=false;rendering=false}
}
$('return').onclick=()=>present(false)
const skipDeal=$('skipDeal'),again=$('againDeal')
function finishReveal(){
  assembly=false
  skipDeal.hidden=true
  if(!presenting)return
  document.body.classList.remove('unframed')
  $('showControls').hidden=false
  main.focus({preventScroll:true})
}
ui.revealEnded=()=>{if(assembly)finishReveal()}
function skipReveal(){
  if(assembly){view.still();finishReveal()}
  else view.deal.skip()
}
function applyMotion(){
  if(!reduced){view?.refresh();return}
  opening?.skip()
  if(presenting){
    if(assembly||view?.deal.running)skipReveal()
    else view?.refresh()
  }else view?.still()
}
function startDeal(manual=false,replay=false){
  if(!view||!rendered||rendering||!$('busy').hidden||view.deal.running||assembly)return
  if(state.mode!=='room'){present(true);return}
  if(state.active===hall&&view.castStatus().enabled){
    notice('End the rehearsal to present the room.')
    return
  }
  if(!reviewExits(true))return
  // A software renderer reduces incidental navigation. Only an actual
  // motion preference suppresses the requested film. Replay is one-shot.
  const still=!manual&&!replay&&(motionChoice??reduce.matches)
  const furnished=state.active===hall&&state.linen&&view.tableLayout().length>0
  if(furnished){
    priorTime??=daylight.at
    daylight.recall({...daylight.at,minutes:23*60+50,fold:0})
  }
  present(true,false,furnished?'banquet':null)
  document.body.classList.add('unframed')
  again.replaceChildren(icon(still?'play':'motion'),still?'Play reveal':'Replay')
  skipDeal.hidden=manual||still
  if(!skipDeal.hidden)skipDeal.focus({preventScroll:true})
  if(furnished){
    if(view.playDeal({manual,close:()=>{if(!manual)finishReveal()},reduced:still,sound:!manual}))return
    // A stale layout cannot safely drive the close-up. Return to the
    // composed room view without handing the pointer to the walk tools.
    present(true)
    document.body.classList.add('unframed')
    skipDeal.hidden=manual||still
  }
  if(still||manual){finishReveal();return}
  assembly=true
  view.replay()
}
skipDeal.onclick=skipReveal
again.onclick=()=>startDeal(false,true)
$('present').onclick=async()=>{
  if(externalPlan&&state.mode==='room'&&state.active===hall&&$('instructions').hidden){
    const layout=readHall()
    if(!layout){notice('Check the saved 2D plan before presenting.');return}
    try{
      externalPlan=false
      if(!await view.stagePlan({layout,commit:()=>!externalPlan})){externalPlan=true;return}
    }catch{externalPlan=true;notice('Reopen the 2D plan to review recent changes.');return}
  }
  startDeal()
}
async function layOut(style,count,temporary=false,shown=null,setting=null){
 if(!view||!rendered||rendering||clean||!$('busy').hidden||state.active!==hall||state.mode!=='room')return
 if(view.castStatus().enabled){notice('End the rehearsal to change the room.');return}
 try{
   daylight.show(false);panel('')
   if(externalPlan&&!temporary){notice('The draft changed in another tab. Reload it before replacing.');return}
   if(!await view.stagePlan(replacement(style,count,temporary,shown,setting),temporary))return
   state.linen=true;rendered.linen=true
   pressed($('linen'),true);title($('linen'),'Hide furniture')
   if(!temporary){
     if(query.has('example')){
       const url=new URL(location.href)
       for(const k of ['example','guests','view','preview','take'])url.searchParams.delete(k)
       window.history.replaceState(null,'',url)
     }
     persist()
   }
   if(temporary&&query.get('preview')==='layout')main.focus()
   else if(style)startDeal(temporary&&query.get('take')==='1')
   else{notice(shown?'Room saved. Restore the previous draft in Lay out.':'Previous layout restored.');main.focus()}
 }catch(error){
   if(error instanceof BlockedLayout){notice(error.message);return}
   console.warn('Grand Hall layout',error)
   notice('Couldn’t set the room. Check the 2D draft and available browser storage.')
 }
}
$('layOut').addEventListener('click',()=>view?.interrupt())
const layouts=layoutPanel({apply:layOut,undo:()=>layOut(null),restoreLabel})
window.addEventListener('keydown',e=>{
  if(!assembly&&!view?.deal.running)return
  if(e.key==='Escape'||e.key===' '||e.key==='Enter')skipReveal()
  else if(e.key==='Tab')return
  e.preventDefault();e.stopImmediatePropagation()
},true)
main.addEventListener('pointerdown',e=>{
  if(!presenting)return
  e.stopImmediatePropagation()
  if(assembly||view.deal.running)skipReveal()
},true)
main.addEventListener('wheel',e=>{
  if(!presenting)return
  e.preventDefault();e.stopImmediatePropagation()
},{capture:true,passive:false})
$('browse').onclick=()=>panel(drawer?'':'rooms')
$('deskReturn').hidden=false
 if(flowExample)$('deskReturn').textContent='My event'
$('close').onclick=()=>{panel('');$('browse').focus()}
$('show').onclick=()=>go(state.stops.length?'event':'building')
$('chooseMore').onclick=()=>chooseRooms()
$('eventTimes').onclick=()=>panel(drawer==='edit'?'':'edit')
$('inspect').onclick=()=>panel('rooms')
$('schedule').onclick=()=>panel('edit')
const movement=controls(()=>view,()=>!presenting&&!main.parentElement.inert&&!rendering&&$('busy').hidden&&!drawer&&!daylight.active&&!tour.active&&!studio.open&&!document.querySelector('.vv-choose[open],#layoutPanel[open],#serviceDialog[open],#flowEditor[open]')&&!$('guide').open&&$('lightDock').hidden,()=>reduced,notice)
const edgePan=$('edgePan')
const edgeKey='vv:studio:room-edge-pan'
try{edgePan.checked=localStorage.getItem(edgeKey)!=='off'}catch{}
edgePan.onchange=()=>{
  try{localStorage.setItem(edgeKey,edgePan.checked?'on':'off')}catch{}
}
Object.assign(ui,movement,{edgePan:()=>edgePan.checked,openingVisible:()=>$('busy').hasAttribute('data-opening'),busyNow:()=>!$('busy').hidden||rendering||studio.open})
document.addEventListener('pointerdown',e=>{
  if(e.target!==main)view?.cancelHand()
  if(!fixedMessage)$('toast').hidden=true
},true)
document.addEventListener('focusin',e=>{if(e.target!==main&&walking)view?.interrupt()})
reduce.addEventListener('change',()=>{
  if(motionChoice!==null)return
  reduced=reduceScene();updateMotion();movement.sync()
  applyMotion()
})
$('exit').onclick=()=>$('guide').close()
$('motion').onclick=()=>{reduced=motionChoice=!reduced;persist();updateMotion();applyMotion()}
$('motion').addEventListener('click',movement.sync)
$('inheritMotion').onclick=()=>{
  motionChoice=null;reduced=reduceScene()
  persist();updateMotion();movement.sync()
  applyMotion()
  $('motion').focus({preventScroll:true})
}
updateMotion()
$('near').onclick=()=>view?.zoom(1.23)
$('far').onclick=()=>view?.zoom(.812)
$('home').onclick=()=>view?.home()
$('flip').onclick=()=>view?.turn()
$('build').onclick=()=>animating?view?.pause():view?.replay()
$('linen').onclick=()=>{state.linen=!state.linen;persist();display(true)}
$('plan').onclick=()=>{location.href=state.mode==='room'?'./plan/index.html?sample=seating#/?space='+data[state.active].slug:'./positions.html'}
ui.canSelect=active=>{
 const button=$('selectPieces')
 if(button.hidden===active)button.hidden=!active
}
ui.selectMode=active=>{
 pressed($('selectPieces'),active)
 $('pickHint').hidden=!active
}
function editSelection(action){
 view?.mutate(action)
 main.focus({preventScroll:true})
}
$('selectPieces').onclick=()=>editSelection('select')
$('joinPieces').onclick=()=>editSelection(selectedSet?.grouped?'ungroup':'group')
$('lineUp').onclick=()=>editSelection('align')
$('matchPieces').onclick=()=>editSelection('match')
$('stackPieces').onclick=()=>editSelection('stack')
$('stackTen').onclick=()=>editSelection('ten')
$('splitPiece').onclick=()=>editSelection('split')
$('wholeStage').onclick=()=>editSelection('stage')
$('clear').onclick=()=>{view.mutate('clear');main.focus()}
$('tableno').onclick=()=>view.inspect()
$('restore').onclick=()=>{view.mutate('reset');$('restore').blur()}
$('rotate').onclick=()=>editSelection('rotate')
$('undo').onclick=()=>editSelection('undo')
$('deselect').onclick=()=>editSelection('done')
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>go(b.dataset.view))
window.addEventListener('keydown',e=>{
 if(document.querySelector('.vv-choose[open],#layoutPanel[open],#serviceDialog[open],#flowEditor[open]')||main.parentElement.inert||$('guide').open||rendering||studio.open)return
 if(e.key==='Escape'&&!$('mapSheet').hidden){layerMenu(false,true);e.preventDefault();return}
 if(walking&&view?.walkKey(e))return
 if(e.key==='Escape'&&view?.releaseMouse()){e.preventDefault();return}
 if(e.key==='Escape'&&view?.cancelHand()){e.preventDefault();return}
 if(!$('busy').hidden)return
 if(tour.active){tour.keys(e);return}
 if(e.key==='Escape'&&!$('lightDock').hidden){desk.hide();main.focus();return}
 if(e.key==='Escape'&&daylight.active){daylight.dismiss();return}
 if(e.target.tagName==='INPUT'||e.target.tagName==='SELECT'||e.target.closest?.('#dayPanel,#lightDock'))return
 if(e.altKey&&!e.ctrlKey&&!e.metaKey&&e.code==='KeyP'&&!e.repeat){
   e.preventDefault();view?.setMeter(!$('showMeter').checked);return
 }
 if(walking&&e.code==='Space'&&e.target===main&&document.pointerLockElement!==main&&view.castStatus().enabled){
    e.preventDefault()
    if(!e.repeat)view.castControl('play',!view.castStatus().playing)
    return
 }
 if((walking||ui.presenting?.())&&e.key.toLowerCase()==='h'){conceal();return}
 if(e.key==='Escape'&&clean){present(false);return}
 if(ui.presenting?.())return
 if(e.key==='Escape'&&drawer){panel('');$('browse').focus();return}
 if(['INPUT','SELECT'].includes(e.target.tagName))return
 view?.keys(e)
})
// Bring up the film as soon as the renderer identifies its hardware.
// Never create a second player when the survey is ready to take over.
let opening=null
ui.filmOpening=()=>!!opening&&!opening.closed
ui.onRenderer=software=>{
 if(opening||!welcome||state.mode!=='city'||reduced||software&&motionChoice===null||!canProject())return
 opening=openFilm(true)
}
function closeOpening(){
 opening?.close()
 opening=null
}
async function chooseRooms(film=null,openEvent=false){
 guestFlow.pause()
 if(flowExample){location.assign('./index.html?view=rooms');return}
 if(document.querySelector('.vv-choose[open]'))return
 const pause=film?.querySelector('[data-hold]')
 const resume=pause&&film.classList.contains('film-visit')&&!film.classList.contains('in-foyer')&&pause.getAttribute('aria-label')==='Pause'
 if(resume)pause.click()
 // A cancelled visit never navigates away from an in-progress scene.
 const prior=planRecord.raw
 await roomSelection({source:film?'visit':'model'})
 const next=readEvent()
 if(prior!==next.raw&&next.available){
   planRecord=next
   state.stops=uniqueStops(next.plan)
   if(next.plan.date&&next.plan.date!==daylight.at.date)daylight.recall({...daylight.at,date:next.plan.date,minutes:780,fold:0})
   stops()
   if(view&&!film){
     panel('')
     if(openEvent&&state.stops.length&&state.mode!=='event'){
       go('event')
     }else if(state.mode==='event'){
       if(!state.stops.length)state.mode='building'
       await display(true)
     }else view.refresh()
   }
 }
 if(resume&&pause.isConnected&&pause.getAttribute('aria-label')==='Play')pause.click()
}
document.addEventListener('click',event=>{
 const pick=event.target.closest?.('[data-pick-rooms]')
 if(pick)chooseRooms(pick.closest('.vv-arrival'))
})
try{
 view=await makeScene(main,ui)
 if(welcome&&!opening)ui.onRenderer(view.software)
 $('showMeter').disabled=query.get('benchmark')==='1'
 $('showMeter').onchange=e=>view.setMeter(e.target.checked)
 $('hideMeter').onclick=()=>{view.setMeter(false);main.focus()}
 cameraPanel(state,view,notice,()=>reduced)
 castDesk=rehearsalDesk(view,ui,where,notice)
 if(view.software){
   if(motionChoice===null){reduced=true;updateMotion();movement.sync()}
   $('hardware').hidden=false
 }
 const review=query.get('preview')==='textures'&&query.get('view')==='inside'&&state.active===hall
 const player=review?await import('./tourPlayer.js'):null
 // An editable room preview shares the temporary deal layout. Orbit it
 // immediately and leave the saved draft alone until Replace draft.
 const previewLayout=query.get('preview')==='layout'&&query.get('view')==='room'
 const previewDeal=query.get('preview')==='deal'&&query.get('view')==='inside'
 const samplePlan=(previewLayout||previewDeal)&&state.active===hall?example(query):null
 if(samplePlan)state.linen=true
 await display(false,review)
 if(rendered&&previewLayout&&samplePlan)await layOut(samplePlan.style,samplePlan.count,true)
 if(rendered&&query.get('arrange')==='1'&&state.mode==='room'&&state.active===hall)layouts.open()
 if(rendered&&welcome&&state.mode==='city'&&(!plainEntry||!reduced)){
   // The automatic film owns its first frame. A live fly-in still
   // needs the actual street projection as its starting position.
   const enter=()=>{
     try{
       if(state.mode!=='city')return
       // An intentional early dismissal is a visit too. Never replay it
       // on the next launch, and never write the visitor's event record.
       if(!opening?.closed&&!view.enterHall(true,opening))return
       opening=null
       try{localStorage.setItem(firstFlight,'1')}catch{}
     }finally{closeOpening()}
   }
   if(opening)enter()
   else requestAnimationFrame(enter)
 }else closeOpening()
 if(rendered&&state.mode==='city'&&query.get('shot'))view.shot(query.get('shot'),true)
 if(rendered&&query.get('view')==='rehearsal'&&state.active===hall&&state.mode==='room'){
   present(true,true)
   await castDesk.open()
   // A gallery link restages the pose without editing the event clock,
   // room arrangement, optics or saved lighting stages.
   const moment=query.get('moment')
   if(view.castStatus().enabled&&view.castStatus().available&&
       moment!==null&&/^(?:0|[1-9][0-9]?)(?:\.[0-9]{1,3})?$/.test(moment)){
      if(query.get('roles')==='reversed')view.castControl('swap')
      view.castControl('seek',Number(moment))
   }
 }
 else if(rendered&&query.get('view')==='inside'&&state.active===hall){
   // Open the matching dinner camera and preview time without editing a stop
   // or saving a new default lighting state. Keep the chosen date and weather.
   const dinner=query.get('preview')==='dinner'
   const deal=query.get('preview')==='deal'
   const doors=query.get('preview')==='doors'
   if(dinner)daylight.recall({...daylight.at,minutes:23*60+50,fold:0})
   if(deal&&samplePlan)await layOut(samplePlan.style,samplePlan.count,true)
   else if(deal)startDeal(query.get('take')==='1')
   else if(query.get('preview')==='window')present(true,true,'window')
   else present(true,true,query.get('preview')==='balcony'?'balcony':doors?'entry':dinner?'supper':review?'aisle':null)
   if(query.get('take')==='1'){
     window.studioTake={
       frame:t=>view.dealFrame(t),start:()=>startDeal(true),
       beats:()=>view.deal.beats,layout:()=>view.tableLayout(),
       skip:()=>view.deal.skip(),exit:()=>present(false),
       select:i=>view.pick(i),edit:(op,a,b)=>view.mutate(op,a,b)
     }
   }
   if(doors&&walking){
     // Start the Entrance view facing the doorcase. The existing control
     // turns back into the room. Camera exports always use the live pose.
     view.visit('doors')
     conceal()
   }
   if(player&&walking){
     conceal()
     player.offerTour({view,canvas:main,icon,create,onExit(){
       document.body.classList.remove('unframed')
       if(!state.linen)display(true)
       else daylight.refresh()
       where('aisle')
     }})
   }
 }
 else if(rendered&&['inside','survey'].includes(query.get('view')))survey(state.active)
}catch(e){
 closeOpening()
 console.error(e)
 $('busy').hidden=true
 notice('Couldn’t open the model. Check that hardware graphics are enabled, then reload.',true)
}
