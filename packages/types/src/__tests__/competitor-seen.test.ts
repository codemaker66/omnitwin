import { describe, expect, it } from "vitest";
import {
  COMPETITOR_SEEN_FIELDS,
  CompetitorUpdateSchema,
  competitorFieldsChangedSinceSeen,
} from "../competitor-watch.js";

// ---------------------------------------------------------------------------
// What a person saw of a venue in the competitor set: a change names only the
// fields the person changed, says what was seen of exactly those, and a field
// stored as neither what was seen nor what is being set was changed by
// someone else since.
// ---------------------------------------------------------------------------

describe("a venue in the competitor set, as a person saw it", () => {
  const stored = {
    name: "voco Grand Central", website: "https://voco.example.test", pricePageUrl: "https://voco.example.test/weddings",
    tier: "primary", reason: "Same Saturday weddings",
  };

  it("names a field a colleague changed since, and none they left as it was seen", () => {
    expect(competitorFieldsChangedSinceSeen(stored, { reason: "Older reason" }, { reason: "New reason" })).toEqual(["reason"]);
    expect(competitorFieldsChangedSinceSeen(stored, { reason: "Same Saturday weddings" }, { reason: "New reason" })).toEqual([]);
    expect(competitorFieldsChangedSinceSeen({ ...stored, pricePageUrl: null }, { pricePageUrl: "https://voco.example.test/old" }, { pricePageUrl: null }))
      .toEqual([]);
  });

  it("takes a change of only the fields the person changed, with what was seen of exactly those", () => {
    expect(CompetitorUpdateSchema.safeParse({ reason: "New reason", seen: { reason: "Same Saturday weddings" } }).success).toBe(true);
    expect(CompetitorUpdateSchema.safeParse({ reason: "New reason", seen: { reason: "x", pricePageUrl: null } }).success).toBe(false);
    expect(CompetitorUpdateSchema.safeParse({ seen: { reason: "x" } }).success).toBe(false);
    expect(CompetitorUpdateSchema.safeParse({}).success).toBe(false);
    expect(CompetitorUpdateSchema.safeParse({ reason: "New reason" }).success).toBe(true);
  });

  it("can be said of every field a change can name", () => {
    expect([...COMPETITOR_SEEN_FIELDS].sort()).toEqual(["name", "pricePageUrl", "reason", "tier", "website"]);
  });
});
