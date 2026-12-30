import { useEffect, useId, useRef, useState, type ReactElement } from "react";
import { Link } from "react-router-dom";
import { VAT_TREATMENTS, type VatTreatment } from "@omnitwin/types";
import { ActivityStatus } from "../../shared/Activity.js";
import { vatMark } from "../pricing/rate-vat.js";
import { READING_VAT, VAT_NOT_STATED, VAT_UNREAD, totalLine, totalWords, wholeQuoteWhy, wholeQuoteWords, type ComposerVat, type QuoteReading, type WholeQuoteTick } from "./composer-vat.js";
import type { PartRead } from "./ProposalPanel.js";
import { focusIsFree } from "./TemplatePicker.js";
import { notReadWords } from "./use-after-limit.js";

/** How a line stands with VAT, last on it, so that whoever goes from a price to
 *  the next line passes it by. A press opens the five answers under the line;
 *  the line's own `onChoose` closes them again. */
export function LineVat({ number, stands, day, open, disabled, onOpen, onChoose }: {
  /** The line's number as it is read out, from 1. */
  readonly number: number;
  readonly stands: VatTreatment;
  readonly day: string;
  readonly open: boolean;
  readonly disabled: boolean;
  readonly onOpen: (open: boolean) => void;
  readonly onChoose: (treatment: VatTreatment) => void;
}): ReactElement {
  const choicesId = useId();
  const pressRef = useRef<HTMLButtonElement>(null);
  return (
    <div className="pr-line__stands" onKeyDown={(event) => {
      if (event.key !== "Escape" || !open) return;
      event.preventDefault();
      pressRef.current?.focus();
      onOpen(false);
    }}>
      <button type="button" className="enq-quiet pr-line__vat" ref={pressRef} data-testid={`quote-vat-${String(number - 1)}`} disabled={disabled}
        aria-label={`${vatMark(stands, day)}, line ${String(number)}`} aria-expanded={open} aria-controls={open ? choicesId : undefined} onClick={() => { onOpen(!open); }}>
        {vatMark(stands, day)}
      </button>
      {open && (
        <div className="pr-line__choices" id={choicesId} role="group" aria-label={`How line ${String(number)} stands with VAT`}>
          {VAT_TREATMENTS.map((treatment) => (
            <button key={treatment} type="button" className="enq-quiet" aria-pressed={treatment === stands} disabled={disabled}
              onClick={() => { pressRef.current?.focus(); onChoose(treatment); }}>
              {vatMark(treatment, day)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Everything on the quote at the standard rate, and what the venue's settings have to do with it. */
export function WholeQuote({ tick, day, disabled, onChange }: {
  readonly tick: WholeQuoteTick;
  readonly day: string;
  readonly disabled: boolean;
  readonly onChange: (set: boolean) => void;
}): ReactElement {
  const whyId = useId();
  const why = wholeQuoteWhy(tick);
  return (
    <div className="pr-whole">
      <label>
        <input type="checkbox" data-testid="quote-whole" checked={tick.set} disabled={disabled} aria-describedby={why === null ? undefined : whyId}
          onChange={(event) => { onChange(event.target.checked); }} />
        {wholeQuoteWords(day)}
      </label>
      {why !== null && <p className="enq-next__hint" id={whyId}>{why}</p>}
    </div>
  );
}

/** What the quote comes to, under its lines: what a save sends, and no figure where nobody can say it yet.
 *  Try again stays where it was pressed while it reads, so the focus stays with it; answered, the focus goes to the total. */
export function QuoteTotal({ id, venue, quote, settles, onRetry }: {
  /** The save is described by it. */
  readonly id: string;
  readonly venue: PartRead<ComposerVat>;
  readonly quote: QuoteReading | null;
  /** The reader may say in Venue settings how its prices stand. */
  readonly settles: boolean;
  readonly onRetry: () => void;
}): ReactElement | null {
  const lineRef = useRef<HTMLParagraphElement>(null);
  const [asked, setAsked] = useState(false);
  const read = venue.value !== null;
  useEffect(() => {
    if (!asked || !read) return;
    setAsked(false);
    if (focusIsFree(null)) lineRef.current?.focus();
  }, [asked, read]);
  if (venue.value === "absent") return null;
  if (venue.value === null || quote === null) {
    const unread = venue.status === "error";
    if (!unread && !asked) return <ActivityStatus>{READING_VAT}</ActivityStatus>;
    return (
      <div data-testid={unread ? "quote-total-unread" : undefined}>
        {unread ? <p className="enq-confirm__error" role="alert">{notReadWords(venue.failure ?? "failed", VAT_UNREAD)}</p> : <ActivityStatus>{READING_VAT}</ActivityStatus>}
        <div className="enq-actions">
          <button type="button" className="enq-quiet" data-testid="quote-vat-retry" aria-disabled={!unread} onClick={() => {
            if (!unread) return;
            setAsked(true);
            onRetry();
          }}>
            Try again
          </button>
        </div>
      </div>
    );
  }
  if (!quote.ok) return <p className="enq-next__hint" id={id} ref={lineRef} tabIndex={-1} data-testid="quote-total">{totalLine(quote, venue.value)}</p>;
  const { total, rest } = totalWords(quote);
  return (
    <p className="pr-total" id={id} ref={lineRef} tabIndex={-1} data-testid="quote-total">
      <strong>{total}</strong>{rest}
      {venue.value.vat === null && <> {VAT_NOT_STATED}{settles && <> <Link to="/dashboard?view=settings">State it in Venue settings</Link></>}</>}
    </p>
  );
}
