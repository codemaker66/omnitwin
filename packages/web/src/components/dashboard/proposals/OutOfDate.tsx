import { useState, type ReactElement } from "react";
import { ActivityIndicator } from "../../shared/Activity.js";
import { notReadWords, type ReadFailure } from "./use-after-limit.js";

/**
 * A record on screen that could not be read again after a change: what shows
 * is what was read before, so it says so and offers the read. It leaves with
 * the read that succeeds. `onRead` settles when its read has ended, and
 * `failure` is how the last one failed.
 */
export function OutOfDate({ what, failure = "failed", onRead }: {
  readonly what: string;
  readonly failure?: ReadFailure;
  readonly onRead: () => Promise<unknown>;
}): ReactElement {
  const [reading, setReading] = useState(false);
  const again = (): void => {
    if (reading) return;
    setReading(true);
    void onRead().finally(() => { setReading(false); });
  };
  return (
    <div className="pr-out-of-date" data-testid="out-of-date">
      <p className="enq-confirm__error" role="alert">
        {notReadWords(failure, `${what} could not be read again just now, so what shows here may be out of date.`, "Read it again",
          `${what.charAt(0).toLowerCase()}${what.slice(1)} could not be read again, and what shows here may be out of date`)}
      </p>
      <div className="enq-actions">
        <button type="button" className="enq-quiet" onClick={again} aria-disabled={reading} aria-busy={reading}>
          {reading && <ActivityIndicator size={18} />}
          {reading ? "Reading…" : "Read it again"}
        </button>
      </div>
    </div>
  );
}
