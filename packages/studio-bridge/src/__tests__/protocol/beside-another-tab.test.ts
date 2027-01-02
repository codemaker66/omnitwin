import { describe, expect, it } from "vitest";
import type { BridgeRecordV1 } from "../../core/records/types.js";
import { added, documentOf, moved, piece, PLAN, planOf, without, worded } from "../../model/protocol/made-up.js";
import { heldHere } from "../../model/protocol/records.js";
import { serverWith, VENUE } from "../../model/protocol/server.js";
import { Session, type Sending, type Tab } from "../../model/protocol/session.js";
import { allIsWell, reads, revision, standing } from "./at-the-page.js";

// A page that hears late: its answer was on its way, or it slept, while another tab opened the plan and changed what this
// device has of it. What stands on the device now comes before what this page remembers (contract 3.10, 4.5 and 4.6).

const NAME = "Mary Smith";
const erasure = { type: "erasure", planId: PLAN, name: NAME } as const;
const colleague = { type: "colleague-adds", planId: PLAN, piece: piece(9) } as const;

/** Whether any record of the device holds these words. */
const kept = (session: Session, words = NAME): boolean => [...session.deviceAt(0).kept, ...session.deviceAt(0).large].some(([, text]) => text.includes(words));
/** What this device's record has of the plan. */
function recordOf(session: Session): BridgeRecordV1 {
  const { record } = heldHere(session.deviceAt(0), null, "anna", VENUE.id, PLAN);
  if (record === null) throw new Error("There is no record");
  return JSON.parse(record) as BridgeRecordV1;
}

/** What this tab has asked for reaches the platform now, and its answer comes when the function that this gives is called. */
function heardLate(session: Session, tab: Tab): () => Promise<void> {
  const mine = (one: Sending): boolean => one.tab === tab && !one.alone;
  const asked = session.wire.find(mine);
  if (asked === undefined) throw new Error(`${tab.name} has asked for nothing`);
  session.arrive(asked);
  const late = session.wire.find(mine);
  if (late === undefined) throw new Error("The answer is lost");
  session.wire = session.wire.filter((one) => one !== late);
  return async () => {
    session.wire = [...session.wire, late];
    session.answer(late);
    await session.settle();
  };
}

/** What others do now has not come to this tab yet: the browser tells it later. */
async function unheardBy(tab: Tab, others: () => Promise<unknown>): Promise<void> {
  tab.asleep = true;
  await others();
  tab.asleep = false;
}
async function offline(tab: Tab): Promise<void> {
  tab.online = false;
  await tab.page("offline");
}
async function online(session: Session, tab: Tab): Promise<void> {
  tab.online = true;
  await tab.page("online");
  await session.pass(5000);
}
/** Anna has moved table 2, and her save is on its way. */
async function saving(session: Session): Promise<Tab> {
  const tab = await session.open(PLAN);
  await tab.change(moved(3, 2));
  session.answers = false;
  await session.pass(1500);
  return tab;
}
/** Anna has moved table 2 with no connection, and what the plan is now is on its way to her. */
async function readingAgain(session: Session, tab: Tab, meanwhile: () => void): Promise<void> {
  await offline(tab);
  await tab.change(moved(3, 2));
  await session.pass(3000);
  meanwhile();
  session.answers = false;
  tab.online = true;
  await tab.page("online");
  await session.pass(1500);
  // Her save is refused first: the plan has gone on.
  for (let one = session.wire.find(({ tab: of }) => of === tab); one !== undefined && one.asked.what !== "load"; one = session.wire.find(({ tab: of }) => of === tab)) {
    await heardLate(session, tab)();
  }
}
const named = (options: { readonly locks?: boolean } = {}): Session => new Session(serverWith([planOf(documentOf(piece(1, { label: NAME }), piece(2)))]), options);

describe("a save that was stored, and is answered once another tab has gone through the device", () => {
  it("does not put back a name that was erased in between", async () => {
    const session = named();
    const first = await saving(session);
    const heard = heardLate(session, first);
    session.answers = true;
    session.act(erasure);
    await session.open(PLAN);
    expect(kept(session)).toBe(false);
    await heard();
    expect(kept(session)).toBe(false);
    await session.pass(65_000);
    expect([kept(session), first.shown.words, revision(session)]).toEqual([false, "Saved", 2]);
    allIsWell(session);
  });
});

const ASKED = "Your changes are only on this device until you choose. The other version stays in “Earlier versions”, without its notes.";

describe("a reading of the plan that was a long way behind", () => {
  it("that still has a name another tab has since taken out here is asked for again, and nobody is told once more to reload for it", async () => {
    const session = named();
    const first = await session.open(PLAN);
    await readingAgain(session, first, () => { session.act(colleague); });
    const heard = heardLate(session, first);
    session.answers = true;
    session.act(erasure);
    await session.open(PLAN);
    await heard();
    expect([reads(first), first.offers]).toEqual([`Changed elsewhere | This plan was changed today at 12:00. ${ASKED}`, ["mine", "theirs"]]);
    await first.press("theirs");
    await session.pass(5000);
    expect([kept(session), first.shown.words]).toEqual([false, "Saved"]);
    allIsWell(session);
  });

  it("that knows less than another tab has read since is asked for again: both ask about the same version", async () => {
    const session = named({ locks: false });
    const first = await session.open(PLAN);
    await readingAgain(session, first, () => { session.act(colleague); });
    const heard = heardLate(session, first);
    session.answers = true;
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(10) });
    const second = await session.open(PLAN);
    await heard();
    expect([recordOf(session).about.revision, reads(first)]).toEqual([3, `Changed elsewhere | This plan was changed today at 12:00. 2 versions have been saved since the one you changed. ${ASKED}`]);
    expect(reads(second)).toContain("2 versions have been saved since the one you changed.");
    allIsWell(session);
  });

  it("from while it was with the venue, opened by a tab that is gone again: the plan can be changed once more, and within a minute the page says so", async () => {
    const session = named({ locks: false });
    const first = await session.open(PLAN);
    await offline(first);
    await first.change(moved(3, 2));
    await session.pass(3000);
    session.act(colleague);
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    session.answers = false;
    const second = await session.open(PLAN);
    const heard = heardLate(session, second);
    session.answers = true;
    session.act({ type: "review", planId: PLAN, status: "draft" });
    await online(session, first);
    const asks = [`Changed elsewhere | This plan was changed today at 12:00. ${ASKED}`, ["mine", "theirs"]];
    expect([reads(first), first.offers]).toEqual(asks);
    await heard();
    second.close();
    await session.pass(65_000);
    expect([reads(first), first.offers, first.shown.readOnly]).toEqual([...asks, null]);
    allIsWell(session);
  });
});

describe("\"They stay\", pressed before this tab has heard that more words are in doubt", () => {
  it("answers for the words that it showed, and the others are asked about", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { label: NAME }), piece(2, { label: "Tom Reid" })))]));
    const first = await session.open(PLAN);
    await offline(first);
    await first.change(added(7, { label: `${NAME} 2` }));
    await first.change(added(8, { label: "Tom Reid 2" }));
    session.act(erasure);
    session.act({ type: "older-route-writes", planId: PLAN, movesRevision: true, label: "Top table" });
    await online(session, first);
    await first.press("reload");
    await session.pass(5000);
    const asksAbout = (name: string): string => `Not saved: kept on this device | Restored changes on this device. Words on 2 pieces may have been removed from this plan for privacy: “${name}”. Do they stay? The plan can be changed again once you have answered.`;
    expect(reads(first)).toBe(asksAbout(NAME));
    await unheardBy(first, async () => {
      session.act({ ...erasure, name: "Tom Reid" });
      session.act({ type: "colleague-saves", planId: PLAN, document: worded(2, { label: "The band" })(standing(session)) });
      await session.open(PLAN);
    });
    await first.press("words-stay");
    expect([reads(first), first.offers, recordOf(session).inDoubt.map(({ text }) => text)]).toEqual([asksAbout("Tom Reid"), ["words-stay", "words-go"], ["Tom Reid", "Tom Reid 2"]]);
    allIsWell(session);
  });
});

describe("whether words stay, asked in two tabs with no lock", () => {
  it.each([["words-stay", NAME, `${NAME} 2`], ["words-go", "Top table", "Erased 2"]] as const)("%s, said in one that is closed then: the other asks no more, and saves the work", async (answer, one, copied) => {
    const session = named({ locks: false });
    const [first, second] = [await session.open(PLAN), await session.open(PLAN)];
    await offline(first);
    await offline(second);
    await first.change(added(7, { label: `${NAME} 2` }));
    session.act(erasure);
    session.act({ type: "older-route-writes", planId: PLAN, movesRevision: true, label: "Top table" });
    await online(session, first);
    await first.press("reload");
    await online(session, second);
    const asks = ["words-stay", "words-go"];
    expect([first.offers, second.offers]).toEqual([asks, asks]);
    session.answers = false;
    await first.press(answer);
    first.close();
    session.answers = true;
    await session.pass(120_000);
    expect(second.offers).toEqual(["mine", "theirs"]);
    await second.press("mine");
    await session.pass(5000);
    expect([second.shown.words, standing(session).room.pieces.map(({ label }) => label)]).toEqual(["Saved", [one, undefined, copied]]);
    allIsWell(session);
  });
});

describe("\"A newer version is ready\"", () => {
  const NEWER = "Saved | A newer version is ready. Reload to open it.";

  it("is said no more once another tab has opened that version here, also where this page was reading the plan when it did", async () => {
    const session = named();
    const first = await session.open(PLAN);
    session.act(colleague);
    await session.pass(65_000);
    expect(reads(first)).toBe(NEWER);
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    session.answers = false;
    await session.pass(61_000);
    // How the plan stands has changed, so it is read.
    await heardLate(session, first)();
    const heard = heardLate(session, first);
    session.answers = true;
    session.act({ type: "review", planId: PLAN, status: "draft" });
    await unheardBy(first, async () => {
      const second = await session.open(PLAN);
      await second.change(moved(3, 2));
    });
    await heard();
    expect([first.shown.reloadOffered, reads(first).includes("newer version")]).toEqual([false, false]);
    await session.pass(65_000);
    expect([reads(first), first.offers, revision(session)]).toEqual(["Saved", [], 3]);
    allIsWell(session);
  });

  it("nor once the person has made the very same change here", async () => {
    const session = named();
    const first = await session.open(PLAN);
    session.act({ type: "colleague-saves", planId: PLAN, document: without(2)(standing(session)) });
    await session.pass(65_000);
    expect(reads(first)).toBe(NEWER);
    await first.change(without(2));
    await session.pass(5000);
    expect([reads(first), first.offers, revision(session)]).toEqual(["Saved", [], 2]);
    allIsWell(session);
  });

  it("nor once her save is refused, and the plan turns out to be what stands here", async () => {
    const session = named();
    const first = await session.open(PLAN);
    session.act(colleague);
    session.act({ type: "colleague-saves", planId: PLAN, document: without(2)(without(9)(standing(session))) });
    await session.pass(65_000);
    expect(reads(first)).toBe(NEWER);
    await first.change(without(2));
    await session.pass(5000);
    expect([reads(first), first.offers, revision(session)]).toEqual(["Saved", [], 3]);
    allIsWell(session);
  });
});

describe("a page that was told once that the plan is not theirs", () => {
  it("names the work that nobody was signed in for again when the platform answers, also while a newer version waits", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null })]));
    const before = await session.open(PLAN, { person: null });
    await offline(before);
    await before.change(moved(9));
    before.close();
    session.act({ type: "claim", planId: PLAN, by: "anna" });
    await session.signIn(0, { kind: "signed-in", personId: "anna" });
    const first = await session.open(PLAN);
    session.act(colleague);
    await session.pass(65_000);
    expect(first.offers).toEqual(["reload", "bring-along"]);
    session.answers = false;
    await session.pass(60_000);
    const asked = session.wire.find(({ tab }) => tab === first);
    if (asked === undefined) throw new Error("The page asks for nothing");
    session.answer(asked, { kind: "response", status: 403, isJson: true, json: { error: "This plan is not open to your account.", code: "PLAN_NOT_YOURS" } });
    session.answers = true;
    await session.settle();
    expect(first.offers).toEqual(["reload"]);
    await session.pass(65_000);
    expect(first.offers).toEqual(["reload", "bring-along"]);
    allIsWell(session);
  });
});

describe("the plan's notes, and a copy that was read without them", () => {
  const NOTE = "Table 1: nut allergy";
  const NOTES = "This plan has notes that can be shown to you now. Reload to show them.";
  /** Opened by the link, before the plan was anybody's. */
  const byTheLink = (options: { readonly locks?: boolean } = {}): Session => new Session(serverWith([planOf(documentOf(piece(1, { notes: NOTE }), piece(2)), { owner: null })]), options);
  const claimed = { type: "claim", planId: PLAN, by: "anna" } as const;

  it("a save made from it is stored after another tab has put the saved version here with its notes: that version stays, and is no change of anybody else's", async () => {
    const session = byTheLink({ locks: false });
    const first = await session.open(PLAN);
    await first.change(moved(3, 2));
    const second = await session.open(PLAN);
    session.act(claimed);
    session.answers = false;
    await second.press("open-saved-version");
    await session.pass(1500);
    await heardLate(session, second)();
    session.answers = true;
    await heardLate(session, first)();
    expect([second.shown.words, second.shown.detail, second.offers]).toEqual(["Saved", "Your version from 12:00 is kept on this device until 23 January.", ["restore"]]);
    expect([standing(session).room.pieces[1]?.positionX, standing(session).room.pieces[0]?.notes]).toEqual([piece(2).positionX, NOTE]);
    allIsWell(session);
  });

  it("are not promised in a second tab when a colleague has cleared them since", async () => {
    const session = byTheLink();
    const before = await session.open(PLAN);
    await offline(before);
    await before.change(moved(3, 2));
    before.close();
    session.act(claimed);
    const first = await session.open(PLAN);
    await session.pass(10_000);
    expect(reads(first)).toBe(`Saved | ${NOTES}`);
    session.act({ type: "older-route-writes", planId: PLAN, movesRevision: false, clearsNotes: true });
    const second = await session.open(PLAN);
    expect([reads(second), second.offers]).toEqual(["Saved", []]);
    allIsWell(session);
  });

  it("a table whose note was taken out of the plan can be removed again", async () => {
    const session = byTheLink();
    const tab = await session.open(PLAN);
    await offline(tab);
    await tab.change(moved(3, 2));
    expect(await tab.change(without(1))).toBe(false);
    session.act(colleague);
    session.act({ type: "retention-pass", planId: PLAN });
    await online(session, tab);
    await tab.press("reload");
    await session.pass(5000);
    expect([tab.offers, await tab.change(without(1))]).toEqual([["mine", "theirs"], true]);
    allIsWell(session);
  });
});

describe("a name that was erased, in a version set aside", () => {
  it("goes from it where only the copy beside it says whose name went", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)))]));
    const tab = await session.open(PLAN);
    await offline(tab);
    await tab.change(worded(1, { label: `The table of ${NAME}` }));
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9, { label: `${NAME} and the band` }) });
    await online(session, tab);
    await tab.press("theirs");
    await session.pass(5000);
    expect([tab.offers, kept(session, `The table of ${NAME}`)]).toEqual([["restore"], true]);
    session.act(erasure);
    await session.pass(65_000);
    await tab.press("reload");
    await session.pass(5000);
    expect([kept(session), tab.offers]).toEqual([false, ["restore"]]);
    allIsWell(session);
  });

  it.each(["beside another tab", "alone", "alone and in a newer version"])("goes from it at the next opening, %s, where a tab that keeps everything in itself has set it aside after the device was gone through", async (how) => {
    const session = named();
    const first = await session.open(PLAN);
    session.deviceAt(0).full = true;
    await first.change(moved(3, 2));
    session.act(colleague);
    await session.pass(5000);
    session.deviceAt(0).full = false;
    session.act(erasure);
    const second = await session.open(PLAN);
    const third = how === "beside another tab" ? await session.open(PLAN) : second;
    expect([kept(session), first.offers]).toEqual([false, ["mine", "theirs"]]);
    await first.press("mine");
    expect(kept(session)).toBe(true);
    if (how === "alone and in a newer version") session.act({ type: "colleague-adds", planId: PLAN, piece: piece(10) });
    await third.reopen();
    await session.pass(5000);
    expect([kept(session), third.shown.words]).toEqual([false, "Saved"]);
    allIsWell(session);
  });
});

describe("\"Take them out\", pressed in one tab and carried out by another", () => {
  it("puts nothing back that the other one had read before it was taken out", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { notes: "Nut allergy" }), piece(2)))]));
    const sender = await session.open(PLAN);
    await offline(sender);
    await sender.change(worded(1, { notes: "Nut allergy, by the door" }));
    // Opened again from what this device has. It reads the plan once there is a connection, and the save after that is lost.
    await sender.reopen();
    session.answers = false;
    sender.online = true;
    await sender.press("retry");
    await session.pass(1500);
    while (session.wire.every(({ asked }) => asked.what !== "save")) await heardLate(session, sender)();
    await offline(sender);
    session.wire = [];
    session.answers = true;
    await session.pass(30_000);
    session.act({ type: "retention-pass", planId: PLAN });
    const other = await session.open(PLAN);
    await session.pass(5000);
    expect(other.offers).toEqual(["words-stay", "words-go"]);
    sender.online = true;
    await other.press("words-go");
    await session.pass(5000);
    expect([reads(sender), reads(other), kept(session, "Nut allergy")]).toEqual(["Saved", "Saved", false]);
    allIsWell(session);
  });
});

describe("a version brought back in one tab, while another sends what stands on the device", () => {
  const LAST = "Your last saved version, set aside at 12:00, is kept on this device until 23 January.";
  /** Anna moved table 2; her save was stored and nobody told her. A colleague went on from it, and their version is open here in two tabs. */
  async function open(options: { readonly locks?: boolean }): Promise<{ readonly session: Session; readonly tabs: readonly [Tab, Tab] }> {
    const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)))]), options);
    const first = await saving(session);
    heardLate(session, first);
    first.close();
    session.act(colleague);
    session.answers = true;
    await first.reopen();
    await session.pass(5000);
    const second = await session.open(PLAN);
    await session.pass(5000);
    expect([reads(first), first.offers, second.shown.words, second.offers, revision(session)]).toEqual([`Saved | ${LAST}`, ["restore"], "Saved", ["restore"], 3]);
    return { session, tabs: [first, second] };
  }
  const ASKED = "Changed elsewhere | This plan was changed today at 12:00. Your changes are only on this device until you choose. The other version stays in “Earlier versions”, without its notes.";

  it.each([["the one that sends", 0, {}], ["the one beside it", 1, {}], ["one of two that both send", 0, { locks: false }], ["the other of two that both send", 1, { locks: false }]] as const)("in %s: they are asked in both, neither says any more that the newer version is open, and theirs can be kept", async (_which, at, options) => {
    const { session, tabs } = await open(options);
    const tab = tabs[at];
    await tab.press("restore");
    await session.pass(70_000);
    expect([...tabs.map(reads), ...tabs.map((one) => one.offers), revision(session)]).toEqual([ASKED, ASKED, ["mine", "theirs"], ["mine", "theirs"], 3]);
    allIsWell(session);
    await tab.press("mine");
    await session.pass(70_000);
    expect([tab.shown.words, revision(session), standing(session).room.pieces.map(({ positionX }) => positionX)]).toEqual(["Saved", 4, [0, 3]]);
    allIsWell(session);
  });
});
