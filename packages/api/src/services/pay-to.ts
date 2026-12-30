import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { FORMER_COLLEAGUE, PAY_TO_CHANGED, VenuePayToSchema, resolveRotaTimeZone, type ClientPayTo, type ScheduleStanding, type VenuePayTo } from "@omnitwin/types";
import { generalAuditLog, users, venuePayTo, venues } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { canSetPayTo } from "../utils/query.js";
import { userDisplayName } from "../utils/user-display-name.js";
import { formatVenueMoment } from "../utils/venue-day.js";
import { notifyVenueRoles } from "./commercial-notifications.js";

// ---------------------------------------------------------------------------
// Where a venue's clients pay by bank transfer (T-NNN): the one reader and the
// one writer of "venue_pay_to". Money that goes to a wrong account cannot be
// fetched back, so:
//
//   - only the venue's administrators change it, by the role they have at the
//     press: whatever their page or their sign-in said earlier, it is read
//     again here and held until the change is stored;
//   - every administrator and manager is told of each change in the same
//     transaction: one that cannot be told is not made;
//   - the numbers are in the table and in the answers of those who may read
//     them, and nowhere else: neither the notice nor the audit log has them.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;

const NONE = { accountName: null, sortCode: null, accountNumber: null } as const;
type Row = Pick<typeof venuePayTo.$inferSelect, "accountName" | "sortCode" | "accountNumber">;

/** The details, whole; null for none. The table holds no part of them (venue_pay_to_whole_check). */
function detailsOf({ accountName, sortCode, accountNumber }: Row): ClientPayTo | null {
  return accountName === null || sortCode === null || accountNumber === null ? null : { accountName, sortCode, accountNumber };
}
const same = (one: Row, other: Row): boolean =>
  one.accountName === other.accountName && one.sortCode === other.sortCode && one.accountNumber === other.accountNumber;

/** The details with who changed them last, and when. */
export async function readPayTo(db: Reader, venueId: string): Promise<VenuePayTo> {
  const [found] = await db.select({ row: venuePayTo, name: userDisplayName, testMailTo: venues.testMailTo }).from(venues)
    .leftJoin(venuePayTo, eq(venuePayTo.venueId, venues.id))
    .leftJoin(users, eq(users.id, venuePayTo.updatedBy))
    .where(eq(venues.id, venueId))
    .limit(1);
  const row = found?.row ?? null;
  return VenuePayToSchema.parse({
    payTo: row === null ? null : detailsOf(row),
    revision: row?.revision ?? 0,
    updatedAt: row?.updatedAt.toISOString() ?? null,
    updatedBy: row === null ? null : found?.name ?? FORMER_COLLEAGUE,
    testVenue: (found?.testMailTo ?? null) !== null,
  });
}

/**
 * Where a client pays what is still due, for the answer on their link: no key
 * at all unless the venue has said, it is no test venue, the event is going
 * ahead and something of the agreed payments is not on record yet. `schedule`
 * is there only where the proposal reads as accepted with payments agreed
 * (scheduleOnPages).
 */
export async function payToForClient(db: Reader, venueId: string, schedule: ScheduleStanding | undefined): Promise<{ readonly payTo?: ClientPayTo }> {
  if (schedule === undefined || !schedule.goingAhead || schedule.heldMinor >= schedule.totalMinor) return {};
  const [row] = await db.select({ accountName: venuePayTo.accountName, sortCode: venuePayTo.sortCode, accountNumber: venuePayTo.accountNumber }).from(venuePayTo)
    .innerJoin(venues, eq(venues.id, venuePayTo.venueId))
    .where(and(eq(venuePayTo.venueId, venueId), isNull(venues.testMailTo), isNotNull(venuePayTo.sortCode)))
    .limit(1);
  const payTo = row === undefined ? null : detailsOf(row);
  return payTo === null ? {} : { payTo };
}

export type PayToSaved =
  | { readonly kind: "saved"; readonly standing: VenuePayTo }
  | { readonly kind: "not_theirs" }
  | { readonly kind: "changed"; readonly body: { readonly error: string; readonly code: string; readonly details: VenuePayTo } };

/** What became of them, as the notice and the audit log say it. */
function whatHappened(before: Row, after: Row): "given" | "changed" | "taken away" {
  if (after.sortCode === null) return "taken away";
  return before.sortCode === null ? "given" : "changed";
}

/**
 * Saves all three details, or takes them away, begun from the revision the page
 * showed. Details that somebody changed since are left as they stand and said,
 * unless they say the same already: a save sent again after its answer was lost
 * is answered as saved, and told once.
 */
export async function savePayTo(db: Database, input: Row & { readonly venueId: string; readonly revision: number; readonly by: string }): Promise<PayToSaved> {
  const { venueId, revision, by } = input;
  const sent: Row = { accountName: input.accountName, sortCode: input.sortCode, accountNumber: input.accountNumber };
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(venuePayTo).where(eq(venuePayTo.venueId, venueId)).for("update");
    // Read once the row is theirs to change, and held: a role taken away meanwhile counts, and none is taken away before this is stored.
    const [person] = await tx.select({ role: users.role, venueId: users.venueId, name: userDisplayName }).from(users).where(eq(users.id, by)).for("share");
    if (person === undefined || !canSetPayTo(person, venueId)) return { kind: "not_theirs" };
    const before: Row = row ?? NONE;
    let storedAt: Date | undefined;
    if (!same(before, sent) && (row?.revision ?? 0) === revision) {
      [storedAt] = (row === undefined
        // The first time. Two at once: the second meets the first's row and changes nothing.
        ? await tx.insert(venuePayTo).values({ venueId, ...sent, updatedBy: by }).onConflictDoNothing({ target: venuePayTo.venueId }).returning({ at: venuePayTo.updatedAt })
        : await tx.update(venuePayTo).set({ ...sent, updatedBy: by, updatedAt: sql`now()`, revision: revision + 1 }).where(eq(venuePayTo.venueId, venueId)).returning({ at: venuePayTo.updatedAt })
      ).map(({ at }) => at);
    }
    if (storedAt !== undefined) {
      const became = whatHappened(before, sent);
      const [venue] = await tx.select({ timeZone: venues.timezone }).from(venues).where(eq(venues.id, venueId)).limit(1);
      const name = person.name ?? FORMER_COLLEAGUE;
      await notifyVenueRoles(tx, {
        venueId,
        audienceRoles: ["admin", "manager"],
        title: `The venue's bank details were ${became}`,
        body: `The venue's bank details for its clients were ${became} by ${name} at ${formatVenueMoment(storedAt, resolveRotaTimeZone(venue?.timeZone))}.`
          + `${became === "taken away" ? " Clients read none now." : ""} If that was not meant, tell ${name} now. An administrator can put them right in Venue settings.`,
        severity: "urgent",
        actionPath: "/dashboard?view=settings#bank-transfers",
      });
      await tx.insert(generalAuditLog).values({
        actorUserId: by,
        action: "venue_pay_to.changed",
        targetType: "venue",
        targetId: venueId,
        summary: `The venue's bank details for its clients were ${became}.`,
        metadata: { venueId, became, revision: revision + 1 },
      });
    }
    // Read again: a first save that met another's row may still have met its own details.
    const standing = await readPayTo(tx, venueId);
    if (storedAt !== undefined || same(standing.payTo ?? NONE, sent)) return { kind: "saved", standing };
    return {
      kind: "changed",
      body: { error: "The bank details were changed after this page read them. Nothing was saved.", code: PAY_TO_CHANGED, details: standing },
    };
  });
}
