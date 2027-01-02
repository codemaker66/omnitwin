import { describe, expect, it } from "vitest";
import { requestsTitle } from "../ClientRequests.js";

// The day an event begins is the venue's: its time is stored by UTC, and an
// evening there can be the next morning at the venue.
// ClientRequests.the-venue.test.tsx reads the same words on the page.

describe("what the requests are called before the day and on it", () => {
  it("an evening that is already tomorrow in London is still to come, and on the day itself they are requests", () => {
    // 11 June, half past eleven at night by UTC: half past midnight on the 12th at the venue.
    expect(requestsTitle("2027-06-11T23:30:00.000Z", "Europe/London", "2027-06-11")).toBe("Questions for the venue");
    expect(requestsTitle("2027-06-11T23:30:00.000Z", "Europe/London", "2027-06-12")).toBe("Requests");
  });
});
