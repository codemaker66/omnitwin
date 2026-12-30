import { useCallback, useEffect, useId, useRef, useState, type ReactElement } from "react";
import { depositRequestState, paymentTotals, type ClientDepositView, type ClientPayments, type DepositPaymentView, type DepositRequestView } from "@omnitwin/types";
import { ApiError } from "../../api/client.js";
import { getShareDeposit, startShareDepositCheckout } from "../../api/deposits.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { useLatestRequest } from "../../hooks/use-latest-request.js";
import { useReadOnReturn } from "../../hooks/use-read-on-return.js";
import { acceptedWords, documentMoney, venueLongDate, type StandingAcceptance } from "./proposal-document-format.js";
import { keepDepositReturnToken } from "./deposit-return.js";
import type { CardStands } from "./standing-words.js";

// ---------------------------------------------------------------------------
// The client's deposit (Plan 19 L5), below their accepted proposal. The venue
// asks for it; the client pays on Stripe's own page, opened by the API, so no
// card detail ever reaches this page. While Venviewer is in Stripe's test
// mode the page says so plainly: nothing real is taken. Where it stands is
// said from what Stripe has reported, including a declined card, a refund and
// a payment still settling. Back from Stripe, the page reads the deposit
// again a few times, since Stripe's confirmation can arrive a moment after
// the client does. It waits only for a page this request had opened: a tab
// keeps the address it came back to, and may show a deposit asked for since.
// A request the API says has changed is never offered for
// payment as it was: until the deposit has been read again, its old amount and
// its Pay button are gone, and the page says so. "Nothing was charged" is said
// of this press alone: the client may have paid in another tab. A browser that
// brings the page back from its own memory, just as it left for Stripe, finds
// the deposit read again and Pay working.
//
// A deposit can also be paid to the venue itself, by bank transfer say. Those
// payments are listed beneath (ClientPayments.tsx), and what they make of the
// deposit is said here: paid, given back, or part of it on record, when the
// rest cannot be paid on this page. Once the event is off nothing more is asked
// for, so a deposit that was neither paid nor on its way is not shown at all.
// ---------------------------------------------------------------------------

/** How the client came back from Stripe's page, if they did. */
export type DepositReturn = "returned" | "left" | null;

const CONFIRMATION_READS = 6;
const CONFIRMATION_GAP_MS = 2_500;

/** The attempt that speaks for the request now: the newest. */
function latestAttempt(request: DepositRequestView): DepositPaymentView | null {
  return request.payments[0] ?? null;
}

/** What the deposit asks for: "A deposit of £625.00, 25% of the £2,500.00 you accepted in version 1." One that the
 *  venue recorded as accepted says so. */
export function depositAskWords(request: DepositRequestView, acceptance: StandingAcceptance | null): string {
  const amount = documentMoney(request.amountMinor, request.currency);
  const total = documentMoney(request.quoteTotalMinor, request.currency);
  const share = request.basis === "percent" && request.percentBasisPoints !== null
    ? `${(request.percentBasisPoints / 100).toLocaleString("en-GB", { maximumFractionDigits: 2 })}% of the ${total}`
    : `against the ${total}`;
  return `A deposit of ${amount}, ${share} ${acceptedWords(acceptance, request.proposalVersion) ?? "quoted"} in version ${String(request.proposalVersion)}.`;
}

/** Where it stands by what the venue wrote down itself; null while Stripe's attempts alone say it. */
function recordedStandingWords(request: DepositRequestView, records: ClientPayments | null): string | null {
  const amount = documentMoney(request.amountMinor, request.currency);
  const against = (records?.payments ?? []).filter((payment) => payment.depositRequestId === request.id);
  const { heldMinor, givenBackMinor } = paymentTotals(against.map(({ direction, amountMinor, correctedOn }) => ({ direction, amountMinor, takenBack: correctedOn !== null })));
  if (request.state === "requested") {
    if (heldMinor <= 0) return null;
    const back = request.payments.some((payment) => payment.state === "refunded") ? `Your card payment of ${amount} has been refunded. ` : "";
    return `${back}The venue has ${documentMoney(heldMinor, request.currency)} of this deposit on record, so the ${documentMoney(request.amountMinor - heldMinor, request.currency)} still to pay cannot be paid on this page. Please ask the venue team how to pay it.`;
  }
  if (request.state === depositRequestState(request.cancelledAt !== null, request.payments)) return null;
  switch (request.state) {
    case "paid": return `${amount} paid. The venue has it on record.`;
    case "partially_refunded": return `${amount} paid. ${givenBackMinor > 0 ? documentMoney(givenBackMinor, request.currency) : "Part"} of it has been given back.`;
    case "refunded": return `Your ${amount} deposit has been given back.`;
    default: return null;
  }
}

/** Where it stands, in the client's words, and whether they can pay now. */
export function depositStandingWords(request: DepositRequestView, records: ClientPayments | null = null): { readonly words: string | null; readonly payable: boolean } {
  const recorded = recordedStandingWords(request, records);
  if (recorded !== null) return { words: recorded, payable: false };
  const amount = documentMoney(request.amountMinor, request.currency);
  const attempt = latestAttempt(request);
  switch (request.state) {
    case "paid": {
      const on = venueLongDate(attempt?.paidAt ?? null);
      return { words: on === null ? `${amount} paid.` : `${amount} paid on ${on}.`, payable: false };
    }
    case "partially_refunded": {
      const refunded = documentMoney(attempt?.amountRefundedMinor ?? 0, request.currency);
      return { words: `${amount} paid. ${refunded} of it has been refunded.`, payable: false };
    }
    case "refunded":
      return { words: `Your ${amount} deposit has been refunded.`, payable: false };
    case "processing":
      return { words: `Your bank payment of ${amount} is on its way. Bank payments take a few working days to confirm; this page shows it once Stripe has.`, payable: false };
    case "mismatch":
      return { words: "Stripe reported a payment that does not match this deposit. The venue team will be in touch.", payable: false };
    case "cancelled":
      return { words: "The venue team has withdrawn this deposit request.", payable: false };
    case "requested":
      break;
  }
  switch (attempt?.state) {
    case "declined":
      return { words: `Your last attempt did not go through${attempt.failureMessage === null ? "." : `: ${attempt.failureMessage}`} You can try again.`, payable: true };
    case "failed":
      return { words: "Your bank payment did not go through. You can pay again.", payable: true };
    case "expired":
      return { words: "The payment page closed before a payment was made. You can open it again.", payable: true };
    // Asked for still, since the venue holds part of it itself: its records, which say how much, could not be read.
    case "refunded":
      return { words: `Your card payment of ${amount} has been refunded. Please ask the venue team what is still to pay.`, payable: false };
    default:
      return { words: null, payable: true };
  }
}

/** What a refused payment page says of the request on screen: that it is no
 *  longer the one in force, that it is paid or being paid, that the venue has
 *  written down money towards it, or nothing. */
type Outdated = "changed" | "settling" | "recorded";

function outdatedBy(error: unknown): Outdated | null {
  if (!(error instanceof ApiError)) return null;
  if (error.code === "DEPOSIT_REQUEST_CHANGED" || error.status === 404) return "changed";
  if (error.code === "DEPOSIT_RECORDED") return "recorded";
  return error.code === "DEPOSIT_SETTLING" ? "settling" : null;
}

const WITHDRAWN = "The venue team has withdrawn this deposit request. Nothing was charged when you pressed Pay.";
/** The link no longer shows a deposit (it expired, say): the request itself may still stand. */
const NOT_HERE = "This deposit can no longer be paid on this page. Nothing was charged when you pressed Pay. Please contact the venue team.";

const OUTDATED_WORDS: Readonly<Record<Outdated, { readonly shown: string; readonly unread: string }>> = {
  changed: {
    shown: "This deposit request changed while the page was open. It is shown as it now stands.",
    unread: "This deposit request changed while the page was open, and it could not be read again just now. Check again to see it as it stands. Nothing was charged when you pressed Pay.",
  },
  settling: {
    shown: "This deposit has been paid, or is being paid.",
    unread: "This deposit has been paid, or is being paid. Where it stands could not be read just now.",
  },
  recorded: {
    shown: "The venue wrote down a payment towards this deposit while the page was open. It is shown as it now stands. Nothing was charged when you pressed Pay.",
    unread: "The venue has written down a payment towards this deposit, and it could not be read again just now. Check again to see it as it stands. Nothing was charged when you pressed Pay.",
  },
};

function checkoutFailureWords(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "PAYMENT_PROVIDER_UNAVAILABLE" || error.code === "DEPOSIT_AMOUNT_MISMATCH") return error.message;
    if (error.code === "RATE_LIMITED") return "Stripe's payment page was not opened, and nothing was charged: too many tries were made from your connection in the last hour. Please try again later, or contact the venue team.";
  }
  return "Stripe's payment page could not be opened. Nothing was charged. Please try again.";
}

/** Takes the way the client last came back out of this page's address, as they press Pay again: Back must not repeat it. */
function forgetDepositReturn(): void {
  try {
    const here = new URL(window.location.href);
    here.searchParams.delete("deposit");
    window.history.replaceState(window.history.state, "", here);
  } catch {
    // The browser refused: they go on to Stripe all the same.
  }
}

type Load =
  | { readonly kind: "loading" }
  | { readonly kind: "error" }
  | { readonly kind: "ready"; readonly view: ClientDepositView | null };

export function ClientDeposit({ token, returned, acceptance = null, records = null, agreed = false, onRead, onCard }: {
  readonly token: string;
  readonly returned: DepositReturn;
  /** The acceptance the page shows; without it the deposit does not say who accepted. */
  readonly acceptance?: StandingAcceptance | null;
  /** What the venue wrote down itself; null while there is nothing, or it could not be read. */
  readonly records?: ClientPayments | null;
  /** Payments were agreed, so the page says what is due and since when: that is read again as they come back to it. */
  readonly agreed?: boolean;
  /** Reads those payments again, whenever the deposit is read again. */
  readonly onRead?: () => Promise<unknown>;
  /** Told what can be paid by card here, or that a payment is spoken of here, for whatever says above how to pay. */
  readonly onCard?: (card: CardStands) => void;
}): ReactElement | null {
  const headingId = useId();
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [opening, setOpening] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // The request on screen is known not to be the one in force, and the one
  // that is has not been read yet.
  const [outdated, setOutdated] = useState<Outdated | null>(null);
  const [checking, setChecking] = useState(false);
  const [checks, setChecks] = useState(0);
  // They have pressed Pay again since they came back as `returned` says.
  const [leftSince, setLeftSince] = useState(false);
  const reads = useLatestRequest();
  const replacedRef = useRef<HTMLParagraphElement | null>(null);

  const readDeposit = useCallback((): Promise<boolean> => {
    const owns = reads.begin();
    return getShareDeposit(token).then(
      (view) => { if (owns()) { setLoad({ kind: "ready", view }); setOutdated(null); } return true; },
      () => { if (owns()) setLoad((current) => current.kind === "ready" ? current : { kind: "error" }); return false; },
    );
  }, [reads, token]);
  /** Reads the deposit as it now stands, and answers whether it could. The
   *  venue's own records are read beside it, and never waited for. */
  const read = useCallback((): Promise<boolean> => {
    void onRead?.();
    return readDeposit();
  }, [readDeposit, onRead]);

  useEffect(() => { void readDeposit(); }, [readDeposit]);
  useEffect(() => {
    const back = (event: PageTransitionEvent): void => {
      if (!event.persisted) return;
      setOpening(false);
      void read();
    };
    window.addEventListener("pageshow", back);
    return () => { window.removeEventListener("pageshow", back); };
  }, [read]);
  // Not under a press, nor where the page has just said that this deposit changed: each of those reads it again itself.
  // What the venue has on record, and where to pay it, holds by its last reading alone: that is read whatever stands here.
  const readBack = useCallback((): void => {
    if (!opening && outdated === null) void read();
    else void onRead?.();
  }, [onRead, opening, outdated, read]);
  useReadOnReturn(readBack, agreed);

  const request = load.kind === "ready" ? load.view?.request ?? null : null;
  // They came back from a page of this request's: every page opened for it is
  // on record as an attempt before its address is given out.
  const attempt = request === null ? null : latestAttempt(request);
  const cameBack = attempt === null || leftSince ? null : returned;
  // Back from Stripe with nothing reported yet: Stripe's confirmation is on
  // its way, so the deposit is read again, a few times, then left to the client.
  const awaiting = cameBack === "returned" && request?.state === "requested" && attempt?.state === "open";
  useEffect(() => {
    if (!awaiting || checks >= CONFIRMATION_READS) return;
    const timer = window.setTimeout(() => { setChecks((n) => n + 1); void read(); }, CONFIRMATION_GAP_MS);
    return () => { window.clearTimeout(timer); };
  }, [awaiting, checks, read]);

  // Nothing more is asked for once the event that the payments were agreed for is off (standing-words.ts).
  const off = records?.schedule?.goingAhead === false;
  const payable = request !== null && load.kind === "ready" && load.view?.payable === true && outdated === null && depositStandingWords(request, records).payable;
  const card = request === null ? "none" : awaiting || request.state === "processing" || request.state === "mismatch" ? "said" : payable ? request.amountMinor : "none";
  useEffect(() => { onCard?.(card === "none" ? null : card === "said" ? "said below" : { payableMinor: card }); }, [card, onCard]);

  // The Pay button that was pressed is gone: the sentence in its place takes the focus.
  const replaced = !opening && ((outdated !== null) || (failure !== null && load.kind === "ready" && request === null));
  useEffect(() => { if (replaced) replacedRef.current?.focus(); }, [replaced]);

  if (load.kind === "loading") return <p className="pd-settle__loading"><ActivityStatus>Checking for a deposit…</ActivityStatus></p>;
  if (load.kind === "error") {
    return (
      <section className="pd-decision pd-settle" data-register="forest" aria-labelledby={headingId}>
        <h2 id={headingId}>Your deposit</h2>
        <p role="alert" className="pd-decision__error">The deposit could not be loaded.</p>
        <div className="pd-actions">
          <button type="button" className="pd-quiet" onClick={() => { setLoad({ kind: "loading" }); void read(); }}>Try again</button>
        </div>
      </section>
    );
  }
  if (load.view === null || request === null) {
    // Asked for nothing, there is nothing to say; gone as they pressed Pay, there is.
    if (failure === null) return null;
    return (
      <section className="pd-decision pd-settle" data-register="forest" aria-labelledby={headingId} data-testid="client-deposit">
        <h2 id={headingId}>Your deposit</h2>
        <p ref={replacedRef} tabIndex={-1} role="alert" className="pd-decision__outcome">{load.view === null ? NOT_HERE : WITHDRAWN}</p>
      </section>
    );
  }

  const mode = load.view.mode;
  const found = depositStandingWords(request, records);
  // Read only once the link can no longer pay (withdrawn, or the proposal archived), and once the event is off.
  const standing = { ...found, payable: found.payable && load.view.payable && !off };
  const amount = documentMoney(request.amountMinor, request.currency);

  const pay = (): void => {
    if (opening) return;
    setOpening(true);
    setFailure(null);
    // The earlier return is over from here, whether or not an answer comes: a
    // page opened for a press whose answer was lost is not one they came back from.
    if (returned !== null) {
      setLeftSince(true);
      forgetDepositReturn();
    }
    startShareDepositCheckout(token, request.id).then(
      (url) => {
        // Stripe is given an address without the token; this tab keeps it to come back.
        keepDepositReturnToken(token);
        window.location.assign(url);
      },
      async (error: unknown) => {
        // Said once the deposit has been read again, so the words are never
        // about a request the page is not showing.
        const why = outdatedBy(error);
        if (why !== null) setOutdated(why);
        const shown = await read();
        setFailure(why === null ? checkoutFailureWords(error) : shown ? OUTDATED_WORDS[why].shown : null);
        setOpening(false);
      },
    );
  };

  if (outdated !== null && !opening) {
    const checkAgain = (): void => {
      if (checking) return;
      setChecking(true);
      void read()
        .then((shown) => { if (shown) setFailure(OUTDATED_WORDS[outdated].shown); })
        .finally(() => { setChecking(false); });
    };
    return (
      <section className="pd-decision pd-settle" data-register="forest" aria-labelledby={headingId} data-testid="client-deposit">
        <h2 id={headingId}>Your deposit</h2>
        <p ref={replacedRef} tabIndex={-1} role="alert" className="pd-decision__error pd-settle__replaced">{OUTDATED_WORDS[outdated].unread}</p>
        <div className="pd-actions">
          <button type="button" className="pd-quiet" onClick={checkAgain} aria-disabled={checking} aria-busy={checking} data-testid="deposit-check-again">
            {checking && <ActivityIndicator size={18} />}
            {checking ? "Checking…" : "Check again"}
          </button>
        </div>
      </section>
    );
  }

  // Neither paid nor on its way, and nothing to tell somebody who has just pressed Pay: there is no deposit of theirs to speak of any more.
  if (off && (request.state === "requested" || request.state === "cancelled") && !awaiting && !opening && outdated === null && failure === null) return null;

  return (
    <section className="pd-decision pd-settle" data-register="forest" aria-labelledby={headingId} data-testid="client-deposit">
      <h2 id={headingId}>Your deposit</h2>
      <p className="pd-decision__what">{depositAskWords(request, acceptance)}</p>
      {standing.words !== null && <p className="pd-decision__notice" data-state={request.state} data-testid="deposit-standing">{standing.words}</p>}
      {awaiting && checks < CONFIRMATION_READS && <ActivityStatus>Waiting for Stripe to confirm your payment…</ActivityStatus>}
      {awaiting && checks >= CONFIRMATION_READS && (
        <p className="pd-decision__hint" role="status">
          Stripe has not confirmed a payment yet. If you paid, it will show here shortly.{" "}
          <button type="button" className="pd-link" onClick={() => { setChecks(0); void read(); }}>Check again</button>
        </p>
      )}
      {cameBack === "left" && standing.payable && <p className="pd-decision__hint" role="status">You left Stripe's page before paying. Nothing was charged.</p>}
      {standing.payable && !awaiting && (
        <div className="pd-actions">
          <button type="button" className="pd-button" onClick={pay} disabled={opening} aria-busy={opening} data-testid="pay-deposit">
            {opening && <ActivityIndicator size={18} />}
            {opening ? "Opening Stripe…" : `Pay ${amount}`}
          </button>
        </div>
      )}
      {standing.payable && (
        <p className="pd-decision__consequence">
          You pay on Stripe's secure page and come back here. Paying the deposit does not confirm the booking; the venue team does that.
        </p>
      )}
      {mode === "test" && (
        <p className="pd-settle__test" data-testid="deposit-test-mode">
          Test mode: this is a rehearsal of the payment. Stripe takes no real money, and a real card is never charged.
        </p>
      )}
      {failure !== null && <p role="alert" className="pd-decision__error">{failure}</p>}
    </section>
  );
}
