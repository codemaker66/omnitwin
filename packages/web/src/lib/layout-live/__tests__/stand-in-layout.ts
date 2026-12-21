import { vi } from "vitest";
import { z } from "zod";
import type { BatchObjectInput, Configuration, ObjectMetadata, PlacedObject } from "../../../api/configurations.js";
import type { EditorObject } from "../../../stores/editor-store.js";
import type { LayoutLiveClient, LiveSocket } from "../live-client.js";

// ---------------------------------------------------------------------------
// One layout as planners meet it: the real API client over a stand-in for the
// API, the real editor store at the real autosave pace, and the real live
// client in a stand-in of its room. The stand-in stores a save whole or not at
// all, against the revision it names, stores a new piece under the identity
// its planner sent (as the API does: a row of this layout already under it is
// that row, one that is another layout's refuses the save whole, and a piece
// named by an id and an identity both, or by one that is not a uuid, is refused
// as malformed before the revision is read) or, as an older
// API does, under an id of its own; rounds as the database's columns do, names
// who made the revision a refused save met, announces every commit to the
// room, relays the room's live drawing, and can lose any answer: before the
// commit, or after it. As the API does, it can refuse a signed-in person the
// room in silence: their socket stays open and hears nothing.
// ---------------------------------------------------------------------------

export const CONFIG = "00000000-0000-4000-8000-00000000c0f1";
const SPACE = "00000000-0000-4000-8000-000000000051";
const VENUE = "00000000-0000-4000-8000-0000000000a1";
export const ROUND_TABLE = "a1ef4d89-7786-5878-bee1-87b3fac28200";
export const BANQUET_CHAIR = "4dfcae64-b6e3-54f8-817f-af041edab935";
/** Three tables the layout holds when it opens, at x 1, 2 and 3. */
export const FIRST = "00000000-0000-4000-8000-000000000001";
export const SECOND = "00000000-0000-4000-8000-000000000002";
export const THIRD = "00000000-0000-4000-8000-000000000003";
export const START_REVISION = 2;

/** How a save ends. */
export type SaveFate =
  | "answered"
  /** Stored; the connection drops before its answer arrives. */
  | "dropped-after-commit"
  /** Stored; a gateway gives up on it and answers 502. */
  | "gateway-after-commit"
  /** Stored; its answer is cut off and cannot be read. */
  | "cut-off-after-commit"
  /** Stored; its answer is not of the shape this page reads. */
  | "misshapen-after-commit"
  /** Stored; the browser sends it again by itself, and the second copy is refused for the revision the first made. */
  | "sent-twice-after-commit"
  /** It never reaches the server: no answer. */
  | "dropped-before-commit"
  /** A gateway refuses it before the server stores anything (503). */
  | "unavailable";

/** A save as it reaches the stand-in: who sent it, the revision it names, and the pieces it carries. */
export interface SaveRequest {
  readonly person: string;
  readonly expectedRevision: number;
  readonly objects: readonly BatchObjectInput[];
}

/**
 * Test support for a rig that decides when each step of a save happens. The stand-in holds a save at the instant the store
 * would take it, and again at the instant its answer would go; with no gate set it waits as its timing says, as it always did.
 */
export interface StandInGate {
  /** The save has arrived. Settles when the rig lets it reach the store, with how it ends (as the fate of a save does). */
  readonly commit: (request: SaveRequest) => Promise<SaveFate>;
  /** The store has decided. Settles when the rig lets the answer go, or be lost as the fate says. */
  readonly answer: (request: SaveRequest) => Promise<void>;
}

export interface Timing {
  readonly commitMs: number;
  readonly answerMs: number;
  readonly announceMs: number;
  readonly readMs: number;
}

export const QUICK: Timing = { commitMs: 60, answerMs: 5, announceMs: 0, readMs: 120 };

export interface Person {
  readonly userId: string;
  readonly name: string;
}

/** One stored revision: who made it, whether its answer reached them, the rows it placed, and the rows it moved or removed. */
export interface Commit {
  readonly revision: number;
  readonly by: string;
  readonly heard: boolean;
  /** When it was stored, and every row as it stored them. */
  readonly atMs: number;
  readonly rows: readonly PlacedObject[];
  readonly placed: readonly string[];
  readonly moved: readonly string[];
  readonly removed: readonly string[];
}

/** Where a row was placed: the revision, who placed it, and where it stood across the room then. */
export interface Placing {
  readonly revision: number;
  readonly by: string;
  readonly positionX: number;
}

/** A table as the layout opens with it. */
export function storedTable(id: string, positionX: number, positionZ = 1): PlacedObject {
  return {
    id, configurationId: CONFIG, assetDefinitionId: ROUND_TABLE,
    positionX: positionX.toFixed(3), positionY: "0.000", positionZ: positionZ.toFixed(3),
    rotationX: "0.00000", rotationY: "0.00000", rotationZ: "0.00000", scale: "1.000", sortOrder: 0, metadata: null,
  };
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

/** An answer as the API client reads one: its status, and a body read once. */
function reply(status: number, read: () => Promise<unknown>): Response {
  return { ok: status >= 200 && status < 300, status, json: read, headers: new Headers() } as Response;
}

function json(status: number, body: unknown): Response {
  const text = JSON.stringify(body);
  return reply(status, () => Promise.resolve(JSON.parse(text)));
}

/** A body that cannot be read as JSON: an HTML error page, or an answer cut off. */
function unreadable(status: number): Response {
  return reply(status, () => Promise.reject(new SyntaxError("Unexpected end of JSON input")));
}

function lostOnTheWay(): TypeError {
  return new TypeError("Failed to fetch");
}

const ANSWER_LOST: ReadonlySet<SaveFate> = new Set(["dropped-after-commit", "dropped-before-commit"]);

/** An id or identity as the API's batch routes take one. */
const A_UUID = z.uuid();

function samePlace(a: PlacedObject, b: PlacedObject): boolean {
  return a.positionX === b.positionX && a.positionY === b.positionY && a.positionZ === b.positionZ
    && a.rotationX === b.rotationX && a.rotationY === b.rotationY && a.rotationZ === b.rotationZ && a.scale === b.scale;
}

class StandInSocket implements LiveSocket {
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  connectionId: string | null = null;
  joinedAtMs = 0;

  constructor(private readonly server: StandInServer, readonly person: Person) {}

  send(data: string): void {
    if (this.readyState === 1) this.server.hear(this, data);
  }

  close(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.server.leave(this);
    this.onclose?.();
  }

  open(): void {
    this.readyState = 1;
    this.onopen?.();
  }

  receive(frame: Record<string, unknown>): void {
    if (this.readyState !== 1) return;
    this.onmessage?.({ data: JSON.stringify({ serverNowMs: Date.now(), ...frame }) });
  }
}

export class StandInServer {
  revision = START_REVISION;
  rows: PlacedObject[];
  readonly commits: Commit[] = [];
  /** Where each row was placed (the rows the layout opened with are not here). */
  readonly placedIn = new Map<string, Placing>();
  readonly counts = { saves: 0, reads: 0 };
  /** What each planner told the room of its pieces' new ids (live.saved), in order. */
  readonly told: { readonly by: string; readonly ids: readonly (readonly [string, string])[] }[] = [];
  timing: Timing;
  /** How the next save of this person's ends. */
  fate: (person: string) => SaveFate = () => "answered";
  /** Whether a read of this person's fails (503). */
  readFails: (person: string) => boolean = () => false;
  /** How much longer this person's saves take to reach the store, on a slower link. */
  slowerBy: (person: string) => number = () => 0;
  /** Whether the live room admits this person; one it does not (a client on their own layout) is told nothing at all. */
  admits: (person: string) => boolean = () => true;
  /** A rig that holds each save until it says; none (the default) leaves every save to wait as the timing says. */
  gate: StandInGate | undefined = undefined;
  readonly guest: boolean;
  /** Whether it stores a new piece under the identity sent with it; an API from before identities ignores them. */
  knowsIdentities: boolean;
  /** Ids that are rows of other layouts: a save that sends a new piece under one is refused whole. */
  readonly takenElsewhere = new Set<string>();
  /** The identities each save so refused was told of, in order. */
  readonly refusedIdentities: (readonly string[])[] = [];
  /** The rows a save sent here named more than once, by an id or an identity: the API takes the last entry, and no planner sends one. */
  readonly namedTwice: string[] = [];
  readonly #down = new Set<string>();
  readonly #joined = new Set<StandInSocket>();
  #nextRow = 900;
  #seq = 0;
  #connections = 0;

  constructor(options: {
    readonly timing?: Timing; readonly guest?: boolean; readonly rows?: readonly PlacedObject[]; readonly knowsIdentities?: boolean;
  } = {}) {
    this.timing = options.timing ?? QUICK;
    this.guest = options.guest === true;
    this.knowsIdentities = options.knowsIdentities !== false;
    this.rows = [...(options.rows ?? [storedTable(FIRST, 1), storedTable(SECOND, 2), storedTable(THIRD, 3)])];
  }

  /** The browser's fetch, answered as the API would answer it. */
  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(href, "http://stand-in.invalid").pathname;
    const method = init?.method ?? "GET";
    const person = new Headers(init?.headers).get("Authorization")?.replace(/^Bearer /u, "") ?? "guest";
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    if (method === "POST" && /^\/(?:public\/)?configurations\/[^/]+\/objects\/batch$/u.test(path)) {
      return this.#save(person, body as { readonly expectedRevision: number; readonly objects: readonly BatchObjectInput[] });
    }
    if (method === "GET" && /^\/(?:public\/)?configurations\/[^/]+$/u.test(path)) return this.#read(person);
    if (method === "POST" && /^\/configurations\/[^/]+\/actions$/u.test(path)) {
      const actions = (body as { readonly actions?: readonly unknown[] }).actions ?? [];
      return json(200, { data: { accepted: actions.length, duplicates: 0 } });
    }
    await wait(1);
    return json(404, { error: "Not found", code: "NOT_FOUND" });
  };

  // --- the layout ------------------------------------------------------------

  /** The layout as a read gives it. */
  config(): Configuration {
    return {
      id: CONFIG, spaceId: SPACE, venueId: VENUE, userId: null, name: "Spring dinner",
      isPublicPreview: this.guest, revision: this.revision, objects: [...this.rows],
    };
  }

  /** A save of someone else's, made with another planner: it changes the stored rows and is announced. */
  commitAs(person: string, change: (rows: readonly PlacedObject[]) => PlacedObject[]): void {
    this.#commit(person, change(this.rows), true);
    this.#announce(this.revision, person);
  }

  /** A row the colleague moves along the room's depth. */
  colleagueMoves(person: string, id: string, positionZ: number): void {
    this.commitAs(person, (rows) => rows.map((row) => (row.id === id ? { ...row, positionZ: positionZ.toFixed(3) } : row)));
  }

  colleagueRemoves(person: string, id: string): void {
    this.commitAs(person, (rows) => rows.filter((row) => row.id !== id));
  }

  /** A row the colleague dresses where it stands: a cloth, a label, a note. */
  colleagueDresses(person: string, id: string, dressing: ObjectMetadata): void {
    this.commitAs(person, (rows) => rows.map((row) => (row.id === id ? { ...row, metadata: { ...(row.metadata ?? {}), ...dressing } } : row)));
  }

  /** The stored rows standing at this x. */
  storedAt(positionX: number): PlacedObject[] {
    return this.rows.filter((row) => Math.abs(Number(row.positionX) - positionX) < 1e-6);
  }

  /** The revision that made the layout as it now is, and who made it; null for the layout as it opened. */
  #author(): string | null {
    return this.commits.at(-1)?.by ?? null;
  }

  #commit(person: string, rows: PlacedObject[], heard: boolean): number {
    const before = new Map(this.rows.map((row) => [row.id, row]));
    const after = new Set(rows.map((row) => row.id));
    this.rows = rows;
    this.revision += 1;
    const placed = rows.filter((row) => !before.has(row.id)).map((row) => row.id);
    const moved = rows.filter((row) => {
      const was = before.get(row.id);
      return was !== undefined && !samePlace(was, row);
    }).map((row) => row.id);
    const removed = [...before.keys()].filter((id) => !after.has(id));
    for (const row of rows) {
      if (placed.includes(row.id)) this.placedIn.set(row.id, { revision: this.revision, by: person, positionX: Number(row.positionX) });
    }
    this.commits.push({ revision: this.revision, by: person, heard, atMs: Date.now(), rows, placed, moved, removed });
    return this.revision;
  }

  async #save(person: string, body: { readonly expectedRevision: number; readonly objects: readonly BatchObjectInput[] }): Promise<Response> {
    this.counts.saves += 1;
    const named = body.objects.flatMap((input) => [input.id, input.newId].flatMap((name) => name ?? []));
    this.namedTwice.push(...named.filter((id, index) => named.indexOf(id) !== index));
    const gate = this.gate;
    const request: SaveRequest = { person, expectedRevision: body.expectedRevision, objects: body.objects };
    // A gate lets the rig say when each wait ends, and how the save ends; with none, as the timing says.
    const answerWait = (): Promise<void> => (gate === undefined ? wait(this.timing.answerMs) : gate.answer(request));
    let fate = this.fate(person);
    if (gate === undefined) await wait(this.timing.commitMs + this.slowerBy(person));
    else fate = await gate.commit(request);
    if (fate === "dropped-before-commit") throw lostOnTheWay();
    if (fate === "unavailable") return json(503, { error: "Service unavailable", code: "SERVICE_UNAVAILABLE" });
    // As the API's validation of the body, which comes before the revision is read.
    if (this.#malformed(body.objects)) {
      await answerWait();
      if (ANSWER_LOST.has(fate)) throw lostOnTheWay();
      return json(400, { error: "Validation failed", code: "VALIDATION_ERROR" });
    }
    if (body.expectedRevision !== this.revision) {
      const refusal = this.#conflict(body.expectedRevision);
      await answerWait();
      if (ANSWER_LOST.has(fate)) throw lostOnTheWay();
      return refusal;
    }
    const refused = this.knowsIdentities ? this.#identityTaken(body.objects) : null;
    if (refused !== null) {
      await answerWait();
      if (ANSWER_LOST.has(fate)) throw lostOnTheWay();
      return refused;
    }
    const revision = this.#commit(person, this.#store(body.objects), fate === "answered");
    this.#announce(revision, person);
    const answer = [...this.rows];
    await answerWait();
    switch (fate) {
      case "answered": return json(200, { data: { objects: answer, revision } });
      case "dropped-after-commit": throw lostOnTheWay();
      case "gateway-after-commit": return unreadable(502);
      case "cut-off-after-commit": return unreadable(200);
      case "misshapen-after-commit": return json(200, { data: { revision: String(revision) } });
      case "sent-twice-after-commit": return this.#conflict(body.expectedRevision);
    }
  }

  /** The API's refusal of a save that met a newer revision: it names who made it, but never to a guest. */
  #conflict(expectedRevision: number): Response {
    const author = this.guest ? null : this.#author();
    return json(409, {
      error: "The layout has changed", code: "REVISION_CONFLICT",
      details: {
        expectedRevision, currentRevision: this.revision,
        changedBy: author === null ? null : { userId: author, name: author }, changedAt: null,
      },
    });
  }

  /**
   * Whether the API refuses this batch as malformed for the names its pieces go by: an id that is not a uuid, or, once
   * it knows identities, an identity that is not one or a piece named both ways. An API from before identities drops them.
   */
  #malformed(inputs: readonly BatchObjectInput[]): boolean {
    return inputs.some((input) => (input.id !== undefined && !A_UUID.safeParse(input.id).success)
      || (this.knowsIdentities && input.newId !== undefined && (input.id !== undefined || !A_UUID.safeParse(input.newId).success)));
  }

  /** The API's refusal of a batch, inside its transaction, for an identity another layout has as a row. */
  #identityTaken(inputs: readonly BatchObjectInput[]): Response | null {
    const here = new Set(this.rows.map((row) => row.id));
    const taken = [...new Set(inputs.flatMap((input) => (input.newId !== undefined && !here.has(input.newId)
      && this.takenElsewhere.has(input.newId) ? [input.newId] : [])))].sort();
    if (taken.length === 0) return null;
    this.refusedIdentities.push(taken);
    return json(409, {
      error: "Nothing was saved: a piece could not be added. Try again.", code: "PIECE_IDENTITY_TAKEN", details: { identities: taken },
    });
  }

  /**
   * As the save route stores a batch: rows it still has are rewritten (a piece sent under an identity that is one of
   * them is that row), other pieces without an id are new rows, each under its identity, and the rest go. The same
   * identity twice is one piece, its last entry.
   */
  #store(inputs: readonly BatchObjectInput[]): PlacedObject[] {
    const existing = new Set(this.rows.map((row) => row.id));
    const row = (input: BatchObjectInput, id: string): PlacedObject => ({
      id, configurationId: CONFIG, assetDefinitionId: input.assetDefinitionId,
      positionX: input.positionX.toFixed(3), positionY: input.positionY.toFixed(3), positionZ: input.positionZ.toFixed(3),
      rotationX: input.rotationX.toFixed(5), rotationY: input.rotationY.toFixed(5), rotationZ: input.rotationZ.toFixed(5),
      scale: input.scale.toFixed(3), sortOrder: input.sortOrder,
      metadata: input.metadata === undefined || input.metadata === null ? null : { ...input.metadata },
    });
    const kept = new Map<string, PlacedObject>();
    const added = new Map<string, PlacedObject>();
    for (const input of inputs) {
      const identity = this.knowsIdentities ? input.newId : undefined;
      const id = input.id ?? (identity !== undefined && existing.has(identity) ? identity : undefined);
      if (id !== undefined) {
        if (existing.has(id)) kept.set(id, row(input, id));
      } else if (identity !== undefined) {
        added.delete(identity);
        added.set(identity, row(input, identity));
      } else {
        this.#nextRow += 1;
        const fresh = `00000000-0000-4000-8000-${String(this.#nextRow).padStart(12, "0")}`;
        added.set(fresh, row(input, fresh));
      }
    }
    return [...kept.values(), ...added.values()];
  }

  async #read(person: string): Promise<Response> {
    this.counts.reads += 1;
    const fails = this.readFails(person);
    const config = this.config();
    await wait(this.timing.readMs);
    return fails ? json(503, { error: "Service unavailable", code: "SERVICE_UNAVAILABLE" }) : json(200, { data: config });
  }

  // --- the live room ---------------------------------------------------------

  /** The socket a planner's live client opens. */
  socketFor(person: Person): LiveSocket {
    const socket = new StandInSocket(this, person);
    setTimeout(() => {
      if (this.#down.has(person.userId)) socket.close();
      else socket.open();
    }, 30);
    return socket;
  }

  /** Whether this person's connection is up and in the room. */
  inRoom(person: string): boolean {
    return [...this.#joined].some((socket) => socket.person.userId === person);
  }

  /** This person's connection drops, and cannot come back until restored. */
  dropRoom(person: string): void {
    this.#down.add(person);
    for (const socket of [...this.#joined]) if (socket.person.userId === person) socket.close();
  }

  restoreRoom(person: string): void {
    this.#down.delete(person);
  }

  hear(socket: StandInSocket, data: string): void {
    const frame = JSON.parse(data) as { readonly type?: string; readonly ops?: unknown; readonly revision?: number; readonly ids?: unknown };
    if (frame.type === "auth") {
      if (!this.admits(socket.person.userId)) return;
      this.#connections += 1;
      socket.connectionId = `c-${String(this.#connections)}`;
      socket.joinedAtMs = Date.now();
      this.#joined.add(socket);
      socket.receive({ type: "live.hello", connectionId: socket.connectionId, participants: this.#participants(), seq: this.#seq });
      this.#presence(socket);
      return;
    }
    if (!this.#joined.has(socket) || socket.connectionId === null) return;
    if (frame.type === "live.ops") {
      this.#seq += 1;
      const relayed = { type: "live.ops", seq: this.#seq, connectionId: socket.connectionId, userId: socket.person.userId, name: socket.person.name, ops: frame.ops };
      // As over a real socket, nothing arrives before the sender's own send has returned.
      for (const other of [...this.#joined]) queueMicrotask(() => { other.receive(relayed); });
    } else if (frame.type === "live.saved") {
      this.#seq += 1;
      const relayed = { type: "live.saved", seq: this.#seq, connectionId: socket.connectionId, revision: frame.revision, ids: frame.ids };
      this.told.push({ by: socket.person.userId, ids: Array.isArray(frame.ids) ? (frame.ids as [string, string][]) : [] });
      for (const other of [...this.#joined]) if (other !== socket) queueMicrotask(() => { other.receive(relayed); });
    }
  }

  leave(socket: StandInSocket): void {
    if (!this.#joined.delete(socket)) return;
    this.#presence(null);
  }

  #participants(): Record<string, unknown>[] {
    return [...this.#joined].map((socket) => ({
      connectionId: socket.connectionId, userId: socket.person.userId, name: socket.person.name,
      role: "staff", view: null, joinedAtMs: socket.joinedAtMs,
    }));
  }

  #presence(except: StandInSocket | null): void {
    const participants = this.#participants();
    for (const socket of [...this.#joined]) if (socket !== except) socket.receive({ type: "live.presence", participants });
  }

  #announce(revision: number, by: string): void {
    const send = (): void => {
      for (const socket of [...this.#joined]) socket.receive({ type: "layout.changed", revision, actorUserId: by });
    };
    if (this.timing.announceMs === 0) send();
    else setTimeout(send, this.timing.announceMs);
  }
}

// --- a planner ---------------------------------------------------------------

/** The modules of one open planner page. */
export interface PlannerModules {
  readonly store: typeof import("../../../stores/editor-store.js");
  readonly bridge: typeof import("../../../components/editor/EditorBridge.js");
  readonly live: typeof import("../live-client.js");
  readonly liveDocument: typeof import("../live-document.js");
  readonly liveStore: typeof import("../../../stores/layout-live-store.js");
  readonly selection: typeof import("../../../stores/selection-store.js");
  readonly actionLog: typeof import("../../../stores/action-log-store.js");
  readonly authBridge: typeof import("../../../api/auth-bridge.js");
  readonly auth: typeof import("../../../stores/auth-store.js");
  readonly configurations: typeof import("../../../api/configurations.js");
}

/** A page of its own: every module loaded afresh, sharing nothing with another page but the server. */
export async function loadPlannerPage(): Promise<PlannerModules> {
  vi.resetModules();
  return {
    store: await import("../../../stores/editor-store.js"),
    bridge: await import("../../../components/editor/EditorBridge.js"),
    live: await import("../live-client.js"),
    liveDocument: await import("../live-document.js"),
    liveStore: await import("../../../stores/layout-live-store.js"),
    selection: await import("../../../stores/selection-store.js"),
    actionLog: await import("../../../stores/action-log-store.js"),
    authBridge: await import("../../../api/auth-bridge.js"),
    auth: await import("../../../stores/auth-store.js"),
    configurations: await import("../../../api/configurations.js"),
  };
}

export class Planner {
  client: LayoutLiveClient | null = null;
  /** Each revision this planner came to hold, and when. */
  readonly held: { readonly atMs: number; readonly revision: number }[] = [];
  #unsubscribe: (() => void) | null = null;

  /**
   * `readGate`, when given, is what the live client reads a copy of the layout through, in place of the API client: a rig that
   * decides when a read is served. With none, the live client reads as it always did.
   */
  constructor(
    readonly page: PlannerModules, readonly person: Person, readonly server: StandInServer,
    readonly readGate?: (configId: string) => Promise<Configuration>,
  ) {}

  /** Opens the layout as the server holds it now, signed in and in the live room, unless a guest's. */
  open(): void {
    const { store, bridge, live, liveStore, selection, actionLog, authBridge, auth, configurations } = this.page;
    authBridge.setTokenGetter(() => Promise.resolve(this.person.userId));
    auth.useAuthStore.setState(this.server.guest
      ? { user: null, isAuthenticated: false }
      : { user: { id: this.person.userId, email: "", role: "planner", platformRole: "none", venueId: null, name: this.person.name }, isAuthenticated: true });
    store.useEditorStore.getState().reset();
    const base = this.server.rows.map(store.placedObjectToEditor);
    store.useEditorStore.setState({
      configId: CONFIG, spaceId: SPACE, venueId: VENUE, configRevision: this.server.revision, isPublicPreview: this.server.guest, isOnline: true,
      // As the signed-in read says of every layout (api/configurations getConfig): the page has read each piece's note.
      notesIncluded: !this.server.guest,
      objects: base, baseObjects: base, isDirty: false, isSaving: false, saveConflict: null, saveError: null, saveErrorCode: null,
      history: { past: [], future: [] },
    });
    actionLog.useActionLogStore.getState().reset();
    store.beginActionLogForConfig(CONFIG);
    liveStore.useLayoutLiveStore.getState().resetLive();
    selection.useSelectionStore.getState().clearSelection();
    store.setEditorAutosaveRequester(() => { bridge.scheduleAutoSave(!this.server.guest); });
    bridge.setAutoSaveDelayOverride(null);
    let last = this.server.revision;
    this.#unsubscribe = store.useEditorStore.subscribe((state) => {
      if (state.configRevision === null || state.configRevision === last) return;
      last = state.configRevision;
      this.held.push({ atMs: Date.now(), revision: last });
    });
    if (this.server.guest) return;
    this.client = new live.LayoutLiveClient({
      configId: CONFIG,
      url: "ws://stand-in.invalid/ws/configurations/x",
      openSocket: () => this.server.socketFor(this.person),
      getToken: () => Promise.resolve(this.person.userId),
      fetchConfig: this.readGate ?? ((configId) => configurations.getConfig(configId)),
      onCoEditorsChanged: (others) => { bridge.setAutoSaveDelayOverride(others > 0 ? live.CO_EDITING_AUTOSAVE_MS : null); },
      now: () => Date.now(),
    });
    this.client.start();
  }

  close(): void {
    this.client?.stop();
    this.client = null;
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    this.page.store.setEditorAutosaveRequester(null);
    this.page.bridge.setAutoSaveDelayOverride(null);
    this.page.authBridge.setTokenGetter(null);
    this.page.auth.useAuthStore.setState({ user: null, isAuthenticated: false });
  }

  /**
   * The page is reloaded: nothing of it is left but the work this device keeps, and the layout opens again from the
   * server as a reload opens it, restoring that work (the store's loadConfiguration). A save still on its way lands
   * or not as its fate says; its answer reaches nobody.
   */
  async reopen(): Promise<void> {
    this.close();
    const { store, bridge, live, liveStore, selection, actionLog, authBridge, auth, configurations } = this.page;
    authBridge.setTokenGetter(() => Promise.resolve(this.person.userId));
    auth.useAuthStore.setState(this.server.guest
      ? { user: null, isAuthenticated: false }
      : { user: { id: this.person.userId, email: "", role: "planner", platformRole: "none", venueId: null, name: this.person.name }, isAuthenticated: true });
    store.useEditorStore.getState().reset();
    actionLog.useActionLogStore.getState().reset();
    liveStore.useLayoutLiveStore.getState().resetLive();
    selection.useSelectionStore.getState().clearSelection();
    store.setEditorAutosaveRequester(() => { bridge.scheduleAutoSave(!this.server.guest); });
    bridge.setAutoSaveDelayOverride(null);
    await store.useEditorStore.getState().loadConfiguration(CONFIG, !this.server.guest);
    let last = store.useEditorStore.getState().configRevision;
    if (last !== null) this.held.push({ atMs: Date.now(), revision: last });
    this.#unsubscribe = store.useEditorStore.subscribe((state) => {
      if (state.configRevision === null || state.configRevision === last) return;
      last = state.configRevision;
      this.held.push({ atMs: Date.now(), revision: last });
    });
    if (this.server.guest) return;
    this.client = new live.LayoutLiveClient({
      configId: CONFIG,
      url: "ws://stand-in.invalid/ws/configurations/x",
      openSocket: () => this.server.socketFor(this.person),
      getToken: () => Promise.resolve(this.person.userId),
      fetchConfig: this.readGate ?? ((configId) => configurations.getConfig(configId)),
      onCoEditorsChanged: (others) => { bridge.setAutoSaveDelayOverride(others > 0 ? live.CO_EDITING_AUTOSAVE_MS : null); },
      now: () => Date.now(),
    });
    this.client.start();
  }

  get state(): ReturnType<PlannerModules["store"]["useEditorStore"]["getState"]> {
    return this.page.store.useEditorStore.getState();
  }

  /** The first revision at or past this one that the planner came to hold; null if it never did. */
  heldFrom(revision: number): number | null {
    return this.held.find((entry) => entry.revision >= revision)?.revision ?? null;
  }

  /** Places a piece, as a drop from the catalogue does, and the autosave follows. Its id. */
  place(asset: string, positionX: number, positionZ = 1, positionY = 0): string {
    this.state.bumpHistoryEpoch();
    this.state.addObject(asset, positionX, positionY, positionZ);
    this.page.bridge.scheduleAutoSave(!this.server.guest);
    return this.state.objects.at(-1)?.id ?? "";
  }

  move(id: string, positionZ: number): void {
    this.state.bumpHistoryEpoch();
    this.state.updateObject(id, { positionZ });
    this.page.bridge.scheduleAutoSave(!this.server.guest);
  }

  /**
   * Moves a piece as a drag on the page does: every piece the scene shows is rebuilt through the bridge's own
   * conversions, one of them moved, and the store is handed them all (EditorBridge's scene-to-store path).
   */
  moveThroughScene(id: string, to: { readonly positionX?: number; readonly positionZ?: number }): void {
    const { bridge, liveDocument, liveStore } = this.page;
    const overlay = liveStore.useLayoutLiveStore.getState().overlay;
    const objects = this.state.objects;
    const items = liveDocument.composeWithOverlay(objects, overlay).map((object) => bridge.editorToPlacedItem(object))
      .map((item) => (item.id === id ? { ...item, x: to.positionX ?? item.x, z: to.positionZ ?? item.z } : item));
    const existing = new Map(objects.map((object) => [object.id, object]));
    const rebuilt = overlay.size === 0
      ? items.map((item) => bridge.placedItemToEditor(item, existing.get(item.id)))
      : bridge.decomposeSceneItems(items, objects, overlay);
    this.state.bumpHistoryEpoch();
    this.state.replaceObjectsFromScene(rebuilt);
    this.page.bridge.scheduleAutoSave(!this.server.guest);
  }

  takeAway(id: string): void {
    this.state.bumpHistoryEpoch();
    this.state.removeObject(id);
    this.page.bridge.scheduleAutoSave(!this.server.guest);
  }

  /** The pieces standing at this x in the planner's document. */
  piecesAt(positionX: number): EditorObject[] {
    return this.state.objects.filter((object) => Math.abs(object.positionX - positionX) < 1e-6);
  }

  /** What the planner's scene shows: the document with the room's live drawing on top. */
  shown(): readonly EditorObject[] {
    return this.page.liveDocument.composeWithOverlay(this.state.objects, this.page.liveStore.useLayoutLiveStore.getState().overlay);
  }

  /** Where the screen and the stored layout differ: a piece on one and not the other, or in another place. Empty when they agree. */
  differencesFromStored(): string[] {
    const stored = new Map(this.server.rows.map((row) => [row.id, this.page.store.placedObjectToEditor(row)]));
    const differences: string[] = [];
    const seen = new Set<string>();
    for (const piece of this.shown()) {
      seen.add(piece.id);
      const row = stored.get(piece.id);
      if (row === undefined) differences.push(`on screen only: ${piece.id} at ${String(piece.positionX)},${String(piece.positionZ)}`);
      else if (Math.abs(row.positionX - piece.positionX) > 0.0006 || Math.abs(row.positionZ - piece.positionZ) > 0.0006) {
        differences.push(`elsewhere: ${piece.id}`);
      }
    }
    for (const id of stored.keys()) if (!seen.has(id)) differences.push(`stored only: ${id}`);
    return differences;
  }
}

/** Pieces of one kind standing on one spot, more than one: each such spot, with the ids standing there. */
export function oneSpotTwice(pieces: readonly EditorObject[]): string[][] {
  const bySpot = new Map<string, string[]>();
  for (const piece of pieces) {
    const spot = [piece.assetDefinitionId, piece.positionX, piece.positionY, piece.positionZ, piece.rotationY, piece.scale]
      .map((value) => (typeof value === "number" ? value.toFixed(3) : value)).join("|");
    bySpot.set(spot, [...(bySpot.get(spot) ?? []), piece.id]);
  }
  return [...bySpot.values()].filter((ids) => ids.length > 1);
}

/** Lets the stand-in's clock run until `ms` after `startMs`. */
export async function until(startMs: number, ms: number): Promise<void> {
  const left = startMs + ms - Date.now();
  if (left > 0) await vi.advanceTimersByTimeAsync(left);
}
