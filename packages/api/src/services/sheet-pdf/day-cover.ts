import { setImmediate } from "node:timers/promises";
import { WORKSPACE_COLOURS, formatPaperWallClock, paperDay, venueWallClock } from "@omnitwin/types";
import {
  DRAFT_SHEET,
  GUESTS_NOT_SET,
  NO_DOOR_TIMES,
  NO_LAYOUT,
  WEEKDAY_REACH,
  beganEarlier,
  boardOf,
  callGapsOf,
  callLinesOf,
  cardsOf,
  careGapsOf,
  careLinesOf,
  countLine,
  dayCounts,
  doorBarsOf,
  milestonesOf,
  onDutyGapsOf,
  onDutyLinesOf,
  type Board,
  type BoardBlock,
  type BoardRow,
  type DayCard,
  type DayCardLine,
  type DayCareLine,
  type DayGap,
  type DayPersonLine,
  type DoorBar,
  type HallkeeperDay,
  type Milestone,
} from "../hallkeeper-day-facts.js";
import {
  BRICK_PANEL,
  PANEL_PAD,
  captionLines,
  captionStyle,
  clock,
  numeralStyle,
  oneLine,
  panelEnd,
  panelHeading,
  panelText,
  panelUnit,
  type Fact,
} from "./blocks.js";
import { Flow, type Unit } from "./flow.js";
import {
  INK, PAGE, TYPE,
  balancedLines, drawBlock, drawLine, hairline, inkBox, lineHeight, textWidth, upright, wrapLines,
  type Doc, type TextStyle,
} from "./style.js";

// ---------------------------------------------------------------------------
// The day's cover (T-696 F): one page a hallkeeper reads before the day's
// sheets, drawn with the sheet's own kit. The day's name and counts; a board
// of rooms against the hours, with when each room must be ready, when its
// setup starts and when each door is open; a card for each event, or on a busy
// day a numbered row each, its number on the board; what to keep in view all
// day; and who to call. Every mark says what it means in words, or is named
// beside the hours on a busy day, so a mono laser print loses nothing. The words are the day's facts
// (hallkeeper-day-facts.ts), drawn as they are.
// ---------------------------------------------------------------------------

const X = PAGE.margin;
const W = PAGE.contentWidth;

/** The cover's own faces, on the kit's tokens (style.ts stays the sheet's). */
const COVER = {
  kicker: { face: "Inter-SemiBold", size: 8.4, color: INK.secondary, tracking: 1.6, upper: true },
  printed: { face: "Inter-Regular", size: 8, color: INK.quiet, tnum: true },
  date: { face: "Newsreader-Regular", size: 34, color: INK.primary },
  count: { face: "Inter-Regular", size: 12, color: INK.secondary, lineGap: 1 },
  room: { face: "Newsreader-Regular", size: 10.5, color: INK.primary },
  hour: { face: "Inter-Regular", size: 7, color: INK.quiet, tnum: true },
  bar: { face: "Newsreader-Regular", size: 8.6, color: INK.primary },
  barNumber: { face: "Inter-SemiBold", size: 8.6, color: INK.primary, tnum: true },
  note: { face: "Inter-Regular", size: 6.8, color: INK.quiet },
  noteName: { face: "Inter-Regular", size: 6.8, color: INK.primary },
  noteAlert: { face: "Inter-Regular", size: 6.8, color: INK.alert },
  ready: { face: "Inter-SemiBold", size: 6.8, color: INK.accent, tnum: true },
  door: { face: "Inter-Regular", size: 7, color: INK.secondary, tnum: true },
  doorsNone: { face: "Inter-Regular", size: 7, color: INK.quiet },
  cardTitle: { face: "Newsreader-Regular", size: 15, color: INK.primary },
  layout: { face: "Inter-Regular", size: 8, color: INK.secondary, lineGap: 0.8 },
  setup: { face: "Inter-Medium", size: 8.4, color: INK.secondary, lineGap: 1 },
  setupAlert: { face: "Inter-Medium", size: 8.4, color: INK.alert, lineGap: 1 },
  approved: { face: "Inter-Medium", size: 8.4, color: INK.forest, lineGap: 1 },
  /** What stops a room being set, under its event's name. */
  stop: { face: "Inter-SemiBold", size: 8.4, color: INK.alert, lineGap: 1 },
  prefix: { face: "Inter-Medium", size: 7.6, color: INK.quiet, lineGap: 0.5 },
  person: { face: "Inter-Regular", size: 9.6, color: INK.primary, lineGap: 1 },
  access: { ...TYPE.careWords, color: INK.primary },
  storeCount: { face: "Inter-Medium", size: 8, color: INK.primary, tnum: true, lineGap: 1.6 },
  storeItem: { face: "Inter-Regular", size: 8, color: INK.secondary, lineGap: 1.6 },
  gap: { face: "Inter-Regular", size: 8.4, color: INK.quiet, lineGap: 1 },
  gapAlert: { face: "Inter-Medium", size: 8.4, color: INK.alert, lineGap: 1 },
  // A busy day's events, one row each.
  rowNumber: { face: "Inter-SemiBold", size: 8.4, color: INK.primary, tnum: true },
  rowMore: { face: "Inter-Medium", size: 8.4, color: INK.secondary },
  rowRoom: { face: "Inter-Regular", size: 8.4, color: INK.secondary },
  rowStanding: { face: "Inter-Medium", size: 8.4, color: INK.secondary },
  rowTitle: { face: "Newsreader-Regular", size: 10.5, color: INK.primary },
  rowReady: { face: "Inter-SemiBold", size: 8.4, color: INK.accent, tnum: true },
  rowReadyAlert: { face: "Inter-SemiBold", size: 8.4, color: INK.alert, tnum: true },
  rowIn: { face: "Inter-Regular", size: 8.4, color: INK.primary, tnum: true },
  rowGuests: { face: "Inter-Regular", size: 8.4, color: INK.secondary, tnum: true },
  rowGuestsUnset: { face: "Inter-Regular", size: 8.4, color: INK.quiet },
  rowAlert: { face: "Inter-Medium", size: 8.4, color: INK.alert },
} as const satisfies Record<string, TextStyle>;

/** Space between the cover's sections. */
const SECTION_GAP = 18;

/**
 * Taken between two pieces of the drawing: it lets the server answer others,
 * and may throw to stop there. A busy day's cover is about a second's work,
 * too long to hold every other request.
 */
export type CoverPause = () => Promise<unknown>;

async function drawLanes(flow: Flow, pause: CoverPause, lanes: readonly (readonly Unit[])[], rule?: (top: number, bottom: number) => void, overleaf?: readonly Unit[]): Promise<void> {
  const units = flow.lanesByUnit(lanes, rule, overleaf);
  while (units.next().done !== true) await pause();
}

/** A list's heading where it runs on to another page. */
const continued = (heading: string): string => `${heading}, continued`;

/** Each item's own layout in turn, with a pause after each. */
async function eachInTurn<T, R>(items: readonly T[], pause: CoverPause, read: (item: T) => R): Promise<R[]> {
  const out: R[] = [];
  for (const item of items) {
    out.push(read(item));
    await pause();
  }
  return out;
}

// ----------------------------------------------------------------- words ----

/** The day's first instant on the venue's clock, which names its date. */
const dayStart = (day: HallkeeperDay): string => new Date(day.window.startMs).toISOString();

/** The day the cover is for, with its year when it is printed in another (paperDay). */
const coverDay = (day: HallkeeperDay, form: "short" | "long"): string => paperDay(dayStart(day), day.venue.timeZone, day.printedAt, form);

/** "Printed 24 Oct 07:42", on the venue's clock; null for an unreadable minute. */
function printedWords(day: HallkeeperDay): string | null {
  const wall = venueWallClock(day.printedAt, day.venue.timeZone);
  const words = wall === null ? null : formatPaperWallClock(wall);
  return words === null ? null : `Printed ${words}`;
}

/** Where a style's capitals ink against its line's top: their top and the baseline. */
function capBand(doc: Doc, style: TextStyle): { readonly top: number; readonly baseline: number } {
  const box = inkBox(doc, style, "H");
  return box === null ? { top: style.size * 0.25, baseline: style.size * 0.95 } : { top: box.top, baseline: box.bottom };
}

/** The y to draw a line at so its capitals stand centred in [top, top + height]. */
function centredIn(doc: Doc, style: TextStyle, top: number, height: number): number {
  const band = capBand(doc, style);
  return top + (height - (band.baseline - band.top)) / 2 - band.top;
}

/** A white ground under words on the board, so no hour line runs through them; never below `floor`. */
function ground(doc: Doc, style: TextStyle, x: number, y: number, width: number, floor = Number.POSITIVE_INFINITY): void {
  const band = capBand(doc, style);
  const top = y + band.top - 1;
  const bottom = Math.min(floor, y + band.baseline + style.size * 0.24 + 0.5);
  if (bottom > top) doc.save().rect(x - 1, top, width + 2, bottom - top).fill("#ffffff").restore();
}

/** The narrowest a title may be cut to: shorter, and it no longer names anything. */
const MIN_TITLE = 24;

/** The first line of `text` in `width`, an ellipsis where it is cut, and never a cut that ends on a separator. */
function cut(doc: Doc, style: TextStyle, text: string, width: number): string {
  const line = oneLine(doc, style, text, width);
  const separator = /\s*·…$/u.exec(line);
  return separator === null ? line : `${line.slice(0, separator.index)}…`;
}

/** The no-break space that keeps what belongs together on one line ("6 × 6ft", "20 h 44 min", "Sat 24 Oct"). */
const TIE = "\u00A0";

/** A count with its unit, a duration's parts, and a day's date, each kept on one line. */
const TIED = [/\d+ (?:h|min)\b/gu, /\bh \d/gu, /\b[A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2,3}(?: \d{4})?\b/gu] as const;

function tied(text: string): string {
  let out = text;
  for (const pattern of TIED) {
    let joined = "";
    let last = 0;
    for (const match of out.matchAll(pattern)) {
      joined += `${out.slice(last, match.index)}${match[0].split(" ").join(TIE)}`;
      last = match.index + match[0].length;
    }
    out = `${joined}${out.slice(last)}`;
  }
  return out;
}

/**
 * A board label in `width`: whole when it fits; else its title cut with an
 * ellipsis, its leading words (a hold's standing, the kind word, "From <day>",
 * the unavailable words) and its guest count kept, when those and 24 pt of
 * title fit; else null. A house block or viewing whose title holds its kind
 * ("House block · deep clean") has no lead to keep, so its title is never cut:
 * a cut could leave only "House…", and its colour would speak alone.
 */
function cutLabel(doc: Doc, style: TextStyle, block: BoardBlock, width: number): string | null {
  if (textWidth(doc, style, block.label) <= width) return block.label;
  const { lead, title, tail } = block.labelParts;
  if (lead === null && (block.tone === "house" || block.tone === "viewing")) return null;
  const head = lead === null ? "" : `${lead} · `;
  const end = tail === null ? "" : ` · ${tail}`;
  for (let room = width - textWidth(doc, style, head) - textWidth(doc, style, end); room >= MIN_TITLE; room -= 1) {
    const label = `${head}${cut(doc, style, title, room)}${end}`;
    if (textWidth(doc, style, label) <= width) return label;
  }
  return null;
}

// ---------------------------------------------------------------- header ----

function header(flow: Flow, day: HallkeeperDay): void {
  const { doc } = flow;
  const top = flow.y;
  const printed = printedWords(day);
  const printedW = printed === null ? 0 : textWidth(doc, COVER.printed, printed);
  drawLine(doc, COVER.kicker, cut(doc, COVER.kicker, `The day at ${day.venue.name}`, W - printedW - 16), X, top);
  if (printed !== null) {
    // On the kicker's baseline.
    const shift = capBand(doc, COVER.kicker).baseline - capBand(doc, COVER.printed).baseline;
    drawLine(doc, COVER.printed, printed, X, top + shift, { width: W, to: "right" });
  }
  // 10 pt of paper between the kicker's baseline and the date's tallest letter.
  const date = coverDay(day, "long");
  const dateInk = inkBox(doc, COVER.date, date)?.top ?? capBand(doc, COVER.date).top;
  let y = drawBlock(doc, COVER.date, date, X, top + capBand(doc, COVER.kicker).baseline + 10 - dateInk, W);
  y = drawBlock(doc, COVER.count, countLine(dayCounts(day)), X, y + 2, W);
  hairline(doc, X, y + 10, X + W, INK.ruleStrong, 0.7);
  flow.y = y + 24;
}

// ----------------------------------------------------------------- board ----

/** The rooms' column, then the plot, inset so its first and last hour labels stay on the page. */
const LABEL_W = 92;
const PLOT_INSET = 6;
/** Where the board's hours run, right of the rooms' column. */
export const BOARD_PLOT = { left: X + LABEL_W + PLOT_INSET, right: X + W - PLOT_INSET } as const;

const HOURS_H = 14;
/** The hatch's sample beside the hours. */
const KEY_W = 14;
/** A lane: the ready label above its bar, the 18 pt bar, the note line under it. */
const LANE = 30;
const LANE_GAP = 4;
const BAR_TOP = 7;
const BAR_H = 18;
const ROW_PAD_TOP = 3;
const ROW_PAD_BOTTOM = 6;
/** Words inside a bar keep this far from its ends. */
const BAR_PAD = 4;
/** A note line keeps this far from the next bar and from the next note in its lane, so two notes never read as one line. */
const NOTE_GAP = 10;
const READY_GAP = 2.5;
const HATCH_STEP = 3.5;
const DOOR_BAR_H = 11;
const DOOR_LINE = 14;
const DOOR_PAD = 3;
const DOORS_PAD_TOP = 5;
const DOORS_PAD_BOTTOM = 5;
const MILESTONE_TICK = 4;
const MILESTONE_LINE = 13;
/** Space kept between two things packed on one line. */
const PACK_GAP = 5;

function xAt(board: Board, ms: number): number {
  const { startMs, endMs } = board.range;
  const clamped = Math.min(endMs, Math.max(startMs, ms));
  return BOARD_PLOT.left + ((clamped - startMs) / Math.max(1, endMs - startMs)) * (BOARD_PLOT.right - BOARD_PLOT.left);
}

/** A room's name in the rooms' column: two lines at most, the second cut with an ellipsis. */
function roomLines(doc: Doc, name: string): readonly string[] {
  const width = LABEL_W - 6;
  const lines = wrapLines(doc, COVER.room, name, width);
  if (lines.length <= 2) return lines;
  return [lines[0] ?? "", cut(doc, COVER.room, lines.slice(1).join(" "), width)];
}

function drawRoomLabel(doc: Doc, name: string, barTop: number, barHeight: number): void {
  const lines = roomLines(doc, name);
  const step = lineHeight(doc, COVER.room);
  const first = centredIn(doc, COVER.room, barTop, barHeight) - ((lines.length - 1) * step) / 2;
  for (const [index, line] of lines.entries()) drawLine(doc, COVER.room, line, X, first + index * step);
}

/** One block's place in its lane: its bar, and the part of its band left in view. */
interface Placed {
  readonly block: BoardBlock;
  readonly left: number;
  readonly right: number;
  readonly band: { readonly left: number; readonly right: number } | null;
}

function placeLane(board: Board, blocks: readonly BoardBlock[]): Placed[] {
  const sorted = [...blocks].sort((a, b) => a.startMs - b.startMs);
  let previousRight = BOARD_PLOT.left;
  return sorted.map((block) => {
    const left = xAt(board, block.barFromMs);
    const right = Math.max(left + 1.5, xAt(board, block.endMs));
    let band: Placed["band"] = null;
    if (block.settingUp !== null) {
      // The band runs to Ready by; a bar drawn over it (Ready by after guests come in) hides the rest.
      const from = Math.max(previousRight, xAt(board, block.settingUp.fromMs));
      const to = Math.min(xAt(board, block.settingUp.toMs), from < left ? left : Number.POSITIVE_INFINITY);
      band = to - from > 0.5 ? { left: from, right: to } : null;
    }
    previousRight = right;
    return { block, left, right, band };
  });
}

function hatch(doc: Doc, left: number, top: number, width: number, height: number): void {
  doc.save();
  doc.rect(left, top, width, height).clip();
  doc.lineWidth(0.5).strokeColor(INK.ruleStrong);
  for (let x = left - height; x < left + width; x += HATCH_STEP) doc.moveTo(x, top + height).lineTo(x + height, top);
  doc.stroke();
  doc.restore();
}

/** A bar's fill and outline by its tone; the words on it say the same. */
function drawBar(doc: Doc, tone: BoardBlock["tone"], left: number, top: number, width: number): void {
  const fill = tone === "event" || tone === "hold" ? WORKSPACE_COLOURS["copper-wash"] : tone === "house" ? INK.stageFill : INK.panel;
  doc.save().rect(left, top, width, BAR_H).fill(fill).restore();
  const edge = (color: string, weight: number, dash: { readonly length: number; readonly space: number } | null): void => {
    doc.save().lineWidth(weight).strokeColor(color);
    if (dash !== null) doc.lineCap("round").dash(dash.length, { space: dash.space });
    doc.rect(left + weight / 2, top + weight / 2, Math.max(0.1, width - weight), BAR_H - weight).stroke();
    doc.restore();
  };
  if (tone === "hold") edge(INK.edge, 0.6, { length: 2.2, space: 1.6 });
  else if (tone === "viewing") edge(INK.edge, 0.8, { length: 0.01, space: 1.6 });
  else if (tone === "continuing") edge(INK.rule, 0.6, null);
}

interface Run { readonly text: string; readonly style: TextStyle }

/** Neighbouring pieces in one style as one run. */
function mergeRuns(pieces: readonly Run[]): Run[] {
  const runs: Run[] = [];
  for (const piece of pieces) {
    const last = runs.at(-1);
    if (last !== undefined && last.style === piece.style) runs[runs.length - 1] = { text: `${last.text}${piece.text}`, style: last.style };
    else runs.push(piece);
  }
  return runs;
}

const runsWidth = (doc: Doc, runs: readonly Run[]): number => runs.reduce((sum, run) => sum + textWidth(doc, run.style, run.text), 0);

/** Pieces joined by " · ", each separator in the colour of the words before it, neighbours in one style one run. */
function joined(pieces: readonly Run[]): Run[] {
  const out: Run[] = [];
  for (const piece of pieces) {
    const last = out.at(-1);
    if (last !== undefined) out.push({ text: " · ", style: last.style });
    out.push(piece);
  }
  return mergeRuns(out);
}

/**
 * What a block's note line says: its name (its label, or on a busy day its
 * number) when that is not on its bar, its band's words when they are not in
 * the band, and its notes. `cut` marks a name that is on the bar, but not whole.
 */
interface NoteParts { readonly block: BoardBlock; readonly name: string | null; readonly cut: boolean; readonly band: string | null; readonly notes: readonly BoardBlock["notes"][number][] }

/**
 * A note line's runs in `width`, widest first, or null when even its least
 * does not fit. The notes always print whole, so an alert never gives way to
 * a title; the band's words print whole or as "Setting up", never cut; room
 * for both is set aside before the label, whose title alone is cut, by the
 * bars' rule.
 */
function noteRuns(doc: Doc, parts: NoteParts, width: number): Run[] | null {
  const { block, name } = parts;
  const notes = parts.notes.map((note) => ({ text: note.text, style: note.tone === "alert" ? COVER.noteAlert : COVER.note }));
  const bands = parts.band === null ? [null] : [parts.band, "Setting up"];
  const rest = (band: string | null): Run[] => [...(band === null ? [] : [{ text: band, style: COVER.note }]), ...notes];
  for (const band of bands) {
    const runs = joined(name === null ? rest(band) : [{ text: name, style: COVER.noteName }, ...rest(band)]);
    if (runsWidth(doc, runs) <= width) return runs;
  }
  if (name !== block.label) return null;
  const separator = textWidth(doc, COVER.note, " · ");
  for (const band of bands) {
    const after = rest(band);
    const afterW = after.length === 0 ? 0 : runsWidth(doc, joined(after)) + separator;
    for (let room = width - afterW; room >= MIN_TITLE; room -= 1) {
      const label = cutLabel(doc, COVER.note, block, room);
      if (label === null) break;
      const runs = joined([{ text: label, style: COVER.noteName }, ...after]);
      if (runsWidth(doc, runs) <= width) return runs;
    }
  }
  return null;
}

/** Runs on one line from `x`, on a white ground. */
function drawRuns(doc: Doc, runs: readonly Run[], x: number, y: number): void {
  const [first] = runs;
  if (first === undefined) return;
  ground(doc, first.style, x, y, runsWidth(doc, runs));
  let left = x;
  for (const run of runs) {
    drawLine(doc, run.style, run.text, left, y);
    left += textWidth(doc, run.style, run.text);
  }
}

/** A note line's words where they stand: line 0 under the bars, later lines for words too long for their gap. */
interface NoteAt { readonly runs: readonly Run[]; readonly x: number; readonly line: number }

/** A lane laid out before it is drawn, so its row knows its height. */
interface LaneLayout {
  readonly placed: readonly Placed[];
  readonly onBar: ReadonlyMap<BoardBlock, { readonly text: string; readonly x: number; readonly style: TextStyle }>;
  readonly inBand: ReadonlyMap<BoardBlock, string>;
  readonly notes: readonly NoteAt[];
  /** Note lines under the first, each a line of words of its own. */
  readonly extraLines: number;
}

/** A further note line's step. */
const NOTE_LINE = 8.5;

const laneHeight = (lane: LaneLayout): number => LANE + lane.extraLines * NOTE_LINE;

/** On a busy day, each event's number in the list under the board, by its booking; null when each event has a card. */
type Numbers = ReadonlyMap<string, number> | null;

/** Notes an event's own row says beside its number. */
const SAID_IN_ITS_ROW: ReadonlySet<string> = new Set([NO_LAYOUT, GUESTS_NOT_SET, DRAFT_SHEET]);

/**
 * One lane's words: each bar's label on it, else on the note line; each
 * band's words in it, else on the note line. A name the bar would cut goes
 * whole to the note line when it fits there. On a busy day an event's bar
 * holds its number alone, and its row in the list says the rest. A note stands in the gap before
 * the next bar and never draws past it; when that gap is too narrow even for
 * its least words, it takes a line of its own under the note line, whole,
 * starting under its bar.
 */
function layoutLane(doc: Doc, board: Board, blocks: readonly BoardBlock[], numbers: Numbers): LaneLayout {
  const placed = placeLane(board, blocks);
  const onBar = new Map<BoardBlock, { readonly text: string; readonly x: number; readonly style: TextStyle }>();
  const inBand = new Map<BoardBlock, string>();
  const parts: NoteParts[] = [];
  for (const { block, left, right, band } of placed) {
    // Words on the bar start after a Ready tick that stands inside it.
    const tick = block.ready === null ? null : xAt(board, block.ready.atMs);
    const from = tick !== null && tick > left + 1 && tick < right - 1 ? Math.max(left + BAR_PAD, tick + 3) : left + BAR_PAD;
    const number = numbers?.get(block.bookingId);
    if (number !== undefined) {
      const text = String(number);
      const width = textWidth(doc, COVER.barNumber, text);
      const spare = right - left - width;
      const x = Math.min(from, left + spare / 2);
      if (spare >= 1) onBar.set(block, { text, x, style: COVER.barNumber });
      const notes = block.notes.filter((note) => !SAID_IN_ITS_ROW.has(note.text));
      parts.push({ block, name: spare >= 1 ? null : text, cut: false, band: null, notes: block.tone === "hold" ? [{ text: "Provisional", tone: "quiet" }, ...notes] : notes });
      continue;
    }
    const label = cutLabel(doc, COVER.bar, block, right - BAR_PAD - from);
    if (label !== null) onBar.set(block, { text: label, x: from, style: COVER.bar });
    let bandWords: string | null = null;
    if (block.settingUp !== null) {
      const inner = band === null ? 0 : band.right - band.left - BAR_PAD * 2;
      const words = [block.settingUp.label, "Setting up"].find((candidate) => textWidth(doc, COVER.bar, candidate) <= inner);
      if (band !== null && words !== undefined) inBand.set(block, words);
      else bandWords = block.settingUp.label;
    }
    parts.push({ block, name: label === null ? block.label : null, cut: label !== null && label !== block.label, band: bandWords, notes: block.notes });
  }

  const notes: NoteAt[] = [];
  const own: { readonly part: NoteParts; readonly left: number }[] = [];
  let noteEnd = Number.NEGATIVE_INFINITY;
  for (const [index, { block, left }] of placed.entries()) {
    let part = parts[index];
    if (part === undefined || (part.name === null && !part.cut && part.band === null && part.notes.length === 0)) continue;
    const next = placed[index + 1];
    const limit = next === undefined ? BOARD_PLOT.right : next.left - NOTE_GAP;
    const previous = placed[index - 1];
    const floor = Math.max(previous === undefined ? BOARD_PLOT.left : previous.right + NOTE_GAP, noteEnd + NOTE_GAP);
    if (part.cut) {
      const named: NoteParts = { ...part, name: block.label };
      if (noteRuns(doc, named, limit - floor)?.[0]?.text.startsWith(block.label) === true) { onBar.delete(block); part = named; }
      else if (part.band === null && part.notes.length === 0) continue;
    }
    const least = noteRuns(doc, part, limit - floor);
    // With the events' own names off a busy board, there is room to say the few that stay whole.
    if (least === null || (numbers !== null && part.name !== null && least[0]?.text.startsWith(part.name) !== true)) { own.push({ part, left }); continue; }
    // Under its own bar when there is room; else it may start in the free gap before the bar.
    const wholeW = runsWidth(doc, noteRuns(doc, part, Number.POSITIVE_INFINITY) ?? least);
    let start = Math.max(floor, Math.min(Math.max(left, floor), limit - wholeW));
    let runs = noteRuns(doc, part, limit - start);
    if (runs === null) {
      start = Math.max(floor, Math.min(Math.max(left, floor), limit - runsWidth(doc, least)));
      runs = noteRuns(doc, part, limit - start);
    }
    if (runs === null) { start = floor; runs = least; }
    notes.push({ runs, x: start, line: 0 });
    noteEnd = start + runsWidth(doc, runs);
  }

  // Words too long for their gap: lines of their own, each in the first line where it meets nothing.
  const ends: number[] = [];
  // Between numbered bars nothing else is named, so there the note line itself will do when it is free.
  const free = (start: number, end: number): boolean => numbers !== null && notes.every((note) =>
    note.line !== 0 || note.x - NOTE_GAP >= end || note.x + runsWidth(doc, note.runs) + NOTE_GAP <= start);
  const plotW = BOARD_PLOT.right - BOARD_PLOT.left;
  for (const { part, left } of own) {
    const runs = noteRuns(doc, part, plotW) ?? [{ text: cut(doc, COVER.note, part.name ?? part.block.label, plotW), style: COVER.note }];
    const width = runsWidth(doc, runs);
    const start = Math.max(BOARD_PLOT.left, Math.min(left, BOARD_PLOT.right - width));
    if (free(start, start + width)) { notes.push({ runs, x: start, line: 0 }); continue; }
    let line = ends.findIndex((end) => end + NOTE_GAP <= start);
    if (line < 0) { line = ends.length; ends.push(start + width); } else ends[line] = start + width;
    notes.push({ runs, x: start, line: line + 1 });
  }
  return { placed, onBar, inBand, notes, extraLines: ends.length };
}

/**
 * One lane: each band hatched, each bar filled by its tone, the words laid
 * out for it (layoutLane), and each Ready tick with its words above it.
 */
function drawLane(doc: Doc, board: Board, lane: LaneLayout, laneTop: number): void {
  const barTop = laneTop + BAR_TOP;
  const barBottom = barTop + BAR_H;
  const { placed } = lane;
  for (const { band } of placed) if (band !== null) hatch(doc, band.left, barTop, band.right - band.left, BAR_H);
  for (const { block, left, right } of placed) drawBar(doc, block.tone, left, barTop, right - left);
  const barY = centredIn(doc, COVER.bar, barTop, BAR_H);
  for (const { text, x, style } of lane.onBar.values()) drawLine(doc, style, text, x, style === COVER.bar ? barY : centredIn(doc, style, barTop, BAR_H));
  const barText = capBand(doc, COVER.bar);
  for (const { block, band } of placed) {
    const words = lane.inBand.get(block);
    if (band === null || words === undefined) continue;
    // A white ground under the words, so the hatch never runs through them.
    doc.save().rect(band.left + BAR_PAD - 1.5, barY + barText.top - 2, textWidth(doc, COVER.bar, words) + 3, barText.baseline - barText.top + 4).fill("#ffffff").restore();
    drawLine(doc, COVER.bar, words, band.left + BAR_PAD, barY);
  }

  // Ready ticks, each with its words above, never over another's; the ticks last, so no ground covers one.
  let readyEnd = Number.NEGATIVE_INFINITY;
  const readyY = barTop - 1.6 - capBand(doc, COVER.ready).baseline;
  const ticks: number[] = [];
  for (const { block } of placed) {
    if (block.ready === null) continue;
    const tick = xAt(board, block.ready.atMs);
    ticks.push(tick);
    const width = textWidth(doc, COVER.ready, block.ready.label);
    const right = tick + READY_GAP;
    const left = tick - READY_GAP - width;
    const fitsRight = right + width <= X + W && right >= readyEnd + PACK_GAP;
    const fitsLeft = left >= X + LABEL_W && left >= readyEnd + PACK_GAP;
    const x = fitsRight ? right : fitsLeft ? left : Math.min(X + W - width, Math.max(right, readyEnd + PACK_GAP));
    ground(doc, COVER.ready, x, readyY, width, barTop - 0.3);
    drawLine(doc, COVER.ready, block.ready.label, x, readyY);
    readyEnd = x + width;
  }
  for (const tick of ticks) upright(doc, tick, barTop - 2, barBottom, INK.accent, 1.2);

  const noteY = barBottom + 1.8 - capBand(doc, COVER.note).top;
  for (const note of lane.notes) drawRuns(doc, note.runs, note.x, noteY + note.line * NOTE_LINE);
}

/** A room's row laid out: its lanes, and the height they take. */
interface RowLayout { readonly row: BoardRow; readonly lanes: readonly LaneLayout[]; readonly height: number }

function layoutRow(doc: Doc, board: Board, row: BoardRow, numbers: Numbers): RowLayout {
  const lanes = row.lanes.map((lane) => layoutLane(doc, board, lane, numbers));
  const height = ROW_PAD_TOP + lanes.reduce((sum, lane) => sum + laneHeight(lane), 0) + Math.max(0, lanes.length - 1) * LANE_GAP + ROW_PAD_BOTTOM;
  return { row, lanes, height };
}

function drawRow(doc: Doc, board: Board, layout: RowLayout, top: number): void {
  drawRoomLabel(doc, layout.row.room.name, top + ROW_PAD_TOP + BAR_TOP, BAR_H);
  let laneTop = top + ROW_PAD_TOP;
  for (const lane of layout.lanes) {
    drawLane(doc, board, lane, laneTop);
    laneTop += laneHeight(lane) + LANE_GAP;
  }
}

// ----------------------------------------------------------------- doors ----

/** A door's segment as drawn: its wash, its words, and the span both take. */
interface DoorItem {
  readonly wash: { readonly left: number; readonly right: number };
  readonly text: string;
  readonly textX: number;
  readonly from: number;
  readonly to: number;
}

interface Mark { readonly x: number; readonly text: string; readonly textX: number; readonly from: number; readonly to: number }

interface DoorsLayout {
  readonly lines: readonly (readonly DoorItem[])[];
  readonly briefings: {
    /** Each briefing under its own tick, in lines. */
    readonly under: readonly (readonly Mark[])[];
    /** Else the briefings as one list, line by line. */
    readonly list: readonly string[];
    readonly height: number;
  };
  readonly height: number;
}

/**
 * A door segment's words in `width`: the first segment of a door says the
 * door and its times, its name cut with an ellipsis when it does not fit (the
 * times always kept); a later one says only its times. Null when they do not fit.
 */
function doorWords(doc: Doc, bar: DoorBar, first: boolean, width: number): string | null {
  const whole = first ? bar.label : bar.times;
  if (textWidth(doc, COVER.door, whole) <= width) return whole;
  if (!first) return null;
  const end = ` ${bar.times}`;
  for (let room = width - textWidth(doc, COVER.door, end); room >= MIN_TITLE; room -= 1) {
    const words = `${cut(doc, COVER.door, bar.door, room)}${end}`;
    if (textWidth(doc, COVER.door, words) <= width) return words;
  }
  return null;
}

/** Words beside a wash, on the side asked for when they fit there, else on the side with more room, cut to it. */
function besideWash(doc: Doc, bar: DoorBar, first: boolean, left: number, right: number, prefer: "left" | "right"): DoorItem {
  const width = textWidth(doc, COVER.door, first ? bar.label : bar.times);
  const roomRight = X + W - (right + DOOR_PAD);
  const roomLeft = left - DOOR_PAD - (X + LABEL_W);
  const preferred = prefer === "right" ? roomRight : roomLeft;
  const side = preferred >= width ? prefer : roomRight >= roomLeft ? "right" : "left";
  const room = side === "right" ? roomRight : roomLeft;
  const text = doorWords(doc, bar, first, room) ?? cut(doc, COVER.door, first ? bar.label : bar.times, room);
  const textW = textWidth(doc, COVER.door, text);
  const textX = side === "right" ? right + DOOR_PAD : left - DOOR_PAD - textW;
  return { wash: { left, right }, text, textX, from: Math.min(left, textX), to: Math.max(right, textX + textW) };
}

/** `alone`: the door's only segment, so words beside its wash meet no other of the same door. */
function doorItem(doc: Doc, board: Board, bar: DoorBar, first: boolean, alone: boolean): DoorItem {
  if (bar.fromMs !== null && bar.toMs !== null) {
    const left = xAt(board, bar.fromMs);
    const right = Math.max(left + 2, xAt(board, bar.toMs));
    // Whole beside a short wash rather than cut inside it.
    const wholeW = textWidth(doc, COVER.door, first ? bar.label : bar.times);
    const beside = Math.max(X + W - (right + DOOR_PAD), left - DOOR_PAD - (X + LABEL_W));
    if (alone && wholeW > right - left - DOOR_PAD * 2 && wholeW <= beside) return besideWash(doc, bar, first, left, right, "right");
    const inside = doorWords(doc, bar, first, right - left - DOOR_PAD * 2);
    if (inside !== null) return { wash: { left, right }, text: inside, textX: left + DOOR_PAD, from: left, to: right };
    return besideWash(doc, bar, first, left, right, "right");
  }
  // One end known: a short mark at that time, its words beside it saying which end is not set.
  if (bar.fromMs !== null) {
    const at = xAt(board, bar.fromMs);
    return besideWash(doc, bar, first, at, at + 3, "right");
  }
  const at = xAt(board, bar.toMs ?? board.range.endMs);
  return besideWash(doc, bar, first, at - 3, at, "left");
}

/**
 * The doors' lines: one per door, its first segment saying the door,
 * later ones their times; a door takes a further line only where its own
 * words would meet.
 */
async function doorLines(doc: Doc, board: Board, bars: readonly DoorBar[], pause: CoverPause): Promise<DoorItem[][]> {
  const doors = new Map<string, DoorItem[]>();
  for (const bar of bars) {
    const items = doors.get(bar.door) ?? [];
    items.push(doorItem(doc, board, bar, items.length === 0, bars.filter((other) => other.door === bar.door).length === 1));
    doors.set(bar.door, items);
    await pause();
  }
  return [...doors.values()].flatMap((items) => pack(items));
}

/** Items packed into lines, each in the first line where it meets nothing. */
function pack<T extends { readonly from: number; readonly to: number }>(items: readonly T[]): T[][] {
  const lines: T[][] = [];
  for (const item of [...items].sort((a, b) => a.from - b.from)) {
    const line = lines.find((candidate) => (candidate.at(-1)?.to ?? Number.NEGATIVE_INFINITY) + PACK_GAP <= item.from);
    if (line === undefined) lines.push([item]);
    else line.push(item);
  }
  return lines;
}

function markOf(doc: Doc, board: Board, milestone: Milestone): Mark {
  const x = xAt(board, milestone.atMs);
  const width = textWidth(doc, COVER.door, milestone.label);
  const textX = Math.min(X + W - width, Math.max(X + LABEL_W, x - width / 2));
  return { x, text: milestone.label, textX, from: textX, to: textX + width };
}

/** Briefings under their own ticks while they fit in this many lines; more, and they read as one list. */
const MARK_LINES = 2;

async function briefingsLayout(doc: Doc, board: Board, day: HallkeeperDay, pause: CoverPause): Promise<DoorsLayout["briefings"]> {
  const milestones = milestonesOf(day);
  if (milestones.length === 0) return { under: [], list: [], height: 0 };
  const marks = await eachInTurn(milestones, pause, (milestone) => markOf(doc, board, milestone));
  const under = pack(marks);
  if (under.length <= MARK_LINES) return { under, list: [], height: 1 + under.length * MILESTONE_LINE };
  // Each time held together; the list breaks only between them.
  const list = balancedLines(doc, COVER.door, `Team briefings ${milestones.map((milestone) => milestone.time.split(" ").join(TIE)).join(" · ")}`, X + W - BOARD_PLOT.left);
  return { under: [], list, height: 1.5 + list.length * lineHeight(doc, COVER.door) + 1 };
}

async function doorsLayout(doc: Doc, board: Board, day: HallkeeperDay, pause: CoverPause): Promise<DoorsLayout> {
  const lines = await doorLines(doc, board, doorBarsOf(day), pause);
  const briefings = await briefingsLayout(doc, board, day, pause);
  return { lines, briefings, height: DOORS_PAD_TOP + Math.max(1, lines.length) * DOOR_LINE + briefings.height + DOORS_PAD_BOTTOM };
}

/** Words on the plot on a white ground, so no hour line runs through them. */
function drawGrounded(doc: Doc, style: TextStyle, text: string, x: number, y: number): void {
  ground(doc, style, x, y, textWidth(doc, style, text));
  drawLine(doc, style, text, x, y);
}

/**
 * The doors row: one line per door, a wash per span it is open with its words
 * inside, the team briefings under them, each under its tick, or as one list
 * when they are many; or that no sheet gives door times.
 */
function drawDoors(doc: Doc, layout: DoorsLayout, top: number): void {
  let y = top + DOORS_PAD_TOP;
  drawRoomLabel(doc, "Doors", y, DOOR_BAR_H);
  if (layout.lines.length === 0) {
    drawGrounded(doc, COVER.doorsNone, NO_DOOR_TIMES, BOARD_PLOT.left, centredIn(doc, COVER.doorsNone, y, DOOR_BAR_H));
    y += DOOR_LINE;
  }
  for (const line of layout.lines) {
    for (const item of line) {
      doc.save().rect(item.wash.left, y, item.wash.right - item.wash.left, DOOR_BAR_H).fill(INK.stageFill).restore();
      drawLine(doc, COVER.door, item.text, item.textX, centredIn(doc, COVER.door, y, DOOR_BAR_H));
    }
    y += DOOR_LINE;
  }
  const { briefings } = layout;
  if (briefings.height === 0) return;
  y += 1;
  for (const line of briefings.under) {
    for (const mark of line) {
      upright(doc, mark.x, y, y + MILESTONE_TICK, INK.edge, 0.6);
      drawGrounded(doc, COVER.door, mark.text, mark.textX, y + MILESTONE_TICK + 0.5);
    }
    y += MILESTONE_LINE;
  }
  if (briefings.list.length === 0) return;
  const step = lineHeight(doc, COVER.door);
  for (const [index, line] of briefings.list.entries()) drawGrounded(doc, COVER.door, line, BOARD_PLOT.left, y + 0.5 + index * step);
}

/**
 * The board: the hours across, a row per room in use in the venue's order,
 * then the doors. It stays whole on one page; only a board taller than a
 * page parts, between rows, its hours repeated over each part. On a busy day
 * the hatch is named once, beside the hours, and not in every lane.
 */
async function drawBoard(flow: Flow, day: HallkeeperDay, board: Board, numbers: Numbers, pause: CoverPause): Promise<void> {
  const { doc } = flow;
  const doors = await doorsLayout(doc, board, day, pause);
  await pause();
  const items = [
    ...(await eachInTurn(board.rows, pause, (row) => layoutRow(doc, board, row, numbers))).map((row) => ({ height: row.height, draw: (y: number) => { drawRow(doc, board, row, y); } })),
    { height: doors.height, draw: (y: number) => { drawDoors(doc, doors, y); } },
  ];
  const whole = HOURS_H + items.reduce((sum, item) => sum + item.height, 0);
  flow.ensure(Math.min(whole, flow.pageRoom));
  let from = 0;
  while (from < items.length) {
    let to = from;
    let height = HOURS_H;
    while (to < items.length && (to === from || flow.y + height + (items[to]?.height ?? 0) <= flow.bottom)) {
      height += items[to]?.height ?? 0;
      to += 1;
    }
    const top = flow.y;
    const bottom = top + height;
    for (const tick of board.ticks) {
      const x = xAt(board, tick.atMs);
      drawLine(doc, COVER.hour, tick.label, x - textWidth(doc, COVER.hour, tick.label) / 2, top);
      upright(doc, x, top + HOURS_H - 3, bottom, INK.rule, 0.4);
    }
    if (numbers !== null) {
      const band = capBand(doc, COVER.hour);
      hatch(doc, X, top + band.top - 1, KEY_W, band.baseline - band.top + 2);
      drawLine(doc, COVER.hour, "Setting up", X + KEY_W + 4, top);
    }
    let y = top + HOURS_H;
    for (const [index, item] of items.slice(from, to).entries()) {
      item.draw(y);
      y += item.height;
      if (from + index < to - 1) hairline(doc, X, y, X + W, INK.rule, 0.4);
      await pause();
    }
    hairline(doc, X, bottom, X + W, INK.ruleStrong, 0.7);
    flow.y = bottom + SECTION_GAP;
    from = to;
    if (from < items.length) flow.newPage();
  }
}

// ----------------------------------------------------------------- cards ----

const CARD_GUTTER = 14;
const CARD_W = (W - CARD_GUTTER) / 2;
const CARD_PAD = 12;
const CARD_INNER = CARD_W - CARD_PAD * 2;
const CARD_ROW_GAP = 12;
/** Space either side of the rule between two facts, and the least of it where the facts are wide. */
const FACT_GAP = 7;
const FACT_GAP_LEAST = 4.5;
/** The facts' figures, and the least they are set at where a card's are too wide for it ("13:30", "14:30" and "1,250" in one row). */
const FACT_NUMERAL = 22;
const FACT_NUMERAL_LEAST = 17;
const COMMA_HANGS = 2.5;
const CARD_RULE_GAP = 7;
const TICK_W = 10;

const overlineOf = (fact: Fact): TextStyle => (fact.tone === "alert" ? TYPE.overlineAlert : TYPE.overline);
const numeralOf = (fact: Fact, size: number): TextStyle => ({ ...numeralStyle(fact), size });
const guestsNumeral = (size: number): TextStyle => ({ ...TYPE.numeral, size });

const widest = (doc: Doc, style: TextStyle, text: string): number =>
  Math.max(0, ...text.split(/\s+/u).filter((word) => word.length > 0).map((word) => textWidth(doc, style, word)));

const total = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0);

/** How a card's facts are set: each one's width, the space either side of the rules, and the size of their figures. */
interface FactSetting { readonly widths: readonly number[]; readonly gap: number; readonly size: number }

/**
 * Each fact is at least as wide as its overline, its figure and its longest
 * word. Where the four are wider than the card, the rules' space gives way
 * first, then the figures' size, all of them alike: a word is never broken
 * and no figure reaches the rule beside it.
 */
function factSetting(doc: Doc, card: DayCard): FactSetting {
  let size = FACT_NUMERAL;
  for (; ; size -= 0.5) {
    const gap = Math.min(FACT_GAP, (CARD_INNER - total(factNeeds(doc, card, size))) / 6);
    if (gap >= FACT_GAP_LEAST || size <= FACT_NUMERAL_LEAST) return { widths: factWidths(doc, card, size, Math.max(gap, FACT_GAP_LEAST)), gap: Math.max(gap, FACT_GAP_LEAST), size };
  }
}

/** The least width of each of the four facts, with their figures at `size`. */
function factNeeds(doc: Doc, { readyBy, guestsIn, guests, layout }: DayCard, size: number): readonly number[] {
  const numeralW = (fact: Fact): number => textWidth(doc, numeralOf(fact, size), fact.value);
  return [
    Math.max(textWidth(doc, overlineOf(readyBy), readyBy.label), numeralW(readyBy), widest(doc, captionStyle(readyBy), readyBy.caption)),
    Math.max(textWidth(doc, overlineOf(guestsIn), guestsIn.label), numeralW(guestsIn), widest(doc, captionStyle(guestsIn), guestsIn.caption)),
    Math.max(textWidth(doc, TYPE.overline, guests.label), textWidth(doc, guestsNumeral(size), guests.value), widest(doc, TYPE.label, guests.caption)),
    Math.max(textWidth(doc, TYPE.overline, LAYOUT_LABEL), widest(doc, COVER.layout, layout)),
  ];
}

/** The four facts' widths: a caption that wants one line takes room the others can spare, in proportion to what it wants. */
function factWidths(doc: Doc, card: DayCard, size: number, gap: number): readonly number[] {
  const { readyBy, guestsIn, guests, layout } = card;
  const besideW = card.readyByOf === null ? 0 : textWidth(doc, numeralOf(readyBy, size), readyBy.value) + 4 + textWidth(doc, captionStyle(readyBy), card.readyByOf);
  const need = factNeeds(doc, card, size);
  const want = [
    Math.max(need[0] ?? 0, textWidth(doc, captionStyle(readyBy), readyBy.caption), besideW),
    Math.max(need[1] ?? 0, textWidth(doc, captionStyle(guestsIn), guestsIn.caption)),
    Math.max(need[2] ?? 0, textWidth(doc, TYPE.label, guests.caption)),
    Math.max(need[3] ?? 0, textWidth(doc, COVER.layout, layout)),
  ];
  const room = CARD_INNER - gap * 2 * 3;
  if (total(want) <= room) return want.map((value) => value + (room - total(want)) / want.length);
  if (total(need) >= room) return need.map((value) => (value * room) / total(need));
  const extra = want.map((value, index) => value - (need[index] ?? 0));
  return need.map((value, index) => value + ((room - total(need)) * (extra[index] ?? 0)) / Math.max(0.01, total(extra)));
}

/** Heads the layout's words: "Boardroom" alone reads as a room. */
const LAYOUT_LABEL = "Layout";

/** Lines stacked from `y`, drawn when asked; returns the y below the last. */
function stack(doc: Doc, style: TextStyle, lines: readonly string[], x: number, y: number, draw: boolean): number {
  const step = lineHeight(doc, style);
  if (draw) for (const [index, line] of lines.entries()) drawLine(doc, style, line, x, y + index * step);
  return y + lines.length * step;
}

/**
 * A time's caption as the header sets it (captionLines), its counts kept with
 * their units and its day with its date; when it needs three lines or more,
 * parted after its middle dot first, the rest evened out, so "20 h 44 min"
 * never parts.
 */
function factCaption(doc: Doc, style: TextStyle, caption: string, width: number): readonly string[] {
  const text = tied(caption);
  const lines = captionLines(doc, style, text, width);
  const at = text.indexOf(" · ");
  if (lines.length <= 2 || at <= 0) return lines;
  const head = text.slice(0, at + 2);
  if (textWidth(doc, style, head) > width) return lines;
  const parted = [head, ...balancedLines(doc, style, text.slice(at + 3), width)];
  return parted.length <= lines.length ? parted : lines;
}

/** Ready by, Guests in, the guests and the layout's words, set as the sheet's header sets its facts. */
function factsRow(doc: Doc, card: DayCard, x: number, top: number, draw: boolean): number {
  const { widths, gap, size } = factSetting(doc, card);
  const cells: number[] = [];
  let left = x;
  for (const width of widths) { cells.push(left); left += width + gap * 2; }
  const overline = capBand(doc, TYPE.overline);
  const numeral = capBand(doc, guestsNumeral(FACT_NUMERAL));
  const numeralTop = top + overline.baseline + 4.5 - numeral.top;
  // "1,250" has a comma that hangs below the line: the captions of its row stand clear of it.
  const hangs = card.guests.value.includes(",") && card.guests.caption !== "" ? COMMA_HANGS : 0;
  const captionTop = numeralTop + numeral.baseline + 4 + hangs - capBand(doc, TYPE.label).top;
  let bottom = numeralTop + numeral.baseline + 2;
  // Smaller figures stand on the same line as a full-sized card's beside them.
  const figureTop = numeralTop + numeral.baseline - capBand(doc, guestsNumeral(size)).baseline;

  const timeCell = (fact: Fact, index: number, beside: string | null): void => {
    const cellX = cells[index] ?? x;
    const width = widths[index] ?? 0;
    const style = captionStyle(fact);
    const valueW = textWidth(doc, numeralOf(fact, size), fact.value);
    const besideFits = beside !== null && valueW + 4 + textWidth(doc, style, beside) <= width;
    const lines = [...(beside !== null && !besideFits ? captionLines(doc, style, beside, width) : []), ...(fact.caption === "" ? [] : factCaption(doc, style, fact.caption, width))];
    if (draw) {
      drawLine(doc, overlineOf(fact), fact.label, cellX, top);
      drawLine(doc, numeralOf(fact, size), fact.value, cellX - 0.5, figureTop);
      if (besideFits) drawLine(doc, style, beside, cellX + valueW + 4, numeralTop + numeral.baseline - capBand(doc, style).baseline);
    }
    bottom = Math.max(bottom, stack(doc, style, lines, cellX, captionTop, draw));
  };
  timeCell(card.readyBy, 0, card.readyByOf);
  timeCell(card.guestsIn, 1, null);

  const guestsX = cells[2] ?? x;
  if (draw) {
    drawLine(doc, TYPE.overline, card.guests.label, guestsX, top);
    drawLine(doc, guestsNumeral(size), card.guests.value, guestsX - 0.5, figureTop);
  }
  bottom = Math.max(bottom, stack(doc, TYPE.label, captionLines(doc, TYPE.label, card.guests.caption, widths[2] ?? 0), guestsX, captionTop, draw));

  // The layout's words stand beside the numerals, their capitals a little below theirs.
  if (draw) drawLine(doc, TYPE.overline, LAYOUT_LABEL, cells[3] ?? x, top);
  const layoutTop = numeralTop + numeral.top - capBand(doc, COVER.layout).top + 2;
  bottom = Math.max(bottom, stack(doc, COVER.layout, balancedLines(doc, COVER.layout, card.layout, widths[3] ?? 0), cells[3] ?? x, layoutTop, draw));

  if (draw) for (const cellX of cells.slice(1)) upright(doc, cellX - gap, top - 1, bottom - 1);
  return bottom;
}

/** A vector tick for an approved sheet (no glyph, so no face can lack it), on the line's capitals. */
function approvedTick(doc: Doc, x: number, y: number): void {
  const band = capBand(doc, COVER.approved);
  const top = y + band.top;
  const base = y + band.baseline;
  doc.save().lineWidth(1.1).lineCap("round").lineJoin("round").strokeColor(INK.forest)
    .moveTo(x + 0.6, top + (base - top) * 0.52).lineTo(x + 2.9, base - 0.2).lineTo(x + 7.4, top + 0.2).stroke().restore();
}

function cardLine(doc: Doc, line: DayCardLine, x: number, y: number, draw: boolean): number {
  if (line.tone === "approved") {
    if (draw) approvedTick(doc, x, y);
    return stack(doc, COVER.approved, wrapLines(doc, COVER.approved, line.text, CARD_INNER - TICK_W), x + TICK_W, y, draw);
  }
  const style = line.tone === "quiet" ? TYPE.small : TYPE.statusAlert;
  return stack(doc, style, wrapLines(doc, style, line.text, CARD_INNER), x, y, draw);
}

/** What to bring, an item to a line: "120 ×" in a column of its own, then its name; a line without a count under the names. */
function storeList(doc: Doc, items: readonly string[], x: number, top: number, draw: boolean): number {
  const rows = items.map((item) => {
    const counted = /^(\d+) (?:× )?(.+)$/su.exec(item);
    return { count: counted === null ? "" : `${counted[1] ?? ""}${TIE}×`, name: counted?.[2] ?? item };
  });
  const countW = Math.max(0, ...rows.map((row) => textWidth(doc, COVER.storeCount, row.count)));
  const nameX = countW === 0 ? 0 : countW + 4;
  let y = top;
  for (const { count, name } of rows) {
    if (draw && count !== "") drawLine(doc, COVER.storeCount, count, x + countW - textWidth(doc, COVER.storeCount, count), y);
    y = stack(doc, COVER.storeItem, wrapLines(doc, COVER.storeItem, name, CARD_INNER - nameX), x + nameX, y, draw);
  }
  return y;
}

/**
 * Whether the room may be set at all stands under the event's name, before any
 * time: what is wrong with its sheets, else whether its sheet is approved. The
 * rest, such as which sheet is its own, stays at the card's foot.
 */
function cardStates(card: DayCard): { readonly head: readonly DayCardLine[]; readonly foot: readonly DayCardLine[] } {
  const alerts = card.lines.filter((line) => line.tone === "alert");
  const head = alerts.length > 0 ? alerts : card.lines.slice(0, 1);
  return { head, foot: card.lines.filter((line) => !head.includes(line)) };
}

/** The space round the words of a stop, inside its wash. */
const STOP_PAD_X = 8;
const STOP_PAD_Y = 5;

/**
 * A state under the event's name: approved with its tick; else on the wash and
 * edge of what must be kept in view, its first sentence in bold brick and what
 * to do about it under that.
 */
function headLine(doc: Doc, line: DayCardLine, x: number, y: number, draw: boolean): number {
  if (line.tone === "approved") return cardLine(doc, line, x, y, draw);
  const end = line.text.indexOf(". ") + 1;
  const [state, todo] = end === 0 ? [line.text, ""] : [line.text.slice(0, end), line.text.slice(end + 1)];
  const inner = CARD_INNER - STOP_PAD_X * 2;
  const words = (drawn: boolean): number => {
    const below = stack(doc, COVER.stop, wrapLines(doc, COVER.stop, state, inner), x + STOP_PAD_X, y + STOP_PAD_Y, drawn);
    return todo === "" ? below : stack(doc, TYPE.statusAlert, wrapLines(doc, TYPE.statusAlert, todo, inner), x + STOP_PAD_X, below, drawn);
  };
  const bottom = words(false) + STOP_PAD_Y;
  if (draw) {
    panelUnit(doc, BRICK_PANEL, x, CARD_INNER, bottom - y, () => undefined).draw(y);
    words(true);
  }
  return bottom;
}

/** A card's head: its room, the event, a hold's standing and the state of its sheets; returns its bottom. */
function cardHead(doc: Doc, card: DayCard, x: number, top: number, draw: boolean): number {
  const left = x + CARD_PAD;
  let y = top + CARD_PAD;
  y = stack(doc, TYPE.overline, wrapLines(doc, TYPE.overline, card.room, CARD_INNER), left, y, draw) + 2;
  y = stack(doc, COVER.cardTitle, balancedLines(doc, COVER.cardTitle, card.title, CARD_INNER), left, y, draw);
  if (card.standing !== null) y = stack(doc, TYPE.status, wrapLines(doc, TYPE.status, card.standing, CARD_INNER), left, y + 1, draw);
  for (const line of cardStates(card).head) y = headLine(doc, line, left, y + (line.tone === "approved" ? 3 : 5), draw);
  return y;
}

/** A card laid out from `top` at `x`, its head `headH` high as its neighbour's is, drawn when asked; returns its bottom. */
function cardBody(doc: Doc, card: DayCard, x: number, top: number, headH: number, draw: boolean): number {
  const left = x + CARD_PAD;
  if (draw) cardHead(doc, card, x, top, true);
  let y = factsRow(doc, card, left, top + headH + 9, draw);
  if (card.approvedWith !== null) y = stack(doc, TYPE.statusAlert, wrapLines(doc, TYPE.statusAlert, card.approvedWith, CARD_INNER), left, y + 7, draw);
  if (card.setupFrom !== null) {
    const style = card.setupFrom.tone === "alert" ? COVER.setupAlert : COVER.setup;
    y = stack(doc, style, wrapLines(doc, style, tied(card.setupFrom.text), CARD_INNER), left, y + 7, draw);
  }
  if (card.store.length > 0) {
    y += CARD_RULE_GAP;
    if (draw) hairline(doc, left, y, left + CARD_INNER);
    y = stack(doc, TYPE.overline, ["From the store"], left, y + CARD_RULE_GAP, draw) + 1.5;
    y = storeList(doc, card.store, left, y, draw);
  }
  const { foot } = cardStates(card);
  if (foot.length > 0) {
    y += CARD_RULE_GAP;
    if (draw) hairline(doc, left, y, left + CARD_INNER);
    y += CARD_RULE_GAP;
  }
  for (const [index, line] of foot.entries()) y = cardLine(doc, line, left, y + (index === 0 ? 0 : 2.5), draw);
  return y + CARD_PAD;
}

/** The cards two by two, each row one unit at its taller card's height, so the grid holds across pages. */
async function cardRows(doc: Doc, cards: readonly DayCard[], pause: CoverPause): Promise<Unit[]> {
  const rows: Unit[] = [];
  for (let index = 0; index < cards.length; index += 2) {
    const pair = cards.slice(index, index + 2);
    const headH = Math.max(...pair.map((card) => cardHead(doc, card, 0, 0, false)));
    const height = Math.max(...pair.map((card) => cardBody(doc, card, 0, 0, headH, false)));
    rows.push({
      height,
      ...(index === 0 ? {} : { before: CARD_ROW_GAP }),
      draw: (y) => {
        for (const [column, card] of pair.entries()) {
          const x = X + column * (CARD_W + CARD_GUTTER);
          doc.save().rect(x + 0.3, y + 0.3, CARD_W - 0.6, height - 0.6).lineWidth(0.6).strokeColor(INK.rule).stroke().restore();
          cardBody(doc, card, x, y, headH, true);
        }
      },
    });
    await pause();
  }
  return rows;
}

/** Up to this many event bookings keep a card each; more, and they are listed one row each. */
const CARDS_AT_MOST = 6;
/** A row's step; on a full page it may close up to the least, so that a day's events stay on one page when they can. */
const EVENT_ROW_H = 18;
const EVENT_ROW_LEAST = 14.5;
/** Where a row's words stand on one baseline, from the top of a full step. */
const EVENT_ROW_BASE = 12.5;
const EVENT_COL_GAP = 7.5;
const EVENT_HEAD_H = 16;
/** The line that says how many of the rows are on the next page: rows, since one event may have several. */
const EVENT_MORE_H = 16;
/** The numbers' column, and where the titles begin. */
const NUMBER_W = 17;
const EVENT_TITLE_X = X + NUMBER_W + 84;
/** Fewer rows than this at a page's foot, and the list starts on the next. */
const FEWEST_ROWS = 3;

const EVENTS_HEADING = "Events today";
/** The titles' size, brought down to the least together when that spares one of them a cut. */
const EVENT_TITLE_LEAST = 9.2;
const NO_TIME = "—";

const stateStyle = (state: DayCard["state"]): TextStyle => (state.tone === "approved" ? COVER.approved : COVER.rowAlert);

/** The cover's own date as its facts write it (paperDay), and the dates near enough for a weekday alone to name. */
interface CoverDays { readonly own: string; readonly near: ReadonlySet<string> }

function coverDays(day: HallkeeperDay): CoverDays {
  // From the middle of the day, so that a clock change moves no date.
  const noon = day.window.startMs + 8 * 60 * 60_000;
  const near = Array.from({ length: 2 * WEEKDAY_REACH + 1 }, (_, index) =>
    paperDay(new Date(noon + (index - WEEKDAY_REACH) * 24 * 60 * 60_000).toISOString(), day.venue.timeZone, day.printedAt));
  return { own: withoutYear(coverDay(day, "short")), near: new Set(near.map(withoutYear)) };
}

/** A date with no year on it: a sheet's day says its year when it is printed in another, the times beside it do not. */
const withoutYear = (on: string): string => on.replace(/ \d{4}$/u, "");

/** What leads a time: nothing on the cover's own day, the weekday near it ("Fri "), the date further off ("17 Oct "). */
function dayLead(on: string, days: CoverDays): string {
  const date = withoutYear(on);
  if (date === days.own) return "";
  return `${days.near.has(date) ? on.slice(0, 3) : on.replace(/^\S+ /u, "")} `;
}

/** A time on the venue's clock, led by its day when that is not the cover's ("Fri 17:46"); its year is said when it is not the day's own. */
const rowClock = (iso: string, days: CoverDays, day: HallkeeperDay): string =>
  `${dayLead(paperDay(iso, day.venue.timeZone, day.window.startMs), days)}${clock(iso, day.venue.timeZone)}`;

/** A date at the head of a fact's caption, as the sheets write it ("Fri 23 Oct", "Fri 23 Oct 2027"). */
const DATE_HEAD = /^[A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2,4}(?: \d{4})?$/u;

/**
 * A fact's time for a row, led by its day when its caption puts it on another
 * than the cover's ("Fri 17:46"), as the board says such a time; the card
 * shows the whole caption, a row has room for the time alone. A caption that
 * names no day is on the day of `beside`, where that is given: "Ready by" names
 * its own only when it is not the guests' (onGuestsDay). A dash is on no day.
 */
function rowTime(fact: Fact, days: CoverDays, beside: Fact | null = null): string {
  if (fact.value === NO_TIME) return fact.value;
  const head = [fact, beside].map((one) => one?.caption.split(" · ")[0] ?? "").find((words) => DATE_HEAD.test(words));
  return head === undefined ? fact.value : `${dayLead(head, days)}${fact.value}`;
}

interface Cell { readonly text: string; readonly style: TextStyle }
interface EventRow { readonly number: string; readonly card: DayCard; readonly cells: readonly Cell[] }
/** How a list's titles are set: their size, and a hold's words before its own. */
interface TitleSetting { readonly style: TextStyle; readonly standing: (card: DayCard) => string }
const ROW_HEADS = ["Set up", "Ready", "In", "Until"] as const;
/**
 * Heads how many, after the times. Where any of the day's rooms is set for a
 * number that is what the column gives, in figures; a number that is another
 * thing says so in words ("126 expected", "Layout for 120").
 */
const guestsHead = (cards: readonly DayCard[]): string => (cards.some((card) => card.guestsSaid.source === "set_for") ? "Set for" : "Guests");
/** Heads the states: it is the sheet that is approved, whatever the booking's own standing. */
const STATE_HEAD = "Sheet";

function guestsCell({ guestsSaid, guests }: DayCard): Cell {
  if (guestsSaid.source === "nobody") return { text: "not set", style: COVER.rowGuestsUnset };
  return { text: guestsSaid.source === "set_for" ? guests.value : guestsSaid.words, style: COVER.rowGuests };
}

function eventRowOf(card: DayCard, index: number, day: HallkeeperDay, days: CoverDays): EventRow {
  const setUp: Cell = {
    text: card.setupFromAt === null ? NO_TIME : rowClock(card.setupFromAt, days, day),
    style: card.setupFrom?.tone === "alert" ? COVER.rowAlert : COVER.rowIn,
  };
  return {
    number: String(index + 1),
    card,
    cells: [
      setUp,
      { text: rowTime(card.readyBy, days, card.guestsIn), style: card.readyBy.tone === "alert" ? COVER.rowReadyAlert : COVER.rowReady },
      { text: rowTime(card.guestsIn, days), style: COVER.rowIn },
      // Half past midnight tonight is "00:30": only an end beyond the venue's own day needs its day said.
      { text: new Date(card.endsAt).getTime() <= day.window.endMs ? clock(card.endsAt, day.venue.timeZone) : rowClock(card.endsAt, days, day), style: COVER.rowIn },
      guestsCell(card),
    ],
  };
}

/** "Provisional · 1st option · ", or "Provisional · " alone; nothing for a confirmed event. */
const standingWords = (card: DayCard): string => (card.standing === null ? "" : `${card.standing} · `);
const standingShort = (card: DayCard): string => (card.standing === null ? "" : `${card.standing.split(" · ")[0] ?? ""} · `);

/**
 * The largest size, from the titles' own to the least, at which every title
 * stands whole; a hold's option goes before a name is cut, since its own row
 * still says that it is provisional.
 */
function titleSetting(doc: Doc, cards: readonly DayCard[], right: number): TitleSetting {
  for (const standing of [standingWords, standingShort]) {
    for (let size: number = COVER.rowTitle.size; size >= EVENT_TITLE_LEAST; size -= 0.1) {
      const style: TextStyle = { ...COVER.rowTitle, size };
      if (cards.every((card) => EVENT_TITLE_X + textWidth(doc, COVER.rowStanding, standing(card)) + textWidth(doc, style, card.title) <= right)) return { style, standing };
    }
  }
  return { style: { ...COVER.rowTitle, size: EVENT_TITLE_LEAST }, standing: standingShort };
}

function drawEventRow(doc: Doc, row: EventRow, y: number, pitch: number, columns: readonly number[], stateX: number, titles: TitleSetting): void {
  const { card } = row;
  const at = (style: TextStyle): number => y + EVENT_ROW_BASE - (EVENT_ROW_H - pitch) / 2 - capBand(doc, style).baseline;
  drawLine(doc, COVER.rowNumber, row.number, X, at(COVER.rowNumber));
  drawLine(doc, COVER.rowRoom, cut(doc, COVER.rowRoom, card.room, EVENT_TITLE_X - 6 - X - NUMBER_W), X + NUMBER_W, at(COVER.rowRoom));
  let x = EVENT_TITLE_X;
  if (card.standing !== null) {
    const standing = titles.standing(card);
    drawLine(doc, COVER.rowStanding, standing, x, at(COVER.rowStanding));
    x += textWidth(doc, COVER.rowStanding, standing);
  }
  drawLine(doc, titles.style, cut(doc, titles.style, card.title, Math.max(MIN_TITLE, (columns[0] ?? stateX) - EVENT_COL_GAP - x)), x, at(titles.style));
  for (const [index, cell] of row.cells.entries()) drawLine(doc, cell.style, cell.text, columns[index] ?? stateX, at(cell.style));
  const style = stateStyle(card.state);
  if (card.state.tone === "approved") approvedTick(doc, stateX, at(style));
  drawLine(doc, style, card.state.text, stateX + (card.state.tone === "approved" ? TICK_W : 0), at(style));
  hairline(doc, X, y + pitch - 0.5, X + W, INK.rule, 0.4);
}

/**
 * A busy day's events under "Events today", one row each: its number on the
 * board, the room, the title (a hold's standing first, the title alone cut to
 * its column), when its setup opens, when it must be ready, when guests come
 * in, until when it has the room, how many, and its state in words, draft and trouble in brick. What to
 * bring from the store stays on each event's own sheet, which follows the
 * cover. The rows close up a little when that keeps them all on the page; when
 * they still run on, the page's last line says how many rows are overleaf.
 */
async function eventRows(flow: Flow, day: HallkeeperDay, cards: readonly DayCard[], pause: CoverPause): Promise<void> {
  const { doc } = flow;
  const days = coverDays(day);
  const rows = cards.map((card, index) => eventRowOf(card, index, day, days));
  const stateX = X + W - Math.max(textWidth(doc, TYPE.overline, STATE_HEAD), ...cards.map((card) => textWidth(doc, stateStyle(card.state), card.state.text) + (card.state.tone === "approved" ? TICK_W : 0)));
  const heads = [...ROW_HEADS, guestsHead(cards)];
  const columns: number[] = [];
  let right = stateX;
  for (let index = heads.length - 1; index >= 0; index -= 1) {
    const widths = rows.map((row) => { const cell = row.cells[index]; return cell === undefined ? 0 : textWidth(doc, cell.style, cell.text); });
    right -= EVENT_COL_GAP + Math.max(textWidth(doc, TYPE.overline, heads[index] ?? ""), ...widths);
    columns.unshift(right);
  }
  const titles = titleSetting(doc, cards, (columns[0] ?? stateX) - EVENT_COL_GAP);
  const room = (): number => flow.room - EVENT_HEAD_H + 0.01;
  if (room() < Math.min(rows.length, FEWEST_ROWS) * EVENT_ROW_H + (rows.length > FEWEST_ROWS ? EVENT_MORE_H : 0)) flow.newPage();
  const pitch = rows.length * EVENT_ROW_LEAST <= room() ? Math.min(EVENT_ROW_H, room() / rows.length) : EVENT_ROW_H;
  let from = 0;
  while (from < rows.length) {
    const left = rows.length - from;
    const here = left * pitch <= room() ? left : Math.max(1, Math.floor((room() - EVENT_MORE_H) / pitch));
    drawLine(doc, TYPE.overline, from === 0 ? `${EVENTS_HEADING}, a line for each room` : continued(EVENTS_HEADING), X, flow.y);
    for (const [index, head] of [...heads, STATE_HEAD].entries()) drawLine(doc, TYPE.overline, head, columns[index] ?? stateX, flow.y);
    flow.y += EVENT_HEAD_H;
    for (const row of rows.slice(from, from + here)) {
      drawEventRow(doc, row, flow.y, pitch, columns, stateX, titles);
      flow.y += pitch;
      await pause();
    }
    from += here;
    if (from >= rows.length) break;
    const more = rows.length - from;
    drawLine(doc, COVER.rowMore, `${String(more)} more on the next page`, EVENT_TITLE_X, flow.y + 4);
    flow.newPage();
  }
}

// ---------------------------------------------------------- keep in view ----

const CARE_GAP = 3;
/** The space that sets the access needs apart from the allergies. */
const CARE_PARTS_GAP = 4;
/** A place wider than this share of the panel stands on a line of its own. */
const CARE_LEAD_MOST = 0.45;
/** Access needs of this many lines or fewer are never parted between two pages. */
const ACCESS_WHOLE = 4;

/** An event's access needs as one run of words beside the room they are for. */
function accessUnits(doc: Doc, line: DayCareLine): Unit[] {
  const inner = W - PANEL_PAD * 2;
  const lead = `${line.prefix}:`;
  const leadW = textWidth(doc, TYPE.carePlace, `${lead} `);
  const beside = leadW <= inner * CARE_LEAD_MOST;
  const wordsX = X + PANEL_PAD + (beside ? leadW : 0);
  const lines = wrapLines(doc, COVER.access, line.words, inner - (beside ? leadW : 0));
  const step = Math.max(lineHeight(doc, TYPE.carePlace), lineHeight(doc, COVER.access));
  // An event's own name may be in the lead, and as long as a title may be.
  const leads = beside ? [lead] : wrapLines(doc, TYPE.carePlace, lead, inner);
  const first = beside ? 0 : step * leads.length;
  // A line to a unit, so that long needs may run on overleaf; a few lines stay on one page.
  const whole = lines.length <= ACCESS_WHOLE ? { need: first + step * lines.length + CARE_GAP } : {};
  return lines.map((text, index) => {
    const head = index === 0 ? first : 0;
    const unit = panelUnit(doc, BRICK_PANEL, X, W, head + step + (index === lines.length - 1 ? CARE_GAP : 0), (y) => {
      if (index === 0) for (const [at, words] of leads.entries()) drawLine(doc, TYPE.carePlace, words, X + PANEL_PAD, y + step * at);
      drawLine(doc, COVER.access, text, wordsX, y + head);
    });
    return index === 0 ? { ...unit, ...whole } : unit;
  });
}

/** Several lines of one thought as one piece, so that none of them stands alone overleaf. */
function together(units: readonly Unit[]): Unit[] {
  const height = units.reduce((sum, unit) => sum + unit.height, 0);
  return units.length === 0 ? [] : [{ height, draw: (y) => { let at = y; for (const unit of units) { unit.draw(at); at += unit.height; } } }];
}

/** "<room>, <place>: <words>" on one line when it fits; else the place on its own line, as page 1 sets it. */
function careUnits(doc: Doc, line: DayCareLine): Unit[] {
  const place = line.place === null ? line.prefix : `${line.prefix}, ${line.place}`;
  const lead = `${place}:`;
  const space = textWidth(doc, TYPE.carePlace, " ");
  const leadW = textWidth(doc, TYPE.carePlace, lead);
  if (leadW + space + textWidth(doc, TYPE.careWords, line.words) <= W - PANEL_PAD * 2) {
    const height = Math.max(lineHeight(doc, TYPE.carePlace), lineHeight(doc, TYPE.careWords)) + CARE_GAP;
    return [panelUnit(doc, BRICK_PANEL, X, W, height, (y) => {
      drawLine(doc, TYPE.carePlace, lead, X + PANEL_PAD, y);
      drawLine(doc, TYPE.careWords, line.words, X + PANEL_PAD + leadW + space, y);
    })];
  }
  // The place never stands at a page's foot with its words overleaf.
  const [first, ...rest] = [...panelText(doc, BRICK_PANEL, TYPE.carePlace, place, X, W), ...panelText(doc, BRICK_PANEL, TYPE.careWords, line.words, X, W, CARE_GAP)];
  return first === undefined ? [] : [{ ...first, need: first.height + total(rest.map((unit) => unit.height)) }, ...rest];
}

const CARE_HEADING = "Keep in view today";
const careHeading = (doc: Doc, words: string): Unit => panelHeading(doc, BRICK_PANEL, TYPE.overlineAlert, words, X, W, PANEL_PAD);

/** What a list has nothing from, each reason on its own lines. */
const gapStyle = (gap: DayGap): TextStyle => (gap.tone === "alert" ? COVER.gapAlert : COVER.gap);

async function keepInView(flow: Flow, day: HallkeeperDay, pause: CoverPause): Promise<void> {
  const { doc } = flow;
  const lines = careLinesOf(day);
  const units: Unit[] = [careHeading(doc, CARE_HEADING)];
  const allergies = lines.filter((line) => line.kind === "allergy");
  const access = lines.filter((line) => line.kind === "access");
  units.push(...(await eachInTurn(allergies, pause, (line) => careUnits(doc, line))).flat());
  if (allergies.length > 0 && access.length > 0) units.push(panelUnit(doc, BRICK_PANEL, X, W, CARE_PARTS_GAP, () => undefined));
  units.push(...(await eachInTurn(access, pause, (line) => accessUnits(doc, line))).flat());
  for (const gap of careGapsOf(day)) units.push(...together(panelText(doc, BRICK_PANEL, gapStyle(gap), gap.text, X, W, CARE_GAP)));
  // The last line keeps the panel's closing space with it, so the space alone never turns the page.
  const last = units.pop();
  if (last !== undefined) units.push({ ...last, need: (last.need ?? last.height) + PANEL_PAD });
  units.push(panelEnd(doc, BRICK_PANEL, X, W));
  await drawLanes(flow, pause, [units], undefined, [careHeading(doc, continued(CARE_HEADING))]);
  flow.y += SECTION_GAP;
}

// ---------------------------------------------------------------- people ----

const PHONE_GAP = 10;
const PERSON_GAP = 6;
const PEOPLE_GUTTER = 14;

interface Placement { readonly style: TextStyle; readonly text: string; readonly dx: number; readonly dy: number }

/**
 * A person line: where it comes from (when given) on its own line, then the
 * words and the phone on one baseline when they fit, else the phone under
 * them. A line with no words prints its phone alone, with no separator.
 */
function personLayout(doc: Doc, line: DayPersonLine, width: number): { readonly runs: readonly Placement[]; readonly height: number } {
  const runs: Placement[] = [];
  let dy = 0;
  const prefix = line.prefix?.trim() ?? "";
  if (prefix.length > 0) {
    for (const text of balancedLines(doc, COVER.prefix, prefix, width)) {
      runs.push({ style: COVER.prefix, text, dx: 0, dy });
      dy += lineHeight(doc, COVER.prefix);
    }
    dy += 1;
  }
  const text = line.text.trim();
  const phone = line.phone?.trim() ?? "";
  const words = text.length === 0 ? [] : wrapLines(doc, COVER.person, text, width);
  const textW = textWidth(doc, COVER.person, text);
  if (phone.length > 0 && words.length === 1 && textW + PHONE_GAP + textWidth(doc, TYPE.phone, phone) <= width) {
    const shift = capBand(doc, TYPE.phone).baseline - capBand(doc, COVER.person).baseline;
    runs.push({ style: COVER.person, text, dx: 0, dy: dy + shift }, { style: TYPE.phone, text: phone, dx: textW + PHONE_GAP, dy });
    return { runs, height: dy + lineHeight(doc, TYPE.phone) };
  }
  for (const wordsLine of words) {
    runs.push({ style: COVER.person, text: wordsLine, dx: 0, dy });
    dy += lineHeight(doc, COVER.person);
  }
  for (const phoneLine of phone.length === 0 ? [] : wrapLines(doc, TYPE.phone, phone, width)) {
    runs.push({ style: TYPE.phone, text: phoneLine, dx: 0, dy });
    dy += lineHeight(doc, TYPE.phone);
  }
  return { runs, height: dy };
}

const PEOPLE_HEAD_H = 14;
const peopleHeading = (doc: Doc, words: string, x: number, firstHeight = 0): Unit =>
  ({ height: PEOPLE_HEAD_H, need: PEOPLE_HEAD_H + firstHeight, draw: (y) => { drawLine(doc, TYPE.overline, words, x, y); } });

/** A gap's lines, laid out as a person's are. */
function gapLayout(doc: Doc, gap: DayGap, width: number): ReturnType<typeof personLayout> {
  const style = gapStyle(gap);
  const step = lineHeight(doc, style);
  const lines = balancedLines(doc, style, gap.text, width);
  return { runs: lines.map((text, index) => ({ style, text, dx: 0, dy: index * step })), height: lines.length * step };
}

function peopleUnits(doc: Doc, heading: string, lines: readonly DayPersonLine[], gaps: readonly DayGap[], x: number, width: number): Unit[] {
  const people = [...lines.map((line) => personLayout(doc, line, width)), ...gaps.map((gap) => gapLayout(doc, gap, width))];
  return [peopleHeading(doc, heading, x, people[0]?.height), ...people.map((person, index): Unit => ({
    height: person.height,
    ...(index === 0 ? {} : { before: PERSON_GAP }),
    draw: (y) => { for (const run of person.runs) drawLine(doc, run.style, run.text, x + run.dx, y + run.dy); },
  }))];
}

const CALL_HEADING = "Call on the day";
const DUTY_HEADING = "On duty today";

/**
 * Call on the day beside On duty today, 62% and 38% of the width, a rule
 * between. Whoever looks for a number finds them all in one place: the two
 * start a fresh page rather than run over one, unless they are longer than a page.
 */
async function people(flow: Flow, day: HallkeeperDay, pause: CoverPause): Promise<void> {
  const { doc } = flow;
  const callW = Math.round(W * 0.62);
  const dutyX = X + callW + PEOPLE_GUTTER;
  const lanes = [
    peopleUnits(doc, CALL_HEADING, callLinesOf(day), callGapsOf(day), X, callW - PEOPLE_GUTTER),
    peopleUnits(doc, DUTY_HEADING, onDutyLinesOf(day), onDutyGapsOf(day), dutyX, W - callW - PEOPLE_GUTTER),
  ];
  const height = Math.max(...lanes.map((units) => total(units.map((unit) => (unit.before ?? 0) + unit.height))));
  if (height <= flow.pageRoom) flow.ensure(height);
  await drawLanes(
    flow,
    pause,
    lanes,
    (top, bottom) => { upright(doc, X + callW, top, bottom); },
    [peopleHeading(doc, continued(CALL_HEADING), X), peopleHeading(doc, continued(DUTY_HEADING), dutyX)],
  );
}

// ----------------------------------------------------------------- cover ----

/**
 * The day's cover, drawn from the document's current page: the header, the
 * board when anything is booked, then a card per event (a row each when there
 * are more than six), what to keep in view and who to call when any event
 * starts today. It is drawn piece by piece, with `pause` taken between two of
 * them, and nothing else may draw on the document until it is done. The caller
 * registers the fonts (registerSheetFonts) and writes the footers once the
 * pages are known (dayCoverFooters).
 */
export async function drawDayCover(doc: Doc, day: HallkeeperDay, pause: CoverPause = () => setImmediate()): Promise<{ readonly firstPage: number; readonly lastPage: number }> {
  const flow = new Flow(doc);
  header(flow, day);
  await pause();
  const board = boardOf(day);
  await pause();
  const days = coverDays(day);
  // The cover's own date is at its head: a card gives a date only when it is another.
  const cards = cardsOf(day).map((card) => {
    const until = `booked until ${rowClock(card.endsAt, days, day).split(" ").join(TIE)}`;
    const { caption } = card.guestsIn;
    return { ...card, guestsIn: { ...card.guestsIn, caption: withoutYear(caption.split(" · ")[0] ?? "") === days.own ? until : `${caption} · ${until}` } };
  });
  await pause();
  const busy = cards.length > CARDS_AT_MOST;
  const numbers = busy ? new Map(cards.map((card, index) => [card.bookingId, index + 1])) : null;
  if (board.rows.length > 0) await drawBoard(flow, day, board, numbers, pause);
  if (cards.length > 0) {
    if (busy) await eventRows(flow, day, cards, pause);
    else await drawLanes(flow, pause, [await cardRows(doc, cards, pause)]);
    flow.y += SECTION_GAP;
  }
  // An event on its second day has no card and no sheet here, yet its guests are in the house: the lists say where its own are.
  if (cards.length > 0 || beganEarlier(day).length > 0) {
    await keepInView(flow, day, pause);
    await people(flow, day, pause);
  }
  return { firstPage: flow.firstPage, lastPage: flow.firstPage + flow.pages - 1 };
}

/**
 * The cover's footers, on its own pages: which day, whether each event's
 * sheet follows, and which page of the cover when it runs to more than one.
 */
export function dayCoverFooters(doc: Doc, day: HallkeeperDay, firstPage: number, lastPage: number, sheetsFollow: boolean): void {
  const count = lastPage - firstPage + 1;
  const which = `The day at ${day.venue.name} · ${coverDay(day, "short")}`;
  const follows = sheetsFollow ? "Each event's own sheet follows" : "No event sheets follow";
  for (let index = firstPage; index <= lastPage; index++) {
    doc.switchToPage(index);
    const y = PAGE.footerTop;
    hairline(doc, X, y - 7, X + W, INK.rule, 0.5);
    const page = count > 1 ? `Cover ${String(index - firstPage + 1)} of ${String(count)}` : null;
    const pageW = page === null ? 0 : textWidth(doc, TYPE.footerStrong, page);
    if (page !== null) drawLine(doc, TYPE.footerStrong, page, X + W - pageW, y);
    const followsX = X + W - pageW - (page === null ? 0 : 14) - textWidth(doc, TYPE.footerStrong, follows);
    drawLine(doc, TYPE.footerStrong, follows, followsX, y);
    drawLine(doc, TYPE.footer, cut(doc, TYPE.footer, which, followsX - X - 20), X, y);
  }
  doc.switchToPage(lastPage);
}
