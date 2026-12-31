import { useId, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import type { VenuePaymentPlan } from "@omnitwin/types";
import { ActivityStatus } from "../../shared/Activity.js";
import { PaymentRows, mark, type PaymentsFocus } from "./PaymentRows.js";
import { FIRST_ROWS, NO_PLAN, usualNow, usualSaid, type PaymentProblem, type PaymentRow, type PaymentsReading } from "./payments-draft.js";

/** The venue's usual payments, as they stand for this version. */
export interface UsualPayments {
  /** As they are now. None: not read, or the venue has set none. */
  readonly rows: readonly PaymentRow[] | null;
  /** A first version waits for them. */
  readonly waited: boolean;
  /** Why they are not here, in a sentence; null where nothing went wrong. */
  readonly unread: string | null;
  /** Whether the rows shown are these, or the ones they were when this version began (`usualSaid`). */
  readonly said: "now" | "changed" | "stopped" | null;
  /** What the venue has done with them since this version began, whatever its rows say by now (`usualSince`). */
  readonly since: "changed" | "stopped" | null;
  readonly onRetry: () => void;
}

/** The venue's usual payments as they stand `now`, and the `plan` that this version began with (`begun` where that was earlier).
 *  What somebody has read does not change under them: the version follows the venue only while its payments are `unseen`, or
 *  are the new ones already. `rowsBy` says which payments it has by a plan. Until this reading has answered there is no `now`,
 *  and a version that was begun earlier has the payments it had. */
export function useUsualPlan(read: { readonly status: string; readonly value: VenuePaymentPlan | null }, begun: VenuePaymentPlan | null, unseen: boolean,
  rowsBy: (plan: VenuePaymentPlan) => readonly PaymentRow[] | null): { readonly plan: VenuePaymentPlan | null; readonly now: VenuePaymentPlan | null } {
  const [kept, setKept] = useState(begun);
  // Said once to be without them, as they could not be read, it does not take them up by itself either.
  const [without, setWithout] = useState(false);
  if (read.value === null && without !== (read.status === "error")) setWithout(!without);
  const now = usualNow(kept, read.value);
  const plan = now === null ? kept : kept === null ? (without ? NO_PLAN : now) : unseen || usualSaid(rowsBy(kept), kept, now) === "now" ? now : kept;
  if (plan !== kept) setKept(plan);
  return { plan, now };
}

/** Buttons that can go while nobody presses them. The keyboard, where it stood on one, is handed on and not left nowhere. */
function PassingActions({ onLeftWith, children }: { readonly onLeftWith: () => void; readonly children: ReactNode }): ReactElement {
  const around = useRef<HTMLDivElement>(null);
  const handOn = useRef(onLeftWith);
  useLayoutEffect(() => { handOn.current = onLeftWith; });
  useLayoutEffect(() => {
    const here = around.current;
    return () => { if (here?.contains(document.activeElement) === true) handOn.current(); };
  }, []);
  return <div className="enq-actions" ref={around}>{children}</div>;
}

/** When the quote is to be paid, under what it comes to: nothing until somebody says so (`rows` is null), and then the rows. */
export function ComposerPayments({ rows, usual, reading, problems, today, unpriced, disabled, focus, moved, onChange, onLeft }: {
  readonly rows: readonly PaymentRow[] | null;
  readonly usual: UsualPayments;
  readonly reading: PaymentsReading | null;
  readonly problems: readonly PaymentProblem[];
  readonly today: string;
  /** Why there are no amounts yet; null once there are. */
  readonly unpriced: string | null;
  readonly disabled: boolean;
  readonly focus: PaymentsFocus;
  /** What has just moved under the finger, from this element on, or all of the form (second-tap.ts). */
  readonly moved: (first?: Element | null) => void;
  readonly onChange: (rows: readonly PaymentRow[] | null) => void;
  readonly onLeft: () => void;
}): ReactElement {
  const titleId = useId();
  const [out, setOut] = useState<readonly PaymentRow[] | null>(null);
  // Once said, that the venue has changed them stays while somebody writes in
  // the rows below: it is still so, and the row they type in does not jump.
  const [told, setTold] = useState(false);
  const tells = rows !== null && usual.since !== null && (told || usual.said !== null);
  if (told !== tells) setTold(tells);
  const notice = tells ? usual.since : null;
  // What comes or goes above the rows by itself, or the rows themselves, moves all that is under a finger.
  const above = usual.waited ? "waits" : usual.unread ?? notice;
  const drawn = useRef(above);
  const block = focus.around;
  useLayoutEffect(() => {
    const before = drawn.current;
    if (before === above) return;
    drawn.current = above;
    // What comes makes its room below it, and a press on the quote above goes where it was aimed. What goes can draw all of the form down with it.
    moved(before === null || before === "waits" ? block.current : null);
  }, [above, block, moved]);
  const put = (to: readonly PaymentRow[] | null, then: string): void => {
    moved();
    onChange(to);
    focus.to(then);
  };
  const takeUsual = (then: string): ReactElement => (
    <button type="button" className="enq-quiet" data-testid="pays-usual" disabled={disabled} onClick={() => { setOut(null); put(usual.rows, then); }}>
      Use the venue&rsquo;s usual payments
    </button>
  );
  const unread = usual.unread === null ? null : <p className="enq-confirm__error" role="alert" data-testid="pays-unread">{usual.unread}</p>;
  const again = <button type="button" className="enq-quiet" data-testid="pays-usual-retry" disabled={disabled} onClick={() => { focus.to("title"); usual.onRetry(); }}>Try again</button>;
  return (
    <div className="pr-pays-block" role="group" aria-labelledby={titleId} ref={focus.around} data-testid="composer-payments">
      <p className="pr-quote__title" id={titleId} tabIndex={-1} data-pays="title">Payments</p>
      {usual.waited ? <ActivityStatus>Reading the venue&rsquo;s usual payments…</ActivityStatus> : rows === null || reading === null ? (
        <>
          {unread ?? <p className="enq-next__hint">This version says nothing about when it is to be paid.</p>}
          <div className="enq-actions">
            <button type="button" className="enq-quiet" data-pays="say" data-testid="pays-say" disabled={disabled}
              onClick={() => { setOut(null); put(FIRST_ROWS, mark(0, "figure")); }}>
              Say when payments are due
            </button>
            {usual.rows !== null && takeUsual("out")}
            {unread !== null && again}
            {out !== null && (
              <button type="button" className="enq-quiet" data-pays="undo" data-testid="pays-undo" disabled={disabled}
                onClick={() => { setOut(null); put(out, "out"); }}>
                Undo
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          {unread}
          {unread !== null && <PassingActions onLeftWith={() => { focus.to("title"); }}>{again}</PassingActions>}
          {usual.said === "now" && <p className="enq-next__hint" data-testid="pays-from-usual">From the venue&rsquo;s usual payments.</p>}
          {/* Heard when somebody comes back to rows that have been read; empty, it takes no room. */}
          <p className="enq-next__hint pr-waits" role="status" data-testid="pays-turned">
            {notice === "changed" ? <>The venue&rsquo;s usual payments have changed since you began.</>
              : notice === "stopped" ? <>The venue has stopped using usual payments since you began.</> : null}
          </p>
          {notice === "changed" && <PassingActions onLeftWith={() => { focus.to("title"); }}>{takeUsual("title")}</PassingActions>}
          <PaymentRows rows={rows} reading={reading} problems={problems} today={today} disabled={disabled} focus={focus} moved={moved} onChange={onChange} onLeft={onLeft}
            beside={(
              <button type="button" className="enq-quiet" data-pays="out" data-testid="pays-out" disabled={disabled} onClick={() => { setOut(rows); put(null, "undo"); }}>
                Leave payments out
              </button>
            )} />
          {[unpriced, reading.waits].map((said) => said !== null && <p key={said} className="enq-next__hint">{said}</p>)}
          <p className="enq-next__hint">The client reads these under the quote and accepts them with it. Nothing is asked for or taken by itself.</p>
        </>
      )}
    </div>
  );
}
