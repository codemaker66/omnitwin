import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ObservationKind, RecordObservation, SlotObservation } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { listVenueObservations, recordVenueObservation } from "../../../api/observations.js";
import { correctedNowMs } from "../../../lib/clock-offset.js";
import {
  drainEventDayOps,
  enqueueEventDayObservation,
  listPendingEventDayOps,
  type QueuedEventDayOp,
} from "../../../lib/event-day-offline-queue.js";
import { putNameWithRow, removeKeptRow } from "../../../lib/event-day-kept.js";
import { isTheirs, signedAs } from "../../../lib/kept-work.js";
import { openRefusedWork, REFUSED_WORK_DBS, type RefusedWork } from "../../../lib/refused-work.js";
import { subscribeRequestsLive } from "../../../lib/requests-live.js";
import { useAuthStore } from "../../../stores/auth-store.js";

// ---------------------------------------------------------------------------
// The board's facts about its rooms (goal 19 S5; D1, D10, D12).
//
// One snapshot for the day, refetched when a fact lands anywhere in the
// venue (the live frame says something changed, never what) and after a
// reconnect. A tap is sent at once with its own key and the corrected
// clock's time; if the send fails for want of a connection the fact stands
// on this screen with that time and waits in the offline queue, which drains
// in tap order when the socket or the browser comes back. A fact the server
// refuses for good (a booking that is gone, a time outside it) is set aside
// on the device and named, and the taps behind it go on; a tap the server
// could not be asked to keep (no connection, a session to renew, an answer
// that was not the API's) stays. Nothing here writes a time on a booking.
//
// A tap is sent only while the person who made it is the one signed in
// (lib/kept-work.ts). The next person at the tablet is told that it waits
// (`waiting`), and it does not stand on the board for them: the record does
// not have it, and they may record the same themselves. Once the board shows
// what it says, it adds nothing, and goes.
//
// What this screen shows is the server's list with this person's own taps
// standing in it until the server lists them: a tap just recorded, and every
// tap of theirs still in the queue (id "queued:<key>"). A refetch never drops
// them.
//
// A reading that fails, or that nobody answers for 25 seconds, keeps what the
// board last read and says when that was asked for; until one lands, the
// board asks again every 30 seconds.
// ---------------------------------------------------------------------------

const REFETCH_DEBOUNCE_MS = 120;
/** How often the queue is tried again while a tap waits and no reconnect
 *  comes, and the day's facts while they could not be read. */
export const QUEUE_RETRY_MS = 30_000;
/** How long the day's facts may go unanswered before that counts as failed: a half-open connection never answers. */
export const OBSERVATIONS_READ_TIMEOUT_MS = 25_000;
const QUEUED_ID_PREFIX = "queued:";
const NO_COUNTS: ReadonlyMap<string, number> = new Map();
const NO_FACTS: readonly SlotObservation[] = [];

/** What was read, or what stands already where both are empty: another empty
 *  list would have the whole board drawn anew. */
function unlessBothEmpty<T>(read: readonly T[]): (current: readonly T[]) => readonly T[] {
  return (current) => (current.length === 0 && read.length === 0 ? current : read);
}

/** A fact about a room as the queue keeps it. */
export type QueuedFact = Extract<QueuedEventDayOp, { readonly kind: "observation_record" }>;

export type RecordOutcome = "sent" | "queued";

export interface SlotObservationsApi {
  /** The day's facts, with this device's queued taps standing among them. */
  readonly observations: readonly SlotObservation[];
  /** The state of the day's read: a tap neither needs nor changes it. */
  readonly status: "idle" | "loading" | "ready" | "failed";
  /** While the day's facts could not be read again: when those on screen were
   *  asked for (device clock). Null while the last read landed, and before any has. */
  readonly asReadAtMs: number | null;
  /** This person's taps for this venue still waiting in the offline queue. */
  readonly pendingCount: number;
  /** The same taps, by the booking they are about. */
  readonly pendingByBooking: ReadonlyMap<string, number>;
  /** Taps for this venue that wait here and are not this person's: a
   *  colleague's, or with nobody's name. Never sent for them. */
  readonly waiting: readonly QueuedFact[];
  /** Facts of this person's (or with nobody's name) that the server refused
   *  for good, set aside on this device until they are discarded. */
  readonly refused: readonly RefusedWork<QueuedFact>[];
  readonly discardRefused: (key: string) => void;
  /** Sends a tap that has nobody's name as this person's. Resolves false when
   *  the device could not put their name with it. */
  readonly sendUnderMyName: (fact: QueuedFact) => Promise<boolean>;
  /** Takes a tap off the device unsent. Rejects when the device could not. */
  readonly removeWaiting: (fact: QueuedFact) => Promise<void>;
  /** Record a fact now. Resolves "sent" when the server has it, "queued"
   *  when the connection failed and the queue holds it; rejects when the
   *  server refused it or the session must be renewed. Whoever wants to know
   *  later what became of a queued one gives it its key (`whereTapStands`). */
  readonly record: (bookingId: string, kind: ObservationKind, key?: string) => Promise<RecordOutcome>;
  readonly refresh: () => Promise<void>;
}

/** A fact that is this device's queued tap, not yet the server's. */
export function isQueuedObservation(fact: SlotObservation): boolean {
  return fact.id.startsWith(QUEUED_ID_PREFIX);
}

/** Where a tap made here stands now, told by its own key and by nothing else:
 *  recorded, waiting, or set aside as refused. Null once it is none of these:
 *  it was discarded or removed, so nothing can be said of it. */
export function whereTapStands({ observations, refused }: Pick<SlotObservationsApi, "observations" | "refused">, key: string): RecordOutcome | "refused" | null {
  const listed = observations.filter((fact) => fact.idempotencyKey === key);
  if (listed.some((fact) => !isQueuedObservation(fact))) return "sent";
  if (listed.length > 0) return "queued";
  return refused.some((row) => row.work.input.idempotencyKey === key) ? "refused" : null;
}

type Failure = "connection" | "unauthorized" | "refused";

/** What a failed send means for the tap. */
function classifyFailure(err: unknown): Failure {
  // The client wraps a failed fetch and every non-2xx in an ApiError; what
  // reaches here unwrapped is a 2xx whose body could not be read. It may be
  // the API's, cut short, or a page of something in front of it (a hall's
  // Wi-Fi asking to sign in), and then the server never had the fact. Sending
  // it again under its own key does no harm, so it is kept, as with no
  // connection.
  if (!(err instanceof ApiError)) return "connection";
  if (err.code === "NETWORK_ERROR") return "connection";
  // The same for a 2xx that reads, but not as the API's answer.
  if (err.code === "RESPONSE_VALIDATION_ERROR") return "connection";
  if (err.status === 401 || err.status === 403) return "unauthorized";
  if (err.status === 408 || err.status === 429 || err.status >= 500) return "connection";
  return "refused";
}

/** The key a tap is sent, kept and listed under: a v4 UUID, the only shape the server accepts. */
export function mintTapKey(): string {
  if (typeof crypto === "undefined") throw new Error("This browser cannot mint a key for the tap.");
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The fact as this screen knows it while the queue holds it: this person's
 *  own, since it is sent only under them and drawn only for them. */
function provisional(venueId: string, actorName: string, input: RecordObservation): SlotObservation {
  return {
    id: `${QUEUED_ID_PREFIX}${input.idempotencyKey}`,
    venueId,
    bookingId: input.bookingId,
    spaceId: null,
    kind: input.kind,
    observedAt: input.observedAt,
    recordedAt: input.observedAt,
    actorUserId: null,
    actorName,
    actorRole: "hallkeeper",
    idempotencyKey: input.idempotencyKey,
  };
}

/** The server's rows, then this screen's own facts the server has not listed. */
function merge(server: readonly SlotObservation[], local: readonly SlotObservation[]): readonly SlotObservation[] {
  if (local.length === 0) return server;
  const known = new Set(server.map((row) => row.idempotencyKey));
  const standing = local.filter((row) => !known.has(row.idempotencyKey));
  return standing.length === 0 ? server : [...server, ...standing];
}

/** Whether the board already says what a kept tap says: the server's list has
 *  the same fact for the booking at or after the tap, or it was the last thing
 *  seen there before it. The tap then adds nothing. */
function alreadySaid(fact: QueuedFact, server: readonly SlotObservation[]): boolean {
  const tapped = Date.parse(fact.input.observedAt);
  const ofBooking = server.filter((row) => row.bookingId === fact.input.bookingId);
  if (ofBooking.some((row) => row.kind === fact.input.kind && Date.parse(row.observedAt) >= tapped)) return true;
  const before = ofBooking.filter((row) => Date.parse(row.observedAt) < tapped)
    .reduce<SlotObservation | null>((last, row) => (last === null || Date.parse(row.observedAt) > Date.parse(last.observedAt) ? row : last), null);
  return before?.kind === fact.input.kind;
}

export function useSlotObservations(
  venueId: string | null,
  range: { readonly fromMs: number; readonly toMs: number },
  enabled: boolean,
  actorName: string,
): SlotObservationsApi {
  const active = enabled && venueId !== null;
  // The range by its values: the page rebuilds its object on every clock tick.
  const { fromMs, toMs } = range;
  const stableRange = useMemo(() => ({ fromMs, toMs }), [fromMs, toMs]);
  const [serverRows, setServerRows] = useState<readonly SlotObservation[]>(NO_FACTS);
  // Taps recorded from this screen that the server has not listed yet.
  const [sentRows, setSentRows] = useState<readonly SlotObservation[]>([]);
  // The queue's taps for this venue, as the queue holds them.
  const [queuedRows, setQueuedRows] = useState<readonly SlotObservation[]>([]);
  const [pendingByBooking, setPendingByBooking] = useState<ReadonlyMap<string, number>>(NO_COUNTS);
  // The queue's taps for this venue that are not this person's.
  const [waiting, setWaiting] = useState<readonly QueuedFact[]>([]);
  // Who is signed in: the queue is read again, and theirs sent, when it changes.
  const personId = useAuthStore((store) => store.user?.id ?? null);
  const [refusedStore] = useState(() => openRefusedWork<QueuedFact>(REFUSED_WORK_DBS.dayBoard));
  const [refusedRows, setRefusedRows] = useState<readonly RefusedWork<QueuedFact>[]>([]);
  const readRefused = useCallback((): Promise<void> => (active
    ? refusedStore.list().then((rows) => { setRefusedRows(unlessBothEmpty(rows)); }, () => undefined)
    : Promise.resolve()), [active, refusedStore]);
  // Loading from the first: the day's facts are asked for as the board opens.
  const [status, setStatus] = useState<SlotObservationsApi["status"]>(active ? "loading" : "idle");
  const [asReadAtMs, setAsReadAtMs] = useState<number | null>(null);
  // Monotonic: a slow answer to an old question never lands on a newer one.
  const sequenceRef = useRef(0);
  // When the day's last read that landed was asked for; null before one has.
  const landedAskedAtRef = useRef<number | null>(null);
  // Runs from the first question still without an answer to its 25 seconds.
  const unansweredRef = useRef<number | null>(null);
  // Whether the page is still here: a replay or a tap may outlive it and ask
  // once more, and that question starts no timer.
  const hereRef = useRef(false);
  const debounceRef = useRef<number | null>(null);
  // One drain at a time; a second caller waits for the first.
  const drainRef = useRef<Promise<void> | null>(null);

  const stopCounting = useCallback((): void => {
    if (unansweredRef.current === null) return;
    window.clearTimeout(unansweredRef.current);
    unansweredRef.current = null;
  }, []);

  const refresh = useCallback((): Promise<void> => {
    if (!active) return Promise.resolve();
    sequenceRef.current += 1;
    const sequence = sequenceRef.current;
    const askedAtMs = Date.now();
    // What was read stands, from when it was asked for; with nothing read yet
    // the day could not be read, and there is no time to tell.
    const failed = (): void => {
      stopCounting();
      setAsReadAtMs(landedAskedAtRef.current);
      setStatus((current) => (current === "ready" ? "ready" : "failed"));
    };
    // A first read that failed stays failed while it is tried again: the
    // panel's words, and a screen reader, would else change every 30 seconds.
    setStatus((current) => (current === "idle" ? "loading" : current));
    // Facts landing in the venue ask again every few seconds, so a new
    // question never starts the 25 seconds afresh. The newest may still be
    // answered after them, and then it lands as usual.
    if (hereRef.current && unansweredRef.current === null) {
      unansweredRef.current = window.setTimeout(failed, OBSERVATIONS_READ_TIMEOUT_MS);
    }
    return listVenueObservations(venueId, stableRange)
      .then((rows) => {
        if (sequence !== sequenceRef.current) return;
        stopCounting();
        landedAskedAtRef.current = askedAtMs;
        setAsReadAtMs(null);
        setServerRows(rows);
        const listed = new Set(rows.map((row) => row.idempotencyKey));
        setSentRows((current) => (current.some((row) => listed.has(row.idempotencyKey))
          ? current.filter((row) => !listed.has(row.idempotencyKey))
          : current));
        setStatus("ready");
      })
      .catch(() => {
        if (sequence !== sequenceRef.current) return;
        failed();
      });
  }, [active, venueId, stableRange, stopCounting]);

  // The queue is the truth about what is waiting: this person's taps for this
  // venue stand on the board and are counted by booking; anybody else's are
  // told of beside the place, and neither drawn nor counted.
  const readPending = useCallback((): Promise<void> => {
    if (!active) return Promise.resolve();
    return listPendingEventDayOps()
      .then((ops) => {
        const counts = new Map<string, number>();
        const rows: SlotObservation[] = [];
        const others: QueuedFact[] = [];
        for (const op of ops) {
          if (op.kind !== "observation_record" || op.venueId !== venueId) continue;
          if (!isTheirs(op, personId)) {
            others.push(op);
            continue;
          }
          counts.set(op.input.bookingId, (counts.get(op.input.bookingId) ?? 0) + 1);
          rows.push(provisional(venueId, actorName, op.input));
        }
        setPendingByBooking(counts.size === 0 ? NO_COUNTS : counts);
        setQueuedRows(unlessBothEmpty(rows));
        setWaiting(unlessBothEmpty(others));
      })
      .catch(() => undefined);
  }, [active, venueId, actorName, personId]);

  // A drain may outlive the day it started in (a step to another day, or
  // midnight on an always-on board): its follow-up reads through these, so
  // it asks for the day on screen now, never the day it was started for.
  const refreshRef = useRef(refresh);
  const readPendingRef = useRef(readPending);
  useEffect(() => {
    refreshRef.current = refresh;
    readPendingRef.current = readPending;
  }, [refresh, readPending]);

  // A new day or venue starts from nothing: the old day's rows, its "ready"
  // and the time it was read do not stand in for the new day's read, and a
  // late answer to the old day's question is discarded.
  useEffect(() => {
    sequenceRef.current += 1;
    landedAskedAtRef.current = null;
    setServerRows(NO_FACTS);
    setAsReadAtMs(null);
    setStatus(active ? "loading" : "idle");
  }, [active, venueId, fromMs, toMs]);

  // No question's 25 seconds outlive the day it was about, or the page.
  useEffect(() => {
    hereRef.current = true;
    return () => {
      hereRef.current = false;
      stopCounting();
    };
  }, [active, venueId, fromMs, toMs, stopCounting]);

  // Replay this venue's taps, as the person who made them, in the order they
  // were made; everything else in the queue is left for the screen or the
  // person it belongs to. A tap the server refused for good is set aside and
  // named, then leaves the queue; one it could not be asked to keep stops the
  // drain and waits. The day's facts are read again once a replay landed.
  const drain = useCallback((): Promise<void> => {
    if (!active) return Promise.resolve();
    if (drainRef.current !== null) return drainRef.current;
    const run = drainEventDayOps((op) => {
      if (op.kind !== "observation_record" || op.venueId !== venueId) return Promise.resolve("left" as const);
      // Asked again before every send: the person signed in can change while
      // a replay runs, and nobody else's tap is sent in their name.
      if (!isTheirs(op)) return Promise.resolve("left" as const);
      return recordVenueObservation(venueId, op.input)
        .then((fact) => {
          // The server's row stands from this moment; the queue's copy goes
          // with the ack, and the next read lists the fact in its place.
          setSentRows((current) => [...current, fact]);
          return "applied" as const;
        })
        .catch((err: unknown) => {
          const failure = classifyFailure(err);
          if (failure === "connection" || failure === "unauthorized") throw err;
          // Somebody else has signed in since it went, and the refusal may be
          // about them: it waits for the person who tapped it.
          if (!isTheirs(op)) return "left" as const;
          // Kept aside before it leaves the queue. Where the device cannot,
          // it stays queued, its only copy, and the taps behind it wait.
          return refusedStore.setAside(op.queueKey, op, err instanceof ApiError ? err.status : 0)
            .then(() => "refused" as const);
        });
    })
      .then((acked) => acked.some((op) => op.kind === "observation_record" && op.venueId === venueId))
      .catch(() => false)
      // The set-aside store first: a refused tap has left the queue, and
      // stands in one of the two at every moment.
      .then((landed) => readRefused().then(() => readPendingRef.current()).then(() => (landed ? refreshRef.current() : undefined)))
      .finally(() => { drainRef.current = null; });
    drainRef.current = run;
    return run;
  }, [active, venueId, refusedStore, readRefused]);

  useEffect(() => {
    if (!active) return;
    void refresh();
    // The queue's taps stand from the moment the board opens, before any
    // replay lands, and are read and sent again as somebody else signs in.
    void readPending();
    void readRefused();
    void drain();
    const unsubscribe = subscribeRequestsLive((event) => {
      if (event.kind === "observation" && event.venueId === venueId) {
        if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
        debounceRef.current = window.setTimeout(() => { void refresh(); }, REFETCH_DEBOUNCE_MS);
      } else if (event.kind === "reconnected") {
        // Facts landed while the socket was down; this device's taps may have too.
        void refresh();
        void drain();
      }
    });
    const onOnline = (): void => { void drain(); };
    window.addEventListener("online", onOnline);
    return () => {
      unsubscribe();
      window.removeEventListener("online", onOnline);
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
    };
  }, [active, venueId, refresh, readPending, readRefused, drain]);

  // Somebody else's tap that the board already says adds nothing: it goes from
  // the device without a word. Judged by the server's list alone, once read.
  useEffect(() => {
    if (!active || status !== "ready") return;
    const said = waiting.filter((fact) => alreadySaid(fact, serverRows));
    if (said.length === 0) return;
    void Promise.all(said.map((fact) => removeKeptRow(fact).catch(() => false)))
      .then((gone) => (gone.some(Boolean) ? readPending() : undefined));
  }, [active, status, waiting, serverRows, readPending]);

  const record = useCallback((bookingId: string, kind: ObservationKind, key: string = mintTapKey()): Promise<RecordOutcome> => {
    if (!active) {
      return Promise.reject(new Error("This screen cannot record what the room is doing."));
    }
    const input: RecordObservation = {
      bookingId,
      kind,
      observedAt: new Date(correctedNowMs()).toISOString(),
      idempotencyKey: key,
    };
    const author = signedAs(venueId);
    return recordVenueObservation(venueId, input)
      .then((fact) => {
        setSentRows((current) => [...current, fact]);
        return "sent" as const;
      })
      .catch((err: unknown) => {
        if (classifyFailure(err) !== "connection") throw err;
        // Local feedback now, the true state when the connection returns: the
        // fact stands here with its own time and the queue replays it, under
        // the person who tapped, though somebody else may be signed in by now.
        return enqueueEventDayObservation(venueId, input, author)
          .then(() => readPending())
          .then(() => "queued" as const);
      });
  }, [active, venueId, readPending]);

  const sendUnderMyName = useCallback(async (fact: QueuedFact): Promise<boolean> => {
    const author = signedAs(venueId);
    if (author === null || !(await putNameWithRow(fact, author))) {
      await readPending();
      return false;
    }
    await readPending();
    // A replay already under way listed the queue before this, so the second
    // asks again once it has finished.
    void drain().then(() => drain());
    return true;
  }, [venueId, readPending, drain]);

  const removeWaiting = useCallback(async (fact: QueuedFact): Promise<void> => {
    await removeKeptRow(fact);
    await readPending();
  }, [readPending]);

  const discardRefused = useCallback((key: string): void => {
    void refusedStore.discard(key).then(readRefused, readRefused);
  }, [refusedStore, readRefused]);
  // Its author's to see, or anybody's when nobody's name is with it.
  const refused = useMemo(
    () => refusedRows.filter((row) => row.work.venueId === venueId && (row.work.authorUserId === undefined || isTheirs(row.work, personId))),
    [refusedRows, venueId, personId],
  );

  const observations = useMemo(
    () => merge(serverRows, sentRows.length === 0 ? queuedRows : [...sentRows, ...queuedRows]),
    [serverRows, sentRows, queuedRows],
  );
  const pendingCount = useMemo(() => {
    let count = 0;
    for (const n of pendingByBooking.values()) count += n;
    return count;
  }, [pendingByBooking]);

  // A tap queued on a server blip has no reconnect to wait for: while
  // anything waits, the queue is tried again every so often. A drain that
  // finds no connection fails at once and costs nothing.
  useEffect(() => {
    if (!active || pendingCount === 0) return;
    const timer = window.setInterval(() => { void drain(); }, QUEUE_RETRY_MS);
    return () => { window.clearInterval(timer); };
  }, [active, pendingCount, drain]);

  // Facts that could not be read are asked for again every so often until a
  // read lands: a live word or a reconnect may be a long time coming.
  const unread = status === "failed" || asReadAtMs !== null;
  useEffect(() => {
    if (!active || !unread) return;
    const timer = window.setInterval(() => { void refresh(); }, QUEUE_RETRY_MS);
    return () => { window.clearInterval(timer); };
  }, [active, unread, refresh]);

  return useMemo(
    () => ({ observations, status, asReadAtMs, pendingCount, pendingByBooking, waiting, refused, discardRefused, sendUnderMyName, removeWaiting, record, refresh }),
    [observations, status, asReadAtMs, pendingCount, pendingByBooking, waiting, refused, discardRefused, sendUnderMyName, removeWaiting, record, refresh],
  );
}
