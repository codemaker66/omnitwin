import { describe, expect, it } from "vitest";
import { ENQUIRY_OCCASION_KEYS, VAT_TREATMENTS, type PricingAdviceItem, type VatTreatment } from "@omnitwin/types";
import type { PricingRule } from "../../../../api/pricing.js";
import type { DeskRule } from "../../../../api/pricing-desk.js";
import { basisHint, draftOf as draftOfDetails, savingDoes, vatFacts, WRITTEN_AS } from "../../billing-details/billing-details-form.js";
import { priceEntry } from "../../proposals/price-list-format.js";
import { changeOf, consequenceWords, draftChanged, draftFromAdvice, draftOf, EMPTY_DRAFT, isThere, mayStillLand, putThereByOwn, readDraft, seenOf, type RateDraft } from "../pricing-desk-format.js";
import { besideWords, rateFieldWords, rateNotSavedWords, shownChanges, withSavedRate } from "../pricing-unsaved.js";
import {
  addedToQuoteWords, choiceHint, choiceWords, composerVatWords, listVatOf, listVatWords, ownVatWords, priceVatMark, saysOtherwise, vatChangeWords, vatMark, wholeBookingWords, wholeBookingsWords,
  type ListVat,
} from "../rate-vat.js";

// ---------------------------------------------------------------------------
// The VAT of a rate, in words, and in every place that compares two rates.
// ---------------------------------------------------------------------------

const DAY = "2027-03-01";
const USUAL: ListVat = { basis: "included", usualTreatment: "standard", day: DAY };
const KEPT = "New quotes take this VAT with the price. Quotes already saved do not change.";
const ADDED = "Any VAT is added to the quote.";
const HALL = "aaaaaaaa-0000-4000-8000-000000000001";

function rule(overrides: Partial<DeskRule> = {}): DeskRule {
  return {
    id: "bbbbbbbb-0000-4000-8000-000000000001", venueId: "v1", spaceId: HALL, name: "Grand Hall, evening",
    type: "flat_rate", amount: "2800.00", currency: "GBP", minHours: null, minGuests: null, tiers: null,
    dayOfWeekModifiers: null, seasonalModifiers: null, appliesFrom: "19:00:00", appliesUntil: "00:30:00",
    isActive: true, validFrom: null, validTo: null, vatTreatment: null, createdAt: "2026-01-05T10:00:00.000Z", updatedAt: "2026-01-05T10:00:00.000Z",
    deletedAt: null, history: [], ...overrides,
  };
}
function body(draft: RateDraft, asks = true) {
  const reading = readDraft(draft, asks);
  if (!reading.ok) throw new Error(reading.problem);
  return reading.body;
}

describe("the VAT of a rate, in words", () => {
  it("is said of a list only where the venue is registered, and has said so", () => {
    expect(listVatOf({ basis: "included", usualTreatment: "standard" }, DAY)).toEqual(USUAL);
    for (const vat of [null, undefined, { basis: "not_registered" }] as const) expect(listVatOf(vat, DAY)).toBeNull();
  });

  it("is told from how the venue stands now by anything the list goes by, and by nothing else", () => {
    const now = { basis: "added", number: "GB123456789", usualTreatment: "standard", wholeBookingOccasions: ["wedding", "gala"] } as const;
    const list = { basis: "added", usualTreatment: "standard", wholeBookingOccasions: ["gala", "wedding"] } as const;
    expect(saysOtherwise({ ...list, wholeBookingOccasions: [...list.wholeBookingOccasions] }, { ...now, wholeBookingOccasions: [...now.wholeBookingOccasions] })).toBe(false);
    for (const other of [{ ...list, basis: "included" as const }, { ...list, usualTreatment: "exempt" as const }, { ...list, wholeBookingOccasions: ["wedding"] }, { basis: "not_registered" as const }, null]) {
      expect(saysOtherwise(other === null || other.basis === "not_registered" ? other : { ...other, wholeBookingOccasions: [...other.wholeBookingOccasions] }, { ...now, wholeBookingOccasions: [...now.wholeBookingOccasions] })).toBe(true);
    }
    expect(saysOtherwise(null, null)).toBe(false);
    expect(saysOtherwise({ basis: "not_registered" }, { basis: "not_registered" })).toBe(false);
    // An API that says nothing of VAT is not heard to say otherwise.
    expect(saysOtherwise(undefined, { basis: "not_registered" })).toBe(false);
  });

  it("names the usual at the head of the list, and where that has no VAT in it says neither that prices include any nor that they are before it", () => {
    const says = (basis: ListVat["basis"]): readonly string[] => VAT_TREATMENTS.map((usualTreatment) => listVatWords({ ...USUAL, basis, usualTreatment }));
    const without = ["Prices are at 0% VAT unless one says otherwise.", "Prices are exempt from VAT unless one says otherwise.", "Prices are outside VAT unless one says otherwise."];
    expect(says("included")).toEqual(["Prices include VAT, 20% unless a price says otherwise.", "Prices include VAT, 5% unless a price says otherwise.", ...without]);
    expect(says("added")).toEqual(["Prices are before VAT, 20% unless a price says otherwise.", "Prices are before VAT, 5% unless a price says otherwise.", ...without]);
    expect(listVatWords({ ...USUAL, day: "2010-06-05" })).toBe("Prices include VAT, 17.5% unless a price says otherwise.");
  });

  it("says over the composer's prices what the list says, and of an event with everything at one rate how they are written and that rate", () => {
    const exempt: ListVat = { ...USUAL, basis: "added", usualTreatment: "exempt" };
    expect(composerVatWords(exempt, null)).toEqual([listVatWords(exempt)]);
    expect(composerVatWords(exempt, "For a wedding everything is at 20% VAT.")).toEqual(["Prices are before VAT.", "For a wedding everything is at 20% VAT.", ADDED]);
  });

  it("says what a quote makes of a price before VAT wherever it says that prices are, and nowhere else", () => {
    for (const basis of ["included", "added"] as const) for (const usualTreatment of VAT_TREATMENTS) for (const whole of [null, "For a wedding everything is at 20% VAT."]) {
      const words = composerVatWords({ ...USUAL, basis, usualTreatment }, whole);
      expect([words, words.at(-1) === ADDED]).toEqual([words, words[0]?.startsWith("Prices are before VAT")]);
    }
  });

  // A quote carries VAT, so none of the three places where a price is said to be before VAT may say that it does not.
  it("says the same of a quote in Venue settings, on the price list and in the composer, and nowhere that a quote is without its VAT", () => {
    for (const basis of ["included", "added"] as const) for (const usualTreatment of VAT_TREATMENTS) for (const wholeBookingOccasions of [[], ["wedding"]]) {
      const [vat, before] = [{ ...USUAL, basis, usualTreatment, wholeBookingOccasions }, basis === "added"];
      const details = {
        legalName: null, billingAddress: null, companyNumber: null, billContact: null, revision: 1, updatedAt: null, updatedBy: null,
        vat: { basis, usualTreatment, wholeBookingOccasions, number: "GB123456789" },
      };
      const none = { ...details, vat: null, revision: 0 };
      const settings = [WRITTEN_AS[basis], basisHint(basis, DAY), ...vatFacts(details, DAY).map(({ words }) => words), ...savingDoes(draftOfDetails(details), none, DAY)];
      const list = [listVatWords(vat), addedToQuoteWords(vat), wholeBookingsWords(vat), ...vatChangeWords("", "reduced", false, vat)];
      const composer = composerVatWords(vat, wholeBookingWords("wedding", vat, DAY));
      const of = [basis, usualTreatment, wholeBookingOccasions.length];
      for (const words of [settings, list, composer]) expect([of, words.join(" ")]).toEqual([of, expect.not.stringMatching(/no VAT to a quote|\byet\b|do not show VAT|figure that the client/u)]);
      // Each says it wherever it says that prices are before VAT, and only there.
      expect([of, settings.some((words) => words.includes("any VAT is added to the quote"))]).toEqual([of, before]);
      expect([of, list.includes(ADDED)]).toEqual([of, listVatWords(vat).startsWith("Prices are before VAT")]);
      expect([of, composer.includes(ADDED)]).toEqual([of, composer[0]?.startsWith("Prices are before VAT")]);
    }
  });

  // The head of such a list says neither "include" nor "before", so a price with VAT says it, or nobody could tell whether that 20% is in the figure.
  it("says beside a price that has VAT whether that is in it, where the usual has none, and nowhere else", () => {
    const beside = (over: Partial<ListVat>): readonly string[] => VAT_TREATMENTS.map((treatment) => priceVatMark(treatment, { ...USUAL, ...over }));
    const short = ["0% VAT", "Exempt from VAT", "Outside VAT"];
    for (const usualTreatment of ["zero", "exempt", "outside"] as const) {
      expect([usualTreatment, beside({ basis: "included", usualTreatment })]).toEqual([usualTreatment, ["20% VAT, included", "5% VAT, included", ...short]]);
      expect([usualTreatment, beside({ basis: "added", usualTreatment })]).toEqual([usualTreatment, ["20% VAT, not in this price", "5% VAT, not in this price", ...short]]);
    }
    for (const basis of ["included", "added"] as const) for (const usualTreatment of ["standard", "reduced"] as const) {
      expect([basis, usualTreatment, beside({ basis, usualTreatment })]).toEqual([basis, usualTreatment, ["20% VAT", "5% VAT", ...short]]);
    }
    // In the rate's form and in its panel, by the same function.
    const kept = "Kept with this rate, also when the venue's usual VAT changes.";
    const exempt: ListVat = { ...USUAL, basis: "added", usualTreatment: "exempt" };
    expect(choiceHint("standard", exempt)).toBe(`20% VAT, not in this price. ${kept}`);
    expect(choiceHint("reduced", { ...exempt, basis: "included" })).toBe(`5% VAT, included. ${kept}`);
    expect([choiceHint("zero", exempt), choiceHint("", exempt)]).toEqual([kept, "Follows the venue's usual VAT, also when that changes."]);
    expect([ownVatWords("standard", exempt), ownVatWords("standard", USUAL)]).toEqual([`20% VAT, not in this price. ${kept}`, `20% VAT. ${kept}`]);
  });

  it("names each of the five beside a price, in the form and in a sentence", () => {
    expect(VAT_TREATMENTS.map((treatment) => vatMark(treatment, DAY))).toEqual(["20% VAT", "5% VAT", "0% VAT", "Exempt from VAT", "Outside VAT"]);
    expect(VAT_TREATMENTS.map((treatment) => choiceWords(treatment, USUAL))).toEqual(["20%", "5%", "0%", "Exempt", "Outside VAT"]);
    expect(VAT_TREATMENTS.map((usualTreatment) => choiceWords("", { ...USUAL, usualTreatment })))
      .toEqual(["as usual (20%)", "as usual (5%)", "as usual (0%)", "as usual (Exempt)", "as usual (Outside VAT)"]);
  });

  it("tells a rate that goes with the usual from one that was given the same VAT by its name", () => {
    expect(choiceHint("", USUAL)).toBe("Follows the venue's usual VAT, also when that changes.");
    expect(choiceHint("standard", USUAL)).toBe("Kept with this rate, also when the venue's usual VAT changes.");
    expect(vatChangeWords("", "standard", false, USUAL)).toEqual(["VAT: as usual (20%) becomes 20%.", KEPT]);
    expect(vatChangeWords("exempt", "", false, USUAL)).toEqual(["VAT: Exempt becomes as usual (20%).", KEPT]);
    expect(vatChangeWords("", "exempt", true, USUAL)).toEqual([KEPT]);
    for (const same of ["", "exempt"] as const) expect(vatChangeWords(same, same, same === "", USUAL)).toEqual([]);
  });
});

describe("the occasions for which everything is at one rate, in words", () => {
  const named = (...wholeBookingOccasions: readonly string[]): ListVat => ({ ...USUAL, usualTreatment: "exempt", wholeBookingOccasions: [...wholeBookingOccasions] });

  it("are said together, one, two and all that there are, and not at all where the venue has named none", () => {
    expect(wholeBookingsWords(named("wedding"))).toBe("For weddings everything is at 20% VAT.");
    expect(wholeBookingsWords(named("dinner", "wedding"))).toBe("For weddings and dinners everything is at 20% VAT.");
    expect(wholeBookingsWords(named("concert"))).toBe("For concerts and performances everything is at 20% VAT.");
    expect(wholeBookingsWords(named(...ENQUIRY_OCCASION_KEYS))).toBe("For weddings, dinners, conferences, drinks receptions, corporate events, ceremonies, concerts, performances, private celebrations and events under “Other occasion” everything is at 20% VAT.");
    // Every occasion that can be named has its words: none is left out of the sentence.
    for (const key of ENQUIRY_OCCASION_KEYS) expect([key, wholeBookingsWords(named(key))]).toEqual([key, expect.stringMatching(/^For .+ everything is at 20% VAT\.$/u)]);
    for (const none of [USUAL, named(), named("regatta")]) expect(wholeBookingsWords(none)).toBeNull();
  });

  it("are said of one event with its own article, at the rate of its own day", () => {
    const all = named(...ENQUIRY_OCCASION_KEYS);
    expect(ENQUIRY_OCCASION_KEYS.map((key) => wholeBookingWords(key, all, DAY)?.replace(" everything is at 20% VAT.", ""))).toEqual([
      "For a wedding", "For a dinner", "For a conference", "For a drinks reception", "For a corporate event", "For a ceremony",
      "For a concert or performance", "For a private celebration", "For an event under “Other occasion”",
    ]);
    expect(wholeBookingWords("wedding", named("wedding"), "2010-06-05")).toBe("For a wedding everything is at 17.5% VAT.");
    // Nobody has said it, the venue has not named it, or it is in somebody's own words.
    for (const [occasion, vat] of [[null, all], ["dinner", named("wedding")], ["wedding", USUAL], ["my sister's wedding", all]] as const) {
      expect([occasion, wholeBookingWords(occasion, vat, DAY)]).toEqual([occasion, null]);
    }
  });

  it("are said before a save that gives a rate another VAT, and only then", () => {
    const vat: ListVat = { ...USUAL, wholeBookingOccasions: ["wedding"] };
    expect(vatChangeWords("", "exempt", false, vat)).toEqual(["VAT: as usual (20%) becomes Exempt.", "For weddings everything is at 20% VAT.", KEPT]);
    expect(vatChangeWords("", "exempt", true, vat)).toEqual(["For weddings everything is at 20% VAT.", KEPT]);
    expect(vatChangeWords("exempt", "exempt", false, vat)).toEqual([]);
  });
});

describe("the VAT of a rate, where two rates are compared", () => {
  const exempt = rule({ vatTreatment: "exempt" });

  it("is held by the form, and sent only where the form asks for it", () => {
    expect([draftOf(rule()).vatTreatment, draftOf(exempt).vatTreatment, draftOf(rule({ vatTreatment: undefined })).vatTreatment, EMPTY_DRAFT.vatTreatment]).toEqual(["", "exempt", "", ""]);
    expect(body(draftOf(exempt))).toMatchObject({ vatTreatment: "exempt" });
    expect(body(draftOf(rule()))).toMatchObject({ vatTreatment: null });
    expect(body(draftOf(exempt), false)).not.toHaveProperty("vatTreatment");
  });

  it("is a change of its own, back to the usual too, and is not one where nobody touched it", () => {
    const change = (from: DeskRule, vatTreatment: VatTreatment | "", asks = true) => {
      const draft = { ...draftOf(from), vatTreatment };
      return changeOf(draftOf(from), body(draft, asks), draft);
    };
    expect(change(rule(), "zero")).toEqual({ vatTreatment: "zero" });
    expect(change(rule(), "standard")).toEqual({ vatTreatment: "standard" });
    expect(change(exempt, "")).toEqual({ vatTreatment: null });
    expect(change(exempt, "exempt")).toEqual({});
    expect(change(exempt, "zero", false)).toEqual({});
    expect(draftChanged(draftOf(rule()), draftOf(exempt))).toBe(true);
  });

  it("is in what was seen of the rate, and in whose earlier save it was", () => {
    expect(seenOf(exempt, { vatTreatment: null })).toEqual({ vatTreatment: "exempt" });
    expect(seenOf(rule({ vatTreatment: undefined }), { vatTreatment: "zero" })).toEqual({ vatTreatment: null });
    expect(seenOf(exempt, { amount: 2900 })).toEqual({ type: "flat_rate", amount: 2800 });
    expect(putThereByOwn(exempt, ["vatTreatment"], [{ vatTreatment: "exempt" }])).toBe(true);
    expect(putThereByOwn(exempt, ["amount", "vatTreatment"], [{ amount: 2800, vatTreatment: "zero" }])).toBe(false);
    expect(putThereByOwn(rule(), ["vatTreatment"], [{ vatTreatment: null }])).toBe(true);
  });

  it("can still be stored, sent without an answer, for as long as the API would take it over what stands", () => {
    const sent = { amount: 2950, vatTreatment: "exempt", seen: { type: "flat_rate", amount: 2800, vatTreatment: null } } as const;
    const over = (stands: Partial<DeskRule>): readonly boolean[] => [isThere(rule(stands), sent), mayStillLand(rule(stands), sent)];
    expect(over({})).toEqual([false, true]);
    // Half of it is there already, saved by somebody else: the API takes the rest.
    expect(over({ vatTreatment: "exempt" })).toEqual([false, true]);
    expect(over({ amount: "2950.00", vatTreatment: "exempt" })).toEqual([true, false]);
    for (const stands of [{ amount: "3000.00" }, { vatTreatment: "zero" as const }, { type: "per_hour" as const }]) expect(over(stands)).toEqual([false, false]);
    expect(mayStillLand(rule(), { appliesFrom: "18:00", appliesUntil: "00:30", seen: { appliesFrom: "19:00:00", appliesUntil: "00:30:00" } })).toBe(true);
  });

  it("is said under what was typed since as the person's own earlier change, or as somebody else's", () => {
    const own = [{ vatTreatment: "exempt", appliesFrom: "19:00" }, { amount: 2800 }] as const;
    expect(besideWords("amount", "£2,800", exempt, own)).toBe("Your £2,800 was saved.");
    expect(besideWords("vatTreatment", "Exempt", exempt, own)).toBe("Your earlier change was saved: Exempt");
    expect(besideWords("from", "19:00", exempt, own)).toBe("Your earlier change was saved: 19:00");
    for (const [field, stands] of [["amount", rule({ amount: "2900.00" })], ["name", exempt], ["amount", null]] as const) {
      expect(besideWords(field, "that", stands, own)).toBe("Saved elsewhere: that");
    }
  });

  it("is copied to the dated rate that a suggestion makes of it", () => {
    const item: PricingAdviceItem = {
      key: `${exempt.id}:2027-06-12:raise`, kind: "raise", ruleId: exempt.id, ruleName: exempt.name, spaceId: HALL, roomName: "Grand Hall", date: "2027-06-12",
      dayPart: "Evening, 19:00–00:30", per: "booking", currency: "GBP", currentMinor: 280_000, lowMinor: 300_000, highMinor: 335_000, suggestedMinor: 315_000,
      reasons: [], records: 10, leadDays: 238, accept: "add_dated",
    };
    const opened = draftFromAdvice(item, exempt);
    expect(opened).toMatchObject({ mode: "create", draft: { vatTreatment: "exempt" } });
    const lines = consequenceWords({ mode: "create", original: null, body: body(opened.draft), currency: "GBP", others: [exempt], vat: USUAL });
    expect(lines).toContain(KEPT);
    expect(lines.join(" ")).not.toMatch(/exempt from VAT/u);
  });

  it("is said before the save: what it becomes, and where the rate replaced stands otherwise", () => {
    const dated = { ...draftOf(rule()), name: "Grand Hall, 12 June", validFrom: "2027-06-12", validTo: "2027-06-12" };
    const says = (draft: RateDraft, others: readonly DeskRule[], vat: ListVat | null = USUAL) =>
      consequenceWords({ mode: "create", original: null, body: body(draft, vat !== null), currency: "GBP", others, vat });
    expect(says(dated, [exempt])).toContain("“Grand Hall, evening” is exempt from VAT, and this rate is at 20% VAT.");
    expect(says({ ...dated, vatTreatment: "outside" }, [rule({ vatTreatment: "reduced" })])).toContain("“Grand Hall, evening” is at 5% VAT, and this rate is outside VAT.");
    // As usual and the usual by its name are one figure today, and of one that could not be read nothing is known: nothing is said.
    const unread = says({ ...dated, vatTreatment: "exempt" }, [rule({ vatTreatment: undefined })]);
    for (const lines of [says({ ...dated, vatTreatment: "standard" }, [rule()]), says(dated, [rule({ vatTreatment: "standard" })]), says(dated, [exempt], null), unread]) {
      expect(lines.join(" ")).not.toMatch(/and this rate is/u);
    }
    const original = draftOf(exempt);
    const edit = (vatTreatment: VatTreatment | "", vat: ListVat | null = USUAL) =>
      consequenceWords({ mode: "edit", original, body: body({ ...original, vatTreatment }, vat !== null), currency: "GBP", others: [], vat });
    expect(edit("")).toEqual(["Quotes made from now, and enquiry estimates, use this rate. Quotes already made keep theirs.", "VAT: Exempt becomes as usual (20%).", KEPT]);
    expect([edit("exempt"), edit("", null)].flat().join(" ")).not.toContain("VAT");
  });

  describe("changed on a rate that others replace on dates of their own", () => {
    const dated = (name: string, validFrom: string | null, validTo: string | null, over: Partial<DeskRule> = {}): DeskRule => rule({ id: name, name, validFrom, validTo, ...over });
    const june = dated("12 June", "2027-06-12", "2027-06-12");
    const says = (others: readonly DeskRule[], vatTreatment: VatTreatment | "" = "exempt", from = rule(), over: Partial<RateDraft> = {}): readonly string[] =>
      consequenceWords({ mode: "edit", original: draftOf(from), body: body({ ...draftOf(from), vatTreatment, ...over }), currency: "GBP", others, vat: USUAL })
        .filter((line) => /stays? as/u.test(line));

    it("names those that will then stand otherwise, up to three and then how many more, each with how it stands", () => {
      expect(says([june])).toEqual(["“12 June” (20% VAT) takes the place of this rate on its own dates, and stays as it is."]);
      const july = dated("July", "2027-07-01", "2027-07-31", { vatTreatment: "reduced" });
      const late = dated("From August", "2027-08-01", null, { vatTreatment: "outside" });
      expect(says([june, july, late])).toEqual(["“12 June” (20% VAT), “July” (5% VAT) and “From August” (outside VAT) take the place of this rate on their own dates, and stay as they are."]);
      expect(says([june, july, late, dated("Hogmanay", "2027-12-31", "2027-12-31"), dated("Easter", "2027-03-28", "2027-03-29")])).toEqual([
        "“12 June” (20% VAT), “July” (5% VAT), “From August” (outside VAT) and 2 more take the place of this rate on their own dates, and stay as they are."]);
      // Back to the usual, one that was given its own is the one that then stands otherwise.
      expect(says([june, dated("July", "2027-07-01", "2027-07-31", { vatTreatment: "exempt" })], "", rule({ vatTreatment: "exempt" })))
        .toEqual(["“July” (exempt from VAT) takes the place of this rate on its own dates, and stays as it is."]);
    });

    it("says nothing of one that will stand alike, is not in use, has had its day, is for another time, or could not be read", () => {
      for (const other of [
        { ...june, vatTreatment: "exempt" as const }, { ...june, isActive: false }, dated("February", "2027-02-01", "2027-02-28"),
        { ...june, appliesFrom: "08:00:00", appliesUntil: "12:00:00" }, { ...june, spaceId: null }, { ...june, vatTreatment: undefined }, rule({ id: "twin", name: "Beside it" }),
      ]) expect([other.name, says([other])]).toEqual([other.name, []]);
      // One whose last day is today still has it.
      expect(says([dated("Today", "2027-02-20", DAY)])).toHaveLength(1);
      // Given the usual by its name, this rate stands as they do; not offered, no rate takes its place; and a price alone changes no VAT.
      expect([says([june], "standard"), says([june], "exempt", rule(), { isActive: false }), says([june], "", rule(), { amount: "2900" })]).toEqual([[], [], []]);
    });

    it("counts only the dates that both are for, where the rate is for particular dates itself", () => {
      const summer = dated("Summer", "2027-06-01", "2027-08-31");
      expect(says([june, dated("Hogmanay", "2027-12-31", "2027-12-31"), rule({ id: "everyday", name: "Everyday" })], "exempt", summer))
        .toEqual(["“12 June” (20% VAT) takes the place of this rate on its own dates, and stays as it is."]);
    });
  });

  it("is named where a colleague has saved another, and left alone where the form does not ask", () => {
    const standing = draftOf(exempt);
    const typed = [{ field: "vatTreatment", was: "", now: "zero" }] as const;
    expect(shownChanges(standing, typed)).toEqual(typed);
    expect(shownChanges(standing, typed, false)).toEqual([]);
    expect([rateFieldWords("vatTreatment", standing, [], USUAL), rateFieldWords("vatTreatment", draftOf(rule()), [], USUAL)]).toEqual(["Exempt", "as usual (20%)"]);
    expect(rateNotSavedWords({ fields: ["vatTreatment"] }, exempt, typed, Date.parse("2026-01-05T10:05:00.000Z"), "Europe/London")).toMatch(/The saved version is shown beside yours\.$/u);
  });

  it("is on the list at once when a rate has been saved with it", () => {
    const desk = { venue: { id: "v1", name: "Trades Hall", timezone: "Europe/London" }, rooms: [], rules: [rule()], retired: [], setters: [], canSetPrices: true };
    expect(withSavedRate(desk, exempt, "you", "2026-01-06T10:00:00.000Z").rules[0]?.vatTreatment).toBe("exempt");
  });

  it("goes with a price into the composer's list as a word beside it, and with the line it adds", () => {
    const offered = (over: Partial<PricingRule>) => {
      const entry = priceEntry(rule(over), { spaceId: HALL, eventDate: "2027-06-05", guestCount: 120 });
      if (!entry.offered) throw new Error(entry.why);
      return entry.offer;
    };
    const plain = offered({});
    expect(plain).not.toHaveProperty("otherVat");
    expect(plain.line.listed).not.toHaveProperty("vatTreatment");
    // A price at the usual by its own name says nothing beside it, and its line keeps that name.
    const line = { ...plain.line, listed: { ...plain.line.listed, vatTreatment: "exempt" } };
    expect(offered({ vatTreatment: "exempt" })).toEqual({ ...plain, line });
    expect(offered({ vatTreatment: "exempt", otherVat: "exempt" })).toEqual({ ...plain, line, otherVat: "exempt" });
  });
});
