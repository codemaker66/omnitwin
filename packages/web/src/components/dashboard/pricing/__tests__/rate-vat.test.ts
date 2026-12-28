import { describe, expect, it } from "vitest";
import { VAT_TREATMENTS, type PricingAdviceItem, type VatTreatment } from "@omnitwin/types";
import type { PricingRule } from "../../../../api/pricing.js";
import type { DeskRule } from "../../../../api/pricing-desk.js";
import { priceEntry } from "../../proposals/price-list-format.js";
import { changeOf, consequenceWords, draftChanged, draftFromAdvice, draftOf, EMPTY_DRAFT, putThereByOwn, readDraft, seenOf, type RateDraft } from "../pricing-desk-format.js";
import { rateFieldWords, rateNotSavedWords, shownChanges, withSavedRate } from "../pricing-unsaved.js";
import { choiceHint, choiceWords, listVatOf, listVatWords, vatChangeWords, vatMark, type ListVat } from "../rate-vat.js";

// ---------------------------------------------------------------------------
// The VAT of a rate, in words, and in every place that compares two rates.
// ---------------------------------------------------------------------------

const DAY = "2027-03-01";
const USUAL: ListVat = { basis: "included", usualTreatment: "standard", day: DAY };
const KEPT = "This is kept with the price. Quotes do not show VAT yet.";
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
    expect([listVatWords(USUAL), listVatWords({ ...USUAL, basis: "added" })]).toEqual(["Prices include VAT.", "Prices are before VAT."]);
  });

  it("names each of the five beside a price, in the form and in a sentence", () => {
    expect(VAT_TREATMENTS.map((treatment) => vatMark(treatment, DAY))).toEqual(["20% VAT", "5% VAT", "0% VAT", "Exempt from VAT", "Outside VAT"]);
    expect(VAT_TREATMENTS.map((treatment) => choiceWords(treatment, USUAL))).toEqual(["20%", "5%", "0%", "Exempt", "Outside VAT"]);
    expect(VAT_TREATMENTS.map((usualTreatment) => choiceWords("", { ...USUAL, usualTreatment })))
      .toEqual(["as usual (20%)", "as usual (5%)", "as usual (0%)", "as usual (Exempt)", "as usual (Outside VAT)"]);
  });

  it("tells a rate that goes with the usual from one that was given the same VAT by its name", () => {
    expect(choiceHint("")).toBe("Follows the venue's usual VAT, also when that changes.");
    expect(choiceHint("standard")).toBe("Kept with this rate, also when the venue's usual VAT changes.");
    expect(vatChangeWords("", "standard", false, USUAL)).toEqual(["VAT: as usual (20%) becomes 20%.", KEPT]);
    expect(vatChangeWords("exempt", "", false, USUAL)).toEqual(["VAT: Exempt becomes as usual (20%).", KEPT]);
    expect(vatChangeWords("", "exempt", true, USUAL)).toEqual([KEPT]);
    for (const same of ["", "exempt"] as const) expect(vatChangeWords(same, same, same === "", USUAL)).toEqual([]);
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

  it("goes with a price into the composer's list as a word of the price, and not into the line it adds", () => {
    const offered = (over: Partial<PricingRule>) => {
      const entry = priceEntry(rule(over), { spaceId: HALL, eventDate: "2027-06-05", guestCount: 120 });
      if (!entry.offered) throw new Error(entry.why);
      return entry.offer;
    };
    const plain = offered({});
    expect(plain).not.toHaveProperty("otherVat");
    expect(offered({ vatTreatment: "exempt" })).toEqual(plain);
    expect(offered({ vatTreatment: "exempt", otherVat: "exempt" })).toEqual({ ...plain, otherVat: "exempt" });
  });
});
