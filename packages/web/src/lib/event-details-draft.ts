import { DayOfContactSchema, PROTECTED_PREMISES_NOTES_MAX, type DoorEvent, type DoorScheduleEntry, type EventInstructions, type PhaseDeadline } from "@omnitwin/types";
import { AS_FIRST_ADDED, placeInWords, readsTheSame } from "./event-details-saved-values.js";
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
export const NEW_DOOR: DoorScheduleEntry = { label: "", events: [] };
export const NEW_DOOR_EVENT: DoorEvent = { at: NO_TIME_YET, kind: "open", note: "" };

const isBlankDeadline = ({ phase, deadline, reason }: PhaseDeadline): boolean =>
  phase === NEW_DEADLINE.phase && deadline === NO_TIME_YET && reason.trim() === "";
const isBlankEvent = ({ at, kind, note }: DoorEvent): boolean =>
  kind === NEW_DOOR_EVENT.kind && at === NO_TIME_YET && note.trim() === "";

/**
 * A door with no label and nothing else on it, added on this sheet. One nobody has
 * touched since is still NEW_DOOR itself, as every change to a door makes a new
 * object, so it is known wherever it stands: a door below it may have been saved
 * since, or one above it taken off. Any other is told by its place. One of the
 * stored doors, which `opened` counts, is none: its label has been taken out, and
 * it is asked for. (Doors are added at the end, so a stored one stands no further
 * down than it was stored.)
 */
function isBlankDoor(door: DoorScheduleEntry, index: number, opened: EventInstructions | null): boolean {
  return door === NEW_DOOR
    || (door.label.trim() === "" && door.events.every(isBlankEvent) && index >= (opened?.doorSchedule?.entries.length ?? 0));
}

/**
 * The draft without what was only added. A section, a door, a deadline or a time
 * that nobody has touched since adding it holds nobody's answer, so it is no
 * change to save, nor one to ask about on closing. `opened` is the copy the sheet
 * stands on: a section the layout has already is sent as it stands, however empty,
 * so that a colleague's change inside it still meets this one field by field.
 */
export function withoutWhatIsBlank(draft: EventInstructions, opened: EventInstructions | null): EventInstructions {
  const doors = draft.doorSchedule === null ? null : {
    ...draft.doorSchedule,
    entries: draft.doorSchedule.entries
      .filter((door, i) => !isBlankDoor(door, i, opened))
      .map((door): DoorScheduleEntry => ({ ...door, events: door.events.filter((one) => !isBlankEvent(one)) })),
  };
  const onlyAdded = (key: "accessibility" | "dietary" | "doorSchedule", held: unknown): boolean =>
    (opened?.[key] ?? null) === null && readsTheSame(held, AS_FIRST_ADDED[key]);
  return {
    ...draft,
    phaseDeadlines: draft.phaseDeadlines.filter((one) => !isBlankDeadline(one)),
    accessibility: onlyAdded("accessibility", draft.accessibility) ? null : draft.accessibility,
    dietary: onlyAdded("dietary", draft.dietary) ? null : draft.dietary,
    doorSchedule: onlyAdded("doorSchedule", doors) ? null : doors,
  };
}

/** Something the sheet says about one field of the draft, beside it. */
export interface DraftNote {
  /** The field's place: "phaseDeadlines.0.deadline". */
  readonly at: string;
  /** `holds`: nothing can be saved until it is put right. `leftOut`: a save leaves it out. `room`: how much more fits. */
  readonly kind: "holds" | "leftOut" | "room";
  readonly words: string;
  /** The same for somebody who cannot see the field, by Save; null where it holds nothing up. */
  readonly bySave: string | null;
}

/** The longest text each of the sheet's text boxes can save (the API's own limits, which a case holds these to). */
export const TEXT_BOXES: readonly { readonly at: string; readonly max: number; readonly sent: (draft: EventInstructions) => string }[] = [
  { at: "specialInstructions", max: 4000, sent: (draft) => draft.specialInstructions },
  { at: "accessNotes", max: 1500, sent: (draft) => draft.accessNotes },
  { at: "accessibility.notes", max: 1000, sent: (draft) => draft.accessibility?.notes ?? "" },
  { at: "dietary.otherAllergies", max: 1000, sent: (draft) => draft.dietary?.otherAllergies ?? "" },
  { at: "protectedPremises.notes", max: PROTECTED_PREMISES_NOTES_MAX, sent: (draft) => (draft.protectedPremises?.notes ?? "").trim() },
];

const figures = (count: number): string => count.toLocaleString("en-GB");
const characters = (count: number): string => `${figures(count)} ${count === 1 ? "character" : "characters"}`;

/** A text's length as the API's limits count it: an emoji is one character, where String.length has two. */
const lengthOf = (text: string): number => Array.from(text).length;

/**
 * What a text box says as it fills. Everything typed or pasted stays in it: text
 * past the limit used to be cut off without a word, and an allergy at the end of
 * a pasted list went with it.
 */
function lengthNote(at: string, length: number, max: number): readonly DraftNote[] {
  if (length > max) {
    return [{ at, kind: "holds", words: `${characters(length - max)} over the ${figures(max)} that can be saved. Shorten it to save.`, bySave: `Too long to save: ${placeInWords(at.split(".")) ?? "a text on this sheet"}.` }];
  }
  return max - length <= max / 10 ? [{ at, kind: "room", words: `${characters(max - length)} left of ${figures(max)}.`, bySave: null }] : [];
}

const NEEDS_A_TIME = "Needs a date and a time.";
const LEFT_OUT_WITHOUT_A_TIME = "Left out until it has a date and a time.";

function labelNote(at: string, door: DoorScheduleEntry, blank: boolean): readonly DraftNote[] {
  if (door.label.trim() !== "") return [];
  return [blank
    ? { at, kind: "leftOut", words: "Left out until it has a label.", bySave: null }
    : { at, kind: "holds", words: "Needs a label.", bySave: "A door needs a label before this can be saved." }];
}

/** The contact's address by the API's own rule, before the API is asked. Empty is no address, and fine. */
function emailNote(contact: EventInstructions["dayOfContact"]): readonly DraftNote[] {
  if (contact === null || DayOfContactSchema.shape.email.safeParse(contact.email).success) return [];
  return [{
    at: "dayOfContact.email", kind: "holds", words: "Not a whole email address yet. Finish it, or leave this empty.",
    bySave: "The day-of contact's email needs finishing before this can be saved.",
  }];
}

/** What the sheet says about the draft as it stands, `opened` being the copy it stands on. */
export function draftNotes(draft: EventInstructions, opened: EventInstructions | null): readonly DraftNote[] {
  const time = (at: string, whole: string, blank: boolean, bySave: string): readonly DraftNote[] => {
    if (isWholeTime(whole)) return [];
    return [blank ? { at, kind: "leftOut", words: LEFT_OUT_WITHOUT_A_TIME, bySave: null } : { at, kind: "holds", words: NEEDS_A_TIME, bySave }];
  };
  return [
    ...emailNote(draft.dayOfContact),
    ...TEXT_BOXES.flatMap(({ at, max, sent }) => lengthNote(at, lengthOf(sent(draft)), max)),
    ...draft.phaseDeadlines.flatMap((one, i) =>
      time(`phaseDeadlines.${String(i)}.deadline`, one.deadline, isBlankDeadline(one), "A phase deadline needs a date and a time before this can be saved.")),
    ...(draft.doorSchedule?.entries ?? []).flatMap((door, i) => [
      ...labelNote(`doorSchedule.entries.${String(i)}.label`, door, isBlankDoor(door, i, opened)),
      ...door.events.flatMap((one, j) =>
        time(`doorSchedule.entries.${String(i)}.events.${String(j)}.at`, one.at, isBlankEvent(one), "A door's opening or locking needs a date and a time before this can be saved.")),
    ]),
  ];
}

/** Why the draft cannot be saved as it stands, in one sentence; null where it can. */
export function whySaveWaits(notes: readonly DraftNote[]): string | null {
  return notes.find(({ bySave }) => bySave !== null)?.bySave ?? null;
}
