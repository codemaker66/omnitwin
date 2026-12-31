import { beforeEach, describe, expect, it } from "vitest";
import { useHallViewStore } from "../hall-view-store.js";
import { usePlannerArrivalStore } from "../planner-arrival-store.js";

describe("hall view store", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useHallViewStore.setState({ viewRequest: null, activePreset: "room", surfaces: null });
  });

  it("remembers the chosen light on this device", () => {
    useHallViewStore.getState().setMood("candlelight");
    expect(useHallViewStore.getState().mood).toBe("candlelight");
    expect(window.localStorage.getItem("venviewer.hall-mood.v1")).toBe("candlelight");
  });

  it("issues each view request once, with a fresh nonce", () => {
    const store = useHallViewStore.getState();
    store.requestView("plan");
    const first = useHallViewStore.getState().viewRequest;
    expect(first?.preset).toBe("plan");
    store.requestView("plan");
    const second = useHallViewStore.getState().viewRequest;
    expect(second?.nonce).not.toBe(first?.nonce);
    store.clearViewRequest(first?.nonce ?? -1);
    expect(useHallViewStore.getState().viewRequest).toEqual(second);
    store.clearViewRequest(second?.nonce ?? -1);
    expect(useHallViewStore.getState().viewRequest).toBeNull();
  });

  it("tells the arrival that the hall's photographs are here once it has counted in the last, whether it came or failed", () => {
    usePlannerArrivalStore.getState().reset();
    const store = useHallViewStore.getState();
    store.startSurfaces(3);
    store.settleSurface(true);
    store.settleSurface(true);
    expect(usePlannerArrivalStore.getState().photographsHere).toBe(false);
    store.settleSurface(false);
    expect(usePlannerArrivalStore.getState().photographsHere).toBe(true);
    store.endSurfaces();
    usePlannerArrivalStore.getState().reset();
  });

  it("counts the hall's surfaces in, and never past their total", () => {
    const store = useHallViewStore.getState();
    store.startSurfaces(3);
    store.settleSurface(true);
    store.settleSurface(false);
    expect(useHallViewStore.getState().surfaces).toEqual({ total: 3, loaded: 1, failed: 1 });
    store.settleSurface(true);
    store.settleSurface(true);
    expect(useHallViewStore.getState().surfaces).toEqual({ total: 3, loaded: 2, failed: 1 });
    store.endSurfaces();
    expect(useHallViewStore.getState().surfaces).toBeNull();
    // A late arrival after the hall has gone changes nothing.
    store.settleSurface(true);
    expect(useHallViewStore.getState().surfaces).toBeNull();
  });
});

describe("the drawn hall's reflections, as the arrival reads them (T-866)", () => {
  beforeEach(() => {
    useHallViewStore.setState({ reflection: "none", surfaces: null });
  });

  it("owes the first capture where live light is planned, and none where it is not", () => {
    const store = useHallViewStore.getState();
    store.planReflections(true);
    expect(useHallViewStore.getState().reflection).toBe("owed");
    store.planReflections(false);
    expect(useHallViewStore.getState().reflection).toBe("none");
  });

  it("settles only on a capture taken after the last change it owes: each arriving surface owes another", () => {
    const store = useHallViewStore.getState();
    store.planReflections(true);
    store.startSurfaces(2);
    store.takeReflection();
    expect(useHallViewStore.getState().reflection).toBe("current");
    store.settleSurface(true);
    expect(useHallViewStore.getState().reflection).toBe("owed");
    store.takeReflection();
    expect(useHallViewStore.getState().reflection).toBe("current");
  });

  it("owes an arriving surface's capture in the same update that counts it: never settled beside a current reflection", () => {
    const store = useHallViewStore.getState();
    store.planReflections(true);
    store.startSurfaces(2);
    store.takeReflection();
    const seen: string[] = [];
    const stop = useHallViewStore.subscribe((state) => {
      seen.push(`${String(state.surfaces?.loaded)}/${String(state.surfaces?.total)} ${state.reflection}`);
    });
    store.settleSurface(true);
    store.takeReflection();
    store.settleSurface(true);
    stop();
    // One update per action, and every update that counted an arriving surface already owed its capture.
    expect(seen).toEqual(["1/2 owed", "1/2 current", "2/2 owed"]);
  });

  it("owes nothing for a surface that failed: nothing drawn changed", () => {
    const store = useHallViewStore.getState();
    store.planReflections(true);
    store.startSurfaces(2);
    store.takeReflection();
    store.settleSurface(false);
    expect(useHallViewStore.getState()).toMatchObject({ surfaces: { total: 2, loaded: 0, failed: 1 }, reflection: "current" });
  });

  it("owes nothing, and takes nothing, on a device that plans no reflections (the arrival never waits for one)", () => {
    const store = useHallViewStore.getState();
    store.planReflections(false);
    store.startSurfaces(1);
    store.oweReflection();
    store.settleSurface(true);
    store.takeReflection();
    expect(useHallViewStore.getState().reflection).toBe("none");
  });

  it("is the environment's to plan: starting and ending the surfaces never clears it", () => {
    const store = useHallViewStore.getState();
    store.planReflections(true);
    store.takeReflection();
    store.startSurfaces(3);
    expect(useHallViewStore.getState().reflection).toBe("current");
    store.endSurfaces();
    expect(useHallViewStore.getState().reflection).toBe("current");
  });
});
