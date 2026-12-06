// ---------------------------------------------------------------------------
// VTH1 thing meshes: what stands in a surveyed room
//
// A thing that stands in a room and is to stay in it (the Saloon's grand
// piano, its counter) is published as its own small mesh, cut by the survey
// tools from the scan's mesh, and one picture that mesh wears. This reads the
// mesh. Unlike a relief (relief-container.ts) it is not a height field on a
// wall: it is whole in three dimensions, already in the room's frame, and one
// file holds one thing.
//
//   "VTH1", u32 vertex count, u32 triangle count, u32 index width (2 | 4),
//   f32[vertices x 3] positions, f32[vertices x 2] texture coordinates,
//   indices (u16 | u32, three a triangle), padded to 4 bytes
//
// Little-endian throughout. The header is read so by name; the three arrays
// are taken as typed arrays over the file's bytes, which read in the
// platform's own byte order: little-endian on every platform the planner
// supports. The padding bytes are counted and not looked at.
// Positions are planner (x, y, z) in metres, y up,
// the origin at the centre of the room's floor. Texture coordinates are
// (u, v) into the thing's picture with v up, the origin at the picture's
// bottom-left, as three samples one.
//
// The file carries no normals, and its triangles are not held to one winding:
// a cut from a scan's mesh is not a closed solid. What draws it works its
// normals out (room-buffers.ts) and draws both sides (room-materials.ts).
//
// Nothing here is lenient. The record says how many vertices and triangles a
// thing has (survey-record.ts), and a file that holds other counts, or whose
// length is not exactly what its own counts make, is refused whole.
// ---------------------------------------------------------------------------

export interface ThingMesh {
  /** Planner position per vertex (x, y, z), metres. */
  readonly positions: Float32Array;
  /** Texture coordinates per vertex (u, v), v up. */
  readonly uvs: Float32Array;
  /** Three per triangle. */
  readonly indices: Uint32Array;
}

export interface ThingMeshOptions {
  /** How many vertices the record says the thing has; a file of another count is refused. */
  readonly vertices: number;
  /** How many triangles the record says the thing has. */
  readonly triangles: number;
  /** Names the file in error messages. */
  readonly label?: string;
}

/** "VTH1". */
const MAGIC = [0x56, 0x54, 0x48, 0x31] as const;
const HEADER_BYTES = 16;
const POSITION_BYTES = 12;
const UV_BYTES = 8;

/**
 * The bytes a VTH1 file of these counts is, its padding included. The counts
 * are 32-bit, so the sum can pass what a bit operation holds: it is kept in
 * plain arithmetic.
 */
function fileBytes(vertices: number, triangles: number, indexWidth: 2 | 4): number {
  return Math.ceil((HEADER_BYTES + vertices * (POSITION_BYTES + UV_BYTES) + triangles * 3 * indexWidth) / 4) * 4;
}

/** The vertex that holds the first value of `values` that is not finite; -1 where every value is. */
function vertexNotFinite(values: Float32Array, perVertex: number): number {
  for (let i = 0; i < values.length; i++) {
    if (!Number.isFinite(values[i])) return Math.floor(i / perVertex);
  }
  return -1;
}

/** Reads a VTH1 file, rejecting anything malformed and any mesh but the one the record describes. */
export function parseThingMesh(buffer: ArrayBuffer, options: ThingMeshOptions): ThingMesh {
  const label = options.label ?? "Surveyed room thing";
  const fail = (reason: string): never => {
    throw new Error(`${label}: ${reason}`);
  };
  const view = new DataView(buffer);
  if (buffer.byteLength < MAGIC.length || MAGIC.some((byte, i) => view.getUint8(i) !== byte)) fail("not a thing mesh file");
  if (buffer.byteLength < HEADER_BYTES) fail("truncated header");
  const vertexCount = view.getUint32(4, true);
  const triangleCount = view.getUint32(8, true);
  const width = view.getUint32(12, true);
  const indexWidth = width === 2 ? 2 : width === 4 ? 4 : null;
  if (indexWidth === null) return fail(`index width ${String(width)}`);
  // Its own counts first: a file cut short, or with bytes past its end, is not one to compare with the record.
  const expected = fileBytes(vertexCount, triangleCount, indexWidth);
  if (buffer.byteLength !== expected) {
    fail(
      `is ${String(buffer.byteLength)} bytes, but a vertex count of ${String(vertexCount)} and a triangle count of ${String(triangleCount)} with ${String(indexWidth * 8)}-bit indices make ${String(expected)}`,
    );
  }
  if (vertexCount !== options.vertices || triangleCount !== options.triangles) {
    fail(
      `has a vertex count of ${String(vertexCount)} and a triangle count of ${String(triangleCount)}, but the record says ${String(options.vertices)} and ${String(options.triangles)}`,
    );
  }
  const uvStart = HEADER_BYTES + vertexCount * POSITION_BYTES;
  const indexStart = uvStart + vertexCount * UV_BYTES;
  const indexEnd = indexStart + triangleCount * 3 * indexWidth;
  // Copies, each array its own: they outlive the file's bytes as a geometry's attributes.
  const positions = new Float32Array(buffer.slice(HEADER_BYTES, uvStart));
  const uvs = new Float32Array(buffer.slice(uvStart, indexStart));
  const rawIndices = indexWidth === 2 ? new Uint16Array(buffer.slice(indexStart, indexEnd)) : new Uint32Array(buffer.slice(indexStart, indexEnd));
  // A position that is not finite (not a number, or infinite) loses the triangles it is a corner of and
  // leaves the mesh without bounds it can be placed by. A thing's mesh is never culled, so three would
  // still draw the rest of it: it is refused whole.
  const strayPosition = vertexNotFinite(positions, 3);
  if (strayPosition !== -1) fail(`vertex ${String(strayPosition)} has a position that is not finite`);
  const strayUv = vertexNotFinite(uvs, 2);
  if (strayUv !== -1) fail(`vertex ${String(strayUv)} has a texture coordinate that is not finite`);
  const indices = Uint32Array.from(rawIndices);
  for (const index of indices) if (index >= vertexCount) fail(`index ${String(index)} past ${String(vertexCount)} vertices`);
  return { positions, uvs, indices };
}
