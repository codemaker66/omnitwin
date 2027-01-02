import { describe, expect, it } from "vitest";
import type { Booking } from "@omnitwin/types";
import type { StandingLine, StandingRoom } from "../enquiry-standing.js";
import { letterDay, letterFor, type LetterSource } from "../reply-letter.js";

// ---------------------------------------------------------------------------
// From the panel to the letter: how a room stands for whoever is written to,
// and what of the enquiry the letter is made from. The letter's own rules are
// pinned beside them (enquiry-letter.test.ts, @omnitwin/types).
// ---------------------------------------------------------------------------

const HALL = "00000000-0000-4000-8000-0000000000a1";
const DAY = "2027-05-14";

const line = (key: string, kind: StandingLine["kind"], own = false, beside: StandingLine["beside"] = kind === "free" ? null : kind === "hold" ? "provisional" : "firm"): StandingLine =>
  ({ key, kind, text: key, own, beside });
const room = (lines: readonly StandingLine[], behind: readonly string[] = []): StandingRoom => ({
  id: HALL, name: "Grand Hall", asked: true, figure: null, free: lines.every((one) => one.kind === "free"), lines, behind,
});
const NOW = Date.parse("2026-12-30T09:00:00.000Z");
type Own = Pick<Booking, "id" | "kind" | "rank" | "jointFlag" | "decisionAt">;
const hold = (id: string, rank: number | null, jointFlag = false, decisionAt: string | null = null): Own => ({ id, kind: "hold", rank, jointFlag, decisionAt });
const stands = (lines: readonly StandingLine[], own: readonly Own[] = [], behind: readonly string[] = []): string | undefined =>
  letterDay({ rooms: [room(lines, behind)] }, DAY, own, NOW).rooms[0]?.standing;

describe("how a room stands for whoever is written to", () => {
  it("is free, held by somebody, or booked", () => {
    expect(stands([line("free", "free")])).toBe("free");
    expect(stands([line("a", "hold")])).toBe("held");
    expect(stands([line("a", "hold"), line("b", "hold")])).toBe("held");
    expect(stands([line("a", "hold"), line("b", "confirmed")])).toBe("booked");
    expect(stands([line("a", "block")])).toBe("booked");
    expect(stands([line("a", "in_use")])).toBe("booked");
  });

  it("is theirs when nobody is before them", () => {
    expect(stands([line("mine", "hold", true)], [hold("mine", 1)])).toBe("held_for_them");
    expect(stands([line("mine", "hold", true), line("b", "hold")], [hold("mine", 1)])).toBe("held_for_them");
    expect(stands([line("mine", "confirmed", true)], [{ id: "mine", kind: "ink", rank: null, jointFlag: false, decisionAt: null }])).toBe("held_for_them");
    // A provisional hold nobody has ranked, alone in the room.
    expect(stands([line("mine", "hold", true)], [hold("mine", null)])).toBe("held_for_them");
  });

  it("is somebody else's when theirs is a second option, or shares the first", () => {
    expect(stands([line("a", "hold"), line("mine", "hold", true)], [hold("mine", 2)])).toBe("held");
    expect(stands([line("a", "hold"), line("mine", "hold", true)], [hold("mine", 1, true)])).toBe("held");
    expect(stands([line("a", "confirmed"), line("mine", "hold", true)], [hold("mine", 2)])).toBe("booked");
  });

  it("counts another event's phase as that event is booked, and one of their own event as theirs", () => {
    const option = line("b", "in_use", false, "provisional");
    const theirs = line("c", "in_use", false, "theirs");
    expect(stands([option])).toBe("held");
    expect(stands([line("a", "hold"), option, line("mine", "hold", true)], [hold("mine", 2)])).toBe("held");
    expect(stands([line("a", "hold"), line("b", "in_use"), line("mine", "hold", true)], [hold("mine", 2)])).toBe("booked");
    expect(stands([line("mine", "hold", true), theirs], [hold("mine", 2)])).toBe("held_for_them");
    // Their event's phase alone holds no room for them.
    expect(stands([theirs])).toBe("booked");
  });

  it("is booked when a confirmed booking has part of the time of their first option, and theirs when it has none of it", () => {
    const both = [line("a", "confirmed"), line("mine", "hold", true)];
    expect(stands(both, [hold("mine", 1)], ["mine"])).toBe("booked");
    expect(stands(both, [hold("mine", 1)])).toBe("held_for_them");
  });
});

describe("until when a room is held for them", () => {
  const until = (own: readonly Own[], lines: readonly StandingLine[] = own.map(({ id, kind }) => line(id, kind === "ink" ? "confirmed" : "hold", true))) =>
    letterDay({ rooms: [room(lines)] }, DAY, own, NOW).rooms[0];
  const held = { id: HALL, name: "Grand Hall", standing: "held_for_them" };

  it("is the last hour of the hold, on the venue's clock", () => {
    expect(until([hold("mine", 1, false, "2027-01-15T12:00:00.000Z")])).toEqual({ ...held, heldUntil: { day: "2027-01-15", time: "12:00" } });
    // In summer time 23:00 UTC is midnight at the venue, and so the next day.
    expect(until([hold("mine", 1, false, "2027-04-30T23:00:00.000Z")])).toEqual({ ...held, heldUntil: { day: "2027-05-01", time: "00:00" } });
  });

  it("is not said where there is none, where it has passed, or once the booking is confirmed", () => {
    expect(until([hold("mine", 1)])).toEqual(held);
    expect(until([hold("mine", 1, false, "2026-12-30T09:00:00.000Z")])).toEqual(held);
    expect(until([{ id: "mine", kind: "ink", rank: null, jointFlag: false, decisionAt: "2027-01-15T12:00:00.000Z" }])).toEqual(held);
  });

  it("is the first to come of two, whichever stands first", () => {
    const [early, late, gone] = [hold("a", 1, false, "2027-01-15T12:00:00.000Z"), hold("b", 1, false, "2027-02-01T12:00:00.000Z"), hold("c", 1, false, "2026-12-01T12:00:00.000Z")];
    for (const own of [[early, late, gone], [gone, late, early]]) expect(until(own)?.heldUntil).toEqual({ day: "2027-01-15", time: "12:00" });
  });

  it("says nothing of a hold in another room, or of one that somebody else is before", () => {
    expect(until([hold("elsewhere", 1, false, "2027-01-15T12:00:00.000Z")], [line("free", "free")])).toEqual({ ...held, standing: "free" });
    expect(until([hold("mine", 2, false, "2027-01-15T12:00:00.000Z")], [line("a", "hold"), line("mine", "hold", true)])).toEqual({ ...held, standing: "held" });
  });
});

describe("the letter an enquiry opens with", () => {
  const source: LetterSource = {
    enquiry: {
      state: "submitted", guestName: null, name: "Fiona Baird", eventType: "wedding", preferredDate: DAY, estimatedGuests: 120, source: "website",
    },
    room: { id: HALL, name: "Grand Hall" },
    answered: false,
    venueName: "Trades Hall Glasgow",
    senderName: "Elaine MacGregor",
    // Half past midnight on 13 May in Glasgow, and still the 12th in UTC.
    nowMs: Date.parse("2027-05-12T23:30:00.000Z"),
    day: letterDay({ rooms: [room([line("free", "free")])] }, DAY, [], NOW),
  };

  it("is written from the enquiry, the room they chose and the day as the Diary has it", () => {
    const letter = letterFor(source);
    expect(letter.kind).toBe("written");
    if (letter.kind !== "written") return;
    expect(letter.body.startsWith("Dear Fiona,\n\nThank you for your enquiry about a wedding at Trades Hall Glasgow on Friday 14 May 2027, for 120 guests in the Grand Hall.")).toBe(true);
    expect(letter.body).toContain("As I write, the Grand Hall is free that day.");
    expect(letter.body.endsWith("Kind regards,\n\nElaine MacGregor\nTrades Hall Glasgow")).toBe(true);
    expect(letter.said).toEqual(source.day);
  });

  it("goes by the venue's own day, so a date that has passed there is asked about", () => {
    const letter = letterFor({ ...source, enquiry: { ...source.enquiry, preferredDate: "2027-05-12" } });
    expect(letter.kind === "written" && letter.body).toContain("has passed. Which date do you have in mind?");
  });

  it("thanks a caller for calling, and says nothing of a day the Diary was not read for", () => {
    const letter = letterFor({ ...source, enquiry: { ...source.enquiry, source: "phone" }, day: null });
    expect(letter.kind === "written" && letter.body).toContain("Thank you for calling about a wedding");
    expect(letter.kind === "written" && letter.body).not.toContain("As I write");
    expect(letter.kind === "written" && letter.said).toBeNull();
  });

  it("is empty once they have been answered or decided on, and none for a request or a stage it does not know", () => {
    expect(letterFor({ ...source, answered: true })).toMatchObject({ kind: "blank", body: "" });
    expect(letterFor({ ...source, enquiry: { ...source.enquiry, state: "approved" } })).toMatchObject({ kind: "blank", body: "" });
    expect(letterFor({ ...source, enquiry: { ...source.enquiry, eventType: "venue-access" } }).kind).toBe("none");
    expect(letterFor({ ...source, enquiry: { ...source.enquiry, state: "somewhere_new" } }).kind).toBe("none");
  });
});
