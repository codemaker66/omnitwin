import { describe, expect, it } from "vitest";
import { configurationAnswer } from "../lib/configuration-answer.js";

// ---------------------------------------------------------------------------
// What a plan's own row says to the page that opens it. The answers of the
// whole API are held by older-routes-answers-postgres.test.ts.
// ---------------------------------------------------------------------------

const row = { id: "plan", revision: 3, planFormat: 1, removals: 2, notesRemovedAt: null, deletedAt: null };

describe("a plan's row, answered whole", () => {
  it("a plan of the older planner is answered as it was, with nothing said of the new one", () => {
    expect(Object.entries(configurationAnswer(row))).toEqual([["id", "plan"], ["revision", 3], ["deletedAt", null]]);
  });

  it("a plan saved in Trades Hall Studio says where it opens, and not how it is kept", () => {
    expect(Object.entries(configurationAnswer({ ...row, planFormat: 2 }))).toEqual([["id", "plan"], ["revision", 3], ["deletedAt", null], ["openIn", "studio"]]);
  });
});
