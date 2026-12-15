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
  send(): void { /* frames to the hub cost no request */ }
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
    const config: Configuration = {
      id: CONFIG, spaceId: SPACE, venueId: VENUE, userId: null, name: "Spring dinner",
      isPublicPreview: false, revision: this.revision, objects: [...this.objects], notesIncluded: true,
    };
    return new Promise((resolve) => { setTimeout(() => { resolve(config); }, this.timing.readMs); });
  }

  history(batch: ActionLogBatch): Promise<{ readonly accepted: number; readonly duplicates: number }> {
    this.#count("history");
    return Promise.resolve({ accepted: batch.actions.length, duplicates: 0 });
  }

  /** A colleague's save commits a move of the third table and is announced. */
  colleagueSaves(): void {
    this.revision += 1;
    this.objects = this.objects.map((object) => object.id === T3
      ? { ...object, positionX: String(Number(object.positionX) + 1) }
      : object);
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

/** This planner opens the layout with a colleague in it; counting starts once the join has settled. */
async function join(timing: LinkTiming): Promise<void> {
  api.timing = timing;
  const sockets: ScriptedSocket[] = [];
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
  socket.receive({ type: "authenticated" });
  socket.receive({ type: "live.hello", connectionId: HERE.connectionId, participants: [HERE, THERE], seq: 0 });
  await vi.advanceTimersByTimeAsync(1_000);
  api.startCounting();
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
