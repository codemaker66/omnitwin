import { afterEach, describe, expect, it, vi } from "vitest";
import type { HallkeeperSheetV2 } from "@omnitwin/types";
import { generateSheetPdfV2 } from "../services/hallkeeper-pdf-v2.js";
import { buildSheetPaperCheck } from "../services/sheet-paper-check.js";
import { emptyDraftSheet, weddingSheet } from "./fixtures/hallkeeper-sheet-fixtures.js";
import { pdfText } from "./helpers/pdf-text.js";

// ---------------------------------------------------------------------------
// What a printed sheet's QR code carries, read from what the encoder is asked
// to encode: the only text a printed code can hold.
//
// A sheet's own address (`webViewUrl`) names its layout by the layout's id,
// and a visitor's plan is read and saved over by whoever holds that id
// (routes/public-configs.ts). So no code on paper may carry it: the browser
// print's matrix and the PDF's code both encode the paper check's link, and a
// sheet served without a paper check (its code could not be encoded) prints
// no code at all, even when the encoder works again a moment later.
// ---------------------------------------------------------------------------

const encoder = vi.hoisted(() => ({ asked: [] as string[], failures: 0 }));

vi.mock("qrcode", async (importOriginal) => {
  const actual = await importOriginal<typeof import("qrcode")>();
  const create: typeof actual.create = (text, options) => {
    encoder.asked.push(typeof text === "string" ? text : JSON.stringify(text));
    if (encoder.failures > 0) {
      encoder.failures -= 1;
      throw new Error("TEST ONLY: the encoder failed");
    }
    return actual.create(text, options);
  };
  return { ...actual, create, default: { ...actual, create } };
});

afterEach(() => {
  encoder.asked.length = 0;
  encoder.failures = 0;
});

/** The module rows the real encoder makes for a text, as the served sheet carries them. */
async function rowsOf(text: string): Promise<string[]> {
  const actual = await vi.importActual<typeof import("qrcode")>("qrcode");
  const { modules } = actual.create(text, { errorCorrectionLevel: "M" });
  return Array.from({ length: modules.size }, (_, row) =>
    Array.from({ length: modules.size }, (__, col) => (modules.get(row, col) === 1 ? "1" : "0")).join(""));
}

describe("what a printed sheet's code carries", () => {
  it.each<[string, () => HallkeeperSheetV2]>([
    ["a draft", emptyDraftSheet],
    ["an approved copy", weddingSheet],
  ])("prints no code and no words about one on %s whose paper check could not be encoded, though the encoder works again", async (_, make) => {
    const sheet = make();
    expect(sheet.webViewUrl).toContain(sheet.config.id);

    // The first encoding fails, so the routes serve the sheet without a paper check.
    encoder.failures = 1;
    const issue = sheet.approval === null ? null : { snapshotId: "7a2b3c4d-5e6f-4a1b-9c2d-3e4f5a6b7c8d", version: sheet.approval.version, sourceHash: "ab".repeat(32) };
    expect(await buildSheetPaperCheck("https://venviewer.com", sheet.config.id, issue)).toBeNull();
    encoder.asked.length = 0;

    const text = pdfText(await generateSheetPdfV2(sheet));
    // Nothing was encoded for the paper, so nothing on it carries the layout's id.
    expect(encoder.asked).toEqual([]);
    expect(text).not.toContain("Scan to");
    expect(text).not.toContain(sheet.config.id);

    // The encoder answers again: had the PDF asked, its code would have printed the id.
    expect(await buildSheetPaperCheck("https://venviewer.com", sheet.config.id, issue)).not.toBeNull();
  });

  it("encodes only the check link on a draft: the browser's matrix and the PDF's code name the layout by its handle", async () => {
    const sheet = emptyDraftSheet();
    const check = await buildSheetPaperCheck("https://venviewer.com", sheet.config.id, null);
    if (check === null) throw new Error("The paper check could not be encoded");
    expect(check.url).not.toContain(sheet.config.id);
    // The browser print draws these rows: they are the check link's, exactly.
    expect(check.qr.rows).toEqual(await rowsOf(check.url));

    encoder.asked.length = 0;
    const text = pdfText(await generateSheetPdfV2({ ...sheet, paperCheck: check }));
    // The PDF's code is the same link with the minute the copy was printed, and nothing else.
    expect(encoder.asked).toHaveLength(1);
    expect(encoder.asked[0]?.startsWith(`${check.url}&p=`)).toBe(true);
    expect(encoder.asked.join(" ")).not.toContain(sheet.config.id);
    expect(text).toContain("Scan to check this layout is current.");
  });
});
