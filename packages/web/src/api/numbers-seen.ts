import {
  NUMBERS_TOLD_CHANGED, NumbersSaidOfSchema, NumbersSeenSchema, NumbersToPassOnSchema, NumbersToldStandingSchema,
  type NumbersSaidOf, type NumbersSeen, type NumbersToPassOn, type NumbersToldStanding, type SaveNumbersTold, type SayTheyKnow,
} from "@omnitwin/types";
import { ApiError, api } from "./client.js";

// ---------------------------------------------------------------------------
// Who knows an event's guest numbers (T-1160): read and written by everybody who
// works the venue's floor. The departments that are told are the venue's own
// list, read with its other rules and set by its administrators and managers.
// ---------------------------------------------------------------------------

const seenPath = (eventId: string): string => `/events/${encodeURIComponent(eventId)}/numbers-seen`;
const toldPath = (venueId: string): string => `/venues/${encodeURIComponent(venueId)}/numbers-told`;

export function getNumbersSeen(eventId: string, signal?: AbortSignal): Promise<NumbersSeen> {
  return api.get(seenPath(eventId), NumbersSeenSchema, signal);
}

/** Writes down that a department knows these numbers. Asked twice it is one record. */
export function sayTheyKnow(eventId: string, said: SayTheyKnow, signal?: AbortSignal): Promise<NumbersSaidOf> {
  return api.post(seenPath(eventId), said, false, NumbersSaidOfSchema, { signal });
}

/** Takes back what was said of a department. Asked twice it changes nothing the second time. */
export function takeBackSaid(eventId: string, saidId: string, signal?: AbortSignal): Promise<NumbersSeen> {
  return api.post(`${seenPath(eventId)}/${encodeURIComponent(saidId)}/taking-back`, undefined, false, NumbersSeenSchema, { signal });
}

/** How many events of the days ahead have numbers that a department has yet to be told, and the soonest. */
export function getNumbersToPassOn(signal?: AbortSignal): Promise<NumbersToPassOn> {
  return api.get("/events/numbers-to-pass-on", NumbersToPassOnSchema, signal);
}

export function getNumbersTold(venueId: string, signal?: AbortSignal): Promise<NumbersToldStanding> {
  return api.get(toldPath(venueId), NumbersToldStandingSchema, signal);
}

export function saveNumbersTold(venueId: string, change: SaveNumbersTold): Promise<NumbersToldStanding> {
  return api.put(toldPath(venueId), change, NumbersToldStandingSchema);
}

/** The list as it stands, from the refusal of a change made over an older one. */
export function numbersToldFromRefusal(error: unknown): NumbersToldStanding | null {
  if (!(error instanceof ApiError) || error.code !== NUMBERS_TOLD_CHANGED) return null;
  const told = NumbersToldStandingSchema.safeParse(error.details);
  return told.success ? told.data : null;
}
