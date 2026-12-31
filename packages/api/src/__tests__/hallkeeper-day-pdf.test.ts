import { beforeEach, describe, expect, it, vi } from "vitest";
import PDFDocument from "pdfkit";
import { __resetMetricsForTests, renderMetrics } from "../observability/metrics.js";
import { generateDayPdf } from "../services/hallkeeper-day-pdf.js";
import { sheetsInOrder, type HallkeeperDay } from "../services/hallkeeper-day-facts.js";
import { drawSheet, generateSheetPdfV2 } from "../services/hallkeeper-pdf-v2.js";
import { dayCoverFooters, drawDayCover } from "../services/sheet-pdf/day-cover.js";
import { PAGE_OPTIONS } from "../services/sheet-pdf/flow.js";
import { SHEET_FACES, registerSheetFonts } from "../services/sheet-pdf/fonts.js";
import { spacesAsPrinted } from "../services/sheet-pdf/style.js";
import { STUDY_BOARD_TITLE, STUDY_DATE, STUDY_PRINTED_AT, STUDY_WEDDING_TITLE, bst, copyOf, crowdedDay, dayOf, emptyDay, instructionsOf, room, studyDay, useOf } from "./fixtures/hallkeeper-day-fixtures.js";
import { dressedDinnerSheet, weddingSheet } from "./fixtures/hallkeeper-sheet-fixtures.js";
import { pdfPages, plainSpaces, type PdfLine } from "./helpers/pdf-text.js";
import { footers } from "./helpers/sheet-paper-reading.js";

// ---------------------------------------------------------------------------
// The day's PDF (T-696 F): the venue day's cover, then every event's sheet in
// the day's order, in one document, each sheet exactly as its own PDF prints
// it. Read back from the PDF's own runs (helpers/pdf-text.ts) and its outline.
// ---------------------------------------------------------------------------

// The composer's drawSheet and drawDayCover, counted; each draws exactly as it always does.
vi.mock("../services/hallkeeper-pdf-v2.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/hallkeeper-pdf-v2.js")>();
  return { ...actual, drawSheet: vi.fn(actual.drawSheet) };
});
vi.mock("../services/sheet-pdf/day-cover.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/sheet-pdf/day-cover.js")>();
  return { ...actual, drawDayCover: vi.fn(actual.drawDayCover) };
});
const { drawDayCover: realDrawDayCover } = await vi.importActual<typeof import("../services/sheet-pdf/day-cover.js")>("../services/sheet-pdf/day-cover.js");
const { drawSheet: realDrawSheet } = await vi.importActual<typeof import("../services/hallkeeper-pdf-v2.js")>("../services/hallkeeper-pdf-v2.js");
const drawn = vi.mocked(drawSheet);
const coverDrawn = vi.mocked(drawDayCover);

const COVER_FOOTER = "Each event's own sheet follows";

const textOf = (lines: readonly PdfLine[]): string => lines.map((line) => plainSpaces(line.text)).join(" ").replace(/\s+/gu, " ");
/** Font names without pdfkit's six-letter subset tag. */
const plain = (pages: readonly PdfLine[][]) => pages.map((page) => page.map(({ font, ...line }) => ({ ...line, font: font.replace(/^[A-Z]{6}\+/u, "") })));

/** The cover's pages: those that lead the document with the cover's own footer. */
function coverPages(pdf: Buffer): number {
  const feet = footers(pdf);
  const firstSheetPage = feet.findIndex((foot) => !foot.includes(COVER_FOOTER));
  return firstSheetPage === -1 ? feet.length : firstSheetPage;
}

/** The day's cover drawn alone from its printed words, as the cover's own tests draw it. */
async function coverAlone(day: HallkeeperDay): Promise<Buffer> {
  const printed = spacesAsPrinted(day);
  const doc = new PDFDocument({ ...PAGE_OPTIONS, bufferPages: true });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk: Buffer) => { chunks.push(chunk); });
    doc.on("end", () => { resolve(Buffer.concat(chunks)); });
    doc.on("error", reject);
  });
  registerSheetFonts(doc);
  const { firstPage, lastPage } = await drawDayCover(doc, printed);
  dayCoverFooters(doc, printed, firstPage, lastPage, sheetsInOrder(printed).length > 0);
  doc.end();
  return done;
}

const DAYS = { study: studyDay, crowded: crowdedDay } as const;
const rendered = new Map<keyof typeof DAYS, Promise<Buffer>>();
/** Each fixture day's PDF, rendered once for the tests that only read it. */
function dayPdf(name: keyof typeof DAYS): Promise<Buffer> {
  let pdf = rendered.get(name);
  if (pdf === undefined) {
    pdf = generateDayPdf(DAYS[name]());
    rendered.set(name, pdf);
  }
  return pdf;
}

/** A PDF literal string as pdfkit writes it: backslash escapes, and UTF-16BE behind a byte-order mark when it is not ASCII. */
function literal(raw: string): string {
  const escapes: Readonly<Record<string, string>> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" };
  let bytes = "";
  for (let at = 0; at < raw.length; at++) {
    const char = raw.charAt(at);
    if (char !== "\\") { bytes += char; continue; }
    at += 1;
    const escaped = raw.charAt(at);
    bytes += escapes[escaped] ?? escaped; // \( \) and \\ stand for themselves
  }
  if (!bytes.startsWith("þÿ")) return bytes;
  const units = Buffer.from(bytes.slice(2), "latin1");
  units.swap16();
  return units.toString("utf16le");
}

/** The outline's entries in order: each title and the index of the page it opens. */
function bookmarks(pdf: Buffer): { readonly title: string; readonly page: number }[] {
  const raw = pdf.toString("latin1");
  const kids = /\/Type \/Pages\n\/Count \d+\n\/Kids \[([^\]]*)\]/u.exec(raw)?.[1] ?? "";
  const pages = [...kids.matchAll(/(\d+) 0 R/gu)].map((match) => match[1]);
  return [...raw.matchAll(/\/Dest \[(\d+) 0 R \/Fit\]\n\/Parent \d+ 0 R\n\/Title \(((?:\\[\s\S]|[^\\)])*)\)/gu)]
    .map((match) => ({ title: literal(match[2] ?? ""), page: pages.indexOf(match[1]) }));
}

/** The document's info title (pdfkit writes it as an object of its own). */
function infoTitle(pdf: Buffer): string {
  const raw = pdf.toString("latin1");
  const id = /\/Title (\d+) 0 R/u.exec(raw)?.[1] ?? "none";
  const body = new RegExp(`\\n${id} 0 obj\\n\\(((?:\\\\[\\s\\S]|[^\\\\)])*)\\)\\nendobj`, "u").exec(raw)?.[1];
  return literal(body ?? "");
}

/** How many day renders the metrics counted with this status. */
function counted(status: string): number {
  const line = renderMetrics().split("\n").find((candidate) => candidate.startsWith("hallkeeper_day_pdf_render_total{") && candidate.includes(`status="${status}"`));
  return line === undefined ? 0 : Number(line.slice(line.lastIndexOf(" ") + 1));
}

/** How many of those renders took this many seconds or fewer. */
function timedWithin(seconds: number): number {
  const line = renderMetrics().split("\n").find((candidate) => candidate.startsWith(`hallkeeper_day_pdf_render_duration_seconds_bucket{le="${String(seconds)}"}`));
  return line === undefined ? -1 : Number(line.slice(line.lastIndexOf(" ") + 1));
}

/** How many day renders the duration histogram observed. */
function timed(): number {
  const line = renderMetrics().split("\n").find((candidate) => candidate.startsWith("hallkeeper_day_pdf_render_duration_seconds_count"));
  return line === undefined ? 0 : Number(line.slice(line.lastIndexOf(" ") + 1));
}

/** Pasted words: every plain space a no-break space, as a planner's paste from another program carries them. */
const pasted = (words: string): string => words.replaceAll(" ", "\u00a0");

/** One wedding whose title, and whose sheet's own words, were pasted. */
function pastedDay(): HallkeeperDay {
  const sheet = copyOf(weddingSheet(), 2);
  sheet.instructions = { ...instructionsOf(sheet), specialInstructions: pasted("Candles lit at 18:00. Keep the aisle clear.") };
  return dayOf(STUDY_DATE, STUDY_PRINTED_AT, [useOf({
    booking: 2, event: 2, room: room("grand-hall"), title: pasted(STUDY_WEDDING_TITLE), startsAt: bst(14, 30), endsAt: bst(0, 30, 1), printed: [sheet],
  })]);
}

beforeEach(() => {
  drawn.mockClear();
  coverDrawn.mockClear();
});

describe("the day's PDF: the cover, then each event's sheet", () => {
  it.each(["study", "crowded"] as const)("follows the cover with each sheet exactly as its own PDF prints it, in time order (%s day)", async (name) => {
    const day = DAYS[name]();
    const pdf = await dayPdf(name);
    const pages = pdfPages(pdf);
    const cover = pdfPages(await coverAlone(day));
    expect(coverPages(pdf)).toBe(cover.length);
    expect(plain(pages.slice(0, cover.length))).toEqual(plain(cover));
    const sheets = sheetsInOrder(day);
    const starts = sheets.map(({ use }) => Date.parse(use.booking.startsAt));
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    let page = cover.length;
    for (const { sheet } of sheets) {
      const own = pdfPages(await generateSheetPdfV2(sheet));
      expect(plain(pages.slice(page, page + own.length))).toEqual(plain(own));
      page += own.length;
    }
    expect(page).toBe(pages.length);
  }, 60_000);

  it("numbers each sheet's pages by itself and keeps the cover's own footer", async () => {
    const study = footers(await dayPdf("study"));
    expect(study[0]).toContain("The day at Trades Hall Glasgow · Sat 24 Oct");
    expect(study[0]).toContain(COVER_FOOTER);
    expect(study[0]).not.toMatch(/Page \d/u);
    expect(study.slice(1).map((foot) => /Page \d+ of \d+/u.exec(foot)?.[0])).toEqual(["Page 1 of 2", "Page 2 of 2", "Page 1 of 3", "Page 2 of 3", "Page 3 of 3"]);

    // A cover of several pages numbers its own; each sheet after it starts again at page 1.
    const crowdedPdf = await dayPdf("crowded");
    const crowded = footers(crowdedPdf);
    const cover = coverPages(crowdedPdf);
    expect(cover).toBeGreaterThan(1);
    expect(crowded.slice(0, cover).map((foot) => /Cover \d+ of \d+/u.exec(foot)?.[0])).toEqual(Array.from({ length: cover }, (_, index) => `Cover ${String(index + 1)} of ${String(cover)}`));
    expect(crowded.slice(0, cover).filter((foot) => /Page \d/u.test(foot))).toEqual([]);
    const numbers = crowded.slice(cover).map((foot) => /Page (\d+) of (\d+)/u.exec(foot));
    let at = 0;
    let sheets = 0;
    while (at < numbers.length) {
      const total = Number(numbers[at]?.[2]);
      expect(total).toBeGreaterThan(0);
      for (let page = 1; page <= total; page++) expect(numbers[at + page - 1]?.slice(1, 3)).toEqual([String(page), String(total)]);
      at += total;
      sheets += 1;
    }
    expect(sheets).toBe(sheetsInOrder(crowdedDay()).length);
  }, 30_000);

  it("stamps the cover and every sheet with one printed minute", async () => {
    const pdf = await dayPdf("study");
    const pages = pdfPages(pdf).map(textOf);
    const cover = coverPages(pdf);
    expect(pages[0]).toContain("Printed 24 Oct 07:42");
    const sheetFeet = footers(pdf).slice(cover);
    expect(sheetFeet).toHaveLength(5);
    for (const foot of sheetFeet) expect(foot).toContain("printed 24 Oct 07:42");
    const minutes = new Set(pages.flatMap((text) => [...text.matchAll(/[Pp]rinted (\d{1,2} [A-Z][a-z]{2} \d{2}:\d{2})/gu)].map((match) => match[1])));
    expect([...minutes]).toEqual(["24 Oct 07:42"]);
  });

  it("embeds each face once for the whole day", async () => {
    const pdf = await dayPdf("crowded");
    const fontFiles = pdf.toString("latin1").match(/\/FontFile2 /gu)?.length ?? 0;
    expect(fontFiles).toBeGreaterThan(0);
    expect(fontFiles).toBeLessThanOrEqual(SHEET_FACES.length);
    // Each embedded copy of a face carries its own subset tag ("ABCDEF+Inter…"), so one face embedded twice would show two names.
    const embedded = new Set(pdfPages(pdf).flat().map((line) => line.font));
    const faces = new Set([...embedded].map((name) => name.replace(/^[A-Z]{6}\+/u, "")));
    expect(embedded.size).toBe(faces.size);
    expect(embedded.size).toBe(fontFiles);
  }, 30_000);

  it("bookmarks the cover and each sheet", async () => {
    const pdf = await dayPdf("study");
    const raw = pdf.toString("latin1");
    expect(raw).toContain("/Outlines ");
    expect(raw).toContain("/PageMode /UseOutlines");
    expect(raw.match(/\/Dest \[\d+ 0 R \/Fit\]/gu)).toHaveLength(1 + sheetsInOrder(studyDay()).length);
    const cover = coverPages(pdf);
    expect(bookmarks(pdf)).toEqual([
      { title: "Cover", page: 0 },
      { title: `09:00 Robert Adam Room · ${STUDY_BOARD_TITLE}`, page: cover },
      { title: `14:30 Grand Hall · ${STUDY_WEDDING_TITLE}`, page: cover + 2 },
    ]);

    const crowded = await dayPdf("crowded");
    expect(crowded.toString("latin1").match(/\/Dest \[\d+ 0 R \/Fit\]/gu)).toHaveLength(1 + sheetsInOrder(crowdedDay()).length);
  }, 30_000);

  it("names the layout in each bookmark of a booking that prints more than one sheet", async () => {
    const day = dayOf(STUDY_DATE, STUDY_PRINTED_AT, [useOf({
      booking: 2, event: 2, room: room("grand-hall"), title: STUDY_WEDDING_TITLE, startsAt: bst(14, 30), endsAt: bst(0, 30, 1),
      printed: [copyOf(weddingSheet(), 2, "Round tables"), copyOf(weddingSheet(), 3, "Long tables")],
    })]);
    expect(bookmarks(await generateDayPdf(day)).map((bookmark) => bookmark.title)).toEqual([
      "Cover",
      `14:30 Grand Hall · ${STUDY_WEDDING_TITLE} · Long tables`,
      `14:30 Grand Hall · ${STUDY_WEDDING_TITLE} · Round tables`,
    ]);
  }, 30_000);

  it("prints pasted spaces as plain ones, in the sheet as its own PDF does and in its bookmark", async () => {
    const day = pastedDay();
    const [printed] = sheetsInOrder(day);
    if (printed === undefined) throw new Error("the pasted day has a sheet");
    expect(printed.use.booking.title).not.toBe(STUDY_WEDDING_TITLE);
    const pdf = await generateDayPdf(day);
    const cover = coverPages(pdf);
    // The sheet's own runs, not evened out: a pasted space left in would be its own glyph.
    expect(plain(pdfPages(pdf).slice(cover))).toEqual(plain(pdfPages(await generateSheetPdfV2(printed.sheet))));
    expect(bookmarks(pdf).map((bookmark) => bookmark.title)).toEqual(["Cover", `14:30 Grand Hall · ${STUDY_WEDDING_TITLE}`]);
  }, 30_000);

  it("says what the tables are dressed with, in the sheet as its own PDF does", async () => {
    const sheet = copyOf(dressedDinnerSheet(), 3);
    const pages = pdfPages(await generateDayPdf(dayOf(STUDY_DATE, STUDY_PRINTED_AT, [useOf({
      booking: 3, event: 3, room: room("grand-hall"), title: "Dressed dinner", startsAt: bst(14, 30), endsAt: bst(0, 30, 1), printed: [sheet],
    })])));
    expect(textOf(pages.flat())).toContain("White linen (Tables 1–5) · Black linen (Table 6) · Dinner place setting · Chairs: Chiavari gold");
  });

  it("prints the cover alone for a day with nothing booked, and says that no sheets follow", async () => {
    const pdf = await generateDayPdf(emptyDay());
    expect(drawn).not.toHaveBeenCalled();
    const feet = footers(pdf);
    expect(feet).toHaveLength(1);
    expect(feet[0]).toContain("No event sheets follow");
    expect(feet[0]).not.toContain(COVER_FOOTER);
    expect(bookmarks(pdf)).toEqual([{ title: "Cover", page: 0 }]);
    expect(textOf(pdfPages(pdf)[0] ?? [])).toContain("Nothing booked on the Diary for this day");
  });

  it("titles the document with its venue and its day", async () => {
    const pdf = await dayPdf("study");
    expect(infoTitle(pdf)).toBe("The day at Trades Hall Glasgow — Saturday 24 October 2026");
    expect(pdf.toString("latin1")).toContain("/DisplayDocTitle true");
  });
});

describe("the day's PDF stops when asked", () => {
  it("stops at an aborted request without drawing further sheets", async () => {
    __resetMetricsForTests();
    const closed = AbortSignal.abort();
    await expect(generateDayPdf(studyDay(), { signal: closed })).rejects.toBe(closed.reason);
    expect(closed.reason).toMatchObject({ name: "AbortError" });
    expect(coverDrawn).not.toHaveBeenCalled(); // closed before it began: not even the cover
    expect(drawn).not.toHaveBeenCalled();
    expect(counted("aborted")).toBe(1);

    // Closed while the first sheet is drawn: the second is never drawn.
    const controller = new AbortController();
    drawn.mockImplementationOnce((doc, sheet, marks) => {
      realDrawSheet(doc, sheet, marks);
      controller.abort();
    });
    const stopped = await generateDayPdf(studyDay(), { signal: controller.signal }).catch((err: unknown) => err);
    expect(stopped).toBe(controller.signal.reason); // read once aborted: the reason exists only then
    expect(stopped).toMatchObject({ name: "AbortError" });
    expect(coverDrawn).toHaveBeenCalledTimes(1);
    expect(drawn).toHaveBeenCalledTimes(1);
    expect(counted("aborted")).toBe(2);
    expect(counted("ok")).toBe(0);
    expect(timed()).toBe(0);
  });

  it("stops at its deadline with the signal's TimeoutError and counts it", async () => {
    __resetMetricsForTests();
    const deadline = new DOMException("deadline", "TimeoutError");
    await expect(generateDayPdf(studyDay(), { signal: AbortSignal.abort(deadline) })).rejects.toBe(deadline);
    expect(counted("timeout")).toBe(1);
    expect(coverDrawn).not.toHaveBeenCalled();
    expect(drawn).not.toHaveBeenCalled();

    // The deadline passes while the first sheet is drawn: the PDF never completes.
    const controller = new AbortController();
    drawn.mockImplementationOnce((doc, sheet, marks) => {
      realDrawSheet(doc, sheet, marks);
      controller.abort(deadline);
    });
    await expect(generateDayPdf(studyDay(), { signal: controller.signal })).rejects.toBe(deadline);
    expect(coverDrawn).toHaveBeenCalledTimes(1);
    expect(drawn).toHaveBeenCalledTimes(1);
    expect(counted("timeout")).toBe(2);
    expect(counted("aborted")).toBe(0);
    expect(counted("ok")).toBe(0);
    expect(timed()).toBe(0);
  });

  it("sees a deadline whose timer came due while a sheet was drawn, before it starts the next", async () => {
    __resetMetricsForTests();
    const deadline = new DOMException("deadline", "TimeoutError");
    const controller = new AbortController();
    // The timer is due long before the sheet is done, but only the event loop can fire it.
    drawn.mockImplementationOnce((doc, sheet, marks) => {
      setTimeout(() => { controller.abort(deadline); }, 0);
      realDrawSheet(doc, sheet, marks);
    });
    await expect(generateDayPdf(studyDay(), { signal: controller.signal })).rejects.toBe(deadline);
    expect(drawn).toHaveBeenCalledTimes(1);
    expect(counted("timeout")).toBe(1);
  });

  it("stops inside the cover, before any sheet", async () => {
    __resetMetricsForTests();
    const controller = new AbortController();
    // Due while the cover is being drawn: a crowded day's cover takes many turns of the event loop.
    coverDrawn.mockImplementationOnce((doc, day, pause) => {
      setTimeout(() => { controller.abort(); }, 0);
      return realDrawDayCover(doc, day, pause);
    });
    const covered = vi.fn();
    const stopped = await generateDayPdf(crowdedDay(), { signal: controller.signal }).catch((err: unknown) => err);
    await coverDrawn.mock.results[0]?.value.then(covered, () => undefined);
    expect(stopped).toBe(controller.signal.reason);
    expect(covered).not.toHaveBeenCalled(); // the cover itself never finished
    expect(drawn).not.toHaveBeenCalled();
    expect(counted("aborted")).toBe(1);
  });

  it("lets the server answer others while a busy day's cover is drawn", async () => {
    let turns = 0;
    let watching = true;
    const watch = (): void => { turns += 1; if (watching) setImmediate(watch); };
    setImmediate(watch);
    await coverAlone(crowdedDay());
    watching = false;
    expect(turns).toBeGreaterThan(50);
  });

  it("draws one day at a time in the order asked, so that the first asker is never held up by the next", async () => {
    const done: string[] = [];
    const stopped = new AbortController();
    const first = generateDayPdf(crowdedDay()).then(() => { done.push("first"); });
    const second = generateDayPdf(studyDay(), { signal: stopped.signal }).then(() => { done.push("second"); });
    const third = generateDayPdf(emptyDay()).then(() => { done.push("third"); });
    // One who leaves while waiting is let go at once, and lets nobody in early.
    setTimeout(() => { stopped.abort(); }, 0);
    expect(await second.catch((err: unknown) => err)).toBe(stopped.signal.reason); // read once aborted: the reason exists only then
    expect(done).toEqual([]);
    expect(coverDrawn).toHaveBeenCalledTimes(1);
    await Promise.all([first, third]);
    expect(done).toEqual(["first", "third"]);
    // A day that could not be drawn does not hold up the one after it.
    drawn.mockImplementationOnce(() => { throw new Error("the sheet could not be drawn"); });
    const failing = generateDayPdf(studyDay());
    const after = generateDayPdf(emptyDay());
    await expect(failing).rejects.toThrow("could not be drawn");
    expect((await after).length).toBeGreaterThan(0);
  });

  it("counts a render that fails as an error and rejects with its cause", async () => {
    __resetMetricsForTests();
    const cause = new Error("the sheet could not be drawn");
    drawn.mockImplementationOnce(() => { throw cause; });
    await expect(generateDayPdf(studyDay())).rejects.toBe(cause);
    expect(counted("error")).toBe(1);
    expect(counted("ok")).toBe(0);
  });

  it("counts a finished render and times it", async () => {
    __resetMetricsForTests();
    await generateDayPdf(studyDay());
    expect(counted("ok")).toBe(1);
    expect(timed()).toBe(1);
    expect(timedWithin(30)).toBe(1); // timed up to the route's 30 s deadline, not lumped together past 10 s
    expect(timedWithin(15)).toBe(1);
    expect(drawn).toHaveBeenCalledTimes(sheetsInOrder(studyDay()).length);
  });
});
