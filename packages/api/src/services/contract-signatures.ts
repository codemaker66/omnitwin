import { and, asc, eq, inArray } from "drizzle-orm";
import { rotaLocalDate, type ContractSignatureRecord, type SignedByHandWay } from "@omnitwin/types";
import {
  proposalContractSignatureNotes,
  proposalContractSignatureWithdrawals,
  proposalContractSignatures,
} from "../db/schema.js";
import type { Database } from "../db/client.js";

// ---------------------------------------------------------------------------
// Is it signed? The one place that reads "proposal_contract_signatures"
// (T-1115).
//
// An agreement can carry the client's own signature, given on their link, or
// one the venue wrote down, and a written-down one can be taken back. So a row
// in that table is not yet a signature that counts: whoever asks the table
// alone would call an agreement signed that nobody has signed. Everything that
// asks comes here: the refusal to archive (accepted-due.ts), the client's file
// (client-file.ts), the client's page and its Sign (routes/contracts.ts), the
// team's page, the Proposals desk and the venue's rule for confirming a booking
// (booking-readiness.ts). contract-signatures-reader.test.ts fails when another
// file names the table.
//
// The database holds that at most one stands on an agreement (migration 0128).
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;
type SignatureRow = typeof proposalContractSignatures.$inferSelect;
export type WithdrawalRow = typeof proposalContractSignatureWithdrawals.$inferSelect;
export type SignatureNoteRow = typeof proposalContractSignatureNotes.$inferSelect;

/** One signature as it was written, and what became of it. */
export interface KeptSignature {
  readonly row: SignatureRow;
  /** The way and the day of a recorded one; null on the client's own. */
  readonly byHand: { readonly how: SignedByHandWay; readonly signedOn: string; readonly recordedBy: string } | null;
  readonly note: SignatureNoteRow | null;
  /** What took it back; null while it stands. */
  readonly takenBackBy: WithdrawalRow | null;
}

function byHandOf(row: SignatureRow): KeptSignature["byHand"] {
  if (row.given === "link") return null;
  if (row.how === null || row.signedOn === null || row.recordedBy === null) throw new Error("a recorded signature has no way, no day or nobody who recorded it");
  return { how: row.how, signedOn: row.signedOn, recordedBy: row.recordedBy };
}

/** Every signature on these agreements, by contract version, in the order they were written. */
export async function signaturesOn(db: Reader, contractVersionIds: readonly string[]): Promise<readonly KeptSignature[]> {
  if (contractVersionIds.length === 0) return [];
  const rows = await db.select().from(proposalContractSignatures)
    .where(inArray(proposalContractSignatures.contractVersionId, [...contractVersionIds]))
    .orderBy(asc(proposalContractSignatures.signedAt), asc(proposalContractSignatures.id));
  const byHand = rows.filter((row) => row.given === "recorded").map((row) => row.id);
  const [withdrawals, notes] = byHand.length === 0 ? [[], []] : [
    await db.select().from(proposalContractSignatureWithdrawals).where(inArray(proposalContractSignatureWithdrawals.signatureId, byHand)),
    await db.select().from(proposalContractSignatureNotes).where(inArray(proposalContractSignatureNotes.signatureId, byHand)),
  ];
  return rows.map((row) => ({
    row,
    byHand: byHandOf(row),
    note: notes.find((note) => note.signatureId === row.id) ?? null,
    takenBackBy: withdrawals.find((withdrawal) => withdrawal.signatureId === row.id) ?? null,
  }));
}

/** Of those, the one that counts on this agreement: the one nobody has taken back. */
export function standingOn(kept: readonly KeptSignature[], contractVersionId: string): KeptSignature | null {
  return kept.find((signature) => signature.row.contractVersionId === contractVersionId && signature.takenBackBy === null) ?? null;
}

/** The signature that stands on one agreement, or null: is it signed? */
export async function standingSignature(db: Reader, contractVersionId: string): Promise<KeptSignature | null> {
  return standingOn(await signaturesOn(db, [contractVersionId]), contractVersionId);
}

/**
 * What a new signature on this agreement names as the one before it: null for
 * the first, else the last one taken back. The database refuses a signature
 * that leaves this out, and a second one after the same.
 */
export function followedOn(kept: readonly KeptSignature[], contractVersionId: string): string | null {
  const here = kept.filter(({ row }) => row.contractVersionId === contractVersionId);
  return here.find(({ row }) => !here.some((later) => later.row.followsId === row.id))?.row.id ?? null;
}

/** The day it was signed, on the venue's own calendar: as written down, or the day the client pressed Sign. */
export function signedDay(signature: KeptSignature, timeZone: string): string {
  return signature.byHand?.signedOn ?? rotaLocalDate(signature.row.signedAt.getTime(), timeZone);
}

/** The record a client's own signature keeps, as contracts.ts gives it; null for one the venue wrote down, which has none. */
export function linkSignatureRecord({ row }: KeptSignature): ContractSignatureRecord | null {
  if (row.signerEmail === null || row.consentStatement === null) return null;
  return {
    signerName: row.signerName,
    signerEmail: row.signerEmail,
    signedAt: row.signedAt.toISOString(),
    documentHash: row.documentHash,
    consentStatement: row.consentStatement,
    userAgent: row.userAgent,
    shareTokenPrefix: row.shareTokenPrefix,
  };
}

/** The signature one press wrote at a venue, whatever became of it. */
export async function signatureByPress(db: Reader, venueId: string, key: string): Promise<{ readonly signatureId: string; readonly contractVersionId: string } | null> {
  const [row] = await db.select({ signatureId: proposalContractSignatures.id, contractVersionId: proposalContractSignatures.contractVersionId })
    .from(proposalContractSignatures)
    .where(and(eq(proposalContractSignatures.venueId, venueId), eq(proposalContractSignatures.idempotencyKey, key)))
    .limit(1);
  return row ?? null;
}
