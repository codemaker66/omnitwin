import { describe, expect, it } from "vitest";
import { NOTE_WORDS_MAX, type NoteSubject } from "@omnitwin/types";
import {
  asAnotherNote, choicesOf, inTouchSaid, isNoteWritten, namedInstead, newNote, noteRequest, noteSort, openedOn, openedSince, placeWords, readNoteSort,
  sameSubject, severalSaid, subjectDetail, subjectOf, tooLongBy, withAbout, withOpened, withSubject, withWords, wordsToLookUp,
  type NoteWords,
} from "../note-draft.js";
import { alsoOn, noteKindWords, notePlace } from "../note-words.js";
import { NOBODY, VENUE, asker, could, madeId, note, one, person, record, several } from "./note-people.js";

const ELAINE = asker("Elaine Murray", "2027-06-12");
const OTHER_ELAINE = asker("Elaine Murray", "2027-10-02", { detail: "Kelvin Rowing Society", occasion: "ceilidh" });
const WORDS = "Elaine Murray rang, wants 120 chairs not 100, ring back Friday";
const written = (words = WORDS, start: NoteWords = newNote(VENUE, null)): NoteWords => withWords(start, words, null);

describe("what a note is about", () => {
  it("is on nothing until something says so, and then on the one clear match", () => {
    const blank = written();
    expect(subjectOf(blank)).toBeNull();
    expect(wordsToLookUp(blank)).toBe(WORDS);
    const found = withAbout(blank, WORDS, one(ELAINE));
    expect(subjectOf(found)).toBe(ELAINE);
    expect(wordsToLookUp(found)).toBeNull();
  });

  it("takes neither of two who fit alike, though both were found", () => {
    const tie = withAbout(written(), WORDS, several(ELAINE, OTHER_ELAINE));
    expect(subjectOf(tie)).toBeNull();
    expect(subjectOf(withSubject(tie, OTHER_ELAINE))).toBe(OTHER_ELAINE);
  });

  it("does not take an answer for words that have changed since", () => {
    const later = written(`${WORDS}, and Isla too`);
    expect(withAbout(later, WORDS, one(ELAINE))).toBe(later);
  });

  it("is on the record that was open first, whoever the words name, and says whom they name", () => {
    const deal = record("deal", "Isla Kerr's ceilidh");
    const opening = written(WORDS, newNote(VENUE, { kind: "deal", id: deal.id }));
    // Not looked up yet: a name in the words does not get in before it.
    expect(subjectOf(withAbout(opening, WORDS, one(ELAINE)))).toBeNull();
    const opened = withOpened(opening, deal);
    expect(subjectOf(opened)).toBe(deal);
    expect(wordsToLookUp(opened)).toBe(WORDS);
    const named = withAbout(opened, WORDS, one(ELAINE));
    expect(subjectOf(named)).toBe(deal);
    expect(namedInstead(named)).toEqual({ found: [ELAINE], whole: true, more: false });
    // Two of that name are both told, and whoever a part of a name could be.
    expect(namedInstead(withAbout(opened, WORDS, several(ELAINE, OTHER_ELAINE)))).toEqual({ found: [ELAINE, OTHER_ELAINE], whole: true, more: false });
    expect(namedInstead(withAbout(opened, WORDS, { ...could(ELAINE), more: true }))).toEqual({ found: [ELAINE], whole: false, more: true });
    // Of the one who is meant, the others of the name are not told.
    expect(namedInstead(withAbout(opened, WORDS, one(ELAINE, OTHER_ELAINE)))?.found).toEqual([ELAINE]);
    expect(namedInstead(withAbout(opened, WORDS, NOBODY))).toBeNull();
    // Words that have changed since name nobody yet, and what the person said stands.
    expect(namedInstead({ ...named, words: "Isla Kerr rang" })).toBeNull();
    expect(namedInstead(withSubject(named, deal))).toBeNull();
  });

  it("does not call a person somebody else when the record that is open is theirs", () => {
    const theirs: NoteSubject = record("enquiry", "Elaine Murray", { id: ELAINE.links.enquiry ?? "", links: { enquiry: ELAINE.links.enquiry ?? "" }, inTouch: ELAINE.inTouch });
    expect(namedInstead(withAbout(withOpened(written(), theirs), WORDS, one(ELAINE)))).toBeNull();
    // Nor one of two of that name, whose record it is.
    expect(namedInstead(withAbout(withOpened(written(), theirs), WORDS, several(OTHER_ELAINE, ELAINE)))).toBeNull();
  });

  it("falls back to the names in the words where the open record has gone, and leaves a choice already made alone", () => {
    const opening = withAbout(written(WORDS, newNote(VENUE, { kind: "contact", id: madeId() })), WORDS, one(ELAINE));
    expect(subjectOf(withOpened(opening, null))).toBe(ELAINE);
    const chosen = withSubject(opening, OTHER_ELAINE);
    expect(subjectOf(withOpened(chosen, ELAINE))).toBe(OTHER_ELAINE);
    expect(openedOn(chosen, { kind: "contact", id: ELAINE.id })).toBe(chosen);
    expect(openedOn(written(), { kind: "contact", id: ELAINE.id }).open).toEqual({ kind: "contact", id: ELAINE.id });
  });

  it("stays, when it has waited, on the record it was begun on, and says that another is open now", () => {
    const tom = person("Tom Reid");
    const open = { kind: "contact", id: ELAINE.id } as const;
    const begun = withAbout(withOpened(written(), tom), WORDS, NOBODY);
    const again = openedOn(begun, open);
    expect(subjectOf(again)).toBe(tom);
    // Who is named in it can have changed while it waited.
    expect(wordsToLookUp(again)).toBe(WORDS);
    expect(openedSince(again, open)).toBe(open);
    expect(openedSince(again, { kind: "contact", id: tom.id })).toBeNull();
    expect(openedSince(again, null)).toBeNull();
    expect(openedSince(withSubject(again, tom), open)).toBeNull();
    // A press that is on its way, and one that went, keep what they went with.
    const sent: NoteWords = { ...begun, on: { subject: tom, by: "sent" }, earlier: "unanswered" };
    expect(openedOn(sent, open)).toBe(sent);
    expect(openedSince(sent, open)).toBeNull();
    // Named in the words before, it is looked up anew; the record that is open now does not take it over.
    expect(openedOn(withAbout(written(), WORDS, one(ELAINE)), { kind: "contact", id: tom.id })).toMatchObject({ on: null, open: null, read: null });
  });

  it("begins again on the record that is open now when its words are taken out", () => {
    const tom = person("Tom Reid");
    const open = { kind: "contact", id: ELAINE.id } as const;
    const begun = openedOn(withOpened(written(), tom), open);
    expect(withWords(begun, " ", open)).toMatchObject({ on: null, open });
    expect(withWords(begun, "", null)).toMatchObject({ on: null, open: null });
    expect(subjectOf(withWords(begun, "120 chairs", open))).toBe(tom);
    expect(subjectOf(withWords(begun, "", { kind: "contact", id: tom.id }))).toBe(tom);
    expect(subjectOf(withWords(withSubject(begun, tom), "", open))).toBe(tom);
    expect(subjectOf(withWords({ ...begun, earlier: "unanswered" }, "", open))).toBe(tom);
  });

  it("offers the person alone, and whoever else was found, to choose from", () => {
    const choices = choicesOf(withAbout(written(), WORDS, one(ELAINE, OTHER_ELAINE)));
    expect(choices.map(({ subject, says }) => [subject.links, says])).toEqual([
      [{ contact: ELAINE.id }, "On the person alone, not on the enquiry"],
      [OTHER_ELAINE.links, "Kelvin Rowing Society, ceilidh, Saturday 2 October 2027"],
    ]);
    expect(choicesOf(written())).toEqual([]);
  });

  it("is looked for only where there is something to look for", () => {
    for (const words of ["", "  ", "e", "?!"]) expect(wordsToLookUp(written(words)), words).toBeNull();
    expect(wordsToLookUp(written("x".repeat(NOTE_WORDS_MAX + 1)))).toBeNull();
    expect(wordsToLookUp(withSubject(written(), ELAINE))).toBeNull();
    // Emptied, or with too little left to look up, the words take what was found in them along.
    for (const words of ["", "I"]) expect(withWords(withAbout(written(), WORDS, one(ELAINE)), words, null).read, words).toBeNull();
  });
});

describe("in words", () => {
  it("tells two people of one name apart", () => {
    expect(subjectDetail(ELAINE)).toBe("wedding, Saturday 12 June 2027");
    expect(subjectDetail(OTHER_ELAINE)).toBe("Kelvin Rowing Society, ceilidh, Saturday 2 October 2027");
    expect(subjectDetail(person("Isla Kerr"))).toBeNull();
    expect(subjectDetail(record("enquiry", "Isla Kerr", { day: "2027-06-12" }))).toBe("enquiry, Saturday 12 June 2027");
    expect(sameSubject(ELAINE, { ...ELAINE })).toBe(true);
    expect(sameSubject(ELAINE, OTHER_ELAINE)).toBe(false);
    expect(sameSubject(ELAINE, { ...ELAINE, links: { contact: ELAINE.id } })).toBe(false);
  });

  it("says of a deal that is over that it is, in the pipeline's own words", () => {
    const deal = record("deal", "Wedding — Elaine Murray", { detail: "Elaine Murray", occasion: "wedding" });
    expect(subjectDetail(deal)).toBe("deal, Elaine Murray, wedding");
    expect(subjectDetail({ ...deal, closed: "lost" })).toBe("lost deal, Elaine Murray, wedding");
    expect(subjectDetail({ ...deal, closed: "archived" })).toBe("archived deal, Elaine Murray, wedding");
  });

  it("names the record it goes on", () => {
    const id = madeId();
    expect(placeWords(ELAINE)).toBe("Elaine Murray’s record and enquiry");
    expect(placeWords(person("Isla Kerr"))).toBe("Isla Kerr’s record");
    expect(placeWords(person("Isla Kerr", { links: { contact: id, deal: id } }))).toBe("Isla Kerr’s record and deal");
    expect(placeWords(record("deal", "Kerr ceilidh"))).toBe("the deal Kerr ceilidh");
    expect(placeWords(record("booking", "Kerr ceilidh"))).toBe("the booking Kerr ceilidh");
    expect(placeWords(record("booking", "Kerr ceilidh", { links: { booking: id, event: id } }))).toBe("the booking Kerr ceilidh and its event");
  });

  it("says whom a call counts as being in touch with by name, and never for a note", () => {
    expect(inTouchSaid(ELAINE, "in")).toBe("This counts as being in touch with Elaine Murray.");
    expect(inTouchSaid(ELAINE, "note")).toBeNull();
    expect(inTouchSaid(record("event", "Kerr ceilidh"), "out")).toBeNull();
  });

  it("says why it goes on the person when they have several things open", () => {
    expect(severalSaid(ELAINE)).toBeNull();
    expect(severalSaid({ ...ELAINE, others: 2 })).toBe("Elaine Murray has 3 enquiries or deals open, and that is the nearest. The note goes on the person, not on one of them.");
  });

  it("says what a kept note was, and what else it is on", () => {
    expect([noteKindWords("call", "in"), noteKindWords("call", "out"), noteKindWords("call", null), noteKindWords("note", null), noteKindWords("email", null), noteKindWords("other", null)])
      .toEqual(["They rang us", "We rang them", "Call", "Note", "Email", "Note"]);
    const [deal, contact] = [madeId(), madeId()];
    const kept = note("120 chairs", { links: [{ kind: "contact", id: contact, name: "Elaine Murray" }, { kind: "deal", id: deal, name: "Murray wedding" }] });
    expect(alsoOn(kept, { kind: "contact", id: contact })).toBe("On the deal Murray wedding");
    expect(alsoOn(kept, { kind: "deal", id: deal })).toBe("On Elaine Murray");
    expect(alsoOn({ links: [{ kind: "deal", id: deal, name: null }] }, { kind: "contact", id: contact })).toBeNull();
    expect(notePlace(kept)).toBe("Elaine Murray and the deal Murray wedding");
    expect(notePlace({ links: [{ kind: "deal", id: deal, name: null }] })).toBe("the record");
  });
});

describe("a call or a note, from the words", () => {
  it.each([
    "Elaine Murray rang, wants 120 chairs not 100, ring back Friday",
    "Elaine Murray, the bride, rang about the piper",
    "She left a message about the menu",
    "Elaine left us a voicemail",
    "Call from Elaine Murray about the chairs",
    "He has just phoned",
  ])("reads that they rang us: %s", (words) => { expect(readNoteSort(words)).toBe("in"); });

  it.each([
    "Rang Elaine back about the chairs",
    "Tuesday, rang Elaine back",
    "I phoned her about the deposit",
    "Chairs to count\nWe rang Elaine",
    "Left a message for Elaine",
    "Rang her back",
  ])("reads that we rang them: %s", (words) => { expect(readNoteSort(words)).toBe("out"); });

  it.each([
    "Wants 120 chairs, not 100",
    "Rang the florist about the arch",
    "Rang her mother",
    "Nobody rang",
    "Called off the tasting",
    "The evening is called Burns Night",
    "Expecting a call from Elaine",
    "",
  ])("leaves the rest a note: %s", (words) => { expect(readNoteSort(words)).toBe("note"); });

  it("is what the person says it is, once they have said", () => {
    expect(noteSort(written())).toBe("in");
    expect(noteSort({ ...written(), sort: "note" })).toBe("note");
  });
});

describe("what is sent", () => {
  it("is the words, trimmed, on exactly what the button named", () => {
    expect(noteRequest(written(`  ${WORDS}\n`), ELAINE)).toEqual({ kind: "call", direction: "in", words: WORDS, links: ELAINE.links });
    expect(noteRequest({ ...written(), sort: "note" }, ELAINE)).toEqual({ kind: "note", direction: null, words: WORDS, links: ELAINE.links });
  });

  it("goes under one key for as long as it is one note, and under another as a note of its own", () => {
    const start = newNote(VENUE, null);
    const later = withSubject(withAbout(withWords(start, WORDS, null), WORDS, several(ELAINE, OTHER_ELAINE)), ELAINE);
    expect(later.key).toBe(start.key);
    const another = asAnotherNote({ ...later, earlier: "differs" });
    expect(another.key).not.toBe(start.key);
    expect(another).toMatchObject({ earlier: null, words: WORDS, on: { subject: ELAINE, by: "chosen" } });
  });

  it("is written only once there are words, and no longer than a note holds", () => {
    expect(isNoteWritten(written(" \n"))).toBe(false);
    expect(isNoteWritten(written("x"))).toBe(true);
    expect(tooLongBy(written("x".repeat(NOTE_WORDS_MAX)))).toBe(0);
    expect(tooLongBy(written(`${"x".repeat(NOTE_WORDS_MAX + 3)}  `))).toBe(3);
  });

  it("is on nobody while nobody was found", () => {
    expect(subjectOf(withAbout(written(), WORDS, NOBODY))).toBeNull();
  });
});
