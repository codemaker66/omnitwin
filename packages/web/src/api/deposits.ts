import { z } from "zod";
import {
  ClientDepositViewSchema,
  ClientLetterSchema,
  ClientLettersSchema,
  DepositRequestViewSchema,
  EarlierDepositSchema,
  StaffDepositViewSchema,
  type ClientDepositView,
  type ClientLetter,
  type ClientLetters,
  type DepositRequestView,
  type EarlierDeposit,
  type RequestDeposit,
  type StaffDepositView,
} from "@omnitwin/types";
import { ApiError, api } from "./client.js";

// ---------------------------------------------------------------------------
// Deposits (Plan 19 L5), in Stripe test mode. The venue asks for one on an
// accepted proposal; the client pays it on Stripe's own checkout page, which
// the API opens. Responses are validated at the boundary (house rule, T-422).
// ---------------------------------------------------------------------------

const CheckoutSchema = z.object({ url: z.url().startsWith("https://") });

/** An API from before it sends no letters, and refuses to be asked for one. */
const DepositAndLettersSchema = z.object({ data: StaffDepositViewSchema, letters: ClientLettersSchema.optional() });
const AskedDepositSchema = z.object({ data: DepositRequestViewSchema, letter: ClientLetterSchema.nullable().optional() });

/** A proposal's deposit, with whom asking for one would email and what became of the letters that went with them. */
export type DepositAndLetters = StaffDepositView & { readonly letters?: ClientLetters };
/** The request asked for, with its letter; null where nobody was written to. */
export type AskedDeposit = DepositRequestView & { readonly letter?: ClientLetter | null };

export async function getProposalDeposit(proposalId: string, signal?: AbortSignal): Promise<DepositAndLetters> {
  const { data, letters } = await api.getEnvelope(`/proposals/${encodeURIComponent(proposalId)}/deposit`, DepositAndLettersSchema, signal);
  return { ...data, letters };
}

/** `emailTo` in `input` is the address the button named: the API emails them, or refuses the whole of it if theirs is another by now. */
export async function requestProposalDeposit(proposalId: string, input: RequestDeposit): Promise<AskedDeposit> {
  const { data, letter } = await api.post(`/proposals/${encodeURIComponent(proposalId)}/deposit`, input, false, AskedDepositSchema, { keepEnvelope: true });
  return { ...data, letter };
}

export async function cancelProposalDeposit(proposalId: string, requestId: string): Promise<DepositRequestView> {
  return api.post(`/proposals/${encodeURIComponent(proposalId)}/deposit/${encodeURIComponent(requestId)}/cancel`, {}, false, DepositRequestViewSchema);
}

/** An API from before it sends no `earlier`. */
const ShareDepositSchema = z.object({ data: ClientDepositViewSchema, earlier: z.array(EarlierDepositSchema).optional() });

/** The deposit a link shows, with the withdrawn ones beside it that money came in on. */
export type ShareDeposit = ClientDepositView & { readonly earlier?: readonly EarlierDeposit[] };

/** The deposit on a client's link, or null when there is none to show. */
export async function getShareDeposit(token: string, signal?: AbortSignal): Promise<ShareDeposit | null> {
  try {
    const { data, earlier } = await api.getEnvelope(`/proposal-share/${encodeURIComponent(token)}/deposit`, ShareDepositSchema, signal);
    return { ...data, earlier };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

/** Opens (or reopens) Stripe's checkout page for the request the page showed. */
export async function startShareDepositCheckout(token: string, requestId: string): Promise<string> {
  const result = await api.post(`/proposal-share/${encodeURIComponent(token)}/deposit/checkout`, { requestId }, true, CheckoutSchema);
  return result.url;
}
