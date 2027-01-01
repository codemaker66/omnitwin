import {
  useRef,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { Minus, Plus } from "lucide-react";
import { Key, keyAccessibleName } from "./Keys.js";
import "./chrome.css";

// ---------------------------------------------------------------------------
// Controls — the chrome's form primitives (spec 6.7, 6.11, 12).
//
// Segmented: one choice from a few (seats 6–12, Bare · White · Black cloth,
// Off · Quiet · Full). A radio group: arrows move the choice and wrap, Home
// and End go to the ends, a choice that is not available says why.
// Stepper: a count with − and + (the caption's seats), a slider to assistive
// technology and the keyboard (spec 12), one tab stop.
// ---------------------------------------------------------------------------

export interface SegmentedOption<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly icon?: ReactNode;
  /** Not available now; this says why. */
  readonly disabledReason?: string;
}

export interface SegmentedProps<T extends string> {
  readonly label: string;
  readonly value: T;
  readonly options: readonly SegmentedOption<T>[];
  readonly onChange: (value: T) => void;
  readonly className?: string;
}

export function Segmented<T extends string>({ label, value, options, onChange, className }: SegmentedProps<T>): ReactElement {
  const refs = useRef(new Map<T, HTMLButtonElement>());
  const enabled = options.filter((option) => option.disabledReason === undefined);
  // The one tab stop: the chosen option, or the first that can be chosen.
  const tabStop = enabled.some((option) => option.value === value) ? value : enabled[0]?.value;

  const choose = (next: T): void => {
    if (next !== value) onChange(next);
    refs.current.get(next)?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (enabled.length === 0) return;
    const index = enabled.findIndex((option) => option.value === value);
    let next: SegmentedOption<T> | undefined;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") next = enabled[(index + 1) % enabled.length];
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = enabled[(index - 1 + enabled.length) % enabled.length];
    else if (event.key === "Home") next = enabled[0];
    else if (event.key === "End") next = enabled[enabled.length - 1];
    if (next === undefined) return;
    event.preventDefault();
    choose(next.value);
  };

  return (
    <div className={["pc-seg", className ?? ""].filter(Boolean).join(" ")} role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
      {options.map((option) => {
        const checked = option.value === value;
        const disabled = option.disabledReason !== undefined;
        return (
          <button
            key={option.value}
            ref={(element) => {
              if (element === null) refs.current.delete(option.value);
              else refs.current.set(option.value, element);
            }}
            type="button"
            role="radio"
            className="pc-seg__option"
            aria-checked={checked}
            aria-disabled={disabled ? true : undefined}
            aria-label={disabled ? keyAccessibleName({ label: option.label, disabledReason: option.disabledReason }) : undefined}
            title={option.disabledReason}
            tabIndex={option.value === tabStop ? 0 : -1}
            onClick={() => {
              if (disabled) return;
              choose(option.value);
            }}
          >
            {option.icon}
            <span>{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export interface StepperProps {
  /** What is counted, for the accessible name ("Seats at Table 8"). */
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  /** The unit set beside the figure ("seats"). */
  readonly unit?: string;
  /** What assistive technology reads for a value ("10 seats"). */
  readonly valueText?: (value: number) => string;
  readonly onChange: (value: number) => void;
  /** Why the count cannot go higher. */
  readonly maxReason?: string;
}

export function Stepper({
  label,
  value,
  min,
  max,
  step = 1,
  unit,
  valueText,
  onChange,
  maxReason,
}: StepperProps): ReactElement {
  const clamp = (next: number): number => Math.min(max, Math.max(min, next));
  const change = (next: number): void => {
    const clamped = clamp(next);
    if (clamped !== value) onChange(clamped);
  };
  const atMin = value <= min;
  const atMax = value >= max;
  const spoken = valueText?.(value) ?? (unit === undefined ? String(value) : `${String(value)} ${unit}`);
  const fewer = unit === undefined ? "Fewer" : `Fewer ${unit}`;
  const more = unit === undefined ? "More" : `More ${unit}`;

  const onKeyDown = (event: KeyboardEvent<HTMLSpanElement>): void => {
    let next: number | null = null;
    if (event.key === "ArrowUp" || event.key === "ArrowRight") next = value + step;
    else if (event.key === "ArrowDown" || event.key === "ArrowLeft") next = value - step;
    else if (event.key === "Home") next = min;
    else if (event.key === "End") next = max;
    if (next === null) return;
    event.preventDefault();
    change(next);
  };

  return (
    <div className="pc-stepper" role="group" aria-label={label}>
      <Key
        label={fewer}
        icon={<Minus className="pc-icon" aria-hidden="true" />}
        iconOnly
        small
        tabIndex={-1}
        disabledReason={atMin ? `${String(min)} is the fewest` : undefined}
        onPress={() => { change(value - step); }}
      />
      <span
        className="pc-stepper__value"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={spoken}
        onKeyDown={onKeyDown}
      >
        {value}
      </span>
      <Key
        label={more}
        icon={<Plus className="pc-icon" aria-hidden="true" />}
        iconOnly
        small
        tabIndex={-1}
        disabledReason={atMax ? (maxReason ?? `${String(max)} is the most`) : undefined}
        onPress={() => { change(value + step); }}
      />
      {unit !== undefined ? <span className="pc-stepper__unit" aria-hidden="true">{unit}</span> : null}
    </div>
  );
}
