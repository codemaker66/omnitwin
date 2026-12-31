import { and, asc, desc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import {
  ConfigurationReviewStatusSchema,
  GANGWAY_REFUSALS,
  GangwayReviewSchema,
  SCOTTISH_GANGWAY_GUIDANCE,
  gangwayDecisionHolds,
  gangwayKeyOf,
  gangwayLocationCentre,
  gangwaysAsMeasured,
  gangwaysHold,
  gangwaysHoldWords,
  gangwaysOf,
  withGangwayDecisions,
  type ConfigurationReviewStatus,
  type ConfigurationSheetSnapshot,
  type DecideGangways,
  type GangwayPlace,
  type GangwayPlaceDecision,
  type GangwayReview,
  type GangwayReviewItem,
  type ReviewGangways,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { configurationReviewHistory, configurationSheetSnapshots, configurations, gangwayDecisions, users } from "../db/schema.js";
import { getLatestSnapshot } from "./sheet-snapshot.js";

// ---------------------------------------------------------------------------
// What the venue decided on a layout's tight gangways
//
// The planner measures, and the submitted version freezes its list. Each
// decision is a row of its own (gangway_decisions, migration 0135), made on
// one place of one version, and laid over the list when that is read. A state
// written in the layout itself decides nothing.
//
// A place keeps its decision in the next version while it is as wide and
// stands where it stood (gangwayDecisionHolds): a layout sent back for one
// wall is not asked about the others again.
//
// Every write here holds the layout's row, as the moves of its review do. So a
// decision comes before an approval or after it, never between, and the
// approval looks at what is decided inside its own transaction.
//
// The server does not measure. Which places a version lists is what the
// planner's page recorded with the layout.
// ---------------------------------------------------------------------------

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Connection = Database | Transaction;

type Version = Pick<ConfigurationSheetSnapshot, "id" | "version" | "payload">;

/** One decision as it is on record. */
export interface GangwayDecisionRow {
  readonly id: string;
  readonly version: number;
  readonly number: number;
  readonly placeId: string;
  readonly widthM: number;
  readonly centreX: number;
  readonly centreZ: number;
  readonly decision: DecideGangways["decision"];
  readonly note: string | null;
  readonly byId: string;
  readonly by: string | null;
  readonly at: Date;
  readonly pressKey: string;
}

/** Who reads them: one of the venue's own people, or whoever owns the layout. */
export type GangwayReader =
  | { readonly kind: "venue"; readonly userId: string | null }
  | { readonly kind: "outside" };

/** Every decision on each of these layouts, in the order they were made. A layout without one is not in it. */
export async function decisionsByLayout(db: Connection, configIds: readonly string[]): Promise<ReadonlyMap<string, readonly GangwayDecisionRow[]>> {
  if (configIds.length === 0) return new Map();
  const rows = await db.select({
    configurationId: gangwayDecisions.configurationId,
    id: gangwayDecisions.id,
    version: gangwayDecisions.version,
    number: gangwayDecisions.number,
    placeId: gangwayDecisions.placeId,
    widthM: gangwayDecisions.widthM,
    centreX: gangwayDecisions.centreX,
    centreZ: gangwayDecisions.centreZ,
    decision: gangwayDecisions.decision,
    note: gangwayDecisions.note,
    byId: gangwayDecisions.decidedBy,
    byName: users.name,
    byDisplayName: users.displayName,
    at: gangwayDecisions.decidedAt,
    pressKey: gangwayDecisions.pressKey,
  })
    .from(gangwayDecisions)
    .leftJoin(users, eq(users.id, gangwayDecisions.decidedBy))
    .where(inArray(gangwayDecisions.configurationId, [...configIds]))
    .orderBy(asc(gangwayDecisions.number));
  const byLayout = new Map<string, GangwayDecisionRow[]>();
  for (const { configurationId, byName, byDisplayName, ...row } of rows) {
    const ofLayout = byLayout.get(configurationId) ?? [];
    ofLayout.push({ ...row, by: [byDisplayName, byName].map((name) => name?.trim() ?? "").find((name) => name !== "") ?? null });
    byLayout.set(configurationId, ofLayout);
  }
  return byLayout;
}

/** Every decision on a layout, in the order they were made. */
export async function decisionsOnRecord(db: Connection, configId: string): Promise<readonly GangwayDecisionRow[]> {
  return [...(await decisionsByLayout(db, [configId])).values()].flat();
}

/** Where a decision was made, as a pinch's own place reads. */
function placeOf(row: GangwayDecisionRow): Pick<GangwayReviewItem, "widthM" | "location"> {
  const centre = { x: row.centreX, z: row.centreZ };
  return { widthM: row.widthM, location: { kind: "segment", from: centre, to: centre } };
}

/** The decision that stands on a place: the last one made on it, if the place is still as it was then. */
function standingOn(item: GangwayReviewItem, rows: readonly GangwayDecisionRow[]): GangwayDecisionRow | null {
  const last = rows.filter((row) => row.placeId === item.id).at(-1);
  return last !== undefined && gangwayDecisionHolds(item, placeOf(last)) ? last : null;
}

function asTold(row: GangwayDecisionRow, reader: GangwayReader): GangwayPlaceDecision {
  const mine = reader.kind === "venue" && row.byId === reader.userId;
  return {
    id: row.id,
    decision: row.decision,
    note: row.note,
    by: reader.kind === "outside" ? null : row.by,
    mine,
    at: row.at.toISOString(),
    version: row.version,
    widthM: row.widthM,
    ...(mine ? { press: row.pressKey } : {}),
  };
}

/** The states in which the venue is looking at a layout: a place can be decided in these, and in no other. */
export function gangwaysBeingDecided(status: ConfigurationReviewStatus): boolean {
  return status === "submitted" || status === "under_review";
}

/** The states in which the venue has answered the newest version. */
const ANSWERED: ReadonlySet<ConfigurationReviewStatus> = new Set<ConfigurationReviewStatus>(["approved", "rejected", "changes_requested", "archived"]);

/**
 * Whether the venue has answered the newest version. A planner can take a layout back before it did, and after: sent
 * back for a change, and then taken back, it still has the venue's answer.
 */
export async function venueHasAnswered(db: Connection, configId: string, status: ConfigurationReviewStatus): Promise<boolean> {
  if (status !== "withdrawn") return ANSWERED.has(status);
  const [taken] = await db.select({ from: configurationReviewHistory.fromStatus }).from(configurationReviewHistory)
    .where(and(eq(configurationReviewHistory.configurationId, configId), eq(configurationReviewHistory.toStatus, "withdrawn")))
    .orderBy(desc(configurationReviewHistory.createdAt)).limit(1);
  const from = ConfigurationReviewStatusSchema.safeParse(taken?.from);
  return from.success && ANSWERED.has(from.data);
}

/** Each place of a list with the decision that stands on it, the narrowest first. */
function placesAsRead(review: GangwayReview | null, rows: readonly GangwayDecisionRow[], reader: GangwayReader, told: boolean): GangwayPlace[] {
  return [...(review?.items ?? [])].sort((a, b) => a.widthM - b.widthM).map((item): GangwayPlace => {
    const standing = told ? standingOn(item, rows) : null;
    return {
      id: item.id,
      widthM: item.widthM,
      guidance: item.guidance,
      gangway: item.gangway,
      location: item.location,
      sides: item.sides,
      pieceIds: item.pieceIds,
      decision: standing === null ? null : asTold(standing, reader),
    };
  });
}

/** How many gangways of a list nobody has decided, a gangway being every place along one side. */
export function gangwaysWaitingOn(review: GangwayReview | null, rows: readonly GangwayDecisionRow[]): number {
  return gangwaysHold(placesAsRead(review, rows, { kind: "venue", userId: null }, true))?.waiting ?? 0;
}

/** A version's tight gangways as this reader is told of them. */
export function gangwaysAsRead(
  version: Version,
  rows: readonly GangwayDecisionRow[],
  reader: GangwayReader,
  now: { readonly status: ConfigurationReviewStatus; readonly mayDecide: boolean; readonly answered: boolean },
): ReviewGangways {
  const review = version.payload.gangwayReview ?? null;
  // What the venue has decided so far can still change. Its owner is told once the layout comes back.
  const withVenue = reader.kind === "outside" && !now.answered;
  return {
    snapshotId: version.id,
    version: version.version,
    measured: review !== null,
    mayDecide: now.mayDecide && gangwaysBeingDecided(now.status),
    withVenue,
    places: placesAsRead(review, rows, reader, !withVenue),
  };
}

/**
 * For a version that came without a list: the tight places of the newest one before it that came with a list, and what
 * stood decided on them. A planner's page that does not measure sends a layout without what another page had listed, and
 * the venue is not to take that for a room that got wider. Null where that one had none, or no version before did.
 */
export async function earlierTightGangways(db: Connection, configId: string, version: number, rows: readonly GangwayDecisionRow[], userId: string): Promise<ReviewGangways["earlier"] | null> {
  const list = sql<unknown>`${configurationSheetSnapshots.payload} -> 'gangwayReview'`;
  const [before] = await db.select({ version: configurationSheetSnapshots.version, list }).from(configurationSheetSnapshots)
    .where(and(eq(configurationSheetSnapshots.configurationId, configId), lt(configurationSheetSnapshots.version, version), sql`jsonb_typeof(${list} -> 'items') = 'array'`))
    .orderBy(desc(configurationSheetSnapshots.version)).limit(1);
  if (before === undefined) return null;
  const review = GangwayReviewSchema.safeParse(before.list);
  if (!review.success || review.data.items.length === 0) return null;
  return { version: before.version, places: placesAsRead(review.data, rows, { kind: "venue", userId }, true) };
}

/** The list of a sheet with the decisions that stand laid over it, for this reader. A state that came with the list is not one. */
export function gangwaysOnSheet(review: GangwayReview, rows: readonly GangwayDecisionRow[], reader: { readonly kind: GangwayReader["kind"] }): GangwayReview {
  const decided = rows.map((row): GangwayReviewItem => ({
    ...placeOf(row),
    id: row.placeId,
    guidance: SCOTTISH_GANGWAY_GUIDANCE,
    gangway: gangwayKeyOf(row.placeId),
    pieceIds: [],
    sides: [],
    status: row.decision,
    ...(reader.kind === "outside" || row.by === null ? {} : { reviewer: row.by }),
    ...(row.note === null ? {} : { decisionNote: row.note }),
    decidedAt: row.at.toISOString(),
    // Every reader is told: an approved sheet names its own version to all of them.
    decidedOnVersion: row.version,
  }));
  return { items: [...withGangwayDecisions(gangwaysAsMeasured(review).items, decided)] };
}

// ------------------------------------------------------------- the approval --

/** A layout is not approved while one of its tight gangways waits, is refused or is to be changed. */
export class GangwaysUndecidedError extends Error {
  constructor(readonly gangways: ReviewGangways, words: string) {
    super(`The layout was not approved. ${words}`);
    this.name = "GangwaysUndecidedError";
  }
}

/** Asked inside the approval, once it holds the layout: throws GangwaysUndecidedError unless every place of this version is accepted. */
export async function holdUndecidedGangways(tx: Transaction, configId: string, version: Version, status: ConfigurationReviewStatus, userId: string): Promise<void> {
  if ((version.payload.gangwayReview?.items ?? []).length === 0) return;
  const gangways = gangwaysAsRead(version, await decisionsOnRecord(tx, configId), { kind: "venue", userId }, { status, mayDecide: true, answered: false });
  const hold = gangwaysHold(gangways.places);
  if (hold !== null) throw new GangwaysUndecidedError(gangways, gangwaysHoldWords(hold));
}

// ------------------------------------------------------------- the decision --

export interface DecideGangwaysInput {
  readonly configId: string;
  readonly venueId: string;
  readonly userId: string;
  readonly pressKey: string;
  readonly press: DecideGangways;
}

export type DecideGangwaysOutcome =
  | { readonly kind: "made"; readonly replay: boolean; readonly gangways: ReviewGangways }
  /** The review moved, or a newer version came, after the page read it: the review's own answer says so. */
  | { readonly kind: "moved_on" | "superseded" }
  | { readonly kind: "refused"; readonly status: 409 | 422; readonly body: { readonly error: string; readonly code: string; readonly details?: ReviewGangways } };

function refused(status: 409 | 422, code: string, error: string, details?: ReviewGangways): DecideGangwaysOutcome {
  return { kind: "refused", status, body: { error, code, ...(details === undefined ? {} : { details }) } };
}

/** A note as it is kept: one line of words, as the planner's own notes are. Null for none. */
function noteWords(note: string | undefined): string | null {
  const words = (note ?? "").replace(/\s+/gu, " ").trim();
  return words === "" ? null : words;
}

/**
 * Decides every place that the press names, or none of them and says why. The
 * same press sent twice decides once and is answered twice.
 */
export async function decideGangways(db: Database, input: DecideGangwaysInput): Promise<DecideGangwaysOutcome> {
  const { venueId, userId, pressKey, press } = input;
  // An address or a page may write an id in capitals; the database never does.
  const configId = input.configId.toLowerCase();
  const snapshotId = press.snapshotId.toLowerCase();
  const note = noteWords(press.note);
  return db.transaction(async (tx): Promise<DecideGangwaysOutcome> => {
    const [layout] = await tx.select({ reviewStatus: configurations.reviewStatus })
      .from(configurations)
      .where(and(eq(configurations.id, configId), eq(configurations.venueId, venueId), isNull(configurations.deletedAt)))
      .limit(1)
      .for("update");
    const latest = layout === undefined ? null : await getLatestSnapshot(tx, configId);
    if (layout === undefined || latest === null) return { kind: "moved_on" };
    const status = layout.reviewStatus as ConfigurationReviewStatus;
    const asNow = async (): Promise<ReviewGangways> =>
      gangwaysAsRead(latest, await decisionsOnRecord(tx, configId), { kind: "venue", userId }, { status, mayDecide: true, answered: false });

    const pressed = await tx.select().from(gangwayDecisions)
      .where(and(eq(gangwayDecisions.venueId, venueId), eq(gangwayDecisions.pressKey, pressKey)));
    if (pressed.length > 0) {
      const named = new Set(press.places.map((place) => place.id));
      const same = pressed.length === named.size && pressed.every((row) => (
        row.configurationId === configId && row.snapshotId === snapshotId && row.decidedBy === userId
        && row.decision === press.decision && named.has(row.placeId)
        // Words removed since cannot be compared.
        && (row.wordsRemovedAt !== null || row.note === note)
      ));
      return same
        ? { kind: "made", replay: true, gangways: await asNow() }
        : refused(409, GANGWAY_REFUSALS.keyReused, "This press already made another decision. Read the gangways again before you decide.");
    }

    if (!gangwaysBeingDecided(status)) return { kind: "moved_on" };
    if (latest.id !== snapshotId) return { kind: "superseded" };

    const items = new Map((latest.payload.gangwayReview?.items ?? []).map((item) => [item.id, item]));
    const rows = await decisionsOnRecord(tx, configId);
    const decided: GangwayReviewItem[] = [];
    for (const place of press.places) {
      const item = items.get(place.id);
      if (item === undefined) {
        return refused(422, GANGWAY_REFUSALS.noSuchPlace, "This layout has no such gangway. Nothing was saved. Read the gangways again.");
      }
      const standing = standingOn(item, rows);
      if ((standing?.id ?? null) !== (place.seen?.toLowerCase() ?? null)) {
        const now = await asNow();
        const name = gangwaysOf(now.places).find((group) => group.places.some((other) => other.id === place.id))?.name ?? item.gangway;
        const who = standing === null || standing.by === null ? "Somebody" : standing.byId === userId ? "You" : standing.by;
        return refused(409, GANGWAY_REFUSALS.decidedSince, `${who} decided on ${name} after this page read it. Nothing was saved now. Read it, then decide.`, now);
      }
      decided.push(item);
    }

    const before = rows.at(-1)?.number ?? 0;
    await tx.insert(gangwayDecisions).values(decided.map((item, index) => {
      const centre = gangwayLocationCentre(item.location);
      return {
        venueId,
        configurationId: configId,
        snapshotId,
        version: latest.version,
        number: before + index + 1,
        placeId: item.id,
        widthM: item.widthM,
        centreX: centre.x,
        centreZ: centre.z,
        decision: press.decision,
        note,
        decidedBy: userId,
        pressKey,
      };
    }));
    return { kind: "made", replay: false, gangways: await asNow() };
  });
}
