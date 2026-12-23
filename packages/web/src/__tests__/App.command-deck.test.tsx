import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.js";
import { useLayoutTimelinePreviewStore } from "../stores/layout-timeline-preview-store.js";

// The command deck, along the foot of the room, belongs to a wide screen with a
// mouse. A phone and a tablet have the toolbox's bottom bar there instead, and
// a preview of the timeline shows the room with neither.

const media = vi.hoisted(() => ({ narrow: false, coarse: false }));

vi.mock("../hooks/use-media-query.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../hooks/use-media-query.js")>()),
  useIsNarrowViewport: () => media.narrow,
  useIsCoarsePointer: () => media.coarse,
}));
// Only what stands round the room is this suite's.
vi.mock("../components/editor/PlannerScene.js", () => ({ PlannerScene: () => <div data-testid="room" /> }));
vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
}));

const timelineAtRest = useLayoutTimelinePreviewStore.getState();

beforeEach(() => {
  media.narrow = false;
  media.coarse = false;
});

afterEach(() => {
  cleanup();
  useLayoutTimelinePreviewStore.setState(timelineAtRest, true);
});

describe("the planner's command deck", () => {
  it("is drawn once on a laptop", () => {
    render(<App compactDesktop />);
    expect(screen.getAllByTestId("planner-command-deck")).toHaveLength(1);
  });

  it.each([
    { device: "a phone", narrow: true, coarse: true },
    { device: "a narrow window with a mouse", narrow: true, coarse: false },
    { device: "a tablet, whose wide screen still takes touch", narrow: false, coarse: true },
  ])("is not drawn on $device", ({ narrow, coarse }) => {
    media.narrow = narrow;
    media.coarse = coarse;
    render(<App compactDesktop />);
    expect(screen.getByTestId("planner-toolbar")).toBeDefined();
    expect(screen.queryByTestId("planner-command-deck")).toBeNull();
  });

  it("is not drawn while the timeline is previewed, and nor are the tools", () => {
    useLayoutTimelinePreviewStore.setState({ mode: "keyframe" });
    render(<App compactDesktop />);
    expect(screen.getByTestId("room")).toBeDefined();
    expect(screen.queryByTestId("planner-toolbar")).toBeNull();
    expect(screen.queryByTestId("planner-command-deck")).toBeNull();
  });
});
