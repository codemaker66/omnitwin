import { beforeEach, describe, expect, it } from "vitest";
import { usePlannerChromeStore } from "../planner-chrome-store.js";

// ---------------------------------------------------------------------------
// The new chrome's zones (T-671 slice 6; spec 1.1 law 4, 5.1–5.4). One panel
// per zone: a second replaces the first.
// ---------------------------------------------------------------------------

beforeEach(() => {
  usePlannerChromeStore.getState().closeAll();
});

describe("the zones", () => {
  it("hold one panel each, and a second panel in a zone replaces the first", () => {
    const zones = usePlannerChromeStore.getState();
    zones.open("right", "send");
    zones.open("left", "add");
    expect(usePlannerChromeStore.getState().right).toBe("send");
    usePlannerChromeStore.getState().open("right", "lay-out");
    expect(usePlannerChromeStore.getState().right).toBe("lay-out");
    expect(usePlannerChromeStore.getState().left).toBe("add");
  });

  it("closes one zone at a time", () => {
    usePlannerChromeStore.getState().open("right", "details");
    usePlannerChromeStore.getState().open("left", "history");
    usePlannerChromeStore.getState().close("right");
    expect(usePlannerChromeStore.getState().right).toBeNull();
    expect(usePlannerChromeStore.getState().left).toBe("history");
  });
});
