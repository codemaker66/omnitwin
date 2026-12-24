import { describe, expect, it } from "vitest";
import { enquiryAddress, isPhoneNumberAlone, titleWithoutCallersNumber } from "../services/enquiry-contact.js";

// ---------------------------------------------------------------------------
// How the person behind an enquiry is reached, now that a caller may give
// only a number (T-1024): an address is one that can be written to or null,
// and a number somebody is filed under is never taken for a name.
// ---------------------------------------------------------------------------

describe("the enquiry's address", () => {
  it("is the guest's own, else the enquiry's, and null when neither can be written to", () => {
    expect(enquiryAddress({ guestEmail: "guest@example.test", email: "filed@example.test" })).toBe("guest@example.test");
    expect(enquiryAddress({ guestEmail: null, email: " filed@example.test " })).toBe("filed@example.test");
    expect(enquiryAddress({ guestEmail: "  ", email: "filed@example.test" })).toBe("filed@example.test");
    expect(enquiryAddress({ guestEmail: null, email: null })).toBeNull();
    expect(enquiryAddress({ guestEmail: "", email: "  " })).toBeNull();
  });
});

describe("a caller's number standing where a name would", () => {
  it("is known however it is spaced, and only when the text is nothing else", () => {
    for (const text of ["07700 900123", "07700900123", "(07700) 900-123", " 07700 900123 "]) {
      expect(isPhoneNumberAlone(text, "07700 900123"), text).toBe(true);
    }
    for (const text of ["07700 900124", "Sarah 07700 900123", "07700 900123 (Sarah)", "Room 4", ""]) {
      expect(isPhoneNumberAlone(text, "07700 900123"), text).toBe(false);
    }
    expect(isPhoneNumberAlone("07700 900123", null)).toBe(false);
  });

  it("is known with the extension it was written down with, and only as it was written", () => {
    const line = "0141 552 2418 ext 4";
    expect(isPhoneNumberAlone(line, line)).toBe(true);
    expect(isPhoneNumberAlone(` ${line} `, line)).toBe(true);
    expect(isPhoneNumberAlone("0141 552 2418 ext 4 (the office)", line)).toBe(false);
    expect(titleWithoutCallersNumber(`${line} — Wedding`, line)).toBe("— Wedding");
    expect(titleWithoutCallersNumber(line, line)).toBe("");
    // The number runs on into something else, so it is not that number.
    expect(titleWithoutCallersNumber(`${line}2 — Wedding`, line)).toBe(`${line}2 — Wedding`);
  });

  it("is taken off the front of a hold's title, and nothing else is", () => {
    expect(titleWithoutCallersNumber("07700 900123 — Wedding", "07700 900123")).toBe("— Wedding");
    expect(titleWithoutCallersNumber("07700 900123", "07700900123")).toBe("");
    expect(titleWithoutCallersNumber("07700 900124 — Wedding", "07700 900123")).toBe("07700 900124 — Wedding");
    expect(titleWithoutCallersNumber("Sarah Jones — Wedding", "07700 900123")).toBe("Sarah Jones — Wedding");
    // Numbers a person wrote as part of what the event is.
    expect(titleWithoutCallersNumber("2027 Ceilidh", "07700 900123")).toBe("2027 Ceilidh");
    expect(titleWithoutCallersNumber("50th birthday", null)).toBe("50th birthday");
  });
});
