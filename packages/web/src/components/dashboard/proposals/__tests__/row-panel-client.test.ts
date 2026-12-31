import { describe, expect, it } from "vitest";
import { addRotaDays, dueNow, scheduleOf, type DeskDeposit, type ScheduleDue, type ScheduleShare, type ScheduleStanding, type StandingPart } from "@omnitwin/types";
import { PRICE, standing } from "../../../../test/agreed-payments.js";
import { clientPartWords, leftOf } from "../../../proposal/standing-words.js";
import { rowMoney } from "../proposals-desk-format.js";
import { partLine } from "../standing-format.js";

// ---------------------------------------------------------------------------
// The desk's row, the money panel and the client's page say the same sums and
// the same days of the agreed payments, in some thousand made-up bookings, each
// read back out of the words that a person sees. That the API gives the row the
// very payments that it gives the other two is held in its own suite
// (schedule-standing.test.ts there).
// ---------------------------------------------------------------------------

// The same numbers on every run.
let seed = 20_270_429;
const next = (below: number): number => {
  seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
  return Math.floor((seed / 4_294_967_296) * below);
};
const one = <T>(of: readonly [T, ...T[]]): T => of[next(of.length)] ?? of[0];

function madeUp(): ScheduleStanding | null {
  const agreedForDay = next(4) === 0 ? null : addRotaDays("2027-05-01", next(120));
  const eventDay = next(10) < 7 ? agreedForDay : next(5) === 0 ? null : addRotaDays("2027-04-20", next(150));
  const size = 1 + next(4);
  const first = one<ScheduleDue>([{ on: "acceptance" }, { on: "before_event", days: 90 }, { on: "before_event", days: 37 }, { on: "date", date: addRotaDays("2027-03-01", next(80)) }]);
  const made = scheduleOf(Array.from({ length: size }, (_, at): { readonly share: ScheduleShare; readonly due: ScheduleDue } => ({
    share: at === size - 1 ? { of: "rest" } : { of: "percent", basisPoints: 1_000 + next(2_000) },
    due: at === 0 ? first : { on: "before_event", days: Math.max(0, 80 - at * 25 + next(5)) },
  })), PRICE.totalMinor, agreedForDay, "2027-01-01");
  if (!made.ok) return null;
  const recordedOn = addRotaDays("2027-02-20", next(60));
  const { amountMinor: whole = 0, dueOn: itsDay = null } = made.parts[0] ?? {};
  return standing({
    schedule: { parts: made.parts }, agreedForDay, eventDay, recordedOn, recordedByVenue: next(2) === 0,
    // One in ten is read on the day that its first payment falls due.
    today: next(10) === 0 && itsDay !== null && itsDay > recordedOn ? itsDay : addRotaDays(recordedOn, next(330)),
    goingAhead: next(20) > 0, heldMinor: one([0, 0, 100, 100_000, whole, whole + 5_000, 600_000, PRICE.totalMinor]),
  });
}

/** The row as the API makes it of them (standingDeposit in its desk-deposits.ts), where nothing is asked for by card. */
function onTheRow({ parts, today, goingAhead }: ScheduleStanding): DeskDeposit {
  const [first, ...others] = parts;
  if (first === undefined) throw new Error("a booking without a payment");
  const due = dueNow(others);
  const [paid, nothing] = [first.state === "paid", !goingAhead && first.heldMinor === 0];
  return {
    state: paid ? "paid" : nothing ? "not_asked" : "requested", amountMinor: nothing ? null : first.amountMinor, heldMinor: first.heldMinor, currency: "GBP",
    toCome: goingAhead && !paid, first: { ...first, today }, ...(due === null ? {} : { dueSince: { ...due, today } }),
  };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** What a person reads: the last sum, and how its day stands. The year is the day's own, or this one where none is said. */
function read(words: string, today: string): { readonly minor: number | null; readonly day: string | null; readonly how: string | null } {
  const sum = Array.from(words.matchAll(/£([\d,]+)(?:\.(\d\d))?/gu)).pop();
  const [, how = null, date, month = "", year = today.slice(0, 4)] = /\b(by|since) (\d{1,2}) ([A-Z][a-z]+)(?: (\d{4}))?/u.exec(words) ?? [];
  const dueToday = /\bdue today\b/u.test(words);
  return {
    minor: sum?.[1] === undefined ? null : Number(sum[1].replaceAll(",", "")) * 100 + Number(sum[2] ?? 0),
    day: dueToday ? today : date === undefined ? null : `${year}-${String(MONTHS.indexOf(month) + 1).padStart(2, "0")}-${date.padStart(2, "0")}`,
    how: dueToday ? "today" : how,
  };
}

it("the desk's row, the panel and the client's page say one sum and one day of each payment", () => {
  const seen = { by: 0, today: 0, since: 0, counted: 0, part: 0, none: 0, whole: 0, off: 0, single: 0, more: 0 };
  let bookings = 0;
  while (bookings < 6_000) {
    const told = madeUp();
    if (told === null) continue;
    bookings += 1;
    const { today, parts: [first, ...others] } = told;
    if (first === undefined) throw new Error("a booking without a payment");
    const [row = "", after = null] = rowMoney({ deposit: onTheRow(told) });
    const panel = (part: StandingPart): string => { const { what, stands, rest } = partLine(part, told); return [what, stands ?? rest].join(" · "); };
    const single = others.length === 0;
    seen[first.state === "paid" ? "whole" : first.state === "off" ? "off" : first.heldMinor > 0 ? "part" : "none"] += 1;
    if (single) seen.single += 1;

    if (first.state === "paid" || first.state === "off") {
      expect(row).not.toMatch(/\b(?:due|by|since)\b/u);
      expect(clientPartWords(first, told)).not.toMatch(/\bdue\b/u);
    } else {
      const [its, beside, theirs] = [read(row, today), read(panel(first), today), read(clientPartWords(first, told), today)];
      expect([row, its]).toEqual([row, { ...beside, minor: leftOf(first) }]);
      if (first.state === "due") expect(beside.minor).toBe(leftOf(first));
      if (first.dayKept || first.state === "later") expect([row, its.day]).toEqual([row, first.dueOn]);
      // The client is never said to be late with what is due on their yes, so there the day alone is held against the row's.
      if (first.on === "acceptance") expect(clientPartWords(first, told)).toContain("due on acceptance (");
      else expect([row, theirs.day, theirs.how]).toEqual([row, its.day, its.how]);
      if (first.heldMinor > 0) expect(theirs.minor).toBe(leftOf(first));
      expect(row.includes("payment in full")).toBe(single);
      seen[its.how === "by" ? "by" : its.how === "today" ? "today" : its.how === "since" ? "since" : "counted"] += 1;
    }

    const due = others.filter(({ state }) => state === "due");
    expect(after === null).toBe(due.length === 0);
    if (after !== null) {
      seen.more += 1;
      expect(Number(/^£([\d,.]+) due/u.exec(after)?.[1]?.replaceAll(",", "") ?? 0) * 100).toBeCloseTo(due.reduce((sum, part) => sum + leftOf(part), 0), 5);
      const days = due.filter(({ dayKept }) => dayKept).map((part) => read(panel(part), today).day ?? "").sort();
      expect(read(after, today).day).toBe(days[0] ?? null);
    }
  }
  // None of it holds because the case never came up.
  for (const count of Object.values(seen)) expect(count).toBeGreaterThan(30);
});

describe("the reading itself", () => {
  it("takes the last sum and its day out of the words", () => {
    expect(read("£1,000 of £6,444.90 deposit received, £5,444.90 due since 10 May", "2027-06-01")).toEqual({ minor: 544_490, day: "2027-05-10", how: "since" });
    expect(read("Second payment · £4,667.35 due today, 6 April 2027", "2027-04-06")).toEqual({ minor: 466_735, day: "2027-04-06", how: "today" });
    expect(read("£12,889.80 payment in full by 29 April 2028", "2027-06-01")).toEqual({ minor: 1_288_980, day: "2028-04-29", how: "by" });
    expect(read("deposit paid", "2027-06-01")).toEqual({ minor: null, day: null, how: null });
  });
});
