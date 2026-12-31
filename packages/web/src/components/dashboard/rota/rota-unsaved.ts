import {
  ROTA_SKILLS,
  ROTA_SKILL_LABELS,
  STAFF_EMPLOYMENT_LABELS,
  rotaDayMonth,
  rotaDayMonthYear,
  rotaWeekdayName,
  type CreateRotaShift,
  type RotaShift,
  type RotaSkill,
  type RotaWarningCode,
  type RotaWeek,
  type StaffEmploymentType,
  type StaffRecord,
  type StaffUnavailabilityReason,
} from "@omnitwin/types";
import { changeRecord, unsavedChanges, withChanges, type Changes } from "../record-changes.js";
import { draftFromShift, draftInstants, shiftDate, type FunctionLine, type ShiftDraft } from "./rota-format.js";
import type { PublishTry } from "./rota-publish.js";
import type { PanelMessage } from "./ShiftEditor.js";

// ---------------------------------------------------------------------------
// What a person has typed on the rota and not saved: on a shift, on somebody's
// staff record, or for leave. Kept in desk-words.ts, so that a panel closed, a
// week changed or a record read again takes none of it. Pure: the shapes, and
// the words the rota says about them.
// ---------------------------------------------------------------------------

/** A reason typed for keeping a warning, and not yet given. */
export interface KeptReason {
  readonly code: RotaWarningCode;
  readonly reason: string;
}

/** A save that nobody answered. The week, once read again, shows what became of it. */
export interface AskedShift {
  readonly body: CreateRotaShift;
  /** The shifts its week had when it was sent, so that a new one can be told;
   *  null when another week was on screen, and nobody knows what its own had. */
  readonly known: readonly string[] | null;
  /** Who sent it, by name, as a shift says who wrote it. */
  readonly by: string | null;
}

export interface ShiftWords {
  /** The shift as last seen, or null for one not added yet. */
  readonly shift: RotaShift | null;
  /** What a new shift's form began with; a saved shift's begins with the shift. */
  readonly from: ShiftDraft | null;
  /** Names it in the line of what is not saved. */
  readonly title: string;
  /** The week it is found in, by its Monday. */
  readonly week: string;
  readonly changes: Changes<ShiftDraft>;
  readonly timesTouched: boolean;
  readonly reasons: readonly KeptReason[];
  /** On its way to the server: it cannot be sent again until that has ended. */
  readonly sending: boolean;
  /** The revision whose differences from these words the person has been told of. */
  readonly toldOf: number | null;
  readonly asked: AskedShift | null;
}

export interface PersonDraft {
  readonly displayName: string;
  readonly email: string;
  readonly phone: string;
  readonly employmentType: StaffEmploymentType;
  readonly skills: readonly RotaSkill[];
  readonly barTrainedOn: string;
  readonly turns18On: string;
  readonly rightToWorkCheckedOn: string;
  readonly rightToWorkExpiresOn: string;
  readonly workingTimeOptOut: boolean;
  /** "" for no account. */
  readonly userId: string;
}

export interface StaffWords {
  readonly title: string;
  readonly changes: Changes<PersonDraft>;
  readonly sending: boolean;
  readonly toldOf: number | null;
}

export interface LeaveDraft {
  readonly from: string;
  readonly to: string;
  readonly reason: StaffUnavailabilityReason;
  readonly note: string;
}

export interface LeaveWords {
  readonly title: string;
  readonly draft: LeaveDraft;
  readonly sending: boolean;
}

/** The form's own choice of function is not saved: only its event and room are. */
export function savedPart(changes: Changes<ShiftDraft>): Changes<ShiftDraft> {
  return changes.filter(({ field }) => field !== "functionId");
}

export function isShiftUnsaved(words: ShiftWords): boolean {
  return savedPart(words.changes).length > 0 || words.asked !== null || words.reasons.some(({ reason }) => reason.trim() !== "");
}

/** The record a new shift's words are kept under: one unsaved shift for each person and day. */
export function newShiftRecord(personId: string | null, date: string): string {
  return `new|${personId ?? "unfilled"}|${date}`;
}

function dayWords(date: string): string {
  return `${rotaWeekdayName(date)} ${rotaDayMonth(date)}`;
}

/** A person of the week by name. Someone who only reads the rota is sent no
 *  staff records, so the names come from the people on it. */
export function nameOnRota(week: Pick<RotaWeek, "people" | "records">, id: string | null): string | null {
  if (id === null) return null;
  return week.records.find((record) => record.id === id)?.displayName ?? week.people.find((person) => person.id === id)?.displayName ?? null;
}

/** "Morag Sinclair, Saturday 10 October"; the shift as it is recorded, not as it is being changed. */
export function shiftTitle(week: Pick<RotaWeek, "people" | "records" | "timeZone">, shift: RotaShift): string {
  return `${nameOnRota(week, shift.staffMemberId) ?? "Unfilled shift"}, ${dayWords(shiftDate(shift, week.timeZone))}`;
}

export function newShiftTitle(week: Pick<RotaWeek, "people" | "records">, from: ShiftDraft): string {
  return `New shift, ${nameOnRota(week, from.staffMemberId) ?? "unfilled"}, ${dayWords(from.date)}`;
}

/** What a shift's form would save; null while its times cannot be read. */
export function shiftBody(draft: ShiftDraft, timeZone: string): CreateRotaShift | null {
  const instants = draftInstants(draft, timeZone);
  if (instants === null) return null;
  return {
    staffMemberId: draft.staffMemberId,
    role: draft.role,
    startsAt: instants.startsAt,
    endsAt: instants.endsAt,
    breakMinutes: draft.breakMinutes,
    eventId: draft.eventId,
    spaceId: draft.spaceId,
    note: draft.note.trim() === "" ? null : draft.note.trim(),
  };
}

/** What of these words the shift, as it now stands, does not hold. Spaces
 *  around a note are not kept, so they are no difference. */
export function leftUnsaved(shift: RotaShift, changes: Changes<ShiftDraft>, timeZone: string): Changes<ShiftDraft> {
  return savedPart(unsavedChanges(draftFromShift(shift, timeZone, []), changes))
    .filter(({ field, now }) => !(field === "note" && typeof now === "string" && now.trim() === (shift.note ?? "")));
}

/** Whether a shift stands exactly as a form asked for it. */
export function isShiftAskedFor(shift: RotaShift, body: CreateRotaShift): boolean {
  return shift.staffMemberId === (body.staffMemberId ?? null) && shift.role === body.role
    && Date.parse(shift.startsAt) === Date.parse(body.startsAt) && Date.parse(shift.endsAt) === Date.parse(body.endsAt)
    && shift.breakMinutes === body.breakMinutes && shift.eventId === (body.eventId ?? null)
    && shift.spaceId === (body.spaceId ?? null) && shift.note === (body.note ?? null);
}

/** Whether a shift that starts then is on the week's rota, and so would be seen there. */
export function startsInWeek(week: Pick<RotaWeek, "from" | "to">, body: Pick<CreateRotaShift, "startsAt">): boolean {
  const starts = Date.parse(body.startsAt);
  return starts >= Date.parse(week.from) && starts < Date.parse(week.to);
}

/** What a week read again says of somebody's words about one shift. */
export interface ShiftSettled {
  /** The shift that a lost answer had added, for the panel to go on to. */
  readonly added: RotaShift | null;
  /** The words still unsaved, kept under `added` when there is one. */
  readonly words: ShiftWords | null;
  /** What became of a save nobody had answered; null when none was waiting. */
  readonly said: PanelMessage | null;
}

/**
 * Null while the week says nothing new of them: it does not hold the shift,
 * or the words are still on their way.
 */
export function settleShift(record: string, words: ShiftWords, week: RotaWeek): ShiftSettled | null {
  if (words.sending) return null;
  const { asked } = words;
  const kept = (left: ShiftWords): ShiftWords | null => isShiftUnsaved(left) ? left : null;

  if (words.shift === null) {
    if (asked === null || !startsInWeek(week, asked.body)) return null;
    const alike = week.shifts.filter((shift) => asked.known?.includes(shift.id) !== true && isShiftAskedFor(shift, asked.body));
    // An older one just like it, or a colleague's, is not taken for it.
    const added = asked.known === null ? undefined : alike.find(({ updatedByName }) => updatedByName === null || updatedByName === asked.by);
    if (added === undefined) {
      return { added: null, words: kept({ ...words, asked: null }), said: { tone: "alert", text: alike.length > 0
        ? "No answer came. A shift just like it is on this week's rota, and nobody can tell whether it is this one or another: look before you add it again."
        : "No answer came, and no shift just like it is on the rota as it has just been read. Look first for one that somebody may have changed since, then add it again if it is still needed." } };
    }
    // Typed on after the answer was lost: those words are about the shift there is now.
    const recorded = draftFromShift(added, week.timeZone, []);
    const changes = words.from === null ? [] : leftUnsaved(added, changeRecord(recorded, [], withChanges(words.from, words.changes)), week.timeZone);
    return {
      added,
      words: kept({ ...words, shift: added, from: null, title: shiftTitle(week, added), changes, asked: null }),
      said: { tone: "settled", text: `Added as a draft: the answer was lost, but the shift is on the rota.${changes.length > 0 ? " What you typed since is still here, and not saved yet." : ""}` },
    };
  }

  const shift = week.shifts.find((one) => one.id === record);
  if (shift === undefined) return null;
  if (shift.status === "cancelled") {
    return asked === null ? null
      : { added: null, words: kept({ ...words, shift, asked: null }), said: { tone: "alert", text: "This shift has been cancelled since." } };
  }
  const changes = leftUnsaved(shift, words.changes, week.timeZone);
  if (asked === null) return changes.length > 0 ? null : { added: null, words: kept({ ...words, shift, changes }), said: null };
  const landed = changes.length === 0 || isShiftAskedFor(shift, asked.body);
  return { added: null, words: kept({ ...words, shift, changes: landed ? changes : words.changes, asked: null }), said: landed
    ? { tone: "settled", text: `Saved: the answer was lost, but your changes are on the rota.${changes.length > 0 ? " What you typed since is still here, and not saved yet." : ""}` }
    : { tone: "alert", text: "No answer came, and your changes are not on the rota as it has just been read. They are still here: save them again." } };
}

// ---------------------------------------------------------------------------
// A save that ends after its rota was left (left-save.ts)
// ---------------------------------------------------------------------------

/** What became of it, for the rota on screen since. */
export type RotaEnd =
  | { readonly form: "shift"; readonly record: string; readonly message: PanelMessage; readonly saved: RotaShift | null }
  /** Somebody's record, or leave, which the week lists once it is read again. */
  | { readonly form: "staff"; readonly saved: StaffRecord | null }
  /** A press of Publish; what it asked for while nobody can tell whether it went through. */
  | { readonly form: "publish"; readonly unheard: PublishTry | null };

/** The same for the staff drawer. */
export interface StaffEnd {
  /** The staff record it was about, or "new". */
  readonly at: string;
  readonly form: "staff" | "leave";
  readonly message: PanelMessage;
  readonly saved: StaffRecord | null;
  /** Leave that is recorded now: its form, blank again, is not to record it twice. */
  readonly recorded?: true;
}

/** What a panel would have said, for somebody who no longer has the rota before them. */
export function awayWords(name: string, message: PanelMessage, kept: boolean): string {
  const said = message.text.replaceAll("are still here", "are kept on the rota").replace("Here is how it stands now.", "The rota shows how it stands now.");
  const typed = kept && message.tone === "alert" && !said.includes("kept on the rota") ? " What you typed is kept on the rota." : "";
  return `${name}: ${said}${typed}`;
}

/** Changes the people on a published shift are told of (services/rota.ts). */
const TOLD_OF: readonly (keyof ShiftDraft)[] = ["staffMemberId", "role", "date", "start", "end", "breakMinutes", "spaceId"];
export function peopleAreToldOf(changes: Changes<ShiftDraft>): boolean {
  return changes.some(({ field }) => TOLD_OF.includes(field));
}

// ---------------------------------------------------------------------------
// The same thing changed by two people: each value in words, whole
// ---------------------------------------------------------------------------

export interface BothChanged {
  readonly label: string;
  readonly recorded: string;
  readonly mine: string;
}

const SHIFT_LABELS: Readonly<Record<keyof ShiftDraft, string>> = {
  staffMemberId: "Who", role: "Role", date: "Day", start: "Starts", end: "Ends", breakMinutes: "Break",
  functionId: "For", eventId: "For", spaceId: "Room", note: "Note",
};

export function shiftBothChanged(input: {
  readonly field: keyof ShiftDraft;
  readonly recorded: ShiftDraft;
  readonly mine: ShiftDraft;
  readonly week: RotaWeek;
  readonly shift: RotaShift | null;
  readonly functions: readonly FunctionLine[];
}): BothChanged {
  const { field, recorded, mine, week, shift, functions } = input;
  const words = (draft: ShiftDraft): string => {
    switch (field) {
      case "staffMemberId": return nameOnRota(week, draft.staffMemberId) ?? "Nobody yet";
      case "role": return ROTA_SKILL_LABELS[draft.role];
      case "date": return dayWords(draft.date);
      case "start": return draft.start;
      case "end": return draft.end;
      case "breakMinutes": return `${String(draft.breakMinutes)} minutes`;
      case "spaceId": return draft.spaceId === null ? "No particular room" : week.rooms.find((room) => room.id === draft.spaceId)?.name ?? "Another room";
      case "note": return draft.note === "" ? "No note" : draft.note;
      case "functionId":
      case "eventId":
        if (draft.eventId === null) return "No particular function";
        return functions.find((line) => line.eventId === draft.eventId)?.title
          ?? (shift?.eventId === draft.eventId ? shift.eventName : null) ?? "Another event";
    }
  };
  return { label: SHIFT_LABELS[field], recorded: words(recorded), mine: words(mine) };
}

const PERSON_LABELS: Readonly<Record<keyof PersonDraft, string>> = {
  displayName: "Name", email: "Email", phone: "Phone", employmentType: "Employed as", skills: "Skills",
  barTrainedOn: "Bar training done on", turns18On: "Turns 18 on", rightToWorkCheckedOn: "Right to work checked on",
  rightToWorkExpiresOn: "Check runs out on", workingTimeOptOut: "Opted out of the 48-hour week", userId: "Their account",
};

export function personBothChanged(field: keyof PersonDraft, recorded: PersonDraft, mine: PersonDraft, week: Pick<RotaWeek, "accounts">): BothChanged {
  const words = (draft: PersonDraft): string => {
    switch (field) {
      case "displayName":
      case "email":
      case "phone": return draft[field] === "" ? "Not recorded" : draft[field];
      case "employmentType": return STAFF_EMPLOYMENT_LABELS[draft.employmentType];
      case "skills": return draft.skills.length === 0 ? "None" : draft.skills.map((skill) => ROTA_SKILL_LABELS[skill]).join(", ");
      case "barTrainedOn":
      case "turns18On":
      case "rightToWorkCheckedOn":
      case "rightToWorkExpiresOn": return draft[field] === "" ? "Not recorded" : rotaDayMonthYear(draft[field]);
      case "workingTimeOptOut": return draft.workingTimeOptOut ? "Yes" : "No";
      case "userId": return draft.userId === "" ? "No account" : week.accounts.find((account) => account.id === draft.userId)?.name ?? "Another account";
    }
  };
  return { label: PERSON_LABELS[field], recorded: words(recorded), mine: words(mine) };
}

export function draftOfRecord(record: StaffRecord): PersonDraft {
  return {
    displayName: record.displayName,
    email: record.email ?? "",
    phone: record.phone ?? "",
    employmentType: record.employmentType,
    // In the rota's own order, so that a skill taken off and put back is no change.
    skills: ROTA_SKILLS.filter((skill) => record.skills.includes(skill)),
    barTrainedOn: record.barTrainedOn ?? "",
    turns18On: record.turns18On ?? "",
    rightToWorkCheckedOn: record.rightToWorkCheckedOn ?? "",
    rightToWorkExpiresOn: record.rightToWorkExpiresOn ?? "",
    workingTimeOptOut: record.workingTimeOptOut,
    userId: record.userId ?? "",
  };
}
