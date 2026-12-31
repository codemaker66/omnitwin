import { describe, expect, it } from "vitest";
import { chair, door, LOOK, officeNight, summary, SUNDAY_MORNING, wine } from "../../../../test/office-night.js";
import { countWords, keptWords, nightDate, nightsCounted, noneWaitsWords, reviewedWords, standingWords, summaryOf, summaryWords, thingName } from "../nights-format.js";

const TZ = "Europe/London";

describe("a night in the office's list", () => {
  it("names the night by its day, with a year only when it is another", () => {
    expect([nightDate("2027-06-05", SUNDAY_MORNING, TZ), nightDate("2026-12-31", SUNDAY_MORNING, TZ)]).toEqual(["Saturday 5 June", "Thursday 31 December 2026"]);
  });

  it("says the close as the night itself does, and only what was written", () => {
    expect(summaryWords(summary({ used: 2, damage: 1, building: 0 }), false, TZ)).toBe("Closed at 00:42 by Elaine Kerr. 2 used, 1 damaged.");
    expect(summaryWords(summary({ used: 0, damage: 0, building: 0 }), false, TZ)).toBe("Closed at 00:42 by Elaine Kerr.");
    const open = summary({ standing: "open", closedAt: null, closedByName: null, used: 0, building: 0 });
    expect([summaryWords(open, false, TZ), summaryWords(open, true, TZ)]).toEqual(["Not closed. 1 damaged.", "Not closed yet. 1 damaged."]);
    expect(countWords({ used: 0, damage: 0, building: 2 })).toBe("2 about the building.");
  });

  it("says in words what is left to do, or who did it and what it came to", () => {
    expect(standingWords(summary())).toEqual({ words: "To look through", tone: "waits" });
    expect(standingWords(summary({ standing: "open" }))).toBeNull();
    const by = (more: Parameters<typeof summary>[0]): string | undefined => standingWords(summary({ standing: "reviewed", reviewedByName: "Fiona Shaw", ...more }))?.words;
    expect([by({ chargeMinor: 4500 }), by({}), by({ used: 0, damage: 0 }), by({ reviewedByName: "Fiona S.", chargeMinor: 4500 })]).toEqual([
      "Looked through by Fiona Shaw. £45.00.", "Looked through by Fiona Shaw. Nothing to charge.", "Looked through by Fiona Shaw.", "Looked through by Fiona S. £45.00.",
    ]);
  });

  it("tells of a night that has just been read as the venue's own list would", () => {
    expect(summaryOf(officeNight())).toEqual(summary());
    const looked = officeNight({ standing: "reviewed", review: LOOK, items: [wine({ decided: true, chargeMinor: 13_200 }), chair({ decided: true, chargeMinor: 4500 }), door({ decided: true })] });
    expect(summaryOf(looked)).toEqual(summary({ standing: "reviewed", reviewedByName: "Fiona Shaw", chargeMinor: 17_700 }));
    // Something came in after the look: nobody stands named for it.
    expect(summaryOf(officeNight({ review: LOOK })).reviewedByName).toBeNull();
  });
});

describe("when no night waits to be looked through", () => {
  const looked = summary({ standing: "reviewed", reviewedByName: "Fiona Shaw" });
  const open = summary({ day: "2027-06-06", standing: "open", closedAt: null, closedByName: null });

  it("says so of the nights that were closed, and never of every night: one on which nothing was pressed is on no list", () => {
    expect(noneWaitsWords([looked], false)).toBe("Every night that was closed has been looked through.");
    expect(noneWaitsWords([open, looked], false)).toBe("Every night that was closed has been looked through.");
  });

  it("says of a list without a close only that none has reached the venue, and tells it from one whose closed nights are further back", () => {
    expect([noneWaitsWords([], false), noneWaitsWords([open], false)]).toEqual(["No close has reached the venue yet.", "No close has reached the venue yet."]);
    expect(noneWaitsWords([open], true)).toBe("Every night that was closed has been looked through.");
  });
});

describe("a night that was looked through", () => {
  it("says who, when, and what is kept", () => {
    expect(reviewedWords(LOOK, SUNDAY_MORNING, TZ)).toBe("Looked through by Fiona Shaw at 09:12.");
    expect(reviewedWords(LOOK, SUNDAY_MORNING + 24 * 3_600_000, TZ)).toMatch(/^Looked through by Fiona Shaw on .*6 Jun.* at 09:12\.$/u);
    expect(keptWords(officeNight({ items: [chair({ decided: true, chargeMinor: 4500 })] }))).toBe("£45.00 is kept here for the invoice.");
    expect([keptWords(officeNight()), keptWords(officeNight({ items: [door()] })), keptWords(officeNight({ items: [] }))]).toEqual(["There is nothing to charge.", "", ""]);
  });
});

it("names a thing by its own words, short enough to press", () => {
  expect(thingName({ quantity: 3, words: " bottles of  house red. " })).toBe("3 × bottles of house red");
  expect(thingName({ quantity: null, words: "a gilt chair from the front row, its back leg split along the grain" })).toBe("a gilt chair from the front row, its back leg…");
  expect(thingName({ quantity: null, words: "x".repeat(80) })).toBe(`${"x".repeat(47)}…`);
  expect([nightsCounted(1), nightsCounted(12)]).toEqual(["1 night", "12 nights"]);
});
