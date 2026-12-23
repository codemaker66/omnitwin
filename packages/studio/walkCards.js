import {seatOrder} from './chairLayout.js'
import {HALL_PLAN,readNames} from './nameCardStore.js'

// The guest planner numbers only dining tables. Keep even empty tables in
// that sequence so the card store can check the entire saved room by ID.
export function hallCardRows(layout){
  return layout.filter(item=>item.dining).map((table,i)=>{
    const angles=table.seats.map(p=>Math.atan2(p.x,-p.z)-table.angle)
    return {...table,number:i+1,seats:angles.length,seatIds:table.seats.map(p=>p.id),...seatOrder(angles)}
  })
}

// The scene has one slot per piece, including loose chairs and equipment.
// Preserve the original mesh order even if a prop precedes a named table.
export function visibleHallCards(layout){
  const tables=hallCardRows(layout)
  const names=tables.length?readNames(HALL_PLAN,tables):null
  if(!names||names.error)return {tables,tableNames:[],groups:[]}
  const byId=new Map(tables.map((table,i)=>[table.id,names.groups[i]]))
  return {tables,tableNames:names.tableNames,groups:layout.map(item=>byId.get(item.id))}
}
