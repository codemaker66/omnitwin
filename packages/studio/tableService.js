// The 2D room record has one scalar tableSetting. Keep the existing
// 'dinner' value readable and store custom combinations without using
// notes or repurposing the organiser's centrepiece description.
// Persisted bit positions are stable, independent of the order of the UI.
const bits={plates:1,cutlery:2,glasses:4,napkins:8,flowers:16,candles:32}
export const serviceChoices=[
  ['plates','Plates'],['cutlery','Cutlery'],['glasses','Glasses'],
  ['napkins','Napkins'],['flowers','Flowers'],['candles','Candles']
]
const masks=Array.from({length:64},(_,mask)=>'service-'+mask)
export const settingTokens=Object.freeze(['dinner',...masks])
export function settingFor(options){
  let mask=0
  for(const [key,bit] of Object.entries(bits))if(options[key]===true)mask|=bit
  return masks[mask]
}
export function optionsFor(item){
  const mask=masks.indexOf(item.tableSetting)
  const dinner=item.tableSetting==='dinner'
  const note=item.centerpiece?.trim()||''
  const floral=/\b(?:flowers?|floral|roses?|bouquet)\b/i.test(note)&&!/^no\b/i.test(note)
  return Object.fromEntries(serviceChoices.map(([key])=>
    [key,mask>=0?!!(mask&bits[key]):key==='flowers'?floral:dinner]))
}
