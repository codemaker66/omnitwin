import { afterEach, describe, expect, it } from "vitest";
import type { PromotionDraft } from "@omnitwin/types";
import { letPageGo } from "../../../lib/page-leave.js";
import { beginWords, typeIn as typeBillTo } from "../../bill-to/bill-to-form.js";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { forgetProposalMemory, rememberReply } from "../proposals/proposal-memory.js";
import { openTerms } from "../contract-terms/contract-terms-form.js";
import { restingWords, typeIn } from "../billing-details/billing-details-form.js";
import { openedWords, restingWords as restingPlan, typeIn as typePlan } from "../payment-plan/payment-plan-form.js";
import { venueWords } from "../venue-settings-form.js";
import {
  amendWords, forgetAllDeskWords, forgetDeskWords, hasUnsavedWords, keepWords, recallWords, unsavedRecords, unsavedWordsNamed, type DeskWords,
} from "../desk-words.js";
import { nightReviewRecord, type NightReviewWords, type ThingDraft } from "../nights/night-review-draft.js";

// ---------------------------------------------------------------------------
// Words typed in a desk's form: kept per person and record, named at Sign
// Out, and held against a reload only while any would be lost with the page.
// ---------------------------------------------------------------------------

const person: AuthUser = { id: "u1", email: "catherine@example.test", role: "sales", platformRole: "none", venueId: "v1", name: "Catherine Tait" };
const from: PromotionDraft = { bookingId: "h1", to: null, subject: "Your date", body: "Dear Jane," };
const email = (body: string, taken = false): DeskWords["email"] => ({ from, body, taken });

function reloadHeld(): boolean {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

afterEach(() => {
  forgetAllDeskWords();
  forgetProposalMemory();
  letPageGo(false);
  useAuthStore.getState().setUser(null);
});

describe("words typed in a desk's form", () => {
  it("are one person's, about one record, and nobody else's", () => {
    keepWords("u1", "email", "h1", email("Mine"));
    keepWords("u12", "email", "h1", email("Another's"));
    expect(recallWords("u1", "email", "h1")?.body).toBe("Mine");
    expect(recallWords("u12", "email", "h1")?.body).toBe("Another's");
    expect(recallWords("u1", "email", "h2")).toBeNull();
    expect(recallWords("u2", "email", "h1")).toBeNull();
    expect(unsavedWordsNamed("u1")).toEqual(["an email to a client"]);
    forgetDeskWords("u1");
    expect(recallWords("u1", "email", "h1")).toBeNull();
    expect(recallWords("u12", "email", "h1")?.body).toBe("Another's");
  });

  it("are named with how many there are, and not once they are in the person's own hands", () => {
    keepWords("u1", "email", "h1", email("One"));
    keepWords("u1", "email", "h2", email("Two"));
    expect(unsavedWordsNamed("u1")).toEqual(["2 emails to clients"]);
    keepWords("u1", "email", "h2", email("Two", true));
    expect(unsavedWordsNamed("u1")).toEqual(["an email to a client"]);
    expect(hasUnsavedWords("u1", "email", "h1")).toBe(true);
    expect(hasUnsavedWords("u1", "email", "h2")).toBe(false);
    keepWords("u1", "email", "h1", null);
    expect(unsavedWordsNamed("u1")).toEqual([]);
    expect(recallWords("u1", "email", "h2")?.body).toBe("Two");
  });

  it("in a reply to an enquiry are named once a person has changed it, or while nobody can tell whether it went", () => {
    useAuthStore.getState().setUser(person);
    const reply: DeskWords["reply"] = {
      enquiryId: "e1", title: "Fiona Baird", subject: "Your enquiry", body: "Dear Fiona,", touched: false, said: null, checkedAtMs: null,
      seen: { replyIds: [], firstResponseAt: null, proposalSentAt: null, status: "submitted" }, clientKey: "00000000-0000-4000-8000-0000000000c1", step: null, earlier: null, since: null,
    };
    keepWords("u1", "reply", "e1", reply);
    expect(unsavedWordsNamed("u1")).toEqual([]);
    expect(reloadHeld()).toBe(false);
    keepWords("u1", "reply", "e1", { ...reply, touched: true });
    expect(unsavedWordsNamed("u1")).toEqual(["a reply to an enquiry"]);
    expect(reloadHeld()).toBe(true);
    keepWords("u1", "reply", "e2", { ...reply, enquiryId: "e2", earlier: "unanswered" });
    expect(unsavedWordsNamed("u1")).toEqual(["2 replies to enquiries"]);
  });

  it("on the rota are named at Sign Out with the rest, and found again by the record they are about", () => {
    const staff: DeskWords["staff"] = { title: "Callum Reid's record", changes: [{ field: "phone", was: "", now: "07700 900123" }], sending: false, toldOf: null };
    const leave: DeskWords["leave"] = { title: "Leave for Callum Reid", draft: { from: "2026-10-07", to: "2026-10-08", reason: "leave", note: "" }, sending: false };
    keepWords("u1", "email", "h1", email("One"));
    keepWords("u1", "staff", "p1", staff);
    keepWords("u1", "staff", "p2", { ...staff, changes: [] });
    keepWords("u1", "leave", "p1", leave);
    keepWords("u2", "staff", "p3", staff);
    expect(unsavedWordsNamed("u1")).toEqual(["an email to a client", "a staff record", "leave for someone on the rota"]);
    expect(unsavedRecords("u1", "staff")).toEqual([{ record: "p1", words: staff }]);
    forgetDeskWords("u1");
    expect(unsavedRecords("u1", "leave")).toEqual([]);
    expect(unsavedRecords("u2", "staff")).toHaveLength(1);
  });

  it("in the venue's terms for agreements are named only while they differ from the saved ones", () => {
    // The page asks before a reload only while somebody is signed in.
    useAuthStore.getState().setUser(person);
    const saved = { terms: "1. A deposit holds the date.", revision: 1, updatedAt: "2026-12-01T10:00:00.000Z", updatedBy: "Catherine Tait" };
    keepWords("u1", "terms", "v1", openTerms(saved));
    expect(unsavedWordsNamed("u1")).toEqual([]);
    expect(reloadHeld()).toBe(false);
    keepWords("u1", "terms", "v1", { ...openTerms(saved), words: "1. A deposit holds the date. 2. No smoke machines." });
    expect(unsavedWordsNamed("u1")).toEqual(["the venue's terms for agreements"]);
    expect(reloadHeld()).toBe(true);
    forgetDeskWords("u1");
    expect(recallWords("u1", "terms", "v1")).toBeNull();
  });

  it("in the venue's usual payments are named once there is one, and not for the empty rows of a form just opened", () => {
    useAuthStore.getState().setUser(person);
    const opened = openedWords(restingPlan({ parts: null, revision: 0, updatedAt: null, updatedBy: null }));
    keepWords("u1", "plan", "v1", opened);
    expect([unsavedWordsNamed("u1"), reloadHeld()]).toEqual([[], false]);
    keepWords("u1", "plan", "v1", typePlan(opened, (opened.typed ?? []).map((row, at) => at === 0 ? { ...row, figure: "25" } : row)));
    expect([unsavedWordsNamed("u1"), reloadHeld()]).toEqual([["the venue's usual payments"], true]);
    forgetDeskWords("u1");
    expect(recallWords("u1", "plan", "v1")).toBeNull();
  });

  it("of where clients pay are the name and that numbers were typed, and never go to the device", () => {
    useAuthStore.getState().setUser(person);
    keepWords("u1", "payTo", "v1", { accountName: "Riverbank Rooms Ltd", numbers: true, begun: 1, sending: false });
    expect([unsavedWordsNamed("u1"), reloadHeld()]).toEqual([["the venue's bank details"], true]);
    const onTheDevice = [localStorage, sessionStorage].flatMap((store) => Array.from({ length: store.length }, (_one, at) => store.getItem(store.key(at) ?? "")));
    expect(onTheDevice.join("\n")).not.toContain("Riverbank");
    forgetDeskWords("u1");
    expect(recallWords("u1", "payTo", "v1")).toBeNull();
  });

  it("of whom to invoice are named by proposal, and not for the name that the form starts from", () => {
    useAuthStore.getState().setUser(person);
    const opened = beginWords({
      name: null, address: null, reference: null, revision: 0, givenBy: null, updatedAt: null, acceptedName: "Anna Example", asks: true, updatedBy: null, clearedAt: null, known: null, mayChange: true,
    });
    keepWords("u1", "billTo", "p1", opened);
    expect([unsavedWordsNamed("u1"), reloadHeld()]).toEqual([[], false]);
    keepWords("u1", "billTo", "p1", typeBillTo(opened, { address: "2 Sample Road" }));
    expect([unsavedWordsNamed("u1"), reloadHeld(), recallWords("u1", "billTo", "p2")]).toEqual([["a client's name and address for invoices"], true, null]);
    keepWords("u1", "billTo", "p2", typeBillTo(opened, { address: "3 Sample Road" }));
    expect(unsavedWordsNamed("u1")).toEqual(["2 clients' names and addresses for invoices"]);
    forgetDeskWords("u1");
    expect(recallWords("u1", "billTo", "p1")).toBeNull();
  });

  it("in the venue's billing details are named only while they differ from the saved ones", () => {
    useAuthStore.getState().setUser(person);
    const saved = restingWords({ legalName: "Example Rooms Ltd", billingAddress: null, companyNumber: null, billContact: null, vat: null, revision: 1, updatedAt: "2026-12-01T10:00:00.000Z", updatedBy: "Catherine Tait" });
    keepWords("u1", "onPaper", "v1", saved);
    expect(unsavedWordsNamed("u1")).toEqual([]);
    expect(reloadHeld()).toBe(false);
    keepWords("u1", "onPaper", "v1", typeIn(saved, { registered: "no" }));
    expect(unsavedWordsNamed("u1")).toEqual(["the venue's billing details"]);
    expect(reloadHeld()).toBe(true);
    forgetDeskWords("u1");
    expect(recallWords("u1", "onPaper", "v1")).toBeNull();
  });

  it("in the venue's rule for holds are named, and held over a reload, until they are let go", () => {
    useAuthStore.getState().setUser(person);
    const draft = { decideDays: "14", decideTime: "", nextStep: "", nextStepDaysBefore: "", fridayBefore: false };
    keepWords("u1", "holds", "v1", { draft, seen: 0 });
    expect(unsavedWordsNamed("u1")).toEqual(["the venue's rule for holds"]);
    expect(reloadHeld()).toBe(true);
    keepWords("u1", "holds", "v1", null);
    expect(unsavedWordsNamed("u1")).toEqual([]);
    expect(reloadHeld()).toBe(false);
  });

  it("on a night are named at Sign Out by how many nights have them, and kept apart by the night", () => {
    const wine: ThingDraft = { amount: "132", nothing: false, note: "", was: { charge: "", note: "" }, revision: 1, words: "3 × bottles of house red" };
    const words = (day: string): NightReviewWords => ({ venueId: "v1", day, things: { t1: wine } });
    keepWords("u1", "night", nightReviewRecord("v1", "2027-06-05"), words("2027-06-05"));
    expect(unsavedWordsNamed("u1")).toEqual(["what to charge for a night"]);
    keepWords("u1", "night", nightReviewRecord("v1", "2027-06-04"), words("2027-06-04"));
    expect(unsavedWordsNamed("u1")).toEqual(["2 nights with what to charge for them"]);
    expect(recallWords("u1", "night", nightReviewRecord("v1", "2027-06-04"))?.day).toBe("2027-06-04");
    expect(recallWords("u1", "night", nightReviewRecord("v2", "2027-06-04"))).toBeNull();
  });

  it("in the venue's details are named only while a box says something not stored", () => {
    const words = venueWords({ id: "v1", name: "Trades Hall", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null, spaces: [] });
    keepWords("u1", "venue", "v1", words);
    expect(unsavedWordsNamed("u1")).toEqual([]);
    keepWords("u1", "venue", "v1", { ...words, desk: { ...words.desk, form: { ...words.desk.form, name: "The Hall" } } });
    expect(unsavedWordsNamed("u1")).toEqual(["the venue's details"]);
    forgetDeskWords("u1");
    expect(recallWords("u1", "venue", "v1")).toBeNull();
  });

  it("are not the saves without an answer that are kept beside them, which are one person's and go with their words", () => {
    useAuthStore.getState().setUser(person);
    const lost: DeskWords["presses"] = [{ record: "v1/r1", from: "form/edit/r1/", ruleId: "r1", sent: { amount: 2950, seen: { amount: 2800 } } }];
    keepWords("u1", "presses", "v1", lost);
    expect(unsavedWordsNamed("u1")).toEqual([]);
    expect(reloadHeld()).toBe(false);
    expect(recallWords("u1", "presses", "v1")).toBe(lost);
    expect(recallWords("u2", "presses", "v1")).toBeNull();
    forgetDeskWords("u1");
    expect(recallWords("u1", "presses", "v1")).toBeNull();
  });

  it("can be changed by a late answer only while they are still kept", () => {
    keepWords("u1", "email", "h1", email("One"));
    amendWords("u1", "email", "h1", (words) => ({ ...words, taken: true }));
    expect(recallWords("u1", "email", "h1")).toEqual(email("One", true));
    keepWords("u1", "email", "h1", null);
    amendWords("u1", "email", "h1", (words) => ({ ...words, taken: false }));
    expect(recallWords("u1", "email", "h1")).toBeNull();
  });

  it("hold a reload while any are unsaved and someone is signed in, and let it go once none are", () => {
    useAuthStore.getState().setUser(person);
    expect(reloadHeld()).toBe(false);
    keepWords("u1", "email", "h1", email("One"));
    expect(reloadHeld()).toBe(true);
    useAuthStore.getState().setUser(null);
    expect(reloadHeld()).toBe(false);
    useAuthStore.getState().setUser(person);
    letPageGo(true);
    expect(reloadHeld()).toBe(false);
    letPageGo(false);
    keepWords("u1", "email", "h1", email("One", true));
    expect(reloadHeld()).toBe(false);
  });

  it("go on holding a reload when the Proposals desk's have gone, and its own when these have", () => {
    useAuthStore.getState().setUser(person);
    keepWords("u1", "email", "h1", email("One"));
    rememberReply("u1", "p1", "A reply");
    rememberReply("u1", "p1", "");
    expect(reloadHeld()).toBe(true);
    rememberReply("u1", "p1", "A reply");
    keepWords("u1", "email", "h1", null);
    expect(reloadHeld()).toBe(true);
    rememberReply("u1", "p1", "");
    expect(reloadHeld()).toBe(false);
  });
});
