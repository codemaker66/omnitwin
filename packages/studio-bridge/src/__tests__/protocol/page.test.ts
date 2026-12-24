import { describe, expect, it } from "vitest";
import { added, annasPlan, moved, piece, PLAN } from "../../model/protocol/made-up.js";
import { currentOf } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import type { ActionId } from "../../ports/studio-surface.js";
import { allIsWell, place, placeHere, reads, revision } from "./at-the-page.js";

const opened = async (): Promise<{ readonly session: Session; readonly tab: Tab }> => {
  const session = new Session(annasPlan());
  return { session, tab: await session.open(PLAN) };
};

describe("what a page asks its browser", () => {
  it("row 24: while unsent work is kept in this tab only, leaving asks first, and it stops asking once it is saved", async () => {
    const { session, tab } = await opened();
    await tab.change(moved(2));
    expect(tab.asksBeforeLeaving).toBe(false);
    session.deviceOf(tab).full = true;
    await tab.change(moved(3));
    expect([tab.asksBeforeLeaving, tab.shown.keptOn]).toEqual([true, "tab"]);
    await session.pass(5000);
    expect([tab.asksBeforeLeaving, tab.shown.words, place(session)]).toEqual([false, "Saved", 3]);
    allIsWell(session);
  });

  it("row 23: it asks for this site's storage to be kept at the first unsent work, and once", async () => {
    const { session, tab } = await opened();
    expect(tab.askedToKeepStorage).toBe(0);
    for (const at of [1, 2, 3]) {
      await tab.change(moved(at));
      await session.pass(5000);
    }
    expect(tab.askedToKeepStorage).toBe(1);
  });

  it("the words say where the work is, and never the device when only this tab has it", async () => {
    const { session, tab } = await opened();
    session.deviceOf(tab).full = true;
    tab.online = false;
    await tab.page("offline");
    await tab.change(moved(3));
    expect(reads(tab)).toBe("Offline: kept in this tab");
    expect(tab.shown.keptOn).toBe("tab");
    allIsWell(session);
  });

  it("a device that fills up between the change and the save's own record: the words say so before the save goes", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await tab.change(moved(3));
    expect(tab.shown.keptOn).toBe("device");
    session.deviceOf(tab).full = true;
    await session.pass(1500);
    expect([session.wire.length, tab.shown.keptOn, tab.asksBeforeLeaving]).toEqual([1, "tab", true]);
    allIsWell(session);
  });
});

describe("leaving the page", () => {
  it("each action that leaves gives one target and no address, with the work on the device before it", async () => {
    const { session, tab } = await opened();
    session.deviceOf(tab).olderDrafts = [PLAN];
    session.deviceOf(tab).studioDraft = true;
    await tab.reopen();
    session.answers = false;
    await tab.change(moved(3));
    for (const action of ["open-earlier-planner", "open-device-draft"] satisfies readonly ActionId[]) await tab.press(action);
    expect(tab.went).toEqual([{ kind: "earlier-planner", planId: PLAN }, { kind: "device-draft" }]);
    expect([...session.deviceOf(tab).kept.values()].some((text) => text.includes('"positionX":3'))).toBe(true);
    allIsWell(session);
  });

  it("an action that is not on offer does nothing, whatever asks for it", async () => {
    const { session, tab } = await opened();
    for (const action of ["mine", "theirs", "restore", "withdraw-and-keep", "keep-as-new-plan", "reload", "words-go", "sign-in"] satisfies readonly ActionId[]) await tab.press(action);
    expect([tab.reloads, tab.went, session.log.length, reads(tab)]).toEqual([0, [], 1, "Saved"]);
  });

  it("this device's records go while a press is under way: the press is over, and a reload is what is offered", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    await tab.change(moved(3));
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await session.pass(5000);
    session.answers = false;
    await tab.press("withdraw-and-keep");
    await session.clear(0);
    expect([tab.shown.words, tab.offers]).toEqual(["Not saved", ["reload"]]);
    session.answers = true;
    await session.settle();
    await tab.press("reload");
    expect(tab.shown.readOnly).toBeNull();
  });

  it("the page restored from the browser's cache with a save on its way: it is sent again as it was, and stored once", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    const [first] = session.wire;
    if (first !== undefined) session.arrive(first);
    await tab.page("restored");
    session.answers = true;
    await session.settle();
    expect([tab.shown.words, revision(session), session.sent("save").length]).toEqual(["Saved", 2, 2]);
    allIsWell(session);
  });
});

describe("keep it as a new plan", () => {
  async function gone(): Promise<{ readonly session: Session; readonly tab: Tab }> {
    const { session, tab } = await opened();
    session.act({ type: "claim", planId: PLAN, by: "ben" });
    await tab.change(moved(3));
    await session.pass(5000);
    return { session, tab };
  }

  it("ends on the new plan's own reference, with every id renewed, and the old plan's copy as it was", async () => {
    const { session, tab } = await gone();
    const before = tab.plan?.store.read("room");
    await tab.press("keep-as-new-plan");
    const [target] = tab.went;
    expect(target?.kind).toBe("plan");
    const ref = target?.kind === "plan" ? target.ref : "";
    expect([tab.reloads, ref === PLAN, tab.plan?.store.read("room") === before]).toEqual([0, false, true]);
    const next = await session.open(ref);
    await session.pass(5000);
    const made = session.server.plans[ref];
    if (made === undefined) throw new Error("The new plan was not made");
    const pieces = currentOf(made).document.room.pieces;
    expect([next.shown.words, pieces.length, pieces[0]?.positionX, pieces.some((one) => one.id === piece(1).id || one.id === piece(2).id)]).toEqual(["Saved", 2, 3, false]);
    expect(revision(session)).toBe(1);
  });

  it("no answer: the same plan is asked for again, and one is made however often it is sent", async () => {
    const { session, tab } = await gone();
    session.answers = false;
    await tab.press("keep-as-new-plan");
    const [sending] = session.wire;
    if (sending === undefined) throw new Error("Nothing was sent");
    session.arrive(sending);
    session.lose(session.wire[0] ?? sending);
    session.answers = true;
    await session.settle();
    await session.pass(5000);
    expect([Object.keys(session.server.plans).length, tab.went.length]).toEqual([2, 1]);
  });

  it("refused: it says that no plan was made, and the work is where it was", async () => {
    const { session, tab } = await gone();
    session.act({ type: "switches", switches: { saveRoute: "open", adoption: "open", newPlans: "closed" } });
    await tab.press("keep-as-new-plan");
    expect(tab.shown.detail).toBe("The new plan was not made. Your work is kept on this device. You can no longer change this plan.");
    expect([tab.went, placeHere(tab), Object.keys(session.server.plans).length]).toEqual([[], 3, 1]);
    allIsWell(session);
  });

  it("is not offered while a record names seats or tables by id, and a taken id is not renewed around one", async () => {
    for (const name of ["list", "cards", "market/fair", "something nobody has placed"]) {
      const { session, tab } = await gone();
      expect(tab.offers).toEqual(["keep-as-new-plan"]);
      tab.plan?.store.write(name, "[]");
      await session.settle();
      expect(tab.offers, name).toEqual([]);
      expect(tab.shown.words).toBe("Not saved: kept on this device");
    }
  });
});

describe("a piece's id that another plan has", () => {
  const taken = { kind: "response", status: 409, isJson: true, json: { error: "Taken.", code: "PIECE_IDENTITY_TAKEN", details: { identities: [piece(5).id] } } } as const;

  it("is renewed just before the room starts again, and then the work is sent", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await tab.change(added(5, { positionX: 7 }));
    await session.pass(1500);
    const [sending] = session.wire;
    if (sending !== undefined) session.answer(sending, taken);
    await session.settle();
    expect([reads(tab), tab.offers]).toEqual(["Not saved: kept on this device | This plan could not be saved as it is. Nothing is lost.", ["retry"]]);
    session.meant = [];
    session.answers = true;
    await tab.press("retry");
    await session.pass(10_000);
    const pieces = currentOf(session.server.plans[PLAN] ?? ({} as never)).document.room.pieces;
    expect([tab.shown.words, pieces.map((one) => one.positionX), pieces[2]?.id === piece(5).id]).toEqual(["Saved", [0, 0, 7], false]);
  });

  it("is not renewed while a card names seats by id: the work is kept, and nothing is offered that would break it", async () => {
    const { session, tab } = await opened();
    tab.plan?.store.write("cards", "[]");
    session.answers = false;
    await tab.change(added(5));
    await session.pass(1500);
    const [sending] = session.wire;
    if (sending !== undefined) session.answer(sending, taken);
    await session.settle();
    expect([tab.shown.words, tab.offers, tab.shown.deviceOnly]).toEqual(["Not saved: kept on this device", [], ["Guest names stay on this device"]]);
  });
});
