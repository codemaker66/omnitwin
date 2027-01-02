import { describe, expect, it, vi } from "vitest";
import type { PlanBrief } from "@omnitwin/types/plan-brief";
import type { PlanSendRequest } from "@omnitwin/types/plan-send";
import { DINING_TABLE_ASSET_IDS } from "@omnitwin/types/plan-projection";
import { TIMING } from "../../core/protocol/timing.js";
import { moment } from "../../core/protocol/words.js";
import { deviceKey, scopeOf } from "../../core/records/scope.js";
import type { BridgeRecordV1 } from "../../core/records/types.js";
import { activity, added, annasPlan, documentOf, moved, piece, pieceId, PLAN, planOf, said, without, worded } from "../../model/protocol/made-up.js";
import { currentOf, digestFor, serverWith, VENUE, type Asked, type ServerPlan, type ServerState } from "../../model/protocol/server.js";
import { Session, START, type Sending, type Tab } from "../../model/protocol/session.js";
import type { NetworkAnswer } from "../../ports/index.js";
import { allIsWell, place, planAt, reads, revision } from "./at-the-page.js";

// A plan is sent to its venue (contract 6.1). They press once, on a phone with one bar of signal, and have to know
// whether the venue has the plan. The venue gets what was on their screen, once.

const OPEN = { saveRoute: "open", adoption: "open", newPlans: "open", sendRoute: "open" } as const;
const LAST_WAITS = 150_000;
type AskedToSend = Extract<Asked, { readonly what: "send" }>;

const theServer = (more: Partial<ServerPlan> = {}, server: Partial<Omit<ServerState, "plans">> = {}): ServerState => annasPlan(more, { switches: OPEN, ...server });
async function opened(server = theServer(), options: ConstructorParameters<typeof Session>[1] = {}): Promise<{ readonly session: Session; readonly tab: Tab }> {
  const session = new Session(server, options);
  return { session, tab: await session.open(PLAN) };
}
/** The form is open, and nothing is answered but by the case. */
async function asking(server?: ServerState): Promise<{ readonly session: Session; readonly tab: Tab }> {
  const { session, tab } = await opened(server);
  await tab.opensForm();
  session.answers = false;
  return { session, tab };
}

const sends = (session: Session): readonly AskedToSend[] => session.sent("send").filter((asked) => asked.what === "send");
const keys = (session: Session): readonly string[] => [...new Set(sends(session).map((asked) => asked.key))];
const bodyOf = (asked: AskedToSend | undefined): PlanSendRequest => asked?.body as PlanSendRequest;
const recordOf = (session: Session, tab: Tab, person = "anna"): BridgeRecordV1 =>
  JSON.parse(session.deviceOf(tab).kept.get(deviceKey(scopeOf(person, VENUE.id, PLAN), "bridge", "base")) ?? "null") as BridgeRecordV1;
/** What the venue has: how often it was sent this plan, in how many versions, and how many messages it was given. */
const atTheVenue = (session: Session): readonly number[] => {
  const { sends: sent = [], frozen = [], notices = [] } = planAt(session);
  return [sent.length, frozen.length, notices.length];
};
const time = (session: Session, iso: string | null): string => (iso === null ? "never" : moment(iso, session.wall));
const PRESSED = moment(new Date(START).toISOString(), START);

/** What a person reads of the send: the button where no form is open; and of the form what is under way, or why it stopped, or its title. */
const LOCKS = "While they have it, you can only look at it or withdraw it.";
const NEXT = `They look at it and answer you by email, and on this page. Sending it does not book the room. ${LOCKS}`;
const ANSWERS_YOU = "Their answer comes to you by email, and shows on this page.";
const NO_DATE = "This plan gives no date yet. You can add one in Event details.";
const TO_CHANGE = "Until then you can look at it here. To change it, withdraw it first.";

function says(tab: Tab): string {
  const { button, form } = tab.sending;
  if (form === null) return button ?? "nothing";
  return form.working ?? (form.sendWords !== null || !form.title.startsWith("Sent") ? form.lines[0] : undefined) ?? form.title;
}
const claimsNothing = (tab: Tab): void => {
  expect(`${says(tab)} ${tab.form.title} ${reads(tab)}`).not.toMatch(/\bsent\b/iu);
};

/** The request of one kind that somebody waits for. */
function out(session: Session, what: Asked["what"]): Sending {
  const one = session.wire.find((sending) => !sending.alone && sending.asked.what === what);
  if (one === undefined) throw new Error(`No ${what} is on its way`);
  return one;
}
async function answered(session: Session, what: Asked["what"], instead: NetworkAnswer | null = null): Promise<void> {
  if (instead === null) session.arrive(out(session, what));
  session.answer(out(session, what), instead);
  await session.settle();
}
/** It reaches the platform, and its answer is lost on the way back. */
async function answerLost(session: Session, what: Asked["what"]): Promise<void> {
  session.arrive(out(session, what));
  session.lose(out(session, what));
  await session.settle();
}
/** It never reaches the platform. */
async function lost(session: Session, what: Asked["what"]): Promise<void> {
  session.lose(out(session, what), "failed");
  await session.settle();
}
const refused = (status: number, code: string, more: object = {}): NetworkAnswer => ({ kind: "response", status, isJson: true, json: { error: "A sentence.", code, ...more } });

describe("a plan is sent to its venue", () => {
  it("pressed once in Saved: what was on screen goes, the venue is told once, and the page says when it went and takes no more changes", async () => {
    const { session, tab } = await opened();
    expect([reads(tab), tab.sending]).toEqual(["Saved", { button: "Send to The venue", isThere: false, form: null, answer: null }]);
    await tab.opensForm();
    expect(tab.form).toMatchObject({ title: "Send this plan to The venue?", name: { label: "The plan’s name", value: "A made-up plan", problem: null }, working: null, sendWords: "Send it now", closeWords: "Not now", actions: [] });
    expect(tab.form.lines).toEqual(["This plan gives no date yet. You can add one in Event details.", NEXT]);
    session.answers = false;
    await tab.sendsIt();
    expect([says(tab), tab.form.sendWords, tab.form.name, tab.asksBeforeLeaving]).toEqual(["The plan is on its way\u2026", null, null, true]);
    await session.pass(1000);
    await answered(session, "send");
    // Before the plan has been read again.
    expect([says(tab), tab.shown.readOnly?.reason, await tab.change(moved(7)), tab.asksBeforeLeaving]).toEqual([`Sent to The venue today at ${time(session, planAt(session).sentAt)}`, "sent", false, false]);
    session.answers = true;
    await session.settle();
    expect([planAt(session).review, atTheVenue(session)]).toEqual(["submitted", [1, 1, 1]]);
    expect(sends(session).map((asked) => asked.body)).toEqual([{ revision: 1, digest: digestFor(currentOf(planAt(session)).document, []), removals: planAt(session).removals }]);
    expect([tab.sending.button, tab.offers, recordOf(session, tab).sending]).toEqual([null, ["withdraw"], null]);
    await tab.shutsForm();
    expect([tab.sending, reads(tab)]).toEqual([{ button: null, isThere: false, form: null, answer: null }, `With The venue · view only | Sent today at ${time(session, planAt(session).sentAt)}.`]);
    allIsWell(session);
  });

  it("there is a button only in Saved, with something in the room, where the platform says that this person may", async () => {
    const without = [
      theServer({}, { switches: { ...OPEN, sendRoute: "closed" } }), theServer({ review: "submitted", sentAt: new Date(START).toISOString() }),
      serverWith([planOf(documentOf())], { switches: OPEN }), theServer({ owner: null }), theServer({ format: 1 }),
    ];
    for (const server of without) {
      const { tab } = await opened(server);
      expect(tab.sending).toEqual({ button: null, isThere: false, form: null, answer: null });
      await tab.opensForm();
      expect(tab.sending.form).toBeNull();
    }
    const { session, tab } = await opened();
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    expect([tab.shown.words, tab.sending.button]).toEqual(["Saving", null]);
    await lost(session, "save");
    await session.pass(10_000);
    expect([tab.shown.state, tab.sending.button]).toEqual(["not-saved", null]);
    session.answers = true;
    await session.pass(60_000);
    expect([tab.shown.words, tab.sending.button]).toEqual(["Saved", "Send to The venue"]);
  });

  it("a plan that was kept as its rows can be sent as soon as its first save here has made it one of the new kind", async () => {
    const { session, tab } = await opened(theServer({ format: 1 }));
    expect(tab.sending.button).toBeNull();
    await tab.change(moved(3));
    await session.pass(1500);
    expect([tab.shown.words, tab.sending.button]).toEqual(["Saved", "Send to The venue"]);
    await tab.opensForm();
    await tab.sendsIt();
    expect([planAt(session).review, planAt(session).frozen?.at(-1)?.document.room.pieces[0]?.positionX]).toEqual(["submitted", 3]);
    allIsWell(session);
  });

  it("the same, and their sign-in ends before the plan has been read after that save: signed in again there is a button as soon as all of it is saved", async () => {
    const { session, tab } = await opened(theServer({ format: 1 }));
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    await answered(session, "save");
    await tab.change(moved(4));
    for (let time = 0; time < 2; time += 1) await answered(session, "load", refused(401, "UNAUTHORIZED"));
    expect(tab.shown.actions.map(({ id }) => id)).toEqual(["sign-in"]);
    session.answers = true;
    await session.signIn(0, { kind: "signed-in", personId: "anna" });
    await session.pass(5000);
    expect([tab.shown.words, place(session), tab.sending.button]).toEqual(["Saved", 4, "Send to The venue"]);
    allIsWell(session);
  });

  it("the same, and nobody looks at the page as the plan is read after that save: there is a button when they come back to it", async () => {
    const { session, tab } = await opened(theServer({ format: 1 }));
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    await answered(session, "save");
    await tab.page("hidden");
    await answered(session, "load");
    session.answers = true;
    await tab.page("visible");
    await session.pass(5000);
    expect([tab.shown.words, tab.sending.button]).toEqual(["Saved", "Send to The venue"]);
    allIsWell(session);
  });

  it("signed in halfway: there is no button on a plan that is nobody's, and what was made before does not go until they have opened it and kept it", async () => {
    const session = new Session(theServer({ owner: null }));
    const tab = await session.open(PLAN, { person: null });
    await tab.change(moved(3));
    expect(tab.sending).toEqual({ button: null, isThere: false, form: null, answer: null });
    session.act({ type: "claim", planId: PLAN, by: "anna" });
    tab.close();
    await session.signIn(0, { kind: "signed-in", personId: "anna" });
    tab.start();
    await session.settle();
    // The plan can go as it is saved. What was made with nobody signed in is named beside it, and is no part of it.
    expect([tab.shown.words, tab.sending.button, tab.offers]).toEqual(["Saved", "Send to The venue", ["bring-along"]]);
    await tab.press("bring-along");
    await session.pass(5000);
    expect([tab.shown.words, tab.sending.button]).toEqual(["Not saved: kept on this device", null]);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, tab.sending.button]).toEqual(["Saved", "Send to The venue"]);
    await tab.opensForm();
    await tab.sendsIt();
    expect([planAt(session).review, planAt(session).frozen?.at(-1)?.document.room.pieces[0]?.positionX]).toEqual(["submitted", 3]);
    allIsWell(session);
  });

  it("the plan's name is looked over: it goes only when they typed another, and one that cannot be a name is said beside the field", async () => {
    const { session, tab } = await opened();
    await tab.opensForm();
    for (const [typed, problem] of [["   ", "Give the plan a name first."], ["n".repeat(201), "A name can have up to 200 characters."]] as const) {
      await tab.sendsIt(typed);
      expect([tab.form.name?.problem, tab.form.name?.value, tab.form.sendWords, sends(session)]).toEqual([problem, typed, "Send it now", []]);
    }
    await tab.sendsIt("  The Smiths' dinner\u0000 ");
    expect([bodyOf(sends(session)[0]).name, planAt(session).name, planAt(session).frozen?.at(-1)?.name, tab.form.lines[0]]).toEqual(["The Smiths' dinner", "The Smiths' dinner", "The Smiths' dinner", ANSWERS_YOU]);
  });

  it("a plan that nobody has named goes to no venue under the platform's own word for that: the field is empty, and asks for a name", async () => {
    const { session, tab } = await opened(theServer({ name: "Untitled Layout" }));
    await tab.opensForm();
    expect([tab.form.name?.label, tab.form.name?.value, tab.form.name?.problem]).toEqual(["Give it a name the venue will know", "", null]);
    await tab.sendsIt(tab.form.name?.value);
    expect([tab.form.name?.problem, tab.form.sendWords, sends(session)]).toEqual(["Give the plan a name first.", "Send it now", []]);
    await tab.sendsIt("Our dinner");
    expect([says(tab), planAt(session).name]).toEqual([`Sent to The venue today at ${PRESSED}`, "Our dinner"]);
    allIsWell(session);
  });

  it("the venue has approved it: they are told that, at the plan's own line, and there is nothing to send", async () => {
    const { session, tab } = await opened();
    await tab.opensForm();
    await tab.sendsIt();
    session.act({ type: "review", planId: PLAN, status: "approved" });
    await tab.shutsForm();
    await session.pass(61_000);
    expect(tab.sending).toEqual({ button: null, isThere: false, form: null, answer: { words: "The venue approved this plan.", note: null, missing: null, approved: true, changed: null, see: null } });
    allIsWell(session);
  });

  it("somebody had given the plan another name meanwhile: it goes under that one, and they are told so", async () => {
    const { session, tab } = await opened();
    await tab.opensForm();
    session.server = { ...session.server, plans: { ...session.server.plans, [PLAN]: { ...planAt(session), name: "The board's dinner" } } };
    await tab.sendsIt();
    expect([bodyOf(sends(session)[0]).name, tab.form.lines[0]]).toEqual([undefined, "It went under the name it has now: The board's dinner."]);
  });

  it("somebody of the venue's sends it, and goes on changing it", async () => {
    const session = new Session(theServer({}, { staff: ["ben"] }));
    const tab = await session.open(PLAN, { person: "ben" });
    await tab.opensForm();
    expect(tab.form.lines).toHaveLength(2);
    await tab.sendsIt();
    expect([planAt(session).review, says(tab), tab.shown.readOnly, tab.sending.button]).toEqual(["submitted", `Sent to The venue today at ${PRESSED}`, null, null]);
    await tab.change(moved(3));
    await session.pass(1500);
    expect([tab.shown.words, place(session), planAt(session).frozen?.at(-1)?.document.room.pieces[0]?.positionX]).toEqual(["Saved", 3, 0]);
    allIsWell(session);
  });

  it("one of the venue's managers sends it: they are told before they press that they cannot change it either, and the page shuts it at once", async () => {
    const session = new Session(theServer({}, { staff: ["ben"], held: ["ben"] }));
    const tab = await session.open(PLAN, { person: "ben" });
    await tab.opensForm();
    expect([tab.sending.button, tab.form.title, tab.form.lines.at(-1)]).toEqual(["Send for review", "Send this plan for review?", "Colleagues who review plans get an email. Their answer shows on this page. While it is being reviewed, it can only be looked at."]);
    session.answers = false;
    await tab.sendsIt();
    await answered(session, "send");
    // The send's own answer is all that has come: the plan has not been read again.
    expect([planAt(session).review, says(tab), tab.shown.readOnly?.reason, tab.form.lines.at(-1)]).toEqual(["submitted", `Sent to The venue today at ${PRESSED}`, "sent", "Until then it can only be looked at here."]);
    session.answers = true;
    await session.settle();
    await session.pass(5000);
    expect([tab.shown.readOnly?.reason, tab.offers]).toEqual(["sent", ["reply"]]);
    allIsWell(session);
  });

  it("somebody of the venue's has it open while its owner sends it: the button goes, and they go on changing it", async () => {
    const session = new Session(theServer({}, { staff: ["ben"] }));
    const tab = await session.open(PLAN, { person: "ben" });
    expect(tab.sending.button).toBe("Send for review");
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await session.pass(TIMING.stateEveryMs + 1000);
    expect([tab.sending.button, tab.shown.words, tab.shown.readOnly]).toEqual([null, "Saved", null]);
    allIsWell(session);
  });

  it("the form is shut and nothing has gone; opened again it asks as before", async () => {
    const { session, tab } = await opened();
    await tab.opensForm();
    await tab.shutsForm();
    await session.pass(LAST_WAITS);
    expect([tab.sending, sends(session)]).toEqual([{ button: "Send to The venue", isThere: false, form: null, answer: null }, []]);
    await tab.opensForm();
    expect(tab.form.sendWords).toBe("Send it now");
  });
});

describe("what is not saved goes first", () => {
  it("pressed with a change still to be saved: it is saved, and then the plan follows by itself, as it was at the press", async () => {
    const { session, tab } = await asking();
    await tab.change(moved(3));
    expect([tab.form.sendWords, tab.form.lines.at(-2)]).toEqual(["Send it now", "Your last changes are saved first, and go with it."]);
    await tab.sendsIt();
    expect([says(tab), sends(session).length, session.sent("save").length]).toEqual(["Saving your last changes first\u2026", 0, 1]);
    await answered(session, "save");
    expect([says(tab), bodyOf(sends(session)[0]).revision]).toEqual(["The plan is on its way\u2026", 2]);
    await answered(session, "send");
    expect([says(tab), planAt(session).frozen?.at(-1)?.document.room.pieces[0]?.positionX]).toEqual([`Sent to The venue today at ${PRESSED}`, 3]);
    allIsWell(session);
  });

  it("no answer comes to that save: the plan does not go before it is known, and goes once it is", async () => {
    const { session, tab } = await asking();
    await tab.change(moved(3));
    await tab.sendsIt();
    await answerLost(session, "save");
    expect([says(tab), sends(session)]).toEqual(["Saving your last changes first\u2026", []]);
    await session.pass(1000);
    expect(sends(session)).toEqual([]);
    await answered(session, "save");
    await answered(session, "send");
    expect([says(tab), revision(session), atTheVenue(session)]).toEqual([`Sent to The venue today at ${PRESSED}`, 2, [1, 1, 1]]);
    allIsWell(session);
  });

  it("for two minutes it cannot be saved: the plan is not sent, they are told so, and it never goes by itself later", async () => {
    const { session, tab } = await asking();
    await tab.change(moved(3));
    await tab.page("offline");
    await tab.sendsIt();
    await session.pass(TIMING.sendForMs - 1);
    expect(says(tab)).toBe("Saving your last changes first\u2026");
    await session.pass(1);
    expect([says(tab), tab.form.sendWords, tab.form.closeWords, tab.shown.words]).toEqual(["Your last changes were not saved in time.", null, "Close", "Offline: kept on this device"]);
    session.answers = true;
    await tab.page("online");
    await session.pass(LAST_WAITS);
    expect([tab.shown.words, sends(session), recordOf(session, tab).sending]).toEqual(["Saved", [], null]);
    expect(tab.form.sendWords).toBe("Try again");
    allIsWell(session);
  });

  it("changed again after the press: the newer version is not what they pressed for, and it does not go by itself", async () => {
    const { session, tab } = await asking();
    await tab.change(moved(3));
    await tab.sendsIt();
    await tab.change(moved(4));
    await answered(session, "save");
    session.answers = true;
    await session.pass(10_000);
    expect([says(tab), sends(session), place(session), tab.form.sendWords]).toEqual(["The plan changed. Check it and send again.", [], 4, "Send it now"]);
    await tab.sendsIt();
    expect([planAt(session).review, bodyOf(sends(session)[0]).revision]).toEqual(["submitted", 3]);
    allIsWell(session);
  });

  it("the room was emptied with the form open: an empty room is not sent, and they are told so", async () => {
    const { session, tab } = await opened(serverWith([planOf(documentOf(piece(1)))], { switches: OPEN }));
    await tab.opensForm();
    await tab.change(without(1));
    await tab.sendsIt();
    expect([says(tab), tab.form.first, tab.form.sendWords, sends(session)]).toEqual(["There is nothing in the room yet.", "stopped", null, []]);
    await session.pass(LAST_WAITS);
    expect([tab.shown.words, sends(session), recordOf(session, tab).sending]).toEqual(["Saved", [], null]);
    await tab.change(added(7));
    await session.pass(5000);
    expect([tab.form.title, says(tab), tab.form.first, tab.form.sendWords]).toEqual(["Send this plan to The venue?", NO_DATE, null, "Send it now"]);
    allIsWell(session);
  });

  it("a colleague saved first: their choice between the two comes first, and nothing is sent", async () => {
    const { session, tab } = await asking();
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    await tab.change(moved(3));
    await tab.sendsIt();
    session.answers = true;
    await session.settle();
    expect([tab.shown.state, says(tab), sends(session), tab.form.sendWords]).toEqual(["changed-elsewhere", "The plan changed. Check it and send again.", [], null]);
    await session.pass(LAST_WAITS);
    expect(sends(session)).toEqual([]);
    allIsWell(session);
  });

  it("changed while it is on its way to the venue: what had gone has gone, and the change is theirs to keep", async () => {
    const { session, tab } = await asking();
    await tab.sendsIt();
    await tab.change(moved(3));
    session.answers = true;
    await session.pass(5000);
    expect([planAt(session).frozen?.at(-1)?.document.room.pieces[0]?.positionX, tab.shown.cause, tab.offers.includes("withdraw-and-keep")]).toEqual([0, "sent", true]);
    allIsWell(session);
  });
});

describe("no answer comes", () => {
  it("it had arrived: nobody says that it went, or that it did not; it is asked for again under the same key, and the venue has it once", async () => {
    const { session, tab } = await asking();
    await tab.sendsIt();
    await answerLost(session, "send");
    expect(says(tab)).toBe("No answer yet. The plan may have gone. Checking again.");
    claimsNothing(tab);
    await session.pass(999);
    expect(sends(session)).toHaveLength(1);
    await session.pass(1);
    expect([sends(session).length, keys(session).length]).toEqual([2, 1]);
    await answered(session, "send");
    expect([says(tab), atTheVenue(session)]).toEqual([`Sent to The venue today at ${PRESSED}`, [1, 1, 1]]);
    allIsWell(session);
  });

  it("a fault of the platform's, a page that is not ours, or an answer nobody can read is no answer either", async () => {
    const strange: readonly NetworkAnswer[] = [
      refused(500, "INTERNAL_ERROR"), { kind: "response", status: 502, isJson: false, json: null }, { kind: "response", status: 200, isJson: false, json: null },
      { kind: "response", status: 200, isJson: true, json: { data: { reviewStatus: "submitted" } } }, { kind: "none", why: "timeout" },
    ];
    for (const answer of strange) {
      const { session, tab } = await asking();
      await tab.sendsIt();
      await answered(session, "send", answer);
      expect(says(tab), JSON.stringify(answer)).toBe("No answer yet. The plan may have gone. Checking again.");
      claimsNothing(tab);
      session.answers = true;
      await session.pass(1000);
      expect([keys(session).length, says(tab), atTheVenue(session)]).toEqual([1, `Sent to The venue today at ${time(session, planAt(session).sentAt)}`, [1, 1, 1]]);
    }
  });

  it("for two minutes: no more is sent, the plan is read, and it is there. The time is the platform's own", async () => {
    const { session, tab } = await asking();
    await tab.sendsIt();
    await session.pass(3000);
    await answerLost(session, "send");
    for (let waited = 0; waited < TIMING.sendForMs; waited += 1000) {
      await session.pass(1000);
      if (session.wire.some((one) => !one.alone && one.asked.what === "send")) await lost(session, "send");
    }
    claimsNothing(tab);
    const { length } = sends(session);
    await answered(session, "load");
    expect([says(tab), atTheVenue(session), recordOf(session, tab).sending]).toEqual([`Sent to The venue today at ${time(session, planAt(session).sentAt)}`, [1, 1, 1], null]);
    await session.pass(LAST_WAITS);
    expect(sends(session)).toHaveLength(length);
    allIsWell(session);
  });

  it("one is on its way as the two minutes end: it is waited for, and when no answer comes the plan is read and no other leaves", async () => {
    const { session, tab } = await asking();
    await tab.sendsIt();
    // The waits between them let one leave seven seconds before the end.
    for (let passed = 0; passed < TIMING.sendForMs + 1000; passed += 1000) {
      if (passed < TIMING.sendForMs - 10_000 && session.wire.some((one) => !one.alone && one.asked.what === "send")) await lost(session, "send");
      await session.pass(1000);
    }
    const { length } = sends(session);
    expect(says(tab)).toBe("No answer yet. The plan may have gone. Checking again.");
    await answerLost(session, "send");
    claimsNothing(tab);
    await answered(session, "load");
    expect([says(tab), sends(session).length, atTheVenue(session)]).toEqual([`Sent to The venue today at ${time(session, planAt(session).sentAt)}`, length, [1, 1, 1]]);
    allIsWell(session);
  });

  it("for two minutes, and it is not there: that is said with the time of their press, and the next press is another send", async () => {
    const { session, tab } = await asking();
    await tab.page("offline");
    await tab.sendsIt();
    await session.pass(TIMING.sendForMs);
    claimsNothing(tab);
    session.answers = true;
    await tab.page("online");
    await session.pass(60_000);
    expect([says(tab), tab.form.sendWords, sends(session), planAt(session).review]).toEqual([`This plan is not with The venue. A send today at ${PRESSED} was not finished.`, "Send it now", [], "draft"]);
    await tab.sendsIt();
    expect([planAt(session).review, says(tab)]).toEqual(["submitted", `Sent to The venue today at ${time(session, planAt(session).sentAt)}`]);
    allIsWell(session);
  });

  it("one that arrives after it was called unfinished: the page finds it at the venue, and says so", async () => {
    const { session, tab } = await asking();
    await tab.sendsIt();
    session.lose(out(session, "send"));
    await session.settle();
    for (let waited = 0; waited < TIMING.sendForMs; waited += 1000) {
      await session.pass(1000);
      if (session.wire.some((one) => !one.alone && one.asked.what === "send")) await lost(session, "send");
    }
    await answered(session, "load");
    expect(says(tab)).toBe(`This plan is not with The venue. A send today at ${PRESSED} was not finished.`);
    const late = session.wire.find((one) => one.alone && one.asked.what === "send");
    if (late === undefined) throw new Error("It never left");
    session.arrive(late);
    session.answers = true;
    await session.pass(61_000);
    expect([says(tab), tab.shown.readOnly?.reason, atTheVenue(session)]).toEqual([`Sent to The venue today at ${time(session, planAt(session).sentAt)}`, "sent", [1, 1, 1]]);
    allIsWell(session);
  });

  it("the form is shut meanwhile: it stops nothing, the button opens it again, and it opens by itself when there is something to read", async () => {
    const { session, tab } = await asking();
    await tab.sendsIt();
    await tab.shutsForm();
    expect(tab.sending).toEqual({ button: "Sending to The venue\u2026", isThere: false, form: null, answer: null });
    await answerLost(session, "send");
    expect(tab.sending.form).toBeNull();
    await tab.opensForm();
    expect([says(tab), tab.form.lines]).toEqual(["No answer yet. The plan may have gone. Checking again.", ["You can close this. It carries on, and this opens again when there is something to tell you."]]);
    await tab.shutsForm();
    session.answers = true;
    await session.pass(1000);
    expect([says(tab), keys(session).length]).toEqual([`Sent to The venue today at ${PRESSED}`, 1]);
  });
});

describe("pressed twice, in two tabs, and at two devices", () => {
  it("a second press while the first is under way sends nothing, and the first is asked for again under its own key", async () => {
    const { session, tab } = await asking();
    await tab.sendsIt();
    await tab.sendsIt("Another name");
    await tab.sendsIt();
    expect(sends(session)).toHaveLength(1);
    await answerLost(session, "send");
    // What is not known of the first is not unsaid by another press.
    await tab.sendsIt("Another name");
    expect(says(tab)).toBe("No answer yet. The plan may have gone. Checking again.");
    session.answers = true;
    await session.pass(5000);
    expect([sends(session).length, keys(session).length, planAt(session).name, atTheVenue(session)]).toEqual([2, 1, undefined, [1, 1, 1]]);
    allIsWell(session);
  });

  async function two(server = theServer(), options: ConstructorParameters<typeof Session>[1] = {}): Promise<{ readonly session: Session; readonly first: Tab; readonly second: Tab }> {
    const { session, tab: first } = await opened(server, options);
    return { session, first, second: await session.open(PLAN) };
  }

  it("pressed in the tab that does not send: the other one sends it, once, and both say the same", async () => {
    const { session, first, second } = await two();
    await second.opensForm();
    session.answers = false;
    await second.sendsIt();
    expect([sends(session).length, session.wire.find((one) => one.asked.what === "send")?.tab, says(first), says(second)]).toEqual([1, first, "The plan is on its way\u2026", "The plan is on its way\u2026"]);
    expect([first.sending.button, second.sending.button]).toEqual([null, null]);
    await answerLost(session, "send");
    expect([says(first), says(second)]).toEqual(Array(2).fill("No answer yet. The plan may have gone. Checking again."));
    session.answers = true;
    await session.pass(1000);
    expect([says(first), says(second)]).toEqual(Array(2).fill(`Sent to The venue today at ${PRESSED}`));
    expect([keys(session).length, atTheVenue(session), first.shown.readOnly?.reason, second.shown.readOnly?.reason]).toEqual([1, [1, 1, 1], "sent", "sent"]);
    allIsWell(session);
  });

  it("changed in that tab a moment before: its change is saved by the other one, and what goes is what was on its screen", async () => {
    const { session, first, second } = await two();
    await second.opensForm();
    await second.change(moved(3));
    await second.sendsIt();
    await session.pass(5000);
    expect([planAt(session).review, planAt(session).frozen?.at(-1)?.document.room.pieces[0]?.positionX, sends(session).length, says(first), says(second)])
      .toEqual(["submitted", 3, 1, `Sent to The venue today at ${PRESSED}`, `Sent to The venue today at ${PRESSED}`]);
    allIsWell(session);
  });

  it("pressed in both at once: one send", async () => {
    const { session, first, second } = await two();
    await first.opensForm();
    await second.opensForm();
    session.answers = false;
    first.pressesSend();
    second.pressesSend();
    session.answers = true;
    await session.pass(5000);
    expect([keys(session).length, atTheVenue(session), says(first), says(second)]).toEqual([1, [1, 1, 1], `Sent to The venue today at ${PRESSED}`, `Sent to The venue today at ${PRESSED}`]);
    allIsWell(session);
  });

  it("pressed in both, with no lock to be had and a change still to be saved: neither writes its key over the other's again and again, and the venue has it once", async () => {
    const { session, first, second } = await two(theServer(), { locks: false });
    await first.opensForm();
    await second.opensForm();
    session.answers = false;
    await first.change(moved(3));
    await first.sendsIt();
    await second.sendsIt();
    expect(session.faults).toEqual([]);
    session.answers = true;
    await session.pass(LAST_WAITS);
    expect([atTheVenue(session), place(session), [first, second].some((tab) => says(tab) === `Sent to The venue today at ${PRESSED}`)]).toEqual([[1, 1, 1], 3, true]);
    allIsWell(session);
  });

  it("the tab that sends has been put to sleep: this one takes its place after three seconds, and sends what was pressed here", async () => {
    const { session, first, second } = await two();
    first.sleeps("kept");
    await second.opensForm();
    await second.sendsIt();
    expect([sends(session), says(second)]).toEqual([[], "The plan is on its way\u2026"]);
    await session.pass(TIMING.askedMs);
    expect([says(second), atTheVenue(session)]).toEqual([`Sent to The venue today at ${time(session, planAt(session).sentAt)}`, [1, 1, 1]]);
    await first.wakes("visible");
    await session.pass(LAST_WAITS);
    expect([sends(session).length, first.shown.readOnly?.reason]).toEqual([1, "sent"]);
    allIsWell(session);
  });

  it("it is put to sleep with the send on its way: this one reads the plan and says what stands, and sends nothing again", async () => {
    for (const arrived of [true, false]) {
      const { session, first, second } = await two();
      await second.opensForm();
      session.answers = false;
      await second.sendsIt();
      if (arrived) session.arrive(out(session, "send"));
      first.sleeps("given-away");
      if (!arrived) session.wire = [];
      session.answers = true;
      await session.settle();
      const stands = arrived ? `Sent to The venue today at ${PRESSED}` : `This plan is not with The venue. A send today at ${PRESSED} was not finished.`;
      expect([says(second), sends(session).length, planAt(session).review]).toEqual([stands, arrived ? 1 : 0, arrived ? "submitted" : "draft"]);
      allIsWell(session);
    }
  });

  it("it sleeps through the end of it, and the page that took its place has no word of it: awake again it says what is known, and never nothing", async () => {
    const ends = [
      { act: null, sees: `This plan is not with The venue. A send today at ${PRESSED} was not finished.` },
      { act: { type: "claim", planId: PLAN, by: "ben" }, sees: "You can no longer change this plan, and it is not known whether it was sent." },
    ] as const;
    for (const { act, sees } of ends) {
      const { session, first, second } = await two();
      await second.opensForm();
      session.answers = false;
      await second.sendsIt();
      first.sleeps("given-away");
      session.wire = [];
      await second.reopen();
      if (act !== null) session.act(act);
      session.answers = true;
      await session.pass(LAST_WAITS);
      expect([says(first), sends(session)]).toEqual(["The plan is on its way\u2026", []]);
      await first.wakes("restored");
      await session.settle();
      expect(says(first)).toBe(sees);
      allIsWell(session);
    }
  });

  it("and while the page that took its place cannot read the plan, it says that nobody knows", async () => {
    const { session, first, second } = await two();
    await second.opensForm();
    session.answers = false;
    await second.sendsIt();
    await answerLost(session, "send");
    first.sleeps("given-away");
    await second.reopen();
    await lost(session, "load");
    await first.wakes("restored");
    await session.settle();
    expect([says(first), first.form.title]).toEqual(["It is not known whether this plan has gone. Reload to see.", "Did it reach The venue?"]);
    session.answers = true;
    await session.pass(61_000);
    expect([first.sending.form, second.sending.form, first.shown.readOnly?.reason, atTheVenue(session)]).toEqual([null, null, "sent", [1, 1, 1]]);
    allIsWell(session);
  });

  it("it was not sent, and the plan has gone from another device since: neither tab goes on saying that it was not", async () => {
    const { session, first, second } = await two();
    await second.opensForm();
    session.act({ type: "switches", switches: { ...OPEN, sendRoute: "closed" } });
    await second.sendsIt();
    expect([says(first), says(second)]).toEqual(Array(2).fill("Plans can’t be sent from this page yet."));
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await session.pass(61_000);
    expect([first.sending.form, second.sending.form, first.shown.state, second.shown.state]).toEqual([null, null, "view-only", "view-only"]);
    allIsWell(session);
  });

  it("a colleague saved, and the other tab opens that version while the send is on its way: what the colleague did is not taken for a change of theirs", async () => {
    const { session, first, second } = await two();
    await first.opensForm();
    session.answers = false;
    await first.sendsIt();
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    await second.reopen();
    await answered(session, "load");
    expect(reads(second)).toBe("Saved | The newer saved version is open.");
    await answered(session, "send");
    const { base, sending } = recordOf(session, first);
    expect([base?.revision, sending, says(first)]).toEqual([planAt(session).versions.length, null, "The plan changed. Check it and send again."]);
    session.answers = true;
    await session.pass(5000);
    expect([reads(first), reads(second), session.sent("save").length, atTheVenue(session)]).toEqual(["Saved", "Saved | The newer saved version is open.", 0, [0, 0, 0]]);
    allIsWell(session);
  });

  it("the other tab changed something a moment ago, and this one has not heard of it at the press: it is shown first, and goes when it is pressed again", async () => {
    const { session, first, second } = await two();
    await first.opensForm();
    // The other tab has written, and nothing of it has been told here yet.
    void second.change(moved(4));
    first.pressesSend();
    // It is on the screen now, and goes again once it is saved.
    expect([says(first), first.form.sendWords]).toEqual(["The plan changed. Check it and send again.", null]);
    await session.settle();
    await session.pass(5000);
    expect([says(first), first.form.sendWords, sends(session)]).toEqual(["The plan changed. Check it and send again.", "Send it now", []]);
    await first.sendsIt();
    expect([place(session), atTheVenue(session), says(first), says(second)]).toEqual([4, [1, 1, 1], expect.stringMatching(/^Sent to/u), expect.stringMatching(/^Sent to/u)]);
    allIsWell(session);
  });

  it("the same at a form that says that the plan was not sent: it says now why this press did not send it either", async () => {
    const { session, first, second } = await two();
    await first.opensForm();
    session.answers = false;
    await first.sendsIt();
    for (let time_ = 0; time_ <= TIMING.retryAtOnce; time_ += 1) await answered(session, "send", refused(409, "RETRY"));
    session.answers = true;
    await session.pass(LAST_WAITS);
    expect([says(first), first.form.sendWords]).toEqual(["Venviewer was busy. Try again.", "Try again"]);
    void second.change(moved(4));
    first.pressesSend();
    expect(says(first)).toBe("The plan changed. Check it and send again.");
    await session.pass(5000);
    allIsWell(session);
  });

  it("the other tab has opened a newer version that shows the same, and this one has not heard of it at the press: the send names the newer one, and goes, at once or when it is pressed again", async () => {
    const { session, first, second } = await two();
    await first.opensForm();
    session.act({ type: "colleague-saves", planId: PLAN, document: currentOf(planAt(session)).document });
    session.answers = false;
    await second.reopen();
    session.arrive(out(session, "load"));
    session.answer(out(session, "load"));
    for (let turn = 0; turn < 50; turn += 1) await Promise.resolve();
    expect([planAt(session).versions.length, recordOf(session, first).base?.revision]).toEqual([2, 2]);
    session.answers = true;
    await first.sendsIt();
    // Where the device wrote the newer version down in other words, there is something to be shown first.
    if (sends(session).length === 0) {
      expect(says(first)).toBe("The plan changed. Check it and send again.");
      await session.pass(5000);
      await first.sendsIt();
    }
    expect([sends(session).length, bodyOf(sends(session)[0]).revision, says(first), atTheVenue(session)]).toEqual([1, 2, `Sent to The venue today at ${PRESSED}`, [1, 1, 1]]);
    allIsWell(session);
  });

  it("the other tab has opened a colleague's version a moment ago, and this one has not heard of it at the press: that version is not sent unseen, and stands as it was opened", async () => {
    const { session, first, second } = await two();
    await first.opensForm();
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    session.answers = false;
    await second.reopen();
    session.arrive(out(session, "load"));
    session.answer(out(session, "load"));
    // The other tab does all that follows, and what it wrote has not been told here yet.
    for (let turn = 0; turn < 50; turn += 1) await Promise.resolve();
    await first.sendsIt();
    expect([says(first), recordOf(session, first).base?.revision, sends(session)]).toEqual(["The plan changed. Check it and send again.", planAt(session).versions.length, []]);
    session.answers = true;
    await session.pass(5000);
    expect([reads(first), session.sent("save").length, atTheVenue(session)]).toEqual(["Saved", 0, [0, 0, 0]]);
    allIsWell(session);
  });

  it("the venue has given it back, and the tab that sends has not been loaded again since: pressed in one that has, it goes, and is not called already sent", async () => {
    const { session, first, second } = await two();
    await second.opensForm();
    await second.sendsIt();
    session.act({ type: "review", planId: PLAN, status: "changes_requested" });
    await session.pass(61_000);
    expect([first.offers, second.offers]).toEqual([["reload"], ["reload"]]);
    await second.press("reload");
    await second.opensForm();
    await second.sendsIt();
    await session.pass(1000);
    // Nothing was changed since, so it is the same version, and they are told of it again.
    expect([second.form.title, planAt(session).review, atTheVenue(session)]).toEqual([expect.stringMatching(/^Sent to The venue today at 12:01$/u), "submitted", [2, 1, 2]]);
    expect([first.shown.readOnly?.reason, second.shown.readOnly?.reason]).toEqual(["sent", "sent"]);
    allIsWell(session);
  });

  it("it is put to sleep while it still saves their last changes: this one saves them, and the plan does not go by itself", async () => {
    const { session, first, second } = await two();
    await second.opensForm();
    session.answers = false;
    await second.change(moved(3));
    await second.sendsIt();
    await lost(session, "save");
    first.sleeps("given-away");
    session.answers = true;
    await session.pass(LAST_WAITS);
    expect([says(second), second.form.sendWords, sends(session), place(session)]).toEqual([`This plan is not with The venue. A send today at ${PRESSED} was not finished.`, "Send it now", [], 3]);
    allIsWell(session);
  });

  it("sent from another device a moment before: they read that the venue has it, and when it went", async () => {
    const { session, tab } = await opened();
    const other = await session.open(PLAN, { device: 1 });
    await tab.opensForm();
    await other.opensForm();
    await other.sendsIt();
    await session.pass(5000);
    await tab.sendsIt();
    expect([says(tab), tab.shown.readOnly?.reason, atTheVenue(session)]).toEqual([`Sent to The venue today at ${time(session, planAt(session).sentAt)}`, "sent", [1, 1, 1]]);
    allIsWell(session);
  });

  it("the venue has approved it meanwhile: it is not sent again, and they read that", async () => {
    const { session, tab } = await asking();
    session.act({ type: "review", planId: PLAN, status: "approved" });
    session.answers = true;
    await tab.sendsIt();
    expect([says(tab), tab.shown.readOnly?.reason, atTheVenue(session)]).toEqual(["The venue has approved this plan already.", "approved", [0, 0, 0]]);
    allIsWell(session);
  });

  it("the form stands open while somebody else sends it: they are told before they press", async () => {
    const { session, tab } = await opened();
    await tab.opensForm();
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await session.pass(61_000);
    expect([says(tab), tab.form.sendWords, sends(session)]).toEqual([`Sent to The venue today at ${PRESSED}`, null, []]);
  });
});

describe("two windows side by side, and the one that saves has something of its own", () => {
  const actions = (tab: Tab): readonly string[] => tab.form.actions.map(({ id }) => id);
  const pressIn = async (session: Session, tab: Tab): Promise<void> => {
    await tab.opensForm();
    await tab.sendsIt();
    await session.pass(3000);
  };

  it.each([
    ["a colleague has saved", (session: Session) => { session.act({ type: "colleague-saves", planId: PLAN, document: moved(500, 2)(currentOf(planAt(session)).document) }); }, "The plan changed. Check it and send again."],
    ["words were taken out", (session: Session) => { session.act({ type: "retention-pass", planId: PLAN }); }, "Some words were taken out of this plan for privacy. Look at it and send again."],
  ] as const)("%s, and only that window knows: a press in the other is offered a reload, and goes after it", async (_what, happens, why) => {
    const { session } = await opened();
    const other = await session.open(PLAN);
    happens(session);
    await session.pass(65_000);
    await pressIn(session, other);
    expect([says(other), actions(other), sends(session)]).toEqual([why, ["reload"], []]);
    await other.press("reload");
    await session.pass(2000);
    await pressIn(session, other);
    expect([says(other).startsWith("Sent to The venue today at"), atTheVenue(session)]).toEqual([true, [1, 1, 1]]);
    allIsWell(session);
  });

  it("what was changed in this window itself since the press is no reason to load it again", async () => {
    const { session } = await opened();
    const other = await session.open(PLAN);
    await other.opensForm();
    session.answers = false;
    await other.change(moved(2));
    await other.sendsIt();
    await other.change(moved(3));
    session.answers = true;
    await session.pass(5000);
    expect([says(other), actions(other), sends(session)]).toEqual(["The plan changed. Check it and send again.", [], []]);
  });

  it("it is closed for its table numbers: it sends for the other, whose numbers are right", async () => {
    const [table = ""] = DINING_TABLE_ASSET_IDS;
    const numbered = (count: number, label: string): ReturnType<typeof piece> => piece(count, { assetDefinitionId: table, label });
    const room = documentOf(numbered(1, "Table 1"), numbered(2, "Table 2"), piece(3), piece(4));
    const session = new Session(serverWith([planOf(room, { format: 1 })], { switches: OPEN }));
    const signs = async (tab: Tab, ...said: readonly [string, string]): Promise<void> => {
      tab.plan?.signs(said.map((sign, index) => ({ id: pieceId(index + 1), sign })));
      await session.settle();
    };
    const first = await session.open(PLAN);
    await signs(first, "Top table", "Table 1");
    const other = await session.open(PLAN);
    await signs(other, "Table 1", "Table 2");
    await other.change(moved(3));
    await session.pass(10_000);
    expect([first.shown.readOnly?.reason, other.shown.readOnly]).toEqual(["older-table-numbers", null]);
    await pressIn(session, other);
    expect([says(other).startsWith("Sent to The venue today at"), atTheVenue(session)]).toEqual([true, [1, 1, 1]]);
  });

  it("its own form has stopped with nothing pressed: that a save made in the other has no answer is heard there all the same", async () => {
    const { session, tab: first } = await opened();
    const other = await session.open(PLAN);
    await first.opensForm();
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await session.pass(65_000);
    session.act({ type: "review", planId: PLAN, status: "withdrawn" });
    await session.pass(65_000);
    await other.press("reload");
    await session.pass(2000);
    session.answers = false;
    await other.change(moved(3));
    await session.pass(15_000);
    expect([says(first), other.shown.words]).toEqual(["This plan went to The venue, and has been withdrawn since.", "Offline: kept on this device"]);
  });
});

describe("the plan is being read while it is pressed", () => {
  it("no line for it: what is under way is said, and nothing is called unsaved that is saved", async () => {
    const { session, tab } = await asking();
    session.act({ type: "colleague-saves", planId: PLAN, document: currentOf(planAt(session)).document });
    await session.pass(60_000);
    await answered(session, "state");
    await tab.sendsIt();
    expect(says(tab)).toBe("Checking the plan before it goes\u2026");
    for (let tries = 0; tries < 60 && tab.form.working !== null; tries += 1) {
      for (const load of session.wire.filter(({ asked, answer }) => asked.what === "load" && answer === null)) session.lose(load, "failed");
      await session.settle();
      await session.pass(4000);
    }
    expect([says(tab), sends(session)]).toEqual(["Nothing was sent. Something went wrong on our side. Try again, or come back to it later.", []]);
  });
});

describe("who sends it", () => {
  const ended = refused(401, "UNAUTHORIZED");

  it("their sign-in was a moment out of date: a fresh one is asked for once, and it goes under the same key", async () => {
    const { session, tab } = await asking();
    await tab.sendsIt();
    await answered(session, "send", ended);
    expect(says(tab)).toBe("The plan is on its way\u2026");
    await answered(session, "send");
    expect([keys(session).length, says(tab), atTheVenue(session)]).toEqual([1, `Sent to The venue today at ${PRESSED}`, [1, 1, 1]]);
  });

  it("their sign-in has ended: it was not sent, they are offered to sign in, and the page that comes back sends nothing by itself", async () => {
    const { session, tab } = await asking();
    await tab.sendsIt();
    const before = keys(session);
    await answered(session, "send", ended);
    await answered(session, "send", ended);
    expect([says(tab), tab.form.actions, tab.form.sendWords, tab.shown.words]).toEqual(["Sign in to send this plan.", [{ id: "sign-in", label: "Sign in" }], null, "Saved"]);
    await tab.press("sign-in");
    expect(tab.went).toEqual([{ kind: "sign-in" }]);
    const { length } = sends(session);
    session.answers = true;
    await tab.reopen();
    await session.pass(LAST_WAITS);
    expect([says(tab), tab.form.sendWords, sends(session).length, planAt(session).review]).toEqual([`This plan is not with The venue. A send today at ${PRESSED} was not finished.`, "Send it now", length, "draft"]);
    await tab.sendsIt();
    expect([before.length, keys(session).length, keys(session)[0] === before[0], atTheVenue(session)]).toEqual([1, 1, false, [1, 1, 1]]);
    allIsWell(session);
  });

  it("they sign in again in another tab: this page reads the plan, says what stands, and sends nothing by itself", async () => {
    const { session, tab } = await asking();
    await tab.sendsIt();
    await answered(session, "send", ended);
    await answered(session, "send", ended);
    const { length } = sends(session);
    session.answers = true;
    await session.signIn(0, { kind: "signed-in", personId: "anna" });
    expect([says(tab), tab.form.sendWords, sends(session).length]).toEqual([`This plan is not with The venue. A send today at ${PRESSED} was not finished.`, "Send it now", length]);
  });

  it("they sign in again while the save before it still waits for its answer: once that is saved the plan is read, and the button is there again", async () => {
    const { session, tab } = await asking();
    await tab.change(moved(3));
    await tab.sendsIt();
    await session.signIn(0, { kind: "signed-out" });
    expect(says(tab)).toBe("Sign in to send this plan.");
    await tab.shutsForm();
    await session.signIn(0, { kind: "signed-in", personId: "anna" });
    session.answers = true;
    await session.pass(LAST_WAITS + 61_000);
    expect([tab.shown.words, place(session), sends(session), recordOf(session, tab).sending]).toEqual(["Saved", 3, [], null]);
    expect([tab.sending.button, says(tab)]).toEqual(["Send to The venue", `This plan is not with The venue. A send today at ${PRESSED} was not finished.`]);
    allIsWell(session);
  });

  it("signed out before they press, and in again with the form still open: once the save on its way is answered it asks afresh, and does not tell them to sign in", async () => {
    const { session, tab } = await asking();
    await tab.change(moved(3));
    await session.pass(1500);
    await session.signIn(0, { kind: "signed-out" });
    await tab.sendsIt();
    expect(says(tab)).toBe("Sign in to send this plan.");
    await session.signIn(0, { kind: "signed-in", personId: "anna" });
    await answered(session, "save");
    expect([tab.shown.words, tab.form.title, says(tab), tab.form.sendWords]).toEqual(["Saved", "Send this plan to The venue?", NO_DATE, "Send it now"]);
    session.answers = true;
    await session.pass(LAST_WAITS);
    expect([tab.form.sendWords, sends(session), place(session)]).toEqual(["Send it now", [], 3]);
    allIsWell(session);
  });

  it("it ends after a sending that nobody answered: nobody says that it was not sent, and after the sign-in the plan says that it was", async () => {
    const { session, tab } = await asking();
    await tab.sendsIt();
    await answerLost(session, "send");
    await session.pass(1000);
    await answered(session, "send", ended);
    await answered(session, "send", ended);
    expect([says(tab), tab.form.actions.map(({ id }) => id)]).toEqual(["Sign in to see whether this plan has gone.", ["sign-in"]]);
    session.answers = true;
    await tab.reopen();
    expect([tab.sending, reads(tab), atTheVenue(session)]).toEqual([{ button: null, isThere: false, form: null, answer: null }, `With The venue · view only | Sent today at ${PRESSED}.`, [1, 1, 1]]);
    allIsWell(session);
  });

  it("the plan is not theirs any more: that is said, and it is not called an ended sign-in", async () => {
    const { session, tab } = await asking();
    session.server = { ...session.server, plans: { ...session.server.plans, [PLAN]: { ...planAt(session), owner: "ben" } } };
    session.answers = true;
    await tab.sendsIt();
    expect([says(tab), tab.form.actions, tab.form.sendWords, atTheVenue(session)]).toEqual(["You can no longer send this plan.", [], null, [0, 0, 0]]);
    session.act({ type: "claim", planId: PLAN, by: "anna" });
    await session.pass(LAST_WAITS);
    expect([says(tab), tab.form.sendWords]).toEqual([NO_DATE, "Send it now"]);
    allIsWell(session);
  });

  it("the plan is gone: that is said", async () => {
    const { session, tab } = await asking();
    session.act({ type: "delete", planId: PLAN });
    session.answers = true;
    await tab.sendsIt();
    expect([says(tab), tab.form.sendWords, tab.shown.detail]).toEqual(["This plan is no longer on Venviewer.", null, "This plan is no longer on Venviewer."]);
  });

  it("nobody could check who they are for two minutes: nothing can have gone, and that is what is said", async () => {
    const { session, tab } = await asking();
    session.tokens.set(0, { kind: "none" });
    await tab.sendsIt();
    await session.pass(TIMING.sendForMs);
    expect([says(tab), sends(session)]).toEqual(["Venviewer was busy. Try again.", []]);
  });

  it("somebody else has signed in, and this page has not heard of it yet: nothing goes in the other's name", async () => {
    const { session, tab } = await asking(theServer({}, { staff: ["ben"] }));
    session.signIns.set(0, { kind: "signed-in", personId: "ben" });
    session.answers = true;
    await tab.sendsIt();
    expect([says(tab), sends(session), planAt(session).review]).toEqual(["Sign in to send this plan.", [], "draft"]);
    allIsWell(session);
  });

  it("somebody else signs in at this device: what one person had under way is neither sent for nor told to the other", async () => {
    const { session, tab } = await asking(theServer({}, { staff: ["ben"] }));
    await tab.sendsIt();
    await lost(session, "send");
    await session.signIn(0, { kind: "signed-in", personId: "ben" });
    session.answers = true;
    await session.settle();
    await session.pass(LAST_WAITS);
    expect([tab.person, tab.sending.form, sends(session), planAt(session).review]).toEqual(["ben", null, [], "draft"]);
    expect(recordOf(session, tab, "anna").sending).not.toBeNull();
    // They are back, and are told of it.
    await session.signIn(0, { kind: "signed-in", personId: "anna" });
    await session.pass(5000);
    expect([tab.person, says(tab), sends(session)]).toEqual(["anna", `This plan is not with The venue. A send today at ${PRESSED} was not finished.`, []]);
    allIsWell(session);
  });
});

describe("the page is left in the middle", () => {
  it("while its last changes were being saved: opened again it sends nothing, and says that the send was not finished", async () => {
    const { session, tab } = await asking();
    await tab.change(moved(3));
    await tab.sendsIt();
    expect(tab.asksBeforeLeaving).toBe(true);
    session.answers = true;
    await tab.reopen();
    await session.pass(LAST_WAITS);
    expect([says(tab), sends(session), place(session)]).toEqual([`This plan is not with The venue. A send today at ${PRESSED} was not finished.`, [], 3]);
    await tab.shutsForm();
    expect([tab.sending, recordOf(session, tab).sending]).toEqual([{ button: "Send to The venue", isThere: false, form: null, answer: null }, null]);
    allIsWell(session);
  });

  it("with the send on its way: opened again it reads the plan, and shows the time the venue has it since", async () => {
    const { session, tab } = await asking();
    await tab.sendsIt();
    session.arrive(out(session, "send"));
    session.answers = true;
    await tab.reopen();
    expect([tab.sending, reads(tab), sends(session).length, recordOf(session, tab).sending]).toEqual([{ button: null, isThere: false, form: null, answer: null }, `With The venue · view only | Sent today at ${PRESSED}.`, 1, null]);
    allIsWell(session);
  });

  it("a colleague saved since, and later their own last version is brought back: what is said of that send is said once, and not again with it", async () => {
    const { session, tab } = await opened();
    await tab.change(moved(3));
    await session.pass(1500);
    await tab.opensForm();
    session.answers = false;
    await tab.sendsIt();
    await lost(session, "send");
    tab.close();
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    session.answers = true;
    tab.start();
    await session.settle();
    expect([says(tab), tab.offers]).toEqual([`This plan is not with The venue. A send today at ${PRESSED} was not finished.`, ["restore"]]);
    await tab.shutsForm();
    await tab.press("restore");
    await session.pass(LAST_WAITS);
    expect([tab.sending.form, recordOf(session, tab).sending, sends(session)]).toEqual([null, null, []]);
    allIsWell(session);
  });

  it("opened again with no connection: nothing is said of it before the plan has been read", async () => {
    const { session, tab } = await asking();
    await tab.sendsIt();
    await lost(session, "send");
    tab.online = false;
    session.answers = true;
    await tab.reopen();
    expect([tab.sending, tab.shown.state]).toEqual([{ button: null, isThere: false, form: null, answer: null }, "not-saved"]);
    await tab.page("online");
    await session.pass(60_000);
    expect([says(tab), sends(session)]).toEqual([`This plan is not with The venue. A send today at ${PRESSED} was not finished.`, []]);
    allIsWell(session);
  });

  it("the phone was in a pocket for an hour: past the two minutes nothing leaves, whatever had been waiting", async () => {
    for (const waiting of ["save", "send"] as const) {
      const { session, tab } = await asking();
      if (waiting === "save") await tab.change(moved(3));
      await tab.sendsIt();
      await lost(session, waiting);
      const { length } = sends(session);
      tab.sleeps("kept");
      session.answers = true;
      await session.pass(3_600_000);
      await tab.wakes("restored");
      await session.pass(LAST_WAITS);
      expect([sends(session).length, planAt(session).review, says(tab)])
        .toEqual([length, "draft", waiting === "save" ? "Your last changes were not saved in time." : `This plan is not with The venue. A send today at ${PRESSED} was not finished.`]);
      allIsWell(session);
    }
  });

  it("the browser had kept the page for the way back, a minute after the press: it is asked for again under its key", async () => {
    const { session, tab } = await asking();
    await tab.sendsIt();
    session.arrive(out(session, "send"));
    tab.sleeps("kept");
    session.answers = true;
    await session.pass(60_000);
    await tab.wakes("restored");
    await session.settle();
    expect([keys(session).length, says(tab), atTheVenue(session)]).toEqual([1, `Sent to The venue today at ${PRESSED}`, [1, 1, 1]]);
    allIsWell(session);
  });

  it("everything this browser keeps is cleared in the middle of it: nothing of the plan is written back there", async () => {
    for (const waiting of ["save", "send"] as const) {
      const { session, tab } = await asking();
      if (waiting === "save") await tab.change(moved(3));
      await tab.sendsIt();
      expect(session.wire.map(({ asked }) => asked.what)).toEqual([waiting]);
      const base = deviceKey(scopeOf("anna", VENUE.id, PLAN), "bridge", "base");
      expect(session.deviceOf(tab).kept.has(base)).toBe(true);
      await session.clear(0);
      await answered(session, waiting);
      await session.pass(LAST_WAITS);
      expect(session.deviceOf(tab).kept.has(base)).toBe(false);
    }
  });

  it("they sign out while it is on its way, and this browser's records are cleared: nobody says that it was not sent", async () => {
    const { session, tab } = await asking();
    await tab.sendsIt();
    // Work of theirs that is not saved keeps the page.
    await tab.change(moved(3));
    await session.signIn(0, { kind: "signed-out" });
    expect(says(tab)).toBe("The plan is on its way\u2026");
    await session.clear(0);
    expect(says(tab)).toBe("Sign in to see whether this plan has gone.");
    session.arrive(out(session, "send"));
    expect(session.seen().sends).toEqual([]);
  });

  it("this device keeps nothing: the plan goes all the same, and the page asks before it is left", async () => {
    const { session, tab } = await asking();
    session.deviceOf(tab).full = true;
    await tab.sendsIt();
    expect([sends(session).length, tab.asksBeforeLeaving]).toEqual([1, true]);
    await answered(session, "send");
    expect([says(tab), atTheVenue(session)]).toEqual([`Sent to The venue today at ${PRESSED}`, [1, 1, 1]]);
  });
});

describe("the platform says no", () => {
  it("a colleague saved before it arrived: nothing went, the newer version is brought in first, and then it can be sent", async () => {
    const { session, tab } = await asking();
    await tab.sendsIt();
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    session.answers = true;
    await session.settle();
    expect([says(tab), tab.form.sendWords, tab.form.actions.map(({ id }) => id), atTheVenue(session)]).toEqual(["The plan changed. Check it and send again.", null, ["reload"], [0, 0, 0]]);
    // It is not taken from under what they are reading, though Studio is at rest and the platform is asked twice how the plan stands.
    await tab.rests(true);
    const asks = session.sent("state").length;
    await session.pass(2 * TIMING.stateEveryMs + 1000);
    expect([tab.reloads, session.sent("state").length - asks, says(tab)]).toEqual([0, 2, "The plan changed. Check it and send again."]);
    await tab.press("reload");
    expect([tab.reloads, tab.sending]).toEqual([1, { button: "Send to The venue", isThere: false, form: null, answer: null }]);
    await tab.opensForm();
    await tab.sendsIt();
    expect([planAt(session).frozen?.at(-1)?.document.room.pieces.length, keys(session).length]).toEqual([3, 2]);
    allIsWell(session);
  });

  it("words were taken out of it between the save and the send: it does not go before they have looked at it", async () => {
    const { session, tab } = await opened(serverWith([planOf(documentOf(piece(1), piece(2)))], { switches: OPEN }));
    await tab.change(worded(1, { label: "Mary Smith" }));
    await session.pass(1500);
    await tab.opensForm();
    session.act({ type: "erasure", planId: PLAN, name: "Mary Smith" });
    await tab.sendsIt();
    expect([says(tab), tab.form.sendWords, tab.form.actions.map(({ id }) => id), atTheVenue(session)]).toEqual(["Some words were taken out of this plan for privacy. Look at it and send again.", null, ["reload"], [0, 0, 0]]);
    await tab.press("reload");
    await tab.opensForm();
    await tab.sendsIt();
    expect([planAt(session).review, JSON.stringify(planAt(session).frozen).includes("Mary Smith")]).toEqual(["submitted", false]);
    allIsWell(session);
  });

  it("it was busy with the plan: the same again at once, three times; and then it was not sent", async () => {
    const { session, tab } = await asking();
    await tab.sendsIt();
    for (let time_ = 0; time_ < TIMING.retryAtOnce; time_ += 1) await answered(session, "send", refused(409, "RETRY"));
    expect(says(tab)).toBe("The plan is on its way\u2026");
    await answered(session, "send", refused(409, "RETRY"));
    session.answers = true;
    await session.pass(LAST_WAITS);
    expect([says(tab), tab.form.sendWords, planAt(session).review]).toEqual(["Venviewer was busy. Try again.", "Try again", "draft"]);
    await tab.sendsIt();
    expect(atTheVenue(session)).toEqual([1, 1, 1]);
  });

  it.each([
    ["among the details", (retryAfterSeconds: number) => ({ details: { retryAfterSeconds } })],
    ["beside the code, as the platform's own limit says it here", (retryAfterSeconds: number) => ({ retryAfterSeconds })],
  ])("too many requests: once more after the wait it names %s, and then it was not sent", async (_where, said) => {
    const slower = (seconds: number): NetworkAnswer => refused(429, "RATE_LIMITED", said(seconds));
    const { session, tab } = await asking();
    await tab.sendsIt();
    await answered(session, "send", slower(40));
    await session.pass(39_999);
    expect(session.wire.some((one) => one.asked.what === "send")).toBe(false);
    await session.pass(1);
    await answered(session, "send", slower(1));
    expect(says(tab)).toBe("Venviewer was busy. Try again.");
    // The wait it names is longer than the press may still leave.
    const other = await asking();
    await other.tab.sendsIt();
    await answered(other.session, "send", slower(121));
    expect(says(other.tab)).toBe("Venviewer was busy. Try again.");
  });

  it("a fault of this side's: it was not sent, the plan is read again, and the next press has a key of its own", async () => {
    for (const answer of [refused(409, "IDEMPOTENCY_KEY_REUSED"), refused(400, "VALIDATION_ERROR"), refused(409, "PLAN_FORMAT_NEWER")]) {
      const { session, tab } = await asking();
      await tab.sendsIt();
      const { asked: first } = out(session, "send");
      const loads = session.sent("load").length;
      await answered(session, "send", answer);
      expect([says(tab), session.sent("load").length]).toEqual(["Nothing was sent. Something went wrong on our side. Try again, or come back to it later.", loads + 1]);
      session.answers = true;
      await session.settle();
      await tab.sendsIt();
      expect([says(tab), planAt(session).sends?.at(-1)?.key === (first.what === "send" ? first.key : "")]).toEqual([`Sent to The venue today at ${PRESSED}`, false]);
    }
  });

  it("the same after a sending that nobody answered: whether that one went is asked of the plan, and not guessed", async () => {
    for (const answer of [refused(400, "VALIDATION_ERROR"), refused(403, "FORBIDDEN"), refused(404, "NOT_FOUND")]) {
      const { session, tab } = await asking();
      await tab.sendsIt();
      await answerLost(session, "send");
      await session.pass(1000);
      await answered(session, "send", answer);
      claimsNothing(tab);
      await answered(session, "load");
      expect([says(tab), atTheVenue(session)]).toEqual([`Sent to The venue today at ${PRESSED}`, [1, 1, 1]]);
    }
  });

  it("the same, and the plan cannot be read after it either: it is not known, and nobody says more than that", async () => {
    for (const [gone, words] of [[false, "You can no longer change this plan, and it is not known whether it was sent."], [true, "This plan is no longer on Venviewer, and it is not known whether it was sent."]] as const) {
      const { session, tab } = await asking();
      await tab.sendsIt();
      await answerLost(session, "send");
      if (gone) session.act({ type: "delete", planId: PLAN });
      else session.server = { ...session.server, plans: { ...session.server.plans, [PLAN]: { ...planAt(session), owner: "ben" } } };
      session.answers = true;
      await session.pass(5000);
      expect([says(tab), tab.form.sendWords]).toEqual([words, null]);
    }
  });

  it("sending was closed meanwhile: that is said, and there is no button from then on", async () => {
    const { session, tab } = await asking();
    session.act({ type: "switches", switches: { ...OPEN, sendRoute: "closed" } });
    session.answers = true;
    await tab.sendsIt();
    expect([says(tab), tab.form.sendWords]).toEqual(["Plans can’t be sent from this page yet.", null]);
    await tab.shutsForm();
    expect([tab.sending, tab.shown.words]).toEqual([{ button: null, isThere: false, form: null, answer: null }, "Saved"]);
  });

  it("sending was closed, and is open again with the form still there: it asks afresh, and does not say beside its button that sending is not open", async () => {
    const { session, tab } = await asking();
    session.act({ type: "switches", switches: { ...OPEN, sendRoute: "closed" } });
    session.answers = true;
    await tab.sendsIt();
    session.act({ type: "switches", switches: OPEN });
    await tab.change(moved(3));
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    await session.pass(10_000);
    await tab.press("mine");
    await session.pass(10_000);
    expect([tab.form.title, says(tab), tab.form.sendWords]).toEqual(["Send this plan to The venue?", NO_DATE, "Send it now"]);
    allIsWell(session);
  });

  it("no answer came, and the plan was taken back at another device before it was asked for again: nothing says that it is sent", async () => {
    const { session, tab } = await asking();
    await tab.sendsIt();
    await answerLost(session, "send");
    session.act({ type: "review", planId: PLAN, status: "withdrawn" });
    await session.pass(1000);
    await answered(session, "send");
    // The plan has not been read again yet: it can be sent as before.
    expect([tab.sending.button, tab.shown.readOnly, tab.shown.detail]).toEqual(["Send to The venue", null, null]);
    session.answers = true;
    await answered(session, "load");
    expect([says(tab), tab.form.title, tab.shown.readOnly, tab.form.sendWords, atTheVenue(session)])
      .toEqual(["This plan went to The venue, and has been withdrawn since.", "Send it to The venue again?", null, "Send it now", [1, 1, 1]]);
    allIsWell(session);
  });
});

describe("what goes, and what does not", () => {
  it("a guest list stays on this device: the form says so before the press, and not where nothing stays", async () => {
    const { tab } = await opened();
    await tab.opensForm();
    expect(tab.form.lines).toEqual([NO_DATE, NEXT]);
    expect(await tab.types("list", '["Ada"]')).toBe(true);
    expect(tab.form.lines).toEqual([NO_DATE, "Guest names stay on this device and do not go.", NEXT]);
    expect(await tab.types("lighting", "warm")).toBe(true);
    expect(tab.form.lines).toContain("Guest names and light scenes stay on this device and do not go.");
    expect(await tab.types("setups", "early")).toBe(true);
    expect(tab.form.lines).toContain("Guest names, activity set-ups and light scenes stay on this device and do not go.");
    expect(tab.shown.deviceOnly).toEqual(["Guest names, activity set-ups and light scenes stay on this device"]);
    // The tool says it while somebody draws, and the plan's own line never does.
    const said = tab.shown.deviceOnly;
    expect(await tab.types("marks", "a line")).toBe(true);
    expect([tab.form.lines.at(-2), tab.shown.deviceOnly]).toEqual(["Guest names, activity set-ups, light scenes and drawings on the floor stay on this device and do not go.", said]);
  });

  // Every guided layout leaves such a record, and nobody has written anything in it.
  it("how a room was asked for is nobody's own words: neither the form nor the plan's own line speaks of it", async () => {
    const { tab } = await opened();
    expect(await tab.types("request", '{"style":"banquet","guests":96}')).toBe(true);
    await tab.opensForm();
    expect([tab.form.lines, tab.shown.deviceOnly]).toEqual([[NO_DATE, NEXT], []]);
  });

  it("the date is what a venue asks for first: the form says before the press whether it goes", async () => {
    const { session, tab } = await opened();
    await tab.opensForm();
    // The real records have a remark of the person's beside the event, which has a line of its own.
    const goes = async (more: Partial<PlanBrief>): Promise<readonly string[]> => {
      await tab.change(said(more));
      await session.pass(5000);
      return tab.form.lines.slice(0, -1).filter((line) => !line.startsWith("Event notes"));
    };
    expect(await goes({ schedule: [activity(1)] })).toEqual([`The running order goes with it. ${NO_DATE}`]);
    expect(await goes({ guests: "96" })).toEqual([`The number of guests and the running order go with it. ${NO_DATE}`]);
    expect(await goes({ date: "2027-10-02", guests: "" })).toEqual(["The date, Saturday 2 October 2027, and the running order go with it."]);
    expect(await goes({ guests: "96", exclusive: true })).toEqual(["The date, Saturday 2 October 2027, the number of guests, the running order and your question about exclusive hire go with it."]);
    expect(await goes({ schedule: [], guests: "", exclusive: false })).toEqual(["The date, Saturday 2 October 2027, goes with it."]);
    await tab.sendsIt();
    await session.pass(5000);
    expect(planAt(session).frozen?.at(-1)?.document.brief?.date).toBe("2027-10-02");
    allIsWell(session);
  });

  it("a plan that nobody has named is offered the name of its event, and goes under it", async () => {
    const { session, tab } = await opened(theServer({ name: "Untitled Layout" }));
    await tab.change(said({ title: "Harvest supper" }));
    await session.pass(5000);
    await tab.opensForm();
    expect(tab.form.name).toMatchObject({ label: "The plan’s name", value: "Harvest supper" });
    await tab.sendsIt();
    await session.pass(5000);
    expect([bodyOf(sends(session)[0]).name, planAt(session).name]).toEqual(["Harvest supper", "Harvest supper"]);
    allIsWell(session);
  });

  it("and one that has a name keeps it, whatever its event is called", async () => {
    const { session, tab } = await opened();
    await tab.change(said({ title: "Harvest supper" }));
    await session.pass(5000);
    await tab.opensForm();
    expect(tab.form.name).toMatchObject({ value: "A made-up plan" });
  });
});

describe("they changed the plan after the press, and changed it back", () => {
  it("it stands as it did at the press: it can be sent, and no reload is offered beside that, which would bring in nothing", async () => {
    const { session, tab } = await opened();
    await tab.opensForm();
    session.answers = false;
    await tab.change(moved(3));
    await tab.sendsIt();
    await tab.change(moved(5));
    session.answers = true;
    await session.pass(10_000);
    await tab.change(moved(3));
    await session.pass(6000);
    expect([tab.shown.words, says(tab), tab.form.sendWords, tab.offers.includes("reload"), sends(session)]).toEqual(["Saved", "The plan changed. Check it and send again.", "Send it now", false, []]);
    await tab.sendsIt();
    await session.pass(4000);
    expect([tab.shown.readOnly?.reason, atTheVenue(session)[0]]).toEqual(["sent", 1]);
    allIsWell(session);
  });
});

describe("pressed in a window that does not send", () => {
  it("the one that sends is reading the plan first, and no answer comes: this one says that the plan is being checked, and not that it is on its way", async () => {
    const { session, tab: first } = await opened();
    const other = await session.open(PLAN);
    await other.opensForm();
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    session.answers = false;
    await session.pass(60_500);
    await answered(session, "state");
    await other.sendsIt();
    await session.pass(1000);
    expect([other.form.working, first.form.working, sends(session)]).toEqual(["Checking the plan before it goes…", "Checking the plan before it goes…", []]);
    allIsWell(session);
  });

  it("the plan changed under them, and they are asked which version stays: the form offers no reload beside that, which would only ask the same", async () => {
    const { session } = await opened();
    const other = await session.open(PLAN);
    await other.opensForm();
    session.act({ type: "colleague-saves", planId: PLAN, document: moved(7)(currentOf(planAt(session)).document) });
    await other.change(added(9));
    await session.pass(5000);
    await other.sendsIt();
    await session.pass(4000);
    expect([other.shown.state, other.offers.includes("mine"), other.offers.includes("reload")]).toEqual(["changed-elsewhere", true, false]);
    allIsWell(session);
  });
});

describe("two windows that nobody looks at, and a send that nobody answered", () => {
  it("a window is still opening, with words taken out of the plan, while another begins to send it and is closed: what it had asked before that press says nothing of it", async () => {
    const { session, tab } = await opened();
    await tab.change(worded(1, { label: "The table of Mary Smith" }));
    await session.pass(5000);
    await tab.opensForm();
    session.act({ type: "erasure", planId: PLAN, name: "Mary Smith" });
    session.answers = false;
    const beside = await session.open(PLAN);
    await answered(session, "load");
    // When the words went is asked for, and the platform has said so before the press.
    session.arrive(out(session, "state"));
    await tab.sendsIt();
    tab.close();
    const before = session.sent("load").length;
    session.answer(out(session, "state"));
    await session.settle();
    expect([beside.plan, session.sent("load").length - before]).toEqual([null, 1]);
    session.answers = true;
    await session.settle();
    await session.pass(3000);
    expect(says(beside)).toBe(`This plan is not with The venue. A send today at ${PRESSED} was not finished.`);
    allIsWell(session);
  });

  it.each([["never came", false], ["had come", true]])("it %s: one of them reads the plan, both say what became of it, and they do not hand it to each other without end", async (_how, came) => {
    const { session, tab } = await opened();
    const beside = await session.open(PLAN);
    await tab.opensForm();
    session.answers = false;
    await tab.sendsIt();
    if (came) await answerLost(session, "send");
    else await lost(session, "send");
    await tab.page("offline");
    await tab.page("hidden");
    await beside.page("hidden");
    await session.pass(125_000);
    const before = session.sent("load").length;
    await tab.page("online");
    session.answers = true;
    await session.pass(65_000);
    const words = came ? `Sent to The venue today at ${PRESSED}` : `This plan is not with The venue. A send today at ${PRESSED} was not finished.`;
    expect([says(tab), says(beside), session.faults, session.sent("load").length - before < 4]).toEqual([words, words, [], true]);
    allIsWell(session);
  });
});

describe("the plan went, nobody heard of it here, and by the next look the venue has given it back", () => {
  const HOUR = 3_600_000;
  const BACK = [
    ["changes_requested", "This plan went to The venue, and they have asked for changes."],
    ["rejected", "This plan went to The venue, and they have turned it down."],
    ["withdrawn", "This plan went to The venue, and has been withdrawn since."],
  ] as const;
  const NOT_KNOWN = "The plan is not with The venue now, so you can send it again.";
  const review = (session: Session, status: (typeof BACK)[number][0]): void => { session.act({ type: "review", planId: PLAN, status }); };

  describe.each(BACK)("%s", (status, sentence) => {
    it.each(["the page is opened again", "the page slept, and is woken", "a second tab is opened beside the one that sleeps"])("%s: the send is not called unfinished", async (how) => {
      const { session, tab } = await asking();
      await tab.sendsIt();
      session.arrive(out(session, "send"));
      if (how === "the page is opened again") tab.close();
      else tab.sleeps("kept");
      session.answers = true;
      await session.pass(3 * HOUR);
      review(session, status);
      await session.pass(HOUR);
      const isWoken = how === "the page slept, and is woken";
      if (isWoken) await tab.wakes("visible");
      const seen = isWoken ? tab : await session.open(PLAN);
      await session.pass(5000);
      expect([says(seen), seen.form.title, seen.form.sendWords, sends(session).length]).toEqual([sentence, "Send it to The venue again?", "Send it now", 1]);
      allIsWell(session);
    });

    it("the form that said it was there says what became of it, though nothing was pressed here", async () => {
      const { session, tab } = await opened();
      await tab.opensForm();
      session.act({ type: "review", planId: PLAN, status: "submitted" });
      await session.pass(61_000);
      review(session, status);
      await session.pass(61_000);
      expect([says(tab), sends(session)]).toEqual([sentence, []]);
      allIsWell(session);
    });
  });

  /** Sent once and given back, and pressed for the second time with no answer: the page is closed, and `second` is on its way still. */
  async function twice(): Promise<{ readonly session: Session; readonly second: Sending }> {
    const { session, tab } = await opened();
    await tab.opensForm();
    await tab.sendsIt();
    review(session, "changes_requested");
    await session.pass(65_000);
    await tab.press("reload");
    await session.pass(1000);
    await tab.opensForm();
    session.answers = false;
    await tab.sendsIt();
    tab.close();
    const second = session.wire.find((one) => one.alone && one.asked.what === "send");
    if (second === undefined) throw new Error("It never left");
    return { session, second };
  }

  /** As on a platform where nobody wrote down when the venue answered. */
  const forgetsWhen = (session: Session): void => {
    const { [PLAN]: plan } = session.server.plans;
    if (plan === undefined) throw new Error("No plan");
    session.server = { ...session.server, plans: { ...session.server.plans, [PLAN]: { ...plan, answers: [] } } };
  };

  it.each([
    ["it went, and the time tells it", true, true],
    ["it went, and nobody recorded when the venue answered", true, false],
    ["it never arrived", false, true],
  ])("the second time, with the same answer of the venue's as the first: %s", async (_how, went, isRecorded) => {
    const { session, second } = await twice();
    if (went) session.arrive(second);
    else session.lose(second, "failed");
    session.answers = true;
    await session.pass(60_000);
    if (went) review(session, "changes_requested");
    if (!isRecorded) forgetsWhen(session);
    const again = await session.open(PLAN);
    await session.pass(2000);
    const said = says(again);
    expect([went && isRecorded ? said : said.startsWith(NOT_KNOWN), again.form.sendWords, sends(session).length]).toEqual([went && isRecorded ? "This plan went to The venue, and they have asked for changes." : true, went && isRecorded ? "Send it now" : "Send it again", went ? 2 : 1]);
    // Whoever pressed has read what goes: they are told when that was, that they may press again, and nothing else.
    if (!went || !isRecorded) expect([again.form.title.replace(/\d{2}:\d{2}/u, "HH:MM"), again.form.lines]).toEqual(["The send today at HH:MM got no answer", [NOT_KNOWN]]);
    allIsWell(session);
  });

  it("the second time, and what became of it is not known; it comes late, and the venue gives the same answer again within the minute: then it is said", async () => {
    const { session, second } = await twice();
    const again = await session.open(PLAN);
    await answered(session, "load");
    expect(says(again)).toMatch(new RegExp(`^${NOT_KNOWN}`, "u"));
    session.arrive(second);
    session.answers = true;
    await session.pass(20_000);
    review(session, "changes_requested");
    await session.pass(61_000);
    expect([says(again), again.form.sendWords, sends(session).length]).toEqual(["This plan went to The venue, and they have asked for changes.", "Send it now", 2]);
    allIsWell(session);
  });

  it("not known, and at another device it is sent and turned down meanwhile: a press that reads the plan here, and comes to nothing, says so too", async () => {
    const { session, second } = await twice();
    session.lose(second, "failed");
    session.answers = true;
    const before = await session.open(PLAN, { online: false });
    await before.change(moved(5));
    before.close();
    const again = await session.open(PLAN);
    expect([says(again).startsWith(NOT_KNOWN), again.offers]).toEqual([true, ["open-saved-version"]]);
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    review(session, "rejected");
    session.deviceOf(again).refusesAside = true;
    await again.press("open-saved-version");
    await session.settle();
    expect(says(again)).toBe("This plan went to The venue, and they have turned it down.");
    allIsWell(session);
  });

  it("the second time, with another answer: that one is said", async () => {
    const { session, second } = await twice();
    session.arrive(second);
    session.answers = true;
    review(session, "rejected");
    const again = await session.open(PLAN);
    await session.pass(2000);
    expect(says(again)).toBe("This plan went to The venue, and they have turned it down.");
  });

  it.each([["changes_requested", "This plan went to The venue, and they have asked for changes."], ["rejected", "This plan went to The venue, and they have turned it down."]] as const)("it was called unfinished, comes after all while the page sleeps, and the venue answers it (%s): that is said, and not that it was not finished", async (status, sentence) => {
    const { session, tab } = await asking();
    await tab.sendsIt();
    session.lose(out(session, "send"));
    await session.settle();
    const [late] = session.wire.filter(({ alone }) => alone);
    if (late === undefined) throw new Error("It never left");
    session.wire = session.wire.filter((one) => one !== late);
    await tab.page("offline");
    await session.pass(125_000);
    await tab.page("online");
    session.answers = true;
    await session.pass(65_000);
    expect(says(tab)).toBe(`This plan is not with The venue. A send today at ${PRESSED} was not finished.`);
    tab.sleeps("kept");
    session.wire = [...session.wire, late];
    session.arrive(late);
    await session.pass(HOUR);
    session.act({ type: "review", planId: PLAN, status });
    await tab.wakes("visible");
    await session.pass(5000);
    expect([says(tab), tab.form.sendWords, atTheVenue(session)]).toEqual([sentence, "Send it now", [1, 1, 1]]);
    allIsWell(session);
  });

  it("it was called unfinished, and all that has happened since is a colleague's save: it still says so, and not that it went", async () => {
    const { session, tab } = await asking();
    await tab.sendsIt();
    tab.close();
    session.wire = [];
    session.answers = true;
    const again = await session.open(PLAN);
    await session.pass(2000);
    const unfinished = `This plan is not with The venue. A send today at ${PRESSED} was not finished.`;
    expect(says(again)).toBe(unfinished);
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    await session.pass(65_000);
    expect([says(again), revision(session), atTheVenue(session)]).toEqual([unfinished, 2, [0, 0, 0]]);
    allIsWell(session);
  });

  it.each([["changes_requested", "This plan went to The venue, and they have asked for changes."], ["rejected", "This plan went to The venue, and they have turned it down."]] as const)("it was called unfinished, the plan has been sent from another device and answered since (%s), and a window that is opened here reads that first: the other one says it too", async (status, sentence) => {
    const { session, tab } = await asking();
    await tab.sendsIt();
    tab.close();
    session.wire = [];
    session.answers = true;
    const again = await session.open(PLAN);
    await session.pass(2000);
    expect(says(again)).toBe(`This plan is not with The venue. A send today at ${PRESSED} was not finished.`);
    const phone = await session.open(PLAN, { device: 1 });
    await phone.opensForm();
    await phone.sendsIt();
    await session.pass(2000);
    phone.close();
    session.act({ type: "review", planId: PLAN, status });
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    await session.open(PLAN);
    await session.pass(65_000);
    expect([says(again), again.form.sendWords, atTheVenue(session)]).toEqual([sentence, "Send it now", [1, 1, 1]]);
    allIsWell(session);
  });

  it("it was not known: a colleague's save changes nothing of that, and another answer of the venue's does", async () => {
    const { session, second } = await twice();
    session.wire = session.wire.filter((one) => one !== second);
    session.answers = true;
    const again = await session.open(PLAN);
    await session.pass(2000);
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    await session.pass(65_000);
    expect(says(again).startsWith(NOT_KNOWN)).toBe(true);
    const phone = await session.open(PLAN, { device: 1 });
    await phone.opensForm();
    await phone.sendsIt();
    await session.pass(2000);
    phone.close();
    review(session, "rejected");
    await session.pass(65_000);
    expect(says(again)).toBe("This plan went to The venue, and they have turned it down.");
    allIsWell(session);
  });

  it("it was not known, and the plan is there after all: it says so", async () => {
    const { session, second } = await twice();
    session.wire = session.wire.filter((one) => one !== second);
    session.answers = true;
    const again = await session.open(PLAN);
    await session.pass(2000);
    expect(says(again).startsWith(NOT_KNOWN)).toBe(true);
    session.wire = [...session.wire, second];
    session.arrive(second);
    await session.pass(65_000);
    expect([says(again).startsWith("Sent to The venue today at"), planAt(session).review]).toEqual([true, "submitted"]);
    allIsWell(session);
  });
});

describe("while the venue has it", () => {
  async function sent(server = theServer()): Promise<{ readonly session: Session; readonly tab: Tab }> {
    const { session, tab } = await opened(server);
    await tab.opensForm();
    await tab.sendsIt();
    await tab.shutsForm();
    return { session, tab };
  }

  it("withdraw it to change it: it is taken back, the page opens it for changes, and it can be sent again", async () => {
    const { session, tab } = await sent();
    expect(tab.shown.actions).toEqual([{ id: "withdraw", label: "Withdraw it to change it" }]);
    await tab.press("withdraw");
    expect([planAt(session).review, tab.shown.detail, tab.offers]).toEqual(["withdrawn", "This plan can be changed again. Reload to change it.", ["reload"]]);
    await tab.press("reload");
    await tab.change(moved(3));
    await session.pass(1500);
    expect([reads(tab), place(session)]).toEqual(["Saved", 3]);
    await tab.opensForm();
    await tab.sendsIt();
    expect([planAt(session).review, atTheVenue(session), keys(session).length]).toEqual(["submitted", [2, 2, 2], 2]);
    allIsWell(session);
  });

  const AGAIN = "This plan can be changed again. Reload to change it.";
  const NOT_WITHDRAWN = `The plan was not withdrawn. Nothing was changed. Sent today at ${PRESSED}.`;
  const NOT_KNOWN = `No answer came, so it is not known whether the plan was withdrawn. Sent today at ${PRESSED}.`;
  /** "Withdraw it to change it", on a line that carries the press and loses the answer, and everything after it. */
  async function takenBackUnheard(session: Session, tab: Tab): Promise<void> {
    session.answers = false;
    await tab.press("withdraw");
    await answerLost(session, "withdraw");
    session.lose(out(session, "load"), "failed");
    await session.settle();
  }

  it("withdrawn, and the answer is lost: it is not known, until the plan has been read; then it is the only thing said", async () => {
    const { session, tab } = await sent();
    await takenBackUnheard(session, tab);
    expect([tab.shown.detail, tab.offers]).toEqual([NOT_KNOWN, ["withdraw"]]);
    session.answers = true;
    await session.pass(65_000);
    expect([tab.shown.detail, tab.offers, planAt(session).review]).toEqual([AGAIN, ["reload"], "withdrawn"]);
    allIsWell(session);
  });

  it("the form that says how to get the plan back is open, and they take it back: it goes as soon as that is heard, before the plan can be read", async () => {
    const { session, tab } = await opened();
    await tab.opensForm();
    await tab.sendsIt();
    session.answers = false;
    await tab.press("withdraw");
    expect(tab.form.title).toBe(`Sent to The venue today at ${PRESSED}`);
    await answered(session, "withdraw");
    expect([tab.shown.detail, tab.sending.form]).toEqual([AGAIN, null]);
    session.answers = true;
    await session.pass(65_000);
    expect(tab.sending.form).toBeNull();
    allIsWell(session);
  });

  it.each([[429, "RATE_LIMITED"], [401, "UNAUTHORIZED"], [403, "FORBIDDEN"]])("the withdrawal arrived unheard, and a second press is refused with %s: whether it was withdrawn is as unknown as before", async (status, code) => {
    const { session, tab } = await sent();
    await takenBackUnheard(session, tab);
    await tab.press("withdraw");
    await answered(session, "withdraw", { kind: "response", status, isJson: true, json: { error: "No", code } });
    // A sign-in that has run out is asked for afresh, and the withdrawal goes once more.
    if (session.wire.some(({ alone, asked }) => !alone && asked.what === "withdraw")) await answered(session, "withdraw", { kind: "response", status, isJson: true, json: { error: "No", code } });
    expect([tab.shown.detail, planAt(session).review]).toEqual([expect.stringContaining("it is not known whether the plan was withdrawn"), "withdrawn"]);
    session.answers = true;
    await session.pass(65_000);
    expect(tab.shown.detail).toBe(AGAIN);
    allIsWell(session);
  });

  it("the withdrawal is lost on its way there: once the plan has been read it says that the plan was not withdrawn, and stops saying so when the venue gives it back", async () => {
    const { session, tab } = await sent();
    session.answers = false;
    await tab.press("withdraw");
    session.lose(out(session, "withdraw"), "failed");
    await session.settle();
    expect(tab.shown.detail).toBe(NOT_KNOWN);
    session.answers = true;
    await answered(session, "load");
    expect([tab.shown.detail, tab.offers, planAt(session).review]).toEqual([NOT_WITHDRAWN, ["withdraw"], "submitted"]);
    session.act({ type: "review", planId: PLAN, status: "changes_requested" });
    await session.pass(65_000);
    expect([tab.shown.detail, tab.offers]).toEqual([AGAIN, ["reload"]]);
    allIsWell(session);
  });

  it.each([
    ["it was withdrawn by the first press: it is refused", "withdrawn", "withdrawn"],
    ["the venue has turned it down meanwhile: it is refused", "rejected", "rejected"],
    // From there it can be withdrawn as well.
    ["the venue has asked for changes meanwhile: it is taken", "changes_requested", "withdrawn"],
  ] as const)("pressed again before anything could be read, and %s; nothing says that the plan is with the venue still", async (_why, status, then) => {
    const { session, tab } = await sent();
    await takenBackUnheard(session, tab);
    if (status !== "withdrawn") session.act({ type: "review", planId: PLAN, status });
    await tab.press("withdraw");
    await answered(session, "withdraw");
    // The plan itself cannot be read for as long as the line stays so.
    expect([tab.shown.detail, tab.offers, planAt(session).review]).toEqual([AGAIN, ["reload"], then]);
    session.answers = true;
    await session.pass(65_000);
    expect([tab.shown.detail, tab.offers]).toEqual([AGAIN, ["reload"]]);
    await tab.press("reload");
    expect([reads(tab), tab.sending.button]).toEqual(["Saved", "Send to The venue"]);
    allIsWell(session);
  });

  it("withdrawn, and only the answer to that is heard: the page says at once that the plan can be changed again, and a page loaded then takes a change", async () => {
    const { session, tab } = await sent();
    session.answers = false;
    await tab.press("withdraw");
    await answered(session, "withdraw");
    expect([tab.shown.detail, tab.offers]).toEqual([AGAIN, ["reload"]]);
    session.lose(out(session, "load"), "failed");
    await session.settle();
    expect([tab.shown.detail, tab.offers]).toEqual([AGAIN, ["reload"]]);
    tab.close();
    // Opened again while nothing can be read still, it goes by what the device keeps.
    const again = await session.open(PLAN, { online: false });
    expect(again.shown.readOnly).toBeNull();
    expect(again.shown.detail ?? "").not.toContain("The venue");
    await again.change(moved(3));
    expect(again.shown.words).toBe("Offline: kept on this device");
    session.answers = true;
    await again.page("online");
    await session.pass(65_000);
    expect([reads(again), place(session), planAt(session).review]).toEqual(["Saved", 3, "withdrawn"]);
    allIsWell(session);
  });

  it.each([
    ["somebody else's page", { kind: "response", status: 200, isJson: false, json: null }],
    ["an answer that names no state", { kind: "response", status: 200, isJson: true, json: { data: {} } }],
    ["an answer that names another state", { kind: "response", status: 200, isJson: true, json: { data: { reviewStatus: "submitted" } } }],
  ] as const)("%s in place of the answer to a withdrawal is not taken for one: the plan is read", async (_what, instead) => {
    const { session, tab } = await sent();
    session.answers = false;
    await tab.press("withdraw");
    await answered(session, "withdraw", instead);
    expect([tab.shown.detail, tab.offers.includes("reload")]).toEqual([`Sent today at ${PRESSED}.`, false]);
    session.answers = true;
    await answered(session, "load");
    expect([tab.shown.detail, tab.offers, planAt(session).review]).toEqual([`Sent today at ${PRESSED}.`, ["withdraw"], "submitted"]);
    allIsWell(session);
  });

  it("withdrawn with its answer lost, and sent again from another device before this page could read the plan: it says when it went that time, and nothing of the withdrawal", async () => {
    const { session, tab } = await sent();
    const phone = await session.open(PLAN, { device: 1 });
    session.answers = false;
    await tab.press("withdraw");
    await answerLost(session, "withdraw");
    session.lose(out(session, "load"), "failed");
    await session.settle();
    expect(tab.shown.detail).toBe(NOT_KNOWN);
    await tab.page("offline");
    session.answers = true;
    await session.pass(65_000);
    await phone.press("reload");
    session.wall += 15 * 60_000;
    await phone.opensForm();
    await phone.sendsIt();
    await session.settle();
    const later = `Sent today at ${moment(planAt(session).sentAt ?? "", session.wall)}.`;
    await tab.page("online");
    await session.pass(65_000);
    expect([tab.shown.detail, tab.offers, later === `Sent today at ${PRESSED}.`]).toEqual([later, ["withdraw"], false]);
    allIsWell(session);
  });

  it("two windows: withdrawn from one with its answer lost, and sent again from it: the doubt about the first time does not stand beside the second", async () => {
    const { session, tab } = await sent();
    const second = await session.open(PLAN);
    await session.pass(3000);
    session.answers = false;
    await second.press("withdraw");
    await answerLost(session, "withdraw");
    session.answers = true;
    await session.pass(65_000);
    expect([second.shown.detail, tab.shown.detail]).toEqual([AGAIN, AGAIN]);
    await second.press("reload");
    session.wall += 15 * 60_000;
    await second.opensForm();
    await second.sendsIt();
    await session.pass(65_000);
    const later = `Sent today at ${moment(planAt(session).sentAt ?? "", session.wall)}.`;
    expect(planAt(session).review).toBe("submitted");
    for (const one of [tab, second]) expect(one.shown.detail).not.toMatch(/withdrawn/u);
    expect(second.shown.detail).toBe(later);
    allIsWell(session);
  });

  it("two windows: withdrawn from one, which hears nothing and is left for the other: that one finds out that the venue has it still", async () => {
    const { session, tab } = await sent();
    const second = await session.open(PLAN);
    await session.pass(3000);
    session.answers = false;
    await tab.press("withdraw");
    session.lose(out(session, "withdraw"), "failed");
    await session.settle();
    expect(second.shown.detail).toBe(NOT_KNOWN);
    await tab.page("hidden");
    session.answers = true;
    await session.settle();
    expect(second.shown.detail).toBe(NOT_WITHDRAWN);
    allIsWell(session);
  });

  /** The first request of a kind that the second window waits for. */
  const outOf = (session: Session, tab: Tab, what: Asked["what"]): Sending => {
    const one = session.wire.find((sending) => sending.tab === tab && !sending.alone && sending.asked.what === what);
    if (one === undefined) throw new Error(`No ${what} of ${tab.name} is on its way`);
    return one;
  };
  const answeredTo = async (session: Session, tab: Tab, what: Asked["what"]): Promise<void> => {
    if (outOf(session, tab, what).answer === null) session.arrive(outOf(session, tab, what));
    session.answer(outOf(session, tab, what));
    await session.settle();
  };

  it("a second window opens while it is taken back, on an answer from before that: it reads the plan once more, and neither says that the venue has it", async () => {
    const { session, tab } = await sent();
    // A newer version is what the page that opens has to bring in: it goes by its own reading, and not by the other's records.
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    session.answers = false;
    const second = await session.open(PLAN);
    session.arrive(outOf(session, second, "load"));
    await tab.press("withdraw");
    await answeredTo(session, tab, "withdraw");
    expect([tab.shown.detail, recordOf(session, tab).about.reviewStatus]).toEqual([AGAIN, "withdrawn"]);
    await answeredTo(session, second, "load");
    expect([tab.shown.detail, recordOf(session, tab).about.reviewStatus, second.outcome === null]).toEqual([AGAIN, "withdrawn", true]);
    session.answers = true;
    await session.settle();
    expect([second.shown.readOnly, second.sending.button, currentOf(planAt(session)).revision, recordOf(session, tab).about.canSend]).toEqual([null, "Send to The venue", 2, "review"]);
    allIsWell(session);
  });

  it("the venue has answered since this device last knew: the plan is read twice as it opens, and no more than that", async () => {
    const { session, tab } = await sent();
    tab.close();
    session.act({ type: "review", planId: PLAN, status: "changes_requested" });
    await session.settle();
    const before = session.sent("load").length;
    tab.start();
    await session.settle();
    expect([tab.sending.button, session.sent("load").length - before]).toEqual(["Send to The venue", 2]);
    await tab.reopen();
    expect([tab.sending.button, session.sent("load").length - before]).toEqual(["Send to The venue", 3]);
    allIsWell(session);
  });

  it("nobody answered as it opened, and the venue has answered the plan meanwhile: it is read once when the platform answers again", async () => {
    const { session, tab } = await sent();
    tab.close();
    session.act({ type: "review", planId: PLAN, status: "changes_requested" });
    session.answers = false;
    tab.start();
    await session.settle();
    await lost(session, "load");
    expect(tab.shown.readOnly?.reason).toBe("sent");
    const before = session.sent("load").length;
    session.answers = true;
    await session.pass(5000);
    expect([tab.offers, session.sent("load").length - before]).toEqual([["reload"], 1]);
    allIsWell(session);
  });

  it("the window that took it back is closed before it has read the plan: the other one, which sends from then on, reads it and can send it", async () => {
    const { session, tab } = await sent();
    const second = await session.open(PLAN);
    session.answers = false;
    await tab.press("withdraw");
    await answeredTo(session, tab, "withdraw");
    tab.close();
    await session.settle();
    await answeredTo(session, second, "load");
    await second.press("reload");
    session.answers = true;
    await session.settle();
    expect([second.shown.words, second.shown.readOnly, second.sending.button]).toEqual(["Saved", null, "Send to The venue"]);
    allIsWell(session);
  });

  it("the window that took it back is closed, and the plan is not open to them for a while: once it is again, the other one reads it before it rests, and can send it", async () => {
    const { session, tab } = await sent();
    session.answers = false;
    await tab.press("withdraw");
    const second = await session.open(PLAN);
    // What the device keeps now is that the plan is theirs again, and not whether it can be sent: the second window opens on that.
    await answeredTo(session, tab, "withdraw");
    await answeredTo(session, second, "load");
    session.lose(outOf(session, tab, "load"), "failed");
    session.act({ type: "claim", planId: PLAN, by: "ben" });
    tab.close();
    session.answers = true;
    await session.pass(65_000);
    // Nothing of theirs waits, so it says no more than that; and somebody else's plan has no button here.
    expect([reads(second), second.sending.button]).toEqual(["Saved", null]);
    session.act({ type: "claim", planId: PLAN, by: "anna" });
    await session.pass(65_000);
    expect([reads(second), second.offers, second.sending.button]).toEqual(["Saved", [], "Send to The venue"]);
    allIsWell(session);
  });

  it("a second window opens beside one that has not heard the venue's answer, and that one is closed: this one asks at once, and not a minute later", async () => {
    const { session, tab } = await sent();
    session.act({ type: "review", planId: PLAN, status: "changes_requested" });
    const second = await session.open(PLAN);
    expect(second.shown.readOnly?.reason).toBe("sent");
    tab.close();
    await session.settle();
    expect([second.shown.readOnly?.reason, second.offers]).toEqual(["sent", ["reload"]]);
    allIsWell(session);
  });

  it("taken back with changes of their own to keep, and the page is opened again with no connection before it had read the plan: the venue does not have it, and nothing says that it does", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await tab.change(moved(3));
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await session.pass(2000);
    await answeredTo(session, tab, "save");
    await answeredTo(session, tab, "load");
    await answeredTo(session, tab, "new-open");
    await tab.press("withdraw-and-keep");
    await answeredTo(session, tab, "withdraw");
    expect(recordOf(session, tab).about.reviewStatus).toBe("withdrawn");
    await tab.page("offline");
    tab.close();
    tab.start();
    await session.settle();
    expect([tab.shown.readOnly, /venue/iu.test(reads(tab))]).toEqual([null, false]);
    session.answers = true;
    await tab.page("online");
    await session.pass(65_000);
    expect([tab.shown.words, place(session), planAt(session).review]).toEqual(["Saved", 3, "withdrawn"]);
    allIsWell(session);
  });

  it("a window slept while the plan was on its way, and the venue has asked for changes since: its form says so, and does not go without a word", async () => {
    const { session, tab } = await opened();
    const second = await session.open(PLAN);
    session.answers = false;
    await tab.opensForm();
    await tab.sendsIt();
    expect(says(second)).toBe("The plan is on its way\u2026");
    second.sleeps("kept");
    session.answers = true;
    await session.settle();
    session.act({ type: "review", planId: PLAN, status: "changes_requested" });
    await session.pass(65_000);
    await tab.reopen();
    // The one that sleeps was next in line: after three seconds with no word the lock is taken from it.
    await session.pass(5000);
    await second.wakes("visible");
    await session.settle();
    expect([says(second), second.sending.form?.working]).toEqual(["This plan went to The venue, and they have asked for changes.", null]);
    allIsWell(session);
  });

  it("a browser with no locks: one window was told that the plan is too large, and the other has saved it since: the first says Saved, and has its button again", async () => {
    const { session, tab } = await opened(theServer(), { locks: false });
    const second = await session.open(PLAN);
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    // The first may have been altered on its way, and is sent once more.
    for (const code of ["PLAN_TOO_LARGE", "PLAN_TOO_LARGE"]) {
      session.answer(outOf(session, tab, "save"), refused(413, code));
      await session.settle();
    }
    expect([tab.shown.state, tab.shown.cause]).toEqual(["not-saved", "too-large"]);
    session.answers = true;
    await second.change(moved(4));
    await session.pass(5000);
    expect([second.shown.words, tab.shown.words, tab.sending.button, place(session)]).toEqual(["Saved", "Saved", "Send to The venue", 4]);
    allIsWell(session);
  });

  it.each([
    ["the venue's administrator", [], undefined, "Saved | Archived. Only an administrator can change it now."],
    ["a manager of the venue", ["ben"], "archived", null],
  ] as const)("%s sends it, and it is archived before that is answered: who may change it now is right before the plan can be read", async (_who, held, reason, words) => {
    const session = new Session(theServer({}, { staff: ["ben"], held: [...held] }));
    const tab = await session.open(PLAN, { person: "ben" });
    await tab.opensForm();
    session.answers = false;
    await tab.sendsIt();
    session.arrive(out(session, "send"));
    for (const status of ["approved", "archived"] as const) session.act({ type: "review", planId: PLAN, status });
    await answerLost(session, "send");
    await session.pass(1000);
    await answered(session, "send");
    expect([out(session, "load").asked.what, tab.shown.readOnly?.reason]).toEqual(["load", reason]);
    if (words !== null) expect(`${tab.shown.words} | ${tab.shown.detail ?? ""}`).toBe(words);
    allIsWell(session);
  });

  it("a browser with no locks: one window reads the plan while the other sends it, and the venue asks for changes: it reads once more, and then says that the plan can be changed again", async () => {
    const { session, tab } = await opened(theServer(), { locks: false });
    session.answers = false;
    const second = await session.open(PLAN);
    session.answer(outOf(session, second, "load"), refused(429, "RATE_LIMITED", { retryAfterSeconds: 5 }));
    await session.settle();
    await tab.opensForm();
    await tab.sendsIt();
    // It asks again before it can know that the plan has gone.
    await session.pass(6000);
    const asked = outOf(session, second, "load");
    await answered(session, "send");
    session.act({ type: "review", planId: PLAN, status: "changes_requested" });
    session.arrive(asked);
    session.answer(outOf(session, second, "load"));
    await session.settle();
    // What it was told and what this device knows are not the same, and which came later nobody can tell yet.
    expect([second.shown.detail, session.wire.some((one) => one.tab === second && one.asked.what === "load")]).toEqual(["Sent today at 12:00.", true]);
    allIsWell(session);
    session.answers = true;
    await session.pass(6000);
    expect([reads(second), second.offers]).toEqual(["View only | This plan can be changed again. Reload to change it.", ["reload"]]);
    allIsWell(session);
  });

  it("two days later the venue has it still: the day is said with the time", async () => {
    const { session, tab } = await sent();
    session.wall += 2 * 86_400_000;
    await tab.reopen();
    expect(reads(tab)).toMatch(/^With The venue · view only \| Sent on Thursday at \d\d:00\.$/u);
  });

  it("changed while it was on its way, on a device that keeps nothing, and the venue has given it back since: with the saved plan open again, nothing says that it is with them", async () => {
    const { session, tab } = await asking();
    session.deviceOf(tab).full = true;
    await tab.sendsIt();
    await tab.change(moved(3));
    await answered(session, "send");
    session.act({ type: "review", planId: PLAN, status: "changes_requested" });
    await tab.press("show-sent-plan");
    session.answers = true;
    await session.pass(61_000);
    expect([tab.shown.state, tab.sending.form]).toEqual(["saved", null]);
    allIsWell(session);
  });

  it("withdrawn with the form still open: it does not go on saying that the plan was sent", async () => {
    const { tab } = await opened();
    await tab.opensForm();
    await tab.sendsIt();
    await tab.press("withdraw");
    expect(tab.sending).toEqual({ button: null, isThere: false, form: null, answer: null });
  });

  it("the venue had approved it a moment before: it is not withdrawn, and the page says how it stands", async () => {
    const { session, tab } = await sent();
    session.act({ type: "review", planId: PLAN, status: "approved" });
    await tab.press("withdraw");
    expect([reads(tab), tab.offers, planAt(session).review]).toEqual([`Approved · view only | The plan was not withdrawn. Nothing was changed. Sent to The venue today at ${PRESSED}.`, [], "approved"]);
    allIsWell(session);
  });

  it("the venue asks for changes: the page opens the plan again, and it can be sent once more", async () => {
    const { session, tab } = await sent();
    session.act({ type: "review", planId: PLAN, status: "changes_requested" });
    await session.pass(61_000);
    expect(tab.offers).toEqual(["reload"]);
    await tab.press("reload");
    expect([reads(tab), tab.sending.button]).toEqual(["Saved", "Send to The venue"]);
    allIsWell(session);
  });

  it.each([
    ["went from here", false, /^Sent to The venue today at 12:00$/u], ["had gone from their phone", true, /^Sent to The venue today at 12:00$/u],
  ])("it %s, the venue changes it and then asks for changes, and a second tab has read both first: this one does not go on saying that the venue has it", async (_how, fromPhone, words) => {
    const { session, tab } = await opened(theServer({}, { staff: ["ben"] }));
    await tab.opensForm();
    if (fromPhone) {
      const phone = await session.open(PLAN, { device: 2 });
      await phone.opensForm();
      await phone.sendsIt();
      await session.pass(5000);
    }
    await tab.sendsIt();
    const venues = await session.open(PLAN, { device: 1, person: "ben" });
    await venues.change(moved(3));
    await session.pass(61_000);
    expect([says(tab), tab.shown.readOnly?.reason, tab.offers]).toEqual([expect.stringMatching(words), "sent", ["withdraw", "reload"]]);
    session.act({ type: "review", planId: PLAN, status: "changes_requested" });
    await session.open(PLAN);
    await session.pass(61_000);
    // The newer version is in the room that both show. The device's real records tell this one once of all that the other wrote, and it asks for a reload; the made-up ones tell it of each record, and it takes changes at once.
    expect([["Saved", "View only | This plan can be changed again. Reload to change it."].includes(reads(tab)), place(session), tab.sending.form]).toEqual([true, 3, null]);
    if (tab.offers.includes("reload")) await tab.press("reload");
    expect([tab.shown.words, tab.shown.readOnly, tab.sending]).toEqual(["Saved", null, { button: "Send to The venue", isThere: false, form: null, answer: { words: "The venue asked for changes today at 12:01.", note: "Answer 1: please leave the fire door clear.", missing: null, approved: false, changed: null, see: null } }]);
    allIsWell(session);
  });

  it.each([["looks on", false], ["sleeps meanwhile", true]])("the device keeps nothing of the send and says nothing of that, and the venue asks for changes: the tab beside it, which %s, does not go on saying that the venue has it", async (_how, sleeps) => {
    const { session, tab } = await opened();
    const beside = await session.open(PLAN);
    await tab.opensForm();
    session.answers = false;
    const { kept } = session.deviceOf(tab);
    vi.spyOn(kept, "set").mockImplementation(() => kept);
    await tab.sendsIt();
    await answered(session, "send");
    vi.restoreAllMocks();
    expect(says(tab)).toBe("Sent to The venue today at 12:00");
    if (sleeps) beside.sleeps("kept");
    session.act({ type: "review", planId: PLAN, status: "changes_requested" });
    session.answers = true;
    await session.pass(61_000);
    if (sleeps) {
      await tab.page("hidden");
      await beside.wakes("restored");
      await session.pass(61_000);
    }
    // The device's real records find that what they wrote is not there: the tab beside it has asked what became of the send, and says that it was not finished. The made-up ones do not, and it has only the button.
    expect([tab.sending.form, beside.sending.button]).toEqual([null, "Send to The venue"]);
    expect(says(beside)).not.toMatch(/\bsent\b/iu);
    if (beside.sending.form === null) await beside.opensForm();
    await beside.sendsIt();
    await session.pass(5000);
    // Unchanged, it is the one version still, which they are told of again.
    expect([planAt(session).review, atTheVenue(session), sends(session).length, keys(session).length]).toEqual(["submitted", [2, 1, 2], 2, 2]);
  });

  it("the venue's own people open it: it is not said to be sent to somebody else, and they are led to where they answer it", async () => {
    const { session } = await sent(theServer({}, { staff: ["ben"], held: ["ben"], platform: ["cleo"] }));
    const colleague = await session.open(PLAN, { device: 1, person: "ben" });
    expect([reads(colleague), colleague.shown.readOnly, colleague.shown.actions]).toEqual([
      `Sent for review · view only | Sent today at ${PRESSED}. It stays as it is until you reply or the sender withdraws it.`,
      { reason: "sent", words: "Sent for review · view only" }, [{ id: "reply", label: "Reply to this plan" }],
    ]);
    session.act({ type: "review", planId: PLAN, status: "under_review" });
    await session.pass(61_000);
    expect([reads(colleague), colleague.offers]).toEqual([`Sent for review · view only | Sent today at ${PRESSED}. It stays as it is until you reply or the sender withdraws it.`, ["reply"]]);
    session.act({ type: "review", planId: PLAN, status: "approved" });
    await session.pass(61_000);
    // It is answered: nothing is said of what goes until then.
    expect([reads(colleague), colleague.offers]).toEqual([`Approved · view only | Sent today at ${PRESSED}.`, []]);
    allIsWell(session);
  });

  it("a press on it leads to where the venue answers this plan; the venue's own plan they can also take back", async () => {
    const { session } = await sent(theServer({}, { staff: ["ben"], held: ["ben"] }));
    const colleague = await session.open(PLAN, { device: 1, person: "ben" });
    await colleague.press("reply");
    expect([colleague.went, planAt(session).review]).toEqual([[{ kind: "review", planId: PLAN }], "submitted"]);
    // A plan of the venue's: whoever may answer it may be who sent it.
    const own = new Session(theServer({ owner: "ben" }, { staff: ["ben"], held: ["ben"] })), other = await own.open(PLAN, { person: "ben" });
    await other.opensForm();
    expect(other.form.lines.at(-1)).toContain("While they have it, you can only look at it or withdraw it.");
    await other.sendsIt();
    await other.shutsForm();
    expect([other.shown.words, other.shown.actions]).toEqual(["Sent for review · view only", [{ id: "reply", label: "Reply to this plan" }, { id: "withdraw", label: "Withdraw it from review" }]]);
    allIsWell(session);
    allIsWell(own);
  });

  it("somebody who has only its link is not one of the venue's people: they read the general words, and are offered nothing", async () => {
    // A link opens only a plan that is nobody's: one that was sent before it was anybody's.
    const session = new Session(theServer({ owner: null, code: "event2", review: "submitted", sentAt: "2026-12-24T11:00:00.000Z" }));
    const guest = await session.open("event2", { person: null });
    expect([reads(guest), guest.shown.readOnly, guest.offers]).toEqual(["With The venue · view only", { reason: "sent", words: "With The venue · view only" }, []]);
    allIsWell(session);
  });

  it("one of the venue's own had changed it with no connection when it was sent: they are not told that it was sent to somebody else either", async () => {
    const { session, tab } = await opened(theServer({}, { staff: ["ben"], held: ["ben"] }));
    const colleague = await session.open(PLAN, { device: 1, person: "ben" });
    await colleague.page("offline");
    await colleague.change(moved(3));
    await tab.opensForm();
    await tab.sendsIt();
    await session.pass(5000);
    await colleague.page("online");
    await session.pass(61_000);
    expect(reads(colleague)).toBe("Changed elsewhere | This plan was sent for review, so it cannot be changed now. Your changes since then are kept on this device.");
    allIsWell(session);
  });

  it("somebody of the venue's has changed it since it was sent: they are told that it was changed", async () => {
    const { session, tab } = await sent(theServer({}, { staff: ["ben"] }));
    const venues = await session.open(PLAN, { device: 1, person: "ben" });
    await venues.change(moved(3));
    await session.pass(5000);
    await tab.reopen();
    expect(reads(tab)).toBe(`With The venue · view only | The newer saved version is open. Sent today at ${PRESSED}. The venue has changed this plan since it was sent.`);
    allIsWell(session);
  });

  it.each([["under_review", true], ["approved", false], ["archived", false]] as const)("the form that said so is open still, and the plan is %s: to withdraw it is spoken of only where that can be done (%s)", async (status, can) => {
    const { session, tab } = await opened();
    await tab.opensForm();
    await tab.sendsIt();
    session.act({ type: "review", planId: PLAN, status });
    await session.pass(61_000);
    expect([says(tab), tab.form.lines, tab.offers.includes("withdraw")]).toEqual([`Sent to The venue today at ${PRESSED}`, can ? [ANSWERS_YOU, TO_CHANGE] : [], can]);
  });
});
