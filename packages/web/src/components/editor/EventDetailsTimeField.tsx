import { useState, type CSSProperties, type ReactElement } from "react";
import { NO_TIME_YET, NO_WHOLE_TIME, isWholeTime, timeFromField, timeOnField } from "../../lib/event-details-times.js";

// ---------------------------------------------------------------------------
// EventDetailsTimeField: a date and time on the Event details sheet, by the
// venue's clock (T-1016, event-details-times).
// ---------------------------------------------------------------------------

export interface EventDetailsTimeFieldProps {
  /** As it is stored, or one of the two ways of having no time. */
  readonly value: string;
  readonly timeZone: string;
  readonly onChange: (at: string) => void;
  /** The field is left, with only part of a date and time in it or not. The browser gives such a part as nothing at all. */
  readonly onLeft?: (unfinished: boolean) => void;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly "aria-label"?: string;
  readonly "data-cell"?: string;
  readonly "aria-describedby"?: string;
  readonly "aria-invalid"?: boolean;
}

export function EventDetailsTimeField({ value, timeZone, onChange, onLeft, ...rest }: EventDetailsTimeFieldProps): ReactElement {
  // What is in the field while it is no whole time: given nothing to show, React would empty it under the person's hands.
  const [half, setHalf] = useState("");
  return (
    <input
      type="datetime-local"
      max="9999-12-31T23:59"
      value={isWholeTime(value) ? timeOnField(value, timeZone) : half}
      onChange={(event) => {
        const typed = event.target.value;
        const at = timeFromField(typed, timeZone, value);
        setHalf(isWholeTime(at) ? "" : typed);
        onChange(at);
      }}
      onBlur={(event) => {
        // Part of a date and time is somebody's answer begun: asked for from here on, and not left out as never touched.
        const unfinished = event.currentTarget.validity.badInput || half !== "";
        if (unfinished && value === NO_TIME_YET) onChange(NO_WHOLE_TIME);
        onLeft?.(unfinished);
      }}
      {...rest}
    />
  );
}
