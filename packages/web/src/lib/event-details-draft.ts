import type { DoorEvent, DoorScheduleEntry, EventInstructions, PhaseDeadline } from "@omnitwin/types";
import { NO_TIME_YET, isWholeTime } from "./event-details-times.js";

// ---------------------------------------------------------------------------
// What is still missing on the Event details sheet, said before Save (T-1016)
//
// A save sends the whole sheet, and the API refuses all of it over one field it
// can't take. So the sheet says, beside the field, what would be refused, and
// waits; and it leaves out what somebody has only added and not touched, saying
// that too. Nothing is saved in place of what was not given.
// ---------------------------------------------------------------------------

/** As the sheet adds them: nothing on them is anybody's answer yet. */
export const NEW_DEADLINE: PhaseDeadline = { phase: "furniture", deadline: NO_TIME_YET, reason: "" };
export const NEW_DOOR_EVENT: DoorEvent = { at: NO_TIME_YET, kind: "open", note: "" };

const isBlankDeadline = ({ phase, deadline, reason }: PhaseDeadline): boolean =>
  phase === NEW_DEADLINE.phase && deadline === NO_TIME_YET && reason.trim() === "";
const isBlankEvent = ({ at, kind, note }: DoorEvent): boolean =>
  kind === NEW_DOOR_EVENT.kind && at === NO_TIME_YET && note.trim() === "";

/** The draft without the rows that were added and never touched. */
export function withoutBlankRows(draft: EventInstructions): EventInstructions {
  return {
    ...draft,
    phaseDeadlines: draft.phaseDeadlines.filter((one) => !isBlankDeadline(one)),
    doorSchedule: draft.doorSchedule === null ? null : {
      ...draft.doorSchedule,
      entries: draft.doorSchedule.entries.map((door): DoorScheduleEntry => ({ ...door, events: door.events.filter((one) => !isBlankEvent(one)) })),
    },
  };
}

/** Something the sheet says about one field of the draft, beside it. */
export interface DraftNote {
  /** The field's place: "phaseDeadlines.0.deadline". */
  readonly at: string;
  /** `holds`: nothing can be saved until it is put right. `leftOut`: a save leaves it out. */
  readonly kind: "holds" | "leftOut";
  readonly words: string;
  /** The same for somebody who cannot see the field, by Save; null where it holds nothing up. */
  readonly bySave: string | null;
}

const NEEDS_A_TIME = "Needs a date and a time.";
const LEFT_OUT_WITHOUT_A_TIME = "Left out until it has a date and a time.";

/** What the sheet says about the draft as it stands, in the sheet's own order. */
export function draftNotes(draft: EventInstructions): readonly DraftNote[] {
  const time = (at: string, whole: string, blank: boolean, bySave: string): readonly DraftNote[] => {
    if (isWholeTime(whole)) return [];
    return [blank ? { at, kind: "leftOut", words: LEFT_OUT_WITHOUT_A_TIME, bySave: null } : { at, kind: "holds", words: NEEDS_A_TIME, bySave }];
  };
  return [
    ...draft.phaseDeadlines.flatMap((one, i) =>
      time(`phaseDeadlines.${String(i)}.deadline`, one.deadline, isBlankDeadline(one), "A phase deadline needs a date and a time before this can be saved.")),
    ...(draft.doorSchedule?.entries ?? []).flatMap((door, i) => door.events.flatMap((one, j) =>
      time(`doorSchedule.entries.${String(i)}.events.${String(j)}.at`, one.at, isBlankEvent(one), "A door's opening or locking needs a date and a time before this can be saved."))),
  ];
}

/** Why the draft cannot be saved as it stands, in one sentence; null where it can. */
export function whySaveWaits(notes: readonly DraftNote[]): string | null {
  return notes.find(({ bySave }) => bySave !== null)?.bySave ?? null;
}
