import { describe, expect, it } from "vitest";
import { chooseAmong, nameFound, readWritten, wordsToAskFor, type Fit, type NameKind } from "../services/names-in-words.js";

// ---------------------------------------------------------------------------
// Which of the venue's names stand in a note, and which of them it is about
// (T-1103). What must never happen is that one of two is taken for the other:
// a note about one Elaine Murray kept on the other's file.
// ---------------------------------------------------------------------------

const said = (words: string, name: string, kind: NameKind = "person", notNames: readonly string[] = []): string | null =>
  nameFound(readWritten(words, notNames), name, kind).said;
const parts = (words: string, name: string, kind: NameKind = "person"): number => nameFound(readWritten(words), name, kind).parts;

describe("a person's name in the words", () => {
  it.each([
    ["Elaine Murray rang, wants 120 chairs not 100, ring back Friday", "Elaine Murray"],
    ["Rang ELAINE MURRAY back", "Elaine Murray"],
    ["Elaine Murray's mother rang", "Elaine Murray"],
    ["Mrs Elaine Murray called about parking", "Elaine Murray"],
    ["Elaine Murray rang", "Mrs Elaine Murray"],
    ["Siân O'Neill left a message", "Sian O’Neill"],
    ["Sian ONeill left a message", "Siân O'Neill"],
    ["Ann-Marie Kerr rang", "Ann Marie Kerr"],
    ["Rang J. Moir", "J Moir"],
    ["Tom Kerr rang about the band", "Elaine Murray & Tom Kerr"],
    ["June Kerr rang", "June Kerr"],
    ["Will Grant rang", "Will Grant"],
    ["Told Elaine Murray that the lift is out", "Elaine Murray"],
    ["Elaine Murray Wedding: two more tables", "Elaine Murray"],
    ["Elaine Murray\nNeeds 120 chairs", "Elaine Murray"],
    ["ELAINE MURRAY NEEDS 120 CHAIRS", "Elaine Murray"],
    ["Elaine Murray Jones rang for Elaine Murray", "Elaine Murray"],
  ])("“%s” says %s", (words, name) => {
    expect(said(words, name)).not.toBeNull();
  });

  it.each([
    ["Elaine rang", "Elaine Murray"],
    ["Mrs Murray rang", "Elaine Murray"],
    ["Rang Elaine, Murray will call", "Elaine Murray"],
    ["Rang Elaine. Murray will call", "Elaine Murray"],
    ["Elaine Murrayfield rang", "Elaine Murray"],
    ["Murray Elaine rang", "Elaine Murray"],
    // Somebody else, whose name has theirs in it.
    ["Elaine Murray Jones rang", "Elaine Murray"],
    ["Mary Ann Murray rang", "Ann Murray"],
    ["She says we will grant them an hour", "Will Grant"],
    ["Elaine rang", "Elaine"],
    ["", "Elaine Murray"],
  ])("“%s” does not say %s", (words, name) => {
    expect(said(words, name)).toBeNull();
  });

  it("reads a whole name out of a note typed all in small letters, and no part of one", () => {
    expect(said("elaine murray rang", "Elaine Murray")).toBe("elaine murray");
    expect(parts("elaine rang", "Elaine Murray")).toBe(0);
    expect(parts("Elaine rang", "Elaine Murray")).toBe(1);
  });

  it("counts the words of a name that stand there as one, and not a month or a title", () => {
    expect(parts("Mrs Murray rang", "Mrs Elaine Murray")).toBe(1);
    expect(parts("Elaine, and later Murray", "Elaine Murray")).toBe(2);
    expect(parts("Rang on 12 June", "June Kerr")).toBe(0);
    expect(parts("Will ring back", "Will Grant")).toBe(0);
  });
});

describe("an organisation's name in the words", () => {
  it("is said whole, without its company ending, and by one word only when it is written as a name", () => {
    expect(said("Somebody from Glasgow Medical Society rang", "The Glasgow Medical Society Ltd", "organisation")).toBe("glasgow medical society");
    expect(said("Barclays rang about the lunch", "Barclays plc", "organisation")).toBe("barclays");
    expect(said("They want vision mixers", "Vision", "organisation")).toBeNull();
    expect(said("The Medical Society rang", "Glasgow Medical Society", "organisation")).toBeNull();
    expect(said("Barclays Bank rang", "Barclays", "organisation")).toBeNull();
  });
});

describe("an event's or a deal's title in the words", () => {
  it("is said by the whole of it, or by two words of it written as a name", () => {
    expect(said("the Murray dinner needs a lectern", "Murray dinner", "title")).toBe("murray dinner");
    expect(said("Elaine Murray rang", "Dinner for Elaine Murray", "title")).toBe("elaine murray");
    expect(said("Burns Supper: 12 more", "Lodge Burns Supper 2027", "title")).toBe("burns supper");
    expect(said("Murray rang", "Murray dinner", "title")).toBeNull();
    expect(said("a burns supper of some kind", "Lodge Burns Supper", "title")).toBeNull();
    // Another event, that begins or ends as this one does.
    expect(said("Ochil Gala Night needs a lectern", "Ochil Gala Supper", "title")).toBeNull();
    expect(said("the Rotary Burns Supper", "Lodge Burns Supper", "title")).toBeNull();
  });

  it("is not said by the venue's own name or by a room's", () => {
    const rooms = ["Trades Hall", "Grand Hall", "The Saloon"];
    expect(said("Twelve chairs from the Grand Hall", "Grand Hall dinner", "title")).toBe("grand hall");
    expect(said("Twelve chairs from the Grand Hall", "Grand Hall dinner", "title", rooms)).toBeNull();
    expect(said("Trades Hall key is missing", "Trades Hall open day", "title", rooms)).toBeNull();
    expect(said("the Murray Dinner in the Grand Hall", "Murray Dinner", "title", rooms)).toBe("murray dinner");
  });
});

describe("the words the database is asked for", () => {
  it("are those that could be a name's, once each, with an s for a stored possessive", () => {
    expect(wordsToAskFor(readWritten("Murray’s rang on Friday about Murray", []))).toEqual(["murray", "murrays", "about", "abouts"]);
    expect(wordsToAskFor(readWritten("The Saloon", ["The Saloon"]))).toEqual([]);
  });
});

describe("which of them a note is about", () => {
  const fit = (key: string, over: Partial<Fit> = {}): Fit => ({ key, said: "elaine murray", parts: 2, reached: false, evidence: 0, ...over });

  it("takes the only one that is named", () => {
    expect(chooseAmong([fit("a"), fit("b", { said: null, parts: 1 })])).toEqual({ keys: ["a"], clear: true, known: true });
  });

  it("takes neither of two that fit equally, and puts both first", () => {
    expect(chooseAmong([fit("a"), fit("b")])).toEqual({ keys: ["a", "b"], clear: false, known: true });
    expect(chooseAmong([fit("a", { evidence: 1 }), fit("b", { evidence: 1 })]).clear).toBe(false);
  });

  it("tells two of one name apart by their number, their organisation or their day, and still offers the other", () => {
    expect(chooseAmong([fit("a"), fit("b", { reached: true })])).toEqual({ keys: ["b", "a"], clear: true, known: true });
    expect(chooseAmong([fit("a"), fit("b", { evidence: 1 })])).toEqual({ keys: ["b", "a"], clear: true, known: true });
  });

  it("never lets what else is said of one person settle it against somebody else who is named", () => {
    const answer = chooseAmong([fit("elaine"), fit("ross", { said: "ross kerr", evidence: 2, reached: true })]);
    expect(answer).toEqual({ keys: ["elaine", "ross"], clear: false, known: true });
  });

  it("takes the one person a number reaches when nobody is named, and none of several who share it", () => {
    const reached = (key: string): Fit => fit(key, { said: null, parts: 0, reached: true });
    expect(chooseAmong([reached("a")])).toEqual({ keys: ["a"], clear: true, known: true });
    expect(chooseAmong([reached("a"), reached("b")])).toMatchObject({ clear: false, known: true });
    // Named, and at that number: whoever shares the number is not in it.
    expect(chooseAmong([fit("a", { reached: true }), reached("b")])).toEqual({ keys: ["a"], clear: true, known: true });
    // Named, and the number is somebody else's: two people, and the writer says which.
    expect(chooseAmong([fit("a"), reached("b")])).toMatchObject({ keys: ["a", "b"], clear: false });
  });

  it("offers a part of a name and never takes it, the closest first", () => {
    const part = (key: string, held: number): Fit => fit(key, { said: null, parts: held });
    expect(chooseAmong([part("a", 1), part("b", 2), part("c", 0)])).toEqual({ keys: ["b", "a"], clear: false, known: false });
    expect(chooseAmong([])).toEqual({ keys: [], clear: false, known: false });
  });
});
