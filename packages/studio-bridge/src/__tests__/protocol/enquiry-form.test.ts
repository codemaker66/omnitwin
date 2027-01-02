import { PlanEnvelopeV1Schema } from "@omnitwin/types";
import { describe, expect, it } from "vitest";
import { besideWhatWent, enquiredLines, isAnotherThanWent, lastWent, mayHaveGoneSince } from "../../core/protocol/enquired.js";
import { enquiringOf, standsOf } from "../../core/protocol/enquiry-form.js";
import { NO_ENQUIRY, type EnquiryPress, type EnquiryState, type EnquiryStop, type EnquiryWords } from "../../core/protocol/enquiry.js";
import { loadedOf, newRecord } from "../../core/protocol/loaded.js";
import { opened } from "../../core/protocol/opening.js";
import { phaseOf } from "../../core/protocol/phase.js";
import { sendingOf } from "../../core/protocol/send-form.js";
import type { BridgeState } from "../../core/protocol/state.js";
import { seesWhatWent, statusOf } from "../../core/protocol/status.js";
import type { PlanAbout } from "../../core/records/types.js";
import { annasPlan, briefOf, PLAN } from "../../model/protocol/made-up.js";
import { handle } from "../../model/protocol/server.js";

// ---------------------------------------------------------------------------
// What a visitor's enquiry has to know of the plan, and what is said of one
// that went (contract 6.1, 8.6), each from one state of the plan.
// ---------------------------------------------------------------------------

const NOW = "2026-12-24T14:05:00.000Z";
const LATER = "2026-12-24T14:40:00.000Z";
const BY = "e".repeat(64);
const WALL = Date.parse("2026-12-24T15:00:00.000Z");
const SECRET = "the secret of the browser that made it";
const SWITCHES = { saveRoute: "open", adoption: "open", newPlans: "open", sendRoute: "open" } as const;
const { answer } = handle(annasPlan({ owner: null, secret: SECRET }, { switches: SWITCHES }), { what: "load", ref: PLAN, auth: { token: null, claimSecret: SECRET } }, "ella", NOW);
const loaded = loadedOf(PlanEnvelopeV1Schema.parse((answer as { readonly json: { readonly data: unknown } }).json.data));
const { base } = loaded;
const COPY = { digest: base.digest, mark: "", pieces: 2, event: "here", brief: briefOf({ title: "Winter dinner", date: "2027-02-06", guests: "120" }) } as const;

function state(more: Partial<BridgeState> = {}, about: Partial<PlanAbout> = {}): BridgeState {
  const first = opened({ ref: PLAN, person: "nobody", known: null, online: true, visible: true, locks: false, client: { bridge: "1", studio: "1" } }, NOW).state;
  const all: BridgeState = { ...first, started: true, flight: null, record: newRecord({ ...loaded.about, ...about }, base), copy: COPY, ...more };
  return { ...all, ...phaseOf(all) };
}

describe("how the plan stands for a press", () => {
  it("saved as it is on the screen, it can go: that version, with the day and the guests of its event", () => {
    expect(standsOf(state())).toEqual({ why: null, seen: base.digest, saved: { configurationId: PLAN, date: "2027-02-06", guests: 120, plan: { revision: base.revision, digest: base.digest, removals: base.removals } } });
  });

  it("it has a name of its own, and goes by no other; one that nobody has named goes by its event's", () => {
    expect(standsOf(state()).saved?.plan).not.toHaveProperty("name");
    expect(standsOf(state({}, { name: "Untitled Layout" })).saved?.plan.name).toBe("Winter dinner");
    expect(standsOf(state({ copy: { ...COPY, brief: null } }, { name: "Untitled Layout" })).saved?.plan).not.toHaveProperty("name");
  });

  it("once it has gone, its event's name goes along where that is another: whether the plan goes by it, the platform knows", () => {
    const enquiry = { at: NOW, revision: base.revision, by: BY };
    expect(standsOf(state({}, { name: "Ella and Tom", enquiry })).saved?.plan.name).toBe("Winter dinner");
    expect(standsOf(state({}, { name: "Winter dinner", enquiry })).saved?.plan).not.toHaveProperty("name");
    expect(standsOf(state({}, { name: "Ella and Tom" })).saved?.plan).not.toHaveProperty("name");
  });

  it("before the last change has been looked at nobody knows what is on the screen, and nothing goes before it is saved", () => {
    expect(standsOf(state({ changed: true }))).toMatchObject({ why: null, seen: null, saved: null });
    expect(standsOf(state({ copy: { ...COPY, digest: "another" } }))).toMatchObject({ why: null, seen: "another", saved: null });
  });

  it.each<[string, BridgeState, string]>([
    ["an empty room", state({ copy: { ...COPY, pieces: 0 } }), "empty"],
    ["words that were taken out are still on the screen", state({ reload: "removed" }), "words-removed"],
    ["a newer version waits", state({ reload: "newer" }), "moved"],
    ["the platform takes none", state({}, { canSend: null }), "not-open"],
    ["the venue is looking at it", state({}, { reviewStatus: "submitted" }), "already-there"],
    ["it is gone", state({ stopped: { cause: "gone", reason: null } }), "gone"],
    ["whoever wrote it has signed out", state({ personGone: true }), "no-access"],
  ])("%s", (_, from, why) => {
    expect(standsOf(from)).toMatchObject({ why, saved: null });
  });
});

describe("what the form says before a press", () => {
  const lines = (from: BridgeState): readonly string[] => enquiringOf(from, { ...NO_ENQUIRY, isOpen: true }, WALL).form?.lines ?? [];

  it("the questions for the venue are the message, so nothing says that they stay; what does stay is named", () => {
    expect(lines(state({ names: ["event/questions"] }))).toEqual(lines(state()));
    expect(lines(state({ names: ["event/questions", "event/notes"] })).join(" ")).toMatch(/notes/iu);
  });
});

const ELLA: EnquiryWords = { email: "ella@example.com", name: "Ella Reid", phone: "", message: "Can we visit before we decide?" };
const PRESS: EnquiryPress = { key: "key 1", at: NOW, words: ELLA, trap: "", openMs: 9_000, before: null, seen: base.digest, body: null };
const form = (more: Partial<EnquiryState>, from: BridgeState = state()) => {
  const { form: one } = enquiringOf(from, { ...NO_ENQUIRY, isOpen: true, words: ELLA, ...more }, WALL);
  if (one === null) throw new Error("There is no form");
  return one;
};
const NO_ANSWER = "We could not find out whether what you sent today at 14:05 arrived.";

describe("nobody can say what became of the last one", () => {
  const unknown = { step: "stopped", why: "not-known", unsaid: PRESS } as const;

  it("with the same words a press asks after it, and nothing is said of what would go", () => {
    expect(form(unknown)).toMatchObject({ title: "Did it reach The venue?", lines: [`${NO_ANSWER} Trying again does not send it twice.`], sendWords: "Try again", sendsNow: false, closeWords: "Close" });
  });

  it("with others it sends another, and says that they may then have both", () => {
    const changed = form({ ...unknown, words: { ...ELLA, email: "ella.reid@example.com" } });
    expect(changed).toMatchObject({ title: "Did it reach The venue?", sendWords: "Send it now", sendsNow: true, closeWords: "Not now" });
    expect(changed.lines[0]).toBe(`${NO_ANSWER} You have changed it since, so this goes as another enquiry, and they may then have both.`);
    expect(changed.lines).toEqual([changed.lines[0], ...form({}).lines]);
    expect(changed.lines.join(" ")).not.toContain("twice");
  });

  it("it is said as well where a later one has stopped for something else, and once that is over", () => {
    const words = { ...ELLA, email: "ella.reid@example.com" };
    const busy = form({ step: "stopped", why: "busy", isRefused: false, until: { at: LATER, isHourly: true }, press: { ...PRESS, key: "key 2", words }, unsaid: PRESS, words });
    expect([busy.title, busy.lines.slice(0, 2)]).toEqual(["Not sent to The venue", ["Too many enquiries have been sent in the last hour. Try again after 14:40.", NO_ANSWER]]);
    expect(form({ step: "asking", unsaid: PRESS, words })).toMatchObject({ title: "Did it reach The venue?", sendWords: "Send it now" });
    // With the words of the first one again a press asks after that one, so nothing says that it did not go.
    const again = form({ step: "stopped", why: "busy", until: { at: LATER, isHourly: true }, press: { ...PRESS, key: "key 2", words }, unsaid: PRESS });
    expect(again).toMatchObject({ title: "Did it reach The venue?", sendWords: "Try again", sendsNow: false, closeWords: "Close", first: "stopped" });
    expect(again.lines).toEqual(["Too many enquiries have been sent in the last hour. Try again after 14:40.", `${NO_ANSWER} Trying again does not send it twice.`]);
    // Where nobody can try again here, nothing speaks of it.
    expect(form({ step: "stopped", why: "not-open", isRefused: true, press: PRESS, unsaid: PRESS }, state({}, { canSend: null }))).toMatchObject({ title: "Did it reach The venue?", sendWords: null, lines: ["Plans can’t be sent from this page yet.", NO_ANSWER, "You had written: “Can we visit before we decide?”"] });
    // While another one goes there is that to read.
    expect(form({ step: "sending", press: { ...PRESS, key: "key 2", words }, unsaid: PRESS, words })).toMatchObject({ lines: ["You can close this. It carries on, and this opens again when there is something to tell you."], working: "The plan is on its way…" });
  });
});

describe("why it did not go", () => {
  const stopped = (why: EnquiryStop, isRefused: boolean, from?: BridgeState) => form({ step: "stopped", why, isRefused, press: PRESS }, from);

  it.each<[EnquiryStop, string]>([["not-open", "Plans can’t be sent from this page yet."], ["no-access", "This plan can no longer be sent from this browser."], ["gone", "This plan could not be sent from here."], ["failed", "Nothing was sent. Something went wrong on our side. Try again, or come back to it later."]])("the platform itself refused it, and the page has read nothing new: %s", (why, line) => {
    expect([stopped(why, true).title, stopped(why, true).lines[0], stopped(why, true).first]).toEqual(["Not sent to The venue", line, "stopped"]);
  });

  it("offline, and the last change not saved: over once there is a connection, and once it is saved", () => {
    const [ASKS, NOT] = ["Send this plan to The venue?", "Not sent to The venue"], unsaved = { copy: { ...COPY, digest: "another" } };
    expect([stopped("offline", false, state({ online: false })).title, stopped("offline", false).title, stopped("offline", false).first]).toEqual([NOT, ASKS, null]);
    expect([stopped("not-saved", false, state(unsaved)).title, stopped("not-saved", false).title]).toEqual([NOT, ASKS]);
    // What they typed is there, and goes by another press.
    expect(stopped("offline", false)).toMatchObject({ sendWords: "Send it now", sendsNow: true, lines: form({}).lines });
  });

  it("while it waits for the last change, or for the rest of the first three seconds, nothing says that it carries on by itself", () => {
    const waits = (from?: BridgeState) => form({ step: "saving-first", press: PRESS }, from), going = form({ step: "sending", press: PRESS });
    const HELD = "You can close this. If you change the plan before it has left, it is not sent, and this opens again to tell you.";
    expect([waits(state({ changed: true })).working, waits(state({ changed: true })).lines]).toEqual(["Saving your last changes first…", [HELD]]);
    expect([waits().working, waits().lines]).toEqual(["The plan is on its way…", [HELD]]);
    expect([going.working, going.lines]).toEqual(["The plan is on its way…", ["You can close this. It carries on, and this opens again when there is something to tell you."]]);
  });

  it("their sign-in has ended, and nobody can say: the way back to it stands there", () => {
    const words = NO_ENQUIRY.words, gone = state({ personGone: true, online: true });
    expect(form({ step: "stopped", why: "signed-out-since", words }, gone)).toMatchObject({ title: "Did it reach The venue?", ask: null, actions: [{ id: "sign-in" }] });
    // Nothing had left: there is nothing that a sign-in would show.
    expect(form({ step: "stopped", why: "signed-out", words }, gone)).toMatchObject({ title: "Not sent to The venue", actions: [] });
  });

  it("the plan is in an account, and another one went last: it is said that nobody could find out, and the message is there to copy", () => {
    const one = form({ step: "stopped", why: "in-account-unsaid", words: { ...NO_ENQUIRY.words, message: ELLA.message } }, state({}, { class: "owned", reader: "owner", canSend: "review" }));
    expect(one).toMatchObject({ title: "Did it reach The venue?", ask: null, sendWords: null, lines: ["We could not find out whether it arrived. This plan is in an account now, and goes to them from there.", "You had written: “Can we visit before we decide?”"] });
  });

  it("what this page had stopped it for is over once it can go", () => {
    expect(stopped("not-open", false).title).toBe("Send this plan to The venue?");
    expect(stopped("not-open", false, state({}, { canSend: null })).title).toBe("Not sent to The venue");
  });

  it("with no field left for it, the message is there to copy", () => {
    expect(stopped("not-open", true, state({}, { canSend: null }))).toMatchObject({ ask: null, sendWords: null, sendsNow: false, lines: ["Plans can’t be sent from this page yet.", "You had written: “Can we visit before we decide?”"] });
    // The platform has just said so: that it was open as the page loaded makes no field of it.
    expect(stopped("not-open", true)).toMatchObject({ ask: null, sendWords: null, isForACall: true });
  });

  it("the time from which it can go again is one at which it can", () => {
    const line = (at: string, isHourly: boolean) => form({ step: "stopped", why: "busy", until: { at, isHourly } }).lines[0];
    expect([line("2026-12-24T14:40:00.000Z", true), line("2026-12-24T14:40:01.000Z", false)]).toEqual(["Too many enquiries have been sent in the last hour. Try again after 14:40.", "Too much came from this network at once. Try again after 14:41."]);
  });
});

describe("it has gone", () => {
  const sent = (words: EnquiryWords | null, from?: BridgeState) => form({ step: "sent", words: NO_ENQUIRY.words, sent: { at: NOW, revision: base.revision, words } }, from);

  it("the address can be put right from there, for as long as another can go", () => {
    expect(sent(ELLA)).toMatchObject({ putRight: "Use another email address", sendWords: null, sendsNow: false });
    expect(sent(ELLA).lines[0]).toBe("They will answer you at ella@example.com.");
    expect([sent(null).putRight, sent(ELLA, state({}, { canSend: null })).putRight, form({}).putRight]).toEqual([null, null, null]);
  });
});

describe("what the page says stays on this device", () => {
  const stays = (names: readonly string[], about: Partial<PlanAbout> = {}): string => statusOf(state({ names }, about), WALL).deviceOnly.join(" ");

  it("not their questions for the venue, where these go with an enquiry", () => {
    expect(stays(["event/questions"])).toBe("");
    expect(stays(["event/questions"], { class: "owned", reader: "owner", canSend: "review" })).toMatch(/question/iu);
    expect(stays(["event/questions", "event/notes"])).toMatch(/notes/iu);
  });
});

describe("the version that went last", () => {
  const there = { at: NOW, revision: 1, by: BY }, here = { at: LATER, revision: 2, by: "f".repeat(64) };

  it("the later of the two: by the plan's own record, or from this page since", () => {
    const from = state({}, { enquiry: there });
    expect([lastWent(from, null), lastWent(from, here), lastWent(state({}, { enquiry: here }), there), lastWent(state(), here), lastWent(state(), null)]).toEqual([there, here, here, here, null]);
  });

  it("the plan has changed since where a later version is saved, and where something on the screen is not; and this page may be behind what went", () => {
    const went = { at: NOW, revision: base.revision, by: BY }, moved = state({ copy: { ...COPY, digest: "another" } });
    const later = { ...went, revision: base.revision + 1 };
    expect([besideWhatWent(state(), went), besideWhatWent(state(), { ...went, revision: null }), besideWhatWent(state(), { ...went, revision: base.revision - 1 }), besideWhatWent(moved, went)]).toEqual(["same", "changed", "changed", "changed"]);
    expect([besideWhatWent(state(), later), besideWhatWent(moved, later)]).toEqual(["behind", "changed"]);
  });

  it("the venue has a later version than this page shows: nothing says that it has changed since, and what a press would send is another", () => {
    const from = state({}, { enquiry: { at: NOW, revision: base.revision + 1, by: BY } });
    expect(enquiredLines(from, null, "The venue", WALL)).toEqual(["Sent to The venue today at 14:05."]);
    const { button, form: asks } = enquiringOf(from, { ...NO_ENQUIRY, isOpen: true }, WALL);
    expect([button, asks?.lines[0]]).toEqual(["Send it again", "You last sent it today at 14:05. This sends it as it is now."]);
    // The page that is looked at again asks for the plan.
    expect([mayHaveGoneSince(from, NO_ENQUIRY), mayHaveGoneSince(state({}, { enquiry: { at: NOW, revision: base.revision, by: BY } }), NO_ENQUIRY)]).toEqual([true, false]);
  });
});

describe("whether the venue has another version than this page shows", () => {
  const WENT = { at: NOW, revision: base.revision, by: BY }, moved = { copy: { ...COPY, digest: "another" } };
  const sees = (more: Partial<BridgeState>, about: Partial<PlanAbout> = {}): readonly boolean[] => [isAnotherThanWent(state(more, about), null), seesWhatWent(state(more, about), null)];
  const [YES, NO] = [[true, true], [false, false]];

  it("after an enquiry: once something here is different from what went with it, and not where this page is behind it", () => {
    expect([sees({}, { enquiry: WENT }), sees(moved, { enquiry: WENT }), sees({}, { enquiry: { ...WENT, revision: null } }), sees({}, { enquiry: { ...WENT, revision: base.revision + 1 } }), sees(moved)]).toEqual([NO, YES, YES, NO, NO]);
    // One that this page sent just now, which the plan's own record does not say yet.
    expect([seesWhatWent(state(moved), WENT), seesWhatWent(state(), WENT)]).toEqual([true, false]);
    // Its planner is asked for changes in an account by now: what counts is the review, and that one went to them to be changed.
    expect([sees(moved, { enquiry: WENT, class: "owned", reader: "owner" }), sees(moved, { enquiry: WENT, class: "owned", reader: "owner", reviewStatus: "changes_requested" })]).toEqual([YES, NO]);
  });

  it.each(["submitted", "under_review", "approved", "archived"] as const)("a plan that is %s: as the load says, and what was changed or saved here since then counts at once", (reviewStatus) => {
    const about = { reviewStatus, class: "owned", reader: "owner" } as const;
    expect([sees({}, { ...about, savedSinceSent: false }), sees({}, { ...about, savedSinceSent: true }), sees(moved, { ...about, savedSinceSent: false }), sees({}, { ...about, savedSinceSent: false, revision: base.revision - 1 })]).toEqual([NO, YES, YES, YES]);
    // Nobody kept which version went.
    expect(sees(moved, { ...about, savedSinceSent: null })).toEqual(NO);
  });

  it("a plan that was put away says that it was approved where the venue approved the very version that went", () => {
    const label = (sentVersion: number | null, approvedVersion: number | null, reviewStatus: PlanAbout["reviewStatus"] = "archived"): string | undefined =>
      statusOf(state(moved, { reviewStatus, class: "owned", reader: "owner", savedSinceSent: true, sentVersion, approvedVersion }), WALL).actions.find(({ id }) => id === "see-what-went")?.label;
    expect([label(2, 2), label(2, null), label(3, 2), label(null, null), label(2, 2, "approved"), label(null, null, "approved"), label(3, 2, "submitted")]).toEqual(
      ["See what was approved", "See what was sent", "See what was sent", "See what was sent", undefined, undefined, "See what was sent"]);
  });

  it("approved and changed since: that is said with the approval, with the way to look at what they approved, and nowhere else", () => {
    const about = { reviewStatus: "approved", class: "owned", reader: "owner", sentAt: NOW, sentVersion: 2, approvedVersion: 2 } as const;
    const read = (from: BridgeState): readonly unknown[] => {
      const { answer } = sendingOf(from, WALL), { actions, detail } = statusOf(from, WALL);
      return [answer?.approved, answer?.changed, answer?.see?.label, actions.some(({ id }) => id === "see-what-went"), detail?.includes("changed since") ?? false];
    };
    const since = "It has been changed since, so what you see may not be what they approved.";
    expect(read(state({}, { ...about, savedSinceSent: false }))).toEqual([true, null, undefined, false, false]);
    expect(read(state(moved, { ...about, savedSinceSent: false }))).toEqual([false, since, "See what was approved", false, false]);
    expect(read(state({}, { ...about, savedSinceSent: true }))).toEqual([false, since, "See what was approved", false, false]);
    // Without a line the other version can't be fetched: the sentence stands by itself.
    expect(read(state({ online: false }, { ...about, savedSinceSent: true }))).toEqual([false, since, undefined, false, false]);
    // Any other answer of theirs is about a plan that is being changed anyway.
    expect(read(state(moved, { ...about, reviewStatus: "changes_requested", savedSinceSent: true })).slice(0, 3)).toEqual([false, null, undefined]);
  });

  it("offline nothing could be shown; nor to whoever is not shown the plan's earlier versions", () => {
    const about = { enquiry: WENT } as const;
    expect([sees({ ...moved, online: false }, about)[0], sees(moved, { ...about, reader: "link" })[0], sees({ ...moved, record: newRecord({ ...loaded.about, ...about }, { ...base, withheld: ["notes"] }) })[0]]).toEqual([false, false, false]);
  });

  it("a question about two versions comes first, and a press that is being carried out; somebody who has gone is offered nothing", () => {
    const now = { ...state(moved, { enquiry: WENT }) };
    expect([now.phase, seesWhatWent(now, null)]).toEqual(["saving", true]);
    for (const phase of ["saved", "view-only"] as const) expect(seesWhatWent({ ...now, phase }, null)).toBe(true);
    for (const phase of ["opening", "changed-elsewhere", "not-saved"] as const) expect(seesWhatWent({ ...now, phase }, null)).toBe(false);
    expect([seesWhatWent({ ...now, pressing: "withdraw" }, null), seesWhatWent({ ...now, personGone: true }, null)]).toEqual([false, false]);
  });
});

describe("the line beside the plan", () => {
  const WENT = { at: NOW, revision: base.revision, by: BY };
  const line = (about: Partial<PlanAbout>): string => enquiredLines(state({}, { enquiry: WENT, ...about }), null, "The venue", WALL).join(" ");

  it("to whoever sent it, for as long as the plan is in no account and can be changed", () => {
    for (const reviewStatus of ["draft", "withdrawn", "changes_requested"] as const) expect(line({ reviewStatus })).toBe("Sent to The venue today at 14:05.");
    expect(line({ reviewStatus: "submitted" })).toBe("");
  });

  it("in an account it stands until a review of the plan says more", () => {
    expect(line({ class: "owned", reader: "owner" })).toBe("Sent to The venue today at 14:05.");
    for (const reviewStatus of ["submitted", "changes_requested", "approved", "withdrawn"] as const) expect(line({ class: "owned", reader: "owner", reviewStatus })).toBe("");
  });

  it("the venue's own people read that it came with an enquiry; whoever has only a link reads nothing of it", () => {
    expect(line({ reader: "venue" })).toBe("This plan came with an enquiry today at 14:05.");
    expect(line({ reader: "link" })).toBe("");
  });
});
