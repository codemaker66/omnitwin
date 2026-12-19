import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { act } from "@testing-library/react";
import { PerspectiveCamera, Raycaster, Vector2, Vector3, type Intersection, type Object3D, type Ray } from "three";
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
// chairs in the placement store, stepped 120 frames so the instanced layer has settled, over the planner's hidden
// interaction floor at the Grand Hall's recorded size. That is more than the hall could seat: the rounds are packed
// closer than they could stand, in two blocks, so an aisle of open floor is left across the middle. The pick is what
// the tape's click runs: the raycaster set from the camera at the pointer, intersectObjects over the scene's children,
// then measuredPoint (on the earlier code it was also handed the ray, as its click did). Left out: the Grand Hall's
// model and its cut-aware raycast, the captured room, lines and guides, and the click's own React and store work.
//
// Five views, and in each twenty pointer positions spread over the picture and twelve aimed at points of the aisle's
// floor; five rounds: 800 timed picks, after a first (cold) one reported alone. Where each landed is counted, and the
// times are given for each place too. Then the same picks with the hidden copies of the rounds' drawn geometry kept
// from the raycaster, to show what those copies cost. It fails if any figure is missing, if the scene does not hold
// exactly the 60 rounds and 600 chairs, or if fewer than 26 different aims landed on a piece, or on the floor.
// ---------------------------------------------------------------------------

type Vec = readonly [number, number, number];
interface View { readonly name: string; readonly from: Vec; readonly to: Vec }
const VIEWS: readonly View[] = [
  { name: "low down the middle", from: [-11.5, 1.5, 0.2], to: [11, 0.5, -0.2] },
  { name: "low along the aisle, across the width", from: [0.1, 1.4, 6.5], to: [-0.1, 0.3, -6] },
  { name: "diagonal from a corner, 30 degrees down", from: [-11, 7.5, 6], to: [3, 0, -2] },
  { name: "steep plan view over the middle", from: [0.3, 18, 0.6], to: [0, 0, 0] },
  { name: "low down the middle, again", from: [-11.5, 1.5, 0.2], to: [11, 0.5, -0.2] },
];
const POINTERS: readonly (readonly [number, number])[] = [-0.6, -0.3, 0, 0.3, 0.6].flatMap((x) => [-0.45, -0.15, 0.15, 0.45].map((y) => [x, y] as const));
/** Points of open floor in the aisle, which runs the hall's width between the two blocks. */
const AISLE: readonly Vec[] = [-0.35, 0.1, 0.55].flatMap((x) => [-3.6, -1.2, 1.2, 3.6].map((z) => [x, 0, z] as const));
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
      const x = i < 5 ? -9.05 + i * 1.6 : 2.65 + (i - 5) * 1.6;
      const z = -3.75 + j * 1.5;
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

type Place = "piece" | "floor" | "nothing";

/** Where a pick landed: the floor lies at height nought, and every piece is met above it. */
function placeOf(point: readonly number[] | null): Place {
  if (point === null) return "nothing";
  return Math.abs(point[1] ?? Number.NaN) < 1e-4 ? "floor" : "piece";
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
  // The pieces by the store's own ids; anything else named like a piece is said, not counted.
  const ids = new Map(usePlacementStore.getState().placedItems.map((item) => [`furniture-${item.id}`, item.catalogueItemId] as const));
  const slugOf = new Map(CANONICAL_ASSETS.map((asset) => [asset.id as string, asset.slug] as const));
  const counted = { rounds: 0, chairs: 0 };
  const others: string[] = [];
  const copies: Object3D[] = [];
  mounted.scene.traverse((object: Object3D) => {
    if (object.name === "item-tape-surface") copies.push(object);
    if (!object.name.startsWith("furniture-")) return;
    const slug = slugOf.get(ids.get(object.name) ?? "");
    if (slug === "round-table-6ft-white") counted.rounds += 1;
    else if (slug === "banquet-chair") counted.chairs += 1;
    else others.push(object.name);
  });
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
  const aims = VIEWS.map((view) => {
    const camera = cameraFor(view);
    const atFloor = AISLE.map((point) => new Vector3(...point).project(camera))
      .filter((seen) => Math.abs(seen.x) <= 1 && Math.abs(seen.y) <= 1 && seen.z < 1)
      .map((seen) => [seen.x, seen.y] as const);
    return { view, camera, pointers: [...POINTERS, ...atFloor] };
  });
  const perView = new Map<string, number[]>();
  const perPlace: Record<Place, number[]> = { piece: [], floor: [], nothing: [] };
  const distinct: Record<Place, number> = { piece: 0, floor: 0, nothing: 0 };
  const all: number[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    aims.forEach(({ view, camera, pointers }, index) => {
      const key = `${String(index + 1)}. ${view.name}`;
      const list = perView.get(key) ?? [];
      for (const [x, y] of pointers) {
        const { ms, point } = time(camera, x, y);
        const place = placeOf(point);
        list.push(ms);
        all.push(ms);
        perPlace[place].push(ms);
        if (round === 0) distinct[place] += 1;
      }
      perView.set(key, list);
    });
  }
  // The same picks with the rounds' hidden copies kept from the raycaster: what is left is the cost without them.
  for (const copy of copies) (copy as { raycast: () => unknown }).raycast = () => false;
  const withoutCopies: number[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    for (const { camera, pointers } of aims) for (const [x, y] of pointers) withoutCopies.push(time(camera, x, y).ms);
  }

  const overall = stats(all);
  const views = [...perView.entries()].map(([name, times]) => ({ name, ...stats(times) }));
  const ms = (value: number): string => (Number.isFinite(value) ? `${value.toFixed(2)} ms` : "missing");
  const lines = [
    `pick cost ${label}: Node ${process.version}; in the scene ${String(counted.rounds)} rounds and ${String(counted.chairs)} chairs, ${String(copies.length)} hidden copies of a round's drawn geometry; also named like a piece, not counted: ${others.join(", ") || "none"}`,
    `pick cost ${label}: ${String(all.length)} timed picks, ${String(ROUNDS)} rounds of ${String(all.length / ROUNDS)} aims; of those aims ${String(distinct.piece)} landed on a piece, ${String(distinct.floor)} on the floor, ${String(distinct.nothing)} on nothing`,
    `pick cost ${label}: first pick (cold): ${ms(cold.ms)}`,
    `pick cost ${label}: all ${String(overall.count)} picks: median ${ms(overall.median)}, worst ${ms(overall.worst)}`,
    ...(["piece", "floor", "nothing"] as const).map((place) => `pick cost ${label}: landing on ${place}: median ${ms(stats(perPlace[place]).median)}, worst ${ms(stats(perPlace[place]).worst)} (${String(perPlace[place].length)} picks)`),
    `pick cost ${label}: the same ${String(withoutCopies.length)} picks with the hidden copies kept from the raycaster: median ${ms(stats(withoutCopies).median)}, worst ${ms(stats(withoutCopies).worst)}`,
    ...views.map((view) => `pick cost ${label}: ${view.name}: median ${ms(view.median)}, worst ${ms(view.worst)} (${String(view.count)} picks)`),
  ];
  for (const line of lines) console.log(line);
  const out = process.env["LAB_OUT"];
  if (out !== undefined && out !== "") {
    mkdirSync(path.join(out, "notes"), { recursive: true });
    writeFileSync(path.join(out, "notes", `pick-cost-${label}.txt`), `${lines.join("\n")}\n`);
    writeFileSync(path.join(out, "notes", `pick-cost-${label}.json`), `${JSON.stringify({ label, node: process.version, counted, others, copies: copies.length, cold: cold.ms, overall, views, distinct, perPlace, withoutCopies, all }, null, 2)}\n`);
  }

  expect(counted, "the rounds and chairs in the scene").toEqual({ rounds: 60, chairs: 600 });
  expect(others.filter((name) => !name.startsWith("furniture-template-")), "named like a piece and neither a piece nor a hidden template").toEqual([]);
  expect(all.length, "every aim timed in every round").toBe(ROUNDS * aims.reduce((sum, aim) => sum + aim.pointers.length, 0));
  expect(withoutCopies.length).toBe(all.length);
  expect([cold.ms, ...all, ...withoutCopies].every((value) => Number.isFinite(value)), "every pick timed").toBe(true);
  expect(distinct.piece, "aims that landed on a piece").toBeGreaterThanOrEqual(26);
  expect(distinct.floor, "aims that landed on the floor").toBeGreaterThanOrEqual(26);
}, 600_000);
