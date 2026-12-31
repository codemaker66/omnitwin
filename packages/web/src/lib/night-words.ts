import type { Night } from "@omnitwin/types";
import { PHOTO_NOT_TAKEN, PHOTO_UNREADABLE, type NightRow, type ThingRow } from "./night-kept.js";
import type { NightHold } from "./night-outbox.js";
import type { NightDevice } from "./night-shelf.js";

// ---------------------------------------------------------------------------
// night-words: what a person reads of a press that did not simply go, and
// what they can do about it: refused, held up, or not kept by the device
//
// Each sentence was written against the state in which the venue sends that
// refusal. A refused press was not kept by the venue; but one sent twice,
// because its first answer was lost, may have been kept and changed since. So
// no sentence says that the venue never had it.
// ---------------------------------------------------------------------------

export type NightRemedy =
  /** Read the venue's version beside theirs, and say which it is to be. */
  | "choose"
  /** Send it again as it is: `again`. */
  | "again"
  /** Correct it in the form, then `again` with what changed. */
  | "correct"
  /** Send it as a new thing: `asNew`. */
  | "as-new"
  /** Send it without its photographs: `withoutPhotographs`. */
  | "without-photographs"
  /** Close the night now: a new press. */
  | "close"
  /** Copy its words, for the office. */
  | "copy";

export interface NightRefused {
  /** What happened, and what it means for the person. */
  readonly words: string;
  /** What they can do, the likeliest first. Taking it off this device is always possible beside these. */
  readonly remedies: readonly NightRemedy[];
}

/** Of a night that has passed for the floor, a page gives the office the close alone, for the month that the venue takes it. */
function overWords(row: NightRow, office: boolean): string {
  if (office) return "That night is too long ago to write on now.";
  const late = "It is too late to change that night from here";
  if (row.kind === "close") return `${late}. The office can still close it on the Nights page, up to a month after it, if anything is written on it.`;
  const tell = row.kind === "thing" ? " Copy your words and give them to the office yourself." : row.kind === "remove" ? " Tell them what is wrong with it." : "";
  return `${late}, and no page lets the office do it either.${tell}`;
}

function goneWords(row: ThingRow): string {
  const lost = row.photos.filter((photo) => photo.picture === null).length;
  if (lost === 0) return "";
  return ` ${lost === 1 ? "A photograph that was with it has" : "The photographs that were with it have"} gone with it.`;
}

/**
 * The words and the ways on for one refused press. `night` is that night as it
 * was read after the refusal, or null while it has not been: a choice between
 * two versions needs it, so without it the page reads it first.
 */
export function readRefusal(row: NightRow, night: Night | null, office: boolean): NightRefused {
  const code = row.refused?.code ?? "";
  const said = row.refused?.message ?? "";
  switch (code) {
    case "NIGHT_ITEM_CHANGED": {
      const stands = night === null || !("itemId" in row) ? undefined : night.items.find(({ id }) => id === row.itemId);
      // Changed, and since then taken away.
      if (night !== null && stands === undefined) return missing(row);
      return row.kind === "remove"
        ? { words: "This has been changed elsewhere, so it was not taken away. Read it as it is now, then take it away again or leave it.", remedies: ["choose"] }
        : { words: "This has been changed since you opened it. Read both, and choose which it is to be.", remedies: ["choose"] };
    }
    case "NIGHT_ITEM_REMOVED":
    case "NIGHT_ITEM_NOT_FOUND": return missing(row, said);
    case "NIGHT_ITEM_ID_USED": return { words: "The venue could not tell this from another thing. Send it as a new one.", remedies: ["as-new", "copy"] };
    case "NIGHT_ITEM_DECIDED": return {
      words: `The office has looked at this one, so only the office can change it now. ${row.kind === "remove" ? "It stays as it is." : "Your change was not made: copy your words for them."}`,
      remedies: row.kind === "remove" ? [] : ["copy"],
    };
    case "NIGHT_ITEM_NOT_YOURS": return { words: said, remedies: row.kind === "remove" ? [] : ["copy"] };
    case "NIGHT_OVER": return { words: overWords(row, office), remedies: row.kind === "thing" ? ["copy"] : [] };
    case "NIGHT_FULL": return { words: `${said} This one was not added. Take one away that is not needed, then send this again.`, remedies: ["again", "copy"] };
    case "NIGHT_PHOTO_GONE": return { words: "One of its photographs is no longer at the venue, and sending it again did not help.", remedies: ["without-photographs", "correct", "copy"] };
    case PHOTO_UNREADABLE: return { words: "This device can no longer read one of its photographs. Take it again, or send this without.", remedies: ["correct", "without-photographs", "copy"] };
    case PHOTO_NOT_TAKEN: return { words: "The venue would not take one of its photographs. Take another, or send this without.", remedies: ["correct", "without-photographs", "copy"] };
    case "NIGHT_BOOKING_NOT_THERE":
    case "NIGHT_ROOM_NOT_THERE": return { words: said, remedies: ["correct", "copy"] };
    case "NIGHT_CHANGED": return { words: said, remedies: ["choose"] };
    case "NIGHT_LAST_GUEST_NOT_THAT_NIGHT": return { words: said, remedies: ["correct"] };
    case "NIGHT_REOPENED_SINCE": return { words: said, remedies: ["close"] };
    case "NIGHT_CLOSE_NOT_YOURS":
    case "NIGHT_REVIEWED": return { words: said, remedies: [] };
    case "NIGHT_CLOCK_AHEAD": return { words: said, remedies: ["again"] };
    case "NIGHT_NOT_YET": return { words: "By this device’s clock that night has not begun. Put the clock right, then send this again.", remedies: ["again"] };
    case "NIGHT_CLOSE_NOT_FOUND": return { words: "The close you opened again is not on that night. Read the night again.", remedies: [] };
    case "IDEMPOTENCY_KEY_REUSED": return { words: "The venue could not tell this close from another. Close the night again.", remedies: ["close"] };
    default: return {
      words: "The venue did not take this as it is.",
      remedies: row.kind === "thing" ? ["correct", "copy"] : row.kind === "guest" ? ["correct"] : row.kind === "close" ? ["close"] : ["again"],
    };
  }
}

/** The thing it was about is not on the night any more. */
function missing(row: NightRow, said = "Somebody has taken this away since you opened it."): NightRefused {
  if (row.kind !== "thing") return { words: "It is not on that night any more.", remedies: [] };
  const first = row.refused?.code === "NIGHT_ITEM_NOT_FOUND" ? "This is not on that night any more." : said;
  const more = first.includes("Write it as a new one") ? "" : " Write it as a new one if it should stay.";
  return { words: `${first}${more}${goneWords(row)}`, remedies: ["as-new", "copy"] };
}

/** Why presses wait, said once for the night. Each stays true for as long as the hold stands. */
export const HOLD_WORDS: Readonly<Record<NightHold, string>> = {
  "no-answer": "The venue cannot be reached from here just now. What you pressed waits here and is sent as soon as it can be.",
  "signed-out": "Your sign-in has run out. What you pressed waits here: sign in again and it is sent.",
  "not-allowed": "This sign-in may not write on this venue’s nights now. What you pressed waits here. Ask the office.",
  "too-many": "The venue is asking for a pause. What you pressed waits here and is sent by itself in a moment.",
  venue: "The venue’s system could not take this just now. What you pressed waits here and is tried again every half minute.",
  photograph: "A photograph could not be stored. It waits here with its words, and so does everything pressed after it. It is tried again every half minute.",
};

/** How the device keeps what is pressed, where that is not simply that it does. Null: nothing to say. */
export const DEVICE_WORDS: Readonly<Record<NightDevice, string | null>> = {
  reading: null,
  keeps: null,
  "keeps-nothing": "This device keeps nothing once this page is closed. What you press is sent from this page only: stay on it until nothing waits.",
  "could-not-keep": "This device could not keep what you pressed: it may be full. It is on this page only: stay on it until the venue has it, or you have read why not.",
  unread: "This device does not say what waits on it from before. What you press now is sent as usual.",
};
