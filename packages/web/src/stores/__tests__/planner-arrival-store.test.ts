import { afterEach, describe, expect, it } from "vitest";
import {
  arrivalStageCopy,
  isThresholdActive,
  isThresholdCovering,
  usePlannerArrivalStore,
} from "../planner-arrival-store.js";

afterEach(() => {
  usePlannerArrivalStore.getState().reset();
});

describe("planner arrival store", () => {
  it("starts inactive so standalone scene mounts do not wait behind a curtain", () => {
    const state = usePlannerArrivalStore.getState();
    expect(state.phase).toBe("inactive");
    expect(isThresholdCovering(state.phase)).toBe(false);
  });

  it("tracks a full arrival session from covering through revealing to revealed", () => {
    const sessionId = usePlannerArrivalStore.getState().beginArrival({ stage: "bootstrap" });
    expect(usePlannerArrivalStore.getState()).toMatchObject({
      phase: "covering",
      stage: "bootstrap",
      sessionId,
      roomSlug: null,
      roomName: null,
    });
    expect(isThresholdCovering(usePlannerArrivalStore.getState().phase)).toBe(true);

    usePlannerArrivalStore.getState().updateArrival({
      stage: "surfaces",
      roomSlug: "grand-hall",
      roomName: "Grand Hall",
      isTradesHall: true,
    });
    expect(usePlannerArrivalStore.getState()).toMatchObject({
      stage: "surfaces",
      roomSlug: "grand-hall",
      roomName: "Grand Hall",
      isTradesHall: true,
    });

    usePlannerArrivalStore.getState().markRevealing(sessionId);
    expect(usePlannerArrivalStore.getState().phase).toBe("revealing");
    expect(isThresholdCovering(usePlannerArrivalStore.getState().phase)).toBe(false);
    expect(isThresholdActive(usePlannerArrivalStore.getState().phase)).toBe(true);

    // Late stage updates once revealing are ignored.
    usePlannerArrivalStore.getState().updateArrival({ stage: "gpu" });
    expect(usePlannerArrivalStore.getState().stage).toBe("surfaces");

    usePlannerArrivalStore.getState().finishReveal(sessionId);
    expect(usePlannerArrivalStore.getState().phase).toBe("revealed");
    expect(isThresholdActive(usePlannerArrivalStore.getState().phase)).toBe(false);
  });

  it("ignores stale session IDs from superseded mounts", () => {
    const first = usePlannerArrivalStore.getState().beginArrival({ stage: "layout" });
    const second = usePlannerArrivalStore.getState().beginArrival({ stage: "gpu" });
    expect(second).toBeGreaterThan(first);

    usePlannerArrivalStore.getState().markRevealing(first);
    expect(usePlannerArrivalStore.getState().phase).toBe("covering");

    usePlannerArrivalStore.getState().markRevealing(second);
    expect(usePlannerArrivalStore.getState().phase).toBe("revealing");

    usePlannerArrivalStore.getState().finishReveal(first);
    expect(usePlannerArrivalStore.getState().phase).toBe("revealing");

    usePlannerArrivalStore.getState().finishReveal(second);
    expect(usePlannerArrivalStore.getState().phase).toBe("revealed");
  });

  it("dismisses immediately on error or 2D switch without waiting for reveal", () => {
    usePlannerArrivalStore.getState().beginArrival({ stage: "gpu" });
    usePlannerArrivalStore.getState().dismissImmediately();
    expect(usePlannerArrivalStore.getState().phase).toBe("revealed");
  });

  it("tracks mounted 3D scenes independently of beginArrival and handles idempotent cleanup", () => {
    expect(usePlannerArrivalStore.getState().sceneMounted).toBe(false);
    const releaseFirst = usePlannerArrivalStore.getState().registerSceneMount();
    expect(usePlannerArrivalStore.getState().sceneMounted).toBe(true);

    // Parent EditorPage beginArrival must preserve a child scene already mounted in the same commit.
    usePlannerArrivalStore.getState().beginArrival({ stage: "gpu" });
    expect(usePlannerArrivalStore.getState().sceneMounted).toBe(true);

    const releaseSecond = usePlannerArrivalStore.getState().registerSceneMount();
    releaseFirst();
    releaseFirst(); // Idempotent double-release must not decrement twice.
    expect(usePlannerArrivalStore.getState().sceneMounted).toBe(true);

    releaseSecond();
    expect(usePlannerArrivalStore.getState().sceneMounted).toBe(false);
  });

  it("produces honest stage labels", () => {
    expect(arrivalStageCopy("route", null)).toBe("Opening…");
    expect(arrivalStageCopy("bootstrap", null)).toBe("Opening the planner…");
    expect(arrivalStageCopy("bootstrap", "Grand Hall")).toBe("Opening the Grand Hall…");
    expect(arrivalStageCopy("layout", null)).toBe("Loading the saved layout…");
    expect(arrivalStageCopy("gpu", "Grand Hall")).toBe("Preparing the 3D view…");
    expect(arrivalStageCopy("surfaces", "Grand Hall")).toBe("Setting the light in Grand Hall…");
  });
});
