import {
  describeSheetCopy,
  type HallkeeperSheetV2,
  venueWallClock,
  withPrintedAt,
} from "@omnitwin/types";
import { incrementCounter, observeHistogram } from "../observability/metrics.js";
import { brief, facts, footers, header, martynsLaw, setupPage, signOff, type CopyMarks } from "./sheet-pdf/blocks.js";
import { Flow, PAGE_OPTIONS } from "./sheet-pdf/flow.js";
import { registerSheetFonts } from "./sheet-pdf/fonts.js";
import { spacesAsPrinted } from "./sheet-pdf/style.js";

// ---------------------------------------------------------------------------
// The hallkeeper sheet, portrait A4: A, then D (Blake's choice of 6 November
// 2026; design: docs/superpowers/specs/2026-11-06-hallkeeper-sheet-a-d-f-design.md).
//
// Page 1 is the brief with the room: when the room must be ready and when the
// guests come in, then two columns. One holds the plan, who to call and the
// day in order; the other holds what to keep in view (care tables ringed on
// the plan) and what to bring from the store. The planner's words follow when
// page 1 has room. The setup to tick comes next: under the brief when it fits
// there whole, otherwise on its own page with a progress rail, the planner's
// words page 1 had no room for, and the steps beside a rail of what to keep in
// view. The sign-off and the Martyn's Law prompts close it. Every page says
// which copy it is.
//
// Rendered per signed-in request and never stored (routes/hallkeeper-sheet.ts):
// the sheet can carry allergy and access notes.
// ---------------------------------------------------------------------------

/**
 * `eventNotGoingAhead`: the event the sheet was opened for is cancelled or
 * lost, and the paper says so as the screen does. The route reads it and tells
 * the renderer beside the sheet, which does not hold it: the sheet can be a
 * frozen, approved copy. Left out, the paper says nothing of it.
 */
export async function generateSheetPdfV2(sheet: HallkeeperSheetV2, options: { readonly eventNotGoingAhead?: boolean } = {}): Promise<Buffer> {
  // Business-level metric: render count + duration histogram. Labels are
  // low-cardinality (approved / draft).
  const renderStart = process.hrtime.bigint();
  // The planner's words as they print: any run of spaces, pasted no-break and
  // narrow no-break spaces among them, one plain space. So the only ties on the
  // paper are the sheet's own (sheet-pdf/style.ts).
  const data = spacesAsPrinted(sheet);
  const approvalLabel = data.approval !== null ? "approved" : "draft";
  const eventNotGoingAhead = options.eventNotGoingAhead ?? false;

  const PDFDocument = (await import("pdfkit")).default;
  const qrTarget = sheetQrTarget(data);
  const marks: CopyMarks = {
    qr: qrTarget === null ? null : await qrModules(qrTarget.url),
    caption: qrTarget?.caption ?? "",
    copyLine: sheetCopyLine(data),
    eventNotGoingAhead,
  };

  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const fail = (err: unknown): void => {
      incrementCounter("hallkeeper_pdf_render_total", { status: "error", approval: approvalLabel });
      reject(err instanceof Error ? err : new Error(String(err)));
    };
    const doc = new PDFDocument({
      ...PAGE_OPTIONS,
      bufferPages: true, // footers are written once the page count is known
      lang: "en-GB",
      displayTitle: true,
      info: {
        Title: `Hallkeeper sheet — ${data.config.name}`,
        Author: "Venviewer",
        Subject: `${data.space.name} — ${data.venue.name}`,
      },
    });
    doc.on("data", (chunk: Buffer) => { chunks.push(chunk); });
    doc.on("end", () => {
      const durationSeconds = Number(process.hrtime.bigint() - renderStart) / 1_000_000_000;
      incrementCounter("hallkeeper_pdf_render_total", { status: "ok", approval: approvalLabel });
      observeHistogram("hallkeeper_pdf_render_duration_seconds", { approval: approvalLabel }, durationSeconds);
      resolve(Buffer.concat(chunks));
    });
    doc.on("error", fail);

    try {
      registerSheetFonts(doc);
      const flow = new Flow(doc);
      header(flow, data, marks);
      facts(flow, data, eventNotGoingAhead);
      const plannerNotesLeft = brief(flow, data);
      setupPage(flow, data, marks.copyLine, plannerNotesLeft, eventNotGoingAhead);
      signOff(flow);
      martynsLaw(flow, data);
      footers(doc, data, marks.copyLine);
      doc.end();
    } catch (err) {
      fail(err);
    }
  });
}

/** The QR's modules as rows of "0"/"1", or null when the encoder fails. */
async function qrModules(url: string): Promise<string[] | null> {
  try {
    const QRCode = await import("qrcode");
    const { modules } = QRCode.create(url, { errorCorrectionLevel: "M" });
    const rows: string[] = [];
    for (let row = 0; row < modules.size; row++) {
      let line = "";
      for (let col = 0; col < modules.size; col++) line += modules.get(row, col) === 1 ? "1" : "0";
      rows.push(line);
    }
    return rows;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Paper that knows its version (services/sheet-paper-check.ts)
// ---------------------------------------------------------------------------

/**
 * What the page-1 QR code opens, and the line that says so. A served sheet
 * carries a paper check: its QR leads to the no-sign-in page that answers
 * only whether this copy is current, and carries this copy's printed minute
 * so that page can repeat it when there is no signal. Without one (its code
 * could not be encoded) the sheet prints no code at all, as the browser print
 * does: the sheet's own address names the layout by its id, and a visitor's
 * plan is read and saved over by whoever holds that id.
 */
export function sheetQrTarget(data: HallkeeperSheetV2): { readonly url: string; readonly caption: string } | null {
  if (data.paperCheck === undefined) return null;
  const printed = venueWallClock(data.generatedAt, data.venue.timezone);
  return {
    url: printed === null ? data.paperCheck.url : withPrintedAt(data.paperCheck.url, printed),
    caption: "Scan to check this copy is current. No sign-in; the check shows nothing from this sheet.",
  };
}

/** The copy's version in words: "v7, issued 16 Oct 14:02, printed 17 Oct 06:02". */
export function sheetCopyLine(data: HallkeeperSheetV2): string {
  return describeSheetCopy({
    version: data.approval?.version ?? null,
    issuedAt: data.approval?.approvedAt ?? null,
    printedAt: data.generatedAt,
    timeZone: data.venue.timezone,
  });
}
