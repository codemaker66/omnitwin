import { describe, expect, it } from "vitest";
import { deviceKey, NOBODY, scopeOf } from "../../core/records/scope.js";
import { annasPlan, documentOf, moved, piece, PLAN, planOf, worded } from "../../model/protocol/made-up.js";
import { currentOf, serverWith, VENUE } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { allIsWell, place, placeHere, planAt, reads } from "./at-the-page.js";

// ---------------------------------------------------------------------------
// Row 60, the other half: whose is work that was made here with nobody signed
// in? Nobody can say, on a computer that others use too: not the page that
// somebody signed in from, nor the browser that made the plan. So it is named,
// and stays its maker's: whoever asks for it is given a copy, can always let
// that go again, and saves it only by saying so. Run over the made-up records
// and over the device's real ones.
// ---------------------------------------------------------------------------

const [ANNA, BEN, OUT] = [{ kind: "signed-in", personId: "anna" }, { kind: "signed-in", personId: "ben" }, { kind: "signed-out" }] as const;
const LIST = "[\"Ada\"]";
const SECRET = "the secret of this plan";
const FROM_NOBODY = "This device holds work on this plan from when nobody was signed in";
const WHOSE = "This work was made here with nobody signed in. Nothing is saved until you choose.";
const NOT_BROUGHT = "That work could not be opened here. It is still on this device, and nothing was replaced.";

const under = (session: Session, person: string, name: string): string | null => session.devices[0]?.kept.get(deviceKey(scopeOf(person, VENUE.id, PLAN), "studio", name)) ?? null;
const elsewhere = { type: "colleague-saves", planId: PLAN, document: moved(9)(documentOf(piece(1), piece(2))) } as const;

/** Words that were typed here with nobody signed in, and what takes them out of the plan. */
const WORDS_GONE = [
  ["a name was erased, and a colleague has written over it", { label: "The table of Mary Smith" }, [{ type: "erasure", planId: PLAN, name: "Mary Smith" }, { type: "older-route-writes", planId: PLAN, movesRevision: true, label: "Top table" }]],
  ["a name was erased, and a colleague took its piece away", { label: "The table of Mary Smith" }, [{ type: "erasure", planId: PLAN, name: "Mary Smith" }, { type: "colleague-saves", planId: PLAN, document: documentOf(piece(2)) }]],
  ["the notes' day came", { notes: "Mary Smith: nut allergy" }, [{ type: "retention-pass", planId: PLAN }]],
] as const;

/** Changed with nobody signed in and no connection, so that only this device has it. */
async function changedByNobody(session: Session, x: number): Promise<Tab> {
  const tab = await session.open(PLAN, { person: null });
  tab.online = false;
  await tab.page("offline");
  await tab.change(moved(x));
  await session.pass(5000);
  // It is their own work, and nobody else's: there is nothing to name to them.
  expect([tab.shown.words, tab.shown.deviceOnly]).toEqual(["Offline: kept on this device", []]);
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
    it("they open nobody's work while a second tab still opens the plan: the older version that reaches it then is not said to be the plan", async () => {
      const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null })]));
      (await changedByNobody(session, 9)).close();
      await session.signIn(0, ANNA);
      const first = await session.open(PLAN);
      await first.change(moved(3));
      await session.pass(5000);
      // The second tab's question reaches the platform now, and the answer is long on its way.
      session.answers = false;
      const second = await session.open(PLAN);
      const its = (tab: Tab): Session["wire"] => session.wire.filter((one) => one.tab === tab && !one.alone);
      its(second).forEach((load) => { session.arrive(load); });
      await first.change(moved(4));
      await session.pass(1500);
      its(first).forEach((save) => { session.arrive(save); });
      its(first).forEach((save) => { session.answer(save); });
      await session.settle();
      expect([place(session), first.shown.words]).toEqual([4, "Saved"]);
      await first.press("bring-along");
      its(second).forEach((load) => { session.answer(load); });
      await session.settle();
      // It is asked for once more, for this device had saved a later one.
      expect(its(second).map(({ asked }) => asked.what)).toEqual(["load"]);
      session.answers = true;
      await session.settle();
      expect(second.offers).toEqual(["mine", "theirs"]);
      await second.press("theirs");
      await session.pass(1000);
      expect([second.shown.words, placeHere(second)]).toEqual(["Saved", 4]);
      allIsWell(session);
    });

    it("somebody else signs in and looks at the plan: they are told of it, see none of it, and nothing of it is saved in their name", async () => {
      const session = new Session(annasPlan({ owner: null }));
      const theirs = await changedByNobody(session, 3);
      await theirs.types("list", LIST);
      theirs.close();
      await session.signIn(0, BEN);
      const his = await session.open(PLAN);
      await session.pass(60_000);
      expect([his.shown.words, his.shown.detail, his.shown.deviceOnly, his.offers, placeHere(his), his.plan?.store.read("list")]).toEqual(["Saved", "Not in an account: kept until Sunday 12:00.", [FROM_NOBODY], ["bring-along"], 0, null]);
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

    it("whoever made it presses Open that work: a copy is on their screen, nothing of it is saved before they choose, and the rest can be opened once it is", async () => {
      const session = new Session(annasPlan({ owner: null }));
      const made = await changedByNobody(session, 3);
      await made.types("list", LIST);
      made.close();
      await session.signIn(0, ANNA);
      const tab = await session.open(PLAN);
      await tab.press("bring-along");
      await session.pass(60_000);
      const asked = `Not saved: kept on this device | ${WHOSE}`;
      expect([reads(tab), tab.offers, placeHere(tab), tab.plan?.store.read("list"), place(session), tab.shown.deviceOnly]).toEqual([asked, ["mine", "theirs"], 3, null, 0, []]);
      const made3 = under(session, NOBODY, "room");
      expect([made3?.includes("\"positionX\":3"), under(session, NOBODY, "list")]).toEqual([true, LIST]);
      await tab.change(moved(4));
      await tab.reopen();
      await session.pass(60_000);
      expect([reads(tab), tab.offers, placeHere(tab), place(session)]).toEqual([asked, ["mine", "theirs"], 4, 0]);
      await tab.press("mine");
      await session.pass(5000);
      // What was made beside it is named now, and comes when they ask for that too.
      expect([tab.shown.words, place(session), tab.shown.deviceOnly, tab.offers, under(session, NOBODY, "room")]).toEqual(["Saved", 4, [FROM_NOBODY], ["restore", "bring-along"], made3]);
      allIsWell(session);
      await tab.press("bring-along");
      await session.pass(5000);
      expect([tab.shown.words, placeHere(tab), tab.plan?.store.read("list"), tab.shown.deviceOnly, tab.offers]).toEqual(["Saved", 4, LIST, ["Guest names stay on this device"], ["restore"]]);
      expect([under(session, NOBODY, "room"), under(session, NOBODY, "list")]).toEqual([made3, LIST]);
      allIsWell(session);
    });

    it("the plan was changed elsewhere since: they are told that, as for any work of this device's", async () => {
      const session = new Session(annasPlan({ owner: null }));
      (await changedByNobody(session, 3)).close();
      await session.signIn(0, ANNA);
      const tab = await session.open(PLAN);
      session.act(elsewhere);
      await tab.press("bring-along");
      expect([tab.shown.words, tab.shown.detail, tab.offers, placeHere(tab)]).toEqual(["Changed elsewhere", "This plan was changed today at 12:00. This work was made here with nobody signed in. Nothing is saved until you choose.", ["mine", "theirs"], 3]);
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

    it("Keep mine was saved with no answer, and a colleague has saved since: the next page learns it, and names the rest", async () => {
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
      expect([tab.shown.words, placeHere(tab), place(session), tab.shown.deviceOnly]).toEqual(["Saved", 9, 9, [FROM_NOBODY]]);
      await tab.press("bring-along");
      expect([placeHere(tab), tab.shown.deviceOnly, tab.plan?.store.read("list")]).toEqual([9, ["Guest names stay on this device"], LIST]);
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

    it("they let it go, and later keep a change of their own over a colleague's: that is saved, and of what lies beside the work they are not told either", async () => {
      const session = new Session(annasPlan({ owner: null }));
      const made = await changedByNobody(session, 3);
      await made.types("list", LIST);
      made.close();
      await session.signIn(0, BEN);
      const tab = await session.open(PLAN);
      await tab.press("bring-along");
      await tab.press("theirs");
      session.act(elsewhere);
      await tab.change(moved(5));
      await session.pass(5000);
      expect(tab.offers).toEqual(["mine", "theirs"]);
      await tab.press("mine");
      await session.pass(5000);
      for (const again of [false, true]) {
        if (again) await tab.reopen();
        expect([again, tab.shown.words, place(session), tab.shown.deviceOnly, tab.offers]).toEqual([again, "Saved", 5, [], ["restore"]]);
      }
      allIsWell(session);
    });

    it("they have work of their own that is not saved yet: they are told of the other, and can open it once theirs is with the venue", async () => {
      const session = new Session(annasPlan({ owner: null }));
      (await changedByNobody(session, 3)).close();
      await session.signIn(0, BEN);
      const tab = await session.open(PLAN);
      tab.online = false;
      await tab.page("offline");
      await tab.change(moved(5));
      await session.pass(5000);
      expect([tab.shown.words, tab.shown.deviceOnly, tab.offers]).toEqual(["Offline: kept on this device", [FROM_NOBODY], ["retry"]]);
      tab.online = true;
      await tab.page("online");
      await session.pass(5000);
      expect([tab.shown.words, place(session), tab.shown.deviceOnly, tab.offers]).toEqual(["Saved", 5, [FROM_NOBODY], ["bring-along"]]);
      allIsWell(session);
    });

    it("they change the plan in a second window in the moment they press Open that work in the first: nothing takes the place of that change", async () => {
      const session = new Session(annasPlan({ owner: null }));
      (await changedByNobody(session, 3)).close();
      await session.signIn(0, BEN);
      const [first, second] = [await session.open(PLAN), await session.open(PLAN)];
      expect(first.offers).toEqual(["bring-along"]);
      second.online = false;
      first.online = false;
      const changing = second.change(moved(5));
      await first.press("bring-along");
      await changing;
      expect([placeHere(first), placeHere(second), first.shown.detail]).toEqual([5, 5, `${NOT_BROUGHT} Not in an account: kept until Sunday 12:00.`]);
      for (const tab of [first, second]) {
        tab.online = true;
        await tab.page("online");
      }
      await session.pass(65_000);
      expect([first.shown.words, second.shown.words, place(session)]).toEqual(["Saved", "Saved", 5]);
      allIsWell(session);
    });

    it("both have a guest list, and there is nothing else: theirs stays, and they are told of nothing that they could not be given", async () => {
      const session = new Session(annasPlan({ owner: null }));
      const made = await session.open(PLAN, { person: null });
      await made.types("list", LIST);
      made.close();
      await session.signIn(0, BEN);
      const tab = await session.open(PLAN);
      expect([tab.shown.deviceOnly, tab.offers]).toEqual([[FROM_NOBODY], ["bring-along"]]);
      await tab.types("list", "[\"Grace\"]");
      await tab.reopen();
      expect([tab.shown.words, tab.shown.deviceOnly, tab.offers, tab.plan?.store.read("list")]).toEqual(["Saved", ["Guest names stay on this device"], [], "[\"Grace\"]"]);
      expect(under(session, NOBODY, "list")).toBe(LIST);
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

    it("they say that words in it stay, and words are taken out of the plan again before that is saved: those may be the same person's, so they are asked once more, and then no more", async () => {
      const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null })]));
      const tab = await session.open(PLAN, { person: null });
      session.answers = false;
      await tab.change(worded(1, { label: "The table of Mary Smith" }));
      await session.pass(1500);
      // It was sent, and nobody can say here whether it came: her name may have been taken out of it since.
      for (const save of [...session.wire]) session.lose(save, "failed");
      tab.close();
      session.answers = true;
      await session.signIn(0, BEN);
      session.act({ type: "erasure", planId: PLAN, name: "Mary Smith" });
      tab.start();
      await session.settle();
      await tab.press("bring-along");
      expect(tab.offers).toEqual(["words-stay", "words-go"]);
      tab.online = false;
      await tab.page("offline");
      await tab.press("words-stay");
      expect([tab.shown.words, tab.offers]).toEqual(["Not saved: kept on this device", ["mine", "theirs"]]);
      session.act({ type: "erasure", planId: PLAN, name: "Somebody Else" });
      tab.online = true;
      await tab.page("online");
      await session.pass(61_000);
      await tab.press("reload");
      expect(tab.offers).toEqual(["words-stay", "words-go"]);
      await tab.press("words-stay");
      expect(tab.offers).toEqual(["mine", "theirs"]);
      // Nothing more has gone since: a page that opens afresh asks no third time.
      tab.close();
      tab.start();
      await session.settle();
      expect(tab.offers).toEqual(["mine", "theirs"]);
      await tab.press("mine");
      await session.pass(5000);
      expect([tab.shown.words, tab.offers, currentOf(planAt(session)).document.room.pieces[0]?.label]).toEqual(["Saved", ["restore"], "The table of Mary Smith"]);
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

    it("they press Sign in as the page asks them to, and come back signed in: whoever that is has pressed for a plan, and not for this work", async () => {
      const session = new Session(annasPlan({ owner: null }));
      const tab = await changedByNobody(session, 3);
      await tab.types("list", LIST);
      session.act({ type: "claim", planId: PLAN, by: "anna" });
      tab.online = true;
      await tab.page("online");
      await session.pass(5000);
      expect([tab.shown.state, tab.offers.includes("sign-in")]).toEqual(["not-saved", true]);
      await tab.press("sign-in");
      tab.close();
      await session.signIn(0, ANNA);
      tab.start();
      await session.settle();
      await session.pass(60_000);
      expect([tab.shown.words, tab.shown.deviceOnly, placeHere(tab), place(session), tab.plan?.store.read("list")]).toEqual(["Saved", [FROM_NOBODY], 0, 0, null]);
      allIsWell(session);
    });

    it("a page of nobody's is left in the background, and somebody signs in in another tab: nothing of it is saved in their name", async () => {
      const session = new Session(annasPlan({ owner: null }));
      const tab = await changedByNobody(session, 3);
      await tab.types("list", LIST);
      await tab.page("hidden");
      tab.online = true;
      await session.signIn(0, BEN);
      await session.pass(60_000);
      expect([tab.person, tab.shown.words, tab.shown.deviceOnly, placeHere(tab), place(session), tab.plan?.store.read("list")]).toEqual(["ben", "Saved", [FROM_NOBODY], 0, 0, null]);
      expect([under(session, NOBODY, "room")?.includes("\"positionX\":3"), under(session, NOBODY, "list")]).toEqual([true, LIST]);
      allIsWell(session);
    });

    it("the sign-in library cannot say who is here until the page is open: the work that it opened on is named, and not saved", async () => {
      const session = new Session(annasPlan({ owner: null }));
      (await changedByNobody(session, 3)).close();
      session.signIns.set(0, { kind: "loading" });
      const tab = await session.open(PLAN, { online: false });
      await session.pass(12_000);
      expect([tab.person, placeHere(tab)]).toEqual(["anonymous", 3]);
      tab.online = true;
      await session.signIn(0, BEN);
      await session.pass(60_000);
      expect([tab.person, tab.shown.words, tab.shown.deviceOnly, placeHere(tab), place(session)]).toEqual(["ben", "Saved", [FROM_NOBODY], 0, 0]);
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

    it("they let it go once, and sign in again from the page that shows it: they have answered for it, and are not told again until it has changed", async () => {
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
      await session.signIn(0, ANNA);
      await session.pass(5000);
      expect([placeHere(tab), tab.shown.deviceOnly]).toEqual([0, []]);
      tab.close();
      await session.signIn(0, OUT);
      (await changedByNobody(session, 4)).close();
      await session.signIn(0, ANNA);
      const again = await session.open(PLAN);
      // Their maker's own page had sent what they made first.
      expect([placeHere(again), place(session), again.shown.deviceOnly]).toEqual([3, 3, [FROM_NOBODY]]);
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
      expect([reads(tab), tab.offers, placeHere(tab), place(session)]).toEqual([`Saved | ${NOT_BROUGHT} Not in an account: kept until Sunday 12:00. Reload to continue.`, ["reload"], 5, 5]);
      await tab.press("reload");
      await tab.press("bring-along");
      await session.pass(5000);
      expect([tab.shown.state, placeHere(tab), place(session)]).toEqual(["changed-elsewhere", 3, 5]);
      allIsWell(session);
    });

    it("they kept an earlier visitor's work: a later visitor's guest list is not theirs by that, and stays that visitor's when they ask to see it", async () => {
      const session = new Session(annasPlan({ owner: null }));
      (await changedByNobody(session, 3)).close();
      await session.signIn(0, BEN);
      const tab = await session.open(PLAN);
      await tab.press("bring-along");
      await tab.press("mine");
      await session.pass(5000);
      expect([tab.shown.words, place(session)]).toEqual(["Saved", 3]);
      tab.close();
      await session.signIn(0, OUT);
      const second = await session.open(PLAN);
      await second.types("list", LIST);
      await session.pass(5000);
      second.close();
      await session.signIn(0, BEN);
      const later = await session.open(PLAN);
      await session.pass(60_000);
      expect([later.shown.words, later.plan?.store.read("list"), later.shown.deviceOnly]).toEqual(["Saved", null, [FROM_NOBODY]]);
      await later.press("bring-along");
      expect([later.plan?.store.read("list"), under(session, NOBODY, "list")]).toEqual([LIST, LIST]);
      allIsWell(session);
    });

    it("Keep mine never arrived, and they put the room back by hand: whoever made the work has it still", async () => {
      const session = new Session(annasPlan({ owner: null }));
      (await changedByNobody(session, 3)).close();
      await session.signIn(0, BEN);
      const tab = await session.open(PLAN);
      await tab.press("bring-along");
      tab.online = false;
      await tab.page("offline");
      await tab.press("mine");
      tab.close();
      session.wire = [];
      tab.online = true;
      tab.start();
      await session.settle();
      await tab.change(moved(0));
      await session.pass(5000);
      for (let loaded = 0; loaded < 2; loaded += 1) await tab.reopen();
      expect([tab.shown.words, place(session)]).toEqual(["Saved", 0]);
      tab.close();
      await session.signIn(0, OUT);
      const maker = await session.open(PLAN);
      await session.pass(5000);
      expect([placeHere(maker), place(session), maker.shown.state, maker.offers]).toEqual([3, 0, "changed-elsewhere", ["mine", "theirs"]]);
      allIsWell(session);
    });

    it("they let it go, and look once more with Restore: it is asked about still, and not saved by that", async () => {
      const session = new Session(annasPlan({ owner: null }));
      const made = await changedByNobody(session, 3);
      await made.types("list", LIST);
      made.close();
      await session.signIn(0, BEN);
      const tab = await session.open(PLAN);
      await tab.press("bring-along");
      await tab.press("theirs");
      await session.pass(5000);
      // It was never theirs, and is not called so.
      expect([reads(tab), tab.shown.actions]).toEqual(["Saved | Not in an account: kept until Sunday 12:00. Work made here with nobody signed in, set aside at 12:00, is kept on this device until 23 January.", [{ id: "restore", label: "Restore that work" }]]);
      await tab.press("restore");
      await session.pass(60_000);
      expect([reads(tab), tab.offers, placeHere(tab), place(session)]).toEqual([`Not saved: kept on this device | ${WHOSE}`, ["mine", "theirs"], 3, 0]);
      await tab.press("mine");
      await session.pass(5000);
      // Kept after all: what was made beside it is offered now.
      expect([tab.shown.words, place(session), tab.shown.deviceOnly]).toEqual(["Saved", 3, [FROM_NOBODY]]);
      allIsWell(session);
    });

    it("they let it go, a name is erased from the plan, and they look once more with Restore: nobody has changed the plan, and the page does not say so", async () => {
      const session = new Session(serverWith([planOf(documentOf(piece(1, { label: "The table of Mary Smith" }), piece(2)), { owner: null })]));
      (await changedByNobody(session, 3)).close();
      await session.signIn(0, ANNA);
      const hers = await session.open(PLAN);
      await session.pass(5000);
      await hers.press("bring-along");
      await session.pass(5000);
      await hers.press("theirs");
      await session.pass(5000);
      session.act({ type: "erasure", planId: PLAN, name: "Mary Smith" });
      await session.pass(61_000);
      await hers.press("reload");
      await session.pass(5000);
      await hers.press("restore");
      await session.pass(5000);
      expect([hers.shown.words, hers.shown.detail, hers.offers, placeHere(hers)]).toEqual(["Not saved: kept on this device", WHOSE, ["mine", "theirs"], 3]);
      await hers.press("mine");
      await session.pass(5000);
      expect([hers.shown.words, place(session), JSON.stringify(currentOf(planAt(session))).includes("Mary Smith")]).toEqual(["Saved", 3, false]);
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
      expect([reads(tab), placeHere(tab), tab.offers]).toEqual([`Saved | ${NOT_BROUGHT} Not in an account: kept until Sunday 12:00. Reload to continue.`, 0, ["reload"]]);
      expect(under(session, NOBODY, "room")?.includes("\"positionX\":3")).toBe(true);
      session.deviceAt(0).full = false;
      await tab.press("reload");
      await tab.press("bring-along");
      await session.pass(5000);
      expect([reads(tab), placeHere(tab), place(session)]).toEqual([`Not saved: kept on this device | ${WHOSE}`, 3, 0]);
      allIsWell(session);
    });

    it("the browser's larger store takes nothing: they can let the work go all the same, and it is named to them again", async () => {
      const session = new Session(annasPlan({ owner: null }));
      (await changedByNobody(session, 3)).close();
      session.deviceAt(0).refusesAside = true;
      await session.signIn(0, BEN);
      const tab = await session.open(PLAN);
      await tab.press("bring-along");
      expect([placeHere(tab), tab.offers]).toEqual([3, ["mine", "theirs"]]);
      await tab.press("theirs");
      await session.pass(5000);
      expect([tab.shown.words, placeHere(tab), place(session), tab.shown.deviceOnly, tab.offers]).toEqual(["Saved", 0, 0, [FROM_NOBODY], ["bring-along"]]);
      // Something of their own is in it: that is in no other place, and is not thrown away.
      await tab.press("bring-along");
      await tab.change(moved(4));
      await tab.press("theirs");
      expect([placeHere(tab), tab.shown.detail]).toEqual([4, `Your version could not be kept on this device, so nothing was replaced. ${WHOSE}`]);
      allIsWell(session);
    });

    it("ten versions are set aside here already: they can let the work go all the same", async () => {
      const session = new Session(annasPlan({ owner: null }));
      (await changedByNobody(session, 3)).close();
      await session.signIn(0, BEN);
      const tab = await session.open(PLAN);
      for (let n = 0; n < 10; n += 1) {
        session.act({ type: "colleague-saves", planId: PLAN, document: moved(20 + n)(documentOf(piece(1), piece(2))) });
        await tab.change(moved(40 + n));
        await session.pass(5000);
        await tab.press("theirs");
        await session.pass(5000);
      }
      expect([tab.shown.words, placeHere(tab)]).toEqual(["Saved", 29]);
      await tab.press("bring-along");
      expect(placeHere(tab)).toBe(3);
      await tab.press("theirs");
      await session.pass(5000);
      expect([tab.shown.words, placeHere(tab), place(session), tab.shown.deviceOnly]).toEqual(["Saved", 29, 29, [FROM_NOBODY]]);
      allIsWell(session);
    });

    it("saving is closed: the page says whose work it opened, and lets it go again", async () => {
      const session = new Session(annasPlan({ owner: null }));
      (await changedByNobody(session, 3)).close();
      session.act({ type: "switches", switches: { saveRoute: "closed", adoption: "open", newPlans: "open" } });
      await session.signIn(0, BEN);
      const tab = await session.open(PLAN);
      await tab.press("bring-along");
      await tab.reopen();
      await session.pass(60_000);
      expect([placeHere(tab), tab.offers, tab.shown.detail]).toEqual([3, ["theirs"], "This work was made here with nobody signed in. Changes stay on this device"]);
      await tab.press("theirs");
      await session.pass(5000);
      expect([placeHere(tab), tab.offers.includes("theirs"), place(session)]).toEqual([0, false, 0]);
      allIsWell(session);
    });

    it("their plan is with the venue: the page says whose work it opened, and shows the sent plan again", async () => {
      const session = new Session(annasPlan({ owner: null }));
      (await changedByNobody(session, 3)).close();
      session.act({ type: "claim", planId: PLAN, by: "ben" });
      session.act({ type: "review", planId: PLAN, status: "submitted" });
      await session.signIn(0, BEN);
      const tab = await session.open(PLAN);
      await tab.press("bring-along");
      expect([placeHere(tab), tab.offers.includes("show-sent-plan")]).toEqual([3, true]);
      expect(tab.shown.detail).toContain("This work was made here with nobody signed in.");
      expect(tab.shown.detail).not.toContain("Your changes");
      await tab.press("show-sent-plan");
      await session.pass(5000);
      expect([placeHere(tab), place(session)]).toEqual([0, 0]);
      allIsWell(session);
    });

    it("the larger store takes no version: the work opens, and the versions beside it stay named until they can come", async () => {
      const session = new Session(annasPlan({ owner: null }));
      const tab = await setAsideByNobody(session);
      tab.online = false;
      await tab.page("offline");
      await tab.change(moved(4));
      await session.pass(5000);
      tab.online = true;
      await session.signIn(0, ANNA);
      await tab.press("bring-along");
      await tab.press("mine");
      await session.pass(5000);
      session.deviceAt(0).refusesAside = true;
      expect([tab.shown.words, tab.shown.deviceOnly, tab.offers, place(session)]).toEqual(["Saved", [FROM_NOBODY], ["restore", "bring-along"], 4]);
      await tab.press("bring-along");
      expect(tab.shown.detail).toContain(NOT_BROUGHT);
      session.deviceAt(0).refusesAside = false;
      await tab.press("bring-along");
      await session.pass(5000);
      expect([tab.shown.words, placeHere(tab), tab.shown.deviceOnly, tab.offers]).toEqual(["Saved", 4, [], ["restore"]]);
      allIsWell(session);
    });

    it.each(WORDS_GONE)("%s, once somebody else had kept that work: from whoever made it the words do not come back without a question", async (_what, words, acts) => {
      const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null, secret: SECRET })], { staff: ["ben"] }));
      session.deviceAt(0).secrets.set(PLAN, SECRET);
      const made = await session.open(PLAN, { person: null });
      made.online = false;
      await made.page("offline");
      await made.change(worded(1, words));
      await session.pass(5000);
      made.close();
      await session.signIn(0, BEN);
      const his = await session.open(PLAN);
      await his.press("bring-along");
      await his.change(moved(4, 2));
      await his.press("mine");
      await session.pass(5000);
      const stored = (): boolean => JSON.stringify(currentOf(planAt(session)).document).includes("Mary Smith");
      expect([his.shown.words, stored()]).toEqual(["Saved", true]);
      his.close();
      for (const act of acts) session.act(act);
      await session.signIn(0, OUT);
      const back = await session.open(PLAN, { person: null });
      await session.pass(5000);
      await back.press("mine");
      await session.pass(60_000);
      expect([back.offers.includes("words-stay"), back.offers.includes("words-go"), stored()]).toEqual([true, true, false]);
      await back.press("words-go");
      await session.pass(5000);
      if (back.offers.includes("mine")) await back.press("mine");
      await session.pass(5000);
      expect([back.shown.words, stored()]).toEqual(["Saved", false]);
      allIsWell(session);
    });

    it.each(WORDS_GONE)("%s, after a save of nobody's that was stored and never answered: the words do not go back without a question", async (_what, words, acts) => {
      const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null, secret: SECRET })]));
      session.deviceAt(0).secrets.set(PLAN, SECRET);
      const made = await session.open(PLAN, { person: null });
      session.answers = false;
      await made.change(worded(1, words));
      await session.pass(5000);
      for (const one of session.wire.filter(({ asked }) => asked.what === "save")) session.arrive(one);
      made.close();
      session.wire = [];
      session.answers = true;
      for (const act of acts) session.act(act);
      await session.signIn(0, BEN);
      const tab = await session.open(PLAN);
      await tab.press("bring-along");
      await tab.press("mine");
      await session.pass(60_000);
      const stored = (): string => JSON.stringify(currentOf(planAt(session)).document);
      expect([tab.offers.includes("words-stay"), tab.offers.includes("words-go"), stored().includes("Mary Smith")]).toEqual([true, true, false]);
      await tab.press("words-go");
      await session.pass(5000);
      if (tab.offers.includes("mine")) await tab.press("mine");
      await session.pass(5000);
      expect([tab.shown.words, stored().includes("Mary Smith")]).toEqual(["Saved", false]);
      allIsWell(session);
    });
  });

  describe("versions set aside with nobody signed in", () => {
    it("with nothing unsent beside them: they are named, a copy comes, and what is brought back is asked about", async () => {
      const session = new Session(annasPlan({ owner: null }));
      const tab = await setAsideByNobody(session);
      session.act({ type: "claim", planId: PLAN, by: "anna" });
      await session.signIn(0, ANNA);
      await session.pass(5000);
      expect([reads(tab), tab.offers, tab.shown.deviceOnly]).toEqual(["Saved", ["bring-along"], [FROM_NOBODY]]);
      await tab.press("bring-along");
      expect([reads(tab), tab.offers, tab.shown.deviceOnly]).toEqual(["Saved | Work made here with nobody signed in, set aside at 12:00, is kept on this device until 23 January.", ["restore"], []]);
      await tab.press("restore");
      await session.pass(60_000);
      expect([tab.shown.state, tab.offers, placeHere(tab), place(session)]).toEqual(["changed-elsewhere", ["mine", "theirs"], 3, 9]);
      allIsWell(session);
    });

    it.each([
      ["a name was erased", { label: "The table of Mary Smith" }, { type: "erasure", planId: PLAN, name: "Mary Smith" }],
      ["the notes' day came", { notes: "Mary Smith: nut allergy" }, { type: "retention-pass", planId: PLAN }],
    ] as const)("words have gone from the plan since (%s), and no page of nobody's has heard of it: they are not in what comes", async (_what, said, goes) => {
      const session = new Session(serverWith([planOf(documentOf(piece(1, said), piece(2)), { owner: null, secret: SECRET })], { staff: ["ben"] }));
      session.deviceAt(0).secrets.set(PLAN, SECRET);
      const tab = await session.open(PLAN, { person: null });
      session.act({ type: "colleague-saves", planId: PLAN, document: moved(9)(documentOf(piece(1, said), piece(2))) });
      await tab.change(moved(3));
      await session.pass(5000);
      await tab.press("theirs");
      await session.pass(5000);
      tab.close();
      session.act(goes);
      await session.signIn(0, BEN);
      const his = await session.open(PLAN);
      await his.press("bring-along");
      expect(his.offers).toEqual(["to-account", "restore"]);
      const versions = [...session.deviceAt(0).large.entries()].filter(([key]) => key.startsWith(deviceKey(scopeOf("ben", VENUE.id, PLAN), "bridge", "aside/")));
      expect([versions.length, JSON.stringify(versions).includes("Mary Smith")]).toEqual([1, false]);
      await his.press("restore");
      await his.press("mine");
      await session.pass(5000);
      expect([his.shown.words, place(session), JSON.stringify(currentOf(planAt(session)).document).includes("Mary Smith")]).toEqual(["Saved", 3, false]);
      allIsWell(session);
    });

    it("somebody kept one of them, and a name in it is erased later: whoever made it is asked before the name goes back", async () => {
      const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null, secret: SECRET })], { staff: ["ben"] }));
      session.deviceAt(0).secrets.set(PLAN, SECRET);
      const tab = await session.open(PLAN, { person: null });
      session.act(elsewhere);
      await tab.change(worded(1, { label: "The table of Mary Smith" }));
      await session.pass(5000);
      await tab.press("theirs");
      await session.pass(5000);
      tab.close();
      await session.signIn(0, BEN);
      const his = await session.open(PLAN);
      await his.press("bring-along");
      await his.press("restore");
      await his.press("mine");
      await session.pass(5000);
      const stored = (): boolean => JSON.stringify(currentOf(planAt(session)).document).includes("Mary Smith");
      expect([his.shown.words, stored()]).toEqual(["Saved", true]);
      his.close();
      session.act({ type: "erasure", planId: PLAN, name: "Mary Smith" });
      session.act({ type: "colleague-saves", planId: PLAN, document: documentOf(piece(2)) });
      await session.signIn(0, OUT);
      const back = await session.open(PLAN, { person: null });
      await session.pass(5000);
      await back.press("restore");
      if (back.offers.includes("mine")) await back.press("mine");
      await session.pass(60_000);
      expect([back.offers.includes("words-stay"), stored()]).toEqual([true, false]);
      allIsWell(session);
    });

    it("another version is set aside there later: that one comes as well, and the one that came before stays as it is by now", async () => {
      const session = new Session(annasPlan({ owner: null }));
      const tab = await setAsideByNobody(session);
      const mine = (): readonly (readonly [string, string])[] => [...session.deviceAt(0).large.entries()].filter(([key]) => key.startsWith(deviceKey(scopeOf("anna", VENUE.id, PLAN), "bridge", "aside/")));
      await session.signIn(0, ANNA);
      await tab.press("bring-along");
      const [first] = mine();
      expect(first).toBeDefined();
      await session.signIn(0, OUT);
      await tab.change(moved(6));
      session.act({ type: "colleague-saves", planId: PLAN, document: moved(8)(documentOf(piece(1), piece(2))) });
      await session.pass(5000);
      await tab.press("theirs");
      await session.pass(5000);
      await session.signIn(0, ANNA);
      expect([tab.shown.deviceOnly, tab.offers]).toEqual([[FROM_NOBODY], ["restore", "bring-along"]]);
      await tab.press("bring-along");
      expect([mine().length, mine().some(([key, text]) => key === first?.[0] && text === first[1]), tab.shown.deviceOnly]).toEqual([2, true, []]);
      allIsWell(session);
    });

    it("two tabs load themselves again together: both name it, and one press opens it in both", async () => {
      const session = new Session(annasPlan({ owner: null }));
      const tab = await setAsideByNobody(session);
      const other = await session.open(PLAN);
      await session.signIn(0, ANNA);
      await session.pass(5000);
      for (const one of [tab, other]) expect([one.shown.words, one.offers]).toEqual(["Saved", ["bring-along"]]);
      await other.press("bring-along");
      await session.pass(60_000);
      for (const one of [tab, other]) expect([one.shown.words, placeHere(one), one.offers, one.shown.deviceOnly]).toEqual(["Saved", 9, ["restore"], []]);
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
