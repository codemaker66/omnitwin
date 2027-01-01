import { besideNumber, chairPlaces, gangwaySpots, nameWithNote, planLabel, plateBox, platesApart, wordsAlone, type HallkeeperFloorPlan, type MarkedPlace, type PlatePoint } from "@omnitwin/types";
import { projectHallkeeperFloorPlan, type PlanViewport } from "../hallkeeper-floor-plan.js";
import { INK, TYPE, drawLine, inkBox, inkGlyphs, textWidth, type Doc, type InkRect, type TextStyle } from "./style.js";

// ---------------------------------------------------------------------------
// The room drawn from the layout's frozen catalogue footprints: one uniform
// scale, looking down, North at the top as the zone names have it. The
// planner's table names sit on their tables (or beside a piece too narrow
// for its name), and a piece that carries a planner's note wears the copper
// number its note has under its setup line. A tight gangway has its mark on a
// square plate, since a round one is a note's.
// ---------------------------------------------------------------------------

/** Space kept round the room for the wall names. */
export const WALL_BAND = 14;

const WALL_STYLE: TextStyle = { face: "Inter-Medium", size: 6.4, color: INK.quiet, tracking: 0.6, upper: true };

interface PieceStyle { readonly fill: string; readonly stroke: string; readonly weight: number }

function pieceStyle(category: string): PieceStyle {
  if (category === "chair") return { fill: "#ffffff", stroke: INK.chairLine, weight: 0.35 };
  if (category === "table") return { fill: INK.tableFill, stroke: INK.secondary, weight: 0.55 };
  if (category === "stage") return { fill: INK.stageFill, stroke: INK.edge, weight: 0.4 };
  return { fill: "#ffffff", stroke: INK.secondary, weight: 0.55 };
}

const markerStyle = (radius: number): TextStyle => ({ face: "Inter-SemiBold", size: radius * 1.25, color: INK.accent, tnum: true });

/** A note's number in its ring. That of a name, or of words that may be more than one, stands without: the notes are found among them. */
export function drawMarker(doc: Doc, number: number, cx: number, cy: number, radius = 4.8, ring = true): void {
  if (ring) doc.save().circle(cx, cy, radius).lineWidth(0.8).fillAndStroke("#ffffff", INK.accent).restore();
  const style = markerStyle(radius), text = String(number);
  drawLine(doc, style, text, cx - textWidth(doc, style, text) / 2, cy - radius * 0.62);
}

function tracePath(doc: Doc, points: readonly { readonly x: number; readonly y: number }[], closed = true): void {
  for (const [index, point] of points.entries()) {
    if (index === 0) doc.moveTo(point.x, point.y);
    else doc.lineTo(point.x, point.y);
  }
  if (closed) doc.closePath();
}

/** How far a care ring reaches beyond its table's own edge: past the chairs set round it. */
const RING_REACH_M = 0.7;

/** A planner's name too wide for its piece, set beside it instead: one size, on clear floor. */
const BESIDE_STYLE: TextStyle = { face: "Inter-SemiBold", size: 7, color: INK.primary };
/**
 * Inter SemiBold's vertical metrics in ems, from its own tables: the baseline
 * below the line's top, the capitals' height and the descenders' depth. A name
 * is measured on its glyphs' own ink (inkBox); these stand in only for a face
 * with no outlines to read.
 */
const INTER_SEMIBOLD = { ascender: 0.96875, capHeight: 0.7275, descender: 0.2412 } as const;
/** The space between a piece and the ink of a name set beside it. */
const BESIDE_GAP = 1.5;
/** The least floor those letters keep from every other piece, number and name: twice their gap to their own, so the name reads as its own piece's. */
const BESIDE_CLEAR = 2 * BESIDE_GAP;
/** The white under a name set beside its piece, round its letters. */
const BACKING_PAD = { x: 1, y: 0.5 } as const;
/** A note's copper number on the plan. */
const MARKER_R = 4.8;

/** A tight gangway's mark on the plan. */
const PLATE_STYLE: TextStyle = { face: "Inter-SemiBold", size: 6.4, color: INK.accent, tnum: true };
/** The plate round it, and the least floor between two of them. */
const PLATE = { height: 9, pad: 2.6, apart: 1 } as const;
/** Farther than this from its place, a plate is tied to it by a line. */
const PLATE_TIED = PLATE.height / 2;

interface Rect { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

type PlanDrawing = ReturnType<typeof projectHallkeeperFloorPlan>;
type PlanPiece = PlanDrawing["objects"][number];
const NONE: ReadonlySet<PlanPiece> = new Set();

/** A planner's name as it prints: its words, style and place, and the backing under it. */
interface PlanName { readonly text: string; readonly style: TextStyle; readonly x: number; readonly y: number; readonly backing: string; readonly rect: Rect }

function grown(rect: Rect, by: number): Rect {
  return { left: rect.left - by, top: rect.top - by, right: rect.right + by, bottom: rect.bottom + by };
}

/** How much ground two boxes may share and still only touch. */
const TOUCH = 0.1;

function overlaps(a: Rect, b: Rect): boolean {
  return a.left < b.right - TOUCH && b.left < a.right - TOUCH && a.top < b.bottom - TOUCH && b.top < a.bottom - TOUCH;
}

/** The page area a piece covers: its corners' box, or its circle's for a round piece. */
function extentOf(piece: PlanPiece): Rect {
  if (piece.object.collisionType === "cylinder") {
    const reach = Math.max(piece.width, piece.depth) / 2;
    return { left: piece.center.x - reach, top: piece.center.y - reach, right: piece.center.x + reach, bottom: piece.center.y + reach };
  }
  const xs = piece.corners.map((point) => point.x);
  const ys = piece.corners.map((point) => point.y);
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

/**
 * Whether a band `length` long across the page and `height` tall, centred on (x, y), lies on a box piece: inside
 * its four corners or on their edges, whichever way the piece is turned. A name's letters always run across the
 * page, so a piece turned a quarter round (a screen against a side wall) offers its short side to them.
 */
function bandOnBox(piece: PlanPiece, x: number, y: number, length: number, height: number): boolean {
  const band = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u = 0, v = 0]) => ({ x: x + u * length / 2, y: y + v * height / 2 }));
  // How far inside each edge each band corner lies, signed by the order the piece's corners turn in.
  const inside = piece.corners.flatMap((from, index) => {
    const to = piece.corners[(index + 1) % piece.corners.length] ?? from;
    const edge = Math.hypot(to.x - from.x, to.y - from.y);
    return edge === 0 ? [] : band.map((point) => ((to.x - from.x) * (point.y - from.y) - (to.y - from.y) * (point.x - from.x)) / edge);
  });
  return inside.every((reach) => reach >= -0.01) || inside.every((reach) => reach <= 0.01);
}

/** The least room between the numbers of two names: closer than this, "14" and "15" read as one. */
const NUMBERS_APART = { x: 2.4, y: 1.6 } as const;

/** The least way from the middle of one ring to the next, for two that do not touch: both of them, and the line they are drawn with. */
const RINGS_APART = 2 * MARKER_R + 0.8;

/** A copper number on the plan: whose, where, and the ground that it covers. One that had to leave its chair is tied to it by a line. */
interface PlanNumber { readonly number: number; readonly ring: boolean; readonly piece: PlanPiece; readonly at: PlatePoint; readonly rect: Rect; readonly tied: boolean }

/** How a number looks for floor beside its chair: so many ways round it, straight out from its table first, and so much farther each time. */
const ROUND_IT = { ways: 16, step: 2 } as const;
/** What stands against a place there, as so many points farther from the chair. A table's top has its own number, and the next chair its own guest. */
const AGAINST = { otherChair: 14, lineOverChair: 10, table: 22, lineOverDot: 40 } as const;
/** A line that comes nearer than this to the middle of another chair with words reads as that chair's: its own begins there with a dot. */
const DOT_REACH = 2.4;
/** How far a number goes for a place, and what it puts up with: over a row of chairs to the floor, before it is left out. */
const REACH = { farthest: 30, most: 90 } as const;

/** Whether the way from one point to another comes over a box. */
function crosses(from: PlatePoint, to: PlatePoint, rect: Rect): boolean {
  let enters = 0, leaves = 1;
  for (const [at, way, least, most] of [[from.x, to.x - from.x, rect.left, rect.right], [from.y, to.y - from.y, rect.top, rect.bottom]] as const) {
    if (Math.max(at, at + way) <= least || Math.min(at, at + way) >= most) return false;
    if (way === 0) continue;
    enters = Math.max(enters, Math.min((least - at) / way, (most - at) / way));
    leaves = Math.min(leaves, Math.max((least - at) / way, (most - at) / way));
  }
  return leaves - enters > 1e-6;
}

/** Whether two lines cross. */
function linesCross([a, b]: readonly [PlatePoint, PlatePoint], [c, d]: readonly [PlatePoint, PlatePoint]): boolean {
  const side = (from: PlatePoint, to: PlatePoint, point: PlatePoint): number => (to.x - from.x) * (point.y - from.y) - (to.y - from.y) * (point.x - from.x);
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

const apart = (a: PlatePoint, b: PlatePoint): number => Math.hypot(a.x - b.x, a.y - b.y);

/** How far a point is from the way between two others. */
function besideWay(point: PlatePoint, from: PlatePoint, to: PlatePoint): number {
  const x = to.x - from.x, y = to.y - from.y, length = x * x + y * y;
  const along = length === 0 ? 0 : Math.min(1, Math.max(0, ((point.x - from.x) * x + (point.y - from.y) * y) / length));
  return apart(point, { x: from.x + along * x, y: from.y + along * y });
}

/**
 * Where the copper numbers print, so that each says which chair it is.
 *
 * A note's number has a ring. It stands at the corner of its piece where no
 * other chair is nearer to it than the ring is wide, and else on its own
 * chair, in the middle: of a row, the next chair is as near as its own corner.
 * No two rings touch. Of a family side by side, each with a note, every other
 * one stands on its chair, and those between have theirs beside the row with a
 * line to the chair.
 *
 * Any other number stands on its chair without a ring. Where it would touch
 * another there, as beside a guest with a note or between two at a table, it
 * stands on the nearest floor beside its chair, with a line to it.
 *
 * The words of the fewest chairs have the first choice: an allergy comes before
 * "Reserved" on thirty. One that has no room there either is `leftOut`, and its
 * words in the list say where its chair is (planNumbersTold).
 */
function planNumbers(doc: Doc, drawing: PlanDrawing, markers: ReadonlyMap<string, number>): { readonly numbers: readonly PlanNumber[]; readonly leftOut: readonly PlanPiece[] } {
  const objects = drawing.objects.map(({ object }) => object), alone = wordsAlone({ objects }), beside = nameWithNote({ objects }), times = new Map<string, number>();
  const marked = drawing.objects.flatMap((piece) => {
    const { note } = piece.object, number = note === undefined ? undefined : markers.get(note);
    if (note === undefined || number === undefined) return [];
    // "Vegetarian" beside thirty names is one need, that thirty chairs have.
    const need = note.slice((beside.get(note)?.length ?? -2) + 2);
    times.set(need, (times.get(need) ?? 0) + 1);
    return [{ piece, number, need, ring: !alone.has(note) }];
  });
  marked.sort((a, b) => (times.get(a.need) ?? 0) - (times.get(b.need) ?? 0) || a.number - b.number);
  const worded = new Set(marked.map(({ piece }) => piece)), isChair = (piece: PlanPiece): boolean => piece.object.category === "chair";
  const floor = floorOf(drawing), around = drawing.objects.filter(({ object }) => object.category !== "stage").map((piece) => ({ piece, rect: extentOf(piece), chair: isChair(piece) }));
  const tables = around.filter(({ chair }) => !chair).map(({ piece }) => piece.center), chairs = around.filter(({ chair }) => chair).map(({ piece }) => piece);
  const style = markerStyle(MARKER_R);
  const sizeOf = ({ number, ring }: { readonly number: number; readonly ring: boolean }): { readonly width: number; readonly height: number } => (ring ? { width: RINGS_APART, height: RINGS_APART }
    : { width: textWidth(doc, style, String(number)) + NUMBERS_APART.x, height: style.size * INTER_SEMIBOLD.capHeight + NUMBERS_APART.y });
  const numbers: PlanNumber[] = [];
  /** The nearest floor beside a chair for its number, with the line that leads to it, or null where there is none. */
  const besideChair = ({ piece, number, ring }: typeof marked[number]): PlanNumber | null => {
    const { center } = piece, size = sizeOf({ number, ring });
    const near = around.filter((other) => other.piece !== piece && apart(other.piece.center, center) < 80).map((other) => ({ ...other, words: worded.has(other.piece) }));
    const table = [...tables].sort((a, b) => apart(a, center) - apart(b, center))[0];
    const out = table === undefined ? -Math.PI / 2 : Math.atan2(center.y - table.y, center.x - table.x);
    let best: { readonly cost: number; readonly at: PlatePoint; readonly rect: Rect } | null = null;
    for (let way = 0; way < ROUND_IT.ways; way += 1) {
      const turn = out + (way % 2 === 0 ? -1 : 1) * Math.ceil(way / 2) * 2 * Math.PI / ROUND_IT.ways, c = Math.cos(turn), s = Math.sin(turn);
      // The nearest that it can stand that way without lying on its own chair.
      const least = Math.min(Math.abs(c) < 1e-6 ? Infinity : (piece.width / 2 + size.width / 2) / Math.abs(c), Math.abs(s) < 1e-6 ? Infinity : (piece.width / 2 + size.height / 2) / Math.abs(s));
      for (let farther = 0; farther <= REACH.farthest; farther += ROUND_IT.step) {
        let cost = farther + way / 4;
        if (cost >= (best?.cost ?? REACH.most)) break;
        const at = { x: center.x + (least + farther) * c, y: center.y + (least + farther) * s }, rect = plateBox({ at, ...size });
        if (rect.left < floor.left || rect.right > floor.right || rect.top < floor.top || rect.bottom > floor.bottom) continue;
        if (numbers.some((other) => overlaps(rect, other.rect) || crosses(center, at, other.rect) || (other.tied && (crosses(other.piece.center, other.at, rect) || linesCross([center, at], [other.piece.center, other.at]))))) continue;
        for (const other of near) {
          if (overlaps(rect, other.rect)) cost += other.chair ? AGAINST.otherChair : AGAINST.table;
          if (other.chair && crosses(center, at, other.rect)) cost += AGAINST.lineOverChair;
          if (other.words && besideWay(other.piece.center, center, at) < DOT_REACH) cost += AGAINST.lineOverDot;
        }
        if (cost < (best?.cost ?? REACH.most)) best = { cost, at, rect };
      }
    }
    return best === null ? null : { number, ring, piece, at: best.at, rect: best.rect, tied: true };
  };
  const leftOut: PlanPiece[] = [];
  const putBeside = (all: readonly (typeof marked[number])[]): void => {
    for (const words of all) {
      const found = besideChair(words);
      if (found === null) leftOut.push(words.piece);
      else numbers.push(found);
    }
  };
  // The rings first, those of the tables before the chairs'. Then all that fit on their own chairs, so that none of them gives way to one that does not.
  const putRing = (words: typeof marked[number], at: PlatePoint): void => { numbers.push({ ...words, at, rect: plateBox({ at, ...sizeOf(words) }), tied: false }); };
  const cornerOf = ({ center, width, depth }: PlanPiece): PlatePoint => ({ x: center.x + width * 0.36 + 2, y: center.y - depth * 0.36 - 2 });
  const rings = marked.filter(({ ring }) => ring);
  for (const words of rings) if (!isChair(words.piece)) putRing(words, cornerOf(words.piece));
  putBeside(rings.filter((words) => {
    const { piece } = words, corner = cornerOf(piece);
    if (!isChair(piece)) return false;
    const at = [corner, piece.center].find((place) => (place === piece.center || chairs.every((other) => other === piece || apart(other.center, place) >= Math.max(2 * MARKER_R, apart(piece.center, place))))
      && numbers.every((other) => !other.ring || apart(other.at, place) >= RINGS_APART));
    if (at !== undefined) putRing(words, at);
    return at === undefined;
  }));
  putBeside(marked.filter((words) => {
    if (words.ring) return false;
    const at = words.piece.center, rect = plateBox({ at, ...sizeOf(words) });
    if (numbers.some((other) => overlaps(rect, other.rect) || (other.tied && crosses(other.piece.center, other.at, rect)))) return true;
    numbers.push({ ...words, at, rect, tied: false });
    return false;
  }));
  return { numbers, leftOut };
}

/** The ground that the numbers cover. */
function markerRects(doc: Doc, drawing: PlanDrawing, markers: ReadonlyMap<string, number>): readonly Rect[] {
  return planNumbers(doc, drawing, markers).numbers.map(({ rect }) => rect);
}

/** The room's floor as it is drawn, just inside its outline. */
function floorOf(drawing: PlanDrawing): Rect {
  const xs = drawing.outline.map((point) => point.x);
  const ys = drawing.outline.map((point) => point.y);
  return { left: Math.min(...xs) + 1, top: Math.min(...ys) + 1, right: Math.max(...xs) - 1, bottom: Math.max(...ys) - 1 };
}

/** A tight gangway's mark as it prints: its floor or its gap, and the plate, which may have had to stand aside. */
interface PlanMark { readonly mark: string; readonly at: PlatePoint; readonly points: readonly PlatePoint[]; readonly closed: boolean; readonly rect: Rect }

/**
 * Where each tight gangway's plate prints: on its place, clear of the notes'
 * numbers, of the names that stand on their pieces and of each other. A name
 * beside its piece has more than one place to go, so it makes room for them.
 */
function placeMarks(doc: Doc, plan: HallkeeperFloorPlan, drawing: PlanDrawing, markers: ReadonlyMap<string, number>, gangways: readonly MarkedPlace[]): readonly PlanMark[] {
  if (gangways.length === 0) return [];
  const marks = gangwaySpots(gangways, plan.objects).map(({ mark, location, centre }) => ({
    mark, at: drawing.project(centre), closed: location.kind === "polygon",
    points: (location.kind === "segment" ? [location.from, location.to] : location.points).map(drawing.project),
    size: { width: textWidth(doc, PLATE_STYLE, mark) + 2 * PLATE.pad, height: PLATE.height },
  }));
  const named = placeNames(doc, drawing, markers, false).placed.map((name) => name.rect);
  const spots = platesApart(marks.map(({ at, size }) => ({ at, width: size.width + PLATE.apart, height: size.height + PLATE.apart })), floorOf(drawing), [...markerRects(doc, drawing, markers), ...named]);
  return marks.map(({ size, ...mark }, index) => ({ ...mark, rect: plateBox({ at: spots[index] ?? mark.at, ...size }) }));
}

/**
 * The row a box piece stands in across the page, end to end with pieces of
 * its kind and depth that carry no name of their own (a top table's trestles),
 * or null for a round piece, an upright row or a piece standing alone.
 */
function rowAround(piece: PlanPiece, pieces: readonly PlanPiece[]): { readonly extent: Rect; readonly members: ReadonlySet<PlanPiece> } | null {
  if (piece.object.collisionType === "cylinder") return null;
  let extent = extentOf(piece);
  if (extent.right - extent.left < extent.bottom - extent.top) return null;
  const members = new Set<PlanPiece>([piece]);
  for (let grown = true; grown;) {
    grown = false;
    for (const other of pieces) {
      if (members.has(other) || other.object.category !== piece.object.category || other.object.collisionType === "cylinder") continue;
      if ((other.object.label?.trim() ?? "").length > 0) continue;
      const own = extentOf(other);
      const inLine = Math.abs(own.top - extent.top) < 1 && Math.abs(own.bottom - extent.bottom) < 1;
      const touching = own.left <= extent.right + 2 && own.right >= extent.left - 2;
      if (!inLine || !touching) continue;
      extent = { ...extent, left: Math.min(extent.left, own.left), right: Math.max(extent.right, own.right) };
      members.add(other);
      grown = true;
    }
  }
  return members.size > 1 ? { extent, members } : null;
}

/**
 * Where a line's top goes for a name below (or above) its piece, read glyph by
 * glyph: each glyph that comes within BESIDE_GAP of a host (the piece, and the
 * row it stands in) across the page keeps that gap from it, straight down (or
 * up) where it stands over the host, the rest of the gap's reach where it
 * stands just beside. So no glyph comes nearer the host than BESIDE_GAP and
 * the nearest sits exactly that far: the letters over a narrow piece, unless a
 * deeper (or taller) letter just beside it is the nearest, when they may sit
 * up to about 3.4 pt from it. Null when no glyph comes that near across (the
 * piece under a gap between words).
 */
function lineBeside(glyphs: readonly InkRect[], x: number, hosts: readonly Rect[], side: "below" | "above"): number | null {
  let line: number | null = null;
  for (const host of hosts) {
    for (const glyph of glyphs) {
      const across = Math.max(host.left - (x + glyph.right), 0, x + glyph.left - host.right);
      if (across >= BESIDE_GAP) continue;
      const reach = Math.sqrt(BESIDE_GAP ** 2 - across ** 2);
      const y = side === "below" ? host.bottom + reach - glyph.top : host.top - reach - glyph.bottom;
      line = line === null ? y : side === "below" ? Math.max(line, y) : Math.min(line, y);
    }
  }
  return line;
}

/**
 * Where each planner's name prints. A name sits on its piece when it fits
 * there across the page, as names always run (bandOnBox), else along the
 * row its piece stands in (rowAround), still centred
 * over its own piece and clear of the copper numbers. With `beside`, a name
 * with neither sits just below, above, right or left of its piece, as a map
 * sets a name beside a narrow street: on floor clear of every other piece,
 * number and name by twice its gap to its own piece, so it never reads as a
 * neighbour's. A name with no such place is left off and returned (once, as
 * the planner wrote it), for the caption. `plates` is ground that the marks of
 * the tight gangways have.
 */
function placeNames(doc: Doc, drawing: PlanDrawing, markers: ReadonlyMap<string, number>, beside: boolean, plates: readonly Rect[] = []): { readonly placed: readonly PlanName[]; readonly leftOff: readonly string[] } {
  const floor = floorOf(drawing);
  const pieceRects = drawing.objects.map((piece) => ({ piece, rect: extentOf(piece) }));
  const taken: Rect[] = [...markerRects(doc, drawing, markers), ...plates];
  const clear = (rect: Rect, own: ReadonlySet<PlanPiece>): boolean =>
    !pieceRects.some((other) => !own.has(other.piece) && overlaps(other.rect, rect)) && !taken.some((other) => overlaps(other, rect));
  const placed: PlanName[] = [];
  const leftOff = new Set<string>();
  for (const piece of drawing.objects) {
    const label = piece.object.label?.trim() ?? "";
    if (label.length === 0 || piece.object.category === "chair") continue;
    const text = planLabel(label);
    const across = Math.min(piece.width, piece.depth);
    const style: TextStyle = { face: "Inter-SemiBold", size: Math.max(5.5, Math.min(9, across * 0.42)), color: INK.primary };
    const width = textWidth(doc, style, text);
    const { x: cx, y: cy } = piece.center;
    const onPiece = (middle: number): PlanName => {
      const rect = { left: middle - width / 2 - 1.5, top: cy - style.size * 0.6, right: middle + width / 2 + 1.5, bottom: cy + style.size * 0.6 };
      return { text, style, x: middle - width / 2, y: cy - style.size * 0.55, backing: pieceStyle(piece.object.category).fill, rect };
    };
    // On its piece where it fits across the page (with room to spare at its ends): inside a box piece's corners
    // however it is turned; a round piece is the same every way round.
    const fits = piece.object.collisionType === "cylinder"
      ? width <= Math.max(piece.width, piece.depth) * 0.92 && across >= style.size
      : bandOnBox(piece, cx, cy, width / 0.92, style.size);
    if (fits) {
      placed.push(onPiece(cx));
      continue;
    }
    // Along its row: from its own piece's middle, kept inside the row, sliding
    // clear of the copper numbers but never off its own piece, so a name at a
    // row's end names the end piece and not its neighbour.
    const row = rowAround(piece, drawing.objects);
    if (row !== null && across >= style.size) {
      const own = extentOf(piece);
      const middle = (row.extent.left + row.extent.right) / 2;
      const room = (row.extent.right - row.extent.left) * 0.92;
      const reach = room / 2 - width / 2 - 1.5;
      const start = Math.min(Math.max(cx, middle - reach), middle + reach);
      const shifts = Array.from({ length: 41 }, (_, step) => (step % 2 === 0 ? -1 : 1) * Math.ceil(step / 2) * 2);
      const name = shifts.map((shift) => onPiece(start + shift)).find((candidate) => {
        const centre = (candidate.rect.left + candidate.rect.right) / 2;
        return centre > own.left + 1 && centre < own.right - 1
          && candidate.rect.left >= middle - room / 2 && candidate.rect.right <= middle + room / 2 && clear(candidate.rect, row.members);
      });
      if (name !== undefined) {
        taken.push(name.rect);
        placed.push(name);
        continue;
      }
    }
    if (!beside) continue;
    // Measured on the name's own ink, not the white under it nor the face's
    // tallest and deepest letters: a name with no descenders above its piece
    // sits as near it as one with them, BESIDE_GAP from the piece's own edge.
    // Below and above, the ink is read glyph by glyph (lineBeside), so the
    // nearest letter, over a narrow piece or just beside it, keeps that gap,
    // not only the whole name's box.
    const size = BESIDE_STYLE.size;
    const ink = inkBox(doc, BESIDE_STYLE, text) ?? {
      left: 0, right: textWidth(doc, BESIDE_STYLE, text),
      top: (INTER_SEMIBOLD.ascender - INTER_SEMIBOLD.capHeight) * size, bottom: (INTER_SEMIBOLD.ascender + INTER_SEMIBOLD.descender) * size,
    };
    const glyphs = inkGlyphs(doc, BESIDE_STYLE, text) ?? [ink];
    const own = extentOf(piece);
    const ownRow: ReadonlySet<PlanPiece> = row?.members ?? new Set([piece]);
    const hosts = [...ownRow].map(extentOf);
    const middle = (own.left + own.right) / 2;
    const level = (own.top + own.bottom) / 2;
    const inkMiddle = (ink.left + ink.right) / 2;
    const inkLevel = (ink.top + ink.bottom) / 2;
    const centred = middle - inkMiddle;
    // Where the line's top-left goes for its ink to sit below, above, right or left of the piece.
    const corners: readonly { readonly x: number; readonly y: number; readonly side: "below" | "above" | "right" | "left" }[] = [
      { x: centred, y: lineBeside(glyphs, centred, hosts, "below") ?? own.bottom + BESIDE_GAP - ink.top, side: "below" },
      { x: centred, y: lineBeside(glyphs, centred, hosts, "above") ?? own.top - BESIDE_GAP - ink.bottom, side: "above" },
      { x: own.right + BESIDE_GAP - ink.left, y: level - inkLevel, side: "right" },
      { x: own.left - BESIDE_GAP - ink.right, y: level - inkLevel, side: "left" },
    ];
    // The white under a name below or above stops short of its piece: letters
    // off a narrow piece may reach past the piece's edge beside it, never onto
    // it. It stops half the piece's outline short of the edge, since the
    // outline is stroked astride the edge and the white fills after it (#443's
    // second review, HJ1).
    const outline = Math.max(...[...ownRow].map((member) => pieceStyle(member.object.category).weight));
    const edgeBelow = Math.max(...hosts.map((host) => host.bottom)) + outline / 2;
    const edgeAbove = Math.min(...hosts.map((host) => host.top)) - outline / 2;
    // Touching nothing, with clear floor round its ink but for its own piece
    // and the row it stands in: the full BESIDE_CLEAR, as overlaps forgives a touch.
    const choice = corners.map((at) => {
      const letters: Rect = { left: at.x + ink.left, top: at.y + ink.top, right: at.x + ink.right, bottom: at.y + ink.bottom };
      const backing: Rect = {
        left: letters.left - BACKING_PAD.x,
        top: at.side === "below" ? Math.max(letters.top - BACKING_PAD.y, edgeBelow) : letters.top - BACKING_PAD.y,
        right: letters.right + BACKING_PAD.x,
        bottom: at.side === "above" ? Math.min(letters.bottom + BACKING_PAD.y, edgeAbove) : letters.bottom + BACKING_PAD.y,
      };
      return { at, letters, backing };
    }).find(({ letters, backing }) => backing.left >= floor.left && backing.right <= floor.right && backing.top >= floor.top && backing.bottom <= floor.bottom
      && clear(backing, NONE) && clear(grown(letters, BESIDE_CLEAR + TOUCH), ownRow));
    if (choice === undefined) {
      leftOff.add(label);
      continue;
    }
    taken.push(choice.backing);
    placed.push({ text, style: BESIDE_STYLE, x: choice.at.x, y: choice.at.y, backing: "#ffffff", rect: choice.backing });
  }
  return { placed, leftOff: [...leftOff] };
}

/** The planner's names a plan drawn in a box this size has no room for, on their pieces or beside them. */
export function planNamesLeftOff(
  doc: Doc, plan: HallkeeperFloorPlan, width: number, height: number, markers: ReadonlyMap<string, number>, gangways: readonly MarkedPlace[] = [],
): readonly string[] {
  const drawing = projectHallkeeperFloorPlan(plan, { x: WALL_BAND, y: WALL_BAND, width: width - WALL_BAND * 2, height: height - WALL_BAND * 2 });
  return placeNames(doc, drawing, markers, true, placeMarks(doc, plan, drawing, markers, gangways).map(({ rect }) => rect)).leftOff;
}

/** The words of so many chairs without their number say where each is. Of more they say how many have it. */
const TOLD_ONE_BY_ONE = 3;

/**
 * What has to be said of the numbers on a plan drawn in a box this size: the
 * words on chairs that it has no room for, each with where its chair stands
 * ("right of 14", "row 2 from the north wall, 5th from the left"), and whether
 * a line leads from any number to its chair. A place is told from a number that
 * stands on its own chair and on no other: "left of 1" is no place where thirty
 * chairs have a 1.
 */
export function planNumbersTold(doc: Doc, plan: HallkeeperFloorPlan, width: number, height: number, markers: ReadonlyMap<string, number>): { readonly places: ReadonlyMap<string, string>; readonly lines: boolean } {
  const { numbers, leftOut } = planNumbers(doc, projectHallkeeperFloorPlan(plan, { x: WALL_BAND, y: WALL_BAND, width: width - WALL_BAND * 2, height: height - WALL_BAND * 2 }), markers);
  const lines = numbers.some(({ tied }) => tied);
  if (leftOut.length === 0) return { places: new Map(), lines };
  const having = (note: string | undefined): number => plan.objects.filter((piece) => piece.note === note).length;
  const once = numbers.flatMap(({ number, tied, piece: { object } }) => (!tied && object.category === "chair" && having(object.note) === 1 ? [{ number, x: object.x, z: object.z }] : []));
  const chairs = plan.objects.filter(({ category }) => category === "chair"), counted = chairPlaces(plan);
  return { lines, places: new Map([...new Set(leftOut.map(({ object }) => object.note))].flatMap((note) => {
    const without = leftOut.flatMap(({ object }) => (object.note === note ? [object] : [])), all = having(note);
    const told = without.length > TOLD_ONE_BY_ONE ? [] : without.map((chair) => besideNumber(chair, once, chairs, counted.get(chair.objectId)));
    const said = !told.includes(null) && new Set(told).size === without.length ? `${all > without.length ? "also " : ""}${told.join(" and ")}` : all === 1 ? "no room for its number on the plan" : `${String(all - without.length || "none")} of its ${String(all)} are on the plan`;
    return note === undefined ? [] : [[note, said] as const];
  })) };
}

/**
 * Draw the plan inside `box`, wall names in a band round it. A table whose
 * label is in `ringed` (the tables the care words name) wears a brick ring
 * round it and its chairs. With `beside`, a name too wide for its piece is
 * set beside it (placeNames). Each of `gangways`, the tight ones, has its mark
 * at its place (placeMarks). Returns the scale (for the scale bar) and
 * whether any planner's name was printed.
 */
export function drawSheetPlan(
  doc: Doc,
  plan: HallkeeperFloorPlan,
  box: PlanViewport,
  markers: ReadonlyMap<string, number>,
  ringed: ReadonlySet<string> = new Set(),
  beside = false,
  gangways: readonly MarkedPlace[] = [],
): { pointsPerMetre: number; named: boolean } {
  const drawing = projectHallkeeperFloorPlan(plan, {
    x: box.x + WALL_BAND, y: box.y + WALL_BAND, width: box.width - WALL_BAND * 2, height: box.height - WALL_BAND * 2,
  });

  doc.save();
  tracePath(doc, drawing.outline);
  doc.lineWidth(1.1).fillAndStroke("#ffffff", INK.secondary);
  doc.restore();

  // Staging and floor panels first, so tables and chairs set on them stay visible.
  const pieces = [...drawing.objects].sort((a, b) => Number(b.object.category === "stage") - Number(a.object.category === "stage"));
  for (const piece of pieces) {
    const style = pieceStyle(piece.object.category);
    doc.save().lineWidth(style.weight);
    if (piece.object.collisionType === "cylinder") {
      doc.rotate(-piece.object.rotationY * 180 / Math.PI, { origin: [piece.center.x, piece.center.y] });
      doc.ellipse(piece.center.x, piece.center.y, piece.width / 2, piece.depth / 2);
    } else {
      tracePath(doc, piece.corners);
    }
    doc.fillAndStroke(style.fill, style.stroke).restore();
  }

  for (const piece of drawing.objects) {
    const label = piece.object.label?.trim() ?? "";
    if (piece.object.category !== "table" || !ringed.has(label)) continue;
    const radius = Math.max(piece.width, piece.depth) / 2 + RING_REACH_M * drawing.pointsPerMetre;
    doc.save().circle(piece.center.x, piece.center.y, radius).lineWidth(1.1).strokeColor(INK.alert).stroke().restore();
  }

  const marks = placeMarks(doc, plan, drawing, markers, gangways);
  for (const { points, closed } of marks) {
    doc.save();
    tracePath(doc, points, closed);
    doc.lineWidth(1.1).lineCap("round").strokeColor(INK.accent).stroke().restore();
  }

  const names = placeNames(doc, drawing, markers, beside, marks.map(({ rect }) => rect));
  for (const name of names.placed) {
    // A backing (the table's own colour, or the floor's beside it) keeps the name legible over anything under it.
    doc.save().rect(name.rect.left, name.rect.top, name.rect.right - name.rect.left, name.rect.bottom - name.rect.top).fill(name.backing).restore();
    drawLine(doc, name.style, name.text, name.x, name.y);
  }

  const { numbers } = planNumbers(doc, drawing, markers);
  // The lines first, so that none runs through a number: from the middle of a chair to the edge of its number.
  for (const { piece: { center }, at, rect, tied, ring } of numbers) {
    if (!tied) continue;
    const x = at.x - center.x, y = at.y - center.y;
    const part = ring ? 1 - MARKER_R / Math.hypot(x, y) : 1 - Math.min(x === 0 ? Infinity : (rect.right - rect.left) / 2 / Math.abs(x), y === 0 ? Infinity : (rect.bottom - rect.top) / 2 / Math.abs(y));
    doc.save().moveTo(center.x, center.y).lineTo(center.x + x * part, center.y + y * part).lineWidth(0.5).strokeColor(INK.accent).stroke().restore();
    doc.save().circle(center.x, center.y, 0.9).fill(INK.accent).restore();
  }
  for (const { number, at, ring } of numbers) drawMarker(doc, number, at.x, at.y, MARKER_R, ring);

  for (const { at, rect } of marks) {
    const middle = { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 };
    if (Math.hypot(middle.x - at.x, middle.y - at.y) <= PLATE_TIED) continue;
    doc.save().moveTo(at.x, at.y).lineTo(middle.x, middle.y).lineWidth(0.6).strokeColor(INK.accent).stroke().restore();
  }
  // After every line, so that none of them crosses a mark.
  for (const { mark, rect } of marks) {
    doc.save().roundedRect(rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top, 1).lineWidth(0.8).fillAndStroke("#ffffff", INK.accent).restore();
    drawLine(doc, PLATE_STYLE, mark, rect.left + PLATE.pad, (rect.top + rect.bottom) / 2 - PLATE_STYLE.size * 0.62);
  }

  const xs = drawing.outline.map((point) => point.x);
  const ys = drawing.outline.map((point) => point.y);
  const left = Math.min(...xs); const right = Math.max(...xs);
  const top = Math.min(...ys); const bottom = Math.max(...ys);
  const middle = (left + right) / 2; const level = (top + bottom) / 2;
  drawLine(doc, WALL_STYLE, "North wall", middle - textWidth(doc, WALL_STYLE, "North wall") / 2, top - 10);
  drawLine(doc, WALL_STYLE, "South wall", middle - textWidth(doc, WALL_STYLE, "South wall") / 2, bottom + 4);
  for (const [name, x, turn] of [["West wall", left - 6, -90], ["East wall", right + 6, 90]] as const) {
    doc.save().rotate(turn, { origin: [x, level] });
    drawLine(doc, WALL_STYLE, name, x - textWidth(doc, WALL_STYLE, name) / 2, level - 3);
    doc.restore();
  }

  return { pointsPerMetre: drawing.pointsPerMetre, named: names.placed.length > 0 };
}

/** A bar of 1, 2 or 5 × 10ⁿ metres, at most 80 pt long, ending at `xRight`. */
export function drawScaleBar(doc: Doc, pointsPerMetre: number, xRight: number, y: number): void {
  if (!(pointsPerMetre > 0)) return;
  const longest = 80 / pointsPerMetre;
  const magnitude = 10 ** Math.floor(Math.log10(longest));
  const metres = ([5, 2, 1].find((step) => step * magnitude <= longest) ?? 1) * magnitude;
  const width = metres * pointsPerMetre;
  doc.save()
    .moveTo(xRight - width, y).lineTo(xRight, y)
    .moveTo(xRight - width, y - 2.5).lineTo(xRight - width, y + 2.5)
    .moveTo(xRight, y - 2.5).lineTo(xRight, y + 2.5)
    .lineWidth(0.6).strokeColor(INK.quiet).stroke().restore();
  const label = `${String(Number(metres.toPrecision(3)))} m`;
  drawLine(doc, TYPE.small, label, xRight - width - 4 - textWidth(doc, TYPE.small, label), y - 3.5);
}
