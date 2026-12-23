import { useId, type ReactElement } from "react";
import type { Removal } from "../../lib/event-details-undo.js";
import { BORDER, TEXT_SEC } from "../../constants/ui-palette.js";

// ---------------------------------------------------------------------------
// EventDetailsTakenOff: says what was just taken off the Event details sheet,
// where it stood, and puts it back (T-1029). The sheet moves the keyboard to its
// button, whose name holds the words, so it is read once and is no live region.
// ---------------------------------------------------------------------------

export interface EventDetailsTakenOffProps {
  readonly removal: Removal;
  readonly onPutBack: (removal: Removal) => void;
}

export function EventDetailsTakenOff({ removal, onPutBack }: EventDetailsTakenOffProps): ReactElement {
  const id = useId();
  return (
    <div className="event-details__taken-off" style={{ border: `1px dashed ${TEXT_SEC}`, borderRadius: 6, color: "#ddd" }}>
      <span id={`${id}-words`}>{removal.words}</span>
      <button
        type="button"
        id={`${id}-undo`}
        aria-labelledby={`${id}-undo ${id}-words`}
        data-puts-back=""
        onClick={() => { onPutBack(removal); }}
        className="event-details__quiet"
        style={{ background: "transparent", color: "#fff", border: `1px solid ${BORDER}`, borderRadius: 6, cursor: "pointer", fontFamily: "inherit", fontWeight: 600 }}
      >
        Undo
      </button>
    </div>
  );
}
