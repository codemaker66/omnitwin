import { z } from "zod";
import { ConfigurationIdSchema, LayoutStyleSchema } from "./configuration.js";
import { SetupPhaseSchema } from "./hallkeeper-accessories.js";
import { EventInstructionsSchema } from "./hallkeeper-instructions.js";
import { GangwayReviewSchema } from "./gangway-review.js";
import { TimezoneSchema, DEFAULT_VENUE_TIMEZONE } from "./venue.js";
import { ZONES, ZoneSchema, type Zone } from "./zone.js";
import { SheetPaperCheckSchema } from "./sheet-paper-check.js";
import { SheetEventNumbersSchema } from "./sheet-guests.js";
import { LinesSinceApprovedSchema, SheetLineChangesSchema } from "./sheet-line-changes.js";
import { TableDressingSchema } from "./table-dressing.js";

// Re-export the Zone primitives so existing import paths through
// hallkeeper-v2 (including the `index.ts` re-export block) continue to
// resolve identically. Canonical source: `./zone.js`.
export { ZONES, ZoneSchema };
export type { Zone };

// ---------------------------------------------------------------------------
// Hallkeeper Sheet V2 — phase ▸ zone ▸ row hierarchy
//
// v1 was a flat `rows[]` with `setupGroup` used to sort. That's what the
// old API serves today. v2 restructures the shape around how the
// hallkeeper actually works the room:
//
//   phase  — WHEN to set up (ordered by physical-dependency: structure →
//            furniture → dress → technical → final)
//   zone   — WHERE in the room (north/south/east/west walls, entrance,
//            centre, perimeter) so the hallkeeper walks a foot path
//   row    — the item itself, with `afterDepth` to sort prerequisite
//            chains within the zone (cloth before runner before
//            centrepiece)
//
// Every row has a stable `key` that persists checkbox state across
// hydrations (page refresh, tab reload). The key is built from
// phase|zone|name|afterDepth so the same logical item survives even
// if the config is re-saved with different placed-object UUIDs.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Zone — canonical source now in ./zone.ts (extracted to break circular
// imports with hallkeeper-instructions ↔ event-requirements). Re-exported
// above so callers resolving via this module still work.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// ManifestRowV2 — single manifest line
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// RowPosition — floor-plan coordinates for one placement aggregated into
// this row. Used by the tablet page to draw markers on the diagram and
// by the PDF for a "see diagram" reference grid. Coordinates are in the
// space's floor-plan frame, same units as space.widthM / lengthM.
// ---------------------------------------------------------------------------

export const RowPositionSchema = z.object({
  /** Source placed-object UUID — lets the tablet link back to the 3D scene. */
  objectId: z.uuid(),
  /** X in metres, floor-plan frame. */
  x: z.number(),
  /** Z in metres, floor-plan frame. */
  z: z.number(),
  /** Y rotation in radians — lets the renderer orient the marker. */
  rotationY: z.number(),
});
export type RowPosition = z.infer<typeof RowPositionSchema>;

// ---------------------------------------------------------------------------
// ManifestRowV2 — single manifest line
// ---------------------------------------------------------------------------

export const ManifestRowV2Schema = z.object({
  /** Stable idempotent key — survives re-saves. phase|zone|name|afterDepth. */
  key: z.string().min(1).max(300),
  /** Item name ("6ft Round Table with 10 chairs", "Gold Chair Sash"). */
  name: z.string().min(1).max(200),
  /** Category — "table", "chair", "decor", "av"… drives icon choice. */
  category: z.string().min(1).max(40),
  /** Quantity at this zone. */
  qty: z.number().int().nonnegative(),
  /**
   * Dependency depth within the zone — 0 renders before 1 before 2.
   * Used to order "cloth → runner → centrepiece" under one table row.
   */
  afterDepth: z.number().int().nonnegative().max(5),
  /** True if this row is an accessory implied by a parent placement. */
  isAccessory: z.boolean(),
  /**
   * Planner-authored notes from the union of placed-object `notes`
   * fields that aggregate into this row, joined with " · ". Empty string
   * when no source placement carried a note.
   *
   * No length cap of its own: a row gathers every distinct note of its
   * pieces (eight tables' notes, and the linen each table takes), so its
   * length grows with the room. The bound is each piece's note (500, the
   * planner's limit); the phone shows the row's notes in full and the paper
   * carries them across pages. A fixed cap here made one detailed wedding
   * fail the whole sheet and every submit (audit hallkeeper-ops-5).
   */
  notes: z.string().default(""),
  /**
   * Floor-plan coordinates for every placement that aggregates into
   * this row. Empty for accessory rows — accessories don't have their
   * own coordinates, they follow their parent's.
   */
  positions: z.array(RowPositionSchema).default([]),
  /**
   * The planner's names for the pieces in this row ("Table 1", "Table 2"),
   * from placed_objects.metadata.displayLabel, so the crew sets the right
   * linen at the right number. Absent on rows (and frozen sheets) that
   * carry none; formatTableLabels prints them.
   */
  labels: z.array(z.string().min(1).max(80)).max(500).optional(),
  /**
   * What the planner dressed this row's tables with: linen, place setting,
   * chair style and centrepiece (table-dressing.ts). A field of its own, never
   * part of `notes`. Which of them have it; the cloths themselves are counted
   * by a row of their own (chosenCloth, or the hall's rule). Left out where no table of the row has any, so a sheet
   * frozen before 29 December 2026 has none, and that says nothing of its
   * tables. dressingWords (sheet-brief.ts) gives the words to read.
   */
  dressing: z.array(TableDressingSchema).optional(),
});

export type ManifestRowV2 = z.infer<typeof ManifestRowV2Schema>;

// ---------------------------------------------------------------------------
// PhaseZones — rows grouped by zone, sorted by afterDepth
// ---------------------------------------------------------------------------

export const PhaseZoneSchema = z.object({
  zone: ZoneSchema,
  rows: z.array(ManifestRowV2Schema),
});
export type PhaseZone = z.infer<typeof PhaseZoneSchema>;

export const PhaseSchema = z.object({
  phase: SetupPhaseSchema,
  zones: z.array(PhaseZoneSchema),
});
export type Phase = z.infer<typeof PhaseSchema>;

// ---------------------------------------------------------------------------
// Timing — "setup from X, guests in at Y". Read it through sheetTimes()
// (sheet-brief.ts), which also gives Ready by: the planner's final-touches
// time, else guests in (Blake, 18 November 2026).
// ---------------------------------------------------------------------------

export const TimingSchema = z.object({
  /**
   * ISO-8601 datetime guests come in: the start of the event's doors phase
   * (its arrival) in the room when it lies inside the Diary booking (hireDoors
   * in sheet-brief.ts), otherwise the booking's own start. The owner ruled on
   * 5 December 2026 that a booking's start is the hire window, set-up
   * included; a booking with no doors phase keeps the reading every sheet had
   * before.
   */
  eventStart: z.iso.datetime(),
  /**
   * ISO-8601 datetime the setup window OPENS. The name is historical and stays
   * because approved snapshots are frozen: this was printed as the finish line
   * until 18 November 2026, but each of its sources starts a window — with
   * doors, the hire's start or an earlier room phase (hireDoors); without, the
   * earliest room phase before the booking (the Day Board's setup start), or
   * the booking start less the room's changeover time. It is never the time
   * the room must be ready; that is sheetTimes().readyBy.
   *
   * Null when the venue has not recorded a changeover time for this room and
   * the planner has scheduled no earlier phase. Null is the honest absence: a
   * setup time invented from a constant is an hour a hallkeeper can act on and
   * be wrong about. Widening from required to nullable is backward compatible;
   * every stored snapshot still validates.
   */
  setupBy: z.iso.datetime().nullable(),
  /** Real minutes between setupBy (setup opens) and eventStart (guests in); null whenever setupBy is. */
  bufferMinutes: z.number().int().nonnegative().nullable(),
});
export type Timing = z.infer<typeof TimingSchema>;

// ---------------------------------------------------------------------------
// SheetApproval — audit metadata for an approved sheet
//
// Populated by the data assembler when the linked configuration is in
// the `approved` review state AND a sheet snapshot has been frozen.
// Null otherwise — the renderer hides the approver stamp cleanly.
//
// `version` is the snapshot-table version (1-based, gapless within a
// configuration). `approverName` is the display name of the staff user
// who approved, falling back to their email if no name is set.
// ---------------------------------------------------------------------------

export const SheetApprovalSchema = z.object({
  /** Snapshot version — starts at 1, increments on each new approval. */
  version: z.number().int().min(1),
  /** ISO-8601 datetime the approval was recorded. */
  approvedAt: z.iso.datetime(),
  /** Display name of the approving staff user (email fallback). */
  approverName: z.string().min(1).max(200),
});
export type SheetApproval = z.infer<typeof SheetApprovalSchema>;

// ---------------------------------------------------------------------------
// HallkeeperSheetV2 — full payload consumed by the web view / PDF renderer
// ---------------------------------------------------------------------------

/** Frozen, real-metre catalogue footprints. Every placed object is retained,
 * including chairs folded into their table's operational manifest row. */
export const HallkeeperFloorPlanSchema = z.object({
  coordinateSpace: z.literal("real_m_v1"),
  outline: z.array(z.object({ x: z.number(), z: z.number() })).min(3),
  objects: z.array(z.object({
    objectId: z.uuid(),
    assetDefinitionId: z.uuid(),
    name: z.string(),
    category: z.string(),
    x: z.number(),
    z: z.number(),
    rotationY: z.number(),
    scale: z.number().positive(),
    widthM: z.number().positive(),
    depthM: z.number().positive(),
    collisionType: z.enum(["box", "cylinder"]),
    /** The planner's name for this piece ("Table 5"), printed on the plan.
     *  Absent in plans frozen before 18 Oct 2026. */
    label: z.string().min(1).max(80).optional(),
    /** The planner's note on this piece, marked on the printed plan. */
    note: z.string().min(1).max(500).optional(),
  })),
}).refine((plan) => {
  const xs = plan.outline.map((point) => point.x);
  const zs = plan.outline.map((point) => point.z);
  return Math.max(...xs) > Math.min(...xs) && Math.max(...zs) > Math.min(...zs);
}, "Floor plan outline must have positive width and depth");
export type HallkeeperFloorPlan = z.infer<typeof HallkeeperFloorPlanSchema>;

/**
 * A stored version of a sheet may hold a key this schema does not name: `plan`, the plan as it was frozen
 * (plan-snapshot.ts). It is left out here on purpose, so that every reader of a sheet drops it. Do not add it.
 */
export const HallkeeperSheetV2Schema = z.object({
  config: z.object({
    id: ConfigurationIdSchema,
    name: z.string(),
    guestCount: z.number().int().nonnegative(),
    layoutStyle: LayoutStyleSchema,
  }),
  venue: z.object({
    name: z.string(),
    address: z.string(),
    logoUrl: z.string().nullable().optional(),
    /**
     * IANA timezone for this venue. Renderers use it to format audit
     * timestamps (approval stamp, PDF footer) in the venue's
     * operational clock. Defaults to the flagship tenant's zone to
     * keep pre-timezone snapshots (before migration 0015) renderable.
     */
    timezone: TimezoneSchema.default(DEFAULT_VENUE_TIMEZONE),
  }),
  space: z.object({
    name: z.string(),
    widthM: z.number(),
    lengthM: z.number(),
    heightM: z.number(),
  }),
  timing: TimingSchema.nullable(),
  /**
   * How many the event is for, as it stands now: the numbers of the event
   * that gives this sheet its times, null when none does (sheet-guests.ts).
   * Added when the sheet is served, never stored in a frozen snapshot;
   * absent from snapshots and older servers, and a page from before it
   * leaves it out.
   */
  eventNumbers: SheetEventNumbersSchema.nullable().optional(),
  /**
   * The lines the venue has changed since this version was approved, for the
   * event this sheet stands for (sheet-line-changes.ts). The rows below carry
   * the numbers and notes that hold; this says what the plan shows, what was
   * changed, by whom and when. Added when the sheet is served, never stored in
   * a frozen snapshot; a page from before it leaves it out.
   */
  lineChanges: SheetLineChangesSchema.optional(),
  /**
   * True where this plan serves an event that its reader, on the client's side,
   * is not let in to: `timing` leaves that event's hours out, and whoever draws
   * the sheet says to ask the venue for them, never that there are none. It is
   * the reader's answer alone and is written into no snapshot.
   */
  hoursWithVenue: z.boolean().optional(),
  /**
   * Planner-authored human context — special instructions, day-of
   * contact, per-phase deadlines, access notes. Null when the planner
   * hasn't filled any of it out yet; renderers should hide the
   * instructions section cleanly in that case rather than showing a
   * stub.
   */
  instructions: EventInstructionsSchema.nullable(),
  /**
   * The layout's gangway review as it stood when the sheet was assembled
   * (configurations.metadata.gangwayReview, written by the planner): every
   * pinch under the guidance, with the venue's decisions. Frozen with a
   * submitted or approved snapshot, so the venue reviews what was sent.
   * Null when the layout has none; absent from older snapshots.
   */
  gangwayReview: GangwayReviewSchema.nullable().optional(),
  phases: z.array(PhaseSchema),
  totals: z.object({
    /** One entry per distinct item name, summed across phases + zones. */
    entries: z.array(z.object({
      name: z.string(),
      category: z.string(),
      qty: z.number().int().nonnegative(),
    })),
    /** Total row count — used by the progress bar denominator. */
    totalRows: z.number().int().nonnegative(),
    /** Total item count (sum of qty across rows) — headline number. */
    totalItems: z.number().int().nonnegative(),
  }),
  diagramUrl: z.string().nullable(),
  /** Absent in legacy snapshots; never reconstruct approved geometry from live rows. */
  floorPlan: HallkeeperFloorPlanSchema.nullable().optional(),
  webViewUrl: z.string(),
  generatedAt: z.iso.datetime(),
  /**
   * Approval audit metadata. Set when the configuration is `approved`
   * AND a sheet snapshot exists; null otherwise. Consumers render an
   * "APPROVED — v{n} — {name} — {date}" stamp when this is non-null
   * and omit it cleanly when null — draft/under-review sheets must
   * not carry the visual authority of an approval stamp.
   */
  approval: SheetApprovalSchema.nullable(),
  /**
   * How a printout of this sheet can be checked as current without signing
   * in (sheet-paper-check.ts). Added when the sheet is served, never stored
   * in a frozen snapshot; absent from snapshots and older servers.
   */
  paperCheck: SheetPaperCheckSchema.optional(),
});

export type HallkeeperSheetV2 = z.infer<typeof HallkeeperSheetV2Schema>;

// ---------------------------------------------------------------------------
// A row's tick, and the number it was pressed at
//
// A row's key says what stands where, and not how many: "Round table" keeps
// its key when the layout goes from 2 to 12, and with it the tick somebody
// gave it at 2. So a tick says the number the row read when it was pressed,
// and the sheet, the paper and the Day Board's count all ask this one rule
// whether it still stands.
// ---------------------------------------------------------------------------

/**
 * Whether a row's tick stands for the row as the sheet lists it now: the
 * number is the one it was pressed at. A tick that carries none (from before
 * ticks kept their number, or from an older page or server) stands whatever
 * the row says, as every tick did.
 */
export function tickStandsFor(tickedAt: number | null | undefined, qtyNow: number): boolean {
  return tickedAt === null || tickedAt === undefined || tickedAt === qtyNow;
}

// ---------------------------------------------------------------------------
// When a tick was pressed, and what the server may answer it
//
// A tablet in a dead spot can hold a tick for hours, a weak signal for a
// minute, and the room goes on without it. So every tick and every clearing
// says when it was pressed, and the server answers 409 where that press is no
// longer the last word. One from a page of before says nothing, is taken as
// made when it arrives, and never meets that answer. Every tick made on an
// event's sheet says which event it was for.
// ---------------------------------------------------------------------------

/** The row was taken off, by anybody, after the tick was pressed. */
export const TICK_CLEARED_SINCE = "TICK_CLEARED_SINCE";

export const TickClearedSinceSchema = z.object({
  code: z.literal(TICK_CLEARED_SINCE),
  details: z.object({
    /** Who took it off, or null when their account is gone. */
    clearedBy: z.string().nullable(),
    /** When they did, by their own press. */
    clearedAt: z.iso.datetime(),
  }),
});

export type TickClearedSince = z.infer<typeof TickClearedSinceSchema>;

/** The row was checked, by anybody, after the clearing was pressed. */
export const TICK_CHECKED_SINCE = "TICK_CHECKED_SINCE";

export const TickCheckedSinceSchema = z.object({ code: z.literal(TICK_CHECKED_SINCE) });

/** The tick says which event it was pressed for, and the layout no longer
 *  serves that one: it is never given to the next. */
export const TICK_EVENT_NOT_SERVED = "TICK_EVENT_NOT_SERVED";

export const TickEventNotServedSchema = z.object({ code: z.literal(TICK_EVENT_NOT_SERVED) });

// ---------------------------------------------------------------------------
// HallkeeperSheetSummary — the Day Board's one line about a sheet
//
// "Ready by 16:00 · 12 of 43 checked" on each room's slot, counted by the
// server from the sheet's own rows and the shared check marks, so the board
// and the sheet can never disagree. Checks left from rows a re-save removed
// are not counted, as the sheet does not count them, and neither is a check
// given to another number of the row's pieces (tickStandsFor).
// ---------------------------------------------------------------------------

export const HallkeeperSheetSummarySchema = z.object({
  configId: z.uuid(),
  /** When the room must be ready (sheetTimes().readyBy: the planner's final-touches time, else guests in), or null when neither is known. */
  readyBy: z.iso.datetime().nullable(),
  /** When guests come in (sheetTimes().guestsIn: the doors, else the booking's start), or null when the sheet has no timing. */
  eventStart: z.iso.datetime().nullable(),
  /**
   * When the setup window opens (sheetTimes().setupFrom), or null when no room
   * phase or changeover time sets it. With Ready by, it tells the board when
   * the window leaves no time to set the room (sheetIntervals). Sent only to a
   * request that asks with `setupFrom=true`: older web code reads this schema
   * strictly, so it must never meet the key. Absent from servers older than
   * #454's first review round, too.
   */
  setupFrom: z.iso.datetime().nullable().optional(),
  /**
   * How many lines read otherwise than they were approved, for this event
   * (linesSinceApproved). Sent only to a request that asks with
   * `changedLines=true`, for the same reason. Absent from servers older than it.
   */
  changedLines: LinesSinceApprovedSchema.optional(),
  /** The sheet's rows. */
  total: z.number().int().nonnegative(),
  /** Of those rows, how many are checked. */
  checked: z.number().int().nonnegative(),
}).strict().refine((summary) => summary.checked <= summary.total, {
  message: "A sheet cannot have more rows checked than it has.",
  path: ["checked"],
});

export type HallkeeperSheetSummary = z.infer<typeof HallkeeperSheetSummarySchema>;
