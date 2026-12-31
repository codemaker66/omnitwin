import { describe, expect, it } from "vitest";
import type { BridgeRecordV1 } from "../../core/records/types.js";
import { annasPlan, moved, PLAN } from "../../model/protocol/made-up.js";
import { heldHere } from "../../model/protocol/records.js";
import { VENUE } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { allIsWell, place, placeHere, reads, revision } from "./at-the-page.js";

// Studio may say something at any moment, also while it is being told something: it draws anew at once, says its signs
// and is at rest. The bridge is in the middle of a step just then, and what it has still to do is older than what it hears.

const opened = async (): Promise<{ readonly session: Session; readonly tab: Tab }> => {
  const session = new Session(annasPlan(), { speaks: true });
  return { session, tab: await session.open(PLAN) };
};
const saving = (session: Session, saveRoute: "open" | "closed"): void => { session.act({ type: "switches", switches: { saveRoute, adoption: "open", newPlans: "open" } }); };
/** The saves that the device knows to be on their way. */
const onTheirWay = (session: Session): readonly string[] => {
  const { record } = heldHere(session.deviceAt(0), null, "anna", VENUE.id, PLAN);
  return record === null ? [] : (JSON.parse(record) as BridgeRecordV1).unanswered.map(({ saveId }) => saveId);
};
const sent = (session: Session): readonly string[] => session.wire.flatMap(({ asked }) => (asked.what === "save" ? [asked.saveId] : []));

describe("Studio speaks each time that it is told something", () => {
  it("what waited while saving was closed goes once, when it is open again", async () => {
    const { session, tab } = await opened();
    saving(session, "closed");
    await tab.change(moved(4));
    await session.pass(5000);
    expect([tab.shown.state, session.sent("save").length]).toEqual(["not-saved", 1]);
    saving(session, "open");
    await session.pass(180_000);
    expect([reads(tab), place(session), session.sent("save").length]).toEqual(["Saved", 4, 2]);
    allIsWell(session);
  });

  it("nor does any of it go when the plan was sent to the venue meanwhile", async () => {
    const { session, tab } = await opened();
    saving(session, "closed");
    await tab.change(moved(4));
    await session.pass(5000);
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    saving(session, "open");
    await session.pass(180_000);
    expect([tab.shown.state, placeHere(tab), session.sent("save").length]).toEqual(["changed-elsewhere", 4, 1]);
    allIsWell(session);
  });

  it("a save on its way is known to the device, and what is changed meanwhile goes after it", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(2000);
    expect([sent(session).length, onTheirWay(session)]).toEqual([1, sent(session)]);
    await tab.change(moved(4));
    await session.pass(500);
    expect(onTheirWay(session)).toEqual(sent(session));
    session.answers = true;
    await session.pass(20_000);
    expect([reads(tab), place(session), placeHere(tab), revision(session), onTheirWay(session)]).toEqual(["Saved", 4, 4, 3, []]);
    allIsWell(session);
  });

  it("a page that is closed with a save on its way finds it again", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(2000);
    tab.close();
    session.answers = true;
    const next = await session.open(PLAN);
    await session.pass(20_000);
    expect([reads(next), place(session), placeHere(next), revision(session)]).toEqual(["Saved", 3, 3, 2]);
    allIsWell(session);
  });
});
