// Shared by the room, first-person tools and the linked desk. The bottom
// piece owns the footprint. Upper records retain their own IDs and notes,
// with placement derived from the bottom piece, even after a move or turn.
const decks=new Set(['platform','platform-narrow','staging-deck-6x4','staging-deck-6x3'])
const chairs=new Set(['burgess-turini-18-3','banquet-chair','checked-banquet-chair',
  'pink-chair','gallery-chair-red-gold','chiavari-chair'])
export const isDeck=p=>decks.has(p?.slug)
export const layers=p=>Array.isArray(p?.stacked)?p.stacked.length+1:1
export const stackable=p=>!!p&&!p.seats?.length&&Math.abs(p.y??0)<.001&&
  (isDeck(p)||chairs.has(p.slug)&&!p.isStudioDefault)
export const matching=(a,b)=>stackable(a)&&stackable(b)&&a.slug===b.slug&&
  (a.chairStyle??null)===(b.chairStyle??null)&&Math.abs((a.scale??1)-(b.scale??1))<1e-6

// Cushions nest forward of the raked back. These are visual pitches based
// on the model's seat rails and bumpers, not a manufacturer's load rating.
export function pitch(p){
  if(isDeck(p))return {up:.4,forward:0}
  return p.slug==='chiavari-chair'||p.chairStyle==='chiavari'?
    {up:.094,forward:.044}:{up:.081,forward:.045}
}
export function stackShape(item,extra){
  const {up,forward}=pitch(item),delta=extra-(layers(item)-1)
  return {...item,height:item.height+up*delta,depth:item.depth+forward*delta,nest:forward*extra}
}
export function stackIssue(p,n){
  if(!stackable(p))return 'Choose loose chairs or platforms.'
  if(!isDeck(p)&&n>10)return 'A chair stack holds up to 10 chairs.'
  if(n>16||stackShape(p,n-1).height*(p.scale??1)>6.69)return 'Too high for the Grand Hall ceiling.'
  return ''
}
export function stackLabel(p,n=layers(p)){
  return isDeck(p)?n+' platforms · '+Math.round(n*pitch(p).up*(p.scale??1)*100)+' cm':
    n+' of 10 chairs'
}

const quarter=Math.PI/2
const axes=(p,q)=>{
  const c=Math.cos(q.angle),s=Math.sin(q.angle)
  const x=p.x-q.x,z=p.z-q.z
  return {u:x*c-z*s,v:x*s+z*c,c,s}
}
export function offset(q,u,v){
  const c=Math.cos(q.angle),s=Math.sin(q.angle)
  return {x:q.x+u*c+v*s,z:q.z-u*s+v*c}
}

// Look in a local frame, never in an axis-aligned bounding box. Aiming at
// the rim or the skirt explicitly asks for the adjacent bay. The middle of
// the carpet is reserved for building upwards.
export function rim(q,point){
  const {u,v}=axes(point,q)
  const a=q.width*q.scale/2-Math.abs(u),b=q.depth*q.scale/2-Math.abs(v)
  if(Math.min(a,b)>.15*q.scale)return null
  return a<b?(u<0?'-u':'+u'):(v<0?'-v':'+v')
}

// Keep the closest quarter turn of the incoming piece. Small tangential
// errors centre a module or flush its end. Larger offsets allow staggered
// runs. Never rotate one member of a rigid multi-selection independently.
export function deckJoins(layout,p,{exclude,edge,rigid=false,walk=false,turns=null}={}){
  if(!isDeck(p)||p.y>.001)return []
  const candidates=[]
  for(let j=0;j<layout.length;j++){
    const q=layout[j]
    if(!isDeck(q)||q.y>.001||exclude?.has(j)||edge&&edge.index!==j)continue
    const turn=Number.isInteger(turns)?turns:Math.round((p.angle-q.angle)/quarter)
    const angle=q.angle+turn*quarter
    if(rigid&&Math.abs(angle-p.angle)>.00001)continue
    const {u,v}=axes(p,q)
    const w=q.width*q.scale/2,d=q.depth*q.scale/2
    const a=(turn%2?p.depth:p.width)*p.scale/2,b=(turn%2?p.width:p.depth)*p.scale/2
    function seek(axis,normal,tangent,h,k,r,t){
      const sign=normal<0?-1:1
      const gap=Math.abs(normal)-h-r
      if(edge){
        if(edge.side!==(sign<0?'-':'+')+axis)return
      }else{
        if(gap>.24||gap<-(walk?r+.012:Math.min(.55,r*.74)))return
        if(Math.abs(tangent)>k+t-.085)return
      }
      // Keep a small centre deadband when mixed deck widths put the end
      // and centre lines just centimetres apart. A point contact is no join.
      let along=Math.abs(tangent)<.04?0:tangent,nearest=along===0?0:.235
      for(const line of [0,k-t,t-k]){
        const difference=Math.abs(tangent-line)
        if(difference<nearest){nearest=difference;along=line}
      }
      if(edge)along=Math.min(Math.abs(k-t),Math.max(-Math.abs(k-t),along))
      const across=sign*(h+r)
      function propose(value){
        const pos=axis==='u'?offset(q,across,value):offset(q,value,across)
        const item={...p,...pos,angle:rigid?p.angle:angle}
        const score=Math.abs(gap)+Math.abs(value-tangent)*.25+(value===along?0:.08)
        // The shared portion can be shorter than either edge on a return.
        const end=x=>axis==='u'?offset(q,sign*h,x):offset(q,x,sign*h)
        const seam=[end(Math.max(-k,value-t)),end(Math.min(k,value+t))]
        candidates.push({item,index:j,score,seam})
      }
      propose(along)
      if(!edge&&along!==tangent)propose(tangent)
    }
    seek('u',u,v,w,d,a,b)
    seek('v',v,u,d,w,b,a)
  }
  return candidates.sort((a,b)=>a.score-b.score)
}

// Centre overlap is intentional only when directly dragging a single item.
// Passing a chair along a row or a deck along an edge must not create a stack.
export function stackTarget(layout,p,skip){
  if(!stackable(p))return -1
  return layout.findIndex((q,j)=>{
    if(j===skip||!matching(p,q))return false
    const {u,v}=axes(p,q)
    const margin=isDeck(q)?.27:.39
    const centre=v+((q.nest??0)-(p.nest??0))*q.scale/2
    return Math.abs(u)<q.width*q.scale*margin&&Math.abs(centre)<q.depth*q.scale*margin
  })
}

export function joinedDecks(layout,index){
  const found=new Set([index])
  for(const i of found){
    const a=layout[i]
    if(!isDeck(a))break
    for(const [j,b] of layout.entries()){
      if(found.has(j)||!isDeck(b)||Math.abs(a.y-b.y)>.001)continue
      const {u,v}=axes(b,a)
      const turn=Math.round((b.angle-a.angle)/quarter)
      if(Math.abs(b.angle-a.angle-turn*quarter)>.0001)continue
      const du=Math.abs(u)-(a.width*a.scale+(turn%2?b.depth:b.width)*b.scale)/2
      const dv=Math.abs(v)-(a.depth*a.scale+(turn%2?b.width:b.depth)*b.scale)/2
      if(Math.abs(du)<.001&&dv<-.001||Math.abs(dv)<.001&&du<-.001)found.add(j)
    }
  }
  return [...found]
}
