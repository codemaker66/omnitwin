import {
  BOOKING_HOUR_FIELDS,
  BookViewingSchema,
  ConvertEnquirySchema,
  CreateBookingSchema,
  TransitionHoldSchema,
  UpdateBookingSchema,
  VALID_BOOKING_TRANSITIONS,
  occasionLabel,
  type BookViewingInput,
  type Booking,
  type BookingKind,
  type BookingSeen,
  type BookingSeenField,
  type BookingState,
  type CalendarBookingEntry,
  type ConvertEnquiryInput,
  type CreateBookingInput,
  type TransitionHoldInput,
  type UpdateBookingInput,
} from "@omnitwin/types";
import { msToWallInput, readWallInput, wallInputToMs, wallInstant } from "./board-time.js";
import { BOARD_COPY } from "../board-copy.js";
import { DIARY_WRITE_ROLES, hasRole } from "../../../lib/role-capabilities.js";

// ---------------------------------------------------------------------------
// Drawer form mapping (T-495/T-496).
//
// One flat string-field form drives create, edit, and convert. Validation is
// THE SHARED ZOD SCHEMAS — the exact objects the server parses — so the
// drawer can never drift from the API's rules; this module only converts
// venue wall-time inputs to instants and Zod issues to field errors.
// ---------------------------------------------------------------------------

export interface DrawerForm {
  readonly kind: BookingKind;
  readonly spaceId: string;
  readonly title: string;
  readonly eventType: string;
  readonly startsAt: string; // datetime-local, venue wall time
  readonly endsAt: string;
  readonly rank: string;
  readonly jointFlag: boolean;
  readonly decisionAt: string;
  readonly ownerUserId: string;
  readonly nextAction: string;
  readonly nextActionDueAt: string;
  readonly notes: string;
}

export interface ConvertSource {
  readonly id: string;
  readonly spaceId: string;
  /** False when the guest named no room: spaceId is then only where the
   *  enquiry is filed, so the hold asks for a room rather than taking it. */
  readonly roomChosen?: boolean | undefined;
  readonly name: string;
  readonly eventType: string | null;
  readonly preferredDate: string | null; // "YYYY-MM-DD"
}

export type DrawerMode =
  | {
      readonly kind: "create";
      readonly spaceId: string;
      readonly dayStartMs: number;
      readonly ownerUserId: string;
      /** Set when the coordinator opened the drawer at a POSITION — a point
       *  on a day lane — rather than on a day. That instant becomes the start
       *  and the default evening window's length becomes the duration, so the
       *  drawer says back exactly what was clicked (T-619). */
      readonly startMs?: number;
    }
  | { readonly kind: "edit"; readonly booking: CalendarBookingEntry }
  | {
      readonly kind: "convert";
      readonly enquiry: ConvertSource;
      readonly ownerUserId: string;
      /** Set when the enquiry was DRAGGED onto the board: the lane and the
       *  snapped instant it was dropped at override the enquiry's own
       *  space/preferred-date seeding. The drawer still owns every rule. */
      readonly drop?: { readonly spaceId: string; readonly startMs: number };
    };

export type FieldErrors = Readonly<Record<string, string>>;

export type FormResult<Payload> =
  | { readonly ok: true; readonly payload: Payload; readonly changed: boolean }
  | { readonly ok: false; readonly fieldErrors: FieldErrors };

const HOUR_MS = 3_600_000;
/** A booking's event type is this long at most (bookings.event_type). */
export const EVENT_TYPE_LENGTH = 80;
/** A title, likewise (bookings.title). */
const TITLE_LENGTH = 200;
const DEFAULT_START_HOUR_OFFSET = 17;
const DEFAULT_END_HOUR_OFFSET = 23;

/** The default evening on a venue day ("YYYY-MM-DD"), 17:00 to 23:00 on the
 *  venue's clock through board-time's wall-clock helpers: on the days the
 *  clocks change, local midnight plus 17 hours is 16:00 or 18:00
 *  (time-dst-3). Null for a day that is not a date. */
function eveningOn(day: string): { readonly startMs: number; readonly endMs: number } | null {
  const at = (hour: number): number | null => wallInputToMs(`${day}T${String(hour).padStart(2, "0")}:00`);
  const startMs = at(DEFAULT_START_HOUR_OFFSET);
  const endMs = at(DEFAULT_END_HOUR_OFFSET);
  return startMs === null || endMs === null ? null : { startMs, endMs };
}

function emptyToUndefined(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

/** The first of a text that a field holds, never ending in half of a
 *  character that takes two places (an emoji). */
function cutTo(text: string, length: number): string {
  return text.slice(0, length).replace(/[\uD800-\uDBFF]$/u, "");
}

export function initialDrawerForm(mode: DrawerMode): DrawerForm {
  if (mode.kind === "edit") {
    const { booking } = mode;
    return {
      kind: booking.kind,
      spaceId: booking.spaceId,
      title: booking.title,
      eventType: booking.eventType ?? "",
      startsAt: msToWallInput(Date.parse(booking.startsAt)),
      endsAt: msToWallInput(Date.parse(booking.endsAt)),
      rank: booking.rank === null ? "" : String(booking.rank),
      jointFlag: booking.jointFlag,
      decisionAt:
        booking.decisionAt === null ? "" : msToWallInput(Date.parse(booking.decisionAt)),
      ownerUserId: booking.ownerUserId ?? "",
      nextAction: booking.nextAction ?? "",
      nextActionDueAt:
        booking.nextActionDueAt === null
          ? ""
          : msToWallInput(Date.parse(booking.nextActionDueAt)),
      // The booking's own note, seeded from the calendar entry so the edit
      // drawer shows what is already written instead of an empty box that
      // silently discarded it on save (T-619).
      notes: booking.notes ?? "",
    };
  }

  if (mode.kind === "convert") {
    const { enquiry } = mode;
    const occasion = occasionLabel(enquiry.eventType);
    // Where the slip was dropped, or the evening of the date asked for. One
    // that asks for no date is given none: the drawer asks for it.
    const evening = enquiry.preferredDate === null ? null : eveningOn(enquiry.preferredDate);
    const startMs = mode.drop?.startMs ?? evening?.startMs ?? null;
    const endMs = mode.drop === undefined
      ? evening?.endMs ?? null
      : mode.drop.startMs + (DEFAULT_END_HOUR_OFFSET - DEFAULT_START_HOUR_OFFSET) * HOUR_MS;
    return {
      kind: "hold",
      spaceId: mode.drop?.spaceId ?? (enquiry.roomChosen === false ? "" : enquiry.spaceId),
      title: cutTo(`${enquiry.name}${occasion === null ? "" : ` — ${occasion}`}`, TITLE_LENGTH),
      // A guest's own occasion can be longer than a booking's: cut to what a
      // booking holds, and shown so, rather than refused when it is saved.
      eventType: cutTo((enquiry.eventType ?? "").trim(), EVENT_TYPE_LENGTH),
      startsAt: startMs === null ? "" : msToWallInput(startMs),
      endsAt: endMs === null ? "" : msToWallInput(endMs),
      rank: "",
      jointFlag: false,
      decisionAt: "",
      ownerUserId: mode.ownerUserId,
      nextAction: "",
      nextActionDueAt: "",
      notes: "",
    };
  }

  // A clicked position wins over the day's default evening window: the
  // coordinator pointed at a time, so the drawer opens at that time and keeps
  // the default window's length as the duration.
  const evening = mode.startMs === undefined ? eveningOn(msToWallInput(mode.dayStartMs).slice(0, 10)) : null;
  const createStartMs = mode.startMs ?? evening?.startMs ?? mode.dayStartMs + DEFAULT_START_HOUR_OFFSET * HOUR_MS;
  const createEndMs = evening?.endMs ?? createStartMs + (DEFAULT_END_HOUR_OFFSET - DEFAULT_START_HOUR_OFFSET) * HOUR_MS;
  return {
    kind: "hold",
    spaceId: mode.spaceId,
    title: "",
    eventType: "",
    startsAt: msToWallInput(createStartMs),
    endsAt: msToWallInput(createEndMs),
    rank: "",
    jointFlag: false,
    decisionAt: "",
    ownerUserId: mode.ownerUserId,
    nextAction: "",
    nextActionDueAt: "",
    notes: "",
  };
}

interface TimeFields {
  readonly values: Readonly<Record<string, string | undefined>>;
  readonly errors: FieldErrors;
}

/** A typed time as the instant to save, or why it cannot be: not a date and
 *  time, or one the venue's clocks skip, which is never saved as another. */
function typedInstant(raw: string): { readonly iso: string } | { readonly problem: string } {
  const read = readWallInput(raw);
  if (read.kind === "instant") return { iso: new Date(read.ms).toISOString() };
  return { problem: read.kind === "skipped" ? BOARD_COPY.drawer.problems.skipped : BOARD_COPY.drawer.problems.date };
}

/** Convert the wall-time text fields to ISO instants, collecting per-field
 *  errors for anything present that is not a time that happens. */
function mapTimes(form: DrawerForm, fields: readonly (keyof DrawerForm)[]): TimeFields {
  const values: Record<string, string | undefined> = {};
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const raw = (form[field] as string).trim();
    if (raw.length === 0) {
      values[field] = undefined;
      continue;
    }
    const read = typedInstant(raw);
    if ("problem" in read) {
      errors[field] = read.problem;
      continue;
    }
    values[field] = read.iso;
  }
  return { values, errors };
}

interface SchemaIssue {
  readonly code: string;
  readonly path: readonly PropertyKey[];
  readonly message: string;
}

/** A schema issue as the booker reads it (roadmap N3): plain words about
 *  the field in front of them. The schema's own custom messages for a hold's
 *  requirements already read that way and pass as they are; nothing else of
 *  the schema's wording does. */
function plainMessage(field: string, issue: SchemaIssue): string {
  const words = BOARD_COPY.drawer.problems;
  const custom = issue.code === "custom";
  switch (field) {
    case "spaceId": return words.room;
    case "title": return issue.code === "too_big" ? words.titleLong : words.titleMissing;
    case "eventType": return words.eventTypeLong;
    case "startsAt": return words.startsMissing;
    case "endsAt": return custom ? words.endsBeforeStart : words.endsMissing;
    // "Only a provisional hold has an option number."
    case "rank": return custom ? issue.message : words.option;
    // "A provisional hold needs a next action." and its like.
    case "nextAction": return custom ? issue.message : issue.code === "too_big" ? words.nextActionLong : words.nextActionMissing;
    case "ownerUserId": return custom ? issue.message : words.owner;
    // The enquiry's schema requires both dates, so one left empty comes as a
    // missing value. A time that cannot be read is answered before the schema.
    case "decisionAt": return custom ? issue.message : issue.code === "invalid_type" ? words.needsDecision : words.date;
    case "nextActionDueAt": return custom ? issue.message : issue.code === "invalid_type" ? words.needsNextActionDate : words.date;
    case "notes": return words.notesLong;
    case "kind": return words.commitment;
    default: return words.unreadable;
  }
}

function issuesToFieldErrors(issues: readonly SchemaIssue[]): FieldErrors {
  const errors: Record<string, string> = {};
  for (const issue of issues) {
    const key = String(issue.path[0] ?? "form");
    errors[key] ??= plainMessage(key, issue);
  }
  return errors;
}

/** Fields the drawer renders an inline error slot for. COUPLED to
 *  BookingDrawer.tsx: the always-set mirrors its unconditional fieldError()
 *  calls, the hold-set mirrors the `showHygiene` fieldset — if a field gains
 *  or loses an inline slot there, update these lists in the same change. */
const ERROR_SLOTTED_ALWAYS: readonly string[] = ["spaceId", "title", "startsAt", "endsAt", "notes"];
const ERROR_SLOTTED_HOLD: readonly string[] = [
  "rank",
  "decisionAt",
  "nextAction",
  "nextActionDueAt",
  "ownerUserId",
];

/**
 * A validation message must never land somewhere the user cannot see it —
 * that is a silently dead submit button (found live, T-518). Returns the
 * first error keyed to a field with no visible inline slot, for the drawer
 * to surface as its form-level error.
 */
export function hiddenFieldError(errors: FieldErrors, isHold: boolean): string | null {
  const visible = new Set([...ERROR_SLOTTED_ALWAYS, ...(isHold ? ERROR_SLOTTED_HOLD : [])]);
  for (const [key, message] of Object.entries(errors)) {
    if (!visible.has(key)) return message;
  }
  return null;
}

export function formToCreatePayload(
  form: DrawerForm,
  venueId: string,
): FormResult<CreateBookingInput> {
  const times = mapTimes(form, ["startsAt", "endsAt", "decisionAt", "nextActionDueAt"]);
  if (Object.keys(times.errors).length > 0) return { ok: false, fieldErrors: times.errors };

  // The payload expresses the VISIBLE form. The create drawer opens with
  // hold defaults (the signed-in owner); switching kind hides the
  // hygiene fieldset, so its values must leave the payload too — otherwise
  // the schema rejects on fields the user cannot see (found live, T-518).
  // A viewing hides the event type too: it is a show-round, never part of an
  // event. Its host is the signed-in coordinator, as POST /bookings/viewings
  // defaults it.
  const isHold = form.kind === "hold";
  const isViewing = form.kind === "viewing";
  const rank = isHold ? emptyToUndefined(form.rank) : undefined;
  const candidate = {
    venueId,
    spaceId: form.spaceId,
    kind: form.kind,
    title: form.title,
    eventType: isViewing ? undefined : emptyToUndefined(form.eventType),
    startsAt: times.values["startsAt"],
    endsAt: times.values["endsAt"],
    rank: rank === undefined ? undefined : Number(rank),
    jointFlag: (isHold && form.jointFlag) || undefined,
    decisionAt: isHold ? times.values["decisionAt"] : undefined,
    ownerUserId: isHold || isViewing ? emptyToUndefined(form.ownerUserId) : undefined,
    nextAction: isHold ? emptyToUndefined(form.nextAction) : undefined,
    nextActionDueAt: isHold ? times.values["nextActionDueAt"] : undefined,
    notes: emptyToUndefined(form.notes),
  };
  const parsed = CreateBookingSchema.safeParse(candidate);
  if (!parsed.success) return { ok: false, fieldErrors: issuesToFieldErrors(parsed.error.issues) };
  return { ok: true, payload: parsed.data, changed: true };
}

/** The edit form's fields a booking cannot be without once it has a value in
 *  them (a change can set them, never empty them), and what each says when
 *  emptied: the problem a booking made without it would show. */
const CANNOT_BE_EMPTIED: readonly (readonly ["startsAt" | "endsAt" | "rank" | "decisionAt" | "nextAction" | "nextActionDueAt", string])[] = [
  ["startsAt", BOARD_COPY.drawer.problems.startsMissing],
  ["endsAt", BOARD_COPY.drawer.problems.endsMissing],
  ["rank", BOARD_COPY.drawer.problems.option],
  ["decisionAt", BOARD_COPY.drawer.problems.needsDecision],
  ["nextAction", BOARD_COPY.drawer.problems.needsNextAction],
  ["nextActionDueAt", BOARD_COPY.drawer.problems.needsNextActionDate],
];

export function formToUpdatePayload(
  form: DrawerForm,
  original: CalendarBookingEntry,
): FormResult<UpdateBookingInput> {
  const times = mapTimes(form, ["startsAt", "endsAt", "decisionAt", "nextActionDueAt"]);
  if (Object.keys(times.errors).length > 0) return { ok: false, fieldErrors: times.errors };

  const patch: Record<string, unknown> = {};
  // What the form was filled with: a field is changed when it no longer reads
  // as it was filled. A time is the minute its field shows, so one stored
  // with seconds, or in the hour the clocks go back, is not sent untouched.
  const filled = initialDrawerForm({ kind: "edit", booking: original });
  const timeChanged = (field: "startsAt" | "endsAt" | "decisionAt" | "nextActionDueAt"): boolean =>
    times.values[field] !== undefined && !sameFormValue(form[field], filled[field]);
  // What the form does not show is not sent: the hold's details show only for
  // a hold, the event type for anything but a viewing.
  const shows = (field: DrawerField): boolean => fieldShown(field, form.kind);
  // A field the booking has a value in, emptied here, where a booking cannot
  // be without one: said under the field, and nothing is sent. Left out of
  // the change, it would keep its value while the save said "Saved".
  const emptied: Record<string, string> = {};
  for (const [field, problem] of CANNOT_BE_EMPTIED) {
    if (shows(field) && form[field].trim() === "" && filled[field].trim() !== "") emptied[field] = problem;
  }
  if (Object.keys(emptied).length > 0) return { ok: false, fieldErrors: emptied };
  // A booking may change room without being dragged (T-619) — the same
  // cross-lane move the board makes, as a field. The server re-checks that
  // the room belongs to the venue and re-runs the exclusion constraint, so
  // this grants nothing the drag did not already have.
  if (form.spaceId !== original.spaceId) patch["spaceId"] = form.spaceId;
  // As the API stores it, trimmed.
  if (form.title.trim() !== original.title.trim()) patch["title"] = form.title;
  const eventType = emptyToUndefined(form.eventType);
  if (shows("eventType") && (eventType ?? null) !== original.eventType) patch["eventType"] = eventType ?? null;
  if (timeChanged("startsAt")) patch["startsAt"] = times.values["startsAt"];
  if (timeChanged("endsAt")) patch["endsAt"] = times.values["endsAt"];
  // One time moved past the other, left as it is saved: judged as the API
  // will, which answers without naming a field the person can read.
  const starts = patch["startsAt"] === undefined ? original.startsAt : times.values["startsAt"];
  const ends = patch["endsAt"] === undefined ? original.endsAt : times.values["endsAt"];
  if (starts !== undefined && ends !== undefined && Date.parse(ends) <= Date.parse(starts)) {
    return { ok: false, fieldErrors: { endsAt: BOARD_COPY.drawer.problems.endsBeforeStart } };
  }
  const rank = emptyToUndefined(form.rank);
  if (shows("rank") && rank !== undefined && Number(rank) !== original.rank) {
    patch["rank"] = Number(rank);
  }
  if (shows("jointFlag") && form.jointFlag !== original.jointFlag) patch["jointFlag"] = form.jointFlag;
  if (shows("decisionAt") && timeChanged("decisionAt")) patch["decisionAt"] = times.values["decisionAt"];
  const owner = emptyToUndefined(form.ownerUserId);
  if (owner !== undefined && owner !== original.ownerUserId) patch["ownerUserId"] = owner;
  const nextAction = emptyToUndefined(form.nextAction);
  if (shows("nextAction") && nextAction !== undefined && nextAction !== original.nextAction) {
    patch["nextAction"] = nextAction;
  }
  if (shows("nextActionDueAt") && timeChanged("nextActionDueAt")) patch["nextActionDueAt"] = times.values["nextActionDueAt"];
  // Notes are nullable on the wire, so clearing the box sends `null` (erase
  // the note), not `undefined` (leave it alone). An older server may omit
  // the field entirely; that reads as "no note", the same as null. Both sides
  // are compared trimmed, so a note stored with spaces around it is not sent
  // when nobody touched it.
  const notes = emptyToUndefined(form.notes) ?? null;
  if (notes !== (emptyToUndefined(original.notes ?? "") ?? null)) patch["notes"] = notes;

  const parsed = UpdateBookingSchema.safeParse(patch);
  if (!parsed.success) return { ok: false, fieldErrors: issuesToFieldErrors(parsed.error.issues) };
  return { ok: true, payload: parsed.data, changed: Object.keys(patch).length > 0 };
}

// ---------------------------------------------------------------------------
// What the person saw (the owner's decision of 5 December 2026: "Show both
// notes, let them choose"). A change says what each of its fields showed in
// the drawer; refused because someone else has changed one since, the drawer
// takes the booking as it stands, keeps the person's draft, and shows what
// was saved beside it.
// ---------------------------------------------------------------------------

/** An entry's fields as the API judges them: a note missing from an older
 *  server's entry reads as no note, as the form reads it. */
export function shownFields(entry: CalendarBookingEntry): Pick<Booking, BookingSeenField> {
  return {
    state: entry.state,
    spaceId: entry.spaceId,
    eventId: entry.eventId,
    title: entry.title,
    eventType: entry.eventType,
    startsAt: entry.startsAt,
    endsAt: entry.endsAt,
    rank: entry.rank,
    jointFlag: entry.jointFlag,
    decisionAt: entry.decisionAt,
    ownerUserId: entry.ownerUserId,
    nextAction: entry.nextAction,
    nextActionDueAt: entry.nextActionDueAt,
    seriesId: entry.seriesId,
    notes: entry.notes ?? null,
  };
}

/** What the drawer showed of exactly the fields a change makes. */
export function seenForChange(change: UpdateBookingInput, shown: CalendarBookingEntry): BookingSeen {
  const was = shownFields(shown);
  const seen: BookingSeen = {};
  if (change.spaceId !== undefined) seen.spaceId = was.spaceId;
  if (change.eventId !== undefined) seen.eventId = was.eventId;
  if (change.title !== undefined) seen.title = was.title;
  if (change.eventType !== undefined) seen.eventType = was.eventType;
  if (change.startsAt !== undefined) seen.startsAt = was.startsAt;
  if (change.endsAt !== undefined) seen.endsAt = was.endsAt;
  if (change.rank !== undefined) seen.rank = was.rank;
  if (change.jointFlag !== undefined) seen.jointFlag = was.jointFlag;
  if (change.decisionAt !== undefined) seen.decisionAt = was.decisionAt;
  if (change.ownerUserId !== undefined) seen.ownerUserId = was.ownerUserId;
  if (change.nextAction !== undefined) seen.nextAction = was.nextAction;
  if (change.nextActionDueAt !== undefined) seen.nextActionDueAt = was.nextActionDueAt;
  if (change.seriesId !== undefined) seen.seriesId = was.seriesId;
  if (change.notes !== undefined) seen.notes = was.notes;
  return seen;
}

/** The standing, room, event and hours a step that ends or changes a booking
 *  is pressed on. */
export function standingSeen(shown: CalendarBookingEntry): BookingSeen {
  return { state: shown.state, spaceId: shown.spaceId, eventId: shown.eventId, startsAt: shown.startsAt, endsAt: shown.endsAt };
}

/** The details only a hold's form shows. */
const HOLD_DETAIL_FIELDS = ["rank", "jointFlag", "decisionAt", "nextAction", "nextActionDueAt"] as const satisfies readonly (keyof UpdateBookingInput)[];

/** What a save from the edit form says it saw: each field it changes, and,
 *  when it changes a hold's details, that the booking was a hold. Confirmed
 *  elsewhere since, it is refused, and the details are said rather than
 *  written where no form shows them. A hold moved elsewhere since still takes
 *  them: two people changing two different fields both save. */
export function seenForSave(change: UpdateBookingInput, shown: CalendarBookingEntry): BookingSeen {
  const seen = seenForChange(change, shown);
  return HOLD_DETAIL_FIELDS.some((field) => change[field] !== undefined) ? { ...seen, state: shown.state } : seen;
}

/** The hold details a step to provisional sends: each one the person changed
 *  from what the question was filled with, and each one the booking it was
 *  filled from had none of (a suggested option, a detail written in). A detail
 *  left as the booking showed it is not sent, so whatever it holds when the
 *  step lands stands, a colleague's newer words included. */
export function changedHoldDetails(
  hold: TransitionHoldInput,
  form: PromotionForm,
  filled: PromotionForm,
  filledFrom: CalendarBookingEntry,
): TransitionHoldInput {
  const leftAsShown = (field: PromotionField, had: string | number | null): boolean =>
    had !== null && sameFormValue(form[field], filled[field]);
  const changed: TransitionHoldInput = { ...hold };
  if (leftAsShown("decisionAt", filledFrom.decisionAt)) delete changed.decisionAt;
  if (leftAsShown("nextAction", filledFrom.nextAction)) delete changed.nextAction;
  if (leftAsShown("nextActionDueAt", filledFrom.nextActionDueAt)) delete changed.nextActionDueAt;
  if (leftAsShown("rank", filledFrom.rank)) delete changed.rank;
  return changed;
}

/** A step to provisional: its standing, and what the drawer showed of each
 *  hold detail it gives. */
export function promotionSeen(hold: TransitionHoldInput, shown: CalendarBookingEntry): BookingSeen {
  const was = shownFields(shown);
  const seen = standingSeen(shown);
  if (hold.decisionAt !== undefined) seen.decisionAt = was.decisionAt;
  if (hold.ownerUserId !== undefined) seen.ownerUserId = was.ownerUserId;
  if (hold.nextAction !== undefined) seen.nextAction = was.nextAction;
  if (hold.nextActionDueAt !== undefined) seen.nextActionDueAt = was.nextActionDueAt;
  if (hold.rank !== undefined) seen.rank = was.rank;
  if (hold.jointFlag !== undefined) seen.jointFlag = was.jointFlag;
  return seen;
}

/** The drawer's fields a person can change, which a change from elsewhere can meet. */
export type DrawerField = Exclude<keyof DrawerForm, "kind">;
const STRING_DRAWER_FIELDS = [
  "spaceId",
  "title",
  "eventType",
  "startsAt",
  "endsAt",
  "rank",
  "decisionAt",
  "ownerUserId",
  "nextAction",
  "nextActionDueAt",
  "notes",
] as const satisfies readonly DrawerField[];
type StringDrawerField = (typeof STRING_DRAWER_FIELDS)[number];

/** Whether the edit drawer shows a field for a booking of this kind: a hold's
 *  details only for a hold, the event type for anything but a viewing, and
 *  the owner never (the summary names them). What it does not show it never
 *  sends, nor says was changed elsewhere. */
export function fieldShown(field: DrawerField, kind: BookingKind): boolean {
  switch (field) {
    case "rank":
    case "jointFlag":
    case "decisionAt":
    case "nextAction":
    case "nextActionDueAt":
      return kind === "hold";
    case "eventType":
      return kind !== "viewing";
    case "ownerUserId":
      return false;
    default:
      return true;
  }
}

/** The edit form's fields, in the order the form reads. The owner is not
 *  among them: the summary names them, and the form never changes them. */
const EDIT_FORM_FIELDS = [
  "spaceId",
  "title",
  "eventType",
  "startsAt",
  "endsAt",
  "rank",
  "jointFlag",
  "decisionAt",
  "nextAction",
  "nextActionDueAt",
  "notes",
] as const satisfies readonly DrawerField[];
export type EditFormField = (typeof EDIT_FORM_FIELDS)[number];

/** The fields the edit form shows that no longer read as the booking has
 *  them, in the form's order: what a save has still to send, and what closing
 *  the drawer would lose. By the form's one rule, a field left as it was
 *  filled is unchanged; a change counts whether or not a save would take it
 *  as it stands, since it is the person's writing either way. */
export function unsavedFields(form: DrawerForm, shown: CalendarBookingEntry): readonly EditFormField[] {
  const filled = initialDrawerForm({ kind: "edit", booking: shown });
  return EDIT_FORM_FIELDS.filter((field) => fieldShown(field, form.kind) && !sameFormValue(form[field], filled[field]));
}

/** A value as a form's field holds it. */
type FormValue = string | boolean;

/** Whether two values of one field read the same, as a save reads them:
 *  words without the spaces around them, anything else exactly. A time is
 *  the minute its field shows, so one stored with seconds, or in the hour the
 *  clocks go back, reads as it was filled. */
export function sameFormValue(left: FormValue, right: FormValue): boolean {
  return typeof left === "string" && typeof right === "string" ? left.trim() === right.trim() : left === right;
}

/** What becomes of one field of a form when the booking it was filled from
 *  turns out to have a newer copy. The one rule for every form the drawer
 *  fills from a booking (the edit form and the question that makes interest
 *  only provisional): a field the person left as it was filled takes the
 *  newer value, so their next save cannot put the old one back; a field they
 *  changed keeps their draft, and is contested where the newer copy changed
 *  it too, to something else, which the drawer then shows beside the draft. */
export function fieldOnNewerCopy(draft: FormValue, filled: FormValue, newer: FormValue): "takes-newer" | "keeps-draft" | "contested" {
  if (sameFormValue(draft, filled)) return "takes-newer";
  return !sameFormValue(filled, newer) && !sameFormValue(draft, newer) ? "contested" : "keeps-draft";
}

/** Of the fields already shown beside the draft (a note waiting for a choice
 *  among them), those that stay there against a newer copy: each one whose
 *  draft still differs from what the form was filled with and from the newer
 *  value. A refusal that brings nothing new for such a field never takes away
 *  what the person was shown, nor the choice still to be made; it goes only
 *  once the draft and the newer value agree. */
function stillBeside<Field extends string>(
  beside: readonly Field[],
  draft: Readonly<Record<Field, FormValue>>,
  filled: Readonly<Record<Field, FormValue>>,
  newer: Readonly<Record<Field, FormValue>>,
): Field[] {
  return beside.filter((field) => !sameFormValue(draft[field], filled[field]) && !sameFormValue(draft[field], newer[field]));
}

/** The edit form against a newer copy of its booking, by that rule. A field
 *  the form no longer shows (a hold's details on a booking confirmed
 *  elsewhere) keeps the draft, is never sent and is never contested. The two
 *  hours are one thing, as the API judges them: where either was changed
 *  elsewhere, each hour the person changed is contested unless it is the hour
 *  now saved, so the evening as it stands is always on the form. A field
 *  already shown beside the draft (`beside`) stays contested while it still
 *  differs; `carried` names those that stay only for that. */
export function rebaseDrawerForm(
  form: DrawerForm,
  was: CalendarBookingEntry,
  now: CalendarBookingEntry,
  beside: readonly DrawerField[] = [],
): { readonly form: DrawerForm; readonly contested: readonly DrawerField[]; readonly carried: readonly DrawerField[] } {
  const filled = initialDrawerForm({ kind: "edit", booking: was });
  const newer = initialDrawerForm({ kind: "edit", booking: now });
  const taken: Partial<Record<StringDrawerField, string>> = {};
  const contested: DrawerField[] = [];
  const hoursChanged = BOOKING_HOUR_FIELDS.some((hour) => !sameFormValue(filled[hour], newer[hour]));
  for (const field of STRING_DRAWER_FIELDS) {
    const outcome = fieldOnNewerCopy(form[field], filled[field], newer[field]);
    if (outcome === "takes-newer") {
      taken[field] = newer[field];
      continue;
    }
    const hourOfTheTwo = hoursChanged && (field === "startsAt" || field === "endsAt") && !sameFormValue(form[field], newer[field]);
    if ((outcome === "contested" || hourOfTheTwo) && fieldShown(field, newer.kind)) contested.push(field);
  }
  const joint = fieldOnNewerCopy(form.jointFlag, filled.jointFlag, newer.jointFlag);
  if (joint === "contested" && fieldShown("jointFlag", newer.kind)) contested.push("jointFlag");
  const carried = stillBeside<DrawerField>(beside, form, filled, newer).filter((field) => !contested.includes(field) && fieldShown(field, newer.kind));
  // What the booking is cannot be changed here: it is what it is now.
  return {
    form: { ...form, ...taken, jointFlag: joint === "takes-newer" ? newer.jointFlag : form.jointFlag, kind: newer.kind },
    contested: [...contested, ...carried],
    carried,
  };
}

/** The question's fields, which the edit form has too. */
export const PROMOTION_FIELDS = ["rank", "decisionAt", "nextAction", "nextActionDueAt"] as const;
export type PromotionField = (typeof PROMOTION_FIELDS)[number];

/** The question that makes interest only provisional, against a newer copy
 *  of its booking, by the same rule: `filled` is what it was filled with,
 *  `newer` what it would be filled with now from `now`. An option the board
 *  only suggests (the booking has none) was saved nowhere, so it is never
 *  said to have been changed elsewhere. A detail already shown beside the
 *  draft (`beside`) stays there while it still differs. */
export function rebasePromotionForm(
  form: PromotionForm,
  filled: PromotionForm,
  newer: PromotionForm,
  now: CalendarBookingEntry,
  beside: readonly PromotionField[] = [],
): { readonly form: PromotionForm; readonly contested: readonly PromotionField[] } {
  const taken: Partial<Record<PromotionField, string>> = {};
  const contested: PromotionField[] = [];
  for (const field of PROMOTION_FIELDS) {
    const outcome = fieldOnNewerCopy(form[field], filled[field], newer[field]);
    if (outcome === "takes-newer") taken[field] = newer[field];
    else if (outcome === "contested" && (field !== "rank" || now.rank !== null)) contested.push(field);
  }
  const carried = stillBeside<PromotionField>(beside, form, filled, newer).filter((field) => !contested.includes(field) && (field !== "rank" || now.rank !== null));
  return { form: { ...form, ...taken }, contested: [...contested, ...carried] };
}

/** The fields some bookings' forms do not show. */
const HIDEABLE_FIELDS = ["eventType", "rank", "jointFlag", "decisionAt", "nextAction", "nextActionDueAt"] as const satisfies readonly DrawerField[];
export type HideableField = (typeof HIDEABLE_FIELDS)[number];

/** The details a person changed (or carried down from the question) that the
 *  form no longer shows, the booking being what it is now (confirmed or ended
 *  elsewhere): they are never sent, so the drawer says each one. */
export function draftsNoLongerShown(draft: DrawerForm, was: CalendarBookingEntry, nowKind: BookingKind): readonly HideableField[] {
  const filled = initialDrawerForm({ kind: "edit", booking: was });
  return HIDEABLE_FIELDS.filter((field) => !fieldShown(field, nowKind) && !sameFormValue(draft[field], filled[field]));
}

/** What a person wrote that a booking which has ended elsewhere can no longer
 *  take: every field they changed whose words are not what the booking now
 *  says. None of it can be sent, so the drawer says each one. */
export function draftsOnEnded(draft: DrawerForm, was: CalendarBookingEntry, now: CalendarBookingEntry): readonly EditFormField[] {
  const filled = initialDrawerForm({ kind: "edit", booking: was });
  const stands = initialDrawerForm({ kind: "edit", booking: now });
  return EDIT_FORM_FIELDS.filter((field) => !sameFormValue(draft[field], filled[field]) && !sameFormValue(draft[field], stands[field]));
}

/** The details the person changed in the question, carried into the edit
 *  form as their draft when the step no longer applies (made provisional
 *  elsewhere): nobody's own words are thrown away. */
export function promotionDraft(form: PromotionForm, filled: PromotionForm): Partial<Record<PromotionField, string>> {
  const draft: Partial<Record<PromotionField, string>> = {};
  for (const field of PROMOTION_FIELDS) {
    if (!sameFormValue(form[field], filled[field])) draft[field] = form[field];
  }
  return draft;
}

/** "Keep both" for a note: theirs, then each line of mine that is in neither
 *  theirs nor the note mine began as, in its order. A line mine took from the
 *  note it began as, and someone else has since taken out, stays out; every
 *  line either of them wrote stays in. */
export function combinedNote(theirs: string, mine: string, began: string): string {
  const known = new Set([...theirs.split("\n"), ...began.split("\n")].map((line) => line.trim()));
  const added = mine.split("\n").filter((line) => line.trim() !== "" && !known.has(line.trim()));
  return [theirs.trimEnd(), ...added].filter((part) => part.trim() !== "").join("\n");
}

// ---------------------------------------------------------------------------
// The note when someone else changed it too (the owner's decision of 5
// December 2026: "Show both notes, let them choose"). What the box holds, the
// two versions shown beside it (Theirs as the booking has it, Mine the
// person's own, and the note Mine began as) and the choice pressed, through
// each thing that can happen: typing, one of the three, and a refusal. The
// promise: nothing the person wrote is lost whichever is pressed; no press
// and no refusal puts someone else's line in Mine; with both shown and none
// chosen, Save waits.
// ---------------------------------------------------------------------------

/** The two versions of a note shown side by side, and the note Mine began as. */
export interface NoteVersions {
  readonly theirs: string;
  readonly mine: string;
  readonly began: string;
}

/** One of the three. */
export type NoteChoice = "theirs" | "mine" | "both";

/** The note box, what is shown beside it, and what was pressed. With both
 *  versions shown and no choice, or Keep mine, the box is Mine. */
export interface NoteState {
  readonly box: string;
  readonly versions: NoteVersions | null;
  readonly choice: NoteChoice | null;
}

/** Writing in the box. It is not a choice; it changes Mine only while the box
 *  is Mine (nothing pressed yet, or Keep mine), never after Keep theirs or
 *  Keep both, when the box holds someone else's words too. */
export function noteTyped(state: NoteState, box: string): NoteState {
  const boxIsMine = state.choice === null || state.choice === "mine";
  return { ...state, box, versions: state.versions !== null && boxIsMine ? { ...state.versions, mine: box } : state.versions };
}

/** Mine, with every line written in the box since that is in neither Theirs
 *  nor Mine: nothing written is lost. Once one of the three is pressed, a
 *  line of the note Mine began as is in the box only because Theirs has it
 *  or the person wrote it there again, so it counts as written unless Theirs
 *  or Mine has it. */
function mineWithWhatWasWritten(versions: NoteVersions, box: string): string {
  return combinedNote(versions.mine, box, versions.theirs);
}

/** One of the three pressed. Both versions stay shown, whichever it is. */
export function noteChosen(state: NoteState, choice: NoteChoice): NoteState {
  const versions = state.versions;
  if (versions === null) return state;
  const mine = mineWithWhatWasWritten(versions, state.box);
  const box = choice === "theirs" ? versions.theirs : choice === "mine" ? mine : combinedNote(versions.theirs, mine, versions.began);
  return { box, versions: { ...versions, mine }, choice };
}

/** With both versions shown and none chosen, Save and every step wait for
 *  one: a save or a step that lands closes the drawer, and the note with it. */
export function noteSaveWaits(state: Pick<NoteState, "versions" | "choice">): boolean {
  return state.versions !== null && state.choice === null;
}

/**
 * A change refused because someone else changed the booking since: its note
 * was `shown` here and is `now`. With no versions shown yet, the one rule of
 * the form: left as shown, the box takes the newer note; changed here and
 * there, both are shown and the box is Mine. With versions already shown,
 * Mine stays the person's own (with what was written since), begun where it
 * began, beside Theirs as it is now, until the two agree. Nothing new for the
 * note keeps the choice and the box: nobody presses twice for nothing. A
 * newer Theirs asks again, whatever was pressed, with Mine in the box: the
 * box never holds someone else's words while nothing is pressed.
 */
export function noteRefused(state: NoteState, shown: string, now: string): NoteState {
  const versions = state.versions;
  if (versions === null) {
    const outcome = fieldOnNewerCopy(state.box, shown, now);
    if (outcome === "takes-newer") return { box: now, versions: null, choice: null };
    if (outcome === "contested") return { box: state.box, versions: { theirs: now, mine: state.box, began: shown }, choice: null };
    return { box: state.box, versions: null, choice: null };
  }
  const mine = mineWithWhatWasWritten(versions, state.box);
  // The person's own and the booking's agree: nothing is left to choose.
  if (sameFormValue(mine, now)) return { box: now, versions: null, choice: null };
  const next: NoteVersions = { theirs: now, mine, began: versions.began };
  if (sameFormValue(now, versions.theirs)) return { box: state.box, versions: next, choice: state.choice };
  return { box: mine, versions: next, choice: null };
}

/** The calendar entry for a booking as the API now gives it: every field the
 *  booking has, and the board's own words for its owner and event kept only
 *  while they still name the same person and event. */
export function entryAsItStands(was: CalendarBookingEntry, now: Booking): CalendarBookingEntry {
  const sameOwner = now.ownerUserId === was.ownerUserId;
  const sameEvent = now.eventId === was.eventId;
  return {
    ...was,
    spaceId: now.spaceId,
    kind: now.kind,
    status: now.status,
    state: now.state,
    title: now.title,
    eventType: now.eventType,
    startsAt: now.startsAt,
    endsAt: now.endsAt,
    rank: now.rank,
    jointFlag: now.jointFlag,
    decisionAt: now.decisionAt,
    ownerUserId: now.ownerUserId,
    nextAction: now.nextAction,
    nextActionDueAt: now.nextActionDueAt,
    eventId: now.eventId,
    seriesId: now.seriesId,
    notes: now.notes,
    ownerName: sameOwner ? was.ownerName : undefined,
    eventName: sameEvent ? was.eventName : undefined,
    clientName: sameEvent ? was.clientName : undefined,
    guestCount: sameEvent ? was.guestCount : undefined,
  };
}

/** An entry with the board's words for its owner and event, from the board's
 *  own newer read of the same booking, where the entry has none and that read
 *  names the same person and event. */
export function namedFromBoard(entry: CalendarBookingEntry, board: CalendarBookingEntry | undefined): CalendarBookingEntry {
  if (board?.id !== entry.id) return entry;
  const sameOwner = board.ownerUserId === entry.ownerUserId;
  const sameEvent = board.eventId === entry.eventId;
  return {
    ...entry,
    ownerName: entry.ownerName === undefined && sameOwner ? board.ownerName : entry.ownerName,
    eventName: entry.eventName === undefined && sameEvent ? board.eventName : entry.eventName,
    clientName: entry.clientName === undefined && sameEvent ? board.clientName : entry.clientName,
    guestCount: entry.guestCount === undefined && sameEvent ? board.guestCount : entry.guestCount,
  };
}

export function formToConvertPayload(
  form: DrawerForm,
  enquiryId: string,
): FormResult<ConvertEnquiryInput> {
  const times = mapTimes(form, ["startsAt", "endsAt", "decisionAt", "nextActionDueAt"]);
  if (Object.keys(times.errors).length > 0) return { ok: false, fieldErrors: times.errors };

  const rank = emptyToUndefined(form.rank);
  const candidate = {
    enquiryId,
    spaceId: form.spaceId,
    title: emptyToUndefined(form.title),
    eventType: emptyToUndefined(form.eventType),
    startsAt: times.values["startsAt"],
    endsAt: times.values["endsAt"],
    rank: rank === undefined ? undefined : Number(rank),
    jointFlag: form.jointFlag || undefined,
    decisionAt: times.values["decisionAt"],
    ownerUserId: emptyToUndefined(form.ownerUserId),
    nextAction: emptyToUndefined(form.nextAction),
    nextActionDueAt: times.values["nextActionDueAt"],
    notes: emptyToUndefined(form.notes),
  };
  const parsed = ConvertEnquirySchema.safeParse(candidate);
  if (!parsed.success) return { ok: false, fieldErrors: issuesToFieldErrors(parsed.error.issues) };
  return { ok: true, payload: parsed.data, changed: true };
}

/** A viewing booked for the enquiry (migration 0100): the room, title,
 *  times, host and note the visible form carries, and nothing of a hold's.
 *  The room is the form's own, so an enquiry whose guest named none asks for
 *  one, exactly as its hold does (ConvertSource.roomChosen). */
export function formToViewingPayload(
  form: DrawerForm,
  enquiryId: string,
): FormResult<BookViewingInput> {
  const times = mapTimes(form, ["startsAt", "endsAt"]);
  if (Object.keys(times.errors).length > 0) return { ok: false, fieldErrors: times.errors };

  const candidate = {
    enquiryId,
    spaceId: form.spaceId,
    title: emptyToUndefined(form.title),
    startsAt: times.values["startsAt"],
    endsAt: times.values["endsAt"],
    ownerUserId: emptyToUndefined(form.ownerUserId),
    notes: emptyToUndefined(form.notes),
  };
  const parsed = BookViewingSchema.safeParse(candidate);
  if (!parsed.success) return { ok: false, fieldErrors: issuesToFieldErrors(parsed.error.issues) };
  return { ok: true, payload: parsed.data, changed: true };
}

/** What the drawer opened from an enquiry books. */
export type ConvertKind = "hold" | "viewing";

/** How long each opens for: a hold the evening's function, a viewing an
 *  hour's show-round. Both are only where the form starts; the booker sets
 *  the times. */
const CONVERT_DEFAULT_MS: Readonly<Record<ConvertKind, number>> = {
  hold: (DEFAULT_END_HOUR_OFFSET - DEFAULT_START_HOUR_OFFSET) * HOUR_MS,
  viewing: HOUR_MS,
};

/** The convert form as the other choice: the kind changes, and so does the
 *  end while the times are still the other choice's default length. Times
 *  the booker set are left as they are. */
export function withConvertKind(form: DrawerForm, kind: ConvertKind): DrawerForm {
  if (form.kind === kind) return form;
  const startMs = wallInstant(form.startsAt);
  const endMs = wallInstant(form.endsAt);
  const other: ConvertKind = kind === "hold" ? "viewing" : "hold";
  const untouched = startMs !== null && endMs !== null && endMs - startMs === CONVERT_DEFAULT_MS[other];
  return {
    ...form,
    kind,
    endsAt: untouched ? msToWallInput(startMs + CONVERT_DEFAULT_MS[kind]) : form.endsAt,
  };
}

/** What making an interest-only booking provisional asks for (roadmap N3):
 *  a live hold carries its place, a decision date and a dated next action.
 *  Datetime fields hold venue wall time, as the drawer's do. */
export interface PromotionForm {
  readonly rank: string;
  readonly decisionAt: string;
  readonly nextAction: string;
  readonly nextActionDueAt: string;
}

/** Seeded from what the booking already has; the option from its ladder's
 *  next place when the board has read it. */
export function initialPromotionForm(booking: CalendarBookingEntry, nextPlace: number | null): PromotionForm {
  const wall = (iso: string | null): string => (iso === null ? "" : msToWallInput(Date.parse(iso)));
  return {
    rank: booking.rank !== null ? String(booking.rank) : nextPlace === null ? "" : String(nextPlace),
    decisionAt: wall(booking.decisionAt),
    nextAction: booking.nextAction ?? "",
    nextActionDueAt: wall(booking.nextActionDueAt),
  };
}

export function promotionPayload(
  form: PromotionForm,
): { readonly ok: true; readonly hold: TransitionHoldInput } | { readonly ok: false; readonly fieldErrors: FieldErrors } {
  const words = BOARD_COPY.drawer.problems;
  const errors: Record<string, string> = {};
  const instant = (field: "decisionAt" | "nextActionDueAt", missing: string): string | undefined => {
    const raw = form[field].trim();
    if (raw.length === 0) {
      errors[field] = missing;
      return undefined;
    }
    const read = typedInstant(raw);
    if ("problem" in read) {
      errors[field] = read.problem;
      return undefined;
    }
    return read.iso;
  };
  const decisionAt = instant("decisionAt", words.needsDecision);
  const nextActionDueAt = instant("nextActionDueAt", words.needsNextActionDate);
  const nextAction = form.nextAction.trim();
  if (nextAction.length === 0) errors["nextAction"] = words.needsNextAction;
  else if (nextAction.length > 500) errors["nextAction"] = words.nextActionLong;
  const rankText = form.rank.trim();
  const rank = rankText.length === 0 ? undefined : Number(rankText);
  if (rank !== undefined && (!Number.isInteger(rank) || rank < 1)) errors["rank"] = words.option;
  if (Object.keys(errors).length > 0) return { ok: false, fieldErrors: errors };
  const parsed = TransitionHoldSchema.safeParse({ decisionAt, nextAction, nextActionDueAt, rank });
  if (!parsed.success) return { ok: false, fieldErrors: issuesToFieldErrors(parsed.error.issues) };
  return { ok: true, hold: parsed.data };
}

/** Lifecycle moves the drawer may offer: the structural matrix gated by the
 *  same write roles the API enforces (DIARY_WRITE_ROLES). */
export function allowedTransitionTargets(
  state: BookingState,
  role: string,
): readonly BookingState[] {
  if (!hasRole(DIARY_WRITE_ROLES, role)) return [];
  return VALID_BOOKING_TRANSITIONS[state];
}
