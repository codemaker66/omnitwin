import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  BILLING_DETAILS_CHANGED, FORMER_COLLEAGUE, PriceVatSchema, VAT_BASES, VenueBillingDetailsSchema, VenueVatSchema, rotaLocalDate,
  type PriceVat, type VatAnswer, type VenueBillingDetails, type VenueBillingValues, type VenueVat,
} from "@omnitwin/types";
import { generalAuditLog, users, venueBillingDetails } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { userDisplayName } from "../utils/user-display-name.js";

// ---------------------------------------------------------------------------
// Who the venue is on paper, and how its prices stand with VAT (T-1162): the one
// reader and the one writer of "venue_billing_details". A quote is written by
// the VAT answers (quote-money.ts); saving them changes none already written.
//
// Whoever writes something from these answers takes the row last, after the
// proposal and the enquiry, and holds it FOR SHARE. A save takes nothing else,
// so the two can only wait for each other, never for good.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;
type Row = typeof venueBillingDetails.$inferSelect;

const ON_PAPER = ["legalName", "billingAddress", "companyNumber", "billContact"] as const;
const OF_VAT = ["vatBasis", "vatNumber", "usualVatTreatment", "wholeBookingOccasions"] as const;
type Kept = Pick<Row, (typeof ON_PAPER)[number] | (typeof OF_VAT)[number]>;

/** The columns that say this. */
function columnsOf({ vat, legalName, billingAddress, companyNumber, billContact }: VenueBillingValues): Kept {
  const registered = vat === null || vat.basis === "not_registered" ? null : vat;
  return {
    legalName, billingAddress, companyNumber, billContact,
    vatBasis: vat?.basis ?? null,
    vatNumber: registered?.number ?? null,
    usualVatTreatment: registered?.usualTreatment ?? null,
    wholeBookingOccasions: registered?.wholeBookingOccasions ?? [],
  };
}

const NOTHING_KEPT = columnsOf({ legalName: null, billingAddress: null, companyNumber: null, billContact: null, vat: null });

function same(fields: readonly (keyof Kept)[], one: Kept, other: Kept): boolean {
  return fields.every((field) => JSON.stringify(one[field]) === JSON.stringify(other[field]));
}

/** What a trace keeps of the VAT answers. Never the number, which can be one person's own. */
function traced({ vatBasis, usualVatTreatment, wholeBookingOccasions }: Kept): Record<string, unknown> {
  return { basis: vatBasis, usualTreatment: usualVatTreatment, wholeBookingOccasions };
}

/** The VAT answers of a row. Its CHECKs keep a registered venue's whole, and the schema holds them to the same. */
function vatOf(row: Pick<Row, (typeof OF_VAT)[number]>): VenueVat | null {
  return VenueVatSchema.nullable().parse(row.vatBasis === null ? null
    : { basis: row.vatBasis, number: row.vatNumber, usualTreatment: row.usualVatTreatment, wholeBookingOccasions: row.wholeBookingOccasions });
}

/** The details with who saved them last, and when. */
export async function readBillingDetails(db: Reader, venueId: string): Promise<VenueBillingDetails> {
  const [found] = await db.select({ row: venueBillingDetails, name: userDisplayName }).from(venueBillingDetails)
    .leftJoin(users, eq(users.id, venueBillingDetails.updatedBy))
    .where(eq(venueBillingDetails.venueId, venueId))
    .limit(1);
  if (found === undefined) {
    return { legalName: null, billingAddress: null, companyNumber: null, billContact: null, vat: null, revision: 0, updatedAt: null, updatedBy: null };
  }
  const { row } = found;
  return VenueBillingDetailsSchema.parse({
    ...row,
    vat: vatOf(row),
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: found.name ?? FORMER_COLLEAGUE,
  });
}

/** How the venue stands with VAT, held as it is until this transaction ends,
 *  and since when its prices are written this way; null while nobody has said,
 *  or where they never were written another way. */
export async function holdVenueVat(tx: Reader, venueId: string): Promise<{ readonly vat: VenueVat | null; readonly since: string | null }> {
  const [row] = await tx.select().from(venueBillingDetails).where(eq(venueBillingDetails.venueId, venueId)).for("share");
  return { vat: row === undefined ? null : vatOf(row), since: row?.vatBasisChangedAt?.toISOString() ?? null };
}

/** How the venue's prices stand with VAT, for its price list; null while nobody has said. */
export async function readPriceVat(db: Reader, venueId: string): Promise<PriceVat | null> {
  const [row] = await db.select({
    basis: venueBillingDetails.vatBasis, usualTreatment: venueBillingDetails.usualVatTreatment, wholeBookingOccasions: venueBillingDetails.wholeBookingOccasions,
  }).from(venueBillingDetails).where(eq(venueBillingDetails.venueId, venueId)).limit(1);
  return row === undefined || row.basis === null ? null : PriceVatSchema.parse(row);
}

/** The trace that a save leaves of a changed VAT answer. */
const VAT_CHANGED = { action: "venue_billing.vat_changed", targetType: "venue" } as const;
/** What of it says whether the venue was registered from then on. */
const VatTraceSchema = z.object({ to: z.object({ basis: z.enum(VAT_BASES).nullable() }) });

/**
 * Since when the venue is registered for VAT, and since when it was not: each
 * answer it gave, by the day on which it was written down here, the oldest
 * first. An answer taken back to "nobody has said" says neither.
 */
export async function readVatAnswers(db: Reader, venueId: string, timeZone: string): Promise<readonly VatAnswer[]> {
  const traces = await db.select({ at: generalAuditLog.createdAt, metadata: generalAuditLog.metadata }).from(generalAuditLog)
    .where(and(eq(generalAuditLog.action, VAT_CHANGED.action), eq(generalAuditLog.targetType, VAT_CHANGED.targetType), eq(generalAuditLog.targetId, venueId)))
    .orderBy(asc(generalAuditLog.createdAt));
  return traces.flatMap(({ at, metadata }) => {
    const { basis } = VatTraceSchema.parse(metadata).to;
    return basis === null ? [] : [{ on: rotaLocalDate(at.getTime(), timeZone), registered: basis !== "not_registered" }];
  });
}

export type BillingSaved =
  | { readonly kind: "saved"; readonly details: VenueBillingDetails }
  | { readonly kind: "changed"; readonly body: { readonly error: string; readonly code: string; readonly details: VenueBillingDetails } };

/**
 * Saves the details the page sent, begun from the revision it showed. Details
 * that were changed since are left as they stand and said, unless they say the
 * same already: a save sent again after its answer was lost is answered as
 * saved, and counted once. A save that changes a VAT answer leaves a trace of
 * it: who, when, from what to what.
 */
export async function saveBillingDetails(
  db: Database,
  input: { readonly venueId: string; readonly values: VenueBillingValues; readonly revision: number; readonly by: string },
): Promise<BillingSaved> {
  const { venueId, revision, by } = input;
  const next = columnsOf(input.values);
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(venueBillingDetails).where(eq(venueBillingDetails.venueId, venueId)).for("update");
    const before = row ?? NOTHING_KEPT;
    const said = same([...ON_PAPER, ...OF_VAT], before, next);
    let written = false;
    if (!said && row === undefined && revision === 0) {
      // The first save. Two at once: the second meets the first's row and changes nothing.
      written = (await tx.insert(venueBillingDetails).values({ venueId, ...next, updatedBy: by })
        .onConflictDoNothing({ target: venueBillingDetails.venueId }).returning({ venueId: venueBillingDetails.venueId })).length > 0;
    } else if (!said && row?.revision === revision) {
      // An answer that comes back after it was taken back counts from its return.
      const turned = row.vatBasis !== next.vatBasis && (row.vatBasis !== null || row.vatBasisChangedAt !== null);
      await tx.update(venueBillingDetails)
        .set({ ...next, updatedBy: by, updatedAt: sql`now()`, revision: revision + 1, ...(turned ? { vatBasisChangedAt: sql`now()` } : {}) })
        .where(eq(venueBillingDetails.venueId, venueId));
      written = true;
    }
    if (written && !same(OF_VAT, before, next)) {
      await tx.insert(generalAuditLog).values({
        actorUserId: by,
        ...VAT_CHANGED,
        targetId: venueId,
        summary: "Changed how the venue's prices stand with VAT.",
        metadata: { venueId, from: traced(before), to: traced(next), numberChanged: before.vatNumber !== next.vatNumber },
      });
    }
    const details = await readBillingDetails(tx, venueId);
    // Read again: a first save that met another's row may still have met its own words.
    if (written || same([...ON_PAPER, ...OF_VAT], columnsOf(details), next)) return { kind: "saved", details };
    return {
      kind: "changed",
      body: { error: "These details were changed after this page read them. Nothing was saved.", code: BILLING_DETAILS_CHANGED, details },
    };
  });
}
