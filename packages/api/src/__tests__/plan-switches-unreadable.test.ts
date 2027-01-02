import { beforeEach, describe, expect, it, vi } from "vitest";
import { SWITCHES_CLOSED, SwitchesUnreadable, goingByTheSwitches, type PlanSwitches, type ReadPlanSwitches, type Transaction } from "../services/plan-access.js";
import { readPlanSwitches } from "../services/plan-switches.js";

// ---------------------------------------------------------------------------
// The switches that open saving, sending and keeping guests with a plan when
// they cannot be read (T-926, T-1052), without a database: which failures say so, and what is done then.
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

describe("the switches that open saving, sending and keeping guests, when they cannot be read", () => {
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
    for (const guestsRoute of ["open", "closed", "ajar"]) {
      expect(await read({ saveRoute: "closed", sendRoute: "closed", guestsRoute }), guestsRoute).toEqual({ ...SWITCHES_CLOSED, guestsRoute: guestsRoute === "open" ? "open" : "closed" });
      expect((await read({ saveRoute: guestsRoute, sendRoute: guestsRoute, guestsRoute: "closed" })).guestsRoute, guestsRoute).toBe("closed");
    }
    // Closed is what they are until somebody opens one: that is said here once, and not by the constant alone.
    expect(SWITCHES_CLOSED).toEqual({ saveRoute: "closed", adoption: "closed", adoptionPlanIds: new Set(), sendRoute: "closed", guestsRoute: "closed" });
  });

  it("adoption is read as it stands, whatever the save route says: closed, open to the plans named, or open; any other word closes it", async () => {
    const plans = ["5e4f0a2c-7b1d-4c3e-9f20-6a8b1c2d3e4f", "0b7c4e21-6f3a-4d58-9e12-a4c7f0d3b601"];
    for (const saveRoute of ["closed", "open"] as const) {
      const read = async (adoption: string) => {
        const { adoption: word, adoptionPlanIds, ...rest } = await readPlanSwitches(reading(() => Promise.resolve([{ saveRoute, adoption, adoptionPlanIds: plans }])));
        expect(rest).toMatchObject({ saveRoute });
        return [word, [...adoptionPlanIds]];
      };
      expect(await read("closed")).toEqual(["closed", []]);
      expect(await read("named")).toEqual(["named", plans]);
      // Open to every plan needs no list, and one left beside the word means nothing.
      expect(await read("open")).toEqual(["open", []]);
      for (const word of ["some", "", "OPEN", "Named"]) expect(await read(word), word).toEqual(["closed", []]);
    }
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
