import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { generalAuditLog, proposalShareTokens, proposals } from "../db/schema.js";

// ---------------------------------------------------------------------------
// The links a proposal was sent by, and withdrawing one (T-1102).
//
// Whoever holds a link reads the proposal, answers it, signs its contract and
// pays its deposit, so one that went to the wrong address, or was passed on,
// can be withdrawn. That says nothing about the proposal: its status, what was
// sent and when, its deal, deposit, contract and what the client wrote stay as
// they are, and nothing is mailed. The right client is sent a new link.
//
// One link at a time, by its own id, never "the latest" or "all": a press that
// arrives late, or is sent again after a lost answer, must not take away a
// link made since.
// ---------------------------------------------------------------------------

/** What a withdrawal is recorded as, in the same transaction as it is made. */
const LINK_WITHDRAWAL = { action: "proposal_link.withdrawn", targetType: "proposal_share_token" } as const;

/** One link, as the venue's team is told of it: enough to tell it from another, never what opens it, nor its hash. */
export interface ProposalShareLink {
  readonly id: string;
  /** The first eight characters of what the link ends in. */
  readonly tokenPrefix: string;
  readonly createdAt: string;
  readonly lastViewedAt: string | null;
  readonly withdrawnAt: string | null;
}

const LINK_COLUMNS = {
  id: proposalShareTokens.id,
  tokenPrefix: proposalShareTokens.tokenPrefix,
  createdAt: proposalShareTokens.createdAt,
  lastViewedAt: proposalShareTokens.lastViewedAt,
  revokedAt: proposalShareTokens.revokedAt,
};

function shareLink(row: Pick<typeof proposalShareTokens.$inferSelect, keyof typeof LINK_COLUMNS>): ProposalShareLink {
  return {
    id: row.id,
    tokenPrefix: row.tokenPrefix,
    createdAt: row.createdAt.toISOString(),
    lastViewedAt: row.lastViewedAt?.toISOString() ?? null,
    withdrawnAt: row.revokedAt?.toISOString() ?? null,
  };
}

/** Every link of the proposal, the newest first, withdrawn ones too. None for one sent only with the older six-letter code. */
export async function proposalShareLinks(db: Pick<Database, "select">, proposalId: string): Promise<readonly ProposalShareLink[]> {
  const rows = await db.select(LINK_COLUMNS).from(proposalShareTokens)
    .where(eq(proposalShareTokens.proposalId, proposalId))
    .orderBy(desc(proposalShareTokens.createdAt), desc(proposalShareTokens.id));
  return rows.map(shareLink);
}

/**
 * Whether a link still opens its proposal, read again under the proposal's
 * hold: a client's answer, or a signature, that waited while the link was
 * withdrawn is refused instead of written after it. An erasure of the person
 * withdraws their links too, in the same transaction as it takes their words
 * (services/people-erasure.ts). "unknown" when the link's row is no longer
 * there.
 */
export async function shareLinkStanding(tx: Pick<Database, "select">, linkId: string): Promise<"open" | "withdrawn" | "unknown"> {
  const [link] = await tx.select({ revokedAt: proposalShareTokens.revokedAt }).from(proposalShareTokens)
    .where(eq(proposalShareTokens.id, linkId))
    .limit(1);
  if (link === undefined) return "unknown";
  return link.revokedAt === null ? "open" : "withdrawn";
}

/**
 * Whether what a client did through a link may still be told to the team: yes
 * while the link stands, and yes when it was the venue that withdrew it, since
 * a withdrawal says nothing about an answer already kept. No when an erasure of
 * the person revoked it, which leaves no such record.
 */
export async function answerMayBeTold(tx: Pick<Database, "select">, linkId: string): Promise<boolean> {
  const standing = await shareLinkStanding(tx, linkId);
  if (standing !== "withdrawn") return standing === "open";
  const [byTheVenue] = await tx.select({ id: generalAuditLog.id }).from(generalAuditLog)
    .where(and(
      eq(generalAuditLog.targetType, LINK_WITHDRAWAL.targetType),
      eq(generalAuditLog.targetId, linkId),
      eq(generalAuditLog.action, LINK_WITHDRAWAL.action),
    ))
    .limit(1);
  return byTheVenue !== undefined;
}

/**
 * Withdraws one link of a proposal, and answers it with how many of the
 * proposal's links are left. A link already withdrawn is answered with the
 * time that stands, and nothing more is recorded.
 */
export async function withdrawProposalShareLink(
  db: Database,
  press: { readonly proposalId: string; readonly linkId: string; readonly actorUserId: string },
): Promise<{ readonly link: ProposalShareLink; readonly linksLeft: number } | "no proposal" | "no link"> {
  return db.transaction(async (tx) => {
    // The proposal before its link, as a client's answer and a signature take
    // them: whichever holds it first is done before the other looks.
    const [held] = await tx.select({ id: proposals.id, venueId: proposals.venueId }).from(proposals)
      .where(and(eq(proposals.id, press.proposalId), isNull(proposals.deletedAt)))
      .for("update");
    if (held === undefined) return "no proposal" as const;

    const thisLink = and(eq(proposalShareTokens.id, press.linkId), eq(proposalShareTokens.proposalId, held.id));
    // Only while it stands: one withdrawn already, by an earlier press or by
    // an erasure in the same moment, keeps its time.
    const [withdrawn] = await tx.update(proposalShareTokens)
      .set({ revokedAt: new Date() })
      .where(and(thisLink, isNull(proposalShareTokens.revokedAt)))
      .returning(LINK_COLUMNS);
    if (withdrawn !== undefined) {
      await tx.insert(generalAuditLog).values({
        actorUserId: press.actorUserId,
        ...LINK_WITHDRAWAL,
        targetId: withdrawn.id,
        summary: "Client's link to a proposal withdrawn.",
        // No title and nobody's name.
        metadata: { venueId: held.venueId, proposalId: held.id, tokenPrefix: withdrawn.tokenPrefix },
      });
    }
    const [link] = withdrawn === undefined
      ? await tx.select(LINK_COLUMNS).from(proposalShareTokens).where(thisLink).limit(1)
      : [withdrawn];
    if (link === undefined) return "no link" as const;

    const [left] = await tx.select({ count: sql<number>`count(*)::int` }).from(proposalShareTokens)
      .where(and(eq(proposalShareTokens.proposalId, held.id), isNull(proposalShareTokens.revokedAt)));
    return { link: shareLink(link), linksLeft: left?.count ?? 0 };
  });
}
