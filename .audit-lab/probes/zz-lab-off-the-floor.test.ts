import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as authBridge from "../../../api/auth-bridge.js";
import * as configurations from "../../../api/configurations.js";
import type { BatchObjectInput } from "../../../api/configurations.js";
import * as bridge from "../../../components/editor/EditorBridge.js";
import * as actionLog from "../../../stores/action-log-store.js";
import * as auth from "../../../stores/auth-store.js";
import * as store from "../../../stores/editor-store.js";
import * as liveStore from "../../../stores/layout-live-store.js";
import * as selection from "../../../stores/selection-store.js";
import * as live from "../live-client.js";
import * as liveDocument from "../live-document.js";
import {
  FIRST, Planner, ROUND_TABLE, SECOND, START_REVISION, StandInServer, THIRD, loadPlannerPage, oneSpotTwice, until,
  type PlannerModules,
} from "./stand-in-layout.js";

// ---------------------------------------------------------------------------
// Audit lab: a table let go past the room's wall, as a long mouse drag can
// leave one. The API refuses whole every save that would store a piece off the
// room's floor (422), after it has read the revision, as the save routes do.
// The person's work stays on their page and says why it is not saved; a
// colleague's change still arrives; and once the person takes the table back
// onto the floor, one save stores everything once, the new table under the
// identity it was first sent with.
// ---------------------------------------------------------------------------

vi.mock("../../../api/spaces.js", () => ({
  getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))),
}));

const PAGE: PlannerModules = { store, bridge, live, liveDocument, liveStore, selection, actionLog, authBridge, auth, configurations };
const ME = { userId: "planner-here", name: "Planner Here" };
const THERE = { userId: "planner-there", name: "Planner There" };
/** The room's floor, as the hall's outline bounds it: 21 m along, 10 m across, about its centre. */
const HALF_LENGTH = 10.5;
const HALF_DEPTH = 5;
const OFF_THE_FLOOR = "One or more placements fall outside the space's floor plan.";

interface Floor {
  /** Each save refused for a piece off the floor, as it was sent. */
  readonly refused: (readonly BatchObjectInput[])[];
  readonly fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}

/**
 * The stand-in's API with the save routes' floor rule: a save made at the revision the layout holds, carrying a piece
 * whose centre is off the floor, is refused whole and stores nothing. A save at an older revision meets the revision
 * first, as it does on the API.
 */
function withFloor(server: StandInServer): Floor {
  const refused: (readonly BatchObjectInput[])[] = [];
  const fetchWithFloor = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(href, "http://stand-in.invalid").pathname;
    if ((init?.method ?? "GET") === "POST" && /\/configurations\/[^/]+\/objects\/batch$/u.test(path) && typeof init?.body === "string") {
      const body = JSON.parse(init.body) as { readonly expectedRevision: number; readonly objects: readonly BatchObjectInput[] };
      const invalid = body.objects.flatMap((object, index) => (
        Math.abs(object.positionX) > HALF_LENGTH + 0.001 || Math.abs(object.positionZ) > HALF_DEPTH + 0.001
          ? [{ index, positionX: object.positionX, positionZ: object.positionZ }]
          : []));
      if (body.expectedRevision === server.revision && invalid.length > 0) {
        refused.push(body.objects);
        await new Promise((resolve) => { setTimeout(resolve, server.timing.commitMs); });
        const answer = { error: OFF_THE_FLOOR, code: "PLACEMENT_OUT_OF_BOUNDS", details: { invalid } };
        return { ok: false, status: 422, json: () => Promise.resolve(answer), headers: new Headers() } as Response;
      }
    }
    return server.fetch(input, init);
  };
  return { refused, fetch: fetchWithFloor };
}

/** Nothing waits to be saved, nobody is asked, and the screen shows what is stored. */
function expectSettled(seen: Planner, server: StandInServer): void {
  expect(seen.differencesFromStored()).toEqual([]);
  expect(seen.state.configRevision).toBe(server.revision);
  expect({ dirty: seen.state.isDirty, saving: seen.state.isSaving, asked: seen.state.saveConflict !== null, line: seen.state.saveError })
    .toEqual({ dirty: false, saving: false, asked: false, line: null });
}

let here: Planner | null = null;
let there: Planner | null = null;
let colleaguePage: PlannerModules | null = null;

beforeAll(async () => { colleaguePage = await loadPlannerPage(); }, 180_000);

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
});

afterEach(async () => {
  here?.close();
  here = null;
  there?.close();
  there = null;
  await vi.advanceTimersByTimeAsync(1_000);
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a table let go past the room's wall", () => {
  it("is refused with the work kept while a colleague's change arrives, and once taken back everything is stored once", async () => {
    const server = new StandInServer();
    const floor = withFloor(server);
    vi.stubGlobal("fetch", floor.fetch);
    const person = new Planner(PAGE, ME, server);
    here = person;
    person.open();
    const page = colleaguePage;
    if (page === null) throw new Error("the colleague's page did not load");
    const colleague = new Planner(page, THERE, server);
    there = colleague;
    colleague.open();
    await vi.advanceTimersByTimeAsync(3_000);
    const startMs = Date.now();

    // The person places a table, then drags the first one past the wall and lets go of it there.
    const placed = person.place(ROUND_TABLE, 6);
    person.moveThroughScene(FIRST, { positionX: 11 });
    await until(startMs, 5_000);
    // The save is refused whole: nothing is stored, and all of the work stays on the page, which says why.
    expect(floor.refused.length).toBeGreaterThanOrEqual(1);
    expect({ revision: server.revision, commits: server.commits.length }).toEqual({ revision: START_REVISION, commits: 0 });
    expect({
      first: person.state.objects.find((object) => object.id === FIRST)?.positionX,
      placed: person.state.objects.filter((object) => object.id === placed).map((object) => object.positionX),
      dirty: person.state.isDirty,
      saving: person.state.isSaving,
      line: person.state.saveError,
      code: person.state.saveErrorCode,
    }).toEqual({ first: 11, placed: [6], dirty: true, saving: false, line: OFF_THE_FLOOR, code: "PLACEMENT_OUT_OF_BOUNDS" });
    const sentFirst = (floor.refused[0] ?? []).flatMap((input) => (input.id === undefined && input.newId !== undefined ? [input.newId] : []));
    expect(sentFirst).toHaveLength(1);

    // A colleague moves the second table: it is stored, and reaches the person's page, which keeps their work on it.
    colleague.move(SECOND, 4);
    await until(startMs, 15_000);
    expect(server.commits.map((commit) => commit.by)).toEqual([THERE.userId]);
    expect({
      revision: person.state.configRevision,
      second: person.state.objects.find((object) => object.id === SECOND)?.positionZ,
      first: person.state.objects.find((object) => object.id === FIRST)?.positionX,
      placed: person.state.objects.filter((object) => object.id === placed).map((object) => object.positionX),
      dirty: person.state.isDirty,
      twice: oneSpotTwice(person.shown()),
    }).toEqual({ revision: server.revision, second: 4, first: 11, placed: [6], dirty: true, twice: [] });

    // The person takes the table back onto the floor. One save of theirs stores it all: the new table once, under the
    // identity its first save carried; the colleague's move stands.
    person.moveThroughScene(FIRST, { positionX: 9 });
    await until(startMs, 60_000);
    const mine = server.commits.filter((commit) => commit.by === ME.userId);
    expect(mine.map((commit) => commit.placed)).toEqual([sentFirst]);
    const rows = server.rows.map((row) => `${row.id} ${Number(row.positionX).toFixed(3)} ${Number(row.positionZ).toFixed(3)}`).sort();
    expect(rows).toEqual([
      `${FIRST} 9.000 1.000`, `${SECOND} 2.000 4.000`, `${THIRD} 3.000 1.000`, `${sentFirst[0] ?? "?"} 6.000 1.000`,
    ].sort());
    expect(server.namedTwice).toEqual([]);
    expectSettled(person, server);
    expectSettled(colleague, server);
  });
});
