import { and, desc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { agreementStands, type DeskAgreement } from "@omnitwin/types";
import { proposalContractVersions, proposals, venueContractTerms, venues } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { acceptedWithoutQuote } from "./accepted-quote.js";
import { signaturesOn, signedDay, standingOn } from "./contract-signatures.js";

// ---------------------------------------------------------------------------
// Where the agreement of each accepted proposal stands (T-1115), for its row on
// the Proposals desk, the desk's count of those not signed, and the panel of
// one proposal. One rule for all three (agreementStands), so that the first
// screen, the chip, the row and the panel never disagree. Where the client
// accepted a version with no price, nothing is said of an agreement or counted
// until a colleague prepares one.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;
type AcceptedProposal = Pick<typeof proposals.$inferSelect, "id" | "venueId" | "sentVersion">;

/** By proposal, for proposals their clients accepted. */
export async function agreementsOf(db: Reader, accepted: readonly AcceptedProposal[]): Promise<ReadonlyMap<string, DeskAgreement>> {
  if (accepted.length === 0) return new Map();
  // Without the documents: a desk's worth of them is megabytes, and only the client's address is asked of one.
  const versions = await db.select({
    id: proposalContractVersions.id,
    proposalId: proposalContractVersions.proposalId,
    version: proposalContractVersions.version,
    proposalVersion: proposalContractVersions.proposalVersion,
    clientEmail: sql<string | null>`${proposalContractVersions.document} -> 'client' ->> 'email'`,
  }).from(proposalContractVersions)
    .where(inArray(proposalContractVersions.proposalId, accepted.map(({ id }) => id)))
    .orderBy(desc(proposalContractVersions.version));
  const latestOf = new Map<string, (typeof versions)[number]>();
  for (const version of versions) if (!latestOf.has(version.proposalId)) latestOf.set(version.proposalId, version);
  const signatures = await signaturesOn(db, [...latestOf.values()].map(({ id }) => id));
  const venueIds = [...new Set(accepted.map(({ venueId }) => venueId))];
  const venueRows = await db.select({ id: venues.id, timeZone: venues.timezone, terms: venueContractTerms.terms }).from(venues)
    .leftJoin(venueContractTerms, eq(venueContractTerms.venueId, venues.id))
    .where(inArray(venues.id, venueIds));
  const venueOf = new Map(venueRows.map((venue) => [venue.id, venue]));
  // Only where none is prepared for what was accepted does it matter whether there was a price to agree on.
  const forAccepted = (proposal: AcceptedProposal): boolean => latestOf.get(proposal.id)?.proposalVersion === proposal.sentVersion;
  const unpriced = new Set(await acceptedWithoutQuote(db, accepted.filter((proposal) => !forAccepted(proposal)).map(({ id }) => id)));

  return new Map(accepted.map((proposal): readonly [string, DeskAgreement] => {
    const venue = venueOf.get(proposal.venueId);
    if (venue === undefined) throw new Error("a proposal's venue is not there");
    const latest = latestOf.get(proposal.id);
    const signature = latest === undefined ? null : standingOn(signatures, latest.id);
    return [proposal.id, agreementStands({
      priced: !unpriced.has(proposal.id),
      termsKept: venue.terms !== null,
      latest: latest === undefined ? null : { version: latest.version, forAcceptedVersion: forAccepted(proposal), onLink: latest.clientEmail !== null },
      signature: signature === null ? null : {
        signerName: signature.row.signerName, signedOn: signedDay(signature, venue.timeZone), how: signature.byHand?.how ?? null,
      },
    })];
  }));
}

/** Of the proposals in scope, the accepted ones: only they have an agreement to speak of. */
export async function acceptedAgreements(db: Reader, scope: SQL | undefined): Promise<ReadonlyMap<string, DeskAgreement>> {
  return agreementsOf(db, await db.select({ id: proposals.id, venueId: proposals.venueId, sentVersion: proposals.sentVersion }).from(proposals)
    .where(and(eq(proposals.status, "accepted"), isNull(proposals.deletedAt), scope)));
}
