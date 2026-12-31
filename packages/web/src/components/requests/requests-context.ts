import { createContext, useContext } from "react";
import {
  nextRequestState,
  type EventClient,
  type RequestKind,
  type RequestOutcome,
  type RequestState,
  type RequestTransition,
  type RequestUrgency,
  type VenueHandler,
  type VenueRequest,
} from "@omnitwin/types";
import type { SlotRequestsProps } from "../../pages/hallkeeper/lib/slot-requests-contract.js";
import { NONE_ON_THEIR_WAY } from "./requests-on-their-way.js";

// ---------------------------------------------------------------------------
// One store for every slab on the screen (Ship Friday slice 10).
//
// The Day Board can hold a dozen slots; each asking the API for its own
// requests would be a dozen fetches and a dozen sockets. Instead the provider
// holds ONE snapshot of the venue's open requests and hands each slot the
// slice that belongs to its booking. The slot's props come from the Day
// Board's contract leaf, type-only, so nothing here loads the board's page.
// ---------------------------------------------------------------------------

export interface AskForSomething {
  readonly kind: RequestKind;
  readonly urgency: RequestUrgency;
  readonly quantity: number | null;
  readonly detail: string | null;
  /** The client who asked by phone, when it is written down for them. */
  readonly forClientUserId: string | null;
  /** Minted once per composer, so pressing "Send it" again after a failure
   *  replays the same request instead of making a second one. */
  readonly idempotencyKey: string;
}

/** The last step that could not be taken, said on the card of the request that
 *  would not move. An answer that was refused is a ReplayNotice instead: its
 *  writer may have closed the slot by then. What became of an ask is kept with
 *  the ask (slot-asks.ts). */
export interface SlotRequestFailure {
  readonly requestId: string;
  readonly message: string;
}

/** L9: a step pressed on this device that waits in the offline queue. It is
 *  not the server's yet, so it never changes what the card says the request
 *  is; it is said beside it, in the words of the button that was pressed. */
export interface WaitingStep {
  readonly commandId: string;
  readonly transition: RequestTransition;
  readonly authorUserId: string;
  readonly authorName: string;
}

/** What could not be sent: a step that a replay of the queue could not do
 *  (L9), an answer that was refused, or one whose request left the board first.
 *  Said once: on its request's card while that is on the page, else on the slot
 *  it was about while that is open, else in the board's list of requests, until
 *  the person reading it puts it away. */
export interface ReplayNotice {
  readonly id: string;
  /** Null for a request made about a room with no booking. */
  readonly bookingId: string | null;
  readonly requestId: string;
  readonly message: string;
  /** The words it gives are nowhere else: their request has no card to hold
   *  them. Until it is put away they count as words that were not sent. */
  readonly onlyCopy?: true;
}

/** Where a request stands once this person's waiting steps land: the state
 *  and owner the next press is pressed against, and whether they will own
 *  it. Only for what to offer and what a kept press expects; the card says
 *  what the server says. The owner moves as the server moves it: taking a
 *  request makes it yours, finishing an unowned one does too, and a reopen
 *  leaves it nobody's. */
export function projectRequest(
  request: Pick<VenueRequest, "state" | "ownerUserId">,
  steps: readonly WaitingStep[],
  meId: string | null,
): { readonly state: RequestState; readonly ownerUserId: string | null; readonly mine: boolean } {
  let state = request.state;
  let ownerUserId = request.ownerUserId;
  for (const step of steps) {
    if (step.authorUserId !== meId || !nextRequestState(state, step.transition.to).ok) continue;
    state = step.transition.to;
    if (state === "accepted" || (state === "resolved" && ownerUserId === null)) ownerUserId = meId;
    if (state === "reopened") ownerUserId = null;
  }
  return { state, ownerUserId, mine: ownerUserId !== null && ownerUserId === meId };
}

/** Which round of the request a press belongs to, as this person saw it: when
 *  it was made or last reopened. Null when it cannot be told: an older server
 *  does not say (and would refuse a step that named one), and a round this
 *  person's own waiting "Reopen" is to begin has no start yet. */
export function roundSeen(
  request: Pick<VenueRequest, "roundStartedAt">,
  steps: readonly WaitingStep[],
  meId: string | null,
): string | null {
  if (request.roundStartedAt === undefined) return null;
  const reopens = steps.some((step) => step.authorUserId === meId && step.transition.to === "reopened");
  return reopens ? null : request.roundStartedAt;
}

/** Whether this person may take a request now ("I’ll do it" on the slot,
 *  Take it on the Day Board): the ladder allows it from where it stands once
 *  their waiting steps land, and a handover in flight is for the person it
 *  was handed to, for the one who handed it on (their relief may never come),
 *  or an admin. The server decides again. */
export function mayTakeRequest(
  request: Pick<VenueRequest, "handoverToUserId" | "ownerUserId">,
  state: RequestState,
  meId: string | null,
  admin: boolean,
): boolean {
  if (!nextRequestState(state, "accepted").ok) return false;
  if (state !== "handed-over") return true;
  return admin || (meId !== null && (request.handoverToUserId === meId || request.ownerUserId === meId));
}

const OUTCOME_WORDS: Readonly<Record<RequestOutcome, string>> = {
  done: "Done",
  not_possible: "Could not",
  no_longer_needed: "Not needed",
  substituted: "Done another way",
};

/** A step in the words of the slab button that makes it. */
export function stepWords(transition: RequestTransition): string {
  switch (transition.to) {
    case "acknowledged":
      return "Seen";
    case "accepted":
      return "I’ll do it";
    case "underway":
      return "On it";
    case "handed-over":
      return "Hand over";
    case "resolved":
      return OUTCOME_WORDS[transition.outcome];
    case "reopened":
      return "Reopen";
    default: {
      const exhausted: never = transition;
      throw new Error(`Unhandled step ${String(exhausted)}`);
    }
  }
}

/** A v4 UUID for a press. A phone on a page served without a secure context
 *  has no randomUUID, but it has getRandomValues, so the key is as random
 *  there as anywhere: it lands in a ledger shared by the whole house. */
export function mintRequestKey(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** What became of an ask: the request the house holds under its key, or none.
 *  `unsure` when no clear answer came, so the house may have it; `why` is the
 *  reason it was refused, in the server's words, and none otherwise. */
export interface AskAnswer {
  readonly made: VenueRequest | null;
  readonly unsure: boolean;
  readonly why: string | null;
}

export const ASK_NOT_CONFIRMED = "No clear answer came back, so this page cannot tell whether your request was sent. It is kept here; send it again as it is, and it will not be asked for twice.";

export interface SlotRequestsApi {
  /** "error" from the first reading that fails, or that nobody answers, until
   *  one lands: the list is asked for again by itself meanwhile. */
  readonly status: "loading" | "ready" | "error";
  /** While the list could not be read again, or the line that says when it
   *  changes is down: when the one that stands was asked for (device clock).
   *  Null while the list is current, and when none has ever landed. */
  readonly asReadAtMs?: number | null;
  /** The line that says when a request is made or moved is down, or is up
   *  again and the list not read since: what stands may be behind, and nothing
   *  on the screen may call itself live. */
  readonly lineDown?: boolean;
  /** The clock the slabs read. Refreshed whenever a snapshot lands, so an
   *  arrival is always judged against a current instant. */
  readonly nowMs: number;
  /** Every open request in the venue (goal 19 S3): the board derives each
   *  slot's ring and the UNOWNED rail from this one list. */
  readonly requests: readonly VenueRequest[];
  readonly requestsFor: (bookingId: string) => readonly VenueRequest[];
  /** Ask for the venue's open requests again after a failed load. Resolves
   *  once the answer, or the failure, has landed. */
  readonly retry: () => Promise<void>;
  /** Resolves with what became of the ask, and why it could not be sent where
   *  the house said so (`why`). */
  readonly ask: (slot: SlotRequestsProps, input: AskForSomething) => Promise<AskAnswer>;
  readonly move: (request: VenueRequest, transition: RequestTransition) => void;
  /** The requests a press is on its way for, each until its own answer comes,
   *  so their cards show work and the rest stay still. */
  readonly busyIds: ReadonlySet<string>;
  readonly failure: SlotRequestFailure | null;
  /** The people a request can be handed to (goal 19 S4), read once per board
   *  and kept; a failed read rejects, so the picker can say so and ask again. */
  readonly handlers: () => Promise<readonly VenueHandler[]>;
  /** The clients whose account is linked to the event a booking is part of:
   *  who a request can be written down for. A failed read rejects. */
  readonly clientsOf: (bookingId: string) => Promise<readonly EventClient[]>;
  /** L9: this device's steps on one request still waiting in the offline
   *  queue, in the order they were pressed. */
  readonly waitingSteps: (requestId: string) => readonly WaitingStep[];
  /** Everything that could not be sent, wherever it belongs. */
  readonly notices?: readonly ReplayNotice[];
  /** What could not be sent of this slot's requests. */
  readonly replayNotices: (bookingId: string) => readonly ReplayNotice[];
  readonly dismissNotice: (noticeId: string) => void;
}

const EMPTY: readonly VenueRequest[] = [];
const NO_HANDLERS: readonly VenueHandler[] = [];
const NO_CLIENTS: readonly EventClient[] = [];
const NO_STEPS: readonly WaitingStep[] = [];
const NO_NOTICES: readonly ReplayNotice[] = [];

/** What a slab sees when no provider is mounted: nothing, calmly. */
export const SLOT_REQUESTS_UNAVAILABLE: SlotRequestsApi = {
  status: "loading",
  nowMs: 0,
  requests: EMPTY,
  requestsFor: () => EMPTY,
  retry: () => Promise.resolve(),
  ask: () => Promise.resolve({ made: null, unsure: false, why: null }),
  move: () => { /* no provider mounted — nothing to send */ },
  busyIds: NONE_ON_THEIR_WAY,
  failure: null,
  handlers: () => Promise.resolve(NO_HANDLERS),
  clientsOf: () => Promise.resolve(NO_CLIENTS),
  waitingSteps: () => NO_STEPS,
  replayNotices: () => NO_NOTICES,
  dismissNotice: () => { /* no provider mounted — nothing was said */ },
};

export const SlotRequestsContext = createContext<SlotRequestsApi>(SLOT_REQUESTS_UNAVAILABLE);

export function useSlotRequests(): SlotRequestsApi {
  return useContext(SlotRequestsContext);
}
