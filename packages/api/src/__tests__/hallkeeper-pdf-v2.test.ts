import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect } from "vitest";
import PDFDocument from "pdfkit";
import { EventInstructionsSchema, SCOTTISH_GANGWAY_GUIDANCE, ZONES, crowdedTradesHallDay, chairNotesOnPlan, planLabel, PLAN_NOTE_CHANGED, withPlannerNames, type EventInstructions, type GangwayReviewItem, type HallkeeperFloorPlan, type HallkeeperSheetV2 } from "@omnitwin/types";
import { generateSheetPdfV2, sheetCopyLine, sheetQrTarget } from "../services/hallkeeper-pdf-v2.js";
import { resolveTurnaroundRule } from "../services/calendar-conflicts.js";
import { deriveSheetTiming } from "../services/hallkeeper-sheet-v2-data.js";
import { brief, martynsLaw, setupPage } from "../services/sheet-pdf/blocks.js";
import { Flow, PAGE_OPTIONS } from "../services/sheet-pdf/flow.js";
import { registerSheetFonts } from "../services/sheet-pdf/fonts.js";
import { INK, PAGE } from "../services/sheet-pdf/style.js";
import { buildSheetPaperCheck } from "../services/sheet-paper-check.js";
import { renderMetrics, __resetMetricsForTests } from "../observability/metrics.js";
import { boardMeetingSheet, dressedDinnerSheet, emptyDraftSheet, longTextSheet, ONE_ALLERGY, oneAllergySheet, weddingSheet } from "./fixtures/hallkeeper-sheet-fixtures.js";
import { pdfImageCount, pdfPageContents, pdfPages, pdfRules, pdfText, pdfUprights, plainSpaces, type PdfLine } from "./helpers/pdf-text.js";
import { printedSetupLines, roomDisagreements, setupForm } from "./helpers/sheet-paper-reading.js";

// ---------------------------------------------------------------------------
// The hallkeeper sheet PDF, "the brief, then the room" (design:
// docs/superpowers/specs/2026-10-18-hallkeeper-sheet-redesign-design.md).
//
// These read the PDF's own content streams back (helpers/pdf-text.ts): the
// text a viewer shows, where it sits and how wide it runs. The fixtures go
// through the real manifest generator and floor-plan builder.
// ---------------------------------------------------------------------------

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 40;

const BASE_SHEET: HallkeeperSheetV2 = {
  config: { id: "00000000-0000-4000-8000-000000000001", name: "Anderson Wedding Reception", guestCount: 120, layoutStyle: "dinner-rounds" },
  venue: { name: "Trades Hall Glasgow", address: "85 Glassford St, Glasgow G1 1UH", logoUrl: null, timezone: "Europe/London" },
  space: { name: "Grand Hall", widthM: 21, lengthM: 10.5, heightM: 7 },
  timing: { eventStart: "2026-06-15T18:00:00.000Z", setupBy: "2026-06-15T16:30:00.000Z", bufferMinutes: 90 },
  instructions: null,
  phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: [{
    key: "furniture|Centre|6ft Round Table with 10 chairs|0", name: "6ft Round Table with 10 chairs", category: "table",
    qty: 8, afterDepth: 0, isAccessory: false, notes: "", positions: [],
  }] }] }],
  totals: { entries: [{ name: "6ft Round Table with 10 chairs", category: "table", qty: 8 }], totalRows: 1, totalItems: 8 },
  diagramUrl: null,
  webViewUrl: "http://localhost:5173/hallkeeper/cfg",
  generatedAt: "2026-04-16T10:00:00.000Z",
  approval: null,
};

/** From a line's name down to its first note on paper, in points, as it was before a line said what its tables are dressed with. */
const FROZEN_NAME_TO_NOTE = 11.58;

const EMPTY_INSTRUCTIONS: EventInstructions = {
  specialInstructions: "", dayOfContact: null, phaseDeadlines: [], accessNotes: "",
  accessibility: null, dietary: null, doorSchedule: null,
};

async function withPaperCheck(sheet: HallkeeperSheetV2, issued: boolean): Promise<HallkeeperSheetV2> {
  const issue = issued ? { snapshotId: "7a2b3c4d-5e6f-4a1b-9c2d-3e4f5a6b7c8d", version: sheet.approval?.version ?? 1, sourceHash: "ab".repeat(32) } : null;
  const paperCheck = await buildSheetPaperCheck("https://venviewer.com", sheet.config.id, issue);
  return paperCheck === null ? sheet : { ...sheet, paperCheck };
}

const textOf = (lines: readonly PdfLine[]): string => lines.map((line) => plainSpaces(line.text)).join(" ").replace(/\s+/gu, " ");
/** Footer runs sit on one baseline about 23 pt above the page's foot. */
const isFooter = (line: PdfLine): boolean => line.y > 18 && line.y < 30;
/** Body text keeps clear of the footer band: baselines at least 44 pt up. */
const BODY_FLOOR = 44;

function expectInsideMargins(pages: readonly (readonly PdfLine[])[]): void {
  for (const [index, page] of pages.entries()) {
    for (const line of page) {
      const where = `page ${String(index + 1)}: "${line.text.slice(0, 40)}"`;
      expect(Math.min(line.x, line.x2), where).toBeGreaterThanOrEqual(MARGIN - 1);
      expect(Math.max(line.x, line.x2), where).toBeLessThanOrEqual(PAGE_W - MARGIN + 1);
      if (!isFooter(line)) expect(Math.min(line.y, line.y2), where).toBeGreaterThanOrEqual(BODY_FLOOR);
      expect(Math.max(line.y, line.y2), where).toBeLessThan(PAGE_H - MARGIN + 6);
    }
  }
}

/** A sheet whose Martyn's Law record has every field at its maximum: taller than a page. */
function maxedMartynsSheet(): HallkeeperSheetV2 {
  const fill = (max: number): string => "Door team briefed at the side entrance before guests arrive. ".repeat(40).slice(0, max).trim();
  return { ...BASE_SHEET, instructions: { ...EMPTY_INSTRUCTIONS, protectedPremises: {
    responsiblePerson: fill(200),
    dutyLead: { name: fill(120), role: fill(120) },
    procedures: { evacuation: { briefed: true, note: fill(300) }, invacuation: { briefed: false, note: fill(300) }, lockdown: { briefed: true, note: fill(300) }, communication: { briefed: true, note: fill(300) } },
    briefingAt: "2026-06-15T16:30:00.000Z",
    doorSupervision: { arranged: true, note: fill(300) },
    notes: `${fill(1450)} Last words here.`,
  } } };
}

/** The wedding with `count` seats carrying a planner's note each. */
function withSeatNotes(count: number): HallkeeperSheetV2 {
  const base = weddingSheet();
  const plan = base.floorPlan;
  if (plan === null || plan === undefined) throw new Error("wedding fixture has a plan");
  const seats = new Set(plan.objects.filter((object) => object.category === "chair").slice(0, count).map((object) => object.objectId));
  let n = 0;
  return { ...base, floorPlan: { ...plan, objects: plan.objects.map((object) => {
    if (!seats.has(object.objectId)) return object;
    n += 1;
    return { ...object, note: `Seat ${String(n)}: guest needs the aisle side and a cushion; ask catering about the soup` };
  }) } };
}

function expectFooterOnEveryPage(pages: readonly (readonly PdfLine[])[], copyLine: string): void {
  for (const [index, page] of pages.entries()) {
    const footer = textOf(page.filter(isFooter));
    expect(footer, `page ${String(index + 1)}`).toContain(copyLine);
    expect(footer, `page ${String(index + 1)}`).toContain(`Page ${String(index + 1)} of ${String(pages.length)}`);
    expect(page.some((line) => !isFooter(line)), `page ${String(index + 1)} carries more than a footer`).toBe(true);
  }
}

describe("the four fixtures, laid out", () => {
  it("sets a full Grand Hall wedding on three pages at most, inside the margins", async () => {
    const sheet = await withPaperCheck(weddingSheet(), true);
    const pages = pdfPages(await generateSheetPdfV2(sheet));
    expect(pages.length).toBeLessThanOrEqual(3);
    expectFooterOnEveryPage(pages, sheetCopyLine(sheet));
    expectInsideMargins(pages);
  });

  it("puts the day on page 1: setup and ready-by times, guests, keep in view, the day in order and the store", async () => {
    // The day gained "08:00 Setup starts" (18 Nov 2026), so page 1 no longer
    // has room to point to the planner's words: they open page 2, under its
    // head (see "leads the setup page with the planner's words").
    const pages = pdfPages(await generateSheetPdfV2(await withPaperCheck(weddingSheet(), true)));
    const first = textOf(pages[0] ?? []);
    for (const words of ["HALLKEEPER SHEET · TRADES HALL GLASGOW", "Mackenzie–Ross wedding breakfast", "SETUP FROM 08:00", "READY BY 13:30", "GUESTS IN 14:30", "120",
      "KEEP IN VIEW", "Hearing loop in Centre", "2 nut-free", "Kirsty Mackenzie", "07700 900412",
      "THE DAY, IN ORDER", "08:00 Setup starts", "13:30 Room ready", "14:30 Guests in", "Sun 25 Oct", "Team briefing",
      "FROM THE STORE", "Chiavari Wedding Chair"]) {
      expect(first, words).toContain(words);
    }
    expect(first).toContain("Approved by Fiona Grant · v3, issued 22 Oct 16:12, printed 24 Oct 07:42");
  });

  it("draws the room with the planner's table names and numbered notes, then the setup in order", async () => {
    const text = pdfText(await generateSheetPdfV2(await withPaperCheck(weddingSheet(), true)));
    expect(text).toContain("THE ROOM · GRAND HALL");
    expect(text).toContain("Top table");
    expect(text).toContain("Table 5: severe peanut allergy at seat 4, catering has the card");
    expect(text).toContain("Drawn from the saved layout, looking down.");
    expect(text).toContain("SETUP, IN ORDER");
    expect(text.match(/Parquet Dance Floor Panel/gu)).toHaveLength(2); // store list and one setup line
    // One laid floor is one line, at the floor's middle (planner-qol E-13).
    expect(text).toContain("30 Parquet Dance Floor Panel Perimeter · Laid as one floor");
    // The chairs at the tables are a line of their own after the tables, as study D sets them; the count at each table
    // in brackets, where no list's comma can claim it, and none for the one top table (#443's review, HG3).
    expect(text).toContain("120 Chiavari Wedding Chair 110 at Tables 1–11 (10 each) · 10 at Top table");
    expect(text).not.toContain("chairs each");
    expect(text).toContain("Structure by 10:00 Band loads in at 10:15");
    expect(text).toContain("Final touches");
    expect(text).toContain("Room set by");
    expect(text).toContain("MARTYN'S LAW READINESS · PROMPTS ONLY");
  });

  it("sets a lean board meeting on two pages at most", async () => {
    const sheet = await withPaperCheck(boardMeetingSheet(), false);
    const pages = pdfPages(await generateSheetPdfV2(sheet));
    expect(pages.length).toBeLessThanOrEqual(2);
    expectFooterOnEveryPage(pages, sheetCopyLine(sheet));
    expectInsideMargins(pages);
    expect(pdfText(await generateSheetPdfV2(sheet))).toContain("Draft, printed 24 Oct 07:05 · not yet approved. Check with the duty manager before setting up.");
  });

  it("sets an empty draft on one page and says what is missing", async () => {
    const sheet = await withPaperCheck(emptyDraftSheet(), false);
    const pages = pdfPages(await generateSheetPdfV2(sheet));
    expect(pages).toHaveLength(1);
    const text = textOf(pages[0] ?? []);
    expect(text).toContain("No booking holds this room yet");
    expect(text).toContain("No plan was saved with this layout. Set the room from the list.");
    expect(text).toContain("Nothing is placed in this layout yet.");
    expect(text).toContain("None entered here.");
    expect(text).toContain("Nothing recorded for this event: responsible person, lead on duty, team briefing, door supervision and the four procedures are not set.");
  });

  it("flows every free-text field at its maximum across pages without losing a word", async () => {
    const sheet = await withPaperCheck(longTextSheet(), true);
    const pages = pdfPages(await generateSheetPdfV2(sheet));
    expectFooterOnEveryPage(pages, sheetCopyLine(sheet));
    expectInsideMargins(pages);
    const text = textOf(pages.flat());
    const ins = sheet.instructions;
    const fields = [
      ins?.specialInstructions, ins?.accessNotes, ins?.dietary?.otherAllergies, ins?.accessibility?.notes,
      ...(ins?.phaseDeadlines ?? []).map((deadline) => deadline.reason),
      ...(ins?.doorSchedule?.entries ?? []).flatMap((entry) => entry.events.map((event) => event.note)),
      ...(sheet.floorPlan?.objects ?? []).flatMap((object) => (object.note === undefined ? [] : [object.note])),
    ];
    expect(fields.length).toBeGreaterThan(10);
    for (const field of fields) {
      const tail = (field ?? "").slice(-40).replace(/\s+/gu, " ").trim();
      expect(tail.length).toBeGreaterThan(0);
      expect(text).toContain(tail);
    }
    expect(text).toContain("alexandria.montgomery-fitzwilliam@example.co.uk");
  });
});

describe("a note that several lines have in the same words", () => {
  /** What the setup prints from one of its lines to the next that is named. */
  function between(setup: string, from: string, to: string): string {
    const start = setup.indexOf(from);
    const end = setup.indexOf(to, start + from.length);
    expect(start, from).toBeGreaterThanOrEqual(0);
    expect(end, to).toBeGreaterThan(start);
    return setup.slice(start, end);
  }
  const setupOf = (pdf: Buffer): string => { const text = textOf(pdfPages(pdf).flat()); return text.slice(text.indexOf("SETUP, IN ORDER")); };
  /** The note under the number it wears on the plan, the same at each. */
  const NUMBERED = `1 ${ONE_ALLERGY}`;

  it("stands at each table that has it, at the chairs and at the cake table, and not at the linen", async () => {
    const pdf = await generateSheetPdfV2(await withPaperCheck(oneAllergySheet("dinner"), true));
    expect(setupForm(pdf)).toBe("own-page");
    const setup = setupOf(pdf);
    expect(between(setup, "1 6ft Trestle Table", "4 6ft Round Table")).toContain(NUMBERED);
    expect(between(setup, "4 6ft Round Table", "42 Chiavari Wedding Chair")).toMatch(new RegExp(`${NUMBERED}.*2 Keep the aisle side clear`, "u"));
    expect(between(setup, "42 Chiavari Wedding Chair", "1 Cake Cutting Table")).toContain(NUMBERED);
    expect(between(setup, "1 Cake Cutting Table", "Dress")).toContain(NUMBERED);
    expect(setup.split(ONE_ALLERGY)).toHaveLength(4 + 1);
    expect(setup).toContain("4 Black Round Table Linen");
  });

  it("stands at each table where the setup is short enough for page 1", async () => {
    const pdf = await generateSheetPdfV2(await withPaperCheck(oneAllergySheet("supper"), true));
    expect(setupForm(pdf)).toBe("under-brief");
    const setup = setupOf(pdf);
    expect(between(setup, "1 6ft Round Table", "1 6ft Trestle Table")).toContain(NUMBERED);
    expect(between(setup, "1 6ft Trestle Table", "Dress")).toContain(NUMBERED);
    expect(setup.split(ONE_ALLERGY)).toHaveLength(2 + 1);
  });

  it("stands among the plan's notes for a guest's chair on page 1, though another table's line has the same words", async () => {
    const pdf = await generateSheetPdfV2(await withPaperCheck(oneAllergySheet("guest at a supper"), true));
    expect(setupForm(pdf)).toBe("under-brief");
    const setup = setupOf(pdf);
    // Table 2 has no note of its own: which table the chair stands at, the approved sheet does not hold.
    expect(between(setup, "1 6ft Trestle Table", "1 Cake Cutting Table")).not.toContain(ONE_ALLERGY);
    expect(between(setup, "1 Cake Cutting Table", "NOTES ON THE PLAN")).toContain(NUMBERED);
    expect(setup.slice(setup.indexOf("NOTES ON THE PLAN"))).toContain(NUMBERED);
  });

  it("keeps the panel above it from saying that no need is recorded, on page 1 and on a setup page of its own", async () => {
    for (const [size, form] of [["guest at a supper", "under-brief"], ["dinner", "own-page"]] as const) {
      const pdf = await generateSheetPdfV2(await withPaperCheck({ ...oneAllergySheet(size), instructions: null }, true));
      expect(setupForm(pdf)).toBe(form);
      const text = textOf(pdfPages(pdf).flat());
      expect(text).toContain("None entered here. Read the setup's notes too.");
      expect(text).not.toContain("None recorded");
      expect(text).not.toContain("Read the notes too.");
    }
  });

  /** The sheet without a word that a planner typed on its pieces. */
  const unwritten = (sheet: HallkeeperSheetV2): HallkeeperSheetV2 => ({
    ...sheet, instructions: null,
    phases: sheet.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map((row) => ({ ...row, notes: "" })) })) })),
    floorPlan: sheet.floorPlan === null || sheet.floorPlan === undefined ? null : { ...sheet.floorPlan, objects: sheet.floorPlan.objects.map(({ note: _note, ...piece }) => piece) },
  });
  const ZEBRA = "Zebra allergy";
  it.each([
    ["the special instructions", { specialInstructions: ZEBRA }],
    ["the access notes", { accessNotes: ZEBRA }],
    ["a deadline's reason", { phaseDeadlines: [{ phase: "final", deadline: "2026-10-24T13:00:00.000Z", reason: ZEBRA }] }],
    ["a note beside a door's time", { doorSchedule: { entries: [{ label: "Side door", events: [{ at: "2026-10-24T12:00:00.000Z", kind: "open", note: ZEBRA }] }] } }],
    ["the note of a procedure that nobody has checked", { protectedPremises: { procedures: { evacuation: { note: ZEBRA } } } }],
    ["the note on door staff that nobody has set", { protectedPremises: { doorSupervision: { note: ZEBRA } } }],
    ["the notes on the premises", { protectedPremises: { notes: ZEBRA } }],
  ])("prints the planner's words that the panel sends to, and never says that nothing is recorded there: %s", async (_where, words) => {
    const pdf = await generateSheetPdfV2(await withPaperCheck({ ...unwritten(oneAllergySheet("supper")), instructions: EventInstructionsSchema.parse(words) }, true));
    const text = textOf(pdfPages(pdf).flat());
    expect(text).toContain("None entered here. Read the planner's notes too.");
    expect(text).toMatch(/Zebra\s+allergy/u);
    if ("protectedPremises" in words) expect(text).not.toContain("Nothing recorded for this event");
  });

  it("prints the name typed on a guest's chair among the plan's notes, with its number", async () => {
    for (const [size, form] of [["guest at a supper", "under-brief"], ["dinner", "own-page"]] as const) {
      const bare = unwritten(oneAllergySheet(size)), plan = bare.floorPlan;
      if (plan === null || plan === undefined) throw new Error("the evening has its plan");
      const guest = plan.objects.findIndex((piece) => piece.category === "chair");
      const pdf = await generateSheetPdfV2(await withPaperCheck({ ...bare, floorPlan: { ...plan, objects: plan.objects.map((piece, n) => (n === guest ? { ...piece, label: "Mrs Brown, wheelchair" } : piece)) } }, true));
      expect(setupForm(pdf)).toBe(form);
      const text = textOf(pdfPages(pdf).flat());
      expect(text).toContain("None entered here. Read the setup's notes too.");
      expect(text).toMatch(/1\s+Mrs\s+Brown,\s+wheelchair/u);
    }
  });

  it("points to the notes beside the panel's heading where a need is named, on that line and in no more room", async () => {
    const drawn = async (sheet: HallkeeperSheetV2) => pdfPages(await generateSheetPdfV2(await withPaperCheck(sheet, true)));
    const pages = await drawn(weddingSheet());
    const lines = pages[0] ?? [], heading = lines.find(({ text }) => plainSpaces(text) === "KEEP IN VIEW"), words = lines.find(({ text }) => plainSpaces(text) === "Read the notes too.");
    if (heading === undefined || words === undefined) throw new Error("page 1 has the panel and its pointer");
    expect(Math.abs(words.y - heading.y)).toBeLessThan(0.5);
    expect(words.x - heading.x2).toBeGreaterThan(13);
    // The panel beside the setup on page 2 is too narrow for both on one line: there they stand under the last need.
    const rail = pages[1] ?? [], [itsHeading, itsWords] = ["KEEP IN VIEW", "Read the notes too."].map((said) => rail.find(({ text }) => plainSpaces(text) === said));
    if (itsHeading === undefined || itsWords === undefined) throw new Error("page 2 has the panel and its pointer");
    expect(itsWords.x).toBeCloseTo(itsHeading.x, 1);
    expect(itsHeading.y - itsWords.y).toBeGreaterThan(100);
    // The same sheet with nobody's words on it: no pointer, and every other line of the panel where it stood.
    const wedding = weddingSheet();
    if (wedding.instructions === null || wedding.floorPlan === null || wedding.floorPlan === undefined) throw new Error("the wedding has its details and its plan");
    const bare: HallkeeperSheetV2 = {
      ...wedding,
      instructions: { ...wedding.instructions, specialInstructions: "", accessNotes: "", phaseDeadlines: wedding.instructions.phaseDeadlines.map((deadline) => ({ ...deadline, reason: "" })), doorSchedule: null, protectedPremises: null },
      phases: wedding.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map((row) => ({ ...row, notes: "" })) })) })),
      floorPlan: { ...wedding.floorPlan, objects: wedding.floorPlan.objects.map(({ note: _note, ...piece }) => piece) },
    };
    const plain = await drawn(bare);
    expect(textOf(plain.flat())).not.toContain("Read the notes too.");
    const meals = (of: typeof pages): number | undefined => (of[0] ?? []).find(({ text }) => text.startsWith("Other meals"))?.y;
    expect(meals(pages)).toBeCloseTo(meals(plain) ?? NaN, 1);
  });

  it("is said once for a guest's chair on page 1 when no other piece has it", async () => {
    const sheet = oneAllergySheet("guest at a supper");
    const setup = setupOf(await generateSheetPdfV2(await withPaperCheck({
      ...sheet,
      floorPlan: sheet.floorPlan === null || sheet.floorPlan === undefined ? null : { ...sheet.floorPlan, objects: sheet.floorPlan.objects.map((object) => (object.category === "chair" ? object : { ...object, note: undefined })) },
      phases: sheet.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map((row) => ({ ...row, notes: "" })) })) })),
    }, true)));
    expect(setup.slice(setup.indexOf("NOTES ON THE PLAN"))).toContain(NUMBERED);
    expect(setup.split(ONE_ALLERGY)).toHaveLength(1 + 1);
  });

  it("stands among the plan's notes for a guest's chair where the tables' lines have lost their chairs, and with them the chairs' line", async () => {
    const sheet = oneAllergySheet("dinner");
    const bare = (name: string): string => /^(.*) with \d+ chairs?$/u.exec(name)?.[1] ?? name;
    const setup = setupOf(await generateSheetPdfV2({ ...sheet, phases: sheet.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map((row) => ({ ...row, name: bare(row.name) })) })) })) }));
    expect(setup).not.toContain("42 Chiavari Wedding Chair");
    expect(setup.slice(setup.indexOf("NOTES ON THE PLAN"))).toContain(NUMBERED);
  });

  it("is said once at a line whose tables have it with a space more", async () => {
    const sheet = oneAllergySheet("supper");
    const spaced = ONE_ALLERGY.replace(" ", "  ");
    const setup = setupOf(await generateSheetPdfV2(await withPaperCheck({ ...sheet, phases: sheet.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone,
      rows: zone.rows.map((row) => (row.name === "6ft Trestle Table" ? { ...row, notes: `${ONE_ALLERGY} · ${spaced}` } : row)) })) })) }, true)));
    expect(between(setup, "1 6ft Trestle Table", "Dress").split(ONE_ALLERGY)).toHaveLength(1 + 1);
  });

  it("has the number at each guest's chair that the page finds it by, though the planner typed its spaces in several ways", async () => {
    const base = oneAllergySheet("dinner");
    const plan = base.floorPlan;
    if (plan === null || plan === undefined) throw new Error("the dinner has a plan");
    // Two tables and three guests, each note typed in its own way: with a space doubled, with a no-break space, and plainly.
    const [first, second] = plan.objects.filter((object) => object.name === "6ft Round Table");
    // On the south side of their tables, so that the paper, which numbers from the top row down, comes to them after the tables.
    const chairs = plan.objects.filter((object) => object.category === "chair" && object.z > 0.5).sort((a, b) => a.x - b.x);
    const typed = new Map<unknown, string>([[first, "Keep the aisle  clear"], [second, "Keep the aisle clear"],
      [chairs[0], "Sesame  allergy"], [chairs[1], "Uses a wheelchair"], [chairs[2], "Sesame\u00A0allergy"], [chairs[3], "Sesame allergy"]]);
    const sheet: HallkeeperSheetV2 = {
      ...base, floorPlan: { ...plan, objects: plan.objects.map((object) => ({ ...object, note: typed.get(object) })) },
      phases: base.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map((row) => ({ ...row, notes: "" })) })) })),
    };
    const pdf = await generateSheetPdfV2(sheet);
    // The plan's own numbers, read off the paper where they stand: 6 pt in the accent colour. A setup line's are smaller.
    const drawn = pdfPages(pdf).flat().filter((run) => /\+Inter\w*-SemiBold$/u.test(run.font) && Math.abs(run.size - 6) < 0.01 && run.color === INK.accent.toLowerCase());
    const noted = (sheet.floorPlan?.objects ?? []).filter((object) => object.note !== undefined);
    expect(drawn).toHaveLength(noted.length);
    const floor = plansOn(pdf)[0]?.floor ?? { left: 0, top: 0, right: 0, bottom: 0 }, xs = plan.outline.map(({ x }) => x), zs = plan.outline.map(({ z }) => z);
    const onPaper = new Map(noted.map((object) => {
      const x = floor.left + (object.x - Math.min(...xs)) / (Math.max(...xs) - Math.min(...xs)) * (floor.right - floor.left), y = floor.top + (object.z - Math.min(...zs)) / (Math.max(...zs) - Math.min(...zs)) * (floor.bottom - floor.top);
      const away = (run: PdfLine): number => Math.hypot((run.x + run.x2) / 2 - x, PAGE_H - run.y - run.size * 0.36 - y);
      return [object.objectId, Number([...drawn].sort((a, b) => away(a) - away(b))[0]?.text)];
    }));

    const onPage = chairNotesOnPlan(sheet);
    expect(onPage.map(({ note, chairs: at }) => [note, at.length])).toEqual([["Sesame allergy", 3], ["Uses a wheelchair", 1]]);
    for (const { number, note, chairs: at } of onPage) {
      expect(at.map((objectId) => onPaper.get(objectId)), note).toEqual(at.map(() => number));
      expect(setupOf(pdf), note).toContain(`${String(number)} ${note}`);
    }
    // The two tables' notes print as one, so the guests' begin at 2.
    expect(onPage.map(({ number }) => number)).toEqual([2, 3]);
  });

  describe("what is typed on a chair", () => {
    const CHAIR = "Chiavari Wedding Chair";
    type Typed = (n: number) => { label?: string; note?: string };
    const chairAt = (n: number, x: number, z: number, words: ReturnType<Typed>, rotationY = 0) => ({
      objectId: `00000000-0000-4000-8000-${(4096 + n).toString(16).padStart(12, "0")}`, assetDefinitionId: "22222222-2222-4222-8222-222222222222", name: CHAIR, category: "chair",
      x, z, rotationY, scale: 1, widthM: 0.42, depthM: 0.45, collisionType: "box" as const, ...words,
    });
    /** A recital: rows of ten, one line for them all, with what somebody typed on some chairs. They stand as chairs in rows do, their middles 0.55 m apart, square to the room or turned. */
    const recital = (count: number, typed: Typed, { apart = 0.55, behind = 0.8, turn = 0 }: { apart?: number; behind?: number; turn?: number } = {}): HallkeeperSheetV2 => {
      const c = Math.cos(turn), s = Math.sin(turn);
      const objects = Array.from({ length: count }, (_, n) => {
        const x = ((n % 10) - 4.5) * apart, z = Math.floor(n / 10) * behind - (turn === 0 ? 4.6 : 3);
        return chairAt(n, x * c + z * s, z * c - x * s, typed(n), turn);
      });
      const each = (words: readonly (string | undefined)[]): string[] => [...new Set(words.flatMap((word) => (word === undefined ? [] : [word])))];
      const labels = each(objects.map(({ label }) => label));
      return { ...BASE_SHEET, phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: [{
        key: "chairs", name: CHAIR, category: "chair", qty: count, afterDepth: 0, isAccessory: false, notes: each(objects.map(({ note }) => note)).join(" · "), ...(labels.length === 0 ? {} : { labels }),
        positions: objects.map(({ objectId, x, z }) => ({ objectId, x, z, rotationY: 0 })),
      }] }] }], floorPlan: { coordinateSpace: "real_m_v1", outline: [{ x: -10.5, z: -5.25 }, { x: 10.5, z: -5.25 }, { x: 10.5, z: 5.25 }, { x: -10.5, z: 5.25 }], objects } };
    };
    /** A dinner at round tables of ten in four rows, where a chair has no line of its own. */
    const dinner = (tables: number, typed: Typed): HallkeeperSheetV2 => {
      const across = Math.ceil(tables / 3), places = Array.from({ length: tables }, (_, n) => ({ x: ((n % across) - (across - 1) / 2) * 3.6, z: (Math.floor(n / across) - 1) * 3.4 }));
      const rounds = places.map(({ x, z }, n) => ({
        objectId: `00000000-0000-4000-8000-${(256 + n).toString(16).padStart(12, "0")}`, assetDefinitionId: "33333333-3333-4333-8333-333333333333", name: "6ft Round Table", category: "table",
        x, z, rotationY: 0, scale: 1, widthM: 1.83, depthM: 1.83, collisionType: "cylinder" as const, label: `Table ${String(n + 1)}`,
      }));
      const chairs = places.flatMap(({ x, z }, table) => Array.from({ length: 10 }, (_, seat) => {
        const turn = seat * Math.PI / 5;
        return chairAt(table * 10 + seat, x + 1.2 * Math.cos(turn), z + 1.2 * Math.sin(turn), typed(table * 10 + seat), Math.PI / 2 - turn);
      }));
      return { ...recital(0, () => ({})), phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: [{
        key: "tables", name: "6ft Round Table with 10 chairs", category: "table", qty: tables, afterDepth: 0, isAccessory: false, notes: "", labels: rounds.map(({ label }) => label),
        positions: rounds.map(({ objectId, x, z }) => ({ objectId, x, z, rotationY: 0 })),
      }] }] }], floorPlan: { coordinateSpace: "real_m_v1", outline: [{ x: -10.5, z: -5.25 }, { x: 10.5, z: -5.25 }, { x: 10.5, z: 5.25 }, { x: -10.5, z: 5.25 }], objects: [...rounds, ...chairs] } };
    };
    /** The sheet as it is read: a name that was typed on a chair is among its words. */
    const withNames = withPlannerNames;
    /** The same sheet after somebody moved chairs: by as much as is said of each, in metres. */
    function moved(by: (n: number) => readonly [number, number]): (sheet: HallkeeperSheetV2) => HallkeeperSheetV2 {
      return (sheet) => {
        const plan = sheet.floorPlan;
        if (plan === null || plan === undefined) return sheet;
        let n = -1;
        return { ...sheet, floorPlan: { ...plan, objects: plan.objects.map((piece) => { if (piece.category !== "chair") return piece; n += 1; const [x, z] = by(n); return { ...piece, x: piece.x + x, z: piece.z + z }; }) } };
      };
    }
    const FIRST = ["Gregor", "Isla", "Noël", "Mairi", "Callum", "Eilidh", "Rory", "Ailsa", "Struan", "Morag", "Fergus", "Catriona"], LAST = ["Murray", "Fraser", "Reid", "Blair", "Dunn", "Orr", "Boyd", "Hume", "Laing", "Kerr", "Baird", "Gunn", "Ross"];
    const guest = (n: number): string => `${FIRST[n % 12] ?? ""} ${LAST[Math.floor(n / 12)] ?? ""}`;
    /** Where a page prints a number of the plan's: 6 pt in the accent colour. */
    const numberRuns = (page: readonly PdfLine[]): PdfLine[] => page.filter((run) => /SemiBold$/u.test(run.font) && Math.abs(run.size - 6) < 0.01 && run.color === INK.accent.toLowerCase());
    const planNumbers = (page: readonly PdfLine[]): string[] => numberRuns(page).map(({ text }) => text);

    const far = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.hypot(a.x - b.x, a.y - b.y);
    /** The seating plan's page, or -1. */
    const seatingPage = (pages: readonly (readonly PdfLine[])[]): number => pages.findIndex((page) => page.some(({ text }) => text.startsWith("SEATING PLAN \u00B7")));

    /**
     * A page's plan as somebody reads it: where every chair is, the numbers with
     * their middles, and the lines, each from a chair's middle to its number.
     * Which way the room lies is read off the walls' names.
     */
    const planRead = (sheet: HallkeeperSheetV2, pdf: Buffer, page = 0) => {
      const plan = plansOn(pdf)[page], floor = plan?.floor ?? { left: 0, top: 0, right: 0, bottom: 0 }, runs = pdfPages(pdf)[page] ?? [];
      const above = [...runs].filter(({ text }) => /^(?:NORTH|EAST|SOUTH|WEST) WALL$/u.test(text)).sort((a, b) => b.y - a.y)[0]?.text;
      const chairs = (sheet.floorPlan?.objects ?? []).filter(({ category }) => category === "chair").map(({ objectId, x, z, note, label }) => {
        const across = (x + 10.5) / 21, down = (z + 5.25) / 10.5, [right, low] = above === "WEST WALL" ? [1 - down, across] : [across, down];
        return { id: objectId, words: note ?? label, x: floor.left + right * (floor.right - floor.left), y: floor.top + low * (floor.bottom - floor.top) };
      });
      return {
        above, chairs, digits: numberRuns(runs).map((run) => ({ number: Number(run.text), x: (run.x + run.x2) / 2, y: PAGE_H - run.y - run.size * 0.36 })),
        lines: [...(pdfPageContents(pdf)[page] ?? "").matchAll(/(-?[\d.]+) (-?[\d.]+) m\n(-?[\d.]+) (-?[\d.]+) l\n0\.5 w\n/gu)].map((match) => ({ from: { x: Number(match[1]), y: Number(match[2]) }, to: { x: Number(match[3]), y: Number(match[4]) } })),
        rings: (plan?.markers ?? []).map((ring) => ({ x: (ring.left + ring.right) / 2, y: (ring.top + ring.bottom) / 2 })),
        /** The chairs that are as near to a point as any. */
        nearest: (point: { x: number; y: number }): readonly string[] => { const least = Math.min(...chairs.map((chair) => far(chair, point))); return chairs.filter((chair) => far(chair, point) < least + 0.2).map(({ id }) => id); },
      };
    };

    /** What is printed under a number in the lists from the seating plan's page on, or from another: the words that follow it on its line, and on the lines below that have no number. */
    const listed = (pdf: Buffer, from = seatingPage(pdfPages(pdf))): ReadonlyMap<number, string> => {
      const pages = pdfPages(pdf), words = new Map<number, string>();
      for (const page of from < 0 ? [] : pages.slice(from)) {
        const seats = page.filter((run) => Math.abs(run.size - 8.4) < 0.01), said = seats.filter((run) => run.color !== INK.accent.toLowerCase());
        const numbers = page.filter((run) => /^\d+$/u.test(run.text) && run.color === INK.accent.toLowerCase() && Math.abs(run.size - 6) > 0.01);
        for (const number of numbers) {
          const own = said.filter((run) => run.x > number.x && run.x - number.x2 < 18 && Math.abs(run.y - number.y) < 4).sort((a, b) => a.x - b.x)[0];
          if (own === undefined) continue;
          const line = said.filter((run) => Math.abs(run.y - own.y) < 0.5 && run.x >= own.x && run.x < own.x + 150 && !numbers.some((other) => other !== number && Math.abs(other.y - number.y) < 1 && other.x > number.x && other.x < run.x));
          words.set(Number(number.text), plainSpaces(textOf(line)));
        }
      }
      return words;
    };

    /**
     * The seating plan read as whoever lays the place cards reads it: from every
     * number to its chair, which it stands on or has a line to, and from the
     * number to its words in the list. What does not agree with what somebody
     * typed on that chair is told, and so is a chair whose words have no number.
     */
    const seatedWrong = (sheet: HallkeeperSheetV2, pdf: Buffer): readonly string[] => {
      const { chairs, digits, lines, nearest } = planRead(sheet, pdf, seatingPage(pdfPages(pdf))), words = listed(pdf), typed = new Map(chairs.map(({ id, words: own }) => [id, own])), told = new Set<string>();
      const wrong = digits.flatMap((digit) => {
        const line = lines.find(({ to }) => far(to, digit) < 7), id = nearest(line?.from ?? digit).join(), says = words.get(digit.number);
        told.add(id);
        return says !== undefined && typed.get(id) !== undefined && says.startsWith(plainSpaces(typed.get(id) ?? "").slice(0, 20)) ? [] : [`${String(digit.number)} ${String(says)} at the chair of ${String(typed.get(id))}`];
      });
      return [...wrong, ...chairs.filter(({ id, words: own }) => own !== undefined && !told.has(id)).map(({ words: own }) => `${String(own)} has no number`)];
    };
    /** Every ring is that of the chair nearest to it, or has a line from its chair; and no two of them touch. */
    const expectRingsOnTheirOwn = (sheet: HallkeeperSheetV2, pdf: Buffer, count: number): void => {
      const { digits, lines, rings, nearest } = planRead(sheet, pdf), notes = chairNotesOnPlan(sheet);
      expect(rings).toHaveLength(count);
      for (const [index, ring] of rings.entries()) {
        const number = digits.find((one) => far(one, ring) < 1.5)?.number, own = notes.find((note) => note.number === number)?.chairs ?? [];
        // A line ends at the ring's edge or its middle, and starts in the middle of a chair.
        const tied = lines.filter(({ to }) => far(to, ring) < 5.5).map(({ from }) => nearest(from).join());
        expect(tied.length > 0 ? tied : nearest(ring), `${String(number)}: the chair that its ring is read for`).toEqual([own.find((id) => (tied.length > 0 ? tied : nearest(ring)).includes(id))]);
        for (const other of rings.slice(index + 1)) expect(far(ring, other), `ring ${String(number)} and another`).toBeGreaterThan(10.7);
      }
    };
    /** No line passes over another number, nor over the middle of another chair that has words: there it would read as that one's. */
    const expectLinesClear = (sheet: HallkeeperSheetV2, pdf: Buffer): void => {
      const { chairs, lines } = planRead(sheet, pdf), worded = new Set(chairNotesOnPlan(sheet).flatMap(({ onPlan, chairs: own }) => (onPlan ? own : []))), drawn = numberRuns(pdfPages(pdf)[0] ?? []);
      for (const { from, to } of lines) {
        const way = Array.from({ length: 41 }, (_, step) => ({ x: from.x + (to.x - from.x) * step / 40, y: from.y + (to.y - from.y) * step / 40 }));
        const over = chairs.filter((chair) => worded.has(chair.id) && far(chair, from) > 0.5 && way.some((point) => far(point, chair) < 2.2));
        const through = drawn.filter((run) => way.slice(0, -2).some(({ x, y }) => x > run.x && x < run.x2 && Math.abs(y - (PAGE_H - run.y - run.size * 0.36)) < 2.4));
        expect([over.length, through.map(({ text }) => text)], `the line from ${from.x.toFixed(1)}, ${from.y.toFixed(1)}`).toEqual([0, []]);
      }
    };
    /** No two numbers of a plan touch, or one could be read for the other. */
    const expectApart = (page: readonly PdfLine[]): void => {
      const drawn = numberRuns(page);
      for (const [index, one] of drawn.entries()) for (const other of drawn.slice(index + 1)) {
        expect(Math.abs(one.y - other.y) < 5 && one.x < other.x2 + 1 && other.x < one.x2 + 1, `${one.text} and ${other.text}`).toBe(false);
      }
    };

    it("sends a reader to the seating plan from every note whose number has no room on page 1, and has them all there, in a block with a need on every seat", async () => {
      const sheet = recital(100, (n) => ({ note: `Need ${guest(n)}` }), { apart: 0.5, behind: 0.57 }), pdf = await generateSheetPdfV2(sheet), text = textOf(pdfPages(pdf).flat()), drawn = new Set(planRead(sheet, pdf).digits.map(({ number }) => number));
      expect(drawn.size).toBeLessThan(100);
      for (const { number, note } of chairNotesOnPlan(sheet)) expect(text.includes(`${String(number)} ${note} (see the seating plan)`), note).toBe(!drawn.has(number ?? 0));
      expect(planRead(sheet, pdf, seatingPage(pdfPages(pdf))).digits).toHaveLength(100);
      expect(seatedWrong(sheet, pdf)).toEqual([]);
      // Nothing is worked out of where a chair stands, so nothing of it is told.
      expect(text).not.toMatch(/\b[Rr]ow \d|from the left|(?:right|left) of \d/u);
    });

    it.each<[string, number, string]>([["three reserved rows", 30, "Reserved"], ["six reserved rows", 60, "Reserved"], ["three rows of one need", 30, "Vegetarian"]])("draws the one allergy's number at her chair before those of %s, and has every one of them on the seating plan", async (_hall, many, words) => {
      const sheet = recital(100, (n) => (n === 14 ? { label: "Anna Reid", note: "Nut allergy" } : n < many ? { note: words } : {})), pdf = await generateSheetPdfV2(sheet), { digits, rings } = planRead(sheet, pdf);
      expect(digits.filter(({ number }) => number === 2)).toHaveLength(1);
      expectRingsOnTheirOwn(sheet, pdf, rings.length);
      expect(digits.filter(({ number }) => number === 1).length).toBeLessThan(many - 1);
      const text = textOf(pdfPages(pdf).flat()), seats = planRead(sheet, pdf, seatingPage(pdfPages(pdf))).digits;
      expect(text).toContain(`1 ${words} (see the seating plan)`);
      expect(text).toContain(`1 ${words} (${String(many - 1)} chairs)`);
      expect([seats.filter(({ number }) => number === 1).length, seats.filter(({ number }) => number === 2).length]).toEqual([many - 1, 1]);
    });

    it("draws the numbers of the needs that one guest has before those of a need that thirty have, each beside a name", async () => {
      const ONE_EACH = new Map([[11, "Nut allergy"], [14, "Coeliac"], [17, "Uses a wheelchair"], [22, "Hearing loop"]]);
      const sheet = recital(100, (n) => (n < 30 ? { label: guest(n), note: ONE_EACH.get(n) ?? "Vegetarian" } : {})), pdf = await generateSheetPdfV2(sheet), { digits, rings } = planRead(sheet, pdf);
      expectRingsOnTheirOwn(sheet, pdf, rings.length);
      expect(digits.length).toBeLessThan(30);
      const own = chairNotesOnPlan(sheet).filter(({ note }) => !note.endsWith("Vegetarian")).map(({ number }) => number);
      expect(own.filter((number) => !digits.some((drawn) => drawn.number === number))).toEqual([]);
    });

    const BROWNS = ["Uses a wheelchair", "Nut allergy", "Booster seat", "Coeliac"];
    const family: Typed = (n) => (n >= 23 && n <= 26 ? { label: `${["Mary", "John", "Leo", "Ada"][n - 23] ?? ""} Brown`, note: BROWNS[n - 23] ?? "" } : n === 35 ? { label: "Tom Reid", note: "Hearing loop" } : {});
    const couple: Typed = (n) => (n === 23 ? { label: "Mrs Brown", note: "Uses a wheelchair" } : n === 24 ? { label: "Mr Brown" } : {});
    const everybody = (every: number): Typed => (n) => ({ label: guest(n), ...(n % every === 5 ? { note: "Uses a wheelchair" } : {}) });
    it.each<[string, HallkeeperSheetV2, number]>([
      // Six couples among 120 guests, and in two of them one has a need.
      ["a couple in every other row", recital(120, (n) => (n % 20 === 3 ? { label: guest(n), ...(n % 60 === 3 ? { note: "Uses a wheelchair" } : {}) } : n % 20 === 4 ? { label: guest(n) } : {})), 2],
      ["a couple in rows", recital(40, couple), 1], ["a couple in the planner's own block of chairs", recital(40, couple, { apart: 0.57, behind: 0.57 }), 1],
      ["a family of four, each with a need, in rows", recital(40, family), 5], ["the same family in a block", recital(40, family, { apart: 0.57, behind: 0.57 }), 5],
      ["a name on every seat of rows", recital(120, everybody(17)), 7], ["the same in a block", recital(120, everybody(17), { apart: 0.55, behind: 0.57 }), 7],
      ["rows that are turned by 30 degrees", recital(80, everybody(17), { turn: Math.PI / 6 }), 5], ["a dinner for 150", dinner(15, everybody(17)), 9],
    ])("puts every ring on its own chair, or at the end of a line from it: %s", async (_hall, sheet, rings) => {
      const pdf = await generateSheetPdfV2(sheet);
      expectRingsOnTheirOwn(sheet, pdf, rings);
      expectLinesClear(sheet, pdf);
      expectApart(pdfPages(pdf)[0] ?? []);
      if (seatingPage(pdfPages(pdf)) > 0) expect(seatedWrong(withNames(sheet), pdf)).toEqual([]);
    });

    // Who has a need and who has a name in three rows of a hundred chairs.
    it.each<[string, (n: number) => boolean, (n: number) => boolean, number, number, number]>([
      ["in rows", (n) => n % 3 === 0 || n % 5 === 1, (n) => n % 5 > 2, 0, 0, 13], ["in rows that are turned", (n) => n % 4 === 0 || n % 9 === 1, (n) => n % 9 === 3 || n % 9 === 4, 30, Math.PI / 6, 10],
    ])("keeps the numbers of needs and names that sit beside each other clear of each other's lines and chairs: %s", async (_hall, need, name, from, turn, needs) => {
      const typed: Typed = (n) => (n < from || n >= from + 30 ? {} : need(n) ? { label: guest(n), note: "Nut allergy" } : name(n) ? { label: guest(n) } : {});
      const sheet = recital(100, typed, { turn }), pdf = await generateSheetPdfV2(sheet), { chairs, digits, lines } = planRead(sheet, pdf);
      expectRingsOnTheirOwn(sheet, pdf, needs);
      expectLinesClear(sheet, pdf);
      expect(lines.length).toBeGreaterThan(0);
      // Each stands on its own chair, or on the floor: there is some within reach.
      const own = new Map(chairNotesOnPlan(sheet).map((entry) => [entry.number, entry.chairs]));
      expect(digits.filter((one) => chairs.some((chair) => far(chair, one) < 3.4 && own.get(one.number)?.includes(chair.id) !== true)).map(({ number }) => number)).toEqual([]);
    });

    it("says what a line from a number is, where there is one, and leaves a note on a chair with room round it at its corner", async () => {
      const alone = recital(10, (n) => (n === 5 ? { note: "Nut allergy" } : {}), { apart: 1.4 }), pdf = await generateSheetPdfV2(alone);
      const { rings: [ring], chairs } = planRead(alone, pdf), own = chairs[5];
      expect(ring === undefined || own === undefined ? 0 : far(ring, own)).toBeGreaterThan(4);
      expectRingsOnTheirOwn(alone, pdf, 1);
      const LINE = "A line leads from a number to its chair.";
      expect(textOf(pdfPages(pdf).flat())).not.toContain(LINE);
      expect(textOf(pdfPages(await generateSheetPdfV2(recital(40, family))).flat())).toContain(LINE);
    });

    it("has the one allergy under number 1, in the one ring, in a hall whose list nobody can read as names", async () => {
      const typed: Typed = (n) => ({ label: `Guest ${String(n + 1)}`, ...(n === 67 ? { note: "Nut allergy, has an epi-pen" } : {}) });
      const sheet = recital(120, typed), pdf = await generateSheetPdfV2(sheet), text = textOf(pdfPages(pdf).flat());
      expect(text).toContain("1 Guest 68: Nut allergy, has an epi-pen");
      expect(text).toContain("WORDS ON CHAIRS THAT MAY BE MORE THAN A NAME \u00B7 119 Read each one: it can ask for something. 2 Guest 1 3 Guest 2 4 Guest 3");
      expect(text).toContain("Copper numbers: notes, with the setup.");
      expectRingsOnTheirOwn(sheet, pdf, 1);
      expect(planNumbers(pdfPages(pdf)[0] ?? [])).toEqual(["1"]);
      expect(seatedWrong(withNames(sheet), pdf)).toEqual([]);
    });

    it("prints the words that may be more than a name before the names, and both after the notes", async () => {
      const typed: Record<number, ReturnType<Typed>> = { 2: { label: "Isla Fraser" }, 5: { label: "Speaker 1" }, 12: { label: "Anna + 1" }, 24: { label: "Gregor Murray" }, 31: { label: "Tom Reid, vegan" } };
      const text = textOf(pdfPages(await generateSheetPdfV2(recital(40, (n) => typed[n] ?? {}))).flat());
      const places = ["1 Tom Reid, vegan", "WORDS ON CHAIRS THAT MAY BE MORE THAN A NAME \u00B7 2 Read each one: it can ask for something. 2 Speaker 1 3 Anna + 1", "NAMES ON CHAIRS \u00B7 2 A need can be typed as a name. Read these too. 4 Isla Fraser 5 Gregor Murray"].map((words) => text.indexOf(words));
      expect(places.every((at) => at > -1), JSON.stringify(places)).toBe(true);
      expect([...places].sort((a, b) => a - b)).toEqual(places);
      expect(text).toContain("Copper numbers, with the setup: notes in a ring, names and other words on chairs without one.");
    });

    it("numbers the names of a dinner for 150 table by table, and leaves page 1's plan to the needs", async () => {
      const sheet = dinner(15, (n) => ({ label: `${guest(n)}${n % 25 === 7 ? ", nut allergy" : ""}` })), pdf = await generateSheetPdfV2(sheet), pages = pdfPages(pdf);
      expect(planNumbers(pages[0] ?? []).sort()).toEqual(["1", "2", "3", "4", "5", "6"]);
      expect(seatedWrong(withNames(sheet), pdf)).toEqual([]);
      // The dinner's chairs are counted from the east: the first past the north is the ninth.
      const names = Array.from({ length: 150 }, (_, n) => Math.floor(n / 10) * 10 + (n + 8) % 10).filter((n) => n % 25 !== 7).map(guest), words = listed(pdf);
      expect(names.map((_name, n) => words.get(n + 7))).toEqual(names);
      const text = textOf(pages.flat());
      expect(text).toContain("What is typed on single chairs is listed with the seating plan, after the setup. A need can be typed as a name.");
      expect(text).toContain("NAMES ON CHAIRS \u00B7 144 A need can be typed as a name. Read these too.");
      expectInsideMargins(pages);
    });

    it.each<[string, (sheet: HallkeeperSheetV2) => HallkeeperSheetV2]>([
      ["a chair drawn back from its table", moved((n) => (n === 23 ? [0, 0.5] : [0, 0]))], ["a chair that somebody put at the next table", moved((n) => (n === 23 ? [1.1, 0.4] : [0, 0]))],
      ["a table moved with its chairs", moved((n) => (n >= 20 && n < 30 ? [0.7, 0.3] : [0, 0]))], ["chairs pushed everywhere", moved((n) => [((n * 7) % 5 - 2) * 0.08, ((n * 11) % 5 - 2) * 0.08])],
    ])("leads from every number to the chair with its words: %s", async (_what, after) => {
      for (const hall of [dinner(6, (n) => ({ label: guest(n) })), recital(60, (n) => ({ label: guest(n), ...(n % 13 === 4 ? { note: "Uses a wheelchair" } : {}) }))]) {
        const sheet = after(hall), pdf = await generateSheetPdfV2(sheet);
        expect(listed(pdf).size).toBe(60);
        expect(seatedWrong(withNames(sheet), pdf)).toEqual([]);
      }
    });

    it("prints the seating plan on a page of its own, the long way up, with its walls where they are", async () => {
      const sheet = recital(60, (n) => ({ label: guest(n) })), pdf = await generateSheetPdfV2(sheet), pages = pdfPages(pdf), page = seatingPage(pages), runs = pages[page] ?? [], floor = plansOn(pdf)[page]?.floor;
      if (floor === undefined) throw new Error("the seating plan is drawn");
      expect(floor.bottom - floor.top).toBeGreaterThan(1.9 * (floor.right - floor.left));
      const wall = (name: string): { x: number; y: number } => { const run = runs.find(({ text }) => text === `${name} WALL`); return { x: run?.x ?? NaN, y: PAGE_H - (run?.y ?? NaN) }; };
      expect([wall("WEST").y < floor.top, wall("EAST").y > floor.bottom, wall("NORTH").x > floor.right, wall("SOUTH").x < floor.left]).toEqual([true, true, true, true]);
      expect(plainSpaces(textOf(runs))).toContain("Each number is at its chair, and its words are in the list after this plan. The room is turned a quarter: its north wall is on the right.");
      // It can be handed on alone: nothing of the setup or the sign-off is on it.
      expect(textOf(runs)).not.toMatch(/SETUP, IN ORDER|SIGN OFF|NAMES ON CHAIRS/u);
      expect(textOf(pages[0] ?? [])).toContain("The seating plan, after the setup, has the numbers of the chairs with words on them.");
    });

    it("gives no page to the one sentence that sends a reader to the seating plan", async () => {
      // So many notes that the setup's page is full.
      for (const notes of [36, 38, 40, 42, 44]) {
        const pages = pdfPages(await generateSheetPdfV2(recital(100, (n) => (n < notes ? { label: guest(n), note: `Need ${String(n)}` } : n < notes + 20 ? { label: guest(n) } : {})))), said = pages.findIndex((page) => textOf(page).includes("is listed with the seating plan"));
        expect(textOf(pages[said] ?? []), String(notes)).toContain("SETUP, IN ORDER");
      }
    });

    it("prints a long name whole, on the lines beside its number, and nothing of the list over anything else of it", async () => {
      const long = "Alexandra Featherstonehaugh-Cholmondeley of the Incorporation of Bonnetmakers", base = dinner(3, (n) => ({ label: n === 12 ? long : guest(n) }));
      const pages = pdfPages(await generateSheetPdfV2(base)), text = textOf(pages.flat());
      for (const word of long.split(" ")) expect(text).toContain(word);
      expectInsideMargins(pages);
      for (const page of pages) for (const [index, one] of page.entries()) for (const other of page.slice(index + 1)) {
        if (/Inter/u.test(one.font) && Math.abs(one.size - 8.4) < 0.01 && Math.abs(other.size - 8.4) < 0.01) expect(Math.abs(one.y - other.y) < 8 && one.x < other.x2 - 0.5 && other.x < one.x2 - 0.5, `${one.text} and ${other.text}`).toBe(false);
      }
    });

    it("prints a hall with a name on every seat by number, each name once and whole on a line, after the one need among them", async () => {
      const typed: Typed = (n) => (n === 77 ? { label: "Anna Boyd, nut allergy" } : { label: guest(n) }), pdf = await generateSheetPdfV2(await withPaperCheck(recital(120, typed), true)), pages = pdfPages(pdf), text = textOf(pages.flat()), words = listed(pdf);
      expect(words.get(1)).toBe("Anna Boyd, nut allergy");
      expect(Array.from({ length: 119 }, (_, n) => words.get(n + 2))).toEqual(Array.from({ length: 120 }, (_, n) => n).filter((n) => n !== 77).map(guest));
      expect(text.indexOf("NAMES ON CHAIRS \u00B7 119")).toBeGreaterThan(text.indexOf("1 Anna Boyd, nut allergy"));
      expect(planNumbers(pages[0] ?? [])).toEqual(["1"]);
      expect(seatedWrong(withNames(recital(120, typed)), pdf)).toEqual([]);
      expectInsideMargins(pages);
    });

    it("says where the names are on a sheet whose setup is short enough for page 1 as well, and has the list with the setup where the plan there has every number", async () => {
      for (const [count, page] of [[16, 1], [12, -1]] as const) {
        const { floorPlan } = recital(16, (n) => (n === 14 ? { label: guest(n), note: "Uses a wheelchair" } : n < count ? { label: guest(n) } : {}));
        if (floorPlan === null || floorPlan === undefined) throw new Error("the recital has a plan");
        // In a narrow room the plan leaves the space for it.
        const pdf = await generateSheetPdfV2({ ...dinner(1, () => ({})), floorPlan: { ...floorPlan, outline: floorPlan.outline.map(({ x, z }) => ({ x, z: Math.min(z, 0) })) } }), pages = pdfPages(pdf), first = textOf(pages[0] ?? []);
        expect([setupForm(pdf), seatingPage(pages)]).toEqual(["under-brief", page]);
        expect(first.includes("What is typed on single chairs is listed with the seating plan"), String(count)).toBe(count === 16);
        expect(first.includes(`2 ${guest(0)} 3 ${guest(1)} 4 ${guest(2)}`), String(count)).toBe(count === 12);
      }
    });

    it("says at the number of a chair's note that the venue has changed it, prints the old words nowhere, and keeps the name beside it", async () => {
      const chairs = recital(40, (n) => (n === 13 ? { note: "Uses a wheelchair" } : n === 27 ? { label: "Mrs Brown", note: "Nut allergy" } : {}));
      const sheet: HallkeeperSheetV2 = {
        ...chairs, phases: chairs.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map((row) => ({ ...row, notes: "Leave all chairs in." })) })) })),
        lineChanges: { version: 1, eventId: null, mayChange: false, otherPlans: [], lines: [{ rowKey: "chairs", onPlan: 40, noteChanged: true }], made: [] },
      };
      const text = textOf(pdfPages(await generateSheetPdfV2(sheet)).flat());
      for (const words of [`1 ${PLAN_NOTE_CHANGED}`, `2 Mrs Brown: ${PLAN_NOTE_CHANGED}`, "Leave all chairs in."]) expect(text).toContain(words);
      expect(text).not.toMatch(/Uses a wheelchair|Nut allergy/u);
    });

    it("says what an empty box is, once, where it prints one, and keeps a number apart from letters that are written from the right", async () => {
      const BOX = "An empty box is a letter or a sign that this paper cannot print. The page on the screen has the words.";
      const hall = async (last: Typed): Promise<{ readonly text: string; readonly seats: ReadonlyMap<number, string> }> => { const pdf = await generateSheetPdfV2(recital(20, (n) => (n < 11 ? { label: `Guest ${String(n + 1)}` } : last(n)))); return { text: textOf(pdfPages(pdf).flat()), seats: listed(pdf, 1) }; };
      const arabic = await hall((n) => (n < 13 ? { label: n === 11 ? "\u0645\u062D\u0645\u062F" : "\u0641\u0627\u0637\u0645\u0629" } : {}));
      expect(arabic.text.split(BOX)).toHaveLength(2);
      // Each number reads as itself, and the boxes stand at the two whose letters this paper lacks.
      expect([...arabic.seats.keys()].sort((a, b) => a - b)).toEqual(Array.from({ length: 13 }, (_, n) => n + 1));
      for (const [number, words] of arabic.seats) expect(words, String(number)).toMatch(number < 12 ? new RegExp(`^Guest ${String(number)}$`, "u") : /^[^\d\p{L}]+$/u);
      // A name that begins with such letters and goes on in ours: the rest is not turned round with them.
      expect((await hall((n) => (n === 11 ? { label: "\u0645\u062D\u0645\u062F, table 12" } : {}))).text).toContain(", table 12");
      for (const sign of ["\u674E\u5A1C", "Anna \u{1F95C}"]) expect((await hall((n) => (n === 11 ? { label: sign } : {}))).text.split(BOX), sign).toHaveLength(2);
      expect((await hall((n) => (n === 11 ? { label: "\u0410\u043D\u043D\u0430" } : n === 12 ? { note: "\u0141\u00F3d\u017A \u2013 caf\u00E9" } : {}))).text).not.toContain(BOX);
    });

    it("says of a plan that has names alone what its numbers are", async () => {
      const text = textOf(pdfPages(await generateSheetPdfV2(recital(20, (n) => (n < 2 ? { label: guest(n) } : {})))).flat());
      expect(text).toContain("Copper numbers: names on chairs, with the setup.");
      expect(text).toContain("NAMES ON CHAIRS \u00B7 2 A need can be typed as a name. Read these too. 1 Gregor Murray 2 Isla Murray");
      // They are in that list alone, not among the notes on the plan as well.
      expect(text).not.toContain("NOTES ON THE PLAN");
    });

    it("prints none of its model's name, and a sign for a wheelchair as the word", async () => {
      const text = textOf(pdfPages(await generateSheetPdfV2(recital(20, (n) => (n === 3 ? { label: CHAIR.toLowerCase() } : n === 5 ? { label: "Banquet Chair" } : n === 7 ? { label: "\u267F\uFE0F Mrs Brown" } : {})))).flat());
      expect(text).toContain("1 wheelchair Mrs Brown");
      expect(text).not.toMatch(/NAMES ON CHAIRS|names on chairs|chiavari wedding chair|Banquet/u);
    });
  });

  it("names a door that was given no time, under the day, and none that has one", async () => {
    const doors = (entries: NonNullable<EventInstructions["doorSchedule"]>["entries"]) => generateSheetPdfV2({ ...BASE_SHEET, instructions: { ...EMPTY_INSTRUCTIONS, doorSchedule: { entries } } });
    const timed = { label: "Front door", events: [{ at: "2026-06-15T17:30:00.000Z", kind: "open" as const, note: "" }] };
    expect(textOf(pdfPages(await doors([timed, { label: "Side door, ramp for a wheelchair", events: [] }])).flat())).toContain("No time given for: Side door, ramp for a wheelchair.");
    expect(textOf(pdfPages(await doors([timed])).flat())).not.toContain("No time given for");
  });

  it("keeps every line and every word inside the pages, with one long note at every line of a full wedding", async () => {
    const base = weddingSheet();
    const long = "Peanut and sesame allergy: wipe the table down before the linen goes on, and nothing from the buffet is set down here. Tell the kitchen.";
    const sheet = await withPaperCheck({
      ...base,
      floorPlan: base.floorPlan === null || base.floorPlan === undefined ? null : { ...base.floorPlan, objects: base.floorPlan.objects.map((object) => (object.category === "chair" ? object : { ...object, note: long })) },
      phases: base.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map((row) => ({ ...row, notes: long })) })) })),
    }, true);
    const pdf = await generateSheetPdfV2(sheet);
    const pages = pdfPages(pdf);
    expectFooterOnEveryPage(pages, sheetCopyLine(sheet));
    expectInsideMargins(pages);
    // Every line but the two of linen and the one of chairs, each under its whole note.
    const lines = printedSetupLines(pdf);
    expect(lines).toHaveLength(16);
    expect(textOf(pages.flat()).split(long)).toHaveLength(13 + 1);
  });
});

describe("section rules", () => {
  /** A block drawn from every starting height on a page, each on a fresh page of one document. */
  async function sweep(draw: (flow: Flow) => void): Promise<Buffer> {
    const doc = new PDFDocument({ ...PAGE_OPTIONS, bufferPages: true });
    registerSheetFonts(doc);
    const chunks: Buffer[] = [];
    const done = new Promise<Buffer>((resolve, reject) => {
      doc.on("data", (chunk: Buffer) => { chunks.push(chunk); });
      doc.on("end", () => { resolve(Buffer.concat(chunks)); });
      doc.on("error", reject);
    });
    const flow = new Flow(doc);
    for (let y = PAGE.margin; y <= PAGE.contentBottom; y += 9) {
      flow.newPage();
      flow.y = y;
      draw(flow);
    }
    doc.end();
    return done;
  }

  /**
   * Every rule heads what follows it, in its own span: never above the top
   * margin, never alone at a foot, whether it crosses the page, a column or a
   * step. A setup line's own rule (0.4 pt) closes the line above it instead.
   * The plan's scale bar, 80 pt at most, is not a rule.
   */
  function expectRulesHeadText(buf: Buffer): void {
    const text = pdfPages(buf);
    let checked = 0;
    for (const [index, rules] of pdfRules(buf).entries()) {
      for (const rule of rules.filter((candidate) => candidate.x2 - candidate.x > 90)) {
        const where = `page ${String(index + 1)}, rule ${rule.x.toFixed(1)}–${rule.x2.toFixed(1)} at ${rule.y.toFixed(1)} pt up`;
        const inSpan = (line: PdfLine): boolean => line.x2 > rule.x && line.x < rule.x2;
        expect(rule.y, where).toBeLessThanOrEqual(PAGE_H - MARGIN);
        const closes = rule.weight === 0.4;
        const near = text[index]?.some((line) => inSpan(line) && (closes ? line.y > rule.y && line.y - rule.y < 40 : line.y < rule.y)) ?? false;
        expect(near, `${where}: ${closes ? "closes no line above" : "heads nothing below"}`).toBe(true);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(0);
  }

  it("heads the planner's notes wherever they run: under the day, below it, or before the setup", async () => {
    const base = weddingSheet();
    const notes = "Keep the north aisle clear for the photographer between courses and check the candles before service. ".repeat(30).trim();
    const sheet = { ...base, instructions: { ...(base.instructions ?? EMPTY_INSTRUCTIONS), specialInstructions: notes } };
    expectRulesHeadText(await sweep((flow) => { setupPage(flow, sheet, "v1", brief(flow, sheet)); }));
  }, 60_000);

  it("sets page 1's two columns from any height, with no stray rule", async () => {
    const sheet = weddingSheet();
    expectRulesHeadText(await sweep((flow) => { brief(flow, sheet); }));
  }, 60_000);

  it("heads the setup's steps with the rail, wherever the setup starts", async () => {
    const sheet = weddingSheet();
    expectRulesHeadText(await sweep((flow) => { setupPage(flow, sheet, "v1"); }));
  }, 60_000);

  it("heads Martyn's Law, whether it fits a page or runs on", async () => {
    const sheet = weddingSheet();
    expectRulesHeadText(await sweep((flow) => { martynsLaw(flow, sheet); }));
    expectRulesHeadText(await sweep((flow) => { martynsLaw(flow, maxedMartynsSheet()); }));
  }, 60_000);
});

describe("inputs that bite", () => {
  it("long title pushes the facts down and keeps clear of the code", async () => {
    const sheet = await withPaperCheck({ ...weddingSheet(), config: { ...weddingSheet().config, name: "The Mackenzie–Ross and Fraser–Lindqvist joint family celebration dinner with ceilidh, fireworks on the terrace and late carriages" } }, true);
    const page = pdfPages(await generateSheetPdfV2(sheet))[0] ?? [];
    const titleLines = page.filter((line) => line.font.includes("NewsreaderSheet-Regular") && line.size > 20);
    expect(titleLines.length).toBeGreaterThan(1);
    const facts = page.find((line) => line.text === "READY BY");
    expect(Math.min(...titleLines.map((line) => line.y)) - (facts?.y ?? Infinity)).toBeGreaterThan(10);
    for (const line of titleLines) expect(line.x + line.width).toBeLessThan(PAGE_W - MARGIN - 62);
  });

  // planner-qol E-X4: a thumbnail is a picture from some earlier save and can
  // show an older layout than the one the sheet lists, so the saved plan wins.
  it("draws the saved plan, never an older picture, when the layout has a plan", async () => {
    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/RZkAAAAASUVORK5CYII=";
    const buf = await generateSheetPdfV2({ ...weddingSheet(), diagramUrl: png });
    expect(pdfImageCount(buf)).toBe(0);
    expect(pdfText(buf)).toContain("Drawn from the saved layout");
  });

  // Release audit hallkeeper-ops-3 / planner-qol E-13: the crew sets each
  // table's linen by its number and builds the floor to its size.
  it("prints the tables' numbers and the dance floor's size in the setup", async () => {
    const text = pdfText(await generateSheetPdfV2(weddingSheet()));
    expect(text).toContain("Tables 1–11");
    expect(text).toContain("Laid as one floor, 6 × 5 panels, 5.46 × 4.55 m");
  });

  it("draws a supplied picture only for a layout saved with no plan", async () => {
    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/RZkAAAAASUVORK5CYII=";
    const buf = await generateSheetPdfV2({ ...weddingSheet(), floorPlan: null, diagramUrl: png });
    expect(pdfImageCount(buf)).toBe(1);
    expect(pdfText(buf)).not.toContain("No plan was saved with this layout");
  });

  it("draws the planner's own JPEG picture for a layout saved with no plan", async () => {
    // The Grand Hall as Send layout captures it (web PLAN_THUMBNAIL, an 800×533 JPEG; T-684).
    const jpeg = readFileSync(resolve(import.meta.dirname, "fixtures/grand-hall-plan-thumbnail.jpg"));
    const buf = await generateSheetPdfV2({ ...weddingSheet(), floorPlan: null, diagramUrl: `data:image/jpeg;base64,${jpeg.toString("base64")}` });
    expect(pdfImageCount(buf)).toBe(1);
    expect(buf.includes("/DCTDecode")).toBe(true);
    expect(pdfText(buf)).not.toContain("No plan was saved with this layout");
  });

  it("says no plan was saved when a sheet was frozen without one", async () => {
    const text = pdfText(await generateSheetPdfV2({ ...weddingSheet(), floorPlan: null }));
    expect(text).toContain("No plan was saved with this layout. Set the room from the list.");
    expect(text).toContain("SETUP, IN ORDER");
  });

  it("a long day flows across pages", async () => {
    const base = weddingSheet();
    const at = (hour: number, minute: number): string => new Date(Date.UTC(2026, 9, 24, hour - 1, minute)).toISOString();
    const doors = Array.from({ length: 12 }, (_, door) => ({
      label: `Door ${String(door + 1)} on the ${door % 2 === 0 ? "Glassford Street" : "Garth Street"} side`,
      events: Array.from({ length: 10 }, (_, event) => ({ at: at(8 + event, door * 4), kind: event % 2 === 0 ? "open" as const : "lock" as const, note: "Staffed by the duty team" })),
    }));
    const sheet = await withPaperCheck({ ...base, instructions: { ...(base.instructions ?? EMPTY_INSTRUCTIONS), doorSchedule: { entries: doors } } }, true);
    const pages = pdfPages(await generateSheetPdfV2(sheet));
    expect(pages.length).toBeGreaterThan(3);
    expectInsideMargins(pages);
    expectFooterOnEveryPage(pages, sheetCopyLine(sheet));
    const text = textOf(pages.flat());
    for (const door of doors) expect(text).toContain(`${door.label} opens`);
  });

  it("keeps the day and the store on page 1 for a bigger event", async () => {
    const base = weddingSheet();
    const plan = base.floorPlan;
    if (plan === null || plan === undefined) throw new Error("wedding fixture has a plan");
    const template = plan.objects.find((object) => object.category === "other");
    if (template === undefined) throw new Error("wedding fixture has a bar");
    const extras = ["Coat Rail", "Gift Table", "Easel", "Welcome Sign", "Photo Booth", "DJ Booth", "Lantern Stand", "Card Box"]
      .map((name, index) => ({ ...template, objectId: `00000000-0000-4000-9000-${String(index).padStart(12, "0")}`, name, x: 0, z: 0 }));
    const sheet = await withPaperCheck({ ...base, floorPlan: { ...plan, objects: [...plan.objects, ...extras] } }, true);
    const pages = pdfPages(await generateSheetPdfV2(sheet));
    const first = pages[0] ?? [];
    expect(textOf(first)).toContain("THE DAY, IN ORDER");
    expect(textOf(first)).toContain("FROM THE STORE");
    expect(textOf(first)).toContain("Room ready");
    expect(Math.min(...first.filter((line) => !isFooter(line)).map((line) => line.y))).toBeLessThan(120);
    expect(textOf(pages.flat())).toContain("Card Box");
    expectInsideMargins(pages);
  });

  it("keeps every note on the page when forty seats carry one", async () => {
    const sheet = await withPaperCheck(withSeatNotes(40), true);
    const pages = pdfPages(await generateSheetPdfV2(sheet));
    expectInsideMargins(pages);
    expectFooterOnEveryPage(pages, sheetCopyLine(sheet));
    const text = textOf(pages.flat());
    for (let n = 1; n <= 40; n++) expect(text).toContain(`Seat ${String(n)}: guest needs the aisle side`);
  });

  it("flows a setup line with forty-five notes onto the next page", async () => {
    const notes = Array.from({ length: 45 }, (_, n) => `Table ${String(n + 1)}: keep the place cards in seating order; the florist checks the centrepieces at noon and the duty manager lights the candles at 18:30`).join(" · ");
    const sheet: HallkeeperSheetV2 = { ...BASE_SHEET, phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: [{
      key: "k", name: "6ft Round Table with 10 chairs", category: "table", qty: 45, afterDepth: 0, isAccessory: false, notes, positions: [],
    }] }] }] };
    const pages = pdfPages(await generateSheetPdfV2(sheet));
    expectInsideMargins(pages);
    const text = textOf(pages.flat());
    for (let n = 1; n <= 45; n++) expect(text).toContain(`Table ${String(n)}: keep the place cards`);
  });

  it("keeps Martyn's Law on the page when every field is at its maximum", async () => {
    const pages = pdfPages(await generateSheetPdfV2(maxedMartynsSheet()));
    expectInsideMargins(pages);
    expect(textOf(pages.flat())).toContain("Last words here.");
  });

  it("breaks a 4,000-character note with no spaces quickly and keeps all of it", async () => {
    const word = "https://example.com/menu/" + "x7".repeat(1985);
    const started = performance.now();
    const buf = await generateSheetPdfV2({ ...weddingSheet(), instructions: { ...(weddingSheet().instructions ?? EMPTY_INSTRUCTIONS), specialInstructions: word } });
    expect(performance.now() - started).toBeLessThan(8000);
    const pages = pdfPages(buf);
    expectInsideMargins(pages);
    expect(textOf(pages.flat().filter((line) => !isFooter(line))).replace(/\s+/gu, "")).toContain(word);
  });

  it("dates a setup deadline that falls the evening before", async () => {
    const base = weddingSheet();
    const before = new Date(Date.UTC(2026, 9, 23, 19, 0)).toISOString();
    const instructions = base.instructions ?? EMPTY_INSTRUCTIONS;
    const text = pdfText(await generateSheetPdfV2({ ...base, instructions: { ...instructions, phaseDeadlines: instructions.phaseDeadlines.map((deadline) => deadline.phase === "structure" ? { ...deadline, deadline: before } : deadline) } }));
    expect(text).toContain("by Fri 23 Oct 20:00");
    expect(text).toMatch(/20:00 Structure done · Fri 23 Oct/u);
  });

  it("sets a Greek title in Inter", async () => {
    const page = pdfPages(await generateSheetPdfV2({ ...BASE_SHEET, config: { ...BASE_SHEET.config, name: "Γάμος Παπαδόπουλου" } }))[0] ?? [];
    expect(page.find((line) => line.text.includes("Παπαδόπουλου"))?.font).toMatch(/InterSheet/u);
  });

  it("sets a Chinese or Japanese title without breaking the page", async () => {
    const sheet = await withPaperCheck({ ...weddingSheet(), config: { ...weddingSheet().config, name: "山田家・佐藤家 結婚披露宴 王家與李家婚宴" } }, true);
    const pages = pdfPages(await generateSheetPdfV2(sheet));
    expectInsideMargins(pages);
    expectFooterOnEveryPage(pages, sheetCopyLine(sheet));
    expect(textOf(pages[0] ?? [])).toContain("READY BY");
  });

  it("keeps a long venue name to its line, clear of the code", async () => {
    const base = weddingSheet();
    const name = "The Incorporation of the Trades House of Glasgow, its Merchants and Craftsmen, at the Hall on Glassford Street";
    const page = pdfPages(await generateSheetPdfV2(await withPaperCheck({ ...base, venue: { ...base.venue, name } }, true)))[0] ?? [];
    const overline = page.filter((line) => line.text.startsWith("HALLKEEPER SHEET"));
    expect(overline).toHaveLength(1);
    expect(overline[0]?.text.endsWith("…")).toBe(true);
    expect(overline[0]?.x2 ?? Infinity).toBeLessThanOrEqual(PAGE_W - MARGIN - 62 - 18 + 0.5);
  });
});

describe("baseline guarantees", () => {
  it("produces a valid PDF", async () => {
    const buf = await generateSheetPdfV2(BASE_SHEET);
    expect(buf.subarray(0, 4).toString()).toBe("%PDF");
  });

  it("renders an empty manifest and missing timing without throwing", async () => {
    await expect(generateSheetPdfV2({ ...BASE_SHEET, phases: [], timing: null })).resolves.toBeInstanceOf(Buffer);
  });

  it("counts a loose chair once in the store list", async () => {
    expect(pdfText(await generateSheetPdfV2(weddingSheet()))).toContain("1 White Highchair");
  });

  it("prints a 500-character planner note whole", async () => {
    const note = `${"Keep the chair clear for the speeches. ".repeat(13)}End.`;
    const sheet: HallkeeperSheetV2 = { ...BASE_SHEET, phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: [{
      key: "k", name: "6ft Round Table", category: "table", qty: 1, afterDepth: 0, isAccessory: false, notes: note, positions: [],
    }] }] }] };
    const pages = pdfPages(await generateSheetPdfV2(sheet));
    expectInsideMargins(pages);
    expect(textOf(pages.flat())).toContain("speeches. End.");
  });
});

describe("times are the venue's", () => {
  const timed: HallkeeperSheetV2 = { ...BASE_SHEET, timing: { eventStart: "2026-06-15T17:30:00.000Z", setupBy: "2026-06-15T16:00:00.000Z", bufferMinutes: 90 } };
  const factsOf = async (timezone: string): Promise<string> =>
    textOf((pdfPages(await generateSheetPdfV2({ ...timed, venue: { ...timed.venue, timezone } }))[0] ?? []));

  it("prints the venue's wall clock for setup, the ready-by time and the start", async () => {
    // setupBy opens the setup window (its name is historical); with no final
    // time from the planner the room is ready when guests come in.
    const text = await factsOf("Europe/London");
    expect(text).toMatch(/SETUP FROM 17:00 90 min to set the room/u);
    expect(text).toMatch(/READY BY 18:30 when guests come in/u);
    expect(text).toMatch(/GUESTS IN 18:30/u);
  });

  it("prints a different venue's wall clock for the same instant and names its zone", async () => {
    const text = await factsOf("America/New_York");
    expect(text).toMatch(/SETUP FROM 12:00/u);
    expect(text).toMatch(/READY BY 13:30/u);
    expect(text).toMatch(/GUESTS IN 13:30/u);
    expect(text).toContain("Eastern time");
  });

  it("names the reason when the setup time cannot be derived, and is still ready when guests come in", async () => {
    const text = pdfText(await generateSheetPdfV2({ ...BASE_SHEET, timing: { eventStart: "2026-06-15T17:30:00.000Z", setupBy: null, bufferMinutes: null } }));
    expect(text).toContain("No changeover time for this room");
    expect(text).toMatch(/READY BY 18:30 when guests come in/u);
    expect(text).toMatch(/GUESTS IN 18:30/u);
    expect(text).not.toContain("min before guests come in");
  });

  it("says the times are not set rather than leaving a silent gap", async () => {
    const text = pdfText(await generateSheetPdfV2({ ...BASE_SHEET, timing: null }));
    expect(text).toContain("No booking holds this room yet");
    expect(text).toContain("Confirm the time first");
  });
});

// ---------------------------------------------------------------------------
// Setup from, then Ready by (Blake, 18 November 2026: "Setup from + Ready by").
// The crowded day's Grand Hall breakfast books the room from 08:00 with its
// Setup phase from 07:00: the sheet used to print "Ready by 07:00", an hour
// before it had to be.
// ---------------------------------------------------------------------------

describe("Setup from, then Ready by (T-696)", () => {
  /** The breakfast's timing as the data layer derives it: booking, room phase, the hall's changeover rule. */
  function crowdedBreakfastSheet(instructions: EventInstructions | null): HallkeeperSheetV2 {
    const day = crowdedTradesHallDay();
    const booking = day.calendar.entries.find((entry) => entry.entryType === "booking" && entry.title === "Merchants' Breakfast Briefing");
    if (booking?.entryType !== "booking") throw new Error("the crowded day has a Grand Hall breakfast");
    const setup = day.calendar.entries.find((entry) => entry.entryType === "phase" && entry.eventId === booking.eventId && entry.spaceId === booking.spaceId);
    if (setup?.entryType !== "phase") throw new Error("the breakfast has a Setup phase in its room");
    const rule = resolveTurnaroundRule(day.calendar.turnaroundRules ?? [], booking.spaceId, booking.eventType);
    const timing = deriveSheetTiming(new Date(booking.startsAt), new Date(setup.startsAt), rule?.minutes ?? null);
    return { ...BASE_SHEET, config: { ...BASE_SHEET.config, name: booking.title }, timing, instructions };
  }
  const firstPage = async (sheet: HallkeeperSheetV2): Promise<string> => textOf(pdfPages(await generateSheetPdfV2(sheet))[0] ?? []);
  const finalAt = (deadline: string, reason = ""): EventInstructions => ({ ...EMPTY_INSTRUCTIONS, phaseDeadlines: [{ phase: "final", deadline, reason }] });

  it("heads the breakfast with setup from 07:00 and ready by 08:00, when guests come in", async () => {
    const text = await firstPage(crowdedBreakfastSheet(null));
    expect(text).toMatch(/SETUP FROM 07:00 60 min to set the room/u);
    expect(text).toMatch(/READY BY 08:00 when guests come in/u);
    expect(text).toMatch(/GUESTS IN 08:00/u);
    expect(text).not.toMatch(/READY BY 07:00/u);
  });

  it("lists setup starting at 07:00 and the room ready as guests come in at 08:00, never ready at 07:00", async () => {
    const text = await firstPage(crowdedBreakfastSheet(null));
    expect(text).toContain("07:00 Setup starts");
    expect(text).toContain("08:00 Room ready, guests in");
    expect(text).not.toMatch(/07:00 Room ready/u);
  });

  it("takes the planner's final time as Ready by, measured before guests come in", async () => {
    const text = await firstPage(crowdedBreakfastSheet(finalAt("2026-11-14T07:45:00.000Z", "Speakers' table dressed")));
    expect(text).toMatch(/READY BY 07:45 15 min before guests come in/u);
    expect(text).toContain("07:45 Room ready · Speakers' table dressed");
    expect(text).toContain("08:00 Guests in");
  });

  it("shows a planner's final time after guests come in, in brick, and says so in the day", async () => {
    const late = await generateSheetPdfV2(crowdedBreakfastSheet(finalAt("2026-11-14T08:15:00.000Z")));
    const text = textOf(pdfPages(late)[0] ?? []);
    expect(text).toMatch(/READY BY 08:15 15 min after guests come in/u);
    expect(text).toMatch(/08:00 Guests in 08:15 Room ready After guests come in/u);
    // pdfkit's fill colour for brick (#8a3522), as it writes it: the late copy sets
    // more of page 1 in brick than the same sheet ready before guests come in.
    const BRICK_FILL = "0.5411764705882353 0.20784313725490197 0.13333333333333333 scn";
    const onTime = await generateSheetPdfV2(crowdedBreakfastSheet(finalAt("2026-11-14T07:45:00.000Z")));
    const brick = (pdf: Buffer): number => (pdfPageContents(pdf)[0] ?? "").split(BRICK_FILL).length - 1;
    expect(brick(late)).toBeGreaterThan(brick(onTime));
  });

  // ------------------------------------------------------ #454 review ----
  // The release lead's findings. Round 1: the header's captions keep to one
  // line where they fit (YB1); the new branches are tested in words and colour
  // (YB11); one rule on every surface (YA5, YB5, YB6, and the rail's order).
  // Round 2: a Ready by in hours keeps to one line in every room (ZA1).
  describe("#454 review", () => {
    const page1 = async (sheet: HallkeeperSheetV2): Promise<readonly PdfLine[]> => pdfPages(await generateSheetPdfV2(sheet))[0] ?? [];
    /** A fact's caption as printed: the label-size lines under its numeral, in the column its overline heads. */
    const captionOf = (lines: readonly PdfLine[], overline: string): readonly PdfLine[] => {
      const head = lines.find((line) => line.text === overline && line.size === 6.6);
      if (head === undefined) throw new Error(`no ${overline} overline`);
      const next = lines.filter((line) => line.size === 6.6 && Math.abs(line.y - head.y) < 0.5 && line.x > head.x + 1).sort((a, b) => a.x - b.x)[0];
      return lines.filter((line) => line.size === 7.5 && line.y < head.y - 30 && line.y > head.y - 62
        && line.x >= head.x - 1 && (next === undefined || line.x < next.x - 1));
    };
    const words = (caption: readonly PdfLine[]): string => caption.map((line) => line.text).join(" ");
    /** A Wednesday 30 September dinner banquet: the widest date of 2026-27 and the widest layout's words. */
    const SEPT: HallkeeperSheetV2 = {
      ...BASE_SHEET, config: { ...BASE_SHEET.config, layoutStyle: "dinner-banquet" },
      timing: { eventStart: "2026-09-30T17:00:00.000Z", setupBy: "2026-09-30T14:00:00.000Z", bufferMinutes: 180 },
    };

    it("prints the widest date and layout words on one line each, beside a Ready by in minutes: a Wednesday 30 September dinner banquet ready 105 min before guests come in (YB1)", async () => {
      const lines = await page1({ ...SEPT, instructions: finalAt("2026-09-30T15:15:00.000Z") });
      for (const [overline, caption] of [["SETUP FROM", "75 min to set the room"], ["READY BY", "105 min before guests come in"],
        ["GUESTS IN", "Wed 30 Sept · UK time"], ["GUESTS", "Dinner banquet"], ["ROOM", "21 × 10.5 m · 7 m high"]] as const) {
        expect(captionOf(lines, overline).map((line) => line.text), overline).toEqual([caption]);
      }
      expect(lines.find((line) => line.text === "Grand Hall" && line.size > 18)?.size, "the room's name at full size").toBe(18.6);
    });

    /** Trades Hall's rooms at the sizes the seed gives them. */
    const ROOMS: readonly HallkeeperSheetV2["space"][] = [
      { name: "Grand Hall", widthM: 21.14, lengthM: 10.59, heightM: 6.7 },
      { name: "Saloon", widthM: 12, lengthM: 7, heightM: 5.4 },
      { name: "Reception Room", widthM: 13.4, lengthM: 11.2, heightM: 3.2 },
      { name: "Robert Adam Room", widthM: 9.7, lengthM: 5.6, heightM: 2.18 },
      { name: "North Gallery", widthM: 8, lengthM: 4, heightM: 3 },
    ];

    it("prints a Ready by in hours and minutes on one line beside a setup in hours, in every room: final touches 2 h 30 min before 16:00 doors, setup from 08:00 (ZA1)", async () => {
      // Saturday 24 October 2026, on British Summer Time: setup from 08:00, the planner's final touches at 13:30, guests in at 16:00.
      for (const space of ROOMS) {
        const lines = await page1({ ...BASE_SHEET, space, timing: { eventStart: "2026-10-24T15:00:00.000Z", setupBy: "2026-10-24T07:00:00.000Z", bufferMinutes: 480 },
          instructions: finalAt("2026-10-24T12:30:00.000Z") });
        expect(captionOf(lines, "SETUP FROM").map((line) => line.text), space.name).toEqual(["5 h 30 min to set the room"]);
        expect(captionOf(lines, "READY BY").map((line) => line.text), space.name).toEqual(["2 h 30 min before guests come in"]);
        for (const overline of ["GUESTS IN", "GUESTS", "ROOM"]) expect(captionOf(lines, overline), `${space.name}, ${overline}`).toHaveLength(1);
      }
    });

    it("prints the widest captions in single-figure hours on one line in every room, beside the widest date and layout words: 4 h 44 min to set the room, 4 h 44 min before guests come in (ZA1)", async () => {
      // Wednesday 30 September 2026, on British Summer Time: setup from 10:12, the planner's final touches at 14:56, guests in at 19:40.
      for (const space of ROOMS) {
        const lines = await page1({ ...SEPT, space, timing: { eventStart: "2026-09-30T18:40:00.000Z", setupBy: "2026-09-30T09:12:00.000Z", bufferMinutes: 568 },
          instructions: finalAt("2026-09-30T13:56:00.000Z") });
        for (const [overline, caption] of [["SETUP FROM", "4 h 44 min to set the room"], ["READY BY", "4 h 44 min before guests come in"],
          ["GUESTS IN", "Wed 30 Sept · UK time"], ["GUESTS", "Dinner banquet"]] as const) {
          expect(captionOf(lines, overline).map((line) => line.text), `${space.name}, ${overline}`).toEqual([caption]);
        }
        expect(captionOf(lines, "ROOM"), `${space.name}, ROOM`).toHaveLength(1);
      }
    });

    describe("how many the room is set for", () => {
      const APPROVED = { version: 3, approvedAt: "2026-06-01T10:00:00.000Z", approverName: "Fiona Grant" };
      const sheetFor = (eventNumbers: HallkeeperSheetV2["eventNumbers"], guestCount = 120): HallkeeperSheetV2 =>
        ({ ...BASE_SHEET, config: { ...BASE_SHEET.config, guestCount }, approval: APPROVED, eventNumbers });
      const NOTE = "This layout was approved with 120. Set what is drawn, and ask the duty manager.";

      it.each([
        ["set for, beside those expected", { setFor: 130, expected: 126 }, 120, "SET FOR", "130", "126 expected · Dinner rounds", "Grand Hall · Set for 130 · 126 expected · Dinner rounds"],
        ["only expected", { setFor: null, expected: 120 }, 120, "GUESTS", "120", "expected · Dinner rounds", "Grand Hall · 120 expected · Dinner rounds"],
        ["only the layout's", { setFor: null, expected: null }, 120, "LAYOUT FOR", "120", "Dinner rounds", "Grand Hall · Layout for 120 · Dinner rounds"],
        ["only the layout's, with no event", null, 120, "LAYOUT FOR", "120", "Dinner rounds", "Grand Hall · Layout for 120 · Dinner rounds"],
        ["nobody's", { setFor: null, expected: null }, 0, "GUESTS", "—", "not set · Dinner rounds", "Grand Hall · Guests not set · Dinner rounds"],
        ["none, where the sheet is told of no event", null, 0, "GUESTS", "—", "none on this layout · Dinner rounds", "Grand Hall · No number on this layout · Dinner rounds"],
      ] as const)("prints %s, on page 1 and at the head of the setup's own page", async (_, numbers, drawn, label, value, caption, lede) => {
        // The wedding's sheet is long enough to have a page of its own for the setup.
        const wedding = weddingSheet();
        const pages = pdfPages(await generateSheetPdfV2({ ...wedding, config: { ...wedding.config, guestCount: drawn }, eventNumbers: numbers }));
        const lines = pages[0] ?? [];
        const head = lines.find((line) => line.text === label && line.size === 6.6);
        expect(lines.filter((line) => line.size === 30 && Math.abs(line.x + 1 - (head?.x ?? Number.NaN)) < 1).map((line) => line.text)).toEqual([value]);
        expect(words(captionOf(lines, label))).toBe(caption);
        expect(textOf(pages[1] ?? [])).toContain(`Saturday 24 October · ${lede}`);
        expect(textOf(lines).includes("approved with")).toBe(numbers?.setFor === 130);
        // Whoever is handed the setup's page alone reads there that its steps are drawn for another number, and what to do.
        expect((pages[1] ?? []).filter((line) => plainSpaces(line.text) === NOTE).map((line) => line.color)).toEqual(numbers?.setFor === 130 ? [INK.alert] : []);
        expectInsideMargins(pages);
      });

      it("says it over a setup that starts on the page the brief ran onto", async () => {
        const brief = briefThatRunsOver();
        const numbers = { setFor: 130, expected: 126 };
        const second = async (approval: HallkeeperSheetV2["approval"]): Promise<string> =>
          textOf(pdfPages(await generateSheetPdfV2({ ...brief, config: { ...brief.config, guestCount: 120 }, approval, eventNumbers: numbers }))[1] ?? []);
        const text = await second(APPROVED);
        expect(text.indexOf(NOTE)).toBeGreaterThanOrEqual(0);
        expect(text.indexOf("SETUP, IN ORDER")).toBeGreaterThan(text.indexOf(NOTE));
        expect(await second(null)).not.toContain("approved with");
      });

      it("says under the facts, in brick, that the layout was approved with another number", async () => {
        const lines = await page1(sheetFor({ setFor: 130, expected: 126 }));
        const note = lines.find((line) => plainSpaces(line.text) === NOTE);
        expect(note).toMatchObject({ x: MARGIN, color: INK.alert });
        const room = lines.find((line) => line.text === "ROOM")?.y ?? Number.NaN;
        expect(note?.y).toBeLessThan(room);
        expect(note?.y).toBeGreaterThan(lines.find((line) => line.text === "THE DAY, IN ORDER")?.y ?? Number.NaN);
        // A layout nobody approved has a number of its own to be asked about when it is approved.
        expect(textOf(await page1({ ...sheetFor({ setFor: 130, expected: 126 }), approval: null }))).not.toContain("approved with");
      });

      it.each([
        ["with a long caption under it", { setFor: 1250, expected: 1200 }, "dinner-rounds"],
        // Nothing but the number asks for more room than its cell has.
        ["with a short one", { setFor: 1250, expected: null }, "theatre"],
      ] as const)("never lets a number of four figures run over the rule beside it, in every room, %s", async (_, numbers, layoutStyle) => {
        for (const space of ROOMS) {
          const sheet = sheetFor(numbers, 1100);
          const pdf = await generateSheetPdfV2({ ...sheet, config: { ...sheet.config, layoutStyle }, space });
          const lines = pdfPages(pdf)[0] ?? [];
          const figure = lines.find((line) => line.text === "1,250" && line.size === 30);
          const beside = lines.find((line) => line.text === "ROOM" && line.size === 6.6);
          if (figure === undefined || beside === undefined) throw new Error("no number or no room on page 1");
          // The room's words start 8 pt right of the rule.
          expect(figure.x2, space.name).toBeLessThan(beside.x - 8);
          expectInsideMargins([lines]);
        }
      });

      it("reads a sheet from before the event's numbers were served as it always has", async () => {
        const text = pdfText(await generateSheetPdfV2(weddingSheet()));
        expect(text).toContain("Grand Hall · 120 guests · Dinner rounds");
        expect(text).toContain("GUESTS 120 Dinner rounds");
        expect(text).not.toMatch(/Set for|Layout for|approved with/iu);
      });

      it("takes the largest number on the sheet for the building's lines, and says which it is", async () => {
        expect(await textOfSheet(sheetFor({ setFor: 130, expected: 126 }))).toContain("Largest guest count on this sheet: 130, what the room is set for.");
        expect(await textOfSheet(sheetFor({ setFor: 130, expected: 126 }, 140))).toContain("Largest guest count on this sheet: 140, what the layout was drawn for.");
      });
      const textOfSheet = async (sheet: HallkeeperSheetV2): Promise<string> => pdfText(await generateSheetPdfV2(sheet));

      it("says the day's year in the header, on the setup's own page and in the footer when it is printed in another", async () => {
        const texts = async (generatedAt: string): Promise<string> => plainSpaces(await textOfSheet({ ...sheetFor({ setFor: 130, expected: null }), generatedAt }));
        const early = await texts("2025-12-30T09:00:00.000Z");
        for (const words of ["Monday 15 June 2026 · Grand Hall", "Mon 15 Jun 2026 · UK time", "Anderson Wedding Reception · Grand Hall · Mon 15 Jun 2026"]) expect(early).toContain(words);
        expect(await texts("2026-06-15T06:00:00.000Z")).not.toMatch(/June 2026|Jun 2026/u);
      });
    });

    it("keeps the header's height when every caption fits one line: page 1 goes on where a June dinner's does (YB1)", async () => {
      const dayHead = (lines: readonly PdfLine[]): number => lines.find((line) => line.text === "THE DAY, IN ORDER")?.y ?? Number.NaN;
      expect(dayHead(await page1(SEPT))).toBeCloseTo(dayHead(await page1(BASE_SHEET)), 3);
    });

    it("keeps a short sheet dated Wednesday 30 September on one page (YB1)", async () => {
      // A smoke check (ZA2): page 1 leaves about 85 pt below its last line, so a header a caption line taller would
      // still keep one page. The header-height test above is what guards the band.
      expect(pdfPages(await generateSheetPdfV2(SEPT))).toHaveLength(1);
      expect(pdfPages(await generateSheetPdfV2({ ...SEPT, instructions: finalAt("2026-09-30T15:15:00.000Z") }))).toHaveLength(1);
    });

    it("parts a caption that needs two lines after its middle dot, never leaving a word alone, and the rule beside it reaches its second line (YB1)", async () => {
      // Setup from Sunday 16:00 and the planner's final touches on Sunday at 22:00, for Monday's 19:00 guests.
      const buf = await generateSheetPdfV2({ ...BASE_SHEET, timing: { eventStart: "2026-06-15T18:00:00.000Z", setupBy: "2026-06-14T15:00:00.000Z", bufferMinutes: 1620 },
        instructions: finalAt("2026-06-14T21:00:00.000Z") });
      const lines = pdfPages(buf)[0] ?? [];
      // Setup from's caption has stood whole since the gaps beside the rules closed to 8 pt (ZA1); Ready by's still parts.
      expect(captionOf(lines, "SETUP FROM").map((line) => line.text)).toEqual(["Sun 14 Jun · 6 h to set the room"]);
      expect(captionOf(lines, "READY BY").map((line) => line.text)).toEqual(["Sun 14 Jun ·", "21 h before guests come in"]);
      const wrapped = captionOf(lines, "READY BY");
      for (const line of wrapped) expect(line.text.split(" ").length, line.text).toBeGreaterThan(1);
      const last = wrapped[wrapped.length - 1];
      const head = lines.find((line) => line.text === "SETUP FROM");
      if (last === undefined || head === undefined) throw new Error("the caption's last line");
      // The uprights between the facts start under the band's top rule and reach below the caption's last baseline.
      const rules = (pdfUprights(buf)[0] ?? []).filter((rule) => rule.y2 < head.y + 20 && rule.y2 > head.y - 10);
      expect(rules).toHaveLength(4);
      for (const rule of rules) expect(rule.y, `the upright at x ${rule.x.toFixed(1)}`).toBeLessThan(last.y);
    });

    it("prints a planner's time with no booking as Ready by, in brick, and says whose time it is (YB11)", async () => {
      const lines = await page1({ ...BASE_SHEET, timing: null, instructions: finalAt("2026-06-15T16:30:00.000Z") });
      expect(lines.find((line) => line.text === "READY BY")?.color).toBe(INK.alert);
      expect(lines.find((line) => line.size === 30 && line.text === "17:30")?.color).toBe(INK.alert);
      const caption = captionOf(lines, "READY BY");
      expect(words(caption)).toBe("The planner's time · no booking holds this room yet");
      // Two lines, parted where one fact ends and the next begins.
      expect(caption.map((line) => line.text)).toEqual(["The planner's time ·", "no booking holds this room yet"]);
      expect(caption.map((line) => line.color)).toEqual(caption.map(() => INK.alert));
    });

    it("leads a time's caption with its day when setup starts or the room is ready on another day (YB11)", async () => {
      const lines = await page1({ ...BASE_SHEET, timing: { eventStart: "2026-06-15T18:00:00.000Z", setupBy: "2026-06-14T15:00:00.000Z", bufferMinutes: 1620 },
        instructions: finalAt("2026-06-14T21:00:00.000Z") });
      expect(words(captionOf(lines, "SETUP FROM"))).toBe("Sun 14 Jun · 6 h to set the room");
      expect(words(captionOf(lines, "READY BY"))).toBe("Sun 14 Jun · 21 h before guests come in");
      expect(words(captionOf(lines, "GUESTS IN"))).toBe("Mon 15 Jun · UK time");
      // The numerals keep the clock alone; the caption carries the day.
      const head = lines.find((line) => line.text === "SETUP FROM");
      const numerals = lines.filter((line) => line.size === 30 && head !== undefined && line.y < head.y - 20 && line.y > head.y - 40);
      expect(numerals.map((line) => line.text)).toEqual(["16:00", "22:00", "19:00", "120"]);
    });

    it("sets No time to set the room in brick under Setup from (YB11, YA5)", async () => {
      const lines = await page1(crowdedBreakfastSheet(finalAt("2026-11-14T06:45:00.000Z")));
      expect(lines.find((line) => line.text === "SETUP FROM")?.color).toBe(INK.alert);
      expect(lines.find((line) => line.size === 30 && line.text === "07:00")?.color).toBe(INK.alert);
      expect(captionOf(lines, "SETUP FROM").map((line) => [line.text, line.color])).toEqual([["No time to set the room", INK.alert]]);
    });

    it("sets No changeover time for this room in brick under Setup from, on one line (YB11)", async () => {
      const lines = await page1({ ...BASE_SHEET, timing: { eventStart: "2026-06-15T18:00:00.000Z", setupBy: null, bufferMinutes: null } });
      expect(lines.find((line) => line.text === "SETUP FROM")?.color).toBe(INK.alert);
      expect(captionOf(lines, "SETUP FROM").map((line) => [line.text, line.color])).toEqual([["No changeover time for this room", INK.alert]]);
    });

    it("says No time to set the room under the day's Room ready, with its time in brick (YA5)", async () => {
      const lines = await page1(crowdedBreakfastSheet(finalAt("2026-11-14T06:45:00.000Z")));
      expect(textOf(lines)).toMatch(/06:45 Room ready No time to set the room 07:00 Setup starts 08:00 Guests in/u);
      expect(lines.find((line) => line.size === 9.2 && line.text === "06:45")?.color).toBe(INK.alert);
      expect(lines.find((line) => line.size === 8 && line.text === "No time to set the room")?.color).toBe(INK.alert);
    });

    it("sets a Room ready after guests come in in brick in the day, as the header and the rail do (YB5)", async () => {
      const lines = await page1(crowdedBreakfastSheet(finalAt("2026-11-14T08:15:00.000Z")));
      expect(lines.find((line) => line.size === 9.2 && line.text === "08:15")?.color).toBe(INK.alert);
      expect(lines.find((line) => line.size === 9.2 && line.text === "08:00")?.color).toBe(INK.accent);
    });

    /** The breakfast with a technical step: its lectern, due at `technical`, and the planner's final touches at `final`. */
    const withTechnical = (final: string, technical: string): HallkeeperSheetV2 => ({
      ...crowdedBreakfastSheet({ ...EMPTY_INSTRUCTIONS, phaseDeadlines: [{ phase: "final", deadline: final, reason: "" }, { phase: "technical", deadline: technical, reason: "" }] }),
      phases: [...BASE_SHEET.phases, { phase: "technical", zones: [{ zone: "North wall", rows: [{
        key: "technical|North wall|Lectern|0", name: "Lectern", category: "lectern", qty: 1, afterDepth: 0, isAccessory: false, notes: "", positions: [],
      }] }] }],
    });
    /** The setup's rail: its stations' names left to right, and each time with the word under it. */
    const railOf = (lines: readonly PdfLine[]): { readonly labels: readonly string[]; readonly times: readonly (readonly [string, string | null, string | null])[] } => {
      const flags = lines.filter((line) => line.text === "late" || line.text === "after doors");
      const labels = lines.filter((line) => line.size === 8.2 && !flags.includes(line)).sort((a, b) => a.x - b.x);
      const times = lines.filter((line) => line.size === 12).sort((a, b) => a.x - b.x).map((time) => {
        const under = flags.find((flag) => Math.abs((flag.x + flag.x2) / 2 - (time.x + time.x2) / 2) < 1 && time.y - flag.y > 8 && time.y - flag.y < 18);
        return [time.text, time.color, under === undefined ? null : `${under.text} ${under.color ?? ""}`] as const;
      });
      return { labels: labels.map((line) => line.text), times };
    };

    it("orders the rail's Guests in before a Room ready after the doors, and says 'after doors' under it and under a step due between them (b, YB6)", async () => {
      const pages = pdfPages(await generateSheetPdfV2(withTechnical("2026-11-14T08:15:00.000Z", "2026-11-14T08:10:00.000Z")));
      const all = pages.flat();
      expect(railOf(all)).toEqual({
        labels: ["Furniture", "Technical", "Guests in", "Room ready"],
        times: [["08:10", INK.alert, `after doors ${INK.alert}`], ["08:00", INK.quiet, null], ["08:15", INK.alert, `after doors ${INK.alert}`]],
      });
      expect(all.some((line) => line.text === "late")).toBe(false);
      // The technical step's head gives the same reading, in words.
      expect(textOf(all)).toMatch(/Technical by 08:10 after guests come in/u);
    });

    it("keeps Room ready before Guests in on the rail, both at the same minute, when the room is ready as guests come in (b)", async () => {
      const all = pdfPages(await generateSheetPdfV2(withTechnical("2026-11-14T08:00:00.000Z", "2026-11-14T07:50:00.000Z"))).flat();
      expect(railOf(all)).toEqual({
        labels: ["Furniture", "Technical", "Room ready", "Guests in"],
        times: [["07:50", INK.accent, null], ["08:00", INK.accent, null], ["08:00", INK.quiet, null]],
      });
    });
  });
});

describe("Martyn's Law readiness (T-648)", () => {
  const sheetText = async (sheet: HallkeeperSheetV2): Promise<string> => pdfText(await generateSheetPdfV2(sheet));

  it("says plainly that nothing was recorded, so a blank is visible on paper", async () => {
    const text = await sheetText({ ...BASE_SHEET, instructions: null });
    expect(text).toContain("MARTYN'S LAW READINESS · PROMPTS ONLY");
    expect(text).toContain("Nothing recorded for this event: responsible person, lead on duty, team briefing, door supervision and the four procedures are not set.");
    expect(text).toContain("Guest count entered for this event: 120.");
    expect(text).toContain("The venue's responsible person decides what applies.");
  });

  it("prints the operator's entries on the venue's clock, with what is still unset", async () => {
    const text = await sheetText({ ...BASE_SHEET, instructions: { ...EMPTY_INSTRUCTIONS, protectedPremises: {
      responsiblePerson: "The Trades House of Glasgow",
      dutyLead: { name: "Sarah Kerr", role: "Duty manager" },
      procedures: { evacuation: { briefed: true, note: "Evacuation plan v3" }, invacuation: { briefed: false }, lockdown: { briefed: true } },
      briefingAt: "2026-06-15T16:30:00.000Z",
      doorSupervision: { arranged: true, note: "Two door supervisors from 18:00" },
      notes: "Glassford Street door only after 19:00.",
    } } });
    expect(text).toContain("Prompts only, from what has been entered for this event.");
    expect(text).toContain("The Trades House of Glasgow");
    expect(text).toContain("Sarah Kerr · Duty manager");
    expect(text).toContain("Evacuation plan v3");
    expect(text.match(/Not briefed/gu)).toHaveLength(1);
    expect(text.match(/Not checked/gu)).toHaveLength(1);
    expect(text).toContain("Mon 15 Jun, 17:30");
    expect(text).toContain("Two door supervisors from 18:00");
    expect(text).toContain("Glassford Street door only after 19:00.");
  });

  it("reads a zero guest count as not set", async () => {
    expect(await sheetText({ ...BASE_SHEET, config: { ...BASE_SHEET.config, guestCount: 0 } })).toContain("No guest count on this sheet.");
  });

  it("never words the Martyn's Law record as a compliance, approval or certification claim", async () => {
    const text = await sheetText({ ...BASE_SHEET, config: { ...BASE_SHEET.config, guestCount: 950 } });
    const block = text.slice(text.indexOf("MARTYN'S LAW READINESS"), text.indexOf("Page 1 of"));
    expect(block).toContain("The venue's responsible person decides what applies.");
    expect(block).not.toMatch(/\b(?:complian(?:t|ce)|certif(?:ied|y)|approv(?:ed|al)|triggers?)\b/iu);
  });

  it("keeps a short sheet with a full record on one page", async () => {
    const pages = pdfPages(await generateSheetPdfV2({ ...BASE_SHEET, instructions: { ...EMPTY_INSTRUCTIONS, protectedPremises: { dutyLead: { name: "Sarah Kerr" }, procedures: { evacuation: { briefed: true } } } } }));
    expect(pages).toHaveLength(1);
  });
});

describe("paper that knows its version", () => {
  const CHECK_URL = "https://venviewer.com/sheet-check?s=5b8f2c1e-3d4a-4f6b-9c7d-1e2f3a4b5c6d&v=7&h=0123456789abcdef";
  const qr = { size: 21, rows: Array.from({ length: 21 }, () => "0".repeat(21)) };
  const issued: HallkeeperSheetV2 = {
    ...BASE_SHEET,
    generatedAt: "2026-10-17T05:02:00.000Z",
    approval: { version: 7, approvedAt: "2026-10-16T13:02:00.000Z", approverName: "Duty manager" },
    paperCheck: { url: CHECK_URL, qr },
  };

  it("prints the copy's version in words, on the venue's clock, at the top and on every page", async () => {
    expect(sheetCopyLine(issued)).toBe("v7, issued 16 Oct 14:02, printed 17 Oct 06:02");
    const pages = pdfPages(await generateSheetPdfV2(issued));
    expect(textOf((pages[0] ?? []).filter((line) => line.y > PAGE_H - 160))).toContain("v7, issued 16 Oct 14:02, printed 17 Oct 06:02");
    expectFooterOnEveryPage(pages, "v7, issued 16 Oct 14:02, printed 17 Oct 06:02");
  });

  it("keeps the approver and the version whole when the approver's name is long", async () => {
    const text = pdfText(await generateSheetPdfV2({ ...issued, approval: { version: 7, approvedAt: "2026-10-16T13:02:00.000Z", approverName: "Alexandria Montgomery ".repeat(9).trim() } }));
    expect(text).toContain("v7, issued 16 Oct 14:02, printed 17 Oct 06:02");
    expect(text).toContain("Approved by Alexandria Montgomery");
  });

  it("calls a copy printed before approval a draft, with no approval claim", async () => {
    const draft: HallkeeperSheetV2 = { ...BASE_SHEET, generatedAt: "2026-10-17T05:02:00.000Z" };
    expect(sheetCopyLine(draft)).toBe("Draft, printed 17 Oct 06:02");
    const text = pdfText(await generateSheetPdfV2(draft));
    expect(text).toContain("Draft, printed 17 Oct 06:02");
    expect(text).not.toContain("Approved by");
  });

  it("points the QR at the no-sign-in check, carrying this copy's printed minute", () => {
    const target = sheetQrTarget(issued);
    expect(target?.url).toBe(`${CHECK_URL}&p=2026-10-17T06:02`);
    expect(target?.url).not.toContain("/hallkeeper/");
    expect(target?.caption).toBe("Scan to check this layout is current. No sign-in; the check shows nothing from this sheet.");
  });

  // The sheet's own address names the layout by its id (sheet-paper-check-encoder.test.ts).
  it("prints no code, and no words about one, when the sheet carries no paper check", async () => {
    expect(sheetQrTarget({ ...issued, paperCheck: undefined })).toBeNull();
    const page = pdfPages(await generateSheetPdfV2({ ...issued, paperCheck: undefined }))[0] ?? [];
    expect(textOf(page)).not.toContain("Scan to");
  });

  it("prints the check caption beside the code on page 1", async () => {
    const page = pdfPages(await generateSheetPdfV2(issued))[0] ?? [];
    expect(textOf(page)).toContain("Scan to check this layout is current. No sign-in; the check shows nothing from this sheet.");
    expect(textOf(page)).not.toContain("Generated by Venviewer");
  });
});

describe("render metrics", () => {
  it("increments hallkeeper_pdf_render_total with status=ok and emits a duration observation", async () => {
    __resetMetricsForTests();
    await generateSheetPdfV2(BASE_SHEET);
    const text = renderMetrics();
    expect(text).toContain("hallkeeper_pdf_render_total");
    expect(text).toContain('status="ok"');
    expect(text).toContain('approval="draft"');
    expect(text).toContain("hallkeeper_pdf_render_duration_seconds_bucket");
    expect(text).toContain("hallkeeper_pdf_render_duration_seconds_sum");
    expect(text).toContain("hallkeeper_pdf_render_duration_seconds_count");
  });

  it("labels approved sheets with approval=\"approved\"", async () => {
    __resetMetricsForTests();
    await generateSheetPdfV2({ ...BASE_SHEET, approval: { version: 1, approvedAt: "2026-04-19T09:00:00.000Z", approverName: "Jane Doe" } });
    const text = renderMetrics();
    expect(text).toContain('approval="approved"');
    expect(text).not.toContain('approval="draft"');
  });

  it("counters accumulate across multiple renders", async () => {
    __resetMetricsForTests();
    await generateSheetPdfV2(BASE_SHEET);
    await generateSheetPdfV2(BASE_SHEET);
    await generateSheetPdfV2(BASE_SHEET);
    const counterLine = renderMetrics().split("\n")
      .find((line) => line.startsWith("hallkeeper_pdf_render_total{") && line.includes('status="ok"') && line.includes('approval="draft"'));
    expect(counterLine).toMatch(/\s3\s*$/u);
  });
});

// ---------------------------------------------------------------------------
// A, then D (T-696; docs/superpowers/specs/2026-11-06-hallkeeper-sheet-a-d-f-design.md):
// page 1 is the brief with the room beside what to keep in view; page 2 opens
// with the setup's progress rail, the steps beside a rail of what to keep in view.
// ---------------------------------------------------------------------------

describe("A, then D (T-696): the brief with the room, then the setup to tick", () => {
  /** pdfkit's stroke colour for brick (#8a3522), as it writes it. */
  const BRICK_STROKE = "0.5411764705882353 0.20784313725490197 0.13333333333333333 SCN";
  const render = async (): Promise<Buffer> => generateSheetPdfV2(await withPaperCheck(weddingSheet(), true));

  it("says when guests come in, rather than when the event starts", async () => {
    const first = textOf(pdfPages(await render())[0] ?? []);
    expect(first).toContain("GUESTS IN");
    expect(first).not.toContain("STARTS");
  });

  it("draws the room on page 1, with Keep in view beside it", async () => {
    const first = pdfPages(await render())[0] ?? [];
    const north = first.find((line) => line.text === "NORTH WALL");
    const keep = first.find((line) => line.text === "KEEP IN VIEW");
    if (north === undefined || keep === undefined) throw new Error("page 1 should carry the plan and Keep in view");
    expect(keep.x).toBeGreaterThan(PAGE_W * 0.55);
    expect(Math.abs(keep.y - north.y)).toBeLessThan(40);
  });

  it("gives each care fact its own line, the place apart from its words", async () => {
    const lines = (pdfPages(await render())[0] ?? []).map((line) => line.text);
    expect(lines).toContain("Table 5, seat 4");
    expect(lines.some((text) => text.startsWith("severe peanut allergy"))).toBe(true);
    expect(lines).toContain("Table 9");
    expect(lines).toContain("two guests coeliac.");
  });

  it("reads each line the planner typed by itself, so two allergies on two lines stand under their own tables", async () => {
    const instructions: EventInstructions = { ...EMPTY_INSTRUCTIONS,
      dietary: { vegetarian: 0, vegan: 0, glutenFree: 0, nutFree: 0, halal: 0, kosher: 0, otherAllergies: "Table 5: sesame\nTable 3: nut allergy" },
      accessibility: { hearingLoopRequired: false, hearingLoopZone: null, wheelchairSpaces: 0, stepFreeRouteRequired: false, signLanguageInterpreter: false, largePrintProgrammes: 0,
        notes: "Table 8: space for a walking frame\nTable 2: near the door" } };
    for (const page of pdfPages(await generateSheetPdfV2({ ...BASE_SHEET, instructions }))) {
      const lines = page.map((line) => line.text);
      const from = lines.indexOf("KEEP IN VIEW");
      expect(lines.slice(from, from + 9)).toEqual(["KEEP IN VIEW",
        "Table 5", "sesame", "Table 3", "nut allergy", "Table 8", "space for a walking frame", "Table 2", "near the door"]);
    }
  });

  /** What the paper says for an allergy note wherever it has Keep in view, beside the room and beside the setup: down to the access need that comes next. */
  const keptInView = async (otherAllergies: string): Promise<string[][]> => {
    const instructions: EventInstructions = { ...EMPTY_INSTRUCTIONS,
      dietary: { vegetarian: 0, vegan: 0, glutenFree: 0, nutFree: 0, halal: 0, kosher: 0, otherAllergies },
      accessibility: { hearingLoopRequired: false, hearingLoopZone: null, wheelchairSpaces: 1, stepFreeRouteRequired: false, signLanguageInterpreter: false, largePrintProgrammes: 0, notes: "" } };
    return pdfPages(await generateSheetPdfV2({ ...weddingSheet(), instructions })).map((page) => page.map((line) => line.text))
      .filter((lines) => lines.includes("KEEP IN VIEW"))
      .map((lines) => lines.slice(lines.indexOf("KEEP IN VIEW") + 1, lines.indexOf("1 wheelchair space")));
  };

  it.each([
    ["one line, as it always was", "Table 5, seat 4: severe nut allergy", ["Table 5, seat 4", "severe nut allergy"]],
    ["one line with full stops, as it always was", "Table 5: sesame. Table 3: nut allergy.", ["Table 5", "sesame.", "Table 3", "nut allergy."]],
    ["a line without a table between two with one", "Table 5: sesame\ntwo guests coeliac\nTable 3: nut allergy", ["Table 5", "sesame", "two guests coeliac", "Table 3", "nut allergy"]],
    ["the same allergy at two tables", "Table 5: sesame\nTable 3: sesame", ["Table 5", "sesame", "Table 3", "sesame"]],
    ["words before the number, and a line for two tables", "Round table 5: sesame\nTables 3 and 4: no egg\nTop table: nuts", ["Round table 5", "sesame", "Tables 3 and 4", "no egg", "Top table", "nuts"]],
    ["blank lines, and line ends as Windows writes them", "Table 5: sesame\r\n\r\n  \r\nTable 3: nut allergy\r\n", ["Table 5", "sesame", "Table 3", "nut allergy"]],
    ["tables without a colon", "T5 sesame\nT3 nut allergy", ["T5 sesame", "T3 nut allergy"]],
    ["each table on a line of its own, the words below it", "Table 5:\nsesame\negg\n\nTable 3:\n\nnut allergy", ["Table 5", "sesame", "egg", "Table 3", "nut allergy"]],
    ["a heading over lines that name their own tables", "Allergies:\nTable 5: sesame\nTable 3: nut allergy", ["Allergies:", "Table 5", "sesame", "Table 3", "nut allergy"]],
    ["a table on a line of its own, its seats below it", "Table 3: nut allergy\nTable 5 :\nSeat 4: sesame\nSeat 6: egg", ["Table 3", "nut allergy", "Table 5:", "Seat 4", "sesame", "Seat 6", "egg"]],
    ["tables left empty in a list, which never share the next one's allergy", "Table 1:\nTable 2: nuts\nTable 3:\nTable 4:\nTable 5: egg\nTable 6:", ["Table 1:", "Table 2", "nuts", "Table 3:", "Table 4:", "Table 5", "egg", "Table 6:"]],
    ["a last line that ends in a colon, as it always was", "Table 5: sesame.\nTable 3:", ["Table 5", "sesame.", "Table 3:"]],
  ])("prints under Keep in view every word of an allergy note, each under its own table: %s", async (_form, note, printed) => {
    // This sheet has notes to its lines as well. Page 1 says so beside the heading, the narrower panel beside the setup under the last need.
    expect(await keptInView(note)).toEqual([["Read the notes too.", ...printed], printed]);
  });

  it.each([
    ["each table with its allergy", (table: number) => `Table ${String(table)}: nut allergy`, "nut allergy"],
    ["each table above its seat", (table: number) => `Table ${String(table)}:\nSeat 4: nuts`, "Seat 4"],
  ])("never ends a page with a table whose allergy is overleaf: %s", async (_form, typed, next) => {
    for (const tables of [13, 14, 15, 16, 17, 18]) {
      const instructions: EventInstructions = { ...EMPTY_INSTRUCTIONS, dietary: { vegetarian: 0, vegan: 0, glutenFree: 0, nutFree: 0, halal: 0, kosher: 0,
        otherAllergies: Array.from({ length: tables }, (_, index) => typed(index + 1)).join("\n") } };
      const pages = pdfPages(await generateSheetPdfV2({ ...weddingSheet(), instructions })).map((page) => page.map((line) => line.text));
      const below = pages.flatMap((lines) => lines.flatMap((text, index) => /^(?:Table \d+:?|Seat 4)$/u.test(text) ? [`${text.replace(":", "")}: ${lines[index + 1] ?? "the page ends"}`] : []));
      const once = Array.from({ length: tables }, (_, index) => `Table ${String(index + 1)}: ${next}`);
      expect(below.filter((text) => text.startsWith("Table"))).toEqual([...once, ...once]);
      expect(below.filter((text) => text.startsWith("Seat")).every((text) => text === "Seat 4: nuts")).toBe(true);
    }
  }, 60_000);

  it("takes no more paper for a note of nothing but headings than for the same lines without their colons", async () => {
    const [headings, words] = await Promise.all(["Seat 4:", "Seat 4"].map(async (line) => {
      const otherAllergies = Array.from({ length: 100 }, () => line).join("\n");
      return pdfPages(await generateSheetPdfV2({ ...weddingSheet(), instructions: { ...EMPTY_INSTRUCTIONS,
        dietary: { vegetarian: 0, vegan: 0, glutenFree: 0, nutFree: 0, halal: 0, kosher: 0, otherAllergies } } })).length;
    }));
    expect(headings).toBeLessThanOrEqual(words ?? 0);
  });

  it("puts who to call beside who is on duty, under the room", async () => {
    const first = pdfPages(await render())[0] ?? [];
    const at = (text: string): PdfLine => {
      const line = first.find((candidate) => candidate.text === text);
      if (line === undefined) throw new Error(`page 1 should carry "${text}"`);
      return line;
    };
    const call = at("CALL ON THE DAY");
    const duty = at("ON DUTY");
    expect(call.y).toBeLessThan(at("SOUTH WALL").y);
    expect(duty.y).toBeCloseTo(call.y, 1);
    expect(duty.x).toBeGreaterThan(call.x + 100);
    for (const words of ["Kirsty Mackenzie", "Bride's sister", "07700 900412", "Callum Reid", "Duty manager"]) at(words);
  });

  it("rings on the plan each table the care words name", async () => {
    const [first] = pdfPageContents(await render());
    expect((first ?? "").split(BRICK_STROKE).length - 1).toBe(3);
  });

  it("opens page 2 with the setup's progress rail, before the first step's lines", async () => {
    const second = textOf(pdfPages(await render())[1] ?? []);
    let at = 0;
    for (const words of ["Structure", "10:00", "Furniture", "11:00", "Dress", "12:00", "Technical", "12:30", "Final touches", "13:30", "Room ready", "13:30", "Guests in", "14:30"]) {
      const found = second.indexOf(words, at);
      expect(found, words).toBeGreaterThanOrEqual(at);
      at = found + words.length;
    }
    expect(second.indexOf("Guests in")).toBeLessThan(second.indexOf("Staging Deck"));
  });

  it("heads the setup's own page with the event, its guests and whether this copy is approved", async () => {
    const second = textOf(pdfPages(await render())[1] ?? []);
    let at = 0;
    for (const words of ["Mackenzie–Ross wedding breakfast", "Saturday 24 October · Grand Hall · 120 guests · Dinner rounds",
      "Approved by Fiona Grant · v3, issued 22 Oct 16:12, printed 24 Oct 07:42", "SETUP, IN ORDER"]) {
      const found = second.indexOf(words, at);
      expect(found, words).toBeGreaterThanOrEqual(at);
      at = found + words.length;
    }
  });

  it("warns on the setup's own page too when the copy is a draft", async () => {
    const pages = pdfPages(await generateSheetPdfV2(await withPaperCheck(boardMeetingSheet(), false)));
    expect(pages).toHaveLength(2);
    expect(textOf(pages[1] ?? [])).toContain("Draft, printed 24 Oct 07:05 · not yet approved. Check with the duty manager before setting up.");
  });

  it("keeps what to keep in view and who to call beside the steps on page 2", async () => {
    const second = pdfPages(await render())[1] ?? [];
    const keep = second.find((line) => line.text === "KEEP IN VIEW");
    if (keep === undefined) throw new Error("page 2 should carry Keep in view");
    expect(keep.x).toBeGreaterThan(PAGE_W * 0.6);
    expect(textOf(second)).toContain("07700 900412");
  });

  it("states each step's deadline, with its reason on a line of its own", async () => {
    const lines = pdfPages(await render()).flat().map((line) => line.text);
    expect(lines).toContain("by 10:00");
    expect(lines).toContain("Band loads in at 10:15");
  });

  it("keeps the planner's words under the day when page 1 has room for them", async () => {
    const sheet: HallkeeperSheetV2 = { ...BASE_SHEET, instructions: { ...EMPTY_INSTRUCTIONS,
      specialInstructions: "Keep the north aisle clear for the photographer.", accessNotes: "Florist unloads at the service door." } };
    const pages = pdfPages(await generateSheetPdfV2(sheet));
    expect(pages).toHaveLength(1);
    const first = textOf(pages[0] ?? []);
    expect(first.indexOf("Keep the north aisle clear for the photographer.")).toBeGreaterThan(first.indexOf("THE DAY, IN ORDER"));
    expect(first).toContain("Florist unloads at the service door.");
    expect(first).not.toContain("above the setup's steps");
    // In the left column, under the day, not across the page.
    const words = (pages[0] ?? []).find((line) => line.text === "Keep the north aisle clear for the photographer.");
    if (words === undefined) throw new Error("page 1 should carry the planner's words on a line of their own");
    expect(words.x).toBeCloseTo(MARGIN, 0);
    expect(words.x2).toBeLessThanOrEqual(MARGIN + Math.round((PAGE_W - 2 * MARGIN) * 0.6));
  });

  it("opens the setup with the planner's words when page 1 is full, and page 1 says where they are", async () => {
    // The wedding less the service door's 18:00 locking: one day line fewer, the
    // line "08:00 Setup starts" took (18 Nov 2026), so page 1 has room to point.
    const sheet = weddingWith((instructions) => ({ ...instructions, doorSchedule: { entries: (instructions.doorSchedule?.entries ?? []).map((entry) =>
      entry.label === "Service door" ? { ...entry, events: entry.events.filter((event) => event.kind === "open") } : entry) } }));
    const [first, second] = pdfPages(await generateSheetPdfV2(await withPaperCheck(sheet, true))).map((page) => textOf(page));
    expect(first).toContain("FROM THE PLANNER On page 2, above the setup's steps.");
    expect(first).not.toContain("Petals only on the stairs");
    let at = 0;
    for (const words of ["Guests in", "FROM THE PLANNER", "Petals only on the stairs", "ACCESS AND LOAD-IN", "Band's van leaves before 12:00", "Staging Deck"]) {
      const found = (second ?? "").indexOf(words, at);
      expect(found, words).toBeGreaterThanOrEqual(at);
      at = found + words.length;
    }
  });

  it("sets a setup that fits under the brief on page 1 full width, with Keep in view shown once", async () => {
    const pages = pdfPages(await generateSheetPdfV2(BASE_SHEET));
    expect(pages).toHaveLength(1);
    const first = pages[0] ?? [];
    expect(first.filter((line) => line.text === "KEEP IN VIEW")).toHaveLength(1);
    const rail = first.find((line) => line.text === "SETUP, IN ORDER");
    const place = first.find((line) => line.text === "Centre");
    if (rail === undefined || place === undefined) throw new Error("page 1 should carry the setup");
    expect(place.y).toBeLessThan(rail.y);
    // Full width: the line's place stands at the page's right, where the rail would otherwise run.
    expect(place.x).toBeGreaterThan(PAGE_W * 0.6);
  });

  it("keeps each table's chairs on its own line when the setup sits under the brief on page 1, so a short sheet stays one page", async () => {
    const sheet: HallkeeperSheetV2 = { ...BASE_SHEET, instructions: { ...EMPTY_INSTRUCTIONS, specialInstructions: "Keep the north aisle clear for the photographer." } };
    const pages = pdfPages(await generateSheetPdfV2(sheet));
    expect(pages).toHaveLength(1);
    // The store above still counts "80 Chairs for the tables"; the setup has no line of its own for them.
    const text = textOf(pages[0] ?? []);
    const setup = text.slice(text.indexOf("SETUP, IN ORDER"));
    expect(setup).toContain("8 6ft Round Table 10 chairs each");
    expect(setup).not.toContain("Chairs for the tables");
  });

  it("puts the seated chairs' notes under the chairs line, where the crew sets those chairs", async () => {
    const text = pdfText(await generateSheetPdfV2(withSeatNotes(2)));
    // Page 1's store counts the same chairs; the setup's line follows its tables.
    const tables = text.indexOf("Trestle Table (White Cloth)", text.indexOf("SETUP, IN ORDER"));
    const line = text.indexOf("120 Chiavari Wedding Chair", tables);
    expect(tables).toBeGreaterThan(text.indexOf("SETUP, IN ORDER"));
    expect(line).toBeGreaterThan(tables);
    for (const seat of ["Seat 1: guest needs the aisle side", "Seat 2: guest needs the aisle side"]) {
      expect(text.indexOf(seat, line), seat).toBeGreaterThan(line);
      expect(text.indexOf(seat, line), seat).toBeLessThan(text.indexOf("Cake Cutting Table", line));
    }
    expect(text).not.toContain("NOTES ON THE PLAN");
  });

  it("lists the plan's numbered notes that no setup line carries, after the steps", async () => {
    // A noted piece that the copy's setup lines lost.
    const sheet = weddingWithPlan((objects) => {
      const poseur = objects.find((object) => standsAt(object, 8.2, 4.2));
      if (poseur === undefined) throw new Error("the wedding has a poseur at (8.2, 4.2)");
      return [...objects, { ...poseur, objectId: "00000000-0000-4000-8000-0000000bb001", x: 9.4, z: -3.6, note: "Fire blanket here; keep the corner clear" }];
    });
    const text = pdfText(await generateSheetPdfV2(sheet));
    const listed = text.indexOf("NOTES ON THE PLAN");
    // The last "Final touches" is the final step's head; the first is the rail's station.
    expect(listed).toBeGreaterThan(text.lastIndexOf("Final touches"));
    expect(text.indexOf("Fire blanket here; keep the corner clear", listed)).toBeGreaterThan(listed);
  });

  it("starts the setup on the page a long brief ran onto, rather than a page later", async () => {
    const pages = pdfPages(await generateSheetPdfV2(await withPaperCheck(briefThatRunsOver(), true))).map((page) => textOf(page));
    expect(pages[0]).not.toContain("SETUP, IN ORDER");
    expect(pages[1]).toContain("SETUP, IN ORDER");
    expect(pages.length).toBeLessThanOrEqual(3);
  });

  it("sets a line's notes under its name, so a long place beside them adds no gap", async () => {
    const second = pdfPages(await render())[1] ?? [];
    const lastNote = second.find((line) => line.text.endsWith("catering has the card"));
    // The next line after the round tables: the top table's trestles, as the tables that seat chairs lead the step.
    const next = second.find((line) => line.text === "Trestle Table (White Cloth)");
    if (lastNote === undefined || next === undefined) throw new Error("page 2 should carry the round tables' notes and the top table's trestles");
    expect(lastNote.y - next.y).toBeLessThan(30);
  });
});

// ---------------------------------------------------------------------------
// What #415's review found (12 November 2026): care facts that carry a clock
// time, the planner's words when page 1 is full or nothing is placed, the
// rail's times, the plan's names and rings, and the branches the first tests
// left out.
// ---------------------------------------------------------------------------

describe("generateSheetPdfV2: what the tables are dressed with", () => {
  const rows = (sheet: HallkeeperSheetV2) => sheet.phases.flatMap((phase) => phase.zones.flatMap((zone) => zone.rows));
  type Row = ReturnType<typeof rows>[number];
  const withRows = (sheet: HallkeeperSheetV2, change: (row: Row) => Row): HallkeeperSheetV2 =>
    ({ ...sheet, phases: sheet.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map(change) })) })) });
  const ROUNDS = "White linen (Tables 1–5) · Black linen (Table 6) · Dinner place setting · Chairs: Chiavari gold · Centrepiece: candelabra (Tables 1, 4)";

  it("prints it under the line's name, once for all the tables of the line, and each table's own cloth on a line to fetch", async () => {
    const sheet = dressedDinnerSheet();
    const pdf = await generateSheetPdfV2(sheet);
    const text = textOf(pdfPages(pdf).flat());
    // The six rounds stand in two parts of the room, and the paper puts them on one line.
    expect(rows(sheet).filter((row) => row.name.startsWith("6ft Round Table"))).toHaveLength(2);
    expect(text.split(ROUNDS)).toHaveLength(2);
    // The two poseur tables have no names, and stand in two parts as well.
    expect(text).toContain("White linen (1 of 2 tables: South wall 1)");
    expect(text).toContain("White linen · Place setting: plates, cutlery and glasses");
    expect(printedSetupLines(pdf).filter((line) => /linen/iu.test(line.name)).map((line) => [line.qty, line.name]).sort()).toEqual([
      [1, "Black Poseur Table Linen"], [1, "Black Round Table Linen"], [1, "White Poseur Table Linen"], [3, "White linen (6ft Trestle Table)"], [5, "White linen (6ft Round Table)"],
    ]);
    expect(roomDisagreements(sheet, pdf)).toEqual([]);
  });

  it("sets it between the name and the notes, quieter than the name and without a note's mark", async () => {
    const lines = pdfPages(await generateSheetPdfV2(dressedDinnerSheet())).flat();
    const first = (start: string): PdfLine => {
      const found = lines.find((line) => plainSpaces(line.text).startsWith(start));
      if (found === undefined) throw new Error(`the paper has no line that starts "${start}"`);
      return found;
    };
    const said = first("White linen (Tables 1–5)");
    const name = lines.filter((line) => line.text.startsWith("6ft Round Table") && line.y > said.y).at(-1);
    const note = lines.filter((line) => line.text.includes("Keep the aisle side clear") && line.y < said.y).at(0);
    if (name === undefined || note === undefined) throw new Error("the rounds have a name above and a note below");
    expect(said.x).toBeCloseTo(name.x, 1);
    expect(said.size).toBeLessThan(name.size);
    expect(note.x).toBeGreaterThan(said.x);
  });

  it("says in which part of the room the tables stand that nobody named, inside the page and on no page more", async () => {
    const dinner = await generateSheetPdfV2(dressedDinnerSheet("unnamed"));
    const text = textOf(pdfPages(dinner).flat());
    expect(text).toContain("White linen (5 of 6 tables: South wall 2, Centre 3) · Black linen (1 of 6 tables: South wall 1) · Dinner place setting · Chairs: Chiavari gold · Centrepiece: candelabra (2 of 6 tables: South wall 1, Centre 1)");

    const plain = pdfPages(await generateSheetPdfV2(weddingSheet({ named: false })));
    const flowers = pdfPages(await generateSheetPdfV2(weddingSheet({ named: false, dressed: (table) => (table % 4 === 1 ? { centerpiece: "low white florals" } : {}) })));
    expect(textOf(flowers.flat())).toContain("Centrepiece: low white florals (3 of 11 tables: South wall 1, Entrance 1, West wall 1)");
    expect(flowers).toHaveLength(plain.length);
    expectInsideMargins(flowers);
  });

  it("prints every part of the room of the longest, inside the page", async () => {
    // Eighty letters: as many as the planner takes.
    const words = `Centrepiece: ${"tall white florals on a mirrored stand with six candles about the foot of it all".padEnd(80, "s")}`;
    const [[phase], [round]] = [BASE_SHEET.phases, rows(BASE_SHEET)];
    if (phase === undefined || round === undefined) throw new Error("the sheet sets a round table");
    const everywhere = { ...BASE_SHEET, phases: [{ ...phase, zones: ZONES.map((zone, index) => ({ zone, rows: [{ ...round, key: `furniture|${zone}|${round.name}|0`, qty: 19 - index, notes: "", positions: [],
      dressing: [{ part: "centrepiece" as const, words, tables: 12 }] }] })) }] };
    const pages = pdfPages(await generateSheetPdfV2(everywhere));
    expectInsideMargins(pages);
    expect(textOf(pages.flat())).toContain(`${words} (84 of 112 tables: ${ZONES.map((zone) => `${zone} 12`).join(", ")})`);
  });

  it("sends nobody to the notes for it", async () => {
    const quiet = withRows({ ...dressedDinnerSheet(), floorPlan: undefined, instructions: EMPTY_INSTRUCTIONS }, (row) => ({ ...row, notes: "" }));
    const text = textOf(pdfPages(await generateSheetPdfV2(quiet)).flat());
    expect(text).toContain(ROUNDS);
    expect(text).not.toMatch(/\bnotes?\b/iu);
  });

  it("prints every word of the longest, inside the page", async () => {
    const pages = pdfPages(await generateSheetPdfV2(dressedDinnerSheet("longest")));
    expectInsideMargins(pages);
    const text = textOf(pages.flat());
    // Forty letters and eighty: as many as the planner takes.
    for (let n = 1; n <= 6; n++) {
      expect(text).toContain(`Chairs: Table ${String(n)}: a gilded chair with a cushion o (Table ${String(n)})`);
      expect(text).toContain(`Centrepiece: Table ${String(n)}: tall white florals on a mirrored stand with six candles about the foot (Table ${String(n)})`);
    }
    // No line of a table's words is set over another: each stands at least its own letters' height below the last.
    for (const page of pages) {
      const column = page.filter((line) => /Inter\w*-(?:Regular|Medium)$/u.test(line.font) && line.size > 8 && line.size < 10).sort((a, b) => b.y - a.y);
      for (const [index, line] of column.entries()) {
        const above = column.slice(0, index).filter((other) => Math.abs(other.x - line.x) < 0.5).at(-1);
        if (above !== undefined) expect(above.y - line.y, `"${line.text.slice(0, 40)}" under "${above.text.slice(0, 40)}"`).toBeGreaterThan(8);
      }
    }
  });

  it("goes on over the page with what a page cannot hold", async () => {
    const dressing: Row["dressing"] = Array.from({ length: 90 }, (_, n) => ({
      part: "centrepiece" as const, words: `Centrepiece: number ${String(n + 1)} of the hall's own, tall white florals on a mirrored stand with candles`, tables: 1, names: [`Table ${String(n + 1)}`],
    }));
    const sheet = withRows(BASE_SHEET, (row) => ({ ...row, qty: 90, labels: dressing.map((said) => said.names?.[0] ?? ""), dressing, notes: "The florist comes at noon" }));
    const pages = pdfPages(await generateSheetPdfV2(sheet));
    expectInsideMargins(pages);
    const text = textOf(pages.flatMap((page) => page.filter((line) => !isFooter(line))));
    for (let n = 1; n <= 90; n++) expect(text).toContain(`Centrepiece: number ${String(n)} of the hall's own, tall white florals on a mirrored stand with candles (Table ${String(n)})`);
    expect(text.indexOf("The florist comes at noon")).toBeGreaterThan(text.indexOf("Centrepiece: number 90"));
  });

  it("leaves a sheet approved before as it printed", async () => {
    const lines = pdfPages(await generateSheetPdfV2(withRows(BASE_SHEET, (row) => ({ ...row, notes: "Keep the aisle clear" })))).flat();
    const note = lines.findIndex((line) => plainSpaces(line.text) === "Keep the aisle clear");
    const name = lines.slice(0, note).filter((line) => plainSpaces(line.text) === "6ft Round Table").at(-1);
    expect((name?.y ?? Number.NaN) - (lines[note]?.y ?? Number.NaN)).toBeCloseTo(FROZEN_NAME_TO_NOTE, 1);
  });
});

/** The wedding with so many dietary notes that its brief runs a little way onto page 2, where the setup then starts. */
function briefThatRunsOver(): HallkeeperSheetV2 {
  const base = weddingSheet();
  const instructions = base.instructions ?? EMPTY_INSTRUCTIONS;
  const dietary = instructions.dietary;
  if (dietary === null) throw new Error("the wedding records its dietary needs");
  const more = Array.from({ length: 4 }, (_, n) => `Table ${String(n + 1)}: one guest avoids sesame.`).join(" ");
  return { ...base, instructions: { ...instructions, dietary: { ...dietary, otherAllergies: `${dietary.otherAllergies} ${more}` } } };
}

/** An instant on the wedding's own clock: BST on Saturday 24 October 2026, or `dayOffset` days away. */
function bst(hour: number, minute = 0, dayOffset = 0): string {
  return new Date(Date.UTC(2026, 9, 24 + dayOffset, hour - 1, minute)).toISOString();
}

/** The wedding with its instructions changed. */
function weddingWith(change: (instructions: EventInstructions) => EventInstructions): HallkeeperSheetV2 {
  const base = weddingSheet();
  return { ...base, instructions: change(base.instructions ?? EMPTY_INSTRUCTIONS) };
}

/** The wedding with `count` more door times in its day. */
function weddingWithDoorTimes(count: number): HallkeeperSheetV2 {
  return weddingWith((instructions) => ({ ...instructions, doorSchedule: { entries: [
    ...(instructions.doorSchedule?.entries ?? []),
    { label: "Saloon door", events: Array.from({ length: count }, (_, n) => ({
      at: bst(15 + Math.floor(n / 2), (n % 2) * 30), kind: n % 2 === 0 ? "open" as const : "lock" as const, note: "" })) },
  ] } }));
}

/** The wedding with `count` more allergy sentences, each a line of its own in Keep in view. */
function weddingWithAllergies(count: number): HallkeeperSheetV2 {
  return weddingWith((instructions) => {
    const dietary = instructions.dietary;
    if (dietary === null) throw new Error("the wedding records its dietary needs");
    const more = Array.from({ length: count }, (_, n) => `Table ${String((n % 11) + 1)}: one guest avoids sesame.`).join(" ");
    return { ...instructions, dietary: { ...dietary, otherAllergies: `${dietary.otherAllergies} ${more}` } };
  });
}

/** The wedding with its plan's pieces changed. */
function weddingWithPlan(change: (objects: HallkeeperFloorPlan["objects"]) => HallkeeperFloorPlan["objects"]): HallkeeperSheetV2 {
  const base = weddingSheet();
  const plan = base.floorPlan;
  if (plan === null || plan === undefined) throw new Error("the wedding has a plan");
  return { ...base, floorPlan: { ...plan, objects: change(plan.objects) } };
}

/** The board meeting with one piece named by the planner: by default its projector, a piece too small for "Slides", alone on the floor west of the tables. */
function boardWithProjectorNamed(label = "Slides", piece = "Laser Projector"): HallkeeperSheetV2 {
  const base = boardMeetingSheet();
  const plan = base.floorPlan;
  if (plan === null || plan === undefined) throw new Error("the board meeting has a plan");
  return { ...base, floorPlan: { ...plan, objects: plan.objects.map((object) => (object.name === piece ? { ...object, label } : object)) } };
}

/** The board meeting with its projector screen named: a piece turned a quarter round against the east wall, tall and narrow on the page. */
const boardWithScreenNamed = (): HallkeeperSheetV2 => boardWithProjectorNamed("Screen", "Projector Screen");

/** Whether a piece stands at (x, z) metres on the plan. */
function standsAt(object: { readonly x: number; readonly z: number }, x: number, z: number): boolean {
  return Math.abs(object.x - x) < 0.01 && Math.abs(object.z - z) < 0.01;
}

// The plan as it prints (plan-drawing.ts). pdfkit writes a box piece as its
// four corners and a round piece as four curves, top-down on the page, each
// followed by its fill and stroke. A copper number is a round with a copper
// stroke, a tight gangway's plate a box with small round corners, and the
// room's outline is the first closed path stroked at 1.1 pt.

/** A box on the page, y growing down the page as pdfkit draws. */
interface Box { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }
interface PlanShape extends Box { readonly fill: string; readonly stroke: string; readonly round: boolean }
/** A name on the plan: its line, the box its ink takes, each glyph's own ink box, its baseline, and the middle of its capitals. */
interface PlanName { readonly line: PdfLine; readonly box: Box; readonly glyphs: readonly Box[]; readonly baseline: number; readonly x: number; readonly y: number }
/** A tight gangway's plate, with the mark on it. */
interface PlanPlate extends Box { readonly mark: string }
interface PlanReading { readonly floor: Box; readonly pieces: readonly PlanShape[]; readonly markers: readonly PlanShape[]; readonly plates: readonly PlanPlate[]; readonly names: readonly PlanName[] }

/** A sweep renders a sheet once per step, 30 to 40 times: on a busy machine that runs past Vitest's 10 s default. */
const SWEEP_TIMEOUT = 60_000;

const NUM = String.raw`(-?[\d.]+)`;
const BOX_PIECE = new RegExp(String.raw`${NUM} ${NUM} m\n${NUM} ${NUM} l\n${NUM} ${NUM} l\n${NUM} ${NUM} l\nh\n\/DeviceRGB cs\n([\d.]+ [\d.]+ [\d.]+) scn\n\/DeviceRGB CS\n([\d.]+ [\d.]+ [\d.]+) SCN\nB\n`, "gu");
const ROUND_PIECE = new RegExp(String.raw`${NUM} -?[\d.]+ m\n(?:-?[\d.]+ ){5}${NUM} c\n(?:-?[\d.]+ ){4}${NUM} -?[\d.]+ c\n(?:-?[\d.]+ ){5}${NUM} c\n(?:-?[\d.]+ ){5}-?[\d.]+ c\nh\n(?:[\d.]+ w\n)?\/DeviceRGB cs\n([\d.]+ [\d.]+ [\d.]+) scn\n\/DeviceRGB CS\n([\d.]+ [\d.]+ [\d.]+) SCN\nB\n`, "gu");
const PLATE = new RegExp(String.raw`-?[\d.]+ ${NUM} m\n-?[\d.]+ -?[\d.]+ l\n(?:-?[\d.]+ ){4}${NUM} -?[\d.]+ c\n-?[\d.]+ -?[\d.]+ l\n(?:-?[\d.]+ ){5}${NUM} c\n-?[\d.]+ -?[\d.]+ l\n(?:-?[\d.]+ ){4}${NUM} -?[\d.]+ c\n-?[\d.]+ -?[\d.]+ l\n(?:-?[\d.]+ ){5}-?[\d.]+ c\nh\n0\.8 w\n`, "gu");
const ROOM_OUTLINE = /((?:-?[\d.]+ -?[\d.]+ [ml]\n)+)h\n1\.1 w\n/u;

const hexOf = (rgb: string): string => `#${rgb.split(" ").map((part) => Math.round(Number(part) * 255).toString(16).padStart(2, "0")).join("")}`;
const boxesMeet = (a: Box, b: Box): boolean => a.left < b.right - 0.1 && b.left < a.right - 0.1 && a.top < b.bottom - 0.1 && b.top < a.bottom - 0.1;

/** Whether a box shares any ground with a shape: a round one by its circle, not its corners. */
function touches(box: Box, shape: PlanShape): boolean {
  if (!shape.round) return boxesMeet(box, shape);
  const cx = (shape.left + shape.right) / 2;
  const cy = (shape.top + shape.bottom) / 2;
  return Math.hypot(Math.max(box.left - cx, 0, cx - box.right), Math.max(box.top - cy, 0, cy - box.bottom)) < (shape.right - shape.left) / 2 - 0.1;
}

function holds(shape: PlanShape, x: number, y: number): boolean {
  if (shape.round) return Math.hypot(x - (shape.left + shape.right) / 2, y - (shape.top + shape.bottom) / 2) <= (shape.right - shape.left) / 2;
  return x >= shape.left && x <= shape.right && y >= shape.top && y <= shape.bottom;
}

/** How far a box is from a shape's box: 0 where they meet. */
function gapBetween(box: Box, shape: Box): number {
  return Math.hypot(Math.max(shape.left - box.right, 0, box.left - shape.right), Math.max(shape.top - box.bottom, 0, box.top - shape.bottom));
}

// A white box as pdfkit fills one (a name's backing, the code's ground): its rect, then the fill. A box piece's
// outline: the line width set just before its four corners' path.
const WHITE_BOX = new RegExp(String.raw`${NUM} ${NUM} ${NUM} ${NUM} re\n\/DeviceRGB cs\n1 1 1 scn\nf\n`, "gu");
const OUTLINED_BOX = new RegExp(String.raw`([\d.]+) w\n${NUM} ${NUM} m\n${NUM} ${NUM} l\n${NUM} ${NUM} l\n${NUM} ${NUM} l\nh\n`, "gu");

/** The white boxes a page fills, y down the page as pdfkit draws. */
function whiteBoxes(content: string): Box[] {
  return [...content.matchAll(WHITE_BOX)].map((match) => {
    const [x, y, w, h] = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
    return { left: x, top: y, right: x + w, bottom: y + h };
  });
}

/** The width a box piece's outline is stroked at, read where the page draws that piece. */
function outlineWeight(content: string, piece: Box): number {
  for (const match of content.matchAll(OUTLINED_BOX)) {
    const xs = [match[2], match[4], match[6], match[8]].map(Number);
    const ys = [match[3], match[5], match[7], match[9]].map(Number);
    const at = [Math.min(...xs) - piece.left, Math.max(...xs) - piece.right, Math.min(...ys) - piece.top, Math.max(...ys) - piece.bottom];
    if (at.every((difference) => Math.abs(difference) < 0.001)) return Number(match[1]);
  }
  throw new Error("the page strokes the piece at a width of its own");
}

/** A box in font units, y up, as fontkit gives a glyph's or a run's. */
interface FontBox { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number }
/** A face's glyph outlines as fontkit reads them, in font units with y up: a run's box, and each glyph's with where it stands. */
interface GlyphOutlines {
  readonly unitsPerEm: number;
  layout(text: string): {
    readonly bbox: FontBox;
    readonly glyphs: readonly { readonly bbox: FontBox }[];
    readonly positions: readonly { readonly xAdvance: number; readonly xOffset: number; readonly yOffset: number }[];
  };
}

function isGlyphOutlines(value: unknown): value is GlyphOutlines {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as { unitsPerEm?: unknown; layout?: unknown };
  return typeof candidate.unitsPerEm === "number" && typeof candidate.layout === "function";
}

/** Inter SemiBold's own outlines, from the font file the sheet embeds for the plan's names. */
const NAME_FACE = ((): GlyphOutlines => {
  const doc = new PDFDocument({ size: "A4" });
  registerSheetFonts(doc);
  doc.font("Inter-SemiBold");
  const embedded: unknown = Reflect.get(doc, "_font");
  const face: unknown = typeof embedded === "object" && embedded !== null ? Reflect.get(embedded, "font") : undefined;
  if (!isGlyphOutlines(face)) throw new Error("pdfkit embeds Inter SemiBold with its glyph outlines");
  return face;
})();

/** A name's ink against its line's left edge and its baseline, y down the page: what its glyphs cover, descenders only where it has them. */
function inkOf(text: string, size: number): Box {
  const box = NAME_FACE.layout(text).bbox;
  const scale = size / NAME_FACE.unitsPerEm;
  return { left: box.minX * scale, top: -box.maxY * scale, right: box.maxX * scale, bottom: -box.minY * scale };
}

/** Each of a name's glyphs' ink, against its line's left edge and its baseline, y down the page: a space inks nothing. */
function glyphInkOf(text: string, size: number): Box[] {
  const run = NAME_FACE.layout(text);
  const scale = size / NAME_FACE.unitsPerEm;
  const boxes: Box[] = [];
  let x = 0;
  for (const [index, glyph] of run.glyphs.entries()) {
    const at = run.positions[index];
    if (at === undefined) throw new Error("fontkit gives every glyph a position");
    const box = glyph.bbox;
    if ([box.minX, box.minY, box.maxX, box.maxY].every(Number.isFinite) && box.maxX > box.minX) {
      boxes.push({ left: (x + at.xOffset + box.minX) * scale, top: -(at.yOffset + box.maxY) * scale, right: (x + at.xOffset + box.maxX) * scale, bottom: -(at.yOffset + box.minY) * scale });
    }
    x += at.xAdvance;
  }
  return boxes;
}

/** Each page's plan as it prints, or null on a page that draws none. */
function plansOn(buf: Buffer): (PlanReading | null)[] {
  const pages = pdfPages(buf);
  return pdfPageContents(buf).map((content, index): PlanReading | null => {
    const outline = ROOM_OUTLINE.exec(content);
    if (outline === null) return null;
    const points = [...(outline[1] ?? "").matchAll(/(-?[\d.]+) (-?[\d.]+) [ml]/gu)].map((match) => ({ x: Number(match[1]), y: Number(match[2]) }));
    const floor: Box = {
      left: Math.min(...points.map((point) => point.x)), top: Math.min(...points.map((point) => point.y)),
      right: Math.max(...points.map((point) => point.x)), bottom: Math.max(...points.map((point) => point.y)),
    };
    const shapes = [
      ...[...content.matchAll(BOX_PIECE)].map((match): PlanShape => {
        const xs = [match[1], match[3], match[5], match[7]].map(Number);
        const ys = [match[2], match[4], match[6], match[8]].map(Number);
        return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys), fill: hexOf(match[9] ?? ""), stroke: hexOf(match[10] ?? ""), round: false };
      }),
      ...[...content.matchAll(ROUND_PIECE)].map((match): PlanShape => ({
        left: Number(match[1]), top: Number(match[2]), right: Number(match[3]), bottom: Number(match[4]), fill: hexOf(match[5] ?? ""), stroke: hexOf(match[6] ?? ""), round: true,
      })),
    ].filter((shape) => shape.left >= floor.left - 1 && shape.right <= floor.right + 1 && shape.top >= floor.top - 1 && shape.bottom <= floor.bottom + 1);
    const markers = shapes.filter((shape) => shape.stroke === INK.accent);
    // The setup's page has more boxes with round corners, to tick: those stand off the floor.
    const plates = [...content.matchAll(PLATE)].flatMap((match): PlanPlate[] => {
      const box: Box = { left: Number(match[4]), top: Number(match[1]), right: Number(match[2]), bottom: Number(match[3]) };
      const on = (pages[index] ?? []).filter((line) => {
        const x = (line.x + line.x2) / 2, y = PAGE_H - line.y - line.size * 0.36;
        return x > box.left && x < box.right && y > box.top && y < box.bottom;
      });
      const x = (box.left + box.right) / 2, y = (box.top + box.bottom) / 2;
      return x > floor.left && x < floor.right && y > floor.top && y < floor.bottom ? [{ ...box, mark: on.map((line) => line.text).join(" ") }] : [];
    });
    const names = (pages[index] ?? []).flatMap((line): PlanName[] => {
      const baseline = PAGE_H - line.y;
      const x = (line.x + line.x2) / 2;
      const y = baseline - line.size * 0.36;
      if (!(x > floor.left && x < floor.right && y > floor.top && y < floor.bottom) || markers.some((marker) => holds(marker, x, y))
        || plates.some((plate) => x > plate.left && x < plate.right && y > plate.top && y < plate.bottom)) return [];
      // The ink its glyphs cover, from Inter SemiBold's own outlines: descenders only where the name has them.
      const ink = inkOf(line.text, line.size);
      const glyphs = glyphInkOf(line.text, line.size).map((glyph) => ({ left: line.x + glyph.left, top: baseline + glyph.top, right: line.x + glyph.right, bottom: baseline + glyph.bottom }));
      return [{ line, box: { left: line.x + ink.left, top: baseline + ink.top, right: line.x + ink.right, bottom: baseline + ink.bottom }, glyphs, baseline, x, y }];
    });
    return { floor, pieces: shapes.filter((shape) => shape.stroke !== INK.accent), markers, plates, names };
  });
}

/** The piece a name sits on: the largest one under its middle (a table, not the microphone set on it), never a chair. */
function pieceUnder(plan: PlanReading, name: PlanName): PlanShape | undefined {
  const area = (piece: PlanShape): number => (piece.right - piece.left) * (piece.bottom - piece.top);
  return plan.pieces.filter((piece) => piece.stroke !== INK.chairLine && holds(piece, name.x, name.y)).sort((a, b) => area(b) - area(a))[0];
}

const within = (inner: Box, outer: Box): boolean =>
  inner.left >= outer.left - 0.5 && inner.right <= outer.right + 0.5 && inner.top >= outer.top - 0.5 && inner.bottom <= outer.bottom + 0.5;

/** The pieces of `piece`'s kind standing end to end with it in its line (a run of trestles), west to east. */
function rowOf(plan: PlanReading, piece: PlanShape): PlanShape[] {
  const row = new Set([piece]);
  for (let grown = true; grown;) {
    grown = false;
    for (const other of plan.pieces) {
      if (row.has(other) || other.round || other.fill !== piece.fill || Math.abs(other.top - piece.top) > 1 || Math.abs(other.bottom - piece.bottom) > 1) continue;
      if (![...row].some((member) => other.left <= member.right + 2 && other.right >= member.left - 2)) continue;
      row.add(other);
      grown = true;
    }
  }
  return [...row].sort((a, b) => a.left - b.left);
}

/**
 * A piece and its copies standing in one column, north to south: the plain box pieces sharing one footprint and one
 * left edge, `count` of them. A sweep that adds copies of a named piece finds each of them by name this way, not by
 * which is nearest a name.
 */
function columnOf(plan: PlanReading, count: number): PlanShape[] {
  const footprint = (piece: PlanShape): string => [piece.left, piece.right - piece.left, piece.bottom - piece.top].map((value) => value.toFixed(1)).join(" ");
  const groups = new Map<string, PlanShape[]>();
  for (const piece of plan.pieces) {
    if (piece.round || piece.stroke === INK.chairLine || piece.fill !== "#ffffff") continue;
    groups.set(footprint(piece), [...(groups.get(footprint(piece)) ?? []), piece]);
  }
  const column = [...groups.values()].find((group) => group.length === count);
  if (column === undefined) throw new Error(`the plan has no column of ${String(count)} copies`);
  return [...column].sort((a, b) => a.top - b.top);
}

/** The page box a run of pieces covers together. */
function spanOf(row: readonly PlanShape[]): Box {
  return {
    left: Math.min(...row.map((piece) => piece.left)), top: Math.min(...row.map((piece) => piece.top)),
    right: Math.max(...row.map((piece) => piece.right)), bottom: Math.max(...row.map((piece) => piece.bottom)),
  };
}

/**
 * Every name sits on its piece, along the row its piece stands in, or beside it on clear floor, and meets no
 * copper number, no tight gangway's plate and no other name. A name on its piece keeps its capitals on that piece or its row, and may
 * cover what is set there (the microphone at the chair's place); a name beside its piece meets no piece at all.
 */
function expectNamesClear(plan: PlanReading, what: string): void {
  expect(plan.names.length, what).toBeGreaterThan(0);
  for (const name of plan.names) {
    const label = `${what}: "${name.line.text}"`;
    for (const other of plan.names) if (other !== name) expect(boxesMeet(name.box, other.box), `${label} meets "${other.line.text}"`).toBe(false);
    for (const marker of plan.markers) expect(touches(name.box, marker), `${label} meets a copper number`).toBe(false);
    for (const plate of plan.plates) expect(boxesMeet(name.box, plate), `${label} meets the plate of ${plate.mark}`).toBe(false);
    const under = plan.pieces.filter((piece) => piece.stroke !== INK.chairLine && holds(piece, name.x, name.y));
    const met = plan.pieces.filter((piece) => touches(name.box, piece));
    if (under.length === 0) {
      expect(met, `${label}, set beside its piece, meets a piece`).toEqual([]);
      expect(within(name.box, plan.floor), `${label} stays inside the room`).toBe(true);
    } else {
      const rows = under.flatMap((piece) => rowOf(plan, piece));
      for (const piece of met) expect(rows.includes(piece) || rows.some((host) => within(piece, host)), `${label} meets a piece outside its own row`).toBe(true);
      // Never run off its piece onto the floor or over a wall: its capitals stay on the piece or its row.
      const capitals: Box = { ...name.box, bottom: name.baseline };
      expect(under.some((piece) => within(capitals, spanOf(rowOf(plan, piece)))), `${label} runs off its piece`).toBe(true);
    }
  }
}

describe("the tight gangways of the plan", () => {
  /**
   * The wedding with a tight place south of each of its eleven numbered tables, every second one in the middle of the
   * room, or with all of them within a pace of its first. The third has words of its own.
   */
  function tightWedding(together = false): { readonly sheet: HallkeeperSheetV2; readonly items: readonly GangwayReviewItem[] } {
    const base = weddingSheet();
    const tables = (base.floorPlan?.objects ?? []).filter((object) => /^Table \d+$/u.test(object.label ?? ""));
    const items = tables.map((table, index): GangwayReviewItem => {
      const [x, z] = together ? [(tables[0]?.x ?? 0) + index * 0.09, (tables[0]?.z ?? 0) + 1.4] : [table.x, table.z + 1.4];
      const gangway = index % 2 === 0 ? "the window wall" : "the middle";
      return {
        id: `gangway:${index % 2 === 0 ? "zMin" : "spine"}:place-${String(index)}`, gangway, widthM: 0.6 + index / 100, guidance: SCOTTISH_GANGWAY_GUIDANCE,
        pieceIds: [], sides: [gangway, "the round's chairs"], location: { kind: "segment", from: { x: x - 0.3, z }, to: { x: x + 0.3, z } },
        status: "approved", reviewer: "Fiona Grant", decidedAt: "2026-10-22T14:40:00.000Z", ...(index === 2 ? { decisionNote: "An usher stands here from 22:00" } : {}),
      };
    });
    return { sheet: { ...base, gangwayReview: { items } }, items };
  }
  /** A small meeting, whose setup fits under the brief, with so many tight places in the middle of its room, each with a note, and more words to the first. */
  const meeting = (count: number, more = 0): HallkeeperSheetV2 => ({ ...boardMeetingSheet(), phases: boardMeetingSheet().phases.slice(0, 1), gangwayReview: { items: tightWedding().items.slice(0, count).map((item, index) => ({
    ...item, location: { kind: "segment", from: { x: 0, z: 0 }, to: { x: 0.6, z: 0 } }, decisionNote: `An usher stands here from 22:00.${index === 0 ? " Nobody stops there on the way to the kitchen, and the chairs beside it are set close.".repeat(more) : ""}`,
  })) } });
  const MARKS = ["1a", "1b", "1c", "1d", "1e", "1f", "2a", "2b", "2c", "2d", "2e"];
  const planOf = (pdf: Buffer, page = 1): PlanReading => {
    const plan = plansOn(pdf)[page - 1] ?? null;
    if (plan === null) throw new Error(`page ${String(page)} has no plan`);
    return plan;
  };

  it("have each a mark on page 1's plan, at its place, and the lines before the sign-off begin with those marks", async () => {
    const { sheet, items } = tightWedding();
    const pdf = await generateSheetPdfV2(sheet), plan = planOf(pdf), outline = sheet.floorPlan?.outline ?? [];
    expect(plan.plates.map(({ mark }) => mark).sort()).toEqual(MARKS);
    const west = Math.min(...outline.map(({ x }) => x)), north = Math.min(...outline.map(({ z }) => z)), east = Math.max(...outline.map(({ x }) => x));
    const scale = (plan.floor.right - plan.floor.left) / (east - west);
    // The order of the marks is the widths': 1a, 2a, 1b, 2b and so on.
    const places = items.map(({ location }, index) => {
      if (location.kind !== "segment") throw new Error("a line");
      return { mark: `${index % 2 === 0 ? "1" : "2"}${"abcdef"[Math.floor(index / 2)] ?? ""}`, x: plan.floor.left + ((location.from.x + location.to.x) / 2 - west) * scale, y: plan.floor.top + (location.from.z - north) * scale };
    });
    for (const plate of plan.plates) {
      const x = (plate.left + plate.right) / 2, y = (plate.top + plate.bottom) / 2;
      const nearest = [...places].sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0];
      expect(nearest?.mark, `the plate of ${plate.mark}`).toBe(plate.mark);
      expect(Math.hypot((nearest?.x ?? 0) - x, (nearest?.y ?? 0) - y), `the plate of ${plate.mark}`).toBeLessThan(24);
    }
    const words = pdfPages(pdf).map(textOf);
    expect(words[0]).toContain("Square plates: tight gangways, listed before the sign-off.");
    const list = words.join(" ");
    expect(list).toMatch(/1b · The window wall: 0\.62 m, between the window wall and the round's chairs Accepted by Fiona Grant, 22 Oct 15:40\. An usher stands here from 22:00/u);
    expect(list).toContain("1a, 1c to 1f · The window wall: 5 places, the narrowest 0.60 m, between the window wall and the round's chairs");
    expect(list).toContain("2a to 2e · The middle: 5 places, the narrowest 0.61 m,");
    // The list is on the setup's pages, whose own plan is too small for the marks: it says where they are.
    expect(planOf(pdf, 2).plates).toEqual([]);
    expect(words.slice(1).join(" ")).toContain("The plan on page 1 shows each by its mark.");
  });

  it("are said to be on the plan, and not on another page, where the whole sheet is one", async () => {
    expect(pdfPages(await generateSheetPdfV2(meeting(1))).map(textOf)[0]).toContain("The plan shows each by its mark.");
  });

  it.each([["whose setup has a page of its own", () => tightWedding().sheet], ["that fits on a page", () => meeting(3)]] as const)("name the page that the plan was really drawn on, however many changed lines stand above it, on a sheet %s", async (_what, sheet) => {
    const said = new Map<string, number[]>();
    for (let count = 0; count <= 40; count += 5) {
      const made = Array.from({ length: count }, (_, index) => ({
        number: index + 1, rowKey: `furniture|Centre|Chair ${String(index)}|0`, name: `Synthetic chair ${String(index + 1)}`, zone: "Centre", wasQuantity: 10, nowQuantity: 12,
        why: "Two more guests are coming, and the caterer has asked for the places to be set by six", by: "Synthetic Ailsa", mine: false, at: "2026-10-22T14:40:00.000Z",
      }));
      const pdf = await generateSheetPdfV2({ ...sheet(), lineChanges: { version: 3, eventId: null, mayChange: false, lines: [], made, otherPlans: [] } });
      const drawnOn = plansOn(pdf).findIndex((plan) => (plan?.plates.length ?? 0) > 0) + 1;
      const pages = pdfPages(pdf).map(textOf), listedOn = pages.findIndex((words) => words.includes(" shows each by its mark.")) + 1;
      expect([drawnOn > 0, listedOn > 0], `${String(count)} changes`).toEqual([true, true]);
      const words = drawnOn === listedOn ? "The plan shows each by its mark." : `The plan on page ${String(drawnOn)} shows each by its mark.`;
      expect(pages[listedOn - 1], `${String(count)} changes, the plan on page ${String(drawnOn)}, the list on page ${String(listedOn)}`).toContain(words);
      said.set(words, [...(said.get(words) ?? []), count]);
    }
    // Fifteen changes are enough to send the plan overleaf.
    expect([...said.keys()].length, JSON.stringify([...said])).toBeGreaterThan(1);
  }, SWEEP_TIMEOUT);

  it.each([["at their places", false], ["with eleven of them within a pace", true]] as const)("keep their marks clear of each other, of the notes' numbers and of the names, inside the room, %s", async (what, together) => {
    const pdf = await generateSheetPdfV2(tightWedding(together).sheet), plan = planOf(pdf);
    expect(plan.plates.map(({ mark }) => mark).sort()).toEqual(MARKS);
    for (const [index, plate] of plan.plates.entries()) {
      expect(within(plate, plan.floor), `${plate.mark} is inside the room`).toBe(true);
      for (const other of plan.plates.slice(index + 1)) expect(boxesMeet(plate, other), `${plate.mark} meets ${other.mark}`).toBe(false);
      for (const marker of plan.markers) expect(touches(plate, marker), `${plate.mark} meets a copper number`).toBe(false);
    }
    expect(plan.markers.length).toBeGreaterThan(0);
    expectNamesClear(plan, what);
    // One that had to stand aside is tied to its place.
    const ties = (pdfPageContents(pdf)[0] ?? "").match(/ m\n-?[\d.]+ -?[\d.]+ l\n0\.6 w\n/gu) ?? [];
    if (together) expect(ties.length).toBeGreaterThan(5);
  });

  it("are never parted from their answer, or the line under them in two, where a page ends", async () => {
    const over = new Set<number>();
    for (let count = 1; count <= 11; count += 1) {
      // The first note is a line longer each time, so the page ends at another line of a place, and of the words under them all.
      for (let more = 0; more < 4; more += 1) {
        const pages = pdfPages(await generateSheetPdfV2(meeting(count, more))).map(textOf), what = `${String(count)} places, ${String(more)} lines more`;
        const places = pages.map((words) => (words.match(/ · The (?:window wall|middle): /gu) ?? []).length);
        expect(pages.map((words) => (words.match(/Accepted by Fiona Grant/gu) ?? []).length), what).toEqual(places);
        const under = pages.filter((words) => words.includes(" shows each by its mark."));
        expect(under, what).toHaveLength(1);
        expect(under[0], what).toContain(`${SCOTTISH_GANGWAY_GUIDANCE.source}.`);
        over.add(places.filter((on) => on > 0).length);
      }
    }
    expect([...over].sort(), "on one page, and on two").toEqual([1, 2]);
  }, SWEEP_TIMEOUT);

  it("have the floor that they stand on: a name that would be printed there beside its piece goes to another side of it", async () => {
    const board = boardWithProjectorNamed();
    const nameOn = (plan: PlanReading): PlanName => {
      const name = plan.names.find(({ line }) => line.text === "Slides");
      if (name === undefined) throw new Error("the plan names the projector");
      expect(pieceUnder(plan, name), "beside its piece").toBeUndefined();
      return name;
    };
    const before = planOf(await generateSheetPdfV2(board)), stood = nameOn(before);
    const xs = (board.floorPlan?.outline ?? []).map(({ x }) => x), zs = (board.floorPlan?.outline ?? []).map(({ z }) => z);
    const scale = (before.floor.right - before.floor.left) / (Math.max(...xs) - Math.min(...xs));
    const x = Math.min(...xs) + (stood.x - before.floor.left) / scale, z = Math.min(...zs) + ((stood.box.top + stood.box.bottom) / 2 - before.floor.top) / scale;
    const items = tightWedding().items.slice(0, 1).map((item): GangwayReviewItem => ({ ...item, location: { kind: "segment", from: { x: x - 0.3, z }, to: { x: x + 0.3, z } } }));
    const after = planOf(await generateSheetPdfV2({ ...board, gangwayReview: { items } }));
    expect(after.plates.map(({ mark }) => mark)).toEqual(["1"]);
    expect(after.plates.every((plate) => boxesMeet(plate, stood.box)), "the plate is where the name was").toBe(true);
    expect(boxesMeet(nameOn(after).box, stood.box)).toBe(false);
    expectNamesClear(after, "the board's projector beside a tight gangway");
  });

  it("are not spoken of on a sheet whose plan has none", async () => {
    for (const sheet of [weddingSheet(), { ...weddingSheet(), gangwayReview: { items: [] } }]) {
      const pdf = await generateSheetPdfV2(sheet);
      expect(planOf(pdf).plates).toEqual([]);
      expect(pdfText(pdf)).not.toMatch(/Square plates|Tight gangways/iu);
    }
  });

  it("are listed without a word of a plan where the sheet has none", async () => {
    const list = pdfText(await generateSheetPdfV2({ ...tightWedding().sheet, floorPlan: null })).replace(/\s+/gu, " ");
    expect(list).toContain("1b · The window wall: 0.62 m");
    expect(list).not.toContain("by its mark");
  });
});

describe("what #415's review found (T-696)", () => {
  /** A care ring as pdfkit writes it: a move to its left edge, four curves, then a brick stroke. */
  const BRICK_RING = /(-?[\d.]+) (-?[\d.]+) m\n(?:-?[\d.]+ ){5}-?[\d.]+ c\n(?:-?[\d.]+ ){4}(-?[\d.]+) -?[\d.]+ c\n(?:[-\d. ]+ c\n){2}h\n[\d.]+ w\n\/DeviceRGB CS\n0\.5411764705882353 0\.20784313725490197 0\.13333333333333333 SCN\nS/gu;
  const pagesOf = async (sheet: HallkeeperSheetV2): Promise<PdfLine[][]> => pdfPages(await generateSheetPdfV2(await withPaperCheck(sheet, true)));
  const PLANNER = "Petals only on the stairs";
  const LEFT_W = Math.round((PAGE_W - 2 * MARGIN) * 0.6);

  it("keeps a clock time and a link whole in a care fact, setting a place apart only at its colon", async () => {
    const sheet = weddingWith((instructions) => ({
      ...instructions,
      dietary: instructions.dietary === null ? null : { ...instructions.dietary,
        otherAllergies: "Table 5, seat 4: severe peanut allergy. Nut-free desserts go out at 21:15 with the cake." },
      accessibility: instructions.accessibility === null ? null : { ...instructions.accessibility,
        notes: "Wheelchair user arrives 14:15, needs the lift. Route map at https://t.co/x1." },
    }));
    const pages = await pagesOf(sheet);
    for (const [index, page] of pages.slice(0, 2).entries()) {
      const text = textOf(page);
      for (const words of ["Nut-free desserts go out at 21:15 with the cake.", "Wheelchair user arrives 14:15, needs the lift.", "Route map at https://t.co/x1."]) {
        expect(text, `page ${String(index + 1)}: ${words}`).toContain(words);
      }
    }
    expect((pages[0] ?? []).map((line) => line.text)).toContain("Table 5, seat 4");
  });

  it("dates a rail time due on another day, and marks one due after the room is ready", async () => {
    // The planner's final-touches time is the room's ready-by time (Blake, 18 Nov
    // 2026), so the step due after it is the technical check moved past 13:30.
    const sheet = weddingWith((instructions) => ({ ...instructions, phaseDeadlines: instructions.phaseDeadlines.map((deadline) =>
      deadline.phase === "structure" ? { ...deadline, deadline: bst(16, 0, -1) }
        : deadline.phase === "technical" ? { ...deadline, deadline: bst(13, 45) } : deadline) }));
    const second = textOf((await pagesOf(sheet))[1] ?? []);
    const rail = second.slice(second.indexOf("SETUP, IN ORDER"), second.indexOf("Guests in"));
    expect(rail).toContain("Structure Fri 16:00");
    expect(rail).toContain("Furniture 11:00");
    expect(rail).toContain("Technical 13:45 late");
    expect(rail).toContain("Final touches 13:30");
    expect(rail).not.toContain("13:30 late");
    expect(rail).not.toContain("11:00 late");
  });

  it("prints the planner's words under the columns when nothing is placed, and points nowhere", async () => {
    const words = "Keep the north aisle clear for the photographer between courses and check the candles before service. ".repeat(12).trim();
    for (const keepPlan of [true, false]) {
      const base = weddingWith((instructions) => ({ ...instructions, specialInstructions: words }));
      const sheet: HallkeeperSheetV2 = { ...base, phases: [], totals: { entries: [], totalRows: 0, totalItems: 0 }, ...(keepPlan ? {} : { floorPlan: null }) };
      const text = textOf((await pagesOf(sheet)).flat());
      const where = keepPlan ? "with a plan" : "with no plan";
      expect(text.split("FROM THE PLANNER").length - 1, where).toBe(1);
      expect(text, where).not.toContain("above the setup's steps");
      expect(text, where).not.toContain("With the setup, above its steps.");
      expect(text.lastIndexOf("before service."), where).toBeLessThan(text.indexOf("Nothing is placed in this layout yet."));
    }
  });

  it("answers every number on the plan even when nothing is set out in steps", async () => {
    const text = textOf((await pagesOf({ ...weddingSheet(), phases: [] })).flat());
    const listed = text.indexOf("NOTES ON THE PLAN");
    expect(listed).toBeGreaterThan(text.indexOf("Nothing is placed in this layout yet."));
    for (const note of ["Table 5: severe peanut allergy at seat 4, catering has the card", "Highchair for table 6", "Cash bar from 21:00"]) {
      expect(text.indexOf(note, listed), note).toBeGreaterThan(listed);
    }
  });

  it("never leaves the planner's words after the setup's rail unless page 1 says where they are", async () => {
    for (const [name, sheet] of [["two more door times", weddingWithDoorTimes(2)], ["four more", weddingWithDoorTimes(4)],
      ["twelve more", weddingWithDoorTimes(12)], ["six more allergy notes", weddingWithAllergies(6)]] as const) {
      const pages = (await pagesOf(sheet)).map((page) => textOf(page));
      const all = pages.join(" ");
      const named = /FROM THE PLANNER On page (\d+), above the setup's steps\./u.exec(pages[0] ?? "")?.[1];
      const withSetup = (pages[0] ?? "").includes("FROM THE PLANNER With the setup, above its steps.");
      const beforeRail = all.indexOf(PLANNER) < all.indexOf("SETUP, IN ORDER");
      expect(named !== undefined || withSetup || beforeRail, name).toBe(true);
      expect(named === undefined || (pages[Number(named) - 1] ?? "").includes(PLANNER), name).toBe(true);
      expect(all.split(PLANNER).length - 1, name).toBe(1);
    }
  });

  it("leads the setup page with the planner's words, under its head, when page 1 has no room even to point to them", async () => {
    // Structure the day before and the technical check after the ready-by time (the planner's final
    // touches, 13:30): the late line stacks, one line taller. The wedding itself has been one of these
    // since its day gained "08:00 Setup starts" (18 Nov 2026).
    const dayBefore = weddingWith((instructions) => ({ ...instructions, phaseDeadlines: instructions.phaseDeadlines.map((deadline) =>
      deadline.phase === "structure" ? { ...deadline, deadline: bst(16, 0, -1) } : deadline.phase === "technical" ? { ...deadline, deadline: bst(13, 45) } : deadline) }));
    for (const [name, sheet] of [["the wedding", weddingSheet()], ["two more door times", weddingWithDoorTimes(2)], ["structure the day before, technical late", dayBefore]] as const) {
      const pages = (await pagesOf(sheet)).map((page) => textOf(page));
      expect(pages[0], name).not.toContain("FROM THE PLANNER");
      const second = pages[1] ?? "";
      let at = 0;
      for (const words of ["Mackenzie–Ross wedding breakfast", "Approved by Fiona Grant", "FROM THE PLANNER", PLANNER, "SETUP, IN ORDER", "Guests in", "Staging Deck"]) {
        const found = second.indexOf(words, at);
        expect(found, `${name}: ${words}`).toBeGreaterThanOrEqual(at);
        at = found + words.length;
      }
    }
  });

  it("names the top table on page 1's plan along its row of trestles, centred on its own", async () => {
    const plan = plansOn(await generateSheetPdfV2(await withPaperCheck(weddingSheet(), true)))[0];
    if (plan === null || plan === undefined) throw new Error("page 1 draws the room");
    const name = plan.names.find((candidate) => candidate.line.text === "Top table");
    const own = name === undefined ? undefined : pieceUnder(plan, name);
    if (name === undefined || own === undefined) throw new Error("page 1's plan names the top table on its trestles");
    // The planner named the middle trestle of three; the name, set as wide as it advances, is wider than that trestle alone.
    const row = rowOf(plan, own);
    expect(row).toHaveLength(3);
    expect(row.indexOf(own)).toBe(1);
    expect(name.line.x2 - name.line.x).toBeGreaterThan(own.right - own.left);
    expect(name.box.left).toBeGreaterThanOrEqual(MARGIN);
    expect(name.box.right).toBeLessThanOrEqual(MARGIN + LEFT_W);
    expectNamesClear(plan, "the wedding's page 1");
  });

  it("keeps a name's ink twice as far from any other piece as from its own, a neighbour closing in from the south", async () => {
    const base = boardWithProjectorNamed();
    const plan = base.floorPlan;
    const projector = plan?.objects.find((object) => object.name === "Laser Projector");
    if (plan === null || plan === undefined || projector === undefined) throw new Error("the board has its projector");
    let nearThreshold = 0;
    // A copy of the projector south of the named one, 1.6 m away and then nearer by 5 cm a time.
    for (let step = 0; step <= 28; step++) {
      const away = 1.6 - step * 0.05;
      const neighbour = { ...projector, objectId: `00000000-0000-4000-8000-0000000cc${String(step).padStart(3, "0")}`, z: projector.z + away, label: undefined };
      const sheet: HallkeeperSheetV2 = { ...base, floorPlan: { ...plan, objects: [...plan.objects, neighbour] } };
      const drawn = plansOn(await generateSheetPdfV2(await withPaperCheck(sheet, false)))[0];
      const name = drawn?.names.find((candidate) => candidate.line.text === "Slides");
      if (drawn === null || drawn === undefined || name === undefined) continue;
      // The named projector is the north one of the two copies; the gaps are measured to each piece by name.
      const [own, south] = columnOf(drawn, 2);
      if (own === undefined || south === undefined) throw new Error("the plan has both copies");
      const ownGap = gapBetween(name.box, own);
      const nextGap = Math.min(...drawn.pieces.filter((piece) => piece !== own).map((piece) => gapBetween(name.box, piece)));
      expect(ownGap, `${away.toFixed(2)} m: the ink's gap to its own piece`).toBeCloseTo(1.5, 1);
      expect(nextGap, `${away.toFixed(2)} m: every other piece against twice the gap to its own`).toBeGreaterThanOrEqual(2 * ownGap - 0.05);
      if (gapBetween(name.box, south) < 3 * ownGap) nearThreshold += 1;
    }
    // The rule was met near its edge, not only with the floor wide open.
    expect(nearThreshold).toBeGreaterThan(0);
  }, SWEEP_TIMEOUT);

  it("keeps a name above its piece as near it as one below, a neighbour closing in from the north", async () => {
    const base = boardWithProjectorNamed();
    const plan = base.floorPlan;
    const projector = plan?.objects.find((object) => object.name === "Laser Projector");
    if (plan === null || plan === undefined || projector === undefined) throw new Error("the board has its projector");
    // A copy just south of the projector takes the floor below it, so "Slides", with no descenders, goes above.
    const blocker = { ...projector, objectId: "00000000-0000-4000-8000-0000000dd000", z: projector.z + 0.45, label: undefined };
    let above = 0;
    let nearThreshold = 0;
    // A third copy north of it, 1.2 m away and then nearer by 2.5 cm a time.
    for (let step = 0; step <= 36; step++) {
      const away = 1.2 - step * 0.025;
      const neighbour = { ...projector, objectId: `00000000-0000-4000-8000-0000000dd${String(step + 1).padStart(3, "0")}`, z: projector.z - away, label: undefined };
      const sheet: HallkeeperSheetV2 = { ...base, floorPlan: { ...plan, objects: [...plan.objects, blocker, neighbour] } };
      const drawn = plansOn(await generateSheetPdfV2(await withPaperCheck(sheet, false)))[0];
      const name = drawn?.names.find((candidate) => candidate.line.text === "Slides");
      if (drawn === null || drawn === undefined || name === undefined) continue;
      // North to south: the neighbour, the named projector, the blocker.
      const [north, own] = columnOf(drawn, 3);
      if (north === undefined || own === undefined) throw new Error("the plan has all three copies");
      const ownGap = gapBetween(name.box, own);
      const nextGap = Math.min(...drawn.pieces.filter((piece) => piece !== own).map((piece) => gapBetween(name.box, piece)));
      expect(ownGap, `${away.toFixed(3)} m: the ink's gap to its own piece`).toBeCloseTo(1.5, 1);
      expect(nextGap, `${away.toFixed(3)} m: every other piece against twice the gap to its own`).toBeGreaterThanOrEqual(2 * ownGap - 0.05);
      if (name.box.bottom <= own.top) {
        above += 1;
        if (gapBetween(name.box, north) < 3 * ownGap) nearThreshold += 1;
      }
    }
    // The name stood above its piece, and the neighbour came near the rule's edge while it did.
    expect(above).toBeGreaterThan(0);
    expect(nearThreshold).toBeGreaterThan(0);
  }, SWEEP_TIMEOUT);

  it("sets a name too wide for its piece beside it on clear floor, nearer its own piece than anything else", async () => {
    const buf = await generateSheetPdfV2(await withPaperCheck(boardWithProjectorNamed(), false));
    const plan = plansOn(buf)[0];
    const name = plan?.names.find((candidate) => candidate.line.text === "Slides");
    if (plan === null || plan === undefined || name === undefined) throw new Error("page 1's plan names the projector");
    expect(pieceUnder(plan, name)).toBeUndefined();
    // Its letters 1.5 pt from its own piece and lined up with it, and the next piece, chairs included, at least twice as far.
    const [projector, next] = [...plan.pieces].sort((a, b) => gapBetween(name.box, a) - gapBetween(name.box, b));
    if (projector === undefined || next === undefined) throw new Error("the plan has pieces");
    expect(gapBetween(name.box, projector)).toBeCloseTo(1.5, 1);
    expect((name.x >= projector.left && name.x <= projector.right) || (name.y >= projector.top && name.y <= projector.bottom)).toBe(true);
    expect(gapBetween(name.box, next)).toBeGreaterThanOrEqual(2 * gapBetween(name.box, projector) - 0.05);
    expectNamesClear(plan, "the board's projector");
    expect(textOf(pdfPages(buf)[0] ?? [])).not.toContain("No room to name on this plan");
  });

  it("sets a name beside its piece on the setup page's small plan, where the floor round it is clear", async () => {
    // "PJ" fits on the projector on page 1; on the small plan the projector is a few points across, with clear floor by it.
    const buf = await generateSheetPdfV2(await withPaperCheck(boardWithProjectorNamed("PJ"), false));
    const [first, small] = plansOn(buf);
    if (first === null || first === undefined || small === null || small === undefined) throw new Error("the board's sheet draws both plans");
    const onFirst = first.names.find((candidate) => candidate.line.text === "PJ");
    if (onFirst === undefined) throw new Error("page 1's plan names the projector");
    expect(pieceUnder(first, onFirst)).toBeDefined();
    const name = small.names.find((candidate) => candidate.line.text === "PJ");
    if (name === undefined) throw new Error("the small plan names the projector beside it");
    expect(pieceUnder(small, name)).toBeUndefined();
    const [own, next] = small.pieces.map((piece) => gapBetween(name.box, piece)).sort((a, b) => a - b);
    if (own === undefined || next === undefined) throw new Error("the small plan has pieces");
    expect(own).toBeCloseTo(1.5, 1);
    expect(next).toBeGreaterThanOrEqual(2 * own - 0.05);
    expectNamesClear(small, "the board's small plan");
    expect(textOf(pdfPages(buf)[1] ?? [])).not.toContain("No room to name on this plan");
  });

  it("sets a name on its piece only where it fits across the page, whichever way the piece is turned", async () => {
    // The screen's long side runs down the page; a name runs across it, so "Screen" would spill over the floor and the wall.
    const buf = await generateSheetPdfV2(await withPaperCheck(boardWithScreenNamed(), false));
    const pages = pdfPages(buf);
    const plans = plansOn(buf);
    expect(plans.filter((plan) => plan !== null)).toHaveLength(2);
    for (const [index, plan] of plans.entries()) {
      if (plan === null) continue;
      const what = `the board's screen named, page ${String(index + 1)}`;
      const name = plan.names.find((candidate) => candidate.line.text === "Screen");
      // Beside its piece on clear floor, or named under the plan: never across the screen.
      if (name === undefined) expect(textOf(pages[index] ?? []), what).toContain("No room to name on this plan: Screen.");
      else expect(pieceUnder(plan, name), what).toBeUndefined();
      expectNamesClear(plan, what);
    }
  });

  it("names in the caption, not on the plan, a name that would sit nearer another piece than its own", async () => {
    // The cake's poseur stands between a round table's chairs and the bar, with the bar's copper number by it.
    const sheet = weddingWithPlan((objects) => objects.map((object) => (standsAt(object, 3, 4.2) ? { ...object, label: "Cake" } : object)));
    const buf = await generateSheetPdfV2(await withPaperCheck(sheet, true));
    const plan = plansOn(buf)[0];
    if (plan === null || plan === undefined) throw new Error("page 1 draws the room");
    expect(plan.names.map((name) => name.line.text)).not.toContain("Cake");
    expect(textOf(pdfPages(buf)[0] ?? [])).toContain("No room to name on this plan: Cake.");
  });

  it("sets a name along its row over its own piece at the row's end, and never over a neighbour", async () => {
    // Five trestles end to end on the north wall, and only the east end one named.
    const rowEnd = (keepNote: boolean): HallkeeperSheetV2 => weddingWithPlan((objects) => {
      const template = objects.find((object) => standsAt(object, 0, -4.2));
      if (template === undefined) throw new Error("the wedding's top table stands at x = 0");
      const more = [-3.7, -5.55].map((x, n) => ({ ...template, objectId: `00000000-0000-4000-8000-00000000aa0${String(n)}`, x, label: undefined, note: undefined }));
      return [...objects.map((object) => (standsAt(object, 0, -4.2) ? { ...object, label: undefined, ...(keepNote ? {} : { note: undefined }) }
        : standsAt(object, 1.85, -4.2) ? { ...object, label: "Gift table" } : object)), ...more];
    });
    const plan = plansOn(await generateSheetPdfV2(await withPaperCheck(rowEnd(false), true)))[0];
    const name = plan?.names.find((candidate) => candidate.line.text === "Gift table");
    const own = plan === null || plan === undefined || name === undefined ? undefined : pieceUnder(plan, name);
    if (plan === null || plan === undefined || own === undefined) throw new Error("page 1's plan names the gift table on a trestle");
    const row = rowOf(plan, own);
    expect(row).toHaveLength(5);
    expect(row.indexOf(own)).toBe(4);
    expectNamesClear(plan, "the row's east end");
    // With the bride and groom's copper number on the next trestle in its way, the caption names it instead.
    const blocked = await generateSheetPdfV2(await withPaperCheck(rowEnd(true), true));
    expect(plansOn(blocked)[0]?.names.map((candidate) => candidate.line.text)).not.toContain("Gift table");
    expect(textOf(pdfPages(blocked)[0] ?? [])).toContain("No room to name on this plan: Gift table.");
  });

  it("keeps every name on a plan on its piece or beside it, clear of the copper numbers and of each other", async () => {
    const sheets: readonly (readonly [string, HallkeeperSheetV2, boolean])[] = [
      ["the wedding", weddingSheet(), true],
      ["a cake stand by the bar", weddingWithPlan((objects) => objects.map((object) => (standsAt(object, 3, 4.2) ? { ...object, label: "Cake stand" } : object))), true],
      ["long names", weddingWithPlan((objects) => objects.map((object) => (object.label === "Table 7" ? { ...object, label: "The Fraser–Lindqvist family table" }
        : object.label === "Top table" ? { ...object, label: "Top table for the wedding party" } : object))), true],
      ["the board meeting", boardMeetingSheet(), false],
      ["the board's projector named", boardWithProjectorNamed(), false],
      ["the board's screen named", boardWithScreenNamed(), false],
    ];
    for (const [what, sheet, issued] of sheets) {
      const plans = plansOn(await generateSheetPdfV2(await withPaperCheck(sheet, issued))).filter((plan): plan is PlanReading => plan !== null);
      expect(plans.length, what).toBeGreaterThan(0);
      for (const [index, plan] of plans.entries()) expectNamesClear(plan, `${what}, plan ${String(index + 1)}`);
    }
  });

  it("gives every planner's name a place on each plan or under it, dropping none", async () => {
    const sheets: readonly (readonly [string, HallkeeperSheetV2, boolean])[] = [
      ["the wedding", weddingSheet(), true],
      ["a cake by the bar", weddingWithPlan((objects) => objects.map((object) => (standsAt(object, 3, 4.2) ? { ...object, label: "Cake" } : object))), true],
      ["long names", weddingWithPlan((objects) => objects.map((object) => (object.label === "Table 7" ? { ...object, label: "The Fraser–Lindqvist family table" }
        : object.label === "Top table" ? { ...object, label: "Top table for the wedding party" } : object))), true],
      ["the board meeting", boardMeetingSheet(), false],
      ["the board's projector named", boardWithProjectorNamed(), false],
      ["the board's screen named", boardWithScreenNamed(), false],
    ];
    for (const [what, sheet, issued] of sheets) {
      const labels = (sheet.floorPlan?.objects ?? []).filter((object) => object.category !== "chair")
        .map((object) => object.label?.trim() ?? "").filter((label) => label.length > 0);
      const buf = await generateSheetPdfV2(await withPaperCheck(sheet, issued));
      const pages = pdfPages(buf);
      const plans = plansOn(buf);
      expect(plans.filter((plan) => plan !== null).length, what).toBe(2);
      for (const [index, plan] of plans.entries()) {
        if (plan === null) continue;
        // On the drawing as the plan prints it ("Table 5" as "5"), or in the words under it.
        const drawn = new Set(plan.names.map((name) => name.line.text));
        // The caption's own items, whole: "No room to name on this plan: Top table, Cake."
        const caption = /No room to name on this plan: ([^]*?)\.(?= |$)/u.exec(textOf(pages[index] ?? []))?.[1] ?? "";
        const listed = caption.length === 0 ? [] : caption.split(", ");
        for (const label of labels) {
          // On the drawing or in the caption: always one of them, never both.
          expect(drawn.has(planLabel(label)) !== listed.includes(label), `${what}, page ${String(index + 1)}: "${label}"`).toBe(true);
        }
      }
    }
  });

  it("names under the setup page's small plan the names it has no room for, in the rail", async () => {
    // At the small plan's scale the top table's name fits neither its trestles nor the floor round them.
    const buf = await generateSheetPdfV2(await withPaperCheck(weddingSheet(), true));
    const small = plansOn(buf)[1];
    const second = pdfPages(buf)[1] ?? [];
    if (small === null || small === undefined) throw new Error("the setup page has its small plan");
    expect(small.names.map((name) => name.line.text)).not.toContain("Top table");
    expectNamesClear(small, "the wedding's small plan");
    expect(textOf(second)).toContain("No room to name on this plan: Top table.");
    const caption = second.find((line) => line.text.startsWith("No room to name on this plan"));
    // In the rail, from the small plan's own left edge (the wall band's width left of the room's outline).
    expect(caption?.x ?? 0).toBeGreaterThanOrEqual(small.floor.left - 16);
    expect(caption?.x ?? 0).toBeLessThan(small.floor.left);
    expect(PAGE_H - (caption?.y ?? PAGE_H)).toBeGreaterThan(small.floor.bottom);
    // A name page 1 has no room for either joins it there, after the top table, in the plan's order.
    const gift = weddingWithPlan((objects) => objects.map((object) => (standsAt(object, 3, 4.2) ? { ...object, label: "Gift table for the cards and presents" } : object)));
    expect(textOf((await pagesOf(gift))[1] ?? [])).toContain("No room to name on this plan: Top table, Gift table for the cards and presents.");
  });

  it("names under the plan's caption a piece it has no room to name on the drawing", async () => {
    const base = weddingSheet();
    const plan = base.floorPlan;
    if (plan === null || plan === undefined) throw new Error("wedding fixture has a plan");
    const objects = plan.objects.map((object) => (Math.abs(object.x - 3) < 0.01 && Math.abs(object.z - 4.2) < 0.01
      ? { ...object, label: "Gift table for the cards and presents" } : object));
    expect(objects.filter((object) => object.label === "Gift table for the cards and presents")).toHaveLength(1);
    const first = textOf((await pagesOf({ ...base, floorPlan: { ...plan, objects } }))[0] ?? []);
    expect(first).toContain("No room to name on this plan: Gift table for the cards and presents.");
  });

  it("rings tables 3, 5 and 9 on page 1's plan, each ring round its own table", async () => {
    const buf = await generateSheetPdfV2(await withPaperCheck(weddingSheet(), true));
    const [content] = pdfPageContents(buf);
    const first = pdfPages(buf)[0] ?? [];
    const ringed = [...(content ?? "").matchAll(BRICK_RING)].map((match) => {
      const cx = (Number(match[1]) + Number(match[3])) / 2;
      const cy = Number(match[2]);
      return first.find((line) => Math.abs((line.x + line.x2) / 2 - cx) < 1 && Math.abs(PAGE_H - line.y - cy) < 9)?.text;
    });
    expect(ringed).toHaveLength(3);
    expect(new Set(ringed)).toEqual(new Set(["3", "5", "9"]));
  });

  it("rings every table a run in the care words names, with the tables labelled by bare numbers", async () => {
    const numbered = weddingWithPlan((objects) => objects.map((object) => (object.label !== undefined && /^Table \d+$/u.test(object.label)
      ? { ...object, label: object.label.replace("Table ", "") } : object)));
    const dietary = numbered.instructions?.dietary ?? null;
    if (numbered.instructions === null || dietary === null) throw new Error("the wedding records its dietary needs");
    const sheet: HallkeeperSheetV2 = { ...numbered, instructions: { ...numbered.instructions,
      dietary: { ...dietary, otherAllergies: "Tables 4 and 5 are nut-free. Table 9: two guests coeliac." } } };
    const buf = await generateSheetPdfV2(await withPaperCheck(sheet, true));
    const [content] = pdfPageContents(buf);
    const first = pdfPages(buf)[0] ?? [];
    const ringed = [...(content ?? "").matchAll(BRICK_RING)].map((match) => {
      const cx = (Number(match[1]) + Number(match[3])) / 2;
      const cy = Number(match[2]);
      return first.find((line) => Math.abs((line.x + line.x2) / 2 - cx) < 1 && Math.abs(PAGE_H - line.y - cy) < 9)?.text;
    });
    // Table 3 from the access words ("go on table 3"), then the run and table 9.
    expect(new Set(ringed)).toEqual(new Set(["3", "4", "5", "9"]));
    expect(ringed).toHaveLength(4);
  });

  it("sets 'late' and 'after doors' whole under their times, in brick, for a step on another day too, on rails of five and of three steps", async () => {
    // Technical and final touches both fall on the Sunday. The planner's final touches (Sun 00:10) are
    // the room's ready-by time, after Saturday's guests come in, so the rail says "after doors" under
    // Room ready and under the final touches' step (#454 round 1); the technical check (Sun 09:00) is
    // after that ready-by time, so its step is late.
    const late = weddingWith((instructions) => ({ ...instructions, phaseDeadlines: instructions.phaseDeadlines.map((deadline) =>
      deadline.phase === "technical" ? { ...deadline, deadline: bst(9, 0, 1) } : deadline.phase === "final" ? { ...deadline, deadline: bst(0, 10, 1) } : deadline) }));
    const three: HallkeeperSheetV2 = { ...late, phases: late.phases.filter((phase) => phase.phase !== "structure" && phase.phase !== "dress") };
    for (const [what, sheet, steps] of [["five steps", late, 5], ["three steps", three, 3]] as const) {
      const buf = await generateSheetPdfV2(await withPaperCheck(sheet, true));
      const pages = pdfPages(buf);
      const at = pages.findIndex((lines) => lines.some((line) => line.text === "SETUP, IN ORDER"));
      const lines = pages[at] ?? [];
      const head = lines.find((line) => line.text === "SETUP, IN ORDER");
      // The rail ends at its own hairline: the first half-point rule under its heading.
      const end = (pdfRules(buf)[at] ?? []).filter((rule) => rule.weight === 0.5 && rule.y < (head?.y ?? 0)).sort((a, b) => b.y - a.y)[0];
      if (head === undefined || end === undefined) throw new Error(`${what}: the setup's rail`);
      const rail = lines.filter((line) => line.y < head.y && line.y > end.y);
      expect(rail.filter((line) => /^\d$/u.test(line.text)).map((line) => line.text), what).toEqual(Array.from({ length: steps }, (_, n) => String(n + 1)));
      expect(textOf(rail), what).not.toContain("…");
      const words = rail.filter((line) => line.text === "late" || line.text === "after doors");
      expect(words.map((line) => line.text).sort(), what).toEqual(["after doors", "after doors", "late"]);
      for (const word of words) {
        const time = rail.find((line) => line.size === 12 && Math.abs((line.x + line.x2) / 2 - (word.x + word.x2) / 2) < 1);
        expect(time?.text, what).toMatch(/^Sun \d\d:\d\d$/u);
        expect((time?.y ?? 0) - word.y, what).toBeGreaterThan(8);
        expect((time?.y ?? 0) - word.y, what).toBeLessThan(18);
        expect([time?.color, word.color], what).toEqual([INK.alert, INK.alert]);
      }
    }
  });

  it("keeps the contact's email with page 1 and off the setup's rail", async () => {
    const sheet = weddingWith((instructions) => ({ ...instructions,
      dayOfContact: instructions.dayOfContact === null ? null : { ...instructions.dayOfContact, email: "kirsty@example.com" } }));
    const [first, second] = (await pagesOf(sheet)).map((page) => textOf(page));
    expect(first).toContain("kirsty@example.com");
    expect(second).toContain("07700 900412");
    expect(second).not.toContain("kirsty@example.com");
  });

  it("runs the planner's words full width under both columns when they fit there but not beside the day", async () => {
    const words = "Keep the north aisle clear for the photographer between courses and check the candles before service. ".repeat(22).trim();
    const pages = await pagesOf({ ...BASE_SHEET, instructions: { ...EMPTY_INSTRUCTIONS, specialInstructions: words } });
    const lines = (pages[0] ?? []).filter((line) => line.text.includes("photographer"));
    expect(lines.length).toBeGreaterThan(10);
    expect(Math.min(...lines.map((line) => line.x))).toBeCloseTo(MARGIN, 0);
    expect(Math.max(...lines.map((line) => line.x2))).toBeGreaterThan(PAGE_W * 0.75);
    const store = (pages[0] ?? []).find((line) => line.text === "FROM THE STORE");
    if (store === undefined) throw new Error("page 1 should carry the store");
    expect(Math.max(...lines.map((line) => line.y))).toBeLessThan(store.y);
  });

  it("points from page 1's right column to words that open the setup, when the left column runs on", async () => {
    const events = Array.from({ length: 40 }, (_, n) => ({
      at: new Date(Date.UTC(2026, 5, 15, 6 + Math.floor(n / 4), (n % 4) * 15)).toISOString(), kind: "open" as const, note: "" }));
    const words = "Keep the north aisle clear for the photographer between courses and check the candles before service. ".repeat(10).trim();
    const pages = await pagesOf({ ...BASE_SHEET, instructions: { ...EMPTY_INSTRUCTIONS, specialInstructions: words,
      doorSchedule: { entries: [{ label: "Service door", events }] } } });
    const pointer = (pages[0] ?? []).find((line) => line.text === "With the setup, above its steps.");
    if (pointer === undefined) throw new Error("page 1 should say where the planner's words are");
    expect(pointer.x).toBeGreaterThan(PAGE_W * 0.6);
    const all = pages.map((page) => textOf(page)).join(" ");
    expect(all.indexOf("Keep the north aisle clear")).toBeGreaterThan(all.indexOf("SETUP, IN ORDER"));
  });

  it("opens the setup on a fresh page, with its head, after a brief that filled most of page 2", async () => {
    const pages = (await pagesOf(weddingWithAllergies(24))).map((page) => textOf(page));
    expect(pages[1]).not.toContain("SETUP, IN ORDER");
    const third = pages[2] ?? "";
    expect(third.indexOf("Mackenzie–Ross wedding breakfast")).toBeGreaterThanOrEqual(0);
    expect(third.indexOf("Mackenzie–Ross wedding breakfast")).toBeLessThan(third.indexOf("SETUP, IN ORDER"));
  });
});

// ---------------------------------------------------------------------------
// What #443's review found (18 November 2026): the chairs line's places and
// counts as printed, the paper-reading helper, the notes a one-page sheet's
// chairs carry, and the names set beside their pieces read glyph by glyph.
// ---------------------------------------------------------------------------

/** The wedding with its round tables' names changed (by the name each has now), each row's names read again from its pieces, as the generator gathers them. */
function withRoundNames(base: HallkeeperSheetV2, rename: (label: string) => string | undefined): HallkeeperSheetV2 {
  const plan = base.floorPlan;
  if (plan === null || plan === undefined) throw new Error("the sheet has a plan");
  const objects: HallkeeperFloorPlan["objects"] = plan.objects.map((object) => {
    if (object.name !== "6ft Round Table" || object.label === undefined) return object;
    const { label: _was, ...piece } = object;
    const label = rename(object.label);
    return label === undefined ? piece : { ...piece, label };
  });
  const labelOf = new Map(objects.map((object) => [object.objectId, object.label]));
  const named = (label: string | undefined): label is string => label !== undefined;
  const phases = base.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map((row) => {
    if (row.labels === undefined) return row;
    const { labels: _was, ...rest } = row;
    const labels = row.positions.length > 0
      ? [...new Set(row.positions.map((position) => labelOf.get(position.objectId)).filter(named))]
      : row.labels.map((label) => (/^Table \d+$/u.test(label) ? rename(label) : label)).filter(named);
    return labels.length === 0 ? rest : { ...rest, labels };
  }) })) }));
  return { ...base, floorPlan: { ...plan, objects }, phases };
}

/** A fixture id in a range of its own: 00000000-0000-4000-8000-0000000f… */
const reviewId = (n: number): string => `00000000-0000-4000-8000-0000000f${n.toString(16).padStart(4, "0")}`;

/** The wedding with three more rounds, of another model, seating eight each and named as given, their chairs on the plan. */
function weddingWithRoundsOfEight(labels: readonly [string, string, string]): HallkeeperSheetV2 {
  const base = weddingSheet();
  const plan = base.floorPlan;
  const template = plan?.objects.find((object) => object.name === "6ft Round Table");
  const chairTemplate = plan?.objects.find((object) => object.category === "chair");
  if (plan === null || plan === undefined || template === undefined || chairTemplate === undefined) throw new Error("the wedding has rounds and chairs");
  const rounds = labels.map((label, n) => ({ ...template, objectId: reviewId(1 + n), name: "Banquet Round Table", x: 5 + n * 2.6, z: 3.9, label, note: undefined }));
  const chairs = rounds.flatMap((round, n) => Array.from({ length: 8 }, (_, seat) => ({
    ...chairTemplate, objectId: reviewId(100 + n * 8 + seat), note: undefined,
    x: round.x + Math.cos(seat * Math.PI / 4) * 1.1, z: round.z + Math.sin(seat * Math.PI / 4) * 1.1,
  })));
  const row = {
    key: "furniture|South wall|Banquet Round Table with 8 chairs|0", name: "Banquet Round Table with 8 chairs", category: "table", qty: 3,
    afterDepth: 0, isAccessory: false, notes: "", positions: rounds.map(({ objectId, x, z }) => ({ objectId, x, z, rotationY: 0 })), labels: [...labels],
  };
  const phases = base.phases.map((phase) => phase.phase !== "furniture" ? phase
    : { ...phase, zones: phase.zones.map((zone, index) => (index === phase.zones.length - 1 ? { ...zone, rows: [...zone.rows, row] } : zone)) });
  return { ...base, phases, floorPlan: { ...plan, objects: [...plan.objects, ...rounds, ...chairs] } };
}

const SEAT_NOTE = "Seat 3: wheelchair user, aisle side";

/** A short sheet with a plan of a long, narrow room: eight rounds of ten in a line, one seated chair carrying a note, and with `sash` a sash on every chair carrying it too. */
function shortSheetWithSeatNote(sash: boolean): HallkeeperSheetV2 {
  const rounds = Array.from({ length: 8 }, (_, n) => ({
    objectId: reviewId(200 + n), assetDefinitionId: "22222222-2222-4222-8222-222222222222", name: "6ft Round Table", category: "table",
    x: -8.4 + n * 2.4, z: 0, rotationY: 0, scale: 1, widthM: 1.83, depthM: 1.83, collisionType: "cylinder" as const,
  }));
  const chairs = rounds.flatMap((round, n) => Array.from({ length: 10 }, (_, seat) => ({
    objectId: reviewId(300 + n * 10 + seat), assetDefinitionId: "33333333-3333-4333-8333-333333333333", name: "Chiavari Wedding Chair", category: "chair",
    x: round.x + Math.cos(seat * Math.PI / 5) * 1.25, z: round.z + Math.sin(seat * Math.PI / 5) * 1.25, rotationY: 0, scale: 1, widthM: 0.42, depthM: 0.42,
    collisionType: "box" as const, ...(n === 0 && seat === 2 ? { note: SEAT_NOTE } : {}),
  })));
  const rows = [{ key: "furniture|Centre|6ft Round Table with 10 chairs|0", name: "6ft Round Table with 10 chairs", category: "table", qty: 8, afterDepth: 0,
    isAccessory: false, notes: "", positions: rounds.map(({ objectId, x, z }) => ({ objectId, x, z, rotationY: 0 })) }];
  // An older frozen copy's sash: the generator copied the noted chair's words onto its accessory row.
  const sashes = [{ key: "dress|Centre|Gold Chair Sash|1", name: "Gold Chair Sash", category: "decor", qty: 80, afterDepth: 1, isAccessory: true, notes: SEAT_NOTE, positions: [] }];
  return {
    ...BASE_SHEET,
    phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows }] }, ...(sash ? [{ phase: "dress" as const, zones: [{ zone: "Centre" as const, rows: sashes }] }] : [])],
    floorPlan: { coordinateSpace: "real_m_v1", outline: [{ x: -10.5, z: -2 }, { x: 10.5, z: -2 }, { x: 10.5, z: 2 }, { x: -10.5, z: 2 }], objects: [...rounds, ...chairs] },
  };
}

/** Where a plan prints a point given in metres, and its scale: read from the room's outline as drawn. */
function pageAt(drawn: PlanReading, plan: HallkeeperFloorPlan, x: number, z: number): { readonly x: number; readonly y: number; readonly ppm: number } {
  const xs = plan.outline.map((point) => point.x);
  const zs = plan.outline.map((point) => point.z);
  const ppm = (drawn.floor.right - drawn.floor.left) / (Math.max(...xs) - Math.min(...xs));
  return { x: drawn.floor.left + (x - Math.min(...xs)) * ppm, y: drawn.floor.top + (z - Math.min(...zs)) * ppm, ppm };
}

/** A shaped run as fontkit gives it: each glyph's characters and advance, and where each stands. */
interface ShapedRun {
  readonly glyphs: readonly { readonly codePoints: readonly number[]; readonly advanceWidth: number }[];
  readonly positions: readonly { readonly xAdvance: number }[];
}

function isShapedRun(value: unknown): value is ShapedRun {
  if (typeof value !== "object" || value === null) return false;
  const run = value as { glyphs?: unknown; positions?: unknown };
  return Array.isArray(run.glyphs) && Array.isArray(run.positions);
}

/** No printed line of a place starts with its count at each, its bracket, a middle dot or a times sign: each entry's count keeps to its tables. */
function expectEntriesWhole(lines: readonly string[], what: string): void {
  for (const line of lines) {
    expect(/^(?:each|\(\d|·|×)/u.test(line), `${what}: "${line}"`).toBe(false);
    // A bracket's count at each never parts from its "each", nor from the table before it.
    for (const open of line.matchAll(/\((?=\d)/gu)) expect(line.slice(open.index), `${what}: "${line}"`).toMatch(/^\(\d+ each\)/u);
  }
}

describe("what #443's review found (T-696)", () => {
  it("names the rounds by their line, with its count, when the planner named one of eleven, five of eleven or none (HG2)", async () => {
    for (const [what, kept] of [["one of eleven", ["Table 5"]], ["five of eleven", ["Table 1", "Table 2", "Table 3", "Table 4", "Table 5"]], ["none", []]] as const) {
      const sheet = withRoundNames(weddingSheet(), (label) => ((kept as readonly string[]).includes(label) ? label : undefined));
      const pdf = await generateSheetPdfV2(sheet);
      expect(pdfText(pdf), what).toContain("120 Chiavari Wedding Chair 110 at 11 × 6ft Round Table (10 each) · 10 at Top table");
      expect(roomDisagreements(sheet, pdf), what).toEqual([]);
    }
  });

  it("keeps a gapped run's count at each table in brackets with its last table, on the line it prints on (HG3)", async () => {
    const sheet = weddingWithRoundsOfEight(["Table 12", "Table 14", "Table 15"]);
    const pdf = await generateSheetPdfV2(sheet);
    const seats = printedSetupLines(pdf).filter((line) => /^\d+ at /u.test(line.place));
    expect(seats.map((line) => [line.qty, line.name, line.place])).toEqual([
      [144, "Chiavari Wedding Chair", "110 at Tables 1–11 (10 each) · 10 at Top table · 24 at Tables 12, 14–15 (8 each)"],
    ]);
    const lines = seats[0]?.placeLines ?? [];
    expect(lines.length).toBeGreaterThan(1);
    expectEntriesWhole(lines, "gapped");
    expect(lines.find((line) => line.includes("(8 each)"))).toMatch(/14–15 \(8 each\)/u);
    expect(lines.find((line) => line.includes("(10 each)"))).toMatch(/1–11 \(10 each\)/u);
    expect(roomDisagreements(sheet, pdf)).toEqual([]);
  });

  it("keeps a long place's count at each with its last table wherever the narrow column wraps it (HG3)", async () => {
    const numbers = [1, 2, 3, 4, 6, 7, 8, 9, 13, 14, 15];
    const sheet = withRoundNames(weddingSheet(), (label) => `Table ${String(numbers[Number(label.replace("Table ", "")) - 1] ?? 0)}`);
    const pdf = await generateSheetPdfV2(sheet);
    const seat = printedSetupLines(pdf).find((line) => /^\d+ at /u.test(line.place));
    expect(seat?.place).toBe("110 at Tables 1–4, 6–9, 13–15 (10 each) · 10 at Top table");
    const lines = seat?.placeLines ?? [];
    expect(lines.length).toBeGreaterThan(1);
    expectEntriesWhole(lines, "long");
    expect(lines.find((line) => line.includes("(10 each)"))).toMatch(/13–15 \(10 each\)/u);
    expect(roomDisagreements(sheet, pdf)).toEqual([]);
  });

  it("prints the no-break space that ties a count to its tables as Inter's own space, as wide as a space (HG3)", async () => {
    // The glyph pdfkit sets for U+00A0 in the place column's face, read from the embedded font itself.
    const doc = new PDFDocument({ size: "A4" });
    registerSheetFonts(doc);
    doc.font("Inter-Regular");
    const embedded: unknown = Reflect.get(doc, "_font");
    const face: unknown = typeof embedded === "object" && embedded !== null ? Reflect.get(embedded, "font") : undefined;
    if (!isGlyphOutlines(face)) throw new Error("pdfkit embeds Inter Regular with its glyphs");
    const shaped = (text: string): ShapedRun => {
      const run: unknown = face.layout(text);
      if (!isShapedRun(run)) throw new Error("fontkit shapes a run into glyphs and positions");
      return run;
    };
    const tied = shaped("1–11\u00A0(10\u00A0each)");
    const spaced = shaped("1–11 (10 each)");
    const nbsp = tied.glyphs.filter((glyph) => glyph.codePoints.includes(0xA0));
    const space = spaced.glyphs.find((glyph) => glyph.codePoints.includes(0x20));
    expect(nbsp).toHaveLength(2);
    expect(space?.advanceWidth ?? 0).toBeGreaterThan(0);
    for (const glyph of nbsp) expect(glyph.advanceWidth).toBe(space?.advanceWidth);
    expect(tied.positions.map((at) => at.xAdvance)).toEqual(spaced.positions.map((at) => at.xAdvance));
    // On the paper: the place's run carries U+00A0 there, as the font's ToUnicode map reads it back.
    const runs = pdfPages(await generateSheetPdfV2(weddingSheet())).flat().map((line) => line.text);
    expect(runs.some((text) => text.includes("1–11\u00A0(10\u00A0each)"))).toBe(true);
  });

  it("finds the paper's chairs line missing from a setup on its own page, or disagreeing with the phone's tables (HG5)", async () => {
    const phone = weddingSheet();
    const rewrite = (seats: (name: string) => string): HallkeeperSheetV2 => ({ ...phone, phases: phone.phases.map((phase) => ({ ...phase,
      zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map((row) => (row.category === "table" ? { ...row, name: seats(row.name) } : row)) })) })) });
    // Printed from rows that lost their chairs: no chairs line, though the setup has a page of its own.
    const lost = await generateSheetPdfV2(rewrite((name) => /^(.*) with \d+ chairs?$/u.exec(name)?.[1] ?? name));
    expect(setupForm(lost)).toBe("own-page");
    expect(roomDisagreements(phone, lost).join("\n")).toMatch(/chairs line/u);
    // Printed from rows that seat nine at each round, where the phone's seat ten.
    const nine = await generateSheetPdfV2(rewrite((name) => (name === "6ft Round Table with 10 chairs" ? "6ft Round Table with 9 chairs" : name)));
    expect(roomDisagreements(phone, nine).join("\n")).toMatch(/chairs line/u);
    // The paper printed from the phone's own rows agrees.
    expect(roomDisagreements(phone, await generateSheetPdfV2(phone))).toEqual([]);
  });

  it("reads mixed chair kinds at the tables as one chairs line, the store counting each kind (HG5)", async () => {
    const sheet = weddingWithPlan((objects) => objects.map((object) => (object.category === "chair" && Math.abs(object.z + 4.85) < 0.01 ? { ...object, name: "Red-gold Gallery Chair" } : object)));
    const pdf = await generateSheetPdfV2(sheet);
    const text = pdfText(pdf);
    expect(text).toContain("120 Chairs for the tables 110 at Tables 1–11 (10 each) · 10 at Top table");
    expect(text).toContain("10 Red-gold Gallery Chair");
    expect(roomDisagreements(sheet, pdf)).toEqual([]);
  });

  it("lists a seated chair's note under the plan's notes on a one-page sheet, which keeps each table's chairs on its line (HG5)", async () => {
    const sheet = shortSheetWithSeatNote(false);
    const pdf = await generateSheetPdfV2(sheet);
    const pages = pdfPages(pdf);
    expect(pages).toHaveLength(1);
    expect(setupForm(pdf)).toBe("under-brief");
    const text = textOf(pages[0] ?? []);
    const setup = text.slice(text.indexOf("SETUP, IN ORDER"));
    expect(setup).toContain("8 6ft Round Table 10 chairs each");
    expect(setup.indexOf(SEAT_NOTE)).toBeGreaterThan(setup.indexOf("NOTES ON THE PLAN"));
    expect(setup.indexOf("NOTES ON THE PLAN")).toBeGreaterThan(setup.indexOf("8 6ft Round Table"));
    expect(roomDisagreements(sheet, pdf)).toEqual([]);
  });

  it("leaves a seated chair's note to the next line that carries it on a one-page sheet, not among the plan's notes (HG7)", async () => {
    const sheet = shortSheetWithSeatNote(true);
    const pdf = await generateSheetPdfV2(sheet);
    // The setup sits under the brief on page 1 (Martyn's Law's prompts run overleaf).
    expect(setupForm(pdf)).toBe("under-brief");
    const text = textOf(pdfPages(pdf)[0] ?? []);
    const setup = text.slice(text.indexOf("SETUP, IN ORDER"));
    expect(setup).not.toContain("NOTES ON THE PLAN");
    expect(setup.indexOf(SEAT_NOTE)).toBeGreaterThan(setup.indexOf("80 Gold Chair Sash"));
    expect(roomDisagreements(sheet, pdf)).toEqual([]);
  });

  it("sets a name above its piece with the glyph nearest its piece 1.5 pt from it, a neighbour closing in from the north, its white short of the piece's outline (HH3, HJ1)", async () => {
    const LABEL = "Easel: seating plan";
    const base = boardWithProjectorNamed(LABEL);
    const plan = base.floorPlan;
    const projector = plan?.objects.find((object) => object.name === "Laser Projector");
    if (plan === null || plan === undefined || projector === undefined) throw new Error("the board has its projector");
    // On open floor: the projector and the screen alone, the projector moved clear of the walls, a copy just south of it.
    const own = { ...projector, x: -2, z: 0 };
    const kept = plan.objects.filter((object) => object.name === "Projector Screen");
    const blocker = { ...own, objectId: reviewId(400), z: own.z + 0.45, label: undefined };
    let above = 0;
    let nearThreshold = 0;
    for (let step = 0; step <= 36; step++) {
      const away = 1.2 - step * 0.025;
      const neighbour = { ...own, objectId: reviewId(401 + step), z: own.z - away, label: undefined };
      const sheet: HallkeeperSheetV2 = { ...base, floorPlan: { ...plan, objects: [...kept, own, blocker, neighbour] } };
      const pdf = await generateSheetPdfV2(await withPaperCheck(sheet, false));
      const drawn = plansOn(pdf)[0];
      const name = drawn?.names.find((candidate) => candidate.line.text === LABEL);
      if (drawn === null || drawn === undefined || name === undefined) continue;
      const [north, piece] = columnOf(drawn, 3);
      if (north === undefined || piece === undefined) throw new Error("the plan has all three copies");
      const what = `${away.toFixed(3)} m`;
      // Every glyph's own ink: none on any piece, and inside the room.
      for (const glyph of name.glyphs) {
        expect(drawn.pieces.filter((other) => touches(glyph, other)), `${what}: a glyph meets a piece`).toEqual([]);
        expect(within(glyph, drawn.floor), `${what}: a glyph leaves the room`).toBe(true);
      }
      // Above its piece: glyphs over the piece, all of them above it (right or left of it, none is over it).
      const over = name.glyphs.filter((glyph) => glyph.right > piece.left && glyph.left < piece.right);
      if (over.length === 0 || !over.every((glyph) => glyph.bottom <= piece.top)) continue;
      above += 1;
      const ownGap = Math.min(...name.glyphs.map((glyph) => gapBetween(glyph, piece)));
      // For this name at this width a letter over the piece is the nearest. The rule bounds only the nearest glyph:
      // where a deeper letter stands just beside a narrow piece, the letters over it may sit up to about 3.4 pt away (HJ5).
      expect(Math.min(...over.map((glyph) => piece.top - glyph.bottom)), `${what}: the ink over the piece`).toBeCloseTo(1.5, 1);
      expect(ownGap, `${what}: the nearest ink to its own piece`).toBeCloseTo(1.5, 1);
      const nextGap = Math.min(...drawn.pieces.filter((other) => other !== piece).flatMap((other) => name.glyphs.map((glyph) => gapBetween(glyph, other))));
      expect(nextGap, `${what}: every other piece against twice the gap to its own`).toBeGreaterThanOrEqual(2 * ownGap - 0.05);
      if (Math.min(...name.glyphs.map((glyph) => gapBetween(glyph, north))) < 3 * ownGap) nearThreshold += 1;
      // The white under the name, read from the page: it stops half its piece's outline short of the piece's edge,
      // so the outline, stroked astride that edge, prints whole (HJ1).
      const content = pdfPageContents(pdf)[0] ?? "";
      const backing = whiteBoxes(content).find((box) => boxesMeet(box, name.box));
      if (backing === undefined) throw new Error(`${what}: the name prints on a white of its own`);
      expect(piece.top - backing.bottom, `${what}: the white's edge from the piece's`).toBeGreaterThanOrEqual(outlineWeight(content, piece) / 2 - 0.001);
    }
    expect(above).toBeGreaterThan(0);
    expect(nearThreshold).toBeGreaterThan(0);
  }, SWEEP_TIMEOUT);

  it("sets a name above its piece with a neighbour 3.03 pt from its ink, and not with one 2.97 pt away (HH4, HJ4)", async () => {
    const base = boardWithProjectorNamed();
    const plan = base.floorPlan;
    const projector = plan?.objects.find((object) => object.name === "Laser Projector");
    if (plan === null || plan === undefined || projector === undefined) throw new Error("the board has its projector");
    const blocker = { ...projector, objectId: reviewId(500), z: projector.z + 0.45, label: undefined };
    const drawnWith = async (extra: HallkeeperFloorPlan["objects"]): Promise<PlanReading> => {
      const drawn = plansOn(await generateSheetPdfV2(await withPaperCheck({ ...base, floorPlan: { ...plan, objects: [...plan.objects, ...extra] } }, false)))[0];
      if (drawn === null || drawn === undefined) throw new Error("page 1 draws the room");
      return drawn;
    };
    // With the floor north of it open, "Slides" stands above its projector.
    const open = await drawnWith([blocker]);
    const first = open.names.find((candidate) => candidate.line.text === "Slides");
    const [ownOpen] = columnOf(open, 2);
    if (first === undefined || ownOpen === undefined) throw new Error("page 1 names the projector");
    expect(first.box.bottom).toBeLessThanOrEqual(ownOpen.top);
    // Pt per metre from the drawn room; a copy north of the projector, its south edge `gap` from the name's ink. The
    // pairs either side of 3 pt by 0.03 pin the clearance to within that (#443's second review, HJ4).
    const { ppm } = pageAt(open, plan, 0, 0);
    for (const [gap, standsAbove] of [[3.1, true], [3.03, true], [2.97, false], [2.9, false]] as const) {
      const z = projector.z - (ownOpen.bottom - (first.box.top - gap)) / ppm;
      const drawn = await drawnWith([blocker, { ...projector, objectId: reviewId(600 + Math.round(gap * 100)), z, label: undefined }]);
      const [north, own] = columnOf(drawn, 3);
      if (north === undefined || own === undefined) throw new Error("the plan has all three copies");
      expect(first.box.top - north.bottom, `${String(gap)} pt: the neighbour stands where it was put`).toBeCloseTo(gap, 2);
      const name = drawn.names.find((candidate) => candidate.line.text === "Slides");
      const isAbove = name !== undefined && name.box.bottom <= own.top && name.x > own.left && name.x < own.right;
      expect(isAbove, `${String(gap)} pt: "Slides" above its projector`).toBe(standsAbove);
      if (name !== undefined && isAbove) expect(gapBetween(name.box, north)).toBeGreaterThanOrEqual(3 - 0.05);
    }
  });

  it("sets a name right or left of its piece 1.5 pt from it, every other piece at least twice as far (HH4)", async () => {
    const sheet = boardWithScreenNamed();
    const plan = sheet.floorPlan;
    const screen = plan?.objects.find((object) => object.name === "Projector Screen");
    if (plan === null || plan === undefined || screen === undefined) throw new Error("the board has its screen");
    const drawn = plansOn(await generateSheetPdfV2(await withPaperCheck(sheet, false)))[0];
    const name = drawn?.names.find((candidate) => candidate.line.text === "Screen");
    if (drawn === null || drawn === undefined || name === undefined) throw new Error("page 1 names the screen beside it");
    // The screen by where the plan puts it (turned a quarter round: its depth across the page), not by which piece is nearest.
    const centre = pageAt(drawn, plan, screen.x, screen.z);
    const across = screen.depthM * screen.scale * centre.ppm / 2;
    const down = screen.widthM * screen.scale * centre.ppm / 2;
    const own = drawn.pieces.find((piece) => Math.abs(piece.left - (centre.x - across)) < 0.5 && Math.abs(piece.right - (centre.x + across)) < 0.5
      && Math.abs(piece.top - (centre.y - down)) < 0.5 && Math.abs(piece.bottom - (centre.y + down)) < 0.5);
    if (own === undefined) throw new Error("the plan draws the screen where it stands");
    // Right or left of it, level with it.
    expect(name.box.left >= own.right || name.box.right <= own.left).toBe(true);
    expect(name.y).toBeGreaterThan(own.top);
    expect(name.y).toBeLessThan(own.bottom);
    const ownGap = gapBetween(name.box, own);
    expect(ownGap).toBeCloseTo(1.5, 1);
    for (const other of drawn.pieces.filter((piece) => piece !== own)) expect(gapBetween(name.box, other)).toBeGreaterThanOrEqual(2 * ownGap - 0.05);
    // The copper numbers and the other names keep the same distance (#443's second review, HJ4): the chair's trestle carries a note.
    expect(drawn.markers.length).toBeGreaterThan(0);
    for (const marker of drawn.markers) expect(gapBetween(name.box, marker), "a copper number").toBeGreaterThanOrEqual(2 * ownGap - 0.05);
    for (const other of drawn.names.filter((candidate) => candidate !== name)) expect(gapBetween(name.box, other.box), `"${other.line.text}"`).toBeGreaterThanOrEqual(2 * ownGap - 0.05);
  });
});

/** The board meeting with its chair's trestle's note (on the plan and on its line) as given, and the trestle named as given. */
function boardWithChairNote(note: string, label = "Chair"): HallkeeperSheetV2 {
  const base = boardMeetingSheet();
  const plan = base.floorPlan;
  const was = plan?.objects.find((object) => object.label === "Chair")?.note;
  if (plan === null || plan === undefined || was === undefined) throw new Error("the board's chair trestle carries a note");
  const objects = plan.objects.map((object) => (object.label === "Chair" ? { ...object, label, note } : object));
  const phases = base.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map((row) => ({
    ...row, notes: row.notes.split(was).join(note), ...(row.labels === undefined ? {} : { labels: row.labels.map((name) => (name === "Chair" ? label : name)) }),
  })) })) }));
  return { ...base, phases, floorPlan: { ...plan, objects } };
}

/** Every run a sheet prints, page by page: its face (less pdfkit's subset tag), size, place and text exactly as drawn. */
async function printedRuns(sheet: HallkeeperSheetV2): Promise<string[]> {
  return pdfPages(await generateSheetPdfV2(sheet)).flatMap((page, index) => page.map((run) =>
    `p${String(index + 1)} ${run.font.replace(/^[A-Z]{6}\+/u, "")} ${run.size.toFixed(2)} ${run.x.toFixed(2)},${run.y.toFixed(2)} ${run.text}`));
}

/** A chair's note long enough to wrap under its line, spaced with plain spaces only. */
const PLAIN_NOTE = "Chair's place: name card and water jug. The florist brings the easel at 10:30 AM and the seating plan at 2:15 PM; keep 1 200 mm clear behind the chair for the wheelchair user.";

describe("what #443's second review found (T-696)", () => {
  it("prints a planner's narrow no-break and figure spaces as plain ones, the note in its own face and no missing-glyph box (HI1)", async () => {
    // As a calendar pastes a time (U+202F before AM and PM) and a figure space in a measure (U+2007).
    const pasted = PLAIN_NOTE.split("10:30 AM").join("10:30\u202FAM").split("2:15 PM").join("2:15\u202FPM").split("1 200").join("1\u2007200");
    const runs = pdfPages(await generateSheetPdfV2(boardWithChairNote(pasted))).flat();
    // A glyph the face lacks reads back as U+0000 (pdfkit maps its missing glyph so), or as U+FFFD with no map at all.
    expect(runs.filter((run) => run.text.includes("\u0000") || run.text.includes("�")).map((run) => run.text)).toEqual([]);
    const timed = runs.filter((run) => /10:30|2:15|1.200/u.test(run.text));
    expect(timed.length).toBeGreaterThan(0);
    for (const run of timed) {
      expect(run.font, run.text).toMatch(/\+Newsreader\w*-Italic$/u);
      expect(run.text, run.text).not.toMatch(/[\u00A0\u2007\u202F]/u);
    }
    expect(await printedRuns(boardWithChairNote(pasted))).toEqual(await printedRuns(boardWithChairNote(PLAIN_NOTE)));
  });

  it("wraps a note spaced with no-break spaces as the same note spaced with plain ones, never cutting a word (HI1)", async () => {
    // The note runs over more than one line under its line.
    const lines = pdfPages(await generateSheetPdfV2(boardWithChairNote(PLAIN_NOTE))).flat()
      .filter((run) => /\+Newsreader\w*-Italic$/u.test(run.font) && run.text.trim().length > 8 && PLAIN_NOTE.includes(run.text.trim()));
    expect(lines.length).toBeGreaterThan(1);
    expect(await printedRuns(boardWithChairNote(PLAIN_NOTE.split(" ").join("\u00A0")))).toEqual(await printedRuns(boardWithChairNote(PLAIN_NOTE)));
  });

  it("prints any run of spaces in a planner's words as one space, wrapped or not (HI1)", async () => {
    // A doubled space, an HTML no-break space beside a plain one, and both kinds of narrow space together; the
    // trestle's name, set unwrapped on the plan, doubled too.
    const words = PLAIN_NOTE.split(" ");
    const runsOf = [" ", "  ", " \u00A0", "\u00A0 ", "\u202F\u00A0", "\t "];
    const doubled = words.map((word, n) => (n === 0 ? word : `${runsOf[n % runsOf.length] ?? " "}${word}`)).join("");
    expect(await printedRuns(boardWithChairNote(doubled, "The  chair"))).toEqual(await printedRuns(boardWithChairNote(PLAIN_NOTE, "The chair")));
  });

  it("prints the board meeting's chairs by its tables' line, its rows apart or set back to back, never 'at Chair' (ruling 1)", async () => {
    const board = boardMeetingSheet();
    const plan = board.floorPlan;
    if (plan === null || plan === undefined) throw new Error("the board meeting has a plan");
    // Its two rows of three trestles moved back to back, a solid block, the chair's trestle still named "Chair".
    const solid: HallkeeperSheetV2 = { ...board, floorPlan: { ...plan, objects: plan.objects.map((object) => (object.name === "6ft Trestle Table" ? { ...object, z: Math.sign(object.z) * 0.38 } : object)) } };
    for (const [what, sheet] of [["rows 0.84 m apart", board], ["rows back to back", solid]] as const) {
      const pdf = await generateSheetPdfV2(sheet);
      const seats = printedSetupLines(pdf).filter((line) => /^\d+ at /u.test(line.place));
      expect(seats.map((line) => [line.qty, line.name, line.place]), what).toEqual([[10, "Banquet Chair", "10 at 6 × 6ft Trestle Table"]]);
      expect(roomDisagreements(sheet, pdf), what).toEqual([]);
    }
  });

  it("breaks a place too wide for its column at its own no-break space before the bracket, cutting no word, the bracket whole (HI4)", async () => {
    // The last name and its count at each, tied, are wider than the setup page's place column together; each alone fits.
    const sheet = weddingWithRoundsOfEight(["Bridesmaids-and-ushers", "Cousins", "Family-of-the-groom"]);
    const pdf = await generateSheetPdfV2(sheet);
    const seat = printedSetupLines(pdf).find((line) => /^\d+ at /u.test(line.place));
    const lines = seat?.placeLines ?? [];
    expect(lines.join(" ")).toBe("110 at Tables 1–11 (10 each) · 10 at Top table · 24 at Bridesmaids-and-ushers, Cousins, Family-of-the-groom (8 each)");
    const before = lines.findIndex((line) => line.endsWith("Family-of-the-groom"));
    expect(before, JSON.stringify(lines)).toBeGreaterThanOrEqual(0);
    expect(lines[before + 1], JSON.stringify(lines)).toMatch(/^\(8 each\)/u);
    expect(roomDisagreements(sheet, pdf)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The sheet opened for an event since cancelled or lost (T-1041). The screen
// says so; its PDF read like a room to set as soon as somebody confirmed the
// time. The payload can be a frozen, approved copy and does not hold this
// fact, so the route tells the renderer beside it.
// ---------------------------------------------------------------------------

describe("a sheet opened for an event no longer going ahead", () => {
  const SENTENCE = "The requested event is no longer going ahead.";
  const OFF = { eventNotGoingAhead: true } as const;
  /** An approved copy of a sheet with no booking: what a layout whose only event was cancelled serves. */
  const unbooked: HallkeeperSheetV2 = { ...BASE_SHEET, timing: null,
    approval: { version: 3, approvedAt: "2026-06-12T15:12:00.000Z", approverName: "Fiona Grant" } };

  it("says so under the event's name, and where its times would be", async () => {
    const first = pdfPages(await generateSheetPdfV2(unbooked, OFF))[0] ?? [];
    const text = textOf(first);
    let at = 0;
    for (const words of ["Anderson Wedding Reception", "Date not set", SENTENCE, "Approved by Fiona Grant", "No longer going ahead"]) {
      const found = text.indexOf(words, at);
      expect(found, words).toBeGreaterThanOrEqual(at);
      at = found + words.length;
    }
    expect(text).not.toContain("No booking holds this room yet");
    expect(text).not.toContain("Confirm the time first");
    expect(first.find((line) => plainSpaces(line.text) === SENTENCE)?.color).toBe(INK.alert);
  });

  it("says so on the setup's own page, for the crew handed it alone", async () => {
    const pages = pdfPages(await generateSheetPdfV2(await withPaperCheck(boardMeetingSheet(), false), OFF));
    const setup = pages.findIndex((page) => textOf(page).includes("SETUP, IN ORDER"));
    expect(setup, "the setup stands on a page of its own").toBeGreaterThan(0);
    const text = textOf(pages[setup] ?? []);
    expect(text).toContain(SENTENCE);
    expect(text).toContain("not yet approved");
    expect(text.indexOf(SENTENCE)).toBeLessThan(text.indexOf("not yet approved"));
    expect((pages[setup] ?? []).find((line) => plainSpaces(line.text) === SENTENCE)?.color).toBe(INK.alert);
  });

  it("says so over a setup that starts on the page the brief ran onto", async () => {
    const pages = pdfPages(await generateSheetPdfV2(await withPaperCheck(briefThatRunsOver(), true), OFF));
    const second = textOf(pages[1] ?? []);
    expect(second.indexOf(SENTENCE)).toBeGreaterThanOrEqual(0);
    expect(second.indexOf("SETUP, IN ORDER")).toBeGreaterThan(second.indexOf(SENTENCE));
    expect((pages[1] ?? []).find((line) => plainSpaces(line.text) === SENTENCE)?.color).toBe(INK.alert);
    expectInsideMargins(pages);
  });

  it("keeps the hours of the event that is going ahead", async () => {
    // Another event's booking holds the room for this layout: its hours stand.
    const text = textOf(pdfPages(await generateSheetPdfV2(BASE_SHEET, OFF))[0] ?? []);
    expect(text).toContain(SENTENCE);
    expect(text).toContain("GUESTS IN 19:00");
    expect(text).not.toContain("No longer going ahead");
  });

  it("keeps the planner's own time", async () => {
    const instructions: EventInstructions = { ...EMPTY_INSTRUCTIONS, phaseDeadlines: [{ phase: "final", deadline: "2026-06-15T16:30:00.000Z", reason: "" }] };
    const text = textOf(pdfPages(await generateSheetPdfV2({ ...BASE_SHEET, timing: null, instructions }, OFF))[0] ?? []);
    expect(text).toContain(SENTENCE);
    expect(text).toContain("READY BY 17:30 The planner's time · no booking holds this room yet");
    expect(text).not.toContain("Confirm the time first");
  });

  it("stays inside the page", async () => {
    const sheet = await withPaperCheck(weddingSheet(), true);
    const pages = pdfPages(await generateSheetPdfV2(sheet, OFF));
    expect(textOf(pages[0] ?? [])).toContain(SENTENCE);
    expectInsideMargins(pages);
    expectFooterOnEveryPage(pages, sheetCopyLine(sheet));
  });

  it("says nothing of it when nobody said so", async () => {
    const text = pdfText(await generateSheetPdfV2(unbooked));
    expect(text).not.toMatch(/going ahead/iu);
    expect(text).toContain("No booking holds this room yet");
    expect(text).toContain("Confirm the time first");
  });
});
