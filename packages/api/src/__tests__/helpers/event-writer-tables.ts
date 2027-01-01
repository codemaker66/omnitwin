import type { PgTable } from "drizzle-orm/pg-core";
import * as schema from "../../db/schema.js";

/**
 * The tables a record's event is decided from and written to
 * (services/event-links.ts, services/proposal-event.ts), for a suite that
 * builds only the tables its routes touch: what the record and its enquiry
 * reach (dates, deals, proposals, a floor plan's links, deposit requests,
 * payments and agreements), a deal with an open question of its own, and a
 * new event with its phases, on the venue's clock. With them what an accepted
 * proposal's agreement is prepared from and signed in (services/contracts.ts),
 * and the venue's rule for confirming a booking, which an acceptance looks up
 * once it is kept (services/ready-notice.ts).
 */
const EVENT_WRITER_TABLES: readonly PgTable[] = [
  schema.venues, schema.enquiries, schema.opportunities, schema.proposals, schema.bookings, schema.configurations,
  schema.events, schema.eventPhases, schema.eventConfigurationLinks, schema.proposalDepositRequests,
  schema.payments, schema.proposalContractVersions, schema.eventLinkReviews, schema.venueConfirmRules,
  schema.venueContractTerms, schema.proposalContractSignatures, schema.proposalContractSignatureWithdrawals, schema.proposalContractSignatureNotes,
];

/** A suite's own tables with those above, each once. */
export function withEventWriterTables(own: readonly PgTable[]): readonly PgTable[] {
  return [...new Set([...own, ...EVENT_WRITER_TABLES])];
}
