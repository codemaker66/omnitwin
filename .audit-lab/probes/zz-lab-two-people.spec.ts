import { expect, test, type Browser, type Page } from "@playwright/test";
import {
  FIRST_ID, SECOND_ID, ROUND_TABLE, answerIfAsked, closeDatabase, createLayout, dressPiece, judge, movePiece, note,
  openPlanner, person, pieceAt, placeTable, removePiece, sleep, storedLayout, viewOf, waitLive, waitRested,
  type Person, type Piece, type Planner, type Spot, type View,
} from "./zz-lab-live-stack.js";

// ---------------------------------------------------------------------------
// Audit lab: two people working in one layout for real minutes. Two browsers on the live stack, each person placing,
// dragging with the mouse, dressing and taking away tables at a steady hand for three minutes, from a fixed seed,
// over an ordinary link and over a slow one (the browser delays every API request, and each frame of the layout's
// socket each way by half as much).
//
// The seed fixes each person's dice, not the session: what a roll does depends on what the page shows at that moment
// (which tables stand where, which are in open view for the mouse), and two browsers interleave differently each run.
//
// A mouse drag can carry a table further than the pointer went: the page moves a table by the distance under the
// pointer on the floor, and the pointer here presses and lets go over a table's top, 0.74 m up, so the table travels
// farther than meant (more the lower the camera). The page lets a table be let go past a wall, and the API then
// refuses every save of that page (422) until it is back on the floor. As a person who reads the save line does,
// the person here takes back what they just dragged, to where they meant it, and goes on.
//
// Recorded for each person: how often they were asked to choose a version; how often a save was refused, and with
// what; the requests they sent in their busiest minute, by kind; how long until the other's change was on their
// screen; how far each mouse drag carried its table against the way meant, and the camera's height; each table let
// go off the floor: when the line said so, the saves refused meanwhile, the other's changes made meanwhile and how
// many reached this screen, and how long after taking it back the page held nothing unsaved. Judged, once both have
// rested: whether both screens and the database hold the same layout. The rest is printed as one summary line per
// run, and kept in notes/two-people.jsonl.
// ---------------------------------------------------------------------------

const FILE = "two-people";
const SEED = Number(process.env["LAB_SEED"] ?? "20261215");
const SESSION_MS = Number(process.env["LAB_SESSION_MS"] ?? "180000");
const SLOW_MS = Number(process.env["LAB_SLOW_MS"] ?? "500");
const CENTREPIECES = ["Candles", "Flowers", "Lantern"] as const;
/** Tables are kept this far apart, so a spot names one table. */
const APART = 2.4;

test.describe.configure({ timeout: SESSION_MS + 9 * 60_000 });

let first: Person;
let second: Person;

test.beforeAll(async () => {
  first = await person(FIRST_ID, "first planner");
  second = await person(SECOND_ID, "second planner");
});

test.afterAll(async () => {
  await closeDatabase();
});

/** A small seeded generator (mulberry32): the same seed gives the same intentions. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type ActionKind = "place" | "drag" | "dress" | "remove" | "take back";
type Condition =
  | { readonly kind: "at"; readonly x: number; readonly z: number }
  | { readonly kind: "absent"; readonly x: number; readonly z: number }
  | { readonly kind: "dressed"; readonly x: number; readonly z: number; readonly centerpiece: string };

interface Action { readonly kind: ActionKind; readonly at: number; readonly token: string | null }

/** One drag the mouse made: where the table stood, where it was meant to go, where it landed, the camera's height. */
interface MouseDrag { readonly from: Spot; readonly meant: Spot; readonly landed: Spot; readonly cameraY: number }

/** A table this person let go of with the mouse, not yet known to be saved. */
interface Dropped { readonly at: number; readonly meant: Spot; readonly landed: Spot }

/** A table let go off the room's floor, and taken back. */
interface OffFloor {
  readonly droppedAt: number;
  readonly meant: Spot;
  readonly landed: Spot;
  /** When the save line said a placement is off the floor. */
  readonly readAt: number;
  /** This page's saves refused off the floor by then. */
  readonly refusedBy: number;
  readonly takenBackAt: number;
  /** How long after taking it back the page held nothing unsaved and a clear save line; null if not within 20 s. */
  readonly savedAfterMs: number | null;
}

interface Actor {
  readonly planner: Planner;
  readonly other: Planner;
  readonly random: () => number;
  /** Which half of the hall this person works in: -1 the west, 1 the east. */
  readonly side: -1 | 1;
  /** Where this person's own tables stand, as they left them. */
  own: Spot[];
  readonly actions: Action[];
  readonly skipped: Map<string, number>;
  readonly drags: { tried: number; byMouse: number; fellBack: Map<string, number>; readonly mouse: MouseDrag[] };
  dropped: Dropped[];
  readonly offFloor: OffFloor[];
  tokens: number;
}

const OFF_THE_FLOOR = "PLACEMENT_OUT_OF_BOUNDS";

function bump(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}

/** Every change the other makes is looked for on this page's screen, by its own clock. */
async function installWatch(page: Page): Promise<void> {
  await page.evaluate(async () => {
    interface Item { readonly x: number; readonly z: number; readonly centerpiece?: string | null }
    interface Store { getState(): { readonly placedItems: readonly Item[] }; subscribe(listener: (s: { readonly placedItems: readonly Item[] }) => void): () => void }
    type Wanted = { readonly kind: "at" | "absent" | "dressed"; readonly x: number; readonly z: number; readonly centerpiece?: string };
    const placement = (await import("/src/stores/placement-store.ts")) as { readonly usePlacementStore: Store };
    const pending = new Map<string, Wanted>();
    const seen: Record<string, number> = {};
    const near = (item: Item, want: Wanted, within: number): boolean => Math.hypot(item.x - want.x, item.z - want.z) <= within;
    const meets = (items: readonly Item[], want: Wanted): boolean => want.kind === "absent"
      ? !items.some((item) => near(item, want, 0.3))
      : items.some((item) => near(item, want, 0.02) && (want.kind !== "dressed" || item.centerpiece === want.centerpiece));
    const check = (items: readonly Item[]): void => {
      for (const [token, want] of pending) {
        if (meets(items, want)) {
          seen[token] = Date.now();
          pending.delete(token);
        }
      }
    };
    placement.usePlacementStore.subscribe((state) => { check(state.placedItems); });
    Object.assign(window, {
      __labWatch: {
        seen,
        add(token: string, want: Wanted): void {
          pending.set(token, want);
          check(placement.usePlacementStore.getState().placedItems);
        },
      },
    });
  });
}

async function watchFor(page: Page, token: string, want: Condition): Promise<void> {
  await page.evaluate(({ t, w }) => {
    const watch: unknown = Reflect.get(window, "__labWatch");
    if (typeof watch === "object" && watch !== null) (Reflect.get(watch, "add") as (token: string, want: unknown) => void)(t, w);
  }, { t: token, w: want }).catch(() => undefined);
}

async function seenOn(page: Page): Promise<Record<string, number>> {
  return page.evaluate(() => {
    const watch: unknown = Reflect.get(window, "__labWatch");
    const seen: unknown = typeof watch === "object" && watch !== null ? Reflect.get(watch, "seen") : null;
    return typeof seen === "object" && seen !== null ? { ...(seen as Record<string, number>) } : {};
  }).catch(() => ({}));
}

/** How often this page was asked "which version": every time a save conflict appeared, counted in the page. */
async function installAskedCount(page: Page): Promise<void> {
  await page.evaluate(async () => {
    interface Store { getState(): { readonly saveConflict?: unknown }; subscribe(listener: (s: { readonly saveConflict?: unknown }) => void): () => void }
    const editor = (await import("/src/stores/editor-store.ts")) as { readonly useEditorStore: Store };
    const counts = { asked: 0 };
    let had = editor.useEditorStore.getState().saveConflict != null;
    editor.useEditorStore.subscribe((state) => {
      const has = state.saveConflict != null;
      if (has && !had) counts.asked += 1;
      had = has;
    });
    Object.assign(window, { __labAsked: counts });
  });
}

async function askedOn(page: Page): Promise<number> {
  return page.evaluate(() => {
    const counts: unknown = Reflect.get(window, "__labAsked");
    const asked: unknown = typeof counts === "object" && counts !== null ? Reflect.get(counts, "asked") : null;
    return typeof asked === "number" ? asked : -1;
  }).catch(() => -1);
}

/** A free spot in this person's half, at least APART from every table they see. */
function freeSpot(actor: Actor, pieces: readonly Piece[]): Spot | null {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const x = actor.side * (1.5 + Math.floor(actor.random() * 16) * 0.5);
    const z = -4 + Math.floor(actor.random() * 17) * 0.5;
    if (pieces.every((piece) => Math.hypot(piece.x - x, piece.z - z) >= APART)) return { x, z };
  }
  return null;
}

/** Screen points over a spot of the floor, at a table top's height, as this page's camera draws them. */
async function screenPoints(page: Page, from: Spot, to: Spot): Promise<{ readonly from: readonly [number, number]; readonly to: readonly [number, number]; readonly cameraY: number } | { readonly why: string }> {
  return page.evaluate(({ a, b }) => {
    interface Vec { clone(): Vec; set(x: number, y: number, z: number): Vec; project(camera: unknown): Vec; readonly x: number; readonly y: number; readonly z: number }
    interface Bridge { readonly camera: { readonly position: Vec }; readonly gl: { readonly domElement: HTMLCanvasElement } }
    const bridge = Reflect.get(window, "__venPerf") as Bridge | undefined;
    if (bridge === undefined) return { why: "no renderer bridge" };
    const canvas = bridge.gl.domElement;
    const rect = canvas.getBoundingClientRect();
    const onScreen = (spot: { readonly x: number; readonly z: number }): [number, number] | null => {
      const v = bridge.camera.position.clone().set(spot.x, 0.74, spot.z).project(bridge.camera);
      if (v.z < -1 || v.z > 1) return null;
      return [rect.left + (v.x * 0.5 + 0.5) * rect.width, rect.top + (-v.y * 0.5 + 0.5) * rect.height];
    };
    const open = (point: [number, number] | null): boolean => point !== null
      && point[0] > rect.left + 8 && point[0] < rect.right - 8 && point[1] > rect.top + 8 && point[1] < rect.bottom - 8
      && document.elementFromPoint(point[0], point[1]) === canvas;
    const start = onScreen(a);
    const end = onScreen(b);
    if (start === null || !open(start)) return { why: "the table is not in open view" };
    if (end === null || !open(end)) return { why: "the place to drag to is not in open view" };
    return { from: start, to: end, cameraY: bridge.camera.position.y };
  }, { a: from, b: to }).catch(() => ({ why: "the page could not be read" }));
}

/** Drags a table with the mouse; if the mouse cannot, moves it as the drag's gesture would and says why. */
async function drag(actor: Actor, piece: Piece, to: Spot): Promise<Spot> {
  const page = actor.planner.page;
  actor.drags.tried += 1;
  const points = await screenPoints(page, piece, to);
  if ("why" in points) {
    bump(actor.drags.fellBack, points.why);
  } else {
    await page.mouse.move(points.from[0], points.from[1]);
    await page.mouse.down();
    await page.mouse.move(points.to[0], points.to[1], { steps: 4 });
    await page.mouse.up();
    const started = Date.now();
    while (Date.now() - started < 3_000) {
      const view = await viewOf(page);
      // By its id; or, if a save renamed it meanwhile, the table now standing near where it was dragged to.
      const moved = view?.editor.find((p) => p.id === piece.id) ?? (view === null ? null : pieceAt(view.editor, to, 1.0));
      if (moved !== null && Math.hypot(moved.x - piece.x, moved.z - piece.z) > 0.3) {
        actor.drags.byMouse += 1;
        const landed = { x: moved.x, z: moved.z };
        actor.drags.mouse.push({ from: { x: piece.x, z: piece.z }, meant: to, landed, cameraY: points.cameraY });
        actor.dropped.push({ at: started, meant: to, landed });
        return landed;
      }
      await sleep(250);
    }
    bump(actor.drags.fellBack, "the mouse did not move the table");
  }
  await movePiece(page, piece.id, to.x, to.z);
  return to;
}

/** How long until the page holds nothing unsaved, no save out and a clear save line ("which version" answered as asked); null past the limit. */
async function settledWithin(planner: Planner, limitMs: number): Promise<number | null> {
  const started = Date.now();
  while (Date.now() - started < limitMs) {
    await answerIfAsked(planner);
    const view = await viewOf(planner.page);
    if (view !== null && !view.dirty && !view.saving && view.saveError === null) return Date.now() - started;
    await sleep(250);
  }
  return null;
}

/**
 * The save line says a placement is off the room's floor. The person takes back each table they let go of with the
 * mouse since everything was last saved, to where they meant it, as the drag's gesture moves a table, and waits for
 * the page to save.
 */
async function takeBack(actor: Actor, view: View): Promise<void> {
  const page = actor.planner.page;
  const readAt = Date.now();
  const refusedBy = actor.planner.traffic.refused.get(`422 ${OFF_THE_FLOOR}`) ?? 0;
  const drops = actor.dropped;
  actor.dropped = [];
  const standing = drops.flatMap((drop) => {
    const piece = pieceAt(view.editor, drop.landed, 0.05);
    return piece === null ? [] : [{ drop, piece }];
  });
  if (standing.length === 0) {
    bump(actor.skipped, "the save line said off the floor, and no table they let go of stood where it landed");
    return;
  }
  const taken: { readonly drop: Dropped; readonly at: number }[] = [];
  for (const { drop, piece } of standing) {
    const at = await movePiece(page, piece.id, drop.meant.x, drop.meant.z);
    const token = `${actor.planner.person.label}-${String(actor.tokens += 1)}`;
    actor.own = actor.own.filter((spot) => Math.hypot(spot.x - drop.landed.x, spot.z - drop.landed.z) > 0.05);
    actor.own.push(drop.meant);
    actor.actions.push({ kind: "take back", at, token });
    taken.push({ drop, at });
    await watchFor(actor.other.page, token, { kind: "at", x: drop.meant.x, z: drop.meant.z });
  }
  const savedAfterMs = await settledWithin(actor.planner, 20_000);
  for (const { drop, at } of taken) {
    actor.offFloor.push({ droppedAt: drop.at, meant: drop.meant, landed: drop.landed, readAt, refusedBy, takenBackAt: at, savedAfterMs });
  }
}

/** Once the work ends: the last save of each page goes or is refused; a table left off the floor is taken back. */
async function lastLook(actor: Actor): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < 15_000) {
    await answerIfAsked(actor.planner);
    const view = await viewOf(actor.planner.page);
    if (view !== null && view.saveErrorCode === OFF_THE_FLOOR && actor.dropped.length > 0) { await takeBack(actor, view); return; }
    if (view !== null && ((!view.dirty && !view.saving) || view.saveError !== null)) return;
    await sleep(250);
  }
}

async function act(actor: Actor): Promise<void> {
  const page = actor.planner.page;
  const view = await viewOf(page);
  if (view === null) { bump(actor.skipped, "page unreadable"); return; }
  // The save line says a placement is off the room's floor: this turn, the person takes back what they just dragged.
  if (view.saveErrorCode === OFF_THE_FLOOR) {
    if (actor.dropped.length > 0) { await takeBack(actor, view); return; }
    bump(actor.skipped, "the save line said off the floor, with no table let go of since the last save");
  }
  // Everything saved: what they let go of stands where the API took it.
  if (!view.dirty && !view.saving && view.saveError === null) actor.dropped = [];
  // What this person still finds of their own: a table moved or taken away by the other is no longer theirs to find.
  actor.own = actor.own.filter((spot) => pieceAt(view.editor, spot, 0.05) !== null);
  const roll = actor.random();
  const kind: ActionKind = actor.own.length < 3 ? "place" : roll < 0.3 ? "place" : roll < 0.6 ? "drag" : roll < 0.8 ? "dress" : actor.own.length > 3 ? "remove" : "place";
  const pick = (spots: readonly Spot[]): Spot | undefined => spots[Math.floor(actor.random() * spots.length)];
  const token = `${actor.planner.person.label}-${String(actor.tokens += 1)}`;
  if (kind === "place") {
    const spot = freeSpot(actor, view.editor);
    if (spot === null) { bump(actor.skipped, "no free floor to place on"); return; }
    const at = await placeTable(page, spot.x, spot.z);
    actor.own.push(spot);
    actor.actions.push({ kind, at, token });
    await watchFor(actor.other.page, token, { kind: "at", x: spot.x, z: spot.z });
    return;
  }
  if (kind === "drag") {
    // Mostly their own tables; one drag in five takes whichever table it lands on, the other's included.
    const target = actor.random() < 0.8 ? pick(actor.own) : pick(view.editor.map((p) => ({ x: p.x, z: p.z })));
    const piece = target === undefined ? null : pieceAt(view.editor, target, 0.05);
    if (target === undefined || piece === null) { bump(actor.skipped, "no table to drag"); return; }
    const spot = freeSpot(actor, view.editor.filter((p) => p.id !== piece.id));
    if (spot === null) { bump(actor.skipped, "no free floor to drag to"); return; }
    const at = Date.now();
    const landed = await drag(actor, piece, spot);
    actor.own = actor.own.filter((s) => Math.hypot(s.x - piece.x, s.z - piece.z) > 0.05);
    actor.own.push(landed);
    actor.actions.push({ kind, at, token });
    await watchFor(actor.other.page, token, { kind: "at", x: landed.x, z: landed.z });
    return;
  }
  const spot = pick(actor.own);
  const piece = spot === undefined ? null : pieceAt(view.editor, spot, 0.05);
  if (spot === undefined || piece === null) { bump(actor.skipped, `no table to ${kind}`); return; }
  if (kind === "dress") {
    const choices = CENTREPIECES.filter((c) => c !== piece.centerpiece);
    const centerpiece = choices[Math.floor(actor.random() * choices.length)] ?? CENTREPIECES[0];
    const at = await dressPiece(page, piece.id, centerpiece);
    if (at === null) { bump(actor.skipped, "this planner has no dressing"); return; }
    actor.actions.push({ kind, at, token });
    await watchFor(actor.other.page, token, { kind: "dressed", x: piece.x, z: piece.z, centerpiece });
    return;
  }
  const at = await removePiece(page, piece.id);
  actor.own = actor.own.filter((s) => s !== spot);
  actor.actions.push({ kind, at, token });
  await watchFor(actor.other.page, token, { kind: "absent", x: piece.x, z: piece.z });
}

async function work(actor: Actor, endAt: number): Promise<void> {
  while (Date.now() < endAt) {
    // A question of "which version" is answered first, as a person must before working on.
    await answerIfAsked(actor.planner);
    try {
      await act(actor);
    } catch (failure) {
      bump(actor.skipped, `an action failed: ${failure instanceof Error ? (failure.message.split("\n")[0] ?? "").slice(0, 80) : "unknown"}`);
    }
    // A steady hand: two to four seconds between one thing and the next.
    await sleep(2_000 + Math.floor(actor.random() * 2_000));
  }
}

function percentile(sorted: readonly number[], share: number): number {
  if (sorted.length === 0) return Number.NaN;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(share * sorted.length) - 1))] ?? Number.NaN;
}

function busiestMinute(sent: readonly { readonly at: number; readonly kind: string }[]): { readonly total: number; readonly kinds: string } {
  const sorted = [...sent].sort((a, b) => a.at - b.at);
  let best = { start: 0, end: 0 };
  let low = 0;
  for (let high = 0; high < sorted.length; high += 1) {
    while ((sorted[high]?.at ?? 0) - (sorted[low]?.at ?? 0) >= 60_000) low += 1;
    if (high - low + 1 > best.end - best.start) best = { start: low, end: high + 1 };
  }
  const kinds = new Map<string, number>();
  for (const request of sorted.slice(best.start, best.end)) bump(kinds, request.kind);
  return {
    total: best.end - best.start,
    kinds: [...kinds].sort((a, b) => b[1] - a[1]).map(([kind, n]) => `${kind} ${String(n)}`).join(", "),
  };
}

const ms = (value: number): string => Number.isNaN(value) ? "none" : value >= 1_000 ? `${(value / 1_000).toFixed(1)} s` : `${String(Math.round(value))} ms`;

const at1 = (value: number): string => value.toFixed(1);
const xz = (where: Spot): string => `${at1(where.x)},${at1(where.z)}`;

/** Each mouse drag: how far the table went against how far it was meant to go, and the camera's height then. */
function mouseCarried(actor: Actor): { readonly line: string; readonly record: readonly Record<string, unknown>[] } {
  const record = actor.drags.mouse.map((drag) => {
    const meant = Math.hypot(drag.meant.x - drag.from.x, drag.meant.z - drag.from.z);
    const went = Math.hypot(drag.landed.x - drag.from.x, drag.landed.z - drag.from.z);
    return { from: drag.from, meant: drag.meant, landed: drag.landed, cameraY: drag.cameraY, carried: meant > 0.5 ? went / meant : null };
  });
  const line = record.length === 0
    ? "no mouse drag"
    : `mouse drags carried their table ${record.map((one) => (one.carried === null ? "-" : `${one.carried.toFixed(2)}x`)).join(", ")} as far as meant `
      + `(camera ${record.map((one) => at1(one.cameraY)).join(", ")} m up)`;
  return { line, record };
}

/**
 * Each table let go off the floor: where, and where meant; when the save line said so; the saves refused by then; the
 * other's changes made between the drop and the taking back, and how many reached this screen; then how long the page
 * took to hold nothing unsaved.
 */
function offTheFloor(actor: Actor, otherActor: Actor, seenHere: Record<string, number>, started: number): { readonly line: string; readonly record: readonly Record<string, unknown>[] } {
  const record = actor.offFloor.map((off) => {
    const meanwhile = otherActor.actions.filter((action) => action.token !== null && action.at >= off.droppedAt && action.at <= off.takenBackAt);
    const arrived = meanwhile.filter((action) => action.token !== null && seenHere[action.token] !== undefined).length;
    return { ...off, droppedAtS: (off.droppedAt - started) / 1000, otherMeanwhile: meanwhile.length, otherArrived: arrived };
  });
  const line = record.length === 0
    ? "nothing let go off the floor"
    : `let go off the floor ${String(record.length)}: ${record.map((one) => `at ${xz(one.landed)} (meant ${xz(one.meant)}, ${at1(one.droppedAtS)} s in), `
      + `the line said so after ${ms(one.readAt - one.droppedAt)}, ${String(one.refusedBy)} saves refused off the floor by then, `
      + `the other's changes meanwhile ${String(one.otherArrived)} of ${String(one.otherMeanwhile)} on this screen, taken back, `
      + `${one.savedAfterMs === null ? "NOT all saved within 20 s" : `all saved ${ms(one.savedAfterMs)} later`}`).join("; ")}`;
  return { line, record };
}

async function account(actor: Actor, otherActor: Actor, started: number): Promise<{ readonly line: string; readonly record: Record<string, unknown> }> {
  const { planner, other } = actor;
  const asked = await askedOn(planner.page);
  const seen = await seenOn(other.page);
  const carried = mouseCarried(actor);
  const off = offTheFloor(actor, otherActor, await seenOn(planner.page), started);
  const delays: number[] = [];
  let never = 0;
  for (const action of actor.actions) {
    if (action.token === null) continue;
    const at = seen[action.token];
    if (at === undefined) never += 1;
    else delays.push(Math.max(0, at - action.at));
  }
  delays.sort((a, b) => a - b);
  const byKind = new Map<string, number>();
  for (const action of actor.actions) bump(byKind, action.kind);
  const busiest = busiestMinute(planner.traffic.sent);
  const refused = [...planner.traffic.refused].map(([why, n]) => `${why} x${String(n)}`).join(", ");
  const fellBack = [...actor.drags.fellBack].map(([why, n]) => `${why} x${String(n)}`).join(", ");
  const skipped = [...actor.skipped].map(([why, n]) => `${why} x${String(n)}`).join(", ");
  const line = `${planner.person.label}: ${String(actor.actions.length)} actions (${[...byKind].map(([k, n]) => `${k} ${String(n)}`).join(", ")}; `
    + `${String(actor.drags.byMouse)} of ${String(actor.drags.tried)} drags by the mouse), asked which version ${String(asked)}, `
    + `saves refused ${refused === "" ? "none" : refused} of ${String(planner.traffic.saves)} sent, `
    + `busiest minute ${String(busiest.total)} requests (${busiest.kinds}), `
    + `on the other's screen after median ${ms(percentile(delays, 0.5))}, p95 ${ms(percentile(delays, 0.95))}, max ${ms(delays.at(-1) ?? Number.NaN)}, never ${String(never)}, `
    + `${carried.line}, ${off.line}${skipped === "" ? "" : `, skipped ${skipped}`}`;
  return {
    line,
    record: {
      person: planner.person.label, actions: actor.actions.length, byKind: Object.fromEntries(byKind), asked, answeredByTheCase: planner.answered,
      savesSent: planner.traffic.saves, refused: Object.fromEntries(planner.traffic.refused), busiestMinute: busiest,
      framesSent: Object.fromEntries(planner.traffic.framesSent), seenByOther: { delaysMs: delays, never },
      drags: { tried: actor.drags.tried, byMouse: actor.drags.byMouse, fellBack: fellBack || "none", mouse: carried.record }, skipped: skipped || "none",
      offFloor: off.record,
      pageErrors: planner.traffic.pageErrors.length, consoleErrors: planner.traffic.consoleErrors.length,
      hostsRefused: [...planner.traffic.blockedHosts],
    },
  };
}

/** The layout as a sorted list of tables, for the notes: where each stands and what dresses it. */
function layoutOf(pieces: readonly Piece[]): string[] {
  return pieces.map((p) => `${p.x.toFixed(3)},${p.z.toFixed(3)},${p.centerpiece ?? "-"}`).sort();
}

/** The same layout: table for table, each within a centimetre (the database keeps millimetres) and dressed alike. */
function sameLayout(left: readonly Piece[], right: readonly Piece[]): boolean {
  if (left.length !== right.length) return false;
  const unused = [...right];
  for (const piece of left) {
    const index = unused.findIndex((other) => Math.hypot(other.x - piece.x, other.z - piece.z) <= 0.01 && (other.centerpiece ?? null) === (piece.centerpiece ?? null));
    if (index < 0) return false;
    unused.splice(index, 1);
  }
  return true;
}

async function session(browser: Browser, link: string, slowMs: number): Promise<void> {
  const layout = await createLayout(first, [[-6, -2], [6, 2]], `Two people, ${link} link`);
  const a = await openPlanner(browser, first, layout.id, { slowMs, routeSocket: true });
  const b = await openPlanner(browser, second, layout.id, { slowMs, routeSocket: true });
  const planners = [a, b];
  try {
    await waitLive(a, 2, 90_000);
    await waitLive(b, 2, 90_000);
    for (const planner of planners) {
      await installWatch(planner.page);
      await installAskedCount(planner.page);
    }
    const before = await waitRested(planners, layout.id, 30_000);
    const actors: Actor[] = [
      {
        planner: a, other: b, random: seeded(SEED * 2 + 1), side: -1, own: [{ x: -6, z: -2 }], actions: [], skipped: new Map(),
        drags: { tried: 0, byMouse: 0, fellBack: new Map(), mouse: [] }, dropped: [], offFloor: [], tokens: 0,
      },
      {
        planner: b, other: a, random: seeded(SEED * 2 + 2), side: 1, own: [{ x: 6, z: 2 }], actions: [], skipped: new Map(),
        drags: { tried: 0, byMouse: 0, fellBack: new Map(), mouse: [] }, dropped: [], offFloor: [], tokens: 0,
      },
    ];
    const started = Date.now();
    await Promise.all(actors.map((actor) => work(actor, started + SESSION_MS)));
    const worked = Date.now() - started;
    await Promise.all(actors.map(lastLook));

    // Both rest: no more edits; each answers a question still waiting; then a quiet moment.
    const rest = await waitRested(planners, layout.id, 90_000);
    await sleep(3_000);
    const stored = await storedLayout(layout.id);
    const viewA = await viewOf(a.page);
    const viewB = await viewOf(b.page);
    const surfaces: { readonly name: string; readonly pieces: readonly Piece[] }[] = [
      { name: "the database", pieces: stored.pieces },
      { name: "the first screen", pieces: viewA?.scene ?? [] },
      { name: "the second screen", pieces: viewB?.scene ?? [] },
      { name: "the first editor", pieces: viewA?.editor ?? [] },
      { name: "the second editor", pieces: viewB?.editor ?? [] },
    ];
    const differing = surfaces.filter((s) => !sameLayout(s.pieces, stored.pieces)).map((s) => s.name);
    const same = viewA !== null && viewB !== null && differing.length === 0;
    const twice = surfaces.map((s) => `${s.name} ${String(judge(s.name, [], s.pieces).twice)}`).join(", ");
    const accounts = await Promise.all(actors.map((actor, index) => account(actor, actors[1 - index] ?? actor, started)));
    const summary = `[two-people] ${link} link${slowMs > 0 ? ` (${String(slowMs)} ms a request)` : ""}, ${String(Math.round(worked / 1000))} s from seed ${String(SEED)}: `
      + `${accounts.map((x) => x.line).join("; ")}; at rest: ${rest.rested ? `after ${(rest.waitedMs / 1000).toFixed(1)} s` : `NOT after ${(rest.waitedMs / 1000).toFixed(0)} s (${rest.state})`}, `
      + `the database ${String(stored.pieces.length)} tables at revision ${String(stored.revision)}, screens ${String(viewA?.scene.length ?? "unreadable")} and ${String(viewB?.scene.length ?? "unreadable")}, `
      + `standing twice: ${twice}; same layout on both screens and in the database: ${same ? "yes" : `NO (${differing.join(", ") || "a page could not be read"} differ${differing.length === 1 ? "s" : ""})`}`;
    // eslint-disable-next-line no-console -- the run's own account of what it found
    console.log(summary);
    note(`${FILE}.txt`, summary);
    note(`${FILE}.jsonl`, JSON.stringify({
      link, slowMs, seed: SEED, workedMs: worked, restedBefore: before.rested, rest, people: accounts.map((x) => x.record),
      end: {
        same, differing, revision: stored.revision,
        database: layoutOf(stored.pieces), firstScreen: viewA === null ? null : layoutOf(viewA.scene), secondScreen: viewB === null ? null : layoutOf(viewB.scene),
        firstEditor: viewA === null ? null : layoutOf(viewA.editor), secondEditor: viewB === null ? null : layoutOf(viewB.editor),
        firstState: viewA === null ? null : { revision: viewA.revision, dirty: viewA.dirty, asked: viewA.asked, saveError: viewA.saveError },
        secondState: viewB === null ? null : { revision: viewB.revision, dirty: viewB.dirty, asked: viewB.asked, saveError: viewB.saveError },
      },
      table: ROUND_TABLE,
    }));
    expect(same, summary).toBe(true);
  } finally {
    for (const planner of planners) await planner.context.close().catch(() => undefined);
  }
}

test("two people for three minutes over an ordinary link: both screens and the database end the same", async ({ browser }) => {
  await session(browser, "ordinary", 0);
});

test("two people for three minutes over a slow link: both screens and the database end the same", async ({ browser }) => {
  await session(browser, "slow", SLOW_MS);
});
