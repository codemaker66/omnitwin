import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { appendFileSync, mkdirSync } from "node:fs";
import type { LiveOp } from "@omnitwin/types";
import type { BatchObjectInput, Configuration, PlacedObject } from "../../../api/configurations.js";
import type { LayoutLiveClient, LiveSocket } from "../live-client.js";

// ---------------------------------------------------------------------------
// Two planners in one layout, each with the planner's own store, autosave and
// live client (two copies of the modules), and one stand-in for the server and
// its live room: a save made against an older revision is answered 409, a save
// replaces the whole layout and keeps only the ids still there, every live
// change is put in one order and sent to both. What is asked: once both stop,
// do the two screens and the saved layout agree, and does each piece end as
// the last change to it left it.
// ---------------------------------------------------------------------------

vi.mock("../../../api/spaces.js", () => ({ getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))) }));
vi.mock("../../../api/action-log.js", () => ({
  postActionBatch: vi.fn((_layout: string, batch: { readonly actions: readonly unknown[] }) => Promise.resolve({ accepted: batch.actions.length, duplicates: 0 })),
}));

const LAYOUT = "00000000-0000-4000-8000-0000000000e0";
const VENUE = "00000000-0000-4000-8000-0000000000a1";
const PIECES = ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002", "00000000-0000-4000-8000-000000000003"];
const [TABLE = "", OTHER = ""] = PIECES;
type Name = "ana" | "bo";
const NAMES: readonly Name[] = ["ana", "bo"];

function wire(id: string, positionX: number): PlacedObject {
  return { id, configurationId: LAYOUT, assetDefinitionId: "9a6c1f3e-0000-4000-8000-0000000000aa", positionX: String(positionX), positionY: "0",
    positionZ: "1", rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0, metadata: null };
}
function toPlaced(sent: BatchObjectInput, id: string): PlacedObject {
  return { id, configurationId: LAYOUT, assetDefinitionId: sent.assetDefinitionId, positionX: String(sent.positionX), positionY: String(sent.positionY),
    positionZ: String(sent.positionZ), rotationX: String(sent.rotationX), rotationY: String(sent.rotationY), rotationZ: String(sent.rotationZ),
    scale: String(sent.scale), sortOrder: sent.sortOrder, metadata: sent.metadata ?? null };
}

async function modules() {
  return {
    store: await import("../../../stores/editor-store.js"),
    bridge: await import("../../../components/editor/EditorBridge.js"),
    live: await import("../live-client.js"),
    room: await import("../../../stores/layout-live-store.js"),
    shown: await import("../live-document.js"),
    auth: await import("../../../stores/auth-store.js"),
    client: await import("../../../api/client.js"),
  };
}
interface Planner { readonly name: Name; readonly connectionId: string; readonly at: Awaited<ReturnType<typeof modules>>; link: LayoutLiveClient | null }
const planners = new Map<Name, Planner>();
let world: World;

interface LastWord { readonly kind: "put" | "remove"; readonly x: number | null }

class World {
  revision = 3;
  rows = new Map<string, PlacedObject>(PIECES.map((id, index) => [id, wire(id, index * 2 - 2)]));
  readonly sockets: RoomSocket[] = [];
  /** The last live change to each piece, in the room's one order. */
  readonly lastWord = new Map<string, LastWord>();
  /** How long the next saves of a planner take to reach the server; then the usual. */
  readonly slow: Record<Name, number[]> = { ana: [], bo: [] };
  #seq = 0;
  #made = 0;
  conflicts = 0;
  constructor(readonly next: () => number, readonly slowShare = 0) {}
  lag(low: number, high: number): number { return Math.round(low + this.next() * (high - low)); }

  receive(from: RoomSocket, frame: { readonly type: string; readonly ops?: readonly LiveOp[]; readonly revision?: number; readonly ids?: unknown }): void {
    const who = { connectionId: from.connectionId, userId: `user-${from.name}`, name: from.name };
    if (frame.type === "auth") {
      const participants = NAMES.map((name, index) => ({ connectionId: `connection-${name}`, userId: `user-${name}`, name, role: "staff", view: null, joinedAtMs: index + 1 }));
      from.deliver({ type: "live.hello", connectionId: from.connectionId, participants, seq: this.#seq });
    } else if (frame.type === "live.ops") {
      this.#seq += 1;
      for (const op of frame.ops ?? []) {
        if (op.kind === "put") this.lastWord.set(op.object.id, { kind: "put", x: op.object.positionX });
        else this.lastWord.set(op.id, { kind: "remove", x: null });
      }
      for (const socket of this.sockets) socket.deliver({ type: "live.ops", seq: this.#seq, ...who, ops: frame.ops });
    } else if (frame.type === "live.saved") {
      this.#seq += 1;
      for (const socket of this.sockets) socket.deliver({ type: "live.saved", seq: this.#seq, connectionId: from.connectionId, revision: frame.revision, ids: frame.ids });
    }
  }

  save(name: Name, batch: readonly BatchObjectInput[], expected: number): Promise<{ revision: number; objects: PlacedObject[] }> {
    const up = this.slow[name].shift() ?? (this.next() < this.slowShare ? this.lag(900, 4_000) : this.lag(20, 220));
    const down = this.lag(10, 120);
    return new Promise((resolve, reject) => {
      setTimeout(() => {
        if (expected !== this.revision) {
          this.conflicts += 1;
          const { ApiError } = planners.get(name)?.at.client ?? { ApiError: Error as never };
          const refusal = new ApiError(409, "Layout changed on the server.", "REVISION_CONFLICT", { expectedRevision: expected, currentRevision: this.revision, changedBy: null, changedAt: null });
          setTimeout(() => { reject(refusal); }, down);
          return;
        }
        const rows = batch.filter((sent) => sent.id === undefined || this.rows.has(sent.id))
          .map((sent) => toPlaced(sent, sent.id ?? `00000000-0000-4000-9000-${String(++this.#made).padStart(12, "0")}`));
        this.rows = new Map(rows.map((row) => [row.id, row]));
        this.revision += 1;
        const { revision } = this;
        for (const socket of this.sockets) socket.deliver({ type: "layout.changed", revision, actorUserId: `user-${name}` });
        setTimeout(() => { resolve({ revision, objects: rows.map((row) => ({ ...row })) }); }, down);
      }, up);
    });
  }

  read(): Promise<Configuration> {
    return new Promise((resolve) => {
      setTimeout(() => {
        const copy: Configuration = { id: LAYOUT, spaceId: "00000000-0000-4000-8000-000000000051", venueId: VENUE, userId: null, name: "Dinner",
          isPublicPreview: false, revision: this.revision, objects: [...this.rows.values()].map((row) => ({ ...row })) };
        setTimeout(() => { resolve(copy); }, this.lag(10, 120));
      }, this.lag(10, 120));
    });
  }
}

/** One planner's line to the room: frames arrive late, and in the order they were sent. */
class RoomSocket implements LiveSocket {
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readonly connectionId: string;
  #up = 0;
  #down = 0;
  constructor(readonly name: Name, readonly home: World) { this.connectionId = `connection-${name}`; }
  open(): void { this.readyState = 1; this.onopen?.(); }
  send(data: string): void {
    this.#up = Math.max(this.#up + 1, Date.now() + this.home.lag(5, 80));
    setTimeout(() => { this.home.receive(this, JSON.parse(data) as Parameters<World["receive"]>[1]); }, this.#up - Date.now());
  }
  deliver(frame: Record<string, unknown>): void {
    this.#down = Math.max(this.#down + 1, Date.now() + this.home.lag(5, 80));
    setTimeout(() => { if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify({ serverNowMs: Date.now(), ...frame }) }); }, this.#down - Date.now());
  }
  close(): void { if (this.readyState !== 3) { this.readyState = 3; this.onclose?.(); } }
}

const refuse = (): Promise<never> => Promise.reject(new Error("not in this test"));

/** A planner's own copy of every module, with the one server behind it. */
async function seat(name: Name): Promise<void> {
  vi.resetModules();
  vi.doMock("../../../api/configurations.js", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../../api/configurations.js")>(),
    authBatchSave: (_layout: string, batch: readonly BatchObjectInput[], expected: number) => world.save(name, batch, expected),
    getConfig: () => world.read(),
    getPublicConfig: refuse, createPublicConfig: refuse, publicBatchSave: refuse, updatePublicThumbnail: refuse, claimConfig: refuse,
    patchConfigMetadata: refuse, submitGuestEnquiry: refuse,
  }));
  planners.set(name, { name, connectionId: `connection-${name}`, at: await modules(), link: null });
}

function of(name: Name): Planner {
  const planner = planners.get(name);
  if (planner === undefined) throw new Error(`${name} has no seat`);
  return planner;
}
const editor = (name: Name) => of(name).at.store.useEditorStore.getState();
const tick = async (ms: number): Promise<void> => { await vi.advanceTimersByTimeAsync(ms); };

/** Both open the layout as last saved and join its room. */
async function openTogether(next: () => number, slowShare = 0): Promise<void> {
  world = new World(next, slowShare);
  for (const name of NAMES) {
    const { store, bridge, live, room, auth } = of(name).at;
    const objects = [...world.rows.values()].map((row) => store.placedObjectToEditor(row));
    store.useEditorStore.getState().reset();
    store.useEditorStore.setState({ configId: LAYOUT, configRevision: 3, isPublicPreview: false, objects, baseObjects: objects,
      history: { past: [], future: [] }, selectedObjectId: null, isDirty: false });
    store.beginActionLogForConfig(LAYOUT);
    auth.useAuthStore.getState().setUser({ id: `user-${name}`, email: `${name}@example.test`, role: "staff", platformRole: "none", venueId: VENUE, name });
    bridge.setAutoSaveDelayOverride(live.CO_EDITING_AUTOSAVE_MS);
    store.setEditorAutosaveRequester(() => { bridge.scheduleAutoSave(true); });
    room.useLayoutLiveStore.getState().resetLive();
    const home = world;
    const link = new live.LayoutLiveClient({ configId: LAYOUT, url: "ws://test/layout", getToken: () => Promise.resolve("token"), fetchConfig: () => home.read(),
      now: () => Date.now(),
      openSocket: () => { const socket = new RoomSocket(name, home); home.sockets.push(socket); setTimeout(() => { socket.open(); }, 1); return socket; } });
    planners.set(name, { ...of(name), link });
    link.start();
  }
  await tick(1_500);
  for (const name of NAMES) expect(of(name).at.room.useLayoutLiveStore.getState().status, name).toBe("live");
}

async function leave(): Promise<void> {
  for (const name of NAMES) { of(name).link?.stop(); editor(name).reset(); }
  await tick(6_000);
}

/** What a planner sees: their own layout with the other's live changes on top. */
function screen(name: Name): Readonly<Record<string, number>> {
  const { shown, room } = of(name).at;
  return Object.fromEntries(shown.composeWithOverlay(editor(name).objects, room.useLayoutLiveStore.getState().overlay)
    .map((object) => [object.id, Math.round(object.positionX * 1000) / 1000] as const).sort(([a], [b]) => a.localeCompare(b)));
}
function saved(): Readonly<Record<string, number>> {
  return Object.fromEntries([...world.rows.values()].map((row) => [row.id, Math.round(Number(row.positionX) * 1000) / 1000] as const).sort(([a], [b]) => a.localeCompare(b)));
}

/** One change by hand, a step of its own, with the autosave it asks for. */
function change(name: Name, act: (state: ReturnType<typeof editor>) => void): void {
  editor(name).bumpHistoryEpoch();
  act(editor(name));
  of(name).at.bridge.scheduleAutoSave(true);
}
const move = (name: Name, id: string, x: number): void => { change(name, (state) => { state.updateObject(id, { positionX: x }); }); };
const takeAway = (name: Name, id: string): void => { change(name, (state) => { state.removeObject(id); }); };

function note(line: Record<string, unknown>): void {
  const out = process.env["LAB_OUT"];
  if (out === undefined) return;
  mkdirSync(`${out}/notes`, { recursive: true });
  appendFileSync(`${out}/notes/two-planners.jsonl`, `${JSON.stringify({ step: process.env["LAB_STEP"] ?? null, ...line })}\n`);
}

/** Once both have stopped for a while: the two screens and the saved layout. */
async function settled(): Promise<{ readonly ana: Readonly<Record<string, number>>; readonly bo: Readonly<Record<string, number>>; readonly saved: Readonly<Record<string, number>> }> {
  await tick(25_000);
  return { ana: screen("ana"), bo: screen("bo"), saved: saved() };
}

beforeAll(async () => { for (const name of NAMES) await seat(name); }, 120_000);
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(async () => { await leave(); vi.restoreAllMocks(); vi.useRealTimers(); });

const steady = (): number => 0.3;
/** Whose save reaches the server first. */
const WHO_SAVES_FIRST = [{ first: "ana" as const, ana: [40], bo: [900] }, { first: "bo" as const, ana: [900], bo: [40] }];

describe("a table one planner takes away while the other works on it", () => {
  it.each(WHO_SAVES_FIRST)("stays away when it was taken away after the other's live move of it, $first saving first", async ({ ana, bo }) => {
    await openTogether(steady);
    world.slow.ana.push(...ana);
    world.slow.bo.push(...bo);
    move("ana", TABLE, 2);
    await tick(150);
    move("bo", TABLE, 8);
    await tick(150);
    takeAway("ana", TABLE);
    const end = await settled();
    for (const view of [end.ana, end.bo, end.saved]) expect(Object.keys(view)).not.toContain(TABLE);
  });

  it("stays away when it was taken away while a save that still holds it was on its way", async () => {
    await openTogether(steady);
    world.slow.ana.push(3_000);
    move("ana", TABLE, 2);
    await tick(150);
    move("bo", TABLE, 8);
    // Ana's save has gone, with the table in it; Bo's lands first, so hers is answered as out of date.
    await tick(1_000);
    takeAway("ana", TABLE);
    const end = await settled();
    expect(world.conflicts).toBeGreaterThan(0);
    for (const view of [end.ana, end.bo, end.saved]) expect(Object.keys(view)).not.toContain(TABLE);
  });

  it.each(WHO_SAVES_FIRST)("is gone for both when both take it away at once, $first saving first", async ({ ana, bo }) => {
    await openTogether(steady);
    world.slow.ana.push(...ana);
    world.slow.bo.push(...bo);
    move("ana", TABLE, 2);
    await tick(150);
    move("bo", TABLE, 8);
    await tick(150);
    takeAway("ana", TABLE);
    takeAway("bo", TABLE);
    const end = await settled();
    for (const view of [end.ana, end.bo, end.saved]) expect(Object.keys(view)).not.toContain(TABLE);
  });

  it.each(WHO_SAVES_FIRST)("comes back for both, in one place, when its removal is undone, $first saving first", async ({ ana, bo }) => {
    await openTogether(steady);
    world.slow.ana.push(...ana);
    world.slow.bo.push(...bo);
    move("ana", TABLE, 2);
    await tick(150);
    move("bo", TABLE, 8);
    await tick(150);
    takeAway("ana", TABLE);
    await tick(250);
    editor("ana").undo();
    const end = await settled();
    note({ what: "a removal undone", end });
    expect(Object.keys(end.saved)).toContain(TABLE);
    expect(end.ana).toEqual(end.saved);
    expect(end.bo).toEqual(end.saved);
  });

  it.each(WHO_SAVES_FIRST)("stands where the other put it when they moved it last, $first saving first", async ({ ana, bo }) => {
    await openTogether(steady);
    world.slow.ana.push(...ana);
    world.slow.bo.push(...bo);
    move("ana", TABLE, 2);
    await tick(150);
    move("bo", TABLE, 8);
    await tick(150);
    takeAway("ana", TABLE);
    // Bo still has it in hand: this move reaches the room after the removal, and before Bo hears of it.
    await tick(10);
    editor("bo").updateObject(TABLE, { positionX: 9 });
    of("bo").at.bridge.scheduleAutoSave(true);
    const end = await settled();
    expect(world.lastWord.get(TABLE)).toEqual({ kind: "put", x: 9 });
    expect(end.saved[TABLE]).toBe(9);
    expect(end.ana).toEqual(end.saved);
    expect(end.bo).toEqual(end.saved);
  });
});

describe("generated sessions of two planners on three tables", () => {
  function seeded(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let mixed = Math.imul(state ^ (state >>> 15), state | 1);
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
    };
  }
  const pick = <T,>(items: readonly T[], roll: number): T | undefined => items[Math.floor(roll * items.length)];

  /** How a session ended: in agreement or not, and each first table against the last change the room heard of it. */
  async function session(seed: number, slowShare: number): Promise<{ readonly apart: boolean; readonly cameBack: number; readonly vanished: number; readonly elsewhere: number; readonly conflicts: number; readonly removals: number }> {
    const next = seeded(seed);
    await openTogether(seeded(seed + 1_000_003), slowShare);
    let removals = 0;
    const turns = NAMES.flatMap((name) => { let at = 0; return Array.from({ length: 7 + Math.floor(next() * 6) }, () => { at += 80 + next() * 1_400; return { name, at }; }); })
      .sort((a, b) => a.at - b.at);
    let now = 0;
    for (const turn of turns) {
      await tick(Math.max(0, Math.round(turn.at - now)));
      now = turn.at;
      const inSight = Object.keys(screen(turn.name));
      const mine = editor(turn.name).objects.filter((object) => inSight.includes(object.id));
      const roll = next(), target = pick(mine, next()), x = Math.round(next() * 36 - 18) / 4;
      if (roll < 0.5) { if (target !== undefined) move(turn.name, target.id, x); }
      else if (roll < 0.72) { if (target !== undefined) { removals += 1; takeAway(turn.name, target.id); } }
      else if (roll < 0.88) editor(turn.name).undo();
      else if (roll < 0.93) editor(turn.name).redo();
    }
    const end = await settled();
    const apart = JSON.stringify(end.ana) !== JSON.stringify(end.saved) || JSON.stringify(end.bo) !== JSON.stringify(end.saved);
    let cameBack = 0, vanished = 0, elsewhere = 0;
    for (const id of PIECES) {
      const last = world.lastWord.get(id), at = end.saved[id];
      if (last === undefined) continue;
      if (last.kind === "remove" && at !== undefined) cameBack += 1;
      else if (last.kind === "put" && at === undefined) vanished += 1;
      else if (last.kind === "put" && at !== undefined && Math.abs(at - (last.x ?? 0)) > 0.001) elsewhere += 1;
    }
    const result = { apart, cameBack, vanished, elsewhere, conflicts: world.conflicts, removals };
    await leave();
    return result;
  }

  it.each([
    { label: "quick saves", slowShare: 0 },
    { label: "a third of the saves slow", slowShare: 0.33 },
  ])("ends with both screens and the saved layout in agreement, $label", async ({ label, slowShare }) => {
    const total = { sessions: 0, apart: 0, cameBack: 0, vanished: 0, elsewhere: 0, conflicts: 0, removals: 0 };
    const seeds: Record<"apart" | "cameBack" | "vanished" | "elsewhere", number[]> = { apart: [], cameBack: [], vanished: [], elsewhere: [] };
    for (let seed = 1; seed <= 300; seed += 1) {
      const run = await session(seed, slowShare);
      total.sessions += 1; total.conflicts += run.conflicts; total.removals += run.removals;
      total.cameBack += run.cameBack; total.vanished += run.vanished; total.elsewhere += run.elsewhere;
      if (run.apart) { total.apart += 1; seeds.apart.push(seed); }
      if (run.cameBack > 0) seeds.cameBack.push(seed);
      if (run.vanished > 0) seeds.vanished.push(seed);
      if (run.elsewhere > 0) seeds.elsewhere.push(seed);
    }
    const first = Object.fromEntries(Object.entries(seeds).map(([kind, list]) => [kind, list.slice(0, 12)]));
    note({ what: "two planners", label, ...total, first });
    console.info(`two planners, ${label}: ${JSON.stringify(total)} first seeds ${JSON.stringify(first)}`);
    expect(total.removals).toBeGreaterThan(300);
    expect(total.apart).toBe(0);
  }, 900_000);
});
