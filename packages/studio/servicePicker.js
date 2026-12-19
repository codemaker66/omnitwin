import {serviceChoices,optionsFor,settingFor} from './tableService.js'

const artwork={
 plates:'M4 15q1 5 12 5t12-5M2 13a14 6 0 1 0 28 0a14 6 0 1 0-28 0M6 13a10 3.7 0 1 0 20 0a10 3.7 0 1 0-20 0',
 cutlery:'M6 3v6q0 3 3 3v12h2V12q3 0 3-3V3M10 3v6M24 3v21h-2V15h-3q0-9 5-12Z',
 glasses:'M7 3h12l1 5q1 8-7 8t-7-8ZM13 16v7m-5 1h10M9 8q-1 4 2 5M23 6h4q3 9-3 10m0 0v5m-3 0h6',
 napkins:'M4 7 22 2l6 18-17 5ZM7 6l7 18M8 16l17-5m-15 8 17-5',
 flowers:'M12 16Q4 16 3 9q6-1 9 7Zm8-1q2-7 9-7-1 6-9 7ZM12 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0ZM16 11v6M6 17h20q-2 6-10 6T6 17Zm7 8h6',
 candles:'M6 10h11l-1 14H7ZM11 8q-4-2 1-7 4 7-1 7ZM21 13h6l-1 11h-7l-1-11h3ZM23 10q-3-2 1-6 3 5-1 6Z'
}
function el(tag,props,...children){
  const node=Object.assign(document.createElement(tag),props)
  node.append(...children)
  return node
}
function button(label,onclick){
  return el('button',{type:'button',onclick},label)
}

// The same six choices dress a new layout or a table already in the room.
export function servicePicker({item={},dining=true,change=()=>{}}={}){
  const root=el('div',{className:'ts-options'})
  const grid=el('div',{className:'ts-grid',role:'group',ariaLabel:'Table settings'})
  const options=optionsFor(item)
  const controls=[]
  function paint(){
    for(const [key,b] of controls)b.setAttribute('aria-pressed',String(options[key]))
  }
  function fill(value){
    for(const [key] of controls)options[key]=value
    paint()
    change()
  }
  for(const [key,label] of serviceChoices){
    if(!dining&&key!=='flowers')continue
    const b=button(label,()=>{options[key]=!options[key];paint();change()})
    b.insertAdjacentHTML('afterbegin','<svg aria-hidden="true" viewBox="0 0 32 27" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round" stroke-linecap="round"><path d="'+artwork[key]+'"/></svg>')
    grid.append(b)
    controls.push([key,b])
  }
  if(dining)root.append(el('div',{className:'ts-top'},
    el('strong',{},'Table settings'),button('Clear',()=>fill(false)),button('Select all',()=>fill(true))))
  root.append(grid)
  paint()
  return {root,options,reset:()=>fill(false),setting:()=>settingFor(options)}
}

export function editService({item,label,count,save}){
  const dialog=el('dialog',{className:'vv-plan-form',id:'serviceDialog'})
  dialog.setAttribute('aria-labelledby','tsHeading')
  const heading=el('h2',{id:'tsHeading',tabIndex:-1,autofocus:true},label)
  const picker=servicePicker({item,dining:item.dining})
  const all=el('input',{type:'checkbox'})
  const apply=el('button',{type:'submit',className:'pf-primary'},'Apply to table')
  const cancel=button('Cancel',()=>dialog.close())
  const body=el('div',{className:'pf-body'},picker.root)
  if(count>1&&item.dining){
    body.append(el('label',{className:'ts-all'},all,'Use these settings on all '+count+' dining tables'))
    all.onchange=()=>{apply.textContent=all.checked?'Apply to '+count+' tables':'Apply to table'}
  }
  const error=el('div',{className:'pf-error',role:'alert'})
  const form=el('form',{},el('div',{className:'pf-scroll'},
    el('div',{className:'pf-heading'},el('div',{className:'pf-caption'},'Grand Hall'),heading),body),
    error,el('div',{className:'pf-buttons'},cancel,apply))
  dialog.append(form)
  dialog.onkeydown=dialog.onkeyup=e=>e.stopPropagation()
  dialog.onclose=()=>dialog.remove()
  dialog.oncancel=e=>{if(apply.disabled)e.preventDefault()}
  form.onsubmit=async e=>{
    e.preventDefault()
    if(apply.disabled)return
    apply.disabled=cancel.disabled=true
    body.inert=true
    try{
      await save({...picker.options},all.checked)
      dialog.close()
    }catch{
      body.inert=false
      apply.disabled=cancel.disabled=false
      error.textContent='Couldn’t save these settings. Reopen the latest room and try again.'
    }
  }
  document.body.append(dialog)
  dialog.showModal()
}
