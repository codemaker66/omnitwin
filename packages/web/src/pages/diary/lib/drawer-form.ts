import {
  BookViewingSchema,
  ConvertEnquirySchema,
  CreateBookingSchema,
  TransitionHoldSchema,
  UpdateBookingSchema,
  VALID_BOOKING_TRANSITIONS,
  bookingFieldsChangedSinceSeen,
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
import { msToWallInput, wallInputToMs } from "./board-time.js";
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
    const evening = enquiry.preferredDate === null ? null : eveningOn(enquiry.preferredDate);
    const startMs =
      mode.drop?.startMs ?? evening?.startMs ?? Date.now() + DEFAULT_START_HOUR_OFFSET * HOUR_MS;
    const endMs =
      mode.drop === undefined
        ? evening?.endMs ?? Date.now() + DEFAULT_END_HOUR_OFFSET * HOUR_MS
        : mode.drop.startMs + (DEFAULT_END_HOUR_OFFSET - DEFAULT_START_HOUR_OFFSET) * HOUR_MS;
    return {
      kind: "hold",
      spaceId: mode.drop?.spaceId ?? (enquiry.roomChosen === false ? "" : enquiry.spaceId),
      title: `${enquiry.name}${occasion === null ? "" : ` — ${occasion}`}`.slice(0, 200),
      eventType: enquiry.eventType ?? "",
      startsAt: msToWallInput(startMs),
      endsAt: msToWallInput(endMs),
      rank: "1",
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
    rank: "1",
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

/** Convert the wall-time text fields to ISO instants, collecting per-field
 *  errors for anything present but unparseable. */
function mapTimes(form: DrawerForm, fields: readonly (keyof DrawerForm)[]): TimeFields {
  const values: Record<string, string | undefined> = {};
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const raw = (form[field] as string).trim();
    if (raw.length === 0) {
      values[field] = undefined;
      continue;
    }
    const ms = wallInputToMs(raw);
    if (ms === null) {
      errors[field] = BOARD_COPY.drawer.problems.date;
      continue;
    }
    values[field] = new Date(ms).toISOString();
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
    case "decisionAt":
    case "nextActionDueAt": return custom ? issue.message : words.date;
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
  // hold defaults (rank "1", the signed-in owner); switching kind hides the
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

export function formToUpdatePayload(
  form: DrawerForm,
  original: CalendarBookingEntry,
): FormResult<UpdateBookingInput> {
  const times = mapTimes(form, ["startsAt", "endsAt", "decisionAt", "nextActionDueAt"]);
  if (Object.keys(times.errors).length > 0) return { ok: false, fieldErrors: times.errors };

  const patch: Record<string, unknown> = {};
  // A booking may change room without being dragged (T-619) — the same
  // cross-lane move the board makes, as a field. The server re-checks that
  // the room belongs to the venue and re-runs the exclusion constraint, so
  // this grants nothing the drag did not already have.
  if (form.spaceId !== original.spaceId) patch["spaceId"] = form.spaceId;
  if (form.title !== original.title) patch["title"] = form.title;
  const eventType = emptyToUndefined(form.eventType);
  if ((eventType ?? null) !== original.eventType) patch["eventType"] = eventType ?? null;
  if (times.values["startsAt"] !== undefined && times.values["startsAt"] !== original.startsAt) {
    patch["startsAt"] = times.values["startsAt"];
  }
  if (times.values["endsAt"] !== undefined && times.values["endsAt"] !== original.endsAt) {
    patch["endsAt"] = times.values["endsAt"];
  }
  const rank = emptyToUndefined(form.rank);
  if (rank !== undefined && Number(rank) !== original.rank) {
    patch["rank"] = Number(rank);
  }
  if (form.jointFlag !== original.jointFlag) patch["jointFlag"] = form.jointFlag;
  if (
    times.values["decisionAt"] !== undefined &&
    times.values["decisionAt"] !== original.decisionAt
  ) {
    patch["decisionAt"] = times.values["decisionAt"];
  }
  const owner = emptyToUndefined(form.ownerUserId);
  if (owner !== undefined && owner !== original.ownerUserId) patch["ownerUserId"] = owner;
  const nextAction = emptyToUndefined(form.nextAction);
  if (nextAction !== undefined && nextAction !== original.nextAction) {
    patch["nextAction"] = nextAction;
  }
  if (
    times.values["nextActionDueAt"] !== undefined &&
    times.values["nextActionDueAt"] !== original.nextActionDueAt
  ) {
    patch["nextActionDueAt"] = times.values["nextActionDueAt"];
  }
  // Notes are nullable on the wire, so clearing the box sends `null` (erase
  // the note), not `undefined` (leave it alone). An older server may omit
  // the field entirely; that reads as "no note", the same as null.
  const notes = emptyToUndefined(form.notes) ?? null;
  if (notes !== (original.notes ?? null)) patch["notes"] = notes;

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

/** The standing, room and hours a step that ends or changes a booking is
 *  pressed on. */
export function standingSeen(shown: CalendarBookingEntry): BookingSeen {
  return { state: shown.state, spaceId: shown.spaceId, startsAt: shown.startsAt, endsAt: shown.endsAt };
}

/** The hold details a step to provisional gives, without those the booking
 *  already holds as given: a detail left as it was shown stays whatever it is
 *  when the step lands, so a colleague's newer words are not written over by
 *  words nobody changed. */
export function changedHoldDetails(hold: TransitionHoldInput, shown: CalendarBookingEntry): TransitionHoldInput {
  const sameInstant = (given: string | undefined, had: string | null): boolean =>
    given !== undefined && had !== null && Date.parse(given) === Date.parse(had);
  const changed: TransitionHoldInput = { ...hold };
  if (sameInstant(hold.decisionAt, shown.decisionAt)) delete changed.decisionAt;
  if (hold.nextAction !== undefined && hold.nextAction === shown.nextAction) delete changed.nextAction;
  if (sameInstant(hold.nextActionDueAt, shown.nextActionDueAt)) delete changed.nextActionDueAt;
  if (hold.rank !== undefined && hold.rank === shown.rank) delete changed.rank;
  if (hold.ownerUserId !== undefined && hold.ownerUserId === shown.ownerUserId) delete changed.ownerUserId;
  if (hold.jointFlag !== undefined && hold.jointFlag === shown.jointFlag) delete changed.jointFlag;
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

/** The fields a form changes against a copy of its booking: those its save
 *  would send, or, for a form that cannot be sent as it stands, those it
 *  reads differently from that copy. */
function fieldsChangedAgainst(form: DrawerForm, against: CalendarBookingEntry): ReadonlySet<string> {
  const result = formToUpdatePayload(form, against);
  if (result.ok) return new Set(Object.keys(result.payload));
  const copy = initialDrawerForm({ kind: "edit", booking: against });
  const changed = new Set<string>();
  for (const field of STRING_DRAWER_FIELDS) {
    if (form[field].trim() !== copy[field].trim()) changed.add(field);
  }
  if (form.jointFlag !== copy.jointFlag) changed.add("jointFlag");
  return changed;
}

/**
 * The form against a newer copy of its booking. A field the person has not
 * changed takes the newer value, so their next save cannot put the old one
 * back. A field they changed keeps their draft; where someone else has
 * changed it too, to something else, it is contested: the drawer shows what
 * was saved beside it, and a note is the person's to choose.
 */
export function rebaseDrawerForm(
  form: DrawerForm,
  was: CalendarBookingEntry,
  now: CalendarBookingEntry,
): { readonly form: DrawerForm; readonly contested: readonly DrawerField[] } {
  const mine = fieldsChangedAgainst(form, was);
  const apart = fieldsChangedAgainst(form, now);
  const elsewhere = new Set<string>(bookingFieldsChangedSinceSeen(shownFields(now), shownFields(was), {}));
  const theirs = initialDrawerForm({ kind: "edit", booking: now });
  const taken: Partial<Record<(typeof STRING_DRAWER_FIELDS)[number], string>> = {};
  const contested: DrawerField[] = [];
  for (const field of STRING_DRAWER_FIELDS) {
    if (!mine.has(field)) taken[field] = theirs[field];
    else if (elsewhere.has(field) && apart.has(field)) contested.push(field);
  }
  let jointFlag = form.jointFlag;
  if (!mine.has("jointFlag")) jointFlag = theirs.jointFlag;
  else if (elsewhere.has("jointFlag") && apart.has("jointFlag")) contested.push("jointFlag");
  // What the booking is cannot be changed here: it is what it is now.
  return { form: { ...form, ...taken, jointFlag, kind: theirs.kind }, contested };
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
  const startMs = wallInputToMs(form.startsAt);
  const endMs = wallInputToMs(form.endsAt);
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
    const ms = wallInputToMs(raw);
    if (ms === null) {
      errors[field] = words.date;
      return undefined;
    }
    return new Date(ms).toISOString();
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
