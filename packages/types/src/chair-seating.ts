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
/** The least floor between two rows of chairs, and between two rows of tables. */
const ROWS_APART_M = 0.3;
const TABLE_ROWS_APART_M = 0.6;
/** How far the next chair of a block can be, beside a chair and behind it. Fewer than so many that stand together are loose chairs. */
const NEXT_BESIDE_M = 1.3;
const NEXT_BEHIND_M = 1.6;
const LEAST_BLOCK = 4;
/** Two blocks face one way, but for this much, and so do a chair and the next one of its row. */
const ONE_WAY = 3 * Math.PI / 180;
const NEXT_TURN = 10 * Math.PI / 180;

const AS_DRAWN = "as the plan is drawn, north at the top";

const dot = (a: Spot, b: Spot): number => a.x * b.x + a.z * b.z;
const wayTo = (from: Spot, to: Spot): Spot => ({ x: to.x - from.x, z: to.z - from.z });
const apart = (a: Spot, b: Spot): number => Math.hypot(b.x - a.x, b.z - a.z);
const middleOf = (spots: readonly Spot[]): Spot => {
  const xs = spots.map(({ x }) => x), zs = spots.map(({ z }) => z);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: (Math.min(...zs) + Math.max(...zs)) / 2 };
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

/** Rows along a way, the first first, each with clear floor before the next. Null where one runs into another, as curved ones do. */
function inRows<Item>(all: readonly Item[], along: (item: Item) => number, clear: number): readonly (readonly Item[])[] | null {
  const rows: { readonly from: number; to: number; readonly items: Item[] }[] = [];
  for (const { item, at } of all.map((one) => ({ item: one, at: along(one) })).sort((a, b) => a.at - b.at)) {
    const last = rows.at(-1);
    if (last === undefined || at - last.to > clear) rows.push({ from: at, to: at, items: [item] });
    else { last.to = at; last.items.push(item); }
  }
  return rows.every(({ from, to }) => to - from <= clear) ? rows.map(({ items }) => items) : null;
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

interface Block { readonly rows: readonly (readonly Piece[])[]; readonly says: string; readonly gaps: ReadonlySet<Piece>; readonly middle: Spot }

/** Straight rows of chairs that all face one way, counted from the wall that they face. Null where they are none. */
function blockOf(parts: readonly (readonly Piece[])[]): Block | null {
  const chairs = parts.flat(), [first] = chairs;
  if (first === undefined) return null;
  const front = facing(first), rows = inRows(chairs, (chair) => -dot(front, chair), ROWS_APART_M);
  if (rows === null || rows.filter((row) => row.length > 1).length * 2 < rows.length) return null;
  // Of two parts side by side no row of one may stand between two rows of the other: whoever counts would count it in.
  if (parts.some((part) => { const own = rows.flatMap((row, n) => (row.some((chair) => part.includes(chair)) ? [n] : [])); return (own.at(-1) ?? 0) - (own[0] ?? 0) >= own.length; })) return null;
  const across = Math.abs(front.z) >= 0.5, way = (across ? -front.z : front.x) < 0 ? { x: front.z, z: -front.x } : { x: -front.z, z: front.x };
  const inOrder = rows.map((row) => [...row].sort((a, b) => dot(way, a) - dot(way, b)));
  const steps = inOrder.flatMap((row) => row.slice(1).map((chair, n) => ({ chair, step: dot(way, wayTo(row[n] ?? chair, chair)) }))).sort((a, b) => a.step - b.step);
  const usual = steps[Math.floor((steps.length - 1) / 2)]?.step ?? 0;
  return {
    rows: inOrder, gaps: new Set(steps.filter(({ step }) => step > 1.6 * usual).map(({ chair }) => chair)), middle: middleOf(chairs),
    says: `Rows from the ${wallAt(front)}, names from ${across ? "left to right" : "top to bottom"}, ${AS_DRAWN}.`,
  };
}

/** A name on paper, where none is torn between two lines but one that is too long for that. */
const wholeName = (name: string): string => (name.length > 36 ? name : name.replaceAll(" ", "\u00A0"));
/** A line of the list for paper: its chairs, what stands between them, and where one is whose number the plan has no room for. */
export const seatsWritten = (seats: readonly Seat[], places?: ReadonlyMap<string, string>): string => seats.map(({ number, says, note }, n) => `${wholeName([number ?? "", says].join(" ").trim())}${places?.has(note ?? "") === true ? ` ${wholeName(`(${places.get(note ?? "") ?? ""})`)}` : ""}${n === seats.length - 1 ? "" : seats[n + 1]?.gap === true ? "\u00A0| " : "\u00A0\u00B7 "}`).join("");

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
  const chairs = plan.objects.filter(({ category }) => category === "chair"), placed = new Set<Piece>();

  const line = (title: string, order: readonly Piece[], gaps?: ReadonlySet<Piece>): Line => {
    const seats = order.map((chair, n): Seat => {
      placed.add(chair);
      const name = listed.get(chair.objectId), other = numbered.get(chair.objectId), gap = n > 0 && gaps?.has(chair) === true;
      if (name !== undefined) return { gap, number: null, says: name, note: name };
      return other?.number === undefined ? { gap, number: null, says: "\u2013", note: null } : { gap, number: other.number, says: other.called ?? (other.kind === undefined ? "" : other.note), note: other.note };
    });
    // Behind the last name nobody has to count on.
    while (seats.at(-1)?.note === null) seats.pop();
    return { title, seats };
  };
  /** A part with its lines that have a name of this list, and what somebody has to know to read them. */
  const part = (heading: string | null, says: string, lines: readonly Line[]): SeatingPart[] => {
    const names = new Set(listed.values()), groups = lines.filter(({ seats }) => seats.some(({ note }) => note !== null && names.has(note))), seats = groups.flatMap((group) => group.seats);
    return groups.length === 0 ? [] : [{ heading, groups, says: [
      says, ...(seats.some(({ note }) => note === null) ? ["A dash is a chair without a name in this list."] : []), ...(seats.some(({ gap }) => gap) ? ["An upright line is a gap in the row."] : []),
      ...(seats.some(({ number }) => number !== null) ? ["A number is the chair's on the plan: its words stand above."] : []),
    ].join(" ") }];
  };

  // The tables, each by its number or its name, and else by its place on the floor.
  const tables = joined(plan.objects.filter(({ category }) => category === "table"), (a, b) => between(a, b) < AS_NEAR_M)
    .map((parts) => ({ parts, name: formatTableLabels(parts.flatMap(({ label }) => (label === undefined ? [] : [asTable(label)]))) }));
  const tableRows = inRows(tables, ({ parts }) => middleOf(parts).z, TABLE_ROWS_APART_M);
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
  const linked = (a: Piece, b: Piece): boolean => {
    const front = facing(a), to = wayTo(a, b), ahead = Math.abs(dot(front, to)), aside = Math.abs(front.x * to.z - front.z * to.x);
    return ((ahead <= ROWS_APART_M && aside <= NEXT_BESIDE_M) || (ahead <= NEXT_BEHIND_M && aside <= NEXT_BESIDE_M / 3)) && turned(a, b) <= NEXT_TURN;
  };
  const oneWay = (a: Piece | undefined, b: Piece | undefined): boolean => a !== undefined && b !== undefined && turned(a, b) <= ONE_WAY;
  // Chairs that somebody set round a table and never turned to it are no rows.
  const straight = joined(chairs.filter((chair) => beside.get(chair)?.faces !== true), linked)
    .filter((all) => all.length >= LEAST_BLOCK && all.filter((chair) => beside.has(chair)).length * 2 <= all.length);
  const blocks = joined(straight, ([a], [b]) => oneWay(a, b)).flatMap((parts) => { const whole = blockOf(parts); return whole === null ? parts.flatMap((one) => blockOf([one]) ?? []) : [whole]; });
  const centre = middleOf(blocks.map(({ middle }) => middle)), headingOf = ({ middle }: Block): string => (apart(centre, middle) < 1 ? "Block in the middle" : `Block at the ${wallAt(wayTo(centre, middle))}`);
  const told = blocks.filter((block) => blocks.every((other) => other === block || headingOf(other) !== headingOf(block)));
  const inBlocks = new Set(told.flatMap(({ rows }) => rows.flat()));

  const atTables = joined([...beside].filter(([chair, { faces }]) => faces || !inBlocks.has(chair)), ([, a], [, b]) => a.tables.length === b.tables.length && a.tables.every((table) => b.tables.includes(table)));
  const alone: Line[] = [], shared: Line[] = [];
  for (const group of atTables) {
    const seated = group.map(([chair]) => chair), at = group[0]?.[1].tables ?? [], [table] = at, titles = at.map(titleOf).sort((a, b) => (a ?? "").localeCompare(b ?? "", "en-GB", { numeric: true }));
    if (table === undefined || titles.includes(null)) continue;
    if (at.length === 1) {
      const [outside, inside] = roundTable(table.parts, seated) ?? [], title = titles[0] ?? "";
      if (outside !== undefined) alone.push(...(inside === undefined || inside.length === 0 ? [line(title, outside)] : [line(title, outside), line(`${title}, inside`, inside)]));
    } else if (seated.length === 1) {
      const numbers = titles.map((title) => /^Table (\d+)$/u.exec(title ?? "")?.[1]);
      shared.push(line(`Between ${numbers.includes(undefined) ? titles.join(" and ") : `tables ${numbers.join(" and ")}`}`, seated));
    }
  }
  const rounds = tables.filter(({ parts: [first, ...more] }) => first !== undefined && more.length === 0 && isRound(first)).length;
  const from = [...(rounds > 0 ? ["from the north"] : []), ...(rounds < tables.length ? [`from its top left corner${rounds > 0 ? " where it is not round" : ""}`] : [])].join(", and ");
  alone.sort((a, b) => a.title.localeCompare(b.title, "en-GB", { numeric: true }));
  const parts = [
    ...part(null, `Clockwise round each table ${from}, ${AS_DRAWN}.${byPlace.size === 0 ? "" : " A table without a number, or with another's, is told by its place: rows of tables from the north wall, each from left to right."}`, [...alone, ...shared]),
    ...told.flatMap((block) => part(blocks.length === 1 ? null : headingOf(block), block.says, block.rows.map((row, n) => line(`Row ${String(n + 1)}`, row, block.gaps)))),
  ];
  const rest = chairs.filter((chair) => !placed.has(chair) && listed.has(chair.objectId)).map((chair) => line("", [chair])).flatMap(({ seats }) => seats).sort((a, b) => a.says.localeCompare(b.says, "en-GB", { numeric: true }));
  return [...parts, ...part(parts.length === 0 ? null : `Other ${kind === "name" ? "names" : "words"} on chairs`, "In alphabetical order. The plan on the screen shows each one when it is searched for.", [{ title: "", seats: rest }])];
}
