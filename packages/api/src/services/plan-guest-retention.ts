import { count, eq, sql } from "drizzle-orm";
import { planGuestCards, planGuests } from "../db/plan-schema.js";
import { configurations, generalAuditLog, venues } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { outerColumn } from "../utils/outer-column.js";
import { sqlStateOf } from "../utils/sql-state.js";
import type { Transaction } from "./plan-access.js";
import { RETENTION_LOCK_TIMEOUT_MS, setLockTimeout } from "./piece-note-retention.js";
import { GUEST_RECORD_DAYS, guestDayFields, guestDayOf, notedDays, readGuestDayFacts, type GuestRecordDays } from "./plan-guest-day.js";
import { NOBODY_WENT, countRemoval, holdGuestsOf, takeGuests, wentIn, type GuestCounts } from "./plan-guest-removal.js";

// ---------------------------------------------------------------------------
// The nightly removal of guests' names and needs (docs/engineering/
// studio-bridge.md, 7.6).
//
// Two kinds of plan lose every guest: one whose day has come
// (services/plan-guest-day.ts: 30 days after its event, or 90 days after they
// last changed where nobody gave a date), and one that was deleted, the same
// night. Whether keeping guests is open makes no difference here: what people
// were told is done with the switch closed as well.
//
// A plan whose day is another one than its record has noted loses nobody that
// night. The new day is noted, and they stay for a week at least, in which
// everybody who opens the plan reads the day on which they go.
//
// One transaction a plan. The day is worked out once to find the plans, and
// again with the plan held, so an event that was moved, or a date that was put
// right, a moment before keeps the names. A plan that fails rolls back whole
// and alone, and the next night tries it again: its SQLSTATE is counted and
// written in the audit log, and nothing else of its error, which can quote a
// guest. The job's own log is public with the repository, so it has counts;
// the audit log names the plan, and says why and how many, never who.
// ---------------------------------------------------------------------------

export interface PlanGuestRetentionOptions {
  readonly now?: Date;
  /** Report what would be removed, and remove nothing. */
  readonly dryRun?: boolean;
  /** A statement's longest wait for a row; RETENTION_LOCK_TIMEOUT_MS unless a test sets it. */
  readonly lockTimeoutMs?: number;
}

export interface PlanGuestPass {
  readonly dryRun: boolean;
  /** Plans that lost (or would lose) their guests. */
  readonly plans: number;
  /** Guests who went, with a seat or without. */
  readonly guests: number;
  /** Plans whose removal failed and rolled back whole, and each one's SQLSTATE, "unknown" when its error carried none. */
  readonly failed: number;
  readonly failedStates: readonly string[];
}

/** The pass could not run at all: the plans could not be listed. The SQLSTATE and nothing else, as the other passes' errors. */
export class PlanGuestRetentionError extends Error {
  readonly sqlState: string | null;
  constructor(cause: unknown) {
    const sqlState = sqlStateOf(cause);
    super(`The removal of guests' names failed${sqlState === null ? "" : ` (SQLSTATE ${sqlState})`}`);
    this.name = "PlanGuestRetentionError";
    this.sqlState = sqlState;
  }
}

/** The scheduled job's sentence for the plans that failed, or null when none did. */
export function planGuestFailureSentence(pass: Pick<PlanGuestPass, "failed" | "failedStates">): string | null {
  return pass.failed > 0
    ? `${String(pass.failed)} plan(s) kept their guests' names past their day (SQLSTATE ${[...new Set(pass.failedStates)].join(", ")}); the next night tries them again`
    : null;
}

type Why = { readonly reason: "deleted"; readonly removeOn: null } | { readonly reason: "day"; readonly removeOn: string };

/** What the pass does with a plan: why its guests go now, or what is to be noted of their day, or null where both stand as they were. */
function whatNow(plan: { readonly deletedAt: Date | null; readonly changedAt: Date } & GuestRecordDays, facts: Parameters<typeof guestDayOf>[0], now: Date): Why | { readonly notes: ReturnType<typeof notedDays> } | null {
  if (plan.deletedAt !== null) return { reason: "deleted", removeOn: null };
  const { hasCome, removeOn, noted } = guestDayOf(facts, plan, { changedAt: plan.changedAt, are: "kept" }, now);
  if (hasCome && removeOn !== null) return { reason: "day", removeOn };
  const notes = notedDays(noted);
  return notes.removalDay === plan.removalDay && notes.removalFrom === plan.removalFrom ? null : { notes };
}

/** The plans whose guests go now, or whose day is to be noted anew. */
async function plansDue(db: Database, now: Date): Promise<readonly { readonly id: string; readonly goes: boolean }[]> {
  const holding = await db.select({ id: configurations.id, deletedAt: configurations.deletedAt, changedAt: planGuests.changedAt, ...GUEST_RECORD_DAYS, ...guestDayFields() })
    .from(configurations)
    .innerJoin(venues, eq(venues.id, configurations.venueId))
    .innerJoin(planGuests, eq(planGuests.configurationId, configurations.id))
    .where(sql`exists (select 1 from ${planGuestCards} where ${planGuestCards.configurationId} = ${outerColumn(configurations.id)})`)
    .orderBy(configurations.id);
  return holding.flatMap((plan) => {
    const what = whatNow(plan, plan, now);
    return what === null ? [] : [{ id: plan.id, goes: "reason" in what }];
  });
}

/** One plan's guests taken away in `tx`, or counted on a dry run. Where only their day has changed it is noted, and nobody goes. */
async function removeDue(tx: Transaction, planId: string, now: Date, dryRun: boolean, lockTimeoutMs: number): Promise<GuestCounts> {
  if (dryRun) {
    const [held] = await tx.select({ seated: sql<number>`count(*) filter (where ${planGuestCards.seated})`.mapWith(Number), all: count() })
      .from(planGuestCards).where(eq(planGuestCards.configurationId, planId));
    return held === undefined ? NOBODY_WENT : { seated: held.seated, waiting: held.all - held.seated };
  }
  await setLockTimeout(tx, lockTimeoutMs);
  const [plan] = await holdGuestsOf(tx, [planId]);
  const [record] = await tx.select({ changedAt: planGuests.changedAt, ...GUEST_RECORD_DAYS }).from(planGuests).where(eq(planGuests.configurationId, planId));
  if (plan === undefined || record === undefined) return NOBODY_WENT;
  // Asked again with the plan held: its event or its date may have moved since it was listed.
  const why = whatNow({ deletedAt: plan.deletedAt, ...record }, await readGuestDayFacts(tx, planId), now);
  if (why === null) return NOBODY_WENT;
  if ("notes" in why) {
    await tx.update(planGuests).set(why.notes).where(eq(planGuests.configurationId, planId));
    return NOBODY_WENT;
  }
  const went = await takeGuests(tx, planId);
  if (wentIn(went) === 0) return went;
  await countRemoval(tx, [planId]);
  await tx.insert(generalAuditLog).values({
    actorUserId: null,
    action: "retention.plan_guests_removed",
    targetType: "configuration",
    targetId: planId,
    summary: why.reason === "deleted" ? "Guests' names and needs removed from a plan that was deleted" : "Guests' names and needs removed from a plan on their day",
    metadata: { ...went, ...why },
  });
  return went;
}

/** The failed plan in the audit log, written after its rollback and outside it. A row that cannot be written either is no second failure. */
async function recordFailure(db: Database, planId: string, sqlState: string): Promise<void> {
  try {
    await db.insert(generalAuditLog).values({
      actorUserId: null,
      action: "retention.plan_guests_failed",
      targetType: "configuration",
      targetId: planId,
      summary: "Guests' names and needs could not be removed from a plan on their day; the next pass tries again",
      metadata: { sqlState },
    });
  } catch {
    // Counted already; nothing more to do here.
  }
}

/** Takes away the guests of every plan whose day has come, and of every plan that was deleted, or counts them on a dry run. */
export async function removeLapsedPlanGuests(db: Database, options: PlanGuestRetentionOptions = {}): Promise<PlanGuestPass> {
  const now = options.now ?? new Date();
  const dryRun = options.dryRun ?? false;
  const lockTimeoutMs = options.lockTimeoutMs ?? RETENTION_LOCK_TIMEOUT_MS;
  let due: Awaited<ReturnType<typeof plansDue>>;
  try {
    due = await plansDue(db, now);
  } catch (error) {
    throw new PlanGuestRetentionError(error);
  }
  let plans = 0;
  let guests = 0;
  const failedStates: string[] = [];
  for (const { id: planId, goes } of due) {
    if (dryRun && !goes) continue;
    try {
      const went = wentIn(await db.transaction((tx) => removeDue(tx, planId, now, dryRun, lockTimeoutMs)));
      guests += went;
      if (went > 0) plans += 1;
    } catch (error) {
      const sqlState = sqlStateOf(error) ?? "unknown";
      failedStates.push(sqlState);
      if (!dryRun) await recordFailure(db, planId, sqlState);
    }
  }
  return { dryRun, plans, guests, failed: failedStates.length, failedStates };
}
