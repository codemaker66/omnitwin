import { describe, expect, it } from "vitest";
import { ENQUIRY_SENTENCE_MAX_LENGTH, type EnquirySentenceReading, type KnownCaller, type KnownCallers } from "@omnitwin/types";
import {
  asAnotherCall, callerHeldBy, callerOf, callFields, callProblems, callRequest, callTitle, isCallWritten, keptCallsSaid, loggedSaid, mayBeOneName, newCall, noteDiffers,
  notInAField, readingSaid, sentenceToRead, takenFor, whereItGoes, whyGuessed, withCaller, withField, withFieldFromNote, withReading, withSentence,
  type CallWords,
} from "../call-draft.js";

// ---------------------------------------------------------------------------
// A call being written down: what each field shows, what cannot be kept, whom
// the caller is taken for, and what is sent.
// ---------------------------------------------------------------------------

const VENUE = "00000000-0000-4000-8000-0000000000f1";
const HALL = "00000000-0000-4000-8000-0000000000a1";
const SALOON = "00000000-0000-4000-8000-0000000000a2";
const NOTE = "Sarah Jones, 07700 900123, wedding for 120 on 14 June 2027 in the Grand Hall, wants a piper";

const READING: EnquirySentenceReading = {
  today: "2026-12-23", timeZone: "Europe/London",
  name: { value: "Sarah Jones", from: "Sarah Jones", confidence: "read", why: null },
  phone: { value: "07700900123", from: "07700 900123", confidence: "read", why: null },
  email: null,
  date: { value: "2027-06-14", from: "14 June 2027", confidence: "read", why: null },
  guests: { value: 120, from: "120", confidence: "guessed", why: "A number alone is taken for the guests." },
  occasion: { value: "wedding", from: "wedding", confidence: "read", why: null },
  room: { value: { spaceId: HALL, name: "Grand Hall" }, from: "Grand Hall", confidence: "read", why: null },
  dayNotRead: null,
  notUnderstood: ["wants a piper"],
};
const read = (reading: Partial<EnquirySentenceReading> = {}): CallWords =>
  withReading(withSentence(newCall(VENUE), NOTE), NOTE, { ...READING, ...reading });

let next = 0;
function person(name: string, matchedBy: KnownCaller["matchedBy"], overrides: Partial<KnownCaller> = {}): KnownCaller {
  next += 1;
  return {
    contactId: `00000000-0000-4000-9000-${String(next).padStart(12, "0")}`, name, organisationName: null, email: null, phone: null, matchedBy, ...overrides,
  };
}
const known = (...people: readonly KnownCaller[]): KnownCallers => ({ people: [...people], more: false });

describe("what a field shows", () => {
  it("is what was read from the note", () => {
    expect(callFields(read())).toEqual({
      name: "Sarah Jones", phone: "07700 900123", email: "", date: "2027-06-14", guests: "120", occasion: "wedding", spaceId: HALL,
    });
    expect(notInAField(read())).toEqual(["wants a piper"]);
  });

  it("has the number as it was written, and the number alone when more was read with it", () => {
    const phone = (from: string): string => callFields(read({ phone: { value: "07700900123", from, confidence: "read", why: null } })).phone;
    expect(phone("+44 (0)7700 900 123")).toBe("+44 (0)7700 900 123");
    expect(phone("07700 900123 ext 14")).toBe("07700900123");
  });

  it("is what the person wrote, also after the note is read again", () => {
    const corrected = withField(read(), "guests", "140");
    const longer = `${NOTE}, vegetarian`;
    const again = withReading(withSentence(corrected, longer), longer, READING);
    expect(callFields(again).guests).toBe("140");
    expect(noteDiffers(again, "guests")).toBe("120");
    expect(callFields(withFieldFromNote(again, "guests")).guests).toBe("120");
  });

  it("stays empty when the person emptied it, and says what the note has", () => {
    const cleared = withField(withField(read(), "date", ""), "spaceId", "");
    expect(callFields(cleared)).toMatchObject({ date: "", spaceId: "" });
    expect(noteDiffers(cleared, "date")).toBe("Monday 14 June 2027");
    expect(noteDiffers(cleared, "spaceId")).toBe("Grand Hall");
    expect(noteDiffers(withField(read(), "occasion", "dinner"), "occasion")).toBe("Wedding");
  });

  it("says nothing of a difference when the two agree, or the note has nothing there", () => {
    expect(noteDiffers(withField(read(), "name", " Sarah Jones "), "name")).toBeNull();
    expect(noteDiffers(withField(read(), "email", "sarah@example.test"), "email")).toBeNull();
    expect(noteDiffers(read(), "name")).toBeNull();
  });

  it("says why it is a guess until the person writes there", () => {
    expect(whyGuessed(read(), "guests")).toBe("A number alone is taken for the guests.");
    expect(whyGuessed(read(), "name")).toBeNull();
    expect(whyGuessed(withField(read(), "guests", "120"), "guests")).toBeNull();
    const twoDays = read({ date: null, dayNotRead: { from: "14 or 15 June", why: "Two days are named." } });
    expect(callFields(twoDays).date).toBe("");
    expect(whyGuessed(twoDays, "date")).toBe("Two days are named.");
  });
});

describe("the note and its reading", () => {
  it("is read once: not blank, not too long, not again for the same words", () => {
    expect(sentenceToRead(newCall(VENUE))).toBeNull();
    expect(sentenceToRead(withSentence(newCall(VENUE), "  \n "))).toBeNull();
    expect(sentenceToRead(withSentence(newCall(VENUE), ` ${NOTE} `))).toBe(NOTE);
    expect(sentenceToRead(read())).toBeNull();
    expect(sentenceToRead(withSentence(read(), `${NOTE}!`))).toBe(`${NOTE}!`);
    expect(sentenceToRead(withSentence(newCall(VENUE), "a".repeat(ENQUIRY_SENTENCE_MAX_LENGTH + 1)))).toBeNull();
  });

  it("is dropped when the note has changed since it was asked for", () => {
    const changed = withSentence(newCall(VENUE), "Tom Hay");
    expect(withReading(changed, NOTE, READING)).toBe(changed);
  });

  it("goes with the note when that is emptied, and what the person wrote stays", () => {
    const emptied = withSentence(withField(read(), "name", "Sara Jones"), "");
    expect(callFields(emptied)).toMatchObject({ name: "Sara Jones", phone: "", date: "", spaceId: "" });
  });

  it("is said once, in words", () => {
    expect(readingSaid(READING)).toBe("Read: Sarah Jones, 07700 900123, Monday 14 June 2027, 120 guests, Wedding, Grand Hall.");
    expect(readingSaid({ ...READING, name: null, phone: null, date: null, guests: null, occasion: null, room: null }))
      .toBe("Nothing in the note could be put in a field.");
  });
});

describe("what would be lost", () => {
  it("is a note, a field or a date half typed; not a box only opened, or emptied again", () => {
    expect(isCallWritten(newCall(VENUE))).toBe(false);
    expect(isCallWritten(withField(newCall(VENUE), "name", "  "))).toBe(false);
    expect(isCallWritten(withSentence(newCall(VENUE), "Sarah"))).toBe(true);
    expect(isCallWritten(withField(newCall(VENUE), "phone", "0141"))).toBe(true);
    expect(isCallWritten(withField(newCall(VENUE), "date", "", true))).toBe(true);
  });

  it("is named by whom it is from, else by how the note begins", () => {
    expect(callTitle(read())).toBe("Sarah Jones");
    expect(callTitle(withField(newCall(VENUE), "phone", "0141 496 0100"))).toBe("0141 496 0100");
    expect(callTitle(withSentence(newCall(VENUE), "somebody about a room"))).toBe("“somebody about a room”");
    expect(callTitle(withSentence(newCall(VENUE), "somebody rang about hiring a room for a very long party"))).toBe("“somebody rang about hiring a room for a…”");
    expect(callTitle(newCall(VENUE))).toBe("a call");
  });

  it("is said to be not logged only while that is certain", () => {
    const plain = read();
    const unanswered: CallWords = { ...plain, earlier: "unanswered" };
    const listed: CallWords = { ...plain, earlier: { enquiryId: undefined } };
    expect([[plain], [plain, plain], [unanswered], [plain, unanswered], [listed]].map(keptCallsSaid)).toEqual([
      "You have a call not logged yet:", "You have calls not logged yet:",
      "You have not finished with a call:", "You have not finished with these calls:", "You have not finished with a call:",
    ]);
  });

  it("is one call however often it is changed, and another once it is kept as one", () => {
    const words: CallWords = { ...read(), earlier: { enquiryId: "enquiry-1" } };
    expect(withField(withSentence(words, "Tom Hay"), "phone", "0141 496 0100").key).toBe(words.key);
    const other = asAnotherCall(words);
    expect(other.key).not.toBe(words.key);
    expect(other).toEqual({ ...words, key: other.key, earlier: null });
  });

  it("keeps whom the caller was said to be as another call, but not that they were somebody else", () => {
    const sarah = person("Sarah Jones", ["phone"]);
    expect(asAnotherCall(withCaller(read(), { contactId: sarah.contactId }, known(sarah))).caller?.who).toEqual({ contactId: sarah.contactId });
    expect(asAnotherCall(withCaller(read(), "new", known(sarah))).caller).toBeNull();
  });
});

describe("what cannot be kept as it is", () => {
  const at = (words: CallWords): readonly string[] => callProblems(words).map((problem) => problem.at);

  it("is nothing for a call with a number or an address", () => {
    expect(at(read())).toEqual([]);
    expect(at(withField(newCall(VENUE), "email", "sarah@example.test"))).toEqual([]);
  });

  it("is a call nobody could answer", () => {
    expect(callProblems(withSentence(newCall(VENUE), "a wedding in June"))).toEqual([
      { at: "phone", says: "A phone number or an email is needed, so that somebody can answer them." },
    ]);
  });

  it.each([
    ["phone", "0141", "That is not a whole phone number."],
    ["email", "sarah at example", "That is not a whole email address."],
    ["date", "2027-02-30", "There is no such day."],
    ["guests", "about 100", "Guests is a whole number, from 1 to 10,000."],
    ["guests", "0", "Guests is a whole number, from 1 to 10,000."],
    ["guests", "10001", "Guests is a whole number, from 1 to 10,000."],
    ["guests", "12.5", "Guests is a whole number, from 1 to 10,000."],
    ["name", "a".repeat(201), "That is too long for a name."],
  ] as const)("is a %s of %s", (field, value, says) => {
    expect(callProblems(withField(read(), field, value))).toEqual([{ at: field, says }]);
  });

  it("is a date half typed, though the box holds nothing the page can read", () => {
    expect(callProblems(withField(read(), "date", "", true))).toEqual([{ at: "date", says: "That date is not finished." }]);
    expect(at(withFieldFromNote(withField(read(), "date", "", true), "date"))).toEqual([]);
  });

  it("is a note too long to keep, and says by how much", () => {
    const long = withField(withSentence(newCall(VENUE), "a".repeat(ENQUIRY_SENTENCE_MAX_LENGTH + 12)), "phone", "0141 496 0100");
    expect(callProblems(long)).toEqual([{ at: "sentence", says: "The note is 12 characters too long to keep. Shorten it." }]);
  });
});

describe("whom the caller is taken for", () => {
  it.each([
    ["Mrs Baird", "Morag Baird", true],
    ["Sarah", "Sarah Jones", true],
    ["S. Jones", "Sarah Jones", true],
    ["Renée Dubois", "renee dubois-martin", true],
    ["Tom Jones", "Sarah Jones", false],
    ["T Jones", "Sarah Jones", false],
    ["Mr", "Mr Jones", false],
    ["", "Sarah Jones", false],
  ])("%s and %s: one person's names, %s", (one, other, may) => {
    expect(mayBeOneName(one, other)).toBe(may);
    expect(mayBeOneName(other, one)).toBe(may);
  });

  it("is the one holder of the number when no name was given, or theirs fits", () => {
    const una = person("Una Shaw", ["phone"]);
    expect(takenFor(known(una), "", null)).toEqual({ contactId: una.contactId });
    expect(takenFor(known(una), "Una", null)).toEqual({ contactId: una.contactId });
  });

  it("is somebody new when the number is held by somebody with another name", () => {
    expect(takenFor(known(person("Reception", ["phone"])), "Tom Hay", null)).toBe("new");
    expect(takenFor(known(person("Una Shaw", ["phone"]), person("Ruaridh Shaw", ["phone"])), "Tom Hay", null)).toBe("new");
  });

  it("is the one of several whose name fits, and nobody when two do or none was given", () => {
    const una = person("Una Shaw", ["phone"]);
    const ruaridh = person("Ruaridh Shaw", ["phone"]);
    expect(takenFor(known(una, ruaridh), "Ruaridh", null)).toEqual({ contactId: ruaridh.contactId });
    expect(takenFor(known(una, ruaridh), "Mrs Shaw", null)).toBeNull();
    expect(takenFor(known(una, ruaridh), "", null)).toBeNull();
  });

  it("is whoever holds the address, before anybody who holds the number", () => {
    const office = person("Office line", ["phone"]);
    const callum = person("Callum Reid", ["email"]);
    expect(takenFor(known(callum, office), "", "callum@example.test")).toEqual({ contactId: callum.contactId });
    expect(takenFor(known(callum, office), "Office line", "callum@example.test")).toEqual({ contactId: callum.contactId });
  });

  it("is somebody new when nobody holds their address and several hold the number", () => {
    const holders = known(person("Una Shaw", ["phone"]), person("Ruaridh Shaw", ["phone"]));
    expect(takenFor(holders, "", "new@example.test")).toBe("new");
    expect(takenFor({ people: [person("Una Shaw", ["phone"])], more: true }, "", null)).toBeNull();
  });

  it("is whom the person chose, while the venue still knows them there", () => {
    const una = person("Una Shaw", ["phone"]);
    const other = person("Ruaridh Shaw", ["phone"]);
    const chosen = withCaller(read(), { contactId: una.contactId }, known(una, other));
    expect(callerOf(chosen, known(una, other))).toEqual({ contactId: una.contactId });
    expect(callerOf(chosen, known(other))).toBe("new");
    const sarah = known(person("Sarah Jones", ["phone"]));
    expect(callerOf(withCaller(read(), "new", sarah), sarah)).toBe("new");
    expect(callerOf(chosen, known())).toBeNull();
  });

  it("is whom the person chose, or somebody else, also when the lookup has no answer", () => {
    const [una, other] = [person("Una Shaw", ["phone"]), person("Ruaridh Shaw", ["phone"])];
    const chosen = withCaller(read(), { contactId: una.contactId }, known(una, other));
    const somebodyElse = withCaller(read(), "new", known(una));
    expect(callRequest(chosen, null).contactId).toBe(una.contactId);
    expect(callRequest(somebodyElse, null)).toMatchObject({ contactId: null, newPerson: true });
    // Of another number nothing was said, and nobody was chosen at all in the last.
    for (const words of [withField(chosen, "phone", "0141 496 0100"), withField(somebodyElse, "phone", "0141 496 0100"), read()]) {
      expect(callerOf(words, null)).toBeNull();
      expect("newPerson" in callRequest(words, null)).toBe(false);
    }
  });

  it("is somebody else only while nobody comes up whom the person was not shown", () => {
    const [morag, tom] = [person("Morag Baird", ["phone"]), person("Tom Baird", ["phone"])];
    const said = withCaller(withField(read(), "name", "Baird"), "new", known(morag));
    expect(callerOf(said, known(morag))).toBe("new");
    const putRight = withField(said, "phone", "0141 496 0100");
    expect(callerOf(putRight, known(tom))).toEqual({ contactId: tom.contactId });
    expect("newPerson" in callRequest(putRight, known(tom))).toBe(false);
    expect(callerOf(putRight, known(morag, tom))).toBeNull();
    // An address said later brings up the same people: they were ruled out already.
    const addressed = withField(said, "email", "baird@example.test");
    expect(callerOf(addressed, known(morag))).toBe("new");
    expect(callerOf(addressed, { people: [morag], more: true })).toEqual({ contactId: morag.contactId });
    // The same number is the same call pressed again, whoever has a record there since.
    expect(callerOf(withField(said, "phone", "07700900123"), known(morag, tom))).toBe("new");
  });

  it("is looked up only by a whole number and a whole address", () => {
    expect(callerHeldBy(callFields(read()))).toEqual({ phone: "07700 900123", email: null });
    expect(callerHeldBy({ ...callFields(read()), phone: "0770", email: "sarah@" })).toBeNull();
    expect(callerHeldBy({ ...callFields(read()), phone: "0770", email: " sarah@example.test " })).toEqual({ phone: null, email: "sarah@example.test" });
  });
});

describe("the draft once more", () => {
  it("takes an initial for the name it begins only where the surname is the same", () => {
    const jones = person("Sarah Jones", ["phone"]);
    expect(takenFor(known(jones), "S. Jones", null)).toEqual({ contactId: jones.contactId });
    expect(takenFor(known(jones), "S. Smith", null)).toBe("new");
  });

  it("still names a date half typed once another field is written", () => {
    const half = withField(withField(read(), "date", "", true), "guests", "140");
    expect(callProblems(half)).toEqual([{ at: "date", says: "That date is not finished." }]);
  });

  it("sends a field of blanks as nothing, and no blank around a word", () => {
    const spaced = withField(withField(read(), "name", "  "), "email", " sarah@example.test ");
    expect(callRequest(spaced, null)).toMatchObject({ name: null, email: "sarah@example.test" });
  });
});

describe("the call as it is sent", () => {
  it("is what the fields show, with nothing for what is empty", () => {
    expect(callRequest(read(), known())).toEqual({
      sentence: NOTE, name: "Sarah Jones", phone: "07700 900123", email: null, date: "2027-06-14", guests: 120, occasion: "wedding", spaceId: HALL,
      spoke: true, contactId: null,
    });
    const own = withField(withField(withField(read(), "guests", "1,200"), "spaceId", SALOON), "date", "");
    expect(callRequest({ ...own, spoke: false }, null)).toMatchObject({ guests: 1200, spaceId: SALOON, date: null, spoke: false });
  });

  it("names the person shown as the caller, or says it is somebody new", () => {
    const sarah = person("Sarah Jones", ["phone"]);
    const toKnown = callRequest(read(), known(sarah));
    expect(toKnown.contactId).toBe(sarah.contactId);
    expect("newPerson" in toKnown).toBe(false);
    expect(callRequest(withCaller(read(), "new", known(sarah)), known(sarah))).toMatchObject({ contactId: null, newPerson: true });
  });
});

describe("what the desk says once it is kept", () => {
  const logged = { enquiryId: "00000000-0000-4000-8000-0000000000e1", answered: true };
  it("says before the press whose record it will join", () => {
    const [una, other] = [person("Una Shaw", ["phone"]), person("Reception", ["phone"])];
    const plain = "Nothing is sent to the caller. Your team sees it in Venviewer.";
    expect([whereItGoes(null, null), whereItGoes(null, known())]).toEqual([plain, plain]);
    expect(whereItGoes({ contactId: una.contactId }, known(other, una))).toBe("It joins Una Shaw’s record. Nothing is sent to the caller.");
    expect(whereItGoes("new", known(una))).toBe("The caller gets a record of their own. Nothing is sent to them.");
    expect(whereItGoes(null, known(una, other))).toBe("It joins nobody’s record until you choose who rang. Nothing is sent to the caller.");
  });

  it("names whose record it joined, or that it joined nobody's", () => {
    expect(loggedSaid({ ...logged, person: { contactId: SALOON, name: "Sarah Jones", isNew: true } })).toBe("Sarah Jones has a record now.");
    expect(loggedSaid({ ...logged, person: { contactId: SALOON, name: "Una Shaw", isNew: false } })).toBe("It joined Una Shaw’s record.");
    expect(loggedSaid({ ...logged, person: null })).toBe("More than one person the venue knows can be reached there, so it joined nobody’s record.");
  });
});
