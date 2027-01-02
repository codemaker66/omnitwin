import { describe, expect, it } from "vitest";
import {
  VENUE_TIME_ZONE,
  boardRange,
  dayColumns,
  formatInlineDay,
  formatLongDay,
  formatWallDay,
  formatWallTime,
  hourTicks,
  msToWallInput,
  msToX,
  rangeTitle,
  readWallInput,
  shiftRange,
  snapMs,
  wallInputToMs,
  wallInstant,
  widthPx,
} from "../board-time.js";

// ---------------------------------------------------------------------------
// Board time math (T-493; Canon §2.10/§8) — venue-local wall-clock windows
// over UTC instants, DST-proof by construction. Europe/London 2026:
// spring forward Sun 29 Mar (01:00 GMT → 02:00 BST, a 23-hour day),
// fall back Sun 25 Oct (02:00 BST → 01:00 GMT, a 25-hour day).
// ---------------------------------------------------------------------------

const HOUR = 3_600_000;

describe("boardRange", () => {
  it("uses Europe/London as the venue zone", () => {
    expect(VENUE_TIME_ZONE).toBe("Europe/London");
  });

  it("day view spans local midnight to local midnight (BST: 23:00Z boundaries)", () => {
    const range = boardRange(Date.parse("2026-09-16T09:00:00.000Z"), "day");
    expect(new Date(range.fromMs).toISOString()).toBe("2026-09-15T23:00:00.000Z");
    expect(new Date(range.toMs).toISOString()).toBe("2026-09-16T23:00:00.000Z");
  });

  it("the spring-forward day is 23 hours long", () => {
    const range = boardRange(Date.parse("2026-03-29T12:00:00.000Z"), "day");
    expect(new Date(range.fromMs).toISOString()).toBe("2026-03-29T00:00:00.000Z");
    expect(range.toMs - range.fromMs).toBe(23 * HOUR);
  });

  it("the fall-back day is 25 hours long", () => {
    const range = boardRange(Date.parse("2026-10-25T12:00:00.000Z"), "day");
    expect(new Date(range.fromMs).toISOString()).toBe("2026-10-24T23:00:00.000Z");
    expect(range.toMs - range.fromMs).toBe(25 * HOUR);
  });

  it("week view starts on the local Monday midnight", () => {
    const range = boardRange(Date.parse("2026-09-16T09:00:00.000Z"), "week");
    // Mon 14 Sep 2026, 00:00 BST = 13 Sep 23:00Z
    expect(new Date(range.fromMs).toISOString()).toBe("2026-09-13T23:00:00.000Z");
    expect(range.toMs - range.fromMs).toBe(168 * HOUR);
  });

  it("weeks containing DST transitions are 167 and 169 hours", () => {
    const spring = boardRange(Date.parse("2026-03-26T12:00:00.000Z"), "week");
    expect(spring.toMs - spring.fromMs).toBe(167 * HOUR);
    const fall = boardRange(Date.parse("2026-10-22T12:00:00.000Z"), "week");
    expect(fall.toMs - fall.fromMs).toBe(169 * HOUR);
  });

  it("2w view is fourteen local days from the Monday", () => {
    const range = boardRange(Date.parse("2026-09-16T09:00:00.000Z"), "2w");
    expect(new Date(range.fromMs).toISOString()).toBe("2026-09-13T23:00:00.000Z");
    expect(range.toMs - range.fromMs).toBe(336 * HOUR);
  });

  it("a fortnight containing a DST transition is 335 or 337 hours", () => {
    const spring = boardRange(Date.parse("2026-03-26T12:00:00.000Z"), "2w");
    expect(spring.toMs - spring.fromMs).toBe(335 * HOUR);
    const fall = boardRange(Date.parse("2026-10-22T12:00:00.000Z"), "2w");
    expect(fall.toMs - fall.fromMs).toBe(337 * HOUR);
  });

  // The month board was retired in T-619. What its cases carried — a window
  // crossing a month boundary and one crossing a year boundary without
  // drifting — is kept on the fortnight, now the widest zoom.
  it("crosses a month boundary on the fortnight without drifting", () => {
    const range = boardRange(Date.parse("2026-10-01T12:00:00.000Z"), "2w");
    expect(new Date(range.fromMs).toISOString()).toBe("2026-09-27T23:00:00.000Z");
    expect(range.toMs - range.fromMs).toBe(336 * HOUR);
  });
});

describe("shiftRange", () => {
  it("crosses the spring-forward boundary without drifting", () => {
    const saturday = boardRange(Date.parse("2026-03-28T12:00:00.000Z"), "day");
    const sunday = shiftRange(saturday, 1);
    expect(sunday.toMs - sunday.fromMs).toBe(23 * HOUR);
    const monday = shiftRange(sunday, 1);
    expect(new Date(monday.fromMs).toISOString()).toBe("2026-03-29T23:00:00.000Z");
  });

  it("pages a fortnight by fourteen days and titles it honestly", () => {
    const range = boardRange(Date.parse("2026-09-16T09:00:00.000Z"), "2w");
    const next = shiftRange(range, 1);
    expect(next.fromMs).toBe(range.toMs);
    expect(next.toMs - next.fromMs).toBe(336 * HOUR);
    expect(rangeTitle(range)).toMatch(/^Fortnight of /u);
  });

  it("pages a fortnight back by fourteen days, so Later then Earlier comes home", () => {
    const range = boardRange(Date.parse("2026-09-16T09:00:00.000Z"), "2w");
    const back = shiftRange(range, -1);
    expect(back.toMs).toBe(range.fromMs);
    expect(back.toMs - back.fromMs).toBe(336 * HOUR);
    expect(shiftRange(shiftRange(range, 1), -1)).toEqual(range);
  });

  it("pages back across both daylight-saving changes without skipping a range", () => {
    for (const view of ["day", "week", "2w"] as const) {
      for (const anchorIso of ["2026-03-30T12:00:00.000Z", "2026-04-07T12:00:00.000Z", "2026-10-26T12:00:00.000Z", "2026-11-03T12:00:00.000Z"]) {
        const range = boardRange(Date.parse(anchorIso), view);
        const back = shiftRange(range, -1);
        expect(back.toMs).toBe(range.fromMs);
        expect(shiftRange(back, 1)).toEqual(range);
      }
    }
  });

  // The Day Board shows the day holding noon of the date chosen, in the
  // venue's zone, and reads the days either side ahead with shiftRange: a
  // read ahead is only worth anything if it is that very day's range.
  const dayOf = (date: string, zone: string): ReturnType<typeof boardRange> => {
    const noon = wallInputToMs(`${date}T12:00`, zone);
    if (noon === null) throw new Error(`No noon on ${date} in ${zone}`);
    return boardRange(noon, "day", zone);
  };

  it("reads ahead the very day a Day Board steps to, in the venue's zone, across daylight-saving changes", () => {
    // London's, New York's and Sydney's changes in 2026, and a half-hour zone
    // with none.
    const days = [
      ["2026-03-07", "2026-03-08", "2026-03-09"], ["2026-03-28", "2026-03-29", "2026-03-30"],
      ["2026-04-04", "2026-04-05", "2026-04-06"], ["2026-10-03", "2026-10-04", "2026-10-05"],
      ["2026-10-24", "2026-10-25", "2026-10-26"], ["2026-10-31", "2026-11-01", "2026-11-02"],
    ] as const;
    for (const zone of ["Europe/London", "America/New_York", "Australia/Sydney", "Asia/Kolkata"]) {
      for (const [before, date, after] of days) {
        const day = dayOf(date, zone);
        expect(shiftRange(day, 1, zone), `${zone} after ${date}`).toEqual(dayOf(after, zone));
        expect(shiftRange(day, -1, zone), `${zone} before ${date}`).toEqual(dayOf(before, zone));
      }
    }
  });

  it("needs the venue's zone to read ahead the right day: London's next day is not New York's", () => {
    const day = dayOf("2026-09-16", "America/New_York");
    expect(shiftRange(day, 1)).not.toEqual(dayOf("2026-09-17", "America/New_York"));
  });

  it("pages a fortnight across the year boundary", () => {
    const december = boardRange(Date.parse("2026-12-24T12:00:00.000Z"), "2w");
    const january = shiftRange(december, 1);
    expect(january.fromMs).toBe(december.toMs);
    expect(new Date(january.fromMs).toISOString()).toBe("2027-01-04T00:00:00.000Z");
    expect(january.toMs - january.fromMs).toBe(336 * HOUR);
  });
});

describe("snapMs", () => {
  it("snaps to the nearest absolute quarter hour", () => {
    expect(snapMs(Date.parse("2026-09-16T17:07:00.000Z"), 15)).toBe(
      Date.parse("2026-09-16T17:00:00.000Z"),
    );
    expect(snapMs(Date.parse("2026-09-16T17:08:00.000Z"), 15)).toBe(
      Date.parse("2026-09-16T17:15:00.000Z"),
    );
  });

  it("supports the 1-minute fine step (Shift)", () => {
    expect(snapMs(Date.parse("2026-09-16T17:07:29.000Z"), 1)).toBe(
      Date.parse("2026-09-16T17:07:00.000Z"),
    );
    expect(snapMs(Date.parse("2026-09-16T17:07:31.000Z"), 1)).toBe(
      Date.parse("2026-09-16T17:08:00.000Z"),
    );
  });
});

describe("geometry", () => {
  it("maps instants to x offsets by pixels-per-hour", () => {
    const range = boardRange(Date.parse("2026-09-16T09:00:00.000Z"), "day");
    expect(msToX(range.fromMs + 2 * HOUR, range, 96)).toBe(192);
    expect(widthPx(range.fromMs, range.fromMs + 90 * 60_000, 96)).toBe(144);
  });
});

describe("wall-clock labels and columns", () => {
  it("formats venue-local times and days", () => {
    // 17:00Z in September is 18:00 BST on the wall.
    expect(formatWallTime(Date.parse("2026-09-19T17:00:00.000Z"))).toBe("18:00");
    expect(formatWallDay(Date.parse("2026-09-14T09:00:00.000Z"))).toContain("Mon");
  });

  it("dayColumns yields one column per local day, DST days included", () => {
    const week = boardRange(Date.parse("2026-03-26T12:00:00.000Z"), "week");
    const columns = dayColumns(week);
    expect(columns).toHaveLength(7);
    const sunday = columns[6];
    expect(sunday !== undefined && sunday.endMs - sunday.startMs).toBe(23 * HOUR);
  });

  it("hour ticks skip the nonexistent hour and repeat the folded one", () => {
    const spring = boardRange(Date.parse("2026-03-29T12:00:00.000Z"), "day");
    const springTicks = hourTicks(spring);
    expect(springTicks).toHaveLength(23);
    expect(springTicks[1]?.label).toBe("02:00");

    const fall = boardRange(Date.parse("2026-10-25T12:00:00.000Z"), "day");
    const fallTicks = hourTicks(fall);
    expect(fallTicks).toHaveLength(25);
    expect(fallTicks.filter((tick) => tick.label === "01:00")).toHaveLength(2);
  });

  it("titles the range in venue-local words", () => {
    const week = boardRange(Date.parse("2026-09-16T09:00:00.000Z"), "week");
    expect(rangeTitle(week)).toContain("14 Sep");
    const day = boardRange(Date.parse("2026-09-19T09:00:00.000Z"), "day");
    expect(rangeTitle(day)).toContain("19 Sep");
  });
});

describe("datetime-local wall inputs (the drawer)", () => {
  it("round-trips BST and GMT wall times through instants", () => {
    const summer = wallInputToMs("2026-09-19T18:00");
    expect(summer).toBe(Date.parse("2026-09-19T17:00:00.000Z")); // BST = UTC+1
    expect(msToWallInput(summer ?? 0)).toBe("2026-09-19T18:00");

    const winter = wallInputToMs("2026-01-15T18:00");
    expect(winter).toBe(Date.parse("2026-01-15T18:00:00.000Z")); // GMT = UTC
    expect(msToWallInput(winter ?? 0)).toBe("2026-01-15T18:00");
  });

  it("rejects malformed input and maps gap times to a real instant", () => {
    expect(wallInputToMs("not-a-time")).toBeNull();
    // 01:30 on 29 Mar 2026 never exists on London walls — the helper still
    // yields a real instant, and rendering it back shows the user the truth.
    const gap = wallInputToMs("2026-03-29T01:30");
    expect(gap).not.toBeNull();
    expect(msToWallInput(gap ?? 0)).toMatch(/^2026-03-29T0[02]:30$/);
  });
});

describe("readWallInput — a typed time that does not happen is said, never moved", () => {
  // London goes forward at 01:00 on Sunday 28 March 2027 (to 02:00), New York
  // at 02:00 on 14 March 2027 (to 03:00), Lord Howe by half an hour at 02:00
  // on 3 October 2027 (to 02:30).
  it.each([
    ["Europe/London", "2027-03-28T01:00"],
    ["Europe/London", "2027-03-28T01:30"],
    ["Europe/London", "2027-03-28T01:59"],
    ["America/New_York", "2027-03-14T02:00"],
    ["America/New_York", "2027-03-14T02:59"],
    ["Australia/Lord_Howe", "2027-10-03T02:15"],
  ])("%s skips %s", (zone, input) => {
    expect(readWallInput(input, zone)).toEqual({ kind: "skipped" });
    expect(wallInstant(input, zone)).toBeNull();
  });

  it.each([
    ["Europe/London", "2027-03-28T00:59", "2027-03-28T00:59:00.000Z"],
    ["Europe/London", "2027-03-28T02:00", "2027-03-28T01:00:00.000Z"],
    ["America/New_York", "2027-03-14T01:59", "2027-03-14T06:59:00.000Z"],
    ["America/New_York", "2027-03-14T03:00", "2027-03-14T07:00:00.000Z"],
    ["Australia/Lord_Howe", "2027-10-03T02:30", "2027-10-02T15:30:00.000Z"],
    // The hour that happens twice in autumn is a time that happens.
    ["Europe/London", "2027-10-31T01:30", "2027-10-31T01:30:00.000Z"],
  ])("%s has %s", (zone, input, instant) => {
    expect(readWallInput(input, zone)).toEqual({ kind: "instant", ms: Date.parse(instant) });
    expect(msToWallInput(Date.parse(instant), zone)).toBe(input);
  });

  it.each(["", "soon", "2027-02-31T18:00", "2027-13-01T18:00", "2027-03-28T25:00", "2027-03-28T18:75", "0002-06-05T18:00", "0202-06-05T18:00"])(
    "%j is no date and time", (input) => {
      expect(readWallInput(input)).toEqual({ kind: "unreadable" });
    });
});

describe("formatLongDay", () => {
  it("names the day and the month in full, with the year of another year alone, on the venue's clock", () => {
    const now = Date.parse("2026-12-30T12:00:00.000Z");
    expect(formatLongDay(Date.parse("2026-12-31T18:00:00.000Z"), now)).toBe("Thursday 31 December");
    expect(formatLongDay(Date.parse("2027-01-09T14:00:00.000Z"), now)).toBe("Saturday 9 January 2027");
    expect(formatLongDay(Date.parse("2026-06-13T23:30:00.000Z"), now)).toBe("Sunday 14 June");
    // The short names of the same day are not taken for the long ones.
    expect(formatInlineDay(Date.parse("2026-12-31T18:00:00.000Z"), now)).toBe("Thu 31 Dec");
  });
});

describe("formatInlineDay (T-619)", () => {
  const NOW = Date.parse("2026-09-16T10:00:00.000Z");

  it("drops the year inside the current year and keeps it outside, never with a comma", () => {
    expect(formatInlineDay(Date.parse("2026-11-14T18:00:00.000Z"), NOW)).toBe("Sat 14 Nov");
    expect(formatInlineDay(Date.parse("2027-03-20T15:00:00.000Z"), NOW)).toBe("Sat 20 Mar 2027");
  });

  it("reads the day in the venue's zone", () => {
    // 23:30 UTC on 13 June is already Sunday 14 June in London (BST).
    expect(formatInlineDay(Date.parse("2026-06-13T23:30:00.000Z"), NOW)).toBe("Sun 14 Jun");
  });
});
