import { describe, expect, it } from "vitest";
import type { PipelineOpportunity } from "../../../api/crm.js";
import type { Enquiry } from "../../../api/enquiries.js";
import { BOARD_COPY } from "../../../pages/diary/board-copy.js";
import { enquiryDetails } from "../enquiries/EnquiryLedger.js";
import { dealDetails } from "../pipeline/PipelineLedger.js";

// ---------------------------------------------------------------------------
// An enquiry, a deal or a proposal can hold a guest count of 0: one sent with
// a layout that nobody gave a number brings it. It means that nobody has said,
// and no line of a desk says "0 guests". The panels say it in their own tests
// (EnquiriesReplyFromHere, ProposalsDesk), a client's file in
// client-file-format.
// ---------------------------------------------------------------------------

const deal = (guestCount: number | null): PipelineOpportunity => ({
  id: "o1", venueId: "v1", title: "Henderson wedding", stage: "new", eventType: "wedding", preferredDate: "2027-06-05", guestCount,
  contactName: "Ailsa Henderson", estimatedValueMinor: 1_840_000, currency: "GBP",
} as PipelineOpportunity);
const enquiry = (estimatedGuests: number | null): Enquiry => ({
  id: "e1", venueId: "v1", spaceId: "r1", configurationId: null, state: "submitted", name: "Ailsa Henderson", eventType: "wedding", estimatedGuests,
} as Enquiry);

describe("a number of guests that nobody has given", () => {
  it.each([[0, []], [null, []], [1, ["1 guest"]], [160, ["160 guests"]]] as const)("%s", (count, said) => {
    expect(dealDetails(deal(count))).toEqual(["Ailsa Henderson", "Wedding", ...said, "£18,400"]);
    expect(enquiryDetails(enquiry(count), "Grand Hall")).toEqual(["Wedding", ...said, "Grand Hall"]);
    expect(BOARD_COPY.trayEnquiries.detail("wedding", count, "in 8 months")).toBe(["Wedding", ...said, "in 8 months"].join(" · "));
  });
});
