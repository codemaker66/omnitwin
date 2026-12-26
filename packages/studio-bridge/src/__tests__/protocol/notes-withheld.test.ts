import { describe, expect, it } from "vitest";
import { added, documentOf, moved, piece, PLAN, planOf, worded } from "../../model/protocol/made-up.js";
import { serverWith, type ServerState } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { allIsWell, place, placeHere, reads, revision, standing } from "./at-the-page.js";

// ---------------------------------------------------------------------------
// A copy that was read without the plan's notes, and a reader who is shown them
// (contract 4.6): somebody works in a plan by its link, and then signs in as one
// of the venue's people, or as the one whose plan it is. What was not shown to
// them then is not missing from their work, and no save of it may take it out.
// ---------------------------------------------------------------------------

const ANNA = { kind: "signed-in", personId: "anna" } as const;
const NOTE = "Table 1: nut allergy";
const WRITTEN = documentOf(piece(1, { notes: NOTE }), piece(2));

const ofTheVenue = (): ServerState => serverWith([planOf(WRITTEN, { owner: null, secret: "a secret of another browser" })], { staff: ["anna"] });
const noteThere = (session: Session): string | undefined => standing(session).room.pieces[0]?.notes;
const noteHere = (tab: Tab): boolean => tab.plan?.store.read("room")?.includes(NOTE) === true;

/** By the link, with nobody signed in, a table is moved while there is no connection; then they sign in, and the page opens again. */
async function signsInWithWork(server: ServerState, meanwhile: (session: Session) => void = () => undefined): Promise<{ readonly session: Session; readonly tab: Tab }> {
  const session = new Session(server);
  const tab = await session.open(PLAN, { person: null });
  expect(noteHere(tab)).toBe(false);
  tab.online = false;
  await tab.page("offline");
  await tab.change(moved(3, 2));
  await session.pass(3000);
  meanwhile(session);
  tab.online = true;
  await session.signIn(0, ANNA);
  return { session, tab };
}

describe("a copy read without the plan's notes, and a reader who is shown them", () => {
  it("nobody has changed the plan: nothing is asked, the work is saved with the note untouched, and then the note is on their screen", async () => {
    const { session, tab } = await signsInWithWork(ofTheVenue());
    expect([tab.shown.words, standing(session).room.pieces[1]?.positionX, noteThere(session), revision(session)]).toEqual(["Saved", 3, NOTE, 2]);
    expect([tab.shown.detail, tab.offers]).toEqual(["This plan has notes that can be shown to you now. Reload to show them.", ["reload"]]);
    await tab.press("reload");
    expect([reads(tab), tab.offers, noteHere(tab)]).toEqual(["Saved", [], true]);
    await tab.change(worded(1, { notes: `${NOTE}, and a high chair` }));
    await session.pass(5000);
    expect([tab.shown.words, noteThere(session)]).toEqual(["Saved", `${NOTE}, and a high chair`]);
    allIsWell(session);
  });

  it("a second window that only hears of the save: it says the same as the first", async () => {
    const session = new Session(ofTheVenue());
    const tab = await session.open(PLAN, { person: null });
    const other = await session.open(PLAN, { person: null });
    for (const one of [tab, other]) {
      one.online = false;
      await one.page("offline");
    }
    await tab.change(moved(3, 2));
    await session.pass(3000);
    for (const one of [tab, other]) one.online = true;
    await session.signIn(0, ANNA);
    await session.pass(5000);
    const said = ["Saved", "This plan has notes that can be shown to you now. Reload to show them.", ["reload"], false];
    expect([tab, other].map((one) => [one.shown.words, one.shown.detail, one.offers, noteHere(one)])).toEqual([said, said]);
    expect([standing(session).room.pieces[1]?.positionX, noteThere(session)]).toEqual([3, NOTE]);
    for (const one of [tab, other]) {
      await one.press("reload");
      expect([reads(one), one.offers, noteHere(one)]).toEqual(["Saved", [], true]);
    }
    allIsWell(session);
  });

  it("the plan was saved to their account meanwhile: the same", async () => {
    const { session, tab } = await signsInWithWork(serverWith([planOf(WRITTEN, { owner: null, secret: "a secret of another browser" })]), (its) => { its.act({ type: "claim", planId: PLAN, by: "anna" }); });
    await session.pass(5000);
    expect([tab.shown.words, standing(session).room.pieces[1]?.positionX, noteThere(session)]).toEqual(["Saved", 3, NOTE]);
    allIsWell(session);
  });

  it("nothing of theirs is unsent: the note comes in as the page opens, and no newer version is spoken of", async () => {
    const session = new Session(ofTheVenue());
    const tab = await session.open(PLAN, { person: null });
    await tab.types("list", "[\"Ada\"]");
    await session.signIn(0, ANNA);
    expect([reads(tab), noteHere(tab), tab.plan?.store.read("list"), session.sent("save")]).toEqual(["Saved", true, "[\"Ada\"]", []]);
    allIsWell(session);
  });

  it("a colleague has saved since: they are asked, and their own version is kept over the other with the note untouched", async () => {
    const { session, tab } = await signsInWithWork(ofTheVenue(), (its) => { its.act({ type: "colleague-saves", planId: PLAN, document: moved(9)(WRITTEN) }); });
    await session.pass(5000);
    expect([tab.shown.state, tab.offers]).toEqual(["changed-elsewhere", ["mine", "theirs"]]);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, standing(session).room.pieces.map((one) => one.positionX), noteThere(session)]).toEqual(["Saved", [0, 3], NOTE]);
    allIsWell(session);
  });

  it("the other version is chosen, and then theirs is brought back and kept: the note is there through all of it", async () => {
    const { session, tab } = await signsInWithWork(ofTheVenue(), (its) => { its.act({ type: "colleague-saves", planId: PLAN, document: moved(9)(WRITTEN) }); });
    await session.pass(5000);
    await tab.press("theirs");
    await session.pass(5000);
    expect([tab.shown.words, placeHere(tab), noteHere(tab)]).toEqual(["Saved", 9, true]);
    await tab.press("restore");
    await session.pass(5000);
    expect([tab.shown.state, placeHere(tab)]).toEqual(["changed-elsewhere", 0]);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, place(session), noteThere(session)]).toEqual(["Saved", 0, NOTE]);
    allIsWell(session);
  });

  it("a colleague has written a note since and moved nothing: they are asked, and the new note stays when they keep theirs", async () => {
    const { session, tab } = await signsInWithWork(ofTheVenue(), (its) => { its.act({ type: "colleague-saves", planId: PLAN, document: worded(2, { notes: "Wheelchair" })(WRITTEN) }); });
    await session.pass(5000);
    expect(tab.shown.state).toBe("changed-elsewhere");
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, standing(session).room.pieces.map((one) => one.notes)]).toEqual(["Saved", [NOTE, "Wheelchair"]]);
    allIsWell(session);
  });

  it("signed in as themselves all along, by its link, and the plan becomes theirs while the page is open: work goes on being saved, and the note stays", async () => {
    const session = new Session(serverWith([planOf(WRITTEN, { owner: null, secret: "a secret of another browser" })]));
    const tab = await session.open(PLAN, { person: "anna" });
    expect(noteHere(tab)).toBe(false);
    session.act({ type: "claim", planId: PLAN, by: "anna" });
    session.act({ type: "colleague-saves", planId: PLAN, document: moved(9)(WRITTEN) });
    await tab.change(moved(3, 2));
    await session.pass(5000);
    expect(tab.shown.state).toBe("changed-elsewhere");
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, noteThere(session)]).toEqual(["Saved", NOTE]);
    await tab.reopen();
    expect([tab.shown.words, tab.offers, noteHere(tab)]).toEqual(["Saved", ["restore"], true]);
    allIsWell(session);
  });

  it("they had written a note of their own by the link: it stands, and so does the one they were not shown", async () => {
    const session = new Session(ofTheVenue());
    const tab = await session.open(PLAN, { person: null });
    await tab.change(added(3, { notes: "By the window" }));
    await session.pass(5000);
    expect(tab.shown.words).toBe("Saved");
    tab.online = false;
    await tab.page("offline");
    await tab.change(moved(3, 2));
    tab.online = true;
    await session.signIn(0, ANNA);
    await session.pass(5000);
    expect([tab.shown.words, standing(session).room.pieces.map((one) => one.notes)]).toEqual(["Saved", [NOTE, undefined, "By the window"]]);
    await tab.reopen();
    expect([reads(tab), noteHere(tab), tab.plan?.store.read("room")?.includes("By the window")]).toEqual(["Saved", true, true]);
    allIsWell(session);
  });

  it("notes were taken out of the plan on their day meanwhile: nothing is asked, and nothing stands in the way of the work", async () => {
    const { session, tab } = await signsInWithWork(ofTheVenue(), (its) => { its.act({ type: "retention-pass", planId: PLAN }); });
    await session.pass(5000);
    expect([tab.shown.words, standing(session).room.pieces[1]?.positionX, noteThere(session)]).toEqual(["Saved", 3, undefined]);
    allIsWell(session);
  });

  it("a name was erased from a note that they were never shown: the work is saved, and the rest of that note stays", async () => {
    const { session, tab } = await signsInWithWork(serverWith([planOf(documentOf(piece(1, { notes: "Mary Smith: nut allergy" }), piece(2)), { owner: null, secret: "a secret of another browser" })], { staff: ["anna"] }), (its) => { its.act({ type: "erasure", planId: PLAN, name: "Mary Smith" }); });
    await session.pass(5000);
    expect([tab.shown.words, standing(session).room.pieces[1]?.positionX, noteThere(session)]).toEqual(["Saved", 3, "Erased: nut allergy"]);
    allIsWell(session);
  });
});
