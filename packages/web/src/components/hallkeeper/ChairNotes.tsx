import type { ReactElement } from "react";
import { MapPin } from "lucide-react";
import type { SeatedChairNote } from "@omnitwin/types";

/** The heading over the notes on the chairs at the tables, on the page and on the copy it prints. */
export const CHAIR_NOTES_HEADING = "On chairs at the tables";

/** More notes than this can be put away: ten of them fill most of a phone, above every page of the list. */
const KEPT_OPEN = 3;

export const chairsCounted = (count: number): string => (count === 1 ? "1 chair" : `${String(count)} chairs`);

/**
 * The planner's notes on single chairs at the tables. The setup list counts
 * such a chair in its table's line ("… with 10 chairs"), so its note has no
 * line of its own. It stands above the list, on every page and under every
 * filter of it. The sheet does not say at which table a chair stands: its
 * number on the plan does, the same number as on the printed sheet.
 */
export function ChairNotes({ notes, shownNote, onShow, putAway, onPutAway }: {
  readonly notes: readonly SeatedChairNote[];
  readonly shownNote: string | null;
  /** The note that somebody looks for, and the button that they pressed. */
  readonly onShow: (note: string, pressed: HTMLElement) => void;
  /** Whether somebody has put a long list away. A short one is always there. */
  readonly putAway: boolean;
  readonly onPutAway: (putAway: boolean) => void;
}): ReactElement | null {
  if (notes.length === 0) return null;
  const long = notes.length > KEPT_OPEN;
  return <section className="hkf-chair-notes" aria-labelledby="hkf-chair-notes-title">
    <div className="hkf-chair-notes-head">
      <h3 id="hkf-chair-notes-title" className="hkf-overline">{CHAIR_NOTES_HEADING}</h3>
      {long && <button type="button" onClick={() => { onPutAway(!putAway); }}>{putAway ? `Show the ${String(notes.length)} notes on chairs` : "Hide these notes"}</button>}
    </div>
    {!(long && putAway) && <ul>{notes.map(({ number, note, chairs }) => <li key={note} className={note === shownNote ? "hkf-highlighted" : undefined}>
      <span className="hkf-note-number">{number}</span>
      <span className="hkf-chair-note">{note}<small>{chairsCounted(chairs.length)}</small></span>
      <button type="button" className="hkf-locate" aria-label={`Locate note ${String(number)} on floor plan`} aria-pressed={note === shownNote} onClick={(event) => { onShow(note, event.currentTarget); }}><MapPin size={16} aria-hidden="true" /></button>
    </li>)}</ul>}
  </section>;
}
