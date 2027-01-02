import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import {
  EARLIER_PAY_TO_READ, EarlierPayToSchema, FORMER_COLLEAGUE, PAY_TO_CHANGED, VenuePayToSchema, resolveRotaTimeZone, rotaLocalDate,
  type ClientPayTo, type EarlierPayTo, type ScheduleStanding, type VenuePayTo,
} from "@omnitwin/types";
import { generalAuditLog, users, venuePayTo, venuePayToRevisions, venues } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { canSetPayTo } from "../utils/query.js";
import { userDisplayName } from "../utils/user-display-name.js";
import { formatVenueMoment } from "../utils/venue-day.js";
import { notifyVenueRoles } from "./commercial-notifications.js";
import { PAY_TO_AUDIT_ACTION, PAY_TO_SETTINGS_PATH, PAY_TO_TOLD_ROLES, type PayToChange } from "./pay-to-told.js";

// ---------------------------------------------------------------------------
// Where a venue's clients pay by bank transfer (T-NNN): the one reader and the
// one writer of "venue_pay_to", and of the record of what stood there before.
// Money that goes to a wrong account cannot be fetched back, so:
//
//   - only the venue's administrators change it, by the role they have at the
//     press: whatever their page or their sign-in said earlier, it is read
//     again here and held until the change is stored;
//   - a notice of each change to the administrators and managers is written in
//     the same transaction: a change without one is not made. The open pages are
//     told of it, and an email sent, once it is stored (pay-to-told.ts);
//   - what stood from each change on is kept in the same transaction, in a table
//     whose rows nobody changes ("venue_pay_to_revisions"), for the venue's
//     administrators;
//   - the numbers are in the two tables and in the answers of those who may read
//     them, and nowhere else: no notice, email or audit log has them.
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

/** What stood before the details that stand now, from when to when: the newest, and whether there are older ones. */
export async function readEarlierPayTo(db: Reader, venueId: string): Promise<EarlierPayTo> {
  const rows = await db.select({ row: venuePayToRevisions, name: userDisplayName }).from(venuePayToRevisions)
    .leftJoin(users, eq(users.id, venuePayToRevisions.changedBy))
    .where(eq(venuePayToRevisions.venueId, venueId))
    .orderBy(desc(venuePayToRevisions.revision))
    // The newest row is what stands now; each other one stood until the one after it.
    .limit(EARLIER_PAY_TO_READ + 2);
  const earlier = rows.flatMap(({ row, name }, at) => {
    const after = rows[at - 1]?.row;
    return after === undefined ? [] : [{
      revision: row.revision, payTo: detailsOf(row), from: row.changedAt.toISOString(), until: after.changedAt.toISOString(), changedBy: name ?? FORMER_COLLEAGUE,
    }];
  });
  return EarlierPayToSchema.parse({ earlier: earlier.slice(0, EARLIER_PAY_TO_READ), more: earlier.length > EARLIER_PAY_TO_READ });
}

/**
 * Where a client pays what is still due, for the answer on their link: no key
 * at all unless the venue has said, it is neither removed nor a test venue, the
 * event is going ahead and something of the agreed payments is not on record yet. `schedule`
 * is there only where the proposal reads as accepted with payments agreed
 * (scheduleOnPages). With them goes the day since when they have been there: a
 * page that is opened anew has nothing to compare them with, and whoever paid
 * into another account before that day is told by it to ask.
 */
export async function payToForClient(db: Reader, venueId: string, schedule: ScheduleStanding | undefined, timeZone: string): Promise<{ readonly payTo?: ClientPayTo; readonly payToSince?: string }> {
  if (schedule === undefined || !schedule.goingAhead || schedule.heldMinor >= schedule.totalMinor) return {};
  const [row] = await db.select({ accountName: venuePayTo.accountName, sortCode: venuePayTo.sortCode, accountNumber: venuePayTo.accountNumber, since: venuePayTo.updatedAt }).from(venuePayTo)
    .innerJoin(venues, eq(venues.id, venuePayTo.venueId))
    .where(and(eq(venuePayTo.venueId, venueId), isNull(venues.deletedAt), isNull(venues.testMailTo), isNotNull(venuePayTo.sortCode)))
    .limit(1);
  const payTo = row === undefined ? null : detailsOf(row);
  return row === undefined || payTo === null ? {} : { payTo, payToSince: rotaLocalDate(row.since.getTime(), timeZone) };
}

export type PayToSaved =
  /** `change` is what is now to be told (tellPayToChange); null where nothing was stored. */
  | { readonly kind: "saved"; readonly standing: VenuePayTo; readonly change: PayToChange | null }
  | { readonly kind: "not_theirs" }
  | { readonly kind: "changed"; readonly body: { readonly error: string; readonly code: string; readonly details: VenuePayTo } };

/** What became of them, as the notice, the email and the audit log say it. */
function whatHappened(before: Row, after: Row): PayToChange["became"] {
  if (after.sortCode === null) return "taken away";
  return before.sortCode === null ? "given" : "changed";
}

/**
 * Saves all three details, or takes them away, begun from the revision the page
 * showed. Details that somebody changed since are left as they stand and said,
 * unless they say the same already: a save sent again after its answer was lost
 * is answered as saved, and told once. The answer has what is to be told once
 * this is stored.
 */
export async function savePayTo(db: Database, input: Row & { readonly venueId: string; readonly revision: number; readonly by: string }): Promise<PayToSaved> {
  const { venueId, revision, by } = input;
  const sent: Row = { accountName: input.accountName, sortCode: input.sortCode, accountNumber: input.accountNumber };
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(venuePayTo).where(eq(venuePayTo.venueId, venueId)).for("update");
    // Read once the row is theirs to change, and held: a role taken away meanwhile counts, and none is taken away before this is stored.
    const [person] = await tx.select({ role: users.role, venueId: users.venueId, name: userDisplayName, email: users.email }).from(users).where(eq(users.id, by)).for("share");
    if (person === undefined || !canSetPayTo(person, venueId)) return { kind: "not_theirs" };
    const before: Row = row ?? NONE;
    let storedAt: Date | undefined;
    let change: PayToChange | null = null;
    if (!same(before, sent) && (row?.revision ?? 0) === revision) {
      [storedAt] = (row === undefined
        // The first time. Two at once: the second meets the first's row and changes nothing.
        ? await tx.insert(venuePayTo).values({ venueId, ...sent, updatedBy: by }).onConflictDoNothing({ target: venuePayTo.venueId }).returning({ at: venuePayTo.updatedAt })
        : await tx.update(venuePayTo).set({ ...sent, updatedBy: by, updatedAt: sql`now()`, revision: revision + 1 }).where(eq(venuePayTo.venueId, venueId)).returning({ at: venuePayTo.updatedAt })
      ).map(({ at }) => at);
    }
    if (storedAt !== undefined) {
      const became = whatHappened(before, sent);
      // The same moment as the row above: both are this transaction's now().
      await tx.insert(venuePayToRevisions).values({ venueId, revision: revision + 1, ...sent, changedBy: by });
      const [venue] = await tx.select({ name: venues.name, timeZone: venues.timezone, testMailTo: venues.testMailTo }).from(venues).where(eq(venues.id, venueId)).limit(1);
      const when = formatVenueMoment(storedAt, resolveRotaTimeZone(venue?.timeZone));
      const title = `The venue's bank details were ${became}`;
      const ids = await notifyVenueRoles(tx, {
        venueId,
        audienceRoles: PAY_TO_TOLD_ROLES,
        title,
        body: `The venue's bank details for its clients were ${became} by ${person.name ?? FORMER_COLLEAGUE} (${person.email}) at ${when}. `
          + (became === "taken away" ? "Clients read none now. Open Venue settings and see that this is right." : "Open Venue settings and compare the account with a bank statement."),
        severity: "urgent",
        actionPath: PAY_TO_SETTINGS_PATH,
      });
      // A test venue takes no money: nobody is sent an email about where it goes.
      const to = venue === undefined || venue.testMailTo !== null ? []
        : await tx.select({ id: users.id, name: userDisplayName, email: users.email }).from(users)
          .where(and(eq(users.venueId, venueId), inArray(users.role, [...PAY_TO_TOLD_ROLES]))).orderBy(users.name, users.id);
      await tx.insert(generalAuditLog).values({
        actorUserId: by,
        action: PAY_TO_AUDIT_ACTION,
        targetType: "venue",
        targetId: venueId,
        summary: `The venue's bank details for its clients were ${became}.`,
        metadata: { venueId, became, revision: revision + 1, emailTo: to.map(({ id }) => id) },
      });
      change = { venueId, venueName: venue?.name ?? "", revision: revision + 1, became, by: { id: by, name: person.name, email: person.email }, when, notice: { ids, title }, to };
    }
    // Read again: a first save that met another's row may still have met its own details.
    const standing = await readPayTo(tx, venueId);
    if (storedAt !== undefined || same(standing.payTo ?? NONE, sent)) return { kind: "saved", standing, change };
    return {
      kind: "changed",
      body: { error: "The bank details were changed after this page read them. Nothing was saved.", code: PAY_TO_CHANGED, details: standing },
    };
  });
}
