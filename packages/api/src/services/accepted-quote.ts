import { and, eq, inArray, or, sql } from "drizzle-orm";
import { ProposalVersionPayloadSchema } from "@omnitwin/types";
import { proposalVersions, proposals } from "../db/schema.js";
import type { Database } from "../db/client.js";

/**
 * Of these accepted proposals, the ones whose client accepted a version with
 * no price: no quote, or a quote of nought (a room plan they said yes to,
 * say). The version read is the one they were sent and accepted, never a draft
 * saved since. One whose version cannot be read is not among them, so what is
 * missing on it is still said to be missing. The deposit (desk-deposits.ts) and
 * the agreement (desk-agreements.ts, contracts.ts) both ask here.
 */
export async function acceptedWithoutQuote(db: Pick<Database, "select">, proposalIds: readonly string[]): Promise<readonly string[]> {
  if (proposalIds.length === 0) return [];
  // The database picks out the few it can be, so a desk's worth of quotes never leaves it; what each says is then read whole.
  const quote = sql`${proposalVersions.payload} -> 'quote'`;
  const versions = await db.select({ proposalId: proposals.id, payload: proposalVersions.payload }).from(proposals)
    .innerJoin(proposalVersions, and(eq(proposalVersions.proposalId, proposals.id), eq(proposalVersions.version, proposals.sentVersion)))
    .where(and(inArray(proposals.id, [...proposalIds]), or(sql`jsonb_typeof(${quote}) = 'null'`, sql`${quote} -> 'totalMinor' = '0'::jsonb`)));
  return versions.flatMap(({ proposalId, payload }) => {
    const read = ProposalVersionPayloadSchema.safeParse(payload);
    return read.success && (read.data.quote === null || read.data.quote.totalMinor === 0) ? [proposalId] : [];
  });
}
