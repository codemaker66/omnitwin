import { describe, expect, it } from "vitest";
import type { HallkeeperFloorPlan, ChairNote } from "@omnitwin/types";
import { NOTE_DIGITS_PX, ON_PAPER, chairNamePlaces, chairNoteMarks, type ChairNoteMark, type PlanBox } from "../chair-note-marks.js";
import { prepareFrozenPlan, type PlanPoint, type ProjectedFootprint, type ProjectedFrozenPlan } from "../hallkeeper-frozen-plan.js";

// ---------------------------------------------------------------------------
// Somebody looks for one guest's chair with a phone in the hand. The number of
// its note must not lie on it, and the line must end at it. What a plate covers
// is measured here by points laid over the pieces, not by the module's own
// geometry.
// ---------------------------------------------------------------------------

type Piece = HallkeeperFloorPlan["objects"][number];
const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
/** Pieces and the notes on their chairs, numbered as they come. */
function laid(build: (put: (x: number, z: number, more: Partial<Piece>) => void) => void, widthM = 21, lengthM = 10.5): { readonly plan: ProjectedFrozenPlan; readonly notes: readonly ChairNote[] } {
  const objects: Piece[] = [];
  build((x, z, more) => {
    objects.push({ objectId: uuid(objects.length + 1), assetDefinitionId: uuid(900), name: "Banquet Chair", category: "chair", x, z, rotationY: 0, scale: 1, widthM: 0.45, depthM: 0.5, collisionType: "box", ...more });
  });
  const result = prepareFrozenPlan({ coordinateSpace: "real_m_v1", outline: [{ x: 0, z: 0 }, { x: widthM, z: 0 }, { x: widthM, z: lengthM }, { x: 0, z: lengthM }], objects });
  if (result.kind !== "saved") throw new Error("the plan was not read");
  const words = [...new Set(objects.flatMap(({ note }) => (note === undefined ? [] : [note])))];
  return { plan: result.plan, notes: words.map((note, n) => ({ number: n + 1, note, chairs: objects.filter((object) => object.note === note).map(({ objectId }) => objectId) })) };
}
type Put = Parameters<Parameters<typeof laid>[0]>[0];
const TABLE = { name: "6ft Round Table", category: "table", widthM: 1.83, depthM: 1.83, collisionType: "cylinder" } as const;
/** A round table of ten, a note at each seat that is named. */
function round(put: Put, x: number, z: number, notes: Readonly<Record<number, string>> = {}): void {
  put(x, z, TABLE);
  for (let seat = 0; seat < 10; seat += 1) {
    const turn = seat / 10 * Math.PI * 2;
    put(x + Math.sin(turn) * 1.2, z - Math.cos(turn) * 1.2, { rotationY: -turn, ...(notes[seat] === undefined ? {} : { note: notes[seat] }) });
  }
}

const HALLS = {
  "a round table of ten, a note at three neighbours and one across": laid((put) => { round(put, 6, 5, { 0: "Sesame", 1: "Vegan", 2: "Wheelchair", 6: "Sesame" }); round(put, 12, 5); }),
  "a straight top table by the wall, a note at two neighbours and one farther on": laid((put) => {
    for (let n = 0; n < 4; n += 1) put(7 + n * 1.83, 1.5, { name: "6ft Trestle Table", category: "table", widthM: 1.83, depthM: 0.76 });
    for (let n = 0; n < 12; n += 1) put(6.4 + n * 0.61, 0.8, { ...(n === 4 ? { note: "Sesame" } : n === 5 ? { note: "Vegan" } : n === 9 ? { note: "Wheelchair" } : {}) });
  }),
  "the Grand Hall with eighteen tables, two neighbours and three others with a note": laid((put) => {
    for (let table = 0; table < 18; table += 1) round(put, 2 + (table % 6) * 3.35, 1.95 + Math.floor(table / 6) * 3.3, table === 7 ? { 0: "Sesame", 1: "Vegan" } : table === 2 ? { 4: "Wheelchair" } : table === 9 ? { 5: "Sesame" } : table === 14 ? { 8: "Vegan" } : {});
  }),
  "a chair in each corner of the room": laid((put) => {
    round(put, 10, 5);
    put(0.25, 0.25, { note: "Sesame" }); put(20.75, 0.25, { note: "Vegan" }); put(20.75, 10.25, { note: "Wheelchair" }); put(0.25, 10.25, { note: "Vegan" });
  }),
} as const;
/** How many pixels a unit of the plan is wide on a screen of each of these widths, as the page draws it there. */
const SCREENS = { 320: 0.276, 390: 0.346, 768: 0.357, 1440: 0.463 } as const;
const EVERY = Object.entries(HALLS).flatMap(([hall, { plan, notes }]) => Object.entries(SCREENS).map(([width, scale]) => ({ hall, width, scale, plan, notes })));

/** Points all over a piece, its corners among them. */
function pointsOf({ object, center, corners, width }: ProjectedFootprint): readonly PlanPoint[] {
  const steps = Array.from({ length: 13 }, (_, n) => n / 12);
  if (object.collisionType === "cylinder") return steps.flatMap((far) => steps.map((turn) => ({ x: center.x + far * width / 2 * Math.cos(turn * 2 * Math.PI), y: center.y + far * width / 2 * Math.sin(turn * 2 * Math.PI) })));
  const [a, b, , d] = corners;
  if (a === undefined || b === undefined || d === undefined) throw new Error("a piece has four corners");
  return steps.flatMap((s) => steps.map((t) => ({ x: a.x + s * (b.x - a.x) + t * (d.x - a.x), y: a.y + s * (b.y - a.y) + t * (d.y - a.y) })));
}
/** Whether a point lies under a plate: a box with round ends. */
function under(plate: PlanBox, { x, y }: PlanPoint): boolean {
  const reach = (plate.bottom - plate.top) / 2;
  return Math.hypot(x - Math.min(plate.right - reach, Math.max(plate.left + reach, x)), y - plate.top - reach) < reach;
}
const covers = ({ plate }: ChairNoteMark, piece: ProjectedFootprint): boolean => pointsOf(piece).some((point) => under(plate, point));
/** Whether two boxes with round ends lie on each other. */
function overlap(one: PlanBox, other: PlanBox): boolean {
  const a = (one.bottom - one.top) / 2, b = (other.bottom - other.top) / 2;
  const across = Math.max(0, one.left + a - other.right + b, other.left + b - one.right + a);
  return Math.hypot(across, one.top + a - other.top - b) < a + b - 1e-6;
}
const chairsOf = (plan: ProjectedFrozenPlan): readonly ProjectedFootprint[] => plan.objects.filter(({ object }) => object.category === "chair");

describe("the numbers of the notes on guests' chairs", () => {
  it.each(EVERY)("leave every chair in sight, and each other: $hall, $width px wide", ({ plan, notes, scale }) => {
    const marks = chairNoteMarks(notes, plan, scale);
    expect(marks.map(({ number, chair }) => [number, chair.object.objectId])).toEqual(notes.flatMap(({ number, chairs }) => chairs.map((objectId) => [number, objectId])));
    for (const mark of marks) {
      const its = `${String(mark.number)} at ${mark.chair.object.objectId}`;
      expect(covers(mark, mark.chair), `${its} lies on its own chair`).toBe(false);
      expect(chairsOf(plan).filter((chair) => covers(mark, chair)), `${its} lies on another chair`).toEqual([]);
      expect(marks.filter((other) => other !== mark && overlap(mark.plate, other.plate)), `${its} lies on another number`).toEqual([]);
      expect([mark.plate.left >= 0, mark.plate.top >= 0, mark.plate.right <= 1000, mark.plate.bottom <= 600], `${its} leaves the picture`).toEqual([true, true, true, true]);
    }
  });

  it.each(EVERY)("lead to their own chair and end at its edge: $hall, $width px wide", ({ plan, notes, scale }) => {
    for (const { number, chair, plate, line } of chairNoteMarks(notes, plan, scale)) {
      const its = `${String(number)} at ${chair.object.objectId}`;
      expect(line.from, its).toEqual({ x: expect.closeTo((plate.left + plate.right) / 2, 6), y: expect.closeTo((plate.top + plate.bottom) / 2, 6) });
      // At the edge of its own chair, and near no other: the nearest of all points on the plan's chairs is one of its own.
      const nearest = chairsOf(plan).map((other) => ({ other, far: Math.min(...pointsOf(other).map((point) => Math.hypot(point.x - line.to.x, point.y - line.to.y))) })).sort((a, b) => a.far - b.far)[0];
      expect(nearest?.other.object.objectId, its).toBe(chair.object.objectId);
      const onward = { x: line.to.x + (line.to.x - chair.center.x) * 0.02, y: line.to.y + (line.to.y - chair.center.y) * 0.02 };
      const inward = { x: line.to.x - (line.to.x - chair.center.x) * 0.02, y: line.to.y - (line.to.y - chair.center.y) * 0.02 };
      expect([inside(chair, inward), inside(chair, onward)], `${its} ends at the edge`).toEqual([true, false]);
      const along = Array.from({ length: 200 }, (_, n) => ({ x: line.to.x + (line.from.x - line.to.x) * n / 199, y: line.to.y + (line.from.y - line.to.y) * n / 199 }));
      expect(chairsOf(plan).filter((other) => other !== chair && along.some((point) => inside(other, point))), `${its} leads over another chair`).toEqual([]);
      // Seen, and short: a thumb's width at the most.
      const seen = (Math.hypot(line.from.x - line.to.x, line.from.y - line.to.y) - (plate.bottom - plate.top) / 2) * scale;
      expect(seen, its).toBeGreaterThan(3.9);
      expect(seen, its).toBeLessThan(40);
    }
  });

  it.each(EVERY)("are as large on every screen, with ground for a finger that no two share: $hall, $width px wide", ({ plan, notes, scale }) => {
    const marks = chairNoteMarks(notes, plan, scale);
    expect(NOTE_DIGITS_PX).toBeGreaterThanOrEqual(13);
    for (const { plate, press } of marks) {
      expect((plate.bottom - plate.top) * scale).toBeCloseTo(18, 6);
      expect(Math.min(press.right - press.left, press.bottom - press.top) * scale).toBeGreaterThanOrEqual(24 - 1e-6);
    }
    for (const [n, one] of marks.entries()) expect(marks.filter((other, m) => m !== n && overlap(one.press, other.press))).toEqual([]);
  });

  it("stand in the same places every time, whatever else is asked of the plan", () => {
    const { plan, notes } = HALLS["the Grand Hall with eighteen tables, two neighbours and three others with a note"];
    const places = (scale: number) => chairNoteMarks(notes, plan, scale).map(({ plate }) => plate);
    expect(places(0.346)).toEqual(places(0.346));
    expect(places(0.346)).not.toEqual(places(0.276));
  });

  it("have room for all their digits", () => {
    const { plan, notes } = HALLS["a chair in each corner of the room"];
    const wide = (number: number): number => {
      const [mark] = chairNoteMarks(notes.slice(0, 1).map((note) => ({ ...note, number })), plan, 0.346);
      return mark === undefined ? 0 : (mark.plate.right - mark.plate.left) * 0.346;
    };
    expect(wide(9)).toBeCloseTo(18, 6);
    // Two figures of 13 px, and as much free at their ends as round one.
    expect(wide(12)).toBeGreaterThan(24);
    expect(wide(120)).toBeGreaterThan(wide(12) + 8);
  });

  it("stand on the floor beside their chair, not on its table, where there is room between the tables", () => {
    // Ten tables in two rows, and one guest at each of them, on every side.
    const { plan, notes } = laid((put) => { for (let table = 0; table < 10; table += 1) round(put, 2.6 + (table % 5) * 3.95, table < 5 ? 3.1 : 7.4, { [table]: "Sesame" }); });
    const tables = plan.objects.filter(({ object }) => object.category === "table");
    for (const width of [390, 768, 1440] as const) {
      const marks = chairNoteMarks(notes, plan, SCREENS[width]);
      expect(marks).toHaveLength(10);
      expect(marks.filter((mark) => tables.some((table) => covers(mark, table))).map(({ chair }) => chair.object.objectId), String(width)).toEqual([]);
    }
  });

  it("go round a neighbour's number, and only the one between two others may take its own table's top, in the full hall on a desk", () => {
    // Three guests side by side, at each side of a table in the middle of eighteen.
    for (let seat = 0; seat < 10; seat += 1) {
      const { plan, notes } = laid((put) => {
        for (let table = 0; table < 18; table += 1) round(put, 2 + (table % 6) * 3.35, 1.95 + Math.floor(table / 6) * 3.3, table === 7 ? { [seat]: "Sesame", [(seat + 1) % 10]: "Vegan", [(seat + 2) % 10]: "Wheelchair" } : {});
      });
      const marks = chairNoteMarks(notes, plan, SCREENS[1440]);
      expect(marks).toHaveLength(3);
      const from = `from seat ${String(seat)}`, own = plan.objects.filter(({ object }) => object.category === "table")[7];
      const onSomething = marks.flatMap((mark) => plan.objects.filter((piece) => covers(mark, piece)));
      expect(onSomething.filter((piece) => piece !== own).map(({ object }) => object.name), from).toEqual([]);
      expect(onSomething.length, from).toBeLessThanOrEqual(1);
      // None stands nearer to a neighbour than to its own guest.
      const away = (point: PlanPoint, piece: ProjectedFootprint): number => Math.min(...pointsOf(piece).map(({ x, y }) => Math.hypot(point.x - x, point.y - y)));
      expect(marks.filter((mark) => marks.some((other) => other !== mark && away(mark.line.from, other.chair) < away(mark.line.from, mark.chair))).map(({ number }) => number), from).toEqual([]);
    }
  });

  /** Eleven tables as a wedding has them, and guests side by side at one of them with a note each: every table, from every seat. */
  const seatings = (guests: number, across: number, down: number, said = ["Sesame", "Wheelchair"]): { readonly plan: ProjectedFrozenPlan; readonly notes: readonly ChairNote[]; readonly at: number; readonly from: string }[] => Array.from({ length: 110 }, (_, n) => {
    const at = Math.floor(n / 10), words = said.slice(0, guests);
    return { at, from: `table ${String(at)}, seat ${String(n % 10)}`, ...laid((put) => {
      for (let table = 0; table < 11; table += 1) round(put, 2.4 + (table % 4) * across, 1.9 + Math.floor(table / 4) * down, table === at ? Object.fromEntries(words.map((note, guest) => [(n + guest) % 10, note])) : {});
    }) };
  });

  // On paper a table's own number stands on the table, so a note's number there would be read as one.
  it.each(Object.entries(SCREENS))("stand on no table but their guest's own, and on no chair, for one guest and for two side by side: %s px wide", (_width, scale) => {
    for (const guests of [1, 2]) {
      // Set close, as a full evening is: here the next table's top is often the nearest ground that is not floor.
      const amiss = seatings(guests, 3.2, 2.8).flatMap(({ plan, notes, at, from }) => {
        const marks = chairNoteMarks(notes, plan, scale), others = plan.objects.filter(({ object }) => object.category === "table").filter((_table, n) => n !== at);
        expect(marks, from).toHaveLength(guests);
        return [...others, ...chairsOf(plan)].some((piece) => marks.some((mark) => covers(mark, piece))) ? [from] : [];
      });
      expect(amiss, `${String(guests)} at one table`).toEqual([]);
    }
  });

  it.each(Object.entries(SCREENS))("stand nearer to their own guest than to the neighbour with another note: %s px wide", (_width, scale) => {
    const away = (point: PlanPoint, piece: ProjectedFootprint): number => Math.min(...pointsOf(piece).map(({ x, y }) => Math.hypot(point.x - x, point.y - y)));
    const amiss = seatings(2, 3.4, 3.3).flatMap(({ plan, notes, from }) => {
      const marks = chairNoteMarks(notes, plan, scale);
      return marks.some((mark) => marks.some((other) => other !== mark && away(mark.line.from, other.chair) < away(mark.line.from, mark.chair))) ? [from] : [];
    });
    // Where the next table leaves no ground on the guest's own side, the line alone says whose it is.
    expect(amiss.length, amiss.join("; ")).toBeLessThanOrEqual(6);
  });

  // Two of the planner's own Top table sets back to back, at its own distances: every trestle of the long table is its guests' own.
  it.each(Object.entries(SCREENS))("stand on no other table and lead over no guest at long tables two trestles deep: %s px wide", (_width, scale) => {
    const amiss = [1, 2].flatMap((guests) => Array.from({ length: 90 }, (_, n) => n).filter((n) => guests === 1 || n % 15 < 14).flatMap((n) => {
      const { plan, notes } = laid((put) => {
        for (let table = 0; table < 3; table += 1) {
          const y = 5.25 + (table - 1) * 3.65;
          for (let part = 0; part < 10; part += 1) put(6.84 + (part % 5) * 1.83, y + (part < 5 ? -0.38 : 0.38), { name: "6ft Trestle Table", category: "table", widthM: 1.83, depthM: 0.76 });
          for (let seat = 0; seat < 30; seat += 1) {
            const at = table * 30 + seat, guest = at - n;
            put(6.23 + (seat % 15) * 0.61, y + (seat < 15 ? -1.06 : 1.06), guest >= 0 && guest < guests ? { note: ["Sesame", "Wheelchair"][guest] } : {});
          }
        }
      });
      const own = Math.floor(n / 30), marks = chairNoteMarks(notes, plan, scale);
      expect(marks).toHaveLength(guests);
      const others = plan.objects.filter(({ object }) => object.category === "table").filter((_part, part) => Math.floor(part / 10) !== own);
      const over = marks.some(({ chair, line }) => chairsOf(plan).some((other) => other !== chair && Array.from({ length: 100 }, (_, step) => step / 99)
        .some((along) => inside(other, { x: line.to.x + (line.from.x - line.to.x) * along, y: line.to.y + (line.from.y - line.to.y) * along }))));
      return over || others.some((piece) => marks.some((mark) => covers(mark, piece))) ? [`${String(guests)} from seat ${String(n)}`] : [];
    }));
    expect(amiss).toEqual([]);
  });

  it("stand as near as there is room beside two guests with one and the same note: either number says it of both", () => {
    const lines = (said: string[]): number => seatings(2, 3.2, 2.8, said).reduce((sum, { plan, notes }) => sum + chairNoteMarks(notes, plan, SCREENS[390])
      .reduce((length, { line }) => length + Math.hypot(line.from.x - line.to.x, line.from.y - line.to.y), 0), 0);
    expect(lines(["Sesame", "Sesame"])).toBeLessThan(lines(["Sesame", "Wheelchair"]) * 0.95);
  });

  it("stand on a table's top where the floor round the chair is full, before they cover a chair", () => {
    // Three rows of chairs, one behind the other, along a deep block of tables: the guest in the middle of the first has no floor near.
    const hemmed = laid((put) => {
      put(10, 3.5, { name: "Block of tables", category: "table", widthM: 14, depthM: 5 });
      for (let row = 0; row < 3; row += 1) for (let n = 0; n < 28; n += 1) put(3.25 + n * 0.5, 6.35 + row * 0.55, row === 0 && n === 14 ? { note: "Sesame" } : {});
    });
    const [mark] = chairNoteMarks(hemmed.notes, hemmed.plan, SCREENS[390]);
    const table = hemmed.plan.objects[0];
    if (mark === undefined || table === undefined) throw new Error("the guest and the table are on the plan");
    expect(inside(table, mark.line.from)).toBe(true);
    expect(chairsOf(hemmed.plan).filter((chair) => covers(mark, chair))).toEqual([]);
  });

  it("stand the same whether the words on a chair are its note or a name typed on the seat", () => {
    const some = laid((put) => { for (let table = 0; table < 6; table += 1) round(put, 2.6 + (table % 3) * 3.4, 2 + Math.floor(table / 3) * 3, Object.fromEntries([0, 1, 2, 5, 6].map((seat) => [seat, `Guest ${String(table)}.${String(seat)}`]))); });
    // The plan as the sheet keeps it: what is typed as a seat's name is no note there, and only the list of the notes says it.
    const named: ProjectedFrozenPlan = { ...some.plan, objects: some.plan.objects.map((piece) => ({ ...piece, object: { ...piece.object, note: undefined } })) };
    for (const scale of Object.values(SCREENS)) {
      const places = (plan: ProjectedFrozenPlan) => chairNoteMarks(some.notes, plan, scale).map(({ plate }) => plate);
      expect(places(named)).toEqual(places(some.plan));
    }
  });

  it("never lie on a chair that has a note, though a hundred and twenty have one", () => {
    const full = laid((put) => { for (let table = 0; table < 20; table += 1) round(put, 2.6 + (table % 5) * 3.95, 1.4 + Math.floor(table / 5) * 2.55, Object.fromEntries([0, 1, 2, 5, 6, 8].map((seat) => [seat, `Guest ${String(table)}.${String(seat)}`]))); });
    for (const scale of Object.values(SCREENS)) {
      const marks = chairNoteMarks(full.notes, full.plan, scale);
      expect(marks).toHaveLength(120);
      const noted = marks.map(({ chair }) => chair);
      expect(marks.filter((mark) => noted.some((chair) => covers(mark, chair))).map(({ number }) => number), String(scale)).toEqual([]);
      // Where so many stand close, each still has its own ground to press, down to its plate.
      const takes = marks.flatMap((one, n) => marks.slice(n + 1).filter((other) => overlap(one.press, other.press) && !overlap(one.plate, other.plate)).map((other) => [one.number, other.number]));
      expect(takes, String(scale)).toEqual([]);
    }
  });

  /** A recital in the round numbers of a hall: ten rows of twelve with an aisle, a name on every seat but one, and there a need. */
  const recital = (() => {
    const full = laid((put) => { for (let row = 0; row < 10; row += 1) for (let n = 0; n < 12; n += 1) put(6.5 + n * 0.55 + (n < 6 ? 0 : 1.7), 3.2 + row * 0.62, { note: row === 6 && n === 5 ? "Nut allergy" : `Guest ${String(row)}.${String(n)}` }); });
    const need = full.notes.filter(({ note }) => note === "Nut allergy"), names = full.notes.filter(({ note }) => note !== "Nut allergy");
    // The plan as the sheet keeps it, a name being no note there; the need first, then the names from the left, row by row.
    return {
      plan: { ...full.plan, objects: full.plan.objects.map((piece) => ({ ...piece, object: { ...piece.object, note: piece.object.note === "Nut allergy" ? "Nut allergy" : undefined } })) } satisfies ProjectedFrozenPlan,
      notes: [...need.map((entry) => ({ ...entry, number: 1 })), ...names.map((entry, n) => ({ ...entry, number: n + 2, name: true as const }))],
    };
  })();

  it.each([...Object.values(SCREENS), ON_PAPER])("a name on every seat: each number on its own chair or beside it, none on another, and as many as there is room for: %s", (scale) => {
    const { plan, notes } = recital, marks = chairNoteMarks(notes, plan, scale), [need, ...names] = marks;
    expect([need?.number, need?.onChair]).toEqual([1, false]);
    // One that would touch another on its own chair stands on free floor near by, and its line comes over no other chair.
    const beside = names.filter(({ onChair }) => !onChair);
    expect(beside.length).toBeGreaterThan(5);
    for (const mark of beside) {
      expect(chairsOf(plan).filter((chair) => covers(mark, chair)), String(mark.number)).toEqual([]);
      const along = Array.from({ length: 100 }, (_, n) => ({ x: mark.line.to.x + (mark.line.from.x - mark.line.to.x) * n / 99, y: mark.line.to.y + (mark.line.from.y - mark.line.to.y) * n / 99 }));
      expect(chairsOf(plan).filter((other) => other !== mark.chair && along.some((point) => inside(other, point))), String(mark.number)).toEqual([]);
      expect(marks.filter((other) => other !== mark && along.some((point) => under(other.plate, point))).map(({ number }) => number), String(mark.number)).toEqual([]);
    }
    for (const { number, chair, plate, line } of names.filter(({ onChair }) => onChair)) {
      expect([(plate.left + plate.right) / 2, (plate.top + plate.bottom) / 2], String(number)).toEqual([expect.closeTo(chair.center.x, 6), expect.closeTo(chair.center.y, 6)]);
      expect(line.from).toEqual(line.to);
      // Its figures fit: 0.64 of their size wide each, 0.727 high.
      expect((plate.right - plate.left) * scale, String(number)).toBeGreaterThanOrEqual(NOTE_DIGITS_PX * 0.64 * String(number).length + 2);
      expect((plate.bottom - plate.top) * scale, String(number)).toBeGreaterThanOrEqual(NOTE_DIGITS_PX * 0.727 + 1);
    }
    for (const [n, one] of marks.entries()) {
      const others = marks.slice(n + 1);
      expect(others.filter((other) => overlap(one.plate, other.plate)).map(({ number }) => [one.number, number])).toEqual([]);
      expect(others.filter((other) => overlap(one.press, other.press)).map(({ number }) => [one.number, number])).toEqual([]);
    }
    // One in the front row for every three seats at the least, and a good many in all.
    expect(names.filter(({ chair }) => chair.object.z < 3.3).length).toBeGreaterThanOrEqual(4);
    expect(names.length).toBeGreaterThanOrEqual(scale === ON_PAPER ? 80 : 30);
    // None is left out for nothing: each that is not there would touch one that is.
    const drawn = new Set(names.map(({ number }) => number));
    const half = (number: number): number => (NOTE_DIGITS_PX * 0.64 * String(number).length + 3) / 2 / scale, high = (NOTE_DIGITS_PX * 0.727 / 2 + 1) / scale;
    for (const { number, chairs } of notes.filter(({ number: its }) => its > 1 && !drawn.has(its))) {
      const { x, y } = plan.objects.find(({ object }) => object.objectId === chairs[0])?.center ?? { x: 0, y: 0 };
      const line = marks.filter(({ onChair }) => !onChair).flatMap((mark) => Array.from({ length: 60 }, (_, n) => ({ x: mark.line.from.x + (mark.line.to.x - mark.line.from.x) * n / 59, y: mark.line.from.y + (mark.line.to.y - mark.line.from.y) * n / 59 })));
      const box = { left: x - half(number), right: x + half(number), top: y - high, bottom: y + high };
      expect(marks.some(({ plate }) => overlap(plate, box)) || line.some((point) => under(box, point)), String(number)).toBe(true);
    }
  });

  it("a name on every seat: the one that the plan has no room for is told by the nearest that it has", () => {
    const { plan, notes } = recital, drawn = new Set(chairNoteMarks(notes, plan, ON_PAPER).map(({ note }) => note)), places = chairNamePlaces(notes, plan, ON_PAPER);
    const left = notes.filter(({ note }) => !drawn.has(note));
    expect(left.length).toBeGreaterThan(10);
    expect([...places.keys()].sort()).toEqual(left.map(({ note }) => note).sort());
    const chairAt = (number: number) => chairsOf(plan).find(({ object }) => object.objectId === notes.find((entry) => entry.number === number)?.chairs[0])?.object;
    let read = 0;
    for (const { number, note } of left) {
      const said = /^(right|left) of (\d+)$/u.exec(places.get(note) ?? ""), own = chairAt(number), from = chairAt(Number(said?.[2] ?? 0));
      if (said === null || own === undefined || from === undefined) continue;
      read += 1;
      // The next chair of the same row, on the side that is said.
      expect([own.z, own.x > from.x ? "right" : "left"], note).toEqual([from.z, said[1]]);
      expect(Math.abs(own.x - from.x), note).toBeLessThan(2.3);
    }
    expect(read).toBeGreaterThan(left.length / 2);
    // A few names have room for all their numbers, beside their chairs.
    expect(chairNamePlaces(notes.slice(0, 13), plan, ON_PAPER).size).toBe(0);
  });

  it("a name on every seat: no number lies on the line of a note, wherever in the rows its chair is", () => {
    const { plan, notes } = recital;
    let near = 0;
    for (const scale of [SCREENS[390], SCREENS[1440], ON_PAPER]) {
      for (const need of [2, 9, 17, 30, 43, 58, 66, 75, 88, 101]) {
        // The note is on another chair each time, and the chair that had it has a name.
        const moved = notes.map((entry, n) => ({ ...entry, chairs: (n === 0 ? notes[need] : n === need ? notes[0] : entry)?.chairs ?? [] }));
        const [mark, ...names] = chairNoteMarks(moved, plan, scale);
        if (mark === undefined || mark.onChair) throw new Error("the note's number stands beside its chair");
        const { from, to } = mark.line, line = Array.from({ length: 200 }, (_, n) => ({ x: from.x + (to.x - from.x) * n / 199, y: from.y + (to.y - from.y) * n / 199 }));
        expect(names.filter(({ plate }) => line.some((point) => under(plate, point))).map(({ number }) => number), `${String(need)} at ${String(scale)}`).toEqual([]);
        near += Math.hypot(to.x - from.x, to.y - from.y) * scale > 24 ? 1 : 0;
      }
    }
    // Some of these lines are longer than a number is wide, so they lead past other chairs.
    expect(near).toBeGreaterThan(0);
  });

  it("a name on every seat: the one that is looked for stands beside its chair with its line, over none, and no other moves", () => {
    const { plan, notes } = recital;
    for (const scale of [...Object.values(SCREENS), ON_PAPER]) {
      const before = chairNoteMarks(notes, plan, scale);
      for (const { number, note, chairs } of notes.filter((_entry, n) => n > 0 && n % 17 === 0)) {
        const marks = chairNoteMarks(notes, plan, scale, note), its = marks.filter((mark) => mark.note === note);
        expect(its.map(({ onChair, chair }) => [onChair, chair.object.objectId]), String(number)).toEqual([[false, chairs[0]]]);
        const [mark] = its;
        if (mark === undefined) throw new Error("it is on the plan");
        expect(covers(mark, mark.chair)).toBe(false);
        expect(marks.filter((other) => other !== mark && other.onChair && overlap(other.plate, mark.plate)).map((other) => other.number)).toEqual([]);
        // The others are those there were, in their places.
        for (const other of marks) if (other !== mark) expect(other.plate).toEqual(before.find((was) => was.number === other.number && was.chair === other.chair)?.plate);
      }
    }
  });

  it("names on twelve chairs still stand beside them, each with its line; from the thirteenth on they stand on the chairs", () => {
    const { plan, notes } = recital;
    expect([12, 13].map((names) => chairNoteMarks(notes.slice(0, names + 1), plan, SCREENS[1440]).filter(({ onChair }) => onChair).length > 0)).toEqual([false, true]);
    // A hundred and twenty notes are not names, and none of them is left out.
    const needs = notes.map(({ number, note, chairs }) => ({ number, note, chairs }));
    expect(chairNoteMarks(needs, plan, SCREENS[1440]).filter(({ onChair }) => !onChair)).toHaveLength(120);
  });

  it("end at the edge of a round stool as well, turned or not", () => {
    const stool = laid((put) => { put(5, 5, { collisionType: "cylinder", widthM: 0.6, depthM: 0.3, rotationY: 0.7, note: "Sesame" }); round(put, 5, 6.5); });
    const [mark] = chairNoteMarks(stool.notes, stool.plan, SCREENS[390]);
    if (mark === undefined) throw new Error("the stool is on the plan");
    const { x, y } = mark.line.to, { center, width, depth } = mark.chair, c = Math.cos(0.7), s = Math.sin(0.7);
    // Back into the stool's own axes, which its corners are turned by.
    const across = c * (x - center.x) - s * (y - center.y), along = s * (x - center.x) + c * (y - center.y);
    expect((across / (width / 2)) ** 2 + (along / (depth / 2)) ** 2).toBeCloseTo(1, 6);
  });
});

/** Whether a point lies in a square piece, by its own two sides. */
function inside({ center, corners, width, depth }: ProjectedFootprint, point: PlanPoint): boolean {
  const [a, b, , d] = corners;
  if (a === undefined || b === undefined || d === undefined) throw new Error("a piece has four corners by its own sides");
  const x = point.x - center.x, y = point.y - center.y;
  return Math.abs((x * (b.x - a.x) + y * (b.y - a.y)) / width) <= width / 2 && Math.abs((x * (d.x - a.x) + y * (d.y - a.y)) / depth) <= depth / 2;
}
