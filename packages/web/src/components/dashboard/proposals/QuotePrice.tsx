import { useState, type ReactElement } from "react";
import { useFigureFault } from "../../../hooks/use-figure-fault.js";
import { parsePoundsToMinor, poundsRefusal } from "../../../lib/money-input.js";

function priceRefusal(typed: string): string {
  return poundsRefusal(typed, "Enter a price like 120 or 120.50.");
}

/** The unit price of one line of a quote, marked when it cannot be read: once
 *  the person has left it, or a version was refused with it in. */
export function QuotePrice({ number, value, disabled, refusal, inputRef, onChange }: {
  /** The line's number as it is read out, from 1. */
  readonly number: number;
  readonly value: string;
  readonly disabled: boolean;
  /** Why the version with these lines did not save, a new one for each press, or null. */
  readonly refusal: object | null;
  readonly inputRef: (element: HTMLInputElement | null) => void;
  readonly onChange: (value: string) => void;
}): ReactElement {
  const price = useFigureFault(value, parsePoundsToMinor, priceRefusal);
  // What stood here when a press was refused: an empty price is wrong then too, until it is touched.
  // A line added after that press was no part of it.
  const [met, setMet] = useState<{ readonly refusal: object | null; readonly value: string | null }>({ refusal, value: null });
  if (met.refusal !== refusal) setMet({ refusal, value: refusal === null ? null : value });
  const fault = price.fault ?? (met.value === value && parsePoundsToMinor(value) === null ? priceRefusal(value) : null);
  return (
    <>
      <label className="pr-line__part">
        <span aria-hidden="true">Unit price, £</span>
        <input aria-label={`Line ${String(number)} unit price (£)`} data-testid={`quote-price-${String(number - 1)}`} inputMode="decimal"
          ref={inputRef} placeholder="0.00" value={value} disabled={disabled}
          aria-invalid={fault !== null} aria-describedby={fault === null ? undefined : price.faultId}
          onBlur={price.leave} onChange={(event) => { onChange(event.target.value); }} />
      </label>
      {fault !== null && <p className="enq-confirm__error pr-line__fault" id={price.faultId} role="alert" data-testid={`quote-price-fault-${String(number - 1)}`}>{fault}</p>}
    </>
  );
}
