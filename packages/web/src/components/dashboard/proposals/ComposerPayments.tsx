import { useId, useState, type ReactElement } from "react";
import { ActivityStatus } from "../../shared/Activity.js";
import { PaymentRows, mark, type PaymentsFocus } from "./PaymentRows.js";
import { FIRST_ROWS, samePayments, type PaymentProblem, type PaymentRow, type PaymentsReading } from "./payments-draft.js";

/** The venue's usual payments, as they stand for this version. */
export interface UsualPayments {
  /** None: not read, or the venue has set none. */
  readonly rows: readonly PaymentRow[] | null;
  /** A first version waits for them. */
  readonly waited: boolean;
  /** Why they are not here, in a sentence; null where nothing went wrong. */
  readonly unread: string | null;
  /** The version that this one starts from has payments of its own, so nothing here is said to come from the venue's. */
  readonly passedOver: boolean;
  readonly onRetry: () => void;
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
  readonly moved: () => void;
  readonly onChange: (rows: readonly PaymentRow[] | null) => void;
  readonly onLeft: () => void;
}): ReactElement {
  const titleId = useId();
  const [out, setOut] = useState<readonly PaymentRow[] | null>(null);
  const put = (to: readonly PaymentRow[] | null, then: string): void => {
    moved();
    onChange(to);
    focus.to(then);
  };
  return (
    <div className="pr-pays-block" role="group" aria-labelledby={titleId} ref={focus.around} data-testid="composer-payments">
      <p className="pr-quote__title" id={titleId} tabIndex={-1} data-pays="title">Payments</p>
      {usual.waited ? <ActivityStatus>Reading the venue&rsquo;s usual payments…</ActivityStatus> : rows === null || reading === null ? (
        <>
          {usual.unread === null ? <p className="enq-next__hint">This version says nothing about when it is to be paid.</p> : <p className="enq-confirm__error" role="alert" data-testid="pays-unread">{usual.unread}</p>}
          <div className="enq-actions">
            <button type="button" className="enq-quiet" data-pays="say" data-testid="pays-say" disabled={disabled}
              onClick={() => { setOut(null); put(FIRST_ROWS, mark(0, "figure")); }}>
              Say when payments are due
            </button>
            {usual.rows !== null && (
              <button type="button" className="enq-quiet" data-testid="pays-usual" disabled={disabled} onClick={() => { setOut(null); put(usual.rows, "out"); }}>
                Use the venue&rsquo;s usual payments
              </button>
            )}
            {usual.unread !== null && (
              <button type="button" className="enq-quiet" data-testid="pays-usual-retry" disabled={disabled} onClick={() => { focus.to("title"); usual.onRetry(); }}>Try again</button>
            )}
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
          {usual.rows !== null && !usual.passedOver && samePayments(rows, usual.rows) && <p className="enq-next__hint" data-testid="pays-from-usual">From the venue&rsquo;s usual payments.</p>}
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
