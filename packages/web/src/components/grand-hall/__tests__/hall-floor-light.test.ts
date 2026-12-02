import { describe, expect, it } from "vitest";
import { OrthographicCamera, PerspectiveCamera, Vector3 } from "three";
import { cameraPosition, positionWorld, uniform } from "three/tsl";
import { NodeFrame } from "three/webgpu";
import {
  BOARD_CUP, BOARD_LEAN, FLOOR_SKY, FLOOR_SKY_CAP, FLOOR_SKY_DAYLIGHT, GLASS_SHARE, LAMP_DROP, LOBE_FLOOR, LOBE_SPREAD, LOBE_STRETCH, VARNISH_F0,
  floorParallel, floorParallelBack, floorSheen, floorSheenAt, type FloorSheenProbe, type FloorSheenSeen,
} from "../hall-floor-light.js";
import { PLAN_FLOOR_ROUGHNESS } from "../hall-floor.js";
import { HALL_MOODS } from "../hall-mood.js";
import { HALL_CHANDELIERS, HALL_HALF_LENGTH, HALL_HALF_WIDTH, HALL_OPENINGS, isWindow, type HallOpening } from "../hall-spec.js";
import { compileTsl, countOperations } from "../../../test/tsl-eval.js";

type V3 = readonly [number, number, number];

/** The stage's camera at a maximised full-HD window, where it stands highest, and on the flattest canvases (hall-stage.ts; as the build put it, 30 Nov 2026). */
const STAGE_EYE: V3 = [0, 10.667, 21.884];
const HIGH_STAGE_EYE: V3 = [0, 12.703, 25.051];
const FLAT_STAGE_EYE: V3 = [0, 9.271, 19.713];
/** Eyes on a walk, and lower still, toward the windows: the most glancing views of the floor. */
const LOW_EYES: readonly V3[] = [[0, 1.6, 4.5], [-6, 1.6, 3], [6, 0.4, 4], [0, 0.25, 5]];
/** A walk's eye across the room, and Plan's (HallViewDirector.tsx). */
const WALK_EYE: V3 = [-3, 1.6, 2];
const PLAN_EYE: V3 = [0, 21.5, 2.3];
/** The satin varnish's roughness where it is polished (hall-floor.ts). */
const SATIN = 0.3;

/** The floor's light at `point` seen from `eye`, under daylight of `strength` (white, so its colour is its strength). */
function seen(eye: V3, point: V3, strength = FLOOR_SKY_DAYLIGHT, chandeliersAway = 0): FloorSheenSeen {
  return floorSheenAt({ at: point, eye, roughness: SATIN, daylight: [strength, strength, strength], daylightStrength: strength, chandelier: [1, 1, 1], chandeliersAway });
}

/** A probe in full day, white light, the chandeliers away unless a case says otherwise. */
function look(probe: Partial<FloorSheenProbe> & Pick<FloorSheenProbe, "at" | "eye">): FloorSheenSeen {
  const day = FLOOR_SKY_DAYLIGHT;
  return floorSheenAt({ roughness: SATIN, daylight: [day, day, day], daylightStrength: day, chandelier: [0, 0, 0], chandeliersAway: 1, ...probe });
}

const WINDOWS: readonly HallOpening[] = HALL_OPENINGS.filter(isWindow).sort((a, b) => a.centre - b.centre);

function windowOf(kind: HallOpening["kind"]): HallOpening {
  const found = WINDOWS.find((one) => one.kind === kind);
  if (found === undefined) throw new Error(`no ${kind} on the window wall`);
  return found;
}

/**
 * The floor point `back` metres out from the window wall, and the eye, from
 * which a level board's reflected ray meets the window wall at `u` along it
 * (from its end at x = -HALL_HALF_LENGTH) and `y` up: a mirror's eye stands
 * where the ray's image does, as high as the point it meets.
 */
function aimed(u: number, y: number, back: number): { readonly at: V3; readonly eye: V3 } {
  const hit: V3 = [u - HALL_HALF_LENGTH, y, -HALL_HALF_WIDTH];
  const at: V3 = [hit[0], 0, hit[2] + back];
  return { at, eye: [2 * at[0] - hit[0], hit[1], 2 * at[2] - hit[2]] };
}

describe("the windows in the varnish", () => {
  // From the stage the reflected ray meets the window wall about 2 m up off this line of the floor, inside every
  // window's height (sills 0.9 m, heads 3.3 m and more).
  const z = -1;
  /** The floor point whose reflected ray meets the window wall at x: the ray keeps the eye's heading across the floor. */
  const floorX = (x: number): number => (x * (STAGE_EYE[2] - z)) / (STAGE_EYE[2] + HALL_HALF_WIDTH);
  const onWall = (u: number): number => u - HALL_HALF_LENGTH;

  it("mirrors each of the five windows in the floor before it, seen from the stage, and none of the piers between them", () => {
    expect(WINDOWS.length).toBe(5);
    for (const window of WINDOWS) expect(seen(STAGE_EYE, [floorX(onWall(window.centre)), 0, z]).sky).toBeGreaterThan(0.6);
    for (let k = 0; k + 1 < WINDOWS.length; k++) {
      const left = WINDOWS[k];
      const right = WINDOWS[k + 1];
      if (left === undefined || right === undefined) continue;
      const pier = (left.centre + left.width / 2 + right.centre - right.width / 2) / 2;
      expect(seen(STAGE_EYE, [floorX(onWall(pier)), 0, z]).sky).toBeLessThan(0.15);
    }
  });

  it("never adds more than its cap to the floor, however glancing the eye and however bright the day", () => {
    let most = 0;
    let images = 0;
    for (const eye of [STAGE_EYE, HIGH_STAGE_EYE, FLAT_STAGE_EYE, ...LOW_EYES]) {
      for (let x = -10; x <= 10; x += 0.5) {
        for (let depth = -5; depth <= 5; depth += 0.5) {
          const { windows, windowsUncapped } = seen(eye, [x, 0, depth], 2 * FLOOR_SKY_DAYLIGHT);
          most = Math.max(most, ...windows);
          if (Math.max(...windowsUncapped) > 0.05) images += 1;
        }
      }
    }
    // There are images to cap, and none passes the cap: a sheen, never a glare.
    expect(images).toBeGreaterThan(100);
    expect(most).toBeLessThan(FLOOR_SKY_CAP);
  });

  it("fades the windows' image as the square of the daylight's strength, so a dusk window barely shows", () => {
    const point: V3 = [0, 0, z];
    const day = seen(STAGE_EYE, point);
    expect(day.windowsUncapped[0]).toBeGreaterThan(0.05);
    for (const mood of ["evening", "candlelight"] as const) {
      const strength = HALL_MOODS[mood].daylightIntensity;
      expect(seen(STAGE_EYE, point, strength).windowsUncapped[0] / day.windowsUncapped[0]).toBeCloseTo((strength / FLOOR_SKY_DAYLIGHT) ** 2, 9);
    }
    // As drawn, after the cap: at dusk under a fifth of the day's image, by candlelight under a twentieth.
    expect(seen(STAGE_EYE, point, HALL_MOODS.evening.daylightIntensity).windows[0]).toBeLessThan(day.windows[0] / 5);
    expect(seen(STAGE_EYE, point, HALL_MOODS.candlelight.daylightIntensity).windows[0]).toBeLessThan(day.windows[0] / 20);
  });

  it("strengthens toward a glancing view, as a varnish does", () => {
    const point: V3 = [0, 0, z];
    const fromTheStage = seen(STAGE_EYE, point).fresnel;
    for (const eye of LOW_EYES) expect(seen(eye, point).fresnel).toBeGreaterThan(fromTheStage);
    // Straight down the varnish reflects only its own four per cent.
    expect(seen([0, 5, z], point).fresnel).toBeCloseTo(VARNISH_F0, 6);
  });
});

describe("the chandeliers in the varnish", () => {
  it("carries a chandelier's gleam where its image falls, and puts it away with the chandeliers", () => {
    const fitting = HALL_CHANDELIERS.find((one) => one.id === "chandelier-end-window");
    expect(fitting).toBeDefined();
    if (fitting === undefined) return;
    // Where the stage's eye sees the fitting's lamps mirrored: the floor point on the line to their image below the floor.
    const lamp: V3 = [fitting.position[0], fitting.position[1] - LAMP_DROP, fitting.position[2]];
    const t = STAGE_EYE[1] / (STAGE_EYE[1] + lamp[1]);
    const image: V3 = [STAGE_EYE[0] + (lamp[0] - STAGE_EYE[0]) * t, 0, STAGE_EYE[2] + (lamp[2] - STAGE_EYE[2]) * t];
    const there = seen(STAGE_EYE, image).gleam[0];
    const aside = seen(STAGE_EYE, [image[0] - 3, 0, image[2]]).gleam[0];
    expect(there).toBeGreaterThan(0.01);
    expect(there).toBeGreaterThan(3 * aside);
    // In Plan, and in the overview from high up, the chandeliers are put away, and so is their gleam.
    expect(seen(STAGE_EYE, image, FLOOR_SKY_DAYLIGHT, 1).gleam).toEqual([0, 0, 0]);
  });
});

describe("the floor's light, as the founder chose it", () => {
  it("holds the strengths chosen on 29 November 2026, in full day", () => {
    expect(FLOOR_SKY).toBe(7);
    expect(FLOOR_SKY_CAP).toBe(0.42);
    // Full day is the Daylight mood's daylight: there the windows' image has FLOOR_SKY.
    expect(FLOOR_SKY_DAYLIGHT).toBe(HALL_MOODS.daylight.daylightIntensity);
  });
});

// #513's first review, FL2: each part of the rule its header states, pinned by a case of its own.
describe("each part of the rule, pinned (#513's review, FL2)", () => {
  it("draws an arched window's head as a semicircle over where it springs", () => {
    const arch = windowOf("arched-window");
    const half = arch.width / 2;
    const sky = (along: number, up: number): number => look({ ...aimed(arch.centre + along * half, arch.head + up * half, 0.6), roughness: 0 }).sky;
    // Under the crown, and under the arch's shoulder (0.8 of the half-width out it stands 0.6 of it over the springing).
    expect(sky(0, 0.7)).toBeCloseTo(1, 6);
    expect(sky(0.8, 0.5)).toBeCloseTo(1, 6);
    // Over the shoulder, beside the crown, is wall; and over the crown.
    expect(sky(0.8, 0.7)).toBe(0);
    expect(sky(0, 1.1)).toBe(0);
    // A sash window is square-headed.
    const sash = windowOf("window");
    expect(look({ ...aimed(sash.centre, sash.head - 0.2, 0.6), roughness: 0 }).sky).toBeCloseTo(1, 6);
    expect(look({ ...aimed(sash.centre, sash.head + 0.2, 0.6), roughness: 0 }).sky).toBe(0);
  });

  it("spreads each window's image with the ray's length and the varnish's roughness, never sharper than 3 cm", () => {
    // The outermost window's outer edge, half-way up: nothing beyond it, and its full height either side.
    const last = WINDOWS[WINDOWS.length - 1];
    if (last === undefined) throw new Error("no windows");
    const edge = last.centre + last.width / 2;
    const mid = (last.sill + last.head) / 2;
    /** How fast the image falls across the edge, per metre: one over twice its blur. */
    const slope = (back: number, roughness: number): number => {
      const sky = (du: number): number => look({ ...aimed(edge + du, mid, back), roughness }).sky;
      return (sky(-0.005) - sky(0.005)) / 0.01;
    };
    const reach = (back: number): number => Math.hypot(back, mid);
    const lobe = (roughness: number): number => roughness * roughness * LOBE_SPREAD + LOBE_FLOOR;
    // Each comparison's image stands whole a little inside the edge, and its blur keeps off the next window.
    for (const [back, roughness] of [[0.5, 0.1], [8, 0.1], [2, 0.2], [0.05, 0]] as const) {
      expect(look({ ...aimed(edge - 0.3, mid, back), roughness }).sky, `${String(back)} m out, roughness ${String(roughness)}`).toBeCloseTo(1, 6);
    }
    // A long ray blurs the image as much more as it is longer (8 m out against 0.5 m: about three and a half times).
    expect(slope(0.5, 0.1) / slope(8, 0.1) / (reach(8) / reach(0.5))).toBeCloseTo(1, 2);
    expect(slope(8, 0.1) * 2 * lobe(0.1) * reach(8)).toBeCloseTo(1, 2);
    // A rougher varnish, as its roughness squared (with a floor of LOBE_FLOOR).
    expect(slope(2, 0.1) / slope(2, 0.2) / (lobe(0.2) / lobe(0.1))).toBeCloseTo(1, 2);
    // And a short ray off a mirror-flat board is still 3 cm soft.
    expect(slope(0.05, 0) * 2 * 0.03).toBeCloseTo(1, 2);
  });

  it("hangs a fitting's lamps LAMP_DROP under its centre: the gleam peaks at their image, not the centre's", () => {
    const fitting = HALL_CHANDELIERS.find((one) => one.id === "chandelier-end-window");
    if (fitting === undefined) throw new Error("no fitting");
    const imageOf = (height: number): V3 => {
      const t = STAGE_EYE[1] / (STAGE_EYE[1] + height);
      return [STAGE_EYE[0] + (fitting.position[0] - STAGE_EYE[0]) * t, 0, STAGE_EYE[2] + (fitting.position[2] - STAGE_EYE[2]) * t];
    };
    // Where HallLightRig.tsx hangs each fitting's light.
    expect(LAMP_DROP).toBe(0.2);
    const lamps = imageOf(fitting.position[1] - LAMP_DROP);
    const centre = imageOf(fitting.position[1]);
    const apart = Math.hypot(lamps[0] - centre[0], lamps[2] - centre[2]);
    expect(apart).toBeGreaterThan(0.1);
    const gleam = (at: V3): number => look({ at, eye: STAGE_EYE, roughness: 0, chandelier: [1, 1, 1], chandeliersAway: 0 }).gleam[0];
    const toward = (k: number): V3 => [lamps[0] + ((centre[0] - lamps[0]) * k) / apart, 0, lamps[2] + ((centre[2] - lamps[2]) * k) / apart];
    // Along the line through both images the gleam peaks at the lamps' (within a few centimetres: the varnish's Fresnel
    // and the other fittings' glow lean on it a little), well clear of the centre's.
    expect(gleam(lamps)).toBeGreaterThan(gleam(centre));
    let peak = 0;
    let brightest = 0;
    for (let k = -0.1; k <= apart + 0.1; k += 0.005) {
      const value = gleam(toward(k));
      if (value > brightest) {
        brightest = value;
        peak = k;
      }
    }
    expect(Math.abs(peak)).toBeLessThan(0.05);
    expect(apart - peak).toBeGreaterThan(0.15);
  });

  it("lets the windows' image go as the ray turns along the window wall, and gives nothing to a ray heading away", () => {
    const window = windowOf("arched-window");
    const y = (window.sill + window.head) / 2;
    /** A ray from the floor meeting the window's middle with `rayZ` its heading into the wall. */
    const through = (rayZ: number): FloorSheenSeen => look({ ...aimed(window.centre, y, (-rayZ * y) / Math.sqrt(1 - rayZ * rayZ)), roughness: 0 });
    const towards = (one: FloorSheenSeen): number => one.windowsUncapped[0] / (FLOOR_SKY_DAYLIGHT * FLOOR_SKY * one.sky * one.fresnel * GLASS_SHARE);
    expect(through(-0.3).sky).toBeCloseTo(1, 6);
    expect(towards(through(-0.3))).toBeCloseTo(1, 9);
    // Turning along the wall it fades: half way through at a heading of -0.08, to 0.15625 at -0.05 (smoothstep -0.14 to -0.02).
    expect(towards(through(-0.08))).toBeCloseTo(0.5, 9);
    expect(towards(through(-0.05))).toBeCloseTo(0.15625, 9);
    // At -0.015 it is gone, though the ray still meets the glass.
    expect(through(-0.015).sky).toBeCloseTo(1, 6);
    expect(through(-0.015).windowsUncapped).toEqual([0, 0, 0]);
    // A ray heading away from the window wall gives exactly nothing, and every value stays finite.
    const away = look({ at: [0, 0, 0], eye: [0, 2.86, -0.9], roughness: SATIN });
    expect(away.windowsUncapped).toEqual([0, 0, 0]);
    expect([away.sky, away.fresnel, ...away.windows, ...away.gleam].every(Number.isFinite)).toBe(true);
  });

  it("keeps every value finite where the ray never reaches the window wall: a fragment at the eye's own depth, and under the eye", () => {
    for (const eye of [STAGE_EYE, HIGH_STAGE_EYE, ...LOW_EYES, WALK_EYE, PLAN_EYE]) {
      for (const at of [[eye[0] + 1.5, 0, eye[2]], [eye[0], 0, eye[2]]] as const) {
        const one = look({ at, eye, chandelier: [1, 1, 1], chandeliersAway: 0 });
        expect([one.sky, one.fresnel, ...one.windows, ...one.windowsUncapped, ...one.gleam].every(Number.isFinite), JSON.stringify({ at, eye })).toBe(true);
        expect(one.windowsUncapped).toEqual([0, 0, 0]);
      }
    }
  });

  it("leans and cups each board by what a mirror tilted so much shows, and lays boards flat where they are smaller than a pixel", () => {
    const window = windowOf("arched-window");
    // The level board's ray meets the window's sill: half of the image's soft lower edge.
    const base: FloorSheenProbe = { ...aimed(window.centre, window.sill, 2), roughness: 0.1, daylight: [1, 1, 1], daylightStrength: FLOOR_SKY_DAYLIGHT, chandelier: [0, 0, 0], chandeliersAway: 1 };
    const sky = (board: number, boardB: number, across: number, detail: number): number => floorSheenAt({ ...base, board, boardB, across, detail }).sky;
    // Where boards are smaller than a pixel, or a board lies level (its numbers and the middle of it 0.5): the level floor.
    expect(floorSheenAt({ ...base, detail: 1, board: 0.5, boardB: 0.5, across: 0.5 })).toEqual(floorSheenAt({ ...base, detail: 0 }));
    expect(floorSheenAt({ ...base, detail: 0, board: 1, boardB: 0.2, across: 0.9 })).toEqual(floorSheenAt(base));
    const level = sky(0.5, 0.5, 0.5, 1);
    expect(level).toBeCloseTo(0.5, 6);
    // Worked apart from the rule: a board whose face rises `lean` along z mirrors the ray up or down the wall.
    const mirror = (lean: number): { readonly height: number; readonly blurUp: number } => {
      const length = Math.hypot(1, lean);
      const n: V3 = [0, 1 / length, lean / length];
      const e = base.eye;
      const p = base.at;
      const toward: V3 = [e[0] - p[0], e[1] - p[1], e[2] - p[2]];
      const span = Math.hypot(...toward);
      const te: V3 = [toward[0] / span, toward[1] / span, toward[2] / span];
      const along = n[0] * te[0] + n[1] * te[1] + n[2] * te[2];
      const ray: V3 = [2 * along * n[0] - te[0], 2 * along * n[1] - te[1], 2 * along * n[2] - te[2]];
      const reach = (p[2] + HALL_HALF_WIDTH) / -ray[2];
      const blurUp = Math.max((0.1 * 0.1 * LOBE_SPREAD + LOBE_FLOOR) * reach, 0.03) * ((1 - Math.min(1, Math.max(0.02, along))) * LOBE_STRETCH + 1);
      return { height: p[1] + ray[1] * reach, blurUp };
    };
    const shifted = (lean: number): number => {
      const { height, blurUp } = mirror(lean);
      return Math.min(1, Math.max(0, (Math.min(height + blurUp, window.head) - Math.max(height - blurUp, window.sill)) / (2 * blurUp)));
    };
    expect(shifted(0)).toBeCloseTo(level, 9);
    // A board's own lean, BOARD_LEAN at most each way, and its cup, BOARD_CUP / 2 more at its edges than its middle.
    expect(sky(1, 0.5, 0.5, 1)).toBeCloseTo(shifted(BOARD_LEAN), 9);
    expect(sky(0, 0.5, 0.5, 1)).toBeCloseTo(shifted(-BOARD_LEAN), 9);
    expect(sky(0.5, 0.5, 1, 1)).toBeCloseTo(shifted(BOARD_CUP / 2), 9);
    expect(sky(1, 0.5, 0.5, 1) - level).toBeGreaterThan(0.1);
    // Bounded absolutely (#513's delta, GT4). On the wall 2 m out, boards of opposite extreme lean move the image's
    // edge by under 12 cm (about 10). At the satin varnish's roughness that is under 0.15 of the image (0.114 counted),
    // and with the cup as well under 0.25 (0.187).
    expect(mirror(BOARD_LEAN).height - mirror(-BOARD_LEAN).height).toBeGreaterThan(0.05);
    expect(mirror(BOARD_LEAN).height - mirror(-BOARD_LEAN).height).toBeLessThan(0.12);
    const satin = (board: number, across: number): number => floorSheenAt({ ...base, roughness: SATIN, board, boardB: 0.5, across, detail: 1 }).sky;
    expect(satin(1, 0.5) - satin(0, 0.5)).toBeGreaterThan(0.05);
    expect(satin(1, 0.5) - satin(0, 0.5)).toBeLessThan(0.15);
    expect(satin(1, 1) - satin(0, 0)).toBeLessThan(0.25);
  });

  it("keeps the chandeliers' gleam under a quarter of their light from any eye, in the brightest mood (#513's delta, GT4)", () => {
    // The gleam goes as the chandeliers' light, so the brightest mood bounds them all.
    const lamps = Math.max(...(["daylight", "evening", "candlelight"] as const).map((name) => HALL_MOODS[name].chandelierIntensity));
    const eyes: V3[] = [STAGE_EYE, HIGH_STAGE_EYE, FLAT_STAGE_EYE, ...LOW_EYES, WALK_EYE, PLAN_EYE];
    for (const y of [0.15, 0.3, 0.8, 1.6]) for (const x of [-10, -5, 0, 5, 10]) for (const z of [-5, 0, 5]) eyes.push([x, y, z]);
    let peak = 0;
    for (const eye of eyes) {
      for (let x = -10.5; x <= 10.5; x += 0.3) {
        for (let z = -5.25; z <= 5.25; z += 0.3) {
          for (const roughness of [0.2, SATIN]) {
            peak = Math.max(peak, floorSheenAt({ at: [x, 0, z], eye, roughness, daylight: [0, 0, 0], daylightStrength: 0, chandelier: [lamps, lamps, lamps], chandeliersAway: 0 }).gleam[0]);
          }
        }
      }
    }
    // About a fifth of it at the brightest place found here (the review's finer models: 0.249); never a quarter.
    expect(peak).toBeGreaterThan(0.15);
    expect(peak).toBeLessThan(0.25);
  });
});

/** floorSheen's own graph, its inputs uniforms set for each fragment as the floor's material would, run in 32-bit floats. */
function sheenGraph(): (probe: FloorSheenProbe) => readonly number[] {
  const roughness = uniform(SATIN);
  const board = uniform(0.5);
  const boardB = uniform(0.5);
  const across = uniform(0.5);
  const detail = uniform(0);
  const daylight = uniform(new Vector3());
  const chandelier = uniform(new Vector3());
  const daylightStrength = uniform(0);
  const chandeliersAway = uniform(0);
  const windowCut = uniform(100);
  const graph = floorSheen({ roughness, board, boardB, across, detail, daylight, chandelier, daylightStrength, chandeliersAway, windowCut });
  let at: V3 = [0, 0, 0];
  let eye: V3 = [0, 1, 0];
  const run = compileTsl(graph, new Map([[positionWorld.id, () => at], [cameraPosition.id, () => eye]]));
  return (probe) => {
    at = probe.at;
    eye = probe.eye;
    roughness.value = probe.roughness;
    board.value = probe.board ?? 0.5;
    boardB.value = probe.boardB ?? 0.5;
    across.value = probe.across ?? 0.5;
    detail.value = probe.detail ?? 0;
    daylight.value.set(...probe.daylight);
    chandelier.value.set(...probe.chandelier);
    daylightStrength.value = probe.daylightStrength;
    chandeliersAway.value = probe.chandeliersAway;
    windowCut.value = probe.windowCut ?? 100;
    floorParallel.value = probe.parallel === undefined ? 0 : 1;
    if (probe.parallel !== undefined) floorParallelBack.value.set(...probe.parallel).normalize();
    const value = run({});
    if (typeof value !== "object") throw new Error("the sheen is not a colour");
    return value;
  };
}

/**
 * A deterministic spread of fragments: the named eyes (the stage's three,
 * walks and low ones, Plan's, two orbits by the walls) and two parallel
 * views; points over the floor; the three moods; the varnish's roughnesses;
 * level and leaning boards; the chandeliers drawn and away; the window wall
 * whole and cut; and the guard's own cases, at each eye's depth and under it.
 */
function fragments(): FloorSheenProbe[] {
  let seed = 0x2545f491;
  const next = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const eyes: readonly V3[] = [STAGE_EYE, HIGH_STAGE_EYE, FLAT_STAGE_EYE, ...LOW_EYES, WALK_EYE, PLAN_EYE, [8, 2.3, -3.5], [-9, 0.8, 4.6]];
  const moods = (["daylight", "evening", "candlelight"] as const).map((name) => HALL_MOODS[name]);
  const list: FloorSheenProbe[] = [];
  for (let i = 0; i < 3000; i++) {
    const mood = moods[i % 3] ?? HALL_MOODS.daylight;
    const eye = eyes[Math.floor(next() * eyes.length)] ?? STAGE_EYE;
    const day = mood.daylightIntensity;
    const lamps = mood.chandelierIntensity;
    // Half of them within 2.5 m of the window wall, where its images lie.
    const depth = i % 2 === 0 ? -HALL_HALF_WIDTH + next() * 2.5 : (next() * 2 - 1) * HALL_HALF_WIDTH;
    list.push({
      at: [(next() * 2 - 1) * HALL_HALF_LENGTH, 0, depth], eye,
      roughness: [0.2, 0.3, 0.5, PLAN_FLOOR_ROUGHNESS][i % 4] ?? SATIN,
      board: next(), boardB: next(), across: next(), detail: i % 5 === 0 ? 0 : 1,
      daylight: [day, day * 0.96, day * 0.9], daylightStrength: day, chandelier: [lamps, lamps * 0.8, lamps * 0.6],
      chandeliersAway: i % 7 === 0 ? 1 : 0, windowCut: [100, 100, 3.12, 1.92, 0.5][i % 5] ?? 100,
      ...(i % 11 === 0 ? { parallel: i % 22 === 0 ? [0, 1, 0] as const : [0.3, 1, 0.45] as const } : {}),
    });
  }
  for (const eye of eyes) {
    for (const at of [[eye[0] + 1.5, 0, eye[2]], [eye[0], 0, eye[2]]] as const) {
      list.push({ at, eye, roughness: SATIN, detail: 0, daylight: [1.25, 1.2, 1.1], daylightStrength: 1.25, chandelier: [1, 0.8, 0.6], chandeliersAway: 0 });
    }
    // Where each fitting's lamps are mirrored for this eye, and round it: the gleam at its brightest.
    for (const fitting of HALL_CHANDELIERS) {
      const t = eye[1] / (eye[1] + fitting.position[1] - LAMP_DROP);
      const image: V3 = [eye[0] + (fitting.position[0] - eye[0]) * t, 0, eye[2] + (fitting.position[2] - eye[2]) * t];
      for (const [dx, dz] of [[0, 0], [0.25, 0], [-0.25, 0], [0, 0.25], [0, -0.25]] as const) {
        list.push({
          at: [image[0] + dx, 0, image[2] + dz], eye, roughness: [0.2, 0.3, 0.5][list.length % 3] ?? SATIN, detail: list.length % 2, board: next(), boardB: next(), across: next(),
          daylight: [0.32, 0.3, 0.28], daylightStrength: 0.32, chandelier: [1.45, 1.16, 0.87], chandeliersAway: 0,
        });
      }
    }
  }
  return list;
}

describe("the floor's light as the GPU draws it (#513's review, FL1)", () => {
  it("runs floorSheen's own graph in 32-bit floats and finds floorSheenAt's light at every fragment", () => {
    const graph = sheenGraph();
    let differ = 0;
    let worst = 0;
    const examples: string[] = [];
    const parts = { images: 0, gleams: 0, leaning: 0, clipped: 0, parallel: 0 };
    for (const probe of fragments()) {
      const cpu = floorSheenAt(probe);
      const expected = [0, 1, 2].map((k) => (cpu.windows[k] ?? 0) + (cpu.gleam[k] ?? 0));
      const drawn = graph(probe);
      const off = Math.max(...expected.map((value, k) => Math.abs(value - (drawn[k] ?? Number.NaN))));
      if (!(off <= 2e-4)) {
        differ += 1;
        if (examples.length < 4) examples.push(`${JSON.stringify(probe)}: ${JSON.stringify(expected)} drawn ${JSON.stringify(drawn)}`);
      } else {
        worst = Math.max(worst, off);
      }
      if (Math.max(...cpu.windows) > 0.01) parts.images += 1;
      if (Math.max(...cpu.gleam) > 0.01) parts.gleams += 1;
      if ((probe.detail ?? 0) === 1 && Math.max(...cpu.windows) > 0.01) parts.leaning += 1;
      if (probe.parallel !== undefined) parts.parallel += 1;
      if (probe.windowCut !== undefined && Math.abs(cpu.sky - floorSheenAt({ ...probe, windowCut: 100 }).sky) > 0.05) parts.clipped += 1;
    }
    floorParallel.value = 0;
    expect({ differ, examples }).toEqual({ differ: 0, examples: [] });
    expect(worst).toBeLessThan(2e-4);
    // Every part of the rule is in play: images, gleams, leaning boards, cut walls and parallel views.
    const counted = JSON.stringify(parts);
    expect(parts.images, counted).toBeGreaterThan(300);
    expect(parts.gleams, counted).toBeGreaterThan(200);
    expect(parts.leaning, counted).toBeGreaterThan(200);
    expect(parts.clipped, counted).toBeGreaterThan(50);
    expect(parts.parallel, counted).toBeGreaterThan(200);
  });

  it("costs a few hundred operations a fragment, counted from its graph", () => {
    const probe = fragments()[0];
    if (probe === undefined) throw new Error("no fragment");
    const graph = floorSheen({
      roughness: uniform(SATIN), board: uniform(0.5), boardB: uniform(0.5), across: uniform(0.5), detail: uniform(1),
      daylight: uniform(new Vector3(1, 1, 1)), chandelier: uniform(new Vector3(1, 1, 1)), daylightStrength: uniform(1.25),
      chandeliersAway: uniform(0), windowCut: uniform(100),
    });
    const counts = countOperations(graph, new Map([[positionWorld.id, () => probe.at], [cameraPosition.id, () => probe.eye]]), {});
    const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
    // Five windows and five fittings, unrolled: 374 scalar operations counted on 1 December 2026 (the record gives
    // them by kind), pinned narrowly so a change to the shader's cost is seen (#513's delta, GT7).
    expect(total, JSON.stringify(Object.fromEntries(counts))).toBeGreaterThan(340);
    expect(total, JSON.stringify(Object.fromEntries(counts))).toBeLessThan(420);
  });
});

describe("the floor's light in Plan and in the plan's thumbnail (#513's review, FV5)", () => {
  it("mirrors no window for an orthographic camera looking straight down, where a camera 50 m up mirrored a band of them", () => {
    let perspective = 0;
    let parallel = 0;
    let leaning = 0;
    for (let x = -10; x <= 10; x += 0.5) {
      for (let z = -5.25; z <= 5; z += 0.05) {
        const at: V3 = [x, 0, z];
        perspective = Math.max(perspective, ...look({ at, eye: [0, 50, 0], roughness: PLAN_FLOOR_ROUGHNESS }).windows);
        parallel = Math.max(parallel, ...look({ at, eye: [0, 50, 0], parallel: [0, 1, 0], roughness: PLAN_FLOOR_ROUGHNESS }).windows);
        leaning = Math.max(leaning, ...look({ at, eye: [0, 50, 0], parallel: [0, 1, 0], roughness: PLAN_FLOOR_ROUGHNESS, detail: 1, board: 1, across: 1 }).windows);
      }
    }
    // The band the review saw along the window wall (up to 0.125 of the day's light), and none from straight above.
    expect(perspective).toBeGreaterThan(0.05);
    expect(parallel).toBe(0);
    // A board leaning its most each way mirrors no more than a trace.
    expect(leaning).toBeLessThan(0.02);
  });

  it("takes the kind of camera and its direction from each render's own camera", () => {
    const frame = new NodeFrame();
    const top = new OrthographicCamera(-12, 12, 6, -6, 0.1, 100);
    top.position.set(0, 50, 0);
    top.up.set(0, 0, -1);
    top.lookAt(0, 0, 0);
    top.updateMatrixWorld(true);
    frame.camera = top;
    floorParallel.update(frame);
    floorParallelBack.update(frame);
    expect(floorParallel.value).toBe(1);
    expect(floorParallelBack.value.toArray().map((v) => Math.round(v * 1e9) / 1e9 + 0)).toEqual([0, 1, 0]);
    const eye = new PerspectiveCamera(45, 2, 0.1, 100);
    eye.position.set(...STAGE_EYE);
    eye.updateMatrixWorld(true);
    frame.camera = eye;
    floorParallel.update(frame);
    expect(floorParallel.value).toBe(0);
  });

  it("is set once for each render, so two renders in one frame each take their own camera (#513's delta, GT2)", () => {
    const top = new OrthographicCamera(-12, 12, 6, -6, 0.1, 100);
    top.position.set(0, 50, 0);
    top.up.set(0, 0, -1);
    top.lookAt(0, 0, 0);
    top.updateMatrixWorld(true);
    const eye = new PerspectiveCamera(45, 2, 0.1, 100);
    eye.position.set(...STAGE_EYE);
    eye.lookAt(0, 0, 0);
    eye.updateMatrixWorld(true);
    // One frame: the plan's thumbnail drawn by its orthographic camera, then the view by its own, as three updates the
    // nodes of each render (NodeFrame.updateNode: a render's nodes once for each render id).
    const frame = new NodeFrame();
    frame.frameId = 41;
    frame.renderId = 7;
    frame.camera = top;
    frame.updateNode(floorParallel);
    frame.updateNode(floorParallelBack);
    expect(floorParallel.value).toBe(1);
    expect(floorParallelBack.value.toArray().map((v) => Math.round(v * 1e9) / 1e9 + 0)).toEqual([0, 1, 0]);
    frame.renderId = 8;
    frame.camera = eye;
    frame.updateNode(floorParallel);
    frame.updateNode(floorParallelBack);
    // The second render takes its own camera's kind and its own +z axis (toward the stage's eye), not the first's.
    const eyeBack = new Vector3().setFromMatrixColumn(eye.matrixWorld, 2).normalize();
    expect(eyeBack.distanceTo(new Vector3(0, 1, 0))).toBeGreaterThan(0.5);
    expect(floorParallel.value).toBe(0);
    expect(floorParallelBack.value.distanceTo(eyeBack)).toBeLessThan(1e-9);
    // Within one render it is set once: the same render asked again keeps its camera's values.
    frame.camera = top;
    frame.updateNode(floorParallel);
    frame.updateNode(floorParallelBack);
    expect(floorParallel.value).toBe(0);
    expect(floorParallelBack.value.distanceTo(eyeBack)).toBeLessThan(1e-9);
    floorParallel.value = 0;
    floorParallelBack.value.set(0, 1, 0);
  });

  it("clips each window at the window wall's cut, as the wall is: Plan's cut at 3.12 m mirrors no glass above it", () => {
    const arch = windowOf("arched-window");
    const high = { ...aimed(arch.centre, 4.2, 0.6), roughness: 0 };
    const low = { ...aimed(arch.centre, 2, 0.6), roughness: 0 };
    expect(look(high).sky).toBeCloseTo(1, 6);
    expect(look({ ...high, windowCut: 3.12 }).sky).toBe(0);
    expect(look({ ...low, windowCut: 3.12 }).sky).toBeCloseTo(1, 6);
    // A wall cut under its sills shows none of its windows.
    expect(look({ ...low, windowCut: 0.5 }).sky).toBe(0);
    // In Plan by day, the floor along the window wall loses what the glass above the cut gave it (the review: up to
    // 0.064 of the day's light), and nowhere gains.
    let brightest = 0;
    let lost = 0;
    let gained = 0;
    for (let x = -10; x <= 10; x += 0.25) {
      for (let z = -5.25; z <= 0; z += 0.05) {
        const whole = look({ at: [x, 0, z], eye: PLAN_EYE, roughness: PLAN_FLOOR_ROUGHNESS }).windows[0];
        const cut = look({ at: [x, 0, z], eye: PLAN_EYE, roughness: PLAN_FLOOR_ROUGHNESS, windowCut: 3.12 }).windows[0];
        brightest = Math.max(brightest, whole);
        lost = Math.max(lost, whole - cut);
        gained = Math.max(gained, cut - whole);
      }
    }
    expect(brightest).toBeGreaterThan(0.1);
    expect(lost).toBeGreaterThan(0.03);
    expect(gained).toBe(0);
  });
});
