import { describe, expect, it } from "vitest";
import { createEnquirySenderLimit, enquiryRefusal, sendAgainIn } from "../services/enquiry-sender-limit.js";

// ---------------------------------------------------------------------------
// Each sender's count on the public enquiry form (T-963): ten an hour from one
// plan its own browser sends, or from one address's enquiries that prove no
// plan; never shared between the two; a fixed window from the first; and what
// a refused guest reads about when they can send again.
// ---------------------------------------------------------------------------

const HOUR_MS = 60 * 60 * 1000;
const NOON = Date.UTC(2026, 11, 20, 12, 0, 0);

function clock(start: number): { now: () => number; at: (ms: number) => void } {
  let current = start;
  return { now: () => current, at: (ms) => { current = ms; } };
}

describe("each sender's count", () => {
  it("takes ten from one plan in an hour, refuses the eleventh until the hour from the first is up, then takes it", () => {
    const time = clock(NOON);
    const limit = createEnquirySenderLimit(time.now);
    const plan = { kind: "plan", configurationId: "plan-a" } as const;
    const taken = Array.from({ length: 10 }, () => limit.take(plan).allowed);
    expect(taken.every(Boolean)).toBe(true);
    time.at(NOON + 23 * 60_000);
    expect(limit.take(plan)).toEqual({ allowed: false, retryAfterSeconds: 37 * 60 });
    time.at(NOON + HOUR_MS);
    expect(limit.take(plan)).toEqual({ allowed: true });
  });

  it("counts every sender apart, and never a plan with an address of the same name", () => {
    const limit = createEnquirySenderLimit(clock(NOON).now);
    for (let n = 0; n < 10; n += 1) limit.take({ kind: "plan", configurationId: "same" });
    expect(limit.take({ kind: "plan", configurationId: "same" }).allowed).toBe(false);
    expect(limit.take({ kind: "plan", configurationId: "other" }).allowed).toBe(true);
    expect(limit.take({ kind: "network", address: "same" }).allowed).toBe(true);
  });

  it("never says to wait less than a second or longer than the hour", () => {
    const time = clock(NOON);
    const limit = createEnquirySenderLimit(time.now);
    const sender = { kind: "network", address: "203.0.113.7" } as const;
    for (let n = 0; n < 10; n += 1) limit.take(sender);
    expect(limit.take(sender)).toEqual({ allowed: false, retryAfterSeconds: 3600 });
    time.at(NOON + HOUR_MS - 200);
    expect(limit.take(sender)).toEqual({ allowed: false, retryAfterSeconds: 1 });
    // A clock set back (a corrected server time) never makes the wait longer than the hour.
    time.at(NOON - HOUR_MS);
    expect(limit.take(sender)).toEqual({ allowed: false, retryAfterSeconds: 3600 });
  });

  it("holds a bounded number of senders, dropping the one used longest ago", () => {
    const limit = createEnquirySenderLimit(clock(NOON).now, 2);
    const a = { kind: "plan", configurationId: "a" } as const;
    for (let n = 0; n < 11; n += 1) limit.take(a);
    limit.take({ kind: "plan", configurationId: "b" });
    limit.take({ kind: "plan", configurationId: "c" });
    // "a" was dropped to hold "c": its count starts again.
    expect(limit.take(a).allowed).toBe(true);
  });
});

describe("what a refused guest reads", () => {
  it.each([
    [1, "in a minute"], [60, "in a minute"], [61, "in 2 minutes"], [2220, "in 37 minutes"],
    [3540, "in 59 minutes"], [3541, "in an hour"], [3600, "in an hour"],
  ])("says %i seconds as %s, rounded up so sending then is taken", (seconds, words) => {
    expect(sendAgainIn(seconds)).toBe(words);
  });

  it("names the limit met and the wait, in plain words", () => {
    expect(enquiryRefusal("plan", 2220)).toBe("This plan has been sent 10 times in the last hour. You can send it again in 37 minutes.");
    expect(enquiryRefusal("network", 2400)).toBe("Many enquiries have been sent from this network in the last hour. You can send yours in 40 minutes.");
  });
});
