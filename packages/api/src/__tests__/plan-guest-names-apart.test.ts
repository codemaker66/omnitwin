import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { PLAN_GUEST_LIMITS, PLAN_GUEST_NO_NEEDS, PlanGuestCardSchema, PlanWaitingGuestSchema } from "@omnitwin/types/plan-guests";
import { PLAN_FIELD_HELD_KEYS } from "@omnitwin/types/plan-save";
import { describe, expect, it } from "vitest";

// ---------------------------------------------------------------------------
// A guest's name or need stands in one table and is read by a handful of
// files. What else the API does with a plan (its pages on paper, its links, a
// proposal, an export, an email, a request to an AI service) has no way to it:
// that is held here for every file there is, and not only for the routes a
// suite thought of visiting. A new file that reads the table is added to this
// list by whoever has asked who is shown what it reads.
// ---------------------------------------------------------------------------

const src = resolve(import.meta.dirname, "..");
const files = readdirSync(src, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".ts") && !file.split(sep).includes("__tests__"))
  .map((file) => ({ file: relative(src, join(src, file)).split(sep).join("/"), text: readFileSync(join(src, file), "utf8") }));
const naming = (words: RegExp): readonly string[] => files.filter(({ text }) => words.test(text)).map(({ file }) => file).sort();

describe("guests' names and needs", () => {
  it("are read and written by these files alone", () => {
    expect(files.length).toBeGreaterThan(300);
    expect(naming(/\bplanGuestCards\b|\bplan_guest_cards\b/u)).toEqual([
      "db/plan-schema.ts",
      "services/plan-guest-erasure.ts",
      "services/plan-guest-removal.ts",
      "services/plan-guest-retention.ts",
      "services/plan-guests.ts",
      // The name of the table alone, to ask which triggers stand on it.
      "services/plan-switches.ts",
    ]);
  });

  it("are told by the load, the save and the finder alone", () => {
    expect(naming(/\breadPlanGuests\b|\bfindPlanGuests\b|\bsavePlanGuests\b/u)).toEqual([
      "routes/guest-cards.ts", "routes/plan-guest-routes.ts", "services/plan-guest-erasure.ts", "services/plan-guests.ts", "services/plan-load.ts",
    ]);
  });

  it("have no field whose name a plan's document would take, or that a log line would show", () => {
    const at = { tableId: "5e4f0a2c-7b1d-4c3e-9f20-6a8b1c2d3e4f", seatId: "0b7c4e21-6f3a-4d58-9e12-a4c7f0d3b601" };
    const card = PlanGuestCardSchema.parse({ ...at, guestName: "x".repeat(PLAN_GUEST_LIMITS.name), guestNeeds: PLAN_GUEST_NO_NEEDS });
    const waiting = PlanWaitingGuestSchema.parse({ id: at.seatId, guestName: "x", guestNeeds: PLAN_GUEST_NO_NEEDS, guestParty: "y", was: at });
    const words = [...new Set([...Object.keys(card), ...Object.keys(waiting)])].filter((key) => key.startsWith("guest"));
    expect(words.sort()).toEqual(["guestName", "guestNeeds", "guestParty"]);
    for (const key of [...words, "guestAllergens"]) expect(PLAN_FIELD_HELD_KEYS as readonly string[], key).toContain(key);
  });
});
