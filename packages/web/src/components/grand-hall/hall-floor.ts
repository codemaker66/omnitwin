// ---------------------------------------------------------------------------
// The Grand Hall's floor: oak strips, drawn per pixel
//
// The survey's floor photograph is washed out by the windows' glare and
// blurred where stations overlapped, so the floor is drawn instead, to the
// floor's own measurements: oak strips 73 mm wide (the spacing of the board
// seams in the survey's floor image, 8.3 mm a pixel) running the length of
// the hall, in honey tones with each board its own, end joints staggered row
// by row, and a satin varnish that reflects the room. Its diffuse light is the
// hall's own baked light, like every other surface, so it changes with the
// mood; furniture grounds itself on it with contact shadows and occlusion.
//
// Everything is computed from the fragment's world position, so the boards
// are crisp at any distance and never repeat; the grain is one small texture
// generated on first use and offset per board.
//
// The varnish has worn as a used floor's has (FLOOR_WEAR): broad patches a
// little paler or deeper, polished in some and dull and greyer in others. And
// it carries what light does on it (hall-floor-light.ts): the windows' and the
// chandeliers' images, and the windows' light pooled more strongly than the
// bake alone gives it. The founder chose both on 29 November 2026 (T-776).
// ---------------------------------------------------------------------------

import { Color, DataTexture, LinearFilter, LinearMipmapLinearFilter, RedFormat, RepeatWrapping, UnsignedByteType } from "three";
import { MeshStandardNodeMaterial } from "three/webgpu";
import { dFdx, dFdy, dot, float, floor, fract, fwidth, hash, mix, positionWorld, smoothstep, texture, vec2, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";
import { floorSheen } from "./hall-floor-light.js";
import { HallFloorLights } from "./hall-floor-lights.js";
import { drain, type Steps } from "./hall-slices.js";

/** Width of one oak strip, metres (seam spacing measured on the survey's floor image). */
export const FLOOR_BOARD_WIDTH = 0.073;
/** The gap between strips and at their end joints, metres. */
export const FLOOR_SEAM = 0.0016;
/**
 * Where each part of the pattern gives way to its average, in boards per pixel
 * across the strips. The 1.6 mm seams would alias first, so they fade into the
 * darkening they average to while a board is still a few pixels wide; a board's
 * own tone and grain read as a mosaic until boards are about a pixel wide. The
 * floor stays boards into the distance instead of changing pattern part way
 * across, as one early fade of everything made it do.
 */
export const FLOOR_DETAIL_FADE = { seams: [0.2, 0.6], tone: [0.45, 1.5] } as const;
/** Shortest and longest board in a row, metres. */
export const FLOOR_BOARD_LENGTH: readonly [number, number] = [0.55, 1.45];
/** How much of the board the grain texture spans along and across, metres. */
const GRAIN_SPAN: readonly [number, number] = [1.6, 0.3];
/** How far each row's end joints are shifted along the hall, at most, metres. */
const ROW_STAGGER = 11.0;

/**
 * Added to every row and column index before it seeds three's hash(), which
 * reads its seed as an unsigned integer (`seed.toUint()`, WGSL `u32()`): a
 * negative float becomes 0 and a fraction is dropped. Rows count negative
 * across the window half of the hall (z < 0) and columns toward the fireplace,
 * so without the offset nearly every row of that half drew the same stagger
 * and the same board length, and their boards a handful of repeating tones.
 * Raised by this much, every index in the hall is positive, and every seed
 * stays under 2^24, where a float still holds whole numbers exactly.
 */
export const FLOOR_SEED_OFFSET = 4096;

/** Each value the pattern draws from the hash, as row and column multipliers and an offset. */
const FLOOR_SEEDS = {
  stagger: { row: 1, column: 0, add: 17.31 },
  length: { row: 3.17, column: 0, add: 5.9 },
  tone: { row: 127.1, column: 311.7, add: 0 },
  figure: { row: 269.5, column: 183.3, add: 7.0 },
} as const;

type FloorSeedName = keyof typeof FLOOR_SEEDS;

/** The seed one value is hashed from, for a row and column already raised by FLOOR_SEED_OFFSET. */
function seedValue(name: FloorSeedName, row: number, column: number): number {
  const seed = FLOOR_SEEDS[name];
  return row * seed.row + column * seed.column + seed.add;
}

/** The same seed in the shader (a row's own values take no column). */
function seedNode(name: FloorSeedName, row: Node<"float">, column?: Node<"float">): Node<"float"> {
  const seed = FLOOR_SEEDS[name];
  const fromRow = row.mul(seed.row);
  const fromBoth = column === undefined || seed.column === 0 ? fromRow : fromRow.add(column.mul(seed.column));
  return fromBoth.add(seed.add);
}

/**
 * three r186's hash() on the CPU, in [0, 1): the seed converted to u32 as WGSL
 * does (truncated; negative to 0), then the PCG steps in 32-bit arithmetic.
 */
export function floorHash(seed: number): number {
  const integer = seed > 0 ? Math.min(4294967295, Math.trunc(Math.fround(seed))) : 0;
  const state = (Math.imul(integer >>> 0, 747796405) + 2891336453) >>> 0;
  const word = Math.imul(((state >>> ((state >>> 28) + 4)) ^ state) >>> 0, 277803737) >>> 0;
  const result = ((word >>> 22) ^ word) >>> 0;
  return Math.fround(result) / 4294967296;
}

/** The seeds the floor hashes at a floor point, and the row and column they come from. */
export interface FloorSeedInputs {
  /** Row and column indices as raised by FLOOR_SEED_OFFSET. */
  readonly row: number;
  readonly column: number;
  readonly stagger: number;
  readonly length: number;
  readonly tone: number;
  readonly figure: number;
}

/**
 * The hash seeds of the board under (x, z), computed as the shader computes
 * them (oakFloorNodes), so tests can hold every seed in the hall above zero.
 */
export function floorSeedInputs(x: number, z: number): FloorSeedInputs {
  const row = Math.floor(z / FLOOR_BOARD_WIDTH) + FLOOR_SEED_OFFSET;
  const stagger = seedValue("stagger", row, 0);
  const length = seedValue("length", row, 0);
  const boardLength = FLOOR_BOARD_LENGTH[0] + (FLOOR_BOARD_LENGTH[1] - FLOOR_BOARD_LENGTH[0]) * floorHash(length);
  const column = Math.floor((x + floorHash(stagger) * ROW_STAGGER) / boardLength) + FLOOR_SEED_OFFSET;
  return { row, column, stagger, length, tone: seedValue("tone", row, column), figure: seedValue("figure", row, column) };
}

/** Honey oak in three tones (sRGB), from the panoramas' boards in daylight. */
const OAK = {
  pale: new Color("#d3b07e"),
  honey: new Color("#bb9363"),
  amber: new Color("#9a7248"),
  seam: new Color("#2e2216"),
} as const;

const GRAIN_SIZE: readonly [number, number] = [1024, 192];

/** Periodic value noise on an integer lattice, yielded every `yieldRows` rows so large maps never stall a frame. */
function* latticeNoiseSteps(width: number, height: number, cellsX: number, cellsY: number, seed: number, yieldRows = 24): Steps<Float32Array> {
  const lattice = new Float32Array(cellsX * cellsY);
  let state = seed >>> 0;
  for (let i = 0; i < lattice.length; i++) {
    // xorshift32
    state ^= state << 13; state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5; state >>>= 0;
    lattice[i] = state / 4294967296;
  }
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    if (y > 0 && y % yieldRows === 0) yield;
    const gy = (y / height) * cellsY;
    const y0 = Math.floor(gy);
    const ty = gy - y0;
    const sy = ty * ty * (3 - 2 * ty);
    const r0 = (y0 % cellsY) * cellsX;
    const r1 = ((y0 + 1) % cellsY) * cellsX;
    for (let x = 0; x < width; x++) {
      const gx = (x / width) * cellsX;
      const x0 = Math.floor(gx);
      const tx = gx - x0;
      const sx = tx * tx * (3 - 2 * tx);
      const c0 = x0 % cellsX;
      const c1 = (x0 + 1) % cellsX;
      const a = lattice[r0 + c0] ?? 0;
      const b = lattice[r0 + c1] ?? 0;
      const c = lattice[r1 + c0] ?? 0;
      const d = lattice[r1 + c1] ?? 0;
      out[y * width + x] = (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
    }
  }
  return out;
}

function* generateOakGrainSteps(width = GRAIN_SIZE[0], height = GRAIN_SIZE[1]): Steps<Uint8Array> {
  const streaks = yield* latticeNoiseSteps(width, height, 24, 96, 0x9e3779b9, 16);
  yield;
  const fine = yield* latticeNoiseSteps(width, height, 64, 160, 0x7f4a7c15, 16);
  yield;
  const figure = yield* latticeNoiseSteps(width, height, 6, 12, 0x94d049bb, 16);
  yield;
  const rays = yield* latticeNoiseSteps(width, height, 160, 40, 0x2545f491, 16);
  yield;
  const data = new Uint8Array(width * height);
  for (let i = 0; i < data.length; i++) {
    if (i > 0 && i % 16384 === 0) yield;
    const streak = streaks[i] ?? 0;
    const f = fine[i] ?? 0;
    const fig = figure[i] ?? 0;
    const ray = Math.max(0, (rays[i] ?? 0) - 0.82) * 4.5;
    // Grain lines are the sharpened streaks; the figure bends their strength.
    const lines = Math.pow(Math.abs(Math.sin((streak * 9 + fig * 3) * Math.PI)), 6);
    const value = 0.55 + 0.25 * (f - 0.5) + 0.22 * (fig - 0.5) - 0.32 * lines + 0.35 * ray;
    data[i] = Math.max(0, Math.min(255, Math.round(value * 255)));
  }
  return data;
}

/**
 * Oak grain as a tiling grey texture: long streaks along the board (low
 * frequency along, high across), a slow figure, and the short pale rays
 * that quarter-sawn oak shows.
 */
export function generateOakGrain(width = GRAIN_SIZE[0], height = GRAIN_SIZE[1]): Uint8Array {
  return drain(generateOakGrainSteps(width, height));
}

let grainTexture: DataTexture | null = null;

function wrapGrainTexture(data: Uint8Array, width: number, height: number): DataTexture {
  const created = new DataTexture(data, width, height, RedFormat, UnsignedByteType);
  created.wrapS = RepeatWrapping;
  created.wrapT = RepeatWrapping;
  created.magFilter = LinearFilter;
  created.minFilter = LinearMipmapLinearFilter;
  created.generateMipmaps = true;
  created.anisotropy = 8;
  created.needsUpdate = true;
  created.name = "grand-hall-oak-grain";
  return created;
}

/** The shared grain texture, generated on first use (never disposed: one per page). */
export function oakGrainTexture(): DataTexture {
  if (grainTexture !== null) return grainTexture;
  const [width, height] = GRAIN_SIZE;
  grainTexture = wrapGrainTexture(generateOakGrain(width, height), width, height);
  return grainTexture;
}

/** Sliced generator that builds and caches oakGrainTexture() without stalling a frame. */
export function* oakGrainTextureSteps(): Steps<DataTexture> {
  if (grainTexture !== null) return grainTexture;
  const [width, height] = GRAIN_SIZE;
  const data = yield* generateOakGrainSteps(width, height);
  grainTexture = wrapGrainTexture(data, width, height);
  return grainTexture;
}

export function isOakGrainReady(): boolean {
  return grainTexture !== null;
}

/** How much of the boards' wear shows (0 none): the founder's choice of 29 November 2026, from frames at 0.3, 0.5 and 1. */
export const FLOOR_WEAR = 0.3;
/** One tile of the wear map covers this much floor along and across the boards, metres: more than the hall, so it never repeats there. */
export const WEAR_SPAN: readonly [number, number] = [27, 13.5];
const WEAR_SIZE = 256;
/** The varnish's roughness where it is still polished, and where it has worn dull. */
const WEAR_ROUGHNESS: readonly [number, number] = [0.2, 0.5];
/** How far broad patches of the floor differ in tone, end to end (a fourteenth lighter to a fourteenth darker). */
const WEAR_TONE = 0.14;
/** How far a worn patch loses its colour toward grey. */
const WEAR_GREY = 0.3;

/**
 * Where the varnish has worn: a tiling grey map, 0 polished to 1 worn dull,
 * in patches from half a metre to five metres long, twice as long along the
 * boards as across them (WEAR_SPAN stretches it), as feet and furniture have
 * worn the real floor: the survey's floor photograph shows such patches,
 * greyer and duller than the boards round them.
 */
function* generateFloorWearSteps(size = WEAR_SIZE): Steps<Uint8Array> {
  const broad = yield* latticeNoiseSteps(size, size, 5, 5, 0x51ed270b, 24);
  yield;
  const middle = yield* latticeNoiseSteps(size, size, 13, 13, 0x2f6b9a13, 24);
  yield;
  const fine = yield* latticeNoiseSteps(size, size, 31, 31, 0x7c3a5d91, 24);
  yield;
  const data = new Uint8Array(size * size);
  for (let i = 0; i < data.length; i++) {
    if (i > 0 && i % 16384 === 0) yield;
    const value = 0.46 * (broad[i] ?? 0) + 0.34 * (middle[i] ?? 0) + 0.2 * (fine[i] ?? 0);
    data[i] = Math.max(0, Math.min(255, Math.round(value * 255)));
  }
  return data;
}

export function generateFloorWear(size = WEAR_SIZE): Uint8Array {
  return drain(generateFloorWearSteps(size));
}

let wearTexture: DataTexture | null = null;

function wrapWearTexture(data: Uint8Array, size: number): DataTexture {
  const created = new DataTexture(data, size, size, RedFormat, UnsignedByteType);
  created.wrapS = RepeatWrapping;
  created.wrapT = RepeatWrapping;
  created.magFilter = LinearFilter;
  created.minFilter = LinearMipmapLinearFilter;
  created.generateMipmaps = true;
  created.needsUpdate = true;
  created.name = "grand-hall-floor-wear";
  return created;
}

/** The shared wear map, generated on first use (never disposed: one per page). */
export function floorWearTexture(): DataTexture {
  if (wearTexture !== null) return wearTexture;
  wearTexture = wrapWearTexture(generateFloorWear(WEAR_SIZE), WEAR_SIZE);
  return wearTexture;
}

/** Sliced generator that builds and caches floorWearTexture() without stalling a frame. */
export function* floorWearTextureSteps(): Steps<DataTexture> {
  if (wearTexture !== null) return wearTexture;
  const data = yield* generateFloorWearSteps(WEAR_SIZE);
  wearTexture = wrapWearTexture(data, WEAR_SIZE);
  return wearTexture;
}

export function isFloorWearReady(): boolean {
  return wearTexture !== null;
}

/** Coverage of a seam line of half-width `half` at coordinate `d` (distance to it), antialiased. */
function seamCoverage(distance: Node<"float">, half: number): Node<"float"> {
  const width = fwidth(distance).max(1e-5);
  return float(1).sub(smoothstep(float(half).sub(width), float(half).add(width), distance));
}

export interface OakFloorNodes {
  /** Albedo in linear light. */
  readonly albedo: Node<"vec3">;
  readonly roughness: Node<"float">;
  /** Two numbers in [0, 1) that are the fragment's board's own. */
  readonly board: Node<"float">;
  readonly boardB: Node<"float">;
  /** The fragment's place across its board, 0 to 1. */
  readonly across: Node<"float">;
  /** 1 where single boards can be told apart, 0 where they are smaller than a pixel. */
  readonly detail: Node<"float">;
}

/**
 * Albedo and roughness of the oak floor at the fragment's world position, its
 * varnish worn by FLOOR_WEAR: broad patches differ a little in tone, and the
 * varnish is polished in some and worn dull and greyer in others
 * (generateFloorWear).
 */
export function oakFloorNodes(): OakFloorNodes {
  const p = positionWorld.xz;
  // Rows across the hall (z); boards along it (x).
  const across = p.y.div(FLOOR_BOARD_WIDTH);
  // Row and column indices raised clear of zero before they seed the hash
  // (FLOOR_SEED_OFFSET), so both halves of the hall draw their own boards.
  const row = floor(across).add(FLOOR_SEED_OFFSET);
  const v = fract(across);
  const rowSeed = hash(seedNode("stagger", row));
  const length = mix(float(FLOOR_BOARD_LENGTH[0]), float(FLOOR_BOARD_LENGTH[1]), hash(seedNode("length", row)));
  const along = p.x.add(rowSeed.mul(ROW_STAGGER)).div(length);
  const column = floor(along).add(FLOOR_SEED_OFFSET);
  const u = fract(along);
  const board = hash(seedNode("tone", row, column));
  const boardB = hash(seedNode("figure", row, column));

  // Grain: the shared texture, offset and flipped per board.
  const grainUv = vec2(
    p.x.div(GRAIN_SPAN[0]).add(board.mul(37.0)),
    v.mul(FLOOR_BOARD_WIDTH / GRAIN_SPAN[1]).add(boardB.mul(5.0)),
  );
  // The offset jumps at every seam, and a mip level taken from it would jump to
  // the coarsest along each one: take it from the continuous floor instead.
  const continuousUv = vec2(p.x.div(GRAIN_SPAN[0]), p.y.div(GRAIN_SPAN[1]));
  const grain = texture(oakGrainTexture(), grainUv).grad(dFdx(continuousUv), dFdy(continuousUv)).r;

  // Where boards grow too small to resolve, each part of the pattern fades
  // toward its average (FLOOR_DETAIL_FADE): the seams first, the tones later.
  const boardsPerPixel = fwidth(across);
  const seamDetail = float(1).sub(smoothstep(FLOOR_DETAIL_FADE.seams[0], FLOOR_DETAIL_FADE.seams[1], boardsPerPixel));
  const detail = float(1).sub(smoothstep(FLOOR_DETAIL_FADE.tone[0], FLOOR_DETAIL_FADE.tone[1], boardsPerPixel));

  // Tone: honey throughout, a few boards a shade paler or deeper.
  const tone = board.sub(0.5).mul(detail).add(0.5);
  const honey = vec3(OAK.honey.r, OAK.honey.g, OAK.honey.b);
  const toward = mix(vec3(OAK.amber.r, OAK.amber.g, OAK.amber.b), vec3(OAK.pale.r, OAK.pale.g, OAK.pale.b), smoothstep(0.0, 1.0, tone));
  const base = mix(honey, toward, smoothstep(0.5, 1.0, tone.sub(0.5).abs().mul(2)).mul(0.36));
  // Grain darkens and lightens within a board; light falls off a little at its ends.
  const figure = grain.sub(0.5).mul(detail.mul(0.38)).add(1.0);
  const endShade = smoothstep(0.0, 0.06, u).mul(smoothstep(1.0, 0.94, u)).mul(detail.mul(0.06)).add(float(1).sub(detail.mul(0.06)));
  const boardColour = base.mul(figure).mul(endShade).mul(boardB.sub(0.5).mul(detail.mul(0.06)).add(1.0));

  // Seams along each strip and at each end joint.
  const sideDistance = v.min(float(1).sub(v)).mul(FLOOR_BOARD_WIDTH);
  const endDistance = u.min(float(1).sub(u)).mul(length);
  const seam = seamCoverage(sideDistance, FLOOR_SEAM * 0.5).max(seamCoverage(endDistance, FLOOR_SEAM * 0.5)).mul(seamDetail);
  // Unresolved seams still darken the floor by the share of it they cover.
  const seamShare = float(1).sub(seamDetail).mul(FLOOR_SEAM / FLOOR_BOARD_WIDTH);
  const albedo = mix(boardColour, vec3(OAK.seam.r, OAK.seam.g, OAK.seam.b), seam.mul(0.85).add(seamShare));

  // Satin varnish: a little rougher across worn boards and in the seams.
  const satin = float(0.3).add(boardB.sub(0.5).mul(detail.mul(0.08))).add(grain.sub(0.5).mul(0.05)).add(seam.mul(0.4));

  // Wear, read twice from the one map (the second reading far enough off to be its own pattern): where the
  // varnish is polished or dull, and how the floor's tone drifts from one part of the room to another.
  const wearUv = vec2(p.x.div(WEAR_SPAN[0]), p.y.div(WEAR_SPAN[1]));
  const worn = smoothstep(0.38, 0.7, texture(floorWearTexture(), wearUv).r);
  const drift = texture(floorWearTexture(), wearUv.add(vec2(0.37, 0.61))).r;
  const wornRoughness = mix(float(WEAR_ROUGHNESS[0]), float(WEAR_ROUGHNESS[1]), worn)
    .add(boardB.sub(0.5).mul(detail.mul(0.06))).add(grain.sub(0.5).mul(0.05)).add(seam.mul(0.4));
  const toned = albedo.mul(drift.sub(0.5).mul(WEAR_TONE).add(1));
  const grey = vec3(dot(toned, vec3(0.2126, 0.7152, 0.0722)).mul(1.05));
  const wornAlbedo = mix(toned, grey, worn.mul(WEAR_GREY));
  return { albedo: mix(albedo, wornAlbedo, FLOOR_WEAR), roughness: mix(satin, wornRoughness, FLOOR_WEAR), board, boardB, across: v, detail };
}

/** What the floor needs to show its light (hall-floor-light.ts): the mood's light as nodes, and the bake's window pools. */
export interface OakFloorLight {
  /** The daylight and the chandeliers' light, each a colour at its strength under the mood. */
  readonly daylight: Node<"vec3">;
  readonly chandelier: Node<"vec3">;
  /** The daylight's strength alone (the mood's daylightIntensity). */
  readonly daylightStrength: Node<"float">;
  /** The windows' diffuse light on the floor as the bake has it; FLOOR_POOLS raises it. */
  readonly pool: Node<"vec3">;
  /** The window wall's live cut, at which the mirrored windows are clipped (hall-floor-light.ts); null, never cut. */
  readonly windowCut: Node<"float"> | null;
}

/**
 * What a floor material built with its light adds to the bake: the varnish's images and the windows' raised pools,
 * and the floor's own nodes as oakFloorNodes made them for this material. The tests run the material's own graph
 * with the board's numbers handed in by these nodes, not by what the sheen was given, so that a slip in wiring the
 * one to the other (two of them swapped) shows.
 */
export interface OakFloorLightNodes {
  readonly sheen: Node<"vec3">;
  readonly pools: Node<"vec3">;
  readonly floor: OakFloorNodes;
}

const floorLights = new WeakMap<object, OakFloorLightNodes>();

/** The light `material` was built with (createOakFloorMaterial), or null: built without it, or not the floor. */
export function floorLightOf(material: object): OakFloorLightNodes | null {
  return floorLights.get(material) ?? null;
}

/** The windows' diffuse light on the floor against the bake's: 1 is the bake's own (T-776). */
export const FLOOR_POOLS = 1.8;

/**
 * The floor's material: oak lit by `irradiance` (the hall's baked light for the
 * current mood), glossy enough to reflect the room's environment and the
 * chandeliers' highlights. Of the scene's lights it takes all but the rig's
 * daylight lamp (hall-floor-lights.ts). With `light`, the floor also carries
 * the windows' and the chandeliers' images in its varnish and the windows'
 * light pooled more strongly (hall-floor-light.ts); without it (a software
 * rasteriser, which also goes without the reflection map), the floor as it
 * was drawn before T-776, but for its wear.
 */
export function createOakFloorMaterial(
  irradiance: Node<"vec3">, chandeliersAway: Node<"float"> | null = null, light: OakFloorLight | null = null,
): MeshStandardNodeMaterial {
  const nodes = oakFloorNodes();
  const { albedo, roughness } = nodes;
  const material = new MeshStandardNodeMaterial({ metalness: 0, fog: false });
  // Diffuse light is baked: the floor's real-time lights add only reflections.
  material.colorNode = vec3(0);
  // And not the daylight lamp's: its mirror image in the varnish is a patch of glare where the windows' own
  // reflection already is. The chandeliers stay, and so does the sun under the real sky, with its shadows.
  material.lightsNode = new HallFloorLights();
  // Where the chandeliers are not drawn (`chandeliersAway` 1: in Plan, and in
  // the overview from high up), their sharp reflections straight below them
  // read as five spotlights on the floor with nothing to cast them: there the
  // varnish's reflections soften into the floor's sheen.
  const varnish = chandeliersAway === null ? roughness : mix(roughness, float(PLAN_FLOOR_ROUGHNESS), chandeliersAway);
  material.roughnessNode = varnish;
  if (light === null) {
    material.emissiveNode = albedo.mul(irradiance);
    return material;
  }
  // With its light: the windows' diffuse light pools more strongly than the bake alone gives it, and the varnish
  // carries the windows' and the chandeliers' images (hall-floor-light.ts).
  const sheen = floorSheen({
    roughness: varnish, board: nodes.board, boardB: nodes.boardB, across: nodes.across, detail: nodes.detail,
    daylight: light.daylight, chandelier: light.chandelier, daylightStrength: light.daylightStrength, chandeliersAway,
    windowCut: light.windowCut,
  });
  const pools = light.pool.mul(FLOOR_POOLS - 1);
  material.emissiveNode = albedo.mul(irradiance.add(pools)).add(sheen);
  floorLights.set(material, { sheen, pools, floor: nodes });
  return material;
}

/** The floor's roughness where the chandeliers whose reflections it carries are not drawn. */
export const PLAN_FLOOR_ROUGHNESS = 0.62;
