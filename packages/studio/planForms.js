import {capacity,maxCapacity,roomGuide,eventRooms,extras,floors} from './roomFacts.js'
import {sunAt} from './sun.js'

const minutes=time=>Number(time.slice(0,2))*60+Number(time.slice(3))
const overnight=(start,end)=>!!(start&&end&&end<start)
const nextDay=date=>new Date(Date.parse(date+'T00:00:00Z')+86400000).toISOString().slice(0,10)
const make=(tag,props={},...children)=>{
  const node=Object.assign(document.createElement(tag),props)
  node.append(...children)
  return node
}

// The caller owns persistence. Fields are a private working copy until saved.
function sheet(title,caption,action,{focus,commit}){
  const serial='pf-'+(document.querySelectorAll('.vv-plan-form').length+1)
  const titleId=serial+'-title'
  const dialog=make('dialog',{className:'vv-plan-form'})
  dialog.setAttribute('aria-labelledby',titleId)
  const form=make('form',{noValidate:true,autocomplete:'off'})
  const heading=make('h2',{id:titleId,tabIndex:-1,autofocus:true},title)
  const subtitle=make('div',{className:'pf-caption'},caption)
  const intro=make('div',{className:'pf-heading'},subtitle,heading)
  const body=make('div',{className:'pf-body'})
  const status=make('div',{className:'pf-error',role:'alert',tabIndex:-1})
  const buttons=make('div',{className:'pf-buttons'})
  const cancel=make('button',{type:'button'},'Cancel')
  const save=make('button',{type:'submit',className:'pf-primary'},action)
  const recover=make('button',{type:'button',className:'pf-primary',hidden:true},'Copy changes')
  const reapply=make('button',{type:'button',className:'pf-primary',hidden:true},'Reapply my changes')
  buttons.append(cancel,save,reapply,recover)
  form.append(make('div',{className:'pf-scroll'},intro,body),status,buttons)
  dialog.append(form)
  dialog.onkeydown=dialog.onkeyup=e=>e.stopPropagation()
  const fields={}
  function field(key,label,value,attributes={},hint=''){
    const {tag='input',choices,...attrs}=attributes
    const control=make(tag,{name:key,id:serial+'-'+key,...attrs})
    if(tag==='select')for(const pair of choices)control.add(new Option(...pair))
    control.value=value??''
    fields[key]=control
    const group=make('div',{className:'pf-field'},make('label',{htmlFor:control.id},label),control)
    if(hint){
      const tip=make('small',{id:control.id+'-tip'},hint)
      control.setAttribute('aria-describedby',tip.id)
      group.append(tip)
    }
    return group
  }
  const count=(label,value,key='guests',hint)=>field(key,label,value,{type:'text',inputMode:'numeric',placeholder:'To confirm'},hint)
  const value=key=>fields[key]?.value.trim()||''
  function focusField(key){
    const target=form.elements.namedItem(key==='room'?'id':key)
    if(!target||!form.contains(target)||target.closest('[hidden]'))return
    const disclosure=target.closest('details')
    if(disclosure)disclosure.open=true
    target.focus()
    target.scrollIntoView({block:'nearest'})
  }
  function fail(key,message){
    fields[key].setAttribute('aria-invalid','true')
    status.textContent=message
    focusField(key)
    return null
  }
  function clearError(){
    status.textContent=''
    recover.hidden=true;recover.onclick=null
    reapply.onclick=null
    reapply.hidden=true
    save.hidden=false
    const remove=buttons.querySelector('.pf-remove')
    if(remove)remove.hidden=false
    for(const control of Object.values(fields))control.removeAttribute('aria-invalid')
  }
  form.addEventListener('input',clearError)
  function open(read,removeLabel){
    return new Promise(resolve=>{
      let result=null
      let confirm
      function done(value,force=false){
        if(value!==null&&commit){
          let error
          try{error=commit(value,force)}
          catch(err){error=err?.message||'The plan could not be saved. Please try again.'}
          if(error){
            clearError()
            if(confirm)confirm.hidden=true
            buttons.hidden=false
            status.textContent=error
            if(error.startsWith('A different event')||error.startsWith('That activity changed')){
              save.hidden=true
              const remove=buttons.querySelector('.pf-remove')
              if(remove)remove.hidden=true
              if(value!=='remove'){
                recover.hidden=false
                recover.onclick=async()=>{
                  const body=Object.entries(value).filter(([,v])=>!!v).map(([key,v])=>key+' — '+v).join('\n')
                  try{await navigator.clipboard.writeText(body);status.textContent='Changes copied. Keep any team notes private.'}
                  catch{
                    const manual=make('textarea',{readOnly:true,value:body})
                    manual.setAttribute('aria-label','Unsaved changes to copy')
                    status.replaceChildren('Copy these details before closing.',manual)
                    manual.focus();manual.select()
                  }
                }
              }
            }else if(error.startsWith('Another tab')){
              if(value==='remove')status.append(' Reapplying will remove this activity.')
              save.hidden=true
              const remove=buttons.querySelector('.pf-remove')
              if(remove)remove.hidden=true
              reapply.hidden=false
              reapply.onclick=()=>done(value,true)
            }
            status.focus()
            return
          }
        }
        result=value
        dialog.close()
      }
      dialog.onclose=()=>{
        dialog.remove()
        resolve(result)
      }
      cancel.onclick=()=>done(null)
      if(removeLabel){
        const remove=make('button',{type:'button',className:'pf-remove'},'Remove')
        remove.setAttribute('aria-label','Remove activity')
        const keep=make('button',{type:'button'},'Keep')
        const discard=make('button',{type:'button',className:'pf-primary'},'Remove')
        confirm=make('div',{className:'pf-buttons pf-confirm',hidden:true},
          make('span',{role:'alert'},removeLabel),keep,discard)
        buttons.prepend(remove)
        form.append(confirm)
        remove.onclick=()=>{
          clearError()
          buttons.hidden=true
          confirm.hidden=false
          keep.focus()
        }
        keep.onclick=()=>{
          buttons.hidden=false
          confirm.hidden=true
          remove.focus()
        }
        discard.onclick=()=>done('remove')
        dialog.oncancel=e=>{
          if(!confirm.hidden){e.preventDefault();keep.click()}
        }
        form.addEventListener('input',()=>{
          if(!confirm.hidden){buttons.hidden=false;confirm.hidden=true}
        })
      }
      form.onsubmit=e=>{
        e.preventDefault()
        if(buttons.hidden||!reapply.hidden)return
        clearError()
        for(const key of ['guests','covers']){
          if(value(key)&&!/^[1-9]\d{0,5}$/.test(value(key)))return fail(key,'Enter a whole number of '+key+' from 1 to 999,999 or leave it blank.')
        }
        const result=read()
        if(result)done(result)
      }
      document.body.append(dialog)
      dialog.showModal()
      if(focus)focusField(focus)
    })
  }
  return {body,field,count,fields,value,fail,open,heading,subtitle}
}
const row=(...items)=>make('div',{className:'pf-row'},...items)
const note=(limit,placeholder)=>({tag:'textarea',rows:2,maxLength:limit,placeholder})
const more=(label,open,...items)=>make('details',{open:!!open},make('summary',{},label),...items)

export async function editEvent({plan,focus,commit}){
  if(focus==='questions'){
    const {body,field,value,open}=sheet('Questions for the venue','Venue enquiry','Save details',{focus,commit})
    body.append(field('questions','Questions',plan.questions,{...note(500,'For example, can we visit before we decide?'),rows:5},'Included when you copy the enquiry.'))
    return open(()=>({questions:value('questions')}))
  }
  const {body,field,count,fields,value,fail,open}=sheet('Event details','Trades Hall Glasgow','Save details',{focus,commit})
  const exclusive=make('input',{type:'checkbox',name:'exclusive',checked:plan.exclusive===true})
  body.append(
    field('title','Event name',plan.title,{type:'text',maxLength:80,placeholder:'Give your plan a name'}),
    row(field('date','Event date',plan.date,{type:'date',min:'2000-01-01',max:'2099-12-31'},'Leave blank if undecided.'),
      count('Total guests',plan.guests)),
    make('label',{className:'pf-band pf-request'},exclusive,make('span',{},'Ask about exclusive hire',
      make('small',{},'Include a request for sole use in your enquiry.'))),
    field('questions','Questions for the venue',plan.questions,note(500,'For example, can we visit before we decide?'),'Included when you copy the enquiry.'),
    more('Team notes',plan.notes,field('notes','For the team brief only',plan.notes,note(500,'Suppliers, access or tasks to confirm')))
  )
  return open(()=>{
    const date=value('date')
    if(!fields.date.validity.valid)return fail('date','Use a complete date between 2000 and 2099, or clear it.')
    if(date){
      for(const entry of plan.entries){
        for(const key of ['setup','time','finish']){
          if(!entry[key])continue
          const day=key==='finish'&&overnight(entry.time,entry.finish)?nextDay(date):date
          try{sunAt(day,minutes(entry[key]))}
          catch(err){return fail('date','Adjust “'+entry.use+'” at '+entry[key]+' first. '+err.message)}
        }
      }
    }
    return {title:value('title'),date,guests:value('guests'),exclusive:exclusive.checked,
      notes:value('notes'),questions:value('questions')}
  })
}

export async function editRoom({plan,data,entry,adding,focus,commit}){
  const {body,field,count,fields,value,fail,open,heading,subtitle}=sheet('','',adding?'Add activity':'Save activity',{focus,commit})
  const rooms=[...eventRooms,...extras].filter(id=>data[id]).map(id=>[data[id].name,id])
  const activity=row(field('id','Room',entry.id,{tag:'select',choices:rooms}),
    field('use','Activity',entry.use,{type:'text',maxLength:30,required:true,placeholder:'What happens here?'}))
  activity.classList.add('pf-activity')
  const summary=make('div',{className:'pf-guide',role:'status'})
  const times=make('div',{className:'pf-hint',role:'status'})
  const fold=field('fold','Which start time?',entry.fold||0,{tag:'select',choices:[
    ['First occurrence (BST)','0'],['Second occurrence (GMT)','1']
  ]},'The clocks go back on this date.')
  const labels=[['To confirm',''],['Theatre','theatre'],['Classroom','classroom'],['Standing reception','reception'],['Dinner','dinner']]
  const layout=field('layout','Room layout',entry.layout||'',{tag:'select',choices:labels})
  const attendance=row(count('Guests here',entry.guests))
  if(plan.guests){
    const fill=make('button',{type:'button',className:'pf-total'},'Use total ('+plan.guests+')')
    fill.onclick=()=>{
      fields.guests.value=plan.guests
      fields.guests.dispatchEvent(new Event('input',{bubbles:true}))
    }
    fields.guests.after(fill)
  }
  const setup=field('setup','Set-up starts',entry.setup,{type:'time'})
  const covers=count('Catering covers (optional)',entry.covers,'covers','For the team brief only. Enter the number of meals needed.')
  const confirmed=make('input',{type:'checkbox',name:'coversConfirmed'})
  const review=make('label',{className:'pf-band pf-request pf-review',hidden:true},confirmed,
    make('span',{},'Keep '+(entry.covers||'')+' catering covers',
      make('small',{},'Attendance changed. Confirm this number or update it above.')))
  const details=more('Set-up, catering and team notes',entry.setup||entry.note||entry.covers,setup,covers,review,
    field('note','For the team brief only',entry.note,note(300,'Furniture, equipment or room changes')))
  body.append(
    activity,
    row(field('time','Start (optional)',entry.time,{type:'time'}),field('finish','Finish (optional)',entry.finish,{type:'time'})),
    times,fold,attendance,summary,details
  )
  function updateRoom(){
    const id=value('id'),room=data[id]
    heading.textContent=room.name
    subtitle.textContent=floors[room.level]+' · Glasgow time'
    // Extra spaces have no published layouts. Preserve an existing choice during a move.
    if(maxCapacity(id)||value('layout'))attendance.prepend(layout)
    else layout.remove()
    capacityLabel()
  }
  function capacityLabel(){
    const id=value('id'),max=capacity(id,value('layout')),highest=maxCapacity(id)
    const total=Number(plan.guests)||0
    const people=value('guests')?(/^[1-9]\d{0,5}$/.test(value('guests'))?Number(value('guests')):0):total
    const limit=max?'Published guide · Up to '+max+' for this layout.':
      highest?'Published guide · Up to '+highest+', depending on layout.':''
    const warnings=[]
    const group=(value('guests')?'':'All ')+people+' guests'
    if(highest&&people>highest)warnings.push(group+' would exceed every published layout guide.')
    else if(max&&people>max)warnings.push(group+' would exceed the guide for this layout. Check the numbers or choose another layout.')
    if(people>total&&total)warnings.push('More than your event total of '+total+'. Check the numbers.')
    summary.className='pf-band pf-guide'+(warnings.length?' pf-caution':'')
    const lines=[...warnings,limit,roomGuide(id)].filter(Boolean)
    summary.replaceChildren(...lines.map((line,i)=>make(i===0?'strong':'small',{},line)))
  }
  function reviewCovers(){
    const unchanged=value('covers')&&value('covers')===String(entry.covers)
    const changed=value('guests')!==String(entry.guests||'')
    review.hidden=!(unchanged&&(changed||entry.coversReview===true))
    confirmed.checked=false
    if(!review.hidden){
      details.open=true
      requestAnimationFrame(()=>{if(review.isConnected)review.scrollIntoView({block:'nearest'})})
    }
  }
  function timing(){
    const time=value('time')
    const required=!!(value('setup')||value('finish'))
    fields.time.closest('.pf-field').querySelector('label').textContent=required?'Start (required)':'Start (optional)'
    fields.time.required=required
    fold.hidden=true
    if(required&&!time){times.textContent='Add a start time to check the set-up and finish.';return}
    if(plan.date&&time){
      try{fold.hidden=!sunAt(plan.date,minutes(time)).ambiguous}
      catch(err){times.textContent=err.message;return}
    }
    times.textContent=overnight(time,value('finish'))?'Finishes the following day.':''
  }
  fields.id.onchange=updateRoom
  fields.guests.oninput=()=>{capacityLabel();reviewCovers()}
  fields.covers.oninput=reviewCovers
  fields.layout.onchange=capacityLabel
  fields.time.oninput=fields.finish.oninput=fields.setup.oninput=timing
  updateRoom()
  reviewCovers()
  timing()
  return open(()=>{
    if(!value('use'))return fail('use','Name the activity so the team knows what happens here.')
    const time=value('time'),finish=value('finish'),setup=value('setup')
    const occurrence=fold.hidden?0:Number(value('fold'))
    if(!time&&(setup||finish))return fail('time','Add a start time or clear the set-up and finish times.')
    for(const key of ['time','setup','finish']){
      if(!fields[key].validity.valid)return fail(key,'Enter a complete time in Glasgow local time.')
      if(!plan.date||!value(key))continue
      const day=key==='finish'&&overnight(time,finish)?nextDay(plan.date):plan.date
      try{sunAt(day,minutes(value(key)),key==='time'?occurrence:0)}
      catch(err){return fail(key,err.message)}
    }
    if(finish&&finish===time)return fail('finish','Choose a different finish time or leave it blank.')
    if(setup&&setup>time)return fail('setup','Set-up should start by '+time+' on the event day.')
    return {...entry,id:value('id'),time,use:value('use'),setup,finish,layout:value('layout'),guests:value('guests'),
      covers:value('covers'),coversReview:!review.hidden&&!confirmed.checked,note:value('note'),fold:occurrence}
  },adding?null:'Remove “'+entry.use+'” from '+data[entry.id].name+'?')
}

