import { useId, useLayoutEffect, useRef, type MutableRefObject, type ReactElement } from "react";
import { X } from "lucide-react";
import { ActivityStatus } from "../../../components/shared/Activity.js";
import { nightName } from "../../../lib/night-kept.js";
import { loadPageAgain } from "../../../route-error-boundary.js";
import type { NightCloseProps } from "./NightClose.js";
import { passedNight } from "./night-facts.js";
import { useNightPanelCode } from "./night-panel-code.js";

// ---------------------------------------------------------------------------
// The night's place on the board: its bar, its date and the way back, on the
// board's own code, so that a press is answered at once and always. What it
// holds is fetched ahead by the board (night-panel-code.ts), and asked for
// here where it has not come.
// ---------------------------------------------------------------------------

function titleOf({ day, last, nowMs, clock }: NightCloseProps, closed: boolean, closeWaits: boolean): string {
  if (closed) return closeWaits ? "Closed here, not sent yet" : "The night is closed";
  return last ? `Close ${passedNight(day, nowMs, clock)}` : "Close the night";
}

export function NightPanel({ id, night, closed, closeWaits, closeLabel, takesFocus, onClose }: {
  readonly id: string;
  readonly night: NightCloseProps;
  readonly closed: boolean;
  /** The close is only on this device: the venue does not have it yet. */
  readonly closeWaits: boolean;
  readonly closeLabel: string;
  /** Set by the press that opened it where the panel stands away from its line: the keyboard goes to it, once. */
  readonly takesFocus: MutableRefObject<boolean>;
  readonly onClose: () => void;
}): ReactElement {
  const { component: Night, failed, retry } = useNightPanelCode();
  const titleId = useId();
  const sectionRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!takesFocus.current) return;
    takesFocus.current = false;
    sectionRef.current?.focus({ preventScroll: true });
  }, [takesFocus]);
  const name = nightName(night.day);
  return (
    <section ref={sectionRef} id={id} className="dayboard-detail night-panel" data-register="forest" aria-labelledby={titleId} tabIndex={-1}>
      <div className="dayboard-detail-bar">
        <p className="dayboard-detail-room">{`${name.charAt(0).toUpperCase()}${name.slice(1)}`}</p>
        {/* Not "Close", as on the board's other panels: in this one that word closes the night. */}
        <button type="button" className="dayboard-detail-close" onClick={onClose} aria-label={closeLabel}>
          <X size={16} aria-hidden="true" />Hide
        </button>
      </div>
      <h2 id={titleId} className="dayboard-detail-title">{titleOf(night, closed, closeWaits)}</h2>
      {Night !== null && <Night key={`${night.venueId}|${night.day}|${night.person.id}`} {...night} />}
      {Night === null && failed === null && <div className="night-panel-wait"><ActivityStatus>Opening the night…</ActivityStatus></div>}
      {Night === null && failed === "unreachable" && (
        <div className="night-panel-wait" role="alert">
          <p>The night could not be opened here. The connection may be gone. What you have pressed before stays on this device.</p>
          <button type="button" className="dayboard-seen-button" onClick={retry}>Try again</button>
        </div>
      )}
      {Night === null && failed === "only-a-new-page" && (
        <div className="night-panel-wait" role="alert">
          <p>The night could not be opened here, though there is a connection. Load the page again to open it. What you have pressed before stays on this device.</p>
          <button type="button" className="dayboard-seen-button" onClick={() => { void loadPageAgain(); }}>Load the page again</button>
        </div>
      )}
    </section>
  );
}
