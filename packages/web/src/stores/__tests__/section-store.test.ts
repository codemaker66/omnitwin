import { describe, it, expect, beforeEach } from "vitest";
import { useSectionStore } from "../section-store.js";

function resetStore(): void {
  useSectionStore.setState({
    height: 7,
    maxHeight: 7,
  });
}

describe("useSectionStore", () => {
  beforeEach(resetStore);

  it("setHeight updates height", () => {
    useSectionStore.getState().setHeight(3.5);
    expect(useSectionStore.getState().height).toBe(3.5);
  });

  it("setHeight clamps to 0", () => {
    useSectionStore.getState().setHeight(-5);
    expect(useSectionStore.getState().height).toBe(0);
  });

  it("setHeight clamps to maxHeight", () => {
    useSectionStore.getState().setHeight(100);
    expect(useSectionStore.getState().height).toBe(7);
  });

  it("setHeight(0) means floor only", () => {
    useSectionStore.getState().setHeight(0);
    expect(useSectionStore.getState().height).toBe(0);
  });

  it("setMaxHeight updates maxHeight", () => {
    useSectionStore.getState().setMaxHeight(10);
    expect(useSectionStore.getState().maxHeight).toBe(10);
  });

  it("setMaxHeight clamps existing height if needed", () => {
    useSectionStore.getState().setHeight(7);
    useSectionStore.getState().setMaxHeight(5);
    expect(useSectionStore.getState().height).toBe(5);
    expect(useSectionStore.getState().maxHeight).toBe(5);
    useSectionStore.getState().setMaxHeight(-1);
    expect(useSectionStore.getState().height).toBe(0);
  });

  it("setMaxHeight preserves height when still in range", () => {
    useSectionStore.getState().setHeight(3);
    useSectionStore.getState().setMaxHeight(10);
    expect(useSectionStore.getState().height).toBe(3);
  });
});
