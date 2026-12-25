import { describe, expect, it } from "vitest";
import PDFDocument from "pdfkit";
import type { EventInstructions, HallkeeperSheetV2 } from "@omnitwin/types";
import { drawSheet, generateSheetPdfV2, sheetMarks } from "../services/hallkeeper-pdf-v2.js";
import { Flow, PAGE_OPTIONS } from "../services/sheet-pdf/flow.js";
import { registerSheetFonts } from "../services/sheet-pdf/fonts.js";
import { TYPE, drawLine } from "../services/sheet-pdf/style.js";
import { buildSheetPaperCheck } from "../services/sheet-paper-check.js";
import { boardMeetingSheet, emptyDraftSheet, longTextSheet, weddingSheet } from "./fixtures/hallkeeper-sheet-fixtures.js";
import { footers as printedFooters, printedQr } from "./helpers/sheet-paper-reading.js";
import { pdfPages, plainSpaces, type PdfLine } from "./helpers/pdf-text.js";

// ---------------------------------------------------------------------------
// The seam a day's PDF is built on: one sheet drawn into a document that
// already has pages prints exactly as that sheet's own PDF prints it. Its
// pages count from its own first page, so its footers say "Page 1 of 3" and
// page 1 still points to "page 2", wherever the sheet starts.
// ---------------------------------------------------------------------------

const textOf = (lines: readonly PdfLine[]): string => lines.map((line) => plainSpaces(line.text)).join(" ").replace(/\s+/gu, " ");

function weddingWith(change: (instructions: EventInstructions) => EventInstructions): HallkeeperSheetV2 {
  const base = weddingSheet();
  const instructions = base.instructions;
  if (instructions === null) throw new Error("the wedding has instructions");
  return { ...base, instructions: change(instructions) };
}

/** The wedding less the service door's 18:00 lock, with an issued paper check, so page 1 points to page 2. */
async function pointingToPage2(): Promise<HallkeeperSheetV2> {
  const sheet = weddingWith((instructions) => ({ ...instructions, doorSchedule: { entries: (instructions.doorSchedule?.entries ?? []).map((entry) =>
    entry.label === "Service door" ? { ...entry, events: entry.events.filter((event) => event.kind === "open") } : entry) } }));
  const paperCheck = await buildSheetPaperCheck("https://venviewer.com", sheet.config.id,
    { snapshotId: "7a2b3c4d-5e6f-4a1b-9c2d-3e4f5a6b7c8d", version: 3, sourceHash: "ab".repeat(32) });
  if (paperCheck === null) throw new Error("an issued sheet has a paper check");
  return { ...sheet, paperCheck };
}

/** The wedding with pasted planner spaces in its words and its allergy notes. */
function plannerSpaces(): HallkeeperSheetV2 {
  return weddingWith((instructions) => {
    const dietary = instructions.dietary;
    if (dietary === null) throw new Error("the wedding records its dietary needs");
    return {
      ...instructions,
      specialInstructions: "Candles lit at 18:00. Keep the aisle clear.",
      dietary: { ...dietary, otherAllergies: "Table 5: nut-free plates." },
    };
  });
}

/** A new document with one page drawn before the sheet, then the sheet from a fresh page. */
async function renderAfterOnePage(sheet: HallkeeperSheetV2): Promise<Buffer> {
  const marks = await sheetMarks(sheet, false);
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const doc = new PDFDocument({ ...PAGE_OPTIONS, bufferPages: true, lang: "en-GB" });
    doc.on("data", (chunk: Buffer) => { chunks.push(chunk); });
    doc.on("end", () => { resolve(Buffer.concat(chunks)); });
    doc.on("error", reject);
    registerSheetFonts(doc);
    drawLine(doc, TYPE.body, "A page before the sheet.", 40, 60);
    doc.addPage(PAGE_OPTIONS);
    drawSheet(doc, sheet, marks);
    doc.end();
  });
}

const FIXTURES = [
  ["wedding", () => Promise.resolve(weddingSheet())],
  ["board meeting", () => Promise.resolve(boardMeetingSheet())],
  ["empty draft", () => Promise.resolve(emptyDraftSheet())],
  ["long text", () => Promise.resolve(longTextSheet())],
  ["wedding that points to page 2", pointingToPage2],
  ["planner spaces", () => Promise.resolve(plannerSpaces())],
] as const;

/** Font names without pdfkit's six-letter subset tag. */
const plain = (pages: PdfLine[][]) => pages.map((page) => page.map(({ font, ...line }) => ({ ...line, font: font.replace(/^[A-Z]{6}\+/u, "") })));

describe("a sheet drawn anywhere in a document", () => {
  it("has a fixture whose page 1 points to page 2", async () => {
    expect(textOf(pdfPages(await generateSheetPdfV2(await pointingToPage2()))[0] ?? [])).toContain("On page 2, above the setup's steps.");
  });

  it.each(FIXTURES)("draws the %s sheet after another page exactly as its own PDF prints it", async (_name, make) => {
    const sheet = await make();
    const own = await generateSheetPdfV2(sheet);
    const after = await renderAfterOnePage(sheet);
    expect(plain(pdfPages(after).slice(1))).toEqual(plain(pdfPages(own)));
    expect(printedFooters(after).slice(1)).toEqual(printedFooters(own)); // "Page 1 of 3", never "Page 2 of 4"
    expect(printedQr(after)).toEqual(printedQr(own));
  });

  it("counts a flow's pages from the page it started on", () => {
    const doc = new PDFDocument({ ...PAGE_OPTIONS, bufferPages: true });
    doc.addPage(PAGE_OPTIONS);
    const flow = new Flow(doc);
    expect(flow.firstPage).toBe(1);
    expect(flow.pages).toBe(1);
    flow.newPage();
    expect(flow.firstPage).toBe(1);
    expect(flow.pages).toBe(2);
    doc.end();
  });
});
