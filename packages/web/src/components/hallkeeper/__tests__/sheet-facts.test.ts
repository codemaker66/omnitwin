import { describe, expect, it } from "vitest";
import { AccessibilityRequirementsSchema, DietarySummarySchema, EventInstructionsSchema, PhaseDeadlineSchema } from "@omnitwin/types";
import { accessNeeds, allergyFacts, deadlineWhen, formatSheetTimes, nextPhaseDeadline, telHref, venueDay, venueZoneLabel, zoneNote } from "../sheet-facts.js";

const LONDON = "Europe/London";

describe("the venue's clock in words", () => {
  it("names a zone the way a reader says it, never by its IANA name", () => {
    expect(venueZoneLabel(LONDON)).toBe("UK time");
    expect(venueZoneLabel("America/New_York")).toBe("Eastern time");
    expect(venueZoneLabel("Not/AZone")).toBe("Not/AZone");
  });

  it("names the zone only for a reader whose device keeps another clock", () => {
    expect(zoneNote(LONDON, LONDON)).toBeNull();
    expect(zoneNote(LONDON, "America/New_York")).toBe("UK time");
    expect(zoneNote(LONDON, undefined)).toBe("UK time");
  });

  it("reads the calendar day on the venue's clock, not the instant's UTC date", () => {
    // 23:30 UTC on 2 October is 00:30 on the 3rd in a British summer.
    expect(venueDay(Date.parse("2026-10-02T23:30:00.000Z"), LONDON)).toBe("2026-10-03");
    expect(venueDay(Date.parse("2026-12-02T23:30:00.000Z"), LONDON)).toBe("2026-12-02");
  });
});

describe("the printed sheet's times", () => {
  /** Printed in the year of every day below. */
  const PRINTED = "2026-10-01T08:00:00.000Z";
  // timing.setupBy opens the setup window (its name is historical); Ready by is
  // the planner's final time, else when guests come in (Blake, 18 Nov 2026).
  const final = (deadline: string): ReturnType<typeof EventInstructionsSchema.parse> =>
    EventInstructionsSchema.parse({ phaseDeadlines: [{ phase: "final", deadline }] });

  it("prints when setup starts, when the room must be ready and when guests come in, on the venue's clock", () => {
    expect(formatSheetTimes({ timing: { eventStart: "2026-10-03T17:30:00.000Z", setupBy: "2026-10-03T15:00:00.000Z", bufferMinutes: 150 }, instructions: null }, LONDON, PRINTED))
      .toBe("Setup from 16:00 · Ready by 18:30 · Guests in 18:30 · Sat 3 Oct");
    // December keeps the same wall clock; the offset is the venue's, not UTC's.
    expect(formatSheetTimes({ timing: { eventStart: "2026-12-12T18:30:00.000Z", setupBy: "2026-12-12T16:00:00.000Z", bufferMinutes: 150 }, instructions: null }, LONDON, PRINTED))
      .toBe("Setup from 16:00 · Ready by 18:30 · Guests in 18:30 · Sat 12 Dec");
  });

  it("says the day's year when it is printed in another, on the venue's clock", () => {
    const sheet = { timing: { eventStart: "2027-01-02T18:30:00.000Z", setupBy: "2027-01-02T16:00:00.000Z", bufferMinutes: 150 }, instructions: null };
    expect(formatSheetTimes(sheet, LONDON, "2026-12-30T09:00:00.000Z")).toBe("Setup from 16:00 · Ready by 18:30 · Guests in 18:30 · Sat 2 Jan 2027");
    expect(formatSheetTimes(sheet, LONDON, "2027-01-01T00:30:00.000Z")).toBe("Setup from 16:00 · Ready by 18:30 · Guests in 18:30 · Sat 2 Jan");
  });

  it("takes the planner's final time as Ready by, and says when it is after guests come in", () => {
    const timing = { eventStart: "2026-10-03T17:30:00.000Z", setupBy: "2026-10-03T15:00:00.000Z", bufferMinutes: 150 };
    expect(formatSheetTimes({ timing, instructions: final("2026-10-03T17:00:00.000Z") }, LONDON, PRINTED))
      .toBe("Setup from 16:00 · Ready by 18:00 · Guests in 18:30 · Sat 3 Oct");
    expect(formatSheetTimes({ timing, instructions: final("2026-10-03T17:45:00.000Z") }, LONDON, PRINTED))
      .toBe("Setup from 16:00 · Ready by 18:45, 15 min after guests come in · Guests in 18:30 · Sat 3 Oct");
  });

  it("says why when no setup hour is set", () => {
    expect(formatSheetTimes({ timing: { eventStart: "2026-10-03T17:30:00.000Z", setupBy: null, bufferMinutes: null }, instructions: null }, LONDON, PRINTED))
      .toBe("Setup from: not set, as no changeover time is recorded for this room · Ready by 18:30 · Guests in 18:30 · Sat 3 Oct");
  });

  // #454 round 1: a time on another day than guests come in carries its
  // weekday (YB3), and a window that leaves no time says so (YA5), as the PDF does.
  it("leads a setup start the evening before with its weekday, so it never reads as the guests' day", () => {
    // Saturday 3 October, guests in at 18:30; setup from Friday 17:00.
    expect(formatSheetTimes({ timing: { eventStart: "2026-10-03T17:30:00.000Z", setupBy: "2026-10-02T16:00:00.000Z", bufferMinutes: 1530 }, instructions: null }, LONDON, PRINTED))
      .toBe("Setup from Fri 17:00 · Ready by 18:30 · Guests in 18:30 · Sat 3 Oct");
    expect(formatSheetTimes({ timing: { eventStart: "2026-10-03T17:30:00.000Z", setupBy: "2026-10-02T16:00:00.000Z", bufferMinutes: 1530 }, instructions: final("2026-10-02T21:00:00.000Z") }, LONDON, PRINTED))
      .toBe("Setup from Fri 17:00 · Ready by Fri 22:00 · Guests in 18:30 · Sat 3 Oct");
  });

  it("says there is no time to set the room when the ready-by time is at or before setup starts", () => {
    const timing = { eventStart: "2026-10-03T17:30:00.000Z", setupBy: "2026-10-03T15:00:00.000Z", bufferMinutes: 150 };
    expect(formatSheetTimes({ timing, instructions: final("2026-10-03T14:45:00.000Z") }, LONDON, PRINTED))
      .toBe("Setup from 16:00 · Ready by 15:45 · No time to set the room · Guests in 18:30 · Sat 3 Oct");
    expect(formatSheetTimes({ timing, instructions: final("2026-10-03T15:00:00.000Z") }, LONDON, PRINTED))
      .toBe("Setup from 16:00 · Ready by 16:00 · No time to set the room · Guests in 18:30 · Sat 3 Oct");
  });

  // #454 round 2 (ZB2): with no booking the print line says what the PDF, the
  // phone card and the Day Board say, where it used to print nothing.
  it("prints a planner's time with no booking as Ready by, saying whose time it is, and with neither that no booking holds the room", () => {
    expect(formatSheetTimes({ timing: null, instructions: final("2026-10-03T16:30:00.000Z") }, LONDON, PRINTED))
      .toBe("Ready by 17:30 · The planner's time · no booking holds this room yet");
    expect(formatSheetTimes({ timing: null, instructions: null }, LONDON, PRINTED)).toBe("No booking holds this room yet");
  });

  // A client whose own floor plan serves an event they are not let in to: the
  // hours are left out of their sheet, and it never says there are none.
  it("sends a client who is not given the hours to the venue for them, and keeps the planner's own time", () => {
    expect(formatSheetTimes({ timing: null, hoursWithVenue: true, instructions: null }, LONDON, PRINTED)).toBe("Ask the venue for the hours");
    expect(formatSheetTimes({ timing: null, hoursWithVenue: true, instructions: final("2026-10-03T16:30:00.000Z") }, LONDON, PRINTED))
      .toBe("Ready by 17:30 · Ask the venue for the hours");
    // Another event of the plan is theirs to read: its hours stand.
    const timing = { eventStart: "2026-10-03T17:30:00.000Z", setupBy: "2026-10-03T15:00:00.000Z", bufferMinutes: 150 };
    expect(formatSheetTimes({ timing, hoursWithVenue: true, instructions: null }, LONDON, PRINTED))
      .toBe("Setup from 16:00 · Ready by 18:30 · Guests in 18:30 · Sat 3 Oct");
  });

  // T-1041: opened for an event since cancelled or lost, a sheet with no hours
  // of its own never reads as a room waiting for its booking.
  it("says an event is no longer going ahead only where it would say no booking holds the room", () => {
    const timing = { eventStart: "2026-10-03T17:30:00.000Z", setupBy: "2026-10-03T15:00:00.000Z", bufferMinutes: 150 };
    expect(formatSheetTimes({ timing: null, instructions: null }, LONDON, PRINTED, true)).toBe("No longer going ahead");
    expect(formatSheetTimes({ timing: null, instructions: final("2026-10-03T16:30:00.000Z") }, LONDON, PRINTED, true))
      .toBe("Ready by 17:30 · The planner's time · no booking holds this room yet");
    // Another event that is going ahead holds the room: its hours stand.
    expect(formatSheetTimes({ timing, instructions: null }, LONDON, PRINTED, true))
      .toBe("Setup from 16:00 · Ready by 18:30 · Guests in 18:30 · Sat 3 Oct");
  });
});

describe("the planner's next deadline", () => {
  const deadline = (phase: string, iso: string, reason = ""): ReturnType<typeof PhaseDeadlineSchema.parse> =>
    PhaseDeadlineSchema.parse({ phase, deadline: iso, reason });
  const furniture = deadline("furniture", "2026-10-03T13:30:00.000Z", "Florist arrives");
  const dress = deadline("dress", "2026-10-03T14:30:00.000Z");
  const structure = deadline("structure", "2026-10-03T11:00:00.000Z");

  it("is the earliest deadline still ahead, whatever order the planner set them in", () => {
    expect(nextPhaseDeadline([dress, furniture, structure], Date.parse("2026-10-03T08:00:00.000Z"))).toBe(structure);
    expect(nextPhaseDeadline([dress, furniture, structure], Date.parse("2026-10-03T12:00:00.000Z"))).toBe(furniture);
  });

  it("moves on once a deadline passes, and is none once all have", () => {
    expect(nextPhaseDeadline([dress, furniture], Date.parse("2026-10-03T13:30:00.000Z"))).toBe(dress);
    expect(nextPhaseDeadline([dress, furniture], Date.parse("2026-10-03T15:00:00.000Z"))).toBeNull();
    expect(nextPhaseDeadline([], 0)).toBeNull();
  });

  it("gives its time on the venue's clock, with the day only when it is not the event's", () => {
    expect(deadlineWhen(furniture.deadline, LONDON, "2026-10-03")).toBe("14:30");
    expect(deadlineWhen("2026-10-02T15:00:00.000Z", LONDON, "2026-10-03")).toBe("Fri 2 Oct, 16:00");
  });
});

describe("a guest's access needs", () => {
  const access = (fields: Record<string, unknown>): ReturnType<typeof AccessibilityRequirementsSchema.parse> =>
    AccessibilityRequirementsSchema.parse(fields);

  it("reads each need as a short phrase, what must be in place first", () => {
    expect(accessNeeds(access({
      hearingLoopRequired: true, hearingLoopZone: "Centre", wheelchairSpaces: 4, signLanguageInterpreter: true,
      stepFreeRouteRequired: true, largePrintProgrammes: 30, notes: "  Guide dog at table 3  ",
    }))).toEqual([
      "Hearing loop in Centre",
      "4 wheelchair spaces",
      "Sign-language interpreter attending",
      "Step-free route to seating",
      "30 large-print programmes",
      "Guide dog at table 3",
    ]);
  });

  it("counts one in the singular and says when a loop's zone is missing", () => {
    expect(accessNeeds(access({ hearingLoopRequired: true, wheelchairSpaces: 1, largePrintProgrammes: 1 })))
      .toEqual(["Hearing loop, zone not set", "1 wheelchair space", "1 large-print programme"]);
  });

  it("claims nothing when the planner recorded nothing", () => {
    expect(accessNeeds(null)).toEqual([]);
    expect(accessNeeds(access({}))).toEqual([]);
  });
});

describe("the allergies the planner recorded", () => {
  const dietary = (fields: Record<string, unknown>): ReturnType<typeof DietarySummarySchema.parse> => DietarySummarySchema.parse(fields);

  it("counts the allergen meals and keeps the planner's own words", () => {
    expect(allergyFacts(dietary({ nutFree: 3, glutenFree: 2, vegetarian: 12, otherAllergies: " Table 4: sesame. " })))
      .toEqual({ counts: ["3 nut-free", "2 gluten-free"], noun: "meals", notes: "Table 4: sesame." });
    expect(allergyFacts(dietary({ glutenFree: 1 }))).toEqual({ counts: ["1 gluten-free"], noun: "meal", notes: null });
    expect(allergyFacts(dietary({ otherAllergies: "Shellfish, top table" })))
      .toEqual({ counts: [], noun: "meals", notes: "Shellfish, top table" });
  });

  it("is none when only diets were recorded, or nothing at all: diets stay with the brief", () => {
    expect(allergyFacts(dietary({ vegetarian: 12, vegan: 3, halal: 2, kosher: 1 }))).toBeNull();
    expect(allergyFacts(null)).toBeNull();
  });
});

describe("a number to call", () => {
  it("keeps the digits and a leading plus, and drops the trunk digit written as (0)", () => {
    expect(telHref("0141 552 2418")).toBe("tel:01415522418");
    expect(telHref(" +44 (0)141-552-2418 ")).toBe("tel:+441415522418");
    expect(telHref("+44 141 552 2418")).toBe("tel:+441415522418");
  });

  // The field is free text: people type words, brackets and a second number.
  it.each([
    ["+44 (0)7700 900123", "tel:+447700900123"],
    ["0044 (0)141 552 2418", "tel:00441415522418"],
    // On its own the bracketed 0 is part of the number, and is dialled.
    ["(0)141 552 2418", "tel:01415522418"],
    ["(0141) 552 2418", "tel:01415522418"],
    ["0141 552 2418 ext 12", "tel:01415522418"],
    ["Mobile 07700 900123", "tel:07700900123"],
    ["Catherine (mobile) 07700 900123", "tel:07700900123"],
    ["07700 900123 / 0141 552 2418", "tel:07700900123"],
    ["07700 900123, 0141 552 2418", "tel:07700900123"],
    ["0141 552 2418; 07700 900123", "tel:01415522418"],
    ["0141 552 2418 #12", "tel:01415522418"],
    ["(+44) (0)141 552 2418", "tel:+441415522418"],
    ["(0044) (0)141 552 2418", "tel:00441415522418"],
    ["Mobile: +44 (0)7700 900123 (Catherine)", "tel:+447700900123"],
    // A slash or a comma can stand inside one number.
    ["0141/552 2418", "tel:01415522418"],
    ["0141, 552 2418", "tel:01415522418"],
    ["0141 552/2418", "tel:01415522418"],
    ["0044 141/552 2418", "tel:00441415522418"],
    ["+32 475/12 34 56", "tel:+32475123456"],
    ["+49 30/1234567 / 0141 552 2418", "tel:+49301234567"],
    // A short local number is whole sooner: this is its extension.
    ["552418, 12", "tel:552418"],
    // A plus between two names is no number's.
    ["Catherine + Sam 07700 900123", "tel:07700900123"],
  ])("dials %s as %s", (typed, dialled) => {
    expect(telHref(typed)).toBe(dialled);
  });
});
