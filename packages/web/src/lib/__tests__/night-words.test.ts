import { describe, expect, it } from "vitest";
import type { Night } from "@omnitwin/types";
import type { NightRow } from "../night-kept.js";
import { DEVICE_WORDS, HOLD_WORDS, readRefusal } from "../night-words.js";

const ITEM = "00000000-0000-4000-8000-0000000000c1";
const AT = "2027-06-05T23:42:00.000Z";

const night: Night = {
  day: "2027-06-05", standing: "open", rooms: [], lockup: { ticked: 0, of: 0 }, suppliersStillIn: 0, lastGuest: null, close: null, review: null, figuresShown: false, currency: "GBP",
  items: [{
    id: ITEM, kind: "damage", words: "a chair", quantity: null, bookingId: null, spaceId: null, photos: [], photosGone: false, writtenAt: AT, writtenByUserId: null,
    writtenByName: "Graham", revision: 2, afterClose: false, decided: false, chargeMinor: null, chargeNote: null,
  }],
};

function refusedRow(kind: NightRow["kind"], code: string, message = "The venue’s own sentence.", photos: readonly ("here" | "venue")[] = []): NightRow {
  const base = { id: "a", authorUserId: "elaine", venueId: "hall", day: night.day, at: AT, order: AT, sent: false, follows: null, version: 1, refused: { code, message, at: AT } };
  switch (kind) {
    case "thing": return {
      ...base, kind, itemId: ITEM, revision: 1, photosAgain: false, thing: { kind: "damage", words: "two gilt chairs", quantity: null, bookingId: null, spaceId: null },
      photos: photos.map((where, index) => ({ id: String(index), picture: where === "here" ? new Blob(["x"]) : null, fileId: "f" })),
    };
    case "remove": return { ...base, kind, itemId: ITEM, revision: 1, words: "a chair" };
    case "guest": return { ...base, kind, leftAt: AT, was: null };
    case "close": return { ...base, kind };
    case "reopen": return { ...base, kind, closeId: ITEM };
  }
}

describe("what a person reads of a refusal", () => {
  it("offers both versions where the thing still stands, and a new one where it has gone since", () => {
    expect(readRefusal(refusedRow("thing", "NIGHT_ITEM_CHANGED"), night, false)).toEqual({
      words: "This has been changed since you opened it. Read both, and choose which it is to be.", remedies: ["choose"],
    });
    expect(readRefusal(refusedRow("thing", "NIGHT_ITEM_CHANGED"), { ...night, items: [] }, false)).toEqual({
      words: "Somebody has taken this away since you opened it. Write it as a new one if it should stay.", remedies: ["as-new", "copy"],
    });
    // Before or after they took it away, nobody can tell: only that it was not.
    expect(readRefusal(refusedRow("remove", "NIGHT_ITEM_CHANGED"), night, false)).toEqual({
      words: "This has been changed elsewhere, so it was not taken away. Read it as it is now, then take it away again or leave it.", remedies: ["choose"],
    });
    // Taken away by somebody else in the meantime: there is nothing left to choose.
    expect(readRefusal(refusedRow("remove", "NIGHT_ITEM_CHANGED"), { ...night, items: [] }, false)).toEqual({ words: "It is not on that night any more.", remedies: [] });
  });

  it("says who took a thing away, and which photographs went with it", () => {
    const words = "Graham took this away since you opened it. Write it as a new one if it should stay.";
    expect(readRefusal(refusedRow("thing", "NIGHT_ITEM_REMOVED", words, ["here"]), night, false)).toEqual({ words, remedies: ["as-new", "copy"] });
    expect(readRefusal(refusedRow("thing", "NIGHT_ITEM_REMOVED", words, ["here", "venue"]), night, false).words).toBe(`${words} A photograph that was with it has gone with it.`);
    expect(readRefusal(refusedRow("thing", "NIGHT_ITEM_NOT_FOUND", "That is not on this night.", ["venue", "venue"]), night, false).words)
      .toBe("This is not on that night any more. Write it as a new one if it should stay. The photographs that were with it have gone with it.");
  });

  it("sends the floor to the office with a night that has passed, and the office nowhere", () => {
    expect(readRefusal(refusedRow("thing", "NIGHT_OVER"), night, false)).toEqual({
      words: "It is too late to change that night from here, and no page lets the office do it either. Copy your words and give them to the office yourself.", remedies: ["copy"],
    });
    // The close is the one part of a night that the office has a press for, on its own page.
    expect(readRefusal(refusedRow("close", "NIGHT_OVER"), night, false)).toEqual({
      words: "It is too late to change that night from here. The office can still close it on the Nights page, up to a month after it, if anything is written on it.", remedies: [],
    });
    expect(readRefusal(refusedRow("remove", "NIGHT_OVER"), night, false)).toEqual({
      words: "It is too late to change that night from here, and no page lets the office do it either. Tell them what is wrong with it.", remedies: [],
    });
    expect(readRefusal(refusedRow("guest", "NIGHT_OVER"), night, false)).toEqual({
      words: "It is too late to change that night from here, and no page lets the office do it either.", remedies: [],
    });
    expect(readRefusal(refusedRow("thing", "NIGHT_OVER"), night, true).words).toBe("That night is too long ago to write on now.");
  });

  it.each<readonly [string, NightRow["kind"], string, readonly string[]]>([
    ["a full night", "thing", "NIGHT_FULL", ["again", "copy"]],
    ["a thing the office has looked at", "thing", "NIGHT_ITEM_DECIDED", ["copy"]],
    ["taking away a thing the office has looked at", "remove", "NIGHT_ITEM_DECIDED", []],
    ["somebody else's thing", "thing", "NIGHT_ITEM_NOT_YOURS", ["copy"]],
    ["a photograph gone twice", "thing", "NIGHT_PHOTO_GONE", ["without-photographs", "correct", "copy"]],
    ["a photograph this device lost", "thing", "PHOTO_UNREADABLE", ["correct", "without-photographs", "copy"]],
    ["a photograph not taken", "thing", "PHOTO_NOT_TAKEN", ["correct", "without-photographs", "copy"]],
    ["a booking moved to another night", "thing", "NIGHT_BOOKING_NOT_THERE", ["correct", "copy"]],
    ["another time for the last guest", "guest", "NIGHT_CHANGED", ["choose"]],
    ["a time that is not of that night", "guest", "NIGHT_LAST_GUEST_NOT_THAT_NIGHT", ["correct"]],
    ["a night opened again since", "close", "NIGHT_REOPENED_SINCE", ["close"]],
    ["somebody else's close", "reopen", "NIGHT_CLOSE_NOT_YOURS", []],
    ["a night the office has been through", "reopen", "NIGHT_REVIEWED", []],
    ["a clock that runs ahead", "close", "NIGHT_CLOCK_AHEAD", ["again"]],
    ["a clock that runs behind", "thing", "NIGHT_NOT_YET", ["again"]],
    ["a refusal this page does not know", "thing", "NIGHT_SOMETHING_NEW", ["correct", "copy"]],
    ["a close it does not know why", "close", "VALIDATION_ERROR", ["close"]],
  ])("gives a way on for %s", (_name, kind, code, remedies) => {
    const read = readRefusal(refusedRow(kind, code), night, false);
    expect(read.remedies).toEqual(remedies);
    expect(read.words).toMatch(/^[A-Z“].*\.$/u);
  });

  it("never shows a sentence that was not written for a person", () => {
    expect(readRefusal(refusedRow("thing", "VALIDATION_ERROR", "body/words must NOT have fewer than 1 characters"), night, false).words).toBe("The venue did not take this as it is.");
  });

  it("says of every hold that what was pressed waits here, or that its words do", () => {
    for (const words of Object.values(HOLD_WORDS)) expect(words).toMatch(/waits here/u);
  });

  it("speaks of the device only where it does not simply keep what is pressed, and then says what to do", () => {
    expect([DEVICE_WORDS.reading, DEVICE_WORDS.keeps]).toEqual([null, null]);
    // What goes with the page is said as that, whether the device has no storage or a full one.
    for (const device of ["keeps-nothing", "could-not-keep"] as const) expect(DEVICE_WORDS[device]).toMatch(/this page only: stay on it until /u);
    // That can be a press that the venue refused, which waits for nothing.
    expect(DEVICE_WORDS["could-not-keep"]).not.toMatch(/waits/u);
    expect(DEVICE_WORDS.unread).toMatch(/does not say what waits on it/u);
  });
});
