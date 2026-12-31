import type { ReactElement } from "react";
import { MapPin } from "lucide-react";
import { NAMES_CAN_BE_NEEDS, planNoteSays, type ChairNote } from "@omnitwin/types";

/** The headings over what somebody typed on single chairs, on the page and on the copy it prints. */
export const CHAIR_NOTES_HEADING = "Notes on chairs";
export const CHAIR_NAMES_HEADING = "Names on chairs";

/** More than this can be put away: ten of them fill most of a phone, above every page of the list. */
const KEPT_OPEN = 3;
export const isLong = (entries: readonly ChairNote[]): boolean => entries.length > KEPT_OPEN;

export const chairsCounted = (count: number): string => (count === 1 ? "1 chair" : `${String(count)} chairs`);

/** A list of either kind, and whether it is open. */
export interface ChairList {
  readonly entries: readonly ChairNote[];
  readonly open: boolean;
  /** How many there are where `entries` are only those that a search has found: they stand open, and the search puts them away. */
  readonly foundOf?: number;
  readonly onOpen: (open: boolean) => void;
}

/**
 * The planner's words on single chairs. The setup list counts a chair at a
 * table in its table's line ("… with 10 chairs"), so its note has no line of
 * its own, and of a row of chairs the line does not say which one is meant.
 * They stand above the list, on every page and under every filter of it. The
 * sheet does not say at which table a chair stands: its number on the plan
 * does, the same number as on the printed sheet. What only says who sits there
 * has a list of its own, so that an allergy is not looked for among the names.
 */
export function ChairNotes({ notes, names, shownNote, onShow }: {
  readonly notes: ChairList;
  readonly names: ChairList;
  readonly shownNote: string | null;
  /** The note that somebody looks for, and the button that they pressed. */
  readonly onShow: (note: string, pressed: HTMLElement) => void;
}): ReactElement | null {
  return <>
    {([["note", CHAIR_NOTES_HEADING, notes], ["name", CHAIR_NAMES_HEADING, names]] as const).map(([kind, heading, { entries, open, foundOf, onOpen }]) => entries.length > 0
      && <section key={kind} className="hkf-chair-notes" aria-labelledby={`hkf-chair-${kind}s-title`}>
        <div className="hkf-chair-notes-head">
          <h3 id={`hkf-chair-${kind}s-title`} className="hkf-overline">{heading}</h3>
          {foundOf !== undefined ? <span className="hkf-chair-notes-found">{`${String(entries.length)} of ${String(foundOf)} found`}</span> : isLong(entries) && <button type="button" onClick={() => { onOpen(!open); }}>{open ? `Hide these ${kind}s` : `Show the ${String(entries.length)} ${kind}s on chairs`}</button>}
        </div>
        {kind === "name" && foundOf === undefined && isLong(entries) && <p className="hkf-chair-notes-care">{`${NAMES_CAN_BE_NEEDS} Read these too.`}</p>}
        {(open || foundOf !== undefined || !isLong(entries)) && <ul>{entries.map(({ number, note, chairs, since }) => <li key={note} className={note === shownNote ? "hkf-highlighted" : undefined}>
          <span className={`hkf-note-number${kind === "name" ? " is-name" : ""}`}>{number}</span>
          <span className="hkf-chair-note">{planNoteSays(note, since)}<small>{chairsCounted(chairs.length)}</small></span>
          <button type="button" className="hkf-locate" aria-label={`Locate ${kind} ${String(number)}${kind === "name" ? `, ${note},` : ""} on floor plan`} aria-pressed={note === shownNote} onClick={(event) => { onShow(note, event.currentTarget); }}><MapPin size={16} aria-hidden="true" /></button>
        </li>)}</ul>}
      </section>)}
  </>;
}
