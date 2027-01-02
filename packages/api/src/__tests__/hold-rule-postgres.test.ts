import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rotaInstant, rotaLocalDate, ruledDecision, ruledNextStep, type Booking, type HoldRule, type HoldRuleStanding } from "@omnitwin/types";
import { ConfirmRuleBench, type Place, type Reply } from "./helpers/confirm-rule-db.js";
import { paymentsTestUrl } from "./helpers/payments-db.js";

// ---------------------------------------------------------------------------
// A venue's rule for a new hold as Venue settings sets it and the Diary reads
// it (T-1157), through the real routes on migrated PostgreSQL:
//
//   - a venue has none until it sets one, and is told the clock it counts by;
//   - its administrators and managers set it; whoever reads the Diary reads it;
//   - a save over a rule somebody changed meanwhile is refused with the rule
//     as it stands, also when two are pressed at once;
//   - a hold is kept as it was sent, whatever becomes of the rule meanwhile.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";

const LONDON = "Europe/London";
const NONE: HoldRuleStanding = { rule: null, revision: 0, changedBy: null, changedAt: null, timeZone: LONDON };
const FORTNIGHT: HoldRule = {
  decideDays: 14, decideTime: "12:00", nextStep: "Ring to ask how they are getting on", nextStepDaysBefore: 2, fridayBefore: true,
};

describe.skipIf(paymentsTestUrl === undefined)("the venue's rule for a new hold, through its route on migrated PostgreSQL", () => {
  let bench: ConfirmRuleBench;
  beforeAll(async () => { bench = await ConfirmRuleBench.open("hold_rule"); }, 180_000);
  afterAll(async () => { await bench?.close(); });

  const url = (venueId: string) => `/venues/${venueId}/hold-rule`;
  const read = (p: Place, headers = p.staff): Promise<Reply<HoldRuleStanding>> => bench.call("GET", url(p.venueId), headers);
  const set = (p: Place, rule: HoldRule | null, seen = 0, headers = p.admin): Promise<Reply<HoldRuleStanding>> =>
    bench.call("PUT", url(p.venueId), headers, { rule, seen });

  it("has none until the venue sets one, and then says who set it and when", async () => {
    const p = await bench.place();
    expect((await read(p)).body.data).toEqual(NONE);
    const before = Date.now();
    const made = await set(p, { ...FORTNIGHT, nextStep: "  Ring to ask how they are getting on  " }, 0, p.manager);
    expect(made.status).toBe(200);
    expect(made.body.data).toMatchObject({ rule: FORTNIGHT, revision: 1, changedBy: "Moira Manager", timeZone: LONDON });
    expect(Date.parse(made.body.data?.changedAt ?? "")).toBeGreaterThanOrEqual(before - 60_000);
    expect((await read(p)).body.data).toEqual(made.body.data);
  });

  it("is set by the venue's own administrators and managers, and read by whoever reads its Diary", async () => {
    const p = await bench.place();
    for (const [who, headers] of Object.entries({
      staff: p.staff, sales: p.sales, hallkeeper: p.hallkeeper, "another venue's administrator": p.otherAdmin, "a platform administrator": p.platformAdmin, nobody: {},
    })) {
      expect([who, (await set(p, FORTNIGHT, 0, headers)).status]).toEqual([who, who === "nobody" ? 401 : 403]);
    }
    for (const headers of [p.staff, p.sales, p.hallkeeper, p.manager, p.admin]) expect((await read(p, headers)).body.data).toEqual(NONE);
    expect((await read(p, p.otherAdmin)).status).toBe(403);
    expect((await read(p, {})).status).toBe(401);
    expect((await set(p, FORTNIGHT)).status).toBe(200);
    // Another venue's rule is its own.
    expect((await bench.call("GET", url(p.otherVenueId), p.otherAdmin)).body.data).toEqual(NONE);
  });

  it("refuses part of a rule, one out of its bounds, and a save that does not say what it was made over", async () => {
    const p = await bench.place();
    const bodies = [
      { rule: { decideDays: 14 }, seen: 0 }, { rule: { ...FORTNIGHT, decideDays: 0, nextStepDaysBefore: 0 }, seen: 0 }, { rule: { ...FORTNIGHT, decideTime: "25:00" }, seen: 0 },
      { rule: { ...FORTNIGHT, nextStep: "  " }, seen: 0 }, { rule: { ...FORTNIGHT, nextStepDaysBefore: 14 }, seen: 0 }, { rule: { ...FORTNIGHT, lapses: true }, seen: 0 },
      { rule: FORTNIGHT }, { rule: FORTNIGHT, seen: -1 }, {},
    ];
    for (const body of bodies) {
      expect([JSON.stringify(body), (await bench.call("PUT", url(p.venueId), p.admin, body)).body.code]).toEqual([JSON.stringify(body), "VALIDATION_ERROR"]);
    }
    expect((await read(p)).body.data).toEqual(NONE);
  });

  it("refuses a save made over a rule that somebody changed meanwhile, and says how it stands", async () => {
    const p = await bench.place();
    await set(p, FORTNIGHT, 0, p.manager);
    const mine = { ...FORTNIGHT, decideDays: 7 };
    for (const seen of [0, 2, 9]) {
      const late = await set(p, mine, seen);
      expect([seen, late.status, late.body.code]).toEqual([seen, 409, "HOLD_RULE_CHANGED"]);
      expect(late.body.details).toMatchObject({ rule: FORTNIGHT, revision: 1, changedBy: "Moira Manager" });
    }
    // Turning it off is a save like any other.
    expect((await set(p, null, 0)).status).toBe(409);
    expect((await set(p, mine, 1)).body.data).toMatchObject({ rule: mine, revision: 2, changedBy: "Isla Admin" });
  });

  it("keeps one of two saves pressed at once, the first and any later", async () => {
    const p = await bench.place();
    for (const seen of [0, 1]) {
      const both = await Promise.all([set(p, { ...FORTNIGHT, decideDays: 7 }, seen, p.admin), set(p, { ...FORTNIGHT, decideDays: 21 }, seen, p.manager)]);
      expect(both.map((res) => res.status).sort()).toEqual([200, 409]);
      const kept = both.find((res) => res.status === 200)?.body.data;
      expect(kept?.revision).toBe(seen + 1);
      expect((await read(p)).body.data).toEqual(kept);
      expect(both.find((res) => res.status === 409)?.body.details).toEqual(kept);
    }
  });

  it("is no rule once it is turned off, and goes on counting", async () => {
    const p = await bench.place();
    // Turning off what was never set leaves nothing behind.
    expect((await set(p, null, 0)).body.data).toEqual(NONE);
    await set(p, FORTNIGHT);
    expect((await set(p, null, 1)).body.data).toMatchObject({ rule: null, revision: 2, changedBy: "Isla Admin" });
    // A page opened before cannot bring the old one back.
    expect((await set(p, FORTNIGHT, 1)).status).toBe(409);
    expect((await set(p, FORTNIGHT, 2)).body.data).toMatchObject({ rule: FORTNIGHT, revision: 3 });
  });

  it("gives the venue's own clock, and this one where a venue's is unknown", async () => {
    const p = await bench.place();
    for (const [kept, said] of [["America/New_York", "America/New_York"], ["Nowhere/Place", LONDON]] as const) {
      await bench.pool.query("UPDATE venues SET timezone = $2 WHERE id = $1", [p.venueId, kept]);
      expect((await read(p)).body.data?.timeZone).toBe(said);
    }
  });

  it("answers for a venue that is there, and an address that is one", async () => {
    const p = await bench.place();
    expect((await bench.call("GET", "/venues/nowhere/hold-rule", p.admin)).status).toBe(400);
    expect((await bench.call("PUT", url(randomUUID()), p.admin, { rule: null, seen: 0 })).status).toBe(403);
    // Kept by nobody on the way: a rule turned off must not go on filling forms in.
    const answer = await bench.server.inject({ method: "GET", url: url(p.venueId), headers: p.staff });
    expect([answer.statusCode, answer.headers["cache-control"]]).toEqual([200, "private, no-store"]);
    await bench.pool.query("UPDATE venues SET deleted_at = now() WHERE id = $1", [p.venueId]);
    expect(await set(p, FORTNIGHT)).toMatchObject({ status: 404, body: { code: "NOT_FOUND" } });
    expect((await bench.pool.query("SELECT 1 FROM venue_hold_rules WHERE venue_id = $1", [p.venueId])).rowCount).toBe(0);
  });

  /** Five in the afternoon, so many days from now: a day the rule's dates can be counted to. */
  const afternoonIn = (days: number): number => rotaInstant(rotaLocalDate(Date.now() + days * 86_400_000, LONDON), 17 * 60, LONDON);
  /** What the Diary's form sends for a hold filled in from the rule. */
  function filled(rule: HoldRule, startMs: number): Record<string, unknown> {
    const nowMs = Date.now();
    const decision = ruledDecision(rule, { nowMs, startMs, timeZone: LONDON });
    if (decision.ms === null) throw new Error("the rule gives no date here");
    const next = ruledNextStep(rule, { nowMs, decisionMs: decision.ms, timeZone: LONDON });
    if (next === null) throw new Error("the rule gives no day for the next step here");
    return {
      startsAt: new Date(startMs).toISOString(), endsAt: new Date(startMs + 3_600_000).toISOString(), eventId: undefined,
      decisionAt: new Date(decision.ms).toISOString(), nextAction: rule.nextStep, nextActionDueAt: new Date(next).toISOString(),
    };
  }

  it("gives dates that the Diary keeps, far ahead and as near as the rule goes", async () => {
    const p = await bench.place();
    for (const [rank, days] of [[1, 200], [1, 10]] as const) {
      const sent = filled({ ...FORTNIGHT, nextStepDaysBefore: 1 }, afternoonIn(days));
      const made = await bench.hold(p, { ...sent, rank });
      const kept = await bench.must(bench.call<Booking>("GET", `/bookings/${made.id}`, p.admin));
      expect(kept).toMatchObject({ kind: "hold", decisionAt: sent["decisionAt"], nextAction: FORTNIGHT.nextStep, nextActionDueAt: sent["nextActionDueAt"] });
    }
  });

  it("neither holds up nor alters a hold placed while the rule is being changed", async () => {
    const p = await bench.place();
    await set(p, FORTNIGHT);
    const sent = filled(FORTNIGHT, afternoonIn(200));
    const { answer: made, waited } = await bench.asItLands(
      (theirs) => theirs.query("UPDATE venue_hold_rules SET decide_days = 3, next_step = 'Write to them', revision = revision + 1 WHERE venue_id = $1", [p.venueId]),
      () => bench.hold(p, sent),
    );
    expect(waited).toBe(false);
    expect(made).toMatchObject({ decisionAt: sent["decisionAt"], nextAction: FORTNIGHT.nextStep, nextActionDueAt: sent["nextActionDueAt"] });
    // The rule is the new one for the next hold, and the one that stands is as it was placed.
    expect((await read(p)).body.data).toMatchObject({ rule: { decideDays: 3, nextStep: "Write to them" }, revision: 2 });
    expect(await bench.must(bench.call<Booking>("GET", `/bookings/${made.id}`, p.admin))).toMatchObject({ decisionAt: sent["decisionAt"], nextAction: FORTNIGHT.nextStep });
  });
});
