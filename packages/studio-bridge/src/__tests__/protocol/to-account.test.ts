import { describe, expect, it } from "vitest";
import type { ServerPlan } from "../../model/protocol/server.js";
import { annasPlan, moved, OTHER_PLAN, piece, PLAN, planOf, documentOf } from "../../model/protocol/made-up.js";
import { serverWith } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { allIsWell, place, placeHere, planAt, reads } from "./at-the-page.js";

// ---------------------------------------------------------------------------
// A plan that is nobody's is removed some days after its last save. The page
// says so, and in the browser that made it it can be put in an account: by a
// press, and never by itself, for a computer is used by others too.
// ---------------------------------------------------------------------------

const SECRET = "the secret of the browser that made it";
const ANNA = { kind: "signed-in", personId: "anna" } as const;
/** The made-up day is 24 December, and the plan was saved that morning. */
const KEPT = /Not in an account: kept until Sunday [0-9]{2}:[0-9]{2}\./u;
const IN_ACCOUNT = "This plan is in your account now.";

/** A plan of nobody's, in the browser that made it. */
async function made(person: string | null, more: Partial<ServerPlan> = {}, options: ConstructorParameters<typeof Session>[1] = {}): Promise<{ readonly session: Session; readonly tab: Tab }> {
  const session = new Session(annasPlan({ owner: null, secret: SECRET, ...more }), options);
  session.deviceAt(0).secrets.set(PLAN, SECRET);
  return { session, tab: await session.open(PLAN, { person }) };
}
const claims = (session: Session): number => session.asked.filter(({ what }) => what === "claim").length;
const labelOf = (tab: Tab): string | undefined => tab.status?.actions.find(({ id }) => id === "to-account")?.label;
const answersTheClaim = async (session: Session, how: "arrives" | "failed" | "arrives and is lost"): Promise<void> => {
  const one = session.wire.find(({ asked }) => asked.what === "claim");
  if (one === undefined) throw new Error("Nothing was asked");
  if (how !== "failed") session.arrive(one);
  const now = session.wire.find(({ asked }) => asked.what === "claim");
  if (now === undefined) return;
  if (how === "arrives") session.answer(now);
  else session.lose(now, "failed");
  await session.settle();
};
/** From the sign-in and back, as the browser does it. */
async function signsInAndComesBack(session: Session, tab: Tab, as: Parameters<Session["signIn"]>[1] = ANNA): Promise<void> {
  tab.close();
  await session.signIn(0, as);
  tab.start();
  await session.settle();
}

describe("a plan in no account", () => {
  it("the venue has the plan, and a save from before was never answered: once they have looked at what was sent, it can still be put in an account", async () => {
    const { session, tab } = await made(null);
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    const [save] = session.wire;
    if (save !== undefined) session.lose(save);
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    session.answers = true;
    await session.pass(65_000);
    await tab.press("show-sent-plan");
    await session.pass(61_000);
    expect([tab.shown.words, tab.offers]).toEqual(["View only: sent to the venue", ["to-account"]]);
    await tab.press("to-account");
    await signsInAndComesBack(session, tab);
    expect(planAt(session).owner).toBe("anna");
    expect(tab.shown.detail).toContain(IN_ACCOUNT);
    allIsWell(session);
  });

  it("says beside Saved until when it is kept, to whoever has it open, and that day moves with the last save", async () => {
    const { session, tab } = await made(null);
    expect(tab.shown.words).toBe("Saved");
    expect(tab.shown.detail).toMatch(KEPT);
    const guest = await session.open(PLAN, { device: 1, person: null });
    expect(guest.shown.detail).toMatch(KEPT);
    expect(guest.offers).not.toContain("to-account");
    await session.pass(3 * 3_600_000);
    const before = tab.shown.detail;
    await tab.change(moved(3));
    await session.pass(1500);
    expect(tab.shown.detail).toMatch(KEPT);
    expect(tab.shown.detail).not.toBe(before);
    allIsWell(session);
  });

  it("left open past that day, with no connection, the page names no day that has gone by", async () => {
    const { session, tab } = await made(null);
    await tab.page("offline");
    await session.pass(3 * 86_400_000);
    await tab.page("hidden");
    await tab.page("visible");
    expect(reads(tab)).toBe("Saved | Not in an account: it can be removed at any time.");
    allIsWell(session);
  });

  it("says nothing of it while a link shows the plan, and says it again within the minute once that has stopped", async () => {
    const { session, tab } = await made(null);
    const links = [{ id: "a0000000-0000-4000-8000-000000000001", planId: PLAN, token: "t".repeat(43), at: session.now(), until: new Date(session.wall + 30 * 86_400_000).toISOString(), stopped: false }];
    session.server = { ...session.server, links };
    await session.pass(61_000);
    expect(reads(tab)).toBe("Saved");
    expect(tab.offers).toContain("to-account");
    session.server = { ...session.server, links: links.map((link) => ({ ...link, stopped: true })) };
    await session.pass(61_000);
    expect(tab.shown.detail).toMatch(KEPT);
    allIsWell(session);
  });

  it("is offered an account only where that can be done: by nobody who has the link alone, not for a plan in the venue's work, and not with no connection", async () => {
    const { tab } = await made(null);
    expect([tab.offers, labelOf(tab)]).toEqual([["to-account"], "Save to an account"]);
    const signedIn = await made("anna");
    expect([signedIn.tab.offers, labelOf(signedIn.tab)]).toEqual([["to-account"], "Save to your account"]);
    const worked = await made(null, { inVenueWork: true });
    expect([worked.tab.offers, reads(worked.tab)]).toEqual([[], "Saved"]);
    await tab.page("offline");
    expect(tab.offers).toEqual([]);
    const own = await new Session(annasPlan()).open(PLAN);
    expect([own.offers, reads(own)]).toEqual([[], "Saved"]);
  });
});

describe("a page that slept", () => {
  it.each(["restored", "visible"] as const)("lost the connection first, and has it again when it wakes (%s): nobody said so to it, and it knows all the same", async (as) => {
    const { session, tab } = await made("anna");
    await tab.page("offline");
    expect(tab.offers).toEqual([]);
    tab.sleeps("kept");
    tab.online = true;
    await tab.wakes(as);
    await session.settle();
    expect(tab.offers).toEqual(["to-account"]);
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    expect(tab.shown.words).toBe("Saving");
    session.answers = true;
    await session.settle();
    expect([tab.shown.words, place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });
});

describe("Save to your account", () => {
  it("one press: the plan is theirs, the page stays as it is, and what they change next is saved as theirs", async () => {
    const { session, tab } = await made("anna");
    await tab.press("to-account");
    expect([planAt(session).owner, planAt(session).secret, claims(session), tab.reloads]).toEqual(["anna", null, 1, 0]);
    expect([reads(tab), tab.offers]).toEqual([`Saved | ${IN_ACCOUNT}`, []]);
    await tab.change(moved(3));
    await session.pass(1500);
    expect([reads(tab), place(session), tab.reloads]).toEqual(["Saved", 3, 0]);
    allIsWell(session);
  });

  it("while a change is being saved the press waits for it, and nothing of the change is lost", async () => {
    const { session, tab } = await made("anna");
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    await tab.press("to-account");
    expect([tab.shown.words, claims(session), tab.offers]).toEqual(["Saving", 0, []]);
    session.answers = true;
    await session.settle();
    expect([planAt(session).owner, place(session), tab.shown.detail]).toEqual(["anna", 3, IN_ACCOUNT]);
    allIsWell(session);
  });

  it("the save it waited for came to nothing: the press is over, and is not carried out when nobody thinks of it any more", async () => {
    const { session, tab } = await made("anna");
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    await tab.press("to-account");
    await tab.page("offline");
    for (const one of [...session.wire]) session.lose(one, "failed");
    await session.pass(20_000);
    expect(tab.shown.words).toBe("Offline: kept on this device");
    session.answers = true;
    await tab.page("online");
    await session.pass(5000);
    expect([tab.shown.words, planAt(session).owner, claims(session), tab.offers]).toEqual(["Saved", null, 0, ["to-account"]]);
    allIsWell(session);
  });

  it("the venue has taken the plan into its work meanwhile: they are told that nothing was saved to their account", async () => {
    const { session, tab } = await made("anna");
    session.server = { ...session.server, plans: { ...session.server.plans, [PLAN]: { ...planAt(session), inVenueWork: true } } };
    await tab.press("to-account");
    expect([planAt(session).owner, reads(tab), tab.offers]).toEqual([null, "Saved | The plan was not saved to your account.", []]);
    allIsWell(session);
  });

  it("no answer came, and it had not been done: the plan is read, and the page says that it is not in their account", async () => {
    const { session, tab } = await made("anna");
    session.answers = false;
    await tab.press("to-account");
    await answersTheClaim(session, "failed");
    expect(tab.shown.detail).toContain("It is not known yet whether the plan is in your account.");
    session.answers = true;
    await session.settle();
    expect(tab.shown.detail).toMatch(/^The plan was not saved to your account\. Not in an account/u);
    expect(tab.offers).toEqual(["to-account"]);
    allIsWell(session);
  });

  it("no answer came, and it had been done: the plan is read, and the page says that it is in their account", async () => {
    const { session, tab } = await made("anna");
    session.answers = false;
    await tab.press("to-account");
    await answersTheClaim(session, "arrives and is lost");
    session.answers = true;
    await session.settle();
    expect([planAt(session).owner, reads(tab), tab.offers, claims(session)]).toEqual(["anna", `Saved | ${IN_ACCOUNT}`, [], 1]);
    allIsWell(session);
  });

  it("it is done, and the plan cannot be read after it: the platform's own word stands, also for the page that opens next with no connection", async () => {
    const { session, tab } = await made("anna");
    session.answers = false;
    await tab.press("to-account");
    await answersTheClaim(session, "arrives");
    for (const one of [...session.wire]) session.lose(one, "failed");
    await session.settle();
    expect([reads(tab), tab.offers]).toEqual([`Saved | ${IN_ACCOUNT}`, []]);
    const kept = JSON.stringify([...session.deviceAt(0).kept].find(([key]) => key.endsWith("bridge/base")));
    expect(kept).toContain('\\"canClaim\\":false');
    session.answers = true;
    await session.pass(60_000);
    allIsWell(session);
  });

  it("neither that press nor a second one can be settled, because the plan cannot be read: the page goes on saying that nobody knows, and never no", async () => {
    const { session, tab } = await made("anna");
    session.answers = false;
    const cannotBeRead = async (): Promise<void> => {
      for (const one of session.wire.filter(({ asked }) => asked.what === "load")) session.lose(one, "failed");
      await session.settle();
    };
    await tab.press("to-account");
    await answersTheClaim(session, "arrives and is lost");
    await cannotBeRead();
    expect(tab.shown.detail).toContain("It is not known yet whether the plan is in your account.");
    await tab.press("to-account");
    await answersTheClaim(session, "arrives");
    await cannotBeRead();
    expect([claims(session), tab.shown.detail]).toEqual([2, expect.stringContaining("It is not known yet whether the plan is in your account.")]);
    session.answers = true;
    await session.pass(60_000);
    expect([planAt(session).owner, reads(tab), tab.offers]).toEqual(["anna", `Saved | ${IN_ACCOUNT}`, []]);
    allIsWell(session);
  });

  it("somebody else at this computer has taken it meanwhile: it is not called theirs", async () => {
    const { session, tab } = await made("anna");
    session.act({ type: "claim", planId: PLAN, by: "ben" });
    await tab.press("to-account");
    expect([planAt(session).owner, reads(tab), tab.offers]).toEqual(["ben", "Saved | The plan was not saved to your account. You can no longer change this plan.", []]);
    allIsWell(session);
  });

  it("somebody of the venue made it here with nobody signed in, and a client has it by now: read as the venue's, it is not called theirs", async () => {
    const session = new Session(annasPlan({ owner: null, secret: SECRET }, { staff: ["anna"] }));
    session.deviceAt(0).secrets.set(PLAN, SECRET);
    const tab = await session.open(PLAN);
    expect(tab.offers).toEqual(["to-account"]);
    session.act({ type: "claim", planId: PLAN, by: "ben" });
    session.answers = false;
    await tab.press("to-account");
    await answersTheClaim(session, "failed");
    session.answers = true;
    await session.settle();
    expect([reads(tab), tab.offers]).toEqual(["Saved | The plan was not saved to your account.", []]);
    allIsWell(session);
  });

  it("their sign-in had ended without a word: nothing is asked for in nobody's name, and they are told", async () => {
    const { session, tab } = await made("anna");
    session.tokens.set(0, { kind: "signed-out" });
    await tab.press("to-account");
    expect([planAt(session).owner, claims(session)]).toEqual([null, 0]);
    expect(tab.shown.detail).toContain("The plan was not saved to your account. Your sign-in has ended.");
    expect(tab.offers).toEqual(["sign-in"]);
    // The sign-in was for that: the plan goes into their account as they come back.
    await tab.press("sign-in");
    session.tokens.delete(0);
    await signsInAndComesBack(session, tab);
    expect([planAt(session).owner, claims(session), tab.shown.detail]).toEqual(["anna", 1, IN_ACCOUNT]);
    allIsWell(session);
  });

  it("somebody else has taken it, and nobody here had pressed: the page no longer says that it is in no account, and offers nothing", async () => {
    const { session, tab } = await made(null);
    session.act({ type: "claim", planId: PLAN, by: "ben" });
    await session.pass(61_000);
    expect([tab.shown.detail?.includes("Not in an account"), tab.offers.includes("to-account")]).not.toContain(true);
    allIsWell(session);
  });

  it("pressed in a tab that another one sends for: that one does it, once, and both say so", async () => {
    const { session, tab } = await made("anna");
    const beside = await session.open(PLAN);
    await beside.press("to-account");
    await session.settle();
    expect([planAt(session).owner, claims(session)]).toEqual(["anna", 1]);
    expect([reads(tab), reads(beside)]).toEqual([`Saved | ${IN_ACCOUNT}`, `Saved | ${IN_ACCOUNT}`]);
    expect([tab.offers, beside.offers]).toEqual([[], []]);
    allIsWell(session);
  });

  it.each([
    ["it had not been done", "failed", "The plan was not saved to your account."],
    ["it had been done", "arrives and is lost", IN_ACCOUNT],
  ] as const)("no answer came, and the tab that had asked is left for another one: that one finds out how it ended (%s)", async (_what, how, says) => {
    const { session, tab } = await made("anna");
    const beside = await session.open(PLAN);
    session.answers = false;
    await tab.press("to-account");
    await answersTheClaim(session, how);
    expect(beside.shown.detail).toContain("It is not known yet whether the plan is in your account.");
    await tab.page("hidden");
    session.answers = true;
    await session.settle();
    expect(beside.shown.detail).toContain(says);
    allIsWell(session);
  });

  it("pressed twice: it is asked for once", async () => {
    const { session, tab } = await made("anna");
    session.answers = false;
    await tab.press("to-account");
    await tab.press("to-account");
    expect(claims(session)).toBe(1);
    session.answers = true;
    await session.settle();
    expect([planAt(session).owner, claims(session)]).toEqual(["anna", 1]);
    allIsWell(session);
  });
});

describe("Save to an account, with nobody signed in", () => {
  it("they sign in first, come back, and the plan is theirs without another press", async () => {
    const { session, tab } = await made(null);
    await tab.change(moved(3));
    await session.pass(1500);
    await tab.press("to-account");
    expect([tab.went, claims(session)]).toEqual([[{ kind: "sign-in" }], 0]);
    await signsInAndComesBack(session, tab);
    expect([planAt(session).owner, claims(session), placeHere(tab)]).toEqual(["anna", 1, 3]);
    expect([tab.shown.words, tab.shown.detail]).toEqual(["Saved", IN_ACCOUNT]);
    allIsWell(session);
  });

  it("a change is on its way as they press: they leave for the sign-in once it is saved, and not before", async () => {
    const { session, tab } = await made(null);
    session.answers = false;
    await tab.change(moved(3));
    await tab.press("to-account");
    expect(tab.went).toEqual([]);
    await session.pass(1500);
    expect(tab.went).toEqual([]);
    session.answers = true;
    await session.settle();
    expect([tab.went, place(session)]).toEqual([[{ kind: "sign-in" }], 3]);
    allIsWell(session);
  });

  it("they come back with nobody signed in: nothing is done, and it is not done for whoever signs in later", async () => {
    const { session, tab } = await made(null);
    await tab.press("to-account");
    await signsInAndComesBack(session, tab, { kind: "signed-out" });
    expect([planAt(session).owner, tab.offers]).toEqual([null, ["to-account"]]);
    await signsInAndComesBack(session, tab, { kind: "signed-in", personId: "ben" });
    expect([planAt(session).owner, claims(session), labelOf(tab)]).toEqual([null, 0, "Save to your account"]);
    allIsWell(session);
  });

  it("they come back after more than half an hour, or to another plan: nothing is done by itself", async () => {
    const { session, tab } = await made(null);
    await tab.press("to-account");
    tab.close();
    session.wall += 1_800_000;
    await session.signIn(0, ANNA);
    tab.start();
    await session.settle();
    expect([planAt(session).owner, claims(session), labelOf(tab)]).toEqual([null, 0, "Save to your account"]);

    const other = new Session(serverWith([planOf(documentOf(piece(1)), { owner: null, secret: SECRET }), planOf(documentOf(piece(2)), { id: OTHER_PLAN, code: "other2", owner: null, secret: SECRET })]));
    other.deviceAt(0).secrets.set(PLAN, SECRET);
    other.deviceAt(0).secrets.set(OTHER_PLAN, SECRET);
    const page = await other.open(PLAN, { person: null });
    await page.press("to-account");
    page.close();
    await other.signIn(0, ANNA);
    page.ref = OTHER_PLAN;
    page.start();
    await other.settle();
    expect([planAt(other).owner, planAt(other, OTHER_PLAN).owner, claims(other)]).toEqual([null, null, 0]);
    allIsWell(other);
  });

  it("whoever signs in without having asked for it is given nothing: the plan is offered, and stays nobody's", async () => {
    const { session, tab } = await made(null);
    await signsInAndComesBack(session, tab, { kind: "signed-in", personId: "ben" });
    await session.pass(180_000);
    expect([planAt(session).owner, claims(session), tab.offers]).toEqual([null, 0, ["to-account"]]);
    allIsWell(session);
  });

  it("another tab of theirs sends for the plan as they come back: it does it for this one", async () => {
    const { session, tab } = await made(null);
    await tab.press("to-account");
    tab.close();
    await session.signIn(0, ANNA);
    const other = await session.open(PLAN);
    tab.start();
    await session.settle();
    await session.pass(200);
    expect([planAt(session).owner, claims(session)]).toEqual(["anna", 1]);
    expect([reads(other), reads(tab)]).toEqual([`Saved | ${IN_ACCOUNT}`, `Saved | ${IN_ACCOUNT}`]);
    allIsWell(session);
  });

  it("in a browser with no locks it is done all the same", async () => {
    const { session, tab } = await made(null, {}, { locks: false });
    await tab.press("to-account");
    await signsInAndComesBack(session, tab);
    expect([planAt(session).owner, claims(session), tab.shown.detail]).toEqual(["anna", 1, IN_ACCOUNT]);
    allIsWell(session);
  });
});
