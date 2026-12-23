import type { CSSProperties, ReactElement } from "react";
import { GOLD, TEXT_SEC } from "../../constants/ui-palette.js";

// ---------------------------------------------------------------------------
// EventDetailsFieldNotes: what the Event details sheet has to say about one of
// its fields (T-1016), said where the field is and tied to it, so that a screen
// reader hears it on reaching the field.
// ---------------------------------------------------------------------------

export interface FieldNote {
  /** The field's place in the event details: "dayOfContact.email". */
  readonly at: string;
  /**
   * `notShown`: what is stored there can't be shown, said at the head of its section. Under the field: `holds`, nothing
   * can be saved until it is put right; `leftOut`, a save leaves it out; `room`, how much more fits in it.
   */
  readonly kind: "notShown" | "holds" | "leftOut" | "room";
  readonly words: string;
}

export interface FieldNotes {
  /** What a field carries so that its notes are read with it, after the element `also` where it has other words of its own. */
  readonly ties: (at: string, also?: string) => { readonly "aria-describedby": string | undefined; readonly "aria-invalid": true | undefined };
  /** What stands at the head of a section. */
  readonly atHead: (section: string) => readonly ReactElement[];
  /** What stands under a field. Outside its label, or it would be read out as part of its name. */
  readonly under: (at: string) => readonly ReactElement[];
}

/** The sheet's own way of saying something that is neither an error nor in passing. */
export const goldNoteStyle: CSSProperties = {
  fontSize: 12, color: GOLD, background: "rgba(201, 138, 91,0.08)", border: "1px solid rgba(201, 138, 91,0.2)", padding: 12, borderRadius: 6,
};

/** The sheet's own red for words, as beside a contact with no name: read on its card and on its tinted boxes alike. */
export const ERROR_INK = "#f87171";

/** `id` is unique to the sheet. */
export function fieldNotes(id: string, notes: readonly FieldNote[]): FieldNotes {
  const idOf = ({ at, kind }: FieldNote): string => `${id}-${kind}-${at}`;
  return {
    ties: (at, also) => {
      const about = notes.filter((note) => note.at === at).map(idOf);
      const ids = also === undefined ? about : [also, ...about];
      return {
        "aria-describedby": ids.length === 0 ? undefined : ids.join(" "),
        "aria-invalid": notes.some((note) => note.at === at && note.kind === "holds") || undefined,
      };
    },
    atHead: (section) => notes.filter(({ at, kind }) => kind === "notShown" && at.split(".")[0] === section).map((note) => (
      <p key={note.at} id={idOf(note)} style={{ ...goldNoteStyle, margin: "6px 0 8px", lineHeight: 1.45 }}>{note.words}</p>
    )),
    under: (at) => notes.filter((note) => note.at === at && note.kind !== "notShown").map((note) => (
      <p key={note.kind} id={idOf(note)} style={{ margin: "4px 0 0", fontSize: 12, lineHeight: 1.45, color: note.kind === "holds" ? ERROR_INK : TEXT_SEC }}>{note.words}</p>
    )),
  };
}
