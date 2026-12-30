import { describe, expect, it } from "vitest";
import { PlanPaperSchema } from "../plan-paper.js";

const inBase64 = (text: string): string => Buffer.from(text, "latin1").toString("base64");
const PAPER = { name: "Grand Hall plan.pdf", pdf: inBase64("%PDF-1.3\n%%EOF\n"), revision: 12, savedAt: "2026-12-24T14:02:00.000Z", timezone: "Europe/London" };

describe("a plan on paper", () => {
  it("is a named PDF of one version of the plan", () => {
    expect(PlanPaperSchema.parse(PAPER)).toEqual(PAPER);
    expect(PlanPaperSchema.parse({ ...PAPER, from: "a later release" })).toEqual(PAPER);
  });

  it.each([
    ["a file that is no PDF", { pdf: inBase64("<!doctype html>") }],
    ["what is not base64", { pdf: "JVBERi0 and more" }],
    ["an empty file", { pdf: "" }],
    ["no name", { name: "" }],
    ["no version", { revision: null }],
    ["no time", { savedAt: "at noon" }],
    ["no clock", { timezone: undefined }],
  ])("is not %s", (_what, more) => {
    expect(PlanPaperSchema.safeParse({ ...PAPER, ...more }).success).toBe(false);
  });
});
