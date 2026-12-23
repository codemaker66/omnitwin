import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.js";
import { usePlacementNoticeStore } from "../stores/placement-notice-store.js";

// On a phone or a tablet the planner's one-line notices (why a tap set nothing
// down, a table in front of a door) stand on the bottom bar. They kept a
// distance of their own from the foot of the window, by a height the stage they
// are drawn in sets to zero: the bar hid the first, and the tap seemed to do
// nothing. Where they stand on a real screen is measured in
// e2e/editor-mobile-shell.spec.ts.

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

beforeEach(() => {
  media.narrow = false;
  media.coarse = false;
  usePlacementNoticeStore.getState().dismiss();
});

afterEach(() => {
  cleanup();
  usePlacementNoticeStore.getState().dismiss();
});

describe.each([
  { device: "a phone", narrow: true, coarse: true },
  { device: "a tablet, whose wide screen still takes touch", narrow: false, coarse: true },
])("the planner's notices on $device", ({ narrow, coarse }) => {
  it("stand on the bottom bar, the door's notice nearest to it, and are no part of it", () => {
    media.narrow = narrow;
    media.coarse = coarse;
    render(<App compactDesktop />);
    act(() => { usePlacementNoticeStore.getState().post("None left in store"); });

    const bar = screen.getByTestId("planner-toolbar");
    const line = screen.getByTestId("placement-notice-region");
    const door = screen.getByTestId("door-clear-notice-region");
    expect(line.textContent).toBe("None left in store");
    // Neither keeps the place it has on a laptop, which a phone's bar and its card cover.
    expect([line.className, door.className]).toEqual(["placement-notice is-mobile", "door-clear-notice is-mobile"]);
    // One column: the line, the door's notice, then the bar with whatever card it carries. The line comes and goes by
    // itself, so it stands on top: under the door's notice it would move that notice's button from beneath a finger.
    expect([...(bar.parentElement?.children ?? [])]).toEqual([line, door, bar]);
    // Beside the bar and not inside it: the bar is hidden whole when the planner's chrome is cleared away.
    expect(bar.contains(line)).toBe(false);
    // The column keeps no gap of its own. Each notice keeps its distance from what stands under it (its stylesheet),
    // so one that is mounted and says nothing takes no room: a gap here stood twice round the door's empty notice.
    expect(bar.parentElement?.style.gap).toBe("");
  });
});

it("leaves them where they were on a laptop, which has no bar there", () => {
  render(<App compactDesktop />);
  act(() => { usePlacementNoticeStore.getState().post("None left in store"); });
  expect(screen.getByTestId("placement-notice-region").className).toBe("placement-notice");
  expect(screen.getByTestId("placement-notice-region").closest(".mobile-planner-foot")).toBeNull();
  expect(screen.getByTestId("door-clear-notice-region").className).toBe("door-clear-notice");
});
