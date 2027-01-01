import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import {
  RequestStateSchema,
  RequestTransitionSchema,
  isOpenRequest,
  summariseRequest,
  type EventClient,
  type RequestTransition,
  type VenueHandler,
  type VenueRequest,
} from "@omnitwin/types";
import { DayBoardSlotRequestsContext } from "../../pages/hallkeeper/lib/slot-requests-contract.js";
import { ApiError } from "../../api/client.js";
import { listBookingClients, listVenueHandlers, listVenueRequests, makeVenueRequest, moveVenueRequest } from "../../api/requests.js";
import {
  drainEventDayOps,
  enqueueEventDayRequestStep,
  listPendingEventDayOps,
  type QueuedRequestStep,
} from "../../lib/event-day-offline-queue.js";
import { listensForFloorRequests, subscribeRequestsLive } from "../../lib/requests-live.js";
import { correctedNowMs, subscribeClock } from "../../lib/clock-offset.js";
import { answeredWithin } from "../../lib/device-answer.js";
import { saveMayHaveLanded } from "../../lib/may-have-landed.js";
import { useUnsentWords } from "../../lib/unsent-words.js";
import { SlotRequests } from "./SlotRequests.js";
import { aboutRequest, answerAgain, forgetReply, putAwayNotice, requestAnswers, sayNotSent, sayWithoutCard, type RequestAbout } from "./request-replies.js";
import { NONE_ON_THEIR_WAY, pressAnswered, pressOnItsWay, useRequestsOnTheirWay } from "./requests-on-their-way.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { chimeWorthy, playArrivalChime, rememberForChime, useChimeArming, type ChimeMemory } from "../../lib/sound-registry.js";
import {
  SLOT_REQUESTS_UNAVAILABLE,
  SlotRequestsContext,
  mintRequestKey,
  projectRequest,
  roundSeen,
  stepWords,
  type AskAnswer,
  type AskForSomething,
  type ReplayNotice,
  type SlotRequestFailure,
  type SlotRequestsApi,
  type WaitingStep,
} from "./requests-context.js";

// ---------------------------------------------------------------------------
// The requests provider (Ship Friday slice 10).
//
// Mounted around the Day Board by its route (pages/hallkeeper/DayBoardRoute),
// so two things are true on the board:
//
//   1. The Day Board finds a <SlotRequests> in its own context and renders it
//      in the region Lane 6 reserved. The board never learns anything about
//      requests; it hands over a slot's identity and that is the whole
//      contract.
//   2. There is ONE snapshot and ONE socket for the venue, however many slots
//      are on screen.
//
// It is inert for anybody who is not house staff with a venue: no fetch, no
// socket, no chrome. A client signing in pays nothing for this.
//
// Snapshot doctrine throughout: a live frame says "something changed", never
// what changed. The provider refetches and the server's answer is the truth.
// A late answer cannot overwrite a newer one — every response carries the
// sequence it was asked with, and a stale one is dropped on arrival. The
// answer to a press is an answer too: a list asked for before it is dropped
// and asked for again, and one that landed while the press was on its way is
// newer than the press's own answer, so it stands.
//
// Every press says what its card showed: whose the request was, and which
// round of it this is. A "Done" on a card a few seconds behind never closes
// what somebody else has taken up since; the server refuses it, by name.
//
// Offline (L9). Every step pressed on a slab carries a key minted at the
// press. A step that cannot reach the server for want of a connection waits
// in the event-day offline queue under that key, with who pressed it, and is
// said beside its card ("Waiting to send: I'll do it"); it is never shown as
// done, because it is not. A press on a request whose earlier steps still
// wait joins the queue behind them, so the server meets them in the order
// they were pressed. The queue is replayed when the board opens, when the
// socket or the browser comes back, and every 30 s while anything waits:
// a step the server already had is a replay of that step, never a second
// one; a step someone else's move overtook, or one the server refuses this
// person, leaves the queue and is said on its request's card ("Graham has
// this"), or in the board's list of requests while that is not on the page; a
// step that still cannot be sent stops the replay, so the order holds. A step
// pressed by someone else waits for them: it is never sent in the name of
// whoever is signed in now. What is said outlives the board, until it is put
// away (request-replies.ts). An answer that is refused at once is said in the
// same way, with its words: whoever wrote it may have closed the slot by then.
//
// A reading that fails, or that nobody answers for 25 seconds, keeps the list
// last read and says when that was asked for; until one lands, the provider
// asks again every 30 seconds. That is the same question once more, so the
// answer to any of them is taken: where each takes longer than 30 seconds, a
// list still lands.
//
// While the live channel is down nobody hears of a new request, so the list
// may be behind (`lineDown`) until it is read again on the next line.
// ---------------------------------------------------------------------------

const CLOCK_TICK_MS = 30_000;
const REFETCH_DEBOUNCE_MS = 120;
/** How often the queue is tried again while a step waits and no reconnect comes. */
const STEP_RETRY_MS = 30_000;
/** How often the list is asked for again while it could not be read. */
const REQUESTS_RETRY_MS = 30_000;
/** How long the list may go unanswered before that counts as failed: a half-open connection never answers. */
const REQUESTS_READ_TIMEOUT_MS = 25_000;
/** How long a press may go unanswered before it is kept as one with no connection is, to go again under its own key. */
const STEP_ANSWER_TIMEOUT_MS = 25_000;

const NO_STEPS: readonly WaitingStep[] = [];
const NO_NOTICES: readonly ReplayNotice[] = [];

function messageFor(cause: unknown): string {
  return cause instanceof Error && cause.message !== ""
    ? cause.message
    : "That could not be sent — try again in a moment.";
}

type StepFailure = "connection" | "session" | "refused";

/** What a failed step means for the press. */
function classifyStepFailure(cause: unknown): StepFailure {
  // The client wraps a failed fetch and every non-2xx in an ApiError; what
  // reaches here unwrapped is a 2xx whose body could not be read. It may be
  // the API's, cut short, or a page of something in front of it (a hall's
  // Wi-Fi asking to sign in), and then the server never had the step. Under
  // its own key it is one step however often it is sent, so it waits, as with
  // no connection. The same for a 2xx that reads, but not as the API's answer.
  if (!(cause instanceof ApiError)) return "connection";
  if (cause.code === "NETWORK_ERROR" || cause.code === "RESPONSE_VALIDATION_ERROR") return "connection";
  // A session to renew: the step waits for the person to be signed in again.
  if (cause.status === 401) return "session";
  if (cause.status === 408 || cause.status === 429 || cause.status >= 500) return "connection";
  // 403, 404, 409 and the rest: the server has answered this press for good.
  return "refused";
}

/** A step that was pressed, as what is said of it names it. */
type StepMade = Pick<QueuedRequestStep, "commandId" | "venueId" | "requestId" | "bookingId" | "summary" | "transition">;

/** A step that was refused, and how that is said where its card has gone. */
interface RefusedStep extends SlotRequestFailure {
  readonly withoutCard: string;
}

function stepNamed(step: Pick<StepMade, "transition" | "summary">): string {
  return `“${stepWords(step.transition)}” on ${step.summary}`;
}

/** Why a step was not done, in the words of the person reading it. */
function refusalWords(step: StepMade, cause: unknown): string {
  const words = stepNamed(step);
  // Refused for who is asking: the step may have landed before access went,
  // so it is "not confirmed", never "not sent".
  if (cause instanceof ApiError && (cause.status === 403 || cause.code === "IDEMPOTENCY_REQUIRES_VENUE")) {
    return `Your ${words} could not be confirmed: this account can no longer act on this venue’s requests.`;
  }
  if (cause instanceof ApiError && cause.status === 404) {
    return `Your ${words} was not sent. This request is no longer on the board.`;
  }
  return `Your ${words} was not sent. ${messageFor(cause)}`;
}

/** The words that go with how a request finished, or null. */
function wordsWith(transition: RequestTransition): string | null {
  return transition.to === "resolved" ? transition.note ?? null : null;
}

/** Says that a step did not go, and gives back the words that went with it. */
function sayStepNotSent(person: string, step: StepMade, words: string | null, message: string): void {
  const { commandId, venueId, requestId, bookingId, summary } = step;
  sayNotSent(person, venueId, { id: commandId, bookingId, requestId, message }, words === null ? null : { words, summary, bookingId });
}

/** A kept step this page can read: one written by another version of the
 *  page, or damaged, is never sent and never drawn. */
function readableStep(op: QueuedRequestStep): boolean {
  return RequestTransitionSchema.safeParse(op.transition).success
    && RequestStateSchema.safeParse(op.expectedState).success
    && (op.expectedOwnerUserId === null || typeof op.expectedOwnerUserId === "string")
    && (op.expectedRoundStartedAt === undefined || typeof op.expectedRoundStartedAt === "string")
    && typeof op.summary === "string";
}

export function RequestsProvider({ children }: { readonly children: ReactNode }): ReactElement {
  const user = useAuthStore((state) => state.user);
  const venueId = user?.venueId ?? null;
  const userId = user?.id ?? null;
  const userName = user?.name ?? null;
  const userRole = user?.role ?? null;
  const isStaff = listensForFloorRequests(user);
  const enabled = venueId !== null && isStaff;
  // Whose list of open requests this is, and at which venue: nobody's for null.
  const reader = userId === null || venueId === null || !isStaff ? null : `${userId} ${venueId}`;
  useChimeArming(enabled);

  const [requests, setRequests] = useState<readonly VenueRequest[]>([]);
  // The reader the list was read for: it says nothing of what another wrote.
  const [listOf, setListOf] = useState<string | null>(null);
  const [status, setStatus] = useState<SlotRequestsApi["status"]>("loading");
  const [asReadAtMs, setAsReadAtMs] = useState<number | null>(null);
  const [lineDown, setLineDown] = useState(false);
  // The venue's clock, as the board reads it, never this device's own.
  const [nowMs, setNowMs] = useState(() => correctedNowMs());
  const busyIds = useRequestsOnTheirWay(userId ?? "");
  const [failure, setFailure] = useState<RefusedStep | null>(null);
  // L9: this venue's steps waiting in the offline queue, by request.
  const [waiting, setWaiting] = useState<ReadonlyMap<string, readonly WaitingStep[]>>(() => new Map());
  // What this person has written on the cards here, and is still to be told of
  // answers and steps that did not go: kept outside the board, which they leave.
  const kept = useUnsentWords(requestAnswers, userId ?? "", venueId ?? "");
  const notices = kept?.notices ?? NO_NOTICES;

  // Monotonic: a slow answer to an old question never lands on a newer one.
  const sequenceRef = useRef(0);
  // The first question that still counts: a list asked for before something
  // changed, or for somebody else, is not taken. And the newest that landed.
  const countsFromRef = useRef(1);
  const landedSequenceRef = useRef(0);
  // The read still travelling, by its sequence, and how many have landed: an
  // answer to a press looks at both to know which of the two is newer.
  const readingRef = useRef<number | null>(null);
  const landedRef = useRef(0);
  // Whether the last question about the list failed, or had no answer in its
  // time, and no list has landed since.
  const unreadRef = useRef(false);
  // When the last list that landed was asked for; null before one has.
  const landedAskedAtRef = useRef<number | null>(null);
  // Whether the live line is up, and the first question asked since it was.
  const lineRef = useRef({ up: true, from: 1 });
  // Runs from the first question still without an answer to its 25 seconds.
  const unansweredRef = useRef<number | null>(null);
  // Whether the board is still here: a replay or a press may outlive it and
  // ask once more, and that question starts no timer.
  const hereRef = useRef(false);
  const debounceRef = useRef<number | null>(null);
  // The chime's memory of the last snapshot (goal 19 S4): which requests
  // were already known, and which were already escalated. Null until the
  // first snapshot, which chimes for nothing.
  const chimeMemory = useRef<ChimeMemory | null>(null);
  // The floor, read once per venue when a handover first asks for it.
  const handlersRef = useRef<Promise<readonly VenueHandler[]> | null>(null);
  // One replay of the queue at a time; a second caller waits for the first.
  const drainRef = useRef<Promise<void> | null>(null);
  // The open requests as last read, and those a press was on its way for: what
  // was written for a request that leaves the list is said all the same.
  const openRef = useRef<ReadonlyMap<string, RequestAbout>>(new Map());
  const pressedRef = useRef(NONE_ON_THEIR_WAY);

  const stopCounting = useCallback((): void => {
    if (unansweredRef.current === null) return;
    window.clearTimeout(unansweredRef.current);
    unansweredRef.current = null;
  }, []);

  // Resolves once the answer, or the failure, has landed, so a slot's
  // "Try again" shows work for exactly as long as there is work.
  // Asked `again` while no answer has come, it leaves the questions before it
  // standing. Once one has, it is a new question, and its failure is said.
  const read = useCallback((again: boolean): Promise<void> => {
    if (venueId === null || !isStaff) return Promise.resolve();
    sequenceRef.current += 1;
    const sequence = sequenceRef.current;
    if (!again || landedSequenceRef.current >= countsFromRef.current) countsFromRef.current = sequence;
    readingRef.current = sequence;
    const askedAtMs = Date.now();
    // Asked for on the line that is up now, the list is no longer behind for
    // the line's sake once it has landed, or says itself that it could not.
    const onThisLine = (): boolean => lineRef.current.up && sequence >= lineRef.current.from;
    // The list last read stands, from when it was asked for. It stays "error"
    // while it is tried again: the words, and a screen reader, would else
    // change every 30 seconds.
    const failed = (): void => {
      stopCounting();
      unreadRef.current = true;
      setAsReadAtMs(landedAskedAtRef.current);
      setStatus("error");
      if (onThisLine()) setLineDown(false);
    };
    // Live words ask again every few seconds, so a new question never starts
    // the 25 seconds afresh. One that is only late is still being read: the
    // newest may be answered after them, and then it lands as usual.
    if (hereRef.current && unansweredRef.current === null) {
      unansweredRef.current = window.setTimeout(failed, REQUESTS_READ_TIMEOUT_MS);
    }
    return listVenueRequests(venueId, { status: "open" })
      .then((snapshot) => {
        if (readingRef.current === sequence) readingRef.current = null;
        if (sequence < countsFromRef.current || sequence < landedSequenceRef.current) return;
        stopCounting();
        landedSequenceRef.current = sequence;
        landedRef.current += 1;
        unreadRef.current = false;
        landedAskedAtRef.current = askedAtMs;
        setAsReadAtMs(onThisLine() ? null : askedAtMs);
        setRequests(snapshot);
        setListOf(reader);
        setStatus("ready");
        if (onThisLine()) setLineDown(false);
        // The clock moves with the snapshot, so a request that has just
        // arrived is judged fresh and the slot pulses exactly once.
        setNowMs(correctedNowMs());
        // One chime per arrival that is not this person's own ask, one per
        // escalation to this administrator; the first snapshot is silent.
        if (userId !== null && userRole !== null) {
          const decision = chimeWorthy(chimeMemory.current, snapshot, { id: userId, role: userRole });
          if (decision.arrivals.length > 0 || decision.escalations.length > 0) playArrivalChime();
        }
        chimeMemory.current = rememberForChime(snapshot);
      })
      .catch(() => {
        if (readingRef.current === sequence) readingRef.current = null;
        // Set aside, or what it asked has been answered since.
        if (sequence < countsFromRef.current || landedSequenceRef.current >= countsFromRef.current) return;
        failed();
      });
  }, [venueId, isStaff, userId, userRole, reader, stopCounting]);
  const refresh = useCallback((): Promise<void> => read(false), [read]);
  const readAgain = useCallback((): Promise<void> => read(true), [read]);

  // No question's 25 seconds outlive the venue it was about, or the board,
  // and neither does the time a list was read. It stands above the first
  // read, which must find the board here to be timed at all.
  useEffect(() => {
    hereRef.current = true;
    landedAskedAtRef.current = null;
    setAsReadAtMs(null);
    return () => {
      hereRef.current = false;
      stopCounting();
    };
  }, [enabled, venueId, stopCounting]);

  useEffect(() => {
    if (!enabled) {
      // A read asked for the last person or venue is nobody's now.
      countsFromRef.current = sequenceRef.current + 1;
      readingRef.current = null;
      unreadRef.current = false;
      setRequests([]);
      setStatus("loading");
      chimeMemory.current = null;
      handlersRef.current = null;
      return;
    }
    void refresh();
  }, [enabled, refresh]);

  // A list that could not be read is asked for again every so often until one
  // lands: a live word or a reconnect may be a long time coming.
  useEffect(() => {
    if (!enabled || status !== "error") return;
    const timer = window.setInterval(() => { void readAgain(); }, REQUESTS_RETRY_MS);
    return () => { window.clearInterval(timer); };
  }, [enabled, status, readAgain]);

  // The queue is the truth about what waits: this venue's steps, by request,
  // in the order they were pressed.
  const readWaiting = useCallback((): Promise<void> => {
    if (!enabled) return Promise.resolve();
    return listPendingEventDayOps()
      .then((ops) => {
        const byRequest = new Map<string, WaitingStep[]>();
        for (const op of ops) {
          if (op.kind !== "request_step" || op.venueId !== venueId || !readableStep(op)) continue;
          const list = byRequest.get(op.requestId) ?? [];
          list.push({
            commandId: op.commandId,
            transition: op.transition,
            authorUserId: op.authorUserId,
            authorName: op.authorName,
          });
          byRequest.set(op.requestId, list);
        }
        // With none before and none now it stays as it is: another empty one would have the whole board drawn anew.
        setWaiting((current) => (current.size === 0 && byRequest.size === 0 ? current : byRequest));
      })
      .catch(() => undefined);
  }, [enabled, venueId]);
  // A press may be kept for later by a board that its writer has left since: the
  // one that is open now reads what waits whenever a press of theirs is over.
  useEffect(() => { void readWaiting(); }, [busyIds, readWaiting]);

  const handlers = useCallback((): Promise<readonly VenueHandler[]> => {
    if (venueId === null || !isStaff) return Promise.resolve([]);
    if (handlersRef.current === null) {
      // A failed read is not kept: the next press asks again.
      handlersRef.current = listVenueHandlers(venueId).catch((cause: unknown) => {
        handlersRef.current = null;
        throw cause;
      });
    }
    return handlersRef.current;
  }, [venueId, isStaff]);

  // Read each time it is asked for: a client's link may have come or gone.
  const clientsOf = useCallback((bookingId: string): Promise<readonly EventClient[]> => (
    venueId === null || !isStaff ? Promise.resolve([]) : listBookingClients(venueId, bookingId)
  ), [venueId, isStaff]);

  // The live channel. Every frame is a nudge to refetch, debounced so a burst
  // of activity is one request rather than five.
  useEffect(() => {
    if (!enabled) return;
    const scheduleRefresh = (): void => {
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
      debounceRef.current = window.setTimeout(() => {
        debounceRef.current = null;
        void refresh();
      }, REFETCH_DEBOUNCE_MS);
    };
    const unsubscribe = subscribeRequestsLive((event) => {
      if (event.kind === "request" && event.venueId === venueId) scheduleRefresh();
      if (event.kind === "connection") {
        lineRef.current = { up: event.connected, from: sequenceRef.current + 1 };
        if (!event.connected) {
          setLineDown(true);
          setAsReadAtMs(landedAskedAtRef.current);
        }
      }
      // The channel opened, the first time or again: what happened before it
      // did was not heard, so the list is read again rather than trusted.
      if (event.kind === "reconnected") scheduleRefresh();
    });
    return () => {
      unsubscribe();
      lineRef.current = { up: true, from: 1 };
      setLineDown(false);
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
    };
  }, [enabled, venueId, refresh]);

  // A slow clock for "four minutes ago". Never per frame. A new reading of
  // the venue's clock may move "now" by minutes, so it is taken at once.
  useEffect(() => {
    if (!enabled) return;
    const tell = (): void => { setNowMs(correctedNowMs()); };
    const timer = window.setInterval(tell, CLOCK_TICK_MS);
    const leave = subscribeClock(tell);
    return () => {
      window.clearInterval(timer);
      leave();
    };
  }, [enabled]);

  /** Lay the server's answer to a press on the list. `pressedAt` is how many
   *  lists had landed when it was pressed: one that landed since was read
   *  after this answer was on its way, and may hold a later step. */
  const merge = useCallback((updated: VenueRequest, pressedAt: number, made = false): void => {
    const listLandedSince = landedRef.current !== pressedAt;
    setRequests((current) => {
      const known = current.find((item) => item.id === updated.id);
      if (known !== undefined && Date.parse(known.updatedAt) > Date.parse(updated.updatedAt)) return current;
      // Gone from a list read since: finished by somebody in the meantime.
      if (known === undefined && listLandedSince && !made) return current;
      const withoutIt = current.filter((item) => item.id !== updated.id);
      // A finished request leaves the slab; everything else stays, newest first.
      if (updated.state === "resolved") return withoutIt;
      // Only a list says who reads its conversation, and whether its client
      // still can: a step changes nothing of either.
      const here: VenueRequest = {
        ...updated,
        ...(known?.threadAudience === undefined ? {} : { threadAudience: known.threadAudience }),
        ...(known?.clientCanRead === undefined ? {} : { clientCanRead: known.clientCanRead }),
      };
      return [here, ...withoutIt].sort(
        (left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt),
      );
    });
    setNowMs(correctedNowMs());
    // What this phone wrote is known to it: the next snapshot does not chime for it.
    if (chimeMemory.current !== null) {
      chimeMemory.current = new Map(chimeMemory.current).set(updated.id, updated.escalatedAt);
    }
    // A list still travelling was asked for before this step was made, and
    // would put the card back as it stood; and where one landed on the way,
    // the two are told apart by asking. And where the list could not be read,
    // the house has just answered. Each time the list is read again.
    if (readingRef.current !== null || listLandedSince || unreadRef.current) void refresh();
  }, [refresh]);

  // Replay this venue's waiting steps, as the person who pressed them, in the
  // order they were pressed; everything else in the queue is left for the
  // screen or the person it belongs to.
  const drain = useCallback((): Promise<void> => {
    if (!enabled || userId === null) return Promise.resolve();
    if (drainRef.current !== null) return drainRef.current;
    // Requests whose earlier step was refused in this replay: this person's
    // later steps on them were pressed on top of it, so they are not sent.
    const overtaken = new Set<string>();
    let answered = false;
    const say = (op: QueuedRequestStep, message: string): void => {
      sayStepNotSent(op.authorUserId, op, readableStep(op) ? wordsWith(op.transition) : null, message);
    };
    const run = drainEventDayOps((op) => {
      if (op.kind !== "request_step" || op.venueId !== venueId) return Promise.resolve("left" as const);
      // Sent only as the person who pressed it, asked again before every
      // send: the person signed in can change while a replay runs.
      if (op.authorUserId !== useAuthStore.getState().user?.id) return Promise.resolve("left" as const);
      if (!readableStep(op)) {
        say(op, "A step kept by another version of this page could not be read, so it was not sent.");
        return Promise.resolve("refused" as const);
      }
      if (overtaken.has(op.requestId)) {
        say(op, `Your ${stepNamed(op)} was not sent: the step before it was not.`);
        return Promise.resolve("refused" as const);
      }
      const expected = {
        expectedState: op.expectedState,
        expectedOwnerUserId: op.expectedOwnerUserId,
        ...(op.expectedRoundStartedAt === undefined ? {} : { expectedRoundStartedAt: op.expectedRoundStartedAt }),
      };
      const pressedAt = landedRef.current;
      return moveVenueRequest(op.requestId, { ...op.transition, ...expected }, op.commandId)
        .then((moved) => {
          answered = true;
          merge(moved, pressedAt);
          return "applied" as const;
        })
        .catch((cause: unknown) => {
          const failure = classifyStepFailure(cause);
          // Still no way through: the replay stops here, so the order holds.
          if (failure === "connection" || failure === "session") throw cause;
          answered = true;
          overtaken.add(op.requestId);
          say(op, refusalWords(op, cause));
          return "refused" as const;
        });
    })
      .catch(() => undefined)
      // The server's answer is the truth: what it took and what it refused are
      // read again together.
      .then(() => readWaiting())
      .then(() => (answered ? refresh() : undefined))
      .finally(() => { drainRef.current = null; });
    drainRef.current = run;
    return run;
  }, [enabled, venueId, userId, merge, readWaiting, refresh]);

  // The queue's steps stand from the moment the board opens, and are tried
  // at once; and again whenever the browser says it is back online.
  useEffect(() => {
    if (!enabled) {
      setWaiting(new Map());
      return;
    }
    void readWaiting().then(() => drain());
    const onOnline = (): void => { void drain(); };
    window.addEventListener("online", onOnline);
    // The socket opening is the surest sign the floor can be reached.
    const unsubscribe = subscribeRequestsLive((event) => {
      if (event.kind === "reconnected") void drain();
    });
    return () => {
      window.removeEventListener("online", onOnline);
      unsubscribe();
    };
  }, [enabled, readWaiting, drain]);

  // A step queued on a server blip has no reconnect to wait for: while any
  // of this person's steps wait, the queue is tried again every so often.
  const mineWaiting = useMemo(() => {
    let count = 0;
    for (const steps of waiting.values()) count += steps.filter((step) => step.authorUserId === userId).length;
    return count;
  }, [waiting, userId]);
  useEffect(() => {
    if (!enabled || mineWaiting === 0) return;
    const timer = window.setInterval(() => { void drain(); }, STEP_RETRY_MS);
    return () => { window.clearInterval(timer); };
  }, [enabled, mineWaiting, drain]);

  const byBooking = useMemo(() => {
    const map = new Map<string, VenueRequest[]>();
    for (const request of requests) {
      if (request.bookingId === null) continue;
      const list = map.get(request.bookingId) ?? [];
      list.push(request);
      map.set(request.bookingId, list);
    }
    return map;
  }, [requests]);

  const requestsFor = useCallback(
    (bookingId: string): readonly VenueRequest[] => byBooking.get(bookingId) ?? [],
    [byBooking],
  );

  const ask = useCallback((
    slot: { readonly bookingId: string; readonly eventId: string | null; readonly roomId: string },
    input: AskForSomething,
  ): Promise<AskAnswer> => {
    if (venueId === null) return Promise.resolve({ made: null, unsure: false, why: null });
    const pressedAt = landedRef.current;
    return makeVenueRequest(venueId, {
      roomId: slot.roomId,
      bookingId: slot.bookingId,
      eventId: slot.eventId,
      kind: input.kind,
      urgency: input.urgency,
      quantity: input.quantity,
      detail: input.detail,
      ...(input.forClientUserId === null ? {} : { forClientUserId: input.forClientUserId }),
      idempotencyKey: input.idempotencyKey,
    })
      .then((made) => {
        merge(made, pressedAt, true);
        return { made, unsure: false, why: null };
      })
      .catch((cause: unknown) => {
        const unsure = saveMayHaveLanded(cause);
        return { made: null, unsure, why: unsure ? null : messageFor(cause) };
      });
  }, [venueId, merge]);

  // Keep a press for later, under the key it was pressed with (L9).
  const keep = useCallback((request: VenueRequest, transition: RequestTransition, commandId: string): Promise<void> => {
    if (venueId === null || userId === null) return Promise.reject(new Error("No venue to keep this for."));
    const before = waiting.get(request.id) ?? NO_STEPS;
    const projected = projectRequest(request, before, userId);
    const round = roundSeen(request, before, userId);
    return enqueueEventDayRequestStep({
      venueId,
      requestId: request.id,
      bookingId: request.bookingId,
      summary: summariseRequest({ kind: request.kind, quantity: request.quantity }),
      transition,
      // What this person saw when they pressed: the server's state and owner
      // with their own waiting steps landed on it.
      expectedState: projected.state,
      expectedOwnerUserId: projected.ownerUserId,
      ...(round === null ? {} : { expectedRoundStartedAt: round }),
      commandId,
      authorUserId: userId,
      authorName: userName ?? "A colleague",
    }).then(() => readWaiting());
  }, [venueId, userId, userName, readWaiting, waiting]);

  const move = useCallback((request: VenueRequest, transition: RequestTransition): void => {
    // One key per press: sending it again is this press again, never a second step.
    const commandId = mintRequestKey();
    const person = userId ?? "";
    const answers = transition.to === "resolved";
    const step: StepMade = { commandId, venueId: request.venueId, requestId: request.id, ...aboutRequest(request), transition };
    pressOnItsWay(person, request.id);
    setFailure(null);
    if (answers) answerAgain(person, request.venueId, request.id);
    // An answer that did not go is said with its words until it is put away, and
    // wherever its writer is by then. Any other step is said on its card.
    const refused = (message: string, onCard: string): void => {
      if (answers) sayStepNotSent(person, step, wordsWith(transition), message);
      else setFailure({ requestId: request.id, message: onCard, withoutCard: message });
    };
    const cannotKeep = (tried: boolean): void => {
      refused(
        tried
          ? `Nobody can tell whether your ${stepNamed(step)} was sent: no clear answer came back, and this device could not keep it to send again. Look at the request when the connection is back.`
          : `Your ${stepNamed(step)} was not sent, and this device could not keep it to send later. Press it again when the connection is back.`,
        "This could not be sent or kept to send later — try again when the connection is back.",
      );
    };
    // This person's earlier steps on this request still wait: this one waits
    // behind them, so the server meets them in the order they were pressed.
    // A colleague's waiting step is theirs to send and holds nothing back.
    if (waiting.get(request.id)?.some((step) => step.authorUserId === userId) === true) {
      void keep(request, transition, commandId)
        .then(() => {
          if (answers) forgetReply(person, request.venueId, request.id);
          // Kept: the card says "Waiting to send" from here. A replay already
          // under way listed the queue before this press, so the second
          // asks again once it has finished; neither holds the card busy.
          void drain().then(() => drain());
        })
        .catch(() => { cannotKeep(false); })
        .finally(() => { pressAnswered(person, request.id); });
      return;
    }
    // What this card showed: whose it was, and which round of it. Not the
    // state: a colleague's "Seen" while this was on its way changes nothing
    // that "I’ll do it" depends on, and the server judges the ladder itself.
    const round = roundSeen(request, NO_STEPS, userId);
    const seen = {
      expectedOwnerUserId: request.ownerUserId,
      ...(round === null ? {} : { expectedRoundStartedAt: round }),
    };
    const pressedAt = landedRef.current;
    void answeredWithin(moveVenueRequest(request.id, { ...transition, ...seen }, commandId), STEP_ANSWER_TIMEOUT_MS)
      .then((answer) => {
        // A line that has gone dead never answers, and nobody can tell what became of the press.
        if (!answer.answered) throw new Error("No answer came.");
        if (answers) forgetReply(person, request.venueId, request.id);
        merge(answer.value, pressedAt);
      })
      .catch((cause: unknown) => {
        // No connection, or no answer of the API's: the press waits, said
        // beside its card, and goes when the floor can be reached.
        if (classifyStepFailure(cause) === "connection") {
          return keep(request, transition, commandId)
            // Its words wait with it, on this device, and outlive the page.
            .then(() => { if (answers) forgetReply(person, request.venueId, request.id); })
            .catch(() => { cannotKeep(true); });
        }
        refused(refusalWords(step, cause), messageFor(cause));
        // Somebody else may have moved it — take the server's word for it.
        return refresh();
      })
      .finally(() => { pressAnswered(person, request.id); });
  }, [merge, refresh, keep, drain, waiting, userId]);

  // A request that leaves the list takes its card away: somebody finished it,
  // or it is no longer this person's to read. What they had written there and
  // not sent, and a step of theirs that was refused meanwhile, have no card to
  // be said on any more, so they are said as what the queue could not do is.
  // What they wrote is looked for among all that is kept, and not only on the
  // cards this board has shown: the request may have been finished while they
  // were away from it, or before they signed in again.
  useEffect(() => {
    if (userId === null || venueId === null || reader === null || listOf !== reader) {
      openRef.current = new Map();
      return;
    }
    if (status !== "ready") return;
    // One that is finished is on the list only for what its client wrote since,
    // and its card has no field for an answer.
    const open = new Map<string, RequestAbout>(requests.filter(isOpenRequest).map((request) => [request.id, aboutRequest(request)]));
    const before = new Map<string, RequestAbout>([...openRef.current, ...(kept?.replies ?? [])]);
    for (const [requestId, about] of before) {
      if (open.has(requestId)) continue;
      // Its own press is still on its way, and will say what became of it.
      if (busyIds.has(requestId)) {
        open.set(requestId, about);
        continue;
      }
      const refusal = failure?.requestId === requestId && pressedRef.current.has(requestId) ? failure.withoutCard : null;
      sayWithoutCard(userId, venueId, requestId, about, refusal);
    }
    pressedRef.current = busyIds;
    openRef.current = open;
  }, [userId, venueId, reader, listOf, status, requests, kept, busyIds, failure]);

  const waitingSteps = useCallback(
    (requestId: string): readonly WaitingStep[] => waiting.get(requestId) ?? NO_STEPS,
    [waiting],
  );
  const replayNotices = useCallback(
    (bookingId: string): readonly ReplayNotice[] => {
      const here = notices.filter((notice) => notice.bookingId === bookingId);
      return here.length === 0 ? NO_NOTICES : here;
    },
    [notices],
  );
  const dismissNotice = useCallback((noticeId: string): void => {
    if (userId !== null && venueId !== null) putAwayNotice(userId, venueId, noticeId);
  }, [userId, venueId]);

  const value = useMemo<SlotRequestsApi>(
    () => enabled
      ? {
        status, asReadAtMs, lineDown, nowMs, requests, requestsFor, retry: readAgain, ask, move, busyIds, failure, handlers,
        clientsOf, waitingSteps, notices, replayNotices, dismissNotice,
      }
      : SLOT_REQUESTS_UNAVAILABLE,
    [
      enabled, status, asReadAtMs, lineDown, nowMs, requests, requestsFor, readAgain, ask, move, busyIds, failure, handlers,
      clientsOf, waitingSteps, notices, replayNotices, dismissNotice,
    ],
  );

  return (
    <SlotRequestsContext.Provider value={value}>
      <DayBoardSlotRequestsContext.Provider value={enabled ? SlotRequests : null}>
        {children}
      </DayBoardSlotRequestsContext.Provider>
    </SlotRequestsContext.Provider>
  );
}

export default RequestsProvider;
