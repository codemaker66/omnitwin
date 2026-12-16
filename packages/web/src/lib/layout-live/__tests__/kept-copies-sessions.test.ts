import { appendFileSync, mkdirSync } from "node:fs";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { EditorObject } from "../../../stores/editor-store.js";
import { signedInPlannerDraftKey } from "../../anonymous-planner-draft.js";
import { sameSavedPiece } from "../../saved-layout-content.js";
import {
  CONFIG, FIRST, ROUND_TABLE, SECOND, StandInServer, THIRD, loadPlannerPage, oneSpotTwice, until, type PlannerModules, type SaveFate,
} from "./stand-in-layout.js";

// ---------------------------------------------------------------------------
// Generated sessions of one person with two or three tabs of one layout open,
// while saves fail and come back. The tabs place, move and take away tables,
// and move the layout's own tables along the room; they are closed (the page
// hides, keeps its work on this device and sends it once more) or killed
// without a word, and open again, in any order. At the end every tab has gone,
// and one more opens the layout and saves what it can.
//
// The rule, for every session: whatever the person left on any tab's screen
// comes back on that last tab's screen, and is stored once nothing waits
// there; or, with a question standing there, it is on one of the two versions
// the question offers. Nobody pressed a discard. Each tab, each time it opens,
// works on ground of its own, so what it left there is read from its own
// screen as it went. A table of the layout that
// several tabs moved may end as any of them left it (the later copy stands);
// one that only one tab moved ends as that tab left it. No table stands twice.
// Now and then a tab dresses a table another tab placed (on dice of their own,
// so each session's own stay as they were). Where that dressing came after the
// tab that placed the table had taken it away, the dressed table may stand as
// the other tab left it. Where it came before, the taking away stands, or the
// last tab is asked, naming the dressing; never the dressed table with nothing
// said. A share of the moves go as a drag on the page goes: every piece
// rebuilt through the scene bridge and handed to the store whole, on dice of
// their own; at least one session in five makes one. Told beside the verdict,
// not failed: the sessions ending on
// a question where neither answer keeps everything every tab left, the copies
// from more than one version brought back together, and the rows a tab took
// away that the server holds as someone changed them since.
//
// Not here: other people (piece-identity-sessions.test.ts), the live room, and
// a question answered: a tab whose save met a newer version keeps its work on
// this device, and the last tab brings it back as the same question.
// ---------------------------------------------------------------------------

const SESSIONS = Number(process.env["LAB_SESSIONS"] ?? "30");
/**
 * Sessions that once ended wrong, run whatever the length. A table one tab's
 * save took away (1224, 2069) or moved (244, 1809) went back as it had been,
 * beside another table on that spot, when copies of tabs on two versions were
 * put together on the older (fixed: put together on the newer);
 * a table a tab took away after its save was stored unheard came back once
 * that tab had gone (2510); and a table another tab still had, because it read
 * the layout before the removal was stored, stood on the question's own side
 * (14, which the judge holds as the question offers it).
 */
const ONCE_WRONG: readonly { readonly seed: number; readonly tabs: number }[] = [
  { seed: 14, tabs: 3 }, { seed: 244, tabs: 3 }, { seed: 1224, tabs: 2 }, { seed: 1809, tabs: 3 }, { seed: 2069, tabs: 2 }, { seed: 2510, tabs: 3 },
];
const VARIANT = process.env["LAB_VARIANT"] ?? "unnamed";
const ACTIVE_MS = 40_000;
const PERSON = { userId: "planner-a", name: "A" };
const SHARED = [FIRST, SECOND, THIRD];
const LOCK_PREFIX = "venviewer:planner-page:";
/** The Web Locks of the planner pages that are open now. */
const heldLocks = new Set<string>();
let pages: { readonly modules: PlannerModules; readonly lock: string }[] = [];

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

interface Spot {
  readonly x: number;
  readonly z: number;
}

/** One time a tab was open: the ground it worked on, and what it left. */
interface Life {
  readonly index: number;
  readonly ground: readonly Spot[];
  /** Whether each spot of its ground held a table on its screen as it went; null while it is open. */
  left: ReadonlyMap<string, boolean> | null;
  /** Where along the room it left each of the layout's own tables it moved. */
  readonly moved: Map<string, number>;
}

function spotKey(spot: Spot): string {
  return `${String(spot.x)},${String(spot.z)}`;
}

function tableAt(objects: readonly EditorObject[], spot: Spot): boolean {
  return objects.some((object) => object.assetDefinitionId === ROUND_TABLE
    && Math.abs(object.positionX - spot.x) < 0.001 && Math.abs(object.positionZ - spot.z) < 0.001);
}

class Tab {
  life: Life | null = null;
  opening: Promise<void> | null = null;

  constructor(readonly modules: PlannerModules, readonly lock: string) {}

  get state(): ReturnType<PlannerModules["store"]["useEditorStore"]["getState"]> {
    return this.modules.store.useEditorStore.getState();
  }

  /** Whether the tab shows the layout and can be worked in. */
  get working(): boolean {
    return this.life !== null && this.opening === null && this.state.configId === CONFIG;
  }

  /** The tab opens the layout, as a page opening its address does: what this device kept comes back. */
  open(life: Life): void {
    const { store, bridge, authBridge, auth, actionLog, selection } = this.modules;
    authBridge.setTokenGetter(() => Promise.resolve(PERSON.userId));
    auth.useAuthStore.setState({
      user: { id: PERSON.userId, email: "", role: "planner", platformRole: "none", venueId: null, name: PERSON.name },
      isAuthenticated: true,
    });
    store.useEditorStore.getState().reset();
    actionLog.useActionLogStore.getState().reset();
    selection.useSelectionStore.getState().clearSelection();
    store.setEditorAutosaveRequester(() => { bridge.scheduleAutoSave(true); });
    bridge.setAutoSaveDelayOverride(null);
    heldLocks.add(this.lock);
    this.life = life;
    this.opening = store.useEditorStore.getState().loadConfiguration(CONFIG, true).finally(() => { this.opening = null; });
  }

  /** The tab goes: closed (the page hides first, keeps its work here and sends it), or killed without a word. */
  async gone(closed: boolean): Promise<void> {
    const life = this.life;
    if (life === null) return;
    const { store, bridge } = this.modules;
    if (closed) {
      store.keepUnsavedWorkOnDevice();
      if (this.state.isDirty && this.state.isOnline) void bridge.flushAutoSave({ keepalive: true });
    }
    const objects = this.state.objects;
    life.left = new Map(life.ground.map((spot) => [spotKey(spot), tableAt(objects, spot)]));
    heldLocks.delete(this.lock);
    store.setEditorAutosaveRequester(null);
    this.life = null;
    // A request the page sent as it went is on its way; the page itself is no more, and hears nothing.
    if (closed) await vi.advanceTimersByTimeAsync(5);
    store.useEditorStore.getState().reset();
  }
}

interface Outcome {
  readonly seed: number;
  readonly tabs: number;
  readonly lives: number;
  /** The last tab opened on a question between two versions. */
  readonly asked: boolean;
  /** With a question standing, neither of its answers keeps everything every tab left. */
  readonly split: boolean;
  /** The versions the copies brought back by the last tab were made on. */
  readonly versions: number;
  /** Rows a tab sent, then took away, that the server holds otherwise than they were sent, as the last tab opens. */
  readonly rowsChangedSince: number;
  /** Moves made as a drag on the page makes them: every piece rebuilt through the scene bridge. */
  readonly sceneMoves: number;
  readonly failures: readonly string[];
}

async function session(seed: number, tabs: number): Promise<{ readonly outcome: Outcome; readonly story: readonly string[] }> {
  const random = seeded(seed * 13 + tabs);
  const between = (low: number, high: number): number => Math.round(low + random() * (high - low));
  const server = new StandInServer({ timing: { commitMs: between(20, 120), answerMs: between(1, 60), announceMs: 0, readMs: between(40, 250) } });
  let down = false;
  let settling = false;
  let startMs = Date.now();
  const story: string[] = [];
  const say = (line: string): void => { story.push(`${((Date.now() - startMs) / 1000).toFixed(2)} s ${line}`); };
  server.fate = (): SaveFate => {
    const roll = random();
    const how: SaveFate = settling ? "answered"
      : down ? (roll < 0.5 ? "dropped-before-commit" : "unavailable")
        : roll < 0.75 ? "answered" : roll < 0.87 ? "dropped-after-commit" : "unavailable";
    say(`a save on ${String(server.revision)}: ${how}`);
    return how;
  };
  server.readFails = () => down && !settling;
  vi.stubGlobal("fetch", server.fetch);
  const desks = pages.slice(0, tabs).map((page) => new Tab(page.modules, page.lock));
  const lives: Life[] = [];
  // A tab dressing a table another tab placed: its own dice, the session's stay as they were.
  const otherDice = seeded(seed * 17 + tabs + 3);
  /** By spot: the tab that dressed the table there last, the centrepiece it left, and when. */
  const dressed = new Map<string, { readonly life: number; readonly centerpiece: string | null; readonly atMs: number }>();
  /** By spot: when its tab last took its table away. */
  const takenAwayAt = new Map<string, number>();
  // Whether a move goes as the page's drags go, through the scene: dice of its own, the session's stay as they were.
  const sceneDice = seeded(seed * 19 + tabs + 7);
  let sceneMoves = 0;
  /** A move as a drag on the page makes it: every piece rebuilt through the bridge's conversions, one of them moved. */
  const moveThroughScene = (desk: Tab, id: string, to: { readonly positionX?: number; readonly positionZ?: number }): void => {
    const { bridge } = desk.modules;
    const objects = desk.state.objects;
    const existing = new Map(objects.map((object) => [object.id, object]));
    const rebuilt = objects.map((object) => bridge.editorToPlacedItem(object))
      .map((item) => (item.id === id ? { ...item, x: to.positionX ?? item.x, z: to.positionZ ?? item.z } : item))
      .map((item) => bridge.placedItemToEditor(item, existing.get(item.id)));
    sceneMoves += 1;
    desk.state.replaceObjectsFromScene(rebuilt);
  };
  const newLife = (): Life => {
    const index = lives.length;
    const ground = [20 + index * 4, 22 + index * 4].flatMap((x) => [10, 12].map((z) => ({ x, z })));
    const life: Life = { index, ground, left: null, moved: new Map() };
    lives.push(life);
    return life;
  };
  const openTab = (desk: Tab, number: number): void => {
    const life = newLife();
    say(`tab ${String(number)} opens (life ${String(life.index)})`);
    desk.open(life);
  };

  for (const [number, desk] of desks.entries()) if (number < 2) openTab(desk, number);
  await vi.advanceTimersByTimeAsync(2_000);
  startMs = Date.now();

  const act = (desk: Tab, number: number): void => {
    const life = desk.life;
    if (life === null || !desk.working) return;
    const { bridge } = desk.modules;
    const objects = desk.state.objects;
    const free = life.ground.filter((spot) => !tableAt(objects, spot));
    const mine = life.ground.filter((spot) => tableAt(objects, spot));
    const roll = random();
    const pick = <T>(list: readonly T[]): T | undefined => list[Math.floor(random() * list.length)];
    const editor = desk.state;
    if (roll < 0.4) {
      const spot = pick(free);
      if (spot === undefined) return;
      say(`tab ${String(number)} places a table at ${spotKey(spot)}`);
      editor.bumpHistoryEpoch();
      editor.addObject(ROUND_TABLE, spot.x, 0, spot.z);
    } else if (roll < 0.6) {
      const from = pick(mine);
      const to = pick(free);
      const table = from === undefined ? undefined : objects.find((object) => object.assetDefinitionId === ROUND_TABLE
        && Math.abs(object.positionX - from.x) < 0.001 && Math.abs(object.positionZ - from.z) < 0.001);
      if (from === undefined || to === undefined || table === undefined) return;
      say(`tab ${String(number)} moves its table from ${spotKey(from)} to ${spotKey(to)}`);
      editor.bumpHistoryEpoch();
      if (sceneDice() < 0.4) moveThroughScene(desk, table.id, { positionX: to.x, positionZ: to.z });
      else editor.updateObject(table.id, { positionX: to.x, positionZ: to.z });
    } else if (roll < 0.75) {
      const from = pick(mine);
      const table = from === undefined ? undefined : objects.find((object) => object.assetDefinitionId === ROUND_TABLE
        && Math.abs(object.positionX - from.x) < 0.001 && Math.abs(object.positionZ - from.z) < 0.001);
      if (from === undefined || table === undefined) return;
      takenAwayAt.set(spotKey(from), Date.now());
      say(`tab ${String(number)} takes its table at ${spotKey(from)} away`);
      editor.bumpHistoryEpoch();
      editor.removeObject(table.id);
    } else {
      const row = pick(SHARED);
      if (row === undefined || !objects.some((object) => object.id === row)) return;
      const z = between(2, 6);
      say(`tab ${String(number)} moves ${row} to ${String(z)} along the room`);
      editor.bumpHistoryEpoch();
      if (sceneDice() < 0.4) moveThroughScene(desk, row, { positionZ: z });
      else editor.updateObject(row, { positionZ: z });
      life.moved.set(row, z);
    }
    bridge.scheduleAutoSave(true);
    if (otherDice() >= 0.15) return;
    const theirs = desk.state.objects.filter((object) => object.assetDefinitionId === ROUND_TABLE && lives.some((other) => other !== life
      && other.ground.some((spot) => Math.abs(object.positionX - spot.x) < 0.001 && Math.abs(object.positionZ - spot.z) < 0.001)));
    const dressing = theirs[Math.floor(otherDice() * theirs.length)];
    if (dressing === undefined) return;
    const centerpiece = dressing.centerpiece === null ? "Candles" : null;
    say(`tab ${String(number)} dresses the table another tab placed at ${String(dressing.positionX)},${String(dressing.positionZ)}`);
    editor.bumpHistoryEpoch();
    editor.setObjectDressing(dressing.id, { centerpiece });
    dressed.set(`${String(dressing.positionX)},${String(dressing.positionZ)}`, { life: life.index, centerpiece, atMs: Date.now() });
  };

  const steps: { readonly at: number; readonly order: number; readonly run: () => Promise<void> }[] = [];
  const schedule = (at: number, run: () => Promise<void> | void): void => {
    steps.push({ at, order: steps.length, run: async () => { await run(); } });
  };
  for (let at = between(0, 800); at < ACTIVE_MS; at += between(400, 1_600)) {
    schedule(at, async () => {
      const number = Math.floor(random() * desks.length);
      const desk = desks[number];
      if (desk === undefined) return;
      if (desk.life === null) {
        // A closed tab opens again, when the layout can be read.
        if (!down && random() < 0.5) openTab(desk, number);
        return;
      }
      if (desk.opening !== null) return;
      if (!desk.working) {
        say(`tab ${String(number)} could not open the layout, and is closed`);
        await desk.gone(true);
        return;
      }
      const roll = random();
      if (roll < 0.08) {
        say(`tab ${String(number)} is closed`);
        await desk.gone(true);
      } else if (roll < 0.13) {
        say(`tab ${String(number)} is killed`);
        await desk.gone(false);
      } else {
        act(desk, number);
      }
    });
  }
  for (let downAt = between(500, 4_000); downAt < ACTIVE_MS; ) {
    const upAt = downAt + between(3_000, 12_000);
    schedule(downAt, () => { say("the link goes down"); down = true; });
    schedule(upAt, () => { say("the link is back"); down = false; });
    downAt = upAt + between(2_000, 8_000);
  }
  for (const step of [...steps].sort((a, b) => a.at - b.at || a.order - b.order)) {
    await until(startMs, step.at);
    await step.run();
  }

  // The link is back for good. Each open tab sends what it can, then goes.
  settling = true;
  down = false;
  const from = Math.max(ACTIVE_MS, Date.now() - startMs);
  await until(startMs, from + 3_000);
  for (const desk of desks) if (desk.working) void desk.modules.bridge.flushAutoSave();
  await until(startMs, from + 6_000);
  for (const [number, desk] of desks.entries()) {
    if (desk.life === null) continue;
    say(`tab ${String(number)} is closed`);
    await desk.gone(true);
  }
  await until(startMs, from + 8_000);

  // What the copies on this device hold as the last tab opens: told, not judged.
  const draftKey = signedInPlannerDraftKey(PERSON.userId, CONFIG);
  const copiesHere = Object.keys(localStorage).filter((key) => key === draftKey || key.startsWith(`${draftKey}:`)).map((key) => {
    const kept: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    return (typeof kept === "object" && kept !== null ? kept : {}) as { baseRevision?: number; sentAway?: string[]; sentAs?: EditorObject[] };
  });
  const versions = new Set(copiesHere.map((copy) => copy.baseRevision)).size;
  const rowsChangedSince = copiesHere.flatMap((copy) => (copy.sentAway ?? []).filter((identity) => {
    const row = server.rows.find((stored) => stored.id === identity);
    if (row === undefined) return false;
    const now = desks[0]?.modules.store.placedObjectToEditor(row);
    return now !== undefined && !(copy.sentAs ?? []).some((sent) => sent.id === identity && sameSavedPiece(sent, now));
  })).length;

  // One more tab opens the layout, and saves what it can.
  const last = desks[0];
  if (last === undefined) throw new Error("no tab");
  const lastLife = newLife();
  say("the last tab opens");
  last.open(lastLife);
  await until(startMs, from + 12_000);
  if (last.working) void last.modules.bridge.flushAutoSave();
  await until(startMs, from + 20_000);

  /** The table at a spot of this life's ground as another tab dressed it after this tab took it away. */
  const asDressed = (objects: readonly EditorObject[], spot: Spot, life: Life): boolean => {
    const dressing = dressed.get(spotKey(spot));
    const takenAway = takenAwayAt.get(spotKey(spot));
    return dressing !== undefined && dressing.life !== life.index && takenAway !== undefined && dressing.atMs > takenAway
      && objects.some((object) => object.assetDefinitionId === ROUND_TABLE && (object.centerpiece ?? null) === dressing.centerpiece
        && Math.abs(object.positionX - spot.x) < 0.001 && Math.abs(object.positionZ - spot.z) < 0.001);
  };
  /** Whether one side of the question keeps everything every tab left. */
  const keepsAll = (objects: readonly EditorObject[]): boolean => lives.every((life) => life === lastLife || life.left === null
    || life.ground.every((spot) => tableAt(objects, spot) === (life.left?.get(spotKey(spot)) ?? false) || asDressed(objects, spot, life)))
    && SHARED.every((row) => {
      const leftAt = lives.flatMap((life) => {
        const z = life.left === null ? undefined : life.moved.get(row);
        return z === undefined ? [] : [z];
      });
      const z = objects.find((object) => object.id === row)?.positionZ;
      return leftAt.length === 0 || (z !== undefined && leftAt.some((one) => Math.abs(one - z) < 0.001));
    });
  const failures: string[] = [];
  if (!last.working) failures.push(`the last tab could not open the layout: ${last.state.error ?? "no error said"}`);
  const shown = last.state.objects;
  const stored = server.rows.map((row) => last.modules.store.placedObjectToEditor(row));
  // A question standing on the last tab offers two versions: the one on its
  // screen, the work brought back, and the newer one the server holds.
  const asked = last.state.saveConflict !== null;
  for (const life of lives) {
    if (life === lastLife || life.left === null) continue;
    for (const spot of life.ground) {
      const left = life.left.get(spotKey(spot)) ?? false;
      // What a tab left at a spot of its own ground (a table, or none: taken
      // away, or never placed) stands there as it left it. With no question,
      // on the last tab's screen, where the person picks up, and on the server
      // too once nothing waits there to be saved. With a question standing, on
      // either version it offers: the person chooses, and the other stays in
      // History. (A tab that read the layout before another tab's removal of a
      // table reached the server, and whose own save then met the newer
      // version, made its work on a version that still had that table: brought
      // back, the question's side of that work shows it, and the newer version
      // offered beside it does not.)
      const asLeft = (objects: readonly EditorObject[]): boolean => tableAt(objects, spot) === left || asDressed(objects, spot, life);
      const kept = asked ? asLeft(shown) || asLeft(stored) : asLeft(shown) && (last.state.isDirty || asLeft(stored));
      if (!kept) failures.push(`${left ? "gone" : "back"} ${spotKey(spot)} (life ${String(life.index)})`);
    }
  }
  for (const row of SHARED) {
    const leftAt = lives.flatMap((life) => {
      const z = life.left === null ? undefined : life.moved.get(row);
      return z === undefined ? [] : [z];
    });
    if (leftAt.length === 0) continue;
    const along = [shown, stored].map((objects) => objects.find((object) => object.id === row)?.positionZ);
    if (!along.some((z) => z !== undefined && leftAt.some((left) => Math.abs(left - z) < 0.001))) failures.push(`elsewhere ${row}`);
  }
  for (const spot of oneSpotTwice(shown)) failures.push(`twice on screen ${spot.join(" ")}`);
  for (const spot of oneSpotTwice(stored)) failures.push(`twice stored ${spot.join(" ")}`);

  say(`verdict ${JSON.stringify(failures)}${asked ? ", with a question standing" : ""}`);
  await last.gone(false);
  await vi.advanceTimersByTimeAsync(1_000);
  vi.clearAllTimers();
  const split = asked && !keepsAll(shown) && !keepsAll(stored);
  return { outcome: { seed, tabs, lives: lives.length, asked, split, versions, rowsChangedSince, sceneMoves, failures }, story };
}

beforeAll(async () => {
  Object.defineProperty(window.navigator, "locks", {
    configurable: true,
    value: {
      query: () => Promise.resolve({ held: [...heldLocks].map((name) => ({ name, mode: "exclusive" })), pending: [] }),
      request: () => new Promise<never>(() => undefined),
    },
  });
  const loaded: { readonly modules: PlannerModules; readonly lock: string }[] = [];
  for (let page = 0; page < 3; page += 1) {
    const modules = await loadPlannerPage();
    // The page's own id, from the very module its store loaded.
    const { plannerPageId } = await import("../../planner-page-lock.js");
    loaded.push({ modules, lock: `${LOCK_PREFIX}${plannerPageId()}` });
  }
  pages = loaded;
}, 270_000);

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe(`one person's tabs of one layout while saves fail and come back, on ${VARIANT}`, () => {
  it("stores or brings back whatever the person left on any tab's screen, and never stands a table twice", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const outcomes: Outcome[] = [];
    const stories: string[] = [];
    const runs = [
      ...Array.from({ length: SESSIONS }, (_, index) => index + 1).flatMap((seed) => [2, 3].map((tabs) => ({ seed, tabs }))),
      ...ONCE_WRONG.filter(({ seed }) => seed > SESSIONS),
    ];
    for (const { seed, tabs } of runs) {
      localStorage.clear();
      heldLocks.clear();
      const { outcome, story } = await session(seed, tabs);
      outcomes.push(outcome);
      if (outcome.failures.length > 0 && stories.length < 30) stories.push(`${JSON.stringify(outcome)}\n${story.join("\n")}`);
    }
    const failing = outcomes.filter((outcome) => outcome.failures.length > 0);
    const kinds: Record<string, number> = {};
    for (const outcome of failing) for (const line of outcome.failures) {
      const kind = line.split(" ")[0] ?? "";
      kinds[kind] = (kinds[kind] ?? 0) + 1;
    }
    const summary = {
      variant: VARIANT, sessions: outcomes.length, failing: failing.length,
      endingOnAQuestion: outcomes.filter((outcome) => outcome.asked).length,
      // Told, not failed: how often neither answer keeps everything every tab left.
      endingSplitByTheQuestion: outcomes.filter((outcome) => outcome.split).length,
      firstSplit: outcomes.filter((outcome) => outcome.split).slice(0, 10).map((outcome) => `${String(outcome.seed)} with ${String(outcome.tabs)} tabs`),
      bringingBackTwoVersions: outcomes.filter((outcome) => outcome.versions > 1).length,
      firstTwoVersions: outcomes.filter((outcome) => outcome.versions > 1).slice(0, 10).map((outcome) => `${String(outcome.seed)} with ${String(outcome.tabs)} tabs`),
      leavingARowChangedSince: outcomes.filter((outcome) => outcome.rowsChangedSince > 0).length,
      sessionsWithASceneMove: outcomes.filter((outcome) => outcome.sceneMoves > 0).length,
      firstRowChangedSince: outcomes.filter((outcome) => outcome.rowsChangedSince > 0).slice(0, 10).map((outcome) => `${String(outcome.seed)} with ${String(outcome.tabs)} tabs`),
      firstFailing: failing.slice(0, 10).map((outcome) => `${String(outcome.seed)} with ${String(outcome.tabs)} tabs`), kinds,
    };
    process.stdout.write(`${JSON.stringify(summary)}\n`);
    const out = process.env["LAB_OUT"];
    if (out !== undefined) {
      mkdirSync(`${out}/notes`, { recursive: true });
      appendFileSync(`${out}/notes/kept-copies-sessions-${VARIANT}.jsonl`, outcomes.map((outcome) => `${JSON.stringify(outcome)}\n`).join(""));
      appendFileSync(`${out}/notes/kept-copies-stories-${VARIANT}.txt`, `${stories.join("\n\n")}\n`);
    }
    // At least one session in five moves a table through the scene.
    expect({ failing: summary.failing, sceneMovesEnough: summary.sessionsWithASceneMove >= Math.floor(outcomes.length / 5) })
      .toEqual({ failing: 0, sceneMovesEnough: true });
  }, 2_400_000);
});
