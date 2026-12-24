import { describe, expect, it } from "vitest";
import { boardTitle } from "../board-title.js";

const at = "2027-06-14T13:00:00.000Z";
const hold = (title: string, eventType: string | null = "wedding"): string =>
  boardTitle({ title, kind: "hold", eventType, startsAt: at }, "Europe/London");

describe("what a booking is called on the board", () => {
  it.each([
    "0141 552 2418 — Wedding", "552 2418 — Wedding", "+44 (0)141 552 2418 — Wedding", "0141 552 2418 ext 4 — Wedding", "0141 552 2418",
    "asks@example.test — Wedding", "asks@example.test",
  ])("says what it is, not who asked: %s", (title) => {
    expect(hold(title)).toBe("Wedding");
  });

  it("takes the occasion from the title when the booking has none, and says Event when nobody has said", () => {
    expect(hold("0141 552 2418 — Tango evening", null)).toBe("Tango evening");
    expect(hold("0141 552 2418", null)).toBe("Event");
  });

  it("calls a viewing a viewing", () => {
    expect(boardTitle({ title: "0141 552 2418 — Wedding", kind: "viewing", eventType: null, startsAt: at }, "Europe/London")).toBe("Viewing");
  });

  it.each([
    "Sarah Jones — Wedding", "Wedding, 14 June 2027", "14-06-2027 — Fraser wedding", "2027.06.14 — Fraser wedding", "1605 — a dinner", "50th birthday",
    "100 guests — Wedding", "007 themed dinner", "",
  ])("leaves a title somebody wrote as it is: %s", (title) => {
    expect(hold(title)).toBe(title);
  });
});
