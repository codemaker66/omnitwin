import { useId, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import type { VenuePaymentPlan } from "@omnitwin/types";
import { ActivityStatus } from "../../shared/Activity.js";
import { PaymentRows, mark, type PaymentsFocus } from "./PaymentRows.js";
import { FIRST_ROWS, NO_PLAN, samePayments, usualNow, usualSaid, type PaymentProblem, type PaymentRow, type PaymentsReading } from "./payments-draft.js";

/** The venue's usual payments, as they stand for this version. */
export interface UsualPayments {
  /** As they are now. None: not read, or the venue has set none. */
  readonly rows: readonly PaymentRow[] | null;
  /** A first version waits for them. */
  readonly waited: boolean;
  /** They are being read, whoever waits for them. */
  readonly asked: boolean;
  /** Why they are not here, in a sentence; null where nothing went wrong. */
  readonly unread: string | null;
  /** Somebody has written payments here, or left them out. */
  readonly written: boolean;
  /** Whether the rows shown are these, or the ones they were when this version began (`usualSaid`). */
  readonly said: "now" | "changed" | "stopped" | null;
  /** What the venue has done with them since this version began, whatever its rows say by now (`usualSince`). */
  readonly since: "changed" | "stopped" | null;
  readonly onRetry: () => void;
}

/** The venue's usual payments as they stand `now`, and the `plan` that this version began with (`begun` where that was earlier).
 *  What somebody has read does not change under them: the version follows the venue only while its payments are `unseen`, or
 *  are the new ones already. `rowsBy` says which payments it has by a plan. Until this reading has answered there is no `now`,
 *  and a version that was begun earlier has the payments it had, where it had any on the screen. */
export function useUsualPlan(read: { readonly status: string; readonly value: VenuePaymentPlan | null }, begun: VenuePaymentPlan | null, unseen: boolean,
  rowsBy: (plan: VenuePaymentPlan) => readonly PaymentRow[] | null): { readonly plan: VenuePaymentPlan | null; readonly now: VenuePaymentPlan | null } {
  const [kept, setKept] = useState(begun);
  // Said once to be without them, as they could not be read, it does not take them up by itself either.
  const [without, setWithout] = useState(false);
  if (read.value === null && without !== (read.status === "error")) setWithout(!without);
  const now = usualNow(kept, read.value);
  const plan = now === null ? (unseen ? null : kept) : kept === null ? (without ? NO_PLAN : now) : unseen || usualSaid(rowsBy(kept), kept, now) === "now" ? now : kept;
  if (plan !== kept) setKept(plan);
  return { plan, now };
}

/** A button that can go while nobody presses it. The keyboard, where it stood on it, is handed on and not left nowhere. */
function Passing({ onLeftWith, children }: { readonly onLeftWith: () => void; readonly children: ReactNode }): ReactElement {
  const around = useRef<HTMLSpanElement>(null);
  const handOn = useRef(onLeftWith);
  useLayoutEffect(() => { handOn.current = onLeftWith; });
  useLayoutEffect(() => {
    const here = around.current;
    return () => { if (here?.contains(document.activeElement) === true) handOn.current(); };
  }, []);
  return <span className="pr-passing" ref={around}>{children}</span>;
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
  // The rows as they were before a press took them all away: left out, or changed for the venue's.
  const [out, setOut] = useState<readonly PaymentRow[] | null>(null);
  // Rows that have been on the screen stay there while the venue's are read once more.
  const [shown, setShown] = useState(false);
  const shows = rows !== null && (shown || !usual.waited);
  if (shown !== shows) setShown(shows);
  // Once said, that the venue's could not be read or have changed stays while
  // somebody writes in the rows below: it is still so, and the row they type in
  // does not jump. While they are read again, that is said in its place.
  const [told, setTold] = useState(false);
  const news = usual.unread === null ? usual.since !== null && usual.said !== null : !usual.written;
  const tells = shows && (news || (told && (usual.asked || usual.unread !== null || usual.since !== null)));
  if (told !== tells) setTold(tells);
  const reads = shows ? usual.waited || (told && usual.asked) : usual.waited;
  const unread = !reads && (shows ? tells : !usual.written) ? usual.unread : null;
  const notice = tells && !reads && unread === null ? usual.since : null;
  // What comes or goes above the rows by itself, or the rows themselves, moves all that is under a finger.
  const above = reads ? (shows ? "reads" : "waits") : unread ?? notice;
  const drawn = useRef(above);
  const block = focus.around;
  useLayoutEffect(() => {
    const before = drawn.current;
    if (before === above) return;
    drawn.current = above;
    // What comes makes its room below it, and a press on the quote above goes where it was aimed. What goes can draw all of the form down with it.
    moved(before === null || before === "waits" ? block.current : null);
  }, [above, block, moved]);
  // A press says itself where the keyboard goes; where a button goes without one, it goes to the title.
  const pressed = useRef(false);
  useLayoutEffect(() => { pressed.current = false; });
  const left = (): void => { if (!pressed.current) focus.to("title"); };
  const put = (to: readonly PaymentRow[] | null, then: string): void => {
    pressed.current = true;
    moved();
    onChange(to);
    focus.to(then);
  };
  const takeUsual = (then: string): ReactElement => (
    <Passing onLeftWith={left}>
      <button type="button" className="enq-quiet" data-testid="pays-usual" disabled={disabled}
        onClick={() => {
          // Payments that somebody wrote can be had back, also once they were left out; the venue's own need not be.
          const wrote = rows === null ? out : usual.said === null ? rows : null;
          setOut(samePayments(wrote, usual.rows) ? null : wrote);
          put(usual.rows, then);
        }}>
        Use the venue&rsquo;s usual payments
      </button>
    </Passing>
  );
  const again = (
    <Passing onLeftWith={left}>
      <button type="button" className="enq-quiet" data-testid="pays-usual-retry" disabled={disabled} onClick={() => { focus.to("title"); usual.onRetry(); }}>Try again</button>
    </Passing>
  );
  const undo = out === null ? null : (
    <button type="button" className="enq-quiet" data-pays="undo" data-testid="pays-undo" disabled={disabled} onClick={() => { setOut(null); put(out, "out"); }}>
      Undo
    </button>
  );
  const notRead = unread === null ? null : <p className="enq-confirm__error" role="alert" data-testid="pays-unread">{unread}</p>;
  return (
    <div className="pr-pays-block" role="group" aria-labelledby={titleId} ref={focus.around} data-testid="composer-payments">
      <p className="pr-quote__title" id={titleId} tabIndex={-1} data-pays="title">Payments</p>
      {/* Always here, so that its words are heard as they come; empty, it takes no room. */}
      <p className="enq-next__hint pr-waits" role="status" data-testid="pays-turned">
        {notice === "changed" ? <>The venue&rsquo;s usual payments have changed since you began.</>
          : notice === "stopped" ? <>The venue has stopped using usual payments since you began.</> : null}
      </p>
      {reads && <ActivityStatus>Reading the venue&rsquo;s usual payments…</ActivityStatus>}
      {!shows && reads ? null : rows === null || reading === null ? (
        <>
          {notRead ?? <p className="enq-next__hint">This version says nothing about when it is to be paid.</p>}
          <div className="enq-actions">
            <Passing onLeftWith={left}>
              <button type="button" className="enq-quiet" data-pays="say" data-testid="pays-say" disabled={disabled}
                onClick={() => { setOut(null); put(FIRST_ROWS, mark(0, "figure")); }}>
                Say when payments are due
              </button>
            </Passing>
            {usual.rows !== null && takeUsual("out")}
            {notRead !== null && again}
            {undo}
          </div>
        </>
      ) : (
        <>
          {notRead}
          {notRead !== null && <div className="enq-actions">{again}</div>}
          {usual.said === "now" && <p className="enq-next__hint" data-testid="pays-from-usual">From the venue&rsquo;s usual payments.</p>}
          {notice === "changed" && <div className="enq-actions">{takeUsual("title")}</div>}
          <PaymentRows rows={rows} reading={reading} problems={problems} today={today} disabled={disabled} focus={focus} moved={moved} onLeft={onLeft}
            onChange={(to) => { setOut(null); onChange(to); }}
            beside={(
              <>
                <button type="button" className="enq-quiet" data-pays="out" data-testid="pays-out" disabled={disabled} onClick={() => { setOut(rows); put(null, "undo"); }}>
                  Leave payments out
                </button>
                {undo}
              </>
            )} />
          {[unpriced, reading.waits].map((said) => said !== null && <p key={said} className="enq-next__hint">{said}</p>)}
          <p className="enq-next__hint">The client reads these under the quote and accepts them with it. Nothing is asked for or taken by itself.</p>
        </>
      )}
    </div>
  );
}
