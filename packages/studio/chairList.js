// readList has already validated this exact record against the old layout.
// List tables use their own IDs and seat numbers run clockwise from one.
// Resolve both sequences through the placed chair IDs before changing either.
export function resizeList(rawList,validatedList,before,after,now) {
  if (!validatedList || rawList===null) return rawList
  const {value}=JSON.parse(rawList)
  const stale='The guest list and room no longer match. Reopen the table.'
  if (before.length!==after.length || value.tables.length!==before.length) throw Error(stale)
  const rows=new Map()
  let changed=false
  for (const table of value.tables) {
    const i=table.number-1, old=before[i], next=after[i]
    if (!old || old.id!==next?.id || table.seats!==old.seatIds.length) throw Error(stale)
    const seats=next.seatIds.length
    if (seats<1 || seats>24 || next.order.length!==seats) throw Error(stale)
    const ordinals=new Map(next.order.map((j,k)=>[next.seatIds[j],k+1]))
    if (ordinals.size!==seats || ordinals.has(undefined)) throw Error(stale)
    rows.set(table.id,{table,old,ordinals,count:0})
    if (table.seats!==seats) {
      table.seats=seats
      changed=true
    }
  }
  for (const guest of value.guests) {
    if (guest.tableId===null) continue
    const row=rows.get(guest.tableId)
    if (!row) throw Error(stale)
    const {table,old,ordinals}=row
    // A guest assigned to the table without a specific seat still needs a chair.
    if (++row.count>table.seats) throw Error('Table '+table.number+' needs more chairs for the guests assigned to it.')
    if (guest.seat===null) continue
    const chair=old.seatIds[old.order[guest.seat-1]]
    const seat=ordinals.get(chair)
    if (!seat) throw Error('Move the guest in Seat '+guest.seat+' at Table '+table.number+' in the guest list before removing that chair.')
    if (guest.seat!==seat) {
      guest.seat=seat
      changed=true
    }
  }
  if (!changed) return rawList
  const revision=(value.revision??0)+1
  if (!Number.isSafeInteger(revision)) throw Error(stale)
  const storedAt=new Date(now).toISOString()
  return JSON.stringify({storedAt,value:{...value,revision,updatedAt:storedAt,changedSincePrint:true}})
}
