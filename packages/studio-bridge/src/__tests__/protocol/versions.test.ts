import { describe, expect, it } from "vitest";
import { annasPlan, moved, PLAN } from "../../model/protocol/made-up.js";
import { Session } from "../../model/protocol/session.js";
import type { NetworkAnswer } from "../../ports/index.js";
import { allIsWell, place, placeHere, reads } from "./at-the-page.js";

// A page that has been open since before the platform changed, and one that is behind it.

const response = (json: unknown, status = 200): NetworkAnswer => ({ kind: "response", status, isJson: true, json });

describe("an answer of a shape this bridge does not know", () => {
  it.each<[string, NetworkAnswer]>([
    ["a save's 200 with nothing in it", response({ data: {} })],
    ["a clash without its details", response({ error: "Changed.", code: "REVISION_CONFLICT" }, 409)],
    ["words removed without their count", response({ error: "Removed.", code: "WORDS_REMOVED" }, 409)],
    ["a 409 with a code nobody here has heard of", response({ error: "New.", code: "A_NEW_CODE" }, 409)],
    ["a 418", response({ error: "New.", code: "A_NEW_CODE" }, 418)],
  ])("%s: it is no answer, never a refusal, and the same save goes again", async (_name, answer) => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    const [sending] = session.wire;
    if (sending !== undefined) session.answer(sending, answer);
    await session.settle();
    expect([tab.shown.words, session.wire.length]).toEqual(["Saving", 0]);
    session.answers = true;
    await session.pass(1000);
    expect([reads(tab), place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });
});

describe("a document this page cannot read", () => {
  async function newer(change: boolean): Promise<{ readonly session: Session; readonly answer: NetworkAnswer }> {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    if (change) await tab.change(moved(3));
    const [first] = session.log;
    if (first?.answer.kind !== "response") throw new Error("The plan was not loaded");
    const { data } = first.answer.json as { readonly data: { readonly document: object; readonly limits: object } };
    return { session, answer: response({ data: { ...data, document: { ...data.document, schema: "venviewer.plan-document.v9", newThing: true } } }) };
  }

  it("with the work on this device: it opens to look at, says to reload, and none of it is sent", async () => {
    const { session, answer } = await newer(true);
    const [tab] = session.tabs;
    if (tab === undefined) throw new Error("No tab");
    session.answers = false;
    await tab.reopen();
    const [load] = session.wire;
    if (load !== undefined) session.answer(load, answer);
    await session.settle();
    expect(tab.outcome).toMatchObject({ kind: "newer", words: "Reload to continue" });
    expect([tab.shown.words, tab.shown.readOnly?.reason, placeHere(tab)]).toEqual(["Not saved: kept on this device", "newer-document", 3]);
    await session.pass(600_000);
    expect(session.sent("save")).toEqual([]);
    allIsWell(session);
  });

  it("with nothing here: Studio is not started", async () => {
    const { answer } = await newer(false);
    const session = new Session(annasPlan());
    session.answers = false;
    const tab = await session.open(PLAN);
    const [load] = session.wire;
    if (load !== undefined) session.answer(load, answer);
    await session.settle();
    expect(tab.outcome).toMatchObject({ kind: "newer", plan: null, actions: [{ id: "reload" }] });
  });
});
