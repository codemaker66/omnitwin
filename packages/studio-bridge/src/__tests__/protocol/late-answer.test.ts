import { expect, it } from "vitest";
import { moved, documentOf, piece, PLAN, planOf } from "../../model/protocol/made-up.js";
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

it("the same for Keep mine, said of work that was made here with nobody signed in: it is saved, and the rest of that work is named in both tabs", async () => {
  const session = new Session(serverWith([planOf(documentOf(piece(1, { notes: WORDS }), piece(2)), { owner: null })]));
  const nobodys = await session.open(PLAN, { person: null });
  nobodys.online = false;
  await nobodys.page("offline");
  await nobodys.change(moved(3));
  await nobodys.types("list", "[\"Ada\"]");
  nobodys.close();
  await session.signIn(0, { kind: "signed-in", personId: "anna" });
  const first = await session.open(PLAN);
  await first.press("bring-along");
  session.answers = false;
  session.wire = [];
  await first.press("mine");
  session.wire.forEach((save) => { session.arrive(save); });
  session.act(pass);
  session.act(review("submitted"));
  await first.change(moved(4));
  const second = await session.open(PLAN);
  await heardBut(session, first);
  session.answers = true;
  await session.settle();
  await session.pass(180_000);
  session.act(review("withdrawn"));
  await session.pass(180_000);
  const said = "This device holds work on this plan from when nobody was signed in";
  expect([place(session), [first, second].map((tab) => [tab.shown.words, tab.plan?.store.read("list"), tab.shown.deviceOnly])]).toEqual([4, [["Saved", null, [said]], ["Saved", null, [said]]]]);
  // The first one's screen was drawn before the words went, and it is the one that carries the second one's press out.
  expect([first, second].map((tab) => [tab.offers.includes("reload"), tab.offers.includes("bring-along")])).toEqual([[true, true], [false, true]]);
  await second.press("bring-along");
  await session.pass(5000);
  expect([first, second].map((tab) => [tab.shown.words, tab.plan?.store.read("list"), tab.offers.includes("bring-along")])).toEqual([["Saved", "[\"Ada\"]", false], ["Saved", "[\"Ada\"]", false]]);
  allIsWell(session);
});
