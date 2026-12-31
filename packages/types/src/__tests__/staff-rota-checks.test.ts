import { describe, expect, it } from "vitest";
import {
  addRotaDays,
  checkRotaWorkingTime,
  resolveRotaTimeZone,
  rotaClock,
  rotaDurationShort,
  rotaDurationWords,
  rotaExtentCovers,
  rotaInstant,
  rotaLocalDate,
  rotaMondayOf,
  rotaNoticeHours,
  rotaPublishBlocks,
  rotaRightToWorkRefusal,
  rotaSaveBlocks,
  rotaWeekBounds,
  rotaWeekStartOf,
  withKeptWarnings,
  type RotaCheckAbsence,
  type RotaCheckPerson,
  type RotaCheckShift,
  type RotaFinding,
} from "../staff-rota-checks.js";
import type { RotaKeptWarning, RotaShiftStatus, RotaSkill } from "../staff-rota.js";

// ---------------------------------------------------------------------------
// The rota's working-time checks: each rule in the venue's own clock, in the
// words a veteran would use, with the two legal blocks kept apart from the
// warnings a manager may keep with a reason.
// ---------------------------------------------------------------------------

const LONDON = "Europe/London";
const HOUR = 3_600_000;

const MORAG: RotaCheckPerson = {
  displayName: "Morag",
  turns18On: null,
  barTrainedOn: "2025-03-01",
  rightToWorkCheckedOn: "2025-02-01",
  rightToWorkExpiresOn: null,
  workingTimeOptOut: false,
};

const AILEEN: RotaCheckPerson = { ...MORAG, displayName: "Aileen", turns18On: "2027-06-01" };

let counter = 0;
/** A shift on the venue's clock: `date` at `from` to `to` ("HH:MM"; a `to`
 *  at or before `from` runs past midnight). */
function shift(date: string, from: string, to: string, options: {
  readonly role?: RotaSkill; readonly breakMinutes?: number; readonly status?: RotaShiftStatus; readonly id?: string;
} = {}): RotaCheckShift {
  counter += 1;
  const minutes = (clock: string): number => {
    const [hours = 0, mins = 0] = clock.split(":").map(Number);
    return hours * 60 + mins;
  };
  const start = minutes(from);
  let end = minutes(to);
  if (end <= start) end += 24 * 60;
  return {
    id: options.id ?? `shift-${String(counter).padStart(4, "0")}`,
    role: options.role ?? "setup",
    startsAt: new Date(rotaInstant(date, start, LONDON)).toISOString(),
    endsAt: new Date(rotaInstant(date, end, LONDON)).toISOString(),
    breakMinutes: options.breakMinutes ?? 0,
    status: options.status ?? "draft",
  };
}

function check(person: RotaCheckPerson, shifts: readonly RotaCheckShift[], absences: readonly RotaCheckAbsence[] = []) {
  return checkRotaWorkingTime({ person, shifts, absences, timeZone: LONDON });
}

function codes(findings: readonly RotaFinding[] | undefined): string[] {
  return (findings ?? []).map((finding) => finding.code);
}

describe("the venue's clock", () => {
  it("reads times in the venue's zone, summer and winter", () => {
    expect(new Date(rotaInstant("2026-10-10", 8 * 60, LONDON)).toISOString()).toBe("2026-10-10T07:00:00.000Z");
    expect(new Date(rotaInstant("2026-11-07", 8 * 60, LONDON)).toISOString()).toBe("2026-11-07T08:00:00.000Z");
    expect(rotaLocalDate(Date.parse("2026-10-10T23:30:00Z"), LONDON)).toBe("2026-10-11");
    expect(rotaClock(Date.parse("2026-07-01T17:00:00Z"), LONDON)).toBe("18:00");
    expect(rotaClock(Date.parse("2026-07-01T17:00:00Z"), "America/New_York")).toBe("13:00");
  });

  it("gives a week with a clock change its real length", () => {
    const autumn = rotaWeekBounds("2026-10-19", LONDON);
    expect((autumn.toMs - autumn.fromMs) / HOUR).toBe(169);
    const spring = rotaWeekBounds("2026-03-23", LONDON);
    expect((spring.toMs - spring.fromMs) / HOUR).toBe(167);
    const ordinary = rotaWeekBounds("2026-10-05", LONDON);
    expect(new Date(ordinary.fromMs).toISOString()).toBe("2026-10-04T23:00:00.000Z");
    expect((ordinary.toMs - ordinary.fromMs) / HOUR).toBe(168);
  });

  it("finds the Monday of a week, by the venue's calendar", () => {
    expect(rotaMondayOf("2026-10-11")).toBe("2026-10-05");
    expect(rotaMondayOf("2026-10-05")).toBe("2026-10-05");
    expect(addRotaDays("2026-12-30", 3)).toBe("2027-01-02");
    // 23:30 UTC on Sunday is already Monday in a British summer.
    expect(rotaWeekStartOf(Date.parse("2026-10-11T23:30:00Z"), LONDON)).toBe("2026-10-12");
  });

  it("falls back to Europe/London for a zone it cannot read", () => {
    expect(resolveRotaTimeZone("Nowhere/Atlantis")).toBe(LONDON);
    expect(resolveRotaTimeZone(null)).toBe(LONDON);
    expect(resolveRotaTimeZone("Europe/Dublin")).toBe("Europe/Dublin");
  });

  it("says durations the way people do", () => {
    expect(rotaDurationWords(9 * 60)).toBe("9 hours");
    expect(rotaDurationWords(61)).toBe("1 hour 1 minute");
    expect(rotaDurationWords(45)).toBe("45 minutes");
    expect(rotaDurationShort(9 * 60 + 30)).toBe("9 h 30");
    expect(rotaDurationShort(45)).toBe("45 min");
  });

  it("counts notice in whole hours, and none once a shift has begun", () => {
    const start = Date.parse("2026-10-10T07:00:00Z");
    expect(rotaNoticeHours(start - 30.9 * HOUR, start)).toBe(30);
    expect(rotaNoticeHours(start + HOUR, start)).toBe(0);
  });
});

describe("rest between shifts", () => {
  it("says what is short, in the venue's words", () => {
    const friday = shift("2026-10-09", "17:00", "23:30", { role: "bar", breakMinutes: 20 });
    const saturday = shift("2026-10-10", "08:30", "16:00", { breakMinutes: 20 });
    const found = check(MORAG, [friday, saturday]);
    expect(found.get(friday.id)).toBeUndefined();
    expect(found.get(saturday.id)).toEqual([{
      code: "short_rest", severity: "warning",
      message: "Morag would have 9 hours between Friday's bar shift and Saturday's set-up; 11 are needed.",
      short: "9 h rest before; 11 needed",
      extent: [{ about: friday.id, over: 120 }],
    }]);
  });

  it("is content with exactly 11 hours, and asks 12 for an under-18", () => {
    const evening = shift("2026-10-09", "12:00", "21:00", { breakMinutes: 30 });
    const morning = shift("2026-10-10", "08:00", "12:00");
    expect(codes(check(MORAG, [evening, morning]).get(morning.id))).toEqual([]);
    const young = check(AILEEN, [evening, morning]).get(morning.id);
    expect(young?.[0]?.message).toBe("Aileen would have 11 hours between Friday's set-up and Saturday's set-up; 12 are needed for someone under 18.");
  });

  it("treats a split shift within one day as one working day", () => {
    // The daily rest falls between working days, not in the gap of a split.
    const early = shift("2026-10-10", "06:00", "10:00");
    const late = shift("2026-10-10", "18:00", "23:00", { role: "bar" });
    const found = check(MORAG, [early, late]);
    expect([...found.values()].flat()).toEqual([]);
    // A late finish belongs to the day it started: 02:00 to 09:00 is short.
    const night = shift("2026-10-09", "18:00", "02:00", { breakMinutes: 30 });
    const next = shift("2026-10-10", "09:00", "13:00");
    expect(check(MORAG, [night, next]).get(next.id)?.[0]?.message)
      .toBe("Morag would have 7 hours between Friday's set-up and Saturday's set-up; 11 are needed.");
  });

  it("measures real hours across the autumn clock change, never wall-clock sums", () => {
    // 23:00 BST to 09:00 GMT reads as 10 hours on a clock face but is 11.
    const saturday = shift("2026-10-24", "15:00", "23:00", { breakMinutes: 20 });
    const sunday = shift("2026-10-25", "09:00", "13:00");
    expect(sunday.startsAt).toBe("2026-10-25T09:00:00.000Z");
    expect(codes(check(MORAG, [saturday, sunday]).get(sunday.id))).toEqual([]);
  });

  it("says when two shifts overlap, rather than counting rest", () => {
    const one = shift("2026-10-10", "12:00", "18:00");
    const two = shift("2026-10-10", "17:00", "23:00", { role: "bar" });
    expect(check(MORAG, [one, two]).get(two.id)).toEqual([{
      code: "double_booked", severity: "warning",
      message: "Morag is also on Saturday's set-up, 12:00 to 18:00.",
      short: "Overlaps another shift",
      extent: [{ about: one.id, over: 60 }],
    }, {
      // Eleven hours on end are too long whether or not the hour they share is put right.
      code: "no_break", severity: "warning",
      message: "Morag's shifts on Saturday run on from each other, 12:00 to 23:00, with no break; 20 minutes are needed over 6 hours.",
      short: "No break; 20 min needed",
      extent: [{ about: "hours without a break", over: 680 }],
    }]);
  });

  it("ignores a cancelled shift", () => {
    const cancelled = shift("2026-10-09", "17:00", "23:30", { status: "cancelled" });
    const saturday = shift("2026-10-10", "08:30", "16:00", { breakMinutes: 20 });
    expect(codes(check(MORAG, [cancelled, saturday]).get(saturday.id))).toEqual([]);
  });
});

describe("breaks within a shift", () => {
  it("asks for 20 minutes over six hours' work", () => {
    const long = shift("2026-10-10", "09:00", "17:30");
    expect(check(MORAG, [long]).get(long.id)).toEqual([{
      code: "no_break", severity: "warning",
      message: "Morag's set-up on Saturday runs 8 hours 30 minutes with no break; 20 minutes are needed over 6 hours.",
      short: "No break; 20 min needed",
      extent: [{ about: "hours without a break", over: 530 }],
    }]);
    const rested = shift("2026-10-10", "09:00", "17:30", { breakMinutes: 20 });
    expect(codes(check(MORAG, [rested]).get(rested.id))).toEqual([]);
    const six = shift("2026-10-10", "09:00", "15:00");
    expect(codes(check(MORAG, [six]).get(six.id))).toEqual([]);
  });

  it("asks an under-18 for 30 minutes over four and a half hours", () => {
    const five = shift("2026-10-10", "10:00", "15:20", { breakMinutes: 20 });
    expect(check(AILEEN, [five]).get(five.id)?.[0]?.message)
      .toBe("Aileen's set-up on Saturday runs 5 hours 20 minutes with a 20-minute break; as Aileen is under 18, 30 minutes are needed over 4 hours 30 minutes.");
  });

  it("reads shifts that run on from each other as one stretch of work", () => {
    const setUp = shift("2026-10-10", "09:00", "13:00");
    const bar = shift("2026-10-10", "13:00", "17:00", { role: "bar" });
    const found = check(MORAG, [setUp, bar]);
    // Said once, on the last shift of the stretch.
    expect([...found.keys()]).toEqual([bar.id]);
    expect(found.get(bar.id)).toEqual([{
      code: "no_break", severity: "warning",
      message: "Morag's shifts on Saturday run on from each other, 09:00 to 17:00, with no break; 20 minutes are needed over 6 hours.",
      short: "No break; 20 min needed",
      extent: [{ about: "hours without a break", over: 500 }],
    }]);
    // At the limit is not over it.
    const short = shift("2026-10-10", "13:00", "15:00", { role: "bar" });
    expect([...check(MORAG, [setUp, short]).values()].flat()).toEqual([]);
  });

  it("is content with one long enough break in the stretch, or between two of its shifts", () => {
    const rested = shift("2026-10-10", "09:00", "13:00", { breakMinutes: 20 });
    const bar = shift("2026-10-10", "13:00", "17:00", { role: "bar" });
    expect([...check(MORAG, [rested, bar]).values()].flat()).toEqual([]);
    const restedLater = shift("2026-10-10", "13:00", "17:00", { role: "bar", breakMinutes: 20 });
    expect([...check(MORAG, [shift("2026-10-10", "09:00", "13:00"), restedLater]).values()].flat()).toEqual([]);
    const afterAGap = shift("2026-10-10", "13:20", "17:20", { role: "bar" });
    expect([...check(MORAG, [shift("2026-10-10", "09:00", "13:00"), afterAGap]).values()].flat()).toEqual([]);
  });

  it("starts a new stretch after a gap as long as the break, and after a night", () => {
    const early = shift("2026-10-10", "09:00", "11:00");
    const setUp = shift("2026-10-10", "11:20", "15:00");
    const bar = shift("2026-10-10", "15:00", "18:20", { role: "bar" });
    expect(check(MORAG, [early, setUp, bar]).get(bar.id)?.map((finding) => finding.message))
      .toEqual(["Morag's shifts on Saturday run on from each other, 11:20 to 18:20, with no break; 20 minutes are needed over 6 hours."]);
    const sunday = [shift("2026-10-11", "09:00", "13:00"), shift("2026-10-11", "13:00", "16:00", { role: "bar" })];
    expect([...check(MORAG, [early, ...sunday]).keys()]).toEqual([sunday[1]?.id]);
  });

  it("does not add up breaks that are each too short", () => {
    const one = shift("2026-10-10", "09:00", "13:00", { breakMinutes: 10 });
    const two = shift("2026-10-10", "13:15", "17:15", { role: "bar", breakMinutes: 10 });
    expect(check(MORAG, [one, two]).get(two.id)).toEqual([{
      code: "no_break", severity: "warning",
      message: "Morag's shifts on Saturday run on from each other, 09:00 to 17:15, with no break longer than 15 minutes; 20 minutes are needed over 6 hours.",
      short: "Break 15 min; 20 needed",
      extent: [{ about: "hours without a break", over: 500 }],
    }]);
  });

  it("holds an under-18 to 30 minutes over four and a half hours across shifts, a stretch past midnight included for an adult", () => {
    const morning = shift("2026-10-10", "09:00", "12:00");
    const afternoon = shift("2026-10-10", "12:20", "15:20");
    expect(check(AILEEN, [morning, afternoon]).get(afternoon.id)?.map((finding) => finding.message))
      .toEqual(["Aileen's shifts on Saturday run on from each other, 09:00 to 15:20, with no break longer than 20 minutes; as Aileen is under 18, 30 minutes are needed over 4 hours 30 minutes."]);
    const evening = shift("2026-10-10", "19:00", "00:00", { role: "bar" });
    const lockUp = shift("2026-10-11", "00:00", "03:00");
    expect(check(MORAG, [evening, lockUp]).get(lockUp.id)?.find((finding) => finding.code === "no_break")?.message)
      .toBe("Morag's shifts on Saturday run on from each other, 19:00 to 03:00, with no break; 20 minutes are needed over 6 hours.");
  });

  it("speaks once for a stretch, on its last shift and for the whole of it, and still for each shift too long on its own", () => {
    const long = shift("2026-10-10", "08:00", "15:00");
    const after = shift("2026-10-10", "15:00", "18:00", { role: "bar" });
    const said = check(MORAG, [long, after]);
    expect(said.get(long.id)?.map((finding) => finding.message))
      .toEqual(["Morag's set-up on Saturday runs 7 hours with no break; 20 minutes are needed over 6 hours."]);
    expect(said.get(after.id)?.map((finding) => finding.message))
      .toEqual(["Morag's shifts on Saturday run on from each other, 08:00 to 18:00, with no break; 20 minutes are needed over 6 hours."]);
    // The last one too long as well: one warning on it, for the most there is.
    const longToo = shift("2026-10-10", "15:00", "22:00", { role: "bar" });
    expect(check(MORAG, [long, longToo]).get(longToo.id)?.map((finding) => finding.message))
      .toEqual(["Morag's shifts on Saturday run on from each other, 08:00 to 22:00, with no break; 20 minutes are needed over 6 hours."]);
    // Three short ones, over the limit from the second on: said once, on the third.
    const three = [shift("2026-10-10", "09:00", "13:00"), shift("2026-10-10", "13:00", "16:00"), shift("2026-10-10", "16:00", "18:00")];
    expect([...check(MORAG, three).keys()]).toEqual([three[2]?.id]);
    // The next day's stretch says its own, and leaves this one its warning.
    const nextDay = [shift("2026-10-11", "11:00", "15:00"), shift("2026-10-11", "15:00", "19:00", { role: "bar" })];
    expect([...check(MORAG, [...three, ...nextDay])].filter(([, said]) => codes(said).includes("no_break")).map(([id]) => id)).toEqual([three[2]?.id, nextDay[1]?.id]);
    // A last one with a long enough break in it does not take the warning away.
    const restedLast = shift("2026-10-10", "16:00", "21:00", { breakMinutes: 30 });
    expect([...check(MORAG, [...three.slice(0, 2), restedLast]).keys()]).toEqual([three[1]?.id]);
    // One that overlaps says it too where it makes the stretch longer, and leaves it where it was where it does not.
    const over = shift("2026-10-10", "15:30", "18:00", { role: "bar" });
    const clashing = check(MORAG, [...three.slice(0, 2), over]);
    expect([codes(clashing.get(three[1]?.id ?? "")), codes(clashing.get(over.id))]).toEqual([[], ["double_booked", "no_break"]]);
    const within = shift("2026-10-10", "14:00", "16:00", { role: "bar" });
    const covered = check(MORAG, [...three.slice(0, 2), within]);
    expect([codes(covered.get(three[1]?.id ?? "")), codes(covered.get(within.id))]).toEqual([["no_break"], ["double_booked"]]);
  });

  it("names every shift it overlaps, three at most by name, within the length a warning may have", () => {
    const first = shift("2026-10-10", "09:00", "13:00");
    const second = shift("2026-10-10", "11:00", "16:00", { role: "bar" });
    const last = shift("2026-10-10", "12:30", "17:00", { role: "first_aid" });
    const both = check(MORAG, [last, second, first]).get(last.id)?.find((finding) => finding.code === "double_booked");
    expect(both?.message).toMatch(/^Morag is also on Saturday's set-up, 09:00 to 13:00, and on Saturday's .+, 11:00 to 16:00\.$/u);
    expect(both?.short).toBe("Overlaps 2 other shifts");
    expect(both?.extent).toEqual([{ about: first.id, over: 30 }, { about: second.id, over: 210 }]);
    const many = Array.from({ length: 6 }, (_, at) => shift("2026-10-10", `09:0${String(at)}`, "13:00", { id: `cover-${String(at)}` }));
    const long = check({ ...MORAG, displayName: "M".repeat(120) }, [...many, last]).get(last.id)?.find((finding) => finding.code === "double_booked");
    expect(long?.message).toContain(", and 4 more shifts.");
    expect(long?.message.length).toBeLessThanOrEqual(400);
    expect(long?.extent).toHaveLength(6);
  });

  it("leaves a double booking to its own words, and counts its hours once", () => {
    // Duty manager all morning, first-aid cover inside it, then the bar.
    const duty = shift("2026-10-10", "09:00", "14:00", { role: "duty_manager" });
    const cover = shift("2026-10-10", "10:00", "12:00", { role: "first_aid" });
    const bar = shift("2026-10-10", "14:00", "15:00", { role: "bar" });
    const six = check(MORAG, [duty, cover, bar]);
    expect(codes(six.get(cover.id))).toEqual(["double_booked"]);
    expect(six.has(bar.id)).toBe(false);
    const later = shift("2026-10-10", "14:00", "16:00", { role: "bar" });
    expect(codes(check(MORAG, [duty, cover, later]).get(later.id))).toEqual(["no_break"]);
  });
});

describe("a day off in each week", () => {
  it("keeps quiet for six days on and Sunday off", () => {
    const week = ["2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08", "2026-10-09", "2026-10-10"]
      .map((date) => shift(date, "09:00", "17:00", { breakMinutes: 30 }));
    const found = check(MORAG, week);
    expect([...found.values()].flat()).toEqual([]);
  });

  it("speaks on the week's last shift when there is no 24 hours off", () => {
    const week = ["2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08", "2026-10-09", "2026-10-10", "2026-10-11"]
      .map((date) => shift(date, "09:00", "17:00", { breakMinutes: 30 }));
    const found = check(MORAG, week);
    const last = week[6];
    if (last === undefined) throw new Error("expected seven shifts");
    expect(found.get(last.id)).toEqual([{
      code: "no_day_off", severity: "warning",
      message: "Morag would not have 24 hours off in the week of 5 October; the longest break is 16 hours.",
      short: "No 24 hours off this week",
      extent: [{ about: "2026-10-05", over: 480 }],
    }]);
    expect([...found.keys()]).toEqual([last.id]);
  });

  it("asks 48 hours off for an under-18", () => {
    const week = ["2026-10-05", "2026-10-06", "2026-10-08", "2026-10-10", "2026-10-11"]
      .map((date) => shift(date, "10:00", "14:00"));
    const last = week[4];
    if (last === undefined) throw new Error("expected five shifts");
    expect(codes(check(AILEEN, week).get(last.id))).toEqual(["no_day_off"]);
    expect(codes(check(MORAG, week).get(last.id))).toEqual([]);
  });
});

describe("the 48-hour average", () => {
  function heavyWeeks(weeks: number): RotaCheckShift[] {
    const out: RotaCheckShift[] = [];
    for (let week = 0; week < weeks; week += 1) {
      const monday = addRotaDays("2026-06-15", 7 * week);
      for (let day = 0; day < 5; day += 1) out.push(shift(addRotaDays(monday, day), "08:00", "18:30", { breakMinutes: 30 }));
    }
    return out;
  }

  it("warns when seventeen weeks average over 48 hours", () => {
    const shifts = heavyWeeks(17);
    const found = check(MORAG, shifts);
    const last = shifts[shifts.length - 1];
    if (last === undefined) throw new Error("expected shifts");
    expect(found.get(last.id)).toEqual([{
      code: "long_average", severity: "warning",
      message: "Morag's hours would average 50 a week over the 17 weeks to 11 October; the limit is 48 unless Morag opts out in writing.",
      short: "Averages 50 hours a week",
      extent: [{ about: "2026-10-05", over: 120 }],
    }]);
  });

  it("keeps quiet for someone who has opted out, and over a shorter record", () => {
    const shifts = heavyWeeks(17);
    expect([...check({ ...MORAG, workingTimeOptOut: true }, shifts).values()].flat()).toEqual([]);
    // Two heavy weeks alone average under 48 over seventeen.
    expect([...check(MORAG, heavyWeeks(2)).values()].flat()).toEqual([]);
  });
});

describe("under-18s", () => {
  it("never between midnight and 04:00: a block, not a warning", () => {
    const late = shift("2026-10-10", "20:00", "01:00", { breakMinutes: 30 });
    const found = check(AILEEN, [late]).get(late.id) ?? [];
    expect(found.map((finding) => [finding.code, finding.severity])).toEqual([["young_small_hours", "block"]]);
    expect(found[0]?.message).toBe("Aileen is under 18, so cannot work between midnight and 04:00. This shift runs 20:00 to 01:00.");
    expect(rotaSaveBlocks(found)).toHaveLength(1);
    // An adult may work it.
    expect(codes(check(MORAG, [late]).get(late.id))).toEqual([]);
  });

  it("counts the hours after midnight as an adult's on the day they turn 18", () => {
    const late = shift("2026-10-10", "20:00", "03:00", { breakMinutes: 30 });
    const eve = check({ ...AILEEN, turns18On: "2026-10-11" }, [late]).get(late.id) ?? [];
    expect(rotaSaveBlocks(eve)).toEqual([]);
    // Still under 18 from 22:00 to midnight, and told so.
    expect(codes(eve)).toEqual(["young_night"]);
    const dayTooYoung = check({ ...AILEEN, turns18On: "2026-10-12" }, [late]).get(late.id) ?? [];
    expect(rotaSaveBlocks(dayTooYoung)).toHaveLength(1);
    // The small hours of the day before the birthday are still barred.
    const early = shift("2026-10-10", "02:00", "05:00");
    expect(rotaSaveBlocks(check({ ...AILEEN, turns18On: "2026-10-11" }, [early]).get(early.id) ?? [])).toHaveLength(1);
  });

  it("warns on work between 22:00 and 06:00", () => {
    const evening = shift("2026-10-10", "19:00", "23:00");
    expect(codes(check(AILEEN, [evening]).get(evening.id))).toEqual(["young_night"]);
    const dawn = shift("2026-10-10", "05:00", "09:00");
    expect(codes(check(AILEEN, [dawn]).get(dawn.id))).toEqual(["young_night"]);
    const day = shift("2026-10-10", "09:00", "13:00");
    expect(codes(check(AILEEN, [day]).get(day.id))).toEqual([]);
  });

  it("warns over 8 hours a day and 40 a week", () => {
    const morning = shift("2026-10-10", "07:00", "11:00");
    const afternoon = shift("2026-10-10", "12:00", "17:30", { breakMinutes: 30 });
    const day = check(AILEEN, [morning, afternoon]).get(afternoon.id);
    expect(codes(day)).toContain("young_long_day");
    expect(day?.find((finding) => finding.code === "young_long_day")?.message)
      .toBe("Aileen is under 18, so should work no more than 8 hours a day; Saturday's shifts come to 9 hours.");

    // Six days of seven hours: no day over eight, 42 in the week, and no two
    // days off together either.
    const week = ["2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08", "2026-10-09", "2026-10-10"]
      .map((date) => shift(date, "09:00", "16:30", { breakMinutes: 30 }));
    const last = week[5];
    if (last === undefined) throw new Error("expected six shifts");
    const found = check(AILEEN, week);
    expect(codes(found.get(last.id))).toEqual(["young_long_week", "no_day_off"]);
    expect(found.get(last.id)?.[0]?.message)
      .toBe("Aileen is under 18, so should work no more than 40 hours a week; the week of 5 October comes to 42 hours.");
  });

  it("stops being young on the eighteenth birthday", () => {
    const late = shift("2027-06-01", "20:00", "01:00", { breakMinutes: 30 });
    expect(codes(check(AILEEN, [late]).get(late.id))).toEqual([]);
  });
});

describe("the law before the first shift", () => {
  it("blocks publishing a draft for someone with no right-to-work check", () => {
    const draft = shift("2026-10-10", "09:00", "13:00");
    const published = shift("2026-10-11", "09:00", "13:00", { status: "published" });
    const found = check({ ...MORAG, rightToWorkCheckedOn: null }, [draft, published]);
    expect(found.get(draft.id)).toEqual([{
      code: "right_to_work_missing", severity: "block",
      message: "Morag has no right-to-work check recorded, so this shift cannot be published until one is.",
      short: "No right-to-work check",
    }]);
    expect(rotaPublishBlocks(found.get(draft.id) ?? [])).toHaveLength(1);
    expect(rotaSaveBlocks(found.get(draft.id) ?? [])).toHaveLength(0);
  });

  it("still says a published shift's missing check, so clearing the date does not hide it", () => {
    const published = shift("2026-10-11", "09:00", "13:00", { status: "published" });
    const found = check({ ...MORAG, rightToWorkCheckedOn: null }, [published]);
    expect(found.get(published.id)).toEqual([{
      code: "right_to_work_missing", severity: "block",
      message: "Morag has no right-to-work check recorded. This shift is already published: record the check before Morag works it, or give it to someone else.",
      short: "No right-to-work check",
    }]);
    expect(rotaSaveBlocks(found.get(published.id) ?? [])).toHaveLength(0);
    expect(check(MORAG, [published]).get(published.id)).toBeUndefined();
  });

  it("refuses someone with no check for a published shift, and nobody with one", () => {
    expect(rotaRightToWorkRefusal({ displayName: "Callum", rightToWorkCheckedOn: null }, "2026-10-10")).toEqual({
      code: "right_to_work_missing", severity: "block",
      message: "Callum has no right-to-work check recorded, so cannot be put on a published shift until one is. Nothing has changed.",
      short: "No right-to-work check",
    });
    expect(rotaRightToWorkRefusal({ displayName: "Callum", rightToWorkCheckedOn: null }, null)?.short).toBe("No right-to-work check");
    expect(rotaRightToWorkRefusal({ displayName: "Morag", rightToWorkCheckedOn: "2025-02-01" }, "2026-10-10")).toBeNull();
  });

  it("blocks a draft before the day the check was made, and says the date", () => {
    const draft = shift("2026-10-10", "09:00", "13:00");
    const late = { ...MORAG, rightToWorkCheckedOn: "2026-10-12" };
    expect(check(late, [draft]).get(draft.id)).toEqual([{
      code: "right_to_work_missing", severity: "block",
      message: "Morag's right-to-work check is recorded for 12 October 2026, after this shift. It cannot be published until a check from before the shift is recorded.",
      short: "Right-to-work check is later",
      extent: [{ about: "2026-10-12", over: 0 }],
    }]);
    // A check made on the morning of the shift is made before the work.
    expect(check({ ...late, rightToWorkCheckedOn: "2026-10-10" }, [draft]).get(draft.id)).toBeUndefined();
  });

  it("says nothing of a follow-up check against a shift already published, since the record keeps one date", () => {
    const published = shift("2026-10-10", "09:00", "13:00", { status: "published" });
    expect(check({ ...MORAG, rightToWorkCheckedOn: "2026-10-12" }, [published]).get(published.id)).toBeUndefined();
  });

  it("refuses someone whose check comes after a published shift still to come, not one being put right afterwards", () => {
    const late = { displayName: "Callum", rightToWorkCheckedOn: "2026-10-12" };
    expect(rotaRightToWorkRefusal(late, "2026-10-10")).toEqual({
      code: "right_to_work_missing", severity: "block",
      message: "Callum's right-to-work check is recorded for 12 October 2026, after this shift, which is already published. Nothing has changed.",
      short: "Right-to-work check is later",
    });
    expect(rotaRightToWorkRefusal(late, "2026-10-12")).toBeNull();
    expect(rotaRightToWorkRefusal(late, null)).toBeNull();
  });

  it("warns once the check has run out", () => {
    const after = shift("2026-10-10", "09:00", "13:00");
    const found = check({ ...MORAG, rightToWorkExpiresOn: "2026-09-01" }, [after]);
    expect(found.get(after.id)?.[0]?.message)
      .toBe("Morag's right-to-work check ran to 1 September 2026; a follow-up check is needed before this shift.");
  });

  it("warns on a bar shift without bar training", () => {
    const bar = shift("2026-10-10", "17:00", "23:00", { role: "bar" });
    expect(check({ ...MORAG, barTrainedOn: null }, [bar]).get(bar.id)?.[0]?.message)
      .toBe("Morag has no bar training recorded. Anyone who sells alcohol needs it first.");
    expect(check({ ...MORAG, barTrainedOn: "2026-10-12" }, [bar]).get(bar.id)?.[0]?.short).toBe("Bar training comes after this");
    expect(codes(check(MORAG, [bar]).get(bar.id))).toEqual([]);
    const setup = shift("2026-10-10", "09:00", "13:00");
    expect(codes(check({ ...MORAG, barTrainedOn: null }, [setup]).get(setup.id))).toEqual([]);
  });
});

describe("leave and unavailability", () => {
  it("names whole days of leave and part-day unavailability", () => {
    const saturday = shift("2026-10-10", "09:00", "13:00");
    const leave: RotaCheckAbsence = {
      reason: "leave",
      startsAt: new Date(rotaInstant("2026-10-09", 0, LONDON)).toISOString(),
      endsAt: new Date(rotaInstant("2026-10-12", 0, LONDON)).toISOString(),
    };
    expect(check(MORAG, [saturday], [leave]).get(saturday.id)?.[0]?.message)
      .toBe("Morag is on leave from Friday 9 October to Sunday 11 October.");
    const busy: RotaCheckAbsence = {
      reason: "unavailable",
      startsAt: new Date(rotaInstant("2026-10-10", 12 * 60, LONDON)).toISOString(),
      endsAt: new Date(rotaInstant("2026-10-10", 20 * 60, LONDON)).toISOString(),
    };
    expect(check(MORAG, [saturday], [busy]).get(saturday.id)?.[0]?.message)
      .toBe("Morag is marked unavailable on Saturday 10 October, 12:00 to 20:00.");
    const sunday = shift("2026-10-11", "09:00", "13:00");
    expect(codes(check(MORAG, [sunday], [busy]).get(sunday.id))).toEqual([]);
  });
});

describe("keeping a warning", () => {
  it("attaches the reason to the warning it names, never to a block", () => {
    const findings: RotaFinding[] = [
      { code: "short_rest", severity: "warning", message: "m", short: "s" },
      { code: "young_small_hours", severity: "block", message: "m", short: "s" },
    ];
    const kept = withKeptWarnings(findings, [
      { code: "short_rest", reason: "Swapped with Callum; rest given on Monday", byUserId: null, byName: "Elaine", at: "2026-10-01T09:00:00.000Z" },
    ]);
    expect(kept[0]?.kept?.reason).toBe("Swapped with Callum; rest given on Monday");
    expect(kept[1]?.kept).toBeNull();
    expect(kept[1]).not.toHaveProperty("keptBefore");
  });

  const SATURDAY = "2026-10-10";
  /** What a manager keeps: the warning as it stood, with their reason. */
  function keptAs(finding: RotaFinding | undefined): RotaKeptWarning {
    if (finding === undefined || finding.code !== "short_rest" && finding.code !== "unavailable" && finding.code !== "double_booked" && finding.code !== "no_break") {
      throw new Error("expected a warning that can be kept");
    }
    return { code: finding.code, extent: finding.extent, reason: "Agreed with Morag", byUserId: null, byName: "Elaine", at: "2026-10-01T09:00:00.000Z" };
  }

  it("covers the rest it was given for and longer, and is open again when the rest gets shorter", () => {
    const friday = (until: string): RotaCheckShift => shift("2026-10-09", "17:00", until, { id: "friday-bar", role: "bar", breakMinutes: 20 });
    const saturday = shift(SATURDAY, "08:30", "16:00", { breakMinutes: 20 });
    const rest = (until: string): readonly RotaFinding[] => check(MORAG, [friday(until), saturday]).get(saturday.id) ?? [];
    const reason = keptAs(rest("23:30")[0]);

    expect(withKeptWarnings(rest("23:30"), [reason])[0]?.kept).toEqual(reason);
    // Friday ends sooner: ten hours' rest, less short than what was accepted.
    expect(withKeptWarnings(rest("22:30"), [reason])[0]?.kept).toEqual(reason);
    // Friday runs on past midnight: seven hours, which nobody has accepted.
    const worse = withKeptWarnings(rest("01:30"), [reason])[0];
    expect(worse?.message).toContain("7 hours");
    expect(worse?.kept).toBeNull();
    expect(worse?.keptBefore).toEqual(reason);
  });

  it("does not carry a reason over to another shift or another absence", () => {
    const saturday = shift(SATURDAY, "08:30", "16:00", { breakMinutes: 20 });
    const before = shift("2026-10-09", "17:00", "23:30", { breakMinutes: 20 });
    const reason = keptAs(check(MORAG, [before, saturday]).get(saturday.id)?.[0]);
    // The same rest to the minute, after a different shift.
    const instead = shift("2026-10-09", "18:00", "23:30", { role: "bar", breakMinutes: 20 });
    expect(withKeptWarnings(check(MORAG, [instead, saturday]).get(saturday.id) ?? [], [reason])[0]?.kept).toBeNull();

    const away = (kind: RotaCheckAbsence["reason"], from: string, to: string): RotaCheckAbsence => ({
      reason: kind, startsAt: new Date(rotaInstant(from, 0, LONDON)).toISOString(), endsAt: new Date(rotaInstant(to, 0, LONDON)).toISOString(),
    });
    const dayOff = away("unavailable", SATURDAY, "2026-10-11");
    const agreed = keptAs(check(MORAG, [saturday], [dayOff]).get(saturday.id)?.[0]);
    expect(withKeptWarnings(check(MORAG, [saturday], [dayOff]).get(saturday.id) ?? [], [agreed])[0]?.kept).toEqual(agreed);
    const holiday = away("leave", "2026-10-09", "2026-10-12");
    const nowOnLeave = withKeptWarnings(check(MORAG, [saturday], [holiday]).get(saturday.id) ?? [], [agreed])[0];
    expect([nowOnLeave?.kept, nowOnLeave?.keptBefore]).toEqual([null, agreed]);
  });

  it("is open again when another shift runs on from a stretch without a break that was accepted", () => {
    const stretch = [shift(SATURDAY, "08:00", "12:00"), shift(SATURDAY, "12:00", "15:00")] as const;
    const agreed = keptAs(check(MORAG, stretch).get(stretch[1].id)?.[0]);
    const third = shift(SATURDAY, "15:00", "20:45", { role: "bar" });
    const longer = check(MORAG, [...stretch, third]);
    // The longer stretch is a warning of the shift that made it longer, where nothing has been accepted.
    expect(longer.get(stretch[1].id)).toBeUndefined();
    expect(longer.get(third.id)?.[0]?.message).toContain("08:00 to 20:45");
    // Without the third shift the reason stands as it did.
    expect(withKeptWarnings(check(MORAG, stretch).get(stretch[1].id) ?? [], [agreed])[0]?.kept).toEqual(agreed);

    // One shift too long on its own, accepted; then another runs on from it.
    const long = shift(SATURDAY, "08:00", "15:00");
    const alone = keptAs(check(MORAG, [long]).get(long.id)?.[0]);
    const both = check(MORAG, [long, third]);
    expect(withKeptWarnings(both.get(long.id) ?? [], [alone])[0]?.kept).toEqual(alone);
    expect(both.get(third.id)?.[0]?.message).toContain("08:00 to 20:45");
    // The other way round: an earlier shift runs into the one accepted.
    const earlier = shift(SATURDAY, "06:00", "08:00");
    const from6 = withKeptWarnings(check(MORAG, [earlier, long]).get(long.id) ?? [], [alone])[0];
    expect([from6?.kept, from6?.keptBefore]).toEqual([null, alone]);
  });

  it("is open again when a shift that overlaps makes an accepted stretch without a break longer", () => {
    const stretch = [shift(SATURDAY, "08:00", "12:00"), shift(SATURDAY, "12:00", "15:00")] as const;
    const agreed = keptAs(check(MORAG, stretch).get(stretch[1].id)?.[0]);
    const noBreak = (shifts: readonly RotaCheckShift[]) => [...check(MORAG, shifts)].flatMap(([id, findings]) =>
      withKeptWarnings(findings, id === stretch[1].id ? [agreed] : []).filter((finding) => finding.code === "no_break")
        .map((finding) => ({ id, message: finding.message, kept: finding.kept !== null })));
    const said = (hours: string): string => `Morag's shifts on Saturday run on from each other, ${hours}, with no break; 20 minutes are needed over 6 hours.`;
    expect(noBreak(stretch)).toEqual([{ id: stretch[1].id, message: said("08:00 to 15:00"), kept: true }]);

    // Twelve hours, where seven were accepted: said on the shift that made it so, and not accepted there.
    const intoTheEvening = shift(SATURDAY, "14:30", "20:00", { role: "bar" });
    expect(noBreak([...stretch, intoTheEvening])).toEqual([{ id: intoTheEvening.id, message: said("08:00 to 20:00"), kept: false }]);
    // Laid over both, and half an hour longer than they were.
    const overBoth = shift(SATURDAY, "11:30", "15:30", { role: "first_aid" });
    expect(noBreak([...stretch, overBoth])).toEqual([{ id: overBoth.id, message: said("08:00 to 15:30"), kept: false }]);
    // Laid over both and no longer: the hours that were accepted.
    const inside = shift(SATURDAY, "11:30", "14:30", { role: "first_aid" });
    expect(noBreak([...stretch, inside])).toEqual([{ id: stretch[1].id, message: said("08:00 to 15:00"), kept: true }]);
  });

  it("is open again when a second absence, or a second shift, falls on the same hours, and names both", () => {
    const at = (clock: number): string => new Date(rotaInstant(SATURDAY, clock * 60, LONDON)).toISOString();
    const work = shift(SATURDAY, "09:00", "17:00", { breakMinutes: 20 });
    const early: RotaCheckAbsence = { reason: "unavailable", startsAt: at(8), endsAt: at(10) };
    const leave: RotaCheckAbsence = { reason: "leave", startsAt: at(12), endsAt: at(20) };
    const agreed = keptAs(check(MORAG, [work], [early]).get(work.id)?.[0]);
    // In whichever order the two come from the database.
    for (const absences of [[early, leave], [leave, early]]) {
      const now = withKeptWarnings(check(MORAG, [work], absences).get(work.id) ?? [], [agreed]);
      expect(now.map((finding) => finding.message)).toEqual([
        "Morag is marked unavailable on Saturday 10 October, 08:00 to 10:00, and is on leave on Saturday 10 October, 12:00 to 20:00.",
      ]);
      expect([now[0]?.short, now[0]?.kept, now[0]?.keptBefore]).toEqual(["On leave", null, agreed]);
    }
    // Both accepted, and one of them then taken off the rota: less than was accepted.
    const accepted = keptAs(check(MORAG, [work], [leave, early]).get(work.id)?.[0]);
    expect(withKeptWarnings(check(MORAG, [work], [leave]).get(work.id) ?? [], [accepted])[0]?.kept).toEqual(accepted);

    const morning = shift(SATURDAY, "09:00", "13:00");
    const evening = shift(SATURDAY, "12:30", "17:00", { role: "bar" });
    const overlap = keptAs(check(MORAG, [morning, evening]).get(evening.id)?.find((finding) => finding.code === "double_booked"));
    const second = shift(SATURDAY, "11:00", "16:00", { role: "first_aid" });
    const nowTwo = withKeptWarnings(check(MORAG, [morning, evening, second]).get(evening.id) ?? [], [overlap]).find((finding) => finding.code === "double_booked");
    expect([nowTwo?.kept, nowTwo?.keptBefore]).toEqual([null, overlap]);
  });

  it("keeps a warning of many absences to the length it may have", () => {
    const work = shift(SATURDAY, "09:00", "17:00", { breakMinutes: 20 });
    const at = (minute: number): string => new Date(rotaInstant(SATURDAY, minute, LONDON)).toISOString();
    const absences = (count: number): RotaCheckAbsence[] => Array.from({ length: count }, (_, index) => ({
      reason: "unavailable", startsAt: at(-120 - index), endsAt: at(600 + index),
    }));
    const said = (count: number): string => check({ ...MORAG, displayName: "M".repeat(120) }, [work], absences(count)).get(work.id)?.[0]?.message ?? "";
    expect(said(3)).toMatch(/, and is marked unavailable from /u);
    expect(said(3).length).toBeLessThanOrEqual(400);
    expect(said(12)).toMatch(/, and 10 more times away\.$/u);
    expect(said(12).length).toBeLessThanOrEqual(400);
  });

  it("goes on covering a warning kept before the extent was recorded", () => {
    const older: RotaKeptWarning = { code: "short_rest", reason: "Agreed", byUserId: null, byName: "Elaine", at: "2026-10-01T09:00:00.000Z" };
    const before = shift("2026-10-09", "17:00", "23:30", { breakMinutes: 20 });
    const saturday = shift(SATURDAY, "08:30", "16:00", { breakMinutes: 20 });
    expect(withKeptWarnings(check(MORAG, [before, saturday]).get(saturday.id) ?? [], [older])[0]?.kept).toEqual(older);
  });

  it("compares what is known with what stands: nothing else, and no worse in any of it", () => {
    const known = [{ about: "a", over: 60 }];
    expect(rotaExtentCovers(known, [{ about: "a", over: 60 }])).toBe(true);
    expect(rotaExtentCovers(known, [{ about: "a", over: 30 }])).toBe(true);
    expect(rotaExtentCovers(known, [{ about: "a", over: 61 }])).toBe(false);
    expect(rotaExtentCovers(known, [{ about: "b", over: 0 }])).toBe(false);
    expect(rotaExtentCovers(known, [{ about: "a", over: 60 }, { about: "b", over: 0 }])).toBe(false);
    const two = [...known, { about: "b", over: 200 }];
    expect(rotaExtentCovers(two, known)).toBe(true);
    // The hours of one are not the hours of the other.
    expect(rotaExtentCovers(two, [{ about: "a", over: 200 }])).toBe(false);
    expect(rotaExtentCovers(undefined, known)).toBe(true);
    expect(rotaExtentCovers(known, undefined)).toBe(true);
  });
});
