import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactElement } from "react";
import { depositDue, type ClientLetters, type DepositDue, type DepositRequestView, type LetterClient, type PaymentWritten, type ProposalPayments } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { cancelProposalDeposit, getProposalDeposit, requestProposalDeposit, type AskedDeposit, type DepositAndLetters } from "../../../api/deposits.js";
import { getProposalPayments } from "../../../api/payments.js";
import type { DeskProposal } from "../../../api/proposals.js";
import { useFigureFault } from "../../../hooks/use-figure-fault.js";
import { formatMinorAsCurrency, parsePoundsToMinor, poundsRefusal } from "../../../lib/money-input.js";
import { useLatestRequest } from "../../../hooks/use-latest-request.js";
import { saveMayHaveLanded } from "../../../lib/may-have-landed.js";
import { ActivityIndicator, ActivityStatus } from "../../shared/Activity.js";
import { WATCH_AGAIN_MS } from "../enquiries/use-watched-read.js";
import { OutOfDate } from "./OutOfDate.js";
import { withPayment } from "./payment-format.js";
import { clientLetterSaid } from "./proposal-email-said.js";
import { RecordedPayments, type PaymentsLoad } from "./RecordedPayments.js";
import { notReadWords, useAfterLimit, type ReadFailure } from "./use-after-limit.js";
import {
  depositAskedWords, depositStanding, depositStandingWords, depositWithdrawable, earlierNeedsSight, earlierRequestWords, heldOnWithdrawnWords, pageLeftOpen, pageLeftOpenWords,
  pageUnreported, parsePercentToBasisPoints, previewPercent,
} from "./deposit-format.js";

// ---------------------------------------------------------------------------
// The deposit, on an accepted proposal (Plan 19 L5): ask for an amount or a
// percentage of the accepted quote, see where it stands as Stripe reports it
// (declined, paid, refunded, still settling), and withdraw it while unpaid.
// Stripe test mode: the panel says so, every time. Paying confirms nothing in
// the Diary; the booking stays the venue's own decision. Once the proposal is
// archived from acceptance, what is on record shows read only, as the
// client's link shows it.
//
// The press that asks also emails the client, unless it is the one that says it
// does not; whom, the button says before it. What became of that letter is said
// with the request, and read again while it is on its way.
//
// The answer to asking, or to withdrawing, is the record itself and shows at
// once, whether or not the deposit can be read again after it. What a
// withdrawal left behind (a payment page Stripe may still take money on, a
// payment made in the same moment) stays said after the request has moved to
// the earlier ones. A press whose answer was lost is never called unsaved:
// the deposit is read again, and says.
//
// Beneath it stand the payments the venue took itself (RecordedPayments.tsx).
// They have a read of their own, so neither hides the other when it fails,
// and where a deposit stands is said from both.
// ---------------------------------------------------------------------------

type Load =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly failure: ReadFailure }
  | {
    readonly kind: "ready"; readonly view: DepositAndLetters; readonly read: number;
    /** When it was read, to tell a payment page that has had its hour. */
    readonly at: number;
    /** How the read after it failed, where it did: this is what was read before. */
    readonly stale: ReadFailure | null;
  };

/** What withdrawing a request left to say: the page Stripe closed, or the API's words when one may be open or was paid. */
interface Withdrawn {
  readonly requestId: string;
  readonly words: string | null;
}

/** The withdrawal is kept all the same when the API answers with one of these. */
const WITHDRAWN_CODES: readonly string[] = ["DEPOSIT_PAID_AS_WITHDRAWN", "PAYMENT_PROVIDER_UNAVAILABLE"];

function refusalWords(error: unknown): string {
  if (error instanceof ApiError && error.message !== "") return error.message;
  return "That did not save. Please try again.";
}

/** The view with one request as its own answer gave it: in its place, or first when it is new, with its letter. */
function withRequest(view: DepositAndLetters, { letter, ...made }: AskedDeposit): DepositAndLetters {
  const known = view.requests.some((request) => request.id === made.id);
  const letters = view.letters === undefined || letter === undefined || letter === null ? view.letters : { ...view.letters, sent: [letter, ...view.letters.sent] };
  return { ...view, letters, requests: known ? view.requests.map((request) => request.id === made.id ? made : request) : [made, ...view.requests] };
}

/**
 * `readKey`: a change reads the deposit again, keeping what is on screen
 * meanwhile. `waits`: nothing is asked for yet. `onDue`: told after each read what is due on the deposit, with
 * the `readKey` that read was asked under, so an older read can be told apart.
 * `recordPayment`: opened to write a payment down, so its form opens as soon
 * as it can be filled in.
 */
export function DepositPanel({ proposal, readOnly = false, readKey = 0, waits = false, onDue, recordPayment = false, onRecordPaymentOpened, onPaymentsChanged }: {
  readonly proposal: DeskProposal;
  readonly readOnly?: boolean;
  readonly readKey?: number;
  readonly waits?: boolean;
  readonly onDue?: (due: DepositDue | null, read: number) => void;
  readonly recordPayment?: boolean;
  readonly onRecordPaymentOpened?: () => void;
  readonly onPaymentsChanged?: () => void;
}): ReactElement {
  const headingId = useId();
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const reads = useLatestRequest();
  const keyRef = useRef(readKey);
  useEffect(() => { keyRef.current = readKey; }, [readKey]);

  const [withdrawn, setWithdrawn] = useState<Withdrawn | null>(null);
  const [payments, setPayments] = useState<PaymentsLoad>({ kind: "loading" });
  const paymentReads = useLatestRequest();

  const [again, setAgain] = useState(0);
  const limit = useAfterLimit(() => { setAgain((count) => count + 1); });
  const [paymentsAgain, setPaymentsAgain] = useState(0);
  const paymentsLimit = useAfterLimit(() => { setPaymentsAgain((count) => count + 1); });
  const read = useCallback((): Promise<void> => {
    const owns = reads.begin();
    const key = keyRef.current;
    limit.setsOut();
    return getProposalDeposit(proposal.id).then(
      (view) => { if (owns()) setLoad({ kind: "ready", view, read: key, at: Date.now(), stale: null }); },
      (error: unknown) => {
        if (!owns()) return;
        const failure = limit.failed(error);
        setLoad((current) => current.kind === "ready" ? { ...current, stale: failure } : { kind: "error", failure });
      },
    );
  }, [proposal.id, reads, limit]);
  const readPayments = useCallback((): Promise<void> => {
    const owns = paymentReads.begin();
    paymentsLimit.setsOut();
    return getProposalPayments(proposal.id).then(
      (view) => { if (owns()) setPayments({ kind: "ready", view, stale: false }); },
      (error: unknown) => {
        if (!owns()) return;
        const failure = paymentsLimit.failed(error);
        setPayments((current) => current.kind === "ready" ? { ...current, stale: true, failure } : { kind: "error", failure });
      },
    );
  }, [proposal.id, paymentReads, paymentsLimit]);
  useEffect(() => { if (!waits) void read(); }, [read, readKey, waits, again]);
  useEffect(() => { if (!waits) void readPayments(); }, [readPayments, readKey, waits, paymentsAgain]);
  // The answer to a press is the record itself: it shows at once, and what it
  // makes of the deposit with it, whether or not either can be read again.
  const changedRef = useRef(onPaymentsChanged);
  useEffect(() => { changedRef.current = onPaymentsChanged; }, [onPaymentsChanged]);
  const paymentEnded = useCallback((written: PaymentWritten | null): void => {
    if (written !== null) {
      setPayments((current) => current.kind === "ready" ? { ...current, view: withPayment(current.view, written.payment) } : current);
    }
    void read();
    void readPayments();
    changedRef.current?.();
  }, [read, readPayments]);
  const records = payments.kind === "ready" ? payments.view : null;
  // A colleague may have asked for a deposit since this page was read: money for it is not taken for other money.
  const formOpened = useCallback((): void => { void read(); void readPayments(); }, [read, readPayments]);
  const kept = useCallback((made: AskedDeposit): void => {
    setLoad((current) => current.kind === "ready" ? { ...current, view: withRequest(current.view, made) } : current);
    void read();
  }, [read]);
  useEffect(() => {
    if (load.kind !== "ready" || onDue === undefined) return;
    const inForce = load.view.requests.find((request) => request.cancelledAt === null) ?? null;
    onDue(inForce === null ? null : depositDue({ state: depositStanding(inForce, records), cancelledAt: null }), load.read);
  }, [load, records, onDue]);

  // A letter on its way has gone, or not, by the time it is asked about again.
  useEffect(() => {
    if (load.kind !== "ready" || load.stale !== null || load.view.letters?.sent.some(({ email }) => email.state === "going") !== true) return;
    const timer = window.setTimeout(() => { void read(); }, WATCH_AGAIN_MS);
    return () => { window.clearTimeout(timer); };
  }, [load, read]);

  // The form waits for the deposit too. Where that cannot be read, the wish to
  // open it is let go, or the next look at this proposal would open it unasked.
  const unread = load.kind === "error";
  useEffect(() => { if (recordPayment && unread) onRecordPaymentOpened?.(); }, [recordPayment, unread, onRecordPaymentOpened]);

  return (
    <>
      {/* Focus can be put here (the next step's way on), so a reader lands on it. */}
      <section className="enq-section pr-deposit" aria-labelledby={headingId} data-testid="deposit-panel" tabIndex={-1}>
        <h3 id={headingId}>Deposit</h3>
        {load.kind === "loading" && <ActivityStatus>Reading the deposit…</ActivityStatus>}
        {load.kind === "error" && (
          <>
            <p className="enq-confirm__error" role="alert">{notReadWords(load.failure, "The deposit could not be read.")}</p>
            <div className="enq-actions"><button type="button" className="enq-quiet" onClick={() => { setLoad({ kind: "loading" }); void read(); }}>Try again</button></div>
          </>
        )}
        {load.kind === "ready" && load.stale !== null && <OutOfDate what="The deposit" failure={load.stale} onRead={read} />}
        {load.kind === "ready" && (
          <DepositBody proposal={proposal} view={load.view} records={records} at={load.at} stale={load.stale !== null} readOnly={readOnly} withdrawn={withdrawn}
            onKept={kept} onWithdrawn={setWithdrawn} onUnheard={read} />
        )}
      </section>
      <RecordedPayments proposal={proposal} load={payments} requests={load.kind === "ready" ? load.view.requests : null}
        onRead={readPayments} onOpened={formOpened} onWritten={paymentEnded} openForm={recordPayment} onFormOpened={onRecordPaymentOpened} />
    </>
  );
}

interface Presses {
  /** A request as its own answer gave it: shown at once, then read again. */
  readonly onKept: (made: AskedDeposit) => void;
  readonly onWithdrawn: (left: Withdrawn | null) => void;
  /** Reads the deposit again; settles when that read has ended. */
  readonly onUnheard: () => Promise<void>;
}

function DepositBody({ proposal, view, records, at, stale, readOnly, withdrawn, ...presses }: Presses & {
  readonly proposal: DeskProposal;
  readonly view: DepositAndLetters;
  /** What the venue wrote down itself; null while it could not be read. */
  readonly records: ProposalPayments | null;
  readonly at: number;
  readonly stale: boolean;
  readonly readOnly: boolean;
  readonly withdrawn: Withdrawn | null;
}): ReactElement {
  const inForce = view.requests.find((request) => request.cancelledAt === null) ?? null;
  const earlier = view.requests.filter((request) => request !== inForce);
  if (readOnly) {
    // What is on record, and nothing to ask or withdraw.
    return (
      <>
        {inForce !== null && <InForce key={inForce.id} proposal={proposal} request={inForce} letters={view.letters} records={records} at={at} stale={stale} readOnly {...presses} />}
        {view.requests.length === 0 && <p className="enq-next__hint" data-testid="deposit-none">No deposit was asked for.</p>}
        <Earlier requests={earlier} records={records} at={at} withdrawn={withdrawn} open={inForce === null} />
      </>
    );
  }
  if (view.availability === "off") {
    // Records stay readable when deposits are switched off; only asking stops.
    return (
      <>
        {inForce !== null && <InForce key={inForce.id} proposal={proposal} request={inForce} letters={view.letters} records={records} at={at} stale={stale} readOnly={false} {...presses} />}
        <p className="enq-next__hint">
          {inForce === null
            ? "Deposits are not set up for this venue. Once its Stripe account is connected, you ask for one here."
            : "Deposits are switched off for this venue just now, so no new one can be asked for."}
        </p>
        <Earlier requests={earlier} records={records} at={at} withdrawn={withdrawn} />
      </>
    );
  }
  const held = heldOnWithdrawnWords(earlier, records, inForce !== null);
  return (
    <>
      {held !== null && <p className="pr-deposit__asked" data-testid="deposit-held-on-withdrawn">{held}</p>}
      {inForce === null
        ? held === null && <AskForDeposit proposal={proposal} client={view.letters?.client} stale={stale} onKept={presses.onKept} onUnheard={presses.onUnheard} />
        : <InForce key={inForce.id} proposal={proposal} request={inForce} letters={view.letters} records={records} at={at} stale={stale} readOnly={false} {...presses} />}
      <Earlier requests={earlier} records={records} at={at} withdrawn={withdrawn} />
      {view.availability === "test" && (
        <p className="enq-next__hint pr-deposit__test" data-testid="deposit-test-mode">Stripe test mode: no real money moves. Paying does not confirm the booking in the Diary.</p>
      )}
    </>
  );
}

function percentRefusal(): string {
  return "Enter a percentage of the quote, like 25 or 12.5.";
}

function amountRefusal(typed: string): string {
  return poundsRefusal(typed, "Enter the deposit in pounds, like 500 or 1,250.50.");
}

function AskForDeposit({ proposal, client, stale, onKept, onUnheard }: Pick<Presses, "onKept" | "onUnheard"> & {
  readonly proposal: DeskProposal;
  /** Whom asking emails; undefined where the API is from before it emailed anybody. */
  readonly client: LetterClient | undefined;
  readonly stale: boolean;
}): ReactElement {
  const basisName = useId();
  const valueId = useId();
  const [basis, setBasis] = useState<"percent" | "amount">("percent");
  const [value, setValue] = useState("");
  /** The press that is out: with an email, or without. */
  const [asking, setAsking] = useState<"email" | "no email" | null>(null);
  const working = asking !== null;
  const [failure, setFailure] = useState<string | null>(null);
  // A press nobody answered, and the deposit read again since: a request that
  // was kept has taken this form's place, so here there is none on record.
  const [unheard, setUnheard] = useState(false);
  const figure = useFigureFault(value, basis === "percent" ? parsePercentToBasisPoints : parsePoundsToMinor, basis === "percent" ? percentRefusal : amountRefusal);
  const total = proposal.latestTotalMinor;
  const currency = proposal.latestCurrency ?? "GBP";
  const version = proposal.sentVersion;
  if (total === null || version === null || total <= 0) {
    return <p className="enq-next__hint">The accepted version has no quote to take a deposit from.</p>;
  }

  const points = basis === "percent" ? parsePercentToBasisPoints(value) : null;
  const amountMinor = basis === "percent" ? points === null ? null : previewPercent(total, points) : parsePoundsToMinor(value);
  const tooMuch = amountMinor !== null && amountMinor > total;
  const ready = amountMinor !== null && amountMinor > 0 && !tooMuch;

  const emailTo = client?.to ?? null;
  const ask = (to: string | null): void => {
    if (amountMinor === null) figure.refuse();
    if (amountMinor === null || !ready || working) return;
    setAsking(to === null ? "no email" : "email");
    setFailure(null);
    setUnheard(false);
    const asked = to === null ? { version } : { version, emailTo: to };
    const input = basis === "percent" && points !== null
      ? { basis: "percent" as const, percentBasisPoints: points, ...asked }
      : { basis: "amount" as const, amountMinor: amountMinor, ...asked };
    requestProposalDeposit(proposal.id, input).then(
      (made) => { setAsking(null); setValue(""); onKept(made); },
      async (error: unknown) => {
        // An answer all the same: Stripe gave the API none, and nothing was asked for.
        const refused = !saveMayHaveLanded(error) || (error instanceof ApiError && error.code === "PAYMENT_PROVIDER_UNAVAILABLE");
        if (refused) setFailure(refusalWords(error));
        await onUnheard();
        if (!refused) setUnheard(true);
        setAsking(null);
      },
    );
  };
  const press = (event: FormEvent): void => { event.preventDefault(); ask(emailTo); };
  const asks = ready ? `Ask for ${formatMinorAsCurrency(amountMinor, currency)}` : "Ask for a deposit";

  return (
    <form onSubmit={press} noValidate data-testid="deposit-ask">
      <fieldset className="pr-deposit__basis">
        <legend className="vv-sr-only">Ask for</legend>
        <label><input type="radio" name={basisName} checked={basis === "percent"} onChange={() => { setBasis("percent"); setValue(""); }} /> A percentage of the quote</label>
        <label><input type="radio" name={basisName} checked={basis === "amount"} onChange={() => { setBasis("amount"); setValue(""); }} /> An amount</label>
      </fieldset>
      <label className="pr-field" htmlFor={valueId}>
        {basis === "percent" ? "Percentage" : "Amount in pounds"}
        <input id={valueId} inputMode="decimal" autoComplete="off" value={value} placeholder={basis === "percent" ? "25" : "500.00"}
          onBlur={figure.leave} onChange={(event) => { setValue(event.target.value); }} data-testid="deposit-value"
          aria-invalid={tooMuch || figure.fault !== null} aria-describedby={figure.fault === null ? undefined : figure.faultId} />
      </label>
      {figure.fault !== null && <p className="enq-confirm__error" id={figure.faultId} role="alert" data-testid="deposit-value-fault">{figure.fault}</p>}
      <p className="enq-next__hint" role="status">
        {amountMinor === null
          ? `Of version ${String(version)}'s ${formatMinorAsCurrency(total, currency)}, the quote the client accepted.`
          : tooMuch
            ? `More than the ${formatMinorAsCurrency(total, currency)} accepted.`
            : `Comes to ${formatMinorAsCurrency(amountMinor, currency)} of the ${formatMinorAsCurrency(total, currency)} accepted in version ${String(version)}.`}
      </p>
      <div className="enq-actions">
        <button type="submit" className="enq-cta" disabled={!ready || working} aria-busy={working} data-testid="deposit-ask-button">
          {asking !== null && (asking === "email") === (emailTo !== null) && <ActivityIndicator size={18} />}
          {asking !== null && (asking === "email") === (emailTo !== null) ? "Asking…" : emailTo === null ? asks : `${asks} and email ${client?.name ?? emailTo}`}
        </button>
        {emailTo !== null && (
          <button type="button" className="enq-quiet" onClick={() => { ask(null); }} disabled={!ready || working} aria-busy={asking === "no email"} data-testid="deposit-ask-quietly">
            {asking === "no email" && <ActivityIndicator size={18} />}
            {asking === "no email" ? "Asking…" : "Ask without an email"}
          </button>
        )}
      </div>
      <p className="enq-next__hint" data-testid="deposit-ask-hint">
        {emailTo === null ? `The client sees it on their link and pays on Stripe's page. ${client?.why ?? "Nothing is emailed."}`
          : `The email goes to ${emailTo}. It says how much and what for, and has a link of its own to the proposal. Links the client already has keep working.`}
      </p>
      {failure !== null && <p className="enq-confirm__error" role="alert">{failure}</p>}
      {unheard && (
        <p className="enq-confirm__error" role="alert">
          {stale
            ? "No answer came back, so this page cannot tell whether the deposit was asked for."
            : "No answer came back, and no request is on record. Ask again if you still want one: there is never more than one at a time."}
        </p>
      )}
    </form>
  );
}

/** What became of the letter that went with a request; null where the API is from before there were any. */
function letterWords(request: DepositRequestView, letters: ClientLetters | undefined): string | null {
  if (letters === undefined) return null;
  const letter = letters.sent.find(({ about }) => about === request.id);
  if (letter === undefined) return "No email went with it.";
  return clientLetterSaid(letter, Date.now());
}

function InForce({ proposal, request, letters, records, at, stale, readOnly, onKept, onWithdrawn, onUnheard }: Presses & {
  readonly proposal: DeskProposal;
  readonly request: DepositRequestView;
  readonly letters: ClientLetters | undefined;
  readonly records: ProposalPayments | null;
  /** When the request was read. */
  readonly at: number;
  readonly stale: boolean;
  readonly readOnly: boolean;
}): ReactElement {
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // A withdrawal nobody answered, and the deposit read again since: a request
  // withdrawn has moved to the earlier ones, so this one still stands.
  const [unheard, setUnheard] = useState(false);
  const withdraw = (): void => {
    if (working) return;
    setWorking(true);
    setFailure(null);
    setUnheard(false);
    cancelProposalDeposit(proposal.id, request.id).then(
      (gone) => { setWorking(false); onWithdrawn({ requestId: request.id, words: null }); onKept(gone); },
      async (error: unknown) => {
        if (error instanceof ApiError && WITHDRAWN_CODES.includes(error.code)) {
          // Kept above this request, which leaves with the read that follows.
          setFailure(error.message);
          onWithdrawn({ requestId: request.id, words: error.message });
          await onUnheard();
        } else if (saveMayHaveLanded(error)) {
          await onUnheard();
          setUnheard(true);
        } else {
          setFailure(refusalWords(error));
          await onUnheard();
        }
        setWorking(false);
      },
    );
  };
  const withdrawable = !readOnly && depositWithdrawable(request, records);
  // The venue wrote money down, and Stripe has not said that the page the
  // client had open is closed: they could still pay on it, a second time.
  const page = pageLeftOpen(request, at, records);
  const letter = letterWords(request, letters);
  const told = letters?.sent.some(({ about, email }) => about === request.id && email.state !== "not_sent") === true;
  return (
    <div className="pr-deposit__in-force" data-state={depositStanding(request, records)}>
      <p className="pr-deposit__asked" data-testid="deposit-asked">{depositAskedWords(request)}</p>
      <p className="pr-deposit__state" data-testid="deposit-state">{depositStandingWords(request, records, readOnly, page !== null)}</p>
      {letter !== null && <p className="enq-next__hint" role="status" data-testid="deposit-letter">{letter}</p>}
      {page !== null && <p className="enq-next__hint" data-testid="deposit-page-left">{pageLeftOpenWords(page)}</p>}
      {request.payments.length > 1 && (
        <p className="enq-next__hint">{String(request.payments.length)} payment pages opened in all.</p>
      )}
      {withdrawable && (
        <div className="enq-actions">
          <button type="button" className="enq-quiet" onClick={withdraw} disabled={working} aria-busy={working} data-testid="deposit-withdraw">
            {working && <ActivityIndicator size={18} />}
            {working ? "Withdrawing…" : "Withdraw the request"}
          </button>
        </div>
      )}
      {withdrawable && <p className="enq-next__hint">Withdrawing closes any payment page the client has open.{told ? " Nothing is emailed to say so." : ""} You can then ask again.</p>}
      {failure !== null && <p className="enq-confirm__error" role="alert">{failure}</p>}
      {unheard && (
        <p className="enq-confirm__error" role="alert">
          {stale
            ? "No answer came back, so this page cannot tell whether the request was withdrawn."
            : "No answer came back, and the request still stands. Withdraw it again if you still want to."}
        </p>
      )}
    </div>
  );
}

/**
 * The requests before the one in force. `open`: shown open when there is none
 * above it; one that money came in on, or still can, is always in sight.
 * What a withdrawal just made left behind is said first, until Stripe's own
 * report has settled it.
 */
function Earlier({ requests, records, at, withdrawn, open = false }: {
  readonly requests: readonly DepositRequestView[];
  readonly records: ProposalPayments | null;
  readonly at: number;
  readonly withdrawn: Withdrawn | null;
  readonly open?: boolean;
}): ReactElement | null {
  if (requests.length === 0) return null;
  const left = withdrawn === null || withdrawn.words === null ? null
    : requests.find((request) => request.id === withdrawn.requestId && request.state === "cancelled" && pageUnreported(request)) ?? null;
  return (
    <>
      {left !== null && withdrawn !== null && <p className="enq-confirm__error" role="alert" data-testid="deposit-withdrawn-left">{withdrawn.words}</p>}
      <details className="pr-deposit__earlier" open={open || requests.some((request) => earlierNeedsSight(request, at, records))}>
        <summary>Earlier requests ({String(requests.length)})</summary>
        <ul>
          {requests.map((request) => {
            // Said already above, or known to be closed: Stripe answered that it was.
            const page = request.id === withdrawn?.requestId ? null : pageLeftOpen(request, at);
            return (
              <li key={request.id}>
                {depositAskedWords(request)}. {earlierRequestWords(request, records)}{page === null ? "" : ` ${pageLeftOpenWords(page)}`}
              </li>
            );
          })}
        </ul>
      </details>
    </>
  );
}
