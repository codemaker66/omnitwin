import { describe, expect, it } from "vitest";
import {
  FLOOR_BOARD_LENGTH,
  FLOOR_BOARD_WIDTH,
  FLOOR_DETAIL_FADE,
  FLOOR_POOLS,
  FLOOR_SEAM,
  FLOOR_SEED_OFFSET,
  FLOOR_WEAR,
  PLAN_FLOOR_ROUGHNESS,
  WEAR_SPAN,
  createOakFloorMaterial,
  floorHash,
  floorLightOf,
  floorSeedInputs,
  generateFloorWear,
} from "../hall-floor.js";
import { HallFloorLights } from "../hall-floor-lights.js";
import { floorParallel, floorSheenAt } from "../hall-floor-light.js";
import { hallFinish } from "../hall-finish.js";
import { HallDetailLayer } from "../hall-detail.js";
import { createHallMaterials, HallGlazingUniforms, HallSectionUniforms, type HallMaterialOptions } from "../hall-materials.js";
import { HALL_MOODS, HallMoodUniforms } from "../hall-mood.js";
import { HallPhotos } from "../hall-photos.js";
import { SECTION_PRESETS } from "../hall-section.js";
import { HALL_HALF_LENGTH, HALL_HALF_WIDTH, HALL_LENGTH, HALL_WIDTH } from "../hall-spec.js";
import { createHallResources, hallMaterialOptions } from "../GrandHallModel.js";
import { compileTsl, reaches, type TslSubstitute, type TslValue } from "../../../test/tsl-eval.js";
import { Texture } from "three";
import { MeshStandardNodeMaterial } from "three/webgpu";
import { cameraPosition, float, positionWorld, vec3 } from "three/tsl";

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

  it("builds the model's own resources with the floor's light as the device's finish says (#513's delta, GT3)", () => {
    // createHallResources is what GrandHallModel draws with; a canvas stands in for the walls' painted texture.
    for (const [form, software] of [["desktop", false], ["phone", false], ["desktop", true], ["phone", true]] as const) {
      const finish = hallFinish(form, software);
      const shared = { photos: new HallPhotos(), detail: new HallDetailLayer({ slots: 0 }), beyondPhotos: null };
      const resources = createHallResources(finish.photoQuality, HALL_MOODS.evening, null, false, SECTION_PRESETS.ashlar, shared, finish.liveLight, () => ({ mahoganyDark: new Texture() }));
      const floor = resources.materials.get("floor");
      expect(floor === undefined ? "none" : floorLightOf(floor) === null ? "unlit" : "lit", `${form}, software ${String(software)}`).toBe(software ? "unlit" : "lit");
      for (const material of resources.materials.values()) material.dispose();
    }
  });
});

// #513's delta, GT1: the floor's light as the hall's own materials build it, run on the CPU.
describe("the production floor's sheen (#513's delta, GT1)", () => {
  type V3 = readonly [number, number, number];
  type V4 = readonly [number, number, number, number];
  const STAGE_EYE: V3 = [0, 10.667, 21.884];
  /** An eye standing in the hall, 1.6 m up. The stage's eye, high and outside the hall, sees none of the chandeliers'
   *  images on the floor (at most 5e-8 of their light at POINTS); from here they fall on it. */
  const STANDING_EYE: V3 = [-7.5, 1.6, 2.4];
  /** A board leaning every way at once, so that its four numbers cannot be swapped unseen. */
  const BOARD = { roughness: 0.3, board: 0.9, boardB: 0.2, across: 0.7, detail: 1 } as const;
  /** Points on the floor before the window wall, across the hall. */
  const POINTS: readonly V3[] = Array.from({ length: 25 }, (_, i) => [-9 + i * 0.75, 0, i % 2 === 0 ? -1 : -3] as const);
  /** How many places the chandeliers' images are taken at. */
  const GLEAMS = 6;
  let gleamFound: readonly V3[] | null = null;
  /** Where the chandeliers' images are brightest from STANDING_EYE: a 0.25 m grid over the floor, by floorSheenAt, the
   *  GLEAMS brightest places at least a metre apart. */
  function gleamPoints(): readonly V3[] {
    if (gleamFound !== null) return gleamFound;
    const seen: { readonly at: V3; readonly gleam: number }[] = [];
    for (let x = -10.25; x <= 10.25; x += 0.25) {
      for (let z = -5; z <= 5; z += 0.25) {
        const at: V3 = [x, 0, z];
        const { gleam } = floorSheenAt({ at, eye: STANDING_EYE, ...BOARD, daylight: [0, 0, 0], daylightStrength: 0, chandelier: [1, 1, 1], chandeliersAway: 0 });
        seen.push({ at, gleam: gleam[0] ?? 0 });
      }
    }
    seen.sort((a, b) => b.gleam - a.gleam);
    const picked: V3[] = [];
    for (const { at } of seen) {
      if (picked.length === GLEAMS) break;
      if (picked.every((p) => Math.hypot(p[0] - at[0], p[2] - at[2]) >= 1)) picked.push(at);
    }
    gleamFound = picked;
    return picked;
  }
  const colourOf = (value: { readonly r: number; readonly g: number; readonly b: number }, strength: number): V3 => [value.r * strength, value.g * strength, value.b * strength];
  /** The mood's light as hall-materials.ts hands it to the floor: the daylight and the chandeliers each at its strength. */
  const moodLight = (mood: HallMoodUniforms): { readonly daylight: V3; readonly daylightStrength: number; readonly chandelier: V3 } => ({
    daylight: colourOf(mood.daylight.value, mood.daylightIntensity.value),
    daylightStrength: mood.daylightIntensity.value,
    chandelier: colourOf(mood.chandelier.value, mood.chandelierIntensity.value),
  });
  const unwrap = (node: unknown): unknown => {
    let at = node;
    while (typeof at === "object" && at !== null && Reflect.get(at, "type") === "VarNode") at = Reflect.get(at, "node");
    return at;
  };
  const idOf = (node: unknown): unknown => {
    const inner = unwrap(node);
    return typeof inner === "object" && inner !== null ? Reflect.get(inner, "id") : null;
  };
  const field = (node: unknown, key: string): unknown => (typeof node === "object" && node !== null ? Reflect.get(node, key) : undefined);

  interface ProductionFloor {
    readonly mood: HallMoodUniforms;
    readonly section: HallSectionUniforms;
    /** The floor's sheen at a point on the floor, seen from `eye`. */
    readonly sheenAt: (point: V3, eye?: V3) => readonly number[];
    /** The floor's whole emissive light at a point, seen from `eye`: the board's colour and the bake's four channels at
     *  the vertex (aLight) handed in, everything else the material's own graph. */
    readonly emissiveAt: (point: V3, eye: V3, albedo: V3, bake: V4) => readonly number[];
    /** The material's own roughness (its varnish), the board's handed in. */
    readonly roughnessAt: () => number;
    readonly emissive: unknown;
    readonly sheen: unknown;
    readonly pools: unknown;
  }

  function productionFloor(): ProductionFloor {
    const mood = new HallMoodUniforms();
    const section = new HallSectionUniforms();
    const materials = createHallMaterials({ mahoganyDark: new Texture() }, new HallPhotos(), mood, section, null, { glazing: new HallGlazingUniforms() });
    const floor = materials.get("floor");
    const light = floor === undefined ? null : floorLightOf(floor);
    if (!(floor instanceof MeshStandardNodeMaterial) || light === null) throw new Error("the hall's floor was built without its light");
    const emissive = floor.emissiveNode;
    if (emissive === null) throw new Error("the hall's floor has no emissive light");
    let at: V3 = [0, 0, 0];
    let eye: V3 = STAGE_EYE;
    let albedo: V3 = [0, 0, 0];
    // The board's numbers go in by the floor's own nodes, not by what the sheen was handed: a slip in that wiring (board
    // and boardB swapped) would otherwise be handed in swapped as well. So does its roughness, under the material's own
    // varnish, whose mix toward the plan's roughness as the chandeliers are put away is then run too.
    const own = light.floor;
    const varnish = floor.roughnessNode;
    if (varnish === null) throw new Error("the hall's floor has no roughness");
    const handed = (): Map<number, TslSubstitute> => new Map<number, TslSubstitute>([
      [positionWorld.id, () => at], [cameraPosition.id, () => eye],
      [own.roughness.id, () => BOARD.roughness], [own.board.id, () => BOARD.board], [own.boardB.id, () => BOARD.boardB],
      [own.across.id, () => BOARD.across], [own.detail.id, () => BOARD.detail],
    ]);
    const sheenRun = compileTsl(light.sheen, handed());
    const roughnessRun = compileTsl(varnish, handed());
    // The board's colour goes in by the floor's own albedo node, the one its emissive is built from.
    const emissiveRun = compileTsl(emissive, new Map<number, TslSubstitute>([...handed(), [own.albedo.id, () => albedo]]));
    const colour = (value: TslValue, what: string): readonly number[] => {
      if (typeof value !== "object") throw new Error(`${what} is not a colour`);
      return value;
    };
    return {
      mood, section, emissive, sheen: light.sheen, pools: light.pools,
      sheenAt: (point, from = STAGE_EYE) => {
        at = point;
        eye = from;
        return colour(sheenRun({}), "the sheen");
      },
      emissiveAt: (point, from, board, bake) => {
        at = point;
        eye = from;
        albedo = board;
        return colour(emissiveRun({ attributes: { aLight: bake } }), "the floor's light");
      },
      roughnessAt: () => {
        const value = roughnessRun({});
        if (typeof value !== "number") throw new Error("the floor's roughness is not a float");
        return value;
      },
    };
  }

  it("adds to the floor exactly the sheen and the pools it names", () => {
    const { emissive, sheen, pools } = productionFloor();
    // albedo x (irradiance + pools) + sheen: a factor slipped in front of either would leave the nodes but drop the light.
    const top = unwrap(emissive);
    expect(field(top, "op")).toBe("+");
    expect(idOf(field(top, "bNode"))).toBe(idOf(sheen));
    const lit = unwrap(field(top, "aNode"));
    expect(field(lit, "op")).toBe("*");
    const light = unwrap(field(lit, "bNode"));
    expect(field(light, "op")).toBe("+");
    expect(idOf(field(light, "bNode"))).toBe(idOf(pools));
  });

  it("gives floorSheenAt's light under each mood's own daylight and chandeliers", () => {
    const { mood, section, sheenAt } = productionFloor();
    // The windows' images from the stage, and the chandeliers' from a standing eye (#513's last push: from the stage
    // alone, the chandeliers' wiring was held by a residue of 1e-8).
    const probes = [...POINTS.map((at) => ({ at, eye: STAGE_EYE })), ...gleamPoints().map((at) => ({ at, eye: STANDING_EYE }))];
    let images = 0;
    let gleams = 0;
    for (const name of ["daylight", "evening", "candlelight"] as const) {
      mood.apply(HALL_MOODS[name], HALL_MOODS[name], 1);
      const { daylight, daylightStrength, chandelier } = moodLight(mood);
      for (const { at, eye } of probes) {
        const cpu = floorSheenAt({ at, eye, ...BOARD, daylight, daylightStrength, chandelier, chandeliersAway: section.chandeliersAway.value, windowCut: section.cuts[0].value });
        const drawn = sheenAt(at, eye);
        const off = Math.max(...[0, 1, 2].map((k) => Math.abs((cpu.windows[k] ?? 0) + (cpu.gleam[k] ?? 0) - (drawn[k] ?? Number.NaN))));
        expect(off, `${name} at ${JSON.stringify(at)} from ${JSON.stringify(eye)}`).toBeLessThan(2e-4);
        if (Math.max(...cpu.windows) > 0.02) images += 1;
        if (Math.max(...cpu.gleam) > 0.004) gleams += 1;
      }
    }
    expect(images).toBeGreaterThan(10);
    // Every chandelier place carries 20 times the tolerance of their light in every mood, so their strength's wiring
    // cannot slip unseen: dropped, it moves the images by a third of themselves or more (the moods' strengths, 0.36 to
    // 1.45).
    expect(gleams).toBe(3 * GLEAMS);
  });

  it("draws the floor's whole light by value under each mood: albedo x (irradiance + pools) + sheen (#513's last push)", () => {
    const { mood, section, emissiveAt } = productionFloor();
    // The board's colour, and the bake's four channels at a vertex near the windows: ambient occlusion and the
    // chandeliers', the windows' and the uplights' shares. Everything else is the material's own graph, from the mood's
    // uniforms.
    const ALBEDO: V3 = [0.52, 0.36, 0.2];
    const BAKE: V4 = [0.85, 0.3, 0.9, 0.1];
    const [ao, lamps, panes, uplights] = BAKE;
    const probes = [...POINTS.filter((_, i) => i % 3 === 0).map((at) => ({ at, eye: STAGE_EYE })), ...gleamPoints().map((at) => ({ at, eye: STANDING_EYE }))];
    for (const name of ["daylight", "evening", "candlelight"] as const) {
      mood.apply(HALL_MOODS[name], HALL_MOODS[name], 1);
      const { daylight, daylightStrength, chandelier } = moodLight(mood);
      // The bake's light at the vertex as bakedIrradiance gives it (hall-materials.ts), and the windows' share of it, which
      // the floor's pools raise by FLOOR_POOLS.
      const ambient = colourOf(mood.ambient.value, mood.ambientIntensity.value);
      const uplight = colourOf(mood.uplight.value, mood.uplightIntensity.value);
      const windows = daylight.map((c) => c * panes * (ao * 0.5 + 0.5));
      const irradiance = [0, 1, 2].map((k) => (ambient[k] ?? 0) * ao + (chandelier[k] ?? 0) * lamps * (ao * 0.45 + 0.55) + (windows[k] ?? 0) + (uplight[k] ?? 0) * uplights);
      const pools = windows.map((c) => c * (FLOOR_POOLS - 1));
      let gleam = 0;
      for (const { at, eye } of probes) {
        const sheen = floorSheenAt({ at, eye, ...BOARD, daylight, daylightStrength, chandelier, chandeliersAway: section.chandeliersAway.value, windowCut: section.cuts[0].value });
        const cpu = [0, 1, 2].map((k) => (ALBEDO[k] ?? 0) * ((irradiance[k] ?? 0) + (pools[k] ?? 0)) + (sheen.windows[k] ?? 0) + (sheen.gleam[k] ?? 0));
        const drawn = emissiveAt(at, eye, ALBEDO, BAKE);
        const off = Math.max(...[0, 1, 2].map((k) => Math.abs((cpu[k] ?? 0) - (drawn[k] ?? Number.NaN))));
        expect(off, `${name} at ${JSON.stringify(at)} from ${JSON.stringify(eye)}`).toBeLessThan(2e-4);
        gleam = Math.max(gleam, ...sheen.gleam);
      }
      // Each term is worth ten times the tolerance or more in every mood (the pools least by Candlelight's weak day,
      // about 0.003): the pools on the board's colour, the board's colour itself against white, and the chandeliers'
      // images. So none of them can be dropped, or its strength slip, unseen.
      expect(Math.max(...[0, 1, 2].map((k) => (ALBEDO[k] ?? 0) * (pools[k] ?? 0))), `${name}: the pools`).toBeGreaterThan(2e-3);
      expect(Math.max(...[0, 1, 2].map((k) => (1 - (ALBEDO[k] ?? 0)) * ((irradiance[k] ?? 0) + (pools[k] ?? 0)))), `${name}: the board's colour`).toBeGreaterThan(2e-3);
      expect(gleam, `${name}: the chandeliers' images`).toBeGreaterThan(2e-3);
    }
  });

  it("softens its varnish toward the plan's roughness as the chandeliers are put away, by the material's own roughness (#513's last push, F4)", () => {
    const { section, roughnessAt } = productionFloor();
    section.chandeliersAway.value = 0;
    expect(roughnessAt()).toBeCloseTo(BOARD.roughness, 6);
    section.chandeliersAway.value = 1;
    expect(roughnessAt()).toBeCloseTo(PLAN_FLOOR_ROUGHNESS, 6);
    section.chandeliersAway.value = 0.5;
    expect(roughnessAt()).toBeCloseTo((BOARD.roughness + PLAN_FLOOR_ROUGHNESS) / 2, 6);
  });

  it("puts the chandeliers' images away where the chandeliers are not drawn, and leaves them where they hang (#513's last push, X1)", () => {
    const { mood, section, sheenAt } = productionFloor();
    // Evening: the brightest chandeliers. From the standing eye, where their images fall on the floor.
    mood.apply(HALL_MOODS.evening, HALL_MOODS.evening, 1);
    const { daylight, daylightStrength, chandelier } = moodLight(mood);
    let gap = Number.POSITIVE_INFINITY;
    for (const at of gleamPoints()) {
      const seen: Record<string, readonly number[]> = {};
      for (const away of [0, 1] as const) {
        section.chandeliersAway.value = away;
        // Put away, the varnish also softens to the plan's roughness (the case above).
        const roughness = away === 1 ? PLAN_FLOOR_ROUGHNESS : BOARD.roughness;
        const cpu = floorSheenAt({ at, eye: STANDING_EYE, ...BOARD, roughness, daylight, daylightStrength, chandelier, chandeliersAway: away, windowCut: section.cuts[0].value });
        const drawn = sheenAt(at, STANDING_EYE);
        const off = Math.max(...[0, 1, 2].map((k) => Math.abs((cpu.windows[k] ?? 0) + (cpu.gleam[k] ?? 0) - (drawn[k] ?? Number.NaN))));
        expect(off, `${JSON.stringify(at)}, the chandeliers ${away === 1 ? "away" : "hung"}`).toBeLessThan(2e-4);
        if (away === 1) expect(Math.max(...cpu.gleam)).toBe(0);
        seen[String(away)] = drawn;
      }
      // The gleam left on the floor if the chandeliers were put away from the varnish's roughness alone: their light at
      // the plan's roughness, which a sheen handed no chandeliersAway would keep.
      const kept = floorSheenAt({ at, eye: STANDING_EYE, ...BOARD, roughness: PLAN_FLOOR_ROUGHNESS, daylight, daylightStrength, chandelier, chandeliersAway: 0, windowCut: section.cuts[0].value });
      gap = Math.min(gap, Math.max(...kept.gleam));
    }
    // At every place it is ten times the tolerance or more, so a sheen that keeps the chandeliers' images when they are
    // put away cannot pass.
    expect(gap).toBeGreaterThan(2e-3);
  });

  it("clips the windows' image at the window wall's cut, and at no other wall's", () => {
    const { mood, section, sheenAt } = productionFloor();
    mood.apply(HALL_MOODS.daylight, HALL_MOODS.daylight, 1);
    // The chandeliers put away: the windows' image alone.
    section.chandeliersAway.value = 1;
    const whole = POINTS.map((at) => sheenAt(at)[0] ?? Number.NaN);
    expect(Math.max(...whole)).toBeGreaterThan(0.05);
    // The door wall cut under the floor, as on the stage: the windows' image is as it was.
    section.cuts[2].value = -1;
    expect(POINTS.map((at) => sheenAt(at)[0] ?? Number.NaN)).toEqual(whole);
    section.cuts[2].value = 100;
    // The window wall cut under the floor: none of its windows is mirrored.
    section.cuts[0].value = -1;
    expect(Math.max(...POINTS.map((at) => sheenAt(at)[0] ?? Number.NaN))).toBe(0);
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
