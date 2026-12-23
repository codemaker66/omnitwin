import { describe, expect, it } from "vitest";
import { toCsv } from "../export.js";
import { emptyGuestList, GuestListSchema, PARTY_MAX } from "../model.js";
import { parsePaste, takeNames, type ParsedPaste } from "../parse-paste.js";
import { addGuests } from "../seating.js";

// ---------------------------------------------------------------------------
// Pasted text whose columns are uneven or oddly headed. What matters is that a
// diet, an address or a heading is never taken into a guest's name, where the
// door plan and the place cards would print it.
// ---------------------------------------------------------------------------

/** What Add would take with the reader's own guesses, nothing chosen by the planner. */
function takenAsGuessed(parsed: ParsedPaste): readonly { readonly name: string; readonly party: string }[] {
  return takeNames(parsed, {
    nameColumn: parsed.nameColumn,
    secondNameColumn: parsed.secondNameColumn,
    secondFirst: false,
    partyColumn: parsed.partyColumn,
  }, 600).guests;
}

describe("comma text in which some rows are short", () => {
  it("keeps the columns when the first row is a heading, so a diet never becomes part of a name", () => {
    const parsed = parsePaste("Name,Diet\nAda Bell,Nut allergy\nJo Hall");
    expect([parsed.hadHeader, parsed.columnCount, parsed.nameColumn]).toEqual([true, 2, 0]);
    expect(takenAsGuessed(parsed)).toEqual([{ name: "Ada Bell", party: "" }, { name: "Jo Hall", party: "" }]);
  });

  it("keeps every other column of a row that is short, and of one that is long", () => {
    const parsed = parsePaste("Name,Party,Address\nAda Bell,Bell family,1 High Street, Glasgow\nJo Hall,Choir\nSam Kerr");
    expect(takenAsGuessed(parsed)).toEqual([
      { name: "Ada Bell", party: "Bell family" },
      { name: "Jo Hall", party: "Choir" },
      { name: "Sam Kerr", party: "" },
    ]);
  });

  it("with no heading, reads one name a line and says that commas are inside some of them", () => {
    const parsed = parsePaste("Ada Bell,Nut allergy\nJo Hall");
    expect(parsed.columnCount).toBe(1);
    expect(parsed.commas).toBe("in-names");
  });

  it("divides the columns at the commas when the planner says that is what they are", () => {
    const parsed = parsePaste("Ada Bell,Nut allergy\nJo Hall", { commasDivide: true });
    expect([parsed.commas, parsed.columnCount]).toEqual(["divide", 2]);
    expect(takenAsGuessed(parsed)).toEqual([{ name: "Ada Bell", party: "" }, { name: "Jo Hall", party: "" }]);
  });

  it("reads one name a line, heading and all, when the planner says the commas are in the names", () => {
    const parsed = parsePaste("Name, or names\nBell, Ada\nJo Hall", { commasDivide: false });
    expect([parsed.commas, parsed.columnCount]).toEqual(["in-names", 1]);
    expect(parsed.rows).toHaveLength(3);
  });

  it("knows the rows with more commas than the heading: a comma in a name has moved the rest of the row along", () => {
    const parsed = parsePaste("Name,Party\nAda Bell,Choir\nSmith, Ian,The Smiths\nJo Hall\nKerr, Morag,");
    expect(parsed.longRows).toEqual([1, 3]);
    expect(takenAsGuessed(parsed)[1]).toEqual({ name: "Smith", party: "Ian" });
  });

  it("knows of none where the comma is in quotes, or where no row is the heading", () => {
    expect(parsePaste("Name,Party\nAda Bell,Choir\n\"Smith, Ian\",The Smiths\nJo Hall").longRows).toEqual([]);
    expect(parsePaste("Jo Hall\nAda Bell,Nut allergy", { commasDivide: true }).longRows).toEqual([]);
  });

  it("asks nothing about commas where there is nothing to ask: tabs, even columns, or no comma at all", () => {
    expect(parsePaste("Name\tDiet\nBell, Ada\tNone").commas).toBeNull();
    expect(parsePaste("Name,Diet\nAda Bell,None").commas).toBeNull();
    expect(parsePaste("Ada Bell\nJo Hall").commas).toBeNull();
  });
});

describe("a heading row with no name heading the reader knows", () => {
  it("passes over a heading it knows is not a name", () => {
    const parsed = parsePaste("Diet\tAttendee\nNone\tAda Bell\nSevere nut allergy\tJo Hall");
    expect([parsed.hadHeader, parsed.nameColumn]).toEqual([true, 1]);
    expect(takenAsGuessed(parsed).map((guest) => guest.name)).toEqual(["Ada Bell", "Jo Hall"]);
  });

  it.each(["Dietary needs", "Meal choice", "Address", "Postcode", "Mobile number", "Telephone", "Email address", "Comments"])(
    "knows that \"%s\" is not a name",
    (heading) => {
      const parsed = parsePaste(`${heading}\tInvitee\nx\tAda Bell`);
      expect([parsed.hadHeader, parsed.nameColumn]).toEqual([true, 1]);
    },
  );

  it.each(["Attending", "Allergies", "Meal", "Household"])("passes over \"%s\" beside a heading it knows", (heading) => {
    const parsed = parsePaste(`${heading}\tInvitee\tDiet\nYes\tAda Bell\tNone`);
    expect([parsed.hadHeader, parsed.nameColumn]).toEqual([true, 1]);
  });

  it("takes a column with no heading before one it knows is not a name", () => {
    expect(parsePaste("Diet\t\nNone\tAda Bell").nameColumn).toBe(1);
  });

  it("chooses no column, and takes nothing, when every heading is known not to be a name", () => {
    const parsed = parsePaste("Diet\tEmail\nNone\tada@example.test");
    expect(parsed.nameColumn).toBeNull();
    const taken = takeNames(parsed, { nameColumn: null, secondNameColumn: null, secondFirst: false, partyColumn: null }, 600);
    expect(taken).toEqual({ guests: [], droppedColumns: 2, skipped: { blank: 0, tooLong: 0, overLimit: 0 } });
  });

  it("still takes a one-column sheet headed with a party word", () => {
    expect(parsePaste("Family\nThe Bells\nThe Halls").nameColumn).toBe(0);
  });
});

describe("a sheet copied without its heading row", () => {
  it.each([["tabs", "\t"], ["commas", ","]])("keeps its first guest, whose answer is \"Attending\" (%s)", (_, between) => {
    const parsed = parsePaste([["Ailsa Fraser", "Attending"], ["Ian Smith", "Attending"], ["Morag Kerr", "Declined"]].map((row) => row.join(between)).join("\n"));
    expect(parsed.hadHeader).toBe(false);
    expect(takenAsGuessed(parsed).map((guest) => guest.name)).toEqual(["Ailsa Fraser", "Ian Smith", "Morag Kerr"]);
  });

  it.each([
    ["Family", "\t"], ["Family", ","], ["Guest", "\t"], ["Guest", ","], ["Guests", "\t"], ["Party", "\t"], ["Group", "\t"], ["Household", ","],
    ["Meal", "\t"], ["Meal", ","], ["Menu", "\t"], ["Allergy", "\t"], ["Allergies", ","], ["Allergen", "\t"], ["Allergens", "\t"],
  ])("keeps its first guest, beside whom \"%s\" stands", (word, between) => {
    const parsed = parsePaste([["Ailsa Fraser", word], ["Ian Smith", "Friends"], ["Morag Kerr", "Speaker"]].map((row) => row.join(between)).join("\n"));
    expect(parsed.hadHeader).toBe(false);
    expect(takenAsGuessed(parsed).map((guest) => guest.name)).toEqual(["Ailsa Fraser", "Ian Smith", "Morag Kerr"]);
  });

  it("keeps the first guest of three asked to the meal or to the evening", () => {
    const parsed = parsePaste("Ailsa Fraser\tMeal\nIan Smith\tEvening\nMorag Kerr\tMeal");
    expect(parsed.hadHeader).toBe(false);
    expect(takenAsGuessed(parsed).map((guest) => guest.name)).toEqual(["Ailsa Fraser", "Ian Smith", "Morag Kerr"]);
  });

  it("is one name a line where its commas are uneven, the answer in its first line and all", () => {
    const parsed = parsePaste("Ailsa Fraser, family\nIan Smith\nMorag Kerr, friends");
    expect([parsed.hadHeader, parsed.commas]).toEqual([false, "in-names"]);
    expect(takenAsGuessed(parsed).map((guest) => guest.name)).toEqual(["Ailsa Fraser, family", "Ian Smith", "Morag Kerr, friends"]);
  });

  it("never cuts \"Smith, Ian, friends\" to \"Smith\" for the answer in another line", () => {
    const parsed = parsePaste("Ailsa Fraser, family\nMorag Kerr\nSmith, Ian, friends");
    expect(takenAsGuessed(parsed).map((guest) => guest.name)).toEqual(["Ailsa Fraser, family", "Morag Kerr", "Smith, Ian, friends"]);
  });

  it.each(["Guest\tRelation", "Guests", "Family\tGuest", "Guest\tAttending", "Name\tFamily", "Family\tTable", "Household\tAllergies", "Meal\tEmail"])("still knows the heading \"%s\"", (heading) => {
    expect(parsePaste(`${heading}\nAilsa Fraser\tFriends`).hadHeader).toBe(true);
  });

  it.each(["Guest,Relation", "Family,Guest"])("still divides uneven lines at their commas under the heading \"%s\"", (heading) => {
    const parsed = parsePaste(`${heading}\nAda Bell,Choir\nJo Hall`);
    expect([parsed.hadHeader, parsed.commas, parsed.columnCount]).toEqual([true, "divide", 2]);
  });
});

describe("the line that was read as the heading", () => {
  it.each([
    ["its tabs", "\nName\tDiet\nAda Bell\tNone", "Name\tDiet"],
    ["its commas, its quotes and the spaces after them", "\"Guest name\", Diet,\r\nAda Bell, None,", "\"Guest name\", Diet,"],
    ["a cell on two lines", "\"Guest\nname\"\tDiet\nAda Bell\tNone", "\"Guest\nname\"\tDiet"],
    ["no mark of the file it came from", "\uFEFFName,Diet\nAda Bell,None", "Name,Diet"],
    ["a line of its own", "\n\nGuests\nAda Bell", "Guests"],
  ])("is given as it was pasted, with %s", (_, text, line) => {
    expect(parsePaste(text, { header: true }).headingLine).toBe(line);
  });

  it("is none where the planner says that the first line is a guest", () => {
    expect(parsePaste("Name\nAda Bell", { header: false }).headingLine).toBeNull();
  });
});

describe("the usual British headings", () => {
  it.each([["Forename", "Surname"], ["Forenames", "Surname"], ["Christian name", "Surname"]])(
    "reads \"%s\" and \"%s\" as the two halves of a name",
    (given, surname) => {
      const parsed = parsePaste(`${given}\t${surname}\tParty\nAilsa\tFraser\tBride's family`);
      expect([parsed.nameColumn, parsed.secondNameColumn, parsed.partyColumn]).toEqual([0, 1, 2]);
      expect(takenAsGuessed(parsed)).toEqual([{ name: "Ailsa Fraser", party: "Bride's family" }]);
    },
  );
});

describe("a quoted name written over two lines", () => {
  it("is one guest in a one-column paste, not two", () => {
    const parsed = parsePaste("Name\n\"Ada\nBell\"\nJo Kerr");
    expect(takenAsGuessed(parsed).map((guest) => guest.name)).toEqual(["Ada Bell", "Jo Kerr"]);
  });

  it("leaves a nickname in quotes as it was written", () => {
    expect(parsePaste("\"Zo\"\n\"Granny\" Fraser").rows).toEqual([["\"Zo\""], ["\"Granny\" Fraser"]]);
  });
});

describe("what a cell holds that nobody can see", () => {
  it.each([["a zero-width space", "\u200B"], ["a word joiner", "\u2060"], ["a byte order mark", "\uFEFF"]])(
    "takes %s out of a name, so that two names that look the same are the same",
    (_, unseen) => {
      const parsed = parsePaste(`${unseen}Ailsa Fra${unseen}ser\nAilsa Fraser`);
      expect(parsed.rows).toEqual([["Ailsa Fraser"], ["Ailsa Fraser"]]);
    },
  );

  it("keeps the joiners and direction marks some scripts are written with", () => {
    const name = "\u0646\u06CC\u200C\u06A9\u06CC";
    expect(parsePaste(name).rows).toEqual([[name]]);
  });

  it("counts a row with nothing in it that can be seen as having no name", () => {
    expect(takeNames(parsePaste("Name\tDiet\n\u200B\tNone"), { nameColumn: 0, secondNameColumn: null, secondFirst: false, partyColumn: null }, 600).skipped.blank).toBe(1);
  });
});

describe("a party label over the limit", () => {
  it("is cut once: the list holds exactly what was shown before Add", () => {
    const label = `\u{1F34E}${"a".repeat(PARTY_MAX - 2)}B and more`;
    const parsed = parsePaste(`Name\tParty\nAilsa Fraser\t${label}`);
    const shown = takenAsGuessed(parsed);
    expect(Array.from(shown[0]?.party ?? "")).toHaveLength(PARTY_MAX);
    expect(shown[0]?.party.endsWith("B")).toBe(true);
    const list = addGuests(emptyGuestList("3f2b8c1e-9d4a-4b6f-8a1c-2e7d5f0a9b34", "2026-12-23T10:00:00.000Z"), shown, ["00000000-0000-4000-8000-000000000001"]);
    expect(list.guests[0]?.party).toBe(shown[0]?.party);
    expect(GuestListSchema.safeParse(list).success).toBe(true);
  });
});

describe("a list downloaded from this page", () => {
  const seated = { ...emptyGuestList("3f2b8c1e-9d4a-4b6f-8a1c-2e7d5f0a9b34", "2026-12-23T10:00:00.000Z"),
    tables: [{ id: "00000000-0000-4000-8000-000000000001", number: 4, name: "Top table", seats: 10 }],
    guests: [
      { id: "00000000-0000-4000-8000-000000001001", name: "Bell, Ada", party: "Choir", tableId: "00000000-0000-4000-8000-000000000001", seat: 3 },
      { id: "00000000-0000-4000-8000-000000001002", name: "=Jo", party: "", tableId: null, seat: null },
    ],
  };
  const pick = { nameColumn: 0, secondNameColumn: null, secondFirst: false, partyColumn: 1 } as const;

  it("is read back with its tables and seats, and with nothing left behind", () => {
    const parsed = parsePaste(toCsv(seated));
    expect(parsed.ownFile).toBe(true);
    expect(takeNames(parsed, pick, 600)).toEqual({
      guests: [{ name: "Bell, Ada", party: "Choir", table: 4, seat: 3 }, { name: "=Jo", party: "" }],
      droppedColumns: 0,
      skipped: { blank: 0, tooLong: 0, overLimit: 0 },
    });
  });

  it("is read as any other sheet once the planner chooses other columns", () => {
    const parsed = parsePaste(toCsv(seated));
    expect(takeNames(parsed, { ...pick, partyColumn: null }, 600)).toMatchObject({ guests: [{ name: "Bell, Ada", party: "" }, { name: "'=Jo", party: "" }], droppedColumns: 3 });
  });

  it("is known by its whole heading row, not by a table column alone", () => {
    expect(parsePaste("Name\tTable\nAda Bell\t4").ownFile).toBe(false);
  });
});
