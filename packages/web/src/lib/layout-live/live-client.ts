import {
  LIVE_MAX_OPS_PER_FRAME,
  parseLiveServerFrame,
  type LiveOp,
  type LiveParticipant,
  type LiveServerFrame,
} from "@omnitwin/types";
import { ApiError } from "../../api/client.js";
import type { Configuration } from "../../api/configurations.js";
import { CLIENT_PING_MS, nextBackoffMs, watchLine } from "../../pages/diary/lib/live-protocol.js";
import {
  forgetChangedOverColleague,
  isEditorGestureActive,
  noteChangedOverColleague,
  putBackStandsFor,
  setEditorConflictPolicy,
  setEditorLiveHooks,
  useEditorStore,
  type EditorObject,
} from "../../stores/editor-store.js";
import { useLayoutLiveStore } from "../../stores/layout-live-store.js";
import { useSelectionStore } from "../../stores/selection-store.js";
import { observeServerNow } from "../clock-offset.js";
import { nounFor } from "../layout-change-summary.js";
import {
  EMPTY_OVERLAY,
  applyRemoteOps,
  diffLiveOps,
  expireOverlay,
  locallyModifiedIds,
  reconcileOverlay,
  rekeyRemotePlacements,
  retireOverlayBefore,
  withoutRemovalsOf,
  type RemoteEntry,
  type RemoteOverlay,
} from "./live-document.js";

// ---------------------------------------------------------------------------
// Live co-editing v1 — the client of the layout's live room.
//
// Rides /ws/configurations/:configId (the auto-save socket) after its auth
// frame. The server answers `live.hello` only for the layout's owner and the
// venue floor; anyone else stays "connecting" and sees nothing new.
//
//   local edit  → diffed into whole-object ops, coalesced to ≤20 frames/s
//   peer's op   → the remote overlay (drawn, never saved); an object this
//                 person changed is YIELDED when a later write lands on it
//   layout.changed → read, then adopt (clean) or rebase (dirty)
//   reconnect   → overlay cleared, document refetched: the server is truth
//   silence     → a line that dies without a word is let go here (watchLine),
//                 and then as any reconnect
//
// Reading the layout costs a request from the person's allowance, so it is
// read only when the server holds a revision this planner has not seen:
//   - an announcement only raises the latest revision announced;
//   - while this person's own save is out, or a pointer gesture of theirs
//     owns the document, nothing is sent;
//   - when neither is so, no read is out and the latest revision announced
//     is above the one held, one read goes: one for all the announcements;
//   - if a save or a gesture has taken the document by the time that read
//     answers, the copy is kept (a dropped room included) and adopted once
//     the document is free, when it is newer than the revision then held;
//     one fresh read follows for anything announced since;
//   - what is owed stays owed until a read answers: the revisions announced
//     and the read owed on joining. After a read that fails, none goes out
//     until a wait is over: 2 s, then 4, 8, 16 and 30 s each time. News (an
//     announcement or a join) ends a wait once 2 s have passed since the
//     failure; a dead link brings none. A wait longer than the longest (a
//     clock set back) is over. An answer starts the waits from the beginning;
//   - joining the room starts them from the beginning too, and its read goes
//     at once: a read still out no longer counts, though its answer, if it
//     comes, is a copy like any other. One at most is left out so: while it
//     is, the next join waits for the newest read, so a room that keeps
//     dropping over a slow link never has more than two reads out;
//   - a refusal time does not cure (401, 403, 404, or an answer this page
//     cannot read) is not tried again by itself. It holds back only what was
//     known when its read was sent: news since then, or later, asks once.
// Whether the document is free, or a wait over, is asked on every change to
// the editor's store and on the overlay's sweep, never by a timer of its own.
// ---------------------------------------------------------------------------

/** At most one frame per interval (~20 Hz): the first change of a gesture
 *  leaves at once, the drag frames after it are coalesced. */
export const LIVE_SEND_INTERVAL_MS = 50;
/** Autosave debounce while someone else is in the layout. */
export const CO_EDITING_AUTOSAVE_MS = 400;
/** The overlay's sweep, which also finds a document freed, or a wait after a
 *  failed read over, without a change to the editor's store. */
const OVERLAY_SWEEP_MS = 1_000;
/** The waits after reads that fail in a row; the last repeats. */
const READ_RETRY_MS: readonly number[] = [2_000, 4_000, 8_000, 16_000, 30_000];
/** No wait is longer: one that claims to be (a clock set back) is over. */
const LONGEST_READ_WAIT_MS = 30_000;
/** News ends a wait once this long has passed since the failure. */
const NEWS_ENDS_WAIT_AFTER_MS = 2_000;
/** An op not echoed within this window was dropped by the hub (rate or size)
 *  and no longer counts as the later write. A local echo takes milliseconds. */
const PENDING_ECHO_MS = 2_000;
const SOCKET_OPEN = 1;
const SAVED_IDS_PER_FRAME = 500;
/** Well under the hub's 128 KB cap, whatever the notes and labels hold. */
const MAX_FRAME_CHARS = 48 * 1024;

export interface LiveSocket {
  readonly readyState: number;
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
}

/** The browser's WebSocket behind the narrow interface the client uses. */
export function browserLiveSocket(url: string): LiveSocket {
  const ws = new WebSocket(url);
  const adapter: LiveSocket = {
    get readyState() { return ws.readyState; },
    send: (data) => { ws.send(data); },
    close: () => { ws.close(); },
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
  };
  ws.onopen = () => { adapter.onopen?.(); };
  ws.onmessage = (event: MessageEvent) => { adapter.onmessage?.({ data: event.data }); };
  ws.onclose = () => { adapter.onclose?.(); };
  ws.onerror = () => { adapter.onerror?.(); };
  return adapter;
}

export interface LayoutLiveClientOptions {
  readonly configId: string;
  readonly url: string;
  readonly openSocket: (url: string) => LiveSocket;
  readonly getToken: () => Promise<string | null>;
  readonly fetchConfig: (configId: string) => Promise<Configuration>;
  /** How many OTHER connections share the layout (drives the autosave pace). */
  readonly onCoEditorsChanged?: (others: number) => void;
  readonly now?: () => number;
}

function firstName(name: string): string {
  return name.trim().split(/\s+/u)[0] ?? name;
}

interface OpsFrame {
  readonly ops: readonly LiveOp[];
  readonly text: string;
}

/** Split ops into frames under the op count and byte budget. */
export function chunkOps(ops: readonly LiveOp[]): OpsFrame[] {
  const frames: OpsFrame[] = [];
  let current: LiveOp[] = [];
  let chars = 0;
  const close = (): void => {
    if (current.length === 0) return;
    frames.push({ ops: current, text: JSON.stringify({ type: "live.ops", ops: current }) });
    current = [];
    chars = 0;
  };
  for (const op of ops) {
    const size = JSON.stringify(op).length + 1;
    if (current.length > 0 && (chars + size > MAX_FRAME_CHARS || current.length >= LIVE_MAX_OPS_PER_FRAME)) close();
    current.push(op);
    chars += size;
  }
  close();
  return frames;
}

/** A refused read that time does not cure: signed out, no longer allowed, or the layout gone. */
function refusedForGood(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  // An answer this page cannot read (a newer API) is not cured by asking again.
  if (error.code === "RESPONSE_VALIDATION_ERROR") return true;
  return error.status === 401 || error.status === 403 || error.status === 404;
}

export class LayoutLiveClient {
  readonly #options: LayoutLiveClientOptions;
  readonly #now: () => number;
  #socket: LiveSocket | null = null;
  #connectionId: string | null = null;
  #hadHello = false;
  #attempt = 0;
  #stopped = false;
  #reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  #pingTimer: ReturnType<typeof setInterval> | null = null;
  #sweepTimer: ReturnType<typeof setInterval> | null = null;
  #flushTimer: ReturnType<typeof setTimeout> | null = null;
  /** No frame before this: a flush that needed k frames waits k intervals,
   *  keeping a big multi-select under the hub's frame rate. */
  #nextSendAtMs = Number.NEGATIVE_INFINITY;
  #unsubscribeSpace: (() => void) | null = null;
  #unsubscribeEditor: (() => void) | null = null;
  /** Ops waiting for the next coalesced frame, latest per object. */
  readonly #queued = new Map<string, LiveOp>();
  /** Ops sent but not yet echoed back with their sequence, per object. */
  readonly #unechoed = new Map<string, { count: number; lastSentAtMs: number }>();
  /** The highest revision announced on the socket. */
  #announced = 0;
  /** The highest revision a read has brought. */
  #readThrough = 0;
  /** Joining or rejoining the room: one read is owed whatever was announced. */
  #resyncOwed = false;
  /** The number of the read out whose answer or failure counts; null when none is. */
  #readOut: number | null = null;
  /** Reads still out that no longer count: one at most. */
  #abandonedReads = 0;
  #readsSent = 0;
  /** A read that answered while a save or a gesture owned the document. */
  #inHand: Configuration | null = null;
  /** Announcements and joins so far: what a failed read had not yet heard. */
  #news = 0;
  /** Reads that have failed in a row; when the last failed, the news it had heard, and when the next may go. */
  #failedReads = 0;
  #failedAtMs = Number.NEGATIVE_INFINITY;
  #newsAtFailedRead = 0;
  #nextReadAtMs = Number.NEGATIVE_INFINITY;
  /** A read was refused in a way time does not cure: wait for news. */
  #refused = false;
  #wakeQueued = false;

  constructor(options: LayoutLiveClientOptions) {
    this.#options = options;
    this.#now = options.now ?? (() => Date.now());
  }

  start(): void {
    setEditorConflictPolicy("rebase");
    useLayoutLiveStore.setState({ status: "connecting", connectionId: null, participants: [], overlay: EMPTY_OVERLAY, notice: null });
    this.#sweepTimer = setInterval(() => { this.#sweepOverlay(); }, OVERLAY_SWEEP_MS);
    let lastSpace = useEditorStore.getState().space;
    this.#unsubscribeSpace = useEditorStore.subscribe((state) => {
      if (state.space === lastSpace) return;
      lastSpace = state.space;
      this.#sendView();
    });
    // A save settling or a gesture ending changes the store: the moment a
    // waiting read or copy may go. Checked after the store's own update has
    // run to its end.
    this.#unsubscribeEditor = useEditorStore.subscribe(() => {
      if (this.#wakeQueued) return;
      this.#wakeQueued = true;
      queueMicrotask(() => {
        this.#wakeQueued = false;
        this.#pump();
      });
    });
    this.#connect();
  }

  stop(): void {
    this.#stopped = true;
    for (const timer of [this.#reconnectTimer, this.#flushTimer]) {
      if (timer !== null) clearTimeout(timer);
    }
    if (this.#pingTimer !== null) clearInterval(this.#pingTimer);
    if (this.#sweepTimer !== null) clearInterval(this.#sweepTimer);
    this.#unsubscribeSpace?.();
    this.#unsubscribeEditor?.();
    this.#inHand = null;
    setEditorLiveHooks(null);
    setEditorConflictPolicy("report");
    const socket = this.#socket;
    this.#socket = null;
    socket?.close();
    this.#options.onCoEditorsChanged?.(0);
    useLayoutLiveStore.getState().resetLive();
  }

  // --- connection ----------------------------------------------------------

  #connect(): void {
    if (this.#stopped) return;
    const socket = this.#options.openSocket(this.#options.url);
    this.#socket = socket;
    const line = watchLine();

    /** The line is gone: the room is left, and joined again on a new one. */
    const lost = (): void => {
      if (this.#socket !== socket) return;
      this.#socket = null;
      this.#leaveRoom();
      if (this.#stopped) return;
      useLayoutLiveStore.setState({ status: this.#hadHello ? "reconnecting" : "connecting" });
      const delay = nextBackoffMs(this.#attempt);
      this.#attempt += 1;
      this.#reconnectTimer = setTimeout(() => { this.#connect(); }, delay);
    };
    /** Looks at the line, and lets a dead one go without waiting for its close. */
    const letGoIfDead = (): boolean => {
      if (!line.isDead()) return false;
      lost();
      socket.close();
      return true;
    };
    // Looked at from the first moment: a line nobody ever answers on is as dead.
    if (this.#pingTimer !== null) clearInterval(this.#pingTimer);
    this.#pingTimer = setInterval(letGoIfDead, CLIENT_PING_MS);

    socket.onopen = () => {
      line.heard();
      void this.#options.getToken().then((token) => {
        if (this.#socket !== socket || this.#stopped) return;
        if (token === null) {
          socket.close();
          return;
        }
        socket.send(JSON.stringify({ type: "auth", token }));
        if (this.#pingTimer !== null) clearInterval(this.#pingTimer);
        this.#pingTimer = setInterval(() => {
          if (!letGoIfDead() && socket.readyState === SOCKET_OPEN) socket.send(JSON.stringify({ type: "ping" }));
        }, CLIENT_PING_MS);
      }).catch(() => { socket.close(); });
    };
    socket.onmessage = (event) => {
      if (this.#socket !== socket || this.#stopped || typeof event.data !== "string") return;
      line.heard();
      let data: unknown;
      try {
        data = JSON.parse(event.data);
      } catch {
        return;
      }
      // Answer the server's heartbeat. A background tab's timers are
      // throttled to about one a minute, but its socket messages are not, so
      // this keeps a quiet tab in the room past the server's 65 s sweep.
      if (typeof data === "object" && data !== null && Reflect.get(data, "type") === "ping") {
        if (socket.readyState === SOCKET_OPEN) socket.send(JSON.stringify({ type: "ping" }));
        return;
      }
      const frame = parseLiveServerFrame(data);
      if (frame !== null) this.#handle(frame);
    };
    socket.onclose = lost;
    socket.onerror = () => { socket.close(); };
  }

  /** The room is gone: nothing seen through it can be trusted any more. */
  #leaveRoom(): void {
    if (this.#pingTimer !== null) clearInterval(this.#pingTimer);
    this.#pingTimer = null;
    setEditorLiveHooks(null);
    this.#connectionId = null;
    this.#queued.clear();
    this.#unechoed.clear();
    this.#options.onCoEditorsChanged?.(0);
    useLayoutLiveStore.setState({ connectionId: null, participants: [], overlay: EMPTY_OVERLAY });
  }

  #handle(frame: LiveServerFrame): void {
    observeServerNow(frame.serverNowMs);
    switch (frame.type) {
      case "live.hello":
        this.#hadHello = true;
        this.#attempt = 0;
        this.#connectionId = frame.connectionId;
        useLayoutLiveStore.setState({
          status: "live",
          connectionId: frame.connectionId,
          participants: frame.participants,
          overlay: EMPTY_OVERLAY,
        });
        this.#setParticipants(frame.participants);
        setEditorLiveHooks({
          onLocalChange: (before, after) => { this.#onLocalChange(before, after); },
          onSaved: (revision, idMap) => { this.#onSaved(revision, idMap); },
        });
        this.#sendView();
        // Joining (or rejoining) is a resync: whatever was missed is in the
        // server's document, never in a replay of ops.
        this.#resyncOwed = true;
        this.#news += 1;
        this.#refused = false;
        // The connection is back: the waits start from the beginning.
        this.#failedReads = 0;
        this.#nextReadAtMs = Number.NEGATIVE_INFINITY;
        // The join's read does not wait behind one still out: that one no
        // longer counts. With another already left so, it waits for the newest.
        if (this.#readOut !== null && this.#abandonedReads === 0) {
          this.#abandonedReads += 1;
          this.#readOut = null;
        }
        this.#pump();
        return;
      case "live.presence":
        this.#setParticipants(frame.participants);
        return;
      case "live.revoked":
        // Access ended (role, venue or the layout changed). The socket stays
        // for autosave; nothing live is shown or sent on it again.
        this.#leaveRoom();
        useLayoutLiveStore.setState({ status: "off" });
        return;
      case "live.ops":
        if (frame.connectionId === this.#connectionId) {
          this.#onEcho(frame.seq, frame.ops);
        } else {
          this.#onRemoteOps(frame);
        }
        return;
      case "live.saved": {
        if (frame.connectionId === this.#connectionId) return;
        const rekeyed = rekeyRemotePlacements(useLayoutLiveStore.getState().overlay, frame.connectionId, frame.ids);
        this.#setOverlay(reconcileOverlay(rekeyed, useEditorStore.getState().baseObjects));
        return;
      }
      case "layout.changed":
        this.#announced = Math.max(this.#announced, frame.revision);
        this.#news += 1;
        this.#refused = false;
        this.#pump();
        return;
    }
  }

  #setParticipants(participants: readonly LiveParticipant[]): void {
    useLayoutLiveStore.setState({ participants });
    const others = participants.filter((participant) => participant.connectionId !== this.#connectionId).length;
    this.#options.onCoEditorsChanged?.(others);
  }

  #setOverlay(drawn: RemoteOverlay): void {
    const overlay = withoutRemovalsOf(drawn, putBackStandsFor);
    if (overlay !== useLayoutLiveStore.getState().overlay) useLayoutLiveStore.setState({ overlay });
  }

  #sendView(): void {
    const socket = this.#socket;
    if (socket === null || socket.readyState !== SOCKET_OPEN || this.#connectionId === null) return;
    const space = useEditorStore.getState().space;
    const label = space?.name.trim() ?? "";
    if (space === null || label.length === 0) return;
    socket.send(JSON.stringify({ type: "live.view", view: { spaceId: space.id, label: label.slice(0, 80) } }));
  }

  // --- outgoing --------------------------------------------------------------

  #onLocalChange(before: readonly EditorObject[], after: readonly EditorObject[]): void {
    if (useEditorStore.getState().configId !== this.#options.configId) return;
    const ops = diffLiveOps(before, after);
    if (ops.length === 0) return;
    // This person's write is later than anything already received for these
    // objects: drop those remote entries so the scene follows their hand.
    const overlay = useLayoutLiveStore.getState().overlay;
    let next: Map<string, RemoteEntry> | null = null;
    for (const op of ops) {
      const id = op.kind === "put" ? op.object.id : op.id;
      this.#queued.set(id, op);
      if (overlay.has(id)) {
        next ??= new Map(overlay);
        next.delete(id);
      }
    }
    if (next !== null) {
      this.#setOverlay(next);
      // Their change is the later one wherever it ends, even where it began.
      noteChangedOverColleague([...overlay.keys()].filter((id) => !next.has(id)));
    }
    if (this.#flushTimer !== null) return;
    // Leading edge: a placement, a delete or a drag's first frame goes now;
    // only the frames that follow within the interval wait to be coalesced.
    const waitMs = this.#nextSendAtMs - this.#now();
    if (waitMs <= 0) {
      this.#flush();
      return;
    }
    this.#flushTimer = setTimeout(() => { this.#flush(); }, waitMs);
  }

  #flush(): void {
    this.#flushTimer = null;
    const socket = this.#socket;
    if (socket === null || socket.readyState !== SOCKET_OPEN || this.#connectionId === null) {
      // Not in a room: the durable save carries the change on its own.
      this.#queued.clear();
      return;
    }
    const ops = [...this.#queued.values()];
    this.#queued.clear();
    if (ops.length === 0) return;
    const frames = chunkOps(ops);
    this.#nextSendAtMs = this.#now() + frames.length * LIVE_SEND_INTERVAL_MS;
    for (const frame of frames) {
      const ids = frame.ops.map((op) => op.kind === "put" ? op.object.id : op.id);
      socket.send(frame.text);
      const sentAtMs = this.#now();
      for (const id of ids) {
        this.#unechoed.set(id, { count: (this.#unechoed.get(id)?.count ?? 0) + 1, lastSentAtMs: sentAtMs });
      }
    }
  }

  /** Paired by the ids the echoed frame carries, never by send order: the
   *  hub may drop a frame, and then every later pairing would be wrong. */
  #onEcho(seq: number, ops: readonly LiveOp[]): void {
    const ids = ops.map((op) => op.kind === "put" ? op.object.id : op.id);
    for (const id of ids) {
      const entry = this.#unechoed.get(id);
      if (entry === undefined) continue;
      if (entry.count <= 1) this.#unechoed.delete(id);
      else this.#unechoed.set(id, { ...entry, count: entry.count - 1 });
    }
    this.#setOverlay(retireOverlayBefore(useLayoutLiveStore.getState().overlay, ids, seq));
  }

  #onSaved(revision: number, idMap: ReadonlyMap<string, string>): void {
    if (idMap.size === 0) return;
    // Ops still queued under a local id must leave under the server id, or
    // peers would keep a placement nobody can retire.
    for (const [localId, serverId] of idMap) {
      const queued = this.#queued.get(localId);
      if (queued === undefined) continue;
      this.#queued.delete(localId);
      this.#queued.set(
        serverId,
        queued.kind === "put" ? { kind: "put", object: { ...queued.object, id: serverId } } : { kind: "remove", id: serverId },
      );
    }
    if (this.#flushTimer !== null) {
      clearTimeout(this.#flushTimer);
      this.#flush();
    }
    const socket = this.#socket;
    if (socket === null || socket.readyState !== SOCKET_OPEN || this.#connectionId === null) return;
    const pairs = [...idMap.entries()];
    for (let start = 0; start < pairs.length; start += SAVED_IDS_PER_FRAME) {
      socket.send(JSON.stringify({ type: "live.saved", revision, ids: pairs.slice(start, start + SAVED_IDS_PER_FRAME) }));
    }
  }

  // --- incoming --------------------------------------------------------------

  #onRemoteOps(frame: Extract<LiveServerFrame, { type: "live.ops" }>): void {
    const editor = useEditorStore.getState();
    if (editor.configId !== this.#options.configId) return;
    const selected = useSelectionStore.getState().selectedIds;
    const nowMs = this.#now();
    // Only an op of this person's that the server has not sequenced yet is
    // later than this frame. (A held-still drag is not: its last op was
    // echoed, so a peer's write now is the later one and must land.)
    const isPending = (id: string): boolean => {
      const sent = this.#unechoed.get(id);
      const inFlight = sent !== undefined && nowMs - sent.lastSentAtMs < PENDING_ECHO_MS;
      return inFlight || this.#queued.has(id);
    };
    const applied = applyRemoteOps(useLayoutLiveStore.getState().overlay, frame, isPending, this.#now());
    this.#setOverlay(applied.overlay);
    // A removal of a table that stands here all the same is no later write to it, and nobody is told of it.
    const drawn = useLayoutLiveStore.getState().overlay;
    const claimedIds = applied.claimedIds.filter((id) => drawn.has(id));
    if (claimedIds.length === 0) return;
    // A colleague's change after this person's: theirs is the later one now.
    forgetChangedOverColleague(claimedIds);

    const modified = locallyModifiedIds(editor.baseObjects, editor.objects);
    const yielding = claimedIds.filter((id) => modified.has(id));
    if (yielding.length > 0) editor.yieldObjectsToRemote(yielding);

    const landedOn = claimedIds.find((id) => modified.has(id) || selected.has(id));
    if (landedOn === undefined) return;
    const op = frame.ops.find((candidate) => (candidate.kind === "put" ? candidate.object.id : candidate.id) === landedOn);
    // A deleted object is named from the server copy it came back as.
    const local = editor.objects.find((object) => object.id === landedOn)
      ?? editor.baseObjects.find((object) => object.id === landedOn);
    const verb = op?.kind === "remove" ? "removed" : "moved";
    useLayoutLiveStore.getState().showNotice(`${firstName(frame.name)} ${verb} this ${nounFor(local)}`);
  }

  /** Adopt the copy in hand, or send the one read owed, when the moment has come. */
  #pump(): void {
    if (this.#stopped || this.#readOut !== null) return;
    const editor = useEditorStore.getState();
    if (editor.configId !== this.#options.configId) return;
    const free = !editor.isSaving && !isEditorGestureActive();
    const copy = this.#inHand;
    if (copy !== null) {
      if (!free) return;
      this.#inHand = null;
      // Adopted when newer than the revision held (an own save may have
      // passed it); what was announced since is read below.
      if (this.#settle(copy)) return;
    }
    // This person's own save is out, or their gesture is: nothing is sent.
    // What the save leaves is compared once it settles; a colleague's change
    // is read once the gesture ends (the live ops have drawn it already).
    if (!free) return;
    const held = useEditorStore.getState().configRevision ?? 0;
    const behind = this.#announced > Math.max(held, this.#readThrough);
    if (!this.#resyncOwed && !behind) return;
    if (this.#refused || !this.#waitOver()) return;
    const resync = this.#resyncOwed;
    this.#resyncOwed = false;
    void this.#read(resync);
  }

  /** Whether a read may go after the last failure. */
  #waitOver(): boolean {
    if (this.#failedReads === 0) return true;
    const now = this.#now();
    const remainingMs = this.#nextReadAtMs - now;
    if (remainingMs <= 0 || remainingMs > LONGEST_READ_WAIT_MS) return true;
    return this.#news !== this.#newsAtFailedRead && now - this.#failedAtMs >= NEWS_ENDS_WAIT_AFTER_MS;
  }

  async #read(resync: boolean): Promise<void> {
    this.#readsSent += 1;
    const id = this.#readsSent;
    const newsAtSend = this.#news;
    this.#readOut = id;
    const answer = await this.#options.fetchConfig(this.#options.configId)
      .then((config) => ({ config }), (error: unknown) => ({ error }));
    const counts = this.#readOut === id;
    if (counts) this.#readOut = null;
    else this.#abandonedReads -= 1;
    if (this.#stopped) return;
    if ("error" in answer) {
      // A join has sent a read of its own since: this failure says nothing.
      if (!counts) return;
      // Owed until a read answers; saves still guard themselves with the revision.
      if (resync) this.#resyncOwed = true;
      if (refusedForGood(answer.error)) {
        this.#failedReads = 0;
        this.#nextReadAtMs = Number.NEGATIVE_INFINITY;
        // Only what was known when this read was sent is held back.
        this.#refused = this.#news === newsAtSend;
      } else {
        this.#failedReads += 1;
        this.#failedAtMs = this.#now();
        this.#newsAtFailedRead = newsAtSend;
        const waitMs = READ_RETRY_MS[Math.min(this.#failedReads, READ_RETRY_MS.length) - 1] ?? 0;
        this.#nextReadAtMs = this.#failedAtMs + waitMs;
      }
      this.#pump();
      return;
    }
    this.#failedReads = 0;
    this.#nextReadAtMs = Number.NEGATIVE_INFINITY;
    this.#readThrough = Math.max(this.#readThrough, answer.config.revision);
    this.#settle(answer.config);
    // A revision announced after this read was sent is read once, now.
    this.#pump();
  }

  /** Adopt or rebase onto a copy of the server's layout; true when it is kept for later. */
  #settle(config: Configuration): boolean {
    const outcome = useEditorStore.getState().adoptServerConfiguration(config);
    if (outcome.status === "busy") {
      // A save or a gesture owns the document: keep the copy until it is
      // free (the newer, if a read no longer counted answers after another).
      if (this.#inHand === null || config.revision >= this.#inHand.revision) this.#inHand = config;
      return true;
    }
    if (outcome.status !== "adopted" && outcome.status !== "rebased") return false;
    this.#setOverlay(reconcileOverlay(useLayoutLiveStore.getState().overlay, useEditorStore.getState().baseObjects));
    const lost = outcome.lostToRemoteDelete[0];
    if (lost !== undefined) {
      useLayoutLiveStore.getState().showNotice(`Someone else removed the ${nounFor(lost)} you changed`);
    }
    return false;
  }

  #sweepOverlay(): void {
    // A gesture can be cleared, and a wait after a failed read end, without a
    // change to the store: the sweep finds both.
    this.#pump();
    const overlay = useLayoutLiveStore.getState().overlay;
    if (overlay.size === 0) return;
    const reconciled = reconcileOverlay(overlay, useEditorStore.getState().baseObjects);
    this.#setOverlay(expireOverlay(reconciled, this.#now()));
  }
}
