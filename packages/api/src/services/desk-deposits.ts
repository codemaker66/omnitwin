import { and, desc, eq, inArray, isNull, type SQL } from "drizzle-orm";
import { depositDue, dueNow, paymentTotals, type DepositRequestView, type DeskDeposit } from "@omnitwin/types";
import { depositPayments, proposalDepositRequests, proposals } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { acceptedWithoutQuote } from "./accepted-quote.js";
import { requestView } from "./deposits.js";
import { movementOf, movementsOf, recordedPayments, type Recorded } from "./payments/recorded-payments.js";
import { agreedOn, cardHeldMinor, heldOnProposal, standingAt, type Agreed } from "./schedule-standing.js";

// ---------------------------------------------------------------------------
// Where the deposit of a proposal stands, for the row of each accepted one on
// the Proposals desk (T-943): the request that speaks for it, and what is on
// record against it; or, where the venue never asked for one here, what it has
// written down from this client at all. The one measure is the deposit's own
// (depositStandsAt, depositDue), so a row never disagrees with its panel, nor
// either with the venue's rule for confirming a booking (booking-readiness.ts).
//
// Where the accepted version agrees payments, the first of them is the deposit
// and the one measure, unless it is due after the event: its amount, and what
// is held of it however it came (schedule-standing.ts). A request is then only
// a way to pay it. What has gone wrong with one, or is still on its way, is
// said here all the same until the whole of it is held.
//
// Where the client accepted a version with no quote there is nothing to take a
// deposit from, as the panel says, so the desk says nothing of one and counts
// none, until the venue asks for it or writes a payment down.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;

/** A deposit as its row says it, and which record says so. */
export interface StandingDeposit {
  readonly desk: DeskDeposit;
  /** The request that speaks for it; null where the venue never asked for one here. */
  readonly requestId: string | null;
  /** The version of the proposal it was asked for; null where the venue never asked. */
  readonly proposalVersion: number | null;
  /** What Stripe took for it, less what has been given back there since. */
  readonly cardHeldMinor: number;
  /**
   * Where the accepted version agrees payments: the first of them, as the
   * measure, and whether what is held of it rests on Stripe's record. "none"
   * where none is agreed before the event and no request was made for one;
   * "unread" where this release cannot read what is agreed. Absent otherwise.
   */
  readonly agreed?: { readonly amountMinor: number; readonly heldMinor: number; readonly byCard: boolean } | "none" | "unread";
}

/** By proposal: only accepted ones have a deposit to speak of on the desk, and of those the ones with a quote, a request or money on record. */
export async function acceptedDeposits(db: Reader, scope: SQL | undefined): Promise<ReadonlyMap<string, DeskDeposit>> {
  const standing = new Map([...await standingDeposits(db, and(eq(proposals.status, "accepted"), scope))]
    .map(([id, { desk }]): readonly [string, DeskDeposit] => [id, desk]));
  const nothingYet = [...standing].flatMap(([id, { state, heldMinor }]) => (state === "not_asked" && heldMinor <= 0 ? [id] : []));
  for (const id of await acceptedWithoutQuote(db, nothingYet)) standing.delete(id);
  return standing;
}

/** The same of whichever proposals are asked for, one accepted without a quote among them, with the record each was read from. */
export async function standingDeposits(db: Reader, scope: SQL | undefined): Promise<ReadonlyMap<string, StandingDeposit>> {
  const asked = await db.select({ id: proposals.id, status: proposals.status }).from(proposals).where(and(isNull(proposals.deletedAt), scope));
  const ids = asked.map(({ id }) => id);
  if (ids.length === 0) return new Map();
  const requests = await db.select().from(proposalDepositRequests)
    .where(inArray(proposalDepositRequests.proposalId, ids))
    .orderBy(desc(proposalDepositRequests.createdAt), desc(proposalDepositRequests.id));
  const attempts = requests.length === 0 ? [] : await db.select().from(depositPayments)
    .where(inArray(depositPayments.depositRequestId, requests.map(({ id }) => id)))
    .orderBy(desc(depositPayments.createdAt));
  const records = await recordedPayments(db, ids);
  // Only an accepted version agrees anything; one filed with Archive since is still what the rule for confirming goes by.
  const agreements = await agreedOn(db, asked.filter(({ status }) => status === "accepted" || status === "archived").map(({ id }) => id));
  const now = Date.now();

  const requestsOf = groupBy(requests, (row) => row.proposalId);
  const attemptsOf = groupBy(attempts, (row) => row.depositRequestId);
  const recordsOf = groupBy(records, ({ row }) => row.proposalId);
  return new Map(ids.map((id): readonly [string, StandingDeposit] => {
    const mine = recordsOf.get(id) ?? [];
    const views = (requestsOf.get(id) ?? []).map((row) => requestView(row, attemptsOf.get(row.id) ?? [], movementsOf(mine, row.id)));
    return [id, standingDeposit(views, mine, agreements.get(id), now)];
  }));
}

/** Where one proposal's deposit stands, from its requests (the newest first), its records and what was agreed. */
export function standingDeposit(views: readonly DepositRequestView[], records: readonly Recorded[], agreed: Agreed | "unread" | undefined, now: number): StandingDeposit {
  // The request in force; else a withdrawn one the client had paid all the same.
  const speaks = views.find((view) => view.cancelledAt === null)
    ?? views.find((view) => view.state !== "cancelled" && view.state !== "requested");
  const asAsked = depositAsAsked(speaks, records);
  if (agreed === undefined) return asAsked;
  if (agreed === "unread") return { ...asAsked, agreed };
  const held = heldOnProposal(views, records);
  const { parts, heldMinor, goingAhead, depositFirst } = standingAt(agreed, held.heldMinor, now);
  const [first, ...others] = parts;
  if (first === undefined || !depositFirst) {
    const due = dueNow(parts);
    const { desk } = asAsked;
    return speaks === undefined
      ? { ...asAsked, desk: { ...desk, heldMinor, toCome: false, noneAgreed: true, ...(due === null ? {} : { dueSince: due }) }, agreed: "none" }
      : { ...asAsked, desk: { ...desk, toCome: goingAhead && desk.toCome, ...(due === null ? {} : { dueSince: due }) } };
  }
  const due = dueNow(others);
  const settling = speaks?.state === "processing" || speaks?.state === "mismatch" ? speaks : null;
  const paid = first.heldMinor === first.amountMinor;
  return {
    ...asAsked,
    desk: {
      ...(paid ? { state: "paid", amountMinor: first.amountMinor }
        : settling !== null ? { state: settling.state, amountMinor: settling.amountMinor }
        // An event that is off asks for nothing, so with nothing held there is no deposit to name.
        : !goingAhead && first.heldMinor === 0 ? { state: "not_asked", amountMinor: null }
        : { state: "requested", amountMinor: first.amountMinor }),
      heldMinor: first.heldMinor,
      currency: "GBP",
      toCome: goingAhead && !paid,
      ...(due === null ? {} : { dueSince: due }),
    },
    agreed: { amountMinor: first.amountMinor, heldMinor: first.heldMinor, byCard: held.heldMinor - held.byCardMinor < first.heldMinor },
  };
}

/** Where payments were not agreed: the request speaks, and with none, whatever was written down. */
function depositAsAsked(speaks: DepositRequestView | undefined, records: readonly Recorded[]): StandingDeposit {
  if (speaks === undefined) {
    const { heldMinor } = paymentTotals(records.map(movementOf));
    return { desk: { state: "not_asked", amountMinor: null, heldMinor, currency: "GBP", toCome: heldMinor <= 0 }, requestId: null, proposalVersion: null, cardHeldMinor: 0 };
  }
  const { heldMinor } = paymentTotals(movementsOf(records, speaks.id));
  return {
    desk: { state: speaks.state, amountMinor: speaks.amountMinor, heldMinor, currency: speaks.currency, toCome: depositDue(speaks) !== null },
    requestId: speaks.id,
    proposalVersion: speaks.proposalVersion,
    cardHeldMinor: cardHeldMinor(speaks.payments),
  };
}

function groupBy<T>(rows: readonly T[], keyOf: (row: T) => string): ReadonlyMap<string, readonly T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(keyOf(row));
    if (group === undefined) groups.set(keyOf(row), [row]);
    else group.push(row);
  }
  return groups;
}
