import { z } from "zod";
import { BUILDING_DAY_FIRST_YEAR, BUILDING_DAY_LAST_YEAR, BUILDING_TICK_GRACE_MS, buildingTickDays } from "./building-checks.js";
import { refuseUnstorable } from "./event-day-ops.js";
import { MAX_MINOR_UNIT_AMOUNT } from "./proposal.js";
import { addRotaDays } from "./staff-rota-checks.js";

// ---------------------------------------------------------------------------
// The night's close (T-1065): what the floor hands on when the building is
// shut, once for the whole night and not once for each room.
//
// A night is a venue's board day. It holds when the last guest left, and one
// record for each thing used, each thing damaged and each note about the
// building, written by whoever saw it. A thing may belong to a booking or to
// none. Closing the night is one press, which can be taken back and stays on
// record. Afterwards the office looks through it and says what is charged
// for, or that nothing is: a figure it has decided on, never a bill sent.
//
// Every moment is the person's own, read from the corrected clock when they
// pressed, beside the server's when it arrived: a tablet without signal in a
// cellar sends its night the next morning, and it is still last night's.
// ---------------------------------------------------------------------------

const UUID = z.uuid();
const IsoInstantSchema = z.iso.datetime({ offset: true });

/** A night, by the board day it belongs to. */
export const NightDaySchema = z.iso.date({ error: "Use a date such as 2026-11-14" })
  .refine((date) => {
    const year = Number(date.slice(0, 4));
    return year >= BUILDING_DAY_FIRST_YEAR && year <= BUILDING_DAY_LAST_YEAR;
  }, { message: `Use a date between ${String(BUILDING_DAY_FIRST_YEAR)} and ${String(BUILDING_DAY_LAST_YEAR)}` });

export const NIGHT_ITEM_KINDS = ["used", "damage", "building"] as const;
export const NightItemKindSchema = z.enum(NIGHT_ITEM_KINDS);
export type NightItemKind = z.infer<typeof NightItemKindSchema>;

export const NIGHT_ITEM_WORDS_MAX = 1000;
export const NIGHT_ITEM_QUANTITY_MAX = 9999;
export const NIGHT_ITEM_PHOTOS_MAX = 6;
export const NIGHT_REVIEW_NOTE_MAX = 1000;
/** Everything one night can hold: far more than a real one, so a fault cannot fill the table. */
export const NIGHT_ITEMS_MAX = 200;

/** What a photograph can be kept with: a thing damaged, or a note about the building. */
export function nightItemTakesPhotos(kind: NightItemKind): boolean {
  return kind !== "used";
}

/** What the office can charge for. A note about the building is nobody's bill. */
export function nightItemIsChargeable(kind: NightItemKind): boolean {
  return kind !== "building";
}

const WordsSchema = z.string().trim().min(1, "Write what it was").max(NIGHT_ITEM_WORDS_MAX).superRefine(refuseUnstorable);

/**
 * One thing used, damaged or noted. Its id is in the address and is made on
 * the device, so the same record sent twice is one record. `revision` is the
 * one it was changed from, and null for a new one.
 */
export const WriteNightItemSchema = z.object({
  kind: NightItemKindSchema,
  words: WordsSchema,
  /** How many, where that says something: bottles, chairs, hours. */
  quantity: z.number().int().min(1).max(NIGHT_ITEM_QUANTITY_MAX).nullable(),
  bookingId: UUID.nullable(),
  spaceId: UUID.nullable(),
  /** The photographs kept with it, in order, each uploaded first. */
  photoIds: z.array(UUID).max(NIGHT_ITEM_PHOTOS_MAX),
  /** When the person wrote it, by the corrected clock. */
  writtenAt: IsoInstantSchema,
  revision: z.number().int().min(1).nullable(),
}).strict().superRefine((item, ctx) => {
  if (new Set(item.photoIds).size !== item.photoIds.length) {
    ctx.addIssue({ code: "custom", path: ["photoIds"], message: "A photograph appears once." });
  }
  if (item.photoIds.length > 0 && !nightItemTakesPhotos(item.kind)) {
    ctx.addIssue({ code: "custom", path: ["photoIds"], message: "Photographs go with damage or with a note about the building." });
  }
});
export type WriteNightItem = z.input<typeof WriteNightItemSchema>;
export type WriteNightItemData = z.output<typeof WriteNightItemSchema>;

export const RemoveNightItemSchema = z.object({
  revision: z.number().int().min(1),
  removedAt: IsoInstantSchema,
}).strict();
export type RemoveNightItem = z.infer<typeof RemoveNightItemSchema>;

/** When the last guest left, or null to take it back. `was` is what the page showed. */
export const SetLastGuestSchema = z.object({
  leftAt: IsoInstantSchema.nullable(),
  was: IsoInstantSchema.nullable(),
  writtenAt: IsoInstantSchema,
}).strict().refine((said) => said.leftAt !== null || said.was !== null, { message: "Say when the last guest left.", path: ["leftAt"] });
export type SetLastGuest = z.infer<typeof SetLastGuestSchema>;

/** The press that closes the night: its key makes a replay the same press. */
export const CloseNightSchema = z.object({
  key: UUID,
  closedAt: IsoInstantSchema,
}).strict();
export type CloseNight = z.infer<typeof CloseNightSchema>;

/** Taking a close back names the one the page showed, never a later one. */
export const ReopenNightSchema = z.object({
  closeId: UUID,
  reopenedAt: IsoInstantSchema,
}).strict();
export type ReopenNight = z.infer<typeof ReopenNightSchema>;

const ReviewNoteSchema = z.string().trim().max(NIGHT_REVIEW_NOTE_MAX).superRefine(refuseUnstorable)
  .transform((note) => (note === "" ? null : note)).nullable();

/**
 * The office's look through a closed night, in one press: every item as they
 * read it, by its revision, so nothing that came in meanwhile is passed over
 * unseen. `was` is the moment of the review the page showed, or null where it
 * showed none, so a colleague's decisions are never replaced unread. A charge
 * is whole pence, and null says that nothing is charged.
 */
export const ReviewNightSchema = z.object({
  closeId: UUID,
  was: IsoInstantSchema.nullable(),
  items: z.array(z.object({
    id: UUID,
    revision: z.number().int().min(1),
    chargeMinor: z.number().int().min(1, "Write an amount, or charge nothing").max(MAX_MINOR_UNIT_AMOUNT).nullable(),
    note: ReviewNoteSchema,
  }).strict()).max(NIGHT_ITEMS_MAX),
  note: ReviewNoteSchema,
}).strict().refine((review) => new Set(review.items.map((item) => item.id)).size === review.items.length, {
  message: "Each thing appears once.", path: ["items"],
});
export type ReviewNight = z.input<typeof ReviewNightSchema>;
export type ReviewNightData = z.output<typeof ReviewNightSchema>;

// ---------------------------------------------------------------------------
// What is read back. These are lenient: a page opened before a later release
// passes over a key it does not know.
// ---------------------------------------------------------------------------

export const NightPhotoSchema = z.object({
  id: UUID,
  /** Where it is read for the next five minutes, or null where no private store is set up. */
  readUrl: z.string().nullable(),
});
export type NightPhoto = z.infer<typeof NightPhotoSchema>;

export const NightItemSchema = z.object({
  id: UUID,
  kind: NightItemKindSchema,
  words: z.string(),
  quantity: z.number().int().nullable(),
  bookingId: UUID.nullable(),
  spaceId: UUID.nullable(),
  photos: z.array(NightPhotoSchema),
  /** Photographs that were let go: after a year, or with somebody's details. */
  photosGone: z.boolean(),
  writtenAt: IsoInstantSchema,
  writtenByUserId: UUID.nullable(),
  writtenByName: z.string(),
  revision: z.number().int(),
  /** Written after the night had been closed. */
  afterClose: z.boolean(),
  /** Whether the office has looked at it as it stands. */
  decided: z.boolean(),
  /** What the office charges for it, in pence, and its note. Null for nothing, and always null where `figuresShown` is false. */
  chargeMinor: z.number().int().nullable(),
  chargeNote: z.string().nullable(),
});
export type NightItem = z.infer<typeof NightItemSchema>;

/** One use of a room on the night, with what the product already knows of it. */
export const NightRoomSchema = z.object({
  bookingId: UUID,
  spaceId: UUID,
  spaceName: z.string(),
  /** The Diary's title: a page the floor reads draws it as the board does. */
  title: z.string(),
  startsAt: IsoInstantSchema,
  endsAt: IsoInstantSchema,
  doneAt: IsoInstantSchema.nullable(),
  cleanedAt: IsoInstantSchema.nullable(),
  /** When the event's own record of the day says it ended. */
  eventEndedAt: IsoInstantSchema.nullable(),
});
export type NightRoom = z.infer<typeof NightRoomSchema>;

export const NIGHT_STANDINGS = ["open", "closed", "reviewed"] as const;
export type NightStanding = (typeof NIGHT_STANDINGS)[number];

export const NightCloseMarkSchema = z.object({
  id: UUID,
  closedAt: IsoInstantSchema,
  closedByUserId: UUID.nullable(),
  closedByName: z.string(),
});
export type NightCloseMark = z.infer<typeof NightCloseMarkSchema>;

export const NightSchema = z.object({
  day: NightDaySchema,
  standing: z.enum(NIGHT_STANDINGS),
  rooms: z.array(NightRoomSchema),
  lockup: z.object({ ticked: z.number().int(), of: z.number().int() }),
  suppliersStillIn: z.number().int(),
  lastGuest: z.object({ leftAt: IsoInstantSchema, saidByName: z.string() }).nullable(),
  items: z.array(NightItemSchema),
  close: NightCloseMarkSchema.nullable(),
  review: z.object({
    at: IsoInstantSchema,
    byName: z.string(),
    note: z.string().nullable(),
    /** The office has since changed or taken away a thing it had decided on: why a night with nothing left to decide is to be looked through again. */
    decisionTakenOff: z.boolean(),
  }).nullable(),
  /** The office's figures and its notes are for the office: false says that this reader is not shown them, never that there are none. */
  figuresShown: z.boolean(),
  currency: z.literal("GBP"),
});
export type Night = z.infer<typeof NightSchema>;

/** A night in the office's list, which only the office reads. */
export const NightSummarySchema = z.object({
  day: NightDaySchema,
  standing: z.enum(NIGHT_STANDINGS),
  closedAt: IsoInstantSchema.nullable(),
  closedByName: z.string().nullable(),
  /** Who looked it through, while that look stands. */
  reviewedByName: z.string().nullable(),
  used: z.number().int(),
  damage: z.number().int(),
  building: z.number().int(),
  chargeMinor: z.number().int(),
});
export type NightSummary = z.infer<typeof NightSummarySchema>;

export const NIGHTS_PAGE = 30;
export const NightsQuerySchema = z.object({ before: NightDaySchema.optional() }).strict();
export const NightsSchema = z.object({
  nights: z.array(NightSummarySchema),
  more: z.boolean(),
  /** How many closed nights are still to look through, those not on this page too. */
  toLookThrough: z.number().int(),
});
export type Nights = z.infer<typeof NightsSchema>;

// ---------------------------------------------------------------------------
// Rules both sides keep
// ---------------------------------------------------------------------------

/** How far a device's clock may run ahead of the server's. */
export const NIGHT_FUTURE_TOLERANCE_MS = 5 * 60_000;
/** How long a night written without signal may take to arrive. */
export const NIGHT_ARRIVAL_MS = 7 * 24 * 3_600_000;
/** How many board days back the office may still write on. */
export const NIGHT_OFFICE_DAYS = 31;
/** A photograph is let go this long after its night. */
export const NIGHT_PHOTO_MONTHS = 12;

export type NightWindow = "open" | "ahead" | "not_yet" | "over" | "too_late";

/**
 * Whether something written at `atMs` on a device, and arriving at `nowMs`,
 * may go on the night of `day`. The floor writes on the board's day, and on
 * the night before for the hours after the board rolls, by the moment they
 * wrote it, not by when it arrived. The office may also go back to any of
 * the last board days.
 */
export function nightWindow(
  day: string,
  atMs: number,
  nowMs: number,
  venue: { readonly dayBoundaryHour: number; readonly timeZone: string },
  office: boolean,
): NightWindow {
  if (atMs > nowMs + NIGHT_FUTURE_TOLERANCE_MS) return "ahead";
  const written = buildingTickDays(atMs, venue.dayBoundaryHour, venue.timeZone);
  const today = written[written.length - 1] ?? day;
  if (day > today) return "not_yet";
  if (written.includes(day) && nowMs - atMs <= NIGHT_ARRIVAL_MS) return "open";
  if (office) {
    const now = buildingTickDays(nowMs, venue.dayBoundaryHour, venue.timeZone);
    const latest = now[now.length - 1] ?? day;
    if (day >= addRotaDays(latest, -NIGHT_OFFICE_DAYS)) return "open";
  }
  return written.includes(day) ? "too_late" : "over";
}

/** How the night stands: closed by a live press, and looked through since anything last changed. */
export function nightStanding(night: {
  readonly closed: boolean;
  readonly reviewedAt: string | null;
  readonly undecided: number;
}): NightStanding {
  if (!night.closed) return "open";
  return night.reviewedAt !== null && night.undecided === 0 ? "reviewed" : "closed";
}

/** How long after a board day has ended its night may still be written by the floor. */
export const NIGHT_GRACE_MS = BUILDING_TICK_GRACE_MS;
