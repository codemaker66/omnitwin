// A VTH1 thing mesh written as the tools write one (thing-mesh.ts has the
// layout), and two small things for the Saloon with the record block that
// describes them, for tests that need a file's bytes or a record with things
// in it. Neither is the Saloon's real piano or counter: they are a box and an
// open corner of three faces, placed where a piano and a counter might stand.

import { createHash } from "node:crypto";
import { parseThingMesh } from "../../thing-mesh.js";
import type { SurveyedRoomThing } from "../../use-surveyed-room.js";

export interface ThingFileSource {
  /** (x, y, z) per vertex, metres, in the room's frame. */
  readonly positions: readonly number[];
  /** (u, v) per vertex, v up. */
  readonly uvs: readonly number[];
  /** Three per triangle. */
  readonly indices: readonly number[];
}

/**
 * Packs one thing into a VTH1 file, little-endian, with 16-bit indices unless
 * told 32. Written through a DataView field by field, so it shares nothing
 * with the reader it is read back by.
 */
export function encodeThingFile(source: ThingFileSource, indexWidth: 2 | 4 = 2): ArrayBuffer {
  const vertices = source.positions.length / 3;
  const unpadded = 16 + vertices * 20 + source.indices.length * indexWidth;
  const file = new ArrayBuffer(Math.ceil(unpadded / 4) * 4);
  const view = new DataView(file);
  [0x56, 0x54, 0x48, 0x31].forEach((byte, i) => { view.setUint8(i, byte); });
  view.setUint32(4, vertices, true);
  view.setUint32(8, source.indices.length / 3, true);
  view.setUint32(12, indexWidth, true);
  let offset = 16;
  for (const value of [...source.positions, ...source.uvs]) {
    view.setFloat32(offset, value, true);
    offset += 4;
  }
  for (const index of source.indices) {
    if (indexWidth === 4) view.setUint32(offset, index, true);
    else view.setUint16(offset, index, true);
    offset += indexWidth;
  }
  return file;
}

type Corner = readonly [number, number, number];

/**
 * A closed box between two corners: eight vertices (vertex i takes the high
 * x, y and z where its bits 0, 1 and 2 are set) and twelve triangles, each
 * counter-clockwise seen from outside.
 */
export function boxThing(min: Corner, max: Corner): ThingFileSource {
  const positions: number[] = [];
  const uvs: number[] = [];
  for (let i = 0; i < 8; i++) {
    positions.push((i & 1) === 0 ? min[0] : max[0], (i & 2) === 0 ? min[1] : max[1], (i & 4) === 0 ? min[2] : max[2]);
    uvs.push((i % 4) / 4 + 0.125, i < 4 ? 0.25 : 0.75);
  }
  return {
    positions,
    uvs,
    indices: [
      0, 2, 3, 0, 3, 1, // the face at the low z
      4, 5, 7, 4, 7, 6, // the high z
      0, 4, 6, 0, 6, 2, // the low x
      1, 3, 7, 1, 7, 5, // the high x
      0, 1, 5, 0, 5, 4, // underneath
      2, 6, 7, 2, 7, 3, // on top
    ],
  };
}

/** A thing as a test names it: what the record calls it, and its mesh. */
export interface FixtureThing {
  readonly id: string;
  readonly name: string;
  readonly mesh: ThingFileSource;
}

/** A box where a piano might stand: 8 vertices, 12 triangles, a file of 248 bytes with 16-bit indices. */
export const SALOON_PIANO: FixtureThing = { id: "piano", name: "Grand piano", mesh: boxThing([1.2, 0, -2.6], [3.4, 1, -1.1]) };

/**
 * A counter's top, its front and one triangle of an end: not a closed solid,
 * as a cut from a scan is not. 6 vertices and 5 triangles, an odd count, so a
 * file with 16-bit indices ends in two bytes of padding (166 bytes, 168 as
 * written).
 */
export const SALOON_COUNTER: FixtureThing = {
  id: "counter",
  name: "Counter",
  mesh: {
    positions: [
      -4.6, 0.95, 2.6, -2.4, 0.95, 2.6, -2.4, 0.95, 3.2, -4.6, 0.95, 3.2, // the top's four corners
      -4.6, 0, 3.2, -2.4, 0, 3.2, // the front's feet
    ],
    uvs: [0, 1, 0.5, 1, 0.5, 0.5, 0, 0.5, 0, 0, 0.5, 0],
    indices: [
      0, 3, 2, 0, 2, 1, // the top, facing up
      3, 4, 5, 3, 5, 2, // the front, facing the room's high z
      1, 2, 5, // an end
    ],
  },
};

export const SALOON_THINGS: readonly FixtureThing[] = [SALOON_PIANO, SALOON_COUNTER];

/** A thing's block of a raw record, which a test may change before parsing. */
export interface RawThing {
  id: string;
  name: string;
  mesh: string;
  picture: string;
  vertices: number;
  triangles: number;
  bounds: { min: number[]; max: number[] };
  source: string;
  repair: unknown;
}

/** The part of a raw record that things are written into. */
export interface RawThingsRecord {
  things?: RawThing[];
  files: Record<string, { bytes: number; sha256: string }>;
}

/** The lowest and highest value of one axis of a thing's positions. */
function axisSpan(positions: readonly number[], axis: number): [number, number] {
  let low = Infinity;
  let high = -Infinity;
  for (let i = axis; i < positions.length; i += 3) {
    low = Math.min(low, positions[i] ?? 0);
    high = Math.max(high, positions[i] ?? 0);
  }
  return [low, high];
}

/** The record's block for a thing, with its files named as the tools name them and nothing mended. */
export function thingRecord(thing: FixtureThing): RawThing {
  const spans = [0, 1, 2].map((axis) => axisSpan(thing.mesh.positions, axis));
  return {
    id: thing.id,
    name: thing.name,
    mesh: `thing-${thing.id}.bin`,
    picture: `thing-${thing.id}.webp`,
    vertices: thing.mesh.positions.length / 3,
    triangles: thing.mesh.indices.length / 3,
    bounds: { min: spans.map(([low]) => low), max: spans.map(([, high]) => high) },
    source: "scan-mesh",
    repair: null,
  };
}

/**
 * Writes the things into a raw record: its `things` block, each mesh listed
 * at its file's real size and SHA-256, as the survey tools list it, and each
 * picture as a placeholder, as the fixture's other images are. Returns the
 * mesh files' bytes by name, for a test's server to answer with.
 */
export function addThings(record: RawThingsRecord, things: readonly FixtureThing[] = SALOON_THINGS): Map<string, ArrayBuffer> {
  const zero = "0".repeat(64);
  const meshes = new Map<string, ArrayBuffer>();
  record.things = things.map((thing) => {
    const block = thingRecord(thing);
    const file = encodeThingFile(thing.mesh);
    meshes.set(block.mesh, file);
    record.files[block.mesh] = { bytes: file.byteLength, sha256: createHash("sha256").update(new Uint8Array(file)).digest("hex") };
    record.files[block.picture] = { bytes: 0, sha256: zero };
    return block;
  });
  return meshes;
}

/** A record's JSON text read with the things written into it. */
export function recordWithThings(text: string, things: readonly FixtureThing[] = SALOON_THINGS): RawThingsRecord {
  const record = JSON.parse(text) as RawThingsRecord;
  addThings(record, things);
  return record;
}

/** A thing as the load hands it over: its file read back by the web's own parser. */
export function loadedThing(thing: FixtureThing): SurveyedRoomThing {
  const block = thingRecord(thing);
  const mesh = parseThingMesh(encodeThingFile(thing.mesh), { vertices: block.vertices, triangles: block.triangles, label: block.mesh });
  return { id: block.id, name: block.name, picture: block.picture, positions: mesh.positions, uvs: mesh.uvs, indices: mesh.indices };
}
