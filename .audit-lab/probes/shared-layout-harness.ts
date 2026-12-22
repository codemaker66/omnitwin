import { appendFileSync, mkdirSync } from "node:fs";
import { vi } from "vitest";
import { postActionBatch } from "../../../api/action-log.js";
import { ApiError } from "../../../api/client.js";
import * as configApi from "../../../api/configurations.js";
import type { BatchObjectInput, BatchSaveResponse, Configuration, PlacedObject } from "../../../api/configurations.js";
import { scheduleAutoSave, setAutoSaveDelayOverride } from "../../../components/editor/EditorBridge.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import { beginActionLogForConfig, placedObjectToEditor, setEditorAutosaveRequester, useEditorStore } from "../../../stores/editor-store.js";
import { useLayoutLiveStore } from "../../../stores/layout-live-store.js";
import { useSelectionStore } from "../../../stores/selection-store.js";
import { CO_EDITING_AUTOSAVE_MS, LayoutLiveClient, type LiveSocket } from "../live-client.js";

// One planner with the real live client, the real editor store and the real
// autosave pace, beside a scripted colleague, on a scripted link whose room
// can drop, whose reads can fail and whose save can land unheard.

export const CONFIG = "00000000-0000-4000-8000-00000000c0f1";
const SPACE = "00000000-0000-4000-8000-000000000051";
const VENUE = "00000000-0000-4000-8000-0000000000a1";
export const ROUND_TABLE = "a1ef4d89-7786-5878-bee1-87b3fac28200";
export const MINE_ONE = "00000000-0000-4000-8000-000000000001";
export const MINE_TWO = "00000000-0000-4000-8000-000000000002";
export const THEIRS = "00000000-0000-4000-8000-000000000003";
export const START_REVISION = 2;
const HERE = { connectionId: "c-here", userId: "u-here", name: "Planner Here", role: "staff", view: null, joinedAtMs: 1 };
const THERE = { connectionId: "c-there", userId: "u-there", name: "Planner There", role: "staff", view: null, joinedAtMs: 2 };

export interface Timing {
  readonly commitMs: number;
  readonly answerMs: number;
  readonly announceMs: number;
  readonly readMs: number;
}

function wire(id: string, positionX: number): PlacedObject {
  return {
    id, configurationId: CONFIG, assetDefinitionId: ROUND_TABLE,
    positionX: String(positionX), positionY: "0", positionZ: "1",
    rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0, metadata: null,
  };
}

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
    if (this.readyState !== 1) return;
    this.onmessage?.({ data: JSON.stringify({ serverNowMs: 1_700_000_000_000, ...frame }) });
  }
}

export interface Failure { readonly status: number; readonly code: string }
export const UNAVAILABLE: Failure = { status: 503, code: "SERVICE_UNAVAILABLE" };

export interface Commit { readonly atMs: number; readonly revision: number; readonly by: "here" | "there" }

export class SharedLayout {
  readonly timing: Timing;
  revision = START_REVISION;
  objects: PlacedObject[] = [wire(MINE_ONE, 1), wire(MINE_TWO, 2), wire(THEIRS, 3)];
  readonly commits: Commit[] = [];
  readonly held: { readonly atMs: number; readonly revision: number }[] = [];
  readonly counts = { save: 0, history: 0, read: 0 };
  readonly timeline: string[] = [];
  /** Says, as a read is sent, what it fails with when its answer is due; null when it answers. */
  readFails: () => Failure | null = () => null;
  /** How long a read sent now takes. */
  readTakes: () => number = () => this.timing.readMs;
  /** Whether a save sent now fails without a commit. */
  saveFails: () => boolean = () => false;
  /** The next save commits and is announced, and its answer is lost. */
  loseNextAnswer = false;
  roomUp = true;
  /** Reads out now, and the most there have been at one time. */
  readsOut = 0;
  mostReadsOut = 0;
  /** False for someone the live room never admits: the socket opens and no welcome comes. */
  admits = true;
  /** A colleague is in the room (and the autosave at its shared pace). */
  colleague = true;
  /** How far the device's clock has been moved since the start. */
  clockMovedMs = 0;
  startedAtMs = 0;
  client: LayoutLiveClient | null = null;
  #socket: ScriptedSocket | null = null;
  #unsubscribe: (() => void) | null = null;
  #nextRow = 900;
  #seq = 0;

  constructor(timing: Timing) { this.timing = timing; }

  now(): number { return Date.now() - this.startedAtMs; }

  async open(): Promise<void> {
    vi.mocked(configApi.authBatchSave).mockReset()
      .mockImplementation((_configId, objects, expectedRevision) => this.#save(objects, expectedRevision));
    vi.mocked(configApi.getConfig).mockReset().mockImplementation(() => this.#read());
    vi.mocked(postActionBatch).mockReset().mockImplementation((_configId, batch) => {
      this.#count("history");
      return Promise.resolve({ accepted: batch.actions.length, duplicates: 0 });
    });
    setEditorAutosaveRequester(() => { scheduleAutoSave(true); });
    useEditorStore.getState().reset();
    const base = this.objects.map(placedObjectToEditor);
    useEditorStore.setState({
      configId: CONFIG, configRevision: START_REVISION, isPublicPreview: false, isOnline: true,
      objects: base, baseObjects: base, isDirty: false, isSaving: false, saveConflict: null,
      history: { past: [], future: [] },
    });
    useActionLogStore.getState().reset();
    beginActionLogForConfig(CONFIG);
    useLayoutLiveStore.getState().resetLive();
    useSelectionStore.getState().clearSelection();
    this.startedAtMs = Date.now();
    let last = START_REVISION;
    this.#unsubscribe = useEditorStore.subscribe((state) => {
      if (state.configRevision === null || state.configRevision === last) return;
      last = state.configRevision;
      this.held.push({ atMs: this.now(), revision: last });
    });
    this.client = new LayoutLiveClient({
      configId: CONFIG,
      url: "ws://test/ws/configurations/x",
      openSocket: () => this.#connect(),
      getToken: () => Promise.resolve("token"),
      fetchConfig: (configId) => configApi.getConfig(configId),
      onCoEditorsChanged: (others) => { setAutoSaveDelayOverride(others > 0 ? CO_EDITING_AUTOSAVE_MS : null); },
      now: () => Date.now() + this.clockMovedMs,
    });
    this.client.start();
    await vi.advanceTimersByTimeAsync(3_000);
    this.counts.save = 0;
    this.counts.history = 0;
    this.counts.read = 0;
    this.timeline.length = 0;
    this.held.length = 0;
    this.startedAtMs = Date.now();
  }

  async close(): Promise<void> {
    this.client?.stop();
    this.client = null;
    await vi.advanceTimersByTimeAsync(8_000);
    this.#unsubscribe?.();
    setEditorAutosaveRequester(null);
    setAutoSaveDelayOverride(null);
  }

  async until(ms: number): Promise<void> {
    const wait = this.startedAtMs + ms - Date.now();
    if (wait > 0) await vi.advanceTimersByTimeAsync(wait);
  }

  dropRoom(): void {
    this.roomUp = false;
    this.#socket?.close();
    this.#socket = null;
  }

  colleagueMoves(id: string, positionX: number, drawn = false): void {
    if (drawn) {
      this.#seq += 1;
      this.#socket?.receive({
        type: "live.ops", seq: this.#seq, connectionId: THERE.connectionId, userId: THERE.userId, name: THERE.name,
        ops: [{ kind: "put", object: {
          id, assetDefinitionId: ROUND_TABLE, positionX, positionY: 0, positionZ: 1,
          rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, sortOrder: 0, metadata: null,
        } }],
      });
    }
    this.revision += 1;
    this.objects = this.objects.map((object) => object.id === id ? { ...object, positionX: String(positionX) } : object);
    this.commits.push({ atMs: this.now(), revision: this.revision, by: "there" });
    this.#announce(this.revision, THERE.userId);
  }

  #connect(): ScriptedSocket {
    const socket = new ScriptedSocket();
    setTimeout(() => {
      if (!this.roomUp) { socket.close(); return; }
      socket.open();
      setTimeout(() => {
        if (socket.readyState !== 1) return;
        socket.receive({ type: "authenticated" });
        if (!this.admits) return;
        this.#socket = socket;
        socket.receive({ type: "live.hello", connectionId: HERE.connectionId, participants: this.colleague ? [HERE, THERE] : [HERE], seq: this.#seq });
      }, 20);
    }, 30);
    return socket;
  }

  /** As the save route stores a batch: rows it still has are rewritten, pieces without an id are new rows, under the identity they came with. */
  #store(inputs: readonly BatchObjectInput[]): PlacedObject[] {
    const existing = new Set(this.objects.map((object) => object.id));
    const row = (input: BatchObjectInput, id: string): PlacedObject => ({
      id, configurationId: CONFIG, assetDefinitionId: input.assetDefinitionId,
      positionX: String(input.positionX), positionY: String(input.positionY), positionZ: String(input.positionZ),
      rotationX: String(input.rotationX), rotationY: String(input.rotationY), rotationZ: String(input.rotationZ),
      scale: String(input.scale), sortOrder: input.sortOrder, metadata: null,
    });
    const kept: PlacedObject[] = [];
    const added: PlacedObject[] = [];
    for (const input of inputs) {
      if (input.id === undefined) {
        this.#nextRow += 1;
        const id = input.newId ?? `00000000-0000-4000-8000-${String(this.#nextRow).padStart(12, "0")}`;
        (existing.has(id) ? kept : added).push(row(input, id));
      } else if (existing.has(input.id)) kept.push(row(input, input.id));
    }
    return [...kept, ...added];
  }

  #save(inputs: readonly BatchObjectInput[], expectedRevision: number): Promise<BatchSaveResponse> {
    this.#count("save");
    const fails = this.saveFails();
    return new Promise((resolve, reject) => {
      const answer = (settle: () => void): void => { setTimeout(settle, this.timing.answerMs); };
      setTimeout(() => {
        if (fails) {
          answer(() => { reject(new ApiError(503, "Service unavailable", "SERVICE_UNAVAILABLE")); });
          return;
        }
        if (expectedRevision !== this.revision) {
          const details = { expectedRevision, currentRevision: this.revision, changedBy: null, changedAt: null };
          answer(() => { reject(new ApiError(409, "The layout has changed", "REVISION_CONFLICT", details)); });
          return;
        }
        this.revision += 1;
        this.objects = this.#store(inputs);
        this.commits.push({ atMs: this.now(), revision: this.revision, by: "here" });
        const saved = { objects: [...this.objects], revision: this.revision };
        this.#announce(this.revision, HERE.userId);
        if (this.loseNextAnswer) {
          this.loseNextAnswer = false;
          answer(() => { reject(new ApiError(0, "Network error", "NETWORK_ERROR")); });
          return;
        }
        answer(() => { resolve(saved); });
      }, this.timing.commitMs);
    });
  }

  #read(): Promise<Configuration> {
    this.#count("read");
    // How long it takes is settled first: a case may say both from one first-read flag that readFails then clears.
    const takes = this.readTakes();
    const fails = this.readFails();
    this.readsOut += 1;
    this.mostReadsOut = Math.max(this.mostReadsOut, this.readsOut);
    const config: Configuration = {
      id: CONFIG, spaceId: SPACE, venueId: VENUE, userId: null, name: "Spring dinner",
      isPublicPreview: false, revision: this.revision, objects: [...this.objects], notesIncluded: true,
    };
    return new Promise((resolve, reject) => {
      setTimeout(() => {
        this.readsOut -= 1;
        if (fails === null) resolve(config);
        else reject(new ApiError(fails.status, "The read did not answer", fails.code));
      }, takes);
    });
  }

  #announce(revision: number, actorUserId: string): void {
    const socket = this.#socket;
    const send = (): void => { socket?.receive({ type: "layout.changed", revision, actorUserId }); };
    if (this.timing.announceMs === 0) send();
    else setTimeout(send, this.timing.announceMs);
  }

  #count(kind: "save" | "history" | "read"): void {
    this.counts[kind] += 1;
    this.timeline.push(`${String(this.now())}ms ${kind}`);
  }
}

export function heldRevision(): number | null {
  return useEditorStore.getState().configRevision;
}

/** One change of this planner's and the autosave the planner's bridge schedules after it. */
export function change(id: string, positionX: number): void {
  useEditorStore.getState().bumpHistoryEpoch();
  useEditorStore.getState().updateObject(id, { positionX });
  scheduleAutoSave(true);
}

export function press(): symbol | null {
  return useEditorStore.getState().beginHistoryGesture();
}

export function release(token: symbol | null): void {
  if (token !== null) useEditorStore.getState().endHistoryGesture(token);
}

export function note(file: string, value: unknown): void {
  const out = process.env["LAB_OUT"];
  if (out === undefined) return;
  mkdirSync(`${out}/notes`, { recursive: true });
  appendFileSync(`${out}/notes/${file}`, `${JSON.stringify(value)}\n`);
}
