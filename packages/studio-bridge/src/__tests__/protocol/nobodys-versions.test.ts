import { describe, expect, it } from "vitest";
import { broughtAside, sentAside } from "../../core/protocol/perform.js";
import type { LeftBefore } from "../../core/protocol/state.js";
import { NOBODY, scopeOf } from "../../core/records/scope.js";
import type { VersionAside } from "../../core/records/types.js";
import { documentOf, moved, piece, PLAN, planOf, worded } from "../../model/protocol/made-up.js";
import { ModelRecords } from "../../model/protocol/records.js";
import { serverWith, VENUE } from "../../model/protocol/server.js";
import { Session } from "../../model/protocol/session.js";

// ---------------------------------------------------------------------------
// A version that was set aside with nobody signed in, in the very moment that
// something becomes of it. The page goes through all of them again once it has
// read the plan. One that is closed before that must not have left a name on
// the device that is gone from the plan, nor a version that does not know which
// of its words were in the plan.
// ---------------------------------------------------------------------------

const [LABEL, FROM] = ["The table of Mary Smith", scopeOf(NOBODY, VENUE.id, PLAN)];
const BEN = { kind: "signed-in", personId: "ben" } as const;

/** Nobody's version, set aside at this device: table 1 bore the one label in the plan, and has the other here. */
async function setAside({ before, written }: { readonly before?: string; readonly written?: string }): Promise<{ readonly session: Session; readonly records: ModelRecords; readonly version: VersionAside }> {
  const plan = documentOf(piece(1, before === undefined ? {} : { label: before }), piece(2));
  const session = new Session(serverWith([planOf(plan, { owner: null, secret: "the secret of this plan" })], { staff: ["ben"] }));
  session.deviceAt(0).secrets.set(PLAN, "the secret of this plan");
  const tab = await session.open(PLAN, { person: null });
  session.act({ type: "colleague-saves", planId: PLAN, document: moved(9)(plan) });
  await tab.change(moved(3));
  if (written !== undefined) await tab.change(worded(1, { label: written }));
  await session.pass(5000);
  await tab.press("theirs");
  await session.pass(5000);
  tab.close();
  const records = new ModelRecords(session.deviceAt(0), { memory: null, wrote: () => undefined });
  const [version] = records.versionsAsideNow(FROM);
  if (version === undefined) throw new Error("Nothing was set aside.");
  return { session, records, version };
}

describe("nobody's version, at once", () => {
  it("a copy of it comes without the name that has been erased from the plan, and is somebody's to answer for", async () => {
    const { session, records, version } = await setAside({ before: LABEL });
    session.act({ type: "erasure", planId: PLAN, name: "Mary Smith" });
    await session.signIn(0, BEN);
    await session.open(PLAN);
    const to = scopeOf("ben", VENUE.id, PLAN);
    const { bridge } = records.look(to);
    if (bridge.kind !== "record" || bridge.record.base === null) throw new Error("The plan was not read.");
    const before: LeftBefore = { from: FROM, plan: false, rest: true, versions: [version.id], given: { plan: null, rest: null, later: false }, over: ["", ""] };
    const [came] = broughtAside([version], { type: "bring-along", to, before, server: bridge.record.base });
    expect([version.texts.map(({ text }) => text), came?.edits.map(({ text }) => text), came?.record.personDecides]).toEqual([[LABEL], ["The table of Erased"], "opened"]);
    expect(JSON.stringify(came)).not.toContain("Mary Smith");
  });

  it("somebody saves the words of it as their own: before the answer is there it knows which of them went, and is told that once", async () => {
    const { session, records, version } = await setAside({ written: LABEL });
    const wentOf = ({ record }: VersionAside): readonly string[] => record.dropped.texts.map(({ text }) => text);
    expect([version.texts.map(({ text }) => text), wentOf(version)]).toEqual([[LABEL], []]);
    await session.signIn(0, BEN);
    const his = await session.open(PLAN);
    await his.press("bring-along");
    await his.press("restore");
    session.answers = false;
    await his.press("mine");
    const [told] = records.versionsAsideNow(FROM);
    if (told === undefined) throw new Error("It is gone.");
    expect([told.id, wentOf(told)]).toEqual([version.id, [LABEL]]);
    expect(sentAside([told], { type: "sent-for-nobody", scope: scopeOf("ben", VENUE.id, PLAN), texts: version.texts })).toEqual([]);
  });
});
