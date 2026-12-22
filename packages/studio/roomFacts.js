// Published layout guides checked 16 Dec 2026 against the venue's Rooms page.
// Same figures as packages/types/src/trades-hall-venue-truth.ts. No summed or derived capacities.
export const formats=['theatre','classroom','dinner','reception']
const numbers={
 'grand-hall':[250,80,180,250],saloon:[80,40,60,80],reception:[80,35,60,100],
 'robert-adam':[80,40,60,150], north:[40,18,40,40], south:[40,18,40,40]
}
const guides={
 'grand-hall':'Chandeliers · Piano · PA · Hearing loop',
 saloon:'Stained glass · Piano · PA · Hearing loop',
 reception:'Ceiling projector · Sound system · PA',
 'robert-adam':'Bar area on request · PA · Chandeliers',
 north:'Daylight · Dimmable lighting · Breakout space',
 south:'Daylight · Dimmable lighting · Hearing loop'
}
export const eventRooms=['grand-hall','saloon','reception','robert-adam','north','south']
export const extras=['foyer','stairs','lady','deacon']
export const floors=['Ground floor','First floor','Second floor']
export function capacity(id,layout){
 return numbers[id]?.[formats.indexOf(layout)]??null
}
export function maxCapacity(id){
 return Object.hasOwn(numbers,id)?Math.max(...numbers[id]):null
}
export function roomGuide(id){
 return Object.hasOwn(guides,id)?guides[id]+' · Confirm step-free access and load-in with the venue.':'Check use and access with the venue'
}
export const guideURL='https://www.tradeshallglasgow.co.uk/rooms/'
export const dateLabel=d=>d?new Intl.DateTimeFormat('en-GB',{weekday:'short',day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(d+'T12:00:00Z')):'Date open'

