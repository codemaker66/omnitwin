import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { PAY_TO_FIELDS, type ClientPayTo, type ClientPayment, type ClientPayments as ClientPaymentsView, type ClientScheduleStanding } from "@omnitwin/types";
import { getSharePayments } from "../../api/payments.js";
import { useLatestRequest } from "../../hooks/use-latest-request.js";
import { READ_AGAIN_LIMIT_MS } from "../../hooks/use-read-on-return.js";
import { answeredWithin } from "../../lib/device-answer.js";
import { paymentMethodWords } from "../../lib/payment-words.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { ClientDeposit, type DepositReturn } from "./ClientDeposit.js";
import { PayByTransfer, PayToNewsLine, PayToNotRead, type PayToNews } from "./PayByTransfer.js";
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
// Where to pay is the exception (PayByTransfer.tsx): it is never said from an
// older reading once a new one has failed.
// ---------------------------------------------------------------------------

type Load =
  | { readonly kind: "loading" }
  | { readonly kind: "error" }
  | {
      readonly kind: "ready"; readonly view: ClientPaymentsView | null; readonly stale: boolean; readonly news: PayToNews;
      /** The bank details last read, if any ever were. */
      readonly lastPayTo: ClientPayTo | null;
    };

/** A reading that came, and what it changed of the bank details that the page had read before it. */
function answered(before: Load, view: ClientPaymentsView | null): Load {
  const now = view?.payTo ?? null;
  const last = before.kind === "ready" ? before.lastPayTo : null;
  const stillDue = view?.schedule !== undefined && nextPayment(view.schedule) !== null;
  const news = last === null ? null
    : now === null ? (stillDue && before.kind === "ready" && before.view?.payTo !== undefined ? "gone" : null)
    : PAY_TO_FIELDS.some((field) => now[field] !== last[field]) ? "changed" : null;
  return { kind: "ready", view, stale: false, news, lastPayTo: now ?? last };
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
  if (byCard > 0 && view.payments.length > 0) return `In all, the venue has ${money(recorded + byCard)} from you, by card and by these records.`;
  if (view.payments.length < 2) return null;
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
  const [card, setCard] = useState<CardStands>(null);
  const reads = useLatestRequest();
  const read = useCallback(async (): Promise<void> => {
    const owns = reads.begin();
    const missed = (): void => { if (owns()) setLoad((current) => current.kind === "ready" ? { ...current, stale: true } : { kind: "error" }); };
    const asked = getSharePayments(token).then((view) => { if (owns()) setLoad((before) => answered(before, view)); }, missed);
    // An answer that comes after the limit is shown all the same.
    if (!(await answeredWithin(asked, READ_AGAIN_LIMIT_MS)).answered) missed();
  }, [reads, token]);
  useEffect(() => { void read(); }, [read]);
  const standing = load.kind === "ready" ? load.view?.schedule : undefined;
  return (
    <>
      {agreed && load.kind === "loading" && <p className="pd-settle__loading"><ActivityStatus>Reading what is due…</ActivityStatus></p>}
      {load.kind === "ready" && standing !== undefined && (
        <WhatIsDue standing={standing} payTo={load.view?.payTo ?? null} news={load.news} card={card} stale={load.stale} onRead={read} />
      )}
      <ClientDeposit token={token} returned={returned} acceptance={acceptance} records={load.kind === "ready" ? load.view : null} agreed={agreed} onRead={read} onCard={setCard} />
      <PaymentsOnRecord load={load} agreed={agreed} onRead={read} />
    </>
  );
}

/** Each payment they agreed to and what has come of it, then the next one and how to pay it. */
function WhatIsDue({ standing, payTo, news, card, stale, onRead }: {
  readonly standing: ClientScheduleStanding;
  readonly payTo: ClientPayTo | null;
  readonly news: PayToNews;
  readonly card: CardStands;
  readonly stale: boolean;
  readonly onRead: () => Promise<void>;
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
      {transfer === null && card !== "said below" && !stale && news === "gone" && <PayToNewsLine news={news} />}
      {/* The bank details, or that they could not be read, are the answer to how it is paid where no card is asked for. */}
      {how !== null && (transfer === null || card !== null) && <p className="pd-decision__hint">{how}{notABooking === null ? "" : ` ${notABooking}`}</p>}
      {transfer !== null && (stale ? <PayToNotRead onRead={onRead} /> : (
        <>
          <PayToNewsLine news={news} />
          <PayByTransfer key={PAY_TO_FIELDS.map((field) => transfer[field]).join(" ")} payTo={transfer}>
            {notABooking !== null && <p>{notABooking}</p>}
          </PayByTransfer>
        </>
      ))}
      {stale && <p className="pd-decision__hint">This may be out of date: it could not be read again just now.</p>}
    </section>
  );
}

function PaymentsOnRecord({ load, agreed, onRead }: { readonly load: Load; readonly agreed: boolean; readonly onRead: () => Promise<void> }): ReactElement | null {
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [reading, setReading] = useState(false);
  // Pressed Try again: whatever the read finds is then said here, "none" too.
  const [asked, setAsked] = useState(false);
  const view = load.kind === "ready" ? load.view : null;
  const missed = load.kind === "error" || (load.kind === "ready" && load.stale);
  const none = view === null || view.payments.length === 0;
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
            {view.payments.map((payment, at) => {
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
