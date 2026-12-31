import { useEffect, useMemo, useRef, useState, type ReactElement, type RefObject } from "react";
import {
  COUNTABLE_REQUEST_KINDS,
  REQUEST_KINDS,
  REQUEST_URGENCIES,
  describeRequestKind,
  describeRequestState,
  describeRequestUrgency,
  isClientSideRole,
  isUnownedRequest,
  nextRequestState,
  type RequestKind,
  type RequestOutcome,
  type VenueHandler,
  type VenueRequest,
} from "@omnitwin/types";
import { VENUE_TIME_ZONE } from "../../pages/diary/lib/board-time.js";
import { AsReadHeading } from "../../pages/hallkeeper/DayBoardAsRead.js";
import type { SlotRequestsProps } from "../../pages/hallkeeper/lib/slot-requests-contract.js";
import {
  deriveSlotRequestSignal,
  type DayBoardSlotRequest,
} from "../../pages/hallkeeper/lib/day-board-state.js";
import { useUnsentWords } from "../../lib/unsent-words.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { useToastStore } from "../../stores/toast-store.js";
import { SlotConversation } from "../conversations/SlotConversation.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { mayTakeRequest, projectRequest, stepWords, useSlotRequests, type WaitingStep } from "./requests-context.js";
import { NO_ASKS, askedFor, leftBehindWords, madeForAnotherRoom, newAsk, putAway, settleAsk, slotAsks, waitingAsk, whatWasAsked, withAsk, type SlotAsk, type SlotAsks } from "./slot-asks.js";
import { useKeptFocus } from "./use-kept-focus.js";
import "./slot-requests.css";

// ---------------------------------------------------------------------------
// The request slab on a Day Board slot (Ship Friday slice 10, gate line 22;
// goal 19 S4 adds the longer ladder and the slot's conversation).
//
// What somebody standing in the room asked for, on the card for that room, on
// every other phone within a second. Three things it is careful about:
//
//   ONE PULSE, THEN A STEADY DOT. The pulse is a CSS animation that runs once
//   when the dot MOUNTS — a new arrival is a new element (the key is the
//   newest request's id), so "once per arrival" is structural rather than a
//   timer somebody has to remember to stop. Whether the newest arrival is
//   still fresh is decided by the pure day-board derivation, so the board,
//   the slab and the tests agree.
//
//   NO CONFIRMATION DIALOGS. Every action is one press on the slab itself:
//   "Seen", "I’ll do it", "On it", "Hand over", and how it finished. Sound is
//   the chime this device opted into (lib/sound-registry.ts), never a surprise.
//
//   THE WORDS CARRY THE MEANING. Under reduced motion the pulse simply does
//   not happen and nothing is lost: the summary line says what is waiting.
//
// Below the cards sits the slot's conversation (SlotConversation): the floor's
// notes on the booking and the thread of every request, each with its own
// audience, so a client's words are read where the client's request is.
// ---------------------------------------------------------------------------

const RESOLUTIONS: readonly { readonly outcome: RequestOutcome; readonly label: string }[] = [
  { outcome: "done", label: "Done" },
  { outcome: "not_possible", label: "Could not" },
  { outcome: "no_longer_needed", label: "Not needed" },
];

const COUNTABLE_KINDS: readonly RequestKind[] = COUNTABLE_REQUEST_KINDS;

/** The office may step in on another person's request; the owner takes
 *  their own forward. The same "senior" rule the API applies. */
const OFFICE_ROLES: readonly string[] = ["admin", "manager", "staff"];

function messageFor(cause: unknown): string {
  return cause instanceof Error && cause.message !== "" ? cause.message : "That could not be read — try again in a moment.";
}

export function toBoardRequest(request: VenueRequest): DayBoardSlotRequest {
  return {
    id: request.id,
    bookingId: request.bookingId,
    roomId: request.roomId,
    kind: request.kind,
    quantity: request.quantity,
    urgency: request.urgency,
    state: request.state,
    ownerUserId: request.ownerUserId,
    ownerName: request.ownerName,
    createdAt: request.createdAt,
    reopenedAt: request.reopenedAt,
    handedOverAt: request.handedOverAt,
    handoverToUserId: request.handoverToUserId,
    handoverToName: request.handoverToName,
  };
}

/** "just now", "4 minutes ago", "an hour ago" — never a clock time the reader
 *  has to subtract from. */
function howLongAgo(iso: string, nowMs: number): string {
  const minutes = Math.floor((nowMs - Date.parse(iso)) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 1) return "just now";
  if (minutes === 1) return "a minute ago";
  if (minutes < 60) return `${String(minutes)} minutes ago`;
  const hours = Math.round(minutes / 60);
  return hours === 1 ? "an hour ago" : `${String(hours)} hours ago`;
}

/** "Waiting to send: Seen · I’ll do it", and a colleague's steps by name. */
function waitingLines(steps: readonly WaitingStep[], meId: string | null): readonly string[] {
  const mine = steps.filter((step) => step.authorUserId === meId).map((step) => stepWords(step.transition));
  const byOthers = new Map<string, string[]>();
  for (const step of steps) {
    if (step.authorUserId === meId) continue;
    byOthers.set(step.authorName, [...(byOthers.get(step.authorName) ?? []), stepWords(step.transition)]);
  }
  return [
    ...(mine.length === 0 ? [] : [`Waiting to send: ${mine.join(" · ")}`]),
    ...[...byOthers].map(([name, words]) => `Waiting for ${name} to sign in on this device: ${words.join(" · ")}`),
  ];
}

/** Who is to take it, to whoever reads it. To the person who has it, it says
 *  that it is still theirs, whoever handed it on: the relief may never come,
 *  and they can take it back. */
function handoverWords(request: VenueRequest, meId: string | null): string {
  const from = request.ownerName ?? "A colleague";
  const to = request.handoverToName ?? "a colleague";
  if (meId !== null && request.handoverToUserId === meId) return `${from} handed this to you.`;
  if (meId !== null && request.ownerUserId === meId) return `This is being handed to ${to}. It stays yours until they take it.`;
  return `${from} is handing this to ${to}.`;
}

export function RequestCard({ request, nowMs }: {
  readonly request: VenueRequest;
  readonly nowMs: number;
}): ReactElement {
  const { move, busyId, failure, handlers, waitingSteps } = useSlotRequests();
  const me = useAuthStore((state) => state.user);
  const meId = me?.id ?? null;
  const senior = me !== null && (OFFICE_ROLES.includes(me.role) || me.platformRole === "admin");
  const waiting = waitingSteps(request.id);
  // L9: the next press follows the presses still waiting to send.
  const next = projectRequest(request, waiting, meId);
  const mine = next.mine;
  const busy = busyId === request.id;
  // Only this request's own failure is said on its card.
  const failed = failure?.requestId === request.id ? failure.message : null;
  const canAcknowledge = nextRequestState(next.state, "acknowledged").ok;
  // A handover in flight is for the person it was handed to; the ladder
  // decides the rest here, and the server decides it again.
  const canAccept = mayTakeRequest(request, next.state, meId, me?.platformRole === "admin");
  const canStart = nextRequestState(next.state, "underway").ok && (mine || senior);
  const canHandOver = nextRequestState(next.state, "handed-over").ok && (mine || senior);
  const canFinish = nextRequestState(next.state, "resolved").ok;
  const [finishing, setFinishing] = useState(false);
  const [substituting, setSubstituting] = useState(false);
  const [note, setNote] = useState("");
  const [handing, setHanding] = useState(false);
  const [floor, setFloor] = useState<readonly VenueHandler[] | null>(null);
  const [floorError, setFloorError] = useState<string | null>(null);
  const [target, setTarget] = useState("");
  const asker = isClientSideRole(request.requestedByRole) ? `${request.requestedByName} (client)` : request.requestedByName;
  const quiet = !handing && !finishing;
  // A step replaces the button that took it: the card keeps the keyboard.
  const whatRef = useRef<HTMLParagraphElement>(null);
  const kept = useKeptFocus(() => whatRef.current);

  const openHandover = (): void => {
    setFinishing(false);
    setSubstituting(false);
    setHanding(true);
    setFloorError(null);
    void handlers()
      .then((people) => { setFloor(people); })
      .catch((cause: unknown) => { setFloorError(messageFor(cause)); });
  };

  return (
    <li className="vv-request" data-urgency={request.urgency} data-state={request.state} {...kept}>
      <p className="vv-request-what" ref={whatRef} tabIndex={-1}>
        {whatWasAsked(request)}
        {request.urgency === "now" && isUnownedRequest(request)
          ? <span className="vv-request-urgent">{describeRequestUrgency(request.urgency)}</span>
          : null}
      </p>
      <p className="vv-request-who">
        {asker} · {howLongAgo(request.createdAt, nowMs)}
        {request.state === "sent" ? null : <> · {describeRequestState(request.state)}</>}
        {request.ownerName === null || request.state === "handed-over" ? null : <> · {request.ownerName}</>}
      </p>
      {request.state === "handed-over" && (
        <p className="vv-request-handover-note">{handoverWords(request, meId)}</p>
      )}
      {request.detail === null ? null : <p className="vv-request-detail">{request.detail}</p>}
      {waitingLines(waiting, meId).map((line) => <p key={line} className="vv-request-waiting">{line}</p>)}

      <div className="vv-request-actions">
        {busy ? (
          <ActivityStatus>Sending…</ActivityStatus>
        ) : (
          <>
            {canAcknowledge && quiet && (
              <button type="button" className="vv-request-action" onClick={() => { move(request, { to: "acknowledged" }); }}>
                Seen
              </button>
            )}
            {canAccept && quiet && (
              <button
                type="button"
                className="vv-request-action vv-request-action--take"
                onClick={() => { move(request, { to: "accepted" }); }}
              >
                I’ll do it
              </button>
            )}
            {canStart && quiet && (
              <button type="button" className="vv-request-action" onClick={() => { move(request, { to: "underway" }); }}>
                On it
              </button>
            )}
            {canHandOver && quiet && (
              <button type="button" className="vv-request-action" onClick={openHandover}>Hand over</button>
            )}
            {canFinish && quiet && (
              <button type="button" className="vv-request-action" onClick={() => { setFinishing(true); }}>Finish</button>
            )}
            {finishing && !substituting && (
              <>
                {RESOLUTIONS.map((resolution) => (
                  <button
                    key={resolution.outcome}
                    type="button"
                    className="vv-request-action"
                    onClick={() => {
                      setFinishing(false);
                      move(request, { to: "resolved", outcome: resolution.outcome });
                    }}
                  >
                    {resolution.label}
                  </button>
                ))}
                <button type="button" className="vv-request-action" onClick={() => { setSubstituting(true); }}>Done another way</button>
                <button type="button" className="vv-request-action" onClick={() => { setFinishing(false); }}>Not now</button>
              </>
            )}
          </>
        )}
      </div>

      {finishing && substituting && !busy && (
        <div className="vv-request-followup">
          <label className="vv-request-field">
            What was done instead
            <input type="text" maxLength={500} value={note} onChange={(event) => { setNote(event.target.value); }} />
          </label>
          <div className="vv-request-actions">
            <button
              type="button"
              className="vv-request-action vv-request-action--take"
              disabled={note.trim() === ""}
              onClick={() => {
                setFinishing(false);
                setSubstituting(false);
                move(request, { to: "resolved", outcome: "substituted", note: note.trim() });
              }}
            >
              Finish
            </button>
            <button type="button" className="vv-request-action" onClick={() => { setSubstituting(false); }}>Back</button>
          </div>
        </div>
      )}

      {handing && !busy && (
        <div className="vv-request-followup">
          {floor === null && floorError === null && <ActivityStatus>Finding the floor…</ActivityStatus>}
          {floorError !== null && <p className="vv-request-error" role="alert">{floorError}</p>}
          {floor !== null && (
            <label className="vv-request-field">
              Hand to
              <select value={target} onChange={(event) => { setTarget(event.target.value); }}>
                <option value="">Choose a colleague</option>
                {floor.filter((person) => person.id !== meId).map((person) => (
                  <option key={person.id} value={person.id}>{person.name}</option>
                ))}
              </select>
            </label>
          )}
          <div className="vv-request-actions">
            <button
              type="button"
              className="vv-request-action vv-request-action--take"
              disabled={target === ""}
              onClick={() => {
                setHanding(false);
                move(request, { to: "handed-over", toUserId: target });
              }}
            >
              Hand it over
            </button>
            <button type="button" className="vv-request-action" onClick={() => { setHanding(false); setFloorError(null); }}>Not now</button>
          </div>
        </div>
      )}
      {failed !== null && busyId === null ? <p className="vv-request-error" role="alert">{failed}</p> : null}
    </li>
  );
}

/** The requests whose form is on the page now. An answer is said
 *  beside its form where there is one, and over the page only where there is not. */
const formsOnScreen = new Set<string>();

function Composer({ slot, person, draft, onChange, firstChoiceRef, onClose }: {
  readonly slot: SlotRequestsProps;
  readonly person: string;
  readonly draft: SlotAsk;
  /** Changes this person's requests on this booking wherever they are kept, so
   *  an answer that comes once the slot is closed still settles its own. */
  readonly onChange: (next: (asks: SlotAsks) => SlotAsks) => void;
  readonly firstChoiceRef: RefObject<HTMLButtonElement>;
  readonly onClose: () => void;
}): ReactElement {
  const { ask } = useSlotRequests();
  const { id, kind, urgency, quantity, detail, sending, unsure, said } = draft;
  const write = (changes: Partial<SlotAsk>): void => { onChange((asks) => withAsk(asks, draft, changes)); };
  const countable = COUNTABLE_KINDS.includes(kind);
  useEffect(() => {
    formsOnScreen.add(id);
    return () => { formsOnScreen.delete(id); };
  }, [id]);

  return (
    <form
      className="vv-request-composer"
      onSubmit={(event) => {
        event.preventDefault();
        if (sending) return;
        // The composer stays open while the request travels, so "Sending…"
        // is seen, and closes only once it is made. A failure leaves it open,
        // with what was chosen and typed, saying why and ready to send again.
        write({ sending: true, said: null });
        const asked = askedFor(draft);
        void ask(slot, { ...asked, idempotencyKey: draft.key }).then((answer) => {
          onChange((asks) => settleAsk(asks, id, answer, slot.roomName));
          // Said over the page, to the person who asked, until they put it away.
          const tell = (words: string, type: "error" | "info"): void => { useToastStore.getState().addToast(words, type, { stay: true, person }); };
          const kept = slotAsks.recall(person, slot.bookingId)?.some((one) => one.id === id) ?? false;
          const otherRoom = kept ? null : madeForAnotherRoom(answer, slot.roomName);
          if (otherRoom !== null) tell(otherRoom, "info");
          // What was not sent is said there only with no form of it on the page.
          if (formsOnScreen.has(id)) return;
          // Made, it is named as the house has it: under a key used before, that
          // is the request first sent, and for the room it was sent for, whatever
          // this press asked for and wherever the booking has moved since.
          const words = leftBehindWords(`${whatWasAsked(answer.made ?? asked)} (${answer.made?.roomName ?? slot.roomName})`, answer, unsure, kept);
          if (words !== null) tell(words, answer.made === null ? "error" : "info");
        });
      }}
    >
      <fieldset className="vv-request-choices">
        <legend>What do you need?</legend>
        {REQUEST_KINDS.map((option, index) => (
          <button
            key={option}
            ref={index === 0 ? firstChoiceRef : undefined}
            type="button"
            className="vv-request-choice"
            aria-pressed={kind === option}
            onClick={() => { write({ kind: option }); }}
          >
            {describeRequestKind(option)}
          </button>
        ))}
      </fieldset>

      <fieldset className="vv-request-choices">
        <legend>How soon?</legend>
        {REQUEST_URGENCIES.map((option) => (
          <button
            key={option}
            type="button"
            className="vv-request-choice"
            aria-pressed={urgency === option}
            onClick={() => { write({ urgency: option }); }}
          >
            {describeRequestUrgency(option)}
          </button>
        ))}
      </fieldset>

      {countable && (
        <label className="vv-request-field">
          How many
          <input
            type="number"
            min={1}
            max={999}
            inputMode="numeric"
            value={quantity}
            onChange={(event) => { write({ quantity: event.target.value }); }}
          />
        </label>
      )}

      <label className="vv-request-field">
        Anything to add
        <input
          type="text"
          maxLength={500}
          value={detail}
          placeholder={`For ${slot.roomName}`}
          onChange={(event) => { write({ detail: event.target.value }); }}
        />
      </label>

      <div className="vv-request-actions">
        {/* Never `disabled` while it sends: a browser takes the keyboard's
            place from a button that is switched off. */}
        <button type="submit" className="vv-request-action vv-request-action--take" aria-disabled={sending} aria-busy={sending}>
          {sending ? <ActivityIndicator size={16} /> : null}
          {sending ? "Sending…" : "Send it"}
        </button>
        <button type="button" className="vv-request-action" onClick={onClose}>Not now</button>
      </div>
      {said === null || sending ? null : <p className="vv-request-error" role="alert">{said}</p>}
    </form>
  );
}

/**
 * The Day Board's request region for one slot. Rendered inside Lane 6's
 * reserved mount point; props only, and it never calls back into the board.
 */
export function SlotRequests(props: SlotRequestsProps): ReactElement | null {
  const { requestsFor, status, asReadAtMs = null, nowMs, retry, replayNotices, dismissNotice } = useSlotRequests();
  // A list read before stands while it cannot be read again: the foot of the
  // board says so and asks for it, and here the count says from when it is. A
  // notice of its own came and went by itself, and pushed Seen, and the note
  // somebody was writing, down and up again.
  const neverRead = status === "error" && asReadAtMs === null;
  const [retrying, setRetrying] = useState(false);
  // What this person has begun to ask for here is kept from the first choice
  // or letter on. A form nobody has touched is this page's alone.
  const person = useAuthStore((state) => state.user?.id ?? "");
  const place = props.bookingId;
  const asks = useUnsentWords(slotAsks, person, place) ?? NO_ASKS;
  const [untouched, setUntouched] = useState<{ readonly person: string; readonly ask: SlotAsk } | null>(null);
  const writing = asks.find((ask) => ask.open) ?? (untouched?.person === person ? untouched.ask : null);
  const waiting = waitingAsk(asks);
  /** Kept from here on, or put away: no longer the untouched form it was. */
  const touched = (id: string): void => { setUntouched((current) => (current?.ask.id === id ? null : current)); };
  const changeAsks = (next: (asks: SlotAsks) => SlotAsks): void => {
    slotAsks.change(person, place, (current) => {
      const kept = next(current ?? NO_ASKS);
      return kept.length === 0 ? null : kept;
    });
  };
  const requests = requestsFor(props.bookingId);
  const notices = replayNotices(props.bookingId);

  // A finished request takes its card away, and the composer opens and closes
  // over its own button: the keyboard goes to where the next ask begins.
  const askRef = useRef<HTMLButtonElement>(null);
  const firstChoiceRef = useRef<HTMLButtonElement>(null);
  const kept = useKeptFocus(() => askRef.current ?? firstChoiceRef.current);

  const signal = useMemo(
    () => deriveSlotRequestSignal(requests.map(toBoardRequest), nowMs),
    [requests, nowMs],
  );

  // Nothing to say yet and nothing being written: the region stays empty, so
  // the board shows no chrome for a feature the slot is not using.
  if (status === "loading" && requests.length === 0 && notices.length === 0 && writing === null && waiting === null) return null;

  return (
    <section className="vv-requests" aria-label={`Requests for ${props.roomName}`} {...kept}>
      {/* A first load that failed is said, never shown as a room with nothing
          asked: an empty slab would claim that nobody wants anything. */}
      {neverRead ? (
        <div className="vv-requests-unavailable">
          {retrying ? (
            <ActivityStatus>Loading requests…</ActivityStatus>
          ) : (
            <>
              <p>This room’s requests could not be loaded just now.</p>
              <button
                type="button"
                className="vv-request-ask"
                onClick={() => {
                  setRetrying(true);
                  void retry().finally(() => { setRetrying(false); });
                }}
              >
                Try again
              </button>
            </>
          )}
        </div>
      ) : null}

      {signal === null ? null : (
        <AsReadHeading readAtMs={props.asReadAtMs ?? null} timeZone={props.timeZone ?? VENUE_TIME_ZONE}>
          <p className="vv-requests-summary" data-urgent={signal.urgent} aria-live="polite">
            <span
              key={signal.newestId === null ? "steady" : `${signal.newestId}:${String(signal.newestAtMs)}`}
              className="vv-requests-dot"
              data-motion={signal.motion}
              aria-hidden="true"
            />
            {signal.label}
          </p>
        </AsReadHeading>
      )}

      {/* L9: what the offline queue's replay could not do here, said until
          it is put away; the request it was about may have left the slab. */}
      {notices.length > 0 && (
        <ul className="vv-request-notices">
          {notices.map((notice) => (
            <li key={notice.id} className="vv-request-notice" role="status">
              <p>{notice.message}</p>
              <button type="button" className="vv-request-action" onClick={() => { dismissNotice(notice.id); }}>OK</button>
            </li>
          ))}
        </ul>
      )}

      {requests.length > 0 && (
        <ul className="vv-request-list">
          {requests.map((request) => (
            <RequestCard key={request.id} request={request} nowMs={nowMs} />
          ))}
        </ul>
      )}

      {writing !== null
        ? (
          <Composer
            key={writing.id}
            slot={props}
            person={person}
            draft={writing}
            onChange={(next) => { touched(writing.id); changeAsks(next); }}
            firstChoiceRef={firstChoiceRef}
            onClose={() => { touched(writing.id); changeAsks((kept) => putAway(kept, writing.id)); }}
          />
        )
        : (
          <button
            ref={askRef}
            type="button"
            className="vv-request-ask"
            onClick={() => {
              if (waiting === null) setUntouched({ person, ask: newAsk() });
              else changeAsks((kept) => withAsk(kept, waiting, { open: true }));
            }}
          >
            {waiting === null ? "Ask for something" : "Go on with your request"}
          </button>
        )}

      {/* Goal 19 S4: the slot's threads, one tab per audience. */}
      <SlotConversation bookingId={props.bookingId} roomName={props.roomName} requests={requests} nowMs={nowMs} />
    </section>
  );
}

export default SlotRequests;
