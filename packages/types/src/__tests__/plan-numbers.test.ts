import { describe, expect, it } from "vitest";
import {
  RING_R, WALLS_AS_SAVED, WALLS_TURNED, boxesMeet, chairNotesOnPlan, drawnExtent, lineToNumber, planInPoints, planNumbers, seatingPlanFor, sheetNoteMarkers, turnedCorners, underSeatingPlan, withPlannerNames,
  type HallkeeperFloorPlan, type HallkeeperSheetV2,
} from "../index.js";

// The numbers of what is typed on chairs, and the large plan that has them
// all. The halls are set out as people leave them: a chair drawn back from its
// table, a row pushed aside, a block with one more row than the block beside
// it. Whatever they do, a number has to stand at the chair with its words.

type Piece = HallkeeperFloorPlan["objects"][number];
const FIRST = ["Gregor", "Isla", "Mairi", "Callum", "Rory", "Eilidh", "Ailsa", "Struan", "Morag", "Fergus", "Catriona", "Hamish"];
const LAST = ["Murray", "Fraser", "Reid", "Blair", "Dunn", "Orr", "Boyd", "Hume", "Laing", "Kerr", "Baird", "Gunn", "Ross", "Muir", "Watt", "Shaw", "Bain", "Lamont", "Rennie", "Petrie"];
const guest = (n: number): string => `${FIRST[n % 12] ?? ""} ${LAST[Math.floor(n / 12) % 20] ?? ""}`;
const piece = (id: string, category: string, x: number, z: number, more: Partial<Piece> = {}): Piece => ({
  objectId: id, assetDefinitionId: "a", name: category === "chair" ? "Chiavari Wedding Chair" : "6ft Round Table", category, x, z, rotationY: 0, scale: 1,
  ...(category === "chair" ? { widthM: 0.42, depthM: 0.42, collisionType: "box" } : { widthM: 1.83, depthM: 1.83, collisionType: "cylinder" }), ...more,
});
const room = (objects: readonly Piece[], width = 21, depth = 10.5): HallkeeperFloorPlan => ({
  coordinateSpace: "real_m_v1", outline: [{ x: 0, z: 0 }, { x: width, z: 0 }, { x: width, z: depth }, { x: 0, z: depth }], objects: [...objects],
});
/** A room as a sheet reads it: what is typed as a chair's name is among its words. */
const sheetOf = (floorPlan: HallkeeperFloorPlan): HallkeeperSheetV2 => withPlannerNames({
  config: { id: "6d1f8a52-3c1b-4f6e-9b1a-0a4c2b7e9d10", name: "Recital", guestCount: 120, layoutStyle: "theatre" }, venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street", logoUrl: null, timezone: "Europe/London" },
  space: { name: "Grand Hall", widthM: 21, lengthM: 10.5, heightM: 7 }, timing: null, instructions: null, phases: [], totals: { entries: [], totalRows: 0, totalItems: 0 },
  diagramUrl: null, floorPlan, webViewUrl: "https://venviewer.com/hallkeeper/x", generatedAt: "2026-10-24T06:42:00.000Z", approval: null,
});
const listOf = (plan: HallkeeperFloorPlan) => chairNotesOnPlan(sheetOf(plan));
const order = (plan: HallkeeperFloorPlan): readonly string[] => listOf(plan).map(({ chairs }) => chairs.join("+"));

/** Ten round a table, the first at the north, clockwise; `back` says how far somebody drew a chair from it. */
const roundTable = (name: string, x: number, z: number, from: number, back: (seat: number) => number = () => 0, label: string | null = name): Piece[] => [
  piece(name, "table", x, z, label === null ? {} : { label }),
  ...Array.from({ length: 10 }, (_, seat) => {
    const turn = seat * Math.PI / 5, far = 1.2 + back(seat);
    return piece(`${name}/${String(seat)}`, "chair", x + far * Math.sin(turn), z - far * Math.cos(turn), { rotationY: -turn, label: guest(from + seat) });
  }),
];
/** A block of chairs in rows, each moved by as much as `pushed` says. */
const rows = (name: string, count: number, across: number, x: number, z: number, from: number, pushed: (row: number, seat: number) => readonly [number, number] = () => [0, 0], apart = 0.5): Piece[] =>
  Array.from({ length: count * across }, (_, n) => {
    const row = Math.floor(n / across), seat = n % across, [dx, dz] = pushed(row, seat);
    return piece(`${name}/${String(row)}/${String(seat)}`, "chair", x + seat * apart + dx, z + row * 0.9 + dz, { label: guest(from + n) });
  });

describe("the numbers of names on chairs", () => {
  it("run round each table from the north, clockwise, and through the tables by their own numbers", () => {
    // One that stands a few millimetres to the left of the north is the first all the same.
    const plan = room([...roundTable("Table 10", 3, 3, 0), ...roundTable("Table 2", 15, 7, 10), ...roundTable("Table 1", 9, 3, 20)].map((one) => (one.objectId === "Table 2/0" ? { ...one, x: one.x - 0.005 } : one)));
    const seats = (table: string): string[] => Array.from({ length: 10 }, (_, seat) => `${table}/${String(seat)}`);
    expect(order(plan)).toEqual([...seats("Table 1"), ...seats("Table 2"), ...seats("Table 10")]);
    expect(listOf(plan).map(({ number }) => number)).toEqual(Array.from({ length: 30 }, (_, n) => n + 1));
  });

  it.each([0.2, 0.45, 0.5, 0.7])("keep their order when a chair is drawn %s m back from its table, and every one of them is its own chair's", (back) => {
    const drawn = room([...roundTable("Table 1", 5, 5, 0, (seat) => (seat === 3 ? back : 0)), ...roundTable("Table 2", 11, 5, 10)]);
    expect(order(drawn)).toEqual(order(room([...roundTable("Table 1", 5, 5, 0), ...roundTable("Table 2", 11, 5, 10)])));
    expect(listOf(drawn).map(({ note }) => note)).toEqual(Array.from({ length: 20 }, (_, n) => guest(n)));
  });

  it("take a chair that stands with no table, or at one without a name, after those that do, as the plan is read", () => {
    const plan = room([piece("far", "chair", 19, 9, { label: guest(40) }), piece("near", "chair", 18, 1, { label: guest(41) }), ...roundTable("plain", 3, 3, 0, () => 0, null), ...roundTable("Table 4", 9, 7, 10)]);
    expect([order(plan)[0], order(plan)[10], ...order(plan).slice(20)]).toEqual(["Table 4/0", "plain/0", "near", "far"]);
  });

  it("go along the side of a trestle that is turned as they go round it, and a chair at a corner has one place", () => {
    const turn = Math.PI / 6, c = Math.cos(turn), s = Math.sin(turn), at = (u: number, v: number): readonly [number, number] => [10 + c * u + s * v, 5 - s * u + c * v];
    const seats = ([[-0.6, -0.7], [0, -0.7], [0.6, -0.7], [1.25, 0], [0.6, 0.7], [0, 0.7], [-0.6, 0.7], [-1.25, 0]] as const).map(([u, v], n) => piece(`s${String(n)}`, "chair", ...at(u, v), { label: guest(n) }));
    const found = order(room([piece("trestle", "table", 10, 5, { widthM: 1.83, depthM: 0.76, collisionType: "box", rotationY: turn, label: "Top table" }), ...[...seats].reverse()]));
    // Wherever it begins, each follows the one beside it.
    const first = found.indexOf("s0");
    expect([...found.slice(first), ...found.slice(0, first)]).toEqual(seats.map(({ objectId }) => objectId));
  });

  it("is one number for one name on two chairs, and no name is lost in any hall", () => {
    const plan = room([...rows("a", 3, 12, 2, 2, 0), piece("twin", "chair", 18, 9, { label: guest(5) })]), list = listOf(plan);
    expect(list).toHaveLength(36);
    expect(list.find(({ note }) => note === guest(5))?.chairs).toHaveLength(2);
    expect(new Set(list.flatMap(({ chairs }) => chairs)).size).toBe(37);
  });
});

/** An A4 page's room for the plan, in points. */
const PAPER = { width: 487, height: 640 };
const seatingOf = (saved: HallkeeperFloorPlan) => {
  const list = listOf(saved), { plan, walls, scale } = seatingPlanFor(sheetOf(saved).floorPlan ?? saved, PAPER), drawn = planInPoints(plan, scale);
  return { list, plan, walls, scale, drawn, ...planNumbers(drawn, new Map(list.map(({ note, number }) => [note, number])), true) };
};
/** By the numbers alone, as somebody reads the paper: from a number along its line, or straight down, to a chair; and from there to the words typed on it. */
const readWrong = (saved: HallkeeperFloorPlan): readonly string[] => {
  const { list, drawn, numbers, leftOut } = seatingOf(saved), words = new Map(list.map(({ number, note }) => [number, note]));
  const chairs = drawn.objects.filter(({ object }) => object.category === "chair");
  const read = numbers.map((number) => {
    const from = number.tied ? lineToNumber(number)[0] : number.at, far = (chair: typeof chairs[number]): number => Math.hypot(chair.center.x - from.x, chair.center.y - from.y);
    const chair = [...chairs].sort((a, b) => far(a) - far(b))[0];
    return { id: chair?.object.objectId ?? "", wrong: chair?.object.note === words.get(number.number) ? null : `${String(number.number)} is read at ${chair?.object.objectId ?? "no chair"}` };
  });
  const once = new Set([...read.map(({ id }) => id), ...leftOut.map(({ object }) => object.objectId)]);
  return [...read.flatMap(({ wrong }) => (wrong === null ? [] : [wrong])), ...chairs.filter(({ object }) => object.note !== undefined && !once.has(object.objectId)).map(({ object }) => `${object.objectId} has no number`)];
};

const far = (a: { readonly x: number; readonly y: number }, b: { readonly x: number; readonly y: number }): number => Math.hypot(a.x - b.x, a.y - b.y);
const steps = ([from, to]: readonly [{ readonly x: number; readonly y: number }, { readonly x: number; readonly y: number }]) => Array.from({ length: 41 }, (_, n) => ({ x: from.x + (to.x - from.x) * n / 40, y: from.y + (to.y - from.y) * n / 40 }));
type Placed = ReturnType<typeof planNumbers>;
/** Whether a point lies on a piece, by its corners, however it is turned. */
const liesOn = ({ x, y }: { readonly x: number; readonly y: number }, { corners }: ReturnType<typeof planInPoints>["objects"][number]): boolean => new Set(corners.map((from, n) => {
  const to = corners[(n + 1) % corners.length] ?? from;
  return (to.x - from.x) * (y - from.y) - (to.y - from.y) * (x - from.x) > 0;
})).size === 1;
/** A number's ring, as so many points on it, and its middle: a little wider than it is drawn, because a gap has to be seen. */
const ringOf = ({ at }: Placed["numbers"][number]) => [at, ...Array.from({ length: 48 }, (_, n) => ({ x: at.x + (RING_R + 0.8) * Math.cos(n * Math.PI / 24), y: at.y + (RING_R + 0.8) * Math.sin(n * Math.PI / 24) }))];
/** What a reader could take for something else: numbers that touch, a number under a line, one that stands on another guest's chair, or between two, or has no way to its own. */
const unclear = (drawn: ReturnType<typeof planInPoints>, { numbers, leftOut }: Placed, markers: ReadonlyMap<string, number>): readonly string[] => {
  const chairs = drawn.objects.filter(({ object }) => object.category === "chair"), worded = chairs.filter(({ object }) => markers.has(object.note ?? "")), xs = drawn.outline.map(({ x }) => x), ys = drawn.outline.map(({ y }) => y);
  const wrong: string[] = [];
  for (const [n, one] of numbers.entries()) {
    const own = one.piece.center, name = `${String(one.number)} at ${one.piece.object.objectId}`, line = one.tied ? steps(lineToNumber(one)) : [];
    for (const other of numbers.slice(n + 1)) {
      if (one.ring && other.ring) { if (far(one.at, other.at) < 2 * RING_R + 0.6) wrong.push(`${name}: its ring touches that of ${String(other.number)}`); }
      else if (one.rect.left < other.rect.right - 0.1 && other.rect.left < one.rect.right - 0.1 && one.rect.top < other.rect.bottom - 0.1 && other.rect.top < one.rect.bottom - 0.1) wrong.push(`${name}: it touches ${String(other.number)}`);
    }
    for (const other of numbers) if (other !== one && line.some(({ x, y }) => x > other.rect.left + 0.2 && x < other.rect.right - 0.2 && y > other.rect.top + 0.2 && y < other.rect.bottom - 0.2)) wrong.push(`${name}: its line runs over ${String(other.number)}`);
    for (const other of worded) if (other !== one.piece && (line.some((point) => far(point, other.center) < 2.2) || far(one.at, other.center) < 3.4)) wrong.push(`${name}: it reads as that of ${other.object.objectId}`);
    if (!one.tied && one.piece.object.category === "chair" && chairs.some((other) => other !== one.piece && far(one.at, other.center) <= far(one.at, own))) wrong.push(`${name}: another chair is as near, and no line says which it is`);
    // In the middle of its own chair it is that one's, however close the next stands.
    if (!one.tied && one.ring && one.piece.object.category === "chair" && far(one.at, own) > 1e-6) for (const other of chairs) if (other !== one.piece && ringOf(one).some((point) => liesOn(point, other))) wrong.push(`${name}: its ring lies on ${other.object.objectId} too, and no line says which it is`);
    // The ring at the corner of a chair by the wall may lie over the wall's line. Nothing is led out there.
    if (one.tied && (one.rect.left < Math.min(...xs) || one.rect.right > Math.max(...xs) || one.rect.top < Math.min(...ys) || one.rect.bottom > Math.max(...ys))) wrong.push(`${name}: it is outside the room`);
  }
  const told = new Set([...numbers.map(({ piece: its }) => its), ...leftOut]);
  return [...wrong, ...worded.filter((chair) => !told.has(chair)).map(({ object }) => `${object.objectId} is lost`)];
};

describe("the numbers on the sheet's own plan, which is small", () => {
  /** As page 1 has the Grand Hall: 18 points to the metre. */
  const smallOf = (saved: HallkeeperFloorPlan, scale = 18) => { const sheet = sheetOf(saved), drawn = planInPoints(sheet.floorPlan ?? saved, scale), markers = sheetNoteMarkers(sheet); return { drawn, markers, ...planNumbers(drawn, markers) }; };
  const NUTS = "Nut allergy";
  /** Rows of ten, 0.55 m apart, with what stands on some of the chairs. */
  const recital = (count: number, typed: (n: number) => Partial<Piece>, apart = 0.55, behind = 0.8): HallkeeperFloorPlan => room(Array.from({ length: count }, (_, n) =>
    piece(`c${String(n)}`, "chair", 8 + (n % 10) * apart, 0.7 + Math.floor(n / 10) * behind, typed(n))));
  /** Rows from a drawing of them: N has a need, j a name, and nothing is typed on the others. */
  const drawnRows = (lines: readonly string[], apart: number, behind: number): HallkeeperFloorPlan => room(lines.flatMap((line, r) => Array.from(line).map((sign, c) => {
    const n = r * line.length + c;
    return piece(`c${String(n)}`, "chair", 8 + c * apart, 3 + r * behind, sign === "N" ? { note: `${NUTS}, ${guest(n)}` } : sign === "j" ? { label: guest(n) } : {});
  })));
  const BROWNS = ["Uses a wheelchair", NUTS, "Booster seat", "Coeliac"];
  const family = (n: number): Partial<Piece> => (n >= 23 && n <= 26 ? { label: guest(n), note: BROWNS[n - 23] ?? "" } : n === 35 ? { label: guest(n), note: "Hearing loop" } : {});

  it.each<[string, HallkeeperFloorPlan, readonly [number, number]]>([
    ["a couple in rows, and one of them has a need", recital(40, (n) => (n === 23 ? { label: guest(n), note: NUTS } : n === 24 ? { label: guest(n) } : {})), [1, 0]],
    ["a family of four, each with a need", recital(40, family), [5, 0]],
    ["the same family in a block", recital(40, family, 0.57, 0.57), [5, 0]],
    ["a name on every seat, and a need on some", recital(100, (n) => ({ label: guest(n), ...(n % 17 === 5 ? { note: BROWNS[n % 4] ?? "" } : {}) })), [6, 0]],
    // One of these has no room on page 1, so the sheet prints the seating plan too.
    ["needs and names beside each other in three rows", recital(100, (n) => (n >= 30 ? {} : n % 3 === 0 || n % 5 === 1 ? { label: guest(n), note: NUTS } : n % 5 > 2 ? { label: guest(n) } : {})), [13, 1]],
    ["a need at every other chair of a table by the wall", room(roundTable("Table 1", 1.5, 1.5, 0).map((one, n) => (n % 2 === 1 ? { ...one, note: BROWNS[n % 4] ?? "" } : one))), [5, 0]],
    ["a need in the middle of the block, with eight names round it", recital(50, (n) => (n === 24 ? { label: guest(n), note: NUTS } : [13, 14, 15, 23, 25, 33, 34, 35].includes(n) ? { label: guest(n) } : {}), 0.5, 0.57), [1, 0]],
    // A number on its own chair would stand under the line that leads from the chair beside it: it gives way.
    ["names between needs, where a need's line runs past them", drawnRows(["Njj", "NNj", "NNj", "jjN"], 0.5, 0.8), [6, 0]],
    // The only floor for two of these names is on a guest with a need, or beyond one. They are on the seating plan.
    ["two rows of needs with names between them", drawnRows(["NNNNj", "jjNjj", "NNNNj"], 0.5, 0.57), [9, 2]],
    ["rows that stand closer than people sit, with a need on most", drawnRows(["jNNNNj", "jNjjNN", "NNNNNj"], 0.45, 0.8), [12, 2]],
    // Here a number would stand on a guest whose own has moved off the chair: nothing else says whose it is.
    ["two close rows of four, where the last floor is on another guest", drawnRows(["jjNj", "NjjN"], 0.45, 0.7), [3, 1]],
  ])("say each which chair it is, and none is lost: %s", (_hall, saved, ringsAndLeftOut) => {
    const { drawn, markers, ...placed } = smallOf(saved);
    expect(unclear(drawn, placed, markers)).toEqual([]);
    expect([placed.numbers.filter(({ ring }) => ring).length, placed.leftOut.length]).toEqual(ringsAndLeftOut);
  });

  // A smaller room is drawn larger, so that the next chair's edge is much nearer than its middle: 3 points from where the ring stood.
  const trestle = (name: string, x: number, z: number, side: number, turn: number, needs: readonly number[]): Piece[] => {
    const c = Math.cos(turn), s = Math.sin(turn), at = (u: number, v: number): readonly [number, number] => [x + c * u + s * v, z - s * u + c * v];
    return [piece(name, "table", x, z, { widthM: 1.83, depthM: 0.76, collisionType: "box", rotationY: turn, label: name }), ...Array.from({ length: 2 * side }, (_, n) =>
      piece(`${name}/${String(n)}`, "chair", ...at((n % side - (side - 1) / 2) * (1.8 / side), n < side ? -0.65 : 0.65), { widthM: 0.45, depthM: 0.45, rotationY: turn, ...(needs.includes(n) ? { label: guest(n), note: `${NUTS}, ${name}` } : {}) }))];
  };
  it.each<[string, number, HallkeeperFloorPlan]>([
    ["trestles for six in the Saloon", 281 / 12, room([...trestle("Table 1", 3.6, 1.9, 3, 0, [1]), ...trestle("Table 2", 8.4, 1.9, 3, 0, [0, 4]), ...trestle("Table 3", 3.6, 5.1, 3, 0, [3]), ...trestle("Table 4", 8.4, 5.1, 3, 0, [5])], 12, 7)],
    ["the same turned a quarter", 281 / 12, room([2.6, 4.9, 7.2, 9.5].flatMap((x, n) => trestle(`Table ${String(n + 1)}`, x, 3.5, 3, Math.PI / 2, [n])), 12, 7)],
    ["the same as somebody turned them", 281 / 12, room([2.6, 5.9, 9.2].flatMap((x, n) => trestle(`Table ${String(n + 1)}`, x, 3.5, 3, 0.4 + n, [n, n + 2])), 12, 7)],
    ["trestles for eight in the Robert Adam Room", 281 / 9.7, room([...trestle("Table 1", 2.9, 2.8, 4, 0, [1, 5]), ...trestle("Table 2", 6.8, 2.8, 4, 0, [0, 6])], 9.7, 5.6)],
    ["rows 0.6 m apart", 281 / 12, room(Array.from({ length: 36 }, (_, n) => piece(`c${String(n)}`, "chair", 2 + (n % 12) * 0.6, 2 + Math.floor(n / 12) * 0.9, { widthM: 0.45, depthM: 0.45, ...(n % 11 === 3 ? { label: guest(n), note: NUTS } : {}) })), 12, 7)],
    // So large that the ring would lie well inside it, clear of every edge.
    ["a wide armchair pushed over the corner of hers", 281 / 12, room([piece("need", "chair", 5, 3.5, { label: guest(1), note: NUTS }), piece("armchair", "chair", 5.66, 2.84, { widthM: 1.4, depthM: 1.4 })], 12, 7)],
    // At the corner the ring would stand a third of a point from the next chair, which nobody sees.
    ["a pair 0.69 m apart", 281 / 12, room([piece("need", "chair", 5, 3.5, { widthM: 0.45, depthM: 0.45, label: guest(1), note: NUTS }), piece("next", "chair", 5.69, 3.5, { widthM: 0.45, depthM: 0.45 })], 12, 7)],
  ])("stand on their own chair and on no other, in a room that is drawn larger: %s", (_hall, scale, saved) => {
    const { drawn, markers, ...placed } = smallOf(saved, scale);
    expect(placed.numbers.filter(({ ring }) => ring).length).toBeGreaterThan(0);
    expect(unclear(drawn, placed, markers)).toEqual([]);
    expect(placed.leftOut).toEqual([]);
  });

  it("have a line from the middle of the chair to the edge of the number, and no line where a number is at its chair", () => {
    const { numbers } = smallOf(recital(40, (n) => (n >= 23 && n <= 26 ? family(n) : n >= 30 && n < 38 ? { label: guest(n) } : {})));
    expect([numbers.some(({ tied, ring }) => tied && ring), numbers.some(({ tied }) => !tied)]).toEqual([true, true]);
    for (const number of numbers) {
      if (!number.tied) continue;
      const [from, to] = lineToNumber(number), { left, right, top, bottom } = number.rect;
      expect(from).toEqual(number.piece.center);
      if (number.ring) expect(far(to, number.at)).toBeCloseTo(RING_R, 6);
      else expect(Math.min(Math.abs(to.x - left), Math.abs(to.x - right), Math.abs(to.y - top), Math.abs(to.y - bottom))).toBeLessThan(1e-6);
      expect(far(from, to) + far(to, number.at)).toBeCloseTo(far(from, number.at), 6);
    }
  });

  it.each([[["NNN"]], [[".jN", "NNj"]]])("stand on free floor and not on another chair, where there is floor beside the row: %j", (lines) => {
    const { drawn, numbers } = smallOf(drawnRows(lines, 0.55, 0.8));
    expect(numbers.map(({ tied }) => tied)).toContain(true);
    const on = numbers.filter(({ tied }) => tied).flatMap(({ piece: own, rect }) => drawn.objects.filter((other) => other !== own && boxesMeet(rect, drawnExtent(other))).map(({ object }) => `${own.object.objectId} on ${object.objectId}`));
    expect(on).toEqual([]);
  });

  it("leave a guest at the table room for theirs: the table's goes to its next corner", () => {
    // The top table by the north wall has a note, and so has a guest who sits at it, where the table's number stands first.
    const top = (note: string | undefined) => smallOf(room([piece("top", "table", 10, 1.3, { widthM: 1.83, depthM: 0.76, collisionType: "box", note: "Microphone here" }), piece("guest", "chair", 10.5, 0.55, { note })]));
    const ofTable = ({ numbers }: ReturnType<typeof top>) => numbers.filter(({ piece: { object } }) => object.objectId === "top").map(({ at, piece: { center, width, depth } }) => {
      // On its corner, and not beside the table.
      expect([Math.abs(at.x - center.x) < width / 2, Math.abs(at.y - center.y) < depth / 2 + RING_R / 2]).toEqual([true, true]);
      return [at.x > center.x, at.y > center.y];
    });
    expect(ofTable(top(undefined))).toEqual([[true, false]]);
    const { drawn, markers, ...placed } = top(NUTS);
    expect(ofTable({ drawn, markers, ...placed })).toEqual([[true, true]]);
    expect([placed.numbers.length, placed.leftOut, unclear(drawn, placed, markers)]).toEqual([2, [], []]);
  });

  it("stand at the corner of a chair that has room round it, and of a table", () => {
    const { numbers } = smallOf(room([piece("chair", "chair", 5, 5, { note: NUTS }), piece("neighbour", "chair", 7, 5), piece("table", "table", 12, 5, { note: "Cake here" })]));
    expect(numbers.map(({ piece: { object, center, width }, at, tied }) => [object.objectId, at.x > center.x + width * 0.3, at.y < center.y - width * 0.3, tied]).sort()).toEqual([["chair", true, true, false], ["table", true, true, false]]);
  });

  it.each<[string, (n: number) => Partial<Piece>, string]>([
    ["sixty of one word", (n) => (n === 14 ? { label: guest(n), note: NUTS } : n < 60 ? { note: "Reserved" } : {}), `${guest(14)}: ${NUTS}`],
    ["a need that forty have, each beside a name", (n) => (n === 14 ? { label: guest(n), note: NUTS } : n < 40 ? { label: guest(n), note: "Vegetarian" } : {}), `${guest(14)}: ${NUTS}`],
  ])("leave out some of %s before the one allergy among them", (_hall, typed, words) => {
    const { drawn, markers, ...placed } = smallOf(recital(100, typed, 0.5, 0.57)), own = placed.numbers.filter(({ number }) => number === markers.get(words));
    expect(placed.leftOut.length).toBeGreaterThan(0);
    expect(own.map(({ piece: { object } }) => object.objectId)).toEqual(["c14"]);
    expect(unclear(drawn, placed, markers)).toEqual([]);
  });
});

describe("the seating plan", () => {
  const NEEDS = ["Nut allergy", "Uses a wheelchair", "Vegan", "Hearing loop"];
  const dice = (seed: number) => { let state = seed; return (): number => { state = (state * 48271) % 2147483647; return state / 2147483647; }; };

  it("turns a long room a quarter and has every number of a full hall in its own chair, with none moved and none left out", () => {
    // Chairs as close as they are ever set, and numbers of three figures: 16 rows of 18, in two blocks with an aisle.
    const hall = room([...rows("west", 11, 9, 1, 0.5, 0, () => [0, 0], 0.45), ...rows("east", 11, 9, 7, 0.5, 99, () => [0, 0], 0.45)]);
    const { walls, scale, numbers, leftOut } = seatingOf(hall);
    expect(walls).toBe(WALLS_TURNED);
    expect(scale).toBeGreaterThan(29);
    expect([numbers.length, numbers.filter(({ tied }) => tied).length, leftOut.length]).toEqual([198, 0, 0]);
    expect(readWrong(hall)).toEqual([]);
  });

  it("leads from every number to the chair that has its words, however the chairs were moved and turned", () => {
    for (let seed = 1; seed <= 40; seed += 1) {
      const roll = dice(seed * 7919), moved = (): readonly [number, number] => (roll() < 0.2 ? [(roll() - 0.5) * 0.6, (roll() - 0.5) * 0.6] : [0, 0]);
      const hall = seed % 2 === 0
        ? [...rows("a", 6, 2 + seed % 5, 1, 1, 0, moved), ...rows("b", 7, 8, 7, 1, 60, moved), ...rows("c", 5, 9, 14, 3, 130, moved)]
        : [1, 2, 3, 4, 5, 6].flatMap((n) => roundTable(`Table ${String(n)}`, 3 + ((n - 1) % 3) * 5, 2.6 + Math.floor((n - 1) / 3) * 5, n * 10, () => (roll() < 0.3 ? roll() * 0.6 : 0)));
      // One in ten is turned as somebody left it, and one in nine has a need beside the name.
      const left = hall.map((one) => ({ ...one, ...(roll() < 0.1 ? { rotationY: roll() * 6 } : {}), ...(one.category === "chair" && roll() < 0.11 ? { note: NEEDS[Math.floor(roll() * NEEDS.length)] ?? "" } : {}) }));
      expect(readWrong(room(left)), `hall ${String(seed)}`).toEqual([]);
    }
  });

  it("has a note's ring on its chair as well, in the middle, where the sheet's own plan has it at the corner", () => {
    const { numbers, drawn } = seatingOf(room([piece("need", "chair", 5, 5, { note: "Nut allergy" }), piece("guest", "chair", 7, 5, { label: guest(1) })]));
    expect(numbers.map(({ number, ring, at, tied }) => [number, ring, at, tied])).toEqual(drawn.objects.map(({ center }, n) => [n + 1, n === 0, center, false]));
  });

  it("is the same room turned: every corner of every piece, and the walls by their names", () => {
    const saved = room([piece("slanted", "table", 4, 2, { widthM: 1.83, depthM: 0.76, collisionType: "box", rotationY: 0.7 }), piece("by the north wall", "chair", 12, 0.4, { label: guest(1) }), piece("by the west wall", "chair", 0.4, 6, { label: guest(2) })]);
    const { plan, walls } = seatingPlanFor(saved, PAPER);
    expect(walls).toBe(WALLS_TURNED);
    for (const [n, one] of plan.objects.entries()) {
      const before = saved.objects[n];
      expect(turnedCorners(one).flatMap(({ x, z }) => [x, z])).toEqual((before === undefined ? [] : turnedCorners(before)).flatMap(({ x, z }) => [-z, x]).map((value) => expect.closeTo(value, 9) as number));
    }
    const drawn = planInPoints(plan, 30), at = new Map(drawn.objects.map(({ object, center }) => [object.objectId, center]));
    const side = (id: string): string | undefined => { const { x, y } = at.get(id) ?? { x: 0, y: 0 }; return walls[[y, drawn.width - x, drawn.height - y, x].map((far, n) => [far, n] as const).sort(([a], [b]) => a - b)[0]?.[1] ?? 0]; };
    expect([side("by the north wall"), side("by the west wall")]).toEqual(["North wall", "West wall"]);
  });

  it("leaves a room as it is saved where a turn gains nothing, and is never larger than its numbers need", () => {
    for (const [width, depth] of [[6, 5], [5, 6], [10, 14]] as const) expect(seatingPlanFor(room(rows("a", 2, 4, 1, 1, 0), width, depth), PAPER).walls, `${String(width)} by ${String(depth)}`).toBe(WALLS_AS_SAVED);
    expect(seatingPlanFor(room(rows("a", 2, 4, 1, 1, 0), 6, 5), PAPER).scale).toBe(36);
  });

  it("keeps a piece that stands outside the room on the paper", () => {
    const { plan, scale } = seatingPlanFor(room([piece("out", "chair", 23, 12, { label: guest(1) })]), PAPER), drawn = planInPoints(plan, scale);
    expect([drawn.width <= PAPER.width + 1e-6, drawn.height <= PAPER.height + 1e-6]).toEqual([true, true]);
    for (const { x, y } of drawn.objects.flatMap(({ corners }) => corners)) expect([x >= -1e-6, y >= -1e-6, x <= drawn.width + 1e-6, y <= drawn.height + 1e-6]).toEqual([true, true, true, true]);
  });

  it("says what its numbers are, and which of them it had no room for", () => {
    const saved = room([...roundTable("Table 1", 5, 5, 0), piece("need", "chair", 15, 5, { note: "Nut allergy" })]), { list, walls, ...placed } = seatingOf(saved);
    expect(underSeatingPlan(list, placed, walls)).toEqual(["Each number is at its chair, and its words are in the list after this plan.", "A number in a ring is a note.", "The room is turned a quarter: its north wall is on the right."]);
    // Six hundred chairs in a room that is far too large for the paper.
    const arena = room(rows("a", 20, 30, 1, 1, 0, () => [0, 0], 0.5).map((one, n) => ({ ...one, label: `${guest(n)} ${LAST[Math.floor(n / 240)] ?? ""}` })), 60, 60), full = seatingOf(arena), said = underSeatingPlan(full.list, full, full.walls).join(" ");
    expect(full.leftOut.length).toBeGreaterThan(0);
    expect(said.includes("A line leads from a number to its chair.")).toBe(full.numbers.some(({ tied }) => tied));
    const missing = /Not at every chair, for want of room: ([\d, ]+)\. On the screen, the pin beside the words shows where they are\./u.exec(said)?.[1]?.split(", ").map(Number);
    expect(missing).toEqual(full.list.filter(({ chairs }) => chairs.some((id) => full.leftOut.some(({ object }) => object.objectId === id))).map(({ number }) => number));
    expect(readWrong(arena)).toEqual([]);
  });
});
