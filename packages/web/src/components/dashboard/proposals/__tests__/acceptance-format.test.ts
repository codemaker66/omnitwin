import { describe, expect, it } from "vitest";
import { ACCEPTED_BY_HAND_WAYS, archivedUnsignedNote } from "@omnitwin/types";
import {
  ACCEPTED_WAY_CHOICES, acceptPressWords, acceptanceBody, acceptanceFor, acceptedByVenueWords, startAcceptance, type AcceptanceWords,
} from "../acceptance-format.js";

// ---------------------------------------------------------------------------
// An acceptance the office writes down, in words: the name and the day are
// filled in, the way is never guessed, the press says all three, and what is
// kept never reads as the client's own press on their link.
// ---------------------------------------------------------------------------

const TODAY = "2026-12-26";
const ADA = { name: "Ada Example", recordId: "record-ada" };
const WORDS: AcceptanceWords = { version: 2, clientRecordId: "0b9c5a3e-6f1d-4c8a-9b1e-2d7f4a6c8e10", acceptedBy: "Ada Example", how: "phone", acceptedOn: TODAY };

describe("the form that writes an acceptance down", () => {
  it("opens with the client's name and today, and no way chosen", () => {
    expect(startAcceptance(2, { ...ADA, name: " Ada Example " }, TODAY)).toEqual({ version: 2, clientRecordId: "record-ada", acceptedBy: "Ada Example", how: null, acceptedOn: TODAY });
    expect(startAcceptance(2, { ...ADA, name: null }, TODAY).acceptedBy).toBe("");
  });

  it("offers every way the record can hold", () => {
    expect(ACCEPTED_WAY_CHOICES.map((choice) => choice.how)).toEqual([...ACCEPTED_BY_HAND_WAYS]);
    expect(ACCEPTED_WAY_CHOICES.map((choice) => choice.label)).toEqual(["By phone", "By email", "On paper", "In person"]);
  });

  it("keeps what was typed for the version it was typed about, and only the name for one sent since", () => {
    expect(acceptanceFor(null, 2, ADA, TODAY)).toEqual(startAcceptance(2, ADA, TODAY));
    const typed = { ...WORDS, clientRecordId: ADA.recordId, acceptedBy: "Bo Li", acceptedOn: "2026-12-20" };
    expect(acceptanceFor(typed, 2, ADA, TODAY)).toBe(typed);
    expect(acceptanceFor(typed, 3, ADA, TODAY)).toEqual({ version: 3, clientRecordId: ADA.recordId, acceptedBy: "Bo Li", how: null, acceptedOn: TODAY });
  });

  it.each([{ name: "Cy Example", recordId: "record-cy" }, { name: null, recordId: null }])("starts afresh for another client than it was typed about: $name", (client) => {
    expect(acceptanceFor({ ...WORDS, clientRecordId: ADA.recordId }, 2, client, TODAY)).toEqual(startAcceptance(2, client, TODAY));
  });

  it("says on its button exactly what will be written", () => {
    expect(acceptPressWords(WORDS, TODAY)).toBe("Record that Ada Example accepted version 2 by phone on 26 December");
    expect(acceptPressWords({ ...WORDS, how: "in_person", acceptedOn: "2025-12-30" }, TODAY)).toBe("Record that Ada Example accepted version 2 in person on 30 December 2025");
    expect(acceptPressWords({ version: 1, clientRecordId: null, acceptedBy: " ", how: null, acceptedOn: "" }, TODAY)).toBe("Record that the client accepted version 1");
  });

  it("sends the version, who, how and the day, and the note when there is one", () => {
    expect(acceptanceBody({ ...WORDS, acceptedBy: " Ada Example " }, "  ", TODAY)).toEqual({ body: {
      version: 2, clientRecordId: WORDS.clientRecordId, acceptedBy: "Ada Example", how: "phone", acceptedOn: TODAY, note: null,
    } });
    expect(acceptanceBody(WORDS, " Rang at ten. ", TODAY)).toMatchObject({ body: { note: "Rang at ten." } });
  });

  it.each([
    ["no name", { acceptedBy: "  " }, "name", "Write the name of whoever accepted it."],
    ["a number for a name", { acceptedBy: "07700 900123" }, "name", "Write the name of whoever accepted it."],
    ["no way", { how: null }, "how", "Choose how they told you."],
    ["no day", { acceptedOn: "" }, "day", "Choose the day they accepted."],
    ["a day to come", { acceptedOn: "2026-12-27" }, "day", "That day is still to come. Choose the day they accepted."],
  ] as const)("stops at %s, and says so in its field", (_what, change, field, words) => {
    expect(acceptanceBody({ ...WORDS, ...change }, "", TODAY)).toEqual({ fault: { field, words } });
  });

  it("stops at a note that would pass for the history's own record of an archive", () => {
    expect(acceptanceBody(WORDS, archivedUnsignedNote(2), TODAY)).toMatchObject({ fault: { field: "note" } });
  });
});

describe("an acceptance the venue recorded, in the history", () => {
  it("says how, when and which colleague recorded it", () => {
    expect(acceptedByVenueWords("phone", TODAY, "Catherine Tait")).toBe("Accepted by phone on 26 December 2026, recorded by Catherine Tait.");
    expect(acceptedByVenueWords("in_person", TODAY, " Catherine Tait ")).toBe("Accepted in person on 26 December 2026, recorded by Catherine Tait.");
  });

  it("says that a colleague whose account has gone recorded it, and the venue where the API names nobody", () => {
    expect(acceptedByVenueWords("phone", TODAY, null)).toBe("Accepted by phone on 26 December 2026, recorded by a former colleague.");
    expect(acceptedByVenueWords("phone", TODAY, "  ")).toBe("Accepted by phone on 26 December 2026, recorded by a former colleague.");
    // Their account emptied: the house's own word stands where their name was.
    expect(acceptedByVenueWords("phone", TODAY, "Erased")).toBe("Accepted by phone on 26 December 2026, recorded by a former colleague.");
    expect(acceptedByVenueWords("phone", TODAY, undefined)).toBe("Accepted by phone on 26 December 2026, recorded by the venue.");
  });

  it("says no more than was kept, and never a way by its code", () => {
    expect(acceptedByVenueWords(null, null, undefined)).toBe("Accepted, recorded by the venue.");
    expect(acceptedByVenueWords(undefined, undefined, "Catherine Tait")).toBe("Accepted, recorded by Catherine Tait.");
    expect(acceptedByVenueWords("carrier_pigeon", TODAY, undefined)).toBe("Accepted on 26 December 2026, recorded by the venue.");
  });
});
