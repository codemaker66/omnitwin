import { useCallback, useEffect, useId, useState, type ReactElement } from "react";
import { useParams } from "react-router-dom";
import { Phone, Printer } from "lucide-react";
import { SUPPLIER_LINK_CLOSED, type SupplierLinkClosed } from "@omnitwin/types";
import { ActivityIndicator, ActivityStatus } from "../components/shared/Activity.js";
import { ApiError } from "../api/client.js";
import { leavesUnknown } from "../lib/may-have-landed.js";
import {
  acknowledgeSupplierShare,
  getSupplierShare,
  type CreateSupplierAcknowledgementInput,
  type SupplierSafePackItem,
  type SupplierSafePackView,
} from "../api/supplier-coordination.js";
import { telHref } from "../components/hallkeeper/sheet-facts.js";
import {
  clockTime,
  dayAndTime,
  inOneBreath,
  longDay,
  roomList,
  sentencesOf,
  shortDay,
  updatedWords,
} from "../components/supplier-passes/supplier-pass-words.js";
import "./SupplierPortalPage.css";

// ---------------------------------------------------------------------------
// The supplier's own page (A Door for Everyone Outside, stage 1).
//
// Opened from a link a member of the venue team sent, with no account. It
// says, in the order someone needs it, the day and room, how many guests and
// when they eat (for whoever feeds them), when to arrive,
// where to go, their part, and who to ask; then one main button, "I've read
// it". Nothing on it uses the venue's system words, and the name given with
// a reply is shown to the venue as given by whoever holds the link, never as
// a checked identity.
// ---------------------------------------------------------------------------

type ReplyStatus = CreateSupplierAcknowledgementInput["status"];

type Contact = { readonly name: string; readonly phone: string | null } | null;

/** A reply the link refused because it had closed while the brief was open:
 *  what was not sent, and who to turn to instead. */
interface Unsent {
  readonly status: ReplyStatus;
  readonly question: string | null;
  readonly contact: Contact;
}

type LoadState =
  | { readonly kind: "loading" }
  /** "closed": the API said the link does not open (withdrawn, replaced,
   *  ended or never valid). "unreachable": the page could not ask, so it
   *  must not claim the link is dead. */
  | { readonly kind: "error"; readonly reason: "closed"; readonly why: SupplierLinkClosed | null; readonly unsent?: Unsent }
  | { readonly kind: "error"; readonly reason: "unreachable" }
  | { readonly kind: "ready"; readonly pack: SupplierSafePackView };

const DEFAULT_ZONE = "Europe/London";

/** What a link that opens nothing says, by what the API knows of it: null for one that it never knew, and from an API that does not say. */
const CLOSED: Readonly<Record<SupplierLinkClosed | "unknown", { readonly heading: string; readonly words: string }>> = {
  SUPPLIER_LINK_WITHDRAWN: { heading: "The venue withdrew this page", words: "Please don't go by a copy you kept. If nobody has told you why, ask the person at the venue who sent it." },
  SUPPLIER_LINK_REPLACED: { heading: "This link no longer opens", words: "The venue has made you a newer one. Open the last message you had from them, or ask the person who sent it." },
  SUPPLIER_LINK_ENDED: { heading: "This link no longer opens", words: "It has reached its last day. If you still need your brief, ask the person at the venue who sent it." },
  unknown: { heading: "This link no longer opens", words: "It may have reached its end date, or the venue may have sent you a newer link. Ask the person at the venue who sent it for the current one." },
};

function whyClosed(error: ApiError): SupplierLinkClosed | null {
  return Object.values(SUPPLIER_LINK_CLOSED).find((code) => code === error.code) ?? null;
}

function askWords(contact: Contact): string {
  return contact === null ? "the venue team" : contact.name;
}

/** Why the last reply did not end in an arrival: the API refused it, or no answer came and it may have arrived. */
type NotSent = "refused" | "unheard";

/** Who to turn to when a reply did not reach the venue. */
function fallbackWords(contact: Contact): string {
  if (contact === null) return ".";
  return contact.phone === null ? `, or ask for ${contact.name}.` : `, or ring ${contact.name} on ${contact.phone}.`;
}

/** What a reply refused by a closed link says, and who to turn to. */
function unsentWords(unsent: Unsent): string {
  const what = unsent.status === "needs_clarification" ? "Your question" : "Your reply";
  const contact = unsent.contact;
  const turnTo = contact === null ? ""
    : contact.phone === null ? ` Ask for ${contact.name} at the venue.`
    : ` Ring ${contact.name} on ${contact.phone}.`;
  return `${what} was not sent.${turnTo}`;
}

/** "Bloom & Co — Trades Hall Glasgow — Saturday 5 December": the tab's name,
 *  and so a saved PDF's. The day tells a supplier's jobs at one venue apart.
 *  A venue or a day that is not known is left out. */
function briefTitle(pack: SupplierSafePackView): string {
  const day = longDay(pack.passDetails?.eventStartsAt, pack.passDetails?.venueTimeZone ?? DEFAULT_ZONE);
  return [pack.title, pack.venueName, day]
    .filter((part): part is string => part !== null && part.trim() !== "")
    .join(" — ");
}

/** What the venue's record says now, beside a line it has moved on from. The
 *  page never changes what it was made with: whoever has read it is told. */
function MovedOn({ item, contact }: { readonly item: SupplierSafePackItem; readonly contact: Contact }): ReactElement | null {
  const changed = item.line?.changed ?? null;
  if (changed === null) return null;
  const words = changed.now !== null
    ? `The venue's record has changed since this page was made. It says now: ${inOneBreath(changed.now)} Ask ${askWords(contact)} which to go by.`
    : item.line?.kind === "arrival"
      ? `The venue's plan for the day no longer has this arrival. Ask ${askWords(contact)} when to come.`
      : `The venue's record no longer has this. Ask ${askWords(contact)}.`;
  return <p className="supplier-pass__moved" role="note">{words}</p>;
}

/** One arrival under "Before you come": from the Day Board with its door and
 *  room, or the time written on a part of the plan. */
function ArrivalEntry({ item, contact }: { readonly item: SupplierSafePackItem; readonly contact: Contact }): ReactElement {
  if (item.line?.kind !== "arrival") {
    return (
      <li>
        <strong>Arrive {item.arrivalWindow}</strong>
        <span>{item.title}</span>
      </li>
    );
  }
  const [arrive, ...rest] = sentencesOf(item.detail);
  return (
    <li>
      <strong>{arrive?.replace(/\.$/u, "") ?? item.title}</strong>
      {rest.map((sentence) => <span key={sentence}>{sentence}</span>)}
      <MovedOn item={item} contact={contact} />
    </li>
  );
}

function ChangeList({ label, items }: { readonly label: string; readonly items: readonly string[] }): ReactElement | null {
  if (items.length === 0) return null;
  return (
    <div className="supplier-pass__change">
      <h3>{label}</h3>
      <ul>{items.map((item) => <li key={item}>{item}</li>)}</ul>
    </div>
  );
}

export function SupplierPortalPage(): ReactElement {
  const { token } = useParams<{ token?: string }>();
  const questionId = useId();
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [name, setName] = useState("");
  const [asking, setAsking] = useState(false);
  const [question, setQuestion] = useState("");
  const [sending, setSending] = useState<ReplyStatus | null>(null);
  const [notSent, setNotSent] = useState<NotSent | null>(null);
  const [sent, setSent] = useState<ReplyStatus | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (token === undefined || token.length === 0) {
      setState({ kind: "error", reason: "closed", why: null });
      return;
    }
    let cancelled = false;
    setState({ kind: "loading" });
    getSupplierShare(token)
      .then((pack) => {
        if (cancelled) return;
        setState({ kind: "ready", pack });
        // The name the venue addressed the brief to, ready to confirm or change.
        setName((current) => current.length > 0 ? current : pack.passDetails?.addressedTo ?? pack.contactName ?? "");
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const closed = err instanceof ApiError && (err.status === 404 || err.status === 400 || err.status === 410);
        setState(closed ? { kind: "error", reason: "closed", why: whyClosed(err) } : { kind: "error", reason: "unreachable" });
      });
    return () => {
      cancelled = true;
    };
  }, [token, attempt]);

  // With no brief on the screen the tab names neither supplier nor venue. The
  // title the file is served with names Trades Hall, whichever venue sent the link.
  useEffect(() => {
    document.title = state.kind === "ready" ? briefTitle(state.pack) : "Your brief";
  }, [state]);

  const send = useCallback((status: ReplyStatus) => {
    if (token === undefined || token.length === 0 || state.kind !== "ready" || sending !== null) return;
    const given = name.trim();
    const note = question.trim();
    if (given.length === 0) return;
    if (status === "needs_clarification" && note.length === 0) return;
    const contact: Contact = state.pack.passDetails?.venueContact ?? null;
    setSending(status);
    setNotSent(null);
    setSent(null);
    const input: CreateSupplierAcknowledgementInput = {
      status,
      acknowledgedByName: given,
      acknowledgedByEmail: null,
      note: status === "needs_clarification" ? note : null,
    };
    acknowledgeSupplierShare(token, input)
      .then(() => {
        // Sent: the venue's staff and hallkeepers are notified with these
        // words (routes/supplier-coordination.ts), whatever the re-read does.
        setSent(status);
        if (status === "needs_clarification") {
          setQuestion("");
          setAsking(false);
        }
        return getSupplierShare(token).then((pack) => { setState({ kind: "ready", pack }); }, () => undefined);
      })
      .catch((err: unknown) => {
        // The brief opened with this link, so a 404 or 410 now means the venue
        // withdrew it or sent a newer one since: the brief on screen is no
        // longer theirs to act on, and their signal is not the cause. (A 400
        // here is the reply's own words being refused, not a closed link.)
        if (err instanceof ApiError && (err.status === 404 || err.status === 410)) {
          setState({
            kind: "error",
            reason: "closed",
            why: whyClosed(err),
            unsent: { status, question: status === "needs_clarification" ? note : null, contact },
          });
          return;
        }
        // The same reply sent again is one reply to the venue, for an hour
        // (SAME_SUPPLIER_REPLY_MS in the API's supplier-coordination.ts).
        setNotSent(leavesUnknown(err, notSent === "unheard") ? "unheard" : "refused");
      })
      .finally(() => {
        setSending(null);
      });
  }, [name, notSent, question, sending, state, token]);

  if (state.kind === "loading") {
    return (
      <main className="supplier-pass supplier-pass--centred" aria-label="Your brief">
        <ActivityStatus variant="panel">Opening your brief…</ActivityStatus>
      </main>
    );
  }

  if (state.kind === "error" && state.reason === "unreachable") {
    return (
      <main className="supplier-pass supplier-pass--centred" aria-label="Your brief">
        <section className="supplier-pass__sheet supplier-pass__closed">
          <h1>Your brief did not load</h1>
          <p>
            The page could not reach the venue just now. Check your signal and try again.
          </p>
          <button
            type="button"
            className="supplier-pass__button supplier-pass__button--primary supplier-pass__retry"
            onClick={() => { setAttempt((count) => count + 1); }}
          >
            Try again
          </button>
        </section>
      </main>
    );
  }

  if (state.kind === "error") {
    return (
      <main className="supplier-pass supplier-pass--centred" aria-label="Your brief">
        <section className="supplier-pass__sheet supplier-pass__closed">
          <h1>{CLOSED[state.why ?? "unknown"].heading}</h1>
          <p>{CLOSED[state.why ?? "unknown"].words}</p>
          {state.unsent !== undefined && (
            <>
              <p className="supplier-pass__error" role="alert">{unsentWords(state.unsent)}</p>
              {state.unsent.question !== null && (
                <blockquote className="supplier-pass__unsent">{state.unsent.question}</blockquote>
              )}
            </>
          )}
        </section>
      </main>
    );
  }

  const { pack } = state;
  const details = pack.passDetails;
  const timeZone = details?.venueTimeZone ?? DEFAULT_ZONE;
  const contact: Contact = details?.venueContact ?? null;
  const venue = pack.venueName ?? "The venue";
  // The day only: the Diary's hours include the room's setup, so they are
  // not the supplier's time. Their own arrival windows are.
  const day = longDay(details?.eventStartsAt, timeZone);
  const rooms = roomList(details?.rooms ?? []);
  const address = details?.venueAddress ?? null;
  const addressedTo = details?.addressedTo ?? pack.contactName;
  const updated = updatedWords(details?.updatedAt ?? pack.issuedAt, timeZone);
  const changes = details?.changesForYou ?? null;
  const planChanged = details?.planChangedAt ?? null;
  const arrivals = pack.items.filter((item) => item.arrivalWindow !== null);
  // The lines from the event's own record stand on their own, above the parts of the plan.
  const numbers = pack.items.filter((item) => item.line !== undefined && item.line.kind !== "arrival");
  const parts = pack.items.filter((item) => item.line === undefined);
  const until = shortDay(pack.expiresAt, timeZone);
  const replies = [...pack.acknowledgements].reverse();
  const lastRead = replies.find((ack) => ack.status === "acknowledged") ?? null;
  const nameMissing = name.trim().length === 0;

  return (
    <main className="supplier-pass" aria-label="Your brief">
      <article className="supplier-pass__sheet">
        <header className="supplier-pass__head">
          <p className="supplier-pass__venue">{venue}</p>
          <h1 className="supplier-pass__title">{pack.title}</h1>
          {addressedTo !== null && addressedTo !== pack.title && <p className="supplier-pass__for">For {addressedTo}</p>}
          {(day !== null || rooms !== null) && (
            <p className="supplier-pass__when">{[day, rooms].filter((part): part is string => part !== null).join(" · ")}</p>
          )}
          {updated !== null && (
            <p className="supplier-pass__updated">
              {updated}
              {changes !== null && <> · <a href="#what-changed">what changed for you</a></>}
            </p>
          )}
        </header>

        {planChanged !== null && (
          <p className="supplier-pass__stale" role="note">
            The venue's plan changed on {shortDay(planChanged, timeZone)} at {clockTime(planChanged, timeZone)}, after this brief was made. Check with {askWords(contact)} before you arrive.
          </p>
        )}

        {changes !== null && (
          <section className="supplier-pass__section" id="what-changed" aria-labelledby="what-changed-heading">
            <h2 id="what-changed-heading">What changed for you</h2>
            <p>Since your last brief, made {dayAndTime(changes.since, timeZone) ?? "earlier"}.</p>
            {changes.added.length + changes.changed.length + changes.removed.length === 0 ? (
              <p>Nothing in your part changed.</p>
            ) : (
              <div className="supplier-pass__changes">
                <ChangeList label="New" items={changes.added} />
                <ChangeList label="Changed" items={changes.changed} />
                <ChangeList label="No longer yours" items={changes.removed} />
              </div>
            )}
          </section>
        )}

        {numbers.length > 0 && (
          <section className="supplier-pass__section" aria-labelledby="numbers-heading">
            <h2 id="numbers-heading">How many, and when they eat</h2>
            <ul className="supplier-pass__numbers">
              {numbers.map((item) => (
                <li key={`${String(item.sortOrder)}-${item.title}`}>
                  <h3>{item.title}</h3>
                  {sentencesOf(item.detail).map((sentence, index) => <p key={`${String(index)}-${sentence}`}>{sentence}</p>)}
                  <MovedOn item={item} contact={contact} />
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="supplier-pass__section" aria-labelledby="before-heading">
          <h2 id="before-heading">Before you come</h2>
          {day !== null && (
            <p>The event is on {day}{rooms === null ? "" : `, in the ${rooms}`}.</p>
          )}
          {arrivals.length === 0 ? (
            <p>No arrival time is on your brief yet. Agree one with {askWords(contact)}.</p>
          ) : (
            <ul className="supplier-pass__arrivals">
              {arrivals.map((item) => <ArrivalEntry key={`${String(item.sortOrder)}-${item.title}`} item={item} contact={contact} />)}
            </ul>
          )}
        </section>

        <section className="supplier-pass__section" aria-labelledby="door-heading">
          <h2 id="door-heading">At the door</h2>
          <p className="supplier-pass__address">{address === null ? `${venue}.` : `${venue}, ${address}`}</p>
          <p>{contact === null ? "Tell the door who you are and what you are here for." : `Ask for ${contact.name}.`}</p>
        </section>

        {parts.length > 0 && (
          <section className="supplier-pass__section" aria-labelledby="part-heading">
            <h2 id="part-heading">Your part</h2>
            <ul className="supplier-pass__items">
              {parts.map((item) => (
                <li key={`${String(item.sortOrder)}-${item.title}`}>
                  <h3>{item.title}</h3>
                  <p>{item.detail}</p>
                  {item.arrivalWindow !== null && <p className="supplier-pass__item-time">Arrive {item.arrivalWindow}</p>}
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="supplier-pass__contact" data-register="forest" aria-labelledby="ask-heading">
          <h2 id="ask-heading">If something comes up</h2>
          {contact === null ? (
            <p>Send the venue team a question below; it reaches the people running the day.</p>
          ) : contact.phone === null ? (
            <p>Ask for {contact.name} at the venue, or send a question below.</p>
          ) : (
            <>
              <p>Ring {contact.name}, or send a question below.</p>
              <a className="supplier-pass__call" href={telHref(contact.phone)}>
                <Phone aria-hidden="true" size={20} />
                Call {contact.name}, {contact.phone}
              </a>
            </>
          )}
        </section>

        <section className="supplier-pass__section supplier-pass__reply" aria-labelledby="reply-heading">
          <h2 id="reply-heading">Tell the venue</h2>
          {lastRead === null ? (
            <p>When you have read your part, say so here. The venue sees it straight away.</p>
          ) : (
            <p>
              You marked this as read on {dayAndTime(lastRead.createdAt, timeZone) ?? "an earlier day"}
              {lastRead.acknowledgedByName === null ? "" : `, as ${lastRead.acknowledgedByName}`}.
            </p>
          )}

          <div className="supplier-pass__field">
            <label htmlFor="supplier-pass-name">Your name</label>
            <input
              id="supplier-pass-name"
              value={name}
              onChange={(event) => { setName(event.target.value); }}
              maxLength={160}
              autoComplete="name"
              aria-describedby="supplier-pass-name-hint"
            />
            <small id="supplier-pass-name-hint">The venue sees this name with your reply, as given by whoever holds this link.</small>
          </div>

          <div className="supplier-pass__actions">
            {lastRead === null && (
              <button
                type="button"
                className="supplier-pass__button supplier-pass__button--primary"
                disabled={sending !== null || nameMissing}
                aria-busy={sending === "acknowledged"}
                onClick={() => { send("acknowledged"); }}
              >
                {sending === "acknowledged" && <ActivityIndicator size={20} />}
                {sending === "acknowledged" ? "Sending…" : "I've read it"}
              </button>
            )}
            <button
              type="button"
              className="supplier-pass__button"
              aria-expanded={asking}
              aria-controls={questionId}
              disabled={sending !== null}
              onClick={() => { setAsking((open) => !open); }}
            >
              {asking ? "Close the question" : "Ask a question"}
            </button>
          </div>

          {asking && (
            <div className="supplier-pass__question" id={questionId}>
              <div className="supplier-pass__field">
                <label htmlFor="supplier-pass-question">Your question</label>
                {/* Held while it is on its way: it closes once it is in, and
                    words added meanwhile would go with it unsent. */}
                <textarea
                  id="supplier-pass-question"
                  value={question}
                  readOnly={sending === "needs_clarification"}
                  onChange={(event) => { setQuestion(event.target.value); }}
                  maxLength={4000}
                  rows={4}
                />
              </div>
              <button
                type="button"
                className="supplier-pass__button supplier-pass__button--primary"
                disabled={sending !== null || nameMissing || question.trim().length === 0}
                aria-busy={sending === "needs_clarification"}
                onClick={() => { send("needs_clarification"); }}
              >
                {sending === "needs_clarification" && <ActivityIndicator size={20} />}
                {sending === "needs_clarification" ? "Sending…" : "Send my question"}
              </button>
            </div>
          )}

          {nameMissing && <p className="supplier-pass__hint">Write your name first, so the venue knows who replied.</p>}

          <p className="supplier-pass__sent" role="status">
            {sent === null ? "" : sent === "acknowledged"
              ? `Sent. ${venue}'s team can see you have read this.`
              : `Sent. ${venue}'s team has your question.${contact === null || contact.phone === null ? "" : ` If it is urgent, ring ${contact.name} on ${contact.phone}.`}`}
          </p>
          {notSent !== null && (
            <p className="supplier-pass__error" role="alert">
              {notSent === "refused"
                ? `Your reply did not reach the venue. Please try again${fallbackWords(contact)}`
                : `No answer came back, so the venue may or may not have your reply. Check your signal and send it again${fallbackWords(contact)} Sent again unchanged, it reaches them once.`}
            </p>
          )}

          {replies.length > 0 && (
            <div className="supplier-pass__replies">
              <h3>Your replies</h3>
              <ul>
                {replies.map((ack) => (
                  <li key={`${ack.createdAt}-${ack.status}`}>
                    <strong>{ack.status === "acknowledged" ? "Read" : "Question"}</strong>
                    <span>
                      {dayAndTime(ack.createdAt, timeZone) ?? ""}
                      {ack.acknowledgedByName === null ? "" : ` · ${ack.acknowledgedByName}`}
                    </span>
                    {ack.note !== null && <p>{ack.note}</p>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <footer className="supplier-pass__foot">
          <p>This page shows only your part of the event{until === null ? "." : `, and works until ${until}.`}</p>
          <button type="button" className="supplier-pass__button supplier-pass__print" onClick={() => { window.print(); }}>
            <Printer aria-hidden="true" size={18} />
            Print or save this brief
          </button>
        </footer>
      </article>
    </main>
  );
}
