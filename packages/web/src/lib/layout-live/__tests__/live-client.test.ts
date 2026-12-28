import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveOp } from "@omnitwin/types";
import type { Configuration, PlacedObject } from "../../../api/configurations.js";
import { placedObjectToEditor, setEditorAutosaveRequester, setEditorLiveHooks, useEditorStore, type EditorObject } from "../../../stores/editor-store.js";
import { useLayoutLiveStore } from "../../../stores/layout-live-store.js";
import { useSelectionStore } from "../../../stores/selection-store.js";
import { hideTab } from "../../../test/hidden-tab.js";
import { LIVE_SEND_INTERVAL_MS, LayoutLiveClient, chunkOps, type LiveSocket } from "../live-client.js";
import { editorToLiveState } from "../live-document.js";
import { decomposeSceneItems, editorToPlacedItem } from "../../../components/editor/EditorBridge.js";

// ---------------------------------------------------------------------------
// Live co-editing v1 — the client of the live room, driven by a scripted
// socket and fake timers: joining resyncs, local edits leave as coalesced
// ops, a peer's later write on an object this person touched yields it and
// says so, a commit announcement refetches, and a lost room resyncs.
// ---------------------------------------------------------------------------

vi.mock("../../../api/spaces.js", () => ({
  getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))),
}));
vi.mock("../../../api/action-log.js", () => ({
  postActionBatch: vi.fn(() => Promise.resolve({ accepted: 0, duplicates: 0 })),
}));

const CONFIG = "00000000-0000-4000-8000-00000000c0f1";
const SPACE = "00000000-0000-4000-8000-000000000051";
const VENUE = "00000000-0000-4000-8000-0000000000a1";
/** The catalogue's 6ft round table, so notices read "this table". */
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

function config(revision: number, objects: readonly PlacedObject[]): Configuration {
  return {
    id: CONFIG, spaceId: SPACE, venueId: VENUE, userId: null, name: "Duncan wedding",
    isPublicPreview: false, revision, objects: [...objects],
  };
}

class ScriptedSocket implements LiveSocket {
  readyState = 0;
  /** The line has died without a word: close() is not answered on it. */
  dead = false;
  /** Whether a ping is answered, as the server does for anybody signed in. */
  answers = false;
  readonly sent: Record<string, unknown>[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  send(data: string): void {
    const frame = JSON.parse(data) as Record<string, unknown>;
    this.sent.push(frame);
    if (this.answers && !this.dead && frame["type"] === "ping") queueMicrotask(() => { this.receive({ type: "pong" }); });
  }
  close(): void {
    if (this.readyState === 3) return;
    if (this.dead) { this.readyState = 2; return; }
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
  ofType(type: string): Record<string, unknown>[] {
    return this.sent.filter((frame) => frame["type"] === type);
  }
}

const ME = { connectionId: "c-me", userId: "u-me", name: "Blake Example", role: "staff", view: null, joinedAtMs: 1 };
const ALEX = { connectionId: "c-alex", userId: "u-alex", name: "Alex Murray", role: "staff", view: null, joinedAtMs: 2 };

function put(object: EditorObject): LiveOp {
  return { kind: "put", object: editorToLiveState(object) };
}

interface Harness {
  readonly client: LayoutLiveClient;
  readonly sockets: ScriptedSocket[];
  readonly fetchConfig: ReturnType<typeof vi.fn<(id: string) => Promise<Configuration>>>;
  readonly others: number[];
}

function harness(): Harness {
  const sockets: ScriptedSocket[] = [];
  const others: number[] = [];
  const fetchConfig = vi.fn<(id: string) => Promise<Configuration>>(() => Promise.resolve(config(2, [wire(T1, 1), wire(T2, 2), wire(T3, 3)])));
  const client = new LayoutLiveClient({
    configId: CONFIG,
    url: "ws://test/ws/configurations/x",
    openSocket: () => {
      const socket = new ScriptedSocket();
      sockets.push(socket);
      return socket;
    },
    getToken: () => Promise.resolve("token"),
    fetchConfig,
    onCoEditorsChanged: (count) => { others.push(count); },
    now: () => Date.now(),
  });
  return { client, sockets, fetchConfig, others };
}

async function joined(h: Harness): Promise<ScriptedSocket> {
  h.client.start();
  const socket = h.sockets.at(-1);
  if (socket === undefined) throw new Error("no socket");
  socket.open();
  await vi.advanceTimersByTimeAsync(0);
  socket.receive({ type: "authenticated" });
  socket.receive({ type: "live.hello", connectionId: "c-me", participants: [ME, ALEX], seq: 0 });
  await vi.advanceTimersByTimeAsync(0);
  return socket;
}

const BASE = [editor(T1, 1), editor(T2, 2), editor(T3, 3)];

beforeEach(() => {
  vi.useFakeTimers();
  useEditorStore.getState().reset();
  useEditorStore.setState({
    configId: CONFIG, configRevision: 2, isPublicPreview: false,
    objects: BASE, baseObjects: BASE, isDirty: false, isSaving: false,
    history: { past: [], future: [] },
  });
  useLayoutLiveStore.getState().resetLive();
  useSelectionStore.getState().clearSelection();
});

afterEach(() => {
  setEditorLiveHooks(null);
  vi.useRealTimers();
});

describe("joining the room", () => {
  it("authenticates, goes live, counts the others and resyncs from the server", async () => {
    const h = harness();
    const socket = await joined(h);
    expect(socket.ofType("auth")).toEqual([{ type: "auth", token: "token" }]);
    expect(useLayoutLiveStore.getState().status).toBe("live");
    expect(h.others.at(-1)).toBe(1);
    expect(h.fetchConfig).toHaveBeenCalledWith(CONFIG);
    h.client.stop();
  });

  it("stays out of sight when the server never admits this person", async () => {
    const h = harness();
    h.client.start();
    const socket = h.sockets[0];
    socket?.open();
    await vi.advanceTimersByTimeAsync(0);
    socket?.receive({ type: "authenticated" });
    expect(useLayoutLiveStore.getState().status).toBe("connecting");
    useEditorStore.getState().updateObject(T1, { positionX: 9 });
    await vi.advanceTimersByTimeAsync(LIVE_SEND_INTERVAL_MS * 2);
    expect(socket?.ofType("live.ops")).toEqual([]);
    h.client.stop();
  });
});

describe("outgoing", () => {
  it("sends a gesture's first change at once and coalesces the rest per interval", async () => {
    const h = harness();
    const socket = await joined(h);
    for (let x = 1; x <= 5; x += 1) useEditorStore.getState().updateObject(T1, { positionX: x + 0.5 });
    const positionsSent = (): number[] => socket.ofType("live.ops").map((frame) =>
      (frame["ops"] as { object: { positionX: number } }[])[0]?.object.positionX ?? Number.NaN);
    expect(positionsSent()).toEqual([1.5]);
    await vi.advanceTimersByTimeAsync(LIVE_SEND_INTERVAL_MS);
    expect(positionsSent()).toEqual([1.5, 5.5]);
    // Each frame carries one op per object: the latest state, not the path.
    expect((socket.ofType("live.ops")[1]?.["ops"] as unknown[]).length).toBe(1);
    h.client.stop();
  });

  it("announces the server ids a save gave this person's new placements", async () => {
    const h = harness();
    const socket = await joined(h);
    socket.sent.length = 0;
    // The store calls onSaved after a committed save; drive the registered hook.
    captureHooks()?.onSaved(5, new Map([["local-1", T3]]));
    expect(socket.ofType("live.saved")).toEqual([{ type: "live.saved", revision: 5, ids: [["local-1", T3]] }]);
    h.client.stop();
  });

  it("sends ops still queued under a local id under the server id the save gave it", async () => {
    const h = harness();
    const socket = await joined(h);
    useEditorStore.getState().addObject(ROUND_TABLE, 1, 0, 1);
    const localId = useEditorStore.getState().objects.find((o) => o.id.startsWith("local-"))?.id ?? "";
    // The placement left at once; a nudge inside the interval is still queued
    // under the local id when the save lands.
    useEditorStore.getState().updateObject(localId, { positionX: 2 });
    socket.sent.length = 0;
    captureHooks()?.onSaved(5, new Map([[localId, T3]]));
    const sentIds = socket.ofType("live.ops").flatMap((frame) =>
      (frame["ops"] as { kind: string; object: { id: string } }[]).map((op) => op.object.id));
    expect(sentIds).toEqual([T3]);
    expect(socket.sent.map((frame) => frame["type"])).toEqual(["live.ops", "live.saved"]);
    h.client.stop();
  });
});

// The live client registers its hooks through setEditorLiveHooks; capture the
// most recent registration by wrapping it once for the suite.
let lastHooks: Parameters<typeof setEditorLiveHooks>[0] = null;
vi.mock("../../../stores/editor-store.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../stores/editor-store.js")>();
  return {
    ...actual,
    setEditorLiveHooks: (hooks: Parameters<typeof actual.setEditorLiveHooks>[0]) => {
      lastHooks = hooks;
      actual.setEditorLiveHooks(hooks);
    },
  };
});
function captureHooks(): Parameters<typeof setEditorLiveHooks>[0] {
  return lastHooks;
}

describe("incoming", () => {
  it("draws a peer's move on an untouched object without touching the document", async () => {
    const h = harness();
    const socket = await joined(h);
    socket.receive({ type: "live.ops", seq: 1, connectionId: "c-alex", userId: "u-alex", name: "Alex Murray", ops: [put(editor(T2, 8))] });
    expect(useLayoutLiveStore.getState().overlay.get(T2)?.state?.positionX).toBe(8);
    expect(useEditorStore.getState().objects.find((o) => o.id === T2)?.positionX).toBe(2);
    expect(useLayoutLiveStore.getState().notice).toBeNull();
    h.client.stop();
  });

  it("yields an object this person changed when a later write lands on it, and says who", async () => {
    const h = harness();
    const socket = await joined(h);
    useEditorStore.getState().updateObject(T1, { positionX: 5 });
    await vi.advanceTimersByTimeAsync(LIVE_SEND_INTERVAL_MS);
    // My op is echoed first (seq 1), so Alex's (seq 2) is the later write.
    socket.receive({ type: "live.ops", seq: 1, connectionId: "c-me", userId: "u-me", name: "Blake Example", ops: [put(editor(T1, 5))] });
    socket.receive({ type: "live.ops", seq: 2, connectionId: "c-alex", userId: "u-alex", name: "Alex Murray", ops: [put(editor(T1, 8))] });
    expect(useEditorStore.getState().objects.find((o) => o.id === T1)?.positionX).toBe(1);
    expect(useLayoutLiveStore.getState().overlay.get(T1)?.state?.positionX).toBe(8);
    expect(useLayoutLiveStore.getState().notice?.text).toBe("Alex moved this table");
    h.client.stop();
  });

  it("ignores a peer's earlier write on an object whose op of mine is still in flight", async () => {
    const h = harness();
    const socket = await joined(h);
    useEditorStore.getState().updateObject(T1, { positionX: 5 });
    await vi.advanceTimersByTimeAsync(LIVE_SEND_INTERVAL_MS);
    // Alex's op was sequenced before mine (it arrives before my echo).
    socket.receive({ type: "live.ops", seq: 1, connectionId: "c-alex", userId: "u-alex", name: "Alex Murray", ops: [put(editor(T1, 8))] });
    expect(useLayoutLiveStore.getState().overlay.has(T1)).toBe(false);
    expect(useEditorStore.getState().objects.find((o) => o.id === T1)?.positionX).toBe(5);
    h.client.stop();
  });

  it("stops treating an op as in flight when the server dropped it, so peers' later writes still land", async () => {
    const h = harness();
    const socket = await joined(h);
    useEditorStore.getState().updateObject(T2, { positionX: 6 });
    // The hub dropped that frame (rate limit): no echo ever comes back. A later
    // frame of mine about another object is echoed.
    await vi.advanceTimersByTimeAsync(LIVE_SEND_INTERVAL_MS);
    useEditorStore.getState().updateObject(T3, { positionX: 7 });
    socket.receive({ type: "live.ops", seq: 1, connectionId: "c-me", userId: "u-me", name: "Blake Example", ops: [put(editor(T3, 7))] });
    // T3's echo arrived, so T3 is settled at once: a peer's later write lands.
    socket.receive({ type: "live.ops", seq: 2, connectionId: "c-alex", userId: "u-alex", name: "Alex Murray", ops: [put(editor(T3, 9))] });
    expect(useLayoutLiveStore.getState().overlay.get(T3)?.state?.positionX).toBe(9);
    // T2's frame never came back; after the echo window it is not in flight.
    await vi.advanceTimersByTimeAsync(2_500);
    socket.receive({ type: "live.ops", seq: 3, connectionId: "c-alex", userId: "u-alex", name: "Alex Murray", ops: [put(editor(T2, 8))] });
    expect(useLayoutLiveStore.getState().overlay.get(T2)?.state?.positionX).toBe(8);
    h.client.stop();
  });

  it("refetches and adopts when a newer commit is announced, retiring what it reflects", async () => {
    const h = harness();
    const socket = await joined(h);
    socket.receive({ type: "live.ops", seq: 1, connectionId: "c-alex", userId: "u-alex", name: "Alex Murray", ops: [put(editor(T2, 8))] });
    h.fetchConfig.mockResolvedValueOnce(config(3, [wire(T1, 1), wire(T2, 8), wire(T3, 3)]));
    socket.receive({ type: "layout.changed", revision: 3, actorUserId: "u-alex" });
    await vi.advanceTimersByTimeAsync(0);
    expect(useEditorStore.getState().configRevision).toBe(3);
    expect(useEditorStore.getState().objects.find((o) => o.id === T2)?.positionX).toBe(8);
    expect(useLayoutLiveStore.getState().overlay.size).toBe(0);
    h.client.stop();
  });

  it("ignores an announcement of the revision it already holds", async () => {
    const h = harness();
    const socket = await joined(h);
    h.fetchConfig.mockClear();
    socket.receive({ type: "layout.changed", revision: 2, actorUserId: "u-me" });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.fetchConfig).not.toHaveBeenCalled();
    h.client.stop();
  });

  it("returns to the server's truth when a peer's op is never committed", async () => {
    const h = harness();
    const socket = await joined(h);
    socket.receive({ type: "live.ops", seq: 1, connectionId: "c-alex", userId: "u-alex", name: "Alex Murray", ops: [put(editor(T2, 8))] });
    await vi.advanceTimersByTimeAsync(16_500);
    expect(useLayoutLiveStore.getState().overlay.size).toBe(0);
    h.client.stop();
  });
});

describe("a conflict the person has not settled", () => {
  it("is never merged by the room: joining and later commits only update the version they choose against", async () => {
    const requested = vi.fn();
    setEditorAutosaveRequester(requested);
    const mine = [editor(T1, 10), editor(T2, 2), editor(T3, 3)];
    useEditorStore.setState({
      objects: mine, isDirty: true,
      saveConflict: { expectedRevision: 2, currentRevision: 3, message: "changed", changedBy: null, changedAt: null, byYou: false, theirChange: null },
    });
    const h = harness();
    h.fetchConfig.mockResolvedValueOnce(config(3, [wire(T1, 1), wire(T2, 20), wire(T3, 3)]));
    const socket = await joined(h);
    expect(useEditorStore.getState().objects).toEqual(mine);
    expect(useEditorStore.getState().configRevision).toBe(2);

    h.fetchConfig.mockResolvedValueOnce(config(4, [wire(T1, 1), wire(T2, 40), wire(T3, 3)]));
    socket.receive({ type: "layout.changed", revision: 4, actorUserId: "u-alex" });
    await vi.advanceTimersByTimeAsync(1_000);
    const state = useEditorStore.getState();
    expect(state.objects).toEqual(mine);
    expect(state).toMatchObject({ configRevision: 2, isDirty: true });
    expect(state.saveConflict).toMatchObject({ currentRevision: 4, changedBy: null });
    expect(state.saveConflict?.theirChange?.moved).toHaveLength(1);
    // Held is settled, not busy: no retry loop, no save asked for.
    expect(h.fetchConfig).toHaveBeenCalledTimes(2);
    expect(requested).not.toHaveBeenCalled();
    setEditorAutosaveRequester(null);
    h.client.stop();
  });
});

describe("review findings", () => {
  it("brings back an object this person deleted when a later remote write lands on it (finding 2)", async () => {
    const h = harness();
    const socket = await joined(h);
    useEditorStore.getState().removeObject(T2);
    socket.receive({ type: "live.ops", seq: 1, connectionId: "c-me", userId: "u-me", name: "Blake Example", ops: [{ kind: "remove", id: T2 }] });
    socket.receive({ type: "live.ops", seq: 2, connectionId: "c-alex", userId: "u-alex", name: "Alex Murray", ops: [put(editor(T2, 8))] });
    // The delete was the earlier write: the object is back in the document
    // (at the server copy) and the scene shows Alex's position.
    expect(useEditorStore.getState().objects.some((o) => o.id === T2)).toBe(true);
    expect(useLayoutLiveStore.getState().overlay.get(T2)?.state?.positionX).toBe(8);
    expect(useLayoutLiveStore.getState().notice?.text).toBe("Alex moved this table");
    h.client.stop();
  });

  it("lets a later remote write land while this person holds a drag still (echoed)", async () => {
    const h = harness();
    const socket = await joined(h);
    useSelectionStore.getState().selectMultiple([T1]);
    const token = useEditorStore.getState().beginHistoryGesture();
    useEditorStore.getState().updateObject(T1, { positionX: 5 });
    socket.receive({ type: "live.ops", seq: 1, connectionId: "c-me", userId: "u-me", name: "Blake Example", ops: [put(editor(T1, 5))] });
    socket.receive({ type: "live.ops", seq: 2, connectionId: "c-alex", userId: "u-alex", name: "Alex Murray", ops: [put(editor(T1, 8))] });
    expect(useLayoutLiveStore.getState().overlay.get(T1)?.state?.positionX).toBe(8);
    if (token !== null) useEditorStore.getState().endHistoryGesture(token);
    h.client.stop();
  });

  it("splits a large selection into frames well under the hub's size cap and paces them (finding 3)", async () => {
    const note = "n".repeat(500);
    const ops = Array.from({ length: 300 }, (_, i) => put({ ...editor(`00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, i), notes: note, label: `Table ${String(i)}` }));
    const frames = chunkOps(ops);
    expect(frames.length).toBeGreaterThan(1);
    expect(frames.every((frame) => frame.text.length <= 64 * 1024)).toBe(true);
    expect(frames.flatMap((frame) => frame.ops)).toHaveLength(300);

    const h = harness();
    const socket = await joined(h);
    const many = Array.from({ length: 300 }, (_, i) => ({ ...editor(`00000000-0000-4000-8000-${String(1000 + i).padStart(12, "0")}`, i), notes: note }));
    useEditorStore.setState({ objects: many, baseObjects: many });
    useEditorStore.getState().moveObjectsByDelta(new Set(many.map((o) => o.id)), 0.5, 0);
    const sent = socket.ofType("live.ops").length;
    expect(sent).toBeGreaterThan(1);
    // The next change waits one interval per frame just sent.
    useEditorStore.getState().moveObjectsByDelta(new Set(many.map((o) => o.id)), 0.5, 0);
    await vi.advanceTimersByTimeAsync(LIVE_SEND_INTERVAL_MS * sent - 5);
    expect(socket.ofType("live.ops")).toHaveLength(sent);
    await vi.advanceTimersByTimeAsync(10);
    expect(socket.ofType("live.ops").length).toBeGreaterThan(sent);
    h.client.stop();
  });
});

describe("access and heartbeat", () => {
  it("leaves the room for good when the server revokes access", async () => {
    const h = harness();
    const socket = await joined(h);
    socket.receive({ type: "live.ops", seq: 1, connectionId: "c-alex", userId: "u-alex", name: "Alex Murray", ops: [put(editor(T2, 8))] });
    socket.receive({ type: "live.revoked" });
    expect(useLayoutLiveStore.getState().status).toBe("off");
    expect(useLayoutLiveStore.getState().overlay.size).toBe(0);
    expect(h.others.at(-1)).toBe(0);
    socket.sent.length = 0;
    useEditorStore.getState().updateObject(T1, { positionX: 9 });
    await vi.advanceTimersByTimeAsync(LIVE_SEND_INTERVAL_MS * 2);
    expect(socket.ofType("live.ops")).toEqual([]);
    h.client.stop();
  });

  it("answers the server's heartbeat", async () => {
    const h = harness();
    const socket = await joined(h);
    socket.sent.length = 0;
    socket.receive({ type: "ping" });
    expect(socket.ofType("ping")).toHaveLength(1);
    h.client.stop();
  });
});

describe("losing the room", () => {
  it("clears what it saw, shows reconnecting, and resyncs on return", async () => {
    const h = harness();
    const socket = await joined(h);
    socket.receive({ type: "live.ops", seq: 1, connectionId: "c-alex", userId: "u-alex", name: "Alex Murray", ops: [put(editor(T2, 8))] });
    socket.close();
    expect(useLayoutLiveStore.getState().status).toBe("reconnecting");
    expect(useLayoutLiveStore.getState().overlay.size).toBe(0);
    expect(h.others.at(-1)).toBe(0);

    await vi.advanceTimersByTimeAsync(1_000);
    const again = h.sockets[1];
    expect(again).toBeDefined();
    h.fetchConfig.mockClear();
    again?.open();
    await vi.advanceTimersByTimeAsync(0);
    again?.receive({ type: "live.hello", connectionId: "c-me-2", participants: [{ ...ME, connectionId: "c-me-2" }], seq: 4 });
    await vi.advanceTimersByTimeAsync(0);
    expect(useLayoutLiveStore.getState().status).toBe("live");
    expect(h.fetchConfig).toHaveBeenCalledTimes(1);
    h.client.stop();
  });
});

describe("a room whose line dies without a word", () => {
  const MINUTE = 60_000;

  it("is left within a minute, so nobody is drawn who may have gone, and joined again", async () => {
    const h = harness();
    const socket = await joined(h);
    // Ten good minutes: the server's ping comes every 20 seconds.
    for (let passed = 0; passed < 10 * MINUTE; passed += 20_000) {
      await vi.advanceTimersByTimeAsync(20_000);
      socket.receive({ type: "ping" });
    }
    expect(h.sockets).toHaveLength(1);
    expect(useLayoutLiveStore.getState().status).toBe("live");
    // No more than before: one every 15 seconds, and one for each of the server's.
    expect(socket.ofType("ping")).toHaveLength(40 + 30);

    socket.receive({ type: "live.ops", seq: 1, connectionId: "c-alex", userId: "u-alex", name: "Alex Murray", ops: [put(editor(T2, 8))] });
    socket.dead = true;
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(useLayoutLiveStore.getState()).toMatchObject({ status: "reconnecting", participants: [] });
    expect(useLayoutLiveStore.getState().overlay.size).toBe(0);
    expect(h.others.at(-1)).toBe(0);

    await vi.advanceTimersByTimeAsync(1_000);
    const again = h.sockets[1];
    if (again === undefined) throw new Error("no second line");
    h.fetchConfig.mockClear();
    again.open();
    await vi.advanceTimersByTimeAsync(0);
    again.receive({ type: "live.hello", connectionId: "c-me-2", participants: [{ ...ME, connectionId: "c-me-2" }], seq: 4 });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.fetchConfig).toHaveBeenCalledTimes(1);

    // The browser gives the dead one up at last: the new one stands.
    socket.onclose?.();
    expect(useLayoutLiveStore.getState().status).toBe("live");
    h.client.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  // Somebody signed in who may not join the room gets no ping of the server's:
  // it only answers the page's own, and a hidden tab asks once a minute.
  it("is kept in a hidden tab for somebody not let into the room, and given up within two minutes once it is dead", async () => {
    const tab = hideTab();
    const h = harness();
    try {
      h.client.start();
      const socket = h.sockets[0];
      if (socket === undefined) throw new Error("no line");
      socket.answers = true;
      socket.open();
      await vi.advanceTimersByTimeAsync(0);
      socket.receive({ type: "authenticated" });
      await vi.advanceTimersByTimeAsync(30 * MINUTE);
      expect(h.sockets).toHaveLength(1);
      expect(socket.readyState).toBe(1);
      socket.dead = true;
      await vi.advanceTimersByTimeAsync(2 * MINUTE);
      expect(socket.readyState).toBe(2);
    } finally {
      h.client.stop();
      tab.show();
    }
  });

  it("is given up, and tried again, when nobody ever answers", async () => {
    const h = harness();
    h.client.start();
    const first = h.sockets[0];
    if (first === undefined) throw new Error("no line");
    first.dead = true;
    await vi.advanceTimersByTimeAsync(MINUTE + 1_000);
    expect(h.sockets).toHaveLength(2);
    h.client.stop();
  });
});

describe("decomposeSceneItems — the overlay never enters the saved document", () => {
  it("takes a peer's committed but not yet refetched object into the document when this person moves it (finding 4)", () => {
    const local = [editor(T1, 1)];
    const overlay = new Map([[T3, {
      key: T3, seq: 1, connectionId: "c-alex", userId: "u-alex", name: "Alex", state: editor(T3, 4), touchedAtMs: 0,
    }]]);
    const scene = [editorToPlacedItem(editor(T1, 1)), editorToPlacedItem(editor(T3, 6))];
    const result = decomposeSceneItems(scene, local, overlay);
    expect(result.map((o) => `${o.id.slice(-1)}@${String(o.positionX)}`)).toEqual(["1@1", "3@6"]);
  });

  it("keeps the local object where the scene shows a peer's state", () => {
    const local = [editor(T1, 1), editor(T2, 2)];
    useLayoutLiveStore.setState({ overlay: new Map() });
    const overlay = new Map([[T1, {
      key: T1, seq: 1, connectionId: "c-alex", userId: "u-alex", name: "Alex", state: editor(T1, 8), touchedAtMs: 0,
    }]]);
    const scene = [editorToPlacedItem(editor(T1, 8)), editorToPlacedItem(editor(T2, 6))];
    const result = decomposeSceneItems(scene, local, overlay);
    expect(result.map((o) => o.positionX)).toEqual([1, 6]);
  });

  it("drops a peer's unsaved placement and keeps an object a peer deleted", () => {
    const local = [editor(T1, 1), editor(T2, 2)];
    const overlay = new Map([
      [T2, { key: T2, seq: 1, connectionId: "c-alex", userId: "u-alex", name: "Alex", state: null, touchedAtMs: 0 }],
      ["remote:c-alex:local-4", {
        key: "remote:c-alex:local-4", seq: 2, connectionId: "c-alex", userId: "u-alex", name: "Alex",
        state: { ...editor(T3, 4), id: "remote:c-alex:local-4" }, touchedAtMs: 0,
      }],
    ]);
    const scene = [editorToPlacedItem(editor(T1, 1)), editorToPlacedItem({ ...editor(T3, 4), id: "remote:c-alex:local-4" })];
    const result = decomposeSceneItems(scene, local, overlay);
    expect(result.map((o) => o.id)).toEqual([T1, T2]);
  });
});
