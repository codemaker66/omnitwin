import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { contractLineWords, documentFacts, guestsWords } from "../proposal-document-format.js";

// ---------------------------------------------------------------------------
// An event's two numbers as the client's page, the desk and the contract say
// them: how many are expected and how many are guaranteed. Beside a price, each
// line says the number it is for, in one way for all of them, so what the venue
// reads is what the client reads.
// ---------------------------------------------------------------------------

describe("how many are coming", () => {
  it("is the number expected alone until one is guaranteed", () => {
    expect(guestsWords(1126, null)).toBe("1,126");
    expect(guestsWords(126, undefined)).toBe("126");
    expect(guestsWords(0, null)).toBeNull();
    expect(guestsWords(null, null)).toBeNull();
  });

  it("names both once one is guaranteed, above or below, and one where they are the same or the other is not known", () => {
    expect(guestsWords(126, 110)).toBe("126 expected, 110 guaranteed");
    expect(guestsWords(1126, 1200)).toBe("1,126 expected, 1,200 guaranteed");
    expect(guestsWords(110, 110)).toBe("110 guaranteed");
    expect(guestsWords(null, 110)).toBe("110 guaranteed");
    expect(guestsWords(0, 110)).toBe("110 guaranteed");
  });

  it("stands among the event's facts in those words", () => {
    const facts = { eventDate: null, guestCount: 126, occasion: null, roomName: null, roomSlug: null };
    expect(documentFacts({ ...facts, guestsGuaranteed: 110 })).toEqual([{ label: "Guests", value: "126 expected, 110 guaranteed" }]);
    expect(documentFacts(facts)).toEqual([{ label: "Guests", value: "126" }]);
    expect(documentFacts({ ...facts, guestCount: null })).toEqual([]);
  });

  // No stylesheet is applied here, so this reads the rules the browser will.
  it("wraps where the facts are too long for their row, whose edge cuts off what passes it", () => {
    const css = readFileSync(resolve("src/components/proposal/ProposalDocument.css"), "utf8").replace(/\r\n/gu, "\n");
    const rules = [...css.matchAll(/^ *(\.pd-facts[^{\n]*) \{([^}]*)\}/gmu)].map((rule) => ({ of: rule[1] ?? "", says: rule[2] ?? "" }));
    expect(rules.find((rule) => rule.of === ".pd-facts")?.says).toMatch(/overflow: hidden;/u);
    expect(rules.find((rule) => rule.of === ".pd-facts dd" && rule.says.includes("overflow-wrap: anywhere;"))).toBeDefined();
    expect(rules.filter((rule) => rule.says.includes("nowrap"))).toEqual([]);
    // Beside the longest occasion the guests keep a place of their own.
    expect(rules.find((rule) => rule.of === '.pd-facts[data-two-numbers="true"]')?.says).toMatch(/grid-template-columns: fit-content\(60%\) 1fr;/u);
  });
});

describe("a line of a contract's price", () => {
  it("says the number it is counted for, whichever that is, and none for one that is counted once", () => {
    const line = (description: string, quantity: number, unitAmountMinor: number) => ({ description, quantity, lineTotalMinor: quantity * unitAmountMinor });
    expect(contractLineWords(line("Wedding dinner", 1100, 6_500), "GBP")).toBe("Wedding dinner × 1,100: £71,500.00");
    expect(contractLineWords(line("Children's menu", 26, 2_250), "GBP")).toBe("Children's menu × 26: £585.00");
    expect(contractLineWords(line("Grand Hall hire", 1, 240_000), "GBP")).toBe("Grand Hall hire: £2,400.00");
  });
});
