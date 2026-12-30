import { defaultEventPhaseInputs, EventPhaseSchema, type EventPhase } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// Event phases as the API answers them (serializePhase in the API's
// routes/events.ts), checked against the shared schema. An event the product
// makes, by POST /events or by the booking bind, starts with the eight phases
// of the shared default template: one per template key, no room, no time,
// every evidence field "not checked". No event the product makes has none.
// ---------------------------------------------------------------------------

const MADE = "2026-12-01T09:00:00.000Z";

export function apiEventPhase(
  fields: Partial<EventPhase> & Pick<EventPhase, "id" | "eventId" | "name" | "sortOrder" | "durationMinutes">,
): EventPhase {
  return EventPhaseSchema.parse({
    spaceId: null,
    templateKey: null,
    startsAt: null,
    guestCount: null,
    opsTasksCount: 0,
    reviewGatesCount: 0,
    densityStatus: "not_checked",
    densityLabel: "Density not checked",
    staffConflictsStatus: "not_checked",
    staffConflictsLabel: "Staff conflicts not checked",
    notes: null,
    createdAt: MADE,
    updatedAt: MADE,
    ...fields,
  });
}

/** A stable id per default phase: ...0001 for "arrival" to ...0008 for "breakdown". */
export function defaultPhaseId(index: number): string {
  return `00000000-0000-4000-8000-${(index + 1).toString(16).padStart(12, "0")}`;
}

/** The eight phases POST /events and the booking bind give a new wedding. */
export function apiDefaultPhases(eventId: string): EventPhase[] {
  return defaultEventPhaseInputs("wedding").map((input, index) => apiEventPhase({
    id: defaultPhaseId(index),
    eventId,
    templateKey: input.templateKey ?? null,
    name: input.name,
    sortOrder: index,
    durationMinutes: input.durationMinutes,
  }));
}
