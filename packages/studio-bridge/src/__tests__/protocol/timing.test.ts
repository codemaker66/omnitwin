import { describe, expect, it } from "vitest";
import type { PlanSaveRequest } from "@omnitwin/types/plan-save";
import { added, annasPlan, moved, piece, PLAN } from "../../model/protocol/made-up.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import type { NetworkAnswer } from "../../ports/index.js";
import { allIsWell, isHere, place, reads } from "./at-the-page.js";

const opened = async (server = annasPlan()): Promise<{ readonly session: Session; readonly tab: Tab }> => {
  const session = new Session(server);
  return { session, tab: await session.open(PLAN) };
};
const count = (session: Session, what: "save" | "state" | "load"): number => session.sent(what).length;
const refusal = (status: number, code: string, details?: unknown): NetworkAnswer => ({ kind: "response", status, isJson: true, json: { error: "A sentence.", code, details } });
const answered = (session: Session, answer: NetworkAnswer): void => {
  const [first] = session.wire;
  if (first !== undefined) session.answer(first, answer);
};

describe("when a save goes", () => {
  it("one save a second and a half after the last change, and no later than five seconds after the first", async () => {
    const { session, tab } = await opened();
    await tab.change(moved(1));
    await session.pass(1499);
    expect(count(session, "save")).toBe(0);
    await session.pass(1);
    expect(count(session, "save")).toBe(1);
    for (let at = 2; at < 12; at += 1) {
      await tab.change(moved(at));
      await session.pass(1000);
      expect(count(session, "save"), `${String(at - 1)} s after the first`).toBe(at < 6 ? 1 : at < 11 ? 2 : 3);
    }
    allIsWell(session);
  });

  it("a first change after a quiet half minute waits its second and a half like any other", async () => {
    const { session, tab } = await opened();
    await session.pass(30_000);
    await tab.change(moved(1));
    await session.pass(1499);
    expect(count(session, "save")).toBe(0);
    await session.pass(1);
    expect(count(session, "save")).toBe(1);
  });

  it("three changes for one gesture are one save", async () => {
    const { session, tab } = await opened();
    for (const change of [moved(1), added(3), moved(2)]) await tab.change(change);
    await session.pass(60_000);
    expect(count(session, "save")).toBe(1);
  });

  it("the waits are 1, 2, 5, 15, 30, then 60, and at once when the connection returns", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    for (const [index, seconds] of [1, 2, 5, 15, 30, 60, 60].entries()) {
      const [sending] = session.wire.filter((one) => !one.alone);
      if (sending !== undefined) session.lose(sending, "failed");
      await session.settle();
      await session.pass(seconds * 1000 - 1);
      expect(count(session, "save"), `before wait ${String(index + 1)} is over`).toBe(0);
      await session.pass(1);
      expect(session.wire.filter((one) => one.asked.what === "save")).toHaveLength(1);
      expect(tab.shown.words).toBe(index < 3 ? "Saving" : "Offline: kept on this device");
    }
    const [sending] = session.wire;
    if (sending !== undefined) session.lose(sending, "failed");
    await session.settle();
    session.answers = true;
    await tab.page("online");
    expect([reads(tab), place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });

  it("everything done with no connection is in the one save after it returns", async () => {
    const { session, tab } = await opened();
    tab.online = false;
    await tab.page("offline");
    for (const change of [moved(1), added(3), moved(2), added(4)]) {
      await tab.change(change);
      await session.pass(7000);
      expect(tab.shown.words).toBe("Offline: kept on this device");
    }
    await tab.page("online");
    await session.pass(10_000);
    const kept = session.server.plans[PLAN]?.versions.at(-1)?.document.room.pieces.map((one) => [one.id, one.positionX]);
    expect(kept).toEqual([[piece(1).id, 2], [piece(2).id, 0], [piece(3).id, 0], [piece(4).id, 0]]);
    allIsWell(session);
  });

  it("the connection returns before the request that was out has failed: the next turn comes a second later, not a minute", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    for (const seconds of [1, 2, 5, 15, 30, 60]) {
      const [sending] = session.wire;
      if (sending !== undefined) session.lose(sending, "failed");
      await session.settle();
      await session.pass(seconds * 1000);
    }
    await tab.page("online");
    const [out] = session.wire;
    if (out !== undefined) session.lose(out, "failed");
    session.answers = true;
    await session.settle();
    await session.pass(1000);
    expect([reads(tab), place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });

  it("a wall clock moved back an hour, or on a week, holds nothing back and hurries nothing", async () => {
    for (const by of [-3_600_000, 7 * 86_400_000]) {
      const { session, tab } = await opened();
      await tab.change(moved(2));
      session.wall += by;
      await tab.change(moved(3));
      await session.pass(1499);
      expect(count(session, "save")).toBe(0);
      await session.pass(1);
      expect(count(session, "save")).toBe(1);
      expect(reads(tab)).toBe("Saved");
    }
  });
});

describe("what the platform asks for", () => {
  it("a wait: what goes after it is the newest layout, once, and the words say that saving is paused", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await tab.change(moved(1));
    await session.pass(1500);
    answered(session, refusal(429, "RATE_LIMITED", { retryAfterSeconds: 40 }));
    await session.settle();
    expect(reads(tab)).toBe("Saving is paused for a moment. Kept on this device.");
    session.answers = true;
    await tab.change(moved(2));
    await session.pass(30_000);
    await tab.change(moved(3));
    await session.pass(9999);
    expect(count(session, "save")).toBe(0);
    await session.pass(1);
    expect(session.sent("save").map((asked) => (asked.what === "save" ? (asked.body as PlanSaveRequest).document.room.pieces[0]?.positionX : null))).toEqual([3]);
    expect([reads(tab), place(session)]).toEqual(["Saved", 3]);
  });

  it("the same again: at once three times, and then with the waits", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await tab.change(moved(1));
    await session.pass(1500);
    for (let again = 0; again < 3; again += 1) {
      answered(session, refusal(409, "RETRY"));
      await session.settle();
      expect(session.wire, `after ${String(again + 1)}`).toHaveLength(1);
    }
    answered(session, refusal(409, "RETRY"));
    await session.settle();
    expect(session.wire).toHaveLength(0);
    expect(tab.shown.words).toBe("Saving");
    session.answers = true;
    await session.pass(1000);
    expect(reads(tab)).toBe("Saved");
  });

  it("a request altered on its way is sent once more, and then what it says stands", async () => {
    for (const [answer, words] of [[refusal(400, "FST_ERR_CTP_INVALID_CONTENT_LENGTH"), "This plan could not be saved as it is. Nothing is lost."], [refusal(413, "FST_ERR_CTP_BODY_TOO_LARGE"), "This plan is too large to save from here"]] as const) {
      const { session, tab } = await opened();
      session.answers = false;
      await tab.change(moved(1));
      await session.pass(1500);
      answered(session, answer);
      await session.settle();
      expect([session.wire.length, tab.shown.words]).toEqual([1, "Saving"]);
      answered(session, answer);
      await session.settle();
      expect([session.wire.length, tab.shown.words]).toEqual([0, "Not saved: kept on this device"]);
      expect(tab.shown.detail).toContain(words);
    }
  });

  it("a refused document is not sent again until the plan changes, and is judged again when it does", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await tab.change(moved(400));
    await session.pass(1500);
    answered(session, refusal(422, "PLACEMENT_OUT_OF_BOUNDS", { invalid: [{ index: 0, positionX: 400, positionZ: 1 }] }));
    await session.settle();
    expect(reads(tab)).toBe("Not saved | 1 piece is outside the room as Venviewer has it. Move it in to save.");
    await session.pass(600_000);
    expect(session.wire.filter((one) => one.asked.what === "save")).toEqual([]);
    // Changed and undone before it was looked at: the same document again, and refused still.
    await tab.change(moved(4));
    await tab.undo();
    await session.pass(5000);
    expect([session.wire.filter((one) => one.asked.what === "save"), reads(tab)]).toEqual([[], "Not saved | 1 piece is outside the room as Venviewer has it. Move it in to save."]);
    session.answers = true;
    await tab.change(moved(4));
    await session.pass(5000);
    expect([reads(tab), place(session)]).toEqual(["Saved", 4]);
  });
});

describe("the minute", () => {
  it("while it is Saved and on screen the plan is asked after once a minute, and not while it is hidden", async () => {
    const { session, tab } = await opened();
    await session.pass(180_000);
    expect(count(session, "state")).toBe(3);
    await tab.page("hidden");
    await session.pass(600_000);
    expect(count(session, "state")).toBe(3);
    await tab.page("visible");
    expect(count(session, "state")).toBe(4);
  });

  it("saving is closed and then opens, with the page on screen all along: it is saved within a minute", async () => {
    const { session, tab } = await opened();
    session.act({ type: "switches", switches: { saveRoute: "closed", adoption: "open", newPlans: "open" } });
    await tab.change(moved(3));
    await session.pass(5000);
    expect(reads(tab)).toBe("Not saved: kept on this device | Changes stay on this device");
    session.act({ type: "switches", switches: { saveRoute: "open", adoption: "open", newPlans: "open" } });
    await session.pass(60_000);
    expect([reads(tab), place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });

  it("while saving stays closed the plan is asked after, the save is not sent again, and what is on screen stays as it is", async () => {
    const { session, tab } = await opened();
    session.act({ type: "switches", switches: { saveRoute: "closed", adoption: "open", newPlans: "open" } });
    await tab.change(moved(3));
    await session.pass(120_000);
    const before = tab.statuses.length;
    await session.pass(480_000);
    expect([count(session, "save"), count(session, "state")]).toEqual([1, 10]);
    expect(tab.statuses.slice(before)).toEqual([]);
    allIsWell(session);
  });

  it("a newer version is offered while nothing is unsent, and nothing on screen is touched before the press", async () => {
    const { session, tab } = await opened();
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    await session.pass(60_000);
    expect(reads(tab)).toBe("Saved | A newer version is ready. Reload to open it.");
    expect([tab.offers, tab.shown.reloadOffered, tab.reloads]).toEqual([["reload"], true, 0]);
    await session.pass(600_000);
    expect(tab.reloads).toBe(0);
    await tab.press("reload");
    expect([tab.reloads, reads(tab)]).toEqual([1, "Saved | The newer saved version is open."]);
    allIsWell(session);
  });

  it("with Studio's own word that nothing is under way it comes in by itself, and never while something is", async () => {
    const { session, tab } = await opened();
    await tab.rests(false);
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    await session.pass(300_000);
    expect(tab.reloads).toBe(0);
    await tab.rests(true);
    await session.pass(60_000);
    expect([tab.reloads, isHere(tab, 9), reads(tab)]).toEqual([0, true, "Saved | Changed elsewhere. The newer version is on your screen."]);
  });

  it("an old answer to a state read changes nothing", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await session.pass(60_000);
    const [late] = session.wire;
    if (late === undefined) throw new Error("The plan was not asked after");
    session.arrive(late);
    await tab.change(moved(3));
    await session.pass(1500);
    const save = session.wire.find((one) => one.asked.what === "save");
    if (save === undefined) throw new Error("Nothing was sent");
    session.arrive(save);
    session.answer(session.wire.find((one) => one.asked.what === "save") ?? save);
    await session.settle();
    session.answer(session.wire.find((one) => one.asked.what === "state") ?? late);
    await session.settle();
    expect([reads(tab), session.wire]).toEqual(["Saved", []]);
  });
});
