import { describe, expect, it } from "vitest";
import type { ServerPlan } from "../../model/protocol/server.js";
import { annasPlan, moved, OTHER_PLAN, piece, PLAN, planOf, documentOf } from "../../model/protocol/made-up.js";
import { serverWith } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { allIsWell, isHere, place, placeHere, planAt, reads } from "./at-the-page.js";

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

/** Minute after minute, every answer as another platform would give it than the one this bridge was made with. */
async function minutesOf(session: Session, minutes: number, says: (what: string, data: Readonly<Record<string, unknown>>) => object): Promise<void> {
  session.answers = false;
  for (let minute = 0; minute < minutes; minute += 1) {
    await session.pass(60_500);
    for (let each = 0; each < 6; each += 1) {
      const [one] = session.wire;
      if (one === undefined) break;
      session.arrive(one);
      const back = session.wire.find(({ answered }) => answered === one.answered);
      if (back === undefined) continue;
      const { json } = back.answer as { readonly json: { readonly data: Readonly<Record<string, unknown>> } };
      session.answer(back, { kind: "response", status: 200, isJson: true, json: { ...json, data: says(back.asked.what, json.data) } });
      await session.settle();
    }
  }
}
const loads = (session: Session): number => session.asked.filter(({ what }) => what === "load").length;
/** The venue has sent the plan back, so that whoever made it can change it again: every step that reads it once more is reached. */
const GIVEN_BACK = { review: "changes_requested", sentAt: "2026-12-24T11:00:00.000Z" } as const;
const setInVenueWork = (session: Session, isInWork: boolean): void => {
  const { inVenueWork: _before, ...plan } = planAt(session);
  session.server = { ...session.server, plans: { ...session.server.plans, [PLAN]: isInWork ? { ...plan, inVenueWork: true } : plan } };
};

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
    expect([tab.shown.words, tab.offers]).toEqual(["With The venue · view only", ["to-account"]]);
    await tab.press("to-account");
    await signsInAndComesBack(session, tab);
    expect(planAt(session).owner).toBe("anna");
    expect(tab.shown.detail).toContain(IN_ACCOUNT);
    allIsWell(session);
  });

  describe("the venue's own people send it while it is being put in their account", () => {
    const pressed = async () => {
      const session = new Session(annasPlan({ owner: null, secret: SECRET }, { staff: ["anna"], switches: { saveRoute: "open", adoption: "open", newPlans: "open", sendRoute: "open" } }));
      session.deviceAt(0).secrets.set(PLAN, SECRET);
      const tab = await session.open(PLAN, { person: "anna" }), other = await session.open(PLAN, { person: "anna" });
      await tab.opensForm();
      session.answers = false;
      await tab.press("to-account");
      await tab.change(moved(3));
      await tab.sendsIt();
      return { session, tab, other };
    };
    const isAnswered = async (session: Session): Promise<void> => {
      session.answers = true;
      await session.settle();
      await session.pass(6_000);
    };
    const frozen = (session: Session): readonly (number | undefined)[] => (planAt(session).frozen ?? []).map(({ document }) => document.room.pieces[0]?.positionX);

    it("what was on the screen goes once that is over", async () => {
      const { session, tab } = await pressed();
      await isAnswered(session);
      expect([tab.form.title, frozen(session)]).toEqual(["Sent to The venue today at 12:00", [3]]);
      allIsWell(session);
    });

    it("a change made after the press does not go along: the page says so, and nothing went", async () => {
      const { session, tab } = await pressed();
      await tab.change(moved(8));
      await isAnswered(session);
      expect([tab.form.title, tab.form.lines[0], tab.form.sendWords, frozen(session)]).toEqual(["Not sent to The venue", "The plan changed. Check it and send again.", "Send it now", []]);
      allIsWell(session);
    });

    it("nor does one from another tab, which this screen has not shown", async () => {
      const { session, tab, other } = await pressed();
      await other.change(moved(8));
      await isAnswered(session);
      expect([tab.form.title, frozen(session)]).toEqual(["Not sent to The venue", []]);
      allIsWell(session);
    });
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

  it("names no day while a link shows the plan, and names one again within the minute once that has stopped", async () => {
    const { session, tab } = await made(null);
    const links = [{ id: "a0000000-0000-4000-8000-000000000001", planId: PLAN, token: "t".repeat(43), at: session.now(), until: new Date(session.wall + 30 * 86_400_000).toISOString(), stopped: false }];
    session.server = { ...session.server, links };
    await session.pass(61_000);
    expect(reads(tab)).toBe("Saved | Not in an account.");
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

  it("the venue has taken the plan into its work meanwhile: they are told so, and that nothing was saved to their account", async () => {
    const { session, tab } = await made("anna");
    session.server = { ...session.server, plans: { ...session.server.plans, [PLAN]: { ...planAt(session), inVenueWork: true } } };
    await tab.press("to-account");
    expect([planAt(session).owner, reads(tab), tab.offers]).toEqual([null, "Saved | The venue is working with this plan, so it was not saved to your account.", []]);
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

  it("it was not put there, and is by another tab since, which is closed: the tab that was asleep meanwhile reads it, and says what is so now", async () => {
    const { session, tab } = await made("anna");
    const other = await session.open(PLAN, { person: "anna" });
    session.answers = false;
    await tab.press("to-account");
    await answersTheClaim(session, "failed");
    session.answers = true;
    await session.settle();
    expect([tab.shown.detail, other.shown.detail]).toEqual([expect.stringMatching(/^The plan was not saved/u), expect.stringMatching(/^The plan was not saved/u)]);
    other.sleeps("kept");
    await tab.press("to-account");
    expect([planAt(session).owner, reads(tab)]).toEqual(["anna", `Saved | ${IN_ACCOUNT}`]);
    tab.close();
    await other.wakes("visible");
    await session.settle();
    expect([reads(other), other.offers]).toEqual([`Saved | ${IN_ACCOUNT}`, []]);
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

  it("they come back long after, or to another plan: nothing is done by itself", async () => {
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

const BEN = { kind: "signed-in", personId: "ben" } as const;

describe("whose press it was", () => {
  it("somebody has signed in at this browser since the page opened, in another tab: nothing is put in their account, and the page opens again as theirs", async () => {
    const { session, tab } = await made(null);
    session.signIns.set(0, BEN);
    await tab.press("to-account");
    await session.settle();
    expect([planAt(session).owner, claims(session), tab.went, tab.reloads]).toEqual([null, 0, [], 1]);
    expect([labelOf(tab), tab.shown.detail]).toEqual(["Save to your account", expect.stringMatching(/ You are signed in as Ben\.$/u)]);
    allIsWell(session);
  });

  it("they go back to the page without signing in: that press is over, and is not kept for whoever signs in there next", async () => {
    const { session, tab } = await made(null);
    await tab.press("to-account");
    tab.sleeps("given-away");
    await session.pass(20_000);
    await tab.wakes("restored");
    await session.settle();
    expect([tab.offers, labelOf(tab)]).toEqual([["to-account"], "Save to an account"]);
    await signsInAndComesBack(session, tab, BEN);
    expect([planAt(session).owner, claims(session), labelOf(tab)]).toEqual([null, 0, "Save to your account"]);
    allIsWell(session);
  });

  it("her sign-in had ended, and hours later somebody else signs in from that page: the plan is not put in their account", async () => {
    const { session, tab } = await made("anna");
    session.tokens.set(0, { kind: "signed-out" });
    await tab.press("to-account");
    await session.pass(5 * 3_600_000);
    expect(tab.offers).toEqual(["sign-in"]);
    await tab.press("sign-in");
    session.tokens.delete(0);
    await signsInAndComesBack(session, tab, BEN);
    expect([planAt(session).owner, claims(session), labelOf(tab)]).toEqual([null, 0, "Save to your account"]);
    allIsWell(session);
  });

  it("the page says who is signed in beside the press, and only there", async () => {
    const { session, tab } = await made("anna");
    expect(tab.shown.detail).toMatch(/^Not in an account: kept until Sunday [0-9]{2}:[0-9]{2}\. You are signed in as Anna\.$/u);
    await tab.page("offline");
    expect(tab.shown.detail).not.toContain("signed in as");
    await tab.page("online");
    await tab.press("to-account");
    expect(reads(tab)).toBe(`Saved | ${IN_ACCOUNT}`);
    allIsWell(session);
    expect((await made(null)).tab.shown.detail).not.toContain("signed in as");
  });

  it("the sign-in library could not say who is here, and says it later: the page names them from then on", async () => {
    const { session, tab } = await made("anna");
    session.signIns.set(0, { kind: "failing" });
    await tab.reopen();
    await session.pass(12_000);
    expect(tab.plan).not.toBeNull();
    expect(tab.shown.detail).not.toContain("signed in as");
    await session.signIn(0, { ...ANNA, name: "Anna" });
    await session.pass(65_000);
    expect(tab.shown.detail).toContain("You are signed in as Anna.");
    allIsWell(session);
  });
});

describe("a press is carried out once", () => {
  it("passed on to the tab that sends, and refused there: the one it was pressed in does not try again when it sends itself", async () => {
    const { session, tab } = await made("anna");
    const beside = await session.open(PLAN);
    session.answers = false;
    await beside.press("to-account");
    const one = session.wire.find(({ asked }) => asked.what === "claim");
    if (one === undefined) throw new Error("Nothing was asked");
    session.answer(one, { kind: "response", status: 400, isJson: true, json: { error: "No", code: "VALIDATION_ERROR" } });
    session.answers = true;
    await session.settle();
    tab.close();
    await session.pass(130_000);
    expect([planAt(session).owner, claims(session), beside.offers]).toEqual([null, 1, ["to-account"]]);
    allIsWell(session);
  });
});

describe("on the way to the sign-in", () => {
  it("an account takes some minutes to make: eight at the sign-in are not too long", async () => {
    const { session, tab } = await made(null);
    await tab.press("to-account");
    tab.close();
    await session.pass(8 * 60_000);
    await session.signIn(0, ANNA);
    tab.start();
    await session.settle();
    expect([planAt(session).owner, claims(session)]).toEqual(["anna", 1]);
    allIsWell(session);
  });

  it("the tab they press in goes there, also when another one sends for the plan", async () => {
    const { session, tab } = await made(null);
    const beside = await session.open(PLAN);
    await beside.press("to-account");
    expect([tab.went, beside.went]).toEqual([[], [{ kind: "sign-in" }]]);
    allIsWell(session);
  });

  it("a newer version that comes while the sign-in is being fetched does not take them back to the plan", async () => {
    const { session, tab } = await made(null);
    await tab.rests(true);
    await tab.press("to-account");
    session.act({ type: "colleague-saves", planId: PLAN, document: documentOf(piece(1), piece(2)) });
    await tab.page("online");
    await session.pass(30_000);
    expect(tab.reloads).toBe(0);
    await signsInAndComesBack(session, tab);
    expect(planAt(session).owner).toBe("anna");
    allIsWell(session);
  });

  it("one that never comes: after a minute at the plan the press is over, and is not kept for whoever signs in there next", async () => {
    const { session, tab } = await made(null);
    await tab.press("to-account");
    await session.pass(130_000);
    expect([tab.offers, labelOf(tab)]).toEqual([["to-account"], "Save to an account"]);
    await signsInAndComesBack(session, tab, BEN);
    expect([planAt(session).owner, claims(session)]).toEqual([null, 0]);
    allIsWell(session);
  });

  it("one that takes half a minute to come, and the page goes on asking meanwhile: the press stands", async () => {
    const { session, tab } = await made(null);
    await session.pass(50_000);
    await tab.press("to-account");
    await session.pass(30_000);
    await signsInAndComesBack(session, tab);
    expect([planAt(session).owner, claims(session)]).toEqual(["anna", 1]);
    allIsWell(session);
  });
});

describe("what is said of it is true", () => {
  it.each([
    ["a page that is not the platform's", { kind: "response", status: 200, isJson: false, json: null }],
    ["a page that sends them elsewhere", { kind: "response", status: 302, isJson: true, json: { data: { id: PLAN } } }],
    ["an answer about another plan", { kind: "response", status: 200, isJson: true, json: { data: { id: OTHER_PLAN } } }],
  ] as const)("%s answers the press with a yes: that is no word of the platform's, and the plan is read", async (_what, answer) => {
    const { session, tab } = await made("anna");
    session.answers = false;
    await tab.press("to-account");
    const one = session.wire.find(({ asked }) => asked.what === "claim");
    if (one === undefined) throw new Error("Nothing was asked");
    session.answer(one, answer);
    await session.settle();
    expect(tab.shown.detail).toContain("It is not known yet whether the plan is in your account.");
    session.answers = true;
    await session.settle();
    expect([tab.shown.detail, tab.offers]).toEqual([expect.stringMatching(/^The plan was not saved to your account\. Not in an account/u), ["to-account"]]);
    allIsWell(session);
  });

  it("the venue has begun to work with it this very minute: pressed, it says why, and offers it no more", async () => {
    const { session, tab } = await made("anna", { review: "submitted", sentAt: "2026-12-24T11:00:00.000Z" });
    expect(tab.offers).toContain("to-account");
    session.server = { ...session.server, plans: { ...session.server.plans, [PLAN]: { ...planAt(session), inVenueWork: true } } };
    await tab.press("to-account");
    expect([planAt(session).owner, labelOf(tab)]).toEqual([null, undefined]);
    expect(tab.shown.detail).toContain("The venue is working with this plan, so it was not saved to your account.");
    await session.pass(61_000);
    expect(tab.shown.detail).toContain("The venue is working with this plan, so it was not saved to your account.");
    allIsWell(session);
  });

  it("the venue was working with it, lets it go, and within that minute they put it in their account in another window: here it is not said to be in none", async () => {
    const { session, tab } = await made("anna", { review: "submitted", sentAt: "2026-12-24T11:00:00.000Z" });
    setInVenueWork(session, true);
    await tab.press("to-account");
    expect(tab.shown.detail).toContain("so it was not saved to your account.");
    setInVenueWork(session, false);
    session.act({ type: "claim", planId: PLAN, by: "anna" });
    await session.pass(61_000);
    expect([planAt(session).owner, tab.shown.detail]).toEqual(["anna", expect.stringMatching(/^This plan is in your account now\./u)]);
    allIsWell(session);
  });

  it("the answer was lost, and the plan is of a later shape by then than this page can read: whose it is can be read all the same", async () => {
    const { session, tab } = await made("anna");
    session.answers = false;
    await tab.press("to-account");
    const one = session.wire.find(({ asked }) => asked.what === "claim");
    if (one === undefined) throw new Error("Nothing was asked");
    session.arrive(one);
    session.lose(session.wire.find(({ asked }) => asked.what === "claim") ?? one, "timeout");
    await session.settle();
    const read = session.wire.find(({ asked }) => asked.what === "load");
    if (read === undefined) throw new Error("The plan was not read");
    session.arrive(read);
    const back = session.wire.find(({ asked }) => asked.what === "load") ?? read;
    const { json } = back.answer as { readonly json: { readonly data: { readonly document: object } } };
    session.answer(back, { kind: "response", status: 200, isJson: true, json: { ...json, data: { ...json.data, document: { ...json.data.document, schema: "venviewer.plan-document.v9", newThing: true } } } });
    await session.settle();
    expect(tab.shown.detail).toMatch(/^This plan is in your account now\. Reload to continue\./u);
    expect(tab.shown.detail).not.toContain("Not in an account");
  });

  it("put in an account, and taken out of it again by the platform's own people: it is not said to be in one", async () => {
    const { session, tab } = await made("anna");
    const before = planAt(session);
    await tab.press("to-account");
    expect(tab.shown.detail).toBe(IN_ACCOUNT);
    session.server = { ...session.server, plans: { ...session.server.plans, [PLAN]: { ...planAt(session), owner: null, secret: before.secret } } };
    await session.pass(61_000);
    expect(tab.shown.detail).not.toContain(IN_ACCOUNT);
    expect(tab.shown.detail).toMatch(KEPT);
  });

  it("a plan that can only be looked at says it too", async () => {
    const { session, tab } = await made(null, { review: "submitted", sentAt: "2026-12-24T11:00:00.000Z" });
    expect([tab.shown.words, tab.shown.detail]).toEqual(["With The venue · view only", expect.stringMatching(/ Not in an account\.$/u)]);
    allIsWell(session);
  });

  it("the venue begins to work with one that an enquiry keeps already: within the minute it is offered no more", async () => {
    const { session, tab } = await made("anna", { review: "submitted", sentAt: "2026-12-24T11:00:00.000Z" });
    expect(tab.offers).toContain("to-account");
    session.server = { ...session.server, plans: { ...session.server.plans, [PLAN]: { ...planAt(session), inVenueWork: true } } };
    await session.pass(61_000);
    expect([tab.offers.includes("to-account"), tab.shown.detail?.includes("account")]).toEqual([false, false]);
    allIsWell(session);
  });

  it("in their account since a page that was left had asked, and the next one read it a moment before: within the minute that one knows", async () => {
    const { session, tab } = await made("anna", { review: "submitted", sentAt: "2026-12-24T11:00:00.000Z" });
    session.server = { ...session.server, plans: { ...session.server.plans, [PLAN]: { ...planAt(session), owner: "anna", secret: null } } };
    expect(tab.shown.detail).toContain("Not in an account.");
    await session.pass(61_000);
    expect([tab.offers.includes("to-account"), tab.shown.detail?.includes("Not in an account")]).toEqual([false, false]);
    allIsWell(session);
  });

  it("while a link keeps it, whoever made it is told that it is in no account, and nobody else is told anything", async () => {
    const { session, tab } = await made(null);
    session.server = { ...session.server, links: [{ id: "a0000000-0000-4000-8000-000000000001", planId: PLAN, token: "t".repeat(43), at: session.now(), until: new Date(session.wall + 30 * 86_400_000).toISOString(), stopped: false }] };
    await session.pass(61_000);
    expect([reads(tab), tab.offers]).toEqual(["Saved | Not in an account.", ["to-account"]]);
    expect(reads(await session.open(PLAN, { device: 1, person: null }))).toBe("Saved");
    allIsWell(session);
  });
});

describe("a press that has something in its way", () => {
  it("a newer version waits to be opened: that comes first, and the account is offered once it has", async () => {
    const { session, tab } = await made(null);
    await tab.rests(false);
    session.act({ type: "colleague-saves", planId: PLAN, document: documentOf(piece(1), piece(2)) });
    await session.pass(61_000);
    expect(tab.offers).toEqual(["reload"]);
    await tab.rests(true);
    await session.pass(61_000);
    expect([tab.reloads, isHere(tab, 2), tab.offers]).toEqual([0, true, ["to-account"]]);
    allIsWell(session);
  });

  it("the tab that sends for the plan is asleep: this one takes over and does it, without a second press", async () => {
    const { session, tab } = await made("anna");
    const beside = await session.open(PLAN);
    tab.sleeps("kept");
    await beside.press("to-account");
    await session.pass(5000);
    expect([planAt(session).owner, claims(session), beside.shown.detail]).toEqual(["anna", 1, IN_ACCOUNT]);
    await tab.wakes("visible");
    await session.pass(61_000);
    expect([claims(session), tab.offers]).toEqual([1, []]);
    allIsWell(session);
  });

  it.each([["and the platform had it", true], ["and it never got there", false]] as const)("the tab that sends for the plan had asked already as the browser put it to sleep, %s: this one takes over, the plan is in the account, and each says so", async (_what, hadIt) => {
    const { session, tab } = await made("anna");
    const other = await session.open(PLAN, { person: "anna" });
    session.answers = false;
    await other.press("to-account");
    await session.pass(200);
    const asked = session.wire.find(({ asked: { what } }) => what === "claim");
    expect(asked?.tab).toBe(tab);
    if (hadIt && asked !== undefined) session.arrive(asked);
    // Nobody presses twice while the other tab is at it.
    expect(other.offers).toEqual([]);
    tab.sleeps("given-away");
    session.answers = true;
    await session.settle();
    await session.pass(20_000);
    expect([planAt(session).owner, claims(session), other.shown.words, other.shown.detail]).toEqual(["anna", 2, "Saved", IN_ACCOUNT]);
    await tab.wakes("restored");
    await session.pass(70_000);
    expect([planAt(session).owner, tab.shown.words, tab.offers]).toEqual(["anna", "Saved", []]);
    allIsWell(session);
  });

  it.each([["and the platform had it", true, IN_ACCOUNT], ["and it never got there", false, "The plan was not saved to your account."]] as const)("the same, %s, but it sleeps with its lock in its hand: a minute later nothing is done any more, and this one finds out how it ended and says so", async (_what, hadIt, says) => {
    const { session, tab } = await made("anna");
    const other = await session.open(PLAN, { person: "anna" });
    session.answers = false;
    await other.press("to-account");
    await session.pass(200);
    const asked = session.wire.find(({ asked: { what } }) => what === "claim");
    if (hadIt && asked !== undefined) session.arrive(asked);
    tab.sleeps("kept");
    if (!hadIt) session.wire = [];
    session.answers = true;
    await session.settle();
    await session.pass(140_000);
    expect([planAt(session).owner, claims(session), other.shown.words]).toEqual([hadIt ? "anna" : null, 1, "Saved"]);
    expect(other.shown.detail ?? "").toContain(says);
    expect(other.offers).toEqual(hadIt ? [] : ["to-account"]);
    allIsWell(session);
  });

  it("pressed beside another tab while a change is being saved, and the computer sleeps for hours: nobody was asked, so nothing is done and nothing is said to be unknown", async () => {
    const { session, tab } = await made("anna");
    const other = await session.open(PLAN, { person: "anna" });
    session.answers = false;
    await other.change(moved(3));
    await other.press("to-account");
    expect(other.shown.words).toBe("Saving");
    session.wall += 3 * 3_600_000;
    await session.pass(3000);
    expect([claims(session), other.offers]).toEqual([0, ["to-account"]]);
    expect(other.shown.detail).not.toContain("not known");
    session.answers = true;
    await session.settle();
    await session.pass(70_000);
    expect([planAt(session).owner, place(session), claims(session), tab.shown.words, labelOf(other)]).toEqual([null, 3, 0, "Saved", "Save to your account"]);
    allIsWell(session);
  });

  it("the same of a plan that the venue has sent back: the press is not lost beneath what the tab reads as it takes over, and the page goes on saving", async () => {
    const { session, tab } = await made("anna", GIVEN_BACK);
    const beside = await session.open(PLAN);
    tab.sleeps("kept");
    await beside.press("to-account");
    await session.pass(5000);
    expect([planAt(session).owner, claims(session), beside.shown.detail]).toEqual(["anna", 1, IN_ACCOUNT]);
    await beside.change(moved(3));
    await session.pass(10_000);
    expect([beside.shown.words, place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });

  it("the tab that sends waits to be loaded again: both say that the plan was not saved to the account, and nothing happens in silence", async () => {
    const { session, tab } = await made("anna", { review: "submitted", sentAt: GIVEN_BACK.sentAt });
    await tab.rests(false);
    session.act({ type: "review", planId: PLAN, status: "changes_requested" });
    await session.pass(61_000);
    const beside = await session.open(PLAN);
    await beside.press("to-account");
    await session.pass(5000);
    expect([claims(session), beside.shown.detail?.startsWith("The plan was not saved to your account."), beside.offers]).toEqual([0, true, ["to-account"]]);
    await tab.rests(true);
    await session.pass(5000);
    await beside.press("to-account");
    await session.pass(5000);
    expect([planAt(session).owner, claims(session)]).toEqual(["anna", 1]);
    allIsWell(session);
  });
});

describe("a press waits for what has to come first, and not longer than anybody thinks of it", () => {
  it("the sign-in library is late as they come back: once it names them the press is carried out", async () => {
    const { session, tab } = await made(null);
    await tab.press("to-account");
    tab.close();
    session.signIns.set(0, { kind: "loading" });
    tab.start();
    await session.pass(10_500);
    expect([claims(session), tab.shown.words]).toEqual([0, "Saved"]);
    await session.signIn(0, ANNA);
    await session.pass(5000);
    expect([planAt(session).owner, tab.shown.detail]).toEqual(["anna", IN_ACCOUNT]);
    allIsWell(session);
  });

  it("it is later than a minute: whoever it names then is offered the account, and is not given the plan", async () => {
    const { session, tab } = await made(null);
    await tab.press("to-account");
    tab.close();
    session.signIns.set(0, { kind: "loading" });
    tab.start();
    await session.pass(75_000);
    await session.signIn(0, BEN);
    await session.pass(5000);
    expect([planAt(session).owner, claims(session), tab.offers]).toEqual([null, 0, ["to-account"]]);
    allIsWell(session);
  });

  it("the plan cannot be read as they come back: \"Try again\" goes on from there", async () => {
    const { session, tab } = await made(null);
    await tab.press("to-account");
    tab.close();
    await session.signIn(0, ANNA);
    session.answers = false;
    tab.start();
    await session.settle();
    for (const one of [...session.wire]) session.lose(one, "timeout");
    session.answers = true;
    await session.settle();
    expect(tab.outcome?.actions.map(({ id }) => id)).toContain("retry");
    await tab.press("retry");
    await session.settle();
    expect([planAt(session).owner, tab.shown.detail]).toEqual(["anna", IN_ACCOUNT]);
    allIsWell(session);
  });

  it("the same at a page that somebody else signs in to: it was not asked for them", async () => {
    const { session, tab } = await made(null);
    await tab.press("to-account");
    tab.close();
    await session.signIn(0, ANNA);
    session.answers = false;
    tab.start();
    await session.settle();
    for (const one of [...session.wire]) session.lose(one, "timeout");
    session.answers = true;
    await session.settle();
    await signsInAndComesBack(session, tab, BEN);
    expect([planAt(session).owner, claims(session)]).toEqual([null, 0]);
    allIsWell(session);
  });

  it("the plan cannot be read, and there is a copy of theirs to open: the press waits until it can", async () => {
    const { session, tab } = await made("anna");
    tab.close();
    await session.signIn(0, { kind: "signed-out" });
    tab.start();
    await session.settle();
    await tab.press("to-account");
    tab.close();
    await session.signIn(0, ANNA);
    session.answers = false;
    tab.start();
    await session.settle();
    for (const one of [...session.wire]) session.lose(one, "timeout");
    session.answers = true;
    await session.settle();
    await session.pass(10_000);
    expect([planAt(session).owner, tab.shown.detail]).toEqual(["anna", IN_ACCOUNT]);
    allIsWell(session);
  });

  it.each([["once the plan has been read", true], ["and it could not be read until then", false]])("and not for longer than a minute: nothing is asked for after that, nor when the page is opened again, %s", async (_when, isRead) => {
    const { session, tab } = await made("anna");
    tab.close();
    await session.signIn(0, { kind: "signed-out" });
    tab.start();
    await session.settle();
    await tab.press("to-account");
    tab.close();
    await session.signIn(0, ANNA);
    session.answers = false;
    tab.start();
    await session.settle();
    const losesFor = async (seconds: number): Promise<void> => {
      for (let gone = 0; gone < seconds; gone += 1) {
        for (const one of [...session.wire]) session.lose(one, "failed");
        await session.pass(1000);
      }
    };
    await losesFor(120);
    expect(tab.offers).toEqual(["retry"]);
    session.answers = true;
    if (isRead) {
      await session.settle();
      await session.pass(65_000);
      expect([planAt(session).owner, claims(session), tab.offers]).toEqual([null, 0, ["to-account"]]);
    }
    await tab.reopen();
    await session.pass(5000);
    expect([planAt(session).owner, claims(session), tab.offers]).toEqual([null, 0, ["to-account"]]);
    allIsWell(session);
  });

  it("they had left the page while a change was being saved, and somebody goes back to it within the minute: the press is over", async () => {
    const { session, tab } = await made(null);
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    await tab.press("to-account");
    tab.sleeps("given-away");
    await session.pass(20_000);
    session.answers = true;
    await tab.wakes("restored");
    await session.pass(8000);
    expect([tab.went, claims(session), place(session), tab.offers]).toEqual([[], 0, 3, ["to-account"]]);
    allIsWell(session);
  });

  it("they had left the page while a change was being saved, and hours later somebody goes back to it: the press is over", async () => {
    const { session, tab } = await made(null);
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    await tab.press("to-account");
    tab.sleeps("given-away");
    await session.pass(3 * 3_600_000);
    session.answers = true;
    await tab.wakes("restored");
    await session.pass(8000);
    expect([tab.went, tab.tabStore.has("vv:bridge:1:to-account"), claims(session)]).toEqual([[], false, 0]);
    expect([place(session), tab.offers]).toEqual([3, ["to-account"]]);
    allIsWell(session);
  });

  it("the same where the computer had slept, and the page is only looked at again", async () => {
    const { session, tab } = await made(null);
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    await tab.press("to-account");
    tab.sleeps("kept");
    await session.pass(3 * 3_600_000);
    session.answers = true;
    await tab.wakes("visible");
    await session.pass(8000);
    expect([tab.went, claims(session), tab.offers]).toEqual([[], 0, ["to-account"]]);
    allIsWell(session);
  });

  it("the same where the answer to that change is the first thing the page hears as the computer wakes", async () => {
    const { session, tab } = await made(null);
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    await tab.press("to-account");
    // The timers of a computer that sleeps stand still, and the time of day goes on.
    session.wall += 3 * 3_600_000;
    const saving = session.wire.find(({ asked }) => asked.what === "save");
    if (saving === undefined) throw new Error("No save is on its way");
    session.arrive(saving);
    session.answers = true;
    await session.settle();
    expect([tab.went, place(session), tab.shown.words, tab.offers]).toEqual([[], 3, "Saved", ["to-account"]]);
    allIsWell(session);
  });

  it("pressed beside a tab that sleeps, and they look away: it is not carried out when they look again", async () => {
    const { session, tab } = await made("anna");
    const beside = await session.open(PLAN);
    tab.sleeps("kept");
    await beside.press("to-account");
    await session.pass(1000);
    await beside.page("hidden");
    await session.pass(600_000);
    await beside.page("visible");
    await session.pass(10_000);
    expect([planAt(session).owner, claims(session), beside.offers]).toEqual([null, 0, ["to-account"]]);
    allIsWell(session);
  });

  it("they come back in a tab that nobody looks at: whoever signed in did so in another one, and is asked", async () => {
    const { session, tab } = await made(null);
    await tab.press("to-account");
    tab.close();
    tab.visible = false;
    await session.signIn(0, BEN);
    tab.start();
    await session.pass(5000);
    expect([planAt(session).owner, claims(session)]).toEqual([null, 0]);
    await tab.page("visible");
    await session.pass(5000);
    expect([claims(session), tab.offers]).toEqual([0, ["to-account"]]);
    allIsWell(session);
  });
});

describe("what was said is said no longer once it is over", () => {
  it("in their account, and then removed elsewhere: that is said, and not both", async () => {
    const { session, tab } = await made("anna");
    await tab.press("to-account");
    expect(tab.shown.detail).toBe(IN_ACCOUNT);
    session.act({ type: "delete", planId: PLAN });
    await session.pass(61_000);
    expect(tab.shown.detail).toBe("This plan is no longer on Venviewer.");
    allIsWell(session);
  });

  it("the venue has stopped working with it: no reason stands beside the press that there is again", async () => {
    const { session, tab } = await made("anna");
    setInVenueWork(session, true);
    await tab.press("to-account");
    expect([tab.shown.detail, tab.offers]).toEqual(["The venue is working with this plan, so it was not saved to your account.", []]);
    await session.pass(61_000);
    expect(tab.shown.detail).toContain("The venue is working with this plan");
    setInVenueWork(session, false);
    await session.pass(61_000);
    expect(tab.shown.detail).toMatch(KEPT);
    expect([tab.shown.detail?.includes("The venue is working"), tab.offers]).toEqual([false, ["to-account"]]);
    allIsWell(session);
  });
});

describe("the minute's question costs no more than it has to", () => {
  it("a platform that does not say whether the plan can be claimed: the plan is not read again for that", async () => {
    const { session } = await made("anna");
    const before = loads(session);
    await minutesOf(session, 4, (what, data) => (what === "state" ? Object.fromEntries(Object.entries(data).filter(([name]) => name !== "canClaim")) : data));
    expect(loads(session)).toBe(before);
  });

  it("a plan of a later shape than this page can read, in an account by now: it is read once for that, and not every minute", async () => {
    const { session, tab } = await made("anna");
    const before = loads(session);
    session.act({ type: "claim", planId: PLAN, by: "anna" });
    await minutesOf(session, 5, (what, data) => (what === "load" ? { ...data, document: { ...(data["document"] as object), schema: "venviewer.plan-document.v9", newThing: true } } : data));
    expect(tab.shown.detail).toContain("Reload to continue.");
    expect(loads(session)).toBe(before + 1);
  });
});

describe("the copy that was made with nobody signed in", () => {
  it("once the plan is in an account, whoever opens its address there with nobody signed in is asked to sign in, and is shown nothing of it", async () => {
    const { session, tab } = await made(null);
    await tab.change(moved(3));
    await session.pass(1500);
    await tab.press("to-account");
    await signsInAndComesBack(session, tab);
    expect(planAt(session).owner).toBe("anna");
    tab.close();
    await session.signIn(0, { kind: "signed-out" });
    const next = await session.open(PLAN, { person: null });
    // To open it without signing in would lead back to these very words.
    expect([next.plan, next.outcome?.words, next.outcome?.detail, next.outcome?.actions.map(({ id }) => id)]).toEqual([null, "We can’t find this plan", "If it is saved to an account, sign in to open it.", ["sign-in"]]);
    next.close();
    const offline = await session.open(PLAN, { person: null, online: false });
    expect([offline.plan, offline.outcome?.words, offline.outcome?.detail, offline.outcome?.actions.map(({ id }) => id)]).toEqual([null, "This plan couldn’t be opened", "You’re offline. Try again when you’re back online.", ["retry"]]);
    allIsWell(session);
  });

  it("the page is closed as the platform says yes, or a tab before it had the answer: the copy does not open there either", async () => {
    for (const how of ["closed at the answer", "claimed by a tab that was left"]) {
      const { session, tab } = await made(null);
      tab.close();
      await session.signIn(0, ANNA);
      tab.start();
      await session.settle();
      if (how === "closed at the answer") {
        session.answers = false;
        await tab.press("to-account");
        await answersTheClaim(session, "arrives");
        expect(tab.shown.detail).toContain(IN_ACCOUNT);
      } else {
        session.act({ type: "claim", planId: PLAN, by: "anna" });
        await session.pass(61_000);
      }
      tab.close();
      session.answers = true;
      await session.signIn(0, { kind: "signed-out" });
      const next = await session.open(PLAN, { person: null, online: false });
      expect([how, next.plan]).toEqual([how, null]);
      allIsWell(session);
    }
  });

  it("how the room was asked for is no work to be named; a guest list is, and comes by a press", async () => {
    for (const [name, isNamed] of [["request", false], ["people", true]] as const) {
      const { session, tab } = await made(null);
      await tab.change(moved(3));
      await session.pass(1500);
      await tab.types(name, JSON.stringify({ words: "Sixty for dinner" }));
      await tab.press("to-account");
      await signsInAndComesBack(session, tab);
      expect(tab.shown.detail).toBe(IN_ACCOUNT);
      expect([name, tab.shown.deviceOnly.some((line) => line.includes("from when nobody was signed in")), tab.offers]).toEqual([name, isNamed, isNamed ? ["bring-along"] : []]);
      allIsWell(session);
    }
  });

  it("a change in it that the platform never had is still there for whoever made it", async () => {
    const { session, tab } = await made(null);
    await tab.page("offline");
    await tab.change(moved(3));
    await session.pass(20_000);
    tab.close();
    await session.signIn(0, ANNA);
    const hers = await session.open(PLAN);
    await hers.press("to-account");
    expect(planAt(session).owner).toBe("anna");
    hers.close();
    await session.signIn(0, { kind: "signed-out" });
    const next = await session.open(PLAN, { person: null });
    expect([next.plan === null, next.plan === null ? null : placeHere(next)]).toEqual([false, 3]);
    allIsWell(session);
  });
});
