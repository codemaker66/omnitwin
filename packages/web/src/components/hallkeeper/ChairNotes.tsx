import type { ReactElement } from "react";
import { MapPin } from "lucide-react";
import { MORE_THAN_A_NAME, NAMES_CAN_BE_NEEDS, READ_THE_WORDS, planNoteSays, type ChairNote } from "@omnitwin/types";

/** The headings over what somebody typed on single chairs, on the page and on the copy it prints; between them stands MORE_THAN_A_NAME. */
export const CHAIR_NOTES_HEADING = "Notes on chairs";
export const CHAIR_NAMES_HEADING = "Names on chairs";

/** More than this can be put away: ten of them fill most of a phone, above every page of the list. */
const KEPT_OPEN = 3;
export const isLong = (entries: readonly ChairNote[]): boolean => entries.length > KEPT_OPEN;
/** Said over a list whose numbers the plan has no room for all at once. */
const PRESS_ONE = "Press the pin beside one to see its chair.";
/** So many that a search has found stand open where their list is put away, and no more: one that finds half the hall has found nobody. */
const FOUND_MAX = 10;

export const chairsCounted = (count: number): string => (count === 1 ? "1 chair" : `${String(count)} chairs`);
/** What is read under its number: it is looked for in these words, and not in a note that the venue has changed since. */
export const said = ({ note, since, called }: ChairNote): string => planNoteSays(note, since, called);
const chairsOf = (entries: readonly ChairNote[]): number => entries.reduce((sum, { chairs }) => sum + chairs.length, 0);

/** The three lists, in the order in which they are read, and what one entry of each is called on the plan and at its pin. */
export const CHAIR_LISTS = [
  { kind: undefined, id: "notes", one: "Note", heading: CHAIR_NOTES_HEADING, care: null },
  { kind: "unsure", id: "words", one: "Words", heading: MORE_THAN_A_NAME, care: READ_THE_WORDS },
  { kind: "name", id: "names", one: "Name", heading: CHAIR_NAMES_HEADING, care: `${NAMES_CAN_BE_NEEDS} Read these too.` },
] as const;
export type ChairListId = typeof CHAIR_LISTS[number]["id"];
export const calledOnPlan = (kind: ChairNote["kind"]): string => CHAIR_LISTS.find((list) => list.kind === kind)?.one ?? "Note";

/** Which of the lists somebody has open. */
export type OpenLists = Readonly<Record<ChairListId, boolean>>;

/** What a search has found on chairs, in a sentence: a list above it can be put away, or out of sight. */
export function foundOnChairs(entries: readonly ChairNote[], finds: ((words: string) => boolean) | null): string {
  if (finds === null || entries.length === 0) return "";
  const count = (kind: ChairNote["kind"]): number => entries.filter((entry) => entry.kind === kind && finds(said(entry))).length;
  const notes = count(undefined), unsure = count("unsure"), names = count("name");
  if (notes + unsure + names === 0) return "No chair has these words on it.";
  return `Found on chairs: ${[
    ...(notes === 0 ? [] : [notes === 1 ? "1 note" : `${String(notes)} notes`]),
    ...(unsure === 0 ? [] : [`${String(unsure)} that may be more than a name`]),
    ...(names === 0 ? [] : [names === 1 ? "1 name" : `${String(names)} names`]),
  ].join(", ")}.`;
}

/**
 * The planner's words on single chairs. The setup list counts a chair at a
 * table in its table's line ("... with 10 chairs"), so its note has no line of
 * its own, and of a row of chairs the line does not say which one is meant.
 * They stand above the list, on every page and under every filter of it. The
 * sheet does not say at which table a chair stands: its number on the plan
 * does, the same number as on the printed sheet. What only says who sits there
 * has a list of its own, so that an allergy is not looked for among the names,
 * and before it stands what may be more than a name, to be read.
 *
 * Of names on more chairs than the plan has room for, it shows the number of
 * the one that is pressed; the printed seating plan has them all. A search
 * picks out whom it finds. The notes stay whole under it, and so does a short
 * list; of a long one it leaves what it has found.
 */
export function ChairNotes({ entries, open, onOpen, finds, shownNote, onShow }: {
  readonly entries: readonly ChairNote[];
  readonly open: OpenLists;
  readonly onOpen: (list: ChairListId, open: boolean) => void;
  /** What somebody looks for in the list below. Null where they look for nothing. */
  readonly finds: ((words: string) => boolean) | null;
  readonly shownNote: string | null;
  /** The note that somebody looks for, and the button that they pressed. */
  readonly onShow: (note: string, pressed: HTMLElement) => void;
}): ReactElement {
  return <>
    {CHAIR_LISTS.map(({ kind, id, one, heading, care }) => {
      const all = entries.filter((entry) => entry.kind === kind), long = isLong(all), isOpen = open[id] || !long;
      if (all.length === 0) return null;
      const found = finds === null ? [] : all.filter((entry) => finds(said(entry))), few = found.length > 0 && found.length <= FOUND_MAX;
      // Of a list that is put away, and of a long one that is no list of notes, only what is found.
      const picked = finds !== null && (isOpen ? long && kind !== undefined : few);
      const shown = picked ? found : isOpen ? all : [];
      const which = finds !== null && found.length > FOUND_MAX ? { entries: found, found: " found" } : { entries: all, found: "" };
      return <section key={id} className="hkf-chair-notes" aria-labelledby={`hkf-chair-${id}-title`}>
        <div className="hkf-chair-notes-head">
          <h3 id={`hkf-chair-${id}-title`} className="hkf-overline">{heading}</h3>
          {picked && <span className="hkf-chair-notes-found">{`${String(found.length)} of ${String(all.length)} found`}</span>}
          {long && (isOpen || !picked) && <button type="button" onClick={() => { onOpen(id, !open[id]); }}>
            {isOpen ? `Hide these ${id}` : kind === "unsure" ? `Show the words${which.found} on ${chairsCounted(chairsOf(which.entries))}` : `Show the ${String(which.entries.length)} ${id}${which.found} on chairs`}
          </button>}
        </div>
        {care !== null && !picked && <p className="hkf-chair-notes-care">{care}{isOpen && shown.some(({ onPlan }) => !onPlan) && ` ${PRESS_ONE}`}</p>}
        {shown.length > 0 && <ul className={kind === undefined ? undefined : "is-short"}>{shown.map((entry) => { const { number, note, chairs } = entry, words = said(entry), counted = kind === undefined || chairs.length > 1, marked = !picked && found.includes(entry); return <li key={note} className={note === shownNote ? "hkf-highlighted" : undefined}>
          <span className={`hkf-note-number${kind === undefined ? "" : " is-name"}`}>{number}</span>
          <span className="hkf-chair-note">{words}{(counted || marked) && <small>{counted && chairsCounted(chairs.length)}{counted && marked && " · "}{marked && <strong>found</strong>}</small>}</span>
          <button type="button" className="hkf-locate" aria-label={`Locate ${one.toLowerCase()} ${String(number)}${kind === undefined ? "" : `, ${note},`} on floor plan`} aria-pressed={note === shownNote} onClick={(event) => { onShow(note, event.currentTarget); }}><MapPin size={16} aria-hidden="true" /></button>
        </li>; })}</ul>}
      </section>;
    })}
  </>;
}
