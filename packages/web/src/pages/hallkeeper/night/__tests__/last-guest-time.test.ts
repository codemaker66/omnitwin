import { describe, expect, it } from "vitest";
import type { Night } from "@omnitwin/types";
import { dinner, drinks, HALL_CLOCK, SATURDAY, TWENTY_TO_ONE } from "../../../../test/night-board.js";
import { nightWith } from "../../../../test/quiet-nights.js";
import { offeredGuestTime, readGuestTime } from "../last-guest-time.js";

const at = (iso: string): number => Date.parse(iso);
const nightOf = (...rooms: Night["rooms"]): Night => nightWith(SATURDAY, { rooms });
const offered = (night: Night, nowMs = TWENTY_TO_ONE) => offeredGuestTime(night, nowMs, HALL_CLOCK.timeZone);

describe("the time offered for the last guest", () => {
  it("is when the last room was done, to five minutes, and says so", () => {
    const night = nightOf(dinner({ doneAt: "2027-06-05T22:47:00.000Z" }), drinks({ doneAt: "2027-06-05T19:05:00.000Z" }));
    expect(offered(night)).toEqual({ ms: at("2027-06-05T22:45:00.000Z"), clock: "23:45", from: "from when the Grand Hall was done" });
  });

  it("is when the last booking was to end where nobody has said that it was done", () => {
    expect(offered(nightOf(dinner(), drinks()))).toEqual({ ms: at("2027-06-05T23:00:00.000Z"), clock: "00:00", from: "from when Hammermen dinner was booked to end" });
  });

  it("is never later than now", () => {
    // 23:03, with the dinner booked to midnight.
    expect(offered(nightOf(dinner()), at("2027-06-05T22:03:00.000Z"))).toEqual({ ms: at("2027-06-05T22:00:00.000Z"), clock: "23:00", from: "the time now" });
    // Done at 23:43 and it is 23:44: rounded up it would be a minute ahead.
    expect(offered(nightOf(dinner({ doneAt: "2027-06-05T22:43:00.000Z" })), at("2027-06-05T22:44:00.000Z"))).toMatchObject({ clock: "23:40", from: "from when the Grand Hall was done" });
  });

  it("is none before anything has begun, with no room in use, or of a booking that runs on for days", () => {
    expect(offered(nightOf(dinner(), drinks()), at("2027-06-05T15:00:00.000Z"))).toBeNull();
    expect(offered(nightOf())).toBeNull();
    expect(offered(nightOf(dinner({ endsAt: "2027-06-08T17:00:00.000Z" })))).toBeNull();
  });
});

describe("a time typed for the last guest", () => {
  const night = nightOf(dinner(), drinks());
  const read = (typed: string, nowMs = TWENTY_TO_ONE, of = night) => readGuestTime(typed, of, nowMs, HALL_CLOCK);

  it("is of the night on either side of midnight", () => {
    expect(read("23:45")).toEqual({ ok: true, leftAt: "2027-06-05T22:45:00.000Z" });
    expect(read("00:20")).toEqual({ ok: true, leftAt: "2027-06-05T23:20:00.000Z" });
  });

  it("is of the morning after once that has come, and not before", () => {
    expect(read("05:30", at("2027-06-06T04:40:00.000Z"))).toEqual({ ok: true, leftAt: "2027-06-06T04:30:00.000Z" });
    expect(read("05:30")).toEqual({ ok: false, words: "05:30 has not come yet." });
    expect(read("01:30")).toEqual({ ok: false, words: "01:30 has not come yet." });
  });

  it("allows for a clock a few minutes behind", () => {
    expect(read("00:44")).toEqual({ ok: true, leftAt: "2027-06-05T23:44:00.000Z" });
  });

  it("is none from before the night began, and none while it is not whole", () => {
    expect(read("12:00")).toEqual({ ok: false, words: "12:00 is before anything began that night." });
    expect(read("")).toEqual({ ok: false, words: "Write a time, such as 23:45." });
  });

  it("is the later of two on the night the clocks go back, once that has come", () => {
    const back: Night = nightWith("2027-10-30", { rooms: [dinner({ startsAt: "2027-10-30T17:00:00.000Z", endsAt: "2027-10-31T00:00:00.000Z" })] });
    expect(read("01:30", at("2027-10-31T00:45:00.000Z"), back)).toEqual({ ok: true, leftAt: "2027-10-31T00:30:00.000Z" });
    expect(read("01:30", at("2027-10-31T02:00:00.000Z"), back)).toEqual({ ok: true, leftAt: "2027-10-31T01:30:00.000Z" });
  });

  it("is none in the hour that the clocks jump over, and says why", () => {
    const forward: Night = nightWith("2027-03-27", { rooms: [dinner({ startsAt: "2027-03-27T18:00:00.000Z", endsAt: "2027-03-28T00:00:00.000Z" })] });
    expect(read("01:30", at("2027-03-28T02:00:00.000Z"), forward)).toEqual({
      ok: false, words: "The clocks went forward that night, so there was no 01:30. Write the time the clock showed.",
    });
  });
});
