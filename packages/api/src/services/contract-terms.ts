import { eq, sql } from "drizzle-orm";
import { CONTRACT_TERMS_CHANGED_SINCE_SEEN, FORMER_COLLEAGUE, colleagueName, type VenueContractTerms } from "@omnitwin/types";
import { users, venueContractTerms } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { userDisplayName } from "../utils/user-display-name.js";

// ---------------------------------------------------------------------------
// The venue's own terms, kept once (T-1115): what every agreement that prepares
// itself is prepared from (contracts.ts, prepareOnAcceptance), and what the
// form for a hand-prepared one begins with. Saving them changes no agreement
// that is on record.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;

/** The venue's terms, or null while it keeps none. */
export async function venueTerms(db: Reader, venueId: string): Promise<string | null> {
  const [row] = await db.select({ terms: venueContractTerms.terms }).from(venueContractTerms).where(eq(venueContractTerms.venueId, venueId)).limit(1);
  return row?.terms ?? null;
}

/** The terms with who saved them last, and when. */
export async function venueTermsView(db: Reader, venueId: string): Promise<VenueContractTerms> {
  const [row] = await db.select({
    terms: venueContractTerms.terms, revision: venueContractTerms.revision, updatedAt: venueContractTerms.updatedAt, name: userDisplayName,
  }).from(venueContractTerms)
    .leftJoin(users, eq(users.id, venueContractTerms.updatedBy))
    .where(eq(venueContractTerms.venueId, venueId))
    .limit(1);
  if (row === undefined) return { terms: null, revision: 0, updatedAt: null, updatedBy: null };
  return { terms: row.terms, revision: row.revision, updatedAt: row.updatedAt.toISOString(), updatedBy: colleagueName(row.name) ?? FORMER_COLLEAGUE };
}

export type TermsSaved =
  | { readonly kind: "saved"; readonly terms: VenueContractTerms }
  | { readonly kind: "changed"; readonly body: { readonly error: string; readonly code: string; readonly details: VenueContractTerms } };

/**
 * Saves the terms the page sent, begun from the revision it showed. One begun
 * from an earlier revision is refused with the terms as they stand, unless
 * they say the same already: a save sent again after its answer was lost is
 * answered as saved, and counted once.
 */
export async function saveVenueTerms(
  db: Database,
  input: { readonly venueId: string; readonly terms: string | null; readonly revision: number; readonly by: string },
): Promise<TermsSaved> {
  return db.transaction(async (tx) => {
    const saved = input.revision === 0
      // The first save. Two at once: the second meets the first's row and changes nothing.
      ? await tx.insert(venueContractTerms).values({ venueId: input.venueId, terms: input.terms, updatedBy: input.by })
        .onConflictDoNothing({ target: venueContractTerms.venueId }).returning({ revision: venueContractTerms.revision })
      : await tx.update(venueContractTerms)
        .set({ terms: input.terms, updatedBy: input.by, updatedAt: new Date(), revision: sql`${venueContractTerms.revision} + 1` })
        .where(sql`${venueContractTerms.venueId} = ${input.venueId} AND ${venueContractTerms.revision} = ${input.revision} AND ${venueContractTerms.terms} IS DISTINCT FROM ${input.terms}::text`)
        .returning({ revision: venueContractTerms.revision });
    const now = await venueTermsView(tx, input.venueId);
    if (saved.length > 0 || now.terms === input.terms) return { kind: "saved", terms: now };
    return {
      kind: "changed",
      body: {
        error: "The terms were changed after this page read them. Nothing was saved.",
        code: CONTRACT_TERMS_CHANGED_SINCE_SEEN,
        details: now,
      },
    };
  });
}
