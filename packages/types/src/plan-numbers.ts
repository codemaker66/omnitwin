import { plateBox, type PlateBox, type PlatePoint } from "./gangway-marks.js";
import type { HallkeeperFloorPlan } from "./hallkeeper-v2.js";
import { nameWithNote, wordsAlone, type ChairNote } from "./sheet-brief.js";
import { turnedCorners } from "./turned-footprint.js";

// ---------------------------------------------------------------------------
// The numbers of the words on chairs, on a plan that is printed: where each
// stands, so that it says which chair it is. The PDF and the copy that the
// page prints draw them from here, in points, 72 to the inch.
//
// A number is only ever placed at the chair that has its words. Nothing here
// works out a table, a row or a place in one: people move chairs, and what was
// worked out from where they stand was wrong as soon as somebody had.
// ---------------------------------------------------------------------------

type Piece = HallkeeperFloorPlan["objects"][number];
/** A piece as it is drawn: its middle, its corners and its size, in points. */
export interface DrawnPiece { readonly object: Piece; readonly center: PlatePoint; readonly corners: readonly PlatePoint[]; readonly width: number; readonly depth: number }
export interface DrawnPlan<Drawn extends DrawnPiece = DrawnPiece> { readonly outline: readonly PlatePoint[]; readonly objects: readonly Drawn[] }

/** The walls as a drawing has them, from its top clockwise. */
export type PlanWalls = readonly [top: string, right: string, bottom: string, left: string];
export const WALLS_AS_SAVED: PlanWalls = ["North wall", "East wall", "South wall", "West wall"];
export const WALLS_TURNED: PlanWalls = ["West wall", "North wall", "East wall", "South wall"];

/** The room turned a quarter to the right, every piece with it. */
function turnedPlan(plan: HallkeeperFloorPlan): HallkeeperFloorPlan {
  const turn = <Point extends { readonly x: number; readonly z: number }>(point: Point): Point => ({ ...point, x: -point.z, z: point.x });
  return { ...plan, outline: plan.outline.map(turn), objects: plan.objects.map((piece) => ({ ...turn(piece), rotationY: piece.rotationY - Math.PI / 2 })) };
}

/** A metre of the room on the seating plan, in points, at the most: chairs that stand 40 cm apart have room for a number of three figures each. */
const SEATING_SCALE = 36;

/** The room in points from its own top left corner, and how much of the paper it takes. What stands outside it is drawn there. */
export function planInPoints(plan: HallkeeperFloorPlan, scale: number): DrawnPlan & { readonly width: number; readonly height: number } {
  const corners = plan.objects.map(turnedCorners), all = [...plan.outline, ...corners.flat()], xs = all.map(({ x }) => x), zs = all.map(({ z }) => z);
  const left = Math.min(...xs), top = Math.min(...zs), at = ({ x, z }: { readonly x: number; readonly z: number }): PlatePoint => ({ x: (x - left) * scale, y: (z - top) * scale });
  return {
    outline: plan.outline.map(at), width: (Math.max(...xs) - left) * scale, height: (Math.max(...zs) - top) * scale,
    objects: plan.objects.map((object, n) => ({ object, center: at(object), corners: (corners[n] ?? []).map(at), width: object.widthM * object.scale * scale, depth: object.depthM * object.scale * scale })),
  };
}

/**
 * The seating plan: the room as large as the paper lets it be, for a number on
 * every chair, and no larger than the numbers need. A long room is turned a
 * quarter where that makes it clearly larger.
 */
export function seatingPlanFor(plan: HallkeeperFloorPlan, paper: { readonly width: number; readonly height: number }): { readonly plan: HallkeeperFloorPlan; readonly walls: PlanWalls; readonly scale: number } {
  const room = planInPoints(plan, 1), scaleOf = (width: number, height: number): number => Math.min(SEATING_SCALE, paper.width / width, paper.height / height);
  const upright = scaleOf(room.width, room.height), turned = scaleOf(room.height, room.width);
  return turned > upright * 1.05 ? { plan: turnedPlan(plan), walls: WALLS_TURNED, scale: turned } : { plan, walls: WALLS_AS_SAVED, scale: upright };
}

/** A note's number in its ring on paper, and the size of all numbers there. */
export const RING_R = 4.8;
export const PLAN_DIGITS = 6;
/** How wide a figure of Inter SemiBold is and how tall, in parts of its size. They all have one width. */
const FIGURE = { wide: 0.64, tall: 0.7275 } as const;
/** The least room between the numbers of two names: closer than this, "14" and "15" read as one. */
const NUMBERS_APART = { x: 2.4, y: 1.6 } as const;
/** The least way from the middle of one ring to the next, for two that do not touch: both of them, and the line they are drawn with. */
const RINGS_APART = 2 * RING_R + 0.8;

/** A number on the plan: whose, where, and the ground that it covers. One that had to leave its chair is tied to it by a line. */
export interface PlanNumber<Drawn extends DrawnPiece = DrawnPiece> { readonly number: number; readonly ring: boolean; readonly piece: Drawn; readonly at: PlatePoint; readonly rect: PlateBox; readonly tied: boolean }

/** How a number looks for floor beside its chair: so many ways round it, straight out from its table first, and so much farther each time. */
const ROUND_IT = { ways: 16, step: 2 } as const;
/** What stands against a place there, as so many points farther from the chair. A table's top has its own number, and the next chair its own guest. */
const AGAINST = { otherChair: 14, lineOverChair: 10, table: 22 } as const;
/** A line that comes nearer than this to the middle of another chair with words reads as that chair's, whose own begins there with a dot, and so does a number that stands there. Neither is ever drawn. */
const DOT_REACH = { line: 2.4, number: 3.5 } as const;
/** How far a number goes for a place, and what it puts up with: over a row of chairs to the floor, before it is left out. */
const REACH = { farthest: 30, most: 90 } as const;

/** How much ground two boxes may share and still only touch. */
const TOUCH = 0.1;
/** Whether two boxes lie on each other. */
export const boxesMeet = (a: PlateBox, b: PlateBox): boolean => a.left < b.right - TOUCH && b.left < a.right - TOUCH && a.top < b.bottom - TOUCH && b.top < a.bottom - TOUCH;

/** The ground that a piece covers: its corners' box, or its circle's for a round piece. */
export function drawnExtent({ object, center, corners, width, depth }: DrawnPiece): PlateBox {
  if (object.collisionType === "cylinder") return plateBox({ at: center, width: Math.max(width, depth), height: Math.max(width, depth) });
  const xs = corners.map(({ x }) => x), ys = corners.map(({ y }) => y);
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

/** The room's floor as it is drawn, just inside its outline. */
export function drawnFloor({ outline }: DrawnPlan): PlateBox {
  const xs = outline.map(({ x }) => x), ys = outline.map(({ y }) => y);
  return { left: Math.min(...xs) + 1, top: Math.min(...ys) + 1, right: Math.max(...xs) - 1, bottom: Math.max(...ys) - 1 };
}

/** Whether the way from one point to another comes over a box. */
function crosses(from: PlatePoint, to: PlatePoint, rect: PlateBox): boolean {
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

/** Whether a ring there touches a piece as it is drawn, turned or not: its middle is inside the outline, or an edge comes within its reach and a point more, so that the gap is seen. */
function ringTouches({ corners }: DrawnPiece, at: PlatePoint): boolean {
  const edges = corners.map((from, n) => [from, corners[(n + 1) % corners.length] ?? from] as const);
  const sides = new Set(edges.map(([from, to]) => (to.x - from.x) * (at.y - from.y) - (to.y - from.y) * (at.x - from.x) > 0));
  return sides.size === 1 || edges.some(([from, to]) => besideWay(at, from, to) < RING_R + 1);
}

/**
 * Where the copper numbers print, so that each says which chair it is.
 *
 * A note's number has a ring. It stands at the corner of its piece where it
 * touches no other chair, and else in the middle of its chair: in a row, the
 * next chair begins at that corner.
 * No two rings touch. Of a family side by side, each with a note, every other
 * one stands on its chair, and those between have theirs beside the row with a
 * line to the chair. A table's ring takes the first of its corners that leaves
 * the guests at it with words of their own the room for theirs.
 *
 * On the seating plan, which is drawn so large that a chair holds its number,
 * the chair itself comes first for a ring as well (`onChairs`).
 *
 * Any other number stands on its chair without a ring. Where it would touch
 * another there, as beside a guest with a note or between two at a table, it
 * stands on the nearest floor beside its chair, with a line to it.
 *
 * The words of the fewest chairs have the first choice: an allergy comes before
 * "Reserved" on thirty. One that has no room there either is `leftOut`, and
 * whoever draws the plan says so.
 */
export function planNumbers<Drawn extends DrawnPiece>(drawing: DrawnPlan<Drawn>, markers: ReadonlyMap<string, number>, onChairs = false): { readonly numbers: readonly PlanNumber<Drawn>[]; readonly leftOut: readonly Drawn[] } {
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
  const worded = new Set(marked.map(({ piece }) => piece)), isChair = (piece: Drawn): boolean => piece.object.category === "chair";
  const floor = drawnFloor(drawing), around = drawing.objects.filter(({ object }) => object.category !== "stage").map((piece) => ({ piece, rect: drawnExtent(piece), chair: isChair(piece) }));
  const tables = around.filter(({ chair }) => !chair).map(({ piece }) => piece.center), chairs = around.filter(({ chair }) => chair).map(({ piece }) => piece);
  const sizeOf = ({ number, ring }: { readonly number: number; readonly ring: boolean }): { readonly width: number; readonly height: number } => (ring ? { width: RINGS_APART, height: RINGS_APART }
    : { width: String(number).length * PLAN_DIGITS * FIGURE.wide + NUMBERS_APART.x, height: PLAN_DIGITS * FIGURE.tall + NUMBERS_APART.y });
  const numbers: PlanNumber<Drawn>[] = [];
  /** The nearest floor beside a chair for its number, with the line that leads to it, or null where there is none. */
  const besideChair = ({ piece, number, ring }: typeof marked[number]): PlanNumber<Drawn> | null => {
    const { center } = piece, size = sizeOf({ number, ring });
    const near = around.filter((other) => other.piece !== piece && apart(other.piece.center, center) < 80).map((other) => ({ ...other, words: worded.has(other.piece) }));
    const table = [...tables].sort((a, b) => apart(a, center) - apart(b, center))[0];
    const out = table === undefined ? -Math.PI / 2 : Math.atan2(center.y - table.y, center.x - table.x);
    let best: { readonly cost: number; readonly at: PlatePoint; readonly rect: PlateBox } | null = null;
    for (let way = 0; way < ROUND_IT.ways; way += 1) {
      const turn = out + (way % 2 === 0 ? -1 : 1) * Math.ceil(way / 2) * 2 * Math.PI / ROUND_IT.ways, c = Math.cos(turn), s = Math.sin(turn);
      // The nearest that it can stand that way without lying on its own chair.
      const least = Math.min(Math.abs(c) < 1e-6 ? Infinity : (piece.width / 2 + size.width / 2) / Math.abs(c), Math.abs(s) < 1e-6 ? Infinity : (piece.width / 2 + size.height / 2) / Math.abs(s));
      for (let farther = 0; farther <= REACH.farthest; farther += ROUND_IT.step) {
        let cost = farther + way / 4;
        if (cost >= (best?.cost ?? REACH.most)) break;
        const at = { x: center.x + (least + farther) * c, y: center.y + (least + farther) * s }, rect = plateBox({ at, ...size });
        if (rect.left < floor.left || rect.right > floor.right || rect.top < floor.top || rect.bottom > floor.bottom) continue;
        if (numbers.some((other) => boxesMeet(rect, other.rect) || crosses(center, at, other.rect) || (other.tied && (crosses(other.piece.center, other.at, rect) || linesCross([center, at], [other.piece.center, other.at]))))) continue;
        for (const other of near) {
          if (boxesMeet(rect, other.rect)) cost += other.chair ? AGAINST.otherChair : AGAINST.table;
          if (other.chair && crosses(center, at, other.rect)) cost += AGAINST.lineOverChair;
          if (other.words && (besideWay(other.piece.center, center, at) < DOT_REACH.line || apart(other.piece.center, at) < DOT_REACH.number)) cost = Infinity;
        }
        if (cost < (best?.cost ?? REACH.most)) best = { cost, at, rect };
      }
    }
    return best === null ? null : { number, ring, piece, at: best.at, rect: best.rect, tied: true };
  };
  const leftOut: Drawn[] = [];
  const putBeside = (all: readonly (typeof marked[number])[]): void => {
    for (const words of all) {
      const found = besideChair(words);
      if (found === null) leftOut.push(words.piece);
      else numbers.push(found);
    }
  };
  // The rings first, those of the tables before the chairs'. Then all that fit on their own chairs, so that none of them gives way to one that does not.
  const putRing = (words: typeof marked[number], at: PlatePoint): void => { numbers.push({ ...words, at, rect: plateBox({ at, ...sizeOf(words) }), tied: false }); };
  const cornerOf = ({ center, width, depth }: Drawn): PlatePoint => ({ x: center.x + width * 0.36 + 2, y: center.y - depth * 0.36 - 2 });
  const rings = marked.filter(({ ring }) => ring), guests = marked.filter(({ piece }) => isChair(piece));
  for (const words of rings) {
    if (isChair(words.piece)) continue;
    const { center, width, depth } = words.piece, first = cornerOf(words.piece), x = width * 0.36 + 2, y = depth * 0.36 + 2;
    const corners = [first, { x: center.x + x, y: center.y + y }, { x: center.x - x, y: center.y + y }, { x: center.x - x, y: first.y }];
    putRing(words, corners.find((corner) => guests.every(({ piece }) => apart(piece.center, corner) >= RINGS_APART)) ?? first);
  }
  putBeside(rings.filter((words) => {
    const { piece } = words, corner = cornerOf(piece);
    if (!isChair(piece)) return false;
    const at = (onChairs ? [piece.center, corner] : [corner, piece.center]).find((place) => (place === piece.center || chairs.every((other) => other === piece || !ringTouches(other, place)))
      && numbers.every((other) => !other.ring || apart(other.at, place) >= RINGS_APART));
    if (at !== undefined) putRing(words, at);
    return at === undefined;
  }));
  putBeside(marked.filter((words) => {
    if (words.ring) return false;
    const at = words.piece.center, rect = plateBox({ at, ...sizeOf(words) });
    if (numbers.some((other) => boxesMeet(rect, other.rect) || (other.tied && crosses(other.piece.center, other.at, rect)))) return true;
    numbers.push({ ...words, at, rect, tied: false });
    return false;
  }));
  return { numbers, leftOut };
}

/** What is said under a seating plan, in the PDF and on the copy that the page prints. */
export function underSeatingPlan(entries: readonly ChairNote[], { numbers, leftOut }: ReturnType<typeof planNumbers>, walls: PlanWalls): readonly string[] {
  const missing = entries.filter(({ note }) => leftOut.some(({ object }) => object.note === note)).map(({ number }) => String(number));
  return [
    "Each number is at its chair, and its words are in the list after this plan.",
    ...(entries.some(({ kind }) => kind === undefined) ? ["A number in a ring is a note."] : []),
    ...(numbers.some(({ tied }) => tied) ? ["A line leads from a number to its chair."] : []),
    ...(walls === WALLS_AS_SAVED ? [] : ["The room is turned a quarter: its north wall is on the right."]),
    ...(missing.length === 0 ? [] : [`Not at every chair, for want of room: ${missing.join(", ")}. On the screen, the pin beside the words shows where they are.`]),
  ];
}

/** The line from the middle of a chair to the edge of its number, for one that is tied to it. */
export function lineToNumber({ piece: { center }, at, rect, ring }: PlanNumber): readonly [PlatePoint, PlatePoint] {
  const x = at.x - center.x, y = at.y - center.y;
  const part = ring ? 1 - RING_R / Math.hypot(x, y) : 1 - Math.min(x === 0 ? Infinity : (rect.right - rect.left) / 2 / Math.abs(x), y === 0 ? Infinity : (rect.bottom - rect.top) / 2 / Math.abs(y));
  return [center, { x: center.x + x * part, y: center.y + y * part }];
}
