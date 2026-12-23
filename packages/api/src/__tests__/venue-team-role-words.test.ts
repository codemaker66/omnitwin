import { describe, expect, it } from "vitest";
import { VENUE_ADMINISTRATION_ROLES, VENUE_TEAM_ROLE_SUMMARIES, VENUE_TEAM_ROLES } from "@omnitwin/types";
import { canTransition } from "../state-machines/enquiry.js";
import { canAdministerVenue } from "../utils/query.js";

// The line a venue administrator reads beside each role before granting it,
// held to what the API lets that role do: a hallkeeper's line once named the
// sheets alone, while a hallkeeper could decline a booking and have the client
// told.

const EVERYTHING = /^everything at the venue/iu;

describe("what each team role is said to open", () => {
  it("names enquiries for every role that may decide one, and for no other", () => {
    for (const role of VENUE_TEAM_ROLES) {
      const decides = canTransition("under_review", "approved", role) && canTransition("under_review", "rejected", role);
      const summary = VENUE_TEAM_ROLE_SUMMARIES[role];
      expect(EVERYTHING.test(summary) || /enquir/iu.test(summary), `${role}: ${summary}`).toBe(decides);
    }
    expect(VENUE_TEAM_ROLE_SUMMARIES.hallkeeper).toMatch(/approving or declining enquiries/u);
  });

  it("names the venue's own record for every role that may change it, and for no other", () => {
    const venueId = "00000000-0000-4000-8000-000000000001";
    for (const role of VENUE_TEAM_ROLES) {
      const administers = canAdministerVenue({ role, venueId, platformRole: "none" }, venueId);
      expect(administers).toBe(VENUE_ADMINISTRATION_ROLES.some((one) => one === role));
      const summary = VENUE_TEAM_ROLE_SUMMARIES[role];
      expect(EVERYTHING.test(summary) || /the venue's (?:settings|details)/u.test(summary), `${role}: ${summary}`).toBe(administers);
    }
  });
});
