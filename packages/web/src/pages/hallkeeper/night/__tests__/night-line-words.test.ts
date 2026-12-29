import { describe, expect, it } from "vitest";
import type { Night } from "@omnitwin/types";
import { nightOnDevice, type NightRow, type NightRowBase } from "../../../../lib/night-kept.js";
import { ELAINE, GRAHAM, workOf, type FloorPerson } from "../../../../test/floor-people.js";
import { chair, door, wine } from "../../../../test/office-night.js";
import { dinner, drinks, HALL_CLOCK, SATURDAY, TWENTY_TO_ONE } from "../../../../test/night-board.js";
import { nightWith } from "../../../../test/quiet-nights.js";
import { nightLineWords, toLookThrough, type NightLineInput } from "../night-line-words.js";

const HALF_PAST_SIX = Date.parse("2027-06-05T17:30:00.000Z");
const NIGHT = nightWith(SATURDAY, { rooms: [dinner(), drinks({ doneAt: "2027-06-05T19:05:00.000Z" })], lockup: { ticked: 4, of: 6 } });
const CLOSED: Pick<Night, "standing" | "close"> = {
  standing: "closed", close: { id: "close", closedAt: "2027-06-05T23:42:00.000Z", closedByUserId: ELAINE.id, closedByName: "Elaine Kerr" },
};
const REFUSED = { code: "NIGHT_OVER", message: "", at: "2027-06-05T23:42:00.000Z" };

let made = 0;
function pressed(by: FloorPerson = ELAINE, more: Partial<NightRowBase> = {}): NightRowBase {
  made += 1;
  const at = "2027-06-05T23:42:00.000Z";
  return { ...workOf(by), id: `row-${String(made)}`, day: SATURDAY, at, order: `${at}${String(made)}`, sent: false, follows: null, refused: null, version: 1, ...more };
}

function line(more: Partial<NightLineInput> = {}, rows: readonly NightRow[] = []) {
  return nightLineWords({
    day: SATURDAY, night: NIGHT, status: "ready", last: false, nowMs: HALF_PAST_SIX, timeZone: HALL_CLOCK.timeZone,
    here: nightOnDevice(rows, { venueId: ELAINE.venueId, day: SATURDAY }, ELAINE.id), ...more,
  });
}

describe("the night's line on the board", () => {
  it("is quiet through the day, with how far the night is", () => {
    expect(line()).toEqual({ title: "Close the night", words: "1 of 2 rooms done · lock-up 4 of 6", calls: null, closed: false });
  });

  it("says so where no room is booked, or none of the bookings ends that night, and has no lock-up to speak of where the venue has no list", () => {
    expect(line({ night: nightWith(SATURDAY), nowMs: TWENTY_TO_ONE })).toMatchObject({ words: "no room booked", calls: null });
    expect(line({ night: nightWith(SATURDAY, { rooms: [dinner({ endsAt: "2027-06-08T17:00:00.000Z" })] }), nowMs: TWENTY_TO_ONE }).words).toBe("no booking ends tonight");
  });

  it("is the next thing to do once every booking has ended or its room is done", () => {
    expect(line({ nowMs: TWENTY_TO_ONE }).calls).toBe("next");
    expect(line({ night: { ...NIGHT, rooms: NIGHT.rooms.map((room) => ({ ...room, doneAt: "2027-06-05T17:20:00.000Z" })) } }).calls).toBe("next");
  });

  it("says when it was closed and by whom, and asks for nothing more", () => {
    expect(line({ night: { ...NIGHT, ...CLOSED }, nowMs: TWENTY_TO_ONE })).toEqual({ title: "The night", words: "Closed at 00:42 by Elaine Kerr", calls: null, closed: true });
  });

  it("in the morning says that last night is not closed, and what is left of it", () => {
    expect(line({ last: true })).toEqual({
      title: "Last night is not closed", words: "1 room not done · 1 room not cleaned · the last guest not recorded · 2 lock-up checks not ticked", calls: "next", closed: false,
    });
    const finished: Night = {
      ...NIGHT, rooms: [dinner({ doneAt: "2027-06-05T22:45:00.000Z", cleanedAt: "2027-06-05T23:10:00.000Z" })],
      lockup: { ticked: 6, of: 6 }, lastGuest: { leftAt: "2027-06-05T22:40:00.000Z", saidByName: "Graham" },
    };
    expect(line({ last: true, night: finished }).words).toBe("only the close is left");
    // As the account under it: somebody can still be in, and the last guest is asked for where the only booking runs on.
    expect(line({ last: true, night: { ...finished, suppliersStillIn: 1 } }).words).toBe("1 supplier still marked in");
    expect(line({ last: true, night: { ...finished, rooms: [dinner({ endsAt: "2027-06-08T17:00:00.000Z" })], lastGuest: null } }).words).toBe("the last guest not recorded");
  });

  it("calls a night that was left open past the next one by its date", () => {
    const called = "the night of Sat 5 Jun";
    expect(line({ last: true, called }).title).toBe("The night of Sat 5 Jun is not closed");
    expect(line({ last: true, called, night: { ...NIGHT, ...CLOSED } })).toMatchObject({ title: "The night of Sat 5 Jun", words: "Closed at 00:42 by Elaine Kerr" });
    expect(line({ last: true, called, night: null, status: "failed" }).title).toBe("The night of Sat 5 Jun");
  });

  it("asks nobody to close a night on which nothing happened, once it has passed", () => {
    expect(line({ last: true, night: nightWith(SATURDAY) })).toEqual({ title: "Last night", words: "no room was booked", calls: null, closed: false });
  });

  it("claims nothing of a night it has not read", () => {
    expect(line({ night: null, status: "loading" })).toEqual({ title: "Close the night", words: "", calls: null, closed: false });
    expect(line({ night: null, status: "failed" })).toEqual({ title: "Close the night", words: "could not be read", calls: null, closed: false });
  });
});

describe("what of a closed night waits for the office", () => {
  const waits = (more: Partial<Night>, rows: readonly NightRow[] = []): string | null =>
    toLookThrough({ ...NIGHT, ...CLOSED, ...more }, nightOnDevice(rows, { venueId: ELAINE.venueId, day: SATURDAY }, ELAINE.id));

  it("counts what was used or damaged and not decided on, and nothing about the building", () => {
    expect(waits({ items: [wine(), chair(), door()] })).toBe("2 things to look through");
    expect(waits({ items: [wine({ decided: true, chargeMinor: 13_200 }), chair(), door()] })).toBe("1 thing to look through");
    // The night itself is still to be looked through, with nothing in it to price.
    expect(waits({ items: [door()] })).toBe("To look through");
  });

  it("is nothing once it has been looked through, before it is closed, and where it could not be read", () => {
    expect(waits({ standing: "reviewed", items: [wine({ decided: true })] })).toBeNull();
    expect(waits({ standing: "open", close: null, items: [wine()] })).toBeNull();
    expect(toLookThrough(null, nightOnDevice([], { venueId: ELAINE.venueId, day: SATURDAY }, ELAINE.id))).toBeNull();
  });

  it("is nothing while this device is about to open the night again", () => {
    expect(waits({ items: [wine()] }, [{ ...pressed(), kind: "reopen", closeId: "close" }])).toBeNull();
  });
});

describe("the night's line, with something of it on this device", () => {
  it("says that a close waits here rather than anything finer", () => {
    expect(line({ nowMs: TWENTY_TO_ONE }, [{ ...pressed(), kind: "close" }])).toEqual({ title: "The night", words: "closed at 00:42, waiting to send", calls: null, closed: true });
  });

  it("counts what waits, also where the night could not be read", () => {
    const guest: NightRow = { ...pressed(), kind: "guest", leftAt: "2027-06-05T22:40:00.000Z", was: null };
    expect(line({ night: null, status: "failed" }, [guest])).toMatchObject({ words: "1 thing waits on this device to be sent", calls: null });
    expect(line({}, [guest, { ...pressed(), kind: "remove", itemId: "chair", revision: 1, words: "a gilt chair" }]).words).toBe("2 things wait on this device to be sent");
  });

  it("does not say that a close waits which changes nothing: the venue has the night closed", () => {
    expect(line({ night: { ...NIGHT, ...CLOSED } }, [{ ...pressed(), kind: "close" }]).words).toBe("1 thing waits on this device to be sent");
  });

  it("says whose it is that waits, where it is a colleague's", () => {
    expect(line({}, [{ ...pressed(GRAHAM), kind: "close" }])).toMatchObject({ title: "Close the night", words: "what Graham pressed waits on this device", closed: false });
  });

  it("asks this person to look at what the venue did not take", () => {
    expect(line({}, [{ ...pressed(ELAINE, { refused: REFUSED }), kind: "close" }])).toMatchObject({ words: "the venue did not take 1 thing you pressed", calls: "look" });
  });

  it("speaks for a night that has no line of its own any more", () => {
    const friday: NightRow = { ...pressed(ELAINE, { day: "2027-06-04", refused: REFUSED }), kind: "close" };
    expect(line({ lined: [SATURDAY] }, [friday])).toMatchObject({ words: "the venue did not take 1 thing you pressed for a night before", calls: "look" });
    // Friday's own line says it, where there is one.
    expect(line({ lined: ["2027-06-04", SATURDAY] }, [friday]).calls).toBeNull();
  });
});
