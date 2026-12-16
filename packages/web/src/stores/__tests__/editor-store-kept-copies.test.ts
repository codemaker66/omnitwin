import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import * as configApi from "../../api/configurations.js";
import type { PlacedObject } from "../../api/configurations.js";
import { persistAnonymousPlannerDraft, signedInPlannerDraftKey } from "../../lib/anonymous-planner-draft.js";
import { useAuthStore, type AuthUser } from "../auth-store.js";
import { placedObjectToEditor, setEditorAutosaveRequester, useEditorStore, type EditorObject } from "../editor-store.js";

// ---------------------------------------------------------------------------
// One person, one layout, two tabs, while saves fail. In the first they move
// the stage and close it: its work is kept on this device, and they are told
// so. In the second they add chairs. Opened again, the stage move and the
// chairs both come back, each as an undo step of its own, the older first.
// Each tab's copy used to be written under the one key, so the second tab's
// first change wrote over the first tab's, and only the chairs came back.
// The real draft storage, history and change summary run; only the network
// and Web Locks are replaced.
// ---------------------------------------------------------------------------

vi.mock("../../api/configurations.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/configurations.js")>();
  return { ...actual, getConfig: vi.fn(), getPublicConfig: vi.fn(), authBatchSave: vi.fn(), publicBatchSave: vi.fn() };
});

vi.mock("../../api/spaces.js", () => ({
  getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))),
}));

vi.mock("../../api/action-log.js", () => ({
  postActionBatch: vi.fn(() => Promise.resolve({ accepted: 0, duplicates: 0 })),
}));

const CONFIG = "00000000-0000-4000-8000-00000000c0f1";
const SPACE = "00000000-0000-4000-8000-000000000051";
const VENUE = "00000000-0000-4000-8000-0000000000a1";
const STAGE_ASSET = "9a6c1f3e-0000-4000-8000-0000000000aa";
const CHAIR_ASSET = "9a6c1f3e-0000-4000-8000-0000000000ab";
const STAGE = "00000000-0000-4000-8000-000000000001";
const TABLE = "00000000-0000-4000-8000-000000000002";
const RESTORED = "Restore changes kept on this device";

const ME: AuthUser = { id: "user-planner", email: "", role: "planner", platformRole: "none", venueId: VENUE, name: "Planner" };
const DRAFT_KEY = signedInPlannerDraftKey(ME.id, CONFIG);

function wire(id: string, positionX: number): PlacedObject {
  return {
    id, configurationId: CONFIG, assetDefinitionId: STAGE_ASSET,
    positionX: String(positionX), positionY: "0", positionZ: "1",
    rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0, metadata: null,
  };
}

const BASE_WIRE = [wire(STAGE, 1), wire(TABLE, 5)];
const BASE = BASE_WIRE.map((row) => placedObjectToEditor(row));

function moved(id: string, positionX: number): EditorObject {
  return { ...(BASE.find((object) => object.id === id) as EditorObject), positionX };
}

function chair(id: string, positionX: number): EditorObject {
  return { ...(BASE[0] as EditorObject), id, assetDefinitionId: CHAIR_ASSET, positionX, positionZ: 3 };
}

function serverConfig(revision: number, objects: readonly PlacedObject[]): configApi.Configuration {
  return { id: CONFIG, spaceId: SPACE, venueId: VENUE, userId: ME.id, name: "Spring dinner", isPublicPreview: false, revision, objects: [...objects] };
}

/** A tab's unsaved work, kept on this device as that tab writes it. */
function keptBy(page: string, objects: readonly EditorObject[], revision = 2): boolean {
  return persistAnonymousPlannerDraft({
    configId: CONFIG, spaceId: SPACE, venueId: VENUE, configRevision: revision, isPublicPreview: false,
    objects, baseObjects: BASE, isDirty: true, ownerUserId: ME.id, writerPageId: page,
  });
}

/** Web Locks as the browser reports them: these planner pages are open. */
function openPages(pageIds: readonly string[]): void {
  Object.defineProperty(window.navigator, "locks", {
    configurable: true,
    value: {
      query: () => Promise.resolve({ held: pageIds.map((id) => ({ name: `venviewer:planner-page:${id}`, mode: "exclusive" })), pending: [] }),
      request: () => Promise.resolve(undefined),
    },
  });
}

function store() {
  return useEditorStore.getState();
}

function at(id: string): number | undefined {
  return store().objects.find((object) => object.id === id)?.positionX;
}

function chairsAt(): number[] {
  return store().objects.filter((object) => object.assetDefinitionId === CHAIR_ASSET).map((object) => object.positionX).sort((a, b) => a - b);
}

function copiesOnDevice(): { key: string; writer: unknown }[] {
  return Object.keys(localStorage).filter((key) => key === DRAFT_KEY || key.startsWith(`${DRAFT_KEY}:`)).sort().map((key) => {
    const kept: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    return { key, writer: typeof kept === "object" && kept !== null ? Reflect.get(kept, "writerPageId") : undefined };
  });
}

/**
 * Every write to this device's storage refused, as a full storage refuses it,
 * until the case ends. A spy on `setItem` is not undone by vi.restoreAllMocks
 * here: it restores by deleting the stand-in from the storage, and the test
 * window's storage (happy-dom's, a proxy) deletes only stored items, so the
 * spy stayed and refused every later write in this file. The stand-in is put
 * in and taken out by defining the property, which that storage does honour.
 */
function storageFullForThisCase(): void {
  const storage = window.localStorage;
  const original: unknown = Reflect.get(storage, "setItem");
  const refuse = (): never => { throw new DOMException("full", "QuotaExceededError"); };
  Object.defineProperty(storage, "setItem", { configurable: true, writable: true, value: refuse });
  onTestFinished(() => {
    Object.defineProperty(storage, "setItem", { configurable: true, writable: true, value: original });
  });
}

const requestedSaves = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-16T18:00:00.000Z"));
  localStorage.clear();
  useAuthStore.getState().setUser(ME);
  store().reset();
  requestedSaves.mockReset();
  setEditorAutosaveRequester(requestedSaves);
  vi.mocked(configApi.getConfig).mockReset();
});

afterEach(() => {
  setEditorAutosaveRequester(null);
  Reflect.deleteProperty(window.navigator, "locks");
  useAuthStore.getState().setUser(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("two tabs of one layout, while saves fail", () => {
  it("brings back the stage one tab moved and the chairs the other added, each as an undo step, the older first", async () => {
    // The first tab moves the stage, and closes.
    expect(keptBy("page-first", [moved(STAGE, 9), moved(TABLE, 5)])).toBe(true);
    // The second tab adds two chairs, and closes.
    vi.setSystemTime(new Date("2026-12-16T18:05:00.000Z"));
    expect(keptBy("page-second", [moved(STAGE, 1), moved(TABLE, 5), chair("local-1", 3), chair("local-2", 4)])).toBe(true);
    openPages([]);
    vi.mocked(configApi.getConfig).mockResolvedValueOnce(serverConfig(2, BASE_WIRE));

    await store().loadConfiguration(CONFIG, true);
    expect(at(STAGE)).toBe(9);
    expect(chairsAt()).toEqual([3, 4]);
    expect(store()).toMatchObject({ isDirty: true, saveConflict: null, keptOnDevice: true, configRevision: 2 });
    expect(store().restoredFromDevice?.changes).toBe(3);
    expect(store().history.past.map((step) => step.label)).toEqual([RESTORED, RESTORED]);
    expect(requestedSaves).toHaveBeenCalledTimes(1);
    // This page keeps both tabs' work now, in the place of the copy it brought back, and theirs are gone.
    expect(copiesOnDevice().map((copy) => copy.key)).toEqual([DRAFT_KEY]);
    expect(copiesOnDevice()[0]?.writer).not.toBe("page-first");

    // Undo takes back the newer tab's chairs first, then the stage.
    store().undo();
    expect(chairsAt()).toEqual([]);
    expect(at(STAGE)).toBe(9);
    store().undo();
    expect(at(STAGE)).toBe(1);
  });

  it("lets the later tab's change stand where both moved one piece, and Undo goes back to the other's", async () => {
    keptBy("page-first", [moved(STAGE, 7), moved(TABLE, 5)]);
    vi.setSystemTime(new Date("2026-12-16T18:05:00.000Z"));
    keptBy("page-second", [moved(STAGE, 8), moved(TABLE, 6)]);
    openPages([]);
    vi.mocked(configApi.getConfig).mockResolvedValueOnce(serverConfig(2, BASE_WIRE));

    await store().loadConfiguration(CONFIG, true);
    expect([at(STAGE), at(TABLE)]).toEqual([8, 6]);
    store().undo();
    expect([at(STAGE), at(TABLE)]).toEqual([7, 5]);
  });

  it("leaves a tab that is still open its own work, and brings back the one that has gone", async () => {
    keptBy("page-gone", [moved(STAGE, 9), moved(TABLE, 5)]);
    vi.setSystemTime(new Date("2026-12-16T18:05:00.000Z"));
    keptBy("page-open", [moved(STAGE, 1), moved(TABLE, 5), chair("local-1", 3)]);
    openPages(["page-open"]);
    vi.mocked(configApi.getConfig).mockResolvedValueOnce(serverConfig(2, BASE_WIRE));

    await store().loadConfiguration(CONFIG, true);
    expect(at(STAGE)).toBe(9);
    expect(chairsAt()).toEqual([]);
    expect(store().history.past).toHaveLength(1);
    // The open tab's copy is where it was.
    expect(copiesOnDevice().map((copy) => copy.writer)).toContain("page-open");
  });

  it("leaves the copies it brought back where they are while it cannot keep its own", async () => {
    keptBy("page-first", [moved(STAGE, 9), moved(TABLE, 5)]);
    vi.setSystemTime(new Date("2026-12-16T18:05:00.000Z"));
    keptBy("page-second", [moved(STAGE, 1), moved(TABLE, 5), chair("local-1", 3)]);
    openPages([]);
    vi.mocked(configApi.getConfig).mockResolvedValueOnce(serverConfig(2, BASE_WIRE));
    storageFullForThisCase();

    await store().loadConfiguration(CONFIG, true);
    expect(at(STAGE)).toBe(9);
    expect(chairsAt()).toEqual([3]);
    expect(store().keptOnDevice).toBe(false);
    expect(copiesOnDevice().map((copy) => copy.writer)).toEqual(["page-first", "page-second"]);
  });
});

/** A tab's unsaved work, edited from `base` at `revision`, kept on this device as that tab writes it. */
function keptOver(page: string, objects: readonly EditorObject[], revision: number, base: readonly EditorObject[], notesIncluded = false): boolean {
  return persistAnonymousPlannerDraft({
    configId: CONFIG, spaceId: SPACE, venueId: VENUE, configRevision: revision, isPublicPreview: false,
    objects, baseObjects: base, isDirty: true, ownerUserId: ME.id, writerPageId: page, notesIncluded,
  });
}

function withTableAt(objects: readonly EditorObject[], positionX: number): EditorObject[] {
  return objects.map((object) => (object.id === TABLE ? { ...object, positionX } : object));
}

// Two tabs' copies were put together on the older one's starting point, and
// kept only if they changed something from there. Together they can come back
// to it: then both were forgotten, though each tab had said its work was kept.
describe("tabs that worked on two versions of one layout", () => {
  // Revision 3: someone else moved the table to 7. Revision 4: to 9.
  const NEWER_WIRE = [wire(STAGE, 1), wire(TABLE, 7)];
  const NEWER = NEWER_WIRE.map((row) => placedObjectToEditor(row));
  const NEWEST_WIRE = [wire(STAGE, 1), wire(TABLE, 9)];

  it("brings back copies that together come back to where the newest of them started, as the question, and forgets neither", async () => {
    // A tab on revision 3 moves the table from 7 to 6; its saves fail, and it goes.
    expect(keptOver("page-on-three", withTableAt(NEWER, 6), 3, NEWER)).toBe(true);
    // A tab still on revision 2 moves it from 5 to 7; its saves fail, and it goes too.
    vi.setSystemTime(new Date("2026-12-16T18:05:00.000Z"));
    expect(keptOver("page-on-two", withTableAt(BASE, 7), 2, BASE)).toBe(true);
    openPages([]);
    vi.mocked(configApi.getConfig).mockResolvedValueOnce(serverConfig(4, NEWEST_WIRE));

    await store().loadConfiguration(CONFIG, true);
    expect(at(TABLE)).toBe(7);
    expect(store().saveConflict?.currentRevision).toBe(4);
    expect(store()).toMatchObject({ isDirty: true, keptOnDevice: true });
    // The work is this page's to keep now, in one copy that holds both.
    expect(copiesOnDevice().map((copy) => copy.key)).toEqual([DRAFT_KEY]);
    // Each tab moved the table: one change, though the two together end where the newer version began.
    expect(store().restoredFromDevice?.changes).toBe(1);
  });

  // One tab's own save took the table away (revision 4), and the tab then put
  // a new table on its spot; its next saves failed. Another tab, still on
  // revision 3, added a chair. Put together on the older version, the table
  // came back in the work brought back and stood beside the new one.
  it("builds on the newest version a copy was made on: a table a save took away stays away beside the new one on its spot", async () => {
    const WITHOUT_TABLE_WIRE = [wire(STAGE, 1)];
    const WITHOUT_TABLE = WITHOUT_TABLE_WIRE.map((row) => placedObjectToEditor(row));
    // A tab on revision 3 adds a chair; its saves fail, and it goes.
    expect(keptOver("page-on-three", [...BASE, chair("local-1", 3)], 3, BASE)).toBe(true);
    // A tab on revision 4 puts a new table where the old one stood; its saves fail, and it goes.
    vi.setSystemTime(new Date("2026-12-16T18:05:00.000Z"));
    expect(keptOver("page-on-four", [...WITHOUT_TABLE, { ...moved(TABLE, 5), id: "local-2" }], 4, WITHOUT_TABLE)).toBe(true);
    openPages([]);
    vi.mocked(configApi.getConfig).mockResolvedValueOnce(serverConfig(4, WITHOUT_TABLE_WIRE));

    await store().loadConfiguration(CONFIG, true);
    expect(store().objects.filter((object) => object.positionX === 5).map((object) => object.id)).toEqual(["local-2"]);
    expect(chairsAt()).toEqual([3]);
    // The chair was added on an older version, but nothing it changed has changed since: nobody is asked.
    expect(store().saveConflict).toBeNull();
    expect(store().isDirty).toBe(true);
  });

  // A tab still on revision 2 adds a chair; someone else moves the table at
  // revision 3; a tab on revision 3 moves the stage. Put together, the whole was
  // a question that compared the newer version with itself and named nothing.
  it("brings back a tab's work from an older version beside a newer tab's with no question when the server changed nothing it changed", async () => {
    expect(keptOver("page-on-two", [...BASE, chair("local-1", 3)], 2, BASE)).toBe(true);
    vi.setSystemTime(new Date("2026-12-16T18:05:00.000Z"));
    expect(keptOver("page-on-three", [moved(STAGE, 9), moved(TABLE, 7)], 3, NEWER)).toBe(true);
    openPages([]);
    vi.mocked(configApi.getConfig).mockResolvedValueOnce(serverConfig(3, NEWER_WIRE));

    await store().loadConfiguration(CONFIG, true);
    expect(store().saveConflict).toBeNull();
    expect([at(STAGE), at(TABLE)]).toEqual([9, 7]);
    expect(chairsAt()).toEqual([3]);
    expect(store().isDirty).toBe(true);
  });

  // A tab on revision 2 dresses the table; that save never lands; it then moves
  // the table, and goes. Read as a save that had landed, its copy counted the
  // dressing as a newer change on the server, and the whole was a question.
  it("brings back with no question a tab's change from an older version whose save never landed, beside a newer tab's", async () => {
    const dressed = { ...moved(TABLE, 5), centerpiece: "Candles" };
    expect(persistAnonymousPlannerDraft({
      configId: CONFIG, spaceId: SPACE, venueId: VENUE, configRevision: 2, isPublicPreview: false,
      objects: [moved(STAGE, 1), { ...dressed, positionX: 6 }], baseObjects: BASE, isDirty: true, ownerUserId: ME.id,
      writerPageId: "page-on-two", sentAs: [dressed],
    })).toBe(true);
    // Someone moved the stage to 4 at revision 3; a tab on revision 3 adds a chair, and goes.
    vi.setSystemTime(new Date("2026-12-16T18:05:00.000Z"));
    const STAGE_MOVED_WIRE = [wire(STAGE, 4), wire(TABLE, 5)];
    const stageMoved = STAGE_MOVED_WIRE.map((row) => placedObjectToEditor(row));
    expect(keptOver("page-on-three", [...stageMoved, chair("local-1", 3)], 3, stageMoved)).toBe(true);
    openPages([]);
    vi.mocked(configApi.getConfig).mockResolvedValueOnce(serverConfig(3, STAGE_MOVED_WIRE));

    await store().loadConfiguration(CONFIG, true);
    expect(store().saveConflict).toBeNull();
    expect([at(STAGE), at(TABLE)]).toEqual([4, 6]);
    expect(chairsAt()).toEqual([3]);
  });

  // A tab still on revision 2 moves the table to 6; someone else moved it to 7
  // at revision 3; a tab on revision 3 adds a chair. "Keep mine" then put the
  // table back over the other person's move without a word.
  it("asks about a tab's change from an older version to a piece the server has changed since, and names that piece", async () => {
    expect(keptOver("page-on-two", withTableAt(BASE, 6), 2, BASE)).toBe(true);
    vi.setSystemTime(new Date("2026-12-16T18:05:00.000Z"));
    expect(keptOver("page-on-three", [...NEWER, chair("local-1", 3)], 3, NEWER)).toBe(true);
    openPages([]);
    vi.mocked(configApi.getConfig).mockResolvedValueOnce(serverConfig(3, NEWER_WIRE));

    await store().loadConfiguration(CONFIG, true);
    expect(store().saveConflict).toMatchObject({ expectedRevision: 2, currentRevision: 3 });
    const named = store().saveConflict?.theirChange;
    expect([named?.moved.length, named?.added.length, named?.removed.length, named?.restyled.length]).toEqual([1, 0, 0, 0]);
    expect(at(TABLE)).toBe(6);
    expect(chairsAt()).toEqual([3]);
  });

  // A copy read without the plan's notes holds every piece without its note.
  // Put together first and then given the notes it never read, a note the
  // other tab had cleared came back with the rest.
  it("keeps a note one tab cleared when the other tab had read the plan without its notes", async () => {
    const NOTED_WIRE = [wire(STAGE, 1), { ...wire(TABLE, 5), metadata: { notes: "Cake table" } }];
    const noted = NOTED_WIRE.map((row) => placedObjectToEditor(row));
    // A tab that read the plan without its notes moves the stage, and goes.
    expect(keptOver("page-without-notes", [moved(STAGE, 9), moved(TABLE, 5)], 2, BASE)).toBe(true);
    // A tab that read it with them clears the table's note, and goes.
    vi.setSystemTime(new Date("2026-12-16T18:05:00.000Z"));
    const cleared = noted.map((object) => (object.id === TABLE ? { ...object, notes: "" } : object));
    expect(keptOver("page-with-notes", cleared, 2, noted, true)).toBe(true);
    openPages([]);
    vi.mocked(configApi.getConfig).mockResolvedValueOnce({ ...serverConfig(2, NOTED_WIRE), notesIncluded: true });

    await store().loadConfiguration(CONFIG, true);
    expect(at(STAGE)).toBe(9);
    expect(store().objects.find((object) => object.id === TABLE)?.notes).toBe("");
    expect(store().saveConflict).toBeNull();
  });
});

// Two tabs that changed one piece in two ways: one moved the table, or wrote a
// note on it, and the other took it away. The person left two wishes for it.
// As where both moved it, the later tab's stands, and Undo gives back the
// other's: neither is let go without a press.
describe("two tabs that changed one piece in two ways", () => {
  async function bringBack(first: readonly EditorObject[], second: readonly EditorObject[]): Promise<void> {
    expect(keptBy("page-first", first)).toBe(true);
    vi.setSystemTime(new Date("2026-12-16T18:05:00.000Z"));
    expect(keptBy("page-second", second)).toBe(true);
    openPages([]);
    vi.mocked(configApi.getConfig).mockResolvedValueOnce(serverConfig(2, BASE_WIRE));
    await store().loadConfiguration(CONFIG, true);
  }

  it("lets the later tab's removal stand over the other's move, and Undo puts the moved table back", async () => {
    await bringBack([moved(STAGE, 1), moved(TABLE, 8)], [moved(STAGE, 1)]);
    expect(at(TABLE)).toBeUndefined();
    store().undo();
    expect(at(TABLE)).toBe(8);
  });

  it("lets the later tab's move stand over the other's removal, and Undo takes the table away again", async () => {
    await bringBack([moved(STAGE, 1)], [moved(STAGE, 1), moved(TABLE, 8)]);
    expect(at(TABLE)).toBe(8);
    store().undo();
    expect(at(TABLE)).toBeUndefined();
  });

  it("lets the later tab's removal stand over a note the other wrote, and Undo puts the table back with its note", async () => {
    await bringBack([moved(STAGE, 1), { ...moved(TABLE, 5), notes: "Cake table" }], [moved(STAGE, 1)]);
    expect(at(TABLE)).toBeUndefined();
    store().undo();
    expect(store().objects.find((object) => object.id === TABLE)?.notes).toBe("Cake table");
  });
});
