import { and, eq, sql } from "drizzle-orm";
import { FORMER_COLLEAGUE, type NumbersToldStanding, type SaveNumbersTold } from "@omnitwin/types";
import { users, venueNumbersTold, venues } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { userDisplayName } from "../utils/user-display-name.js";

// ---------------------------------------------------------------------------
// The departments a venue tells its events' guest numbers (T-1160): the one
// reader and the one writer of "venue_numbers_told". An event asks about the
// departments that stand here now; what each of them knew stays with the event
// (services/numbers-seen.ts), whatever happens to the list.
//
// No department is made up for any venue: no row, or an empty list, is a venue
// that asks the floor alone. Emptied, the row stays with its counter, so a page
// opened before cannot put an older list back unasked.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;

/** The venue's departments in its own order; none while it has named nobody. */
export async function departmentsToTell(db: Reader, venueId: string): Promise<readonly string[]> {
  const [row] = await db.select({ departments: venueNumbersTold.departments }).from(venueNumbersTold).where(eq(venueNumbersTold.venueId, venueId)).limit(1);
  return row?.departments ?? [];
}

/** The list with who changed it last and when. */
export async function readNumbersTold(db: Reader, venueId: string): Promise<NumbersToldStanding> {
  const [found] = await db.select({ row: venueNumbersTold, name: userDisplayName }).from(venues)
    .innerJoin(venueNumbersTold, eq(venueNumbersTold.venueId, venues.id))
    .leftJoin(users, eq(users.id, venueNumbersTold.changedBy))
    .where(eq(venues.id, venueId))
    .limit(1);
  if (found === undefined) return { rule: null, revision: 0, changedBy: null, changedAt: null };
  const { departments, revision, changedAt } = found.row;
  return {
    rule: departments.length === 0 ? null : { departments: [...departments] },
    revision,
    changedBy: found.name ?? FORMER_COLLEAGUE,
    changedAt: changedAt.toISOString(),
  };
}

/**
 * Names the departments, or takes them all off, over the revision the page
 * showed. A list changed since is left as it stands, and `saved` is false: the
 * caller shows it.
 */
export async function saveNumbersTold(
  db: Database,
  input: { readonly venueId: string; readonly changedBy: string; readonly sent: SaveNumbersTold },
): Promise<{ readonly saved: boolean; readonly standing: NumbersToldStanding }> {
  const { venueId, changedBy, sent } = input;
  return db.transaction(async (tx) => {
    const values = { departments: sent.rule?.departments ?? [], changedBy };
    // Taking off what was never named leaves nothing to write.
    const written = sent.seen === 0
      ? sent.rule === null ? [] : await tx.insert(venueNumbersTold).values({ venueId, revision: 1, ...values }).onConflictDoNothing().returning({ venueId: venueNumbersTold.venueId })
      : await tx.update(venueNumbersTold)
        .set({ ...values, revision: sent.seen + 1, changedAt: sql`clock_timestamp()` })
        .where(and(eq(venueNumbersTold.venueId, venueId), eq(venueNumbersTold.revision, sent.seen)))
        .returning({ venueId: venueNumbersTold.venueId });
    // Read on the same connection: the answer is the list as this save left it, or found it.
    const standing = await readNumbersTold(tx, venueId);
    return { saved: written.length > 0 || standing.revision === sent.seen, standing };
  });
}
