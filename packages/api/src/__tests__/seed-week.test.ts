import { describe, expect, it } from "vitest";
import { DEFAULT_SEED_WEEK, seedClock, seedWeekOf } from "../db/seed-week.js";

// The week the demo seed writes (src/db/seed-week.ts). The seed itself is run
// against a database in seed-canonical-assets-postgres.test.ts.

describe("the demo seed's week", () => {
  it("gives the default week for nothing and for an empty text", () => {
    expect(DEFAULT_SEED_WEEK).toBe("2026-09-14");
    expect(seedWeekOf(undefined)).toBe(DEFAULT_SEED_WEEK);
    expect(seedWeekOf("")).toBe(DEFAULT_SEED_WEEK);
  });

  it("takes a real Monday and nothing else", () => {
    for (const monday of ["2026-09-14", "2027-01-11", "2028-02-28"]) {
      expect(seedWeekOf(monday), monday).toBe(monday);
    }
    for (const refused of [
      "2027-01-12", "2027-02-29", "2027-02-30", "2027-1-11", "11/01/2027", "next monday", " 2027-01-11",
    ]) {
      expect(seedWeekOf(refused), refused).toBeNull();
    }
  });

  it("reads the venue's clock in summer, in winter and over a change of the clocks", () => {
    const summer = seedClock("2026-09-14");
    expect(summer(0, 9).toISOString()).toBe("2026-09-14T08:00:00.000Z");
    expect(summer(6, 0, 30).toISOString()).toBe("2026-09-19T23:30:00.000Z");
    expect(summer(-31, 13).toISOString()).toBe("2026-08-14T12:00:00.000Z");

    expect(seedClock("2027-01-11")(0, 9).toISOString()).toBe("2027-01-11T09:00:00.000Z");

    // The clocks go forward on the Sunday of this week.
    const spring = seedClock("2027-03-22");
    expect(spring(5, 13).toISOString()).toBe("2027-03-27T13:00:00.000Z");
    expect(spring(6, 14).toISOString()).toBe("2027-03-28T13:00:00.000Z");
  });
});
