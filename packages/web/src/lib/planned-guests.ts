import { GUEST_ENQUIRY_LIMITS } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// planned-guests: how many guests a planner may say are coming.
//
// The number goes as it was typed into the questions drafted to the venue, the
// staff cost scenario and the Fill, so every field in the planner that takes
// it takes as many guests as an enquiry may name. The guest-flow simulation
// has a smaller limit of its own (MAX_GUEST_FLOW_AGENTS), applied where its
// input is built: it is about walkers, never about the event.
// ---------------------------------------------------------------------------

/** The most guests the planner takes: as many as an enquiry may name. */
export const MAX_PLANNED_GUESTS = GUEST_ENQUIRY_LIMITS.guestCount;
