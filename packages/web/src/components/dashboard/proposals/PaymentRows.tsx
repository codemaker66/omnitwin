import { useCallback, useEffect, useId, useRef, useState, type ReactElement, type ReactNode, type RefObject } from "react";
import { focusInSight } from "../../../lib/stay-in-sight.js";
import { formatMinorAsCurrency } from "../../../lib/money-input.js";
import { PAYMENT_WHENS, WHEN_WORDS, roomForPayment, typedFigure, withPayment, type PaymentField, type PaymentProblem, type PaymentRow, type PaymentWhen, type PaymentsReading } from "./payments-draft.js";
import "./PaymentRows.css";

/** Without it the browser takes a year of six digits. */
const LATEST_DAY = "9999-12-31";

/** Where the keyboard goes once the rows are drawn: a field, `mark(1, "figure")`, or a button by its own mark. */
export interface PaymentsFocus {
  readonly around: RefObject<HTMLDivElement>;
  readonly to: (mark: string) => void;
}
export const mark = (at: number, field: PaymentField): string => `${String(at)}-${field}`;

export function usePaymentsFocus(): PaymentsFocus {
  const around = useRef<HTMLDivElement>(null);
  const [next, setNext] = useState<{ readonly mark: string } | null>(null);
  useEffect(() => {
    const target = next === null ? null : around.current?.querySelector<HTMLElement>(`[data-pays="${next.mark}"]`) ?? null;
    if (target !== null) focusInSight(target);
  }, [next]);
  return { around, to: useCallback((to) => { setNext({ mark: to }); }, []) };
}

/** A field being left is judged once the finger is up again: the mouse takes the focus as it goes down, and words that came
 *  under the field then would move the button away from under it before the press is one. */
function useLeft(onLeft: () => void): () => void {
  const now = useRef(onLeft);
  useEffect(() => { now.current = onLeft; });
  const down = useRef(false);
  const waits = useRef(false);
  useEffect(() => {
    const watch = new AbortController();
    const up = (): void => {
      down.current = false;
      if (!waits.current) return;
      waits.current = false;
      setTimeout(() => { if (!watch.signal.aborted) now.current(); }, 0);
    };
    window.addEventListener("pointerdown", () => { down.current = true; }, { capture: true, signal: watch.signal });
    for (const kind of ["pointerup", "pointercancel"]) window.addEventListener(kind, up, { capture: true, signal: watch.signal });
    return () => { watch.abort(); };
  }, []);
  return useCallback(() => { if (down.current) waits.current = true; else now.current(); }, []);
}

/** The payments as they are written: how much, when, and what that comes to. `dates` lets one be due on a date of its own. */
export function PaymentRows({ rows, reading, problems, today, dates = true, disabled, focus, moved, beside, onChange, onLeft }: {
  readonly rows: readonly PaymentRow[];
  readonly reading: PaymentsReading;
  /** What is said now of what is wrong. */
  readonly problems: readonly PaymentProblem[];
  readonly today: string;
  readonly dates?: boolean;
  readonly disabled: boolean;
  readonly focus: PaymentsFocus;
  /** The rows have just moved under the finger (second-tap.ts). */
  readonly moved: () => void;
  /** Buttons that stand with Add a payment. */
  readonly beside?: ReactNode;
  readonly onChange: (rows: readonly PaymentRow[]) => void;
  readonly onLeft: () => void;
}): ReactElement {
  const ids = useId();
  const left = useLeft(onLeft);
  const last = rows.length - 1;
  const change = (at: number, to: Partial<PaymentRow>): void => { onChange(rows.map((row, index) => index === at ? { ...row, ...to } : row)); };
  const add = (): void => {
    moved();
    onChange(withPayment(rows));
    focus.to(mark(Math.max(last, 0), "figure"));
  };
  const remove = (at: number): void => {
    moved();
    onChange(rows.filter((_, index) => index !== at));
    focus.to(mark(at, at === last - 1 ? "when" : "figure"));
  };
  return (
    <>
      <ul className="pr-pays">
        {rows.map((row, at) => {
          const { name, amountMinor, due, passed } = reading.rows[at] ?? { name: "", amountMinor: null, due: null, passed: null };
          const wrong = problems.filter((problem) => problem.at === at);
          const faultId = (field: PaymentField): string => `${ids}-${mark(at, field)}`;
          const field = (which: PaymentField): object => {
            const faulty = wrong.some((problem) => problem.field === which);
            return {
              "data-pays": mark(at, which), "data-testid": `pays-${mark(at, which)}`, disabled, onBlur: left,
              "aria-invalid": faulty, "aria-describedby": faulty ? faultId(which) : undefined,
            };
          };
          const whens = PAYMENT_WHENS.filter((when) => (when !== "acceptance" || at === 0) && (when !== "date" || dates));
          return (
            <li className="pr-pays__row" key={at} aria-label={name}>
              <span className="pr-pays__name">{name}</span>
              {row.share === "rest" ? <span className="pr-pays__rest">{last === 0 ? "all of it" : "the rest"}</span> : (
                <>
                  <input aria-label={`${name}, how much`} inputMode="decimal" autoComplete="off" value={row.figure} {...field("figure")}
                    onChange={(event) => { change(at, typedFigure(event.target.value)); }} />
                  <select aria-label={`${name}, percent or pounds`} className="pr-pays__unit" value={row.share} disabled={disabled} data-testid={`pays-${String(at)}-unit`}
                    onChange={(event) => { change(at, { share: event.target.value === "amount" ? "amount" : "percent" }); }}>
                    <option value="percent">%</option>
                    <option value="amount">£</option>
                  </select>
                </>
              )}
              <select aria-label={`${name}, when`} className="pr-pays__when" data-when={row.when} value={row.when} {...field("when")}
                onChange={(event) => {
                  const when = whens.find((one): one is PaymentWhen => one === event.target.value);
                  if (when !== undefined) change(at, { when });
                }}>
                {whens.map((when) => <option key={when} value={when}>{WHEN_WORDS[when]}</option>)}
              </select>
              {(row.when === "before" || row.when === "after") && (
                <input aria-label={`${name}, how many ${WHEN_WORDS[row.when]}`} className="pr-pays__days" inputMode="numeric" autoComplete="off" maxLength={3} value={row.days}
                  {...field("days")} onChange={(event) => { change(at, { days: event.target.value }); }} />
              )}
              {row.when === "date" && (
                <input aria-label={`${name}, the date`} className="pr-pays__date" type="date" min={today} max={LATEST_DAY} value={row.date}
                  {...field("date")} onChange={(event) => { change(at, { date: event.target.value }); }} />
              )}
              {(amountMinor !== null || due !== null || at !== last) && (
                <div className="pr-pays__comes">
                  <p data-testid={`pays-${String(at)}-comes`}>
                    {amountMinor !== null && <strong>{formatMinorAsCurrency(amountMinor, "GBP")}</strong>}
                    {amountMinor !== null && due !== null && " "}{due}
                  </p>
                  {at !== last && (
                    <button type="button" className="enq-quiet" aria-label={`Remove ${name.toLowerCase()}`} disabled={disabled} data-testid={`pays-${String(at)}-remove`}
                      onClick={() => { remove(at); }}>
                      Remove
                    </button>
                  )}
                </div>
              )}
              {passed !== null && <p className="pr-pays__note" data-testid={`pays-${String(at)}-passed`}>{passed}</p>}
              {wrong.map((problem) => (
                <p key={problem.field} id={faultId(problem.field)} className="enq-confirm__error pr-pays__note" role="alert" data-testid={`pays-${String(at)}-fault`}>{problem.words}</p>
              ))}
            </li>
          );
        })}
      </ul>
      <div className="enq-actions">
        {roomForPayment(rows) && <button type="button" className="enq-quiet" data-testid="pays-add" disabled={disabled} onClick={add}>Add a payment</button>}
        {beside}
      </div>
    </>
  );
}
