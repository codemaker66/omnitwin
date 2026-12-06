// ---------------------------------------------------------------------------
// What light does on the Grand Hall's varnished floor (T-776)
//
// A polished floor is read by what it reflects. Facing five tall windows, the
// real boards carry each window's soft image, drawn out towards whoever looks
// along them and broken board by board; under the chandeliers they carry a
// warm gleam. The room's captured reflections (hall-capture.ts) cannot give
// that: they are taken from one point, so nothing in them lies where it would
// on the floor, and the glass in them is no brighter than a photograph.
//
// So the windows and the chandeliers are mirrored here by measurement. For
// each fragment the eye's ray is reflected in its board and followed to the
// window wall's plane, where the windows' own outlines (hall-spec.ts) say how
// much sky it meets; and past each chandelier, by how far it misses. The
// image spreads with the varnish's roughness and the ray's length, as a rough
// mirror's does, and takes the varnish's Fresnel reflectance, so it
// strengthens towards a glancing view. No extra pass and no texture: about
// 370 scalar operations a fragment, counted from its graph (five windows and
// five fittings, unrolled; five exponentials, three square roots and a power
// among them), on either renderer.
//
// Nothing here is a light: the floor's diffuse light stays the hall's bake.
// The strengths are those the founder chose on 29 November 2026 from frames
// of the floor before and after, in daylight, and the look he accepted on
// 1 December. As the day goes the windows' image fades as the square of the
// daylight's strength, so at dusk and by candlelight a dark window barely
// shows in the floor. The windows' image is capped at FLOOR_SKY_CAP; the
// chandeliers' gleam is bounded by the fittings' glow (LAMP_RADIANCE).
//
// Each window is taken at its opening's face outline in the window wall's
// plane, not at the glass 0.57 to 0.90 m behind it, and nothing stands in its
// way: no reveal's parallax as the eye moves along the wall, and no furniture
// hiding the image. That is the look accepted. The outline is clipped at the
// window wall's live cut, as the wall is: in Plan, glass the section has cut
// away is not mirrored. An orthographic camera (the plan's thumbnail,
// lib/ortho-capture.ts) sees every fragment from one direction, a parallel
// view (floorParallel): looking straight down, it mirrors no window.
//
// floorSheenAt is the same rule on the CPU, for the tests, as sideWeight is
// for the cutaway (hall-materials.ts). A change to one is a change to both.
// ---------------------------------------------------------------------------

import { Vector3 } from "three";
import { cameraPosition, clamp, dot, exp, float, max, min, normalize, positionWorld, pow, reflect, renderGroup, select, smoothstep, sqrt, uniform, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";
import { HALL_MOODS } from "./hall-mood.js";
import { HALL_CHANDELIERS, HALL_HALF_LENGTH, HALL_HALF_WIDTH, HALL_OPENINGS, isWindow, type HallOpening } from "./hall-spec.js";

/** What a clear varnish reflects of a ray straight down at it (an index of about 1.5). */
export const VARNISH_F0 = 0.04;
/** How far a board's face leans from level across its width at most, as a slope (about 0.6 of a degree). */
export const BOARD_LEAN = 0.011;
/** How much further its two edges lean than its middle: a board cups as it dries. */
export const BOARD_CUP = 0.014;
/** The mirror image's spread, metres a metre of ray, at a roughness of 1 (it goes with the roughness squared). */
export const LOBE_SPREAD = 1.15;
/** The least spread: a board is never optically flat. */
export const LOBE_FLOOR = 0.006;
/** How much longer than wide the image is drawn for a glancing eye (a rough mirror stretches it along the sight). */
export const LOBE_STRETCH = 1.6;
/** The share of each window's outline that is glass and not curtain or bar. */
export const GLASS_SHARE = 0.72;
/** A fitting's lamps as a glowing body: its brightness against the chandeliers' light on the room. */
export const LAMP_RADIANCE = 2.6;
/** The lamps hang this far under a fitting's centre (HallLightRig.tsx puts its light there). */
export const LAMP_DROP = 0.2;

/** The sky seen in the windows against the daylight the room is lit by, in full day. */
export const FLOOR_SKY = 7;
/** Full day's daylight strength, the Daylight mood's: weaker, the windows' image fades as the square of it. */
export const FLOOR_SKY_DAYLIGHT = HALL_MOODS.daylight.daylightIntensity;
/** The windows' image never adds more than this to the floor, however glancing the eye: a sheen, not a glare. */
export const FLOOR_SKY_CAP = 0.42;

/** The windows the floor mirrors: on the window wall, z = -HALL_HALF_WIDTH. */
const WINDOWS: readonly HallOpening[] = HALL_OPENINGS.filter(isWindow);

/**
 * 1 while an orthographic camera draws the floor, 0 while a perspective one
 * does: set for each render from that render's own camera, as three sets
 * cameraPosition, so one material serves both. (A choice made as the shader
 * is built would not do: three keeps one program for both kinds of camera.)
 */
export const floorParallel = uniform(0).setName("floorParallel").setGroup(renderGroup)
  .onRenderUpdate(({ camera }) => (camera !== null && "isOrthographicCamera" in camera && camera.isOrthographicCamera === true ? 1 : 0));

/** Toward an orthographic camera's viewer: its +z axis in the world, set with floorParallel. */
export const floorParallelBack = uniform(new Vector3(0, 1, 0)).setName("floorParallelBack").setGroup(renderGroup)
  .onRenderUpdate(({ camera }, self) => {
    if (camera !== null) self.value.setFromMatrixColumn(camera.matrixWorld, 2).normalize();
    return undefined;
  });

export interface FloorSheenInputs {
  /** The varnish's roughness at the fragment. */
  readonly roughness: Node<"float">;
  /** Two numbers in [0, 1) that are the board's own, and the fragment's place across the board, 0 to 1. */
  readonly board: Node<"float">;
  readonly boardB: Node<"float">;
  readonly across: Node<"float">;
  /** 1 where single boards can be told apart, 0 where they are smaller than a pixel. */
  readonly detail: Node<"float">;
  /** The daylight and the chandeliers' light, each a colour at its strength under the mood. */
  readonly daylight: Node<"vec3">;
  readonly chandelier: Node<"vec3">;
  /** The daylight's strength alone (the mood's daylightIntensity). */
  readonly daylightStrength: Node<"float">;
  /** 1 where the chandeliers are put away (Plan, the overview from high up), or null where they never are. */
  readonly chandeliersAway: Node<"float"> | null;
  /** The window wall's live cut (HallSectionUniforms' first): the windows' outlines are clipped at it; null, never cut. */
  readonly windowCut: Node<"float"> | null;
}

/** The share of the span x - blur .. x + blur that lies between `low` and `high`. */
function overlap(x: Node<"float">, low: Node<"float">, high: Node<"float">, blur: Node<"float">): Node<"float"> {
  return clamp(min(x.add(blur), high).sub(max(x.sub(blur), low)).div(blur.mul(2)), 0, 1);
}

/** The windows' and the chandeliers' images in the varnish at the fragment, in linear light. */
export function floorSheen(inputs: FloorSheenInputs): Node<"vec3"> {
  const { roughness } = inputs;
  const p = positionWorld;
  // Toward the eye: from the fragment to a perspective camera, or an orthographic camera's one direction.
  const toEye = select(floorParallel.greaterThan(0.5), floorParallelBack, normalize(cameraPosition.sub(p)));

  // Each board lies a little off level and is a little cupped: where boards are too small to tell apart, flat.
  const lean = inputs.board.sub(0.5).mul(2 * BOARD_LEAN).add(inputs.across.sub(0.5).mul(BOARD_CUP)).mul(inputs.detail);
  const pitch = inputs.boardB.sub(0.5).mul(BOARD_LEAN * 0.6).mul(inputs.detail);
  const normal = normalize(vec3(pitch, 1, lean));
  const facing = clamp(dot(normal, toEye), 0.02, 1);
  const ray = reflect(toEye.negate(), normal);
  const fresnel = pow(float(1).sub(facing), 5).mul(1 - VARNISH_F0).add(VARNISH_F0);
  const lobe = roughness.mul(roughness).mul(LOBE_SPREAD).add(LOBE_FLOOR);
  const stretch = float(1).sub(facing).mul(LOBE_STRETCH).add(1);

  // The windows: the ray followed to the window wall's plane (z = -HALL_HALF_WIDTH), if it heads that way.
  const heading = min(ray.z, -0.02);
  const reach = p.z.add(HALL_HALF_WIDTH).div(heading.negate());
  const hit = p.add(ray.mul(reach));
  const u = hit.x.add(HALL_HALF_LENGTH);
  const blurAcross = max(lobe.mul(reach), 0.03);
  const blurUp = blurAcross.mul(stretch);
  let sky: Node<"float"> = float(0);
  for (const opening of WINDOWS) {
    const half = opening.width / 2;
    const fromCentre = u.sub(opening.centre);
    // An arched window's head is a semicircle over where it springs; a cut wall shows its glass up to the cut.
    const arch = opening.kind === "arched-window"
      ? sqrt(max(float(half * half).sub(fromCentre.mul(fromCentre)), 0)).add(opening.head)
      : float(opening.head);
    const head = inputs.windowCut === null ? arch : min(arch, inputs.windowCut);
    const across = overlap(u, float(opening.centre - half), float(opening.centre + half), blurAcross);
    const up = overlap(hit.y, float(opening.sill), head, blurUp);
    sky = sky.add(across.mul(up));
  }
  const towards = float(1).sub(smoothstep(-0.14, -0.02, ray.z));
  // The sky as bright against the room as the day is: by the square of the daylight's strength.
  const strength = inputs.daylightStrength.mul(FLOOR_SKY / FLOOR_SKY_DAYLIGHT);
  const windows = inputs.daylight.mul(strength).mul(sky.mul(towards).mul(fresnel).mul(GLASS_SHARE));
  // A sheen, not a glare: the image eases toward its cap as the eye comes down to a glancing view.
  const level = max(max(windows.r, windows.g), windows.b);
  const capped = windows.div(level.div(FLOOR_SKY_CAP).add(1));

  // The chandeliers: each fitting's lamps as a soft glowing body, by how far the ray passes from it.
  let lamps: Node<"float"> = float(0);
  for (const fitting of HALL_CHANDELIERS) {
    const to = vec3(fitting.position[0], fitting.position[1] - LAMP_DROP, fitting.position[2]).sub(p);
    const along = max(dot(to, ray), 0);
    const off = max(dot(to, to).sub(along.mul(along)), 0);
    const blur = lobe.mul(along);
    const size = blur.mul(blur).mul(stretch).add(fitting.glowRadius * fitting.glowRadius);
    lamps = lamps.add(exp(off.div(size).negate()).mul(float(fitting.glowRadius * fitting.glowRadius).div(size)));
  }
  const hung = inputs.chandeliersAway === null ? lamps : lamps.mul(float(1).sub(inputs.chandeliersAway));
  const gleam = inputs.chandelier.mul(hung.mul(fresnel).mul(LAMP_RADIANCE));

  return capped.add(gleam);
}

type V3 = readonly [number, number, number];

/** One fragment of the floor for floorSheenAt: the inputs floorSheen reads from the scene, as numbers. */
export interface FloorSheenProbe {
  /** The fragment's place on the floor (y 0) and the eye's. */
  readonly at: V3;
  readonly eye: V3;
  readonly roughness: number;
  /** The board's two numbers and the place across it; with detail 0 (the default) the board lies flat. */
  readonly board?: number;
  readonly boardB?: number;
  readonly across?: number;
  readonly detail?: number;
  readonly daylight: V3;
  readonly daylightStrength: number;
  readonly chandelier: V3;
  /** 1 where the chandeliers are put away. */
  readonly chandeliersAway: number;
  /** For an orthographic camera: toward its viewer, the one direction it sees every fragment from (floorParallelBack). */
  readonly parallel?: V3;
  /** The window wall's live cut; by default never cut. */
  readonly windowCut?: number;
}

export interface FloorSheenSeen {
  /** The windows' image before its cap, and after it. */
  readonly windowsUncapped: V3;
  readonly windows: V3;
  /** The chandeliers' gleam. */
  readonly gleam: V3;
  /** How much of a window the reflected ray meets, summed over the windows (0 to about 1). */
  readonly sky: number;
  readonly fresnel: number;
}

const clampN = (x: number, low: number, high: number): number => Math.min(high, Math.max(low, x));
const smoothstepN = (edge0: number, edge1: number, x: number): number => {
  const t = clampN((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};
const overlapN = (x: number, low: number, high: number, blur: number): number => clampN((Math.min(x + blur, high) - Math.max(x - blur, low)) / (blur * 2), 0, 1);
const dotN = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const normalizeN = (a: V3): V3 => {
  const length = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / length, a[1] / length, a[2] / length];
};
const scaleN = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];

/** floorSheen on the CPU: the same rule, for one fragment. */
export function floorSheenAt(probe: FloorSheenProbe): FloorSheenSeen {
  const p = probe.at;
  const toEye = probe.parallel === undefined ? normalizeN([probe.eye[0] - p[0], probe.eye[1] - p[1], probe.eye[2] - p[2]]) : normalizeN(probe.parallel);
  const windowCut = probe.windowCut ?? Number.POSITIVE_INFINITY;
  const detail = probe.detail ?? 0;
  const lean = ((probe.board ?? 0.5) - 0.5) * 2 * BOARD_LEAN * detail + ((probe.across ?? 0.5) - 0.5) * BOARD_CUP * detail;
  const pitch = ((probe.boardB ?? 0.5) - 0.5) * BOARD_LEAN * 0.6 * detail;
  const normal = normalizeN([pitch, 1, lean]);
  const facing = clampN(dotN(normal, toEye), 0.02, 1);
  // reflect(I, N) = I - 2 dot(N, I) N, with I the ray from the eye.
  const incoming = scaleN(toEye, -1);
  const twice = 2 * dotN(normal, incoming);
  const ray: V3 = [incoming[0] - twice * normal[0], incoming[1] - twice * normal[1], incoming[2] - twice * normal[2]];
  const fresnel = (1 - facing) ** 5 * (1 - VARNISH_F0) + VARNISH_F0;
  const lobe = probe.roughness * probe.roughness * LOBE_SPREAD + LOBE_FLOOR;
  const stretch = (1 - facing) * LOBE_STRETCH + 1;

  const heading = Math.min(ray[2], -0.02);
  const reach = (p[2] + HALL_HALF_WIDTH) / -heading;
  const hit: V3 = [p[0] + ray[0] * reach, p[1] + ray[1] * reach, p[2] + ray[2] * reach];
  const u = hit[0] + HALL_HALF_LENGTH;
  const blurAcross = Math.max(lobe * reach, 0.03);
  const blurUp = blurAcross * stretch;
  let sky = 0;
  for (const opening of WINDOWS) {
    const half = opening.width / 2;
    const fromCentre = u - opening.centre;
    const arch = opening.kind === "arched-window" ? Math.sqrt(Math.max(half * half - fromCentre * fromCentre, 0)) + opening.head : opening.head;
    const head = Math.min(arch, windowCut);
    sky += overlapN(u, opening.centre - half, opening.centre + half, blurAcross) * overlapN(hit[1], opening.sill, head, blurUp);
  }
  const towards = 1 - smoothstepN(-0.14, -0.02, ray[2]);
  const strength = probe.daylightStrength * (FLOOR_SKY / FLOOR_SKY_DAYLIGHT);
  const windowsUncapped = scaleN(probe.daylight, strength * sky * towards * fresnel * GLASS_SHARE);
  const level = Math.max(windowsUncapped[0], windowsUncapped[1], windowsUncapped[2]);
  const windows = scaleN(windowsUncapped, 1 / (level / FLOOR_SKY_CAP + 1));

  let lamps = 0;
  for (const fitting of HALL_CHANDELIERS) {
    const to: V3 = [fitting.position[0] - p[0], fitting.position[1] - LAMP_DROP - p[1], fitting.position[2] - p[2]];
    const along = Math.max(dotN(to, ray), 0);
    const off = Math.max(dotN(to, to) - along * along, 0);
    const blur = lobe * along;
    const size = blur * blur * stretch + fitting.glowRadius * fitting.glowRadius;
    lamps += Math.exp(-off / size) * ((fitting.glowRadius * fitting.glowRadius) / size);
  }
  const gleam = scaleN(probe.chandelier, lamps * (1 - probe.chandeliersAway) * fresnel * LAMP_RADIANCE);
  return { windowsUncapped, windows, gleam, sky, fresnel };
}
