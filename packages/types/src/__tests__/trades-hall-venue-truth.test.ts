import { describe, expect, it, vi } from "vitest";
import { TRADES_HALL_ENQUIRY_VENUE_SLUG } from "../enquiry.js";
import { findUnsupportedProposalClaim } from "../proposal.js";
import {
  CAPACITY_FORMATS,
  TRADES_HALL_PUBLIC_PROFILE,
  TRADES_HALL_PUBLISHED_ROOM_NAMES,
  TRADES_HALL_ROOM_CAPACITIES,
  TRADES_HALL_ROOM_DIMENSIONS,
  TRADES_HALL_WITHHELD_ROOM_DIMENSIONS,
  isTradesHallRoomSizeWithheld,
  TRADES_HALL_WEDDING_PRICING,
  VENUE_TRUTH_PROVENANCE,
  VENUE_TRUTH_STATEMENTS,
  formatPriceGBP,
  formatPublishedAddress,
  isPublishedRoomSlug,
  publishedRoomCapacity,
  venueTruthStatementLabel,
} from "../trades-hall-venue-truth.js";

// ---------------------------------------------------------------------------
// trades-hall-venue-truth — the single venue-confirmed source for capacities,
// wedding pricing and the venue's public profile. Figures were supplied by the
// client on 2026-07-09 and match tradeshallglasgow.co.uk. These tests pin the
// module to that message verbatim and sweep every public string through the
// claim guard. The web package pins its own surfaces to these exports.
// ---------------------------------------------------------------------------

describe("room capacities — venue-confirmed figures, verbatim", () => {
  it("carries exactly the six published rooms", () => {
    expect(Object.keys(TRADES_HALL_ROOM_CAPACITIES).sort()).toEqual([
      "grand-hall",
      "north-gallery",
      "reception-room",
      "robert-adam-room",
      "saloon",
      "south-gallery",
    ]);
  });

  it("matches the client-supplied numbers exactly", () => {
    expect(TRADES_HALL_ROOM_CAPACITIES["grand-hall"]).toEqual({
      theatre: 250, classroom: 80, dinner: 180, reception: 250,
    });
    expect(TRADES_HALL_ROOM_CAPACITIES.saloon).toEqual({
      theatre: 80, classroom: 40, dinner: 60, reception: 80,
    });
    expect(TRADES_HALL_ROOM_CAPACITIES["robert-adam-room"]).toEqual({
      theatre: 80, classroom: 40, dinner: 60, reception: 150,
    });
    expect(TRADES_HALL_ROOM_CAPACITIES["reception-room"]).toEqual({
      theatre: 80, classroom: 35, dinner: 60, reception: 100,
    });
    expect(TRADES_HALL_ROOM_CAPACITIES["north-gallery"]).toEqual({
      theatre: 40, classroom: 18, dinner: 40, reception: 40,
    });
    expect(TRADES_HALL_ROOM_CAPACITIES["south-gallery"]).toEqual({
      theatre: 40, classroom: 18, dinner: 40, reception: 40,
    });
  });

  it("lists the four published formats in display order, each described", () => {
    expect(CAPACITY_FORMATS.map((f) => f.key)).toEqual(["theatre", "classroom", "dinner", "reception"]);
    for (const format of CAPACITY_FORMATS) expect(format.description.length).toBeGreaterThan(0);
  });

  it("names every published room, and only those", () => {
    expect(Object.keys(TRADES_HALL_PUBLISHED_ROOM_NAMES)).toEqual(Object.keys(TRADES_HALL_ROOM_CAPACITIES));
  });

  it("recognises published room slugs without trusting inherited keys", () => {
    expect(isPublishedRoomSlug("grand-hall")).toBe(true);
    expect(isPublishedRoomSlug("kitchen")).toBe(false);
    expect(isPublishedRoomSlug("constructor")).toBe(false);
    expect(isPublishedRoomSlug("__proto__")).toBe(false);
  });
});

describe("wedding pricing — client-supplied rates, verbatim", () => {
  it("scopes the offer honestly", () => {
    expect(TRADES_HALL_WEDDING_PRICING.scope).toContain("Exclusive wedding use");
    expect(TRADES_HALL_WEDDING_PRICING.scope).toContain("180");
    expect(TRADES_HALL_WEDDING_PRICING.currency).toBe("GBP");
  });

  it("carries the 2026 rates exactly (three packages — no ceremony-only rate published for 2026)", () => {
    const y2026 = TRADES_HALL_WEDDING_PRICING.seasons.find((s) => s.years === "2026");
    expect(y2026?.rates).toEqual([
      { packageName: "Wedding Breakfast and Evening Reception", priceGBP: 2800 },
      { packageName: "Twilight Wedding", priceGBP: 1800 },
      { packageName: "Evening Reception", priceGBP: 1500 },
    ]);
  });

  it("carries the 2027/28 rates exactly", () => {
    const later = TRADES_HALL_WEDDING_PRICING.seasons.find((s) => s.years === "2027/28");
    expect(later?.rates).toEqual([
      { packageName: "Ceremony only", priceGBP: 650 },
      { packageName: "Wedding Breakfast and Evening Reception", priceGBP: 2900 },
      { packageName: "Twilight Wedding", priceGBP: 2000 },
      { packageName: "Evening Reception", priceGBP: 1800 },
    ]);
  });

  it("formats prices as GBP without decimals", () => {
    expect(formatPriceGBP(2800)).toBe("£2,800");
    expect(formatPriceGBP(650)).toBe("£650");
  });
});

describe("public profile — what the venue already publishes", () => {
  it("describes the DATABASE slug, never the asset slug", () => {
    expect(TRADES_HALL_PUBLIC_PROFILE.dbSlug).toBe(TRADES_HALL_ENQUIRY_VENUE_SLUG);
    expect(TRADES_HALL_PUBLIC_PROFILE.dbSlug).toBe("trades-hall-glasgow");
  });

  it("points at the venue's own website and the front door's enquiry composer", () => {
    expect(TRADES_HALL_PUBLIC_PROFILE.officialWebsite).toBe("https://www.tradeshallglasgow.co.uk/");
    expect(TRADES_HALL_PUBLIC_PROFILE.enquiryUrl).toBe("https://venviewer.com/#enquire");
    for (const url of [
      TRADES_HALL_PUBLIC_PROFILE.officialWebsite,
      TRADES_HALL_PUBLIC_PROFILE.venviewerUrl,
      TRADES_HALL_PUBLIC_PROFILE.enquiryUrl,
      TRADES_HALL_PUBLIC_PROFILE.image,
    ]) {
      expect(new URL(url).protocol).toBe("https:");
    }
  });

  it("carries the published capacities and their provenance, and none for other rooms", () => {
    expect(TRADES_HALL_PUBLIC_PROFILE.publishedCapacities).toBe(TRADES_HALL_ROOM_CAPACITIES);
    expect(TRADES_HALL_PUBLIC_PROFILE.publishedRoomNames).toBe(TRADES_HALL_PUBLISHED_ROOM_NAMES);
    expect(TRADES_HALL_PUBLIC_PROFILE.capacityProvenance).toBe(VENUE_TRUTH_PROVENANCE.capacities);
    expect(publishedRoomCapacity(TRADES_HALL_PUBLIC_PROFILE, "saloon")).toEqual(TRADES_HALL_ROOM_CAPACITIES.saloon);
    for (const slug of ["kitchen", "constructor", "__proto__", "hasOwnProperty"]) {
      expect(publishedRoomCapacity(TRADES_HALL_PUBLIC_PROFILE, slug)).toBeNull();
    }
  });

  it("writes the address as one line", () => {
    expect(formatPublishedAddress(TRADES_HALL_PUBLIC_PROFILE.address))
      .toBe("85 Glassford Street, Glasgow G1 1UH, United Kingdom");
  });
});

describe("room dimensions", () => {
  it("gives the Grand Hall's interior as its laser scan measures it", () => {
    // Blake's decision, 11 November 2026: the measured size. The height is the
    // clear 6.7 m to the underside of the coffered ceiling, never the dome's.
    // The note says only what the height is measured to, short enough to sit
    // beside the figure; the dome is a remark of its own, for a footnote.
    expect(TRADES_HALL_ROOM_DIMENSIONS["grand-hall"]).toEqual({
      extents: [{ lengthM: 21.14, widthM: 10.59, heightM: 6.7, note: "to the coffered ceiling" }],
      remark: "The dome rises above part of the hall.",
    });
  });

  it("states no figure in a height's note or remark, so the only height shown is heightM", () => {
    // The dome is never given as the room's height, and a number in either
    // string would be a second height for a surface to print.
    const texts = Object.values(TRADES_HALL_ROOM_DIMENSIONS)
      .flatMap((d) => [...(d?.extents.map((extent) => extent.note) ?? []), d?.remark])
      .filter((text): text is string => text !== undefined);
    expect(texts.length).toBeGreaterThan(0);
    for (const text of texts) expect(text).not.toMatch(/\d/);
  });

  it("keeps the Saloon at the venue's published figures", () => {
    expect(TRADES_HALL_ROOM_DIMENSIONS.saloon).toEqual({ extents: [{ lengthM: 12, widthM: 7, heightM: 5.4 }] });
  });

  it("shows no size for the Reception Room, and keeps the venue's published one on record", () => {
    // The survey traces a smaller, L-shaped room and the planner's own outline
    // agrees with the survey, so no surface shows the published size until
    // the venue confirms one (Blake's decision, 24 November 2026).
    expect(TRADES_HALL_ROOM_DIMENSIONS["reception-room"]).toBeUndefined();
    expect(TRADES_HALL_WITHHELD_ROOM_DIMENSIONS["reception-room"]).toEqual({
      extents: [{ lengthM: 13.4, widthM: 11.2, heightM: 3.2 }],
    });
  });

  it("never holds a room's dimensions as both shown and withheld", () => {
    // A surface reads the shown record only. A room in both would be shown.
    const shown = Object.keys(TRADES_HALL_ROOM_DIMENSIONS);
    for (const slug of Object.keys(TRADES_HALL_WITHHELD_ROOM_DIMENSIONS)) {
      expect(shown, slug).not.toContain(slug);
    }
  });

  it("gives the Robert Adam Room as the two sections the venue publishes, lower first", () => {
    // The venue's rooms page (read 22 November 2026) lists a Lower Section and
    // an Upper Section. The upper figures alone used to stand for the whole
    // room; Blake chose both, 22 November 2026.
    expect(TRADES_HALL_ROOM_DIMENSIONS["robert-adam-room"]).toEqual({
      extents: [
        { section: "Lower", lengthM: 11.2, widthM: 7.6, heightM: 2.8 },
        { section: "Upper", lengthM: 9.7, widthM: 5.6, heightM: 2.18 },
      ],
    });
  });

  it("gives each gallery the published 11.5 by 4 m and no height", () => {
    // The venue's page states a height for the North Gallery only and not what
    // it is measured to, so neither gallery carries one (Blake, 22 November 2026).
    for (const slug of ["north-gallery", "south-gallery"] as const) {
      const gallery = TRADES_HALL_ROOM_DIMENSIONS[slug];
      expect(gallery).toEqual({ extents: [{ lengthM: 11.5, widthM: 4 }] });
      expect(gallery?.extents[0].heightM).toBeUndefined();
    }
  });

  it("names every section of a room published in sections, and none of a room given whole", () => {
    // A surface labels each line of a sectioned room by its section; an
    // unnamed section would print as a second whole-room figure.
    for (const [slug, dimensions] of Object.entries(TRADES_HALL_ROOM_DIMENSIONS)) {
      const sections = dimensions.extents.map((extent) => extent.section);
      if (dimensions.extents.length === 1) {
        expect(sections, slug).toEqual([undefined]);
      } else {
        expect(sections.every((section) => section !== undefined && section.trim() !== ""), slug).toBe(true);
        expect(new Set(sections).size, slug).toBe(sections.length);
      }
    }
  });
});

describe("claim safety", () => {
  it("every public string passes the proposal claim guard", () => {
    const strings = [
      VENUE_TRUTH_PROVENANCE.capacities,
      VENUE_TRUTH_PROVENANCE.pricing,
      TRADES_HALL_WEDDING_PRICING.scope,
      ...TRADES_HALL_WEDDING_PRICING.seasons.flatMap((s) => s.rates.map((r) => r.packageName)),
      ...CAPACITY_FORMATS.flatMap((f) => [f.label, f.description]),
      ...Object.values(TRADES_HALL_PUBLISHED_ROOM_NAMES),
      ...Object.values(TRADES_HALL_ROOM_DIMENSIONS)
        .flatMap((d) => [...(d?.extents.flatMap((extent) => [extent.section, extent.note]) ?? []), d?.remark])
        .filter((text): text is string => text !== undefined),
    ];
    for (const s of strings) {
      expect(findUnsupportedProposalClaim(s), `claim guard tripped on: ${s}`).toBeNull();
    }
  });

  it("provenance names its source, and its date as the house writes one", () => {
    for (const sentence of [VENUE_TRUTH_PROVENANCE.capacities, VENUE_TRUTH_PROVENANCE.pricing]) {
      expect(sentence).toContain("the Trades Hall team, 9 July 2026");
      expect(sentence).not.toMatch(/\d+-\d+-\d+/u);
    }
    // The record keeps its ISO day, and the short label its short month (T-1036).
    expect(VENUE_TRUTH_STATEMENTS.capacities.statedOn).toBe("2026-07-09");
    expect(VENUE_TRUTH_STATEMENTS.pricing.statedOn).toBe("2026-07-09");
    expect(venueTruthStatementLabel(VENUE_TRUTH_STATEMENTS.capacities)).toBe("Published guide · Trades Hall · 9 Jul 2026");
  });

  it("keeps the provenance sentences word for word while writing them from the statements", () => {
    expect(VENUE_TRUTH_PROVENANCE.capacities).toBe(
      "Capacity figures confirmed by the Trades Hall team, 9 July 2026 — a planning guide; final numbers depend on your layout.",
    );
    expect(VENUE_TRUTH_PROVENANCE.pricing).toBe(
      "Room-hire rates provided by the Trades Hall team, 9 July 2026. Catering and services are quoted separately by the events team.",
    );
  });

  // The sentences are written once, as the module loads, so it is loaded again
  // under each clock. West of UTC the 9th has not begun when it begins in UTC,
  // which shows a day written in the reader's zone; in a British summer the
  // 9th begins an hour before UTC's, which shows a day read in it.
  it.each([["America/Los_Angeles", 17], ["Europe/London", 1]] as const)("reads the stated day in UTC for a reader whose clock is in %s", async (zone, hourThere) => {
    vi.stubEnv("TZ", zone);
    vi.resetModules();
    try {
      expect(new Date("2026-07-09T00:00:00Z").getHours()).toBe(hourThere);
      const there = await import("../trades-hall-venue-truth.js");
      expect(there.VENUE_TRUTH_PROVENANCE.capacities).toContain("team, 9 July 2026 —");
      expect(there.VENUE_TRUTH_PROVENANCE.pricing).toContain("team, 9 July 2026.");
      expect(there.venueTruthStatementLabel(there.VENUE_TRUTH_STATEMENTS.capacities)).toContain("9 Jul 2026");
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it("labels a figure with who stated it and when, in plain words", () => {
    expect(venueTruthStatementLabel(VENUE_TRUTH_STATEMENTS.capacities)).toBe("Published guide · Trades Hall · 9 Jul 2026");
    expect(venueTruthStatementLabel(VENUE_TRUTH_STATEMENTS.pricing)).toBe("Published rates · Trades Hall · 9 Jul 2026");
  });

  it("shows a malformed date as written instead of guessing a day", () => {
    expect(venueTruthStatementLabel({ kind: "Published guide", statedBy: "A venue", statedOn: "July 2026" }))
      .toBe("Published guide · A venue · July 2026");
    expect(venueTruthStatementLabel({ kind: "Published guide", statedBy: "A venue", statedOn: "2026-13-45" }))
      .toBe("Published guide · A venue · 2026-13-45");
  });
});

// Blake's decisions of 24 November and 5 December 2026: no surface a client reads gives the Reception Room's size.
describe("a Trades Hall room whose size no client surface gives", () => {
  it("is exactly a room the withheld record lists, read by slug and never by figure", () => {
    expect(isTradesHallRoomSizeWithheld("reception-room")).toBe(true);
    for (const slug of ["saloon", "robert-adam-room", "grand-hall", "north-gallery", "south-gallery", "Reception Room", "constructor", "__proto__", "toString"]) {
      expect(isTradesHallRoomSizeWithheld(slug), slug).toBe(false);
    }
    for (const slug of Object.keys(TRADES_HALL_WITHHELD_ROOM_DIMENSIONS)) expect(isTradesHallRoomSizeWithheld(slug)).toBe(true);
  });
});

