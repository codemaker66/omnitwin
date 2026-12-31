import {
  CreateSupplierAcknowledgementInputSchema,
  CreateSupplierCoordinationPackInputSchema,
  GenerateSupplierCoordinationShareTokenInputSchema,
  SentSupplierPassSchema,
  SupplierAcknowledgementSchema,
  SupplierCoordinationPackBundleSchema,
  SupplierCoordinationPackSchema,
  SupplierCoordinationShareTokenResultSchema,
  SupplierPassBoardSchema,
  SupplierPassEmailRefusedSchema,
  SupplierPassHeldBackSchema,
  SupplierPassesToSendSchema,
  SupplierSafePackViewSchema,
  type CreateSupplierAcknowledgementInput,
  type CreateSupplierCoordinationPackInput,
  type GenerateSupplierCoordinationShareTokenInput,
  type SendNewSupplierPassInput,
  type SendSupplierPassInput,
  type SentSupplierPass,
  type SupplierAcknowledgement,
  type SupplierAcknowledgementStatus,
  type SupplierCoordinationPack,
  type SupplierCoordinationPackBundle,
  type SupplierCoordinationShareTokenResult,
  type SupplierPassBoard,
  type SupplierPassArrival,
  type SupplierPassDetails,
  type SupplierPassEmailRefused,
  type SupplierPassHeldBack,
  type SupplierPassLineChanged,
  type SupplierPassScopeItem,
  type SupplierPassSummary,
  type SupplierPassesToSend,
  type SupplierSafePackItem,
  type SupplierSafePackView,
} from "@omnitwin/types";
import { ApiError, api } from "./client.js";

export { SupplierSafePackViewSchema, SupplierPassBoardSchema };
export type {
  CreateSupplierAcknowledgementInput,
  CreateSupplierCoordinationPackInput,
  SupplierAcknowledgement,
  SupplierAcknowledgementStatus,
  SupplierPassBoard,
  SupplierPassArrival,
  SupplierPassDetails,
  SupplierPassLineChanged,
  SupplierPassScopeItem,
  SupplierPassSummary,
  SupplierSafePackItem,
  SupplierSafePackView,
};

// Both reads ask with `eventLines=true` for the lines from the event's own
// record (how many guests, when they eat, when to come) and for which of them
// have changed. An API from before them ignores the question, and the answer
// then has no `eventLines` and no `line`.

// ---------------------------------------------------------------------------
// The supplier's side: their pass, read and acknowledged without an account.
// ---------------------------------------------------------------------------

export async function getSupplierShare(token: string): Promise<SupplierSafePackView> {
  return api.get(`/supplier-share/${encodeURIComponent(token)}?eventLines=true`, SupplierSafePackViewSchema);
}

export async function acknowledgeSupplierShare(
  token: string,
  input: CreateSupplierAcknowledgementInput,
): Promise<SupplierAcknowledgement> {
  const parsed = CreateSupplierAcknowledgementInputSchema.parse(input);
  return api.post(
    `/supplier-share/${encodeURIComponent(token)}/acknowledge`,
    parsed,
    true,
    SupplierAcknowledgementSchema,
  );
}

// ---------------------------------------------------------------------------
// The venue's side: issuing passes from the event board (A Door for Everyone
// Outside, stage 1). Staff, managers and admins issue and withdraw; the API
// refuses anyone else, and a hallkeeper reads the same board.
// ---------------------------------------------------------------------------

/** Asks with `emails=true` too, for what became of each pass's email and whether one can go from here at all. An API
 *  from before that ignores the question, and the board then speaks of links alone, as it did. */
export async function getEventSupplierPasses(eventId: string, signal?: AbortSignal): Promise<SupplierPassBoard> {
  return api.get(`/supplier-coordination/events/${encodeURIComponent(eventId)}/passes?eventLines=true&emails=true`, SupplierPassBoardSchema, signal);
}

/** How many events of the days ahead have a supplier on file due at the door who has no page that opens, and the soonest. */
export async function getSupplierPassesToSend(signal?: AbortSignal): Promise<SupplierPassesToSend> {
  return api.get("/supplier-coordination/passes-to-send", SupplierPassesToSendSchema, signal);
}

/** How long a press's answer is waited for: past the time the API waits for the email service itself. */
const GIVE_UP_MS = 30_000;

/**
 * "Send pass": makes the pass and emails it, in one press. The same press
 * again, after an answer that never came, keeps its `clientKey` and is one
 * pass and one letter. The key is in the body and nowhere else: the letter's
 * link can be worked out from it, and a header is kept where a body is not.
 */
export async function sendNewSupplierPass(eventId: string, press: SendNewSupplierPassInput): Promise<SentSupplierPass> {
  return api.post(`/supplier-coordination/events/${encodeURIComponent(eventId)}/pass-emails`, press, false, SentSupplierPassSchema, { signal: AbortSignal.timeout(GIVE_UP_MS) });
}

/** Emails a pass that was made before. */
export async function sendMadeSupplierPass(packId: string, press: SendSupplierPassInput): Promise<SentSupplierPass> {
  return api.post(`/supplier-coordination/packs/${encodeURIComponent(packId)}/emails`, press, false, SentSupplierPassSchema, { signal: AbortSignal.timeout(GIVE_UP_MS) });
}

/** Why a press sent nothing, where the API says more than its words: something its page showed no longer holds (409), or
 *  nothing can be emailed from here (422). Null for every other failure. */
export function supplierPassNotSent(error: unknown): SupplierPassHeldBack | SupplierPassEmailRefused | null {
  if (!(error instanceof ApiError) || (error.status !== 409 && error.status !== 422)) return null;
  const said = (error.status === 409 ? SupplierPassHeldBackSchema : SupplierPassEmailRefusedSchema).safeParse(error.body);
  return said.success ? said.data : null;
}

/** Makes the pass (not yet sent anywhere): the supplier's part, from the plan. */
export async function createSupplierPass(input: CreateSupplierCoordinationPackInput): Promise<SupplierCoordinationPackBundle> {
  const parsed = CreateSupplierCoordinationPackInputSchema.parse(input);
  return api.post("/supplier-coordination/packs", parsed, false, SupplierCoordinationPackBundleSchema);
}

/** Makes the pass's link. Any earlier link to the same pass stops working;
 *  with `supersedesPackId`, so does the pass this one replaces. */
export async function makeSupplierPassLink(
  packId: string,
  input: GenerateSupplierCoordinationShareTokenInput = {},
): Promise<SupplierCoordinationShareTokenResult> {
  const parsed = GenerateSupplierCoordinationShareTokenInputSchema.parse(input);
  return api.post(
    `/supplier-coordination/packs/${encodeURIComponent(packId)}/share-token`,
    parsed,
    false,
    SupplierCoordinationShareTokenResultSchema,
  );
}

/** Withdraws the pass: every link to it stops working at once. */
export async function withdrawSupplierPass(packId: string): Promise<SupplierCoordinationPack> {
  return api.post(
    `/supplier-coordination/packs/${encodeURIComponent(packId)}/revoke`,
    {},
    false,
    SupplierCoordinationPackSchema,
  );
}
