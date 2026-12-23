import { DIETARY_NOTE_RETENTION } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// How long a layout keeps its guests' allergy note, in words (T-1016)
//
// What the API's nightly pass does (services/dietary-retention.ts), and nothing
// else. The sheet used to give the period after an event alone, which said
// nothing to somebody whose event has no date yet.
// ---------------------------------------------------------------------------

const DAYS = String(DIETARY_NOTE_RETENTION.daysAfterEvent);
/** In whole months, as the privacy policy says it. */
const MONTHS = String(Math.round(DIETARY_NOTE_RETENTION.daysWithoutEvent / 30.4));

export const KEPT_AFTER_THE_EVENT = `${DAYS} days after the event`;
export const KEPT_WITHOUT_AN_EVENT = `${MONTHS} months after the layout last changed`;
/** A layout planned for a day nobody has booked yet keeps its note for that day. */
export const KEPT_FOR_A_LATER_DATE = `If an enquiry sent with this layout asks for a later date, the note stays until ${DAYS} days after that date.`;
