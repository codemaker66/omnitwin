import type { PlanBrief } from "@omnitwin/types/plan-brief";
import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { describe, expect, it } from "vitest";
import { deviceKey, scopeOf } from "../../core/records/scope.js";
import { wrongIn } from "../../model/protocol/account.js";
import { activity, briefOf, documentOf, moved, piece, PLAN, planOf, said, worded } from "../../model/protocol/made-up.js";
import { serverWith, VENUE, type ServerState } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { NOTICE_WORDS } from "../../core/protocol/words.js";
import { allIsWell, place, placeHere, reads, revision, standing } from "./at-the-page.js";

// ---------------------------------------------------------------------------
// What the event is (contract 1.6): its name, its day, how many come and what
// happens at it travel with the plan, like its tables. Whoever has only the
// plan's link is not given them; what they say of the event themselves stays on
// their device, and the page says so. Run over the made-up records and over the
// device's real ones.
// ---------------------------------------------------------------------------

const ANNA = { kind: "signed-in", personId: "anna" } as const;
const HERE = " stay on this device";
export const STAYS = `Event details${HERE}`;
const DINNER = briefOf({ title: "Mary Smith's dinner", date: "2027-04-17", guests: "96", schedule: [activity(1, { use: "Dinner" })] });
const LAID = documentOf(piece(1), piece(2));
export const WITH_EVENT: PlanSentDocumentV1 = { ...LAID, brief: DINNER };

/** What stays on this device, each kind that the page's one sentence names in a line of its own. The real records have a remark besides. */
export const staysHere = (tab: Tab): readonly string[] =>
  tab.shown.deviceOnly.flatMap((line) => (line.endsWith(HERE) ? line.slice(0, -HERE.length).split(/, | and /u).map((kind) => `${kind.charAt(0).toUpperCase()}${kind.slice(1)}${HERE}`) : [line])).filter((line) => line !== `Event notes${HERE}`);
export const eventThere = (session: Session): PlanBrief | null => standing(session).brief;
export const eventHere = (tab: Tab): PlanBrief | null => (JSON.parse(tab.plan?.store.read("room") ?? "null") as PlanSentDocumentV1 | null)?.brief ?? null;
const titles = (session: Session, ...tabs: readonly Tab[]): readonly (string | undefined)[] => [eventThere(session)?.title, ...tabs.map((tab) => eventHere(tab)?.title)];
const colleague = (session: Session, change: (document: PlanSentDocumentV1) => PlanSentDocumentV1): void => { session.act({ type: "colleague-saves", planId: PLAN, document: change(standing(session)) }); };
async function goesOffline(tab: Tab): Promise<void> {
  tab.online = false;
  await tab.page("offline");
}
async function comesBack(tab: Tab): Promise<void> {
  tab.online = true;
  await tab.page("online");
}

const annas = (document: PlanSentDocumentV1 = WITH_EVENT): ServerState => serverWith([planOf(document)]);
/** A plan of nobody's, which Anna, one of the venue's people, first opened by its link. */
const byLink = (document: PlanSentDocumentV1 = WITH_EVENT): ServerState => serverWith([planOf(document, { owner: null, secret: "a secret of another browser" })], { staff: ["anna"] });

export function eventDetails(): void {
  describe("what the event is, for whoever may see it", () => {
    it("its name, day, guests and running order are saved with the plan, and are there on another computer", async () => {
      const session = new Session(annas(LAID));
      const tab = await session.open(PLAN);
      await tab.change(said({ title: "Mary Smith's dinner", date: "2027-04-17", guests: "96", schedule: [activity(1, { use: "Dinner" })] }));
      expect(tab.shown.words).toBe("Saving");
      await session.pass(5000);
      expect([reads(tab), staysHere(tab), eventThere(session), revision(session)]).toEqual(["Saved", [], DINNER, 2]);
      const other = await session.open(PLAN, { device: 1 });
      expect([reads(other), eventHere(other), staysHere(other)]).toEqual(["Saved", DINNER, []]);
      allIsWell(session);
    });

    it("said with no connection, it is unsent work like any other: it is told, stays when the page closes, and goes when the connection is back", async () => {
      const session = new Session(annas());
      const tab = await session.open(PLAN);
      await goesOffline(tab);
      await tab.change(said({ guests: "104" }));
      await session.pass(3000);
      expect([tab.shown.words, eventThere(session)?.guests]).toEqual(["Offline: kept on this device", "96"]);
      tab.close();
      tab.online = true;
      tab.start();
      await session.settle();
      await session.pass(5000);
      expect([tab.shown.words, eventThere(session)?.guests, eventHere(tab)?.guests, revision(session)]).toEqual(["Saved", "104", "104", 2]);
      allIsWell(session);
    });

    it("put back to what it was, it leaves nothing to save", async () => {
      const session = new Session(annas());
      const tab = await session.open(PLAN);
      await goesOffline(tab);
      await tab.change(said({ guests: "104" }));
      await tab.change(said({ guests: "96" }));
      await comesBack(tab);
      await session.pass(5000);
      expect([reads(tab), revision(session), session.sent("save").length]).toEqual(["Saved", 1, 0]);
      allIsWell(session);
    });

    it.each([["mine", "104", "96"], ["theirs", "120", "104"]] as const)("a colleague has said something else of it: the person is asked, chooses %s, and the other is kept", async (choice, chosen, kept) => {
      const session = new Session(annas());
      const tab = await session.open(PLAN);
      await goesOffline(tab);
      await tab.change(said({ guests: "104" }));
      colleague(session, said({ guests: "120" }));
      await comesBack(tab);
      await session.pass(5000);
      expect([tab.shown.state, tab.offers, eventThere(session)?.guests]).toEqual(["changed-elsewhere", ["mine", "theirs"], "120"]);
      await tab.press(choice);
      await session.pass(5000);
      expect([tab.shown.words, eventThere(session)?.guests, eventHere(tab)?.guests, tab.offers]).toEqual(["Saved", chosen, chosen, ["restore"]]);
      await tab.press("restore");
      await session.pass(5000);
      expect([tab.shown.state, eventHere(tab)?.guests]).toEqual(["changed-elsewhere", choice === "mine" ? "120" : kept]);
      allIsWell(session);
    });

    it("the device is full: what they say of it is in the tab alone, and is saved from there", async () => {
      const session = new Session(annas());
      const tab = await session.open(PLAN);
      await goesOffline(tab);
      session.deviceOf(tab).full = true;
      await tab.change(said({ title: "Mary Smith's supper" }));
      await session.pass(3000);
      expect([tab.shown.words, ...titles(session, tab)]).toEqual(["Offline: kept in this tab", "Mary Smith's dinner", "Mary Smith's supper"]);
      await comesBack(tab);
      await session.pass(5000);
      expect([tab.shown.words, ...titles(session, tab)]).toEqual(["Saved", "Mary Smith's supper", "Mary Smith's supper"]);
      allIsWell(session);
    });
  });

  describe("what the event is, for whoever has only the plan's link", () => {
    it("nothing of it is shown, and nothing says that there is any", async () => {
      const session = new Session(byLink());
      const tab = await session.open(PLAN, { person: null });
      expect([reads(tab), eventHere(tab), staysHere(tab)]).toEqual(["Saved | Not in an account: kept until Sunday 12:00.", null, []]);
      await tab.change(moved(3));
      await session.pass(5000);
      expect([reads(tab), place(session), eventThere(session)]).toEqual(["Saved | Not in an account: kept until Sunday 12:00.", 3, DINNER]);
      allIsWell(session);
    });

    it("what they say of it stays on their device, which is told at once: the plan is saved without it, and keeps its own", async () => {
      const session = new Session(byLink());
      const tab = await session.open(PLAN, { person: null });
      await tab.change(said({ title: "Our dinner" }));
      await session.pass(5000);
      expect([reads(tab), staysHere(tab), ...titles(session, tab), session.sent("save").length]).toEqual(["Saved | Not in an account: kept until Sunday 12:00.", [STAYS], "Mary Smith's dinner", "Our dinner", 0]);
      await tab.change(moved(3));
      await session.pass(5000);
      expect([reads(tab), staysHere(tab), place(session), ...titles(session, tab)]).toEqual(["Saved | Not in an account: kept until Sunday 12:00.", [STAYS], 3, "Mary Smith's dinner", "Our dinner"]);
      await tab.reopen();
      expect([reads(tab), staysHere(tab), ...titles(session, tab)]).toEqual(["Saved | Not in an account: kept until Sunday 12:00.", [STAYS], "Mary Smith's dinner", "Our dinner"]);
      allIsWell(session);
    });

    it("their tables are set aside, they change what they had said of the event, and then bring the tables back: the event stays as they have it now", async () => {
      const session = new Session(serverWith([planOf(WITH_EVENT, { owner: null, secret: "a secret of another browser" })]));
      const tab = await session.open(PLAN, { person: null });
      await goesOffline(tab);
      await tab.change((document) => moved(3)(said({ title: "Our dinner", guests: "120" })(document)));
      colleague(session, moved(9));
      await comesBack(tab);
      await session.pass(5000);
      await tab.press("theirs");
      await session.pass(5000);
      expect([placeHere(tab), eventHere(tab)?.title, eventHere(tab)?.guests]).toEqual([9, "Our dinner", "120"]);
      await tab.change(said({ guests: "" }));
      await session.pass(5000);
      await tab.press("restore");
      await session.pass(5000);
      expect([placeHere(tab), eventHere(tab)?.title, eventHere(tab)?.guests, staysHere(tab)]).toEqual([3, "Our dinner", "", [STAYS]]);
      expect(eventThere(session)).toEqual(DINNER);
      allIsWell(session);
    });

    it("a colleague saves over the plan: the tables come in, and what they had said of the event is still there", async () => {
      const session = new Session(byLink());
      const tab = await session.open(PLAN, { person: null });
      await tab.change(said({ title: "Our dinner" }));
      colleague(session, moved(9));
      await session.pass(61_000);
      await tab.press("reload");
      await session.pass(5000);
      expect([tab.shown.words, placeHere(tab), ...titles(session, tab), staysHere(tab)]).toEqual(["Saved", 9, "Mary Smith's dinner", "Our dinner", [STAYS]]);
      allIsWell(session);
    });
  });

  describe("somebody who is given the plan's event since", () => {
    it("had said nothing of it: it comes in as the page opens, and no newer version is spoken of", async () => {
      const session = new Session(byLink());
      const tab = await session.open(PLAN, { person: null });
      await session.signIn(0, ANNA);
      expect([reads(tab), eventHere(tab), staysHere(tab)]).toEqual(["Saved | Not in an account: kept until Sunday 12:00.", DINNER, []]);
      allIsWell(session);
    });

    it("had said something of it under their own name: theirs is set aside and can be brought back, and the plan's is not written over", async () => {
      const session = new Session(serverWith([planOf(WITH_EVENT, { owner: null, secret: "a secret of another browser" })]));
      const tab = await session.open(PLAN, { person: "anna" });
      await tab.change(said({ title: "Our dinner" }));
      await session.pass(5000);
      expect([reads(tab), staysHere(tab), eventHere(tab)?.title]).toEqual(["Saved | Not in an account: kept until Sunday 12:00.", [STAYS], "Our dinner"]);
      session.act({ type: "claim", planId: PLAN, by: "anna" });
      await tab.reopen();
      await session.pass(5000);
      expect([tab.shown.words, tab.offers, ...titles(session, tab), staysHere(tab), session.sent("save").length]).toEqual(["Saved", ["restore"], "Mary Smith's dinner", "Mary Smith's dinner", [], 0]);
      expect(tab.shown.detail).toMatch(/^Your version from .* is kept on this device until /u);
      await tab.press("restore");
      await session.pass(5000);
      expect([tab.shown.state, tab.offers, ...titles(session, tab)]).toEqual(["changed-elsewhere", ["mine", "theirs"], "Mary Smith's dinner", "Our dinner"]);
      // Nobody has changed the plan: they are only given more of it.
      expect(tab.shown.detail).toMatch(/ The saved plan differs from your version\. Your changes are only on this device until you choose\.$/u);
      allIsWell(session);
      await tab.press("mine");
      await session.pass(5000);
      // The plan's own is set aside now, and nothing more of the plan waits to be shown.
      expect([tab.shown.words, tab.offers, ...titles(session, tab)]).toEqual(["Saved", ["restore"], "Our dinner", "Our dinner"]);
      allIsWell(session);
    });

    it("had said something of it, and the plan says nothing: theirs is named and can be brought back, and nothing of it is saved before they press", async () => {
      const session = new Session(serverWith([planOf(LAID, { owner: null, secret: "a secret of another browser" })]));
      const tab = await session.open(PLAN, { person: "anna" });
      await tab.change(said({ title: "Our dinner" }));
      await session.pass(5000);
      session.act({ type: "claim", planId: PLAN, by: "anna" });
      await tab.reopen();
      await session.pass(61_000);
      expect([tab.shown.words, tab.offers, ...titles(session, tab), session.sent("save").length]).toEqual(["Saved", ["restore"], undefined, undefined, 0]);
      await tab.press("restore");
      await session.pass(5000);
      expect([tab.shown.words, ...titles(session, tab), revision(session)]).toEqual(["Saved", "Our dinner", "Our dinner", 2]);
      allIsWell(session);
    });

    it.each([
      ["the plan's notes were taken out", worded(1, { notes: "Nut allergy" })(LAID), { type: "retention-pass", planId: PLAN }],
      ["a name was erased from the plan", worded(1, { label: "Mary Smith" })(LAID), { type: "erasure", planId: PLAN, name: "Mary Smith", address: null }],
    ] as const)("the same once %s: it does not pass for a change of the plan's event", async (_what, plan, act) => {
      const session = new Session(serverWith([planOf(plan, { owner: null, secret: "a secret of another browser" })]));
      const tab = await session.open(PLAN, { person: "anna" });
      await tab.change(said({ title: "Our dinner" }));
      await session.pass(5000);
      session.act(act);
      session.act({ type: "claim", planId: PLAN, by: "anna" });
      await tab.reopen();
      await session.pass(61_000);
      if (tab.offers.includes("reload")) await tab.press("reload");
      await session.pass(61_000);
      expect([tab.shown.words, tab.offers, ...titles(session, tab), session.sent("save").length]).toEqual(["Saved", ["restore"], undefined, undefined, 0]);
      expect(tab.shown.detail).toMatch(/^Your version from .* is kept on this device until /u);
      allIsWell(session);
    });

    it("a second tab had read the plan just before it became theirs: beside the first, which offers the newer version, it says no more than it knows, and nothing it does goes over the plan's event", async () => {
      const session = new Session(serverWith([planOf(WITH_EVENT, { owner: null, secret: "a secret of another browser" })]));
      const first = await session.open(PLAN, { person: "anna" });
      session.answers = false;
      const second = await session.open(PLAN, { person: "anna" });
      session.wire.filter((one) => one.tab === second).forEach((one) => { session.arrive(one); });
      session.act({ type: "claim", planId: PLAN, by: "anna" });
      colleague(session, moved(7));
      session.answers = true;
      await session.settle();
      await session.pass(180_000);
      // The first has asked again as its owner. The second goes by what stands on the device, which cannot say what the version it shows had.
      expect([first.offers, reads(second), staysHere(second)]).toEqual([["reload"], "Saved", []]);
      allIsWell(session);
      // Were it on the device that the version had an event, this page would have to say so, whatever the other one offers.
      const { devices, ...seen } = session.seen();
      const told = devices.map((device) => ({ ...device, kept: new Map([...device.kept].map(([key, text]) => [key, text.replace('"heldToken":', '"eventHeld":true,"heldToken":')])) }));
      expect(wrongIn({ ...seen, devices: told })).toEqual(["true: tab 2 says saved, and nothing says that the plan has notes which are not here"]);
      await second.change(said({ title: "Our dinner" }));
      await session.pass(65_000);
      expect([reads(second), eventThere(session)?.title, revision(session)]).toEqual(["Saved", "Mary Smith's dinner", 2]);
      allIsWell(session);
      // Alone, it is the one that asks.
      first.close();
      expect(wrongIn(session.seen())).toEqual(["true: tab 2 says saved, and nothing says that the plan has notes which are not here"]);
      await session.pass(150_000);
      expect([reads(second), second.offers, ...titles(session, second)]).toEqual(["Saved | A newer version is ready. Reload to open it.", ["reload"], "Mary Smith's dinner", "Our dinner"]);
      allIsWell(session);
    });

    it("the plan has a note too, which their version was made without: once theirs is kept, only the note is still to be shown", async () => {
      const session = new Session(serverWith([planOf(worded(1, { notes: "Nut allergy" })(WITH_EVENT), { owner: null, secret: "a secret of another browser" })]));
      const tab = await session.open(PLAN, { person: "anna" });
      await tab.change(said({ title: "Our dinner" }));
      await session.pass(5000);
      session.act({ type: "claim", planId: PLAN, by: "anna" });
      await tab.reopen();
      await tab.press("restore");
      await tab.press("mine");
      await session.pass(5000);
      expect([tab.shown.words, ...titles(session, tab), standing(session).room.pieces[0]?.notes, tab.offers]).toEqual(["Saved", "Our dinner", "Our dinner", "Nut allergy", ["restore", "reload"]]);
      expect(tab.shown.detail).toMatch(/ This plan has notes that can be shown to you now\. Reload to show them\.$/u);
      await tab.press("reload");
      expect([tab.shown.words, tab.offers, eventHere(tab)?.title, tab.plan?.store.read("room")?.includes("Nut allergy")]).toEqual(["Saved", ["restore"], "Our dinner", true]);
      allIsWell(session);
    });

    it("a version of theirs that says nothing of it is brought back and kept: the plan's event stays", async () => {
      const session = new Session(serverWith([planOf(WITH_EVENT, { owner: null, secret: "a secret of another browser" })]));
      const tab = await session.open(PLAN, { person: "anna" });
      await goesOffline(tab);
      await tab.change(moved(3));
      colleague(session, moved(9));
      await comesBack(tab);
      await session.pass(5000);
      await tab.press("theirs");
      session.act({ type: "claim", planId: PLAN, by: "anna" });
      await tab.reopen();
      await session.pass(5000);
      expect([tab.shown.words, placeHere(tab), eventHere(tab)]).toEqual(["Saved", 9, DINNER]);
      await tab.press("restore");
      await session.pass(5000);
      expect([tab.shown.state, placeHere(tab)]).toEqual(["changed-elsewhere", 3]);
      await tab.press("mine");
      await session.pass(5000);
      expect([tab.shown.words, place(session), eventThere(session)]).toEqual(["Saved", 3, DINNER]);
      allIsWell(session);
    });

    it("the version set aside says what the event is, and theirs stands in no save: it is not brought back over theirs, and is once the plan was opened again", async () => {
      const session = new Session(serverWith([planOf(WITH_EVENT, { owner: null, secret: "a secret of another browser" })]));
      const tab = await session.open(PLAN, { person: "anna" });
      await goesOffline(tab);
      await tab.change((document) => moved(3)(said({ title: "Our dinner" })(document)));
      colleague(session, moved(9));
      session.act({ type: "claim", planId: PLAN, by: "anna" });
      await comesBack(tab);
      await session.pass(5000);
      await tab.press("mine");
      await session.pass(5000);
      expect([tab.shown.words, tab.offers, place(session), ...titles(session, tab)]).toEqual(["Saved", ["restore", "reload"], 3, "Mary Smith's dinner", "Our dinner"]);
      allIsWell(session);
      await tab.press("restore");
      expect([tab.shown.detail?.startsWith(NOTICE_WORDS.notRestored), tab.offers, placeHere(tab), eventHere(tab)?.title]).toEqual([true, ["restore", "reload"], 3, "Our dinner"]);
      allIsWell(session);
      await tab.press("reload");
      await session.pass(5000);
      expect([tab.shown.words, eventHere(tab)?.title, [...session.deviceAt(0).large.values()].some((text) => text.includes("Our dinner"))]).toEqual(["Saved", "Mary Smith's dinner", true]);
      allIsWell(session);
    });

    it("their browser has no room to set theirs aside: the page opens as they had it, and nothing of either is lost", async () => {
      const session = new Session(serverWith([planOf(WITH_EVENT, { owner: null, secret: "a secret of another browser" })]));
      const tab = await session.open(PLAN, { person: "anna" });
      await tab.change(said({ title: "Our dinner" }));
      await session.pass(5000);
      session.act({ type: "claim", planId: PLAN, by: "anna" });
      session.deviceOf(tab).refusesAside = true;
      await tab.reopen();
      await session.pass(5000);
      expect([tab.shown.words, ...titles(session, tab), staysHere(tab)]).toEqual(["Saved", "Mary Smith's dinner", "Our dinner", [STAYS]]);
      expect([tab.shown.detail, tab.offers]).toEqual(["Your version could not be kept on this device, so nothing was replaced. More of this plan is open to you now. Reload to see it.", ["reload"]]);
      // It loads itself again for a newer version, once nobody is in the middle of anything. Here that would go on without end.
      const opened = session.sent("load").length;
      await tab.rests(true);
      await session.pass(180_000);
      expect(session.sent("load").length).toBe(opened);
      session.deviceOf(tab).refusesAside = false;
      await tab.press("reload");
      await session.pass(5000);
      expect([tab.shown.words, tab.offers, ...titles(session, tab)]).toEqual(["Saved", ["restore"], "Mary Smith's dinner", "Mary Smith's dinner"]);
      allIsWell(session);
    });
  });

  describe("ten versions are kept here already", () => {
    it("theirs has no room beside them: the page opens as they had it, and says why", async () => {
      const session = new Session(serverWith([planOf(WITH_EVENT, { owner: null, secret: "a secret of another browser" })]));
      const tab = await session.open(PLAN, { person: "anna" });
      for (let round = 0; round < 10; round += 1) {
        await goesOffline(tab);
        await tab.change(moved(20 + round));
        colleague(session, moved(50 + round));
        await comesBack(tab);
        await session.pass(5000);
        await tab.press("theirs");
        await session.pass(5000);
      }
      await tab.change(said({ title: "Our dinner" }));
      await session.pass(5000);
      session.act({ type: "claim", planId: PLAN, by: "anna" });
      await tab.reopen();
      await session.pass(5000);
      expect([tab.shown.detail, ...titles(session, tab)]).toEqual([expect.stringContaining("Ten versions are kept on this device already."), "Mary Smith's dinner", "Our dinner"]);
      allIsWell(session);
    });
  });

  describe("somebody who is not given the plan's event any more", () => {
    /** Somebody of the venue's team, at a plan of nobody's, who leaves the team while the page is away. */
    async function leavesTheTeam(change: ((document: PlanSentDocumentV1) => PlanSentDocumentV1) | null, meanwhile?: (document: PlanSentDocumentV1) => PlanSentDocumentV1): Promise<{ readonly session: Session; readonly tab: Tab }> {
      const session = new Session(byLink());
      const tab = await session.open(PLAN, { person: "anna" });
      expect(eventHere(tab)).toEqual(DINNER);
      await goesOffline(tab);
      if (change !== null) await tab.change(change);
      tab.close();
      session.server = { ...session.server, staff: [] };
      if (meanwhile !== undefined) colleague(session, meanwhile);
      tab.online = true;
      tab.start();
      await session.settle();
      await session.pass(5000);
      return { session, tab };
    }

    it("had changed nothing: the plan's event is not on this device any more", async () => {
      const { session, tab } = await leavesTheTeam(null);
      expect([reads(tab), eventHere(tab), staysHere(tab), eventThere(session)]).toEqual(["Saved | Not in an account: kept until Sunday 12:00.", null, [], DINNER]);
      const { kept, large } = session.deviceOf(tab);
      expect(JSON.stringify([...kept.values(), ...large.values()])).not.toContain("Mary Smith");
      allIsWell(session);
    });

    it("had changed nothing, and a colleague has: a newer version is open, as it says, without the plan's event", async () => {
      const { session, tab } = await leavesTheTeam(null, moved(9));
      expect([reads(tab), placeHere(tab), eventHere(tab), staysHere(tab)]).toEqual(["Saved | The newer saved version is open. Not in an account: kept until Sunday 12:00.", 9, null, []]);
      allIsWell(session);
    });

    it("had moved a table: that is saved, and the plan keeps its event", async () => {
      const { session, tab } = await leavesTheTeam(moved(3));
      expect([tab.shown.words, place(session), eventThere(session)]).toEqual(["Saved", 3, DINNER]);
      allIsWell(session);
    });

    it("had changed what the event is: that is not sent, stays on this device, and is told", async () => {
      const { session, tab } = await leavesTheTeam((document) => moved(3)(said({ guests: "104" })(document)));
      expect([tab.shown.words, place(session), eventThere(session), eventHere(tab)?.guests, staysHere(tab)]).toEqual(["Saved", 3, DINNER, "104", [STAYS]]);
      allIsWell(session);
    });
  });

  describe("a name that was erased, and what the event is", () => {
    it("it stood in the plan's event, and the person has changed tables since: it goes from their event too, they are told, and their work is saved", async () => {
      const session = new Session(annas());
      const tab = await session.open(PLAN);
      await goesOffline(tab);
      await tab.change(moved(3));
      session.act({ type: "erasure", planId: PLAN, name: "Mary Smith" });
      await comesBack(tab);
      await session.pass(5000);
      await tab.press("reload");
      await session.pass(5000);
      expect([tab.shown.words, place(session), ...titles(session, tab)]).toEqual(["Saved", 3, "Erased's dinner", "Erased's dinner"]);
      expect(tab.shown.detail).toContain("Words were removed from the event details for privacy.");
      allIsWell(session);
    });

    it("the person had written the event's name anew with that very person in it: only the name goes from it, and the rest is saved", async () => {
      const session = new Session(annas({ ...LAID, brief: briefOf({ title: "Dinner for Mary Smith" }) }));
      const tab = await session.open(PLAN);
      await goesOffline(tab);
      await tab.change(said({ title: "Supper for Mary Smith" }));
      session.act({ type: "erasure", planId: PLAN, name: "Mary Smith" });
      await comesBack(tab);
      await session.pass(5000);
      await tab.press("reload");
      await session.pass(5000);
      expect([tab.shown.words, ...titles(session, tab)]).toEqual(["Saved", "Supper for Erased", "Supper for Erased"]);
      allIsWell(session);
    });

    it.each([["words-stay", "Supper for Mary Smith"], ["words-go", "Supper for Erased"]] as const)("a colleague has written over it since, so nobody can tell whether it went: they are asked, and answer %s", async (answer, title) => {
      const session = new Session(annas({ ...LAID, brief: briefOf({ title: "Dinner for Mary Smith" }) }));
      const tab = await session.open(PLAN);
      await goesOffline(tab);
      await tab.change(said({ title: "Supper for Mary Smith" }));
      session.act({ type: "erasure", planId: PLAN, name: "Mary Smith" });
      colleague(session, said({ title: "The spring dinner" }));
      await comesBack(tab);
      await session.pass(5000);
      await tab.press("reload");
      await session.pass(5000);
      expect([tab.shown.detail, tab.offers]).toEqual(["Restored changes on this device. Words in the event details may have been removed from this plan for privacy: “Mary Smith”. Do they stay? The plan can be changed again once you have answered.", ["words-stay", "words-go"]]);
      await tab.press(answer);
      await session.pass(5000);
      if (tab.offers.includes("mine")) await tab.press("mine");
      await session.pass(5000);
      expect([tab.shown.words, ...titles(session, tab)]).toEqual(["Saved", title, title]);
      allIsWell(session);
    });

    /** A version of theirs is set aside for a colleague's, the name is erased, and the plan is opened again. */
    async function setAsideThenErased(theirs: (document: PlanSentDocumentV1) => PlanSentDocumentV1): Promise<readonly [Session, Tab, () => number]> {
      const session = new Session(annas());
      const tab = await session.open(PLAN);
      await goesOffline(tab);
      await tab.change(moved(3));
      colleague(session, theirs);
      await comesBack(tab);
      await session.pass(5000);
      await tab.press("theirs");
      await session.pass(5000);
      session.act({ type: "erasure", planId: PLAN, name: "Mary Smith" });
      await tab.reopen();
      await session.pass(5000);
      const { kept, large } = session.deviceOf(tab);
      return [session, tab, () => [...kept.values(), ...large.values()].filter((text) => text.includes("Mary Smith")).length];
    }

    it("it stood in a version of theirs that is set aside, and in the plan: it is gone from both with the next opening", async () => {
      const [session, tab, named] = await setAsideThenErased(moved(9));
      expect([named(), tab.offers.includes("restore")]).toEqual([0, true]);
      await tab.press("restore");
      await session.pass(5000);
      expect([placeHere(tab), eventHere(tab)?.title, named()]).toEqual([3, "Erased's dinner", 0]);
      allIsWell(session);
    });

    it("and where a colleague had written the plan's event anew, nothing there tells of the name: they are asked as their version comes back, and nothing is sent before", async () => {
      const [session, tab, named] = await setAsideThenErased((document) => moved(9)(said({ title: "The spring dinner" })(document)));
      const before = revision(session);
      await tab.press("restore");
      await session.pass(61_000);
      expect([tab.offers, revision(session)]).toEqual([["words-stay", "words-go"], before]);
      await tab.press("words-go");
      await session.pass(5000);
      expect([named(), eventHere(tab)?.title.includes("Mary")]).toEqual([0, false]);
      allIsWell(session);
    });
  });

  describe("work from when nobody was signed in, and what the event is", () => {
    const SECRET = "the secret of this plan";
    /** Tables and the event, said with nobody signed in and no connection; then somebody signs in who may see the plan. */
    async function signsIn(server: ServerState, change: (document: PlanSentDocumentV1) => PlanSentDocumentV1, browser: { readonly locks?: boolean } = {}): Promise<{ readonly session: Session; readonly tab: Tab }> {
      const session = new Session(server, browser);
      const tab = await session.open(PLAN, { person: null });
      await goesOffline(tab);
      await tab.change(change);
      await session.pass(3000);
      tab.online = true;
      await session.signIn(0, ANNA);
      await session.pass(5000);
      return { session, tab };
    }

    it("nobody had said what the event of this plan is: they ask for that work, see what it says of the event, and it is saved only once they keep it", async () => {
      const { session, tab } = await signsIn(byLink(LAID), (document) => moved(3)(said({ title: "Our dinner" })(document)));
      expect([tab.shown.words, tab.offers, eventHere(tab)]).toEqual(["Saved", ["bring-along"], null]);
      await tab.press("bring-along");
      await session.pass(5000);
      expect([tab.shown.state, placeHere(tab), ...titles(session, tab)]).toEqual(["changed-elsewhere", 3, undefined, "Our dinner"]);
      await tab.press("mine");
      await session.pass(5000);
      expect([tab.shown.words, place(session), ...titles(session, tab)]).toEqual(["Saved", 3, "Our dinner", "Our dinner"]);
      allIsWell(session);
    });

    it("only the event was said there, under a plan that has none: they see it once they ask, and it is saved only once they keep it", async () => {
      const session = new Session(byLink(LAID));
      const tab = await session.open(PLAN, { person: null });
      await tab.change(said({ title: "Our dinner" }));
      await session.pass(5000);
      await session.signIn(0, ANNA);
      await session.pass(5000);
      expect([tab.offers, ...titles(session, tab)]).toEqual([["bring-along"], undefined, undefined]);
      await tab.press("bring-along");
      await session.pass(61_000);
      expect([tab.shown.words, tab.offers, ...titles(session, tab), session.sent("save").length]).toEqual(["Not saved: kept on this device", ["mine", "theirs"], undefined, "Our dinner", 0]);
      expect(tab.shown.detail).toContain("This work was made here with nobody signed in. Nothing is saved until you choose.");
      await tab.press("mine");
      await session.pass(5000);
      expect([tab.shown.words, ...titles(session, tab)]).toEqual(["Saved", "Our dinner", "Our dinner"]);
      allIsWell(session);
    });

    it("nobody had let their tables go for a colleague's, and what they said of the event still stands: whoever asks for it sees that, and is given the older tables with it", async () => {
      const session = new Session(byLink(LAID));
      const tab = await session.open(PLAN, { person: null });
      colleague(session, moved(9));
      await tab.change((document) => moved(3)(said({ title: "Our dinner" })(document)));
      await session.pass(5000);
      await tab.press("theirs");
      await session.pass(5000);
      expect([placeHere(tab), eventHere(tab)?.title, tab.offers]).toEqual([9, "Our dinner", ["restore"]]);
      // Changed once more before anybody signs in, so that the event comes to a newer version than the one it was said over.
      colleague(session, moved(8));
      await session.signIn(0, ANNA);
      await session.pass(5000);
      expect([tab.offers, placeHere(tab), eventHere(tab)]).toEqual([["bring-along"], 8, null]);
      await tab.press("bring-along");
      await session.pass(61_000);
      expect([tab.shown.words, tab.offers, staysHere(tab), placeHere(tab), eventHere(tab)?.title, revision(session)]).toEqual(["Not saved: kept on this device", ["mine", "theirs"], [], 8, "Our dinner", 3]);
      allIsWell(session);
      await tab.press("mine");
      await session.pass(5000);
      expect([tab.shown.words, tab.offers, place(session), ...titles(session, tab)]).toEqual(["Saved", ["restore"], 8, "Our dinner", "Our dinner"]);
      // The plan as it stood without the event is the newest of the two that are kept for them, and the older tables are the other.
      const versions = [...session.deviceAt(0).large].filter(([key]) => key.startsWith(deviceKey(scopeOf("anna", VENUE.id, PLAN), "bridge", "aside/")));
      expect([versions.length, versions.filter(([, text]) => text.includes("Our dinner")).length]).toEqual([2, 1]);
      allIsWell(session);
    });

    it("the plan has an event, which nobody was shown: what was said of it there never takes its place", async () => {
      const { session, tab } = await signsIn(byLink(), (document) => moved(3)(said({ title: "Our dinner" })(document)));
      await tab.press("bring-along");
      await session.pass(5000);
      if (tab.offers.includes("mine")) await tab.press("mine");
      await session.pass(5000);
      expect([tab.shown.words, place(session), eventThere(session)?.title]).toEqual(["Saved", 3, "Mary Smith's dinner"]);
      allIsWell(session);
    });

    it("whoever signs in is not given the plan's event either: they are shown what was said of it here, and keep it on this device alone", async () => {
      const { session, tab } = await signsIn(serverWith([planOf(WITH_EVENT, { owner: null, secret: SECRET })]), (document) => moved(3)(said({ title: "Our dinner" })(document)));
      await goesOffline(tab);
      await tab.press("bring-along");
      await session.pass(11_000);
      expect([placeHere(tab), eventHere(tab)?.title, staysHere(tab)]).toEqual([3, "Our dinner", [STAYS]]);
      await comesBack(tab);
      await session.pass(5000);
      await tab.press("mine");
      await session.pass(5000);
      expect([reads(tab).split(" | ")[0], place(session), ...titles(session, tab), staysHere(tab)]).toEqual(["Saved", 3, "Mary Smith's dinner", "Our dinner", [STAYS]]);
      allIsWell(session);
    });

    it("the plan goes into their account while they choose, and a second tab reads it as theirs, in a browser without locks: once they keep that work, both tabs say that there is more of the plan to see", async () => {
      const { session, tab } = await signsIn(serverWith([planOf(WITH_EVENT, { owner: null, secret: SECRET })]), moved(3), { locks: false });
      await tab.press("bring-along");
      await session.pass(5000);
      expect(tab.offers).toEqual(["mine", "theirs"]);
      session.act({ type: "claim", planId: PLAN, by: "anna" });
      const second = await session.open(PLAN);
      await session.pass(5000);
      await tab.press("mine");
      await session.pass(65_000);
      expect([tab, second].map((one) => [one.shown.state, one.offers.includes("reload")])).toEqual([["saved", true], ["saved", true]]);
      await tab.press("reload");
      await session.pass(5000);
      expect([tab.shown.words, place(session), ...titles(session, tab)]).toEqual(["Saved", 3, "Mary Smith's dinner", "Mary Smith's dinner"]);
      allIsWell(session);
    });

    it("their own words on an event that they are not shown stay when they ask for nobody's work", async () => {
      const session = new Session(serverWith([planOf(WITH_EVENT, { owner: null, secret: SECRET })]));
      const tab = await session.open(PLAN, { person: "anna" });
      await tab.change(said({ title: "Our dinner" }));
      await session.pass(5000);
      await session.signIn(0, { kind: "signed-out" });
      await goesOffline(tab);
      await tab.change(moved(3));
      await session.pass(3000);
      tab.online = true;
      await session.signIn(0, ANNA);
      await session.pass(5000);
      expect([staysHere(tab).includes(STAYS), eventHere(tab)?.title]).toEqual([true, "Our dinner"]);
      if (tab.offers.includes("bring-along")) await tab.press("bring-along");
      await session.pass(5000);
      expect([staysHere(tab).includes(STAYS), ...titles(session, tab)]).toEqual([true, "Mary Smith's dinner", "Our dinner"]);
      allIsWell(session);
    });
  });
}
