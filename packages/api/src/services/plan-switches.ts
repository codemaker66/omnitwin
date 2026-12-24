import { eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { planSaveSwitches } from "../db/plan-schema.js";
import { sqlStateOf } from "../utils/sql-state.js";
import { SWITCHES_CLOSED, SwitchesUnreadable, type PlanSwitches, type ReadPlanSwitches, type Transaction } from "./plan-access.js";

// ---------------------------------------------------------------------------
// The switches that open saving a plan as one document (T-926;
// docs/engineering/studio-bridge.md, 8.5) and sending one to its venue
// (T-1052), kept in one row of the database so that an operator turns them
// without a release, and turns them back.
//
// Read in the transaction that acts on them: the load and the state read see
// them in their own snapshot, and a save reads them again once it holds the
// plan, as the making of a plan does once it holds the new plan's id, so that
// one that waited while the route was closed is refused. A row that is not
// there reads as closed, and so do a value this version does not know and a
// table that cannot be read (goingByTheSwitches, services/plan-access.ts):
// nothing opens by an accident of the table, and no plan stays shut by one.
//
// Adoption reads as closed whatever the row holds, because nothing in this
// version turns a row plan into a document plan: a plan would say it can be
// changed, and every save of it would be refused. The change that brings
// adoption reads the row's word here and lets the operator's script open it.
//
// Sending has a word of its own. Closing saving does not close it: a plan that
// can no longer be changed can still go to the venue as it stands. It stands
// closed until an operator opens it, on a database that has just been migrated
// and on one whose row is missing.
// ---------------------------------------------------------------------------

/**
 * What a failure of the read says of the switches: the database's own state when they cannot be read, and null when that is
 * not what it says. The database names the table when it or a column of it is not there or may not be read (class 42), and
 * when what is stored is damaged (class XX). Every other failure passes by itself, a connection that dropped, a wait that
 * was too long, a server that is stopping, and says nothing of the switches: it stays what it is, so that the device sends
 * the same request again and is not told that saving is closed.
 */
function unreadable(error: unknown): string | null {
  const state = sqlStateOf(error);
  return state !== null && /^(?:42|XX)/u.test(state) ? state : null;
}

/** A stored word as this version knows it: open only when it says so. */
const openOrClosed = (word: string | undefined): "closed" | "open" => (word === "open" ? "open" : "closed");

/** The switches as this version acts on them, in the caller's transaction. */
export const readPlanSwitches: ReadPlanSwitches = async (tx: Transaction): Promise<PlanSwitches> => {
  try {
    const [row] = await tx.select({ saveRoute: planSaveSwitches.saveRoute, sendRoute: planSaveSwitches.sendRoute }).from(planSaveSwitches).limit(1);
    return { ...SWITCHES_CLOSED, saveRoute: openOrClosed(row?.saveRoute), sendRoute: openOrClosed(row?.sendRoute) };
  } catch (error) {
    const state = unreadable(error);
    if (state === null) throw error;
    throw new SwitchesUnreadable(state, error);
  }
};

/** The row as an operator is shown it: what it holds, who turned a switch last and when. */
export interface StoredPlanSwitches {
  readonly saveRoute: string;
  readonly sendRoute: string;
  readonly adoption: string;
  readonly adoptionPlanIds: readonly string[];
  readonly changedAt: string;
  readonly changedBy: string | null;
}

/** What an operator may turn in this version. Adoption can only be closed. */
export interface PlanSwitchesChange {
  readonly saveRoute?: "closed" | "open";
  readonly sendRoute?: "closed" | "open";
  readonly adoption?: "closed";
}

const shown = {
  saveRoute: planSaveSwitches.saveRoute,
  sendRoute: planSaveSwitches.sendRoute,
  adoption: planSaveSwitches.adoption,
  adoptionPlanIds: planSaveSwitches.adoptionPlanIds,
  changedAt: planSaveSwitches.changedAt,
  changedBy: planSaveSwitches.changedBy,
};

const asShown = (row: Omit<StoredPlanSwitches, "changedAt"> & { readonly changedAt: Date }): StoredPlanSwitches =>
  ({ ...row, changedAt: row.changedAt.toISOString() });

/** The row as it stands, or null when there is none, which every reader takes for closed. */
export async function storedPlanSwitches(db: Pick<Database, "select">): Promise<StoredPlanSwitches | null> {
  const [row] = await db.select(shown).from(planSaveSwitches).limit(1);
  return row === undefined ? null : asShown(row);
}

/**
 * Turns the switches named and leaves the others, and writes who did it. The
 * row is made, closed, when it is missing. The change is seen by every
 * transaction that reads the switches after this one commits.
 */
export async function setPlanSwitches(db: Database, change: PlanSwitchesChange, by: string): Promise<StoredPlanSwitches> {
  return db.transaction(async (tx) => {
    await tx.insert(planSaveSwitches).values({}).onConflictDoNothing();
    const [row] = await tx.update(planSaveSwitches)
      .set({
        ...(change.saveRoute === undefined ? {} : { saveRoute: change.saveRoute }),
        ...(change.sendRoute === undefined ? {} : { sendRoute: change.sendRoute }),
        // Closed, it names no plan either: a list left behind would open to them the next time.
        ...(change.adoption === undefined ? {} : { adoption: change.adoption, adoptionPlanIds: [] }),
        changedAt: new Date(),
        changedBy: by,
      })
      .where(eq(planSaveSwitches.id, true))
      .returning(shown);
    if (row === undefined) throw new Error("The switches' row could not be written");
    return asShown(row);
  });
}
