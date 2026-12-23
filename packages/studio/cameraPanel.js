const $=id=>document.getElementById(id)
export function cameraPanel(state,view,notice,reduced){
 const initial=()=>({ev:0,whiteBalance:5000,look:'natural',auto:true,focus:1.6,mm:0})
 let lens=initial(),volume=.46
 const apply=()=>view.optics(lens)
 const gauges=[]
 function gauge(id,key,label,min,max,step,format){
   const box=document.createElement('label'),output=document.createElement('output'),bar=document.createElement('input')
   box.className='gauge';bar.type='range';bar.min=min;bar.max=max;bar.step=step;bar.className='level'
   bar.setAttribute('aria-label',label)
   box.append(document.createTextNode(label),output,bar)
   $(id).append(box)
   function sync(){
     const v=key==='gain'?volume:lens[key]
     bar.value=v
     output.textContent=format(v)
     bar.setAttribute('aria-valuetext',output.textContent)
     bar.style.setProperty('--fill',100*(v-min)/(max-min)+'%')
   }
   bar.oninput=()=>{
     if(key==='gain'){volume=Number(bar.value);view.audio.mix(volume,$('score').checked)}
     else{lens[key]=Number(bar.value);apply()}
     sync()
   }
   sync();gauges.push(sync)
 }
 gauge('grade','ev','Exposure',-2,2,.1,v=>(v>0?'+':'')+v.toFixed(1)+' EV')
 gauge('grade','whiteBalance','White balance',2800,7800,100,v=>v+' K')
 gauge('focalPlane','focus','Focus distance',.4,18,.1,v=>v.toFixed(1)+' m')
 gauge('gainRange','gain','Volume',0,1,.01,v=>Math.round(v*100)+'%')
 const looks=[...document.querySelectorAll('[data-look]')]
 for(const b of looks)b.onclick=()=>{lens.look=b.dataset.look;sync();apply()}
 function sync(){
   const walking=document.body.classList.contains('walking')
   $('guestLens').hidden=!walking;$('lensHelp').hidden=walking
   $('walkChoice').hidden=state.mode!=='room'||state.active!=='grand-hall'
   $('breeze').disabled=reduced()
   $('breeze').checked=!reduced()&&animate
   for(const b of looks)b.setAttribute('aria-pressed',String(lens.look===b.dataset.look))
   $('meter').checked=lens.auto
   $('iris').value=String(lens.aperture??-1)
   $('focalPlane').hidden=!(lens.aperture>0)
   const focal=$('focal')
   focal.querySelector('[data-adjusted]')?.remove()
   if(lens.mm&&![...focal.options].some(o=>parseInt(o.value)===lens.mm)){
     const manual=new Option(lens.mm+' mm');manual.dataset.adjusted='';focal.add(manual)
   }
   focal.value=lens.mm?lens.mm+' mm':'0'
   for(const update of gauges)update()
   $('stageHint').textContent=state.mode!=='room'?'Open a room to hear its acoustics.':reduced()?'Motion is reduced in Controls.':''
 }
 let animate=true
 $('lookPage').addEventListener('openstudio',sync)
 $('neutral').onclick=()=>{lens=initial();sync();apply()}
 $('meter').onchange=e=>{lens.auto=e.target.checked;apply()}
 $('iris').onchange=e=>{lens.aperture=+e.target.value<0?undefined:+e.target.value;sync();apply()}
 $('focal').onchange=e=>{lens.mm=parseInt(e.target.value);apply()}
 $('breeze').onchange=e=>{animate=e.target.checked;view.breeze(animate)}
 $('score').onchange=e=>view.audio.mix(volume,e.target.checked)
 $('listen').onchange=async e=>{
    const b=e.target,requested=b.checked
    b.disabled=true
    try{await view.audio.enable(b.checked)}catch{}
    b.checked=view.audio.enabled;b.disabled=false
    $('audioMix').hidden=!b.checked
    if(b.checked)view.audio.mix(volume,$('score').checked)
    else if(requested)notice('Sound is unavailable in this browser.')
 }
 $('staff').onchange=async e=>{
    const b=e.target,on=b.checked
    b.disabled=true
    try{b.checked=!!(await view.cast(on))&&on}catch{b.checked=false}
    finally{b.disabled=false}
    if(on&&!b.checked)notice('Could not open the rehearsal figures. Try again.')
 }
}
