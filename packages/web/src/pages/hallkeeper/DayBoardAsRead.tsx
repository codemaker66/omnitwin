import type { ReactElement, ReactNode } from "react";
import { correctedNowMs } from "../../lib/clock-offset.js";
import { formatWallTime } from "../diary/lib/board-time.js";

// ---------------------------------------------------------------------------
// From when a part of an opened function, or of the building, is, while it
// cannot be read again. The strip at the foot of the board says what happened
// and tries again; here it is the time alone, at the end of the heading's own
// line. It comes and goes by itself, and a line of its own pushed Arrived,
// Got it and the lock-up's ticks away from the finger on its way to them.
// ---------------------------------------------------------------------------

/** A section's heading, with from when the section is once that needs saying. */
export function AsReadHeading({ children, readAtMs, timeZone, what }: {
  /** The heading itself. */
  readonly children: ReactNode;
  /** When it was read (device clock); null while the last read stands. */
  readonly readAtMs: number | null;
  readonly timeZone: string;
  /** What is old, where it is not the whole section. */
  readonly what?: string;
}): ReactElement {
  return (
    <div className="dayboard-as-read-line">
      {children}
      {readAtMs !== null && (
        <span className="dayboard-as-read">
          {what === undefined ? "" : `${what} `}as read <span className="dayboard-as-read-at">at </span>{formatWallTime(correctedNowMs(readAtMs), timeZone)}
        </span>
      )}
    </div>
  );
}
