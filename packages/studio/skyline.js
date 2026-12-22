import * as T from './vendor/three.module.js'

// Use the same two triangles as the ground mesh so roads on steep slopes
// follow the visible surface. Clamp points on the last row/column safely.
export function terrainSampler({size, step, origin, y}) {
  if (size !== 257 || step !== 4 || origin !== -512 ||
      !Array.isArray(y) || y.length !== size * size ||
      !y.every(v => Number.isInteger(v) && Math.abs(v) < 50000)) {
    throw new RangeError('Invalid landscape heights')
  }
  const grid = v => Math.max(0, Math.min(size - 1, (v - origin) / step))
  return function height(x, z) {
    const u = grid(x), v = grid(z)
    const i = Math.min(Math.floor(u), size - 2), j = Math.min(Math.floor(v), size - 2)
    const k = j * size + i, a = u - i, b = v - j
    const p = y[k], q = y[k + 1], r = y[k + size], s = y[k + size + 1]
    return (a + b <= 1 ? p + a * (q-p) + b * (r-p)
                       : s + (1-a) * (r-s) + (1-b) * (q-s)) / 100
  }
}

function tileSize(blocks) {
  if (!Array.isArray(blocks) || !blocks.length || blocks.length > 1024)
    throw new RangeError('Invalid skyline tile')
  let count = 0
  for (const [base, top, rings, xz, roof] of blocks) {
    const n = xz.length / 2
    if (!Number.isInteger(base) || !Number.isInteger(top) || base >= top || base < -5000 || top > 5000 ||
        !Array.isArray(rings) || !rings.every(v => Number.isInteger(v) && v >= 3) ||
        rings.reduce((sum, v) => sum + v, 0) !== n ||
        !Array.isArray(xz) || !xz.every(v => Number.isInteger(v) && Math.abs(v) <= 5120) ||
        !Array.isArray(roof) || !roof.length || roof.length % 3 ||
        !roof.every(v => Number.isInteger(v) && v >= 0 && v < n)) {
      throw new RangeError('Invalid skyline footprint')
    }
    count += 6 * n + roof.length
    if (count > 96000) throw new RangeError('Skyline tile is too large')
  }
  return count
}

// One draw per streamed district. All contours are already split and
// triangulated offline, including courtyards. Shared material belongs to
// the district renderer. The caller disposes the geometry on eviction.
export function skylineMesh(blocks, material) {
  const count = tileSize(blocks)
  const positions = new Float32Array(count * 3)
  const colours = new Uint8Array(count * 3)
  const contours = new Uint8Array(count * 4)
  let p = 0
  for (const [base, top, rings, xz, roof] of blocks) {
    // Linear stone colours. Ground contact shadow and restrained variation
    // are tied to each contour so streaming order never changes the colour.
    const tint = .95 + .1 * ((Math.imul(xz[0], 127) ^ Math.imul(xz[1], 231)) & 255) / 255
    const key = (Math.imul(xz[0], 941) ^ Math.imul(xz[1], 727)) >>> 0
    const ridge = [[46, 51, 59], [60, 63, 65], [39, 42, 50], [74, 69, 63]][key % 4]
    const eave = [[135, 109, 86], [96, 85, 73], [139, 133, 120], [96, 63, 48], [101, 108, 114]][(key >>> 9) % 5]
    const foot = eave.map(c => c * .52)
    // A constant lift for every vertex in this contour, including holes.
    const cx=Math.max(0,Math.min(255,Math.round(xz[0]/40)+128))
    const cz=Math.max(0,Math.min(255,Math.round(xz[1]/40)+128))
    function add(i, y, c) {
      const k=p/3*4
      contours[k]=cx;contours[k+1]=cz
      contours[k+2]=Math.round(top/10)+48
      contours[k+3]=Math.ceil((top-base)/10)+4
      positions[p] = xz[i * 2] / 10
      positions[p + 1] = y / 10
      positions[p + 2] = xz[i * 2 + 1] / 10
      colours[p++] = c[0] * tint
      colours[p++] = c[1] * tint
      colours[p++] = c[2] * tint
    }
    for (const v of roof) add(v, top, ridge)
    let start = 0
    for (const n of rings) {
      for (let i = start; i < start + n; ++i) {
        const j = i + 1 === start + n ? start : i + 1
        add(i, base, foot)
        add(j, base, foot)
        add(j, top, eave)
        add(i, base, foot)
        add(j, top, eave)
        add(i, top, eave)
      }
      start += n
    }
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.BufferAttribute(positions, 3))
  geometry.setAttribute('color', new T.BufferAttribute(colours, 3, true))
  geometry.setAttribute('contour', new T.BufferAttribute(contours, 4))
  geometry.computeVertexNormals()
  geometry.computeBoundingSphere()
  const mesh = new T.Mesh(geometry, material)
  mesh.name = 'Glasgow · roof contours'
  return mesh
}
