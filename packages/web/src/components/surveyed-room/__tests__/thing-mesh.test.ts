import { describe, expect, it } from "vitest";
import { parseThingMesh, type ThingMeshOptions } from "../thing-mesh.js";
import { encodeThingFile, SALOON_COUNTER, SALOON_PIANO, type ThingFileSource } from "./fixtures/thing-file.js";

/** One triangle: 3 vertices, a file of 82 bytes padded to 84 with 16-bit indices. */
const TRIANGLE: ThingFileSource = { positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], uvs: [0, 0, 1, 0, 0, 1], indices: [0, 1, 2] };

/** What a record would say of a mesh: its own counts. */
function countsOf(source: ThingFileSource): { readonly vertices: number; readonly triangles: number } {
  return { vertices: source.positions.length / 3, triangles: source.indices.length / 3 };
}

/** A file with one 32-bit field of its header written over. */
function withHeaderField(file: ArrayBuffer, offset: number, value: number): ArrayBuffer {
  const changed = file.slice(0);
  new DataView(changed).setUint32(offset, value, true);
  return changed;
}

/** A file with bytes written over from `offset`. */
function withBytes(file: ArrayBuffer, offset: number, bytes: readonly number[]): ArrayBuffer {
  const changed = file.slice(0);
  new Uint8Array(changed).set(bytes, offset);
  return changed;
}

/** A file of `length` bytes that begins as `file` does. */
function resized(file: ArrayBuffer, length: number): ArrayBuffer {
  const changed = new Uint8Array(length);
  changed.set(new Uint8Array(file).subarray(0, length));
  return changed.buffer;
}

/** A text's characters as bytes: what a server sends when it answers with a page. */
function textBytes(text: string): ArrayBuffer {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes.buffer;
}

describe("VTH1 thing mesh", () => {
  it("reads a thing's positions, texture coordinates and indices back as they were written", () => {
    const source = SALOON_PIANO.mesh;
    const file = encodeThingFile(source);
    // The header, 8 vertices of 20 bytes and 36 indices of 2.
    expect(file.byteLength).toBe(16 + 160 + 72);
    const mesh = parseThingMesh(file, countsOf(source));
    // Element for element, as 32-bit floats hold them.
    expect(Array.from(mesh.positions)).toEqual(Array.from(Float32Array.from(source.positions)));
    expect(Array.from(mesh.uvs)).toEqual(Array.from(Float32Array.from(source.uvs)));
    expect(Array.from(mesh.indices)).toEqual(source.indices);
    // Vertex 7 is the box's high corner, in the room's frame: x, y up, z.
    expect([mesh.positions[21], mesh.positions[22], mesh.positions[23]]).toEqual([Math.fround(3.4), 1, Math.fround(-1.1)]);
  });

  it("reads 16- and 32-bit indices alike, and past the padding an odd count of 16-bit triangles leaves", () => {
    const source = SALOON_COUNTER.mesh;
    const narrow = encodeThingFile(source, 2);
    const wide = encodeThingFile(source, 4);
    // 6 vertices and 5 triangles: 30 bytes of 16-bit indices end two short of a multiple of four.
    expect(narrow.byteLength).toBe(16 + 120 + 30 + 2);
    expect(wide.byteLength).toBe(16 + 120 + 60);
    const fromNarrow = parseThingMesh(narrow, countsOf(source));
    const fromWide = parseThingMesh(wide, countsOf(source));
    expect(Array.from(fromNarrow.indices)).toEqual(source.indices);
    expect(Array.from(fromWide.indices)).toEqual(source.indices);
    expect(fromNarrow.indices).toBeInstanceOf(Uint32Array);
    expect(Array.from(fromWide.positions)).toEqual(Array.from(fromNarrow.positions));
    expect(Array.from(fromWide.uvs)).toEqual(Array.from(fromNarrow.uvs));
  });

  it("reads an index only 32 bits can hold", () => {
    // Its one triangle names the last of 70,000 vertices, past what 16 bits reach.
    const vertices = 70_000;
    const source: ThingFileSource = {
      positions: Array.from({ length: vertices * 3 }, (_, i) => (i % 3 === 0 ? i / 3 : 0)),
      uvs: Array.from({ length: vertices * 2 }, () => 0.5),
      indices: [0, 1, vertices - 1],
    };
    const mesh = parseThingMesh(encodeThingFile(source, 4), countsOf(source));
    expect(Array.from(mesh.indices)).toEqual([0, 1, 69_999]);
    expect(mesh.positions[69_999 * 3]).toBe(69_999);
  });

  it("hands back arrays of its own, which the file's bytes no longer reach", () => {
    const file = encodeThingFile(TRIANGLE);
    const mesh = parseThingMesh(file, countsOf(TRIANGLE));
    new Uint8Array(file).fill(0);
    expect(Array.from(mesh.positions)).toEqual(TRIANGLE.positions);
    expect(Array.from(mesh.uvs)).toEqual(TRIANGLE.uvs);
    expect(Array.from(mesh.indices)).toEqual(TRIANGLE.indices);
    expect(mesh.positions.buffer).not.toBe(mesh.uvs.buffer);
  });

  it("names the file as a thing's when given no label", () => {
    expect(() => parseThingMesh(new ArrayBuffer(2), countsOf(TRIANGLE))).toThrow(/^Surveyed room thing: not a thing mesh file$/);
  });

  const whole = (): ArrayBuffer => encodeThingFile(TRIANGLE);
  const record = countsOf(TRIANGLE);

  it.each<[string, () => ArrayBuffer, ThingMeshOptions, RegExp]>([
    ["a file of another magic", () => withBytes(whole(), 0, [0x56, 0x54, 0x48, 0x32]), record, /not a thing mesh file$/],
    ["a relief file in a thing's place", () => withBytes(whole(), 0, [0x47, 0x48, 0x52, 0x31]), record, /not a thing mesh file$/],
    ["a file shorter than its magic", () => resized(whole(), 2), record, /not a thing mesh file$/],
    ["a page served in the file's place", () => textBytes("<!doctype html><title>Venviewer</title>"), record, /not a thing mesh file$/],
    ["a header cut short", () => resized(whole(), 12), record, /truncated header$/],
    ["an index width of 3 bytes", () => withHeaderField(whole(), 12, 3), record, /index width 3$/],
    ["an index width of 8 bytes", () => withHeaderField(whole(), 12, 8), record, /index width 8$/],
    [
      "a file cut short", () => resized(whole(), 80), record,
      /is 80 bytes, but a vertex count of 3 and a triangle count of 1 with 16-bit indices make 84$/,
    ],
    ["a file without its padding", () => resized(whole(), 82), record, /is 82 bytes, but .* make 84$/],
    ["a file with bytes past its end", () => resized(whole(), 88), record, /is 88 bytes, but .* make 84$/],
    [
      "a vertex count its length does not bear out", () => withHeaderField(whole(), 4, 4), { vertices: 4, triangles: 1 },
      /is 84 bytes, but a vertex count of 4 and a triangle count of 1 with 16-bit indices make 104$/,
    ],
    [
      "a triangle count its length does not bear out", () => withHeaderField(whole(), 8, 3), { vertices: 3, triangles: 3 },
      /is 84 bytes, but a vertex count of 3 and a triangle count of 3 with 16-bit indices make 96$/,
    ],
    [
      "counts whose bytes only plain arithmetic holds", () => withHeaderField(withHeaderField(whole(), 4, 0xffffffff), 8, 0xffffffff), record,
      /is 84 bytes, but a vertex count of 4294967295 and a triangle count of 4294967295 with 16-bit indices make 111669149688$/,
    ],
    ["an index past the vertices", () => encodeThingFile({ ...TRIANGLE, indices: [0, 1, 3] }), record, /index 3 past 3 vertices$/],
    [
      "a position that is not a number", () => encodeThingFile({ ...TRIANGLE, positions: [0, 0, 0, 1, Number.NaN, 0, 0, 1, 0] }), record,
      /vertex 1 has a position that is not finite$/,
    ],
    [
      "a position at infinity", () => encodeThingFile({ ...TRIANGLE, positions: [0, 0, 0, 1, 0, 0, 0, 1, Number.NEGATIVE_INFINITY] }), record,
      /vertex 2 has a position that is not finite$/,
    ],
    [
      "a texture coordinate that is not a number", () => encodeThingFile({ ...TRIANGLE, uvs: [0, 0, 1, 0, 0, Number.NaN] }), record,
      /vertex 2 has a texture coordinate that is not finite$/,
    ],
    [
      "another vertex count than the record's", whole, { vertices: 4, triangles: 1 },
      /has a vertex count of 3 and a triangle count of 1, but the record says 4 and 1$/,
    ],
    [
      "another triangle count than the record's", whole, { vertices: 3, triangles: 2 },
      /has a vertex count of 3 and a triangle count of 1, but the record says 3 and 2$/,
    ],
  ])("refuses %s", (_name, build, expected, message) => {
    const options = { ...expected, label: "thing-piano.bin" };
    expect(() => parseThingMesh(build(), options)).toThrow(message);
    expect(() => parseThingMesh(build(), options)).toThrow(/^thing-piano\.bin: /);
  });

  it("tells one fault, the first: a file's own length before anything the record says of it", () => {
    // Cut short, and of other counts than the record's.
    expect(() => parseThingMesh(resized(encodeThingFile(TRIANGLE), 80), { vertices: 9, triangles: 9, label: "thing-piano.bin" }))
      .toThrow(/^thing-piano\.bin: is 80 bytes, but /);
  });
});
