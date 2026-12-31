import { describe, expect, it } from "vitest";
import { paperDay } from "../paper-day.js";

const LONDON = "Europe/London";

describe("the day a paper is for", () => {
  it("leaves this year's year out", () => {
    expect(paperDay("2026-09-18T17:00:00.000Z", LONDON, "2026-09-18T08:00:00.000Z")).toBe("Fri 18 Sept");
    expect(paperDay("2026-09-18T17:00:00.000Z", LONDON, "2026-02-01T08:00:00.000Z", "long")).toBe("Friday 18 September");
  });

  it("says the year for a day in another year than the paper is printed in, before or after", () => {
    expect(paperDay("2027-09-18T17:00:00.000Z", LONDON, "2026-12-28T08:00:00.000Z")).toBe("Sat 18 Sept 2027");
    expect(paperDay("2027-09-18T17:00:00.000Z", LONDON, "2026-12-28T08:00:00.000Z", "long")).toBe("Saturday 18 September 2027");
    expect(paperDay("2025-09-20T17:00:00.000Z", LONDON, Date.parse("2026-12-28T08:00:00.000Z"))).toBe("Sat 20 Sept 2025");
  });

  it("reads both years on the venue's clock", () => {
    // 23:30 on 31 December in New York, when it is 2027 in London.
    const night = "2027-01-01T04:30:00.000Z";
    expect(paperDay(night, "America/New_York", "2026-12-28T12:00:00.000Z")).toBe("Thu 31 Dec");
    expect(paperDay(night, LONDON, "2026-12-28T12:00:00.000Z")).toBe("Fri 1 Jan 2027");
    // Printed in the last hours of the venue's year.
    expect(paperDay("2026-12-31T18:00:00.000Z", "America/New_York", night)).toBe("Thu 31 Dec");
  });
});
