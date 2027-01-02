import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from "react";
import {
  COUNTABLE_REQUEST_KINDS,
  REQUEST_KINDS,
  REQUEST_URGENCIES,
  describeRequestKind,
  describeRequestOutcome,
  describeRequestUrgency,
  isClientSideRole,
  type ClientEventScheduleSlot,
  type Message,
  type RequestKind,
  type RequestUrgency,
  type VenueRequest,
} from "@omnitwin/types";
import { createEventRequest, reopenEventRequest } from "../../api/conversations.js";
import { useEventConversation } from "../../hooks/use-event-conversation.js";
import { useEventRequests } from "../../hooks/use-event-requests.js";
import { useVenueToday } from "../../hooks/use-venue-today.js";
import { correctedNowMs } from "../../lib/clock-offset.js";
import { unsentWords, useUnsentWords } from "../../lib/unsent-words.js";
import { wholeNumber } from "../../lib/whole-number.js";
import { msToWallInput } from "../../pages/diary/lib/board-time.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { mintRequestKey } from "../requests/requests-context.js";
import { writtenDownBy } from "../requests/written-down-by.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { ClientReply } from "./ClientReply.js";
import { refusalOf, thisTryOnly } from "./client-request-refusals.js";
import "./client-requests.css";

// ---------------------------------------------------------------------------
// The client's requests on their event page (goal 19 S4; D4, D5, D6).
//
// "We need ten more chairs" in one gesture: what, how many, how soon, on the
// slot the house holds for them, prefilled to the one that is live or next.
// The ask lands on the slot's slab within a second for the house; the client
// sees the honest state the house moves it to, on the five-second poll: sent
// and waiting, then "Elaine has seen this.", "Elaine has this.", "Elaine is on
// it.", then the outcome, each in the words the house's own step recorded.
// Nothing here changes a time, a layout or stock; a quantity beyond the
// release is a request the office decides.
//
// What a person at the house writes in a thread the client can read is on
// this page too: under the request it answers, or, for a thread that is
// none of this person's requests, under the thread's own name. The poll
// fetching a message is what tells its sender "Delivered", so nothing the
// poll fetches goes unshown. Under each of their own requests the client
// writes back (ClientReply.tsx), and the team reads it on the request's card.
//
// Honest states: "Sending…" while the request travels, then the true one.
// The draft and its key are kept for the person and the event while the page
// is open (lib/unsent-words.ts), whatever the page reads again meanwhile, so
// "Send again" replays the same request rather than making a second. The house
// answers a key it knows with the request it kept; where that is not what the
// form says now, the form keeps what differs and says it has not been sent.
// Only a refusal says that the house does not have a request, or did not
// reopen one: every other failure says that this page cannot tell.
//
// A finished request that is not right is reopened by the person who asked:
// the same request, back on the floor as unanswered, with what is still
// needed. A read that fails says that what is shown may be out of date.
//
// A revoked link closes the composer and the reads the same instant, with one
// plain sentence, and takes what the house and the client had written off the
// page: only what this person is still writing stays, being theirs.
// ---------------------------------------------------------------------------

export const SENT_WAITING = "Sent · waiting for the venue";
export const ASK_NOT_CONFIRMED = "No clear answer came back, so this page cannot tell whether the venue has your request. It is kept here; send it again as it is, and it will not be asked for twice.";
export const LINK_REVOKED = "This event is no longer linked to your account.";
export const NOT_READ = "What the venue has written could not be read just now, so this may be out of date. The page keeps trying.";
export const REOPEN_NOT_CONFIRMED = "No clear answer came back, so this page cannot tell whether it was reopened. What you wrote is kept here.";
export const ALREADY_OPEN = "This request is open again, and nothing this page has read shows that the venue has what is written here. If it still matters, ask for it as a new request.";

const COUNTABLE: readonly RequestKind[] = COUNTABLE_REQUEST_KINDS;

export interface ClientRequestsProps {
  readonly eventId: string;
  /** When the event itself begins, not the first room held for it; null while it has no date. */
  readonly startsAt: string | null;
  /** The event's live bookings, from the schedule the page already read. */
  readonly slots: readonly ClientEventScheduleSlot[];
  readonly timeZone: string;
  /** The event is not going ahead: nothing is asked for on its day any more. What was asked and said stays. */
  readonly ended?: boolean;
  /** The link to the event has been refused: what the page shows of it is no
   *  longer this person's to read. */
  readonly onWithdrawn?: () => void;
  /** Test seam: the poll cadence. */
  readonly pollMs?: number;
}

/** What the place to write to the venue is called, for the day `today` at the
 *  venue: until the event's day a client has questions, and from that day on
 *  they ask for things. A night that runs past midnight keeps its name. */
export function requestsTitle(startsAt: string | null, timeZone: string, today: string): string {
  return startsAt !== null && msToWallInput(Date.parse(startsAt), timeZone).slice(0, 10) <= today
    ? "Requests"
    : "Questions for the venue";
}

function whatWasAsked(request: { readonly kind: RequestKind; readonly quantity: number | null }): string {
  return request.quantity === null
    ? describeRequestKind(request.kind)
    : `${describeRequestKind(request.kind)} × ${String(request.quantity)}`;
}

interface VenueClock {
  readonly day: Intl.DateTimeFormat;
  readonly time: Intl.DateTimeFormat;
}

/** The venue's own day ("Sat 10 Oct") and wall time ("14:02"). */
function venueClock(timeZone: string): VenueClock {
  return {
    day: new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", day: "numeric", month: "short" }),
    time: new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
  };
}

/** "Grand Hall · Sat 10 Oct · 12:00–16:00", venue-local. */
export function slotLabel(slot: ClientEventScheduleSlot, timeZone: string): string {
  const { day, time } = venueClock(timeZone);
  const start = new Date(slot.startsAt);
  const end = new Date(slot.endsAt);
  return `${slot.space.name} · ${day.format(start)} · ${time.format(start)}–${time.format(end)}`;
}

/** The slot to prefill: the one that is live, else the next to come, else
 *  the last one held. Null when the house holds none. */
export function preferredSlot(slots: readonly ClientEventScheduleSlot[], nowMs: number): ClientEventScheduleSlot | null {
  const live = slots.find((slot) => Date.parse(slot.startsAt) <= nowMs && nowMs < Date.parse(slot.endsAt));
  if (live !== undefined) return live;
  const upcoming = slots
    .filter((slot) => Date.parse(slot.startsAt) > nowMs)
    .sort((left, right) => Date.parse(left.startsAt) - Date.parse(right.startsAt))[0];
  if (upcoming !== undefined) return upcoming;
  const last = [...slots].sort((left, right) => Date.parse(right.startsAt) - Date.parse(left.startsAt))[0];
  return last ?? null;
}

/** What the client reads under their ask: the house's latest step, in the
 *  words the step itself recorded, unless the request has moved on since the
 *  last step this page has read. Then it says where the request itself stands. */
export function statusLine(request: VenueRequest, messages: readonly Message[]): string {
  const steps = messages.filter((message) => message.threadId === request.threadId && message.kind === "system");
  const latest = steps[steps.length - 1];
  if (latest !== undefined && Date.parse(latest.createdAt) >= Date.parse(request.updatedAt)) return latest.body;
  const who = request.ownerName ?? "The venue";
  switch (request.state) {
    case "sent": return SENT_WAITING;
    case "acknowledged": return "The venue has seen this.";
    case "accepted": return `${who} has this.`;
    case "underway": return `${who} is on it.`;
    case "handed-over": return `${who} handed this to ${request.handoverToName ?? "a colleague"}.`;
    case "reopened": return "Open again · waiting for the venue";
    case "resolved": {
      if (request.outcome === null) return "Finished.";
      const outcome = describeRequestOutcome(request.outcome);
      return request.outcomeNote === null ? `${outcome}.` : `${outcome}: ${request.outcomeNote}`;
    }
    default: {
      const exhausted: never = request.state;
      throw new Error(`Unhandled request state ${String(exhausted)}`);
    }
  }
}

function isWords(message: Message): boolean {
  return message.kind === "text";
}

/** What people wrote in the threads the client can read, by thread, in the
 *  order it was written. A request's steps are its status line and the ask is
 *  the request itself, so neither is repeated as a message. */
function wordsByThread(messages: readonly Message[]): ReadonlyMap<string, readonly Message[]> {
  const byThread = new Map<string, Message[]>();
  for (const message of messages) {
    if (!isWords(message)) continue;
    const thread = byThread.get(message.threadId);
    if (thread === undefined) byThread.set(message.threadId, [message]);
    else thread.push(message);
  }
  return byThread;
}

/** The words of one thread: who wrote each, when by the venue's clock, and
 *  what they wrote, line breaks kept. */
function Words({ label, messages, person, timeZone }: {
  readonly label: string;
  readonly messages: readonly Message[];
  /** Whose page it is: their own messages are marked as theirs. */
  readonly person: string;
  readonly timeZone: string;
}): ReactElement {
  const clock = useMemo(() => venueClock(timeZone), [timeZone]);
  return (
    <ol className="client-request-messages" aria-label={label}>
      {messages.map((message) => {
        const at = new Date(message.createdAt);
        return (
          <li key={message.id} className="client-request-message" data-own={message.authorUserId === person}>
            <p className="client-request-message-who">
              <span className="client-request-message-author">{message.authorUserId === person ? "You" : message.authorName}</span>
              <time className="client-request-message-when" dateTime={message.createdAt}>
                {`${clock.day.format(at)} · ${clock.time.format(at)}`}
              </time>
            </p>
            <p className="client-request-message-body">{message.body}</p>
          </li>
        );
      })}
    </ol>
  );
}

/** A request being written, and what became of its last send. */
interface AskDraft {
  /** False while it is put away with "Not now": kept, not on the page. */
  readonly open: boolean;
  /** When the form was opened, by this device's clock. */
  readonly openedAtMs: number;
  readonly kind: RequestKind;
  readonly urgency: RequestUrgency;
  readonly quantity: string;
  readonly detail: string;
  /** Null while the form only suggests one. */
  readonly bookingId: string | null;
  /** One key per request: a resend after a failure, or after being offline,
   *  is the same request to the house. */
  readonly key: string;
  readonly sending: boolean;
  /** A try under this key was left without a clear answer: the house may have it. */
  readonly unsure: boolean;
  readonly failure: string | null;
}

// Put away, a request holds up a reload only while it is on its way or nobody
// can tell whether it arrived: a reload would lose the key it went under.
const asks = unsentWords<AskDraft>(
  (draft) => draft.sending || draft.unsure || (draft.open && (draft.detail.trim() !== "" || draft.quantity !== "")) ? 1 : 0,
  (count) => count === 1 ? "a request to the venue" : `${String(count)} requests to the venue`,
);

function newAsk(): AskDraft {
  return { open: true, openedAtMs: Date.now(), kind: "chairs", urgency: "soon", quantity: "", detail: "", bookingId: null, key: mintRequestKey(), sending: false, unsure: false, failure: null };
}

/** What the form asks for, as the house would keep it. */
function askedFor(draft: AskDraft): Pick<VenueRequest, "bookingId" | "kind" | "urgency" | "quantity" | "detail"> {
  const quantity = wholeNumber(draft.quantity);
  return {
    bookingId: draft.bookingId,
    kind: draft.kind,
    urgency: draft.urgency,
    quantity: COUNTABLE.includes(draft.kind) && quantity !== null && quantity > 0 ? quantity : null,
    detail: draft.detail.trim() === "" ? null : draft.detail.trim(),
  };
}

/** What is left of the draft once the house has answered with the request it
 *  holds under its key: nothing, when that is what the form says. Changed
 *  since (while it was on its way, or after a send whose answer was lost), the
 *  form keeps the change as a request of its own, not yet sent. */
function afterAsking(draft: AskDraft, made: VenueRequest): AskDraft | null {
  const now = askedFor(draft);
  if (now.bookingId === made.bookingId && now.kind === made.kind && now.urgency === made.urgency && now.quantity === made.quantity && now.detail === made.detail) return null;
  return {
    ...draft,
    open: true,
    key: mintRequestKey(),
    sending: false,
    unsure: false,
    failure: `The venue already has your request for ${whatWasAsked(made)}, as you first sent it. What you have changed here has not been sent. “Send it” asks for it as a second request.`,
  };
}

function Composer({ draft, onChange, eventId, slots, timeZone, closed, onMade }: {
  readonly draft: AskDraft;
  /** Changes this draft wherever it is kept, so an answer that comes once the
   *  page has moved on still settles it. */
  readonly onChange: (next: (current: AskDraft) => AskDraft | null) => void;
  readonly eventId: string;
  readonly slots: readonly ClientEventScheduleSlot[];
  readonly timeZone: string;
  readonly closed: boolean;
  readonly onMade: (request: VenueRequest) => void;
}): ReactElement {
  const { kind, urgency, quantity, detail, sending, failure } = draft;
  const notHeldId = useId();
  const countable = COUNTABLE.includes(kind);
  // The room in use when the form was opened, by the venue's clock: a phone an
  // hour out is put right once the house has answered, if nothing is written yet.
  const slot = draft.bookingId === null
    ? preferredSlot(slots, correctedNowMs(draft.openedAtMs))
    : slots.find((candidate) => candidate.bookingId === draft.bookingId) ?? null;
  const set = (changes: Partial<AskDraft>): void => { onChange((current) => ({ ...current, ...changes })); };
  // What is written is about the room it stands beside: from then on that
  // room stays, whatever the page reads.
  const write = (changes: Partial<AskDraft>): void => {
    set(draft.bookingId === null && slot !== null ? { bookingId: slot.bookingId, ...changes } : changes);
  };

  return (
    <form
      className="client-request-composer"
      aria-label="Ask the venue for something"
      onSubmit={(event) => {
        event.preventDefault();
        if (sending || closed || slot === null) return;
        set({ sending: true, failure: null, bookingId: slot.bookingId });
        void createEventRequest(eventId, { ...askedFor(draft), bookingId: slot.bookingId, idempotencyKey: draft.key })
          .then((made) => {
            onMade(made);
            onChange((current) => afterAsking(current, made));
          })
          .catch((cause: unknown) => {
            const refusal = refusalOf(cause);
            // Open again if it was put away meanwhile: it says so where it was written.
            onChange((current) => ({
              ...current,
              open: true,
              sending: false,
              unsure: current.unsure || refusal === null,
              failure: refusal === null
                ? ASK_NOT_CONFIRMED
                : current.unsure ? thisTryOnly(refusal, "This try was not sent; the venue may have the one before it.") : refusal,
            }));
          });
      }}
    >
      <fieldset className="client-request-choices">
        <legend>What do you need?</legend>
        {REQUEST_KINDS.map((option) => (
          <button key={option} type="button" className="client-request-choice" aria-pressed={kind === option} onClick={() => { write({ kind: option }); }}>
            {describeRequestKind(option)}
          </button>
        ))}
      </fieldset>

      {countable && (
        <label className="client-request-field client-request-field--number">
          How many
          <input type="number" min={1} max={999} inputMode="numeric" value={quantity} onChange={(event) => { write({ quantity: event.target.value }); }} />
        </label>
      )}

      <fieldset className="client-request-choices">
        <legend>How soon?</legend>
        {REQUEST_URGENCIES.map((option) => (
          <button key={option} type="button" className="client-request-choice" aria-pressed={urgency === option} onClick={() => { write({ urgency: option }); }}>
            {describeRequestUrgency(option)}
          </button>
        ))}
      </fieldset>

      {!closed && <div className="client-request-room">
        <label className="client-request-field">
          Room and time
          <select
            value={slot?.bookingId ?? ""}
            aria-describedby={slot === null ? notHeldId : undefined}
            onChange={(event) => { write({ bookingId: event.target.value }); }}
          >
            {slot === null && <option value="" disabled>Choose a room and time</option>}
            {slots.map((candidate) => (
              <option key={candidate.bookingId} value={candidate.bookingId}>{slotLabel(candidate, timeZone)}</option>
            ))}
          </select>
        </label>
        {slot === null && <p id={notHeldId} className="client-request-error" role="alert">That slot is no longer held. Choose another.</p>}
      </div>}

      <label className="client-request-field">
        Anything to add
        <input type="text" maxLength={500} value={detail} onChange={(event) => { write({ detail: event.target.value }); }} />
      </label>

      <div className="client-request-actions">
        <button type="submit" className="client-event-button client-request-send" disabled={sending || closed || slot === null} aria-busy={sending}>
          {sending ? <ActivityIndicator size={16} /> : null}
          {sending ? "Sending…" : draft.unsure ? "Send again" : "Send it"}
        </button>
        <button type="button" className="client-event-button client-request-cancel" onClick={() => { set({ open: false }); }}>Not now</button>
      </div>
      {failure !== null && !sending && <p className="client-request-error" role="alert">{failure}</p>}
    </form>
  );
}

/** What is still needed on a finished request, being written. */
interface ReopenDraft {
  readonly open: boolean;
  readonly words: string;
  readonly sending: boolean;
  /** A try was left without a clear answer: it may have been reopened. */
  readonly unsure: boolean;
  readonly failure: string | null;
}

const reopenings = unsentWords<ReopenDraft>(
  (draft) => draft.sending || (draft.words.trim() !== "" && (draft.open || draft.unsure)) ? 1 : 0,
  (count) => count === 1 ? "a request being reopened" : `${String(count)} requests being reopened`,
);

/** Whether the thread carries what this person wrote as they reopened it: a
 *  message of theirs since the reopening, or, from before they were kept as
 *  one, the end of the line that says so. */
function carriesReason(messages: readonly Message[], threadId: string | null, person: string, words: string): boolean {
  const here = messages.filter((message) => message.threadId === threadId);
  const reopened = here.filter((message) => message.kind === "system" && message.body.startsWith("Reopened by ")).pop();
  return reopened !== undefined && (reopened.body.endsWith(`: ${words}`)
    || here.some((message) => message.kind === "text" && message.authorUserId === person && message.cursor > reopened.cursor && message.body === words));
}

/** Puts a finished request of this person's own back on the floor. Shown
 *  once the request is open again only while words are left that the thread
 *  does not carry. An event that is not going ahead has no floor to put it
 *  back on: nothing is offered then, and a reason half written stays. */
function Reopen({ request, person, eventId, ended, messages, onReopened, onFailed }: {
  readonly request: VenueRequest;
  readonly person: string;
  readonly eventId: string;
  readonly ended: boolean;
  readonly messages: readonly Message[];
  readonly onReopened: (request: VenueRequest) => void;
  readonly onFailed: () => void;
}): ReactElement | null {
  const place = `${eventId}/${request.id}`;
  const draft = useUnsentWords(reopenings, person, place);
  const finished = request.state === "resolved";
  const words = draft?.words.trim() ?? "";
  const sending = draft?.sending === true;
  const arrived = !finished && (words === "" || carriesReason(messages, request.threadId, person, words));
  const done = draft !== null && !sending && arrived;
  // Open again, it was reopened: nothing about that is left to confirm.
  const confirmed = draft?.unsure === true && !sending && !finished;
  useEffect(() => {
    if (done) reopenings.change(person, place, () => null);
    else if (confirmed) reopenings.change(person, place, (current) => (current === null ? null : { ...current, unsure: false, failure: null }));
  }, [done, confirmed, person, place]);

  if (draft?.open !== true) {
    return finished && !ended
      ? (
        <button
          type="button"
          className="client-event-button client-request-reopen"
          onClick={() => { reopenings.change(person, place, (current) => ({ words: "", sending: false, unsure: false, failure: null, ...current, open: true })); }}
        >
          Reopen this request
        </button>
      )
      : null;
  }
  const set = (changes: Partial<ReopenDraft>): void => {
    reopenings.change(person, place, (current) => (current === null ? null : { ...current, ...changes }));
  };
  const notice = finished ? draft.failure : ALREADY_OPEN;
  return (
    <form
      className="client-request-composer"
      aria-label="Reopen this request"
      onSubmit={(event) => {
        event.preventDefault();
        if (sending || !finished) return;
        set({ sending: true, failure: null });
        void reopenEventRequest(request.id, words === "" ? null : words)
          .then((reopened) => {
            // Only the words that were sent go; any written since stay.
            reopenings.change(person, place, (current) => (current === null || current.words.trim() === words ? null : { ...current, sending: false, unsure: false }));
            onReopened(reopened);
          })
          .catch((cause: unknown) => {
            const refusal = refusalOf(cause);
            reopenings.change(person, place, (current) => (current === null ? null : {
              ...current,
              open: true,
              sending: false,
              unsure: current.unsure || refusal === null,
              failure: refusal === null
                ? REOPEN_NOT_CONFIRMED
                : current.unsure ? thisTryOnly(refusal, "This try did not reopen it; the one before it may have.") : refusal,
            }));
            // It may have landed, or somebody else moved it: the list knows.
            onFailed();
          });
      }}
    >
      <p className="client-request-detail">It goes back to the team on the floor as unanswered, with what you write here.</p>
      <label className="client-request-field">
        What is still needed
        <input type="text" maxLength={500} value={draft.words} onChange={(event) => { set({ words: event.target.value }); }} />
      </label>
      <div className="client-request-actions">
        <button type="submit" className="client-event-button client-request-send" disabled={sending || !finished} aria-busy={sending}>
          {sending ? <ActivityIndicator size={16} /> : null}
          {sending ? "Reopening…" : "Reopen it"}
        </button>
        <button type="button" className="client-event-button client-request-cancel" onClick={() => { set({ open: false }); }}>Not now</button>
      </div>
      {notice !== null && !sending && <p className="client-request-error" role="alert">{notice}</p>}
    </form>
  );
}

export function ClientRequests({ eventId, startsAt, slots, timeZone, ended = false, onWithdrawn, pollMs }: ClientRequestsProps): ReactElement | null {
  const pollOptions = pollMs === undefined ? {} : { pollMs };
  const conversation = useEventConversation(eventId, pollOptions);
  const requests = useEventRequests(eventId, pollOptions);
  const person = useAuthStore((state) => state.user?.id ?? "");
  const draft = useUnsentWords(asks, person, eventId);
  const { today } = useVenueToday(timeZone);
  const title = requestsTitle(startsAt, timeZone, today);
  const closed = conversation.closed || requests.closed;
  const [announcement, setAnnouncement] = useState("");
  const spoken = useRef<ReadonlyMap<string, string> | null>(null);
  const heard = useRef<ReadonlySet<string> | null>(null);
  const othersTitleId = useId();
  // "Ask for something else" is pressed below the form it opens: the keyboard
  // and the page go up to it.
  const composerRef = useRef<HTMLDivElement | null>(null);
  const [askedAgain, setAskedAgain] = useState(0);
  useEffect(() => { if (askedAgain > 0) composerRef.current?.querySelector("button")?.focus(); }, [askedAgain]);
  // Before the screen is painted: the event never stands beside the sentence that says it is not theirs.
  useLayoutEffect(() => { if (closed) onWithdrawn?.(); }, [closed, onWithdrawn]);

  const lines = useMemo(
    () => new Map(requests.requests.map((request) => [request.id, statusLine(request, conversation.messages)])),
    [requests.requests, conversation.messages],
  );

  const words = useMemo(() => wordsByThread(conversation.messages), [conversation.messages]);

  // Words in a thread that is none of this person's requests (one a colleague
  // on the same event made, or a thread the office opened): the poll fetched
  // them, so they are shown, under the thread's own name.
  const others = useMemo(() => {
    const mine = new Set(requests.requests.map((request) => request.threadId));
    return [...words]
      .filter(([threadId]) => !mine.has(threadId))
      .map(([threadId, messages]) => ({
        threadId,
        title: conversation.threads.find((thread) => thread.id === threadId)?.title ?? "Your event",
        messages,
      }));
  }, [words, requests.requests, conversation.threads]);

  // Said once per change, never per poll: a step the house took since the
  // last reading is announced, politely, in its own words.
  useEffect(() => {
    const previous = spoken.current;
    spoken.current = lines;
    if (previous === null) return;
    for (const request of requests.requests) {
      const line = lines.get(request.id);
      if (line !== undefined && previous.has(request.id) && previous.get(request.id) !== line) {
        setAnnouncement(`${whatWasAsked(request)}: ${line}`);
        return;
      }
    }
  }, [lines, requests.requests]);

  // A message that arrives after the page's first reading is said once, by
  // who wrote it; what was already written when the page opened is simply
  // there to read, and what this person wrote themselves is no news to them.
  useEffect(() => {
    if (conversation.status !== "ready") {
      if (conversation.status === "loading") heard.current = null;
      return;
    }
    const written = conversation.messages.filter(isWords);
    const previous = heard.current;
    heard.current = new Set(written.map((message) => message.id));
    if (previous === null) return;
    const fresh = written.filter((message) => !previous.has(message.id) && message.authorUserId !== person);
    const newest = fresh[fresh.length - 1];
    if (newest === undefined) return;
    const request = requests.requests.find((candidate) => candidate.threadId === newest.threadId);
    setAnnouncement(request === undefined
      ? `New message from ${newest.authorName}`
      : `${whatWasAsked(request)}: new message from ${newest.authorName}`);
  }, [conversation.messages, conversation.status, requests.requests, person]);

  const openComposer = (): void => {
    asks.change(person, eventId, (current) => (current === null ? newAsk() : { ...current, open: true, openedAtMs: Date.now() }));
  };
  const reply = (request: VenueRequest): ReactElement | null => request.threadId === null || request.requestedByUserId !== person
    ? null
    : (
      <ClientReply
        key={request.id}
        eventId={eventId}
        requestId={request.id}
        threadId={request.threadId}
        about={whatWasAsked(request)}
        person={person}
        messages={conversation.messages}
        cursor={conversation.cursor}
        finished={request.state === "resolved"}
        closed={closed}
        onSent={(message) => {
          conversation.merge(message);
          setAnnouncement(`${whatWasAsked(request)}: your message was sent`);
        }}
        onFailed={conversation.refresh}
        onAskAgain={closed || ended || slots.length === 0 ? null : () => {
          openComposer();
          setAskedAgain((times) => times + 1);
        }}
      />
    );

  // Of an event that is not going ahead only what there is to read is shown.
  if (ended && !closed && draft?.open !== true && requests.requests.length === 0 && others.length === 0
    && requests.error === null && conversation.error === null) return null;

  return (
    <section className="client-requests" aria-label={title}>
      <h2>{title}</h2>
      {!ended && <p className="client-event-disclosure">
        Ask the venue for something on the day: more chairs, the sound, the room temperature. It reaches the team on
        the floor within a second, and you will see who has it.
      </p>}

      {closed ? (
        <p className="client-request-closed" role="alert">{LINK_REVOKED}</p>
      ) : null}

      {!closed && !ended && slots.length === 0 && (
        <p className="client-event-empty">The venue has not held a slot for this event yet, so there is nothing to ask about.</p>
      )}

      {/* A revoked link does not take the composer away mid-sentence: it
          stays, with Send it refused, under the one sentence that says why;
          and so does a message begun under one of their requests. */}
      {closed && requests.requests.map(reply)}
      {draft?.open === true
        ? (
          <div ref={composerRef}>
            <Composer
              draft={draft}
              onChange={(next) => { asks.change(person, eventId, (current) => (current === null ? null : next(current))); }}
              eventId={eventId}
              slots={slots}
              timeZone={timeZone}
              closed={closed}
              onMade={requests.merge}
            />
          </div>
        )
        : !ended && slots.length > 0 && (
          <button
            type="button"
            className="client-event-button"
            disabled={closed}
            onClick={openComposer}
          >
            Ask for something
          </button>
        )}

      {requests.status === "loading" && requests.requests.length === 0 && !closed && (
        <ActivityStatus>Reading your requests…</ActivityStatus>
      )}
      {!closed && (requests.error !== null || conversation.error !== null) && (
        <p className="client-request-error" role="alert">{NOT_READ}</p>
      )}

      {!closed && requests.requests.length > 0 && (
        <ul className="client-request-list" aria-label="Your requests">
          {requests.requests.map((request) => {
            const written = request.threadId === null ? undefined : words.get(request.threadId);
            // Asked by phone: whoever wrote it down is named, so these words are never taken for the client's own.
            const writer = isClientSideRole(request.requestedByRole) ? writtenDownBy(conversation.messages, request.threadId) : null;
            return (
              <li key={request.id} className="client-request" data-state={request.state}>
                <p className="client-request-what">
                  {whatWasAsked(request)}
                  {request.roomName !== null && <span className="client-request-where"> · {request.roomName}</span>}
                </p>
                <p className="client-request-status">{lines.get(request.id) ?? SENT_WAITING}</p>
                {writer !== null && <p className="client-request-detail">Asked by phone, written down by {writer.authorName}.</p>}
                {request.detail !== null && <p className="client-request-detail">{request.detail}</p>}
                {written !== undefined && (
                  <Words label={`Messages about ${whatWasAsked(request)}`} messages={written} person={person} timeZone={timeZone} />
                )}
                {reply(request)}
                {request.requestedByUserId === person && (
                  <Reopen
                    request={request}
                    person={person}
                    eventId={eventId}
                    ended={ended}
                    messages={conversation.messages}
                    onReopened={requests.merge}
                    onFailed={requests.refresh}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* Not before the first list is in: a reply to one of this person's own
          requests belongs under it, not here for a moment and then there. */}
      {!closed && others.length > 0 && requests.status !== "loading" && (
        <>
          <h3 id={othersTitleId} className="client-request-others">Other messages about this event</h3>
          <ul className="client-request-list" aria-labelledby={othersTitleId}>
            {others.map((thread) => (
              <li key={thread.threadId} className="client-request">
                <p className="client-request-what">{thread.title}</p>
                <Words label={`Messages about ${thread.title}`} messages={thread.messages} person={person} timeZone={timeZone} />
              </li>
            ))}
          </ul>
        </>
      )}
      <span className="client-request-announcer" role="status" aria-live="polite">{closed ? "" : announcement}</span>
    </section>
  );
}

export default ClientRequests;
