import { and, eq, isNull, sql, type SQL } from "drizzle-orm";
import { proposalStatusHistory, proposals } from "../db/schema.js";
import type { Database } from "../db/client.js";
import type { JwtUser } from "../middleware/auth.js";
import { isVenueCommercialMember } from "../utils/query.js";
import { readsAsAccepted } from "./deposits.js";
import { enquiryAnsweredByProposal, stampFirstResponse } from "./enquiry-funnel.js";
import { ensureProposalEvent, isSentProposalStatus } from "./proposal-event.js";

// ---------------------------------------------------------------------------
// A proposal sent to its client, as it is recorded: by a link made on the desk
// (POST /proposals/:id/share-token), or by a letter the email service has taken
// (services/proposal-emails.ts). Both write the same facts through the one
// function below, inside a transaction that holds the proposal's row.
// ---------------------------------------------------------------------------

export type ProposalRecord = typeof proposals.$inferSelect;
export type ProposalTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
/** Whoever a send is recorded as: what the record needs to know of them. */
export type Sender = Pick<JwtUser, "id" | "email" | "role" | "venueId">;

/**
 * The proposal's row, held until the transaction ends. Every move of a
 * proposal's status takes it first and compares it with the status the
 * request read, so an answer or a move that committed in between is never
 * written over: a client accepting while the team withdraws, or two presses
 * of Accept at once.
 */
export async function holdProposal(tx: ProposalTransaction, id: string): Promise<ProposalRecord | undefined> {
  const [row] = await tx.select().from(proposals)
    .where(and(eq(proposals.id, id), isNull(proposals.deletedAt)))
    .for("update");
  return row;
}

/** The version a client's link shows: the one last sent. A version saved
 *  since is the team's draft until it is sent. A proposal answered before
 *  any version was saved was shown none. */
export function sentVersionOf(proposal: Pick<ProposalRecord, "sentVersion" | "currentVersion" | "status">): number | null {
  if (proposal.sentVersion !== null) return proposal.sentVersion;
  return proposal.status === "sent" && proposal.currentVersion >= 1 ? proposal.currentVersion : null;
}

/** The statuses a client's link opens at. */
export const CLIENT_VISIBLE_STATUSES: readonly string[] = [
  "sent",
  "changes_requested",
  "accepted",
  "declined",
  "expired",
];

/**
 * The status a client's link presents. An accepted proposal the team has
 * since archived still reads as accepted: the client accepted it, and the
 * archive is the venue's own filing. Anything else not visible to a client
 * resolves to nothing.
 */
export async function presentedStatus(db: Pick<Database, "select">, proposal: Pick<ProposalRecord, "id" | "status">): Promise<string | null> {
  if (CLIENT_VISIBLE_STATUSES.includes(proposal.status)) return proposal.status;
  return await readsAsAccepted(db, proposal) ? "accepted" : null;
}

/** Whether a version can be sent to the client now: it has not been answered for good, and nobody has taken it back. */
export function isOpenToSend(status: string): boolean {
  return status === "draft" || status === "sent" || status === "changes_requested";
}

/**
 * A proposal sent is a reply Venviewer itself sends: the first reply to the
 * enquiry it answers, unless an earlier one is recorded (migration 0100). Run
 * inside the send's own transaction, by /transition, by a client link that
 * sends it (release audit proposals-1) and by a letter that has gone. Another
 * venue's enquiry is never stamped (stampFirstResponse keeps to the proposal's
 * venue).
 */
export async function stampSendAsFirstReply(
  tx: ProposalTransaction, proposal: ProposalRecord, user: Pick<Sender, "id" | "role" | "venueId"> | null, at: Date | "now" = "now",
): Promise<void> {
  const enquiryId = await enquiryAnsweredByProposal(tx, proposal);
  if (enquiryId === null) return;
  await stampFirstResponse(tx, {
    enquiryId,
    venueId: proposal.venueId,
    at,
    // A Venviewer operator who sends it for the venue is not its team.
    byUserId: user !== null && isVenueCommercialMember(user, proposal.venueId) ? user.id : null,
    channel: "proposal",
  });
}

/** A send that moved its proposal to "sent", for what is told of it once it is committed. */
export interface ProposalWentOut {
  /** As it reads once sent. */
  readonly proposal: ProposalRecord;
  readonly fromStatus: string;
  /** The version that was sent. */
  readonly version: number;
  /** Null once the account of whoever sent it has gone. */
  readonly by: Sender | null;
}

export interface ProposalSend {
  /** The version the client reads from now. */
  readonly version: number;
  readonly by: Sender | null;
  /** The history's line for it, when it moves the proposal to "sent". */
  readonly note: string;
  readonly now: Date | SQL;
  /** Given for a letter. */
  readonly letter?: {
    /** When it went: a letter is a send each time one goes, and a new link for a version already shown is not. */
    readonly wentAt: Date | "now";
    /** The client asked for changes since it was pressed: the proposal stays so. */
    readonly changesAskedSince: boolean;
    /** Told when its event could not be made: the letter has gone all the same, and is recorded. */
    readonly eventFailed: (error: unknown) => void;
  };
}

/**
 * Records a send on the proposal's held row: what the client's link shows from
 * now, the move to "sent" with its history, when it was sent, the first reply
 * to its enquiry, and its event. A proposal already answered, or taken back,
 * keeps showing what it did and stays as it is.
 */
export async function recordProposalSend(tx: ProposalTransaction, held: ProposalRecord, send: ProposalSend): Promise<ProposalRecord> {
  const { letter } = send;
  const open = isOpenToSend(held.status);
  const moves = (held.status === "draft" || held.status === "changes_requested") && letter?.changesAskedSince !== true;
  // Each send is stamped, so "sent 2 days ago" and "opened since" speak of the
  // latest one. A link made on a proposal already out sends a version saved since.
  const sends = open && (moves || letter !== undefined || sentVersionOf(held) !== send.version);
  const sentAt = letter === undefined || letter.wentAt === "now" ? send.now
    // Known only later: never back past a send recorded since.
    : sql`greatest(${proposals.sentAt}, ${letter.wentAt.toISOString()}::timestamptz)`;

  const [updated] = await tx.update(proposals)
    .set({
      updatedAt: send.now,
      ...(open ? { sentVersion: send.version } : {}),
      ...(moves ? { status: "sent" } : {}),
      ...(sends ? { sentAt } : {}),
    })
    .where(eq(proposals.id, held.id))
    .returning();
  if (updated === undefined) throw new Error("proposal update returned no row");

  if (moves) {
    await tx.insert(proposalStatusHistory).values({
      proposalId: held.id,
      fromStatus: held.status,
      toStatus: "sent",
      changedBy: send.by?.id ?? null,
      note: send.note,
    });
  }
  // The desk sends by link: a send here is the same reply /transition records (proposals-1).
  if (sends) await stampSendAsFirstReply(tx, updated, send.by, letter?.wentAt);
  // And it gives the proposal its event, as /transition does.
  if (!isSentProposalStatus(updated.status)) return updated;
  if (letter === undefined) {
    await ensureProposalEvent(tx, updated, send.by?.id ?? null);
    return updated;
  }
  try {
    await tx.transaction((step) => ensureProposalEvent(step, updated, send.by?.id ?? null));
  } catch (error) {
    letter.eventFailed(error);
  }
  return updated;
}
