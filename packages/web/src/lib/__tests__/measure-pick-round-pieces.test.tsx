import { afterEach, describe, expect, it } from "vitest";
import { act } from "@testing-library/react";
import { Mesh, Raycaster, Vector3, type Object3D } from "three";
import { CANONICAL_ASSETS } from "@omnitwin/types";
import { measuredPoint } from "../measure-pick.js";
import { createPlacedItem } from "../placement.js";
import { usePlacementStore } from "../../stores/placement-store.js";
import { PlacedFurniture } from "../../components/PlacedFurniture.js";
import { mountFrameRoot, type FrameRoot } from "../../components/__tests__/r3f-frame-root.js";
import { createCraftedFurniture } from "../../components/meshes/crafted/crafted-registry.js";
import { isFloorShade, isShadowCaster, type CraftedMaterialId } from "../../components/meshes/crafted/crafted-materials.js";
import { isCraftedFurnitureSlug } from "../crafted-furniture.js";

// ---------------------------------------------------------------------------
// Every round piece is met by the tape as its model is drawn. For each round
// piece in the catalogue, its crafted model (the very parts the planner
// draws) is cut by level planes up its height, and at each height the
// surface it draws all the way round is found: in each of 72 sectors round
// the piece, the farthest point drawn there, and of those the nearest. The
// tape, a level ray at that height aimed at the piece's axis in the real
// planner scene, must land that far out (with the pick box's 2.5 cm), and pass
// through where the model draws nothing all round (between a bare round's
// legs). Heights within 4.5 cm of where a drawn band starts or ends are left
// out: a hem, a roll over an edge, a foot's top.
// ---------------------------------------------------------------------------

const SECTORS = 72;
/** How far the tape may stand from the drawn surface, beyond its 2.5 cm, in metres. */
const TOLERANCE = 0.035;
const MARGIN = 0.025;
/** Heights this close to a change in what is drawn are left out, in metres. */
const EDGE = 0.045;

interface Triangle { readonly a: Vector3; readonly b: Vector3; readonly c: Vector3 }

/** The seen triangles of a crafted piece in its own frame: no shadow casters, no floor shading. */
function drawnTriangles(slug: string, width: number, depth: number, height: number): Triangle[] {
  const model = createCraftedFurniture({ slug, width, depth, height });
  model.object.updateMatrixWorld(true);
  const triangles: Triangle[] = [];
  model.object.traverse((object: Object3D) => {
    if (!(object instanceof Mesh)) return;
    const id = object.name.slice(object.name.lastIndexOf(":") + 1) as CraftedMaterialId;
    if (isShadowCaster(id) || isFloorShade(id)) return;
    const position = object.geometry.getAttribute("position");
    const index = object.geometry.getIndex();
    const count = index === null ? position.count : index.count;
    const vertex = (i: number): Vector3 => new Vector3().fromBufferAttribute(position, index === null ? i : index.getX(i)).applyMatrix4(object.matrixWorld);
    for (let t = 0; t + 2 < count; t += 3) triangles.push({ a: vertex(t), b: vertex(t + 1), c: vertex(t + 2) });
  });
  return triangles;
}

/** The radius out to which the piece is drawn all the way round at height y: 0 where some sector has nothing. */
function drawnAllRound(triangles: readonly Triangle[], y: number): number {
  const farthest = new Array<number>(SECTORS).fill(0);
  const record = (x: number, z: number): void => {
    const sector = Math.floor(((Math.atan2(z, x) + Math.PI) / (2 * Math.PI)) * SECTORS) % SECTORS;
    farthest[sector] = Math.max(farthest[sector] ?? 0, Math.hypot(x, z));
  };
  for (const { a, b, c } of triangles) {
    const crossings: Vector3[] = [];
    for (const [p, q] of [[a, b], [b, c], [c, a]] as const) {
      if ((p.y - y) * (q.y - y) > 0 || p.y === q.y) continue;
      crossings.push(p.clone().lerp(q, (y - p.y) / (q.y - p.y)));
    }
    const [from, to] = crossings;
    if (from === undefined || to === undefined) continue;
    // The cut across the triangle, walked finely enough that every sector it passes through is marked.
    for (let step = 0; step <= 16; step++) {
      const point = from.clone().lerp(to, step / 16);
      record(point.x, point.z);
    }
  }
  return Math.min(...farthest);
}

/** Where the drawn surface starts or stops being all round, up the piece: the heights to leave out round. */
function changes(triangles: readonly Triangle[], height: number): number[] {
  const found: number[] = [];
  let before = false;
  for (let y = 0.005; y < height; y += 0.005) {
    const now = drawnAllRound(triangles, y) > 0;
    if (now !== before) found.push(y);
    before = now;
  }
  return found;
}

let root: FrameRoot | null = null;

afterEach(() => {
  root?.unmount();
  root = null;
  act(() => { usePlacementStore.setState({ placedItems: [] }); });
});

/** How far out from the piece's axis a level tape at height y lands, in the real planner scene; 0 where it passes through. */
function tapeRadiusAt(scene: Object3D, y: number): number {
  const origin = new Vector3(5, y, 0.37);
  const raycaster = new Raycaster(origin, new Vector3(0, y, 0).sub(origin).normalize());
  const point = measuredPoint(raycaster.intersectObject(scene, true), raycaster.ray);
  return point === null ? 0 : Math.hypot(point[0], point[2]) - MARGIN;
}

const ROUND_PIECES = CANONICAL_ASSETS.filter((asset) => asset.tableShape === "round");

describe("the tape meets every round piece as its model is drawn", () => {
  it("covers every round piece in the catalogue, all of them crafted", () => {
    expect(ROUND_PIECES.length).toBeGreaterThanOrEqual(8);
    expect(ROUND_PIECES.filter((asset) => !isCraftedFurnitureSlug(asset.slug)).map((asset) => asset.slug)).toEqual([]);
  });

  it.each(ROUND_PIECES.map((asset) => [asset.slug, asset] as const))("%s: the tape stands where the model draws it, up its height", (_slug, asset) => {
    const triangles = drawnTriangles(asset.slug, asset.widthM, asset.depthM, asset.heightM);
    const edges = [0, asset.heightM, ...changes(triangles, asset.heightM)];
    const placed = createPlacedItem(asset.id, 0, 0);
    act(() => { usePlacementStore.setState({ placedItems: [placed] }); });
    const mounted = mountFrameRoot(<PlacedFurniture />);
    root = mounted;
    mounted.frame();
    mounted.scene.updateMatrixWorld(true);
    const wrong: string[] = [];
    let compared = 0;
    for (let y = 0.01; y < asset.heightM; y += 0.01) {
      if (edges.some((edge) => Math.abs(edge - y) < EDGE)) continue;
      const drawn = drawnAllRound(triangles, y);
      const tape = tapeRadiusAt(mounted.scene, y);
      // Nothing drawn all round: the tape passes through.
      const off = drawn === 0 ? (tape > 0 ? tape + MARGIN : 0) : Math.abs(tape - drawn);
      compared += 1;
      if (off > TOLERANCE) wrong.push(`${y.toFixed(2)} m: drawn ${drawn.toFixed(3)} m out, the tape ${tape <= 0 ? "passes through" : `${tape.toFixed(3)} m`}`);
    }
    expect(compared).toBeGreaterThan(5);
    expect(wrong).toEqual([]);
  }, 180_000);
});
