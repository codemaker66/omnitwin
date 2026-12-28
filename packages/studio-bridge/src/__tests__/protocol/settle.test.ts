import { describe, expect, it } from "vitest";
import type { PlanSaveRequest } from "@omnitwin/types/plan-save";
import { planSaveIdKind } from "@omnitwin/types/plan-save-id";
import type { BridgeRecordV1 } from "../../core/records/types.js";
import { deviceKey, scopeOf } from "../../core/records/scope.js";
import { added, annasPlan, documentOf, moved, piece, PLAN, planOf, worded } from "../../model/protocol/made-up.js";
import { serverWith, VENUE, type Asked } from "../../model/protocol/server.js";
import { Session, type Sending, type Tab } from "../../model/protocol/session.js";
import { allIsWell, place, placeHere, reads, revision, standing } from "./at-the-page.js";

// A save nobody answered (contract 4.4): it is settled before anything is judged, and never by a guess.

const recordOf = (session: Session, tab: Tab, person = "anna"): BridgeRecordV1 =>
  JSON.parse(session.deviceOf(tab).kept.get(deviceKey(scopeOf(person, VENUE.id, PLAN), "bridge", "base")) ?? "null") as BridgeRecordV1;
const saves = (session: Session): readonly Extract<Asked, { readonly what: "save" }>[] => session.sent("save").filter((asked) => asked.what === "save");
const bodyOf = (asked: Extract<Asked, { readonly what: "save" }> | undefined): PlanSaveRequest => asked?.body as PlanSaveRequest;

/** A plan open, one piece moved to 3, and the save of it on the wire. */
async function sending(server = annasPlan()): Promise<{ readonly session: Session; readonly tab: Tab; readonly save: Sending }> {
  const session = new Session(server);
  const tab = await session.open(PLAN);
  session.answers = false;
  await tab.change(moved(3));
  await session.pass(1500);
  const [save] = session.wire;
  if (save === undefined) throw new Error("Nothing was sent");
  return { session, tab, save };
}

describe("a save nobody answered", () => {
  it("the browser froze the page after the save had landed, and it is refused when it is sent again: its id is kept, and it is settled", async () => {
    const { session, tab, save } = await sending();
    session.arrive(save);
    await tab.page("restored");
    const [again] = session.wire.filter((one) => !one.alone && one.answer === null);
    if (again === undefined) throw new Error("It was not sent again");
    session.answer(again, { kind: "response", status: 429, isJson: true, json: { error: "Too many.", code: "RATE_LIMITED", details: { retryAfterSeconds: 3 } } });
    await session.settle();
    expect(recordOf(session, tab).unanswered.map((one) => one.saveId)).toEqual([save.asked.what === "save" ? save.asked.saveId : ""]);
    session.answers = true;
    await session.pass(10_000);
    expect([reads(tab), place(session), revision(session)]).toEqual(["Saved", 3, 2]);
    allIsWell(session);
  });

  it("the page closed before the save arrived, and the same save is told to wait when the plan is open again: its id is kept, and what lands late is known for theirs", async () => {
    const { session, tab, save } = await sending();
    await tab.reopen();
    const load = session.wire.find((one) => one.asked.what === "load");
    if (load !== undefined) session.arrive(load);
    const read = session.wire.find((one) => one.asked.what === "load");
    if (read !== undefined) session.answer(read);
    await session.settle();
    const again = session.wire.find((one) => one.asked.what === "save" && !one.alone);
    if (again === undefined) throw new Error("It was not sent again");
    session.answer(again, { kind: "response", status: 429, isJson: true, json: { error: "Too many.", code: "RATE_LIMITED", details: { retryAfterSeconds: 3 } } });
    await session.settle();
    expect(recordOf(session, tab).unanswered.map((one) => one.saveId)).toEqual([save.asked.what === "save" ? save.asked.saveId : ""]);
    const late = session.wire.find((one) => one.alone);
    if (late !== undefined) session.arrive(late);
    expect([place(session), revision(session)]).toEqual([3, 2]);
    await tab.change(moved(4));
    session.answers = true;
    await session.pass(10_000);
    expect([reads(tab), place(session), revision(session)]).toEqual(["Saved", 4, 3]);
    allIsWell(session);
  });

  it("saving is closed after an earlier sending was stored, and nobody had heard: sent again it is answered as stored all the same", async () => {
    const { session, tab, save } = await sending();
    session.arrive(save);
    session.lose(session.wire[0] ?? save);
    await session.settle();
    session.act({ type: "switches", switches: { saveRoute: "closed", adoption: "open", newPlans: "open" } });
    session.answers = true;
    await session.pass(2000);
    expect([reads(tab), place(session), revision(session), recordOf(session, tab).unanswered]).toEqual(["Saved", 3, 2, []]);
    allIsWell(session);
  });

  it("saving is closed before an earlier sending arrives: its id is kept, and it is settled when saving opens", async () => {
    const { session, tab, save } = await sending();
    session.lose(save, "failed");
    await session.settle();
    session.act({ type: "switches", switches: { saveRoute: "closed", adoption: "open", newPlans: "open" } });
    session.answers = true;
    await session.pass(2000);
    expect([tab.shown.cause, recordOf(session, tab).unanswered.length]).toEqual(["saving-not-open", 1]);
    session.act({ type: "switches", switches: { saveRoute: "open", adoption: "open", newPlans: "open" } });
    await session.pass(61_000);
    expect([reads(tab), place(session), revision(session)]).toEqual(["Saved", 3, 2]);
    allIsWell(session);
  });

  it("the plan is sent to the venue with an earlier sending still on its way: it is not taken for lost, and lands once the plan is withdrawn", async () => {
    const { session, tab, save } = await sending();
    session.lose(save);
    await session.settle();
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await session.pass(1000);
    for (const what of ["save", "load"] as const) {
      const asked = session.wire.find((one) => one.asked.what === what && !one.alone);
      if (asked !== undefined) session.arrive(asked);
      const answered = session.wire.find((one) => one.asked.what === what && one.answer !== null);
      if (answered !== undefined) session.answer(answered);
      await session.settle();
    }
    expect([tab.shown.words, recordOf(session, tab).unanswered.length]).toEqual(["Changed elsewhere", 1]);
    session.act({ type: "review", planId: PLAN, status: "withdrawn" });
    const [first] = session.wire.filter((one) => one.alone);
    if (first !== undefined) session.arrive(first);
    expect(place(session)).toBe(3);
    session.answers = true;
    await session.pass(61_000);
    expect([reads(tab), revision(session), recordOf(session, tab).unanswered]).toEqual(["Saved", 2, []]);
    allIsWell(session);
  });

  it("while the page is open it is repeated letter for letter, and what was done since goes after it", async () => {
    const { session, tab, save } = await sending();
    session.arrive(save);
    session.lose(session.wire[0] ?? save);
    await session.settle();
    await tab.change(moved(4));
    await session.pass(1000);
    const [first, second] = saves(session);
    expect(second).toEqual(first);
    session.answers = true;
    await session.pass(10_000);
    expect(saves(session).map((asked) => [bodyOf(asked).expectedRevision, bodyOf(asked).document.room.pieces[0]?.positionX])).toEqual([[1, 3], [1, 3], [2, 4]]);
    expect([reads(tab), place(session), revision(session)]).toEqual(["Saved", 4, 3]);
    allIsWell(session);
  });

  it("the page closed, and it had landed: it is what the work is made from, and nothing is asked", async () => {
    const { session, tab, save } = await sending();
    session.arrive(save);
    session.answers = true;
    await tab.reopen();
    expect(reads(tab)).toBe("Saved");
    expect([revision(session), recordOf(session, tab).unanswered]).toEqual([2, []]);
    allIsWell(session);
  });

  it("the page closed, the change undone, and the save arrives after all: the undone change does not come back", async () => {
    const { session, tab } = await sending();
    await tab.undo();
    await tab.reopen();
    session.answers = true;
    await session.settle();
    // The platform holds the change, and the device the room without it: that is a change nobody has saved yet.
    expect([place(session), placeHere(tab), reads(tab)]).toEqual([3, 0, "Saving | Restored changes on this device."]);
    await session.pass(10_000);
    expect([reads(tab), place(session)]).toEqual(["Saved", 0]);
    allIsWell(session);
  });

  it("the page closed, the change undone, and the plan is read before the save arrives: it is asked after by its id, though the room is the saved one", async () => {
    const { session, tab, save } = await sending();
    await tab.undo();
    await tab.reopen();
    const load = session.wire.find((one) => one.asked.what === "load");
    if (load !== undefined) session.arrive(load);
    const back = session.wire.find((one) => one.asked.what === "load");
    if (back !== undefined) session.answer(back);
    session.answers = true;
    await session.settle();
    expect(bodyOf(saves(session)[1]).previousSaveIds).toEqual([save.asked.what === "save" ? save.asked.saveId : ""]);
    await session.pass(10_000);
    expect([reads(tab), place(session)]).toEqual(["Saved", 0]);
    allIsWell(session);
  });

  it("it landed and somebody saved on top of it: a true clash, and the person is asked", async () => {
    const { session, tab, save } = await sending();
    session.arrive(save);
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    await tab.change(moved(4));
    session.answers = true;
    await tab.reopen();
    expect([tab.shown.words, tab.offers]).toEqual(["Changed elsewhere", ["mine", "theirs"]]);
    allIsWell(session);
  });

  it("it landed, somebody saved on top of it, and nothing was changed here since: theirs is brought in, and nothing is asked", async () => {
    const { session, tab, save } = await sending();
    session.arrive(save);
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    session.answers = true;
    await tab.reopen();
    // The answer comes while Studio runs, so the newer version waits for a reload.
    await session.pass(5000);
    if (tab.offers.includes("reload")) await tab.press("reload");
    expect([tab.shown.words, standing(session).room.pieces.length, tab.plan?.store.read("room")?.includes(piece(9).id)]).toEqual(["Saved", 3, true]);
    allIsWell(session);
  });

  it("the platform keeps no record of it any more: the work stays unsent, and the person chooses", async () => {
    const { session, tab, save } = await sending();
    session.arrive(save);
    session.act({ type: "purge-save-records", planId: PLAN });
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    session.answers = true;
    await tab.reopen();
    await session.pass(5000);
    expect([tab.shown.words, tab.offers, placeHere(tab)]).toEqual(["Changed elsewhere", ["mine", "theirs"], 3]);
    allIsWell(session);
  });

  it.each(["with the last change standing", "with all of it undone"] as const)("the twenty-first: the oldest id goes, its texts stay, and none landed counts as cannot say, %s", async (now) => {
    const plan = documentOf(piece(1, { label: "The band" }), piece(2));
    const session = new Session(serverWith([planOf(plan)]));
    const tab = await session.open(PLAN);
    session.answers = false;
    for (let count = 1; count <= 21; count += 1) {
      await tab.change(count === 1 ? worded(1, { label: "Only in the first" }) : (document) => worded(1, { label: "The band" })(moved(count)(document)));
      await session.pass(1500);
      session.wire = [];
      await tab.reopen();
      for (const load of session.wire.filter((one) => one.asked.what === "load")) {
        session.arrive(load);
        session.answer(session.wire.find((one) => one.answered === load.answered) ?? load);
      }
      await session.settle();
      session.wire = [];
    }
    const record = recordOf(session, tab);
    expect(record.unanswered).toHaveLength(20);
    expect(record.dropped.any).toBe(true);
    expect(record.dropped.texts.map((text) => text.text)).toContain("Only in the first");
    if (now === "with all of it undone") await tab.change(() => plan);
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    session.answers = true;
    await tab.reopen();
    await session.pass(20_000);
    expect([tab.shown.words, tab.offers]).toEqual(["Changed elsewhere", ["mine", "theirs"]]);
    allIsWell(session);
  });

  it("a copy read without notes that carries one goes under a random id, and the id is on the device before it goes", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { notes: "Kept from this reader" }), piece(2)), { owner: null })]));
    const tab = await session.open(PLAN, { person: null });
    expect(tab.plan?.held.ids()).toEqual([piece(1).id]);
    session.answers = false;
    await tab.change(worded(2, { notes: "A guess" }));
    await session.pass(1500);
    const [save] = saves(session);
    expect(planSaveIdKind(save?.saveId ?? "")).toBe("random");
    expect(recordOf(session, tab, "anonymous").unanswered.map((one) => one.saveId)).toEqual([save?.saveId]);
    session.answers = true;
    await session.pass(10_000);
    expect(reads(tab)).toContain("Saved");
    expect(standing(session).room.pieces.map((one) => one.notes)).toEqual(["Kept from this reader", "A guess"]);
    // The note is the platform's now. It is not sent again, and the piece it is on is held like the first.
    await tab.change(added(5));
    await session.pass(5000);
    expect(bodyOf(saves(session).at(-1)).document.room.pieces.map((one) => one.notes ?? null)).toEqual([null, null, null]);
    expect(standing(session).room.pieces.map((one) => one.notes ?? null)).toEqual(["Kept from this reader", "A guess", null]);
  });
});
