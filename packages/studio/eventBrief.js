import {sunAt} from './sun.js'

const floors=['Ground floor','First floor','Second floor']
const clean=v=>String(v??'').trim()
const capitalized=v=>clean(v).slice(0,1).toLocaleUpperCase('en-GB')+clean(v).slice(1)
const count=v=>/^\d+$/.test(clean(v))?clean(v)+(Number(v)===1?' guest':' guests'):''
const line=(...parts)=>parts.filter(Boolean).join(' · ')
const clock=/^(?:[01]\d|2[0-3]):[0-5]\d$/

function node(tag,cls,text){
  const el=document.createElement(tag)
  if(cls)el.className=cls
  if(text)el.textContent=text
  return el
}

function moment(date,time,fold){
  if(!clock.test(time))return {order:Infinity,text:'Time to confirm'}
  const minutes=Number(time.slice(0,2))*60+Number(time.slice(3))
  if(!date)return {order:minutes,text:time}
  try{
    const t=sunAt(date,minutes,Number(fold)===1?1:0)
    return {order:t.utcMs,text:t.ambiguous?time+' '+t.zone:time}
  }catch{
    return {order:Infinity,text:time+' (check time)'}
  }
}

// Assemble a snapshot for both formats. Room counts can include the same
// guests several times and must never be added to calculate attendance.
function sheet({title,date,guests,notes,entries,data,exclusive,questions,warnings=[],enquiryChecks=[]},enquiry){
  const paper=node('article','vv-brief-page')
  const day=new Date(date+'T12:00:00Z')
  const dayLabel=Number.isFinite(day.getTime())&&day.toISOString().slice(0,10)===date?
    day.toLocaleDateString('en-GB',{dateStyle:'full',timeZone:'UTC'}):'Date to be agreed'
  const heading=clean(title)||(enquiry?'Venue enquiry':'Event brief')
  const meta=line(dayLabel,count(guests)?count(guests)+' in total':'Guests to confirm')
  const venue=enquiry?'Trades Hall Glasgow · Enquiry draft':'Trades Hall Glasgow · Draft for the team'
  const request=exclusive?' Could you also quote for exclusive hire?':''
  const status=enquiry?'Could you confirm availability, prices and access arrangements for these rooms?'+request+' Times are local to Glasgow.':
    'Glasgow time · Room hire and availability to confirm with the venue.'+(exclusive?' Exclusive hire requested.':'')
  const text=[venue,heading,meta,status]
  paper.append(node('div','vb-kicker',venue),node('h2','',heading),node('div','vb-meta',meta),node('p','vb-status',status))
  // Only venue-facing checks belong in an enquiry. Team warnings may
  // contain details from the planner that are private even in print.
  const checks=(enquiry?enquiryChecks:warnings).map(clean).filter(Boolean)
  if(checks.length){
    const label=enquiry?'Points to confirm':'Before the event'
    const review=node('section','vb-review')
    review.append(node('h3','vb-kicker',label))
    text.push('',label)
    for(const check of checks){
      review.append(node('p','vb-notes',check))
      text.push(check)
    }
    paper.append(review)
  }
  if(!enquiry&&clean(notes)){
    text.push('','Team notes',clean(notes))
    paper.append(node('h3','vb-kicker','Team notes'),node('p','vb-notes',clean(notes)))
  }
  const list=node('ol')
  const rows=entries.map(entry=>({...entry,...moment(date,entry.time,entry.fold)})).sort((a,b)=>a.order-b.order)
  for(const row of rows){
    const room=data[row.id]||{}
    const start=row.text
    const end=clean(row.finish)&&'Ends '+clean(row.finish)+(clock.test(row.finish)&&row.finish<row.time?' next day':'')
    const when=line(start,end)
    const where=line(clean(room.name)||'Room to confirm',floors[room.level])
    const activity=clean(row.use)||'Activity to confirm'
    const setup=(!enquiry&&clean(row.setupWindow))||(clean(row.setup)&&'Set up '+clean(row.setup))
    const spec=line(capitalized(row.layout),count(row.guests)||'Guests to confirm')
    const covers=!enquiry&&clean(row.covers)?line(clean(row.covers)+(Number(row.covers)===1?' cover':' covers'),row.coversReview&&'Check covers'):''
    const note=enquiry?'':clean(row.note)
    text.push('',when,activity,where,spec,...[setup,covers,note].filter(Boolean))
    const item=node('li'),times=node('div','vb-time',start),detail=node('div','vb-detail')
    if(end)times.append(node('span','',end))
    detail.append(node('h3','',activity),node('div','vb-where',where))
    detail.append(node('p','vb-spec',spec))
    if(setup)detail.append(node('p','vb-setup',setup))
    if(covers)detail.append(node('p',row.coversReview?'vb-check':'vb-covers',covers))
    if(note)detail.append(node('p','vb-notes',note))
    item.append(times,detail)
    list.append(item)
  }
  paper.append(list)
  if(clean(questions)){
    text.push('','Questions for the venue',clean(questions))
    paper.append(node('h3','vb-kicker','Questions for the venue'),node('p','vb-notes',clean(questions)))
  }
  return {paper,plain:text.join('\n'),checks:checks.length}
}

export function showBrief(options){
  const {returnTo=document.activeElement}=options
  const previous=document.querySelector('dialog.vv-brief')
  if(previous)return previous
  const teamSheet=sheet(options,false),requestSheet=sheet(options,true)
  let current=teamSheet
  const dialog=node('dialog','vv-brief')
  dialog.setAttribute('aria-label','Event brief')
  const style=node('style','',styles)
  const top=node('div','vb-top'),close=node('button','','Close')
  const team=node('button','','Team brief'),request=node('button','','Venue enquiry')
  top.append(team,request,close)
  const view=node('div','vb-view')
  view.tabIndex=0
  view.setAttribute('role','region')
  view.setAttribute('aria-label','Preview')

  const actions=node('div','vb-actions'),copy=node('button','','Copy text'),print=node('button','','Print / PDF')
  const edit=node('button','vb-edit','Edit questions')
  edit.onclick=()=>{
    document.querySelector('.vv-choose')?.classList.add('desk-sharing')
    dialog.close('editQuestions')
  }
  const message=node('span','','Share only with your event team.')
  message.setAttribute('role','status')
  const manual=node('textarea')
  manual.setAttribute('aria-label','Event brief text to copy')
  manual.readOnly=true
  manual.hidden=true
  actions.append(message,edit,copy,print,manual)
  dialog.append(top,view,actions)
  // A native modal sits in the top layer and can clip printed pages. Print
  // a static sibling in normal flow, even if another modal is underneath.
  const printPage=node('div','vv-brief-print')
  function switchTo(enquiry){
    current=enquiry?requestSheet:teamSheet
    team.setAttribute('aria-pressed',String(!enquiry))
    request.setAttribute('aria-pressed',String(enquiry))
    edit.hidden=!enquiry||typeof options.editQuestions!=='function'
    copy.textContent=enquiry?'Copy enquiry':'Copy team brief'
    const review=current.checks?'Review '+current.checks+(current.checks===1?' point. ':' points. '):''
    message.textContent=review+(enquiry?'Team notes excluded.':'For your team only.')
    manual.hidden=true
    manual.value=''
    manual.setAttribute('aria-label',enquiry?'Venue enquiry text to copy':'Team brief text to copy')
    view.replaceChildren(current.paper)
    view.scrollTop=0
    printPage.replaceChildren(current.paper.cloneNode(true))
    team.autofocus=!enquiry
    request.autofocus=enquiry
    if(dialog.open)(enquiry?request:team).focus({preventScroll:true})
  }
  team.onclick=()=>switchTo(false)
  request.onclick=()=>switchTo(true)
  switchTo(options.mode==='enquiry')
  document.head.append(style)
  document.body.append(dialog,printPage)
  dialog.onkeydown=dialog.onkeyup=event=>event.stopPropagation()
  close.onclick=()=>dialog.close()
  dialog.onclose=()=>{
    dialog.remove()
    printPage.remove()
    style.remove()
    if(dialog.returnValue==='editQuestions'&&typeof options.editQuestions==='function')return options.editQuestions()
    if(returnTo?.isConnected)returnTo.focus({preventScroll:true})
  }
  function selectText(){
    manual.hidden=false
    manual.value=current.plain
    manual.focus()
    manual.select()
    message.textContent='Copy the selected text using your device.'
  }
  copy.onclick=async()=>{
    if(!manual.hidden)return selectText()
    const source=current
    try{
      await navigator.clipboard.writeText(source.plain)
      if(source===current)message.textContent=source===teamSheet?'Team brief copied. Keep it private.':'Enquiry copied. Nothing sent.'
    }catch{if(dialog.open&&source===current)selectText()}
  }
  print.onclick=()=>{
    try{window.print()}
    catch{message.textContent='Printing unavailable. Choose Copy text.'}
  }
  dialog.showModal()
  return dialog
}

const styles=`
dialog.vv-brief{
 width:min(780px,96vw);height:min(910px,94dvh);max-width:none;max-height:none;overflow:hidden;
 padding:0;margin:auto;border:0;border-radius:5px;background:#a0ac9f;color:#14392e;
 box-shadow:0 24px 80px #08191560;grid-template-rows:auto minmax(0,1fr) auto
}
.vv-brief[open]{display:grid}
.vv-brief::backdrop{
 background:radial-gradient(ellipse 82% 106% at 7% 6%,#38574a 0%,#27493d 57%,transparent 57.2%),
 radial-gradient(ellipse 70% 95% at 95% 100%,#234438 60%,transparent 60.2%),#19392f
}
.vv-brief .vb-top,.vv-brief .vb-actions{display:flex;align-items:center;gap:10px;padding:10px 22px}
.vv-brief .vb-top{justify-content:space-between;background:#f9f4e7}
.vv-brief .vb-top button:last-child{margin-left:auto}
.vv-brief .vb-top button[aria-pressed]{border-color:transparent}
.vv-brief .vb-top button[aria-pressed=true]{background:#e7bea1;color:#14392e}
.vv-brief .vb-actions{background:#12352e;color:#fff7e7;flex-wrap:wrap;padding-block:15px}
.vv-brief .vb-actions span{margin-right:auto;line-height:1.4;flex:1 1 150px}
.vv-brief button{min-height:44px;border:1px solid #3455464d;border-radius:3px}
.vv-brief .vb-actions button{border-color:#ecf6f176}
.vv-brief .vb-actions .vb-edit{border-color:transparent;text-decoration:underline;text-underline-offset:4px;padding-inline:7px}
.vv-brief .vb-actions button:last-of-type{color:#12352e;background:#fff7e7}
.vv-brief .vb-actions button:hover:not(:disabled){background:#f0ceaf;color:#173a31}
.vv-brief .vb-actions button:focus-visible{outline-color:#efad73}
.vv-brief .vb-actions textarea{flex:1 1 100%;height:64px;resize:none;font:16px Inter,Arial,sans-serif;color:#14392e}
.vv-brief .vb-view{padding:18px;overflow:auto;overscroll-behavior:contain;background:linear-gradient(125deg,#9eaa9c 60%,#8c9d91 60%)}
.vv-brief .vv-brief-page{box-shadow:0 2px 4px #122d222a,0 10px 24px -12px #122d2280}
.vv-brief .vb-view:focus-visible{outline-offset:-4px}
.vv-brief-page{--gutter:clamp(18px,5vw,48px);background:#fcf8ed;padding:var(--gutter);font-size:15px;line-height:1.42;overflow-wrap:anywhere}
.vv-brief-page h2{font:clamp(34px,5.8vw,54px)/1 var(--serif);letter-spacing:-.035em;margin:12px 0 15px}
.vv-brief-page h3,.vv-brief-page p{margin:0;padding:0;line-height:1.42}
.vv-brief-page .vb-kicker{text-transform:uppercase;letter-spacing:.12em;color:#52655b;font-size:12px;font-weight:600}
.vv-brief-page .vb-meta{font-weight:600;background:#e7bea1;padding:12px 20px;margin:0 -15px 10px}
.vv-brief-page .vb-status{font-size:14px;color:#465f54;margin-bottom:22px}
.vv-brief-page .vb-notes{white-space:pre-wrap;margin-top:6px}
.vv-brief-page .vb-review{padding:13px 16px;border-left:3px solid #9b5129;background:#f6e8d6;font-size:14px}
.vv-brief-page .vb-review .vb-kicker,.vv-brief-page .vb-check{color:#85401f;font-weight:600}
.vv-brief-page .vb-review .vb-notes+.vb-notes{border-top:1px solid #88441f38;padding-top:6px}
.vv-brief-page ol{list-style:none;margin:20px 0 0;padding:0}
.vv-brief-page li{padding:16px 0;border-top:1px solid #38534742;display:grid;grid-template-columns:26% minmax(0,1fr)}
.vv-brief-page .vb-time{font-size:19px;color:#88441f;font-weight:600;font-variant-numeric:tabular-nums;padding-right:12px}
.vv-brief-page .vb-time span{display:block;font-size:14px;color:#465f54;font-weight:400;margin-top:3px}
.vv-brief-page .vb-detail h3{text-transform:none;font:29px/1.15 var(--serif);letter-spacing:-.015em}
.vv-brief-page .vb-where{font-weight:600}
.vv-brief-page .vb-kicker:not(:first-child){margin-top:16px}
.vv-brief-page .vb-detail h3+.vb-where{margin-top:3px}
.vv-brief-page .vb-detail{min-width:0}
.vv-brief-page .vb-spec{margin-top:4px}
.vv-brief-page :is(.vb-spec,.vb-setup,.vb-covers){color:#465f54}
.vv-brief-print{display:none}
.vv-brief-print>.vv-brief-page{font-size:inherit;color:inherit;padding:0;background:white}
@media screen and (max-width:600px){
 dialog.vv-brief{width:100vw;height:100dvh;border-radius:0}
 .vv-brief .vb-top,.vv-brief .vb-actions{padding:8px 14px}
 .vv-brief .vb-top{padding-inline:6px;gap:0;font-size:13px}
 .vv-brief .vb-top button{padding-inline:6px}
 .vv-brief .vb-actions{display:grid;grid-template-columns:1fr 1fr;gap:5px 8px;padding-bottom:max(10px,env(safe-area-inset-bottom))}
 .vv-brief .vb-actions span{font-size:13px}
 .vv-brief .vb-actions span:has(+button[hidden]),.vv-brief .vb-actions textarea{grid-column:1/-1}
 .vv-brief .vb-actions button{padding:0 6px;white-space:normal}
 .vv-brief .vb-view{padding:8px}
 .vv-brief-page li{display:block}
 .vv-brief-page .vb-time{display:flex;gap:4px 12px;align-items:baseline;flex-wrap:wrap;padding:0;margin:0 0 5px}
 .vv-brief-page .vb-meta{margin-inline:-9px;padding:10px}
}
@media screen and (max-height:460px){
 .vv-brief .vb-actions,.vv-brief .vb-top{padding-block:4px}
 .vv-brief .vb-actions span{font-size:13px}
 .vv-brief .vb-actions textarea{height:45px}
}
@media print{
 @page{size:A4;margin:16mm}
 html,body{display:block!important;width:auto!important;height:auto!important;margin:0!important;overflow:visible!important;background:white!important}
 body>:not(.vv-brief-print),dialog::backdrop{display:none!important;visibility:hidden!important}
 .vv-brief-print{display:block!important;background:white;color:#111;padding:0;font-size:10pt}
 .vv-brief-print h2{font-size:28pt}
 .vv-brief-print .vb-meta{background:none;padding:0;margin:0 0 4pt}
 .vv-brief-print .vb-review{padding:3pt 8pt;font-size:10pt}
 .vv-brief-print li{display:flow-root;padding:8pt 0;break-inside:avoid}
 .vv-brief-print .vb-time{float:left;width:25%;font-size:13pt}
 .vv-brief-print .vb-detail{margin-left:25%}
 .vv-brief-print .vb-detail h3{font-size:17pt}
 .vv-brief-print h3,.vv-brief-print h2{break-after:avoid}
}`
