import { describe, expect, it } from "vitest";
import { eventOfPress, isDrawn, isForAnotherEvent, judgeKeptTick, sortKeptTicks, waitsForItsSheet, type WhyItStays } from "../kept-ticks.js";
import type { QueuedProgressOp } from "../progress-sync-queue.js";

// ---------------------------------------------------------------------------
// What becomes of a tick that waited: the server keeps a check at its press and
// lets a clearing delete anybody's, so an old or overtaken one is judged before
// it is sent.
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
    expect(judgeKeptTick(tick(false, 10, { against: ago(40) }), ago(40), NOW)).toBe("send");
  });

  it("never undoes a check made after it", () => {
    expect(judgeKeptTick(tick(false, 40), ago(10), NOW)).toBe("overtaken");
    expect(judgeKeptTick(tick(false, 40, { against: ago(200) }), ago(10), NOW)).toBe("overtaken");
    // Yesterday's clearing against this morning's check.
    expect(judgeKeptTick(tick(false, 26 * 60), ago(8 * 60), NOW)).toBe("overtaken");
  });

  it("asks where a clearing is not of the check that stands, however long after it", () => {
    expect(judgeKeptTick(tick(false, 10), ago(40), NOW)).toBe("ask");
    expect(judgeKeptTick(tick(false, 10, { against: ago(60) }), ago(40), NOW, 12)).toBe("ask");
  });

  it("sends nothing of a clearing that takes back its author's own waiting checks, unless one of them is there", () => {
    const slip = tick(false, 10, { undoes: [ago(12), ago(11)] });
    expect(judgeKeptTick(slip, undefined, NOW)).toBe("nothing");
    expect(judgeKeptTick(slip, ago(40), NOW)).toBe("nothing");
    expect(judgeKeptTick(slip, ago(5), NOW)).toBe("nothing");
    // The server keeps a check at its press: this is hers, and its answer was lost.
    expect(judgeKeptTick(slip, ago(12), NOW)).toBe("send");
    // A colleague's, given in the same second.
    expect(judgeKeptTick(slip, new Date(Date.parse(ago(11)) + 400).toISOString(), NOW)).toBe("nothing");
    expect(judgeKeptTick(tick(false, 26 * 60, { undoes: [ago(26 * 60 + 1)] }), ago(26 * 60 + 1), NOW)).toBe("ask");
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

  it("sets a row that an earlier check of another number left open, and no other", () => {
    const twelve = tick(true, 10, { quantity: 12 });
    expect(judgeKeptTick(twelve, ago(40), NOW, 2)).toBe("send");
    // The same number, whichever was first, and a check that says none: nothing to add.
    expect(judgeKeptTick(twelve, ago(40), NOW, 12)).toBe("same");
    expect(judgeKeptTick(twelve, ago(5), NOW, 12)).toBe("same");
    expect(judgeKeptTick(twelve, ago(40), NOW)).toBe("same");
    // A check kept before checks carried their number says nothing of one.
    expect(judgeKeptTick(tick(true, 10), ago(40), NOW, 2)).toBe("same");
    // Of another day, it is asked about as any other is.
    expect(judgeKeptTick(tick(true, 26 * 60, { quantity: 12 }), ago(30 * 60), NOW, 2)).toBe("ask");
    // A clearing is judged by when the row was checked, whatever the number.
    expect(judgeKeptTick(tick(false, 40), ago(10), NOW, 2)).toBe("overtaken");
  });

  it("neither sends a check whose row was given another number after it was pressed, nor lets it go without a word", () => {
    const twelve = tick(true, 10, { quantity: 12 });
    expect(judgeKeptTick(twelve, ago(5), NOW, 2)).toBe("overtaken");
    expect(judgeKeptTick(twelve, ago(10), NOW, 2)).toBe("overtaken");
    expect(judgeKeptTick(twelve, ago(11), NOW, 2)).toBe("send");
    // Of another day too: what stands was given since.
    expect(judgeKeptTick(tick(true, 26 * 60, { quantity: 12 }), ago(5), NOW, 2)).toBe("overtaken");
  });

  it("does not send a check whose row was given another number after its sheet was read: its own can be the older one", () => {
    const two = tick(true, 10, { quantity: 2, sheetReadAt: ago(60) });
    expect(judgeKeptTick(two, ago(40), NOW, 12)).toBe("overtaken");
    // From before its sheet was read, that number is the older one: the sheet's own opened the row again.
    expect(judgeKeptTick(two, ago(90), NOW, 12)).toBe("send");
    // The same number is no other, and neither is one the check does not say.
    expect(judgeKeptTick(two, ago(40), NOW, 2)).toBe("same");
    expect(judgeKeptTick(two, ago(40), NOW)).toBe("same");
    expect(judgeKeptTick(two, ago(5), NOW, 12)).toBe("overtaken");
    // An open row takes it.
    expect(judgeKeptTick(two, undefined, NOW)).toBe("send");
  });

  it("reads the device's own clock on a tick kept before ticks had a better one", () => {
    const older = { configId: "sheet", rowKey: "row", desiredChecked: true, queuedAt: ago(26 * 60), authorUserId: "elaine" };
    expect(judgeKeptTick(older, undefined, NOW)).toBe("ask");
  });
});

describe("a kept tick is for the event it was pressed for", () => {
  const [DINNER, LUNCH] = ["00000000-0000-4000-8000-0000000000e1", "00000000-0000-4000-8000-0000000000e2"];

  it("is for the one its sheet's checks counted on, or the one in its address from before ticks kept that", () => {
    expect(eventOfPress(tick(true, 5, { eventId: DINNER, countsOn: LUNCH }))).toBe(LUNCH);
    expect(eventOfPress(tick(true, 5, { eventId: DINNER }))).toBe(DINNER);
    // For none: a sheet opened with no event, one whose checks counted on none, and a link with no event's id in it.
    expect([
      eventOfPress(tick(true, 5)), eventOfPress(tick(true, 5, { eventId: null })),
      eventOfPress(tick(true, 5, { eventId: DINNER, countsOn: null })), eventOfPress(tick(true, 5, { eventId: "tonight" })),
    ]).toEqual([null, null, null, null]);
  });

  it("is another's where the server keeps its sheet's checks for another now, or for none", () => {
    const op = tick(true, 5, { eventId: DINNER });
    expect([DINNER, LUNCH, null, undefined].map((place) => isForAnotherEvent(op, place))).toEqual([false, true, true, false]);
    expect([LUNCH, null].map((place) => isForAnotherEvent(tick(true, 5, { eventId: null }), place))).toEqual([false, false]);
  });

  it("is asked about there, whatever the other event's checks say, and a colleague's is kept for him", () => {
    const here = {
      personId: "elaine", venueId: "hall", onSheet: () => true, open: true, nowMs: NOW, stays: () => undefined,
      checkedAt: { row: ago(1), theirs: ago(1) }, place: LUNCH,
    };
    const mine = tick(true, 5, { eventId: DINNER });
    const theirs = tick(true, 5, { eventId: DINNER, rowKey: "theirs", ...GRAHAM });
    expect(sortKeptTicks([mine, theirs], here)).toMatchObject({ mine: [], asks: [], strays: [mine], said: [], colleagues: [theirs] });
    expect(sortKeptTicks([mine, theirs], { ...here, place: DINNER })).toMatchObject({ mine: [mine], strays: [], said: [theirs] });
  });
});

describe("a tick that waited, with no sheet open and the server not asked", () => {
  const nothingKnown = { left: false, place: undefined, nowMs: NOW };

  it("is known to wait for its sheet where a try left it there, where its sheet was last shown for another event, and where it is too old", () => {
    expect(waitsForItsSheet(tick(true, 10), { ...nothingKnown, left: true })).toBe(true);
    const dinner = "00000000-0000-4000-8000-0000000000e1";
    const forTheDinner = tick(true, 10, { eventId: dinner, countsOn: dinner });
    expect(waitsForItsSheet(forTheDinner, { ...nothingKnown, place: null })).toBe(true);
    expect(waitsForItsSheet(forTheDinner, { ...nothingKnown, place: dinner })).toBe(false);
    expect(waitsForItsSheet(tick(true, 12 * 60 + 1), nothingKnown)).toBe(true);
    const check = ago(30 * 60);
    expect(waitsForItsSheet(tick(false, 26 * 60, { against: check }), nothingKnown)).toBe(true);
    // From before ticks kept their event: only its own open sheet sends it.
    expect(waitsForItsSheet(tick(true, 10, { eventId: undefined }), nothingKnown)).toBe(true);
  });

  it("may go otherwise", () => {
    expect(waitsForItsSheet(tick(true, 10), nothingKnown)).toBe(false);
    expect(waitsForItsSheet(tick(false, 10, { against: ago(40) }), nothingKnown)).toBe(false);
    expect(waitsForItsSheet(tick(false, 10, { undoes: [ago(11)] }), nothingKnown)).toBe(false);
  });
});

describe("the ticks on a device are sorted for the person signed in", () => {
  const here = { personId: "elaine", venueId: "hall", onSheet: (op: QueuedProgressOp) => op.configId === "sheet", open: true, checkedAt: {}, stays: (): WhyItStays | undefined => undefined, nowMs: NOW };

  it("counts only theirs, and tells the rest apart", () => {
    const mine = tick(true, 10);
    const old = tick(true, 26 * 60, { rowKey: "old" });
    const colleagues = tick(true, 10, { rowKey: "b", ...GRAHAM });
    const nobodys = tick(true, 10, { rowKey: "c", authorUserId: undefined, authorName: undefined, venueId: undefined });
    const said = tick(false, 10, { rowKey: "d", ...GRAHAM });
    const otherSheet = tick(true, 10, { configId: "other", ...GRAHAM });
    const sorted = sortKeptTicks([mine, old, colleagues, nobodys, said, otherSheet], here);
    expect(sorted).toEqual({
      mine: [mine], asks: [old], strays: [], cleared: [], noted: [], asksElsewhere: [], colleagues: [colleagues], nobodys: [nobodys], otherSheets: [otherSheet], anotherVenue: false, said: [said],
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

  it("reads the numbers beside the checks: a colleague's check at the row's new number has something to say", () => {
    const theirs = tick(true, 10, { ...GRAHAM, quantity: 12 });
    const held = { ...here, checkedAt: { row: ago(40) } };
    expect(sortKeptTicks([theirs], { ...held, quantities: { row: 2 } })).toMatchObject({ colleagues: [theirs], said: [] });
    expect(sortKeptTicks([theirs], { ...held, quantities: { row: 12 } })).toMatchObject({ colleagues: [], said: [theirs] });
    // Given after his, the other number does not say what his did: it is told, and not let go of here.
    expect(sortKeptTicks([theirs], { ...held, checkedAt: { row: ago(5) }, quantities: { row: 2 } })).toMatchObject({ colleagues: [theirs], said: [] });
  });

  it("asks about a check whose row was cleared after it, until the sheet has it checked again", () => {
    const stays = (): WhyItStays => ({ why: "cleared", by: "Graham", at: ago(5) });
    const mine = tick(true, 10);
    expect(sortKeptTicks([mine], { ...here, stays })).toMatchObject({ mine: [], cleared: [{ op: mine, by: "Graham", at: ago(5) }] });
    expect(sortKeptTicks([mine], { ...here, stays, checkedAt: { row: ago(1) } })).toMatchObject({ mine: [mine], cleared: [] });
    // Of another sheet, it is told of where that sheet can be opened.
    const elsewhere = tick(true, 10, { configId: "other" });
    expect(sortKeptTicks([elsewhere], { ...here, stays })).toMatchObject({ asksElsewhere: [elsewhere], cleared: [] });
    expect([isDrawn("send", stays()), isDrawn("same", stays()), isDrawn("send", undefined), isDrawn("ask", undefined)]).toEqual([false, true, true, false]);
  });

  it("asks about a clearing that the server kept from the sheet, though the checks read here do not say why yet", () => {
    const stays = (): WhyItStays => ({ why: "asked" });
    const check = ago(40);
    const mine = tick(false, 10, { against: check });
    expect(sortKeptTicks([mine], { ...here, stays, checkedAt: { row: check } })).toMatchObject({ mine: [], asks: [mine] });
    expect(sortKeptTicks([mine], { ...here, stays })).toMatchObject({ mine: [mine], asks: [] });
    expect([isDrawn("send", stays()), isDrawn("same", stays())]).toEqual([false, true]);
  });

  it("neither counts nor tells a clearing that takes back what waited here alone", () => {
    const slip = tick(false, 10, { undoes: [ago(11)] });
    const colleagues = tick(false, 10, { undoes: [ago(11)], ...GRAHAM });
    expect(sortKeptTicks([slip, colleagues], { ...here, checkedAt: { row: ago(40) } })).toMatchObject({ mine: [], asks: [], colleagues: [], said: [colleagues] });
    expect(isDrawn("nothing", undefined)).toBe(false);
  });

  it("is empty with nobody signed in", () => {
    expect(sortKeptTicks([tick(true, 10)], { ...here, personId: null })).toMatchObject({ mine: [], colleagues: [], otherSheets: [] });
  });
});
