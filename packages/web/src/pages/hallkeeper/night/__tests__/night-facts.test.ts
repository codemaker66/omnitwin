import { describe, expect, it } from "vitest";
import {
  checksOf, dinner, DINNER, DRINKS, drinks, HALL_CLOCK, lockupCheck, SATURDAY, seenIn, supplierIn, TWENTY_TO_ONE,
} from "../../../../test/night-board.js";
import { nightWith } from "../../../../test/quiet-nights.js";
import { arrivalsKnown, isDue, roomCount, seeNight, type BoardFacts } from "../night-facts.js";

const NIGHT = nightWith(SATURDAY, { rooms: [dinner(), drinks()], lockup: { ticked: 1, of: 6 }, suppliersStillIn: 3 });
const TICKED = { doneAt: "2027-06-05T22:50:00.000Z", doneByUserId: null, doneByName: "Graham" };
const BAND = "00000000-0000-4000-8000-0000000000f1";
const FLORIST = "00000000-0000-4000-8000-0000000000f2";

function seen(facts: Partial<BoardFacts>, night = NIGHT) {
  return seeNight(night, { observations: [], checks: null, suppliers: null, ...facts }, HALL_CLOCK);
}

describe("what the board has read, laid over the night", () => {
  it("has a room done as soon as the board has, before the night is read again", () => {
    const { night, roomsWaiting } = seen({ observations: [seenIn(DINNER, "live", "2027-06-05T18:00:00.000Z"), seenIn(DINNER, "done", "2027-06-05T22:45:00.000Z")] });
    expect(night.rooms.map((room) => [room.bookingId, room.doneAt, room.cleanedAt])).toEqual([[DINNER, "2027-06-05T22:45:00.000Z", null], [DRINKS, null, null]]);
    expect([...roomsWaiting]).toEqual([]);
  });

  it("names the rooms whose last press is on this device only", () => {
    const { night, roomsWaiting } = seen({ observations: [seenIn(DINNER, "done", "2027-06-05T22:45:00.000Z", { id: "queued:1" })] });
    expect(night.rooms[0]?.doneAt).toBe("2027-06-05T22:45:00.000Z");
    expect([...roomsWaiting]).toEqual([DINNER]);
  });

  it("does not call a room done that was set going again after its Done", () => {
    const night = nightWith(SATURDAY, { rooms: [dinner({ doneAt: "2027-06-05T21:00:00.000Z" })] });
    expect(seen({ observations: [seenIn(DINNER, "live", "2027-06-05T21:20:00.000Z")] }, night).night.rooms[0]?.doneAt).toBeNull();
  });

  it("keeps when a room was done once it has been cleaned", () => {
    const night = nightWith(SATURDAY, { rooms: [dinner({ doneAt: "2027-06-05T22:45:00.000Z" })] });
    const [room] = seen({ observations: [seenIn(DINNER, "cleaned", "2027-06-05T23:10:00.000Z")] }, night).night.rooms;
    expect([room?.doneAt, room?.cleanedAt]).toEqual(["2027-06-05T22:45:00.000Z", "2027-06-05T23:10:00.000Z"]);
  });

  it("counts the lock-up as the board has it for that night, and never by another day's", () => {
    const lockup = [lockupCheck("one", "Bar shutter", { mark: TICKED }), lockupCheck("two", "Alarm")];
    expect(seen({ checks: checksOf(lockup) }).night.lockup).toEqual({ ticked: 1, of: 2 });
    expect(seen({ checks: checksOf(lockup, "2027-06-06") }).night.lockup).toEqual({ ticked: 1, of: 6 });
  });

  it("names who is still in of that night's suppliers alone", () => {
    const { night, stillIn } = seen({ suppliers: [
      supplierIn(BAND, "The Ceilidh Band"),
      supplierIn(FLORIST, "Fern and Thistle", { leftAt: "2027-06-05T17:00:00.000Z" }),
      // 03:30 on Sunday's own clock is still Saturday's night; 09:00 is not.
      supplierIn("night-security", "Night security", { arrivesAt: "2027-06-06T02:30:00.000Z" }),
      supplierIn("sunday", "Sunday’s caterer", { arrivesAt: "2027-06-06T08:00:00.000Z" }),
      supplierIn("not-in", "Not in yet", { arrivedAt: null }),
    ] });
    expect(stillIn?.map(({ name }) => name)).toEqual(["The Ceilidh Band", "Night security"]);
    expect(night.suppliersStillIn).toBe(2);
  });

  it("keeps the night's own count of suppliers where the board has read none", () => {
    const { night, stillIn } = seen({});
    expect(stillIn).toBeNull();
    expect(night.suppliersStillIn).toBe(3);
  });

  it("knows the suppliers once a read has come in, and still after a later one failed", () => {
    const band = supplierIn(BAND, "The Ceilidh Band");
    expect(arrivalsKnown(null)).toBeNull();
    expect(arrivalsKnown({ status: "loading", earlier: [], arrivals: [] })).toBeNull();
    expect(arrivalsKnown({ status: "failed", earlier: [], arrivals: [] })).toBeNull();
    expect(arrivalsKnown({ status: "ready", earlier: [], arrivals: [] })).toEqual([]);
    expect(arrivalsKnown({ status: "failed", earlier: [band], arrivals: [] })).toEqual([band]);
  });
});

describe("when the night is ready to be closed", () => {
  const AT_ELEVEN = Date.parse("2027-06-05T22:00:00.000Z");

  it("is once every booking has ended or its room is done", () => {
    expect(isDue(NIGHT, AT_ELEVEN)).toBe(false);
    expect(isDue(nightWith(SATURDAY, { rooms: [dinner({ doneAt: "2027-06-05T21:55:00.000Z" }), drinks()] }), AT_ELEVEN)).toBe(true);
    expect(isDue(NIGHT, TWENTY_TO_ONE)).toBe(true);
  });

  it("never is with no room in use", () => {
    expect(isDue(nightWith(SATURDAY), TWENTY_TO_ONE)).toBe(false);
  });

  it("counts each room once, and none that is booked on into the day after", () => {
    const lunch = drinks({ bookingId: "lunch", startsAt: "2027-06-05T11:00:00.000Z", endsAt: "2027-06-05T13:00:00.000Z", doneAt: "2027-06-05T13:05:00.000Z" });
    const fair = dinner({ bookingId: "fair", spaceId: "gallery", spaceName: "Gallery", endsAt: "2027-06-07T17:00:00.000Z" });
    const night = nightWith(SATURDAY, { rooms: [lunch, dinner({ doneAt: "2027-06-05T22:45:00.000Z", cleanedAt: "2027-06-05T23:10:00.000Z" }), drinks(), fair] });
    expect(roomCount(night, HALL_CLOCK.timeZone)).toEqual({ of: 2, done: 1, cleaned: 1 });
  });
});
