import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SectionSlider } from "../SectionSlider.js";
import { useSectionStore } from "../../stores/section-store.js";

const initialSection = useSectionStore.getState();

afterEach(() => {
  cleanup();
  useSectionStore.setState(initialSection);
});

describe("SectionSlider labels", () => {
  // The Grand Hall's clear height is 6.7 m; a whole-metre label read "7m",
  // the old figure the planner no longer uses.
  it("reads the section's and the room's height to a tenth of a metre", () => {
    useSectionStore.getState().setMaxHeight(6.7);
    useSectionStore.getState().setHeight(3.2);
    render(<SectionSlider />);
    expect(screen.getByText("3.2 m / 6.7 m")).toBeTruthy();
  });
});
