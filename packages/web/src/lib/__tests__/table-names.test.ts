import { describe, expect, it } from "vitest";
import type { ChairNote, HallkeeperFloorPlan } from "@omnitwin/types";
import { chairNoteMarks } from "../chair-note-marks.js";
import { prepareFrozenPlan, type ProjectedFrozenPlan } from "../hallkeeper-frozen-plan.js";
import { tableNames } from "../table-names.js";

type Piece = HallkeeperFloorPlan["objects"][number];
const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ROUND = { widthM: 1.83, depthM: 1.83, collisionType: "cylinder" } as const, TRESTLE = { widthM: 1.83, depthM: 0.76 } as const;
/** The Grand Hall with these pieces: tables, but for what says that it is a chair. */
function laid(pieces: readonly (Partial<Piece> & { readonly x: number; readonly z: number })[]): ProjectedFrozenPlan {
  const result = prepareFrozenPlan({ coordinateSpace: "real_m_v1", outline: [{ x: 0, z: 0 }, { x: 21, z: 0 }, { x: 21, z: 10.5 }, { x: 0, z: 10.5 }],
    objects: pieces.map((piece, n) => ({ objectId: uuid(n + 1), assetDefinitionId: uuid(900), name: piece.category === "chair" ? "Banquet Chair" : "Table", category: "table", rotationY: 0, scale: 1, widthM: 0.45, depthM: 0.45, collisionType: "box", ...piece })) });
  if (result.kind !== "saved") throw new Error("the plan was not read");
  return result.plan;
}
/** How many pixels a unit of the plan is wide: on a phone, on a desk and on paper. */
const SCALES = { phone: 0.346, desk: 0.463, paper: 0.7 } as const;
const called = (plan: ProjectedFrozenPlan, scale: number, notes: readonly ChairNote[] = []): readonly string[] => tableNames(plan, scale, chairNoteMarks(notes, plan, scale)).map(({ says }) => says);

describe("the tables' names on the page's plan", () => {
  const dinner = laid(Array.from({ length: 15 }, (_, n) => ({ x: 2.4 + (n % 5) * 4, z: 2 + Math.floor(n / 5) * 3.2, ...ROUND, label: `Table ${String(n + 1)}` }))
    .flatMap((table) => [table, ...Array.from({ length: 10 }, (_, seat) => ({ category: "chair", x: table.x + 1.2 * Math.sin(seat * Math.PI / 5), z: table.z - 1.2 * Math.cos(seat * Math.PI / 5), rotationY: Math.PI - seat * Math.PI / 5 }))]));

  it.each(Object.entries(SCALES))("each of fifteen tables has its number in its middle: %s", (_where, scale) => {
    const names = tableNames(dinner, scale, []);
    expect(names.map(({ says }) => says)).toEqual(Array.from({ length: 15 }, (_, n) => String(n + 1)));
    for (const { id, at } of names) expect(at).toEqual(dinner.objects.find(({ object }) => object.objectId === id)?.center);
  });

  it("leaves out what has no room on its table, on a slanted one as well, and what is not named", () => {
    const plan = laid([{ x: 3, z: 3, ...TRESTLE, label: "Table 4" }, { x: 8, z: 3, ...TRESTLE, label: "Top table" }, { x: 13, z: 3, ...TRESTLE, rotationY: Math.PI / 2, label: "Table 12" }, { x: 17, z: 3, ...TRESTLE, rotationY: Math.PI / 4, label: "Gift table" }, { x: 3, z: 7, ...ROUND, label: "The Merchant Company" }, { x: 8, z: 7, ...ROUND }, { x: 13, z: 7, ...ROUND, scale: 0.4, label: "Table 9" }]);
    expect([called(plan, SCALES.phone), called(plan, SCALES.paper)]).toEqual([["4", "9"], ["4", "Top table", "12", "9"]]);
  });

  it("stands over no chair, and gives way to a guest's number", () => {
    const pushedIn = laid([{ x: 3, z: 3, ...ROUND, label: "Table 1" }, { category: "chair", x: 3, z: 3.1 }]);
    expect(called(pushedIn, SCALES.paper)).toEqual([]);
    const numbers = chairNoteMarks([{ number: 1, note: "Sesame", chairs: [uuid(3)], onPlan: true }], dinner, SCALES.phone), [mark] = numbers, table = dinner.objects[0]?.center;
    if (mark === undefined || table === undefined) throw new Error("the note has a number");
    expect(tableNames(dinner, SCALES.phone, numbers).length).toBeGreaterThan(13);
    // The same number, drawn in the middle of the first table.
    const reach = (mark.plate.right - mark.plate.left) / 2, plate = { left: table.x - reach, right: table.x + reach, top: table.y - reach, bottom: table.y + reach };
    expect(tableNames(dinner, SCALES.phone, [{ ...mark, plate }]).map(({ says }) => says)).not.toContain("1");
  });
});
