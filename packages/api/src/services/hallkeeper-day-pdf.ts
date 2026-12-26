import { setImmediate } from "node:timers/promises";
import { incrementCounter, observeHistogram } from "../observability/metrics.js";
import { sheetsInOrder, type DayUse, type HallkeeperDay } from "./hallkeeper-day-facts.js";
import { drawSheet, sheetMarks } from "./hallkeeper-pdf-v2.js";
import { clock, longDay } from "./sheet-pdf/blocks.js";
import { dayCoverFooters, drawDayCover } from "./sheet-pdf/day-cover.js";
import { PAGE_OPTIONS } from "./sheet-pdf/flow.js";
import { registerSheetFonts } from "./sheet-pdf/fonts.js";
import { spacesAsPrinted } from "./sheet-pdf/style.js";

// ---------------------------------------------------------------------------
// The venue day's PDF (T-696 F): the day's cover, then every event's own
// sheet in the day's order, in one document. Each sheet is drawn through the
// seam the per-event PDF uses (drawSheet from a fresh page), so it prints
// exactly as its own PDF does, its pages numbered by itself; the document
// embeds each face once. An outline opens the cover and each sheet.
//
// Drawing holds the server's one thread, so the composer pauses between the
// cover's pieces and before each sheet: others are answered, then its signal is
// read, and a closed request or the route's deadline stops it at most one
// sheet late, with nothing more drawn. One day is drawn at a time: drawn
// together, all would finish with the last and hold the thread for longer.
//
// Rendered per signed-in request and never stored: the sheets can carry
// allergy and access notes.
// ---------------------------------------------------------------------------

/** Where a render's time is counted: up to the route's 30-second deadline, which the shared buckets stop short of. */
const RENDER_BUCKETS_SECONDS = [0.5, 1, 2.5, 5, 7.5, 10, 15, 20, 25, 30];

export interface DayPdfOptions {
  /** A closed request (an `AbortError`) or the route's deadline (a `TimeoutError`). */
  readonly signal?: AbortSignal;
}

/** Settles once every day asked for so far has been drawn or has stopped. */
let everyoneBefore: Promise<void> = Promise.resolve();

/** Waits for this day's turn, or until `signal` stops it. The answer lets the next day in, once those before this one are through too. */
async function ownTurn(signal: AbortSignal | undefined): Promise<() => void> {
  const before = everyoneBefore;
  let leave = (): void => undefined;
  const left = new Promise<void>((resolve) => { leave = resolve; });
  everyoneBefore = before.then(() => left);
  if (signal === undefined) {
    await before;
  } else {
    await Promise.race([before, new Promise<void>((resolve) => { signal.addEventListener("abort", () => { resolve(); }, { once: true }); })]);
  }
  return leave;
}

export async function generateDayPdf(input: HallkeeperDay, options: DayPdfOptions = {}): Promise<Buffer> {
  // The planner's words as they print, as generateSheetPdfV2 reads a sheet's (sheet-pdf/style.ts).
  const day = spacesAsPrinted(input);
  const { signal } = options;
  let leave = (): void => undefined;
  try {
    // A request closed before its render starts pays for nothing, not even the cover.
    signal?.throwIfAborted();
    leave = await ownTurn(signal);
    signal?.throwIfAborted();
    const renderStart = process.hrtime.bigint();
    const pdf = await renderDay(day, signal);
    const durationSeconds = Number(process.hrtime.bigint() - renderStart) / 1_000_000_000;
    incrementCounter("hallkeeper_day_pdf_render_total", { status: "ok" });
    observeHistogram("hallkeeper_day_pdf_render_duration_seconds", {}, durationSeconds, RENDER_BUCKETS_SECONDS);
    return pdf;
  } catch (err) {
    incrementCounter("hallkeeper_day_pdf_render_total", { status: stopStatus(err, signal) });
    throw err;
  } finally {
    leave();
  }
}

/** The cover, then each sheet from a fresh page; the document ends only once every sheet is drawn. */
async function renderDay(day: HallkeeperDay, signal: AbortSignal | undefined): Promise<Buffer> {
  const PDFDocument = (await import("pdfkit")).default;
  const doc = new PDFDocument({
    ...PAGE_OPTIONS,
    bufferPages: true, // the cover and each sheet write their footers once their own pages are known
    lang: "en-GB",
    displayTitle: true,
    info: { Title: dayTitle(day), Author: "Venviewer" },
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk: Buffer) => { chunks.push(chunk); });
    doc.on("end", () => { resolve(Buffer.concat(chunks)); });
    doc.on("error", reject);
  });
  // An error the document raises while sheets are still being drawn is thrown where it is awaited, at the end.
  void done.catch(() => undefined);

  /** Others are answered first, then the signal is read, so a deadline whose timer came due meanwhile is seen. */
  const pause = async (): Promise<void> => {
    await setImmediate();
    signal?.throwIfAborted();
  };

  registerSheetFonts(doc);
  const sheets = sheetsInOrder(day);
  doc.outline.addItem("Cover");
  const cover = await drawDayCover(doc, day, pause);
  dayCoverFooters(doc, day, cover.firstPage, cover.lastPage, sheets.length > 0);
  for (const { use, sheet } of sheets) {
    await pause();
    doc.addPage(PAGE_OPTIONS);
    doc.outline.addItem(bookmarkOf(use, sheet.config.name, day.venue.timeZone));
    // An event that is not going ahead has no sheet in the day's PDF.
    drawSheet(doc, sheet, await sheetMarks(sheet, false));
  }
  doc.end();
  return done;
}

/** "14:30 Grand Hall · Mackenzie–Ross wedding breakfast", with the layout's name when the booking prints more than one sheet. */
function bookmarkOf({ booking, sheets }: DayUse, layoutName: string, timeZone: string): string {
  const event = `${clock(booking.startsAt, timeZone)} ${booking.room.name} · ${booking.title}`;
  return (sheets?.printed.length ?? 0) > 1 ? `${event} · ${layoutName}` : event;
}

/** "The day at Trades Hall Glasgow — Saturday 24 October 2026": the date the day's first instant falls on. */
function dayTitle(day: HallkeeperDay): string {
  return `The day at ${day.venue.name} — ${longDay(new Date(day.window.startMs).toISOString(), day.venue.timeZone)} ${day.date.slice(0, 4)}`;
}

/** How a render that did not finish is counted: stopped by its deadline, by a closed request, or failed. */
function stopStatus(err: unknown, signal: AbortSignal | undefined): "timeout" | "aborted" | "error" {
  if (signal?.aborted !== true || err !== signal.reason) return "error";
  return err instanceof DOMException && err.name === "TimeoutError" ? "timeout" : "aborted";
}
