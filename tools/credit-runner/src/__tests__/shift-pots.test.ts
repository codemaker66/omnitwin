import { describe, expect, it } from "vitest";
import type { Ledger, LedgerLine } from "../shift/ledger.js";
import { choosePot, currentCycle, leftCents } from "../shift/pots.js";
import type { Pot } from "../shift/settings.js";

// Local-time dates, so the local calendar day does not depend on the runner's zone.
const day = (year: number, month: number, date: number): Date => new Date(year, month - 1, date, 12);
const NOW = day(2030, 1, 21);

const pot = (overrides: Partial<Pot> = {}): Pot => ({
  id: "pot-a",
  label: "Pot A",
  keyFile: "pot-a.key",
  grantUsd: 100,
  cycleStart: "2030-01-01",
  cycleEnd: "2030-02-01",
  reserveUsd: 10,
  confirmedNoCard: true,
  hold: null,
  ...overrides,
});

const EMPTY_LEDGER: Ledger = { lines: [], badLines: 0 };

const input = (
  pots: readonly Pot[],
  budgetCents = 600,
  running: ReadonlyMap<string, number> = new Map(),
  extra: { ledger?: Ledger; emptyUntil?: ReadonlyMap<string, string>; now?: Date } = {},
) => ({
  pots,
  ledger: extra.ledger ?? EMPTY_LEDGER,
  budgetCents,
  running,
  maxRunningPerPot: 2,
  emptyUntil: extra.emptyUntil ?? new Map<string, string>(),
  now: extra.now ?? NOW,
});

const settle = (potId: string, cycle: string, costCents: number): LedgerLine => ({
  v: 2,
  kind: "settle",
  ts: "2030-01-21T12:00:00Z",
  pot: potId,
  cycle,
  job: `job-${potId}-${cycle}-${String(costCents)}`,
  sessionId: "sesn_example",
  costCents,
  costKnown: true,
  model: "claude-example",
  requests: 1,
  inputTokens: 1,
  outputTokens: 1,
});

describe("currentCycle", () => {
  it("rolls a known cycle forward by whole months", () => {
    expect(currentCycle(pot({ cycleStart: "2029-12-01", cycleEnd: "2030-01-01" }), NOW)).toEqual({
      start: "2030-01-01",
      end: "2030-02-01",
    });
  });

  it("returns the known cycle when now is inside it", () => {
    expect(currentCycle(pot(), NOW)).toEqual({ start: "2030-01-01", end: "2030-02-01" });
  });

  it("steps back for a now before the known cycle", () => {
    const known = pot({ cycleStart: "2030-01-01", cycleEnd: "2030-02-01" });
    expect(currentCycle(known, day(2029, 8, 15))).toEqual({ start: "2029-08-01", end: "2029-09-01" });
    expect(currentCycle(known, day(2028, 12, 31))).toEqual({ start: "2028-12-01", end: "2029-01-01" });
  });

  it("clamps a 31st anchor in a short month and returns to the 31st with no drift", () => {
    const anchored = pot({ cycleStart: "2030-01-31", cycleEnd: "2030-02-28" });
    expect(currentCycle(anchored, day(2030, 2, 28)).start).toBe("2030-02-28");
    expect(currentCycle(anchored, day(2030, 3, 31)).start).toBe("2030-03-31");
    expect(currentCycle(anchored, day(2030, 4, 30)).start).toBe("2030-04-30");
    expect(currentCycle(anchored, day(2030, 5, 31)).start).toBe("2030-05-31");
  });

  it("steps back to a 31st anchor from a later month", () => {
    const anchored = pot({ cycleStart: "2030-03-31", cycleEnd: "2030-04-30" });
    expect(currentCycle(anchored, day(2030, 2, 28)).start).toBe("2030-02-28");
    expect(currentCycle(anchored, day(2030, 1, 31)).start).toBe("2030-01-31");
  });

  it("knows 2032 is a leap year", () => {
    const anchored = pot({ cycleStart: "2032-01-29", cycleEnd: "2032-02-29" });
    expect(currentCycle(anchored, day(2032, 2, 29))).toEqual({ start: "2032-02-29", end: "2032-03-29" });
    const later = pot({ cycleStart: "2031-01-31", cycleEnd: "2031-02-28" });
    expect(currentCycle(later, day(2032, 2, 29)).start).toBe("2032-02-29");
    expect(currentCycle(later, day(2031, 2, 28)).start).toBe("2031-02-28");
  });

  it("puts now exactly on a cycle's start day in the new cycle", () => {
    expect(currentCycle(pot(), day(2030, 1, 1))).toEqual({ start: "2030-01-01", end: "2030-02-01" });
  });

  it("puts now exactly on a cycle's end day in the next cycle", () => {
    expect(currentCycle(pot(), day(2030, 2, 1))).toEqual({ start: "2030-02-01", end: "2030-03-01" });
    expect(currentCycle(pot(), day(2030, 1, 31))).toEqual({ start: "2030-01-01", end: "2030-02-01" });
  });

  it("crosses a year boundary", () => {
    expect(currentCycle(pot(), day(2031, 1, 12))).toEqual({ start: "2031-01-01", end: "2031-02-01" });
  });

  it("compares on the local calendar day, whatever the time of day", () => {
    expect(currentCycle(pot(), new Date(2030, 1, 1, 0, 0, 0)).start).toBe("2030-02-01");
    expect(currentCycle(pot(), new Date(2030, 0, 31, 23, 59, 59)).start).toBe("2030-01-01");
  });
});

describe("leftCents", () => {
  it("is the grant minus what the current cycle has committed, in integer cents", () => {
    const ledger: Ledger = {
      lines: [settle("pot-a", "2030-01-01", 1234), settle("pot-a", "2029-12-01", 9999)],
      badLines: 0,
    };
    expect(leftCents(pot({ grantUsd: 100 }), ledger, NOW)).toBe(10000 - 1234);
  });

  it("rounds a fractional grant to whole cents", () => {
    expect(leftCents(pot({ grantUsd: 12.345 }), EMPTY_LEDGER, NOW)).toBe(1235);
  });
});

describe("choosePot", () => {
  // Both cycles start on the 1st; pot A's runs two months, so its credit expires later.
  const potA_ends_later = pot({ id: "pot-a", cycleStart: "2030-01-01", cycleEnd: "2030-03-01" });
  const potB_ends_sooner = pot({ id: "pot-b", cycleStart: "2030-01-01", cycleEnd: "2030-02-01" });

  it("spends the pot that ends soonest", () => {
    const c = choosePot(input([potA_ends_later, potB_ends_sooner]));
    expect(c.ok && c.pot.id).toBe("pot-b");
    expect(c.ok && c.cycle).toBe("2030-01-01");
  });

  it("breaks a tie on cycle end by id", () => {
    const c = choosePot(input([pot({ id: "pot-z" }), pot({ id: "pot-m" })]));
    expect(c.ok && c.pot.id).toBe("pot-m");
  });

  it("skips unconfirmed, held and empty pots and says why", () => {
    const unconfirmed = pot({ id: "pot-open", confirmedNoCard: false });
    const held = pot({ id: "pot-held", hold: "kept for another use" });
    const empty = pot({ id: "pot-empty" });
    const emptyUntil = new Map([["pot-empty", "2030-02-01T00:00:00Z"]]);
    const c = choosePot(input([unconfirmed, held, empty], 600, new Map(), { emptyUntil }));
    expect(c).toEqual({ ok: false, reason: expect.stringContaining("pot-held: held (kept for another use)") });
    expect(!c.ok && c.reason).toBe(
      "no pot can pay: pot-open: not confirmed (no card); pot-held: held (kept for another use); pot-empty: empty until 2030-02-01",
    );
  });

  it("lets a pot back in once its empty-until time has passed", () => {
    const emptyUntil = new Map([["pot-a", "2030-01-21T11:00:00Z"]]);
    const c = choosePot(
      input([pot({ id: "pot-a" })], 600, new Map(), { emptyUntil, now: new Date("2030-01-21T12:00:00Z") }),
    );
    expect(c.ok).toBe(true);
  });

  it("keeps the reserve: $15 left with a $10 reserve cannot take a $6 job", () => {
    const c = choosePot(input([pot({ grantUsd: 15 })], 600));
    expect(c).toEqual({ ok: false, reason: "no pot can pay: pot-a: $15.00 left, keeps $10.00, job needs $6.00" });
  });

  it("accepts a job that exactly uses the money above the reserve", () => {
    expect(choosePot(input([pot({ grantUsd: 16 })], 600)).ok).toBe(true);
  });

  it("counts the current cycle's ledger, not an old one", () => {
    const ledger: Ledger = {
      lines: [settle("pot-a", "2030-01-01", 9000), settle("pot-a", "2029-12-01", 9000)],
      badLines: 0,
    };
    const c = choosePot(input([pot({ grantUsd: 100 })], 600, new Map(), { ledger }));
    expect(c).toEqual({ ok: false, reason: "no pot can pay: pot-a: $10.00 left, keeps $10.00, job needs $6.00" });
  });

  it("respects the running limit", () => {
    const c = choosePot(input([pot({ id: "pot-a" })], 600, new Map([["pot-a", 2]])));
    expect(c).toEqual({ ok: false, reason: "no pot can pay: pot-a: 2 already running" });
  });

  it("falls through to the next pot when the soonest one is full", () => {
    const c = choosePot(input([potA_ends_later, potB_ends_sooner], 600, new Map([["pot-b", 2]])));
    expect(c.ok && c.pot.id).toBe("pot-a");
  });

  it("names the first rule a pot fails", () => {
    const both = pot({ id: "pot-both", confirmedNoCard: false, hold: "kept for another use" });
    const c = choosePot(input([both]));
    expect(!c.ok && c.reason).toBe("no pot can pay: pot-both: not confirmed (no card)");
  });

  it("says so when there are no pots", () => {
    expect(choosePot(input([]))).toEqual({ ok: false, reason: "no pot can pay: no pots" });
  });

  it("weighs a job without its own open reservation, which the new one supersedes, and every other job with it (the review's R1)", () => {
    // $40 granted, $10 kept: room for one $25 job. job-a's reserve line was written and its save failed, so job-a waits.
    const dead: LedgerLine = { v: 2, kind: "reserve", ts: "2030-01-20T12:00:00Z", pot: "pot-a", cycle: "2030-01-01", job: "job-a", amountCents: 2500 };
    const ledger: Ledger = { lines: [dead], badLines: 0 };
    // Both jobs were admitted before job-a's reserve line was written.
    const forJob = (id: string) => choosePot({ ...input([pot({ grantUsd: 40 })], 2500, new Map(), { ledger }), reserving: { id, admittedAt: "2030-01-19T09:00:00Z" } });
    expect(forJob("job-a")).toMatchObject({ ok: true, cycle: "2030-01-01" });
    // Another job is weighed with it: no job holds it, but the pot keeps its room until the cycle ends.
    expect(forJob("job-b")).toEqual({ ok: false, reason: "no pot can pay: pot-a: $15.00 left, keeps $10.00, job needs $25.00" });
    // In the next cycle it counts against nothing.
    const nextCycle = choosePot({ ...input([pot({ grantUsd: 40 })], 2500, new Map(), { ledger, now: day(2030, 2, 2) }), reserving: { id: "job-b", admittedAt: "2030-01-19T09:00:00Z" } });
    expect(nextCycle.ok).toBe(true);
  });

  it("weighs a job with an open reservation of its id made before it was admitted, an earlier job's (the review's N3)", () => {
    // job-a was building on $25 when its folder was removed; the same brief was added again a day later, so job-a waits.
    const earlier: LedgerLine = { v: 2, kind: "reserve", ts: "2030-01-20T12:00:00Z", pot: "pot-a", cycle: "2030-01-01", job: "job-a", amountCents: 2500 };
    const ledger: Ledger = { lines: [earlier], badLines: 0 };
    const again = choosePot({ ...input([pot({ grantUsd: 40 })], 2500, new Map(), { ledger }), reserving: { id: "job-a", admittedAt: "2030-01-21T09:00:00Z" } });
    expect(again).toEqual({ ok: false, reason: "no pot can pay: pot-a: $15.00 left, keeps $10.00, job needs $25.00" });
    // One made at the moment it was admitted is its own.
    const own = choosePot({ ...input([pot({ grantUsd: 40 })], 2500, new Map(), { ledger }), reserving: { id: "job-a", admittedAt: "2030-01-20T12:00:00Z" } });
    expect(own).toMatchObject({ ok: true });
  });
});
