import {servicePicker} from './servicePicker.js'
import {optionsFor} from './tableService.js'
import {catalogue} from './plan-link.js'
import {generateRoom,styles} from './roomPlans.js'
import {hallCases,ventCentres} from './hallCases.js'

function make(tag,props,...children){
  const node=Object.assign(document.createElement(tag),props)
  node.append(...children)
  return node
}

function draw(tag,props,...children){
  const node=document.createElementNS('http://www.w3.org/2000/svg',tag)
  for(const [name,value] of Object.entries(props))node.setAttribute(name,value)
  node.append(...children)
  return node
}

// Work directly in the Hall's X/Z survey metres. Keep the same orientation,
// windows, hearth and door openings as the planner's room engraving.
function engraving(){
  const fittings=draw('g',{fill:'#fcf7e8',stroke:'#285446','stroke-width':.046})
  for(const [i,x] of [-9.035,-4.915,-.025,4.865,8.985].entries()){
    const w=i%2?1.16:2.372
    fittings.append(draw('g',{transform:'translate('+x+' -5.295)'},
      draw('rect',{x:-w/2,y:-.136,width:w,height:.27}),
      draw('path',{d:'M'+(-w/2)+' 0h'+w+'M0 -.14v.28'})))
  }
  for(const [x,w] of [[-8.87,1.08],[.005,1.45],[8.82,1.1]]){
    const r=w/2
    fittings.append(draw('g',{transform:'translate('+x+' 5.295)'},
      draw('path',{d:'M'+(-r)+' 0h'+w,stroke:'#fcf7e8','stroke-width':.2}),
      draw('path',{d:'M'+(-r)+' 0v'+(-r)+'M'+r+' 0v'+(-r)}),
      ...[-1,1].map(side=>draw('path',{fill:'none',stroke:'#95703e','stroke-width':.025,
        d:'M0 0A'+r+' '+r+' 0 0 '+(side<0?0:1)+' '+(side*r)+' '+(-r)}))))
  }
  fittings.append(draw('rect',{x:-10.568,y:-1.03,width:.32,height:2.09}),
    draw('path',{d:'M-10.568 -3.76v1.06',stroke:'#fcf7e8','stroke-width':.2}))
  // Draw the two fixed heating cabinets behind the editable furniture.
  // Their returns show why the stage stops short of the door-side corner.
  for(const {id,minX,maxX,minZ,maxZ} of hallCases){
    const end=id==='end'
    const ventX=end?maxX-.262:minX+.262
    fittings.append(draw('g',{'stroke-width':.035},
      draw('rect',{x:minX+(end?0:.07),y:minZ,width:maxX-minX-.07,height:maxZ-minZ-.07,
        fill:'#ede4ce',rx:.025}),
      ...ventCentres.map(f=>draw('rect',{x:ventX-.105,y:minZ+(maxZ-minZ)*f-.567,
        width:.21,height:1.134,fill:'#b4aa92',stroke:'none',rx:.035}))))
  }
  const pieces=draw('g',{})
  const view=draw('svg',{viewBox:'-11.5 -6.25 23 12.5','aria-hidden':true},
    draw('rect',{x:-10.5675,y:-5.295,width:21.135,height:10.59,fill:'#fcf7e8',stroke:'#284f42','stroke-width':.145}),
    fittings,pieces)
  function redraw(plan){
    // The editor's clockwise floor yaw is negative in a top-down SVG.
    pieces.replaceChildren(...plan.map(item=>{
      const {category,width:w,depth:d,shape}=catalogue[item.slug]
      const chair=category==='chair',table=category==='table'
      const group=draw('g',{transform:'translate('+item.x+' '+item.z+') rotate('+(-item.angle*180/Math.PI)+')',
        fill:chair?'#285546':table?'#fffef5':category==='stage'?'#c5d2c0':'#754226',
        stroke:table?'#946232':'#153b31','stroke-width':chair?.03:.052})
      if(shape==='round')group.append(draw('circle',{r:w/2}),
        draw('circle',{r:w*.405,fill:'none','stroke-width':.022}))
      else group.append(draw('rect',{x:-w/2,y:-d/2,width:w,height:d,rx:chair?.08:.035}))
      if(chair)group.append(draw('path',{d:'M-.135 '+(d/2-.085)+'h.27',stroke:'#f8c984','stroke-width':.044}))
      if(table&&optionsFor(item).flowers)group.append(draw('circle',{r:.152,fill:'#e7b270','stroke-width':.028}))
      return group
    }))
  }
  return {view,redraw}
}

function keyFigures(plan){
  const seats=plan.filter(p=>catalogue[p.slug].category==='chair')
  const tables=plan.filter(p=>catalogue[p.slug].category==='table')
  const rounds=tables.filter(p=>catalogue[p.slug].shape==='round').length
  const count=(n,unit)=>n+' '+unit+(n===1?'':'s')
  const detail=rounds?count(rounds,'round')+(tables.length>rounds?' and a top table':''):
    tables.length?count(new Set(tables.map(p=>p.z)).size,'long table'):
    count(new Set(seats.map(p=>p.x)).size,'row')+' facing the stage'
  return count(seats.length,'seat')+' · '+detail
}

export function layoutPanel({apply,undo,restoreLabel}){
  const trigger=document.getElementById('layOut')
  const dialog=make('dialog',{id:'layoutPanel',className:'vv-plan-form'})
  dialog.setAttribute('aria-labelledby','layoutHeading')
  trigger.setAttribute('aria-haspopup','dialog')
  trigger.setAttribute('aria-controls',dialog.id)
  const heading=make('h2',{id:'layoutHeading',tabIndex:-1,autofocus:true},'Lay out the room')
  const form=make('form',{autocomplete:'off'})
  const canvas=engraving()
  const summary=make('figcaption',{role:'status'})
  const description=make('small',{})
  const restore=make('button',{type:'button',className:'lp-restore'},'Restore previous layout')
  const applyButton=make('button',{type:'submit',className:'pf-primary'},'Lay out & present')
  const cancel=make('button',{type:'button'},'Cancel')
  const radios=Object.keys(styles).map(value=>make('input',{name:'layoutStyle',type:'radio',value}))
  const guests=make('input',{type:'number',id:'layoutGuests',name:'guests',required:true,step:1,inputMode:'numeric'})
  const hint=make('small',{id:'layoutRange'})
  guests.setAttribute('aria-describedby',hint.id)
  const minus=make('button',{type:'button',ariaLabel:'Remove one guest'},'−')
  const plus=make('button',{type:'button',ariaLabel:'Add one guest'},'+')
  const picker=servicePicker({change:update})
  const paper=make('div',{className:'pf-scroll'},
    make('div',{className:'pf-heading'},make('div',{className:'pf-caption'},'Grand Hall'),heading),
    make('div',{className:'pf-body'},
      make('div',{className:'lp-content'},
        make('div',{className:'lp-fields'},
          make('fieldset',{},make('legend',{},'Seating style'),
            ...radios.map(button=>make('label',{},button,make('span',{},styles[button.value].label)))),
          make('div',{className:'lp-guests'},
            make('label',{htmlFor:guests.id},'Guests'),
            make('div',{className:'lp-stepper'},minus,guests,plus),hint)),
        make('figure',{},canvas.view,summary,description)),
      picker.root,
      make('div',{className:'lp-note'},
        make('small',{},'This replaces the furniture in your current Grand Hall draft.'),restore)))
  form.append(paper,make('div',{className:'pf-buttons'},cancel,applyButton))
  dialog.append(form)
  document.body.append(dialog)
  dialog.onkeydown=dialog.onkeyup=e=>e.stopPropagation()
  let style='wedding',edited=false
  function update(){
    const count=guests.valueAsNumber,{min,max}=styles[style]
    const valid=Number.isInteger(count)&&count>=min&&count<=max
    minus.disabled=count<=min
    plus.disabled=count>=max
    guests.setAttribute('aria-invalid',String(!valid))
    hint.textContent=valid?min+'–'+max+' guests':('Enter a whole number from '+min+' to '+max+'.')
    applyButton.disabled=!valid
    picker.root.hidden=style==='theatre'
    const plan=valid?generateRoom(style,count,picker.setting()):[]
    canvas.redraw(plan)
    summary.textContent=valid?keyFigures(plan):'Check the guest count'
    description.textContent=styles[style].description
  }
  function choose(next){
    style=next
    for(const radio of radios)radio.checked=style===radio.value
    const {min,max,initial}=styles[style]
    guests.min=min
    guests.max=max
    if(!edited)guests.value=initial
    update()
  }
  function nudge(by){
    const {min,max,initial}=styles[style]
    const value=guests.valueAsNumber
    guests.value=Number.isFinite(value)?Math.max(min,Math.min(max,Math.round(value)+by)):initial
    edited=true
    update()
  }
  minus.onclick=()=>nudge(-1)
  plus.onclick=()=>nudge(1)
  guests.oninput=()=>{edited=true;update()}
  for(const radio of radios)radio.onchange=()=>choose(radio.value)
  cancel.onclick=()=>dialog.close()
  restore.onclick=()=>{
    const label=restoreLabel()
    if(restore.textContent!==label){restore.textContent=label;restore.hidden=!label;return}
    dialog.close()
    undo()
  }
  form.onsubmit=e=>{
    e.preventDefault()
    if(applyButton.disabled)return
    const value=guests.valueAsNumber
    dialog.close()
    apply(style,value,false,null,picker.root.hidden?null:picker.setting())
  }
  function open(next='wedding',count){
    if(dialog.open)return
    edited=count!=null&&count!==''
    if(edited)guests.value=String(count)
    picker.reset()
    choose(typeof next==='string'&&Object.hasOwn(styles,next)?next:'wedding')
    restore.textContent=restoreLabel()
    restore.hidden=!restore.textContent
    dialog.showModal()
    paper.scrollTop=0
  }
  trigger.onclick=()=>open(style,edited?guests.value:undefined)
  return {open}
}
