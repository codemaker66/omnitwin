import { and, eq, inArray, isNull } from "drizzle-orm";
import {
  FORMER_COLLEAGUE,
  SIGNATURE_ON_RECORD,
  colleagueName,
  rotaLocalDate,
  type ClientAgreementRecord,
  type ProposalAgreement,
  type RecordSignatureData,
  type RecordedSignature,
  type SignatureWritten,
  type SignedByHandWay,
  type WithdrawSignatureData,
} from "@omnitwin/types";
import {
  proposalContractSignatureNotes,
  proposalContractSignatureWithdrawals,
  proposalContractSignatures,
  proposalContractVersions,
  proposals,
  users,
  venues,
} from "../db/schema.js";
import type { Database } from "../db/client.js";
import { canManageCommercial } from "../utils/query.js";
import { userDisplayName } from "../utils/user-display-name.js";
import {
  followedOn,
  signatureByPress,
  signaturesOn,
  signedDay,
  standingOn,
  standingSignature,
  type KeptSignature,
} from "./contract-signatures.js";
import { venueTerms } from "./contract-terms.js";
import { contractClient, latestContractVersion, storedDocument } from "./contracts.js";
import { readsAsAccepted } from "./deposits.js";
import { agreementsOf } from "./desk-agreements.js";
import { isNumberForAName } from "./people-erasure-text.js";
import { proposalClient } from "./proposal-client.js";
import type { RequestActor } from "./requests.js";

// ---------------------------------------------------------------------------
// A signature the venue writes down (T-1115): an agreement signed on paper, by
// email or by phone, recorded by a named colleague on the very version and
// document their screen showed, and taken back once, with a reason, when it
// was wrong. It says that it was recorded, by whom and how. It never carries
// the client's words of consent, which nobody ticked, nor an email address.
//
// One transaction for each press, under the proposal's row, which the client's
// Sign, a preparing, an archive and an erasure all hold: a client who signs
// while the office records comes wholly before this or wholly after, one of
// the two is kept, and the other is told which.
//
// The order of the questions: may they; is this the same press sent again; can
// it be recorded at all. The same press comes before the rest, so an answer
// that was lost is given again however things have moved on since.
//
// A signature the client gave on their link is theirs: it is never taken back
// here, and the database refuses it too.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;
type SignatureTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type ProposalRow = typeof proposals.$inferSelect;

export interface SignatureRefusal {
  readonly kind: "refused";
  readonly status: 403 | 404 | 409 | 422;
  readonly body: { readonly error: string; readonly code: string; readonly details?: unknown };
}

/** A signature recorded or taken back, or the one the same press had written, with where that leaves the agreement. */
export interface SignatureMade {
  readonly kind: "made";
  readonly replay: boolean;
  readonly written: SignatureWritten;
}

function refuse(status: SignatureRefusal["status"], code: string, error: string, details?: unknown): SignatureRefusal {
  return { kind: "refused", status, body: { error, code, ...(details === undefined ? {} : { details }) } };
}

/** No such proposal, or another venue's. Never a plain NOT_FOUND, which is how an API without these routes answers. */
export const PROPOSAL_NOT_FOUND = refuse(404, "PROPOSAL_NOT_FOUND", "Proposal not found");
const KEY_REUSED = refuse(409, "IDEMPOTENCY_KEY_REUSED", "That key was already used for something else.");

/** Whether this person may see or change the proposal's agreement; another venue's people are not told that it exists. */
export function agreementRefusal(actor: RequestActor, proposal: Pick<ProposalRow, "venueId">): SignatureRefusal | null {
  if (canManageCommercial(actor, proposal.venueId)) return null;
  return actor.venueId === proposal.venueId ? refuse(403, "FORBIDDEN", "Insufficient permissions") : PROPOSAL_NOT_FOUND;
}

/** The proposal, held until the transaction ends; or why this person cannot record on it. */
export async function holdForAgreement(tx: SignatureTransaction, actor: RequestActor, proposalId: string): Promise<ProposalRow | SignatureRefusal> {
  const [proposal] = await tx.select().from(proposals)
    .where(and(eq(proposals.id, proposalId), isNull(proposals.deletedAt)))
    .for("update");
  if (proposal === undefined) return PROPOSAL_NOT_FOUND;
  return agreementRefusal(actor, proposal) ?? proposal;
}

export function isRefusal(value: ProposalRow | SignatureRefusal): value is SignatureRefusal {
  return "kind" in value;
}

/** The answer to a press, read in its own transaction: what it wrote is in it, whatever a colleague does next. */
async function made(tx: SignatureTransaction, proposal: ProposalRow, signatureId: string, replay: boolean): Promise<SignatureMade> {
  const view = await proposalAgreement(tx, proposal);
  const signature = view.recorded.find(({ id }) => id === signatureId);
  if (signature === undefined) throw new Error("a signature just recorded is not there");
  return { kind: "made", replay, written: { signature, view } };
}

const LONG_DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const longDay = (day: string): string => LONG_DAY.format(new Date(`${day}T12:00:00Z`));
const HOW_WORDS: Readonly<Record<SignedByHandWay, string>> = { paper: "on paper", email: "by email", phone: "by phone" };

/** What stands already, for whoever came second. */
function onRecordWords(standing: KeptSignature, timeZone: string): string {
  const day = longDay(signedDay(standing, timeZone));
  return standing.byHand === null
    ? `${standing.row.signerName} signed this on the client's link on ${day}.`
    : `This is on record already as signed ${HOW_WORDS[standing.byHand.how]} on ${day} by ${standing.row.signerName}.`;
}

export async function venueCalendar(db: Reader, venueId: string): Promise<{ readonly today: string; readonly timeZone: string }> {
  const [venue] = await db.select({ timeZone: venues.timezone }).from(venues).where(eq(venues.id, venueId)).limit(1);
  if (venue === undefined) throw new Error("a proposal's venue is not there");
  return { today: rotaLocalDate(Date.now(), venue.timeZone), timeZone: venue.timeZone };
}

/** The words as sent; ones taken out since by an erasure cannot be compared, and the rest is. */
function sameNote(kept: { readonly note: string | null; readonly wordsRemovedAt: Date | null } | null, sent: string | null): boolean {
  return kept === null ? sent === null : kept.wordsRemovedAt !== null || kept.note === sent;
}

/** Records that the agreement was signed on paper, by email or by phone. */
export async function recordSignature(
  db: Database,
  press: { readonly actor: RequestActor; readonly proposalId: string; readonly key: string; readonly sent: RecordSignatureData },
): Promise<SignatureRefusal | SignatureMade> {
  const { actor, sent } = press;
  return db.transaction(async (tx) => {
    const proposal = await holdForAgreement(tx, actor, press.proposalId);
    if (isRefusal(proposal)) return proposal;

    const earlier = await signatureByPress(tx, proposal.venueId, press.key);
    if (earlier !== null) {
      const written = (await signaturesOn(tx, [earlier.contractVersionId])).find(({ row }) => row.id === earlier.signatureId);
      const [version] = await tx.select({ version: proposalContractVersions.version, proposalId: proposalContractVersions.proposalId })
        .from(proposalContractVersions).where(eq(proposalContractVersions.id, earlier.contractVersionId)).limit(1);
      const same = written !== undefined && written.byHand !== null && version?.proposalId === proposal.id && version.version === sent.contractVersion
        && written.row.documentHash === sent.documentHash && written.row.signerName === sent.signerName && written.byHand.how === sent.how
        && written.byHand.signedOn === sent.signedOn && written.byHand.recordedBy === actor.id && sameNote(written.note, sent.note);
      return same ? made(tx, proposal, earlier.signatureId, true) : KEY_REUSED;
    }

    if (!(await readsAsAccepted(tx, proposal))) {
      return refuse(422, "NOT_ACCEPTED", "A signature can be recorded once the client has accepted the proposal.");
    }
    const { today, timeZone } = await venueCalendar(tx, proposal.venueId);
    if (sent.signedOn > today) return refuse(422, "SIGNED_ON_AHEAD", "That day is still to come. Nothing was recorded.", { today });

    const latest = await latestContractVersion(tx, proposal.id);
    if (latest === undefined) return refuse(409, "NO_AGREEMENT", "There is no agreement to record a signature on yet. Prepare it first. Nothing was recorded.");
    // The document on the colleague's screen, and still the latest: what they say was signed is what the record binds.
    if (latest.version !== sent.contractVersion || latest.documentHash !== sent.documentHash || latest.proposalVersion !== proposal.sentVersion) {
      return refuse(409, "CONTRACT_VERSION_CHANGED", `Version ${String(latest.version)} of the agreement is on record now, and it is not the one this page showed. Nothing was recorded. Read it, then record the signature if it is the one that was signed.`);
    }
    if (storedDocument(latest) === null) {
      return refuse(409, "CONTRACT_UNREADABLE", "The agreement on record cannot be read any more, so no signature can be recorded on it. Nothing was recorded.");
    }
    const kept = await signaturesOn(tx, [latest.id]);
    const standing = standingOn(kept, latest.id);
    if (standing !== null) return refuse(409, SIGNATURE_ON_RECORD, `${onRecordWords(standing, timeZone)} Nothing more was recorded.`);

    const [row] = await tx.insert(proposalContractSignatures).values({
      venueId: proposal.venueId,
      contractVersionId: latest.id,
      documentHash: latest.documentHash,
      signerName: sent.signerName,
      given: "recorded",
      how: sent.how,
      signedOn: sent.signedOn,
      recordedBy: actor.id,
      idempotencyKey: press.key,
      followsId: followedOn(kept, latest.id),
    }).onConflictDoNothing({ target: [proposalContractSignatures.venueId, proposalContractSignatures.idempotencyKey] })
      .returning({ id: proposalContractSignatures.id });
    // The key was used in the same moment on another proposal, whose row this press does not hold.
    if (row === undefined) return KEY_REUSED;
    if (sent.note !== null) {
      await tx.insert(proposalContractSignatureNotes).values({ signatureId: row.id, contractVersionId: latest.id, venueId: proposal.venueId, note: sent.note });
    }
    return made(tx, proposal, row.id, false);
  });
}

/** Takes a recorded signature back, saying why. It stays readable as taken back, and counts for nothing from here on. */
export async function withdrawSignature(
  db: Database,
  press: { readonly actor: RequestActor; readonly proposalId: string; readonly signatureId: string; readonly key: string; readonly sent: WithdrawSignatureData },
): Promise<SignatureRefusal | SignatureMade> {
  const { actor, sent } = press;
  return db.transaction(async (tx) => {
    const proposal = await holdForAgreement(tx, actor, press.proposalId);
    if (isRefusal(proposal)) return proposal;

    const target = (await signaturesOn(tx, await versionIdsOf(tx, proposal.id))).find(({ row }) => row.id === press.signatureId);
    if (target === undefined) return refuse(404, "SIGNATURE_NOT_FOUND", "Signature not found");
    if (target.byHand === null) {
      return refuse(409, "SIGNED_BY_CLIENT", "The client gave this signature on their link, so it cannot be taken back here.");
    }
    if (target.takenBackBy !== null) {
      const { takenBackBy: back } = target;
      const same = back.idempotencyKey === press.key && back.reason === sent.reason && back.recordedBy === actor.id && sameNote(back, sent.note);
      if (same) return made(tx, proposal, target.row.id, true);
      return back.idempotencyKey === press.key ? KEY_REUSED
        : refuse(409, "SIGNATURE_ALREADY_TAKEN_BACK", "This signature has been taken back already. Reload the proposal to see it.");
    }
    const [row] = await tx.insert(proposalContractSignatureWithdrawals).values({
      signatureId: target.row.id,
      contractVersionId: target.row.contractVersionId,
      venueId: proposal.venueId,
      reason: sent.reason,
      note: sent.note,
      recordedBy: actor.id,
      idempotencyKey: press.key,
    }).onConflictDoNothing({ target: [proposalContractSignatureWithdrawals.venueId, proposalContractSignatureWithdrawals.idempotencyKey] })
      .returning({ signatureId: proposalContractSignatureWithdrawals.signatureId });
    if (row === undefined) return KEY_REUSED;
    return made(tx, proposal, target.row.id, false);
  });
}

async function versionIdsOf(db: Reader, proposalId: string): Promise<readonly string[]> {
  return (await db.select({ id: proposalContractVersions.id }).from(proposalContractVersions)
    .where(eq(proposalContractVersions.proposalId, proposalId))).map(({ id }) => id);
}

/** The names of the colleagues who wrote the records; one whose account has gone, or was emptied, has none. */
async function namesOf(db: Reader, ids: readonly string[]): Promise<ReadonlyMap<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: users.id, name: userDisplayName }).from(users).where(inArray(users.id, [...new Set(ids)]));
  return new Map(rows.flatMap((row) => {
    const name = colleagueName(row.name);
    return name === null ? [] : [[row.id, name] as const];
  }));
}

/** What the team's page shows of one proposal's agreement beside its versions. */
export async function proposalAgreement(db: Reader, proposal: ProposalRow): Promise<ProposalAgreement> {
  const { today } = await venueCalendar(db, proposal.venueId);
  const accepted = await readsAsAccepted(db, proposal);
  const versions = await db.select({ id: proposalContractVersions.id, version: proposalContractVersions.version }).from(proposalContractVersions)
    .where(eq(proposalContractVersions.proposalId, proposal.id));
  const byHand = (await signaturesOn(db, versions.map(({ id }) => id))).flatMap((signature) => {
    const on = versions.find(({ id }) => id === signature.row.contractVersionId);
    return signature.byHand === null || on === undefined ? [] : [{ signature, byHand: signature.byHand, contractVersion: on.version }];
  });
  const names = await namesOf(db, byHand.flatMap(({ signature, byHand: { recordedBy } }) =>
    [recordedBy, ...(signature.takenBackBy === null ? [] : [signature.takenBackBy.recordedBy])]));
  const stands = accepted ? (await agreementsOf(db, [proposal])).get(proposal.id) ?? null : null;
  const terms = await venueTerms(db, proposal.venueId);

  // The one a signature would go on: the latest, while it is for the accepted version, can be read, and has none.
  const latest = stands?.state === "to_sign" ? await latestContractVersion(db, proposal.id) : undefined;
  const document = latest === undefined ? null : storedDocument(latest);
  const nobody = stands?.why === "not_yet" && contractClient(await proposalClient(db, proposal), proposal.acceptedName) === null;
  return {
    today,
    agreement: stands === null ? null : nobody ? { ...stands, why: "no_client" } : stands,
    toRecord: latest === undefined || document === null ? null : {
      contractVersion: latest.version, documentHash: latest.documentHash,
      // A client the venue knows by an address or a number alone: the name is for the colleague to write.
      signerName: document.client.name === document.client.email || isNumberForAName(document.client.name) ? null : document.client.name,
    },
    venueTerms: terms,
    recorded: [...byHand].reverse().map(({ signature: { row, note, takenBackBy }, byHand: hand, contractVersion }): RecordedSignature => ({
      id: row.id,
      contractVersion,
      signerName: row.signerName,
      how: hand.how,
      signedOn: hand.signedOn,
      note: note?.note ?? null,
      noteRemoved: note !== null && note.wordsRemovedAt !== null,
      recordedBy: names.get(hand.recordedBy) ?? FORMER_COLLEAGUE,
      recordedAt: row.signedAt.toISOString(),
      takenBack: takenBackBy === null ? null : {
        reason: takenBackBy.reason,
        note: takenBackBy.note,
        noteRemoved: takenBackBy.wordsRemovedAt !== null,
        by: names.get(takenBackBy.recordedBy) ?? FORMER_COLLEAGUE,
        at: takenBackBy.recordedAt.toISOString(),
      },
    })),
  };
}

/** What the client's link says of a signature the venue recorded on the agreement it shows. Nobody's name but the signer's, and no note. */
export async function clientAgreementRecord(db: Reader, proposalId: string): Promise<ClientAgreementRecord> {
  const latest = await latestContractVersion(db, proposalId);
  const standing = latest === undefined ? null : await standingSignature(db, latest.id);
  if (latest === undefined || standing === null || standing.byHand === null) return { recorded: null };
  return {
    recorded: { contractVersion: latest.version, signerName: standing.row.signerName, how: standing.byHand.how, signedOn: standing.byHand.signedOn },
  };
}
