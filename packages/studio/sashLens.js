import * as T from './vendor/three.module.js'
import {sashSections} from './craft/windows.js'

// A common image of the room for the five parallel window recesses. The
// fragment shader reprojects its reflected hit from each actual pane.
export const sashUniforms={
  sashView:{value:null},sashOutside:{value:new T.Matrix4()},
  sashMirror:{value:null},sashProjection:{value:new T.Matrix4()},sashWeight:{value:0}
}

export function aimSash(camera,eye,z,left,right,bottom,top){
  const distance=eye.z-z
  if(!(distance>.06))return false
  camera.position.set(eye.x,eye.y,z-distance)
  camera.rotation.set(0,Math.PI,0)
  camera.updateMatrixWorld(true)
  const near=camera.near=distance+.003,k=near/distance
  camera.far=distance+32
  // Looking into +Z puts the world's right edge on camera left.
  camera.projectionMatrix.makePerspective((eye.x-right)*k,(eye.x-left)*k,
    (top-eye.y)*k,(bottom-eye.y)*k,near,camera.far)
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
  return true
}

export function unbindSash(){
  sashUniforms.sashView.value=null
  sashUniforms.sashMirror.value=null
  sashUniforms.sashWeight.value=0
}

export function sashLens(gl,scene,compact,software,ambient){
  const camera=new T.PerspectiveCamera(),eye=new T.Vector3(),clear=new T.Color()
  const projection=new T.Matrix4(),frustum=new T.Frustum()
  const bounds=sashSections.map(({centre,r,heights})=>new T.Box3(
    new T.Vector3(centre-r,heights[0],-6.23),
    new T.Vector3(centre+r,r>1?3.76+r:heights.at(-1),-5.78)))
  camera.layers.set(2)
  camera.layers.enable(3)
  const size=Math.min(gl.capabilities.maxTextureSize,compact?576:1152)
  const outside=new T.PerspectiveCamera()
  outside.layers.set(5)
  const makeTarget=(width=size)=>new T.WebGLRenderTarget(width,Math.floor(width*.75),{
    type:gl.extensions.has('EXT_color_buffer_float')?T.HalfFloatType:T.UnsignedByteType,
    generateMipmaps:true,minFilter:T.LinearMipmapLinearFilter,magFilter:T.LinearFilter})
  let target,through,valid=false

  // The street and portico are the very meshes used by an open sash. A
  // separate layer keeps the wall, the hinged leaves and the glass out.
  function frontage(bay,plane,left,right,viewScale){
    const saved=[],visible=bay.street.visible
    function include(o){
      saved.push([o,o.layers.mask])
      o.layers.enable(5)
    }
    outside.position.copy(eye)
    outside.updateMatrixWorld(true)
    const distance=eye.z-plane
    const k=outside.near/distance
    // At arm's length a single light can fill the screen. Spend the
    // existing target on the visible patch of the street. Keep the full
    // mirror for reflections arriving from beyond the edge of the view.
    let bottom=.56,top=5.48
    const span=2*distance/viewScale
    const crop=1-T.MathUtils.smoothstep(span,2.25,3.25)
    if(crop>0){
      // Bound the viewing cone on the common plane. Each side plane
      // retains n.x*x + n.y*y + c >= 0. Tighten against the farthest
      // surviving edge twice to cover pitched, oblique and offset lenses
      // without dividing by the z of a ray parallel to the wall.
      let l=bounds[0].min.x,r=bounds.at(-1).max.x,b=bottom,t=top
      for(let pass=0;pass<2;pass++)for(let i=0;i<4;i++){
        const {normal:n,constant}=frustum.planes[i]
        const c=constant+n.z*plane
        const u=c+n.y*(n.y>0?t:b)
        if(n.x>1e-6)l=Math.max(l,-u/n.x)
        if(n.x< -1e-6)r=Math.min(r,-u/n.x)
        const v=c+n.x*(n.x>0?r:l)
        if(n.y>1e-6)b=Math.max(b,-v/n.y)
        if(n.y< -1e-6)t=Math.min(t,-v/n.y)
      }
      if(r>l&&t>b){
        // Reserve the transmission shader's edge blend plus a margin
        // for the bent exit ray, the moving sash and subpixel jitter.
        const padX=.04*(r-l)+.035+.012*distance
        const padY=.04*(t-b)+.035+.012*distance
        left+=crop*(l-padX-left)
        right+=crop*(r+padX-right)
        bottom+=crop*(b-padY-bottom)
        top+=crop*(t+padY-top)
      }
    }
    outside.projectionMatrix.makePerspective((left-eye.x)*k,(right-eye.x)*k,
      (top-eye.y)*k,(bottom-eye.y)*k,outside.near,outside.far)
    outside.projectionMatrixInverse.copy(outside.projectionMatrix).invert()
    try{
      for(const mesh of bay.exterior)include(mesh)
      for(const child of scene.children)if(child.isLight)include(child)
      bay.street.visible=true
      bay.street.traverse(include)
      gl.setRenderTarget(through)
      gl.render(scene,outside)
      sashUniforms.sashOutside.value.multiplyMatrices(outside.projectionMatrix,outside.matrixWorldInverse)
    }finally{
      bay.street.visible=visible
      for(const [o,mask] of saved)o.layers.mask=mask
    }
  }

  gl.domElement?.addEventListener?.('webglcontextrestored',()=>{valid=false;unbindSash()})

  return (d,view,sample,render)=>{
    if(software||d?.id!=='grand-hall'||!d.balcony?.exterior||!view.isPerspectiveCamera||
       ambient.indoors.value<=.01||d.stage.value<.998||!d.form.visible||!d.root.visible)return
    view.getWorldPosition(eye)
    // Just inside the raised sash track. Skip the pass entirely when the
    // viewer looks away, steps outside, or returns to the plan.
    const plane=-5.77
    if(eye.z-plane<=.06)return
    frustum.setFromProjectionMatrix(projection.multiplyMatrices(view.projectionMatrix,view.matrixWorldInverse))
    let left=Infinity,right=-Infinity
    for(const box of bounds)if(frustum.intersectsBox(box)){
      left=Math.min(left,box.min.x)
      right=Math.max(right,box.max.x)
    }
    if(!(right>left))return
    // Only the main view jitters during accumulation. Hold the reflected
    // image fixed for its remaining samples, never across ordinary frames.
    if(sample<=1||!valid){
      if(!aimSash(camera,eye,plane,left-.42,right+.42,.56,5.48))return
      target??=makeTarget()
      through??=makeTarget(compact?Math.min(768,gl.capabilities.maxTextureSize):size)
      const old=gl.getRenderTarget(),face=gl.getActiveCubeFace(),mip=gl.getActiveMipmapLevel()
      const bg=scene.background,alpha=gl.getClearAlpha(),auto=gl.autoClear,shadow=gl.shadowMap.needsUpdate
      const floorMirror=ambient.hasMirror.value
      gl.getClearColor(clear)
      valid=false
      try{
        ambient.hasMirror.value=0
        scene.background=null
        gl.setClearColor(0,0)
        gl.autoClear=true
        gl.shadowMap.needsUpdate=false
        gl.setRenderTarget(target)
        render(camera,target.height)
        sashUniforms.sashProjection.value.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
        frontage(d.balcony,plane,left-.42,right+.42,view.projectionMatrix.elements[5])
        valid=true
      }finally{
        gl.setRenderTarget(old,face,mip)
        gl.shadowMap.needsUpdate=shadow
        gl.autoClear=auto
        gl.setClearColor(clear,alpha)
        ambient.hasMirror.value=floorMirror
        scene.background=bg
      }
    }
    sashUniforms.sashView.value=through.texture
    sashUniforms.sashMirror.value=target.texture
    sashUniforms.sashWeight.value=T.MathUtils.smoothstep(eye.z-plane,.06,.38)*
      T.MathUtils.smoothstep(ambient.indoors.value,.01,.92)
  }
}
