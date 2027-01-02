import {
  RecordSignatureSchema, WRITE_WHO_SIGNED, WithdrawSignatureSchema,
  type ProposalAgreement, type RecordSignature, type RecordedSignature, type SignatureWithdrawalReason, type SignatureWritten, type SignedByHandWay,
  type WithdrawSignature,
} from "@omnitwin/types";
import { signedByHandWords } from "../../../lib/agreement-words.js";
import { venueLongDate } from "../../proposal/proposal-document-format.js";
import { venueMoment } from "../enquiries/enquiry-desk-format.js";

// ---------------------------------------------------------------------------
// A signature the office writes down, in the booker's words: what the form
// holds and how it starts, what is sent of it, and how each record reads.
// Pure: the press itself is in signature-press.ts.
// ---------------------------------------------------------------------------

/** What a signature would be recorded on: the agreement as the page shows it, and the client it names. */
export type SignaturePlace = NonNullable<ProposalAgreement["toRecord"]>;

/** A signature being written down, as it is typed. */
export interface SignatureForm {
  readonly kind: "record";
  /** The version the form was opened on; one prepared since is told of. */
  readonly onVersion: number;
  readonly signerName: string;
  readonly how: SignedByHandWay;
  /** "2026-12-26"; empty while the date field holds none. */
  readonly signedOn: string;
  readonly note: string;
}

/** A recorded signature being taken back. */
export interface SignatureTakeBackForm {
  readonly kind: "take back";
  readonly signatureId: string;
  readonly reason: SignatureWithdrawalReason | null;
  readonly note: string;
}

export type SignatureWords = SignatureForm | SignatureTakeBackForm;

/** What stopped a form from being sent: the field it is in, and what to say there. */
export interface SignatureFault {
  readonly field: "name" | "day" | "note" | "reason";
  readonly words: string;
}

/** The form as it opens: on paper, today, by the client the agreement names. */
export function startSignature(place: SignaturePlace, today: string): SignatureForm {
  return { kind: "record", onVersion: place.contractVersion, signerName: place.signerName ?? "", how: "paper", signedOn: today, note: "" };
}

const FIELDS: Readonly<Record<string, SignatureFault["field"]>> = { signerName: "name", signedOn: "day", note: "note", reason: "reason" };

/** What the shared rules refuse, in the field it is in. */
function faultOf(issue: { readonly path: readonly PropertyKey[]; readonly message: string } | undefined): SignatureFault {
  const field = FIELDS[String(issue?.path[0] ?? "")] ?? "note";
  return { field, words: field === "day" ? "Choose the day it was signed." : issue?.message ?? "That cannot be kept." };
}

/** What the form sends, on the agreement as it is shown, or the first thing in it that cannot be sent. */
export function signatureBody(form: SignatureForm, place: SignaturePlace, today: string): { readonly body: RecordSignature } | { readonly fault: SignatureFault } {
  if (form.signerName.trim() === "") return { fault: { field: "name", words: WRITE_WHO_SIGNED } };
  if (form.signedOn > today) return { fault: { field: "day", words: "That day is still to come. Choose the day it was signed." } };
  const body: RecordSignature = {
    contractVersion: place.contractVersion, documentHash: place.documentHash, signerName: form.signerName.trim(), how: form.how, signedOn: form.signedOn, note: form.note,
  };
  const checked = RecordSignatureSchema.safeParse(body);
  return checked.success ? { body } : { fault: faultOf(checked.error.issues[0]) };
}

/** What taking a signature back sends, or the first thing that cannot be sent. */
export function signatureTakeBackBody(form: SignatureTakeBackForm): { readonly body: WithdrawSignature } | { readonly fault: SignatureFault } {
  if (form.reason === null) return { fault: { field: "reason", words: "Choose why the signature is taken back." } };
  if (form.reason === "other" && form.note.trim() === "") return { fault: { field: "note", words: "Say why the signature is taken back." } };
  const body: WithdrawSignature = { reason: form.reason, note: form.note };
  const checked = WithdrawSignatureSchema.safeParse(body);
  return checked.success ? { body } : { fault: faultOf(checked.error.issues[0]) };
}

// ---------------------------------------------------------------------------
// The words
// ---------------------------------------------------------------------------

/** "26 December", or "26 December 2025" in another year than the venue's today; null for no day. */
export function dayInWords(day: string, today: string): string | null {
  const long = venueLongDate(day === "" ? null : day);
  if (long === null) return null;
  return day.slice(0, 4) === today.slice(0, 4) ? long.replace(/ \d{4}$/u, "") : long;
}

/** "on paper on 26 December by Ada Example": the way, the day and the name, each left out while there is none. */
function signedHow(signature: { readonly how: string; readonly signedOn: string; readonly signerName: string }, today: string): string {
  const day = dayInWords(signature.signedOn, today);
  const name = signature.signerName.trim();
  return [signedByHandWords(signature.how), day === null ? null : `on ${day}`, name === "" ? null : `by ${name}`]
    .filter((part): part is string => part !== null).join(" ");
}

/** The press, which says what it writes: "Record it as signed on paper on 26 December by Ada Example". */
export function recordPressWords(form: SignatureForm, today: string): string {
  return `Record it as signed ${signedHow(form, today)}`;
}

/** "Signed on paper on 26 December by Ada Example, recorded by the venue." */
export function recordedWords(signature: Pick<RecordedSignature, "how" | "signedOn" | "signerName">, today: string): string {
  return `Signed ${signedHow(signature, today)}, recorded by the venue.`;
}

/** "Version 1: signed on paper on 26 December by Ada Example" */
export function recordedLine(signature: Pick<RecordedSignature, "contractVersion" | "how" | "signedOn" | "signerName">, today: string): string {
  return `Version ${String(signature.contractVersion)}: signed ${signedHow(signature, today)}`;
}

/** The signature the venue has on record for a version: the one not taken back; null where there is none. */
export function recordedOn(version: number, agreement: ProposalAgreement | null): RecordedSignature | null {
  return agreement?.recorded.find((signature) => signature.contractVersion === version && signature.takenBack === null) ?? null;
}

export const WITHDRAWAL_REASON_WORDS: Readonly<Record<SignatureWithdrawalReason, string>> = {
  wrong_agreement: "It belongs to another agreement",
  wrong_name: "The name was wrong",
  wrong_day: "The day was wrong",
  not_signed: "It was not signed after all",
  other: "Another reason",
};

/** "Written down by Ada Fraser, Sat 26 Dec, 14:05." */
export function signatureWrittenBy(signature: Pick<RecordedSignature, "recordedBy" | "recordedAt">): string {
  return `Written down by ${signature.recordedBy}, ${venueMoment(signature.recordedAt) ?? signature.recordedAt}.`;
}

/** "Taken back by Ada Fraser, Sun 27 Dec, 09:10. The day was wrong." */
export function signatureTakenBack(taken: NonNullable<RecordedSignature["takenBack"]>): string {
  const why = taken.reason === "other" ? "" : ` ${WITHDRAWAL_REASON_WORDS[taken.reason]}.`;
  return `Taken back by ${taken.by}, ${venueMoment(taken.at) ?? taken.at}.${why}`;
}

/** What a press that was kept leaves to say, wherever the person is by then. */
export function signatureKeptWords({ signature, view }: SignatureWritten): string {
  if (signature.takenBack === null) return `It is on record as signed ${signedHow(signature, view.today)}.`;
  const unsigned = view.agreement?.state === "to_sign" ? " The contract is unsigned again." : "";
  return `The signature of ${signature.signerName} is taken back.${unsigned}`;
}

/** The same where the record stands beside it: how, when and by whom it was signed is said with the contract and in the list, and not a third time. */
export function signatureKeptHere(written: SignatureWritten): string {
  return written.signature.takenBack === null ? "It is on record." : signatureKeptWords(written);
}

/**
 * Why an accepted proposal has no contract for what was accepted, and what
 * puts it right, said above the form that does. Null where there is one, or
 * for a reason this page does not know. `linked`: whether the proposal is on
 * a deal or an enquiry, which no page gives it afterwards.
 */
export function noAgreementWords(why: string | null, setsTerms: boolean, linked = true): string | null {
  switch (why) {
    case "no_price":
      return "No contract prepared itself, because the accepted version has no price. The form below prepares one if you want it.";
    case "no_terms":
      return "No contract prepared itself when the client accepted, because the venue keeps no terms of its own. "
        + `Write them here for this booking. ${setsTerms ? "Kept once in Venue settings" : "Once an administrator or manager keeps them in Venue settings"}, the next one prepares itself.`;
    case "not_yet":
      return "No contract has been prepared for this one yet. The form below starts from the venue's own terms: read them, and one press prepares it.";
    case "older_version":
      return "The contract on record is for an earlier version of the proposal than the one accepted now. The form below starts from its terms, and one press prepares it for this version.";
    case "no_client":
      return linked ? "No contract can be prepared yet: the venue has no name and no email for this client. Add one to the deal or the enquiry first."
        : "No contract can be prepared for this one: the venue has no name and no email for this client, and the proposal is on no deal or enquiry to add one to. "
          + "Nothing on this page changes that. A new proposal, started from their deal in the pipeline, can have a contract.";
    default:
      return null;
  }
}
