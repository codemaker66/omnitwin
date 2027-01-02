import { LAYOUT_LIVE_SUPPORT_NAME } from "@omnitwin/types/layout-live";
import { describe, expect, it } from "vitest";
import { CompanyPage, initialsOf, othersAmong } from "../../core/protocol/company.js";
import { COMPANY_WORDS } from "../../core/protocol/words.js";
import { annasPlan, moved, PLAN } from "../../model/protocol/made-up.js";
import type { ServerPlan, ServerState } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import type { LineHears, TokenAnswer } from "../../ports/index.js";
import { allIsWell, place, reads } from "./at-the-page.js";

// Who else has a plan open. Ben, Cora and Dora work at the venue, Hal sets out its rooms, and Anna is its customer.

const NAMES = { anna: "Anna Lee", ben: "Ben Fox", cora: "Cora Lund", dora: "Dora Mills", hal: "Hal Gray", vera: "Vera Platt" };
const venues = (more: Partial<Omit<ServerState, "plans">> = {}, plan: Partial<ServerPlan> = {}): ServerState => annasPlan(plan, { staff: ["ben", "cora", "dora", "hal"], held: ["hal"], platform: ["vera"], names: NAMES, ...more });
const shown = (tab: Tab): string | null => tab.plan?.company.get().line ?? null;
const at = (session: Session, device: number, person: string | null = ["ben", "cora", "dora", "hal"][device] ?? null, online = true): Promise<Tab> => session.open(PLAN, { device, person, online });
const two = async (server = venues()): Promise<{ readonly session: Session; readonly ben: Tab; readonly cora: Tab }> => {
  const session = new Session(server);
  return { session, ben: await at(session, 0), cora: await at(session, 1) };
};
const leaves = (session: Session, tab: Tab): Promise<void> => {
  tab.close();
  return session.settle();
};
const WITH_CORA = "Cora Lund is also in this plan.", WITH_BEN = "Ben Fox is also in this plan.";
/** Everything that stands on the devices and in their tabs. */
const kept = (session: Session): string => JSON.stringify([session.devices.map((device) => Object.entries(device).map(([name, held]: [string, unknown]) => [name, held instanceof Map ? Array.from(held as Map<unknown, unknown>) : held])), session.tabs.map((tab) => [...tab.tabStore])]);

describe("who else has this plan open", () => {
  it("is seen by two of the venue's people of each other, at once and with nothing pressed", async () => {
    const { session, ben, cora } = await two();
    expect([shown(ben), shown(cora), ben.plan?.company.get().people]).toEqual([WITH_CORA, WITH_BEN, [{ name: "Cora Lund", initials: "CL" }]]);
    await session.pass(600_000);
    expect([shown(ben), shown(cora), session.live.asked.length]).toEqual([WITH_CORA, WITH_BEN, 2]);
    allIsWell(session);
  });

  it("is over a moment after they have closed the page, and goes on without a break where they only load it again", async () => {
    const { session, ben, cora } = await two(), heard: (string | null)[] = [];
    ben.plan?.company.subscribe(({ line }) => { heard.push(line); });
    await cora.reopen();
    await session.pass(60_000);
    expect([shown(ben), shown(cora), heard]).toEqual([WITH_CORA, WITH_BEN, [WITH_CORA]]);
    await leaves(session, cora);
    await session.pass(9000);
    expect(shown(ben)).toBe(WITH_CORA);
    await session.pass(2000);
    expect([shown(ben), ben.plan?.company.get().people, heard]).toEqual([null, [], [WITH_CORA, null]]);
  });

  it("shows who comes while somebody else is just going", async () => {
    const { session, ben, cora } = await two();
    await leaves(session, cora);
    await session.pass(5000);
    await at(session, 2);
    // At once, and beside whoever may be back in a moment.
    expect(shown(ben)).toBe("Cora Lund and Dora Mills are also in this plan.");
    await session.pass(6000);
    expect(shown(ben)).toBe("Dora Mills is also in this plan.");
  });

  it("is not who was here an hour ago, where the computer has slept behind another page", async () => {
    for (const isTold of [true, false]) {
      const { session, ben, cora } = await two();
      await ben.page("hidden");
      ben.sleeps("kept");
      if (!isTold) session.live.cut("tab 1, opened 1 times,");
      await leaves(session, cora);
      await session.pass(3_600_000);
      await ben.wakes("visible");
      expect([isTold, shown(ben)]).toEqual([isTold, null]);
      await session.pass(3000);
      await at(session, 2);
      expect([isTold, shown(ben)]).toEqual([isTold, "Dora Mills is also in this plan."]);
    }
  });

  it("does not ask without end for a line that the platform gives and takes away again", async () => {
    const { session, ben } = await two(venues({ staff: ["ben", "cora"] })), before = session.live.asked.length;
    for (let second = 0; second < 600; second += 1) {
      session.live.restarts();
      await session.pass(1000);
    }
    // Two pages ask, each after 2, 4, 8, 16 and 30 seconds, and then once a minute.
    expect(session.live.asked.length - before).toBeLessThan(32);
    expect(ben.reloads).toBe(0);
  });

  it("counts a page that was opened behind another for no longer than one that is put away", async () => {
    const session = new Session(venues()), ben = await at(session, 0), cora = await at(session, 1);
    cora.visible = false;
    await cora.reopen();
    await session.pass(100_000);
    expect(shown(ben)).toBe(WITH_CORA);
    await session.pass(60_000);
    expect(shown(ben)).toBe(null);
  });

  it("counts a person once, in however many tabs and on however many devices, and nobody as their own company", async () => {
    const { session, ben, cora } = await two();
    await at(session, 1);
    await at(session, 2, "cora");
    await at(session, 0);
    expect([shown(ben), shown(cora), ben.plan?.company.get().people.length]).toEqual([WITH_CORA, WITH_BEN, 1]);
  });

  it("names whoever came first first, also once they have opened it again elsewhere", async () => {
    const { session, ben } = await two();
    await session.pass(1000);
    await at(session, 2);
    await session.pass(1000);
    await at(session, 3, "cora");
    expect(shown(ben)).toBe("Cora Lund and Dora Mills are also in this plan.");
  });

  it("also shows who only sets out the room, and somebody of the platform's", async () => {
    const { session, ben, cora } = await two();
    const hal = await at(session, 3);
    await at(session, 4, "vera");
    expect([shown(ben), shown(hal)]).toEqual(["Cora Lund, Hal Gray and Venviewer support are also in this plan.", "Ben Fox, Cora Lund and Venviewer support are also in this plan."]);
    expect(cora.reloads).toBe(0);
  });

  it("is told to no customer, and no line is asked for in their name or for somebody who is not signed in", async () => {
    const session = new Session(venues({}, { owner: null }));
    const ben = await at(session, 0), nobody = await at(session, 5, null);
    await session.pass(200_000);
    expect([shown(ben), nobody.plan === null, nobody.plan === null ? null : shown(nobody), session.live.asked.length]).toEqual([null, false, null, 1]);
    const annas = new Session(annasPlan()), anna = await annas.open(PLAN);
    await annas.pass(200_000);
    expect([shown(anna), annas.live.asked.length]).toEqual([null, 0]);
  });

  it("goes at once when they sign out in another tab", async () => {
    const { session, ben, cora } = await two();
    await session.signIn(0, { kind: "signed-out" });
    expect(ben.plan === null ? null : shown(ben)).toBe(null);
    await session.pass(11_000);
    expect(shown(cora)).toBe(null);
  });

  it("comes back by itself after a release of the platform, and nobody is taken for gone over it", async () => {
    const { session, ben, cora } = await two(), seen: (string | null)[] = [];
    ben.plan?.company.subscribe(({ line }) => { seen.push(line); });
    session.live.restarts();
    await session.settle();
    expect([shown(ben), shown(cora)]).toEqual([WITH_CORA, WITH_BEN]);
    await session.pass(3000);
    expect([shown(ben), shown(cora), session.live.asked.length]).toEqual([WITH_CORA, WITH_BEN, 4]);
    expect(new Set(seen)).toEqual(new Set([WITH_CORA]));
  });

  it("shows nobody while the platform gives no line, asks ever more rarely, and holds nothing up", async () => {
    const { session, ben } = await two();
    session.live.restarts(true);
    await session.settle();
    await session.pass(6000);
    expect([shown(ben), session.live.asked.length]).toEqual([null, 6]);
    await ben.change(moved(3));
    await session.pass(3_600_000);
    expect([place(session), reads(ben), session.live.asked.length]).toEqual([3, "Saved", 130]);
    session.live.isDown = false;
    await session.pass(60_000);
    expect(shown(ben)).toBe(WITH_CORA);
  });

  it("is as quick about the next fault as about the first, once it has been back", async () => {
    const { session, ben } = await two();
    session.live.restarts(true);
    await session.settle();
    await session.pass(600_000);
    session.live.isDown = false;
    await session.pass(61_000);
    expect(shown(ben)).toBe(WITH_CORA);
    // The line has stood for as long as it takes to ask it once.
    await session.pass(21_000);
    session.live.restarts();
    await session.settle();
    const before = session.live.asked.length;
    await session.pass(2500);
    expect([shown(ben), session.live.asked.length - before]).toEqual([WITH_CORA, 2]);
  });

  it("does not wait for the word that its line has gone where the browser brings the page back", async () => {
    const { session, ben, cora } = await two();
    session.live.cut("tab 2, opened 1 times,");
    await session.pass(1000);
    await cora.page("restored");
    expect([session.live.asked.length, shown(ben), shown(cora)]).toEqual([3, WITH_CORA, WITH_BEN]);
  });

  it("finds out within about a minute that its line is dead, though nobody says so", async () => {
    const { session, ben, cora } = await two();
    await leaves(session, cora);
    const again = await at(session, 1);
    session.live.cut("tab 1, opened 1 times,");
    await session.pass(70_000);
    expect([shown(ben), shown(again), session.live.asked.filter(({ from }) => from.startsWith("tab 1,")).length]).toEqual([WITH_CORA, WITH_BEN, 2]);
  });

  it("leaves when nobody has looked at the page for two minutes, and is back when they do", async () => {
    const { session, ben, cora } = await two();
    await cora.page("hidden");
    await session.pass(100_000);
    expect(shown(ben)).toBe(WITH_CORA);
    await session.pass(50_000);
    expect([shown(ben), shown(cora)]).toEqual([null, null]);
    await session.pass(3_600_000);
    expect(session.live.asked.length).toBe(2);
    await cora.page("visible");
    expect([shown(ben), shown(cora)]).toEqual([WITH_CORA, WITH_BEN]);
  });

  it("counts a page that is looked at now and then as looked at", async () => {
    const { session, ben, cora } = await two();
    for (let turn = 0; turn < 5; turn += 1) {
      await cora.page("hidden");
      await session.pass(90_000);
      await cora.page("visible");
      await session.pass(1000);
    }
    expect([shown(ben), session.live.asked.length]).toEqual([WITH_CORA, 2]);
  });

  it("is asked for anew by a page that the browser brings back", async () => {
    const { session, ben, cora } = await two();
    cora.sleeps("kept");
    await session.pass(120_000);
    expect(shown(ben)).toBe(null);
    await cora.wakes("restored");
    await session.pass(3000);
    expect([shown(ben), shown(cora), session.live.asked.length]).toEqual([WITH_CORA, WITH_BEN, 3]);
  });

  it("is nobody without a connection, and as before once it is there again", async () => {
    const { session, ben, cora } = await two();
    await ben.page("offline");
    expect([shown(ben), shown(cora)]).toEqual([null, WITH_BEN]);
    await session.pass(90_000);
    expect(shown(cora)).toBe(null);
    await ben.page("online");
    expect([shown(ben), shown(cora)]).toEqual([WITH_CORA, WITH_BEN]);
  });

  it("stands nowhere but on the page", async () => {
    const { session, ben } = await two();
    await ben.change(moved(3));
    await session.pass(70_000);
    expect([shown(ben), kept(session).includes("Lund"), JSON.stringify(session.asked).includes("Lund")]).toEqual([WITH_CORA, false, false]);
  });

  it("ends for whoever has lost their place at the venue, and is asked for again long after and not before", async () => {
    const { session, ben, cora } = await two();
    // The plan is hers by now, so that she still has it: only her place at the venue is gone.
    session.server = { ...session.server, staff: ["ben"] };
    session.live.sweeps();
    await session.settle();
    expect(shown(cora)).toBe(null);
    await session.pass(11_000);
    expect([shown(ben), shown(cora), session.live.asked.length]).toEqual([null, null, 2]);
  });

  it("asks once more, ten minutes later, where the platform has said nothing for a minute", async () => {
    const { session, ben } = await two(venues({ staff: ["ben", "cora"] }));
    const before = session.live.asked.length;
    // Ben may open the plan still, and the line says nothing to him.
    session.live.isSilent = true;
    session.live.restarts();
    await session.settle();
    await session.pass(65_000);
    expect([shown(ben), session.live.asked.length - before]).toEqual([null, 2]);
    await session.pass(500_000);
    expect(session.live.asked.length - before).toBe(2);
    session.live.isSilent = false;
    await session.pass(200_000);
    expect(shown(ben)).toBe(WITH_CORA);
  });

  it("asks for a new sign-in where the one it had was not taken, and only there", async () => {
    const { session, ben, cora } = await two(), afresh = session.askedAfresh;
    session.tokens.set(1, { kind: "token", token: "one that has run out" });
    session.live.restarts();
    await session.settle();
    await session.pass(2500);
    // Nor is the new one taken: nobody knows then who is there.
    expect([session.askedAfresh - afresh, shown(cora)]).toEqual([1, null]);
    session.tokens.delete(1);
    await session.pass(5000);
    expect([session.askedAfresh - afresh, shown(ben), shown(cora)]).toEqual([2, WITH_CORA, WITH_BEN]);
  });

  it("tells Studio once of each change, and a Studio that fails over it harms nothing", async () => {
    const session = new Session(venues()), ben = await at(session, 0), heard: (string | null)[] = [];
    let isTold = false;
    ben.plan?.company.subscribe(() => {
      if (isTold) throw new Error("Studio failed");
      isTold = true;
    });
    const stop = ben.plan?.company.subscribe(({ line }) => { heard.push(line); });
    const cora = await at(session, 1);
    await session.pass(300_000);
    await leaves(session, cora);
    await session.pass(11_000);
    stop?.();
    await at(session, 2);
    expect(heard).toEqual([null, WITH_CORA, null]);
  });
});

describe("what was asked for an earlier moment", () => {
  const made = () => {
    const given: ((answer: TokenAnswer) => void)[] = [], afresh: boolean[] = [], lines: { readonly planId: string; readonly hears: LineHears; isClosed: boolean }[] = [];
    const page = new CompanyPage({
      token: (fresh) => new Promise((give) => { afresh.push(fresh); given.push(give); }), now: () => 0, wait: () => undefined, changed: () => undefined,
      line: { chance: () => 1, open: (planId, hears) => {
        const one = { planId, hears, isClosed: false };
        lines.push(one);
        return { say: () => undefined, close: () => { one.isClosed = true; } };
      } },
    });
    return { page, given, afresh, lines };
  };
  const give = async (to: ((answer: TokenAnswer) => void) | undefined): Promise<void> => {
    to?.({ kind: "token", token: "t" });
    await Promise.resolve();
    await Promise.resolve();
  };
  const hello = (name: string): unknown => ({ type: "live.hello", connectionId: "1", participants: [{ connectionId: "1", userId: "a", name: "Ben Fox", joinedAtMs: 1 }, { connectionId: "2", userId: "b", name, joinedAtMs: 2 }] });

  it("a sign-in that comes once nobody is to be shown any more opens no line", async () => {
    const { page, given, lines } = made();
    page.wants("one");
    page.wants(null);
    await give(given[0]);
    expect(lines).toEqual([]);
  });

  it("a sign-in that has run out is asked for anew at once, and only once", async () => {
    const { page, given, afresh, lines } = made();
    page.wants("one");
    await give(given[0]);
    lines[0]?.hears.heard({ type: "error", code: "UNAUTHORIZED" });
    expect([afresh, lines[0]?.isClosed]).toEqual([[false, true], true]);
    await give(given[1]);
    lines[1]?.hears.heard({ type: "error", code: "UNAUTHORIZED" });
    expect([afresh, lines.length, lines[1]?.isClosed]).toEqual([[false, true], 2, true]);
  });

  it("one that was taken anew is not asked for anew the next time", async () => {
    const { page, given, afresh, lines } = made();
    page.wants("one");
    await give(given[0]);
    lines[0]?.hears.heard({ type: "error", code: "UNAUTHORIZED" });
    await give(given[1]);
    lines[1]?.hears.heard(hello("Cora Lund"));
    lines[1]?.hears.closed();
    page.waited();
    expect([afresh, page.now.line]).toEqual([[false, true, false], "Cora Lund is also in this plan."]);
  });

  it("what the line of another plan still says is not heard", async () => {
    const { page, given, lines } = made();
    page.wants("one");
    await give(given[0]);
    page.wants("another");
    await give(given[1]);
    lines[0]?.hears.heard(hello("Cora Lund"));
    expect([lines.map(({ planId, isClosed }) => [planId, isClosed]), page.now.line]).toEqual([[["one", true], ["another", false]], null]);
    lines[0]?.hears.closed();
    lines[1]?.hears.heard(hello("Dora Mills"));
    expect([lines[1]?.isClosed, page.now.line]).toEqual([false, "Dora Mills is also in this plan."]);
  });
});

describe("what comes over the line", () => {
  const one = (connectionId: string, userId: string, name: string, joinedAtMs: number): unknown => ({ connectionId, userId, name, role: "staff", view: null, joinedAtMs });

  it("is read by itself: what is no person is nobody, and with nobody known to sit here nobody is shown", () => {
    expect(othersAmong([one("1", "a", "Ben Fox", 1), one("2", "b", " Cora Lund ", 2), { connectionId: "3" }, null, "4", one("5", "c", "  ", 3)], "1")).toEqual([{ who: "b", name: "Cora Lund", initials: "CL" }]);
    expect([othersAmong([one("2", "b", "Cora Lund", 2)], "1"), othersAmong(undefined, "1"), othersAmong({ length: 1 }, "1")]).toEqual([[], [], []]);
  });

  it("gives two people of one name two places, and the platform's own people one between them", () => {
    expect(othersAmong([one("1", "a", "Ben Fox", 1), one("2", "b", "Sam Hill", 3), one("3", "c", "Sam Hill", 2)], "1").length).toBe(2);
    expect(othersAmong([one("1", "a", "Ben Fox", 1), one("2", "b", LAYOUT_LIVE_SUPPORT_NAME, 3), one("3", "c", LAYOUT_LIVE_SUPPORT_NAME, 2)], "1").map(({ name }) => name)).toEqual(["Venviewer support"]);
    expect(COMPANY_WORDS.support).toBe(LAYOUT_LIVE_SUPPORT_NAME);
  });

  it("has two letters for a name, or one", () => {
    expect(["Cora Lund", "cora van der lund", "Cora", "Ødegård Åse", "𝒜lan Gray", " ", "Venviewer support"].map(initialsOf)).toEqual(["CL", "CL", "C", "ØÅ", "𝒜G", "", "VS"]);
  });

  it("is said in one sentence, however many they are", () => {
    const names = ["Ben Fox", "Cora Lund", "Dora Mills", "Hal Gray", "Vera Platt"];
    expect([1, 2, 3, 4, 5].map((count) => COMPANY_WORDS.also(names.slice(0, count)))).toEqual([
      "Ben Fox is also in this plan.",
      "Ben Fox and Cora Lund are also in this plan.",
      "Ben Fox, Cora Lund and Dora Mills are also in this plan.",
      "Ben Fox, Cora Lund, Dora Mills and Hal Gray are also in this plan.",
      "Ben Fox, Cora Lund, Dora Mills and 2 others are also in this plan.",
    ]);
  });
});
