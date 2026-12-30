import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { QUOTE_TOTAL_CHANGED, QUOTE_VAT_NOT_STATED, VAT_TREATMENTS, VENUE_VAT_CHANGED, type ProposalVersionPayload, type VatTreatment, type VenueVat } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { NONE_CARRIED, NOTHING_SAID, NOT_REGISTERED, VAT_ADDED, VAT_INCLUDED } from "../../../../test/quote-with-vat.js";
import {
  VAT_TURNED, agreedQuote, composedQuote, lineStands, oldPricesWords, otherwiseStated, registeredVat, totalLine, totalWords, turnedSince, vatKey, vatNews, vatNotCarried, vatRefusalOf, vatRefusalWords, wholeQuoteTick, wholeQuoteWhy, wholeQuoteWords,
  type ComposedQuote, type VatRefusal, type VenueStands,
} from "../composer-vat.js";
import { draftFromVersion, type ComposerDraft, type QuoteLineDraft } from "../proposals-desk-format.js";

// ---------------------------------------------------------------------------
// VAT in the composer: how a line stands, what the quote comes to, what a save
// says of it, and every sentence about it. The figures are worked by hand.
// ---------------------------------------------------------------------------

const DAY = "2026-12-29";
/** 14:30 in Glasgow on Tuesday 29 December 2026. */
const NOW = Date.parse("2026-12-29T14:30:00.000Z");
const RULE = "44444444-4444-4444-8444-444444444444";

type Registered = Exclude<VenueVat, { basis: "not_registered" }>;
function registered(over: Partial<Registered> = {}): Registered {
  return { basis: "included", number: "GB123456789", usualTreatment: "standard", wholeBookingOccasions: [], ...over };
}
function stands(vat: VenueVat | null, since: string | null = null): VenueStands {
  return { vat, since };
}
const INCLUDED = stands(registered());
const ADDED = stands(registered({ basis: "added" }));

function line(description: string, quantity: number, pounds: string, over: Partial<QuoteLineDraft> = {}): QuoteLineDraft {
  return { description, quantity: String(quantity), pounds, ...over };
}
/** A line as Add from price list makes one, from an entry with its own VAT. */
function listed(vatTreatment: VatTreatment | null, over: Partial<QuoteLineDraft> = {}): QuoteLineDraft {
  return line("Meeting room", 1, "450", { listed: { pricingRuleId: RULE, ruleType: "flat_rate", description: "Meeting room", ...(vatTreatment === null ? {} : { vatTreatment }) }, ...over });
}
function draft(lines: readonly QuoteLineDraft[], over: Partial<ComposerDraft> = {}): ComposerDraft {
  return { message: "", capacityNote: "", lines, ...over };
}
/** A conference: the room exempt by its price, lunch and a technician at 20%. */
const CONFERENCE = draft([listed("exempt"), line("Lunch", 40, "18.50"), line("Technician", 4, "35")]);

function quoted(of: ComposerDraft, venue: VenueStands | "absent", occasion: string | null = "conference", day = DAY): ComposedQuote {
  const read = composedQuote(of, venue, occasion, day);
  if (!read.ok) throw new Error(read.problem);
  return read;
}
const words = (of: ComposerDraft, venue: VenueStands, occasion: string | null = "conference"): string => {
  const { total, rest } = totalWords(quoted(of, venue, occasion));
  return `${total}${rest}`;
};
const version = (quote: ProposalVersionPayload["quote"]): ProposalVersionPayload =>
  ({ schemaVersion: "venviewer.proposal-version.v1", title: "Autumn gala", clientMessage: null, configurationId: null, layoutRevision: null, capacityNote: null, quote });

describe("a line of the composer", () => {
  it("goes by the person, then its price, then the venue's usual, and by the tick over them all", () => {
    const venue = registered({ usualTreatment: "reduced" });
    expect(lineStands(line("Lunch", 1, "1"), false, venue)).toBe("reduced");
    expect(lineStands(listed(null), false, venue)).toBe("reduced");
    expect(lineStands(listed("exempt"), false, venue)).toBe("exempt");
    // Changed by hand, it is still the price's line: its words and its price say nothing of VAT.
    expect(lineStands(listed("exempt", { description: "Meeting room, extended", pounds: "500" }), false, venue)).toBe("exempt");
    expect(lineStands(listed("exempt", { vat: "zero" }), false, venue)).toBe("zero");
    expect(lineStands(listed("exempt", { vat: "zero" }), true, venue)).toBe("standard");
    expect(lineStands(listed("outside"), true, venue)).toBe("outside");
  });
});

describe("everything on the quote at 20%", () => {
  const WEDDINGS = registered({ usualTreatment: "exempt", wholeBookingOccasions: ["wedding"] });

  it("is there only where it does something", () => {
    const plain = draft([line("Lunch", 1, "10"), listed("outside")]);
    expect(wholeQuoteTick(plain, registered(), "dinner")).toEqual({ set: false, namedFor: null, shown: false });
    expect(wholeQuoteTick(CONFERENCE, registered(), "dinner")).toEqual({ set: false, namedFor: null, shown: true });
    expect(wholeQuoteTick({ ...plain, whole: true }, registered(), "dinner")).toEqual({ set: true, namedFor: null, shown: true });
    expect(wholeQuoteTick(plain, registered({ wholeBookingOccasions: ["wedding"] }), "wedding")).toEqual({ set: true, namedFor: "a wedding", shown: true });
    expect(wholeQuoteTick(draft([]), WEDDINGS, "wedding").shown).toBe(false);
  });

  it("is set for an occasion the venue has named, until somebody says otherwise, and says whose doing it is", () => {
    const wedding = draft([listed("exempt"), line("Dinner", 80, "65")]);
    const by = (occasion: string | null, over: Partial<ComposerDraft> = {}): [boolean, string | null] => {
      const tick = wholeQuoteTick({ ...wedding, ...over }, WEDDINGS, occasion);
      return [tick.set, wholeQuoteWhy(tick)];
    };
    expect(by("wedding")).toEqual([true, "Set for a wedding, as in the venue's settings."]);
    expect(by("wedding", { whole: true })).toEqual([true, "Set for a wedding, as in the venue's settings."]);
    expect(by("wedding", { whole: false })).toEqual([false, "Cleared on this quote. The venue's settings set it for a wedding."]);
    // One that is no kind of event goes by the name that the settings have for it.
    expect(wholeQuoteWhy(wholeQuoteTick(wedding, registered({ wholeBookingOccasions: ["other"] }), "other"))).toBe("Set for an event under “Other occasion”, as in the venue's settings.");
    expect(by("conference")).toEqual([false, null]);
    expect(by("conference", { whole: true })).toEqual([true, null]);
    expect(by(null)).toEqual([false, null]);
    expect(wholeQuoteWords(DAY)).toBe("Everything on this quote at 20%");
  });

  // Where the venue has said that everything is at one rate, no line of such
  // an event says another: its hire is not "Exempt from VAT" there. Only what
  // is no part of the sale stays outside it.
  it("leaves no line of such an event with another word, whatever its price, the venue's usual or a person say", () => {
    const every = [...VAT_TREATMENTS.map((own) => line("By hand", 1, "10", { vat: own })), ...VAT_TREATMENTS.map((entry) => listed(entry)), listed(null), line("Dinner", 80, "65")];
    const said = quoted(draft(every), stands(WEDDINGS), "wedding").lines.map((one) => one.vatTreatment);
    expect([...new Set(said)]).toEqual(["standard", "outside"]);
    expect(said.filter((one) => one === "outside")).toHaveLength(2);
    // Cleared, each line has its own back.
    expect(quoted(draft(every, { whole: false }), stands(WEDDINGS), "wedding").lines.map((one) => one.vatTreatment))
      .toEqual([...VAT_TREATMENTS, ...VAT_TREATMENTS, "exempt", "exempt"]);
  });
});

describe("what the quote comes to", () => {
  it("is what the client pays, with its VAT, either way the venue's prices are written", () => {
    expect(quoted(CONFERENCE, INCLUDED)).toMatchObject({ subtotalMinor: 133_000, vatMinor: 14_666, totalMinor: 133_000, vat: { basis: "included", vatMinor: 14_666, totalMinor: 133_000 } });
    expect(quoted(CONFERENCE, ADDED)).toMatchObject({ subtotalMinor: 133_000, vatMinor: 17_600, totalMinor: 150_600, vat: { basis: "added", vatMinor: 17_600, totalMinor: 150_600 } });
    expect(words(CONFERENCE, INCLUDED)).toBe("Comes to £1,330.00, including £146.66 VAT.");
    expect(words(CONFERENCE, ADDED)).toBe("Comes to £1,506.00: £1,330.00 and £176.00 VAT.");
  });

  it("says every line's word and names its price, as a save sends them", () => {
    expect(quoted(CONFERENCE, ADDED).lines).toEqual([
      { description: "Meeting room", quantity: 1, unitAmountMinor: 45_000, pricingRuleId: RULE, vatTreatment: "exempt" },
      { description: "Lunch", quantity: 40, unitAmountMinor: 1_850, vatTreatment: "standard" },
      { description: "Technician", quantity: 4, unitAmountMinor: 3_500, vatTreatment: "standard" },
    ]);
  });

  it("says that there is no VAT only where the venue is registered and no line carries any", () => {
    expect(words(draft([listed("exempt")]), INCLUDED)).toBe("Comes to £450.00, with no VAT.");
    expect(words(draft([listed("exempt")]), ADDED)).toBe("Comes to £450.00, with no VAT.");
    expect(words(CONFERENCE, stands({ basis: "not_registered" }))).toBe("Comes to £1,330.00.");
    expect(words(CONFERENCE, stands(null))).toBe("Comes to £1,330.00.");
  });

  it("sends no word of a line where the venue is not registered, and nothing of VAT where nobody has said, or the API cannot", () => {
    const none = quoted(CONFERENCE, stands({ basis: "not_registered" }));
    expect(none.vat).toEqual({ basis: "not_registered", vatMinor: 0, totalMinor: 133_000 });
    expect(none.lines.some((one) => "vatTreatment" in one)).toBe(false);
    for (const venue of [stands(null), "absent"] as const) {
      const said = quoted(CONFERENCE, venue);
      expect("vat" in said).toBe(false);
      expect(said.lines.some((one) => "vatTreatment" in one)).toBe(false);
      expect(said.totalMinor).toBe(133_000);
    }
    expect([registeredVat(null), registeredVat("absent"), registeredVat(stands(null)), registeredVat(stands({ basis: "not_registered" }))]).toEqual([null, null, null, null]);
  });

  it("takes the rate of the venue's day", () => {
    expect(quoted(draft([line("Lunch", 1, "100")]), ADDED, null, "2011-01-03").vatMinor).toBe(1_750);
  });

  it("waits for a line that is not complete, and says which quote its VAT makes too much", () => {
    expect(composedQuote(draft([line("Lunch", 1, "")]), INCLUDED, null, DAY)).toMatchObject({ ok: false, problem: "Quote line 1 needs a price like 120 or 120.50." });
    const million = draft([line("The whole season", 1, "1000000")]);
    expect(quoted(million, INCLUDED)).toMatchObject({ totalMinor: 100_000_000, vatMinor: 16_666_667 });
    expect(composedQuote(million, ADDED, null, DAY)).toEqual({ ok: false, tooMuch: true, problem: "With its VAT the quote comes to more than £1,000,000, the most one can hold." });
    // Within it before VAT, and past it by a pound with it.
    expect(composedQuote(draft([line("Season", 1, "833334.17")]), ADDED, null, DAY)).toMatchObject({ ok: false, tooMuch: true });
    expect(quoted(draft([line("Season", 1, "833333.33")]), ADDED).totalMinor).toBe(100_000_000);
  });

  // Nothing is missing there: "once every line is complete" would send somebody looking for what is not to be found.
  it("says of a quote that is too much why, with or without its VAT, and of one with something missing that it waits", () => {
    const line500 = line("Season", 1, "500000");
    const says = (of: readonly QuoteLineDraft[], venue: VenueStands): string => totalLine(composedQuote(draft(of), venue, null, DAY), venue);
    for (const venue of [stands(null), stands({ basis: "not_registered" }), INCLUDED, ADDED]) {
      expect(says([line("Season", 1, "600000"), line500], venue)).toBe("The quote comes to more than £1,000,000, the most one can hold.");
      expect(says([line500, line("Season", 1, "1000000.01")], venue)).toBe("Quote line 2 can be priced at most £1,000,000 each.");
      expect(says([line("Season", 3, "400000")], venue)).toBe("Quote line 1 comes to more than £1,000,000, the most one line can hold.");
      expect(says([line500, line("", 1, "600000")], venue)).toBe("Comes to a total once every line is complete.");
      expect(says([line500, line("Season", 1, "")], venue)).toBe("Comes to a total once every line is complete.");
    }
    expect(says([line500, line500], ADDED)).toBe("With its VAT the quote comes to more than £1,000,000, the most one can hold.");
    expect(says([line500], ADDED)).toBe("Comes to £600,000.00: £500,000.00 and £100,000.00 VAT.");
    expect(says([line500], stands(null))).toBe("Comes to £500,000.00. VAT is not stated.");
  });

  it("is nought for a quote of nothing, and holds a hundred lines", () => {
    expect(quoted(draft([]), ADDED)).toEqual({ ok: true, lines: [], subtotalMinor: 0, vatMinor: 0, totalMinor: 0 });
    expect(words(draft([line("Lectern", 1, "0")]), ADDED)).toBe("Comes to £0.00, with no VAT.");
    // A hundred lines of £10.13 with £2.03 VAT each: the lines' VAT added up, not a fifth of the total (£202.60).
    expect(quoted(draft(Array.from({ length: 100 }, () => line("Place", 1, "10.13"))), ADDED)).toMatchObject({ vatMinor: 20_300, totalMinor: 121_600 });
  });

  // The client reads such a line with its VAT in it, and could not get there from the hourly price.
  it("says of an hourly price in a line's words that it is before VAT, exactly where VAT comes on top of it", () => {
    const hours = line("Sound engineer", 1, "120", { quantity: "2.5", listed: { pricingRuleId: RULE, ruleType: "per_hour", description: "Sound engineer" } });
    const says = (of: ComposerDraft, venue: VenueStands): string | undefined => quoted(of, venue).lines[0]?.description;
    expect(says(draft([hours]), INCLUDED)).toBe("Sound engineer (2.5 hours at £120 an hour)");
    expect(says(draft([hours]), ADDED)).toBe("Sound engineer (2.5 hours at £120 an hour before VAT)");
    expect(says(draft([{ ...hours, vat: "exempt" }]), ADDED)).toBe("Sound engineer (2.5 hours at £120 an hour)");
    // One charge for the time names no entry, and still stands as its price does.
    const exempt = draft([line("Porter", 1, "20", { quantity: "1.5", listed: { pricingRuleId: RULE, ruleType: "per_hour", description: "Porter", vatTreatment: "exempt" } })]);
    expect(quoted(exempt, ADDED).lines).toEqual([{ description: "Porter (1.5 hours at £20 an hour)", quantity: 1, unitAmountMinor: 3_000, vatTreatment: "exempt" }]);
    // Carried over from a version written the other way.
    expect(says(draft([line("Sound engineer (2.5 hours at £120 an hour before VAT)", 1, "300")]), INCLUDED)).toBe("Sound engineer (2.5 hours at £120 an hour)");
    expect(says(draft([line("Sound engineer (2.5 hours at £120 an hour)", 1, "300")]), ADDED)).toBe("Sound engineer (2.5 hours at £120 an hour before VAT)");
  });

  it("leaves what somebody wrote of an hourly price as they wrote it while the venue has not said how its prices stand", () => {
    const byHand = line("Sound engineer (2.5 hours at £120 an hour before VAT)", 1, "300");
    for (const venue of [stands(null), "absent"] as const) {
      expect(quoted(draft([byHand]), venue).lines[0]?.description).toBe("Sound engineer (2.5 hours at £120 an hour before VAT)");
      expect(quoted(draft([line("Sound engineer (2.5 hours at £120 an hour)", 1, "300")]), venue).lines[0]?.description).toBe("Sound engineer (2.5 hours at £120 an hour)");
    }
    // Where there is no VAT at all, none is still to come.
    expect(quoted(draft([byHand]), stands({ basis: "not_registered" })).lines[0]?.description).toBe("Sound engineer (2.5 hours at £120 an hour)");
  });
});

/** A thousand quotes made up from one seed. The test of the shared sum makes
 *  the same, and holds what they come to against the same print. */
function madeUpQuotes(): readonly { readonly basis: "included" | "added"; readonly lines: readonly { readonly quantity: number; readonly unitMinor: number; readonly treatment: VatTreatment }[] }[] {
  let seed = 20_261_229;
  const pick = (below: number): number => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % below;
  };
  return Array.from({ length: 1000 }, () => ({
    basis: pick(2) === 0 ? "included" as const : "added" as const,
    lines: Array.from({ length: 1 + pick(12) }, () => ({ quantity: 1 + pick(300), unitMinor: pick(20_001), treatment: VAT_TREATMENTS[pick(5)] ?? "standard" })),
  }));
}

it("has a page work out a thousand made-up quotes to the penny as the server does", () => {
  const read = madeUpQuotes().map(({ basis, lines }) => {
    const typed = draft(lines.map(({ quantity, unitMinor, treatment }) => line("Line", quantity, (unitMinor / 100).toFixed(2), { vat: treatment })));
    const { vatMinor, totalMinor } = quoted(typed, stands(registered({ basis })), null);
    return `${String(vatMinor)}:${String(totalMinor)}`;
  });
  expect(read).toHaveLength(1000);
  expect(createHash("sha256").update(read.join()).digest("hex")).toBe("40b9129ca81a6c4a9ff5627c529539e5e1487a0d3a8f1cf0f0328fbc2e80cf7d");
});

describe("a save refused for its VAT", () => {
  const SINCE = "2026-12-29T14:05:00.000Z";
  const refused = (code: string, details: unknown): ApiError => new ApiError(409, "Refused.", code, details);
  const answer = (vat: VenueVat | null, vatMinor: number | null = null, totalMinor: number | null = null): unknown => ({ vat, since: SINCE, vatMinor, totalMinor });
  const reads = (code: string, details: unknown, sent: ComposedQuote): VatRefusal => {
    const read = vatRefusalOf(refused(code, details), sent, CONFERENCE);
    if (read === null) throw new Error("not read");
    return read;
  };

  it("is read from the API's own answer, and from no other refusal", () => {
    const sent = quoted(CONFERENCE, INCLUDED);
    expect(vatRefusalOf(refused(VENUE_VAT_CHANGED, answer(ADDED.vat)), sent, CONFERENCE)).toEqual({
      kind: "venue", stands: { vat: ADDED.vat, since: SINCE }, of: vatKey(CONFERENCE), had: { vatMinor: 14_666, totalMinor: 133_000 }, now: null,
    });
    expect(vatRefusalOf(refused(QUOTE_VAT_NOT_STATED, answer(ADDED.vat)), sent, CONFERENCE)).toMatchObject({ kind: "venue" });
    expect(vatRefusalOf(refused(QUOTE_TOTAL_CHANGED, answer(INCLUDED.vat, 14_667, 133_000)), sent, CONFERENCE)).toMatchObject({ kind: "total", now: { vatMinor: 14_667, totalMinor: 133_000 } });
    for (const other of [refused("VERSION_CHANGED", answer(ADDED.vat)), refused(VENUE_VAT_CHANGED, undefined), refused(VENUE_VAT_CHANGED, { vat: "added" }), new Error("offline")]) {
      expect(vatRefusalOf(other, sent, CONFERENCE)).toBeNull();
    }
  });

  it("belongs to the lines and the tick it was said of", () => {
    const key = vatKey(CONFERENCE);
    expect(vatKey({ ...CONFERENCE, message: "Hello" })).toBe(key);
    for (const other of [{ ...CONFERENCE, whole: true }, { ...CONFERENCE, lines: CONFERENCE.lines.slice(1) }, { ...CONFERENCE, lines: CONFERENCE.lines.map((one) => ({ ...one, vat: "zero" as const })) }]) {
      expect(vatKey(other)).not.toBe(key);
    }
  });

  const says = (vat: VenueVat | null, before: VenueStands, of: ComposerDraft = CONFERENCE): string => {
    const refusal = reads(VENUE_VAT_CHANGED, answer(vat), quoted(of, before));
    return vatRefusalWords(refusal, quoted(of, refusal.stands), NOW);
  };

  it("says how the venue's prices stand now, since when, and what the quote comes to by that", () => {
    expect(says(ADDED.vat, INCLUDED)).toBe("The venue's prices are before VAT since 14:05, so this quote comes to £1,506.00 instead of £1,330.00. Nothing is saved yet. Save again if that is right.");
    expect(says(INCLUDED.vat, ADDED)).toBe("The venue's prices include VAT since 14:05, so this quote comes to £1,330.00 instead of £1,506.00. Nothing is saved yet. Save again if that is right.");
    expect(says({ basis: "not_registered" }, ADDED)).toBe("The venue is not registered for VAT since 14:05, so this quote comes to £1,330.00 instead of £1,506.00. Nothing is saved yet. Save again if that is right.");
    expect(says(null, INCLUDED)).toBe("The venue says nothing of VAT since 14:05. This quote still comes to £1,330.00. Nothing is saved yet. Save again if that is right.");
    expect(vatRefusalWords({ ...reads(VENUE_VAT_CHANGED, answer(ADDED.vat), quoted(CONFERENCE, INCLUDED)), stands: ADDED }, quoted(CONFERENCE, ADDED), NOW))
      .toMatch(/^The venue's prices are before VAT now, so /u);
  });

  // Its prices include none, and there is none to come on top.
  it.each(["exempt", "zero", "outside"] as const)("never says that prices include VAT, or are before it, where the venue's usual is %s", (usualTreatment) => {
    for (const [now, before] of [["included", "added"], ["added", "included"]] as const) {
      const [to, from] = [registered({ basis: now, usualTreatment }), stands(registered({ basis: before, usualTreatment }))];
      const of = draft([line("Hire", 1, "900"), line("Lunch", 40, "18.50", { vat: "standard" })]);
      const said = [says(to, from, of), VAT_TURNED, vatNews(version(from.vat?.basis === "added" ? VAT_ADDED : VAT_INCLUDED), quoted(of, stands(to)), false) ?? ""];
      for (const one of said) expect(one).not.toMatch(/include VAT|before VAT/u);
      expect(said[0]).toMatch(/^How the venue's prices stand with VAT was changed, so this quote comes to £1,[67]\d\d\.00 instead of £1,[67]\d\d\.00\. Nothing is saved yet\./u);
      expect(says(to, from, draft([line("Hire", 1, "900")])))
        .toBe("How the venue's prices stand with VAT was changed. This quote still comes to £900.00. Nothing is saved yet. Save again if that is right.");
    }
  });

  it("says another total outright, and takes the API's figures for the next press", () => {
    const page = quoted(CONFERENCE, ADDED);
    const refusal = reads(QUOTE_TOTAL_CHANGED, answer(ADDED.vat, 15_400, 148_400), page);
    const agreed = agreedQuote(page, refusal);
    expect(agreed).toMatchObject({ vatMinor: 15_400, totalMinor: 148_400, vat: { basis: "added", vatMinor: 15_400, totalMinor: 148_400 }, lines: page.lines });
    expect(vatRefusalWords(refusal, agreed.ok ? agreed : page, NOW)).toBe("The quote comes to £1,484.00, not £1,506.00 as this page had it. Nothing is saved yet. Save again to take £1,484.00.");
    // Only what of it is VAT differs.
    const inside = quoted(CONFERENCE, INCLUDED);
    const share = reads(QUOTE_TOTAL_CHANGED, answer(INCLUDED.vat, 12_727, 133_000), inside);
    const shared = agreedQuote(inside, share);
    expect(vatRefusalWords(share, shared.ok ? shared : inside, NOW)).toBe("£127.27 of the quote is VAT, not £146.66 as this page had it. Nothing is saved yet. Save again to take that.");
  });

  it("is told from a turn that changes nothing on this quote", () => {
    const turned = (from: VenueStands | "absent" | null, to: VenueStands | "absent" | null, of: ComposerDraft = CONFERENCE): boolean => turnedSince(from, to, of, "conference", DAY);
    expect(turned(INCLUDED, ADDED)).toBe(true);
    expect(turned(stands(null), INCLUDED)).toBe(true);
    expect(turned(INCLUDED, stands(registered({ usualTreatment: "exempt" })))).toBe(true);
    expect(turned(INCLUDED, stands(registered({ wholeBookingOccasions: ["conference"] })))).toBe(true);
    // Another number, another occasion, or a usual that no line of this one goes by.
    expect(turned(INCLUDED, stands(registered({ number: "GB987654321", wholeBookingOccasions: ["wedding"] })))).toBe(false);
    expect(turned(INCLUDED, stands(registered({ usualTreatment: "exempt" })), draft([listed("exempt")]))).toBe(false);
    for (const [from, to] of [[null, ADDED], [INCLUDED, null], ["absent", ADDED], [INCLUDED, "absent"], [INCLUDED, INCLUDED]] as const) expect(turned(from, to)).toBe(false);
  });

  it("puts the API's figures into no quote they were not worked out for", () => {
    const page = quoted(CONFERENCE, ADDED);
    expect(agreedQuote(page, null)).toBe(page);
    expect(agreedQuote(page, reads(VENUE_VAT_CHANGED, answer(ADDED.vat), page))).toBe(page);
    expect(agreedQuote(page, reads(QUOTE_TOTAL_CHANGED, answer(INCLUDED.vat, 1, 2), page))).toBe(page);
  });
});

describe("a version begun from one before", () => {
  const same = (quote: NonNullable<ProposalVersionPayload["quote"]>): ComposerDraft =>
    draft(quote.lineItems.map((item) => line(item.description, item.quantity, String(item.unitAmountMinor / 100), item.vat === undefined ? {} : { vat: item.vat.treatment })));

  it("says what its VAT changes of the quote though nobody typed it", () => {
    const news = (before: NonNullable<ProposalVersionPayload["quote"]>, venue: VenueStands, sameLines = true): string | null => vatNews(version(before), quoted(same(before), venue), sameLines);
    expect(news(NOTHING_SAID, ADDED)).toBe("This version changes the quote from £9,650.00 to £11,580.00: VAT is stated for the first time.");
    expect(news(NOTHING_SAID, INCLUDED)).toBe("VAT is stated for the first time.");
    expect(news(NOT_REGISTERED, INCLUDED)).toBe("VAT is stated for the first time.");
    expect(news(VAT_INCLUDED, ADDED)).toBe("This version changes the quote from £1,330.00 to £1,506.00: how the venue's prices stand with VAT has changed.");
    // With other lines too, the figures are the change's own (draftChanges).
    expect(news(VAT_INCLUDED, ADDED, false)).toBe("How the venue's prices stand with VAT has changed.");
    for (const [before, venue] of [[VAT_INCLUDED, INCLUDED], [VAT_ADDED, ADDED], [NONE_CARRIED, INCLUDED], [NOTHING_SAID, stands(null)], [NOTHING_SAID, stands({ basis: "not_registered" })], [VAT_ADDED, stands(null)]] as const) {
      expect(news(before, venue)).toBeNull();
    }
    expect(vatNews(null, quoted(CONFERENCE, ADDED), true)).toBeNull();
    expect(vatNews(version(null), quoted(CONFERENCE, ADDED), true)).toBeNull();
  });

  // Taken as they stand, such prices are charged a fifth too much, or may be.
  it("says what to do about prices that VAT now comes on top of, for as long as one stands as it did", () => {
    const MAY = "If a price already has VAT in it, write it without.";
    const HAD = "Its prices had VAT in them: write them without, or it is charged twice.";
    const priced = (before: NonNullable<ProposalVersionPayload["quote"]>, pounds: readonly (string | null)[] = []): ComposerDraft => {
      const started = draftFromVersion(version(before));
      return { ...started, lines: started.lines.map((one, index) => ({ ...one, pounds: pounds[index] ?? one.pounds })) };
    };
    const says = (before: NonNullable<ProposalVersionPayload["quote"]>, of: ComposerDraft, venue: VenueStands | "absent" | null = ADDED): string | null => oldPricesWords(version(before), of, venue, "conference");
    for (const before of [NOTHING_SAID, NOT_REGISTERED]) expect(says(before, priced(before))).toBe(MAY);
    expect(says(VAT_INCLUDED, priced(VAT_INCLUDED))).toBe(HAD);
    // One price written without its VAT: the other still stands as it did. Then neither does.
    expect(says(NOTHING_SAID, priced(NOTHING_SAID, ["2083.33"]))).toBe(MAY);
    expect(says(NOTHING_SAID, priced(NOTHING_SAID, ["2083.33", "54.17"]))).toBeNull();
    expect(says(VAT_INCLUDED, priced(VAT_INCLUDED, [null, "15.42"]))).toBe(HAD);
    // The exempt room had none in its price: not where it has none on top, nor where everything is put at 20% now.
    const rewritten = priced(VAT_INCLUDED, [null, "15.42", "29.17"]);
    for (const whole of [false, true]) expect(says(VAT_INCLUDED, { ...rewritten, whole })).toBeNull();
    // It goes by the line, whatever is written of it, and wherever it stands now: £18.50 for another line is a new price.
    const [room, lunch, technician] = priced(VAT_INCLUDED, [null, "15.42", "18.50"]).lines;
    if (room === undefined || lunch === undefined || technician === undefined) throw new Error("Three lines");
    expect(says(VAT_INCLUDED, draft([technician, room, lunch, line("Flowers", 1, "35")]))).toBeNull();
    expect(says(VAT_INCLUDED, draft([{ ...technician, description: "Two technicians", quantity: "2", pounds: "35.00" }]))).toBe(HAD);
    // Not while a price is being typed over, nor of a line that VAT does not come on top of.
    expect(says(NOTHING_SAID, priced(NOTHING_SAID, ["", "54.17"]))).toBeNull();
    const outside = priced(NOTHING_SAID);
    expect(says(NOTHING_SAID, { ...outside, lines: outside.lines.map((one) => ({ ...one, vat: "exempt" as const })) })).toBeNull();
    // Where VAT does not come on top, or came on top of them already, there is nothing to do.
    for (const venue of [INCLUDED, stands(null), stands({ basis: "not_registered" }), "absent", null] as const) expect(says(NOTHING_SAID, priced(NOTHING_SAID), venue)).toBeNull();
    expect(says(VAT_ADDED, priced(VAT_ADDED))).toBeNull();
    expect(oldPricesWords(null, CONFERENCE, ADDED, null)).toBeNull();
    expect(oldPricesWords(version(null), CONFERENCE, ADDED, null)).toBeNull();
  });

  it("says that the rate has changed, and does not call a line's own word a rate", () => {
    const before = quoted(same(VAT_ADDED), ADDED, null, "2011-01-03");
    expect(vatNews(version(VAT_ADDED), before, true)).toBe("This version changes the quote from £1,506.00 to £1,484.00: the rate of VAT has changed.");
    expect(vatNews(version(VAT_ADDED), before, false)).toBeNull();
    const byHand = quoted(draft(same(VAT_ADDED).lines.map((one) => ({ ...one, vat: "exempt" as const }))), ADDED);
    expect(otherwiseStated(version(VAT_ADDED), byHand)).toBe(true);
    expect(vatNews(version(VAT_ADDED), byHand, true)).toBeNull();
    expect(otherwiseStated(version(VAT_ADDED), quoted(same(VAT_ADDED), ADDED))).toBe(false);
    // One that says nothing has no word a line could stand otherwise than.
    expect(otherwiseStated(version(NOTHING_SAID), quoted(same(NOTHING_SAID), ADDED))).toBe(false);
  });

  it("says what is left out where the new one says nothing of VAT", () => {
    expect(vatNotCarried(version(VAT_ADDED))).toEqual({ dropped: "the VAT of £176 on top of the lines (now left out)", sentence: "The VAT of £176 on top of its lines is not carried over, so the total is so much less." });
    for (const quote of [NOTHING_SAID, NOT_REGISTERED, null]) expect(vatNotCarried(version(quote))).toBeNull();
  });
});
