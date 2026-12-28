import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ConfirmRuleStanding } from "@omnitwin/types";
import { ALL_THREE, ConfirmRuleBench } from "./helpers/confirm-rule-db.js";
import { paymentsTestUrl } from "./helpers/payments-db.js";

// ---------------------------------------------------------------------------
// A venue's rule for confirming a booking as Venue settings reads and sets it
// (T-1116), through the real route on migrated PostgreSQL:
//
//   - a venue has none until it sets one;
//   - its administrators and managers set it, and nobody else;
//   - a save over a rule somebody changed meanwhile is refused with the rule
//     as it stands, also when two are pressed at once;
//   - turned off, it is no rule, and its counter goes on.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";

const NONE: ConfirmRuleStanding = { rule: null, revision: 0, changedBy: null, changedAt: null };

describe.skipIf(paymentsTestUrl === undefined)("the venue's rule for confirming, through its route on migrated PostgreSQL", () => {
  let bench: ConfirmRuleBench;
  beforeAll(async () => { bench = await ConfirmRuleBench.open("confirm_rule"); }, 180_000);
  afterAll(async () => { await bench?.close(); });

  const url = (venueId: string) => `/venues/${venueId}/confirm-rule`;

  it("has none until the venue sets one, and then says who set it and when", async () => {
    const p = await bench.place();
    expect((await bench.call("GET", url(p.venueId), p.staff)).body.data).toEqual(NONE);
    const before = Date.now();
    const set = await bench.setRule(p, ALL_THREE, 0, p.manager);
    expect(set.status).toBe(200);
    expect(set.body.data).toMatchObject({ rule: ALL_THREE, revision: 1, changedBy: "Moira Manager" });
    expect(Date.parse(set.body.data?.changedAt ?? "")).toBeGreaterThanOrEqual(before - 60_000);
    expect((await bench.call("GET", url(p.venueId), p.staff)).body.data).toEqual(set.body.data);
  });

  it("is set by the venue's own administrators and managers, and read by whoever reads its Diary", async () => {
    const p = await bench.place();
    for (const [who, headers] of Object.entries({
      staff: p.staff, sales: p.sales, hallkeeper: p.hallkeeper, "another venue's administrator": p.otherAdmin, "a platform administrator": p.platformAdmin, nobody: {},
    })) {
      const res = await bench.setRule(p, ALL_THREE, 0, headers);
      expect([who, res.status]).toEqual([who, who === "nobody" ? 401 : 403]);
    }
    for (const headers of [p.staff, p.sales, p.hallkeeper, p.manager, p.admin]) {
      expect((await bench.call("GET", url(p.venueId), headers)).body.data).toEqual(NONE);
    }
    expect((await bench.call("GET", url(p.venueId), p.otherAdmin)).status).toBe(403);
    expect((await bench.setRule(p, ALL_THREE)).status).toBe(200);
    // Another venue's rule is its own.
    expect((await bench.call("GET", url(p.otherVenueId), p.otherAdmin)).body.data).toEqual(NONE);
  });

  it("refuses a rule that asks for nothing, one with a word it does not know, and a save that does not say what it was made over", async () => {
    const p = await bench.place();
    const nothing = { needsAccepted: false, needsSigned: false, needsDeposit: false, allowsException: true };
    for (const body of [{ rule: nothing, seen: 0 }, { rule: { ...ALL_THREE, needsPhoneCall: true }, seen: 0 }, { rule: ALL_THREE }, { rule: ALL_THREE, seen: -1 }, {}]) {
      expect([JSON.stringify(body), (await bench.call("PUT", url(p.venueId), p.admin, body)).body.code]).toEqual([JSON.stringify(body), "VALIDATION_ERROR"]);
    }
    expect((await bench.call("GET", url(p.venueId), p.admin)).body.data).toEqual(NONE);
  });

  it("refuses a save made over a rule that somebody changed meanwhile, and says how it stands", async () => {
    const p = await bench.place();
    await bench.setRule(p, ALL_THREE, 0, p.manager);
    const mine = { ...ALL_THREE, needsSigned: false };
    for (const seen of [0, 2, 9]) {
      const late = await bench.setRule(p, mine, seen);
      expect([seen, late.status, late.body.code]).toEqual([seen, 409, "CONFIRM_RULE_CHANGED"]);
      expect(late.body.details).toMatchObject({ rule: ALL_THREE, revision: 1, changedBy: "Moira Manager" });
    }
    // Turning it off is a save like any other.
    expect((await bench.setRule(p, null, 0)).status).toBe(409);
    expect((await bench.setRule(p, mine, 1)).body.data).toMatchObject({ rule: mine, revision: 2, changedBy: "Isla Admin" });
  });

  it("keeps one of two saves pressed at once, the first and any later", async () => {
    const p = await bench.place();
    for (const seen of [0, 1]) {
      const both = await Promise.all([
        bench.setRule(p, { ...ALL_THREE, needsSigned: false }, seen, p.admin),
        bench.setRule(p, { ...ALL_THREE, needsDeposit: false }, seen, p.manager),
      ]);
      expect(both.map((res) => res.status).sort()).toEqual([200, 409]);
      const kept = both.find((res) => res.status === 200)?.body.data;
      expect(kept?.revision).toBe(seen + 1);
      expect((await bench.call("GET", url(p.venueId), p.admin)).body.data).toEqual(kept);
    }
  });

  it("is no rule once it is turned off, and goes on counting", async () => {
    const p = await bench.place();
    // Turning off what was never set leaves nothing behind.
    expect((await bench.setRule(p, null, 0)).body.data).toEqual(NONE);
    await bench.setRule(p, ALL_THREE);
    expect((await bench.setRule(p, null, 1)).body.data).toMatchObject({ rule: null, revision: 2, changedBy: "Isla Admin" });
    // A page opened before cannot bring the old one back.
    expect((await bench.setRule(p, ALL_THREE, 1)).status).toBe(409);
    expect((await bench.setRule(p, ALL_THREE, 2)).body.data).toMatchObject({ rule: ALL_THREE, revision: 3 });
  });

  it("answers for a venue that is there, and an address that is one", async () => {
    const p = await bench.place();
    expect((await bench.call("GET", "/venues/nowhere/confirm-rule", p.admin)).status).toBe(400);
    expect((await bench.call("PUT", url(randomUUID()), p.admin, { rule: null, seen: 0 })).status).toBe(403);
  });
});
