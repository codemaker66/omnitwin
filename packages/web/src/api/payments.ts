import {
  ClientPaymentsSchema,
  PaymentWrittenSchema,
  ProposalPaymentsSchema,
  type ClientPayments,
  type PaymentWritten,
  type ProposalPayments,
  type RecordPayment,
  type ReversePayment,
  type SayWhichPayment,
} from "@omnitwin/types";
import { ApiError, api } from "./client.js";

// ---------------------------------------------------------------------------
// Payments the venue took itself: a bank transfer, a card over the phone,
// cash, a cheque. Each press carries its own key, a uuid, so the same press
// sent again after a lost answer is written down once.
// ---------------------------------------------------------------------------

const at = (proposalId: string): string => `/proposals/${encodeURIComponent(proposalId)}/payments`;

export async function getProposalPayments(proposalId: string, signal?: AbortSignal): Promise<ProposalPayments> {
  return api.get(at(proposalId), ProposalPaymentsSchema, signal);
}

export async function recordProposalPayment(proposalId: string, payment: RecordPayment, key: string): Promise<PaymentWritten> {
  return api.post(at(proposalId), payment, false, PaymentWrittenSchema, { idempotencyKey: key });
}

/** Takes a record back. It stays in the list, marked, and counts for nothing. */
export async function reverseProposalPayment(proposalId: string, paymentId: string, reversal: ReversePayment, key: string): Promise<PaymentWritten> {
  return api.post(`${at(proposalId)}/${encodeURIComponent(paymentId)}/reversal`, reversal, false, PaymentWrittenSchema, { idempotencyKey: key });
}

/** Says of money given back which payment it was. */
export async function sayWhichPayment(proposalId: string, paymentId: string, which: SayWhichPayment, key: string): Promise<PaymentWritten> {
  return api.post(`${at(proposalId)}/${encodeURIComponent(paymentId)}/which`, which, false, PaymentWrittenSchema, { idempotencyKey: key });
}

/** What the venue has on record from a client, on their link; null when there is nothing to show there. */
export async function getSharePayments(token: string, signal?: AbortSignal): Promise<ClientPayments | null> {
  try {
    return await api.get(`/proposal-share/${encodeURIComponent(token)}/payments`, ClientPaymentsSchema, signal);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}
