import { PLAN_ERASED_WORD } from "@omnitwin/types/plan-texts";
import { describe, expect, it } from "vitest";
import {
  ERASED_TEXT, jsonTextPatterns, mentionPatterns, mentionPatternsInAnyCase, namesThem, namesThemInAnyOrder, namesToErase, withoutNames, withoutNamesInAnyOrder, wordsOfNames,
} from "../services/people-erasure-text.js";

describe("taking an erased person's names out of kept text", () => {
  const morag = namesToErase(["Morag Smith", "Morag", "Smith", "morag@example.test"]);

  it("replaces the full name as written, and the address in any case", () => {
    expect(withoutNames("Wedding — Morag Smith", morag)).toBe("Wedding — Erased");
    expect(withoutNames("morag@example.test — Dinner", morag)).toBe("Erased — Dinner");
    expect(withoutNames("MORAG@Example.TEST — Dinner", morag)).toBe("Erased — Dinner");
    // A name is matched with its capitals: other words that spell it stay.
    expect(withoutNames("MORAG SMITH — Dinner", morag)).toBe("MORAG SMITH — Dinner");
    const will = namesToErase(["Will Smith", "Will", "May"]);
    expect(withoutNames("will call back on 12 may", will)).toBe("will call back on 12 may");
    expect(withoutNames("Will Smith will call back on 1 May", will)).toBe("Erased will call back on 1 May");
    // A first or family name alone is a word in other sentences: it stays.
    expect(withoutNames("Call Morag about the Smith order", morag)).toBe("Call Morag about the Smith order");
    expect(withoutNames("Morag Smith, morag@example.test", morag)).toBe("Erased");
    expect(withoutNames("Morag  Smith's wedding", morag)).toBe("Erased's wedding");
  });

  it("leaves an address that another person's ends with, and takes the person's own out wherever it stands by itself", () => {
    const smith = namesToErase(["smith@example.test"]);
    for (const theirs of ["anna.smith@example.test", "anna-smith@example.test", "anna_smith@example.test", "a+smith@example.test", "o'smith@example.test", "annasmith@example.test", "Ring anna..smith@example.test at six"]) {
      expect(withoutNames(theirs, smith)).toBe(theirs);
    }
    for (const [text, without] of [
      ["smith@example.test", "Erased"], ["Write to <smith@example.test>.", "Write to <Erased>."], ["mailto:Smith@Example.Test", "mailto:Erased"],
      ["- smith@example.test", "- Erased"], ["-smith@example.test", "-Erased"], ["(smith@example.test)", "(Erased)"], ["anna.smith@example.test, smith@example.test", "anna.smith@example.test, Erased"],
      ["Doors at six. smith@example.test", "Doors at six. Erased"], ["…smith@example.test", "…Erased"],
    ] as const) expect(withoutNames(text, smith)).toBe(without);
  });

  it("rewords every casing the name was written in", () => {
    const typed = namesToErase(["Morag Smith", "morag smith", "MORAG SMITH", "Morag Smith"]);
    expect(typed).toEqual(["MORAG SMITH", "Morag Smith", "morag smith"]);
    expect(withoutNames("morag smith — Wedding", typed)).toBe("Erased — Wedding");
    expect(withoutNames("MORAG SMITH — Dinner", typed)).toBe("Erased — Dinner");
    // A casing nobody wrote is not hers.
    expect(withoutNames("Morag SMITH — Dinner", typed)).toBe("Morag SMITH — Dinner");
  });

  // T-1024: a caller who gave no name is filed under their number, and a deal
  // or a hold made for them is titled by it.
  it("takes out a number somebody is filed under, whole, and no other number", () => {
    const caller = namesToErase(["07700 900123"]);
    expect(caller).toEqual(["07700 900123"]);
    expect(withoutNames("Wedding — 07700 900123", caller)).toBe("Wedding — Erased");
    // Written in one run, as a phone's own keypad gives it: one word, and still who they are.
    expect(namesToErase(["07700900123"])).toEqual(["07700900123"]);
    expect(withoutNames("Wedding — 07700900123", namesToErase(["07700900123"]))).toBe("Wedding — Erased");
    expect(withoutNames("07700 900123 — Dinner", caller)).toBe("Erased — Dinner");
    expect(withoutNames("Wedding — 07700 900124", caller)).toBe("Wedding — 07700 900124");
    expect(withoutNames("Ref 107700 900123", caller)).toBe("Ref 107700 900123");
    // With the extension it was written down with.
    expect(namesToErase(["0141 552 2418 ext 4"])).toEqual(["0141 552 2418 ext 4"]);
    expect(withoutNames("Wedding — 0141 552 2418 ext 4", namesToErase(["0141 552 2418 ext 4"]))).toBe("Wedding — Erased");
    for (const written of ["0141 552 2418 extension 4", "0141 552 2418, ext. 4", "0141 552 2418 (ext 4)", "0141 552 2418 (extn 4)", "0141 552 2418x4"]) {
      expect(namesToErase([written])).toEqual([written]);
      expect(withoutNames(`Wedding — ${written}`, namesToErase([written]))).toBe("Wedding — Erased");
    }
    // Too few digits to ring: a year or a table, never a caller.
    expect(namesToErase(["12", "2027", "07700"])).toEqual([]);
  });

  // T-943: a bank prints a payer's reference in capitals.
  it("knows a text that names them in any case, by the whole name, their address or their number", () => {
    for (const text of ["MORAG SMITH DEPOSIT", "deposit morag  smith", "From Morag Smith's mother", "MORAG@EXAMPLE.TEST"]) {
      expect([text, namesThem(text, morag)]).toEqual([text, true]);
    }
    expect(namesThem("PAID FROM 07700 900123", namesToErase(["07700 900123"]))).toBe(true);
    for (const text of [null, "", "MORAG", "Smith & Sons", "MORAG SMITHSON", "ANNA.MORAG@EXAMPLE.TEST"]) {
      expect([text, namesThem(text, morag)]).toEqual([text, false]);
    }
    expect(namesThem("anything at all", [])).toBe(false);
  });

  it("looks for a name in any case without leaning on how the database lowers an accented letter", () => {
    expect(mentionPatternsInAnyCase(["José García", "100%_x O'Neil", "jose@example.test"]))
      .toEqual(["%Jos%%Garc%a%", "%100\\%\\_x%O'Neil%", "%jose@example.test%"]);
    expect(namesThem("JOSÉ GARCÍA DEPOSIT", ["José García"])).toBe(true);
  });

  it("matches whole words only, in any script", () => {
    expect(withoutNames("Grand Hall dinner", namesToErase(["Al Hall"]))).toBe("Grand Hall dinner");
    expect(withoutNames("Smithson ceilidh", morag)).toBe("Smithson ceilidh");
    expect(withoutNames("Dinner for Ròs Nic", namesToErase(["Ròs Nic"]))).toBe("Dinner for Erased");
    expect(withoutNames("Ròsan Nic's lunch", namesToErase(["Ròs Nic"]))).toBe("Ròsan Nic's lunch");
  });

  it("treats a name's punctuation as text, not as a pattern", () => {
    expect(withoutNames("Lunch — Jo (Jo) Smith+1", namesToErase(["Jo (Jo) Smith+1"]))).toBe("Lunch — Erased");
    expect(withoutNames("Lunch — JoX (Jo) Smith1", namesToErase(["Jo (Jo) Smith+1"]))).toBe("Lunch — JoX (Jo) Smith1");
  });

  it("hands back null, and text naming nobody, unchanged", () => {
    const text = "Wedding — Isla Brown";
    expect(withoutNames(text, morag)).toBe(text);
    expect(withoutNames(null, morag)).toBeNull();
    expect(withoutNames(text, [])).toBe(text);
  });

  it("takes full names of two words or more and addresses, never a single word or an initial", () => {
    expect(namesToErase([" Morag ", "May", "M. Smith", "M", null, undefined, "", "Morag  Smith", "MORAG@Example.test", "morag@example.test"]))
      .toEqual(["morag@example.test", "Morag Smith"]);
  });

  it("builds a pre-filter that every match passes, with LIKE's own characters escaped and the case left to the database", () => {
    expect(mentionPatterns(["Morag Smith", "100%_jo@x.test"])).toEqual(["%Morag%Smith%","%100\\%\\_jo@x.test%"]);
  });
});

/** LIKE, case-insensitive, with backslash escapes, as PostgreSQL reads it. */
function like(text: string, pattern: string): boolean {
  const special = /[.*+?^${}()|[\]\\]/gu;
  let source = "";
  for (let at = 0; at < pattern.length; at += 1) {
    const char = pattern.charAt(at);
    if (char === "\\") { at += 1; source += pattern.charAt(at).replace(special, "\\$&"); }
    else if (char === "%") source += "[\\s\\S]*";
    else if (char === "_") source += "[\\s\\S]";
    else source += char.replace(special, "\\$&");
  }
  return new RegExp(`^${source}$`, "iu").test(text);
}

describe("a field that says whom something is for", () => {
  const effie = namesToErase(["Mrs Effie Paymaster", "effie@example.test", "+44 141 555 0123"]);

  it("names them by every word of the full name, in any order, case and marks, with or without a title", () => {
    for (const field of ["Effie Paymaster", "MRS EFFIE PAYMASTER", "Paymaster, Effie", "Effie and Tom Paymaster", "Effie Paymaster's mother", "\u00C9ffie Paym\u00E4ster", "E\u0301ffie Paymaster",
      "c/o effie@example.test", "+44 141 555 0123"]) expect([field, namesThemInAnyOrder(field, effie)]).toEqual([field, true]);
    for (const field of ["Effie", "Mrs Paymaster", "Effie Paymasters", "Effieson Paymaster", "Payne Master, Effie", "", null]) expect([field, namesThemInAnyOrder(field, effie)]).toEqual([field, false]);
  });

  it("asks for a title only where the name is nothing else but one word, and for no address or number by its parts", () => {
    expect(wordsOfNames(namesToErase(["Dr Zo\u00EB O\u2019Neill-M\u00F8ller", "Mrs Paymaster", "Effie", "Effie (?)", "effie@example.test", "0141 555 0123"])))
      .toEqual([["zoe", "oneill", "moller"], ["mrs", "paymaster"]]);
    expect(namesThemInAnyOrder("555 Sample Road, flat 0141, block 0123", namesToErase(["0141 555 0123"]))).toBe(false);
  });

  it("keeps everything else that stands in it once they are taken out", () => {
    for (const [field, left] of [["for Paymaster, Effie, PO 17", "for Erased, PO 17"], ["EFFIE AND TOM PAYMASTER", "Erased AND TOM Erased"], ["Effie Paymaster-Effie, PO 3", "Erased, PO 3"],
      ["PO 9, effie@example.test", "PO 9, Erased"], ["PO 4, Paymaster House", "PO 4, Paymaster House"]] as const) expect([field, withoutNamesInAnyOrder(field, effie)]).toEqual([field, left]);
  });
});

describe("jsonTextPatterns", () => {
  it("finds a name with a double quote or a backslash inside JSON text, as jsonb writes it", () => {
    for (const name of ['Isla "Izzy" Erasable', "Isla Back\\slash Erasable"]) {
      const text = JSON.stringify({ notes: `${name}'s table` });
      expect(jsonTextPatterns([name]).some((pattern) => like(text, pattern)), name).toBe(true);
      expect(mentionPatterns([name]).some((pattern) => like(text, pattern)), name).toBe(false);
    }
    expect(jsonTextPatterns(["Isla Erasable"]).some((pattern) => like(JSON.stringify({ notes: "isla erasable's table" }), pattern))).toBe(true);
  });
});

describe("the word an erasure leaves where a name was", () => {
  // A plan's rows are reworded here and its stored document by the shared plan
  // texts, each with its own constant; the two must come out reading the same.
  it("is one word in the API's erasure and in the shared plan texts", () => {
    expect(PLAN_ERASED_WORD).toBe(ERASED_TEXT);
    // And it is the word the rewording writes: a text that is only the name becomes it.
    expect(withoutNames("Isla Erasable", namesToErase(["Isla Erasable"]))).toBe(PLAN_ERASED_WORD);
  });
});
