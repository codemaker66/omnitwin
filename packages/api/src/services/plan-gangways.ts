import { eq, sql } from "drizzle-orm";
import { GangwayReviewSchema, withGangwayDecisions } from "@omnitwin/types";
import { grandHallGangways } from "@omnitwin/types/gangway-measure";
import type { StoredPlanDocumentV1 } from "@omnitwin/types/plan-document";
import { projectPlanDocument, rowAsStored, type ProjectedPlanRow } from "@omnitwin/types/plan-projection";
import { studioFurnishes } from "@omnitwin/types/plan-rooms";
import { FloorPlanOutlineSchema } from "@omnitwin/types/space";
import { TRADES_HALL_ROOMS } from "@omnitwin/types/trades-hall-room-floors";
import { configurations } from "../db/schema.js";
import type { PlanRecord, Transaction } from "./plan-access.js";

// ---------------------------------------------------------------------------
// The narrow gangways of a plan that goes to the venue
// (docs/engineering/studio-bridge.md, 6.10).
//
// The older planner works out by itself where a layout narrows one of the
// room's gangways, and keeps the list with the layout, for the venue's staff
// to decide on. The Studio planner measures nothing of the kind. So the list
// of a plan kept as a document is worked out here, from the very pieces that
// are sent, by the older planner's own rule (@omnitwin/types/gangway-measure),
// in the transaction of the send and before its version is made: the version
// carries the list that belongs to it, and nobody has to have opened a page.
//
// A plan with no narrow gangway and no list is left as it is, unless it is too
// crowded for the platform to say that it has none: then that is kept. A list never
// stops a send: a layout may be tighter than the guidance, and the venue's
// staff say whether that will do.
// ---------------------------------------------------------------------------

const [GRAND_HALL] = TRADES_HALL_ROOMS;

/** Two corners this near are one, as the planner compares a room with the record of it, in metres: a figure that a stored row gives back. */
const SAME_CORNER_M = 1e-9;

/** Whether the plan's room is the hall whose gangways are recorded: the room itself, with the outline that its record gives. */
function isTheRecordedHall({ venue, space }: Pick<PlanRecord, "venue" | "space">): boolean {
  if (space.slug !== GRAND_HALL.slug || !studioFurnishes(venue.slug, space.slug)) return false;
  const outline = FloorPlanOutlineSchema.safeParse(space.floorPlanOutline);
  return outline.success && outline.data.length === GRAND_HALL.floorPlanOutline.length && GRAND_HALL.floorPlanOutline.every((corner, index) => {
    const stored = outline.data[index];
    return stored !== undefined && Math.abs(stored.x - corner.x) <= SAME_CORNER_M && Math.abs(stored.y - corner.y) <= SAME_CORNER_M;
  });
}

/** What a list says of the pieces beside their places: what each is called, and what belongs together. */
const namesOf = (rows: readonly ProjectedPlanRow[]): string => JSON.stringify(rows.map(({ id, metadata }) => [id, metadata?.["displayLabel"] ?? null, metadata?.["groupId"] ?? null]));

/**
 * Keeps the list of a plan true to a save that moved nothing. A table that goes by another name since, or belongs to
 * another group, is listed as it is now: the setup sheet reads this list, and the old name may have been somebody's.
 * A save that moves a piece takes the whole list off (plan-document-write.ts).
 */
export async function keepGangwaysNamed(tx: Transaction, plan: PlanRecord, before: readonly ProjectedPlanRow[], after: readonly ProjectedPlanRow[]): Promise<void> {
  if (namesOf(before) !== namesOf(after)) await listGangways(tx, plan, after, "where there is a list");
}

/**
 * Keeps with the plan the gangways that this version of it narrows, for the version to be made from. Where the plan
 * still has its list, what the venue decided on a gangway stays with it while it is as narrow, in the same place and
 * beside the same table. A save that moved any piece took the list off with its decisions. The plan's row is held by
 * the caller. Neither its revision nor its time moves: nobody has changed the plan.
 */
export const keepGangways = (tx: Transaction, plan: PlanRecord, document: StoredPlanDocumentV1): Promise<void> => listGangways(tx, plan, projectPlanDocument(document), "always");

async function listGangways(tx: Transaction, plan: PlanRecord, rows: readonly ProjectedPlanRow[], when: "always" | "where there is a list"): Promise<void> {
  if (!isTheRecordedHall(plan)) return;
  const [row] = await tx.select({ review: sql<unknown>`${configurations.metadata} -> 'gangwayReview'` })
    .from(configurations).where(eq(configurations.id, plan.id));
  const kept = GangwayReviewSchema.safeParse(row?.review);
  if (when === "where there is a list" && !kept.success) return;
  const found = grandHallGangways(rows.map(rowAsStored));
  const items = withGangwayDecisions(found.items, kept.success ? kept.data.items : []);
  if (items.length === 0 && found.hasMore !== true && (row?.review ?? null) === null) return;
  const review = JSON.stringify(GangwayReviewSchema.parse({ ...found, items }));
  // A plan's metadata is an object or nothing at all; whatever else stands there is nobody's to keep.
  await tx.update(configurations).set({
    metadata: sql`(case when jsonb_typeof(${configurations.metadata}) = 'object' then ${configurations.metadata} else '{}'::jsonb end) || jsonb_build_object('gangwayReview', ${review}::jsonb)`,
  }).where(eq(configurations.id, plan.id));
}
