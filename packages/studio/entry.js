// The booking desk runs without Three.js, WebGL or a movie download.
import {arrivalActivity} from './arrivalActivity.js'
const url=new URL(location.href),q=url.searchParams
const page=q.get('view')||''
const desk=!q.has('model')&&(page==='rooms'||page==='building'||page==='order'||(!url.search&&!url.hash))
const byId=id=>document.getElementById(id)
const busy=byId('busy')
const activity=arrivalActivity(busy)
async function start(){
 if(desk){
   document.title='Plan your event · Trades Hall Glasgow'
   const {roomSelection}=await import('./roomSelection.js')
   byId('busy').hidden=true
   await roomSelection({initial:page||'rooms'})
   return
 }
 const back=document.createElement('a')
 back.id='deskReturn'
 back.textContent='Event plan'
 back.href='./index.html?view=rooms'
 byId('browse').before(back)
 const exit=back.cloneNode(true)
 exit.removeAttribute('id')
 exit.className='back-to-plan'
 exit.textContent='Back to planning'
 busy.append(exit)
 await import('./app.js')
}
start().catch(error=>{
 console.error(error)
 activity.stop()
 const link=document.createElement('a')
 link.href='./index.html?view=rooms'
 link.textContent='Reopen event planner'
 busy.hidden=false
 busy.classList.add('opening-error')
 busy.setAttribute('role','alert')
 busy.replaceChildren('The planner could not start. Check that Studio is running.',link)
})

