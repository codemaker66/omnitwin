import { describe, expect, it } from "vitest";
import { annasPlan, documentOf, moved, piece, PLAN } from "../../model/protocol/made-up.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { allIsWell, place, placeHere } from "./at-the-page.js";

const opened = async (): Promise<{ readonly session: Session; readonly tab: Tab }> => {
  const session = new Session(annasPlan());
  return { session, tab: await session.open(PLAN) };
};
const broken = (): never => { throw new Error("Studio's own"); };

describe("a fault of Studio's own, while the bridge is at something", () => {
  it("in what shows the words: the change is kept, the save goes, and the others are told", async () => {
    const { session, tab } = await opened();
    const told: string[] = [];
    let first = true;
    tab.plan?.status.subscribe(() => { if (!first) broken(); first = false; });
    tab.plan?.status.subscribe(({ words }) => { told.push(words); });
    await tab.change(moved(3));
    await session.pass(5000);
    expect([placeHere(tab), place(session), tab.shown.words, told.at(-1)]).toEqual([3, 3, "Saved", "Saved"]);
    allIsWell(session);
  });

  it("in what covers the screen before a reload: the page goes all the same, and the store takes no more", async () => {
    const { session, tab } = await opened();
    await tab.rests(false);
    tab.plan?.onRestart(broken);
    session.act({ type: "colleague-saves", planId: PLAN, document: documentOf(piece(1, { positionX: 7 }), piece(2)) });
    await session.pass(65_000);
    expect([tab.offers, tab.reloads]).toEqual([["reload"], 0]);
    const before = tab.plan;
    await tab.press("reload");
    expect([tab.reloads, placeHere(tab), tab.shown.words]).toEqual([1, 7, "Saved"]);
    expect(() => before?.store.write("cards", "[]")).toThrow();
    allIsWell(session);
  });

  it("in saying whether it is at rest: it is taken to be busy, no reload comes by itself, and saving goes on", async () => {
    const { session, tab } = await opened();
    tab.plan?.registerBusy(broken);
    await tab.change(moved(4));
    await session.pass(5000);
    expect(place(session)).toBe(4);
    session.act({ type: "colleague-saves", planId: PLAN, document: documentOf(piece(1, { positionX: 7 }), piece(2)) });
    await session.pass(65_000);
    expect([tab.reloads, tab.offers.includes("reload")]).toEqual([0, true]);
    await tab.press("reload");
    expect([tab.reloads, placeHere(tab)]).toEqual([1, 7]);
    allIsWell(session);
  });
});
