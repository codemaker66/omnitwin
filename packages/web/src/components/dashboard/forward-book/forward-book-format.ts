import type { ForwardBookCheck, RoomForwardBook } from "@omnitwin/types";
import { venueDate } from "../enquiries/enquiry-desk-format.js";

// ---------------------------------------------------------------------------
// Words for the forward-book section (Blake, 17 October 2026: "hide date
// status until checked"). Pure: the section renders what these return, and
// the tests pin them. Each line says who stated a thing and when.
// ---------------------------------------------------------------------------

export type RoomDateState = "shown" | "hidden";

export interface RoomWords {
  readonly state: RoomDateState;
  /** What assistants and the website do for this room. */
  readonly label: string;
  /** Who said so, and when. */
  readonly provenance: string;
  /** The recorder's note, when the standing record has one. */
  readonly note: string | null;
}

function byWhom(name: string, iso: string): string {
  const when = venueDate(iso);
  return when === null ? name : `${name}, ${when}`;
}

/** Where a room stands, in words. Where assistants and the website do not
 *  answer for the venue at all (`served` false), a check shows no dates. */
export function roomWords(room: RoomForwardBook, served = true): RoomWords {
  if (room.current !== null) {
    return {
      state: served ? "shown" : "hidden",
      label: served ? "Dates shown" : "Checked, not shown",
      provenance: `Checked by ${byWhom(room.current.recordedByName, room.current.recordedAt)}`,
      note: room.current.note,
    };
  }
  const cleared = room.previous;
  if (cleared !== null && cleared.clearedAt !== null && cleared.clearedByName !== null) {
    return {
      state: "hidden",
      label: "Dates hidden",
      provenance: `Hidden by ${byWhom(cleared.clearedByName, cleared.clearedAt)}`,
      note: null,
    };
  }
  return { state: "hidden", label: "Dates hidden", provenance: "Not checked yet", note: null };
}

/** What recording a room's check does, said before it is saved. */
export function recordConsequence(roomName: string, served = true): string {
  return (served
    ? `Assistants and the website will start saying whether the ${roomName} has bookings on a date: booked, held, or nothing on our diary, within a minute of saving. `
    : `The check is kept, and no date is shown yet: assistants and the website do not answer for this venue. If they come to, they will say whether the ${roomName} has bookings on a date. `)
    + `Record this once every booking and option the venue holds for the ${roomName}, wherever it is kept, is on the Diary here.`;
}

/** What hiding a room's dates does, said before it is done. */
export function clearConsequence(roomName: string, served = true): string {
  if (!served) return `The check will no longer stand, so no date of the ${roomName} would be shown if assistants and the website came to answer for this venue. The record of the check is kept.`;
  return `Assistants and the website will stop saying whether the ${roomName} has bookings on a date, within a minute, and will tell people to ask the team instead. The record of the check is kept.`;
}

/** What the section is for, or, where nobody outside is answered, that no
 *  date is shown whatever is recorded. */
export function sectionWords(served: boolean): string {
  return served
    ? "AI assistants and the website say whether a room has bookings on a date only once someone has checked that every booking for that room is on the Diary. Until then they tell people to ask the team."
    : "AI assistants and the website do not answer for this venue, so none of its dates are shown to anyone outside. A check recorded here is kept, and shows no dates by itself.";
}

/** After a press whose answer never came: what the rooms, read again, say. */
export const UNCONFIRMED = {
  record: {
    missing: "We could not confirm that. Read again just now, this room has no check recorded. Record it again.",
    unread: "We cannot tell whether the check was recorded: no answer came, and the rooms could not be read again. Recording it again is safe.",
  },
  clear: {
    missing: "We could not confirm that. Read again just now, the check still stands. Press again.",
    unread: "We cannot tell whether that went through: no answer came, and the rooms could not be read again. Pressing again is safe.",
  },
} as const;

/** What a colleague did a moment ago, from the record a refusal carries. */
export function refusalWords(check: ForwardBookCheck): string {
  if (check.clearedAt !== null && check.clearedByName !== null) {
    return `${check.clearedByName} hid these dates a moment ago.`;
  }
  return `${check.recordedByName} recorded this check a moment ago.`;
}
