import { describe, expect, it } from "vitest";
import type { CalendarResponse, RoomDaySpan } from "@omnitwin/types";
import {
  beginRibbonDrag,
  buildClientRibbonDay,
  buildRibbonDay,
  dropRibbonDrag,
  moveRibbonDrag,
  typedRibbonDrag,
  type RibbonDay,
  type RibbonDragMode,
  type RibbonDrop,
} from "../when-ribbon-model.js";

// ---------------------------------------------------------------------------
// What the When ribbon's sums know of the room past midnight, either way.
//
// A window is judged against every booking of the room that was read, not only
// those of the day the bar starts on: a party that begins at 00:30 is in the
// way of an evening that runs to 02:00, and one that ended at midnight is in
// the way of a bar pulled back over it.
//
// The night is Saturday 19 to Sunday 20 December 2026 unless a case says
// otherwise. Glasgow is on GMT then, so its clock reads as these instants do.
// ---------------------------------------------------------------------------

const VENUE = "00000000-0000-4000-8000-000000000001";
const ROOM = "00000000-0000-4000-8000-0000000000a1";
const OTHER_ROOM = "00000000-0000-4000-8000-0000000000a2";
const EVENT = "00000000-0000-4000-8000-0000000000e1";
const OTHER_EVENT = "00000000-0000-4000-8000-0000000000e2";
const SELF = "00000000-0000-4000-8000-0000000000b1";
const MIN = 60_000;

type Kind = "hold" | "ink";
type Span = readonly [startsAt: string, endsAt: string];
interface Neighbour {
  readonly title: string;
  readonly at: Span;
  readonly kind?: Kind;
  readonly room?: string;
  /** A set-up or clear-down of that booking's event in the room. */
  readonly phase?: Span;
}

const EVENING: Span = ["2026-12-19T18:00Z", "2026-12-19T23:00Z"];
const LATE: Neighbour = { title: "Late party", at: ["2026-12-20T00:30Z", "2026-12-20T03:30Z"] };
const BREAKFAST: Neighbour = { title: "Breakfast", at: ["2026-12-19T08:00Z", "2026-12-19T10:00Z"] };

const ms = (instant: string): number => Date.parse(instant);
const iso = (instant: string): string => new Date(instant).toISOString();

function booking(id: string, title: string, at: Span, kind: Kind, eventId: string | null, spaceId: string): CalendarResponse["entries"][number] {
  return {
    entryType: "booking", id, spaceId, kind, status: "active", state: kind, title, eventType: "dinner",
    startsAt: iso(at[0]), endsAt: iso(at[1]), rank: null, jointFlag: false, decisionAt: null, ownerUserId: null,
    nextAction: null, nextActionDueAt: null, eventId, seriesId: null,
  } as CalendarResponse["entries"][number];
}

/** The office's day for a bar at `at`, with these other bookings in the read. */
function officeDay(at: Span, kind: Kind, neighbours: readonly Neighbour[]): RibbonDay {
  const entries = [booking(SELF, "Chamber dinner", at, kind, EVENT, ROOM)];
  neighbours.forEach((one, index) => {
    const eventId = one.phase === undefined ? null : OTHER_EVENT;
    entries.push(booking(`00000000-0000-4000-8000-0000000000c${String(index)}`, one.title, one.at, one.kind ?? "ink", eventId, one.room ?? ROOM));
    if (one.phase !== undefined) {
      entries.push({
        entryType: "phase", id: `00000000-0000-4000-8000-0000000000f${String(index)}`, spaceId: ROOM, eventId: OTHER_EVENT, eventName: one.title,
        name: "Setup", startsAt: iso(one.phase[0]), endsAt: iso(one.phase[1]), sortOrder: 0,
      } as CalendarResponse["entries"][number]);
    }
  });
  const day = buildRibbonDay({
    venueId: VENUE,
    range: { from: new Date(ms(at[0]) - 7 * 24 * 60 * MIN).toISOString(), to: new Date(ms(at[0]) + 7 * 24 * 60 * MIN).toISOString() },
    rooms: [{ id: ROOM, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
    entries,
    conflicts: { conflicts: [], checks: {
      inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
      turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
    } },
    turnaroundRules: [{ spaceId: null, eventType: null, name: "House default", minutes: 90, isActive: true }],
  }, EVENT, ROOM);
  if (day === null) throw new Error("the fixture's booking is not on the bar");
  return day;
}

const typed = (day: RibbonDay, at: Span): ReturnType<typeof typedRibbonDrag> => typedRibbonDrag(day, day.self, ms(at[0]), ms(at[1]));
const pulled = (day: RibbonDay, mode: RibbonDragMode, minutes: number): ReturnType<typeof moveRibbonDrag> =>
  moveRibbonDrag(beginRibbonDrag(mode, day.self), day, minutes * MIN, false);
const landsAt = (drag: { readonly proposedStartMs: number; readonly proposedEndMs: number }): readonly string[] =>
  [drag.proposedStartMs, drag.proposedEndMs].map((at) => new Date(at).toISOString().slice(0, 16));

function typedDrop(day: RibbonDay, at: Span): Extract<RibbonDrop, { effect: "commit" }> {
  const attempt = typed(day, at);
  if (!attempt.ok) throw new Error(`refused: ${attempt.blockedBy}`);
  const drop = dropRibbonDrag(attempt.drag, day);
  if (drop.effect !== "commit") throw new Error("nothing moved");
  return drop;
}

describe("the office's evening that runs past midnight is judged by the next morning's bookings", () => {
  it("a booking that starts at 00:30 the next day is known to the day the bar stands on", () => {
    const day = officeDay(EVENING, "ink", [LATE]);
    expect(day.ghosts.map((ghost) => [ghost.title, ghost.exclusion])).toEqual([["Late party", "hard"]]);
    // The bar's own day stays its own: what is typed is a time of that day.
    expect([day.range.fromMs, day.range.toMs]).toEqual([ms("2026-12-19T00:00Z"), ms("2026-12-20T00:00Z")]);
  });

  it("a confirmed evening typed as 7pm to 2am is refused, and the booking in the way is named", () => {
    expect(typed(officeDay(EVENING, "ink", [LATE]), ["2026-12-19T19:00Z", "2026-12-20T02:00Z"])).toEqual({ ok: false, blockedBy: "Late party" });
  });

  it("a provisional one is warned that it lands under that booking, and goes", () => {
    const drop = typedDrop(officeDay(EVENING, "hold", [LATE]), ["2026-12-19T19:00Z", "2026-12-20T02:00Z"]);
    expect(drop.warning).toContain("Lands under \"Late party\"");
    expect(drop.needsInkConfirm).toBe(false);
  });

  it("one that ends at midnight only touches a booking that starts then: not refused, but told of the turnaround", () => {
    const day = officeDay(EVENING, "ink", [{ title: "Night shoot", at: ["2026-12-20T00:00Z", "2026-12-20T02:00Z"] }]);
    const drop = typedDrop(day, ["2026-12-19T19:00Z", "2026-12-20T00:00Z"]);
    expect(drop.warning).toContain("turnaround guideline (90 minutes)");
  });

  it("one that ends at 02:15 is told of the turnaround before a booking at 03:30", () => {
    const day = officeDay(EVENING, "ink", [{ title: "Market set-up", at: ["2026-12-20T03:30Z", "2026-12-20T08:00Z"] }]);
    const attempt = typed(day, ["2026-12-19T19:00Z", "2026-12-20T02:15Z"]);
    expect(attempt.ok ? attempt.drag.bufferHit?.startMs : "refused").toBe(ms("2026-12-20T02:00Z"));
  });

  it.each([
    ["the night the clocks go back, 8 real hours", ["2026-10-24T17:00Z", "2026-10-24T22:00Z"], ["2026-10-24T23:30Z", "2026-10-25T03:00Z"], ["2026-10-24T18:00Z", "2026-10-25T02:00Z"]],
    ["the night they go forward, 6 real hours", ["2027-03-27T18:00Z", "2027-03-27T22:00Z"], ["2027-03-28T00:30Z", "2027-03-28T04:00Z"], ["2027-03-27T19:00Z", "2027-03-28T01:00Z"]],
  ] as const)("a confirmed 7pm to 2am is refused on %s", (_night, bar, other, asked) => {
    expect(typed(officeDay(bar, "ink", [{ title: "Late party", at: other }]), asked)).toEqual({ ok: false, blockedBy: "Late party" });
  });

  it("on the night the clocks go forward the gap to a 02:30 booking is half an hour, and the turnaround is told", () => {
    const day = officeDay(["2027-03-27T18:00Z", "2027-03-27T22:00Z"], "ink", [{ title: "Run club", at: ["2027-03-28T01:30Z", "2027-03-28T04:00Z"] }]);
    const attempt = typed(day, ["2027-03-27T19:00Z", "2027-03-28T01:00Z"]);
    expect(attempt.ok ? attempt.drag.bufferHit?.startMs : "refused").toBe(ms("2027-03-28T00:00Z"));
  });

  it("another room's booking at that hour is nobody's wall here", () => {
    const day = officeDay(EVENING, "ink", [{ ...LATE, room: OTHER_ROOM }]);
    expect(day.ghosts).toEqual([]);
    expect(typedDrop(day, ["2026-12-19T19:00Z", "2026-12-20T02:00Z"]).warning).toBeNull();
  });
});

describe("a bar pulled over midnight, either way, meets what stands there", () => {
  it("a confirmed bar pulled two hours later stops where the 00:30 booking starts", () => {
    const drag = pulled(officeDay(EVENING, "ink", [LATE]), "move", 120);
    expect(landsAt(drag)).toEqual(["2026-12-19T19:30", "2026-12-20T00:30"]);
    expect(drag.overshootMs).toBe(30 * MIN);
  });

  it("a provisional bar goes there, and is told what it lands under", () => {
    const drag = pulled(officeDay(EVENING, "hold", [LATE]), "move", 120);
    expect(landsAt(drag)).toEqual(["2026-12-19T20:00", "2026-12-20T01:00"]);
    expect(drag.coveredInkTitle).toBe("Late party");
  });

  it("the end of a confirmed bar pulled three hours later stops there too", () => {
    const drag = pulled(officeDay(EVENING, "ink", [LATE]), "resize-end", 180);
    expect(landsAt(drag)).toEqual(["2026-12-19T18:00", "2026-12-20T00:30"]);
    expect(drag.overshootMs).toBe(90 * MIN);
  });

  it.each(["move", "resize-start"] as const)("a confirmed bar that starts at midnight, pulled earlier (%s), stops where the evening before it ends", (mode) => {
    const day = officeDay(["2026-12-20T00:00Z", "2026-12-20T04:00Z"], "ink", [{ title: "Long dinner", at: ["2026-12-19T20:00Z", "2026-12-20T00:00Z"] }]);
    const drag = pulled(day, mode, -15);
    expect(landsAt(drag)).toEqual(["2026-12-20T00:00", "2026-12-20T04:00"]);
    expect(drag.overshootMs).toBe(-15 * MIN);
  });

  it("a provisional bar pulled back over midnight is told of the evening it lands under", () => {
    const day = officeDay(["2026-12-20T00:30Z", "2026-12-20T03:30Z"], "hold", [{ title: "Long dinner", at: ["2026-12-19T20:00Z", "2026-12-20T00:00Z"] }]);
    expect(pulled(day, "move", -60).coveredInkTitle).toBe("Long dinner");
  });

  it("a bar pulled back over more bookings than one day holds still stops at the last of them, not where it began", () => {
    // Twelve one-hour hires, back to back over midnight, and a one-hour bar after a free hour.
    const hires = Array.from({ length: 12 }, (_, index): Neighbour => ({
      title: `Hire ${String(index + 1)}`,
      at: [new Date(ms("2026-12-19T19:00Z") + index * 60 * MIN).toISOString(), new Date(ms("2026-12-19T20:00Z") + index * 60 * MIN).toISOString()],
    }));
    const day = officeDay(["2026-12-20T08:00Z", "2026-12-20T09:00Z"], "ink", hires);
    const drag = pulled(day, "move", -13 * 60);
    expect(landsAt(drag)).toEqual(["2026-12-20T07:00", "2026-12-20T08:00"]);
    expect(drag.wallTitle).toBe("Hire 12");
  });
});

describe("the wall that is named is the wall that was met", () => {
  it.each([
    ["later, into the next morning's", 120, "Late party"],
    ["earlier, into the same morning's", -540, "Breakfast"],
  ])("a confirmed bar pulled %s booking names it", (_which, minutes, title) => {
    expect(pulled(officeDay(EVENING, "ink", [BREAKFAST, LATE]), "move", minutes).wallTitle).toBe(title);
  });

  it("nothing is named where nothing stopped the bar, or once it is back where it began", () => {
    const day = officeDay(EVENING, "ink", [BREAKFAST, LATE]);
    expect(pulled(day, "move", 30).wallTitle).toBeNull();
    expect(moveRibbonDrag(pulled(day, "move", 120), day, 0, false).wallTitle).toBeNull();
  });
});

describe("a neighbour whose set-up already runs into a confirmed bar", () => {
  // The bar is confirmed to 02:00; the next booking's set-up has the room from 01:30.
  const overlapped = (): RibbonDay => officeDay(["2026-12-19T19:00Z", "2026-12-20T02:00Z"], "ink", [
    { title: "Market", at: ["2026-12-20T03:00Z", "2026-12-20T08:00Z"], phase: ["2026-12-20T01:30Z", "2026-12-20T03:00Z"] },
  ]);

  it("where the bar stands it names no wall: it has not been stopped", () => {
    expect(pulled(overlapped(), "move", 0).wallTitle).toBeNull();
    expect(pulled(overlapped(), "move", -15).wallTitle).toBe("Market");
  });

  it("the start pulled an hour earlier goes an hour earlier: the bar never falls in on its end", () => {
    expect(landsAt(pulled(overlapped(), "resize-start", -60))).toEqual(["2026-12-19T18:00", "2026-12-20T02:00"]);
  });

  it("nor within a day, where the next booking's set-up begins before the bar's end", () => {
    const day = officeDay(["2026-12-19T12:00Z", "2026-12-19T16:00Z"], "ink", [
      { title: "Market", at: ["2026-12-19T17:00Z", "2026-12-19T21:00Z"], phase: ["2026-12-19T15:30Z", "2026-12-19T17:00Z"] },
    ]);
    expect(landsAt(pulled(day, "resize-start", -60))).toEqual(["2026-12-19T11:00", "2026-12-19T16:00"]);
  });

  it("the end pulled goes to where that set-up starts", () => {
    expect(landsAt(pulled(overlapped(), "resize-end", 15))).toEqual(["2026-12-19T19:00", "2026-12-20T01:30"]);
  });

  it("the same at the other end: a clear-down that runs on past the bar's start leaves its end to be pulled", () => {
    const day = officeDay(["2026-12-20T00:30Z", "2026-12-20T04:00Z"], "ink", [
      { title: "Long dinner", at: ["2026-12-19T19:00Z", "2026-12-20T00:00Z"], phase: ["2026-12-20T00:00Z", "2026-12-20T01:00Z"] },
    ]);
    expect(landsAt(pulled(day, "resize-end", 60))).toEqual(["2026-12-20T00:30", "2026-12-20T05:00"]);
    expect(landsAt(pulled(day, "resize-start", -15))).toEqual(["2026-12-20T01:00", "2026-12-20T04:00"]);
  });
});

describe("the client's evening that runs past midnight", () => {
  const busy = (at: Span): RoomDaySpan => ({ kind: "busy", startsAt: iso(at[0]), endsAt: iso(at[1]) });
  function clientDay(spans: readonly RoomDaySpan[], unreadFromMs: number | null = null): RibbonDay {
    const day = buildClientRibbonDay({
      spans, space: { id: ROOM, name: "Grand Hall" }, timeZone: "Europe/London", turnaroundMinutes: 90, eventName: "Our dinner",
      own: { bookingId: SELF, kind: "hold", title: "Our dinner", startMs: ms(EVENING[0]), endMs: ms(EVENING[1]) }, draft: null, unreadFromMs,
    });
    if (day === null) throw new Error("the fixture's booking is not on the bar");
    return day;
  }
  const warningFor = (day: RibbonDay, at: Span): string => typedDrop(day, at).warning ?? "";

  it("a booked time at 00:30 refuses 7pm to 2am, named only as booked", () => {
    expect(typed(clientDay([busy(LATE.at)]), ["2026-12-19T19:00Z", "2026-12-20T02:00Z"])).toEqual({ ok: false, blockedBy: "Booked" });
  });

  it("a time running into hours that could not be read says so, and one that ends clear of them does not", () => {
    const day = clientDay([], ms("2026-12-20T04:00Z"));
    expect(warningFor(day, ["2026-12-19T19:00Z", "2026-12-20T05:00Z"])).toContain("from 04:00 on Sun 20 Dec could not be read");
    // Ninety minutes before the edge the turnaround into an unread booking cannot be told either.
    expect(warningFor(day, ["2026-12-19T19:00Z", "2026-12-20T02:31Z"])).toContain("could not be read");
    expect(warningFor(day, ["2026-12-19T19:00Z", "2026-12-20T02:30Z"])).toBe("");
  });

  it("what is known is still said beside what is not", () => {
    const day = clientDay([busy(["2026-12-19T14:00Z", "2026-12-19T18:00Z"])], ms("2026-12-20T04:00Z"));
    const warning = warningFor(day, ["2026-12-19T19:00Z", "2026-12-20T05:00Z"]);
    expect(warning).toContain("turnaround guideline (90 minutes)");
    expect(warning).toContain("could not be read");
  });

  it("with every read in, nothing is said of it", () => {
    expect(warningFor(clientDay([]), ["2026-12-19T19:00Z", "2026-12-20T05:00Z"])).toBe("");
  });
});
