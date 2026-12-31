import { and, eq, sql } from "drizzle-orm";
import { FORMER_COLLEAGUE, resolveRotaTimeZone, type HoldRule, type HoldRuleStanding, type SaveHoldRule } from "@omnitwin/types";
import { users, venueHoldRules, venues } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { userDisplayName } from "../utils/user-display-name.js";

// ---------------------------------------------------------------------------
// A venue's rule for a new hold (T-1157): the one reader and the one writer of
// "venue_hold_rules". It only fills a form in: placing, moving or extending a
// hold never reads it, so what a hold says is what somebody saw and sent.
//
// No rule is made up for any venue: no row, or a row whose values are empty, is
// a venue without one. Turned off, the row stays with its counter, so a page
// opened before cannot turn an older rule back on unasked.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;
type RuleRow = typeof venueHoldRules.$inferSelect;

/** What the row holds; null when it was turned off. The database keeps it whole or empty. */
function ruleOf({ decideDays, decideTime, nextStep, nextStepDaysBefore, fridayBefore }: RuleRow): HoldRule | null {
  if (decideDays === null || decideTime === null || nextStep === null || nextStepDaysBefore === null || fridayBefore === null) return null;
  return { decideDays, decideTime, nextStep, nextStepDaysBefore, fridayBefore };
}

/** The rule with who changed it last and when, and the clock its days are counted by. */
export async function readHoldRule(db: Reader, venueId: string): Promise<HoldRuleStanding> {
  const [found] = await db.select({ timeZone: venues.timezone, row: venueHoldRules, name: userDisplayName }).from(venues)
    .leftJoin(venueHoldRules, eq(venueHoldRules.venueId, venues.id))
    .leftJoin(users, eq(users.id, venueHoldRules.changedBy))
    .where(eq(venues.id, venueId))
    .limit(1);
  const timeZone = resolveRotaTimeZone(found?.timeZone);
  const row = found?.row ?? null;
  if (row === null) return { rule: null, revision: 0, changedBy: null, changedAt: null, timeZone };
  return {
    rule: ruleOf(row),
    revision: row.revision,
    changedBy: found?.name ?? FORMER_COLLEAGUE,
    changedAt: row.changedAt.toISOString(),
    timeZone,
  };
}

const TURNED_OFF = { decideDays: null, decideTime: null, nextStep: null, nextStepDaysBefore: null, fridayBefore: null } as const;

/**
 * Sets the rule, or turns it off, over the revision the page showed. A rule
 * changed since is left as it stands, and `saved` is false: the caller shows it.
 */
export async function saveHoldRule(
  db: Database,
  input: { readonly venueId: string; readonly changedBy: string; readonly sent: SaveHoldRule },
): Promise<{ readonly saved: boolean; readonly standing: HoldRuleStanding }> {
  const { venueId, changedBy, sent } = input;
  return db.transaction(async (tx) => {
    const values = { ...(sent.rule ?? TURNED_OFF), changedBy };
    // Turning off what was never set leaves nothing to write.
    const written = sent.seen === 0
      ? sent.rule === null ? [] : await tx.insert(venueHoldRules).values({ venueId, revision: 1, ...values }).onConflictDoNothing().returning({ venueId: venueHoldRules.venueId })
      : await tx.update(venueHoldRules)
        .set({ ...values, revision: sent.seen + 1, changedAt: sql`clock_timestamp()` })
        .where(and(eq(venueHoldRules.venueId, venueId), eq(venueHoldRules.revision, sent.seen)))
        .returning({ venueId: venueHoldRules.venueId });
    // Read on the same connection: the answer is the rule as this save left it, or found it.
    const standing = await readHoldRule(tx, venueId);
    return { saved: written.length > 0 || standing.revision === sent.seen, standing };
  });
}
