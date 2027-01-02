import { z } from "zod";
import { isCalendarDate } from "./calendar-date.js";
import { MAX_CONTRACT_TERMS_LENGTH, MAX_SIGNER_NAME_LENGTH, StaffContractViewSchema } from "./contracts.js";
import { archivedUnsignedVersionIn } from "./deposits.js";
import { refuseUnstorable } from "./event-day-ops.js";
import { isNumberForAName } from "./people.js";

// ---------------------------------------------------------------------------
// Agreements without retyping (T-1115): the venue's own terms kept once, an
// agreement prepared from them the moment a client accepts, a signature the
// office writes down when it was given on paper, by email or by phone, and an
// acceptance the office writes down when it was given outside the link.
//
// The agreement itself and the client's own signature on the link are in
// contracts.ts. What is here travels in answers of its own, beside those: the
// pages open today read those ones strictly, and would fail on a new key.
// ---------------------------------------------------------------------------

const IsoDate = z.iso.datetime({ offset: true });
const CalendarDateSchema = z.string().refine(isCalendarDate, "Use a real date, written YYYY-MM-DD.");
const Sha256Hex = z.string().regex(/^[a-f0-9]{64}$/u, "Hash must be 64 lowercase hex characters");

export const AGREEMENT_NOTE_MAX = 500;

/** A person's name as written in, kept as it was written. The number they rang from is none, and is told so in these words. */
const personName = (words: string) => z.string().trim().min(1).max(MAX_SIGNER_NAME_LENGTH).superRefine(refuseUnstorable)
  .refine((name) => !isNumberForAName(name), words);
export const WRITE_WHO_ACCEPTED = "Write the name of whoever accepted it.";
export const WRITE_WHO_SIGNED = "Write the name of whoever signed.";
/** Free words beside a record: trimmed, and none when empty. */
const Note = z.string().trim().max(AGREEMENT_NOTE_MAX).superRefine(refuseUnstorable)
  .nullish().transform((text) => (text === undefined || text === "" ? null : text));

// ---------------------------------------------------------------------------
// The venue's own terms
// ---------------------------------------------------------------------------


/** The code of a save made from terms that a colleague has changed since. Its
 *  details are the terms as they stand (VenueContractTermsSchema). */
export const CONTRACT_TERMS_CHANGED_SINCE_SEEN = "CONTRACT_TERMS_CHANGED_SINCE_SEEN";

export const VenueContractTermsSchema = z.object({
  /** Null while the venue keeps none: no agreement prepares itself. */
  terms: z.string().nullable(),
  /** Goes up with each save; 0 before the first. */
  revision: z.number().int().nonnegative(),
  updatedAt: IsoDate.nullable(),
  /** The colleague's name, or FORMER_COLLEAGUE; null before the first save. */
  updatedBy: z.string().nullable(),
});
export type VenueContractTerms = z.infer<typeof VenueContractTermsSchema>;

export const SaveContractTermsSchema = z.object({
  /** Empty, or null, to keep none. */
  terms: z.string().trim().max(MAX_CONTRACT_TERMS_LENGTH).superRefine(refuseUnstorable)
    .nullable().transform((text) => (text === "" ? null : text)),
  /** The revision the page showed when the words were begun. */
  revision: z.number().int().nonnegative(),
}).strict();
export type SaveContractTerms = z.input<typeof SaveContractTermsSchema>;

// ---------------------------------------------------------------------------
// A signature the office writes down
// ---------------------------------------------------------------------------

/** How a signature the venue holds was given. */
export const SIGNED_BY_HAND_WAYS = ["paper", "email", "phone"] as const;
export const SignedByHandWaySchema = z.enum(SIGNED_BY_HAND_WAYS);
export type SignedByHandWay = z.infer<typeof SignedByHandWaySchema>;

/** Why a recorded signature was taken back. */
export const SIGNATURE_WITHDRAWAL_REASONS = ["wrong_agreement", "wrong_name", "wrong_day", "not_signed", "other"] as const;
export const SignatureWithdrawalReasonSchema = z.enum(SIGNATURE_WITHDRAWAL_REASONS);
export type SignatureWithdrawalReason = z.infer<typeof SignatureWithdrawalReasonSchema>;

/** What a colleague writes down: who signed the agreement on their screen, how, and on which day. */
export const RecordSignatureSchema = z.object({
  contractVersion: z.number().int().positive(),
  documentHash: Sha256Hex,
  signerName: personName(WRITE_WHO_SIGNED),
  how: SignedByHandWaySchema,
  /** The day it was signed, on the venue's own calendar. */
  signedOn: CalendarDateSchema,
  note: Note,
}).strict();
export type RecordSignature = z.input<typeof RecordSignatureSchema>;
export type RecordSignatureData = z.output<typeof RecordSignatureSchema>;

/** Taking a recorded signature back. */
export const WithdrawSignatureSchema = z.object({
  reason: SignatureWithdrawalReasonSchema,
  note: Note,
}).strict().superRefine((withdrawal, ctx) => {
  if (withdrawal.reason === "other" && withdrawal.note === null) {
    ctx.addIssue({ code: "custom", path: ["note"], message: "Say why this signature is taken back" });
  }
});
export type WithdrawSignature = z.input<typeof WithdrawSignatureSchema>;
export type WithdrawSignatureData = z.output<typeof WithdrawSignatureSchema>;

/** The code when an agreement has a signature already, of either kind: the
 *  second one is not kept. */
export const SIGNATURE_ON_RECORD = "SIGNATURE_ON_RECORD";

// ---------------------------------------------------------------------------
// Where an agreement stands
// ---------------------------------------------------------------------------

/** `to_sign`: prepared, and nobody has signed. `signed`: by the client, on
 *  their link. `recorded`: the venue wrote down that it was signed. */
export const AGREEMENT_STATES = ["not_prepared", "to_sign", "signed", "recorded"] as const;
export type AgreementState = (typeof AGREEMENT_STATES)[number];

/** Why an accepted proposal has no agreement: the version accepted has no
 *  price (a room plan, say), so none is prepared for it unless a colleague
 *  asks for one; the venue keeps no terms; there are terms, and none has been
 *  prepared from them; the one on record is for a version accepted before this
 *  one; or, which the proposal's own panel alone says, the venue has neither a
 *  name nor an email for the client. */
export const AGREEMENT_MISSING_REASONS = ["no_price", "no_terms", "not_yet", "older_version", "no_client"] as const;
export type AgreementMissingReason = (typeof AGREEMENT_MISSING_REASONS)[number];

/**
 * Where an accepted proposal's agreement stands, as its row on the Proposals
 * desk and its panel both say it. Read leniently, as an answer must be: a
 * state or a reason a later release adds is still a string here.
 */
export const DeskAgreementSchema = z.object({
  state: z.string(),
  /** AGREEMENT_MISSING_REASONS while there is none; null otherwise. */
  why: z.string().nullable(),
  /** The agreement's own number; null while there is none. */
  version: z.number().int().positive().nullable(),
  /** Whether the client could sign it on their link: not without an email of theirs. */
  onLink: z.boolean(),
  /** Who signed, and on which day of the venue's calendar; null until somebody has. */
  signerName: z.string().nullable(),
  signedOn: z.string().nullable(),
  /** SIGNED_BY_HAND_WAYS on a recorded one. */
  how: z.string().nullable(),
  /** Whether it counts among the agreements not signed. */
  toSign: z.boolean(),
});
export type DeskAgreement = z.infer<typeof DeskAgreementSchema>;

/**
 * What the facts come to: the one rule for the row, the panel and the count.
 * An agreement counts as not signed once there is one, or should be one. A
 * venue that keeps no terms here and prepared none is told so on the row, and
 * is not told on every screen that something is unsigned. Where the client
 * accepted no price there is none to miss, and nothing is said of one until a
 * colleague prepares it: from then it is waited for like any other.
 */
export function agreementStands(facts: {
  /** Whether the version accepted has a price. */
  readonly priced: boolean;
  readonly termsKept: boolean;
  /** The latest agreement; null where there is none. */
  readonly latest: { readonly version: number; readonly forAcceptedVersion: boolean; readonly onLink: boolean } | null;
  /** The signature that stands on it. */
  readonly signature: { readonly signerName: string; readonly signedOn: string; readonly how: SignedByHandWay | null } | null;
}): DeskAgreement {
  const { latest, priced, signature, termsKept } = facts;
  if (latest === null || !latest.forAcceptedVersion) {
    const why: AgreementMissingReason = !priced ? "no_price" : latest !== null ? "older_version" : termsKept ? "not_yet" : "no_terms";
    const missed = why !== "no_price" && why !== "no_terms";
    return { state: "not_prepared", why, version: null, onLink: false, signerName: null, signedOn: null, how: null, toSign: missed };
  }
  if (signature === null) {
    return { state: "to_sign", why: null, version: latest.version, onLink: latest.onLink, signerName: null, signedOn: null, how: null, toSign: true };
  }
  return {
    state: signature.how === null ? "signed" : "recorded", why: null, version: latest.version, onLink: latest.onLink,
    signerName: signature.signerName, signedOn: signature.signedOn, how: signature.how, toSign: false,
  };
}

/** One recorded signature as the team reads it. */
export const RecordedSignatureSchema = z.object({
  id: z.uuid(),
  contractVersion: z.number().int().positive(),
  signerName: z.string(),
  how: SignedByHandWaySchema,
  signedOn: z.string(),
  note: z.string().nullable(),
  /** The note was taken out when a person's details were erased; the signature stays on record. */
  noteRemoved: z.boolean(),
  /** The colleague's name, or FORMER_COLLEAGUE. */
  recordedBy: z.string(),
  recordedAt: IsoDate,
  takenBack: z.object({
    reason: SignatureWithdrawalReasonSchema,
    note: z.string().nullable(),
    noteRemoved: z.boolean(),
    by: z.string(),
    at: IsoDate,
  }).nullable(),
});
export type RecordedSignature = z.infer<typeof RecordedSignatureSchema>;

/** The team's view of one accepted proposal's agreement, beside its versions (StaffContractViewSchema). */
export const ProposalAgreementSchema = z.object({
  /** Today on the venue's own calendar: the last day a signature can be dated. */
  today: z.string(),
  /** Null until the client has accepted. */
  agreement: DeskAgreementSchema.nullable(),
  /** The agreement a signature given on paper, by email or by phone would be
   *  recorded on, and the client it names; null while there is none to sign. */
  toRecord: z.object({
    contractVersion: z.number().int().positive(),
    documentHash: Sha256Hex,
    signerName: z.string().nullable(),
  }).nullable(),
  /** The venue's terms, to prepare an agreement from in one press; null where it keeps none. */
  venueTerms: z.string().nullable(),
  /** What the venue recorded, taken back or not, newest first. */
  recorded: z.array(RecordedSignatureSchema),
  /** The contract itself, so that one question answers for both; without it,
   *  or where it cannot be read, the contract's own answer has it. */
  contract: StaffContractViewSchema.optional().catch(undefined),
});
export type ProposalAgreement = z.infer<typeof ProposalAgreementSchema>;

/** A signature recorded or taken back, with where that leaves the agreement. */
export const SignatureWrittenSchema = z.object({
  signature: RecordedSignatureSchema,
  view: ProposalAgreementSchema,
});
export type SignatureWritten = z.infer<typeof SignatureWrittenSchema>;

/** What the client's link says of a signature the venue recorded: the
 *  agreement, the way and the day. Never who wrote it down, nor the note. */
export const ClientAgreementRecordSchema = z.object({
  recorded: z.object({
    contractVersion: z.number().int().positive(),
    signerName: z.string(),
    how: SignedByHandWaySchema,
    signedOn: z.string(),
  }).nullable(),
});
export type ClientAgreementRecord = z.infer<typeof ClientAgreementRecordSchema>;

// ---------------------------------------------------------------------------
// An acceptance the office writes down
// ---------------------------------------------------------------------------

/** How a client told the venue that they accept. */
export const ACCEPTED_BY_HAND_WAYS = ["phone", "email", "paper", "in_person"] as const;
export const AcceptedByHandWaySchema = z.enum(ACCEPTED_BY_HAND_WAYS);
export type AcceptedByHandWay = z.infer<typeof AcceptedByHandWaySchema>;

export const RecordAcceptanceSchema = z.object({
  /** The version sent, as the screen showed it: an acceptance is never put on another. */
  version: z.number().int().positive(),
  /** The record the client was read from as the form was opened, as the desk's row gives it; null where there was none. */
  clientRecordId: z.uuid().nullable(),
  acceptedBy: personName(WRITE_WHO_ACCEPTED),
  how: AcceptedByHandWaySchema,
  /** The day they said so, on the venue's own calendar. */
  acceptedOn: CalendarDateSchema,
  note: z.string().trim().max(1000).superRefine(refuseUnstorable)
    // The history's own words for an archive made unsigned; typed as a note they would pass for that record.
    .refine((text) => archivedUnsignedVersionIn(text) === null, "That note reads as the record of an archive made with the contract unsigned.")
    .nullish().transform((text) => (text === undefined || text === "" ? null : text)),
}).strict();
export type RecordAcceptance = z.input<typeof RecordAcceptanceSchema>;
export type RecordAcceptanceData = z.output<typeof RecordAcceptanceSchema>;
