import { and, eq, sql } from "drizzle-orm";
import {
  CONFIRM_FACTS,
  FORMER_COLLEAGUE,
  ruleNeeds,
  type ConfirmRule,
  type ConfirmRuleStanding,
  type SaveConfirmRule,
} from "@omnitwin/types";
import { users, venueConfirmRules } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { userDisplayName } from "../utils/user-display-name.js";

// ---------------------------------------------------------------------------
// A venue's rule for confirming a booking (T-1116): the one reader and the one
// writer of "venue_confirm_rules". What a booking has of it is read in
// booking-readiness.ts, and held to it in confirm-by-rule.ts.
//
// No rule is made up for any venue: no row, or a row that asks for nothing,
// is a venue without one. Turned off, the row stays with its counter, so a
// page opened before cannot turn an older rule back on unasked.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;
type RuleRow = typeof venueConfirmRules.$inferSelect;

/** What the row asks for; null when it asks for nothing, which is no rule. */
export function ruleOf(row: Pick<RuleRow, "needsAccepted" | "needsSigned" | "needsDeposit" | "allowsException">): ConfirmRule | null {
  const rule: ConfirmRule = {
    needsAccepted: row.needsAccepted, needsSigned: row.needsSigned, needsDeposit: row.needsDeposit, allowsException: row.allowsException,
  };
  return CONFIRM_FACTS.some((fact) => ruleNeeds(rule, fact)) ? rule : null;
}

/** The venue's rule as it stands, or null. For what only asks whether there is one. */
export async function confirmRuleOf(db: Reader, venueId: string): Promise<ConfirmRule | null> {
  const [row] = await db.select().from(venueConfirmRules).where(eq(venueConfirmRules.venueId, venueId)).limit(1);
  return row === undefined ? null : ruleOf(row);
}

/** The rule with who changed it last and when, for Venue settings. */
export async function readConfirmRule(db: Reader, venueId: string): Promise<ConfirmRuleStanding> {
  const [found] = await db.select({ row: venueConfirmRules, name: userDisplayName }).from(venueConfirmRules)
    .leftJoin(users, eq(users.id, venueConfirmRules.changedBy))
    .where(eq(venueConfirmRules.venueId, venueId))
    .limit(1);
  if (found === undefined) return { rule: null, revision: 0, changedBy: null, changedAt: null };
  return {
    rule: ruleOf(found.row),
    revision: found.row.revision,
    changedBy: found.name ?? FORMER_COLLEAGUE,
    changedAt: found.row.changedAt.toISOString(),
  };
}

const NOTHING_ASKED: ConfirmRule = { needsAccepted: false, needsSigned: false, needsDeposit: false, allowsException: false };

/**
 * Sets the rule, or turns it off, over the revision the page showed. A rule
 * changed since is left as it stands, and `saved` is false: the caller shows it.
 */
export async function saveConfirmRule(
  db: Database,
  input: { readonly venueId: string; readonly changedBy: string; readonly sent: SaveConfirmRule },
): Promise<{ readonly saved: boolean; readonly standing: ConfirmRuleStanding }> {
  const { venueId, changedBy, sent } = input;
  return db.transaction(async (tx) => {
    const values = { ...(sent.rule ?? NOTHING_ASKED), changedBy };
    // Turning off what was never set leaves nothing to write.
    const written = sent.seen === 0
      ? sent.rule === null ? [] : await tx.insert(venueConfirmRules).values({ venueId, revision: 1, ...values }).onConflictDoNothing().returning({ venueId: venueConfirmRules.venueId })
      : await tx.update(venueConfirmRules)
        .set({ ...values, revision: sent.seen + 1, changedAt: sql`clock_timestamp()` })
        .where(and(eq(venueConfirmRules.venueId, venueId), eq(venueConfirmRules.revision, sent.seen)))
        .returning({ venueId: venueConfirmRules.venueId });
    // Read on the same connection: the answer is the rule as this save left it, or found it.
    const standing = await readConfirmRule(tx, venueId);
    return { saved: written.length > 0 || standing.revision === sent.seen, standing };
  });
}
