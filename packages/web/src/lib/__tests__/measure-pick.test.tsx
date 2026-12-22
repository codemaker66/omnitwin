import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "@testing-library/react";
import {
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Line,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Points,
  Raycaster,
  Scene,
  Sprite,
  Vector2,
  Vector3,
  type Object3D,
} from "three";
import { isMeasuredSurface, measuredPoint, measuredWallHit } from "../measure-pick.js";
import { PLANNER_INTERACTION_FLOOR_NAME } from "../planner-interaction-floor.js";
import { DRAWN_BY_STAND_IN } from "../raycast-gate.js";
import type { Point3 } from "../measurement.js";
import { SurfaceVisibilityGroup } from "../../components/SurfaceVisibilityGroup.js";
import { mountFrameRoot, type FrameRoot } from "../../components/__tests__/r3f-frame-root.js";
import { useVisibilityStore } from "../../stores/visibility-store.js";
import { usePlacementStore } from "../../stores/placement-store.js";
import { useMeasurementStore } from "../../stores/measurement-store.js";
import { PlacedFurniture } from "../../components/PlacedFurniture.js";
import { MeasurementTool } from "../../components/MeasurementTool.js";
import { getCatalogueItem, getCatalogueItemBySlug } from "../catalogue.js";
import { normalizeFurnitureScale } from "../furniture-scale.js";
import { createCraftedFurniture } from "../../components/meshes/crafted/crafted-registry.js";
import { drawnRotationY } from "../../components/meshes/crafted/crafted-turn.js";
import { createPlacedItem, type PlacedItem } from "../placement.js";

// ---------------------------------------------------------------------------
// A tape ends on a surface the scene draws (lib/measure-pick): never on a
// line, which three picks anywhere within a metre of the ray, and never on a
// mesh that is not drawn, except the planner's interaction floor and the
// meshes an opaque stand-in draws in their place.
// ---------------------------------------------------------------------------

function plane(name: string, visible = true): Mesh {
  const mesh = new Mesh(new PlaneGeometry(40, 40), new MeshBasicMaterial({ side: DoubleSide }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.name = name;
  mesh.visible = visible;
  return mesh;
}

function segments(points: readonly number[]): LineSegments {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute([...points], 3));
  return new LineSegments(geometry, new LineBasicMaterial());
}

function floorGrid(): LineSegments {
  const points: number[] = [];
  for (let i = -10; i <= 10; i += 1) points.push(-10, 0.002, i, 10, 0.002, i, i, 0.002, -10, i, 0.002, 10);
  return segments(points);
}

/** The ray from a camera raised `elevationDeg` and turned `azimuthDeg`, `distance` from `target`, through it. */
function rayTo(target: Vector3, elevationDeg: number, azimuthDeg: number, distance = 6): Raycaster {
  const e = (elevationDeg * Math.PI) / 180;
  const a = (azimuthDeg * Math.PI) / 180;
  const origin = new Vector3(
    target.x + distance * Math.cos(e) * Math.sin(a),
    target.y + distance * Math.sin(e),
    target.z + distance * Math.cos(e) * Math.cos(a),
  );
  return new Raycaster(origin, target.clone().sub(origin).normalize());
}

/** A mesh, by three's own flag: as a type guard it keeps the mesh's types, where `instanceof Mesh` widens them to `any`. */
function isMesh(object: Object3D): object is Mesh {
  return (object as { readonly isMesh?: boolean }).isMesh === true;
}

function pick(root: Object3D, raycaster: Raycaster): Point3 | null {
  root.updateMatrixWorld(true);
  return measuredPoint(raycaster.intersectObject(root, true));
}

function off(point: Point3 | null, target: Vector3): number {
  return point === null ? Infinity : Math.hypot(point[0] - target.x, point[1] - target.y, point[2] - target.z);
}

describe("isMeasuredSurface", () => {
  it("takes a drawn mesh and never a line, a point cloud or a sprite", () => {
    expect(isMeasuredSurface(plane("floor"))).toBe(true);
    expect(isMeasuredSurface(segments([0, 0, 0, 1, 0, 0]))).toBe(false);
    expect(isMeasuredSurface(new Line(new BufferGeometry(), new LineBasicMaterial()))).toBe(false);
    expect(isMeasuredSurface(new Points(new BufferGeometry()))).toBe(false);
    expect(isMeasuredSurface(new Sprite())).toBe(false);
  });

  it("refuses a mesh the scene hides, itself or through a group, but takes the interaction floor", () => {
    expect(isMeasuredSurface(plane("wall-left-click-plane", false))).toBe(false);
    expect(isMeasuredSurface(plane("item-pick-proxy", false))).toBe(false);
    const hiddenGroup = new Group();
    hiddenGroup.visible = false;
    const chandelier = plane("chandelier-arm");
    hiddenGroup.add(chandelier);
    expect(isMeasuredSurface(chandelier)).toBe(false);
    expect(isMeasuredSurface(plane(PLANNER_INTERACTION_FLOOR_NAME, false))).toBe(true);
  });

  it("takes the meshes of a group hidden only because a stand-in draws them", () => {
    const perMesh = new Group();
    perMesh.visible = false;
    perMesh.userData[DRAWN_BY_STAND_IN] = true;
    const panel = plane("panel");
    perMesh.add(panel);
    expect(isMeasuredSurface(panel)).toBe(true);
    panel.visible = false;
    expect(isMeasuredSurface(panel)).toBe(false);
  });
});

describe("measuredPoint", () => {
  it("lands on the floor under the pointer through the floor grid, from every angle", () => {
    const scene = new Scene();
    scene.add(plane("floor"), floorGrid());
    const targets = [new Vector3(0.3, 0, 0.6), new Vector3(-4.85, 0, 2.2), new Vector3(6.1, 0, -3.45), new Vector3(0.02, 0, -0.98)];
    for (const target of targets) {
      for (const elevation of [15, 25, 35, 45, 60, 75, 89]) {
        for (let azimuth = 0; azimuth < 360; azimuth += 45) {
          const point = pick(scene, rayTo(target, elevation, azimuth));
          expect(off(point, target), `${target.toArray().join(",")} at ${String(elevation)}°, ${String(azimuth)}°`).toBeLessThan(0.001);
        }
      }
    }
  });

  it("gives no point where the ray meets only lines and hidden meshes", () => {
    const scene = new Scene();
    scene.add(floorGrid(), plane("wall-back-click-plane", false));
    expect(pick(scene, rayTo(new Vector3(0.4, 0, 0.4), 45, 0))).toBeNull();
  });
});

describe("measuredWallHit", () => {
  it("starts the guideline at the first drawn wall, past a hidden wall and a line", () => {
    const wall = (name: string, z: number, visible: boolean): Mesh => {
      const mesh = new Mesh(new PlaneGeometry(20, 6), new MeshBasicMaterial({ side: DoubleSide }));
      mesh.name = name;
      mesh.visible = visible;
      mesh.position.set(0, 3, z);
      return mesh;
    };
    const scene = new Scene();
    scene.add(wall("wall-front", 5, false), segments([-10, 3, 4, 10, 3, 4]), wall("wall-back", -5, true));
    scene.updateMatrixWorld(true);
    const origin = new Vector3(2, 4, 9);
    const target = new Vector3(-1, 2, -5);
    const hits = new Raycaster(origin, target.clone().sub(origin).normalize()).intersectObject(scene, true);
    const wallHit = measuredWallHit(hits);
    expect(wallHit?.axis).toBe("z");
    expect(wallHit?.position ?? Infinity).toBeCloseTo(-5, 6);
    expect(wallHit?.wallCoord ?? Infinity).toBeCloseTo(-1, 6);
  });

  it("gives no guideline for a click on the floor", () => {
    const scene = new Scene();
    scene.add(plane("floor"));
    scene.updateMatrixWorld(true);
    expect(measuredWallHit(rayTo(new Vector3(1, 0, 1), 45, 0).intersectObject(scene, true))).toBeNull();
  });
});

describe("a surface drawn by an opaque stand-in (SurfaceVisibilityGroup)", () => {
  const initialVisibility = useVisibilityStore.getState();
  let root: FrameRoot | null = null;

  beforeEach(() => {
    act(() => { useVisibilityStore.setState({ ceiling: true }); });
  });

  afterEach(() => {
    root?.unmount();
    root = null;
    act(() => { useVisibilityStore.setState(initialVisibility, true); });
  });

  function mountCeilingOverFloor(): FrameRoot {
    const mounted = mountFrameRoot(
      <>
        <mesh name="floor" rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[40, 40]} />
          <meshBasicMaterial side={DoubleSide} />
        </mesh>
        <SurfaceVisibilityGroup
          surfaceKey="ceiling"
          name="ceiling-surface"
          opaqueStandIn={(
            <mesh name="ceiling-stand-in" position={[0, 3, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[40, 40]} />
              <meshBasicMaterial side={DoubleSide} />
            </mesh>
          )}
        >
          <mesh name="ceiling-panel" position={[0, 3, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[40, 40]} />
            <meshBasicMaterial side={DoubleSide} />
          </mesh>
        </SurfaceVisibilityGroup>
      </>,
    );
    root = mounted;
    mounted.frame();
    mounted.frame();
    return mounted;
  }

  it("meets the ceiling's own meshes while the stand-in draws them", () => {
    const mounted = mountCeilingOverFloor();
    expect(mounted.scene.getObjectByName("ceiling-surface-per-mesh")?.visible).toBe(false);
    expect(mounted.scene.getObjectByName("ceiling-surface-opaque-stand-in")?.visible).toBe(true);
    const target = new Vector3(0.7, 3, -0.4);
    expect(off(pick(mounted.scene, rayTo(target, 70, 30)), target)).toBeLessThan(0.001);
  });

  it("passes through a ceiling taken off to the floor", () => {
    const mounted = mountCeilingOverFloor();
    act(() => { useVisibilityStore.setState({ ceiling: false }); });
    mounted.frame();
    mounted.frame();
    const target = new Vector3(0.7, 0, -0.4);
    expect(off(pick(mounted.scene, rayTo(target, 70, 30, 10)), target)).toBeLessThan(0.001);
  });
});

// ---------------------------------------------------------------------------
// The real scene: PlacedFurniture with its InstancedFurnitureLayer, and the
// real MeasurementTool listening to the root's canvas. The layer draws every
// catalogue piece and its meshes take no raycast, so a click on a square
// piece meets its hidden pick box: the tape lands on its top, 2.5 cm above
// the piece's own. A round crafted piece is met on the very geometry it is
// drawn with, and each case below checks the tape against that drawing.
// ---------------------------------------------------------------------------
describe("Measure on a table in the real planner scene", () => {
  const table = getCatalogueItemBySlug("round-table-6ft");
  if (table === undefined) throw new Error("Missing the 6ft round table");
  const tableId = table.id;
  const trestle = getCatalogueItemBySlug("trestle-6ft");
  if (trestle === undefined) throw new Error("Missing the 6ft trestle");
  const trestleId = trestle.id;
  let root: FrameRoot | null = null;
  let canvas: HTMLCanvasElement | null = null;

  afterEach(() => {
    root?.unmount();
    root = null;
    canvas?.remove();
    canvas = null;
    act(() => {
      usePlacementStore.setState({ placedItems: [] });
      useMeasurementStore.setState({ active: false, measurements: [], pendingPoint: null });
    });
    vi.restoreAllMocks();
  });

  /**
   * Mounts the planner's furniture (`placed`, by default the round table at (1, -0.5)), the tape and a floor; aims
   * the root's camera at `target` from (-2.2, 2.8, 2.6) away and clicks there.
   */
  function clickThroughTheScene(
    target: Vector3,
    options: { readonly placed?: PlacedItem; readonly hide?: (scene: Object3D) => void } = {},
  ): Point3 | null {
    const placed = options.placed ?? createPlacedItem(tableId, 1, -0.5);
    const hide = options.hide;
    act(() => {
      usePlacementStore.setState({ placedItems: [placed] });
      useMeasurementStore.setState({ active: true, measurements: [], pendingPoint: null });
    });
    const mounted = mountFrameRoot(
      <>
        <mesh name="floor" rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[40, 40]} />
          <meshBasicMaterial side={DoubleSide} />
        </mesh>
        <PlacedFurniture />
        <MeasurementTool />
      </>,
    );
    root = mounted;
    mounted.frame();
    // Drawn by the instanced layer: no model of its own, only the pick box.
    expect(mounted.scene.getObjectByName(`furniture-${placed.id}-mesh`)).toBeUndefined();
    expect(mounted.scene.getObjectByName(`furniture-${placed.id}`)?.getObjectByName("item-pick-proxy")).toBeDefined();
    hide?.(mounted.scene);
    const state = mounted.store.getState();
    canvas = state.gl.domElement;
    document.body.appendChild(canvas);
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 100));
    const camera = state.camera;
    camera.position.set(target.x - 2.2, target.y + 2.8, target.z + 2.6);
    camera.lookAt(target);
    camera.updateMatrixWorld(true);
    mounted.scene.updateMatrixWorld(true);
    const click = canvas;
    act(() => { click.dispatchEvent(new MouseEvent("click", { clientX: 50, clientY: 50, button: 0, bubbles: true })); });
    return useMeasurementStore.getState().pendingPoint;
  }

  /**
   * What is drawn where a click aimed at `target` from the harness's camera lands: the first point the ray meets
   * on `placed`'s own crafted model, turned and scaled as the planner draws it, or else on the floor.
   */
  function drawnThere(placed: PlacedItem, target: Vector3): Vector3 {
    const item = getCatalogueItem(placed.catalogueItemId);
    if (item === undefined) throw new Error("expected a catalogue piece");
    const model = createCraftedFurniture({ slug: item.slug, width: item.width, depth: item.depth, height: item.height }).object;
    model.position.set(placed.x, placed.y, placed.z);
    model.rotation.set(0, drawnRotationY(placed), 0);
    model.scale.setScalar(normalizeFurnitureScale(placed.scale));
    const scene = new Group();
    scene.add(model, plane("floor"));
    scene.updateMatrixWorld(true);
    const origin = new Vector3(target.x - 2.2, target.y + 2.8, target.z + 2.6);
    const hits = new Raycaster(origin, target.clone().sub(origin).normalize()).intersectObject(scene, true)
      .filter((hit) => !hit.object.name.endsWith(":contact"));
    const first = hits[0];
    if (first === undefined) throw new Error("expected the ray to meet the piece or the floor");
    return first.point;
  }

  /** Clicks `target` with `placed` in the scene: where the tape lands, checked against what is drawn there. */
  function landsOnWhatIsDrawn(placed: PlacedItem, target: Vector3): Point3 | null {
    const point = clickThroughTheScene(target, { placed });
    expect(off(point, drawnThere(placed, target)), "where the tape lands against what is drawn there").toBeLessThan(1e-4);
    return point;
  }

  it("a click on the table's top starts the tape on the top, not on the floor beyond", () => {
    // Table at (1, -0.5): its top is drawn at 0.76 m.
    const top = new Vector3(1.3, 0.76, -0.3);
    expect(off(landsOnWhatIsDrawn(createPlacedItem(tableId, 1, -0.5), top), top)).toBeLessThan(0.005);
  });

  it("a table hidden by a group above it is passed through, to the floor beyond", () => {
    const top = new Vector3(1.3, 0.76, -0.3);
    const point = clickThroughTheScene(top, {
      hide: (scene) => {
        const furniture = scene.getObjectByName("saved-layout-furniture");
        if (furniture === undefined) throw new Error("expected the saved layout's furniture group");
        furniture.visible = false;
      },
    });
    expect(point?.[1] ?? Infinity).toBeCloseTo(0, 6);
  });

  it("a floor click beside a round table's rim, under its box's corner, measures the floor", () => {
    // The ray passes over the box's top at (1.80, 0.785, -1.30), 0.80 m along each axis from the table's centre and
    // 1.13 m out, past its 0.915 m rim: the corner of the box, where nothing is drawn.
    const floor = new Vector3(2.42, 0, -2.03);
    expect(off(landsOnWhatIsDrawn(createPlacedItem(tableId, 1, -0.5), floor), floor)).toBeLessThan(0.005);
  });

  it("a click near a round table's rim, inside it, still measures the top", () => {
    const top = new Vector3(1.6, 0.76, -1.1);
    expect(off(landsOnWhatIsDrawn(createPlacedItem(tableId, 1, -0.5), top), top)).toBeLessThan(0.005);
  });

  const clothed = getCatalogueItemBySlug("round-table-6ft-white");
  if (clothed === undefined) throw new Error("Missing the white-clothed 6ft round");
  const clothedId = clothed.id;

  it("a click on a white-clothed round's skirt measures the skirt, its folds as drawn", () => {
    const skirt = new Vector3(1, 0.4, 0.415);
    const point = landsOnWhatIsDrawn(createPlacedItem(clothedId, 1, -0.5), skirt);
    expect(off(point, skirt)).toBeLessThan(0.06);
  });

  it("a floor click by a white-clothed round's box corner, clear of its cloth, measures the floor", () => {
    // 0.85 m along each axis from the centre, 1.20 m out: inside the box, outside the cloth.
    const floor = new Vector3(0.15, 0, 0.35);
    expect(off(landsOnWhatIsDrawn(createPlacedItem(clothedId, 1, -0.5), floor), floor)).toBeLessThan(0.005);
  });

  it("a click on a bare round's edge band measures the edge", () => {
    const edge = new Vector3(1, 0.75, 0.415);
    expect(off(landsOnWhatIsDrawn(createPlacedItem(tableId, 1, -0.5), edge), edge)).toBeLessThan(0.02);
  });

  it("a click seen under a bare round's top meets its legs where they are drawn, the floor where they are not", () => {
    landsOnWhatIsDrawn(createPlacedItem(tableId, 1, -0.5), new Vector3(1, 0.3, 0.44));
  });

  // A covered poseur (0.6 m across, 1.05 m high) at (1, -0.5), its legs on its diagonals: its stretch cover draws in
  // to a waist 0.126 m round at 0.62 m, then flares out down each leg to its foot (crafted-poseur.ts).
  const poseur = getCatalogueItemBySlug("poseur-table-white");
  if (poseur === undefined) throw new Error("Missing the white covered poseur");
  const poseurId = poseur.id;
  /** A point on the poseur's cover `r` m from its axis, `angle` degrees round, `y` m up. */
  const onThePoseur = (r: number, angle: number, y: number): Vector3 => new Vector3(
    1 + r * Math.cos((angle * Math.PI) / 180),
    y,
    -0.5 + r * Math.sin((angle * Math.PI) / 180),
  );

  it("a floor click seen past a covered poseur's waist measures the floor", () => {
    // The ray passes 0.24 m from the poseur's axis at its waist, and meets its cover nowhere before the floor.
    const floor = new Vector3(1.67, 0, -0.92);
    expect(off(landsOnWhatIsDrawn(createPlacedItem(poseurId, 1, -0.5), floor), floor)).toBeLessThan(0.005);
  });

  it("a click on a covered poseur's cover at its waist measures the cover there", () => {
    const cover = onThePoseur(0.126, 130.26, 0.62);
    expect(off(landsOnWhatIsDrawn(createPlacedItem(poseurId, 1, -0.5), cover), cover)).toBeLessThan(0.02);
  });

  it.each([
    // [what, distance from the axis, degrees round, height]: the leg facing the camera is at 135 degrees.
    ["the middle of a leg's flare 0.1 m up", 0.255, 135, 0.1],
    ["the middle of a leg's flare 0.2 m up", 0.219, 135, 0.2],
    ["the middle of a leg's flare at its top, 0.38 m up", 0.165, 135, 0.38],
    ["the edge of a leg's flare 0.1 m up", 0.217, 110.2, 0.1],
    ["the edge of a leg's flare 0.2 m up", 0.191, 110.2, 0.2],
    ["the edge of a leg's flare at its top, 0.38 m up", 0.153, 110.2, 0.38],
  ] as const)("a click on %s of a covered poseur lands on the flare", (_what, r, angle, y) => {
    const flare = onThePoseur(r, angle, y);
    const point = landsOnWhatIsDrawn(createPlacedItem(poseurId, 1, -0.5), flare);
    expect(off(point, flare)).toBeLessThan(0.03);
  });

  it("a click on a scaled clothed round's skirt measures the larger cloth where it hangs", () => {
    // Drawn at 1.2 times its size: its cloth hangs about 1.098 m from the centre.
    const skirt = new Vector3(1, 0.5, 0.598);
    const point = landsOnWhatIsDrawn({ ...createPlacedItem(clothedId, 1, -0.5), scale: 1.2 }, skirt);
    expect(off(point, skirt)).toBeLessThan(0.06);
  });

  it("a click on a cloth laid on a bare round measures that cloth, which draws itself", () => {
    const placed: PlacedItem = { ...createPlacedItem(tableId, 1, -0.5), clothed: true, clothStyle: "white" };
    const point = clickThroughTheScene(new Vector3(1, 0.4, 0.455), { placed });
    const mounted = root;
    if (mounted === null) throw new Error("expected the scene mounted");
    // The cloth: the one mesh of the piece drawn in a lit material, beside its hidden pick box.
    const piece = mounted.scene.getObjectByName(`furniture-${placed.id}`);
    const cloths: Mesh[] = [];
    piece?.traverse((object) => { if (isMesh(object) && object.material instanceof MeshStandardMaterial) cloths.push(object); });
    expect(cloths).toHaveLength(1);
    const cloth = cloths[0];
    if (cloth === undefined) throw new Error("expected the laid cloth");
    const raycaster = new Raycaster();
    raycaster.setFromCamera(new Vector2(0, 0), mounted.store.getState().camera);
    const onTheCloth = raycaster.intersectObject(cloth, false)[0]?.point;
    if (onTheCloth === undefined) throw new Error("expected the ray to meet the cloth");
    expect(off(point, onTheCloth)).toBeLessThan(1e-6);
    expect(point?.[1] ?? 0).toBeGreaterThan(0.2);
  });

  it("a click on a turned trestle's top by its corner measures the top: its box is its own footprint", () => {
    // The 6 ft trestle (1.83 by 0.76 m, 0.74 m high) at (1, -0.5) turned 0.4 rad; the point is (0.85, 0.33) along
    // and across it, 2.5 cm above its top, within 0.10 m of its corner and 0.91 m from its centre.
    const along = 0.85;
    const across = 0.33;
    const top = new Vector3(
      1 + along * Math.cos(0.4) + across * Math.sin(0.4),
      0.765,
      -0.5 - along * Math.sin(0.4) + across * Math.cos(0.4),
    );
    expect(off(clickThroughTheScene(top, { placed: createPlacedItem(trestleId, 1, -0.5, 0.4) }), top)).toBeLessThan(0.005);
  });
});
