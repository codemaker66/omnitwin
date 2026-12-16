import { afterEach, describe, expect, it } from "vitest";
import { act } from "@testing-library/react";
import { DoubleSide, Group, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, Raycaster, Vector3, type InstancedMesh, type Object3D } from "three";
import { CANONICAL_ASSETS } from "@omnitwin/types";
import { measuredPoint } from "../measure-pick.js";
import { createPlacedItem, type PlacedItem } from "../placement.js";
import { normalizeFurnitureScale } from "../furniture-scale.js";
import { isCraftedFurnitureSlug } from "../crafted-furniture.js";
import { usePlacementStore } from "../../stores/placement-store.js";
import { PlacedFurniture } from "../../components/PlacedFurniture.js";
import { mountFrameRoot, type FrameRoot } from "../../components/__tests__/r3f-frame-root.js";
import { createCraftedFurniture } from "../../components/meshes/crafted/crafted-registry.js";
import { isFloorShade, type CraftedMaterialId } from "../../components/meshes/crafted/crafted-materials.js";
import { drawnRotationY } from "../../components/meshes/crafted/crafted-turn.js";

// ---------------------------------------------------------------------------
// Every round piece is met by the tape on what its model draws. For each round
// piece in the catalogue, turned and drawn larger than its catalogue size, a
// fan of rays (level and from above, from every side, aimed at its middle, at
// its edge and just past it, low, halfway, high and at its top) is cast twice:
// through the real planner scene, where Measure takes the point, and at the
// piece's own crafted model (the very parts the planner draws, its floor
// shading left out) standing on a floor. Each ray must land on the same point
// in both, or on neither: on a cloth's folds, a poseur's cover and the flares
// down its legs, a bare round's legs, a café table's arms, a foot, and on the
// floor wherever it is seen past them. Nothing is left out and nothing is
// allowed beside it.
// ---------------------------------------------------------------------------

const ROUND_PIECES = CANONICAL_ASSETS.filter((asset) => asset.tableShape === "round");
const AT = { x: 0.4, z: -0.3, turn: 0.7, scale: 1.1 } as const;

function floorMesh(): Mesh {
  const floor = new Mesh(new PlaneGeometry(40, 40), new MeshBasicMaterial({ side: DoubleSide }));
  floor.rotation.x = -Math.PI / 2;
  floor.name = "floor";
  return floor;
}

/** The piece's own crafted model as the planner draws it for `placed`, on a floor. */
function drawnPiece(placed: PlacedItem, slug: string, width: number, depth: number, height: number): Object3D {
  const model = createCraftedFurniture({ slug, width, depth, height }).object;
  model.position.set(placed.x, placed.y, placed.z);
  model.rotation.set(0, drawnRotationY(placed), 0);
  model.scale.setScalar(normalizeFurnitureScale(placed.scale));
  const root = new Group();
  root.add(model, floorMesh());
  root.updateMatrixWorld(true);
  return root;
}

/** The first point a ray meets on what is seen of the drawn piece, or the floor; null where it meets neither. */
function drawnHit(drawn: Object3D, raycaster: Raycaster): Vector3 | null {
  for (const hit of raycaster.intersectObject(drawn, true)) {
    const id = hit.object.name.slice(hit.object.name.lastIndexOf(":") + 1) as CraftedMaterialId;
    if (hit.object.name !== "floor" && isFloorShade(id)) continue;
    return hit.point;
  }
  return null;
}

let root: FrameRoot | null = null;

afterEach(() => {
  root?.unmount();
  root = null;
  act(() => { usePlacementStore.setState({ placedItems: [] }); });
});

describe("the tape meets every round piece on what its model draws", () => {
  it("covers every round piece in the catalogue, all of them crafted", () => {
    expect(ROUND_PIECES.length).toBeGreaterThanOrEqual(8);
    expect(ROUND_PIECES.filter((asset) => !isCraftedFurnitureSlug(asset.slug)).map((asset) => asset.slug)).toEqual([]);
  });

  it.each(ROUND_PIECES.map((asset) => [asset.slug, asset] as const))("%s: every ray lands where the drawn piece is met", (_slug, asset) => {
    const placed: PlacedItem = { ...createPlacedItem(asset.id, AT.x, AT.z, AT.turn), scale: AT.scale };
    act(() => { usePlacementStore.setState({ placedItems: [placed] }); });
    const mounted = mountFrameRoot(
      <>
        <mesh name="floor" rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[40, 40]} />
          <meshBasicMaterial side={DoubleSide} />
        </mesh>
        <PlacedFurniture />
      </>,
    );
    root = mounted;
    mounted.frame();
    mounted.scene.updateMatrixWorld(true);
    const drawn = drawnPiece(placed, asset.slug, asset.widthM, asset.depthM, asset.heightM);
    const radius = (Math.min(asset.widthM, asset.depthM) / 2) * AT.scale;
    const height = asset.heightM * AT.scale;
    const wrong: string[] = [];
    let landed = 0;
    const where = (point: readonly number[] | null): string => (point === null ? "nothing" : point.map((value) => value.toFixed(3)).join(", "));
    for (const elevation of [0, 25, 50]) {
      for (let azimuth = 0; azimuth < 360; azimuth += 30) {
        const e = (elevation * Math.PI) / 180;
        const a = (azimuth * Math.PI) / 180;
        const back = new Vector3(Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a));
        const across = new Vector3(Math.cos(a), 0, -Math.sin(a));
        for (const up of [0.15, 0.5, 0.85, 1]) {
          for (const out of [0, 0.5, 0.95, 1.03]) {
            const aim = new Vector3(AT.x, height * up, AT.z).addScaledVector(across, radius * out);
            const raycaster = new Raycaster(aim.clone().addScaledVector(back, 4), back.clone().negate());
            const tape = measuredPoint(raycaster.intersectObject(mounted.scene, true));
            const truth = drawnHit(drawn, raycaster);
            if (tape !== null) landed += 1;
            const off = tape === null || truth === null
              ? (tape === null && truth === null ? 0 : Number.POSITIVE_INFINITY)
              : Math.hypot(tape[0] - truth.x, tape[1] - truth.y, tape[2] - truth.z);
            if (off > 1e-4) {
              wrong.push(`${String(elevation)}° from ${String(azimuth)}°, aimed ${up.toFixed(2)} up, ${out.toFixed(2)} out: the tape ${where(tape)}, drawn ${where(truth === null ? null : truth.toArray())}`);
            }
          }
        }
      }
    }
    expect(landed).toBeGreaterThan(100);
    expect(wrong).toEqual([]);
  }, 180_000);
});

describe("the tape's copy of a round piece stands where the instanced layer draws it", () => {
  it("has the matrix of the piece's own slot, turned in its group and scaled, and again after a move", () => {
    const round = ROUND_PIECES.find((asset) => asset.slug === "poseur-table-white");
    if (round === undefined) throw new Error("expected the covered poseur");
    const first: PlacedItem = { ...createPlacedItem(round.id, 1.3, -0.8, 0.4, "group-a"), scale: 1.15 };
    act(() => { usePlacementStore.setState({ placedItems: [first] }); });
    const mounted = mountFrameRoot(<PlacedFurniture />);
    root = mounted;
    const compare = (placed: PlacedItem): void => {
      // Two seconds of frames: any settling the layer draws after a change has come to rest.
      for (let step = 0; step < 120; step++) mounted.frame(1 / 60);
      mounted.scene.updateMatrixWorld(true);
      const surface = mounted.scene.getObjectByName(`furniture-${placed.id}`)?.getObjectByName("item-tape-surface");
      if (surface === undefined) throw new Error("expected the piece's tape surface");
      const slots: Matrix4[] = [];
      mounted.scene.getObjectByName("instanced-furniture")?.traverse((object) => {
        const mesh = object as Partial<InstancedMesh>;
        if (mesh.isInstancedMesh !== true || mesh.count === undefined || mesh.count < 1 || mesh.getMatrixAt === undefined) return;
        const slot = new Matrix4();
        mesh.getMatrixAt(0, slot);
        slots.push(new Matrix4().multiplyMatrices(object.matrixWorld, slot));
      });
      expect(slots.length).toBeGreaterThan(0);
      for (const slot of slots) {
        surface.matrixWorld.elements.forEach((value, index) => {
          expect(Math.abs(value - (slot.elements[index] ?? Number.NaN)), `matrix element ${String(index)}`).toBeLessThan(1e-5);
        });
      }
    };
    compare(first);
    // Moved, turned and grown as a person would: the copy follows the drawing.
    const moved: PlacedItem = { ...first, x: -2.1, z: 0.6, rotationY: 1.9, scale: 0.9 };
    act(() => { usePlacementStore.setState({ placedItems: [moved] }); });
    compare(moved);
  });
});
