import {
  EnquirySentenceReadingSchema,
  KnownCallersSchema,
  LoggedCallSchema,
  type EnquirySentenceReading,
  type KnownCallers,
  type LogCallRequest,
  type LoggedCall,
} from "@omnitwin/types";
import { api } from "./client.js";

// ---------------------------------------------------------------------------
// "Log a call" (T-1024): a caller's sentence read into fields, who the venue
// may know them as, and the call kept as an enquiry. The first two write
// nothing; all three are the venue's own commercial team's.
// ---------------------------------------------------------------------------

function intakePath(venueId: string): string {
  return `/venues/${venueId}/enquiry-intake`;
}

export async function readCallSentence(venueId: string, sentence: string, signal?: AbortSignal): Promise<EnquirySentenceReading> {
  return api.post(`${intakePath(venueId)}/read`, { sentence }, undefined, EnquirySentenceReadingSchema, { signal });
}

/** The venue's own people who hold the number or the address. */
export async function findKnownCallers(
  venueId: string, held: { readonly phone: string | null; readonly email: string | null }, signal?: AbortSignal,
): Promise<KnownCallers> {
  return api.post(`${intakePath(venueId)}/known-callers`, held, undefined, KnownCallersSchema, { signal });
}

/** How long the answer to a call being kept is waited for. */
const LOG_GIVE_UP_MS = 30_000;

/** Keeps the call. The key is the call's own: sent again after an answer that
 *  never came, or came too late, it finds the enquiry the first press made. */
export async function logCall(venueId: string, call: LogCallRequest, key: string): Promise<LoggedCall> {
  return api.post(intakePath(venueId), call, undefined, LoggedCallSchema, { idempotencyKey: key, signal: AbortSignal.timeout(LOG_GIVE_UP_MS) });
}
