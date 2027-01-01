import { describe, expect, it } from "vitest";
import {
  changedOnTheDay,
  greetedAs,
  replySubject,
  writeEnquiryLetter,
  type LetterDay,
  type LetterFacts,
  type LetterRoomStanding,
} from "../enquiry-letter.js";
import { NON_BOOKING_ENQUIRY_TYPES } from "../enquiry.js";

// T-1025: the letter an enquiry is answered with, each rule with its cases. It
// says what the venue holds and nothing else, and it is what a client reads,
// so whole letters are held here word for word.

const VENUE = "Trades Hall Glasgow";
const FRIDAY = "2027-05-14";
const ROOMS = { grand: "Grand Hall", saloon: "Saloon", reception: "Reception Room", north: "North Gallery", south: "South Gallery", robert: "Robert Adam Room" } as const;
type RoomId = keyof typeof ROOMS;
const GRAND = { id: "grand", name: ROOMS.grand };

/** A reading of the day: every room free but those named otherwise. */
function day(standings: Partial<Record<RoomId, LetterRoomStanding>> = {}, ids: readonly RoomId[] = ["grand", "saloon", "reception", "north", "south", "robert"], iso = FRIDAY): LetterDay {
  return { iso, rooms: ids.map((id) => ({ id, name: ROOMS[id], standing: standings[id] ?? "free" })) };
}

function facts(enquiry: Partial<LetterFacts["enquiry"]> = {}, rest: Partial<Omit<LetterFacts, "enquiry">> = {}): LetterFacts {
  return {
    enquiry: {
      name: "Fiona Baird", status: "submitted", eventType: "wedding", preferredDate: FRIDAY, guests: 120, room: GRAND, calledIn: false, answered: false, ...enquiry,
    },
    venueName: VENUE, senderName: "Moira Reid", today: "2026-12-26", day: day(), ...rest,
  };
}

/** The letter's paragraphs, or a failure when none was written. */
function paragraphs(given: LetterFacts): readonly string[] {
  const letter = writeEnquiryLetter(given);
  if (letter.kind !== "written") throw new Error(`No letter was written: ${letter.kind}`);
  return letter.body.split("\n\n");
}
/** What it says of the day and asks, between the thanks and the sign-off. */
const middle = (given: LetterFacts): readonly string[] => paragraphs(given).slice(2, -2);
const thanks = (given: LetterFacts): string => paragraphs(given)[1] ?? "";

describe("a whole letter", () => {
  it("is ready to send when everything was asked and the room is free", () => {
    expect(writeEnquiryLetter(facts())).toEqual({
      kind: "written",
      subject: "Your enquiry to Trades Hall Glasgow, Friday 14 May 2027",
      body: [
        "Dear Fiona,",
        "",
        "Thank you for your enquiry about a wedding at Trades Hall Glasgow on Friday 14 May 2027, for 120 guests in the Grand Hall.",
        "",
        "As I write, the Grand Hall is free that day. I have not held it for you: tell me if you would like me to.",
        "",
        "Would you like to come and see the Grand Hall? If so, tell me a day that would suit you.",
        "",
        "Kind regards,",
        "",
        "Moira Reid",
        "Trades Hall Glasgow",
      ].join("\n"),
      said: day(),
    });
  });

  it("holds nothing but a greeting, a thank you, a question and a name when nothing is recorded", () => {
    const bare = facts({ name: "07700 900123", eventType: null, preferredDate: null, guests: null, room: null }, { senderName: null, day: null });
    expect(writeEnquiryLetter(bare)).toEqual({
      kind: "written",
      subject: "Your enquiry to Trades Hall Glasgow",
      body: "Hello,\n\nThank you for your enquiry about an event at Trades Hall Glasgow.\n\nWhich date do you have in mind?\n\nKind regards,\n\nTrades Hall Glasgow",
      said: null,
    });
  });

  it("never names a price, and praises nothing", () => {
    for (const given of [facts(), facts({ room: null }), facts({ guests: null }), facts({}, { day: day({ grand: "booked" }) })]) {
      expect(paragraphs(given).join(" ")).not.toMatch(/£|price|cost|quote|deposit|!|beautiful|perfect|delighted|wonderful/iu);
    }
  });
});

describe("when there is no letter", () => {
  it("writes none for a request that asks to book nothing", () => {
    expect(NON_BOOKING_ENQUIRY_TYPES.length).toBeGreaterThan(0);
    for (const eventType of NON_BOOKING_ENQUIRY_TYPES) expect(writeEnquiryLetter(facts({ eventType })), eventType).toEqual({ kind: "none" });
  });

  it("opens a blank one for an enquiry that has its reply, or its decision", () => {
    const blank = { kind: "blank", subject: "Your enquiry to Trades Hall Glasgow, Friday 14 May 2027", body: "" };
    expect(writeEnquiryLetter(facts({ answered: true }))).toEqual(blank);
    for (const status of ["approved", "rejected", "withdrawn", "archived", "draft"] as const) expect(writeEnquiryLetter(facts({ status })), status).toEqual(blank);
    expect(writeEnquiryLetter(facts({ status: "under_review" })).kind).toBe("written");
  });
});

describe("whom it greets", () => {
  it.each([
    ["Fiona Baird", "Fiona"],
    ["Fiona", "Fiona"],
    ["  fiona   baird ", "Fiona"],
    ["FIONA BAIRD", "Fiona"],
    ["JEAN-PAUL O'NEILL", "Jean-Paul"],
    ["Seonaidh MacLeod", "Seonaidh"],
    ["Zoë Müller", "Zoë"],
    ["AJ Smith", "AJ"],
    // A title keeps the surname, with or without a first name beside it.
    ["Mrs Baird", "Mrs Baird"],
    ["Mrs Fiona Baird", "Mrs Baird"],
    ["Dr. Grant", "Dr Grant"],
    ["DR GRANT", "Dr Grant"],
    ["MR MCLEOD", "Mr McLeod"],
    ["Dr Anna van der Berg", "Dr van der Berg"],
    ["Mr J. Baird", "Mr Baird"],
    ["Mrs Jane Reid MBE", "Mrs Reid"],
    ["Mr and Mrs Baird", "Mr and Mrs Baird"],
    ["Mr & Mrs J Baird", "Mr and Mrs Baird"],
    ["MR AND MRS BAIRD", "Mr and Mrs Baird"],
    // Titles with forms of address of their own are used as they were given.
    ["Sir John Smith", "Sir John Smith"],
    ["Rev. Jane Reid", "Rev. Jane Reid"],
  ])("reads %j as %j", (name, greeted) => {
    expect(greetedAs(name)).toBe(greeted);
    expect(paragraphs(facts({ name }))[0]).toBe(`Dear ${greeted},`);
  });

  it.each([
    // No name at all.
    "", "   ", "07700 900123", "fiona@example.test", "www.example.test", "th-deposit.example", "Dr.Smith", "-", "Unknown", "No name given", "The Smiths", "Bride",
    // A title, or initials, alone: whose they are is not said.
    "Dr", "Mrs", "Mr and Mrs", "Sir", "J. Baird", "J.R.R. Tolkien", "JP SMITH",
    // A company, a body, a household.
    "Baird Catering Ltd", "Clyde Events", "The Incorporation of Hammermen", "Smith family", "Glasgow Choral Union", "Baird & Sons", "Visit Scotland", "Events Scotland", "Glasgow Life", "Scottish Ballet",
    "Lloyds Bank", "Baird Design", "Reid Architects", "Moss Solicitors", "Scottish Opera", "Glasgow Rotary", "Baird wedding", "Hogmanay party",
    // Two names joined: a couple and a firm write it alike.
    "Reid and Moss", "Fiona & Callum", "Mrs Reid and Mr Moss",
  ])("says hello, and guesses at nobody, for %j", (name) => {
    expect(greetedAs(name)).toBeNull();
    expect(paragraphs(facts({ name }))[0]).toBe("Hello,");
  });
});

describe("what it thanks them for", () => {
  it("says they called when a colleague wrote the enquiry down from a call", () => {
    expect(thanks(facts({ calledIn: true, guests: null, room: null }))).toBe("Thank you for calling about a wedding at Trades Hall Glasgow on Friday 14 May 2027.");
  });

  it("names the occasion in the venue's words, or in theirs", () => {
    const about = (eventType: string | null): string => thanks(facts({ eventType, preferredDate: null, guests: null, room: null }));
    expect(about("corporate")).toBe("Thank you for your enquiry about a corporate event at Trades Hall Glasgow.");
    expect(about("80th birthday party")).toBe("Thank you for your enquiry about your 80th birthday party at Trades Hall Glasgow.");
    expect(about("a Burns supper")).toBe("Thank you for your enquiry about your Burns supper at Trades Hall Glasgow.");
  });

  it("calls it an event when nobody said what, and repeats no link or long text a stranger typed", () => {
    for (const eventType of [null, "", "other", "Other", "see www.example.test", "win at https://example.test", "a".repeat(80), "Dinner\nand more"]) {
      expect(thanks(facts({ eventType, preferredDate: null, guests: null, room: null })), String(eventType)).toBe("Thank you for your enquiry about an event at Trades Hall Glasgow.");
    }
  });

  it("names the guests the enquiry holds, and none when nobody has said", () => {
    const about = (guests: number | null): string => thanks(facts({ guests, room: null, preferredDate: null }));
    expect(about(1)).toContain(", for 1 guest.");
    expect(about(1200)).toContain(", for 1,200 guests.");
    for (const none of [null, 0]) expect(about(none)).toBe("Thank you for your enquiry about a wedding at Trades Hall Glasgow.");
  });

  it("names a room only when they chose one", () => {
    expect(thanks(facts({ guests: null }))).toBe("Thank you for your enquiry about a wedding at Trades Hall Glasgow on Friday 14 May 2027, in the Grand Hall.");
    expect(thanks(facts({ room: { id: "grand", name: "The Grand Hall" } }))).toContain("for 120 guests in The Grand Hall.");
    expect(thanks(facts({ room: null }))).toBe("Thank you for your enquiry about a wedding at Trades Hall Glasgow on Friday 14 May 2027, for 120 guests.");
  });

  it("names no day the calendar does not have", () => {
    expect(thanks(facts({ preferredDate: "2027-02-30" }))).toBe("Thank you for your enquiry about a wedding at Trades Hall Glasgow, for 120 guests in the Grand Hall.");
    expect(middle(facts({ preferredDate: "2027-02-30" }))).toEqual(["Which date do you have in mind?"]);
  });
});

describe("what it says of the day", () => {
  it("says nothing when the Diary was not read, was read for another day, or does not answer for their room", () => {
    const seeIt = ["Would you like to come and see the Grand Hall? If so, tell me a day that would suit you."];
    expect(middle(facts({}, { day: null }))).toEqual(seeIt);
    expect(middle(facts({}, { day: day({}, undefined, "2027-05-15") }))).toEqual(seeIt);
    expect(middle(facts({}, { day: day({}, ["saloon", "north"]) }))).toEqual(seeIt);
    expect(middle(facts({}, { day: day({}, []) }))).toEqual(seeIt);
    const letter = writeEnquiryLetter(facts({}, { day: day({}, ["saloon", "north"]) }));
    expect(letter.kind === "written" ? letter.said : "no letter").toBeNull();
  });

  it("says the room they asked for is taken, never by whom, and what else is free", () => {
    const another = "Would another of our rooms suit you, or would you rather look at another date?";
    expect(middle(facts({}, { day: day({ grand: "booked", saloon: "held", north: "booked", south: "booked" }) })))
      .toEqual(["As I write, the Grand Hall already has a booking that day. The Reception Room and the Robert Adam Room are free that day. I have not held one for you: tell me if you would like me to.", another]);
    expect(middle(facts({}, { day: day({ grand: "held" }) })))
      .toEqual(["As I write, the Grand Hall already has a booking that day, not confirmed yet. All 5 of our other rooms are free that day. I have not held one for you: tell me if you would like me to.", another]);
    expect(middle(facts({}, { day: day({ grand: "held" }, ["grand", "saloon"]) })))
      .toEqual(["As I write, the Grand Hall already has a booking that day, not confirmed yet. The Saloon is free that day. I have not held it for you: tell me if you would like me to.", another]);
  });

  it("asks for another date when nothing is free, before it asks how many are coming", () => {
    const full = day({ grand: "booked", saloon: "booked", reception: "held", north: "booked", south: "booked", robert: "booked" });
    expect(middle(facts({ guests: null }, { day: full }))).toEqual(["As I write, the Grand Hall already has a booking that day.", "Would another date suit you?"]);
    expect(middle(facts({ guests: null, room: null }, { day: full }))).toEqual(["As I write, none of our rooms is free that day.", "Would another date suit you?"]);
  });

  it("says a room held for this enquiry is held for them", () => {
    expect(middle(facts({}, { day: day({ grand: "held_for_them" }) })))
      .toEqual(["As I write, the Grand Hall is held for you that day.", "Would you like to come and see the Grand Hall? If so, tell me a day that would suit you."]);
  });

  it("names the last day of that hold, which the venue is then bound to", () => {
    const until = (which: RoomId, from: LetterDay): LetterDay => ({ ...from, rooms: from.rooms.map((room) => (room.id === which ? { ...room, heldUntil: { day: "2027-01-15", time: "12:00" } } : room)) });
    expect(middle(facts({}, { day: until("grand", day({ grand: "held_for_them" })) }))[0])
      .toBe("As I write, the Grand Hall is held for you that day. The hold lasts until 12:00 on Friday 15 January 2027.");
    expect(middle(facts({}, { day: until("saloon", day({ grand: "booked", saloon: "held_for_them" })) }))[0])
      .toBe("As I write, the Grand Hall already has a booking that day. The Saloon is held for you that day. The hold lasts until 12:00 on Friday 15 January 2027.");
  });

  it("is about the room held for them when they asked for none, whatever else is free", () => {
    const seeIt = "Would you like to come and see the Saloon? If so, tell me a day that would suit you.";
    const held = "As I write, the Saloon is held for you that day.";
    expect(middle(facts({ room: null }, { day: day({ saloon: "held_for_them" }) }))).toEqual([held, seeIt]);
    const full = day({ grand: "booked", saloon: "held_for_them", reception: "booked", north: "held", south: "booked", robert: "booked" });
    expect(middle(facts({ room: null }, { day: full }))).toEqual([held, seeIt]);
    expect(middle(facts({ room: null, guests: null }, { day: full }))).toEqual([held, "About how many guests do you expect?"]);
  });

  it("says that another room is held for them when the one they asked for is taken, and asks about that one", () => {
    const seeIt = "Would you like to come and see the Saloon? If so, tell me a day that would suit you.";
    expect(middle(facts({}, { day: day({ grand: "booked", saloon: "held_for_them" }) })))
      .toEqual(["As I write, the Grand Hall already has a booking that day. The Saloon is held for you that day.", seeIt]);
    // With nothing else free, no other date is asked for.
    expect(middle(facts({}, { day: day({ grand: "held", saloon: "held_for_them" }, ["grand", "saloon"]) })))
      .toEqual(["As I write, the Grand Hall already has a booking that day, not confirmed yet. The Saloon is held for you that day.", seeIt]);
    // The room they asked for is free, or theirs: the letter is about that one.
    expect(middle(facts({}, { day: day({ saloon: "held_for_them" }) }))[0])
      .toBe("As I write, the Grand Hall is free that day. I have not held it for you: tell me if you would like me to.");
    expect(middle(facts({}, { day: day({ grand: "held_for_them", saloon: "held_for_them" }) }))[0]).toBe("As I write, the Grand Hall is held for you that day.");
  });

  it("says which rooms are free when they asked for none, and that none is held", () => {
    const which = "Do you have one of our rooms in mind?";
    const held = "I have not held one for you: tell me if you would like me to.";
    expect(middle(facts({ room: null }))).toEqual([`As I write, all 6 of our rooms are free that day. ${held}`, which]);
    expect(middle(facts({ room: null }, { day: day({ grand: "booked", north: "booked", south: "held" }) })))
      .toEqual([`As I write, the Saloon, the Reception Room and the Robert Adam Room are free that day. ${held}`, which]);
  });

  it("names the only room of a venue that has one", () => {
    expect(middle(facts({ room: null }, { day: day({}, ["grand"]) }))).toEqual([
      "As I write, the Grand Hall is free that day. I have not held it for you: tell me if you would like me to.",
      "Would you like to come and see the Grand Hall? If so, tell me a day that would suit you.",
    ]);
  });
});

describe("the one question", () => {
  it("asks for the first thing that is missing, and for one thing only", () => {
    const asks = (enquiry: Partial<LetterFacts["enquiry"]>): string => middle(facts(enquiry, { day: null }))[0] ?? "";
    expect(asks({ preferredDate: null, guests: null, room: null })).toBe("Which date do you have in mind?");
    expect(asks({ guests: null, room: null })).toBe("About how many guests do you expect?");
    expect(asks({ guests: 0 })).toBe("About how many guests do you expect?");
    expect(asks({ room: null })).toBe("Do you have one of our rooms in mind?");
    for (const given of [facts(), facts({ guests: null }), facts({ preferredDate: null }), facts({ room: null }), facts({}, { day: day({ grand: "booked" }) })]) {
      expect(paragraphs(given).join(" ").match(/\?/gu)).toHaveLength(1);
    }
  });

  it("asks again when the date they gave has passed, and says nothing of that day", () => {
    const passed = facts({ preferredDate: "2026-12-25" }, { day: day({}, undefined, "2026-12-25") });
    expect(writeEnquiryLetter(passed)).toMatchObject({ subject: "Your enquiry to Trades Hall Glasgow", said: null });
    expect(thanks(passed)).toBe("Thank you for your enquiry about a wedding at Trades Hall Glasgow, for 120 guests in the Grand Hall.");
    expect(middle(passed)).toEqual(["The date we have for you, Friday 25 December 2026, has passed. Which date do you have in mind?"]);
    // Today is still to come.
    expect(replySubject(VENUE, "2026-12-26", "2026-12-26")).toBe("Your enquiry to Trades Hall Glasgow, Saturday 26 December 2026");
  });
});

describe("who signs it", () => {
  it("is the person who sends it, or the venue alone when their account holds no name", () => {
    const signed = (senderName: string | null): string | undefined => paragraphs(facts({}, { senderName })).at(-1);
    expect(signed("Moira Reid")).toBe("Moira Reid\nTrades Hall Glasgow");
    for (const none of [null, "", "  ", "moira@venue.test"]) expect(signed(none), String(none)).toBe("Trades Hall Glasgow");
  });
});

describe("what has changed on the day since", () => {
  it("is nothing while what the letter says of it is still so", () => {
    expect(changedOnTheDay(day(), day(), "grand")).toBeNull();
    // Another room, when the letter speaks only of theirs.
    expect(changedOnTheDay(day(), day({ saloon: "booked" }), "grand")).toBeNull();
    // Held to booked, in a room the letter never named.
    expect(changedOnTheDay(day({ saloon: "held" }), day({ saloon: "booked" }), null)).toBeNull();
    // A reading of another day answers nothing.
    expect(changedOnTheDay(day(), day({ grand: "booked" }, undefined, "2027-05-15"), "grand")).toBeNull();
  });

  it("names the room that is no longer as the letter says", () => {
    expect(changedOnTheDay(day(), day({ grand: "held" }), "grand")).toBe("The Grand Hall was free when this letter was written and is held now.");
    expect(changedOnTheDay(day({ grand: "held" }), day(), "grand")).toBe("The Grand Hall was held when this letter was written and is free now.");
    expect(changedOnTheDay(day(), day({ grand: "held_for_them" }), "grand")).toBe("The Grand Hall was free when this letter was written and is held for this enquiry now.");
    expect(changedOnTheDay(day(), day({}, ["saloon"]), "grand")).toBe("The Grand Hall was free when this letter was written and is no longer in the Diary.");
  });

  it("names every room the letter spoke of, when it spoke of several", () => {
    expect(changedOnTheDay(day(), day({ saloon: "booked", north: "held" }), null))
      .toBe("The Saloon was free when this letter was written and is booked now. The North Gallery was free when this letter was written and is held now.");
    expect(changedOnTheDay(day({ grand: "booked" }), day({ grand: "booked", saloon: "held" }), "grand"))
      .toBe("The Saloon was free when this letter was written and is held now.");
  });

  it("names a room that has come to be held for them, and one that no longer is", () => {
    expect(changedOnTheDay(day(), day({ saloon: "held_for_them" }), null))
      .toBe("The Saloon was free when this letter was written and is held for this enquiry now.");
    const theirs = day({ grand: "booked", saloon: "held_for_them" });
    for (const asked of [null, "grand"]) {
      expect(changedOnTheDay(theirs, day({ grand: "booked", saloon: "booked" }), asked), String(asked))
        .toBe("The Saloon was held for this enquiry when this letter was written and is booked now.");
      // Rooms that such a letter does not speak of.
      expect(changedOnTheDay(theirs, day({ grand: "booked", saloon: "held_for_them", north: "booked" }), asked), String(asked)).toBeNull();
    }
    expect(changedOnTheDay(theirs, day({ saloon: "held_for_them" }), "grand")).toBe("The Grand Hall was booked when this letter was written and is free now.");
  });

  it("says when the hold's last day is no longer the one that the letter names", () => {
    const held = (heldUntil?: { day: string; time: string }): LetterDay =>
      ({ iso: FRIDAY, rooms: [{ ...GRAND, standing: "held_for_them", ...(heldUntil === undefined ? {} : { heldUntil }) }] });
    const friday = { day: "2027-01-15", time: "12:00" };
    expect(changedOnTheDay(held(friday), held({ ...friday }), "grand")).toBeNull();
    expect(changedOnTheDay(held(friday), held({ day: "2027-01-08", time: "12:00" }), "grand")).toBe("The hold on the Grand Hall lasts until 12:00 on Friday 8 January 2027 now.");
    expect(changedOnTheDay(held(friday), held({ day: "2027-01-15", time: "17:00" }), "grand")).toBe("The hold on the Grand Hall lasts until 17:00 on Friday 15 January 2027 now.");
    expect(changedOnTheDay(held(), held(friday), "grand")).toBe("The hold on the Grand Hall lasts until 12:00 on Friday 15 January 2027 now.");
    expect(changedOnTheDay(held(friday), held(), "grand")).toBe("The hold on the Grand Hall has no last day to come any more. This letter names one.");
    expect(changedOnTheDay(held(friday), day({ grand: "booked" }, ["grand"]), "grand")).toBe("The Grand Hall was held for this enquiry when this letter was written and is booked now.");
  });

  it("says so when the venue's rooms themselves have changed", () => {
    expect(changedOnTheDay(day({}, ["grand", "saloon", "reception"]), day({}, ["grand", "saloon", "reception", "north"]), null))
      .toBe("The rooms in the Diary have changed since this letter was written.");
  });
});
