import {
  accessNeeds,
  allergyFacts,
  approvedNumbers,
  buildProtectedPremisesSummary,
  careTables,
  changedLineWords,
  CHANGED_FOR_EVENT_WORDS,
  chairNotesOnPlan,
  changedSheetTitle,
  drawnForAnotherWords,
  EVENT_NOT_GOING_AHEAD,
  doorsWithoutTime,
  formatTableLabels,
  gangwaysUnderWords,
  guestsInOneLine,
  HOURS_WITH_THE_VENUE,
  listedChangeWords,
  MORE_THAN_A_NAME,
  NAMES_CAN_BE_NEEDS,
  nameWithNote,
  noCareNamed,
  NO_BOOKING,
  NO_LONGER_GOING_AHEAD,
  NO_TIME_TO_SET,
  otherMeals,
  paperDay,
  planNoteSays,
  PLANNER_TIME_NO_BOOKING,
  planNotesSince,
  READ_THE_WORDS,
  readyByWords,
  seatedChairNotes,
  sheetHasNotes,
  REST_AS_APPROVED,
  setupFromWords,
  sheetClock,
  sheetGangways,
  sheetGuests,
  planInPoints,
  seatingPlanFor,
  sheetNoteMarkers,
  underSeatingPlan,
  sheetRunningOrder,
  sheetSetupSteps,
  sheetStoreList,
  sheetTimes,
  venueZoneLabel,
  wordsAlone,
  type ChairNote,
  type DayLine,
  type HallkeeperSheetV2,
  type ProtectedPremisesLine,
  type SetupItem,
  type SetupStep,
  type StoreGroup,
} from "@omnitwin/types";
import { paragraphUnits, type Flow, type Unit } from "./flow.js";
import { prints } from "./fonts.js";
import { WALL_BAND, drawMarker, drawScaleBar, drawSheetPlan, numbersIn, planNamesLeftOff } from "./plan-drawing.js";
import {
  INK, PAGE, TYPE,
  balancedLines, blockHeight, drawBlock, drawLine, hairline, lineHeight, textWidth, upright, wrapLines,
  type Doc, type TextStyle,
} from "./style.js";

// ---------------------------------------------------------------------------
// The sheet's blocks, in the order a hallkeeper reads them (A, then D:
// docs/superpowers/specs/2026-11-06-hallkeeper-sheet-a-d-f-design.md). Page 1
// is the brief in two columns: the room, who to call, the day in order and the
// planner's words; beside them what to keep in view and what to fetch. Page 2
// opens the setup to tick: a progress rail, the steps beside a rail of what to
// keep in view, the sign-off, then Martyn's Law prompts. Each block asks the
// flow for its room.
// ---------------------------------------------------------------------------

const X = PAGE.margin;
const W = PAGE.contentWidth;

// --------------------------------------------------------------- words ----

export function clock(iso: string, timeZone: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone });
}

export function shortDay(iso: string, timeZone: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone });
}

export function longDay(iso: string, timeZone: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone });
}

export function layoutWords(style: string): string {
  const words = style.replace(/[-_]/gu, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function metres(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(1)));
}

/** The first line of `text` that fits `width`, with an ellipsis when cut. */
export function oneLine(doc: Doc, style: TextStyle, text: string, width: number): string {
  const lines = wrapLines(doc, style, text, width);
  if (lines.length <= 1) return lines[0] ?? "";
  let cut = lines[0] ?? "";
  while (cut.length > 1 && textWidth(doc, style, `${cut}…`) > width) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

// -------------------------------------------------------------- header ----

export interface CopyMarks {
  /** The paper check's QR as module rows ("0101…"), or null when none could be made. */
  readonly qr: readonly string[] | null;
  /** What the code opens, in words. */
  readonly caption: string;
  /** "v7, issued 16 Oct 14:02, printed 17 Oct 06:02" (describeSheetCopy). */
  readonly copyLine: string;
  /** The event the sheet was opened for is cancelled or lost. The sheet's own data does not hold it: it can be a frozen, approved copy. */
  readonly eventNotGoingAhead: boolean;
}

const QR_SIZE = 62;

function drawQr(doc: Doc, rows: readonly string[], x: number, y: number, size: number): void {
  const quiet = 2;
  const cell = size / (rows.length + quiet * 2);
  doc.save().rect(x, y, size, size).fill("#ffffff");
  for (const [r, row] of rows.entries()) {
    for (let c = 0; c < row.length; c++) {
      if (row[c] === "1") doc.rect(x + (c + quiet) * cell, y + (r + quiet) * cell, cell + 0.02, cell + 0.02);
    }
  }
  doc.fill("#000000").restore();
}

/** "Saturday 24 October · Grand Hall · Dinner rounds", with how many it is for when asked for ("Grand Hall · Set for 130 · 126 expected"). */
function ledeWords(sheet: HallkeeperSheetV2, withGuests: boolean): string {
  const when = sheet.timing === null ? (sheet.hoursWithVenue === true ? null : "Date not set") : paperDay(sheet.timing.eventStart, sheet.venue.timezone, sheet.generatedAt, "long");
  const guests = withGuests ? guestsInOneLine(sheetGuests(sheet)) : null;
  return [when, sheet.space.name, guests, layoutWords(sheet.config.layoutStyle)].filter((part): part is string => part !== null).join(" · ");
}

/** Who approved this copy and which copy it is; before approval, that it is a draft. */
function statusOf(sheet: HallkeeperSheetV2, copyLine: string): { readonly text: string; readonly style: TextStyle } {
  return sheet.approval === null
    ? { text: `${copyLine} · not yet approved. Check with the duty manager before setting up.`, style: TYPE.statusAlert }
    : { text: `Approved by ${sheet.approval.approverName} · ${copyLine}`, style: TYPE.status };
}

export function header(flow: Flow, sheet: HallkeeperSheetV2, marks: CopyMarks): void {
  const { doc } = flow;
  const textW = W - QR_SIZE - 18;
  const top = flow.y;
  drawLine(doc, TYPE.overline, oneLine(doc, TYPE.overline, `Hallkeeper sheet · ${sheet.venue.name}`, textW), X, top);
  let y = drawBlock(doc, TYPE.title, sheet.config.name, X, top + 11, textW);
  y = drawBlock(doc, TYPE.lede, ledeWords(sheet, false), X, y + 3, textW);
  if (marks.eventNotGoingAhead) y = drawBlock(doc, TYPE.ledeAlert, EVENT_NOT_GOING_AHEAD, X, y + 3, textW);
  const status = statusOf(sheet, marks.copyLine);
  y = drawBlock(doc, status.style, status.text, X, y + 6, textW);
  if (marks.qr !== null) {
    y = drawBlock(doc, TYPE.small, marks.caption, X, y + 2, textW);
    drawQr(doc, marks.qr, X + W - QR_SIZE, top - 2, QR_SIZE);
  }
  flow.y = Math.max(y, top - 2 + (marks.qr === null ? 0 : QR_SIZE)) + 12;
}

// --------------------------------------------------------------- facts ----

export interface Fact {
  readonly label: string;
  readonly value: string;
  readonly caption: string;
  readonly tone: "plain" | "accent" | "alert";
  /** A name rather than a numeral. */
  readonly name?: boolean;
}

/** A time's caption, led by its day when that is not the day guests come in ("Fri 13 Nov · 13 h to set the room"). */
export function onGuestsDay(iso: string, words: string, guestsIn: string | null, timeZone: string): string {
  if (guestsIn === null || shortDay(iso, timeZone) === shortDay(guestsIn, timeZone)) return words;
  return words.length === 0 ? shortDay(iso, timeZone) : `${shortDay(iso, timeZone)} · ${words}`;
}

/**
 * The header's facts (Blake, 18 November 2026: "Setup from + Ready by"):
 * when the setup window opens, when the room must be ready (the planner's
 * final time, else when guests come in, sheetTimes), when guests come in, how
 * many (what the room is set for, sheetGuests) and where. A ready-by time after guests come in is set in brick and says
 * so; it is the planner's time and is never moved. When the event the sheet
 * was opened for is cancelled or lost and no booking holds the room, the facts
 * say that where they would ask for a booking and its time. A booking's hours
 * and a planner's own time stay as they are.
 */
export function factsOf(sheet: HallkeeperSheetV2, eventNotGoingAhead = false): Fact[] {
  const timeZone = sheet.venue.timezone;
  const timing = sheet.timing;
  const times = sheetTimes(sheet);
  const guests = sheetGuests(sheet).figure;
  const nothingToConfirm = eventNotGoingAhead && timing === null;
  // The venue has hours that this reader is not given: never "no booking".
  const askTheVenue = timing === null && sheet.hoursWithVenue === true;
  const setup: Fact = times.setupFrom === null
    ? { label: "Setup from", value: "—", caption: timing === null ? "" : "No changeover time for this room", tone: timing === null ? "plain" : "alert" }
    : {
      label: "Setup from",
      value: clock(times.setupFrom, timeZone),
      caption: onGuestsDay(times.setupFrom, setupFromWords(times) ?? "", times.guestsIn, timeZone),
      tone: times.noTimeToSet ? "alert" : "plain",
    };
  const ready: Fact = times.readyBy === null
    ? { label: "Ready by", value: "—", caption: askTheVenue ? HOURS_WITH_THE_VENUE : nothingToConfirm ? NO_LONGER_GOING_AHEAD : NO_BOOKING, tone: askTheVenue ? "plain" : "alert" }
    : timing === null
      ? { label: "Ready by", value: clock(times.readyBy, timeZone), caption: askTheVenue ? HOURS_WITH_THE_VENUE : PLANNER_TIME_NO_BOOKING, tone: askTheVenue ? "plain" : "alert" }
      : {
        label: "Ready by",
        value: clock(times.readyBy, timeZone),
        caption: onGuestsDay(times.readyBy, readyByWords(times) ?? "", times.guestsIn, timeZone),
        tone: (times.readyBeforeGuestsMinutes ?? 0) < 0 ? "alert" : "accent",
      };
  return [
    setup,
    ready,
    timing === null
      ? { label: "Guests in", value: "—", caption: nothingToConfirm || askTheVenue ? "" : "Confirm the time first", tone: "plain" }
      : { label: "Guests in", value: clock(timing.eventStart, timeZone), caption: `${paperDay(timing.eventStart, timeZone, sheet.generatedAt)} · ${venueZoneLabel(timeZone)}`, tone: "plain" },
    { label: guests.label, value: guests.value, caption: [guests.caption, layoutWords(sheet.config.layoutStyle)].filter((part) => part !== "").join(" · "), tone: "plain" },
    { label: "Room", value: sheet.space.name, caption: `${metres(sheet.space.widthM)} × ${metres(sheet.space.lengthM)} m · ${metres(sheet.space.heightM)} m high`, tone: "plain", name: true },
  ];
}

/**
 * Each fact's width in points before a sheet's own captions are measured
 * (in the sheet's own fonts, 18 Nov 2026): a time's numeral is 79 pt;
 * "6 h 30 min to set the room" 93 pt; "60 min before guests come in" 106 pt;
 * "Sat 24 Oct · UK time" 72 pt; "Dinner rounds" 50 pt; "21 × 10.5 m · 7 m high"
 * 76 pt. The room takes the rest, and its name shrinks to fit as before.
 * No one set of widths holds every caption a sheet can print on one line
 * (#454 review, measured over 2026-27: "Wed 30 Sept · UK time" 80.1 pt,
 * "Dinner banquet" 54.6, "4 h 44 min before guests come in" 119.3, in
 * two-figure hours "20 h 44 min before guests come in" 123.8, "No changeover
 * time for this room" 118.7), but a sheet prints one caption a fact, so
 * factCells lends each caption that needs it the room the others leave.
 */
const FACT_WIDTHS = [108, 126, 96, 74] as const;
/**
 * Space either side of the rule between two facts. At 8 pt (it was 10), every
 * Setup from and Ready by caption in single-figure hours keeps to one line in
 * each of the venue's rooms, beside the widest date and layout words of
 * 2026-27. In two-figure hours a caption can still part in a room whose name
 * fills its cell, and "No changeover time for this room" can part beside a
 * planner's ready-by time (#454 review, round 2, measured on the composition
 * itself).
 */
const FACT_GAP = 8;

export const captionStyle = (fact: Fact): TextStyle => (fact.tone === "alert" ? TYPE.labelAlert : TYPE.label);
export const numeralStyle = (fact: Fact): TextStyle => (fact.tone === "alert" ? TYPE.numeralAlert : fact.tone === "accent" ? TYPE.numeralAccent : TYPE.numeral);

/** The room's name at the largest size that fits `width`, shrinking in half points as it always has. */
function nameStyle(doc: Doc, name: string, width: number): TextStyle {
  let size: number = TYPE.factName.size;
  while (size > 11 && textWidth(doc, { ...TYPE.factName, size }, name) > width) size -= 0.5;
  return { ...TYPE.factName, size };
}

/** A fact's cell: where its rule stands, and where and how wide its words run. */
interface FactCell { readonly ruleX: number; readonly x: number; readonly width: number }

/** A caption parted after its first middle dot, where one fact ends and the next begins ("Sun 14 Jun ·", "6 h to set the room"); null without one. */
function dotParts(caption: string): readonly [string, string] | null {
  const at = caption.indexOf(" · ");
  return at <= 0 ? null : [caption.slice(0, at + 2), caption.slice(at + 3)];
}

/**
 * A caption's lines in `width`: one when it fits; else two, parted after its
 * middle dot when both parts fit; else wrapped and evened out, so no word
 * sits alone (balancedLines).
 */
export function captionLines(doc: Doc, style: TextStyle, caption: string, width: number): readonly string[] {
  if (caption.length === 0) return [];
  if (textWidth(doc, style, caption) <= width) return [caption];
  const parts = dotParts(caption);
  if (parts !== null && parts.every((part) => textWidth(doc, style, part) <= width)) return parts;
  return balancedLines(doc, style, caption, width);
}

/**
 * The cells for this sheet's facts. Each starts at FACT_WIDTHS. A caption
 * wider than its cell borrows the room the other facts leave beyond their
 * own widest line (overline, numeral or name at its first size, caption),
 * the smallest shortfall first, lent in proportion to what each can spare.
 * A caption that cannot get a whole line may borrow for its two parts
 * either side of its middle dot; failing that it keeps its cell and wraps,
 * evened out. So a sheet whose captions fit keeps the widths it always had.
 * A count of four figures ("1,250") is wider than its cell and borrows as a
 * caption does, so that it never runs over the rule beside it.
 */
function factCells(doc: Doc, all: readonly Fact[]): FactCell[] {
  const fixed = FACT_WIDTHS.reduce((sum, width) => sum + width, 0);
  const gaps = all.map((_, index) => (index === 0 ? FACT_GAP : FACT_GAP * 2));
  const text = all.map((_, index) => (FACT_WIDTHS[index] ?? W - fixed) - (gaps[index] ?? 0));
  const overline = (fact: Fact): number => textWidth(doc, fact.tone === "alert" ? TYPE.overlineAlert : TYPE.overline, fact.label);
  const measure = (fact: Fact, words: string): number => textWidth(doc, captionStyle(fact), words);
  // A numeral is drawn a point left of its cell; a name shrinks to its own.
  const numeral = (fact: Fact): number => (fact.name === true ? 0 : textWidth(doc, numeralStyle(fact), fact.value) - 1);
  // What a fact needs for its numeral and its caption on one line; and what it keeps when it lends.
  const wants = all.map((fact) => Math.max(overline(fact), numeral(fact), fact.caption.length === 0 ? 0 : measure(fact, fact.caption)));
  const keeps = all.map((fact, index) => Math.max(wants[index] ?? 0, fact.name === true
    ? textWidth(doc, nameStyle(doc, fact.value, text[index] ?? 0), fact.value)
    : 0));
  const short = all.map((_, index) => index).filter((index) => (wants[index] ?? 0) > (text[index] ?? 0))
    .sort((a, b) => ((wants[a] ?? 0) - (text[a] ?? 0)) - ((wants[b] ?? 0) - (text[b] ?? 0)));
  const spare = all.map((_, index) => (short.includes(index) ? 0 : Math.max(0, (text[index] ?? 0) - (keeps[index] ?? 0))));
  /** Widens a cell to `want` from the others' spare room, when there is enough of it. */
  const borrow = (index: number, want: number): void => {
    // A hundredth of a point over, so the caption measured is the caption that fits.
    const need = want - (text[index] ?? 0) + 0.01;
    const available = spare.reduce((sum, value) => sum + value, 0);
    if (need <= 0.01 || need > available) return;
    for (const [lender, value] of spare.entries()) {
      const lent = value * need / available;
      spare[lender] = value - lent;
      text[lender] = (text[lender] ?? 0) - lent;
    }
    text[index] = (text[index] ?? 0) + need;
  };
  for (const index of short) borrow(index, wants[index] ?? 0);
  for (const index of short) {
    const fact = all[index];
    const parts = fact === undefined ? null : dotParts(fact.caption);
    if (fact === undefined || parts === null || (text[index] ?? 0) >= (wants[index] ?? 0)) continue;
    borrow(index, Math.max(numeral(fact), ...parts.map((part) => measure(fact, part))));
  }
  let ruleX = X;
  return all.map((_, index) => {
    const cell = { ruleX, x: ruleX + (index === 0 ? 0 : FACT_GAP), width: text[index] ?? 0 };
    ruleX += (text[index] ?? 0) + (gaps[index] ?? 0);
    return cell;
  });
}

/** The facts between two rules; under them, in brick, what is drawn for another number than the room is set for. */
export function facts(flow: Flow, sheet: HallkeeperSheetV2, eventNotGoingAhead = false): void {
  const { doc } = flow;
  const top = flow.y;
  const numeralTop = top + 18;
  const captionTop = numeralTop + TYPE.numeral.size + 2;
  const all = factsOf(sheet, eventNotGoingAhead);
  const cells = factCells(doc, all);
  const captions = all.map((fact, index) => captionLines(doc, captionStyle(fact), fact.caption, cells[index]?.width ?? 0));
  const bottom = all.reduce((lowest, fact, index) => Math.max(lowest, captionTop + (captions[index]?.length ?? 0) * lineHeight(doc, captionStyle(fact), fact.caption)), captionTop);
  // The rules between the facts reach 10 pt below the captions' first line, and a line further for each more.
  const ruleEnd = Math.max(captionTop + 10, bottom + 10 - lineHeight(doc, TYPE.label));
  hairline(doc, X, top, X + W, INK.ruleStrong, 0.7);
  for (const [index, fact] of all.entries()) {
    const cell = cells[index];
    if (cell === undefined) continue;
    if (index > 0) upright(doc, cell.ruleX, top + 8, ruleEnd);
    drawLine(doc, fact.tone === "alert" ? TYPE.overlineAlert : TYPE.overline, fact.label, cell.x, top + 9);
    if (fact.name === true) {
      const style = nameStyle(doc, fact.value, cell.width);
      drawLine(doc, style, oneLine(doc, style, fact.value, cell.width), cell.x, numeralTop + (TYPE.numeral.size - style.size) * 0.86);
    } else {
      drawLine(doc, numeralStyle(fact), fact.value, cell.x - 1, numeralTop);
    }
    const style = captionStyle(fact);
    const step = lineHeight(doc, style, fact.caption);
    for (const [line, words] of (captions[index] ?? []).entries()) drawLine(doc, style, words, cell.x, captionTop + line * step);
  }
  hairline(doc, X, bottom + 8, X + W, INK.ruleStrong, 0.7);
  const another = drawnForAnotherWords(sheetGuests(sheet));
  flow.y = (another === null ? bottom + 8 : drawBlock(doc, TYPE.statusAlert, another, X, bottom + 14, W)) + 12;
}

// ------------------------------------------ lines changed since approval ----

/**
 * What the venue has changed on this version since it was approved: how many
 * changes this copy has, each with what it was, who made it and when, and
 * what stays as it was approved. A copy that stands for no event says that a
 * line was changed for one, and what to do to know the number that holds.
 * Nothing on a copy without either; a reader from outside the venue is told
 * by the changed lines themselves. What another plan of the room has is for
 * whoever may change a line, on their page: never on paper for the floor.
 */
export function changesSince(flow: Flow, sheet: HallkeeperSheetV2): void {
  const { doc } = flow;
  const changes = sheet.lineChanges;
  const title = changedSheetTitle(changes);
  const forEvent = changes?.changedForEvent;
  if (changes === undefined || (title === null && forEvent === undefined)) return;
  const zone = sheet.venue.timezone;
  if (title !== null) {
    flow.ensure(13 + lineHeight(doc, TYPE.body) * 2);
    drawLine(doc, TYPE.overline, title, X, flow.y);
    flow.y += 13;
    for (const change of changes.made) flow.paragraph(TYPE.body, listedChangeWords(change, zone, null), X, W);
    flow.paragraph(TYPE.bodyQuiet, REST_AS_APPROVED, X, W);
  }
  if (forEvent !== undefined) {
    flow.ensure(lineHeight(doc, TYPE.statusAlert) * 2);
    flow.paragraph(TYPE.statusAlert, CHANGED_FOR_EVENT_WORDS[forEvent], X, W);
  }
  flow.y += 4;
  hairline(doc, X, flow.y, X + W, INK.rule, 0.5);
  flow.y += 12;
}

// ------------------------------------------------- what to keep in view ----

type DayContact = NonNullable<NonNullable<HallkeeperSheetV2["instructions"]>["dayOfContact"]>;

/** One care fact: its place set apart from its words when the planner wrote "place: words". On the setup sheet a place may stand alone, above the lines below it. */
export interface CareLine { readonly place: string | null; readonly words: string }

/** A note's sentences: a break after ".", "!" or "?" where a capital or a digit follows. */
function sentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+(?=[\p{Lu}\p{N}])/u).map((part) => part.trim()).filter((part) => part.length > 0);
}

/**
 * "Table 5, seat 4: severe peanut allergy." as its place and its words. Only a
 * colon that ends a short place, a space after it, sets the place apart; a
 * clock time ("out at 21:15") or a link ("https://") keeps the sentence whole.
 */
function careLine(sentence: string): CareLine {
  const split = /^(.{1,40}?):\s+(\S.*)$/su.exec(sentence);
  const place = split?.[1]?.trim() ?? "";
  const words = split?.[2]?.trim() ?? "";
  return place.length > 0 && words.length > 0 ? { place, words } : { place: null, words: sentence };
}

/** A note as the day's cover lists it: each line the writer typed is read by itself, so a second table's place is set apart too. */
function typedCareLines(text: string): CareLine[] {
  return text.split(/[\r\n]+/u).flatMap((line) => sentences(line)).map((sentence) => careLine(sentence));
}

/**
 * A note as the setup sheet lists it: the same, but a short line that ends in a colon ("Table 5:") is the place of what is typed below it.
 * Above another place it keeps its colon: a table left empty in a list never looks as if it shared the next one's allergy.
 */
function sheetCareLines(text: string): CareLine[] {
  return typedCareLines(text).map((line, index, all) => {
    const next = all[index + 1];
    const place = line.place === null && next !== undefined ? /^(.{1,40}?)\s*:$/u.exec(line.words)?.[1] : undefined;
    if (place === undefined || next === undefined) return line;
    return { place: next.place !== null || next.words.endsWith(":") ? `${place}:` : place, words: "" };
  });
}

export interface CareFacts {
  /** The allergy notes, then the access needs: one fact a line, in the words Keep in view uses on screen; a second table never under the first one's place. */
  readonly lines: readonly CareLine[];
  /** For the day's cover: the allergy notes alone, a typed line never run on into the next. */
  readonly allergies: readonly CareLine[];
  /** For the day's cover: the access needs, the same way. */
  readonly access: readonly CareLine[];
  /** The meals made for allergens: "2 nut-free and 6 gluten-free meals". */
  readonly counts: string | null;
  /** "Other meals: 14 vegetarian · 4 vegan". */
  readonly meals: string | null;
  readonly contact: DayContact | null;
  /** The Martyn's Law lead on duty: "Callum Reid · Duty manager". */
  readonly onDuty: string | null;
}

export function careFacts(sheet: HallkeeperSheetV2): CareFacts {
  const instructions = sheet.instructions;
  const allergies = allergyFacts(instructions?.dietary ?? null);
  const meals = otherMeals(instructions?.dietary ?? null);
  const leadName = instructions?.protectedPremises?.dutyLead?.name?.trim() ?? "";
  const leadRole = instructions?.protectedPremises?.dutyLead?.role?.trim() ?? "";
  const needs = accessNeeds(instructions?.accessibility ?? null);
  return {
    lines: [
      ...sheetCareLines(allergies?.notes ?? ""),
      ...needs.flatMap((need) => sheetCareLines(need)),
    ],
    allergies: typedCareLines(allergies?.notes ?? ""),
    access: needs.flatMap((need) => typedCareLines(need)),
    counts: allergies === null || allergies.counts.length === 0 ? null : `${allergies.counts.join(" and ")} ${allergies.noun}`,
    meals: meals === null ? null : `Other meals: ${meals}`,
    contact: instructions?.dayOfContact ?? null,
    onDuty: leadName.length === 0 ? null : leadRole.length === 0 ? leadName : `${leadName} · ${leadRole}`,
  };
}

export const PANEL_PAD = 11;

/** How a tinted panel looks: its wash, and the bar down its left edge, if any. */
export interface PanelLook { readonly fill: string; readonly bar: string | null }
export const BRICK_PANEL: PanelLook = { fill: INK.brickWash, bar: INK.alert };
const RAIL_PANEL: PanelLook = { fill: INK.rail, bar: null };

/** How far each slice's wash reaches under the next, so no seam shows where they meet. */
const SLICE_OVERLAP = 0.5;

/**
 * A slice of a tinted panel: its share of the wash and the bar, then what it
 * draws. Slices stack without gaps, so a panel can run on overleaf.
 */
export function panelUnit(doc: Doc, look: PanelLook, x: number, width: number, height: number, draw: (y: number) => void, need?: number): Unit {
  return {
    height,
    ...(need === undefined ? {} : { need }),
    draw: (y) => {
      doc.save().rect(x, y, width, height + SLICE_OVERLAP).fill(look.fill).restore();
      if (look.bar !== null) doc.save().rect(x, y, 2.6, height + SLICE_OVERLAP).fill(look.bar).restore();
      draw(y);
    },
  };
}

/** Words inside a panel, one slice a line, the lines evened out; `after` is the space below the last line. */
export function panelText(doc: Doc, look: PanelLook, style: TextStyle, text: string, x: number, width: number, after = 0): Unit[] {
  const height = lineHeight(doc, style, text);
  const lines = balancedLines(doc, style, text, width - PANEL_PAD * 2);
  return lines.map((line, index) => panelUnit(doc, look, x, width, height + (index === lines.length - 1 ? after : 0), (y) => {
    drawLine(doc, style, line, x + PANEL_PAD, y);
  }));
}

/** An overline inside a panel, kept with the line below it. */
export function panelHeading(doc: Doc, look: PanelLook, style: TextStyle, label: string, x: number, width: number, above: number): Unit {
  const height = above + 13;
  return panelUnit(doc, look, x, width, height, (y) => { drawLine(doc, style, label, x + PANEL_PAD, y + above); }, height + 14);
}

/** The space that closes a panel. */
export function panelEnd(doc: Doc, look: PanelLook, x: number, width: number): Unit {
  return panelUnit(doc, look, x, width, PANEL_PAD, () => undefined);
}

/** Space below each care fact. */
const CARE_GAP = 3;

/** The most room a place asks for: enough for a few headings one below the other, never a page of them. */
const CARE_KEPT = 120;

/** The care facts as slices. A place asks room for what it leads to, down to the first line of words, so no page ends with a table whose allergy is overleaf. */
function careLineUnits(doc: Doc, lines: readonly CareLine[], look: PanelLook, x: number, width: number): Unit[] {
  const units: Unit[] = [];
  let below = 0;
  for (const line of [...lines].reverse()) {
    const words = line.words.length > 0 ? panelText(doc, look, TYPE.careWords, line.words, x, width, CARE_GAP) : [];
    units.unshift(...words);
    below = words[0]?.height ?? below;
    const place = line.place === null ? [] : panelText(doc, look, TYPE.carePlace, line.place, x, width);
    for (const slice of place.reverse()) {
      below = Math.min(below + slice.height, CARE_KEPT);
      units.unshift({ ...slice, need: below });
    }
  }
  return units;
}

const KEEP_IN_VIEW = "Keep in view";
/** Beside care that is named, where the sheet has notes as well: one that is named says nothing of another in a note. */
const READ_THE_NOTES = "Read the notes too.";
/** The least free width between the panel's heading and those words, in points. */
const HEADING_GAP = 14;

/**
 * Keep in view's care as slices for a lane: the allergies and access needs, one
 * fact a line, then the meals. That the sheet has notes as well stands beside
 * the heading, where it takes no room from page 1; in a lane too narrow for
 * that it stands under the last line.
 */
function careUnits(doc: Doc, sheet: HallkeeperSheetV2, look: PanelLook, x: number, width: number): Unit[] {
  const care = careFacts(sheet);
  const heading = panelHeading(doc, look, TYPE.overlineAlert, KEEP_IN_VIEW, x, width, PANEL_PAD);
  const named = care.lines.length > 0 || care.counts !== null, pointsToNotes = named && sheetHasNotes(sheet);
  const wordsX = x + width - PANEL_PAD - textWidth(doc, TYPE.detail, READ_THE_NOTES);
  const beside = pointsToNotes && wordsX - x - PANEL_PAD - textWidth(doc, TYPE.overlineAlert, KEEP_IN_VIEW) >= HEADING_GAP;
  const units: Unit[] = [!beside ? heading : { ...heading, draw: (y) => {
    heading.draw(y);
    // On the heading's own baseline: its letters are the smaller.
    drawLine(doc, TYPE.detail, READ_THE_NOTES, wordsX, y + PANEL_PAD - (TYPE.detail.size - TYPE.overlineAlert.size));
  } }];
  if (!named) units.push(...panelText(doc, look, TYPE.bodyQuiet, noCareNamed(sheet), x, width, 4));
  units.push(...careLineUnits(doc, care.lines, look, x, width));
  if (care.counts !== null) units.push(...panelText(doc, look, TYPE.strong, care.counts, x, width, 2));
  if (care.meals !== null) units.push(...panelText(doc, look, TYPE.bodyDim, care.meals, x, width, 2));
  if (pointsToNotes && !beside) units.push(...panelText(doc, look, TYPE.bodyQuiet, READ_THE_NOTES, x, width, 2));
  return units;
}

const NO_CONTACT = "None on this sheet";

/**
 * Who to call on the day and who is on duty, as slices for the rail beside
 * the setup: the name, role and phone a crew calls. The email stays with the
 * contact on page 1.
 */
function contactUnits(doc: Doc, sheet: HallkeeperSheetV2, look: PanelLook, x: number, width: number): Unit[] {
  const care = careFacts(sheet);
  const units: Unit[] = [panelHeading(doc, look, TYPE.overline, "Call on the day", x, width, 8)];
  const contact = care.contact;
  if (contact === null) {
    units.push(...panelText(doc, look, TYPE.bodyQuiet, NO_CONTACT, x, width, 2));
  } else {
    units.push(...panelText(doc, look, TYPE.contactName, contact.name, x, width, 1));
    if (contact.role.trim().length > 0) units.push(...panelText(doc, look, TYPE.bodyDim, contact.role.trim(), x, width, 2));
    if (contact.phone.trim().length > 0) units.push(...panelText(doc, look, TYPE.phoneLarge, contact.phone.trim(), x, width, 1));
  }
  if (care.onDuty !== null) {
    units.push(panelHeading(doc, look, TYPE.overline, "On duty", x, width, 8));
    units.push(...panelText(doc, look, TYPE.body, care.onDuty, x, width));
  }
  return units;
}

type ContactLine = readonly [style: TextStyle, text: string, after: number];

/** Lines stacked in a column, top to bottom; drawn when `draw` is set. Returns their height. */
function stackLines(doc: Doc, lines: readonly ContactLine[], x: number, y: number, width: number, draw: boolean): number {
  let cursor = y;
  for (const [style, text, after] of lines) {
    cursor = (draw ? drawBlock(doc, style, text, x, cursor, width) : cursor + blockHeight(doc, style, text, width)) + after;
  }
  return cursor - y;
}

/** Page 1's people, under the room: who to call on the day beside who is on duty. */
function contactsUnit(doc: Doc, sheet: HallkeeperSheetV2, x: number, width: number): Unit {
  const contact = sheet.instructions?.dayOfContact ?? null;
  const lead = sheet.instructions?.protectedPremises?.dutyLead ?? null;
  const present = (lines: readonly ContactLine[]): ContactLine[] => lines.filter(([, text]) => text.length > 0);
  const call = contact === null ? [[TYPE.bodyQuiet, NO_CONTACT, 0] as const] : present([
    [TYPE.contactName, contact.name.trim(), 1],
    [TYPE.bodyDim, contact.role.trim(), 2],
    [TYPE.phoneLarge, contact.phone.trim(), 1],
    [TYPE.label, contact.email.trim(), 0],
  ]);
  const leadName = lead?.name?.trim() ?? "";
  // The Martyn's Law lead on duty, when one is entered.
  const duty = leadName.length === 0 ? [] : present([[TYPE.contactName, leadName, 1], [TYPE.bodyDim, lead?.role?.trim() ?? "", 0]]);
  const callW = Math.round(width * 0.62);
  const dutyX = x + callW + 14;
  const dutyW = width - callW - 14;
  const height = 14 + Math.max(stackLines(doc, call, x, 0, callW, false), stackLines(doc, duty, dutyX, 0, dutyW, false)) + 2;
  return {
    height,
    before: 14,
    draw: (y) => {
      drawLine(doc, TYPE.overline, "Call on the day", x, y);
      stackLines(doc, call, x, y + 14, callW, true);
      if (duty.length === 0) return;
      drawLine(doc, TYPE.overline, "On duty", dutyX, y);
      stackLines(doc, duty, dutyX, y + 14, dutyW, true);
    },
  };
}

// ------------------------------------------------ the day and the store ----

const TIME_W = 38;
const LATE = "After the room's ready-by time";
/** Under a line that falls after guests come in (Room ready at the planner's time, or a step before it): kept and said. */
const LATE_GUESTS = "After guests come in";
/** What a day line warns of, in brick under its title: late against the ready-by time or the doors, and no time to set the room. */
function dayWarning(line: DayLine): string | null {
  const words = [line.late ? (line.afterGuests ? LATE_GUESTS : LATE) : null, line.noTimeToSet ? NO_TIME_TO_SET : null];
  const said = words.filter((part): part is string => part !== null);
  return said.length === 0 ? null : said.join(" · ");
}
/** A warned line's time in brick, as the header and the rail set it; its weight as it would have been. */
const TIME_ALERT: TextStyle = { ...TYPE.time, color: INK.alert };
const TIME_ALERT_STRONG: TextStyle = { ...TYPE.timeAccent, color: INK.alert };
/** A day line's date and detail when they share its title's line: the title's size, so one baseline. */
const DAY_DATE_INLINE: TextStyle = { ...TYPE.dayTitle, face: "Inter-Medium", color: INK.accent };
const DAY_DETAIL_INLINE: TextStyle = { ...TYPE.dayTitle, color: INK.secondary };

/** The line's title, date and detail as runs on one line beside its time, or null when they do not fit there. */
function dayRuns(doc: Doc, line: DayLine, timeZone: string, textW: number): readonly (readonly [TextStyle, string])[] | null {
  if (dayWarning(line) !== null) return null;
  const runs: (readonly [TextStyle, string])[] = [[line.emphasis ? TYPE.dayTitleStrong : TYPE.dayTitle, line.title]];
  if (line.otherDay) runs.push([DAY_DATE_INLINE, ` · ${shortDay(line.at, timeZone)}`]);
  if (line.detail !== null) runs.push([DAY_DETAIL_INLINE, ` · ${line.detail}`]);
  return runs.reduce((sum, [style, text]) => sum + textWidth(doc, style, text), 0) <= textW ? runs : null;
}

function dayLineHeight(doc: Doc, line: DayLine, timeZone: string, width: number): number {
  const textW = width - TIME_W;
  if (dayRuns(doc, line, timeZone, textW) !== null) return Math.max(lineHeight(doc, TYPE.dayTitle), lineHeight(doc, TYPE.time)) + 4;
  let height = blockHeight(doc, line.emphasis ? TYPE.dayTitleStrong : TYPE.dayTitle, line.title, textW);
  if (line.otherDay) height += lineHeight(doc, TYPE.detailAccent);
  if (line.detail !== null) height += 0.5 + blockHeight(doc, TYPE.detail, line.detail, textW);
  const warning = dayWarning(line);
  if (warning !== null) height += 0.5 + blockHeight(doc, TYPE.detailAlert, warning, textW);
  return Math.max(height, lineHeight(doc, TYPE.time)) + 4;
}

function drawDayLine(doc: Doc, line: DayLine, timeZone: string, x: number, y: number, width: number): void {
  const textW = width - TIME_W;
  const warning = dayWarning(line);
  const timeStyle = warning === null ? (line.emphasis ? TYPE.timeAccent : TYPE.time) : line.emphasis ? TIME_ALERT_STRONG : TIME_ALERT;
  drawLine(doc, timeStyle, clock(line.at, timeZone), x, y);
  const runs = dayRuns(doc, line, timeZone, textW);
  if (runs !== null) {
    let left = x + TIME_W;
    for (const [style, text] of runs) {
      drawLine(doc, style, text, left, y);
      left += textWidth(doc, style, text);
    }
    return;
  }
  let cursor = drawBlock(doc, line.emphasis ? TYPE.dayTitleStrong : TYPE.dayTitle, line.title, x + TIME_W, y, textW);
  if (line.otherDay) cursor = drawLine(doc, TYPE.detailAccent, shortDay(line.at, timeZone), x + TIME_W, cursor);
  if (line.detail !== null) cursor = drawBlock(doc, TYPE.detail, line.detail, x + TIME_W, cursor + 0.5, textW);
  if (warning !== null) drawBlock(doc, TYPE.detailAlert, warning, x + TIME_W, cursor + 0.5, textW);
}

const QTY_W = 26;
/** Space under each store line, and above each group after the first. */
const STORE_ROW_GAP = 1.2;
const STORE_GROUP_GAP = 4;
/** A store group's name, over its lines. */
const STORE_TITLE_H = 11;

function storeRowHeight(doc: Doc, name: string, width: number): number {
  return blockHeight(doc, TYPE.itemPlain, name, width - QTY_W - 8) + STORE_ROW_GAP;
}

function drawStoreRow(doc: Doc, name: string, qty: number, x: number, y: number, width: number): number {
  drawLine(doc, TYPE.qty, String(qty), x, y - 0.6, { width: QTY_W, to: "right" });
  return drawBlock(doc, TYPE.itemPlain, name, x + QTY_W + 8, y, width - QTY_W - 8) + STORE_ROW_GAP;
}

const NO_TIMES = "No times recorded yet. Confirm them with the duty manager.";
const NOTHING_PLACED = "Nothing placed yet.";

interface BriefParts {
  readonly timeZone: string;
  readonly day: readonly DayLine[];
  /** The doors that somebody named without a time: no line of the day has them. */
  readonly untimed: readonly string[];
  readonly store: readonly StoreGroup[];
  /** Whether any line stands at another number than the store list was counted from. */
  readonly renumbered: boolean;
  /** The planner's two notes with words in them: [heading, text]. */
  readonly notes: readonly (readonly [string, string])[];
}

function briefParts(sheet: HallkeeperSheetV2): BriefParts {
  const notes = ([
    ["From the planner", sheet.instructions?.specialInstructions.trim() ?? ""],
    ["Access and load-in", sheet.instructions?.accessNotes.trim() ?? ""],
  ] as const).filter(([, text]) => text.length > 0);
  const approved = approvedNumbers(sheet.lineChanges);
  const renumbered = sheet.phases.some((phase) => phase.zones.some((zone) => zone.rows.some((row) => approved(row) !== row.qty)));
  return { timeZone: sheet.venue.timezone, day: sheetRunningOrder(sheet), untimed: doorsWithoutTime(sheet), store: sheetStoreList(sheet), renumbered, notes };
}

const DAY_HEADING = "The day, in order";
const STORE_HEADING = "From the store";

function dayUnits(doc: Doc, parts: BriefParts, x: number, width: number): Unit[] {
  const [firstLine] = parts.day;
  const doors = parts.untimed.length === 0 ? [] : paragraphUnits(doc, TYPE.bodyQuiet, `No time given for: ${parts.untimed.join(" · ")}.`, x, width);
  if (firstLine === undefined) {
    return [{ height: 14 + blockHeight(doc, TYPE.bodyQuiet, NO_TIMES, width), draw: (y) => {
      drawLine(doc, TYPE.overline, DAY_HEADING, x, y);
      drawBlock(doc, TYPE.bodyQuiet, NO_TIMES, x, y + 14, width);
    } }, ...doors];
  }
  return [
    { height: 14, need: 14 + dayLineHeight(doc, firstLine, parts.timeZone, width), draw: (y) => { drawLine(doc, TYPE.overline, DAY_HEADING, x, y); } },
    ...parts.day.map((line): Unit => ({ height: dayLineHeight(doc, line, parts.timeZone, width), draw: (y) => { drawDayLine(doc, line, parts.timeZone, x, y, width); } })),
    ...doors,
  ];
}

/** The planner's notes under the day: a rule, the heading, then the words line by line. */
function notesUnits(doc: Doc, parts: BriefParts, x: number, width: number): Unit[] {
  return parts.notes.flatMap(([heading, text]) => {
    const body = paragraphUnits(doc, TYPE.paragraph, text, x, width);
    const lines = body.slice(0, 2).reduce((sum, unit) => sum + unit.height, 0);
    const head: Unit = { height: 27, need: 27 + lines, draw: (y) => {
      hairline(doc, x, y + 5, x + width);
      drawLine(doc, TYPE.overline, heading, x, y + 14);
    } };
    return [head, ...body];
  });
}

/** Under the store list, where a line's number is another now than the plan's: the list is not worked out again from it. */
const STORE_AS_APPROVED = "As approved. A number changed since then is at its line, and not counted here.";

function storeUnits(doc: Doc, parts: BriefParts, x: number, width: number): Unit[] {
  if (parts.store.length === 0) {
    return [{ height: 14 + lineHeight(doc, TYPE.bodyQuiet), draw: (y) => {
      drawLine(doc, TYPE.overline, STORE_HEADING, x, y);
      drawLine(doc, TYPE.bodyQuiet, NOTHING_PLACED, x, y + 14);
    } }];
  }
  const after: Unit[] = parts.renumbered
    ? [{ height: blockHeight(doc, TYPE.bodyDim, STORE_AS_APPROVED, width) + 4, before: 6, draw: (y) => { drawBlock(doc, TYPE.bodyDim, STORE_AS_APPROVED, x, y, width); } }]
    : [];
  return [...parts.store.flatMap((group, index): Unit[] => {
    const lead = index === 0 ? 14 : 0;
    const title: Unit = {
      height: lead + STORE_TITLE_H,
      need: lead + STORE_TITLE_H + storeRowHeight(doc, group.items[0]?.name ?? "", width),
      ...(index === 0 ? {} : { before: STORE_GROUP_GAP }),
      draw: (y) => {
        if (index === 0) drawLine(doc, TYPE.overline, STORE_HEADING, x, y);
        drawLine(doc, TYPE.storeGroup, group.title, x, y + lead);
      },
    };
    const rows = group.items.map((item): Unit => ({ height: storeRowHeight(doc, item.name, width), draw: (y) => { drawStoreRow(doc, item.name, item.qty, x, y, width); } }));
    return [title, ...rows];
  }), ...after];
}

/** The height units take in a lane, the space above each included. */
function unitsHeight(units: readonly Unit[]): number {
  return units.reduce((sum, unit) => sum + (unit.before ?? 0) + unit.height, 0);
}

/** The units with space above the first, which a page's top drops. */
function spaced(units: readonly Unit[], before: number): Unit[] {
  const [first, ...rest] = units;
  return first === undefined ? [] : [{ ...first, before }, ...rest];
}

/** The height notesFlowing takes for the planner's notes across the page. */
function notesFlowingHeight(doc: Doc, parts: BriefParts): number {
  if (parts.notes.length === 0) return 0;
  return parts.notes.reduce((sum, [, text]) => sum + 13 + blockHeight(doc, TYPE.paragraph, text, W) + 8, 0) + 10;
}

/**
 * Where the planner's notes would stand on page 1, saying where they are
 * instead: on the page the setup opens, when that page is already known.
 */
function notesPointerUnit(doc: Doc, parts: BriefParts, x: number, width: number, page: number | null): Unit {
  const heading = parts.notes[0]?.[0] ?? "From the planner";
  const where = page === null ? "With the setup, above its steps." : `On page ${String(page)}, above the setup's steps.`;
  return {
    height: 13 + blockHeight(doc, TYPE.bodyDim, where, width),
    before: 14,
    draw: (y) => {
      drawLine(doc, TYPE.overline, heading, x, y);
      drawBlock(doc, TYPE.bodyDim, where, x, y + 13, width);
    },
  };
}

/** A column of page 1: where it stands and how tall its units run. */
interface Column { readonly x: number; readonly width: number; readonly height: number }

/**
 * Page 1's word on where the planner's notes went, in the first column that
 * still has room for it on this page, or null when neither has. It names the
 * page when both columns end on this one, since the setup then opens the next:
 * `next`, counted from the sheet's own first page.
 */
function notesPointer(doc: Doc, parts: BriefParts, next: number, room: number, columns: readonly [Column, Column]): { readonly lane: 0 | 1; readonly unit: Unit } | null {
  for (const lane of [0, 1] as const) {
    const own = columns[lane];
    const other = columns[lane === 0 ? 1 : 0];
    const unit = notesPointerUnit(doc, parts, own.x, own.width, other.height <= room ? next : null);
    if (own.height + unitsHeight([unit]) <= room) return { lane, unit };
  }
  return null;
}

/**
 * Where the planner's notes still have to print once page 1 is set: nowhere
 * ("none": page 1 printed them, or there are none); after the setup's rail,
 * where page 1 says they are ("after-rail"); or leading the setup page under
 * its head, the first words after page 1, when page 1 had no room even to
 * say where they went ("leading").
 */
export type PlannerNotesLeft = "none" | "after-rail" | "leading";

/**
 * Page 1 under the facts (A), two columns that each run on by themselves:
 * the room, who to call and who is on duty, then the day in order; beside
 * them what to keep in view, then what to bring from the store. The
 * planner's notes follow the day when that keeps the page no longer, or run
 * full width below when they fit there. When this page has no room for them
 * they open the setup page instead: after its rail when a column here has
 * room to say so, else leading it. A layout with nothing placed has no setup
 * page to open, so its notes run on below the columns.
 */
export function brief(flow: Flow, sheet: HallkeeperSheetV2): PlannerNotesLeft {
  const { doc } = flow;
  const parts = briefParts(sheet);
  const leftW = Math.round(W * PLAN_SHARE);
  const gutter = 18;
  const rightX = X + leftW + gutter;
  const rightW = W - leftW - gutter;
  const left = [roomUnit(flow, sheet, X, leftW), contactsUnit(doc, sheet, X, leftW), ...spaced(dayUnits(doc, parts, X, leftW), 18)];
  const right = [...careUnits(doc, sheet, BRICK_PANEL, rightX, rightW), panelEnd(doc, BRICK_PANEL, rightX, rightW), ...spaced(storeUnits(doc, parts, rightX, rightW), 18)];
  const leftH = unitsHeight(left);
  const rightH = unitsHeight(right);
  const notes = notesUnits(doc, parts, X, leftW);
  const beside = notes.length > 0 && leftH + unitsHeight(notes) <= Math.max(rightH, flow.room);
  const fitsBelow = notes.length > 0 && !beside && Math.max(leftH, rightH) + 14 + notesFlowingHeight(doc, parts) <= flow.room;
  const deferred = notes.length > 0 && !beside && !fitsBelow && sheetSetupSteps(sheet).length > 0;
  const pointer = deferred ? notesPointer(doc, parts, flow.pages + 1, flow.room, [{ x: X, width: leftW, height: leftH }, { x: rightX, width: rightW, height: rightH }]) : null;
  if (beside) left.push(...notes);
  if (pointer !== null) (pointer.lane === 0 ? left : right).push(pointer.unit);
  flow.lanes([left, right]);
  flow.y += 14;
  if (notes.length > 0 && !beside && !deferred) notesFlowing(flow, parts);
  return !deferred ? "none" : pointer !== null ? "after-rail" : "leading";
}

/**
 * The rule over a section, drawn once the section has its room, so it never
 * sits alone at the foot of a page, and never at a page's top, where the
 * page edge already separates it.
 */
function ruleAbove(flow: Flow): void {
  if (flow.y > flow.top) hairline(flow.doc, X, flow.y - 8, X + W);
}

/** The planner's notes full width, a paragraph free to cross pages; `rule` sets a rule over them unless something above already closes. */
function notesFlowing(flow: Flow, parts: BriefParts, rule = true): void {
  const { doc } = flow;
  if (parts.notes.length === 0) return;
  for (const [index, [heading, text]] of parts.notes.entries()) {
    flow.ensure(13 + lineHeight(doc, TYPE.paragraph) * Math.min(2, wrapLines(doc, TYPE.paragraph, text, W).length));
    if (index === 0 && rule) ruleAbove(flow);
    drawLine(doc, TYPE.overline, heading, X, flow.y);
    flow.y += 13;
    flow.paragraph(TYPE.paragraph, text, X, W);
    flow.y += 8;
  }
  flow.y += 10;
}

// ------------------------------------------- the room, beside care (A) ----

/** A data:image/... URL's bytes, or null. */
function diagramBytes(url: string | null): Buffer | null {
  if (url === null || !url.startsWith("data:image/")) return null;
  const comma = url.indexOf(",");
  if (comma < 0) return null;
  const bytes = Buffer.from(url.slice(comma + 1), "base64");
  return bytes.length > 0 ? bytes : null;
}

const NO_PLAN = "No plan was saved with this layout. Set the room from the list.";
/** The dashed box that says so: room for its one line. */
const NO_PLAN_H = 50;
/** Page 1 gives the room this share of its width; Keep in view takes the rest. */
const PLAN_SHARE = 0.6;
const PLAN_MAX_H = 260;

/** The words whose number page 1's plan has no room for, at all their chairs or at some: the seating plan has it. */
function leftToSeating(sheet: HallkeeperSheetV2, markers: ReadonlyMap<string, number>): ReadonlySet<string> {
  const plan = sheet.floorPlan ?? null, width = Math.round(W * PLAN_SHARE);
  return new Set(plan === null || markers.size === 0 ? [] : numbersIn(plan, width, planHeight(sheet, width, PLAN_MAX_H), markers).leftOut.flatMap(({ object: { note } }) => (note === undefined ? [] : [note])));
}

/** Whether the sheet has a seating plan: where page 1's plan cannot have a number for everything that is typed on a chair. */
function hasSeatingPlan(sheet: HallkeeperSheetV2): boolean {
  return (sheet.floorPlan ?? null) !== null && (chairNotesOnPlan(sheet).some(({ onPlan }) => !onPlan) || leftToSeating(sheet, sheetNoteMarkers(sheet)).size > 0);
}

/** The plan's span in metres: its outline's, or the room's own size without one. */
function planSpan(sheet: HallkeeperSheetV2): { readonly width: number; readonly length: number } {
  const plan = sheet.floorPlan ?? null;
  if (plan === null) return { width: sheet.space.widthM, length: sheet.space.lengthM };
  const xs = plan.outline.map((point) => point.x);
  const zs = plan.outline.map((point) => point.z);
  return { width: Math.max(...xs) - Math.min(...xs), length: Math.max(...zs) - Math.min(...zs) };
}

/** The height the plan takes at `width`, the band for the wall names included. */
function planHeight(sheet: HallkeeperSheetV2, width: number, max: number): number {
  const span = planSpan(sheet);
  return Math.min((width - WALL_BAND * 2) * (span.length / span.width), max) + WALL_BAND * 2;
}

/**
 * What the plan shows, in words: where it comes from and what its marks mean,
 * then any planner's name the drawing had no room for. Table numbers explain
 * themselves.
 */
function planCaption(marked: { readonly notes: boolean; readonly unsure: boolean; readonly names: boolean; readonly lines: boolean; readonly seating: boolean }, rings: boolean, gangways: boolean, leftOff: readonly string[]): string {
  const bare = marked.unsure ? (marked.names ? "names and other words on chairs" : "other words on chairs") : marked.names ? "names on chairs" : null;
  const numbers = !marked.notes && bare === null ? null : bare === null ? "Copper numbers: notes, with the setup." : marked.notes
    ? `Copper numbers, with the setup: notes in a ring, ${bare} without one.` : `Copper numbers: ${bare.replace(/^other words/u, "words")}, with the setup.`;
  return [
    "Drawn from the saved layout, looking down.",
    numbers,
    marked.lines ? "A line leads from a number to its chair." : null,
    marked.seating ? "The seating plan, after the setup, has the numbers of the chairs with words on them." : null,
    rings ? "Brick rings: keep in view." : null,
    gangways ? "Square plates: tight gangways, listed before the sign-off." : null,
    namesLeftOff(leftOff),
  ].filter((part): part is string => part !== null).join(" ");
}

/** The planner's names a plan had no room for, in words for under it, or null when it named them all. */
function namesLeftOff(leftOff: readonly string[]): string | null {
  return leftOff.length > 0 ? `No room to name on this plan: ${leftOff.join(", ")}.` : null;
}

/** The room as one unit for a lane: its heading, the plan (or the picture), the scale bar and the caption. */
function roomUnit(flow: Flow, sheet: HallkeeperSheetV2, x: number, width: number): Unit {
  const { doc } = flow;
  const plan = sheet.floorPlan ?? null;
  // The saved plan is drawn whenever there is one (planner-qol E-X4): a
  // thumbnail is a picture taken at some earlier save and can show an older
  // layout than the one the sheet lists. The picture is used only for a
  // layout saved with no plan at all.
  const diagram = plan === null ? diagramBytes(sheet.diagramUrl) : null;
  const markers = sheetNoteMarkers(sheet);
  const ringed = careTables(sheet);
  const alone = wordsAlone(plan), kinds = new Set([...markers.keys()].map((note) => alone.get(note)));
  const planH = plan !== null || diagram !== null ? planHeight(sheet, width, PLAN_MAX_H) : NO_PLAN_H;
  const gangways = sheet.gangwayReview?.items ?? [];
  const leftOff = plan === null ? [] : planNamesLeftOff(doc, plan, width, planH, markers, gangways);
  const told = plan === null || markers.size === 0 ? null : numbersIn(plan, width, planH, markers).numbers;
  const marked = { notes: kinds.has(undefined), unsure: kinds.has("unsure"), names: kinds.has("name"), lines: told?.some(({ tied }) => tied) === true, seating: hasSeatingPlan(sheet) };
  const caption = plan === null ? null : planCaption(marked, ringed.size > 0, gangways.length > 0, leftOff);
  const captionW = width - 96;
  const captionH = caption === null ? 0 : Math.max(14, blockHeight(doc, TYPE.small, caption, captionW)) + 4;
  return {
    height: 14 + planH + 6 + captionH,
    draw: (y) => {
      drawLine(doc, TYPE.overline, `The room · ${sheet.space.name}`, x, y);
      const box = { x, y: y + 14, width, height: planH };
      let pictured = false;
      if (diagram !== null) {
        try {
          doc.image(diagram, box.x, box.y, { fit: [box.width, box.height], align: "center", valign: "center" });
          doc.save().rect(box.x, box.y, box.width, box.height).lineWidth(0.5).strokeColor(INK.rule).stroke().restore();
          pictured = true;
        } catch {
          pictured = false;
        }
      }
      if (!pictured && plan !== null) {
        const drawn = drawSheetPlan(doc, plan, box, markers, ringed, true, gangways);
        // It opens the first lane, before any lane has gone overleaf: the page it stands on is the last there is.
        flow.planPage = flow.pages;
        if (caption !== null) {
          const top = box.y + planH + 6;
          drawScaleBar(doc, drawn.pointsPerMetre, x + width, top + 6);
          drawBlock(doc, TYPE.small, caption, x, top, captionW);
        }
      }
      if (!pictured && plan === null) {
        doc.save().rect(box.x, box.y, box.width, box.height).lineWidth(0.6).dash(2, { space: 2 }).strokeColor(INK.ruleStrong).stroke().undash().restore();
        drawBlock(doc, TYPE.bodyDim, NO_PLAN, box.x + 12, box.y + (box.height - blockHeight(doc, TYPE.bodyDim, NO_PLAN, box.width - 24)) / 2, box.width - 24);
      }
    },
  };
}

// ------------------------------------------------ the setup, to tick (D) ----

const CHECK = 10.5;
/** Room the step numerals take, left of each step's name and lines. */
const STEP_INDENT = 30;
/** A line taller than this sets its notes line by line, free to run on overleaf. */
const ROW_WHOLE_MAX = 220;
/** Page 2 gives the rail beside the steps this share of its width. */
const RAIL_SHARE = 0.29;

interface RowGeometry {
  readonly left: number;
  readonly right: number;
  readonly nameX: number;
  readonly nameW: number;
  readonly whereX: number;
  readonly whereW: number;
}

/** One grid for every line of every step: tick box, count, item, place. */
function rowGeometry(x: number, width: number): RowGeometry {
  const left = x + STEP_INDENT;
  const right = x + width;
  const whereW = Math.min(150, (width - STEP_INDENT) * 0.32);
  const nameX = left + CHECK + 8 + QTY_W + 8;
  return { left, right, nameX, nameW: right - whereW - 10 - nameX, whereX: right - whereW, whereW };
}

/**
 * Where a line's pieces go: its zones, then the planner's table numbers or a
 * laid floor's size. For the chairs at the tables, how many go to which
 * tables ("110 at Tables 1–11 (10 each) · 10 at Top table"): the count at each
 * table in brackets, where no comma of a list of tables can claim it, tied to
 * the last table by no-break spaces so a wrap never parts them.
 */
function whereText(item: SetupItem): string {
  if (item.seats !== null) {
    return item.seats.map((seats) => `${String(seats.qty)} at ${seats.tables}${seats.each === null ? "" : `\u00A0(${String(seats.each)}\u00A0each)`}`).join(" · ");
  }
  const zones = item.where.map((place) => (item.where.length === 1 ? place.zone : `${place.zone} ${String(place.qty)}`)).join(" · ");
  const names = formatTableLabels(item.labels);
  return names.length === 0 ? zones : `${zones} · ${names}`;
}

/** The chairs at a table's line, where a setup short enough to sit under the brief prints them. Of tables whose number was changed, the plan's chairs all together: none are worked out for the new number. */
function chairsText(item: SetupItem): string | null {
  if (item.chairs === null) return null;
  if (item.chairsAsApproved) return `${String(item.chairs.total)} chairs in all, as approved`;
  return item.chairs.each === null ? `${String(item.chairs.total)} chairs in all` : `${String(item.chairs.each)} chairs each`;
}

const CHAIRS_STYLE: TextStyle = { face: "Inter-Regular", size: 8.4, color: INK.quiet };
/** What stands under a changed line. Dark and upright, so a mono print keeps it apart from the notes. */
const CHANGED_STYLE: TextStyle = { face: "Inter-Medium", size: 7.8, color: INK.primary, lineGap: 1 };
const CHAIRS_AS_APPROVED = "As approved: the number of tables was changed since.";

/** A setup line as it prints, with what its change says of it, and the words whose number only the seating plan has. */
interface PrintedItem extends SetupItem { readonly changed: string | null; readonly seating: ReadonlySet<string> }

/** "Was 12. Changed by Ailsa, 14 Jun 09:40. The plan shows 12."; for the chairs at the tables, that they are the plan's. */
function changedWords(sheet: HallkeeperSheetV2, item: SetupItem): string | null {
  if (item.seats !== null) return item.chairsAsApproved ? CHAIRS_AS_APPROVED : null;
  const words = changedLineWords({ rowKeys: item.rowKeys, quantity: item.qty, onPlan: item.onPlan ?? item.qty }, sheet.lineChanges, sheet.venue.timezone, null);
  return words.length === 0 ? null : words.join(" ");
}

/** What a line's tables are dressed with, under its name: quieter than the planner's notes, and with no number of theirs. */
const DRESSING_STYLE: TextStyle = { face: "Inter-Regular", size: 8.4, color: INK.quiet, lineGap: 0.5 };
const DRESSING_GAP = 1.5;
const dressingText = (item: SetupItem): string => item.dressing.join(" · ");

/** The name's lines, and whether the chair count fits after the last one. */
function nameLayout(doc: Doc, item: SetupItem, nameW: number): { lines: readonly string[]; chairsInline: boolean } {
  const style = item.accessory ? TYPE.itemPlain : TYPE.item;
  const lines = wrapLines(doc, style, item.name, nameW);
  const chairs = chairsText(item);
  const last = lines[lines.length - 1] ?? "";
  return { lines, chairsInline: chairs === null || textWidth(doc, style, last) + 8 + textWidth(doc, CHAIRS_STYLE, chairs) <= nameW };
}

/** A line's notes as they print, the plan's first and by its numbers. Where several of the sheet's lines print as one and a note of them was changed, each says whose it is. One whose number page 1's plan has no room for says where it is. */
function printedNotes(item: PrintedItem, markers: ReadonlyMap<string, number>): readonly { readonly words: string; readonly number: number | undefined }[] {
  return item.notes.map((note) => {
    const place = item.notePlaces.get(note), number = item.notesOnPlan.includes(note) ? markers.get(note) : undefined;
    return { words: `${place === undefined ? "" : `${place}: `}${number === undefined ? note : withPlace(note, item.seating)}`, number };
  }).sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity));
}

const withPlace = (words: string, seating: ReadonlySet<string>, note = words): string => (seating.has(note) ? `${words} (see the seating plan)` : words);

/** A line's height: its item column (name, chairs, change, dressing, notes) or its place column, whichever runs longer. */
function setupRowHeight(doc: Doc, item: PrintedItem, geometry: RowGeometry, markers: ReadonlyMap<string, number>): number {
  const style = item.accessory ? TYPE.itemPlain : TYPE.item;
  const { lines, chairsInline } = nameLayout(doc, item, geometry.nameW);
  let itemH = lines.length * lineHeight(doc, style) + (chairsInline ? 0 : lineHeight(doc, CHAIRS_STYLE));
  if (item.changed !== null) itemH += 1.5 + blockHeight(doc, CHANGED_STYLE, item.changed, geometry.nameW);
  if (item.dressing.length > 0) itemH += DRESSING_GAP + blockHeight(doc, DRESSING_STYLE, dressingText(item), geometry.nameW);
  for (const { words, number } of printedNotes(item, markers)) itemH += 1.5 + blockHeight(doc, TYPE.note, words, geometry.nameW - (number === undefined ? 0 : 12));
  const whereH = 1.2 + blockHeight(doc, TYPE.where, whereText(item), geometry.whereW);
  return Math.max(itemH, whereH, CHECK) + 8;
}

function drawSetupRow(doc: Doc, item: PrintedItem, y: number, geometry: RowGeometry, markers: ReadonlyMap<string, number>): void {
  const style = item.accessory ? TYPE.itemPlain : TYPE.item;
  doc.save().roundedRect(geometry.left, y + 0.5, CHECK, CHECK, 1.2).lineWidth(0.8).strokeColor(INK.secondary).stroke().restore();
  drawLine(doc, TYPE.qty, String(item.qty), geometry.left + CHECK + 8, y - 0.2, { width: QTY_W, to: "right" });
  const { lines, chairsInline } = nameLayout(doc, item, geometry.nameW);
  let cursor = y;
  for (const line of lines) cursor = drawLine(doc, style, line, geometry.nameX, cursor);
  const chairs = chairsText(item);
  if (chairs !== null) {
    if (chairsInline) drawLine(doc, CHAIRS_STYLE, chairs, geometry.nameX + textWidth(doc, style, lines[lines.length - 1] ?? "") + 8, cursor - lineHeight(doc, style) + 1.2);
    else cursor = drawLine(doc, CHAIRS_STYLE, chairs, geometry.nameX, cursor);
  }
  drawBlock(doc, TYPE.where, whereText(item), geometry.whereX, y + 1.2, geometry.whereW);
  if (item.changed !== null) cursor = drawBlock(doc, CHANGED_STYLE, item.changed, geometry.nameX, cursor + 1.5, geometry.nameW);
  if (item.dressing.length > 0) cursor = drawBlock(doc, DRESSING_STYLE, dressingText(item), geometry.nameX, cursor + DRESSING_GAP, geometry.nameW);
  for (const { words, number } of printedNotes(item, markers)) {
    if (number !== undefined) drawMarker(doc, number, geometry.nameX + 4.2, cursor + 7.5, 4.2);
    cursor = drawBlock(doc, TYPE.note, words, geometry.nameX + (number === undefined ? 0 : 12), cursor + 1.5, geometry.nameW - (number === undefined ? 0 : 12));
  }
}

/** One note under its line, a unit a printed line, its number on the first. */
function noteLineUnits(doc: Doc, note: string, number: number | undefined, geometry: RowGeometry): Unit[] {
  const indent = number === undefined ? 0 : 12;
  const height = lineHeight(doc, TYPE.note);
  const lines = wrapLines(doc, TYPE.note, note, geometry.nameW - indent);
  return lines.map((line, index): Unit => ({
    height: height + (index === 0 ? 1.5 : 0),
    draw: (y) => {
      const top = y + (index === 0 ? 1.5 : 0);
      if (index === 0 && number !== undefined) drawMarker(doc, number, geometry.nameX + 4.2, top + 6, 4.2);
      drawLine(doc, TYPE.note, line, geometry.nameX + indent, top);
    },
  }));
}

/** What a line's tables are dressed with, a unit a printed line, for a line that no page can hold whole. */
function dressingLineUnits(doc: Doc, item: SetupItem, geometry: RowGeometry): Unit[] {
  if (item.dressing.length === 0) return [];
  return wrapLines(doc, DRESSING_STYLE, dressingText(item), geometry.nameW).map((line, index): Unit => {
    const gap = index === 0 ? DRESSING_GAP : 0;
    return { height: lineHeight(doc, DRESSING_STYLE) + gap, draw: (y) => { drawLine(doc, DRESSING_STYLE, line, geometry.nameX, y + gap); } };
  });
}

/** A setup line as units: whole when it fits, else the line, then its dressing and its notes line by line. */
function rowUnits(doc: Doc, item: PrintedItem, geometry: RowGeometry, markers: ReadonlyMap<string, number>): Unit[] {
  const rule = (bottom: number): void => { hairline(doc, geometry.nameX, bottom - 3.5, geometry.right, INK.rule, 0.4); };
  const height = setupRowHeight(doc, item, geometry, markers);
  if (height <= ROW_WHOLE_MAX) {
    return [{ height, draw: (y) => { drawSetupRow(doc, item, y, geometry, markers); rule(y + height); } }];
  }
  const bare: PrintedItem = { ...item, notes: [], dressing: [] };
  const head = setupRowHeight(doc, bare, geometry, markers) - 8;
  return [
    { height: head, need: head + lineHeight(doc, TYPE.note) * 2, draw: (y) => { drawSetupRow(doc, bare, y, geometry, markers); } },
    ...dressingLineUnits(doc, item, geometry),
    ...printedNotes(item, markers).flatMap(({ words, number }) => noteLineUnits(doc, words, number, geometry)),
    { height: 8, draw: (y) => { rule(y + 8); } },
  ];
}

const STEP_LATE = "after the room's ready-by time";
/** A step due after the doors, though not after a planner's ready-by time later still: the day's reading, as Room ready's. */
const STEP_AFTER_GUESTS = "after guests come in";

function deadlineWords(deadline: NonNullable<SetupStep["deadline"]>, timeZone: string): string {
  return `by ${deadline.otherDay ? `${shortDay(deadline.at, timeZone)} ` : ""}${clock(deadline.at, timeZone)}`;
}

/** A step's head: its numeral alone in the margin, its name, its deadline in copper, the reason beneath. */
function stepHeadUnit(doc: Doc, step: SetupStep, index: number, timeZone: string, x: number, width: number, keep: number): Unit {
  const late = step.deadline?.late === true ? (step.deadline.afterGuests ? STEP_AFTER_GUESTS : STEP_LATE) : null;
  const reason = [step.deadline?.reason ?? null, late].filter((part): part is string => part !== null).join(" · ");
  const deadline = step.deadline === null ? null : deadlineWords(step.deadline, timeZone);
  const deadlineStyle = step.deadline?.late === true ? TYPE.stepDeadlineAlert : TYPE.stepDeadline;
  const reasonW = width - STEP_INDENT;
  const reasonH = reason.length === 0 ? 0 : blockHeight(doc, TYPE.stepReason, reason, reasonW) + 2;
  const height = 22 + reasonH + 9;
  return {
    height,
    need: height + keep,
    draw: (y) => {
      drawLine(doc, TYPE.stepNumeral, String(index + 1), x, y - 7);
      const deadlineW = deadline === null ? 0 : textWidth(doc, deadlineStyle, deadline) + 12;
      drawLine(doc, TYPE.stepName, oneLine(doc, TYPE.stepName, step.label, width - STEP_INDENT - deadlineW), x + STEP_INDENT, y);
      if (deadline !== null) drawLine(doc, deadlineStyle, deadline, x, y + 1.5, { width, to: "right" });
      if (reason.length > 0) drawBlock(doc, TYPE.stepReason, reason, x + STEP_INDENT, y + 21, reasonW);
      hairline(doc, x + STEP_INDENT, y + height - 4, x + width, INK.ruleStrong, 0.6);
    },
  };
}

/** The words on chairs by their numbers, for whoever finds a chair on the plan: upright, the number before them. */
const SEATS_STYLE: TextStyle = { face: "Inter-Regular", size: 8.4, color: INK.primary, lineGap: 0.9 };
const SEATS_TITLE: TextStyle = { ...SEATS_STYLE, face: "Inter-SemiBold" };
const SEATS_NUMBER: TextStyle = { ...SEATS_TITLE, color: INK.accent, tnum: true };
/** What a number of three figures takes before its words, and the space between two columns. */
const SEATS_INDENT = 21, SEATS_GAP = 12;

/** The lists in the order of their numbers, with what is said over each and how many stand side by side: a name is short, and a note can be long. */
const SEATS_LISTS = [
  { kind: undefined, heading: "Notes on chairs", care: null, columns: 1 },
  { kind: "unsure", heading: MORE_THAN_A_NAME, care: READ_THE_WORDS, columns: 2 },
  { kind: "name", heading: "Names on chairs", care: `${NAMES_CAN_BE_NEEDS} Read these too.`, columns: 3 },
] as const;

/** What is typed on chairs, one list by number for each kind of it: read across, as the numbers run. */
function seatsUnits(doc: Doc, entries: readonly ChairNote[], x: number, width: number): Unit[] {
  const height = lineHeight(doc, SEATS_STYLE);
  return SEATS_LISTS.flatMap(({ kind, heading, care, columns }) => {
    const list = entries.filter((entry) => entry.kind === kind), column = (width - SEATS_GAP * (columns - 1)) / columns;
    if (list.length === 0) return [];
    const told = list.map(({ number, note, chairs, since, called }) => ({
      number, ring: kind === undefined,
      lines: wrapLines(doc, SEATS_STYLE, `${planNoteSays(note, since, called)}${chairs.length === 1 ? "" : ` (${String(chairs.length)} chairs)`}`, column - SEATS_INDENT),
    }));
    return [
      { height: 16, need: 16 + height * 6, draw: (y: number) => { drawLine(doc, TYPE.overline, `${heading} · ${String(list.length)}`, x, y + 2); } },
      ...(care === null ? [] : paragraphUnits(doc, SEATS_TITLE, care, x, width, 5)),
      { height: 4, draw: () => undefined },
      ...Array.from({ length: Math.ceil(told.length / columns) }, (_, row): Unit => {
        const across = told.slice(row * columns, (row + 1) * columns);
        return { height: Math.max(...across.map(({ lines }) => lines.length)) * height + 2, draw: (y) => {
          for (const [n, { number, ring, lines }] of across.entries()) {
            const left = x + n * (column + SEATS_GAP);
            if (ring) drawMarker(doc, number, left + SEATS_INDENT - 9, y + 5.2, 4.2);
            else drawLine(doc, SEATS_NUMBER, String(number), left, y, { width: SEATS_INDENT - 5, to: "right" });
            for (const [line, words] of lines.entries()) drawLine(doc, SEATS_STYLE, words, left + SEATS_INDENT, y + line * height);
          }
        } };
      }),
      { height: 8, draw: () => undefined },
    ];
  });
}

const PLAN_NOTES_HEADING = "Notes on the plan";
const SEATS_LISTED = `What is typed on single chairs is listed with the seating plan, after the setup. ${NAMES_CAN_BE_NEEDS}`;
const EMPTY_BOXES = "An empty box is a letter or a sign that this paper cannot print. The page on the screen has the words.";

/**
 * The plan's numbered notes that no setup line carries under their number, so
 * every number on the plan can still be looked up. The manifest normally
 * carries each one under its item; this keeps a note whose piece it lost. One
 * that its line has changed since is not repeated: its number says that it was
 * changed. One that another piece still has is, and it says that not all do.
 * A chair at a table has no line where the chairs have none: only what dresses
 * it says its note then, and a table's or another piece's line with the same
 * words does not. They are about somebody else.
 */
function planNoteUnits(doc: Doc, sheet: HallkeeperSheetV2, steps: readonly SetupStep[], markers: ReadonlyMap<string, number>, geometry: RowGeometry, seating: ReadonlySet<string>): Unit[] {
  const since = planNotesSince(sheet);
  const items = steps.flatMap((step) => step.items);
  const saidBy = (lines: readonly SetupItem[]): ReadonlySet<string> => new Set(lines.flatMap((item) => item.notesOnPlan));
  const numbered = saidBy(items);
  const saidOfChairs = saidBy(items.filter((item) => item.seats !== null || item.accessory));
  const seated = seatedChairNotes(sheet), alone = wordsAlone(sheet.floorPlan), beside = nameWithNote(sheet.floorPlan);
  const loose = [...markers].filter(([note]) => !alone.has(note) && (!(seated.has(note) ? saidOfChairs : numbered).has(note) || since.has(note))).sort((a, b) => a[1] - b[1]);
  const onChairs = chairNotesOnPlan(sheet).filter(({ kind }) => kind !== undefined), width = geometry.right - geometry.left;
  const boxed = [...onChairs.map(({ note }) => note), ...items.flatMap(({ notes }) => notes)].some((said) => !prints(said));
  const words = [
    ...(boxed ? [...paragraphUnits(doc, SEATS_TITLE, EMPTY_BOXES, geometry.left, width, 2), { height: 8, draw: () => undefined }] : []),
    ...(hasSeatingPlan(sheet) ? [] : seatsUnits(doc, onChairs, geometry.left, width)),
  ];
  if (loose.length === 0) return words;
  const heading: Unit = { height: 16, need: 16 + lineHeight(doc, TYPE.note) * 2, draw: (y) => { drawLine(doc, TYPE.overline, PLAN_NOTES_HEADING, geometry.nameX, y + 2); } };
  return [heading, ...loose.flatMap(([note, number]) => [...noteLineUnits(doc, withPlace(planNoteSays(note, since.get(note), beside.get(note)), seating, note), number, geometry), { height: 4, draw: () => undefined }]), { height: words.length === 0 ? 0 : 8, draw: () => undefined }, ...words];
}

/** Where the names on chairs are, when they are not with the setup. It is said before the first step: after the last it could take a page for itself. */
function seatsListedUnits(doc: Doc, sheet: HallkeeperSheetV2, x: number, width: number): Unit[] {
  if (!hasSeatingPlan(sheet) || chairNotesOnPlan(sheet).every(({ kind }) => kind === undefined)) return [];
  return [...paragraphUnits(doc, SEATS_TITLE, SEATS_LISTED, x, width, 2), { height: 10, draw: () => undefined }];
}

/**
 * The setup's steps as units. On the setup's own page the chairs at a step's
 * tables have a line of their own after those tables (study D), and the
 * tables' lines leave the chairs to it. A setup short enough to sit under the
 * brief on page 1 (`compact`, given the steps without the chairs line) keeps
 * each table's chairs on its own line instead, so a short sheet stays one
 * page; the seated chairs' notes then go to an accessory's line that carries
 * them, or among the plan's notes after the steps.
 */
function stepUnits(doc: Doc, sheet: HallkeeperSheetV2, setup: readonly SetupStep[], x: number, width: number, compact = false): Unit[] {
  const markers = sheetNoteMarkers(sheet);
  const geometry = rowGeometry(x, width), seating = leftToSeating(sheet, markers);
  const steps = setup.map((step) => ({ ...step, items: step.items.flatMap((item): PrintedItem[] => {
    const printed: PrintedItem = { ...item, seating, changed: changedWords(sheet, item) };
    if (compact) return item.seats === null ? [printed] : [];
    return [item.seats === null ? { ...printed, chairs: null } : printed];
  }) }));
  return [
    ...seatsListedUnits(doc, sheet, x, width),
    ...steps.flatMap((step, index): Unit[] => {
      const rows = step.items.flatMap((item) => rowUnits(doc, item, geometry, markers));
      // A step starts where its head and its first three lines (or all, if fewer) fit.
      const keep = rows.slice(0, 3).reduce((sum, unit) => sum + unit.height, 0);
      return [stepHeadUnit(doc, step, index, sheet.venue.timezone, x, width, keep), ...rows, { height: 12, draw: () => undefined }];
    }),
    ...planNoteUnits(doc, sheet, steps, markers, geometry, seating),
  ];
}

/**
 * A ring on the setup's rail: its mark, its name, its time, and the word under
 * that time when it falls after the one it must precede: "late" for a step
 * after the room's ready-by time; "after doors" for Room ready after guests
 * come in, and for a step between the doors and that later ready-by time.
 */
interface Station { readonly kind: "step" | "ready" | "guests"; readonly mark: string; readonly label: string; readonly time: string; readonly flag: "late" | "after doors" | null }

function railStations(sheet: HallkeeperSheetV2, steps: readonly SetupStep[]): Station[] {
  const timeZone = sheet.venue.timezone;
  const times = sheetTimes(sheet);
  const afterDoors = (times.readyBeforeGuestsMinutes ?? 0) < 0;
  // Room ready is the sheet's ready-by time (sheetTimes), never setup's start.
  const ready: Station = { kind: "ready", mark: "", label: "Room ready", time: times.readyBy === null ? "—" : sheetClock(times.readyBy, times.guestsIn, timeZone), flag: afterDoors ? "after doors" : null };
  const guests: Station = { kind: "guests", mark: "", label: "Guests in", time: times.guestsIn === null ? "—" : clock(times.guestsIn, timeZone), flag: null };
  return [
    ...steps.map((step, index): Station => ({
      kind: "step", mark: String(index + 1), label: step.label,
      time: step.deadline === null ? "" : sheetClock(step.deadline.at, times.guestsIn, timeZone),
      flag: step.deadline?.late === true ? (step.deadline.afterGuests ? "after doors" : "late") : null,
    })),
    // The two stand in time order: Room ready leads at the same minute or
    // before, and follows Guests in when the planner's time is after the doors.
    ...(afterDoors ? [guests, ready] : [ready, guests]),
  ];
}

/** A time after the one it must precede: brick on the rail, and under it the words, which a mono print keeps. */
const RAIL_TIME_LATE: TextStyle = { ...TYPE.railTime, color: INK.alert };
const RAIL_LATE: TextStyle = { ...TYPE.railLabel, face: "Inter-SemiBold", color: INK.alert };

const RAIL_H = 80;
/** The line "late" or "after doors" takes under the times, whole however long the time beside it ("Sun 08:00"). */
const RAIL_LATE_H = 13;

/** How tall the rail stands: a line more when any time on it carries a word. */
function railHeight(sheet: HallkeeperSheetV2, steps: readonly SetupStep[]): number {
  return RAIL_H + (railStations(sheet, steps).some((station) => station.flag !== null) ? RAIL_LATE_H : 0);
}

/** The setup at a glance: a ring per step, then the room ready and the guests in. The rings are empty; nothing is done when the sheet prints. */
function progressRail(flow: Flow, sheet: HallkeeperSheetV2, steps: readonly SetupStep[]): void {
  const { doc } = flow;
  const top = flow.y;
  drawLine(doc, TYPE.overline, "Setup, in order", X, top);
  drawLine(doc, TYPE.label, "Tick each line as it is done.", X, top - 0.6, { width: W, to: "right" });
  const stations = railStations(sheet, steps);
  const span = W / stations.length;
  const lineY = top + 30;
  hairline(doc, X + span / 2, lineY, X + W - span / 2, INK.ruleStrong, 0.8);
  for (const [index, station] of stations.entries()) {
    const cx = X + span * (index + 0.5);
    const radius = station.kind === "ready" ? 12.5 : 10;
    const stroke = station.kind === "ready" ? INK.accent : station.kind === "guests" ? INK.ruleStrong : INK.secondary;
    doc.save().circle(cx, lineY, radius).lineWidth(station.kind === "ready" ? 1.6 : 0.9).fillAndStroke(INK.panel, stroke).restore();
    if (station.mark.length > 0) drawLine(doc, TYPE.railMark, station.mark, cx - span / 2, lineY - 6.2, { width: span, to: "center" });
    const labelStyle = station.kind === "ready" ? TYPE.railLabelAccent : TYPE.railLabel;
    drawLine(doc, labelStyle, oneLine(doc, labelStyle, station.label, span - 6), cx - span / 2, lineY + 17, { width: span, to: "center" });
    if (station.time.length > 0) {
      const style = station.flag !== null ? RAIL_TIME_LATE : station.kind === "guests" ? TYPE.railTimeQuiet : TYPE.railTime;
      drawLine(doc, style, oneLine(doc, style, station.time, span - 4), cx - span / 2, lineY + 29, { width: span, to: "center" });
      if (station.flag !== null) drawLine(doc, RAIL_LATE, station.flag, cx - span / 2, lineY + 43, { width: span, to: "center" });
    }
  }
  const height = railHeight(sheet, steps);
  hairline(doc, X, top + height - 8, X + W, INK.rule, 0.5);
  flow.y = top + height;
}

/**
 * The small plan at the foot of the rail, for the crew handed the setup page
 * alone: the room with the care tables ringed and the planner's names set as
 * page 1 sets them, on a piece or beside it, and any it has no room for named
 * under it.
 */
function railPlanUnit(doc: Doc, sheet: HallkeeperSheetV2, x: number, width: number): Unit | null {
  const plan = sheet.floorPlan ?? null;
  if (plan === null) return null;
  const inner = width - PANEL_PAD * 2;
  const height = planHeight(sheet, inner, 200);
  const markers = new Map<string, number>();
  const caption = namesLeftOff(planNamesLeftOff(doc, plan, inner, height, markers));
  const captionH = caption === null ? 0 : blockHeight(doc, TYPE.small, caption, inner) + 4;
  return panelUnit(doc, RAIL_PANEL, x, width, height + 10 + captionH, (y) => {
    drawSheetPlan(doc, plan, { x: x + PANEL_PAD, y: y + 6, width: inner, height }, markers, careTables(sheet), true);
    if (caption !== null) drawBlock(doc, TYPE.small, caption, x + PANEL_PAD, y + 10 + height, inner);
  });
}

/** A brief that ran on overleaf and filled less than this share of that page leaves the rest to the setup. */
const SPILL_SHARE = 0.4;

/**
 * The head of the setup's own page, for the crew handed it alone: which
 * event, when, where and for how many, a warning when that event is no longer
 * going ahead or the steps are drawn for another number, and whether this copy
 * is approved.
 * Page 1 keeps the paper check's code; every page's footer names the copy.
 */
function setupHeader(flow: Flow, sheet: HallkeeperSheetV2, copyLine: string, eventNotGoingAhead: boolean): void {
  const { doc } = flow;
  const top = flow.y;
  drawLine(doc, TYPE.overline, oneLine(doc, TYPE.overline, `Hallkeeper sheet · ${sheet.venue.name}`, W), X, top);
  let y = drawBlock(doc, TYPE.runningTitle, sheet.config.name, X, top + 11, W);
  y = drawBlock(doc, TYPE.lede, ledeWords(sheet, true), X, y + 2, W);
  if (eventNotGoingAhead) y = drawBlock(doc, TYPE.ledeAlert, EVENT_NOT_GOING_AHEAD, X, y + 3, W);
  const another = drawnForAnotherWords(sheetGuests(sheet));
  if (another !== null) y = drawBlock(doc, TYPE.ledeAlert, another, X, y + 3, W);
  const status = statusOf(sheet, copyLine);
  y = drawBlock(doc, status.style, status.text, X, y + 4, W);
  hairline(doc, X, y + 8, X + W, INK.ruleStrong, 0.7);
  flow.y = y + 20;
}

/**
 * The seating plan: the room as large as a page lets it be, a number on every
 * chair that has words on it, and under it or overleaf what each number says.
 * It stands by itself, so that whoever lays the place cards can be handed it
 * alone. Which table or row a chair belongs to is not said: the plan shows it.
 */
export function seatingPlan(flow: Flow, sheet: HallkeeperSheetV2): void {
  const { doc } = flow, plan = sheet.floorPlan ?? null;
  if (plan === null || !hasSeatingPlan(sheet)) return;
  const entries = chairNotesOnPlan(sheet), markers = new Map(entries.map(({ note, number }) => [note, number]));
  if (flow.y > flow.top) flow.newPage();
  drawLine(doc, TYPE.overline, oneLine(doc, TYPE.overline, `Seating plan · ${sheet.space.name} · ${sheet.config.name}`, W), X, flow.y);
  // Under it stand the metre's bar and up to four lines of what it says of itself.
  const top = flow.y + 14, most = flow.bottom - top - 6 - lineHeight(doc, TYPE.small) * 4, wide = W - WALL_BAND * 2;
  const seats = seatingPlanFor(plan, { width: wide, height: most - WALL_BAND * 2 }), height = planInPoints(seats.plan, seats.scale).height + WALL_BAND * 2;
  const caption = [
    ...underSeatingPlan(entries, numbersIn(seats.plan, W, height, markers, true), seats.walls),
    namesLeftOff(planNamesLeftOff(doc, seats.plan, W, height, markers, [], true)),
  ].filter((part) => part !== null).join(" ");
  const { pointsPerMetre } = drawSheetPlan(doc, seats.plan, { x: X, y: top, width: W, height }, markers, new Set(), true, [], seats.walls);
  flow.y = top + height + 6;
  drawScaleBar(doc, pointsPerMetre, X + W, flow.y + 6);
  flow.y = Math.max(flow.y + 14, drawBlock(doc, TYPE.small, caption, X, flow.y, W - 96)) + 10;
  flow.lanes([seatsUnits(doc, entries, X, W)]);
  flow.y += 12;
}

/**
 * Page 2 (D): the setup to tick. A setup that fits whole under the brief on
 * page 1 stays there, its steps full width, Keep in view already in sight.
 * Otherwise it opens a page, so the crew can be handed the setup alone: its
 * head, the progress rail, then the steps beside a rail of what to keep in
 * view, who to call and the small plan. The planner's notes page 1 had no
 * room for come after the rail where page 1 points to them, or first, under
 * the head, when page 1 could not point. When the brief itself ran on
 * overleaf and left most of that page empty, the setup starts there instead
 * of a page later. A layout with nothing placed says so where it stands.
 */
export function setupPage(flow: Flow, sheet: HallkeeperSheetV2, copyLine: string, plannerNotes: PlannerNotesLeft = "none", eventNotGoingAhead = false): void {
  const { doc } = flow;
  const steps = sheetSetupSteps(sheet);
  if (steps.length === 0) {
    if (plannerNotes !== "none") notesFlowing(flow, briefParts(sheet));
    flow.ensure(40);
    ruleAbove(flow);
    drawLine(doc, TYPE.overline, "Setup, in order", X, flow.y);
    drawLine(doc, TYPE.bodyQuiet, "Nothing is placed in this layout yet.", X, flow.y + 14);
    flow.y += 40;
    // The plan's numbers still need their words when no line carries them.
    const loose = [...seatsListedUnits(doc, sheet, X, W), ...planNoteUnits(doc, sheet, [], sheetNoteMarkers(sheet), { left: X, right: X + W, nameX: X, nameW: W, whereX: X + W, whereW: 0 }, leftToSeating(sheet, sheetNoteMarkers(sheet)))];
    if (loose.length > 0) {
      flow.lanes([loose]);
      flow.y += 12;
    }
    return;
  }
  // Under the brief there is no chairs line, so it claims none of its chairs' notes (sheetSetupSteps).
  const whole = stepUnits(doc, sheet, sheetSetupSteps(sheet, { chairsLine: false }), X, W, true);
  if (plannerNotes === "none" && flow.pages === 1 && flow.y + railHeight(sheet, steps) + unitsHeight(whole) <= flow.bottom) {
    ruleAbove(flow);
    progressRail(flow, sheet, steps);
    flow.lanes([whole]);
    flow.y += 12;
    return;
  }
  const spilled = flow.pages > 1 && flow.y - flow.top <= flow.pageRoom * SPILL_SHARE;
  if (spilled) {
    ruleAbove(flow);
    // No head here to carry it, and this page can be handed out alone too.
    const another = drawnForAnotherWords(sheetGuests(sheet));
    for (const warning of [eventNotGoingAhead ? EVENT_NOT_GOING_AHEAD : null, another]) {
      if (warning !== null) flow.y = drawBlock(doc, TYPE.ledeAlert, warning, X, flow.y, W) + 10;
    }
  } else {
    if (flow.y > flow.top) flow.newPage();
    setupHeader(flow, sheet, copyLine, eventNotGoingAhead);
  }
  const railW = Math.round(W * RAIL_SHARE);
  const gutter = 16;
  const stepsW = W - railW - gutter;
  const railX = X + stepsW + gutter;
  const stepsLane = stepUnits(doc, sheet, steps, X, stepsW);
  if (plannerNotes === "leading") {
    // Page 1 had no room to say where the planner's notes went, so they come
    // first here, under the head; the rail then keeps with the first step.
    notesFlowing(flow, briefParts(sheet), false);
    flow.ensure(railHeight(sheet, steps) + (stepsLane[0]?.need ?? stepsLane[0]?.height ?? 0));
    ruleAbove(flow);
  }
  progressRail(flow, sheet, steps);
  // The planner's notes page 1 pointed to: across the page, before the first step.
  if (plannerNotes === "after-rail") notesFlowing(flow, briefParts(sheet));
  const railPlan = railPlanUnit(doc, sheet, railX, railW);
  flow.lanes([
    stepsLane,
    [
      ...careUnits(doc, sheet, RAIL_PANEL, railX, railW),
      ...contactUnits(doc, sheet, RAIL_PANEL, railX, railW),
      ...(railPlan === null ? [] : [railPlan]),
      panelEnd(doc, RAIL_PANEL, railX, railW),
    ],
  ]);
  flow.y += 12;
}

// ------------------------------------------------------- tight gangways ----

/**
 * The places of the plan that are under the guidance, each by its mark there:
 * how wide it is and between what, who accepted it and any word that went with
 * that. The crew reads it before they sign that the room is set. The marks
 * are on the brief's plan: the small one beside the setup has no room for
 * them, so from a later page the list says on which one they are, wherever
 * what stands above that plan has put it. Nothing where there is none, and
 * nothing where no list came with the layout.
 */
export function tightGangways(flow: Flow, sheet: HallkeeperSheetV2): void {
  const { doc } = flow;
  const review = sheet.gangwayReview ?? null;
  const gangways = sheetGangways(review, sheet.venue.timezone, sheet.approval !== null);
  if (review === null || gangways.length === 0) return;
  const lines = gangways.map(({ marks, title, width, standing, note }) => ({ place: `${marks} · ${title}: ${width}`, answer: note === null ? standing : `${standing} ${note}` }));
  /** A place and what was decided on it are read together: never on two pages. */
  const heightOf = (line: (typeof lines)[number] | undefined): number => (line === undefined ? 0 : blockHeight(doc, TYPE.strong, line.place, W) + blockHeight(doc, TYPE.body, line.answer, W));
  flow.ensure(4 + 13 + heightOf(lines[0]));
  flow.y += 4;
  drawLine(doc, TYPE.overline, "Tight gangways", X, flow.y);
  flow.y += 13;
  for (const line of lines) {
    flow.ensure(heightOf(line));
    flow.paragraph(TYPE.strong, line.place, X, W);
    flow.paragraph(TYPE.body, line.answer, X, W);
    flow.y += CARE_GAP;
  }
  const thePlan = (): string => (flow.planPage === null || flow.planPage === flow.pages ? "The plan" : `The plan on page ${String(flow.planPage)}`);
  const under = (): string => gangwaysUnderWords(review, (sheet.floorPlan ?? null) === null ? null : thePlan());
  flow.ensure(blockHeight(doc, TYPE.bodyQuiet, under(), W));
  flow.paragraph(TYPE.bodyQuiet, under(), X, W);
  flow.y += 8;
}

// ------------------------------------------------------------- sign off ----

const FIRE_LINE = "Fire exits must remain unobstructed at all times. Maximum occupancy must be observed per venue licence. Report any safety concerns to the duty manager immediately.";

export function signOff(flow: Flow): void {
  const { doc } = flow;
  flow.ensure(64);
  flow.y += 4;
  drawLine(doc, TYPE.overline, "Sign off", X, flow.y);
  const line = flow.y + 28;
  const half = (W - 28) / 2;
  const rule = (label: string, from: number, to: number): void => {
    drawLine(doc, TYPE.label, label, from, line - 9);
    hairline(doc, from + textWidth(doc, TYPE.label, label) + 6, line, to, INK.edge, 0.6);
  };
  for (const [label, x] of [["Room set by", X], ["Checked by", X + half + 28]] as const) {
    rule(label, x, x + half * 0.7);
    rule("at", x + half * 0.74, x + half);
  }
  flow.y = drawBlock(doc, TYPE.small, FIRE_LINE, X, line + 10, W) + 18;
}

// --------------------------------------------------------- Martyn's Law ----

const NOTHING_RECORDED = "Nothing recorded for this event: responsible person, lead on duty, team briefing, door supervision and the four procedures are not set.";
const MARTYNS_LABEL_W = 92;
const MARTYNS_VALUE: TextStyle = { face: "Inter-SemiBold", size: 8.4, color: INK.primary, lineGap: 1 };
const MARTYNS_UNSET: TextStyle = { face: "Inter-Regular", size: 8.4, color: INK.quiet, lineGap: 1 };
const MARTYNS_NOTE: TextStyle = { ...TYPE.note, size: 8.2 };

/** The prompts, by the largest number on the sheet: how many the room may hold is not what it is set for alone. */
const premisesOf = (sheet: HallkeeperSheetV2): ReturnType<typeof buildProtectedPremisesSummary> =>
  buildProtectedPremisesSummary(sheet.instructions?.protectedPremises, { guests: { numbers: sheet.eventNumbers, layout: sheet.config.guestCount }, timeZone: sheet.venue.timezone });

/** Lays the block out from `y`, drawing only when asked; returns its bottom. */
function martynsLayout(doc: Doc, sheet: HallkeeperSheetV2, y: number, draw: boolean): number {
  const summary = premisesOf(sheet);
  const all = [...summary.people, ...summary.arrangements, ...summary.procedures];
  const line = (style: TextStyle, text: string, x: number, at: number, width: number): number =>
    draw ? drawBlock(doc, style, text, x, at, width) : at + blockHeight(doc, style, text, width);
  if (draw) drawLine(doc, TYPE.overline, `${summary.heading} · prompts only`, X, y);
  let cursor = y + 13;
  if (!all.some((item) => item.entered || item.note !== null)) {
    cursor = line(TYPE.bodyDim, NOTHING_RECORDED, X, cursor, W);
  } else {
    cursor = line(TYPE.bodyDim, summary.intro, X, cursor, W) + 4;
    const columnW = (W - 18) / 2;
    const entry = (item: ProtectedPremisesLine, x: number, at: number): number => {
      if (draw) drawBlock(doc, { ...TYPE.label, size: 7.8 }, item.label, x, at + 0.6, MARTYNS_LABEL_W - 6);
      let bottom = line(item.entered ? MARTYNS_VALUE : MARTYNS_UNSET, item.value, x + MARTYNS_LABEL_W, at, columnW - MARTYNS_LABEL_W);
      if (item.note !== null) bottom = line(MARTYNS_NOTE, item.note, x + MARTYNS_LABEL_W, bottom + 0.5, columnW - MARTYNS_LABEL_W);
      return bottom + 3;
    };
    const rightX = X + columnW + 18;
    if (draw) drawLine(doc, { ...TYPE.overline, size: 6.2 }, "Staff briefed on", rightX + MARTYNS_LABEL_W, cursor);
    cursor += 11;
    let left = cursor;
    for (const item of [...summary.people, ...summary.arrangements.filter((item) => item.key !== "notes")]) left = entry(item, X, left);
    let right = cursor;
    for (const item of summary.procedures) right = entry(item, rightX, right);
    cursor = Math.max(left, right);
    const notes = summary.arrangements.find((item) => item.key === "notes");
    if (notes !== undefined) cursor = entry(notes, X, cursor);
  }
  return line(TYPE.small, [summary.guestLine, ...summary.context].join(" "), X, cursor + 4, W);
}

export function martynsLaw(flow: Flow, sheet: HallkeeperSheetV2): void {
  const { doc } = flow;
  const height = martynsLayout(doc, sheet, 0, false) + 8;
  if (height > flow.pageRoom) { martynsFlowing(flow, sheet); return; }
  flow.ensure(height);
  ruleAbove(flow);
  flow.y = martynsLayout(doc, sheet, flow.y, true) + 10;
}

/**
 * Martyn's Law when what was entered runs longer than a page: one column,
 * label beside value, every value and note free to cross pages line by line.
 */
function martynsFlowing(flow: Flow, sheet: HallkeeperSheetV2): void {
  const { doc } = flow;
  const summary = premisesOf(sheet);
  const valueX = X + MARTYNS_LABEL_W;
  const valueW = W - MARTYNS_LABEL_W;
  flow.ensure(13 + lineHeight(doc, TYPE.bodyDim) * 2);
  ruleAbove(flow);
  drawLine(doc, TYPE.overline, `${summary.heading} · prompts only`, X, flow.y);
  flow.y += 13;
  flow.paragraph(TYPE.bodyDim, summary.intro, X, W);
  flow.y += 4;
  const entry = (item: ProtectedPremisesLine): void => {
    const style = item.entered ? MARTYNS_VALUE : MARTYNS_UNSET;
    flow.ensure(lineHeight(doc, style) * 2);
    drawBlock(doc, { ...TYPE.label, size: 7.8 }, item.label, X, flow.y + 0.6, MARTYNS_LABEL_W - 6);
    flow.paragraph(style, item.value, valueX, valueW);
    if (item.note !== null) { flow.y += 0.5; flow.paragraph(MARTYNS_NOTE, item.note, valueX, valueW); }
    flow.y += 3;
  };
  for (const item of [...summary.people, ...summary.arrangements.filter((item) => item.key !== "notes")]) entry(item);
  flow.ensure(11 + lineHeight(doc, MARTYNS_VALUE) * 2);
  flow.y += 4;
  drawLine(doc, { ...TYPE.overline, size: 6.2 }, "Staff briefed on", valueX, flow.y);
  flow.y += 11;
  for (const item of summary.procedures) entry(item);
  const notes = summary.arrangements.find((item) => item.key === "notes");
  if (notes !== undefined) { flow.y += 4; entry(notes); }
  flow.y += 4;
  flow.paragraph(TYPE.small, [summary.guestLine, ...summary.context].join(" "), X, W);
  flow.y += 10;
}

// ------------------------------------------------------------- footers ----

/**
 * Every page of the sheet, from `firstPage` (its own first page when it was
 * drawn after other pages) to the document's last: which event and room,
 * which copy, which page of the sheet.
 */
export function footers(doc: Doc, sheet: HallkeeperSheetV2, copyLine: string, firstPage: number = doc.bufferedPageRange().start): void {
  const range = doc.bufferedPageRange();
  const last = range.start + range.count - 1;
  const total = last - firstPage + 1;
  const when = sheet.timing === null ? "" : ` · ${paperDay(sheet.timing.eventStart, sheet.venue.timezone, sheet.generatedAt)}`;
  for (let index = firstPage; index <= last; index++) {
    doc.switchToPage(index);
    const y = PAGE.footerTop;
    hairline(doc, X, y - 7, X + W, INK.rule, 0.5);
    const page = `Page ${String(index - firstPage + 1)} of ${String(total)}`;
    const pageW = textWidth(doc, TYPE.footerStrong, page);
    drawLine(doc, TYPE.footerStrong, page, X + W - pageW, y);
    const copyW = textWidth(doc, TYPE.footerStrong, copyLine);
    drawLine(doc, TYPE.footerStrong, copyLine, X + W - pageW - 14 - copyW, y);
    drawLine(doc, TYPE.footer, oneLine(doc, TYPE.footer, `${sheet.config.name} · ${sheet.space.name}${when}`, W - pageW - copyW - 40), X, y);
  }
}
