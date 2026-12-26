import { describe, expect, it } from "vitest";
import { boardTitle } from "../board-title.js";

const at = "2027-06-14T13:00:00.000Z";
const hold = (title: string, eventType: string | null = "wedding"): string =>
  boardTitle({ title, kind: "hold", eventType, startsAt: at }, "Europe/London");

describe("what a booking is called on the board", () => {
  it.each([
    "0141 552 2418 — Wedding", "552 2418 — Wedding", "+44 (0)141 552 2418 — Wedding", "0141 552 2418 ext 4 — Wedding", "0141 552 2418",
    "0141 552 2418 extension 4 — Wedding", "0141 552 2418 (ext 4) — Wedding", "0141 552 2418, ext 4 — Wedding", "0141 552 2418 x4 — Wedding",
    "0141 552 2418 (extn. 4)", "asks@example.test — Wedding", "asks@example.test",
    "0141 552 2418 (work) — Wedding", "work 0141 552 2418 — Wedding", "tel 0141 552 2418 — Wedding", "mob 07700 900123 — Wedding", "0141 552 2418 (Morag) — Wedding",
    "0141 552 2418 / 2419 — Wedding", "0141 552 2418 #4 — Wedding", "0141 552 2418 ext no 4 — Wedding", "0141 552 2418 ext 4 or 5 — Wedding",
    "0141 552 2418 opt 2 — Wedding", "0141 552 2418 e4 — Wedding", "0141 552 2418; ext 4 — Wedding", "0141 552 2418 (work)", "+33 1 23 45 67 89 (hotel) — Wedding",
  ])("says what it is, not who asked: %s", (title) => {
    expect(hold(title)).toBe("Wedding");
  });

  it("takes the occasion from the title when the booking has none, and says Event when nobody has said", () => {
    expect(hold("0141 552 2418 — Tango evening", null)).toBe("Tango evening");
    expect(hold("0141 552 2418", null)).toBe("Event");
  });

  it("prints no number that stands after the dash either", () => {
    expect(hold("Wedding — Sarah 0141 552 2418")).toBe("Wedding — Sarah");
    expect(hold("0141 552 2418 — call 07700 900123")).not.toMatch(/[0-9]{3}/u);
  });

  it("calls a viewing a viewing", () => {
    expect(boardTitle({ title: "0141 552 2418 — Wedding", kind: "viewing", eventType: null, startsAt: at }, "Europe/London")).toBe("Viewing");
  });

  it.each([
    "Sarah Jones — Wedding", "Wedding, 14 June 2027", "14-06-2027 — Fraser wedding", "2027.06.14 — Fraser wedding", "1605 — a dinner", "50th birthday",
    "100 guests — Wedding", "250000 extra chairs — Wedding", "007 themed dinner", "", "07-01-2027 — Fraser wedding", "Fraser wedding 07-01-2027 — evening",
    "Dinner 250 2027 — Fraser", "Rooms 101-104 — conference", "2026-12-24 09:00 — Ball", "Gala 01.02.2027 18.30 — Fraser",
  ])("leaves a title somebody wrote as it is: %s", (title) => {
    expect(hold(title)).toBe(title);
  });
});
