// The source retains two survey entries for the doorway. Exclude these
// before generating optics, halos or ground pools for the public street.
import * as T from './vendor/three.module.js'
import {json} from './atelier.js'
import {blockCutawayGLSL} from './cityBlocks.js'

const clip=(x,lo=0,hi=1)=>Math.min(hi,Math.max(lo,x))
const smooth=x=>clip(x)**2*(3-2*clip(x))
const hall='gcc:24094'
const noWall=[0,0,0,0]

// A wall must be high enough, face the right way, and leave room for the head.
// Fit to the foot of the current LiDAR solid, not the former raster-derived one.
function fit(row,footprints,height){
  const [id,kind,x,z,h,nx,nz,reach,alt]=row
  if(!id || !['bracket','door','column'].includes(kind) ||
    !row.slice(2).every(Number.isFinite) || row.length!==9 ||
    Math.abs(Math.hypot(nx,nz)-1)>.001 || h<2 || h>13 || reach<.2 || reach>1.5)
    throw Error('Invalid lamp registration')
  if(kind==='door')return
  const aimX=x-reach*nx, aimZ=z-reach*nz
  const nearby=footprints.filter(({box:[a,b,w,d]})=>Math.abs(x-a)<w+13&&Math.abs(z-b)<d+13)
  const mount={id,kind,h,reach,edges:[],mass:noWall,
    // weather.illumination() maps -7..3 degrees to this night fraction.
    twilight:1-smooth((alt+7)/10),
    // Keep the surveyed bracket by the Hall downpipe unlit at every hour.
    power:id===hall ? 0 : 1-.69*smooth((Math.hypot(x,z)-36)/104)}
  const fixed=kind!=='bracket'||id===hall
  let best=fixed?{x:aimX,z:aimZ,dx:nx,dz:nz}:null
  for(const b of nearby){
    for(const path of [b.path,...b.holes]){
      let [a,c]=path.at(-1)
      for(const [u,v] of path){
        const vx=u-a,vz=v-c,len=Math.hypot(vx,vz),dx=-vz/len,dz=vx/len
        const t=clip(((aimX-a)*vx+(aimZ-c)*vz)/len,0,len)
        const px=a+dz*t,pz=c-dx*t
        const dist=Math.hypot(px-aimX,pz-aimZ)
        if(dist<12)mount.edges.push([a,c,vx,vz])
        const facing=dx*nx+dz*nz
        if(!fixed && facing>.57 && dist<1.85 && len>.21 && b.top>height(px,pz)+h+.28){
          const inset=clip(t,.10,len-.10)-t
          const score=dist+1.35*(1-facing)+Math.abs(inset)
          if(!best || score<best.score)
            best={x:px+inset*dz,z:pz-inset*dx,dx,dz,block:b.id,mass:b.box,travel:Math.max(3,b.top-b.base+4),margin:Math.min(t,len-t),score}
        }
        a=u;c=v
      }
    }
  }
  if(!best)return
  Object.assign(mount,best)
  const headX=best.x+reach*best.dx,headZ=best.z+reach*best.dz
  mount.ground=id===hall?-3.79:height(best.x,best.z)
  mount.y=mount.ground+h
  if(!Number.isFinite(mount.y))throw Error('Lamp outside height field')
  // Avoid the front socket and neighbouring buildings, even at corners.
  if(!fixed && ((headX>-15.61 && headX<15.48 && headZ>-9.5 && headZ<19.27) ||
      clear(mount,.04,1,0,reach+.42)<reach+.41))return
  return mount
}

// Distance to the first wall along (out,side), measured from the backplate.
// An open half-fan therefore stops at the opposite wall of a narrow lane.
function clear(m,start,out,side,limit){
  const x=m.x+start*m.dx,z=m.z+start*m.dz
  const ux=out*m.dx+side*m.dz,uz=out*m.dz-side*m.dx
  for(const [a,b,vx,vz] of m.edges){
    const det=ux*vz-uz*vx
    if(Math.abs(det)<1e-8)continue
    const d=((a-x)*vz-(b-z)*vx)/det
    const t=((a-x)*uz-(b-z)*ux)/det
    if(d>0 && d<limit && t>=0 && t<=1)limit=d
  }
  return limit
}

function batch(){
  const xyz=[],boxes=[],drops=[],controls=[],detail=[],faces=[]
  return {
    point(m,p,u,v,w,flag=0){
      boxes.push(...m.mass);drops.push(m.travel??0)
      controls.push(m.ground,m.twilight,m.power,flag)
      detail.push(u,v,w)
      return xyz.push(...p)/3-1
    },
    tri:(a,b,c)=>faces.push(a,b,c),
    quad:(a,b,c,d)=>faces.push(a,b,d,b,c,d),
    geometry(hardware){
      const g=new T.BufferGeometry()
      g.setIndex(faces)
      g.setAttribute('position',new T.Float32BufferAttribute(xyz,3))
      g.setAttribute('mass',new T.Float32BufferAttribute(boxes,4))
      g.setAttribute('descent',new T.Float32BufferAttribute(drops,1))
      g.setAttribute('lamp',new T.Float32BufferAttribute(controls,4))
      g.setAttribute(hardware?'color':'distribution',new T.Float32BufferAttribute(detail,3))
      if(hardware)g.computeVertexNormals()
      return g
    }
  }
}

// Local axes are throw, rise, cross-street. The round-ended LED optic on the
// north pavilion has a shorter arm and a painted junction box (photo R15).
const iron=[.064,.076,.078],pewter=[.225,.24,.232],glass=[.65,.62,.49],slate=[.11,.12,.123]
function assemble(m,hardware,light){
  const short=m.id===hall,R=m.reach
  const point=(u,v,w)=>[m.x+u*m.dx+w*m.dz,m.y+v,m.z+u*m.dz-w*m.dx]
  // Sweep rounded sections in the local vertical plane. Separate the flat
  // caps for crisp edges. Smooth the shoulder around the lamp hood only.
  function loft(rows,c,n=8,slope=0,emission=0){
    const add=(u,v,w)=>hardware.point(m,point(u,v,w),...c,emission)
    const profile=rows.map(([u,v,r,s=r,chamfer=0])=>{
      const ring=[]
      for(let i=0;i<n;i++){
        const a=(i+.5)*2*Math.PI/n
        const co=Math.cos(a),si=Math.sin(a)
        const t=r*(co*(1-chamfer)+Math.sign(co)*chamfer)
        ring.push([u+t,v+t*slope,s*(si*(1-chamfer)+Math.sign(si)*chamfer)])
      }
      return ring
    })
    let prev
    for(const ring of profile){
      const next=ring.map(p=>add(...p))
      if(prev)for(let i=0;i<n;i++){
        const j=(i+1)%n
        hardware.quad(prev[i],prev[j],next[j],next[i])
      }
      prev=next
    }
    for(const [ring,top] of [[profile[0],false],[profile.at(-1),true]]){
      const cap=ring.map(p=>add(...p))
      if(!top)cap.reverse()
      for(let i=1;i<n-1;i++)hardware.tri(cap[0],cap[i],cap[i+1])
    }
  }
  if(m.kind==='column'){
    loft([[0,-m.h-.09,.112],[0,-m.h+.34,.112],[0,-m.h+.46,.083],[0,-.06,.046]],slate,10)
    loft([[0,-m.h+.34,.115],[0,-m.h+.38,.115]],pewter,10)
  }else{
    loft([[.043,-.52,.082,.092,.75],[.043,-.055,.082,.092,.75]],pewter)
    loft([[.082,-.50,.052,.081,.76],[.082,-.48,.052,.081,.76]],iron)
    if(short){
      // Return loop, conduit and wall clips beside the lamp in photo R15.
      loft([[.036,-.69,.012],[.036,.62,.012]],pewter)
      for(const v of [-.54,.21,.49])
        loft([[.025,v-.014,.047,.035],[.025,v+.014,.047,.035]],slate)
      loft([[.036,-.69,.012],[.085,-.663,.011],[.111,-.51,.011]],iron)
    }
  }
  // Socket and swept neck. A short upward tilt leaves the underside visible
  // from the pavement, with a recessed warm emitter inside the dark rim.
  const tail=R-.236,edges=short ? 24 : 12,curve=short ? .20 : .34
  loft([[.061,-.13,.063],[.061,-.054,.061],[tail,-.02,.039],[tail,.045,.042]],iron)
  loft([[R,0,.244,.139,curve],[R,.052,.252,.145,curve],[R,.081,.226,.124,curve],[R,.094,.14,.08,curve]],iron,edges,.105)
  loft([[R,-.011,.192,.109,curve],[R,.007,.207,.117,curve]],glass,edges,.105,1)
  if(!m.power)return // No halo on a dormant optic.
  const center=point(R,-.024,0)
  const verts=[]
  for(const [s,t] of [[-1,-1],[1,-1],[1,1],[-1,1]])
    verts.push(light.point(m,center,s,t,1,1))
  light.quad(...verts)
}

function pool(m,light,height){
  const column=m.kind==='column'
  // Elliptical distribution, with its long axis along the street. A fan
  // rather than a flat quad conforms to the sampled fall and stops at walls.
  const size=clip(m.h/8,.68,1.15)
  const throwM=m.reach+1.86*size
  const start=column?m.reach:.055
  const slices=column?28:18,rings=6
  const add=(out,side)=>{
    const x=m.x+out*m.dx+side*m.dz,z=m.z+out*m.dz-side*m.dx
    const y=height(x,z)+.025
    if(!Number.isFinite(y))throw Error('Incomplete lamp ground sample')
    return light.point(m,[x,y,z],(out-throwM)/(6.95*size),side/(9.46*size),1)
  }
  const hub=add(start,0)
  const rays=Array.from({length:slices+1},(_,j)=>{
    const a=Math.PI*(j/slices-.5)*(column?2:1),u=Math.cos(a),v=Math.sin(a)
    return {u,v,end:clear(m,start,u,v,size*10.8)}
  })
  // Limit radial changes beside corners. A jump from a nearby pier to an
  // open road creates sliver triangles cutting across the terrain slope.
  const step=1.65*size
  for(let j=1;j<=slices;j++)rays[j].end=Math.min(rays[j].end,rays[j-1].end+step)
  for(let j=slices-1;j>=0;j--)rays[j].end=Math.min(rays[j].end,rays[j+1].end+step)
  let prev
  for(const {u,v,end} of rays){
    const next=[]
    for(let k=1;k<=rings;k++)next.push(add(start+end*k*u/rings,end*k*v/rings))
    if(prev){
      light.tri(hub,prev[0],next[0])
      for(let k=1;k<rings;k++)light.quad(prev[k-1],prev[k],next[k],next[k-1])
    }
    prev=next
  }
}

const shared=blockCutawayGLSL+`
  uniform vec2 cityDir;
  uniform float level,night;
  attribute vec4 lamp,mass;
  attribute float descent;
  // ground, twilight switch, power, optic or distribution kind
  float mountedScale(){return mass.z>0.?blockScale(mass,cityDir,level):1.;}
  float watts(float s){
    return lamp.z*smoothstep(.21,.65,s)*smoothstep(lamp.y-.19,lamp.y+.16,night);
  }
`
function fittingMaterial(uniforms){
  const mat=new T.MeshStandardMaterial({vertexColors:true,roughness:.47,metalness:.29})
  mat.onBeforeCompile=s=>{
    Object.assign(s.uniforms,uniforms)
    s.vertexShader=shared+'varying float optic;\n'+s.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      float mounted=mountedScale();
      transformed.y-=(1.-mounted)*descent;
      optic=lamp.w*watts(mounted);
      if(mounted<.16)transformed.y=lamp.x-2.;
    `)
    s.fragmentShader='varying float optic;\n'+s.fragmentShader.replace('#include <emissivemap_fragment>',`
      #include <emissivemap_fragment>
      totalEmissiveRadiance+=vec3(3.9,2.68,1.47)*optic;
    `)
  }
  mat.customProgramCacheKey=()=>'district-lamps-v1'
  return mat
}

function scatterMaterial(uniforms){
  // RGB is additive in linear light. Only contact shading has coverage.
  return new T.ShaderMaterial({
    uniforms,transparent:true,depthWrite:false,forceSinglePass:true,
    blending:T.CustomBlending,blendSrc:T.OneFactor,blendDst:T.OneMinusSrcAlphaFactor,
    vertexShader:shared+`
      attribute vec3 distribution;
      varying vec2 offset;
      varying float flux;
      flat varying float kind;
      void main(){
        kind=lamp.w;
        offset=distribution.xy;
        float mounted=mountedScale();
        flux=watts(mounted)*distribution.z;
        vec3 p=position;
        if(kind==1.||kind==2.)p.y-=(1.-mounted)*descent;
        vec4 view=modelViewMatrix*vec4(p,1.);
        if(kind==1.){
          // Depth-tested camera-facing scatter. Reduce spill when the hood
          // shields the source in the aerial view. Never flare through a wall.
          float above=normalize(cameraPosition-(modelMatrix*vec4(p,1.)).xyz).y;
          flux*=1.-.79*smoothstep(-.08,.73,above);
          view.xy+=offset*(1.36*distribution.z);
        }
        gl_Position=projectionMatrix*view;
        if(kind!=3.&&flux<=0.)gl_Position=vec4(2.,2.,2.,1.);
      }
    `,
    fragmentShader:`
      varying vec2 offset;
      varying float flux;
      flat varying float kind;
      void main(){
        float d=dot(offset,offset);
        if(kind==3.){
          gl_FragColor=vec4(0.,0.,0.,.50*exp(-5.7*d));
        }else{
          float f;
          if(kind==1.)f=.83*exp(-108.*d)+.137*exp(-16.8*d)+.024*exp(-5.4*d);
          else if(kind==2.){
            float width=.16+.91*offset.y;
            f=.145*exp(-2.45*offset.x*offset.x/(width*width)-2.28*offset.y);
            f*=smoothstep(-.05,.04,offset.y)*(1.-smoothstep(.85,1.,offset.y));
          }else f=.126*exp(-3.62*d)*(1.-smoothstep(.57,1.,d));
          gl_FragColor=vec4(vec3(1.,.618,.303)*(f*flux),0.);
        }
        #include <colorspace_fragment>
      }
    `
  })
}

function localBounce(m,light,height){
  if(m.kind==='column'){
    // The pole remains grounded when dynamic shadows are out of range.
    const feet=[]
    for(const [u,v] of [[-1,-1],[1,-1],[1,1],[-1,1]]){
      const x=m.x+u*.38,z=m.z+v*.38
      feet.push(light.point(m,[x,height(x,z)+.027,z],u,v,0,3))
    }
    light.quad(...feet)
  }else if(m.block!==undefined){
    // Stop the vertical bounce at the edge of the actual supporting facet.
    const width=Math.min(m.margin,2.3)
    if(width<.43)return
    const wash=[]
    for(const [side,drop] of [[-1,1],[1,1],[1,-.05],[-1,-.05]]){
      const x=m.x+.019*m.dx+side*width*m.dz,z=m.z+.019*m.dz-side*width*m.dx
      wash.push(light.point(m,[x,m.y-drop*m.h,z],side,drop,1,2))
    }
    light.quad(...wash)
  }
}

export async function streetLamps(height,roadHeight=height,{
  footprints=[],cityDir={value:new T.Vector2(0,-1)},level={value:0}
}={}){
  const {lamps,credit}=await json('district/lamps')
  const group=new T.Group(),hardware=batch(),light=batch(),mounts=[]
  const night={value:0},uniforms={night,cityDir,level}
  group.name='Merchant City · street lighting'
  for(const row of lamps){
    const m=fit(row,footprints,height)
    if(!m)continue
    assemble(m,hardware,light)
    if(m.power){
      pool(m,light,roadHeight)
      localBounce(m,light,height)
    }
    delete m.edges
    mounts.push(m)
  }
  const fixtures=new T.Mesh(hardware.geometry(true),fittingMaterial(uniforms))
  const effects=new T.Mesh(light.geometry(false),scatterMaterial(uniforms))
  fixtures.name='Glassford Street · casings and optics'
  fixtures.receiveShadow=true
  effects.name='Glassford Street · light pools and glow'
  // Keep both out of override depth passes, which ignore the cutaway shader.
  for(const obj of [fixtures,effects]){obj.layers.set(4);group.add(obj)}
  group.userData={
    credit,mounts,
    tune(value){night.value=Number.isFinite(value)?clip(value):0},
    dispose(){
      for(const child of group.children){child.geometry.dispose();child.material.dispose()}
      group.clear()
    }
  }
  return group
}

