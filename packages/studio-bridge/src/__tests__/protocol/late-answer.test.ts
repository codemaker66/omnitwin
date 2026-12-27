import { expect, it } from "vitest";
import { moved, documentOf, piece, PLAN, planOf, worded } from "../../model/protocol/made-up.js";
import { serverWith } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { allIsWell, place, reads, revision } from "./at-the-page.js";

// A save is stored, and before its answer comes words are taken out of the plan for privacy, and another tab takes them
// out of the copy that both share. The answer is about the plan as it was before that.

const WORDS = "Nut allergy at this table";
const pass = { type: "retention-pass", planId: PLAN } as const;
const review = (status: "submitted" | "withdrawn") => ({ type: "review", planId: PLAN, status }) as const;
const onTheDevice = (session: Session): boolean => session.devices.some(({ kept }) => [...kept.values()].some((text) => text.includes(WORDS)));

/** Every request but the first tab's save is heard, for as long as the second tab takes to open the plan. */
async function heardBut(session: Session, first: Tab): Promise<void> {
  const others = (): Session["wire"] => session.wire.filter(({ tab, asked }) => tab !== first || asked.what !== "save");
  for (let round = 0; round < 8; round += 1) {
    others().forEach((one) => { session.arrive(one); });
    others().forEach((one) => { session.answer(one); });
    await session.pass(1500);
  }
}

it("words are taken out before a save is answered: they do not come back to the device, and nobody is asked about their own save", async () => {
  const session = new Session(serverWith([planOf(documentOf(piece(1, { notes: WORDS }), piece(2)))]));
  const first = await session.open(PLAN);
  session.answers = false;
  await first.change(moved(3));
  await session.pass(1500);
  session.wire.forEach((save) => { session.arrive(save); });
  session.act(pass);
  // With the plan sent to the venue, nothing can tell the second tab what became of that save.
  session.act(review("submitted"));
  await first.change(moved(4));
  const second = await session.open(PLAN);
  await heardBut(session, first);
  expect([revision(session), onTheDevice(session), session.wire.some(({ asked, answer }) => asked.what === "save" && answer !== null)]).toEqual([2, false, true]);

  session.answers = true;
  await session.settle();
  await session.pass(180_000);
  expect(onTheDevice(session)).toBe(false);

  session.act(review("withdrawn"));
  await session.pass(180_000);
  expect([reads(first), reads(second)]).toEqual(["Saved", "Saved | Words were removed from 1 piece for privacy."]);
  expect([revision(session), place(session), onTheDevice(session)]).toEqual([3, 4, false]);
  allIsWell(session);
});

it("the device had no room to note a save, and the page closed before its answer: a name erased since is not kept on screen as saved when the same save goes again", async () => {
  const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)))]));
  const tab = await session.open(PLAN);
  await tab.change(worded(1, { label: "The table of Mary Smith" }));
  session.answers = false;
  await session.pass(1500);
  // This one is noted, and never arrives.
  session.wire.forEach((save) => { session.lose(save, "failed"); });
  await tab.change(moved(3));
  await tab.reopen();
  session.deviceOf(tab).full = true;
  session.wire.forEach((load) => { session.arrive(load); });
  session.wire.forEach((load) => { session.answer(load); });
  await session.settle();
  session.wire.forEach((save) => { session.arrive(save); });
  expect([revision(session), place(session)]).toEqual([2, 3]);
  session.act({ type: "erasure", planId: PLAN, name: "Mary Smith" });
  session.deviceOf(tab).full = false;
  // Opened from the device alone, so what became of that save is not known here.
  await tab.reopen();
  session.wire.forEach((load) => { session.lose(load, "failed"); });
  await session.settle();
  session.answers = true;
  await session.pass(61_000);
  expect(reads(tab)).toContain("Words were removed from this plan for privacy. Reload to remove them here.");
  const second = await session.open(PLAN);
  await session.pass(180_000);
  for (const one of [tab, second]) if (one.offers.includes("reload")) await one.press("reload");
  await session.pass(10_000);
  const kept = [...session.deviceOf(tab).kept.values(), ...[tab, second].map((one) => one.plan?.store.read("room") ?? "")].some((text) => text.includes("Mary Smith"));
  expect([tab.shown.words, second.shown.words, kept, place(session)]).toEqual(["Saved", "Saved", false, 3]);
  allIsWell(session);
});
