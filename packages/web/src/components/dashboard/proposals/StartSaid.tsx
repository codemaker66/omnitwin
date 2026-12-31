import { useRef, type ReactElement } from "react";
import { ActivityIndicator } from "../../shared/Activity.js";
import { stepSaid, type SaidWhere, type StartStep } from "./start-from-enquiry.js";

/** What the desk says of a proposal opened from its enquiry, in one of the places where it says it. The region is always on
 *  the page, so that each step is heard as it comes. */
export function StartSaid({ step, where, onAgain }: {
  readonly step: StartStep | null;
  readonly where: Exclude<SaidWhere, "list">;
  /** Tries again what could not be read. */
  readonly onAgain?: () => void;
}): ReactElement {
  const rootRef = useRef<HTMLDivElement>(null);
  const told = step === null ? null : stepSaid(step);
  const said = told?.where === where ? told : null;
  return (
    <div className="pr-start" data-where={where} ref={rootRef} tabIndex={-1} data-testid={`start-${where}`}>
      <p role="status" aria-atomic="true" data-alarm={said?.alarm}>
        {said !== null && <>{said.works === true && <ActivityIndicator size={20} />}<span key={said.words}>{said.words}</span></>}
      </p>
      {said?.again === true && onAgain !== undefined && (
        <button type="button" className="enq-quiet" data-testid="start-again" onClick={() => {
          // The button goes with what it answers: the keyboard waits where the next words come.
          rootRef.current?.focus({ preventScroll: true });
          onAgain();
        }}>
          Try again
        </button>
      )}
    </div>
  );
}
