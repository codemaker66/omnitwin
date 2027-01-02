import { describe, expect, it } from "vitest";
import PDFDocument from "pdfkit";
import { NO_TIME_TO_SET } from "@omnitwin/types";
import {
  boardOf,
  callLinesOf,
  cardsOf,
  careLinesOf,
  doorBarsOf,
  milestonesOf,
  sheetsInOrder,
  sortDayUses,
  NOTHING_BOOKED,
  type DayCard,
  type HallkeeperDay,
} from "../services/hallkeeper-day-facts.js";
import { BOARD_PLOT, dayCoverFooters, drawDayCover } from "../services/sheet-pdf/day-cover.js";
import { PAGE_OPTIONS } from "../services/sheet-pdf/flow.js";
import { registerSheetFonts } from "../services/sheet-pdf/fonts.js";
import { INK, PAGE, inkBox } from "../services/sheet-pdf/style.js";
import {
  STUDY_DATE,
  STUDY_PRINTED_AT,
  STUDY_WEDDING_TITLE,
  bst,
  copyOf,
  instructionsOf,
  LONG_TITLE,
  crowdedDay,
  dayOf,
  emptyDay,
  longTextDay,
  room,
  studyDay,
  useOf,
  withUnknowns,
} from "./fixtures/hallkeeper-day-fixtures.js";
import { weddingSheet } from "./fixtures/hallkeeper-sheet-fixtures.js";
import { pdfPageContents, pdfPages, pdfRules, pdfUprights, plainSpaces, type PdfLine } from "./helpers/pdf-text.js";
import { footers } from "./helpers/sheet-paper-reading.js";

// ---------------------------------------------------------------------------
// The day's cover (T-696 F), read back from the PDF's own runs and rules
// (helpers/pdf-text.ts): what a hallkeeper holding it can read, and where.
// ---------------------------------------------------------------------------

const X = PAGE.margin;
const W = PAGE.contentWidth;
/** The board's room column is 92 pt; everything right of it is the plot's. */
const LABEL_RIGHT = X + 92;
/** Two card columns, gutter 14 pt, each card padded 12 pt. */
const CARD_W = (W - 14) / 2;
const CARD_PAD = 12;
/** A baseline below this (PDF points from the foot) is under the content's bottom. */
const CONTENT_FLOOR = PAGE.height - PAGE.contentBottom;

async function cover(day: HallkeeperDay): Promise<Buffer> {
  const doc = new PDFDocument({ ...PAGE_OPTIONS, bufferPages: true });
  registerSheetFonts(doc);
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk: Buffer) => { chunks.push(chunk); });
    doc.on("end", () => { resolve(Buffer.concat(chunks)); });
    doc.on("error", reject);
  });
  const { firstPage, lastPage } = await drawDayCover(doc, day);
  dayCoverFooters(doc, day, firstPage, lastPage, sheetsInOrder(day).length > 0);
  doc.end();
  return done;
}

const textOf = (lines: readonly PdfLine[]): string => lines.map((line) => plainSpaces(line.text)).join(" ").replace(/\s+/gu, " ");
/** Footer runs sit on one baseline about 23 pt above the page's foot. */
const isFooter = (line: PdfLine): boolean => line.y > 18 && line.y < 30;
const pageText = (pdf: Buffer, index: number): string => textOf(pdfPages(pdf)[index] ?? []);
const allText = (pdf: Buffer): string => textOf(pdfPages(pdf).flat());
const runIs = (line: PdfLine, face: string, size: number): boolean =>
  new RegExp(`\\+(?:Inter|Newsreader)\\w*-${face}$`, "u").test(line.font) && Math.abs(line.size - size) < 0.01;
const where = (line: PdfLine): string => `"${plainSpaces(line.text).slice(0, 50)}" at ${line.x.toFixed(1)}–${line.x2.toFixed(1)}, ${line.y.toFixed(1)} up`;

/** The board's span on page 1, PDF points up: under the header's strong rule, above the board's own. */
function boardSpan(pdf: Buffer): { readonly top: number; readonly bottom: number } {
  const strong = (pdfRules(pdf)[0] ?? []).filter((rule) => rule.weight === 0.7 && rule.x2 - rule.x > W - 1).sort((a, b) => b.y - a.y);
  const [head, close] = strong;
  if (head === undefined || close === undefined) throw new Error("page 1 has no header rule and board rule");
  return { top: head.y, bottom: close.y };
}

function boardRuns(pdf: Buffer): PdfLine[] {
  const span = boardSpan(pdf);
  return (pdfPages(pdf)[0] ?? []).filter((line) => line.y < span.top && line.y > span.bottom);
}

/** Where an instant stands on the board's plot. */
function xOf(day: HallkeeperDay, ms: number): number {
  const { range } = boardOf(day);
  return BOARD_PLOT.left + ((ms - range.startMs) / (range.endMs - range.startMs)) * (BOARD_PLOT.right - BOARD_PLOT.left);
}

/** Until when an event has its room, on the venue's clock, its weekday first when that is past the cover's own day: "00:30" the next morning is "Sun 00:30". */
function untilOf(day: HallkeeperDay, card: DayCard): string {
  const ends = new Date(card.endsAt);
  const { timeZone } = day.venue;
  const time = ends.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone });
  return ends.toLocaleDateString("en-CA", { timeZone }) === day.date ? time : `${ends.toLocaleDateString("en-GB", { weekday: "short", timeZone })} ${time}`;
}

function expectAboveContentBottom(pdf: Buffer): void {
  for (const [index, page] of pdfPages(pdf).entries()) {
    for (const line of page.filter((candidate) => !isFooter(candidate))) {
      expect(line.y, `page ${String(index + 1)}: ${where(line)}`).toBeGreaterThan(CONTENT_FLOOR);
    }
  }
}

/** The words beside the hours that name a busy board's hatch: the one run in the room column that is no room. */
const isKey = (line: PdfLine): boolean => plainSpaces(line.text) === "Setting up" && line.x < LABEL_RIGHT;

const EVENTS_HEAD = "EVENTS TODAY, A LINE FOR EACH ROOM";
/** Page 1's filled rectangles: where each begins and ends across the page. */
function fills(pdf: Buffer): { readonly x: number; readonly x2: number; readonly height: number }[] {
  const number = String.raw`(-?[\d.]+)`;
  const filled = new RegExp(`${number} ${number} ${number} ${number} re\\n(?:/\\w+ cs\\n)?[\\d. ]+ scn\\nf\\n`, "gu");
  return [...(pdfPageContents(pdf)[0] ?? "").matchAll(filled)]
    .map((match) => ({ x: Number(match[1]), x2: Number(match[1]) + Number(match[3]), height: Number(match[4]) }));
}

/** The day with only its first `count` event bookings (in the day's order); its other uses kept. */
function withCards(day: HallkeeperDay, count: number): HallkeeperDay {
  const events = sortDayUses(day.uses).filter((use) => !use.continues && use.sheets !== null).slice(0, count);
  return { ...day, uses: day.uses.filter((use) => use.continues || use.sheets === null || events.includes(use)) };
}

/**
 * A 30-minute viewing back to back between two house blocks in the Saloon, on
 * a 20-hour board (a Grand Hall block from 06:00 to 02:00 sets its span).
 */
function shortViewingDay(): HallkeeperDay {
  const saloon = room("saloon");
  return dayOf(STUDY_DATE, STUDY_PRINTED_AT, [
    useOf({ booking: 90, event: null, room: room("grand-hall"), kind: "internal_block", title: "Deep clean", startsAt: bst(6), endsAt: bst(2, 0, 1) }),
    useOf({ booking: 91, event: null, room: saloon, kind: "internal_block", title: "Carpet repair", startsAt: bst(8), endsAt: bst(11) }),
    useOf({ booking: 92, event: null, room: saloon, kind: "viewing", title: "Show-round for a couple", startsAt: bst(11), endsAt: bst(11, 30) }),
    useOf({ booking: 93, event: null, room: saloon, kind: "internal_block", title: "Piano tuning", startsAt: bst(11, 30), endsAt: bst(15) }),
  ]);
}

/** How the cover sets its events: a card each (their "Ready by" overlines), rows under "Events today", or neither. */
function eventsForm(pdf: Buffer): "cards" | "rows" | "both" | "neither" {
  const text = allText(pdf);
  const cards = text.includes("READY BY");
  const rows = text.includes("EVENTS TODAY");
  return cards && rows ? "both" : cards ? "cards" : rows ? "rows" : "neither";
}

/** The events' rows: after "Events today" and its columns' heads and before "Keep in view today", the runs on each baseline, page by page. */
function eventRows(pdf: Buffer): string[][] {
  const runs = pdfPages(pdf).flatMap((page, index) => page.filter((line) => !isFooter(line)).map((line) => ({ line, page: index })));
  const start = runs.findIndex((run) => plainSpaces(run.line.text) === EVENTS_HEAD);
  const end = runs.findIndex((run) => plainSpaces(run.line.text) === "KEEP IN VIEW TODAY");
  const rows = new Map<string, string[]>();
  for (const { line, page } of runs.slice(start + 1, end < 0 ? undefined : end).filter((run) => !runIs(run.line, "SemiBold", 6.6))) {
    const key = `${String(page)}|${line.y.toFixed(1)}`;
    rows.set(key, [...(rows.get(key) ?? []), plainSpaces(line.text).trim()]);
  }
  return [...rows.values()];
}

/** The pages that hold any of the events' list, by its heading. */
const eventsPages = (pdf: Buffer): number[] => pdfPages(pdf).flatMap((page, index) => (page.some((line) => plainSpaces(line.text).startsWith("EVENTS TODAY")) ? [index] : []));

/** A day whose day-of contact gives a phone and neither name nor role. */
function withNamelessContact(day: HallkeeperDay): HallkeeperDay {
  return {
    ...day,
    uses: day.uses.map((use) => (use.sheets === null ? use : {
      ...use,
      sheets: {
        ...use.sheets,
        printed: use.sheets.printed.map((sheet) => {
          const contact = sheet.instructions?.dayOfContact ?? null;
          if (sheet.instructions === null || contact === null) return sheet;
          return { ...sheet, instructions: { ...sheet.instructions, dayOfContact: { ...contact, name: "", role: "" } } };
        }),
      },
    })),
  };
}

it("hatches the set-up a hire starts with, and begins its bar once the room is ready", async () => {
  const sheet = copyOf(weddingSheet(), 71);
  sheet.timing = { eventStart: bst(14, 30), setupBy: bst(9), bufferMinutes: 330 };
  const day = dayOf(STUDY_DATE, STUDY_PRINTED_AT, [useOf({
    booking: 71, event: 71, room: room("grand-hall"), title: STUDY_WEDDING_TITLE, startsAt: bst(9), endsAt: bst(0, 30, 1), printed: [sheet],
  })]);
  const pdf = await cover(day);
  const ready = xOf(day, Date.parse(bst(13, 30)));
  const end = xOf(day, Date.parse(bst(0, 30, 1)));
  const bars = fills(pdf).filter((fill) => Math.abs(fill.x2 - end) < 0.1);
  expect(bars.length).toBeGreaterThan(0);
  // One is the main door's, open to the same minute from 12:30; the hire's own starts at Ready by, not at 09:00.
  expect(bars.some((bar) => Math.abs(bar.x - ready) < 0.1)).toBe(true);
  expect(bars.some((bar) => Math.abs(bar.x - xOf(day, Date.parse(bst(9)))) < 0.1)).toBe(false);
  const words = boardRuns(pdf).map((line) => ({ ...line, text: plainSpaces(line.text) }));
  expect(words.find((line) => line.text === "Setting up from 09:00")?.x2).toBeLessThan(ready);
  expect(words.find((line) => line.text.startsWith(STUDY_WEDDING_TITLE))?.x).toBeGreaterThan(ready);
});

describe("the day's cover", () => {
  it("prints the study day's cover on one page: kicker, date, count line and printed time", async () => {
    const pdf = await cover(studyDay());
    expect(pdfPages(pdf)).toHaveLength(1);
    const text = pageText(pdf, 0);
    for (const words of ["THE DAY AT TRADES HALL GLASGOW", "Saturday 24 October", "2 events · 2 rooms · 130 guests", "Printed 24 Oct 07:42"]) expect(text).toContain(words);
    expect(footers(pdf)[0]).toContain("The day at Trades Hall Glasgow · Sat 24 Oct");
    expect(footers(pdf)[0]).toContain("Each event's own sheet follows");
    expect(footers(pdf)[0]).not.toContain("Cover 1 of");
  });

  it("draws one row per room in use in the venue's order, then Doors", async () => {
    const pdf = await cover(studyDay());
    const labels = boardRuns(pdf).filter((line) => line.x2 <= LABEL_RIGHT && runIs(line, "Regular", 10.5)).sort((a, b) => b.y - a.y);
    expect(labels.map((line) => plainSpaces(line.text))).toEqual(["Grand Hall", "Robert Adam Room", "Doors"]);
  });

  it("keeps every bar's label inside the plot and the page", async () => {
    for (const day of [studyDay(), crowdedDay(), withUnknowns()]) {
      const pdf = await cover(day);
      const plot = boardRuns(pdf).filter((line) => !runIs(line, "Regular", 10.5) && !isKey(line));
      expect(plot.length).toBeGreaterThan(0);
      for (const line of plot) {
        expect(line.x, where(line)).toBeGreaterThanOrEqual(LABEL_RIGHT - 0.5);
        expect(line.x2, where(line)).toBeLessThanOrEqual(X + W + 0.5);
      }
      // The bars' own words (Newsreader 8.6) stay between the plot's edges.
      const bars = plot.filter((line) => runIs(line, "Regular", 8.6));
      expect(bars.length).toBeGreaterThan(0);
      for (const line of bars) {
        expect(line.x, where(line)).toBeGreaterThanOrEqual(BOARD_PLOT.left - 0.5);
        expect(line.x2, where(line)).toBeLessThanOrEqual(BOARD_PLOT.right + 0.5);
      }
      expectAboveContentBottom(pdf);
    }
  });

  it("says every coloured mark in words, so a mono print loses nothing", async () => {
    const day = studyDay();
    const pdf = await cover(day);
    const text = pageText(pdf, 0);
    const approved = cardsOf(day).flatMap((card) => card.lines).filter((line) => line.tone === "approved").map((line) => line.text);
    expect(approved).toHaveLength(1);
    for (const words of [
      "Ready 09:00",
      "Ready 13:30",
      "Setting up",
      "Setup from 08:00 · 5 h 30 min to set the room",
      "KEEP IN VIEW TODAY",
      "Draft · not yet approved. Check with the duty manager before setting up.",
      ...approved,
    ]) expect(text).toContain(words);
    const alert = pdfPages(pdf).flat().filter((line) => line.color === INK.alert.toLowerCase());
    expect(alert.length).toBeGreaterThan(0);
    for (const line of alert) expect(plainSpaces(line.text), where(line)).toMatch(/\p{L}/u);
    // A hold, a viewing, a house block and a booking begun before today say what they are.
    const crowded = allText(await cover(crowdedDay()));
    for (const words of ["Provisional", "Viewing", "House block", "From Thu 12 Nov"]) expect(crowded).toContain(words);
  });

  it("prefixes each Keep in view line with its room", async () => {
    const day = studyDay();
    const pdf = await cover(day);
    const places = (pdfPages(pdf)[0] ?? []).filter((line) => runIs(line, "SemiBold", 9)).map((line) => plainSpaces(line.text));
    expect(places).toHaveLength(careLinesOf(day).length);
    for (const place of places) expect(place.startsWith("Grand Hall")).toBe(true);
    // A line with a place reads "<room>, <place>: <words>".
    const placed = careLinesOf(day).find((line) => line.place !== null);
    expect(placed).toBeDefined();
    expect(pageText(pdf, 0)).toContain(`${placed?.prefix ?? ""}, ${placed?.place ?? ""}: ${placed?.words ?? ""}`);
  });

  it("says on the board, in brick, when a room is still held for an event that is not going ahead, on a quiet day and a busy one", async () => {
    const [guest] = studyDay().uses;
    if (guest === undefined) throw new Error("the study day has no uses");
    const held = { ...guest, sheets: null, timing: null, booking: { ...guest.booking, bookingId: "cancelled-booking", eventId: null, eventNotGoingAhead: true, title: "Cancelled supper", room: { id: "spare", name: "Spare Room", sortOrder: 99 } } };
    for (const day of [studyDay(), crowdedDay()]) {
      const at = { startsAt: new Date(day.window.startMs + 8 * 3_600_000).toISOString(), endsAt: new Date(day.window.startMs + 14 * 3_600_000).toISOString() };
      const runs = boardRuns(await cover({ ...day, uses: [...day.uses, { ...held, booking: { ...held.booking, ...at } }] }));
      expect(textOf(runs)).toContain("Cancelled supper");
      const said = runs.filter((line) => plainSpaces(line.text).includes("No longer going ahead"));
      expect(said.map((line) => line.color)).toEqual([INK.alert.toLowerCase()]);
    }
  });

  it("names the unknowns on the page", async () => {
    const text = allText(await cover(withUnknowns()));
    for (const words of [NO_TIME_TO_SET, "No changeover time for this room", "No layout linked", "Sheet unavailable", "guests not set", "when guests come in"]) {
      expect(text).toContain(words);
    }
  });

  it("runs a six-card day's cover over pages without splitting a card or writing under the footer", async () => {
    const day = withCards(crowdedDay(), 6);
    expect(cardsOf(day)).toHaveLength(6);
    const pdf = await cover(day);
    const pages = pdfPages(pdf);
    expect(pages.length).toBeGreaterThan(1);
    const runs = pages.flatMap((page, index) => page.filter((line) => !isFooter(line)).map((line) => ({ line, page: index, text: plainSpaces(line.text).trim() })));
    let from = 0;
    for (const card of cardsOf(day)) {
      const overline = card.room.toLocaleUpperCase("en-GB");
      const start = runs.findIndex((run, index) => index >= from && run.text === overline && runIs(run.line, "SemiBold", 6.6));
      expect(start, `${card.title}: its room overline`).toBeGreaterThanOrEqual(0);
      // A card ends with which sheet is its own, or with the last thing from the store.
      const itsSheet = card.lines.filter((line) => line.tone === "quiet").at(-1);
      const last = itsSheet?.text ?? card.store.at(-1);
      if (last === undefined) throw new Error(`${card.title} has neither a sheet's name nor a store list`);
      const end = runs.findIndex((run, index) => index > start && run.text.length > 0 && last.endsWith(run.text) && runIs(run.line, "Regular", itsSheet === undefined ? 8 : 6.8));
      expect(end, `${card.title}: its last line`).toBeGreaterThan(start);
      expect(runs[end]?.page, `${card.title}: overline and last line on one page`).toBe(runs[start]?.page);
      from = end + 1;
    }
    const feet = footers(pdf);
    for (const [index, foot] of feet.entries()) expect(foot).toContain(`Cover ${String(index + 1)} of ${String(pages.length)}`);
    expectAboveContentBottom(pdf);
  });

  it("keeps every word on the page when two options with long names hold one room for the same hour", async () => {
    const options = [96, 97].map((serial) => useOf({
      booking: serial, event: serial, room: room("grand-hall"), kind: "hold", rank: serial - 95, title: LONG_TITLE, startsAt: bst(18), endsAt: bst(23), printed: serial === 96 ? [copyOf(weddingSheet(), serial)] : [],
    }));
    const pdf = await cover(dayOf(STUDY_DATE, STUDY_PRINTED_AT, options));
    expect(allText(pdf)).toContain("Hearing loop in Centre");
    for (const line of pdfPages(pdf).flat()) expect(line.x2, where(line)).toBeLessThanOrEqual(PAGE.width - PAGE.margin + 0.5);
    expectAboveContentBottom(pdf);
  });

  it("sets long text without overflow", async () => {
    const day = longTextDay();
    const pdf = await cover(day);
    const board = boardOf(day);
    const blocks = board.rows.flatMap((row) => row.lanes.flat());
    const runs = boardRuns(pdf);
    // Every word in a bar or a band stays inside it.
    for (const line of runs.filter((candidate) => runIs(candidate, "Regular", 8.6))) {
      const inside = blocks.some((block) => {
        const spans = [[block.startMs, block.endMs], ...(block.settingUp === null ? [] : [[block.settingUp.fromMs, block.settingUp.toMs]])];
        return spans.some(([from = 0, to = 0]) => line.x >= xOf(day, from) - 0.5 && line.x2 <= xOf(day, to) + 0.5);
      });
      expect(inside, where(line)).toBe(true);
    }
    // Every door's words stay inside its bar.
    const milestones = new Set(milestonesOf(day).map((milestone) => milestone.label));
    const doors = doorBarsOf(day);
    const doorRuns = runs.filter((line) => runIs(line, "Regular", 7) && !/^\d{2}$/u.test(line.text) && !milestones.has(plainSpaces(line.text)));
    expect(doorRuns).toHaveLength(doors.length);
    for (const line of doorRuns) {
      const inside = doors.some((door) => door.fromMs !== null && door.toMs !== null && line.x >= xOf(day, door.fromMs) - 0.5 && line.x2 <= xOf(day, door.toMs) + 0.5);
      expect(inside, where(line)).toBe(true);
    }
    for (const line of pdfPages(pdf).flat()) expect(line.x2, where(line)).toBeLessThanOrEqual(X + W + 0.5);
    // The widest captions stay inside their card's cell.
    const span = boardSpan(pdf);
    const cells = [[X + CARD_PAD, X + CARD_W - CARD_PAD], [X + CARD_W + 14 + CARD_PAD, X + W - CARD_PAD]] as const;
    for (const caption of ["Fri 23 Oct · 20 h 44 min before guests come in", "No changeover time for this room"]) {
      const parts = pdfPages(pdf).flatMap((page, index) => page.filter((line) => !isFooter(line) && (index > 0 || line.y < span.bottom)))
        .filter((line) => plainSpaces(line.text).trim().length >= 3 && caption.includes(plainSpaces(line.text).trim()));
      expect(parts.length, caption).toBeGreaterThan(0);
      for (const line of parts) {
        expect(cells.some(([left, right]) => line.x >= left - 0.5 && line.x2 <= right + 0.5), where(line)).toBe(true);
      }
    }
    expect(allText(pdf)).toContain("…");
    expectAboveContentBottom(pdf);
  });

  it("leads a busy day's times from another week with their date, and says where an earlier day's sheets are when nothing starts today", async () => {
    const moved = copyOf(weddingSheet(), 94, "Moved by a week");
    const instructions = instructionsOf(moved);
    moved.instructions = { ...instructions, phaseDeadlines: instructions.phaseDeadlines.map((deadline) => (deadline.phase === "final" ? { ...deadline, deadline: bst(13, 30, -7) } : deadline)) };
    const others = Array.from({ length: 7 }, (_, index) => useOf({ booking: 100 + index, event: 100 + index, room: room("grand-hall"), title: `Event ${String(index + 1)}`, startsAt: bst(8 + index), endsAt: bst(9 + index), printed: [copyOf(weddingSheet(), 100 + index)] }));
    const own = useOf({ booking: 94, event: 94, room: room("saloon"), title: "Moved by a week", startsAt: bst(14, 30), endsAt: bst(17), printed: [moved] });
    const row = eventRows(await cover(dayOf(STUDY_DATE, STUDY_PRINTED_AT, [...others, own]))).find((cells) => cells.includes("Moved by a week"));
    expect(row).toContain("17 Oct 13:30");

    const exhibition = useOf({ booking: 95, event: 95, room: room("south-gallery"), title: "Exhibition", startsAt: bst(9, 0, -1), endsAt: bst(17), printed: [] });
    const text = allText(await cover(dayOf(STUDY_DATE, STUDY_PRINTED_AT, [{ ...exhibition, continues: true, sheets: null }])));
    for (const heading of ["KEEP IN VIEW TODAY", "CALL ON THE DAY", "ON DUTY TODAY"]) expect(text).toContain(heading);
    expect(text.split("See the sheets of Fri 23 Oct for South Gallery")).toHaveLength(4);
  });

  it("prints an empty day as one calm page", async () => {
    const pdf = await cover(emptyDay());
    expect(pdfPages(pdf)).toHaveLength(1);
    expect(pageText(pdf, 0)).toContain(NOTHING_BOOKED);
    expect(footers(pdf)[0]).toContain("No event sheets follow");
    expect(footers(pdf)[0]).not.toContain("Cover 1 of");
    // The header's rule and the footer's, and nothing of a board.
    expect(pdfRules(pdf)[0]).toHaveLength(2);
    expect(pdfUprights(pdf)[0]).toEqual([]);
  });

  it("keeps the kicker clear of the date's capitals", async () => {
    const pdf = await cover(studyDay());
    const page = pdfPages(pdf)[0] ?? [];
    const kicker = page.find((line) => plainSpaces(line.text) === "THE DAY AT TRADES HALL GLASGOW");
    const date = page.find((line) => runIs(line, "Regular", 34));
    if (kicker === undefined || date === undefined) throw new Error("no kicker or date");
    const scratch = new PDFDocument({ ...PAGE_OPTIONS });
    registerSheetFonts(scratch);
    const style = { face: "Newsreader-Regular", size: 34, color: INK.primary } as const;
    const ink = inkBox(scratch, style, plainSpaces(date.text));
    const baseline = inkBox(scratch, style, "H")?.bottom;
    if (ink === null || baseline === undefined) throw new Error("no ink for the date");
    // From the page's top: the kicker's baseline, then at least 9 pt of paper, then the date's tallest ink.
    const dateInkTop = PAGE.height - date.y - (baseline - ink.top);
    expect(dateInkTop - (PAGE.height - kicker.y)).toBeGreaterThanOrEqual(9);
  });

  it("lists a crowded day's team briefings in a few lines, not a staircase", async () => {
    const day = crowdedDay();
    const pdf = await cover(day);
    // Said once, then each one's time.
    const briefings = boardRuns(pdf).filter((line) => plainSpaces(line.text).includes("Team briefing"));
    expect(briefings.map((line) => plainSpaces(line.text))).toEqual([`Team briefings ${milestonesOf(day).map((milestone) => milestone.time).join(" · ")}`]);
  });

  it("never cuts a word short of meaning: no band words cut, no cut on a separator, no unit parted from its number", async () => {
    for (const day of [crowdedDay(), longTextDay(), withUnknowns()]) {
      for (const line of pdfPages(await cover(day)).flat()) {
        const text = plainSpaces(line.text);
        expect(text, where(line)).not.toMatch(/Sett(?!ing up(?: from (?:[A-Z][a-z]{2} )?\d{2}:\d{2})?(?: ·|$))/u);
        expect(text, where(line)).not.toMatch(/·…/u);
        expect(text.trim(), where(line)).not.toMatch(/^(?:h|min)\b/u);
      }
    }
  });

  it("draws the crowded day's doors one line each, every door's words ending with its times", async () => {
    const day = crowdedDay();
    const pdf = await cover(day);
    const bars = doorBarsOf(day);
    const doorRuns = boardRuns(pdf).filter((line) => runIs(line, "Regular", 7) && !/^\d{2}$/u.test(line.text) && !isKey(line) && !plainSpaces(line.text).includes("Team briefing"));
    expect(doorRuns).toHaveLength(bars.length);
    expect(new Set(doorRuns.map((line) => line.y.toFixed(1))).size).toBe(new Set(bars.map((bar) => bar.door)).size);
    for (const line of doorRuns) expect(bars.some((bar) => plainSpaces(line.text).endsWith(bar.times)), where(line)).toBe(true);
  });

  it("lists the crowded day's 17 events as rows, each with its room and both times, and no cards", async () => {
    const day = crowdedDay();
    const cards = cardsOf(day);
    expect(cards).toHaveLength(17);
    const pdf = await cover(day);
    expect(eventsForm(pdf)).toBe("rows");
    expect(allText(pdf)).not.toContain("FROM THE STORE");
    const rows = eventRows(pdf);
    expect(rows).toHaveLength(cards.length);
    for (const [index, card] of cards.entries()) {
      const words = rows[index] ?? [];
      expect(words.slice(0, 2), card.title).toEqual([String(index + 1), card.room]);
      const setUp = card.setupFromAt === null ? "—" : new Date(card.setupFromAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: day.venue.timeZone });
      expect(words.slice(-6), card.title).toEqual([setUp, card.readyBy.value, card.guestsIn.value, untilOf(day, card).split(" ").at(-1), card.guests.value, card.state.text]);
    }
    expect(pageText(pdf, 0)).toMatch(/EVENTS TODAY, A LINE FOR EACH ROOM SET UP READY IN UNTIL SET FOR SHEET/u);
    // A day as full as this still lists every event on the page its board is on.
    expect(eventsPages(pdf)).toEqual([0]);
    const pages = pdfPages(pdf).length;
    for (const [index, foot] of footers(pdf).entries()) expect(foot).toContain(`Cover ${String(index + 1)} of ${String(pages)}`);
    expectAboveContentBottom(pdf);
  });

  it("says until when every event has its room, on a quiet day's cards as in a busy day's list", async () => {
    const quiet = plainSpaces(allText(await cover(studyDay())));
    expect(cardsOf(studyDay()).map((card) => untilOf(studyDay(), card))).toEqual(["12:00", "Sun 00:30"]);
    for (const card of cardsOf(studyDay())) expect(quiet).toContain(`booked until ${untilOf(studyDay(), card)}`);
    const busy = await cover(crowdedDay());
    const cards = cardsOf(crowdedDay());
    // The list gives tonight's end its time alone: the dinner's 00:30 is still this day's.
    expect(eventRows(busy).map((row) => row.at(-3))).toEqual(cards.map((card) => untilOf(crowdedDay(), card).split(" ").at(-1)));
    expect(cards.filter((card) => untilOf(crowdedDay(), card).startsWith("Sun ")).length).toBeGreaterThan(0);
    // An end beyond the venue's own day says which day.
    const endsAt = new Date(crowdedDay().window.endMs + 6 * 3_600_000).toISOString();
    const uses = crowdedDay().uses.map((use) => (use.booking.bookingId === cards.at(-1)?.bookingId ? { ...use, booking: { ...use.booking, endsAt } } : use));
    expect(eventRows(await cover({ ...crowdedDay(), uses })).at(-1)?.at(-3)).toMatch(/^Sun \d{2}:\d{2}$/u);
  });

  it("says under each event's name, above its times, whether its sheet may be worked from", async () => {
    for (const day of [studyDay(), withUnknowns()]) {
      const pages = pdfPages(await cover(day));
      for (const card of cardsOf(day)) {
        const said = plainSpaces((card.lines.find((line) => line.tone === "alert") ?? card.lines[0])?.text ?? "none");
        const named = (line: PdfLine): boolean => runIs(line, "Regular", 15) && card.title.startsWith(plainSpaces(line.text).trim());
        const page = pages.find((lines) => lines.some(named)) ?? [];
        const title = page.find(named);
        if (title === undefined) throw new Error(`${card.title} has no card`);
        const below = page.filter((line) => line.y < title.y && line.x > title.x - 1 && line.x < title.x + 12).sort((left, right) => right.y - left.y);
        const state = below.findIndex((line) => (runIs(line, "SemiBold", 8.4) || runIs(line, "Medium", 8.4)) && said.startsWith(plainSpaces(line.text).trim()));
        const readyBy = below.findIndex((line) => plainSpaces(line.text).trim() === "READY BY");
        expect(state, card.title).toBeGreaterThanOrEqual(0);
        expect(readyBy, card.title).toBeGreaterThan(state);
      }
    }
  });

  it("sets a card's warning on a wash of its own with an edge, and an approval on none", async () => {
    const day = studyDay();
    const pdf = await cover(day);
    const [page] = pdfPages(pdf);
    const washes = fills(pdf).filter((box) => Math.abs(box.height) > 24 && box.x2 - box.x > 150 && box.x2 - box.x < 260);
    const edges = fills(pdf).filter((box) => box.x2 - box.x < 4 && Math.abs(box.height) > 24);
    const warning = page?.find((line) => plainSpaces(line.text).startsWith("Draft · not yet approved"));
    if (warning === undefined) throw new Error("the draft is not said on its card");
    expect(washes).toHaveLength(1);
    expect(washes[0]?.x).toBeLessThan(warning.x);
    expect(washes[0]?.x2).toBeGreaterThan(warning.x2);
    expect(edges.some((edge) => Math.abs(edge.x - (washes[0]?.x ?? 0)) < 0.5)).toBe(true);
  });

  it("lines up the times of two cards side by side, whatever stands under their names, and heads the layout", async () => {
    const [page] = pdfPages(await cover(studyDay()));
    for (const words of ["READY BY", "GUESTS IN", "LAYOUT"]) {
      const heads = (page ?? []).filter((line) => plainSpaces(line.text).trim() === words);
      expect(heads, words).toHaveLength(2);
      expect(heads[0]?.y, words).toBeCloseTo(heads[1]?.y ?? 0, 2);
    }
  });

  it("prints every event's name whole in a busy day's list, a wedding's parts told apart, and says which is provisional", async () => {
    // Two of its events have trouble with their sheets, whose words are the widest a row can hold.
    const full = crowdedDay();
    const [first, second, third] = sortDayUses(full.uses).filter((use) => !use.continues && use.sheets !== null);
    const day: HallkeeperDay = { ...full, uses: full.uses.map((use) => {
      if (use === first) return { ...use, sheets: { printed: [], unavailable: [] } };
      if (use === second) return { ...use, sheets: { printed: [], unavailable: ["Only layout"] } };
      return use === third && use.sheets !== null ? { ...use, sheets: { ...use.sheets, unavailable: ["Second layout"] } } : use;
    }) };
    const rows = eventRows(await cover(day)).map((row) => row.join(" "));
    for (const [index, card] of cardsOf(day).entries()) {
      expect(rows[index], card.title).toContain(card.title);
      expect(rows[index]?.includes("Provisional"), card.title).toBe(card.standing !== null);
    }
  });

  it("puts each event's number from the list on its bar, and names the hatch once beside the hours", async () => {
    const day = crowdedDay();
    const pdf = await cover(day);
    const board = boardOf(day);
    const runs = boardRuns(pdf);
    expect(runs.filter(isKey)).toHaveLength(1);
    const numbers = runs.filter((line) => runIs(line, "SemiBold", 8.6));
    expect(numbers.map((line) => Number(plainSpaces(line.text))).sort((a, b) => a - b)).toEqual(cardsOf(day).map((_card, index) => index + 1));
    for (const [index, card] of cardsOf(day).entries()) {
      const block = board.rows.flatMap((row) => row.lanes.flat()).find((candidate) => candidate.bookingId === card.bookingId);
      const line = numbers.find((candidate) => plainSpaces(candidate.text) === String(index + 1));
      if (block === undefined || line === undefined) throw new Error(`${card.title} is not on the board`);
      expect(line.x, card.title).toBeGreaterThanOrEqual(xOf(day, block.barFromMs) - 0.01);
      expect(line.x2, card.title).toBeLessThanOrEqual(xOf(day, block.endMs) + 0.01);
    }
    // The dashed bar's words say what the dashes mean.
    expect(textOf(runs)).toContain("Provisional");
    // No event's name is cut on a busy board; what has no row keeps its words there, whole.
    const words = textOf(runs);
    for (const block of board.rows.flatMap((row) => row.lanes.flat())) {
      if (!cardsOf(day).some((card) => card.bookingId === block.bookingId)) expect(words).toContain(block.label);
    }
    // Up to six events have a card each and their names on the board, with no key.
    expect(boardRuns(await cover(studyDay())).filter(isKey)).toEqual([]);
  });

  it("says how many events are overleaf when a list is longer than its page, and heads the rest", async () => {
    // Thirty-four events: the crowded day's own, twice.
    const day = crowdedDay();
    const again = day.uses.filter((use) => use.sheets !== null && !use.continues)
      .map((use) => ({ ...use, booking: { ...use.booking, bookingId: `${use.booking.bookingId}-again`, room: { ...use.booking.room, id: `${use.booking.room.id}-again`, name: `${use.booking.room.name} 2` } } }));
    const pdf = await cover({ ...day, uses: [...day.uses, ...again] });
    const pages = eventsPages(pdf);
    expect(pages.length).toBeGreaterThan(1);
    expect(eventRows(pdf).filter((row) => /^\d+$/u.test(row[0] ?? ""))).toHaveLength(34);
    let listed = 0;
    for (const page of pages) {
      const numbers = (pdfPages(pdf)[page] ?? []).filter((line) => runIs(line, "SemiBold", 8.4) && line.x < X + 1 && /^\d+$/u.test(plainSpaces(line.text))).map((line) => Number(plainSpaces(line.text)));
      expect(numbers).toEqual(numbers.map((_number, index) => listed + index + 1));
      listed += numbers.length;
      if (listed < 34) expect(pageText(pdf, page)).toContain(`${String(34 - listed)} more on the next page`);
      else expect(pageText(pdf, page)).not.toContain("on the next page");
    }
    expect(listed).toBe(34);
    expectAboveContentBottom(pdf);
  }, 60_000);

  it("gives a card's event its whole name on the board when the bar would cut it, and no date the cover already gives", async () => {
    const pdf = await cover(studyDay());
    expect(textOf(boardRuns(pdf))).toContain("Clyde Partners board meeting · 10 · Setting up from 08:30");
    expect(textOf(boardRuns(pdf))).not.toContain("…");
    expect(pageText(pdf, 0)).not.toContain("Sat 24 Oct · UK time");
    expect(pageText(pdf, 0)).toContain("Access and allergy boxes left empty for Robert Adam Room");
    expect(pageText(pdf, 0)).toContain("Read the notes on all of today's setup sheets");
    for (const words of ["No contact entered for Robert Adam Room", "Nobody entered for Robert Adam Room"]) expect(pageText(pdf, 0)).toContain(words);
  });

  it("lists what to bring an item to a line, the counts lined up on their right edge", async () => {
    const pages = pdfPages(await cover(studyDay()));
    const lines = pages.flat();
    for (const { store } of cardsOf(studyDay())) {
      const counted = store.flatMap((item) => { const parts = /^(\d+) (?:× )?(.+)$/u.exec(item); return parts === null ? [] : [{ count: parts[1] ?? "", name: parts[2] ?? "" }]; });
      expect(counted).toHaveLength(4);
      const names = counted.map(({ name }) => lines.filter((line) => runIs(line, "Regular", 8) && plainSpaces(line.text) === name));
      expect(names.map((found) => found.length)).toEqual([1, 1, 1, 1]);
      expect(new Set(names.flat().map((line) => line.x.toFixed(1))).size).toBe(1);
      const beside = names.flat().map((name, index) => lines.find((line) => runIs(line, "Medium", 8) && Math.abs(line.y - name.y) < 0.3 && line.x2 < name.x && name.x - line.x2 < 7 && plainSpaces(line.text) === `${counted[index]?.count ?? ""} ×`));
      expect(beside.every((line) => line !== undefined)).toBe(true);
      expect(new Set(beside.map((line) => line?.x2.toFixed(1))).size).toBe(1);
    }
  });

  it("keeps the allergies apart from the access needs, which stand on one line in ink, never in brick", async () => {
    const day = studyDay();
    const pdf = await cover(day);
    const page = pdfPages(pdf).flat();
    const below = boardSpan(pdf).bottom;
    const lines = careLinesOf(day);
    const allergies = lines.filter((line) => line.kind === "allergy");
    const words = page.filter((line) => runIs(line, "Regular", 9) && line.y < below);
    expect(words.length).toBeGreaterThan(0);
    const [needs] = lines.filter((line) => line.kind === "access");
    if (needs === undefined) throw new Error("the study day has no access needs");
    const text = textOf(words);
    for (const line of allergies) expect(text).toContain(line.words);
    expect(plainSpaces(text)).toContain(needs.words.split(" · ").slice(0, 2).join(" · "));
    const last = words.find((line) => plainSpaces(line.text) === allergies.at(-1)?.words);
    const first = words.find((line) => needs.words.startsWith(plainSpaces(line.text)));
    if (last === undefined || first === undefined) throw new Error("the care lines are not on the page");
    expect(last.y - first.y).toBeGreaterThan(16);
  });

  it("never parts a room's few lines of access needs between two pages", async () => {
    const pages = pdfPages(await cover(crowdedDay()));
    const carried = pages.filter((page) => page.some((line) => plainSpaces(line.text).trim() === "KEEP IN VIEW TODAY, CONTINUED"));
    expect(carried.length).toBeGreaterThan(0);
    for (const page of carried) {
      const head = page.find((line) => plainSpaces(line.text).trim() === "KEEP IN VIEW TODAY, CONTINUED");
      const first = page.filter((line) => head !== undefined && line.y < head.y - 1).sort((left, right) => right.y - left.y || left.x - right.x)[0];
      expect(first === undefined ? "" : plainSpaces(first.text), "the page opens with a room's name").toMatch(/^.+ at \d{2}:\d{2}(?:, [^:]+)?:/u);
    }
  });

  it("heads every page a list runs on to, so no page of allergies or events stands without its name", async () => {
    const pdf = await cover(crowdedDay());
    const heads = ["EVENTS TODAY", "KEEP IN VIEW TODAY", "CALL ON THE DAY", "ON DUTY TODAY"];
    const pages = pdfPages(pdf).map((page) => page.filter((line) => !isFooter(line)).map((line) => plainSpaces(line.text).trim()));
    let running = "";
    const carried: string[] = [];
    for (const page of pages) {
      const first = page[0] ?? "";
      if (running !== "" && !heads.includes(first)) {
        expect(first).toBe(`${running}, CONTINUED`);
        // Something of the list stands under its heading: its closing space alone never turns the page.
        expect(heads, page[1]).not.toContain(page[1]);
        carried.push(first);
      }
      running = page.filter((text) => heads.includes(text)).at(-1) ?? running;
    }
    expect(new Set(carried)).toEqual(new Set(["KEEP IN VIEW TODAY, CONTINUED"]));
    // A list that ends on its own page is never said to continue.
    expect(allText(await cover(studyDay()))).not.toContain("CONTINUED");
  });

  it("keeps who to call and who is on duty together on one page, whatever ran before them", async () => {
    const day = crowdedDay();
    const pdf = await cover(day);
    const texts = pdfPages(pdf).map(textOf);
    const at = texts.findIndex((text) => text.includes("CALL ON THE DAY"));
    expect(at).toBeGreaterThan(0);
    expect(texts[at]).toContain("ON DUTY TODAY");
    expect(texts[at]).toContain("07700 900412");
    expect(texts[at]).toContain("07700 900987");
    expect(at).toBe(texts.length - 1);
    expectAboveContentBottom(pdf);
  });

  it("lists the events as rows above six cards, and keeps a card each up to six", async () => {
    expect(eventsForm(await cover(studyDay()))).toBe("cards");
    expect(eventsForm(await cover(withCards(crowdedDay(), 6)))).toBe("cards");
    expect(eventsForm(await cover(withCards(crowdedDay(), 7)))).toBe("rows");
  });

  it("says Setting up in the lane of every band while each event has a card", async () => {
    const day = withCards(crowdedDay(), 6);
    const pdf = await cover(day);
    const span = boardSpan(pdf);
    // Each room's row lies between the rules that part the rows (0.4 pt, full width).
    const parts = (pdfRules(pdf)[0] ?? []).filter((rule) => rule.weight === 0.4 && rule.x2 - rule.x > W - 1 && rule.y < span.top && rule.y > span.bottom)
      .map((rule) => rule.y).sort((a, b) => b - a);
    const edges = [span.top, ...parts];
    const runs = boardRuns(pdf);
    for (const [index, row] of boardOf(day).rows.entries()) {
      const top = edges[index] ?? span.top;
      const bottom = edges[index + 1] ?? span.bottom;
      const words = runs.filter((line) => line.y < top && line.y > bottom).map((line) => plainSpaces(line.text)).join(" ");
      const bands = row.lanes.flat().filter((block) => block.settingUp !== null).length;
      expect((words.match(/Setting up/gu) ?? []).length, row.room.name).toBe(bands);
    }
  });

  it("keeps a cut label's leading words and guest count", async () => {
    let checked = 0;
    const shared = (a: string, b: string): number => { let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n += 1; return n; };
    for (const day of [withCards(crowdedDay(), 6), longTextDay(), withUnknowns()]) {
      const blocks = boardOf(day).rows.flatMap((row) => row.lanes.flat());
      for (const line of boardRuns(await cover(day))) {
        const text = plainSpaces(line.text);
        if (!text.includes("…")) continue;
        // A cut label belongs to the block whose label it shares the longest start with (at least 3 letters).
        const owner = blocks.reduce<(typeof blocks)[number] | undefined>((best, block) => (shared(text, block.label) > (best === undefined ? 2 : shared(text, best.label)) ? block : best), undefined);
        if (owner === undefined) continue;
        checked += 1;
        if (owner.labelParts.lead !== null) expect(text.startsWith(`${owner.labelParts.lead} · `), where(line)).toBe(true);
        if (owner.labelParts.tail !== null) expect(text, where(line)).toContain(` · ${owner.labelParts.tail}`);
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("sets a short block's words whole on a line of their own, never past the next bar", async () => {
    const day = shortViewingDay();
    const pdf = await cover(day);
    const notes = boardRuns(pdf).filter((line) => runIs(line, "Regular", 6.8));
    const viewing = notes.find((line) => plainSpaces(line.text) === "Viewing · Show-round for a couple");
    expect(viewing, notes.map((line) => plainSpaces(line.text)).join(" | ")).toBeDefined();
    for (const line of notes) expect(plainSpaces(line.text), where(line)).not.toMatch(/^\S…$/u);
    const lane = [...(boardOf(day).rows.find((row) => row.room.name === "Saloon")?.lanes[0] ?? [])].sort((a, b) => a.startMs - b.startMs);
    expect(lane).toHaveLength(3);
    // The note line under the bars: no run passes the next bar's start.
    const first = notes.find((line) => plainSpaces(line.text).startsWith(lane[0]?.label ?? "?"));
    if (first === undefined) throw new Error("no note for the first block");
    // Each run there belongs to the block whose label it shares the longest start with.
    const shared = (a: string, b: string): number => { let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n += 1; return n; };
    for (const line of notes.filter((candidate) => Math.abs(candidate.y - first.y) < 0.5)) {
      const text = plainSpaces(line.text);
      const index = lane.reduce((best, block, at) => (shared(text, block.label) > shared(text, lane[best]?.label ?? "") ? at : best), 0);
      const next = lane[index + 1];
      if (next !== undefined) expect(line.x2, where(line)).toBeLessThanOrEqual(xOf(day, next.startMs) + 0.01);
    }
    // The viewing's words take a line of their own, under that one.
    expect(viewing?.y ?? 0).toBeLessThan(first.y - 1);
  });

  it("says a row's missing sheet in brick, in a row's few words", async () => {
    // The crowded day's first event booking, its one sheet approved, with a second layout whose sheet cannot be read.
    const crowded = crowdedDay();
    const [first] = sortDayUses(crowded.uses).filter((use) => !use.continues && use.sheets !== null);
    const day = { ...crowded, uses: crowded.uses.map((use) => (use === first && use.sheets !== null ? { ...use, sheets: { ...use.sheets, unavailable: ["Second layout"] } } : use)) };
    const pdf = await cover(day);
    expect(eventsForm(pdf)).toBe("rows");
    expect(eventRows(pdf)[0]).toContain("1 missing");
    const words = pdfPages(pdf).flat().filter((line) => plainSpaces(line.text) === "1 missing");
    expect(words).toHaveLength(1);
    expect(words[0]?.color).toBe(INK.alert.toLowerCase());
  });

  it("keeps neighbouring notes in a lane at least 10 pt apart", async () => {
    const notes = boardRuns(await cover(withCards(crowdedDay(), 6))).filter((line) => runIs(line, "Regular", 6.8));
    const lines = new Map<string, PdfLine[]>();
    for (const line of notes) lines.set(line.y.toFixed(1), [...(lines.get(line.y.toFixed(1)) ?? []), line]);
    let pairs = 0;
    for (const runs of lines.values()) {
      const sorted = [...runs].sort((a, b) => a.x - b.x);
      for (const [index, line] of sorted.entries()) {
        const before = sorted[index - 1];
        if (before === undefined) continue;
        const gap = line.x - before.x2;
        // One note's runs in two colours abut; two notes stand apart.
        if (gap < 1) continue;
        pairs += 1;
        expect(gap, `${where(before)} then ${where(line)}`).toBeGreaterThanOrEqual(9.99);
      }
    }
    expect(pairs).toBeGreaterThan(0);
  });

  it("prints a contact with a phone and no name as the phone alone", async () => {
    const day = withNamelessContact(studyDay());
    const [line] = callLinesOf(day);
    expect(line?.text).toBe("");
    const phone = line?.phone ?? "";
    expect(phone.length).toBeGreaterThan(0);
    const page = pdfPages(await cover(day))[0] ?? [];
    const printed = page.filter((run) => plainSpaces(run.text).trim() === phone);
    expect(printed).toHaveLength(1);
    const [run] = printed;
    if (run === undefined) throw new Error("the phone is not printed");
    expect(runIs(run, "Medium", 11)).toBe(true);
    // Under "Call on the day", its column holds the room and the phone: no empty name, no stray separator.
    const heading = page.find((other) => plainSpaces(other.text) === "CALL ON THE DAY");
    if (heading === undefined) throw new Error("no Call on the day heading");
    const column = page.filter((other) => other.x < X + W * 0.62 && other.y < heading.y && other.y > run.y - 4);
    expect(column.map((other) => plainSpaces(other.text).trim())).toEqual([line?.prefix, phone]);
  });
});

describe("how many each room is set for, on the cover", () => {
  type Numbers = { readonly setFor: number | null; readonly expected: number | null };
  /** One wedding on the day, with its event's numbers, its approved layout drawn for `drawn`. */
  function weddingFor(numbers: Numbers, drawn = 120, printedAt = STUDY_PRINTED_AT): HallkeeperDay {
    const sheet = copyOf(weddingSheet(), 80);
    sheet.config = { ...sheet.config, guestCount: drawn };
    return dayOf(STUDY_DATE, printedAt, [useOf({
      booking: 80, event: 80, numbers, room: room("grand-hall"), title: STUDY_WEDDING_TITLE, startsAt: bst(14, 30), endsAt: bst(0, 30, 1), printed: [sheet],
    })]);
  }
  /** The runs of the one card, in the page's left column under the board. */
  async function cardRuns(day: HallkeeperDay): Promise<PdfLine[]> {
    const pdf = await cover(day);
    const { bottom } = boardSpan(pdf);
    return (pdfPages(pdf)[0] ?? []).filter((line) => line.y < bottom && line.x < X + CARD_W);
  }

  it.each([
    ["set for, beside those expected", { setFor: 1250, expected: 1200 }, 1100, "SET FOR", "1,250", "1,200 expected"],
    ["only expected", { setFor: null, expected: 1250 }, 1250, "GUESTS", "1,250", "expected"],
    ["only the layout's", { setFor: null, expected: null }, 1250, "LAYOUT FOR", "1,250", null],
    ["nobody's", { setFor: null, expected: null }, 0, "GUESTS", "—", "not set"],
  ] as const)("gives %s under its label, whole and clear of the layout's words beside it, at four figures too", async (_, numbers, drawn, label, value, caption) => {
    const runs = await cardRuns(weddingFor(numbers, drawn));
    const find = (words: string): PdfLine => {
      const found = runs.find((line) => plainSpaces(line.text) === words);
      if (found === undefined) throw new Error(`no "${words}" on the card`);
      return found;
    };
    const head = find(label);
    const figure = find(value);
    const next = find("LAYOUT");
    expect(Math.abs(figure.x - head.x)).toBeLessThan(1);
    // 7 pt either side of the rule between two facts.
    for (const run of [head, figure, ...(caption === null ? [] : caption.split(" ").length > 1 ? [] : [find(caption)])]) expect(run.x2, where(run)).toBeLessThan(next.x - 7);
    if (caption !== null) expect(textOf(runs)).toContain(caption);
  });

  it("breaks no word of a card's facts and lets none reach the next, with the widest number beside the longest layout words", async () => {
    const sheet = copyOf(weddingSheet(), 80);
    sheet.config = { ...sheet.config, guestCount: 1100, layoutStyle: "boardroom" };
    const day = dayOf(STUDY_DATE, STUDY_PRINTED_AT, [useOf({
      booking: 80, event: 80, numbers: { setFor: 1250, expected: 1200 }, room: room("grand-hall"), title: STUDY_WEDDING_TITLE, startsAt: bst(14, 30), endsAt: bst(0, 30, 1), printed: [sheet],
    })]);
    const runs = await cardRuns(day);
    const at = (words: string): PdfLine | undefined => runs.find((line) => plainSpaces(line.text) === words);
    const facts = [["READY BY", "13:30"], ["GUESTS IN", "14:30"], ["SET FOR", "1,250"], ["LAYOUT", "Boardroom"]] as const;
    for (const [index, [label, value]] of facts.entries()) {
      expect([label, at(label), value, at(value)].includes(undefined), `${label} ${value}`).toBe(false);
      const next = facts[index + 1];
      const end = next === undefined ? X + CARD_W - CARD_PAD + 0.5 : (at(next[0])?.x ?? 0) - 8;
      for (const words of [label, value]) expect(at(words)?.x2, words).toBeLessThanOrEqual(end);
    }
    // The figures of one card are of one size, on one line; the comma's tail is clear of the words under it.
    expect(new Set(["13:30", "14:30", "1,250"].map((words) => `${String(at(words)?.size)} ${(at(words)?.y ?? 0).toFixed(2)}`)).size).toBe(1);
    const caption = runs.find((line) => plainSpaces(line.text).startsWith("1,200"));
    expect((at("1,250")?.y ?? 0) - (caption?.y ?? 0)).toBeGreaterThan(11.5);
    // The study day's own board meeting, at three figures and less, is set at full size.
    const study = pdfPages(await cover(studyDay()))[0] ?? [];
    expect(study.find((line) => plainSpaces(line.text) === "Boardroom")).toBeDefined();
    expect(study.find((line) => line.text === "10" && line.size > 12)?.size).toBe(22);
  });

  it("stands a card's smaller figures on the line of a full-sized card's beside it", async () => {
    const wide = copyOf(weddingSheet(), 80);
    wide.config = { ...wide.config, guestCount: 1250, layoutStyle: "boardroom" };
    const day = dayOf(STUDY_DATE, STUDY_PRINTED_AT, [
      useOf({ booking: 80, event: 80, numbers: { setFor: 1250, expected: 1200 }, room: room("grand-hall"), title: STUDY_WEDDING_TITLE, startsAt: bst(14, 30), endsAt: bst(0, 30, 1), printed: [wide] }),
      useOf({ booking: 81, event: 81, numbers: { setFor: 130, expected: null }, room: room("saloon"), title: "Harbour Trust dinner", startsAt: bst(18), endsAt: bst(23), printed: [copyOf(weddingSheet(), 81)] }),
    ]);
    const page = pdfPages(await cover(day))[0] ?? [];
    const figure = (words: string): PdfLine => {
      const found = page.find((line) => line.text === words && line.size >= 17);
      if (found === undefined) throw new Error(`no figure ${words}`);
      return found;
    };
    const [smaller, full] = [figure("1,250"), figure("130")];
    expect(full.size).toBe(22);
    expect(smaller.size).toBeLessThan(full.size);
    expect(smaller.y).toBeCloseTo(full.y, 1);
  });

  it("says under the facts, in brick, that the layout was approved with another number, inside the card", async () => {
    const note = "This layout was approved with 1,100. Set what is drawn, and ask the duty manager.";
    const runs = await cardRuns(weddingFor({ setFor: 1250, expected: 1200 }, 1100));
    expect(textOf(runs)).toContain(note);
    const lines = runs.filter((line) => note.includes(plainSpaces(line.text)) && runIs(line, "Medium", 7.8));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line.color).toBe(INK.alert);
      expect(line.x2, where(line)).toBeLessThanOrEqual(X + CARD_W - CARD_PAD + 0.5);
    }
    expect(textOf(await cardRuns(weddingFor({ setFor: 1250, expected: 1200 }, 1250)))).not.toContain("approved with");
  });

  it("gives each row of a busy day its number under the head it goes by, says in words what is another's, and marks a layout approved with another", async () => {
    const day = crowdedDay();
    const [first, second, third, fourth] = cardsOf(day).map((card) => card.bookingId);
    const numbers = new Map<string | undefined, Numbers>([[first, { setFor: 1250, expected: 1200 }], [second, { setFor: null, expected: 1250 }], [third, { setFor: null, expected: null }], [fourth, { setFor: 77, expected: null }]]);
    const changed: HallkeeperDay = { ...day, uses: day.uses.map((use) => ({ ...use, numbers: numbers.get(use.booking.bookingId) ?? use.numbers })) };
    const pdf = await cover(changed);
    const rows = eventRows(pdf);
    const cards = cardsOf(changed);
    expect(rows.slice(0, 4).map((row) => row.at(-2))).toEqual(["1,250", "1,250 expected", cards[2]?.guestsSaid.words, "77"]);
    expect(cards[2]?.guestsSaid.words).toMatch(/^Layout for \d+$/u);
    expect(rows[0]?.at(-1)).toBe(cards[0]?.state.text);
    expect(rows.map((row) => row.at(-1)).filter((state) => /^Approved with [\d,]+$/u.test(state ?? "")).length).toBeGreaterThan(0);
    // Every row still ends inside the page.
    for (const line of (pdfPages(pdf)[0] ?? [])) expect(line.x2, where(line)).toBeLessThanOrEqual(X + W + 1);
    // With no room set for a number, the column is of guests.
    const none: HallkeeperDay = { ...day, uses: day.uses.map((use) => (use.numbers === null ? use : { ...use, numbers: { setFor: null, expected: null } })) };
    expect(pageText(await cover(none), 0)).toMatch(/SET UP READY IN UNTIL GUESTS SHEET/u);
  });

  it("says in a busy day's row that the number is not set, where neither the event nor its layout has one", async () => {
    const day = crowdedDay();
    const nobody: Numbers = { setFor: null, expected: null };
    const unset = cardsOf(day)[0]?.bookingId;
    const rows = eventRows(await cover({ ...day, uses: day.uses.map((use) => (use.booking.bookingId !== unset || use.sheets === null ? use : {
      ...use, numbers: nobody,
      sheets: { ...use.sheets, printed: use.sheets.printed.map((sheet) => ({ ...sheet, config: { ...sheet.config, guestCount: 0 }, eventNumbers: nobody })) },
    })) }));
    expect(rows[0]?.at(-2)).toBe("not set");
  });

  it("says the day's year at its head and foot when it is printed in another, and keeps a card's caption for until when", async () => {
    const early = allText(await cover(weddingFor({ setFor: 130, expected: null }, 130, "2025-12-30T09:00:00.000Z")));
    expect(early).toContain("Saturday 24 October 2026");
    expect(early).toContain("The day at Trades Hall Glasgow · Sat 24 Oct 2026");
    expect(early).toContain("booked until Sun 00:30");
    expect(early).not.toContain("Sat 24 Oct 2026 · UK time");
    expect(allText(await cover(weddingFor({ setFor: 130, expected: null }, 130)))).not.toMatch(/October 2026|Oct 2026/u);
  });

  it("keeps a card's date and its year together where the card gives them little room", async () => {
    // A fair set up on the Saturday for guests on the Sunday, its cover printed the year before.
    const fair = copyOf(weddingSheet(), 97);
    fair.timing = { eventStart: "2026-10-25T11:00:00.000Z", setupBy: bst(14, 30), bufferMinutes: 1290 };
    const runs = await cardRuns(dayOf(STUDY_DATE, "2025-12-30T09:00:00.000Z", [useOf({
      booking: 97, event: 97, room: room("saloon"), title: "Set up the day before", startsAt: bst(14, 30), endsAt: "2026-10-25T16:00:00.000Z", printed: [fair],
    })]));
    expect(textOf(runs)).toContain("Sun 25 Oct 2026 · UK time");
    expect(runs.filter((line) => !isFooter(line) && line.text.includes("2026")).map((line) => plainSpaces(line.text))).toEqual([expect.stringMatching(/25 Oct 2026/u)]);
  });

  describe("in a busy day's row, beside seven other events", () => {
    /** The row of one event among eight, on a cover for the day it is booked on. */
    async function rowOf(date: string, printedAt: string, event: Omit<Parameters<typeof useOf>[0], "booking" | "event" | "room">): Promise<string[] | undefined> {
      const others = Array.from({ length: 7 }, (_, index) => useOf({
        booking: 110 + index, event: 110 + index, room: room("grand-hall"), title: `Event ${String(index + 1)}`, startsAt: `${date}T${String(10 + index)}:00:00.000Z`, endsAt: `${date}T${String(10 + index)}:45:00.000Z`,
      }));
      const own = useOf({ ...event, booking: 97, event: 97, room: room("saloon") });
      return eventRows(await cover(dayOf(date, printedAt, [...others, own]))).find((cells) => cells.includes(event.title));
    }

    it("says the year of a setup still before the turn of the year, for an event moved to January", async () => {
      const moved = copyOf(weddingSheet(), 97);
      moved.timing = { eventStart: "2027-01-09T14:30:00.000Z", setupBy: "2026-12-28T08:00:00.000Z", bufferMinutes: 17_670 };
      expect(await rowOf("2027-01-09", "2027-01-09T07:42:00.000Z", {
        title: "Moved over new year", startsAt: "2027-01-09T14:30:00.000Z", endsAt: "2027-01-09T23:30:00.000Z", printed: [moved],
      })).toContain("28 Dec 2026 08:00");
    });

    it("says on which day the guests come when that is another, also when the cover is printed the year before", async () => {
      const fair = copyOf(weddingSheet(), 97);
      fair.timing = { eventStart: "2026-10-25T11:00:00.000Z", setupBy: bst(14, 30), bufferMinutes: 1290 };
      for (const printedAt of [STUDY_PRINTED_AT, "2025-12-30T09:00:00.000Z"]) {
        expect(await rowOf(STUDY_DATE, printedAt, {
          title: "Set up the day before", startsAt: bst(14, 30), endsAt: "2026-10-25T16:00:00.000Z", printed: [fair],
        }), printedAt).toContain("Sun 11:00");
      }
    });

    // Setup from, Ready and In, on the cover of Saturday 24 October.
    it.each([
      ["the guests' day where the room is ready as they come the next day", bst(14, 30), null, "2026-10-25T11:00:00.000Z", ["14:30", "Sun 11:00", "Sun 11:00"]],
      ["the guests' day where it is ready earlier that day", bst(14, 30), "2026-10-25T10:15:00.000Z", "2026-10-25T11:00:00.000Z", ["14:30", "Sun 10:15", "Sun 11:00"]],
      ["no day where it is ready on the cover's own for guests the next day", bst(14, 30), bst(17), "2026-10-25T11:00:00.000Z", ["14:30", "17:00", "Sun 11:00"]],
      ["no day where all of it is on the cover's own", bst(8), bst(13, 30), bst(16), ["08:00", "13:30", "16:00"]],
      ["the day before where it is ready then", bst(12, 0, -1), bst(17, 0, -1), bst(16), ["Fri 12:00", "Fri 17:00", "16:00"]],
    ] as const)("says under Ready %s", async (_, setupBy, final, eventStart, times) => {
      const fair = copyOf(weddingSheet(), 97);
      fair.timing = { eventStart, setupBy, bufferMinutes: (Date.parse(eventStart) - Date.parse(setupBy)) / 60_000 };
      fair.instructions = { ...instructionsOf(fair), phaseDeadlines: final === null ? [] : [{ phase: "final", deadline: final, reason: "" }] };
      const row = await rowOf(STUDY_DATE, STUDY_PRINTED_AT, { title: "Fair", startsAt: bst(14, 30), endsAt: "2026-10-25T16:00:00.000Z", printed: [fair] });
      expect(row?.slice(3, 6)).toEqual(times);
    });

    it("says no day beside the dash of a sheet that cannot be read, whose guests come the next day", async () => {
      const row = await rowOf(STUDY_DATE, STUDY_PRINTED_AT, {
        title: "Fair", startsAt: bst(14, 30), endsAt: "2026-10-25T16:00:00.000Z", unavailable: ["Fair layout"],
        timing: { eventStart: "2026-10-25T11:00:00.000Z", setupBy: bst(14, 30), bufferMinutes: 1290 },
      });
      expect(row?.slice(3, 6)).toEqual(["—", "—", "Sun 11:00"]);
    });
  });
});
