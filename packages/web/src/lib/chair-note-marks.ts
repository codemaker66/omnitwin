import { besideNumber, type ChairNote } from "@omnitwin/types";
import type { PlanPoint, ProjectedFootprint, ProjectedFrozenPlan } from "./hallkeeper-frozen-plan.js";

// ---------------------------------------------------------------------------
// The numbers of the notes on guests' chairs, on the plan as a page draws it.
//
// Somebody reads "Sesame allergy" and has to see which chair. On a phone a
// chair in a large hall is seven pixels wide and a number that can be read is
// eighteen, so the number stands beside its chair, on free ground, and a line
// leads from it to the chair.
//
// The plan is a thousand units wide on every screen. What has to be read or
// pressed is therefore measured in pixels here, and turned into units by the
// size that the plan is really drawn at.
// ---------------------------------------------------------------------------

/** A number's digits, in pixels: the size that the list beside the plan has. */
export const NOTE_DIGITS_PX = 13;
/** The plate that a number stands on. */
const PLATE_PX = 18;
/** Tabular figures of Inter SemiBold are 0.64 of their size wide. */
const DIGIT_WIDTH_PX = NOTE_DIGITS_PX * 0.64;
/** What a plate leaves free at the two ends of its digits together. */
const PLATE_ENDS_PX = 9;
/** Half the height of what a number without a plate takes up: its figures, and a pixel round them. */
const FIGURES_PX = NOTE_DIGITS_PX * 0.727 / 2 + 1;
/** What such a number leaves free to its left and its right together. */
const FIGURES_ENDS_PX = 3;
/** The ground that a finger can press. */
const PRESS_PX = 24;
/** The least of a line that is seen between a number and its chair. */
const LINE_PX = 4;
/** What a number leaves free round its own chair and round another that has a note. */
const CLEAR_PX = 1;

/** How many pixels a unit of the plan is wide on paper, where nothing measures it: A4, less the page's margins. */
export const ON_PAPER = 0.7;

/** The picture that numbers may stand on, in the plan's units: all of it but its edge and the metre bar's footer. */
const PICTURE = { left: 4, top: 4, right: 996, bottom: 596 } as const;

/** How the places round a chair are tried: this many ways round it, this much farther each time (twice as much once it is no longer near), as far as this. */
const WAYS = 32;
const STEP_PX = 3;
const NEAR_PX = 24;
const FARTHEST_PX = 72;
/** Tables that stand nearer to each other than this, in metres, are one table: trestles end to end, or back to back. */
const ONE_TABLE_M = 0.1;
/** With more numbers than this there is little free ground left to find, and half the ways and twice the step find it in a third of the time. */
const MANY = 60;
/** With names on more chairs than this, a hall with a name on every seat, there is no ground beside them for all their numbers: each stands on its chair. */
const NAMES_BESIDE = 12;
/** What may stand against a place beside a name's chair in such a hall, in the pixels of AGAINST: its own table's top, but no other number, chair or line. */
const NAMES_REACH = 100;
/** How much nearer to its chair a number on the table's side has to be than one on the outer side, at the most: twice this. */
const ASIDE_PX = 6;

/** What stands against a place, as so many pixels farther from the chair. A pixel beyond NEAR_PX counts five times: a table's top beside the chair is better than floor that has to be looked for. */
const AGAINST = {
  onTop: 60, // the top of the table that the chair stands nearest to, all its trestles, or staging
  nearerOther: 200, // it stands nearer to a chair with another note than to its own
  lineOverChair: 150,
  linesCross: 150,
  pressesMeet: 300,
  onOtherTable: 480, // more than the farthest free floor beside another guest: on a table it reads as that table's number
  coversPiece: 490, // a chair without a note, or a small piece
  lineOverNumber: 500, // its own line over another number, or it stands on another's line
  lineOverNotedChair: 600,
  coversNumber: 1000,
} as const;

/** Ground on the plan, in its own units. */
export interface PlanBox { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

export interface ChairNoteMark {
  readonly number: number;
  readonly note: string;
  readonly chair: ProjectedFootprint;
  /** The number's plate: a circle, or longer for more digits. */
  readonly plate: PlanBox;
  /** The ground round the plate that can be pressed. */
  readonly press: PlanBox;
  /** From the middle of the plate to the edge of the chair. */
  readonly line: { readonly from: PlanPoint; readonly to: PlanPoint };
  /** Whether it stands on its chair, with neither a plate nor a line to be drawn. */
  readonly onChair: boolean;
}

/** Whether the names among them are so many that their numbers stand on their chairs. */
export const namesOnTheirChairs = (notes: readonly ChairNote[]): boolean =>
  notes.reduce((sum, { name, chairs }) => (name === true ? sum + chairs.length : sum), 0) > NAMES_BESIDE;

/** Everything on the plan is a point, a line or a convex outline, and as much as `reach` round it. */
interface Ground { readonly edges: readonly (readonly [PlanPoint, PlanPoint])[]; readonly solid: boolean; readonly reach: number; readonly middle: PlanPoint; readonly farthest: number }

const stretch = (a: PlanPoint, b: PlanPoint, reach = 0): Ground =>
  ({ edges: [[a, b]], solid: false, reach, middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, farthest: reach + Math.hypot(b.x - a.x, b.y - a.y) / 2 });

const edgesOf = (corners: readonly PlanPoint[]): readonly (readonly [PlanPoint, PlanPoint])[] => corners.map((point, index) => [point, corners[(index + 1) % corners.length] ?? point]);

const groundOf = ({ object, center, corners, width, depth }: ProjectedFootprint): Ground => object.collisionType === "cylinder"
  ? stretch(center, center, Math.max(width, depth) / 2)
  : { edges: edgesOf(corners), solid: true, reach: 0, middle: center, farthest: Math.hypot(width, depth) / 2 };

/** On which side of the way from `a` to `b` a point lies. */
const side = (a: PlanPoint, b: PlanPoint, point: PlanPoint): number => (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x);

/** How far a point is from an edge, squared. */
function toEdge(point: PlanPoint, a: PlanPoint, b: PlanPoint): number {
  const x = b.x - a.x, y = b.y - a.y, length = x * x + y * y;
  const along = length === 0 ? 0 : Math.min(1, Math.max(0, ((point.x - a.x) * x + (point.y - a.y) * y) / length));
  const across = point.x - a.x - along * x, down = point.y - a.y - along * y;
  return across * across + down * down;
}

/** Whether the middle of `one` lies in `other`: two outlines with no edges that cross lie apart, or one in the other. */
const holds = (other: Ground, point: PlanPoint): boolean => other.solid
  && (other.edges.every(([a, b]) => side(a, b, point) >= 0) || other.edges.every(([a, b]) => side(a, b, point) <= 0));

/** What floats leave: two grounds that only touch do not lie on each other. */
const TOUCH = 1e-6;

/** How far a point is from a ground, and nought on it. */
const awayFrom = (point: PlanPoint, ground: Ground): number =>
  holds(ground, point) ? 0 : Math.max(0, Math.sqrt(Math.min(...ground.edges.map(([a, b]) => toEdge(point, a, b)))) - ground.reach);

/** Whether two grounds lie on each other, or nearer to each other than `gap`. */
function meet(one: Ground, other: Ground, gap = 0): boolean {
  const x = one.middle.x - other.middle.x, y = one.middle.y - other.middle.y, far = one.farthest + other.farthest + gap;
  if (x * x + y * y >= far * far) return false;
  if (holds(one, other.middle) || holds(other, one.middle)) return true;
  const near = Math.max(0, one.reach + other.reach + gap - TOUCH) ** 2;
  return one.edges.some(([a, b]) => other.edges.some(([c, d]) => (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0)
    || toEdge(a, c, d) < near || toEdge(b, c, d) < near || toEdge(c, a, b) < near || toEdge(d, a, b) < near));
}

/** The side of the squares that the plan is looked up by, in its own units. */
const SQUARE = 40;

/** What a plate whose middle is at a point can lie on: the pieces within `reach` of its square, looked up once for each square. */
function lookup<Piece extends { readonly ground: Ground }>(pieces: readonly Piece[], reach: number): (at: PlanPoint) => readonly Piece[] {
  const squares = new Map<number, readonly Piece[]>();
  return ({ x, y }) => {
    const across = Math.floor(x / SQUARE), down = Math.floor(y / SQUARE), key = across * 1000 + down;
    const known = squares.get(key);
    if (known !== undefined) return known;
    const middle = { x: (across + 0.5) * SQUARE, y: (down + 0.5) * SQUARE };
    const square = stretch(middle, middle, reach + SQUARE * Math.SQRT1_2);
    const found = pieces.filter(({ ground }) => Math.hypot(ground.middle.x - middle.x, ground.middle.y - middle.y) < ground.farthest + square.farthest);
    squares.set(key, found);
    return found;
  };
}

/** Where the way from a chair's middle to `to` leaves the chair. */
function edgeTowards({ object, center, corners, width, depth }: ProjectedFootprint, to: PlanPoint): PlanPoint {
  const x = to.x - center.x, y = to.y - center.y;
  if (object.collisionType === "cylinder") {
    // Round, or an ellipse that is turned as the piece is.
    const c = Math.cos(object.rotationY), s = Math.sin(object.rotationY);
    const part = 1 / Math.hypot((c * x - s * y) / (width / 2), (s * x + c * y) / (depth / 2));
    return { x: center.x + part * x, y: center.y + part * y };
  }
  for (const [a, b] of edgesOf(corners)) {
    const from = side(center, to, a), until = side(center, to, b);
    if (from === until || from * until > 0) continue;
    const along = from / (from - until);
    const at = { x: a.x + along * (b.x - a.x), y: a.y + along * (b.y - a.y) };
    if ((at.x - center.x) * x + (at.y - center.y) * y > 0) return at;
  }
  return center;
}

/** A plate's ground, or the ground round it: `half` is half the length by which it is longer than round. */
const plateGround = ({ x, y }: PlanPoint, half: number, reach: number): Ground => stretch({ x: x - half, y }, { x: x + half, y }, reach);
const boxOf = ({ x, y }: PlanPoint, half: number, reach: number): PlanBox => ({ left: x - half - reach, top: y - reach, right: x + half + reach, bottom: y + reach });

/**
 * A number for every chair at a table that has a note, each beside its chair,
 * with a line to it; in the order of the numbers. `scale` is how many pixels
 * wide a unit of the plan is drawn.
 *
 * A number stands as near to its chair as there is free floor, and else on the
 * top of the nearest table, on any of its trestles. On any other table it would read as that table's
 * number, so it goes there only where all the floor within reach is taken. It
 * never covers its own chair nor another that has a note. A chair without one,
 * or another number, it covers only where there is nothing else within reach.
 * The same plan at the same size always has the same places.
 *
 * Where there are names on so many chairs that there is no such ground
 * (namesOnTheirChairs), a name's number stands on its chair. Where it would
 * touch another there it stands beside it after all, if there is ground near
 * by, and else it is left out, as on the printed sheet (chairNamePlaces says
 * then where its chair is). Only there is it asked which name somebody looks
 * for: `sought` stands beside its chair, over the others, and none of them moves.
 */
export function chairNoteMarks(notes: readonly ChairNote[], plan: ProjectedFrozenPlan, scale: number, sought: string | null = null): readonly ChairNoteMark[] {
  const px = 1 / scale, plateReach = PLATE_PX / 2 * px, pressReach = PRESS_PX / 2 * px, clear = CLEAR_PX * px;
  const halfOf = (number: number): number => Math.max(0, DIGIT_WIDTH_PX * String(number).length + PLATE_ENDS_PX - PLATE_PX) / 2 * px;
  // A name typed on a seat is no note in the plan itself: what is said of a chair here is told by the notes.
  const many = namesOnTheirChairs(notes), onChairs = notes.filter(({ name }) => many && name === true), beside = notes.filter(({ name }) => !many || name !== true);
  const soughtName = onChairs.filter(({ note }) => note === sought);
  const said = new Map(beside.flatMap(({ note, chairs }) => chairs.map((chair) => [chair, note] as const)));
  const pieces = plan.objects.map((piece) => {
    const { category, objectId } = piece.object, chair = category === "chair", note = said.get(objectId) ?? piece.object.note;
    return { piece, ground: groundOf(piece), chair, note, noted: chair && note !== undefined, table: category === "table", top: category === "table" || category === "stage" };
  });
  const free = new Map<number, readonly PlanPoint[]>();
  /** Everywhere in the picture that a number of this length can stand without lying on a chair that has a note. */
  const anywhere = (half: number): readonly PlanPoint[] => {
    const known = free.get(half);
    if (known !== undefined) return known;
    const places: PlanPoint[] = [];
    for (let x = PICTURE.left + half + plateReach; x <= PICTURE.right - half - plateReach; x += STEP_PX * px) {
      for (let y = PICTURE.top + plateReach; y <= PICTURE.bottom - plateReach; y += STEP_PX * px) {
        const plate = plateGround({ x, y }, half, plateReach);
        if (!underPlate({ x, y }).some((piece) => piece.noted && meet(plate, piece.ground, clear))) places.push({ x, y });
      }
    }
    free.set(half, places);
    return places;
  };
  const coarser = beside.reduce((sum, { chairs }) => sum + chairs.length, 0) > MANY ? 2 : 1;
  const underPlate = lookup(pieces, Math.max(0, ...notes.map(({ number }) => halfOf(number))) + plateReach + clear);
  const tables = plan.objects.filter(({ object }) => object.category === "table").map(({ center }) => center);
  const placed: { readonly number: number; readonly note: string; readonly chair: ProjectedFootprint; readonly at: PlanPoint; readonly half: number; readonly reach: number; readonly onChair: boolean; readonly plate: Ground; readonly press: Ground; readonly line: Ground }[] = [];

  /** The best place near a chair for its number, of those that have less against them than `limit`. */
  const placeNear = (chair: ProjectedFootprint, half: number, limit: number, coarse: number): PlanPoint | null => {
    const { x, y } = chair.center;
    const reached = Math.hypot(chair.width, chair.depth) / 2 + 2 * (half + pressReach) + (LINE_PX + FARTHEST_PX) * px;
    const close = ({ middle, farthest }: Ground): boolean => Math.hypot(middle.x - x, middle.y - y) - farthest < reached;
    const otherChairs = pieces.filter((other) => other.chair && other.piece !== chair && close(other.ground));
    const others = placed.filter((other) => close(other.press) || close(other.line));
    // Only to place a number: at which table somebody sits, the plan does not say, and nothing here says it.
    const nearestTable = pieces.filter(({ table }) => table).map((table) => ({ table, far: awayFrom(chair.center, table.ground) })).sort((a, b) => a.far - b.far)[0]?.table;
    // As it grows it is gone through to its end: what touches a trestle of it is a part of it too.
    const itsTable = new Set(nearestTable === undefined ? [] : [nearestTable]);
    for (const part of itsTable) for (const other of pieces) if (other.table && meet(part.ground, other.ground, ONE_TABLE_M * plan.pointsPerMetre)) itsTable.add(other);
    const own = groundOf(chair), otherNotes = otherChairs.filter(({ note, noted }) => noted && note !== said.get(chair.object.objectId));
    // Away from its table first, as a guest's name is written round a table.
    const fromTable = tables.map((middle) => ({ x: x - middle.x, y: y - middle.y })).sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y))[0] ?? { x: 0, y: -1 };
    const away = Math.atan2(fromTable.y, fromTable.x);
    // Straight on, then a little to either side, and so round to the back.
    const ways = Array.from({ length: WAYS / coarse }, (_, way) => {
      const turn = (way % 2 === 0 ? -1 : 1) * Math.ceil(way / 2) * 2 * Math.PI * coarse / WAYS;
      const c = Math.cos(away + turn), s = Math.sin(away + turn), edge = edgeTowards(chair, { x: x + c, y: y + s });
      return { c, s, edge, nearest: LINE_PX * px + plateReach + half * Math.abs(c), aside: ASIDE_PX * (1 - Math.cos(turn)) };
    });
    let best: { readonly cost: number; readonly at: PlanPoint } | null = null;
    for (let out = 0; out <= FARTHEST_PX; out += coarse * (out < NEAR_PX ? STEP_PX : 2 * STEP_PX)) {
      const far = out + 4 * Math.max(0, out - NEAR_PX);
      if (far >= (best?.cost ?? limit)) break;
      for (const { c, s, edge, nearest, aside } of ways) {
        const most = best?.cost ?? limit, at = { x: edge.x + (nearest + out * px) * c, y: edge.y + (nearest + out * px) * s };
        let cost = far + aside;
        const box = boxOf(at, half, plateReach);
        if (cost >= most || box.left < PICTURE.left || box.top < PICTURE.top || box.right > PICTURE.right || box.bottom > PICTURE.bottom) continue;
        const plate = plateGround(at, half, plateReach);
        let onTop = 0;
        for (const other of underPlate(at)) {
          const never = other.noted || other.piece === chair;
          if (!meet(plate, other.ground, never ? clear : 0)) continue;
          if (other.top) onTop = Math.max(onTop, other.table && !itsTable.has(other) ? AGAINST.onOtherTable : AGAINST.onTop); else cost += never ? Infinity : AGAINST.coversPiece;
          if (cost >= most || never) break;
        }
        cost += onTop;
        if (cost >= most || cost === Infinity) continue;
        const line = stretch(edge, at), press = plateGround(at, half, pressReach);
        for (const other of others) {
          if (meet(plate, other.plate)) cost += AGAINST.coversNumber;
          else if (meet(press, other.press)) cost += AGAINST.pressesMeet;
          if (meet(plate, other.line) || meet(line, other.plate)) cost += AGAINST.lineOverNumber;
          else if (meet(line, other.line)) cost += AGAINST.linesCross;
          if (cost >= most) break;
        }
        if (cost >= most) continue;
        const toOwn = awayFrom(at, own);
        if (otherNotes.some(({ ground }) => awayFrom(at, ground) < toOwn)) cost += AGAINST.nearerOther;
        if (cost >= most) continue;
        for (const other of otherChairs) if (meet(line, other.ground)) cost += other.noted ? AGAINST.lineOverNotedChair : AGAINST.lineOverChair;
        if (cost < most) best = { cost, at };
      }
    }
    return best?.at ?? null;
  };

  /** The place of a number that is drawn in any case. */
  const placeFor = (chair: ProjectedFootprint, half: number): PlanPoint => {
    const near = placeNear(chair, half, Infinity, coarser), { x, y } = chair.center;
    if (near !== null) return near;
    // Among so many chairs with a note that every place near it lies on one: the nearest in the picture that does not, another number's only
    // where that is all there is. And where the picture is full it is drawn above its chair all the same.
    const nearest = [...anywhere(half)].sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y));
    return nearest.find((at) => !placed.some(({ plate }) => meet(plateGround(at, half, plateReach), plate))) ?? nearest[0] ?? { x, y: y - chair.depth };
  };

  const chairsOf = (chairs: readonly string[]): readonly ProjectedFootprint[] => plan.objects.filter(({ object }) => chairs.includes(object.objectId));
  const putBeside = ({ number, note }: ChairNote, chair: ProjectedFootprint, at: PlanPoint): void => {
    const half = halfOf(number);
    placed.push({ number, note, chair, at, half, reach: plateReach, onChair: false, plate: plateGround(at, half, plateReach), press: plateGround(at, half, pressReach), line: stretch(edgeTowards(chair, at), at) });
  };
  const place = (words: ChairNote): void => { for (const chair of chairsOf(words.chairs)) putBeside(words, chair, placeFor(chair, halfOf(words.number))); };
  beside.forEach(place);
  const numbered = placed.length;
  // First all that fit on their own chairs, so that none of them gives way to one that does not.
  const noRoom = onChairs.flatMap((words) => chairsOf(words.chairs).filter((chair) => {
    const { number, note } = words, reach = FIGURES_PX * px, half = Math.max(0, (DIGIT_WIDTH_PX * String(number).length + FIGURES_ENDS_PX) / 2 * px - reach);
    const at = chair.center, plate = plateGround(at, half, reach);
    if (placed.some((other) => meet(plate, other.plate) || (!other.onChair && meet(plate, other.line)))) return true;
    placed.push({ number, note, chair, at, half, reach, onChair: true, plate, press: plateGround(at, half, pressReach), line: stretch(at, at) });
    return false;
  }).map((chair) => ({ words, chair })));
  for (const { words, chair } of noRoom) {
    const at = placeNear(chair, halfOf(words.number), NAMES_REACH, 2);
    if (at !== null) putBeside(words, chair, at);
  }
  if (soughtName.length > 0) {
    const names = placed.splice(numbered);
    soughtName.forEach(place);
    const itsOwn = placed.slice(numbered);
    // What would lie under it, or under its line, makes room for it.
    placed.push(...names.filter(({ note, plate, line, onChair }) => note !== sought && !itsOwn.some((mark) => meet(plate, mark.plate) || meet(plate, mark.line) || (!onChair && meet(line, mark.plate)))));
  }
  return placed.map(({ number, note, chair, at, half, reach, onChair }, index): ChairNoteMark => {
    // Two numbers that stand close share the ground between them, so that neither takes the other's press.
    const apart = Math.min(...placed.map((other, n) => (n === index ? Infinity : Math.hypot(Math.max(0, Math.abs(other.at.x - at.x) - half - other.half), other.at.y - at.y))));
    return { number, note, chair, onChair, plate: boxOf(at, half, reach), press: boxOf(at, half, Math.max(reach, Math.min(pressReach, apart / 2))), line: { from: at, to: onChair ? at : edgeTowards(chair, at) } };
  });
}

/**
 * Where the chairs stand whose number the plan has no room for at this size:
 * each name with "right of 14", or whatever leads to it from the nearest chair
 * that has its number (besideNumber).
 */
export function chairNamePlaces(notes: readonly ChairNote[], plan: ProjectedFrozenPlan, scale: number): ReadonlyMap<string, string> {
  const places = new Map<string, string>();
  if (!namesOnTheirChairs(notes)) return places;
  const marks = chairNoteMarks(notes, plan, scale), drawn = new Set(marks.map(({ chair }) => chair.object.objectId));
  const numbered = marks.map(({ number, chair: { object: { x, z } } }) => ({ number, x, z })), chairs = plan.objects.map(({ object }) => object).filter(({ category }) => category === "chair");
  for (const { note, chairs: own } of notes) for (const chair of chairs.filter(({ objectId }) => own.includes(objectId) && !drawn.has(objectId))) {
    const place = besideNumber(chair, numbered, chairs), known = places.get(note);
    if (place !== null) places.set(note, known === undefined ? place : `${known} and ${place}`);
  }
  return places;
}
