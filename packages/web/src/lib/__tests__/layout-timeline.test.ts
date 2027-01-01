import { describe, expect, it } from "vitest";
import {
  CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE,
} from "@omnitwin/types";
import type { PlacedItem } from "../placement.js";
import {
  buildTimelineItemTransitionPlan,
  interpolateTimelineItemTransitionPlan,
  placedItemsFromCanonicalSnapshot,
} from "../layout-timeline.js";

function placed(
  id: string,
  catalogueItemId: string,
  x: number,
  z: number,
  rotationY = 0,
): PlacedItem {
  return {
    id,
    catalogueItemId,
    label: "",
    x,
    y: 0,
    z,
    rotationY,
    clothed: false,
    clothStyle: null,
    tableSetting: null,
    groupId: null,
  };
}

const interpolateTimelineItems = (from: readonly PlacedItem[], to: readonly PlacedItem[], progress: number): readonly PlacedItem[] =>
  interpolateTimelineItemTransitionPlan(buildTimelineItemTransitionPlan(from, to), progress);

describe("layout timeline model", () => {
  it("parses real canonical snapshot objects into read-only scene items", () => {
    const items = placedItemsFromCanonicalSnapshot(CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE);
    expect(items).not.toBeNull();
    expect(items?.length).toBe(CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.objects.length);
    expect(items?.map((item) => item.catalogueItemId).sort()).toEqual(
      CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.objects
        .map((object) => object.assetDefinition.assetDefinitionId)
        .sort(),
    );
    const firstStoredObject = CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.objects[0];
    expect(items?.find((item) => item.id === firstStoredObject?.objectId)?.scale).toBe(
      firstStoredObject?.scale,
    );
  });

  it("converts the same immutable canonical payload only once by object identity", () => {
    const first = placedItemsFromCanonicalSnapshot(CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE);
    const repeated = placedItemsFromCanonicalSnapshot(CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE);

    expect(first).not.toBeNull();
    expect(repeated).toBe(first);
  });

  it("interpolates stable IDs and takes the shortest rotation path", () => {
    const from = [{ ...placed("stable", "chair", 0, 0, Math.PI * 1.9), scale: 0.5 }];
    const to = [{ ...placed("stable", "chair", 10, 4, Math.PI * 0.1), scale: 1.5 }];
    const halfway = interpolateTimelineItems(from, to, 0.5);
    expect(halfway[0]?.x).toBe(5);
    expect(halfway[0]?.z).toBe(2);
    expect(Math.abs((halfway[0]?.rotationY ?? 0) - Math.PI * 2)).toBeLessThan(0.000001);
    expect(halfway[0]?.scale).toBe(1);
    expect(interpolateTimelineItems(from, to, 0)[0]?.scale).toBe(0.5);
    expect(interpolateTimelineItems(from, to, 1)[0]?.scale).toBe(1.5);
    // Before the midpoint the objects that will go are still drawn. One that keeps its ID is not among them.
    expect(interpolateTimelineItems(from, to, 0.25)).toHaveLength(1);
    // From the midpoint on the objects that come are drawn. It is not among these either.
    expect(halfway).toHaveLength(1);
  });

  it("matches changed IDs by nearest same-SKU position", () => {
    const from = [placed("from-a", "chair", 0, 0), placed("from-b", "chair", 10, 0)];
    const to = [placed("to-b", "chair", 12, 0), placed("to-a", "chair", 2, 0)];
    const halfway = interpolateTimelineItems(from, to, 0.5);
    expect(halfway.map((item) => item.x)).toEqual([1, 11]);
    // Before the midpoint the objects that will go are still drawn. One that has found its place is not among them.
    expect(interpolateTimelineItems(from, to, 0.25).map((item) => item.x)).toEqual([0.5, 10.5]);
  });

  it("pairs a stable object ID before SKU and switches its render metadata at midpoint", () => {
    const from = [placed("stable", "chair", 0, 0)];
    const to = [placed("stable", "table", 10, 0)];
    const plan = buildTimelineItemTransitionPlan(from, to);

    expect(plan.pairs).toHaveLength(1);
    expect(interpolateTimelineItemTransitionPlan(plan, 0.49)[0]?.catalogueItemId).toBe("chair");
    expect(interpolateTimelineItemTransitionPlan(plan, 0.5)[0]?.catalogueItemId).toBe("table");
    expect(interpolateTimelineItemTransitionPlan(plan, 0.5)[0]?.x).toBe(5);
  });

  it("breaks equal-distance nearest-SKU ties by deterministic target ID", () => {
    const from = [placed("from", "chair", 0, 0)];
    const to = [placed("z-target", "chair", 1, 0), placed("a-target", "chair", -1, 0)];

    expect(buildTimelineItemTransitionPlan(from, to).pairs[0]?.to.id).toBe("a-target");
  });

  it("gives each place to one object only, also when it is the nearest for two", () => {
    const from = [placed("first", "chair", 0, 0), placed("second", "chair", 1, 0)];
    const to = [placed("near", "chair", 1, 0), placed("far", "chair", 5, 0)];
    expect(buildTimelineItemTransitionPlan(from, to).pairs.map((pair) => pair.to.id)).toEqual(["near", "far"]);
  });

  it("strikes and materializes unmatched objects at the midpoint", () => {
    const before = interpolateTimelineItems(
      [placed("old", "table", 0, 0)],
      [placed("new", "bar", 4, 0)],
      0.49,
    );
    const after = interpolateTimelineItems(
      [placed("old", "table", 0, 0)],
      [placed("new", "bar", 4, 0)],
      0.5,
    );
    expect(before.map((item) => item.id)).toEqual(["old"]);
    expect(after.map((item) => item.id)).toEqual(["new"]);
  });
});
