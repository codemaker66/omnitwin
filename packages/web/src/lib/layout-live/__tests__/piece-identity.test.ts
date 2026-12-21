import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as authBridge from "../../../api/auth-bridge.js";
import * as configurations from "../../../api/configurations.js";
import * as bridge from "../../../components/editor/EditorBridge.js";
import * as actionLog from "../../../stores/action-log-store.js";
import * as auth from "../../../stores/auth-store.js";
import * as store from "../../../stores/editor-store.js";
import * as liveStore from "../../../stores/layout-live-store.js";
import { usePlacementNoticeStore } from "../../../stores/placement-notice-store.js";
import * as selection from "../../../stores/selection-store.js";
import { nameBasedUuid } from "../../name-based-uuid.js";
import * as live from "../live-client.js";
import * as liveDocument from "../live-document.js";
import {
  BANQUET_CHAIR, CONFIG, FIRST, Planner, QUICK, ROUND_TABLE, SECOND, START_REVISION, StandInServer, THIRD, loadPlannerPage,
  storedTable, until, type PlannerModules, type SaveFate,
} from "./stand-in-layout.js";

// ---------------------------------------------------------------------------
// Each piece a planner has not had answered goes under an identity it made for
// it, the same every time, and is stored under it. So a save whose answer is
// lost (the connection blinking, a gateway giving up after the commit, the
// browser sending it twice, the phone put away, the page reloaded) places
// nothing twice, and nothing of anyone else's is ever taken for the person's:
// a piece is where the last person who touched it left it. Each case ends with
// nothing left to save, and the screen showing what is stored.
// ---------------------------------------------------------------------------

vi.mock("../../../api/spaces.js", () => ({
  getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))),
}));

const PAGE: PlannerModules = { store, bridge, live, liveDocument, liveStore, selection, actionLog, authBridge, auth, configurations };
const ME = { userId: "planner-here", name: "Planner Here" };
const COLLEAGUE = "planner-there";
const THEIRS = "00000000-0000-4000-8000-000000000777";

/**
 * The identity a piece takes in this layout when another layout has taken its own, as lib/unheard-save documents it:
 * the name-based UUID of the layout and the refused identity, in a namespace of its own.
 */
function replacementIdentity(refused: string, configId: string): string {
  return nameBasedUuid(nameBasedUuid("43033bd6-17fd-599e-b305-0bd60dec57f0", "piece-identity-replacement"), `${configId}:${refused}`);
}

/** The two replacements one save may come to: the refused identity's, then that one's. */
function replacementsOf(identity: string, configId: string): readonly string[] {
  const first = replacementIdentity(identity, configId);
  return [first, replacementIdentity(first, configId)];
}

let planner: Planner | null = null;
let startMs = 0;

/** Opens the layout (in the room, unless a guest's); each save ends as the next fate says, then as answered. */
async function open(server: StandInServer, fates: readonly SaveFate[] = []): Promise<Planner> {
  const queue = [...fates];
  server.fate = () => queue.shift() ?? "answered";
  vi.stubGlobal("fetch", server.fetch);
  planner = new Planner(PAGE, ME, server);
  planner.open();
  await vi.advanceTimersByTimeAsync(3_000);
  startMs = Date.now();
  return planner;
}

/** Nothing waits to be saved, nobody is asked, and the screen shows what is stored. */
function expectSettled(seen: Planner, server: StandInServer): void {
  expect(seen.differencesFromStored()).toEqual([]);
  expect(seen.state.configRevision).toBe(server.revision);
  expect({ dirty: seen.state.isDirty, saving: seen.state.isSaving, asked: seen.state.saveConflict !== null })
    .toEqual({ dirty: false, saving: false, asked: false });
}

/** The depths of the stored rows standing at this x, in order. */
function depthsAt(server: StandInServer, positionX: number): number[] {
  return server.storedAt(positionX).map((row) => Number(row.positionZ)).sort((a, b) => a - b);
}

/** The room drops just before the autosave of a change made at 0 s, and comes back at `backAtMs`. */
async function unheardThenBack(server: StandInServer, backAtMs: number, meanwhile?: () => void): Promise<void> {
  await until(startMs, 2_900);
  server.dropRoom(ME.userId);
  await until(startMs, 3_500);
  meanwhile?.();
  await until(startMs, backAtMs);
  server.restoreRoom(ME.userId);
  await until(startMs, backAtMs + 30_000);
}

function setVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
});

afterEach(async () => {
  planner?.close();
  planner = null;
  await vi.advanceTimersByTimeAsync(1_000);
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a save stored while its answer was lost", () => {
  it.each<SaveFate>(["dropped-after-commit", "gateway-after-commit", "cut-off-after-commit", "misshapen-after-commit"])(
    "keeps one table, stored under the identity it was sent with, when the answer is lost this way: %s",
    async (fate) => {
      const server = new StandInServer();
      const here = await open(server, [fate]);
      here.place(ROUND_TABLE, 6);
      await until(startMs, 20_000);
      expect(server.storedAt(6)).toHaveLength(1);
      expect(server.rows).toHaveLength(4);
      expectSettled(here, server);
    },
  );

  it("keeps one of each piece of a room filled in one go", async () => {
    const server = new StandInServer();
    const here = await open(server, ["gateway-after-commit"]);
    for (let table = 0; table < 4; table += 1) {
      here.place(ROUND_TABLE, 10 + table * 3, 5);
      for (let chair = 0; chair < 3; chair += 1) here.place(BANQUET_CHAIR, 10 + table * 3 + 0.5 * (chair + 1), 6);
    }
    await until(startMs, 20_000);
    expect(server.rows).toHaveLength(3 + 16);
    expectSettled(here, server);
  });

  it("keeps two identical tables placed on one spot as two: each has its own identity", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    here.place(ROUND_TABLE, 6);
    here.place(ROUND_TABLE, 6);
    await until(startMs, 20_000);
    expect(server.storedAt(6)).toHaveLength(2);
    expectSettled(here, server);
  });

});

describe("an identity that is another layout's row", () => {
  /**
   * From here on every identity this page makes is another layout's row, until `enough` says so; with
   * `replacementsToo`, so is every replacement made from one in this layout.
   */
  function othersHaveEveryIdentity(server: StandInServer, enough: () => boolean, replacementsToo = false): void {
    const realRandom = crypto.randomUUID.bind(crypto);
    vi.spyOn(crypto, "randomUUID").mockImplementation(() => {
      const made = realRandom();
      if (enough()) return made;
      server.takenElsewhere.add(made);
      if (replacementsToo) for (const replacement of replacementsOf(made, CONFIG)) server.takenElsewhere.add(replacement);
      return made;
    });
  }

  afterEach(() => { vi.restoreAllMocks(); });

  it.each([
    ["the refusal answered", [], 1], ["the refusal lost on the way, and met again by the next save", ["dropped-after-commit"], 2],
  ] as const)("is given up for a new one, and the table is stored once, with nobody told (%s)", async (_how, fates, refusals) => {
    const server = new StandInServer();
    const here = await open(server, fates);
    const told: string[] = [];
    const stop = here.page.store.useEditorStore.subscribe((state) => { if (state.saveErrorCode === "PIECE_IDENTITY_TAKEN") told.push(state.saveError ?? ""); });
    othersHaveEveryIdentity(server, () => server.refusedIdentities.length > 0);
    here.place(ROUND_TABLE, 6);
    await until(startMs, 6_000);
    here.place(BANQUET_CHAIR, 7);
    await until(startMs, 30_000);
    stop();
    expect(server.refusedIdentities).toHaveLength(refusals);
    expect(new Set(server.refusedIdentities.flat()).size).toBe(1);
    expect([server.storedAt(6), server.storedAt(7)].map((rows) => rows.length)).toEqual([1, 1]);
    expect(server.rows.some((row) => server.takenElsewhere.has(row.id))).toBe(false);
    expect(told).toEqual([]);
    expectSettled(here, server);
  });

  it("is given up by a table put back with Undo whose id another layout has taken since, and Undo and Redo still follow it", async () => {
    const server = new StandInServer();
    const here = await open(server);
    here.takeAway(FIRST);
    await until(startMs, 8_000);
    expect(server.storedAt(1)).toEqual([]);
    server.takenElsewhere.add(FIRST);
    here.state.undo();
    await until(startMs, 20_000);
    expect(server.refusedIdentities).toEqual([[FIRST]]);
    expect(server.storedAt(1).map((row) => row.id === FIRST)).toEqual([false]);
    expectSettled(here, server);
    here.state.redo();
    await until(startMs, 30_000);
    expect(server.storedAt(1)).toEqual([]);
    here.state.undo();
    await until(startMs, 40_000);
    expect(server.storedAt(1)).toHaveLength(1);
    expectSettled(here, server);
  });

  it("keeps a person who waits for the save waiting while it goes again, and tells them it was saved", async () => {
    const server = new StandInServer();
    const here = await open(server);
    othersHaveEveryIdentity(server, () => server.refusedIdentities.length > 0);
    here.place(ROUND_TABLE, 6);
    const saving = here.state.saveToServer(true);
    const waiting = here.page.bridge.flushAutoSave();
    await until(startMs, 2_000);
    expect({ saved: await saving, waited: await waiting, sendings: server.counts.saves }).toEqual({ saved: true, waited: true, sendings: 2 });
    expect(server.storedAt(6)).toHaveLength(1);
  });

  it("is given up a few times in one save, not without end: the save then fails, and the work stays", async () => {
    const server = new StandInServer();
    const here = await open(server);
    othersHaveEveryIdentity(server, () => false, true);
    here.place(ROUND_TABLE, 6);
    const saving = here.state.saveToServer(true);
    await until(startMs, 2_000);
    expect(await saving).toBe(false);
    // Its identity, two replacements made from it, and a random one: four sendings, then the save stops.
    expect(server.counts.saves).toBe(4);
    expect(here.state).toMatchObject({ saveErrorCode: "PIECE_IDENTITY_TAKEN", isDirty: true, isSaving: false, saveConflict: null });
    expect(here.shown().some((object) => object.positionX === 6)).toBe(true);
    expect(server.storedAt(6)).toEqual([]);
  });
});

describe("a table brought back after another layout has taken its id", () => {
  const THERE = { userId: COLLEAGUE, name: "Planner There" };
  let colleaguePage: PlannerModules | null = null;
  let colleague: Planner | null = null;
  /** The most tables either page held at once on the second table's spot. */
  let mostOnTheSpot = 0;
  const watching: (() => void)[] = [];

  beforeAll(async () => { colleaguePage = await loadPlannerPage(); }, 180_000);

  afterEach(() => {
    for (const stop of watching.splice(0)) stop();
    colleague?.close();
    colleague = null;
  });

  function watch(desk: Planner): void {
    watching.push(desk.page.store.useEditorStore.subscribe((state) => {
      mostOnTheSpot = Math.max(mostOnTheSpot, state.objects.filter((object) => Math.abs(object.positionX - 2) < 1e-6).length);
    }));
  }

  /** The person in the room and the colleague with their link down; the colleague's first save never arrives. */
  async function together(server: StandInServer): Promise<{ readonly here: Planner; readonly there: Planner }> {
    const here = await open(server);
    let colleagueSaves = 0;
    server.fate = (person) => {
      if (person !== COLLEAGUE) return "answered";
      colleagueSaves += 1;
      return colleagueSaves === 1 ? "dropped-before-commit" : "answered";
    };
    const page = colleaguePage;
    if (page === null) throw new Error("the colleague's page did not load");
    server.dropRoom(COLLEAGUE);
    const there = new Planner(page, THERE, server);
    colleague = there;
    there.open();
    mostOnTheSpot = 0;
    watch(here);
    watch(there);
    return { here, there };
  }

  it("stands once when two people each put it back with Undo, and never twice on either screen", async () => {
    const server = new StandInServer();
    const { here, there } = await together(server);
    // Both take the table away: the person's save is stored and answered, the colleague's never arrives.
    here.takeAway(SECOND);
    there.takeAway(SECOND);
    await until(startMs, 4_000);
    expect(server.storedAt(2)).toEqual([]);
    server.takenElsewhere.add(SECOND);
    // Both put it back with Undo: each page has the id refused, and sends the table under the identity every page of this layout makes from it.
    here.state.undo();
    await until(startMs, 5_000);
    there.state.undo();
    await until(startMs, 12_000);
    server.restoreRoom(COLLEAGUE);
    await until(startMs, 45_000);
    expect(server.storedAt(2).map((row) => row.id)).toEqual([replacementIdentity(SECOND, CONFIG)]);
    expect(mostOnTheSpot).toBe(1);
    expectSettled(here, server);
    expectSettled(there, server);
  });

  it("stands once when one puts it back with Undo after the other kept their version with it, and never twice on either screen", async () => {
    const server = new StandInServer();
    const { here, there } = await together(server);
    // The person takes the table away and is answered; the colleague, who has not seen that, moves another, unsaved.
    here.takeAway(SECOND);
    there.move(FIRST, 5);
    await until(startMs, 4_000);
    server.takenElsewhere.add(SECOND);
    // The colleague reloads, is asked which version to keep, and keeps theirs, which has the table.
    const reopening = there.reopen();
    await until(startMs, 4_500);
    await reopening;
    expect(there.state.saveConflict).not.toBeNull();
    const keeping = there.state.keepMine(true);
    await until(startMs, 6_000);
    expect(await keeping).toBe(true);
    // Its replacement is stored and reaches the person's screen; then the person puts the table back with Undo, onto that row.
    expect(here.piecesAt(2).map((piece) => piece.id)).toEqual([replacementIdentity(SECOND, CONFIG)]);
    here.state.undo();
    expect(here.piecesAt(2).map((piece) => piece.id)).toEqual([replacementIdentity(SECOND, CONFIG)]);
    await until(startMs, 12_000);
    server.restoreRoom(COLLEAGUE);
    await until(startMs, 45_000);
    expect(server.storedAt(2).map((row) => row.id)).toEqual([replacementIdentity(SECOND, CONFIG)]);
    expect(depthsAt(server, 1)).toEqual([5]);
    expect(mostOnTheSpot).toBe(1);
    expectSettled(here, server);
    expectSettled(there, server);
  });

  it("goes under the next replacement when the first is taken too, stored once, and nobody is told", async () => {
    const server = new StandInServer();
    const here = await open(server);
    const told: string[] = [];
    watching.push(here.page.store.useEditorStore.subscribe((state) => { if (state.saveErrorCode === "PIECE_IDENTITY_TAKEN") told.push(state.saveError ?? ""); }));
    here.takeAway(SECOND);
    await until(startMs, 4_000);
    const [first, next] = replacementsOf(SECOND, CONFIG);
    server.takenElsewhere.add(SECOND);
    server.takenElsewhere.add(first ?? "");
    here.state.undo();
    await until(startMs, 20_000);
    expect(server.refusedIdentities).toEqual([[SECOND], [first]]);
    expect(server.storedAt(2).map((row) => row.id)).toEqual([next]);
    expect(told).toEqual([]);
    expectSettled(here, server);
  });
});

describe("a table a colleague keeps, which the person had put back with Undo and taken away again before any save sent it", () => {
  const THERE = { userId: COLLEAGUE, name: "Planner There" };
  let colleaguePage: PlannerModules | null = null;
  let colleague: Planner | null = null;
  /** The most tables either page held at once on the second table's spot. */
  let mostOnTheSpot = 0;
  const watching: (() => void)[] = [];

  beforeAll(async () => { colleaguePage = await loadPlannerPage(); }, 180_000);

  afterEach(() => {
    for (const stop of watching.splice(0)) stop();
    colleague?.close();
    colleague = null;
  });

  /**
   * The person in the room, their saves ending as `mine` says and then answered; the colleague with their link down,
   * their first save never arriving, so their work waits on their device.
   */
  async function colleagueAway(server: StandInServer, mine: readonly SaveFate[] = []): Promise<{ readonly here: Planner; readonly there: Planner }> {
    const here = await open(server);
    const queue = [...mine];
    let colleagueSaves = 0;
    server.fate = (person) => {
      if (person !== COLLEAGUE) return queue.shift() ?? "answered";
      colleagueSaves += 1;
      return colleagueSaves === 1 ? "dropped-before-commit" : "answered";
    };
    const page = colleaguePage;
    if (page === null) throw new Error("the colleague's page did not load");
    server.dropRoom(COLLEAGUE);
    const there = new Planner(page, THERE, server);
    colleague = there;
    there.open();
    mostOnTheSpot = 0;
    for (const desk of [here, there]) {
      watching.push(desk.page.store.useEditorStore.subscribe((state) => {
        mostOnTheSpot = Math.max(mostOnTheSpot, state.objects.filter((object) => Math.abs(object.positionX - 2) < 1e-6).length);
      }));
    }
    return { here, there };
  }

  /**
   * The person takes the second table away, and at 4 s, its removal stored, puts it back with Undo and takes it away
   * again with Redo, inside one autosave pause; `meanwhile` runs between. The colleague, who moved the first table on
   * their device, then reloads, is asked which version to keep, and keeps theirs, which has the second table.
   */
  async function keptByTheColleague(here: Planner, there: Planner, meanwhile?: () => void): Promise<void> {
    here.takeAway(SECOND);
    there.move(FIRST, 5);
    await until(startMs, 4_000);
    expect(here.piecesAt(2)).toEqual([]);
    meanwhile?.();
    here.state.undo();
    expect(here.piecesAt(2)).toHaveLength(1);
    here.state.redo();
    expect(here.piecesAt(2)).toEqual([]);
    const reopening = there.reopen();
    await until(startMs, 4_500);
    await reopening;
    expect(there.state.saveConflict).not.toBeNull();
    const keeping = there.state.keepMine(true);
    await until(startMs, 6_000);
    expect(await keeping).toBe(true);
  }

  /** The row the colleague kept stands, on both pages and stored, once; no save of the person's took it away. */
  async function expectKept(here: Planner, there: Planner, server: StandInServer, row: string): Promise<void> {
    expect(server.storedAt(2).map((stored) => stored.id)).toEqual([row]);
    await until(startMs, 12_000);
    expect(here.piecesAt(2).map((piece) => piece.id)).toEqual([row]);
    server.restoreRoom(COLLEAGUE);
    await until(startMs, 45_000);
    expect(server.storedAt(2).map((stored) => stored.id)).toEqual([row]);
    expect(server.commits.filter((commit) => commit.by === ME.userId && commit.removed.includes(row)).length).toBe(row === SECOND ? 1 : 0);
    expect(depthsAt(server, 1)).toEqual([5]);
    expect(mostOnTheSpot).toBe(1);
    expectSettled(here, server);
    expectSettled(there, server);
  }

  it("stays where the colleague kept it, on both pages and stored", async () => {
    const server = new StandInServer();
    const { here, there } = await colleagueAway(server);
    await keptByTheColleague(here, there);
    await expectKept(here, there, server, SECOND);
  });

  it("stays where the colleague kept it under its replacement, when another layout has taken its id", async () => {
    const server = new StandInServer();
    const { here, there } = await colleagueAway(server);
    await keptByTheColleague(here, there, () => { server.takenElsewhere.add(SECOND); });
    await expectKept(here, there, server, replacementIdentity(SECOND, CONFIG));
  });

  it("stays where the colleague kept it, when the person's removal was stored unheard and taken in before the Undo", async () => {
    const server = new StandInServer();
    const { here, there } = await colleagueAway(server, ["gateway-after-commit"]);
    await keptByTheColleague(here, there, () => {
      expect({ revision: here.state.configRevision, removed: server.storedAt(2) }).toEqual({ revision: server.revision, removed: [] });
    });
    await expectKept(here, there, server, SECOND);
  });

  it("lands on the colleague's row when the person then puts it back with Undo: one table, named once", async () => {
    const server = new StandInServer();
    const { here, there } = await colleagueAway(server);
    await keptByTheColleague(here, there);
    await until(startMs, 12_000);
    expect(here.piecesAt(2).map((piece) => piece.id)).toEqual([SECOND]);
    here.state.undo();
    expect(here.piecesAt(2).map((piece) => piece.id)).toEqual([SECOND]);
    server.restoreRoom(COLLEAGUE);
    await until(startMs, 45_000);
    expect(server.storedAt(2).map((stored) => stored.id)).toEqual([SECOND]);
    expect(server.namedTwice).toEqual([]);
    expect(mostOnTheSpot).toBe(1);
    expectSettled(here, server);
    expectSettled(there, server);
  });
});

describe("a table the person took away, the save's answer lost, that a newer copy still holds", () => {
  const THERE = { userId: COLLEAGUE, name: "Planner There" };
  let colleaguePage: PlannerModules | null = null;
  let colleague: Planner | null = null;

  beforeAll(async () => { colleaguePage = await loadPlannerPage(); }, 180_000);

  afterEach(() => {
    colleague?.close();
    colleague = null;
  });

  /** Both pages open; the person's and the colleague's saves end as given, then answered; the person's room then drops. */
  async function personAway(
    server: StandInServer, mine: readonly SaveFate[], theirs: readonly SaveFate[] = [],
  ): Promise<{ readonly here: Planner; readonly there: Planner }> {
    const here = await open(server);
    const myFates = [...mine];
    const theirFates = [...theirs];
    server.fate = (person) => (person === COLLEAGUE ? theirFates.shift() : myFates.shift()) ?? "answered";
    const page = colleaguePage;
    if (page === null) throw new Error("the colleague's page did not load");
    const there = new Planner(page, THERE, server);
    colleague = there;
    there.open();
    await until(startMs, 300);
    server.dropRoom(ME.userId);
    return { here, there };
  }

  /** The person comes back to the room and everything settles. */
  async function back(here: Planner, there: Planner, server: StandInServer, atMs: number): Promise<void> {
    server.restoreRoom(ME.userId);
    await until(startMs, atMs + 30_000);
    expectSettled(here, server);
    expectSettled(there, server);
  }

  it("stays when the colleague put it back with Undo under its own id after the removal was stored unheard", async () => {
    const server = new StandInServer();
    // The colleague takes the table away; that save never arrives, so the page keeps the step that took it away.
    const { here, there } = await personAway(server, ["dropped-after-commit"], ["dropped-before-commit"]);
    there.takeAway(SECOND);
    // The person, away, takes it away too: that removal is stored and its answer lost.
    await until(startMs, 4_000);
    here.takeAway(SECOND);
    await until(startMs, 9_000);
    expect(server.storedAt(2)).toEqual([]);
    // The colleague takes in that copy and puts the table back with Undo: it is stored again under its own id.
    there.state.undo();
    await until(startMs, 15_000);
    expect(server.storedAt(2).map((row) => row.id)).toEqual([SECOND]);
    await back(here, there, server, 15_000);
    expect(server.storedAt(2).map((row) => row.id)).toEqual([SECOND]);
    expect({ here: here.piecesAt(2).map((piece) => piece.id), there: there.piecesAt(2).map((piece) => piece.id) })
      .toEqual({ here: [SECOND], there: [SECOND] });
    expect(server.commits.filter((commit) => commit.by === ME.userId && commit.removed.includes(SECOND))).toHaveLength(1);
  });

  it("is taken away again when one other save is all that came since: that save was not the person's", async () => {
    const server = new StandInServer();
    const { here, there } = await personAway(server, ["dropped-before-commit"]);
    here.takeAway(SECOND);
    await until(startMs, 5_000);
    there.move(THIRD, 5);
    await until(startMs, 10_000);
    expect({ revision: server.revision, second: server.storedAt(2).length }).toEqual({ revision: START_REVISION + 1, second: 1 });
    await back(here, there, server, 10_000);
    expect({ stored: server.storedAt(2), here: here.piecesAt(2), there: there.piecesAt(2) }).toEqual({ stored: [], here: [], there: [] });
    expect(depthsAt(server, 3)).toEqual([5]);
  });

  it("stays when the colleague put it back after the removal was stored unheard, and saved something else since", async () => {
    const server = new StandInServer();
    const { here, there } = await personAway(server, ["dropped-after-commit"], ["dropped-before-commit"]);
    there.takeAway(SECOND);
    await until(startMs, 4_000);
    here.takeAway(SECOND);
    await until(startMs, 9_000);
    expect(server.storedAt(2)).toEqual([]);
    there.state.undo();
    await until(startMs, 15_000);
    there.move(THIRD, 5);
    await until(startMs, 20_000);
    expect({ second: server.storedAt(2).map((row) => row.id), third: depthsAt(server, 3) }).toEqual({ second: [SECOND], third: [5] });
    await back(here, there, server, 20_000);
    expect({ stored: server.storedAt(2).length, here: here.piecesAt(2).length, there: there.piecesAt(2).length })
      .toEqual({ stored: 1, here: 1, there: 1 });
    expect(depthsAt(server, 3)).toEqual([5]);
  });

  it("is taken away again when two or more other saves came since and nobody had put it back: the page can tell", async () => {
    const server = new StandInServer();
    const { here, there } = await personAway(server, ["dropped-before-commit"]);
    here.takeAway(SECOND);
    await until(startMs, 5_000);
    there.move(THIRD, 5);
    await until(startMs, 10_000);
    there.move(FIRST, 4);
    await until(startMs, 15_000);
    expect({ revision: server.revision, second: server.storedAt(2).length }).toEqual({ revision: START_REVISION + 2, second: 1 });
    await back(here, there, server, 15_000);
    expect({ stored: server.storedAt(2), here: here.piecesAt(2), there: there.piecesAt(2) }).toEqual({ stored: [], here: [], there: [] });
    expect({ first: depthsAt(server, 1), third: depthsAt(server, 3) }).toEqual({ first: [4], third: [5] });
  });
});

describe("a table someone put back after it was taken away", () => {
  const THERE = { userId: COLLEAGUE, name: "Planner There" };
  /** How the second table stands: where along the room's depth, and its note. */
  interface Standing { readonly depth: number; readonly note: string }
  const AS_OPENED: Standing = { depth: 1, note: "" };
  /** As one person's work on it leaves it. */
  const WORKED_ON: Standing = { depth: 5, note: "Nut allergy" };
  let colleaguePage: PlannerModules | null = null;
  let colleague: Planner | null = null;
  /** Whose saves do not arrive just now. */
  const offline = new Set<string>();

  beforeAll(async () => { colleaguePage = await loadPlannerPage(); }, 180_000);

  afterEach(() => {
    colleague?.close();
    colleague = null;
    offline.clear();
  });

  /** The colleague opens the layout as it stands now. */
  function colleagueOpens(server: StandInServer): Planner {
    const page = colleaguePage;
    if (page === null) throw new Error("the colleague's page did not load");
    const there = new Planner(page, THERE, server);
    colleague = there;
    there.open();
    return there;
  }

  /** The person opens the layout; every save is answered but those of someone offline. */
  async function personOpens(server: StandInServer): Promise<Planner> {
    const here = await open(server);
    server.fate = (person) => (offline.has(person) ? "dropped-before-commit" : "answered");
    return here;
  }

  /** The person in the room, and the colleague with the same layout open but out of the room, told of nothing. */
  async function apart(server: StandInServer): Promise<{ readonly here: Planner; readonly there: Planner }> {
    const here = await personOpens(server);
    server.dropRoom(COLLEAGUE);
    return { here, there: colleagueOpens(server) };
  }

  /** The second table as stored, one entry for each row of it. */
  function tableStored(server: StandInServer): Standing[] {
    return server.storedAt(2).map((row) => ({ depth: Number(row.positionZ), note: row.metadata?.notes ?? "" }));
  }

  /** The second table as this page's document has it, one entry for each piece of it. */
  function tableOn(desk: Planner): Standing[] {
    return desk.piecesAt(2).map((piece) => ({ depth: piece.positionZ, note: piece.notes }));
  }

  /** What each stored row of the second table is marked with, for the put-back it stands by; null for none. */
  function tableMarked(server: StandInServer): (string | null)[] {
    return server.storedAt(2).map((row) => {
      const mark: unknown = Object.entries(row.metadata ?? {}).find(([key]) => key === "putBackAs")?.[1];
      return typeof mark === "string" ? mark : null;
    });
  }

  function takeTableAway(desk: Planner): void {
    desk.takeAway(desk.piecesAt(2)[0]?.id ?? "");
  }

  /** The second table and the third go in one step, as when both are selected. */
  function takeTwoTablesAway(desk: Planner): void {
    const going = new Set([...desk.piecesAt(2), ...desk.piecesAt(3)].map((piece) => piece.id));
    desk.state.bumpHistoryEpoch();
    desk.state.replaceObjectsFromScene(desk.state.objects.filter((piece) => !going.has(piece.id)));
    desk.page.bridge.scheduleAutoSave(true);
  }

  /** The first save of this person's is stored and its answer lost; every other save is answered. */
  function losesTheFirstAnswerOf(server: StandInServer, person: string): void {
    let first = true;
    server.fate = (who) => {
      if (who !== person || !first) return "answered";
      first = false;
      return "dropped-after-commit";
    };
  }

  function workOnTable(desk: Planner): void {
    const table = desk.piecesAt(2)[0]?.id ?? "";
    desk.state.setObjectNotes(table, WORKED_ON.note);
    desk.move(table, WORKED_ON.depth);
  }

  /** At this time the colleague, whose work waits on their device, reloads, is asked which version to keep, and keeps theirs. */
  async function colleagueKeepsTheirs(there: Planner, atMs: number, meanwhile?: () => void): Promise<void> {
    await until(startMs, atMs);
    offline.delete(COLLEAGUE);
    const reopening = there.reopen();
    await until(startMs, atMs + 500);
    await reopening;
    expect(there.state.saveConflict).not.toBeNull();
    meanwhile?.();
    const keeping = there.state.keepMine(true);
    await until(startMs, atMs + 1_500);
    expect(await keeping).toBe(true);
  }

  /** Both are back in the room from 20 s on, and the layout is left alone until everything has settled. */
  async function backInTheRoom(server: StandInServer): Promise<void> {
    await until(startMs, 20_000);
    server.restoreRoom(ME.userId);
    server.restoreRoom(COLLEAGUE);
    await until(startMs, 65_000);
  }

  /** The table stands so, once, stored and on both pages (null: it is gone from all three), and both pages are settled. */
  function expectTable(here: Planner, there: Planner, server: StandInServer, table: Standing | null): void {
    const standing = table === null ? [] : [table];
    expect({ stored: tableStored(server), here: tableOn(here), there: tableOn(there) }).toEqual({ stored: standing, here: standing, there: standing });
    expectSettled(here, server);
    expectSettled(there, server);
  }

  // What is kept: a removal made by someone who had not read that the table was put back never takes it.

  it("keeps the work on it when a person the live room never admits, whose page still shows it as it was, takes it away", async () => {
    const server = new StandInServer();
    // As for a client with their own layout open: the room tells them nothing. No link drops and no answer is lost.
    server.admits = (person) => person !== COLLEAGUE;
    const here = await personOpens(server);
    const there = colleagueOpens(server);
    // The person takes the table away, puts it back with Undo and works on it: three saves, each stored and answered.
    takeTableAway(here);
    await until(startMs, 4_000);
    expect(tableStored(server)).toEqual([]);
    here.state.undo();
    await until(startMs, 8_000);
    workOnTable(here);
    await until(startMs, 12_000);
    expect(tableStored(server)).toEqual([WORKED_ON]);
    expect(tableOn(there)).toEqual([AS_OPENED]);
    takeTableAway(there);
    await until(startMs, 45_000);
    expectTable(here, there, server, WORKED_ON);
  });

  it("keeps the work on it when a colleague was taking it away, and their page had read it put back, untouched, before that work", async () => {
    const server = new StandInServer();
    const { here, there } = await apart(server);
    takeTableAway(here);
    await until(startMs, 3_500);
    here.state.undo();
    await until(startMs, 4_000);
    // The colleague takes it away where they still see it. Their save (7 s) meets the table put back (6.5 s), their page
    // reads that copy, and their link drops.
    takeTableAway(there);
    await until(startMs, 7_100);
    offline.add(COLLEAGUE);
    await until(startMs, 7_500);
    expect(there.state.configRevision).toBe(server.revision);
    expect(tableStored(server)).toEqual([AS_OPENED]);
    await until(startMs, 8_000);
    workOnTable(here);
    await until(startMs, 12_000);
    expect(tableStored(server)).toEqual([WORKED_ON]);
    // Their link is back, and they go on with something else.
    offline.delete(COLLEAGUE);
    there.move(FIRST, 4);
    await backInTheRoom(server);
    expectTable(here, there, server, WORKED_ON);
    expect(depthsAt(server, 1)).toEqual([4]);
  });

  it("keeps the work on it when one save put it back and moved it, while a colleague who never saw it gone was taking it away", async () => {
    const server = new StandInServer();
    const { here, there } = await apart(server);
    takeTableAway(here);
    await until(startMs, 4_000);
    here.state.undo();
    await until(startMs, 4_200);
    workOnTable(here);
    await until(startMs, 5_000);
    expect(tableOn(there)).toEqual([AS_OPENED]);
    takeTableAway(there);
    await until(startMs, 7_700);
    expect(tableStored(server)).toEqual([WORKED_ON]);
    // The colleague's save goes at 8 s.
    await backInTheRoom(server);
    expectTable(here, there, server, WORKED_ON);
  });

  it("keeps the work of the person who put it back when a colleague had put it back before them and was taking it away again", async () => {
    const server = new StandInServer();
    const { here, there } = await apart(server);
    offline.add(COLLEAGUE);
    takeTableAway(here);
    there.move(FIRST, 5);
    // The removal is stored; the person's room drops. The colleague keeps their version, which puts the table back.
    await colleagueKeepsTheirs(there, 4_000, () => { server.dropRoom(ME.userId); });
    expect(tableStored(server)).toEqual([AS_OPENED]);
    // The person, who has not read that, puts it back with Undo and works on it; the colleague takes it away again.
    await until(startMs, 6_000);
    here.state.undo();
    await until(startMs, 6_200);
    workOnTable(here);
    await until(startMs, 8_000);
    takeTableAway(there);
    await until(startMs, 10_000);
    expect(tableStored(server)).toContainEqual(WORKED_ON);
    // The colleague's save goes at 11 s.
    await backInTheRoom(server);
    expectTable(here, there, server, WORKED_ON);
    expect(depthsAt(server, 1)).toEqual([5]);
  });

  it("keeps the work of a colleague who kept their version with it when the person who had put it back was taking it away again", async () => {
    const server = new StandInServer();
    const { here, there } = await apart(server);
    offline.add(COLLEAGUE);
    takeTableAway(here);
    workOnTable(there);
    await until(startMs, 3_500);
    here.state.undo();
    await until(startMs, 6_900);
    expect(tableStored(server)).toEqual([AS_OPENED]);
    // The colleague is asked which version to keep; the person takes the table away again, and the colleague keeps theirs.
    await colleagueKeepsTheirs(there, 7_000, () => { takeTableAway(here); });
    expect(tableStored(server)).toEqual([WORKED_ON]);
    await backInTheRoom(server);
    expectTable(here, there, server, WORKED_ON);
  });

  it("keeps the work of a colleague who put it back when the person had put it back too, unheard, and taken it away again", async () => {
    const server = new StandInServer();
    const { here, there } = await apart(server);
    offline.add(COLLEAGUE);
    takeTableAway(here);
    workOnTable(there);
    await until(startMs, 3_500);
    expect(tableStored(server)).toEqual([]);
    // The person's link drops. They put the table back with Undo, and that save (7 s) never arrives; they step forward again.
    server.dropRoom(ME.userId);
    offline.add(ME.userId);
    await until(startMs, 4_000);
    here.state.undo();
    await colleagueKeepsTheirs(there, 5_000);
    await until(startMs, 7_500);
    here.state.redo();
    expect(tableOn(here)).toEqual([]);
    expect(tableStored(server)).toEqual([WORKED_ON]);
    // Their link is back before that save goes, at 10.5 s.
    await until(startMs, 8_000);
    offline.delete(ME.userId);
    await backInTheRoom(server);
    expectTable(here, there, server, WORKED_ON);
  });

  it("keeps the work on it when it was taken away and put back while a save was out, and a colleague had taken it away before", async () => {
    const server = new StandInServer();
    let slow = true;
    server.slowerBy = (person) => (person === ME.userId && slow ? 2_000 : 0);
    const { here, there } = await apart(server);
    here.move(THIRD, 2);
    await until(startMs, 2_000);
    takeTableAway(there);
    // The person's save goes at 3 s and lands at about 5 s; meanwhile the table is taken away, put back and worked on.
    await until(startMs, 3_500);
    slow = false;
    takeTableAway(here);
    await until(startMs, 3_600);
    here.state.undo();
    await until(startMs, 3_700);
    workOnTable(here);
    // The colleague goes on, so that their save, with the removal in it, goes at 7.5 s, after the person's next (6.7 s).
    await until(startMs, 4_500);
    there.move(FIRST, 4);
    await until(startMs, 7_200);
    expect(tableStored(server)).toEqual([WORKED_ON]);
    await backInTheRoom(server);
    expectTable(here, there, server, WORKED_ON);
    expect({ first: depthsAt(server, 1), third: depthsAt(server, 3) }).toEqual({ first: [4], third: [2] });
  });

  it("keeps the work on it the second time it is put back when the colleague taking it away had read only the first time", async () => {
    const server = new StandInServer();
    const here = await personOpens(server);
    server.dropRoom(COLLEAGUE);
    takeTableAway(here);
    await until(startMs, 3_500);
    here.state.undo();
    // The colleague opens the layout with the table put back once. Then it is taken away, put back and worked on again.
    await until(startMs, 7_000);
    const there = colleagueOpens(server);
    await until(startMs, 7_500);
    takeTableAway(here);
    await until(startMs, 11_000);
    expect(tableStored(server)).toEqual([]);
    here.state.undo();
    await until(startMs, 11_200);
    workOnTable(here);
    await until(startMs, 12_000);
    expect(tableOn(there)).toEqual([AS_OPENED]);
    takeTableAway(there);
    await until(startMs, 14_700);
    expect(tableStored(server)).toEqual([WORKED_ON]);
    // The colleague's save goes at 15 s.
    await backInTheRoom(server);
    expectTable(here, there, server, WORKED_ON);
  });

  it("keeps the work on it when the person stepped forward and back over it once it was stored, and a colleague never saw it gone", async () => {
    const server = new StandInServer();
    const { here, there } = await apart(server);
    takeTableAway(here);
    await until(startMs, 3_500);
    here.state.undo();
    await until(startMs, 7_000);
    expect(tableStored(server)).toEqual([AS_OPENED]);
    // Forward takes the table away and back returns it as it was before any save of it: neither is saved by itself.
    here.state.redo();
    expect(tableOn(here)).toEqual([]);
    await until(startMs, 7_300);
    here.state.undo();
    await until(startMs, 7_500);
    workOnTable(here);
    await until(startMs, 8_000);
    expect(tableOn(there)).toEqual([AS_OPENED]);
    takeTableAway(there);
    await until(startMs, 10_700);
    expect(tableStored(server)).toEqual([WORKED_ON]);
    // The colleague's save goes at 11 s.
    await backInTheRoom(server);
    expectTable(here, there, server, WORKED_ON);
  });

  // Two people each put it back: whoever did nothing else to it leaves it as the other has it.

  it("stands as the colleague who put it back first left it when the person, not knowing, puts it back too and does nothing else to it", async () => {
    const server = new StandInServer();
    const { here, there } = await apart(server);
    offline.add(COLLEAGUE);
    takeTableAway(here);
    workOnTable(there);
    await colleagueKeepsTheirs(there, 4_000, () => { server.dropRoom(ME.userId); });
    expect(tableStored(server)).toEqual([WORKED_ON]);
    await until(startMs, 6_000);
    here.state.undo();
    expect(tableOn(here)).toEqual([AS_OPENED]);
    // The person's save goes at 9 s.
    await backInTheRoom(server);
    expectTable(here, there, server, WORKED_ON);
  });

  it("stands as the person who put it back last left it when the colleague had put it back before them, unsaved, and done nothing else to it", async () => {
    const server = new StandInServer();
    const here = await personOpens(server);
    const there = colleagueOpens(server);
    // The person is out of the room, and the colleague in it. Both take the table away: the colleague's save never
    // arrives, the person's is stored, and the colleague's page reads it.
    await until(startMs, 300);
    server.dropRoom(ME.userId);
    offline.add(COLLEAGUE);
    await until(startMs, 500);
    takeTableAway(there);
    await until(startMs, 1_000);
    takeTableAway(here);
    await until(startMs, 4_500);
    offline.delete(COLLEAGUE);
    expect(there.state.configRevision).toBe(server.revision);
    // The colleague puts it back with Undo, and goes on elsewhere, so that their save waits; the person puts it back and works on it.
    await until(startMs, 5_000);
    there.state.undo();
    expect(tableOn(there)).toEqual([AS_OPENED]);
    await until(startMs, 5_500);
    here.state.undo();
    await until(startMs, 5_700);
    workOnTable(here);
    await until(startMs, 7_500);
    there.move(FIRST, 4);
    // The person's save goes at 8.7 s, and the colleague's page reads it at once.
    await until(startMs, 8_800);
    expect(tableStored(server)).toEqual([WORKED_ON]);
    await backInTheRoom(server);
    expectTable(here, there, server, WORKED_ON);
    expect(depthsAt(server, 1)).toEqual([4]);
  });

  it("stands when the colleague who put it back first was taking it away again, though the person put it back and did nothing else to it", async () => {
    const server = new StandInServer();
    const { here, there } = await apart(server);
    offline.add(COLLEAGUE);
    takeTableAway(here);
    workOnTable(there);
    await colleagueKeepsTheirs(there, 4_000, () => { server.dropRoom(ME.userId); });
    expect(tableStored(server)).toEqual([WORKED_ON]);
    await until(startMs, 6_000);
    here.state.undo();
    await until(startMs, 8_000);
    takeTableAway(there);
    // The person's save goes at 9 s, the colleague's at 11 s: the table the person put back stands, as the colleague had left it.
    await backInTheRoom(server);
    expectTable(here, there, server, WORKED_ON);
  });

  it("stands as the person left it when the save with their work on it never arrived and a colleague had put it back meanwhile", async () => {
    const server = new StandInServer();
    const { here, there } = await apart(server);
    offline.add(COLLEAGUE);
    takeTableAway(here);
    workOnTable(there);
    await colleagueKeepsTheirs(there, 4_000, () => { server.dropRoom(ME.userId); });
    expect(tableStored(server)).toEqual([WORKED_ON]);
    await until(startMs, 6_000);
    here.state.undo();
    await until(startMs, 6_200);
    here.move(here.piecesAt(2)[0]?.id ?? "", 3);
    // That save (9.2 s) never arrives; the next (13.5 s) meets the colleague's, the only one stored since.
    offline.add(ME.userId);
    await until(startMs, 10_000);
    offline.delete(ME.userId);
    await until(startMs, 10_500);
    here.move(THIRD, 2);
    await backInTheRoom(server);
    expectTable(here, there, server, { depth: 3, note: "" });
    expect(depthsAt(server, 3)).toEqual([2]);
  });

  // A planner page opened before the marks existed, still open, writes every row's details without them.

  it("stays as the colleague kept it, with their work, when a page of the previous release saved since without its mark and the person's removal went unheard", async () => {
    const server = new StandInServer();
    const { here, there } = await apart(server);
    const OLD_PAGE = "planner-on-the-previous-release";
    // The person's first save is stored and its answer lost; a save of someone offline never arrives.
    let lost = false;
    server.fate = (person) => {
      if (offline.has(person)) return "dropped-before-commit";
      if (person !== ME.userId || lost) return "answered";
      lost = true;
      return "dropped-after-commit";
    };
    offline.add(COLLEAGUE);
    takeTableAway(here);
    workOnTable(there);
    // The person's room drops before that removal goes (3 s): their page hears nothing more until it is back.
    await until(startMs, 2_900);
    server.dropRoom(ME.userId);
    await until(startMs, 3_500);
    expect({ stored: tableStored(server), read: here.state.configRevision }).toEqual({ stored: [], read: START_REVISION });
    await colleagueKeepsTheirs(there, 4_000);
    expect({ stored: tableStored(server), marked: tableMarked(server) }).toEqual({ stored: [WORKED_ON], marked: [expect.any(String)] });
    // The old page saves: every row as it read them, the mark left out.
    await until(startMs, 6_000);
    server.commitAs(OLD_PAGE, (rows) => rows.map((row) => ({
      ...row, metadata: row.metadata === null || row.metadata === undefined ? null : { ...row.metadata, putBackAs: undefined },
    })));
    expect({ stored: tableStored(server), marked: tableMarked(server) }).toEqual({ stored: [WORKED_ON], marked: [null] });
    // The person's page reads that copy as it comes back to the room, three revisions on from the one its removal went on.
    await backInTheRoom(server);
    expectTable(here, there, server, WORKED_ON);
  });

  // A put-back not saved yet, which its person has worked on, when a colleague who had put it back first takes it away.

  /** The second table as this page's screen shows it, the room's live drawing on top. */
  function tableShown(desk: Planner): Standing[] {
    return desk.shown().filter((piece) => Math.abs(piece.positionX - 2) < 1e-6).map((piece) => ({ depth: piece.positionZ, note: piece.notes }));
  }

  it("stands as the person has worked on it when their save failed and the colleague's removal of their own put-back was stored first", async () => {
    const server = new StandInServer();
    const { here, there } = await apart(server);
    offline.add(COLLEAGUE);
    takeTableAway(here);
    there.move(FIRST, 5);
    await colleagueKeepsTheirs(there, 4_000, () => { server.dropRoom(ME.userId); });
    await until(startMs, 6_000);
    here.state.undo();
    await until(startMs, 6_200);
    workOnTable(here);
    // That save (9.2 s) meets the colleague's and goes again at once, and a gateway refuses it: the work waits.
    let mine = 0;
    server.fate = (person) => {
      if (person === ME.userId) mine += 1;
      return person === ME.userId && mine === 2 ? "unavailable" : "answered";
    };
    await until(startMs, 10_000);
    expect({ sent: mine, stored: tableStored(server), here: tableOn(here) }).toEqual({ sent: 2, stored: [AS_OPENED], here: [WORKED_ON] });
    takeTableAway(there);
    await until(startMs, 14_000);
    expect(tableStored(server)).toEqual([]);
    here.move(THIRD, 2);
    await backInTheRoom(server);
    expectTable(here, there, server, WORKED_ON);
    expect({ first: depthsAt(server, 1), third: depthsAt(server, 3) }).toEqual({ first: [5], third: [2] });
  });

  /**
   * Each takes the table away, the person while out of the room, and their removal is stored. Back in the room, each puts
   * it back: the colleague's put-back is stored and read by the person, whose own saves do not arrive. Then the person
   * does `work`. The table is the one they have selected, as it is for whoever removes one, and so again once a step back
   * returns it. `told` is what the person's screen says from 33 s on.
   */
  async function bothPutBackInTheRoom(server: StandInServer, work: (desk: Planner) => void): Promise<{ readonly here: Planner; readonly there: Planner; readonly told: readonly string[] }> {
    const here = await personOpens(server);
    const there = colleagueOpens(server);
    await until(startMs, 300);
    server.dropRoom(ME.userId);
    offline.add(COLLEAGUE);
    await until(startMs, 500);
    takeTableAway(there);
    await until(startMs, 1_000);
    here.page.selection.useSelectionStore.getState().select(SECOND);
    takeTableAway(here);
    await until(startMs, 4_500);
    expect(tableStored(server)).toEqual([]);
    offline.delete(COLLEAGUE);
    server.restoreRoom(ME.userId);
    await until(startMs, 30_000);
    expect([ME.userId, COLLEAGUE].map((person) => server.inRoom(person))).toEqual([true, true]);
    offline.add(ME.userId);
    here.state.undo();
    await until(startMs, 30_200);
    there.state.undo();
    await until(startMs, 32_000);
    expect({ stored: tableStored(server), here: tableOn(here), read: here.state.configRevision }).toEqual({ stored: [AS_OPENED], here: [AS_OPENED], read: server.revision });
    work(here);
    await until(startMs, 33_000);
    const told: string[] = [];
    here.page.liveStore.useLayoutLiveStore.subscribe((state, previous) => { if (state.notice !== null && state.notice !== previous.notice) told.push(state.notice.text); });
    return { here, there, told };
  }

  /** As above, and at 33 s the colleague takes the table away again: their save goes 0.4 s later. */
  async function takenAwayAgainInTheRoom(server: StandInServer, work: (desk: Planner) => void): ReturnType<typeof bothPutBackInTheRoom> {
    const room = await bothPutBackInTheRoom(server, work);
    takeTableAway(room.there);
    await until(startMs, 33_200);
    expect(tableStored(server)).toEqual([AS_OPENED]);
    return room;
  }

  it("stays on the person's screen in the live room, with their work and their steps, when the colleague takes it away, and is sent again: nobody is told it was removed", async () => {
    const server = new StandInServer();
    const { here, there, told } = await takenAwayAgainInTheRoom(server, workOnTable);
    expect({ shown: tableShown(here), told }).toEqual({ shown: [WORKED_ON], told: [] });
    // The colleague's removal is stored and read.
    await until(startMs, 35_000);
    expect({ stored: tableStored(server), there: tableOn(there), read: here.state.configRevision }).toEqual({ stored: [], there: [], read: server.revision });
    expect({ shown: tableShown(here), told }).toEqual({ shown: [WORKED_ON], told: [] });
    here.state.undo();
    expect(tableOn(here)).toEqual([{ depth: AS_OPENED.depth, note: WORKED_ON.note }]);
    here.state.redo();
    expect(tableOn(here)).toEqual([WORKED_ON]);
    // The person's saves arrive again: the table comes back to the colleague, once.
    offline.delete(ME.userId);
    here.move(THIRD, 2);
    await until(startMs, 70_000);
    expectTable(here, there, server, WORKED_ON);
    expect(depthsAt(server, 3)).toEqual([2]);
  });

  it("goes with the colleague's removal in the live room when the person had put it back too and done nothing else to it", async () => {
    const server = new StandInServer();
    const { here, there } = await takenAwayAgainInTheRoom(server, () => undefined);
    expect(tableShown(here)).toEqual([]);
    await until(startMs, 35_000);
    expect({ stored: tableStored(server), here: tableOn(here) }).toEqual({ stored: [], here: [] });
    offline.delete(ME.userId);
    here.move(THIRD, 2);
    await until(startMs, 70_000);
    expectTable(here, there, server, null);
    expect(depthsAt(server, 3)).toEqual([2]);
  });

  it("gives way to the colleague's live move, and then goes with their removal, and the person who has it selected is told both times", async () => {
    const server = new StandInServer();
    const { here, there, told } = await bothPutBackInTheRoom(server, workOnTable);
    expect({ shown: tableShown(here), told }).toEqual({ shown: [WORKED_ON], told: [] });
    // The colleague moves the table and takes it away again before either is saved. Each reaches the person's screen at once.
    there.move(SECOND, 8);
    await until(startMs, 33_100);
    expect({ shown: tableShown(here), told }).toEqual({ shown: [{ depth: 8, note: "" }], told: ["Planner moved this table"] });
    takeTableAway(there);
    await until(startMs, 33_200);
    expect({ shown: tableShown(here), told }).toEqual({ shown: [], told: ["Planner moved this table", "Planner removed this table"] });
    await until(startMs, 35_000);
    expect({ stored: tableStored(server), here: tableOn(here) }).toEqual({ stored: [], here: [] });
    offline.delete(ME.userId);
    here.move(THIRD, 2);
    await until(startMs, 70_000);
    expectTable(here, there, server, null);
    expect(depthsAt(server, 3)).toEqual([2]);
  });

  // A step back that comes to put it back and finds it standing, as someone else left it.

  it("stands as the colleague who put it back left it when the person's step back finds it standing, and the colleague may no longer take it away unseen", async () => {
    const server = new StandInServer();
    const { here, there } = await apart(server);
    offline.add(COLLEAGUE);
    takeTableAway(here);
    workOnTable(there);
    // Back and forward inside one pause: neither is saved, and the person's steps know the table as a piece of their own.
    await until(startMs, 4_000);
    here.state.undo();
    here.state.redo();
    await colleagueKeepsTheirs(there, 4_000);
    expect({ stored: tableStored(server), here: tableOn(here) }).toEqual({ stored: [WORKED_ON], here: [WORKED_ON] });
    await until(startMs, 6_000);
    here.state.undo();
    expect(tableOn(here)).toEqual([WORKED_ON]);
    // The person's save goes at 9 s. The colleague, who has not read it, takes the table away: that save goes at 10 s.
    await until(startMs, 7_000);
    takeTableAway(there);
    await backInTheRoom(server);
    expectTable(here, there, server, WORKED_ON);
  });

  /**
   * Two pages: a colleague keeps their version with the table the person took away; the person, not knowing, puts it
   * back with Undo, moves another table and takes it away again before a save; their refused save takes the colleague's
   * row in and goes again, stored unheard; their page reads that copy as it comes back to the room (35 s).
   */
  async function putBackAndTakenAwayAgainOverTheColleaguesKept(server: StandInServer): Promise<{ readonly here: Planner; readonly there: Planner }> {
    const { here, there } = await apart(server);
    // The person's third save is stored and its answer lost; a save of someone offline never arrives.
    let mine = 0;
    server.fate = (person) => {
      if (offline.has(person)) return "dropped-before-commit";
      if (person !== ME.userId) return "answered";
      mine += 1;
      return mine === 3 ? "dropped-after-commit" : "answered";
    };
    offline.add(COLLEAGUE);
    takeTableAway(here);
    workOnTable(there);
    await colleagueKeepsTheirs(there, 4_000, () => { server.dropRoom(ME.userId); });
    expect(tableStored(server)).toEqual([WORKED_ON]);
    // The person, who has not read that, puts it back with Undo, moves another table, and takes it away again, all
    // before a save: the piece keeps its identity and its mark, and sends neither.
    await until(startMs, 6_000);
    here.state.undo();
    expect(tableOn(here)).toEqual([AS_OPENED]);
    here.move(THIRD, 2);
    takeTableAway(here);
    expect(tableOn(here)).toEqual([]);
    // That save (9 s) is refused. The page takes the colleague's table in as theirs and saves again, naming it by its
    // id: stored, its answer lost.
    await until(startMs, 10_000);
    expect({ sent: mine, stored: tableStored(server), here: tableOn(here), third: depthsAt(server, 3) })
      .toEqual({ sent: 3, stored: [WORKED_ON], here: [WORKED_ON], third: [2] });
    // The page reads that copy as it comes back to the room: its put-back's steps now name the colleague's row.
    server.restoreRoom(ME.userId);
    await until(startMs, 35_000);
    expect({ read: here.state.configRevision, here: tableOn(here) }).toEqual({ read: server.revision, here: [WORKED_ON] });
    return { here, there };
  }

  /**
   * The colleague's page, out of the room since 4 s, tries the room again 1, 2, 4, 8, 16 and then 30 s apart: the room
   * back at 40 s or later, it next tries at about 65 s. Both are back in the room from `atMs`, and the layout is left
   * alone until that try has come and everything has settled.
   */
  async function backInTheRoomLate(server: StandInServer, atMs: number): Promise<void> {
    await until(startMs, atMs);
    server.restoreRoom(ME.userId);
    server.restoreRoom(COLLEAGUE);
    await until(startMs, 100_000);
  }

  it("stands once, as the colleague kept it, when the person's step back returns it as itself where a copy has already put the colleague's row", async () => {
    const server = new StandInServer();
    const { here, there } = await putBackAndTakenAwayAgainOverTheColleaguesKept(server);
    // The step back returns the table the person took away last, as the row itself: there is one, as the colleague kept it.
    here.state.undo();
    expect(tableOn(here)).toEqual([WORKED_ON]);
    await until(startMs, 40_000);
    expect({ namedTwice: server.namedTwice, stored: tableStored(server) }).toEqual({ namedTwice: [], stored: [WORKED_ON] });
    await backInTheRoomLate(server, 40_000);
    expectTable(here, there, server, WORKED_ON);
  });

  it("goes when the colleague who kept it takes it away before reading the person's next save, the person having put it back and taken it away again before any save", async () => {
    const server = new StandInServer();
    const { here, there } = await putBackAndTakenAwayAgainOverTheColleaguesKept(server);
    // The person moves the first table: their next save stores the layout, the table with it, as the colleague kept it.
    here.move(FIRST, 4);
    await until(startMs, 40_000);
    expect({ stored: tableStored(server), first: depthsAt(server, 1) }).toEqual({ stored: [WORKED_ON], first: [4] });
    // The colleague, who kept it and has read nothing since, takes it away: nobody has put it back since they kept it.
    takeTableAway(there);
    await until(startMs, 55_000);
    expect({ stored: tableStored(server), there: tableOn(there), here: tableOn(here) }).toEqual({ stored: [], there: [], here: [] });
    await backInTheRoomLate(server, 55_000);
    expectTable(here, there, server, null);
  });

  it("stands once when the page reloads with it put back, the person keeps their version, and steps back and forward over that while a save is out", async () => {
    // A save takes a while to reach the store here, so that a step can be made while one is out.
    const server = new StandInServer({ timing: { ...QUICK, commitMs: 400 } });
    const here = await open(server, ["dropped-after-commit"]);
    // The person takes the table away; that save (3 s) is stored and its answer lost, their room having dropped.
    takeTableAway(here);
    await until(startMs, 2_900);
    server.dropRoom(ME.userId);
    await until(startMs, 4_000);
    expect({ stored: tableStored(server), read: here.state.configRevision }).toEqual({ stored: [], read: START_REVISION });
    // They put it back with Undo and move another table, and the page reloads before that is saved.
    here.state.undo();
    here.move(FIRST, 4);
    const reopening = here.reopen();
    await until(startMs, 4_500);
    await reopening;
    // Their work comes back against a newer copy: they keep their version, which stores the table again.
    expect({ here: tableOn(here), asked: here.state.saveConflict !== null }).toEqual({ here: [AS_OPENED], asked: true });
    const keeping = here.state.keepMine(true);
    await until(startMs, 6_000);
    expect(await keeping).toBe(true);
    expect({ stored: tableStored(server), first: depthsAt(server, 1) }).toEqual({ stored: [AS_OPENED], first: [4] });
    // Back over all of that: a save goes at 9 s. Forward again while it is out.
    here.state.undo();
    expect({ here: tableOn(here), first: here.piecesAt(1).map((piece) => piece.positionZ) }).toEqual({ here: [AS_OPENED], first: [1] });
    await until(startMs, 9_100);
    expect(here.state.isSaving).toBe(true);
    here.state.redo();
    expect(tableOn(here)).toEqual([AS_OPENED]);
    await until(startMs, 20_000);
    expect({ namedTwice: server.namedTwice, stored: tableStored(server), first: depthsAt(server, 1) })
      .toEqual({ namedTwice: [], stored: [AS_OPENED], first: [4] });
    expectSettled(here, server);
  });

  /**
   * One page: the person takes the table away (that save is stored and its answer lost), puts it back with Undo, works
   * on it and moves the first table, and the page reloads before that is saved. Asked which version to keep, they keep
   * theirs, which stores the table again with their work. A save takes a while to reach the store here.
   */
  async function workedOnAndKeptAfterAReload(server: StandInServer): Promise<Planner> {
    const here = await open(server, ["dropped-after-commit"]);
    takeTableAway(here);
    await until(startMs, 2_900);
    server.dropRoom(ME.userId);
    await until(startMs, 4_000);
    expect({ stored: tableStored(server), read: here.state.configRevision }).toEqual({ stored: [], read: START_REVISION });
    here.state.undo();
    workOnTable(here);
    here.move(FIRST, 4);
    const reopening = here.reopen();
    await until(startMs, 4_500);
    await reopening;
    expect({ here: tableOn(here), asked: here.state.saveConflict !== null }).toEqual({ here: [WORKED_ON], asked: true });
    const keeping = here.state.keepMine(true);
    await until(startMs, 6_000);
    expect(await keeping).toBe(true);
    expect({ stored: tableStored(server), first: depthsAt(server, 1) }).toEqual({ stored: [WORKED_ON], first: [4] });
    return here;
  }

  it("keeps the person's work on it when they step back over the version they kept after a reload, and forward again while a save is out", async () => {
    const server = new StandInServer({ timing: { ...QUICK, commitMs: 400 } });
    const here = await workedOnAndKeptAfterAReload(server);
    // Back over all of that: the table as it opened, and the first table where it was. A save goes at 9 s.
    here.state.undo();
    expect({ here: tableOn(here), first: here.piecesAt(1).map((piece) => piece.positionZ) }).toEqual({ here: [AS_OPENED], first: [1] });
    await until(startMs, 9_100);
    expect(here.state.isSaving).toBe(true);
    // Forward again while that save is out: the work on the table comes back with the move of the first.
    here.state.redo();
    expect({ here: tableOn(here), first: here.piecesAt(1).map((piece) => piece.positionZ) }).toEqual({ here: [WORKED_ON], first: [4] });
    await until(startMs, 20_000);
    expect({ namedTwice: server.namedTwice, stored: tableStored(server), first: depthsAt(server, 1) })
      .toEqual({ namedTwice: [], stored: [WORKED_ON], first: [4] });
    expectSettled(here, server);
  });

  it("stands as it opened when the person steps back over the version they kept after a reload while a save is out", async () => {
    const server = new StandInServer({ timing: { ...QUICK, commitMs: 400 } });
    const here = await workedOnAndKeptAfterAReload(server);
    // Back over it and forward again, each saved before the next: the table as it opened, then with the work again.
    here.state.undo();
    await until(startMs, 10_000);
    expect({ saving: here.state.isSaving, stored: tableStored(server), first: depthsAt(server, 1) })
      .toEqual({ saving: false, stored: [AS_OPENED], first: [1] });
    here.state.redo();
    expect({ here: tableOn(here), first: here.piecesAt(1).map((piece) => piece.positionZ) }).toEqual({ here: [WORKED_ON], first: [4] });
    // That save goes at 13 s. Back again while it is out: the table as it opened, and the first table where it was.
    await until(startMs, 13_100);
    expect(here.state.isSaving).toBe(true);
    here.state.undo();
    expect({ here: tableOn(here), first: here.piecesAt(1).map((piece) => piece.positionZ) }).toEqual({ here: [AS_OPENED], first: [1] });
    await until(startMs, 25_000);
    expect({ namedTwice: server.namedTwice, stored: tableStored(server), first: depthsAt(server, 1) })
      .toEqual({ namedTwice: [], stored: [AS_OPENED], first: [1] });
    expectSettled(here, server);
  });

  for (const when of ["before", "after"] as const) {
    it(`stands as the colleague left it through a step back, forward and back, while the rest of the step comes and goes (their save read just ${when} the first)`, async () => {
      const server = new StandInServer();
      const here = await personOpens(server);
      takeTwoTablesAway(here);
      await until(startMs, 3_500);
      expect({ second: tableStored(server), third: depthsAt(server, 3) }).toEqual({ second: [], third: [] });
      here.state.undo();
      if (when === "before") here.state.redo();
      // A colleague puts the second table back and works on it, and the person's page reads that.
      server.commitAs(COLLEAGUE, (rows) => [...rows, { ...storedTable(SECOND, 2, WORKED_ON.depth), metadata: { notes: WORKED_ON.note } }]);
      await until(startMs, 4_000);
      expect(here.state.configRevision).toBe(server.revision);
      if (when === "before") here.state.undo();
      const both = (): unknown => ({ second: tableOn(here), third: here.piecesAt(3).length });
      expect(both()).toEqual({ second: [WORKED_ON], third: 1 });
      here.state.redo();
      expect(both()).toEqual({ second: [WORKED_ON], third: 0 });
      here.state.undo();
      expect(both()).toEqual({ second: [WORKED_ON], third: 1 });
      await until(startMs, 45_000);
      expect({ second: tableStored(server), third: depthsAt(server, 3) }).toEqual({ second: [WORKED_ON], third: [1] });
      expectSettled(here, server);
    });
  }

  // A put-back the page could take for something of its own.

  it("stands when it was put back just where an unheard save of the colleague's had moved it, and they were taking it away", async () => {
    const server = new StandInServer();
    const { here, there } = await apart(server);
    losesTheFirstAnswerOf(server, COLLEAGUE);
    // The colleague's move is stored at 3 s. The person reads it, takes the table away, and puts it back where it stood.
    there.move(SECOND, 5);
    await until(startMs, 4_000);
    expect(tableOn(here)).toEqual([{ depth: 5, note: "" }]);
    takeTableAway(here);
    await until(startMs, 7_500);
    expect(tableStored(server)).toEqual([]);
    here.state.undo();
    await until(startMs, 7_600);
    here.move(THIRD, 2);
    await until(startMs, 8_500);
    takeTableAway(there);
    await until(startMs, 11_000);
    expect(tableStored(server)).toEqual([{ depth: 5, note: "" }]);
    // The colleague's save goes at 11.5 s: the copy it meets holds the table exactly as they had sent it.
    await backInTheRoom(server);
    expectTable(here, there, server, { depth: 5, note: "" });
    expect(depthsAt(server, 3)).toEqual([2]);
  });

  it("stands when putting it back left the whole layout just as an unheard save of the colleague's had, and they were taking it away", async () => {
    const server = new StandInServer();
    const { here, there } = await apart(server);
    losesTheFirstAnswerOf(server, COLLEAGUE);
    there.move(FIRST, 4);
    await until(startMs, 4_000);
    takeTableAway(here);
    await until(startMs, 7_500);
    expect(tableStored(server)).toEqual([]);
    here.state.undo();
    await until(startMs, 8_500);
    takeTableAway(there);
    await until(startMs, 11_000);
    expect(tableStored(server)).toEqual([AS_OPENED]);
    // The colleague's save goes at 11.5 s: the copy it meets reads, table by table, as the save whose answer they lost.
    await backInTheRoom(server);
    expectTable(here, there, server, AS_OPENED);
    expect(depthsAt(server, 1)).toEqual([4]);
  });

  it("stands when it was a new table whose placing went unheard, someone had removed it, and the person sent it again, moved", async () => {
    const server = new StandInServer();
    const here = await personOpens(server);
    losesTheFirstAnswerOf(server, ME.userId);
    const placed = here.place(ROUND_TABLE, 6);
    await until(startMs, 2_900);
    server.dropRoom(ME.userId);
    server.dropRoom(COLLEAGUE);
    // The colleague opens the layout with the new table on it; then somebody else removes the table.
    await until(startMs, 3_500);
    const there = colleagueOpens(server);
    const row = there.piecesAt(6)[0]?.id ?? "";
    await until(startMs, 4_000);
    server.colleagueRemoves("planner-elsewhere", row);
    // The person moves the table: their save (8 s) is refused, reads a layout without it, and goes again with it.
    await until(startMs, 5_000);
    here.move(placed, 4);
    await until(startMs, 8_500);
    expect(depthsAt(server, 6)).toEqual([4]);
    // The colleague takes it away where they still see it: that save goes at 11.5 s.
    expect(there.piecesAt(6).map((piece) => piece.positionZ)).toEqual([1]);
    there.takeAway(row);
    await backInTheRoom(server);
    expect({ stored: depthsAt(server, 6), on: [here, there].map((desk) => desk.piecesAt(6).map((piece) => piece.positionZ)) })
      .toEqual({ stored: [4], on: [[4], [4]] });
    expectSettled(here, server);
    expectSettled(there, server);
  });

  // A put-back not saved yet, when the page reloads, or when the person steps forward over it again.

  it("stands when the page reloads between the step that put it back and the save that stores it, and a colleague who never saw it gone takes it away", async () => {
    const server = new StandInServer();
    const { here, there } = await apart(server);
    takeTableAway(here);
    await until(startMs, 3_500);
    here.state.undo();
    await until(startMs, 4_000);
    const reopening = here.reopen();
    await until(startMs, 4_500);
    await reopening;
    expect({ stored: tableStored(server), here: tableOn(here) }).toEqual({ stored: [], here: [AS_OPENED] });
    await until(startMs, 8_000);
    expect(tableStored(server)).toEqual([AS_OPENED]);
    workOnTable(here);
    await until(startMs, 8_300);
    expect(tableOn(there)).toEqual([AS_OPENED]);
    takeTableAway(there);
    await until(startMs, 11_200);
    expect(tableStored(server)).toEqual([WORKED_ON]);
    // The colleague's save goes at 11.3 s.
    await backInTheRoom(server);
    expectTable(here, there, server, WORKED_ON);
  });

  /** The person's first save, and this one of the colleague's, are stored and their answers lost; every other save is answered. */
  function losesTheAnswersOf(server: StandInServer, theirs: number): void {
    const sent = new Map<string, number>();
    server.fate = (who) => {
      const nth = (sent.get(who) ?? 0) + 1;
      sent.set(who, nth);
      return nth === (who === ME.userId ? 1 : theirs) ? "dropped-after-commit" : "answered";
    };
  }

  it("stands when the save that put it back went unheard, a person who read it took it away unheard too, and the page reloaded and kept it", async () => {
    const server = new StandInServer();
    const { here, there } = await apart(server);
    losesTheAnswersOf(server, 2);
    takeTableAway(there);
    await until(startMs, 3_500);
    there.state.undo();
    await until(startMs, 8_000);
    expect({ stored: tableStored(server), here: tableOn(here) }).toEqual({ stored: [AS_OPENED], here: [AS_OPENED] });
    server.dropRoom(ME.userId);
    takeTableAway(here);
    await until(startMs, 11_500);
    expect(tableStored(server)).toEqual([]);
    // The colleague's page, which heard nothing of its put-back, reloads, and they keep their version with the table.
    await colleagueKeepsTheirs(there, 12_000);
    expect(tableStored(server)).toEqual([AS_OPENED]);
    await backInTheRoom(server);
    expectTable(here, there, server, AS_OPENED);
  });

  it("stands when it was a new table placed unheard, a person who read it took it away unheard too, and the page reloaded and kept it", async () => {
    const server = new StandInServer();
    const { here, there } = await apart(server);
    losesTheAnswersOf(server, 1);
    there.place(ROUND_TABLE, 6);
    await until(startMs, 5_000);
    expect(here.piecesAt(6)).toHaveLength(1);
    server.dropRoom(ME.userId);
    here.takeAway(here.piecesAt(6)[0]?.id ?? "");
    await until(startMs, 8_500);
    expect(server.storedAt(6)).toEqual([]);
    await colleagueKeepsTheirs(there, 9_000);
    expect(server.storedAt(6)).toHaveLength(1);
    await backInTheRoom(server);
    expect({ stored: server.storedAt(6).length, here: here.piecesAt(6).length, there: there.piecesAt(6).length }).toEqual({ stored: 1, here: 1, there: 1 });
    expectSettled(here, server);
    expectSettled(there, server);
  });

  it("stands when the page took the colleague's table in place of its own put-back and reloads before it saves, and the colleague takes theirs away again", async () => {
    const server = new StandInServer();
    const { here, there } = await apart(server);
    offline.add(COLLEAGUE);
    takeTableAway(here);
    workOnTable(there);
    // The person puts it back as the colleague keeps their version, and reads that at once: it stands as the colleague has it.
    await colleagueKeepsTheirs(there, 4_000, () => { here.state.undo(); });
    expect({ stored: tableStored(server), here: tableOn(here) }).toEqual({ stored: [WORKED_ON], here: [WORKED_ON] });
    await until(startMs, 6_000);
    const reopening = here.reopen();
    await until(startMs, 6_500);
    await reopening;
    expect({ here: tableOn(here), asked: here.state.saveConflict !== null }).toEqual({ here: [WORKED_ON], asked: false });
    // The person's save goes at about 9 s, the colleague's at 10 s.
    await until(startMs, 7_000);
    takeTableAway(there);
    await backInTheRoom(server);
    expectTable(here, there, server, WORKED_ON);
  });

  it("is the colleague's alone once the person has stepped forward over their own put-back: its mark stays, and the colleague may take it away", async () => {
    const server = new StandInServer();
    const { here, there } = await apart(server);
    offline.add(COLLEAGUE);
    takeTableAway(here);
    there.move(FIRST, 5);
    await until(startMs, 4_000);
    here.state.undo();
    here.state.redo();
    await colleagueKeepsTheirs(there, 4_000);
    expect(tableOn(here)).toEqual([AS_OPENED]);
    const marked = tableMarked(server);
    expect(marked).toEqual([expect.any(String)]);
    // The person saves something else (9 s): of their own put-back nothing is left to send.
    await until(startMs, 6_000);
    here.move(THIRD, 2);
    await until(startMs, 9_500);
    expect({ marked: tableMarked(server), third: depthsAt(server, 3) }).toEqual({ marked, third: [2] });
    takeTableAway(there);
    await backInTheRoom(server);
    expectTable(here, there, server, null);
  });

  // What goes on as it always has.

  it("is taken away by a colleague who saw it stand, two saves later, when it was only moved: nobody had taken it away before", async () => {
    const server = new StandInServer();
    const { here, there } = await apart(server);
    workOnTable(here);
    await until(startMs, 3_500);
    here.move(THIRD, 2);
    await until(startMs, 7_000);
    expect({ revision: server.revision, table: tableStored(server) }).toEqual({ revision: START_REVISION + 2, table: [WORKED_ON] });
    takeTableAway(there);
    await backInTheRoom(server);
    expectTable(here, there, server, null);
    expect(depthsAt(server, 3)).toEqual([2]);
  });

  it("is taken away by a colleague whose page had read it put back, though it was worked on since", async () => {
    const server = new StandInServer();
    const here = await personOpens(server);
    server.dropRoom(COLLEAGUE);
    takeTableAway(here);
    await until(startMs, 3_500);
    here.state.undo();
    await until(startMs, 7_000);
    const there = colleagueOpens(server);
    expect(tableOn(there)).toEqual([AS_OPENED]);
    await until(startMs, 7_500);
    workOnTable(here);
    await until(startMs, 11_000);
    expect(tableStored(server)).toEqual([WORKED_ON]);
    takeTableAway(there);
    await backInTheRoom(server);
    expectTable(here, there, server, null);
  });

  for (const meanwhile of [false, true]) {
    it(`goes when the person who put it back takes it away again, though that put-back was stored unheard${meanwhile ? " and a colleague saved something else since" : ""}`, async () => {
      const server = new StandInServer();
      const here = await open(server, ["answered", "dropped-after-commit"]);
      takeTableAway(here);
      await until(startMs, 3_500);
      here.state.undo();
      await until(startMs, 6_000);
      server.dropRoom(ME.userId);
      await until(startMs, 7_000);
      expect(tableStored(server)).toEqual([AS_OPENED]);
      takeTableAway(here);
      await until(startMs, 8_000);
      if (meanwhile) server.colleagueMoves(COLLEAGUE, THIRD, 7);
      await backInTheRoom(server);
      expect({ stored: tableStored(server), here: tableOn(here) }).toEqual({ stored: [], here: [] });
      expect(depthsAt(server, 3)).toEqual([meanwhile ? 7 : 1]);
      expectSettled(here, server);
    });
  }

  it("goes when the person takes it away again, their first removal having never reached the store and the put-back they made after that having been stored unheard with a mark of its own", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-before-commit", "dropped-after-commit"]);
    server.dropRoom(ME.userId);
    // Their removal never reaches the store. After that failure they put it back with Undo and move another table: that save
    // is stored, its answer lost, the table with it under the mark of their own put-back.
    takeTableAway(here);
    await until(startMs, 4_000);
    here.state.undo();
    await until(startMs, 4_200);
    here.move(FIRST, 4);
    await until(startMs, 8_000);
    expect({ stored: tableStored(server), first: depthsAt(server, 1), revision: server.revision })
      .toEqual({ stored: [AS_OPENED], first: [4], revision: START_REVISION + 1 });
    expect(tableMarked(server)).not.toEqual([null]);
    // A colleague who read that moves a third table, and the person takes the table away again: their save is refused, as
    // their page still holds the revision before both, and it reads the colleague's copy, which holds their own mark.
    server.colleagueMoves(COLLEAGUE, THIRD, 7);
    takeTableAway(here);
    await until(startMs, 12_000);
    await backInTheRoom(server);
    expect({ stored: tableStored(server), here: tableOn(here) }).toEqual({ stored: [], here: [] });
    expect({ first: depthsAt(server, 1), third: depthsAt(server, 3) }).toEqual({ first: [4], third: [7] });
    expectSettled(here, server);
  });

  it("stands once when the person's own removal of it was given up, somebody having put it back, and they then press Undo", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    takeTableAway(here);
    await until(startMs, 2_000);
    server.dropRoom(ME.userId);
    // That save (3 s) is stored and its answer lost. A colleague puts the table back, and two more saves are stored.
    await until(startMs, 5_000);
    expect(tableStored(server)).toEqual([]);
    server.commitAs(COLLEAGUE, (rows) => [...rows, { ...storedTable(SECOND, 2), metadata: { putBackAs: "0f3a9c21" } }]);
    server.colleagueMoves(COLLEAGUE, THIRD, 5);
    server.colleagueMoves(COLLEAGUE, FIRST, 4);
    server.restoreRoom(ME.userId);
    await until(startMs, 20_000);
    expect(tableOn(here)).toEqual([AS_OPENED]);
    here.state.undo();
    expect(tableOn(here)).toEqual([AS_OPENED]);
    await until(startMs, 45_000);
    expect(tableStored(server)).toEqual([AS_OPENED]);
    expect({ first: depthsAt(server, 1), third: depthsAt(server, 3) }).toEqual({ first: [4], third: [5] });
    expectSettled(here, server);
  });

  it("stands as the later save has it when two people each put it back and each changed it: one person's work, whole", async () => {
    const server = new StandInServer();
    const { here, there } = await apart(server);
    offline.add(COLLEAGUE);
    takeTableAway(here);
    workOnTable(there);
    await colleagueKeepsTheirs(there, 4_000, () => { server.dropRoom(ME.userId); });
    expect(tableStored(server)).toEqual([WORKED_ON]);
    await until(startMs, 6_000);
    here.state.undo();
    await until(startMs, 6_200);
    here.move(here.piecesAt(2)[0]?.id ?? "", 3);
    await backInTheRoom(server);
    expectTable(here, there, server, { depth: 3, note: "" });
  });

  it("stands as a colleague who chose to keep their version has it, over the person's work since they put it back: that is the colleague's choice", async () => {
    const server = new StandInServer();
    const { here, there } = await apart(server);
    offline.add(COLLEAGUE);
    takeTableAway(here);
    there.move(FIRST, 5);
    await until(startMs, 3_500);
    here.state.undo();
    await until(startMs, 3_700);
    workOnTable(here);
    await until(startMs, 7_000);
    expect(tableStored(server)).toEqual([WORKED_ON]);
    await colleagueKeepsTheirs(there, 7_500);
    await backInTheRoom(server);
    expectTable(here, there, server, AS_OPENED);
    expect(depthsAt(server, 1)).toEqual([5]);
  });

  it("is saved by nobody again once two people have each put it back and their saves have settled", async () => {
    const server = new StandInServer();
    const { here, there } = await apart(server);
    offline.add(COLLEAGUE);
    takeTableAway(here);
    takeTableAway(there);
    await until(startMs, 3_500);
    offline.delete(COLLEAGUE);
    expect(tableStored(server)).toEqual([]);
    // Each puts it back with Undo, not knowing of the other's, and both come back to the room, where saves go at its pace.
    await until(startMs, 4_000);
    here.state.undo();
    await until(startMs, 5_000);
    there.state.undo();
    await backInTheRoom(server);
    expectTable(here, there, server, AS_OPENED);
    const settled = { saves: server.counts.saves, revision: server.revision };
    await until(startMs, 180_000);
    expect({ saves: server.counts.saves, revision: server.revision }).toEqual(settled);
    expectTable(here, there, server, AS_OPENED);
  });
});

describe("a removal that gives way to a colleague's change", () => {
  // The person's page takes a table's removal back when a colleague has changed that table since (a put-back under a
  // mark the page does not know, or a change two or more revisions on from every save that carried the removal). A
  // removal undone in silence is its own kind of loss: the person is told, once, on the placement channel, by the name
  // the table has on their screen, so that they can remove it again knowingly.
  const SECOND_NAMED: configurations.PlacedObject = { ...storedTable(SECOND, 2), metadata: { displayLabel: "Table 2" } };
  const NAMED_ROWS = [storedTable(FIRST, 1), SECOND_NAMED, storedTable(THIRD, 3)];
  const GAVE_WAY_LINE = "Table 2 was not removed: a colleague changed it meanwhile, so it stands again.";
  let stopSaying: (() => void) | null = null;

  /** Every line the placement channel is given from now on, in order; a line already standing is not one of them. */
  function startSaying(): readonly string[] {
    const lines: string[] = [];
    let last = usePlacementNoticeStore.getState().notice?.id ?? 0;
    stopSaying = usePlacementNoticeStore.subscribe((state) => {
      if (state.notice === null || state.notice.id === last) return;
      last = state.notice.id;
      lines.push(state.notice.text);
    });
    return lines;
  }

  afterEach(() => {
    stopSaying?.();
    stopSaying = null;
  });

  function secondOn(desk: Planner): number[] {
    return desk.piecesAt(2).map((piece) => piece.positionZ);
  }

  function secondStored(server: StandInServer): number[] {
    return server.storedAt(2).map((row) => Number(row.positionZ));
  }

  it("is told to the person in the room, by the table's name, when a colleague put it back under a mark after the removal was stored unheard", async () => {
    const server = new StandInServer({ rows: NAMED_ROWS });
    const said = startSaying();
    const here = await open(server, ["dropped-after-commit"]);
    here.takeAway(SECOND);
    await until(startMs, 2_000);
    server.dropRoom(ME.userId);
    // That save (3 s) is stored and its answer lost. A colleague puts the table back, and two more saves are stored.
    await until(startMs, 5_000);
    expect(server.storedAt(2)).toEqual([]);
    server.commitAs(COLLEAGUE, (rows) => [...rows, { ...SECOND_NAMED, metadata: { displayLabel: "Table 2", putBackAs: "0f3a9c21" } }]);
    server.colleagueMoves(COLLEAGUE, THIRD, 5);
    server.colleagueMoves(COLLEAGUE, FIRST, 4);
    server.restoreRoom(ME.userId);
    await until(startMs, 20_000);
    expect(secondOn(here)).toEqual([1]);
    expect(said).toEqual([GAVE_WAY_LINE]);
    await until(startMs, 45_000);
    expect(secondStored(server)).toEqual([1]);
    expectSettled(here, server);
    expect(said).toEqual([GAVE_WAY_LINE]);
  });

  it("is told to the person in the room, by the table's name, when a colleague changed it two revisions on and the removal never reached the store", async () => {
    const server = new StandInServer({ rows: NAMED_ROWS });
    const said = startSaying();
    const here = await open(server, ["dropped-before-commit"]);
    server.dropRoom(ME.userId);
    here.takeAway(SECOND);
    await until(startMs, 5_000);
    server.colleagueMoves(COLLEAGUE, SECOND, 5);
    await until(startMs, 7_000);
    server.colleagueMoves(COLLEAGUE, FIRST, 4);
    expect(server.revision).toBe(START_REVISION + 2);
    server.restoreRoom(ME.userId);
    await until(startMs, 20_000);
    expect(secondOn(here)).toEqual([5]);
    expect(said).toEqual([GAVE_WAY_LINE]);
    await until(startMs, 45_000);
    expect(secondStored(server)).toEqual([5]);
    expectSettled(here, server);
    expect(said).toEqual([GAVE_WAY_LINE]);
  });

  it("is told to the person the room never admits, by the table's name, when their next save is refused and the page reads what a colleague changed", async () => {
    const server = new StandInServer({ rows: NAMED_ROWS });
    // As for a client with their own layout open: the room tells them nothing, and a refused save is how they hear.
    server.admits = (person) => person !== ME.userId;
    const said = startSaying();
    const here = await open(server, ["dropped-before-commit"]);
    here.takeAway(SECOND);
    await until(startMs, 5_000);
    server.colleagueMoves(COLLEAGUE, SECOND, 5);
    await until(startMs, 7_000);
    server.colleagueMoves(COLLEAGUE, FIRST, 4);
    expect(here.state.configRevision).toBe(START_REVISION);
    expect(said).toEqual([]);
    here.move(THIRD, 7);
    await until(startMs, 45_000);
    expect({ second: secondStored(server), third: depthsAt(server, 3) }).toEqual({ second: [5], third: [7] });
    expect(secondOn(here)).toEqual([5]);
    expect(said).toEqual([GAVE_WAY_LINE]);
    expectSettled(here, server);
  });

  it("is not told when one other save is all that came since: the removal stands", async () => {
    const server = new StandInServer({ rows: NAMED_ROWS });
    const said = startSaying();
    const here = await open(server, ["dropped-before-commit"]);
    server.dropRoom(ME.userId);
    here.takeAway(SECOND);
    await until(startMs, 5_000);
    server.colleagueMoves(COLLEAGUE, THIRD, 5);
    server.restoreRoom(ME.userId);
    await until(startMs, 45_000);
    expect({ stored: server.storedAt(2), here: here.piecesAt(2) }).toEqual({ stored: [], here: [] });
    expect(depthsAt(server, 3)).toEqual([5]);
    expectSettled(here, server);
    expect(said).toEqual([]);
  });

  it("is not told when two or more other saves came since and nobody changed that table: the removal stands", async () => {
    const server = new StandInServer({ rows: NAMED_ROWS });
    const said = startSaying();
    const here = await open(server, ["dropped-before-commit"]);
    server.dropRoom(ME.userId);
    here.takeAway(SECOND);
    await until(startMs, 5_000);
    server.colleagueMoves(COLLEAGUE, THIRD, 5);
    await until(startMs, 7_000);
    server.colleagueMoves(COLLEAGUE, FIRST, 4);
    server.restoreRoom(ME.userId);
    await until(startMs, 45_000);
    expect({ stored: server.storedAt(2), here: here.piecesAt(2) }).toEqual({ stored: [], here: [] });
    expect({ first: depthsAt(server, 1), third: depthsAt(server, 3) }).toEqual({ first: [4], third: [5] });
    expectSettled(here, server);
    expect(said).toEqual([]);
  });
});

describe("a table taken away and put back with Undo while a colleague is moving it", () => {
  const THERE = { userId: COLLEAGUE, name: "Planner There" };
  let colleaguePage: PlannerModules | null = null;
  let colleague: Planner | null = null;

  beforeAll(async () => { colleaguePage = await loadPlannerPage(); }, 180_000);

  afterEach(() => {
    colleague?.close();
    colleague = null;
  });

  const ways = [
    ["the removal stored and its answer lost", "dropped-after-commit", 0],
    ["the removal stored and answered after the colleague's move arrived", "answered", 600],
  ] as const;
  for (const [how, fate, slower] of ways) {
    it(`stands once, where the colleague left it (${how})`, async () => {
      const server = new StandInServer();
      server.slowerBy = (person) => (person === ME.userId ? slower : 0);
      const here = await open(server, [fate]);
      const page = colleaguePage;
      if (page === null) throw new Error("the colleague's page did not load");
      const there = new Planner(page, THERE, server);
      colleague = there;
      there.open();
      // The colleague takes hold of the second table, moves it, and holds it still.
      await until(startMs, 500);
      const token = there.state.beginHistoryGesture();
      if (token === null) throw new Error("the colleague took hold of the table");
      there.state.updateObject(SECOND, { positionZ: 3 });
      // The person takes it away; that save goes 0.4 s later, and the person puts the table back with Undo as it goes.
      await until(startMs, 700);
      here.takeAway(SECOND);
      await until(startMs, 1_150);
      here.state.undo();
      // The colleague moves it on, which reaches the person while the removal is out or its answer lost, and lets go.
      await until(startMs, 1_200);
      there.state.updateObject(SECOND, { positionZ: 4 });
      await until(startMs, 4_000);
      there.state.endHistoryGesture(token);
      await until(startMs, 45_000);
      expect(depthsAt(server, 2)).toEqual([4]);
      expectSettled(here, server);
      expectSettled(there, server);
    });
  }

  it("stands once, where the colleague left it, when the person puts it back with Undo after taking in their own stored removal", async () => {
    const server = new StandInServer();
    const here = await open(server, ["gateway-after-commit"]);
    const page = colleaguePage;
    if (page === null) throw new Error("the colleague's page did not load");
    const there = new Planner(page, THERE, server);
    colleague = there;
    there.open();
    await until(startMs, 500);
    const token = there.state.beginHistoryGesture();
    if (token === null) throw new Error("the colleague took hold of the table");
    there.state.updateObject(SECOND, { positionZ: 3 });
    // The person takes the table away; that save (1.1 s) is stored, a gateway loses its answer, and the live room gives
    // the person's page the stored copy. Then they put the table back with Undo.
    await until(startMs, 700);
    here.takeAway(SECOND);
    await until(startMs, 1_400);
    expect({ revision: here.state.configRevision, onScreen: here.piecesAt(2) }).toEqual({ revision: server.revision, onScreen: [] });
    here.state.undo();
    expect(here.piecesAt(2)).toHaveLength(1);
    await until(startMs, 1_500);
    there.state.updateObject(SECOND, { positionZ: 5 });
    await until(startMs, 3_000);
    there.state.endHistoryGesture(token);
    await until(startMs, 45_000);
    expect(depthsAt(server, 2)).toEqual([5]);
    expectSettled(here, server);
    expectSettled(there, server);
  });

  it("leaves the table to the colleague when the person drags another one on the page, which rebuilds every piece", async () => {
    const server = new StandInServer();
    // The person's removal takes long to reach the store: the colleague's save gets there first.
    server.slowerBy = (person) => (person === ME.userId ? 1_500 : 0);
    const here = await open(server);
    const page = colleaguePage;
    if (page === null) throw new Error("the colleague's page did not load");
    const there = new Planner(page, THERE, server);
    colleague = there;
    there.open();
    await until(startMs, 500);
    const token = there.state.beginHistoryGesture();
    if (token === null) throw new Error("the colleague took hold of the table");
    there.state.updateObject(SECOND, { positionZ: 3 });
    await until(startMs, 700);
    here.takeAway(SECOND);
    await until(startMs, 1_150);
    here.state.undo();
    // The colleague moves the table on, lets go, and their save is stored at once.
    await until(startMs, 1_200);
    there.state.updateObject(SECOND, { positionZ: 4 });
    await until(startMs, 1_300);
    there.state.endHistoryGesture(token);
    await until(startMs, 2_000);
    expect(depthsAt(server, 2)).toEqual([4]);
    // The person drags the third table, as the page does it: every piece comes back rebuilt, the table put back unchanged.
    here.moveThroughScene(THIRD, { positionZ: 2 });
    await until(startMs, 45_000);
    expect({ second: depthsAt(server, 2), third: depthsAt(server, 3) }).toEqual({ second: [4], third: [2] });
    expectSettled(here, server);
    expectSettled(there, server);
  });

  it("keeps the person's move of the table they put back, made after the colleague's change to it was stored", async () => {
    const server = new StandInServer();
    // The person's removal takes long to reach the store: the colleague's save gets there first.
    server.slowerBy = (person) => (person === ME.userId ? 1_500 : 0);
    const here = await open(server);
    const page = colleaguePage;
    if (page === null) throw new Error("the colleague's page did not load");
    const there = new Planner(page, THERE, server);
    colleague = there;
    there.open();
    await until(startMs, 500);
    const token = there.state.beginHistoryGesture();
    if (token === null) throw new Error("the colleague took hold of the table");
    there.state.updateObject(SECOND, { positionZ: 3 });
    // The person takes the table away; that save goes at 1.1 s and is out until 2.7 s. They put it back with Undo meanwhile.
    await until(startMs, 700);
    here.takeAway(SECOND);
    await until(startMs, 1_150);
    here.state.undo();
    // The colleague moves it on, lets go, and their save is stored at once.
    await until(startMs, 1_200);
    there.state.updateObject(SECOND, { positionZ: 4 });
    await until(startMs, 1_300);
    there.state.endHistoryGesture(token);
    await until(startMs, 2_000);
    expect(depthsAt(server, 2)).toEqual([4]);
    // Then the person moves the table they put back, before their page has read the colleague's save.
    const putBack = here.piecesAt(2).map((piece) => piece.id);
    expect(putBack).toHaveLength(1);
    here.move(putBack[0] ?? "", 5);
    await until(startMs, 45_000);
    expect(depthsAt(server, 2)).toEqual([5]);
    expectSettled(here, server);
    expectSettled(there, server);
  });
});

describe("a save the browser sent twice by itself", () => {
  for (const guest of [false, true]) {
    it(`keeps one table, and a second placed while the save was out, and asks nobody${guest ? " (a guest, whose refusal names nobody)" : ""}`, async () => {
      const server = new StandInServer({ guest });
      const here = await open(server, ["sent-twice-after-commit"]);
      here.place(ROUND_TABLE, 6);
      // The save goes at 3 s; while it is out, a second table.
      await until(startMs, 3_030);
      here.place(ROUND_TABLE, 8);
      await until(startMs, 20_000);
      expect(server.storedAt(6)).toHaveLength(1);
      expect(server.storedAt(8)).toHaveLength(1);
      expectSettled(here, server);
    });
  }
});

describe("what the person did after a save stored unheard", () => {
  it("stores a table moved since where it was moved to, once", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    const table = here.place(ROUND_TABLE, 6);
    await unheardThenBack(server, 12_000, () => { here.move(table, 4); });
    expect(depthsAt(server, 6)).toEqual([4]);
    expectSettled(here, server);
  });

  it("takes away on the server a table taken away since", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    const table = here.place(ROUND_TABLE, 6);
    await unheardThenBack(server, 12_000, () => { here.takeAway(table); });
    expect(server.storedAt(6)).toHaveLength(0);
    expectSettled(here, server);
  });

  it("undoes and redoes the placing across the lost answer, and the table stands once", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    here.place(ROUND_TABLE, 6);
    await until(startMs, 2_900);
    server.dropRoom(ME.userId);
    await until(startMs, 3_500);
    here.state.undo();
    await until(startMs, 10_000);
    expect(server.storedAt(6)).toHaveLength(0);
    here.state.redo();
    await until(startMs, 14_000);
    server.restoreRoom(ME.userId);
    await until(startMs, 50_000);
    expect(server.storedAt(6)).toHaveLength(1);
    expectSettled(here, server);
  });

  it("stores each piece once when two saves in a row go unanswered, the first stored and the second holding more", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit", "dropped-after-commit"]);
    here.place(ROUND_TABLE, 6);
    await unheardThenBack(server, 8_000, () => { here.place(ROUND_TABLE, 8); });
    expect(server.storedAt(6)).toHaveLength(1);
    expect(server.storedAt(8)).toHaveLength(1);
    expectSettled(here, server);
  });

  it("stores each piece once when the first save never reached the store and the second was stored unheard", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-before-commit", "dropped-after-commit"]);
    here.place(ROUND_TABLE, 6);
    await unheardThenBack(server, 8_000, () => { here.place(ROUND_TABLE, 8); });
    expect(server.storedAt(6)).toHaveLength(1);
    expect(server.storedAt(8)).toHaveLength(1);
    expectSettled(here, server);
  });

  it("keeps the words they finished on the one table", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    const table = here.place(ROUND_TABLE, 6);
    here.state.setObjectNotes(table, "Nut all");
    await unheardThenBack(server, 8_000, () => { here.state.setObjectNotes(table, "Nut allergy"); bridge.scheduleAutoSave(true); });
    expect(server.storedAt(6).map((row) => row.metadata?.notes)).toEqual(["Nut allergy"]);
    expectSettled(here, server);
  });
});

describe("a colleague's save between the lost answer and this planner's next read", () => {
  it("keeps the table once, and the colleague's move of another", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    here.place(ROUND_TABLE, 6);
    await unheardThenBack(server, 8_000, () => { server.colleagueMoves(COLLEAGUE, THIRD, 7); });
    expect(server.storedAt(6)).toHaveLength(1);
    expect(depthsAt(server, 3)).toEqual([7]);
    expectSettled(here, server);
  });

  it("leaves a table of the save where the colleague moved it, once", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    here.place(ROUND_TABLE, 6);
    await unheardThenBack(server, 8_000, () => {
      server.colleagueMoves(COLLEAGUE, server.storedAt(6)[0]?.id ?? "", 9);
    });
    expect(depthsAt(server, 6)).toEqual([9]);
    expectSettled(here, server);
  });

  it("leaves a table of the save the colleague removed removed, when another piece of the same save still stands", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    here.place(ROUND_TABLE, 6);
    here.place(ROUND_TABLE, 8);
    await unheardThenBack(server, 8_000, () => {
      server.colleagueRemoves(COLLEAGUE, server.storedAt(6)[0]?.id ?? "");
    });
    expect(server.storedAt(6)).toHaveLength(0);
    expect(server.storedAt(8)).toHaveLength(1);
    expectSettled(here, server);
  });

  it("brings back the one table of a save the colleague removed before this planner read: what cannot be told apart", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    here.place(ROUND_TABLE, 6);
    await unheardThenBack(server, 8_000, () => {
      server.colleagueRemoves(COLLEAGUE, server.storedAt(6)[0]?.id ?? "");
    });
    // Nothing in the copy says the save landed: the table goes again, once.
    expect(server.storedAt(6)).toHaveLength(1);
    expectSettled(here, server);
  });
});

describe("a table a colleague picks up and puts back in the live room while the person's save goes unanswered", () => {
  const THERE = { userId: COLLEAGUE, name: "Planner There" };
  let colleaguePage: PlannerModules | null = null;
  let colleague: Planner | null = null;

  beforeAll(async () => { colleaguePage = await loadPlannerPage(); }, 180_000);

  afterEach(() => {
    colleague?.close();
    colleague = null;
  });

  it("stays where the person's stored move put it when their next save meets that move", async () => {
    // Each save reaches the room 3 s after it is stored, so the person's next save goes before the room's read.
    const server = new StandInServer({ timing: { ...QUICK, announceMs: 3_000 } });
    const here = await open(server, ["gateway-after-commit"]);
    // The move is stored at 3 s, and a gateway answers it with a failure.
    here.move(SECOND, 4);
    await until(startMs, 3_500);
    expect(depthsAt(server, 2)).toEqual([4]);
    const page = colleaguePage;
    if (page === null) throw new Error("the colleague's page did not load");
    const there = new Planner(page, THERE, server);
    colleague = there;
    there.open();
    await until(startMs, 4_000);
    // The colleague picks the table up and puts it back where it is stored: the person's screen gives it to them.
    const token = there.state.beginHistoryGesture();
    there.state.updateObject(SECOND, { positionZ: 6 });
    await until(startMs, 4_100);
    there.state.updateObject(SECOND, { positionZ: 4 });
    if (token !== null) there.state.endHistoryGesture(token);
    await until(startMs, 5_000);
    expect(here.state.objects.find((piece) => piece.id === SECOND)?.positionZ).toBe(1);
    // The person goes on; that save is refused, and the copy it reads is their own stored move, its answer lost.
    here.move(THIRD, 2);
    await until(startMs, 40_000);
    expect(depthsAt(server, 2)).toEqual([4]);
    expect(depthsAt(server, 3)).toEqual([2]);
    expectSettled(here, server);
    expectSettled(there, server);
  });
});

describe("a colleague's table on the spot a person's table, never stored, has left", () => {
  type Since = "moved it on" | "took it away" | "undid the placing";
  /** The person's save is refused by a gateway at 3.06 s; at 3.2 s they act on their table; at 3.3 s the colleague saves one on the spot. */
  async function left(since: Since, roomUp: boolean, second: boolean): Promise<{ readonly server: StandInServer; readonly here: Planner }> {
    const server = new StandInServer();
    const here = await open(server, ["unavailable"]);
    const table = here.place(ROUND_TABLE, 6);
    await until(startMs, 2_900);
    if (!roomUp) server.dropRoom(ME.userId);
    await until(startMs, 3_200);
    if (since === "moved it on") here.move(table, 4);
    else if (since === "took it away") here.takeAway(table);
    else here.state.undo();
    await until(startMs, 3_300);
    server.commitAs(COLLEAGUE, (rows) => [...rows, storedTable(THEIRS, 6)]);
    if (second) server.colleagueMoves(COLLEAGUE, FIRST, 7);
    await until(startMs, 5_000);
    if (!roomUp) server.restoreRoom(ME.userId);
    await until(startMs, 40_000);
    return { server, here };
  }

  for (const roomUp of [true, false]) {
    for (const second of [false, true]) {
      const when = `${roomUp ? "in the room" : "with the person's room down"}${second ? ", the colleague saving again" : ""}`;
      it(`leaves the colleague's table where they put it and the person's where they moved it (${when})`, async () => {
        const { server, here } = await left("moved it on", roomUp, second);
        expect(depthsAt(server, 6)).toEqual([1, 4]);
        expect(server.rows.some((row) => row.id === THEIRS)).toBe(true);
        expectSettled(here, server);
      });
      it(`leaves the colleague's table when the person took theirs away (${when})`, async () => {
        const { server, here } = await left("took it away", roomUp, second);
        expect(server.storedAt(6).map((row) => row.id)).toEqual([THEIRS]);
        expectSettled(here, server);
      });
    }
  }

  it("leaves the colleague's table when the person undid their placing", async () => {
    const { server, here } = await left("undid the placing", true, false);
    expect(server.storedAt(6).map((row) => row.id)).toEqual([THEIRS]);
    expectSettled(here, server);
  });

  it("keeps all the person's work of a save that never landed beside the colleague's identical table: two people's tables stay two", async () => {
    const server = new StandInServer();
    const here = await open(server, ["unavailable"]);
    here.place(ROUND_TABLE, 6);
    here.place(ROUND_TABLE, 8);
    here.place(ROUND_TABLE, 10);
    here.move(FIRST, 5);
    here.takeAway(SECOND);
    await until(startMs, 3_300);
    server.commitAs(COLLEAGUE, (rows) => [...rows, storedTable(THEIRS, 6)]);
    await until(startMs, 40_000);
    expect(depthsAt(server, 6)).toEqual([1, 1]);
    expect(server.storedAt(8)).toHaveLength(1);
    expect(server.storedAt(10)).toHaveLength(1);
    expect(depthsAt(server, 1)).toEqual([5]);
    expect(server.storedAt(2)).toHaveLength(0);
    expectSettled(here, server);
  });
});

describe("what a person put back after a save stored unheard", () => {
  it("keeps a table taken away and put back by Undo, the next save meeting the stored one", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    here.takeAway(SECOND);
    await unheardThenBack(server, 12_000, () => { here.state.undo(); });
    expect(server.storedAt(2)).toHaveLength(1);
    expectSettled(here, server);
  });

  it("keeps a table taken away and put back by Undo, the room coming back first", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    here.takeAway(SECOND);
    await unheardThenBack(server, 3_700, () => { here.state.undo(); });
    expect(server.storedAt(2)).toHaveLength(1);
    expectSettled(here, server);
  });

  it("leaves removed a table taken away and put back while a save was out, which a colleague then removed", async () => {
    const server = new StandInServer();
    server.slowerBy = (person) => (person === ME.userId ? 2_000 : 0);
    const here = await open(server);
    here.move(THIRD, 2);
    // The save goes at 3 s and lands at about 5 s; meanwhile the table is taken away and put back.
    await until(startMs, 3_500);
    here.takeAway(SECOND);
    await until(startMs, 3_600);
    here.state.undo();
    await until(startMs, 5_500);
    server.colleagueRemoves(COLLEAGUE, SECOND);
    await until(startMs, 30_000);
    expect(server.storedAt(2)).toHaveLength(0);
    expect(depthsAt(server, 3)).toEqual([2]);
    expectSettled(here, server);
  });

  it("puts back with Undo a table whose taking away was stored unheard, after the page has taken in the stored copy", async () => {
    const server = new StandInServer();
    const here = await open(server, ["gateway-after-commit"]);
    here.takeAway(SECOND);
    // The save (3 s) is stored and a gateway loses its answer; the live room then gives the page the stored copy.
    await until(startMs, 4_000);
    expect(server.storedAt(2)).toEqual([]);
    expect({ revision: here.state.configRevision, onScreen: here.piecesAt(2) }).toEqual({ revision: server.revision, onScreen: [] });
    here.state.undo();
    expect(here.piecesAt(2)).toHaveLength(1);
    await until(startMs, 30_000);
    expect(server.storedAt(2).map((row) => row.id)).toEqual([SECOND]);
    expectSettled(here, server);
  });

  it("leaves a table put back with Undo where a colleague moved it after the save that stored it again went unanswered", async () => {
    const server = new StandInServer();
    const here = await open(server, ["answered", "dropped-after-commit"]);
    here.takeAway(SECOND);
    // The taking away is stored and answered at 3 s; at 5 s the person's link drops and they put the table back.
    await until(startMs, 5_000);
    expect(server.storedAt(2)).toEqual([]);
    server.dropRoom(ME.userId);
    here.state.undo();
    // That save (8 s) stores the table again under its own id, and its answer is lost; then a colleague moves the table.
    await until(startMs, 9_000);
    expect(server.rows.filter((row) => row.id === SECOND).map((row) => Number(row.positionZ))).toEqual([1]);
    server.colleagueMoves(COLLEAGUE, SECOND, 9);
    await until(startMs, 12_000);
    server.restoreRoom(ME.userId);
    await until(startMs, 45_000);
    expect(depthsAt(server, 2)).toEqual([9]);
    expectSettled(here, server);
  });

  for (const colleague of [false, true]) {
    it(`keeps a table moved back to where it stood${colleague ? ", a colleague having saved something else meanwhile" : ""}`, async () => {
      const server = new StandInServer();
      const here = await open(server, ["dropped-after-commit"]);
      here.move(FIRST, 5);
      await unheardThenBack(server, 4_000, () => {
        here.state.undo();
        if (colleague) server.colleagueMoves(COLLEAGUE, THIRD, 7);
      });
      expect(depthsAt(server, 1)).toEqual([1]);
      if (colleague) expect(depthsAt(server, 3)).toEqual([7]);
      expectSettled(here, server);
    });
  }
});

describe("a person's later change on a table stored unheard, which a colleague dressed meanwhile", () => {
  /** The stored rows at x 6 as the same few seconds leave them, the save's answer lost or heard. */
  async function dressedMeanwhile(fate: SaveFate, before: (table: string) => void, since: (table: string) => void): Promise<unknown> {
    const server = new StandInServer();
    const here = await open(server, [fate]);
    const table = here.place(ROUND_TABLE, 6);
    before(table);
    await unheardThenBack(server, 5_000, () => {
      since(here.page.store.currentPieceId(table));
      bridge.scheduleAutoSave(true);
      server.colleagueDresses(COLLEAGUE, server.storedAt(6)[0]?.id ?? "", { displayLabel: "Top table" });
    });
    expectSettled(here, server);
    return server.storedAt(6).map((row) => ({ ...row, id: "", metadata: row.metadata }));
  }

  const changes: readonly (readonly [string, (table: string) => void, (table: string) => void])[] = [
    ["words finished", (table) => { planner?.state.setObjectNotes(table, "Nut all"); }, (table) => { planner?.state.setObjectNotes(table, "Nut allergy"); }],
    ["a note taken off", (table) => { planner?.state.setObjectNotes(table, "Wrong table"); }, (table) => { planner?.state.setObjectNotes(table, ""); }],
    ["a centrepiece taken off", (table) => { planner?.state.setObjectDressing(table, { centerpiece: "Candles" }); }, (table) => { planner?.state.setObjectDressing(table, { centerpiece: null }); }],
  ];

  for (const [what, before, since] of changes) {
    it(`ends as it would have had the answer come, one table (${what})`, async () => {
      const heard = await dressedMeanwhile("answered", before, since);
      planner?.close();
      localStorage.clear();
      const lost = await dressedMeanwhile("dropped-after-commit", before, since);
      expect(lost).toEqual(heard);
      expect(lost).toHaveLength(1);
    });
  }
});

describe("everything that names a piece follows it to its row", () => {
  it("moves the selection to the row", async () => {
    const server = new StandInServer();
    const here = await open(server, ["sent-twice-after-commit"]);
    const table = here.place(ROUND_TABLE, 6);
    here.page.selection.useSelectionStore.getState().select(table);
    await until(startMs, 20_000);
    const row = server.storedAt(6)[0]?.id ?? "";
    expect([...here.page.selection.useSelectionStore.getState().selectedIds]).toEqual([row]);
  });

  it("tells the words being typed for the piece where it went", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    const table = here.place(ROUND_TABLE, 6);
    await until(startMs, 20_000);
    expect(here.page.store.currentPieceId(table)).toBe(server.storedAt(6)[0]?.id);
  });

  it("tells the live room the piece's id, so a colleague's screen follows it", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    const table = here.place(ROUND_TABLE, 6);
    await until(startMs, 20_000);
    expect(server.told.filter((one) => one.by === ME.userId).flatMap((one) => one.ids)).toContainEqual([table, server.storedAt(6)[0]?.id]);
  });

  it("gives a drag held while the copy is read the row's id, so the rest of the drag moves the row", async () => {
    const server = new StandInServer();
    const here = await open(server, ["sent-twice-after-commit"]);
    const table = here.place(ROUND_TABLE, 6);
    // The save goes at 3 s; the person takes hold of the table while it is out.
    await until(startMs, 3_010);
    const token = here.state.beginHistoryGesture();
    if (token === null) throw new Error("the gesture began");
    here.state.updateObject(table, { positionZ: 2 });
    await until(startMs, 3_400);
    const row = server.storedAt(6)[0]?.id ?? "";
    expect(here.state.historyGestureIdMap(token)?.get(table)).toBe(row);
    here.state.updateObject(row, { positionZ: 3 });
    here.state.endHistoryGesture(token);
    await until(startMs, 20_000);
    expect(depthsAt(server, 6)).toEqual([3]);
    expectSettled(here, server);
  });
});

describe("a page put away or reloaded", () => {
  it("keeps one table when the save sent as the page hid was stored and the page then reloaded", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    const leaving = bridge.watchPlannerPageLeave();
    try {
      here.place(ROUND_TABLE, 6);
      await until(startMs, 1_000);
      server.dropRoom(ME.userId);
      setVisibility("hidden");
      await until(startMs, 1_020);
      expect(server.counts.saves).toBe(1);
      await until(startMs, 30_000);
      setVisibility("visible");
      server.restoreRoom(ME.userId);
      const reopening = here.reopen();
      await until(startMs, 31_000);
      await reopening;
      await until(startMs, 70_000);
    } finally {
      leaving();
      setVisibility("visible");
    }
    expect(server.storedAt(6)).toHaveLength(1);
    expectSettled(here, server);
  });

  it("keeps a move made after a save that reaches the store only once the page has reloaded: the identities kept on the device prove nothing", async () => {
    const server = new StandInServer();
    // The first save takes two seconds longer to reach the store; the rest go as usual.
    let first = true;
    server.slowerBy = () => {
      const longer = first ? 2_000 : 0;
      first = false;
      return longer;
    };
    const here = await open(server);
    const table = here.place(ROUND_TABLE, 6, 5);
    // That save goes at 3 s and is stored at about 5 s; meanwhile the table is moved and the page reloads, its link down.
    await until(startMs, 3_500);
    here.move(table, 1);
    await until(startMs, 4_000);
    server.dropRoom(ME.userId);
    const reopening = here.reopen();
    await until(startMs, 4_500);
    await reopening;
    // The reloaded page sends the moved table at about 7 s, and is refused for the placing stored meanwhile.
    await until(startMs, 12_000);
    server.restoreRoom(ME.userId);
    await until(startMs, 45_000);
    expect(depthsAt(server, 6)).toEqual([1]);
    expectSettled(here, server);
  });

  it("places nothing twice when the page reloads with more done since the save stored unheard", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit", "dropped-before-commit"]);
    here.place(ROUND_TABLE, 6);
    await until(startMs, 2_900);
    server.dropRoom(ME.userId);
    await until(startMs, 3_500);
    here.place(ROUND_TABLE, 8);
    await until(startMs, 8_000);
    server.restoreRoom(ME.userId);
    const reopening = here.reopen();
    await until(startMs, 12_000);
    await reopening;
    // The work kept here is a revision behind: the person is asked, as before, and keeps theirs.
    const keeping = here.state.saveConflict === null ? Promise.resolve(true) : here.state.keepMine(true);
    await until(startMs, 16_000);
    await keeping;
    await until(startMs, 40_000);
    expect(server.storedAt(6)).toHaveLength(1);
    expect(server.storedAt(8)).toHaveLength(1);
    expectSettled(here, server);
  });

  it("keeps the work on this device when a reload cannot read the layout, and the next reload brings it back and stores it once", async () => {
    const server = new StandInServer();
    const here = await open(server);
    here.place(ROUND_TABLE, 6);
    here.move(FIRST, 4);
    // The link drops as the page reloads, before the autosave: the read is refused, and the page shows no layout.
    await until(startMs, 1_000);
    server.dropRoom(ME.userId);
    server.readFails = () => true;
    const failing = here.reopen();
    await until(startMs, 2_000);
    await failing;
    expect({ open: here.state.configId, failed: here.state.error !== null }).toEqual({ open: null, failed: true });
    await until(startMs, 10_000);
    expect(server.counts.saves).toBe(0);
    // Once the link is back the person reloads again: the work kept here comes back, as one step, and is saved.
    server.readFails = () => false;
    server.restoreRoom(ME.userId);
    const reopening = here.reopen();
    await until(startMs, 11_000);
    await reopening;
    expect(here.state.restoredFromDevice?.changes).toBe(2);
    await until(startMs, 40_000);
    expect(server.storedAt(6)).toHaveLength(1);
    expect(depthsAt(server, 1)).toEqual([4]);
    expectSettled(here, server);
  });
});

describe("a piece answered on this page is a row like any other", () => {
  /** A table placed and answered; then the person's change to it, whose save a gateway refuses, nothing stored; then a colleague saves something else. */
  async function changedAfterItsAnswer(guest: boolean, change: (row: string, here: Planner) => void): Promise<{ readonly server: StandInServer; readonly here: Planner; readonly row: string }> {
    const server = new StandInServer({ guest });
    const here = await open(server, ["answered", "unavailable"]);
    const table = here.place(ROUND_TABLE, 6);
    await until(startMs, 5_000);
    const row = here.page.store.currentPieceId(table);
    change(row, here);
    here.page.bridge.scheduleAutoSave(!guest);
    await until(startMs, 9_000);
    server.colleagueMoves(COLLEAGUE, THIRD, 7);
    if (guest) here.page.bridge.scheduleAutoSave(false);
    return { server, here, row };
  }

  it("keeps the person's move of it after one refused save and a colleague's", async () => {
    const { server, here } = await changedAfterItsAnswer(false, (row, page) => { page.state.updateObject(row, { positionZ: 4 }); });
    await until(startMs, 40_000);
    expect(depthsAt(server, 6)).toEqual([4]);
    expect(depthsAt(server, 3)).toEqual([7]);
    expectSettled(here, server);
  });

  it("keeps the words written on it after one refused save and a colleague's", async () => {
    const { server, here } = await changedAfterItsAnswer(false, (row, page) => { page.state.setObjectNotes(row, "Nut allergy"); });
    await until(startMs, 40_000);
    expect(server.storedAt(6).map((row) => row.metadata?.notes)).toEqual(["Nut allergy"]);
    expectSettled(here, server);
  });

  it("keeps a guest's words on it, unchanged on screen while they are asked, and stored when they keep their version", async () => {
    const { server, here, row } = await changedAfterItsAnswer(true, (id, page) => { page.state.setObjectNotes(id, "Nut allergy"); });
    await until(startMs, 14_000);
    expect(here.state.saveConflict).not.toBeNull();
    expect(here.state.objects.find((piece) => piece.id === row)?.notes).toBe("Nut allergy");
    const keeping = here.state.keepMine(false);
    await until(startMs, 18_000);
    await keeping;
    await until(startMs, 40_000);
    expect(server.storedAt(6).map((stored) => stored.metadata?.notes)).toEqual(["Nut allergy"]);
    expectSettled(here, server);
  });

  it("keeps everything else of a save made after a table answered here was taken away and put back with Undo on a bad link", async () => {
    const server = new StandInServer();
    const here = await open(server, ["answered", "dropped-before-commit", "dropped-before-commit"]);
    const table = here.place(ROUND_TABLE, 6);
    await until(startMs, 5_000);
    server.dropRoom(ME.userId);
    // The table, answered at about 3 s, is taken away; that save (8 s) never arrives.
    here.takeAway(here.page.store.currentPieceId(table));
    await until(startMs, 8_500);
    here.state.undo();
    here.place(ROUND_TABLE, 8);
    here.move(THIRD, 2);
    // That save (11.5 s) never arrives either; a colleague saves something; the room comes back.
    await until(startMs, 12_000);
    server.colleagueMoves(COLLEAGUE, FIRST, 7);
    await until(startMs, 13_000);
    server.restoreRoom(ME.userId);
    await until(startMs, 45_000);
    expect(server.storedAt(6)).toHaveLength(1);
    expect(server.storedAt(8)).toHaveLength(1);
    expect(depthsAt(server, 3)).toEqual([2]);
    expect(depthsAt(server, 1)).toEqual([7]);
    expectSettled(here, server);
  });

  it("keeps the person's place for a table their two unanswered saves carried, when they keep their version over a colleague's move", async () => {
    const server = new StandInServer({ guest: true });
    const here = await open(server, ["dropped-after-commit", "dropped-before-commit"]);
    here.place(ROUND_TABLE, 6);
    // The first save (3 s) is stored and its answer lost; the second (6.5 s) never arrives.
    await until(startMs, 3_500);
    here.place(ROUND_TABLE, 8);
    await until(startMs, 7_000);
    server.colleagueMoves(COLLEAGUE, server.storedAt(6)[0]?.id ?? "", 9);
    here.page.bridge.scheduleAutoSave(false);
    await until(startMs, 11_000);
    // Asked which version to keep; nothing has changed on screen meanwhile.
    expect(here.state.saveConflict).not.toBeNull();
    expect(here.piecesAt(6).map((piece) => piece.positionZ)).toEqual([1]);
    const keeping = here.state.keepMine(false);
    await until(startMs, 14_000);
    await keeping;
    await until(startMs, 40_000);
    expect(depthsAt(server, 6)).toEqual([1]);
    expect(server.storedAt(8)).toHaveLength(1);
    expectSettled(here, server);
  });
});

describe("a guest, who is never in the room", () => {
  it("is not asked to choose between their own save stored unheard and what they did since", async () => {
    const server = new StandInServer({ guest: true });
    const here = await open(server, ["dropped-after-commit"]);
    here.place(ROUND_TABLE, 6);
    await until(startMs, 4_000);
    here.place(ROUND_TABLE, 8);
    await until(startMs, 20_000);
    expect(server.storedAt(6)).toHaveLength(1);
    expect(server.storedAt(8)).toHaveLength(1);
    expectSettled(here, server);
  });
});

describe("the stand-in for the API", () => {
  /** A save of one table sent straight to the stand-in, by the names given: its status and code. */
  async function sentStraight(server: StandInServer, expectedRevision: number, names: { readonly id?: string; readonly newId?: string }): Promise<{ readonly status: number; readonly code: unknown }> {
    const answering = server.fetch(`/configurations/${CONFIG}/objects/batch`, {
      method: "POST",
      headers: { Authorization: `Bearer ${ME.userId}` },
      body: JSON.stringify({
        expectedRevision,
        objects: [{ ...names, assetDefinitionId: ROUND_TABLE, positionX: 6, positionY: 0, positionZ: 1, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, sortOrder: 0 }],
      }),
    });
    await vi.advanceTimersByTimeAsync(1_000);
    const answer = await answering;
    const body: unknown = await answer.json();
    return { status: answer.status, code: typeof body === "object" && body !== null && "code" in body ? body.code : null };
  }

  it("refuses a piece named both ways, or by a name that is not a uuid, before it reads the revision, as the API does", async () => {
    const server = new StandInServer();
    const malformed = { status: 400, code: "VALIDATION_ERROR" };
    expect(await sentStraight(server, START_REVISION - 1, { id: FIRST, newId: THEIRS })).toEqual(malformed);
    expect(await sentStraight(server, START_REVISION - 1, { newId: "local-1" })).toEqual(malformed);
    expect(await sentStraight(server, START_REVISION, { newId: "local-1" })).toEqual(malformed);
    expect(await sentStraight(server, START_REVISION, { id: "first-table" })).toEqual(malformed);
    expect({ revision: server.revision, rows: server.rows.length }).toEqual({ revision: START_REVISION, rows: 3 });
  });
});

describe("an API from before identities", () => {
  it("still saves, the new page sending what it ignores", async () => {
    const server = new StandInServer({ knowsIdentities: false });
    const here = await open(server);
    here.place(ROUND_TABLE, 6);
    await until(startMs, 20_000);
    expect(server.storedAt(6)).toHaveLength(1);
    expectSettled(here, server);
  });
});
