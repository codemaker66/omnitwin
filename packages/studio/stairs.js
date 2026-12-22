// Stair 5, Trades Hall. World metres, y up. The Grand Hall floor is y=0.
// Noses and landings were sampled from the Matterport cloud, checked against
// TH-(10)-002 and FIRST 2010. Sweeps 077–082 and 146 inform the joinery,
// brass, lamps and anti-slip strips. Profiles and finishes are interpretive.
export function buildStair(T) {
  const group = new T.Group()
  group.name = 'Stair 5 · principal staircase'
  const V = (x, y, z) => new T.Vector3(x, y, z)
  const up = V(0, 1, 0)
  const stone = 'Limestone'
  const bronze = 'Dark bronze and walnut'
  const brass = 'Polished brass'
  const glass = 'Opal glass'
  const finishes = new Map([
    [stone, { roughness: .83 }],
    [bronze, { roughness: .38, metalness: .20 }],
    [brass, { roughness: .32, metalness: .52 }],
    [glass, { roughness: .30, emissive: 0xffdb96, emissiveIntensity: .68 }],
  ])

  // One indexed batch per finish. No individual draw calls for balusters,
  // nosings, newel rings, fillets, etc. All generated vertices are local to
  // this group so the assembly can be animated and disposed as one object.
  const buffers = new Map()
  const colours = new Map()
  const batch = (key) => {
    if (!buffers.has(key)) buffers.set(key, { points: [], normals: [], colours: [], indices: [] })
    return buffers.get(key)
  }
  const tint = (hex) => {
    if (!colours.has(hex)) colours.set(hex, new T.Color(hex))
    return colours.get(hex)
  }
  function vertex(b, p, n, hex) {
    const c = tint(hex)
    b.points.push(p.x, p.y, p.z)
    b.normals.push(n.x, n.y, n.z)
    b.colours.push(c.r, c.g, c.b)
  }
  // Lathe pole quads contain one triangle with coincident corners. Sphere
  // UV seams also leave isolated vertices. Trim each reusable source once,
  // preserving face order, split normals and every referenced attribute.
  function trimPoles(shape) {
    const { position } = shape.attributes
    const ix = shape.index.array
    const a = V(), ab = V(), ac = V()
    const used = new Set(), faces = []
    for (let i = 0; i < ix.length; i += 3) {
      a.fromBufferAttribute(position, ix[i])
      ab.fromBufferAttribute(position, ix[i + 1]).sub(a)
      ac.fromBufferAttribute(position, ix[i + 2]).sub(a)
      if (ab.cross(ac).lengthSq() === 0) continue
      for (let j = i; j < i + 3; j++) {
        used.add(ix[j])
        faces.push(ix[j])
      }
    }
    const remap = new Uint32Array(position.count)
    let count = 0
    for (let i = 0; i < position.count; i++) {
      if (used.has(i)) remap[i] = count++
    }
    for (const [name, src] of Object.entries(shape.attributes)) {
      const dst = new T.BufferAttribute(new src.array.constructor(count * src.itemSize), src.itemSize, src.normalized)
      for (const i of used) dst.copyAt(remap[i], src, i)
      shape.setAttribute(name, dst)
    }
    shape.setIndex(faces.map(i => remap[i]))
    return shape
  }
  const unitBox = new T.BoxGeometry()
  const unitRod = new T.CylinderGeometry(1, 1, 1, 8)
  const ball = trimPoles(new T.SphereGeometry(1, 16, 12))
  const joint = trimPoles(new T.SphereGeometry(1, 8, 5))
  const p = V(), n = V()
  const normalMatrix = new T.Matrix3()
  const matrix = new T.Matrix4()
  const identity = new T.Quaternion()
  function place(shape, centre, scale, rotation, key, colour) {
    const b = batch(key)
    const start = b.points.length / 3
    matrix.compose(centre, rotation, scale)
    normalMatrix.getNormalMatrix(matrix)
    const { position, normal } = shape.attributes
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i).applyMatrix4(matrix)
      n.fromBufferAttribute(normal, i).applyNormalMatrix(normalMatrix)
      vertex(b, p, n, colour)
    }
    for (const i of shape.index.array) b.indices.push(start + i)
  }
  const rod = (a, b, r, key, hex) => {
    const axis = b.clone().sub(a)
    const length = axis.length()
    const rotation = new T.Quaternion().setFromUnitVectors(up, axis.normalize())
    place(unitRod, a.clone().lerp(b, .5), V(r, length, r), rotation, key, hex)
  }
  function turn(profile, segments = 12) {
    return trimPoles(new T.LatheGeometry(profile.map(([r, h]) => new T.Vector2(r, h)), segments))
  }
  // Extrude an x/z footprint with a horizontal top. Top and side normals
  // are split so even the narrow nosing bands stay crisp at oblique angles.
  function prism(path, y, thickness, top = 0xead8b7, face = 0xc6a781, key = stone) {
    const ring = path.map(([x,z]) => new T.Vector2(x, z))
    if (T.ShapeUtils.isClockWise(ring)) ring.reverse()
    const triangles = T.ShapeUtils.triangulateShape(ring, [])
    const b = batch(key)
    const base = b.points.length / 3
    const count = ring.length
    for (const a of ring) vertex(b, V(a.x, y, a.y), up, top)
    for (const a of ring) vertex(b, V(a.x, y - thickness, a.y), V(0,-1,0), face)
    for (const [i,j,k] of triangles) {
      b.indices.push(base+i, base+k, base+j, base+count+i, base+count+j, base+count+k)
    }
    ring.forEach((a, i) => {
      const c = ring[(i + 1) % count]
      const normal = V(c.y - a.y, 0, a.x - c.x).normalize()
      const first = b.points.length / 3
      for (const [point, h] of [[a, y], [c, y], [c, y-thickness], [a, y-thickness]]) {
        vertex(b, V(point.x, h, point.y), normal, face)
      }
      b.indices.push(first, first+1, first+2, first, first+2, first+3)
    })
  }
  const warmGold = 0xe5b36b, agedGold = 0xc18b46, dark = 0x492b21, umber = 0x744630
  // Leading edge A → B, with the upper tread to its left in x/z.
  function tread(path, y, h = .272, top) {
    prism(path, y, h, top)
    const [[x,z],[u,v]] = path
    const dx = u-x, dz = v-z
    const length = Math.hypot(dx, dz)
    const yaw = new T.Quaternion().setFromAxisAngle(up, -Math.atan2(dz, dx))
    const strip = (width, inset, drop, depth, key, colour) => {
      const centre = V((x+u)/2 - inset*dz/length, y-drop, (z+v)/2 + inset*dx/length)
      place(unitBox, centre, V(length,depth,width), yaw, key, colour)
    }
    strip(.022, -.009, .035, .020, stone, 0x886a4f)
    strip(.060, .012, .010, .022, brass, agedGold)
    strip(.032, .030, -.002, .006, bronze, 0x283639)
    strip(.008, .051, -.002, .005, brass, warmGold)
  }
  // Four approach rises through G.07, including the deep crossover,
  // then the nine treads of the central run, ending at the bifurcation.
  const approach = [5.443, 5.710, 5.988, 6.270, 7.66]
  const approachY = [-3.455, -3.312, -3.173, -3.025]
  const run = [7.66, 7.938, 8.217, 8.493, 8.772, 9.053, 9.336, 9.615, 9.865, 11.713]
  const runY = [-2.894, -2.754, -2.615, -2.473, -2.336, -2.183, -2.038, -1.895, -1.745]
  const straight = (start, end, stops, heights) => heights.forEach((y,i) => {
    const z = stops[i], next = stops[i+1]
    tread([[start,z],[end,z],[end,next],[start,next]],y)
  })
  straight(-1.385, 1.445, approach, approachY)
  straight(-1.215, 1.185, run, runY)
  // F.16 connects the stair to the hall, Saloon, and north lobby.
  // The final nose is a short strip on each side of the central well.
  prism([[-5.905,6.363],[-2.955,6.363],[-2.955,6.443],[2.945,6.443],
    [2.945,8.153],[-2.995,8.153],[-2.995,7.863],[-5.905,7.863]],-.045,.245,0xecdaba)
  const post = turn([
    [0,0],[.134,0],[.134,.07],[.117,.09],[.116,.19],[.097,.21],
    [.079,.25],[.086,.34],[.103,.42],[.086,.49],[.070,.53],
    [.070,.68],[.103,.72],[.108,.75],[.093,.78],[.084,.82],
    [.128,.88],[.138,.91],[.138,.94],[.105,.958],[.100,.98],[0,.98],
  ],16)
  const spindle = turn([
    [0,0],[.044,0],[.045,.10],[.039,.12],[.039,.18],[.032,.21],[.027,.32],
    [.044,.50],[.049,.57],[.039,.64],[.026,.68],[.021,.75],[.035,.82],
    [.035,.91],[.043,.92],[.043,1],[0,1],
  ],8)
  const crown = turn([
    [0,0],[.098,0],[.09,.04],[.06,.066],[.072,.102],[.084,.14],
    [.074,.184],[.048,.21],[.033,.232],[0,.26],
  ])
  const lampNeck = turn([
    [0,0],[.107,0],[.107,.052],[.075,.08],[.068,.105],[.084,.138],[.051,.159],
    [.029,.2],[.032,.39],[.060,.439],[.077,.49],[.165,.56],[.180,.582],[.180,.59],[.17,.595],[0,.595],
  ])
  const lampFinial = turn([[0,0],[.18,0],[.19,.005],[.19,.014],[.18,.023],[.084,.05],[.053,.077],[.04,.11],[0,.129]])
  const one = V(1,1,1)
  function newel(x, z, y, high) {
    const origin = V(x, y, z)
    place(post, origin, V(1,high ? 1.12 : 1,1), identity, bronze, dark)
    for (const [dy,r] of [[.074,.134],[.185,.118],[.764,.108],[.916,.14]]) {
      const height = y + dy*(high ? 1.12 : 1)
      rod(V(x,height,z),V(x,height+.012,z),r,brass,agedGold)
    }
    if (!high) {
      place(crown, V(x,y+.97,z), one, identity, bronze, umber)
      return
    }
    const base = y+1.084
    place(lampNeck,V(x,base,z),one,identity,bronze,0x2c2824)
    rod(V(x,base+.55,z),V(x,base+.572,z),.174,brass,warmGold)
    place(ball,V(x,base+.722,z),V(.216,.202,.216),identity,glass,0xfff5db)
    place(lampFinial,V(x,base+.836,z),one,identity,bronze,0x302920)
    // Narrow metal ribs over the opaline globe.
    for (let i=0; i<4; i++) {
      const a = i*Math.PI/2
      let prev
      for (const phi of [-.79,-.39,0,.35,.65]) {
        const r = Math.cos(phi)*.217
        const point = V(x+Math.cos(a)*r,base+.722+Math.sin(phi)*.203,z+Math.sin(a)*r)
        if (prev) rod(prev,point,.008,bronze,0x31271e)
        prev = point
      }
    }
  }
  function rail(a, b, count) {
    const height = .88
    const line = (h, radius, material, colour) => {
      const rise = V(0,h,0)
      rod(a.clone().add(rise),b.clone().add(rise),radius,material,colour)
    }
    line(.014,.069,bronze,dark)
    line(.068,.040,bronze,umber)
    for (let i=1; i<=count; i++) {
      const base = a.clone().lerp(b,i/(count+1))
      place(spindle,base,V(1,height-.05,1),identity,bronze,umber)
    }
    line(height-.065,.041,bronze,dark)
    line(height,.061,bronze,umber)
    line(height+.052,.013,brass,warmGold)
  }
  rail(V(-1.215,-.045,8.065),V(1.185,-.045,8.065),13)
  const returns = [9.865,9.548,9.268,8.989,8.713,8.432,8.153]
  const topY = [-.897,-.756,-.603,-.461,-.318,-.179]
  for (const side of [-1,1]) {
    // Centres and lantern post positions from the point cloud. Each winder
    // meets a rectangle, not a circular outside wall.
    const pivot = side>0 ? 1.185 : -1.215
    const outside = side>0 ? 2.945 : -2.995
    const radius = Math.abs(outside-pivot)
    const depth = 11.713 - 9.865
    const outer = (i) => {
      const angle = i*Math.PI/10
      const d = Math.min(radius/Math.sin(angle),depth/Math.cos(angle))
      return [pivot+side*Math.sin(angle)*d, 9.865+Math.cos(angle)*d]
    }
    const corner = Math.atan2(radius, depth)*10/Math.PI
    const cap = [pivot,9.865]
    for (let i=0; i<5; i++) {
      const fan = [outer(i)]
      if (i<corner && i+1>corner) fan.push([outside,11.713])
      fan.push(outer(i+1))
      // Orient the leading edges toward the preceding step on both sides.
      const shape = side>0 ? [fan[0],cap,...fan.slice(1).reverse()] : [cap,...fan]
      tread(shape,-1.745+(i+1)*.142)
    }
    const lo = Math.min(pivot,outside), hi = Math.max(pivot,outside)
    topY.forEach((y,i) => {
      const z=returns[i], next=returns[i+1]
      tread([[hi,z],[lo,z],[lo,next],[hi,next]],y)
    })
    // Landing nosing, aligned with final riser.
    place(unitBox,V((lo+hi)/2,-.052,8.14),V(hi-lo,.021,.063),identity,brass,agedGold)
    place(unitBox,V((lo+hi)/2,-.04,8.13),V(hi-lo,.006,.033),identity,bronze,0x283639)
    const foot = V(pivot,-.045,8.065)
    const split = V(pivot,-.994,9.865)
    newel(pivot,foot.z,foot.y,false)
    newel(pivot,split.z,-.095,true)
    place(post,V(pivot,-1.746,split.z),V(1.17,1.69,1.17),identity,bronze,dark)
    rail(foot,split,11)
    // The narrow wood panel carries the rake rail above each stepped side.
    const inside = pivot-side*.025
    for (let i=0;i<topY.length;i++) {
      const z0 = returns[i+1], z1=returns[i]
      const capTop = -.045-(z0-8.065)*.522
      const bottom = topY[i]-.239
      const h = capTop-bottom
      place(unitBox,V(inside,capTop-h*.5,(z0+z1)*.5),V(.122,h,z1-z0),identity,bronze,dark)
    }

    // Supported brass handrails below the landing, then around both fan
    // turns. The return rails stand independently when the wall is cut away.
    function handhold(points, height=.83, width=.026) {
      let prev
      for (const [x,y,z] of points) {
        const q = V(x,y+height,z)
        if (prev) rod(prev,q,width,brass,warmGold)
        rod(V(x,y-.154,z),q,.019,bronze,dark)
        rod(V(x,y-.136,z),V(x,y+.037,z),.032,bronze,dark)
        rod(V(x,y+.037,z),V(x,y+.056,z),.035,brass,agedGold)
        place(joint,q,V(width,width,width),identity,brass,warmGold)
        prev = q
      }
    }
    const approachEdge = side>0 ? 1.379 : -1.33
    handhold([[approachEdge,-3.48,5.5],[approachEdge,-3.025,6.32],[approachEdge,-3.025,6.7]])
    const centreEdge = pivot-side*.115
    handhold([[centreEdge,-2.935,7.71],[centreEdge,-2.585,8.35],
      [centreEdge,-2.216,9.08],[centreEdge,-1.804,9.86]],.823)
    const edge = outside-side*.088
    const rake = [[edge,-.05,8.08],[edge,-.468,8.81],[edge,-.829,9.53],[edge,-1.01,9.9]]
    // Along the outer margin of the fan, with the door behind left clear.
    for (let i=4;i>=0;i--) {
      const [x,z] = outer(i)
      rake.push([pivot+(x-pivot)*.95,-1.745+i*.142,9.865+(z-9.865)*.95])
      if (i===3) rake.push([edge,-1.39,11.625])
    }
    handhold(rake)
  }
  for (const shape of [unitBox,unitRod,ball,joint,post,spindle,crown,lampNeck,lampFinial]) shape.dispose()
  for (const [key, b] of buffers) {
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position',new T.Float32BufferAttribute(b.points,3))
    geometry.setAttribute('normal',new T.Float32BufferAttribute(b.normals,3))
    geometry.setAttribute('color',new T.Float32BufferAttribute(b.colours,3))
    geometry.setIndex(b.indices)
    geometry.computeBoundingBox()
    geometry.computeBoundingSphere()
    const material = new T.MeshStandardMaterial({vertexColors:true,...finishes.get(key)})
    material.name = key
    const mesh = new T.Mesh(geometry,material)
    mesh.name = 'Stair 5 · ' + key
    mesh.castShadow = key !== glass
    mesh.receiveShadow = true
    group.add(mesh)
  }
  return group
}
