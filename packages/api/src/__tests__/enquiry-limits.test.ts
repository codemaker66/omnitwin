import { describe, expect, it } from "vitest";
import { createEnquiryLimits, enquiryRefusal, enquiryRefusalBody, sendAgainIn, type EnquirySender } from "../services/enquiry-limits.js";

// ---------------------------------------------------------------------------
// The public enquiry form's hourly limits (T-963): ten from one sender (a plan
// its own browser sends, or one email address from one network address) and
// sixty from one network address, every sender together; each a fixed window
// from the first enquiry taken; only enquiries taken are counted; and what a
// refused guest reads about when they can send again.
// ---------------------------------------------------------------------------

const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const NOON = Date.UTC(2026, 11, 20, 12, 0, 0);
const WIFI = "198.51.100.7";
const ELSEWHERE = "203.0.113.9";

function clock(start: number): { now: () => number; at: (ms: number) => void } {
  let current = start;
  return { now: () => current, at: (ms) => { current = ms; } };
}

const plan = (id: string): EnquirySender => ({ kind: "plan", configurationId: id });
const guest = (email: string, address = WIFI): EnquirySender => ({ kind: "email", address, email });

describe("each sender's ten an hour", () => {
  it("takes ten from one plan, refuses the eleventh until the hour from the first is up, then takes it", () => {
    const time = clock(NOON);
    const limits = createEnquiryLimits(time.now);
    const taken = Array.from({ length: 10 }, () => limits.take(plan("plan-a"), WIFI).allowed);
    expect(taken.every(Boolean)).toBe(true);
    time.at(NOON + 23 * MINUTE_MS);
    expect(limits.take(plan("plan-a"), WIFI)).toEqual({ allowed: false, limit: "plan", retryAfterSeconds: 37 * 60 });
    time.at(NOON + HOUR_MS);
    expect(limits.take(plan("plan-a"), WIFI).allowed).toBe(true);
  });

  it("follows a plan from one network to another, as its own browser does", () => {
    const limits = createEnquiryLimits(clock(NOON).now);
    for (let n = 0; n < 10; n += 1) limits.take(plan("plan-a"), WIFI);
    expect(limits.take(plan("plan-a"), ELSEWHERE)).toMatchObject({ allowed: false, limit: "plan" });
  });

  it("counts one email address from one network once, whatever its letter case", () => {
    const limits = createEnquiryLimits(clock(NOON).now);
    for (let n = 0; n < 10; n += 1) limits.take(guest(n % 2 === 0 ? "guest@example.test" : "Guest@Example.TEST"), WIFI);
    expect(limits.take(guest("GUEST@example.test"), WIFI)).toMatchObject({ allowed: false, limit: "email" });
  });

  it("counts every sender apart: another plan, another email, the same email from another network", () => {
    const limits = createEnquiryLimits(clock(NOON).now);
    for (let n = 0; n < 10; n += 1) limits.take(guest("guest@example.test"), WIFI);
    expect(limits.take(guest("guest@example.test"), WIFI).allowed).toBe(false);
    expect(limits.take(guest("neighbour@example.test"), WIFI).allowed).toBe(true);
    expect(limits.take(plan("guest@example.test"), WIFI).allowed).toBe(true);
    // Somebody on another network cannot use up this guest's ten, nor this network theirs.
    expect(limits.take(guest("guest@example.test", ELSEWHERE), ELSEWHERE).allowed).toBe(true);
  });
});

describe("the network's sixty an hour", () => {
  it("takes sixty senders from one network, refuses the sixty-first whoever it is, and leaves other networks alone", () => {
    const time = clock(NOON);
    const limits = createEnquiryLimits(time.now);
    for (let n = 0; n < 30; n += 1) expect(limits.take(plan(`plan-${String(n)}`), WIFI).allowed).toBe(true);
    for (let n = 0; n < 30; n += 1) expect(limits.take(guest(`guest-${String(n)}@example.test`), WIFI).allowed).toBe(true);
    time.at(NOON + 20 * MINUTE_MS);
    expect(limits.take(plan("plan-60"), WIFI)).toEqual({ allowed: false, limit: "network", retryAfterSeconds: 40 * 60 });
    expect(limits.take(guest("guest-60@example.test"), WIFI)).toEqual({ allowed: false, limit: "network", retryAfterSeconds: 40 * 60 });
    expect(limits.take(guest("guest-60@example.test", ELSEWHERE), ELSEWHERE).allowed).toBe(true);
  });

  it("counts only the enquiries it takes: one sender's refused sends leave the network's share to everyone else", () => {
    const limits = createEnquiryLimits(clock(NOON).now);
    const pressed = Array.from({ length: 60 }, () => limits.take(plan("keen"), WIFI).allowed);
    expect(pressed.filter(Boolean)).toHaveLength(10);
    const others = Array.from({ length: 50 }, (_unused, n) => limits.take(guest(`guest-${String(n)}@example.test`), WIFI).allowed);
    expect(others.every(Boolean)).toBe(true);
    expect(limits.take(guest("guest-50@example.test"), WIFI)).toMatchObject({ allowed: false, limit: "network" });
  });

  it("names the later wait when the sender's and the network's limits are both full", () => {
    const time = clock(NOON);
    const limits = createEnquiryLimits(time.now);
    limits.take(guest("first@example.test"), WIFI);
    time.at(NOON + 10 * MINUTE_MS);
    for (let n = 0; n < 10; n += 1) limits.take(plan("plan-a"), WIFI);
    time.at(NOON + 20 * MINUTE_MS);
    for (let n = 0; n < 49; n += 1) limits.take(guest(`guest-${String(n)}@example.test`), WIFI);
    // The network's hour ends at 13:00, the plan's at 13:10: the plan's is named.
    time.at(NOON + 30 * MINUTE_MS);
    expect(limits.take(plan("plan-a"), WIFI)).toEqual({ allowed: false, limit: "plan", retryAfterSeconds: 40 * 60 });

    // The other way round: a plan whose ten were sent from another network,
    // before this network's sixty began.
    time.at(NOON);
    const other = createEnquiryLimits(time.now);
    for (let n = 0; n < 10; n += 1) other.take(plan("plan-b"), ELSEWHERE);
    time.at(NOON + 10 * MINUTE_MS);
    for (let n = 0; n < 60; n += 1) other.take(guest(`guest-${String(n)}@example.test`), WIFI);
    // The plan's hour ends at 13:00, the network's at 13:10: the network's is named.
    time.at(NOON + 30 * MINUTE_MS);
    expect(other.take(plan("plan-b"), WIFI)).toEqual({ allowed: false, limit: "network", retryAfterSeconds: 40 * 60 });
  });
});

describe("the hour's edges", () => {
  it("never says to wait less than a second or longer than the hour", () => {
    const time = clock(NOON);
    const limits = createEnquiryLimits(time.now);
    const sender = guest("guest@example.test");
    for (let n = 0; n < 10; n += 1) limits.take(sender, WIFI);
    expect(limits.take(sender, WIFI)).toEqual({ allowed: false, limit: "email", retryAfterSeconds: 3600 });
    time.at(NOON + HOUR_MS - 200);
    expect(limits.take(sender, WIFI)).toEqual({ allowed: false, limit: "email", retryAfterSeconds: 1 });
    // A clock set back (a corrected server time) never makes the wait longer than the hour.
    time.at(NOON - HOUR_MS);
    expect(limits.take(sender, WIFI)).toEqual({ allowed: false, limit: "email", retryAfterSeconds: 3600 });
  });

  it("holds a bounded number of counts, dropping the ones used longest ago, not the ones made first", () => {
    const limits = createEnquiryLimits(clock(NOON).now, 4);
    for (let n = 0; n < 9; n += 1) limits.take(plan("a"), WIFI);
    for (let n = 0; n < 10; n += 1) limits.take(plan("b"), "203.0.113.1");
    // "a" was counted first, and used again since: its tenth.
    expect(limits.take(plan("a"), WIFI).allowed).toBe(true);
    // Two more counts to hold: "b" and its network, used longest ago, are dropped.
    limits.take(plan("c"), "203.0.113.2");
    expect(limits.take(plan("a"), WIFI).allowed).toBe(false);
    expect(limits.take(plan("b"), "203.0.113.1").allowed).toBe(true);
  });
});

describe("an enquiry taken but not kept", () => {
  it("gives its sender's and its network's counts back, once", () => {
    const limits = createEnquiryLimits(clock(NOON).now);
    for (let n = 0; n < 9; n += 1) limits.take(guest("guest@example.test"), WIFI);
    const failed = limits.take(guest("guest@example.test"), WIFI);
    if (!failed.allowed) throw new Error("the tenth was refused");
    failed.release();
    failed.release();
    expect(limits.take(guest("guest@example.test"), WIFI).allowed).toBe(true);
    expect(limits.take(guest("guest@example.test"), WIFI).allowed).toBe(false);
    // The network's sixty: nine and one kept, one given back.
    for (let n = 0; n < 50; n += 1) expect(limits.take(guest(`other-${String(n)}@example.test`), WIFI).allowed).toBe(true);
    expect(limits.take(guest("one-more@example.test"), WIFI)).toMatchObject({ allowed: false, limit: "network" });
  });

  it("gives nothing back to a later hour's count", () => {
    const time = clock(NOON);
    const limits = createEnquiryLimits(time.now);
    const early = limits.take(guest("guest@example.test"), WIFI);
    if (!early.allowed) throw new Error("the first was refused");
    time.at(NOON + HOUR_MS);
    for (let n = 0; n < 10; n += 1) limits.take(guest("guest@example.test"), WIFI);
    early.release();
    expect(limits.take(guest("guest@example.test"), WIFI).allowed).toBe(false);
  });
});

describe("the network's wait", () => {
  it("is nothing until the network's sixty are taken, then the time left in its hour", () => {
    const time = clock(NOON);
    const limits = createEnquiryLimits(time.now);
    for (let n = 0; n < 59; n += 1) limits.take(guest(`guest-${String(n)}@example.test`), WIFI);
    expect(limits.networkWait(WIFI)).toBeNull();
    limits.take(guest("guest-59@example.test"), WIFI);
    time.at(NOON + 15 * MINUTE_MS);
    expect(limits.networkWait(WIFI)).toBe(45 * 60);
    expect(limits.networkWait(ELSEWHERE)).toBeNull();
    time.at(NOON + HOUR_MS);
    expect(limits.networkWait(WIFI)).toBeNull();
  });
});

describe("what a refused guest reads", () => {
  it.each([
    [1, "in a minute"], [60, "in a minute"], [61, "in 2 minutes"], [2220, "in 37 minutes"],
    [3540, "in 59 minutes"], [3541, "in an hour"], [3600, "in an hour"],
  ])("says %i seconds as %s, rounded up", (seconds, words) => {
    expect(sendAgainIn(seconds)).toBe(words);
  });

  it("names the limit met and the wait, in plain words", () => {
    expect(enquiryRefusal("plan", 2220)).toBe("This plan has been sent 10 times in the last hour. You can send it again in 37 minutes.");
    expect(enquiryRefusal("email", 2220)).toBe("This email address has sent 10 enquiries in the last hour. You can send another in 37 minutes.");
    expect(enquiryRefusal("network", 2400)).toBe("Many enquiries have been sent from this network in the last hour. You can send yours in 40 minutes.");
    expect(enquiryRefusal("posts", 42)).toBe("Too many enquiries are coming from this network just now. You can send yours in a minute.");
  });

  it("sends with its sentence the details a form words it from: the limit met, how many it takes, and the wait in seconds", () => {
    expect(enquiryRefusalBody("plan", 2220)).toEqual({
      error: enquiryRefusal("plan", 2220), code: "RATE_LIMITED", details: { limit: "plan", max: 10, retryAfterSeconds: 2220 },
    });
    expect(enquiryRefusalBody("email", 61).details).toEqual({ limit: "email", max: 10, retryAfterSeconds: 61 });
    expect(enquiryRefusalBody("network", 2400).details).toEqual({ limit: "network", max: 60, retryAfterSeconds: 2400 });
    expect(enquiryRefusalBody("posts", 42).details).toEqual({ limit: "posts", max: 100, retryAfterSeconds: 42 });
  });
});
