import { z } from "zod";
import {
  EventClientSchema,
  HandoverShiftResultSchema,
  RequestsWaitingSchema,
  VenueHandlerSchema,
  VenueRequestSchema,
  type CreateVenueRequest,
  type EventClient,
  type HandoverShiftResult,
  type RequestTransition,
  type RequestsWaiting,
  type VenueHandler,
  type VenueRequest,
} from "@omnitwin/types";
import { ApiError, api } from "./client.js";

// ---------------------------------------------------------------------------
// The request client (Ship Friday slice 10; goal 19 S4 adds the handlers).
//
// Every response is validated against the shared schema, so a server that
// drifts is a loud error rather than a slab quietly rendering nothing.
// ---------------------------------------------------------------------------

const RequestListSchema = z.array(VenueRequestSchema);
const HandlerListSchema = z.array(VenueHandlerSchema);
const ClientListSchema = z.array(EventClientSchema);

/** How many requests at the signed-in person's venue wait for them to answer,
 *  on any day, and what a client wrote that has waited longest to be opened. */
export async function readRequestsWaiting(signal?: AbortSignal): Promise<RequestsWaiting> {
  return api.get("/requests/waiting", RequestsWaitingSchema, signal);
}

/** One request as it stands, open or finished, with when its booking begins. */
export async function readVenueRequest(requestId: string, signal?: AbortSignal): Promise<VenueRequest> {
  return api.get(`/requests/${encodeURIComponent(requestId)}`, VenueRequestSchema, signal);
}

/** The people a request can be handed to, for the picker on the slab. */
export async function listVenueHandlers(venueId: string, signal?: AbortSignal): Promise<readonly VenueHandler[]> {
  return api.get(`/venues/${encodeURIComponent(venueId)}/handlers`, HandlerListSchema, signal);
}

/** The clients whose account is linked to a booking's event, by name: the
 *  people a request can be written down for. */
export async function listBookingClients(venueId: string, bookingId: string): Promise<readonly EventClient[]> {
  return api.get(
    `/venues/${encodeURIComponent(venueId)}/requests/clients?bookingId=${encodeURIComponent(bookingId)}`,
    ClientListSchema,
  );
}

/** Goal 19 S7: every open request the signed-in person holds, handed to one
 *  named relief in one go. The answer names who and lists what. */
export async function handoverShift(venueId: string, toUserId: string): Promise<HandoverShiftResult> {
  return api.post(
    `/venues/${encodeURIComponent(venueId)}/requests/handover`,
    { toUserId },
    false,
    HandoverShiftResultSchema,
  );
}

/** The most the server gives in one answer. */
const REQUEST_PAGE = 200;

/** Whether this refusal only says that the server is one release behind and
 *  does not know how to read on (the web and the API go live minutes apart). */
function cannotReadOn(cause: unknown): boolean {
  return cause instanceof ApiError && cause.status === 400 && cause.code !== "REQUEST_NOT_IN_VENUE";
}

/** A venue's requests, newest first: all of them. The server answers a page at
 *  a time, so while a page comes back full the next is asked for, from the
 *  last request read. A page that fails fails the whole read: a list cut
 *  short would show the oldest of the open work, which has waited longest, as
 *  if nobody had asked for it. */
export async function listVenueRequests(
  venueId: string,
  options: {
    readonly status?: "open" | "all";
    readonly bookingId?: string;
    readonly signal?: AbortSignal;
  } = {},
): Promise<readonly VenueRequest[]> {
  const read = new Map<string, VenueRequest>();
  let olderThan: string | null = null;
  for (;;) {
    const params = new URLSearchParams({ status: options.status ?? "open", limit: String(REQUEST_PAGE) });
    if (options.bookingId !== undefined) params.set("bookingId", options.bookingId);
    if (olderThan !== null) params.set("olderThan", olderThan);
    let page: readonly VenueRequest[];
    try {
      page = await api.get(
        `/venues/${encodeURIComponent(venueId)}/requests?${params.toString()}`,
        RequestListSchema,
        options.signal,
      );
    } catch (cause: unknown) {
      if (olderThan !== null && cannotReadOn(cause)) break;
      throw cause;
    }
    const before = read.size;
    for (const request of page) read.set(request.id, request);
    const last = page.at(-1);
    if (last === undefined || page.length < REQUEST_PAGE || read.size === before) break;
    olderThan = last.id;
  }
  return [...read.values()];
}

export async function makeVenueRequest(
  venueId: string,
  input: CreateVenueRequest,
): Promise<VenueRequest> {
  // The key travels in the body AND the header: the body is the record, the
  // header is the house convention. A replay returns the same request.
  return api.post(
    `/venues/${encodeURIComponent(venueId)}/requests`,
    input,
    false,
    VenueRequestSchema,
    { idempotencyKey: input.idempotencyKey },
  );
}

/** One step on the ladder. The commandId is minted at the press and sent as
 *  the Idempotency-Key, so sending it again (a lost answer, or the offline
 *  queue's replay) is that press again on the server's ledger, never a
 *  second step (L9). */
export async function moveVenueRequest(
  requestId: string,
  transition: RequestTransition,
  commandId: string,
): Promise<VenueRequest> {
  return api.patch(`/requests/${encodeURIComponent(requestId)}`, transition, VenueRequestSchema, {
    idempotencyKey: commandId,
  });
}
