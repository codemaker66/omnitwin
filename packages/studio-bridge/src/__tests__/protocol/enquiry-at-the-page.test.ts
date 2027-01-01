import { describe, expect, it } from "vitest";
import type { EnquiryWords } from "../../core/protocol/enquiry.js";
import type { ServerPlan, ServerState } from "../../model/protocol/server.js";
import { annasPlan, moved, piece, PLAN, said, worded } from "../../model/protocol/made-up.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import type { NetworkAnswer } from "../../ports/index.js";
import { allIsWell, place, placeHere, planAt, reads } from "./at-the-page.js";

// ---------------------------------------------------------------------------
// Somebody with no account sends their plan to the venue with an enquiry
// (contract 6.1): at a page, with the made-up platform behind it. The venue
// gets the plan on the screen and what was typed, once; the plan stays open;
// and an address stands nowhere but in the tab, and not there once it arrived.
// ---------------------------------------------------------------------------

const SECRET = "the secret of the browser that made it";
const OPEN = { saveRoute: "open", adoption: "open", newPlans: "open", sendRoute: "open" } as const;
const ELLA: EnquiryWords = { email: "ella@example.com", name: "Ella Reid", phone: "", message: "Can we visit before we decide?" };
const FIELD = "Your email address";

async function made(more: Partial<ServerPlan> = {}, { person = null, server = {}, options = {}, isMaker = true }: { readonly person?: string | null; readonly server?: Partial<Omit<ServerState, "plans">>; readonly options?: ConstructorParameters<typeof Session>[1]; readonly isMaker?: boolean } = {}): Promise<{ readonly session: Session; readonly tab: Tab }> {
  const session = new Session(annasPlan({ owner: null, secret: SECRET, ...more }, { switches: OPEN, ...server }), options);
  if (isMaker) session.deviceAt(0).secrets.set(PLAN, SECRET);
  return { session, tab: await session.open(PLAN, { person }) };
}
const atTheVenue = (session: Session): NonNullable<ServerPlan["enquiries"]> => planAt(session).enquiries ?? [];
const asked = (session: Session) => session.asked.flatMap((one) => (one.what === "enquire" ? [one] : []));
const sentPlace = (session: Session, at = -1): number | undefined => {
  const version = atTheVenue(session).at(at)?.version;
  return planAt(session).frozen?.find((one) => one.version === version)?.document.room.pieces[0]?.positionX;
};
const out = (session: Session) => {
  const one = session.wire.find(({ asked: { what }, alone }) => what === "enquire" && !alone);
  if (one === undefined) throw new Error("No enquiry is out");
  return one;
};
/** It gets there, and its answer is lost on the way back. */
async function arrivesAndIsLost(session: Session): Promise<void> {
  session.arrive(out(session));
  session.lose(out(session), "failed");
  await session.settle();
}
/** For as long as the page asks by itself, nothing gets there and nothing comes back. */
async function isNeverAnswered(session: Session): Promise<void> {
  for (let seconds = 0; seconds < 150; seconds += 10) {
    if (session.wire.some(({ asked: { what }, alone }) => what === "enquire" && !alone)) session.lose(out(session), "failed");
    await session.pass(10_000);
  }
}
/** One of the requests gets there, and its answer comes back or does not. */
async function getsThere(session: Session, one: Session["wire"][number], isLost: boolean): Promise<void> {
  session.arrive(one);
  const there = session.wire.find(({ answered }) => answered === one.answered);
  if (there === undefined) throw new Error("It is not on the wire");
  if (isLost) session.lose(there, "failed");
  else session.answer(there);
  await session.settle();
}
/** Only what comes back of the enquiry is lost: the plan is read, asked after and saved as ever. */
async function onlyItsAnswersAreLost(session: Session): Promise<void> {
  session.answers = false;
  for (let seconds = 0; seconds < 150; seconds += 5) {
    for (let one = session.wire.find(({ alone }) => !alone); one !== undefined; one = session.wire.find(({ alone }) => !alone)) {
      await getsThere(session, one, one.asked.what === "enquire");
    }
    await session.pass(5_000);
  }
  session.answers = true;
  await session.settle();
}
const answersWith = async (session: Session, answer: NetworkAnswer): Promise<void> => {
  session.answer(out(session), answer);
  await session.settle();
};
const refusal = (status: number, code: string, details: unknown = null): NetworkAnswer => ({ kind: "response", status, isJson: true, json: { error: "No.", code, details } });
const kept = (session: Session, tab: Tab): string => JSON.stringify([[...session.deviceOf(tab).kept], [...session.deviceOf(tab).large], [...tab.tabStore]]);

describe("a visitor sends their plan", () => {
  it("the venue gets the plan on the screen with what they typed, and the page says so; the plan stays open", async () => {
    const { session, tab } = await made();
    expect([tab.sending.button, tab.sending.form]).toEqual(["Send to The venue", null]);
    await tab.opensForm("Can we visit before we decide?");
    expect([tab.form.title, tab.form.sendWords, tab.form.closeWords, tab.form.name]).toEqual(["Send this plan to The venue?", "Send it now", "Not now", null]);
    expect(tab.form.ask?.map(({ field, label, value, maxLength, isNeeded, problem }) => [field, label, value, maxLength, isNeeded, problem])).toEqual([
      ["email", FIELD, "", 255, true, null], ["name", "Your name (optional)", "", 200, false, null], ["phone", "Your phone number (optional)", "", 30, false, null],
      ["message", "Your message to them (optional)", "Can we visit before we decide?", 2000, false, null],
    ]);
    expect(tab.form.lines.at(-1)).toBe("Their events team gets an email and answers you by email. Sending it does not book the room, and you can go on changing the plan here.");
    await tab.sendsEnquiry({ email: ELLA.email, name: ELLA.name });
    expect(tab.form).toMatchObject({ title: "Sent to The venue today at 12:00", sendWords: null, closeWords: "Close", ask: null });
    expect(tab.form.lines).toEqual(["They will answer you at ella@example.com.", "You also get an email to say that it arrived, unless you had one in the last 24 hours.", "They keep the plan as you sent it. If you change it, you can send it again."]);
    expect(atTheVenue(session).map(({ body: { email, name, message }, revision: of }) => [email, name, message, of])).toEqual([[ELLA.email, ELLA.name, ELLA.message, 1]]);
    // It is nobody's review: they go on working, and the plan is not removed any more.
    await tab.shutsForm();
    expect([planAt(session).review, tab.shown.readOnly, await tab.change(moved(3))]).toEqual(["draft", null, true]);
    await session.pass(2_000);
    expect([place(session), reads(tab)]).toEqual([3, "Saved | Sent to The venue today at 12:00. It has changed since then. Not in an account."]);
    allIsWell(session);
  });

  it("nothing of what was typed stands on the device, nor in the tab once it has arrived", async () => {
    const { session, tab } = await made();
    await tab.opensForm();
    await tab.tells(ELLA);
    expect([...session.deviceOf(tab).kept.values(), ...session.deviceOf(tab).large.values()].join(" ")).not.toContain("ella@");
    expect([...tab.tabStore.values()].join(" ")).toContain("ella@example.com");
    tab.pressesEnquiry();
    await session.settle();
    expect(tab.form.title).toContain("Sent to");
    expect(kept(session, tab)).not.toContain("ella");
    allIsWell(session);
  });

  it("without an address nothing leaves, and the field says why until something else stands there", async () => {
    const { session, tab } = await made();
    await tab.opensForm();
    const problem = (): string | null | undefined => tab.form.ask?.[0]?.problem;
    await tab.sendsEnquiry({ name: "Ella" });
    expect([problem(), tab.form.title, asked(session)]).toEqual(["Enter your email address, so that they can answer you.", "Send this plan to The venue?", []]);
    await tab.tells({ email: "ella@example" });
    expect(problem()).toBeNull();
    tab.pressesEnquiry();
    await session.settle();
    expect([problem(), asked(session)]).toEqual(["Check this address. It should look like name@example.com.", []]);
    allIsWell(session);
  });

  it("a change that is on its way is saved first, and goes with it", async () => {
    const { session, tab } = await made();
    await tab.opensForm();
    await tab.change(moved(5));
    expect(tab.form.lines).toContain("Your last changes are saved first, and go with it.");
    session.answers = false;
    await tab.sendsEnquiry(ELLA);
    expect([tab.form.working, tab.form.title, asked(session).length, tab.asksBeforeLeaving]).toEqual(["Saving your last changes first…", "Sending to The venue", 0, true]);
    session.answers = true;
    await session.settle();
    expect([tab.form.title, sentPlace(session), atTheVenue(session)[0]?.revision]).toEqual(["Sent to The venue today at 12:00", 5, 2]);
    allIsWell(session);
  });

  it("a change made after the press does not go with it: the page says that the plan has changed", async () => {
    const { session, tab } = await made();
    await tab.opensForm();
    await tab.change(moved(5));
    session.answers = false;
    await tab.sendsEnquiry(ELLA);
    await tab.change(moved(7));
    session.answers = true;
    await session.settle();
    await session.pass(3_000);
    expect(tab.form.title).toBe("Not sent to The venue");
    expect([tab.form.first, atTheVenue(session), tab.form.ask?.[0]?.value]).toEqual(["stopped", [], ELLA.email]);
    tab.pressesEnquiry();
    await session.settle();
    expect([tab.form.title, sentPlace(session)]).toEqual(["Sent to The venue today at 12:00", 7]);
    allIsWell(session);
  });

  it("two presses are one enquiry", async () => {
    const { session, tab } = await made();
    await tab.opensForm();
    await tab.tells(ELLA);
    session.answers = false;
    tab.pressesEnquiry();
    void tab.plan?.sending.send({ ask: ELLA, trap: "" });
    await session.settle();
    session.answers = true;
    await session.settle();
    expect([asked(session).length, atTheVenue(session).length]).toEqual([1, 1]);
    allIsWell(session);
  });

  it("a plan that nobody has named goes by the name of its event", async () => {
    const { session, tab } = await made({ name: "Untitled Layout" });
    await tab.change(said({ title: "Ella and Tom", date: "2027-05-14", guests: "96" }));
    await session.pass(3_000);
    await tab.opensForm();
    await tab.sendsEnquiry(ELLA);
    expect([planAt(session).name, asked(session)[0]?.body]).toMatchObject(["Ella and Tom", { eventDate: "2027-05-14", guestCount: 96, plan: { name: "Ella and Tom" } }]);
    // The event has another since, and the plan goes by that.
    await tab.shutsForm();
    await tab.change(said({ title: "Ella and Tom Reid", date: "2027-05-14", guests: "96" }));
    await session.pass(61_000);
    await tab.opensForm();
    await tab.sendsEnquiry(ELLA);
    expect([atTheVenue(session).length, planAt(session).name]).toEqual([2, "Ella and Tom Reid"]);
    allIsWell(session);
  });

  it("one that somebody has named keeps that name, whatever its event is called and however often it goes", async () => {
    const { session, tab } = await made({ name: "The barn plan" });
    for (const title of ["Ella and Tom", "Ella and Tom Reid"]) {
      await tab.change(said({ title }));
      await session.pass(61_000);
      await tab.opensForm();
      await tab.sendsEnquiry(ELLA);
      await tab.shutsForm();
      expect(planAt(session).name).toBe("The barn plan");
    }
    expect(atTheVenue(session)).toHaveLength(2);
    allIsWell(session);
  });

  it("it can be sent once more, and the button says whether anything has changed", async () => {
    const { session, tab } = await made();
    expect([tab.sending.button, tab.sending.isThere]).toEqual(["Send to The venue", false]);
    await tab.opensForm();
    await tab.sendsEnquiry(ELLA);
    await tab.shutsForm();
    // They have it: the button is there for whoever wants it, and asks nobody.
    expect([tab.sending.button, tab.sending.isThere]).toEqual(["Send it again", true]);
    await tab.change(moved(3));
    await session.pass(3_000);
    expect([tab.sending.button, tab.sending.isThere]).toEqual(["Send the changes", false]);
    await tab.opensForm();
    expect([tab.form.title, tab.form.lines[0], tab.form.ask?.[0]?.value]).toEqual(["Send it to The venue again?", "You last sent it today at 12:00. This sends it as it is now.", ""]);
    await tab.sendsEnquiry(ELLA);
    expect([atTheVenue(session).map(({ version }) => version), sentPlace(session, 0), sentPlace(session, 1)]).toEqual([[1, 2], 0, 3]);
    allIsWell(session);
  });
});

describe("the answer does not come", () => {
  it("it is asked for again under the same key, and the venue has it once", async () => {
    const { session, tab } = await made();
    await tab.opensForm();
    session.answers = false;
    await tab.sendsEnquiry(ELLA);
    await arrivesAndIsLost(session);
    expect([tab.form.title, tab.form.working, tab.asksBeforeLeaving]).toEqual(["Sending to The venue", "No answer yet. It may have arrived. Checking again.", true]);
    session.answers = true;
    await session.pass(1_100);
    expect([tab.form.title, atTheVenue(session).length, new Set(asked(session).map(({ key }) => key)).size, asked(session).length]).toEqual(["Sent to The venue today at 12:00", 1, 1, 2]);
    allIsWell(session);
  });

  it("nor within two minutes: the page says that it does not know, reads the plan for it, and finds out", async () => {
    const { session, tab } = await made();
    await tab.opensForm();
    session.answers = false;
    await tab.sendsEnquiry(ELLA);
    await arrivesAndIsLost(session);
    await isNeverAnswered(session);
    expect(tab.form.title).toBe("Did it reach The venue?");
    session.answers = true;
    await session.settle();
    expect([tab.form.title, tab.form.lines, tab.form.putRight]).toEqual(["Sent to The venue today at 12:00", ["They will answer you at ella@example.com.", "You also get an email to say that it arrived, unless you had one in the last 24 hours.", "They keep the plan as you sent it. If you change it, you can send it again."], "Use another email address"]);
    await tab.shutsForm();
    expect([tab.sending.button, reads(tab), kept(session, tab).includes("ella"), atTheVenue(session).length]).toEqual(["Send it again", "Saved | Sent to The venue today at 12:00. Not in an account.", false, 1]);
    allIsWell(session);
  });

  it("nor ever, though all else is answered: the plan alone says that it went", async () => {
    // One has gone before, so nothing else of the plan is another by it: neither its days nor its name.
    const { session, tab } = await made();
    await tab.opensForm();
    await tab.sendsEnquiry(ELLA);
    await tab.shutsForm();
    await tab.change(moved(3));
    await session.pass(120_000);
    await tab.opensForm();
    await tab.tells(ELLA);
    session.answers = false;
    tab.pressesEnquiry();
    await session.settle();
    await onlyItsAnswersAreLost(session);
    expect([tab.form.title, tab.form.putRight, atTheVenue(session).length]).toEqual(["Sent to The venue today at 12:02", "Use another email address", 2]);
    allIsWell(session);
  });

  it("the plan is in an account by the time that it is read for that: the page goes by the whole of it, or by what it had", async () => {
    const { session, tab } = await made({}, { person: "anna" });
    await tab.opensForm();
    session.answers = false;
    await tab.sendsEnquiry(ELLA);
    await isNeverAnswered(session);
    expect([tab.form.title, tab.sending.button]).toEqual(["Did it reach The venue?", "Did it reach The venue?"]);
    const { plans } = session.server, plan = plans[PLAN];
    if (plan === undefined) throw new Error("There is no plan");
    session.server = { ...session.server, plans: { ...plans, [PLAN]: { ...plan, owner: "anna" } } };
    // The minute's own question is out at that moment: the reading for the enquiry comes after it.
    await tab.page("visible");
    await session.settle();
    const isOut = (): readonly (Session["wire"][number])[] => session.wire.filter(({ alone }) => !alone), [state] = isOut();
    if (state === undefined) throw new Error("Nothing is asked");
    session.lose(state, "failed");
    await session.settle();
    const [read] = isOut();
    if (read === undefined) throw new Error("The plan is not read");
    expect([state.asked.what, read.asked.what]).toEqual(["state", "load"]);
    await getsThere(session, read, false);
    expect([tab.form.title, tab.sending.button]).toEqual(["Did it reach The venue?", "Did it reach The venue?"]);
    session.answers = true;
    await session.pass(61_000);
    expect([tab.form.title, tab.form.lines[0]]).toEqual(["Not sent to The venue", "This plan is in an account now, and goes to them from there."]);
    allIsWell(session);
  });

  it("another tab's went meanwhile and this one never arrived: it is not said to have gone, and one press sends it", async () => {
    const { session, tab } = await made();
    const other = await session.open(PLAN, { person: null });
    await tab.opensForm();
    session.answers = false;
    await tab.sendsEnquiry(ELLA);
    await isNeverAnswered(session);
    session.answers = true;
    await session.settle();
    await other.opensForm();
    await other.sendsEnquiry({ ...ELLA, message: "Is there a lift?" });
    expect(other.form.title).toBe("Sent to The venue today at 12:02");
    await tab.page("hidden");
    await tab.page("visible");
    await session.pass(61_000);
    expect([tab.form.title, tab.form.sendWords, atTheVenue(session).length]).toEqual(["Did it reach The venue?", "Try again", 1]);
    tab.pressesEnquiry();
    await session.settle();
    expect([tab.form.title, atTheVenue(session).map(({ body: { message } }) => message)]).toEqual(["Sent to The venue today at 12:03", ["Is there a lift?", ELLA.message]]);
    allIsWell(session);
  });

  it("looked at again, a page asks once and not twice for what became of it, and for nothing once the plan is in an account", async () => {
    const { session, tab } = await made({}, { person: "anna" });
    const looked = async (): Promise<number> => {
      const before = session.asked.length;
      await tab.page("hidden");
      await tab.page("visible");
      await session.settle();
      return session.asked.slice(before).filter(({ what }) => what === "load").length;
    };
    await tab.opensForm();
    await tab.sendsEnquiry(ELLA);
    await tab.shutsForm();
    await tab.change(moved(9));
    await session.pass(61_000);
    await tab.opensForm();
    session.answers = false;
    await tab.sendsEnquiry({ ...ELLA, message: "It has changed." });
    await isNeverAnswered(session);
    session.answers = true;
    await session.settle();
    expect([tab.form.title, await looked()]).toEqual(["Did it reach The venue?", 1]);
    await tab.shutsForm();
    await tab.press("to-account");
    await session.settle();
    await session.pass(3_000);
    if (tab.sending.form !== null) await tab.shutsForm();
    expect([planAt(session).owner, tab.shown.detail]).toEqual(["anna", expect.stringContaining("It has changed since then.")]);
    expect(await looked()).toBe(0);
    allIsWell(session);
  });

  it("nobody knows, they shut that, and the page is loaded again: it does not open by itself, and the plan says what became of it", async () => {
    const { session, tab } = await made();
    await tab.opensForm();
    session.answers = false;
    await tab.sendsEnquiry(ELLA);
    await arrivesAndIsLost(session);
    await isNeverAnswered(session);
    await tab.shutsForm();
    session.answers = true;
    await tab.reopen();
    await session.settle();
    expect([tab.sending.form, tab.sending.button, reads(tab)]).toEqual([null, "Send it again", "Saved | Sent to The venue today at 12:00. Not in an account."]);
    allIsWell(session);
  });

  it("a second one, in a tab that waits while another one saves: what its own reading says of it is not lost", async () => {
    const { session } = await made();
    const tab = await session.open(PLAN, { person: null });
    await tab.opensForm();
    await tab.sendsEnquiry(ELLA);
    await tab.shutsForm();
    await session.pass(61_000);
    await tab.opensForm();
    session.answers = false;
    await tab.sendsEnquiry({ ...ELLA, message: "And is there a cloakroom?" });
    await arrivesAndIsLost(session);
    await isNeverAnswered(session);
    await tab.shutsForm();
    expect([atTheVenue(session).length, tab.sending.button]).toEqual([2, "Did it reach The venue?"]);
    session.answers = true;
    await tab.reopen();
    await session.settle();
    expect([tab.sending.form, tab.sending.button, reads(tab)]).toEqual([null, "Send it again", "Saved | Sent to The venue today at 12:01. Not in an account."]);
    allIsWell(session);
  });

  it("the reading that said so was overtaken by another tab's save, and the next one does not come: it is not asked about again", async () => {
    const { session, tab } = await made({}, { options: { locks: false } });
    const saves = await session.open(PLAN, { person: null });
    await tab.opensForm();
    session.answers = false;
    await tab.sendsEnquiry(ELLA);
    await arrivesAndIsLost(session);
    await isNeverAnswered(session);
    await tab.shutsForm();
    for (const one of session.wire.filter(({ alone }) => !alone)) session.lose(one, "failed");
    await tab.reopen();
    const load = session.wire.find((one) => one.tab === tab && one.asked.what === "load" && !one.alone);
    if (load === undefined) throw new Error("The page asked for nothing");
    session.arrive(load);
    await saves.change(moved(9));
    await session.pass(1_500);
    const save = session.wire.find((one) => one.tab === saves && one.asked.what === "save" && !one.alone);
    if (save === undefined) throw new Error("Nothing was saved");
    await getsThere(session, save, false);
    const read = session.wire.find((one) => one.answered === load.answered);
    if (read === undefined) throw new Error("The reading is gone");
    session.answer(read);
    await session.settle();
    expect(tab.outcome).toBeNull();
    for (let one = session.wire.find((each) => each.tab === tab && !each.alone); tab.outcome === null && one !== undefined; one = session.wire.find((each) => each.tab === tab && !each.alone)) {
      session.lose(one, "failed");
      await session.settle();
    }
    // The plan waits for its reading, so nothing can be sent yet; and nothing is asked either.
    expect([tab.outcome?.kind, tab.sending.form, tab.sending.button]).toEqual(["plan", null, null]);
    session.answers = true;
    await session.pass(61_000);
    expect([tab.sending.button, reads(tab)]).toEqual(["Send the changes", "Saved | Sent to The venue today at 12:00. It has changed since then. Not in an account."]);
    allIsWell(session);
  });

  it("with another address after no answer it says that they may have both, and so they have", async () => {
    const { session, tab } = await made();
    await tab.opensForm();
    session.answers = false;
    await tab.sendsEnquiry({ ...ELLA, email: "ela@example.com" });
    await arrivesAndIsLost(session);
    await isNeverAnswered(session);
    await tab.tells({ email: ELLA.email });
    expect([tab.form.sendWords, tab.form.lines[0]]).toEqual(["Send it now", "We could not find out whether what you sent today at 12:00 arrived. You have changed it since, so this goes as another enquiry, and they may then have both."]);
    tab.pressesEnquiry();
    session.answers = true;
    await session.settle();
    expect([tab.form.title, atTheVenue(session).map(({ body: { email } }) => email)]).toEqual(["Sent to The venue today at 12:02", ["ela@example.com", ELLA.email]]);
    allIsWell(session);
  });

  it("nor within two minutes: the page says that it does not know, and one press finds out", async () => {
    const { session, tab } = await made();
    await tab.opensForm();
    session.answers = false;
    await tab.sendsEnquiry(ELLA);
    await arrivesAndIsLost(session);
    await isNeverAnswered(session);
    expect([tab.form.title, tab.form.sendWords, tab.form.closeWords]).toEqual(["Did it reach The venue?", "Try again", "Close"]);
    await tab.shutsForm();
    expect(tab.sending.button).toBe("Did it reach The venue?");
    // They go on with the plan meanwhile, and nothing has come of reading it. What went is what is asked after.
    await tab.change(moved(8));
    await tab.opensForm();
    tab.pressesEnquiry();
    await session.settle();
    session.arrive(out(session));
    await session.settle();
    session.answer(out(session));
    session.answers = true;
    await session.settle();
    await session.pass(5_000);
    expect([tab.form.title, atTheVenue(session).length, sentPlace(session), placeHere(tab)]).toEqual(["Sent to The venue today at 12:00", 1, 0, 8]);
    allIsWell(session);
  });

  it("it never arrived, and the plan has changed since: the page says so, and the next press sends the plan as it is", async () => {
    const { session, tab } = await made();
    await tab.opensForm();
    session.answers = false;
    await tab.sendsEnquiry(ELLA);
    await isNeverAnswered(session);
    await tab.shutsForm();
    session.answers = true;
    await session.settle();
    await tab.change(moved(8));
    await session.pass(5_000);
    await tab.opensForm();
    tab.pressesEnquiry();
    await session.settle();
    expect([tab.form.title, tab.form.lines[0], atTheVenue(session)]).toEqual(["Not sent to The venue", "The plan changed. Check it and send again.", []]);
    tab.pressesEnquiry();
    await session.settle();
    expect([tab.form.title, sentPlace(session), atTheVenue(session).length]).toEqual(["Sent to The venue today at 12:02", 8, 1]);
    allIsWell(session);
  });

  it("the page is loaded again while it goes: the next one finds out, and the venue has it once", async () => {
    const { session, tab } = await made();
    await tab.opensForm();
    session.answers = false;
    await tab.sendsEnquiry(ELLA);
    session.arrive(out(session));
    await tab.reopen();
    session.answers = true;
    await session.settle();
    expect([tab.form.title, atTheVenue(session).length, kept(session, tab).includes("ella")]).toEqual(["Sent to The venue today at 12:00", 1, false]);
    allIsWell(session);
  });

  it("the page is loaded again before the last change was saved: nothing goes by itself, and what they wrote is there", async () => {
    const { session, tab } = await made();
    await tab.opensForm();
    await tab.change(moved(5));
    session.answers = false;
    await tab.sendsEnquiry(ELLA);
    await tab.reopen();
    session.answers = true;
    await session.settle();
    await session.pass(5_000);
    expect([tab.form.title, tab.form.ask?.map(({ value }) => value), asked(session)]).toEqual(["Not sent to The venue", [ELLA.email, ELLA.name, ELLA.phone, ELLA.message], []]);
    allIsWell(session);
  });

  it("with no connection it stops, keeps what they wrote, and goes with one press when there is one", async () => {
    const { session, tab } = await made();
    await tab.opensForm();
    await tab.page("offline");
    await tab.sendsEnquiry(ELLA);
    expect([tab.form.title, tab.form.lines[0], tab.form.ask?.[0]?.value]).toEqual(["Not sent to The venue", "You’re offline. What you wrote stays in this tab. Try again when you’re back online.", ELLA.email]);
    await tab.page("online");
    expect([asked(session), tab.form.title, tab.form.first]).toEqual([[], "Send this plan to The venue?", null]);
    tab.pressesEnquiry();
    await session.settle();
    expect(tab.form.title).toBe("Sent to The venue today at 12:00");
    allIsWell(session);
  });

  it("too many from this network: it says until when, and that nothing was sent", async () => {
    const { session, tab } = await made();
    await tab.opensForm();
    session.answers = false;
    await tab.sendsEnquiry(ELLA);
    await answersWith(session, refusal(429, "RATE_LIMITED", { limit: "network", max: 60, retryAfterSeconds: 600 }));
    expect([tab.form.title, tab.form.lines[0]]).toEqual(["Not sent to The venue", expect.stringContaining("12:11")]);
    session.answers = true;
    await session.pass(601_000);
    expect([tab.form.title, tab.form.ask?.[0]?.value]).toEqual(["Send this plan to The venue?", ELLA.email]);
    allIsWell(session);
  });

  it("the plan is gone from the platform when it is asked for again: nobody can say whether it arrived", async () => {
    const { session, tab } = await made();
    await tab.opensForm();
    session.answers = false;
    await tab.sendsEnquiry(ELLA);
    session.lose(out(session), "timeout");
    await session.settle();
    await session.pass(1_100);
    await answersWith(session, refusal(404, "NOT_FOUND"));
    expect(tab.form.title).toBe("Did it reach The venue?");
    allIsWell(session);
  });
});

describe("the platform refuses it", () => {
  it.each<[string, number, string, string]>([
    ["sending is shut by now", 409, "SENDING_NOT_OPEN", "Plans can’t be sent from this page yet."],
    ["it is not theirs to send", 403, "FORBIDDEN", "This plan can no longer be sent from this browser."],
    ["it knows of no such plan to send", 404, "NOT_FOUND", "This plan could not be sent from here."],
    ["something went wrong", 409, "IDEMPOTENCY_KEY_REUSED", "Nothing was sent. Something went wrong on our side. Try again, or come back to it later."],
  ])("%s: the page says so, reads the plan again, and keeps what they wrote", async (_what, status, code, line) => {
    const { session, tab } = await made();
    await tab.opensForm();
    session.answers = false;
    await tab.sendsEnquiry(ELLA);
    await answersWith(session, refusal(status, code));
    // Where nothing can be sent from here any more, a field would ask for what goes nowhere: what they wrote is there to copy.
    const isShut = code === "SENDING_NOT_OPEN";
    const read = (): readonly unknown[] => [tab.form.title, tab.form.lines[0], isShut ? [tab.form.ask, tab.form.lines.at(-1), tab.form.isForACall] : tab.form.ask?.map(({ value }) => value)];
    const said = ["Not sent to The venue", line, isShut ? [null, `You had written: “${ELLA.message}”`, true] : [ELLA.email, ELLA.name, ELLA.phone, ELLA.message]];
    expect(read()).toEqual(said);
    expect(session.wire.some(({ asked: { what }, alone }) => what === "load" && !alone)).toBe(true);
    session.answers = true;
    await session.settle();
    expect(read()).toEqual(said);
    allIsWell(session);
  });

  it("for good: there is no button and no field for it any more, and the message is there to copy", async () => {
    const { session, tab } = await made();
    await tab.opensForm();
    session.server = { ...session.server, switches: { ...session.server.switches, sendRoute: "closed" } };
    await tab.sendsEnquiry(ELLA);
    expect(tab.form).toMatchObject({ title: "Not sent to The venue", ask: null, sendWords: null, lines: ["Plans can’t be sent from this page yet.", "You had written: “Can we visit before we decide?”"] });
    await tab.shutsForm();
    expect([tab.sending.button, reads(tab)]).toEqual([null, "Saved | Not in an account: kept until Sunday 12:00."]);
    allIsWell(session);
  });
});

describe("while the last change is being saved", () => {
  it("the form opens, says that the change goes first, and the press waits for it", async () => {
    const { session, tab } = await made();
    session.answers = false;
    await tab.change(moved(3));
    expect([tab.sending.button, tab.sending.form]).toEqual([null, null]);
    await tab.opensForm("Is there a cloakroom?");
    expect(tab.form.lines).toContain("Your last changes are saved first, and go with it.");
    expect(tab.asked.message).toBe("Is there a cloakroom?");
    await tab.tells(ELLA);
    tab.pressesEnquiry();
    session.answers = true;
    await session.settle();
    await session.pass(5_000);
    expect([tab.form.title, sentPlace(session)]).toEqual(["Sent to The venue today at 12:00", placeHere(tab)]);
    allIsWell(session);
  });

  it("not of a room that has nothing in it by then", async () => {
    const { session, tab } = await made();
    session.answers = false;
    await tab.change((now) => ({ ...now, room: { ...now.room, pieces: [] } }));
    await session.pass(2_000);
    await tab.opensForm();
    expect(tab.sending.form).toBeNull();
  });

  it("not where nothing could be sent once it is saved", async () => {
    const { session, tab } = await made({}, { server: { switches: { ...OPEN, sendRoute: "closed" } } });
    session.answers = false;
    await tab.change(moved(3));
    await tab.opensForm();
    expect(tab.sending.form).toBeNull();
  });
});

describe("the press waits for the change before it", () => {
  it("one more that is taken back again changes nothing: it goes", async () => {
    const { session, tab } = await made();
    await tab.opensForm();
    session.answers = false;
    await tab.tells(ELLA);
    await tab.change(moved(3));
    tab.pressesEnquiry();
    await session.settle();
    await tab.change(moved(8));
    await tab.change(moved(3));
    session.answers = true;
    await session.settle();
    await session.pass(5_000);
    expect([tab.form.title, sentPlace(session)]).toEqual(["Sent to The venue today at 12:00", placeHere(tab)]);
    allIsWell(session);
  });
});

describe("the plan is being put in an account at the press", () => {
  const atTheClaim = async () => {
    const { session, tab } = await made({}, { person: "anna" });
    const other = await session.open(PLAN, { person: "anna" });
    await tab.opensForm();
    session.answers = false;
    await tab.press("to-account");
    await tab.tells(ELLA);
    await tab.change(moved(3));
    tab.pressesEnquiry();
    await session.settle();
    /** The venue has it in its work by now, so it goes into no account. */
    const isRefused = async (): Promise<void> => {
      const claim = session.wire.find(({ asked: { what } }) => what === "claim");
      if (claim === undefined) throw new Error("No claim is out");
      session.answer(claim, refusal(409, "CONFIGURATION_IN_VENUE_WORK"));
      session.answers = true;
      await session.settle();
      await session.pass(5_000);
    };
    return { session, tab, other, isRefused };
  };

  it("what was on the screen goes once that is over", async () => {
    const { session, tab, isRefused } = await atTheClaim();
    await isRefused();
    expect([tab.form.title, sentPlace(session)]).toEqual(["Sent to The venue today at 12:00", placeHere(tab)]);
    allIsWell(session);
  });

  it("a change made after the press does not go along: the page says so, and nothing went", async () => {
    const { session, tab, isRefused } = await atTheClaim();
    await tab.change(moved(8));
    await isRefused();
    expect([tab.form.title, tab.form.lines[0], tab.form.sendWords, atTheVenue(session)]).toEqual(["Not sent to The venue", "The plan changed. Check it and send again.", "Send it now", []]);
    allIsWell(session);
  });

  it("nor does one from another tab, which this screen has not shown", async () => {
    const { session, tab, isRefused, other } = await atTheClaim();
    await other.change(moved(8));
    await isRefused();
    expect([tab.form.title, atTheVenue(session)]).toEqual(["Not sent to The venue", []]);
    allIsWell(session);
  });
});

describe("a wrong address", () => {
  it("is seen on the page that says it went, and put right from there with everything else as it was", async () => {
    const { session, tab } = await made();
    await tab.opensForm();
    await tab.sendsEnquiry({ ...ELLA, email: "ela@example.com" });
    expect([tab.form.lines[0], tab.form.putRight, kept(session, tab).includes("ela@")]).toEqual(["They will answer you at ela@example.com.", "Use another email address", false]);
    await tab.putsRight();
    expect([tab.form.title, tab.form.ask?.map(({ value }) => value), tab.form.sendWords]).toEqual(["Send it to The venue again?", ["ela@example.com", ELLA.name, ELLA.phone, ELLA.message], "Send it now"]);
    await tab.sendsEnquiry({ email: ELLA.email });
    expect([tab.form.title, atTheVenue(session).map(({ body: { email, message } }) => [email, message])]).toEqual(["Sent to The venue today at 12:00", [["ela@example.com", ELLA.message], [ELLA.email, ELLA.message]]]);
    allIsWell(session);
  });
});

describe("a browser fills the form in at once", () => {
  it("it goes when three seconds are over, and the venue is told of it", async () => {
    const { session, tab } = await made();
    await tab.opensForm();
    await tab.tells(ELLA, 500);
    tab.pressesEnquiry();
    await session.settle();
    expect([tab.form.working, asked(session)]).toEqual(["The plan is on its way…", []]);
    await session.pass(2_500);
    expect([tab.form.title, asked(session).map(({ body }) => body.openMs)]).toEqual(["Sent to The venue today at 12:00", [3_000]]);
    allIsWell(session);
  });
});

describe("something else has happened to the plan", () => {
  it("another tab saved meanwhile: the plan that was on the screen does not go for the newer one", async () => {
    const { session, tab } = await made({}, { options: { locks: false } });
    const other = await session.open(PLAN, { person: null, device: 1 });
    session.deviceAt(1).secrets.set(PLAN, SECRET);
    await other.reopen();
    await tab.opensForm();
    await other.change(moved(9));
    await session.pass(3_000);
    await tab.sendsEnquiry(ELLA);
    expect([atTheVenue(session), tab.form.title]).toEqual([[], "Not sent to The venue"]);
    allIsWell(session);
  });

  it.each([["the tab that saves", 0], ["one that waits for it", 1]] as const)("a change goes from %s: the other tab says so once somebody looks at it, and asks no more", async (_, from) => {
    const { session, tab } = await made();
    const other = await session.open(PLAN, { person: null }), tabs = [tab, other] as const, one = tabs[from], beside = tabs[1 - from] ?? tab;
    const goes = async (): Promise<void> => {
      await one.opensForm();
      await one.sendsEnquiry(ELLA);
      await one.shutsForm();
    };
    await goes();
    await tab.change(moved(9));
    await session.pass(61_000);
    expect(tabs.map((each) => each.shown.detail)).toEqual(tabs.map((): unknown => expect.stringContaining("Sent to The venue today at 12:00. It has changed since then.")));
    await goes();
    expect(atTheVenue(session)).toHaveLength(2);
    const looked = async (): Promise<number> => {
      const before = session.asked.length;
      await beside.page("hidden");
      await beside.page("visible");
      return session.asked.slice(before).filter(({ what }) => what === "load").length;
    };
    await looked();
    for (const each of tabs) expect([each.shown.detail, each.sending.button]).toEqual(["Sent to The venue today at 12:01. Not in an account.", "Send it again"]);
    expect(await looked()).toBe(0);
    allIsWell(session);
  });

  it("a page that somebody looks at again asks for nothing while a change of theirs is not saved, nor once they have signed out", async () => {
    const { session, tab } = await made({}, { person: "anna" });
    await tab.opensForm();
    await tab.sendsEnquiry(ELLA);
    await tab.shutsForm();
    const looked = async (): Promise<readonly string[]> => {
      const before = session.asked.length;
      await tab.page("hidden");
      await tab.page("visible");
      return session.asked.slice(before).map(({ what }) => what).filter((what) => what === "load");
    };
    session.answers = false;
    await tab.change(moved(9));
    await session.pass(1_500);
    expect([tab.shown.state, await looked()]).toEqual(["saving", []]);
    await session.signIn(0, { kind: "signed-out" });
    expect(await looked()).toEqual([]);
    await session.signIn(0, { kind: "signed-in", personId: "anna" });
    session.answers = true;
    await session.pass(61_000);
    expect(tab.shown.detail).toContain("It has changed since then.");
    expect(await looked()).toEqual(["load"]);
    allIsWell(session);
  });

  it("a second tab with the plan learns that it went, and shows nothing of what was typed in the first", async () => {
    const { session, tab } = await made();
    const other = await session.open(PLAN, { person: null });
    await other.opensForm();
    await other.tells({ email: "tom@example.com" });
    await tab.opensForm();
    await tab.sendsEnquiry(ELLA);
    expect(other.asked.email).toBe("tom@example.com");
    await other.shutsForm();
    await session.pass(61_000);
    expect([other.sending.button, reads(other)]).toEqual(["Send it again", "Saved | Sent to The venue today at 12:00. Not in an account."]);
    expect(kept(session, other)).not.toContain("ella");
    allIsWell(session);
  });

  it("words were taken out of the plan meanwhile: it does not go with them, and the page reads it again", async () => {
    const { session, tab } = await made();
    await tab.change(worded(1, { notes: "Mary Smith has a nut allergy" }));
    await session.pass(3_000);
    await tab.opensForm();
    session.act({ type: "erasure", planId: PLAN, name: "Mary Smith" });
    await tab.sendsEnquiry(ELLA);
    expect([tab.form.title, tab.form.first, atTheVenue(session)]).toEqual(["Not sent to The venue", "stopped", []]);
    allIsWell(session);
  });

  it("the room was emptied with the form open: there is nothing to send, until something stands there again", async () => {
    const { session, tab } = await made();
    await tab.opensForm();
    await tab.change((document) => ({ ...document, room: { ...document.room, pieces: [] } }));
    await tab.sendsEnquiry(ELLA);
    expect([tab.form.title, tab.form.lines[0], asked(session)]).toEqual(["Not sent to The venue", "There is nothing in the room yet.", []]);
    await tab.change((document) => ({ ...document, room: { ...document.room, pieces: [piece(1)] } }));
    await session.pass(5_000);
    expect([tab.form.title, tab.form.first, tab.form.ask?.[0]?.value]).toEqual(["Send this plan to The venue?", null, ELLA.email]);
    allIsWell(session);
  });
});

describe("whose it is", () => {
  it("only whoever made the plan can send it: whoever has its link has no button", async () => {
    const { session, tab } = await made({}, { isMaker: false });
    expect(tab.sending.button).toBeNull();
    await tab.opensForm();
    expect(tab.sending.form).toBeNull();
    allIsWell(session);
  });

  it("nor is there one where the platform does not take it", async () => {
    const { tab } = await made({}, { server: { switches: { ...OPEN, sendRoute: "closed" } } });
    expect(tab.sending.button).toBeNull();
  });

  it("somebody signs in at the same computer: nothing of what was typed is left for them", async () => {
    const { session, tab } = await made();
    await tab.opensForm();
    await tab.tells(ELLA);
    await session.signIn(0, { kind: "signed-in", personId: "anna" });
    await session.settle();
    expect(kept(session, tab)).not.toContain("ella@");
    expect(tab.sending.form?.ask?.[0]?.value ?? "").toBe("");
    allIsWell(session);
  });

  it("whoever wrote signs out before the plan has opened again: it goes from the tab then, and is not there when they are back", async () => {
    const { session, tab } = await made({}, { person: "anna" });
    await tab.opensForm();
    await tab.tells(ELLA);
    session.answers = false;
    await tab.reopen();
    expect([tab.outcome, kept(session, tab).includes("ella@")]).toEqual([null, true]);
    await session.signIn(0, { kind: "signed-out" });
    await session.settle();
    expect([tab.outcome, kept(session, tab).includes("ella@")]).toEqual([null, false]);
    await session.signIn(0, { kind: "signed-in", personId: "anna" });
    session.answers = true;
    await session.settle();
    await tab.opensForm();
    expect([tab.person, tab.asked.email]).toEqual(["anna", ""]);
    allIsWell(session);
  });

  it("somebody who is signed in, and made it before, sends it in the same way: with no name of theirs", async () => {
    const { session, tab } = await made({}, { person: "anna" });
    expect(tab.sending.button).toBe("Send to The venue");
    await tab.opensForm();
    await tab.sendsEnquiry(ELLA);
    expect([asked(session)[0]?.auth, atTheVenue(session).length]).toEqual([{ token: null, claimSecret: SECRET }, 1]);
    allIsWell(session);
  });
});

describe("the plan goes into an account, or its writer signs out, while an enquiry is under way", () => {
  const claims = async (session: Session, tab: Tab): Promise<void> => {
    await tab.press("to-account");
    await session.settle();
  };
  /** From the sign-in and back, as the browser does it. */
  const signsInAndComesBack = async (session: Session, tab: Tab): Promise<void> => {
    tab.close();
    await session.signIn(0, { kind: "signed-in", personId: "anna" });
    tab.start();
    await session.settle();
  };

  it("it had arrived, and nobody had heard: the plan itself says so, and from when", async () => {
    const { session, tab } = await made({}, { person: "anna" });
    await tab.opensForm();
    session.answers = false;
    tab.pressesEnquiry();
    await tab.tells(ELLA);
    tab.pressesEnquiry();
    await session.settle();
    await arrivesAndIsLost(session);
    session.answers = true;
    await claims(session, tab);
    await session.pass(3_000);
    expect([planAt(session).owner, atTheVenue(session).length]).toEqual(["anna", 1]);
    expect(tab.form).toMatchObject({ title: "Sent to The venue today at 12:00", ask: null, sendWords: null });
    expect(kept(session, tab)).not.toContain("ella@");
    allIsWell(session);
  });

  it("it never arrived: the page says so, and the plan can be sent from the account", async () => {
    const { session, tab } = await made({}, { person: "anna" });
    await tab.opensForm();
    await tab.tells(ELLA);
    session.answers = false;
    tab.pressesEnquiry();
    await session.settle();
    session.lose(out(session), "failed");
    session.answers = true;
    await claims(session, tab);
    await session.pass(3_000);
    expect([planAt(session).owner, atTheVenue(session)]).toEqual(["anna", []]);
    expect(tab.form.title).toBe("Not sent to The venue");
    expect(tab.form.lines[0]).toBe("This plan is in an account now, and goes to them from there.");
    expect(tab.form.ask).toBeNull();
    expect(kept(session, tab)).not.toContain("ella@");
    await tab.shutsForm();
    expect([tab.sending.button, tab.sending.form]).toEqual(["Send to The venue", null]);
    await tab.opensForm();
    expect([tab.form.title, tab.form.ask]).toEqual(["Send this plan to The venue?", null]);
    allIsWell(session);
  });

  it("a message that was begun is there to copy, and nothing else of what was typed", async () => {
    const { session, tab } = await made({}, { person: "anna" });
    await tab.opensForm();
    await tab.tells(ELLA);
    await claims(session, tab);
    expect(tab.form.lines).toContain("You had written: “Can we visit before we decide?”");
    expect(JSON.stringify(tab.sending)).not.toContain("ella@");
    await tab.shutsForm();
    expect(tab.sending.form).toBeNull();
    allIsWell(session);
  });

  it("also where they had shut the form: it opens to say so, once", async () => {
    const { session, tab } = await made({}, { person: "anna" });
    await tab.opensForm();
    await tab.tells(ELLA);
    await tab.shutsForm();
    await claims(session, tab);
    expect([tab.form.title, tab.form.lines]).toEqual(["Not sent to The venue", ["This plan is in an account now, and goes to them from there.", "You had written: “Can we visit before we decide?”"]]);
    await tab.shutsForm();
    await tab.reopen();
    await session.settle();
    expect([tab.sending.form, kept(session, tab).includes("Can we visit")]).toEqual([null, false]);
    allIsWell(session);
  });

  it("one has gone already, and another message was begun: it says when that one went, and that nothing has since", async () => {
    const { session, tab } = await made({}, { person: "anna" });
    await tab.opensForm();
    await tab.sendsEnquiry(ELLA);
    await tab.shutsForm();
    await tab.opensForm();
    await tab.tells({ ...ELLA, message: "Is there a piano?" });
    await claims(session, tab);
    expect([tab.form.title, tab.form.lines, tab.form.ask]).toEqual(["Sent to The venue today at 12:00", ["Nothing has gone to them since then. This plan is in an account now, and goes to them from there.", "You had written: “Is there a piano?”"], null]);
    await tab.shutsForm();
    expect([tab.sending.form, kept(session, tab).includes("piano")]).toEqual([null, false]);
    allIsWell(session);
  });

  it("one that had no answer had gone, and another message was begun since: that one is there to copy", async () => {
    const { session, tab } = await made({}, { person: "anna" });
    await tab.opensForm();
    session.answers = false;
    await tab.sendsEnquiry(ELLA);
    await arrivesAndIsLost(session);
    await isNeverAnswered(session);
    await tab.tells({ message: "Is there a piano?" });
    session.answers = true;
    await claims(session, tab);
    await session.pass(3_000);
    expect(atTheVenue(session)).toHaveLength(1);
    expect([tab.form.title, tab.form.lines]).toEqual(["Sent to The venue today at 12:00", ["Nothing has gone to them since then. This plan is in an account now, and goes to them from there.", "You had written: “Is there a piano?”"]]);
    allIsWell(session);
  });

  it("another tab's was the last to go: nobody can say of this one, and its message is there to copy", async () => {
    const { session, tab } = await made({}, { person: "anna" });
    const other = await session.open(PLAN, { person: "anna" });
    await tab.opensForm();
    session.answers = false;
    await tab.sendsEnquiry(ELLA);
    await isNeverAnswered(session);
    session.answers = true;
    await session.settle();
    await other.opensForm();
    await other.sendsEnquiry({ ...ELLA, message: "Is there a lift?" });
    await other.press("to-account");
    await session.settle();
    await session.pass(61_000);
    expect(atTheVenue(session)).toHaveLength(1);
    expect(tab.form).toMatchObject({ title: "Did it reach The venue?", ask: null, sendWords: null, lines: ["We could not find out whether it arrived. This plan is in an account now, and goes to them from there.", "You had written: “Can we visit before we decide?”"] });
    expect(kept(session, tab)).not.toContain("ella@");
    allIsWell(session);
  });

  it("the fields go with the yes to the account, and not only once the plan has been read again", async () => {
    const { session, tab } = await made({}, { person: "anna" });
    await tab.opensForm();
    await tab.tells(ELLA);
    session.answers = false;
    await tab.press("to-account");
    await session.settle();
    const claim = session.wire.find(({ asked: { what } }) => what === "claim");
    if (claim === undefined) throw new Error("Nothing was claimed");
    session.arrive(claim);
    const back = session.wire.find(({ asked: { what } }) => what === "claim");
    if (back !== undefined) session.answer(back);
    await session.settle();
    expect(session.wire.some(({ asked: { what } }) => what === "load")).toBe(true);
    expect([tab.form.title, tab.form.ask, tab.form.sendWords]).toEqual(["Not sent to The venue", null, null]);
    session.answers = true;
    await session.settle();
    allIsWell(session);
  });

  it("another tab put it in the account while this one was shut: nothing is asked for again, and the plan says what became of it", async () => {
    const { session, tab } = await made({}, { person: "anna" });
    await tab.opensForm();
    await tab.tells(ELLA);
    session.answers = false;
    tab.pressesEnquiry();
    await session.settle();
    await arrivesAndIsLost(session);
    const before = asked(session).length;
    tab.close();
    session.answers = true;
    const beside = await session.open(PLAN, { person: "anna" });
    await beside.press("to-account");
    await session.settle();
    tab.start();
    await session.settle();
    await session.pass(3_000);
    expect([planAt(session).owner, asked(session).length - before]).toEqual(["anna", 0]);
    expect(tab.form.title).toBe("Sent to The venue today at 12:00");
    expect(kept(session, tab)).not.toContain("ella@");
    allIsWell(session);
  });

  it("the button for the account's own send opens that one, over what was left to read of the enquiry", async () => {
    const { session, tab } = await made({}, { person: "anna" });
    await tab.opensForm();
    await tab.tells(ELLA);
    await claims(session, tab);
    expect([tab.plan?.reader, tab.form.title, tab.sending.button]).toEqual(["owner", "Not sent to The venue", "Send to The venue"]);
    await tab.opensForm();
    expect([tab.form.title, tab.form.name === null]).toEqual(["Send this plan to The venue?", false]);
    await tab.shutsForm();
    expect(tab.sending.form).toBeNull();
    allIsWell(session);
  });

  it("whoever signs in for the account comes back to it: the page finds out what became of it", async () => {
    const { session, tab } = await made();
    await tab.opensForm();
    await tab.tells(ELLA);
    session.answers = false;
    tab.pressesEnquiry();
    await session.settle();
    await arrivesAndIsLost(session);
    await tab.press("to-account");
    await session.settle();
    session.answers = true;
    expect(tab.went).toEqual([{ kind: "sign-in" }]);
    await signsInAndComesBack(session, tab);
    await session.pass(3_000);
    expect([planAt(session).owner, atTheVenue(session).length]).toEqual(["anna", 1]);
    expect(tab.form.title).toBe("Sent to The venue today at 12:00");
    expect(kept(session, tab)).not.toContain("ella@");
    allIsWell(session);
  });

  it("the sign-in ends with one out: the page opens again as nobody's, and the plan itself says that it went", async () => {
    const { session, tab } = await made({}, { person: "anna" });
    await tab.opensForm();
    await tab.tells(ELLA);
    session.answers = false;
    tab.pressesEnquiry();
    await session.settle();
    session.arrive(out(session));
    session.answers = true;
    await session.signIn(0, { kind: "signed-out" });
    await session.settle();
    expect([tab.sending.form, tab.sending.button]).toEqual([null, "Send it again"]);
    expect(tab.shown.detail).toContain("Sent to The venue today at 12:00.");
    expect(kept(session, tab)).not.toContain("ella@");
    allIsWell(session);
  });

  it("and where work of theirs keeps the page open: it says that nobody knows, and whoever sits there now reads no word of it", async () => {
    const { session, tab } = await made({}, { person: "anna" });
    await tab.opensForm();
    await tab.tells(ELLA);
    session.answers = false;
    tab.pressesEnquiry();
    await session.settle();
    await tab.change(moved(3));
    await session.signIn(0, { kind: "signed-out" });
    await session.settle();
    expect(tab.form).toMatchObject({ title: "Did it reach The venue?", ask: null, sendWords: null });
    expect(tab.form.lines[0]).toBe("Your sign-in ended before an answer came. Sign in to see whether this plan has gone.");
    expect(JSON.stringify(tab.sending)).not.toContain("ella@");
    expect(kept(session, tab)).not.toContain("ella@");
    session.answers = true;
    await session.settle();
    allIsWell(session);
  });

  it.each([["stays where it was", false], ["is put in their account meanwhile", true]] as const)("they sign in again at that page, and the plan %s: it says that it went, and nothing of what they wrote", async (_, isTaken) => {
    const { session, tab } = await made({}, { person: "anna" });
    const other = await session.open(PLAN, { person: "anna" });
    await tab.opensForm();
    session.answers = false;
    await tab.sendsEnquiry(ELLA);
    await arrivesAndIsLost(session);
    await tab.change(moved(3));
    await session.signIn(0, { kind: "signed-out" });
    await session.settle();
    expect(tab.form.lines[0]).toBe("Your sign-in ended before an answer came. Sign in to see whether this plan has gone.");
    session.answers = true;
    await session.signIn(0, { kind: "signed-in", personId: "anna" });
    if (isTaken) await other.press("to-account");
    await session.pass(121_000);
    expect(atTheVenue(session)).toHaveLength(1);
    expect(tab.form).toMatchObject({ title: "Sent to The venue today at 12:00", ask: null });
    expect(JSON.stringify(tab.sending)).not.toContain("ella@");
    allIsWell(session);
  });

  it("the sign-in ends before it could leave: it says that it was not sent", async () => {
    const { session, tab } = await made({}, { person: "anna" });
    await tab.opensForm();
    await tab.tells(ELLA);
    session.answers = false;
    await tab.change(moved(3));
    tab.pressesEnquiry();
    expect(tab.form.working).toBe("Saving your last changes first…");
    await session.signIn(0, { kind: "signed-out" });
    await session.settle();
    expect(tab.form.title).toBe("Not sent to The venue");
    expect(tab.form.lines[0]).toBe("Your sign-in ended before it could leave.");
    expect(kept(session, tab)).not.toContain("ella@");
    session.answers = true;
    await session.settle();
    expect(atTheVenue(session)).toEqual([]);
  });
});
