import { describe, expect, it } from "vitest";
import {
  TABLE_SERVICE_PARTS,
  TABLE_SETTING_TOKENS,
  TableSettingTokenSchema,
  isTableSettingToken,
} from "../plan-table-service.js";

describe("what a table is laid with", () => {
  it("has 65 words: dinner, and a service for every choice of the six parts", () => {
    expect(TABLE_SETTING_TOKENS).toHaveLength(65);
    expect(new Set(TABLE_SETTING_TOKENS).size).toBe(65);
    expect(TABLE_SETTING_TOKENS[0]).toBe("dinner");
    expect(TABLE_SETTING_TOKENS.slice(1)).toEqual(Array.from({ length: 64 }, (_, n) => `service-${String(n)}`));
  });

  it("gives each part a value of its own, so that a service's number says exactly which parts are laid", () => {
    expect(TABLE_SERVICE_PARTS).toEqual({ plates: 1, cutlery: 2, glasses: 4, napkins: 8, flowers: 16, candles: 32 });
    const everything = Object.values(TABLE_SERVICE_PARTS).reduce((sum, value) => sum + value, 0);
    expect(TABLE_SETTING_TOKENS.at(-1)).toBe(`service-${String(everything)}`);
  });

  it("knows its words and no near miss", () => {
    for (const token of TABLE_SETTING_TOKENS) {
      expect(isTableSettingToken(token)).toBe(true);
      expect(TableSettingTokenSchema.parse(token)).toBe(token);
    }
    for (const other of ["service-64", "service-05", "service--1", "service-1.5", "service-", "Dinner", "dinner ", "", 5, null, undefined, {}, ["dinner"]]) {
      expect(isTableSettingToken(other), JSON.stringify(other)).toBe(false);
      expect(TableSettingTokenSchema.safeParse(other).success, JSON.stringify(other)).toBe(false);
    }
  });
});
