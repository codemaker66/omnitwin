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
  weddingRateLine,
  weddingScopeNote,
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
    const beyond = composeEnquiry({ eventKey: "wedding", guests: 400, dateISO: "", planRoom });
    expect(beyond.body).toContain(`We've been looking at a plan of ${named}. We know we're beyond its published capacity and would value your advice.\n`);
    expect(beyond.body).not.toMatch(/looks the right scale|beyond a single room/u);
    const within = composeEnquiry({ eventKey: "wedding", guests: 40, dateISO: "", planRoom });
    expect(within.body).toContain(`We've been looking at a plan of ${named}.\n`);
    expect(within.body).not.toMatch(/beyond|looks the right scale/u);
  });

  it("names no room from a plan when none is given, as before", () => {
    expect(composeEnquiry({ eventKey: "dinner", guests: 40, dateISO: "", planRoom: null }).body).toBe(composeEnquiry({ eventKey: "dinner", guests: 40, dateISO: "" }).body);
  });
});

describe("the answer for the room of a plan they were sent", () => {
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
