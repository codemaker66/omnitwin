import { useCallback, useEffect, useId, useRef, useState, type ReactElement } from "react";
import type { ClientPayment, ClientPayments as ClientPaymentsView } from "@omnitwin/types";
import { getSharePayments } from "../../api/payments.js";
import { useLatestRequest } from "../../hooks/use-latest-request.js";
import { paymentMethodWords } from "../../lib/payment-words.js";
import { ActivityIndicator } from "../shared/Activity.js";
import { ClientDeposit, type DepositReturn } from "./ClientDeposit.js";
import { documentMoney, venueLongDate, type StandingAcceptance } from "./proposal-document-format.js";

// ---------------------------------------------------------------------------
// The client's money on their accepted proposal: the deposit they are asked
// for, then the payments the venue wrote down itself (a bank transfer, a card
// over the phone, cash, a cheque). Each says how much, how and when. Who wrote
// it down, its reference and its note stay with the venue. A record the venue
// took back stays, said to be corrected, so a line the client has seen never
// just goes.
//
// Each part has a read of its own: neither hides the other when it fails, and
// a proposal with no payment on record says nothing of any.
// ---------------------------------------------------------------------------

type Load =
  | { readonly kind: "loading" }
  | { readonly kind: "error" }
  | { readonly kind: "ready"; readonly view: ClientPaymentsView | null; readonly stale: boolean };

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

/** What they come to, once there is more than one to add up. */
export function clientTotalWords(view: ClientPaymentsView): string | null {
  if (view.payments.length < 2) return null;
  return `In all, the venue has ${documentMoney(view.receivedMinor - view.givenBackMinor, view.currency)} from you by these records.`;
}

export function ClientMoney({ token, returned, acceptance = null }: {
  readonly token: string;
  readonly returned: DepositReturn;
  readonly acceptance?: StandingAcceptance | null;
}): ReactElement {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const reads = useLatestRequest();
  const read = useCallback((): Promise<void> => {
    const owns = reads.begin();
    return getSharePayments(token).then(
      (view) => { if (owns()) setLoad({ kind: "ready", view, stale: false }); },
      () => { if (owns()) setLoad((current) => current.kind === "ready" ? { ...current, stale: true } : { kind: "error" }); },
    );
  }, [reads, token]);
  useEffect(() => { void read(); }, [read]);
  return (
    <>
      <ClientDeposit token={token} returned={returned} acceptance={acceptance} records={load.kind === "ready" ? load.view : null} onRead={read} />
      <PaymentsOnRecord load={load} onRead={read} />
    </>
  );
}

function PaymentsOnRecord({ load, onRead }: { readonly load: Load; readonly onRead: () => Promise<void> }): ReactElement | null {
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
            {view === null ? "Whether the venue has payments from you on record could not be read just now." : "These could not be read again just now, so they may be out of date."}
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
