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
  type RequestUrgency,
  type VenueHandler,
  type VenueRequest,
} from "@omnitwin/types";
import type { SlotRequestsProps } from "../../pages/hallkeeper/lib/slot-requests-contract.js";
import {
  deriveSlotRequestSignal,
  type DayBoardSlotRequest,
} from "../../pages/hallkeeper/lib/day-board-state.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { useToastStore } from "../../stores/toast-store.js";
import { SlotConversation } from "../conversations/SlotConversation.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { ASK_NOT_CONFIRMED, mayTakeRequest, mintRequestKey, projectRequest, stepWords, useSlotRequests, type AskAnswer, type WaitingStep } from "./requests-context.js";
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

function whatWasAsked(request: Pick<VenueRequest, "kind" | "quantity">): string {
  return request.quantity === null
    ? describeRequestKind(request.kind)
    : `${describeRequestKind(request.kind)} × ${String(request.quantity)}`;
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
  const failed = failure?.on === "request" && failure.requestId === request.id ? failure.message : null;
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

/** A request being written, as the fields hold it. */
interface AskDraft {
  readonly kind: RequestKind;
  readonly urgency: RequestUrgency;
  readonly quantity: string;
  readonly detail: string;
}

/** What the form asks for, as the house would keep it. */
function askedFor(draft: AskDraft): Pick<VenueRequest, "kind" | "urgency" | "quantity" | "detail"> {
  const quantity = Number.parseInt(draft.quantity, 10);
  return {
    kind: draft.kind,
    urgency: draft.urgency,
    quantity: COUNTABLE_KINDS.includes(draft.kind) && Number.isFinite(quantity) && quantity > 0 ? quantity : null,
    detail: draft.detail.trim() === "" ? null : draft.detail.trim(),
  };
}

/** A refusal after a try left open speaks of itself alone. */
function afterATryLeftOpen(refusal: string): string {
  return `${refusal.replace(/[\s.]+$/u, "")}. This try was not sent; the one before it may have been.`;
}

/**
 * What became of an ask that did not end in a request, for the person who has
 * put the form away since, or closed the booking it was on: with nothing said
 * they would think the house had it. It names what was asked for and where.
 */
function leftBehindWords(asked: string, answer: AskAnswer, earlierLeftOpen: boolean): string {
  if (answer.unsure) {
    return `No clear answer came back to your request for ${asked}, so this page cannot tell whether it was sent. Look for it on the booking, and ask again if it is not there.`;
  }
  const why = answer.why ?? "";
  return `Your request for ${asked} was not sent. ${earlierLeftOpen ? afterATryLeftOpen(why) : why}`.trim();
}

function Composer({ slot, firstChoiceRef, onClose }: {
  readonly slot: SlotRequestsProps;
  readonly firstChoiceRef: RefObject<HTMLButtonElement>;
  readonly onClose: () => void;
}): ReactElement {
  const { ask, askingKeys, failure } = useSlotRequests();
  // One key per request: pressing "Send it" again after a failure replays the
  // same request rather than making a second.
  const [idempotencyKey, setIdempotencyKey] = useState(mintRequestKey);
  const asking = askingKeys.has(idempotencyKey);
  // Only this composer's own failure is said here, beside its "Send it".
  const failed = failure?.on === "ask" && failure.idempotencyKey === idempotencyKey ? failure.message : null;
  // A try under this key was left without a clear answer: the house may have it.
  const [unsure, setUnsure] = useState(false);
  // What was changed since the house took the request, and so was not sent.
  const [changedSince, setChangedSince] = useState<string | null>(null);
  const [draft, setDraft] = useState<AskDraft>({ kind: "refreshments", urgency: "soon", quantity: "", detail: "" });
  // What the fields hold when the answer comes, not when "Send it" was pressed.
  const latest = useRef(draft);
  const write = (changes: Partial<AskDraft>): void => {
    latest.current = { ...latest.current, ...changes };
    setDraft(latest.current);
  };
  const { kind, urgency, quantity, detail } = draft;
  const countable = COUNTABLE_KINDS.includes(kind);
  const said = changedSince ?? (failed !== null && unsure && failed !== ASK_NOT_CONFIRMED ? afterATryLeftOpen(failed) : failed);
  // Whether this form is still there when its answer comes: "Not now" and
  // closing the booking put it away, and a second one may be open by then.
  const onScreen = useRef(false);
  useEffect(() => {
    onScreen.current = true;
    return () => { onScreen.current = false; };
  }, []);

  return (
    <form
      className="vv-request-composer"
      onSubmit={(event) => {
        event.preventDefault();
        if (asking) return;
        // The composer stays open while the request travels, so "Sending…"
        // is seen, and closes only once it is made. A failure leaves it open,
        // with what was chosen and typed, saying why and ready to send again.
        setChangedSince(null);
        const asked = askedFor(draft);
        const person = useAuthStore.getState().user?.id ?? null;
        void ask(slot, { ...asked, idempotencyKey }).then((answer) => {
          const made = answer.made;
          // An answer speaks to the form that sent it and to no other. With
          // that form gone, a failure is said over the page, to the person
          // who asked, until they put it away.
          if (!onScreen.current) {
            if (made === null) {
              const what = `${whatWasAsked(asked)} (${slot.roomName})`;
              useToastStore.getState().addToast(leftBehindWords(what, answer, unsure), "error", { stay: true, person });
            }
            return;
          }
          if (made === null) {
            if (answer.unsure) setUnsure(true);
            return;
          }
          const now = askedFor(latest.current);
          if (now.kind === made.kind && now.urgency === made.urgency && now.quantity === made.quantity && now.detail === made.detail) {
            onClose();
            return;
          }
          // Changed while it was on its way, or after a send whose answer was
          // lost: the house holds it as it was first sent, and the change
          // waits here as a request of its own.
          setIdempotencyKey(mintRequestKey());
          setUnsure(false);
          setChangedSince(`Your request for ${whatWasAsked(made)} was sent, as it stood then. What you have changed here has not been sent. “Send it” asks for it as a second request.`);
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
        <button type="submit" className="vv-request-action vv-request-action--take" aria-disabled={asking} aria-busy={asking}>
          {asking ? <ActivityIndicator size={16} /> : null}
          {asking ? "Sending…" : "Send it"}
        </button>
        <button type="button" className="vv-request-action" onClick={onClose}>Not now</button>
      </div>
      {said === null || asking ? null : <p className="vv-request-error" role="alert">{said}</p>}
    </form>
  );
}

/**
 * The Day Board's request region for one slot. Rendered inside Lane 6's
 * reserved mount point; props only, and it never calls back into the board.
 */
export function SlotRequests(props: SlotRequestsProps): ReactElement | null {
  const { requestsFor, status, nowMs, retry, replayNotices, dismissNotice } = useSlotRequests();
  const [composing, setComposing] = useState(false);
  const [retrying, setRetrying] = useState(false);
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
  if (status === "loading" && requests.length === 0 && notices.length === 0 && !composing) return null;

  return (
    <section className="vv-requests" aria-label={`Requests for ${props.roomName}`} {...kept}>
      {/* A load that failed is said, never shown as a room with nothing
          asked: an empty slab would claim that nobody wants anything. */}
      {status === "error" ? (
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
        <p className="vv-requests-summary" data-urgent={signal.urgent} aria-live="polite">
          <span
            key={signal.newestId === null ? "steady" : `${signal.newestId}:${String(signal.newestAtMs)}`}
            className="vv-requests-dot"
            data-motion={signal.motion}
            aria-hidden="true"
          />
          {signal.label}
        </p>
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

      {composing
        ? <Composer slot={props} firstChoiceRef={firstChoiceRef} onClose={() => { setComposing(false); }} />
        : (
          <button ref={askRef} type="button" className="vv-request-ask" onClick={() => { setComposing(true); }}>
            Ask for something
          </button>
        )}

      {/* Goal 19 S4: the slot's threads, one tab per audience. */}
      <SlotConversation bookingId={props.bookingId} roomName={props.roomName} requests={requests} nowMs={nowMs} />
    </section>
  );
}

export default SlotRequests;
