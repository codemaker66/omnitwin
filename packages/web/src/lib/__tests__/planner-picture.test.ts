import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PICTURE_LATE_MS, plannerPictureOver } from "../planner-picture.js";

const heard: string[] = [];

/** The page has asked for the picture that it opens on. What comes back says that it is over. */
function asked(over = false): () => void {
  let settle: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => { settle = resolve; });
  Object.defineProperty(window, "__vvPlannerPicture", { configurable: true, value: { over, wait } });
  return settle;
}

beforeEach(() => {
  heard.length = 0;
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(window, "__vvPlannerPicture");
});

describe("plannerPictureOver", () => {
  it.each([
    ["the page has asked for none", () => undefined],
    ["it is here already", () => { asked(true); }],
  ])("settles at once where %s", async (_where, prepare) => {
    prepare();
    void plannerPictureOver().then(() => heard.push("over"));
    await Promise.resolve();
    expect(heard).toEqual(["over"]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("settles once it is here or will not come, and leaves no clock running", async () => {
    const settle = asked();
    void plannerPictureOver().then(() => heard.push("over"));
    await vi.advanceTimersByTimeAsync(PICTURE_LATE_MS - 1);
    expect(heard).toEqual([]);
    settle();
    await vi.advanceTimersByTimeAsync(0);
    expect(heard).toEqual(["over"]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives up on one that nobody answers for", async () => {
    asked();
    void plannerPictureOver().then(() => heard.push("over"));
    await vi.advanceTimersByTimeAsync(PICTURE_LATE_MS);
    expect(heard).toEqual(["over"]);
  });
});
