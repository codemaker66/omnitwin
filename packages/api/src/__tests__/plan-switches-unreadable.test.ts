import { beforeEach, describe, expect, it, vi } from "vitest";
import { SWITCHES_CLOSED, SwitchesUnreadable, goingByTheSwitches, type PlanSwitches, type ReadPlanSwitches, type Transaction } from "../services/plan-access.js";
import { readPlanSwitches } from "../services/plan-switches.js";

// ---------------------------------------------------------------------------
// The switches that open saving and sending when they cannot be read (T-926,
// T-1052), without a database: which failures say so, and what is done then.
// What a plan's load, its state, a save and a new plan are answered when the
// table is really not there is plan-switches-postgres.test.ts.
// ---------------------------------------------------------------------------

const reported = vi.hoisted(() => vi.fn());
vi.mock("../observability/sentry.js", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), captureBackgroundError: reported }));
beforeEach(() => { reported.mockClear(); });

/** A transaction in which the read of the switches ends as given: with a row, or with an error of the database's as drizzle hands it on. */
const reading = (ends: () => Promise<unknown>): Transaction => ({ select: () => ({ from: () => ({ limit: ends }) }) }) as never;
const failure = (code?: string): Error => new Error("Failed query", { cause: Object.assign(new Error("the database's own words"), code === undefined ? {} : { code }) });
const failing = (error: Error): Promise<unknown> => readPlanSwitches(reading(() => Promise.reject(error))).then(() => "read", (thrown: unknown) => thrown);

describe("the switches that open saving and sending, when they cannot be read", () => {
  it("open only by the word this version knows, each by its own", async () => {
    const read = (row: Readonly<Record<string, string>> | null) => readPlanSwitches(reading(() => Promise.resolve(row === null ? [] : [row])));
    expect(await read(null)).toEqual(SWITCHES_CLOSED);
    for (const saveRoute of ["open", "closed", "ajar"]) {
      for (const sendRoute of ["open", "closed", "ajar"]) {
        expect(await read({ saveRoute, sendRoute }), `${saveRoute} ${sendRoute}`).toEqual({
          ...SWITCHES_CLOSED, saveRoute: saveRoute === "open" ? "open" : "closed", sendRoute: sendRoute === "open" ? "open" : "closed",
        });
      }
    }
    // Closed is what they are until somebody opens one: that is said here once, and not by the constant alone.
    expect(SWITCHES_CLOSED).toEqual({ saveRoute: "closed", adoption: "closed", adoptionPlanIds: new Set(), sendRoute: "closed" });
  });

  it.each([["42P01", "the table is not there"], ["42703", "a column is not there"], ["42501", "it may not be read"], ["XX001", "it is damaged"]])(
    "%s says that they cannot be read: %s", async (code) => {
      const error = failure(code);
      const thrown = await failing(error);
      expect(thrown).toBeInstanceOf(SwitchesUnreadable);
      expect(thrown).toMatchObject({ sqlState: code, cause: error });
      expect((thrown as Error).message).not.toContain("the database's own words");
    });

  it.each([
    ["08006", "the connection dropped"], ["57P01", "the server is stopping"], ["57014", "the wait was too long"], ["53300", "there are too many connections"], ["40P01", "a deadlock"], [undefined, "no answer came"],
  ])("%s is left as it is, because it passes: %s", async (code, _why) => {
    const error = failure(code);
    expect(await failing(error)).toBe(error);
  });
});

describe("what goes by the switches", () => {
  const OPEN: PlanSwitches = { ...SWITCHES_CLOSED, saveRoute: "open", sendRoute: "open" };
  const log = { error: vi.fn() };
  beforeEach(() => { log.error.mockClear(); });
  /** Does what a route does: reads the switches in a transaction of its own, and answers by them. */
  const answering = (switches: ReadPlanSwitches, tried: string[] = []): Promise<string> => goingByTheSwitches(switches, log as never, async (read) => {
    tried.push("a transaction");
    const { saveRoute, sendRoute } = await read({} as never);
    return `saving ${saveRoute}, sending ${sendRoute}`;
  });

  it("is done once while they can be read", async () => {
    const tried: string[] = [];
    expect(await answering(() => Promise.resolve(OPEN), tried)).toBe("saving open, sending open");
    expect([tried.length, log.error.mock.calls.length, reported.mock.calls.length]).toEqual([1, 0, 0]);
  });

  it("is done again as with every one closed when they cannot be, and that is logged once and reported", async () => {
    const tried: string[] = [];
    const error = new SwitchesUnreadable("42P01", failure("42P01"));
    expect(await answering(() => Promise.reject(error), tried)).toBe("saving closed, sending closed");
    expect(tried).toHaveLength(2);
    expect(log.error.mock.calls).toEqual([[{ event: "plan.switches_unreadable", sqlState: "42P01" }, expect.any(String)]]);
    expect(reported.mock.calls).toEqual([[error, { "plan.switches": "unreadable" }]]);
  });

  it("fails as it did for any other failure, and is not done twice", async () => {
    const tried: string[] = [];
    const error = failure("08006");
    await expect(answering(() => Promise.reject(error), tried)).rejects.toBe(error);
    expect([tried.length, log.error.mock.calls.length, reported.mock.calls.length]).toEqual([1, 0, 0]);
  });
});
