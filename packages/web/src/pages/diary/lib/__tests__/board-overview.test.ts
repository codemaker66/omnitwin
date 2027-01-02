import { describe, expect, it } from "vitest";
import type { CalendarBookingEntry, CalendarEntry, CalendarPhaseEntry } from "@omnitwin/types";
import {
  bookingStateLabel,
  bookingTimeLabel,
  buildOverviewIndex,
  entriesForDay,
  firstVisibleDay,
  isReady,
  type OverviewIndex,
} from "../board-overview.js";
import { boardRange, dayColumns, type BoardRange, type DayColumn } from "../board-time.js";

const SPACE = "00000000-0000-4000-8000-000000000001";
const OTHER_SPACE = "00000000-0000-4000-8000-000000000002";
const HOUR = 3_600_000;

function booking(id: string, overrides: Partial<CalendarBookingEntry> = {}): CalendarBookingEntry {
  return {
    entryType: "booking", id, spaceId: SPACE, kind: "ink", status: "active", state: "ink",
    title: "Short room booking", eventType: null,
    startsAt: "2026-09-07T08:00:00.000Z", endsAt: "2026-09-07T08:15:00.000Z",
    rank: null, jointFlag: false, decisionAt: null, ownerUserId: null,
    nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null,
    ...overrides,
  };
}

function dayAt(iso: string): DayColumn {
  const day = dayColumns(boardRange(Date.parse(iso), "day"))[0];
  if (day === undefined) throw new Error("Expected a venue-local day");
  return day;
}

describe("overview day membership", () => {
  it("keeps short overlapping bookings and standalone phases, ordered without mutating the input", () => {
    const later = booking("c", { startsAt: "2026-09-07T08:05:00.000Z" });
    const second = booking("b");
    const first = booking("a");
    const phase: CalendarPhaseEntry = {
      entryType: "phase", id: "phase", spaceId: SPACE,
      eventId: "00000000-0000-4000-8000-000000000003", eventName: "Setup-only event",
      name: "Setup", startsAt: "2026-09-07T07:30:00.000Z", endsAt: "2026-09-07T07:45:00.000Z", sortOrder: 0,
    };
    const entries: readonly CalendarEntry[] = [later, second, phase, first, booking("other", { spaceId: OTHER_SPACE })];
    expect(entriesForDay(entries, SPACE, dayAt("2026-09-07T12:00:00Z"))).toEqual([phase, first, second, later]);
    expect(entries.map((entry) => entry.id)).toEqual(["c", "b", "phase", "a", "other"]);
  });

  it("excludes touching midnight boundaries but includes actual overnight continuations", () => {
    const monday = dayAt("2026-09-07T12:00:00Z");
    const tuesday = dayAt("2026-09-08T12:00:00Z");
    const endingAtMidnight = booking("ends", {
      startsAt: "2026-09-07T22:30:00Z", endsAt: "2026-09-07T23:00:00Z",
    });
    const overnight = booking("overnight", {
      startsAt: "2026-09-07T22:45:00Z", endsAt: "2026-09-07T23:15:00Z",
    });
    const startingAtMidnight = booking("starts", {
      startsAt: "2026-09-07T23:00:00Z", endsAt: "2026-09-07T23:30:00Z",
    });
    const entries = [startingAtMidnight, overnight, endingAtMidnight];
    expect(entriesForDay(entries, SPACE, monday)).toEqual([endingAtMidnight, overnight]);
    expect(entriesForDay(entries, SPACE, tuesday)).toEqual([overnight, startingAtMidnight]);
    expect(overnight.endsAt).toBe("2026-09-07T23:15:00Z");
  });

  it.each([
    { anchor: "2026-03-26T12:00:00Z", weekHours: 167, sundayHours: 23 },
    { anchor: "2026-10-22T12:00:00Z", weekHours: 169, sundayHours: 25 },
  ])("covers exactly seven venue days in the $weekHours-hour DST week", ({ anchor, weekHours, sundayHours }) => {
    const range = boardRange(Date.parse(anchor), "week");
    const days = dayColumns(range);
    expect(days).toHaveLength(7);
    expect(range.toMs - range.fromMs).toBe(weekHours * HOUR);
    const sunday = days[6];
    if (sunday === undefined) throw new Error("Expected Sunday");
    expect(sunday.endMs - sunday.startMs).toBe(sundayHours * HOUR);
    const spanning = booking("whole-week", {
      startsAt: new Date(range.fromMs).toISOString(), endsAt: new Date(range.toMs).toISOString(),
    });
    expect(days.map((day) => entriesForDay([spanning], SPACE, day).length)).toEqual([1, 1, 1, 1, 1, 1, 1]);
    expect(entriesForDay([spanning], SPACE, dayAt(new Date(range.toMs + 12 * HOUR).toISOString()))).toEqual([]);
    expect(firstVisibleDay(spanning, range)).toBe(range.fromMs);
  });

  it("includes both real occurrences of the folded London hour without merging distinct bookings", () => {
    const first = booking("first", { startsAt: "2026-10-25T00:15:00Z", endsAt: "2026-10-25T00:30:00Z" });
    const second = booking("second", { startsAt: "2026-10-25T01:15:00Z", endsAt: "2026-10-25T01:30:00Z" });
    expect(entriesForDay([second, first], SPACE, dayAt("2026-10-25T12:00:00Z"))).toEqual([first, second]);
  });
});

describe("overview focus anchors", () => {
  const week = boardRange(Date.parse("2026-09-07T12:00:00Z"), "week");

  it("anchors a continuation that began before the visible week to its first visible cell", () => {
    const continuing = booking("continued", { startsAt: "2026-09-06T20:00:00Z", endsAt: "2026-09-08T01:00:00Z" });
    expect(firstVisibleDay(continuing, week)).toBe(week.fromMs);
  });

  it("anchors an overnight booking to its starting local day, not to its second card", () => {
    const overnight = booking("overnight", { startsAt: "2026-09-08T22:45:00Z", endsAt: "2026-09-08T23:15:00Z" });
    expect(firstVisibleDay(overnight, week)).toBe(Date.parse("2026-09-07T23:00:00Z"));
  });

  it.each([
    { startsAt: "2026-09-06T21:00:00Z", endsAt: "2026-09-06T23:00:00Z" },
    { startsAt: "2026-09-13T23:00:00Z", endsAt: "2026-09-14T01:00:00Z" },
  ])("gives no focus anchor to an entry outside or just touching the range: $startsAt", (interval) => {
    expect(firstVisibleDay(booking("outside", interval), week)).toBeNull();
  });

  // Same span and assertions, carried to the fortnight when the month board
  // was retired (T-619): the fortnight anchored on 1 October runs Mon 28 Sep
  // to Sun 11 Oct, so it still holds the whole eight days across the month.
  it("retains a spanning booking across eight days at a month boundary without adding the end day", () => {
    const fortnight = boardRange(Date.parse("2026-10-01T12:00:00Z"), "2w");
    const spanning = booking("eight-days", { startsAt: "2026-09-30T23:00:00Z", endsAt: "2026-10-08T23:00:00Z" });
    const visibleDays = dayColumns(fortnight).filter((day) => entriesForDay([spanning], SPACE, day).length > 0);
    expect(visibleDays).toHaveLength(8);
    expect(firstVisibleDay(spanning, fortnight)).toBe(Date.parse("2026-09-30T23:00:00Z"));
    expect(visibleDays.at(-1)?.endMs).toBe(Date.parse("2026-10-08T23:00:00Z"));
  });
});

describe("overview exact labels", () => {
  it("shows both exact venue-local times for a fifteen-minute booking", () => {
    expect(bookingTimeLabel(booking("short"))).toBe("09:00–09:15");
  });

  it.each([
    { startsAt: "2026-10-25T00:30:00Z", endsAt: "2026-10-25T01:30:00Z", label: "01:30 BST–01:30 GMT" },
    { startsAt: "2026-03-29T00:30:00Z", endsAt: "2026-03-29T01:30:00Z", label: "00:30 GMT–02:30 BST" },
  ])("disambiguates a real one-hour booking across the London clock change: $startsAt", ({ startsAt, endsAt, label }) => {
    expect(Date.parse(endsAt) - Date.parse(startsAt)).toBe(HOUR);
    expect(bookingTimeLabel({ startsAt, endsAt })).toBe(label);
  });

  it("uses the local date to label a UTC-midnight crossing that remains one venue day", () => {
    expect(bookingTimeLabel({ startsAt: "2026-09-06T23:45:00Z", endsAt: "2026-09-07T00:15:00Z" })).toBe("00:45–01:15");
  });

  it("names both dates for an overnight booking whose UTC date does not change", () => {
    expect(bookingTimeLabel({ startsAt: "2026-09-07T22:45:00Z", endsAt: "2026-09-07T23:15:00Z" }))
      .toBe("7 Sept 23:45 – 8 Sept 00:15");
  });

  it.each([
    { kind: "ink", rank: null, jointFlag: false, label: "Confirmed" },
    { kind: "internal_block", rank: null, jointFlag: false, label: "House block" },
    { kind: "prospect", rank: null, jointFlag: false, label: "Interest only" },
    { kind: "hold", rank: null, jointFlag: false, label: "Provisional" },
    { kind: "hold", rank: 1, jointFlag: true, label: "Provisional · Joint 1st" },
    { kind: "hold", rank: 2, jointFlag: false, label: "Provisional · 2nd option" },
    // A show-round (migration 0100) is never a hold, whatever its row says.
    { kind: "viewing", rank: null, jointFlag: false, label: "Viewing" },
    { kind: "viewing", rank: 1, jointFlag: true, label: "Viewing" },
  ] as const)("keeps the commitment distinction: $label", ({ kind, rank, jointFlag, label }) => {
    expect(bookingStateLabel(booking("state", { kind, state: kind, rank, jointFlag }))).toBe(label);
  });

  it.each([
    { status: "cancelled", label: "Cancelled" },
    { status: "released", label: "Released" },
    { status: "expired", label: "Expired" },
    { status: "lost", label: "Lost" },
  ] as const)("preserves the real historical exit status: $status", ({ status, label }) => {
    expect(bookingStateLabel(booking("history", { kind: "hold", status, state: status }))).toBe(label);
  });
});

// ---------------------------------------------------------------------------
// The overview index must reproduce the per-cell computation it replaced:
// entriesForDay per room × day, firstVisibleDay per entry, and the labels.
// ---------------------------------------------------------------------------

const THIRD_SPACE = "00000000-0000-4000-8000-000000000004";
const SPACES = [SPACE, OTHER_SPACE, THIRD_SPACE];
const QUARTER = 15 * 60_000;

function phase(id: string, overrides: Partial<CalendarPhaseEntry> = {}): CalendarPhaseEntry {
  return {
    entryType: "phase", id, spaceId: SPACE, eventId: "00000000-0000-4000-8000-000000000003",
    eventName: "Setup-only event", name: "Setup",
    startsAt: "2026-09-07T07:30:00.000Z", endsAt: "2026-09-07T07:45:00.000Z", sortOrder: 0,
    ...overrides,
  };
}

function expectPerCellEquivalence(entries: readonly CalendarEntry[], range: BoardRange): OverviewIndex {
  const days = dayColumns(range);
  const index = buildOverviewIndex(entries, days);
  const anchors = new Map(entries.map((entry) => [entry, firstVisibleDay(entry, range)]));
  let cards = 0;
  for (const spaceId of SPACES) {
    const roomCells = index.cells.get(spaceId);
    for (const day of days) {
      const items = roomCells?.get(day.startMs) ?? [];
      expect(items.map((item) => item.entry)).toEqual(entriesForDay(entries, spaceId, day));
      for (const item of items) {
        cards += 1;
        expect(item.timeLabel).toBe(bookingTimeLabel(item.entry));
        expect(item.anchorDayMs).toBe(anchors.get(item.entry));
        expect(item.startMs < day.startMs).toBe(Date.parse(item.entry.startsAt) < day.startMs);
        if (item.type === "booking") expect(item.stateLabel).toBe(bookingStateLabel(item.entry));
        else expect(item.entry.entryType).toBe("phase");
      }
    }
    expect(index.activeBookings.get(spaceId) ?? 0).toBe(
      entries.filter((entry) => entry.spaceId === spaceId && entry.entryType === "booking" && entry.status === "active").length,
    );
  }
  expect(cards).toBeGreaterThan(0);
  return index;
}

const EDGE_CASES: readonly CalendarEntry[] = [
  booking("short"),
  booking("ends-at-midnight", { startsAt: "2026-09-07T22:30:00Z", endsAt: "2026-09-07T23:00:00Z" }),
  booking("overnight", { startsAt: "2026-09-07T22:45:00Z", endsAt: "2026-09-07T23:15:00Z" }),
  booking("starts-at-midnight", { startsAt: "2026-09-07T23:00:00Z", endsAt: "2026-09-07T23:30:00Z" }),
  booking("utc-midnight", { startsAt: "2026-09-06T23:45:00Z", endsAt: "2026-09-07T00:15:00Z" }),
  booking("continued", { kind: "hold", state: "hold", rank: 2, startsAt: "2026-09-06T20:00:00Z", endsAt: "2026-09-08T01:00:00Z" }),
  booking("multi-day", { spaceId: OTHER_SPACE, kind: "internal_block", state: "internal_block",
    startsAt: "2026-09-09T16:00:00Z", endsAt: "2026-09-12T10:00:00Z" }),
  // Equal starts order by localeCompare of the id, exactly as entriesForDay does.
  booking("B-tie", { spaceId: OTHER_SPACE, kind: "prospect", state: "prospect", startsAt: "2026-09-09T16:00:00Z", endsAt: "2026-09-09T18:00:00Z" }),
  booking("a-tie", { spaceId: OTHER_SPACE, kind: "hold", state: "hold", rank: 1, jointFlag: true,
    startsAt: "2026-09-09T16:00:00Z", endsAt: "2026-09-09T17:00:00Z", clientName: "Fiona MacLeod", guestCount: 120 }),
  booking("released", { kind: "hold", status: "released", state: "released", startsAt: "2026-09-10T10:00:00Z", endsAt: "2026-09-10T12:00:00Z" }),
  booking("before-range", { startsAt: "2026-09-06T21:00:00Z", endsAt: "2026-09-06T23:00:00Z" }),
  booking("touches-range-end", { startsAt: "2026-09-13T23:00:00Z", endsAt: "2026-09-14T01:00:00Z" }),
  booking("unparseable", { startsAt: "not-an-instant", endsAt: "2026-09-08T10:00:00Z" }),
  phase("phase"),
  phase("phase-overnight", { spaceId: OTHER_SPACE, startsAt: "2026-09-10T21:00:00Z", endsAt: "2026-09-11T02:00:00Z" }),
  // The London clock changes: the folded hour of the 25-hour Sunday, and the
  // skipped hour of the 23-hour Sunday.
  booking("fold-first", { startsAt: "2026-10-25T00:15:00Z", endsAt: "2026-10-25T00:30:00Z" }),
  booking("fold-second", { startsAt: "2026-10-25T01:15:00Z", endsAt: "2026-10-25T01:30:00Z" }),
  booking("fold-span", { spaceId: OTHER_SPACE, startsAt: "2026-10-25T00:30:00Z", endsAt: "2026-10-25T01:30:00Z" }),
  booking("spring-span", { startsAt: "2026-03-29T00:30:00Z", endsAt: "2026-03-29T01:30:00Z" }),
  booking("dst-week-long", { spaceId: OTHER_SPACE, startsAt: "2026-10-18T23:00:00Z", endsAt: "2026-10-26T00:00:00Z" }),
];

/** Deterministic board-sized data: rooms × days of overlapping bookings,
 *  overnight and multi-day spans, phases and exits, around the range edges. */
function seededEntries(range: BoardRange, count: number): CalendarEntry[] {
  let seed = 20260924;
  const next = (): number => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const kinds = ["ink", "hold", "prospect", "internal_block"] as const;
  const span = range.toMs - range.fromMs + 48 * HOUR;
  return Array.from({ length: count }, (_, n): CalendarEntry => {
    const spaceId = SPACES[Math.floor(next() * SPACES.length)] ?? SPACE;
    const startMs = range.fromMs - 24 * HOUR + Math.floor((next() * span) / QUARTER) * QUARTER;
    const hours = next() < 0.1 ? 20 + next() * 60 : 0.25 + next() * 6;
    const endMs = startMs + Math.max(1, Math.round((hours * HOUR) / QUARTER)) * QUARTER;
    const times = { startsAt: new Date(startMs).toISOString(), endsAt: new Date(endMs).toISOString() };
    const id = `entry-${String(n % 97).padStart(3, "0")}-${String(n)}`;
    if (next() < 0.1) return phase(id, { spaceId, ...times });
    const kind = kinds[Math.floor(next() * kinds.length)] ?? "hold";
    const exited = next() < 0.1;
    return booking(id, {
      spaceId, ...times, kind, status: exited ? "cancelled" : "active", state: exited ? "cancelled" : kind,
      rank: kind === "hold" && next() < 0.7 ? 1 + Math.floor(next() * 3) : null, jointFlag: next() < 0.2,
    });
  });
}

describe("a booking that is ready to confirm", () => {
  it("is so no longer once it is confirmed or has ended, whatever an older answer said", () => {
    const ready = new Set(["a"]);
    expect(isReady({ id: "a", kind: "hold", status: "active" }, ready)).toBe(true);
    expect(isReady({ id: "a", kind: "hold", status: "released" }, ready)).toBe(false);
    expect(isReady({ id: "a", kind: "ink", status: "active" }, ready)).toBe(false);
  });
});

describe("overview index", () => {
  it.each([
    { name: "a BST week", range: boardRange(Date.parse("2026-09-09T12:00:00Z"), "week") },
    { name: "a fortnight", range: boardRange(Date.parse("2026-09-09T12:00:00Z"), "2w") },
    { name: "the 169-hour clock-change week", range: boardRange(Date.parse("2026-10-22T12:00:00Z"), "week") },
    { name: "the 167-hour clock-change week", range: boardRange(Date.parse("2026-03-26T12:00:00Z"), "week") },
    // Mon 19 Oct to Mon 2 Nov: into a new month, and over the clock change
    // (it stands in for the retired month board, T-619).
    { name: "a fortnight across a month boundary", range: boardRange(Date.parse("2026-10-22T12:00:00Z"), "2w") },
    { name: "a single day", range: boardRange(Date.parse("2026-09-07T12:00:00Z"), "day") },
  ])("matches the per-cell membership, order, anchors and labels over $name", ({ range }) => {
    expectPerCellEquivalence(EDGE_CASES, range);
  });

  it("orders ties, keeps continuations and anchors a multi-day card to its first visible day", () => {
    const week = boardRange(Date.parse("2026-09-09T12:00:00Z"), "week");
    const index = expectPerCellEquivalence(EDGE_CASES, week);
    const wednesday = Date.parse("2026-09-08T23:00:00Z");
    const thursday = Date.parse("2026-09-09T23:00:00Z");
    expect(index.cells.get(OTHER_SPACE)?.get(wednesday)?.map((item) => item.entry.id)).toEqual(["a-tie", "B-tie", "multi-day"]);
    const continued = index.cells.get(OTHER_SPACE)?.get(thursday)?.find((item) => item.entry.id === "multi-day");
    expect(continued?.anchorDayMs).toBe(wednesday);
    expect(continued !== undefined && continued.startMs < thursday).toBe(true);
    // Unparseable instants never reach a cell, but the room count keeps them,
    // as the rail's filter always did.
    expect([...(index.cells.get(SPACE)?.values() ?? [])].flat().some((item) => item.entry.id === "unparseable")).toBe(false);
    expect(index.activeBookings.get(SPACE)).toBe(EDGE_CASES.filter((entry) => entry.spaceId === SPACE && entry.entryType === "booking" && entry.status === "active").length);
  });

  it.each([
    { name: "one week, ~210 entries", view: "week" as const, count: 210 },
    { name: "two weeks, ~420 entries", view: "2w" as const, count: 420 },
  ])("matches the per-cell computation on seeded board data: $name", ({ view, count }) => {
    const range = boardRange(Date.parse("2026-10-21T12:00:00Z"), view);
    expectPerCellEquivalence(seededEntries(range, count), range);
  });
});
