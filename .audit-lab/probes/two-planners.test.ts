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
//
// A save refused twice in a row asks the person which version to keep, and
// until they answer their planner neither saves nor takes anything in. So a
// session is counted with its questions, and a second set of sessions has
// people who answer them.
// ---------------------------------------------------------------------------

vi.mock("../../../api/spaces.js", () => ({ getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))) }));
vi.mock("../../../api/action-log.js", () => ({
  postActionBatch: vi.fn((_layout: string, batch: { readonly actions: readonly unknown[] }) => Promise.resolve({ accepted: batch.actions.length, duplicates: 0 })),
}));

const LAYOUT = "00000000-0000-4000-8000-0000000000e0";
const VENUE = "00000000-0000-4000-8000-0000000000a1";
const PIECES = ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002", "00000000-0000-4000-8000-000000000003"];
const [TABLE = "", OTHER = "", THIRD = ""] = PIECES;
const PLACES = ["the first table", "the second table", "the third table"];
type Name = "ana" | "bo";
const NAMES: readonly Name[] = ["ana", "bo"];
const CALLED: Readonly<Record<Name, string>> = { ana: "Ana", bo: "Bo" };
/** A piece in plain words: one of the three the layout opened with, or one an undo put back as a new row. */
const called = (id: string): string => PLACES[PIECES.indexOf(id)] ?? "a table put back";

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
  /** How often each planner was asked to keep their version or take the other's. */
  readonly asked: Record<Name, number> = { ana: 0, bo: 0 };
  /** What happened, in plain words, from the first change on. */
  readonly story: string[] = [];
  began = Date.now();
  constructor(readonly next: () => number, readonly slowShare = 0) {}
  say(text: string): void { this.story.push(`${String(Date.now() - this.began).padStart(7)} ms  ${text}`); }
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
    this.say(`${CALLED[name]}'s planner saves, on top of revision ${String(expected)}`);
    return new Promise((resolve, reject) => {
      setTimeout(() => {
        if (expected !== this.revision) {
          this.conflicts += 1;
          this.say(`that save of ${CALLED[name]}'s is refused: the layout is at revision ${String(this.revision)} by now`);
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
        this.say(`that save of ${CALLED[name]}'s is kept, as revision ${String(revision)}`);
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
    auth.useAuthStore.getState().setUser({ id: `user-${name}`, email: "", role: "staff", platformRole: "none", venueId: VENUE, name });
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

/** A view in plain words. */
function inWords(view: Readonly<Record<string, number>>): string {
  const opened = PIECES.map((id) => `${called(id)} ${id in view ? `at ${String(view[id])}` : "gone"}`);
  return [...opened, ...Object.entries(view).filter(([id]) => !PIECES.includes(id)).map(([, x]) => `a table put back at ${String(x)}`)].join(", ");
}

interface Answer { readonly keeps: boolean; readonly afterMs: number }
/**
 * Counts each time a planner asks its person which version to keep. With
 * someone to answer, they read it for some seconds and press one of its two
 * buttons, again if the answer meets yet another save.
 */
function atTheQuestion(answer: (() => Answer) | null): () => void {
  const here = world;
  const stops = NAMES.map((name) => {
    let reading = false;
    const read = (): void => {
      if (answer === null || reading) return;
      reading = true;
      const { keeps, afterMs } = answer();
      setTimeout(() => {
        reading = false;
        const state = editor(name);
        if (here !== world || state.saveConflict === null) return;
        here.say(`${CALLED[name]} answers: ${keeps ? "keep mine" : "show the other version"}`);
        const done: Promise<unknown> = keeps ? state.keepMine(true) : state.showTheirVersion(true);
        void done.catch(() => undefined).then(() => { if (here === world && editor(name).saveConflict !== null) read(); });
      }, afterMs);
    };
    return of(name).at.store.useEditorStore.subscribe((state, previous) => {
      if (state.saveConflict === null || previous.saveConflict !== null) return;
      here.asked[name] += 1;
      here.say(`${CALLED[name]}'s planner stops and asks: keep yours, or show the other version?`);
      read();
    });
  });
  return () => { for (const stop of stops) stop(); };
}

/** Once both have stopped for a while: the two screens and the saved layout. */
async function settled(waitMs = 25_000): Promise<{ readonly ana: Readonly<Record<string, number>>; readonly bo: Readonly<Record<string, number>>; readonly saved: Readonly<Record<string, number>> }> {
  await tick(waitMs);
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

describe("a save refused twice in a row", () => {
  it.each([
    { label: "keeps her version", keeps: true, end: { [TABLE]: 2, [THIRD]: 2 } },
    { label: "takes the other's", keeps: false, end: { [TABLE]: -2, [OTHER]: 6, [THIRD]: 5 } },
  ])("asks her, saves nothing of hers and takes nothing in until she answers, and then both agree when she $label", async ({ keeps, end }) => {
    await openTogether(steady);
    const stop = atTheQuestion(null);
    // Both move a table at once. Bo's save lands first; hers is refused, laid over his version and sent again, slowly.
    world.slow.ana.push(200, 900);
    world.slow.bo.push(40, 40);
    move("ana", TABLE, 2);
    await tick(10);
    move("bo", OTHER, 6);
    await tick(890);
    // Bo's next save lands before that second one does, so it is refused too.
    move("bo", THIRD, 5);
    await tick(1_500);
    expect(world.conflicts).toBe(2);
    expect(world.asked).toEqual({ ana: 1, bo: 0 });
    // She goes on: Bo sees the second table go, live.
    takeAway("ana", OTHER);
    await tick(2_000);
    expect(Object.keys(screen("bo"))).not.toContain(OTHER);
    // Unanswered, none of it is saved, and it is gone from Bo's screen some seconds later. Nothing of his reaches hers.
    const waiting = await settled();
    expect(waiting.saved).toEqual({ [TABLE]: -2, [OTHER]: 6, [THIRD]: 5 });
    expect(waiting.bo).toEqual(waiting.saved);
    expect(waiting.ana).toEqual({ [TABLE]: 2, [THIRD]: 2 });
    const answered: Promise<unknown> = keeps ? editor("ana").keepMine(true) : editor("ana").showTheirVersion(true);
    await tick(2_000);
    await answered;
    const after = await settled();
    stop();
    expect(after.saved).toEqual(end);
    expect(after.ana).toEqual(end);
    expect(after.bo).toEqual(end);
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

  interface Ending {
    /** A screen differs from the saved layout. */
    readonly apart: boolean;
    /** Planners still waiting for an answer at the end, and the questions put in all. */
    readonly open: number;
    readonly asked: number;
    /** The three tables against the last live change to each: taken away and back, moved and gone, or standing elsewhere. */
    readonly cameBack: number;
    readonly vanished: number;
    readonly elsewhere: number;
    readonly conflicts: number;
    readonly removals: number;
    readonly story: readonly string[];
  }

  async function session(seed: number, slowShare: number, answered: boolean): Promise<Ending> {
    const next = seeded(seed), mind = seeded(seed + 2_000_003);
    await openTogether(seeded(seed + 1_000_003), slowShare);
    world.began = Date.now();
    const stop = atTheQuestion(answered ? () => ({ keeps: mind() < 0.6, afterMs: 1_500 + Math.floor(mind() * 5_000) }) : null);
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
      const who = CALLED[turn.name], { past, future } = editor(turn.name).history;
      if (roll < 0.5) { if (target !== undefined) { world.say(`${who} moves ${called(target.id)} to ${String(x)}`); move(turn.name, target.id, x); } }
      else if (roll < 0.72) { if (target !== undefined) { removals += 1; world.say(`${who} takes ${called(target.id)} away`); takeAway(turn.name, target.id); } }
      else if (roll < 0.88) { if (past.length > 0) world.say(`${who} undoes`); editor(turn.name).undo(); }
      else if (roll < 0.93) { if (future.length > 0) world.say(`${who} redoes`); editor(turn.name).redo(); }
    }
    world.say("both stop");
    const end = await settled(answered ? 60_000 : 25_000);
    stop();
    const apart = JSON.stringify(end.ana) !== JSON.stringify(end.saved) || JSON.stringify(end.bo) !== JSON.stringify(end.saved);
    let cameBack = 0, vanished = 0, elsewhere = 0;
    for (const id of PIECES) {
      const last = world.lastWord.get(id), at = end.saved[id];
      if (last === undefined) continue;
      if (last.kind === "remove" && at !== undefined) cameBack += 1;
      else if (last.kind === "put" && at === undefined) vanished += 1;
      else if (last.kind === "put" && at !== undefined && Math.abs(at - (last.x ?? 0)) > 0.001) elsewhere += 1;
    }
    const waiting = NAMES.filter((name) => editor(name).saveConflict !== null);
    const story = [...world.story,
      `   Ana's screen: ${inWords(end.ana)}`, `    Bo's screen: ${inWords(end.bo)}`, `   saved layout: ${inWords(end.saved)}`,
      `   still to answer: ${waiting.length === 0 ? "nobody" : waiting.map((name) => CALLED[name]).join(" and ")}`];
    const result = { apart, open: waiting.length, asked: world.asked.ana + world.asked.bo, cameBack, vanished, elsewhere, conflicts: world.conflicts, removals, story };
    await leave();
    return result;
  }

  it.each([
    { label: "quick saves, nobody answers", slowShare: 0, answered: false, sessions: 300 },
    { label: "a third of the saves slow, nobody answers", slowShare: 0.33, answered: false, sessions: 300 },
    { label: "quick saves, each question answered", slowShare: 0, answered: true, sessions: 1_500 },
    { label: "a third of the saves slow, each question answered", slowShare: 0.33, answered: true, sessions: 1_500 },
  ])("part only where a question waits, and bring no removed table back where none was put: $label", async ({ label, slowShare, answered, sessions }) => {
    const total = { sessions: 0, apart: 0, apartWithNoQuestionOpen: 0, sessionsAsked: 0, questions: 0, openAtTheEnd: 0, refusedSaves: 0, removals: 0 };
    /** Where no question was put: every session ran on saves and live changes alone. */
    const neverAsked = { sessions: 0, apart: 0, removedTablesBack: 0, movedTablesGone: 0, tablesElsewhere: 0 };
    const seeds: Record<"apart" | "apartWithNoQuestionOpen" | "removedTableBackThoughNobodyWasAsked" | "tableElsewhereThoughNobodyWasAsked", number[]> =
      { apart: [], apartWithNoQuestionOpen: [], removedTableBackThoughNobodyWasAsked: [], tableElsewhereThoughNobodyWasAsked: [] };
    const told: { readonly why: string; readonly seed: number; readonly story: readonly string[] }[] = [];
    const tell = (why: string, seed: number, story: readonly string[]): void => { if (told.filter((one) => one.why === why).length < 2) told.push({ why, seed, story }); };
    for (let seed = 1; seed <= sessions; seed += 1) {
      const run = await session(seed, slowShare, answered);
      total.sessions += 1; total.refusedSaves += run.conflicts; total.removals += run.removals; total.questions += run.asked;
      if (run.asked > 0) total.sessionsAsked += 1;
      if (run.open > 0) total.openAtTheEnd += 1;
      if (run.apart) { total.apart += 1; seeds.apart.push(seed); tell("the screens and the saved layout part", seed, run.story); }
      if (run.apart && run.open === 0) { total.apartWithNoQuestionOpen += 1; seeds.apartWithNoQuestionOpen.push(seed); tell("they part with no question open", seed, run.story); }
      if (run.asked > 0) continue;
      neverAsked.sessions += 1; neverAsked.removedTablesBack += run.cameBack; neverAsked.movedTablesGone += run.vanished; neverAsked.tablesElsewhere += run.elsewhere;
      if (run.apart) neverAsked.apart += 1;
      if (run.cameBack > 0) { seeds.removedTableBackThoughNobodyWasAsked.push(seed); tell("a removed table is back though nobody was asked", seed, run.story); }
      if (run.elsewhere > 0) { seeds.tableElsewhereThoughNobodyWasAsked.push(seed); tell("a table is not where it was last put though nobody was asked", seed, run.story); }
    }
    const first = Object.fromEntries(Object.entries(seeds).map(([kind, list]) => [kind, list.slice(0, 25)]));
    note({ what: "two planners", label, ...total, neverAsked, first });
    console.info([`two planners, ${label}: ${JSON.stringify(total)}`, `   where nobody was asked: ${JSON.stringify(neverAsked)}`, `   first sessions: ${JSON.stringify(first)}`,
      ...told.flatMap((one) => [`session ${String(one.seed)}, ${one.why}:`, ...one.story])].join("\n"));
    expect(total.removals).toBeGreaterThan(sessions);
    expect({ apartWithNoQuestionOpen: total.apartWithNoQuestionOpen, neverAskedApart: neverAsked.apart, removedTablesBack: neverAsked.removedTablesBack,
      tablesElsewhere: neverAsked.tablesElsewhere, openOnceAnswered: answered ? total.openAtTheEnd : 0, apartOnceAnswered: answered ? total.apart : 0 })
      .toEqual({ apartWithNoQuestionOpen: 0, neverAskedApart: 0, removedTablesBack: 0, tablesElsewhere: 0, openOnceAnswered: 0, apartOnceAnswered: 0 });
  }, 900_000);
});
