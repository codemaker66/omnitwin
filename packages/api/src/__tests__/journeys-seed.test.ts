import { readdirSync, readFileSync } from "node:fs";
import { addRotaDays, buildingBoardDay, decisionAfterStart, numbersChasedUntil, rotaInstant, rotaLocalDate, rotaWeekStartOf, supplierPassesChasedUntil } from "@omnitwin/types";
import { describe, expect, it } from "vitest";
import { ASKED_FOR, dayOfTheChangedLine, dayOfTheFinalNumbers, dayOfTheMovedHold, dayOfTheSuppliersPage, decidedBy, diaryRows, PEOPLE, WHO_DOES } from "../scripts/journeys-seed.js";

const ZONE = "Europe/London";
const QUARTER_HOUR_MS = 15 * 60_000;
const HOUR_MS = 60 * 60_000;

/** Every quarter of an hour for a fortnight from an instant. */
function fortnightFrom(start: string): readonly number[] {
  const from = Date.parse(start);
  return Array.from({ length: 14 * 24 * 4 }, (_, step) => from + step * QUARTER_HOUR_MS);
}

describe("the hold the journey of job 5 moves", () => {
  it.each([
    ["in winter", "2026-12-21T00:00:00Z"],
    ["over the night the clocks go forward", "2027-03-22T00:00:00Z"],
    ["over the night the clocks go back", "2026-10-19T00:00:00Z"],
  ])("is on another day of the week the stack is started in, %s", (_when, start) => {
    for (const now of fortnightFrom(start)) {
      const day = dayOfTheMovedHold(now);
      const noon = rotaInstant(day, 12 * 60, ZONE);
      expect(rotaWeekStartOf(noon, ZONE), new Date(now).toISOString()).toBe(rotaWeekStartOf(now, ZONE));
      expect(day, new Date(now).toISOString()).not.toBe(rotaLocalDate(now, ZONE));
    }
  });

  it("never meets today's records, from an hour before the present to five hours after, before or after its move", () => {
    for (const now of fortnightFrom("2026-12-21T00:00:00Z")) {
      const day = dayOfTheMovedHold(now);
      const from = rotaInstant(day, 12 * 60, ZONE);
      const until = rotaInstant(day, 19 * 60, ZONE);
      expect(until <= now - 2 * HOUR_MS || from >= now + 6 * HOUR_MS, new Date(now).toISOString()).toBe(true);
    }
  });

  it("is decided no later than it starts, as every hold is, and on the day asked for when that is sooner", () => {
    for (const now of fortnightFrom("2026-12-21T00:00:00Z")) {
      const startsAt = new Date(rotaInstant(dayOfTheMovedHold(now), 12 * 60, ZONE));
      expect(decisionAfterStart(decidedBy(startsAt, now + 5 * 24 * HOUR_MS), startsAt), new Date(now).toISOString()).toBe(false);
    }
    const startsAt = new Date("2026-12-24T12:00:00Z");
    expect(decidedBy(startsAt, Date.parse("2026-12-20T12:00:00Z")).toISOString()).toBe("2026-12-20T12:00:00.000Z");
  });

  it.each([
    ["Monday", "2026-12-21T10:00:00Z", "2026-12-22"],
    ["Saturday", "2026-12-26T10:00:00Z", "2026-12-27"],
    ["Sunday", "2026-12-27T10:00:00Z", "2026-12-26"],
    ["the last minute of a Sunday", "2026-12-27T23:59:00Z", "2026-12-26"],
    ["the first minute of a Monday in summer time", "2027-06-13T23:01:00Z", "2027-06-15"],
  ])("on %s is on the day next to it in that week", (_day, now, expected) => {
    expect(dayOfTheMovedHold(Date.parse(now))).toBe(expected);
  });
});

describe("the day of the sheet that job 13 changes", () => {
  // The Day Board's day turns at the hour a venue has set, and at midnight where it has set none (services/hallkeeper-day-data.ts).
  it("is one press after the day the Day Board opens on, at this venue, which has set no hour", () => {
    expect(readFileSync(new URL("../scripts/journeys-seed.ts", import.meta.url), "utf8")).not.toMatch(/venueSettings|dayBoundaryHour/u);
    for (const now of fortnightFrom("2026-12-21T00:00:00Z")) {
      expect(dayOfTheChangedLine(now), new Date(now).toISOString()).toBe(addRotaDays(buildingBoardDay(now, 0, ZONE), 1));
    }
  });

  it.each([
    ["in the night", "2026-12-29T01:15:00Z", "2026-12-30"],
    ["in the last minute of a day", "2026-12-28T23:59:00Z", "2026-12-29"],
    ["in the first hour of a day in summer time", "2027-06-13T23:30:00Z", "2027-06-15"],
  ])("%s too", (_when, now, expected) => {
    expect(dayOfTheChangedLine(Date.parse(now))).toBe(expected);
  });
});

describe("the day of the dinner dance of job 12", () => {
  it.each([
    ["in winter", "2026-12-21T00:00:00Z"],
    ["over the night the clocks go forward", "2027-03-22T00:00:00Z"],
    ["over the night the clocks go back", "2026-10-19T00:00:00Z"],
  ])("is one the first screen asks about, tomorrow too, and no day of another journey, %s", (_when, start) => {
    for (const now of fortnightFrom(start)) {
      const day = dayOfTheFinalNumbers(now);
      const today = rotaLocalDate(now, ZONE);
      expect(rotaInstant(day, 18 * 60 + 30, ZONE), new Date(now).toISOString()).toBeLessThan(numbersChasedUntil(now, ZONE));
      expect(day > rotaLocalDate(now + 26 * HOUR_MS, ZONE), new Date(now).toISOString()).toBe(true);
      expect([today, dayOfTheMovedHold(now)], new Date(now).toISOString()).not.toContain(day);
    }
  });
});

describe("the day of the dinner of job 15", () => {
  it.each([
    ["in winter", "2026-12-21T00:00:00Z"],
    ["over the night the clocks go forward", "2027-03-15T00:00:00Z"],
    ["over the night the clocks go back", "2026-10-14T00:00:00Z"],
  ])("is one the first screen looks for suppliers on, asks nothing yet about guests of, and no day of another journey, %s", (_when, start) => {
    for (const now of fortnightFrom(start)) {
      const day = dayOfTheSuppliersPage(now);
      const starts = rotaInstant(day, 18 * 60 + 30, ZONE);
      expect(starts, new Date(now).toISOString()).toBeLessThan(supplierPassesChasedUntil(now, ZONE));
      expect(rotaInstant(day, 0, ZONE), new Date(now).toISOString()).toBeGreaterThan(numbersChasedUntil(now, ZONE));
      expect([rotaLocalDate(now, ZONE), dayOfTheMovedHold(now), dayOfTheChangedLine(now), dayOfTheFinalNumbers(now)], new Date(now).toISOString()).not.toContain(day);
    }
  });
});

const folder = new URL("../../../web/e2e/journeys/", import.meta.url);
const journeys = readdirSync(folder).filter((file) => file.endsWith(".journey.ts"))
  .map((file) => ({ file, job: `job${String(Number(/^job-(\d+)-/u.exec(file)?.[1]))}`, source: readFileSync(new URL(file, folder), "utf8") }));

// Several journeys read or fill a whole day of the venue, in every room, and all of them run beside one another: one
// that finds another's booking on its day fails for nothing of its own.
describe("the days the journeys stand on", () => {
  const NOON = Date.parse("2026-12-21T12:00:00Z");
  /** The days that journeys share, and are meant to. */
  const SHARED: Readonly<Record<string, readonly string[]>> = {
    // Job 3 reads which rooms are free on it. Job 1 writes a call down and job 2 answers a letter, both about that very
    // day: neither puts anything in the Diary.
    "2031-06-14": ["job1", "job2", "job3"],
    // Proposals that stand on their own: nothing of theirs is in the Diary, and nothing reads the day.
    "2031-10-11": ["job7", "job8"],
    // The hold of job 5 is on the day beside today in its week, and the evening of job 13 on the day after the Day
    // Board's: often the same. One moves an afternoon in the Garden Room, the other changes a sheet of the hall, and
    // neither reads what else is on that day.
    "2026-12-22": ["job13", "job5"],
  };

  /** Every day a booking is on, by the venue's clock: one that ends at midnight is not on the day that begins then. */
  function daysOf({ startsAt, endsAt }: { readonly startsAt: Date; readonly endsAt: Date }): readonly string[] {
    return [rotaLocalDate(startsAt.getTime(), ZONE), rotaLocalDate(endsAt.getTime() - 1, ZONE)];
  }

  /** The days a journey's own words name: "14 June 2031", "Sat 20 Sep 2025". */
  function daysNamed(source: string): readonly string[] {
    return [...source.matchAll(/\b(\d{1,2}) ((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*) (20\d\d)\b/gu)]
      .map(([, day, month, year]) => new Date(`${String(day)} ${String(month)} ${String(year)} 12:00 UTC`).toISOString().slice(0, 10));
  }

  it("are each one journey's own, but for those that are shared on purpose", () => {
    const stands = new Map<string, Set<string>>();
    const on = (job: string, days: readonly string[]): void => {
      for (const day of days) stands.set(day, (stands.get(day) ?? new Set()).add(job));
    };
    for (const [job, day] of Object.entries(ASKED_FOR)) on(job, [day]);
    // Under "today", what jobs 16, 17, 18 and 20 read together: whatever day the stack is started on, and nobody else's.
    for (const [job, rows] of Object.entries(diaryRows(NOON))) for (const row of rows) on(job, daysOf(row));
    for (const { job, source } of journeys) on(job, daysNamed(source));
    expect(stands.get("2025-09-20"), "job 10's words and its booking").toEqual(new Set(["job10"]));
    const shared = [...stands].filter(([, jobs]) => jobs.size > 1).map(([day, jobs]) => [day, [...jobs].sort()]);
    expect(Object.fromEntries(shared)).toEqual(SHARED);
  });
});

// The API answers each person a hundred questions a minute, and the journeys do a day's work in two.
describe("who does each journey's job", () => {
  it("is somebody nobody else is, at an address that reaches nobody", () => {
    const everybody = [...Object.values(PEOPLE), ...Object.values(WHO_DOES)];
    for (const of of ["id", "email", "name"] as const) expect(new Set(everybody.map((one) => one[of])).size, of).toBe(everybody.length);
    for (const one of everybody) expect(one.email).toMatch(/^[a-z.]+@example\.test$/u);
    // Everybody who does a job works at the venue. The client that job 21 lets in belongs to none.
    for (const one of Object.values(WHO_DOES)) expect(one.venueId, one.name).toBe(one === WHO_DOES.job21Client ? null : PEOPLE.admin.venueId);
  });

  it.each(journeys)("$file signs in as its own person and as no other journey's", ({ job, source }) => {
    const signedIn = [...source.matchAll(/\bsignIn\(\w+, ([\w.]+)/gu)].map((found) => found[1] ?? "");
    expect(signedIn).toContain(`whoDoes.${job}`);
    for (const one of signedIn) expect(one).toMatch(new RegExp(`^whoDoes\\.${job}(?!\\d)`, "u"));
  });

  it("is nobody without a journey", () => {
    const called = (who: string): boolean => journeys.some(({ source }) => new RegExp(`\\bsignIn\\(\\w+, whoDoes\\.${who}\\b`, "u").test(source));
    expect(Object.keys(WHO_DOES).filter((who) => !called(who))).toEqual([]);
  });
});
