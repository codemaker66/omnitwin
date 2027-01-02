import { describe, expect, it } from "vitest";
import { annasPlan, moved, piece, PLAN } from "../../model/protocol/made-up.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { allIsWell, isHere, placeHere, planAt, reads, revision } from "./at-the-page.js";

const OFFERED = "Saved | A newer version is ready. Reload to open it.";
const ASKED = "Changed elsewhere | This plan was changed today at 12:00. Your changes are only on this device until you choose. The other version stays in “Earlier versions”, without its notes.";

/** Nothing is under way in Studio, and it says so. */
const isAtRest = async (session: Session, tab: Tab): Promise<void> => {
  await tab.rests(true);
  tab.plan?.atRest();
  await session.settle();
};

/** They moved a table, a colleague had saved first, and they are asked which version stands. */
async function asked(): Promise<{ session: Session; tab: Tab }> {
  const session = new Session(annasPlan());
  session.answers = true;
  const tab = await session.open(PLAN);
  await tab.rests(true);
  session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
  await tab.change(moved(3));
  await session.pass(10_000);
  expect([reads(tab), tab.offers]).toEqual([ASKED, ["mine", "theirs"]]);
  return { session, tab };
}

describe("they are asked which of two versions stands, and take their own change back", () => {
  it("nothing says any more that their changes are kept, and the newer version is offered", async () => {
    const { session, tab } = await asked();
    await tab.change(moved(0));
    await session.pass(3_000);
    expect([reads(tab), tab.offers]).toEqual([OFFERED, ["reload"]]);
    allIsWell(session);
    await tab.press("reload");
    await session.settle();
    expect([reads(tab), tab.offers, tab.reloads]).toEqual(["Saved | The newer saved version is open.", [], 1]);
    expect(revision(session)).toBe(2);
    allIsWell(session);
  });

  it("it does not come by itself, because only this page can do again what they took back", async () => {
    const { session, tab } = await asked();
    await tab.change(moved(0));
    await session.pass(200_000);
    await isAtRest(session, tab);
    expect([reads(tab), tab.offers, tab.reloads]).toEqual([OFFERED, ["reload"], 0]);
    allIsWell(session);
  });

  it("done again, it is asked again, and no reload is offered that would only ask the same", async () => {
    const { session, tab } = await asked();
    await tab.change(moved(0));
    await session.pass(3_000);
    await tab.change(moved(3));
    await session.pass(10_000);
    expect([reads(tab), tab.offers, placeHere(tab), revision(session)]).toEqual([ASKED, ["mine", "theirs"], 3, 2]);
    await tab.change(moved(0));
    await session.pass(3_000);
    expect([reads(tab), tab.offers]).toEqual([OFFERED, ["reload"]]);
    allIsWell(session);
  });

  it("once they have saved again, a newer version comes by itself as it always does", async () => {
    const { session, tab } = await asked();
    await tab.change(moved(0));
    await session.pass(3_000);
    await tab.change(moved(4));
    await session.pass(10_000);
    await tab.press("mine");
    await session.pass(10_000);
    expect(tab.shown.words).toBe("Saved");
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(8) });
    await session.pass(70_000);
    await isAtRest(session, tab);
    expect([tab.reloads, isHere(tab, 8), revision(session)]).toEqual([0, true, planAt(session).versions.at(-1)?.revision]);
    allIsWell(session);
  });

  it("the colleague saves again before the page has looked: the plan that comes finds nothing of theirs, and is offered too", async () => {
    const { session, tab } = await asked();
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(8) });
    await tab.change(moved(0));
    await tab.page("visible");
    await session.pass(1_000);
    expect([reads(tab), tab.offers]).toEqual([OFFERED, ["reload"]]);
    await session.pass(60_000);
    await isAtRest(session, tab);
    expect([reads(tab), tab.offers, tab.reloads]).toEqual([OFFERED, ["reload"], 0]);
    allIsWell(session);
  });

  it("taken back while the colleague's next version was on its way: what comes finds nothing of theirs, and is offered at once", async () => {
    const { session, tab } = await asked();
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(8) });
    session.answers = false;
    await tab.page("visible");
    const next = async (): Promise<void> => {
      const [sending] = session.wire;
      if (sending === undefined) throw new Error("nothing was asked");
      session.arrive(sending);
      const back = session.wire.find((one) => one.answered === sending.answered);
      if (back !== undefined) session.answer(back);
      await session.settle();
    };
    await next();
    expect(session.wire.map(({ asked: { what } }) => what)).toEqual(["load"]);
    await tab.change(moved(0));
    await next();
    await isAtRest(session, tab);
    expect([reads(tab), tab.offers, tab.reloads]).toEqual([OFFERED, ["reload"], 0]);
    allIsWell(session);
  });

  it("in a tab beside one that has fallen asleep: it is offered there once that tab sends", async () => {
    const session = new Session(annasPlan());
    session.answers = true;
    const [first, second] = [await session.open(PLAN), await session.open(PLAN)];
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    await second.change(moved(3));
    await session.pass(10_000);
    first.sleeps("kept");
    const written = (): string => JSON.stringify([...session.deviceOf(second).kept].filter(([key]) => key.endsWith("/bridge/base")));
    const before = written();
    expect(before).toContain('\\"choice\\":{');
    await second.change(moved(0));
    await session.pass(2_000);
    // Only the tab that sends writes down how the plan stands with the platform.
    expect([reads(second), written()]).toEqual([ASKED, before]);
    await session.pass(60_000);
    expect([reads(second), second.offers]).toEqual([OFFERED, ["reload"]]);
    await first.wakes("visible");
    await session.pass(5_000);
    expect([first, second].map((tab) => [reads(tab), tab.offers])).toEqual([[OFFERED, ["reload"]], [OFFERED, ["reload"]]]);
    allIsWell(session);
  });

  it.each([["mine", ["Saved", 0]], ["theirs", ["Saved", 1]]] as const)("they answer %s in the very moment in which nothing is left to ask: the press is carried out", async (answer, ends) => {
    const { session, tab } = await asked();
    session.answers = false;
    await tab.change(moved(0));
    await tab.press(answer);
    await session.pass(3_000);
    session.answers = true;
    await session.pass(70_000);
    await isAtRest(session, tab);
    expect([[tab.shown.words, tab.reloads], tab.offers.filter((one) => one === "mine" || one === "theirs")]).toEqual([ends, []]);
    allIsWell(session);
  });

  it("in the tab that does not send: both tabs offer the newer version, and both ask once there is something to ask", async () => {
    const session = new Session(annasPlan());
    session.answers = true;
    const [first, second] = [await session.open(PLAN), await session.open(PLAN)];
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    await second.change(moved(3));
    await session.pass(10_000);
    expect([reads(first), reads(second)]).toEqual([ASKED, ASKED]);
    await second.change(moved(0));
    await session.pass(5_000);
    expect([first, second].map((tab) => [reads(tab), tab.offers])).toEqual([[OFFERED, ["reload"]], [OFFERED, ["reload"]]]);
    allIsWell(session);
    await second.change(moved(5));
    await session.pass(10_000);
    expect([first, second].map((tab) => [reads(tab), tab.offers])).toEqual([[ASKED, ["mine", "theirs"]], [ASKED, ["mine", "theirs"]]]);
    allIsWell(session);
  });

  it("with no connection the page says the same, and still offers it once there is one", async () => {
    const { session, tab } = await asked();
    await tab.page("offline");
    await tab.change(moved(0));
    await session.pass(5_000);
    expect(reads(tab)).toBe(OFFERED);
    await tab.page("online");
    await session.pass(130_000);
    expect([reads(tab), tab.offers]).toEqual([OFFERED, ["reload"]]);
    allIsWell(session);
  });
});
