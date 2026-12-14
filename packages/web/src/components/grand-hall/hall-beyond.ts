// ---------------------------------------------------------------------------
// Beyond the doors: what the cutaway shows past each open doorway
//
// When a wall is cut its doors swing open (hall-doors.ts), and each doorway
// shows a short stretch of the real space beyond it (hall-neighbours.ts),
// dissolving with distance into what lies under it: the city model's
// cut-away building under the real sky, the dark without it. Each section
// preset (hall-section.ts SECTION_PRESETS) has its own beyond:
//
//   - Ashlar, the building's own materials: the floors as photographed (the
//     Saloon's herringbone oak; the landing at the head of Stair 5 with its
//     inlaid TRADES HALL and crest; tools/grand-hall-survey/project-beyond.py),
//     the corridor and the fire stair's landing in plain colours (the plan is
//     the only evidence there), the stairwell falling away into the dark past
//     the landing's balustrade, and the start of the Saloon's mahogany dado;
//   - Atelier, an architect's card model like the city: the whole first floor's
//     walls from the 2010 plan, cut at 1.2 m in the city's card, with warm
//     light falling out of each door;
//   - Nocturne, a dark jewel box: only warm pools of light past each door.
//
// The light falling out through an open door is the room's chandelier light at
// the mood's strength, falling off with distance from the doorway and
// strongest straight out of it. It is baked into the colour (unlit materials,
// computed per fragment from the mood's uniforms), so a phone pays arithmetic,
// not more lights. Nothing moves on the CPU: each door's beyond follows its
// door's angle (DoorSwingUniforms) in the shader, appearing as the door opens
// and going as it shuts.
//
// The floors lie at BEYOND_FLOOR_Y, a centimetre above the city's caps at the
// floor's level, and are blended (no depth written, drawn after the opaque
// room), so they never fight the caps for a pixel; the balustrade and the
// dado are blended too (their presence follows the door) but write depth.
// ---------------------------------------------------------------------------

import {
  AdditiveBlending,
  ClampToEdgeWrapping,
  Color,
  DataTexture,
  ImageBitmapLoader,
  LinearFilter,
  LinearMipmapLinearFilter,
  RGBAFormat,
  SRGBColorSpace,
  ShapeUtils,
  Texture,
  UnsignedByteType,
  Vector2,
  type BufferGeometry,
} from "three";
import { MeshBasicNodeMaterial, type Node } from "three/webgpu";
import {
  attribute, cameraPosition, clamp, dot, exp, float, fract, length, luminance, max, mix, normalize, positionLocal, positionWorld, pow,
  smoothstep, texture as textureNode, uniform, uv, vec2, vec3,
} from "three/tsl";
import { MeshBuilder, type V2, type V3 } from "./mesh-builder.js";
import { HALL_MOODS, type HallMoodUniforms } from "./hall-mood.js";
import { hallSkyUniforms as sky } from "./hall-sky-runtime.js";
import { HALL_PAVEMENT_Y } from "./hall-site.js";
import { CARD } from "./hall-context.js";
import type { HallSun } from "./hall-sun.js";
import type { DoorSwingUniforms } from "./hall-doors.js";
import type { HallSectionUniforms } from "./hall-materials.js";
import type { HallTextures } from "./hall-textures.js";
import { HALL_DOORS, HALL_HALF_LENGTH } from "./hall-spec.js";
import { hallSurveyUrl } from "./hall-photos.js";
import {
  BEYOND_CELLS, BEYOND_WALL_SIDES, NODE_CUTS, beyondCellOf, beyondKeptBy, beyondPiece, beyondPlace, clipToCell, solidAlong, splitAtPlanes,
  type PlanXZ, type WallIndex,
} from "./hall-beyond-cut.js";

export { beyondKeptAt, beyondPieceAt } from "./hall-beyond-cut.js";
import {
  BEYOND_FLOOR_Y,
  BEYOND_SPACES,
  LANDING_BALUSTRADE,
  SALOON_DADO,
  doorwayFace,
  type BeyondFinish,
  type DoorwayFace,
  type FirstFloorPlan,
  type PlanPoint,
} from "./hall-neighbours.js";

// ---------------------------------------------------------------------------
// The doors, in HALL_DOORS order
// ---------------------------------------------------------------------------

/** Each door's outer face (HALL_DOORS order), which the beyond's fade and light are measured from. */
export const BEYOND_DOORWAYS: readonly DoorwayFace[] = HALL_DOORS.map((door) => doorwayFace(door.opening));

/** Each door's reach (HALL_DOORS order): how far its beyond is drawn. */
export const BEYOND_REACH: readonly number[] = HALL_DOORS.map((door) => BEYOND_SPACES.find((space) => space.opening === door.opening)?.reach ?? 2.4);

/**
 * A door's beyond is wholly there within BEYOND_FADE_START of its reach from
 * the doorway's middle, and gone by BEYOND_FADE_END of it: its floor was
 * measured within the reach of the same point (beyond-doors.py), so wherever
 * the floor ends at its reach it has already dissolved, and only real walls
 * give it an edge.
 */
export const BEYOND_FADE_START = 0.25;
export const BEYOND_FADE_END = 0.96;

/** The fade the shader draws `distance` metres from a doorway's middle whose beyond reaches `reach`: 1 near, 0 by the reach. */
export function beyondFade(distance: number, reach: number): number {
  const t = Math.max(0, Math.min(1, (distance - BEYOND_FADE_START * reach) / ((BEYOND_FADE_END - BEYOND_FADE_START) * reach)));
  return 1 - t * t * (3 - 2 * t);
}

/** How much of a door's beyond shows at its swing (radians): none shut, all once it stands nearly open. */
export function beyondPresence(angle: number): number {
  const t = Math.max(0, Math.min(1, (angle / (Math.PI / 2) - 0.05) / 0.85));
  return t * t * (3 - 2 * t);
}

function select4(index: Node<"float">, values: readonly Node<"float">[]): Node<"float"> {
  const [a, b, c, d] = values;
  if (a === undefined || b === undefined || c === undefined || d === undefined) throw new Error("The hall has four doors");
  return index.lessThan(0.5).select(a, index.lessThan(1.5).select(b, index.lessThan(2.5).select(c, d)));
}

function perDoor(index: Node<"float">, values: readonly number[]): Node<"float"> {
  return select4(index, values.map((value) => float(value)));
}

/** A fragment's place relative to door `index`'s outer face: along its outward normal from its middle, and across it. */
function doorwayLocal(index: Node<"float">, p: Node<"vec2">): { along: Node<"float">; across: Node<"float"> } {
  const cx = perDoor(index, BEYOND_DOORWAYS.map((face) => face.centre[0]));
  const cz = perDoor(index, BEYOND_DOORWAYS.map((face) => face.centre[1]));
  const ox = perDoor(index, BEYOND_DOORWAYS.map((face) => face.outward[0]));
  const oz = perDoor(index, BEYOND_DOORWAYS.map((face) => face.outward[1]));
  const d = vec2(p.x.sub(cx), p.y.sub(cz));
  return { along: dot(d, vec2(ox, oz)), across: dot(d, vec2(oz.negate(), ox)).abs() };
}

/** Door `index`'s open share (0 shut, 1 at 90 degrees), from its swing's uniforms. */
function doorOpen(index: Node<"float">, swing: DoorSwingUniforms): Node<"float"> {
  return clamp(select4(index, swing.angles).div(Math.PI / 2), 0, 1);
}

/** beyondPresence, in the shader. */
function presenceNode(open: Node<"float">): Node<"float"> {
  return smoothstep(0.05, 0.9, open);
}

/** beyondFade, in the shader. */
function fadeNode(distance: Node<"float">, reach: Node<"float">): Node<"float"> {
  return float(1).sub(smoothstep(reach.mul(BEYOND_FADE_START), reach.mul(BEYOND_FADE_END), distance));
}

// ---------------------------------------------------------------------------
// Light
// ---------------------------------------------------------------------------

/**
 * The spaces beyond are lit, like the hall, by the mood: its ambient, a small
 * share of its chandeliers' light (their own lamps are a corridor's and a
 * landing's, not a ballroom's) and of its daylight (their windows and the
 * landing's rooflight, which the scan's light held too), so at night they lie
 * darker than the hall, warm only where its light falls out of the doors. Their photographs are relit by the ratio
 * of this light to the same under the scan's own (the Daylight mood), as the
 * hall's photographs are (hall-materials.ts relitPhoto).
 */
export const BEYOND_CHANNELS = { chandelier: 0.15, daylight: 0.35 } as const;

/**
 * The light falling out through an open door, as a lit doorway throws it on
 * a floor at night: a band as wide as the doorway at its threshold, widening
 * as it goes (the room's light comes from high and wide, SPILL.spread metres
 * of width each side for each metre out), soft at its sides (SPILL.soft) and
 * dimming as the doorway's opening shrinks seen from further out (1 / (1 +
 * (d / SPILL.reach)^2)); the room's chandelier colour at the mood's strength
 * times SPILL.strength. (A falloff by distance alone, as S3d drew it, threw
 * a bright oval on the floor beyond, lit where no doorway could light it.)
 */
export const SPILL = { strength: 0.45, reach: 1.1, spread: 0.7, soft: 0.3 } as const;

/** The spill's share `along` metres out of a doorway `halfWidth` wide each side, `across` from its middle line (the shader's rule). */
export function spillShare(along: number, across: number, halfWidth: number): number {
  const out = Math.max(0, along);
  const spread = halfWidth + out * SPILL.spread;
  const t = Math.max(0, Math.min(1, (Math.abs(across) - (spread - SPILL.soft)) / (2 * SPILL.soft)));
  return (1 - t * t * (3 - 2 * t)) / (1 + (out / SPILL.reach) ** 2);
}

const linear = (hex: string): Node<"vec3"> => {
  const c = new Color(hex);
  return vec3(c.r, c.g, c.b);
};

const srgbToLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

/** An sRGB colour stated 0-255, in linear light. */
function srgb255(rgb: readonly [number, number, number]): Node<"vec3"> {
  return vec3(srgbToLinear(rgb[0] / 255), srgbToLinear(rgb[1] / 255), srgbToLinear(rgb[2] / 255));
}

/** The beyond's light under the current mood (the hall's baked channels' units). */
export function beyondLight(mood: HallMoodUniforms): Node<"vec3"> {
  return mood.ambient.rgb.mul(mood.ambientIntensity)
    .add(mood.chandelier.rgb.mul(mood.chandelierIntensity).mul(BEYOND_CHANNELS.chandelier))
    .add(mood.daylight.rgb.mul(mood.daylightIntensity).mul(BEYOND_CHANNELS.daylight));
}

/** The same under the scan's light (the Daylight mood, fixed). */
export function beyondScanLight(): Node<"vec3"> {
  const scan = HALL_MOODS.daylight;
  return linear(scan.ambient).mul(scan.ambientIntensity)
    .add(linear(scan.chandelier).mul(scan.chandelierIntensity * BEYOND_CHANNELS.chandelier))
    .add(linear(scan.daylight).mul(scan.daylightIntensity * BEYOND_CHANNELS.daylight));
}

/** Each doorway's half-width at its outer face, metres (spillShare). */
const DOORWAY_HALF_WIDTH: readonly number[] = BEYOND_DOORWAYS.map((face) => Math.hypot(face.b[0] - face.a[0], face.b[1] - face.a[1]) / 2);

/** The spill's irradiance at plan point `p` beyond door `index`, for a door `open` (spillShare, in the shader). */
function spillLight(mood: HallMoodUniforms, index: Node<"float">, p: Node<"vec2">, open: Node<"float">): Node<"vec3"> {
  const { along, across } = doorwayLocal(index, p);
  const out = max(along, float(0));
  const spread = perDoor(index, DOORWAY_HALF_WIDTH).add(out.mul(SPILL.spread));
  const lateral = float(1).sub(smoothstep(spread.sub(SPILL.soft), spread.add(SPILL.soft), across));
  const fall = float(1).div(out.div(SPILL.reach).pow2().add(1));
  return mood.chandelier.rgb.mul(mood.chandelierIntensity).mul(SPILL.strength).mul(fall).mul(lateral).mul(open);
}

/**
 * A photographed colour relit for the mood with `extra` light added: (light +
 * extra + k) / (scan light + k), as hall-materials.ts relitPhoto (exactly the
 * photograph in the scan's own light, finite where both are dark).
 */
export function relitBeyond(colour: Node<"vec3">, mood: HallMoodUniforms, extra: Node<"vec3">): Node<"vec3"> {
  const k = float(0.06);
  return colour.mul(beyondLight(mood).add(extra).add(k).div(beyondScanLight().add(k)));
}

/**
 * How bright a photographed space beyond may come, as a share of its
 * photograph (linear): the spaces past the doors are seen past the hall, a
 * step down in light from it, as rooms beyond an open door are: at most 0.4
 * of the photograph, below the hall's own oak at its threshold in the opening
 * view at 20:41Z. Lifted freely, the room's
 * spill burned the Saloon's herringbone to a featureless cream (review
 * LOOK-2: sRGB 169/149/119, brighter than the hall's floor) and faded the
 * landing's inlay with it. The light rolls off toward the share rather than
 * stopping at it, so the doorway's spill keeps its shape on the floor.
 */
export const BEYOND_MAX_LIFT = 0.4;

/**
 * The photographed spaces' own lamps at night, as a share of the hall's
 * chandelier light: a corridor's and a landing's lamps, and the Saloon's
 * unlit when the hall is in use, so past each door the light falling out of
 * the hall is what shows, and the rest of the space lies in shadow. At the
 * scan's own 0.15 of it (BEYOND_CHANNELS) every stub was a lit disc on the
 * dark (review LOOK-2).
 */
export const BEYOND_OWN_LAMPS = 0.05;

/** Linear-light luminance weights (Rec. 709), as TSL's luminance. */
const LUMA = [0.2126, 0.7152, 0.0722] as const;

/**
 * The light-over-scan ratio (per channel) rolled off toward BEYOND_MAX_LIFT
 * by its luminance, keeping its colour: the shader's rule. Rolled off channel
 * by channel, a strong warm spill reached the ceiling in every channel at
 * once and came out grey, so the photographed stone's own cool cast showed
 * and the lit floors past the doors read as cool blue-grey ovals (the
 * skeptic's beyond-cool, 22 October).
 */
export function beyondLift(ratio: readonly [number, number, number]): [number, number, number] {
  const r: [number, number, number] = [Math.max(ratio[0], 0), Math.max(ratio[1], 0), Math.max(ratio[2], 0)];
  const level = Math.max(LUMA[0] * r[0] + LUMA[1] * r[1] + LUMA[2] * r[2], 1e-4);
  const lifted = BEYOND_MAX_LIFT * (1 - Math.exp(-level / BEYOND_MAX_LIFT));
  return [r[0] * lifted / level, r[1] * lifted / level, r[2] * lifted / level];
}

/**
 * relitBeyond for the photographed spaces beyond, rolled off toward
 * BEYOND_MAX_LIFT by the light's luminance, keeping its colour (beyondLift).
 * The spaces are lit by their own lamps, warm
 * as the hall's chandeliers, and by their windows' daylight; the mood's
 * ambient reaches them only as a level of light, not as the night sky's blue,
 * which (under the night's cool grade) turned the Saloon's oak a cold grey.
 * The room's light falling out of the door (`extra`) brings its own colour.
 */
export function relitBeyondPhoto(colour: Node<"vec3">, mood: HallMoodUniforms, extra: Node<"vec3">): Node<"vec3"> {
  const k = float(0.06);
  const ambient = luminance(mood.ambient.rgb).mul(mood.ambientIntensity);
  const own = vec3(ambient, ambient, ambient)
    .add(mood.chandelier.rgb.mul(mood.chandelierIntensity).mul(BEYOND_OWN_LAMPS))
    .add(mood.daylight.rgb.mul(mood.daylightIntensity).mul(BEYOND_CHANNELS.daylight));
  const ratio = own.add(extra).add(k).div(beyondScanLight().add(k)).max(0);
  const level = luminance(ratio).max(1e-4);
  const lifted = float(1).sub(exp(level.div(-BEYOND_MAX_LIFT))).mul(BEYOND_MAX_LIFT);
  return colour.mul(ratio.mul(lifted.div(level)));
}

/** The painted mahogany's mean luminance (hsl(12, 55%, 17%), linear), against which its grain is read. */
const MAHOGANY_LUMINANCE = 0.025;

/** The painted mahogany's grain as a brightness about 1 (0.6-1.5), at `coordinates`. */
export function mahoganyGrain(textures: HallTextures, coordinates: Node<"vec2">): Node<"float"> {
  return luminance(textureNode(textures.mahoganyDark, coordinates).rgb).div(MAHOGANY_LUMINANCE).clamp(0.6, 1.5);
}

/** The city model's white card (hall-context.ts CARD, sRGB), so the card the Atelier section adds is the city's own. */
export { CARD };

/** A card colour (sRGB 0-1, as the city states it) in linear light. */
export function cardColour(rgb: readonly [number, number, number]): Node<"vec3"> {
  return vec3(srgbToLinear(rgb[0]), srgbToLinear(rgb[1]), srgbToLinear(rgb[2]));
}

/**
 * Card lit as the city lights it (a copy of hall-context.ts cityColor's light):
 * the sun or the moon through the shadow map, the sky's light from above, the
 * sun's warmth bounced up onto upright faces, upright faces a little darker
 * at their foot (`upright` 1 for a wall, 0 for a cap), and the air between
 * the eye and it. Without the real sky (no sun) the room's mood lights it, as
 * it lights the hall's section. `shadowed` false leaves the map out, for the
 * hall's cut walls: their tops lie inside the walls' full-height casters
 * (hall-sun.ts), and the map's node reads normalWorld for its normal offset,
 * which in an unlit material put the pass's normal target out of step (the
 * occlusion went black in speckles on the cut's tops). They take the sun as a
 * model standing in the light does, as Ashlar's cut does (cutTopLight).
 */
export function cardLit(
  albedo: Node<"vec3">, normal: Node<"vec3">, sun: HallSun | null, mood: HallMoodUniforms, upright: Node<"float">, shadowed = true,
): Node<"vec3"> {
  if (sun === null) {
    const ambient = mood.ambient.rgb.mul(mood.ambientIntensity).add(mood.skyHorizon.rgb.mul(mood.skyIntensity).mul(0.5));
    return albedo.mul(ambient).mul(mix(float(0.78), float(1), normal.y.mul(0.5).add(0.5)));
  }
  const p = positionWorld;
  const facing = max(dot(normal, sky.lightDirection), 0);
  const daylight = sky.sunColor.mul(sky.sunStrength).mul(1.1);
  const moonlight = sky.moonColor.mul(sky.moonStrength).mul(1.6);
  const direct = shadowed ? daylight.add(moonlight).mul(facing).mul(sun.factor) : daylight.add(moonlight).mul(facing);
  const skyLight = mix(sky.horizonAway, sky.zenith, 0.45);
  const bounce = vec3(0.6, 0.46, 0.33).mul(sky.sunStrength).mul(0.5);
  const ambient = mix(bounce.add(skyLight.mul(0.5)), skyLight.mul(0.95), normal.y.mul(0.5).add(0.5));
  const foot = mix(float(1), smoothstep(0.0, 9.0, p.y.sub(HALL_PAVEMENT_Y)).mul(0.28).add(0.72), upright);
  const lit = albedo.mul(direct.add(ambient)).mul(foot);
  const toCamera = normalize(cameraPosition.sub(p));
  const view = toCamera.negate();
  const distance = length(p.sub(cameraPosition));
  const lowSun = smoothstep(0.42, 0.0, sky.sunDirection.y);
  const reach = mix(float(230), float(100), lowSun);
  const air = float(1).sub(exp(max(distance.sub(16), 0).div(reach.negate()))).mul(0.88);
  const flatSun = normalize(vec3(sky.sunDirection.x, 0, sky.sunDirection.z).add(vec3(1e-4, 0, 0)));
  const flatView = normalize(vec3(view.x, 0, view.z).add(vec3(1e-4, 0, 0)));
  const horizon = mix(sky.horizonAway, sky.horizonSun, pow(clamp(dot(flatSun, flatView).mul(0.5).add(0.5), 0, 1), 2.2));
  const toward = pow(max(dot(view, sky.sunDirection), 0), 6);
  const hazeColour = horizon.mul(0.94).add(sky.glow.mul(sky.glowStrength).mul(toward).mul(0.6));
  return mix(lit, hazeColour, air);
}

// ---------------------------------------------------------------------------
// The photographs (Ashlar)
// ---------------------------------------------------------------------------

/** One surface of the beyond's atlas (tools/grand-hall-survey/beyond-atlas.json). */
export interface BeyondAtlasSurface {
  /** Its texels in the full-size atlas: left, top, width, height. */
  readonly rect: readonly [number, number, number, number];
  /** Its median colour as photographed (sRGB 0-255), drawn until the image arrives, or if it fails. */
  readonly median: readonly [number, number, number];
}

export interface BeyondFloorMap extends BeyondAtlasSurface {
  /** Planner x and z at the corner of the rect's top-left texel; columns run with x, rows with z. */
  readonly x0: number;
  readonly z0: number;
  /** Texels a metre. */
  readonly ppm: number;
}

export interface BeyondLiningMap extends BeyondAtlasSurface {
  readonly opening: string;
  /**
   * The doorway along its wall (u0, u1, hall-spec.ts), its head and depth: the
   * lining unrolled, columns its depth behind the hall's face, rows the jamb at
   * u0 from the floor up, the head from u0 to u1, the jamb at u1 from the head down.
   */
  readonly u0: number;
  readonly u1: number;
  readonly head: number;
  readonly depth: number;
  readonly ppm: number;
}

/**
 * The atlas the survey build published (project-beyond.py; its record,
 * tools/grand-hall-survey/beyond-atlas.json, holds the same numbers and the
 * tests hold them to it): 832 x 640 on desktops, 416 x 320 on phones.
 */
export const BEYOND_ATLAS = {
  size: [832, 640],
  files: { full: "beyond-832.webp", half: "beyond-416.webp" },
  saloonFloor: { rect: [0, 0, 453, 288], median: [167, 141, 109], x0: 7.45, z0: 6.435, ppm: 120 },
  landingFloor: { rect: [0, 296, 576, 221], median: [188, 193, 195], x0: -2.394, z0: 6.385, ppm: 120 },
  linings: [
    { opening: "door-end", rect: [588, 0, 114, 581], median: [42, 20, 8], u0: 1.1975, u1: 2.2975, head: 2.35, depth: 1.14, ppm: 100 },
    { opening: "door-main", rect: [708, 0, 110, 615], median: [42, 22, 14], u0: 9.8375, u1: 11.2875, head: 2.35, depth: 1.09, ppm: 100 },
  ],
} as const satisfies {
  readonly size: readonly [number, number];
  readonly files: { readonly full: string; readonly half: string };
  readonly saloonFloor: BeyondFloorMap;
  readonly landingFloor: BeyondFloorMap;
  readonly linings: readonly BeyondLiningMap[];
};

/** The atlas's file for a device: full size on desktops, half on phones (hall-finish.ts photoQuality). */
export function beyondAtlasUrl(quality: number): string {
  return hallSurveyUrl(quality >= 0.75 ? BEYOND_ATLAS.files.full : BEYOND_ATLAS.files.half);
}

/** Texture coordinates in the atlas (flipped in the decode, as hall-photos.ts) of texel position (column, row). */
export function atlasCoordinates(column: number, row: number): readonly [number, number] {
  return [column / BEYOND_ATLAS.size[0], 1 - row / BEYOND_ATLAS.size[1]];
}

/** How long the photographs take to cross-fade in once they arrive, seconds (at once under reduced motion). */
export const BEYOND_PHOTO_FADE = 0.2;

function placeholder(): DataTexture {
  const created = new DataTexture(new Uint8Array([128, 112, 96, 255]), 1, 1, RGBAFormat, UnsignedByteType);
  created.colorSpace = SRGBColorSpace;
  // Nearest-filtered data textures bind without a sampler on WebGPU (hall-photos.ts).
  created.magFilter = LinearFilter;
  created.minFilter = LinearFilter;
  created.needsUpdate = true;
  return created;
}

/** A sampling node of the atlas (typed as hall-photos.ts types its own). */
function atlasNode(image: Texture, coordinates: Parameters<typeof textureNode>[1]) {
  return textureNode(image, coordinates);
}

type BeyondSampleNode = ReturnType<typeof atlasNode>;

/**
 * The beyond's photographs, loaded the first time a door opens (no one pays
 * for them otherwise) and cross-faded in over BEYOND_PHOTO_FADE from the
 * surfaces' median colours; a failed image leaves those colours. The atlas is
 * decoded off the main thread and flipped in the decode, as the hall's
 * photographs are (hall-photos.ts).
 */
export class HallBeyondPhotos {
  /** The cross-fade, 0 (the medians) to 1 (the photographs). */
  readonly mix = uniform(0);
  private readonly placeholder: Texture = placeholder();
  private image: Texture = this.placeholder;
  private readonly nodes: BeyondSampleNode[] = [];
  private bitmap: ImageBitmap | null = null;
  private state: "idle" | "loading" | "loaded" | "failed" = "idle";
  private disposed = false;

  /** A sampling node at `coordinates`, swapped to the photograph when it arrives. */
  sample(coordinates: Parameters<typeof textureNode>[1]): BeyondSampleNode {
    const node = atlasNode(this.image, coordinates);
    this.nodes.push(node);
    return node;
  }

  get status(): "idle" | "loading" | "loaded" | "failed" {
    return this.state;
  }

  /** Starts the load, once; `onSettled` runs when it arrives or fails. */
  load(quality: number, onSettled: (loaded: boolean) => void): void {
    if (this.state !== "idle" || this.disposed) return;
    this.state = "loading";
    const loader = new ImageBitmapLoader().setOptions({ imageOrientation: "flipY", premultiplyAlpha: "none" });
    loader.load(beyondAtlasUrl(quality), (bitmap) => {
      if (this.disposed) { bitmap.close(); return; }
      this.bitmap = bitmap;
      const image = new Texture(bitmap);
      image.flipY = false;
      image.colorSpace = SRGBColorSpace;
      image.wrapS = ClampToEdgeWrapping;
      image.wrapT = ClampToEdgeWrapping;
      image.magFilter = LinearFilter;
      image.minFilter = LinearMipmapLinearFilter;
      image.generateMipmaps = true;
      image.anisotropy = 8;
      image.needsUpdate = true;
      this.image = image;
      for (const node of this.nodes) node.value = image;
      this.state = "loaded";
      onSettled(true);
    }, undefined, () => {
      if (this.disposed) return;
      this.state = "failed";
      onSettled(false);
    });
  }

  /**
   * Advances the cross-fade by `delta` seconds once the photograph is in, at
   * once under reduced motion. Returns whether it is still fading.
   */
  step(delta: number, reducedMotion: () => boolean): boolean {
    if (this.state !== "loaded" || this.mix.value >= 1) return false;
    const next = reducedMotion() ? 1 : Math.min(1, this.mix.value + Math.max(0, delta) / BEYOND_PHOTO_FADE);
    this.mix.value = next;
    return next < 1;
  }

  dispose(): void {
    this.disposed = true;
    this.placeholder.dispose();
    if (this.image !== this.placeholder) this.image.dispose();
    this.bitmap?.close();
    this.bitmap = null;
  }
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

/** What a beyond floor's fragment draws (aBeyond.y). */
export const BEYOND_SURFACE: Readonly<Record<BeyondFinish | "well", number>> = {
  "saloon-oak": 0,
  "landing-stone": 1,
  corridor: 2,
  "stair-landing": 3,
  well: 4,
};

const UP: V3 = [0, 1, 0];

/** What a vertex of the beyond carries: aBeyond (its door in HALL_DOORS, and a code), and on the volumes aPiece (hall-beyond-cut.ts beyondPiece). */
interface BeyondTag {
  door: number;
  code: number;
  piece?: readonly [number, number, number];
}

/** A piece no wall cuts: anchored within the hall's span. */
const WHOLE_PIECE = beyondPiece({ ix: 1, iz: 1 }, 0);

/** A builder whose vertices carry aBeyond, and with `pieces` aPiece too: the volumes, which come down to their piece's cut. */
function taggedBuilder(tag: BeyondTag, pieces = false): MeshBuilder {
  if (!pieces) return new MeshBuilder({ extraSize: 2, extraName: "aBeyond", extra: () => [tag.door, tag.code] });
  return new MeshBuilder({
    extraSize: 5,
    extraLayout: [{ name: "aBeyond", size: 2 }, { name: "aPiece", size: 3 }],
    extra: () => [tag.door, tag.code, ...(tag.piece ?? WHOLE_PIECE)],
  });
}

/** A plan polygon (with holes) triangulated, faced up, at height `y`. */
function addPlanPolygon(builder: MeshBuilder, outline: readonly PlanPoint[], holes: readonly (readonly PlanPoint[])[], y: number, facing: V3 = UP): number {
  // ShapeUtils wants the contour counter-clockwise and the holes clockwise in
  // its own plane; (x, -z) is the plan seen from above.
  const contour = outline.map(([x, z]) => new Vector2(x, -z));
  if (ShapeUtils.isClockWise(contour)) contour.reverse();
  const holeRings = holes.map((hole) => {
    const ringPoints = hole.map(([x, z]) => new Vector2(x, -z));
    if (!ShapeUtils.isClockWise(ringPoints)) ringPoints.reverse();
    return ringPoints;
  });
  const triangles = ShapeUtils.triangulateShape(contour, holeRings);
  const points = [...contour, ...holeRings.flat()];
  const ids = points.map((p) => builder.vertex([p.x, y, -p.y], facing, [p.x, -p.y]));
  let count = 0;
  for (const [i, j, k] of triangles) {
    const a = ids[i ?? -1];
    const b = ids[j ?? -1];
    const c = ids[k ?? -1];
    const pa = points[i ?? -1];
    const pb = points[j ?? -1];
    const pc = points[k ?? -1];
    if (a === undefined || b === undefined || c === undefined || pa === undefined || pb === undefined || pc === undefined) continue;
    const turn = (pb.x - pa.x) * (pc.y - pa.y) - (pb.y - pa.y) * (pc.x - pa.x);
    if (Math.abs(turn) < 1e-12) continue;
    // Counter-clockwise in (x, -z) faces up.
    const up = facing[1] >= 0;
    if ((turn > 0) === up) builder.triangle(a, b, c);
    else builder.triangle(a, c, b);
    count += 1;
  }
  return count;
}

/** A plan polygon's signed area in (x, z): negative when it turns clockwise there, which faces it up. */
function planArea(points: readonly PlanXZ[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    if (p !== undefined && q !== undefined) sum += p[0] * q[1] - q[0] * p[1];
  }
  return sum / 2;
}

/**
 * A plan polygon (with holes) at height `y`, faced up, as a volume's face: its
 * triangles split at the walls' planes into the cells they cross, each piece
 * anchored in its cell and standing on `foot` (hall-beyond-cut.ts), so each
 * comes down with its own cut.
 */
function addPlanPolygonInCells(builder: MeshBuilder, tag: BeyondTag, outline: readonly PlanPoint[], holes: readonly (readonly PlanPoint[])[], y: number, foot: number): void {
  const contour = outline.map(([x, z]) => new Vector2(x, -z));
  if (ShapeUtils.isClockWise(contour)) contour.reverse();
  const holeRings = holes.map((hole) => {
    const ringPoints = hole.map(([x, z]) => new Vector2(x, -z));
    if (!ShapeUtils.isClockWise(ringPoints)) ringPoints.reverse();
    return ringPoints;
  });
  const points = [...contour, ...holeRings.flat()];
  for (const corners of ShapeUtils.triangulateShape(contour, holeRings)) {
    const triangle: PlanXZ[] = [];
    for (const index of corners) {
      const p = points[index];
      if (p !== undefined) triangle.push([p.x, -p.y]);
    }
    if (triangle.length !== 3) continue;
    for (const cell of BEYOND_CELLS) {
      const piece = clipToCell(triangle, cell);
      const area = planArea(piece);
      if (piece.length < 3 || Math.abs(area) < 1e-9) continue;
      // Faced up: clockwise in (x, z).
      const up = area < 0 ? piece : [...piece].reverse();
      tag.piece = beyondPiece(cell, foot);
      builder.polygon(up.map(([x, z]): V3 => [x, y, z]), up.map(([x, z]): V2 => [x, z]), UP);
    }
  }
}

/**
 * Where the walls' planes cut through a volume (rings extruded from 0 to
 * `height`), its pieces on either side meet, and each closes its end there: a
 * face in the plane turned toward the other piece, seen when the other is cut
 * lower. While both stand to the same height the two faces lie back to back
 * inside the volume, and nothing of them is seen.
 */
function addPlaneEnds(builder: MeshBuilder, tag: BeyondTag, rings: readonly (readonly PlanXZ[])[], height: number): void {
  for (const side of BEYOND_WALL_SIDES) {
    const at = side.sign * side.edge;
    for (const [from, to] of solidAlong(rings, side.axis, at)) {
      const mid = (from + to) / 2;
      const corner = (u: number, y: number): V3 => (side.axis === "x" ? [at, y, u] : [u, y, at]);
      for (const facing of [1, -1] as const) {
        // A face turned toward +axis closes the piece whose material lies behind it, on the -axis side.
        const behind = at - facing * 1e-4;
        tag.piece = beyondPiece(side.axis === "x" ? beyondCellOf(behind, mid) : beyondCellOf(mid, behind), 0);
        const normal: V3 = side.axis === "x" ? [facing, 0, 0] : [0, 0, facing];
        builder.quadFacing(corner(from, 0), corner(to, 0), corner(to, height), corner(from, height), [from, 0], [to, 0], [to, height], [from, height], normal);
      }
    }
  }
}

/** The four doors' floors and the main door's stairwell (Ashlar), at BEYOND_FLOOR_Y. */
export function buildBeyondFloors(): BufferGeometry {
  const tag = { door: 0, code: 0 };
  const builder = taggedBuilder(tag);
  for (const space of BEYOND_SPACES) {
    tag.door = HALL_DOORS.findIndex((door) => door.opening === space.opening);
    tag.code = BEYOND_SURFACE[space.finish];
    addPlanPolygon(builder, space.floor, [], BEYOND_FLOOR_Y);
    if (space.well !== null) {
      tag.code = BEYOND_SURFACE.well;
      addPlanPolygon(builder, space.well, [], BEYOND_FLOOR_Y);
    }
  }
  const geometry = builder.build();
  geometry.name = "grand-hall-beyond-floors";
  return geometry;
}

/** A box's faces (no bottom, and none on the sides `skip` names), its uv metres across each face. */
function boxFaces(builder: MeshBuilder, min: V3, max: V3, skip: readonly ("+x" | "-x" | "+z" | "-z")[] = []): void {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  const quad = (a: V3, b: V3, c: V3, d: V3, facing: V3, uvs: readonly [V2, V2, V2, V2]): void => {
    builder.quadFacing(a, b, c, d, uvs[0], uvs[1], uvs[2], uvs[3], facing);
  };
  quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], UP, [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]);
  if (!skip.includes("+x")) quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], [1, 0, 0], [[z0, y0], [z1, y0], [z1, y1], [z0, y1]]);
  if (!skip.includes("-x")) quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], [[z0, y0], [z1, y0], [z1, y1], [z0, y1]]);
  if (!skip.includes("+z")) quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
  if (!skip.includes("-z")) quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [0, 0, -1], [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
}

/**
 * A turned baluster's profile (radius, height), from the scan's 6.7 cm at its
 * widest: a plain foot, a vase swelling low, a slender neck and a block under
 * the rail, whose underside meets its top. It is turned in bands
 * (buildBeyondSolids), each closed by a lid: the block's is its head, which a
 * cut that takes the rail leaves to be seen.
 */
function balusterProfile(top: number, width: number): V2[] {
  const r = width / 2;
  return [[r * 0.82, 0], [r * 0.82, 0.07], [r * 0.6, 0.1], [r, 0.24], [r * 0.5, 0.48], [r * 0.42, 0.58], [r * 0.7, top - 0.05], [r * 0.7, top]];
}

/** One part of the beyond's joinery: the height it stands on, and its runs of vertices [first, count] (its faces use only these). */
export interface BeyondPart {
  readonly foot: number;
  readonly runs: [number, number][];
}

/** Segments round a turned baluster or finial. */
const TURNED_SEGMENTS = 6;

/**
 * The beyond's solid joinery (Ashlar): the landing's balustrade over the
 * stairwell (its two newels with their caps and finials, the moulded rail,
 * the curb along the landing's edge and the turned balusters, at the scan's
 * positions) and the start of the Saloon's mahogany dado beside the end door,
 * standing its measured 3.9 cm proud of the wall's outer face (whose own face
 * is never doubled: the dado has no back).
 *
 * Each part is a piece (hall-beyond-cut.ts): a cut through it brings its top
 * down to the cut, and a cut at most BEYOND_JOINT (2 mm) over its foot takes it
 * whole. Clamping a part's corners is a true cut only of upright sides, so the
 * turned work is built in bands, a piece each with a lid at its top (#512's
 * fourth review, OS1): a cut takes the bands above it, and squashes the band it
 * passes through under that band's lid, the review's option (b). The heights
 * are exact; the radii are not: the squashed band keeps its top's radius. A
 * band that widens upward shows a lid wider than the true section, by up to
 * 1.3 cm on the balusters and 1.4 cm on the finials, just over the band's foot;
 * one that narrows shows a lid smaller than the section on a sloped shoulder,
 * by up to 1.7 cm on the balusters (just over 0.30 m) and 3.3 cm on the
 * finials (a 4.0 cm lid on a 7.3 cm section, just over 1.09 m); the finials'
 * top band, which has no lid, becomes a shorter cone. The parts are kept in
 * the geometry's userData.parts (BeyondPart), so a case can hold every foot to
 * its faces.
 */
export function buildBeyondSolids(): BufferGeometry {
  const tag: BeyondTag = { door: HALL_DOORS.findIndex((door) => door.opening === "door-main"), code: 0 };
  const builder = taggedBuilder(tag, true);
  const parts: BeyondPart[] = [];
  const pieces: (readonly [number, number, number])[] = [];
  let building: { readonly part: number; readonly from: number } | undefined;
  // The part being built ends: the vertices since it began, or was taken up again, are one of its runs.
  const close = (): void => {
    if (building === undefined) return;
    const count = builder.vertices - building.from;
    if (count > 0) parts[building.part]?.runs.push([building.from, count]);
    building = undefined;
  };
  // A part standing at (x, z) on `foot`: its cell, and the height it stands on. Returns its index.
  const standing = (x: number, z: number, foot: number): number => {
    close();
    const piece = beyondPiece(beyondCellOf(x, z), foot);
    tag.piece = piece;
    pieces.push(piece);
    parts.push({ foot, runs: [] });
    building = { part: parts.length - 1, from: builder.vertices };
    return parts.length - 1;
  };
  // Takes part `index` up again (a band's lid, built after the whole turning).
  const rejoin = (index: number): void => {
    close();
    const piece = pieces[index];
    if (piece === undefined) return;
    tag.piece = piece;
    building = { part: index, from: builder.vertices };
  };
  // Turned work on (x, y, z): a part per band between two of its profile's points, each with a lid at its top. The
  // profile is taken climbing, as the lathe turns it, and every band must rise: one of no height would lay its lid in
  // the plane of the lid under it.
  const turned = (x: number, y: number, z: number, profile: readonly V2[]): void => {
    const first = profile[0];
    const last = profile[profile.length - 1];
    const climbing = first !== undefined && last !== undefined && last[1] < first[1] ? [...profile].reverse() : profile;
    climbing.forEach(([, height], index) => {
      const under = climbing[index - 1];
      if (under !== undefined && height <= under[1]) throw new Error(`turned work with a band of no height at ${String(y + height)} m`);
    });
    const bands: number[] = [];
    builder.lathe([x, y, z], climbing, TURNED_SEGMENTS, 1, 1, 0, Math.PI, (band) => {
      bands[band] = standing(x, z, y + (climbing[band]?.[1] ?? 0));
    });
    climbing.forEach(([radius, height], index) => {
      const band = bands[index - 1];
      if (radius <= 0 || band === undefined) return;
      rejoin(band);
      builder.lathe([x, y, z], [[radius, height], [0, height]], TURNED_SEGMENTS);
    });
  };
  const b = LANDING_BALUSTRADE;
  const railBottom = b.railTop - 0.07;
  const railZ0 = b.railZ[0];
  const railZ1 = b.railZ[1];
  const railMid = (railZ0 + railZ1) / 2;
  // Each newel: a plinth at the scan's footprint to 0.25 m, the post 0.26 m square to its cap at
  // 0.98 m, the cap 0.32 m square and 6 cm deep, a turned finial to the scan's top.
  const post = 0.13;
  for (const newel of b.newels) {
    const cx = (newel.x[0] + newel.x[1]) / 2;
    const cz = (newel.z[0] + newel.z[1]) / 2;
    standing(cx, cz, 0);
    boxFaces(builder, [newel.x[0], 0, newel.z[0]], [newel.x[1], 0.25, newel.z[1]]);
    standing(cx, cz, 0.25);
    boxFaces(builder, [cx - post, 0.25, cz - post], [cx + post, 0.98, cz + post]);
    standing(cx, cz, 0.98);
    boxFaces(builder, [cx - 0.16, 0.98, cz - 0.16], [cx + 0.16, 1.04, cz + 0.16]);
    turned(cx, 1.04, cz, [[0.06, 0], [0.075, 0.05], [0.04, 0.09], [0.055, 0.13], [0, newel.top - 1.04]]);
  }
  // The rail runs between the posts' faces.
  const left = (b.newels[0].x[0] + b.newels[0].x[1]) / 2 + post;
  const right = (b.newels[1].x[0] + b.newels[1].x[1]) / 2 - post;
  // The rail: a moulded section 10.5 cm deep, its top rounded, swept between the newels.
  const section: V2[] = [
    [railZ0 + 0.012, railBottom], [railZ0, railBottom + 0.02], [railZ0 + 0.006, b.railTop - 0.02], [railZ0 + 0.025, b.railTop - 0.004],
    [railMid, b.railTop], [railZ1 - 0.025, b.railTop - 0.004], [railZ1 - 0.006, b.railTop - 0.02], [railZ1, railBottom + 0.02], [railZ1 - 0.012, railBottom],
  ];
  standing((left + right) / 2, railMid, railBottom);
  for (let i = 0; i < section.length; i++) {
    const p = section[i];
    const q = section[(i + 1) % section.length];
    if (p === undefined || q === undefined) continue;
    const dz = q[0] - p[0];
    const dy = q[1] - p[1];
    const l = Math.hypot(dz, dy);
    // The section runs clockwise in (z, y), so its outside lies to the left of each step, (-dy, dz): the
    // underside faces down and the top up (it was wound inside out until #512's fourth review, OS2).
    const normal: V3 = [0, dz / l, -dy / l];
    builder.quadFacing([left, p[1], p[0]], [right, p[1], p[0]], [right, q[1], q[0]], [left, q[1], q[0]], [left, p[1]], [right, p[1]], [right, q[1]], [left, q[1]], normal);
  }
  // Its ends, where it meets the posts, closed facing out of it: it stands 1.5-1.9 cm proud of the posts' fronts,
  // and once wound outward its open ends showed its inside there (the z-buffer case of #512's fourth review). The
  // section is convex, so each end is a fan from its first point; a fan triangle faces +x where it turns clockwise
  // in (z, y).
  for (const [x, out] of [[left, -1], [right, 1]] as const) {
    const ends = section.map(([z, y]) => builder.vertex([x, y, z], [out, 0, 0], [z, y]));
    const hub = section[0];
    for (let i = 1; i + 1 < section.length; i++) {
      const p = section[i];
      const q = section[i + 1];
      const [v0, v1, v2] = [ends[0], ends[i], ends[i + 1]];
      if (hub === undefined || p === undefined || q === undefined || v0 === undefined || v1 === undefined || v2 === undefined) continue;
      const turn = (p[0] - hub[0]) * (q[1] - hub[1]) - (q[0] - hub[0]) * (p[1] - hub[1]);
      if ((turn < 0) === (out > 0)) builder.triangle(v0, v1, v2);
      else builder.triangle(v0, v2, v1);
    }
  }
  // The curb the balusters stand on, along the landing's edge between the newels' plinths. (Run on to the posts'
  // faces, 4 cm inside each plinth, its top and the plinth's lay one over the other in a cut under 6 cm: the cut
  // sweep of #512's fourth review.)
  standing((left + right) / 2, railMid, 0);
  boxFaces(builder, [b.newels[0].x[1], 0, railZ0 + 0.005], [b.newels[1].x[0], 0.06, railZ1 - 0.005], ["+x", "-x"]);
  const { first, last, count, width, z } = b.balusters;
  for (let i = 0; i < count; i++) {
    const x = first + ((last - first) * i) / (count - 1);
    turned(x, 0.06, z, balusterProfile(railBottom - 0.06, width));
  }
  // The Saloon's dado beside the end door: panelling 3.9 cm proud of the door wall's outer face,
  // a cap rail 2 cm prouder along its top.
  tag.door = HALL_DOORS.findIndex((door) => door.opening === "door-end");
  const face = BEYOND_DOORWAYS[tag.door];
  const wallZ = face === undefined ? 6.435 : face.a[1];
  // Split where the end wall's plane crosses it: the part past the end wall goes with that wall's cut as well.
  const across = (from: number, to: number): [number, number][] => {
    const spans: [number, number][] = [[from, Math.min(to, HALL_HALF_LENGTH)], [Math.max(from, HALL_HALF_LENGTH), to]];
    return spans.filter(([a, b0]) => b0 - a > 1e-6);
  };
  for (const [x0, x1] of across(SALOON_DADO.from, SALOON_DADO.to)) {
    standing((x0 + x1) / 2, wallZ + SALOON_DADO.proud / 2, 0);
    boxFaces(builder, [x0, 0, wallZ], [x1, SALOON_DADO.top - 0.05, wallZ + SALOON_DADO.proud], ["-z"]);
  }
  for (const [x0, x1] of across(SALOON_DADO.from - 0.01, SALOON_DADO.to + 0.01)) {
    standing((x0 + x1) / 2, wallZ + SALOON_DADO.proud / 2, SALOON_DADO.top - 0.05);
    boxFaces(builder, [x0, SALOON_DADO.top - 0.05, wallZ], [x1, SALOON_DADO.top, wallZ + SALOON_DADO.proud + 0.02], ["-z"]);
  }
  close();
  const geometry = builder.build();
  geometry.name = "grand-hall-beyond-solids";
  geometry.userData.parts = parts;
  return geometry;
}

/**
 * Pools of light past each door (Atelier and Nocturne): a quad from the
 * doorway's outer face out POOL.reach metres and POOL.width across, the pool
 * drawn in it by the shader, a little above the floors.
 */
export const POOL = { reach: 1.8, width: 2.2, y: 0.02, radius: 0.95, centre: 0.55 } as const;

export function buildBeyondPools(): BufferGeometry {
  const tag = { door: 0, code: 0 };
  const builder = taggedBuilder(tag);
  BEYOND_DOORWAYS.forEach((face, index) => {
    tag.door = index;
    const along: PlanPoint = [face.b[0] - face.a[0], face.b[1] - face.a[1]];
    const l = Math.hypot(along[0], along[1]);
    const t: PlanPoint = [along[0] / l, along[1] / l];
    const half = POOL.width / 2;
    const c = face.centre;
    const corner = (s: number, o: number): V3 => [c[0] + t[0] * s + face.outward[0] * o, POOL.y, c[1] + t[1] * s + face.outward[1] * o];
    const p0 = corner(-half, 0);
    const p1 = corner(half, 0);
    const p2 = corner(half, POOL.reach);
    const p3 = corner(-half, POOL.reach);
    builder.quadFacing(p0, p1, p2, p3, [0, 0], [1, 0], [1, 1], [0, 1], UP);
  });
  const geometry = builder.build();
  geometry.name = "grand-hall-beyond-pools";
  return geometry;
}

/** The first floor's walls are cut at this height (Atelier), metres. */
export const CARD_WALL_HEIGHT = 1.2;

/** aBeyond.y on the first floor's card: a wall's side, its cut top, the floor, and a wall's end where a wall's plane splits it (in the section's card, as the top). */
export const CARD_PART = { side: 0, top: 1, floor: 2, end: 3 } as const;

/**
 * The whole first floor in card (Atelier), from the 2010 plan: every wall
 * extruded to CARD_WALL_HEIGHT (its sides, and its top, the cut), and, where
 * nothing else gives a floor (without the real sky the city's caps are not
 * drawn), the floor between them at BEYOND_FLOOR_Y. The published plan never
 * reaches the hall's bodies or its plinth ring (measure/first-floor.py cuts
 * them away), so nothing here meets the hall in a shared plane.
 *
 * Every wall comes down with the cut of the walls it lies past (hall-beyond-cut.ts):
 * its top, sides and floor are split where the hall's walls' planes cross them
 * (w000 and w015 wrap round the hall's ends), each piece anchored in its cell,
 * and where a plane splits a wall each piece closes its end there (CARD_PART.end).
 */
export function buildFirstFloorCard(plan: FirstFloorPlan, withFloor: boolean): BufferGeometry {
  const tag: BeyondTag = { door: -1, code: CARD_PART.side };
  const builder = taggedBuilder(tag, true);
  for (const wall of plan.walls) {
    tag.code = CARD_PART.top;
    addPlanPolygonInCells(builder, tag, wall.outline, wall.holes, CARD_WALL_HEIGHT, 0);
    tag.code = CARD_PART.side;
    for (const ringPoints of [wall.outline, ...wall.holes]) {
      // Each side faces away from the polygon's inside: outward round its outline, inward round a hole.
      const area = ringPoints.reduce((sum, p, i) => {
        const q = ringPoints[(i + 1) % ringPoints.length];
        return q === undefined ? sum : sum + p[0] * q[1] - q[0] * p[1];
      }, 0);
      const isHole = ringPoints !== wall.outline;
      for (let i = 0; i < ringPoints.length; i++) {
        const p = ringPoints[i];
        const q = ringPoints[(i + 1) % ringPoints.length];
        if (p === undefined || q === undefined) continue;
        const dx = q[0] - p[0];
        const dz = q[1] - p[1];
        const l = Math.hypot(dx, dz);
        if (l < 1e-6) continue;
        // In (x, z) a counter-clockwise ring (positive area) has its outside to the right of each edge: (dz, -dx).
        const sense = (area > 0 ? 1 : -1) * (isHole ? -1 : 1);
        const out: V3 = [(sense * dz) / l, 0, (-sense * dx) / l];
        const ends = splitAtPlanes(p, q);
        for (let k = 0; k + 1 < ends.length; k++) {
          const t0 = ends[k];
          const t1 = ends[k + 1];
          if (t0 === undefined || t1 === undefined || (t1 - t0) * l < 1e-6) continue;
          const a: PlanXZ = [p[0] + dx * t0, p[1] + dz * t0];
          const b: PlanXZ = [p[0] + dx * t1, p[1] + dz * t1];
          // A side bounds the wall's material behind it: its piece is that material's cell.
          tag.piece = beyondPiece(beyondCellOf((a[0] + b[0]) / 2 - out[0] * 1e-4, (a[1] + b[1]) / 2 - out[2] * 1e-4), 0);
          builder.quadFacing(
            [a[0], 0, a[1]], [b[0], 0, b[1]], [b[0], CARD_WALL_HEIGHT, b[1]], [a[0], CARD_WALL_HEIGHT, a[1]],
            [t0 * l, 0], [t1 * l, 0], [t1 * l, CARD_WALL_HEIGHT], [t0 * l, CARD_WALL_HEIGHT], out,
          );
        }
      }
    }
    tag.code = CARD_PART.end;
    addPlaneEnds(builder, tag, [wall.outline, ...wall.holes], CARD_WALL_HEIGHT);
  }
  if (withFloor) {
    tag.code = CARD_PART.floor;
    for (const floor of plan.floor) addPlanPolygonInCells(builder, tag, floor.outline, floor.holes, BEYOND_FLOOR_Y, BEYOND_FLOOR_Y);
  }
  const geometry = builder.build();
  geometry.name = "grand-hall-first-floor-card";
  return geometry;
}

/** A geometry's triangle count. */
export function triangleCount(geometry: BufferGeometry): number {
  const index = geometry.getIndex();
  return (index === null ? geometry.getAttribute("position").count : index.count) / 3;
}

// ---------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------

export interface BeyondMaterialContext {
  readonly mood: HallMoodUniforms;
  readonly swing: DoorSwingUniforms;
  readonly section: HallSectionUniforms;
  /** The real sun and moon (under the real sky), or null. */
  readonly sun: HallSun | null;
}

/**
 * A face's normal in the world, from its geometry (the beyond's meshes are
 * drawn where they are built, untransformed). Not normalWorld: in an unlit
 * material it put the pass's normal target, and with it the ambient
 * occlusion, out of step (hall-section.ts bodyNormal).
 */
export const geometryNormal = (): Node<"vec3"> => attribute("normal", "vec3");

/** Collapses a vertex far below the floor, so its faces have no area (as hall-section.ts does). */
const COLLAPSED = vec3(0, -50, 0);

/** The ceiling's cut (HallSectionUniforms' fifth): above 50 m on a walk, when the room is whole and nothing beyond is seen. */
function onWalk(section: HallSectionUniforms): Node<"bool"> {
  return section.cuts[4].greaterThan(50);
}

/** A wall's cut as the shared rule asks for it (hall-beyond-cut.ts), by its index in HALL_WALLS. */
function cutNodeOf(section: HallSectionUniforms): (wall: WallIndex) => Node<"float"> {
  return (wall) => section.cuts[wall];
}

/**
 * Whether a fragment of the beyond's flat floors and pools stands under the cut
 * of every wall it lies past, as the walls' own bodies are cut: what lies past
 * a wall goes with that wall's cut (hall-beyond-cut.ts beyondKeptBy, the rule
 * the CPU's beyondKeptAt runs too). It bites wherever a wall is cut lower than
 * what lies past it: the stage's fourth wall, under the floor
 * (hall-stage-cuts.ts STAGE_NEAR_CUT_M); a wall a camera stands low behind,
 * under its eye; the new screen's orbit close behind a wall. The volumes come
 * down instead, closed (beyondPiecePosition).
 */
export function beyondKept(section: HallSectionUniforms): Node<"bool"> {
  const p = positionWorld;
  return beyondKeptBy(NODE_CUTS, p.x, p.y, p.z, cutNodeOf(section));
}

/**
 * Where a vertex of the beyond's volumes (the first floor's card, the joinery)
 * is drawn: no higher than its piece's cut, so a cut wall keeps its lid and
 * its section stays closed; nowhere when the cut lies at or under the piece's
 * foot, as everything past the stage's fourth wall; and nowhere on a walk.
 * aPiece carries the piece's anchor and foot (hall-beyond-cut.ts beyondPlace,
 * the placement the CPU's beyondPieceAt runs too).
 */
export function beyondPiecePosition(section: HallSectionUniforms): Node<"vec3"> {
  const piece = attribute("aPiece", "vec3");
  const components = [piece.x, piece.y, piece.z] as const;
  const placed = beyondPlace(NODE_CUTS, positionLocal.y, (k) => components[k], cutNodeOf(section));
  return onWalk(section).or(placed.gone).select(COLLAPSED, vec3(positionLocal.x, placed.y, positionLocal.z));
}

/** A floor surface's photograph coordinates: planner (x, z) to its rect in the atlas. */
function floorCoordinates(map: BeyondFloorMap, p: Node<"vec2">): Node<"vec2"> {
  const column = p.x.sub(map.x0).mul(map.ppm).clamp(0.5, map.rect[2] - 0.5).add(map.rect[0]);
  const row = p.y.sub(map.z0).mul(map.ppm).clamp(0.5, map.rect[3] - 0.5).add(map.rect[1]);
  return vec2(column.div(BEYOND_ATLAS.size[0]), float(1).sub(row.div(BEYOND_ATLAS.size[1])));
}

/**
 * Plain floors where the plan is the only evidence (art direction, said so):
 * the F.16 corridor's lobby at its fireplace end in the landing's photographed stone (the same
 * corridor, 8 m along); Stair 7's landing a dark stone; the stairwell's edge
 * the landing's mahogany shadow, going to black.
 */
const PLAIN = {
  corridor: BEYOND_ATLAS.landingFloor.median,
  stairLanding: [62, 57, 52],
  wellEdge: [34, 22, 16],
} as const satisfies Readonly<Record<string, readonly [number, number, number]>>;

/** The landing balustrade's oak as photographed (scan_076), sRGB 0-255. */
export const BEYOND_JOINERY_OAK = [100, 68, 48] as const;

/** The landing photograph's plain stone the corridor's lobby takes (a 1 m square from here, planner x and z, clear of the inlay). */
const CORRIDOR_STONE = { x: -2.3, z: 6.6 } as const;

/** Where the stairwell's edge lies (the landing's, at its balustrade), planner z. */
const WELL_EDGE_Z = LANDING_BALUSTRADE.railZ[0];

/**
 * The Ashlar floors: photographed (relit for the mood) or plain, the spill of
 * the room's light from each open door, faded out over the reach and shown
 * as the door opens. Blended, no depth written.
 */
export function createBeyondFloorMaterial(context: BeyondMaterialContext, photos: HallBeyondPhotos): MeshBasicNodeMaterial {
  const { mood, swing, section } = context;
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false });
  const tag = attribute("aBeyond", "vec2");
  const door = tag.x;
  const code = tag.y;
  const p = vec2(positionWorld.x, positionWorld.z);
  const open = doorOpen(door, swing);
  const reach = perDoor(door, BEYOND_REACH);
  const isCode = (value: number): Node<"bool"> => code.greaterThan(value - 0.5).and(code.lessThan(value + 0.5));
  const saloon = photos.sample(floorCoordinates(BEYOND_ATLAS.saloonFloor, p)).rgb;
  const landing = photos.sample(floorCoordinates(BEYOND_ATLAS.landingFloor, p)).rgb;
  const photographed = isCode(BEYOND_SURFACE["saloon-oak"]).select(
    mix(srgb255(BEYOND_ATLAS.saloonFloor.median), saloon, photos.mix),
    mix(srgb255(BEYOND_ATLAS.landingFloor.median), landing, photos.mix),
  );
  const intoWell = max(positionWorld.z.sub(WELL_EDGE_Z), float(0));
  const well = mix(srgb255(PLAIN.wellEdge), vec3(0, 0, 0), smoothstep(0.0, 0.55, intoWell));
  // The F.16 corridor's lobby (plan only) in the landing's own photographed
  // stone, the same corridor's floor 8 m along: a 1 m square of its plain
  // stone, clear of the inlay, laid over and over. A flat colour there read as
  // a pale disc on the dark, not as a floor.
  const lobbyStone = photos.sample(floorCoordinates(BEYOND_ATLAS.landingFloor, vec2(
    fract(p.x).add(CORRIDOR_STONE.x), fract(p.y).add(CORRIDOR_STONE.z),
  ))).rgb;
  const corridor = mix(srgb255(PLAIN.corridor), lobbyStone, photos.mix);
  const colour = code.lessThan(1.5).select(photographed,
    isCode(BEYOND_SURFACE.corridor).select(corridor,
      isCode(BEYOND_SURFACE["stair-landing"]).select(srgb255(PLAIN.stairLanding), well)));
  // The stairwell takes none of the room's spill below its edge: the light falls past it.
  const spill = spillLight(mood, door, p, open).mul(isCode(BEYOND_SURFACE.well).select(float(0.25), float(1)));
  // The space dissolves into the dark by distance and by darkness: its light
  // falls away as it goes (the fade darkens it as well as thinning it), so no
  // edge of it is ever a lit rim on the void.
  const { along, across } = doorwayLocal(door, p);
  const fade = fadeNode(length(vec2(along, across)), reach);
  material.colorNode = relitBeyondPhoto(colour, mood, spill).mul(fade.mul(0.6).add(0.4));
  material.opacityNode = fade.mul(presenceNode(open));
  material.positionNode = onWalk(section).select(COLLAPSED, positionLocal);
  material.maskNode = beyondKept(section);
  material.name = "grand-hall-beyond-floors";
  return material;
}

/**
 * The Ashlar joinery beyond (the balustrade, the Saloon's dado): the room's
 * painted mahogany, lit by the beyond's light and the spill, a little darker
 * on faces turned from the light above, shown as its door opens.
 */
export function createBeyondSolidMaterial(context: BeyondMaterialContext, textures: HallTextures): MeshBasicNodeMaterial {
  const { mood, swing, section } = context;
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: true, fog: false });
  const tag = attribute("aBeyond", "vec2");
  const door = tag.x;
  const p = vec2(positionWorld.x, positionWorld.z);
  const open = doorOpen(door, swing);
  // The landing's balustrade is oak (panorama 076: its rail, newels and
  // balusters, median sRGB 100/68/48), not the hall's mahogany it was first
  // given, carried by the painted grain's light and dark (its luminance
  // against the paint's own, hall-textures.ts paintWood). Under the spill's
  // full strength the turned work glowed red: it stands a little back from the
  // light, which reaches it at three fifths.
  const albedo = srgb255(BEYOND_JOINERY_OAK).mul(mahoganyGrain(textures, uv().mul(2)));
  const shade = mix(float(0.55), float(1), geometryNormal().y.mul(0.5).add(0.5));
  material.colorNode = relitBeyondPhoto(albedo.mul(shade), mood, spillLight(mood, door, p, open).mul(0.6));
  material.opacityNode = presenceNode(open);
  material.positionNode = beyondPiecePosition(section);
  material.name = "grand-hall-beyond-solids";
  return material;
}

/**
 * Pools of warm light past each open door (Atelier, Nocturne): the room's
 * chandelier light at the mood's strength, round, softest at its rim,
 * strongest a little out from the doorway, added to whatever lies beneath.
 * Under the real sky they fade as the sun climbs (gone by a third of its
 * overhead strength): a room's light falling out of a door is lost in
 * daylight, and a pale disc on the sunlit city read as a stain.
 */
export function createBeyondPoolMaterial(context: BeyondMaterialContext, strength: number): MeshBasicNodeMaterial {
  const { mood, swing, section, sun } = context;
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false });
  const tag = attribute("aBeyond", "vec2");
  const door = tag.x;
  const p = vec2(positionWorld.x, positionWorld.z);
  const { along, across } = doorwayLocal(door, p);
  const open = doorOpen(door, swing);
  // Round, centred POOL.centre out of the doorway, softest at its rim and gone by 1.25 radii.
  const r = length(vec2(across, along.sub(POOL.centre))).div(POOL.radius);
  const pool = exp(r.mul(r).mul(-2.2)).mul(float(1).sub(smoothstep(0.85, 1.25, r)));
  const light = mood.chandelier.rgb.mul(mood.chandelierIntensity).mul(strength).mul(pool).mul(presenceNode(open));
  material.colorNode = sun === null ? light : light.mul(float(1).sub(smoothstep(0.02, 0.33, sky.sunStrength)));
  material.positionNode = onWalk(section).select(COLLAPSED, positionLocal);
  material.maskNode = beyondKept(section);
  material.name = "grand-hall-beyond-pools";
  return material;
}

/**
 * The first floor in card (Atelier): its walls' sides in the city's wall card,
 * their cut tops in its section card, the floor in its section card, a wall's
 * end where a wall's plane splits it in the section card too (it shows the
 * wall cut through), all lit as the city is (cardLit), with the light from
 * each open door warming the floor and the walls' feet near it.
 */
export function createFirstFloorCardMaterial(context: BeyondMaterialContext): MeshBasicNodeMaterial {
  const { mood, swing, section, sun } = context;
  const material = new MeshBasicNodeMaterial({ fog: false });
  const code = attribute("aBeyond", "vec2").y;
  const top = code.greaterThan(CARD_PART.top - 0.5).and(code.lessThan(CARD_PART.top + 0.5));
  const side = code.lessThan(CARD_PART.side + 0.5);
  const end = code.greaterThan(CARD_PART.end - 0.5);
  const albedo = side.select(cardColour(CARD.wall), cardColour(CARD.section));
  const normal = geometryNormal();
  const lit = cardLit(albedo, normal, sun, mood, side.or(end).select(float(1), float(0)));
  // Each open door's light on the card near it.
  const p = vec2(positionWorld.x, positionWorld.z);
  let spill: Node<"vec3"> = vec3(0, 0, 0);
  for (let index = 0; index < BEYOND_DOORWAYS.length; index++) {
    spill = spill.add(spillLight(mood, float(index), p, doorOpen(float(index), swing)));
  }
  material.colorNode = lit.add(albedo.mul(spill).mul(top.select(float(0.5), float(1))));
  material.positionNode = beyondPiecePosition(section);
  material.name = "grand-hall-first-floor-card";
  return material;
}

let cachedBeyondFloors: BufferGeometry | null = null;
let cachedBeyondSolids: BufferGeometry | null = null;
let cachedBeyondPools: BufferGeometry | null = null;

/** Shared beyond-the-doors geometry, built once per page (never disposed). */
export function hallBeyondGeometry(): { readonly floors: BufferGeometry; readonly solids: BufferGeometry; readonly pools: BufferGeometry } {
  cachedBeyondFloors ??= buildBeyondFloors();
  cachedBeyondSolids ??= buildBeyondSolids();
  cachedBeyondPools ??= buildBeyondPools();
  return { floors: cachedBeyondFloors, solids: cachedBeyondSolids, pools: cachedBeyondPools };
}

/** Builds the shared beyond-the-doors geometry one mesh per yield step. */
export function* hallBeyondGeometrySteps(): Generator<void, void, void> {
  if (cachedBeyondFloors === null) { cachedBeyondFloors = buildBeyondFloors(); yield; }
  if (cachedBeyondSolids === null) { cachedBeyondSolids = buildBeyondSolids(); yield; }
  if (cachedBeyondPools === null) { cachedBeyondPools = buildBeyondPools(); yield; }
}

export function isHallBeyondGeometryReady(): boolean {
  return cachedBeyondFloors !== null && cachedBeyondSolids !== null && cachedBeyondPools !== null;
}
