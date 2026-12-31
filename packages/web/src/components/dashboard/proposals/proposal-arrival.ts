import { z } from "zod";
import type { ProposalArrival } from "./start-from-enquiry.js";

// ---------------------------------------------------------------------------
// That a proposal comes from its enquiry travels beside the address, in the
// router's state, and never in it: a link shared, a reload or Back starts
// nothing again. The browser keeps that state with the page's history, over a
// reload too, so the dashboard takes it out as it reads it.
// ---------------------------------------------------------------------------

const ArrivalSchema = z.object({
  proposalFromEnquiry: z.object({ proposalId: z.uuid(), made: z.boolean() }),
});

export function arrivalState({ proposalId, made }: ProposalArrival): z.infer<typeof ArrivalSchema> {
  return { proposalFromEnquiry: { proposalId, made } };
}

/** What the router's state says of it; null for any other, or none. */
export function arrivalIn(state: unknown): ProposalArrival | null {
  const read = ArrivalSchema.safeParse(state);
  return read.success ? read.data.proposalFromEnquiry : null;
}
