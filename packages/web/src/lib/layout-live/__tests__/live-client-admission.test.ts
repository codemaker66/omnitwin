import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as configApi from "../../../api/configurations.js";
import * as conflictApi from "../../../api/configuration-conflict.js";
import type { Configuration, PlacedObject } from "../../../api/configurations.js";
import { placedObjectToEditor, setEditorConflictPolicy, useEditorStore, type EditorObject } from "../../../stores/editor-store.js";
import { useLayoutLiveStore } from "../../../stores/layout-live-store.js";
import { useSelectionStore } from "../../../stores/selection-store.js";
import { LayoutLiveClient, type LiveSocket } from "../live-client.js";

// ---------------------------------------------------------------------------
// The live room's rebase belongs to the people the room admits. A page the
// server never admitted (a client on their own layout) saves as any planner
// does: a save that meets a colleague's newer version is refused, the conflict
// is shown, and nothing of the colleague's is replaced. A page the room did
// admit keeps rebasing its conflicting saves, through a dropped connection
// too, until the room revokes it or the page closes the room.
//
// Driven end to end through the real live client and the real editor store;
// only the HTTP calls are scripted.
// ---------------------------------------------------------------------------

vi.mock("../../../api/configuration-conflict.js", () => ({ parseRevisionConflict: vi.fn(() => null) }));
vi.mock("../../../api/configurations.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../api/configurations.js")>();
  return { ...actual, getConfig: vi.fn(), getPublicConfig: vi.fn(), authBatchSave: vi.fn(), publicBatchSave: vi.fn() };
});
vi.mock("../../../api/spaces.js", () => ({
  getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))),
}));
vi.mock("../../../api/action-log.js", () => ({
  postActionBatch: vi.fn(() => Promise.resolve({ accepted: 0, duplicates: 0 })),
}));

const CONFIG = "00000000-0000-4000-8000-00000000c0f1";
const SPACE = "00000000-0000-4000-8000-000000000051";
const VENUE = "00000000-0000-4000-8000-0000000000a1";
/** The catalogue's 6ft round table. */
const ROUND_TABLE = "a1ef4d89-7786-5878-bee1-87b3fac28200";
const T1 = "00000000-0000-4000-8000-000000000001";
const T2 = "00000000-0000-4000-8000-000000000002";
const T3 = "00000000-0000-4000-8000-000000000003";

function wire(id: string, positionX: number): PlacedObject {
  return {
    id, configurationId: CONFIG, assetDefinitionId: ROUND_TABLE,
    positionX: String(positionX), positionY: "0", positionZ: "1",
    rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0, metadata: null,
  };
}

function editor(id: string, positionX: number): EditorObject {
  return placedObjectToEditor(wire(id, positionX));
}

function serverConfig(revision: number, objects: readonly PlacedObject[]): Configuration {
  return {
    id: CONFIG, spaceId: SPACE, venueId: VENUE, userId: null, name: "Duncan wedding",
    isPublicPreview: false, revision, objects: [...objects],
  };
}

class ScriptedSocket implements LiveSocket {
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  send(): void { /* frames to the server are not this file's concern */ }
  close(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.();
  }
  open(): void {
    this.readyState = 1;
    this.onopen?.();
  }
  receive(frame: Record<string, unknown>): void {
    this.onmessage?.({ data: JSON.stringify({ serverNowMs: 1_700_000_000_000, ...frame }) });
  }
}

const ME = { connectionId: "c-me", userId: "u-me", name: "Fiona Coordinator", role: "staff", view: null, joinedAtMs: 1 };
const BASE = [editor(T1, 1), editor(T2, 2), editor(T3, 3)];
const CONFLICT = { expectedRevision: 2, currentRevision: 3, message: "changed", changedBy: null, changedAt: null };

let client: LayoutLiveClient | null = null;
const sockets: ScriptedSocket[] = [];

/** The room's own resync on joining finds the revision this page holds. */
const READS_HELD_REVISION = (): Promise<Configuration> => Promise.resolve(serverConfig(2, [wire(T1, 1), wire(T2, 2), wire(T3, 3)]));

/** A read of the layout that the test answers when it chooses. */
function heldRead(): { read: () => Promise<Configuration>; answer: (config: Configuration) => void } {
  let answer: (config: Configuration) => void = () => undefined;
  const pending = new Promise<Configuration>((resolve) => { answer = resolve; });
  return { read: () => pending, answer: (config) => { answer(config); } };
}

function startClient(fetchConfig: () => Promise<Configuration> = READS_HELD_REVISION): LayoutLiveClient {
  const started = new LayoutLiveClient({
    configId: CONFIG,
    url: "ws://test/ws/configurations/x",
    openSocket: () => {
      const socket = new ScriptedSocket();
      sockets.push(socket);
      return socket;
    },
    getToken: () => Promise.resolve("token"),
    fetchConfig,
    now: () => Date.now(),
  });
  client = started;
  started.start();
  return started;
}

function lastSocket(): ScriptedSocket {
  const socket = sockets.at(-1);
  if (socket === undefined) throw new Error("no socket");
  return socket;
}

/** Signed in on the layout's socket; the server has not said whether it admits this person. */
async function signedIn(fetchConfig?: () => Promise<Configuration>): Promise<ScriptedSocket> {
  startClient(fetchConfig);
  const socket = lastSocket();
  socket.open();
  await vi.advanceTimersByTimeAsync(0);
  socket.receive({ type: "authenticated" });
  await vi.advanceTimersByTimeAsync(0);
  return socket;
}

/** Signed in and admitted to the live room. */
async function admitted(fetchConfig?: () => Promise<Configuration>): Promise<ScriptedSocket> {
  const socket = await signedIn(fetchConfig);
  socket.receive({ type: "live.hello", connectionId: "c-me", participants: [ME], seq: 0 });
  await vi.advanceTimersByTimeAsync(0);
  expect(useLayoutLiveStore.getState().status).toBe("live");
  return socket;
}

/**
 * This person moved a table (T1 from 1 to 10) and saves. A colleague committed
 * revision 3 first. `theirs` is the colleague's version; the save is refused
 * once with a revision conflict, and any save after that is accepted.
 */
function scriptConflict(theirs: readonly PlacedObject[]): void {
  const conflictError = new Error("409");
  vi.mocked(conflictApi.parseRevisionConflict).mockImplementation((err) => (err === conflictError ? CONFLICT : null));
  vi.mocked(configApi.authBatchSave)
    .mockRejectedValueOnce(conflictError)
    .mockImplementation((_configId, objects) => Promise.resolve({
      objects: objects.map((object) => wire(object.id ?? T3, object.positionX)),
      revision: 4,
    }));
  vi.mocked(configApi.getConfig).mockResolvedValue(serverConfig(3, theirs));
  useEditorStore.getState().updateObject(T1, { positionX: 10 });
}

/**
 * The server as it stands once a colleague has committed revision 3
 * (`theirs`): a save against an older revision is refused with a revision
 * conflict, a save against revision 3 is accepted. This person then moves T1
 * from 1 to 10.
 */
function scriptServerAtRevision3(theirs: readonly PlacedObject[]): void {
  const conflictError = new Error("409");
  vi.mocked(conflictApi.parseRevisionConflict).mockImplementation((err) => (err === conflictError ? CONFLICT : null));
  vi.mocked(configApi.authBatchSave).mockImplementation((_configId, objects, expectedRevision) => (
    expectedRevision < 3
      ? Promise.reject(conflictError)
      : Promise.resolve({ objects: objects.map((object) => wire(object.id ?? T3, object.positionX)), revision: 4 })
  ));
  vi.mocked(configApi.getConfig).mockResolvedValue(serverConfig(3, theirs));
  useEditorStore.getState().updateObject(T1, { positionX: 10 });
}

/** Each save sent: the revision it was compared against and where it put each table. */
function savesSent(): { revision: number; at: string[] }[] {
  return vi.mocked(configApi.authBatchSave).mock.calls.map(([, objects, revision]) => ({
    revision,
    at: objects.map((object) => `${(object.id ?? "new").slice(-1)}@${String(object.positionX)}`),
  }));
}

function positions(objects: readonly EditorObject[]): string[] {
  return objects.map((object) => `${object.id.slice(-1)}@${String(object.positionX)}`);
}

beforeEach(() => {
  vi.useFakeTimers();
  sockets.length = 0;
  setEditorConflictPolicy("report");
  useEditorStore.getState().reset();
  useEditorStore.setState({
    configId: CONFIG, configRevision: 2, isPublicPreview: false,
    objects: BASE, baseObjects: BASE, isDirty: false, isSaving: false,
    saveError: null, saveConflict: null,
    history: { past: [], future: [] },
  });
  useLayoutLiveStore.getState().resetLive();
  useSelectionStore.getState().clearSelection();
  vi.mocked(configApi.authBatchSave).mockReset();
  vi.mocked(configApi.getConfig).mockReset();
  vi.mocked(conflictApi.parseRevisionConflict).mockReset().mockReturnValue(null);
});

afterEach(() => {
  client?.stop();
  client = null;
  setEditorConflictPolicy("report");
  vi.useRealTimers();
});

describe("a page the live room never admitted", () => {
  it("shows a conflicting save and leaves the table a colleague just moved where they put it", async () => {
    await signedIn();
    expect(useLayoutLiveStore.getState().status).toBe("connecting");
    // The colleague moved the same table, T1, to 8.
    scriptConflict([wire(T1, 8), wire(T2, 2), wire(T3, 3)]);

    const saved = await useEditorStore.getState().saveToServer(true);

    // One save, against the revision this page held. Nothing went out over
    // the colleague's revision 3 carrying this page's stale copy of T1.
    expect(savesSent()).toEqual([{ revision: 2, at: ["1@10", "2@2", "3@3"] }]);
    expect(saved).toBe(false);
    const state = useEditorStore.getState();
    expect(state.saveErrorCode).toBe("REVISION_CONFLICT");
    expect(state.saveConflict).toMatchObject({ currentRevision: 3, byYou: false });
    expect(state.saveConflict?.theirChange?.moved).toHaveLength(1);
    // Their version is read to say what changed, never taken: this person's
    // work is still on the page, unsaved, for them to choose what to keep.
    expect(positions(state.objects)).toEqual(["1@10", "2@2", "3@3"]);
    expect(state).toMatchObject({ configRevision: 2, isDirty: true, isSaving: false });
  });

  it.each([
    ["before its socket has opened", async (): Promise<void> => { startClient(); await vi.advanceTimersByTimeAsync(0); }],
    ["while it tries again for a socket the room never admitted", async (): Promise<void> => {
      const socket = await signedIn();
      socket.close();
      expect(useLayoutLiveStore.getState().status).toBe("connecting");
      await vi.advanceTimersByTimeAsync(0);
    }],
  ])("shows a conflicting save %s", async (_when, arrange) => {
    await arrange();
    scriptConflict([wire(T1, 8), wire(T2, 2), wire(T3, 3)]);

    const saved = await useEditorStore.getState().saveToServer(true);

    expect(savesSent()).toEqual([{ revision: 2, at: ["1@10", "2@2", "3@3"] }]);
    expect(saved).toBe(false);
    expect(useEditorStore.getState().saveConflict).toMatchObject({ currentRevision: 3 });
    expect(positions(useEditorStore.getState().objects)).toEqual(["1@10", "2@2", "3@3"]);
  });

  it("merges nothing it reads, even if the room's news of a newer version reaches it", async () => {
    const colleagues = [wire(T1, 8), wire(T2, 2), wire(T3, 3)];
    const socket = await signedIn(() => Promise.resolve(serverConfig(3, colleagues)));
    scriptServerAtRevision3(colleagues);
    // Today's server tells only the room's members; the page holds to that itself.
    socket.receive({ type: "layout.changed", revision: 3, actorUserId: "u-colleague" });
    await vi.advanceTimersByTimeAsync(0);

    const saved = await useEditorStore.getState().saveToServer(true);

    expect(savesSent()).toEqual([{ revision: 2, at: ["1@10", "2@2", "3@3"] }]);
    expect(saved).toBe(false);
    expect(useEditorStore.getState().saveConflict).toMatchObject({ currentRevision: 3 });
    expect(positions(useEditorStore.getState().objects)).toEqual(["1@10", "2@2", "3@3"]);
  });
});

describe("a page the live room admitted", () => {
  // The colleague moved a different table, T2, to 20: the room's rebase keeps
  // both people's work and saves again over their revision.
  const theirs = [wire(T1, 1), wire(T2, 20), wire(T3, 3)];

  it("rebases a conflicting save onto the colleague's version and saves again, as it always has", async () => {
    await admitted();
    scriptConflict(theirs);

    const saved = await useEditorStore.getState().saveToServer(true);

    expect(savesSent()).toEqual([
      { revision: 2, at: ["1@10", "2@2", "3@3"] },
      { revision: 3, at: ["1@10", "2@20", "3@3"] },
    ]);
    expect(saved).toBe(true);
    const state = useEditorStore.getState();
    expect(state.saveConflict).toBeNull();
    expect(state.configRevision).toBe(4);
  });

  it("still rebases while its dropped connection reconnects", async () => {
    const socket = await admitted();
    socket.close();
    expect(useLayoutLiveStore.getState().status).toBe("reconnecting");
    scriptConflict(theirs);

    const saved = await useEditorStore.getState().saveToServer(true);

    expect(savesSent().map((save) => save.revision)).toEqual([2, 3]);
    expect(saved).toBe(true);
    expect(useEditorStore.getState().saveConflict).toBeNull();
  });

  it("shows a conflicting save again once the room revokes its access", async () => {
    const socket = await admitted();
    socket.receive({ type: "live.revoked" });
    expect(useLayoutLiveStore.getState().status).toBe("off");
    scriptConflict([wire(T1, 8), wire(T2, 2), wire(T3, 3)]);

    const saved = await useEditorStore.getState().saveToServer(true);

    expect(savesSent()).toEqual([{ revision: 2, at: ["1@10", "2@2", "3@3"] }]);
    expect(saved).toBe(false);
    expect(useEditorStore.getState().saveConflict).toMatchObject({ currentRevision: 3 });
  });

  it("still merges a read that lands while its dropped connection reconnects", async () => {
    const resync = heldRead();
    const socket = await admitted(resync.read);
    useEditorStore.getState().updateObject(T1, { positionX: 10 });
    socket.close();
    expect(useLayoutLiveStore.getState().status).toBe("reconnecting");

    resync.answer(serverConfig(3, theirs));
    await vi.advanceTimersByTimeAsync(0);

    const state = useEditorStore.getState();
    expect(positions(state.objects)).toEqual(["1@10", "2@20", "3@3"]);
    expect(state).toMatchObject({ configRevision: 3, isDirty: true });
  });

  it("does not merge a read that lands after the room revoked its access", async () => {
    const colleagues = [wire(T1, 8), wire(T2, 2), wire(T3, 3)];
    const resync = heldRead();
    const socket = await admitted(resync.read);
    scriptServerAtRevision3(colleagues);
    socket.receive({ type: "live.revoked" });
    // The resync the room asked for on joining comes back only now, carrying
    // the colleague's revision 3.
    resync.answer(serverConfig(3, colleagues));
    await vi.advanceTimersByTimeAsync(0);

    const saved = await useEditorStore.getState().saveToServer(true);

    expect(savesSent()).toEqual([{ revision: 2, at: ["1@10", "2@2", "3@3"] }]);
    expect(saved).toBe(false);
    expect(useEditorStore.getState().saveConflict).toMatchObject({ currentRevision: 3 });
    expect(positions(useEditorStore.getState().objects)).toEqual(["1@10", "2@2", "3@3"]);
  });

  it("rebases again once the room admits it anew after revoking it", async () => {
    const socket = await admitted();
    socket.receive({ type: "live.revoked" });
    socket.close();
    await vi.advanceTimersByTimeAsync(1_000);
    const again = lastSocket();
    expect(again).not.toBe(socket);
    again.open();
    await vi.advanceTimersByTimeAsync(0);
    again.receive({ type: "authenticated" });
    again.receive({ type: "live.hello", connectionId: "c-me-2", participants: [{ ...ME, connectionId: "c-me-2" }], seq: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(useLayoutLiveStore.getState().status).toBe("live");
    scriptConflict(theirs);

    const saved = await useEditorStore.getState().saveToServer(true);

    expect(savesSent()).toEqual([
      { revision: 2, at: ["1@10", "2@2", "3@3"] },
      { revision: 3, at: ["1@10", "2@20", "3@3"] },
    ]);
    expect(saved).toBe(true);
  });

  it("shows a conflicting save again once the page has closed the room", async () => {
    await admitted();
    client?.stop();
    client = null;
    scriptConflict([wire(T1, 8), wire(T2, 2), wire(T3, 3)]);

    const saved = await useEditorStore.getState().saveToServer(true);

    expect(savesSent()).toEqual([{ revision: 2, at: ["1@10", "2@2", "3@3"] }]);
    expect(saved).toBe(false);
    expect(useEditorStore.getState().saveConflict).toMatchObject({ currentRevision: 3 });
  });
});
