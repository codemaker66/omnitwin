import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/client.js";
import { planSaveSwitches } from "../db/plan-schema.js";
import { configurations } from "../db/schema.js";
import { sqlStateOf } from "../utils/sql-state.js";
import { SWITCHES_CLOSED, SwitchesUnreadable, type PlanSwitches, type ReadPlanSwitches, type Transaction } from "./plan-access.js";

// ---------------------------------------------------------------------------
// The switches that open saving a plan as one document (T-926;
// docs/engineering/studio-bridge.md, 8.5), sending one to its venue (T-1052)
// and keeping guests' names and needs with one (section 7), kept in one row of
// the database so that an operator turns them without a release, and turns
// them back.
//
// Read in the transaction that acts on them: the load and the state read see
// them in their own snapshot, and a save reads them again once it holds the
// plan, as the making of a plan does once it holds the new plan's id, so that
// one that waited while the route was closed is refused. A row that is not
// there reads as closed, and so do a value this version does not know and a
// table that cannot be read (goingByTheSwitches, services/plan-access.ts):
// nothing opens by an accident of the table, and no plan stays shut by one.
//
// Adoption, by which a plan kept as rows becomes a document plan at its first
// save, has a word of its own: closed, open to the plans the row names, or
// open to every plan. It is read as it stands. An operator's script opens it
// to named plans only (scripts/set-plan-switches.ts): the numbers people saw
// on an older plan's tables are not settled with Studio (contract 10).
//
// Sending has a word of its own. Closing saving does not close it: a plan that
// can no longer be changed can still go to the venue as it stands. It stands
// closed until an operator opens it, on a database that has just been migrated
// and on one whose row is missing.
//
// Keeping guests has one too, and it is the last to be opened: after the
// privacy page says what is kept, and once the page that shows people the
// notice is out (section 7.8). Closed, no name is saved and none is shown. The
// names that are kept already still go when their day comes, when their plan
// goes and when somebody asks: nothing that takes a name away looks here.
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

/** What the row says of adoption. A word this version does not know closes it, and a list counts only beside the word that goes by it. */
function adoptionAsStored(row: { readonly adoption: string; readonly adoptionPlanIds: readonly string[] } | undefined): Pick<PlanSwitches, "adoption" | "adoptionPlanIds"> {
  if (row?.adoption === "named") return { adoption: "named", adoptionPlanIds: new Set(row.adoptionPlanIds) };
  return { adoption: openOrClosed(row?.adoption), adoptionPlanIds: SWITCHES_CLOSED.adoptionPlanIds };
}

/** The switches as this version acts on them, in the caller's transaction. */
export const readPlanSwitches: ReadPlanSwitches = async (tx: Transaction): Promise<PlanSwitches> => {
  try {
    const [row] = await tx.select({
      saveRoute: planSaveSwitches.saveRoute, sendRoute: planSaveSwitches.sendRoute, guestsRoute: planSaveSwitches.guestsRoute,
      adoption: planSaveSwitches.adoption, adoptionPlanIds: planSaveSwitches.adoptionPlanIds,
    }).from(planSaveSwitches).limit(1);
    return { ...SWITCHES_CLOSED, saveRoute: openOrClosed(row?.saveRoute), sendRoute: openOrClosed(row?.sendRoute), guestsRoute: openOrClosed(row?.guestsRoute), ...adoptionAsStored(row) };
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
  readonly guestsRoute: string;
  readonly adoption: string;
  readonly adoptionPlanIds: readonly string[];
  readonly changedAt: string;
  readonly changedBy: string | null;
}

/** What a switch opens. */
export type PlanAct = "saving" | "sending" | "keeping guests";

/**
 * The two on a plan's own row, and the two on a version's, are named by a loop in migration 0058, so a search of the
 * migrations for the table does not find them. One of each pair orders the write against the foundry's kill switch. The other
 * passes over a row whose picture addresses are quarantined, which nothing that makes, saves or sends a document plan writes.
 */
const ON_A_PLAN = ["fdv1_public_04", "fdv1_root_43"] as const;
const ON_A_VERSION = ["fdv1_public_05", "fdv1_root_44"] as const;

/**
 * The tables that each act writes, and the triggers this version's migrations put on each. A trigger can pass over a row
 * without a word. Then every save of that plan is answered with a failure and sent again, without end, and a send fails or
 * goes with a part of it not kept. Without the guard an older way of writing could change a document plan's rows beside its
 * document.
 */
const TRIGGERS: Readonly<Record<PlanAct, Readonly<Record<string, readonly string[]>>>> = {
  saving: {
    configurations: ON_A_PLAN,
    configuration_claim_secrets: [],
    configuration_layout_revisions: [],
    placed_objects: [
      "placed_objects_plan_rows_guard_delete", "placed_objects_plan_rows_guard_insert", "placed_objects_plan_rows_guard_update",
      "placed_objects_real_metre_write_guard",
    ],
    plan_document_saves: [],
    plan_documents: [],
    plan_save_switches: [],
  },
  sending: {
    configurations: ON_A_PLAN,
    configuration_review_history: [],
    configuration_sheet_snapshots: ON_A_VERSION,
    plan_save_switches: [],
    plan_sends: [],
  },
  // A trigger here could pass over a name that is to be taken away as well, or write one somewhere else.
  "keeping guests": {
    plan_guest_cards: [],
    plan_guests: [],
    plan_save_switches: [],
  },
};

const FoundTriggersSchema = z.object({ rows: z.array(z.object({ on: z.string(), name: z.string(), runs: z.boolean() })) });

/** What stands on an act's tables that should not, or does not and should, each in words that name only the table and the trigger. Nothing when the act can be opened. */
export async function whatStopsOpening(db: Pick<Database, "execute">, act: PlanAct): Promise<readonly string[]> {
  const tables = sql.join(Object.keys(TRIGGERS[act]).map((table) => sql`${table}`), sql`, `);
  const { rows } = FoundTriggersSchema.parse(await db.execute(sql`
    SELECT c.relname::text AS "on", t.tgname::text AS name, t.tgenabled IN ('O', 'A') AS runs
      FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
     WHERE NOT t.tgisinternal AND c.relnamespace = current_schema()::regnamespace AND c.relname IN (${tables})
     ORDER BY 1, 2`));
  const stops: string[] = [];
  for (const [table, names] of Object.entries(TRIGGERS[act])) {
    const found = rows.filter(({ on }) => on === table);
    for (const { name } of found) if (!names.includes(name)) stops.push(`${table} has a trigger this version does not know: ${name}`);
    for (const name of names) {
      const one = found.find((trigger) => trigger.name === name);
      if (one === undefined) stops.push(`${table} has lost its trigger ${name}`);
      else if (!one.runs) stops.push(`${table} has its trigger ${name} switched off`);
    }
  }
  return stops;
}

/** What an operator may turn in this version. Adoption is closed, or open to the plans named: never to every plan. */
export interface PlanSwitchesChange {
  readonly saveRoute?: "closed" | "open";
  readonly sendRoute?: "closed" | "open";
  readonly guestsRoute?: "closed" | "open";
  readonly adoption?: "closed" | { readonly named: readonly string[] };
}

const shown = {
  saveRoute: planSaveSwitches.saveRoute,
  sendRoute: planSaveSwitches.sendRoute,
  guestsRoute: planSaveSwitches.guestsRoute,
  adoption: planSaveSwitches.adoption,
  adoptionPlanIds: planSaveSwitches.adoptionPlanIds,
  changedAt: planSaveSwitches.changedAt,
  changedBy: planSaveSwitches.changedBy,
};

const asShown = (row: Omit<StoredPlanSwitches, "changedAt"> & { readonly changedAt: Date }): StoredPlanSwitches =>
  ({ ...row, changedAt: row.changedAt.toISOString() });

/** Which of these plans are there, and not deleted, and whether each is a visitor's: a public preview, which belongs to nobody yet. */
export async function plansThere(db: Pick<Database, "select">, planIds: readonly string[]): Promise<ReadonlyMap<string, { readonly visitors: boolean }>> {
  if (planIds.length === 0) return new Map();
  const found = await db.select({ id: configurations.id, visitors: configurations.isPublicPreview }).from(configurations)
    .where(and(inArray(configurations.id, [...planIds]), isNull(configurations.deletedAt)));
  return new Map(found.map(({ id, visitors }) => [id, { visitors }]));
}

/** The row as it stands, or null when there is none, which every reader takes for closed. */
export async function storedPlanSwitches(db: Pick<Database, "select">): Promise<StoredPlanSwitches | null> {
  const [row] = await db.select(shown).from(planSaveSwitches).limit(1);
  return row === undefined ? null : asShown(row);
}

/**
 * Turns the switches named and leaves the others, and writes who did it. The
 * row is made, closed, when it is missing. The change is seen by every
 * transaction that reads the switches after this one commits. The plans named
 * for adoption are the whole list: one that was named before and is not now is
 * closed to it again, and stays as it is if it was adopted meanwhile.
 */
export async function setPlanSwitches(db: Database, change: PlanSwitchesChange, by: string): Promise<StoredPlanSwitches> {
  return db.transaction(async (tx) => {
    await tx.insert(planSaveSwitches).values({}).onConflictDoNothing();
    const [row] = await tx.update(planSaveSwitches)
      .set({
        ...(change.saveRoute === undefined ? {} : { saveRoute: change.saveRoute }),
        ...(change.sendRoute === undefined ? {} : { sendRoute: change.sendRoute }),
        ...(change.guestsRoute === undefined ? {} : { guestsRoute: change.guestsRoute }),
        // Closed, it names no plan either: a list left behind would open to them the next time.
        ...(change.adoption === undefined ? {}
          : change.adoption === "closed" ? { adoption: "closed", adoptionPlanIds: [] }
          : { adoption: "named", adoptionPlanIds: [...change.adoption.named] }),
        changedAt: new Date(),
        changedBy: by,
      })
      .where(eq(planSaveSwitches.id, true))
      .returning(shown);
    if (row === undefined) throw new Error("The switches' row could not be written");
    return asShown(row);
  });
}
