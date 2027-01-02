import { describe, expect, it } from "vitest";
import { BILL_TO_NOT_ACCEPTED, FORMER_COLLEAGUE, PROPOSAL_ARCHIVED, PROPOSAL_LINK_CLOSED, type ClientBillTo, type ProposalBillTo } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import {
  LANDED_SINCE, NOT_THERE, SAVED, addressInline, beginWords, changedWords, draftOf, fillIn, givenWords, isBillToUnsaved, isOnRecord, meetRecord, mistakesOf, nobodyWords, refusedWords, saveOf, typeIn, wentWords,
  type BillToDraft, type BillToWords,
} from "../bill-to-form.js";

// ---------------------------------------------------------------------------
// Whom the invoices are made out to, in its form: what it starts from, what is
// wrong with it, and what becomes of typed words when the record has moved on.
// ---------------------------------------------------------------------------

const NOW = Date.parse("2027-03-04T14:30:00.000Z");
const NOBODY: ClientBillTo = { name: null, address: null, reference: null, revision: 0, givenBy: null, updatedAt: null, acceptedName: "Anna Example", asks: true, mayChange: true };
const THEIRS: ClientBillTo = {
  name: "Anna Example and Tom Example", address: "2 Sample Road\nExampletown EX2 2BB", reference: null, revision: 1, givenBy: "client", updatedAt: "2027-03-03T10:00:00.000Z", acceptedName: "Anna Example", asks: true,
  mayChange: true,
};
const BY_VENUE: ClientBillTo = { ...THEIRS, name: "Example Events Ltd", revision: 2, givenBy: "venue", updatedAt: "2027-03-04T14:05:00.000Z" };
const desk = (view: ClientBillTo, updatedBy: string | null = null): ProposalBillTo => ({ ...view, updatedBy, clearedAt: null, known: null });
const typed = (part: Partial<BillToDraft>, from: ClientBillTo = THEIRS): BillToWords<ClientBillTo> => typeIn(beginWords(from), part);
const unanswered = (words: BillToWords<ClientBillTo>): BillToWords<ClientBillTo> => ({ ...words, unanswered: [words.typed] });

describe("the form as it opens", () => {
  it("starts from the name given with the yes, which is on no record and nobody's typing", () => {
    expect(draftOf(NOBODY)).toEqual({ name: "Anna Example", address: "", reference: "" });
    expect([isBillToUnsaved(beginWords(NOBODY)), isOnRecord(beginWords(NOBODY))]).toEqual([false, false]);
    expect(draftOf({ ...NOBODY, acceptedName: null }).name).toBe("");
  });

  it("starts from what is on record once there is something, whoever said yes", () => {
    expect(draftOf(BY_VENUE)).toEqual({ name: "Example Events Ltd", address: "2 Sample Road\nExampletown EX2 2BB", reference: "" });
    expect(isOnRecord(beginWords(BY_VENUE))).toBe(true);
  });

  it("counts as unsaved what would be kept otherwise, and not a space or an empty line", () => {
    expect(isBillToUnsaved(typed({ name: "  Anna Example  and Tom Example ", address: "2 Sample Road\n\n Exampletown EX2 2BB\n" }))).toBe(false);
    expect(isBillToUnsaved(typed({ name: "\u202EAnna Example and\u00A0Tom Example", address: "2 Sample Road\u2028\u200B\nExampletown EX2 2BB", reference: "\u200B" }))).toBe(false);
    for (const part of [{ name: "Anna Example" }, { address: "2 Sample Road" }, { reference: "PO 14" }]) expect([part, isBillToUnsaved(typed(part))]).toEqual([part, true]);
  });

  it("no longer says what became of the last save once somebody types on", () => {
    expect(typeIn({ ...beginWords(THEIRS), said: NOT_THERE }, { name: "Tom Example" }).said).toBeNull();
  });
});

describe("what is wrong with it", () => {
  it("is said at the name and the address when they are empty, and never of the reference", () => {
    expect(mistakesOf({ name: "  ", address: "\n \n", reference: "" })).toEqual({ name: "Write whom they should be made out to.", address: "Write the address, line by line." });
  });

  it("counts what would be kept against what fits", () => {
    expect(mistakesOf({ name: `${"n".repeat(200)}  `, address: "a".repeat(500), reference: "r".repeat(60) })).toEqual({});
    expect(mistakesOf({ name: "n".repeat(201), address: "a".repeat(512), reference: "r".repeat(61) })).toEqual({
      name: "At most 200 characters: this has 201.", address: "At most 500 characters: this has 512.", reference: "At most 60 characters: this has 61.",
    });
  });

  it("is said at the name and the address where nothing in them can be seen", () => {
    expect(mistakesOf({ name: "\u200B", address: "\u3164\n\u00AD", reference: "\u2060" })).toEqual({ name: "Write whom they should be made out to.", address: "Write the address, line by line." });
  });

  it("names a character that cannot be kept, before it is sent", () => {
    expect(mistakesOf({ ...draftOf(THEIRS), reference: "PO\uD80014" })).toEqual({ reference: "This has a character in it that cannot be kept. Type it again." });
  });

  it("agrees with what the API takes: a save is made of whatever has no mistake, and of nothing else", () => {
    expect(saveOf(typed({ name: " Tom   Example ", address: " 2 Sample Road \r\n\r\nExampletown", reference: "  " }))).toEqual({ name: "Tom Example", address: "2 Sample Road\nExampletown", reference: null, revision: 1 });
    for (const part of [{ name: "" }, { address: " " }, { reference: "r".repeat(61) }, { name: "a\uD800b" }, { name: "\u200B" }]) expect([part, saveOf(typed(part))]).toEqual([part, null]);
  });
});

describe("what is on record, read again under typed words", () => {
  it("is what a save not yet answered is left alone by", () => {
    const going = { ...typed({ name: "Tom Example" }), sending: true };
    expect(meetRecord(going, BY_VENUE, "client", NOW)).toBe(going);
  });

  it("lets the words go once they are on record, by whichever way they came there", () => {
    expect(meetRecord(unanswered(typed({ name: "Example Events Ltd" })), BY_VENUE, "client", NOW)).toBeNull();
    expect(meetRecord(typed({ name: "Example Events Ltd" }), BY_VENUE, "client", NOW, true)).toBeNull();
    // They are kept tidied, so a space at the end makes no other words of them.
    expect(meetRecord(typed({ name: "Example  Events Ltd " }), BY_VENUE, "client", NOW, true)).toBeNull();
  });

  it("keeps a form open that nobody has changed yet, and follows the record with it, saying so", () => {
    expect(meetRecord(beginWords(THEIRS), THEIRS, "client", NOW)).toEqual(beginWords(THEIRS));
    for (const refused of [false, true]) {
      expect(meetRecord(beginWords(THEIRS), BY_VENUE, "client", NOW, refused)).toEqual({ ...beginWords(BY_VENUE), said: "The venue changed this at 14:05. Theirs is shown at the top and in the boxes." });
    }
    expect(meetRecord(beginWords(THEIRS), { ...NOBODY, revision: 2 }, "client", NOW, true)?.said).toBe("What was on record here was taken off it while this was open.");
    expect(meetRecord(beginWords(NOBODY), THEIRS, "client", NOW)).toBeNull();
  });

  it("asks anew, and says nothing, where somebody had said and it was taken out before this page read it again", () => {
    const anew = { ...NOBODY, revision: 2, acceptedName: null };
    // Nobody had typed in the form, so nothing in it is anybody's: it starts from what there is to start from now.
    for (const refused of [false, true]) expect(meetRecord(beginWords(NOBODY), anew, "client", NOW, refused)).toEqual(beginWords(anew));
    // What was typed stays, is not saved by itself, and goes on record over the newer count.
    const met = meetRecord(typed({ name: "Tom Example", address: "4 Sample Road" }, NOBODY), anew, "client", NOW, true);
    expect(met?.said).toBe("What was on record here was taken off it while this was open. Only what you typed is still in the boxes. Save it to put it on record.");
    expect(met === null ? null : saveOf(met)).toEqual({ name: "Tom Example", address: "4 Sample Road", reference: null, revision: 2 });
  });

  it("puts the newer value in every box left alone, and keeps what somebody typed in the others", () => {
    const now = { ...BY_VENUE, reference: "PO 9" };
    const met = meetRecord(typed({ address: "4 Sample Road" }), now, "client", NOW, true);
    expect(met?.typed).toEqual({ name: "Example Events Ltd", address: "4 Sample Road", reference: "PO 9" });
    expect(met?.said).toBe("The venue changed this at 14:05. Theirs is shown at the top, and in the boxes you left alone. The address you typed is still in its box: save to put it on record.");
    expect(meetRecord(typed({ name: "Tom Example", reference: "PO 14" }), now, "client", NOW, true)).toMatchObject({
      typed: { name: "Tom Example", address: THEIRS.address, reference: "PO 14" },
      said: "The venue changed this at 14:05. Theirs is shown at the top, and in the boxes you left alone. The name and the reference you typed are still in their boxes: save to put them on record.",
    });
    // A box typed in and put back as it was is one left alone, and so is the name that the form starts from.
    expect(meetRecord(typed({ name: " Anna Example  and Tom Example", reference: "PO 14" }), now, "client", NOW)?.typed.name).toBe("Example Events Ltd");
    expect(meetRecord(typed({ address: "4 Sample Road" }, NOBODY), now, "office", NOW)?.typed.name).toBe("Example Events Ltd");
    // What was taken off the record goes out of the boxes as well.
    expect(meetRecord(typed({ name: "Tom Example" }), { ...NOBODY, revision: 2 }, "client", NOW)?.typed).toEqual({ name: "Tom Example", address: "", reference: "" });
  });

  it("lets the words go where the newer values and one's own come to what is on record", () => {
    expect(meetRecord(typed({ address: "4 Sample Road" }), { ...BY_VENUE, address: "4 Sample Road" }, "client", NOW, true)).toBeNull();
  });

  it("says that a save without an answer is not there, and that one may save again", () => {
    const sent = unanswered(typed({ name: "Tom Example" }));
    expect(meetRecord(sent, THEIRS, "client", NOW)).toEqual({ ...sent, said: NOT_THERE });
    // Not said of words that are on record, though nobody had typed in them: they are what was saved.
    expect(meetRecord(unanswered(beginWords(THEIRS)), THEIRS, "client", NOW)).toBeNull();
    // It may still arrive: a later read goes on looking for it.
    expect(meetRecord(typed({ name: "Tom Example" }), THEIRS, "client", NOW)?.said).toBeNull();
  });

  it("knows an earlier save of one's own that arrived late, and never calls it somebody else's", () => {
    const sent = unanswered(typed({ name: "Example Events Ltd" }));
    const since = typeIn(sent, { reference: "PO 14" });
    expect(meetRecord(since, BY_VENUE, "client", NOW, true)).toEqual({ ...since, from: BY_VENUE, unanswered: [], said: LANDED_SINCE });
  });

  it("keeps the words beside somebody else's newer ones, to be saved over those", () => {
    const words = typed({ name: "Tom Example", address: "4 Sample Road", reference: "PO 14" });
    const met = meetRecord(words, BY_VENUE, "client", NOW, true);
    expect(met).toEqual({ ...words, from: BY_VENUE, said: "The venue changed this at 14:05. Theirs is shown at the top; what you typed is still in the boxes. Save it to replace theirs." });
    expect(met === null ? null : saveOf(met)?.revision).toBe(2);
  });

  it("says that no answer came too, where the change was found by looking for one's own save", () => {
    expect(meetRecord(unanswered(typed({ name: "Tom Example" })), BY_VENUE, "client", NOW)?.said)
      .toBe("No answer came to that save. The venue changed this at 14:05. Theirs is shown at the top, and in the boxes you left alone. The name you typed is still in its box: save to put it on record.");
  });

  it("says why a form went by itself", () => {
    expect(wentWords(unanswered(typed({ name: "Example Events Ltd" })), BY_VENUE, "client", NOW)).toBe(SAVED);
    expect(wentWords(typed({ name: "Example Events Ltd" }), BY_VENUE, "client", NOW)).toBe("What you typed is on record already, so the form is closed.");
    expect(wentWords(beginWords(NOBODY), { ...BY_VENUE, revision: 1 }, "client", NOW)).toBe("The venue wrote this down at 14:05, so the form is closed.");
    expect(wentWords(beginWords(NOBODY), THEIRS, "client", NOW)).toBe("This was saved in another window or on another device on Wed 3 Mar at 10:00, so the form is closed.");
    expect(wentWords(beginWords(desk(NOBODY)), desk(THEIRS), "office", NOW)).toBe("The client gave this on Wed 3 Mar at 10:00, so the form is closed.");
    expect(wentWords(beginWords(desk(NOBODY)), desk(BY_VENUE, "Ada Fraser"), "office", NOW)).toBe("Ada Fraser wrote this down at 14:05, so the form is closed.");
  });
});

describe("who changed it meanwhile", () => {
  const ALL = ["name", "address", "reference"] as const;
  const later: ClientBillTo = { ...THEIRS, revision: 2, updatedAt: "2027-03-02T09:00:00.000Z" };
  it("is told each side in its own words, and a client no colleague's name", () => {
    expect(changedWords(later, THEIRS, ALL, "client", NOW)).toBe("This was changed in another window or on another device on Tue 2 Mar at 09:00. That is shown at the top; what you typed is still in the boxes. Save it to replace it.");
    expect(changedWords(desk(later), THEIRS, ALL, "office", NOW)).toBe("The client changed this on Tue 2 Mar at 09:00. Theirs is shown at the top; what you typed is still in the boxes. Save it to replace theirs.");
    expect(changedWords(desk(BY_VENUE, "Ada Fraser"), THEIRS, ALL, "office", NOW)).toBe("Ada Fraser changed this at 14:05. Theirs is shown at the top; what you typed is still in the boxes. Save it to replace theirs.");
    expect(changedWords(desk(BY_VENUE, FORMER_COLLEAGUE), THEIRS, ALL, "office", NOW)).toMatch(/^A former colleague changed this at 14:05\./u);
    expect(changedWords(desk(BY_VENUE, "Ada Fraser"), THEIRS, ALL, "client", NOW)).not.toContain("Ada");
  });

  it("is nobody where a name was taken out of the words, or the words off the record", () => {
    expect(changedWords({ ...THEIRS, name: "Tom Example", revision: 2 }, THEIRS, ALL, "client", NOW)).toBe("What is on record was changed while this was open. That is shown at the top; what you typed is still in the boxes. Save it to replace it.");
    expect(changedWords(NOBODY, THEIRS, ALL, "office", NOW)).toBe("What was on record here was taken off it while this was open. Only what you typed is still in the boxes. Save it to put it on record.");
  });
});

describe("why a save did not go through", () => {
  const refused = (status: number, code = "UNKNOWN"): ApiError => new ApiError(status, "No", code);
  it("is said in words the person can act on, and says that nothing was saved", () => {
    expect(refusedWords(refused(404, PROPOSAL_LINK_CLOSED), "client")).toBe("This link no longer opens the proposal, so nothing was saved. Ask the venue team for a new one.");
    expect(refusedWords(refused(409, BILL_TO_NOT_ACCEPTED), "client")).toBe("This proposal is open again, so nothing was saved. What you typed is still here, and can be saved once it is accepted.");
    expect(refusedWords(refused(409, PROPOSAL_ARCHIVED), "client")).toBe("Nothing was saved. The venue has closed this proposal. Ask them if something has to change.");
    expect(refusedWords(refused(429), "client")).toBe("Too much was sent from your connection in the last hour, so nothing was saved. What you typed is still here. Save again later.");
    expect(refusedWords(refused(429), "office")).toBe("Too much was asked of Venviewer in a short time, so nothing was saved. What you typed is still here. Wait a minute, then save again.");
    expect(refusedWords(refused(401), "office")).toBe("Your sign-in has expired, so nothing was saved. Sign in again in another tab, then save again. What you typed is still here.");
    expect(refusedWords(refused(403, "FORBIDDEN"), "office")).toBe("Your account cannot change this, so nothing was saved. What you typed is still here.");
    expect(refusedWords(refused(404, "NOT_FOUND"), "office")).toBe("That did not go through, so nothing was saved. What you typed is still here. Venviewer is being updated and cannot do this just yet. Try again in a few minutes.");
    expect(refusedWords(refused(404, "PROPOSAL_NOT_FOUND"), "office")).toBe("This proposal is not here any more, so nothing was saved. What you typed is still here.");
    expect(refusedWords(refused(400, "VALIDATION_ERROR"), "client")).toBe("Venviewer could not take this, so nothing was saved. What you typed is still here. Look it over, then save again.");
  });

  it("claims less while an earlier save is still without an answer", () => {
    expect(refusedWords(refused(404, PROPOSAL_LINK_CLOSED), "client", true)).toBe("This link no longer opens the proposal, so this was not saved again. Ask the venue team for a new one.");
    expect(refusedWords(refused(409, PROPOSAL_ARCHIVED), "client", true)).toBe("This was not saved again. The venue has closed this proposal. Ask them if something has to change.");
  });
});

describe("what is on record, to be read", () => {
  it("puts the address on one line, with one comma between its lines", () => {
    expect(addressInline("2 Sample Road,\nExampletown\nEX2 2BB")).toBe("2 Sample Road, Exampletown, EX2 2BB");
  });

  it("says whose words they are and since when, to a client only when they are not their own", () => {
    expect([givenWords(THEIRS, "client"), givenWords(NOBODY, "office")]).toEqual([null, null]);
    expect(givenWords(desk(THEIRS), "office")).toBe("Given by the client on 3 March 2027.");
    // Also where the count says that there was something before: it may have been taken out since, so nothing is said to have been changed.
    for (const revision of [1, 2, 7]) {
      expect(givenWords({ ...BY_VENUE, revision }, "client")).toBe("Written down by the venue on 4 March 2027.");
      expect(givenWords(desk({ ...BY_VENUE, revision }, "Ada Fraser"), "office")).toBe("Written down by Ada Fraser on 4 March 2027.");
    }
    expect(givenWords(desk(BY_VENUE, FORMER_COLLEAGUE), "office")).toBe("Written down by a former colleague on 4 March 2027.");
  });

  it("says that nobody has said yet, or since when what was there is gone", () => {
    expect(nobodyWords(desk(NOBODY))).toBe("Nobody has said yet whom to make the invoices out to.");
    // The day is the venue's own: past midnight there in summer.
    expect(nobodyWords({ ...desk({ ...NOBODY, revision: 3 }), clearedAt: "2028-06-30T23:30:00.000Z" })).toBe("The details that were here were removed on 1 July 2028. If an invoice is still to come, they are needed again.");
    expect(nobodyWords({ ...desk(NOBODY), clearedAt: "2028-03-01T02:00:00.000Z" })).toBe("The details that were here were removed on 1 March 2028. If an invoice is still to come, they are needed again.");
  });
});

describe("the client's record in the People Book", () => {
  const known = { name: "Example Events Ltd", address: "9 Sample Square\nExampletown" };
  const kept = beginWords(desk(NOBODY));
  it("fills the address, and the name unless somebody typed one", () => {
    expect(fillIn(kept, known).typed).toEqual({ name: "Example Events Ltd", address: "9 Sample Square\nExampletown", reference: "" });
    expect(fillIn(typeIn(kept, { name: "Tom Example", reference: "PO 14" }), known).typed).toEqual({ name: "Tom Example", address: "9 Sample Square\nExampletown", reference: "PO 14" });
    expect(fillIn(typeIn(kept, { name: " " }), known).typed.name).toBe("Example Events Ltd");
    expect(fillIn(kept, { ...known, name: null }).typed.name).toBe("Anna Example");
  });
});
