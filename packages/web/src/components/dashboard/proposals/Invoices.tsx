import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent, type ReactElement, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import { Link } from "react-router-dom";
import { PAY_TO_ROLES, isWorkedOut, type InvoiceFor, type NoPaper, type WorkedOut } from "@omnitwin/types";
import { getInvoice } from "../../../api/invoices.js";
import { ApiError } from "../../../api/client.js";
import type { DeskProposal } from "../../../api/proposals.js";
import { useLatestRequest } from "../../../hooks/use-latest-request.js";
import { READ_AGAIN_LIMIT_MS, readingIsOld, useReadInSight, useReadOnReturn } from "../../../hooks/use-read-on-return.js";
import { answeredWithin } from "../../../lib/device-answer.js";
import { UPDATING_WORDS, routeNotThere } from "../../../lib/older-api.js";
import { hasRole, setsContractTerms } from "../../../lib/role-capabilities.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useSecondTap } from "../../hallkeeper/second-tap.js";
import { InvoicePaper } from "../../invoice/InvoicePaper.js";
import { addressToCopy, linesToCopy, pounds } from "../../invoice/invoice-format.js";
import { ActivityStatus } from "../../shared/Activity.js";
import { notReadWords, useAfterLimit } from "./use-after-limit.js";

// ---------------------------------------------------------------------------
// The invoices of an accepted proposal (T-NNN): whom they are made out to, and
// for each agreed payment the paper, worked out, for whoever makes the invoice
// in the venue's own accounts. Nothing here issues or sends one.
//
// The rows come with the payments (ProposalPayments.invoices), so opening a
// proposal asks nothing more. An older API sends none: then there is no section,
// and whom to invoice stands by itself as it did. A paper is asked for as it is
// opened, and again as somebody comes back to the page, as something changes on
// it, and for as long as it is in sight and somebody is there. One that cannot
// be read again is put away: it could say what no longer holds. It is kept
// nowhere.
// ---------------------------------------------------------------------------

interface InvoicesProps {
  readonly proposal: DeskProposal;
  /** What can be invoiced, a new list each time it is read; null while nobody has said, and from an older API. */
  readonly invoices: readonly InvoiceFor[] | null;
  /** Another one: whom they are made out to has changed. */
  readonly billToKey: number | null;
  /** The payments and what they agree are read again. */
  readonly onReadAgain: () => void;
  /** An open paper, read again in sight, is another one: what stands round it is from before. */
  readonly onAnother: () => void;
  /** Whom to invoice, which stands here also where there is no section. */
  readonly children: ReactNode;
}

const nameOf = ({ name }: InvoiceFor): string => name ?? "The whole booking";

export function Invoices({ proposal, invoices, billToKey, onReadAgain, onAnother, children }: InvoicesProps): ReactElement {
  const headingId = useId();
  const [openPart, setOpenPart] = useState<number | null>(null);
  const buttons = useRef(new Map<number, HTMLButtonElement>());
  const { moved, around } = useSecondTap();
  const shown = invoices !== null;
  const wasShown = useRef(shown);
  useLayoutEffect(() => {
    if (wasShown.current === shown) return;
    wasShown.current = shown;
    moved();
  }, [moved, shown]);
  // Read anew, the payments can be others: what is open goes with its own, and the keyboard with it.
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (openPart === null || invoices === null || invoices.some(({ part }) => part === openPart)) return;
    setOpenPart(null);
    if (document.activeElement === document.body) headingRef.current?.focus();
  }, [invoices, openPart]);
  const close = (part: number): void => {
    moved();
    setOpenPart(null);
    buttons.current.get(part)?.focus();
  };
  return (
    <section className={shown ? "enq-section pr-inv" : undefined} aria-labelledby={shown ? headingId : undefined} data-testid={shown ? "invoices" : undefined} {...around}>
      {shown && <h3 id={headingId} ref={headingRef} tabIndex={-1}>Invoices</h3>}
      {children}
      {shown && invoices.length === 0 && <p className="pr-inv__said">The accepted version has no price, so there is nothing to invoice.</p>}
      {shown && invoices.length > 0 && (
        <>
          <p className="pr-inv__said">Your invoices get their numbers in your own accounts. Each can be read here, worked out, to copy.</p>
          <ul>
            {invoices.map((one) => {
              const { part, amountMinor } = one, isOpen = openPart === part, does = isOpen ? "Close" : "See the paper";
              return (
                <li key={part}>
                  <div className="pr-inv__row">
                    <span className="pr-inv__what">{nameOf(one)}</span>
                    <span className="pr-inv__sum">{pounds(amountMinor)}</span>
                    <button type="button" className="enq-quiet" aria-label={`${does}: ${nameOf(one)}`} ref={(button) => { if (button === null) buttons.current.delete(part); else buttons.current.set(part, button); }}
                      onClick={() => {
                        if (isOpen) close(part);
                        else { moved(); setOpenPart(part); }
                      }}>
                      {does}
                    </button>
                  </div>
                  {isOpen && <OpenInvoice key={part} proposal={proposal} invoice={one} readKey={invoices} billToKey={billToKey} moved={moved} onReadAgain={onReadAgain} onAnother={onAnother} onClose={() => { close(part); }} />}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

type Load =
  | { readonly kind: "reading" }
  | { readonly kind: "ready"; readonly next: WorkedOut | NoPaper }
  /** What was shown before is put away. */
  | { readonly kind: "missed"; readonly words: string };

/** With the fifteen seconds that an answer may take, still less than a reading holds: one slow answer does not put the paper away. */
const IN_SIGHT_EVERY_MS = 40_000;

const AGAIN = "This could not be read again just now, so it is not shown. Try again.";
const SIGNED_OUT = "Your sign-in has expired, so this is not shown. Sign in again in another tab, then press Try again.";
const FIRST = "This invoice could not be worked out just now. Try again.";

function OpenInvoice({ proposal, invoice, readKey, billToKey, moved, onReadAgain, onAnother, onClose }: Pick<InvoicesProps, "proposal" | "billToKey" | "onReadAgain" | "onAnother"> & {
  readonly invoice: InvoiceFor;
  readonly readKey: readonly InvoiceFor[];
  readonly moved: () => void;
  readonly onClose: () => void;
}): ReactElement {
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => { headingRef.current?.focus(); }, []);
  const [load, setLoad] = useState<Load>({ kind: "reading" });
  const [busy, setBusy] = useState(true);
  const [dueOn, setDueOn] = useState<string | null>(null);
  const reads = useLatestRequest();
  const [tries, setTries] = useState(0);
  const limit = useAfterLimit(() => { setTries((count) => count + 1); });
  /** The last paper that was shown, by its hash; and whether an earlier one said something else. */
  const seen = useRef<string | null>(null);
  const changed = useRef(false);
  const { part } = invoice;
  /** The answer that is shown, as it came, and when it was asked for; and whether one is being waited for. */
  const shown = useRef<{ readonly as: string | null; readonly askedAtMs: number }>({ as: null, askedAtMs: 0 });
  const waits = useRef(false);
  const another = useRef(onAnother);
  useEffect(() => { another.current = onAnother; }, [onAnother]);
  const read = useCallback(async (inSight = false): Promise<void> => {
    // One that is out already says what stands now.
    if (inSight && waits.current) return;
    const holds = (): boolean => inSight && shown.current.as !== null && !readingIsOld(shown.current.askedAtMs);
    // Read behind a paper that still holds: nothing of it is held back meanwhile.
    const behind = holds(), askedAtMs = Date.now();
    const owns = reads.begin();
    limit.setsOut();
    waits.current = true;
    if (!behind) setBusy(true);
    const show = (next: Load): void => {
      const as = next.kind === "ready" ? JSON.stringify(next.next) : null;
      const other = as !== shown.current.as;
      if (!behind || other) moved();
      if (inSight && other && as !== null) another.current();
      shown.current = { as, askedAtMs };
      waits.current = false;
      setBusy(false);
      setLoad(next);
    };
    const missed = (error: unknown): void => {
      // Once is no reason to put it away. It is read again before long, and holds no longer then.
      if (behind && holds()) { waits.current = false; return; }
      const plain = seen.current === null ? FIRST : AGAIN;
      const words = error instanceof ApiError && error.status === 401 ? SIGNED_OUT
        : routeNotThere(error) ? UPDATING_WORDS : notReadWords(limit.failed(error), plain, "Try again", "this invoice could not be read");
      show({ kind: "missed", words });
    };
    const asked = getInvoice(proposal.id, { part, dueOn }).then(({ next }) => {
      if (!owns()) return;
      if (next === null) { missed(null); return; }
      const now = isWorkedOut(next) ? next.seen : seen.current;
      changed.current ||= seen.current !== null && now !== seen.current;
      seen.current = now;
      show({ kind: "ready", next });
    }, (error: unknown) => { if (owns()) missed(error); });
    // An answer that comes after the limit is shown all the same.
    if (!(await answeredWithin(asked, READ_AGAIN_LIMIT_MS)).answered && owns()) missed(null);
  }, [proposal.id, part, dueOn, reads, limit, moved]);
  useEffect(() => { void read(); }, [read, readKey, billToKey, tries]);
  useReadOnReturn(() => { void read(); }, true);
  useReadInSight(() => { void read(true); }, load.kind === "ready" && isWorkedOut(load.next), () => undefined, IN_SIGHT_EVERY_MS);
  const say = (day: string): void => {
    // Its year typed over and come back to: that is the paper that stands here.
    if (day === dueOn) return;
    // Another day makes another paper, and nothing of it has "changed".
    [seen.current, changed.current] = [null, false];
    setLoad({ kind: "reading" });
    setDueOn(day);
  };
  // "Try again" goes as the paper comes, and "Copy the lines" as it is put away: whichever had the keyboard leaves it to the heading.
  const focused = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (focused.current === null || focused.current.isConnected || document.activeElement !== document.body) return;
    focused.current = null;
    headingRef.current?.focus({ preventScroll: true });
    headingRef.current?.scrollIntoView({ block: "nearest" });
  }, [load]);
  const ready = load.kind === "ready" ? load.next : null;
  const asksForDay = ready !== null && !isWorkedOut(ready) && ready.refusal === "DUE_DAY_NEEDED";
  const passed = asksForDay && ready.details.because === "day_passed" && dueOn !== null;
  return (
    <div className="pr-inv__open" data-testid="invoice-open" aria-busy={busy}
      onFocus={({ target }) => { focused.current = target; }} onBlur={() => { focused.current = null; }}>
      <h4 id={headingId} ref={headingRef} tabIndex={-1}>{nameOf(invoice)}: the invoice, worked out</h4>
      {load.kind === "reading" && <ActivityStatus>Working out this invoice…</ActivityStatus>}
      {load.kind === "missed" && (
        <>
          <p className="enq-confirm__error" role="alert">{load.words}</p>
          <div className="enq-actions"><button type="button" className="enq-quiet" aria-disabled={busy} onClick={() => { if (!busy) void read(); }}>{busy ? "Reading…" : "Try again"}</button></div>
        </>
      )}
      {(asksForDay || dueOn !== null) && <DueDay fault={passed ? ready.error : null} onDay={say} />}
      {ready !== null && !isWorkedOut(ready) && !passed && <Refused proposal={proposal} refused={ready} onReadAgain={onReadAgain} />}
      {ready !== null && isWorkedOut(ready) && <Paper worked={ready} changed={changed.current} busy={busy} venueId={proposal.venueId} holds={() => {
        if (!readingIsOld(shown.current.askedAtMs)) return true;
        void read();
        return false;
      }} />}
      <div className="enq-actions pr-inv__close"><button type="button" className="enq-quiet" aria-label={`Close: ${nameOf(invoice)}`} onClick={onClose}>Close</button></div>
    </div>
  );
}

/** One field, where nothing agreed gives a day. */
function DueDay({ fault, onDay }: { readonly fault: string | null; readonly onDay: (day: string) => void }): ReactElement {
  const id = useId();
  return (
    <div className="pr-field pr-inv__day">
      <label htmlFor={id}>To be paid by</label>
      <input id={id} type="date" aria-invalid={fault !== null} aria-describedby={fault === null ? undefined : `${id}-fault`}
        onChange={({ target: { value } }) => {
          // A year that is being typed is a day of its own at each figure: 0002, 0020, 0202.
          if (value >= "2000") onDay(value);
        }} />
      {fault !== null && <p id={`${id}-fault`} className="enq-confirm__error" role="alert">{fault}</p>}
    </div>
  );
}

/** Goes to another part of this proposal's panel, with the keyboard on its heading. */
function goTo(event: MouseEvent<HTMLButtonElement>, testId: string): void {
  const part = event.currentTarget.closest(".pr-panel")?.querySelector<HTMLElement>(`[data-testid='${testId}']`) ?? null;
  const heading = part?.querySelector<HTMLElement>("h3, h4") ?? null;
  if (heading === null) return;
  heading.tabIndex = -1;
  heading.scrollIntoView({ block: "center" });
  heading.focus({ preventScroll: true });
}

const SETTINGS = "/dashboard?view=settings";

/** Why there is none, where the paper would stand, and the way out where this person has one. */
function Refused({ proposal, refused: { refusal, error }, onReadAgain }: { readonly proposal: DeskProposal; readonly refused: NoPaper; readonly onReadAgain: () => void }): ReactElement {
  const user = useAuthStore((store) => store.user);
  const way = (words: string, go: (event: MouseEvent<HTMLButtonElement>) => void): ReactElement => <div className="enq-actions"><button type="button" className="enq-quiet" onClick={go}>{words}</button></div>;
  const toPayments = (): ReactElement => way("See the payments", (event) => { goTo(event, "recorded-payments"); });
  const ways: Readonly<Partial<Record<string, () => ReactElement>>> = {
    BILLING_DETAILS_MISSING: () => (setsContractTerms(user, proposal.venueId)
      ? <p className="pr-inv__said"><Link to={SETTINGS}>Set them in Venue settings</Link></p>
      : <p className="pr-inv__said">An administrator or manager sets them.</p>),
    BILL_TO_MISSING: () => way("Say whom to invoice", (event) => { goTo(event, "bill-to-panel"); }),
    WHICH_PAYMENT: toPayments, SEVERAL_PAYMENTS: toPayments, PAYMENT_MISSING: toPayments,
    NO_SUCH_PART: () => way("Read the payments again", onReadAgain),
  };
  return (
    <div className="pr-inv__none" data-testid="invoice-refused">
      <p className="pr-inv__said" role="status">{error}</p>
      {ways[refusal]?.()}
    </div>
  );
}

const WAITS = "This is being read again just now. Press again in a moment.";

/** `holds`: whether it is young enough to go by. One that is not is read again. */
function Paper({ worked, changed, busy, venueId, holds }: {
  readonly worked: WorkedOut;
  readonly changed: boolean;
  readonly busy: boolean;
  readonly venueId: string;
  readonly holds: () => boolean;
}): ReactElement {
  const user = useAuthStore((store) => store.user);
  const [said, setSaid] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    if (!printing) return undefined;
    const over = (): void => { setPrinting(false); };
    window.addEventListener("afterprint", over);
    return () => { window.removeEventListener("afterprint", over); };
  }, [printing]);
  // What was said of a copy was said of the paper that stood there then.
  useEffect(() => { setSaid(null); }, [worked.seen]);
  useEffect(() => { if (!busy) setSaid((words) => (words === WAITS ? null : words)); }, [busy]);
  const copy = async (what: string, text: string): Promise<void> => {
    if (busy || !holds()) { setSaid(WAITS); return; }
    setSaid(null);
    // Not there at all on a page without https, and refused where the browser says no.
    const clipboard = navigator.clipboard as Clipboard | undefined;
    try {
      if (clipboard === undefined) throw new Error("no clipboard");
      await clipboard.writeText(text);
      setSaid(`The ${what} copied.`);
    } catch {
      setSaid(`The ${what} not copied: this browser did not allow it. Select the words above and copy them by hand.`);
    }
  };
  const print = (): void => {
    if (busy || !holds()) { setSaid(WAITS); return; }
    flushSync(() => { setPrinting(true); });
    window.print();
  };
  const setsPayTo = user !== null && user.venueId === venueId && hasRole(PAY_TO_ROLES, user.role);
  return (
    <>
      {changed && <p className="pr-inv__said" role="status">This has changed since you opened it. This is how it stands now: hold what was copied or printed before against it.</p>}
      {worked.notes.map((note) => <p key={note} className="pr-inv__said">{note}</p>)}
      <div className="pr-inv__sheet">
        <InvoicePaper worked={worked} beneath={(
          <p className="inv-paper__bank">The venue’s bank details are not written down here. An administrator does that in {setsPayTo ? <Link to={`${SETTINGS}#bank-transfers`}>Venue settings</Link> : "Venue settings"}.</p>
        )} />
      </div>
      <div className="enq-actions">
        <button type="button" className="enq-quiet" aria-disabled={busy} onClick={() => { void copy("lines are", linesToCopy(worked.paper)); }}>Copy the lines</button>
        <button type="button" className="enq-quiet" aria-disabled={busy} onClick={() => { void copy("address is", addressToCopy(worked.paper)); }}>Copy the address</button>
        <button type="button" className="enq-quiet" aria-disabled={busy} onClick={print}>Print</button>
      </div>
      <p className="pr-inv__copied" role="status">{said}</p>
      {printing && createPortal(<div className="inv-print" data-testid="invoice-print"><InvoicePaper worked={worked} /></div>, document.body)}
    </>
  );
}
