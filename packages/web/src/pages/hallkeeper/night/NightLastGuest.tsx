import { useId, type FormEvent, type ReactElement } from "react";
import { ActivityIndicator } from "../../../components/shared/Activity.js";
import type { GuestTimeOffered } from "./last-guest-time.js";

// ---------------------------------------------------------------------------
// When the last guest left: one time field that already holds a likely time,
// said to be a suggestion until somebody saves it, or the saved one, to change.
// ---------------------------------------------------------------------------

export interface NightLastGuestProps {
  /** As typed, or null while the field holds only what it was given. */
  readonly typed: string | null;
  readonly offered: GuestTimeOffered | null;
  /** The saved time, where that is being changed. */
  readonly saved: string | null;
  readonly busy: boolean;
  readonly problem: string;
  readonly onType: (typed: string) => void;
  /** Somebody is at the field: it stays where it is, whatever comes in. */
  readonly onReach: () => void;
  readonly onSave: () => void;
  /** Puts the form away, where the night can do without it. */
  readonly onLeave: (() => void) | null;
}

export function NightLastGuest({ typed, offered, saved, busy, problem, onType, onReach, onSave, onLeave }: NightLastGuestProps): ReactElement {
  const id = useId();
  const suggested = typed === null && saved === null && offered !== null;
  const press = (event: FormEvent): void => {
    event.preventDefault();
    if (!busy) onSave();
  };
  return (
    <form className="night-guest" onSubmit={press} noValidate>
      <label htmlFor={id}>When the last guest left</label>
      <div className="night-guest-row">
        <input
          id={id}
          type="time"
          data-focus="guest-time"
          data-suggested={suggested ? "true" : undefined}
          value={typed ?? saved ?? offered?.clock ?? ""}
          aria-invalid={problem !== ""}
          aria-describedby={`${id}-from ${id}-problem`}
          onFocus={onReach}
          onChange={(event) => { onType(event.target.value); }}
        />
        <button type="submit" className="night-button" aria-busy={busy} aria-disabled={busy}>
          {busy && <ActivityIndicator size={14} />}
          Save
        </button>
        {onLeave !== null && <button type="button" className="night-quiet" onClick={onLeave}>Leave it as it is</button>}
      </div>
      <p id={`${id}-from`} className="night-hint">{suggested ? `Suggested: ${offered.clock}, ${offered.from}.` : typed === null || typed === "" ? "" : "Not saved yet."}</p>
      <p id={`${id}-problem`} className="night-problem" role="status">{problem}</p>
    </form>
  );
}
