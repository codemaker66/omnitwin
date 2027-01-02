import { randomUUID } from "node:crypto";
import {
  PLAN_GUEST_NOTICE_VERSION, PLAN_GUEST_NO_NEEDS, type PlanGuestCard, type PlanGuestNeeds, type PlanGuestSet, type PlanGuestsSaveRequest, type PlanWaitingGuest,
} from "@omnitwin/types/plan-guests";
import { and, asc, eq, isNotNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import * as schema from "../../db/schema.js";
import { planGuestCards, planGuests } from "../../db/plan-schema.js";
import { setPlanSwitches } from "../../services/plan-switches.js";
import type { Answered, SavingBench } from "./plan-saving.js";

// ---------------------------------------------------------------------------
// The guests of a plan, those with a seat and those who wait for one, and the
// disposable database they are kept in (tests only).
// ---------------------------------------------------------------------------

export const needing = (needs: Partial<PlanGuestNeeds>): PlanGuestNeeds => ({ ...PLAN_GUEST_NO_NEEDS, ...needs });
export const allergicTo = (guestAllergens: string): PlanGuestNeeds => needing({ allergy: true, guestAllergens });

/** A guest at a seat of their own. */
export const seated = (guestName: string, guestNeeds: PlanGuestNeeds = PLAN_GUEST_NO_NEEDS, tableId: string = randomUUID()): PlanGuestCard =>
  ({ tableId, seatId: randomUUID(), guestName, guestNeeds });
/** A guest who waits for a seat, and never had one unless said. */
export const waitingFor = (guestName: string, change: Partial<PlanWaitingGuest> = {}): PlanWaitingGuest =>
  ({ id: randomUUID(), guestName, guestNeeds: PLAN_GUEST_NO_NEEDS, guestParty: "", was: null, ...change });

export const NOBODY: PlanGuestSet = { cards: [], waiting: [] };
/** A save of these guests, the first a plan is sent unless said, and under a number of its own. */
export const guestSave = ({ cards = [], waiting = [] }: Partial<PlanGuestSet>, change: Partial<PlanGuestsSaveRequest> = {}): PlanGuestsSaveRequest =>
  ({ saveId: randomUUID(), expectedRevision: 0, removals: 0, removal: false, noticeVersion: PLAN_GUEST_NOTICE_VERSION, cards: [...cards], waiting: [...waiting], ...change });

export const putGuests = (server: FastifyInstance, planId: string, request: unknown, headers: Record<string, string>): Promise<Answered> => server.inject({
  method: "PUT", url: `/plans/${planId}/guests`, headers: { "content-type": "application/json", ...headers }, payload: typeof request === "string" ? request : JSON.stringify(request),
});

export async function setKeeping(pool: Pool, guestsRoute: "open" | "closed"): Promise<void> {
  await setPlanSwitches(drizzle(pool, { schema }) as never, { guestsRoute }, "TEST ONLY guests suite");
}
/**
 * The bench's whileOpen, with keeping guests open too; it closes again whatever happens. The case's plans go when it is
 * over, and one that an enquiry names would not: those enquiries go first.
 */
export const whileKeeping = <T>(bench: SavingBench, work: () => Promise<T>): Promise<T> => bench.whileOpen(async () => {
  await setKeeping(bench.pool, "open");
  try {
    return await work();
  } finally {
    await setKeeping(bench.pool, "closed");
    await bench.db.delete(schema.enquiries).where(and(eq(schema.enquiries.venueId, bench.them.venueId), isNotNull(schema.enquiries.configurationId)));
  }
});

/** What the plan's record of guests says before any case has touched it. `noted`: the day on which they go, as a night before has noted it. */
export interface RecordOfGuests { readonly noted?: string; readonly revision?: number; readonly removals?: number; readonly saveIds?: string[]; readonly changedAt?: Date; readonly noticeVersion?: string; readonly noticeBy?: string | null }

/** Puts guests into the tables as a save leaves them, whoever's plan it is: also where no save would. */
export async function plantGuests(pool: Pool, planId: string, { cards = [], waiting = [] }: Partial<PlanGuestSet>, record: RecordOfGuests = {}): Promise<void> {
  const db = drizzle(pool, { schema });
  const changedAt = record.changedAt ?? new Date();
  await db.insert(planGuests).values({
    configurationId: planId, revision: record.revision ?? 1, removals: record.removals ?? 0, saveIds: record.saveIds ?? [], changedAt,
    removalDay: record.noted ?? null, removalFrom: record.noted ?? null,
    noticeVersion: record.noticeVersion ?? PLAN_GUEST_NOTICE_VERSION, noticeAt: changedAt, noticeBy: record.noticeBy ?? null,
  });
  const rows = [
    ...cards.map(({ tableId, seatId, guestName, guestNeeds }) => ({ seated: true, guestKey: seatId, tableId, guestName, guestParty: "", guestNeeds })),
    ...waiting.map(({ id, was, guestName, guestParty, guestNeeds }) =>
      ({ seated: false, guestKey: id, wasTableId: was?.tableId ?? null, wasSeatId: was?.seatId ?? null, guestName, guestParty, guestNeeds })),
  ].map((row, n) => ({ ...row, configurationId: planId, listed: n + 1 }));
  if (rows.length > 0) await db.insert(planGuestCards).values(rows);
}

/** What is kept of a plan's guests: its record, or null, and the names in the order in which they were written down. */
export async function guestsKept(pool: Pool, planId: string): Promise<{ readonly record: typeof planGuests.$inferSelect | null; readonly guests: readonly (typeof planGuestCards.$inferSelect)[]; readonly names: readonly string[] }> {
  const db = drizzle(pool, { schema });
  const [record] = await db.select().from(planGuests).where(eq(planGuests.configurationId, planId));
  const guests = await db.select().from(planGuestCards).where(eq(planGuestCards.configurationId, planId)).orderBy(asc(planGuestCards.listed), asc(planGuestCards.guestKey));
  return { record: record ?? null, guests, names: guests.map(({ guestName }) => guestName) };
}

/** Every table of the database in which a word stands, wherever in a row, in the order of their names. */
export async function tablesThatSay(pool: Pool, word: string): Promise<readonly string[]> {
  const { rows } = await pool.query<{ name: string }>(
    `SELECT c.relname::text AS name FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind = 'r' AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname = current_schema() ORDER BY 1`,
  );
  const saying: string[] = [];
  for (const { name } of rows) {
    const found = await pool.query(`SELECT 1 FROM "${name}" AS one WHERE strpos(one::text, $1) > 0 LIMIT 1`, [word]);
    if (found.rows.length > 0) saying.push(name);
  }
  return saying;
}
