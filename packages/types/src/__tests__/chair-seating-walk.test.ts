import { describe, expect, it } from "vitest";
import { chairSeating, seatsWritten } from "../chair-seating.js";
import type { HallkeeperFloorPlan } from "../hallkeeper-v2.js";
import type { ChairNote } from "../sheet-brief.js";

// Somebody with place cards walks a few hundred halls by the printed words alone. How a hall was set out is known
// here: which row a chair was put in, and where it stands now. Nothing is asked of the code that wrote the list.

type Piece = HallkeeperFloorPlan["objects"][number];
interface Spot { readonly u: number; readonly v: number }
interface Chair { readonly id: string; readonly name: string; readonly row: number; readonly side: number; u: number; v: number; turn: number; gone: boolean }
interface Table extends Spot { readonly wide: number; readonly deep: number; readonly round: boolean }
interface Hall { readonly chairs: readonly Chair[]; readonly table: Table | null; readonly turn: number; readonly pitch: number; readonly plan: { readonly objects: Piece[] } }

const KEY = Math.PI / 12, AT_TABLE = 0.75;
/** The same halls every time: a small generator that starts from a fixed number. */
const dice = (seed: number): (() => number) => {
  let state = seed;
  return () => { state = (state + 0x6d2b79f5) | 0; let t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
};

/** Rows that face `turn`: u from the left of whoever sits in them, v from the front row back. */
function setOut(seed: number): Hall {
  const next = dice(seed), pick = <One>(all: readonly One[]): One => all[Math.floor(next() * all.length)] as One, whole = (from: number, to: number): number => from + Math.floor(next() * (to - from + 1));
  // The planner's own Fill, rows to walk in, wider ones, and what its brush sets chair to chair.
  const { pitch, deep, aisles } = pick([{ pitch: 0.52, deep: 0.9, aisles: 1 }, { pitch: 0.55, deep: 0.9, aisles: whole(0, 2) }, { pitch: 0.6, deep: 1, aisles: whole(0, 2) }, { pitch: 0.57, deep: 0.57, aisles: whole(0, 1) }]);
  const rows = whole(3, 8), side = whole(4, 7), wide = aisles === 0 ? side * 2 : side * (aisles + 1), aisle = 1.1, turn = pick([0, 0, Math.PI / 2, -Math.PI / 2, Math.PI, Math.PI / 6]);
  const chairs = Array.from({ length: rows * wide }, (_, n): Chair => {
    const row = Math.floor(n / wide), seat = n % wide;
    return { id: `c${String(n)}`, name: `R${String(row + 1)}S${String(seat + 1)}`, row, side: aisles === 0 ? 0 : Math.floor(seat / side), u: seat * pitch + (aisles === 0 ? 0 : Math.floor(seat / side) * aisle), v: row * deep, turn: 0, gone: false };
  });
  let table: Table | null = null;
  const where = pick(["none", "none", "in", "before"]);
  if (where !== "none") {
    const round = next() < 0.3, half = round ? 0.915 : 0.38, spot = pick(chairs);
    table = { u: spot.u + (next() - 0.5) * pitch, v: where === "in" ? spot.v : -(half + 0.25 + next() * 0.6), wide: round ? half : 0.915, deep: half, round };
    for (const chair of chairs) if (Math.abs(chair.u - table.u) < table.wide + 0.23 && Math.abs(chair.v - table.v) < table.deep + 0.22) chair.gone = true;
  }
  for (let change = whole(1, 3); change > 0; change -= 1) {
    const chair = pick(chairs.filter(({ gone }) => !gone)), what = pick(["turn", "turn", "move", "out"]);
    if (what === "turn") chair.turn += pick([-2, -1, 1, 2]) * KEY;
    else if (what === "out") chair.gone = true;
    else {
      const far = next() * 0.3, to = next() * 2 * Math.PI, u = chair.u + far * Math.cos(to), v = chair.v + far * Math.sin(to), at = table;
      // No chair is pushed into another one, nor into the table.
      const free = chairs.every((other) => other === chair || other.gone || Math.abs(other.u - u) >= 0.45 || Math.abs(other.v - v) >= 0.43) && (at === null || Math.abs(at.u - u) >= at.wide + 0.23 || Math.abs(at.v - v) >= at.deep + 0.22);
      if (free) { chair.u = u; chair.v = v; }
    }
  }
  const c = Math.cos(turn), s = Math.sin(turn), piece = (objectId: string, category: string, { u, v }: Spot, rotationY: number, size: readonly [number, number], more: Partial<Piece>): Piece =>
    ({ objectId, assetDefinitionId: "a", name: category, category, x: c * u + s * v, z: c * v - s * u, rotationY, scale: 1, widthM: size[0], depthM: size[1], collisionType: "box", ...more });
  return { chairs, table, turn, pitch, plan: { objects: [
    ...(table === null ? [] : [piece("table", "table", table, turn, [table.wide * 2, table.deep * 2], { label: "Sound", ...(table.round ? { collisionType: "cylinder" } : {}) })]),
    ...chairs.filter(({ gone }) => !gone).map((chair) => piece(chair.id, "chair", chair, turn + chair.turn, [0.43, 0.41], { label: chair.name })),
  ] } };
}

/** The list as it is printed. */
function printed({ plan }: Hall): readonly { readonly heading: string | null; readonly says: string; readonly lines: readonly (readonly [string, string])[] }[] {
  const notes = plan.objects.flatMap(({ category, label, objectId }): ChairNote[] => (category === "chair" && label !== undefined ? [{ note: label, kind: "name", chairs: [objectId] }] : []));
  return chairSeating(plan, notes, "name").map(({ heading, says, groups }) => ({ heading, says, lines: groups.map(({ title, seats }) => [title, seatsWritten(seats).replaceAll("\u00A0", " ")] as const) }));
}

/** What the walk finds wrong, in words: nothing where every name leads to its chair. */
function walk(hall: Hall): { readonly wrong: readonly string[]; readonly inRows: number } {
  const { chairs, table, turn, pitch } = hall, standing = chairs.filter(({ gone }) => !gone), wrong: string[] = [], seen: string[] = [], parts = printed(hall);
  const c = Math.cos(turn), s = Math.sin(turn), east = ({ u, v }: Spot): number => c * u + s * v, south = ({ u, v }: Spot): number => c * v - s * u;
  const named = (words: string): readonly string[] => words.split(/ [|\u00B7] /u), told = (name: string): Chair | undefined => standing.find((chair) => chair.name === name);
  const sitThere = new Set(parts.flatMap(({ says, lines }) => (says.startsWith("Clockwise") ? lines.flatMap(([, words]) => named(words)) : [])));
  let inRows = 0;
  for (const { heading, says, lines } of parts) {
    const [, wall = "", way = ""] = /^Rows from the (\S+) wall, names from (left to right|top to bottom)/u.exec(says) ?? [];
    seen.push(...lines.flatMap(([, words]) => named(words)));
    if (wall !== "") {
      // The wall that the chairs look at.
      const front = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] }[wall] ?? [0, 0];
      if (front[0] === undefined || front[1] === undefined || front[0] * -s + front[1] * -c < 0.7) wrong.push(`the ${wall} wall is not the one they face`);
      // From there the rows as they were put, on this side of an aisle where the list has a heading for each side: a row is what still stands of it, and at least two chairs.
      const own = lines.flatMap(([, words]) => named(words)).flatMap((name) => told(name) ?? []), sides = new Set(own.map(({ side }) => side)), along = way === "left to right" ? east : south;
      const rowOf = (row: number): readonly Chair[] => standing.filter((chair) => chair.row === row && (heading === null || sides.has(chair.side))).sort((a, b) => along(a) - along(b));
      const isRow = (row: number): boolean => rowOf(row).filter(({ name }) => !sitThere.has(name)).length > 1;
      const first = heading === null ? 0 : Math.min(...own.map(({ row }) => row)), rows = Array.from({ length: Math.max(...own.map(({ row }) => row)) - first + 1 }, (_, n) => first + n);
      if (first > 0 && isRow(first - 1)) wrong.push(`${heading ?? ""}: a row stands before Row 1`);
      if (rows.concat(first > 0 ? [first - 1] : []).some((row) => !isRow(row) && rowOf(row).length > 0) && !says.includes("is no row of its own")) wrong.push("a chair stands where a row could be, and nothing is said of it");
      for (const [title, words] of lines) {
        const row = rowOf(rows.filter(isRow)[Number(title.replace("Row ", "")) - 1] ?? -1), stretches = words.split(" | ").map(named), names = stretches.flat();
        inRows += names.length;
        for (const [n, name] of names.entries()) {
          if (row[n]?.name !== name) wrong.push(`${title}, ${String(n + 1)} from the left: ${name} is told, ${row[n]?.name ?? "no chair"} stands there`);
          if (row[row.length - names.length + n]?.name !== name) wrong.push(`${title}, ${String(names.length - n)} from the right: ${name} is told, another stands there`);
        }
        // An upright line is floor where a chair could stand.
        let count = 0;
        for (const stretch of stretches.slice(0, -1)) {
          count += stretch.length;
          const before = row[count - 1], after = row[count];
          if (before === undefined || after === undefined || Math.abs(after.u - before.u) < pitch * 1.5) wrong.push(`${title}: an upright line after ${before?.name ?? "nobody"}, and no gap`);
        }
      }
    } else if (says.startsWith("Clockwise") && table !== null) {
      // Whoever goes round the table, from the north or from its top left corner, comes to every chair that is turned to it.
      const at = standing.flatMap((chair) => {
        const reach = table.round ? table.wide / Math.hypot(chair.u - table.u, chair.v - table.v) : 0;
        const edge = { u: table.u + (table.round ? (chair.u - table.u) * reach : Math.max(-table.wide, Math.min(table.wide, chair.u - table.u))), v: table.v + (table.round ? (chair.v - table.v) * reach : Math.max(-table.deep, Math.min(table.deep, chair.v - table.v))) };
        const to = { u: edge.u - chair.u, v: edge.v - chair.v }, far = Math.hypot(to.u, to.v);
        return far <= AT_TABLE && (sitThere.has(chair.name) || (-Math.sin(chair.turn) * to.u - Math.cos(chair.turn) * to.v) / far >= 0.5) ? [{ chair, edge }] : [];
      });
      // One at the table that looks away from it, in the row that it was put in, is a guest of that row and not of the table.
      for (const { chair } of at) if (sitThere.has(chair.name) && standing.some((other) => !sitThere.has(other.name) && other.row === chair.row && other.side === chair.side && Math.abs(other.u - chair.u) < 1.3)) wrong.push(`${chair.name} is told at the table, and stands in its row`);
      const passed = (spot: Spot): number => Math.atan2(east(spot) - east(table), south(table) - south(spot));
      const corners = [-1, 1].flatMap((u) => [-1, 1].map((v) => ({ u: table.u + u * table.wide, v: table.v + v * table.deep }))), topLeft = Math.min(...corners.map((corner) => east(corner) + south(corner)));
      // Of a slanted table either of two corners can be taken for the top left one.
      for (const start of table.round ? [-0.1] : corners.filter((corner) => east(corner) + south(corner) < topLeft + 0.25).map((corner) => passed(corner) - 0.01)) {
        const way = ({ edge }: typeof at[number]): number => (passed(edge) - start + 4 * Math.PI) % (2 * Math.PI), round = [...at].sort((a, b) => way(a) - way(b)).map(({ chair }) => chair);
        for (const [title, words] of lines) for (const [n, name] of named(words).entries()) if (round[n]?.name !== name) wrong.push(`${title}, ${String(n + 1)} clockwise: ${name} is told, ${round[n]?.name ?? "no chair"} stands there`);
      }
    }
  }
  if ([...seen].sort().join() !== standing.map(({ name }) => name).sort().join()) wrong.push("a name is missing, or stands in the list twice");
  return { wrong, inRows };
}

describe("whoever lays place cards by the list", () => {
  it("stands at the right chair in every one of 400 halls where chairs were turned, moved and taken out, and a table put among them", () => {
    const halls = Array.from({ length: 400 }, (_, seed) => ({ seed, ...walk(setOut(seed)) }));
    expect(halls.flatMap(({ seed, wrong }) => wrong.slice(0, 2).map((what) => `hall ${String(seed)}: ${what}`))).toEqual([]);
    // Where it cannot be told surely it is not told. That is seldom, or the list would be of no use.
    expect(halls.filter(({ inRows }) => inRows > 0).length).toBeGreaterThan(380);
  });
});
