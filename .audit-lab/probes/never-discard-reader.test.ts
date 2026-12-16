import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as configApi from "../../api/configurations.js";
import type { PlacedObject } from "../../api/configurations.js";
import { ApiError } from "../../api/client.js";
import { persistAnonymousPlannerDraft, signedInPlannerDraftKey } from "../../lib/anonymous-planner-draft.js";
import { approveLeavingWithoutWork, takeLeavingApproval, usePlannerHeldLeaving } from "../../lib/planner-held-leaving.js";
import { useAuthStore, type AuthUser } from "../auth-store.js";
import { placedObjectToEditor, setEditorAutosaveRequester, useEditorStore, type EditorObject } from "../editor-store.js";

// ---------------------------------------------------------------------------
// Cases written by a reader of the never-discard change, each meant to show
// one way a person's unsaved work can still go without a press, or a press
// that does not take them where they chose. The real draft storage, history
// and load run; only the network and Web Locks are replaced.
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
const OTHER = "00000000-0000-4000-8000-00000000c0f2";
const SPACE = "00000000-0000-4000-8000-000000000051";
const VENUE = "00000000-0000-4000-8000-0000000000a1";
const STAGE_ASSET = "9a6c1f3e-0000-4000-8000-0000000000aa";
const STAGE = "00000000-0000-4000-8000-000000000001";
const TABLE = "00000000-0000-4000-8000-000000000002";

const ME: AuthUser = { id: "user-planner", email: "", role: "planner", platformRole: "none", venueId: VENUE, name: "Planner" };
const DRAFT_KEY = signedInPlannerDraftKey(ME.id, CONFIG);

function wire(id: string, positionX: number): PlacedObject {
  return {
    id, configurationId: CONFIG, assetDefinitionId: STAGE_ASSET,
    positionX: String(positionX), positionY: "0", positionZ: "1",
    rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0, metadata: null,
  };
}

/** Revision 1: the table at 0. Revision 2: someone else moved it to 2. */
const FIRST_WIRE = [wire(STAGE, 1), wire(TABLE, 0)];
const SECOND_WIRE = [wire(STAGE, 1), wire(TABLE, 2)];
const FIRST = FIRST_WIRE.map((row) => placedObjectToEditor(row));
const SECOND = SECOND_WIRE.map((row) => placedObjectToEditor(row));

function withTableAt(objects: readonly EditorObject[], positionX: number): EditorObject[] {
  return objects.map((object) => (object.id === TABLE ? { ...object, positionX } : object));
}

function serverConfig(id: string, revision: number, objects: readonly PlacedObject[]): configApi.Configuration {
  return {
    id, spaceId: SPACE, venueId: VENUE, userId: ME.id, name: id === CONFIG ? "Spring dinner" : "Drinks reception",
    isPublicPreview: false, revision, objects: [...objects],
  };
}

/** A tab's unsaved work, kept on this device as that tab writes it. */
function keptBy(page: string, objects: readonly EditorObject[], revision: number, base: readonly EditorObject[]): boolean {
  return persistAnonymousPlannerDraft({
    configId: CONFIG, spaceId: SPACE, venueId: VENUE, configRevision: revision, isPublicPreview: false,
    objects, baseObjects: base, isDirty: true, ownerUserId: ME.id, writerPageId: page,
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

/** The copies of the layout's work on this device, and where each holds the stage and the table. */
function copiesOnDevice(): { readonly key: string; readonly stage: number | undefined; readonly table: number | undefined }[] {
  return Object.keys(localStorage).filter((key) => key === DRAFT_KEY || key.startsWith(`${DRAFT_KEY}:`)).sort().map((key) => {
    const kept: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    const objects: unknown = typeof kept === "object" && kept !== null ? Reflect.get(kept, "objects") : undefined;
    const list = Array.isArray(objects) ? (objects as { readonly id?: unknown; readonly positionX?: unknown }[]) : [];
    const x = (id: string): number | undefined => {
      const found = list.find((object) => object.id === id);
      return typeof found?.positionX === "number" ? found.positionX : undefined;
    };
    return { key, stage: x(STAGE), table: x(TABLE) };
  });
}

function later<T>(): { readonly promise: Promise<T>; readonly arrive: (value: T) => void } {
  let arrive: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => { arrive = resolve; });
  return { promise, arrive: (value: T) => { arrive(value); } };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-16T18:00:00.000Z"));
  localStorage.clear();
  useAuthStore.getState().setUser(ME);
  store().reset();
  setEditorAutosaveRequester(() => undefined);
  vi.mocked(configApi.getConfig).mockReset();
  vi.mocked(configApi.authBatchSave).mockReset();
  takeLeavingApproval(CONFIG);
  usePlannerHeldLeaving.setState({ held: null });
});

afterEach(() => {
  setEditorAutosaveRequester(null);
  Reflect.deleteProperty(window.navigator, "locks");
  useAuthStore.getState().setUser(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("copies of one layout from two tabs", () => {
  it("never forgets two tabs' copies that together come back to where the older one started, while the newer version differs", async () => {
    // A tab on revision 1 moves the table from 0 to 1; its saves fail, and it goes.
    expect(keptBy("page-on-first", withTableAt(FIRST, 1), 1, FIRST)).toBe(true);
    // Revision 2 moved the table to 2. Another tab, opened on it while the first was still open, puts the
    // table back at 0; its saves fail, and it goes too. Both were told their work is kept on this device.
    vi.setSystemTime(new Date("2026-12-16T18:05:00.000Z"));
    expect(keptBy("page-on-second", withTableAt(SECOND, 0), 2, SECOND)).toBe(true);
    expect(copiesOnDevice().map((copy) => copy.table)).toEqual([1, 0]);

    openPages([]);
    vi.mocked(configApi.getConfig).mockResolvedValueOnce(serverConfig(CONFIG, 2, SECOND_WIRE));
    await store().loadConfiguration(CONFIG, true);
    expect(store().configId).toBe(CONFIG);
    expect(store().error).toBeNull();

    // What the later tab left (the table at 0) is on screen, or both copies still wait here: never neither.
    const shown = at(TABLE);
    const copies = copiesOnDevice().length;
    process.stdout.write(`${JSON.stringify({ shown, copies, isDirty: store().isDirty, asked: store().saveConflict !== null })}\n`);
    expect(shown === 0 || copies === 2).toBe(true);
  });
});

describe("Show the newer version while that version is being read", () => {
  it("keeps a change made after Show the newer version was pressed, while that version was still being read", async () => {
    // A copy from revision 1 comes back against revision 2: the question.
    expect(keptBy("page-gone", withTableAt(FIRST, 1), 1, FIRST)).toBe(true);
    openPages([]);
    vi.mocked(configApi.getConfig).mockResolvedValueOnce(serverConfig(CONFIG, 2, SECOND_WIRE));
    await store().loadConfiguration(CONFIG, true);
    expect(store().saveConflict).not.toBeNull();
    expect(at(TABLE)).toBe(1);

    // The person presses "Show the newer version". The read takes a while.
    const read = later<configApi.Configuration>();
    vi.mocked(configApi.getConfig).mockReturnValueOnce(read.promise);
    const showing = store().showTheirVersion(true);
    await Promise.resolve();
    // Meanwhile they move the stage: a change the press never covered.
    store().updateObject(STAGE, { positionX: 7 });
    expect(at(STAGE)).toBe(7);

    read.arrive(serverConfig(CONFIG, 2, SECOND_WIRE));
    await showing;
    const onScreen = at(STAGE) === 7;
    const onDevice = copiesOnDevice().some((copy) => copy.stage === 7);
    process.stdout.write(`${JSON.stringify({ stage: at(STAGE), onDevice, isDirty: store().isDirty })}\n`);
    expect(onScreen || onDevice).toBe(true);
  });
});

describe("leaving a layout without the work this device cannot keep", () => {
  /** A layout over the device's size cap (1,000 pieces), moved, its saves refused: neither saved nor kept. */
  async function unkeptWork(): Promise<void> {
    const banquet = Array.from({ length: 1001 }, (_, index) => wire(`00000000-0000-4000-8000-${String(index).padStart(12, "0")}`, index));
    openPages([]);
    vi.mocked(configApi.getConfig).mockResolvedValueOnce(serverConfig(CONFIG, 2, banquet));
    await store().loadConfiguration(CONFIG, true);
    expect(store().configId).toBe(CONFIG);
    vi.mocked(configApi.authBatchSave).mockRejectedValue(new ApiError(500, "Server error", "INTERNAL"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    store().updateObject(banquet[0]?.id ?? "", { positionX: 0.5 });
    expect(store()).toMatchObject({ isDirty: true, keptOnDevice: false });
  }

  /** The person chose "Open Drinks reception without them"; the layout asked for takes `readMs` to be read. */
  async function chooseToGoWithARead(readMs: number): Promise<void> {
    approveLeavingWithoutWork(CONFIG);
    const read = later<configApi.Configuration>();
    vi.mocked(configApi.getConfig).mockReturnValueOnce(read.promise);
    const opening = store().loadConfiguration(OTHER, true);
    vi.setSystemTime(new Date(Date.now() + readMs));
    read.arrive(serverConfig(OTHER, 1, []));
    await opening;
  }

  it("opens the layout asked for after a quick read, once the person chose to go without the work", async () => {
    await unkeptWork();
    await chooseToGoWithARead(500);
    expect(store().configId).toBe(OTHER);
    expect(usePlannerHeldLeaving.getState().held).toBeNull();
  });

  it("opens the layout asked for after a slow read, once the person chose to go without the work", async () => {
    await unkeptWork();
    await chooseToGoWithARead(11_000);
    expect(store().configId).toBe(OTHER);
    expect(usePlannerHeldLeaving.getState().held).toBeNull();
  });
});
