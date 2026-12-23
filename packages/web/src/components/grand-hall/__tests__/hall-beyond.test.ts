import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Texture, type BufferGeometry, type Material } from "three";
import { float, positionWorld, uv } from "three/tsl";
import { NodeMaterial, type Node } from "three/webgpu";
import type { BeyondPart } from "../hall-beyond.js";
import type { HallStageFraming } from "../hall-stage.js";

// The atlas decodes through createImageBitmap, off the main thread; a fake
// loader stands in for it, as in hall-photos.test.ts.
const recorded = vi.hoisted(() => ({
  options: [] as unknown[],
  loads: [] as { url: string; onLoad: (bitmap: ImageBitmap) => void; onError: () => void }[],
}));

vi.mock("three", async (importOriginal) => {
  const actual = await importOriginal<typeof import("three")>();
  class FakeImageBitmapLoader {
    setOptions(options: unknown): this {
      recorded.options.push(options);
      return this;
    }
    load(url: string, onLoad: (bitmap: ImageBitmap) => void, _onProgress: unknown, onError: () => void): void {
      recorded.loads.push({ url, onLoad, onError });
    }
  }
  return { ...actual, ImageBitmapLoader: FakeImageBitmapLoader };
});

const {
  BEYOND_ATLAS, BEYOND_DOORWAYS, BEYOND_FADE_END, BEYOND_FADE_START, BEYOND_MAX_LIFT, BEYOND_PHOTO_FADE, BEYOND_REACH, BEYOND_SURFACE, CARD, CARD_PART, CARD_WALL_HEIGHT,
  HallBeyondPhotos, POOL, SPILL, beyondAtlasUrl, beyondFade, beyondLift, beyondPresence, buildBeyondFloors, buildBeyondPools, buildBeyondSolids,
  beyondKeptAt, beyondPieceAt, buildFirstFloorCard, createBeyondFloorMaterial, createBeyondPoolMaterial, createBeyondSolidMaterial, createFirstFloorCardMaterial,
  spillShare, triangleCount,
} = await import("../hall-beyond.js");
const { BEYOND_JOINT, BEYOND_UNCUT, BEYOND_WALL_SIDES, NODE_CUTS, beyondCellOf } = await import("../hall-beyond-cut.js");
const { BEYOND_FLOOR_Y, BEYOND_SPACES, LANDING_BALUSTRADE, parseFirstFloor } = await import("../hall-neighbours.js");
const { COPING, buildCoping, copingBase, copingProfile, copingRuns, copingShown, createCopingMaterial } = await import("../hall-coping.js");
const { SECTION_PRESETS, createHallSection } = await import("../hall-section.js");
const { HallSectionUniforms, createDoorLeafMaterials } = await import("../hall-materials.js");
const { HallMoodUniforms } = await import("../hall-mood.js");
const { DoorSwingUniforms } = await import("../hall-doors.js");
const { HallPhotos, HALL_SURVEY_REVISION } = await import("../hall-photos.js");
const { DOOR_SLOTS, LINTEL_RELEASE, WALL_BODY_TOP, buildWallBody } = await import("../hall-wall-body.js");
const { HALL_DOORS, HALL_HALF_LENGTH, HALL_HALF_WIDTH, HALL_HEIGHT, HALL_OPENINGS, HALL_WALLS } = await import("../hall-spec.js");
const { MAX_POLAR_ANGLE, computeDistanceLimits, computePanBounds } = await import("../../../lib/camera-rig.js");
const { hallWallTargets } = await import("../GrandHallModel.js");
const { hallStageFraming } = await import("../hall-stage.js");
const { STAGE_NEAR_CUT_M } = await import("../hall-stage-cuts.js");
const { createSunCaster } = await import("../hall-sun.js");

const PUBLIC = path.resolve("public/rooms/grand-hall/survey-2026-07-11");
const record = JSON.parse(readFileSync(path.resolve("../../tools/grand-hall-survey/beyond-atlas.json"), "utf8")) as {
  atlas: [number, number];
  files: Record<string, { size: [number, number]; bytes: number; sha256: string }>;
  surfaces: { name: string; rect: [number, number, number, number]; medianSrgb: [number, number, number]; map: Record<string, number | string> }[];
};

afterEach(() => {
  recorded.options.length = 0;
  recorded.loads.length = 0;
});

/** A WebP's pixel size from its header (lossy VP8, lossless VP8L or extended VP8X). */
function webpSize(bytes: Buffer): [number, number] {
  expect(bytes.toString("ascii", 0, 4)).toBe("RIFF");
  expect(bytes.toString("ascii", 8, 12)).toBe("WEBP");
  const chunk = bytes.toString("ascii", 12, 16);
  if (chunk === "VP8X") return [1 + bytes.readUIntLE(24, 3), 1 + bytes.readUIntLE(27, 3)];
  if (chunk === "VP8L") {
    const bits = bytes.readUInt32LE(21);
    return [1 + (bits & 0x3fff), 1 + ((bits >> 14) & 0x3fff)];
  }
  if (chunk === "VP8 ") return [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff];
  throw new Error(`unknown WebP chunk ${chunk}`);
}

function positions(geometry: BufferGeometry): [number, number, number][] {
  const attribute = geometry.getAttribute("position");
  return Array.from({ length: attribute.count }, (_, i): [number, number, number] => [attribute.getX(i), attribute.getY(i), attribute.getZ(i)]);
}

function context() {
  return { mood: new HallMoodUniforms(), swing: new DoorSwingUniforms(), section: new HallSectionUniforms(), sun: null };
}

// The venue's plan as published (with Trades Hall's permission, 22 October 2026).
const firstFloor = () => parseFirstFloor(JSON.parse(readFileSync(path.join(PUBLIC, "first-floor-2010.json"), "utf8")));

describe("the beyond's floors", () => {
  it("lie at +1 cm, above the city's caps at the floor's level: the four doors' and the stairwell", () => {
    const floors = buildBeyondFloors();
    expect(BEYOND_FLOOR_Y).toBe(0.01);
    for (const [, y] of positions(floors)) expect(y).toBeCloseTo(BEYOND_FLOOR_Y, 6);
    const tags = floors.getAttribute("aBeyond");
    const seen = new Set<string>();
    for (let i = 0; i < tags.count; i++) seen.add(`${String(tags.getX(i))}:${String(tags.getY(i))}`);
    const main = HALL_DOORS.findIndex((door) => door.opening === "door-main");
    expect(seen).toContain(`${String(main)}:${String(BEYOND_SURFACE.well)}`);
    expect(new Set([...seen].map((entry) => entry.split(":")[0]))).toEqual(new Set(["0", "1", "2", "3"]));
  });

  it("fade out over their reach and appear as their door opens", () => {
    expect(BEYOND_REACH).toEqual(HALL_DOORS.map((door) => BEYOND_SPACES.find((space) => space.opening === door.opening)?.reach));
    expect(beyondFade(0, 2.4)).toBe(1);
    expect(beyondFade(BEYOND_FADE_START * 2.4, 2.4)).toBe(1);
    expect(beyondFade(BEYOND_FADE_END * 2.4, 2.4)).toBe(0);
    expect(beyondFade(2.4, 2.4)).toBe(0);
    // Every floor ends within its reach of its doorway's middle: wherever it ends there, it has dissolved.
    for (const space of BEYOND_SPACES) {
      const face = BEYOND_DOORWAYS[HALL_DOORS.findIndex((door) => door.opening === space.opening)];
      if (face === undefined) throw new Error(space.opening);
      for (const [x, z] of space.floor) expect(Math.hypot(x - face.centre[0], z - face.centre[1])).toBeLessThanOrEqual(space.reach + 1e-3);
    }
    let last = 1;
    for (let d = 0; d <= 2.4; d += 0.05) {
      const fade = beyondFade(d, 2.4);
      expect(fade).toBeLessThanOrEqual(last + 1e-12);
      last = fade;
    }
    expect(beyondPresence(0)).toBe(0);
    expect(beyondPresence(Math.PI / 2)).toBe(1);
    expect(beyondPresence(Math.PI / 4)).toBeGreaterThan(0.2);
  });

  it("keep the warmth of the room's light falling on them, however strongly it lifts them (the skeptic's beyond-cool)", () => {
    const luma = (c: readonly number[]): number => 0.2126 * (c[0] ?? 0) + 0.7152 * (c[1] ?? 0) + 0.0722 * (c[2] ?? 0);
    // The chandeliers' warm spill near a doorway, many times the scan's light: rolled off channel by channel it came
    // out grey (every channel at the ceiling), and the photographed stone's own cool cast showed.
    for (const strength of [0.5, 2, 8, 30]) {
      const ratio = [1.0 * strength, 0.72 * strength, 0.4 * strength] as const;
      const lifted = beyondLift(ratio);
      expect(lifted[0] / lifted[2]).toBeCloseTo(ratio[0] / ratio[2], 6);
      expect(luma(lifted)).toBeLessThanOrEqual(BEYOND_MAX_LIFT + 1e-12);
    }
    // A grey light stays grey, lifted toward the ceiling and never past it.
    const grey = beyondLift([1, 1, 1]);
    expect(grey[0]).toBeCloseTo(grey[2], 9);
    expect(grey[0]).toBeCloseTo(BEYOND_MAX_LIFT * (1 - Math.exp(-1 / BEYOND_MAX_LIFT)), 9);
    expect(beyondLift([0, 0, 0])).toEqual([0, 0, 0]);
  });

  it("take the room's light falling out of each door as a lit doorway throws it: a widening band, dimming as it goes", () => {
    const half = 0.55;
    expect(spillShare(0, 0, half)).toBe(1);
    // As wide as the doorway at its threshold (soft at its sides), wider further out.
    expect(spillShare(0, half - SPILL.soft, half)).toBe(1);
    expect(spillShare(0, half + SPILL.soft, half)).toBe(0);
    expect(spillShare(2, half + SPILL.soft, half)).toBeGreaterThan(0);
    // Dimming as the doorway's opening shrinks seen from further out.
    expect(spillShare(SPILL.reach, 0, half)).toBeCloseTo(0.5, 6);
    let last = 1;
    for (let along = 0; along <= 2.4; along += 0.1) {
      const share = spillShare(along, 0, half);
      expect(share).toBeLessThanOrEqual(last + 1e-12);
      last = share;
    }
    // Never on a point beside the doorway, behind the wall's outer face.
    expect(spillShare(-0.5, 3, half)).toBe(0);
    // Each doorway's face is outside the room and its outward points away from the hall.
    for (const face of BEYOND_DOORWAYS) {
      expect(Math.abs(face.centre[0]) > 10.5 || Math.abs(face.centre[1]) > 5.29).toBe(true);
      expect(face.outward[0] * face.centre[0] + face.outward[1] * face.centre[1]).toBeGreaterThan(0);
    }
  });
});

describe("the landing's balustrade and the Saloon's dado", () => {
  const solids = buildBeyondSolids();

  it("stand where the scan has them, the rail's top at its height", () => {
    const points = positions(solids);
    const ys = points.map((p) => p[1]);
    expect(Math.max(...ys)).toBeCloseTo(Math.max(LANDING_BALUSTRADE.newels[0].top, LANDING_BALUSTRADE.newels[1].top), 3);
    // Between the balusters' heads (0.74 m) and the newels' caps (0.98 m), only the rail.
    const rail = points.filter((p) => p[1] > 0.7 && p[1] < 0.9 && p[2] > 7.9 && p[2] < 8.2);
    expect(Math.max(...rail.map((p) => p[1]))).toBeCloseTo(LANDING_BALUSTRADE.railTop, 3);
    for (const p of points) expect(p[1]).toBeGreaterThanOrEqual(0);
  });

  it("the balustrade keeps under 2k triangles", () => {
    // Everything tagged to the main door is the balustrade; the dado is the end door's. 1,856 (#512's fourth review):
    // to the 1,338 it had, the lids closing each band of the turned work add 582 (OS1), the rail's two ends 14, and
    // the balusters' old caps, 78, go.
    const tags = solids.getAttribute("aBeyond");
    const index = solids.getIndex();
    if (index === null) throw new Error("indexed");
    const main = HALL_DOORS.findIndex((door) => door.opening === "door-main");
    let balustrade = 0;
    for (let t = 0; t < index.count; t += 3) if (tags.getX(index.getX(t)) === main) balustrade += 1;
    expect(balustrade).toBeGreaterThan(300);
    expect(balustrade).toBeLessThanOrEqual(2000);
  });
});

describe("each section style's cost", () => {
  it("Ashlar: what it adds beyond the doors draws in 2 calls (of 4) and under 6k triangles", () => {
    const beyond = [buildBeyondFloors(), buildBeyondSolids()];
    expect(beyond.length).toBeLessThanOrEqual(4);
    expect(beyond.reduce((sum, geometry) => sum + triangleCount(geometry), 0)).toBeLessThanOrEqual(6000);
    expect(triangleCount(buildWallBody().geometry)).toBeLessThanOrEqual(6000);
  });

  it("Atelier: the first floor in card and the doors' light draw in 2 calls (of 4) and under 8k triangles", () => {
    const plan = firstFloor();
    for (const withFloor of [true, false]) {
      const beyond = [buildFirstFloorCard(plan, withFloor), buildBeyondPools()];
      expect(beyond.reduce((sum, geometry) => sum + triangleCount(geometry), 0)).toBeLessThanOrEqual(8000);
    }
  });

  it("Nocturne: the moulded top and the pools draw in 2 calls (of 4); the top under 2.5k triangles", () => {
    expect(buildCoping().triangles).toBeLessThanOrEqual(2500);
    expect(triangleCount(buildBeyondPools())).toBe(2 * BEYOND_DOORWAYS.length);
  });
});

describe("the first floor in card (Atelier)", () => {
  it("stands every wall to 1.2 m, its sides upright, and lays the floor at +1 cm only when asked", () => {
    const plan = firstFloor();
    const card = buildFirstFloorCard(plan, true);
    const tags = card.getAttribute("aBeyond");
    const normal = card.getAttribute("normal");
    const position = card.getAttribute("position");
    let floors = 0;
    for (let i = 0; i < position.count; i++) {
      const code = tags.getY(i);
      if (code === CARD_PART.top) expect(position.getY(i)).toBeCloseTo(CARD_WALL_HEIGHT, 6);
      if (code === CARD_PART.floor) {
        floors += 1;
        expect(position.getY(i)).toBeCloseTo(BEYOND_FLOOR_Y, 6);
      }
      if (code === CARD_PART.side) expect(Math.abs(normal.getY(i))).toBeLessThan(1e-6);
    }
    expect(floors).toBeGreaterThan(0);
    const without = buildFirstFloorCard(plan, false).getAttribute("aBeyond");
    for (let i = 0; i < without.count; i++) expect(without.getY(i)).not.toBe(CARD_PART.floor);
    expect(CARD.wall).toEqual([0.86, 0.82, 0.76]);
    expect(CARD.section).toEqual([0.78, 0.72, 0.64]);
  });

  it("faces every wall's side out of its wall", () => {
    const plan = firstFloor();
    const card = buildFirstFloorCard(plan, false);
    const index = card.getIndex();
    const position = card.getAttribute("position");
    const normal = card.getAttribute("normal");
    const tags = card.getAttribute("aBeyond");
    if (index === null) throw new Error("indexed");
    const insideAny = (x: number, z: number): boolean => plan.walls.some((wall) => {
      const ring = (points: readonly (readonly [number, number])[]): boolean => {
        let inside = false;
        for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
          const a = points[i];
          const b = points[j];
          if (a === undefined || b === undefined) continue;
          if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
        }
        return inside;
      };
      return ring(wall.outline) && !wall.holes.some((hole) => ring(hole));
    });
    let checked = 0;
    for (let t = 0; t < index.count; t += 3) {
      const a = index.getX(t);
      if (tags.getY(a) !== CARD_PART.side) continue;
      const ids = [a, index.getX(t + 1), index.getX(t + 2)];
      const cx = ids.reduce((sum, i) => sum + position.getX(i), 0) / 3;
      const cz = ids.reduce((sum, i) => sum + position.getZ(i), 0) / 3;
      expect(insideAny(cx + normal.getX(a) * 0.01, cz + normal.getZ(a) * 0.01)).toBe(false);
      expect(insideAny(cx - normal.getX(a) * 0.01, cz - normal.getZ(a) * 0.01)).toBe(true);
      checked += 1;
    }
    // Every side of the venue's plan's 24 walls.
    expect(checked).toBeGreaterThan(100);
  });
});

describe("the pools of light", () => {
  it("lie past each doorway, a little above the floors, wide enough for a pool 1.5-2 m across", () => {
    for (const [, y] of positions(buildBeyondPools())) expect(y).toBeCloseTo(POOL.y, 6);
    expect(POOL.y).toBeGreaterThan(BEYOND_FLOOR_Y);
    expect(2 * POOL.radius).toBeGreaterThanOrEqual(1.5);
    expect(2 * POOL.radius).toBeLessThanOrEqual(2);
    expect(POOL.width).toBeGreaterThanOrEqual(2 * POOL.radius);
  });
});

describe("the moulded top (Nocturne)", () => {
  it("is 60 mm, projecting 30 mm beyond each face, and runs the length of every wall", () => {
    const profile = copingProfile(1.14);
    expect(Math.max(...profile.map((p) => p[1]))).toBeCloseTo(COPING.height, 9);
    expect(Math.max(...profile.map((p) => p[0]))).toBeCloseTo(COPING.projection, 9);
    expect(Math.min(...profile.map((p) => p[0]))).toBeCloseTo(-1.14 - COPING.projection, 9);
    const runs = copingRuns();
    HALL_WALLS.forEach((wall, index) => {
      const own = runs.filter((run) => run.wall === index).sort((a, b) => a.u0 - b.u0);
      const inset = index === 1 || index === 3 ? COPING.projection : 0;
      expect(own[0]?.u0).toBeCloseTo(inset, 9);
      expect(own[own.length - 1]?.u1).toBeCloseTo(wall.length - inset, 9);
      for (let i = 0; i + 1 < own.length; i++) expect(own[i + 1]?.u0).toBeCloseTo(own[i]?.u1 ?? 0, 9);
    });
  });

  it("sits on the cut, never over an opening the cut passes through, nor over a doorway once its walling goes", () => {
    expect(copingBase(1.96)).toBe(1.96);
    expect(copingBase(100)).toBe(WALL_BODY_TOP);
    const arch = HALL_OPENINGS.find((opening) => opening.id === "arch-centre");
    if (arch === undefined) throw new Error("arch");
    expect(copingShown(0, arch.centre, 1.96)).toBe(false);
    expect(copingShown(0, arch.centre, 6.7)).toBe(true);
    for (const slot of DOOR_SLOTS) {
      const middle = (slot.u0 + slot.u1) / 2;
      expect(copingShown(slot.wall, middle, LINTEL_RELEASE - 0.5)).toBe(false);
      expect(copingShown(slot.wall, middle, 6.7)).toBe(true);
    }
    // Between openings the top shows at any cut.
    expect(copingShown(2, 5.0, 1.96)).toBe(true);
  });

  it("builds its material, the glint real on desktops and drawn on phones", () => {
    const section = new HallSectionUniforms();
    const mood = new HallMoodUniforms();
    for (const fake of [false, true]) expect(createCopingMaterial(section, mood, fake).name).toBe("grand-hall-coping");
  });
});

describe("the beyond's photographs", () => {
  it("are published at their stated sizes and match their record", () => {
    expect(record.atlas).toEqual([...BEYOND_ATLAS.size]);
    for (const [file, size] of [[BEYOND_ATLAS.files.full, [832, 640]], [BEYOND_ATLAS.files.half, [416, 320]]] as const) {
      const bytes = readFileSync(path.join(PUBLIC, file));
      expect(webpSize(bytes)).toEqual(size);
      expect(record.files[file]?.size).toEqual(size);
      expect(record.files[file]?.bytes).toBe(bytes.length);
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(record.files[file]?.sha256);
    }
    // A phone's whole atlas, with its mips, under 1 MB of texture.
    expect(416 * 320 * 4 * (4 / 3)).toBeLessThan(1_000_000);
    const surfaces = new Map(record.surfaces.map((surface) => [surface.name, surface]));
    for (const [name, map] of [["saloon-floor", BEYOND_ATLAS.saloonFloor], ["landing-floor", BEYOND_ATLAS.landingFloor]] as const) {
      const surface = surfaces.get(name);
      expect(surface?.rect).toEqual([...map.rect]);
      expect(surface?.medianSrgb).toEqual([...map.median]);
      expect(surface?.map.x0).toBe(map.x0);
      expect(surface?.map.z0).toBe(map.z0);
      expect(surface?.map.ppm).toBe(map.ppm);
      // About 0.15 megapixels a floor.
      expect(map.rect[2] * map.rect[3]).toBeGreaterThan(100_000);
      expect(map.rect[2] * map.rect[3]).toBeLessThan(200_000);
    }
    for (const lining of BEYOND_ATLAS.linings) {
      const surface = surfaces.get(lining.opening === "door-end" ? "end-door-lining" : "main-door-lining");
      expect(surface?.rect).toEqual([...lining.rect]);
      expect(surface?.medianSrgb).toEqual([...lining.median]);
      expect(Number(surface?.map.u0)).toBeCloseTo(lining.u0, 6);
      expect(Number(surface?.map.u1)).toBeCloseTo(lining.u1, 6);
      expect(surface?.map.depth).toBe(lining.depth);
      expect(surface?.map.head).toBe(lining.head);
      const opening = HALL_OPENINGS.find((entry) => entry.id === lining.opening);
      expect(lining.u0).toBeCloseTo((opening?.centre ?? 0) - (opening?.width ?? 0) / 2, 6);
      expect(lining.depth).toBe(HALL_DOORS.find((door) => door.opening === lining.opening)?.depth);
    }
  });

  it("load once, the first time they are asked for, at the survey's revision, half size on phones", () => {
    const photos = new HallBeyondPhotos();
    photos.sample(uv());
    expect(photos.status).toBe("idle");
    photos.load(1, () => { /* settled */ });
    photos.load(1, () => { /* settled */ });
    expect(recorded.loads).toHaveLength(1);
    expect(recorded.loads[0]?.url).toBe(`/rooms/grand-hall/survey-2026-07-11/beyond-832.webp?r=${String(HALL_SURVEY_REVISION)}`);
    expect(recorded.options).toEqual([{ imageOrientation: "flipY", premultiplyAlpha: "none" }]);
    expect(beyondAtlasUrl(0.5)).toContain("beyond-416.webp");
    photos.dispose();
  });

  it("cross-fade in over 200 ms once they arrive, at once under reduced motion, and keep the medians if they fail", () => {
    const photos = new HallBeyondPhotos();
    const node = photos.sample(uv());
    const settled: boolean[] = [];
    photos.load(1, (loaded) => { settled.push(loaded); });
    expect(photos.step(0.1, () => false)).toBe(false);
    const close = vi.fn();
    recorded.loads[0]?.onLoad({ width: 832, height: 640, close });
    expect(settled).toEqual([true]);
    expect(node.value).toBeInstanceOf(Texture);
    expect(node.value.flipY).toBe(false);
    expect(photos.step(BEYOND_PHOTO_FADE / 2, () => false)).toBe(true);
    expect(photos.mix.value).toBeCloseTo(0.5, 6);
    expect(photos.step(BEYOND_PHOTO_FADE, () => false)).toBe(false);
    expect(photos.mix.value).toBe(1);
    photos.dispose();
    expect(close).toHaveBeenCalledTimes(1);

    const reduced = new HallBeyondPhotos();
    reduced.load(1, () => { /* settled */ });
    recorded.loads[1]?.onLoad({ width: 832, height: 640, close: vi.fn() });
    expect(reduced.step(0.001, () => true)).toBe(false);
    expect(reduced.mix.value).toBe(1);
    reduced.dispose();

    const failing = new HallBeyondPhotos();
    const outcome: boolean[] = [];
    failing.load(1, (loaded) => { outcome.push(loaded); });
    recorded.loads[2]?.onError();
    expect(outcome).toEqual([false]);
    expect(failing.status).toBe("failed");
    expect(failing.step(1, () => false)).toBe(false);
    expect(failing.mix.value).toBe(0);
    failing.dispose();
  });
});

describe("the section styles", () => {
  it("are complete: each its finish, its leaves and what lies beyond", () => {
    expect(SECTION_PRESETS.ashlar).toMatchObject({ light: "room", interiorFaces: true, liningPhotos: true, coping: false, leaves: "room", beyond: "photographs" });
    expect(SECTION_PRESETS.atelier).toMatchObject({ light: "card", leaves: "card", beyond: "first-floor", coping: false, outer: "#dbd1c2", core: "#c7b8a3" });
    expect(SECTION_PRESETS.nocturne).toMatchObject({ coping: true, beyond: "pools", outer: "#1d1814", core: "#1d1814" });
  });

  it("build every material, with and without the sun, for desktops and phones", () => {
    const section = new HallSectionUniforms();
    const mood = new HallMoodUniforms();
    const textures = { mahoganyDark: new Texture() };
    for (const preset of Object.values(SECTION_PRESETS)) {
      for (const options of [{ sunlit: false, multisampled: false }, { sunlit: true, multisampled: true }]) {
        const photos = new HallBeyondPhotos();
        const built = createHallSection(section, mood, { preset, ...options, textures, beyond: photos });
        expect(built.materials.body.name).toBe("grand-hall-wall-body");
        expect(built.coping !== null).toBe(preset.coping);
        built.dispose();
        photos.dispose();
      }
      const leaves = createDoorLeafMaterials(textures, new HallPhotos(), mood, section, new DoorSwingUniforms(), null, { card: preset.leaves === "card" });
      expect(leaves.size).toBe(4);
      for (const material of leaves.values()) material.dispose();
    }
    const photos = new HallBeyondPhotos();
    expect(createBeyondFloorMaterial(context(), photos).name).toBe("grand-hall-beyond-floors");
    expect(createBeyondSolidMaterial(context(), textures).name).toBe("grand-hall-beyond-solids");
    expect(createBeyondPoolMaterial(context(), 1).name).toBe("grand-hall-beyond-pools");
    expect(createFirstFloorCardMaterial(context()).name).toBe("grand-hall-first-floor-card");
    photos.dispose();
  });

  it("never sample the sun's shadow map on the cut walls, whose normal offset blacked out their tops' occlusion", () => {
    // The map's node reads normalWorld (three's ShadowNode normal bias); in these unlit materials it
    // put the pass's normal target out of step, and the ambient occlusion went black in speckles on
    // Atelier's cut tops (S3d, ?pipeline=ao). The first floor's card, apart from the hall, keeps it.
    const sun = createSunCaster({ name: "test-sun", box: { min: [-1, 0, -1], max: [1, 1, 1] }, mapSize: 256, reach: 1 });
    const section = new HallSectionUniforms();
    const mood = new HallMoodUniforms();
    const textures = { mahoganyDark: new Texture() };
    for (const preset of Object.values(SECTION_PRESETS)) {
      const photos = new HallBeyondPhotos();
      const built = createHallSection(section, mood, { preset, sunlit: true, sun, textures, beyond: photos });
      const materials = [built.materials.body, built.materials.cap, built.materials.plinth, ...(built.coping === null ? [] : [built.coping.material])];
      for (const material of materials) expect(samplesShadowMap(material)).toBe(false);
      built.dispose();
      photos.dispose();
    }
    expect(samplesShadowMap(createFirstFloorCardMaterial({ ...context(), sun }))).toBe(true);
    sun.dispose();
  });
});

/** Whether a node material's graph reads a shadow map (three flags its shadow nodes isShadowBaseNode; hall-sun.ts). */
function samplesShadowMap(material: Material): boolean {
  if (!(material instanceof NodeMaterial)) return false;
  let found = false;
  for (const node of [material.colorNode, material.opacityNode, material.maskNode, material.positionNode]) {
    node?.traverse((child) => { if ("isShadowBaseNode" in child && child.isShadowBaseNode === true) found = true; });
  }
  return found;
}

/** Whether a node graph reads every one of `nodes`, compared by id (TSL hands out proxies of its nodes). */
function graphReads(root: Node | null, nodes: readonly { readonly id: number }[]): boolean {
  if (root === null) return false;
  const seen = new Set<number>();
  root.traverse((child) => { seen.add(child.id); });
  return nodes.every((node) => seen.has(node.id));
}

/** Whether a node graph reads the vertex attribute `name` (three r186's AttributeNode keeps it as _attributeName). */
function graphReadsAttribute(root: Node | null, name: string): boolean {
  if (root === null) return false;
  let found = false;
  root.traverse((child) => { if (Reflect.get(child, "_attributeName") === name) found = true; });
  return found;
}

describe("what stands past the hall's walls goes with their cuts, and stays closed", () => {
  type Point = [number, number, number];
  interface Triangle {
    readonly corners: readonly [Point, Point, Point];
    /** Each corner's aPiece: its piece's anchor and foot. */
    readonly pieces: readonly [Point, Point, Point];
    /** aBeyond's code (CARD_PART on the card). */
    readonly code: number;
  }
  /** Every triangle of one of the beyond's volumes. */
  const trianglesOf = (geometry: BufferGeometry): Triangle[] => {
    const position = geometry.getAttribute("position");
    const piece = geometry.getAttribute("aPiece");
    const tags = geometry.getAttribute("aBeyond");
    const index = geometry.getIndex();
    const count = index === null ? position.count : index.count;
    const at = (i: number): number => (index === null ? i : index.getX(i));
    const point = (i: number): Point => [position.getX(i), position.getY(i), position.getZ(i)];
    const pieceOf = (i: number): Point => [piece.getX(i), piece.getY(i), piece.getZ(i)];
    const out: Triangle[] = [];
    for (let t = 0; t + 2 < count; t += 3) {
      const a = at(t);
      const b = at(t + 1);
      const c = at(t + 2);
      out.push({ corners: [point(a), point(b), point(c)], pieces: [pieceOf(a), pieceOf(b), pieceOf(c)], code: tags.getY(a) });
    }
    return out;
  };
  const card = trianglesOf(buildFirstFloorCard(firstFloor(), true));
  const joinery = trianglesOf(buildBeyondSolids());
  const VOLUMES = [{ name: "the first floor's card", triangles: card }, { name: "the joinery", triangles: joinery }] as const;
  /** A triangle as its piece's rule draws it under `cuts` (beyondPieceAt), or null when its piece is gone. */
  const drawn = (triangle: Triangle, cuts: readonly number[]): [Point, Point, Point] | null => {
    const [p0, p1, p2] = triangle.corners;
    const [k0, k1, k2] = triangle.pieces;
    const a = beyondPieceAt(p0, k0, cuts);
    const b = beyondPieceAt(p1, k1, cuts);
    const c = beyondPieceAt(p2, k2, cuts);
    return a === null || b === null || c === null ? null : [a, b, c];
  };
  const unchanged = (triangle: Triangle, cuts: readonly number[]): boolean => {
    const placed = drawn(triangle, cuts);
    return placed !== null && placed.every((p, k) => p[1] === triangle.corners[k]?.[1]);
  };
  const pastDoorWall = (triangle: Triangle): boolean => triangle.pieces[0][2] > HALL_HALF_WIDTH;
  const floorPoints = (): Point[] => {
    const position = buildBeyondFloors().getAttribute("position");
    const out: Point[] = [];
    for (let i = 0; i < position.count; i++) out.push([position.getX(i), position.getY(i), position.getZ(i)]);
    return out;
  };
  const CANVASES = [[1440, 748], [1920, 928], [1366, 616], [2560, 1288], [1180, 668], [1920, 801], [1920, 768], [1366, 489], [1366, 456], [1536, 552], [1280, 408], [3440, 1288], [5120, 1288], [1280, 872], [1600, 1048]] as const;

  it("names each wall's far side from the hall's own walls (hall-spec.ts), in their order", () => {
    BEYOND_WALL_SIDES.forEach((side, index) => {
      const wall = HALL_WALLS[side.wall];
      if (wall === undefined) throw new Error(`no wall ${String(side.wall)}`);
      const k = side.axis === "x" ? 0 : 2;
      expect(side.wall).toBe(index);
      // The wall stands in the side's plane and faces into the hall, away from what lies past it.
      expect(wall.origin[k]).toBeCloseTo(side.sign * side.edge, 9);
      expect(wall.normal[k] * side.sign).toBeLessThan(0);
    });
  });

  it("builds the GPU's copy with the operations its names say (three r186's nodes)", () => {
    // The rule is one function over NODE_CUTS and NUMBER_CUTS (hall-beyond-cut.ts); the node arithmetic is the only
    // part the CPU cases do not run.
    const a = float(1);
    const b = float(2);
    // r186 hands an expression out wrapped in a VarNode (its intent); the operation is that VarNode's node.
    const inner = (node: unknown): unknown => (typeof node === "object" && node !== null && Reflect.get(node, "isVarNode") === true ? Reflect.get(node, "node") : node);
    const field = (node: unknown, key: string): unknown => {
      const n = inner(node);
      return typeof n === "object" && n !== null ? Reflect.get(n, key) : undefined;
    };
    const idOf = (node: unknown): unknown => (typeof node === "object" && node !== null ? Reflect.get(node, "id") : undefined);
    const greater = NODE_CUTS.greaterThan(a, b);
    expect(field(greater, "op")).toBe(">");
    expect([idOf(field(greater, "aNode")), idOf(field(greater, "bNode"))]).toEqual([a.id, b.id]);
    const less = NODE_CUTS.lessThan(a, b);
    expect(field(less, "op")).toBe("<");
    expect([idOf(field(less, "aNode")), idOf(field(less, "bNode"))]).toEqual([a.id, b.id]);
    // The snap's own test (#512's fifth review, PC2): the cut at most the snapped foot, in that order.
    const most = NODE_CUTS.atMost(a, b);
    expect(field(most, "op")).toBe("<=");
    expect([idOf(field(most, "aNode")), idOf(field(most, "bNode"))]).toEqual([a.id, b.id]);
    const scaled = NODE_CUTS.scale(a, -1);
    expect(field(scaled, "op")).toBe("*");
    expect(idOf(field(scaled, "aNode"))).toBe(a.id);
    expect(field(field(scaled, "bNode"), "value")).toBe(-1);
    const shifted = NODE_CUTS.shift(a, 0.5);
    expect(field(shifted, "op")).toBe("+");
    expect(idOf(field(shifted, "aNode"))).toBe(a.id);
    expect(field(field(shifted, "bNode"), "value")).toBe(0.5);
    const least = NODE_CUTS.min(a, b);
    expect(field(least, "method")).toBe("min");
    expect([idOf(field(least, "aNode")), idOf(field(least, "bNode"))]).toEqual([a.id, b.id]);
    const chosen = NODE_CUTS.select(less, a, b);
    expect([idOf(field(chosen, "condNode")), idOf(field(chosen, "ifNode")), idOf(field(chosen, "elseNode"))]).toEqual([less.id, a.id, b.id]);
    expect(field(NODE_CUTS.constant(7), "value")).toBe(7);
  });

  it("splits the volumes where the walls' planes cross them: each triangle in its piece's cell, its corners one piece", () => {
    // A piece takes its cut at one anchor: a triangle across a plane would slope from one cut down to the other.
    const inSpan = (value: number, i: number, edge: number): boolean => (i === 0 ? value <= -edge + 1e-6 : i === 2 ? value >= edge - 1e-6 : Math.abs(value) <= edge + 1e-6);
    for (const { name, triangles } of VOLUMES) {
      expect(triangles.length, name).toBeGreaterThan(300);
      let outside = 0;
      let mixed = 0;
      for (const { corners, pieces } of triangles) {
        const [first] = pieces;
        const cell = beyondCellOf(first[0], first[2]);
        if (pieces.some((piece) => piece[0] !== first[0] || piece[1] !== first[1] || piece[2] !== first[2])) mixed += 1;
        if (corners.some(([x, , z]) => !inSpan(x, cell.ix, HALL_HALF_LENGTH) || !inSpan(z, cell.iz, HALL_HALF_WIDTH))) outside += 1;
      }
      expect({ name, outside, mixed }).toEqual({ name, outside: 0, mixed: 0 });
    }
    // The card's walls that wrap round the hall's ends are split: pieces in the corners past two walls.
    expect(card.some((t) => Math.abs(t.pieces[0][0]) > HALL_HALF_LENGTH && t.pieces[0][2] > HALL_HALF_WIDTH)).toBe(true);
  });

  it("takes away everything past the stage's fourth wall on every stage canvas, and changes nothing else", () => {
    const floors = floorPoints().filter((p) => p[2] > HALL_HALF_WIDTH + 0.01 && p[1] > -0.5);
    expect(floors.length).toBeGreaterThan(10);
    for (const [width, height] of CANVASES) {
      const framing = hallStageFraming(width, height, 48);
      expect(framing).not.toBeNull();
      if (framing === null) continue;
      // The walls' targets as the hall's model takes them each frame: the door wall, the stage's fourth, under the floor.
      const cuts = hallWallTargets("overview", framing.position, true);
      expect(cuts[2]).toBe(STAGE_NEAR_CUT_M);
      for (const { name, triangles } of VOLUMES) {
        const past = triangles.filter(pastDoorWall);
        expect(past.length, name).toBeGreaterThan(0);
        expect(past.filter((t) => drawn(t, cuts) !== null).length, `${name} at ${String(width)}x${String(height)}`).toBe(0);
        expect(triangles.filter((t) => !pastDoorWall(t) && !unchanged(t, cuts)).length, name).toBe(0);
      }
      expect(floors.filter((p) => beyondKeptAt(p, cuts)).length).toBe(0);
    }
  });

  it("keeps every piece whole under the dado rail's cut from the Room pose, Plan's and a walk's", () => {
    // The default planner from its Room pose, behind the door wall: that wall cut through the dado rail (1.92 m).
    const room = hallWallTargets("overview", [10.2, 12.6, 13.2], false);
    const plan = hallWallTargets("plan", [10.2, 12.6, 13.2], false);
    const walk = hallWallTargets("walk", [0, 1.6, 0], false);
    const floors = floorPoints();
    for (const cuts of [room, plan, walk]) {
      for (const { name, triangles } of VOLUMES) expect(triangles.filter((t) => !unchanged(t, cuts)).length, name).toBe(0);
      expect(floors.filter((p) => !beyondKeptAt(p, cuts)).length).toBe(0);
    }
  });

  it("brings what stands past a wall the camera is low behind down to that wall's cut, the parts above it gone (the T-777 low camera)", () => {
    const cuts = hallWallTargets("overview", [-8, 1.3, 9], false);
    expect(cuts[2]).toBeCloseTo(0.7, 9);
    for (const { name, triangles } of VOLUMES) {
      const past = triangles.filter(pastDoorWall);
      const kept = past.map((t) => drawn(t, cuts)).filter((t): t is [Point, Point, Point] => t !== null);
      expect(Math.max(...kept.flatMap((t) => t.map((p) => p[1]))), name).toBeLessThanOrEqual(0.7 + 1e-9);
      expect(kept.length, name).toBeGreaterThan(0);
    }
    // The landing's rail, the newels' caps and finials stand wholly above 0.7 m: gone, not flattened onto the posts.
    expect(joinery.filter((t) => pastDoorWall(t) && t.pieces[0][1] > 0.7 && drawn(t, cuts) !== null).length).toBe(0);
    expect(joinery.filter((t) => t.pieces[0][1] > 0.7).length).toBeGreaterThan(50);
  });

  it("shows no hollow where a cut takes a volume, at a 32:9 stage and the T-777 low cameras, where the mask alone opened them", () => {
    const wide = hallStageFraming(5120, 1288, 48);
    if (wide === null) throw new Error("no stage at 32:9");
    const scenes = [
      { name: "Atelier's card on the stage at 32:9", triangles: card, eye: stageEye(wide, 1280, 322), cuts: hallWallTargets("overview", wide.position, true), least: 300 },
      { name: "Atelier's card from the low camera at the fireplace corner", triangles: card, eye: lookingEye([-8, 1.3, 9], [-10.5, 0.4, 5.3], 50, 960, 400), cuts: hallWallTargets("overview", [-8, 1.3, 9], false), least: 300 },
      // The dado stands only 3.9 cm proud: from the low camera at the end corner, a 15 degree lens on it.
      { name: "the Saloon's dado from the low camera at the end corner", triangles: joinery, eye: lookingEye([8, 1.3, 9], [10.35, 0.7, 6.45], 15, 960, 400), cuts: hallWallTargets("overview", [8, 1.3, 9], false), least: 10 },
      { name: "the landing's balustrade from the low camera", triangles: joinery, eye: lookingEye([-8, 1.3, 9], [0, 0.5, 8], 50, 960, 400), cuts: hallWallTargets("overview", [-8, 1.3, 9], false), least: 10 },
    ];
    for (const scene of scenes) {
      // As the build before #512's third review drew them: the mask alone, and no ends where a plane splits a wall.
      const masked = zBuffer(scene.triangles.filter((t) => t.code !== CARD_PART.end).map((t) => t.corners), scene.eye, (p) => beyondKeptAt(p, scene.cuts));
      const clamped = zBuffer(scene.triangles.flatMap((t) => { const placed = drawn(t, scene.cuts); return placed === null ? [] : [placed]; }), scene.eye, null);
      expect(masked.open, `${scene.name}: the mask alone`).toBeGreaterThanOrEqual(scene.least);
      expect(clamped.covered, `${scene.name}: in sight`).toBeGreaterThan(500);
      expect(clamped.open, `${scene.name}: ${String(clamped.open)} open of ${String(clamped.covered)}`).toBe(0);
    }
  });

  it("is drawn by the rule the tests run: the floors' masks and the volumes' clamp read the four walls' cuts, the volumes their pieces", () => {
    const shared = context();
    const photos = new HallBeyondPhotos();
    const walls = shared.section.cuts.slice(0, 4);
    const masked = [createBeyondFloorMaterial(shared, photos), createBeyondPoolMaterial(shared, 1)];
    const clamped = [createBeyondSolidMaterial(shared, { mahoganyDark: new Texture() }), createFirstFloorCardMaterial(shared)];
    for (const material of masked) expect(graphReads(material.maskNode, walls), material.name).toBe(true);
    for (const material of clamped) {
      expect(material.maskNode, material.name).toBeNull();
      expect(graphReads(material.positionNode, walls), material.name).toBe(true);
      expect(graphReadsAttribute(material.positionNode, "aPiece"), material.name).toBe(true);
    }
    for (const material of [...masked, ...clamped]) material.dispose();
    photos.dispose();
  });

  it("cuts the turned work band by band: at no cut from 2 cm to 1.25 m, nor at or just over a joint, under any wall, do two faces lie on each other in its plane (#512's fourth and fifth reviews, OS1, PT4)", () => {
    // Each wall cut alone, and the door wall's two corners (with the end wall, with the fireplace wall), as the GPU
    // takes a cut (a 32-bit float): every centimetre, and at each part's foot (its joint with the part under it), the
    // next float over it, and either side of the joint's snap as the GPU adds it, where a sliver of a part would lie on
    // the top of the part under it. Two faces turned the same way within 0.1 mm of the cut's plane, which no depth
    // buffer tells apart, may not overlap in plan: they would flicker against each other, as a turning's rings did,
    // clamped onto the cut with their radii whole. Faces back to back never draw together. Over the joinery and the
    // first floor's card; the hall's own bodies are cut by their own rule (hall-section.ts) and are not swept here.
    const CONFIGS: readonly { readonly name: string; readonly walls: readonly number[] }[] = [
      { name: "the window wall", walls: [0] }, { name: "the end wall", walls: [1] }, { name: "the door wall", walls: [2] },
      { name: "the fireplace wall", walls: [3] }, { name: "the door and end walls", walls: [2, 1] }, { name: "the door and fireplace walls", walls: [2, 3] },
    ];
    const centimetres = Array.from({ length: 124 }, (_, k) => Math.fround((k + 2) / 100));
    const overlapping: string[] = [];
    let jointSamples = 0;
    let doorCentimetresWithFaces = 0;
    for (const { name, triangles } of VOLUMES) {
      // The feet as the GPU reads them, from aPiece (32-bit floats), and each snap as the GPU adds it.
      const feet = [...new Set(triangles.map((t) => t.pieces[0][1]))];
      const joints = feet.flatMap((foot) => {
        const snapped = Math.fround(foot + Math.fround(BEYOND_JOINT));
        return [foot, nextFloat32(foot), snapped, nextFloat32(snapped)];
      });
      const sweep = [...new Set([...centimetres, ...joints])].filter((cut) => cut > 0).sort((p, q) => p - q);
      jointSamples += sweep.length - centimetres.length;
      // A face can lie in a cut's plane only if none of its corners stands more than 0.1 mm under the cut.
      const byLowest = triangles.map((t) => ({ t, lowest: Math.min(t.corners[0][1], t.corners[1][1], t.corners[2][1]) })).sort((p, q) => q.lowest - p.lowest);
      for (const config of CONFIGS) {
        for (const cut of sweep) {
          const cuts = [0, 1, 2, 3].map((wall) => (config.walls.includes(wall) ? cut : BEYOND_UNCUT));
          const up: FlatTriangle[] = [];
          const down: FlatTriangle[] = [];
          for (const { t, lowest } of byLowest) {
            if (lowest < cut - 1e-4) break;
            const placed = drawn(t, cuts);
            if (placed === null || placed.some((p) => Math.abs(p[1] - cut) > 1e-4)) continue;
            const [a, b, c] = placed;
            const plan: FlatTriangle = [[a[0], a[2]], [b[0], b[2]], [c[0], c[2]]];
            // Flat in plan, a triangle faces up when it winds clockwise in (x, z).
            const area = flatArea(plan);
            if (area < -1e-10) up.push(plan);
            else if (area > 1e-10) down.push(plan);
          }
          if (name === "the joinery" && config.name === "the door wall" && up.length + down.length > 0 && centimetres.includes(cut)) doorCentimetresWithFaces += 1;
          const pairs = overlapPairs(up) + overlapPairs(down);
          if (pairs > 0) overlapping.push(`${name} under ${config.name} at ${cut.toFixed(7)} m: ${String(pairs)} pairs`);
        }
      }
    }
    // (Soft, so the cameras below report their counts as well when it fails.)
    expect.soft(overlapping.length, overlapping.slice(0, 40).join("; ")).toBe(0);
    // The joints are swept: besides the centimetres, the float over each foot and either side of its snap.
    expect(jointSamples).toBeGreaterThan(50);
    // Under the door wall every centimetre from 2 cm to 1.20 m lays a face of the joinery in the cut's plane (a band's
    // lid, a box's top, the rail's); from 1.18 m only the dado's cap rail does (the finials' tips are cones), and at
    // 1.21 m nothing.
    expect(doorCentimetresWithFaces).toBe(119);
    // The lead's two cameras: the eye 0.8 m high behind the door wall, toward the landing (its cut 0.2 m, through
    // the balusters' vases), and the near finial (its cut 1.07 m, through the finials' first band). Nothing shows a
    // turning's inside, and nothing flickers.
    const cameras = [
      { name: "the eye 0.8 m high behind the door wall", origin: [0.5, 0.8, 6.0] as const, target: [0, 0.3, 8.07] as const, cut: 0.2 },
      { name: "the near finial", origin: [2.0, 1.67, 9.4] as const, target: [1.14, 1.0, 8.16] as const, cut: 1.07 },
    ];
    const seen = cameras.map((camera) => {
      const cuts = hallWallTargets("overview", camera.origin, false);
      const placed = joinery.flatMap((t) => {
        const p = drawn(t, cuts);
        return p === null ? [] : [p];
      });
      const counts = zBuffer(placed, lookingEye(camera.origin, camera.target, 55, 1920, 953), null, true);
      return { scene: camera.name, cut: Number((cuts[2] ?? 0).toFixed(6)), open: counts.open, coplanar: counts.coplanar, covered: counts.covered };
    });
    const counts = seen.map(({ scene, cut, open, coplanar }) => ({ scene, cut, open, coplanar }));
    expect(counts, JSON.stringify(seen)).toEqual(cameras.map((camera) => ({ scene: camera.name, cut: camera.cut, open: 0, coplanar: 0 })));
    for (const { scene, covered } of seen) expect(covered, `${scene}: in sight`).toBeGreaterThan(50_000);
  });

  it("turns the rail's faces outward: from the Room pose and a close orbit nothing of the landing's shows its inside or flickers (#512's fourth review, OS2)", () => {
    // The rail was wound inside out from T-652: its top faced down, and its underside up, in its balusters' heads' plane.
    const scenes = [
      { name: "the Room pose", origin: [10.2, 12.6, 13.2] as const, target: [0, 0.6, 0] as const, least: 2_000 },
      { name: "a close orbit over the landing past the main door", origin: [1.2, 2.3, 6.4] as const, target: [0, 0.78, 8.07] as const, least: 100_000 },
    ];
    const seen = scenes.map((scene) => {
      const cuts = hallWallTargets("overview", scene.origin, false);
      const placed = joinery.flatMap((t) => {
        const p = drawn(t, cuts);
        return p === null ? [] : [p];
      });
      // The default planner's lens (PlannerScene.tsx), at the window the lead measured in.
      return { scene, ...zBuffer(placed, lookingEye(scene.origin, scene.target, 55, 1920, 953), null, true) };
    });
    const counts = seen.map(({ scene, open, coplanar }) => ({ scene: scene.name, open, coplanar }));
    expect(counts, JSON.stringify(counts)).toEqual(scenes.map((scene) => ({ scene: scene.name, open: 0, coplanar: 0 })));
    for (const { scene, covered } of seen) expect(covered, `${scene.name}: in sight`).toBeGreaterThan(scene.least);
  });

  it("stands each part of the joinery on its foot: the lowest of its own faces, and its vertices' pieces' (#512's fourth review, OC3)", () => {
    const solids = buildBeyondSolids();
    const parts = partsOf(solids);
    const position = solids.getAttribute("position");
    const piece = solids.getAttribute("aPiece");
    const index = solids.getIndex();
    if (index === null) throw new Error("indexed");
    // Each vertex is one part's, and each face's corners are all its part's.
    const owner = new Int32Array(position.count).fill(-1);
    let twice = 0;
    parts.forEach((part, k) => {
      for (const [first, count] of part.runs) {
        for (let v = first; v < first + count; v++) {
          if ((owner[v] ?? -1) !== -1) twice += 1;
          owner[v] = k;
        }
      }
    });
    const lowest = parts.map(() => Number.POSITIVE_INFINITY);
    let mixed = 0;
    for (let t = 0; t + 2 < index.count; t += 3) {
      const corners = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
      const k = owner[corners[0] ?? 0] ?? -1;
      if (k < 0 || corners.some((v) => owner[v] !== k)) {
        mixed += 1;
        continue;
      }
      lowest[k] = Math.min(lowest[k] ?? Number.POSITIVE_INFINITY, ...corners.map((v) => position.getY(v)));
    }
    const wrong = parts.flatMap((part, k) => {
      const foot = Math.fround(part.foot);
      const feet = new Set<number>();
      for (const [first, count] of part.runs) for (let v = first; v < first + count; v++) feet.add(piece.getY(v));
      const right = lowest[k] === foot && feet.size === 1 && feet.has(foot);
      return right ? [] : [`part ${String(k)}: foot ${String(part.foot)}, its faces' lowest ${String(lowest[k])}, its pieces' ${[...feet].join(" ")}`];
    });
    expect({ unowned: [...owner].filter((k) => k < 0).length, twice, mixed, wrong }).toEqual({ unowned: 0, twice: 0, mixed: 0, wrong: [] });
    // The newels' plinths, posts, caps and finials' bands, the rail, the curb, the balusters' bands and the dado.
    expect(parts.length).toBeGreaterThan(100);
  });

  it("draws on the GPU what the tests run: the volumes' and the floors' node graphs, run on the CPU in 32-bit floats, agree with beyondPieceAt and beyondKeptAt, inside each joint's snap too (#512's fourth and fifth reviews, OC2, PC2)", () => {
    const shared = context();
    const photos = new HallBeyondPhotos();
    const volumes = [
      { name: "the first floor's card", material: createFirstFloorCardMaterial(shared), geometry: buildFirstFloorCard(firstFloor(), true) },
      { name: "the joinery", material: createBeyondSolidMaterial(shared, { mahoganyDark: new Texture() }), geometry: buildBeyondSolids() },
    ].map((volume) => ({ ...volume, place: compileNode(volume.material.positionNode, positionWorld.id) }));
    const floors = [createBeyondFloorMaterial(shared, photos), createBeyondPoolMaterial(shared, 1)].map((material) => ({ material, keep: compileNode(material.maskNode, positionWorld.id) }));
    // Points over the whole plan and on the walls' planes, at heights about the cuts, and the floors' own corners.
    const points: Vec[] = [...floorPoints()];
    for (let x = -13.5; x <= 13.5; x += 1.5) {
      for (let z = -8.5; z <= 8.5; z += 1) for (const y of [-0.2, 0.01, 0.6, 1.3]) points.push([x, y, z]);
    }
    for (const x of [-HALL_HALF_LENGTH, HALL_HALF_LENGTH]) for (const z of [-7, 0, 7]) points.push([x, 0.3, z]);
    for (const z of [-HALL_HALF_WIDTH, HALL_HALF_WIDTH]) for (const x of [-12, 0, 12]) points.push([x, 0.3, z]);
    // Cut sets whose walls' cuts all differ, so a wall read for another shows, and each wall cut alone.
    let seed = 7;
    const random = (): number => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    // Each cut a 32-bit float, as a uniform carries it to the GPU.
    const sets: number[][] = [];
    for (let i = 0; i < 8; i++) sets.push([0, 1, 2, 3].map(() => Math.fround(-0.3 + random() * 2)));
    for (let wall = 0; wall < 4; wall++) for (const height of [0.15, 1.1]) sets.push([0, 1, 2, 3].map((w) => Math.fround(w === wall ? height : BEYOND_UNCUT)));
    // And inside each foot's snap window, every wall cut alike (#512's fifth review, PC2): 1 mm over the foot, the
    // foot snapped as the GPU adds BEYOND_JOINT to it, and the floats either side of that.
    const feet = new Set<number>();
    for (const { geometry } of volumes) {
      const piece = geometry.getAttribute("aPiece");
      for (let v = 0; v < piece.count; v++) feet.add(piece.getY(v));
    }
    let windows = 0;
    for (const foot of feet) {
      const snapped = Math.fround(foot + Math.fround(BEYOND_JOINT));
      for (const cut of [Math.fround(foot + 0.001), prevFloat32(snapped), snapped, nextFloat32(snapped)]) {
        sets.push([cut, cut, cut, cut]);
        windows += 1;
      }
    }
    expect(windows).toBeGreaterThan(50);
    const COLLAPSED: Vec = [0, -50, 0];
    let compared = 0;
    let differ = 0;
    const examples: string[] = [];
    const note = (what: string): void => {
      differ += 1;
      if (examples.length < 4) examples.push(what);
    };
    for (const cuts of sets) {
      cuts.forEach((cut, wall) => { shared.section.set(wall, cut); });
      shared.section.set(4, 0);
      for (const { name, geometry, place } of volumes) {
        const position = geometry.getAttribute("position");
        const piece = geometry.getAttribute("aPiece");
        for (let v = 0; v < position.count; v++) {
          const corner: Vec = [position.getX(v), position.getY(v), position.getZ(v)];
          const anchor: Vec = [piece.getX(v), piece.getY(v), piece.getZ(v)];
          const gpu = place({ attributes: { aPiece: anchor }, varyings: { positionLocal: corner }, world: null });
          const cpu = beyondPieceAt(corner, anchor, cuts) ?? COLLAPSED;
          compared += 1;
          if (!sameValue(gpu, cpu)) note(`${name}, vertex ${String(v)} under ${cuts.join(" ")}: GPU ${String(gpu)}, CPU ${cpu.join(",")}`);
        }
      }
      for (const { material, keep } of floors) {
        for (const p of points) {
          const gpu = keep({ attributes: {}, varyings: {}, world: p });
          const cpu = beyondKeptAt(p, cuts);
          compared += 1;
          if (gpu !== cpu) note(`${material.name} at ${p.join(",")} under ${cuts.join(" ")}: GPU ${String(gpu)}, CPU ${String(cpu)}`);
        }
      }
    }
    // A walk puts the beyond's volumes away, whatever the cuts.
    shared.section.set(4, 100);
    for (const { name, geometry, place } of volumes) {
      const position = geometry.getAttribute("position");
      const piece = geometry.getAttribute("aPiece");
      for (let v = 0; v < position.count; v += 7) {
        const gpu = place({ attributes: { aPiece: [piece.getX(v), piece.getY(v), piece.getZ(v)] }, varyings: { positionLocal: [position.getX(v), position.getY(v), position.getZ(v)] }, world: null });
        compared += 1;
        if (!sameValue(gpu, COLLAPSED)) note(`${name} on a walk, vertex ${String(v)}: GPU ${String(gpu)}`);
      }
    }
    expect({ differ, examples }).toEqual({ differ: 0, examples: [] });
    expect(compared).toBeGreaterThan(100_000);
    for (const { material } of [...volumes, ...floors]) material.dispose();
    photos.dispose();
  });

  it("takes a piece at a cut exactly BEYOND_JOINT over its foot, as the GPU adds it, and draws it at the next float over (#512's fifth review, PC2)", () => {
    // In 32-bit floats, as the GPU computes it: gone while the cut is at most the foot plus BEYOND_JOINT. Every foot of
    // both volumes, each wall cut alike; a piece within the hall's span takes no wall's cut.
    const wrong: string[] = [];
    let feet = 0;
    for (const { name, triangles } of VOLUMES) {
      const byFoot = new Map<number, Triangle>();
      for (const t of triangles) {
        const piece = t.pieces[0];
        const cell = beyondCellOf(piece[0], piece[2]);
        if (!(cell.ix === 1 && cell.iz === 1) && !byFoot.has(piece[1])) byFoot.set(piece[1], t);
      }
      for (const [foot, t] of byFoot) {
        feet += 1;
        const snapped = Math.fround(foot + Math.fround(BEYOND_JOINT));
        const drawnAt = (cut: number): boolean => drawn(t, [cut, cut, cut, cut]) !== null;
        if (drawnAt(snapped)) wrong.push(`${name}: foot ${String(foot)} drawn at ${String(snapped)}`);
        if (!drawnAt(nextFloat32(snapped))) wrong.push(`${name}: foot ${String(foot)} gone at ${String(nextFloat32(snapped))}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(feet).toBeGreaterThan(14);
  });

  it("snaps a cut at a joint by enough to part the two lids by eight depth steps wherever the orbit can see them (#512's fifth review, PC3)", () => {
    // The default planner's camera (PlannerScene.tsx) has its near plane at 0.1 m, and its depth buffer resolves 2^-24 of
    // the depth range near its far end (24 bits, or a 32-bit float in [0.5, 1)): one step at a distance D is about
    // D^2 / (near * 2^24). A sliver's lid would stand at most BEYOND_JOINT over the lid under it; seen from an eye h over
    // them, a ray runs BEYOND_JOINT * D / h between their planes, and never less than BEYOND_JOINT (looking straight
    // down). Eight steps leave a margin for the rasteriser's own error in interpolating depth across a face.
    const near = 0.1;
    const step = (distance: number): number => (distance * distance) / (near * 2 ** 24);
    // The highest eye whose door wall's cut still passes through the joinery: the joinery's top, plus the clearance a
    // wall the camera stands behind keeps under the eye (GrandHallModel's wallCutHeight).
    const top = Math.max(...joinery.flatMap((t) => t.corners.map((p) => p[1])));
    const clearance = 1.5 - (hallWallTargets("overview", [0, 1.5, 30], false)[2] ?? Number.NaN);
    const eye = top + clearance;
    // Farthest from the joinery the orbit can stand with that eye: within its reach of its target and at least
    // 90 degrees less MAX_POLAR_ANGLE over it, the target within the pan bounds (lib/camera-rig.ts).
    const dimensions = { width: 2 * HALL_HALF_LENGTH, length: 2 * HALL_HALF_WIDTH, height: HALL_HEIGHT };
    const reach = Math.min(computeDistanceLimits(dimensions).maxDistance, eye / Math.cos(MAX_POLAR_ANGLE));
    const pan = computePanBounds(dimensions);
    const xs = joinery.flatMap((t) => t.corners.map((p) => p[0]));
    const zs = joinery.flatMap((t) => t.corners.map((p) => p[2]));
    let fromTarget = 0;
    for (const tx of [pan.minX, pan.maxX]) {
      for (const tz of [pan.minZ, pan.maxZ]) {
        for (const jx of [Math.min(...xs), Math.max(...xs)]) for (const jz of [Math.min(...zs), Math.max(...zs)]) fromTarget = Math.max(fromTarget, Math.hypot(jx - tx, jz - tz));
      }
    }
    const farthest = reach + fromTarget;
    const parted = (BEYOND_JOINT * Math.max(1, farthest / eye)) / step(farthest);
    expect(clearance).toBeGreaterThan(0);
    expect(parted, `the eye ${eye.toFixed(3)} m, the farthest ${farthest.toFixed(1)} m, one step ${(step(farthest) * 1000).toFixed(2)} mm`).toBeGreaterThanOrEqual(8);
    // And no more than 5 mm: the cut's top, under a snap, stays within that of the cut.
    expect(BEYOND_JOINT).toBeLessThanOrEqual(0.005);
  });
});

type Vec = readonly [number, number, number];
/** A point in plan, (x, z), and a triangle laid flat in plan. */
type Flat = readonly [number, number];
type FlatTriangle = readonly [Flat, Flat, Flat];

/** The next 32-bit float over `value` (a float32 of zero or more): the least step up a GPU's uniform can take. */
function nextFloat32(value: number): number {
  const floats = new Float32Array([value]);
  const bits = new Int32Array(floats.buffer);
  bits[0] = (bits[0] ?? 0) + 1;
  return floats[0] ?? value;
}

/** The 32-bit float under `value` (a float32 over zero): the least step down. */
function prevFloat32(value: number): number {
  const floats = new Float32Array([value]);
  const bits = new Int32Array(floats.buffer);
  bits[0] = (bits[0] ?? 0) - 1;
  return floats[0] ?? value;
}

/** How many pairs of flat triangles overlap with area (overlapInPlan): only pairs whose boxes in plan overlap are tested. */
function overlapPairs(flat: readonly FlatTriangle[]): number {
  const boxes = flat.map((t) => ({
    t, x0: Math.min(t[0][0], t[1][0], t[2][0]), x1: Math.max(t[0][0], t[1][0], t[2][0]),
    z0: Math.min(t[0][1], t[1][1], t[2][1]), z1: Math.max(t[0][1], t[1][1], t[2][1]),
  })).sort((p, q) => p.x0 - q.x0);
  let pairs = 0;
  boxes.forEach((p, i) => {
    for (let j = i + 1; j < boxes.length; j++) {
      const q = boxes[j];
      // Sorted by their left edges: once one starts at or past this one's right edge, the rest do too.
      if (q === undefined || q.x0 >= p.x1 - 1e-6) break;
      if (q.z0 < p.z1 - 1e-6 && p.z0 < q.z1 - 1e-6 && overlapInPlan(p.t, q.t)) pairs += 1;
    }
  });
  return pairs;
}

/** Twice a flat triangle's signed area. */
function flatArea([a, b, c]: FlatTriangle): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
}

/**
 * Whether two flat triangles overlap with area (the separating axis test,
 * strict: triangles that only touch, along an edge or at a corner, are apart).
 */
function overlapInPlan(p: FlatTriangle, q: FlatTriangle): boolean {
  for (const shape of [p, q]) {
    for (let i = 0; i < 3; i++) {
      const from = shape[i];
      const to = shape[(i + 1) % 3];
      if (from === undefined || to === undefined) continue;
      const axis: Flat = [to[1] - from[1], from[0] - to[0]];
      const length = Math.hypot(axis[0], axis[1]);
      if (length < 1e-12) continue;
      const along = (shape2: FlatTriangle): number[] => shape2.map((v) => (v[0] * axis[0] + v[1] * axis[1]) / length);
      const a = along(p);
      const b = along(q);
      // Apart along this axis, allowing a micrometre for float32 corners.
      if (Math.max(...a) <= Math.min(...b) + 1e-6 || Math.max(...b) <= Math.min(...a) + 1e-6) return false;
    }
  }
  return true;
}

/** The joinery's parts as buildBeyondSolids records them in its geometry's userData, checked as they are read. */
function partsOf(geometry: BufferGeometry): readonly BeyondPart[] {
  const parts: unknown = geometry.userData["parts"];
  if (!Array.isArray(parts)) throw new Error("the joinery records no parts");
  return parts.map((part: unknown, k): BeyondPart => {
    const foot: unknown = typeof part === "object" && part !== null ? Reflect.get(part, "foot") : undefined;
    const runs: unknown = typeof part === "object" && part !== null ? Reflect.get(part, "runs") : undefined;
    if (typeof foot !== "number" || !Array.isArray(runs)) throw new Error(`part ${String(k)} is not a foot and runs`);
    return {
      foot,
      runs: runs.map((run: unknown): [number, number] => {
        if (!Array.isArray(run) || run.length !== 2 || typeof run[0] !== "number" || typeof run[1] !== "number") throw new Error(`part ${String(k)} has a run that is not [first, count]`);
        return [run[0], run[1]];
      }),
    };
  });
}

/** A value a node graph computes: a float, a bool or a vector. */
type NodeValue = number | boolean | readonly number[];

/** What a vertex or fragment hands a node graph: its attributes, its varyings by name, and its world position. */
interface NodeInputs {
  readonly attributes: Readonly<Record<string, Vec>>;
  readonly varyings: Readonly<Record<string, Vec>>;
  readonly world: Vec | null;
}

function sameValue(a: NodeValue, b: NodeValue): boolean {
  if (typeof a !== "object" || typeof b !== "object") return a === b;
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

/**
 * Compiles a node graph of three r186's to run on the CPU: the kinds of node
 * the beyond's rules are built of, read by their fields (AttributeNode's
 * _attributeName, ConstNode's and UniformNode's value, VarNode's and
 * SubBuildNode's (type "SubBuild") node, VaryingNode's name, SplitNode's components, JoinNode's
 * nodes, OperatorNode's op, MathNode's method, ConditionalNode's three). The
 * node `worldId` (positionWorld, a function of the model's matrix) reads the
 * inputs' world point. Any other kind of node, or operation, throws: the case
 * cannot pass over a part of the graph it does not run. Uniforms are read as
 * the graph runs, so a case can set them between runs. It runs in 32-bit floats,
 * as the GPU does: every input, constant and uniform rounded as it is read, and
 * every sum and product as it is made (a minimum or a comparison of 32-bit
 * floats is exact), so a case can compare it with the CPU's rule at a boundary.
 */
function compileNode(root: unknown, worldId: number): (inputs: NodeInputs) => NodeValue {
  const made = new Map<object, (inputs: NodeInputs) => NodeValue>();
  const f32 = (value: NodeValue): NodeValue => (typeof value === "number" ? Math.fround(value) : typeof value === "boolean" ? value : value.map((v) => Math.fround(v)));
  const vector = (value: unknown): NodeValue => {
    if (typeof value === "number" || typeof value === "boolean") return value;
    if (typeof value === "object" && value !== null && "isVector3" in value) return [Reflect.get(value, "x"), Reflect.get(value, "y"), Reflect.get(value, "z")].map(Number);
    throw new Error(`a value the evaluator does not know: ${String(value)}`);
  };
  const number = (value: NodeValue): number => {
    if (typeof value !== "number") throw new Error(`a float expected, not ${String(value)}`);
    return value;
  };
  const truth = (value: NodeValue): boolean => {
    if (typeof value !== "boolean") throw new Error(`a bool expected, not ${String(value)}`);
    return value;
  };
  const compile = (node: unknown): ((inputs: NodeInputs) => NodeValue) => {
    if (typeof node !== "object" || node === null) throw new Error(`not a node: ${String(node)}`);
    const known = made.get(node);
    if (known !== undefined) return known;
    const fresh = make(node);
    made.set(node, fresh);
    return fresh;
  };
  const make = (node: object): ((inputs: NodeInputs) => NodeValue) => {
    const field = (key: string): unknown => Reflect.get(node, key);
    if (field("id") === worldId) {
      return (inputs) => {
        if (inputs.world === null) throw new Error("positionWorld read without a world point");
        return f32(inputs.world);
      };
    }
    const type = field("type");
    switch (type) {
      case "VarNode":
      case "SubBuild":
        return compile(field("node"));
      case "VaryingNode": {
        const name = field("name");
        const inner = compile(field("node"));
        return (inputs) => {
          const supplied = typeof name === "string" ? inputs.varyings[name] : undefined;
          return supplied === undefined ? inner(inputs) : f32(supplied);
        };
      }
      case "AttributeNode": {
        const name = field("_attributeName");
        return (inputs) => {
          const value = typeof name === "string" ? inputs.attributes[name] : undefined;
          if (value === undefined) throw new Error(`attribute ${String(name)} not handed in`);
          return f32(value);
        };
      }
      case "ConstNode": {
        const value = f32(vector(field("value")));
        return () => value;
      }
      case "UniformNode":
        return () => f32(vector(field("value")));
      case "SplitNode": {
        const inner = compile(field("node"));
        const components = field("components");
        if (typeof components !== "string") throw new Error("a SplitNode without components");
        const picks = Array.from({ length: components.length }, (_, i) => "xyzw".indexOf(components.charAt(i)));
        return (inputs) => {
          const value = inner(inputs);
          if (typeof value === "number" && components === "x") return value;
          if (typeof value !== "object") throw new Error(`split of ${String(value)}`);
          const out = picks.map((k) => value[k] ?? Number.NaN);
          return out.length === 1 ? (out[0] ?? Number.NaN) : out;
        };
      }
      case "JoinNode": {
        const nodes = field("nodes");
        if (!Array.isArray(nodes)) throw new Error("a JoinNode without nodes");
        const parts = nodes.map((part: unknown) => compile(part));
        return (inputs) => parts.flatMap((part) => {
          const value = part(inputs);
          if (typeof value === "boolean") throw new Error("a bool joined into a vector");
          return typeof value === "number" ? [value] : [...value];
        });
      }
      case "OperatorNode": {
        const op = field("op");
        const a = compile(field("aNode"));
        const b = compile(field("bNode"));
        switch (op) {
          case "*":
            return (inputs) => {
              const x = a(inputs);
              const y = b(inputs);
              if (typeof x === "number" && typeof y === "number") return Math.fround(x * y);
              if (typeof x === "object" && typeof y === "number") return x.map((v) => Math.fround(v * y));
              if (typeof x === "number" && typeof y === "object") return y.map((v) => Math.fround(v * x));
              throw new Error("a product the evaluator does not know");
            };
          case "+": return (inputs) => Math.fround(number(a(inputs)) + number(b(inputs)));
          case "<": return (inputs) => number(a(inputs)) < number(b(inputs));
          case ">": return (inputs) => number(a(inputs)) > number(b(inputs));
          case "<=": return (inputs) => number(a(inputs)) <= number(b(inputs));
          case "||": return (inputs) => truth(a(inputs)) || truth(b(inputs));
          case "&&": return (inputs) => truth(a(inputs)) && truth(b(inputs));
          default: throw new Error(`an operator the evaluator does not know: ${String(op)}`);
        }
      }
      case "MathNode": {
        const method = field("method");
        if (method !== "min" || (field("cNode") ?? null) !== null) throw new Error(`a math node the evaluator does not know: ${String(method)}`);
        const a = compile(field("aNode"));
        const b = compile(field("bNode"));
        return (inputs) => Math.min(number(a(inputs)), number(b(inputs)));
      }
      case "ConditionalNode": {
        const condition = compile(field("condNode"));
        const whenTrue = compile(field("ifNode"));
        const whenFalse = compile(field("elseNode"));
        return (inputs) => (truth(condition(inputs)) ? whenTrue(inputs) : whenFalse(inputs));
      }
      default:
        throw new Error(`a node the evaluator does not know: ${String(type)}`);
    }
  };
  return compile(root);
}
const sub3 = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot3 = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit3 = (a: Vec): Vec => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** A camera for the software z-buffer: its frame, and where a direction's tangents (across, up) fall, in pixels. */
interface Eye {
  readonly origin: Vec;
  readonly right: Vec;
  readonly up: Vec;
  readonly forward: Vec;
  readonly width: number;
  readonly height: number;
  readonly pixel: (across: number, upward: number) => readonly [number, number];
}

/** The stage's own lens (hall-stage.ts): level, toward the window wall, its canvas between the sight lines topRay and bottomRay. */
function stageEye(framing: HallStageFraming, width: number, height: number): Eye {
  const top = Math.tan(framing.topRay);
  const bottom = Math.tan(framing.bottomRay);
  const halfAcross = ((width / height) * (bottom - top)) / 2;
  return {
    origin: framing.position, right: [1, 0, 0], up: [0, 1, 0], forward: [0, 0, -1], width, height,
    pixel: (across, upward) => [((across / halfAcross + 1) / 2) * width, ((-upward - top) / (bottom - top)) * height],
  };
}

/** A camera at `origin` looking at `target`, `fov` degrees high, as the default planner's rig poses it. */
function lookingEye(origin: Vec, target: Vec, fov: number, width: number, height: number): Eye {
  const forward = unit3(sub3(target, origin));
  const right = unit3(cross3(forward, [0, 1, 0]));
  const up = cross3(right, forward);
  const tanUp = Math.tan((fov * Math.PI) / 360);
  const tanAcross = (tanUp * width) / height;
  return { origin, right, up, forward, width, height, pixel: (across, upward) => [((across / tanAcross + 1) / 2) * width, ((1 - upward / tanUp) / 2) * height] };
}

/** A screen fragment: the pixel's index and the depth there. */
type Visit = (at: number, depth: number) => void;

/**
 * Each pixel a triangle covers from `eye` (its centre inside the triangle),
 * with the depth there, perspective-correct, after clipping to the near plane;
 * `keep`, when given, drops fragments, as a mask does.
 */
function rasterise([a, b, c]: readonly [Vec, Vec, Vec], eye: Eye, keep: ((point: Vec) => boolean) | null, visit: Visit): void {
  const near = 0.05;
  interface Corner { readonly eye: Vec; readonly world: Vec }
  interface OnScreen { readonly x: number; readonly y: number; readonly depth: number; readonly world: Vec }
  const corners: Corner[] = [a, b, c].map((world) => {
    const d = sub3(world, eye.origin);
    return { eye: [dot3(d, eye.right), dot3(d, eye.up), dot3(d, eye.forward)], world };
  });
  // Clipped to the near plane (Sutherland-Hodgman on depth).
  const clipped: Corner[] = [];
  for (let i = 0; i < corners.length; i++) {
    const p = corners[i];
    const q = corners[(i + 1) % corners.length];
    if (p === undefined || q === undefined) continue;
    const dp = p.eye[2] - near;
    const dq = q.eye[2] - near;
    if (dp >= 0) clipped.push(p);
    if ((dp >= 0) !== (dq >= 0)) {
      const t = dp / (dp - dq);
      const mix = (u: Vec, v: Vec): Vec => [u[0] + t * (v[0] - u[0]), u[1] + t * (v[1] - u[1]), u[2] + t * (v[2] - u[2])];
      clipped.push({ eye: mix(p.eye, q.eye), world: mix(p.world, q.world) });
    }
  }
  const screen: OnScreen[] = clipped.map((corner) => {
    const [x, y] = eye.pixel(corner.eye[0] / corner.eye[2], corner.eye[1] / corner.eye[2]);
    return { x, y, depth: corner.eye[2], world: corner.world };
  });
  const s0 = screen[0];
  if (s0 === undefined) return;
  for (let k = 1; k + 1 < screen.length; k++) {
    const s1 = screen[k];
    const s2 = screen[k + 1];
    if (s1 === undefined || s2 === undefined) continue;
    const area = (s1.x - s0.x) * (s2.y - s0.y) - (s2.x - s0.x) * (s1.y - s0.y);
    if (Math.abs(area) < 1e-12) continue;
    const x0 = Math.max(0, Math.floor(Math.min(s0.x, s1.x, s2.x)));
    const x1 = Math.min(eye.width - 1, Math.ceil(Math.max(s0.x, s1.x, s2.x)));
    const y0 = Math.max(0, Math.floor(Math.min(s0.y, s1.y, s2.y)));
    const y1 = Math.min(eye.height - 1, Math.ceil(Math.max(s0.y, s1.y, s2.y)));
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const cx = px + 0.5;
        const cy = py + 0.5;
        const w0 = ((s1.x - cx) * (s2.y - cy) - (s2.x - cx) * (s1.y - cy)) / area;
        const w1 = ((s2.x - cx) * (s0.y - cy) - (s0.x - cx) * (s2.y - cy)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const inverse = w0 / s0.depth + w1 / s1.depth + w2 / s2.depth;
        if (keep !== null) {
          const axis = (i: 0 | 1 | 2): number => (w0 * s0.world[i] / s0.depth + w1 * s1.world[i] / s1.depth + w2 * s2.world[i] / s2.depth) / inverse;
          if (!keep([axis(0), axis(1), axis(2)])) continue;
        }
        visit(py * eye.width + px, 1 / inverse);
      }
    }
  }
}

/** Whether two triangles share an edge: two corners the same. */
function neighbours(p: readonly [Vec, Vec, Vec], q: readonly [Vec, Vec, Vec]): boolean {
  let shared = 0;
  for (const corner of p) if (q.some((other) => other[0] === corner[0] && other[1] === corner[1] && other[2] === corner[2])) shared += 1;
  return shared >= 2;
}

/**
 * A software z-buffer of triangles seen from `eye`: for each pixel the nearest
 * face turned toward the eye and the nearest turned away, by its winding. A
 * pixel is open where a face turned away lies nearest: the GPU draws front
 * faces only, so there it shows whatever lies beyond, through the volume's
 * hollow. `keep`, when given, drops fragments, as a mask does. With
 * `coplanar`, a second pass counts the pixels where another face turned toward
 * the eye lies in the plane of the nearest, at its depth, and is not its
 * neighbour: two such faces flicker against each other (#512's fourth review,
 * OS2); without it, that count is null.
 */
function zBuffer(triangles: readonly (readonly [Vec, Vec, Vec])[], eye: Eye, keep: ((point: Vec) => boolean) | null, coplanar = false): { readonly open: number; readonly covered: number; readonly coplanar: number | null } {
  const size = eye.width * eye.height;
  const front = new Float64Array(size).fill(Number.POSITIVE_INFINITY);
  const back = new Float64Array(size).fill(Number.POSITIVE_INFINITY);
  const nearest = new Int32Array(size).fill(-1);
  const faces = triangles.map(([a, b, c]) => {
    const normal = cross3(sub3(b, a), sub3(c, a));
    const length = Math.hypot(normal[0], normal[1], normal[2]);
    if (length < 1e-12) return null;
    const unit: Vec = [normal[0] / length, normal[1] / length, normal[2] / length];
    return { unit, toward: dot3(normal, sub3(eye.origin, a)) > 0 };
  });
  triangles.forEach((triangle, t) => {
    const face = faces[t];
    if (face === null || face === undefined) return;
    rasterise(triangle, eye, keep, (at, depth) => {
      if (!face.toward) {
        if (depth < (back[at] ?? Number.POSITIVE_INFINITY)) back[at] = depth;
      } else if (depth < (front[at] ?? Number.POSITIVE_INFINITY)) {
        front[at] = depth;
        nearest[at] = t;
      }
    });
  });
  let open = 0;
  let covered = 0;
  for (let i = 0; i < size; i++) {
    const nearestFront = front[i] ?? Number.POSITIVE_INFINITY;
    const nearestBack = back[i] ?? Number.POSITIVE_INFINITY;
    if (nearestFront < Number.POSITIVE_INFINITY || nearestBack < Number.POSITIVE_INFINITY) covered += 1;
    if (nearestBack < nearestFront - (1e-4 + nearestBack * 1e-5)) open += 1;
  }
  if (!coplanar) return { open, covered, coplanar: null };
  const flickers = new Uint8Array(size);
  triangles.forEach((triangle, t) => {
    const face = faces[t];
    if (face === null || face === undefined || !face.toward) return;
    rasterise(triangle, eye, keep, (at, depth) => {
      const other = nearest[at] ?? -1;
      const otherFace = faces[other];
      const nearestDepth = front[at] ?? Number.POSITIVE_INFINITY;
      if (other === t || otherFace === null || otherFace === undefined || flickers[at] === 1) return;
      if (Math.abs(depth - nearestDepth) > 1e-4 + nearestDepth * 1e-5) return;
      if (Math.abs(dot3(face.unit, otherFace.unit)) < 1 - 1e-6) return;
      const otherTriangle = triangles[other];
      if (otherTriangle === undefined || neighbours(triangle, otherTriangle)) return;
      flickers[at] = 1;
    });
  });
  return { open, covered, coplanar: flickers.reduce((sum, value) => sum + value, 0) };
}
