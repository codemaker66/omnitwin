import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import type { ClientPayTo, ClientPayment, ClientPayments as ClientPaymentsView, ClientScheduleStanding } from "@omnitwin/types";
import { getSharePayments } from "../../api/payments.js";
import { useLatestRequest } from "../../hooks/use-latest-request.js";
import { READ_AGAIN_LIMIT_MS, readingIsOld, useReadInSight } from "../../hooks/use-read-on-return.js";
import { answeredWithin } from "../../lib/device-answer.js";
import { allRecords, paymentMethodWords } from "../../lib/payment-words.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { ClientDeposit, type DepositReturn } from "./ClientDeposit.js";
import { PayByTransfer, PayToNewsLine, PayToNotRead, sameAccount, type PayToNews, type PayToNumber } from "./PayByTransfer.js";
import { documentMoney, venueLongDate, type StandingAcceptance } from "./proposal-document-format.js";
import { clientPartWords, clientStandingWords, howToPay, nextPayment, type CardStands } from "./standing-words.js";

// ---------------------------------------------------------------------------
// The client's money on their accepted proposal: what they agreed to pay, what
// has come of it and what comes next, where payments were agreed; the deposit
// they are asked for; then the payments the venue wrote down itself (a bank transfer, a card
// over the phone, cash, a cheque). Each says how much, how and when. Who wrote
// it down, its reference and its note stay with the venue. A record the venue
// took back stays, said to be corrected, so a line the client has seen never
// just goes.
//
// Each part has a read of its own: neither hides the other when it fails, and
// a proposal with no payment on record says nothing of any. Where payments were
// agreed both are read again as the client comes back to the page and as the day
// turns. What is due is said for the day it was read for: until a new reading
// is there the page goes on saying that one, and says so once the new one has
// failed, or has not come within fifteen seconds. One that comes later is taken.
// Where to pay is the exception (PayByTransfer.tsx): it is never copied while a
// new reading is under way, nor said from an older one once that has failed. And
// it is read again by itself while the page is in sight, for somebody who types
// the numbers by eye beside the bank's own window. Nothing shows of such a
// reading but what it changes; where one fails the next one comes soon, and the
// button still asks for a new one before it copies. Once none has had an answer
// for five minutes the details go, as after a reading that somebody waited for.
// They go too once nobody has been at the page for ten minutes, for nothing is
// read then, and come back with the first touch.
// ---------------------------------------------------------------------------

type Load =
  | { readonly kind: "loading" }
  | { readonly kind: "error" }
  | {
      readonly kind: "ready"; readonly view: ClientPaymentsView | null; readonly stale: boolean;
      /** Nobody has been at the page for a while, so that nothing was read either. */
      readonly left: boolean;
      /** What became of the bank details while the page was open, until both numbers have been copied anew. */
      readonly news: PayToNews | null;
      /** The bank details last read, if any ever were. */
      readonly lastPayTo: ClientPayTo | null;
      /** The numbers of those that were copied here. */
      readonly copied: readonly PayToNumber[];
      /** Whether any number was ever copied here. */
      readonly everCopied: boolean;
    };

/** A reading that came, and what it changed of the bank details that the page had read before it. */
function answered(before: Load, view: ClientPaymentsView | null): Load {
  const now = view?.payTo ?? null;
  if (before.kind !== "ready" || before.lastPayTo === null) return { kind: "ready", view, stale: false, left: false, news: null, lastPayTo: now, copied: [], everCopied: false };
  const ready = { ...before, view, stale: false, left: false };
  if (now === null) {
    const stillDue = view?.schedule !== undefined && nextPayment(view.schedule) !== null;
    // Nothing to pay for now. What was still being said of the details is said again once there is.
    if (!stillDue) return { ...ready, news: (before.news?.kind === "gone" ? before.news.unsaid : before.news) ?? null };
    if (before.news?.kind === "gone" || before.view?.payTo === undefined) return ready;
    return { ...ready, news: { kind: "gone", copiedBefore: before.everCopied, ...(before.news === null ? {} : { unsaid: before.news }) } };
  }
  if (sameAccount(now, before.lastPayTo)) return { ...ready, news: (before.news?.kind === "gone" ? before.news.unsaid : before.news) ?? null };
  return { ...ready, news: { kind: "changed", copiedBefore: before.everCopied }, lastPayTo: now, copied: [] };
}

/** The page's own readings may go without an answer for so long before the bank details of the last one go. */
const UNREAD_FOR_MS = 5 * 60_000;

/** A number was copied, of the details that were on the page as it was pressed. */
function withCopied(before: Load, number: PayToNumber, of: ClientPayTo): Load {
  if (before.kind !== "ready") return before;
  // Others have come under the press: what is on the clipboard is not one of them.
  if (before.lastPayTo === null || !sameAccount(of, before.lastPayTo)) return { ...before, everCopied: true, news: before.news === null ? null : { ...before.news, copiedBefore: true } };
  const copied = before.copied.includes(number) ? before.copied : [...before.copied, number];
  return { ...before, copied, everCopied: true, news: copied.length === 2 ? null : before.news };
}

/** "£625.00 received by bank transfer on 27 October 2026" */
export function clientPaymentLine(payment: ClientPayment): string {
  const how = paymentMethodWords(payment.method);
  const on = venueLongDate(payment.paidOn);
  return [
    documentMoney(payment.amountMinor, payment.currency), payment.direction === "received" ? "received" : "given back to you",
    ...(how === null ? [] : [how]), ...(on === null ? [] : [`on ${on}`]),
  ].join(" ");
}

export function correctedWords(payment: ClientPayment): string | null {
  if (payment.correctedOn === null) return null;
  const on = venueLongDate(payment.correctedOn);
  return `The venue corrected this${on === null ? "" : ` on ${on}`}: it no longer counts.`;
}

/** What they come to, once there is more than one to add up, or, where payments were agreed, money by card beside them. */
export function clientTotalWords(view: ClientPaymentsView): string | null {
  const recorded = view.receivedMinor - view.givenBackMinor;
  const byCard = (view.schedule?.heldMinor ?? recorded) - recorded;
  const money = (minor: number): string => documentMoney(minor, view.currency);
  if (byCard > 0 && allRecords(view).length > 0) return `In all, the venue has ${money(recorded + byCard)} from you, by card and by these records.`;
  // What went back of a card payment is in the list and not in this sum, which says nothing of that payment.
  if (view.payments.length < 2 || view.cardReturns !== undefined) return null;
  return `In all, the venue has ${money(recorded)} from you by these records.`;
}

export function ClientMoney({ token, returned, acceptance = null, agreed = false }: {
  readonly token: string;
  readonly returned: DepositReturn;
  readonly acceptance?: StandingAcceptance | null;
  /** The version they accepted agrees payments: where those cannot be read, that is said. */
  readonly agreed?: boolean;
}): ReactElement {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [reading, setReading] = useState(false);
  /** When the last reading that had an answer was asked for. */
  const askedAtMs = useRef(0);
  const [card, setCard] = useState<CardStands>(null);
  const reads = useLatestRequest();
  const underWay = useRef(false);
  /** Reads them again, and answers whether that came to an answer. */
  const read = useCallback(async (): Promise<boolean> => {
    const owns = reads.begin();
    setReading(true);
    underWay.current = true;
    const missed = (): false => {
      if (owns()) {
        setReading(false);
        underWay.current = false;
        setLoad((current) => current.kind === "ready" ? { ...current, stale: true } : { kind: "error" });
      }
      return false;
    };
    const now = Date.now();
    const asked = getSharePayments(token).then((view) => {
      if (!owns()) return false;
      askedAtMs.current = now;
      setReading(false);
      underWay.current = false;
      setLoad((before) => answered(before, view));
      return true;
    }, missed);
    // An answer that comes after the limit is shown all the same.
    const answer = await answeredWithin(asked, READ_AGAIN_LIMIT_MS);
    return answer.answered ? answer.value : missed();
  }, [reads, token]);
  const isOld = useCallback((): boolean => readingIsOld(askedAtMs.current), []);
  const onCopied = useCallback((number: PayToNumber, of: ClientPayTo): void => { setLoad((before) => withCopied(before, number, of)); }, []);
  useEffect(() => { void read(); }, [read]);
  /** The page's own reading, of which nothing is said. It never takes the place of one that somebody waits for. */
  const readQuietly = useCallback((): void => {
    if (underWay.current) return;
    if (Date.now() - askedAtMs.current > UNREAD_FOR_MS) setLoad((before) => (before.kind === "ready" && !before.left ? { ...before, stale: true } : before));
    const owns = reads.begin();
    const now = Date.now();
    getSharePayments(token).then((view) => {
      if (!owns()) return;
      askedAtMs.current = now;
      setLoad((before) => answered(before, view));
    }, () => undefined);
  }, [reads, token]);
  const onLeft = useCallback((): void => { setLoad((before) => (before.kind === "ready" && !before.left ? { ...before, left: true } : before)); }, []);
  useReadInSight(readQuietly, load.kind === "ready" && !load.stale && load.view?.payTo !== undefined, onLeft);
  const standing = load.kind === "ready" ? load.view?.schedule : undefined;
  return (
    <>
      {agreed && load.kind === "loading" && <p className="pd-settle__loading"><ActivityStatus>Reading what is due…</ActivityStatus></p>}
      {load.kind === "ready" && standing !== undefined && (
        <WhatIsDue standing={standing} payTo={load.view?.payTo ?? null} since={load.view?.payToSince ?? null} news={load.news} card={card} stale={load.stale} left={load.left} reading={reading} isOld={isOld} onRead={read} onCopied={onCopied} />
      )}
      <ClientDeposit token={token} returned={returned} acceptance={acceptance} records={load.kind === "ready" ? load.view : null} agreed={agreed} onRead={read} onCard={setCard} />
      <PaymentsOnRecord load={load} agreed={agreed} onRead={read} />
    </>
  );
}

/** Each payment they agreed to and what has come of it, then the next one and how to pay it. */
function WhatIsDue({ standing, payTo, since, news, card, stale, left, reading, isOld, onRead, onCopied }: {
  readonly standing: ClientScheduleStanding;
  readonly payTo: ClientPayTo | null;
  /** The day since when those have been there; null from an API that does not say. */
  readonly since: string | null;
  readonly news: PayToNews | null;
  readonly card: CardStands;
  readonly stale: boolean;
  readonly left: boolean;
  readonly reading: boolean;
  readonly isOld: () => boolean;
  readonly onRead: () => Promise<boolean>;
  readonly onCopied: (number: PayToNumber, of: ClientPayTo) => void;
}): ReactElement {
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  /** Whether the keyboard is on something in here. React tells of no blur where that goes with a reading. */
  const holds = useRef(false);
  useLayoutEffect(() => {
    if (holds.current && document.activeElement === document.body) headingRef.current?.focus({ preventScroll: true });
  });
  const next = nextPayment(standing);
  const how = howToPay(standing, next, card);
  const instead = clientStandingWords(standing);
  // With a payment of theirs on its way they are pointed to that, not to a way of paying again.
  const transfer = next === null || card === "said below" ? null : payTo;
  const notABooking = next?.withFirst === true && (card === null || card === "said below") ? "Paying does not confirm the booking by itself; the venue team does that." : null;
  return (
    <section className="pd-decision pd-settle pd-due" data-register="forest" aria-labelledby={headingId} data-testid="client-standing"
      onFocus={() => { holds.current = true; }} onBlur={() => { holds.current = false; }}>
      <h2 id={headingId} ref={headingRef} tabIndex={-1}>Your payments</h2>
      {standing.goingAhead && (
        <ul>
          {standing.parts.map((part, index) => (
            <li key={index}><span>{part.name} · {documentMoney(part.amountMinor, "GBP")}</span> <span>{clientPartWords(part, standing)}</span></li>
          ))}
        </ul>
      )}
      {instead !== null && <p className="pd-decision__notice">{instead}</p>}
      {next !== null && <p className="pd-decision__notice" data-testid="next-payment"><strong>{next.next}</strong>{card === "said below" ? "" : ` ${next.paidAlready}`}</p>}
      {transfer === null && card !== "said below" && !stale && news?.kind === "gone" && <PayToNewsLine news={news} />}
      {/* The bank details, or that they could not be read, are the answer to how it is paid where no card is asked for. */}
      {how !== null && (transfer === null || card !== null) && <p className="pd-decision__hint">{how}{notABooking === null ? "" : ` ${notABooking}`}</p>}
      {transfer !== null && (stale || left ? <PayToNotRead failed={stale} reading={reading} onRead={onRead} /> : (
        <>
          <PayToNewsLine news={news} />
          <PayByTransfer payTo={transfer} since={since} news={news} reading={reading} isOld={isOld} onRead={onRead} onCopied={onCopied}>
            {notABooking !== null && <p>{notABooking}</p>}
          </PayByTransfer>
        </>
      ))}
      {stale && <p className="pd-decision__hint">This may be out of date: it could not be read again just now.</p>}
    </section>
  );
}

function PaymentsOnRecord({ load, agreed, onRead }: { readonly load: Load; readonly agreed: boolean; readonly onRead: () => Promise<boolean> }): ReactElement | null {
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [reading, setReading] = useState(false);
  // Pressed Try again: whatever the read finds is then said here, "none" too.
  const [asked, setAsked] = useState(false);
  const view = load.kind === "ready" ? load.view : null;
  const missed = load.kind === "error" || (load.kind === "ready" && load.stale);
  const shown = view === null ? [] : allRecords(view);
  const none = shown.length === 0;
  if (!missed && !asked && none) return null;
  const again = (): void => {
    if (reading) return;
    setReading(true);
    setAsked(true);
    void onRead().finally(() => {
      // The button that was pressed may be gone with the read: the keyboard stays with the section.
      headingRef.current?.focus({ preventScroll: true });
      setReading(false);
    });
  };
  const total = view === null ? null : clientTotalWords(view);
  return (
    <section className="pd-decision pd-settle pd-paid" data-register="forest" aria-labelledby={headingId} data-testid="client-payments">
      <h2 id={headingId} ref={headingRef} tabIndex={-1}>Payments the venue has on record</h2>
      {none && !missed && !reading && <p className="pd-decision__notice">No payment from you is on record here.</p>}
      {view !== null && !none && (
        <>
          <ul className="pd-paid__list">
            {shown.map((payment, at) => {
              const corrected = correctedWords(payment);
              return (
                <li key={at} data-corrected={corrected !== null}>
                  <span className="pd-paid__line">{clientPaymentLine(payment)}</span>
                  {corrected !== null && <span className="pd-paid__corrected">{corrected}</span>}
                </li>
              );
            })}
          </ul>
          {total !== null && <p className="pd-decision__notice">{total}</p>}
          <p className="pd-decision__hint">The venue team wrote these down. If one is not right, or one is missing, please tell them.</p>
        </>
      )}
      {(missed || reading) && (
        <>
          <p role="alert" className="pd-decision__error">
            {view === null ? `${agreed ? "What is due, and whether" : "Whether"} the venue has payments from you on record${agreed ? "," : ""} could not be read just now.` : "These could not be read again just now, so they may be out of date."}
          </p>
          <div className="pd-actions">
            <button type="button" className="pd-quiet" onClick={again} aria-disabled={reading} aria-busy={reading}>
              {reading && <ActivityIndicator size={18} />}
              {reading ? "Reading…" : "Try again"}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
