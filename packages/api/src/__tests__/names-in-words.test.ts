import { describe, expect, it } from "vitest";
import { chooseAmong, nameFound, readWritten, wordsOfNames, wordsToAskFor, type Chosen, type Fit, type NameKind } from "../services/names-in-words.js";

// ---------------------------------------------------------------------------
// Which of the venue's names stand in a note, and which of them it is about
// (T-1103). What must never happen is that one of two is taken for the other:
// a note about one Elaine Murray kept on the other's file, or a new caller's
// on the file of the client whose telephone they rang from.
// ---------------------------------------------------------------------------

const said = (words: string, name: string, kind: NameKind = "person", notNames: readonly string[] = []): string | null =>
  nameFound(readWritten(words, notNames), name, kind).said;
const parts = (words: string, name: string, kind: NameKind = "person"): number => nameFound(readWritten(words), name, kind).held.length;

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
    ["Johan van Dyk rang", "Johan van Dyk"],
    // Typed in a hurry: beside what they did, or what was done to them.
    ["siobhan orourke rang", "Siobhán O’Rourke"],
    ["SIOBHAN O'ROURKE RANG", "Siobhán O’Rourke"],
    ["Elaine murray rang about parking", "Elaine Murray"],
    ["rang elaine murray, no answer", "Elaine Murray"],
    ["told mrs elaine murray the price", "Elaine Murray"],
    // Each of a couple, by the surname they share, and somebody with more beside their name.
    ["Elspeth Hendry rang", "Elspeth and Tom Hendry"],
    ["Tom Hendry rang", "Elspeth and Tom Hendry"],
    ["Tom Kerr rang", "Elaine Kerr & Tom"],
    ["Shona Gow rang", "Shona Gow (bride)"],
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
    ["isla ure jones rang, wants to cancel", "Isla Ure"],
    ["ISLA URE JONES RANG, WANTS TO CANCEL", "Isla Ure"],
    ["john paul tait rang about the band", "Paul Tait"],
    // Words that are no name, though somebody is called that.
    ["guests will park at the back", "Will Park"],
    ["the caterer will cook on site for 80", "Will Cook"],
    ["Mark hall as booked for Friday", "Mark Hall"],
    ["the rose garden needs watering", "Rose Garden"],
    ["Elspeth rang", "Elspeth and Tom Hendry"],
  ])("“%s” does not say %s", (words, name) => {
    expect(said(words, name)).toBeNull();
  });

  it("reads a whole name out of a note typed all in small letters, and no part of one", () => {
    expect(said("elaine murray rang", "Elaine Murray")).toBe("elaine murray");
    expect(said("rang elaine murray back about the band", "Elaine Murray")).toBe("elaine murray");
    expect(said("today elaine murray rang again", "Elaine Murray")).toBe("elaine murray");
    expect(said("rang elaine murray about the band", "Elaine Murray")).toBe("elaine murray");
    expect(parts("elaine rang", "Elaine Murray")).toBe(0);
    expect(parts("Elaine rang", "Elaine Murray")).toBe(1);
  });

  it("holds the whole of a name that stands there and may not be meant as one, so that it is shown", () => {
    expect(nameFound(readWritten("isla ure, chairs"), "Isla Ure", "person")).toEqual({ said: null, held: ["isla", "ure"] });
    expect(nameFound(readWritten("the murray dinner needs a lectern"), "Murray dinner", "title")).toEqual({ said: null, held: ["murray", "dinner"] });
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
    expect(said("Murray rang", "Murray dinner", "title")).toBeNull();
    expect(said("a burns supper of some kind", "Lodge Burns Supper", "title")).toBeNull();
    // Another event, that begins or ends as this one does.
    expect(said("Ochil Gala Night needs a lectern", "Ochil Gala Supper", "title")).toBeNull();
    expect(said("the Rotary Burns Supper", "Lodge Burns Supper", "title")).toBeNull();
  });

  it("is not said by what anybody's event is called, which is shown all the same", () => {
    for (const [words, title] of [
      ["Burns Supper: 12 more", "Lodge Burns Supper 2027"], ["Jane Dow wants a Christmas Party for 80", "Ardmore Insurance Christmas Party"],
      ["wants a birthday party for 40", "Birthday Party"], ["A Summer Ball for 200", "Summer Ball"],
    ] as const) {
      expect(said(words, title, "title"), words).toBeNull();
      expect(parts(words, title, "title"), words).toBeGreaterThan(1);
    }
    expect(said("the Burns wedding needs a lectern", "Burns Wedding", "title")).toBe("burns wedding");
    expect(said("Ardmore Insurance rang", "Ardmore Insurance Christmas Party", "title")).toBe("ardmore insurance");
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
  const RANG = "They rang about the wedding";
  const fit = (key: string, over: Partial<Fit> = {}): Fit => ({
    key, kind: "person", words: wordsOfNames(["Elaine Murray"]), said: "elaine murray", held: ["elaine", "murray"], reached: false, evidence: 0, ...over,
  });
  const choose = (fits: readonly Fit[], words = RANG): Chosen => chooseAmong(fits, readWritten(words), /(?:\d ?){10}|@/u.test(words));

  it("takes the only one that is named", () => {
    expect(choose([fit("a"), fit("b", { words: wordsOfNames(["Elaine Kerr"]), said: null, held: ["elaine"] })]))
      .toEqual({ keys: ["a"], clear: true, known: true, settled: true });
  });

  it("takes neither of two that fit equally, and puts both first", () => {
    expect(choose([fit("a"), fit("b")])).toEqual({ keys: ["a", "b"], clear: false, known: true, settled: true });
    expect(choose([fit("a", { evidence: 1 }), fit("b", { evidence: 1 })]).clear).toBe(false);
  });

  it("tells two of one name apart by their number, their organisation or their day, and still offers the other", () => {
    expect(choose([fit("a"), fit("b", { reached: true })])).toMatchObject({ keys: ["b", "a"], clear: true });
    expect(choose([fit("a"), fit("b", { evidence: 1 })])).toMatchObject({ keys: ["b", "a"], clear: true });
  });

  it("weighs whoever's name holds the whole of the name that is said, and is not it, with the rest", () => {
    const junior = (over: Partial<Fit> = {}): Fit => fit("junior", { words: wordsOfNames(["Elaine Murray Jnr"]), said: null, ...over });
    expect(choose([fit("a"), junior()])).toMatchObject({ keys: ["a", "junior"], clear: false });
    expect(choose([fit("a"), junior({ reached: true })])).toMatchObject({ keys: ["junior", "a"], clear: true });
    expect(choose([fit("a", { evidence: 1 }), junior()])).toMatchObject({ keys: ["a", "junior"], clear: true });
  });

  it("never lets what else is said of one person settle it against somebody else who is named", () => {
    const answer = choose([fit("elaine"), fit("ross", { words: wordsOfNames(["Ross Kerr"]), said: "ross kerr", held: ["ross", "kerr"], evidence: 2, reached: true })]);
    expect(answer).toMatchObject({ keys: ["elaine", "ross"], clear: false });
  });

  const reached = (key: string, name = "Gordon Bankes"): Fit => fit(key, { words: wordsOfNames([name]), said: null, held: [], reached: true });

  it("takes the one person a number reaches when nobody is named, and none of several who share it", () => {
    expect(choose([reached("a")])).toEqual({ keys: ["a"], clear: true, known: true, settled: false });
    expect(choose([reached("a"), reached("b")])).toMatchObject({ clear: false, known: true });
    // Named, and at that number: whoever shares the number is not in it.
    expect(choose([fit("a", { reached: true }), reached("b")])).toMatchObject({ keys: ["a"], clear: true });
    // Named, and the number is somebody else's: two people, and the writer says which.
    expect(choose([fit("a"), reached("b")])).toMatchObject({ keys: ["a", "b"], clear: false });
  });

  it("does not take whoever holds a number for somebody else who is named beside it", () => {
    for (const words of [
      "Linda Orde rang from 0141 200 1000, wants a dinner for 80", "Mrs Orde rang from 0141 200 1000", "It was Linda, ring her on 0141 200 1000",
      // A name that opens its sentence, whatever stands behind it.
      "Linda, 0141 200 1000, dinner for 80", "Linda - 0141 200 1000 - dinner for 80", "Dinner for 80. Linda, 0141 200 1000", "Linda 0141 200 1000",
      "Linda is on 0141 200 1000 and wants a dinner for 80", "Linda has asked for a dinner for 80, 0141 200 1000", "Linda for a dinner on 0141 200 1000",
      "Linda would like a dinner for 80, 0141 200 1000", "Linda, ring her on 0141 200 1000 about a dinner",
      // Without its capitals a note does not show who is named in it.
      "linda orde rang from 0141 200 1000",
    ]) expect(choose([reached("a")], words), words).toEqual({ keys: ["a"], clear: false, known: true, settled: false });
    for (const words of [
      "Rang from 0141 200 1000, wants a dinner for 80 on 14 May 2027", "Gordon rang from 0141 200 1000", "Mr Bankes, 0141 200 1000", "The DJ is on 0141 200 1000",
      "Rang about chairs, 0141 200 1000", "Chairs, 0141 200 1000", "Needs 120 chairs. Deposit is paid. 0141 200 1000", "Gordon, 0141 200 1000",
    ]) {
      expect(choose([reached("a")], words).clear, words).toBe(true);
    }
    // A client the venue knows, by her first name, and her planner's number: both are shown.
    const rhona = fit("rhona", { words: wordsOfNames(["Rhona Skene"]), said: null, held: ["rhona"] });
    expect(choose([rhona, reached("planner")], "Rhona rang, ring her planner on 07700 900777")).toMatchObject({ keys: ["planner", "rhona"], clear: false });
  });

  const caterer = fit("caterer", { kind: "organisation", words: wordsOfNames(["Sarti Catering"]), said: "sarti catering", held: ["sarti", "catering"] });

  it("does not take an organisation for a person who is named beside it", () => {
    const morna = fit("morna", { words: wordsOfNames(["Morna Skene"]), said: null, held: ["morna"] });
    expect(choose([morna, caterer], "Morna rang, Sarti Catering must be told")).toEqual({ keys: ["caterer", "morna"], clear: false, known: true, settled: false });
    for (const words of [
      "Morna rang, Sarti Catering must be told", "Morna, her mother is allergic to nuts, Sarti Catering must be told", "Morna is allergic to nuts, Sarti Catering must be told",
    ]) expect(choose([caterer], words).clear, words).toBe(false);
    for (const words of ["Ovens from Sarti Catering come at nine", "Chairs, tables: Sarti Catering", "Sarti, the caterers, that is Sarti Catering"]) {
      expect(choose([caterer], words).clear, words).toBe(true);
    }
    expect(choose([caterer], "Sarti Catering rang about the ovens")).toEqual({ keys: ["caterer"], clear: true, known: true, settled: true });
    // At the organisation, by its number too.
    expect(choose([reached("a"), caterer], "Rang from Sarti Catering, 0141 200 1000").keys).toContain("a");
  });

  it("takes an event that is named, unless somebody the venue does not know is named whole beside it", () => {
    const wedding = fit("wedding", { kind: "title", words: wordsOfNames(["Strang Wedding"]), said: "strang wedding", held: ["strang", "wedding"] });
    const nan = fit("nan", { words: wordsOfNames(["Nan Petrie"]), said: null, held: ["petrie"] });
    expect(choose([nan, wedding], "rang back Mr Petrie about the Strang wedding")).toMatchObject({ keys: ["wedding", "nan"], clear: true });
    expect(choose([wedding], "Jane Dow rang about the Strang wedding")).toEqual({ keys: ["wedding"], clear: false, known: true, settled: false });
  });

  it("does not take somebody who is only spoken of by a caller the venue does not know", () => {
    const tom = fit("tom", { words: wordsOfNames(["Tom Reid"]), said: "tom reid", held: ["tom", "reid"] });
    for (const words of [
      // What they did stands behind their name.
      "Ann Lee rang, recommended by Tom Reid, wants a wedding for 100", "Tom Reid told her about us. Ann Lee rang, 80 guests",
      // Their name comes first.
      "Ann Lee, recommended by Tom Reid, wants a wedding for 100", "Spoke to Ann Lee, a friend of Tom Reid, wants a wedding for 100 on 3 June 2028", "Ann Lee was at Tom Reid's party and would like the same, 60 people",
      // A stranger the call came from: only of somebody known are the words after "from" where he is from.
      "A call from Ann Lee about Tom Reid's wedding",
      // A number or an address that nobody here holds, and any name of theirs.
      "Tom Reid recommended Ann Lee, she wants a wedding for 100, 07700 900123", "Linda rang, recommended by Tom Reid, wants a wedding for 100, 07700 900123",
      "Mrs Lee, recommended by Tom Reid, wants a wedding for 100, 07700 900123", "Linda, linda@example.test, recommended by Tom Reid, wedding for 100",
    ]) expect(choose([tom], words), words).toEqual({ keys: ["tom"], clear: false, known: true, settled: false });
    // Not somebody who rang or comes first, or no more than a first name: he is who it is about.
    for (const words of [
      "Tom Reid rang about Ann Lee", "Told Tom Reid that Ann Lee is on the door", "Ann rang for Tom Reid", "Linda rang about Tom Reid's wedding", "Tom Reid rang, his new number is 07700 900123",
      "Tom Reid: the band is the Ann Lee Trio, arrives at five", "Tom Reid rang. Chairs, tables, 07700 900123",
      // Where he is from, on record or not.
      "Tom Reid from Clyde Savings Bank rang", "Tom Reid of the Cartsdyke Guild called, 07700 900123",
    ]) expect(choose([tom], words), words).toEqual({ keys: ["tom"], clear: true, known: true, settled: true });
    // What he belongs to is named with him, wherever it stands.
    const ours = "Clyde Savings Bank rang, it is Tom Reid's dinner";
    expect(choose([{ ...tom, beside: new Set(["clyde", "savings", "bank"]) }], ours).clear).toBe(true);
    expect(choose([tom], ours).clear).toBe(false);
    expect(choose([tom], "Ann Lee from Clyde Savings Bank rang about Tom Reid").clear).toBe(false);
    // At a number that is his: whoever else is named, it is he who is reached.
    expect(choose([{ ...tom, reached: true }], "Tom Reid rang from 07700 900123, Ann Lee does the flowers").clear).toBe(true);
    const ann = fit("ann", { words: wordsOfNames(["Ann Lee"]), said: null, held: ["ann", "lee"] });
    expect(choose([tom, ann], "Ann Lee rang about Tom Reid").clear).toBe(true);
  });

  it("offers a part of a name and never takes it, the closest first", () => {
    const part = (key: string, held: readonly string[]): Fit => fit(key, { said: null, held });
    expect(choose([part("a", ["elaine"]), part("b", ["elaine", "murray"]), part("c", [])])).toEqual({ keys: ["b", "a"], clear: false, known: false, settled: false });
    expect(choose([])).toEqual({ keys: [], clear: false, known: false, settled: false });
  });
});
