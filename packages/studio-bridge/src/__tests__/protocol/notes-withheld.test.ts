import { describe, expect, it } from "vitest";
import { added, documentOf, moved, piece, PLAN, planOf, without, worded, type Change } from "../../model/protocol/made-up.js";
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
/** What "Keep mine" leaves of the version that stood there. */
/** The plan is nobody's, and stays so. */
const NOBODYS = "Not in an account: kept until Sunday 12:00.";
const OTHER = "The other version, set aside at 12:00, is kept on this device until 23 January.";
const WRITTEN = documentOf(piece(1, { notes: NOTE }), piece(2));

const ofTheVenue = (): ServerState => serverWith([planOf(WRITTEN, { owner: null, secret: "a secret of another browser" })], { staff: ["anna"] });
const noteThere = (session: Session): string | undefined => standing(session).room.pieces[0]?.notes;
const noteHere = (tab: Tab): boolean => tab.plan?.store.read("room")?.includes(NOTE) === true;

/** By the link, with nobody signed in, a table is moved while there is no connection; then they sign in, the page opens again, and they ask for that work. */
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
  await tab.press("bring-along");
  await session.pass(5000);
  return { session, tab };
}

describe("a copy read without the plan's notes, and a reader who is shown them", () => {
  it("nobody has changed the plan: they keep the work, it is saved with the note untouched, and then the note is on their screen", async () => {
    const { session, tab } = await signsInWithWork(ofTheVenue());
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, standing(session).room.pieces[1]?.positionX, noteThere(session), revision(session)]).toEqual(["Saved", 3, NOTE, 2]);
    expect([tab.shown.detail, tab.offers]).toEqual([`${NOBODYS} ${OTHER} This plan has notes that can be shown to you now. Reload to show them.`, ["restore", "reload"]]);
    await tab.press("reload");
    expect([reads(tab), tab.offers, noteHere(tab)]).toEqual([`Saved | ${NOBODYS} ${OTHER}`, ["restore"], true]);
    await tab.change(worded(1, { notes: `${NOTE}, and a high chair` }));
    await session.pass(5000);
    expect([tab.shown.words, noteThere(session)]).toEqual(["Saved", `${NOTE}, and a high chair`]);
    allIsWell(session);
  });

  it("a second window that only hears of the save: it is loaded again too, and then has the same as the first", async () => {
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
    await tab.press("bring-along");
    await tab.press("mine");
    await session.pass(5000);
    expect([tab, other].map((one) => [one.shown.words, one.shown.detail, one.offers, noteHere(one)])).toEqual([
      ["Saved", `${NOBODYS} ${OTHER} This plan has notes that can be shown to you now. Reload to show them.`, ["restore", "reload"], false],
      ["Saved", `${NOBODYS} ${OTHER} Reload to continue.`, ["restore", "reload"], false],
    ]);
    expect([standing(session).room.pieces[1]?.positionX, noteThere(session)]).toEqual([3, NOTE]);
    for (const one of [tab, other]) {
      await one.press("reload");
      expect([reads(one), one.offers, noteHere(one)]).toEqual([`Saved | ${NOBODYS} ${OTHER}`, ["restore"], true]);
    }
    allIsWell(session);
  });

  it("the plan was saved to their account meanwhile: the same", async () => {
    const { session, tab } = await signsInWithWork(serverWith([planOf(WRITTEN, { owner: null, secret: "a secret of another browser" })]), (its) => { its.act({ type: "claim", planId: PLAN, by: "anna" }); });
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, standing(session).room.pieces[1]?.positionX, noteThere(session)]).toEqual(["Saved", 3, NOTE]);
    allIsWell(session);
  });

  it("nothing is unsent: the note comes in as the page opens, no newer version is spoken of, and the guest list is there when they ask for it", async () => {
    const session = new Session(ofTheVenue());
    const tab = await session.open(PLAN, { person: null });
    await tab.types("list", "[\"Ada\"]");
    await session.signIn(0, ANNA);
    expect([reads(tab), noteHere(tab), tab.offers]).toEqual([`Saved | ${NOBODYS}`, true, ["bring-along"]]);
    await tab.press("bring-along");
    expect([reads(tab), noteHere(tab), tab.plan?.store.read("list"), session.sent("save")]).toEqual([`Saved | ${NOBODYS}`, true, "[\"Ada\"]", []]);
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
    await tab.press("bring-along");
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, standing(session).room.pieces.map((one) => one.notes)]).toEqual(["Saved", [NOTE, undefined, "By the window"]]);
    await tab.reopen();
    expect([reads(tab), noteHere(tab), tab.plan?.store.read("room")?.includes("By the window")]).toEqual([`Saved | ${NOBODYS} ${OTHER}`, true, true]);
    allIsWell(session);
  });

  it("a note of their own had a name in it that is erased, and a colleague takes that piece away: they are asked before the note goes back with their version", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null, secret: "a secret of another browser" })]));
    const tab = await session.open(PLAN, { person: null });
    await tab.change(worded(1, { notes: "Mary Smith: nut allergy" }));
    await session.pass(5000);
    expect([tab.shown.words, noteThere(session)]).toEqual(["Saved", "Mary Smith: nut allergy"]);
    tab.close();
    session.act({ type: "erasure", planId: PLAN, name: "Mary Smith" });
    session.act({ type: "colleague-saves", planId: PLAN, document: documentOf(piece(2)) });
    tab.online = false;
    tab.start();
    await session.settle();
    await session.pass(11_000);
    await tab.change(moved(7, 2));
    tab.online = true;
    await tab.page("online");
    await session.pass(5000);
    await tab.press("reload");
    await tab.press("mine");
    await session.pass(5000);
    // The note goes with its piece again, so they are asked before anything is sent.
    expect([standing(session).room.pieces.length, tab.shown.detail?.includes("Do they stay?"), tab.offers]).toEqual([1, true, ["words-stay", "words-go"]]);
    await tab.press("words-go");
    await session.pass(5000);
    expect([tab.shown.state, tab.offers]).toEqual(["changed-elsewhere", ["mine", "theirs"]]);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, standing(session).room.pieces.map((one) => one.notes?.includes("Mary Smith") ?? false)]).toEqual(["Saved", [false, false]]);
    allIsWell(session);
  });

  it("notes were taken out of the plan on their day meanwhile: nothing is asked of them, and nothing stands in the way of the work", async () => {
    const { session, tab } = await signsInWithWork(ofTheVenue(), (its) => { its.act({ type: "retention-pass", planId: PLAN }); });
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, standing(session).room.pieces[1]?.positionX, noteThere(session)]).toEqual(["Saved", 3, undefined]);
    allIsWell(session);
  });

  it("a name was erased from a note that they were never shown: the work is saved, and the rest of that note stays", async () => {
    const { session, tab } = await signsInWithWork(serverWith([planOf(documentOf(piece(1, { notes: "Mary Smith: nut allergy" }), piece(2)), { owner: null, secret: "a secret of another browser" })], { staff: ["anna"] }), (its) => { its.act({ type: "erasure", planId: PLAN, name: "Mary Smith" }); });
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, standing(session).room.pieces[1]?.positionX, noteThere(session)]).toEqual(["Saved", 3, "Erased: nut allergy"]);
    allIsWell(session);
  });
});

// ---------------------------------------------------------------------------
// A note that somebody wrote by the plan's link. The platform keeps it and does
// not show it to them again, so their page leaves it out of every later save:
// that is right for as long as the platform has it. Once somebody has cleared it
// or taken its table away, "Keep mine" has to send it with the table again.
// ---------------------------------------------------------------------------

describe("a note that somebody wrote by the plan's link, and a colleague who saves after them", () => {
  const OWN = "Mary Smith: nut allergy";
  const noNote: Change = (document) => ({ ...document, room: { ...document.room, pieces: document.room.pieces.map(({ notes: _notes, ...one }) => one) } });
  const notes = (session: Session): readonly (string | undefined)[] => standing(session).room.pieces.map((one) => one.notes);
  const notesHere = (tab: Tab): boolean => tab.plan?.store.read("room")?.includes(OWN) === true;
  const colleague = (session: Session, change: Change): void => { session.act({ type: "colleague-saves", planId: PLAN, document: change(standing(session)) }); };

  /** Their note on the first of two tables is saved. */
  async function hasWritten(): Promise<{ readonly session: Session; readonly tab: Tab }> {
    const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null, secret: "a secret of another browser" })]));
    const tab = await session.open(PLAN, { person: null });
    await tab.change(worded(1, { notes: OWN }));
    await session.pass(5000);
    expect([tab.shown.words, notes(session)]).toEqual(["Saved", [OWN, undefined]]);
    return { session, tab };
  }

  /** The table goes from the plan, and their own last version is brought back. */
  async function bringsItBack(meanwhile: (session: Session) => void = () => undefined): Promise<{ readonly session: Session; readonly tab: Tab }> {
    const { session, tab } = await hasWritten();
    colleague(session, without(1));
    meanwhile(session);
    await session.pass(61_000);
    await tab.press("reload");
    await tab.press("restore");
    await session.pass(5000);
    return { session, tab };
  }

  it("the table was taken away, and they bring their own version back and keep it: the note goes with the table, and stays when they go on", async () => {
    const { session, tab } = await bringsItBack();
    expect([tab.shown.state, notesHere(tab), notes(session)]).toEqual(["changed-elsewhere", true, [undefined]]);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, notesHere(tab), notes(session)]).toEqual(["Saved", true, [OWN, undefined]]);
    allIsWell(session);
    await tab.change(moved(4));
    await session.pass(5000);
    expect([tab.shown.words, place(session), notes(session)]).toEqual(["Saved", 4, [OWN, undefined]]);
    await tab.reopen();
    expect([tab.shown.words, notes(session)]).toEqual(["Saved", [OWN, undefined]]);
    allIsWell(session);
  });

  it("the same, and the answer to that save is lost and the page closed: it is found to be there, and nothing is asked again", async () => {
    const { session, tab } = await bringsItBack();
    session.answers = false;
    await tab.press("mine");
    const [sending] = session.wire;
    if (sending === undefined) throw new Error("Nothing was sent.");
    session.arrive(sending);
    session.lose(sending);
    tab.close();
    session.answers = true;
    tab.start();
    await session.settle();
    await session.pass(5000);
    expect([tab.shown.words, notes(session), tab.offers.includes("mine")]).toEqual(["Saved", [OWN, undefined], false]);
    allIsWell(session);
  });

  it("the note is cleared in the very version they have, as the earlier planner writes: it goes from their page too, and does not come back with their next change", async () => {
    const { session, tab } = await hasWritten();
    tab.close();
    session.act({ type: "older-route-writes", planId: PLAN, movesRevision: false, clearsNotes: true });
    tab.start();
    await session.settle();
    expect([tab.shown.words, notesHere(tab)]).toEqual(["Saved", false]);
    await tab.change(moved(4));
    await session.pass(5000);
    expect([tab.shown.words, place(session), notesHere(tab), notes(session).join("")]).toEqual(["Saved", 4, false, ""]);
    allIsWell(session);
  });

  it("a name in the note is erased while they have a change that is not sent: the change is saved, nothing is asked, and the name is not brought back with the table after a colleague has taken it away", async () => {
    const { session, tab } = await hasWritten();
    tab.online = false;
    await tab.page("offline");
    await tab.change(moved(4));
    session.act({ type: "erasure", planId: PLAN, name: "Mary Smith" });
    tab.online = true;
    await tab.page("online");
    await session.pass(5000);
    await tab.press("reload");
    await session.pass(5000);
    // The plan has their note still, without the name; and so has this device.
    expect([reads(tab), place(session), notes(session)[0]?.includes("Erased"), JSON.stringify([...session.deviceAt(0).kept]).includes("Mary Smith")]).toEqual([`Saved | Words were removed from 1 piece for privacy. ${NOBODYS}`, 4, true, false]);
    tab.online = false;
    await tab.page("offline");
    await tab.change(moved(5));
    colleague(session, without(1));
    tab.online = true;
    await tab.page("online");
    await session.pass(5000);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, standing(session).room.pieces.length, notes(session).some((note) => note?.includes("Erased") === true), JSON.stringify(standing(session)).includes("Mary Smith")]).toEqual(["Saved", 2, true, false]);
    allIsWell(session);
  });

  it("the table stood on another, and its note comes back there too", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { stacked: [piece(3)] } as never), piece(2)), { owner: null, secret: "a secret of another browser" })]));
    const tab = await session.open(PLAN, { person: null });
    await tab.change((document) => ({ ...document, room: { ...document.room, pieces: document.room.pieces.map((one) => (one.stacked === undefined ? one : { ...one, stacked: one.stacked.map((member) => ({ ...member, notes: OWN })) })) } }));
    await session.pass(5000);
    const stackedNote = (): string | undefined => standing(session).room.pieces[0]?.stacked?.[0]?.notes;
    expect([tab.shown.words, stackedNote()]).toEqual(["Saved", OWN]);
    tab.online = false;
    await tab.page("offline");
    await tab.change(moved(5, 2));
    colleague(session, (document) => ({ ...document, room: { ...document.room, pieces: document.room.pieces.map((one) => (one.stacked === undefined ? one : { ...one, stacked: one.stacked.map(({ notes: _notes, ...member }) => member) })) } }));
    tab.online = true;
    await tab.page("online");
    await session.pass(5000);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, stackedNote()]).toEqual(["Saved", OWN]);
    allIsWell(session);
  });

  it("the note was cleared, and they and the colleague have made the very same change: they are asked, and the note does not go back by itself", async () => {
    const { session, tab } = await hasWritten();
    tab.online = false;
    await tab.page("offline");
    await tab.change(moved(5));
    colleague(session, (document) => moved(5)(noNote(document)));
    tab.online = true;
    await tab.page("online");
    await session.pass(65_000);
    expect([tab.shown.state, tab.offers, notes(session)]).toEqual(["changed-elsewhere", ["mine", "theirs"], [undefined, undefined]]);
    await tab.press("theirs");
    await session.pass(5000);
    expect([tab.shown.words, notesHere(tab), notes(session)]).toEqual(["Saved", false, [undefined, undefined]]);
    allIsWell(session);
  });

  it("the plan's notes have had their day before the table comes back: it comes without the note", async () => {
    const { session, tab } = await bringsItBack((its) => { its.act({ type: "retention-pass", planId: PLAN }); });
    if (tab.offers.includes("reload")) await tab.press("reload");
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, notesHere(tab), notes(session)]).toEqual(["Saved", false, [undefined, undefined]]);
    allIsWell(session);
  });

  it("a colleague has written a note on the same table, or put in a table with one: nothing is sent, the page says why, and the other version can be opened", async () => {
    for (const change of [worded(1, { notes: "By the door" }), added(3, { notes: "By the door" })]) {
      const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null, secret: "a secret of another browser" })]));
      const tab = await session.open(PLAN, { person: null });
      tab.online = false;
      await tab.page("offline");
      await tab.change(worded(1, { notes: OWN }));
      colleague(session, change);
      tab.online = true;
      await tab.page("online");
      await session.pass(5000);
      await tab.press("mine");
      await session.pass(5000);
      expect([reads(tab), tab.offers, session.sent("save").length]).toEqual([
        "Changed elsewhere | This plan was changed today at 12:00. The other version has a note that cannot be shown here, and yours would take its place. Show the other version to go on.", ["theirs"], 0,
      ]);
      expect(notes(session)).toContain("By the door");
      await tab.press("theirs");
      await session.pass(5000);
      expect([tab.shown.words, tab.offers, notesHere(tab)]).toEqual(["Saved", ["restore"], false]);
      allIsWell(session);
    }
  });

  it("the same, and what was in the way goes: they take their own note back, or the colleague takes theirs. They can keep theirs again", async () => {
    for (const goes of ["theirs", "the colleague's"]) {
      const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null, secret: "a secret of another browser" })]));
      const tab = await session.open(PLAN, { person: null });
      tab.online = false;
      await tab.page("offline");
      await tab.change((document) => moved(6, 2)(worded(1, { notes: OWN })(document)));
      colleague(session, worded(1, { notes: "By the door" }));
      tab.online = true;
      await tab.page("online");
      await session.pass(5000);
      await tab.press("mine");
      await session.pass(5000);
      expect(tab.offers).toEqual(["theirs"]);
      if (goes === "theirs") await tab.change(noNote);
      else colleague(session, noNote);
      await session.pass(65_000);
      expect([goes, tab.shown.state, reads(tab).includes("cannot be shown here"), tab.offers]).toEqual([goes, "changed-elsewhere", false, ["mine", "theirs"]]);
      await tab.press("mine");
      await session.pass(5000);
      expect([goes, tab.shown.words, standing(session).room.pieces[1]?.positionX, notes(session)]).toEqual([goes, "Saved", 6, goes === "theirs" ? ["By the door", undefined] : [OWN, undefined]]);
      allIsWell(session);
    }
  });
});
