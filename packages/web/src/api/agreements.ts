import {
  CONTRACT_TERMS_CHANGED_SINCE_SEEN,
  ClientAgreementRecordSchema,
  ProposalAgreementSchema,
  SignatureWrittenSchema,
  VenueContractTermsSchema,
  type ClientAgreementRecord,
  type ProposalAgreement,
  type RecordSignature,
  type SaveContractTerms,
  type SignatureWritten,
  type VenueContractTerms,
  type WithdrawSignature,
} from "@omnitwin/types";
import { ApiError, api } from "./client.js";

// ---------------------------------------------------------------------------
// Agreements without retyping (T-1115), beside the contract's own answers
// (contracts.ts): the venue's terms kept once, where a proposal's agreement
// stands, and the signatures the office writes down. Each press that writes
// one down carries its own key, a uuid, so the same press sent again after a
// lost answer is written down once.
// ---------------------------------------------------------------------------

const at = (proposalId: string): string => `/proposals/${encodeURIComponent(proposalId)}`;
const termsAt = (venueId: string): string => `/venues/${encodeURIComponent(venueId)}/contract-terms`;

export async function getProposalAgreement(proposalId: string, signal?: AbortSignal): Promise<ProposalAgreement> {
  return api.get(`${at(proposalId)}/agreement`, ProposalAgreementSchema, signal);
}

export async function recordProposalSignature(proposalId: string, signature: RecordSignature, key: string): Promise<SignatureWritten> {
  return api.post(`${at(proposalId)}/contract/signature`, signature, false, SignatureWrittenSchema, { idempotencyKey: key });
}

/** Takes a recorded signature back. It stays on record, marked, and counts for nothing. */
export async function withdrawProposalSignature(proposalId: string, signatureId: string, withdrawal: WithdrawSignature, key: string): Promise<SignatureWritten> {
  return api.post(`${at(proposalId)}/contract/signature/${encodeURIComponent(signatureId)}/withdrawal`, withdrawal, false, SignatureWrittenSchema, { idempotencyKey: key });
}

export async function getVenueContractTerms(venueId: string, signal?: AbortSignal): Promise<VenueContractTerms> {
  return api.get(termsAt(venueId), VenueContractTermsSchema, signal);
}

/** Saves the terms begun from `revision`; one saved by a colleague since refuses it (termsFromRefusal). */
export async function saveVenueContractTerms(venueId: string, terms: SaveContractTerms): Promise<VenueContractTerms> {
  return api.put(termsAt(venueId), terms, VenueContractTermsSchema);
}

/** The terms as they stand, from a save refused because a colleague had changed them; null from any other failure. */
export function termsFromRefusal(error: unknown): VenueContractTerms | null {
  if (!(error instanceof ApiError) || error.code !== CONTRACT_TERMS_CHANGED_SINCE_SEEN) return null;
  const read = VenueContractTermsSchema.safeParse(error.details);
  return read.success ? read.data : null;
}

/** How, and on which day, the venue has the contract on a client's link as signed; null when it has recorded none. */
export async function getShareAgreementRecord(token: string, signal?: AbortSignal): Promise<ClientAgreementRecord["recorded"]> {
  try {
    return (await api.get(`/proposal-share/${encodeURIComponent(token)}/contract/record`, ClientAgreementRecordSchema, signal)).recorded;
  } catch (error) {
    // An API from before it, or a link that shows no contract: it has none to tell of.
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}
