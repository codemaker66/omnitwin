import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as authBridge from "../../../api/auth-bridge.js";
import * as configurations from "../../../api/configurations.js";
import * as bridge from "../../../components/editor/EditorBridge.js";
import * as actionLog from "../../../stores/action-log-store.js";
import * as auth from "../../../stores/auth-store.js";
import * as store from "../../../stores/editor-store.js";
import * as liveStore from "../../../stores/layout-live-store.js";
import * as selection from "../../../stores/selection-store.js";
import * as live from "../live-client.js";
import * as liveDocument from "../live-document.js";
import {
  BANQUET_CHAIR, FIRST, Planner, ROUND_TABLE, SECOND, StandInServer, THIRD, storedTable, until,
  type PlannerModules, type SaveFate,
} from "./stand-in-layout.js";

// ---------------------------------------------------------------------------
// A save that was stored but whose answer never reached the planner, as a
// person meets it: the table placed, the connection blinking, the phone put
// away, a gateway giving up after the commit, the browser sending the save
// twice. However the answer is lost, what the save placed is stored once,
// nothing the person did is lost or undone, and what the screen shows is what
// is stored. Each case ends with nothing left to save.
// ---------------------------------------------------------------------------

vi.mock("../../../api/spaces.js", () => ({
  getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))),
}));

const PAGE: PlannerModules = { store, bridge, live, liveDocument, liveStore, selection, actionLog, authBridge, auth, configurations };
const ME = { userId: "planner-here", name: "Planner Here" };
const COLLEAGUE = "planner-there";
const COLLEAGUES_TABLE = "00000000-0000-4000-8000-000000000777";

let planner: Planner | null = null;
let startMs = 0;

/** Opens the layout in the room; each save ends as the next fate says, then as answered. */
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

/** Nothing waits to be saved, and the screen shows what is stored. */
function expectSettled(seen: Planner, server: StandInServer): void {
  expect(seen.differencesFromStored()).toEqual([]);
  expect(seen.state.configRevision).toBe(server.revision);
  expect({ dirty: seen.state.isDirty, saving: seen.state.isSaving, asked: seen.state.saveConflict !== null })
    .toEqual({ dirty: false, saving: false, asked: false });
}

function setVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

/** The depths of the stored rows standing at this x, in order. */
function depthsAt(server: StandInServer, positionX: number): number[] {
  return server.storedAt(positionX).map((row) => Number(row.positionZ)).sort((a, b) => a - b);
}

beforeEach(() => { vi.useFakeTimers(); });

afterEach(async () => {
  planner?.close();
  planner = null;
  await vi.advanceTimersByTimeAsync(1_000);
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a save stored while its answer was lost", () => {
  it("keeps one table when the connection blinked as the save that placed it was answered", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    here.place(ROUND_TABLE, 6);
    // The autosave goes at 3 s and is stored at 3.06 s; the room drops just before.
    await until(startMs, 3_040);
    server.dropRoom(ME.userId);
    await until(startMs, 4_000);
    server.restoreRoom(ME.userId);
    await until(startMs, 20_000);
    expect(server.storedAt(6)).toHaveLength(1);
    expect(server.rows).toHaveLength(4);
    expectSettled(here, server);
  });

  it("keeps one of each piece of a room filled in one go", async () => {
    const server = new StandInServer();
    const here = await open(server, ["gateway-after-commit"]);
    for (let table = 0; table < 6; table += 1) {
      here.place(ROUND_TABLE, 10 + table * 3, 5);
      for (let chair = 0; chair < 4; chair += 1) here.place(BANQUET_CHAIR, 10 + table * 3 + 0.5 * (chair + 1), 5 + (chair % 2));
    }
    await until(startMs, 20_000);
    expect(server.rows).toHaveLength(3 + 30);
    for (let table = 0; table < 6; table += 1) {
      expect(server.storedAt(10 + table * 3)).toHaveLength(1);
      for (let chair = 0; chair < 4; chair += 1) expect(server.storedAt(10 + table * 3 + 0.5 * (chair + 1))).toHaveLength(1);
    }
    expectSettled(here, server);
  });

  it.each<SaveFate>(["dropped-after-commit", "gateway-after-commit", "cut-off-after-commit", "misshapen-after-commit"])(
    "keeps one table when the answer to the save that stored it is lost this way: %s",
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

  it("keeps two identical tables placed in one spot as two", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    here.place(ROUND_TABLE, 6);
    here.place(ROUND_TABLE, 6);
    await until(startMs, 20_000);
    expect(server.storedAt(6)).toHaveLength(2);
    expect(server.rows).toHaveLength(5);
    expectSettled(here, server);
  });
});

describe("a save the browser sent twice by itself", () => {
  it("keeps one table, and the second placed while the save was out, when the second copy is refused naming this person", async () => {
    const server = new StandInServer();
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

  it("keeps one table for a guest, whose refusal names nobody, and asks them nothing", async () => {
    const server = new StandInServer({ guest: true });
    const here = await open(server, ["sent-twice-after-commit"]);
    here.place(ROUND_TABLE, 6);
    await until(startMs, 3_030);
    here.place(ROUND_TABLE, 8);
    await until(startMs, 20_000);
    expect(server.storedAt(6)).toHaveLength(1);
    expect(server.storedAt(8)).toHaveLength(1);
    expectSettled(here, server);
  });
});

describe("what the person did after the save that went unanswered", () => {
  it("stores a table placed, stored unheard and then moved once, where it was moved to", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    const table = here.place(ROUND_TABLE, 6);
    // No news of the commit reaches the page: the next save meets it.
    await until(startMs, 2_900);
    server.dropRoom(ME.userId);
    await until(startMs, 3_500);
    here.move(table, 4);
    await until(startMs, 12_000);
    server.restoreRoom(ME.userId);
    await until(startMs, 40_000);
    expect(depthsAt(server, 6)).toEqual([4]);
    expectSettled(here, server);
  });

  it("takes away on the server a table placed, stored unheard and then taken away", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    const table = here.place(ROUND_TABLE, 6);
    await until(startMs, 2_900);
    server.dropRoom(ME.userId);
    await until(startMs, 3_500);
    here.takeAway(table);
    await until(startMs, 12_000);
    server.restoreRoom(ME.userId);
    await until(startMs, 40_000);
    expect(server.storedAt(6)).toHaveLength(0);
    expect(server.rows).toHaveLength(3);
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
    expect(server.storedAt(6)).toHaveLength(1);
    here.state.undo();
    await until(startMs, 18_000);
    expect(server.storedAt(6)).toHaveLength(0);
    here.state.redo();
    await until(startMs, 22_000);
    server.restoreRoom(ME.userId);
    await until(startMs, 50_000);
    expect(server.storedAt(6)).toHaveLength(1);
    expectSettled(here, server);
  });

  it("undoes the placing after its answer was taken from the copy, and redoes it, the table standing once", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    here.place(ROUND_TABLE, 6);
    await until(startMs, 10_000);
    expect(server.storedAt(6)).toHaveLength(1);
    here.state.undo();
    await until(startMs, 20_000);
    expect(server.storedAt(6)).toHaveLength(0);
    here.state.redo();
    await until(startMs, 30_000);
    expect(server.storedAt(6)).toHaveLength(1);
    expectSettled(here, server);
  });

  it("stores each piece once when two saves in a row go unanswered, the first stored and the second holding more", async () => {
    const server = new StandInServer();
    // The second meets the first's revision, and the answer that says so is lost too.
    const here = await open(server, ["dropped-after-commit", "dropped-after-commit"]);
    here.place(ROUND_TABLE, 6);
    await until(startMs, 2_900);
    server.dropRoom(ME.userId);
    await until(startMs, 3_500);
    here.place(ROUND_TABLE, 8);
    await until(startMs, 8_000);
    server.restoreRoom(ME.userId);
    await until(startMs, 40_000);
    expect(server.storedAt(6)).toHaveLength(1);
    expect(server.storedAt(8)).toHaveLength(1);
    expectSettled(here, server);
  });

  it("stores each piece once when two saves in a row go unanswered, the first stored, and the next read comes after a colleague's save", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit", "dropped-after-commit"]);
    here.place(ROUND_TABLE, 6);
    await until(startMs, 2_900);
    server.dropRoom(ME.userId);
    await until(startMs, 3_500);
    here.place(ROUND_TABLE, 8);
    await until(startMs, 7_000);
    server.colleagueMoves(COLLEAGUE, THIRD, 7);
    await until(startMs, 8_000);
    server.restoreRoom(ME.userId);
    await until(startMs, 40_000);
    expect(server.storedAt(6)).toHaveLength(1);
    expect(server.storedAt(8)).toHaveLength(1);
    expect(server.rows.find((row) => row.id === THIRD)?.positionZ).toBe("7.000");
    expectSettled(here, server);
  });

  it("finds a table moved between two unanswered saves, the first stored, as the first sent it, and keeps the later move", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit", "dropped-after-commit"]);
    const table = here.place(ROUND_TABLE, 6);
    await until(startMs, 2_900);
    server.dropRoom(ME.userId);
    await until(startMs, 3_500);
    here.move(table, 4);
    await until(startMs, 7_000);
    server.colleagueMoves(COLLEAGUE, THIRD, 7);
    await until(startMs, 8_000);
    server.restoreRoom(ME.userId);
    await until(startMs, 40_000);
    expect(depthsAt(server, 6)).toEqual([4]);
    expectSettled(here, server);
  });

  it("stores each piece once when two saves in a row go unanswered, the first never stored and the second stored", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-before-commit", "dropped-after-commit"]);
    here.place(ROUND_TABLE, 6);
    await until(startMs, 2_900);
    server.dropRoom(ME.userId);
    await until(startMs, 3_500);
    here.place(ROUND_TABLE, 8);
    await until(startMs, 8_000);
    server.restoreRoom(ME.userId);
    await until(startMs, 40_000);
    expect(server.storedAt(6)).toHaveLength(1);
    expect(server.storedAt(8)).toHaveLength(1);
    expectSettled(here, server);
  });
});

describe("a colleague's save between the lost answer and the planner's next read", () => {
  it("keeps one table, and the colleague's move of another", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    here.place(ROUND_TABLE, 6);
    await until(startMs, 2_900);
    server.dropRoom(ME.userId);
    await until(startMs, 4_000);
    server.colleagueMoves(COLLEAGUE, THIRD, 7);
    await until(startMs, 5_000);
    server.restoreRoom(ME.userId);
    await until(startMs, 40_000);
    expect(server.storedAt(6)).toHaveLength(1);
    expect(server.rows.find((row) => row.id === THIRD)?.positionZ).toBe("7.000");
    expectSettled(here, server);
  });

  it("shows a piece of the save that the colleague moved before this planner read at both places, and the rest of the save once", async () => {
    // What cannot be told apart: the person sees two tables, one where they put
    // it and one where the colleague moved it, and can take one away.
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    here.place(ROUND_TABLE, 6);
    here.place(ROUND_TABLE, 8);
    await until(startMs, 2_900);
    server.dropRoom(ME.userId);
    await until(startMs, 4_000);
    server.colleagueMoves(COLLEAGUE, server.storedAt(6)[0]?.id ?? "", 5);
    await until(startMs, 5_000);
    server.restoreRoom(ME.userId);
    await until(startMs, 40_000);
    expect(depthsAt(server, 6)).toEqual([1, 5]);
    expect(server.storedAt(8)).toHaveLength(1);
    expectSettled(here, server);
  });

  it("brings back a piece of the save that the colleague removed before this planner read, and keeps the rest of the save once", async () => {
    // What cannot be told apart: the table the colleague took away stands again where the person put it.
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    here.place(ROUND_TABLE, 6);
    here.place(ROUND_TABLE, 8);
    await until(startMs, 2_900);
    server.dropRoom(ME.userId);
    await until(startMs, 4_000);
    server.colleagueRemoves(COLLEAGUE, server.storedAt(6)[0]?.id ?? "");
    await until(startMs, 5_000);
    server.restoreRoom(ME.userId);
    await until(startMs, 40_000);
    expect(server.storedAt(6)).toHaveLength(1);
    expect(server.storedAt(8)).toHaveLength(1);
    expectSettled(here, server);
  });

  it.each<SaveFate>(["unavailable", "dropped-before-commit"])(
    "places the table once when its save never reached the store (%s)",
    async (fate) => {
      const server = new StandInServer();
      const here = await open(server, [fate]);
      here.place(ROUND_TABLE, 6);
      await until(startMs, 4_000);
      server.colleagueMoves(COLLEAGUE, THIRD, 7);
      await until(startMs, 20_000);
      expect(server.storedAt(6)).toHaveLength(1);
      expect(server.rows.find((row) => row.id === THIRD)?.positionZ).toBe("7.000");
      expectSettled(here, server);
    },
  );

  it("places the table once when its save never reached the store and two saves of a colleague's came before the next read", async () => {
    const server = new StandInServer();
    const here = await open(server, ["unavailable"]);
    here.place(ROUND_TABLE, 6);
    await until(startMs, 4_000);
    // Both are stored before the read their first announcement asks for: it reads the second.
    server.colleagueMoves(COLLEAGUE, THIRD, 7);
    server.colleagueRemoves(COLLEAGUE, THIRD);
    await until(startMs, 20_000);
    expect(server.storedAt(6)).toHaveLength(1);
    expect(server.rows.find((row) => row.id === THIRD)).toBeUndefined();
    expectSettled(here, server);
  });
});

describe("a colleague's identical table on a spot of the person's unanswered save", () => {
  it("keeps all of the person's work of a save that never landed: three tables, a move and a removal", async () => {
    const server = new StandInServer();
    // The save never reaches the store, and no answer says so.
    const here = await open(server, ["unavailable"]);
    here.place(ROUND_TABLE, 6);
    here.place(ROUND_TABLE, 8);
    here.place(ROUND_TABLE, 10);
    here.move(FIRST, 4);
    here.takeAway(SECOND);
    await until(startMs, 2_900);
    server.dropRoom(ME.userId);
    // On the colleague's screen the first table was only a drawing, gone by now: they put one there, then save something else.
    await until(startMs, 4_000);
    server.commitAs(COLLEAGUE, (rows) => [...rows, storedTable(COLLEAGUES_TABLE, 6)]);
    await until(startMs, 4_100);
    server.colleagueMoves(COLLEAGUE, THIRD, 7);
    await until(startMs, 5_000);
    server.restoreRoom(ME.userId);
    await until(startMs, 40_000);
    // One table stands on the shared spot; both of the person's other tables, their move and their removal are there.
    expect(server.storedAt(6)).toHaveLength(1);
    expect(server.storedAt(8)).toHaveLength(1);
    expect(server.storedAt(10)).toHaveLength(1);
    expect(server.rows.find((row) => row.id === FIRST)?.positionZ).toBe("4.000");
    expect(server.rows.find((row) => row.id === SECOND)).toBeUndefined();
    expect(server.rows.find((row) => row.id === THIRD)?.positionZ).toBe("7.000");
    expectSettled(here, server);
  });

  it("takes a colleague's identical table one revision on, saved with something else, for the person's, so one stands on the spot", async () => {
    const server = new StandInServer();
    const here = await open(server, ["unavailable"]);
    here.place(ROUND_TABLE, 6);
    await until(startMs, 4_000);
    server.commitAs(COLLEAGUE, (rows) => [
      ...rows.map((row) => (row.id === THIRD ? { ...row, positionZ: "7.000" } : row)),
      storedTable(COLLEAGUES_TABLE, 6),
    ]);
    await until(startMs, 20_000);
    expect(server.storedAt(6).map((row) => row.id)).toEqual([COLLEAGUES_TABLE]);
    expect(server.rows.find((row) => row.id === THIRD)?.positionZ).toBe("7.000");
    expectSettled(here, server);
  });
});

describe("a stored table a colleague dressed where it stands before the person read again", () => {
  /** The person's table, stored by a save whose answer was lost, then dressed by a colleague while the person cannot read. */
  async function dressedBeforeRead(dressing: Parameters<StandInServer["colleagueDresses"]>[2], since: (here: Planner, table: string) => void): Promise<{ readonly here: Planner; readonly server: StandInServer }> {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    const table = here.place(ROUND_TABLE, 6);
    await until(startMs, 2_900);
    server.dropRoom(ME.userId);
    await until(startMs, 3_500);
    since(here, table);
    await until(startMs, 4_000);
    server.colleagueDresses(COLLEAGUE, server.storedAt(6)[0]?.id ?? "", dressing);
    await until(startMs, 9_000);
    server.restoreRoom(ME.userId);
    await until(startMs, 40_000);
    return { here, server };
  }

  it("stands once, with the colleague's label", async () => {
    const { here, server } = await dressedBeforeRead({ displayLabel: "Top table" }, () => undefined);
    expect(server.storedAt(6).map((row) => row.metadata?.displayLabel)).toEqual(["Top table"]);
    expectSettled(here, server);
  });

  it("stands once, with the colleague's cloth and the person's note", async () => {
    const { here, server } = await dressedBeforeRead({ clothed: true, clothStyle: "white" }, (person, table) => {
      person.state.setObjectNotes(table, "Nut allergy");
    });
    expect(server.storedAt(6).map((row) => [row.metadata?.clothStyle, row.metadata?.notes])).toEqual([["white", "Nut allergy"]]);
    expectSettled(here, server);
  });

  it("stands once, with both people's notes, the stored one first", async () => {
    const { here, server } = await dressedBeforeRead({ notes: "Vegan" }, (person, table) => {
      person.state.setObjectNotes(table, "Nut allergy");
    });
    expect(server.storedAt(6).map((row) => row.metadata?.notes)).toEqual(["Vegan\nNut allergy"]);
    expectSettled(here, server);
  });

  it("stands once where the person moved it since, with the colleague's cloth", async () => {
    const { here, server } = await dressedBeforeRead({ clothed: true, clothStyle: "white" }, (person, table) => {
      person.move(table, 4);
    });
    expect(server.storedAt(6).map((row) => [Number(row.positionZ), row.metadata?.clothStyle])).toEqual([[4, "white"]]);
    expectSettled(here, server);
  });
});

describe("a phone put away within the autosave's three seconds", () => {
  it("keeps one table when the save sent as the page hid was stored and its answer never came", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    const leaving = bridge.watchPlannerPageLeave();
    try {
      here.place(ROUND_TABLE, 6);
      await until(startMs, 1_000);
      // Another app comes forward: the page hides, its work goes at once, and the phone lets the room go.
      server.dropRoom(ME.userId);
      setVisibility("hidden");
      await until(startMs, 1_020);
      expect(server.counts.saves).toBe(1);
      await until(startMs, 30_000);
      setVisibility("visible");
      server.restoreRoom(ME.userId);
      await until(startMs, 70_000);
    } finally {
      leaving();
      setVisibility("visible");
    }
    expect(server.storedAt(6)).toHaveLength(1);
    expect(server.rows).toHaveLength(4);
    expectSettled(here, server);
  });
});

describe("a guest, who is never in the room", () => {
  it("is not asked to choose between their own unanswered save and what they did since", async () => {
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
