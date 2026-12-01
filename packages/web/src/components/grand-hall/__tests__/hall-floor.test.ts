import { describe, expect, it } from "vitest";
import {
  FLOOR_BOARD_LENGTH,
  FLOOR_BOARD_WIDTH,
  FLOOR_DETAIL_FADE,
  FLOOR_POOLS,
  FLOOR_SEAM,
  FLOOR_SEED_OFFSET,
  FLOOR_WEAR,
  WEAR_SPAN,
  createOakFloorMaterial,
  floorHash,
  floorLightOf,
  floorSeedInputs,
  generateFloorWear,
} from "../hall-floor.js";
import { HallFloorLights } from "../hall-floor-lights.js";
import { floorParallel } from "../hall-floor-light.js";
import { hallFinish } from "../hall-finish.js";
import { createHallMaterials, HallGlazingUniforms, HallSectionUniforms, type HallMaterialOptions } from "../hall-materials.js";
import { HallMoodUniforms } from "../hall-mood.js";
import { HallPhotos } from "../hall-photos.js";
import { HALL_HALF_LENGTH, HALL_HALF_WIDTH, HALL_LENGTH, HALL_WIDTH } from "../hall-spec.js";
import { hallMaterialOptions } from "../GrandHallModel.js";
import { reaches } from "../../../test/tsl-eval.js";
import { Texture } from "three";
import { MeshStandardNodeMaterial } from "three/webgpu";
import { float, vec3 } from "three/tsl";

describe("the drawn oak floor's distance fades", () => {
  it("lets the seams go before the boards' own tones, so the floor never changes pattern part way across", () => {
    const [seamStart, seamEnd] = FLOOR_DETAIL_FADE.seams;
    const [toneStart, toneEnd] = FLOOR_DETAIL_FADE.tone;
    expect(seamStart).toBeLessThan(seamEnd);
    expect(toneStart).toBeLessThan(toneEnd);
    // The tones are still whole where the seams have gone...
    expect(toneStart).toBeGreaterThanOrEqual(seamStart);
    // ...and last until a board is about a pixel wide (one board a pixel or more).
    expect(toneEnd).toBeGreaterThanOrEqual(1);
    // The seams fade while a board is still a few pixels wide: under a tenth of
    // a pixel each, any later and they alias into lines along the strips.
    expect((FLOOR_SEAM / FLOOR_BOARD_WIDTH) * (1 / seamEnd)).toBeLessThan(0.1);
  });

  it("builds its material", () => {
    const material = createOakFloorMaterial(vec3(1, 1, 1));
    expect(material.emissiveNode).not.toBeNull();
    expect(material.roughnessNode).not.toBeNull();
    material.dispose();
  });

  it("builds its material with its light, and with the chandeliers put away", () => {
    const light = { daylight: vec3(1.25), chandelier: vec3(0.42), daylightStrength: float(1.25), pool: vec3(0.3), windowCut: float(3.12) };
    for (const away of [null, float(1)]) {
      const material = createOakFloorMaterial(vec3(1, 1, 1), away, light);
      expect(material.emissiveNode).not.toBeNull();
      expect(material.lightsNode).toBeInstanceOf(HallFloorLights);
      material.dispose();
    }
  });
});

// #513's first review, FV4: the floor's light follows the reflection map, off on a software rasteriser.
describe("the floor's light where the reflection map goes (#513's review, FV4)", () => {
  const textures = { mahoganyDark: new Texture() };

  function floorOf(options: HallMaterialOptions): { readonly floor: MeshStandardNodeMaterial; readonly dispose: () => void } {
    const materials = createHallMaterials(textures, new HallPhotos(), new HallMoodUniforms(), new HallSectionUniforms(), null, { glazing: new HallGlazingUniforms(), ...options });
    const floor = materials.get("floor");
    if (!(floor instanceof MeshStandardNodeMaterial) || floor.emissiveNode === null) throw new Error("the floor is not the lit material it was");
    return { floor, dispose: () => { for (const material of materials.values()) material.dispose(); } };
  }

  it("builds the floor with its images and raised pools when floorLight is true or left out, and with neither when it is false", () => {
    for (const options of [{}, { floorLight: true }] as const) {
      const { floor, dispose } = floorOf(options);
      const light = floorLightOf(floor);
      if (light === null) throw new Error(`the floor was built without its light under ${JSON.stringify(options)}`);
      expect(reaches(floor.emissiveNode, light.sheen)).toBe(true);
      expect(reaches(floor.emissiveNode, light.pools)).toBe(true);
      expect(reaches(floor.emissiveNode, floorParallel)).toBe(true);
      dispose();
    }
    const { floor, dispose } = floorOf({ floorLight: false });
    expect(floorLightOf(floor)).toBeNull();
    // The bake's light on the oak and nothing more: albedo times irradiance, no image of a window, no raised pool.
    expect(reaches(floor.emissiveNode, floorParallel)).toBe(false);
    let top: unknown = floor.emissiveNode;
    while (typeof top === "object" && top !== null && Reflect.get(top, "type") === "VarNode") top = Reflect.get(top, "node");
    expect(typeof top === "object" && top !== null ? Reflect.get(top, "op") : null).toBe("*");
    dispose();
  });

  it("lights the floor as the device's finish says: everywhere but on a software rasteriser", () => {
    for (const form of ["desktop", "tablet", "phone"] as const) {
      for (const software of [false, true]) {
        expect(hallMaterialOptions({}, hallFinish(form, software).liveLight).floorLight, `${form}, software ${String(software)}`).toBe(!software);
      }
    }
  });
});

describe("the floor's wear", () => {
  const SIZE = 256;
  const map = generateFloorWear(SIZE);

  it("is one map, the same every time, and wider than the hall, so it never repeats there", () => {
    expect(generateFloorWear(SIZE)).toEqual(map);
    expect(WEAR_SPAN[0]).toBeGreaterThan(HALL_LENGTH);
    expect(WEAR_SPAN[1]).toBeGreaterThan(HALL_WIDTH);
  });

  it("tiles: its last row and column run on into its first as any two neighbours do", () => {
    let step = 0;
    let seam = 0;
    for (let i = 0; i < SIZE; i++) {
      for (let j = 0; j + 1 < SIZE; j++) step += Math.abs((map[i * SIZE + j] ?? 0) - (map[i * SIZE + j + 1] ?? 0));
      seam += Math.abs((map[i * SIZE + SIZE - 1] ?? 0) - (map[i * SIZE] ?? 0));
      seam += Math.abs((map[(SIZE - 1) * SIZE + i] ?? 0) - (map[i] ?? 0));
    }
    // The mean step across the wrap, against the mean step between neighbours.
    expect(seam / (2 * SIZE)).toBeLessThan(2 * (step / (SIZE * (SIZE - 1))));
  });

  it("wears some of the floor dull and leaves most of it polished", () => {
    // Worn: the share the shader reads past the middle of its ramp (smoothstep 0.38 to 0.7, hall-floor.ts).
    const ramp = (value: number): number => { const t = Math.min(1, Math.max(0, (value - 0.38) / 0.32)); return t * t * (3 - 2 * t); };
    const worn = [...map].filter((value) => ramp(value / 255) > 0.5).length / map.length;
    expect(worn).toBeGreaterThan(0.1);
    expect(worn).toBeLessThan(0.6);
  });

  it("holds the wear and the windows' pools the founder chose on 29 November 2026", () => {
    expect(FLOOR_WEAR).toBe(0.3);
    expect(FLOOR_POOLS).toBe(1.8);
  });
});

/** Where a row's end joints fall along the hall, from its seeds as the shader draws them. */
function rowJoints(z: number): number[] {
  const seeds = floorSeedInputs(0, z);
  const length = FLOOR_BOARD_LENGTH[0] + (FLOOR_BOARD_LENGTH[1] - FLOOR_BOARD_LENGTH[0]) * floorHash(seeds.length);
  const shift = floorHash(seeds.stagger) * 11;
  const joints: number[] = [];
  for (let k = Math.ceil((-HALL_HALF_LENGTH + shift) / length); k * length - shift <= HALL_HALF_LENGTH; k++) joints.push(k * length - shift);
  return joints;
}

/** The share of a half's end joints that fall within 1 cm of a joint in the next row. */
function coincidentJoints(rows: readonly number[]): number {
  let joints = 0;
  let coincident = 0;
  for (let i = 0; i + 1 < rows.length; i++) {
    const here = rowJoints(rows[i] ?? 0);
    const next = rowJoints(rows[i + 1] ?? 0);
    for (const x of here) {
      joints += 1;
      if (next.some((y) => Math.abs(x - y) < 0.01)) coincident += 1;
    }
  }
  return coincident / Math.max(1, joints);
}

// The rig's daylight lamp stands for five windows. In the floor its mirror image was a patch of glare, and the
// windows are already in the floor's reflections at their real size (hall-floor-lights.ts, T-744).
describe("the oak floor's lights", () => {
  it("are the floor's own: the scene's, without the rig's daylight lamp", () => {
    expect(createOakFloorMaterial(vec3(1)).lightsNode).toBeInstanceOf(HallFloorLights);
    expect(createOakFloorMaterial(vec3(1), float(1)).lightsNode).toBeInstanceOf(HallFloorLights);
  });
});

describe("the oak floor's hash seeds", () => {
  it("reads a seed as WGSL's u32 does: a negative one as zero and a fraction dropped", () => {
    expect(floorHash(-5)).toBe(floorHash(0));
    expect(floorHash(-0.5)).toBe(floorHash(0));
    expect(floorHash(3.7)).toBe(floorHash(3));
    expect(floorHash(3)).not.toBe(floorHash(4));
    for (const seed of [0, 1, 17, 4113.31, 1_800_000]) {
      expect(floorHash(seed)).toBeGreaterThanOrEqual(0);
      expect(floorHash(seed)).toBeLessThan(1);
    }
  });

  it("seeds every board in the hall above zero and below 2^24", () => {
    let checked = 0;
    let lowest = Infinity;
    let highest = -Infinity;
    for (let x = -10.6; x <= 10.6; x += 0.02) {
      for (let z = -5.3; z <= 5.3; z += FLOOR_BOARD_WIDTH / 2) {
        const seeds = floorSeedInputs(x, z);
        lowest = Math.min(lowest, seeds.row, seeds.column, seeds.stagger, seeds.length, seeds.tone, seeds.figure);
        highest = Math.max(highest, seeds.row, seeds.column, seeds.stagger, seeds.length, seeds.tone, seeds.figure);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(100_000);
    expect(lowest).toBeGreaterThan(0);
    expect(highest).toBeLessThan(2 ** 24);
    expect(FLOOR_SEED_OFFSET).toBeGreaterThan(HALL_HALF_WIDTH / FLOOR_BOARD_WIDTH + 1);
  });

  it("gives every row on both sides of the centre line its own stagger and board length", () => {
    for (const sign of [-1, 1]) {
      const rows: number[] = [];
      for (let z = FLOOR_BOARD_WIDTH / 2; z < HALL_HALF_WIDTH; z += FLOOR_BOARD_WIDTH) rows.push(sign * z);
      const staggers = new Set(rows.map((z) => floorHash(floorSeedInputs(0, z).stagger)));
      const lengths = new Set(rows.map((z) => floorHash(floorSeedInputs(0, z).length)));
      expect(staggers.size).toBe(rows.length);
      expect(lengths.size).toBe(rows.length);
    }
  });

  it("staggers the end joints of both halves alike", () => {
    const half = (sign: number): number[] => {
      const rows: number[] = [];
      for (let z = FLOOR_BOARD_WIDTH / 2; z < HALL_HALF_WIDTH; z += FLOOR_BOARD_WIDTH) rows.push(sign * z);
      return rows;
    };
    const windowHalf = coincidentJoints(half(-1));
    const doorHalf = coincidentJoints(half(1));
    // Chance alone puts about one joint in thirty within a centimetre of the next row's.
    expect(windowHalf).toBeLessThan(0.1);
    expect(doorHalf).toBeLessThan(0.1);
  });
});
