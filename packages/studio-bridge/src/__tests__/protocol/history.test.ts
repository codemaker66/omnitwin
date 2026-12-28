import { describe, expect, it } from "vitest";
import { PLAN_HISTORY_PAGE } from "@omnitwin/types/plan-earlier";
import { HISTORY_WORDS } from "../../core/protocol/words.js";
import { A_CHAIR, A_TABLE } from "../../model/protocol/history.js";
import { added, annasPlan, briefOf, documentOf, moved, piece, pieceId, PLAN, said, without, worded } from "../../model/protocol/made-up.js";
import { handle, type Asked, type ServerPlan, type ServerState, type ServerVersion } from "../../model/protocol/server.js";
import { Session, type Sending, type Tab } from "../../model/protocol/session.js";
import type { NetworkAnswer } from "../../ports/index.js";
import type { HistoryLine } from "../../ports/studio-surface.js";
import { allIsWell, place, placeHere, planAt, reads, revision, standing } from "./at-the-page.js";

// What stood in the room at earlier times (contract, "Earlier versions of a plan"). The sheet says of a version what the
// platform kept of it. A room that is brought back takes the place of the one that stands, and that stays in the list.

const OPEN = { saveRoute: "open", adoption: "open", newPlans: "open", sendRoute: "open" } as const;
const table = (count: number, more = {}): ReturnType<typeof piece> => piece(count, { assetDefinitionId: A_TABLE, ...more });
const chair = (count: number): ReturnType<typeof piece> => piece(count, { assetDefinitionId: A_CHAIR });
const version = (number: number, at: string, document: ServerVersion["document"], more: Partial<ServerVersion> = {}): ServerVersion => ({ revision: number, at, document, by: "Anna's browser", person: "anna", saveId: null, ...more });

const EMPTY = documentOf(), TWO = documentOf(table(1), table(2)), DINNER = documentOf(table(1), table(2, { positionX: 7 }), chair(3), piece(4));
const NOW_THERE = { ...documentOf(table(1, { positionX: 5, notes: "Nut allergy" }), piece(8, { notes: "The piper stands here" })), brief: briefOf({ title: "Harvest supper" }), counts: { plannedGuests: 40 } };
/** The day before: made, laid out in two saves of one sitting, and once more at night. Then a colleague, and this morning Anna again. */
const VERSIONS: readonly ServerVersion[] = [
  version(1, "2026-12-23T14:58:00.000Z", EMPTY),
  version(2, "2026-12-23T15:02:00.000Z", TWO),
  version(3, "2026-12-23T15:09:00.000Z", DINNER),
  version(4, "2026-12-24T09:10:00.000Z", TWO, { by: "colleague", person: undefined }),
  version(5, "2026-12-24T11:40:00.000Z", NOW_THERE),
];
const theServer = (more: Partial<ServerPlan> = {}, server: Partial<Omit<ServerState, "plans">> = {}): ServerState => annasPlan({ versions: VERSIONS, ...more }, { switches: OPEN, ...server });

async function sheetOf(server = theServer(), person: string | null = "anna"): Promise<{ readonly session: Session; readonly tab: Tab }> {
  const session = new Session(server);
  const tab = await session.open(PLAN, { person });
  await tab.looksBack((history) => { history.open(); });
  return { session, tab };
}
type AskedOfHistory = Extract<Asked, { readonly what: "history" }>;
const asked = (session: Session, what?: AskedOfHistory["does"]["what"]): readonly AskedOfHistory[] => session.asked.filter((one) => one.what === "history").filter(({ does }) => what === undefined || does.what === what);
const refused = (status: number, code: string, more: object = {}): NetworkAnswer => ({ kind: "response", status, isJson: true, json: { error: "A sentence.", code, ...more } });
const LOST: NetworkAnswer = { kind: "none", why: "timeout" };
function onItsWay(session: Session): Sending {
  const one = session.wire.find((sending) => sending.asked.what === "history" && !sending.alone);
  if (one === undefined) throw new Error("Nothing of the sheet is on its way");
  return one;
}
async function answered(session: Session, by?: NetworkAnswer): Promise<void> {
  const one = onItsWay(session);
  if (by === undefined) {
    session.arrive(one);
    session.answer(onItsWay(session));
  } else one.answered(by);
  session.wire = session.wire.filter((other) => other.asked !== one.asked);
  await session.settle();
}
/** Three times asked, and three times no answer; `done` says whether the first of them was carried out. */
async function threeTimesLost(session: Session, done = false): Promise<void> {
  for (const wait of [1_000, 3_000, 0]) {
    if (done) session.arrive(onItsWay(session));
    await answered(session, LOST);
    if (wait > 0) await session.pass(wait);
  }
}
/** A change of theirs, and the platform's answer to its save. Nothing else that is asked is answered. */
async function saves(session: Session, tab: Tab, at: number): Promise<void> {
  const save = (): Sending => {
    const one = session.wire.find((sending) => sending.asked.what === "save");
    if (one === undefined) throw new Error("No save is on its way");
    return one;
  };
  await tab.change(moved(at));
  await session.pass(2_000);
  session.arrive(save());
  session.answer(save());
  await session.settle();
}
/** A colleague and Anna herself at another place save by turns: each save is a line of its own. */
function byTurns(session: Session, count: number): void {
  const plan = planAt(session), last = revision(session);
  const more = Array.from({ length: count }, (_, at) => version(last + 1 + at, new Date(Date.parse("2026-12-24T11:50:00.000Z") + at * 1_000).toISOString(), TWO, at % 2 === 0 ? { by: "colleague", person: undefined } : { by: "Anna elsewhere" }));
  session.server = { ...session.server, plans: { ...session.server.plans, [PLAN]: { ...plan, versions: [...plan.versions, ...more] } } };
}
/** One an hour, from the first of November on. */
const hourly = (count: number): readonly ServerVersion[] => Array.from({ length: count }, (_, at) => version(at + 1, new Date(Date.parse("2026-11-01T12:00:00.000Z") + at * 3_600_000).toISOString(), TWO));
const looks = (tab: Tab, at: number | null): Promise<void> => tab.looksBack((history) => { history.look(at); });
const brings = (tab: Tab): Promise<void> => tab.looksBack((history) => { history.bringBack(); });
const revisions = (lines: readonly HistoryLine[] | null | undefined): readonly number[] => lines?.map((line) => line.revision) ?? [];
const versionsOf = (session: Session): readonly number[] => planAt(session).versions.map((one) => one.revision);

describe("the plan's earlier versions", () => {
  it("lists each sitting, the newest first: when, who, what stood in the room, and where the list begins", async () => {
    const { session, tab } = await sheetOf();
    expect(tab.history.button).toBe("Earlier versions");
    const none = { gap: null, savesWords: null, saves: null, marks: [] };
    expect(tab.earlier).toEqual({
      title: "Earlier versions", lines: ["What stood in the room each time somebody stopped working on it. Notes, guests’ names and the running order are not kept here."],
      entries: [
        { ...none, revision: 5, when: "Today, 11:40", who: "You", holds: "1 table and 1 other piece, planned for 40 guests", marks: ["As it is now"] },
        { ...none, revision: 4, when: "Today, 09:10", who: "The venue", holds: "2 tables" },
        { ...none, revision: 3, when: "Wednesday, 15:02 to 15:09", who: "You", holds: "2 tables, 1 chair and 1 other piece", savesWords: "Show each of 2 saves" },
        { ...none, revision: 1, when: "Wednesday, 14:58", who: "You", holds: "An empty room" },
      ],
      ends: "This is where the plan began.", moreWords: null, version: null, working: null, problem: null, againWords: null, closeWords: "Close", actions: [],
    });
    await tab.looksBack((history) => { history.close(); });
    expect(tab.history).toEqual({ button: "Earlier versions", sheet: null });
    expect(reads(tab)).toBe("Saved");
    allIsWell(session);
  });

  it("shows each save of a sitting where it is asked to, and puts them away", async () => {
    const { tab } = await sheetOf();
    await tab.looksBack((history) => { history.saves(3); });
    const line = tab.earlier.entries?.[2];
    expect(line).toMatchObject({ savesWords: "Show fewer" });
    expect(line?.saves?.map(({ when, holds }) => [when, holds])).toEqual([["Wednesday, 15:09", "2 tables, 1 chair and 1 other piece"], ["Wednesday, 15:02", "2 tables"]]);
    expect(tab.earlier.moreWords).toBeNull();
    await looks(tab, 2);
    expect(tab.earlier.version).toMatchObject({ revision: 2, title: "Wednesday, 15:02" });
    await looks(tab, null);
    await tab.looksBack((history) => { history.saves(null); });
    expect(tab.earlier.entries?.[2]).toMatchObject({ savesWords: "Show each of 2 saves", saves: null });
  });

  it("shows a version as the room stood, says what stays and what goes, and changes nothing by it", async () => {
    const { session, tab } = await sheetOf();
    const kept = JSON.stringify([...session.deviceOf(tab).kept]);
    await looks(tab, 3);
    const shown = tab.earlier.version;
    expect(shown).toMatchObject({
      revision: 3, title: "Wednesday, 15:09", backWords: "Back to the list", bringWords: "Bring this room back",
      lines: ["You: 2 tables, 1 chair and 1 other piece", "The event, the number of guests and the notes stay as they are today.", "One note goes: it is on a piece that was not there then."],
    });
    const { objects } = JSON.parse(shown?.room ?? "{}") as { readonly objects: readonly { readonly id: string }[] };
    expect(objects.map(({ id }) => id)).toEqual([1, 2, 3, 4].map(pieceId));
    // It is on this page and nowhere else, and what is on screen is what was there.
    expect([JSON.stringify([...session.deviceOf(tab).kept]), placeHere(tab), revision(session), reads(tab)]).toEqual([kept, 5, 5, "Saved"]);
    await looks(tab, null);
    expect(tab.earlier.version).toBeNull();
    expect(revisions(tab.earlier.entries)).toEqual([5, 4, 3, 1]);
    allIsWell(session);
  });

  it("the version that stands now is said to be that, and cannot be brought back", async () => {
    const { session, tab } = await sheetOf();
    await looks(tab, 5);
    expect(tab.earlier.version).toMatchObject({ bringWords: null, lines: ["You: 1 table and 1 other piece, planned for 40 guests", "This is how the room stands now."] });
    expect(asked(session, "bring-back")).toEqual([]);
  });

  it("brings a room back as a save of its own: the page opens on it and says so, and the version it took the place of is in the list", async () => {
    const { session, tab } = await sheetOf();
    await looks(tab, 3);
    await brings(tab);
    expect([tab.reloads, revision(session)]).toEqual([1, 6]);
    const now = standing(session);
    expect(now.room.pieces.map(({ id, positionX, notes }) => [id, positionX, notes])).toEqual([[pieceId(1), 0, "Nut allergy"], [pieceId(2), 7, undefined], [pieceId(3), 0, undefined], [pieceId(4), 0, undefined]]);
    expect([now.brief?.title, now.counts.plannedGuests]).toEqual(["Harvest supper", 40]);
    expect(reads(tab)).toBe("Saved | The room is as it was on Wednesday at 15:09. What stood here before is under “Earlier versions”.");
    expect(tab.history).toEqual({ button: "Earlier versions", sheet: null });
    await tab.looksBack((history) => { history.open(); });
    expect(tab.earlier.entries?.slice(0, 2)).toMatchObject([
      { revision: 6, when: "Today, 12:00", who: "You", marks: ["As it is now", "Brought back as it was on Wednesday at 15:09"], holds: "2 tables, 1 chair and 1 other piece, planned for 40 guests" },
      { revision: 5, marks: [] },
    ]);
    // And so the one before can be brought back in its turn.
    await looks(tab, 5);
    await brings(tab);
    expect([revision(session), place(session), reads(tab)]).toEqual([7, 5, "Saved | The room is as it was at 11:40. What stood here before is under “Earlier versions”."]);
    allIsWell(session);
  });

  it("says that once: a page opened again after it says nothing of it, and a change made here takes its place", async () => {
    const { session, tab } = await sheetOf();
    await looks(tab, 4);
    await brings(tab);
    expect(reads(tab)).toContain("The room is as it was at 09:10");
    await tab.reopen();
    expect(reads(tab)).toBe("Saved");
    await tab.change(moved(3));
    await session.pass(10_000);
    expect([place(session), revision(session), reads(tab)]).toEqual([3, 7, "Saved"]);
    allIsWell(session);
  });

  it("the answer is lost although it was done: the same is asked again, it is done once, and the page opens on it", async () => {
    const { session, tab } = await sheetOf();
    await looks(tab, 3);
    session.answers = false;
    await brings(tab);
    expect(tab.earlier).toMatchObject({ working: "Bringing the room back…", problem: null, version: { bringWords: null } });
    session.arrive(onItsWay(session));
    await answered(session, LOST);
    expect(versionsOf(session)).toEqual([1, 2, 3, 4, 5, 6]);
    await session.pass(1_000);
    expect(tab.earlier.working).toBe("No answer yet. Asking again…");
    session.answers = true;
    await session.settle();
    expect([versionsOf(session), tab.reloads, reads(tab)]).toEqual([[1, 2, 3, 4, 5, 6], 1, "Saved | The room is as it was on Wednesday at 15:09. What stood here before is under “Earlier versions”."]);
    expect(new Set(asked(session, "bring-back").map(({ does }) => JSON.stringify(does))).size).toBe(1);
    allIsWell(session);
  });

  it("no answer three times: nobody is told that it was or was not done, and another press does it once, though the first arrives last", async () => {
    const { session, tab } = await sheetOf();
    await looks(tab, 3);
    session.answers = false;
    await brings(tab);
    const first = onItsWay(session).asked;
    for (const wait of [1_000, 3_000, 0]) {
      await answered(session, LOST);
      if (wait > 0) await session.pass(wait);
    }
    // What the list says, once it has been read again, is that it has not been done until now.
    session.answers = true;
    await session.settle();
    expect(tab.earlier).toMatchObject({ working: null, problem: "No answer came, so nobody can say yet whether the room was brought back. Press again: it will not be done twice.", version: { bringWords: "Bring this room back" } });
    expect(asked(session, "bring-back")).toHaveLength(3);
    await brings(tab);
    expect([versionsOf(session), tab.reloads]).toEqual([[1, 2, 3, 4, 5, 6], 1]);
    session.server = handle(session.server, first, "the network", new Date(session.wall).toISOString()).server;
    expect(versionsOf(session)).toEqual([1, 2, 3, 4, 5, 6]);
    allIsWell(session);
  });

  it("it was done, and every answer of it was lost: the list tells, and the page opens on it", async () => {
    const { session, tab } = await sheetOf();
    await looks(tab, 3);
    session.answers = false;
    await brings(tab);
    for (const wait of [1_000, 3_000, 0]) {
      session.arrive(onItsWay(session));
      await answered(session, LOST);
      if (wait > 0) await session.pass(wait);
    }
    session.answers = true;
    await session.settle();
    expect([versionsOf(session), tab.reloads, reads(tab)]).toEqual([[1, 2, 3, 4, 5, 6], 1, "Saved | The room is as it was on Wednesday at 15:09. What stood here before is under “Earlier versions”."]);
    allIsWell(session);
  });

  it("it was done, every answer was lost, and a colleague has gone on from there: it is not said that nothing was brought back", async () => {
    const { session, tab } = await sheetOf();
    await looks(tab, 3);
    session.answers = false;
    await brings(tab);
    for (const wait of [1_000, 3_000, 0]) {
      session.arrive(onItsWay(session));
      await answered(session, LOST);
      if (wait > 0) await session.pass(wait);
    }
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    session.answers = true;
    await session.settle();
    expect(tab.earlier).toMatchObject({ problem: HISTORY_WORDS.moved, version: { bringWords: null } });
    expect(tab.earlier.entries?.slice(0, 2).map(({ revision: at, marks }) => [at, marks])).toEqual([[7, []], [6, ["Brought back as it was on Wednesday at 15:09"]]]);
    expect([tab.earlier.lines, tab.earlier.version?.lines.includes(HISTORY_WORDS.moved)]).toEqual([[HISTORY_WORDS.about], false]);
    expect(tab.offers).toContain("reload");
    allIsWell(session);
  });

  it("it was not done, and a colleague saved meanwhile: the list tells, and it is said that nothing was brought back", async () => {
    const { session, tab } = await sheetOf();
    await looks(tab, 3);
    session.answers = false;
    await brings(tab);
    await threeTimesLost(session);
    // The list is asked at once, and does not wait for what the plan itself says.
    expect(asked(session, "list")).toHaveLength(2);
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    session.answers = true;
    await session.settle();
    expect(tab.earlier).toMatchObject({ problem: HISTORY_WORDS.changed, version: { bringWords: null } });
    expect([tab.reloads, versionsOf(session)]).toEqual([0, [1, 2, 3, 4, 5, 6]]);
    allIsWell(session);
  });

  it("no answer came, and more has been saved since than the list shows at once: it is not said that nothing was brought back", async () => {
    const { session, tab } = await sheetOf();
    await looks(tab, 3);
    session.answers = false;
    await brings(tab);
    await threeTimesLost(session);
    byTurns(session, PLAN_HISTORY_PAGE + 2);
    session.answers = true;
    await session.settle();
    expect(tab.earlier.entries).toHaveLength(PLAN_HISTORY_PAGE);
    expect(tab.earlier.problem).toBe(HISTORY_WORDS.moved);
  });

  it("no answer came, they changed something, and their sign-in ended: signed in again, the list tells that it was done, and the sheet makes room for the choice between the two", async () => {
    const { session, tab } = await sheetOf();
    await looks(tab, 3);
    session.answers = false;
    await brings(tab);
    await threeTimesLost(session, true);
    await tab.change(moved(9));
    await session.signIn(0, { kind: "signed-out" });
    expect(tab.earlier).toMatchObject({ entries: null, version: null, problem: HISTORY_WORDS.signedOut });
    session.answers = true;
    await session.signIn(0, { kind: "signed-in", personId: "anna" });
    await session.pass(20_000);
    expect([tab.reloads, versionsOf(session), tab.history.sheet]).toEqual([0, [1, 2, 3, 4, 5, 6], null]);
    expect(tab.offers).toEqual(["mine", "theirs"]);
    allIsWell(session);
  });

  it("no answer came, and they have gone on from there: a press over what stands now is judged by itself", async () => {
    const { session, tab } = await sheetOf();
    await looks(tab, 3);
    session.answers = false;
    await brings(tab);
    await threeTimesLost(session);
    await threeTimesLost(session);
    await saves(session, tab, 9);
    await threeTimesLost(session);
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    await brings(tab);
    expect(asked(session, "bring-back").at(-1)?.does).toMatchObject({ expectedRevision: 6 });
    await answered(session);
    expect(tab.earlier.problem).toBe(HISTORY_WORDS.changed);
    // Nor does a list that cannot be read after it take that away.
    await threeTimesLost(session);
    expect(tab.earlier.problem).toBe(HISTORY_WORDS.changed);
  });

  it("a colleague saves between the press and the page that opens after it: that page does not say that the room is the one brought back", async () => {
    const { session, tab } = await sheetOf();
    await looks(tab, 3);
    session.answers = false;
    await brings(tab);
    session.arrive(onItsWay(session));
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    session.answer(onItsWay(session));
    session.answers = true;
    await session.settle();
    expect([tab.reloads, revision(session), placeHere(tab)]).toEqual([1, 7, 0]);
    expect(reads(tab)).not.toContain("The room is as it was");
    allIsWell(session);
  });

  it("a colleague saves while the sheet is open: the list is read again once the page hears of it, and no version is called the plan as it is now", async () => {
    const { session, tab } = await sheetOf();
    expect(tab.earlier.entries?.[0]?.marks).toEqual([HISTORY_WORDS.now]);
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    await session.pass(70_000);
    expect(tab.earlier.entries?.[0]).toMatchObject({ revision: 6, marks: [] });
    expect(tab.earlier.lines).toEqual([HISTORY_WORDS.about, "The plan has changed since you opened it. Close this to see it as it is now."]);
    const read = asked(session, "list").length;
    await session.pass(180_000);
    expect(asked(session, "list")).toHaveLength(read);
    await looks(tab, 3);
    expect(tab.earlier.lines).toEqual([HISTORY_WORDS.about]);
    expect(tab.earlier.version).toMatchObject({ bringWords: null });
    expect(tab.earlier.version?.lines.at(-1)).toBe(HISTORY_WORDS.moved);
    allIsWell(session);
  });

  it("a colleague's save and changes of their own clash while the sheet is open: it says that there is something to choose, and calls no version the plan as it is now", async () => {
    const { session, tab } = await sheetOf();
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    await tab.change(moved(9));
    await session.pass(10_000);
    expect(tab.shown.state).toBe("changed-elsewhere");
    expect(tab.earlier.lines).toEqual([HISTORY_WORDS.about, "The plan has a newer version, and changes of yours are not in it. Close this and choose which one to keep."]);
    expect(tab.earlier.entries?.flatMap(({ marks }) => marks)).not.toContain(HISTORY_WORDS.now);
    await looks(tab, 3);
    expect(tab.earlier.version).toMatchObject({ bringWords: null });
    expect(tab.earlier.version?.lines.at(-1)).toBe(HISTORY_WORDS.choose);
    allIsWell(session);
  });

  it("somebody else saved first: nothing is brought back over their work, and that is said", async () => {
    const { session, tab } = await sheetOf();
    await looks(tab, 3);
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    await brings(tab);
    expect(tab.earlier).toMatchObject({ problem: "The plan has changed since you opened it, so nothing was brought back. Close this to see it as it is now.", version: { bringWords: null } });
    expect([versionsOf(session), standing(session).room.pieces.length, tab.reloads]).toEqual([[1, 2, 3, 4, 5, 6], 3, 0]);
    expect(tab.offers).toContain("reload");
    allIsWell(session);
  });

  it("with work that is not saved yet, no room can be brought back over it; once it is saved, it can, and the work is in the list", async () => {
    const { session, tab } = await sheetOf();
    await looks(tab, 3);
    session.answers = false;
    await tab.change(moved(9));
    await session.settle();
    expect(tab.earlier.version).toMatchObject({ bringWords: null });
    expect(tab.earlier.version?.lines.at(-1)).toBe("Your last changes are not saved yet. Once they are, you can bring this room back.");
    await brings(tab);
    expect(asked(session, "bring-back")).toEqual([]);
    session.answers = true;
    await session.pass(10_000);
    expect(tab.earlier.version).toMatchObject({ bringWords: "Bring this room back" });
    await brings(tab);
    expect([versionsOf(session), planAt(session).versions[5]?.document.room.pieces[0]?.positionX, place(session)]).toEqual([[1, 2, 3, 4, 5, 6, 7], 9, 0]);
    allIsWell(session);
  });

  it("a change made while the room is being brought back is not lost: the page is not left, and it is asked which of the two stands", async () => {
    const { session, tab } = await sheetOf();
    await looks(tab, 3);
    session.answers = false;
    await brings(tab);
    await tab.change(moved(9));
    await answered(session);
    session.answers = true;
    await session.pass(15_000);
    expect(tab.reloads).toBe(0);
    expect(placeHere(tab)).toBe(9);
    expect(tab.shown.state).toBe("changed-elsewhere");
    allIsWell(session);
  });

  it.each([["submitted", "The plan can only be looked at now, so this room cannot be brought back."], ["approved", "The plan can only be looked at now, so this room cannot be brought back."]] as const)("a plan that is %s can be looked through, and nothing of it brought back", async (review, words) => {
    const { session, tab } = await sheetOf(theServer({ review, sentAt: "2026-12-24T11:45:00.000Z" }));
    await looks(tab, 3);
    expect(tab.earlier.version).toMatchObject({ bringWords: null });
    expect(tab.earlier.version?.lines).toContain(words);
    await brings(tab);
    expect(asked(session, "bring-back")).toEqual([]);
    allIsWell(session);
  });

  it("the venue took the plan just before the press: nothing is brought back, and that is said", async () => {
    const { session, tab } = await sheetOf();
    await looks(tab, 3);
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await brings(tab);
    expect(tab.earlier.problem).toBe("The venue has the plan now, so nothing was brought back.");
    expect([versionsOf(session), tab.shown.state]).toEqual([[1, 2, 3, 4, 5], "view-only"]);
    allIsWell(session);
  });

  it("says when a version went to the venue and when it was approved, by the venue's name", async () => {
    const sent = "2026-12-24T11:42:00.000Z";
    const { tab } = await sheetOf(theServer({
      review: "approved", sentAt: sent, sends: [{ key: "one", revision: 5, version: 1, created: true, sentBy: "anna", sentAt: sent }],
      frozen: [{ version: 1, revision: 5, document: NOW_THERE, contentDigest: "", frozenAt: sent, name: "A made-up plan", approved: true }],
    }));
    expect(tab.earlier.entries?.[0]?.marks).toEqual(["As it is now", "Sent to The venue at 11:42", "Approved at 11:42"]);
  });

  it("the venue sees of a client's plan what stood from the first version sent to it, by name, and is told what it is not shown", async () => {
    const { session, tab } = await sheetOf(theServer({}, { staff: ["ben"] }), "ben");
    expect(tab.earlier).toMatchObject({ entries: [], ends: "The client has not sent this plan yet. Versions are shown from the first one that is sent." });
    const { tab: later } = await sheetOf(theServer({ sends: [{ key: "one", revision: 3, version: 1, created: true, sentBy: "anna", sentAt: "2026-12-23T15:10:00.000Z" }] }, { staff: ["ben"] }), "ben");
    expect(later.earlier.entries?.map(({ revision: at, who }) => [at, who])).toEqual([[5, "Anna"], [4, "A colleague"], [3, "Anna"]]);
    expect(later.earlier.ends).toBe("What was drawn before the plan was first sent is the client’s own, and is not shown.");
    allIsWell(session);
  });

  it("whoever has only the plan's link is offered nothing, nor is anybody for a plan that the earlier planner keeps", async () => {
    const session = new Session(theServer({ owner: null }));
    const link = await session.open(PLAN, { person: null });
    expect(link.history).toEqual({ button: null, sheet: null });
    await link.looksBack((history) => { history.open(); });
    expect([link.history, asked(session)]).toEqual([{ button: null, sheet: null }, []]);
    const older = await new Session(theServer({ format: 1 })).open(PLAN);
    expect(older.history.button).toBeNull();
  });

  it("a long sitting shows its saves a page at a time, and none of the one before it", async () => {
    const before = hourly(PLAN_HISTORY_PAGE + 10), first = before.length + 1, count = PLAN_HISTORY_PAGE + 5;
    const sitting = Array.from({ length: count }, (_, at) => version(first + at, new Date(Date.parse("2026-12-24T10:00:00.000Z") + at * 10_000).toISOString(), TWO));
    const { tab } = await sheetOf(theServer({ versions: [...before, ...sitting] }));
    expect(tab.earlier.entries?.[0]).toMatchObject({ revision: first + count - 1, savesWords: `Show each of ${String(count)} saves` });
    await tab.looksBack((history) => { history.saves(first + count - 1); });
    expect([tab.earlier.entries?.[0]?.saves?.length, tab.earlier.moreWords]).toEqual([PLAN_HISTORY_PAGE, "Show earlier saves"]);
    await tab.looksBack((history) => { history.more(); });
    expect(revisions(tab.earlier.entries?.[0]?.saves)).toEqual([...sitting].reverse().map((one) => one.revision));
    expect(tab.earlier.moreWords).toBeNull();
  });

  it("a sitting whose saves are shown goes on: they are put away, and the list can be read further back", async () => {
    const { session, tab } = await sheetOf(theServer({ versions: hourly(PLAN_HISTORY_PAGE + 5) }));
    for (const at of [9, 10]) {
      await tab.change(moved(at));
      await session.pass(10_000);
    }
    const newest = revision(session);
    await tab.looksBack((history) => { history.saves(newest); });
    expect([tab.earlier.entries?.[0]?.saves?.length, tab.earlier.moreWords]).toEqual([2, null]);
    await tab.change(moved(11));
    await session.pass(10_000);
    expect(tab.earlier.entries?.[0]).toMatchObject({ revision: newest + 1, savesWords: "Show each of 3 saves", saves: null });
    expect(tab.earlier.moreWords).toBe("Show earlier ones");
  });

  it("so much was saved elsewhere that the list read again does not reach the one before it: it is not joined to that, and goes on from where it ends", async () => {
    const { session, tab } = await sheetOf(theServer({ versions: hourly(PLAN_HISTORY_PAGE + 5) }));
    await tab.looksBack((history) => { history.more(); });
    expect(tab.earlier.moreWords).toBeNull();
    byTurns(session, PLAN_HISTORY_PAGE + 2);
    await session.pass(70_000);
    expect([tab.earlier.entries?.length, tab.earlier.moreWords, tab.earlier.ends]).toEqual([PLAN_HISTORY_PAGE, "Show earlier ones", null]);
    await tab.looksBack((history) => { history.more(); });
    expect(revisions(tab.earlier.entries)).toEqual(Array.from({ length: 2 * PLAN_HISTORY_PAGE }, (_, at) => revision(session) - at));
  });

  it("after a save of theirs no version is called the plan as it is now until the list has been read again, and it is, also when they look at a version meanwhile", async () => {
    const { session, tab } = await sheetOf();
    session.answers = false;
    await saves(session, tab, 9);
    expect(tab.earlier.entries?.[0]).toMatchObject({ revision: 5, marks: [] });
    await looks(tab, 3);
    // The list that was on its way when they pressed is not waited for any more.
    await answered(session);
    expect([tab.earlier.version, tab.earlier.entries?.[0]?.revision]).toEqual([null, 5]);
    await answered(session);
    expect(tab.earlier.version?.revision).toBe(3);
    await answered(session);
    expect(tab.earlier.entries?.[0]).toMatchObject({ revision: 6, marks: [HISTORY_WORDS.now] });
  });

  it("an answer to what was asked before says nothing of what is asked now", async () => {
    const many = hourly(PLAN_HISTORY_PAGE + 5);
    const { session, tab } = await sheetOf(theServer({ versions: many }));
    session.answers = false;
    await saves(session, tab, 9);
    const early = onItsWay(session);
    session.arrive(early);
    session.wire = session.wire.filter((one) => one.asked !== early.asked);
    await tab.looksBack((history) => { history.more(); });
    early.answered(handle(session.server, early.asked, "", new Date(session.wall).toISOString()).answer);
    await session.settle();
    expect(tab.earlier).toMatchObject({ working: HISTORY_WORDS.working.more });
    expect(tab.earlier.entries).toHaveLength(PLAN_HISTORY_PAGE);
    await answered(session);
    expect(revisions(tab.earlier.entries)).toEqual([...many].reverse().map((one) => one.revision));
  });

  it("an answer that is of another version is none, and a version that is not in the list is not asked for", async () => {
    const { session, tab } = await sheetOf();
    await looks(tab, 99);
    expect(asked(session, "version")).toEqual([]);
    session.answers = false;
    await looks(tab, 3);
    const { asked: of } = onItsWay(session);
    if (of.what !== "history") throw new Error("Something else is on its way");
    await answered(session, handle(session.server, { ...of, does: { what: "version", revision: 4 } }, "", new Date(session.wall).toISOString()).answer);
    expect(tab.earlier).toMatchObject({ version: null, working: HISTORY_WORDS.working.version });
    await session.pass(1_000);
    await answered(session);
    expect(tab.earlier.version?.revision).toBe(3);
  });

  it("while the plan is being sent no room is brought back over it, and that is said", async () => {
    const { session, tab } = await sheetOf();
    await looks(tab, 3);
    session.answers = false;
    await tab.opensForm();
    await tab.sendsIt();
    expect(tab.earlier.version).toMatchObject({ bringWords: null });
    expect(tab.earlier.version?.lines.at(-1)).toBe("The plan is being sent, so this room cannot be brought back just now.");
  });

  it("nor while the tab that sends has not taken it up yet", async () => {
    const { session, tab } = await sheetOf();
    const other = await session.open(PLAN);
    await other.looksBack((history) => { history.open(); });
    await looks(other, 3);
    expect(other.earlier.version).toMatchObject({ bringWords: "Bring this room back" });
    tab.sleeps("kept");
    await other.opensForm();
    await other.sendsIt();
    expect(session.sent("send")).toEqual([]);
    expect(other.earlier.version).toMatchObject({ bringWords: null });
    expect(other.earlier.version?.lines.at(-1)).toBe("The plan is being sent, so this room cannot be brought back just now.");
  });

  it("signed out, and signed in again: the list is read anew, and what stood there before is not shown meanwhile", async () => {
    const { session, tab } = await sheetOf();
    session.answers = false;
    await tab.change(moved(9));
    await session.signIn(0, { kind: "signed-out" });
    expect(tab.earlier).toMatchObject({ entries: null, problem: HISTORY_WORDS.signedOut });
    await session.signIn(0, { kind: "signed-in", personId: "anna" });
    expect(tab.earlier).toMatchObject({ entries: null, problem: null, working: HISTORY_WORDS.working.list });
    session.answers = true;
    await session.pass(10_000);
    expect(revisions(tab.earlier.entries)).toEqual([6, 5, 4, 3, 1]);
    allIsWell(session);
  });

  it("a list with more than a page in it goes on where it ended, down to its beginning, and names what is missing", async () => {
    const many = Array.from({ length: PLAN_HISTORY_PAGE + 5 }, (_, at) => version(at < 3 ? at + 1 : at + 3, new Date(Date.parse("2026-11-01T12:00:00.000Z") + at * 3_600_000).toISOString(), TWO));
    const { session, tab } = await sheetOf(theServer({ versions: many }));
    expect([tab.earlier.entries?.length, tab.earlier.moreWords, tab.earlier.ends]).toEqual([PLAN_HISTORY_PAGE, "Show earlier ones", null]);
    await tab.looksBack((history) => { history.more(); });
    expect(revisions(tab.earlier.entries)).toEqual([...many].reverse().map((one) => one.revision));
    expect([tab.earlier.moreWords, tab.earlier.ends]).toEqual([null, "This is where the plan began."]);
    expect(tab.earlier.entries?.filter(({ gap }) => gap !== null).map(({ revision: at, gap }) => [at, gap])).toEqual([[6, "Versions between this one and the next are not kept."]]);
    // Read again once something is saved, it still goes down to its beginning.
    await tab.change(moved(9));
    await session.pass(10_000);
    expect(tab.earlier.entries).toHaveLength(many.length + 1);
    expect(tab.earlier.ends).toBe("This is where the plan began.");
  });

  it("a plan that came from the earlier planner says that what stood there before is not in the list", async () => {
    const { tab } = await sheetOf(theServer({ versions: [version(1, "2026-12-22T10:00:00.000Z", TWO, { by: "older planner" }), version(2, "2026-12-23T15:02:00.000Z", TWO)] }));
    expect([revisions(tab.earlier.entries), tab.earlier.ends]).toEqual([[2], "Before this the plan was laid out in the earlier planner. What stood then is not in this list."]);
  });

  it("with no connection it says so and claims nothing; back again, the list is read by itself", async () => {
    const session = new Session(theServer());
    const tab = await session.open(PLAN);
    await tab.page("offline");
    await tab.looksBack((history) => { history.open(); });
    await session.pass(1_000);
    await session.pass(3_000);
    expect(tab.earlier).toMatchObject({ entries: null, ends: null, working: null, problem: "There is no connection, so earlier versions cannot be shown.", againWords: "Try again" });
    await tab.page("online");
    await session.pass(100);
    expect(tab.earlier).toMatchObject({ problem: null, againWords: null });
    expect(revisions(tab.earlier.entries)).toEqual([5, 4, 3, 1]);
    allIsWell(session);
  });

  it("a room asked for with no connection is not brought back later by itself", async () => {
    const { session, tab } = await sheetOf();
    await looks(tab, 3);
    await tab.page("offline");
    await brings(tab);
    expect(tab.earlier).toMatchObject({ problem: "There is no connection. Nothing was changed. Try again once there is.", version: { revision: 3 } });
    await tab.page("online");
    await session.pass(20_000);
    expect([asked(session, "bring-back"), versionsOf(session)]).toEqual([[], [1, 2, 3, 4, 5]]);
    expect(tab.earlier.version).toMatchObject({ revision: 3, bringWords: "Bring this room back" });
  });

  it.each([
    ["the room holds a piece that is no longer offered", refused(422, "ASSET_NOT_FOUND"), HISTORY_WORDS.unfit],
    ["a note that nobody can read would go with its piece", refused(409, "HELD_PIECE_OMITTED"), HISTORY_WORDS.heldNote],
    ["the version can no longer be read", refused(409, "PLAN_VERSION_UNREADABLE"), HISTORY_WORDS.unreadable],
    ["the version is gone", refused(404, "PLAN_VERSION_NOT_FOUND"), HISTORY_WORDS.notThere],
    ["saving was closed", refused(409, "SAVING_NOT_OPEN"), HISTORY_WORDS.notOpen],
    ["it was asked for too often", refused(429, "RATE_LIMITED", { details: { retryAfterSeconds: 40 } }), "That was asked for too often in a short time. Try again in a minute."],
  ])("%s: it says so, nothing is changed, and the list is still there", async (_, answer, words) => {
    const { session, tab } = await sheetOf();
    await looks(tab, 3);
    session.answers = false;
    await brings(tab);
    await answered(session, answer);
    expect(tab.earlier).toMatchObject({ problem: words, working: null });
    expect([versionsOf(session), tab.reloads]).toEqual([[1, 2, 3, 4, 5], 0]);
    session.answers = true;
    await looks(tab, null);
    expect(tab.earlier.problem).toBeNull();
    expect(revisions(tab.earlier.entries)).toEqual([5, 4, 3, 1]);
  });

  it("the sign-in is not taken: a new token is tried once, and then they are asked to sign in and shown nothing", async () => {
    const { session, tab } = await sheetOf();
    await looks(tab, 3);
    session.answers = false;
    await brings(tab);
    await answered(session, refused(401, "SIGN_IN_ENDED"));
    expect([session.askedAfresh, tab.earlier.working]).toEqual([1, "Bringing the room back…"]);
    await answered(session, refused(401, "SIGN_IN_ENDED"));
    expect(tab.earlier).toMatchObject({ entries: null, version: null, problem: "Your sign-in has ended. Sign in to see the earlier versions." });
    expect(tab.earlier.actions.map(({ id }) => id)).toEqual(["sign-in"]);
  });

  it("whoever is not given the plan any more is shown nothing of what it held", async () => {
    const { session, tab } = await sheetOf();
    await looks(tab, 3);
    session.answers = false;
    await looks(tab, null);
    await tab.looksBack((history) => { history.saves(3); });
    await answered(session, refused(403, "PLAN_HISTORY_NOT_YOURS"));
    expect(tab.history).toMatchObject({ button: null, sheet: { entries: null, version: null, problem: "The earlier versions of this plan are not shown to you any more." } });
  });

  it("a page that is to be loaded again waits while they look, and does so once the sheet is shut", async () => {
    const { session, tab } = await sheetOf();
    await tab.rests(true);
    await looks(tab, 3);
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    await tab.page("hidden");
    await tab.page("visible");
    await session.pass(60_000);
    expect([tab.reloads, tab.offers.includes("reload")]).toEqual([0, true]);
    expect(tab.earlier.version).toMatchObject({ revision: 3, bringWords: null });
    expect(tab.earlier.version?.lines.at(-1)).toBe("The plan has changed since you opened it. Close this to see it as it is now.");
    await tab.looksBack((history) => { history.close(); });
    expect(tab.reloads).toBe(1);
    allIsWell(session);
  });

  it("the sheet is shut while the room is being brought back: it is brought back all the same, and the page opens on it", async () => {
    const { session, tab } = await sheetOf();
    await looks(tab, 3);
    session.answers = false;
    await brings(tab);
    await tab.looksBack((history) => { history.close(); });
    expect(tab.history.sheet).toBeNull();
    await answered(session);
    session.answers = true;
    await session.settle();
    expect([tab.reloads, revision(session)]).toEqual([1, 6]);
    expect(reads(tab)).toContain("The room is as it was on Wednesday at 15:09");
  });

  it("the sheet was shut, and it was refused: the plan's line says so, and the sheet says why", async () => {
    const { session, tab } = await sheetOf();
    await looks(tab, 3);
    session.answers = false;
    await brings(tab);
    await tab.looksBack((history) => { history.close(); });
    expect(reads(tab)).toBe("Saved");
    await answered(session, refused(409, "HELD_PIECE_OMITTED"));
    expect([tab.history.sheet, reads(tab)]).toEqual([null, "Saved | The earlier room was not brought back. “Earlier versions” says why."]);
    session.answers = true;
    await tab.looksBack((history) => { history.open(); });
    expect(tab.earlier).toMatchObject({ problem: HISTORY_WORDS.heldNote });
    expect([revisions(tab.earlier.entries), reads(tab)]).toEqual([[5, 4, 3, 1], "Saved"]);
  });

  it("the sheet was shut, and no answer came: it is asked again all the same, and then said that nobody can say", async () => {
    const { session, tab } = await sheetOf();
    await looks(tab, 3);
    session.answers = false;
    await brings(tab);
    await tab.looksBack((history) => { history.close(); });
    for (const wait of [1_000, 3_000, 0]) {
      session.arrive(onItsWay(session));
      await answered(session, LOST);
      if (wait > 0) await session.pass(wait);
    }
    expect(asked(session, "bring-back")).toHaveLength(3);
    expect(reads(tab)).toContain("Nobody can say yet whether the earlier room was brought back. See “Earlier versions”.");
    // The list says that it was, as soon as somebody looks.
    session.answers = true;
    await tab.looksBack((history) => { history.open(); });
    expect([tab.reloads, versionsOf(session)]).toEqual([1, [1, 2, 3, 4, 5, 6]]);
    expect(reads(tab)).toContain("The room is as it was on Wednesday at 15:09");
    allIsWell(session);
  });

  it("a press pushes aside what was only being read: the version asked for last is the one that is shown", async () => {
    const { session, tab } = await sheetOf();
    session.answers = false;
    await looks(tab, 3);
    const early = onItsWay(session);
    session.arrive(early);
    session.wire = session.wire.filter((one) => one.asked !== early.asked);
    await looks(tab, 4);
    await answered(session);
    expect(tab.earlier.version?.revision).toBe(4);
    early.answered(handle(session.server, early.asked, "", new Date(session.wall).toISOString()).answer);
    await session.settle();
    expect(tab.earlier.version?.revision).toBe(4);
  });

  it("two presses at once bring it back once", async () => {
    const { session, tab } = await sheetOf();
    await looks(tab, 3);
    session.answers = false;
    await brings(tab);
    await brings(tab);
    expect(asked(session, "bring-back")).toHaveLength(1);
    await answered(session);
    expect(versionsOf(session)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("another tab of theirs hears of it like of any newer version, and keeps what is unsaved there", async () => {
    const { session, tab } = await sheetOf();
    const beside = await session.open(PLAN);
    await looks(tab, 3);
    await brings(tab);
    await session.pass(150_000);
    expect(placeHere(tab)).toBe(0);
    expect([beside.offers.includes("reload") || placeHere(beside) === 0, versionsOf(session)]).toEqual([true, [1, 2, 3, 4, 5, 6]]);
    allIsWell(session);
  });

  it("what was taken out of a plan for privacy is in no version that is shown or brought back", async () => {
    const { session, tab } = await sheetOf(theServer({ versions: [version(1, "2026-12-23T15:02:00.000Z", documentOf(table(1, { label: "Moira Kerr" }), table(2))), version(2, "2026-12-24T11:40:00.000Z", TWO)] }));
    session.act({ type: "erasure", planId: PLAN, name: "Moira Kerr" });
    await looks(tab, 1);
    expect(tab.earlier.version?.room).not.toContain("Moira");
    await brings(tab);
    await session.pass(1_000);
    expect(JSON.stringify(standing(session))).not.toContain("Moira");
    allIsWell(session);
  });

  it("without the event: what somebody plans later stands there after a room from before it is brought back", async () => {
    const { session, tab } = await sheetOf();
    await tab.looksBack((history) => { history.close(); });
    await tab.change(said({ title: "Autumn supper" }));
    await tab.change(added(7));
    await tab.change(without(8));
    await tab.change(worded(1, { notes: "Top table" }));
    await session.pass(10_000);
    await tab.looksBack((history) => { history.open(); });
    await looks(tab, 3);
    await brings(tab);
    expect(standing(session).room.pieces.map(({ id }) => id)).toEqual([1, 2, 3, 4].map(pieceId));
    expect(standing(session).room.pieces[0]?.notes).toBe("Top table");
  });
});
