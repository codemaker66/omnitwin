import type { HallkeeperFloorPlan } from "./hallkeeper-v2.js";
import { asTable, formatTableLabels, type ChairNote, type WordsAloneKind } from "./sheet-brief.js";
import { turnedCorners } from "./turned-footprint.js";

// ---------------------------------------------------------------------------
// The names on chairs as a seating list: a line for each table and each row.
//
// Whoever sets out place cards goes from table to table, or along a row. With
// a name on every seat a number for each would have to be looked for among a
// hundred, so the names are told by their place: the page, its print and the
// PDF read this one list. A chair whose table, row or place in it the plan
// cannot surely tell has none here: its name stands in the last part.
// ---------------------------------------------------------------------------

type Piece = HallkeeperFloorPlan["objects"][number];
type Line = SeatingPart["groups"][number];
/** A place on the floor, or a way across it, in metres: x to the east, z to the south. */
interface Spot { readonly x: number; readonly z: number }

/** One chair of a line. */
export interface Seat {
  /** Whether a clear gap comes before it: an aisle, or the place of a chair that is not there. */
  readonly gap: boolean;
  /** The number that the plan has for this chair, whose words are listed for themselves. */
  readonly number: number | null;
  /** The name on it, or "\u2013" for a chair without one in this list. Empty where nobody typed a name beside a note. */
  readonly says: string;
  /** The words on the chair as the notes have them, by which the plan finds it. Null for a chair without a name in this list. */
  readonly note: string | null;
}

/**
 * All tables, one block of rows, or the names whose place cannot be told:
 * `says` is how its lines are read. A line is a table or a row, and its chairs
 * in the order in which somebody comes to them.
 */
export interface SeatingPart { readonly heading: string | null; readonly says: string; readonly groups: readonly { readonly title: string; readonly seats: readonly Seat[] }[] }

// In metres. A chair is at a table whose edge is no farther from its middle than this: there is no room for a second one behind it.
const AT_TABLE_M = 0.75;
/** How much farther another table may be and still be as near; and tables nearer to each other than this are one: trestles end to end. */
const AS_NEAR_M = 0.1;
/** The least floor between two rows of tables. */
const TABLE_ROWS_APART_M = 0.6;
/** Two chairs stand abreast with no more between them, forward, than this: whoever counts along a row counts both. */
const ABREAST_M = 0.3;
/** How far the next chair of a block can be, beside a chair and behind it. Fewer than so many that stand together are loose chairs. */
const NEXT_BESIDE_M = 1.3;
const NEXT_BEHIND_M = 1.6;
const LEAST_BLOCK = 4;
/** Two blocks face one way, but for this much; so do the chairs that surely are one block; and a row turned as a whole still faces the wall that the others do. */
const ONE_WAY = 3 * Math.PI / 180;
const NEXT_TURN = 10 * Math.PI / 180;
const SAME_WALL = Math.PI / 3;
/** A row is a line on the floor, where at least two chairs stand as near to one line as this. No two rows are nearer than a chair is deep. */
const ONE_LINE_M = 0.1;
const CHAIR_DEEP_M = 0.4;
/** A chair stands in the line of a row up to this part of the way to the next one, or of a metre where they are farther apart. Farther off it, but nearer than this many metres, nobody can say. */
const IN_LINE = 0.4;
const CLEAR_OF_LINE_M = 0.6;
/** So many usual steps from one chair to the next are a gap. */
const GAP = 1.6;
/** Guests of one table sit no farther apart than this. */
const ROUND_ONE_TABLE_M = 3;

const AS_DRAWN = "as the plan is drawn, north at the top";

const dot = (a: Spot, b: Spot): number => a.x * b.x + a.z * b.z;
const wayTo = (from: Spot, to: Spot): Spot => ({ x: to.x - from.x, z: to.z - from.z });
const apart = (a: Spot, b: Spot): number => Math.hypot(b.x - a.x, b.z - a.z);
const extent = (values: readonly number[]): readonly [number, number] => [Math.min(...values), Math.max(...values)];
const median = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)] ?? 1;
const middleOf = (spots: readonly Spot[]): Spot => {
  const [west, east] = extent(spots.map(({ x }) => x)), [north, south] = extent(spots.map(({ z }) => z));
  return { x: (west + east) / 2, z: (north + south) / 2 };
};
/** The way a chair faces: one that is not turned faces north. */
const facing = ({ rotationY }: Piece): Spot => ({ x: -Math.sin(rotationY), z: -Math.cos(rotationY) });
const turned = (a: Piece, b: Piece): number => Math.acos(Math.min(1, dot(facing(a), facing(b))));
const isRound = ({ collisionType }: Piece): boolean => collisionType === "cylinder";
const reachOf = ({ widthM, depthM, scale }: Piece): number => Math.max(widthM, depthM) * scale / 2;

/** The point of a table that is nearest to a place, which is the place itself where that is on the table. */
function nearestOn(table: Piece, place: Spot): Spot {
  const to = wayTo(table, place), far = Math.hypot(to.x, to.z);
  if (isRound(table)) { const part = Math.min(1, reachOf(table) / Math.max(far, 1e-9)); return { x: table.x + to.x * part, z: table.z + to.z * part }; }
  const c = Math.cos(table.rotationY), s = Math.sin(table.rotationY), within = (value: number, size: number): number => Math.min(size, Math.max(-size, value));
  const across = within(c * to.x - s * to.z, table.widthM * table.scale / 2), down = within(s * to.x + c * to.z, table.depthM * table.scale / 2);
  return { x: table.x + c * across + s * down, z: table.z - s * across + c * down };
}
const toTable = (parts: readonly Piece[], place: Spot): Spot => parts.map((part) => nearestOn(part, place)).reduce((best, spot) => (apart(place, spot) < apart(place, best) ? spot : best));

/** The room between two tables. Of two that do not lie on each other a corner of one is nearest to the other. */
const between = (a: Piece, b: Piece): number => Math.min(...([[a, b], [b, a]] as const).flatMap(([one, other]) =>
  (isRound(one) ? [apart(one, nearestOn(other, one)) - reachOf(one)] : turnedCorners(one).map((corner) => apart(corner, nearestOn(other, corner))))));

/** What hangs together, each linked with another of its group. */
function joined<Item>(all: readonly Item[], linked: (a: Item, b: Item) => boolean): readonly (readonly Item[])[] {
  const left = new Set(all);
  return all.flatMap((first) => {
    if (!left.delete(first)) return [];
    const group = [first];
    // It grows while it is gone through.
    for (const one of group) for (const other of left) if (linked(one, other)) { left.delete(other); group.push(other); }
    return [group];
  });
}

/** Tables in rows from the north, each with clear floor before the next. Null where one row runs into another. */
function inRows<Table>(all: readonly Table[], down: (table: Table) => number): readonly (readonly Table[])[] | null {
  const rows: { readonly from: number; to: number; readonly items: Table[] }[] = [];
  for (const { item, at } of all.map((one) => ({ item: one, at: down(one) })).sort((one, other) => one.at - other.at)) {
    const last = rows.at(-1);
    if (last === undefined || at - last.to > TABLE_ROWS_APART_M) rows.push({ from: at, to: at, items: [item] });
    else { last.to = at; last.items.push(item); }
  }
  return rows.every(({ from, to }) => to - from <= TABLE_ROWS_APART_M) ? rows.map(({ items }) => items) : null;
}

/** The wall that a way leads to, or the corner where it leads between two. */
function wallAt({ x, z }: Spot): string {
  const down = z < 0 ? "north" : "south", across = x < 0 ? "west" : "east", less = Math.min(Math.abs(x), Math.abs(z)), more = Math.max(Math.abs(x), Math.abs(z));
  return less > 0.8 * more ? `${down}-${across} corner` : `${Math.abs(z) === more ? down : across} wall`;
}

/**
 * The chairs round a table as somebody comes to them who goes round it
 * clockwise, outside it and, of a horseshoe, inside it. Null where one stands
 * so that going round leads to it by no one way, or two ways to begin differ.
 */
function roundTable(parts: readonly Piece[], chairs: readonly Piece[]): readonly (readonly Piece[])[] | null {
  const [first] = parts;
  if (first === undefined) return null;
  // The corners of the whole table, turned as its first part is.
  const c = Math.cos(first.rotationY), s = Math.sin(first.rotationY), own = ({ x, z }: Spot): Spot => ({ x: c * x - s * z, z: s * x + c * z }), back = ({ x, z }: Spot): Spot => ({ x: c * x + s * z, z: c * z - s * x });
  const ends = parts.flatMap((part) => turnedCorners(part).map(own)), xs = ends.map(({ x }) => x), zs = ends.map(({ z }) => z);
  const corners = [Math.min(...xs), Math.max(...xs)].flatMap((x) => [Math.min(...zs), Math.max(...zs)].map((z) => back({ x, z })));
  const middle = middleOf(corners), clockwise = (to: Spot): number => Math.atan2(to.x - middle.x, middle.z - to.z);
  const inside = new Set(parts.length === 1 ? [] : chairs.filter((chair) => dot(facing(chair), wayTo(middle, chair)) > 0));
  // Nothing of the table lies between its middle and a chair inside it, nor beyond the edge at which one outside it stands.
  const clear = parts.length === 1 || chairs.every((chair) => {
    const edge = toTable(parts, chair), way = wayTo(middle, edge), [from, until] = inside.has(chair) ? [0, 1] : [1, 3];
    return Array.from({ length: 40 }, (_, n) => from + (until - from) * (n + 0.5) / 40).every((part) => { const at = { x: middle.x + way.x * part, z: middle.z + way.z * part }; return apart(at, toTable(parts, at)) > 1e-3; });
  });
  if (!clear) return null;
  const topLeft = Math.min(...corners.map(({ x, z }) => x + z));
  // A chair that stands a hair before the north is at the north. Of a slanted table two corners can be the top left one.
  const starts = parts.length === 1 && isRound(first) ? [-Math.PI / 24] : corners.filter(({ x, z }) => x + z < topLeft + 0.3).map((corner) => clockwise(corner) - 0.01);
  const orders = starts.map((start) => {
    const passed = (chair: Piece): number => (clockwise(toTable(parts, chair)) - start + 4 * Math.PI) % (2 * Math.PI);
    return [...chairs].sort((a, b) => passed(a) - passed(b));
  });
  const [order = []] = orders;
  return orders.every((other) => other.every((chair, n) => chair === order[n])) ? [order.filter((chair) => !inside.has(chair)), order.filter((chair) => inside.has(chair))] : null;
}

/** Whether one chair stands beside another as the first is turned, or behind it, and no farther off than the next one of a block. */
function abreast(a: Piece, b: Piece): boolean {
  const front = facing(a), to = wayTo(a, b);
  return Math.abs(dot(front, to)) <= ABREAST_M && Math.abs(front.x * to.z - front.z * to.x) <= NEXT_BESIDE_M;
}
function behind(a: Piece, b: Piece): boolean {
  const front = facing(a), to = wayTo(a, b);
  return Math.abs(dot(front, to)) <= NEXT_BEHIND_M && Math.abs(front.x * to.z - front.z * to.x) <= NEXT_BESIDE_M / 3;
}
const alike = (a: Piece, b: Piece): boolean => turned(a, b) <= NEXT_TURN;

/** One of these chairs that faces the way of most of them. */
function leadOf(chairs: readonly Piece[]): Piece {
  const ways = [...new Map(chairs.map((chair) => [chair.rotationY, chair])).values()].map((chair) => ({ chair, count: chairs.filter(({ rotationY }) => rotationY === chair.rotationY).length }));
  return ways.map(({ chair, count }) => ({ chair, count, alike: ways.reduce((sum, other) => (turned(chair, other.chair) <= ONE_WAY ? sum + other.count : sum), 0) }))
    .reduce((most, one) => (one.alike > most.alike || (one.alike === most.alike && one.count > most.count) ? one : most)).chair;
}

/** Rows of chairs, the first at the wall that they face, each as somebody walks along it. */
interface Block { readonly rows: readonly (readonly Piece[])[]; readonly gaps: ReadonlySet<Piece>; readonly wall: string; readonly end: string; readonly says: string }

/**
 * The rows of a block. Which chairs surely are one, all turned one way, says
 * where its rows stand. Then the floor decides: every chair of the plan that
 * stands in the line of a row, between its ends or as the next one beyond
 * them, is of that row, whichever way it is turned and whatever table is near;
 * and so is one across an aisle that looks where the row does. Whoever counts
 * along the row counts it.
 *
 * Null where a chair may be of a row and may be not: a name that leads to the
 * next guest's chair is worse than none. Where the sides of an aisle cannot be
 * told as one, each is tried by itself and has its own heading.
 */
function blockOf(parts: readonly (readonly Piece[])[], chairs: readonly Piece[], atTable: (chair: Piece) => boolean, inBlock: ReadonlySet<Piece>): Block | null {
  const sure = new Set(parts.flat()), lead = leadOf([...sure]), front = facing(lead), across = Math.abs(front.z) >= 0.5, way = (across ? -front.z : front.x) < 0 ? { x: front.z, z: -front.x } : { x: -front.z, z: front.x };
  const along = (spot: Spot): number => dot(way, spot), back = (spot: Spot): number => -dot(front, spot);
  /** At a table, and not of a row that only stands near one: that looks where the block does, and nobody else sits round the table. */
  const seated = new Set(chairs.filter((chair) => atTable(chair) && (!alike(chair, lead) || chairs.some((other) => atTable(other) && turned(other, lead) > SAME_WALL && apart(chair, other) < ROUND_ONE_TABLE_M))));

  // A row that is turned as a whole, or stands behind a long table, is one too: what faces the same wall before, behind and between these chairs.
  const [west, east] = extent([...sure].map(along));
  const standing = chairs.filter((chair) => sure.has(chair) || (!seated.has(chair) && turned(chair, lead) <= SAME_WALL && along(chair) >= west && along(chair) <= east));
  const at = standing.map(back).sort((a, b) => a - b), lines: number[] = [];
  for (const one of at) {
    const near = at.filter((other) => Math.abs(other - one) <= ONE_LINE_M);
    if (near.length > 1 && one - (lines.at(-1) ?? -Infinity) >= CHAIR_DEEP_M) lines.push(median(near));
  }
  if (lines.length === 0) return null;
  const depths = lines.slice(1).map((line, n) => line - (lines[n] ?? line)), usual = median(depths);
  /** Whether a chair stands in the line of this row: near to it, and much nearer than to the next. */
  const inLine = (chair: Piece, n: number): boolean => { const off = back(chair) - (lines[n] ?? 0); return Math.abs(off) <= IN_LINE * Math.min(1, (off < 0 ? depths[n - 1] : depths[n]) ?? usual); };

  const found = lines.map((_, n) => standing.filter((chair) => inLine(chair, n)));
  const stepsOf = (row: readonly Piece[]): readonly number[] => row.slice(1).map((chair, n) => along(chair) - along(row[n] ?? chair)), inOrder = (row: readonly Piece[]): readonly Piece[] => [...row].sort((a, b) => along(a) - along(b));
  const step = GAP * median(found.flatMap((row) => stepsOf(inOrder(row))));
  let [from, to] = extent(found.flat().map(along)), others = chairs.filter((chair) => !found.some((row) => row.includes(chair)));
  /** Whether a chair is between the ends of the block, or no farther beyond them than the next one stands. */
  const reaches = (chair: Piece): boolean => along(chair) >= from - step && along(chair) <= to + step;
  /** One that looks to the same wall is of its row across any aisle, but for one of another block or at a table. */
  const overAisle = (chair: Piece): boolean => (!inBlock.has(chair) || sure.has(chair)) && !seated.has(chair) && turned(chair, lead) <= SAME_WALL;
  // With each that joins, the block can end farther out.
  for (let were = Infinity; others.length < were; [from, to] = extent(found.flat().map(along))) {
    were = others.length;
    others = others.filter((chair) => {
      const row = found.find((_, n) => inLine(chair, n));
      if (row === undefined || !(reaches(chair) || overAisle(chair))) return true;
      row.push(chair);
      return false;
    });
  }
  const rows = found.map(inOrder), counted = new Set(rows.flat());

  // Two lines that are near and share no place across are one row of which some were pushed forward: nobody could say which row comes next.
  if (rows.some((row, n) => (depths[n - 1] ?? 1) < 1 && !row.some((chair) => rows[n - 1]?.some((other) => Math.abs(along(chair) - along(other)) < ABREAST_M) === true))) return null;
  // Of two parts side by side no row of one may stand between two rows of the other: whoever counts would count it in.
  if (parts.some((part) => {
    const [left, right] = extent(part.map(along)), own = rows.flatMap((row, n) => (row.some((chair) => along(chair) >= left && along(chair) <= right) ? [n] : []));
    return (own.at(-1) ?? 0) - (own[0] ?? 0) >= own.length;
  })) return null;
  // The guard: counted once more from the plan alone. In the line of a printed row stands no chair but its own, and none so near to it that nobody could say, but for one that sits at a table. And most of them look the way that the rows are told by.
  const told = [...counted].filter((chair) => alike(chair, lead)).length * 2 >= counted.size && rows.every((row) => {
    const line = median(row.map(back));
    return stepsOf(row).every((one) => one >= ABREAST_M / 2) && chairs.every((chair) => counted.has(chair) || Math.abs(back(chair) - line) >= (seated.has(chair) ? ABREAST_M : CLEAR_OF_LINE_M) || !reaches(chair));
  });
  if (!told) return null;
  const last = lines.at(-1) ?? 0, apartFromRows = chairs.some((chair) => !counted.has(chair) && (!inBlock.has(chair) || sure.has(chair)) && back(chair) < last && reaches(chair));
  const end = across ? "left" : "top", wall = wallAt(front);
  return {
    rows, wall, end, gaps: new Set(rows.flatMap((row) => stepsOf(row).flatMap((one, n) => (one > step ? row.slice(n + 1, n + 2) : [])))),
    says: `Rows from the ${wall}, names from ${across ? "left to right" : "top to bottom"}, ${AS_DRAWN}.${apartFromRows ? " A chair that stands alone, at a table or turned another way is no row of its own." : ""}`,
  };
}

/** A name on paper, where none is torn between two lines but one that is too long for that. */
const wholeName = (name: string): string => (name.length > 36 ? name : name.replaceAll(" ", "\u00A0"));
/** A line of the list for paper: its chairs, what stands between them, and where one is whose number the plan has no room for. */
export const seatsWritten = (seats: readonly Seat[], places?: ReadonlyMap<string, string>): string => seats.map(({ number, says, note }, n) => `${wholeName([number ?? "", says].join(" ").trim())}${places?.has(note ?? "") === true ? ` ${wholeName(`(${places.get(note ?? "") ?? ""})`)}` : ""}${n === seats.length - 1 ? "" : seats[n + 1]?.gap === true ? "\u00A0| " : "\u00A0\u00B7 "}`).join("");

/** A table or a row as somebody goes along it: `said` is where the chair of a count stands, in words that need no list. */
interface Way { readonly title: string; readonly order: readonly Piece[]; readonly gaps?: ReadonlySet<Piece>; readonly said: (count: number) => string }
interface WayPart { readonly heading: string | null; readonly says: string; readonly rows: boolean; readonly ways: readonly Way[] }

const nth = (count: number): string => `${String(count)}${(/1\d$/u.test(String(count)) ? undefined : ["th", "st", "nd", "rd"][count % 10]) ?? "th"}`;
const small = (words: string): string => words.slice(0, 1).toLowerCase() + words.slice(1);

/** Every table and every row of a plan whose chairs can surely be counted. A chair is in one of them at the most. */
function waysOf({ objects }: Pick<HallkeeperFloorPlan, "objects">): readonly WayPart[] {
  const chairs = objects.filter(({ category }) => category === "chair");
  // The tables, each by its number or its name, and else by its place on the floor.
  const tables = joined(objects.filter(({ category }) => category === "table"), (a, b) => between(a, b) < AS_NEAR_M)
    .map((parts) => ({ parts, name: formatTableLabels(parts.flatMap(({ label }) => (label === undefined ? [] : [asTable(label)]))) }));
  const tableRows = inRows(tables, ({ parts }) => middleOf(parts).z);
  const placeOf = (table: typeof tables[number]): string | null => {
    const row = (tableRows ?? []).findIndex((all) => all.includes(table));
    return row < 0 ? null : `row ${String(row + 1)}, table ${String([...(tableRows?.[row] ?? [])].sort((a, b) => middleOf(a.parts).x - middleOf(b.parts).x).indexOf(table) + 1)}`;
  };
  const byPlace = new Set(tables.filter(({ name }) => name === "" || tables.filter((other) => other.name === name).length > 1));
  const titleOf = (table: typeof tables[number]): string | null => {
    const place = byPlace.has(table) ? placeOf(table) : "";
    return place === null ? null : place === "" ? table.name : table.name === "" ? `R${place.slice(1)}` : `${table.name} (${place})`;
  };
  /** Where a chair stands beside a table: at that one, or at two that are as near. */
  const beside = new Map(chairs.flatMap((chair) => {
    const near = tables.map((table) => ({ table, edge: toTable(table.parts, chair) })).map((one) => ({ ...one, far: apart(chair, one.edge) })).sort((a, b) => a.far - b.far), [nearest] = near;
    if (nearest === undefined || nearest.far > AT_TABLE_M) return [];
    return [[chair, { tables: near.filter(({ far }) => far <= nearest.far + AS_NEAR_M).map(({ table }) => table), faces: dot(facing(chair), wayTo(chair, nearest.edge)) >= nearest.far / 2 }] as const];
  }));

  // Chairs that somebody set round a table and never turned to it are no rows.
  const atTable = (chair: Piece): boolean => beside.get(chair)?.faces === true;
  const straight = joined(chairs.filter((chair) => !atTable(chair)), (a, b) => alike(a, b) && (abreast(a, b) || behind(a, b))).filter((all) => all.length >= LEAST_BLOCK && all.filter((chair) => beside.has(chair)).length * 2 <= all.length);
  const inBlock = new Set(straight.flat()), counted = new Set<Piece>(), block = (parts: readonly (readonly Piece[])[]): Block | null => blockOf(parts, chairs, atTable, inBlock);
  const blocks = joined(straight.map((all) => ({ all, lead: leadOf(all) })), (a, b) => turned(a.lead, b.lead) <= ONE_WAY).map((same) => same.map(({ all }) => all))
    .flatMap((parts) => { const whole = block(parts); return whole !== null || parts.length === 1 ? [{ own: parts.flat(), whole }] : parts.map((one) => ({ own: one, whole: block([one]) })); })
    .sort((a, b) => b.own.length - a.own.length)
    // A few that are all in the rows of a larger block are no block, and none is counted twice.
    .flatMap(({ own, whole }) => {
      if (own.every((chair) => counted.has(chair))) return [];
      const rows = whole?.rows.flat() ?? [], twice = rows.some((chair) => counted.has(chair));
      if (!twice) for (const chair of rows) counted.add(chair);
      return [{ middle: middleOf(own), block: twice ? null : whole }];
    });
  // One that cannot be told stands on the floor all the same: the others have a heading beside it.
  const centre = middleOf(blocks.map(({ middle }) => middle)), headingOf = (middle: Spot): string => (apart(centre, middle) < 1 ? "Block in the middle" : `Block at the ${wallAt(wayTo(centre, middle))}`);
  const told = blocks.flatMap((one) => (one.block === null || blocks.some((other) => other !== one && headingOf(other.middle) === headingOf(one.middle)) ? [] : [{ ...one.block, heading: blocks.length === 1 ? null : headingOf(one.middle) }]));
  const inRow = new Set(told.flatMap(({ rows }) => rows.flat()));

  /** The chairs of a table as somebody comes to them, or null where others that face it, or go on beside them in a row that is not told, would be counted in. */
  const roundIt = ({ parts }: typeof tables[number], own: readonly Piece[]): readonly (readonly Piece[])[] | null => {
    if (chairs.some((chair) => !inRow.has(chair) && own.some((one) => abreast(chair, one) && (inBlock.has(chair) || (!beside.has(chair) && turned(one, chair) <= SAME_WALL))))) return null;
    const others = [...beside].filter(([chair, { faces, tables: [nearest] }]) => faces && nearest?.parts === parts && inRow.has(chair)).map(([chair]) => chair);
    const order = roundTable(parts, [...own, ...others])?.map((side) => ({ side: side.filter((chair) => own.includes(chair)), all: side }));
    return order?.every(({ side, all }) => side.every((chair, n) => all[n] === chair)) === true ? order.map(({ side }) => side) : null;
  };
  const atTables = joined([...beside].filter(([chair, { faces }]) => !inRow.has(chair) && (faces || !inBlock.has(chair))), ([, a], [, b]) => a.tables.length === b.tables.length && a.tables.every((table) => b.tables.includes(table)));
  const alone: Way[] = [], shared: Way[] = [];
  for (const group of atTables) {
    const own = group.map(([chair]) => chair), at = group[0]?.[1].tables ?? [], [table] = at, titles = at.map(titleOf).sort((a, b) => (a ?? "").localeCompare(b ?? "", "en-GB", { numeric: true }));
    if (table === undefined || titles.includes(null)) continue;
    if (at.length === 1) {
      const start = table.parts.length === 1 && table.parts.every(isRound) ? "the north" : "its top left corner";
      for (const [n, order] of (roundIt(table, own) ?? []).entries()) {
        const title = `${titles[0] ?? ""}${n === 0 ? "" : ", inside"}`;
        if (n === 0 || order.length > 0) alone.push({ title, order, said: (count) => `${title}, ${nth(count)} clockwise from ${start}` });
      }
    } else if (own.length === 1) {
      const numbers = titles.map((title) => /^Table (\d+)$/u.exec(title ?? "")?.[1]), title = `Between ${numbers.includes(undefined) ? titles.join(" and ") : `tables ${numbers.join(" and ")}`}`;
      shared.push({ title, order: own, said: () => small(title) });
    }
  }
  const rounds = tables.filter(({ parts: [first, ...more] }) => first !== undefined && more.length === 0 && isRound(first)).length;
  const from = [...(rounds > 0 ? ["from the north"] : []), ...(rounds < tables.length ? [`from its top left corner${rounds > 0 ? " where it is not round" : ""}`] : [])].join(", and ");
  return [
    { heading: null, rows: false, ways: [...alone.sort((a, b) => a.title.localeCompare(b.title, "en-GB", { numeric: true })), ...shared],
      says: `Clockwise round each table ${from}, ${AS_DRAWN}.${byPlace.size === 0 ? "" : " A table without a number, or with another's, is told by its place: rows of tables from the north wall, each from left to right."}` },
    ...told.map(({ heading, says, rows, gaps, wall, end }) => ({ heading, says, rows: true, ways: rows.map((order, n): Way => ({
      title: `Row ${String(n + 1)}`, order, gaps, said: (count) => `${heading === null ? "" : `${small(heading)}, `}row ${String(n + 1)} from the ${wall}, ${nth(count)} from the ${end}`,
    })) })),
  ];
}

/** Where each chair stands that is at a table or in a row, by the same count: "row 2 from the north wall, 5th from the left". */
export function chairPlaces(plan: Pick<HallkeeperFloorPlan, "objects">): ReadonlyMap<string, string> {
  return new Map(waysOf(plan).flatMap(({ ways }) => ways.flatMap(({ order, said }) => order.map((chair, n) => [chair.objectId, said(n + 1)] as const))));
}

/**
 * The words of one kind on chairs, as they are listed for paper: in one run by
 * their numbers, or by their place where the plan has none for them
 * (sheetNoteMarkers). Then each chair that has them stands in it once.
 */
export function chairSeating(plan: Pick<HallkeeperFloorPlan, "objects"> | null | undefined, notes: readonly ChairNote[], kind: WordsAloneKind): readonly SeatingPart[] {
  const own = notes.filter((entry) => entry.kind === kind), listed = new Map(own.flatMap(({ note, chairs }) => chairs.map((chair) => [chair, note] as const)));
  if (plan === null || plan === undefined || own.length === 0) return [];
  if (own.every(({ number }) => number !== undefined)) return [{ heading: null, says: "", groups: [{ title: "", seats: own.map(({ number = null, note }) => ({ gap: false, number, says: note, note })) }] }];
  const numbered = new Map(notes.filter(({ number }) => number !== undefined).flatMap((entry) => entry.chairs.map((chair) => [chair, entry] as const)));

  const line = ({ title, order, gaps }: Pick<Way, "title" | "order" | "gaps">): Line => {
    const seats = order.map((chair, n): Seat => {
      const name = listed.get(chair.objectId), other = numbered.get(chair.objectId), gap = n > 0 && gaps?.has(chair) === true;
      if (name !== undefined) return { gap, number: null, says: name, note: name };
      return other?.number === undefined ? { gap, number: null, says: "\u2013", note: null } : { gap, number: other.number, says: other.called ?? (other.kind === undefined ? "" : other.note), note: other.note };
    });
    // Behind the last name nobody has to count on.
    while (seats.at(-1)?.note === null) seats.pop();
    return { title, seats };
  };
  /** A part with its lines that have a name of this list, and what somebody has to know to read them. */
  const part = (heading: string | null, says: string, lines: readonly Line[], rows = false): SeatingPart[] => {
    const names = new Set(listed.values()), groups = lines.filter(({ seats }) => seats.some(({ note }) => note !== null && names.has(note))), seats = groups.flatMap((group) => group.seats), last = groups.at(-1);
    return last === undefined ? [] : [{ heading, groups, says: [
      says, ...(rows && lines.indexOf(last) >= groups.length ? ["A row without a name in this list is counted as well."] : []),
      ...(seats.some(({ note }) => note === null) ? ["A dash is a chair without a name in this list."] : []), ...(seats.some(({ gap }) => gap) ? ["An upright line is a gap in the row."] : []),
      ...(seats.some(({ number }) => number !== null) ? ["A number is the chair's on the plan: its words stand above."] : []),
    ].join(" ") }];
  };
  const ways = waysOf(plan), placed = new Set(ways.flatMap((one) => one.ways.flatMap(({ order }) => order)));
  const parts = ways.flatMap(({ heading, says, rows, ways: all }) => part(heading, says, all.map(line), rows));
  const rest = plan.objects.filter((piece) => piece.category === "chair" && !placed.has(piece) && listed.has(piece.objectId)).flatMap((chair) => line({ title: "", order: [chair] }).seats).sort((a, b) => a.says.localeCompare(b.says, "en-GB", { numeric: true }));
  return [...parts, ...part(parts.length === 0 ? null : `Other ${kind === "name" ? "names" : "words"} on chairs`, "In alphabetical order. The plan on the screen shows each one when it is searched for.", [{ title: "", seats: rest }])];
}
