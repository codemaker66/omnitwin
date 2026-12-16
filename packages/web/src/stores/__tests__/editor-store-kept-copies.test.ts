import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });

    await store().loadConfiguration(CONFIG, true);
    expect(at(STAGE)).toBe(9);
    expect(chairsAt()).toEqual([3]);
    expect(store().keptOnDevice).toBe(false);
    expect(copiesOnDevice().map((copy) => copy.writer)).toEqual(["page-first", "page-second"]);
  });
});
