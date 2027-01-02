import { describe, expect, it } from "vitest";
import type { VenueBillingDetails, VenueVat } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import {
  LANDED_SINCE, NOT_KNOWN, NOT_THERE, PAPER_ONLY, STILL_ASKED, basisHint, draftOf, fieldWords, isBillingUnsaved, lastSavedWords, meetDetails,
  mistakesOf, refusedWords, restingWords, saveName, saveOf, savingDoes, settleField, treatmentName, typeIn, vatFacts,
  type BillingDraft, type BillingWords,
} from "../billing-details-form.js";

// ---------------------------------------------------------------------------
// The venue's billing details in their form (T-1162): what an answer means for
// a price, what is wrong with it, what is sent, and what becomes of words typed
// here when the details are read again. The section itself is held in
// BillingDetailsSettings.test.tsx.
// ---------------------------------------------------------------------------

const DAY = "2026-10-27";
const NOW = Date.parse("2026-10-27T15:00:00.000Z");
const INCLUDED: VenueVat = { basis: "included", number: "GB123456789", usualTreatment: "standard", wholeBookingOccasions: ["wedding"] };
const ADDED: VenueVat = { ...INCLUDED, basis: "added" };
const NONE: VenueBillingDetails = { legalName: null, billingAddress: null, companyNumber: null, billContact: null, vat: null, revision: 0, updatedAt: null, updatedBy: null };
const kept = (over: Partial<VenueBillingDetails> = {}): VenueBillingDetails => ({
  legalName: "Example Rooms Ltd", billingAddress: "1 Example Street\nGlasgow", companyNumber: "SC123456", billContact: "bills@venue.example",
  vat: INCLUDED, revision: 1, updatedAt: "2026-10-27T14:05:00.000Z", updatedBy: "Catherine Tait", ...over,
});
const STAY = "Quotes, agreements and deposits already saved stay as they are, and the next version of a quote goes by this.";
const QUOTES_NONE = `New quotes say nothing about VAT. ${STAY}`;
const QUOTES_INCLUDED = `New quotes say how much of their total is VAT. ${STAY}`;
const QUOTES_BEFORE_VAT = `New quotes have the VAT of their lines added to them. ${STAY}`;
/** The form open over these details, with this typed into it. */
const typing = (from: VenueBillingDetails, part: Partial<BillingDraft>): BillingWords => typeIn({ ...restingWords(from), open: true }, part);
const does = (from: VenueBillingDetails, part: Partial<BillingDraft>): readonly string[] => savingDoes({ ...draftOf(from), ...part }, from, DAY);
const name = (from: VenueBillingDetails, part: Partial<BillingDraft>): string => saveName({ ...draftOf(from), ...part }, from, DAY);

describe("what an answer means, said before the press", () => {
  it("says what £100.00 on the list is with VAT, or how much of it is VAT, and what a quote makes of it", () => {
    const first: Partial<BillingDraft> = { registered: "yes", vatNumber: "GB123456789", usual: "standard" };
    expect(does(NONE, { ...first, basis: "included" })).toEqual([
      "Your prices count as including VAT.", "The figures on your price list stay as they are: £16.67 of £100.00 on it is VAT.", QUOTES_INCLUDED]);
    expect(does(NONE, { ...first, basis: "added" })).toEqual([
      "Your prices count as before VAT.", "The figures on your price list stay as they are: £100.00 on it is £120.00 with VAT.", QUOTES_BEFORE_VAT]);
    expect(does(NONE, { ...first, basis: "added", usual: "reduced" })[1]).toBe("The figures on your price list stay as they are: £100.00 on it is £105.00 with VAT.");
    expect(does(NONE, { ...first, basis: "included", usual: "reduced" })[1]).toBe("The figures on your price list stay as they are: £4.76 of £100.00 on it is VAT.");
    for (const basis of ["included", "added"] as const) for (const usual of ["zero", "exempt", "outside"] as const) {
      expect([usual, ...does(NONE, { ...first, basis, usual }).slice(1)]).toEqual([usual, "The figures on your price list stay as they are.", basis === "added" ? QUOTES_BEFORE_VAT : QUOTES_INCLUDED]);
    }
    expect(does(NONE, { registered: "no" })).toEqual(["The venue counts as not registered for VAT.", "The figures on your price list stay as they are.", QUOTES_NONE]);
  });

  it("says it the same way when the answer turns, and names the button for it", () => {
    expect(does(kept(), { basis: "added" })).toEqual([
      "Your prices count as before VAT.", "The figures on your price list stay as they are: £100.00 on it is £120.00 with VAT.", QUOTES_BEFORE_VAT]);
    expect(name(kept(), { basis: "added" })).toBe("Save, with prices before VAT");
    expect(does(kept({ vat: ADDED }), { basis: "included" })).toEqual([
      "Your prices count as including VAT.", "The figures on your price list stay as they are: £16.67 of £100.00 on it is VAT.", QUOTES_INCLUDED]);
    expect(name(kept({ vat: ADDED }), { basis: "included" })).toBe("Save, with prices including VAT");
    expect(does(kept({ vat: ADDED }), { usual: "reduced" })).toEqual([
      "Your usual VAT is 5%.", "The figures on your price list stay as they are: £100.00 on it is £105.00 with VAT.",
      "For these occasions every item is at 20%: Wedding. There £100.00 on the list is £120.00 with VAT.", QUOTES_BEFORE_VAT]);
    expect(name(kept({ vat: ADDED }), { usual: "reduced" })).toBe("Save, with 5% as the usual VAT");
    expect(name(kept({ vat: { basis: "not_registered" } }), { registered: "yes", basis: "added" })).toBe("Save, with prices before VAT");
  });

  it("says what is let go when the venue is not registered any more, or takes its answer back", () => {
    expect(does(kept({ vat: ADDED }), { registered: "no" })).toEqual([
      "The venue counts as not registered for VAT.", "The figures on your price list stay as they are.", "The VAT number, the usual VAT and the occasions are let go.", QUOTES_NONE]);
    expect(name(kept(), { registered: "no" })).toBe("Save as not registered for VAT");
    expect(does(kept({ vat: ADDED }), { registered: "later" })).toEqual([
      "Nothing is kept any more about how your prices stand with VAT.", "The VAT number, the usual VAT and the occasions are let go.", QUOTES_NONE]);
    expect(name(kept(), { registered: "later" })).toBe("Save with no answer about VAT");
  });

  it("names the occasions in the venue's own order, says where the figure is another there, and that there is none any more", () => {
    const outside = kept({ vat: { ...ADDED, usualTreatment: "outside", wholeBookingOccasions: [] } });
    expect(does(outside, { occasions: ["dinner", "wedding"] })).toEqual([
      "Your prices count as before VAT.", "The figures on your price list stay as they are.",
      "For these occasions every item is at 20%: Wedding, Dinner. There £100.00 on the list is £120.00 with VAT.", QUOTES_BEFORE_VAT]);
    expect(does(kept(), { usual: "exempt" })[2]).toBe("For these occasions every item is at 20%: Wedding. There £16.67 of £100.00 on the list is VAT.");
    expect(does(kept(), { occasions: ["dinner"] })[2]).toBe("For these occasions every item is at 20%: Dinner.");
    expect(does(kept(), { occasions: [] })).toContain("No occasion has every item at 20% any more.");
    expect(does(kept(), { basis: "added" }).join(" ")).not.toContain("occasions");
    expect(isBillingUnsaved(typing(kept({ vat: { ...INCLUDED, wholeBookingOccasions: ["wedding", "dinner"] } }), { occasions: ["dinner", "wedding"] }))).toBe(false);
  });

  it("speaks at each of 380 changes of figures with their VAT, and of no client who would pay them", () => {
    const answers: (VenueVat | null)[] = [null, { basis: "not_registered" }];
    for (const basis of ["included", "added"] as const) for (const usualTreatment of ["standard", "reduced", "exempt"] as const) for (const wholeBookingOccasions of [[], ["wedding"], ["wedding", "dinner"]]) {
      answers.push({ basis, number: "GB123456789", usualTreatment, wholeBookingOccasions });
    }
    // Reckoned by the answers alone: £100.00 on the list with its VAT on top, or the VAT in it.
    const PLAIN = { standard: ["£120.00", "£16.67"], reduced: ["£105.00", "£4.76"], exempt: [null, null] } as const;
    const figure = (vat: VenueVat | null, usual: keyof typeof PLAIN, where: string): string | null => {
      const [withVat, inside] = PLAIN[usual];
      if (vat === null || vat.basis === "not_registered" || withVat === null || inside === null) return null;
      return vat.basis === "added" ? `£100.00${where} is ${withVat} with VAT.` : `${inside} of £100.00${where} is VAT.`;
    };
    const wrong: string[] = [];
    let changes = 0;
    for (const was of answers) for (const now of answers.filter((one) => one !== was)) {
      changes += 1;
      const text = does(kept({ vat: was }), draftOf(kept({ vat: now }))).join(" ");
      const facts = vatFacts(kept({ vat: now }), DAY).map(({ words }) => words).join(" ");
      const occasions = now !== null && now.basis !== "not_registered" ? now.wholeBookingOccasions : [];
      const usual = now === null || now.basis === "not_registered" || now.usualTreatment === "zero" || now.usualTreatment === "outside" ? "exempt" : now.usualTreatment;
      const figures = [...text.split("New quotes")[0]?.matchAll(/(?:£[\d.]+ of )?£100\.00 on (?:it|the list) is (?:£[\d.]+ with )?VAT\./gu) ?? []].map(([one]) => one);
      const expected = [figure(now, usual, " on it"), occasions.length > 0 && usual !== "standard" ? figure(now, "standard", " on the list") : null].filter((one) => one !== null);
      const quotes = now === null || now.basis === "not_registered" ? QUOTES_NONE : now.basis === "added" ? QUOTES_BEFORE_VAT : QUOTES_INCLUDED;
      if (/every client|for the client|those clients|becomes|From now on|adds no VAT|figure that the client/u.test(`${text} ${facts}`) || figures.join() !== expected.join()
        || !text.endsWith(quotes)) wrong.push(`${JSON.stringify(was)} -> ${JSON.stringify(now)}: ${text}`);
    }
    expect([changes, wrong]).toEqual([380, []]);
  });

  it("claims no change of price where there is none, and asks for the rest of half an answer", () => {
    expect(does(kept(), {})).toEqual(["Nothing has changed yet."]);
    expect(does(kept(), { legalName: "Another Example Ltd" })).toEqual([PAPER_ONLY]);
    expect(does(NONE, { registered: "yes" })).toEqual([STILL_ASKED]);
    expect(does(NONE, { registered: "yes", basis: "added" })).toEqual([STILL_ASKED]);
    expect(name(kept(), { legalName: "Another Example Ltd" })).toBe("Save the billing details");
    expect(name(NONE, { registered: "yes", basis: "added", usual: "standard" })).toBe("Save the billing details");
    // The occasions and the number leave the way prices are written where it was.
    for (const part of [{ occasions: [] }, { vatNumber: "GB987654321" }]) expect(name(kept(), part)).toBe("Save the billing details");
  });

  it("says it under each way of writing prices, by the rate of the day", () => {
    expect(basisHint("included", DAY)).toBe("At 20%, £16.67 of £100.00 on the list is VAT.");
    expect(basisHint("added", DAY)).toBe("At 20%, £100.00 on the list is £120.00 with VAT.");
    expect((["standard", "reduced", "zero", "exempt", "outside"] as const).map((one) => treatmentName(one, DAY))).toEqual(["20%", "5%", "0%", "Exempt", "Outside VAT"]);
  });
});

describe("what is wrong with it, and what is sent", () => {
  it("says each mistake at its own field, and lets nothing go with one", () => {
    const wrong = { ...draftOf(NONE), registered: "yes", vatNumber: "12345", legalName: "x".repeat(201), billingAddress: "y".repeat(501) } as const;
    expect(mistakesOf(wrong)).toEqual({
      legalName: "At most 200 characters: this has 201.", billingAddress: "At most 500 characters: this has 501.",
      vatNumber: "A VAT number is GB and nine digits, like GB123456789.", basis: "Choose how your prices are written.", usual: "Choose the usual VAT.",
    });
    expect(saveOf(wrong, 0)).toBeNull();
    expect(mistakesOf({ ...draftOf(NONE), companyNumber: "SC\u0000123" })).toHaveProperty("companyNumber");
  });

  it.each<[what: string, part: Partial<BillingDraft>]>([
    ["a name too long", { legalName: "x".repeat(201) }], ["an address too long", { billingAddress: "x".repeat(501) }], ["a company number too long", { companyNumber: "1".repeat(21) }],
    ["a contact too long", { billContact: "x".repeat(201) }], ["a character no database keeps", { billContact: "a\u0000b" }], ["half a pair", { legalName: "a\ud800" }],
    ["a number of eight digits", { vatNumber: "GB12345678" }], ["a number without GB", { vatNumber: "123456789" }], ["no number", { vatNumber: " " }],
    ["no basis", { basis: null }], ["no usual VAT", { usual: null }], ["nothing", {}], ["blanks", { legalName: "  ", billingAddress: " \n " }],
    ["half an answer put aside", { registered: "no", vatNumber: "12", basis: null }], ["the longest name", { legalName: ` ${"x".repeat(200)} ` }],
  ])("says a mistake exactly where the API would refuse: %s", (_what, part) => {
    const draft = { ...draftOf(kept()), ...part };
    expect(saveOf(draft, 1) === null).toBe(Object.keys(mistakesOf(draft)).length > 0);
  });

  it("sends an address pasted with its line breaks, a number with blanks, and nothing for blanks", () => {
    expect(saveOf({ ...draftOf(kept()), legalName: "  Example   Rooms Ltd ", billingAddress: "1 Example Street\r\n\r\n Glasgow \r\n", companyNumber: " sc123456 ", billContact: "  ", vatNumber: "gb 123 4567 89" }, 4))
      .toEqual({ legalName: "Example Rooms Ltd", billingAddress: "1 Example Street\nGlasgow", companyNumber: "sc123456", billContact: null, vat: INCLUDED, revision: 4 });
    expect(saveOf(draftOf(NONE), 0)).toEqual({ legalName: null, billingAddress: null, companyNumber: null, billContact: null, vat: null, revision: 0 });
    expect(saveOf({ ...draftOf(kept()), registered: "no" }, 1)?.vat).toEqual({ basis: "not_registered" });
  });

  it("does not count another way of typing the same as a change", () => {
    expect(isBillingUnsaved(typing(kept(), { vatNumber: "gb 123 456 789", legalName: " Example Rooms Ltd ", billingAddress: "1 Example Street\r\nGlasgow\r\n" }))).toBe(false);
    expect(isBillingUnsaved(typing(kept({ vat: null }), { vatNumber: "GB1", basis: "added" }))).toBe(false);
    expect(isBillingUnsaved(typing(kept(), { occasions: [] }))).toBe(true);
  });
});

describe("the details read again under a form with words in it", () => {
  const theirs = kept({ legalName: "Their Example Ltd", revision: 2, updatedBy: "Ada Fraser" });

  it("takes what somebody else changed in a field nobody typed in, and asks about the one both did", () => {
    const other = meetDetails(typing(kept(), { billContact: "0141 496 0000" }), theirs, NOW, true);
    expect(other).toMatchObject({ typed: { legalName: "Their Example Ltd", billContact: "0141 496 0000" }, asked: [], from: theirs, open: true });
    expect(other.said).toBe("These details were changed elsewhere at 14:05, so yours are not saved. What was changed is shown here now, and it is not what you typed in: save again.");
    const same = meetDetails(typing(kept(), { legalName: "My Example Ltd" }), theirs, NOW, true);
    expect(same).toMatchObject({ typed: { legalName: "My Example Ltd" }, asked: ["legalName"] });
    expect(same.said).toBe("These details were changed elsewhere at 14:05, so yours are not saved. Choose which are to stand.");
  });

  it("treats the VAT answers as one, so that nobody's halves are put together", () => {
    const met = meetDetails(typing(kept(), { usual: "reduced" }), kept({ vat: ADDED, revision: 2 }), NOW, true);
    expect(met.asked).toEqual(["vat"]);
    expect(fieldWords(met.typed, "vat", DAY)).toContain("Prices on the list and in quotes: Include VAT. £4.76 of £100.00 is VAT.\nUsual VAT: 5%");
    expect(fieldWords(draftOf(met.from), "vat", DAY)).toContain("Prices on the list and in quotes: Are before VAT, and any VAT is added to the quote. £100.00 is £120.00 with VAT.\nUsual VAT: 20%");
    expect(settleField(met, "vat", "saved")).toEqual(restingWords(met.from));
    const mine = settleField(met, "vat", "yours");
    expect(mine).toMatchObject({ typed: { basis: "included", usual: "reduced" }, asked: [], said: null, open: true });
  });

  it("shows a colleague's change under a form nobody typed in, and tells of nothing", () => {
    expect(meetDetails({ ...restingWords(kept()), open: true }, theirs, NOW)).toEqual({ ...restingWords(theirs), open: true });
  });

  it("keeps the question while one field of two is settled", () => {
    const met = meetDetails(typing(kept(), { legalName: "My Example Ltd", companyNumber: "SC654321" }), kept({ legalName: "Their Example Ltd", companyNumber: "SC999999", revision: 2 }), NOW, true);
    const half = settleField(met, "legalName", "saved");
    expect(half).toMatchObject({ asked: ["companyNumber"], typed: { legalName: "Their Example Ltd", companyNumber: "SC654321" } });
    expect(half.said).toBe(met.said);
    expect(settleField(half, "companyNumber", "yours")).toMatchObject({ asked: [], said: null, typed: { companyNumber: "SC654321" } });
  });

  it("says nothing of a read that is older than what stands here, nor while a save is on its way", () => {
    const words = typing(theirs, { legalName: "My Example Ltd" });
    expect(meetDetails(words, kept(), NOW)).toBe(words);
    const sending = { ...typing(kept(), { legalName: "My Example Ltd" }), sending: true };
    expect(meetDetails(sending, theirs, NOW)).toBe(sending);
  });
});

describe("a save whose answer never came", () => {
  const typed = typing(kept(), { legalName: "My Example Ltd" });
  const lost: BillingWords = { ...typed, unanswered: [typed.typed], said: NOT_KNOWN };
  const mine = kept({ legalName: "My Example Ltd", revision: 2 });

  it("is saved when the details say what was sent, whoever asks", () => {
    expect(meetDetails(lost, mine, NOW)).toEqual(restingWords(mine));
  });

  it("is not there when nothing has moved, and that is said only until the next letter", () => {
    const met = meetDetails(lost, kept(), NOW);
    expect(met).toMatchObject({ said: NOT_THERE, unanswered: [typed.typed], typed: typed.typed });
    expect(typeIn(met, { legalName: "Mine again" }).said).toBeNull();
  });

  it("is called one's own when it turns up late under other words, never somebody else's change", () => {
    const since = typeIn(meetDetails(lost, kept(), NOW), { legalName: "My Third Example Ltd" });
    expect(meetDetails(since, mine, NOW)).toMatchObject({ said: LANDED_SINCE, asked: [], from: mine, unanswered: [], typed: { legalName: "My Third Example Ltd" } });
  });

  it("is said to be known to nobody when the details were changed since, and only then", () => {
    const met = meetDetails(lost, kept({ legalName: "Their Example Ltd", revision: 3 }), NOW);
    expect(met.said).toBe("No answer came to that save, and the details have been changed elsewhere since, at 14:05. Nobody can tell whether yours stood in between. Choose which are to stand.");
    expect(met.asked).toEqual(["legalName"]);
    // Read once more, nothing sent before can land any longer: only the choice is left.
    expect(meetDetails(met, met.from, NOW)).toMatchObject({ unanswered: [], asked: ["legalName"], said: "These details were changed elsewhere at 14:05, so yours are not saved. Choose which are to stand." });
  });

  it("leaves no sentence standing that the next reading does not bear out", () => {
    const expired = { ...typed, said: refusedWords(new ApiError(401, "", "UNAUTHORIZED")) };
    expect(meetDetails(expired, kept(), NOW).said).toBeNull();
  });
});

describe("what is said of the details as they stand", () => {
  it("says what nobody has written down, and what a price comes to", () => {
    expect(lastSavedWords(NONE)).toBe("The venue has not kept any billing details here yet.");
    expect(lastSavedWords(kept())).toBe("Last saved by Catherine Tait, Tue 27 Oct, 14:05.");
    expect(fieldWords(draftOf(kept({ companyNumber: null })), "companyNumber", DAY)).toBe("Not recorded");
    expect(vatFacts(kept({ vat: null }), DAY)).toEqual([{ name: "Registered for VAT", words: "Not recorded" }]);
    expect(vatFacts(kept({ vat: { basis: "not_registered" } }), DAY)).toEqual([{ name: "Registered for VAT", words: "No" }]);
    expect(vatFacts(kept({ vat: { ...ADDED, wholeBookingOccasions: [] } }), DAY).map(({ words }) => words))
      .toEqual(["Yes", "GB123456789", "Are before VAT, and any VAT is added to the quote. £100.00 is £120.00 with VAT.", "20%", "No occasion"]);
  });

  it("says why a save was refused, what to do, and that the words are still here", () => {
    const words = ([[401, "Sign in again"], [403, "administrators and managers"], [429, "Wait a minute"], [500, "Look them over"]] as const)
      .map(([status, part]) => [status, refusedWords(new ApiError(status, "", "X")).includes(part), refusedWords(new ApiError(status, "", "X")).includes("What you typed is still here.")]);
    expect(words).toEqual([[401, true, true], [403, true, true], [429, true, true], [500, true, true]]);
    expect(refusedWords(new ApiError(403, "", "X"))).toMatch(/^The venue's administrators and managers set these details, so/u);
  });
});
