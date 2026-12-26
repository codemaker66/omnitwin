import { describe, expect, it } from "vitest";
import { deviceKey, NOBODY, scopeOf } from "../../core/records/scope.js";
import { annasPlan, documentOf, moved, piece, PLAN, planOf } from "../../model/protocol/made-up.js";
import { serverWith, VENUE } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { allIsWell, place, placeHere, reads } from "./at-the-page.js";

// ---------------------------------------------------------------------------
// Row 60, the other half: whose is work that was made here with nobody signed
// in? It comes along by itself where they signed in from its own page. Anywhere
// else it is named, and stays its maker's: whoever asks for it sees a copy, and
// it is theirs once they have kept that. Run over the made-up records and over
// the device's real ones.
// ---------------------------------------------------------------------------

const [ANNA, BEN, OUT] = [{ kind: "signed-in", personId: "anna" }, { kind: "signed-in", personId: "ben" }, { kind: "signed-out" }] as const;
const LIST = "[\"Ada\"]";
const SECRET = "the secret of this plan";
const FROM_NOBODY = "This device holds work on this plan from when nobody was signed in";
const NOT_BROUGHT = "That work could not be opened here. It is still on this device, and nothing was replaced.";

const under = (session: Session, person: string, name: string): string | null => session.devices[0]?.kept.get(deviceKey(scopeOf(person, VENUE.id, PLAN), "studio", name)) ?? null;
const elsewhere = { type: "colleague-saves", planId: PLAN, document: moved(9)(documentOf(piece(1), piece(2))) } as const;

/** Changed with nobody signed in and no connection, so that only this device has it. */
async function changedByNobody(session: Session, x: number): Promise<Tab> {
  const tab = await session.open(PLAN, { person: null });
  tab.online = false;
  await tab.page("offline");
  await tab.change(moved(x));
  await session.pass(5000);
  return tab;
}

/** With nobody signed in: their own version is set aside, and the plan is the colleague's. */
async function setAsideByNobody(session: Session): Promise<Tab> {
  const tab = await session.open(PLAN, { person: null });
  session.act(elsewhere);
  await tab.change(moved(3));
  await session.pass(5000);
  await tab.press("theirs");
  await session.pass(5000);
  expect([tab.shown.words, tab.offers, placeHere(tab)]).toEqual(["Saved", ["restore"], 9]);
  return tab;
}

export function workFromNobody(): void {
  describe("work from when nobody was signed in, at a computer that others use too", () => {
    it("somebody else signs in and looks at the plan: they are told of it, see none of it, and nothing of it is saved in their name", async () => {
      const session = new Session(annasPlan({ owner: null }));
      const theirs = await changedByNobody(session, 3);
      await theirs.types("list", LIST);
      theirs.close();
      await session.signIn(0, BEN);
      const his = await session.open(PLAN);
      await session.pass(60_000);
      expect([his.shown.words, his.shown.detail, his.shown.deviceOnly, his.offers, placeHere(his), his.plan?.store.read("list")]).toEqual(["Saved", null, [FROM_NOBODY], ["bring-along"], 0, null]);
      expect(place(session)).toBe(0);
      allIsWell(session);
      his.close();
      await session.signIn(0, OUT);
      const again = await session.open(PLAN);
      expect([placeHere(again), again.plan?.store.read("list")]).toEqual([3, LIST]);
      await session.pass(5000);
      expect(place(session)).toBe(3);
      allIsWell(session);
    });

    it("whoever made it presses Open that work: a copy is on their screen, nothing of it is saved before they choose, and the rest is theirs once it is", async () => {
      const session = new Session(annasPlan({ owner: null }));
      const made = await changedByNobody(session, 3);
      await made.types("list", LIST);
      made.close();
      await session.signIn(0, ANNA);
      const tab = await session.open(PLAN);
      await tab.press("bring-along");
      await session.pass(60_000);
      const asked = "Not saved: kept on this device | This work was made here with nobody signed in. Nothing is saved until you choose.";
      expect([reads(tab), tab.offers, placeHere(tab), tab.plan?.store.read("list"), place(session), tab.shown.deviceOnly]).toEqual([asked, ["mine", "theirs"], 3, null, 0, []]);
      const made3 = under(session, NOBODY, "room");
      expect([made3?.includes("\"positionX\":3"), under(session, NOBODY, "list")]).toEqual([true, LIST]);
      await tab.change(moved(4));
      await tab.reopen();
      await session.pass(60_000);
      expect([reads(tab), tab.offers, placeHere(tab), place(session)]).toEqual([asked, ["mine", "theirs"], 4, 0]);
      await tab.press("mine");
      await session.pass(5000);
      // The guest list is theirs with it: it is named at once, and here when the page is next loaded.
      expect([tab.shown.words, place(session), tab.shown.deviceOnly, tab.offers, under(session, NOBODY, "room")]).toEqual(["Saved", 4, [FROM_NOBODY], ["restore", "bring-along"], made3]);
      allIsWell(session);
      await tab.press("bring-along");
      await session.pass(5000);
      expect([tab.shown.words, placeHere(tab), tab.plan?.store.read("list"), tab.shown.deviceOnly, tab.offers]).toEqual(["Saved", 4, LIST, ["Guest names stay on this device"], ["restore"]]);
      expect([under(session, NOBODY, "room"), under(session, NOBODY, "list")]).toEqual([null, null]);
      allIsWell(session);
    });

    it("the plan was changed elsewhere since: they are told that, as for any work of this device's", async () => {
      const session = new Session(annasPlan({ owner: null }));
      (await changedByNobody(session, 3)).close();
      await session.signIn(0, ANNA);
      const tab = await session.open(PLAN);
      session.act(elsewhere);
      await tab.press("bring-along");
      expect([tab.shown.words, tab.shown.detail, tab.offers, placeHere(tab)]).toEqual(["Changed elsewhere", "Restored changes on this device. The plan was changed at 12:00. Your changes are kept on this device. Nothing is saved until you choose.", ["mine", "theirs"], 3]);
      allIsWell(session);
    });

    it("a choice that is on its way as the page is loaded again, and is not lost: they are not asked a second time, and the rest is named", async () => {
      const session = new Session(annasPlan({ owner: null }));
      const made = await changedByNobody(session, 3);
      await made.types("list", LIST);
      made.close();
      await session.signIn(0, ANNA);
      const tab = await session.open(PLAN);
      await tab.press("bring-along");
      session.answers = false;
      session.wire = [];
      await tab.press("mine");
      for (const one of [...session.wire]) session.arrive(one);
      tab.close();
      session.wire = [];
      session.answers = true;
      tab.start();
      await session.settle();
      expect([tab.shown.words, tab.shown.deviceOnly]).toEqual(["Saved", [FROM_NOBODY]]);
      await tab.change(moved(5));
      await session.pass(5000);
      expect([tab.shown.words, place(session)]).toEqual(["Saved", 5]);
      allIsWell(session);
    });

    it("Keep mine was saved with no answer, and a colleague has saved since: the next page learns it, names the rest, and has it once it is loaded again", async () => {
      const session = new Session(annasPlan({ owner: null }));
      const made = await changedByNobody(session, 3);
      await made.types("list", LIST);
      made.close();
      await session.signIn(0, ANNA);
      const tab = await session.open(PLAN);
      await tab.press("bring-along");
      session.answers = false;
      session.wire = [];
      await tab.press("mine");
      for (const one of [...session.wire]) session.arrive(one);
      session.wire = [];
      expect(place(session)).toBe(3);
      session.act(elsewhere);
      session.answers = true;
      await tab.reopen();
      await session.pass(60_000);
      expect([tab.shown.state, tab.offers, tab.shown.deviceOnly, placeHere(tab)]).toEqual(["saved", ["restore", "reload", "bring-along"], [FROM_NOBODY], 3]);
      await tab.press("reload");
      await session.pass(5000);
      expect([tab.shown.words, placeHere(tab), place(session), tab.shown.deviceOnly, tab.plan?.store.read("list"), under(session, NOBODY, "room")]).toEqual(["Saved", 9, 9, ["Guest names stay on this device"], LIST, null]);
      allIsWell(session);
    });

    it("work that was put back to how the plan was saved, with a save that nobody answered: opened with no connection, it says what is known and no more", async () => {
      const session = new Session(annasPlan({ owner: null }));
      const made = await session.open(PLAN, { person: null });
      session.answers = false;
      await made.change(moved(3));
      await session.pass(5000);
      await made.change(moved(0));
      made.close();
      session.wire = [];
      session.answers = true;
      await session.signIn(0, BEN);
      const tab = await session.open(PLAN);
      expect(tab.offers).toEqual(["bring-along"]);
      tab.online = false;
      await tab.press("bring-along");
      await tab.page("offline");
      expect([reads(tab), placeHere(tab)]).toEqual(["Offline: kept on this device | Not checked against Venviewer since 12:00.", 0]);
      tab.online = true;
      await tab.page("online");
      await session.pass(60_000);
      expect([tab.shown.words, tab.shown.deviceOnly, placeHere(tab), place(session)]).toEqual(["Saved", [], 0, 0]);
      allIsWell(session);
    });

    it("a name is erased from the plan while they choose: nobody has changed it, and they are asked the same as before", async () => {
      const session = new Session(serverWith([planOf(documentOf(piece(1, { label: "The table of Mary Smith" }), piece(2)), { owner: null })]));
      (await changedByNobody(session, 3)).close();
      await session.signIn(0, ANNA);
      const tab = await session.open(PLAN);
      await tab.press("bring-along");
      session.act({ type: "erasure", planId: PLAN, name: "Mary Smith" });
      await session.pass(61_000);
      expect(tab.offers).toContain("reload");
      const other = await session.open(PLAN);
      await session.pass(1000);
      for (const each of [tab, other]) {
        expect(each.shown.detail).toMatch(/(^|for privacy\. )This work was made here with nobody signed in\. Nothing is saved until you choose\.$/u);
        expect(each.offers).toEqual(["mine", "theirs"]);
        expect(each.plan?.store.read("room")).not.toContain("Mary Smith");
      }
      expect(place(session)).toBe(0);
      allIsWell(session);
    });

    it("it was no work of theirs after all: the plan as it is saved comes back, they are not told of it again, and it is all there for whoever made it", async () => {
      const session = new Session(annasPlan({ owner: null }));
      const made = await changedByNobody(session, 3);
      await made.types("list", LIST);
      made.close();
      await session.signIn(0, BEN);
      const tab = await session.open(PLAN);
      await tab.press("bring-along");
      await tab.press("theirs");
      await session.pass(5000);
      for (const again of [false, true]) {
        if (again) await tab.reopen();
        expect([tab.shown.words, placeHere(tab), place(session), tab.offers, tab.shown.deviceOnly, tab.plan?.store.read("list")]).toEqual(["Saved", 0, 0, ["restore"], [], null]);
      }
      allIsWell(session);
      tab.close();
      await session.signIn(0, OUT);
      const maker = await session.open(PLAN);
      await session.pass(5000);
      expect([maker.shown.words, placeHere(maker), place(session), maker.plan?.store.read("list")]).toEqual(["Saved", 3, 3, LIST]);
      allIsWell(session);
    });

    it("they let it go, and a colleague changes the plan: what was changed comes in, and they are not told of that work again", async () => {
      const session = new Session(annasPlan({ owner: null }));
      (await changedByNobody(session, 3)).close();
      await session.signIn(0, BEN);
      const tab = await session.open(PLAN);
      await tab.press("bring-along");
      await tab.press("theirs");
      await session.pass(5000);
      session.act(elsewhere);
      await tab.reopen();
      await session.pass(5000);
      expect([tab.shown.words, placeHere(tab), place(session), tab.shown.deviceOnly, tab.offers.includes("bring-along")]).toEqual(["Saved", 9, 9, [], false]);
      allIsWell(session);
    });

    it("the browser that made the plan is no sign of who sits at it: whoever may change the plan is asked too, however long it lies there", async () => {
      const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null, secret: SECRET })]));
      session.deviceAt(0).secrets.set(PLAN, SECRET);
      const made = await changedByNobody(session, 3);
      await made.types("list", LIST);
      made.close();
      await session.signIn(0, BEN);
      const tab = await session.open(PLAN);
      await session.pass(60_000);
      expect([tab.shown.words, placeHere(tab), place(session), tab.shown.deviceOnly, tab.plan?.store.read("list")]).toEqual(["Saved", 0, 0, [FROM_NOBODY], null]);
      allIsWell(session);
    });

    it.each([["at once", 0, []], ["an hour and a minute later", 3_660_000, [FROM_NOBODY]]] as const)("they press Sign in and come back signed in %s: it is theirs by itself only where it was surely they who came back", async (_when, later, named) => {
      const session = new Session(annasPlan({ owner: null }));
      const tab = await changedByNobody(session, 3);
      session.act({ type: "claim", planId: PLAN, by: "anna" });
      tab.online = true;
      await tab.page("online");
      await session.pass(5000);
      expect([tab.shown.state, tab.offers.includes("sign-in")]).toEqual(["not-saved", true]);
      await tab.press("sign-in");
      tab.close();
      await session.pass(later);
      await session.signIn(0, ANNA);
      tab.start();
      await session.settle();
      await session.pass(5000);
      const x = named.length === 0 ? 3 : 0;
      expect([tab.shown.words, tab.shown.deviceOnly, placeHere(tab), place(session)]).toEqual(["Saved", named, x, x]);
      allIsWell(session);
    });

    it("a page that is only left open hands its work to nobody: whoever signs in elsewhere in that tab is asked", async () => {
      const session = new Session(annasPlan({ owner: null }));
      const tab = await changedByNobody(session, 3);
      tab.close();
      tab.online = true;
      await session.signIn(0, BEN);
      tab.start();
      await session.settle();
      await session.pass(5000);
      expect([tab.shown.words, tab.shown.deviceOnly, placeHere(tab), place(session)]).toEqual(["Saved", [FROM_NOBODY], 0, 0]);
      allIsWell(session);
    });

    it("a save of nobody's that has no answer goes in nobody else's name: they are asked first", async () => {
      const session = new Session(annasPlan({ owner: null }));
      const made = await session.open(PLAN, { person: null });
      session.answers = false;
      await made.change(moved(3));
      await session.pass(5000);
      made.close();
      session.wire = [];
      session.answers = true;
      await session.signIn(0, BEN);
      const tab = await session.open(PLAN);
      await tab.press("bring-along");
      await session.pass(60_000);
      expect([tab.shown.state, tab.offers, placeHere(tab), place(session)]).toEqual(["changed-elsewhere", ["mine", "theirs"], 3, 0]);
      allIsWell(session);
    });

    it("a browser without locks, and a second window of the same person: it sends nothing of what the first has opened", async () => {
      const session = new Session(annasPlan({ owner: null }), { locks: false });
      (await changedByNobody(session, 3)).close();
      await session.signIn(0, BEN);
      const [tab, other] = [await session.open(PLAN), await session.open(PLAN)];
      await tab.press("bring-along");
      await other.page("hidden");
      await other.page("visible");
      await session.pass(60_000);
      expect([tab.shown.state, tab.offers, placeHere(tab), place(session)]).toEqual(["changed-elsewhere", ["mine", "theirs"], 3, 0]);
      allIsWell(session);
    });

    it("a second window of the same person hears of what the first has opened: it asks as well, and one answer is enough", async () => {
      const session = new Session(annasPlan({ owner: null }));
      (await changedByNobody(session, 3)).close();
      await session.signIn(0, ANNA);
      const [tab, other] = [await session.open(PLAN), await session.open(PLAN)];
      // The first window is the one that sends, and it is the second that opens the work.
      await other.press("bring-along");
      await session.pass(60_000);
      expect([tab, other].map((one) => [one.shown.state, one.offers])).toEqual([["changed-elsewhere", ["mine", "theirs"]], ["changed-elsewhere", ["mine", "theirs"]]]);
      expect(place(session)).toBe(0);
      await tab.press("mine");
      await session.pass(60_000);
      expect([tab.shown.words, other.shown.words, place(session)]).toEqual(["Saved", "Saved", 3]);
      allIsWell(session);
    });

    it("the connection is gone as they open it, and they change something: they are asked once it is back", async () => {
      const session = new Session(annasPlan({ owner: null }));
      (await changedByNobody(session, 3)).close();
      await session.signIn(0, ANNA);
      const tab = await session.open(PLAN);
      tab.online = false;
      await tab.page("offline");
      await tab.press("bring-along");
      await tab.change(moved(4));
      await session.pass(5000);
      expect([tab.shown.state, placeHere(tab), place(session)]).toEqual(["not-saved", 4, 0]);
      tab.online = true;
      await tab.page("online");
      await session.pass(60_000);
      expect([tab.shown.state, tab.offers, placeHere(tab), place(session)]).toEqual(["changed-elsewhere", ["mine", "theirs"], 4, 0]);
      await tab.press("mine");
      await session.pass(5000);
      expect([tab.shown.words, place(session)]).toEqual(["Saved", 4]);
      allIsWell(session);
    });

    it("a page of nobody's that has not shown the plan yet hands nothing over: whoever signs in is told of the work", async () => {
      const session = new Session(annasPlan({ owner: null }));
      (await changedByNobody(session, 3)).close();
      session.answers = false;
      const tab = await session.open(PLAN, { person: null });
      session.answers = true;
      await session.signIn(0, BEN);
      await session.pass(5000);
      expect([tab.shown.words, tab.shown.deviceOnly, placeHere(tab), place(session)]).toEqual(["Saved", [FROM_NOBODY], 0, 0]);
      allIsWell(session);
    });

    it("they let it go once, and then sign in from the page that shows it: it is before them again", async () => {
      const session = new Session(annasPlan({ owner: null }));
      (await changedByNobody(session, 3)).close();
      await session.signIn(0, ANNA);
      const first = await session.open(PLAN);
      await first.press("bring-along");
      await first.press("theirs");
      await session.pass(5000);
      expect([first.shown.words, placeHere(first), first.shown.deviceOnly]).toEqual(["Saved", 0, []]);
      first.close();
      await session.signIn(0, OUT);
      const tab = await session.open(PLAN, { person: null, online: false });
      expect(placeHere(tab)).toBe(3);
      tab.online = true;
      await session.signIn(0, ANNA);
      await session.pass(5000);
      expect([tab.shown.words, placeHere(tab), place(session), tab.shown.deviceOnly]).toEqual(["Saved", 3, 3, []]);
      allIsWell(session);
    });

    it("a page that the device keeps nothing for: a press says that it could not be opened, and to reload, and then it can", async () => {
      const session = new Session(annasPlan({ owner: null }));
      (await changedByNobody(session, 3)).close();
      session.deviceAt(0).full = true;
      await session.signIn(0, ANNA);
      const tab = await session.open(PLAN);
      await tab.change(moved(5));
      await session.pass(5000);
      session.deviceAt(0).full = false;
      await tab.press("bring-along");
      await session.pass(5000);
      expect([reads(tab), tab.offers, placeHere(tab), place(session)]).toEqual([`Saved | ${NOT_BROUGHT} Reload to continue.`, ["reload"], 5, 5]);
      await tab.press("reload");
      await tab.press("bring-along");
      await session.pass(5000);
      expect([tab.shown.state, placeHere(tab), place(session)]).toEqual(["changed-elsewhere", 3, 5]);
      allIsWell(session);
    });

    it("a tab that brought work along once knows nothing of what somebody makes later, in another tab", async () => {
      const session = new Session(annasPlan({ owner: null }));
      const tab = await changedByNobody(session, 3);
      tab.online = true;
      await session.signIn(0, ANNA);
      await session.pass(5000);
      expect([tab.shown.words, place(session)]).toEqual(["Saved", 3]);
      tab.close();
      await session.signIn(0, OUT);
      (await changedByNobody(session, 6)).close();
      await session.signIn(0, ANNA);
      tab.start();
      await session.settle();
      await session.pass(5000);
      expect([tab.shown.words, placeHere(tab), place(session), tab.shown.deviceOnly]).toEqual(["Saved", 3, 3, [FROM_NOBODY]]);
      allIsWell(session);
    });

    it("the device is full, and then it is not: it is named, a press says that it could not be opened, and later it is", async () => {
      const session = new Session(annasPlan({ owner: null }));
      const tab = await changedByNobody(session, 3);
      tab.online = true;
      session.deviceAt(0).full = true;
      await session.signIn(0, ANNA);
      await session.pass(5000);
      expect([tab.shown.words, tab.shown.deviceOnly, tab.offers, placeHere(tab)]).toEqual(["Saved", [FROM_NOBODY], ["bring-along"], 0]);
      await tab.press("bring-along");
      await session.pass(5000);
      expect([reads(tab), placeHere(tab), tab.offers]).toEqual([`Saved | ${NOT_BROUGHT} Reload to continue.`, 0, ["reload"]]);
      expect(under(session, NOBODY, "room")?.includes("\"positionX\":3")).toBe(true);
      session.deviceAt(0).full = false;
      await tab.press("reload");
      await session.pass(5000);
      expect([tab.shown.words, placeHere(tab), place(session), tab.shown.deviceOnly, under(session, NOBODY, "room")]).toEqual(["Saved", 3, 3, [], null]);
      allIsWell(session);
    });

    it("the larger store takes no version: the work is named, and not taken apart", async () => {
      const session = new Session(annasPlan({ owner: null }));
      const tab = await setAsideByNobody(session);
      tab.online = false;
      await tab.page("offline");
      await tab.change(moved(4));
      await session.pass(5000);
      tab.online = true;
      session.deviceAt(0).refusesAside = true;
      await session.signIn(0, ANNA);
      await session.pass(5000);
      expect([tab.shown.words, tab.shown.deviceOnly, tab.offers, placeHere(tab), place(session)]).toEqual(["Saved", [FROM_NOBODY], ["bring-along"], 9, 9]);
      await tab.press("bring-along");
      expect(reads(tab)).toBe(`Saved | ${NOT_BROUGHT}`);
      session.deviceAt(0).refusesAside = false;
      await tab.press("bring-along");
      // They signed in from its page: it is theirs, and is saved.
      await session.pass(5000);
      expect([tab.shown.words, placeHere(tab), place(session), tab.offers]).toEqual(["Saved", 4, 4, ["restore"]]);
      allIsWell(session);
    });
  });

  describe("versions set aside with nobody signed in", () => {
    it("with nothing unsent beside them they come along, and can be brought back", async () => {
      const session = new Session(annasPlan({ owner: null }));
      const tab = await setAsideByNobody(session);
      session.act({ type: "claim", planId: PLAN, by: "anna" });
      await session.signIn(0, ANNA);
      await session.pass(5000);
      expect([reads(tab), tab.offers, tab.shown.deviceOnly]).toEqual(["Saved | Your version from 12:00 is kept on this device until 23 January.", ["restore"], []]);
      await tab.press("restore");
      expect([tab.shown.state, placeHere(tab)]).toEqual(["changed-elsewhere", 3]);
      allIsWell(session);
    });

    it("two tabs load themselves again together, and both have seen the work before either has moved it: the version is there still, for both", async () => {
      const session = new Session(annasPlan({ owner: null }));
      const tab = await setAsideByNobody(session);
      const other = await session.open(PLAN);
      for (const one of [tab, other]) {
        one.online = false;
        await one.page("offline");
      }
      await tab.change(moved(4));
      await session.pass(3000);
      for (const one of [tab, other]) one.online = true;
      session.answers = false;
      session.wire = [];
      await session.signIn(0, ANNA);
      const loads = session.wire.filter(({ asked }) => asked.what === "load");
      expect(loads.length).toBe(2);
      for (const one of loads) session.arrive(one);
      for (const one of session.wire.filter(({ asked, answer }) => asked.what === "load" && answer !== null)) session.answer(one);
      session.answers = true;
      await session.settle();
      await session.pass(8000);
      for (const one of [tab, other]) expect([one.shown.words, placeHere(one), one.offers]).toEqual(["Saved", 4, ["restore"]]);
      await tab.press("restore");
      await session.pass(5000);
      expect([tab.shown.state, placeHere(tab)]).toEqual(["changed-elsewhere", 3]);
      allIsWell(session);
    });
  });

  describe("somebody signs in while the only copy of the work is in a page of nobody's", () => {
    it("the page goes on as it was, with both answers, and opens for them once the work is with the venue", async () => {
      const session = new Session(annasPlan({ owner: null }));
      const tab = await session.open(PLAN, { person: null });
      session.deviceAt(0).full = true;
      session.act(elsewhere);
      await tab.change(moved(3));
      await session.pass(5000);
      await session.signIn(0, ANNA);
      await session.pass(60_000);
      expect([tab.shown.state, tab.offers, placeHere(tab), tab.reloads]).toEqual(["changed-elsewhere", ["mine", "theirs"], 3, 0]);
      await tab.press("mine");
      await session.pass(5000);
      expect([tab.shown.words, tab.person, tab.reloads, placeHere(tab), place(session)]).toEqual(["Saved", "anna", 1, 3, 3]);
      allIsWell(session);
    });

    it("nothing is in its way: it is saved, and the page opens for them", async () => {
      const session = new Session(annasPlan({ owner: null }));
      const tab = await session.open(PLAN, { person: null });
      session.deviceAt(0).full = true;
      await tab.change(moved(3));
      await session.signIn(0, ANNA);
      await session.pass(10_000);
      expect([tab.shown.words, tab.person, tab.reloads, placeHere(tab), place(session)]).toEqual(["Saved", "anna", 1, 3, 3]);
      allIsWell(session);
    });

    it("they sign out again: it is nobody's page still, and stays when the work is saved", async () => {
      const session = new Session(annasPlan({ owner: null }));
      const tab = await session.open(PLAN, { person: null });
      session.deviceAt(0).full = true;
      session.act(elsewhere);
      await tab.change(moved(3));
      await session.pass(5000);
      await session.signIn(0, ANNA);
      await session.signIn(0, OUT);
      await tab.press("mine");
      await session.pass(5000);
      expect([tab.shown.words, tab.reloads, place(session)]).toEqual(["Saved", 0, 3]);
      allIsWell(session);
    });
  });
}
