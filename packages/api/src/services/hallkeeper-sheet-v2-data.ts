import { eq, ne, and, isNull, isNotNull, inArray, notInArray, desc, asc, sql } from "drizzle-orm";
import type {
  EventInstructions,
  HallkeeperSheetV2,
  HireDoors,
  OtherPlanChanges,
  SheetApproval,
  SheetEventNumbers,
  Timing,
  SetupPhase,
} from "@omnitwin/types";
import { EVENT_ENDED_STATUSES, GangwayReviewSchema, gangwaysAsMeasured, hasInstructionContent, hireDoors, pieceDressing, sheetEventNumbersOf, type GangwayReview } from "@omnitwin/types";
import {
  configurations, placedObjects, assetDefinitions, assetAccessories,
  spaces, venues, configurationSheetSnapshots, users,
  bookings, eventConfigurationLinks, eventPhases, events, layoutVariants, phaseLayoutSnapshots, turnaroundRules,
} from "../db/schema.js";
import type { Database } from "../db/client.js";
import { REAL_METRE_COORDINATE_SPACE, type LayoutCoordinateSpace } from "../db/coordinate-space.js";
import { progressEventFor } from "../lib/hallkeeper-progress.js";
import { detailsToRead } from "../lib/stored-event-details.js";
import { generateManifestV2, type ManifestObjectV2, type AccessoryRule } from "./manifest-generator-v2.js";
import { roomFrameOf } from "./spatial-classifier-v2.js";
import { parseHallkeeperSnapshotPayload } from "./layout-coordinate-space.js";
import { buildHallkeeperFloorPlan, type FloorPlanAsset } from "./hallkeeper-floor-plan.js";
import { resolveTurnaroundRule } from "./calendar-conflicts.js";
import { eventsLetInTo } from "./event-participation.js";
import { decisionsOnRecord, gangwaysOnSheet, type GangwayDecisionRow } from "./gangway-decisions.js";
import type { SheetIssue } from "./sheet-paper-check.js";
import { differingLines, layChangesOver, type LineChangesReader } from "../lib/sheet-line-changes.js";
import { NO_LINE_CHANGES, lineChangesFor, lineChangesOfVersion, type LineChangesRead, type VersionRead } from "./sheet-line-changes.js";

// ---------------------------------------------------------------------------
// Hallkeeper Sheet V2 — data assembly
//
// Produces the HallkeeperSheetV2
// shape instead of the flat manifest. The v2 shape is phase/zone
// grouped with dependency ordering and stable keys — see
// @omnitwin/types/hallkeeper-v2.ts for the schema contract.
//
// Timing policy (Ship Friday, gate line 20): times come from the Diary and
// nowhere else. We resolve which event(s) this configuration belongs to,
// find the live booking that holds THIS room, and read the times from that
// booking and its event's phases in the room. A booking's start is the hire
// window, set-up included (the owner, 5 December 2026): when the event's
// doors phase (its arrival) in the room starts inside it, `eventStart` is
// that start and `setupBy` opens at the hire's start or an earlier room phase
// (hireDoors in @omnitwin/types); the end of a Setup phase is never read as
// the doors. Without doors, `eventStart` is the booking's start
// and `setupBy` (a historical name: it is when the
// setup window OPENS, never when the room must be ready; read the sheet's
// times through sheetTimes() in @omnitwin/types) is the earliest scheduled
// phase in the same room on the same day when one exists, otherwise the venue's own
// turnaround rule for that room and event type — resolved through the same
// `resolveTurnaroundRule` the calendar conflict rail enforces — and null
// when the venue has recorded neither. There is no house constant: the
// 90-minute buffer this file used to apply printed an hour a hallkeeper
// could set a room to and be wrong about, and looked identical on the page
// to a derived one. When no live booking holds the room we return null and
// the sheet/PDF say so — the sheet never invents an hour. The previous
// behaviour (an enquiry's preferredDate at a fixed 18:00 UTC) produced a
// time that agreed with nothing on the timetable.
//
// Which event (the `?eventId=` contract): the corridor carries the event a
// hallkeeper arrived from, and that event alone decides the hour when this
// configuration is linked to it. An id that parses but is NOT linked — a
// stale bookmark, a hand-edited query string — is ignored exactly as an
// unparseable one is, and the union of the configuration's own links
// applies; that union is what a sheet opened directly has always shown.
//
// Which booking: the address carries an event and never a day, and an event,
// or a layout's events together, may hold the room more than once. The clock
// chooses (bookingForSheet): the booking that starts first among those not
// over yet, and once all are over the last one to start.
//
// How many (sheet-guests.ts in @omnitwin/types): the numbers on a sheet are
// those of the event whose booking gave it its times, read with them and by
// no rule of their own. They stand beside the payload, never in it.
//
// Lines changed since approval (lib/sheet-line-changes.ts): those of the same
// event, or where no booking gives the sheet its times, of the event its
// checks are kept for. They stand beside the payload too, and are laid over it
// when it is served (sheetAsServed).
// ---------------------------------------------------------------------------


/**
 * Returns v2 data with the auth-pivot fields (venue.id, config.userId)
 * alongside the schema-shaped response so the route handler can call canAccessResource
 * without loading a second query.
 */
export interface SheetDataV2Internal {
  readonly authPivot: {
    readonly venueId: string;
    readonly configUserId: string | null;
  };
  readonly payload: HallkeeperSheetV2;
  /**
   * What the event that gives this sheet its times says now of how many it is
   * for; null when no such event does, for a caller that asked for no times,
   * and for a reader from outside the venue. Kept beside the payload, as `issue` is, because createSnapshot
   * freezes the payload: a number that can change tomorrow is added to a sheet
   * as it is served (withEventNumbers), and never stored with one.
   */
  readonly eventNumbers: SheetEventNumbers | null;
  /**
   * The lines the venue changed since this version was approved, for the
   * event this sheet stands for; or, where it stands for none, whether one was
   * changed for an event that it serves. Beside the payload for the same
   * reason as the numbers above: laid over it as it is served (sheetAsServed),
   * and never frozen with one. None for a caller that asked for no times: it
   * reads them for the event it knows (services/sheet-line-changes.ts
   * lineChangesFor).
   */
  readonly lineChanges: LineChangesRead;
  /**
   * What the venue decided on the layout's tight gangways, beside the payload
   * for the same reason: laid over its list as it is served (sheetAsServed).
   * Read for an approved sheet alone: until then a decision can change.
   */
  readonly gangwayDecisions: readonly GangwayDecisionRow[];
  /**
   * The approved snapshot this payload was read from, so a printout can name
   * the exact version it is (services/sheet-paper-check.ts). Null for a live,
   * unapproved sheet. Kept beside the payload, never inside it, so nothing
   * here is ever written into a frozen snapshot.
   */
  readonly issue: SheetIssue | null;
}

export class ApprovedSnapshotUnavailableError extends Error {
  readonly code = "APPROVED_SNAPSHOT_UNAVAILABLE";

  constructor() {
    super("The approved setup sheet is unavailable. Contact venue staff before using a replacement.");
    this.name = "ApprovedSnapshotUnavailableError";
  }
}

/** The sheet as it is served: what was assembled, with the event's numbers as they stand now. */
export function withEventNumbers(result: Pick<SheetDataV2Internal, "payload" | "eventNumbers">): HallkeeperSheetV2 {
  return { ...result.payload, eventNumbers: result.eventNumbers };
}

/**
 * The sheet as it is served to this reader: with the event's numbers, with
 * what was decided on its tight gangways, and with the lines that the venue
 * changed since it was approved laid over it. Every
 * reader of an approved sheet is given this one, or the same made with changes
 * it read for an event of its own; only createSnapshot is given the payload.
 */
export function sheetAsServed(
  result: Pick<SheetDataV2Internal, "payload" | "eventNumbers" | "lineChanges" | "gangwayDecisions" | "issue">,
  reader: LineChangesReader,
  /** What other plans of the room have and this one has not (services/sheet-line-changes.ts), for a page that says so. */
  otherPlans: readonly OtherPlanChanges[] = [],
): HallkeeperSheetV2 {
  const sheet = layChangesOver(withEventNumbers(result), { version: result.issue?.version ?? null, ...result.lineChanges, otherPlans, reader });
  if (sheet.gangwayReview === undefined || sheet.gangwayReview === null) return sheet;
  return { ...sheet, gangwayReview: gangwaysOnSheet(sheet.gangwayReview, result.gangwayDecisions, reader) };
}

/**
 * The changes an approved sheet is served with. One that stands for no event
 * has none of its own, and says only that a line was changed for one of the
 * events that the layout serves: a sheet read for nobody's event would else
 * give the plan's number as the one that holds.
 */
async function changesServedWith(db: Database, configId: string, eventId: string | null, read: VersionRead): Promise<LineChangesRead> {
  if (eventId !== null) return lineChangesFor(db, configId, eventId, read);
  if ((await lineChangesOfVersion(db, read.snapshotId, [])).length === 0) return NO_LINE_CHANGES;
  const events = await lineChangesOfVersion(db, read.snapshotId, await eventsGoingAhead(db, await linkedEventIds(db, configId)));
  return { ...NO_LINE_CHANGES, changedForAnEvent: events.some((event) => event.served && differingLines(event.made).size > 0) };
}

export async function assembleSheetDataV2(
  db: Database,
  configId: string,
  baseUrl: string,
  /** The event the request came from, when the caller knows it. Scopes the
   *  sheet's times to that event rather than to the union of every event the
   *  layout is linked to. */
  requestedEventId: string | null = null,
  /** `timing: false` skips the Diary reads for a caller that never shows the
   *  sheet's hours (the changeover) or has its own (the day's print); it is
   *  then given no timing and no numbers.
   *  `outsider` names the reader where they are not one of the plan's venue's
   *  own people: they get the hours of the events they are let in to
   *  (event-participation.ts), and are told that the venue has the others. A
   *  plan of one's own opens no event. How many an event is set for is the
   *  venue's working number, so an outsider is given none: their sheet has
   *  the layout's own. */
  options: { readonly timing?: boolean; readonly outsider?: (venueId: string) => string | null } = {},
): Promise<SheetDataV2Internal | null> {
  const diaryOf = async (config: { readonly id: string; readonly spaceId: string; readonly venueId: string }): Promise<SheetDiary> => {
    if (options.timing === false) return NOTHING_IN_THE_DIARY;
    const outsider = options.outsider?.(config.venueId) ?? null;
    if (outsider === null) return resolveSheetDiary(db, config, requestedEventId);
    const served = await eventsGoingAhead(db, await linkedEventIds(db, config.id));
    const theirs = await eventsLetInTo(db, outsider, served);
    // Opened for an event of this plan that they are not let in to: another
    // event's hours are no answer to that.
    if (requestedEventId !== null && served.includes(requestedEventId) && !theirs.includes(requestedEventId)) {
      return { hours: { timing: null, hoursWithVenue: true }, eventNumbers: null, eventId: null };
    }
    const chosen = await chosenAmong(db, config, theirs, requestedEventId, new Date());
    const timing = chosen === null ? null : await timingFor(db, config, chosen.eventIds, chosen.held, chosen.booking);
    return {
      hours: timing === null && theirs.length < served.length ? { timing, hoursWithVenue: true } : { timing },
      eventNumbers: null,
      eventId: chosen?.booking.eventId ?? progressEventFor({ linkedEventIds: theirs, requestedEventId }),
    };
  };
  // Step 1: config is the root — every subsequent query either uses its
  // columns or needs it to exist to be meaningful.
  const [config] = await db.select().from(configurations)
    .where(and(eq(configurations.id, configId), isNull(configurations.deletedAt)))
    .limit(1);
  if (config === undefined) return null;

  const nowIso = new Date().toISOString();
  const webViewUrl = `${baseUrl}/hallkeeper/${configId}`;
  if (config.reviewStatus === "approved") {
    // Read the content, approval and PDF from one version. Missing or damaged
    // evidence must never replace the approved layout with current live edits.
    const snapshot = await loadLatestApprovedSnapshot(db, configId);
    const frozen = resolveApprovedSnapshotPayload(configId, snapshot);
    // Approval freezes the layout, not the hour (release audit tenancy-f-1):
    // the times are read from the Diary now, so a booking moved after
    // approval moves the sheet, its PDF and the Day Board with it. Only the
    // response carries them; the stored snapshot is never rewritten, and
    // neither its source hash nor its issue identity includes timing.
    const { hours, eventNumbers, eventId } = await diaryOf({
      id: config.id,
      spaceId: config.spaceId,
      venueId: config.venueId,
    });
    return {
      authPivot: { venueId: config.venueId, configUserId: config.userId },
      payload: { ...frozen, ...hours, generatedAt: nowIso, webViewUrl },
      eventNumbers,
      // A caller that asked for no times knows the event it reads this for, and its changes.
      lineChanges: snapshot === null || options.timing === false
        ? NO_LINE_CHANGES
        : await changesServedWith(db, config.id, eventId, { snapshotId: snapshot.id, version: snapshot.version }),
      gangwayDecisions: (frozen.gangwayReview?.items ?? []).length === 0 ? [] : await decisionsOnRecord(db, config.id),
      issue: snapshot === null
        ? null
        : { snapshotId: snapshot.id, version: snapshot.version, sourceHash: snapshot.sourceHash },
    };
  }

  // Live sheets only: independent reads, then the asset-definition fan-out.
  const [spaceRows, venueRows, objects, accessoryRows] = await Promise.all([
    db.select().from(spaces).where(eq(spaces.id, config.spaceId)).limit(1),
    db.select().from(venues).where(eq(venues.id, config.venueId)).limit(1),
    db.select({
      id: placedObjects.id,
      assetDefinitionId: placedObjects.assetDefinitionId,
      positionX: placedObjects.positionX,
      positionY: placedObjects.positionY,
      positionZ: placedObjects.positionZ,
      rotationY: placedObjects.rotationY,
      scale: placedObjects.scale,
      metadata: placedObjects.metadata,
    }).from(placedObjects).where(eq(placedObjects.configurationId, configId)),
    // Keyed below by the parent's catalogue id, never its name: two
    // catalogue pieces may have the same name.
    db.select({
      parentAssetId: assetAccessories.parentAssetId,
      name: assetAccessories.name,
      category: assetAccessories.category,
      quantityPerParent: assetAccessories.quantityPerParent,
      phase: assetAccessories.phase,
      afterDepth: assetAccessories.afterDepth,
    }).from(assetAccessories),
  ]);

  const [space] = spaceRows;
  const [venue] = venueRows;
  if (space === undefined) return null;
  if (venue === undefined) return null;

  // Live branch: resolve asset-definition cache for THIS config's
  // placed objects (second DB fan-out — only runs when we aren't
  // serving from a snapshot).
  const uniqueAssetIds = [...new Set(objects.map((o) => o.assetDefinitionId))];
  const assetCache = new Map<string, FloorPlanAsset>();
  if (uniqueAssetIds.length > 0) {
    const assetRows = await db.select({
      id: assetDefinitions.id,
      name: assetDefinitions.name,
      category: assetDefinitions.category,
      widthM: assetDefinitions.widthM,
      depthM: assetDefinitions.depthM,
      collisionType: assetDefinitions.collisionType,
    }).from(assetDefinitions).where(inArray(assetDefinitions.id, uniqueAssetIds));
    for (const a of assetRows) {
      assetCache.set(a.id, a);
    }
  }

  const manifestObjects: ManifestObjectV2[] = objects.map((obj) => {
    const asset = assetCache.get(obj.assetDefinitionId);
    const meta = obj.metadata as Record<string, unknown> | null;
    const rawGroupId = meta?.["groupId"];
    const groupId = typeof rawGroupId === "string" ? rawGroupId : null;
    const rawNotes = meta?.["notes"];
    const notes = typeof rawNotes === "string" ? rawNotes : null;
    const rawLabel = meta?.["displayLabel"];
    return {
      id: obj.id,
      assetDefinitionId: obj.assetDefinitionId,
      assetName: asset?.name ?? "Unknown",
      assetCategory: asset?.category ?? "other",
      positionX: Number(obj.positionX),
      positionY: Number(obj.positionY),
      positionZ: Number(obj.positionZ),
      rotationY: Number(obj.rotationY),
      chairCount: 0,
      groupId,
      notes,
      // The planner's table numbers and the footprints a laid floor is sized from.
      displayLabel: typeof rawLabel === "string" ? rawLabel.slice(0, 80) : null,
      dressing: pieceDressing({ assetDefinitionId: obj.assetDefinitionId, assetName: asset?.name ?? "Unknown", assetCategory: asset?.category ?? "other" }, meta),
      ...(asset === undefined ? {} : { widthM: Number(asset.widthM), depthM: Number(asset.depthM) }),
      scale: Number(obj.scale),
    };
  });

  const accessoryMap: Map<string, AccessoryRule[]> = new Map();
  for (const row of accessoryRows) {
    let list = accessoryMap.get(row.parentAssetId);
    if (list === undefined) {
      list = [];
      accessoryMap.set(row.parentAssetId, list);
    }
    list.push({
      name: row.name,
      category: row.category,
      quantityPerParent: row.quantityPerParent,
      phase: row.phase as SetupPhase,
      afterDepth: row.afterDepth,
    });
  }

  // The room's frame, the middle of its floor included: the Robert Adam Room's is not centred (T-773).
  const roomDims = roomFrameOf(space);
  const manifest = generateManifestV2(manifestObjects, roomDims, accessoryMap);

  // Both branches take the times from the Diary; an approved sheet keeps its
  // frozen instructions, so only the live sheet reads them here.
  const { hours, eventNumbers, eventId } = await diaryOf({
    id: config.id,
    spaceId: config.spaceId,
    venueId: config.venueId,
  });
  const instructions = resolveInstructions(config.metadata);
  const gangwayReview = resolveGangwayReview(config.metadata);

  const livePayload: HallkeeperSheetV2 = {
    config: {
      id: config.id,
      name: config.name,
      guestCount: config.guestCount,
      layoutStyle: config.layoutStyle as HallkeeperSheetV2["config"]["layoutStyle"],
    },
    venue: {
      name: venue.name,
      address: venue.address,
      logoUrl: venue.logoUrl,
      timezone: venue.timezone,
    },
    space: {
      name: space.name,
      widthM: Number(space.widthM),
      lengthM: Number(space.lengthM),
      heightM: Number(space.heightM),
    },
    ...hours,
    instructions,
    gangwayReview,
    phases: manifest.phases,
    totals: manifest.totals,
    diagramUrl: config.thumbnailUrl,
    floorPlan: buildHallkeeperFloorPlan(space.floorPlanOutline, objects, assetCache),
    webViewUrl,
    generatedAt: nowIso,
    approval: null,
  };

  return {
    authPivot: { venueId: venue.id, configUserId: config.userId },
    payload: livePayload,
    eventNumbers,
    lineChanges: await lineChangesFor(db, config.id, eventId, null),
    gangwayDecisions: [],
    issue: null,
  };
}

interface ApprovedSnapshot {
  readonly payload: unknown;
  readonly coordinateSpace: LayoutCoordinateSpace;
  readonly version: number;
  readonly approvedAt: Date | null;
  readonly approver: { name: string; displayName: string | null } | null;
}

/** A single row binds the payload, stamp and issued identity to the same version. */
async function loadLatestApprovedSnapshot(
  db: Database,
  configId: string,
): Promise<(ApprovedSnapshot & { id: string; sourceHash: string }) | null> {
  const [snap] = await db.select({
    id: configurationSheetSnapshots.id,
    sourceHash: configurationSheetSnapshots.sourceHash,
    payload: configurationSheetSnapshots.payload,
    coordinateSpace: configurationSheetSnapshots.coordinateSpace,
    version: configurationSheetSnapshots.version,
    approvedAt: configurationSheetSnapshots.approvedAt,
    currentApprovedAt: configurations.approvedAt,
    approver: { name: users.name, displayName: users.displayName },
  })
    .from(configurationSheetSnapshots)
    .innerJoin(configurations, eq(configurations.id, configurationSheetSnapshots.configurationId))
    .leftJoin(users, eq(users.id, configurationSheetSnapshots.approvedBy))
    .where(and(
      eq(configurationSheetSnapshots.configurationId, configId),
      isNotNull(configurationSheetSnapshots.approvedAt),
      eq(configurations.reviewStatus, "approved"),
      isNull(configurations.deletedAt),
    ))
    .orderBy(desc(configurationSheetSnapshots.version))
    .limit(1);

  if (snap === undefined) return null;
  // Approval writes update these timestamps together in one transaction.
  // A missing newest row must not silently resurrect an older approval.
  if (snap.approvedAt === null || snap.currentApprovedAt === null
    || snap.approvedAt.getTime() !== snap.currentApprovedAt.getTime()) {
    throw new ApprovedSnapshotUnavailableError();
  }
  return snap;
}

/** Validate frozen evidence without depending on the approving account's lifetime. */
export function resolveApprovedSnapshotPayload(
  configId: string,
  snapshot: ApprovedSnapshot | null,
): HallkeeperSheetV2 {
  if (snapshot === null || snapshot.approvedAt === null) throw new ApprovedSnapshotUnavailableError();
  const frozen = parseStoredSnapshotPayload(snapshot.payload, snapshot.coordinateSpace);
  if (frozen === null || frozen.config.id !== configId) throw new ApprovedSnapshotUnavailableError();

  const approvedAt = snapshot.approvedAt.toISOString();
  if (frozen.approval !== null) {
    if (frozen.approval.version !== snapshot.version
      || Date.parse(frozen.approval.approvedAt) !== snapshot.approvedAt.getTime()) {
      throw new ApprovedSnapshotUnavailableError();
    }
    return frozen;
  }

  // Submission-era payloads may lack a stamp. Preserve their frozen contents
  // and derive only the stamp from this exact row, without rewriting history.
  const approval = buildSheetApproval({ version: snapshot.version, approvedAt: snapshot.approvedAt }, snapshot.approver)
    ?? { version: snapshot.version, approvedAt, approverName: "Historical approver unavailable" };
  return { ...frozen, approval };
}

/**
 * Pure jsonb → `HallkeeperSheetV2 | null` parse. Lives outside the DB
 * function so it can be unit-tested directly — the DB boundary is
 * irrelevant to the parse / backfill / validation contract.
 *
 * Returns null when:
 *   - the raw value is null or non-object (malformed jsonb)
 *   - validation against `HallkeeperSheetV2Schema` fails after the
 *     `approval: null` backfill (schema drift, manual patch, corrupt
 *     row)
 *
 * Pre-4c snapshots (written before the schema gained the required
 * `approval` key) are tolerated by backfilling `approval: null`
 * before validation. The upstream caller overlays a real approval
 * from the same snapshot row, so the placeholder never reaches consumers.
 */
export function parseStoredSnapshotPayload(
  raw: unknown,
  coordinateSpace: LayoutCoordinateSpace = REAL_METRE_COORDINATE_SPACE,
): HallkeeperSheetV2 | null {
  return parseHallkeeperSnapshotPayload(raw, coordinateSpace);
}

/**
 * The layout's event details (configurations.metadata.instructions), for the
 * sheet and its frozen snapshots: null when there is nothing in them, so that
 * no empty callout is drawn. The PATCH route checks the shape on write, but a
 * stored field can stop reading afterwards, and the page reads the whole sheet
 * by its schema: they are made to read here (stored-event-details.ts).
 */
export function resolveInstructions(raw: unknown): EventInstructions | null {
  if (typeof raw !== "object" || raw === null) return null;
  const instructions = detailsToRead((raw as Record<string, unknown>)["instructions"]);
  return hasInstructionContent(instructions) ? instructions : null;
}

/**
 * The layout's gangway review (configurations.metadata.gangwayReview, as the
 * planner writes it), for the sheet and its frozen snapshots: null when the
 * planner did not measure, or wrote a value that does not read as a review,
 * and an empty list when it measured and found none. Every pinch is open: a
 * state written in a layout is not the venue's decision
 * (services/gangway-decisions.ts).
 */
export function resolveGangwayReview(raw: unknown): GangwayReview | null {
  if (typeof raw !== "object" || raw === null) return null;
  const parsed = GangwayReviewSchema.safeParse((raw as Record<string, unknown>)["gangwayReview"]);
  return parsed.success ? gangwaysAsMeasured(parsed.data) : null;
}

/** Build a legacy stamp when its approving account can still be resolved. */
export function buildSheetApproval(
  snap: { version: number; approvedAt: Date },
  approver: { name: string; displayName: string | null } | null,
): SheetApproval | null {
  if (approver === null) return null;
  const approverName = approver.displayName ?? approver.name;
  return {
    version: snap.version,
    approvedAt: snap.approvedAt.toISOString(),
    approverName,
  };
}

/**
 * Pure "booked window + room phase + venue turnaround → Timing" step for a
 * booking WITHOUT doors, no arrival phase of its event in the room inside it
 * (doorsTiming below is the step with them), extracted so the arithmetic is
 * unit-testable without a database.
 *
 * `eventStart` is the Diary booking's own start — never a default hour. With
 * no doors it is read as when guests come in, as the sheet read every
 * booking before the owner's ruling of 5 December 2026: a booking typed
 * before it may have been typed as the doors.
 *
 * `setupBy` is when the setup window OPENS; the name is historical and stays
 * because approved snapshots are frozen. It was printed as "Ready by" until
 * 18 November 2026, an hour early on the crowded day's breakfast (Setup from
 * 07:00, doors 08:00). The sheet's Ready by is `sheetTimes().readyBy`: the
 * planner's final-touches time, else `eventStart`.
 *
 * `setupBy` has two honest sources and no invented third, both window starts:
 *   1. the earliest scheduled phase in the SAME room on the SAME day, when it
 *      is earlier than the booking — the planner said when work begins, and
 *      that is more specific than any rule;
 *   2. otherwise the venue's turnaround rule for this room and event type,
 *      resolved through the same `resolveTurnaroundRule` the calendar conflict
 *      engine enforces, so the sheet cannot disagree with the conflict rail.
 *
 * When neither exists, `setupBy` and `bufferMinutes` are **null** and the
 * sheet and PDF say the set-up time is not set because the venue's turnaround
 * rules are not recorded. That is the same honesty the conflict rail shows
 * when it says "not checked". This function used to fall back to a hard-coded
 * 90 minutes, which printed an hour a hallkeeper could set a room to and be
 * wrong about — and which looked identical on the page to a derived one.
 *
 * `bufferMinutes` always reports the REAL gap, never the rule's nominal value,
 * so a phase-derived setup start cannot claim a window it does not have.
 *
 * Returns null for an unparseable instant rather than emitting "Invalid
 * Date" into a frozen snapshot.
 */
export function deriveSheetTiming(
  bookingStartsAt: Date,
  earliestRoomPhaseStartsAt: Date | null,
  turnaroundMinutes: number | null,
): Timing | null {
  const startMs = bookingStartsAt.getTime();
  if (!Number.isFinite(startMs)) return null;
  const eventStart = new Date(startMs).toISOString();

  const phaseMs = earliestRoomPhaseStartsAt === null ? null : earliestRoomPhaseStartsAt.getTime();
  const usablePhaseMs = phaseMs !== null && Number.isFinite(phaseMs) && phaseMs < startMs
    ? phaseMs
    : null;
  const ruleMs = turnaroundMinutes !== null && Number.isFinite(turnaroundMinutes) && turnaroundMinutes >= 0
    ? startMs - turnaroundMinutes * 60_000
    : null;
  const setupMs = usablePhaseMs ?? ruleMs;

  if (setupMs === null) return { eventStart, setupBy: null, bufferMinutes: null };

  return {
    eventStart,
    setupBy: new Date(setupMs).toISOString(),
    bufferMinutes: Math.max(0, Math.round((startMs - setupMs) / 60_000)),
  };
}

/**
 * The Timing of a booking with doors, an arrival phase of its event in the
 * room starting inside it (hireDoors in @omnitwin/types): guests come in at
 * the doors, and the setup window opens at the hire's start or at an earlier
 * phase of the event in the room. No changeover rule moves it before the hire:
 * the booking already holds the set-up. `bufferMinutes` is the real gap from
 * the one to the other.
 */
export function doorsTiming(doors: HireDoors): Timing {
  const guestsMs = Date.parse(doors.guestsIn);
  const setupMs = Date.parse(doors.setupFrom);
  return {
    eventStart: new Date(guestsMs).toISOString(),
    setupBy: new Date(setupMs).toISOString(),
    bufferMinutes: Math.max(0, Math.round((guestsMs - setupMs) / 60_000)),
  };
}

/** A timed phase of a linked event in the sheet's room, as resolveTiming reads it. */
export interface SheetRoomPhaseRow {
  readonly eventId: string;
  readonly templateKey: string | null;
  readonly name: string;
  readonly startsAt: Date;
}

/**
 * The sheet's Timing from its booking, the linked events' timed phases in the
 * room from a day before the booking until it ends, and the room's changeover
 * time. Pure, so the rule is tested without a database; resolveTiming feeds
 * it the rows.
 *
 * The doors are the start of the booking's own event's arrival phase inside
 * the booking, and nothing else (hireDoors): a phase of another event linked to
 * the same layout never gives this booking its doors. Without doors the sheet
 * reads as it always has (deriveSheetTiming): the earliest phase of any
 * linked event in the room from a day before the booking up to its start,
 * else the changeover time.
 */
export function bookingTiming(
  booking: { readonly eventId: string | null; readonly startsAt: Date; readonly endsAt: Date },
  roomPhases: readonly SheetRoomPhaseRow[],
  turnaroundMinutes: number | null,
): Timing | null {
  const startMs = booking.startsAt.getTime();
  const endMs = booking.endsAt.getTime();
  if (Number.isFinite(startMs) && Number.isFinite(endMs)) {
    const own = roomPhases
      .filter((phase) => phase.eventId === booking.eventId && Number.isFinite(phase.startsAt.getTime()))
      .map((phase) => ({ templateKey: phase.templateKey, name: phase.name, startsAt: phase.startsAt.toISOString() }));
    const doors = hireDoors({ startsAt: booking.startsAt.toISOString(), endsAt: booking.endsAt.toISOString() }, own);
    if (doors !== null) return doorsTiming(doors);
  }
  const dayStartMs = startMs - 24 * 60 * 60_000;
  let earliest: Date | null = null;
  for (const phase of roomPhases) {
    const at = phase.startsAt.getTime();
    if (at >= dayStartMs && at <= startMs && (earliest === null || at < earliest.getTime())) earliest = phase.startsAt;
  }
  return deriveSheetTiming(booking.startsAt, earliest, turnaroundMinutes);
}

/**
 * Which of the bookings that hold the room the sheet is for: the one that
 * starts first among those not over yet; when all are over, the last one to
 * start; null when there are none. `held` comes in the order of its start.
 *
 * The sheet's address names an event and never a day, so the clock is all
 * there is to go by. A booking is over at the minute it ends: Friday's hours
 * stand until Friday's booking ends, after midnight too, and from then on the
 * sheet gives Saturday's, which the crew may be setting that same night.
 */
export function bookingForSheet<T extends { readonly startsAt: Date; readonly endsAt: Date }>(held: readonly T[], now: Date): T | null {
  return held.find((booking) => booking.endsAt.getTime() > now.getTime()) ?? held.at(-1) ?? null;
}

/** A connection, or the transaction of a write that has to know this at its own moment. */
type Reads = Pick<Database, "select" | "selectDistinctOn">;

/**
 * Every event this configuration serves: explicit event links, non-archived
 * layout variants, and events with a phase in this configuration's own room
 * whose latest recorded layout is a frozen snapshot of this configuration.
 * Freezing a layout onto a phase writes no link (routes/phase-layout-
 * snapshots.ts), yet the Day Board offers the layout for that event by the
 * same rule (web lib/event-linked-layouts.ts candidateConfigurations), so the
 * sheet's times and its ticks must count that event as the layout's
 * (T-695 api-eventday-sheet-6). All are event-owned references, so a
 * configuration that serves no event yields no booking and therefore no
 * timing.
 */
export async function linkedEventIds(db: Reads, configId: string): Promise<string[]> {
  // Each phase's latest recorded layout, among the phases this configuration
  // was ever frozen onto: an older frozen entry must not revive a phase that
  // has since moved to another layout.
  const latestPhaseLayout = db.selectDistinctOn([phaseLayoutSnapshots.eventPhaseId], {
    eventPhaseId: phaseLayoutSnapshots.eventPhaseId,
    configurationId: phaseLayoutSnapshots.configurationId,
    status: phaseLayoutSnapshots.status,
  })
    .from(phaseLayoutSnapshots)
    .where(inArray(
      phaseLayoutSnapshots.eventPhaseId,
      db.select({ eventPhaseId: phaseLayoutSnapshots.eventPhaseId })
        .from(phaseLayoutSnapshots)
        .where(eq(phaseLayoutSnapshots.configurationId, configId)),
    ))
    .orderBy(
      phaseLayoutSnapshots.eventPhaseId,
      desc(sql`coalesce(${phaseLayoutSnapshots.frozenAt}, ${phaseLayoutSnapshots.createdAt})`),
      desc(phaseLayoutSnapshots.id),
    )
    .as("latest_phase_layout");
  const [links, variants, frozenPlans] = await Promise.all([
    db.select({ eventId: eventConfigurationLinks.eventId })
      .from(eventConfigurationLinks)
      .where(eq(eventConfigurationLinks.configurationId, configId)),
    db.select({ eventId: layoutVariants.eventId })
      .from(layoutVariants)
      .where(and(
        eq(layoutVariants.configurationId, configId),
        ne(layoutVariants.status, "archived"),
      )),
    db.select({ eventId: eventPhases.eventId })
      .from(latestPhaseLayout)
      .innerJoin(eventPhases, eq(eventPhases.id, latestPhaseLayout.eventPhaseId))
      .innerJoin(configurations, eq(configurations.id, latestPhaseLayout.configurationId))
      .innerJoin(events, eq(events.id, eventPhases.eventId))
      .where(and(
        eq(latestPhaseLayout.configurationId, configId),
        eq(latestPhaseLayout.status, "frozen"),
        // The phase's room is the layout's room, and the event its venue's.
        eq(eventPhases.spaceId, configurations.spaceId),
        eq(events.venueId, configurations.venueId),
        isNull(events.deletedAt),
      )),
  ]);
  return [...new Set([...links, ...variants, ...frozenPlans].map((row) => row.eventId))];
}

/**
 * Of the events a layout serves (linkedEventIds), those still going ahead:
 * not cancelled or lost (EVENT_ENDED_STATUSES), and not deleted. A sheet's
 * times and its ticks are chosen from these alone, whether an event was named
 * or not. An event that will not happen never gives a sheet its booking, a
 * phase of its own for when setup starts, or the night's ticks, and a layout
 * whose other event was cancelled reads as serving one event, not two. A
 * planner tab left open on an event since cancelled opens a sheet that goes
 * by the layout's events still going ahead, as when none was named.
 */
export async function eventsGoingAhead(db: Reads, linkedIds: readonly string[]): Promise<string[]> {
  if (linkedIds.length === 0) return [];
  const rows = await db.select({ id: events.id })
    .from(events)
    .where(and(
      inArray(events.id, [...linkedIds]),
      isNull(events.deletedAt),
      notInArray(events.status, [...EVENT_ENDED_STATUSES]),
    ));
  const goingAhead = new Set(rows.map((row) => row.id));
  return linkedIds.filter((eventId) => goingAhead.has(eventId));
}

/**
 * Resolve the sheet's times from the Diary: configuration → linked event(s)
 * → the live booking that holds this configuration's room in this venue.
 *
 * `requestedEventId` narrows that to a single event when this configuration
 * is linked to it and it is going ahead, and is ignored otherwise — the
 * contract is spelled out on the branch below.
 *
 * `now` decides which booking, when more than one holds the room for those
 * events (bookingForSheet). Every caller leaves it to the clock, so the sheet
 * gives the hours of the booking not yet over when it is opened; a test gives
 * a moment of its own.
 *
 * Prospect bookings (the sales pipeline) and released/cancelled rows are
 * excluded — a hallkeeper preps rooms for things that are actually
 * happening. If nothing holds the room we return null; the sheet and PDF
 * then say the event is not scheduled rather than printing a fabricated
 * hour a hallkeeper could set a room to.
 */
export async function resolveTiming(
  db: Database,
  config: { readonly id: string; readonly spaceId: string; readonly venueId: string },
  requestedEventId: string | null = null,
  now: Date = new Date(),
): Promise<Timing | null> {
  const chosen = await chosenBooking(db, config, requestedEventId, now);
  return chosen === null ? null : timingFor(db, config, chosen.eventIds, chosen.held, chosen.booking);
}

/** What the Diary says of a sheet: its hours, and how many the event that has them is for. */
interface SheetDiary {
  readonly hours: Pick<HallkeeperSheetV2, "timing" | "hoursWithVenue">;
  readonly eventNumbers: SheetEventNumbers | null;
  /** The event the sheet stands for: whose booking gives it its times, else the one its checks are kept for; null when neither says. */
  readonly eventId: string | null;
}

const NOTHING_IN_THE_DIARY: SheetDiary = { hours: { timing: null }, eventNumbers: null, eventId: null };

/** A sheet's hours (resolveTiming) and the numbers of the event whose booking gives them: one choice for both. */
async function resolveSheetDiary(
  db: Database,
  config: { readonly id: string; readonly spaceId: string; readonly venueId: string },
  requestedEventId: string | null,
): Promise<SheetDiary> {
  const served = await eventsGoingAhead(db, await linkedEventIds(db, config.id));
  const chosen = await chosenAmong(db, config, served, requestedEventId, new Date());
  const checkedFor = progressEventFor({ linkedEventIds: served, requestedEventId });
  if (chosen === null) return { ...NOTHING_IN_THE_DIARY, eventId: checkedFor };
  const [timing, eventNumbers] = await Promise.all([
    timingFor(db, config, chosen.eventIds, chosen.held, chosen.booking),
    chosen.booking.eventId === null ? null : eventNumbersNow(db, chosen.booking.eventId, config.venueId),
  ]);
  return { hours: { timing }, eventNumbers, eventId: chosen.booking.eventId ?? checkedFor };
}

/**
 * The event whose booking gives a layout's sheet its hours, among these
 * events; null when none of them holds the room. Asked for a sheet that was
 * opened for no event and whose layout serves several: its checks are the
 * layout's own, and its changed lines are this event's (resolveSheetDiary).
 */
export async function eventOfHours(db: Database, configId: string, servedIds: readonly string[]): Promise<string | null> {
  if (servedIds.length === 0) return null;
  const [config] = await db.select({ id: configurations.id, spaceId: configurations.spaceId, venueId: configurations.venueId })
    .from(configurations)
    .where(eq(configurations.id, configId))
    .limit(1);
  if (config === undefined) return null;
  return (await chosenAmong(db, config, servedIds, null, new Date()))?.booking.eventId ?? null;
}

/**
 * How many an event of the venue is for, as it stands now. Null for an event
 * of another venue, a deleted one, and one that is not going ahead: nobody
 * sets a room for it.
 */
export async function eventNumbersNow(db: Database, eventId: string, venueId: string): Promise<SheetEventNumbers | null> {
  const [row] = await db.select({
    guestCount: events.guestCount,
    headcountGuaranteed: events.headcountGuaranteed,
    headcountExpected: events.headcountExpected,
    headcountSetFor: events.headcountSetFor,
  })
    .from(events)
    .where(and(
      eq(events.id, eventId),
      eq(events.venueId, venueId),
      isNull(events.deletedAt),
      notInArray(events.status, [...EVENT_ENDED_STATUSES]),
    ))
    .limit(1);
  return row === undefined ? null : sheetEventNumbersOf(row);
}

/** The booking a sheet is for, with the events it was looked for among and every booking they hold in the room. */
interface ChosenBooking { readonly eventIds: readonly string[]; readonly held: readonly HeldBooking[]; readonly booking: HeldBooking }

/** Chosen among every event of the layout that is going ahead. */
async function chosenBooking(
  db: Database,
  config: { readonly id: string; readonly spaceId: string; readonly venueId: string },
  requestedEventId: string | null,
  now: Date,
): Promise<ChosenBooking | null> {
  // A layout can be reused across events. When the caller knows which event
  // the hallkeeper arrived from — the corridor carries it as ?eventId= — that
  // event alone decides the hour, PROVIDED this configuration is linked to
  // it. An id that parses but is not linked (a stale bookmark, a hand-edited
  // query string) is ignored rather than trusted: trusted verbatim it printed
  // a DIFFERENT event's hour whenever that event happened to hold the same
  // room in the same venue, and blanked the times of a perfectly scheduled
  // sheet when it did not. Both cases fall back to the union of this
  // configuration's own events — the same answer a sheet opened directly
  // gives — and the union stays a guess the caller should avoid making by
  // carrying the event. Only events going ahead count, named or in the
  // union: a cancelled or lost one gives the sheet neither its booking nor a
  // phase (eventsGoingAhead).
  const linkedIds = await linkedEventIds(db, config.id);
  return chosenAmong(db, config, await eventsGoingAhead(db, linkedIds), requestedEventId, now);
}

/** The same booking, chosen among these events alone. */
async function chosenAmong(
  db: Database,
  config: { readonly id: string; readonly spaceId: string; readonly venueId: string },
  servedIds: readonly string[],
  requestedEventId: string | null,
  now: Date,
): Promise<ChosenBooking | null> {
  const eventIds = requestedEventId !== null && servedIds.includes(requestedEventId)
    ? [requestedEventId]
    : servedIds;
  if (eventIds.length === 0) return null;

  const held = await bookingsHolding(db, config, eventIds);
  const booking = bookingForSheet(held, now);
  return booking === null ? null : { eventIds, held, booking };
}

/**
 * The same times for one booking the caller already has, whichever the clock
 * would choose: the day's PDF prints every booking of its day, and an event
 * may hold one room twice. Read from the booking's own event alone; null when
 * the booking no longer holds the room for it.
 */
export async function resolveBookingTiming(
  db: Database,
  booking: { readonly id: string; readonly eventId: string; readonly spaceId: string; readonly venueId: string },
): Promise<Timing | null> {
  const eventIds = [booking.eventId];
  const held = await bookingsHolding(db, booking, eventIds);
  const own = held.find((candidate) => candidate.id === booking.id);
  return own === undefined ? null : timingFor(db, booking, eventIds, held, own);
}

/**
 * Every set of hours a sheet of this layout can print now, whichever booking
 * it is opened for: what the paper check compares a printed copy with
 * (sheet-paper-check.ts). A layout may serve several events, and an event may
 * hold the room on several days; Friday's print is right about Friday on
 * Saturday too, so no clock chooses here. For each live booking that holds
 * the room for the layout's events going ahead:
 *
 *   - its hours read for its own event alone, as a sheet opened from that
 *     event and the day's print give them (resolveBookingTiming);
 *   - its hours read for all the layout's events together, as a sheet opened
 *     with no event named gives them (resolveTiming without one).
 *
 * The two differ only when another event sharing the layout has an earlier
 * phase in the room, or a booking there that ends the search for this one's
 * own. So the bookings each is read beside are those same events' alone: they
 * bound that search (timingFromRows).
 *
 * A public address asks this, so each table is read once and not once a booking.
 */
export async function hoursOnRecord(
  db: Database,
  config: { readonly id: string; readonly spaceId: string; readonly venueId: string },
): Promise<Timing[]> {
  const servedIds = await eventsGoingAhead(db, await linkedEventIds(db, config.id));
  if (servedIds.length === 0) return [];
  const held = await bookingsHolding(db, config, servedIds);
  if (held.length === 0) return [];
  const rows = await timingRows(db, config, servedIds);
  return held.flatMap((booking) => {
    const ownHeld = held.filter((other) => other.eventId === booking.eventId);
    return [
      timingFromRows(config, booking.eventId === null ? [] : [booking.eventId], ownHeld, booking, rows),
      timingFromRows(config, servedIds, held, booking, rows),
    ].filter((timing) => timing !== null);
  });
}

/** The room a sheet is for. */
interface SheetRoom { readonly spaceId: string; readonly venueId: string }

type HeldBooking = Awaited<ReturnType<typeof bookingsHolding>>[number];

/** The live bookings that hold the room for these events, in the order of their start. */
function bookingsHolding(db: Database, room: SheetRoom, eventIds: readonly string[]) {
  return db.select({
    id: bookings.id,
    eventId: bookings.eventId,
    startsAt: bookings.startsAt,
    endsAt: bookings.endsAt,
    eventType: bookings.eventType,
  })
    .from(bookings)
    .where(and(
      inArray(bookings.eventId, [...eventIds]),
      eq(bookings.spaceId, room.spaceId),
      eq(bookings.venueId, room.venueId),
      eq(bookings.status, "active"),
      ne(bookings.kind, "prospect"),
      isNull(bookings.deletedAt),
    ))
    .orderBy(asc(bookings.startsAt), asc(bookings.id));
}

/** What bookings' times are read from, beside the bookings themselves. */
interface TimingRows {
  /** The events' timed phases in the room, on any day, in the order of their start. */
  readonly phases: readonly SheetRoomPhaseRow[];
  /** The venue's changeover rules, for any room and occasion. */
  readonly rules: Parameters<typeof resolveTurnaroundRule>[0];
}

/** Reads those rows once, for as many of the events' bookings as need them. */
async function timingRows(db: Database, room: SheetRoom, eventIds: readonly string[]): Promise<TimingRows> {
  const phaseRows = await db.select({
    eventId: eventPhases.eventId,
    templateKey: eventPhases.templateKey,
    name: eventPhases.name,
    startsAt: eventPhases.startsAt,
  })
    .from(eventPhases)
    .where(and(
      inArray(eventPhases.eventId, [...eventIds]),
      eq(eventPhases.spaceId, room.spaceId),
      isNotNull(eventPhases.startsAt),
    ))
    .orderBy(asc(eventPhases.startsAt), asc(eventPhases.id));

  const rules = await db.select({
    name: turnaroundRules.name,
    spaceId: turnaroundRules.spaceId,
    eventType: turnaroundRules.eventType,
    minutes: turnaroundRules.minutes,
    isActive: turnaroundRules.isActive,
  })
    .from(turnaroundRules)
    .where(and(
      eq(turnaroundRules.venueId, room.venueId),
      isNull(turnaroundRules.deletedAt),
    ));

  return { phases: phaseRows.flatMap((row) => (row.startsAt === null ? [] : [{ ...row, startsAt: row.startsAt }])), rules };
}

/**
 * One booking's times, from its events' phases in the room and the room's
 * changeover time. `held` is every booking those events hold there. Pure:
 * `rows` may hold more events and more days than this booking's.
 */
function timingFromRows(
  room: SheetRoom,
  eventIds: readonly string[],
  held: readonly HeldBooking[],
  booking: HeldBooking,
  rows: TimingRows,
): Timing | null {
  // Bound the phase search to the booking's own day, from a day before it
  // until it ends. Without the bound the earliest phase of a multi-day event
  // — or of another event sharing the layout — became this sheet's setup
  // start (timing.setupBy, when the setup window opens), and `bufferMinutes`
  // reported thousands of minutes as though that were a real buffer. The
  // booking's own span holds its doors (bookingTiming).
  //
  // Nor does it look past the end of the booking before: a phase of Friday's
  // visit is not when Saturday's set-up opens, and Friday's guests were in the
  // room then.
  const startMs = booking.startsAt.getTime();
  const endMs = booking.endsAt.getTime();
  const dayStartMs = Math.max(
    startMs - 24 * 60 * 60_000,
    ...held.map((other) => other.endsAt.getTime()).filter((end) => end <= startMs),
  );
  const roomPhases = rows.phases.filter((phase) => {
    const at = phase.startsAt.getTime();
    if (!eventIds.includes(phase.eventId) || at < dayStartMs || at >= endMs) return false;
    // A clear-down that begins before the booking clears the visit before it; no set-up opens with it.
    return phase.templateKey !== "breakdown" || at >= startMs;
  });

  const rule = resolveTurnaroundRule(rows.rules, room.spaceId, booking.eventType);

  return bookingTiming(booking, roomPhases, rule?.minutes ?? null);
}

/** One booking's times, the rows they come from read for it alone. */
async function timingFor(
  db: Database,
  room: SheetRoom,
  eventIds: readonly string[],
  held: readonly HeldBooking[],
  booking: HeldBooking,
): Promise<Timing | null> {
  return timingFromRows(room, eventIds, held, booking, await timingRows(db, room, eventIds));
}
