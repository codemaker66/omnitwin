import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { act } from "@testing-library/react";
import { PerspectiveCamera, Raycaster, Vector2, type Intersection, type Object3D, type Ray } from "three";
import { CANONICAL_ASSETS, TRADES_HALL_GRAND_HALL_DIMENSIONS } from "@omnitwin/types";
import * as pickModule from "../measure-pick.js";
import { createPlacedItem, type PlacedItem } from "../placement.js";
import { usePlacementStore } from "../../stores/placement-store.js";
import { PlacedFurniture } from "../../components/PlacedFurniture.js";
import { PlannerInteractionFloor } from "../../components/editor/PlannerInteractionFloor.js";
import { mountFrameRoot, type FrameRoot } from "../../components/__tests__/r3f-frame-root.js";

// ---------------------------------------------------------------------------
// Lab probe, never committed: the cost of the tape's pick, the arithmetic a measuring click runs to find what was
// clicked, timed in Node on a hosted machine. Not a browser, not a frame, not a slowed CPU, not the owner's device.
//
// The scene is the planner's own: its furniture component, holding 60 white-clothed 6 ft rounds and 600 banquet
// chairs in the placement store as a banquet is held, stepped 120 frames so the instanced layer has settled, over the
// planner's hidden interaction floor at the Grand Hall's size. The pick is what the tape's click runs: the
// raycaster set from the camera at the pointer, intersectObjects over the scene's children, then measuredPoint (on
// the earlier code it was also handed the ray, as its click did). Left out: the Grand Hall's model and its cut-aware
// raycast, the captured room, lines and guides, and the click's own React and store work.
//
// Five views (low down the middle, low across the width, a corner diagonal, a steep plan view, low down the middle
// again), twenty pointer positions spread over each, five rounds: 500 timed picks, the first (cold) reported alone.
// It fails if any figure is missing, if fewer than 660 pieces stand in the scene, or if the picks did not land both
// on pieces and on the floor.
// ---------------------------------------------------------------------------

type Vec = readonly [number, number, number];
interface View { readonly name: string; readonly from: Vec; readonly to: Vec }
const VIEWS: readonly View[] = [
  { name: "low down the middle", from: [-11.5, 1.5, 0.2], to: [11, 0.5, -0.2] },
  { name: "low across the width", from: [1.1, 1.4, 6.5], to: [0.9, 0.3, -6] },
  { name: "diagonal from a corner, 30 degrees down", from: [-11, 7.5, 6], to: [3, 0, -2] },
  { name: "steep plan view over the middle", from: [0.3, 18, 0.6], to: [0, 0, 0] },
  { name: "low down the middle, again", from: [-11.5, 1.5, 0.2], to: [11, 0.5, -0.2] },
];
const POINTERS: readonly (readonly [number, number])[] = [-0.6, -0.3, 0, 0.3, 0.6].flatMap((x) => [-0.45, -0.15, 0.15, 0.45].map((y) => [x, y] as const));
const ROUNDS = 5;

type Pick = (hits: readonly Intersection[], ray?: Ray) => readonly number[] | null;
const measuredPoint = (pickModule as unknown as { measuredPoint: Pick }).measuredPoint;

let root: FrameRoot | null = null;
afterEach(() => {
  root?.unmount();
  root = null;
  act(() => { usePlacementStore.setState({ placedItems: [] }); });
});

function banquet(): PlacedItem[] {
  const round = CANONICAL_ASSETS.find((asset) => asset.slug === "round-table-6ft-white");
  const chair = CANONICAL_ASSETS.find((asset) => asset.slug === "banquet-chair");
  if (round === undefined || chair === undefined) throw new Error("catalogue pieces missing");
  const items: PlacedItem[] = [];
  for (let i = 0; i < 10; i++) {
    for (let j = 0; j < 6; j++) {
      const x = -9.2 + i * 2.05;
      const z = -4.2 + j * 1.68;
      const group = `banquet-${String(i)}-${String(j)}`;
      items.push(createPlacedItem(round.id, x, z, 0, group));
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * Math.PI * 2;
        items.push(createPlacedItem(chair.id, x + Math.cos(a) * 1.25, z + Math.sin(a) * 1.25, -a + Math.PI / 2, group));
      }
    }
  }
  return items;
}

function cameraFor(view: View): PerspectiveCamera {
  const camera = new PerspectiveCamera(50, 1440 / 900, 0.1, 200);
  camera.position.set(...view.from);
  camera.lookAt(...view.to);
  camera.updateMatrixWorld(true);
  return camera;
}

function stats(times: readonly number[]): { median: number; worst: number; count: number } {
  const sorted = [...times].sort((a, b) => a - b);
  return { median: sorted[Math.floor(sorted.length / 2)] ?? Number.NaN, worst: sorted[sorted.length - 1] ?? Number.NaN, count: sorted.length };
}

it("lab probe: the cost of the tape's pick in a banquet of 660 pieces", () => {
  const label = process.env["PROBE_LABEL"] ?? "candidate";
  act(() => { usePlacementStore.setState({ placedItems: banquet() }); });
  const mounted = mountFrameRoot(
    <>
      <PlannerInteractionFloor geometry={null} dimensions={TRADES_HALL_GRAND_HALL_DIMENSIONS} />
      <PlacedFurniture />
    </>,
  );
  root = mounted;
  for (let step = 0; step < 120; step++) mounted.frame(1 / 60);
  mounted.scene.updateMatrixWorld(true);
  let pieces = 0;
  mounted.scene.traverse((object: Object3D) => { if (object.name.startsWith("furniture-")) pieces += 1; });
  const sceneChildren = mounted.scene.parent?.children ?? [mounted.scene];

  const raycaster = new Raycaster();
  const pointer = new Vector2();
  const pick = (camera: PerspectiveCamera, x: number, y: number): readonly number[] | null => {
    pointer.set(x, y);
    raycaster.setFromCamera(pointer, camera);
    return measuredPoint(raycaster.intersectObjects(sceneChildren, true), raycaster.ray);
  };
  const time = (camera: PerspectiveCamera, x: number, y: number): { ms: number; point: readonly number[] | null } => {
    const start = performance.now();
    const point = pick(camera, x, y);
    return { ms: performance.now() - start, point };
  };

  const firstView = VIEWS[0];
  if (firstView === undefined) throw new Error("no view");
  const cold = time(cameraFor(firstView), 0, 0);
  const perView = new Map<string, number[]>();
  const all: number[] = [];
  let onPieces = 0;
  let onFloor = 0;
  let onNothing = 0;
  for (let round = 0; round < ROUNDS; round++) {
    VIEWS.forEach((view, index) => {
      const camera = cameraFor(view);
      const key = `${String(index + 1)}. ${view.name}`;
      const list = perView.get(key) ?? [];
      for (const [x, y] of POINTERS) {
        const { ms, point } = time(camera, x, y);
        list.push(ms);
        all.push(ms);
        if (point === null) onNothing += 1;
        else if ((point[1] ?? 0) > 0.02) onPieces += 1;
        else onFloor += 1;
      }
      perView.set(key, list);
    });
  }

  const overall = stats(all);
  const views = [...perView.entries()].map(([name, times]) => ({ name, ...stats(times) }));
  const ms = (value: number): string => (Number.isFinite(value) ? `${value.toFixed(2)} ms` : "missing");
  const lines = [
    `pick cost ${label}: Node ${process.version}, ${String(pieces)} pieces in the scene, ${String(all.length)} timed picks (${String(ROUNDS)} rounds of ${String(VIEWS.length)} views x ${String(POINTERS.length)} pointer positions); landed on pieces ${String(onPieces)}, on the floor ${String(onFloor)}, on nothing ${String(onNothing)}`,
    `pick cost ${label}: first pick (cold): ${ms(cold.ms)}`,
    `pick cost ${label}: all ${String(overall.count)} picks: median ${ms(overall.median)}, worst ${ms(overall.worst)}`,
    ...views.map((view) => `pick cost ${label}: ${view.name}: median ${ms(view.median)}, worst ${ms(view.worst)} (${String(view.count)} picks)`),
  ];
  for (const line of lines) console.log(line);
  const out = process.env["LAB_OUT"];
  if (out !== undefined && out !== "") {
    mkdirSync(path.join(out, "notes"), { recursive: true });
    writeFileSync(path.join(out, "notes", `pick-cost-${label}.txt`), `${lines.join("\n")}\n`);
    writeFileSync(path.join(out, "notes", `pick-cost-${label}.json`), `${JSON.stringify({ label, node: process.version, pieces, cold: cold.ms, overall, views, onPieces, onFloor, onNothing, all }, null, 2)}\n`);
  }

  expect(pieces, "pieces in the scene").toBe(660);
  expect(all.length).toBe(ROUNDS * VIEWS.length * POINTERS.length);
  expect(all.every((value) => Number.isFinite(value)), "every pick timed").toBe(true);
  expect(Number.isFinite(cold.ms), "the cold pick timed").toBe(true);
  expect(onPieces, "picks that landed on a piece").toBeGreaterThan(25);
  expect(onFloor, "picks that landed on the floor").toBeGreaterThan(25);
}, 600_000);
