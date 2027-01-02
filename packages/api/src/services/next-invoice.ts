import { and, eq, isNull } from "drizzle-orm";
import {
  ProposalInvoicesSchema, resolveRotaTimeZone, rotaLocalDate, sortCodeWords, workedOut, type InvoiceFrom, type NoPaper, type ProposalInvoices, type WorkedOut,
} from "@omnitwin/types";
import { proposals, venues } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { readBillTo } from "./bill-to.js";
import { readBillingDetails, readVatAnswers } from "./billing-details.js";
import { readsAsAccepted } from "./deposits.js";
import { readPayTo } from "./pay-to.js";
import { cardPaymentsOn } from "./payments/hand-payments.js";
import { moneyOnRecord } from "./payments/money-on-record.js";
import { recordedPayments } from "./payments/recorded-payments.js";
import { PROPOSAL_NOT_FOUND, agreementRefusal, type SignatureRefusal } from "./recorded-signatures.js";
import type { RequestActor } from "./requests.js";
import { acceptedAsItStands, acceptedBefore } from "./schedule-standing.js";

// ---------------------------------------------------------------------------
// The invoice for one of an accepted proposal's payments, worked out and not
// issued (T-NNN). Nothing is stored here, nothing gets a number, and nobody is
// told: the venue's own accounts make the invoice.
//
// Everything a paper is made of is read in one transaction that sees one moment
// (REPEATABLE READ): a payment, an address or bank details changed meanwhile
// are all of them on it, or none. What it comes to is nextInvoice's alone, in
// the shared types, and what the page shows is read back through its schema.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;
type ProposalRow = typeof proposals.$inferSelect;

/** Which payment's invoice is asked for, and the day somebody gave it where it has none of its own. */
export interface InvoiceAsked {
  readonly part: number;
  readonly dueOn: string | null;
}

/** The numbers are taken in the venue's own accounts, everywhere, until they can be taken here. */
const ELSEWHERE = { numbers: "not_started", startedOn: null, invoices: [] } as const;

/** The answer, or why this person gets none. Without `asked` nothing is worked out. */
export async function proposalInvoices(
  db: Database, { actor, proposalId, asked }: { readonly actor: RequestActor; readonly proposalId: string; readonly asked: InvoiceAsked | null },
): Promise<ProposalInvoices | SignatureRefusal> {
  return db.transaction(async (tx) => {
    const [proposal] = await tx.select().from(proposals).where(and(eq(proposals.id, proposalId), isNull(proposals.deletedAt))).limit(1);
    if (proposal === undefined) return PROPOSAL_NOT_FOUND;
    const refused = agreementRefusal(actor, proposal);
    if (refused !== null) return refused;
    return ProposalInvoicesSchema.parse({ ...ELSEWHERE, next: asked === null ? null : await worked(tx, proposal, asked) });
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

/** A reason of this API's own, beside those of the sums. */
const VERSION_UNREAD: NoPaper = {
  refusal: "VERSION_UNREAD", error: "The accepted version cannot be read here, so no invoice can be worked out from it. Make this invoice in your accounts.", details: {},
};

async function worked(tx: Reader, proposal: ProposalRow, { part, dueOn }: InvoiceAsked): Promise<WorkedOut | NoPaper> {
  const { venueId } = proposal;
  const [venue] = await tx.select({ timeZone: venues.timezone, testMailTo: venues.testMailTo }).from(venues).where(eq(venues.id, venueId)).limit(1);
  const timeZone = resolveRotaTimeZone(venue?.timeZone), test = (venue?.testMailTo ?? null) !== null;
  const accepted = await readsAsAccepted(tx, proposal) ? await acceptedAsItStands(tx, proposal.id) : null;
  if (accepted === "unread") return VERSION_UNREAD;
  const records = await recordedPayments(tx, [proposal.id]);
  const money = moneyOnRecord(records, await cardPaymentsOn(tx, proposal.id, records), timeZone);
  const { payTo } = await readPayTo(tx, venueId);
  const { billTo, clearedAt } = await readBillTo(tx, proposal.id);
  const from: InvoiceFrom = {
    test, today: rotaLocalDate(Date.now(), timeZone),
    accepted: accepted === null ? null : {
      version: accepted.version, title: accepted.payload.title.trim(), quote: accepted.payload.quote, schedule: accepted.payload.schedule, recordedOn: accepted.recordedOn,
    },
    event: { day: accepted?.eventDay ?? null, goingAhead: accepted?.goingAhead ?? true },
    happened: money.happened,
    venue: await readBillingDetails(tx, venueId),
    vatAnswers: await readVatAnswers(tx, venueId, timeZone),
    billTo,
    payTo: payTo === null ? null : { ...payTo, sortCode: sortCodeWords(payTo.sortCode) },
    dueOn, part,
  };
  return workedOut(from, {
    ...money, acceptedBefore: accepted === null ? [] : await acceptedBefore(tx, proposal), billToClearedOn: clearedAt === null ? null : rotaLocalDate(clearedAt.getTime(), timeZone),
  });
}
