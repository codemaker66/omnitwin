import { describe, expect, it } from "vitest";
import { everybodyIn, lettersPatterns, livingNames, namesInAddress, namesInName, namesInReference, referenceWithout, wholeNames } from "../services/whole-names.js";

// ---------------------------------------------------------------------------
// Whose name stands in the few words that say whom an invoice is made out to
// (T-NNN). Taking somebody else's words is as bad as leaving hers: every case
// below says which of the two it is.
// ---------------------------------------------------------------------------

const sought = (...names: readonly string[]) => wholeNames(names, { alone: true });
const inName = (book: string, text: string): boolean => namesInName(text, sought(book)).length > 0;
const inAddress = (book: string, text: string): boolean => namesInAddress(text, sought(book)).length > 0;
const without = (book: string, text: string, ...others: readonly string[]): string => referenceWithout(text, sought(book), { longer: others.flatMap(everybodyIn), living: [] }, "Erased");

function each(book: string, found: (book: string, text: string) => boolean, table: { readonly hers: readonly string[]; readonly others: readonly string[] }): void {
  expect([book, table.hers.filter((text) => !found(book, text))]).toEqual([book, []]);
  expect([book, table.others.filter((text) => found(book, text))]).toEqual([book, []]);
}

describe("a name that an invoice is made out to", () => {
  it("is hers where the whole of what is said of one person is her full name", () => {
    each("Effie Paymaster", inName, {
      hers: ["Effie Paymaster", "Mrs Effie Paymaster", "Dr. Effie Paymaster", "MRS EFFIE PAYMASTER", "Effie Paymaster (mother of the bride)", "Effie Paymaster, mother of the bride", "Effie Paymaster mother of the bride",
        "Effie Paymaster.", "Ms. Effie Paymaster MBE", "Effie Paymaster M.B.E.", "Effie Paymaster, BA (Hons)", "F.A.O. Effie Paymaster", "c/o Effie Paymaster", "Attn: Effie Paymaster", "Paymaster, Effie", "Paymaster, Mrs Effie",
        "PAYMASTER (Mrs Effie)", "Paymaster Effie", "\u201CEffie Paymaster\u201D", "Una Friend and Effie Paymaster", "UNA FRIEND AND EFFIE PAYMASTER", "Una Friend & Effie Paymaster", "Una Friend + Effie Paymaster", "Una Friend/Effie Paymaster",
        "Una Friend, Effie Paymaster", "Una Friend\nEffie Paymaster", "Una Friend - Effie Paymaster", "Una Friend for Effie Paymaster", "Effie Paymaster's mother", "Una Friend and her mother Effie Paymaster", "Estate of Effie Paymaster",
        "Effie and Tom Paymaster", "Mrs Effie & Mr Tom Paymaster", "Effie/Tom Paymaster", "Paymaster, Effie and Tom", "Mr and Mrs Effie Paymaster", "Tom Paymaster and Effie Paymaster", "Effie Paymaster, 0141 555 0123"],
      others: ["Effie", "Paymaster", "Mrs Paymaster", "E Paymaster", "Tom Paymaster", "Effie Friend and Tom Paymaster", "Effie Paymasters", "Effieson Paymaster", "Payne Master, Effie", "Effie Paymaster Ltd", "Effie Paymaster & Sons",
        "Effie Paymaster and Co", "Mary Effie Paymaster", "Effie Mary Paymaster", "Effie Paymaster-Friend", "Friends of Effie Paymaster", "Tom and Effie", "Paymaster and Effie", ""],
    });
  });

  it("is somebody else's where the two words are of two people, of a longer name, of a firm or of a place", () => {
    each("John Smith", inName, { hers: ["John and Mary Smith", "Smith, John and Mary"], others: ["John Brown and Mary Smith", "Mary Smith & John Brown", "Smith and Sons, for John Brown", "St John's Church, Mrs Smith", "Johnny Smith",
      "Smith, John and Mary Brown", "John Smith-Brown", "John, Tom and Una Brown Smith Ltd", "Mary Smith, John Brown"] });
    each("John Brown Smith", inName, { hers: ["John Brown Smith", "Mary Friend and John Brown Smith"], others: ["John Brown and Mary Smith", "John Brown & Smith"] });
    each("Ann Smith", inName, { hers: [], others: ["Mary Ann Smith", "Ann-Marie Smith", "Ann Marie Jones-Smith", "Ann J Smith", "Ann-Marie and Tom Smith"] });
    each("Mary Brown", inName, { hers: ["Mary and John Brown"], others: ["John Brown and Mary Campbell", "Mary Campbell & John Brown", "Mr John Brown and Miss Mary Campbell"] });
    each("Glasgow University", inName, { hers: ["Glasgow University"], others: ["University of Glasgow Chapel Choir", "Glasgow University Union"] });
    each("Rose Hill", inName, { hers: ["Rose and Tom Hill"], others: ["Friends of Rose Hill", "The Rose Hill Trust", "Rose Hill Farm"] });
  });

  it("is found by the name as the Book has it, without its initials and without one middle name", () => {
    each("Effie J Paymaster", inName, { hers: ["Effie J Paymaster", "Effie Paymaster", "Mrs Effie J. Paymaster", "Paymaster, Effie J.", "Effie and Tom Paymaster"], others: ["Effie K Paymaster", "E J Paymaster", "J Paymaster"] });
    each("E. J. Paymaster", inName, { hers: ["E.J. Paymaster", "E J Paymaster"], others: ["Effie Paymaster", "E Paymaster", "Paymaster"] });
    each("J. Effie Paymaster", inName, { hers: ["J Effie Paymaster", "Effie Paymaster"], others: ["J Paymaster"] });
    each("Effie J K Paymaster", inName, { hers: ["Effie JK Paymaster", "Effie Paymaster"], others: ["Effie Jane Paymaster"] });
    each("Effie Mary Paymaster", inName, { hers: ["Effie Mary Paymaster", "Effie Paymaster", "Effie M Paymaster"], others: ["Mary Paymaster", "Effie Mary", "Effie Una Paymaster"] });
    each("Paymaster, Effie", inName, { hers: ["Effie Paymaster", "Paymaster, Effie"], others: ["Paymaster"] });
    each("Mrs Effie Paymaster (bride), MBE", inName, { hers: ["Effie Paymaster"], others: ["Mrs Paymaster"] });
    each("Effie Paymaster, TEST ONLY Bakers Ltd", inName, { hers: ["Effie Paymaster"], others: ["TEST ONLY Bakers Ltd"] });
    each("Una O Neill", inName, { hers: ["Una O Neill", "Una O'Neill", "Una O\u2019Neill", "ONEILL, UNA", "Una and Tom O'Neill"], others: ["Una Neill", "O Neill"] });
    each("Jan van der Berg", inName, { hers: ["van der Berg, Jan", "JAN VAN DER BERG"], others: ["Jan Berg", "van der Berg"] });
    each("TEST ONLY Bakers Ltd", inName, { hers: ["Test Only Bakers Ltd."], others: ["Test Bakers Ltd", "Test Ltd"] });
    each("Jack Lord", inName, { hers: ["Mr Jack Lord"], others: ["Lord Jack Brown", "Jack"] });
  });

  it("of one word is hers only as it was written, where it is all that is said of one person", () => {
    each("Rosalind", inName, { hers: ["Rosalind", "ROSALIND", "Rosalind.", "Una Friend and Rosalind", "Rosalind (the bride's mother)", "c/o Rosalind"],
      others: ["Rosalind Friend", "Rosalind and Tom Friend", "Friend, Rosalind", "Friend, Tom and Rosalind", "Mrs Rosalind", "Rosalind's mother", "Rosa Lind", "Rosalinda"] });
    each("Mr Smith", inName, { hers: ["Mr Smith", "MR. SMITH", "Una Friend and Mr Smith"], others: ["Mr Tom Smith", "Mr and Mrs Smith", "Mrs Smith", "Smith", "Mr Adam Brown, Smith & Co", "Tom Smith"] });
    each("Mrs Paymaster", inName, { hers: [], others: ["Mrs Una Paymaster", "Mr and Mrs Tom Paymaster", "Paymaster, Mrs Una"] });
    each("E Paymaster", inName, { hers: ["E. Paymaster"], others: ["Effie Paymaster", "Tom E Paymaster", "Mr E Paymaster and Una Friend Paymaster"] });
    each("\u738B\u5C0F\u660E", inName, { hers: ["\u738B\u5C0F\u660E"], others: ["\u738B\u5C0F", "\u738B\u5C0F\u660E\u660E"] });
    each("Effie & Tom Paymaster", inName, { hers: ["Effie and Tom Paymaster", "Mrs Effie and Mr Tom Paymaster"], others: ["Tom Paymaster", "Effie Paymaster", "Tom and Effie Paymaster"] });
    // Somebody who typed one word into a form can be anybody.
    expect(wholeNames(["Rosalind", "Mr Smith", "Effie & Tom Paymaster", null, undefined, "", "\u200B", "effie@example.test", "+44 141 555 0123"], { alone: false })).toEqual([]);
  });

  it("is read by its plain letters, whatever marks it carries and nobody sees", () => {
    each("Effie Paymaster", inName, { hers: ["Effie Pay\u00ADmaster", "Effie\u200B Paymaster", "Ef\u200Bfie Paymaster", "Effie\u2060Paymaster", "Effie\u00A0Paymaster", "\u202EEffie Paymaster", "\u00C9ffie Paym\u00E4ster", "E\u0301ffie Paymaster"], others: ["EffiePaymaster"] });
    each("Mrs Zo\u00EB O\u2019Neill-M\u00F8ller", inName, { hers: ["ZOE ONEILL MOLLER", "O'Neill M\u00F6ller, Zo\u00EB", "Zo\u00E9 o neill moller"], others: ["Zoe O'Neill", "Mrs O'Neill", "Zoe Neill Moller", "M\u00F6ller"] });
    each("J\u00FCrgen Wei\u00DF", inName, { hers: ["J\u00DCRGEN WEISS", "Jurgen Wei\u1E9E"], others: ["Juergen Weiss"] });
    each("I\u015F\u0131k \u00C6r\u00F8", inName, { hers: ["I\u015EIK \u00C6R\u00D8", "Isik Aero"], others: [] });
    each("\u041E\u043B\u044C\u0433\u0430 \u0418\u0432\u0430\u043D\u043E\u0432\u0430", inName, { hers: ["\u0418\u0412\u0410\u041D\u041E\u0412\u0410 \u041E\u041B\u042C\u0413\u0410"], others: ["\u0418\u0432\u0430\u043D\u043E\u0432\u0430"] });
  });
});

describe("an address that an invoice goes to", () => {
  it("names her only where her name stands by itself between two commas or line ends", () => {
    each("Effie Paymaster", inAddress, {
      hers: ["Effie Paymaster\n3 Sample Road", "c/o Effie Paymaster\n3 Sample Road", "3 Sample Road, c/o Effie Paymaster", "Flat 2 c/o Mrs Effie Paymaster, Exampletown", "PAYMASTER, EFFIE\nExampletown", "Effie and Tom Paymaster, 3 Sample Road",
        "Attn: Effie Paymaster, Sample House", "Sample House, Effie Paymaster"],
      others: ["4 Sample Road, Effie\nPaymaster House", "Effie\nPaymaster", "16 Effie Paymaster Road", "Effie Paymaster House\nExampletown", "Paymaster Effie\nExampletown", "3 Effie Paymaster", "Una Effie Paymaster\nExampletown"],
    });
  });

  it("is a street and a town, whoever is called like them", () => {
    each("John Hamilton", inAddress, { hers: [], others: ["14 John Street\nHamilton ML3 0ZZ", "2 St John's Road\nHamilton Business Park", "Hamilton House\n3 John Street\nGlasgow", "5 Johns Lane\nHamilton", "6 John Street, Hamilton", "4 John Street\nExampletown"] });
    each("George Hamilton", inAddress, { hers: [], others: ["10 George Street\nHamilton ML0 0ZZ", "Flat 2, 5 Hamilton Terrace\n3 George Square\nGlasgow", "3 George Hamilton House"] });
    each("Glasgow University", inAddress, { hers: [], others: ["University Avenue\nGlasgow G00 0ZZ", "4 University Gardens\nGlasgow G00 0ZZ", "Glasgow University\nExampletown"] });
    each("Rose Hill", inAddress, { hers: [], others: ["4 Rose Hill\nExampletown", "Flat 2, Rose Hill, Exampletown", "Rose Hill Farm", "Rose and Crown House, Hill Street"] });
    each("William Fort", inAddress, { hers: [], others: ["Fort William"] });
    each("Mark Paid", inAddress, { hers: [], others: ["please mark it paid\n8 Sample Road"] });
    each("Mr Smith", inAddress, { hers: [], others: ["c/o Mr Brown, 3 Smith Street", "Mr Smith\n3 Sample Road"] });
    each("Rosalind", inAddress, { hers: [], others: ["Rosalind\n3 Sample Road"] });
  });
});

describe("a reference for an invoice", () => {
  it("loses only her whole name in one run of words, and keeps everything else as it was", () => {
    for (const [text, left] of [["for Effie Paymaster", "for Erased"], ["for EFFIE  PAYMASTER, PO 7", "for Erased, PO 7"], ["PO 8, Paymaster, Effie", "PO 8, Erased"], ["PO 9 Paymaster Effie; Effie Paymaster's", "PO 9 Erased; Erased's"],
      ["Effie, about Paymaster", "Effie, about Paymaster"], ["Paymaster/Effie", "Paymaster/Effie"], ["Paymaster, Effie rang", "Paymaster, Effie rang"], ["Effie Paymaster-Friend", "Effie Paymaster-Friend"], ["Effie", "Effie"]] as const) {
      expect([text, without("Effie Paymaster", text)]).toEqual([text, left]);
    }
    for (const text of ["Green Room, will collect", "PO 7 Will/Green", "Will, about the green", "Green, will collect", "Will"]) expect([text, without("Will Green", text)]).toEqual([text, text]);
    expect(without("Rosalind", "for Rosalind")).toBe("for Rosalind");
  });

  it("keeps the longer name of somebody else who is named with it, or in the Book", () => {
    expect(without("Ann Smith", "for Mary Ann Smith and Ann Smith", "Mrs Mary Ann Smith")).toBe("for Mary Ann Smith and Erased");
    expect(without("Ann Smith", "for Ann Smith", "Ann Smith")).toBe("for Erased");
    expect(namesInReference("for Mary Ann Smith", sought("Ann Smith"), { longer: sought("Mary Ann Smith"), living: [] })).toEqual([]);
  });

  it("keeps the name of somebody living who is called just so, or so when it is turned round", () => {
    const beside = (book: string, text: string, ...living: readonly string[]): string => referenceWithout(text, sought(book), { longer: [], living: livingNames(living) }, "Erased");
    expect(beside("Craig Stuart", "for Stuart Craig, PO 4", "Stuart Craig")).toBe("for Stuart Craig, PO 4");
    expect(beside("Craig Stuart", "Craig, Stuart", "Mr Stuart Craig")).toBe("Craig, Stuart");
    expect(beside("Ann Porter", "for Ann Porter", "Mrs Ann J Porter")).toBe("for Ann Porter");
    // Two people filed as one are named by the words of both, and by those of either.
    expect(beside("James Smith", "for Sarah & James Smith", "Sarah and James Smith")).toBe("for Sarah & James Smith");
    expect(beside("James Smith", "for James Smith and Sarah", "Sarah and James Smith")).toBe("for James Smith and Sarah");
    expect(beside("Sarah Smith", "for Sarah Smith, PO 4", "Sarah and James Smith")).toBe("for Sarah Smith, PO 4");
    expect(beside("Sarah James", "for Sarah James Smith", "Sarah and James Smith")).toBe("for Sarah James Smith");
    expect(beside("Sarah Brown", "for Sarah Brown, PO 4", "Sarah and James Smith")).toBe("for Erased, PO 4");
    // Somebody else's name beside it keeps nothing of hers.
    expect(beside("Craig Stuart", "for Craig Stuart and Una Friend", "Una Friend")).toBe("for Erased and Una Friend");
    expect(beside("Ann Porter", "for Ann Porter", "Ann Porterfield")).toBe("for Erased");
  });
});

describe("two living people whom the People Book has as one", () => {
  const theirs = (book: string, text: string): boolean => namesInName(text, livingNames([book])).length > 0;

  it("are each called by their own full name, in either order", () => {
    each("Sarah & James Smith", theirs, {
      hers: ["Sarah & James Smith", "Sarah Smith", "Mrs Sarah Smith", "James Smith", "James & Sarah Smith", "Sarah Smith and James Smith", "Mr James and Mrs Sarah Smith", "Mr & Mrs James Smith", "Sarah & James Smith, bride and groom"],
      others: ["Sarah", "Smith", "Sarah James", "Sarah Brown", "Tom Smith", "Sarah Brown & Tom Smith", "Mary Sarah Smith"],
    });
    each("Sarah Brown & James Smith", theirs, { hers: ["Sarah Brown", "James Smith", "James Smith & Sarah Brown", "Sarah Jane Brown & James Smith"], others: ["Sarah Smith", "James Brown", "Brown & Smith"] });
    each("Sarah Smith & James Smith", theirs, { hers: ["Sarah & James Smith", "Smith, James"], others: ["Smith Smith"] });
    each("Smith, Sarah and James", theirs, { hers: ["Sarah Smith", "James & Sarah Smith"], others: ["Sarah James", "Sarah and James", "Smith Smith"] });
    each("Sarah & James van der Berg", theirs, { hers: ["Sarah van der Berg", "James van der Berg"], others: ["Sarah Berg"] });
    each("Sarah Jane & James Smith", theirs, { hers: ["Sarah Jane Smith", "Sarah Jane"], others: ["Sarah Smith"] });
    each("Tom, Sarah & James Smith", theirs, { hers: ["Sarah Smith", "James Smith"], others: ["Sarah Tom"] });
  });

  it("are not looked for by that where it is they who go: whose the surname is, nobody has said", () => {
    each("Sarah & James Smith", inName, { hers: ["Sarah and James Smith"], others: ["Sarah Smith", "James Smith", "James & Sarah Smith"] });
  });

  it("are nobody else for it: a name of one person, of one word or of a firm stays what it was", () => {
    for (const book of ["Effie Paymaster", "Paymaster, Effie", "Mrs Paymaster", "Rosalind", "Mr & Mrs James Smith", "Paymaster & Sons", "Effie Paymaster, Bakers Ltd"]) {
      const [now, before] = [livingNames([book]), sought(book)].map((names) => [...new Set(names.flatMap(({ ways, asFiled }) => [...ways, ...(asFiled === null ? [] : [asFiled])]).map(({ key }) => key))].sort());
      expect([book, now]).toEqual([book, before]);
    }
    expect(livingNames([null, undefined, "", "sarah@example.test & james@example.test", "0141 555 0123"])).toEqual([]);
  });
});

describe("the search that comes before", () => {
  it("passes every row in which a name can be found, by the plain letters of each of its words", () => {
    expect(sought("Effie J O'Neill").flatMap(({ ways }) => ways).map(lettersPatterns)).toEqual([["%effie%", "%j%", "%oneill%"], ["%effie%", "%oneill%"]]);
    expect(sought("\u041E\u043B\u044C\u0433\u0430 Weiss-\u0418\u0432").flatMap(({ ways }) => ways).map(lettersPatterns)).toEqual([["%%%", "%weiss%%"]]);
  });
});
