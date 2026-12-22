import * as T from './vendor/three.module.js'

// G.07 uses two independently surveyed door sets. While both are visible
// the street owns the leaves, shutters and step up to the inner sill.
// Trim only the temporary passage copies, never the room's survey buffers.
function clearClosedPair(room){
  const changed=[]
  for(const mesh of room.form.children){
    if(!mesh.geometry?.index)continue
    const [x,z]=mesh.userData.wall??[]
    const leaves=z===-1,floor=x===0&&z===0,shutters=Math.abs(x)===1&&z===0
    if(!leaves&&!floor&&!shutters)continue
    const original=mesh.geometry,p=original.attributes.position,ix=original.index.array
    const kept=[]
    function onLeaf(i){
      return Math.abs(p.getX(i))<.787&&p.getY(i)<room.floor+2.28&&
        p.getZ(i)>-6.10&&p.getZ(i)<-5.82
    }
    function onStreet(i){
      return p.getZ(i)<-6.02&&Math.abs(p.getX(i))<.92&&
        (floor?p.getY(i)<room.floor+.012:original.attributes.kind?.getX(i)===0)
    }
    for(let i=0;i<ix.length;i+=3){
      const a=ix[i],b=ix[i+1],c=ix[i+2]
      if(!leaves&&onStreet(a)&&onStreet(b)&&onStreet(c))continue
      if(leaves&&onLeaf(a)&&onLeaf(b)&&onLeaf(c)){
        // The header spans both jambs. No single leaf triangle does.
        const x=p.getX(a),u=p.getX(b),v=p.getX(c)
        if(Math.max(x,u,v)-Math.min(x,u,v)<1)continue
      }
      kept.push(a,b,c)
    }
    if(kept.length===ix.length)continue
    const open=original.clone().setIndex(kept)
    // The substrate has long triangles crossing the joint. Stop their
    // outer ends beneath the sill, retaining the interior half of the slab.
    if(floor)for(let i=0;i<p.count;i++){
      if(onStreet(i))open.attributes.position.setZ(i,-6.02)
    }
    changed.push({mesh,open,original})
    mesh.geometry=open
  }
  return ()=>{
    for(const {mesh,open,original} of changed){
      if(mesh.geometry===open)mesh.geometry=original
      open.dispose()
    }
  }
}

// One indexed batch. Use the same local metre coordinates and material
// channels as the existing foyer so the plaster receives its actual lamps.
function lining(d){
  const xyz=[],normal=[],colours=[],kind=[],index=[]
  const boxGeometry=new T.BoxGeometry(),rodGeometry=new T.CylinderGeometry(1,1,1,6)
  const mat=new T.Matrix4(),nmat=new T.Matrix3(),origin=new T.Vector3(),size=new T.Vector3()
  const rot=new T.Quaternion(),axis=new T.Vector3(0,1,0),v=new T.Vector3(),tint=new T.Color()
  const ivory=0xf1e2c6,cream=0xffefd2,flute=0xbca37d,oat=0xd3bd99
  function stamp(g,c,k=0){
    tint.set(c);nmat.getNormalMatrix(mat)
    const start=kind.length
    for(let i=0;i<g.attributes.position.count;i++){
      v.fromBufferAttribute(g.attributes.position,i).applyMatrix4(mat)
      xyz.push(v.x,v.y,v.z)
      v.fromBufferAttribute(g.attributes.normal,i).applyNormalMatrix(nmat)
      normal.push(v.x,v.y,v.z)
      colours.push(tint.r,tint.g,tint.b)
      kind.push(k)
    }
    for(const i of g.index.array)index.push(i+start)
  }
  function box(x,y,z,w,h,l,c,k){
    mat.makeScale(w,h,l).setPosition(x,y,z)
    stamp(boxGeometry,c,k)
  }
  const top=d.ceiling,y=d.floor
  // The outer soffit stays with the street transom throughout the shot.
  box(0,y-.014,-6.052,1.492,.032,.099,0xaa7639,3)
  box(0,y+.006,-5.362,1.46,.012,.094,0x895925,3)
  box(.03,top+.038,5.965,3.03,.076,1.256,ivory)
  // Line the return up to the Robert Adam reveal. At this viewing angle
  // its timber side cheeks are visible behind the open pair of leaves.
  for(const s of [-1,1]){
    box(2.94,y+1.062,.118+s*.681,1.276,2.126,.09,0x63351c,1)
    box(2.68,y+1.056,.118+s*.624,.08,2.112,.026,0x986344,1)
  }
  // Capture through the open inner pair beyond the reveal. Separate
  // channel so the photograph never spills across an edge or fitting.
  box(3.561,y+1.058,.118,.017,2.128,1.321,0xc7b092,21)
  box(2.94,y+2.143,.118,1.276,.086,1.382,0x61391f,2)
  box(2.94,y-.043,.118,1.276,.098,1.382,0x835434,2)
  // Under the cut plane: ceiling field and moulding along the cove.
  box(0,top+.04,0,3.36,.08,10.76,ivory)
  for(const s of [-1,1]){
    box(1.531*s,top-.012,0,.051,.025,10.69,oat)
    box(1.495*s,top-.013,0,.024,.027,10.69,cream)
    box(1.461*s,top-.004,0,.012,.009,10.69,flute)
    box(0,top-.008,5.242*s,2.94,.018,.035,oat)
    box(0,top-.011,5.224*s,2.94,.023,.018,cream)
  }
  // Rectified soffit, sweep 86. All leaves share one mould. Keep the
  // reveal and pendant chain clear and the plaster in this one batch.
  const tau=Math.PI*2
  const petal=new T.SphereGeometry(1,6,4)
  const vertical=new T.Vector3(0,1,0)
  function bud(x,z,h,a,length,width,depth,c=cream){
    mat.compose(origin.set(x,top-h,z),rot.setFromAxisAngle(vertical,-a),size.set(length,depth,width))
    stamp(petal,c)
  }
  function edge(x,z,r,t,h,c){
    const ring=new T.TorusGeometry(r,t,6,r>.8?112:r>.3?80:36).rotateX(Math.PI/2)
    mat.makeTranslation(x,top-h,z)
    stamp(ring,c)
    ring.dispose()
  }
  function bead(a,b,r,c){
    v.subVectors(b,a)
    size.set(r,v.length()+r*.55,r)
    rot.setFromUnitVectors(axis,v.normalize())
    origin.lerpVectors(a,b,.5)
    mat.compose(origin,rot,size)
    stamp(rodGeometry,c)
  }
  function flower(x,z,r,h,n){
    for(let i=0;i<n;i++){
      const a=tau*i/n
      bud(x+r*.59*Math.cos(a),z+r*.59*Math.sin(a),h,a,r*.42,r*1.7/n,.012)
    }
    bud(x,z,h+.006,0,r*.33,r*.33,.014,ivory)
    bud(x,z,h+.015,0,r*.17,r*.17,.012,cream)
  }
  for(const z of [-2.699,.005,2.708]){
    const middle=Math.abs(z)<1,outer=middle?1.264:.95
    const pos=(a,r,h=.008)=>new T.Vector3(.015+Math.cos(a)*r,top-h,z+Math.sin(a)*r)
    const leaf=(a,r,twist,l,w,h=.012,col=cream)=>{
      const p=pos(a,r)
      bud(p.x,p.z,h,a+twist,l,w,.009,col)
    }
    for(const [r,t,h,c] of [[outer,.008,.005,oat],[outer-.012,.007,.01,cream],
      [outer+.008,.005,.006,ivory],[.629,.007,.009,ivory],[.62,.006,.01,cream],
      [.403,.008,.008,oat],[.392,.008,.012,cream]]){
      edge(.015,z,r,t,h,c)
    }
    for(let i=0;i<24;i++){
      const a=i*tau/24
      bead(pos(a,.112),pos(a,.394),.007,cream)
      leaf(a,.366,0,.039,.012)
      for(const s of [-1,1]){
        leaf(a+s*.039,.385,s*.96,.032,.01,.014,ivory)
        leaf(a+s*.077,.416,s*.9,.029,.013,.009)
      }
      if(i%3===0){
        // The eight-point star has its tips on the outer ring and
        // roots tangent to the smaller moulding. Cast flowers sit in
        // the spandrels. Cut the arrowheads in opposed pairs.
        if(middle){
          const f=a+tau/16
          for(const s of [-1,1]){
            bead(pos(a,outer-.013),pos(a+s*tau/16,.622),.011,ivory)
            leaf(f+s*.061,.845,-s*.76,.074,.019,.012)
            leaf(f+s*.079,.919,s*.85,.048,.014,.011,ivory)
            leaf(f+s*.036,.827,s*.68,.045,.015,.012)
          }
          bead(pos(f,.632),pos(f,.961),.008,cream)
          const p=pos(f,.997)
          flower(p.x,p.z,.074,.011,13)
        }
        for(const s of [-1,1])leaf(a+s*.02,outer,s*.87,.037,.014,.016,ivory)
      }
    }
  }
  // Four small sunken paterae nestled between the three main roses.
  for(const dz of [-3.796,-1.426,1.426,3.796]){
    const z=dz+.005
    edge(.015,z,.143,.013,.011,ivory)
    edge(.015,z,.123,.009,.013,oat)
    flower(.015,z,.111,.015,18)
  }
  petal.dispose()
  boxGeometry.dispose();rodGeometry.dispose()
  const g=new T.BufferGeometry()
  for(const [key,values,width] of [['position',xyz,3],['normal',normal,3],['color',colours,3],['kind',kind,1]])
    g.setAttribute(key,new T.Float32BufferAttribute(values,width))
  g.setIndex(index)
  return g
}

// A soft, short-range contact print follows the actual hinge arcs; the
// directional shadow map cannot resolve the 7 mm clearance at the sill.
function contacts(group,d){
  const pixels=new Uint8Array(96*32*4)
  for(let j=0;j<32;j++)for(let i=0;i<96;i++){
    const x=Math.max(0,Math.abs((i+.5)/96-.5)*.89-.344)
    const z=((j+.5)/32-.5)*.224
    const d2=x*x+z*z
    pixels.set([48,25,12,Math.round(95*Math.exp(-d2/.003)+85*Math.exp(-d2/.00045))],(96*j+i)*4)
  }
  const map=new T.DataTexture(pixels,96,32)
  map.minFilter=map.magFilter=T.LinearFilter;map.needsUpdate=true
  const material=new T.MeshBasicMaterial({map,transparent:true,depthWrite:false})
  const geometry=new T.PlaneGeometry(.89,.224).rotateX(-Math.PI/2)
  const prints=[-1,1].map(()=>new T.Mesh(geometry,material))
  group.add(...prints)
  return {
    set(t){
      const angle=1.4137*T.MathUtils.clamp(t,0,1)
      for(let i=0;i<2;i++){
        const sign=i?1:-1
        prints[i].position.set(-.025+sign*(.753-.376*Math.cos(angle)),d.floor+.016,-6.03+.376*Math.sin(angle))
        prints[i].rotation.y=sign*angle
      }
    },
    dispose(){geometry.dispose();material.dispose();map.dispose()}
  }
}

export function foyerPassage(d){
  const base=d.form.children.find(o=>o.isMesh&&o.geometry.attributes.kind&&o.castShadow&&
    !o.material.map&&o.userData.wall?.[0]===0&&o.userData.wall[1]===0)
  if(!base)throw Error('Entrance foyer needs its completed shell')
  const group=new T.Group()
  group.name='Glassford Street entrance lining'
  const plaster=new T.Mesh(lining(d),base.material)
  plaster.layers.enable(2)
  plaster.receiveShadow=true
  group.add(plaster)
  const contact=contacts(group,d)
  const restore=clearClosedPair(d)
  d.form.add(group)
  contact.set(0)
  let disposed=false
  return {
    set:contact.set,
    dispose(){
      if(disposed)return
      disposed=true
      group.removeFromParent()
      restore()
      contact.dispose()
      plaster.geometry.dispose()
    }
  }
}
