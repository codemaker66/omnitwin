import { describe, expect, it } from "vitest";
import { canNameSomebody, findIn, soughtIn } from "../../core/protocol/people.js";
import { askedAbout } from "../../core/protocol/question.js";
import { erased } from "../../model/protocol/server.js";

// Who can be read in a text that is in doubt, and is found again in another that was written on (contract 4.6): a name, a
// number or an address goes however it is written and whatever stands around it, and nothing else goes with it.

const wordsOf = (text: string): string => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ");
const found = (inDoubt: string, typed: string, plan: readonly string[] = []): string | null | undefined => findIn(typed, soughtIn([inDoubt], [], plan))?.rest;

describe("a name with a word in it that plans are full of", () => {
  it.each([
    "Michael Kitchen", "Lee Child", "Charles Dance", "Emma Block", "Kate Early", "John Friday", "Sunday Adeyemi", "January Jones", "Baby Singh", "Long Nguyen", "Low Wei", "Man Ho", "Red Adair",
    "Hall, John", "Black, Cilla", "Wood, Ann", "Ann d'Arcy", "Marie d’Angelo", "Jean l'Estrange",
  ])("%s is somebody still", (name) => { expect(found(name, `${name}, by the window`)).toBe("Erased, by the window"); });

  it.each([
    ["Mary Smith: Dietary Requirements", "Tom Reid: Dietary Requirements"], ["Mary Smith: Walking Frame", "Tom Reid: Walking Frame"], ["Ceilidh Band, ask Mary Smith", "Ceilidh Band, ask Tom Reid"],
    ["Deacon Convener, with Mary Smith", "Deacon Convener, with Tom Reid"], ["Mary Smith, Nut Allergy", "Tom Smith, Nut Allergy"], ["MARY SMITH: NO NUTS PLEASE", "TOM REID: NO NUTS PLEASE"],
    ["Mary Smith 26 12 2026", "Tom Reid 26 12 2026"],
  ])("of \"%s\" nobody is found in \"%s\"", (inDoubt, typed) => { expect(found(inDoubt, typed)).toBeUndefined(); });
});

describe("a number that goes", () => {
  it.each([
    ["Ring (0141) 496 0000", "Ring (0141) 496 0000 by six", "Ring Erased by six"], ["Ring +44 7700 900123", "Table 12 +44 7700 900123", "Table 12 Erased"], ["Ring 01414960000", "Ring Tom (01414960000)", "Ring Tom (Erased)"],
    ["Ring +447700900123", "Table 12 +447700900123", "Table 12 Erased"],
  ])("of \"%s\" takes the marks with it that it begins with: \"%s\"", (inDoubt, typed, rest) => { expect(found(inDoubt, typed)).toBe(rest); });
});

describe("a text that somebody can be named by", () => {
  it.each([
    ["Mary Smith", true], ["Hall, John", true], ["mary@example.test", true], ["Table mary@example.test", true], ["Table 07700 900123", true], ["(0141) 496 0000", true],
    ["Bride and Groom", false], ["Top Table by the stage", false], ["Table 12", false], ["Bride", false],
  ] as const)("\"%s\": %s", (text, can) => { expect(canNameSomebody(text)).toBe(can); });
});

describe("what the question names", () => {
  const doubt = (text: string, instead: string | null, own = false) => ({ id: "piece-1", field: "label" as const, text, instead, own });

  it("is each name in the person's own texts, however many, and three of the plan's old texts beside them", () => {
    const names = Array.from("ABCDEFGHIJKL", (letter) => `${letter}nna Reid`);
    const olds = ["Tom Reid", "Joan Reid", "Kay Reid", "Lee Reid", "Max Reid"];
    expect(askedAbout([...names.map((name) => doubt(`${name}, by the door`, "Erased, by the door")), ...olds.map((name) => doubt(name, null))]))
      .toEqual({ named: [...names, "Tom Reid", "Joan Reid", "Kay Reid"], more: 2 });
  });

  it("is each of several names in one text, and nothing that had gone from it before", () => {
    expect(askedAbout([doubt("Erased and Mary Smith with Tom Reid", "Erased and Erased with Erased")])).toEqual({ named: ["Mary Smith", "Tom Reid"], more: 0 });
  });

  it("is the text itself, where what goes from it cannot be told", () => {
    expect(askedAbout([doubt("Mary Smith", "By the door")])).toEqual({ named: ["Mary Smith"], more: 0 });
  });

  it("is each text of the person's own that would go as a whole, however many of the plan's stand beside them", () => {
    const own = Array.from("ABCDEFGHIJKL", (letter) => `Table of the ${letter} group`);
    expect(askedAbout([...own.map((text) => doubt(text, null, true)), ...["Tom Reid", "Joan Reid", "Kay Reid", "Lee Reid"].map((name) => doubt(name, null))]))
      .toEqual({ named: [...own, "Tom Reid", "Joan Reid", "Kay Reid"], more: 1 });
  });
});

describe("what an erasure has left of somebody", () => {
  it("is nobody's name, whatever stands beside it", () => {
    expect([...soughtIn(["Cousin Erased", "Erased Smith"], ["Erased Lee"], []).people]).toEqual([]);
    expect(findIn("Cousin Erased by the window", soughtIn(["Cousin Erased"], [], []))).toBeNull();
  });
});

describe("somebody in words that are in doubt", () => {
  // [who, the text in doubt, a text that stands elsewhere]
  it.each([
    ["mary@example.test", "mary@example.test", "mary@example.test, by the window"],
    ["mary@example.test", "mary@example.test", "Write to mary@example.test."],
    ["mary@example.test", "Write to mary@example.test.", "mary@example.test, by the window"],
    ["mary@example.test", "Write to mary@example.test.", "Ask at mary@example.test."],
    ["mary@example.test", "mary@example.test", "\"mary@example.test\" is the bride"],
    ["mary@example.test", "Bride: mary@example.test", "Bride - mary@example.test/the band"],
    ["mary@example.test", "Bride: mary@example.test", "Bride [mary@example.test]"],
    ["mary@example.test", "Bride: mary@example.test", "mary@example.test!"],
    ["mary@example.test", "Bride: mary@example.test", "Is it mary@example.test?"],
    ["mary@example.test", "Bride: mary@example.test", "mailto:mary@example.test"],
    ["mary@example.test", "Bride: MARY@example.test", "Mary@Example.test, by the window"],
    ["07700 900123", "07700 900123", "07700 900123, by the window"],
    ["07700 900123", "Ring 07700 900123", "Table 4 07700 900123"],
    ["07700 900123", "Table 4 07700 900123", "Ring 07700 900123"],
    ["07700 900123", "Ring 07700 900123", "Ring 07700 900123 - 2 guests"],
    ["07700 900123", "Ring 07700 900123", "Ring 07700 900123 (2 guests)"],
    ["07700 900123", "Ring 07700 900123 - 2 guests", "Ring 07700 900123"],
    ["07700 900123", "Ring 07700 900123", "26.12.2026 07700 900123"],
    ["07700 900123", "Ring 07700 900123, or 0141 496 0000", "Ring 07700 900123"],
    ["Mary Smith", "Mary Smith", "Mary Smith, by the window"],
    ["Mary Smith", "The table of Mary Smith and her family", "The Table of Mary  Smith"],
    ["An Nguyen", "An Nguyen", "An Nguyen, by the window"],
    ["Or Cohen", "Or Cohen", "Or Cohen, by the window"],
    ["To Uyen", "To Uyen", "To Uyen, by the window"],
    ["No Eun-ji", "No Eun-ji", "No Eun-ji, by the window"],
    ["Smith, Mary", "Smith, Mary", "Smith, Mary: by the window"],
    ["Mary (Molly) Smith", "Mary (Molly) Smith", "Mary (Molly) Smith by the window"],
    ["Mary \"Molly\" Smith", "Mary \"Molly\" Smith", "Mary \"Molly\" Smith by the window"],
    ["Mary “Molly” Smith", "Mary “Molly” Smith", "Mary “Molly” Smith by the window"],
    ["Mary O’Brien", "Mary O’Brien", "Mary O’Brien by the window"],
    ["Mary O´Brien", "Mary O´Brien", "Mary O´Brien by the window"],
    ["Mary O`Brien", "Mary O`Brien", "Mary O`Brien by the window"],
    ["Mary Smith-Jones", "Mary Smith-Jones", "Mary Smith-Jones by the window"],
    ["Mary Smith–Jones", "Mary Smith–Jones", "Mary Smith–Jones by the window"],
    ["Ruth van der Berg", "Ruth van der Berg", "Ruth van der Berg by the window"],
    ["Mary de la Cruz", "Mary de la Cruz", "Mary de la Cruz by the window"],
    ["John Hall", "John Hall", "John Hall by the window"],
    ["Rose Hall", "Rose Hall", "Rose Hall by the window"],
    ["Grace Long", "Grace Long", "Grace Long by the window"],
    ["MARY SMITH", "MARY SMITH", "MARY SMITH by the window"],
    ["Mary Smith", "MARY SMITH", "Mary Smith by the window"],
    ["J. Smith", "J. Smith", "J. Smith by the window"],
    ["Dr. Mary Smith", "Dr. Mary Smith", "Dr. Mary Smith by the window"],
    ["Élodie Brun", "Élodie Brun", "Élodie Brun by the window"],
    ["Zoë Müller", "Zoë Müller", "Zoe\u0308 Mu\u0308ller by the window"],
    ["محمد علي", "محمد علي", "محمد علي by the window"],
    ["李 小龙", "李 小龙", "李 小龙 by the window"],
  ])("%s, of \"%s\", is found in \"%s\"", (who, inDoubt, typed) => {
    const rest = found(inDoubt, typed);
    expect(rest).not.toBeUndefined();
    expect((rest ?? "").normalize("NFC").toLowerCase()).not.toContain(who.toLowerCase());
    // The whole text goes where it says the same, or says nothing else. Of any other, what the platform's own erasure would leave stays.
    const left = erased(typed, who);
    expect(rest).toBe(wordsOf(typed) === wordsOf(inDoubt) || !/[\p{L}\p{N}]/u.test(left.replaceAll("Erased", "")) ? null : typed.includes(who) ? left : rest);
  });

  it("goes with each of the two people who stand there", () => {
    expect(found("Mary Smith & Tom Reid", "Mary Smith & Tom Reid by the window")).toBe("Erased by the window");
    expect(found("Mary Smith, Tom Reid and Ann Lee", "Ann Lee sits with Tom Reid")).toBe("Erased sits with Erased");
  });

  it("goes whole where the text says the same and nothing more, whatever its marks are", () => {
    expect([found("Nut allergy", "nut allergy!"), found("2 vegetarians", "2 vegetarians"), found("Mary Smith: nut allergy", "Mary Smith: nut allergy.")]).toEqual([null, null, null]);
  });

  it("leaves nothing of a text that has only them", () => {
    expect([found("Mary Smith, 07700 900123", "Mary Smith"), found("Mary Smith, 07700 900123", "07700 900123 / Mary Smith")]).toEqual([null, null]);
  });
});

describe("words that are nobody's", () => {
  it.each([
    ["Mary Smith: Severe Nut Allergy", "Tom Reid: Severe Nut Allergy"],
    ["Mary Smith: Gluten Free", "Tom Reid: Gluten Free"],
    ["Best Man Mary Smith", "Best Man: Tom Reid"],
    ["Mary Smith, Maid of Honour", "Maid of Honour's chair"],
    ["Mother of the Bride (Mary Smith)", "Mother of the Bride sits here"],
    ["First Dance, ask Mary Smith", "First Dance at nine"],
    ["Wedding Breakfast: Mary Smith", "Wedding Breakfast at two"],
    ["Main Course for Mary Smith", "Main Course at three"],
    ["Grand Hall, Mary Smith", "Grand Hall doors"],
    ["Top Table, Mary Smith", "Top Table flowers"],
    ["Bride and Groom, Mary Smith", "Bride and Groom at the front"],
    ["Mary Smith's Birthday Cake", "Birthday Cake at four"],
    ["Mary Smith 10.30 - 11.45", "Set up 10.30 - 11.45"],
    ["Mary Smith 1030 - 1145", "Set up 1030 - 1145"],
    ["Mary Smith 26.12.2026", "Collected 26.12.2026"],
    ["Mary Smith 2026-12-26", "Collected 2026-12-26"],
    ["Mary Smith, 120 guests", "Tom Reid, 120 guests"],
    ["Mary Smith: Table 4", "Table 4 by the door"],
    ["Mary Smith sits by the door", "Tom Reid sits by the door"],
    ["Gold Chiavari", "Gold Chiavari with Ivory Linen"],
  ])("of \"%s\" none is found in \"%s\"", (inDoubt, typed) => {
    expect(found(inDoubt, typed)).toBeUndefined();
  });

  it("nor is anybody whom the plan still names, as it writes them", () => {
    const plan = ["Tom Reid", "Ring 0141 496 0000"];
    expect(found("Mary Smith sits with Tom Reid by the door", "Mary Smith sits with Tom Reid now", plan)).toBe("Erased sits with Tom Reid now");
    expect(found("Tom Reid, 0141 496 0000", "Tom Reid: 0141 496 0000, by the door", plan)).toBeUndefined();
    expect(found("TOM REID", "TOM REID by the door", plan)).toBe("Erased by the door");
  });
});

it("reads a long text in no time, however often a name stands in it", () => {
  for (const words of ["Mary Smith ", "Mary ", "0 1 ", "07700 900123 ", "de la ", "a@", "a.b@c.", "Mary, (\"'", "+44 ("]) {
    const long = words.repeat(Math.ceil(8000 / words.length));
    const from = performance.now();
    findIn(long, soughtIn([long.slice(0, 7000), "Mary Smith"], ["Mary Smith"], [long.slice(5)]));
    // A slow machine is given its time: a time that grew with the square of the length would be many seconds.
    expect([words, performance.now() - from < 1000]).toEqual([words, true]);
  }
});
