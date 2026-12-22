// Grand Hall lower timber cases, in the same unseparated survey frame as
// the room and furniture. Depth includes the nosing. The fireplace run
// continues behind the loudspeaker in the original surveyed stations.
// Collision uses the outward centimetre rounding from hall-spec.ts. Keep the
// individual station readings for drawing the free ends, plinth and shelf.
function caseAt(id,from,to,depth,top,profile){
  const east=id==='end'
  const minX=east?10.5675-depth:-10.5675
  const minZ=east?from-5.295:5.295-to
  return Object.freeze({id,from,to,depth,top,minX,maxX:minX+depth,minZ,maxZ:5.295,profile:Object.freeze(profile)})
}
export const hallCases=Object.freeze([
  caseAt('end',7.05,10.59,.81,.81,
    {from:7.054,to:10.59,front:.770,proud:.808,top:.805}),
  caseAt('fireplace',0,3.56,.79,.78,
    {from:0,to:3.551,front:.749,proud:.787,top:.774})
])
export const grilleCentres=Object.freeze([.142,.267,.390,.606,.729,.85])
export const ventCentres=Object.freeze([.25,.75])
