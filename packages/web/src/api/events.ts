import { z } from "zod";
import {
  CreateEventConfigurationLinkSchema,
  EVENT_NUMBERS_CHANGED_SINCE_SEEN,
  EventConfigurationLinkSchema,
  EventNumbersChangedSinceSeenSchema,
  EventNumbersReadingSchema,
  EventNumbersWrittenSchema,
  EventPhaseGraphSchema,
  EventPhaseMoveResultSchema,
  type CreateEvent,
  type CreateEventConfigurationLink,
  type EventConfigurationLink,
  type EventNumbers,
  type EventNumbersReading,
  type EventNumbersSeen,
  type EventNumbersWritten,
  type EventPhaseGraph,
  type EventPhaseMove,
  type EventPhaseMoveResult,
} from "@omnitwin/types";
import { ApiError, api } from "./client.js";

// ---------------------------------------------------------------------------
// Event API client
//
// Authenticated event planning data. The visual command shell uses this only
// when an eventId is provided; otherwise it stays on the internal demo fixture.
// ---------------------------------------------------------------------------

/** Phase-layout snapshots arrive with `payload: null`: callers read which
 *  layout each phase froze and when, never the frozen objects themselves. */
export async function getEventPhaseGraph(eventId: string, signal?: AbortSignal): Promise<EventPhaseGraph> {
  return api.get(`/events/${eventId}/phase-graph?snapshotPayloads=omit`, EventPhaseGraphSchema, signal);
}

/** The event's guest numbers, with every record that follows them and every one that keeps its own (T-1079). */
export async function getEventNumbers(eventId: string): Promise<EventNumbersReading> {
  return api.get(`/events/${encodeURIComponent(eventId)}/numbers`, EventNumbersReadingSchema);
}

/**
 * Gives the event the numbers in `given`, and with them the records that hold a
 * copy. `seen` is what was shown of exactly those: one that a colleague has
 * changed since is refused (numbersChangedSinceSeen), and the same press sent
 * twice is one change. What it wrote stands beside the event in the answer.
 * `signal` calls it off for a page that has given up waiting.
 */
export async function setEventNumbers(
  eventId: string,
  { given, seen }: { readonly given: EventNumbersSeen; readonly seen: EventNumbersSeen },
  signal?: AbortSignal,
): Promise<EventNumbersWritten> {
  const answer = await api.patch(
    `/events/${encodeURIComponent(eventId)}`,
    { ...given, seen },
    z.object({ numbers: EventNumbersWrittenSchema }),
    { keepEnvelope: true, signal },
  );
  return answer.numbers;
}

/** The numbers as they stand when a change was refused because they had moved; null for any other failure. */
export function numbersChangedSinceSeen(caught: unknown): { readonly numbers: EventNumbers | null } | null {
  if (!(caught instanceof ApiError) || caught.code !== EVENT_NUMBERS_CHANGED_SINCE_SEEN) return null;
  const told = EventNumbersChangedSinceSeenSchema.safeParse(caught.details);
  return { numbers: told.success ? told.data.numbers : null };
}

/**
 * Create an event and its default phase scaffold. The server answers with the
 * whole phase graph, so the caller gets the new event's id without a second
 * round trip — that id is what links a Diary booking to its floor plan.
 */
export async function createEvent(input: CreateEvent): Promise<EventPhaseGraph> {
  return api.post("/events", input, undefined, EventPhaseGraphSchema);
}

/**
 * Bind a saved layout to an event. The planner corridor calls this when it
 * opens a configuration carrying ?eventId, because Ops handoff compilation
 * refuses an event it has no recorded link to. The server is idempotent, so a
 * repeat open is a no-op rather than a duplicate row.
 */
export async function linkEventConfiguration(
  eventId: string,
  input: CreateEventConfigurationLink,
): Promise<EventConfigurationLink> {
  const payload = CreateEventConfigurationLinkSchema.parse(input);
  return api.post(
    `/events/${encodeURIComponent(eventId)}/configuration-links`,
    payload,
    false,
    EventConfigurationLinkSchema,
  );
}

/**
 * The When ribbon's phase handles (goal 19 S6) save a marker move whole or not
 * at all: the phases it changes, each with what the planner's copy held, and
 * at most one phase it makes. The answer is every phase of the event as
 * saved; a refusal (409) carries them as they stand.
 */
export async function moveEventPhases(eventId: string, move: EventPhaseMove, signal?: AbortSignal): Promise<EventPhaseMoveResult> {
  return api.post(`/events/${encodeURIComponent(eventId)}/phase-moves`, move, false, EventPhaseMoveResultSchema, { signal });
}
