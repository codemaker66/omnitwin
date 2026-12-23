import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { getCatalogueItemBySlug } from "../catalogue.js";
import { computeChairBrushSummary, CHAIR_BRUSH_MAX_ITEMS } from "../chair-brush.js";
import { toRenderSpace } from "../../constants/scale.js";

const chair = getCatalogueItemBySlug("banquet-chair");

const UP = new Vector3(0, 1, 0);

/** Where a chair's own side (+X) or front (+Z) points in the room once it is turned: three.js's answer, not ours. */
function pointsTo(own: "side" | "front", rotationY: number): { readonly x: number; readonly z: number } {
  const axis = own === "side" ? new Vector3(1, 0, 0) : new Vector3(0, 0, 1);
  axis.applyAxisAngle(UP, rotationY);
  return { x: axis.x, z: axis.z };
}

describe("computeChairBrushSummary", () => {
  it("turns a mostly straight drag into a row of chairs", () => {
    expect(chair).toBeDefined();
    if (chair === undefined) throw new Error("Missing banquet chair");

    const summary = computeChairBrushSummary(chair, 0, 0, toRenderSpace(4.5), toRenderSpace(0.1), 0);

    expect(summary.mode).toBe("row");
    expect(summary.rows).toBe(1);
    expect(summary.columns).toBeGreaterThan(4);
    expect(summary.points[0]).toMatchObject({ x: 0, z: 0, rotationY: 0 });
    expect(summary.points.at(-1)?.x).toBeGreaterThan(summary.points[0]?.x ?? 0);
  });

  it("turns a diagonal area drag into a block of chairs", () => {
    expect(chair).toBeDefined();
    if (chair === undefined) throw new Error("Missing banquet chair");

    const summary = computeChairBrushSummary(chair, 0, 0, toRenderSpace(3.5), toRenderSpace(3.2), 0);

    expect(summary.mode).toBe("block");
    expect(summary.columns).toBeGreaterThan(2);
    expect(summary.rows).toBeGreaterThan(2);
    expect(summary.points.length).toBe(summary.columns * summary.rows);
  });

  it("inherits rotation so rows can be laid out on a rotated axis", () => {
    expect(chair).toBeDefined();
    if (chair === undefined) throw new Error("Missing banquet chair");

    const summary = computeChairBrushSummary(chair, 0, 0, 0, toRenderSpace(4), Math.PI / 2);

    expect(summary.mode).toBe("row");
    expect(summary.points).toHaveLength(summary.columns);
    expect(summary.points.every((point) => point.rotationY === Math.PI / 2)).toBe(true);
    expect(Math.abs(summary.points.at(-1)?.z ?? 0)).toBeGreaterThan(2);
  });

  it("caps very large chair fields", () => {
    expect(chair).toBeDefined();
    if (chair === undefined) throw new Error("Missing banquet chair");

    const summary = computeChairBrushSummary(chair, 0, 0, toRenderSpace(100), toRenderSpace(100), 0);

    expect(summary.points).toHaveLength(CHAIR_BRUSH_MAX_ITEMS);
  });

  // Q and E turn the chair in hand by 15 degrees at a time (T-1027).
  describe.each([-75, -60, -45, -30, -15, 0, 15, 30, 45, 60, 75, 90])("with the chair turned %i degrees", (degrees) => {
    const rotationY = (degrees * Math.PI) / 180;
    const dragM = toRenderSpace(4);

    it.each(["side", "front"] as const)("a drag along the chair's own %s sets the row under the pointer", (own) => {
      if (chair === undefined) throw new Error("Missing banquet chair");
      const way = pointsTo(own, rotationY);
      const startX = 3;
      const startZ = -2;

      const summary = computeChairBrushSummary(chair, startX, startZ, startX + way.x * dragM, startZ + way.z * dragM, rotationY);

      expect(summary.mode).toBe("row");
      expect(summary.points.length).toBeGreaterThan(5);
      const spacing = toRenderSpace(Math.max(own === "side" ? chair.width : chair.depth, 0.45) + 0.12);
      for (const [index, point] of summary.points.entries()) {
        // On the line that was drawn, one spacing after another, and still turned as the chair in hand is.
        expect(point.x).toBeCloseTo(startX + way.x * spacing * index, 6);
        expect(point.z).toBeCloseTo(startZ + way.z * spacing * index, 6);
        expect(point.rotationY).toBe(rotationY);
      }
      const last = summary.points.at(-1);
      if (last === undefined) throw new Error("No chair was set");
      expect(Math.hypot(startX + way.x * dragM - last.x, startZ + way.z * dragM - last.z)).toBeLessThan(spacing);
    });

    it("a drag across both sets a block whose far corner is under the pointer", () => {
      if (chair === undefined) throw new Error("Missing banquet chair");
      const side = pointsTo("side", rotationY);
      const front = pointsTo("front", rotationY);
      const endX = (side.x + front.x) * dragM;
      const endZ = (side.z + front.z) * dragM;

      const summary = computeChairBrushSummary(chair, 0, 0, endX, endZ, rotationY);

      expect(summary.mode).toBe("block");
      const last = summary.points.at(-1);
      if (last === undefined) throw new Error("No chair was set");
      expect(Math.hypot(endX - last.x, endZ - last.z)).toBeLessThan(toRenderSpace(Math.hypot(chair.width + 0.12, chair.depth + 0.12)));
    });
  });
});
