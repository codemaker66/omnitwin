import type { PlanDocumentV1 } from "@omnitwin/types/plan-document";
import { fieldsOf, MEMBER_FIELDS, PIECE_FIELDS, SET_FIELDS } from "./piece-fields.js";
import { isCounter, isFields, parsed, type StudioTexts } from "./studio-texts.js";

/** What Studio is given of a plan, each under its record's own name: null for a record that must not be there. */
export interface PlacedTexts extends StudioTexts { readonly room: string; readonly seed: string }

/**
 * A document as Studio's records (contract 3.7). `before` is the text of the room it replaces, if there is one: only
 * the count of its writes goes on from there, and what was selected in it stays selected while it stands.
 */
export function placeDocument(document: PlanDocumentV1, savedAt: string, before: string | null): PlacedTexts {
  const { room: { pieces, tableSets }, rigidGroups, counts: { plannedGuests } } = document;
  const old = before === null ? undefined : parsed(before);
  const { rev, selected } = isFields(old) ? old : {};
  const objects = pieces.map((piece) => ({
    ...placed(piece, PIECE_FIELDS), ...(piece.stacked === undefined ? {} : { stacked: piece.stacked.map((member) => placed(member, MEMBER_FIELDS)) }),
  }));
  return {
    room: JSON.stringify({
      objects,
      // No list is not an empty one: Studio works out the sets of a room that has no list.
      ...(tableSets === null ? {} : { groups: tableSets.map((set) => fieldsOf(set, SET_FIELDS)) }),
      // Never 1, which is how Studio's own sample room is told from a plan's.
      rev: isCounter(rev) && isCounter(rev + 1) ? rev + 1 : 2,
      when: savedAt,
      selected: pieces.some(({ id }) => id === selected) ? selected : null,
    }),
    groups: rigidGroups === null ? null : JSON.stringify({ version: 1, current: rigidGroups.current, prior: rigidGroups.prior }),
    count: plannedGuests === null ? null : JSON.stringify({ n: plannedGuests }),
    // With this marker there Studio makes no sample guest list.
    seed: "true",
  };
}

/** Nothing of Studio's may carry the mark of a held note, and no held piece an emptier note than the server has (3.7; 4.6). */
function placed(piece: { readonly noteHeld?: true | undefined }, named: Readonly<Record<string, true>>): Readonly<Record<string, unknown>> {
  const { notes, ...rest } = fieldsOf(piece, named);
  return notes === undefined || piece.noteHeld === true ? rest : { ...rest, notes };
}
