import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionLogBatch } from "@omnitwin/types";
import { postActionBatch } from "../../../api/action-log.js";
import { ApiError } from "../../../api/client.js";
import * as configApi from "../../../api/configurations.js";
import type { BatchObjectInput, BatchSaveResponse, Configuration, PlacedObject } from "../../../api/configurations.js";
import { scheduleAutoSave, setAutoSaveDelayOverride } from "../../../components/editor/EditorBridge.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import {
  beginActionLogForConfig,
  placedObjectToEditor,
  setEditorAutosaveRequester,
  useEditorStore,
} from "../../../stores/editor-store.js";
import { useLayoutLiveStore } from "../../../stores/layout-live-store.js";
import { useSelectionStore } from "../../../stores/selection-store.js";
import { CO_EDITING_AUTOSAVE_MS, LayoutLiveClient, type LiveSocket } from "../live-client.js";

// ---------------------------------------------------------------------------
// What a change in a shared layout costs one planner, counted by request: the
// layout's save (POST .../objects/batch), the upload of its change history
// (POST .../actions) and a read of the whole layout (GET /configurations/:id).
// Every signed-in request of a person's draws on one allowance, so these
// counts decide whether two people working in one layout are refused.
//
// The real live client, the real editor store and the planner's real autosave
// pace run against a scripted socket and a scripted API on fake timers. The
// API answers as the route does: it commits, announces the commit on the
// layout's socket (layout.changed), then answers the save. How long each leg
// takes is stated per case (LinkTiming); a read returns the layout as it
// stood when the read was sent.
// ---------------------------------------------------------------------------

vi.mock("../../../api/configurations.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../api/configurations.js")>();
  return { ...actual, getConfig: vi.fn(), authBatchSave: vi.fn() };
});
vi.mock("../../../api/action-log.js", () => ({ postActionBatch: vi.fn() }));
vi.mock("../../../api/spaces.js", () => ({
  getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))),
}));

const CONFIG = "00000000-0000-4000-8000-00000000c0f1";
const SPACE = "00000000-0000-4000-8000-000000000051";
const VENUE = "00000000-0000-4000-8000-0000000000a1";
/** The catalogue's 6ft round table. */
const ROUND_TABLE = "a1ef4d89-7786-5878-bee1-87b3fac28200";
const T1 = "00000000-0000-4000-8000-000000000001";
const T2 = "00000000-0000-4000-8000-000000000002";
const T3 = "00000000-0000-4000-8000-000000000003";
/** A piece a colleague places: the API gives every new piece a new id. */
const T4 = "00000000-0000-4000-8000-000000000004";
const START_REVISION = 2;

function wire(id: string, positionX: number): PlacedObject {
  return {
    id, configurationId: CONFIG, assetDefinitionId: ROUND_TABLE,
    positionX: String(positionX), positionY: "0", positionZ: "1",
    rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0, metadata: null,
  };
}

/** A piece as the save route stores it (the tables here carry no dressing or label). */
function stored(input: BatchObjectInput, index: number): PlacedObject {
  return {
    id: input.id ?? `00000000-0000-4000-8000-${String(900 + index).padStart(12, "0")}`,
    configurationId: CONFIG,
    assetDefinitionId: input.assetDefinitionId,
    positionX: String(input.positionX), positionY: String(input.positionY), positionZ: String(input.positionZ),
    rotationX: String(input.rotationX), rotationY: String(input.rotationY), rotationZ: String(input.rotationZ),
    scale: String(input.scale),
    sortOrder: input.sortOrder,
    metadata: null,
  };
}

function movedThird(objects: readonly PlacedObject[]): PlacedObject[] {
  return objects.map((object) => object.id === T3 ? { ...object, positionX: String(Number(object.positionX) + 1) } : object);
}

type RequestKind = "save" | "history" | "read";
type Counts = Record<RequestKind, number>;

/** How long each leg of a request takes, in milliseconds. */
interface LinkTiming {
  /** From a save leaving the planner to its commit on the server. */
  readonly commitMs: number;
  /** From the commit to the save's answer reaching the planner. */
  readonly answerMs: number;
  /** From the commit to its announcement reaching the planner. */
  readonly announceMs: number;
  /** A read of the whole layout, there and back. */
  readonly readMs: number;
}

/** The announcement first, the answer a moment behind it, a read well behind both. */
const QUICK: LinkTiming = { commitMs: 60, answerMs: 5, announceMs: 0, readMs: 120 };

class ScriptedSocket implements LiveSocket {
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  /** Frames to the hub cost no request; each ping is answered, as the API answers it. */
  send(data: string): void {
    if ((JSON.parse(data) as { readonly type: string }).type === "ping") this.receive({ type: "pong" });
  }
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

/** The layout's API, holding the one copy of the layout everyone saves to. */
class ScriptedApi {
  timing: LinkTiming = QUICK;
  socket: ScriptedSocket | null = null;
  revision = START_REVISION;
  objects: PlacedObject[] = [wire(T1, 1), wire(T2, 2), wire(T3, 3)];
  readonly counts: Counts = { save: 0, history: 0, read: 0 };
  readonly timeline: string[] = [];
  startedAtMs = 0;
  /** The next save fails at the server, committing nothing. */
  failNextSave = false;
  /** Every save fails at the server, committing nothing. */
  saveFails = false;
  /** Says, as each read is sent, the status it fails with, an answer this page cannot read, or null when it answers. */
  readFails: () => number | "unreadable" | null = () => null;
  /** The next read takes this long instead. */
  slowNextReadMs: number | null = null;
  /** Reads sent and not yet answered, and the most there have been at once. */
  readsOut = 0;
  mostReadsOut = 0;

  startCounting(): void {
    this.counts.save = 0;
    this.counts.history = 0;
    this.counts.read = 0;
    this.timeline.length = 0;
    this.startedAtMs = Date.now();
  }

  save(objects: readonly BatchObjectInput[], expectedRevision: number): Promise<BatchSaveResponse> {
    this.#count("save");
    return new Promise((resolve, reject) => {
      setTimeout(() => {
        if (this.failNextSave || this.saveFails) {
          this.failNextSave = false;
          setTimeout(() => { reject(new ApiError(503, "Service unavailable", "SERVICE_UNAVAILABLE")); }, this.timing.answerMs);
          return;
        }
        if (expectedRevision !== this.revision) {
          const details = { expectedRevision, currentRevision: this.revision, changedBy: null, changedAt: null };
          setTimeout(() => { reject(new ApiError(409, "The layout has changed", "REVISION_CONFLICT", details)); }, this.timing.answerMs);
          return;
        }
        this.revision += 1;
        this.objects = objects.map(stored);
        const answer = { objects: [...this.objects], revision: this.revision };
        this.#announce(this.revision, "u-here");
        setTimeout(() => { resolve(answer); }, this.timing.answerMs);
      }, this.timing.commitMs);
    });
  }

  read(): Promise<Configuration> {
    this.#count("read");
    const failsWith = this.readFails();
    const takesMs = this.slowNextReadMs ?? this.timing.readMs;
    this.slowNextReadMs = null;
    this.readsOut += 1;
    this.mostReadsOut = Math.max(this.mostReadsOut, this.readsOut);
    const config: Configuration = {
      id: CONFIG, spaceId: SPACE, venueId: VENUE, userId: null, name: "Spring dinner",
      isPublicPreview: false, revision: this.revision, objects: [...this.objects], notesIncluded: true,
    };
    return new Promise((resolve, reject) => {
      setTimeout(() => {
        this.readsOut -= 1;
        if (failsWith === null) resolve(config);
        else if (failsWith === "unreadable") reject(new ApiError(0, "Server returned an unexpected response shape", "RESPONSE_VALIDATION_ERROR"));
        else reject(new ApiError(failsWith, "The read did not answer", failsWith === 403 ? "FORBIDDEN" : "SERVICE_UNAVAILABLE"));
      }, takesMs);
    });
  }

  /** When each read was sent, in milliseconds after counting started. */
  readTimes(): number[] {
    return this.timeline.filter((entry) => entry.endsWith(" read")).map((entry) => Number.parseInt(entry, 10));
  }

  history(batch: ActionLogBatch): Promise<{ readonly accepted: number; readonly duplicates: number }> {
    this.#count("history");
    return Promise.resolve({ accepted: batch.actions.length, duplicates: 0 });
  }

  /** A colleague's save commits (by default a move of the third table) and is announced. */
  colleagueSaves(edit: (objects: readonly PlacedObject[]) => PlacedObject[] = movedThird): void {
    this.revision += 1;
    this.objects = edit(this.objects);
    this.#announce(this.revision, "u-there");
  }

  #announce(revision: number, actorUserId: string): void {
    const send = (): void => { this.socket?.receive({ type: "layout.changed", revision, actorUserId }); };
    if (this.timing.announceMs === 0) send();
    else setTimeout(send, this.timing.announceMs);
  }

  #count(kind: RequestKind): void {
    this.counts[kind] += 1;
    this.timeline.push(`${String(Date.now() - this.startedAtMs)}ms ${kind}`);
  }
}

const HERE = { connectionId: "c-here", userId: "u-here", name: "Planner Here", role: "staff", view: null, joinedAtMs: 1 };
const THERE = { connectionId: "c-there", userId: "u-there", name: "Planner There", role: "staff", view: null, joinedAtMs: 2 };

let api = new ScriptedApi();
let client: LayoutLiveClient | null = null;
let sockets: ScriptedSocket[] = [];

/** The live room's welcome, with the colleague in it. */
function hello(socket: ScriptedSocket): void {
  socket.receive({ type: "authenticated" });
  socket.receive({ type: "live.hello", connectionId: HERE.connectionId, participants: [HERE, THERE], seq: 0 });
}

/** This planner opens the layout with a colleague in it; counting starts once the join has settled. */
async function join(timing: LinkTiming): Promise<void> {
  api.timing = timing;
  sockets = [];
  client = new LayoutLiveClient({
    configId: CONFIG,
    url: "ws://test/ws/configurations/x",
    openSocket: () => {
      const socket = new ScriptedSocket();
      sockets.push(socket);
      return socket;
    },
    getToken: () => Promise.resolve("token"),
    fetchConfig: (configId) => configApi.getConfig(configId),
    // As the planner's live layer sets the autosave pace.
    onCoEditorsChanged: (others) => { setAutoSaveDelayOverride(others > 0 ? CO_EDITING_AUTOSAVE_MS : null); },
    now: () => Date.now(),
  });
  client.start();
  const socket = sockets.at(-1);
  if (socket === undefined) throw new Error("no socket");
  api.socket = socket;
  socket.open();
  await vi.advanceTimersByTimeAsync(0);
  hello(socket);
  await vi.advanceTimersByTimeAsync(1_000);
  api.startCounting();
}

function revisionHeld(): number | null {
  return useEditorStore.getState().configRevision;
}

function positionOf(id: string): number | undefined {
  return useEditorStore.getState().objects.find((object) => object.id === id)?.positionX;
}

/** Let the fake clock run to this many milliseconds after counting started. */
async function until(ms: number): Promise<void> {
  const wait = api.startedAtMs + ms - Date.now();
  if (wait > 0) await vi.advanceTimersByTimeAsync(wait);
}

/** One gesture of this planner's, then the autosave the planner's bridge schedules after it. */
function change(id: string, positionX: number): void {
  useEditorStore.getState().bumpHistoryEpoch();
  useEditorStore.getState().updateObject(id, { positionX });
  scheduleAutoSave(true);
}

function expectCounts(expected: Counts): void {
  expect({ ...api.counts }, `requests in order: ${api.timeline.join(", ")}`).toEqual(expected);
}

beforeEach(() => {
  vi.useFakeTimers();
  api = new ScriptedApi();
  vi.mocked(configApi.authBatchSave).mockReset()
    .mockImplementation((_configId, objects, expectedRevision) => api.save(objects, expectedRevision));
  vi.mocked(configApi.getConfig).mockReset().mockImplementation(() => api.read());
  vi.mocked(postActionBatch).mockReset().mockImplementation((_configId, batch) => api.history(batch));
  setEditorAutosaveRequester(() => { scheduleAutoSave(true); });
  useEditorStore.getState().reset();
  const base = api.objects.map(placedObjectToEditor);
  useEditorStore.setState({
    configId: CONFIG, configRevision: START_REVISION, isPublicPreview: false, isOnline: true,
    objects: base, baseObjects: base, isDirty: false, isSaving: false,
    history: { past: [], future: [] },
  });
  useActionLogStore.getState().reset();
  beginActionLogForConfig(CONFIG);
  useLayoutLiveStore.getState().resetLive();
  useSelectionStore.getState().clearSelection();
});

afterEach(() => {
  client?.stop();
  client = null;
  setEditorAutosaveRequester(null);
  setAutoSaveDelayOverride(null);
  vi.useRealTimers();
});

describe("what a change in a shared layout costs this planner, by request", () => {
  it("its own save announced before the answer: one save, one history upload, no read", async () => {
    await join(QUICK);
    change(T1, 5);
    await until(5_000);
    expectCounts({ save: 1, history: 1, read: 0 });
  });

  it("its own save announced before an answer that comes after a read would: one save, one history upload, no read", async () => {
    await join({ commitMs: 60, answerMs: 450, announceMs: 0, readMs: 120 });
    change(T1, 5);
    await until(5_000);
    expectCounts({ save: 1, history: 1, read: 0 });
  });

  it("its own save announced after the answer: one save, one history upload, no read", async () => {
    await join({ commitMs: 60, answerMs: 0, announceMs: 10, readMs: 120 });
    change(T1, 5);
    await until(5_000);
    expectCounts({ save: 1, history: 1, read: 0 });
  });

  it("a change whose save is asked for while the one before is in flight: two saves, two history uploads, no read", async () => {
    await join({ commitMs: 450, answerMs: 5, announceMs: 0, readMs: 120 });
    change(T1, 5);
    // The first save leaves at the autosave pace; this change comes while it is out.
    await until(CO_EDITING_AUTOSAVE_MS + 10);
    change(T2, 6);
    await until(6_000);
    expectCounts({ save: 2, history: 2, read: 0 });
  });

  it("a colleague's save: one read", async () => {
    await join(QUICK);
    api.colleagueSaves();
    await until(5_000);
    expectCounts({ save: 0, history: 0, read: 1 });
  });

  it("a burst of five colleague's saves twenty milliseconds apart: two reads", async () => {
    await join(QUICK);
    for (let index = 0; index < 5; index += 1) {
      await until(index * 20);
      api.colleagueSaves();
    }
    await until(5_000);
    expectCounts({ save: 0, history: 0, read: 2 });
  });

  it("a colleague's save while this planner holds a drag for three seconds: one read, then the drag's save", async () => {
    await join(QUICK);
    const token = useEditorStore.getState().beginHistoryGesture();
    useEditorStore.getState().updateObject(T1, { positionX: 5 });
    await until(100);
    api.colleagueSaves();
    await until(3_100);
    if (token !== null) useEditorStore.getState().endHistoryGesture(token);
    await until(8_000);
    expectCounts({ save: 1, history: 1, read: 1 });
  });

  it("two planners each making a change every two seconds for a minute: ninety requests of this planner's", async () => {
    await join(QUICK);
    for (let index = 0; index < 30; index += 1) {
      await until(index * 2_000);
      change(T1, 10 + index);
      await until(index * 2_000 + 1_000);
      api.colleagueSaves();
    }
    await until(65_000);
    expectCounts({ save: 30, history: 30, read: 30 });
  });
});

/** The announcement first, the save's answer well after a read would have come back. */
const SLOW_ANSWER: LinkTiming = { commitMs: 60, answerMs: 450, announceMs: 0, readMs: 120 };
/** A read longer than the pause between two drags. */
const SLOW_READ: LinkTiming = { commitMs: 60, answerMs: 5, announceMs: 0, readMs: 300 };

/** A pointer gesture begins at `fromMs` and moves the piece. */
async function dragStart(fromMs: number, id: string, positionX: number): Promise<symbol | null> {
  await until(fromMs);
  const token = useEditorStore.getState().beginHistoryGesture();
  useEditorStore.getState().updateObject(id, { positionX });
  return token;
}

/** A pointer gesture from `fromMs` to `toMs` that moves the piece. */
async function drag(fromMs: number, toMs: number, id: string, positionX: number): Promise<void> {
  const token = await dragStart(fromMs, id, positionX);
  await until(toMs);
  if (token !== null) useEditorStore.getState().endHistoryGesture(token);
}

describe("a read that waits for the document misses nothing", () => {
  it("reads a colleague's save announced while this planner's own save is out, once that save settles", async () => {
    await join(SLOW_ANSWER);
    change(T1, 5);
    await until(600);
    api.colleagueSaves();
    await until(5_000);
    expectCounts({ save: 1, history: 1, read: 1 });
    expect(revisionHeld()).toBe(START_REVISION + 2);
  });

  it("reads once for two colleague's saves announced while its own save is out", async () => {
    await join(SLOW_ANSWER);
    change(T1, 5);
    await until(600);
    api.colleagueSaves();
    await until(700);
    api.colleagueSaves();
    await until(5_000);
    expectCounts({ save: 1, history: 1, read: 1 });
    expect(revisionHeld()).toBe(START_REVISION + 3);
  });

  it("reads after its own save fails, when a colleague's save was announced meanwhile, and saves the work on it", async () => {
    await join(SLOW_ANSWER);
    api.failNextSave = true;
    change(T1, 5);
    await until(600);
    api.colleagueSaves();
    await until(6_000);
    expectCounts({ save: 2, history: 1, read: 1 });
    expect(revisionHeld()).toBe(START_REVISION + 2);
    expect(useEditorStore.getState().isDirty).toBe(false);
    expect(positionOf(T1)).toBeCloseTo(5);
  });

  it("reads once when its own save meets a conflict: the store's own read, and no other", async () => {
    await join(QUICK);
    change(T1, 5);
    // The colleague's save commits while this planner's save is on its way.
    await until(430);
    api.colleagueSaves();
    await until(5_000);
    expectCounts({ save: 2, history: 1, read: 1 });
    expect(revisionHeld()).toBe(START_REVISION + 2);
  });

  it("reads once a gesture is cancelled with nothing moved, and nothing while it is held", async () => {
    await join(QUICK);
    const token = useEditorStore.getState().beginHistoryGesture();
    await until(100);
    api.colleagueSaves();
    await until(1_000);
    expectCounts({ save: 0, history: 0, read: 0 });
    if (token !== null) useEditorStore.getState().endHistoryGesture(token);
    await until(1_200);
    expect(revisionHeld()).toBe(START_REVISION + 1);
    await until(5_000);
    expectCounts({ save: 0, history: 0, read: 1 });
  });

  it("finds within a second a gesture cleared by a key press that changes nothing, where the store does not change", async () => {
    await join(QUICK);
    useEditorStore.getState().beginHistoryGesture();
    await until(100);
    api.colleagueSaves();
    await until(1_000);
    // As a keyboard edit's fence does: the gesture is let go without a word to the store.
    useEditorStore.getState().bumpHistoryEpoch();
    await vi.advanceTimersByTimeAsync(0);
    expectCounts({ save: 0, history: 0, read: 0 });
    await until(2_200);
    expect(revisionHeld()).toBe(START_REVISION + 1);
    await until(5_000);
    expectCounts({ save: 0, history: 0, read: 1 });
  });

  it("holds a piece for a minute while a colleague saves thirty times: no read then, one when it is let go", async () => {
    await join(QUICK);
    const token = useEditorStore.getState().beginHistoryGesture();
    useEditorStore.getState().updateObject(T1, { positionX: 5 });
    for (let index = 0; index < 30; index += 1) {
      await until(100 + index * 2_000);
      api.colleagueSaves();
    }
    await until(60_000);
    expectCounts({ save: 0, history: 0, read: 0 });
    if (token !== null) useEditorStore.getState().endHistoryGesture(token);
    await until(65_000);
    expectCounts({ save: 1, history: 1, read: 1 });
    expect(revisionHeld()).toBe(START_REVISION + 31);
    expect(positionOf(T1)).toBeCloseTo(5);
  });

  it("keeps a copy that answers while its own save is out, and drops it once a later revision is held", async () => {
    await join(QUICK);
    change(T1, 5);
    // Read at once; it answers while this planner's save is out, and that save meets a conflict and is sent again.
    await until(300);
    api.colleagueSaves();
    await until(5_000);
    expectCounts({ save: 2, history: 1, read: 2 });
    expect(revisionHeld()).toBe(START_REVISION + 2);
    expect(positionOf(T1)).toBeCloseTo(5);
  });

  it("adopts a copy that answered during the next drag when that drag ends, without reading again", async () => {
    await join(SLOW_READ);
    const first = await dragStart(0, T1, 5);
    // Announced during the first drag; read as it ends; answers during the second.
    await until(100);
    api.colleagueSaves();
    await until(900);
    if (first !== null) useEditorStore.getState().endHistoryGesture(first);
    for (let index = 1; index < 5; index += 1) await drag(index * 1_000, index * 1_000 + 900, T1, 5 + index);
    await until(8_000);
    expect(api.counts.read).toBe(1);
    expect(revisionHeld()).toBe(START_REVISION + 2);
    expect(positionOf(T1)).toBeCloseTo(9);
  });

  it("adopts a kept copy when the drag ends though a later save was announced, then reads once for that save", async () => {
    await join(SLOW_READ);
    const first = await dragStart(0, T1, 5);
    await until(100);
    api.colleagueSaves();
    await until(900);
    if (first !== null) useEditorStore.getState().endHistoryGesture(first);
    const second = await dragStart(1_000, T1, 6);
    // The copy came back at 1200, during the second drag; this save is announced after it.
    await until(1_600);
    api.colleagueSaves();
    await until(1_900);
    if (second !== null) useEditorStore.getState().endHistoryGesture(second);
    await vi.advanceTimersByTimeAsync(0);
    expect(revisionHeld()).toBe(START_REVISION + 1);
    await until(8_000);
    expectCounts({ save: 1, history: 1, read: 2 });
    expect(revisionHeld()).toBe(START_REVISION + 3);
    expect(positionOf(T1)).toBeCloseTo(6);
  });

  it("leaves a piece a colleague removed, and the new one they placed, as one fresh read would, when a copy waited", async () => {
    await join(SLOW_READ);
    const first = await dragStart(0, T1, 5);
    await until(100);
    api.colleagueSaves((objects) => objects.filter((object) => object.id !== T2));
    await until(900);
    if (first !== null) useEditorStore.getState().endHistoryGesture(first);
    const token = await dragStart(1_000, T2, 7);
    // The copy without the piece came back at 1200; the new piece is placed after it.
    await until(1_600);
    api.colleagueSaves((objects) => [...objects, wire(T4, 2)]);
    await until(1_900);
    if (token !== null) useEditorStore.getState().endHistoryGesture(token);
    await until(2_300);
    expect(revisionHeld()).toBe(START_REVISION + 2);
    expect(positionOf(T2)).toBeUndefined();
    expect(positionOf(T4)).toBeDefined();
    expect(useLayoutLiveStore.getState().notice?.text).toBe("Someone else removed the table you changed");
  });

  it("takes in a busy colleague's saves after every long drag on a slow link", async () => {
    await join({ commitMs: 400, answerMs: 400, announceMs: 100, readMs: 800 });
    const steps: { readonly at: number; readonly release?: true; readonly run: () => void }[] = [];
    const heldAtRelease: (number | null)[] = [];
    let token: symbol | null = null;
    for (let index = 0; index * 3_300 + 3_000 <= 60_000; index += 1) {
      steps.push({ at: index * 3_300, run: () => {
        token = useEditorStore.getState().beginHistoryGesture();
        useEditorStore.getState().updateObject(T1, { positionX: 10 + index });
      } });
      steps.push({ at: index * 3_300 + 3_000, release: true, run: () => {
        if (token !== null) useEditorStore.getState().endHistoryGesture(token);
      } });
    }
    for (let index = 0; index < 30; index += 1) steps.push({ at: 1_000 + index * 2_000, run: () => { api.colleagueSaves(); } });
    steps.sort((a, b) => a.at - b.at);
    for (const step of steps) {
      await until(step.at);
      step.run();
      if (step.release === true) {
        await vi.advanceTimersByTimeAsync(0);
        heldAtRelease.push(revisionHeld());
      }
    }
    // From the second drag on, each release takes in what the read during that drag brought.
    const rises = heldAtRelease.slice(1).map((held, index) => (held ?? 0) > (heldAtRelease[index] ?? 0));
    expect(rises, `held at each release: ${heldAtRelease.join(", ")}`).toEqual(rises.map(() => true));
  });

  it("reads afresh, once, when the room comes back during a held gesture and the gesture ends", async () => {
    await join(QUICK);
    const token = useEditorStore.getState().beginHistoryGesture();
    useEditorStore.getState().updateObject(T1, { positionX: 5 });
    await until(100);
    api.colleagueSaves();
    await until(500);
    sockets[0]?.close();
    await until(1_600);
    const again = sockets[1];
    if (again === undefined) throw new Error("no second socket");
    api.socket = again;
    again.open();
    await vi.advanceTimersByTimeAsync(0);
    hello(again);
    await until(3_000);
    expectCounts({ save: 0, history: 0, read: 0 });
    if (token !== null) useEditorStore.getState().endHistoryGesture(token);
    await until(6_000);
    expectCounts({ save: 1, history: 1, read: 1 });
    expect(revisionHeld()).toBe(START_REVISION + 2);
  });

  it("reads and adopts nothing once the layout is closed while a read waits", async () => {
    await join(QUICK);
    const token = useEditorStore.getState().beginHistoryGesture();
    useEditorStore.getState().updateObject(T1, { positionX: 5 });
    await until(100);
    api.colleagueSaves();
    await until(500);
    client?.stop();
    client = null;
    await until(1_000);
    if (token !== null) useEditorStore.getState().endHistoryGesture(token);
    await until(2_000);
    api.colleagueSaves();
    await until(2_500);
    expectCounts({ save: 0, history: 0, read: 0 });
    expect(revisionHeld()).toBe(START_REVISION);
  });
});

/** Each wait after reads that fail in a row, as the client keeps them. */
const READ_WAITS_MS = [2_000, 4_000, 8_000, 16_000, 30_000];

describe("a read that fails is owed until one answers", () => {
  it("reads a colleague's save announced while a read that fails was out, once the first wait is over", async () => {
    await join({ ...QUICK, readMs: 400 });
    let failures = 1;
    api.readFails = () => (failures-- > 0 ? 503 : null);
    api.colleagueSaves();
    await until(200);
    api.colleagueSaves();
    await until(2_300);
    expect(api.counts.read).toBe(1);
    await until(5_000);
    expect(revisionHeld()).toBe(START_REVISION + 2);
    expectCounts({ save: 0, history: 0, read: 2 });
  });

  it("reads again after one failure though nobody saves again", async () => {
    await join(QUICK);
    let failures = 1;
    api.readFails = () => (failures-- > 0 ? 503 : null);
    api.colleagueSaves();
    await until(5_000);
    expect(revisionHeld()).toBe(START_REVISION + 1);
    expectCounts({ save: 0, history: 0, read: 2 });
  });

  it("waits longer after each failure on a link dead for five minutes, whatever the planner does", async () => {
    await join(QUICK);
    api.readFails = () => 503;
    api.saveFails = true;
    api.colleagueSaves();
    for (let index = 0; index < 150; index += 1) {
      await until(1_000 + index * 2_000);
      change(T1, 10 + index);
    }
    await until(300_000);
    const times = api.readTimes();
    const gaps = times.slice(1).map((at, index) => at - (times[index] ?? 0));
    const waits = gaps.map((_gap, index) => (READ_WAITS_MS[Math.min(index, READ_WAITS_MS.length - 1)] ?? 0) + QUICK.readMs);
    // Each read goes once its wait is over, at the next change or sweep: within a second of it.
    expect(gaps.every((gap, index) => gap >= (waits[index] ?? 0) && gap <= (waits[index] ?? 0) + 1_000), `reads at ${times.join(", ")}`).toBe(true);
    expect(times.length).toBeLessThanOrEqual(14);
    expect(revisionHeld()).toBe(START_REVISION);
  });

  it("does not try a refused read again by itself; the next announcement asks once", async () => {
    await join(QUICK);
    let refusals = 1;
    api.readFails = () => (refusals-- > 0 ? 403 : null);
    api.colleagueSaves();
    await until(60_000);
    expectCounts({ save: 0, history: 0, read: 1 });
    api.colleagueSaves();
    await until(61_000);
    expectCounts({ save: 0, history: 0, read: 2 });
    expect(revisionHeld()).toBe(START_REVISION + 2);
  });
});

describe("the room drops", () => {
  it("reads, once the piece is let go, a save made while the room was down that came back during the hold", async () => {
    await join(QUICK);
    const token = useEditorStore.getState().beginHistoryGesture();
    await until(100);
    sockets[0]?.close();
    await until(300);
    // Announced into a room that is down: nobody hears it.
    api.colleagueSaves();
    await until(1_500);
    const again = sockets[1];
    if (again === undefined) throw new Error("no second socket");
    api.socket = again;
    again.open();
    await vi.advanceTimersByTimeAsync(0);
    hello(again);
    await until(5_000);
    expect(revisionHeld()).toBe(START_REVISION);
    expectCounts({ save: 0, history: 0, read: 0 });
    if (token !== null) useEditorStore.getState().endHistoryGesture(token);
    await until(6_000);
    expect(revisionHeld()).toBe(START_REVISION + 1);
    expectCounts({ save: 0, history: 0, read: 1 });
  });

  it("reads, once its own save settles, a save made while the room was down that came back during that save", async () => {
    await join({ commitMs: 60, answerMs: 1_500, announceMs: 0, readMs: 120 });
    change(T1, 5);
    // The save leaves at 400 and commits at 460; the room drops before its announcement.
    await until(420);
    sockets[0]?.close();
    await until(1_000);
    api.colleagueSaves();
    await until(1_500);
    const again = sockets[1];
    if (again === undefined) throw new Error("no second socket");
    api.socket = again;
    again.open();
    await vi.advanceTimersByTimeAsync(0);
    hello(again);
    await until(1_900);
    expectCounts({ save: 1, history: 0, read: 0 });
    await until(5_000);
    expect(revisionHeld()).toBe(START_REVISION + 2);
    expectCounts({ save: 1, history: 1, read: 1 });
  });

  it("adopts a copy kept during a drag when the drag ends, though the room dropped meanwhile and is still down", async () => {
    await join(SLOW_READ);
    const first = await dragStart(0, T1, 5);
    await until(100);
    api.colleagueSaves();
    await until(900);
    if (first !== null) useEditorStore.getState().endHistoryGesture(first);
    const second = await dragStart(1_000, T1, 6);
    // The read sent at 900 answers at 1200, during the second drag.
    await until(1_500);
    sockets[0]?.close();
    await until(2_000);
    if (second !== null) useEditorStore.getState().endHistoryGesture(second);
    await vi.advanceTimersByTimeAsync(0);
    expect(revisionHeld()).toBe(START_REVISION + 1);
    expectCounts({ save: 0, history: 0, read: 1 });
  });
});

describe("news that comes while a read is out or waiting", () => {
  it("reads once more when a colleague's save was announced while a read that is refused was out", async () => {
    await join({ ...QUICK, readMs: 400 });
    let refusals = 1;
    api.readFails = () => (refusals-- > 0 ? 403 : null);
    api.colleagueSaves();
    await until(200);
    api.colleagueSaves();
    await until(1_000);
    expect(revisionHeld()).toBe(START_REVISION + 2);
    expectCounts({ save: 0, history: 0, read: 2 });
  });

  it("reads at once on rejoining though an older read is still out, and that read's failure later says nothing", async () => {
    await join(QUICK);
    let failures = 1;
    api.readFails = () => (failures-- > 0 ? 503 : null);
    api.slowNextReadMs = 20_000;
    api.colleagueSaves();
    await until(100);
    sockets[0]?.close();
    await until(1_500);
    const again = sockets[1];
    if (again === undefined) throw new Error("no second socket");
    api.socket = again;
    again.open();
    await vi.advanceTimersByTimeAsync(0);
    hello(again);
    await until(2_000);
    expect(revisionHeld()).toBe(START_REVISION + 1);
    // The older read fails at 20 s; a save announced after it is read at once.
    await until(21_000);
    api.colleagueSaves();
    await until(21_300);
    expect(revisionHeld()).toBe(START_REVISION + 2);
    expectCounts({ save: 0, history: 0, read: 3 });
  });

  it("never has more than two reads out at once in a room that keeps dropping over a slow link, and ends on the latest layout", async () => {
    await join(QUICK);
    api.timing = { ...QUICK, readMs: 20_000 };
    api.colleagueSaves();
    // The room drops a fifth of a second after each return, every two seconds.
    for (let index = 0; index < 25; index += 1) {
      await until(500 + index * 2_000);
      sockets.at(-1)?.close();
      await until(2_300 + index * 2_000);
      const again = sockets.at(-1);
      if (again === undefined) throw new Error("no socket after a drop");
      api.socket = again;
      again.open();
      await vi.advanceTimersByTimeAsync(0);
      hello(again);
    }
    api.colleagueSaves();
    await until(51_000);
    expect(api.mostReadsOut, api.timeline.join(", ")).toBe(2);
    api.timing = QUICK;
    await until(100_000);
    expect(revisionHeld()).toBe(START_REVISION + 2);
    expect(api.readsOut).toBe(0);
  });

  it("starts the waits from the beginning on rejoining: one failure then costs two seconds, not thirty", async () => {
    await join(QUICK);
    let failures = 6;
    api.readFails = () => (failures-- > 0 ? 503 : null);
    api.colleagueSaves();
    // Five reads fail, at about 0, 3, 8, 17 and 34 s; the next would wait 30 s.
    await until(39_000);
    expect(api.counts.read).toBe(5);
    sockets[0]?.close();
    await until(40_100);
    const again = sockets[1];
    if (again === undefined) throw new Error("no second socket");
    api.socket = again;
    again.open();
    await vi.advanceTimersByTimeAsync(0);
    hello(again);
    // The join's own read fails too; the next goes after two seconds and answers.
    await until(45_000);
    expect(revisionHeld()).toBe(START_REVISION + 1);
    expectCounts({ save: 0, history: 0, read: 7 });
  });

  it("does not let a clock set back hold reads up", async () => {
    await join(QUICK);
    let failures = 1;
    api.readFails = () => (failures-- > 0 ? 503 : null);
    api.colleagueSaves();
    await until(1_000);
    vi.setSystemTime(Date.now() - 600_000);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(revisionHeld()).toBe(START_REVISION + 1);
    expect(api.counts.read).toBe(2);
  });

  it("does not ask again by itself for an answer this page cannot read; the next announcement asks once", async () => {
    await join(QUICK);
    api.readFails = () => "unreadable";
    api.colleagueSaves();
    await until(60_000);
    expectCounts({ save: 0, history: 0, read: 1 });
    api.colleagueSaves();
    await until(61_000);
    expectCounts({ save: 0, history: 0, read: 2 });
  });

  it("is caught up within a few seconds of a 35-second bad patch while colleagues save, without a stream of reads", async () => {
    await join(QUICK);
    api.readFails = () => (Date.now() - api.startedAtMs < 35_000 ? 503 : null);
    for (let index = 0; index < 20; index += 1) {
      await until(index * 2_000);
      api.colleagueSaves();
    }
    await until(39_500);
    expect(revisionHeld(), api.timeline.join(", ")).toBe(api.revision);
    expect(api.counts.read).toBeLessThanOrEqual(20);
  });
});
