import type { CSSProperties, ReactElement } from "react";
import { GOLD } from "../../constants/ui-palette.js";

// ---------------------------------------------------------------------------
// EventDetailsFieldNotes: what the Event details sheet has to say about one of
// its fields (T-1016), said where the field is and tied to it, so that a screen
// reader hears it on reaching the field.
// ---------------------------------------------------------------------------

export interface FieldNote {
  /** The field's place in the event details: "dayOfContact.email". */
  readonly at: string;
  /** `notShown`: what is stored there can't be shown, said at the head of its section. */
  readonly kind: "notShown";
  readonly words: string;
}

export interface FieldNotes {
  /** What a field carries so that its notes are read with it, after the element `also` where it has other words of its own. */
  readonly ties: (at: string, also?: string) => { readonly "aria-describedby": string | undefined };
  /** What stands at the head of a section. */
  readonly atHead: (section: string) => readonly ReactElement[];
}

/** The sheet's own way of saying something that is neither an error nor in passing. */
export const goldNoteStyle: CSSProperties = {
  fontSize: 12, color: GOLD, background: "rgba(201, 138, 91,0.08)", border: "1px solid rgba(201, 138, 91,0.2)", padding: 12, borderRadius: 6,
};

/** `id` is unique to the sheet. */
export function fieldNotes(id: string, notes: readonly FieldNote[]): FieldNotes {
  const idOf = ({ at, kind }: FieldNote): string => `${id}-${kind}-${at}`;
  return {
    ties: (at, also) => {
      const about = notes.filter((note) => note.at === at).map(idOf);
      const ids = also === undefined ? about : [also, ...about];
      return { "aria-describedby": ids.length === 0 ? undefined : ids.join(" ") };
    },
    atHead: (section) => notes.filter(({ at, kind }) => kind === "notShown" && at.split(".")[0] === section).map((note) => (
      <p key={note.at} id={idOf(note)} style={{ ...goldNoteStyle, margin: "6px 0 8px", lineHeight: 1.45 }}>{note.words}</p>
    )),
  };
}
