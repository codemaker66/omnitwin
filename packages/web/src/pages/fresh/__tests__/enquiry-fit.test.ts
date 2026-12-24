import { describe, expect, it } from "vitest";
import { findUnsupportedProposalClaim } from "@omnitwin/types";
import {
  TRADES_HALL_ROOM_CAPACITIES,
  TRADES_HALL_WEDDING_PRICING,
} from "@omnitwin/types";
import {
  ENQUIRY_EVENT_TYPES,
  allEnquiryFitCopy,
  alsoFitsSentence,
  composeEnquiry,
  enquiryYear,
  fitReport,
  fitSentence,
  prettyEnquiryDate,
  publishedForSentence,
  weddingRateLine,
  weddingScopeNote,
  type EnquiryEventKey,
  type EnquiryRoom,
} from "../enquiry-fit.js";

// ---------------------------------------------------------------------------
// enquiry-fit — the composer must only ever say published numbers. Fit is
// arithmetic; suggestions are the snuggest adequate room; overflow is honest;
// every sentence and composed email passes the claim guard.
// ---------------------------------------------------------------------------

describe("fitReport", () => {
  it("suggests the snuggest room that fits, venue order breaking ties", () => {
    // 60 seated for dinner: Saloon, Robert Adam Room, and Reception Room all
    // publish exactly 60 — venue order makes the Saloon the suggestion.
    const report = fitReport("dinner", 60);
    expect(report.suggestion?.slug).toBe("saloon");
    expect(report.suggestion?.capacity).toBe(60);
    expect(report.alsoFits.map((r) => r.slug)).toEqual([
      "robert-adam-room",
      "reception-room",
      "grand-hall",
    ]);
  });

  it("steps up to the Grand Hall when the number outgrows the 60s", () => {
    const report = fitReport("dinner", 61);
    expect(report.suggestion?.slug).toBe("grand-hall");
    expect(report.alsoFits).toHaveLength(0);
  });

  it("admits when no single room reaches the number", () => {
    const report = fitReport("reception", 251);
    expect(report.suggestion).toBeNull();
    expect(report.largest.slug).toBe("grand-hall");
    expect(report.largest.capacity).toBe(
      TRADES_HALL_ROOM_CAPACITIES["grand-hall"].reception,
    );
    expect(fitSentence(report)).toContain("no single room");
    expect(fitSentence(report)).toContain("250");
  });

  it("measures each event against its published format", () => {
    expect(fitReport("conference", 100).eventType.format).toBe("theatre");
    expect(fitReport("wedding", 100).eventType.format).toBe("dinner");
    expect(fitReport("reception", 100).eventType.format).toBe("reception");
    // 100 theatre-style: the 80-seat rooms drop out, Grand Hall carries it.
    expect(fitReport("conference", 100).suggestion?.slug).toBe("grand-hall");
  });

  it("includes the galleries the photo cards cannot show", () => {
    const report = fitReport("dinner", 30);
    expect(report.suggestion?.slug).toBe("north-gallery");
    expect(report.rooms).toHaveLength(6);
  });

  it("names an exact fit as exact", () => {
    expect(fitSentence(fitReport("dinner", 180))).toContain("exactly");
  });

  it("lists the other fitting rooms with their numbers", () => {
    const line = alsoFitsSentence(fitReport("dinner", 60));
    expect(line).toContain("The Robert Adam Room (60)");
    expect(line).toContain("The Reception Room (60)");
    expect(line).toContain("The Grand Hall (180)");
  });
});

describe("wedding rate context", () => {
  it("quotes the published band for known seasons only", () => {
    expect(weddingRateLine(2026)).toContain("£1,500–£2,800");
    expect(weddingRateLine(2027)).toContain("£650–£2,900");
    expect(weddingRateLine(2028)).toContain("2027/28");
    expect(weddingRateLine(2029)).toBeNull();
    expect(weddingRateLine(null)).toBeNull();
  });

  it("derives its bands from the pricing module, never restated figures", () => {
    const season = TRADES_HALL_WEDDING_PRICING.seasons.find((s) => s.years === "2026");
    const prices = season?.rates.map((r) => r.priceGBP) ?? [];
    const line2026 = weddingRateLine(2026) ?? "";
    expect(line2026).toContain(
      `£${Math.min(...prices).toLocaleString("en-GB")}`,
    );
    expect(line2026).toContain(
      `£${Math.max(...prices).toLocaleString("en-GB")}`,
    );
  });

  it("flags the 180-guest package scope honestly", () => {
    expect(weddingScopeNote(180)).toBeNull();
    expect(weddingScopeNote(181)).toContain("180");
  });
});

describe("dates", () => {
  it("formats ISO dates the British way and rejects nonsense", () => {
    expect(prettyEnquiryDate("2027-03-14")).toBe("14 March 2027");
    expect(prettyEnquiryDate("")).toBeNull();
    expect(prettyEnquiryDate("not-a-date")).toBeNull();
    expect(enquiryYear("2027-03-14")).toBe(2027);
    expect(enquiryYear("")).toBeNull();
  });
});

describe("composeEnquiry", () => {
  it("writes subject and body from the draft, with the suggested room", () => {
    const composed = composeEnquiry({ eventKey: "wedding", guests: 120, dateISO: "2027-03-14" });
    expect(composed.subject).toBe("Enquiry — Wedding for 120, 14 March 2027");
    expect(composed.body).toContain("The Grand Hall looks the right scale");
    // T-616: the composer posts to /public/enquiries, so there is no longer a
    // mailto href for a visitor to leave the page through.
    expect(composed).not.toHaveProperty("mailtoHref");
  });

  // Every combination of what a visitor can give, each with the whole of the
  // subject and the letter it makes. A room is the Saloon, published for 60
  // seated for dinner, so 120 at a wedding is beyond it.
  const LINES_WITHOUT_A_ROOM = "The Grand Hall looks the right scale for our numbers.";
  const PLAN = "We've been looking at a plan of the Saloon.";
  const ASKED = "We'd like to ask about the Saloon.";
  const BEYOND = " We know we're beyond its published capacity and would value your advice.";
  const letterOf = (...lines: readonly string[]): string =>
    ["Hello,", "", ...lines, "", "Could you tell us about availability and next steps?", "", "Thank you,"].join("\n");
  type Given = readonly [EnquiryEventKey | null, number | null, string, EnquiryRoom["from"] | null];
  const TABLE: readonly (readonly [...Given, string, readonly string[]])[] = [
    [null, null, "", null, "Enquiry",
      ["We're considering Trades Hall for an event — guest numbers and date still open."]],
    [null, null, "2027-03-14", null, "Enquiry — 14 March 2027",
      ["We're considering Trades Hall for an event — on 14 March 2027, guest numbers still open."]],
    [null, 120, "", null, "Enquiry — 120 guests",
      ["We're considering Trades Hall for an event — 120 guests, date still open."]],
    [null, 120, "2027-03-14", null, "Enquiry — 120 guests, 14 March 2027",
      ["We're considering Trades Hall for an event — 120 guests, on 14 March 2027."]],
    ["wedding", null, "", null, "Enquiry — Wedding",
      ["We're considering Trades Hall for a wedding — guest numbers and date still open."]],
    ["wedding", null, "2027-03-14", null, "Enquiry — Wedding, 14 March 2027",
      ["We're considering Trades Hall for a wedding — on 14 March 2027, guest numbers still open."]],
    ["wedding", 120, "", null, "Enquiry — Wedding for 120",
      ["We're considering Trades Hall for a wedding — 120 guests, date still open.", LINES_WITHOUT_A_ROOM]],
    ["wedding", 120, "2027-03-14", null, "Enquiry — Wedding for 120, 14 March 2027",
      ["We're considering Trades Hall for a wedding — 120 guests, on 14 March 2027.", LINES_WITHOUT_A_ROOM]],
    [null, null, "", "plan", "Enquiry",
      ["We're considering Trades Hall for an event — guest numbers and date still open.", PLAN]],
    [null, null, "2027-03-14", "plan", "Enquiry — 14 March 2027",
      ["We're considering Trades Hall for an event — on 14 March 2027, guest numbers still open.", PLAN]],
    [null, 120, "", "plan", "Enquiry — 120 guests",
      ["We're considering Trades Hall for an event — 120 guests, date still open.", PLAN]],
    [null, 120, "2027-03-14", "plan", "Enquiry — 120 guests, 14 March 2027",
      ["We're considering Trades Hall for an event — 120 guests, on 14 March 2027.", PLAN]],
    ["wedding", null, "", "plan", "Enquiry — Wedding",
      ["We're considering Trades Hall for a wedding — guest numbers and date still open.", PLAN]],
    ["wedding", null, "2027-03-14", "plan", "Enquiry — Wedding, 14 March 2027",
      ["We're considering Trades Hall for a wedding — on 14 March 2027, guest numbers still open.", PLAN]],
    ["wedding", 120, "", "plan", "Enquiry — Wedding for 120",
      ["We're considering Trades Hall for a wedding — 120 guests, date still open.", PLAN + BEYOND]],
    ["wedding", 120, "2027-03-14", "plan", "Enquiry — Wedding for 120, 14 March 2027",
      ["We're considering Trades Hall for a wedding — 120 guests, on 14 March 2027.", PLAN + BEYOND]],
    [null, null, "", "asked", "Enquiry",
      ["We're considering Trades Hall for an event — guest numbers and date still open.", ASKED]],
    [null, null, "2027-03-14", "asked", "Enquiry — 14 March 2027",
      ["We're considering Trades Hall for an event — on 14 March 2027, guest numbers still open.", ASKED]],
    [null, 120, "", "asked", "Enquiry — 120 guests",
      ["We're considering Trades Hall for an event — 120 guests, date still open.", ASKED]],
    [null, 120, "2027-03-14", "asked", "Enquiry — 120 guests, 14 March 2027",
      ["We're considering Trades Hall for an event — 120 guests, on 14 March 2027.", ASKED]],
    ["wedding", null, "", "asked", "Enquiry — Wedding",
      ["We're considering Trades Hall for a wedding — guest numbers and date still open.", ASKED]],
    ["wedding", null, "2027-03-14", "asked", "Enquiry — Wedding, 14 March 2027",
      ["We're considering Trades Hall for a wedding — on 14 March 2027, guest numbers still open.", ASKED]],
    ["wedding", 120, "", "asked", "Enquiry — Wedding for 120",
      ["We're considering Trades Hall for a wedding — 120 guests, date still open.", ASKED + BEYOND]],
    ["wedding", 120, "2027-03-14", "asked", "Enquiry — Wedding for 120, 14 March 2027",
      ["We're considering Trades Hall for a wedding — 120 guests, on 14 March 2027.", ASKED + BEYOND]],
    // The other occasions, each with the article it reads with.
    ["dinner", null, "", null, "Enquiry — Dinner",
      ["We're considering Trades Hall for a dinner — guest numbers and date still open."]],
    ["conference", null, "", null, "Enquiry — Conference",
      ["We're considering Trades Hall for a conference — guest numbers and date still open."]],
    ["reception", null, "", null, "Enquiry — Drinks reception",
      ["We're considering Trades Hall for a drinks reception — guest numbers and date still open."]],
    // A number a room holds, and one that no single room does.
    ["dinner", 40, "", "plan", "Enquiry — Dinner for 40",
      ["We're considering Trades Hall for a dinner — 40 guests, date still open.", PLAN]],
    ["reception", 300, "", null, "Enquiry — Drinks reception for 300",
      ["We're considering Trades Hall for a drinks reception — 300 guests, date still open.", "We know we're beyond a single room's published capacity and would value your advice."]],
  ];
  it.each(TABLE)("says what is known and names what is open: %s, %s, %s, room %s", (eventKey, guests, dateISO, room, subject, lines) => {
    expect(composeEnquiry({ eventKey, guests, dateISO, room: room === null ? null : { slug: "saloon", from: room } }))
      .toEqual({ subject, body: letterOf(...lines) });
  });

  it("leaves the date open honestly when none is chosen", () => {
    const composed = composeEnquiry({ eventKey: "dinner", guests: 40, dateISO: "" });
    expect(composed.subject).toBe("Enquiry — Dinner for 40");
    expect(composed.body).toContain("date still open");
  });

  it.each([
    ["grand-hall", "the Grand Hall"],
    ["saloon", "the Saloon"],
    ["robert-adam-room", "the Robert Adam Room"],
    ["reception-room", "the Reception Room"],
    ["north-gallery", "the North Gallery"],
    ["south-gallery", "the South Gallery"],
  ] as const)("names %s, the room of a plan they were sent, in place of a suggestion, and says when they are beyond it", (planRoom, named) => {
    const room = { slug: planRoom, from: "plan" } as const;
    const beyond = composeEnquiry({ eventKey: "wedding", guests: 400, dateISO: "", room });
    expect(beyond.body).toContain(`We've been looking at a plan of ${named}. We know we're beyond its published capacity and would value your advice.\n`);
    expect(beyond.body).not.toMatch(/looks the right scale|beyond a single room/u);
    const within = composeEnquiry({ eventKey: "wedding", guests: 40, dateISO: "", room });
    expect(within.body).toContain(`We've been looking at a plan of ${named}.\n`);
    expect(within.body).not.toMatch(/beyond|looks the right scale/u);
  });

  it("names no room from a plan when none is given, as before", () => {
    expect(composeEnquiry({ eventKey: "dinner", guests: 40, dateISO: "", room: null }).body).toBe(composeEnquiry({ eventKey: "dinner", guests: 40, dateISO: "" }).body);
  });
});

// The quiz's "Request an introduction" is no wedding enquiry: the letter asks
// for the introduction, and speaks of an event only when one is given.
describe("the letter to a Craft", () => {
  const EVENT_ENDS = ["", "Could you tell us about availability and next steps?", "", "Thank you,"];
  type Given = Omit<Parameters<typeof composeEnquiry>[0], "craft">;
  const NOTHING: Given = { eventKey: null, guests: null, dateISO: "", room: null };

  it("asks for the introduction and nothing else when nothing about an event is given", () => {
    expect(composeEnquiry({ ...NOTHING, craft: "The Maltmen" })).toEqual({
      subject: "Enquiry — an introduction",
      body: "Hello,\n\nCould you introduce me to the Maltmen?\n\nThank you,",
    });
  });

  it.each([
    ["The Bonnetmakers & Dyers", "the Bonnetmakers & Dyers"],
    ["Hammermen of Glasgow", "Hammermen of Glasgow"],
    ["Theatre Makers", "Theatre Makers"],
  ])("sets %s inside the sentence as %s", (craft, named) => {
    expect(composeEnquiry({ ...NOTHING, craft }).body).toContain(`Could you introduce me to ${named}?`);
  });

  it.each<readonly [string, Partial<Given>, string, readonly string[]]>([
    ["an occasion and a count", { eventKey: "dinner", guests: 60 }, "Enquiry — Dinner for 60",
      ["We're also considering Trades Hall for a dinner — 60 guests, date still open.", "The Saloon looks the right scale for our numbers."]],
    ["an occasion alone", { eventKey: "wedding" }, "Enquiry — Wedding",
      ["We're also considering Trades Hall for a wedding — guest numbers and date still open."]],
    ["a count alone", { guests: 60 }, "Enquiry — 60 guests",
      ["We're also considering Trades Hall for an event — 60 guests, date still open."]],
    ["a date alone", { dateISO: "2027-03-14" }, "Enquiry — 14 March 2027",
      ["We're also considering Trades Hall for an event — on 14 March 2027, guest numbers still open."]],
    ["a room alone", { room: { slug: "saloon", from: "asked" } }, "Enquiry",
      ["We're also considering Trades Hall for an event — guest numbers and date still open.", "We'd like to ask about the Saloon."]],
  ])("asks for the introduction first, and then for the event, when there is %s", (_what, given, subject, lines) => {
    expect(composeEnquiry({ ...NOTHING, ...given, craft: "The Maltmen" })).toEqual({
      subject,
      body: ["Hello,", "", "Could you introduce me to the Maltmen?", "", ...lines, ...EVENT_ENDS].join("\n"),
    });
  });
});

describe("the answer for the room of a plan they were sent", () => {
  it("says what that room is published for, and calls no number theirs, before they have given one", () => {
    expect(publishedForSentence("dinner", "saloon")).toBe("The Saloon is published for 60 seated for dinner.");
    expect(publishedForSentence("reception", "robert-adam-room")).toBe("The Robert Adam Room is published for 150 standing with drinks.");
  });

  it("answers for that room when it holds them, and names the others that would as well", () => {
    const exactly = fitReport("dinner", 60);
    expect(fitSentence(exactly, "robert-adam-room")).toBe("For 60 seated for dinner, the Robert Adam Room holds exactly your number — published capacity 60.");
    expect(alsoFitsSentence(exactly, "robert-adam-room")).toBe("The Saloon (60), The Reception Room (60) and The Grand Hall (180) would also hold you.");
    const holds = fitReport("reception", 120);
    expect(fitSentence(holds, "robert-adam-room")).toBe("For 120 standing with drinks, the Robert Adam Room holds your number — published capacity 150.");
    expect(alsoFitsSentence(holds, "robert-adam-room")).toBe("The Grand Hall (250) would also hold you.");
    expect(alsoFitsSentence(fitReport("dinner", 100), "grand-hall")).toBe("");
  });

  it("says plainly when that room is too small, and which rooms would hold them", () => {
    const report = fitReport("wedding", 100);
    expect(fitSentence(report, "robert-adam-room")).toBe("For 100 seated for the wedding breakfast, the Robert Adam Room is published for 60, fewer than your number.");
    expect(alsoFitsSentence(report, "robert-adam-room")).toBe("The Grand Hall (180) would hold you.");
  });

  it("says when no room holds them, without naming the plan's room twice", () => {
    const report = fitReport("reception", 300);
    expect(fitSentence(report, "north-gallery")).toBe("For 300 standing with drinks, the North Gallery is published for 40, fewer than your number.");
    expect(alsoFitsSentence(report, "north-gallery")).toBe("No single room reaches that number — the Grand Hall is the largest published at 250. Speak with the team about larger evenings.");
    expect(fitSentence(report, "grand-hall")).toBe("For 300 standing with drinks, the Grand Hall is published for 250, fewer than your number.");
    expect(alsoFitsSentence(report, "grand-hall")).toBe("No room is published for more. Speak with the team about larger evenings.");
  });

  it("answers as before when they came from no plan", () => {
    const report = fitReport("wedding", 100);
    expect(fitSentence(report, null)).toBe(fitSentence(report));
    expect(fitSentence(report)).toBe("For 100 seated for the wedding breakfast, The Grand Hall is the right scale — published capacity 180.");
    expect(alsoFitsSentence(fitReport("dinner", 60), null)).toBe(alsoFitsSentence(fitReport("dinner", 60)));
  });
});

describe("claim safety", () => {
  it("every sentence the composer can produce passes the claim guard", () => {
    for (const s of allEnquiryFitCopy()) {
      expect(findUnsupportedProposalClaim(s), `claim guard tripped on: ${s}`).toBeNull();
    }
  });

  it("event types map onto the published capacity formats", () => {
    const formats = new Set(ENQUIRY_EVENT_TYPES.map((t) => t.format));
    expect(formats.has("dinner")).toBe(true);
    expect(formats.has("theatre")).toBe(true);
    expect(formats.has("reception")).toBe(true);
  });
});
