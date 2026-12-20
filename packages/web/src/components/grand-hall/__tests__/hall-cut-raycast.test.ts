// A raycast (a tape measure) meets the hall where the cutaway draws it (hall-cut-raycast.ts), never a face the
// shader has taken away above a wall's cut: the same rules as the walls' mask, read at each hit.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BufferAttribute, BufferGeometry, Mesh, MeshBasicMaterial, Raycaster, Vector3, type Intersection } from "three";
import { HALL_CUTS, wallCutHeight } from "../GrandHallModel.js";
import { HALL_VIEW_POSES } from "../HallViewDirector.js";
import { drawnUnderTheCuts, hallMeshRaycasts, raycastUnderTheCuts, sectionMaskClearsBays } from "../hall-cut-raycast.js";
import { hallGeometry, hallThresholdGeometry, hallWallGeometry } from "../hall-geometry.js";
import { parseWallRelief } from "../hall-relief.js";
import { HALL_WALLS, wallPoint, type HallWall } from "../hall-spec.js";
import { BAY_FRONT, BAY_SLOTS, DOOR_SLOTS, reliefVisible } from "../hall-wall-body.js";
import { drawnRelief } from "../hall-walls.js";

const NONE = HALL_CUTS.none;
const wallIndex = (id: HallWall["id"]): number => HALL_WALLS.findIndex((wall) => wall.id === id);

/**
 * A level triangle at height `y`, facing up, about (x, z) (which lies inside it, on no edge), `size` across, its
 * vertices on `wall` against `neighbour`.
 */
function ledge(x: number, y: number, z: number, wall: number, neighbour = -1, size = 0.4): Mesh {
  const h = size / 2;
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array([
    x - h, y, z + h, x + h, y, z + h, x, y, z - h,
  ]), 3));
  geometry.setAttribute("aWall", new BufferAttribute(new Float32Array(3).fill(wall), 1));
  geometry.setAttribute("aWallB", new BufferAttribute(new Float32Array(3).fill(neighbour), 1));
  const mesh = new Mesh(geometry, new MeshBasicMaterial());
  mesh.updateMatrixWorld(true);
  return mesh;
}

/** Straight down onto (x, z) from 20 m up: what a mesh's raycast under these cuts meets, and three's own. */
function downOnto(mesh: Mesh, x: number, z: number, cuts: readonly number[]): { readonly cut: Intersection[]; readonly three: Intersection[] } {
  const raycaster = new Raycaster(new Vector3(x, 20, z), new Vector3(0, -1, 0));
  const cut: Intersection[] = [];
  raycastUnderTheCuts(mesh, raycaster, cut, cuts, true);
  return { cut, three: raycaster.intersectObject(mesh, false) };
}

describe("a raycast under the cuts", () => {
  const door = wallIndex("door");
  const end = wallIndex("end");
  const overview = [NONE, NONE, HALL_CUTS.near, NONE, HALL_CUTS.hidden];
  const walk = [NONE, NONE, NONE, NONE, NONE];

  it("passes a ledge of a wall standing above its cut, which three's own raycast meets", () => {
    const mesh = ledge(0, 4, 4.8, door);
    const cut = downOnto(mesh, 0, 4.8, overview);
    expect(cut.three).toHaveLength(1);
    expect(cut.cut).toEqual([]);
    // Uncut, on a walk, the ledge is drawn and met.
    expect(downOnto(mesh, 0, 4.8, walk).cut[0]?.point.y ?? Number.NaN).toBeCloseTo(4, 6);
  });

  it("passes the ceiling the overview takes away, and meets it on a walk", () => {
    const ceiling = ledge(0, 6.7, 0, 4);
    expect(downOnto(ceiling, 0, 0, overview).cut).toEqual([]);
    expect(downOnto(ceiling, 0, 0, walk).cut).toHaveLength(1);
  });

  it("always meets what belongs to no wall, the floor", () => {
    const floor = ledge(0, 0, 0, -1);
    for (const cuts of [overview, walk, [0.05, 0.05, 0.05, 0.05, HALL_CUTS.hidden]]) {
      expect(downOnto(floor, 0, 0, cuts).cut).toHaveLength(1);
    }
  });

  it("cuts relief in a corner at the lower of its two walls' cuts", () => {
    const corner = ledge(10.4, 3, 4.9, end, door, 0.2);
    expect(downOnto(corner, 10.4, 4.9, [NONE, NONE, HALL_CUTS.near, NONE, NONE]).cut).toEqual([]);
    expect(downOnto(corner, 10.4, 4.9, walk).cut).toHaveLength(1);
  });

  it("keeps a geometry that carries no walls whole", () => {
    const plain = new Mesh(new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array([
      -1, 5, 1, 1, 5, 1, 1, 5, -1,
    ]), 3)), new MeshBasicMaterial());
    plain.updateMatrixWorld(true);
    const hits: Intersection[] = [];
    raycastUnderTheCuts(plain, new Raycaster(new Vector3(0.5, 20, 0), new Vector3(0, -1, 0)), hits, overview, true);
    expect(hits).toHaveLength(1);
  });
});

describe("the hit's rules are the walls' mask", () => {
  // reliefVisible (hall-wall-body.ts) is the walls' mask in plain numbers, held to the walls as built there.
  const cutSets: readonly (readonly number[])[] = [
    [NONE, NONE, NONE, NONE, NONE],
    [NONE, 5.96, HALL_CUTS.near, NONE, HALL_CUTS.hidden],
    [HALL_CUTS.plan, HALL_CUTS.plan, HALL_CUTS.plan, HALL_CUTS.plan, HALL_CUTS.hidden],
    [HALL_CUTS.near, HALL_CUTS.near, HALL_CUTS.near, HALL_CUTS.near, HALL_CUTS.hidden],
    [HALL_CUTS.near, 5, HALL_CUTS.plan, NONE, NONE],
  ];
  interface Sample { readonly wall: number; readonly neighbour: number; readonly u: number; readonly y: number; readonly behind: number }
  const samples: Sample[] = [];
  for (const slot of DOOR_SLOTS) {
    const mid = (slot.u0 + slot.u1) / 2;
    for (const u of [mid, slot.u0 - 0.05]) {
      for (const y of [slot.head - 0.2, slot.head + 0.03, slot.head + 0.3]) samples.push({ wall: slot.wall, neighbour: -1, u, y, behind: 0 });
    }
  }
  for (const slot of BAY_SLOTS) {
    const mid = (slot.u0 + slot.u1) / 2;
    for (const y of [slot.clearFrom - 0.05, slot.clearFrom + 0.05, (slot.clearFrom + slot.head) / 2]) {
      for (const behind of [BAY_FRONT - 0.05, (BAY_FRONT + slot.glass) / 2]) samples.push({ wall: slot.wall, neighbour: -1, u: mid, y, behind });
    }
  }
  for (let wall = 0; wall < HALL_WALLS.length; wall++) {
    for (const y of [1, 2.5, 4, 6.5]) samples.push({ wall, neighbour: -1, u: 1, y, behind: 0 });
  }
  samples.push({ wall: wallIndex("end"), neighbour: wallIndex("door"), u: 10.4, y: 3, behind: 0 });

  it("draws at a world point exactly what reliefVisible draws at the same place on its wall", () => {
    let underTheCutButGone = 0;
    for (const cuts of cutSets) {
      for (const { wall, neighbour, u, y, behind } of samples) {
        const frame = HALL_WALLS[wall];
        if (frame === undefined) throw new Error(`No wall ${String(wall)}`);
        const [x, , z] = wallPoint(frame, u, y, -behind);
        const expected = reliefVisible(wall, neighbour, u, y, cuts, behind);
        expect(drawnUnderTheCuts(x, y, z, wall, neighbour, cuts, true), `wall ${String(wall)} at u ${u.toFixed(2)}, ${y.toFixed(2)} m, ${behind.toFixed(2)} m behind, cuts ${cuts.join("/")}`).toBe(expected);
        if (!expected && y < Math.min(cuts[wall] ?? NONE, neighbour < 0 ? NONE : cuts[neighbour] ?? NONE)) underTheCutButGone += 1;
      }
    }
    // The doorways' and the bays' own rules were met, not only the cut's height.
    expect(underTheCutButGone).toBeGreaterThan(0);
  });

  it("clears a bay only for the photographed relief, as its material's mask does", () => {
    const slot = BAY_SLOTS[0];
    if (slot === undefined) throw new Error("No window bay");
    const frame = HALL_WALLS[slot.wall];
    if (frame === undefined) throw new Error("No window wall");
    const y = slot.clearFrom + 0.05;
    const behind = (BAY_FRONT + slot.glass) / 2;
    const [x, , z] = wallPoint(frame, (slot.u0 + slot.u1) / 2, y, -behind);
    const cuts = [HALL_CUTS.near, NONE, NONE, NONE, NONE];
    cuts[slot.wall] = Math.min(slot.head - 0.01, y + 0.5);
    expect(drawnUnderTheCuts(x, y, z, slot.wall, -1, cuts, true)).toBe(false);
    expect(drawnUnderTheCuts(x, y, z, slot.wall, -1, cuts, false)).toBe(true);
    expect(sectionMaskClearsBays("wallPhoto")).toBe(true);
    expect(sectionMaskClearsBays("wallPhotoGloss")).toBe(true);
    expect(sectionMaskClearsBays("mahoganyDark")).toBe(false);
    expect(sectionMaskClearsBays("ceilingPhoto")).toBe(false);
  });
});

describe("the raycast each of the hall's meshes takes (GrandHallModel)", () => {
  // Relief standing in a window's bay, just above its board, while the window wall is cut below the window's head.
  const slot = BAY_SLOTS[0];
  if (slot === undefined) throw new Error("No window bay");
  const frame = HALL_WALLS[slot.wall];
  if (frame === undefined) throw new Error("No window wall");
  const y = slot.clearFrom + 0.05;
  const [x, , z] = wallPoint(frame, (slot.u0 + slot.u1) / 2, y, -(BAY_FRONT + slot.glass) / 2);
  const cleared: number[] = [NONE, NONE, NONE, NONE, NONE];
  cleared[slot.wall] = Math.min(slot.head - 0.01, y + 0.5);
  const whole = [NONE, NONE, NONE, NONE, NONE];

  function castOnto(key: "wallPhoto" | "mahoganyDark", cuts: () => readonly number[]): Intersection[] {
    const mesh = ledge(x, y, z, slot?.wall ?? 0, -1, 0.02);
    mesh.raycast = hallMeshRaycasts(cuts)(key);
    return new Raycaster(new Vector3(x, 20, z), new Vector3(0, -1, 0)).intersectObject(mesh, false);
  }

  it("clears a cut bay for the walls' photographed relief and for no other material", () => {
    expect(castOnto("wallPhoto", () => cleared)).toEqual([]);
    expect(castOnto("mahoganyDark", () => cleared)).toHaveLength(1);
    expect(castOnto("wallPhoto", () => whole)).toHaveLength(1);
  });

  it("reads the cuts at each cast, as they ease frame by frame", () => {
    let now: readonly number[] = whole;
    const mesh = ledge(x, y, z, slot.wall, -1, 0.02);
    mesh.raycast = hallMeshRaycasts(() => now)("wallPhoto");
    const cast = (): Intersection[] => new Raycaster(new Vector3(x, 20, z), new Vector3(0, -1, 0)).intersectObject(mesh, false);
    expect(cast()).toHaveLength(1);
    now = cleared;
    expect(cast()).toEqual([]);
  });

  it("is what GrandHallModel gives every mesh drawn in the hall's own materials, from the frame's cuts", () => {
    const code = readFileSync(path.resolve("src/components/grand-hall/GrandHallModel.tsx"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//gu, "")
      .replace(/\/\/[^\n]*/gu, "");
    expect(code).toMatch(/const hallRaycast = useMemo\(\(\) => hallMeshRaycasts\(\(\) => cutState\.current\), \[\]\)/u);
    // Every mesh whose material comes from the hall's masked materials: the room, its walls, its thresholds, and
    // any set added later. Each takes the masked raycast; none may keep three's own.
    const uses = code.split("resources.materials.get(").length - 1;
    const meshes = [...code.matchAll(/resources\.materials\.get\(key\);[^<]*<mesh\b[^>]*\/>/gu)].map((match) => match[0]);
    expect(meshes.length, "each use of the hall's materials draws one mesh").toBe(uses);
    expect(meshes.length).toBeGreaterThanOrEqual(3);
    for (const mesh of meshes) expect(mesh).toContain("raycast={hallRaycast(key)}");
    for (const name of ["name={`grand-hall-${key}`}", "name={`grand-hall-walls-${key}`}", 'name="grand-hall-thresholds"']) {
      expect(meshes.some((mesh) => mesh.includes(name)), `the mesh ${name}`).toBe(true);
    }
  });
});

describe("the hall as built, from its Room pose outside the door wall (HallViewDirector)", () => {
  it("lets a click on the floor deep in the hall land on the floor, past every face the cutaway has taken away", () => {
    const bytes = readFileSync(path.resolve("public/rooms/grand-hall/survey-2026-07-11/walls-relief.bin"));
    const relief = parseWallRelief(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const camera = HALL_VIEW_POSES.room.position;
    const cuts = [...HALL_WALLS.map((wall) => wallCutHeight("overview", wall, camera)), HALL_CUTS.hidden];
    // The camera stands outside the door wall, which the overview cuts through its dado.
    expect(cuts[wallIndex("door")] ?? Number.NaN).toBeCloseTo(HALL_CUTS.near, 6);
    const meshes: Mesh[] = [];
    const threes: Mesh[] = [];
    for (const built of [hallGeometry(), hallWallGeometry(drawnRelief(relief)), hallThresholdGeometry()]) {
      for (const [key, part] of built.geometries) {
        const mesh = new Mesh(part, new MeshBasicMaterial());
        mesh.name = key;
        mesh.raycast = (raycaster, intersects) => { raycastUnderTheCuts(mesh, raycaster, intersects, cuts, sectionMaskClearsBays(key)); };
        mesh.updateMatrixWorld(true);
        meshes.push(mesh);
        // The same mesh under three's own raycast, as the planner met it before.
        const own = new Mesh(part, new MeshBasicMaterial());
        own.name = key;
        own.updateMatrixWorld(true);
        threes.push(own);
      }
    }
    let threeStopsShort = 0;
    const origin = new Vector3(...camera);
    const missed: string[] = [];
    // Every metre along the hall and across its middle: 119 floor points, among them one where three's own
    // raycast stops on the door wall's relief above its cut.
    for (let x = -8; x <= 8; x += 1) {
      for (let z = -3; z <= 3; z += 1) {
        const target = new Vector3(x, 0, z);
        const raycaster = new Raycaster(origin, target.clone().sub(origin).normalize());
        const first = raycaster.intersectObjects(meshes, false)[0];
        const own = raycaster.intersectObjects(threes, false)[0];
        if (own === undefined || own.point.distanceTo(target) > 0.02) threeStopsShort += 1;
        const off = first === undefined ? Number.POSITIVE_INFINITY : first.point.distanceTo(target);
        if (off > 0.02) missed.push(`(${String(x)}, ${String(z)}): ${first === undefined ? "nothing" : `${first.object.name} at ${first.point.toArray().map((v) => v.toFixed(2)).join(", ")}`}`);
      }
    }
    expect(missed).toEqual([]);
    // Among these points three's own raycast stops short of the floor, so the case can tell the two apart.
    expect(threeStopsShort).toBeGreaterThanOrEqual(1);
  }, 180_000);
});
