import { z } from "zod";
import { ClientToTellSchema } from "./booking-client.js";
import { ConfirmExceptionReasonSchema } from "./confirm-rule.js";

// ---------------------------------------------------------------------------
// Booking domain — Diary Slice 1 (Canon §1–§4; architecture doc §1–§5).
//
// The Diary's commitment axis. A booking is space-time commitment truth:
// prospect (never blocks), hold (ranked option-ladder pencil), ink (definite;
// the only kind the DB exclusion constraint arbitrates), internal_block
// (venue-generated unavailability), viewing (a show-round: the room is in use
// while someone is shown it; Canon §17 gap 3). Two columns carry the lifecycle:
//
//   kind    — what the commitment IS; mutates only on promotion
//             (prospect→hold, prospect→ink, hold→ink)
//   status  — liveness; `active` until exactly one terminal exit
//             (released / expired / cancelled / lost)
//
// The Canon's flat "state" vocabulary is DERIVED: an active row's state is
// its kind, an exited row's state is its exit status. The split preserves
// wash-rate provenance (a released hold remains knowably a hold — Canon §3
// calibrates demand forecasting on exactly that denominator) while keeping
// the ink exclusion predicate crisp (kind='ink' AND status='active').
//
// Times are ISO-8601 instants (UTC storage; venue-local evaluation happens in
// consumers against venues.timezone). This module is planning support only —
// nothing here encodes legal, licensing, fire, or occupancy determinations.
// ---------------------------------------------------------------------------

export const BookingIdSchema = z.uuid();
export type BookingId = z.infer<typeof BookingIdSchema>;

export const TurnaroundRuleIdSchema = z.uuid();
export type TurnaroundRuleId = z.infer<typeof TurnaroundRuleIdSchema>;

const IsoInstantSchema = z.iso.datetime({ offset: true });

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

export const BOOKING_KINDS = ["prospect", "hold", "ink", "internal_block", "viewing"] as const;
export const BookingKindSchema = z.enum(BOOKING_KINDS);
export type BookingKind = z.infer<typeof BookingKindSchema>;

/**
 * A viewing is a show-round (migration 0100, the enquiry funnel): someone is
 * shown a room, so the room is in use for that time and the conflict engine
 * says when it overlaps a confirmed booking or another viewing. It is never a
 * commitment of the date: it makes no room busy or held on any public read,
 * it is never promoted, and it belongs to the enquiry it was booked for (or to
 * none, a walk-in booked from the Diary), never to an event
 * (bookings_viewing_has_no_event). Show-rounds per booking, one of the
 * funnel's leading measures, count the viewings booked for an enquiry.
 */
export const VIEWING_BOOKING_KIND = "viewing" as const satisfies BookingKind;

/** Said wherever a viewing is offered an event: it is a show-round for an
 *  enquiry, never part of an event (bookings_viewing_has_no_event). */
export const VIEWING_HAS_NO_EVENT_MESSAGE = "A viewing is booked for an enquiry, not an event, so it takes no event.";

/**
 * Why a booking was lost, when the person marking it says (migration 0100).
 * A short fixed list so the reasons can be counted month by month; the
 * transition's note keeps the detail. Blake, 19 October 2026, chose the list
 * plus the note, optional for now so the Diary's lost step keeps working.
 */
export const BOOKING_LOST_REASONS = [
  "price",
  "date_taken",
  "room_unsuitable",
  "chose_elsewhere",
  "plans_changed",
  "no_reply",
  "other",
] as const;
export const BookingLostReasonSchema = z.enum(BOOKING_LOST_REASONS);
export type BookingLostReason = z.infer<typeof BookingLostReasonSchema>;

export const BOOKING_EXIT_STATES = ["released", "expired", "cancelled", "lost"] as const;
export type BookingExitState = (typeof BOOKING_EXIT_STATES)[number];

export const BOOKING_LIVENESS_STATUSES = ["active", ...BOOKING_EXIT_STATES] as const;
export const BookingLivenessSchema = z.enum(BOOKING_LIVENESS_STATUSES);
export type BookingLiveness = z.infer<typeof BookingLivenessSchema>;

/** The Canon's flat lifecycle vocabulary: kinds while active, exits after. */
export const BOOKING_STATES = [...BOOKING_KINDS, ...BOOKING_EXIT_STATES] as const;
export const BookingStateSchema = z.enum(BOOKING_STATES);
export type BookingState = z.infer<typeof BookingStateSchema>;

const BOOKING_KIND_SET: ReadonlySet<string> = new Set(BOOKING_KINDS);

function isBookingKind(value: BookingState): value is BookingKind {
  return BOOKING_KIND_SET.has(value);
}

/** Derive the Canon §1 state from the stored kind/status pair. */
export function deriveBookingState(kind: BookingKind, status: BookingLiveness): BookingState {
  return status === "active" ? kind : status;
}

/**
 * The Diary's liveness rule: a booking counts while its status is `active`
 * and it is not soft-deleted. The conflict engine, the contested-dates read
 * and the decisions-due list all read a booking this way. Nothing lapses on
 * the clock: a hold whose decision date has passed stays live (the Diary
 * lists it as a decision due) until staff record its exit — released,
 * expired, lost — as a transition (services/booking-mutations.ts).
 */
export function isLiveBooking(booking: {
  readonly status: BookingLiveness;
  readonly deletedAt: Date | string | null;
}): boolean {
  return booking.deletedAt === null && booking.status === "active";
}

/**
 * The kinds that make a room unavailable to anyone else while live — what
 * "busy" means on the public availability read (T-649).
 *
 * `ink` is the Diary's hard floor (Canon §2.2): the only kind the
 * `bookings_ink_no_overlap` exclusion constraint arbitrates and the only
 * pairing the conflict engine rates `blocking`. `internal_block` is the
 * venue's own unavailability (maintenance, blackouts).
 */
export const ROOM_BLOCKING_BOOKING_KINDS = ["ink", "internal_block"] as const satisfies readonly BookingKind[];

/**
 * The kind that puts a provisional option on a room while live — what "held"
 * means on the public availability read. Blake, 8 October 2026, chose "Say
 * 'held, enquire'": someone has an option, a second option may be possible,
 * and it reveals that a hold exists, not who holds it. A hold is the Diary's
 * option (1st, 2nd, Joint 1st); its rank is never shown. A prospect ("Interest
 * only") is not an option — it carries no rank (bookings_rank_hold_only) and
 * never blocks (Canon §2.1) — so it leaves a date free.
 */
export const ROOM_OPTION_BOOKING_KINDS = ["hold"] as const satisfies readonly BookingKind[];

/**
 * The public answer when Venviewer's diary holds nothing for a room on a date.
 * It is deliberately not "free" (fix-first item 4, 16 October 2026): the
 * Diary does not yet hold every venue's whole forward book, which still lives
 * partly in other systems, email and paper, so an empty Diary day is a fact
 * about the Diary, not about the room. The token says so itself, so an AI
 * assistant that keeps only the word still cannot tell a person the room is
 * available.
 */
export const PUBLIC_DAY_NO_BOOKING = "no_booking_on_our_diary_team_confirms";

/** A room's public answer for one date, in precedence order: a confirmed
 *  booking or venue block beats a provisional option, which beats nothing on
 *  the Diary. */
export const PUBLIC_DAY_STATUSES = [PUBLIC_DAY_NO_BOOKING, "held", "busy"] as const;
export type PublicDayStatus = (typeof PUBLIC_DAY_STATUSES)[number];

/**
 * The one wording for each public date answer, used by the public MCP and by
 * any web surface that shows a public date status, so the two can never say
 * different things. They are shown only for a room whose forward book the
 * venue has recorded as on the Diary (publicRoomAnswer below); every other
 * room answers PUBLIC_ROOM_ASK_THE_TEAM. `label` is the short form for a calendar cell or a list;
 * `meaning` is the full sentence an assistant can repeat to a person. Neither
 * ever says "available" or "free": only the venue team confirms a date.
 */
export const PUBLIC_DAY_STATUS_WORDING: Readonly<Record<PublicDayStatus, {
  readonly label: string;
  readonly meaning: string;
}>> = {
  [PUBLIC_DAY_NO_BOOKING]: {
    label: "Nothing on our diary — the team confirms",
    meaning:
      "Venviewer's diary for this venue shows no confirmed booking, closure or provisional option in this room on this date. "
      + "The venue may hold bookings that are not on this diary yet, so this is not a confirmation: "
      + "only the venue team can confirm a date, when you enquire.",
  },
  held: {
    label: "Held — enquire",
    meaning:
      "Someone has a provisional option on this room for this date. A second option may be possible: "
      + "contact the venue team to ask. Only the venue team can confirm a date, when you enquire.",
  },
  busy: {
    label: "Booked",
    meaning: "The room has a confirmed booking or a venue closure at some time on this date.",
  },
};

/**
 * A room's public answer until the venue has recorded that the room's whole
 * forward book is on the Diary (Blake, 17 October 2026: "hide date status
 * until checked"). The Diary still lacks bookings kept in other systems,
 * email and paper, so for such a room no date is described as booked, held or
 * empty: the answer is to ask the venue team. Recording and clearing that
 * record belongs to the venue's admin or manager (forward-book.ts).
 */
export const PUBLIC_ROOM_ASK_THE_TEAM = "ask_the_team";

/** What a public surface says about a room's dates: its date statuses
 *  ("dates"), or only that the venue team answers ("ask_the_team"). */
export const PUBLIC_ROOM_ANSWERS = ["dates", PUBLIC_ROOM_ASK_THE_TEAM] as const;
export type PublicRoomAnswer = (typeof PUBLIC_ROOM_ANSWERS)[number];

/** The one wording for a room whose dates are not shown, for the MCP and any
 *  web surface, beside PUBLIC_DAY_STATUS_WORDING. */
export const PUBLIC_ROOM_ASK_THE_TEAM_WORDING: Readonly<{ readonly label: string; readonly meaning: string }> = {
  label: "Ask the team",
  meaning:
    "The venue team has not yet confirmed that Venviewer's diary holds every booking for this room, "
    + "so this service says nothing about its dates. Ask the venue team about any date: they answer every enquiry themselves.",
};

/**
 * The one rule every public surface applies before it shows a room's dates:
 * only while the venue's record that the room's forward book is on the Diary
 * stands. No record, or a cleared one, answers "ask_the_team".
 */
export function publicRoomAnswer(forwardBookCheckedAt: string | Date | null | undefined): PublicRoomAnswer {
  return forwardBookCheckedAt === null || forwardBookCheckedAt === undefined ? PUBLIC_ROOM_ASK_THE_TEAM : "dates";
}

const ROOM_BLOCKING_KIND_SET: ReadonlySet<BookingKind> = new Set(ROOM_BLOCKING_BOOKING_KINDS);
const ROOM_OPTION_KIND_SET: ReadonlySet<BookingKind> = new Set(ROOM_OPTION_BOOKING_KINDS);

/** What one booking does to its room on the public read: "busy", "held", or
 *  nothing (null) for prospects and every exited or deleted row. */
export function bookingRoomStatus(booking: {
  readonly kind: BookingKind;
  readonly status: BookingLiveness;
  readonly deletedAt: Date | string | null;
}): "busy" | "held" | null {
  if (!isLiveBooking(booking)) return null;
  if (ROOM_BLOCKING_KIND_SET.has(booking.kind)) return "busy";
  if (ROOM_OPTION_KIND_SET.has(booking.kind)) return "held";
  return null;
}

/** The day's answer from the bookings that touch it: busy beats held beats
 *  nothing on the Diary. */
export function publicDayStatus(effects: Iterable<"busy" | "held">): PublicDayStatus {
  let status: PublicDayStatus = PUBLIC_DAY_NO_BOOKING;
  for (const effect of effects) {
    if (effect === "busy") return "busy";
    status = "held";
  }
  return status;
}

/**
 * Resolve a target state to the column pair a transition must write.
 * Promotions become an active row of the target kind; exits keep the current
 * kind (provenance) and set the terminal status.
 */
export function bookingStateToColumns(
  toState: BookingState,
  currentKind: BookingKind,
): { readonly kind: BookingKind; readonly status: BookingLiveness } {
  if (isBookingKind(toState)) {
    return { kind: toState, status: "active" };
  }
  return { kind: currentKind, status: toState };
}

// ---------------------------------------------------------------------------
// Structural transition matrix (Canon §1/§3). Role policy lives in
// api/src/state-machines/booking.ts — this matrix answers only "does the
// lifecycle permit this move at all".
// ---------------------------------------------------------------------------

export const VALID_BOOKING_TRANSITIONS: Readonly<
  Record<BookingState, readonly BookingState[]>
> = {
  prospect: ["hold", "ink", "lost"],
  hold: ["ink", "released", "expired", "lost"],
  ink: ["cancelled"],
  internal_block: ["released"],
  // A show-round that took place stays as it is; one called off is cancelled.
  viewing: ["cancelled"],
  released: [],
  expired: [],
  cancelled: [],
  lost: [],
};

/** Returns true if transitioning from `from` to `to` is a legal state change. */
export function isValidBookingTransition(from: BookingState, to: BookingState): boolean {
  return VALID_BOOKING_TRANSITIONS[from].includes(to);
}

// ---------------------------------------------------------------------------
// Serialized booking (API output). `state` is derived server-side so every
// consumer reads the Canon vocabulary without recomputing the split.
// ---------------------------------------------------------------------------

export const BookingSchema = z.object({
  id: BookingIdSchema,
  venueId: z.uuid(),
  spaceId: z.uuid(),
  eventId: z.uuid().nullable(),
  kind: BookingKindSchema,
  status: BookingLivenessSchema,
  state: BookingStateSchema,
  // As stored, which may be "" (see CalendarBookingEntrySchema, API-9): a
  // write's reply that refused it failed after the write had landed.
  title: z.string().max(200),
  eventType: z.string().max(80).nullable(),
  startsAt: IsoInstantSchema,
  endsAt: IsoInstantSchema,
  rank: z.number().int().min(1).nullable(),
  jointFlag: z.boolean(),
  decisionAt: IsoInstantSchema.nullable(),
  ownerUserId: z.uuid().nullable(),
  nextAction: z.string().max(500).nullable(),
  nextActionDueAt: IsoInstantSchema.nullable(),
  seriesId: z.uuid().nullable(),
  notes: z.string().max(2000).nullable(),
  createdBy: z.uuid().nullable(),
  /** Conversion provenance (T-496): the enquiry this booking was pencilled from. */
  enquiryId: z.uuid().nullable(),
  /** Why it was lost, when the person marking it said (migration 0100); only
   *  ever set on a lost booking. Optional so a reader newer than the API it
   *  talks to still parses an older API's bookings. */
  lostReason: BookingLostReasonSchema.nullable().optional(),
  createdAt: IsoInstantSchema,
  updatedAt: IsoInstantSchema,
});
export type Booking = z.infer<typeof BookingSchema>;

// ---------------------------------------------------------------------------
// What a person saw (the owner's decision of 5 December 2026: "Show both
// notes, let them choose").
//
// A Diary write that rests on something on the person's screen says what it
// was, field by field, for exactly the fields it changes, and may also say
// the standing, room, event and hours it assumed; a step that ends or
// changes a booking's standing says those it was pressed on. The API judges
// it under the booking's row lock: a field stored as neither what the person
// saw nor what they are setting has been changed by someone else since, and
// the whole write is refused with the booking as it stands. Two people
// changing two different fields both still save. A booking's two hours are
// judged as one thing (BOOKING_HOUR_FIELDS).
// Optional throughout: a page from before this says nothing of what it saw
// and is judged as before.
// ---------------------------------------------------------------------------

export const BOOKING_SEEN_FIELDS = [
  "state",
  "spaceId",
  "eventId",
  "title",
  "eventType",
  "startsAt",
  "endsAt",
  "rank",
  "jointFlag",
  "decisionAt",
  "ownerUserId",
  "nextAction",
  "nextActionDueAt",
  "seriesId",
  "notes",
] as const;
export const BookingSeenFieldSchema = z.enum(BOOKING_SEEN_FIELDS);
export type BookingSeenField = z.infer<typeof BookingSeenFieldSchema>;

/** Each field as the booking reads (BookingSchema), so a value the person was
 *  shown is never refused for its form: a stored title may be "". */
export const BookingSeenSchema = z.object({
  state: BookingStateSchema.optional(),
  spaceId: z.uuid().optional(),
  eventId: z.uuid().nullable().optional(),
  title: z.string().max(200).optional(),
  eventType: z.string().max(80).nullable().optional(),
  startsAt: IsoInstantSchema.optional(),
  endsAt: IsoInstantSchema.optional(),
  rank: z.number().int().min(1).nullable().optional(),
  jointFlag: z.boolean().optional(),
  decisionAt: IsoInstantSchema.nullable().optional(),
  ownerUserId: z.uuid().nullable().optional(),
  nextAction: z.string().max(500).nullable().optional(),
  nextActionDueAt: IsoInstantSchema.nullable().optional(),
  seriesId: z.uuid().nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
}).strict();
export type BookingSeen = z.infer<typeof BookingSeenSchema>;

/** What a step that ends or changes a booking's standing was pressed on: its
 *  standing, its room and event, and its hours. A change may name any of them
 *  beside the fields it changes, as what it assumed (a decision date set on a
 *  hold that stood where it was shown). */
export const BOOKING_STANDING_SEEN_FIELDS = ["state", "spaceId", "eventId", "startsAt", "endsAt"] as const satisfies readonly BookingSeenField[];

/** A booking's start and end: one evening, judged as one thing. A start that
 *  already is what a move sets says nothing while the end is not: a colleague
 *  who made 18:00 to 22:00 start at 19:00 made it an hour shorter, and a move
 *  of the whole evening to 19:00 to 23:00 would undo that unseen (T-1000). */
export const BOOKING_HOUR_FIELDS = ["startsAt", "endsAt"] as const satisfies readonly BookingSeenField[];

const INSTANT_SEEN_FIELDS: ReadonlySet<BookingSeenField> = new Set<BookingSeenField>([
  "startsAt",
  "endsAt",
  "decisionAt",
  "nextActionDueAt",
]);

/** One field's value, as the booking reads it or a write sets it. */
export type BookingSeenValue = string | number | boolean | null | undefined;

/** One field's two values, the same when they say the same: instants by the
 *  moment they name, everything else exactly. */
function sameSeenValue(field: BookingSeenField, left: BookingSeenValue, right: BookingSeenValue): boolean {
  if (left === null || right === null || left === undefined || right === undefined) return left === right;
  if (INSTANT_SEEN_FIELDS.has(field) && typeof left === "string" && typeof right === "string") {
    return Date.parse(left) === Date.parse(right);
  }
  return left === right;
}

/** The fields named in `seen` whose value in `stored` is neither what the
 *  person saw nor what `setting` gives them: someone else has changed them
 *  since. An hour changed since is let through only when the write would leave
 *  both hours exactly as they are stored (the same write sent twice, or the
 *  very move a colleague made); an hour it does not set stays as stored.
 *  Empty when the write may go ahead. The API applies it under the booking's
 *  row lock; a page applies it to a booking it reads afterwards. */
export function bookingFieldsChangedSinceSeen(
  stored: Pick<Booking, BookingSeenField>,
  seen: BookingSeen,
  setting: Readonly<Partial<Record<BookingSeenField, BookingSeenValue>>>,
): BookingSeenField[] {
  const leavesAsStored = (field: BookingSeenField): boolean =>
    setting[field] === undefined || sameSeenValue(field, stored[field], setting[field]);
  const leavesBothHours = BOOKING_HOUR_FIELDS.every(leavesAsStored);
  return BOOKING_SEEN_FIELDS.filter((field) => {
    const saw = seen[field];
    if (saw === undefined || sameSeenValue(field, stored[field], saw)) return false;
    if (setting[field] === undefined) return true;
    return field === "startsAt" || field === "endsAt" ? !leavesBothHours : !leavesAsStored(field);
  });
}

/** The fields an object names with a value: what a write changes, or says it saw. */
function namedFields(value: Readonly<Record<string, unknown>>): string[] {
  return Object.entries(value).filter(([, field]) => field !== undefined).map(([key]) => key).sort();
}

function sameFieldNames(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((field, index) => field === right[index]);
}

/** What a change says it saw, less the standing fields it names only as what
 *  it assumed (named, but not changed): what is left must be exactly the
 *  fields it changes. */
function seenOfChangedFields(
  seen: Readonly<Record<string, unknown>>,
  changes: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const changed = namedFields(changes);
  const standing: readonly string[] = BOOKING_STANDING_SEEN_FIELDS;
  return Object.fromEntries(Object.entries(seen).filter(([field]) => changed.includes(field) || !standing.includes(field)));
}

/** The refusal's code, and what it carries: which fields, and the booking as
 *  it stands, so the person is shown what was saved. */
export const BOOKING_CHANGED_SINCE_SEEN = "BOOKING_CHANGED_SINCE_SEEN";
export const BookingChangedSinceSeenSchema = z.object({
  fields: z.array(BookingSeenFieldSchema),
  booking: BookingSchema,
});
export type BookingChangedSinceSeen = z.infer<typeof BookingChangedSinceSeenSchema>;

// ---------------------------------------------------------------------------
// Create / update / transition inputs.
//
// Hold hygiene (Canon §3, the wedge; §17 universal law): a hold cannot exist
// without a decision date, an owner, a next action, and the date that action
// is due. Enforced at creation — not reported after death.
// ---------------------------------------------------------------------------

/** What a provisional hold must carry, in the words the drawer shows. */
const HOLD_REQUIREMENT_WORDS: Readonly<Record<string, string>> = {
  decisionAt: "a decision date",
  ownerUserId: "an owner",
  nextAction: "a next action",
  nextActionDueAt: "a date for its next action",
};

function addRequiredHoldIssue(ctx: z.RefinementCtx, field: string): void {
  ctx.addIssue({
    code: "custom",
    path: [field],
    message: `A provisional hold needs ${HOLD_REQUIREMENT_WORDS[field] ?? field}.`,
  });
}

/** What the form says at the field, and the API to a client that did not ask. */
export const DECISION_AFTER_START_MESSAGE = "The decision date is after the booking starts. Choose an earlier one.";

/** A hold decided on after its booking has begun is decided on too late. The
 *  very start is allowed: a hold for tonight may be decided at the door. */
export function decisionAfterStart(decisionAt: Date | string, startsAt: Date | string): boolean {
  return new Date(decisionAt).getTime() > new Date(startsAt).getTime();
}

const CreateBookingBaseSchema = z.object({
  venueId: z.uuid(),
  spaceId: z.uuid(),
  eventId: z.uuid().optional(),
  kind: BookingKindSchema,
  title: z.string().trim().min(1).max(200),
  eventType: z.string().trim().min(1).max(80).optional(),
  startsAt: IsoInstantSchema,
  endsAt: IsoInstantSchema,
  rank: z.number().int().min(1).optional(),
  jointFlag: z.boolean().optional(),
  decisionAt: IsoInstantSchema.optional(),
  ownerUserId: z.uuid().optional(),
  nextAction: z.string().max(500).optional(),
  nextActionDueAt: IsoInstantSchema.optional(),
  seriesId: z.uuid().optional(),
  notes: z.string().max(2000).optional(),
});

export const CreateBookingSchema = CreateBookingBaseSchema.superRefine((value, ctx) => {
  if (Date.parse(value.endsAt) <= Date.parse(value.startsAt)) {
    ctx.addIssue({
      code: "custom",
      path: ["endsAt"],
      message: "endsAt must be after startsAt — a booking occupies a real interval.",
    });
  }
  if (value.kind === "hold") {
    if (value.decisionAt === undefined) addRequiredHoldIssue(ctx, "decisionAt");
    else if (decisionAfterStart(value.decisionAt, value.startsAt)) {
      ctx.addIssue({ code: "custom", path: ["decisionAt"], message: DECISION_AFTER_START_MESSAGE });
    }
    if (value.ownerUserId === undefined) addRequiredHoldIssue(ctx, "ownerUserId");
    if (value.nextAction === undefined || value.nextAction.trim().length === 0) {
      addRequiredHoldIssue(ctx, "nextAction");
    }
    if (value.nextActionDueAt === undefined) addRequiredHoldIssue(ctx, "nextActionDueAt");
  } else if (value.rank !== undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["rank"],
      message: "Only a provisional hold has an option number.",
    });
  }
  if (value.kind === VIEWING_BOOKING_KIND && value.eventId !== undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["eventId"],
      message: VIEWING_HAS_NO_EVENT_MESSAGE,
    });
  }
});
export type CreateBookingInput = z.infer<typeof CreateBookingSchema>;

/**
 * Edit surface. Strict: kind/status never move through PATCH (transitions own
 * the lifecycle), and hygiene fields cannot be nulled off a live hold — they
 * may only be replaced with new values.
 */
export const UpdateBookingSchema = z
  .object({
    // Cross-lane move (the Board): a booking may change room, never lose one.
    spaceId: z.uuid().optional(),
    eventId: z.uuid().nullable().optional(),
    title: z.string().trim().min(1).max(200).optional(),
    eventType: z.string().trim().min(1).max(80).nullable().optional(),
    startsAt: IsoInstantSchema.optional(),
    endsAt: IsoInstantSchema.optional(),
    rank: z.number().int().min(1).optional(),
    jointFlag: z.boolean().optional(),
    decisionAt: IsoInstantSchema.optional(),
    ownerUserId: z.uuid().optional(),
    nextAction: z.string().trim().min(1).max(500).optional(),
    nextActionDueAt: IsoInstantSchema.optional(),
    seriesId: z.uuid().nullable().optional(),
    notes: z.string().max(2000).nullable().optional(),
    /** What the person saw of exactly the fields this changes, and of any part
     *  of the booking's standing, room, event and hours the change assumed
     *  (BOOKING_STANDING_SEEN_FIELDS). An API from before it refuses the key
     *  (this schema is strict), and the page sends the change again without it. */
    seen: BookingSeenSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (
      value.startsAt !== undefined &&
      value.endsAt !== undefined &&
      Date.parse(value.endsAt) <= Date.parse(value.startsAt)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["endsAt"],
        message: "endsAt must be after startsAt — a booking occupies a real interval.",
      });
    }
    const { seen: said, ...changes } = value;
    // The standing it only assumed is judged like the rest, and set aside here.
    const seen = said === undefined ? undefined : seenOfChangedFields(said, changes);
    if (seen !== undefined && !sameFieldNames(namedFields(seen), namedFields(changes))) {
      ctx.addIssue({
        code: "custom",
        path: ["seen"],
        message: "Say what was seen of exactly the fields this changes, and of no others but its standing.",
      });
    }
  });
export type UpdateBookingInput = z.infer<typeof UpdateBookingSchema>;

/** What a booking needs to become a live provisional hold (roadmap N3): a
 *  live hold carries a decision date, an owner and a dated next action, and
 *  a place on its ladder. Each is optional here because the booking may
 *  already have it; the API refuses the transition when the hold would still
 *  lack any, and the owner defaults to whoever makes it provisional. */
export const TransitionHoldSchema = z.object({
  decisionAt: IsoInstantSchema.optional(),
  ownerUserId: z.uuid().optional(),
  nextAction: z.string().trim().min(1).max(500).optional(),
  nextActionDueAt: IsoInstantSchema.optional(),
  rank: z.number().int().min(1).optional(),
  jointFlag: z.boolean().optional(),
});
export type TransitionHoldInput = z.infer<typeof TransitionHoldSchema>;

export const TransitionBookingSchema = z.object({
  toState: BookingStateSchema,
  note: z.string().max(2000).optional(),
  hold: TransitionHoldSchema.optional(),
  /** Why it was lost (migration 0100). Optional: a lost step that names no
   *  reason still records the loss. */
  lostReason: BookingLostReasonSchema.optional(),
  /** Why it is confirmed without all of what the venue's rule asks for
   *  (T-1116). Read only where the rule is not met and the venue allows an
   *  exception. An API from before it drops the key, and has no rule. */
  exceptionReason: ConfirmExceptionReasonSchema.optional(),
  /** What the page said, before the press, that confirming this does for its
   *  client: whom it emails, and whether it settles their enquiry. Where it
   *  would do anything else by now it is refused, and nothing is saved
   *  (CONFIRM_TELLS_OTHERWISE). Left out by a page that said that it emails
   *  nobody, or says nothing of it, and then it emails nobody and settles
   *  nothing. An API from before it drops the key. */
  tellClient: ClientToTellSchema.optional(),
  /** The standing, room, event and hours the step was pressed on, and what the
   *  person saw of each hold detail it gives. An API from before it drops the
   *  key (this schema is not strict) and judges the step as before. */
  seen: BookingSeenSchema.optional(),
}).refine((input) => input.hold === undefined || input.toState === "hold", {
  message: "Only a booking made provisional takes a hold's details.",
  path: ["hold"],
}).refine((input) => input.lostReason === undefined || input.toState === "lost", {
  message: "Only a booking marked lost takes a lost reason.",
  path: ["lostReason"],
}).refine((input) => input.exceptionReason === undefined || input.toState === "ink", {
  message: "Only a booking being confirmed takes a reason for an exception.",
  path: ["exceptionReason"],
}).refine((input) => input.tellClient === undefined || input.toState === "ink", {
  message: "Only a booking being confirmed tells its client.",
  path: ["tellClient"],
}).refine((input) => input.seen === undefined
  || sameFieldNames(namedFields(input.seen), [...BOOKING_STANDING_SEEN_FIELDS, ...namedFields(input.hold ?? {})].sort()), {
  message: "Say the standing, room, event and hours seen, and what was seen of each hold detail given.",
  path: ["seen"],
});
export type TransitionBookingInput = z.infer<typeof TransitionBookingSchema>;

/**
 * Enquiry→hold conversion (T-496; Canon §12 P0). Always creates a HOLD, so
 * the hygiene quartet is required at the schema level — no pencil without a
 * decision date, an owner, and a dated next action. spaceId/title/eventType
 * default from the enquiry server-side when omitted.
 */
export const ConvertEnquirySchema = z
  .object({
    enquiryId: z.uuid(),
    spaceId: z.uuid().optional(),
    title: z.string().trim().min(1).max(200).optional(),
    eventType: z.string().trim().min(1).max(80).optional(),
    startsAt: IsoInstantSchema,
    endsAt: IsoInstantSchema,
    rank: z.number().int().min(1).optional(),
    jointFlag: z.boolean().optional(),
    decisionAt: IsoInstantSchema,
    ownerUserId: z.uuid(),
    nextAction: z.string().trim().min(1).max(500),
    nextActionDueAt: IsoInstantSchema,
    notes: z.string().max(2000).optional(),
  })
  .superRefine((value, ctx) => {
    if (Date.parse(value.endsAt) <= Date.parse(value.startsAt)) {
      ctx.addIssue({
        code: "custom",
        path: ["endsAt"],
        message: "endsAt must be after startsAt — a booking occupies a real interval.",
      });
    }
    if (decisionAfterStart(value.decisionAt, value.startsAt)) {
      ctx.addIssue({ code: "custom", path: ["decisionAt"], message: DECISION_AFTER_START_MESSAGE });
    }
  });
export type ConvertEnquiryInput = z.infer<typeof ConvertEnquirySchema>;

/**
 * A viewing booked for an enquiry (migration 0100): a show-round of a room,
 * owned by whoever hosts it (the owner defaults to the person booking it). The
 * room defaults to the enquiry's when the guest chose one, the title to the
 * enquiry's name. A viewing carries no hold's hygiene and takes no event, so
 * it never changes where the enquiry's event stands.
 */
export const BookViewingSchema = z
  .object({
    enquiryId: z.uuid(),
    spaceId: z.uuid().optional(),
    title: z.string().trim().min(1).max(200).optional(),
    startsAt: IsoInstantSchema,
    endsAt: IsoInstantSchema,
    ownerUserId: z.uuid().optional(),
    notes: z.string().max(2000).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (Date.parse(value.endsAt) <= Date.parse(value.startsAt)) {
      ctx.addIssue({
        code: "custom",
        path: ["endsAt"],
        message: "endsAt must be after startsAt — a booking occupies a real interval.",
      });
    }
  });
export type BookViewingInput = z.infer<typeof BookViewingSchema>;

// ---------------------------------------------------------------------------
// Turnaround rules — minimal v0 (per space + event type, minutes), shaped
// like pricing_rules. Null spaceId = venue-wide; null eventType = all types.
// ---------------------------------------------------------------------------

export const TurnaroundRuleSchema = z.object({
  id: TurnaroundRuleIdSchema,
  venueId: z.uuid(),
  spaceId: z.uuid().nullable(),
  eventType: z.string().max(80).nullable(),
  name: z.string().min(1).max(200),
  minutes: z.number().int().nonnegative(),
  isActive: z.boolean(),
  createdAt: IsoInstantSchema,
  updatedAt: IsoInstantSchema,
});
export type TurnaroundRule = z.infer<typeof TurnaroundRuleSchema>;

// ---------------------------------------------------------------------------
// Turnaround rules as staff set them (T-637 slice A)
//
// Staff choose a room (or all rooms), an event type (or any) and the minutes;
// the rule's name is derived from that scope. A rule nobody has confirmed,
// such as a seeded demo value, has no confirmedAt and reads "Not confirmed".
// ---------------------------------------------------------------------------

/** The longest changeover one rule may hold: a day. */
export const TURNAROUND_MAX_MINUTES = 1440;

export const TurnaroundMinutesSchema = z.number().int().min(0).max(TURNAROUND_MAX_MINUTES);

export const TurnaroundRuleSettingSchema = TurnaroundRuleSchema.extend({
  /** When a person last saved the rule; null for one nobody has confirmed. */
  confirmedAt: IsoInstantSchema.nullable(),
  /** Who last saved it, when known. */
  updatedByName: z.string().nullable(),
});
export type TurnaroundRuleSetting = z.infer<typeof TurnaroundRuleSettingSchema>;

export const TurnaroundRulesResponseSchema = z.object({
  rules: z.array(TurnaroundRuleSettingSchema),
  /** The venue's rooms, in the venue's own order. */
  rooms: z.array(z.object({ id: z.uuid(), name: z.string() })),
  /** Event types the venue's bookings and events use, most used first. */
  eventTypes: z.array(z.string()),
});
export type TurnaroundRulesResponse = z.infer<typeof TurnaroundRulesResponseSchema>;

export const CreateTurnaroundRuleSchema = z.object({
  spaceId: z.uuid().nullable(),
  eventType: z.string().trim().min(1).max(80).nullable(),
  minutes: TurnaroundMinutesSchema,
});
export type CreateTurnaroundRule = z.infer<typeof CreateTurnaroundRuleSchema>;

export const UpdateTurnaroundRuleSchema = z.object({
  minutes: TurnaroundMinutesSchema,
  /** The rule's updatedAt as the editor last saw it: a newer change wins,
   *  and the editor is shown it rather than silently overwriting it. */
  expectedUpdatedAt: IsoInstantSchema,
});
export type UpdateTurnaroundRule = z.infer<typeof UpdateTurnaroundRuleSchema>;

/** Removing a rule. The query, because a DELETE carries no body. */
export const RetireTurnaroundRuleQuerySchema = z.object({
  /** The rule's updatedAt as the person removing it last saw it: a time set
   *  since stays, and is shown. Absent from a page opened before this existed. */
  expectedUpdatedAt: IsoInstantSchema.optional(),
});

// ---------------------------------------------------------------------------
// Conflict engine v0 output (Canon §4). Severity is graded, explanations are
// plain English, and unchecked things say `not_checked` — never OK.
// ---------------------------------------------------------------------------

export const CONFLICT_SEVERITIES = ["blocking", "warning", "info"] as const;
export const ConflictSeveritySchema = z.enum(CONFLICT_SEVERITIES);
export type ConflictSeverity = z.infer<typeof ConflictSeveritySchema>;

export const CALENDAR_CONFLICT_TYPES = [
  "ink_double_book",
  "hold_overlap",
  "insufficient_turnaround",
  // A viewing in a room that is in use: a confirmed booking, its set-up or
  // breakdown, or a house block (warning); another viewing (info).
  "viewing_overlap",
] as const;
export const CalendarConflictTypeSchema = z.enum(CALENDAR_CONFLICT_TYPES);
export type CalendarConflictType = z.infer<typeof CalendarConflictTypeSchema>;

export const CalendarConflictSchema = z.object({
  id: z.string().min(1),
  type: CalendarConflictTypeSchema,
  severity: ConflictSeveritySchema,
  spaceId: z.uuid(),
  entryIds: z.tuple([z.string().min(1), z.string().min(1)]),
  explanation: z.string().min(1),
});
export type CalendarConflict = z.infer<typeof CalendarConflictSchema>;

export const CheckedStatusSchema = z.object({ status: z.literal("checked") });

export const TurnaroundCheckStatusSchema = z.object({
  status: z.enum(["checked", "partial", "not_checked"]),
  uncoveredPairCount: z.number().int().nonnegative(),
  detail: z.string(),
});

export const ConflictReportSchema = z.object({
  conflicts: z.array(CalendarConflictSchema),
  checks: z.object({
    inkDoubleBook: CheckedStatusSchema,
    holdOverlap: CheckedStatusSchema,
    turnaround: TurnaroundCheckStatusSchema,
  }),
});
export type ConflictReport = z.infer<typeof ConflictReportSchema>;

// ---------------------------------------------------------------------------
// GET /calendar read model (Canon §12 P0) — one endpoint every view shares.
// ---------------------------------------------------------------------------

export const MAX_CALENDAR_RANGE_DAYS = 366;
const MAX_CALENDAR_RANGE_MS = MAX_CALENDAR_RANGE_DAYS * 24 * 60 * 60 * 1000;

export const CalendarQuerySchema = z
  .object({
    venueId: z.uuid(),
    from: IsoInstantSchema,
    to: IsoInstantSchema,
    // A venue's rooms; far above any venue's count, it only refuses abuse.
    spaceIds: z.array(z.uuid()).min(1).max(200).optional(),
  })
  .superRefine((value, ctx) => {
    const fromMs = Date.parse(value.from);
    const toMs = Date.parse(value.to);
    if (toMs <= fromMs) {
      ctx.addIssue({
        code: "custom",
        path: ["to"],
        message: "to must be after from.",
      });
      return;
    }
    if (toMs - fromMs > MAX_CALENDAR_RANGE_MS) {
      ctx.addIssue({
        code: "custom",
        path: ["to"],
        message: `Calendar range must not exceed ${String(MAX_CALENDAR_RANGE_DAYS)} days.`,
      });
    }
  });
export type CalendarQuery = z.infer<typeof CalendarQuerySchema>;

export const CalendarRoomSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1),
  slug: z.string().min(1),
  sortOrder: z.number().int(),
});
export type CalendarRoom = z.infer<typeof CalendarRoomSchema>;

export const CalendarBookingEntrySchema = z.object({
  entryType: z.literal("booking"),
  id: BookingIdSchema,
  spaceId: z.uuid(),
  kind: BookingKindSchema,
  status: BookingLivenessSchema,
  state: BookingStateSchema,
  // What is stored, which may be "": rows written before #350 took a public
  // enquiry's blank name as their title. Every writer refuses an empty title
  // (Create/UpdateBookingSchema), so giving the booking one in the Diary is
  // how such a row is put right; refusing it here failed the venue's whole
  // range on GET /calendar instead (API-9).
  title: z.string().max(200),
  eventType: z.string().max(80).nullable(),
  startsAt: IsoInstantSchema,
  endsAt: IsoInstantSchema,
  rank: z.number().int().min(1).nullable(),
  jointFlag: z.boolean(),
  decisionAt: IsoInstantSchema.nullable(),
  ownerUserId: z.uuid().nullable(),
  nextAction: z.string().max(500).nullable(),
  nextActionDueAt: IsoInstantSchema.nullable(),
  eventId: z.uuid().nullable(),
  seriesId: z.uuid().nullable(),
  // --- Command Centre card face (C1) -------------------------------------
  // Optional so older servers and recorded fixtures stay valid (the
  // turnaroundRules contract); nullable because a booking may have no
  // event, or the event may be soft-deleted. guestCount is the event's
  // legacy working number — the headcount triple stays server-side until
  // a card needs it. notes is the booking's own margin note.
  eventName: z.string().max(200).nullable().optional(),
  clientName: z.string().max(200).nullable().optional(),
  guestCount: z.number().int().nonnegative().nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  // The owner as a person (T-619): the user's display name, else their name.
  // `ownerUserId` alone is a uuid nobody can act on. Optional for the same
  // reason as the fields above (older servers, recorded fixtures); null when
  // the booking has no owner or that user row is gone.
  ownerName: z.string().max(200).nullable().optional(),
});
export type CalendarBookingEntry = z.infer<typeof CalendarBookingEntrySchema>;

/** What an event has on the Diary, read across all its bookings whatever
 *  their dates: "ink" while a confirmed booking of it is live, else "hold"
 *  while a provisional option is, else null (interest only, or nothing). */
export const CalendarPhaseEventBookingSchema = BookingKindSchema.extract(["ink", "hold"]);
export type CalendarPhaseEventBooking = z.infer<typeof CalendarPhaseEventBookingSchema>;

/** Room-scoped, timed phases only — the Occupancy Footprint on a lane. */
export const CalendarPhaseEntrySchema = z.object({
  entryType: z.literal("phase"),
  id: z.uuid(),
  spaceId: z.uuid(),
  eventId: z.uuid(),
  // As stored, trimmed, and at most an event's name: GET /calendar names an
  // event stored without one by eventNameFor, and this read still takes "",
  // since refusing it failed the venue's whole range once a phase was placed.
  eventName: z.string().trim().max(200),
  // What the event is, which chooses the changeover time before it. Optional
  // so an older server's answer stays valid: absent, only a time for any
  // event applies.
  eventType: z.string().max(80).nullable().optional(),
  name: z.string().min(1),
  startsAt: IsoInstantSchema,
  endsAt: IsoInstantSchema,
  sortOrder: z.number().int(),
  // Whether the phase's event is booked, and how firmly (above). A phase of
  // an event that is not on the board (tomorrow's setup tonight) says from
  // this whether the building is needed for it, and whether only
  // provisionally. Optional so an older server's answer and recorded
  // fixtures stay valid: a phase without it reads as it did before.
  eventBooking: CalendarPhaseEventBookingSchema.nullable().optional(),
  // Which kind of phase it is, as stored: "arrival" is the doors, "breakdown"
  // the clear-down (EventPhaseTemplateKeySchema); null for one with no kind,
  // such as the room's own Setup. A plain string, so that a kind this page
  // does not know never fails the venue's whole range. Optional so an older
  // server's answer and recorded fixtures stay valid: a phase without it is
  // read by its name and its hours, as before.
  templateKey: z.string().max(40).nullable().optional(),
});
export type CalendarPhaseEntry = z.infer<typeof CalendarPhaseEntrySchema>;

export const CalendarEntrySchema = z.discriminatedUnion("entryType", [
  CalendarBookingEntrySchema,
  CalendarPhaseEntrySchema,
]);
export type CalendarEntry = z.infer<typeof CalendarEntrySchema>;

/** The venue's turnaround guidance rules, as the calendar read model carries
 *  them: the same rows the server's conflict engine resolves (most-specific
 *  active rule for (spaceId, incoming eventType), ties toward the LARGEST
 *  minutes). Exposed so a client can draw guideline buffers for positions
 *  that do not exist yet (the When ribbon's hatched shoulders) — guidance
 *  for the team's own judgement, never an enforced gap. */
export const CalendarTurnaroundRuleSchema = z.object({
  spaceId: z.uuid().nullable(),
  eventType: z.string().max(80).nullable(),
  name: z.string().min(1).max(200),
  minutes: z.number().int().nonnegative(),
  isActive: z.boolean(),
});
export type CalendarTurnaroundRule = z.infer<typeof CalendarTurnaroundRuleSchema>;

/** How far ahead the Diary's venue-wide decisions list looks: the horizon of
 *  the first hold reminder (T-7), so a provisional hold joins the list on the
 *  day its owner's first reminder is due. */
export const DECISIONS_DUE_HORIZON_DAYS = 7;

/** The most provisional holds one calendar read carries on that list. */
export const DECISIONS_DUE_LIMIT = 50;

/** A hold that belongs on the decisions list: provisional, still active, and
 *  carrying the decision date the list is ordered by. */
const DecisionDueHoldSchema = CalendarBookingEntrySchema.refine(
  (entry) => entry.kind === "hold" && entry.status === "active" && entry.decisionAt !== null,
  { message: "Only an active hold with a decision date is a decision due." },
);

/** The venue-wide list of provisional holds whose decision date has passed or
 *  falls within DECISIONS_DUE_HORIZON_DAYS — whatever the booking's own date,
 *  so a hold six months out still appears on this week's board. */
export const CalendarDecisionsDueSchema = z.object({
  /** Most overdue first. Full calendar entries, so the Diary can open one
   *  without first moving the board to its week. */
  holds: z.array(DecisionDueHoldSchema).max(DECISIONS_DUE_LIMIT),
  /** Every such hold in the venue; larger than `holds.length` when capped. */
  total: z.number().int().nonnegative(),
}).refine((list) => list.total >= list.holds.length, {
  message: "total cannot be smaller than the holds listed.",
  path: ["total"],
});
export type CalendarDecisionsDue = z.infer<typeof CalendarDecisionsDueSchema>;

/** How far ahead the Diary's venue-wide Needs attention list looks for next
 *  actions: the same week as the decisions list (roadmap N3). */
export const NEXT_ACTIONS_DUE_HORIZON_DAYS = 7;

/** The most provisional holds one calendar read carries on that list. */
export const NEXT_ACTIONS_DUE_LIMIT = 50;

/** A hold that belongs on Needs attention: provisional, still active, and
 *  carrying the next action date the list is ordered by. */
const NextActionDueHoldSchema = CalendarBookingEntrySchema.refine(
  (entry) => entry.kind === "hold" && entry.status === "active" && entry.nextActionDueAt !== null,
  { message: "Only an active hold with a next action date needs attention." },
);

/** The venue-wide list of provisional holds whose next action is overdue or
 *  due within NEXT_ACTIONS_DUE_HORIZON_DAYS, whatever the booking's own date,
 *  so a hold six months out still appears on this week's board. */
export const CalendarNextActionsDueSchema = z.object({
  /** Most overdue first. Full calendar entries, so the Diary can open one
   *  without first moving the board to its week. */
  holds: z.array(NextActionDueHoldSchema).max(NEXT_ACTIONS_DUE_LIMIT),
  /** Every such hold in the venue; larger than `holds.length` when capped. */
  total: z.number().int().nonnegative(),
}).refine((list) => list.total >= list.holds.length, {
  message: "total cannot be smaller than the holds listed.",
  path: ["total"],
});
export type CalendarNextActionsDue = z.infer<typeof CalendarNextActionsDueSchema>;

/** How far ahead the Diary's venue-wide Contested dates list looks (roadmap
 *  N3): a year of the ladder. */
export const CONTESTED_HORIZON_DAYS = 365;

/** The most contested dates one calendar read carries, soonest first. */
export const CONTESTED_LIMIT = 20;

/** One room and time that more than one live booking wants (roadmap N3):
 *  provisional holds crossing each other, or a hold crossing a confirmed
 *  booking, as the conflict engine's hold overlap counts them. Bookings that
 *  cross in a chain (A with B, B with C) are one contested time. */
export const CalendarContestedDateSchema = z.object({
  spaceId: z.uuid(),
  /** The earliest start and latest end of the bookings in contest. */
  startsAt: IsoInstantSchema,
  endsAt: IsoInstantSchema,
  /** Confirmed bookings first, then the holds in ladder order (unranked
   *  last); full calendar entries, so each opens where it stands. */
  bookings: z.array(CalendarBookingEntrySchema).min(2),
}).refine((date) => date.bookings.some((entry) => entry.kind === "hold"), {
  message: "A contested date has at least one provisional hold.",
  path: ["bookings"],
});
export type CalendarContestedDate = z.infer<typeof CalendarContestedDateSchema>;

/** The venue's contested dates from now to CONTESTED_HORIZON_DAYS ahead. */
export const CalendarContestedSchema = z.object({
  dates: z.array(CalendarContestedDateSchema).max(CONTESTED_LIMIT),
  /** Every contested date in the horizon; larger than `dates.length` when
   *  capped. */
  total: z.number().int().nonnegative(),
}).refine((list) => list.total >= list.dates.length, {
  message: "total cannot be smaller than the dates listed.",
  path: ["total"],
});
export type CalendarContested = z.infer<typeof CalendarContestedSchema>;

/** The most ready bookings one calendar read carries, soonest first. */
export const READY_TO_CONFIRM_LIMIT = 50;

/** A booking whose venue's rule for confirming is met (T-1116): provisional or
 *  interest only, still active. */
const ReadyToConfirmEntrySchema = CalendarBookingEntrySchema.refine(
  (entry) => (entry.kind === "hold" || entry.kind === "prospect") && entry.status === "active",
  { message: "Only an active booking that is not confirmed yet is ready to confirm." },
);

/** The venue-wide list of bookings that can be confirmed by the venue's rule,
 *  whatever their own date. */
export const CalendarReadyToConfirmSchema = z.object({
  bookings: z.array(ReadyToConfirmEntrySchema).max(READY_TO_CONFIRM_LIMIT),
  /** Every such booking in the venue; larger than `bookings.length` when capped. */
  total: z.number().int().nonnegative(),
}).refine((list) => list.total >= list.bookings.length, {
  message: "total cannot be smaller than the bookings listed.",
  path: ["total"],
});
export type CalendarReadyToConfirm = z.infer<typeof CalendarReadyToConfirmSchema>;

export const CalendarResponseSchema = z.object({
  venueId: z.uuid(),
  /** The venue the rooms are of: a room's slug is unique within its venue
   *  only. Optional so older servers stay valid; a client that needs it to
   *  picture a room treats absence as "not known". */
  venueSlug: z.string().optional(),
  range: z.object({ from: IsoInstantSchema, to: IsoInstantSchema }),
  rooms: z.array(CalendarRoomSchema),
  entries: z.array(CalendarEntrySchema),
  conflicts: ConflictReportSchema,
  /** Optional so older servers (and recorded fixtures) stay valid; a client
   *  that needs buffer geometry treats absence as "guidelines unavailable". */
  turnaroundRules: z.array(CalendarTurnaroundRuleSchema).optional(),
  /** Optional so older servers stay valid; a client treats absence as "the
   *  venue-wide list is unavailable", never as "nothing is due". */
  decisionsDue: CalendarDecisionsDueSchema.optional(),
  /** Optional so older servers stay valid; a client treats absence as "the
   *  venue-wide list is unavailable", never as "nothing needs attention". */
  nextActionsDue: CalendarNextActionsDueSchema.optional(),
  /** Optional so older servers stay valid; a client treats absence as "the
   *  venue-wide list is unavailable", never as "nothing is contested". */
  contested: CalendarContestedSchema.optional(),
  /** Absent where the venue has set no rule for confirming (T-1116), and from
   *  an older server: nothing is called ready then. */
  readyToConfirm: CalendarReadyToConfirmSchema.optional(),
});
export type CalendarResponse = z.infer<typeof CalendarResponseSchema>;
