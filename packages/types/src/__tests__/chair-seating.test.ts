import { describe, expect, it } from "vitest";
import { chairPlaces, chairSeating, seatsWritten } from "../chair-seating.js";
import type { HallkeeperFloorPlan } from "../hallkeeper-v2.js";
import type { ChairNote } from "../sheet-brief.js";

type Piece = HallkeeperFloorPlan["objects"][number];

// Halls as somebody sets them out: every chair is given its name by the place that it is put in, so what is expected
// here is the walk itself (the row and the seat, or the way round the table), and none of it is worked out from the plan.
const hall = () => {
  const objects: Piece[] = [];
  let made = 0;
  const put = (category: string, x: number, z: number, rotationY: number, size: readonly [number, number], more: Partial<Piece> = {}): void => {
    objects.push({ objectId: `chair-${String(made)}`, assetDefinitionId: "a", name: category, category, x, z, rotationY, scale: 1, widthM: size[0], depthM: size[1], collisionType: "box", ...more });
    made += 1;
  };
  const chair = (x: number, z: number, rotationY: number, label?: string, note?: string): void => { put("chair", x, z, rotationY, [0.45, 0.45], { ...(label === undefined ? {} : { label }), ...(note === undefined ? {} : { note }) }); };
  /** Rows that face `turn`, the first in front, each from the left of whoever sits in it. */
  const rows = (count: number, across: number, { x = 0, z = 0, turn = 0, dx = 0.55, dz = 0.9, aisle = 0 }, named: (row: number, seat: number) => string | undefined): void => {
    const c = Math.cos(turn), s = Math.sin(turn);
    for (let row = 0; row < count; row += 1) for (let seat = 0; seat < across; seat += 1) {
      const u = (seat - (across - 1) / 2) * dx + (seat < across / 2 ? -aisle / 2 : aisle / 2), v = row * dz;
      chair(x + c * u + s * v, z - s * u + c * v, turn, named(row, seat));
    }
  };
  /** A round table with its chairs clockwise from the north, or from a little past it. */
  const round = (x: number, z: number, seats: number, label: string | undefined, named: (seat: number) => string | undefined, past = 0): void => {
    put("table", x, z, 0, [1.83, 1.83], { collisionType: "cylinder", ...(label === undefined ? {} : { label }) });
    for (let seat = 0; seat < seats; seat += 1) { const a = past + seat * 2 * Math.PI / seats; chair(x + 1.19 * Math.sin(a), z - 1.19 * Math.cos(a), Math.PI - a, named(seat)); }
  };
  const trestle = (x: number, z: number, turn = 0, label?: string): void => { put("table", x, z, turn, [1.83, 0.76], label === undefined ? {} : { label }); };
  return { objects, chair, rows, round, trestle };
};
type Hall = ReturnType<typeof hall>;

/** The names of a hall as the sheet lists them, each a name and no more, and the numbers of its notes. */
const notesOf = ({ objects }: Hall): readonly ChairNote[] => {
  const named = objects.filter(({ category, label }) => category === "chair" && label !== undefined);
  return [
    ...named.filter(({ note }) => note !== undefined).map(({ objectId, label, note }, n): ChairNote => ({ number: n + 1, note: `${label ?? ""}: ${note ?? ""}`, called: label ?? "", chairs: [objectId] })),
    ...named.filter(({ note }) => note === undefined).map(({ objectId, label }): ChairNote => ({ note: label ?? "", kind: "name", chairs: [objectId] })),
  ];
};
/** The list as it is read: the headings, what is said over each part, and a line for each group. */
const read = (built: Hall): string[] => chairSeating(built, notesOf(built), "name").flatMap(({ heading, says, groups }) => [
  ...(heading === null ? [] : [`# ${heading}`]), `(${says})`, ...groups.map(({ title, seats }) => `${title}: ${seatsWritten(seats)}`.replaceAll("\u00A0", " ")),
]);
const lines = (built: Hall): string[] => read(built).filter((line) => !/^[#(]/u.test(line));
const upTo = (count: number): number[] => Array.from({ length: count }, (_, n) => n);
const DRAWN = "as the plan is drawn, north at the top";

describe("the names on chairs as a seating list", () => {
  it("a dinner for 150: a line for each table, by its number, clockwise from the north", () => {
    const built = hall();
    for (const table of upTo(15)) built.round((table % 5) * 3.9, Math.floor(table / 5) * 3.3, 10, `Table ${String(table + 1)}`, (seat) => `G${String(table + 1)}.${String(seat)}`);
    expect(read(built)).toEqual([
      `(Clockwise round each table from the north, ${DRAWN}.)`,
      ...upTo(15).map((table) => `Table ${String(table + 1)}: ${upTo(10).map((seat) => `G${String(table + 1)}.${String(seat)}`).join(" · ")}`),
    ]);
  });

  it.each([["to walk in", 0.55, 0.9], ["as the planner's own block sets them", 0.55, 0.57]])("rows of 120 with an aisle, %s", (_what, dx, dz) => {
    const built = hall();
    built.rows(10, 12, { dx, dz, aisle: 1.4 }, (row, seat) => `G${String(row + 1)}.${String(seat + 1)}`);
    const half = (row: number, from: number): string => upTo(6).map((seat) => `G${String(row + 1)}.${String(from + seat)}`).join(" · ");
    expect(read(built)).toEqual([`(Rows from the north wall, names from left to right, ${DRAWN}. An upright line is a gap in the row.)`, ...upTo(10).map((row) => `Row ${String(row + 1)}: ${half(row, 1)} | ${half(row, 7)}`)]);
  });

  // Whoever sits in a row that faces south has the west on the right: the plan's left is their right.
  it.each([
    ["30 degrees", Math.PI / 6, "north wall", "left to right", false], ["-30 degrees", -Math.PI / 6, "north wall", "left to right", false], ["45 degrees", Math.PI / 4, "north-west corner", "left to right", false],
    ["a quarter", Math.PI / 2, "west wall", "top to bottom", true], ["a quarter back", -Math.PI / 2, "east wall", "top to bottom", false], ["a half", Math.PI, "south wall", "left to right", true],
  ])("rows turned by %s are counted from the wall that they face", (_what, turn, wall, way, backwards) => {
    const built = hall();
    built.rows(5, 7, { turn }, (row, seat) => `G${String(row + 1)}.${String(seat + 1)}`);
    expect(read(built)).toEqual([`(Rows from the ${wall}, names from ${way}, ${DRAWN}.)`,
      ...upTo(5).map((row) => `Row ${String(row + 1)}: ${(backwards ? upTo(7).reverse() : upTo(7)).map((seat) => `G${String(row + 1)}.${String(seat + 1)}`).join(" · ")}`)]);
  });

  it("two blocks that face each other have a heading each, and rows from the wall that each faces", () => {
    const built = hall();
    built.rows(3, 6, { x: -1.5, turn: -Math.PI / 2 }, (row, seat) => `W${String(row + 1)}.${String(seat + 1)}`);
    built.rows(3, 6, { x: 1.5, turn: Math.PI / 2 }, (row, seat) => `E${String(row + 1)}.${String(seat + 1)}`);
    const all = read(built);
    expect(all.filter((line) => /^[#(]/u.test(line))).toEqual(["# Block at the west wall", `(Rows from the east wall, names from top to bottom, ${DRAWN}.)`, "# Block at the east wall", `(Rows from the west wall, names from top to bottom, ${DRAWN}.)`]);
    expect(all[2]).toBe("Row 1: W1.1 · W1.2 · W1.3 · W1.4 · W1.5 · W1.6");
    expect(all[7]).toBe("Row 1: E1.6 · E1.5 · E1.4 · E1.3 · E1.2 · E1.1");
  });

  it("two blocks whose rows do not meet are counted each for itself, and those that meet as one", () => {
    const beside = (z: number): Hall => { const built = hall(); for (const [side, x, from] of [["W", -4, 0], ["E", 4, z]] as const) built.rows(4, 6, { x, z: from }, (row, seat) => `${side}${String(row + 1)}.${String(seat + 1)}`); return built; };
    expect(read(beside(0.45)).filter((line) => /^#|^Row 2/u.test(line))).toEqual(["# Block at the west wall", "Row 2: W2.1 · W2.2 · W2.3 · W2.4 · W2.5 · W2.6", "# Block at the east wall", "Row 2: E2.1 · E2.2 · E2.3 · E2.4 · E2.5 · E2.6"]);
    expect(lines(beside(0))[1]).toBe("Row 2: W2.1 · W2.2 · W2.3 · W2.4 · W2.5 · W2.6 | E2.1 · E2.2 · E2.3 · E2.4 · E2.5 · E2.6");
    // Two in the west that would have the same heading have none: nobody could tell which is meant.
    const three = beside(0.45);
    three.rows(2, 2, { x: -7.5, z: 1, turn: 0.4 }, (row, seat) => `S${String(row + 1)}.${String(seat + 1)}`);
    expect(read(three).filter((line) => line.startsWith("#"))).toEqual(["# Block at the east wall", "# Other names on chairs"]);
  });

  it("half the seats named: a dash for each chair without a name, so that counting leads to the right one", () => {
    const built = hall();
    built.rows(4, 8, { aisle: 1.4 }, (row, seat) => (row === 2 || (row + seat) % 2 === 0 || (row === 1 && seat > 2) ? undefined : `G${String(row + 1)}.${String(seat + 1)}`));
    built.round(0, 12, 8, "Table 1", (seat) => (seat === 1 || seat === 5 ? `T${String(seat)}` : undefined));
    expect(lines(built)).toEqual(["Table 1: \u2013 · T1 · \u2013 · \u2013 · \u2013 · T5", "Row 1: \u2013 · G1.2 · \u2013 · G1.4 | \u2013 · G1.6 · \u2013 · G1.8", "Row 2: G2.1 · \u2013 · G2.3", "Row 4: G4.1 · \u2013 · G4.3 · \u2013 | G4.5 · \u2013 · G4.7"]);
    expect(read(built)[2]).toContain("A dash is a chair without a name in this list.");
  });

  it("a guest whose note has a number on the plan keeps the place in the count, by that number", () => {
    const built = hall();
    for (const seat of upTo(5)) built.chair(seat * 0.55, 0, 0, `G${String(seat)}`, seat === 2 ? "Uses a wheelchair" : undefined);
    expect(read(built)).toEqual([`(Rows from the north wall, names from left to right, ${DRAWN}. A number is the chair's on the plan: its words stand above.)`, "Row 1: G0 · G1 · 1 G2 · G3 · G4"]);
  });

  /** Trestles in a horseshoe that is open to the south, with chairs outside it and in it. */
  const horseshoe = (inside: boolean): Hall => {
    const built = hall();
    for (const n of upTo(3)) built.trestle(-1.83 + n * 1.83, 0, 0, n === 1 ? "Top table" : undefined);
    for (const [side, x] of [["W", -2.365], ["E", 2.365]] as const) for (const n of upTo(2)) {
      built.trestle(x, 1.295 + n * 1.83, Math.PI / 2);
      for (const seat of upTo(3)) built.chair(x + (side === "W" ? -0.7 : 0.7), 0.7 + n * 1.83 + seat * 0.6, side === "W" ? -Math.PI / 2 : Math.PI / 2, `${side}${String(n * 3 + seat)}`);
      if (inside) built.chair(x + (side === "W" ? 0.7 : -0.7), 1.3 + n * 1.83, side === "W" ? Math.PI / 2 : -Math.PI / 2, `in ${side}${String(n)}`);
    }
    for (const seat of upTo(8)) built.chair(-2.1 + seat * 0.6, -0.7, Math.PI, `N${String(seat)}`);
    return built;
  };
  it("a horseshoe of trestles is one table: round its outside, and round its inside for itself", () => {
    const outside = [...upTo(8).map((seat) => `N${String(seat)}`), ...upTo(6).map((seat) => `E${String(seat)}`), ...upTo(6).reverse().map((seat) => `W${String(seat)}`)].join(" · ");
    expect(read(horseshoe(false))).toEqual([`(Clockwise round each table from its top left corner, ${DRAWN}.)`, `Top table: ${outside}`]);
    expect(lines(horseshoe(true))).toEqual([`Top table: ${outside}`, "Top table, inside: in E0 · in E1 · in W1 · in W0"]);
  });

  it("two tables end to end are one, by the names of both, and from the left where chairs stand along one side", () => {
    const built = hall();
    built.trestle(-0.915, 0, 0, "Table 1");
    built.trestle(0.915, 0, 0, "2");
    for (const seat of upTo(6)) built.chair(-1.5 + seat * 0.6, -0.7, Math.PI, `N${String(seat)}`);
    expect(lines(built)).toEqual(["Tables 1\u20132: N0 · N1 · N2 · N3 · N4 · N5"]);
    built.chair(2.2, 0, Math.PI / 2, "East end");
    built.chair(0, 0.7, 0, "South");
    built.chair(-2.2, 0, -Math.PI / 2, "West end");
    expect(lines(built)).toEqual(["Tables 1\u20132: N0 · N1 · N2 · N3 · N4 · N5 · East end · South · West end"]);
  });

  it("tables without a number, or with another's, are told by their place on the floor", () => {
    const built = hall(), called = [undefined, "Table 7", undefined, "Friends", undefined, "Friends"];
    for (const table of upTo(6)) built.round((table % 3) * 4, Math.floor(table / 3) * 3.5 + (table % 3) * 0.1, 4, called[table], (seat) => `G${String(table)}.${String(seat)}`);
    expect(read(built)[0]).toContain("told by its place: rows of tables from the north wall, each from left to right.");
    expect(lines(built).map((line) => line.replace(/ · .*/u, ""))).toEqual(["Friends (row 2, table 1): G3.0", "Friends (row 2, table 3): G5.0", "Row 1, table 1: G0.0", "Row 1, table 3: G2.0", "Row 2, table 2: G4.0", "Table 7: G1.0"]);
  });

  it("a chair as near to two tables stands under both, and one turned away from a table is none of its chairs", () => {
    const built = hall();
    built.round(0, 0, 6, "Table 4", (seat) => `A${String(seat)}`);
    built.round(3, 0, 6, "Table 5", (seat) => `B${String(seat)}`);
    built.chair(1.5, 0, Math.PI / 2, "Anna Blair");
    expect(read(built)[0]).toContain("from the north, as");
    built.trestle(9, 0);
    expect(read(built)[0]).toContain("from the north, and from its top left corner where it is not round, as");
    // The last row of the hall in front, its backs to the tables.
    for (const seat of upTo(6)) built.chair(seat * 0.55, -1.65, 0, `R${String(seat)}`);
    expect(lines(built).filter((line) => !/^Table/u.test(line))).toEqual(["Between tables 4 and 5: Anna Blair", "Row 1: R0 · R1 · R2 · R3 · R4 · R5"]);
    expect(lines(built)[0]).toBe("Table 4: A0 · A1 · A2 · A3 · A4 · A5");
  });

  it("chairs that nobody turned to their table are still that table's, and no rows", () => {
    const built = hall();
    built.round(0, 0, 10, "Table 1", (seat) => `G${String(seat)}`);
    expect(lines({ ...built, objects: built.objects.map((piece) => ({ ...piece, rotationY: 0 })) })).toEqual(["Table 1: G0 · G1 · G2 · G3 · G4 · G5 · G6 · G7 · G8 · G9"]);
  });

  it("curved rows and loose chairs are never given a place: by the alphabet, each name once", () => {
    const curved = hall();
    for (const row of upTo(4)) for (const seat of upTo(12)) { const far = 4 + row * 0.9, a = (seat - 5.5) * 0.55 / far; curved.chair(far * Math.sin(a), far * Math.cos(a), a, `G${String(row)}.${String(seat).padStart(2, "0")}`); }
    expect(read(curved)).toEqual(["(In alphabetical order. The plan on the screen shows each one when it is searched for.)", `: ${upTo(4).flatMap((row) => upTo(12).map((seat) => `G${String(row)}.${String(seat).padStart(2, "0")}`)).join(" · ")}`]);
    // Straight rows, each chair turned to one place before them: along the way that a few of them look, a line leads from row to row.
    const aimed = hall();
    aimed.rows(4, 8, {}, NAMED);
    aimed.objects.push(...aimed.objects.splice(0).map((piece) => ({ ...piece, rotationY: Math.atan2(piece.x, 2.4) })));
    expect(read(aimed)).toHaveLength(2);
    expect(read(aimed)[0]).toContain("In alphabetical order.");
    const loose = hall();
    loose.rows(3, 6, {}, (row, seat) => `G${String(row + 1)}.${String(seat + 1)}`);
    for (const [n, name] of ["Tom Reid", "\u00C9lise Orr", "Fay Kerr"].entries()) loose.chair(-6 + n * 4, 6 + n, n * 1.1, name);
    expect(read(loose).slice(-3)).toEqual(["# Other names on chairs", "(In alphabetical order. The plan on the screen shows each one when it is searched for.)", ": \u00C9lise Orr · Fay Kerr · Tom Reid"]);
  });

  // One press of a key turns a chair by 15 degrees, and tables are put where chairs were. Whoever counts along a row counts what stands in it.
  const KEY = Math.PI / 12, NAMED = (row: number, seat: number): string => `G${String(row + 1)}.${String(seat + 1)}`;
  const full = (row: number, from = 1, until = 10): string => upTo(until - from + 1).map((seat) => `G${String(row)}.${String(from + seat)}`).join(" \u00B7 ");
  /** Five rows of ten, the first of them at z 0, with some of the chairs set otherwise. */
  const block = (change: (row: number, seat: number) => Partial<Piece> | null = () => ({})): Hall => {
    const built = hall();
    built.rows(5, 10, {}, NAMED);
    built.objects.push(...built.objects.splice(0).flatMap((piece, n) => { const other = change(Math.floor(n / 10), n % 10); return other === null ? [] : [{ ...piece, ...other }]; }));
    return built;
  };
  it.each<[string, (row: number, seat: number) => Partial<Piece>]>([
    ["the front row's outer chairs", (row, seat) => (row === 0 && seat % 9 === 0 ? { rotationY: seat === 0 ? -KEY : KEY } : {})],
    ["the outer chairs of every row", (_row, seat) => (seat % 9 === 0 ? { rotationY: seat === 0 ? -KEY : KEY } : {})],
    ["one chair at the end of a row", (row, seat) => (row === 2 && seat === 0 ? { rotationY: KEY } : {})],
    ["one chair inside a row, to look behind", (row, seat) => (row === 2 && seat === 4 ? { rotationY: Math.PI } : {})],
    ["the first chair of all, by a little", (row, seat) => (row === 0 && seat === 0 ? { rotationY: -8 * Math.PI / 180 } : {})],
    ["the whole front row", (row) => (row === 0 ? { rotationY: KEY } : {})],
  ])("a chair that is turned keeps its place in its row: %s", (_what, change) => {
    expect(read(block(change))).toEqual([`(Rows from the north wall, names from left to right, ${DRAWN}.)`, ...upTo(5).map((row) => `Row ${String(row + 1)}: ${full(row + 1)}`)]);
  });

  it("a turned chair without a name is a dash in its row, and one with a note is its number", () => {
    expect(lines(block((row, seat) => (row === 2 && seat === 0 ? { rotationY: KEY, label: undefined } : {})))[2]).toBe(`Row 3: \u2013 \u00B7 ${full(3, 2)}`);
    expect(lines(block((row, seat) => (row === 2 && seat === 0 ? { rotationY: KEY, note: "Uses a wheelchair" } : {})))[2]).toBe(`Row 3: 1 ${full(3)}`);
  });

  it("the chairs behind a table are of their row and not of the table: a registrar's before the rows, and one for the sound among them", () => {
    const registrar = block();
    registrar.trestle(0, -1, 0, "Registrar");
    expect(lines(registrar)).toEqual(upTo(5).map((row) => `Row ${String(row + 1)}: ${full(row + 1)}`));
    // It stands where four chairs were, and whoever works there looks the way that the guests do.
    const sound = block((row, seat) => (row === 2 && seat > 2 && seat < 7 ? null : {}));
    sound.trestle(0, 1.8, 0, "Sound");
    const whole = lines(sound);
    expect(whole).toEqual([`Row 1: ${full(1)}`, `Row 2: ${full(2)}`, `Row 3: ${full(3, 1, 3)} | ${full(3, 8)}`, `Row 4: ${full(4)}`, `Row 5: ${full(5)}`]);
    expect(read(sound)[0]).toContain("An upright line is a gap in the row.");
  });

  it("a table beside the rows keeps all its guests, one of whom sits in the line of a row and looks where the rows do", () => {
    const beside = block();
    beside.round(6.5, 1.8 - 1.19, 8, "Table 1", (seat) => `T${String(seat)}`);
    expect(lines(beside)).toEqual([`Table 1: ${upTo(8).map((seat) => `T${String(seat)}`).join(" \u00B7 ")}`, ...upTo(5).map((row) => `Row ${String(row + 1)}: ${full(row + 1)}`)]);
  });

  it("a front row that stands behind long tables is Row 1, and two chairs across an aisle are of the row that they stand in", () => {
    const panel = hall();
    panel.rows(4, 6, {}, NAMED);
    for (const x of [-0.915, 0.915]) panel.trestle(x, -1);
    expect(lines(panel)).toEqual(upTo(4).map((row) => `Row ${String(row + 1)}: ${full(row + 1, 1, 6)}`));
    const aisle = block();
    for (const [n, name] of ["Fay Kerr", "Tom Reid"].entries()) aisle.chair(4.2 + n * 0.55, 0.9, 0, name);
    expect(lines(aisle)).toEqual(upTo(5).map((row) => `Row ${String(row + 1)}: ${full(row + 1)}${row === 1 ? " | Fay Kerr \u00B7 Tom Reid" : ""}`));
  });

  it("a table beside a block that cannot be told keeps its own chairs, and has none of those with their backs to it", () => {
    const built = hall();
    built.round(0, 0, 6, "Table 4", (seat) => `A${String(seat)}`);
    built.rows(3, 7, { z: -3.45 }, NAMED);
    // Nobody could say whether it is of the second row or the first.
    built.chair(2.2, -3, 0, "Half-way");
    expect(lines(built)).toEqual(["Table 4: A0 · A1 · A2 · A3 · A4 · A5", `: ${upTo(3).map((row) => full(row + 1, 1, 7)).join(" · ")} · Half-way`]);
  });

  it("a table that loses chairs to a row is told only where its own come first on the way round it", () => {
    // The clerk sits before the table and the first of the row behind it: going round it comes to the clerk first.
    const built = block();
    built.trestle(0, -1, 0, "Registrar");
    built.chair(0, -1.7, Math.PI, "The clerk");
    expect(lines(built)[0]).toBe("Registrar: The clerk");
    // One at its left end comes after them all.
    const left = block();
    left.trestle(0, -1, 0, "Registrar");
    left.chair(-1.25, -1, -Math.PI / 2, "The clerk");
    expect(read(left).slice(-3)).toEqual(["# Other names on chairs", "(In alphabetical order. The plan on the screen shows each one when it is searched for.)", ": The clerk"]);
  });

  it("a chair alone before the rows is no row, and one pushed out of its row by a step is still in it", () => {
    const steward = block();
    steward.chair(3.2, -1.4, 0, "The steward");
    expect(read(steward)).toEqual([
      `(Rows from the north wall, names from left to right, ${DRAWN}. A chair that stands alone, at a table or turned another way is no row of its own.)`, ...upTo(5).map((row) => `Row ${String(row + 1)}: ${full(row + 1)}`),
      "# Other names on chairs", "(In alphabetical order. The plan on the screen shows each one when it is searched for.)", ": The steward",
    ]);
    expect(lines(block((row, seat) => (row === 2 && seat === 4 ? { z: 1.8 - 0.35 } : {})))).toEqual(upTo(5).map((row) => `Row ${String(row + 1)}: ${full(row + 1)}`));
    // Two at the back wall are a row far behind the others, and one that stands between is of neither.
    const back = block();
    back.chair(-1, 9, 0, "Fay Kerr");
    back.chair(-0.4, 9, 0, "Tom Reid");
    back.chair(0.4, 4.6, 0, "Ann Orr");
    expect(lines(back)).toEqual([...upTo(5).map((row) => `Row ${String(row + 1)}: ${full(row + 1)}`), "Row 6: Fay Kerr \u00B7 Tom Reid", ": Ann Orr"]);
    // One behind them all shifts no counting, and nothing has to be said of it.
    const last = block();
    last.chair(-2.475, 4.5, 0, "The late one");
    expect([read(last)[0], lines(last)[5]]).toEqual([`(Rows from the north wall, names from left to right, ${DRAWN}.)`, ": The late one"]);
  });

  it("where nobody could say which row a chair is of, no row is told: a name that leads to the next chair is worse than none", () => {
    // Half way between the third row and the second.
    const names = read(block((row, seat) => (row === 2 && seat === 4 ? { z: 1.35 } : {})));
    expect(names).toHaveLength(2);
    expect(names[0]).toContain("In alphabetical order.");
    // Three side by side, pushed so far forward that they could be a row of their own.
    expect(read(block((row, seat) => (row === 2 && seat > 2 && seat < 6 ? { z: 1.8 - 0.5 } : {})))[0]).toContain("In alphabetical order.");
    // Two chairs in one place.
    const twice = block();
    twice.chair(0.275, 1.8, 0, "Another");
    expect(read(twice)[0]).toContain("In alphabetical order.");
  });

  it("a row whose names are all in other lists is counted, and the list says so", () => {
    expect(read(block((row) => (row === 0 ? { label: undefined } : {}))).slice(0, 2)).toEqual([`(Rows from the north wall, names from left to right, ${DRAWN}. A row without a name in this list is counted as well.)`, `Row 2: ${full(2)}`]);
  });

  it("tells where a chair stands by the same count, in words that need no list", () => {
    const built = block((row, seat) => (row === 1 && seat === 4 ? { rotationY: KEY } : {})), place = (label: string): string | undefined => chairPlaces(built).get(built.objects.find((piece) => piece.label === label)?.objectId ?? "");
    built.round(0, 9, 8, "Table 4", (seat) => `T${String(seat)}`);
    built.round(3, 9, 8, "Table 5", (seat) => `U${String(seat)}`);
    built.chair(1.5, 9, 0, "Between");
    built.chair(-7, 9, 1, "Alone");
    expect(["G2.5", "G1.1", "G3.2", "G5.3", "T0", "U3", "Between", "Alone"].map(place)).toEqual([
      "row 2 from the north wall, 5th from the left", "row 1 from the north wall, 1st from the left", "row 3 from the north wall, 2nd from the left", "row 5 from the north wall, 3rd from the left",
      "Table 4, 1st clockwise from the north", "Table 5, 4th clockwise from the north", "between tables 4 and 5", undefined,
    ]);
    const wide = hall();
    wide.rows(1, 23, {}, NAMED);
    expect([10, 11, 12, 20, 21, 22].map((seat) => chairPlaces(wide).get(`chair-${String(seat)}`)?.replace(/^.*, /u, ""))).toEqual(["11th from the left", "12th from the left", "13th from the left", "21st from the left", "22nd from the left", "23rd from the left"]);
  });

  it("every name stands in it once, whatever the hall", () => {
    const built = horseshoe(true);
    built.rows(4, 9, { x: 8, turn: 0.4 }, (row, seat) => (seat % 3 === 0 ? undefined : `R${String(row)}.${String(seat)}`));
    built.round(-8, 0, 9, undefined, (seat) => `T${String(seat)}`, 0.3);
    for (const n of upTo(5)) built.chair(-6 + n * 1.7, 7 + (n % 2), n, `L${String(n)}`);
    const names = notesOf(built).map(({ note }) => note);
    expect(chairSeating(built, notesOf(built), "name").flatMap(({ groups }) => groups.flatMap(({ seats }) => seats.flatMap(({ note }) => (note === null ? [] : [note])))).sort()).toEqual([...names].sort());
  });

  it("names that have their numbers on the plan are in one run by those, with the place of one that the plan has no room for", () => {
    const built = hall();
    built.rows(1, 3, {}, (_row, seat) => `Guest ${"ABC"[seat] ?? ""}`);
    const [all] = chairSeating(built, notesOf(built).map((entry, n) => ({ ...entry, number: n + 2 })), "name");
    // No name is torn between two lines, nor begins one with what stands between two.
    expect([all?.says, all?.groups.map(({ title, seats }) => title + seatsWritten(seats, new Map([["Guest B", "right of 2"]])))]).toEqual(["", ["2\u00A0Guest\u00A0A\u00A0· 3\u00A0Guest\u00A0B (right\u00A0of\u00A02)\u00A0· 4\u00A0Guest\u00A0C"]]);
  });
});
