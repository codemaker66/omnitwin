import { describe, expect, it } from "vitest";
import { judgeKeptTick, sortKeptTicks } from "../kept-ticks.js";
import type { QueuedProgressOp } from "../progress-sync-queue.js";

// ---------------------------------------------------------------------------
// What becomes of a tick that waited: the server stamps a check as it arrives
// and lets a clearing delete anybody's, so an old or overtaken one is judged
// before it is sent.
// ---------------------------------------------------------------------------

const NOW = Date.parse("2026-10-10T19:30:00.000Z");
const ago = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString();
const ELAINE = { authorUserId: "elaine", authorName: "Elaine", venueId: "hall" };
const GRAHAM = { authorUserId: "graham", authorName: "Graham", venueId: "hall" };

function tick(desiredChecked: boolean, tappedAgo: number, more: Partial<QueuedProgressOp> = {}): QueuedProgressOp {
  return { configId: "sheet", eventId: null, rowKey: "row", desiredChecked, queuedAt: ago(tappedAgo), tappedAt: ago(tappedAgo), ...ELAINE, ...more };
}

describe("a tick that waited is judged against the check the server holds", () => {
  it("adds nothing where the sheet says so already", () => {
    expect(judgeKeptTick(tick(true, 10), ago(200), NOW)).toBe("same");
    expect(judgeKeptTick(tick(false, 10), undefined, NOW)).toBe("same");
  });

  it("goes when it is of this evening and nobody has touched the row since", () => {
    expect(judgeKeptTick(tick(true, 10), undefined, NOW)).toBe("send");
    expect(judgeKeptTick(tick(true, 12 * 60 - 1), undefined, NOW)).toBe("send");
    expect(judgeKeptTick(tick(false, 10), ago(40), NOW)).toBe("send");
  });

  it("never undoes a check made after it", () => {
    expect(judgeKeptTick(tick(false, 40), ago(10), NOW)).toBe("overtaken");
    expect(judgeKeptTick(tick(false, 40, { against: ago(200) }), ago(10), NOW)).toBe("overtaken");
    // Yesterday's clearing against this morning's check.
    expect(judgeKeptTick(tick(false, 26 * 60), ago(8 * 60), NOW)).toBe("overtaken");
  });

  it("asks where two clocks are too close to say which came first", () => {
    expect(judgeKeptTick(tick(false, 10), ago(7), NOW)).toBe("ask");
    expect(judgeKeptTick(tick(false, 10), ago(13), NOW)).toBe("ask");
  });

  it("goes, however close, when it clears the very check the sheet showed", () => {
    const check = ago(12);
    expect(judgeKeptTick(tick(false, 10, { against: check }), check, NOW)).toBe("send");
    // One made here a moment before is known by when its answer came.
    const answered = new Date(Date.parse(check) + 800).toISOString();
    expect(judgeKeptTick(tick(false, 10, { against: answered }), check, NOW)).toBe("send");
    // A check made after the clearing is not that one, however near its time.
    expect(judgeKeptTick(tick(false, 10, { against: ago(10) }), new Date(NOW - 10 * 60_000 + 3_000).toISOString(), NOW)).toBe("ask");
  });

  it("asks after twelve hours, a check and a clearing alike", () => {
    expect(judgeKeptTick(tick(true, 12 * 60 + 1), undefined, NOW)).toBe("ask");
    const check = ago(30 * 60);
    expect(judgeKeptTick(tick(false, 26 * 60, { against: check }), check, NOW)).toBe("ask");
  });

  it("reads the device's own clock on a tick kept before ticks had a better one", () => {
    const older = { configId: "sheet", rowKey: "row", desiredChecked: true, queuedAt: ago(26 * 60), authorUserId: "elaine" };
    expect(judgeKeptTick(older, undefined, NOW)).toBe("ask");
  });
});

describe("the ticks on a device are sorted for the person signed in", () => {
  const here = { personId: "elaine", venueId: "hall", onSheet: (op: QueuedProgressOp) => op.configId === "sheet", open: true, checkedAt: {}, askedElsewhere: () => false, nowMs: NOW };

  it("counts only theirs, and tells the rest apart", () => {
    const mine = tick(true, 10);
    const old = tick(true, 26 * 60, { rowKey: "old" });
    const colleagues = tick(true, 10, { rowKey: "b", ...GRAHAM });
    const nobodys = tick(true, 10, { rowKey: "c", authorUserId: undefined, authorName: undefined, venueId: undefined });
    const said = tick(false, 10, { rowKey: "d", ...GRAHAM });
    const otherSheet = tick(true, 10, { configId: "other", ...GRAHAM });
    const sorted = sortKeptTicks([mine, old, colleagues, nobodys, said, otherSheet], here);
    expect(sorted).toEqual({
      mine: [mine], asks: [old], asksElsewhere: [], colleagues: [colleagues], nobodys: [nobodys], otherSheets: [otherSheet], anotherVenue: false, said: [said],
    });
  });

  it("gives no word of another venue's, and says nothing of an older one whose sheet is not open", () => {
    const theirs = tick(true, 10, { configId: "other", ...GRAHAM, venueId: "elsewhere" });
    expect(sortKeptTicks([theirs], here)).toMatchObject({ anotherVenue: true, colleagues: [], otherSheets: [] });
    const older = tick(true, 10, { configId: "other", ...GRAHAM, venueId: undefined });
    expect(sortKeptTicks([older], here)).toMatchObject({ anotherVenue: false, colleagues: [], otherSheets: [], nobodys: [] });
    // Nor of this sheet's, while it has not opened for them.
    expect(sortKeptTicks([tick(true, 10, { ...GRAHAM, venueId: undefined })], { ...here, open: false })).toMatchObject({ colleagues: [], nobodys: [] });
  });

  it("is empty with nobody signed in", () => {
    expect(sortKeptTicks([tick(true, 10)], { ...here, personId: null })).toMatchObject({ mine: [], colleagues: [], otherSheets: [] });
  });
});
