import { beforeEach, describe, expect, it } from "vitest";
import { useToolStore } from "../tool-store.js";
import { useMeasurementStore } from "../measurement-store.js";
import { useMarkupStore } from "../markup-store.js";
import { useCatalogueStore } from "../catalogue-store.js";
import { useSelectionStore } from "../selection-store.js";
import { useGuidelineStore } from "../guideline-store.js";
import { usePlacementStore } from "../placement-store.js";

// ---------------------------------------------------------------------------
// One authoritative tool mode, composed with the measurement store's own
// active flag. The contract under test: whichever side flips first — the
// pill, the M key, or a legacy toolbox path writing the measurement store
// directly — both stores agree afterwards, with no feedback loop.
// ---------------------------------------------------------------------------

beforeEach(() => {
  useToolStore.setState({ activeTool: "select", liveValue: null });
  useMeasurementStore.setState({ active: false, pendingPoint: null });
  useMarkupStore.setState({ active: false, draftStroke: null });
  useCatalogueStore.setState({ selectedItemId: null });
  useSelectionStore.getState().clearSelection();
  useGuidelineStore.setState({ active: false });
});

describe("tool-store", () => {
  it("starts holding Select", () => {
    expect(useToolStore.getState().activeTool).toBe("select");
    expect(useToolStore.getState().liveValue).toBeNull();
  });

  it("switching tools clears the live readout", () => {
    useToolStore.getState().setLiveValue("135°");
    useToolStore.getState().setTool("rotate");
    expect(useToolStore.getState().liveValue).toBeNull();
  });

  it("selecting Measure arms the tape; leaving it disarms", () => {
    useToolStore.getState().setTool("measure");
    expect(useMeasurementStore.getState().active).toBe(true);

    useToolStore.getState().setTool("select");
    expect(useMeasurementStore.getState().active).toBe(false);
  });

  it("legacy path: arming the tape directly pulls the pill to Measure", () => {
    useMeasurementStore.getState().activate();
    expect(useToolStore.getState().activeTool).toBe("measure");
  });

  it("legacy path: disarming the tape returns the pill to Select", () => {
    useToolStore.getState().setTool("measure");
    useMeasurementStore.getState().deactivate();
    expect(useToolStore.getState().activeTool).toBe("select");
  });

  it("leaving Measure clears a pending tape point (no orphaned first click)", () => {
    useToolStore.getState().setTool("measure");
    useMeasurementStore.getState().placePoint([1, 0, 1]);
    expect(useMeasurementStore.getState().pendingPoint).not.toBeNull();
    useToolStore.getState().setTool("move");
    expect(useMeasurementStore.getState().pendingPoint).toBeNull();
  });

  it("re-setting the same tool is a no-op (no store churn)", () => {
    let notifications = 0;
    const unsubscribe = useToolStore.subscribe(() => { notifications += 1; });
    useToolStore.getState().setTool("select");
    unsubscribe();
    expect(notifications).toBe(0);
  });

  // T-671 slice 5: the store is the only tool state (F-01, F-02). The toolbox
  // kept its own Select/Add/Draw, so the deck's Done could put the pen down
  // while the toolbox still held Draw, and D could not pick it up again.
  it("holds the dock's tools: Add, Lay out, Measure and Draw", () => {
    for (const tool of ["add", "layout", "measure", "draw", "select"] as const) {
      useToolStore.getState().setTool(tool);
      expect(useToolStore.getState().activeTool).toBe(tool);
    }
  });

  it("picking up Draw arms the pen; putting it down disarms it", () => {
    useToolStore.getState().setTool("draw");
    expect(useMarkupStore.getState().active).toBe(true);
    useToolStore.getState().setTool("add");
    expect(useMarkupStore.getState().active).toBe(false);
  });

  it("picking up Draw puts down the piece in hand, the selection, the tape and the guidelines", () => {
    useCatalogueStore.getState().selectItem("round-table-6ft");
    useSelectionStore.getState().selectMultiple(["a", "b"]);
    useGuidelineStore.getState().activate();
    useToolStore.getState().setTool("measure");

    useToolStore.getState().setTool("draw");

    expect(useCatalogueStore.getState().selectedItemId).toBeNull();
    expect(useSelectionStore.getState().selectedIds.size).toBe(0);
    expect(useMeasurementStore.getState().active).toBe(false);
    expect(useGuidelineStore.getState().active).toBe(false);
  });

  it("taking up Measure puts down the piece in hand and keeps the selection", () => {
    useCatalogueStore.getState().selectItem("round-table-6ft");
    usePlacementStore.setState({ ghostPosition: [1, 0, 1] });
    useSelectionStore.getState().selectMultiple(["a"]);

    useToolStore.getState().setTool("measure");

    expect(useCatalogueStore.getState().selectedItemId).toBeNull();
    expect(usePlacementStore.getState().ghostPosition).toBeNull();
    expect(useSelectionStore.getState().selectedIds).toEqual(new Set(["a"]));
    expect(useMeasurementStore.getState().active).toBe(true);
  });

  it("taking up the T tape puts down the piece in hand; putting it away touches nothing", () => {
    useCatalogueStore.getState().selectItem("round-table-6ft");
    useSelectionStore.getState().selectMultiple(["a"]);

    useGuidelineStore.getState().toggle();
    expect(useGuidelineStore.getState().active).toBe(true);
    expect(useCatalogueStore.getState().selectedItemId).toBeNull();
    expect(useSelectionStore.getState().selectedIds).toEqual(new Set(["a"]));

    useGuidelineStore.getState().toggle();
    expect(useGuidelineStore.getState().active).toBe(false);
    useCatalogueStore.getState().selectItem("round-table-6ft");
    expect(useCatalogueStore.getState().selectedItemId).toBe("round-table-6ft");

    useGuidelineStore.getState().activate();
    expect(useCatalogueStore.getState().selectedItemId).toBeNull();
  });

  it("a piece taken into the hand puts Measure down to Select, and the T tape away, and keeps the piece", () => {
    useToolStore.getState().setTool("measure");
    useCatalogueStore.getState().selectItem("round-table-6ft");
    expect(useToolStore.getState().activeTool).toBe("select");
    expect(useMeasurementStore.getState().active).toBe(false);
    expect(useCatalogueStore.getState().selectedItemId).toBe("round-table-6ft");

    useCatalogueStore.getState().clearSelection();
    useGuidelineStore.getState().activate();
    useCatalogueStore.getState().selectItem("round-table-6ft");
    expect(useGuidelineStore.getState().active).toBe(false);
    expect(useCatalogueStore.getState().selectedItemId).toBe("round-table-6ft");
  });

  it("whatever puts the pen down elsewhere, the store follows, so D picks it up again", () => {
    useToolStore.getState().setTool("draw");
    useMarkupStore.getState().setActive(false);
    expect(useToolStore.getState().activeTool).toBe("select");

    useToolStore.getState().setTool("draw");
    expect(useToolStore.getState().activeTool).toBe("draw");
    expect(useMarkupStore.getState().active).toBe(true);
  });

  it("setLiveValue dedupes identical values", () => {
    useToolStore.getState().setLiveValue("×1.25");
    let notifications = 0;
    const unsubscribe = useToolStore.subscribe(() => { notifications += 1; });
    useToolStore.getState().setLiveValue("×1.25");
    unsubscribe();
    expect(notifications).toBe(0);
  });
});
