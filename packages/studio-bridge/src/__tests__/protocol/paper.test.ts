import { describe, expect, it } from "vitest";
import { annasPlan, documentOf, moved, piece, PLAN, planOf, worded } from "../../model/protocol/made-up.js";
import { paperOf, paperText } from "../../model/protocol/links.js";
import { currentOf, type ServerPlan, type ServerState } from "../../model/protocol/server.js";
import { Session, type Sending, type Tab } from "../../model/protocol/session.js";
import type { NetworkAnswer, PageFile } from "../../ports/index.js";
import type { SharingPaper } from "../../ports/studio-surface.js";
import { allIsWell, revision } from "./at-the-page.js";

// The plan as a PDF, in the sheet of "Share this plan" (contract 6.7). It is a paper of what the platform holds, so what
// is not saved yet comes first, and a file that shows an older plan than the page is not handed out as the plan.

const OPEN = { saveRoute: "open", adoption: "open", newPlans: "open", sendRoute: "open" } as const;
const SECRET = "a secret of this browser";
const theServer = (more: Partial<ServerPlan> = {}, server: Partial<Omit<ServerState, "plans">> = {}): ServerState => annasPlan(more, { switches: OPEN, ...server });
async function sheetOf(server = theServer(), person: string | null = "anna"): Promise<{ readonly session: Session; readonly tab: Tab }> {
  const session = new Session(server);
  if (person === null) session.deviceAt(0).secrets.set(PLAN, SECRET);
  const tab = await session.open(PLAN, { person });
  await tab.opensSheet();
  return { session, tab };
}
const NAME = "Grand Hall plan.pdf";
const IDLE: SharingPaper = {
  title: "As a PDF",
  line: "The plan’s name, the room, where each piece stands, how many there are of each, and whether the venue has approved the plan. No guests, notes, prices, date or running order. Later changes are not in it.",
  working: null, problem: null, file: null, makeWords: "Make a PDF",
};
const READY = { ...IDLE, makeWords: null, file: { name: NAME, words: "It shows the plan as saved at 12:00.", saveWords: "Download", sendWords: "Send it…" } };
const OLD = { ...IDLE, problem: "The plan has changed since the PDF was made.", makeWords: "Make it again" };
/** What stands on it, as whoever opens the file reads it. */
const text = ({ pdf }: PageFile): string => atob(pdf);
const papers = (session: Session): number => session.asked.filter((one) => one.what === "paper").length;
const refused = (status: number, code: string, more: object = {}): NetworkAnswer => ({ kind: "response", status, isJson: true, json: { error: "A sentence.", code, ...more } });
const given = (more: object = {}): NetworkAnswer => ({ kind: "response", status: 200, isJson: true, json: { data: { name: NAME, pdf: btoa(paperText(PLAN, 1)), revision: 1, savedAt: "2026-12-24T12:00:00.000Z", timezone: "Europe/London", ...more } } });
function onItsWay(session: Session): Sending {
  const one = session.wire.find((sending) => sending.asked.what === "paper" && !sending.alone);
  if (one === undefined) throw new Error("No paper is on its way");
  return one;
}
async function answered(session: Session, by: NetworkAnswer): Promise<void> {
  const one = onItsWay(session);
  one.answered(by);
  session.wire = session.wire.filter((other) => other.asked !== one.asked);
  await session.settle();
}

describe("the plan as a PDF", () => {
  it("says what it holds, is made of the plan as saved, and is taken to this device or handed on", async () => {
    const { session, tab } = await sheetOf();
    expect(tab.paper).toEqual(IDLE);
    await tab.makesPaper();
    expect(tab.paper).toEqual(READY);
    await tab.takesPaper("save");
    await tab.takesPaper("send");
    expect([tab.kept, tab.handedOn].map((files) => files.map((file) => [file.name, text(file)]))).toEqual(Array(2).fill([[NAME, paperText(PLAN, revision(session))]]));
    // The file stays there for another press, and is gone with the sheet.
    expect(tab.paper).toEqual(READY);
    await tab.shutsSheet();
    await tab.takesPaper("save");
    await tab.opensSheet();
    expect([tab.paper, tab.kept.length, papers(session)]).toEqual([IDLE, 1, 1]);
    allIsWell(session);
  });

  it("whoever made a plan with no account has it too, and a device that cannot send a file on offers only to keep it", async () => {
    const { session, tab } = await sheetOf(theServer({ owner: null, secret: SECRET }), null);
    tab.sendsFiles = "no-way";
    await tab.makesPaper();
    expect(tab.paper).toEqual({ ...READY, file: { ...READY.file, sendWords: null } });
    allIsWell(session);
  });

  it("waits for the last change to be saved, says so, and then shows that change", async () => {
    const { session, tab } = await sheetOf();
    const before = revision(session);
    session.answers = false;
    await tab.change(moved(3));
    await tab.makesPaper();
    expect(tab.paper).toEqual({ ...IDLE, working: "Saving your last changes first…", makeWords: null });
    session.answers = true;
    await session.pass(2_000);
    expect([papers(session), tab.paper.file?.name]).toEqual([1, NAME]);
    await tab.takesPaper("save");
    expect([revision(session) > before, tab.kept.map(text)]).toEqual([true, [paperText(PLAN, revision(session))]]);
    allIsWell(session);
  });

  it("a change that does not get there leaves nobody with a paper that lacks it: after ten seconds it says why, and nothing was asked for", async () => {
    const { session, tab } = await sheetOf();
    session.answers = false;
    await tab.change(moved(3));
    await tab.makesPaper();
    await session.pass(9_000);
    expect(tab.paper.working).toBe("Saving your last changes first…");
    await session.pass(1_500);
    expect([tab.paper, papers(session)]).toEqual([{ ...IDLE, problem: "Your last changes are not saved yet, and the PDF would leave them out. Make it once they are." }, 0]);
    session.answers = true;
    await session.pass(40_000);
    // It does not come by itself once they have been told that it did not, and nothing says any more that they are not saved.
    expect([papers(session), tab.paper]).toEqual([0, IDLE]);
    await tab.makesPaper();
    expect(tab.paper.file).not.toBeNull();
    allIsWell(session);
  });

  it("while the page asks which of two versions stands, it says at once that the last changes are not saved", async () => {
    const { session, tab } = await sheetOf();
    session.act({ type: "colleague-saves", planId: PLAN, document: { ...currentOf(session.server.plans[PLAN] ?? never()).document, room: { pieces: [piece(9)], tableSets: null } } });
    await tab.change(moved(3));
    await session.pass(3_000);
    expect(tab.offers).toEqual(["mine", "theirs"]);
    await tab.makesPaper();
    expect([tab.paper.problem, tab.paper.working, papers(session)]).toEqual(["Your last changes are not saved yet, and the PDF would leave them out. Make it once they are.", null, 0]);
    allIsWell(session);
  });

  it("a plan that changes after it was made is not handed out by the old file: it offers to make it again", async () => {
    const { session, tab } = await sheetOf();
    await tab.makesPaper();
    await tab.change(moved(3));
    expect(tab.paper).toEqual(OLD);
    await tab.takesPaper("save");
    await tab.takesPaper("send");
    await session.pass(3_000);
    expect([tab.paper, tab.kept, tab.handedOn]).toEqual([OLD, [], []]);
    await tab.makesPaper();
    await tab.takesPaper("save");
    expect(tab.kept.map(text)).toEqual([paperText(PLAN, revision(session))]);
    allIsWell(session);
  });

  it("where somebody has saved since this page read the plan, it says that the paper shows more than the page does", async () => {
    const { session, tab } = await sheetOf();
    session.wall += 5 * 60_000;
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(7) });
    await tab.makesPaper();
    expect(tab.paper).toMatchObject({ problem: null, file: { words: "It shows a newer version than this page does, saved at 12:05." } });
    await tab.takesPaper("save");
    expect(tab.kept.map(text)).toEqual([paperText(PLAN, revision(session))]);
    allIsWell(session);
  });

  it("the page does not load itself again under a file that stands there, and does once the sheet is shut", async () => {
    const { session, tab } = await sheetOf();
    await tab.rests(true);
    await tab.makesPaper();
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(7) });
    await session.pass(61_000);
    // What was made before is not the plan any more, and that is said where they are looking.
    expect([tab.reloads, tab.offers, tab.paper]).toEqual([0, ["reload"], OLD]);
    await tab.shutsSheet();
    expect(tab.reloads).toBe(1);
    allIsWell(session);
  });

  it("an answer that is lost is asked for again, twice, and then it says that there is none; nothing but the person asks again", async () => {
    const { session, tab } = await sheetOf();
    session.answers = false;
    await tab.makesPaper();
    expect(tab.paper).toMatchObject({ working: "Making the PDF…", makeWords: null });
    await answered(session, { kind: "none", why: "failed" });
    // A press meanwhile asks for no second one.
    await tab.makesPaper();
    expect(papers(session)).toBe(1);
    await session.pass(1_000);
    expect([papers(session), tab.paper.working]).toEqual([2, "No answer yet. Asking again…"]);
    // What is no PDF is no answer either.
    await answered(session, { kind: "response", status: 200, isJson: true, json: { data: { name: NAME, pdf: btoa("<!doctype html>"), revision: 1, savedAt: "2026-12-24T12:00:00.000Z" } } });
    await session.pass(3_000);
    expect(papers(session)).toBe(3);
    await answered(session, { kind: "response", status: 502, isJson: false, json: null });
    expect(tab.paper).toEqual({ ...IDLE, problem: "The PDF could not be made. Try again." });
    await session.pass(30_000);
    expect(papers(session)).toBe(3);
    session.answers = true;
    await tab.makesPaper();
    expect(tab.paper).toEqual(READY);
    allIsWell(session);
  });

  it("an answer that comes once the sheet is shut is nobody's, also while another is being made in the sheet that was opened again", async () => {
    const { session, tab } = await sheetOf();
    session.answers = false;
    await tab.makesPaper();
    const late = onItsWay(session);
    session.wire = session.wire.filter((one) => one !== late);
    await tab.shutsSheet();
    await tab.opensSheet();
    expect(tab.paper).toEqual(IDLE);
    session.answers = true;
    await tab.change(moved(3));
    await session.pass(5_000);
    session.answers = false;
    await tab.makesPaper();
    late.answered({ kind: "response", status: 200, isJson: true, json: { data: { name: NAME, pdf: btoa("%PDF-1.3 late"), revision: 9, savedAt: "2026-12-24T12:00:00.000Z" } } });
    await session.settle();
    expect(tab.paper).toEqual({ ...IDLE, working: "Making the PDF…", makeWords: null });
    session.answers = true;
    await session.settle();
    await tab.takesPaper("save");
    expect(tab.kept.map(text)).toEqual([paperText(PLAN, revision(session))]);
    allIsWell(session);
  });

  it("while it is made again the old one is not handed out, and there is one button for it and not two", async () => {
    const { session, tab } = await sheetOf();
    await tab.makesPaper();
    await tab.change(moved(3));
    await session.pass(3_000);
    session.answers = false;
    await tab.makesPaper();
    await tab.takesPaper("save");
    expect([tab.paper, tab.kept]).toEqual([{ ...IDLE, working: "Making the PDF…", makeWords: null }, []]);
  });

  it("a plan that has stopped being theirs to share, by what the minute's question hears: its file goes with the links", async () => {
    const { session, tab } = await sheetOf();
    await tab.makesPaper();
    expect(tab.paper.file).not.toBeNull();
    session.act({ type: "claim", planId: PLAN, by: "ben" });
    await session.pass(61_000);
    expect(tab.sharing.sheet?.paper ?? null).toBeNull();
    await tab.takesPaper("save");
    // Back in their hands, it is made anew: what was made before stands nowhere.
    session.act({ type: "claim", planId: PLAN, by: "anna" });
    await session.pass(61_000);
    await session.pass(61_000);
    expect([tab.kept, tab.sharing.sheet?.paper?.file ?? null]).toEqual([[], null]);
  });

  it.each([
    ["with no connection nothing is asked for", null, "There is no connection. Make the PDF once there is."],
    ["the room is out of use", refused(409, "PLAN_ROOM_NOT_IN_USE"), "The venue is not using this room now, so there is no PDF of the plan."],
    ["asked for too often", refused(429, "RATE_LIMITED", { retryAfterSeconds: 120 }), "That was asked for too often in a short time. Try again in 2 minutes."],
  ] as const)("%s, and it says so", async (_what, answer, problem) => {
    const { session, tab } = await sheetOf();
    if (answer === null) await tab.page("offline");
    else session.answers = false;
    await tab.makesPaper();
    if (answer !== null) await answered(session, answer);
    expect([tab.paper, papers(session)]).toEqual([{ ...IDLE, problem }, answer === null ? 0 : 1]);
  });

  describe("what it says goes once that is over", () => {
    it("the connection is back", async () => {
      const { tab } = await sheetOf();
      await tab.page("offline");
      await tab.makesPaper();
      expect(tab.paper.problem).toBe("There is no connection. Make the PDF once there is.");
      await tab.page("online");
      expect(tab.paper).toEqual(IDLE);
    });

    it.each([["the time that was named", { retryAfterSeconds: 120 }, 120_000], ["five minutes, where none was named", {}, 300_000]])("it was asked for too often, and %s has gone by", async (_what, more, ms) => {
      const { session, tab } = await sheetOf();
      session.answers = false;
      await tab.makesPaper();
      await answered(session, refused(429, "RATE_LIMITED", more));
      session.answers = true;
      await session.pass(ms - 2_000);
      expect(tab.paper.problem).toContain("That was asked for too often");
      await session.pass(3_000);
      expect(tab.paper).toEqual(IDLE);
    });

    it("they take the file away after all", async () => {
      const { tab } = await sheetOf();
      tab.sendsFiles = "refuses";
      await tab.makesPaper();
      await tab.takesPaper("send");
      expect(tab.paper.problem).toContain("did not open its own way");
      await tab.takesPaper("save");
      expect(tab.paper).toEqual(READY);
    });

    it("they have signed in again at the same page", async () => {
      const { session, tab } = await sheetOf();
      session.answers = false;
      await tab.makesPaper();
      await answered(session, refused(401, "SIGN_IN_ENDED"));
      await answered(session, refused(401, "SIGN_IN_ENDED"));
      expect(tab.sheet.actions).toHaveLength(1);
      await session.signIn(0, { kind: "signed-in", personId: "anna" });
      expect(tab.sheet).toMatchObject({ actions: [], paper: IDLE });
    });
  });

  it.each([
    ["the plan is with the venue", { type: "review", planId: PLAN, status: "submitted" }],
    ["saving has been closed", { type: "switches", switches: { ...OPEN, saveRoute: "closed" } }],
  ] as const)("%s, and their last change came too late: it says at once that this cannot be saved now", async (_what, act) => {
    const { session, tab } = await sheetOf();
    session.act(act);
    await tab.change(moved(3));
    await session.pass(3_000);
    expect(tab.shown.state).not.toBe("saving");
    await tab.makesPaper();
    expect([tab.paper, papers(session)]).toEqual([{ ...IDLE, problem: "Your last changes cannot be saved now, and the PDF would leave them out." }, 0]);
  });

  it("the platform will not take their last change as it is: it says that at once too", async () => {
    const { session, tab } = await sheetOf();
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1_500);
    session.wire.filter(({ asked }) => asked.what === "save").forEach((save) => { session.answer(save, refused(422, "PLAN_DOCUMENT_INVALID")); });
    await session.settle();
    await tab.makesPaper();
    expect(tab.paper).toMatchObject({ working: null, problem: "Your last changes cannot be saved now, and the PDF would leave them out." });
  });

  it("it asks them first whether words stay that may have been removed: nothing is saved before they have answered, and it does not wait for that", async () => {
    // A save that a full device kept no note of, and a name in it that has been erased since: only they can say.
    const session = new Session(theServer({ versions: planOf(documentOf(piece(1), piece(2))).versions }));
    const tab = await session.open(PLAN, { person: "anna" });
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1_500);
    session.wire.forEach((save) => { session.lose(save, "failed"); });
    tab.online = false;
    await tab.page("offline");
    await tab.change(worded(1, { label: "The table of Mary Smith" }));
    await session.pass(1_500);
    session.answers = true;
    session.deviceOf(tab).full = true;
    tab.online = true;
    await tab.reopen();
    session.answers = false;
    await session.pass(1_500);
    session.wire.forEach((save) => { session.arrive(save); });
    session.act({ type: "erasure", planId: PLAN, name: "Mary Smith" });
    session.deviceOf(tab).full = false;
    session.answers = true;
    await tab.reopen();
    await session.pass(61_000);
    expect(tab.offers).toEqual(["words-stay", "words-go"]);
    await tab.opensSheet();
    await tab.makesPaper();
    expect([tab.paper, papers(session)]).toEqual([{ ...IDLE, problem: "Your last changes are not saved yet, and the PDF would leave them out. Make it once they are." }, 0]);
  });

  it("the venue has approved the plan since: the file that says otherwise is not handed out", async () => {
    const { session, tab } = await sheetOf();
    await tab.makesPaper();
    for (const status of ["submitted", "approved"] as const) session.act({ type: "review", planId: PLAN, status });
    await session.pass(61_000);
    expect(tab.paper).toEqual(OLD);
    await tab.takesPaper("save");
    await tab.makesPaper();
    await tab.takesPaper("save");
    expect(tab.kept.map((file) => paperOf(file).isApproved)).toEqual([true]);
    allIsWell(session);
  });

  it("words are taken out of the plan for privacy, and one stood on the file: it goes at once, and the page loads itself again under the open sheet", async () => {
    const { session, tab } = await sheetOf(theServer({ name: "The wedding of Mary Smith" }));
    await tab.makesPaper();
    expect(tab.paper.file).not.toBeNull();
    session.act({ type: "erasure", planId: PLAN, name: "Mary Smith" });
    await session.pass(61_000);
    expect(tab.paper).toEqual(OLD);
    await tab.takesPaper("send");
    // One that is made now has none of it, and the page waits for that like any other.
    await tab.makesPaper();
    await tab.rests(true);
    expect([tab.reloads, tab.paper.file !== null]).toEqual([0, true]);
    await tab.takesPaper("save");
    expect([tab.handedOn, tab.kept.map((file) => paperOf(file).name.includes("Mary"))]).toEqual([[], [false]]);
    await tab.shutsSheet();
    expect(tab.reloads).toBe(1);

    const other = await sheetOf(theServer({ name: "The wedding of Mary Smith" }));
    await other.tab.makesPaper();
    await other.tab.rests(true);
    other.session.act({ type: "erasure", planId: PLAN, name: "Mary Smith" });
    await other.session.pass(61_000);
    expect(other.tab.reloads).toBe(1);
    allIsWell(session);
    allIsWell(other.session);
  });

  it.each([
    ["the reader's own clock says the same", {}, "at 12:00"],
    ["another hour", { timezone: "Asia/Tokyo" }, "at 21:00, by the venue’s clock"],
    ["and another day", { timezone: "Asia/Tokyo", savedAt: "2026-12-23T16:30:00.000Z" }, "at 01:30, by the venue’s clock"],
    ["a clock that nobody knows", { timezone: "Mars/Olympus" }, "at 12:00"],
  ])("it says when that was as the sheet does, by the venue's clock: %s", async (_what, more, when) => {
    const { session, tab } = await sheetOf();
    session.answers = false;
    await tab.makesPaper();
    await answered(session, given(more));
    expect(tab.paper.file?.words).toBe(`It shows the plan as saved ${when}.`);
  });

  it.each([
    [refused(404, "PLAN_NOT_FOUND"), { problem: "This plan is not yours to share any more.", working: null }],
    [refused(403, "FORBIDDEN"), { problem: "This plan is not yours to share any more.", working: null }],
    // An address that this platform has not got yet, or has no more, says nothing of whose the plan is.
    [refused(404, "NOT_FOUND"), { problem: null, working: "No answer yet. Asking again…" }],
  ])("a refusal is read for what it says: %j", async (answer, said) => {
    const { session, tab } = await sheetOf();
    session.answers = false;
    await tab.makesPaper();
    await answered(session, answer);
    if (said.working !== null) await session.pass(1_100);
    expect(tab.paper).toMatchObject(said);
  });

  it("a new token goes with the next try too, where the answer to the first with it is lost", async () => {
    const { session, tab } = await sheetOf();
    session.answers = false;
    await tab.makesPaper();
    await answered(session, refused(401, "SIGN_IN_ENDED"));
    session.lose(onItsWay(session), "failed");
    await session.settle();
    await session.pass(1_100);
    expect([papers(session), session.askedAfresh]).toEqual([3, 2]);
  });

  it("a sign-in that was not taken is shown once more with a new token; one that has ended is said, with the way to sign in", async () => {
    const { session, tab } = await sheetOf();
    session.answers = false;
    await tab.makesPaper();
    await answered(session, refused(401, "SIGN_IN_ENDED"));
    expect([papers(session), session.askedAfresh, tab.paper.working]).toEqual([2, 1, "Making the PDF…"]);
    await answered(session, refused(401, "SIGN_IN_ENDED"));
    expect(tab.sheet).toMatchObject({ actions: [{ id: "sign-in" }], paper: { problem: "Your sign-in has ended. Sign in to make the PDF.", file: null } });
  });

  it("somebody else at the same page, or a plan that is not theirs to share any more: no file of it is left in the sheet", async () => {
    const { session, tab } = await sheetOf();
    await tab.makesPaper();
    await session.signIn(0, { kind: "signed-in", personId: "ben" });
    await session.settle();
    await tab.takesPaper("save");
    expect([tab.plan === null ? null : tab.sharing.sheet?.paper ?? null, tab.kept]).toEqual([null, []]);

    const other = await sheetOf();
    other.session.answers = false;
    await other.tab.makesPaper();
    await answered(other.session, refused(403, "PLAN_NOT_YOURS_TO_SHARE"));
    expect(other.tab.paper).toMatchObject({ problem: "This plan is not yours to share any more.", file: null });
    // How the plan stands with them is found out at once, and not within the minute.
    expect(other.session.wire.some((one) => one.asked.what === "state")).toBe(true);
  });

  it("a device whose own way to send does not open is said to have not opened it, and the file is still there to keep", async () => {
    const { tab } = await sheetOf();
    tab.sendsFiles = "refuses";
    await tab.makesPaper();
    await tab.takesPaper("send");
    expect(tab.paper).toEqual({ ...READY, problem: "This device did not open its own way to send it. Download it, and send it from there." });
  });
});

function never(): never {
  throw new Error("The plan is gone");
}
