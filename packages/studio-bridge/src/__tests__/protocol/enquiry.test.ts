import { GUEST_ENQUIRY_LIMITS, GuestEnquiryEmailSchema, GuestEnquirySchema } from "@omnitwin/types/enquiry";
import { digestOfEnquiryKey } from "@omnitwin/types/plan-enquiry-key";
import { describe, expect, it } from "vitest";
import { NOBODY } from "../../core/records/scope.js";
import { asksAfter, enquiryFrom, enquiryText, ENQUIRY_LIMITS, isAddress, NO_ENQUIRY, NO_WORDS, onEnquiry, overBy, type Enquired, type EnquiryEvent, type EnquiryState, type EnquiryStop, type EnquiryWords, type PlanStands } from "../../core/protocol/enquiry.js";
import type { Heard } from "../../core/protocol/answers.js";
import { PLAN } from "../../model/protocol/made-up.js";

// ---------------------------------------------------------------------------
// An enquiry that brings its plan, by itself (contract 6.1): one press is one
// enquiry, however often it is asked for; the page says that it went or that it
// did not only where the platform has said so; and what somebody typed is gone
// from the page and from the tab once it has arrived.
// ---------------------------------------------------------------------------

const START = Date.parse("2026-12-24T12:00:00.000Z");
const at = (seconds: number): string => new Date(START + seconds * 1_000).toISOString();
const DIGEST = "a".repeat(64), OTHER = "b".repeat(64);
const VERSION = { revision: 4, digest: DIGEST, removals: 0 } as const;
const ELLA: EnquiryWords = { email: "ella@example.com", name: "Ella Reid", phone: "0141 496 0000", message: "Can we visit before we decide?" };
const stands = (more: Partial<PlanStands> = {}): PlanStands => ({ why: null, seen: DIGEST, saved: { configurationId: PLAN, plan: VERSION, date: "2027-05-14", guests: 96 }, ...more });
const UNSAVED = stands({ saved: null });

const refused = (status: number, code: string, details: unknown = null, more: object = {}): Heard => ({ kind: "response", status, isJson: true, json: { error: "No.", code, details, ...more } });
const NOTHING: Heard = { kind: "none", why: "timeout" };
const SENT_AT = "2026-12-24T12:00:01.000Z", LATER = "2026-12-24T12:00:07.000Z";
/** What the plan names a press by: the first of a desk, its second, and another tab's. */
const [ONE, TWO, ANOTHERS] = ["key 1", "key 2", "another tab's"].map(digestOfEnquiryKey) as [string, string, string];
const ARRIVED: Heard = { kind: "response", status: 201, isJson: true, json: { data: {
  enquiryId: "b0000000-0000-4000-8000-000000000009", message: "Thank you! We'll be in touch soon.",
  plan: { snapshot: { version: 1, revision: 4, contentDigest: DIGEST, frozenAt: SENT_AT, created: true }, sentAt: SENT_AT, name: "Ella’s wedding", reviewStatus: "draft", replayed: false },
} } };

type Told = EnquiryEvent extends infer One ? One extends EnquiryEvent ? Omit<One, "at"> : never : never;
/** One enquiry from its form to its end, with everything that it has asked the page to do. */
class Desk {
  state: EnquiryState = NO_ENQUIRY;
  readonly effects: Enquired["effects"][number][] = [];
  private keys = 0;

  /** `seconds`: when, counted from the beginning. */
  tell(event: Told, seconds = 0): this {
    const told = onEnquiry(this.state, { ...event, at: at(seconds) });
    this.state = told.state;
    this.effects.push(...told.effects);
    return this;
  }
  open(questions = ""): this { return this.tell({ type: "opened", questions }); }
  press(words: EnquiryWords = ELLA, { seconds = 0, how = stands(), online = true, trap = "", openMs = 9_000 }: { readonly seconds?: number; readonly how?: PlanStands; readonly online?: boolean; readonly trap?: string; readonly openMs?: number | null } = {}): this {
    this.keys += 1;
    return this.tell({ type: "pressed", key: `key ${String(this.keys)}`, words, trap, openMs, online, stands: how }, seconds);
  }
  hears(answer: Heard, seconds = 1): this { return this.tell({ type: "answered", request: this.state.requests, answer }, seconds); }
  get asked() { return this.effects.flatMap((effect) => (effect.type === "ask" ? [effect] : [])); }
  /** The wait it has asked for last, in seconds. */
  get wait(): number | null { return this.effects.flatMap((effect) => (effect.type === "wait" ? [effect.afterMs / 1_000] : [])).at(-1) ?? null; }
  get says(): readonly unknown[] { return [this.state.step, this.state.why]; }
}
const desk = (): Desk => new Desk().open();
/** Whoever wrote it is not here any more. */
const LEFT: Told = { type: "over", isHere: false, isRead: false, went: null };

describe("what somebody writes in an enquiry", () => {
  it("each field takes what the platform takes, and no more, counted as it counts", () => {
    expect(ENQUIRY_LIMITS).toEqual({ email: 255, name: GUEST_ENQUIRY_LIMITS.nameLength, phone: GUEST_ENQUIRY_LIMITS.phoneLength, message: GUEST_ENQUIRY_LIMITS.messageLength });
    for (const field of ["name", "phone", "message"] as const) {
      for (const one of ["a", "😀"]) {
        for (const count of [ENQUIRY_LIMITS[field], ENQUIRY_LIMITS[field] + 1]) {
          const text = one.repeat(count);
          expect(overBy(field, text) === 0, `${field}, ${String(count)} times ${one}`).toBe(GuestEnquirySchema.safeParse({ configurationId: PLAN, email: ELLA.email, [field]: text }).success);
        }
      }
    }
  });

  it.each([
    "ella@example.com", "Ella.Reid@Example.COM", "o'neil@example.com", "-a@example.com", "a-@example.com", 
    "a.@example.com", ".a@example.com", "a..b@example.com", "a'@example.com", "ella@example", "ella@example.c", "ella@exam_ple.com", "ella@example..com", "ella@example.com.", "ella example.com", "ella@@example.com",
    "ella reid@example.com", "ella@exa mple.com", "ä@example.com", "a@exämple.com", "ella@example.c0m", "ella@127.0.0.1", "Ella <ella@example.com>", "ella@example.com, tom@example.com", "@example.com", "", "a",
    `${"a".repeat(243)}@example.com`, `${"a".repeat(244)}@example.com`,
    ...[["ella+wedding", "example.co.uk"], ["a", "b.co"], ["a_b", "example.museum"], ["a", "ex-.com"], ["ella", "-example.com"]].map((parts) => parts.join("@")),
  ])("%s is an address here exactly where it is one to the platform", (address) => {
    expect(isAddress(address)).toBe(GuestEnquiryEmailSchema.safeParse(address).success);
  });

  it("a long wrong address is refused at once", () => {
    const before = performance.now();
    expect(isAddress(`${"a.".repeat(60_000)}@`)).toBe(false);
    expect(isAddress(`${"a".repeat(60_000)}!`)).toBe(false);
    expect(performance.now() - before).toBeLessThan(500);
  });

  it.each<[string, Partial<EnquiryWords>, EnquiryState["problem"]]>([
    ["no address", { email: "  " }, { field: "email", why: "missing" }],
    ["half an address", { email: "ella@example" }, { field: "email", why: "wrong" }],
    ["too long a name", { name: "E".repeat(201) }, { field: "name", why: "long" }],
    ["too long a number", { phone: "0".repeat(31) }, { field: "phone", why: "long" }],
    ["too long a message", { message: "a".repeat(2001) }, { field: "message", why: "long" }],
  ])("with %s nothing leaves, and the field says so until something else stands in it", (_what, words, problem) => {
    const one = desk().press({ ...ELLA, ...words });
    expect([one.asked, one.says, one.state.problem]).toEqual([[], ["asking", null], problem]);
    one.tell({ type: "kept", words: one.state.words });
    expect(one.state.problem).toEqual(problem);
    one.tell({ type: "kept", words: { ...one.state.words, name: one.state.words.name === "Ella" ? "E" : "Ella", email: "e", phone: "1", message: "a" } });
    expect(one.state.problem).toBeNull();
  });

  it("their questions for the venue begin the message, and what they have written themselves is never lost", () => {
    const one = desk().tell({ type: "shut" }).open("Can we visit?");
    expect(one.state.words.message).toBe("Can we visit?");
    // The same questions, once more.
    one.tell({ type: "kept", words: { ...NO_WORDS, message: "Can we visit? On a Monday." } }).tell({ type: "shut" }).open("Can we visit?");
    expect(one.state.words.message).toBe("Can we visit? On a Monday.");
    // Others by now, and the message has words of their own.
    one.tell({ type: "shut" }).open("Is there a lift?");
    expect(one.state.words.message).toBe("Can we visit? On a Monday.\n\nIs there a lift?");
    // Others again, and nothing else was written.
    const other = desk().tell({ type: "shut" }).open("Can we visit?").tell({ type: "shut" }).open("Is there a lift?");
    expect(other.state.words.message).toBe("Is there a lift?");
    expect(other.tell({ type: "shut" }).open("").state.words.message).toBe("");
  });

  it("one that the page itself has taken out again comes back with what they ask for: only their own hand keeps a question away", () => {
    const one = desk().tell({ type: "shut" }).open("What does it cost?\n\nIs there a cloakroom?").tell({ type: "shut" }).open("Is there a cloakroom?");
    expect(one.state.words.message).toBe("Is there a cloakroom?");
    one.tell({ type: "kept", words: { ...ELLA, message: "My own words." } }).tell({ type: "shut" }).open("What does it cost?\n\nIs there a cloakroom?");
    expect(one.state.words.message).toBe("My own words.\n\nWhat does it cost?");
  });

  it("of questions that were there before only the new ones come, and none that they have taken out", () => {
    const one = desk().tell({ type: "shut" }).open("Can we visit?\nIs there a lift?");
    one.tell({ type: "kept", words: { ...NO_WORDS, message: "We are 80.\nCan we visit?" } }).tell({ type: "shut" }).open("Can we visit?\nIs there a lift?\nWhere do we park?");
    expect(one.state.words.message).toBe("We are 80.\nCan we visit?\n\nWhere do we park?");
    // Emptied by them, it stays empty, also where there were none for a while, and one that is new begins at the first line of it.
    one.tell({ type: "kept", words: NO_WORDS }).tell({ type: "shut" }).open("Can we visit?");
    expect([one.state.words.message, one.tell({ type: "shut" }).open("").tell({ type: "shut" }).open("Can we visit?").state.words.message]).toEqual(["", ""]);
    expect(one.tell({ type: "shut" }).open("Is it warm?").state.words.message).toBe("Is it warm?");
    // What they have asked there already in the same words is not asked once more.
    expect(desk().tell({ type: "kept", words: { ...NO_WORDS, message: "Hello. Is there a lift?" } }).tell({ type: "shut" }).open("Is there a lift?\nIs it warm?").state.words.message).toBe("Hello. Is there a lift?\n\nIs it warm?");
    // The page may have been loaded again meanwhile.
    const later = enquiryFrom(enquiryText(desk().tell({ type: "shut" }).open("Can we visit?").tell({ type: "kept", words: { ...NO_WORDS, message: "Hello" } }).state, "nobody"), "nobody", at(9));
    expect(onEnquiry(later.state, { type: "opened", at: at(10), questions: "Can we visit?" }).state.words.message).toBe("Hello");
  });

  it("a line that this page put there goes once the plan asks for something else, so that the venue never reads two numbers of one thing", () => {
    const [THREE, FOUR] = ["Meals and access so far: 3 vegetarian.", "Meals and access so far: 4 vegetarian."] as [string, string];
    const one = new Desk().open(`Can we visit?\n${THREE}`), mine = `Can we visit?\n${THREE}\n\nWe are 80.`;
    one.tell({ type: "kept", words: { ...NO_WORDS, message: mine } }).tell({ type: "shut" });
    expect(one.open(`Can we visit?\n${FOUR}`).state.words.message).toBe(`Can we visit?\n\nWe are 80.\n\n${FOUR}`);
    // And back: what the page itself took out may be asked again.
    expect(one.tell({ type: "shut" }).open(THREE).state.words.message).toBe(`We are 80.\n\n${THREE}`);
    // What they have changed in it is theirs.
    const own = new Desk().open(THREE).tell({ type: "kept", words: { ...NO_WORDS, message: `${THREE} And one more.` } }).tell({ type: "shut" }).open("");
    expect(own.state.words.message).toBe(`${THREE} And one more.`);
    // No gap stays where it stood.
    const between = new Desk().open(THREE).tell({ type: "kept", words: { ...NO_WORDS, message: `We are 80.\n\n${THREE}\n\nMany thanks` } }).tell({ type: "shut" }).open("");
    expect(between.state.words.message).toBe("We are 80.\n\nMany thanks");
    // With nothing of theirs beside it nothing is left.
    expect(new Desk().open(THREE).tell({ type: "shut" }).open("").state.words.message).toBe("");
  });
});

describe("one press is one enquiry", () => {
  it("it takes the version on the screen, what was typed, and the day and the guests of the plan", () => {
    const one = desk().press({ email: "  ella@example.com ", name: " Ella\u0000 Reid ", phone: "", message: " Can we visit?\n" }, { trap: "http://example.com", openMs: 12_345 });
    expect(one.says).toEqual(["sending", null]);
    expect(one.asked).toEqual([{ type: "ask", request: 1, key: "key 1", body: { configurationId: PLAN, email: "ella@example.com", name: "Ella Reid", message: " Can we visit?\n", eventDate: "2027-05-14", guestCount: 96, trap: "http://example.com", openMs: 12_345, plan: VERSION } }]);
    // It is in the tab before it leaves.
    expect(one.effects.at(-2)).toEqual({ type: "keep" });
  });

  it.each<[string, PlanStands["saved"], object]>([
    ["nobody has said when, nor how many come", { configurationId: PLAN, plan: VERSION, date: "", guests: null }, {}],
    ["more come than the platform can note", { configurationId: PLAN, plan: VERSION, date: "", guests: 10_001 }, {}],
    ["as many as it can", { configurationId: PLAN, plan: VERSION, date: "", guests: GUEST_ENQUIRY_LIMITS.guestCount }, { guestCount: 10_000 }],
  ])("%s", (_what, saved, more) => {
    const one = desk().press({ ...NO_WORDS, email: ELLA.email, message: " \n" }, { how: stands({ saved }), openMs: null });
    expect(one.asked[0]?.body).toEqual({ configurationId: PLAN, email: ELLA.email, trap: "", plan: VERSION, ...more });
    expect(GuestEnquirySchema.safeParse(one.asked[0]?.body).success).toBe(true);
  });

  it("a second press while it goes does nothing, nor does anything typed then", () => {
    const one = desk().press();
    one.press({ ...ELLA, message: "Another" }).tell({ type: "kept", words: { ...ELLA, message: "Another" } });
    expect([one.asked.length, one.state.words]).toEqual([1, ELLA]);
  });

  it("a press waits for the last change to be saved, and then takes what was on the screen", () => {
    const one = desk().press(ELLA, { how: UNSAVED });
    expect([one.says, one.asked, one.wait]).toEqual([["saving-first", null], [], 10]);
    // Told the same again, it stays the very same: the page shows itself anew only when something has changed.
    const { state } = one;
    expect(one.tell({ type: "stands", stands: UNSAVED }, 2).state).toBe(state);
    expect(one.wait).toBe(8);
    one.tell({ type: "stands", stands: stands() }, 3);
    expect([one.says, one.asked.length]).toEqual([["sending", null], 1]);
  });

  it("one that was made before the page had looked at the last change takes what the first look finds", () => {
    const one = desk().press(ELLA, { how: stands({ saved: null, seen: null }) });
    one.tell({ type: "stands", stands: stands({ saved: null, seen: null }) }).tell({ type: "stands", stands: UNSAVED });
    // What comes after it does not go with it.
    one.tell({ type: "stands", stands: stands({ saved: null, seen: OTHER }) });
    expect(one.tell({ type: "stands", stands: stands({ seen: OTHER, saved: { configurationId: PLAN, plan: { ...VERSION, revision: 5, digest: OTHER }, date: "", guests: null } }) }).says).toEqual(["stopped", "moved"]);
    expect(one.asked).toEqual([]);
  });

  it("a change that is not saved within ten seconds stops it, and what was typed stays", () => {
    // A page that slept hears that it is saved before it hears that its time is over.
    const slept = desk().press(ELLA, { how: UNSAVED }).tell({ type: "stands", stands: stands() }, 240);
    expect([slept.says, slept.asked]).toEqual([["stopped", "failed"], []]);
    // Nor can a clock that was put back meanwhile say that it is not.
    expect(desk().press(ELLA, { how: UNSAVED }).tell({ type: "stands", stands: stands() }, -3_600).says).toEqual(["stopped", "failed"]);
    expect(desk().press(ELLA, { how: UNSAVED }).tell({ type: "stands", stands: stands() }, 9).says).toEqual(["sending", null]);
    const one = desk().press(ELLA, { how: UNSAVED }).tell({ type: "stands", stands: UNSAVED }, 10);
    expect([one.says, one.state.words, one.asked]).toEqual([["stopped", "not-saved"], ELLA, []]);
    // Saved later, it does not go by itself.
    expect(one.tell({ type: "stands", stands: stands() }, 11).asked).toEqual([]);
    expect(one.press(ELLA, { seconds: 12 }).asked.map(({ key }) => key)).toEqual(["key 2"]);
  });

  it.each<EnquiryStop>(["empty", "moved", "words-removed", "words-in-doubt", "already-there", "not-open", "no-access", "gone", "failed"])("nothing leaves a plan that cannot go: %s", (why) => {
    const one = desk().press(ELLA, { how: stands({ why, saved: null }) });
    expect([one.says, one.asked, one.state.words]).toEqual([["stopped", why], [], ELLA]);
  });

  it("one that comes within three seconds of the form waits for the rest of them: the platform takes a quicker one for a program's, and tells nobody", () => {
    const one = desk().press(ELLA, { openMs: 800 });
    expect([one.says, one.asked, one.wait]).toEqual([["saving-first", null], [], 2.2]);
    // The page may show itself meanwhile, or be looked at again: nothing leaves before the time is over.
    expect([one.tell({ type: "stands", stands: stands() }, 1).asked, one.wait]).toEqual([[], 1.2]);
    expect(one.tell({ type: "looked-again" }, 1.5).asked).toEqual([]);
    one.tell({ type: "stands", stands: stands() }, 2.2);
    expect([one.asked.length, one.asked[0]?.body.openMs]).toEqual([1, 3_000]);
    expect(one.hears(ARRIVED, 3).says).toEqual(["sent", null]);
    expect(desk().press(ELLA, { openMs: 3_000 }).asked[0]?.body.openMs).toBe(3_000);
  });

  it("a change in the rest of those three seconds is not sent, nor does the plan go without it", () => {
    const one = desk().press(ELLA, { openMs: 800 }).tell({ type: "stands", stands: stands({ seen: null, saved: null }) }, 1);
    expect(one.says).toEqual(["saving-first", null]);
    one.tell({ type: "stands", stands: stands({ seen: OTHER, saved: { configurationId: PLAN, plan: { ...VERSION, revision: 5, digest: OTHER }, date: "", guests: null } }) }, 2);
    expect([one.says, one.asked, one.state.words]).toEqual([["stopped", "moved"], [], ELLA]);
  });

  it("what the platform refused is over with the next press: what stops that one is this page's own", () => {
    const one = desk().press().hears(refused(409, "SENDING_NOT_OPEN"), 1);
    expect(one.state.isRefused).toBe(true);
    expect([one.press(ELLA, { online: false, seconds: 5 }).says, one.state.isRefused]).toEqual([["stopped", "offline"], false]);
  });

  it("with no connection it stops at once, and says so", () => {
    expect(desk().press(ELLA, { online: false }).says).toEqual(["stopped", "offline"]);
    expect(desk().press(ELLA, { online: false, how: UNSAVED }).says).toEqual(["stopped", "offline"]);
    // What stands in the way whether there is one or not comes first.
    expect(desk().press(ELLA, { online: false, how: stands({ why: "empty", saved: null }) }).says).toEqual(["stopped", "empty"]);
  });
});

describe("what became of it", () => {
  it("it has arrived: the page says when and where the answer goes, and what was typed is gone", () => {
    const one = desk().press().hears(ARRIVED);
    expect(one.says).toEqual(["sent", null]);
    expect(one.state).toMatchObject({ isOpen: true, words: NO_WORDS, press: null, unsaid: null, sent: { at: SENT_AT, revision: 4, words: ELLA }, went: { at: SENT_AT, revision: 4, by: ONE } });
    expect(enquiryText(one.state, "nobody")).toBeNull();
    // The plan is read too: the other tabs learn from its record that this one went.
    expect(one.effects.slice(-3)).toEqual([{ type: "keep" }, { type: "check-plan" }, { type: "read-plan" }]);
    // Closed, the address is gone from the page too, and what went is known still.
    one.tell({ type: "shut" });
    expect([JSON.stringify(one.state).includes("ella"), one.state.went]).toEqual([false, { at: SENT_AT, revision: 4, by: ONE }]);
  });

  it("what the page has read of the last one it knows from then on, whatever older record is read after it", () => {
    const [first, second] = [{ at: SENT_AT, revision: 4, by: ONE }, { at: new Date(Date.parse(SENT_AT) + 60_000).toISOString(), revision: 5, by: ANOTHERS }];
    const one = desk(), before = one.effects.length;
    one.tell({ type: "read", went: first }).tell({ type: "read", went: second }).tell({ type: "read", went: first }).tell({ type: "read", went: null });
    expect([one.state.went, one.effects.length]).toEqual([second, before]);
  });

  it("the address was a wrong one: what they wrote is there again, and goes as another enquiry", () => {
    const one = desk().press().hears(ARRIVED).tell({ type: "put-right" }, 5);
    expect([one.says, one.state.words, one.state.sent, one.state.went]).toEqual([["asking", null], ELLA, null, { at: SENT_AT, revision: 4, by: ONE }]);
    expect(one.press({ ...ELLA, email: "ella.reid@example.com" }, { seconds: 6 }).asked.map(({ key, body }) => [key, body.email])).toEqual([["key 1", ELLA.email], ["key 2", "ella.reid@example.com"]]);
    // Only from the page that says so, and only there for as long as they read it.
    const { state } = desk().press().hears(ARRIVED).tell({ type: "shut" }, 5);
    expect(onEnquiry(state, { type: "put-right", at: at(6) }).state).toBe(state);
  });

  it("they went back to the address and left it as it was: that has gone, and no more of it is kept than after any other", () => {
    const back = (): Desk => desk().press().hears(ARRIVED).tell({ type: "put-right" }, 5);
    for (const one of [back(), back().tell({ type: "kept", words: { ...ELLA, email: "ella@" } }, 6).tell({ type: "kept", words: ELLA }, 7)]) {
      expect(enquiryText(one.state, "nobody")).toBeNull();
      expect(one.tell({ type: "shut" }, 8).state).toEqual({ ...NO_ENQUIRY, went: { at: SENT_AT, revision: 4, by: ONE }, requests: 1 });
      expect(one.open().state.words).toEqual(NO_WORDS);
    }
    // Nor is it shown to copy once the plan is in an account.
    expect(back().tell({ type: "over", isHere: true, isRead: true, went: { at: SENT_AT, revision: 4, by: ONE } }, 6).state).toMatchObject({ isOpen: false, words: NO_WORDS });
    // Pressed as it was, it is on its way again: a page that is loaded again meanwhile has to know of it.
    expect(JSON.parse(enquiryText(back().press(ELLA, { seconds: 6 }).state, "nobody") ?? "null")).toMatchObject({ press: { key: "key 2" } });
    // What they have put right by then is theirs, and stays.
    const other = back().tell({ type: "kept", words: { ...ELLA, email: "ella.reid@example.com" } }, 6);
    expect([JSON.parse(enquiryText(other.state, "nobody") ?? "null"), other.tell({ type: "shut" }, 7).state.words.email]).toMatchObject([{ words: { email: "ella.reid@example.com" } }, "ella.reid@example.com"]);
  });

  it("a platform from before plans went along keeps the message alone, and no version is said to have gone", () => {
    const one = desk().press().hears({ kind: "response", status: 201, isJson: true, json: { data: { enquiryId: "1", message: "Thank you!" } } }, 7);
    expect([one.says, one.state.sent, one.state.went]).toEqual([["sent", null], { at: at(7), revision: null, words: ELLA }, null]);
  });

  it.each<[string, Heard]>([
    ["no answer", NOTHING], ["a connection cut", { kind: "none", why: "failed" }], ["an error over there", refused(500, "INTERNAL_ERROR")], ["somebody else's page", { kind: "response", status: 200, isJson: false, json: null }],
    ["a 201 that says nothing", { kind: "response", status: 201, isJson: true, json: { data: {} } }], ["a gateway", { kind: "response", status: 502, isJson: false, json: null }],
  ])("after %s it is asked for again under its key, letter for letter, and the first answer settles it", (_what, lost) => {
    const one = desk().press().hears(lost);
    expect([one.says, one.wait]).toEqual([["sending", null], 1]);
    one.tell({ type: "waited" }, 2);
    const [first, second] = one.asked;
    expect([one.asked.length, second?.key, second?.body]).toEqual([2, first?.key, first?.body]);
    expect(one.hears(ARRIVED, 3).says).toEqual(["sent", null]);
  });

  it("it is asked for ever less often, and not after two minutes: then nobody knows, and the page says that", () => {
    const one = desk().press();
    const waits: (number | null)[] = [];
    let seconds = 0;
    while (one.state.step === "sending" && waits.length < 20) {
      one.hears(NOTHING, seconds += 10);
      if (one.state.step !== "sending") break;
      waits.push(one.wait);
      one.tell({ type: "waited" }, seconds += one.wait ?? 0);
    }
    expect(waits).toEqual([1, 2, 5, 15, 30]);
    expect(one.says).toEqual(["stopped", "not-known"]);
    const { length } = one.asked;
    one.tell({ type: "waited" }, 400).tell({ type: "looked-again" }, 401).tell({ type: "stands", stands: stands() }, 402);
    expect(one.asked).toHaveLength(length);
    // Asked by themselves, it goes under the key it had, also when the plan has moved on.
    one.press(ELLA, { seconds: 500, how: stands({ saved: { configurationId: PLAN, plan: { ...VERSION, revision: 9, digest: OTHER }, date: "", guests: null }, seen: OTHER }) });
    expect([one.asked.at(-1)?.key, one.asked.at(-1)?.body]).toEqual([one.asked[0]?.key, one.asked[0]?.body]);
    expect(one.hears(ARRIVED, 501).says).toEqual(["sent", null]);
  });

  it("a phone that slept meanwhile sends nothing by itself when its time is over", () => {
    const one = desk().press().hears(NOTHING).tell({ type: "looked-again" }, 200);
    expect([one.says, one.asked.length]).toEqual([["stopped", "not-known"], 1]);
    // Nor where its clock was put back.
    const back = desk().press().hears(NOTHING).tell({ type: "looked-again" }, -200);
    expect([back.says, back.asked.length]).toEqual([["stopped", "not-known"], 1]);
  });

  it("it is asked for at once when somebody looks again, and only once", () => {
    const one = desk().press().hears(NOTHING).tell({ type: "looked-again" }, 2).tell({ type: "looked-again" }, 2);
    expect(one.asked).toHaveLength(2);
    // The timer that was set before rings while that asking is out.
    expect(one.tell({ type: "waited" }, 3).asked).toHaveLength(2);
  });

  it("the answer to an asking from before does not speak for a later one", () => {
    const one = desk().press().hears(NOTHING).tell({ type: "waited" }, 2);
    one.tell({ type: "answered", request: 1, answer: refused(409, "PLAN_MOVED") }, 3);
    expect(one.says).toEqual(["sending", null]);
  });

  it("other words after nobody knew are another enquiry, and what is said of the first stands until that one leaves", () => {
    const one = desk().press().hears(NOTHING).tell({ type: "looked-again" }, 200);
    one.tell({ type: "kept", words: { ...ELLA, email: "" } }, 201).press({ ...ELLA, email: "" }, { seconds: 202 });
    expect([one.says, one.state.problem]).toEqual([["stopped", "not-known"], { field: "email", why: "missing" }]);
    one.press({ ...ELLA, email: "tom@example.com" }, { seconds: 203 });
    expect([one.asked.length, one.asked.at(-1)?.key, asksAfter(one.state)]).toEqual([2, "key 3", false]);
    expect(one.hears(ARRIVED, 204).state).toMatchObject({ step: "sent", unsaid: null, sent: { words: { ...ELLA, email: "tom@example.com" } } });
  });

  it("a press asks after the first only while the words are the same", () => {
    const one = desk().press().hears(NOTHING).tell({ type: "looked-again" }, 200);
    expect(asksAfter(one.state)).toBe(true);
    // Neither a blank more nor a null character makes other words of them.
    expect(asksAfter(one.tell({ type: "kept", words: { ...ELLA, email: ` ${ELLA.email}\u0000` } }, 201).state)).toBe(true);
    for (const field of ["email", "name", "phone", "message"] as const) expect(asksAfter(one.tell({ type: "kept", words: { ...ELLA, [field]: "something else" } }, 202).state), field).toBe(false);
    expect(asksAfter(NO_ENQUIRY)).toBe(false);
  });

  describe("the plan is read for it, and says that one has gone since", () => {
    const WENT: Told = { type: "read", went: { at: LATER, revision: null, by: ONE } };
    const unknown = (): Desk => desk().press().hears(NOTHING).tell({ type: "looked-again" }, 200);

    it("it is asked for once nobody knows, and again when they look or open the form", () => {
      const reads = (one: Desk): number => one.effects.filter(({ type }) => type === "read-plan").length;
      const one = unknown();
      expect(reads(one)).toBe(1);
      expect(reads(one.tell({ type: "looked-again" }, 210))).toBe(2);
      expect(reads(one.tell({ type: "shut" }, 211).open())).toBe(3);
      // While it goes its own answer says it, and with nothing left to find out there is nothing to ask.
      expect([reads(desk().press().hears(NOTHING).tell({ type: "looked-again" }, 2)), reads(desk().tell({ type: "looked-again" }, 2))]).toEqual([0, 0]);
    });

    it("then that was theirs, and the form says so with the address, which can still be put right; or it stays shut", () => {
      const one = unknown().tell(WENT, 201);
      expect(one.state).toEqual({ ...NO_ENQUIRY, isOpen: true, step: "sent", sent: { at: LATER, revision: VERSION.revision, words: ELLA }, went: { at: LATER, revision: null, by: ONE }, requests: 1 });
      expect([enquiryText(one.state, "nobody"), one.tell({ type: "put-right" }, 202).state.words]).toEqual([null, ELLA]);
      const shut = unknown().tell({ type: "shut" }, 201).tell(WENT, 202);
      expect(shut.state).toEqual({ ...NO_ENQUIRY, went: { at: LATER, revision: null, by: ONE }, requests: 1 });
      expect(enquiryText(shut.state, "nobody")).toBeNull();
    });

    it("what they have changed since is still there to be sent", () => {
      const words = { ...ELLA, message: "We are 90 now." };
      const one = unknown().tell({ type: "kept", words }, 201).tell(WENT, 202);
      expect([one.says, one.state.words, one.state.unsaid, one.state.isOpen]).toEqual([["asking", null], words, null, true]);
      // Put back as it was, it is what has gone, and no more of it is kept than after any other.
      expect(enquiryText(one.tell({ type: "kept", words: ELLA }, 203).state, "nobody")).toBeNull();
    });

    it("another's is no sign of it, whenever that went, nor is any while it goes: a press still asks after this one", () => {
      const same = (one: Desk, by: string | null): void => {
        // That one went, and when, the page knows from then on: of the one that nobody can speak for it says nothing.
        const { state } = one, went = by === null ? null : { at: LATER, revision: null, by };
        expect(one.tell({ type: "read", went }, 202).state).toEqual({ ...state, went: went ?? state.went });
      };
      same(unknown(), null);
      same(desk().press().hears(NOTHING), ONE);
      same(desk(), ANOTHERS);
      const one = unknown();
      same(one, ANOTHERS);
      expect(one.press(ELLA, { seconds: 210 }).asked.map(({ key }) => key)).toEqual(["key 1", "key 1"]);
      // Of two that had no answer, the one that they are still told of is the last.
      const two = unknown().press({ ...ELLA, message: "Another." }, { seconds: 203 }).hears(NOTHING, 204).tell({ type: "looked-again" }, 400);
      same(two, ONE);
      expect(two.tell({ type: "read", went: { at: at(204), revision: null, by: TWO } }, 401).state).toMatchObject({ step: "sent", sent: { at: at(204) }, unsaid: null });
    });

    it("asked after once more, it is still told by the time of its first press", () => {
      const one = unknown().press(ELLA, { seconds: 210 }).hears(NOTHING, 220).tell({ type: "looked-again" }, 500);
      expect([one.says, one.state.unsaid?.at]).toEqual([["stopped", "not-known"], at(0)]);
    });
  });

  it.each<[string, Heard, EnquiryStop]>([
    ["the plan has moved on", refused(409, "PLAN_MOVED", { expectedRevision: 4, currentRevision: 5 }), "moved"],
    ["words were taken out of it", refused(409, "WORDS_REMOVED", { removals: 1, notesRemovedAt: null }), "words-removed"],
    ["the venue has it already", refused(409, "INVALID_TRANSITION", { sentAt: null }, { currentStatus: "submitted" }), "already-there"],
    ["it is not open", refused(409, "SENDING_NOT_OPEN"), "not-open"],
  ])("%s: nothing went, also where an earlier asking had no answer", (_what, answer, why) => {
    for (const isLostFirst of [false, true]) {
      const one = desk().press();
      if (isLostFirst) one.hears(NOTHING).tell({ type: "waited" }, 2);
      one.hears(answer, 3);
      expect([one.says, one.state.unsaid, one.state.words, one.effects.at(-1), one.state.isRefused]).toEqual([["stopped", why], null, ELLA, { type: why === "not-open" ? "read-plan" : "check-plan" }, true]);
      // A press after that is another enquiry.
      expect(one.press(ELLA, { seconds: 4 }).asked.at(-1)?.key).toBe("key 2");
    }
  });

  it.each<[string, Heard, EnquiryStop]>([
    ["the plan is not there", refused(404, "NOT_FOUND"), "gone"],
    ["it is not theirs", refused(403, "FORBIDDEN"), "no-access"],
    ["the key was another's", refused(409, "IDEMPOTENCY_KEY_REUSED"), "failed"],
  ])("%s: nothing went, but after an asking with no answer nobody can say so", (_what, answer, why) => {
    expect(desk().press().hears(answer).says).toEqual(["stopped", why]);
    const one = desk().press().hears(NOTHING).tell({ type: "waited" }, 2).hears(answer, 3);
    expect([one.says, one.state.unsaid?.key]).toEqual([["stopped", "not-known"], "key 1"]);
  });

  it("the platform takes a field differently than this page: it goes back to that field", () => {
    const one = desk().press().hears(refused(400, "VALIDATION_ERROR", [{ code: "custom", message: "No.", path: ["phone"] }]));
    expect([one.says, one.state.problem, one.state.words]).toEqual([["asking", null], { field: "phone", why: "wrong" }, ELLA]);
    expect(desk().press().hears(refused(400, "VALIDATION_ERROR", [{ code: "custom", message: "No.", path: ["plan", "digest"] }])).says).toEqual(["stopped", "failed"]);
  });

  it("somebody else was writing at that moment: it is asked for again, and nothing is said to have gone", () => {
    const one = desk().press().hears(refused(409, "RETRY"));
    expect([one.says, one.wait, one.state.unsaid]).toEqual([["sending", null], 1, null]);
    for (let seconds = 2; one.state.step === "sending" && seconds < 200; seconds += 10) one.tell({ type: "waited" }, seconds).hears(refused(409, "RETRY"), seconds + 1);
    // Nothing of it was ever kept, so that is what the page says.
    expect([one.says, one.state.unsaid]).toEqual([["stopped", "busy"], null]);
  });
});

describe("too many in an hour", () => {
  const TOO_MANY = refused(429, "RATE_LIMITED", { limit: "network", max: 60, retryAfterSeconds: 600 });

  it("it says until when, asks no more by itself, and may be pressed again then", () => {
    const one = desk().press().hears(TOO_MANY);
    expect([one.says, one.state.until, one.wait]).toEqual([["stopped", "busy"], { at: at(601), isHourly: true }, 600]);
    // Closed and opened again it still says so.
    one.tell({ type: "shut" }, 5).tell({ type: "opened", questions: "" }, 6);
    expect([one.says, one.state.until]).toEqual([["stopped", "busy"], { at: at(601), isHourly: true }]);
    one.tell({ type: "waited" }, 601);
    expect([one.says, one.state.until, one.asked.length, one.state.words]).toEqual([["asking", null], null, 1, ELLA]);
    // On a phone that slept the look comes before the timer.
    const slept = desk().press().hears(TOO_MANY).tell({ type: "looked-again" }, 600);
    expect(slept.says).toEqual(["stopped", "busy"]);
    expect([slept.tell({ type: "looked-again" }, 601).says, slept.state.until]).toEqual([["asking", null], null]);
  });

  it("closed meanwhile, it is over by itself too", () => {
    const one = desk().press().hears(TOO_MANY).tell({ type: "shut" }, 5).tell({ type: "waited" }, 601).tell({ type: "opened", questions: "" }, 602);
    expect(one.says).toEqual(["asking", null]);
  });

  it("a minute's flood of requests is not an hour's enquiries", () => {
    const limited = (limit: string): EnquiryState["until"] => desk().press().hears(refused(429, "RATE_LIMITED", { limit, max: 5, retryAfterSeconds: 40 })).state.until;
    expect(["plan", "email", "network", "posts"].map(limited)).toEqual([true, true, true, false].map((isHourly) => ({ at: at(41), isHourly })));
  });

  it("where it names no time, five minutes", () => {
    const one = desk().press().hears(refused(429, "RATE_LIMITED"));
    expect([one.says, one.state.until, one.wait]).toEqual([["stopped", "busy"], null, 300]);
  });

  it("after an asking with no answer it waits as long as it may, and else nobody knows", () => {
    const soon = desk().press().hears(NOTHING).tell({ type: "waited" }, 2).hears(refused(429, "RATE_LIMITED", { limit: "posts", max: 100, retryAfterSeconds: 20 }), 3);
    expect([soon.says, soon.wait]).toEqual([["sending", null], 20]);
    expect(soon.tell({ type: "waited" }, 23).hears(ARRIVED, 24).says).toEqual(["sent", null]);
    expect(desk().press().hears(NOTHING).tell({ type: "waited" }, 2).hears(TOO_MANY, 3).says).toEqual(["stopped", "not-known"]);
  });
});

describe("the form is closed", () => {
  it("before anything was pressed: what was typed is there when it is opened again", () => {
    const one = desk().tell({ type: "kept", words: ELLA }).tell({ type: "shut" });
    expect(one.open().state).toMatchObject({ isOpen: true, words: ELLA, step: "asking" });
  });

  it("while it goes: it goes on, and says by itself what became of it", () => {
    const one = desk().press().tell({ type: "shut" });
    expect([one.state.isOpen, one.says]).toEqual([false, ["sending", null]]);
    expect([one.hears(ARRIVED).state.isOpen, one.says]).toEqual([true, ["sent", null]]);
    // Opened again while it goes, there is that to read.
    const other = desk().press().tell({ type: "shut" }).open("Can we visit?");
    expect([other.state.isOpen, other.says, other.state.words]).toEqual([true, ["sending", null], ELLA]);
  });

  it("where nobody knows what became of it: the question stays", () => {
    const one = desk().press().hears(NOTHING).tell({ type: "looked-again" }, 200).tell({ type: "shut" }, 201);
    expect([one.state.isOpen, one.state.unsaid?.key]).toEqual([false, "key 1"]);
    expect(one.open().says).toEqual(["stopped", "not-known"]);
  });

  it("after it had stopped: opened again, it asks", () => {
    expect(desk().press(ELLA, { online: false }).tell({ type: "shut" }).open().says).toEqual(["asking", null]);
  });
});

describe("once it has left", () => {
  it("nothing that happens to the plan sends it again or stops it", () => {
    const one = desk().press();
    for (const how of [stands(), stands({ why: "gone", saved: null }), UNSAVED]) expect(onEnquiry(one.state, { type: "stands", at: at(3), stands: how })).toEqual({ state: one.state, effects: [] });
  });
});

describe("what stands in the tab", () => {
  const text = (one: Desk): string | null => enquiryText(one.state, "nobody");
  const again = (one: Desk, seconds = 5, person = "nobody"): Enquired => enquiryFrom(text(one), person, at(seconds));

  it("nothing, while nothing was typed", () => {
    expect(text(desk())).toBeNull();
    expect(enquiryFrom(null, "nobody", at(0))).toEqual({ state: NO_ENQUIRY, effects: [] });
  });

  it("what was typed is there after a reload, in a form that is closed", () => {
    const one = desk().tell({ type: "kept", words: ELLA });
    expect(again(one)).toEqual({ state: { ...NO_ENQUIRY, words: ELLA }, effects: [] });
  });

  it("a page loaded again while it goes asks at once under the same key, with the same words", () => {
    const one = desk().press(), told = again(one);
    expect(told.state).toMatchObject({ isOpen: true, step: "sending", unsaid: { key: "key 1" } });
    expect(told.effects.filter(({ type }) => type === "ask")).toEqual([{ ...one.asked[0], request: 1 }]);
  });

  it("one that was still held back had not left: that is what the next page says, and it goes by a new press", () => {
    const one = desk().press(ELLA, { openMs: 800 }), told = again(one, 1);
    expect([told.state.step, told.state.why, told.state.unsaid, told.effects.filter(({ type }) => type === "ask")]).toEqual(["stopped", "not-finished", null, []]);
    // Nor has it gone where the page slept through its time, nor where the plan went into an account meanwhile.
    expect(desk().press(ELLA, { openMs: 800 }).tell({ type: "stands", stands: stands() }, 300).says).toEqual(["stopped", "failed"]);
    expect(desk().press(ELLA, { openMs: 800 }).tell({ type: "over", isHere: true, isRead: false, went: null }, 1).says).toEqual(["stopped", "in-account"]);
    expect(desk().press(ELLA, { openMs: 800 }).tell(LEFT, 1).says).toEqual(["stopped", "signed-out"]);
  });

  it("two minutes later it asks nothing by itself, and says that nobody knows", () => {
    const told = again(desk().press(), 121);
    expect([told.state.step, told.state.why, told.state.isOpen, told.effects.filter(({ type }) => type === "ask")]).toEqual(["stopped", "not-known", true, []]);
  });

  it("where they had shut that already, it stays shut, and still there to be opened", () => {
    const one = desk().press().hears(NOTHING).tell({ type: "looked-again" }, 200);
    expect(again(one, 300).state.isOpen).toBe(true);
    const told = again(one.tell({ type: "shut" }, 201), 300);
    expect([told.state.step, told.state.why, told.state.isOpen, told.state.unsaid?.key]).toEqual(["stopped", "not-known", false, "key 1"]);
    // Shut while it still went, they have not been told yet.
    expect(again(desk().press().tell({ type: "shut" }, 1), 300).state.isOpen).toBe(true);
  });

  it("a press that had not left when the page went is not sent by the next one, which says so", () => {
    const told = again(desk().press(ELLA, { how: UNSAVED }));
    expect([told.state.step, told.state.why, told.state.words, told.effects.filter(({ type }) => type === "ask")]).toEqual(["stopped", "not-finished", ELLA, []]);
  });

  it("whoever left this tab for the sign-in by a press of theirs, and came back, goes on with it under the same key; and nobody else does", () => {
    const came = (one: Desk, by = NOBODY, cameBack = true): Enquired => enquiryFrom(enquiryText(one.state, by), "anna", at(5), cameBack);
    const out = came(desk().press());
    expect(out.effects.flatMap((effect) => (effect.type === "ask" ? [effect.key] : []))).toEqual(["key 1"]);
    expect(JSON.parse(enquiryText(out.state, "anna") ?? "null")).toMatchObject({ for: "anna" });
    // Only written so far: from now on it is hers in this tab.
    const begun = desk().tell({ type: "kept", words: ELLA });
    expect(came(begun)).toEqual({ state: { ...NO_ENQUIRY, words: ELLA }, effects: [{ type: "keep" }] });
    expect(came(begun, NOBODY, false).state).toEqual(NO_ENQUIRY);
    expect(came(begun, "ben").state).toEqual(NO_ENQUIRY);
  });

  it("nobody else is told of it, and it goes", () => {
    expect(again(desk().press(), 5, "anna")).toEqual({ state: NO_ENQUIRY, effects: [{ type: "keep" }] });
  });

  it.each(["", "null", "7", "[]", "{", `{"for":"nobody"}`, `{"for":"nobody","given":"","words":{"email":"a"},"press":null}`, `{"for":"nobody","given":"","words":{"email":"a","name":"","phone":"","message":""},"press":{"key":"k"}}`])("what is not ours, or was cut short, goes: %s", (left) => {
    expect(enquiryFrom(left, "nobody", at(0))).toEqual({ state: NO_ENQUIRY, effects: [{ type: "keep" }] });
  });

  it("whoever wrote it is not here any more: nothing of it is left, and the version that went is still known", () => {
    const one = desk().press().hears(ARRIVED).tell({ type: "shut" }).open().tell({ type: "kept", words: ELLA }).tell(LEFT);
    expect([one.state, text(one)]).toEqual([{ ...NO_ENQUIRY, went: { at: SENT_AT, revision: 4, by: ONE }, requests: 1 }, null]);
    // Something was out: it is said that nobody knows, without a word of theirs, and an answer brings none of it back.
    const out = desk().press().tell(LEFT);
    for (const one of [out, out.tell(LEFT, 1), out.hears(ARRIVED, 2)]) expect(one.state).toEqual({ ...NO_ENQUIRY, isOpen: true, step: "stopped", why: "signed-out-since", leftOut: { by: ONE, before: null, revision: 4 }, requests: 1 });
    expect(text(out)).toBeNull();
    // They are back: the plan tells them, and of another's it is no sign.
    const back = (one: Desk, by: string | null, isRead = true): Desk => one.tell({ type: "over", isHere: true, isRead, went: by === null ? null : { at: SENT_AT, revision: null, by } }, 4);
    expect(back(desk().press().tell(LEFT), ONE).state).toEqual({ ...NO_ENQUIRY, isOpen: true, step: "sent", sent: { at: SENT_AT, revision: 4, words: null }, went: { at: SENT_AT, revision: null, by: ONE }, requests: 1 });
    expect(back(desk().press().tell(LEFT), null, false).says).toEqual(["stopped", "signed-out-since"]);
    expect(back(desk().press().tell(LEFT), null).says).toEqual(["stopped", "in-account"]);
    expect(back(desk().press().tell(LEFT), ANOTHERS).says).toEqual(["stopped", "in-account-unsaid"]);
    expect(out.tell({ type: "shut" }, 3).tell(LEFT, 4).state).toEqual({ ...NO_ENQUIRY, requests: 1 });
    // Before it could leave, it was not sent.
    expect(desk().press(ELLA, { how: UNSAVED }).tell(LEFT).state).toEqual({ ...NO_ENQUIRY, isOpen: true, step: "stopped", why: "signed-out" });
  });

  it("back at a plan that is still theirs to send so, the plan says that it went; and what they have begun anew since stays", () => {
    const WENT: Told = { type: "read", went: { at: SENT_AT, revision: null, by: ONE } };
    expect(desk().press().tell(LEFT).tell(WENT, 5).state).toEqual({ ...NO_ENQUIRY, isOpen: true, step: "sent", sent: { at: SENT_AT, revision: 4, words: null }, went: { at: SENT_AT, revision: null, by: ONE }, requests: 1 });
    const next = { ...ELLA, message: "And a piano?" }, begun = desk().press().tell(LEFT).tell({ type: "kept", words: next }, 5).tell(WENT, 6);
    expect([begun.says, begun.state.words, begun.state.leftOut, begun.state.isOpen]).toEqual([["asking", null], next, null, true]);
    // Once they have shut that, or pressed anew, what is said is of what they do now.
    const again = desk().press().tell(LEFT).tell({ type: "shut" }, 5).open().tell(WENT, 6);
    expect([again.says, again.state.sent]).toEqual([["asking", null], null]);
    const pressed = desk().press().tell(LEFT).press(NO_WORDS, { seconds: 5 }).tell(WENT, 6);
    expect([pressed.says, pressed.state.problem]).toEqual([["asking", null], { field: "email", why: "missing" }]);
    // Another's says nothing of theirs.
    expect(desk().press().tell(LEFT).tell({ type: "read", went: { at: SENT_AT, revision: null, by: ANOTHERS } }, 5).says).toEqual(["stopped", "signed-out-since"]);
  });
});

describe("the plan goes into an account while something of it is on its way", () => {
  /** `by`: the press that went last. */
  const theirs = (by: string | null, isRead = true, went = LATER): Told => ({ type: "over", isHere: true, isRead, went: by === null ? null : { at: went, revision: null, by } });

  it.each<[string, (one: Desk) => Desk]>([
    ["it is out", (one) => one],
    ["it had no answer, and is asked for again", (one) => one.hears({ kind: "none", why: "timeout" })],
    ["nobody knew what had become of it", (one) => one.hears({ kind: "none", why: "timeout" }).tell({ type: "waited" }, 400)],
    ["and they had shut the form", (one) => one.hears({ kind: "none", why: "timeout" }).tell({ type: "waited" }, 400).tell({ type: "shut" }, 401)],
  ])("%s: nothing is said before the plan has been read again, and then that it is there, or that it is not", (_what, until) => {
    const there = until(desk().press()), before = there.state;
    expect(there.tell(theirs(null, false), 402).state).toBe(before);
    there.tell(theirs(ONE), 403);
    expect(there.state).toMatchObject({ isOpen: true, step: "sent", sent: { at: LATER, revision: VERSION.revision, words: ELLA }, went: { at: LATER, by: ONE }, words: NO_WORDS, unsaid: null });
    // It stands there for as long as they read it, and nothing of it afterwards.
    expect(there.tell(theirs(ONE), 404).state.step).toBe("sent");
    expect(enquiryText(there.tell({ type: "shut" }, 405).state, "nobody")).toBeNull();
    const none = until(desk().press()).tell(theirs(null), 403);
    expect(none.state).toMatchObject({ isOpen: true, step: "stopped", why: "in-account", unsaid: null, sent: null, words: { ...NO_WORDS, message: ELLA.message } });
    const said = none.state;
    expect(none.tell(theirs(null), 404).state).toBe(said);
    expect(enquiryText(none.tell({ type: "shut" }, 405).tell(theirs(null), 406).state, "nobody")).toBeNull();
  });

  it.each<[string, (one: Desk) => Desk]>([
    ["with the form open", (one) => one],
    ["with the form shut", (one) => one.tell({ type: "shut" }, 402)],
  ])("it had gone, and they had begun another message since: that is there to copy, and not taken for sent, %s", (_what, until) => {
    const next = { ...ELLA, message: "Can we visit before we decide? And is there a lift?" };
    const one = until(desk().press().hears(NOTHING).tell({ type: "waited" }, 400).tell({ type: "kept", words: next }, 401)).tell(theirs(ONE), 403);
    expect(one.state).toMatchObject({ isOpen: true, step: "stopped", why: "in-account-since", words: { ...NO_WORDS, message: next.message }, went: { at: LATER, by: ONE }, unsaid: null });
  });

  it("a message that was begun is there to copy, also where the form had been shut; once read it is gone", () => {
    const one = desk().tell({ type: "kept", words: ELLA }).tell({ type: "shut" }).tell(theirs(null), 5);
    expect(one.state).toMatchObject({ isOpen: true, step: "stopped", why: "in-account", words: { ...NO_WORDS, message: ELLA.message } });
    expect(enquiryText(one.tell({ type: "shut" }, 6).state, "nobody")).toBeNull();
    const { state } = one.tell(theirs(null), 7);
    expect([state.isOpen, state.words]).toEqual([false, NO_WORDS]);
    // Their questions for the venue stand in the plan as well.
    expect(desk().tell({ type: "shut" }).open("Can we visit?").tell({ type: "shut" }).tell(theirs(null), 5).state).toMatchObject({ isOpen: false, words: NO_WORDS });
  });

  it("a message that was begun after one that went: the page says that one went, and nothing since", () => {
    const next = { ...ELLA, message: "And a piano?" }, says = { isOpen: true, step: "stopped", why: "in-account-since", words: { ...NO_WORDS, message: next.message } };
    const one = desk().press().hears(ARRIVED).tell({ type: "shut" }, 2).open().tell({ type: "kept", words: next }, 3).tell(theirs(ONE, true, SENT_AT), 4);
    expect(one.state).toMatchObject({ ...says, went: { at: SENT_AT } });
    const { state } = one;
    expect(one.tell(theirs(ONE, true, SENT_AT), 5).state).toBe(state);
    expect([one.tell({ type: "shut" }, 6).state, enquiryText(one.state, "nobody")]).toEqual([{ ...NO_ENQUIRY, went: state.went, requests: state.requests }, null]);
    // The plan tells of it in the very moment in which it is in the account, and they had put another address by then.
    const told = desk().press().hears({ kind: "none", why: "timeout" }).tell({ type: "waited" }, 400).tell({ type: "kept", words: { ...ELLA, email: "tom@example.com" } }, 401);
    told.tell({ type: "read", went: { at: LATER, revision: null, by: ONE } }, 402).tell(theirs(ONE), 402);
    expect(told.state).toMatchObject({ ...says, words: { ...NO_WORDS, message: ELLA.message }, went: { at: LATER } });
    // Another tab sent that one, and only the plan tells of it.
    expect(desk().tell({ type: "kept", words: next }).tell(theirs(ANOTHERS), 5).state).toMatchObject({ ...says, went: { at: LATER } });
    expect(desk().tell({ type: "kept", words: next }).tell(theirs(null), 5).says).toEqual(["stopped", "in-account"]);
  });

  it("one that was known to have gone before it says that this one did not", () => {
    const read = desk().tell({ type: "read", went: { at: SENT_AT, revision: 4, by: ANOTHERS } }).press(ELLA, { seconds: 3 }).tell(theirs(ANOTHERS, true, SENT_AT), 4);
    expect(read.says).toEqual(["stopped", "in-account"]);
    const next = desk().press().hears(ARRIVED).tell({ type: "shut" }, 2).open().press({ ...ELLA, message: "Another." }, { seconds: 3 }).tell(theirs(ONE, true, SENT_AT), 4);
    expect(next.says).toEqual(["stopped", "in-account"]);
  });

  it("another one is the last by now: whether this one went before that, nobody can say, and its message is there to copy", () => {
    const another = { ...ELLA, message: "Another." }, second = (): Desk => desk().press().hears(NOTHING).tell({ type: "waited" }, 400).press(another, { seconds: 401 });
    for (const [one, by, message] of [[desk().press(), ANOTHERS, ELLA.message], [second(), ONE, another.message]] as const) {
      expect(one.tell(theirs(by), 402).state).toMatchObject({ isOpen: true, step: "stopped", why: "in-account-unsaid", words: { ...NO_WORDS, message }, unsaid: null });
    }
    expect(second().tell(theirs(null), 402).says).toEqual(["stopped", "in-account"]);
    expect(second().tell(theirs(TWO), 402).state).toMatchObject({ step: "sent", sent: { words: another } });
  });

  it("there is no button any more: nothing that presses it all the same is heard", () => {
    const one = desk().press().tell(theirs(null)), { state } = one;
    expect([one.press(ELLA, { seconds: 5 }).state === state, one.asked.length]).toEqual([true, 1]);
  });

  it("nothing had left, or it was refused for that: it is not sent, at once", () => {
    expect(desk().press(ELLA, { how: UNSAVED }).tell(theirs(null, false)).says).toEqual(["stopped", "in-account"]);
    const gone = desk().press().hears({ kind: "response", status: 404, isJson: true, json: { error: "Not found.", code: "NOT_FOUND" } });
    expect([gone.says, gone.tell(theirs(null, false), 1).says]).toEqual([["stopped", "gone"], ["stopped", "in-account"]]);
  });

  it("a message that they had begun is still there to copy, and a form with none shuts", () => {
    const begun = new Desk().open("Is there a lift?").tell({ type: "kept", words: { ...NO_WORDS, email: ELLA.email, message: "Is there a lift?\n\nAnd a piano?" } });
    expect(begun.tell(theirs(null, false)).state).toMatchObject({ isOpen: true, step: "stopped", why: "in-account", words: { ...NO_WORDS, message: "Is there a lift?\n\nAnd a piano?" } });
    const only = new Desk().open("Is there a lift?").tell({ type: "kept", words: { ...NO_WORDS, email: ELLA.email, message: "Is there a lift?" } }).tell(theirs(null, false));
    expect([only.state, enquiryText(only.state, "nobody")]).toEqual([NO_ENQUIRY, null]);
  });
});
