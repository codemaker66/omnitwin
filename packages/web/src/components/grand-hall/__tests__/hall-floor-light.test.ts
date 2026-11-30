import { describe, expect, it } from "vitest";
import { FLOOR_SKY, FLOOR_SKY_CAP, FLOOR_SKY_DAYLIGHT, LAMP_DROP, VARNISH_F0, floorSheenAt, type FloorSheenSeen } from "../hall-floor-light.js";
import { HALL_MOODS } from "../hall-mood.js";
import { HALL_CHANDELIERS, HALL_HALF_LENGTH, HALL_HALF_WIDTH, HALL_OPENINGS, isWindow, type HallOpening } from "../hall-spec.js";

type V3 = readonly [number, number, number];

/** The stage's camera at a maximised full-HD window, where it stands highest, and on the flattest canvases (hall-stage.ts; as the build put it, 30 Nov 2026). */
const STAGE_EYE: V3 = [0, 10.667, 21.884];
const HIGH_STAGE_EYE: V3 = [0, 12.703, 25.051];
const FLAT_STAGE_EYE: V3 = [0, 9.271, 19.713];
/** Eyes on a walk, and lower still, toward the windows: the most glancing views of the floor. */
const LOW_EYES: readonly V3[] = [[0, 1.6, 4.5], [-6, 1.6, 3], [6, 0.4, 4], [0, 0.25, 5]];
/** The satin varnish's roughness where it is polished (hall-floor.ts). */
const SATIN = 0.3;

/** The floor's light at `point` seen from `eye`, under daylight of `strength` (white, so its colour is its strength). */
function seen(eye: V3, point: V3, strength = FLOOR_SKY_DAYLIGHT, chandeliersAway = 0): FloorSheenSeen {
  return floorSheenAt({ at: point, eye, roughness: SATIN, daylight: [strength, strength, strength], daylightStrength: strength, chandelier: [1, 1, 1], chandeliersAway });
}

const WINDOWS: readonly HallOpening[] = HALL_OPENINGS.filter(isWindow).sort((a, b) => a.centre - b.centre);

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
