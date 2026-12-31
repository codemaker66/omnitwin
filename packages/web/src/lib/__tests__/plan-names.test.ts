import { describe, expect, it } from "vitest";
import { SCOTTISH_GANGWAY_GUIDANCE, plateBox, type GangwayPlace, type HallkeeperFloorPlan, type PlateBox } from "@omnitwin/types";
import { GANGWAY_PLATE_H, gangwayMarks, gangwayPlateWidth } from "../gangway-marks.js";
import { prepareFrozenPlan, type ProjectedFrozenPlan } from "../hallkeeper-frozen-plan.js";
import { PLAN_NAME_PX, namesOnPlan } from "../plan-names.js";

// ---------------------------------------------------------------------------
// The tables' names on a plan that is drawn at any size: always the size of
// type, inside their pieces or not there at all, and never under a mark.
// ---------------------------------------------------------------------------

const ROOM: HallkeeperFloorPlan["outline"] = [{ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 20, z: 10 }, { x: 0, z: 10 }];
const table = (tail: string, x: number, label?: string): HallkeeperFloorPlan["objects"][number] => ({
  objectId: `00000000-0000-4000-8000-0000000000${tail}`, assetDefinitionId: "00000000-0000-4000-8000-000000000002", name: "Round table", category: "table",
  x, z: 1.4, rotationY: 0, scale: 1, widthM: 1.8, depthM: 1.8, collisionType: "cylinder", ...(label === undefined ? {} : { label }),
});
function plan(...objects: HallkeeperFloorPlan["objects"]): ProjectedFrozenPlan {
  const prepared = prepareFrozenPlan({ coordinateSpace: "real_m_v1", outline: ROOM, objects });
  if (prepared.kind !== "saved") throw new Error("no plan");
  return prepared.plan;
}
const PHONE = 0.35, DESK = 0.9;
const texts = (drawn: ProjectedFrozenPlan, scale: number): readonly string[] => namesOnPlan(drawn, scale).map(({ text }) => text);

describe("the names on a plan", () => {
  it("are the numbers of the numbered tables, and nothing on a piece that nobody named", () => {
    expect(texts(plan(table("a1", 3, "Table 5"), table("a2", 9), table("a3", 15, "12")), PHONE)).toEqual(["5", "12"]);
  });

  it("are the size of type at any size of the plan", () => {
    const drawn = plan(table("a1", 3, "Table 5"));
    for (const scale of [PHONE, DESK]) expect((namesOnPlan(drawn, scale)[0]?.size ?? 0) * scale).toBeCloseTo(PLAN_NAME_PX, 6);
  });

  it("are left out where they would hang over their piece, and are there once the plan is larger", () => {
    const drawn = plan(table("a1", 3, "Buffet"), table("a2", 9, "7"));
    expect(texts(drawn, PHONE)).toEqual(["7"]);
    expect(texts(drawn, DESK)).toEqual(["Buffet", "7"]);
  });

  it("are covered by no mark of a tight gangway", () => {
    const drawn = plan(table("a1", 3, "Table 5"));
    const tight: GangwayPlace = {
      id: "gangway:zMin:g-1+wall:zMin", widthM: 0.5, guidance: SCOTTISH_GANGWAY_GUIDANCE, gangway: "the window wall", sides: ["the window wall", "Table 5"],
      location: { kind: "polygon", points: [{ x: 2.1, z: 0 }, { x: 3.9, z: 0 }, { x: 3.9, z: 2.2 }, { x: 2.1, z: 2.2 }] }, decision: null,
    };
    const names = namesOnPlan(drawn, DESK), box = names[0]?.box;
    const covers = (written: readonly PlateBox[]): boolean => {
      const mark = gangwayMarks([tight], drawn, written)[0];
      if (mark === undefined || box === undefined) throw new Error("nothing drawn");
      const plate = plateBox({ at: mark.plate, width: gangwayPlateWidth(mark.mark), height: GANGWAY_PLATE_H });
      return plate.left < box.right && box.left < plate.right && plate.top < box.bottom && box.top < plate.bottom;
    };
    expect(covers([])).toBe(true);
    expect(covers(names.map((one) => one.box))).toBe(false);
  });
});
