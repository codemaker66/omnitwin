// Private planning marks, never included in display names or room textures.
const symbols = {
  wheelchair: ['Wheelchair', 'M11.5 4a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM9.6 7l1.2 6.3h6.1l3.2 6.2 2-1.1M10.2 9.4h5.4M7.3 10a6 6 0 1 0 7.3 7'],
  vegetarian: ['Vegetarian','M5.1 18.8C1 13.4 3.4 7.5 9.6 6.2 14.4 5.1 17.3 6 20.7 3.1c.2 10.7-2.6 17.5-12.3 16M3.2 21.6c3-4.9 6.1-8 12.4-11.6M9.1 14.8l.6-3.8'],
  vegan: ['Vegan','M12.1 21v-5.6C12.1 8.2 15.9 4 22 4c0 6.9-3.6 10-9.7 10M12 17.5C11 11.3 8.4 8.7 2 8.7c0 5.9 3.3 9.1 10 8.8ZM6.6 21h10.8'],
  halal: ['Halal','M1.7 16.8h20.6m-19.6 0C3.1 10.9 6.8 7 12 7s8.9 3.9 9.3 9.8M12 7V4.2m-1.7 0h3.4M3.1 19.8h17.8M6 13.5q.9-2.3 3.5-3.3'],
  allergy: ['Allergy','M10.25 4.4a2 2 0 0 1 3.5 0l8.1 13.8c.9 1.5-.1 2.8-1.7 2.8H3.85c-1.6 0-2.6-1.3-1.7-2.8ZM12 9v5m0 3v.4']
}
const labels = {wheelchair:'Wheelchair space', allergy:'Food allergy'}
const keys = Object.keys(symbols)
const path = key => '<path d="'+symbols[key][1]+'" stroke="currentColor" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>'
const icon = key => '<svg aria-hidden="true" viewBox="0 0 24 24">'+path(key)+'</svg>'
const active = (n,key) => n.diet===key || n[key]===true
export function sameNotes(a,b){
  return a.wheelchair===b.wheelchair && a.diet===b.diet && a.halal===b.halal &&
    a.allergy===b.allergy && a.allergens.trim()===b.allergens.trim()
}

export function notesPanel(){
  return `<div class="nc-notes">
    <div class="nc-flags" role="group" aria-label="Access and meal requests">
      ${keys.map(k=>`<button type="button" data-note="${k}" aria-pressed="false"
        aria-label="${labels[k]??symbols[k][0]}" title="${labels[k]??symbols[k][0]}">
        ${icon(k)}<span>${symbols[k][0]}</span>
      </button>`).join('')}
    </div>
    <div class="nc-allergy" hidden>
      <label for="nc-foods">Foods to avoid <span>Details pending</span></label>
      <textarea id="nc-foods" autocomplete="off" spellcheck="false" dir="auto" rows="1"
        placeholder="Enter food allergies" maxlength="120" aria-description="Tab moves to the next seat. Escape returns to the name."></textarea>
    </div>
    <div class="nc-review" hidden>
      <span>Keep these details for the changed name?</span>
      <button class="nc-keep" type="button">Keep details</button>
      <button class="nc-clear" type="button">Clear details</button>
    </div>
  </div>`
}

// The dish carries meal marks. A wheelchair marker sits on the chair itself.
// Keep the plate hit target and the seat's initials unobstructed.
export function markPlace(button,plate,n,compact){
  const flags=keys.filter(key=>active(n,key))
  const signature=flags.join(' ')
  if(button.dataset.flags!==signature){
    button.dataset.flags=signature
    const wheel=button.querySelector('.nc-wheel')
    if(n.wheelchair&&!wheel)button.insertAdjacentHTML('beforeend','<span aria-hidden="true" class="nc-wheel">'+icon('wheelchair')+'</span>')
    else if(!n.wheelchair)wheel?.remove()
    const meal=flags.filter(k=>k!=='wheelchair')
    const points=meal.length===3?[[-20,-11],[20,-11],[0,22]]:meal.length===2?[[-21,0],[21,0]]:[[0,0]]
    const radius=meal.length===3?18:meal.length===2?20:27
    const coin=(key,x,y,r)=>`<g transform="translate(${x} ${y})" class="nc-mark nc-mark-${key}">
      <circle r="${r}" stroke="none"/><g transform="scale(${r/16}) translate(-12 -12)">${path(key)}</g>
    </g>`
    const major=n.allergy?'allergy':meal[0]
    plate.innerHTML=meal.length?`<g class="nc-all-marks">${meal.map((k,i)=>coin(k,...points[i],radius)).join('')}</g>
      <g class="nc-main-mark">${coin(major,0,0,32)}</g>`:''
    plate.classList.toggle('nc-compact-marks',compact)
  }
  return flags.map(k=>k==='allergy'&&!n.allergens.trim()?'Food allergy, details pending':labels[k]??symbols[k][0]).join(', ')
}

export function bindNotes({root,input,current,change,review,error}){
  const choices=[...root.querySelectorAll('[data-note]')]
  const allergy=root.querySelector('.nc-allergy')
  const food=root.querySelector('#nc-foods')
  const pending=root.querySelector('.nc-allergy span')
  const confirm=root.querySelector('.nc-review')
  const keep=root.querySelector('.nc-keep')
  const clear=root.querySelector('.nc-clear')
  const restore=new WeakMap()
  const back=()=>{input.focus();input.select()}
  choices.forEach(b=>{
    const key=b.dataset.note
    if(key==='allergy')b.setAttribute('aria-controls','nc-foods')
    b.onclick=event=>{
      const n=current()
      if(key==='vegan'||key==='vegetarian')n.diet=n.diet===key?'':key
      else n[key]=!n[key]
      if(key==='allergy'){
        if(n.allergy){
          const last=restore.get(n)
          n.allergens=last?.name===input.value?last.allergens:''
          restore.delete(n)
        }else{
          // Undo an accidental toggle for this guest only, until the editor closes.
          if(confirm.hidden)restore.set(n,{name:input.value,allergens:n.allergens})
          n.allergens=''
        }
      }
      change()
      if(key==='allergy'&&n.allergy)food.focus()
      else if(event.detail&&matchMedia('(pointer:fine)').matches)back()
    }
  })
  keep.onclick=()=>{review(true);back()}
  clear.onclick=()=>{review(false);back()}
  food.onpaste=e=>{
    const text=e.clipboardData?.getData('text/plain')
    if(text&&text.length+food.value.length-(food.selectionEnd-food.selectionStart)>food.maxLength){
      // Never accept a silently truncated list of allergens.
      e.preventDefault()
      error.textContent='Nothing pasted. Use up to 120 characters for food allergies.'
    }
  }
  food.oninput=()=>{
    const clean=food.value.replace(/[\r\n]+/g,' ')
    if(clean!==food.value)food.value=clean
    current().allergens=clean
    change()
  }
  root.onkeydown=e=>{
    if(e.isComposing||e.altKey||e.ctrlKey||e.metaKey)return
    if(e.key==='Escape'||(e.key==='Enter'&&e.target===food)){
      e.preventDefault()
      back()
    }
  }
  return {
    focus:()=>choices[0].focus(),
    focusReview:()=>keep.focus(),
    update(n,reviewNeeded){
      for(const b of choices)b.setAttribute('aria-pressed',String(active(n,b.dataset.note)))
      allergy.hidden=!n.allergy
      pending.hidden=!!n.allergens.trim()
      if(food.value!==n.allergens)food.value=n.allergens
      confirm.hidden=!reviewNeeded
    }
  }
}
