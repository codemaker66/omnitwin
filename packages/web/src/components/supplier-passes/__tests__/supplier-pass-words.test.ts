import { describe, expect, it } from "vitest";
import type { SupplierPassArrival, SupplierPassSummary } from "../../../api/supplier-coordination.js";
import {
  boardSummary,
  endOfVenueDay,
  lineAsWritten,
  lineChangedWords,
  linkWords,
  messageCarries,
  offerableScope,
  partsSummary,
  passMessage,
  passState,
  passToReplace,
  readWords,
  roomList,
  sameHolder,
  seeSentence,
  theirArrival,
  venueDateInput,
} from "../supplier-pass-words.js";

const LONDON = "Europe/London";
const FLORIST = "00000000-0000-4000-8000-000000005001";
const BAND = "00000000-0000-4000-8000-000000005002";

function pass(overrides: Partial<SupplierPassSummary> = {}): SupplierPassSummary {
  return {
    id: "00000000-0000-4000-8000-000000007001",
    title: "Bloom & Co",
    supplierId: FLORIST,
    supplierName: "Bloom & Co",
    contactName: null,
    contactEmail: null,
    contactPhone: null,
    status: "issued",
    live: true,
    createdAt: "2026-12-01T14:02:00.000Z",
    issuedAt: "2026-12-01T14:02:00.000Z",
    expiresAt: "2026-12-12T23:00:00.000Z",
    expiryAssumed: false,
    revokedAt: null,
    builtFromCompiledAt: "2026-12-01T09:00:00.000Z",
    planChangedAt: null,
    madeBy: null,
    items: [],
    link: { tokenPrefix: "abcdefgh", createdAt: "2026-12-01T14:02:00.000Z", expiresAt: "2026-12-12T23:00:00.000Z", revokedAt: null, lastViewedAt: null },
    openedAt: null,
    acknowledgements: [],
    ...overrides,
  };
}

describe("stop dates on the venue's clock", () => {
  it("ends a chosen day at 23:59 on the venue's clock, in summer time and in winter", () => {
    expect(endOfVenueDay("2026-10-24", LONDON)?.toISOString()).toBe("2026-10-24T22:59:00.000Z");
    expect(endOfVenueDay("2026-12-08", LONDON)?.toISOString()).toBe("2026-12-08T23:59:00.000Z");
    expect(endOfVenueDay("not-a-day", LONDON)).toBeNull();
  });

  it("reads an instant as the calendar day a date field holds, on the venue's clock", () => {
    expect(venueDateInput("2026-10-24T23:30:00.000Z", LONDON)).toBe("2026-10-25");
    expect(venueDateInput("2026-12-12T23:00:00.000Z", LONDON)).toBe("2026-12-12");
    expect(venueDateInput(null, LONDON)).toBe("");
  });
});

describe("the board's words", () => {
  it("counts the open passes, the read ones and the questions waiting, and says an empty board plainly", () => {
    expect(boardSummary([])).toBe("No passes made for this event yet.");
    expect(boardSummary([pass({ status: "revoked", revokedAt: "2026-12-02T10:00:00.000Z", live: false })])).toBe("1 withdrawn; none open.");
    expect(boardSummary([pass()])).toBe("1 pass · 0 read");
  });

  it("says a pass's state in words: open until a day, assumed, ended, not sent or withdrawn", () => {
    expect(linkWords(pass(), LONDON)).toBe("Works until Sat 12 Dec.");
    expect(linkWords(pass({ expiryAssumed: true }), LONDON)).toBe("Works until Sat 12 Dec (7 days after the event).");
    expect(linkWords(pass({ live: false }), LONDON)).toBe("Stopped working Sat 12 Dec.");
    expect(linkWords(pass({ status: "draft", link: null, live: false }), LONDON)).toBe("Not sent: no link made yet.");
    expect(passState(pass({ status: "revoked", revokedAt: "2026-12-02T10:00:00.000Z" }))).toBe("withdrawn");
  });

  it("reports an opened pass that is not yet marked read, and never invents a reader", () => {
    expect(readWords(pass(), LONDON)).toBe("Not opened yet.");
    expect(readWords(pass({ openedAt: "2026-12-02T09:58:00.000Z" }), LONDON)).toBe("Opened Wed 2 Dec, 09:58; not marked as read yet.");
    expect(readWords(pass({ live: false }), LONDON)).toBe("Never opened.");
  });

  it("sums up a pass's parts by the first, how many more, and the first arrival", () => {
    expect(partsSummary(pass())).toBe("No parts");
    expect(partsSummary(pass({ items: [
      { title: "Table centrepieces", arrivalWindow: null },
      { title: "Ceremony arch", arrivalWindow: "09:00-10:00" },
      { title: "Load-in access notes", arrivalWindow: null },
    ] }))).toBe("Table centrepieces and 2 more · arrives 09:00-10:00");
  });

  it("names the part that was ticked, not the lines that came with it from the event", () => {
    const line = (title: string, arrivalWindow: string | null = null) => ({ title, arrivalWindow });
    const arrival = line("Your arrival", "13:00, the side door on Glassford Street");
    const event = [line("How many guests"), line("When they eat and drink"), line("Dietary needs")];
    expect(partsSummary(pass({ items: [...event, arrival, line("Catering notes")] })))
      .toBe("Catering notes · arrives 13:00, the side door on Glassford Street");
    expect(partsSummary(pass({ items: [...event, line("Catering notes"), line("Load-in access notes")] }))).toBe("Catering notes and 1 more");
    // Where the lines stand in place of the part's own words, they are what it gives.
    expect(partsSummary(pass({ items: [...event, arrival] }))).toBe("Guests, times and dietary needs · arrives 13:00, the side door on Glassford Street");
    expect(partsSummary(pass({ items: [line("How many guests"), line("The parts of the day")] }))).toBe("Guests and times");
    expect(partsSummary(pass({ items: [arrival] }))).toBe("Arrives 13:00, the side door on Glassford Street");
  });

  it("joins rooms as a person would say them", () => {
    expect(roomList([])).toBeNull();
    expect(roomList(["Grand Hall"])).toBe("Grand Hall");
    expect(roomList(["Saloon", "Grand Hall", "Hall of Fame"])).toBe("Saloon, Grand Hall and Hall of Fame");
  });
});

describe("one holder, one open pass", () => {
  it("matches a holder by the supplier on file, or by name when neither is on file", () => {
    expect(sameHolder(pass(), { supplierId: FLORIST, name: "Anything" })).toBe(true);
    expect(sameHolder(pass(), { supplierId: BAND, name: "Bloom & Co" })).toBe(false);
    expect(sameHolder(pass({ supplierId: null, title: " Piper  Jo " }), { supplierId: null, name: "piper jo" })).toBe(true);
  });

  it("replaces the holder's newest pass that is still open, never a withdrawn one", () => {
    const older = pass({ id: "00000000-0000-4000-8000-000000007002", createdAt: "2026-11-25T10:00:00.000Z" });
    const newer = pass({ id: "00000000-0000-4000-8000-000000007003", createdAt: "2026-12-01T10:00:00.000Z" });
    const withdrawn = pass({ id: "00000000-0000-4000-8000-000000007004", createdAt: "2026-12-02T10:00:00.000Z", status: "revoked", revokedAt: "2026-12-02T11:00:00.000Z" });
    expect(passToReplace([older, newer, withdrawn], { supplierId: FLORIST, name: "Bloom & Co" })?.id).toBe(newer.id);
    expect(passToReplace([withdrawn], { supplierId: FLORIST, name: "Bloom & Co" })).toBeNull();
  });

  it("replaces an open pass before a newer draft, which opens nothing", () => {
    const open = pass({ id: "00000000-0000-4000-8000-000000007002", createdAt: "2026-11-25T10:00:00.000Z" });
    const draft = pass({ id: "00000000-0000-4000-8000-000000007003", createdAt: "2026-12-01T10:00:00.000Z", status: "draft", live: false, link: null });
    expect(passToReplace([draft, open], { supplierId: FLORIST, name: "Bloom & Co" })?.id).toBe(open.id);
    expect(passToReplace([draft], { supplierId: FLORIST, name: "Bloom & Co" })?.id).toBe(draft.id);
  });

  it("never offers one supplier another supplier's part", () => {
    const scope = [
      { instructionId: "00000000-0000-4000-8000-000000006001", supplierId: FLORIST, category: "florist", title: "Centrepieces", detail: "Low.", arrivalWindow: null },
      { instructionId: "00000000-0000-4000-8000-000000006002", supplierId: BAND, category: "music", title: "Band", detail: "Lift.", arrivalWindow: null },
      { instructionId: "00000000-0000-4000-8000-000000006003", supplierId: null, category: "logistics", title: "Access", detail: "Side door.", arrivalWindow: null },
    ];
    expect(offerableScope(scope, FLORIST).map((item) => item.title)).toEqual(["Centrepieces", "Access"]);
    expect(offerableScope(scope, null).map((item) => item.title)).toEqual(["Access"]);
  });
});

describe("what is said before and after a pass is made", () => {
  it("promises the address only when there is one, and names the venue team when no one is named", () => {
    const sentence = seeSentence({ holder: "Piper Jo", day: null, rooms: null, parts: 2, arrivals: 1, due: null, hasAddress: false, contact: null });
    expect(sentence.will).toBe("Piper Jo will see the day and room once the Diary has them, the 2 parts you ticked, with any arrival times and the venue team as their contact.");
    expect(sentence.will).not.toContain("address");
  });

  it("says that no arrival time is written on the ticked parts when none is, and promises one again when nothing is ticked", () => {
    const will = (parts: number, arrivals: number): string =>
      seeSentence({ holder: "Piper Jo", day: "Saturday 5 December", rooms: "Grand Hall", parts, arrivals, due: null, hasAddress: true, contact: null }).will;
    expect(will(1, 0)).toBe("Piper Jo will see Saturday 5 December, Grand Hall, the 1 part you ticked (no arrival time is written on it), the venue's address and the venue team as their contact.");
    expect(will(2, 0)).toBe("Piper Jo will see Saturday 5 December, Grand Hall, the 2 parts you ticked (no arrival time is written on them), the venue's address and the venue team as their contact.");
    expect(will(2, 2)).toContain("the 2 parts you ticked, with any arrival times,");
    expect(will(0, 0)).toContain("the 0 parts you ticked, with any arrival times,");
  });

  it("promises the Day Board's arrival where one goes on the pass, and then no longer says that there is none", () => {
    const will = (arrivals: number): string =>
      seeSentence({ holder: "Clyde Catering", day: null, rooms: null, parts: 1, arrivals, due: "14:30, the side door", hasAddress: false, contact: null }).will;
    expect(will(0)).toBe("Clyde Catering will see the day and room once the Diary has them, the 1 part you ticked, when to arrive (14:30, the side door) and the venue team as their contact.");
    expect(will(1)).toContain("the 1 part you ticked, with any arrival times, when to arrive (14:30, the side door)");
  });

  // A part is a note somebody wrote for the plan and goes on the pass as it
  // stands, so no sentence may promise what the note itself does not hold.
  it("says a ticked part goes word for word, and promises only what the rest of the pass leaves out", () => {
    const sentence = seeSentence({ holder: "Piper Jo", day: null, rooms: null, parts: 1, arrivals: 0, due: null, hasAddress: false, contact: null });
    expect(sentence.willNot).toBe("Each part goes word for word, so read it first: a price or a client's details written in one goes too. "
      + "Nothing else shows them prices, the client's details, other suppliers' parts or anything you did not tick.");
  });

  it("writes a message that still helps with no signal, without system words", () => {
    const message = passMessage({
      venueName: "Trades Hall Glasgow",
      day: "Saturday 5 December",
      rooms: "Grand Hall",
      address: null,
      arrivals: [{ title: "Band load-in", window: "15:00-15:30" }],
      contact: { name: "Kerry Mackay", phone: null },
      url: "https://example.test/supplier-share/abc",
      until: null,
    });
    expect(message).toBe([
      "Trades Hall Glasgow: your brief for Saturday 5 December, Grand Hall.",
      "Arrive 15:00-15:30 (Band load-in).",
      "Questions: Kerry Mackay.",
      "Your brief: https://example.test/supplier-share/abc",
    ].join("\n"));
  });

  it("gives the Day Board's arrival as theirs, and any other with the part that it is for", () => {
    const message = passMessage({
      venueName: null, day: null, rooms: null, address: null, contact: null, until: null, url: "https://example.test/supplier-share/abc",
      arrivals: [{ title: "Band load-in", window: "15:00-15:30" }, { title: "Your arrival", window: "14:30, the side door" }],
    });
    expect(message.split("\n").filter((line) => line.startsWith("Arrive"))).toEqual(["Arrive 15:00-15:30 (Band load-in).", "Arrive 14:30, the side door."]);
  });

  type Facts = Parameters<typeof messageCarries>[0];
  const arrivals = (count: number): Facts["arrivals"] =>
    Array.from({ length: count }, (_, index) => ({ title: `Part ${String(index + 1)}`, window: "15:00-15:30" }));
  const EVERYTHING: Facts = {
    day: "Saturday 5 December",
    rooms: "Grand Hall",
    address: "85 Glassford Street, Glasgow G1 1UH",
    arrivals: arrivals(2),
    contact: { name: "Kerry Mackay", phone: null },
  };
  const COPY = "Copy the message and send it by text, WhatsApp or email.";
  const NO_ARRIVAL = "No arrival time is written on these parts, so the message gives none: tell them when to arrive.";

  it.each<[string, Partial<Facts>, string]>([
    ["everything there", {}, `${COPY} It carries the day, the arrival times, the address and who to ask for, so it still helps with no signal.`],
    ["nothing there", { day: null, rooms: null, address: null, arrivals: [], contact: null }, `${COPY} ${NO_ARRIVAL}`],
    ["no arrival", { arrivals: [] }, `${COPY} It carries the day, the address and who to ask for, so it still helps with no signal. ${NO_ARRIVAL}`],
    ["one arrival", { arrivals: arrivals(1) }, `${COPY} It carries the day, the arrival time, the address and who to ask for, so it still helps with no signal.`],
    ["three arrivals", { arrivals: arrivals(3) }, `${COPY} It carries the day, the arrival times, the address and who to ask for, so it still helps with no signal.`],
    ["four arrivals", { arrivals: arrivals(4) }, `${COPY} It carries the day, the first three arrival times, the address and who to ask for, so it still helps with no signal.`],
    ["no address", { address: null }, `${COPY} It carries the day, the arrival times and who to ask for, so it still helps with no signal.`],
    ["rooms without a day", { day: null }, `${COPY} It carries the room, the arrival times, the address and who to ask for, so it still helps with no signal.`],
    ["one thing alone", { day: null, rooms: null, address: null, contact: null }, `${COPY} It carries the arrival times, so it still helps with no signal.`],
  ])("promises over the message only what the message holds: %s", (_case, held, words) => {
    expect(messageCarries({ ...EVERYTHING, ...held })).toBe(words);
  });

  it("counts the arrivals as the message gives them", () => {
    const message = passMessage({ ...EVERYTHING, arrivals: arrivals(4), venueName: null, url: "https://example.test/supplier-share/abc", until: null });
    expect(message.match(/^Arrive /gmu)).toHaveLength(3);
  });
});

describe("lines from the event's own record", () => {
  function due(supplierName: string, id = "1"): SupplierPassArrival {
    return { id: `00000000-0000-4000-8000-00000000900${id}`, supplierName, category: null, arrivalWindow: "14:30" };
  }

  it("takes an arrival for theirs only where one alone stands under their name", () => {
    const clyde = due("Clyde  catering ");
    expect(theirArrival([due("Bloom & Co", "2"), clyde], "Clyde Catering")).toBe(clyde);
    expect(theirArrival([clyde, due("Clyde Catering", "2")], "Clyde Catering")).toBeNull();
    expect(theirArrival([due("Clyde Catering Ltd")], "Clyde Catering")).toBeNull();
    expect(theirArrival([], "Clyde Catering")).toBeNull();
  });

  it("says what a pass says and what stands now, in one line", () => {
    expect(lineChangedWords({ kind: "guests", title: "How many guests", said: "About 120 guests expected.", now: "134 guests, guaranteed." }))
      .toBe("Guests: the pass says “About 120 guests expected.” Now: “134 guests, guaranteed.”");
    expect(lineChangedWords({ kind: "arrival", title: "Your arrival", said: "Arrive at 14:30.\nRoom: Grand Hall.", now: null }))
      .toBe("Arrival: the pass says “Arrive at 14:30. Room: Grand Hall.” It is no longer on the Day Board.");
  });

  // \u00a0: a row of words that ends between a number and its need parts neither.
  const NEEDS = "6 vegetarian · 2 gluten free · 2 no nuts\nOne guest can be in more than one of these.";
  const NOTES = "The venue has written notes besides the numbers, and they can be about allergies.";

  it("keeps each number of guests on one row with what they need, and their sentence under them", () => {
    expect(lineAsWritten(`${NEEDS}\n${NOTES}`))
      .toBe(`6\u00a0vegetarian\u00a0· 2\u00a0gluten\u00a0free\u00a0· 2\u00a0no\u00a0nuts\nOne guest can be in more than one of these.\n${NOTES}`);
    for (const other of ["About 120 guests expected.", "Dinner at 18:30.\nCake at 21:00."]) expect(lineAsWritten(other)).toBe(other);
  });

  it("says what moved among the needs by the plan that holds them, and never that it is so now", () => {
    const dietary = { kind: "dietary" as const, title: "Dietary needs" };
    expect(lineChangedWords({ ...dietary, said: `${NEEDS}\n${NOTES}`, now: "A newer plan for the Grand Hall, approved on Fri 5 March, says: 7 vegetarian · 2 no nuts." }))
      .toBe("Dietary needs: the pass says “6\u00a0vegetarian\u00a0· 2\u00a0gluten\u00a0free\u00a0· 2\u00a0no\u00a0nuts.” A newer plan for the Grand Hall, approved on Fri 5 March, says: 7\u00a0vegetarian\u00a0· 2\u00a0no\u00a0nuts.");
    const none = "Nothing is filled in under dietary needs in this plan.\nThat does not mean that there are none: ask the office about allergies before you order.";
    expect(lineChangedWords({ ...dietary, said: none, now: "A newer plan for the Grand Hall, approved on Fri 5 March, says: 1 kosher." }))
      .toBe("Dietary needs: the pass says “Nothing is filled in under dietary needs in this plan.” A newer plan for the Grand Hall, approved on Fri 5 March, says: 1\u00a0kosher.");
  });
});
