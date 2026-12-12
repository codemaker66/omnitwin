import { act } from "@testing-library/react";
import { advance, useThree } from "@react-three/fiber";
import {
  Frustum, Matrix4, OrthographicCamera, Sphere, Vector3, type Camera, type InstancedMesh, type Mesh, type Object3D,
  type PerspectiveCamera, type Scene,
} from "three";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getCatalogueItemBySlug } from "../../lib/catalogue.js";
import {
  __resetFurnitureSightForTests, furnitureSightWatching, subscribeFurnitureSight, watchFurnitureSight, type FurnitureSight,
} from "../../lib/furniture-sight.js";
import { clearAllFurnitureSettles, subscribeFurnitureLandings } from "../../lib/furniture-motion.js";
import { createPlacedItem, type PlacedItem } from "../../lib/placement.js";
import { publishFurniturePresentation } from "../../floor/presentation-channel.js";
import { useFurnitureInspectionStore } from "../../stores/furniture-inspection-store.js";
import { usePlacementStore } from "../../stores/placement-store.js";
import { useSelectionStore } from "../../stores/selection-store.js";
import { FurnitureMotion } from "../editor/FurnitureMotion.js";
import { isFurnitureSightPart } from "../editor/InstancedFurnitureLayer.js";
import { HALL_SUN_CASTER_LAYER } from "../grand-hall/hall-sun.js";
import { PlacedFurniture } from "../PlacedFurniture.js";
import { WarmPlacedVariants } from "../WarmPlacedVariants.js";
import { FakeMainRenderer, type FakeDrawScript } from "./fake-main-renderer.js";
import { mountInStubRoot, type StubRoot } from "./stub-r3f-root.js";

// Real furniture, drawn by a renderer that replays three 0.186's order through
// the production seams (fake-main-renderer.ts): a watched piece is sighted at
// the END of the first main-view render that accounted for every part of it
// (R162, R163, R171), and never by a draw that was not its own.

interface Heard { readonly sights: readonly FurnitureSight[]; readonly drawnMs: number }

const CHAIR = getCatalogueItemBySlug("banquet-chair");
if (CHAIR === undefined) throw new Error("Missing catalogue fixture banquet-chair");
const chairItem = CHAIR;

let now = 1_000;
let seconds = 100;
let fake: FakeMainRenderer | null = null;
let mounted: StubRoot | null = null;
const view: { scene: Scene | null; camera: Camera | null } = { scene: null, camera: null };
let heard: Heard[] = [];
let releases: (() => void)[] = [];

function ViewHolder(): null {
  view.scene = useThree((state) => state.scene);
  view.camera = useThree((state) => state.camera);
  return null;
}

function renderer(): FakeMainRenderer {
  if (fake === null) throw new Error("No renderer");
  return fake;
}

function scene(): Scene {
  if (view.scene === null) throw new Error("No scene");
  return view.scene;
}

function perspective(): PerspectiveCamera {
  const camera = view.camera;
  if (camera === null || !(camera as PerspectiveCamera).isPerspectiveCamera) throw new Error("No perspective camera");
  return camera as PerspectiveCamera;
}

function mount(element: ReactElement): void {
  mounted = mountInStubRoot(<>{element}<ViewHolder /></>, 1440, 900, (canvas) => {
    fake = new FakeMainRenderer(canvas, { elapse: (ms) => { now += ms; } });
    return fake;
  });
  const camera = perspective();
  camera.position.set(0, 4, 8);
  camera.lookAt(0, 0.4, 0);
  camera.updateMatrixWorld();
}

/** One display frame at 60 Hz: the page clock, then R3F's frame, whose main draw is the fake's. */
function frame(script: FakeDrawScript = {}): void {
  renderer().script = script;
  now += 1000 / 60;
  act(() => { advance(seconds, true); });
  seconds += 1 / 60;
}

function chair(x: number, z: number): PlacedItem {
  return createPlacedItem(chairItem.id, x, z);
}

function isInstanced(object: Object3D): object is InstancedMesh {
  return (object as Partial<InstancedMesh>).isInstancedMesh === true;
}

/** The editable pool's meshes that are parts of its pieces (not floor shades, not shadow stand-ins). */
function poolParts(): InstancedMesh[] {
  const layer = scene().getObjectByName("instanced-furniture");
  if (layer === undefined) throw new Error("No furniture layer");
  const parts = layer.children.filter(isInstanced).filter(isFurnitureSightPart);
  if (parts.length < 2) throw new Error("A chair is drawn in at least two parts");
  return parts;
}

function modelParts(id: string): Mesh[] {
  const model = scene().getObjectByName(`furniture-${id}-mesh`);
  if (model === undefined) throw new Error(`No model for ${id}`);
  const parts: Mesh[] = [];
  model.traverse((object) => { if (isFurnitureSightPart(object)) parts.push(object as Mesh); });
  if (parts.length < 2) throw new Error("A chair is drawn in at least two parts");
  return parts;
}

/** The sun's shadow camera, seeing the room and the casters' own layer (hall-sun.ts). */
function sun(): OrthographicCamera {
  const camera = new OrthographicCamera(-20, 20, 20, -20, 0.1, 200);
  camera.position.set(5, 40, 5);
  camera.lookAt(0, 0, 0);
  camera.layers.enable(HALL_SUN_CASTER_LAYER);
  camera.updateMatrixWorld();
  return camera;
}

/** Renders the sun's map once a frame, nested in the window of `first` (three: the first lit object's updateBefore). */
function shadowIn(first: (object: Object3D) => boolean): FakeDrawScript["during"] {
  const camera = sun();
  let frameDrawn = -1;
  return (object, fakeRenderer) => {
    if (frameDrawn === fakeRenderer.views || !first(object)) return;
    frameDrawn = fakeRenderer.views;
    fakeRenderer.renderNested(scene(), camera, { casters: true });
  };
}

/** drawCalls risen in `mesh`'s main-view windows in the latest frame, measured round its probes. */
function windowDraws(mesh: Object3D): () => number {
  let mark = 0;
  let risen = 0;
  let views = -1;
  const before: unknown = Reflect.get(mesh, "onBeforeRender");
  const after: unknown = Reflect.get(mesh, "onAfterRender");
  mesh.onBeforeRender = (...args) => {
    if (args[2] === view.camera) {
      if (views !== renderer().views) { views = renderer().views; risen = 0; }
      mark = renderer().info.render.drawCalls;
    }
    if (typeof before === "function") Reflect.apply(before, mesh, args);
  };
  mesh.onAfterRender = (...args) => {
    if (typeof after === "function") Reflect.apply(after, mesh, args);
    if (args[2] === view.camera) risen += renderer().info.render.drawCalls - mark;
  };
  return () => risen;
}

/**
 * How far the camera moves along its right axis before the first of these world spheres leaves the view
 * (`anyOutside`) and before the last does (`allOutside`), judged by three's own Frustum as its renderer builds it.
 */
function cullingEdges(spheres: readonly Sphere[]): { readonly anyOutside: number; readonly allOutside: number } {
  const camera = perspective();
  const base = camera.position.clone();
  camera.updateMatrixWorld();
  const right = new Vector3().setFromMatrixColumn(camera.matrixWorld, 0).normalize();
  const frustum = new Frustum();
  const outside = (offset: number): boolean[] => {
    camera.position.copy(base).addScaledVector(right, offset);
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(
      new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth,
    );
    return spheres.map((sphere) => !frustum.intersectsSphere(sphere));
  };
  const search = (done: (flags: boolean[]) => boolean): number => {
    let low = 0;
    let high = 200;
    if (done(outside(low)) || !done(outside(high))) throw new Error("The spheres do not cross the frustum's edge");
    for (let step = 0; step < 80; step++) {
      const middle = (low + high) / 2;
      if (done(outside(middle))) high = middle;
      else low = middle;
    }
    return high;
  };
  const edges = { anyOutside: search((flags) => flags.some(Boolean)), allOutside: search((flags) => flags.every(Boolean)) };
  camera.position.copy(base);
  camera.updateMatrixWorld();
  return edges;
}

function cameraAlongRight(offset: number): void {
  const camera = perspective();
  const right = new Vector3().setFromMatrixColumn(camera.matrixWorld, 0).normalize();
  camera.position.addScaledVector(right, offset);
  camera.updateMatrixWorld();
}

function worldSphere(mesh: Mesh, instance?: Matrix4): Sphere {
  if (mesh.geometry.boundingSphere === null) mesh.geometry.computeBoundingSphere();
  const local = mesh.geometry.boundingSphere;
  if (local === null) throw new Error("No bounding sphere");
  const sphere = local.clone();
  if (instance !== undefined) sphere.applyMatrix4(instance);
  return sphere.applyMatrix4(mesh.matrixWorld);
}

function sighted(): (readonly [string, string])[][] {
  return heard.map((entry) => entry.sights.map((sight) => [sight.id, sight.accountedAs] as const));
}

beforeEach(() => {
  __resetFurnitureSightForTests();
  now = 1_000;
  seconds = 100;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  heard = [];
  releases = [subscribeFurnitureSight((sights, drawnMs) => { heard.push({ sights, drawnMs }); })];
  usePlacementStore.setState({ placedItems: [] });
});

afterEach(() => {
  for (const release of releases.reverse()) release();
  mounted?.unmount();
  mounted = null;
  fake = null;
  view.scene = null;
  view.camera = null;
  publishFurniturePresentation(null);
  clearAllFurnitureSettles();
  useFurnitureInspectionStore.getState().closeInspection();
  useSelectionStore.getState().clearSelection();
  usePlacementStore.setState({ placedItems: [] });
  __resetFurnitureSightForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a landing piece's sight in the planner's main view (R162, R163, R171)", () => {
  it("R149: the touchdown frame that does not draw the piece gives no sight; the 2 s render that draws it does, at its end", () => {
    mount(<><FurnitureMotion /><PlacedFurniture /></>);
    frame();
    frame();
    let touchedThisFrame = false;
    const touched: string[] = [];
    releases.push(subscribeFurnitureLandings({
      pickedUp: () => undefined,
      dropStarted: () => undefined,
      landedInPlace: () => undefined,
      // As the set-down driver: it watches the piece at its touchdown, in FurnitureMotion's frame before the render.
      touchedDown: (id) => { touched.push(id); touchedThisFrame = true; watchFurnitureSight(id); },
    }));
    act(() => { usePlacementStore.getState().placeItem(chairItem.id, 0, 0); });
    const id = usePlacementStore.getState().placedItems.at(-1)?.id;
    if (id === undefined) throw new Error("The chair was not placed");
    const parts = poolParts();
    const firstPart = parts[0];
    if (firstPart === undefined) throw new Error("No part");
    const risen = windowDraws(firstPart);
    // Its pipelines are not ready on the touchdown frame (R149: a 4.7 s node build follows), and the sun's map is
    // redrawn inside the first part's window, as three draws it from the first lit object's updateBefore.
    const during = shadowIn((object) => object === firstPart);
    for (let step = 0; step < 240 && touched.length === 0; step++) {
      touchedThisFrame = false;
      frame({ during, ready: (object) => !(touchedThisFrame && parts.includes(object as InstancedMesh)) });
    }
    expect(touched).toEqual([id]);
    // three called the parts' callbacks (the hazard is real), drawCalls rose in the window by the map, and nothing drew.
    expect(renderer().attempted).toEqual(expect.arrayContaining(parts));
    expect(renderer().drew.filter((object) => parts.includes(object as InstancedMesh))).toEqual([]);
    expect(risen()).toBeGreaterThan(0);
    expect(heard).toEqual([]);
    expect(furnitureSightWatching()).toBe(true);

    const startedAt = now + 1000 / 60;
    frame({ during, takesMs: 2_000 });
    expect(heard).toHaveLength(1);
    expect(heard[0]?.drawnMs).toBe(startedAt + 2_000);
    const [sight] = heard[0]?.sights ?? [];
    expect(sight).toMatchObject({ id, accountedAs: "drawn", ownDraws: parts.length });
    expect(sight?.nestedDraws).toBeGreaterThan(0);
    expect(sight?.rawDraws).toBe((sight?.ownDraws ?? 0) + (sight?.nestedDraws ?? 0));
    expect(furnitureSightWatching()).toBe(false);
  });

  it("R149, the pacer's way: touchdown frames the pacer did not draw give no sight; the next drawn frame does, at its end", () => {
    mount(<><FurnitureMotion /><PlacedFurniture /></>);
    frame();
    const touched: string[] = [];
    releases.push(subscribeFurnitureLandings({
      pickedUp: () => undefined, dropStarted: () => undefined, landedInPlace: () => undefined,
      // The GPU is behind (native-frame-pacer.ts): this frame's update draws nothing.
      touchedDown: (id) => { touched.push(id); watchFurnitureSight(id); renderer().script = { skip: true }; },
    }));
    act(() => { usePlacementStore.getState().placeItem(chairItem.id, 0, 0); });
    const id = usePlacementStore.getState().placedItems.at(-1)?.id;
    if (id === undefined) throw new Error("The chair was not placed");
    for (let step = 0; step < 240 && touched.length === 0; step++) frame();
    expect(touched).toEqual([id]);
    frame({ skip: true });
    expect(heard).toEqual([]);
    expect(furnitureSightWatching()).toBe(true);
    const startedAt = now + 1000 / 60;
    frame({ takesMs: 7 });
    expect(heard.map((entry) => entry.drawnMs)).toEqual([startedAt + 7]);
    expect(sighted()).toEqual([[[id, "drawn"]]]);
  });

  it("waits through a pipeline-not-ready skip for several frames, and is sighted at the end of the first ready render", () => {
    const placed = chair(0, 0);
    usePlacementStore.setState({ placedItems: [placed] });
    mount(<PlacedFurniture />);
    frame();
    const parts = poolParts();
    watchFurnitureSight(placed.id);
    for (let step = 0; step < 6; step++) frame({ ready: (object) => !parts.includes(object as InstancedMesh) });
    expect(heard).toEqual([]);
    const startedAt = now + 1000 / 60;
    frame({ takesMs: 30 });
    expect(heard.map((entry) => entry.drawnMs)).toEqual([startedAt + 30]);
  });

  it("needs EVERY part in the same render: one part not ready, no sight (R171 (2))", () => {
    const placed = chair(0, 0);
    usePlacementStore.setState({ placedItems: [placed] });
    mount(<PlacedFurniture />);
    frame();
    const parts = poolParts();
    watchFurnitureSight(placed.id);
    frame({ ready: (object) => object !== parts[0] });
    frame({ ready: (object) => object !== parts[1] });
    expect(heard).toEqual([]);
    frame();
    expect(sighted()).toEqual([[[placed.id, "drawn"]]]);
  });

  it("gives no sight while its instance is outside the drawn count, though the batch drew", () => {
    const bystander = chair(-1, 0), landing = chair(1, 0);
    usePlacementStore.setState({ placedItems: [bystander, landing] });
    mount(<PlacedFurniture />);
    frame();
    const parts = poolParts();
    watchFurnitureSight(landing.id);
    // This draw only draws the first instance (the landing chair is in slot 1).
    frame({
      around: (object) => {
        if (!parts.includes(object as InstancedMesh)) return undefined;
        const mesh = object as InstancedMesh;
        const count = mesh.count;
        mesh.count = 1;
        return () => { mesh.count = count; };
      },
    });
    expect(renderer().drew).toEqual(expect.arrayContaining(parts));
    expect(heard).toEqual([]);
    frame();
    expect(sighted()).toEqual([[[landing.id, "drawn"]]]);
  });

  it("gives no sight while its instance has a degenerate pose that is not the app's hidden state", () => {
    const bystander = chair(-1, 0), landing = chair(1, 0);
    usePlacementStore.setState({ placedItems: [bystander, landing] });
    mount(<PlacedFurniture />);
    frame();
    const [part] = poolParts();
    if (part === undefined) throw new Error("No part");
    const matrices = part.instanceMatrix.array;
    const kept = Array.from(matrices.slice(16, 32));
    new Matrix4().makeScale(0, 0, 0).setPosition(landing.x, 0, landing.z).toArray(matrices, 16);
    watchFurnitureSight(landing.id);
    frame();
    frame();
    expect(heard).toEqual([]);
    matrices.set(kept, 16);
    frame();
    expect(sighted()).toEqual([[[landing.id, "drawn"]]]);
  });

  it("accounts a piece a reveal hides (the app's hidden-instance matrix) as hidden", () => {
    const placed = chair(0, 0);
    usePlacementStore.setState({ placedItems: [placed] });
    mount(<PlacedFurniture />);
    frame();
    publishFurniturePresentation({ pieces: new Map(), others: "hidden" });
    watchFurnitureSight(placed.id);
    frame();
    expect(sighted()).toEqual([[[placed.id, "hidden"]]]);
  });

  it("is not sighted by a shadow map alone, at the top level or nested in the window; with its own draw, net of the map", () => {
    const placed = chair(0, 0);
    usePlacementStore.setState({ placedItems: [placed] });
    mount(<PlacedFurniture />);
    frame();
    const parts = poolParts();
    const firstPart = parts[0];
    if (firstPart === undefined) throw new Error("No part");
    const risen = windowDraws(firstPart);
    watchFurnitureSight(placed.id);
    renderer().renderNested(scene(), sun(), { casters: true });
    expect(heard).toEqual([]);
    const during = shadowIn((object) => object === firstPart);
    frame({ during, ready: (object) => !parts.includes(object as InstancedMesh) });
    expect(risen()).toBeGreaterThan(0);
    expect(heard).toEqual([]);
    frame({ during });
    const [sight] = heard[0]?.sights ?? [];
    expect(sight).toMatchObject({ id: placed.id, accountedAs: "drawn", ownDraws: parts.length });
    expect(sight?.nestedDraws).toBe(risen() - 1);
  });

  it("is not sighted outside the main view: a capture, a reflection of another camera, or the warm-up's pools", () => {
    const placed = chair(0, 0);
    usePlacementStore.setState({ placedItems: [placed] });
    mount(<><PlacedFurniture /><WarmPlacedVariants pools={[{ item: chairItem, capacity: 32 }]} /></>);
    frame();
    const parts = poolParts();
    const warmed: Object3D[] = [];
    scene().getObjectByName("warm-placed-variants")?.traverse((object) => {
      if (isInstanced(object) && isFurnitureSightPart(object)) warmed.push(object);
    });
    expect(warmed.length).toBeGreaterThan(0);
    watchFurnitureSight(placed.id);
    // A capture of the same scene and camera, into a target outside the view.
    renderer().renderNested(scene(), perspective());
    // The warm-up's batches (the same kind of piece, carrying no ids) draw in the main pass; the layer's own do not.
    frame({ ready: (object) => !parts.includes(object as InstancedMesh) });
    expect(renderer().drew).toEqual(expect.arrayContaining(warmed));
    // A reflection drawn with another camera inside the window of a part that did not draw.
    frame({
      ready: (object) => !parts.includes(object as InstancedMesh),
      during: (object, fakeRenderer) => { if (object === parts[0]) fakeRenderer.renderNested(scene(), sun()); },
    });
    expect(heard).toEqual([]);
    frame();
    expect(sighted()).toEqual([[[placed.id, "drawn"]]]);
  });

  it("is sighted in the planner's composed frame, whose scene pass is nested in the quad drawn to the canvas", () => {
    const placed = chair(0, 0);
    usePlacementStore.setState({ placedItems: [placed] });
    mount(<PlacedFurniture />);
    frame();
    const parts = poolParts();
    watchFurnitureSight(placed.id);
    frame({ composed: true, during: shadowIn((object) => parts.includes(object as InstancedMesh)) });
    expect(sighted()).toEqual([[[placed.id, "drawn"]]]);
    expect(heard[0]?.sights[0]?.nestedDraws).toBeGreaterThan(0);
  });

  it("pools are never culled: an instance just inside or just outside the frustum's edge is drawn (R171 (3))", () => {
    const placed = chair(0, 0);
    usePlacementStore.setState({ placedItems: [placed] });
    mount(<PlacedFurniture />);
    frame();
    const parts = poolParts();
    scene().updateMatrixWorld();
    const instance = new Matrix4();
    const spheres = parts.map((mesh) => { mesh.getMatrixAt(0, instance); return worldSphere(mesh, instance); });
    const edges = cullingEdges(spheres);
    cameraAlongRight(edges.anyOutside - 1e-4);
    watchFurnitureSight(placed.id);
    frame();
    cameraAlongRight(edges.allOutside + 1e-4 - (edges.anyOutside - 1e-4));
    watchFurnitureSight(placed.id);
    frame();
    expect(sighted()).toEqual([[[placed.id, "drawn"]], [[placed.id, "drawn"]]]);
  });

  it("an individually drawn piece is culled just outside the frustum's edge and drawn just inside, as three culls (R171 (3))", () => {
    const placed = chair(0, 0);
    usePlacementStore.setState({ placedItems: [placed] });
    useSelectionStore.getState().select(placed.id);
    useFurnitureInspectionStore.getState().openInspection(placed.id);
    mount(<PlacedFurniture />);
    frame();
    // The inspected piece is drawn on its own, not in a pool.
    expect(scene().getObjectByName("instanced-furniture")?.children.filter(isInstanced)).toEqual([]);
    const parts = modelParts(placed.id);
    scene().updateMatrixWorld();
    const edges = cullingEdges(parts.map((mesh) => worldSphere(mesh)));
    cameraAlongRight(edges.anyOutside - 1e-4);
    watchFurnitureSight(placed.id);
    frame();
    expect(renderer().drew).toEqual(expect.arrayContaining(parts));
    cameraAlongRight(edges.allOutside + 1e-4 - (edges.anyOutside - 1e-4));
    watchFurnitureSight(placed.id);
    frame();
    expect(renderer().attempted.filter((object) => parts.includes(object as Mesh))).toEqual([]);
    expect(sighted()).toEqual([[[placed.id, "drawn"]], [[placed.id, "culled"]]]);
    expect(heard[1]?.sights[0]).toMatchObject({ rawDraws: 0, nestedDraws: 0, ownDraws: 0 });
  });

  it("an individually drawn piece is not sighted while a part's pipeline is not ready, and gives back its callbacks after", () => {
    const placed = chair(0, 0);
    usePlacementStore.setState({ placedItems: [placed] });
    useSelectionStore.getState().select(placed.id);
    useFurnitureInspectionStore.getState().openInspection(placed.id);
    mount(<PlacedFurniture />);
    frame();
    const parts = modelParts(placed.id);
    const callbacksOf = (): unknown[] => parts.map((mesh) => Reflect.get(mesh, "onBeforeRender"));
    const callbacks = callbacksOf();
    watchFurnitureSight(placed.id);
    expect(callbacksOf()).not.toEqual(callbacks);
    frame({ ready: (object) => object !== parts[0] });
    expect(heard).toEqual([]);
    frame();
    expect(sighted()).toEqual([[[placed.id, "drawn"]]]);
    // Sighted, so no longer watched: its own render callbacks are its own again.
    expect(callbacksOf()).toEqual(callbacks);
  });

  it("accounts a part hidden by the app's own state as hidden: visible false, a hidden layer (both paths)", () => {
    const pooled = chair(-1, 0), inspected = chair(1, 0);
    usePlacementStore.setState({ placedItems: [pooled, inspected] });
    useSelectionStore.getState().select(inspected.id);
    useFurnitureInspectionStore.getState().openInspection(inspected.id);
    mount(<PlacedFurniture />);
    frame();
    const [poolPart] = poolParts();
    const [layered] = modelParts(inspected.id);
    if (poolPart === undefined || layered === undefined) throw new Error("No parts");
    poolPart.visible = false;
    layered.layers.set(5);
    watchFurnitureSight(pooled.id);
    watchFurnitureSight(inspected.id);
    frame();
    expect(sighted()).toEqual([[[pooled.id, "hidden"], [inspected.id, "hidden"]]]);
    poolPart.visible = true;
    layered.layers.set(0);
    const model = scene().getObjectByName(`furniture-${inspected.id}-mesh`);
    if (model === undefined) throw new Error("No model");
    model.visible = false;
    watchFurnitureSight(pooled.id);
    watchFurnitureSight(inspected.id);
    frame();
    expect(sighted()[1]).toEqual([[pooled.id, "drawn"], [inspected.id, "hidden"]]);
  });

  it("reports a sight listener that throws, and the view goes on drawing and sighting", () => {
    const reported = vi.fn();
    vi.stubGlobal("reportError", reported);
    const placed = chair(0, 0);
    usePlacementStore.setState({ placedItems: [placed] });
    mount(<PlacedFurniture />);
    frame();
    releases.push(subscribeFurnitureSight(() => { throw new Error("A listener failed"); }));
    watchFurnitureSight(placed.id);
    frame();
    expect(reported).toHaveBeenCalledOnce();
    const views = renderer().views;
    watchFurnitureSight(placed.id);
    frame();
    frame();
    expect(renderer().views).toBe(views + 2);
    expect(sighted()).toEqual([[[placed.id, "drawn"]], [[placed.id, "drawn"]]]);
  });
});
