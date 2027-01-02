import type { PlanDocumentV1 } from "@omnitwin/types/plan-document";
import { detailsOf, eventText } from "./event.js";
import { fieldsOf, MEMBER_FIELDS, PIECE_FIELDS, SET_FIELDS } from "./piece-fields.js";
import { isCounter, isFields, parsed, type StudioTexts } from "./studio-texts.js";

/** What Studio is given of a plan, each under its record's own name: null for a record that must not be there. */
export interface PlacedTexts extends StudioTexts { readonly room: string; readonly seed: string }

/**
 * A document as Studio's records of this plan (contract 3.7). `before` are the texts it replaces, null for one that is
 * not there: only the count of the room's writes goes on from there, what was selected in it stays selected while it
 * stands, and what somebody wrote down for themselves beside an event is left where it is.
 */
export function placeDocument(document: PlanDocumentV1, planId: string, savedAt: string, before: Pick<StudioTexts, "room" | "event">): PlacedTexts {
  const { room: { pieces, tableSets }, rigidGroups, counts: { plannedGuests }, brief } = document;
  const old = before.room === null ? undefined : parsed(before.room);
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
    event: eventText(brief === null ? null : detailsOf(brief), planId, [before.event]),
    // With this marker there Studio makes no sample guest list.
    seed: "true",
  };
}

/** Nothing of Studio's may carry the mark of a held note, and no held piece an emptier note than the server has (3.7; 4.6). */
function placed(piece: { readonly noteHeld?: true | undefined }, named: Readonly<Record<string, true>>): Readonly<Record<string, unknown>> {
  const { notes, ...rest } = fieldsOf(piece, named);
  return notes === undefined || piece.noteHeld === true ? rest : { ...rest, notes };
}
